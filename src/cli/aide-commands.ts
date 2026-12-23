// RL-44 REQ-AD-3 (docs/specs/RL-44.md): `mesh aide`, `mesh aide status`, `mesh aide notes` and the
// `pack` row (src/cli/aide-pack-commands.ts). `mesh aide` asks the daemon for a ticket and runs
// Claude Code in the person's terminal, with mesh's tools only. RL-45 REQ-AS-12 (docs/specs/RL-45.md):
// `ask`, `start`, `stop`, `restart`, `log`, and `mesh aide` shows a supervised aide that runs.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { isAbsolute, resolve } from "node:path";
import { AIDE_ENV_UNSET, AIDE_STARTING_PREFIX, claudeVersion, compareVersions, MIN_AIDE_CLAUDE_VERSION, run as runProgram } from "../claude/index.ts";
import { age, ASK_LIMITS, confirmLine, jsonSafe, proposalMarks } from "../core/index.ts";
import { jumpToPane, serverFromEnv } from "../mux/index.ts";
import { stripUnsafe, type Session } from "../protocol/index.ts";
import { AIDE_STATE_TIMEOUT_MS, DaemonClient, DaemonConnectionLost, DaemonHttpError, DaemonTimeout, DaemonUnreachable, newerProposalsText, type AideProposal, type AideTurn } from "./client.ts";
import type { Command } from "./commands.ts";
import { loadConfig, NotSetUp, type CliEnv } from "./context.ts";
import { NOT_RUNNING } from "./status-commands.ts";
import { jumpFailText } from "./tui/tui.ts";

export const AIDE_USAGE = [
  "usage: mesh aide [--dir DIR]     run the aide (Claude Code with mesh's read tools) in this terminal",
  "       mesh aide status [--json]     the aide's state",
  "       mesh aide ask [--wait [--timeout S]] <text...>     ask the supervised aide (in tmux)",
  `       (asks: at most ${ASK_LIMITS.queued} waiting, ${ASK_LIMITS.hour} an hour, ${ASK_LIMITS.agentHour} an hour from sessions)`,
  "       mesh aide start | stop | restart     start, stop or restart the supervised aide",
  "       mesh aide move --here | release     move the aide pin to this machine, or release it",
  "       mesh aide log [--limit N] [--json]     the aide's last turns",
  "       mesh aide notes [--confirm <id> | --reject <id>]     the aide's notes and standing instructions",
  "       mesh aide pack add <dir> | ls | rm <name>     the aide's packs",
].join("\n");

export interface AideDeps extends CliEnv {
  /** stdin and stdout are a terminal (default: both `isTTY`). */
  isTTY?: () => boolean;
  /** Run Claude Code; resolves to its exit code (default: spawn with stdio inherited). */
  spawnClaude?: (bin: string, argv: string[], o: { cwd: string; env: Record<string, string | undefined> }) => Promise<number>;
}

const defaultTTY = () => process.stdin.isTTY === true && process.stdout.isTTY === true;

const defaultSpawn: NonNullable<AideDeps["spawnClaude"]> = (bin, argv, o) =>
  new Promise((done) => {
    const child = spawn(bin, argv, { cwd: o.cwd, env: o.env as NodeJS.ProcessEnv, stdio: "inherit" });
    child.on("error", (e) => {
      process.stderr.write(`mesh aide: ${e.message}\n`);
      done(1);
    });
    child.on("exit", (code, signal) => done(code ?? (signal === "SIGINT" ? 130 : 1)));
  });

/** The text of a failed daemon call. */
function failure(e: unknown): string {
  if (e instanceof DaemonConnectionLost) return e.message;
  if (e instanceof DaemonUnreachable || e instanceof NotSetUp) return NOT_RUNNING;
  return e instanceof Error ? e.message : String(e);
}

function daemon(c: CliEnv): DaemonClient {
  return new DaemonClient(loadConfig(c.paths));
}

