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
export async function jumpToPane(pane: string, o: TmuxOpts = {}, client?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  // RL-59 WP5: `client` (a tmux client name, e.g. from a key binding's #{client_name}) picks the client to switch.
  const r = await tmux(o, ["switch-client", ...(client ? ["-c", client] : []), "-t", pane]);
  if (r.code !== 0) return { ok: false, error: r.stderr.trim() || `exit ${r.code}` };
  await tmux(o, ["select-window", "-t", pane]);
  await tmux(o, ["select-pane", "-t", pane]);
  return { ok: true };
}

export async function paneExists(pane: string, o: TmuxOpts = {}): Promise<boolean> {
  const r = await tmux(o, ["display-message", "-p", "-t", pane, "#{pane_id}"]);
  return r.code === 0 && r.stdout.trim() === pane;
}

/** RL-62: the active pane of a session (`display-message -p -t =<session>: #{pane_id}`), or undefined. */
export async function sessionPane(session: string, o: TmuxOpts = {}): Promise<string | undefined> {
  const r = await tmux(o, ["display-message", "-p", "-t", `=${session}:`, "#{pane_id}"]);
  const pane = r.stdout.trim();
  return r.code === 0 && pane.startsWith("%") ? pane : undefined;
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

/**
 * RL-59 WP5: bind `prefix + key` to `command` only when the key is free on the server (`list-keys` shows no
 * binding) or already holds a binding `ours` recognises (then it is refreshed). Never overrides a user's
 * binding. "kept": the key holds another binding; "failed": tmux could not tell (no server, an error).
 */
export async function bindKeyIfFree(key: string, command: readonly string[], ours: (binding: string) => boolean, o: TmuxOpts = {}): Promise<"bound" | "kept" | "failed"> {
  const r = await tmux(o, ["list-keys", "-T", "prefix", key]);
  const shown = r.stdout.trim();
  const free = r.code === 0 ? shown === "" : /unknown key/i.test(r.stderr + r.stdout);
  if (!free && (r.code !== 0 || !ours(shown))) return r.code === 0 ? "kept" : "failed";
  return (await tmux(o, ["bind-key", "-T", "prefix", key, ...command])).code === 0 ? "bound" : "failed";
}

/**
 * RL-59 WP5: show a line in a tmux client's status line (`display-message -c`); true on exit 0. tmux
 * expands formats (`#{...}`, `#[...]`, `#(...)`) in the text, so every `#` is doubled (RL-59 F1 S2):
 * text that agents wrote shows as it is. The caller removes control characters.
 */
export async function displayMessage(client: string, text: string, o: TmuxOpts = {}): Promise<boolean> {
  return (await tmux(o, ["display-message", "-c", client, escapeFormat(text)])).code === 0;
}

/** RL-59 F1 S2: text tmux shows literally where it expands formats (`#` doubled). */
export function escapeFormat(text: string): string {
  return text.replace(/#/g, "##");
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

/**
 * When the program in `pane` (the only pane of `session`) exits, move the client that shows `session` to `returnTo`
 * and close `session`. With only `detach-on-destroy off`, tmux moves the client to the most recently active other
 * session, which is often not the one the person came from. It sets a `pane-died` hook on the session, then
 * `remain-on-exit on` on the pane's window (only once the hook is there, so a dead pane never stays). Names with
 * characters other than letters, digits, `_` and `-` are refused (false): they go into a tmux command string.
 */
export async function returnOnExit(session: string, pane: string, returnTo: string, o: TmuxOpts = {}): Promise<boolean> {
  const safe = /^[\w-]+$/;
  if (!safe.test(session) || !safe.test(returnTo) || session === returnTo) return false;
  const hook = `if-shell -F '#{session_attached}' 'switch-client -t =${returnTo}:' ; kill-session -t =${session}`;
  if ((await tmux(o, ["set-hook", "-t", `=${session}:`, "pane-died", hook])).code !== 0) return false;
  return (await tmux(o, ["set-option", "-w", "-t", pane, "remain-on-exit", "on"])).code === 0;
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

/** RL-57: one `#{format}` of a pane (`display-message -p`), trimmed; undefined on a non-zero exit or an empty answer. */
async function paneFormat(pane: string, format: string, o: TmuxOpts): Promise<string | undefined> {
  const r = await tmux(o, ["display-message", "-p", "-t", pane, format]);
  const v = r.stdout.trim();
  return r.code === 0 && v !== "" ? v : undefined;
}

/** RL-57: the pid of the pane's own process (`#{pane_pid}`), or undefined (gone pane, tmux error). */
export async function panePid(pane: string, o: TmuxOpts = {}): Promise<number | undefined> {
  const v = await paneFormat(pane, "#{pane_pid}", o);
  const n = v === undefined ? Number.NaN : Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** The pane of each pane process on the server (`list-panes -a`): `#{pane_pid}` → pane id. Empty on a tmux error. */
export async function panesByPid(o: TmuxOpts = {}): Promise<Map<number, string>> {
  const r = await tmux(o, ["list-panes", "-a", "-F", "#{pane_pid} #{pane_id}"]);
  const out = new Map<number, string>();
  if (r.code !== 0) return out;
  for (const line of r.stdout.split("\n")) {
    const m = /^(\d+) (%\d+)\s*$/.exec(line);
    if (m) out.set(Number(m[1]), m[2] as string);
  }
  return out;
}

/** RL-57: the name of the pane's foreground program (`#{pane_current_command}`, e.g. `bash`), or undefined. */
export async function paneCurrentCommand(pane: string, o: TmuxOpts = {}): Promise<string | undefined> {
  return paneFormat(pane, "#{pane_current_command}", o);
}

/**
 * RL-57: set one option of one pane (`set-option -p -t <pane> <option> <value>`), or unset it when
 * `value` is undefined (`set-option -p -u -t <pane> <option>`). False on a non-zero exit. No `-g`.
 */
export async function setPaneOption(pane: string, option: string, value: string | undefined, o: TmuxOpts = {}): Promise<boolean> {
  const args = value === undefined ? ["set-option", "-p", "-u", "-t", pane, option] : ["set-option", "-p", "-t", pane, option, value];
  return (await tmux(o, args)).code === 0;
}

/**
 * RL-57: start `argv` in a pane whose program has exited (kept by `remain-on-exit`):
 * `respawn-pane -t <pane> [-c <cwd>] [-e K=V]… -- <argv…>`. Each argv item is its own tmux
 * argument (tmux runs it without a shell); nothing is joined or quoted. No `-k`: a pane whose
 * program still runs is not killed, the call fails. On a failure `error` is the trimmed stderr.
 */
export async function respawnPane(
  pane: string,
  spec: { argv: readonly string[]; cwd?: string | undefined; env?: Record<string, string> | undefined },
  o: TmuxOpts = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (spec.argv.length === 0) return { ok: false, error: "respawnPane: empty argv" };
  const env = Object.entries(spec.env ?? {}).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  const r = await tmux(o, ["respawn-pane", "-t", pane, ...(spec.cwd !== undefined ? ["-c", spec.cwd] : []), ...env, "--", ...spec.argv]);
  return r.code === 0 ? { ok: true } : { ok: false, error: r.stderr.trim() || `exit ${r.code}` };
}

/** RL-45: the text of `tmux -V`, or undefined when tmux does not run. */
export async function tmuxVersion(o: TmuxOpts = {}): Promise<string | undefined> {
  const r = await tmux(o, ["-V"]);
  const v = r.stdout.trim();
  return r.code === 0 && v ? v : undefined;
}

/** The visible text of a pane; `escapes` keeps the colour and attribute codes (`capture-pane -e`). */
export async function capturePane(pane: string, o: TmuxOpts = {}, escapes = false): Promise<string> {
  return (await tmux(o, ["capture-pane", "-p", ...(escapes ? ["-e"] : []), "-t", pane])).stdout;
}

/** RL-67 REQ-DP-14: what a pane shows, with colour codes, and whether it is in copy mode; undefined when it is gone. */
export async function paneState(pane: string, o: TmuxOpts = {}): Promise<{ screen: string; copyMode: boolean } | undefined> {
  const r = await tmux(o, ["display-message", "-p", "-t", pane, "#{pane_id} #{pane_in_mode}"]);
  const [id, mode] = r.stdout.trim().split(" ");
  if (r.code !== 0 || id !== pane) return undefined;
  return { screen: await capturePane(pane, o, true), copyMode: mode === "1" };
}

export async function killServer(o: TmuxOpts = {}): Promise<void> {
  await tmux(o, ["kill-server"]);
}

/** Parse $TMUX ("socket,pid,session") into a server reference. */
export function serverFromEnv(tmuxEnv: string | undefined): TmuxServer | undefined {
  const socketPath = tmuxEnv?.split(",")[0];
  return socketPath ? { socketPath } : undefined;
}
