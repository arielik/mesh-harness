// tmux adapter (plan §6.4, §7, §9). Every function takes the server to talk to: the socket path a
// session reported ($TMUX), a named socket (tests use `-L`), or the default server.

import { run, type Runner } from "./exec.ts";

export interface TmuxServer {
  /** Socket path, e.g. the first field of $TMUX. */
  socketPath?: string | undefined;
  /** Named socket (`tmux -L <name>`), used by tests. */
  socketName?: string | undefined;
}

export interface TmuxOpts extends TmuxServer {
  runner?: Runner;
  /** RL-49: the timeout of each tmux call (default 10 s). */
  timeoutMs?: number | undefined;
}

function base(o: TmuxServer): string[] {
  if (o.socketName) return ["-L", o.socketName];
  if (o.socketPath) return ["-S", o.socketPath];
  return [];
}

async function tmux(o: TmuxOpts, args: string[], input?: string) {
  const runner = o.runner ?? run;
  return runner("tmux", [...base(o), ...args], { timeoutMs: o.timeoutMs ?? 10_000, ...(input !== undefined ? { input } : {}) });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Type `text` into a pane as one bracketed paste, then press Enter separately (spike S8).
 * Callers must first confirm the prompt is free (no dialog open): see core `promptIsFree`.
 */
export async function pasteToPane(pane: string, text: string, o: TmuxOpts = {}): Promise<boolean> {
  const buffer = `mesh-${process.pid}-${Date.now()}`;
  if ((await tmux(o, ["load-buffer", "-b", buffer, "-"], text)).code !== 0) return false;
  if ((await tmux(o, ["paste-buffer", "-p", "-d", "-b", buffer, "-t", pane])).code !== 0) return false;
  await sleep(150);
  return (await tmux(o, ["send-keys", "-t", pane, "Enter"])).code === 0;
}

/** RL-26: send one key to a pane (e.g. `Escape`, the agent's interrupt key). */
export async function sendKeyToPane(pane: string, key: string, o: TmuxOpts = {}): Promise<boolean> {
  return (await tmux(o, ["send-keys", "-t", pane, key])).code === 0;
}

/**
 * Show a pane in the current client (the caller runs inside tmux on the same server). RL-49 REQ-TS-6:
 * on a failure, `error` is the trimmed stderr of `switch-client`, else `exit <code>`.
 */
export async function jumpToPane(pane: string, o: TmuxOpts = {}): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await tmux(o, ["switch-client", "-t", pane]);
  if (r.code !== 0) return { ok: false, error: r.stderr.trim() || `exit ${r.code}` };
  await tmux(o, ["select-window", "-t", pane]);
  await tmux(o, ["select-pane", "-t", pane]);
  return { ok: true };
}

export async function paneExists(pane: string, o: TmuxOpts = {}): Promise<boolean> {
  const r = await tmux(o, ["display-message", "-p", "-t", pane, "#{pane_id}"]);
  return r.code === 0 && r.stdout.trim() === pane;
}

export async function hasSession(name: string, o: TmuxOpts = {}): Promise<boolean> {
  return (await tmux(o, ["has-session", "-t", `=${name}`])).code === 0;
}

export interface WindowSpec {
  name: string;
  cwd: string;
  /** argv of the program to run in the window (run without a shell). */
  argv: string[];
  env?: Record<string, string>;
}

function windowArgs(w: WindowSpec): string[] {
  const env = Object.entries(w.env ?? {}).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  return ["-n", w.name, "-c", w.cwd, ...env, "-P", "-F", "#{pane_id}", ...w.argv];
}