/** `mesh aide ...` (REQ-AD-3). */
export async function aideCommand(args: readonly string[], deps: AideDeps): Promise<number> {
  const sub = args[0];
  if (sub === "ask") return await askSub(args.slice(1), deps);
  if (sub === "start" || sub === "stop" || sub === "restart") return await stateSub(sub, args.slice(1), deps);
  if (sub === "move") return await moveSub(args.slice(1), deps);
  if (sub === "release") return await releaseSub(args.slice(1), deps);
  if (sub === "log") return await logSub(args.slice(1), deps);
  if (sub === "status") return await statusSub(args.slice(1), deps);
  if (sub === "notes") return await notesSub(args.slice(1), deps);
  // Loaded only here: it brings the MCP client SDK, which no other local command needs (RL-59 WP2).
  if (sub === "pack") return await (await import("./aide-pack-commands.ts")).packCommand(args.slice(1), deps);
  return await launch(args, deps);
}

/** `mesh aide [--dir DIR]`. */
async function launch(args: readonly string[], c: AideDeps): Promise<number> {
  let dir: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "--dir" && i + 1 < args.length && args[i + 1] !== "") dir = args[++i];
    else if (a.startsWith("--dir=") && a.length > "--dir=".length) dir = a.slice("--dir=".length);
    else {
      c.io.err(AIDE_USAGE);
      return 2;
    }
  }
  if (!(c.isTTY ?? defaultTTY)()) {
    c.io.err("mesh aide runs in a terminal");
    return 2;
  }

  const bin = c.env.MESH_CLAUDE_BIN || "claude";
  // A Claude path that is no file: refused before any call to the daemon (RL-44 REQ-AD-3).
  if (bin.includes("/") && !existsSync(bin)) {
    c.io.err("claude not found on PATH");
    return 1;
  }
  // RL-45 REQ-AS-12: a supervised aide that runs is shown, not started again in this terminal.
  if (dir === undefined) {
    const shown = await showSupervised(c);
    if (shown !== undefined) return shown;
  }
  const v = await claudeVersion(c.runner ?? runProgram, bin);
  if (!v) {
    c.io.err("claude not found on PATH");
    return 1;
  }
  if (compareVersions(v, MIN_AIDE_CLAUDE_VERSION) < 0) {
    c.io.err(`claude ${v} is older than ${MIN_AIDE_CLAUDE_VERSION}, which the aide needs; run: claude update`);
    return 1;
  }
  let reply: Awaited<ReturnType<DaemonClient["aideTicket"]>>;
  try {
    reply = await daemon(c).aideTicket({
      ...(dir !== undefined ? { cwd: isAbsolute(dir) ? dir : resolve(c.cwd, dir) } : {}),
      claudeVersion: v,
      claudeConfigDir: c.paths.claudeConfigDir,
      aideHome: c.paths.aideHome,
    });
  } catch (e) {
    c.io.err(failure(e));
    return 1;
  }
  for (const n of reply.notices) c.io.err(n);
  const env: Record<string, string | undefined> = { ...process.env, ...c.env };
  for (const n of AIDE_ENV_UNSET) delete env[n];
  Object.assign(env, reply.env);
  // Ctrl+C and Ctrl+\ are for Claude Code: `mesh aide` waits for it and exits with its code.
  const ignore = () => undefined;
  process.on("SIGINT", ignore);
  process.on("SIGQUIT", ignore);
  try {
    return await (c.spawnClaude ?? defaultSpawn)(bin, reply.argv.slice(1), { cwd: reply.cwd, env });
  } finally {
    process.off("SIGINT", ignore);
    process.off("SIGQUIT", ignore);
  }
}

