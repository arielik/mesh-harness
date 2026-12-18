// RL-56 F1: start the TUI inside tmux (plan docs/plans/2026-12-18-tui-tmux-sessions.md §3).
// Contract stubs (WP-1); WP-3 implements the bodies. Signatures are fixed by plan §6.3.

import type { Runner } from "../mux/index.ts";

const NOT_YET = "RL-56: not implemented";

export type TmuxStart =
  | { kind: "run" } // run the TUI here, as today
  | { kind: "run"; notice: string } // run here and show this status line once
  | { kind: "bootstrap"; session: string }; // put the TUI in tmux and attach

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
  void i;
  throw new Error(NOT_YET);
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
 * Put the TUI in tmux session `session` (window `mesh`) on the default server and attach (plan §3.2).
 * Parameter types (chosen by WP-1 for WP-3):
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
  void o;
  throw new Error(NOT_YET);
}
