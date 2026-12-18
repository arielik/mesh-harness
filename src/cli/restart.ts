// RL-57: restart a session on the installed Claude Code, in place (plan
// docs/plans/2026-12-18-claude-restart-rc.md §4.3, §4.4). Shared by the TUI's U key and `mesh restart`.
import { existsSync, readFileSync, readlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { claudeVersion, compareVersions, helpListsRemoteControl, remoteControlWanted } from "../claude/index.ts";
import { findSession } from "../core/index.ts";
import { capturePane, paneCurrentCommand, paneExists, panePid, respawnPane, run, setPaneOption, type Runner, type TmuxOpts } from "../mux/index.ts";
import { agentOf, InstalledClaude, restartSucceeded, type RestartRefusal, type RestartResult, type Session } from "../protocol/index.ts";
import { DaemonClient, type DaemonStatus } from "./client.ts";
import { passEnv } from "./new-session.ts";
import type { Command } from "./commands.ts";
import { loadConfig, parseArgs, type CliEnv } from "./context.ts";

/** §4.3.6: the programs a pane may run after the exit for the restart to type into it. */
export const RESTART_SHELLS: readonly string[] = ["sh", "bash", "zsh", "fish", "dash"];
/** §4.3.5: how long the old Claude has to exit after `/exit`, and the poll step. */
export const EXIT_WAIT_MS = 30_000;
export const POLL_MS = 500;
/** §4.3.8: how long the restart waits for the new Claude's version. */
export const START_WAIT_MS = 20_000;

/**
 * §4.3.2: what the last input box of a captured Claude pane holds. `empty`: the `❯` line between
 * the two `────` rules has no text; `draft`: it has text (`text` is for tests only, never shown or
 * logged); `dialog`: a Claude question or menu (`enter to confirm`, `❯ 1.`); `resume-question`:
 * the resume-from-summary menu; `busy`: a turn runs (its spinner line, `✶ Thinking… (… esc to
 * interrupt)`, just above the box, review r2 N2 and r3 N2); `vim-normal`: Claude's vim editor mode is in
 * NORMAL (`-- NORMAL --` under the box), where `/exit` would be read as vim keys (review r3 N1); `unknown`: no input box found (the restart refuses, never types).
 */
export type PromptState =
  | { kind: "empty" }
  | { kind: "busy" }
  | { kind: "draft"; text: string }
  | { kind: "dialog" }
  | { kind: "resume-question" }
  | { kind: "vim-normal" }
  | { kind: "unknown" };

/** §4.3.2: read a pane capture (`capturePane` text). Pure; tested on fixtures in src/cli/fixtures/rl57/. */
export function parsePrompt(screen: string): PromptState {
  // A capture may carry colour codes (`capture-pane -e`): the layout is read without them; they are
  // kept only to tell Claude's dim suggested prompt from text the person typed.
  const raw = screen.split("\n");
  const lines = raw.map((l) => stripSgr(l).replace(/\s+$/, ""));
  const isRule = (l: string) => /^\s*─{4,}/.test(l);
  const isPrompt = (l: string) => /^\s*❯/.test(l);
  // The last input box: two rule lines with a `❯` line between them.
  let box: { top: number; bottom: number; prompt: number } | undefined;
  let bottom = -1;
  for (let i = lines.length - 1; i >= 0 && !box; i--) {
    if (!isRule(lines[i] ?? "")) continue;
    if (bottom < 0) {
      bottom = i;
      continue;
    }
    const prompt = lines.slice(i + 1, bottom).findIndex(isPrompt);
    if (prompt >= 0) box = { top: i, bottom, prompt: i + 1 + prompt };
    else bottom = i;
  }
  // A question or menu drawn under the last box (or with no box at all) is what the pane asks now.
  const below = (box ? lines.slice(box.bottom + 1) : lines).join("\n");
  const resume = (t: string) => /Resume from summary/i.test(t) && /Resume full session/i.test(t);
  const menu = (t: string) => /^\s*❯\s*\d+\./m.test(t) || /enter to confirm|esc to cancel|Do you want to proceed\?/i.test(t);
  if (resume(below)) return { kind: "resume-question" };
  if (menu(below)) return { kind: "dialog" };
  if (!box) return { kind: "unknown" };
  // A running turn: Claude draws its spinner line (`✶ Thinking… (12s · esc to interrupt)`) just above
  // the box, the box itself empty. Look at the last few lines above it (a todo list can sit between
  // them); only a line of the spinner's shape counts, not an answer that quotes the words (review r3 N2).
  if (
    lines
      .slice(Math.max(0, box.top - SPINNER_LOOKBACK), box.top)
      .some((l) => SPINNER_LINE.test(l))
  )
    return { kind: "busy" };
  // Vim editor mode in NORMAL: the box reads empty but typed keys are vim commands (review r3 N1).
  if (/^\s*-- NORMAL --/m.test(below)) return { kind: "vim-normal" };
  const inside = lines.slice(box.prompt, box.bottom);
  // Claude draws a suggested next prompt dim (SGR 2) in an empty box; only undimmed text is a draft.
  if (raw.slice(box.prompt, box.bottom).every((l, i) => !undimmedText(i === 0 ? l.replace(/^.*?❯/, "") : l))) return { kind: "empty" };
  const text = inside
    .map((l, i) => (i === 0 ? l.replace(/^\s*❯/, "") : l).trim())
    .filter((l) => l !== "")
    .join("\n");
  // A menu drawn inside rules (Claude's permission and question dialogs draw a rule above them).
  if (resume(inside.join("\n"))) return { kind: "resume-question" };
  if (/^\d+\.\s/.test(text) || menu(inside.join("\n"))) return { kind: "dialog" };
  return text === "" ? { kind: "empty" } : { kind: "draft", text };
}

/** SGR escape sequences (`ESC [ … m`). */
// eslint-disable-next-line no-control-regex -- matching ESC is the point
const SGR = /\x1b\[([0-9;]*)m/g;

/** A line without its SGR codes. */
function stripSgr(l: string): string {
  return l.replace(SGR, "");
}

/** Whether a line (with SGR codes) has visible text that is not dim. */
function undimmedText(l: string): boolean {
  let dim = false;
  let at = 0;
  for (const m of l.matchAll(SGR)) {
    if (!dim && l.slice(at, m.index).trim() !== "") return true;
    for (const p of (m[1] === "" ? "0" : m[1] ?? "0").split(";")) {
      if (p === "2") dim = true;
      else if (p === "0" || p === "22" || p === "") dim = false;
    }
    at = (m.index ?? 0) + m[0].length;
  }
  return !dim && l.slice(at).trim() !== "";
}

/** How many lines above the input box `parsePrompt` looks for a running turn's spinner. */
const SPINNER_LOOKBACK = 12;
/**
 * A spinner line: one glyph that is not a letter, digit, answer or tool mark (`⏺`, `⎿`, `>`, `❯`,
 * `│`), a space, the status text, and a closing `(… esc to interrupt …)` at the end of the line.
 */
const SPINNER_LINE = /^\s*[^\sA-Za-z0-9⏺⎿>❯│]\s+\S.*\([^()]*esc to interrupt[^()]*\)$/i;

/** §2: the Claude session id to resume: the basename of `transcriptPath` (no .jsonl), else the last `claudeSessionIds`. */
export function resumeId(s: Pick<Session, "transcriptPath" | "claudeSessionIds">): string | undefined {
  const fromPath = s.transcriptPath ? basename(s.transcriptPath).replace(/\.jsonl$/, "") : "";
  if (fromPath !== "" && SAFE_ID.test(fromPath)) return fromPath;
  const last = s.claudeSessionIds.at(-1);
  return last !== undefined && SAFE_ID.test(last) ? last : undefined;
}

/** What a Claude session id looks like (a uuid; letters, digits, `-` and `_` to be tolerant). */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * §4.3.3: `[bin, "--resume", id, "--name", name?, "--model", model?, "--permission-mode", mode?,
 * ...rc]`: name (the session's mesh name), model and mode from the live record only when known; `rc`
 * is `--remote-control [name]` (empty when off); `step` the flags a `mesh run` step session keeps
 * (`stepArgv`: `--settings`, `--add-dir`), last because `--add-dir` takes several values.
 */
export function restartArgv(
  s: Pick<Session, "model" | "permissionMode">,
  o: { bin: string; id: string; name?: string | undefined; rc: readonly string[]; step?: readonly string[] | undefined },
): string[] {
  return [
    o.bin,
    "--resume",
    o.id,
    ...(o.name ? ["--name", o.name] : []),
    ...(s.model ? ["--model", s.model] : []),
    ...(s.permissionMode ? ["--permission-mode", s.permissionMode] : []),
    ...o.rc,
    ...(o.step ?? []),
  ];
}

/** The values of `flag` in a command line (`--flag v`, `--flag=v`); `many`: a flag that takes several values. */
export function flagValues(argv: readonly string[], flag: string, many = false): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a.startsWith(`${flag}=`)) out.push(a.slice(flag.length + 1));
    if (a !== flag) continue;
    for (let j = i + 1; j < argv.length && !(argv[j] as string).startsWith("-"); j++) {
      out.push(argv[j] as string);
      if (!many) break;
    }
  }
  return out;
}