/** `mesh aide status [--json]` (REQ-AD-15). */
async function statusSub(args: readonly string[], c: CliEnv): Promise<number> {
  if (args.some((a) => a !== "--json")) {
    c.io.err(AIDE_USAGE);
    return 2;
  }
  let s: Record<string, unknown>;
  try {
    s = await daemon(c).aideStatus();
  } catch (e) {
    c.io.err(failure(e));
    return 1;
  }
  if (args.includes("--json")) {
    c.io.out(JSON.stringify(s, null, 2));
    return 0;
  }
  const parts = [`state ${String(s.state)}`];
  if (typeof s.pid === "number") parts.push(`pid ${s.pid}`);
  if (typeof s.startedAt === "number") parts.push(`since ${new Date(s.startedAt).toISOString().slice(11, 16)}`);
  if (typeof s.ctxTokens === "number") parts.push(`ctx ${Math.round(s.ctxTokens / 1000)}k`);
  parts.push(`${String(s.turnsToday ?? 0)} turn${s.turnsToday === 1 ? "" : "s"} today`);
  const packs = Array.isArray(s.packs) ? (s.packs as string[]) : [];
  parts.push(`packs: ${packs.length ? packs.join(", ") : "none"}`);
  // RL-45 REQ-AS-12: the supervised aide's fields, when set.
  if (typeof s.mode === "string") parts.push(`mode ${s.mode}`);
  if (typeof s.pane === "string") parts.push(`pane ${s.pane}`);
  if (typeof s.queued === "number" && s.queued > 0) parts.push(`${s.queued} queued`);
  if (typeof s.restartAt === "number") parts.push(`starts again at ${hhmm(s.restartAt)} UTC`);
  c.io.out(parts.join(" · "));
  const pf = s.preflight as { tmux?: unknown; claude?: unknown } | undefined;
  if (pf && typeof pf === "object") c.io.out(`tmux ${pf.tmux === true ? "ok" : "missing"} · claude ${typeof pf.claude === "string" ? clean(pf.claude) : "missing"}`);
  if (typeof s.reason === "string") c.io.out(`! aide: ${clean(s.reason)}`);
  const dl = digestLine(s);
  if (dl !== undefined) c.io.out(dl);
  const pl = pinLine(s.pin);
  if (pl !== undefined) c.io.out(pl);
  return 0;
}

/** `<YYYY-MM-DD hh:mm>` UTC. */
const dayTime = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

/** RL-48 REQ-PIN-10: the pin line of `mesh aide status`, when the reply has `pin`. */
function pinLine(raw: unknown): string | undefined {
  const p = raw as { state?: unknown; machine?: unknown; name?: unknown; since?: unknown; reason?: unknown } | undefined;
  if (!p || typeof p !== "object") return undefined;
  const since = typeof p.since === "number" ? ` since ${dayTime(p.since)} UTC` : "";
  if (p.state === "here") return `pin: this machine${since}`;
  if (p.state === "elsewhere") return clean(`pin: ${String(p.name ?? p.machine)} (${String(p.machine)})${since}; move it here: mesh aide move --here`);
  if (p.state === "free") return "pin: free";
  if (p.state === "local") return clean(`pin: one aide per daemon (${typeof p.reason === "string" ? p.reason : "local"})`);
  return undefined;
}

/** `mesh aide move --here` (RL-48 REQ-PIN-10). */
async function moveSub(args: readonly string[], c: CliEnv): Promise<number> {
  if (args.length !== 1 || args[0] !== "--here") {
    c.io.err(AIDE_USAGE);
    return 2;
  }
  try {
    const r = await daemon(c).aideMove();
    c.io.out(clean(`the aide is pinned to this machine (${r.pin.name ?? r.pin.machine ?? "?"}) now.`));
    if (r.previous) c.io.out(clean(`${r.previous.name} stops its supervised aide at its next sync, after the turn that runs (at most 2 minutes).`));
    c.io.out("It starts here at the next question (t, mesh aide ask) or with: mesh aide start.");
    return 0;
  } catch (e) {
    c.io.err(failure(e));
    return 1;
  }
}

/** `mesh aide release` (RL-48 REQ-PIN-10). */
async function releaseSub(args: readonly string[], c: CliEnv): Promise<number> {
  if (args.length > 0) {
    c.io.err(AIDE_USAGE);
    return 2;
  }
  try {
    const client = daemon(c);
    // The cache before the call: `here` and then no holder is a release of this machine's pin.
    const before = await client.aide().catch((e: unknown) => {
      if (e instanceof DaemonUnreachable) throw e;
      return undefined;
    });
    const r = await client.aideRelease();
    if (r.pin.state === "elsewhere") c.io.out(clean(`this machine does not hold the aide pin; it is on ${r.pin.name ?? r.pin.machine ?? "?"} (${r.pin.machine ?? "?"}).`));
    else if (r.pin.state === "free" && before?.pin?.state === "here") c.io.out("released the aide pin of this machine.");
    else c.io.out("no machine holds the aide pin.");
    return 0;
  } catch (e) {
    c.io.err(failure(e));
    return 1;
  }
}

