// RL-57: restart a session on the installed Claude Code, in place (plan
// docs/plans/2026-12-18-claude-restart-rc.md §4.3, §4.4). Shared by the TUI's U key and `mesh restart`.
import type { TmuxOpts } from "../mux/index.ts";
import type { InstalledClaude, RestartRefusal, RestartResult, Session } from "../protocol/index.ts";
import type { DaemonClient } from "./client.ts";
import type { Command } from "./commands.ts";
import type { CliEnv } from "./context.ts";

/** RL-57 WP-1 stub marker; the arguments are named so the signatures are the contract. */
function notImplemented(..._args: unknown[]): Error {
  return new Error("RL-57: not implemented");
}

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
 * the resume-from-summary menu; `unknown`: no input box found (the restart refuses, never types).
 */
export type PromptState =
  | { kind: "empty" }
  | { kind: "draft"; text: string }
  | { kind: "dialog" }
  | { kind: "resume-question" }
  | { kind: "unknown" };

/** §4.3.2: read a pane capture (`capturePane` text). Pure; tested on fixtures in src/cli/fixtures/rl57/. */
export function parsePrompt(screen: string): PromptState {
  throw notImplemented(screen);
}

/** §2: the Claude session id to resume: the basename of `transcriptPath` (no .jsonl), else the last `claudeSessionIds`. */
export function resumeId(s: Pick<Session, "transcriptPath" | "claudeSessionIds">): string | undefined {
  throw notImplemented(s);
}

/**
 * §4.3.3: `[bin, "--resume", id, "--name", name, "--model", model?, "--permission-mode", mode?,
 * ...rc]`: model and mode from the live record only when known; `rc` is `remoteControlArgv(name, …)`
 * (empty when off).
 */
export function restartArgv(s: Pick<Session, "model" | "permissionMode">, o: { bin: string; id: string; name: string; rc: readonly string[] }): string[] {
  throw notImplemented(s, o);
}

/** §4.3.3: `argv` as one POSIX shell line, every item single-quoted where needed (typed with `send-keys -l`). */
export function shellLine(argv: readonly string[]): string {
  throw notImplemented(argv);
}

/** §4.3.1: the one-line text of a refusal (`busy`: "<name> is <state>; restart it when it is idle", …). */
export function refusalText(code: RestartRefusal, s: Session, o?: { installed?: string | undefined }): string {
  throw notImplemented(code, s, o);
}

export interface RestartDeps {
  /** tmux runner and timeout; the server is the session's `tmuxSocket`. */
  tmux: Pick<TmuxOpts, "runner" | "timeoutMs">;
  /** Fresh read of the session (`sessions`, also gives the aide sids) and registering the new process (`launch`, §4.3.7). */
  daemon: Pick<DaemonClient, "sessions" | "launch">;
  /** The installed Claude (D2); undefined when unknown. */
  installed: InstalledClaude | undefined;
  /** D7/D8 resolved by the caller (config, env, --no-remote-control): add `--remote-control <name>` when the installed Claude has it. */
  remoteControl: boolean;
  /** `MESH_CLAUDE_BIN || "claude"`. */
  claudeBin: string;
  /** Restart a session already on the installed version (`current` is not refused). */
  force?: boolean | undefined;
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
  throw notImplemented(s, deps);
}

export const RESTART_USAGE = [
  "usage: mesh restart <session>|--outdated [--yes] [--force] [--no-remote-control]",
  "  restart a session on the installed Claude Code in its own pane, resuming the same conversation.",
].join("\n");

/** §4.4: `mesh restart` (registered in meshCommands by WP-3). */
export function restartCommand(c: CliEnv): Command {
  throw notImplemented(c);
}