/**
 * Review r2 M1: the flags a `mesh run` step session must keep across a restart: `--settings` with
 * the step's deny rules (`settingsFile`, `<stateDir>/step-settings/<step>.json` when it exists,
 * else what the old process had) and `--add-dir` for a design step's extra repos (read from the old
 * process's command line). `[]` for a session with no step; undefined when they cannot be known
 * (no old command line and no settings file to go on, or a design step's folders): the restart refuses.
 */
export function stepArgv(s: Pick<Session, "step">, o: { oldArgv: readonly string[] | undefined; settingsFile: string | undefined; settingsChecked: boolean }): string[] | undefined {
  if (!s.step) return [];
  const old = o.oldArgv;
  if (old === undefined && (!o.settingsChecked || s.step.endsWith(".design"))) return undefined;
  const settings = o.settingsFile !== undefined ? [o.settingsFile] : flagValues(old ?? [], "--settings");
  const dirs = flagValues(old ?? [], "--add-dir", true);
  return [...settings.flatMap((f) => ["--settings", f]), ...dirs.flatMap((d) => ["--add-dir", d])];
}

/** §4.3.3: `argv` as one POSIX shell line, every item single-quoted where needed (typed with `send-keys -l`). */
export function shellLine(argv: readonly string[]): string {
  // A leading `=` (zsh: command path expansion) or `~` is quoted too (review r3 N3).
  return argv.map((a) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(a) && !a.startsWith("=") ? a : `'${a.replace(/'/g, "'\\''")}'`)).join(" ");
}

