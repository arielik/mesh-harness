// RL-56 F1: start the TUI inside tmux (plan docs/plans/2026-12-18-tui-tmux-sessions.md §3).
//
// `tmuxStartDecision` is pure: it says whether the `tui` command runs the TUI here or puts it in
// tmux first. `bootstrapTmux` does the latter on the default tmux server: it creates (or reuses)
// session `mesh` with a window `mesh` running the TUI, then replaces this process with
// `tmux attach-session`. Any tmux failure falls back to running the TUI in place: F1 must never make
// `mesh` fail to open.

import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { attachArgv, bindKeyIfFree, bindReturnKey, hasSession, listWindows, newSession, newWindow, type Runner, type TmuxOpts, type WindowSpec } from "../mux/index.ts";

/** The tmux session F1 uses unless `--session NAME` (D2: the same as `mesh run`). */
export const TUI_TMUX_SESSION = "mesh";
/** The window of that session that runs the TUI (D2). */
export const TUI_TMUX_WINDOW = "mesh";

/** Rule 4: the TUI was started by `bootstrapTmux` but has no TMUX. */
export const TMUX_LOOP_NOTICE = "started by mesh in tmux, but TMUX is not set; jump needs tmux";
/** Rule 5: tmux is not installed. */
export const NO_TMUX_NOTICE = "tmux not found: jump and N (new session) need it; install tmux, or hide this with mesh --no-tmux";

/** RL-58 WP5: the key (`prefix + J`) that runs `mesh jump --next`; not `n`, tmux's next-window. */
export const NEXT_KEY = "J";

/**
 * RL-58 F1 N3: the marker at the start of the command mesh binds (a shell variable, harmless when it
 * runs). Only a binding that holds it is mesh's own and may be refreshed; any other is the user's.
 */
export const NEXT_KEY_MARK = "mesh_key=jump-next";

/** RL-58 F1 N3: a `list-keys` line of the binding mesh made (its run-shell command starts with the marker). */
export function isOurNextKey(binding: string): boolean {
  return /\brun-shell\b/.test(binding) && new RegExp(`["' ]${NEXT_KEY_MARK} `).test(binding);
}

const shq = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

/**
 * The `run-shell` command `prefix + J` gets: this mesh binary (absolute, so the tmux server's PATH does
 * not matter) with `jump --next`, the pane and the client the key was pressed in. `#` in a path is
 * doubled so tmux's format expansion leaves it alone.
 */
