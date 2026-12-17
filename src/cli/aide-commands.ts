// RL-44 REQ-AD-3 (docs/specs/RL-44.md): `mesh aide`, `mesh aide status`, `mesh aide notes`, the
// `pack` row (src/cli/aide-pack-commands.ts) and the rows reserved for LC-4. `mesh aide` asks the
// daemon for a ticket and runs Claude Code in the person's terminal, with mesh's tools only.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { isAbsolute, resolve } from "node:path";
import { AIDE_ENV_UNSET, claudeVersion, compareVersions, MIN_AIDE_CLAUDE_VERSION, run as runProgram } from "../claude/index.ts";
import { age } from "../core/index.ts";
import { packCommand } from "./aide-pack-commands.ts";
import { DaemonClient, DaemonHttpError, DaemonUnreachable } from "./client.ts";
import type { Command } from "./commands.ts";
import { loadConfig, NotSetUp, type CliEnv } from "./context.ts";
import { NOT_RUNNING } from "./status-commands.ts";

export const AIDE_USAGE = [
  "usage: mesh aide [--dir DIR]     run the aide (Claude Code with mesh's read tools) in this terminal",
  "       mesh aide status [--json]     the aide's state",
  "       mesh aide notes [--confirm <id> | --reject <id>]     the aide's notes and standing instructions",
  "       mesh aide pack add <dir> | ls | rm <name>     the aide's packs",
].join("\n");

/** The rows of `mesh aide` that LC-4 fills. */
const LATER = new Set(["ask", "start", "stop", "restart", "log"]);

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
  if (e instanceof DaemonUnreachable || e instanceof NotSetUp) return NOT_RUNNING;
  return e instanceof Error ? e.message : String(e);
}

function daemon(c: CliEnv): DaemonClient {
  return new DaemonClient(loadConfig(c.paths));
}

/** `mesh aide ...` (REQ-AD-3). */
export async function aideCommand(args: readonly string[], deps: AideDeps): Promise<number> {
  const sub = args[0];
  if (sub !== undefined && LATER.has(sub)) {
    deps.io.err(`mesh aide ${sub} comes with a later release`);
    return 2;
  }
  if (sub === "status") return await statusSub(args.slice(1), deps);
  if (sub === "notes") return await notesSub(args.slice(1), deps);
  if (sub === "pack") return await packCommand(args.slice(1), deps);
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
  c.io.out(parts.join(" · "));
  if (typeof s.reason === "string") c.io.out(`! aide: ${s.reason}`);
  return 0;
}

const hhmm = (t: unknown) => (typeof t === "number" ? new Date(t).toISOString().slice(11, 16) : "--:--");

function entryLine(i: Record<string, unknown>): string {
  const op = i.op === "forget" ? `forget i${String(i.target)}` : "instruct";
  return `i${String(i.id)}  ${String(i.state).padEnd(7)}  ${op}  ${hhmm(i.at)} UTC  from ${String(i.from)}  ${String(i.text)}`;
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