/** §4.3.1: the one-line text of a refusal (`busy`: "<name> is <state>; restart it when it is idle", …). */
export function refusalText(code: RestartRefusal, s: Session, o?: { installed?: string | undefined }): string {
  const name = shownName(s);
  switch (code) {
    case "busy":
      return `${name} is ${busyWord(s)}; restart it when it is idle`;
    case "no-pane":
      return s.pane === undefined ? `${name} has no tmux pane; mesh can only restart a session in tmux` : `${name} has no live tmux pane or Claude process mesh can reach`;
    case "no-id":
      return `${name} has no Claude session id mesh could resume`;
    case "aide":
      return `${name} is the aide; restart it with: mesh aide restart`;
    case "headless":
      return `${name} is a headless run; it ends on its own`;
    case "opencode":
      return `${name} runs OpenCode, not Claude Code`;
    case "draft":
      return `${name} has text in its prompt; send or clear it first`;
    case "dialog":
      return `${name} shows a Claude question or menu (or a screen mesh cannot read); answer it first`;
    case "current":
      return `${name} already runs the installed Claude Code${o?.installed ? ` (${o.installed})` : ""}`;
    case "vim-normal":
      return `${name} has its prompt in vim NORMAL mode; press i in its pane first`;
    case "copy-mode":
      return `${name} is scrolled back (copy mode); press q in its pane first`;
    case "step-flags":
      return `${name} is a mesh step session and mesh cannot read the flags it started with (its --settings deny rules or --add-dir folders); restart it by hand`;
  }
}