export function nextKeyCommand(self: readonly string[]): string[] {
  const argv = self.map((x) => shq(x.replace(/#/g, "##")));
  return ["run-shell", "-b", [NEXT_KEY_MARK, ...argv, "jump", "--next", "--from", "'#{pane_id}'", "--client", "'#{client_name}'"].join(" ")];
}

/**
 * RL-58 WP5: bind `prefix + J` (or MESH_NEXT_KEY) to `mesh jump --next` when that key is free on the
 * server, never over a binding of yours; a binding mesh made earlier is refreshed. The prefix table is
 * the whole tmux server's, so the key works in every session of that server (like `prefix + m`). MESH_NEXT_KEY=off
 * binds nothing. Never throws: the key is a convenience, not a reason for the setup to fail.
 */
export async function bindNextKey(self: readonly string[], env: Record<string, string | undefined>, t: TmuxOpts = {}): Promise<"bound" | "kept" | "failed" | "off"> {
  const key = env.MESH_NEXT_KEY?.trim() || NEXT_KEY;
  if (key === "off") return "off";
  try {
    return await bindKeyIfFree(key, nextKeyCommand(self), isOurNextKey, t);
  } catch {
    return "failed";
  }
}

export type TmuxStart =
  | { kind: "run" } // run the TUI here, as today
  | { kind: "run"; notice: string } // run here and show this status line once
  | { kind: "bootstrap"; session: string }; // put the TUI in tmux and attach

/** Plan §3.1: the rules in order, first match wins. */
export function tmuxStartDecision(i: {
  env: Record<string, string | undefined>;
  /** stdin and stdout are both TTYs */
  isTTY: boolean;
  /** --no-tmux was given */
  noTmuxFlag: boolean;
  /** daemon.json tuiTmux (default true) */
  configOn: boolean;
  /** tmuxVersion() returned a value */
  tmuxAvailable: boolean;
  /** --session NAME, default "mesh" */
  session?: string;
}): TmuxStart {
  if (i.env.TMUX) return { kind: "run" };
  if (!i.isTTY) return { kind: "run" };
  if (i.noTmuxFlag || i.env.MESH_TMUX === "off" || !i.configOn) return { kind: "run" };
  if (i.env.MESH_TUI_TMUX === "1") return { kind: "run", notice: TMUX_LOOP_NOTICE };
  if (!i.tmuxAvailable) return { kind: "run", notice: NO_TMUX_NOTICE };
  return { kind: "bootstrap", session: i.session ?? TUI_TMUX_SESSION };
}

/**
 * The result of `bootstrapTmux`:
 * - `attached`: the terminal was handed to `tmux attach-session`; `code` is reexec's exit code (only seen
 *   when Node has no `process.execve` and reexec ran a child), and the `tui` command returns it.
 * - `fallback`: a tmux call of steps 1-3 failed (or tmux could not be resolved); nothing was attached.
 *   `error` is the reason (e.g. tmux's trimmed stderr). bootstrapTmux has already printed
 *   `mesh: could not start tmux (<error>); running without it` to `o.stderr`; the caller runs the TUI in place.
 */
export type BootstrapResult = { kind: "attached"; code: number } | { kind: "fallback"; error: string };

/**
 * The absolute path of the program `name` on `path` (the PATH value), or undefined. `execve` does not
 * search PATH, so `reexec` needs the absolute path (plan §3.2 step 4).
 */
export function findOnPath(name: string, path: string | undefined): string | undefined {
  if (isAbsolute(name)) return executable(name) ? name : undefined;
  for (const dir of (path ?? "").split(delimiter)) {
    if (!dir) continue;
    const f = join(dir, name);
    if (executable(f)) return f;
  }
  return undefined;
}

function executable(f: string): boolean {
  try {
    if (!statSync(f).isFile()) return false;
    accessSync(f, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The `tui` arguments the TUI in tmux gets: all but `--no-tmux` and `--session NAME` / `--session=NAME`. */
export function tuiArgsForTmux(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let k = 0; k < args.length; k++) {
    const x = args[k] as string;
    if (x === "--no-tmux" || x.startsWith("--session=")) continue;
    if (x === "--session") {
      k++;
      continue;
    }
    out.push(x);
  }
  return out;
}

/**
 * Put the TUI in tmux session `session` (window `mesh`) on the default server and attach (plan §3.2).
 * - session: tmux session name ("mesh" unless --session).
 * - cwd: the folder the TUI window starts in (`-c`), i.e. CliEnv.cwd.
 * - self: CliEnv.self (absolute [node, script]); the window runs [...self, "tui", ...tuiArgs].
 * - tuiArgs: the `tui` arguments minus --no-tmux and --session NAME.
 * - env: the process env; PATH is passed to the window with -e, and reexec gets it.
 * - runner: the tmux Runner (tests inject a fake); default the real one.
 * - reexec: src/cli/reexec.ts `reexec` (same shape as TuiOptions.reexec); tests inject a fake.
 * - stderr: where the fallback line goes; default process.stderr.write.
 */
export async function bootstrapTmux(o: {
  session: string;
  cwd: string;
  self: readonly string[];
  tuiArgs: readonly string[];
  env: Record<string, string | undefined>;
  runner?: Runner;
  reexec: (argv: readonly string[], env: Record<string, string | undefined>) => Promise<number>;
  stderr?: (line: string) => void;
}): Promise<BootstrapResult> {
  const stderr = o.stderr ?? ((line: string) => void process.stderr.write(`${line}\n`));
  const fallback = (error: string): BootstrapResult => {
    stderr(`mesh: could not start tmux (${error}); running without it`);
    return { kind: "fallback", error };
  };
  // Step 4 needs tmux's absolute path; without it nothing is created.
  const tmuxPath = findOnPath("tmux", o.env.PATH);
  if (!tmuxPath) return fallback("tmux not found on PATH");
  const t = o.runner ? { runner: o.runner } : {};
  const env: Record<string, string> = { MESH_TUI_TMUX: "1" };
  if (o.env.PATH !== undefined) env.PATH = o.env.PATH;
  const spec: WindowSpec = { name: TUI_TMUX_WINDOW, cwd: o.cwd, argv: [...o.self, "tui", ...o.tuiArgs], env };
  try {
    if (!(await hasSession(o.session, t))) {
      await newSession(o.session, spec, t);
    } else if (!(await listWindows(o.session, t)).includes(TUI_TMUX_WINDOW)) {
      await newWindow(o.session, spec, t);
    }
    // RL-56 r1 N1: bind on every bootstrap, to the TUI window by name (not :0, which is another window
    // when the mesh window was added to an existing session), so the TUI's "prefix + m" hint holds.
    await bindReturnKey(o.session, "m", t, TUI_TMUX_WINDOW);
  } catch (e) {
    return fallback(e instanceof Error ? e.message : String(e));
  }
  // RL-58 WP5: prefix + J goes to the next session that waits on you, when J is free on this server.
  await bindNextKey(o.self, o.env, t);
  const argv = attachArgv(o.session, TUI_TMUX_WINDOW);
  argv[0] = tmuxPath;
  try {
    return { kind: "attached", code: await o.reexec(argv, o.env) };
  } catch (e) {
    // RL-56 r2 m4: the tmux TUI exists by now (made or reused); say so instead of "running without it".
    const error = e instanceof Error ? e.message : String(e);
    stderr(`mesh: could not attach to tmux (${error}); running here too, the list in tmux stays (tmux attach -t ${o.session})`);
    return { kind: "fallback", error };
  }
}