/**
 * RL-47 REQ-DG-9: `digests every <every> min · <usedHour> of <hour> this hour, <usedDay> of <day>
 * today[ · last <hh:mm>][ · next <hh:mm>][ · <reason>]`, when the reply has `digest`.
 */
function digestLine(s: Record<string, unknown>): string | undefined {
  const d = s.digest as { every?: unknown; reason?: unknown; lastAt?: unknown; nextAt?: unknown } | undefined;
  if (!d || typeof d !== "object" || typeof d.every !== "number") return undefined;
  const w = (s.wakes ?? {}) as { hour?: unknown; day?: unknown; usedHour?: unknown; usedDay?: unknown };
  const n = (v: unknown) => (typeof v === "number" ? String(v) : "0");
  const parts = [`digests every ${d.every} min`, `${n(w.usedHour)} of ${n(w.hour)} this hour, ${n(w.usedDay)} of ${n(w.day)} today`];
  if (typeof d.lastAt === "number") parts.push(`last ${hhmm(d.lastAt)}`);
  if (typeof d.nextAt === "number") parts.push(`next ${hhmm(d.nextAt)}`);
  if (typeof d.reason === "string") parts.push(clean(d.reason));
  return parts.join(" · ");
}

/** A text for the terminal: line by line through `stripUnsafe` (REQ-AS-12). */
function clean(text: string): string {
  return text
    .split("\n")
    .map((l) => stripUnsafe(l))
    .join("\n");
}

/** A text with every line after the first indented by three spaces. */
function block(label: string, text: string): string {
  return clean(text)
    .split("\n")
    .map((l, i) => (i === 0 ? `${label}${l}` : `   ${l}`))
    .join("\n");
}

const FINAL = new Set(["answered", "failed", "expired", "dropped"]);

/** `mesh aide ask [--wait [--timeout S]] <text...>` (REQ-AS-12). */
async function askSub(args: readonly string[], c: CliEnv): Promise<number> {
  let wait = false;
  let timeout: number | undefined;
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "--wait") wait = true;
    else if (a === "--timeout" || a.startsWith("--timeout=")) {
      const v = a === "--timeout" ? args[++i] : a.slice("--timeout=".length);
      timeout = v !== undefined && /^\d+$/.test(v) ? Number(v) : Number.NaN;
    } else if (a === "--") {
      i++;
      break;
    } else break;
  }
  const text = args.slice(i).join(" ");
  const len = [...text].length;
  if (len === 0 || len > 4000 || (timeout !== undefined && (!wait || !Number.isInteger(timeout) || timeout < 1 || timeout > 3600))) {
    c.io.err(AIDE_USAGE);
    return 2;
  }
  const limit = timeout ?? 120;
  try {
    const client = daemon(c);
    const r = await client.aideAsk(text, "cli", process.pid);
    if (!wait) {
      c.io.out(`asked the aide (turn ${r.turn}, ${r.queued ? "queued" : "delivered"}, origin ${r.origin})`);
      return 0;
    }
    const end = Date.now() + limit * 1000;
    for (;;) {
      const { turn } = await client.aideTurn(r.turn);
      if (FINAL.has(turn.state)) {
        if (turn.state === "answered") {
          c.io.out(clean(turn.answer ?? ""));
          return 0;
        }
        c.io.err(`the aide did not answer: ${clean(turn.reason ?? turn.state)}`);
        return 1;
      }
      const left = end - Date.now();
      if (left <= 0) break;
      await new Promise((done) => setTimeout(done, Math.min(1000, left)));
    }
    c.io.err(`no answer within ${limit} s; the turn goes on: mesh aide log`);
    return 3;
  } catch (e) {
    c.io.err(failure(e));
    return 1;
  }
}