/** RestartResult.name: the session's name, else its sid prefix. */
function shownName(s: Pick<Session, "name" | "sid">): string {
  return s.name ?? s.sid.slice(0, 8);
}

function busyWord(s: Session): string {
  if (s.state === "idle" && s.suspended) return "suspended";
  if (s.state === "idle" && s.shells !== undefined) return "running a command";
  if (s.state === "idle" && s.launching) return "starting";
  // An idle record with a running turn on screen (parsePrompt `busy`): the record is behind.
  return s.state === "needs_you" ? "waiting for you" : s.state === "idle" ? "working" : s.state;
}

/**
 * §4.3.1 / D5, the checks that need no pane read (the TUI uses it to refuse without asking):
 * the refusal a session gets, or undefined when the restart may go on to read its pane.
 * `aide`: the sids of the live aide sessions (`SessionsResponse.aide`).
 */
export function restartRefusal(s: Session, o: { aide?: readonly string[] | undefined; installed?: string | undefined; force?: boolean | undefined } = {}): RestartRefusal | undefined {
  if (agentOf(s) === "opencode") return "opencode";
  if (s.role === "aide" || o.aide?.includes(s.sid)) return "aide";
  if (s.kind === "print" || s.kind === "background" || s.bgId !== undefined) return "headless";
  if (s.pane === undefined) return "no-pane";
  if (s.state !== "idle" || s.suspended || s.shells !== undefined || s.launching) return "busy";
  if (s.pid === undefined) return "no-pane";
  if (resumeId(s) === undefined) return "no-id";
  if (!o.force && o.installed !== undefined && s.claudeVersion !== undefined && compareVersions(s.claudeVersion, o.installed) >= 0) return "current";
  return undefined;
}

export interface RestartDeps {
  /** tmux runner and timeout; the server is the session's `tmuxSocket`. */
  tmux: Pick<TmuxOpts, "runner" | "timeoutMs">;
  /** Fresh read of the session (`sessions`, also gives the aide sids) and registering the new process (`launch`, §4.3.7). */
  daemon: Pick<DaemonClient, "sessions" | "launch"> & Partial<Pick<DaemonClient, "restartLog">>;
  /** The installed Claude (D2); undefined when unknown. */
  installed: InstalledClaude | undefined;
  /** D7/D8 resolved by the caller (config, env, --no-remote-control): add `--remote-control <name>` when the installed Claude has it. */
  remoteControl: boolean;
  /** `MESH_CLAUDE_BIN || "claude"`. */
  claudeBin: string;
  /**
   * The caller's environment: a Claude pane is respawned with `-e` for its `passEnv` names (PATH,
   * MESH_CONFIG_DIR, MESH_STATE_DIR, ...), as `mesh new` starts one; tmux does not keep a pane's own
   * `-e` values across `respawn-pane` (review r1 M1).
   */
  env?: Record<string, string | undefined> | undefined;
  /** Restart a session already on the installed version (`current` is not refused). */
  force?: boolean | undefined;
  /** Where `mesh run` writes a step's settings (`<stateDir>/step-settings/<step>.json`, review r2 M1). */
  stateDir?: string | undefined;
  /** The command line of a live pid, or undefined; default reads /proc/<pid>/cmdline. */
  argvOf?: ((pid: number) => readonly string[] | undefined) | undefined;
  /** The version a live pid runs (its exe, D1), or undefined; default reads /proc. */
  exeVersion?: ((pid: number) => string | undefined) | undefined;
  /** True while pid runs; default `process.kill(pid, 0)`. */
  pidAlive?: ((pid: number) => boolean) | undefined;
  now?: (() => number) | undefined;
  sleep?: ((ms: number) => Promise<void>) | undefined;
}

/**
 * §4.3: restart one session on the installed Claude, in its own pane, resuming the same conversation
 * with its name, model, permission mode and Remote Control. Refuses (nothing typed) per §4.3.1;
 * otherwise `/exit`, wait, then type the resume line (shell pane) or `respawn-pane` (Claude pane).
 * Never throws for an expected failure: the code says what happened.
 */