/** Create a detached session with a first window; returns its pane id. */
export async function newSession(session: string, w: WindowSpec, o: TmuxOpts = {}): Promise<string> {
  const r = await tmux(o, ["new-session", "-d", "-s", session, "-x", "220", "-y", "50", ...windowArgs(w)]);
  if (r.code !== 0) throw new Error(`tmux new-session failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

/** Add a window to a session; returns its pane id. */
export async function newWindow(session: string, w: WindowSpec, o: TmuxOpts = {}): Promise<string> {
  const r = await tmux(o, ["new-window", "-d", "-t", `=${session}:`, ...windowArgs(w)]);
  if (r.code !== 0) throw new Error(`tmux new-window failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

/** RL-56: window names of a session (`list-windows -t =<session>: -F #{window_name}`); [] when it fails. */
export async function listWindows(session: string, o: TmuxOpts = {}): Promise<string[]> {
  const r = await tmux(o, ["list-windows", "-t", `=${session}:`, "-F", "#{window_name}"]);
  if (r.code !== 0) return [];
  return r.stdout
    .split("\n")
    .map((l) => l.replace(/\r$/, ""))
    .filter((l) => l !== "");
}

/**
 * RL-56: argv to attach this terminal to a session's window:
 * `["tmux", ...base(o), "attach-session", "-t", "=<session>:<window>"]`. Nothing is run.
 */
export function attachArgv(session: string, window: string, o: TmuxServer = {}): string[] {
  return ["tmux", ...base(o), "attach-session", "-t", `=${session}:${window}`];
}

/** Bind `prefix + key` to go back to the mesh window (window index or name, default 0). Affects the whole tmux server. */
export async function bindReturnKey(session: string, key: string, o: TmuxOpts = {}, window = "0"): Promise<void> {
  await tmux(o, ["bind-key", key, "switch-client", "-t", `=${session}:${window}`]);
}

/** The text a pane shows, or undefined when it no longer exists. */
export async function paneText(pane: string, o: TmuxOpts = {}): Promise<string | undefined> {
  if (!(await paneExists(pane, o))) return undefined;
  const r = await tmux(o, ["capture-pane", "-p", "-t", pane]);
  return r.code === 0 ? r.stdout : undefined;
}

/** The socket path of the tmux server a pane runs on. */
export async function paneSocket(pane: string, o: TmuxOpts = {}): Promise<string | undefined> {
  const r = await tmux(o, ["display-message", "-p", "-t", pane, "#{socket_path}"]);
  return r.code === 0 && r.stdout.trim() ? r.stdout.trim() : undefined;
}

/** RL-45: kill a pane (`kill-pane`); true on exit 0. */
export async function killPane(pane: string, o: TmuxOpts = {}): Promise<boolean> {
  return (await tmux(o, ["kill-pane", "-t", pane])).code === 0;
}

/** RL-45: the name of the window a pane is in, or undefined when tmux cannot tell (the pane is gone). */
export async function windowName(pane: string, o: TmuxOpts = {}): Promise<string | undefined> {
  const r = await tmux(o, ["display-message", "-p", "-t", pane, "#{window_name}"]);
  return r.code === 0 ? r.stdout.trim() : undefined;
}

/**
 * RL-49 REQ-TS-2: the session and window a pane is in, and the number of windows of that session.
 * Undefined on a non-zero exit or when the output does not split into three fields. A gone pane on
 * tmux 3.4 exits 0 with empty fields; the caller treats empty fields as "not found".
 */
export async function paneWhere(pane: string, o: TmuxOpts = {}): Promise<{ session: string; window: string; windows: number } | undefined> {
  const r = await tmux(o, ["display-message", "-p", "-t", pane, "#{session_name}\t#{window_name}\t#{session_windows}"]);
  if (r.code !== 0) return undefined;
  const f = r.stdout.replace(/\r?\n$/, "").split("\t");
  if (f.length !== 3) return undefined;
  const n = Number.parseInt(f[2] ?? "", 10);
  return { session: f[0] ?? "", window: f[1] ?? "", windows: Number.isFinite(n) ? n : 0 };
}

/** RL-49 REQ-TS-1: set one option of one session (`set-option -t =<session>:`); false on a non-zero exit. No `-g`. */
export async function setSessionOption(session: string, option: string, value: string, o: TmuxOpts = {}): Promise<boolean> {
  return (await tmux(o, ["set-option", "-t", `=${session}:`, option, value])).code === 0;
}

/** RL-49 REQ-TS-2: the most clients that `moveClientsBack` moves. */
const MOVE_CLIENTS_MAX = 4;

/**
 * RL-49 REQ-TS-2: move each client that shows `session` (at most 4) back to its own last session
 * (`switch-client -c <client> -l`). Each call has a 3 s timeout. Returns the number of clients moved.
 * A failed call is not an error. It sets no option and binds no key.
 */
export async function moveClientsBack(session: string, o: TmuxOpts = {}): Promise<number> {
  const so = { ...o, timeoutMs: 3_000 };
  const r = await tmux(so, ["list-clients", "-t", `=${session}:`, "-F", "#{client_name}"]);
  if (r.code !== 0) return 0;
  const clients = r.stdout
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .slice(0, MOVE_CLIENTS_MAX);
  let moved = 0;
  for (const c of clients) if ((await tmux(so, ["switch-client", "-c", c, "-l"])).code === 0) moved++;
  return moved;
}

/** RL-45: the text of `tmux -V`, or undefined when tmux does not run. */
export async function tmuxVersion(o: TmuxOpts = {}): Promise<string | undefined> {
  const r = await tmux(o, ["-V"]);
  const v = r.stdout.trim();
  return r.code === 0 && v ? v : undefined;
}

export async function capturePane(pane: string, o: TmuxOpts = {}): Promise<string> {
  return (await tmux(o, ["capture-pane", "-p", "-t", pane])).stdout;
}

export async function killServer(o: TmuxOpts = {}): Promise<void> {
  await tmux(o, ["kill-server"]);
}

/** Parse $TMUX ("socket,pid,session") into a server reference. */
export function serverFromEnv(tmuxEnv: string | undefined): TmuxServer | undefined {
  const socketPath = tmuxEnv?.split(",")[0];
  return socketPath ? { socketPath } : undefined;
}