/** `mesh aide start`, `stop`, `restart` (REQ-AS-12). */
async function stateSub(sub: "start" | "stop" | "restart", args: readonly string[], c: CliEnv): Promise<number> {
  if (args.length > 0) {
    c.io.err(AIDE_USAGE);
    return 2;
  }
  try {
    const client = daemon(c);
    const r = sub === "start" ? await client.aideStart() : sub === "stop" ? await client.aideStop() : await client.aideRestart();
    const st = await client.aideStatus().catch(() => undefined);
    const raw = st && st.state === r.state && typeof st.reason === "string" ? st.reason : undefined;
    const reason = raw !== undefined ? `: ${clean(raw)}` : "";
    // RL-49 REQ-TS-7: a start with no reason yet says where the window is and how to answer the trust
    // question. RL-55 REQ-FU-4: also when the reason is only the daemon's "starting in pane" hint.
    if (r.state === "starting" && (raw === undefined || raw.startsWith(AIDE_STARTING_PREFIX)) && sub !== "stop") c.io.out(`aide starting: in tmux session mesh-aide; ${TRUST_HINT}`);
    else c.io.out(`aide ${r.state}${reason}`);
    return 0;
  } catch (e) {
    // RL-49 REQ-TS-5: the daemon may still complete the work after the CLI wait ends.
    if (e instanceof DaemonTimeout) c.io.err(`the mesh daemon did not answer within ${AIDE_STATE_TIMEOUT_MS / 1000} s; the ${sub} may still complete; see: mesh aide status`);
    else c.io.err(failure(e));
    return 1;
  }
}

/** RL-49 REQ-TS-7: how to answer Claude's folder trust question of the supervised aide. */
const TRUST_HINT = "if Claude asks to trust the folder, answer it: mesh aide";

/** One turn of `mesh aide log`. */
function turnLines(t: AideTurn): string[] {
  const views = t.views.length ? ` · read: ${clean(t.views.join(", "))}` : "";
  // RL-47: the origin and the source are read as text, so they pass through `clean` too.
  const out = [`#${t.id} ${hhmm(t.at)} ${clean(t.origin)} ${clean(t.source ?? "pane")} ${t.state}${views}`];
  if (typeof t.question === "string") out.push(block("Q: ", t.question));
  if (typeof t.answer === "string") out.push(block("A: ", t.answer));
  if (t.reason !== undefined && t.state !== "answered") out.push(block("   ", t.reason));
  return out;
}

/** `mesh aide log [--limit N] [--json]` (REQ-AS-12). */
async function logSub(args: readonly string[], c: CliEnv): Promise<number> {
  let json = false;
  let limit = 10;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "--json") json = true;
    else if (a === "--limit" || a.startsWith("--limit=")) {
      const v = a === "--limit" ? args[++i] : a.slice("--limit=".length);
      limit = v !== undefined && /^\d+$/.test(v) ? Number(v) : Number.NaN;
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        c.io.err(AIDE_USAGE);
        return 2;
      }
    } else {
      c.io.err(AIDE_USAGE);
      return 2;
    }
  }
  try {
    const r = await daemon(c).aideTurns({ limit });
    if (json) {
      c.io.out(jsonSafe(JSON.stringify(r, null, 2)));
      return 0;
    }
    if (r.turns.length === 0) {
      c.io.out("No turns.");
      return 0;
    }
    c.io.out(r.turns.flatMap(turnLines).join("\n"));
    return 0;
  } catch (e) {
    c.io.err(failure(e));
    return 1;
  }
}

/**
 * `mesh aide` with a supervised aide that runs: show its pane (REQ-AS-12). Inside tmux on the same
 * server it switches to the pane; outside tmux it attaches to the pane's session (RL-49 REQ-TS-3:
 * `mesh-aide`, or `mesh` for an aide of 0.1.66 to 0.1.69). Undefined: no supervised aide runs (or
 * no daemon answers), so RL-44's behaviour follows.
 */