export async function restartSession(s: Session, deps: RestartDeps): Promise<RestartResult> {
  const r = await restartSteps(s, deps);
  // §4.3: the daemon logs `restart <sid> <code>` for every outcome (no prompt text). Best effort: an
  // older daemon has no route, and the restart already happened.
  if (deps.daemon.restartLog) await deps.daemon.restartLog(s.sid, r.code).catch(() => undefined);
  return r;
}

async function restartSteps(s: Session, deps: RestartDeps): Promise<RestartResult> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pidAlive = deps.pidAlive ?? defaultPidAlive;
  const exeVersion = deps.exeVersion ?? defaultExeVersion;
  const installed = deps.installed?.version;

  // 1. A fresh read of the session.
  let fresh: Session;
  let aide: readonly string[] | undefined;
  try {
    const data = await deps.daemon.sessions();
    aide = data.aide;
    fresh = data.sessions.find((x) => x.sid === s.sid) ?? { ...s, state: "ended" };
  } catch (e) {
    return result("failed", s, `${shownName(s)}: could not read the session from the daemon: ${msg(e)}`);
  }
  const from = fresh.claudeVersion;
  const res = (code: RestartResult["code"], text: string, to?: string): RestartResult => ({ ...result(code, fresh, text), ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const refuse = (code: RestartRefusal) => res(code, refusalText(code, fresh, { installed }));
  const refusal = restartRefusal(fresh, { aide, installed, force: deps.force });
  if (refusal) return refuse(refusal);
  const pane = fresh.pane as string;
  const oldPid = fresh.pid as number;
  const id = resumeId(fresh) as string;
  const tmux: TmuxOpts = { ...deps.tmux, ...(fresh.tmuxSocket ? { socketPath: fresh.tmuxSocket } : {}) };
  if (!(await paneExists(pane, tmux)) || !pidAlive(oldPid)) return refuse("no-pane");

  // A mesh run step session keeps its deny rules and extra folders (review r2 M1).
  const settingsFile = fresh.step && deps.stateDir ? join(deps.stateDir, "step-settings", `${fresh.step}.json`) : undefined;
  const step = stepArgv(fresh, {
    oldArgv: fresh.step ? (deps.argvOf ?? defaultArgvOf)(oldPid) : undefined,
    settingsFile: settingsFile !== undefined && existsSync(settingsFile) ? settingsFile : undefined,
    settingsChecked: settingsFile !== undefined,
  });
  if (step === undefined) return refuse("step-flags");

  // 2. The prompt must be empty: a draft would be sent with `/exit` appended. A pane in copy mode
  // would take the keys itself (review r2 N1).
  if (await paneInMode(pane, tmux)) return refuse("copy-mode");
  const prompt = parsePrompt(await capturePane(pane, tmux, true));
  if (prompt.kind === "draft") return refuse("draft");
  if (prompt.kind === "busy") return refuse("busy");
  if (prompt.kind === "vim-normal") return refuse("vim-normal");
  if (prompt.kind !== "empty") return refuse("dialog");

  // 3. The resume line, with the name, model, mode and Remote Control (D7, D8). Only a session that
  // has a mesh name gets --name (§2: keep its current name; an unnamed one is not renamed).
  const name = fresh.name;
  const rc = deps.remoteControl && deps.installed?.remoteControl === true ? ["--remote-control", ...(name ? [name] : [])] : [];
  const argv = restartArgv(fresh, { bin: deps.claudeBin, id, name, rc, step });

  // 4. Claude is the pane's own process: keep the pane when it exits.
  const claudePane = (await panePid(pane, tmux)) === oldPid;
  if (claudePane && !(await setPaneOption(pane, "remain-on-exit", "on", tmux))) return res("failed", `${shownName(fresh)}: could not set remain-on-exit on ${pane}`);
  const restore = async () => {
    if (claudePane) await setPaneOption(pane, "remain-on-exit", undefined, tmux);
  };

  // 5. /exit, then wait for the old process to end.
  if (!(await sendLiteral(pane, "/exit", tmux)) || !(await sendKey(pane, "Enter", tmux))) {
    await restore();
    return res("failed", `${shownName(fresh)}: could not type /exit into ${pane}`);
  }
  const exitStart = now();
  while (pidAlive(oldPid)) {
    if (now() - exitStart >= EXIT_WAIT_MS) {
      await restore();
      return res("exit-timeout", `${shownName(fresh)} did not exit within ${EXIT_WAIT_MS / 1000} s; nothing else was typed`);
    }
    await sleep(POLL_MS);
  }

  // 6. Start the new Claude.
  if (claudePane) {
    // No -c: tmux keeps the pane's start directory, the folder the conversation belongs to
    // (fresh.cwd follows Claude's cd, and claude --resume looks the id up by folder; review r1 M2).
    // The environment is given again: the program respawn-pane starts does not get the pane's own -e
    // values (review r1 M1), and a mesh run window needs its step and autopilot back.
    const env = { ...passEnv(deps.env ?? {}), ...(fresh.step ? { MESH_STEP: fresh.step } : {}), ...(fresh.autopilot ? { MESH_AUTOPILOT: fresh.autopilot } : {}) };
    const r = await respawnPane(pane, { argv, env }, tmux);
    await restore();
    if (!r.ok) return res("failed", `${shownName(fresh)} exited but tmux could not respawn ${pane}: ${r.error}`);
  } else {
    const cmd = await paneCurrentCommand(pane, tmux);
    if (cmd === undefined || !RESTART_SHELLS.includes(cmd)) return res("not-shell", `${shownName(fresh)} exited but its pane runs ${cmd ?? "nothing mesh can see"}, not a shell; nothing was typed`);
    if (!(await sendLiteral(pane, shellLine(argv), tmux)) || !(await sendKey(pane, "Enter", tmux))) return res("failed", `${shownName(fresh)} exited but mesh could not type the resume line into ${pane}`);
  }

  // 7. Register the new process so the row keeps its name before its first hook.
  let note = "";
  try {
    await deps.daemon.launch({ pane, cwd: fresh.cwd, ...(name ? { name } : {}), ...(fresh.step ? { step: fresh.step } : {}), ...(fresh.tmuxSocket ? { tmuxSocket: fresh.tmuxSocket } : {}) });
  } catch (e) {
    note = ` (the daemon did not register it: ${msg(e)})`;
  }

  // 8. Wait for the new Claude: its version, or Claude's resume question.
  const startAt = now();
  let to: string | undefined;
  for (;;) {
    const screen = parsePrompt(await capturePane(pane, tmux));
    if (screen.kind === "resume-question") return res("resume-question", `${shownName(fresh)} waits at Claude's resume question; answer it in its pane${note}`, to);
    to ??= await newVersion();
    if (to !== undefined && (screen.kind === "empty" || screen.kind === "draft")) break;
    if (now() - startAt >= START_WAIT_MS) break;
    await sleep(POLL_MS);
  }
  if (to === undefined) return res("started", `${shownName(fresh)} restarted; its new Claude has not reported a version yet${note}`);
  return res("ok", `${shownName(fresh)} restarted on Claude ${to}${from && from !== to ? ` (was ${from})` : ""}${note}`, to);

  /** The version of the new Claude in the pane: the pane process (Claude pane) or the pane's live session (shell pane). */
  async function newVersion(): Promise<string | undefined> {
    let pid = claudePane ? await panePid(pane, tmux) : undefined;
    let recorded: string | undefined;
    try {
      const live = (await deps.daemon.sessions()).sessions.find((x) => x.state !== "ended" && x.pane === pane && x.pid !== undefined && x.pid !== oldPid);
      if (live?.pid !== undefined && (pid === undefined || live.pid === pid)) {
        pid = live.pid;
        recorded = live.claudeVersion;
      }
    } catch {
      // the daemon may be busy; the next poll asks again
    }
    if (pid === undefined || pid === oldPid || !pidAlive(pid)) return undefined;
    // A recorded version equal to the old one can be the old process's last transcript line (no exe
    // version: review r2 M2); it is not taken as the new one.
    return exeVersion(pid) ?? (recorded !== undefined && recorded !== from ? recorded : undefined);
  }
}

function result(code: RestartResult["code"], s: Session, text: string): RestartResult {
  return { code, sid: s.sid, name: shownName(s), text };
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function tmuxBase(o: TmuxOpts): string[] {
  if (o.socketName) return ["-L", o.socketName];
  if (o.socketPath) return ["-S", o.socketPath];
  return [];
}

/** `send-keys -l`: the text typed literally (no key names), never through a shell. */
async function sendLiteral(pane: string, text: string, o: TmuxOpts): Promise<boolean> {
  const runner = o.runner ?? run;
  return (await runner("tmux", [...tmuxBase(o), "send-keys", "-t", pane, "-l", "--", text], { timeoutMs: o.timeoutMs ?? 10_000 })).code === 0;
}

async function sendKey(pane: string, key: string, o: TmuxOpts): Promise<boolean> {
  const runner = o.runner ?? run;
  return (await runner("tmux", [...tmuxBase(o), "send-keys", "-t", pane, key], { timeoutMs: o.timeoutMs ?? 10_000 })).code === 0;
}

/** `#{pane_in_mode}`: the pane is in copy mode (or another tmux mode); false when tmux cannot say. */
async function paneInMode(pane: string, o: TmuxOpts): Promise<boolean> {
  const runner = o.runner ?? run;
  const r = await runner("tmux", [...tmuxBase(o), "display-message", "-p", "-t", pane, "#{pane_in_mode}"], { timeoutMs: o.timeoutMs ?? 10_000 });
  return r.code === 0 && r.stdout.trim() === "1";
}

/** The command line of a live pid from /proc (Linux), or undefined. */
function defaultArgvOf(pid: number): readonly string[] | undefined {
  try {
    const parts = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
    if (parts.at(-1) === "") parts.pop();
    return parts.length ? parts : undefined;
  } catch {
    return undefined;
  }
}

function defaultPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** D1 (the CLI may not import the daemon): the version `/proc/<pid>/exe` names, when its basename is one. */
function defaultExeVersion(pid: number): string | undefined {
  try {
    const v = basename(readlinkSync(`/proc/${pid}/exe`));
    return /^\d+\.\d+\.\d+$/.test(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

export const RESTART_USAGE = [
  "usage: mesh restart <session>|--outdated [--yes] [--force] [--no-remote-control]",
  "  restart a session on the installed Claude Code in its own pane, resuming the same conversation.",
].join("\n");

const RESTART_FLAGS = new Set(["yes", "force", "outdated", "no-remote-control"]);

/**
 * D2 for the CLI: the installed Claude the daemon reports (`status.claude`), else read here
 * (`<bin> --version`, `<bin> --help`) when the daemon is older.
 */
async function installedClaude(d: Pick<DaemonClient, "status">, runner: Runner, bin: string, now: number): Promise<InstalledClaude | undefined> {
  try {
    const st = (await d.status()) as DaemonStatus & { claude?: unknown };
    const p = InstalledClaude.partial({ checkedAt: true }).safeParse(st.claude);
    if (p.success) return { version: p.data.version, remoteControl: p.data.remoteControl, checkedAt: p.data.checkedAt ?? now };
  } catch {
    // read it here
  }
  const version = await claudeVersion(runner, bin);
  if (version === undefined) return undefined;
  const help = await runner(bin, ["--help"], { timeoutMs: 10_000 });
  return { version, remoteControl: help.code === 0 && helpListsRemoteControl(help.stdout), checkedAt: now };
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

/**
 * `t`: test seams passed on to restartSession.
 * §4.4: `mesh restart <session>|--outdated [--yes] [--force] [--no-remote-control]`. One session by
 * name, sid or pane (like `mesh jump`), or every outdated idle session, one after another, a line
 * each. Asks first unless --yes; without a terminal and --yes it exits 2. Exit 0 when every restart
 * it tried ended ok, started or at the resume question; 1 otherwise.
 */
export function restartCommand(c: CliEnv, t: Pick<RestartDeps, "exeVersion" | "pidAlive" | "now" | "sleep"> = {}): Command {
  return {
    name: "restart",
    summary: "restart a session on the installed Claude Code in its pane: mesh restart <session>|--outdated [--yes]",
    help: [
      RESTART_USAGE,
      "  --outdated            every idle session that runs an older Claude Code than the installed one",
      "  --yes                 do not ask first (needed without a terminal)",
      "  --force               restart a session already on the installed version too",
      "  --no-remote-control   resume without --remote-control (it is on by default: mesh setup --remote-control)",
      "  A session is restarted only when it is idle with an empty prompt; nothing is typed otherwise.",
    ].join("\n"),
    async run(args) {
      const a = parseArgs(args);
      const unknown = [...a.flags.keys()].filter((k) => !RESTART_FLAGS.has(k));
      const outdated = a.has("outdated");
      if (unknown.length || (outdated ? a.positional.length !== 0 : a.positional.length !== 1)) {
        c.io.err(unknown.length ? `unknown option --${unknown[0]}\n${RESTART_USAGE}` : RESTART_USAGE);
        return 2;
      }
      let d: DaemonClient;
      let config;
      try {
        config = loadConfig(c.paths);
        d = new DaemonClient(config);
      } catch (e) {
        c.io.err(msg(e));
        return 1;
      }
      let data;
      try {
        data = await d.sessions();
      } catch (e) {
        c.io.err(msg(e));
        return 1;
      }
      const runner = c.runner ?? run;
      const claudeBin = c.env.MESH_CLAUDE_BIN || "claude";
      const installed = await installedClaude(d, runner, claudeBin, Date.now());
      const force = a.has("force");
      const refusalOf = (s: Session) => restartRefusal(s, { aide: data.aide, installed: installed?.version, force });

      let targets: Session[];
      if (outdated) {
        const old = data.sessions.filter((s) => s.state !== "ended" && s.claudeOutdated === true);
        if (old.length === 0) {
          c.io.out(installed ? `No session runs an older Claude Code than ${installed.version}.` : "No session is known to run an older Claude Code.");
          return 0;
        }
        // The aide, headless runs and sessions that are not idle are skipped, not failed (D6: idle sessions).
        targets = [];
        for (const s of old) {
          const r = refusalOf(s);
          if (r === undefined) targets.push(s);
          else c.io.out(`${shownName(s)}: skipped: ${refusalText(r, s, { installed: installed?.version })}`);
        }
        if (targets.length === 0) return 0;
      } else {
        const target = a.positional[0] as string;
        const s = findSession(data.sessions, target);
        if (!s) {
          c.io.err(`no live session matches "${target}"`);
          return 1;
        }
        const r = refusalOf(s);
        if (r !== undefined) {
          c.io.err(`${shownName(s)}: ${refusalText(r, s, { installed: installed?.version })}${r === "current" ? "; --force restarts it anyway" : ""}`);
          return 1;
        }
        targets = [s];
      }

      if (!a.has("yes")) {
        if (!c.readLine && !process.stdin.isTTY) {
          c.io.err("mesh restart asks before it restarts a session: run it in a terminal, or add --yes");
          return 2;
        }
        const on = installed ? ` on Claude ${installed.version}` : "";
        const what = targets.length === 1 ? shownName(targets[0] as Session) : `${targets.length} sessions (${targets.map(shownName).join(", ")})`;
        const answer = await ask(c, `restart ${what}${on}? [y/N] `);
        if (!/^y(es)?$/i.test((answer ?? "").trim())) {
          c.io.out("Not restarted.");
          return 1;
        }
      }

      const deps: RestartDeps = {
        tmux: { runner },
        daemon: d,
        installed,
        remoteControl: !a.has("no-remote-control") && remoteControlWanted({ config, env: c.env }),
        claudeBin,
        env: c.env,
        stateDir: c.paths.stateDir,
        force,
        ...t,
      };
      let ok = true;
      for (const s of targets) {
        const r = await restartSession(s, deps);
        (restartSucceeded(r.code) ? c.io.out : c.io.err)(`${r.name}: ${r.text}`);
        if (!restartSucceeded(r.code)) ok = false;
      }
      return ok ? 0 : 1;
    },
  };
}