async function showSupervised(c: AideDeps): Promise<number | undefined> {
  let s: Record<string, unknown>;
  try {
    s = await daemon(c).aideStatus();
  } catch {
    return undefined;
  }
  if (s.mode !== "supervised" || s.state === "off" || s.state === "stopped" || s.state === "down" || typeof s.pane !== "string") return undefined;
  const pane = s.pane;
  const socket = typeof s.tmuxSocket === "string" ? s.tmuxSocket : undefined;
  const runner = c.runner ?? runProgram;
  const inside = serverFromEnv(c.env.TMUX || undefined);
  if (inside && socket !== undefined && inside.socketPath === socket) {
    const j = await jumpToPane(pane, { runner, socketPath: socket });
    if (j.ok) return 0;
    // RL-49 REQ-TS-6: why the jump failed. No role `aide` here (RL-49-diff r1 N2): the hint is then
    // `tmux attach -t <pane>`, not `mesh aide`, the command that just failed.
    c.io.err(jumpFailText({ pane, tmuxSocket: socket } as Session, j.error));
    return 1;
  }
  const sock = socket !== undefined ? ["-S", socket] : [];
  await runner("tmux", [...sock, "select-window", "-t", pane], { timeoutMs: 5_000 });
  // RL-49 REQ-TS-3: tmux resolves the pane to its session (`mesh-aide`, or `mesh` for an older aide).
  const attach = [...sock, "attach-session", "-t", pane];
  if (c.runner) return (await c.runner("tmux", attach, {})).code;
  return await new Promise<number>((done) => {
    const child = spawn("tmux", attach, { stdio: "inherit" });
    child.on("error", (e) => {
      c.io.err(`mesh aide: ${e.message}`);
      done(1);
    });
    child.on("exit", (code) => done(code ?? 1));
  });
}

const hhmm = (t: unknown) => (typeof t === "number" ? new Date(t).toISOString().slice(11, 16) : "--:--");

function entryLine(i: Record<string, unknown>): string {
  const op = i.op === "forget" ? `forget i${String(i.target)}` : "instruct";
  // RL-47 REQ-DG-7: an entry from a digest turn says so.
  const from = i.from === "digest" ? "from a digest turn" : `from ${clean(String(i.from))}`;
  return `i${String(i.id)}  ${String(i.state).padEnd(7)}  ${op}  ${hhmm(i.at)} UTC  ${from}  ${String(i.text)}`;
}

async function ask(c: CliEnv, prompt: string): Promise<string | undefined> {
  if (c.readLine) return await c.readLine(prompt, new AbortController().signal);
  if (!process.stdin.isTTY) return undefined;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(prompt);
  } catch {
    return "";
  } finally {
    rl.close();
  }
}

/** `mesh aide notes [--confirm <id> | --reject <id>]` (REQ-AD-13). */
async function notesSub(args: readonly string[], c: CliEnv): Promise<number> {
  const flag = args[0];
  const idArg = args[1];
  const decide = flag === "--confirm" || flag === "--reject";
  const id = decide && idArg !== undefined && /^i?\d+$/.test(idArg) ? Number(idArg.replace(/^i/, "")) : undefined;
  if ((args.length > 0 && (!decide || id === undefined)) || args.length > 2) {
    c.io.err(AIDE_USAGE);
    return 2;
  }
  if (flag === "--confirm" && !c.readLine && !process.stdin.isTTY) {
    c.io.err("mesh aide notes --confirm asks a question: run it in a terminal");
    return 2;
  }
  try {
    const client = daemon(c);
    const data = await client.aideNotes();
    if (id === undefined) {
      const now = Date.now();
      c.io.out("standing instructions:");
      if (data.instructions.length === 0) c.io.out("  (none)");
      for (const i of data.instructions) c.io.out(`  ${entryLine(i)}`);
      c.io.out("notes:");
      if (data.notes.length === 0) c.io.out("  (none)");
      for (const n of data.notes) c.io.out(`  n${String(n.id)}  ${typeof n.at === "number" ? age(now - n.at) : "-"}  ${String(n.origin)}  ${String(n.text)}`);
      return 0;
    }
    if (flag === "--reject") {
      await client.instructionDecide(id, "reject");
      c.io.out(`rejected i${id}`);
      return 0;
    }
    const entry = data.instructions.find((i) => i.id === id);
    if (!entry) {
      c.io.err(`no instruction i${id}`);
      return 1;
    }
    c.io.out(entryLine(entry));
    if (entry.state !== "pending") {
      c.io.err(`instruction i${id} is decided already`);
      return 1;
    }
    const answer = await ask(c, "Keep this standing instruction? [y/N] ");
    if (answer === undefined) return 2;
    if (!/^(y|yes)$/i.test(answer.trim())) return 1;
    const r = await client.instructionDecide(id, "keep");
    c.io.out(r.result === "forgotten" ? `forgot i${String(entry.target)}` : `kept i${id}`);
    return 0;
  } catch (e) {
    c.io.err(e instanceof DaemonHttpError ? e.message : failure(e));
    return 1;
  }
}

/** The `aide` row of the command table. */
export function aideRow(c: CliEnv): Command {
  return {
    name: "aide",
    summary: "run the aide: Claude Code in this terminal with mesh's read tools (status, notes)",
    help: AIDE_USAGE,
    run: (args) => aideCommand(args, c),
  };
}

// ---------- RL-46 REQ-PR-13: `mesh proposals` and `mesh proposal confirm|reject` ----------

export const PROPOSALS_USAGE = "usage: mesh proposals [--all] [--json]     the aide's proposals";
export const PROPOSAL_USAGE = [
  "usage: mesh proposal confirm <id>     confirm a proposal of the aide (it asks you first)",
  "       mesh proposal reject <id> [--reason R]     reject a proposal of the aide",
].join("\n");

/** REQ-PR-8: `mesh proposal confirm` renews its hold as the TUI does. */
const HOLD_RENEW_MS = 20_000;

/** The id of a proposal: `p12` or `12`. */
const proposalId = (a: string | undefined): number | undefined => (a !== undefined && /^p?\d{1,9}$/.test(a) ? Number(a.replace(/^p/, "")) : undefined);

/** `mesh proposals [--all] [--json]`. */
export async function proposalsCommand(args: readonly string[], c: CliEnv): Promise<number> {
  const all = args.includes("--all");
  const json = args.includes("--json");
  if (args.some((a) => a !== "--all" && a !== "--json")) {
    c.io.err(PROPOSALS_USAGE);
    return 2;
  }
  try {
    const r = await daemon(c).proposals(all ? "all" : "open");
    if (json) {
      c.io.out(jsonSafe(JSON.stringify(r, null, 2)));
      return 0;
    }
    if (r.newer) c.io.err(newerProposalsText(r.newer));
    if (r.proposals.length === 0) {
      c.io.out(all ? "No proposals." : "No open proposals.");
      return 0;
    }
    for (const p of r.proposals) {
      c.io.out(clean(`p${p.id} ${p.state} ${hhmm(p.createdAt)} ${p.action} · ${p.line.split("\n")[0] ?? ""}`));
      c.io.out(clean(`   marks: ${proposalMarks(p)}`));
      c.io.out(clean(`   why (the aide's words): ${p.why}`));
      if (p.result) c.io.out(clean(`   result: ${resultText(p.result)}`));
    }
    return 0;
  } catch (e) {
    c.io.err(e instanceof DaemonHttpError ? e.message : failure(e));
    return 1;
  }
}

function resultText(r: NonNullable<AideProposal["result"]>): string {
  return `${r.ok ? "ok" : "failed"}${!r.ok && r.code ? ` ${r.code}` : ""}: ${r.message ?? ""}`;
}

/** The outcome of a decided proposal, as the command prints it; the exit code. */
function outcome(c: CliEnv, p: AideProposal): number {
  const msg = p.result?.message ?? "";
  if (p.state === "done") {
    c.io.out(clean(`p${p.id} done: ${msg}`));
    return 0;
  }
  if (p.state === "confirmed") {
    c.io.out(`p${p.id} still runs; see mesh proposals`);
    return 1;
  }
  if (p.state === "rejected") {
    c.io.out(`p${p.id} rejected`);
    return 1;
  }
  c.io.out(clean(`p${p.id} ${p.state}${msg ? `: ${msg}` : ""}`));
  return 1;
}

/** `mesh proposal confirm <id>` and `mesh proposal reject <id> [--reason R]` (REQ-PR-13). There is no `--yes`. */
export async function proposalCommand(args: readonly string[], deps: AideDeps): Promise<number> {
  const [sub, ...rest] = args;
  if (sub === "reject") {
    let reason: string | undefined;
    let id: number | undefined;
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i] as string;
      if (a === "--reason" && i + 1 < rest.length) reason = rest[++i];
      else if (id === undefined && proposalId(a) !== undefined) id = proposalId(a);
      else id = Number.NaN;
    }
    if (id === undefined || Number.isNaN(id)) {
      deps.io.err(PROPOSAL_USAGE);
      return 2;
    }
    try {
      const r = await daemon(deps).proposalDecide(id, "reject", "cli", { pid: process.pid, ...(reason !== undefined ? { reason } : {}) });
      return r.proposal.state === "rejected" ? (deps.io.out(`p${id} rejected`), 0) : outcome(deps, r.proposal);
    } catch (e) {
      deps.io.err(e instanceof DaemonHttpError ? e.message : failure(e));
      return 1;
    }
  }
  const id = rest.length === 1 ? proposalId(rest[0]) : undefined;
  if (sub !== "confirm" || id === undefined) {
    deps.io.err(PROPOSAL_USAGE);
    return 2;
  }
  if (!(deps.isTTY ?? defaultTTY)()) {
    deps.io.err("mesh proposal confirm asks you in a terminal");
    return 2;
  }
  let client: DaemonClient;
  let p: AideProposal | undefined;
  try {
    client = daemon(deps);
    if ((await client.inSession(process.pid)).inSession) {
      deps.io.err("mesh proposal confirm runs in your own terminal, not inside a session that mesh tracks; confirm it in mesh (T)");
      return 1;
    }
    p = (await client.proposals("all")).proposals.find((x) => x.id === id);
  } catch (e) {
    deps.io.err(e instanceof DaemonHttpError ? e.message : failure(e));
    return 1;
  }
  if (!p) {
    deps.io.err(`no proposal p${id}`);
    return 1;
  }
  if (p.state !== "open") {
    deps.io.err(`p${id} is ${p.state}`);
    return 1;
  }
  // REQ-PR-8: the hold lives 60 s; renew it every 20 s while the question is open.
  let renew: ReturnType<typeof setInterval> | undefined;
  try {
    await client.proposalHold(id);
    renew = setInterval(() => void client.proposalHold(id).catch(() => undefined), HOLD_RENEW_MS);
    renew.unref?.();
    deps.io.out(clean(confirmLine(p, Date.now())));
    const answer = await ask(deps, `Confirm p${id}? [y/N]`);
    if (answer === undefined || !/^(y|yes)$/i.test(answer.trim())) {
      deps.io.out(`not done: p${id}`);
      return 1;
    }
    try {
      return outcome(deps, (await client.proposalDecide(id, "confirm", "cli", { pid: process.pid })).proposal);
    } catch (e) {
      if (!(e instanceof DaemonTimeout)) throw e;
      // The decide goes on in the daemon: read the proposal again and show its state (REQ-TP-1).
      const again = (await client.proposals("all")).proposals.find((x) => x.id === id);
      if (!again) throw e;
      return outcome(deps, again);
    }
  } catch (e) {
    deps.io.err(e instanceof DaemonHttpError ? e.message : failure(e));
    return 1;
  } finally {
    if (renew !== undefined) clearInterval(renew);
    await client.proposalHold(id, true).catch(() => undefined);
  }
}

/** The `proposals` and `proposal` rows of the command table. */
export function proposalRows(c: CliEnv): Command[] {
  return [
    { name: "proposals", summary: "the aide's proposals that wait for you (--all: the decided ones too)", help: PROPOSALS_USAGE, run: (args) => proposalsCommand(args, c) },
    { name: "proposal", summary: "confirm or reject a proposal of the aide", help: PROPOSAL_USAGE, run: (args) => proposalCommand(args, c) },
  ];
}
