// RL-57: the Claude Code version of a session, the installed version, and restart results
// (plan docs/plans/2026-12-18-claude-restart-rc.md §3, §4.1, §4.3).
import { z } from "zod";

/**
 * RL-57 D2: the Claude Code installed on this machine, as the daemon last read it:
 * `<bin> --version` (`version`), whether `<bin> --help` lists `--remote-control`
 * (`remoteControl`), and when it read them (epoch ms).
 */
export const InstalledClaude = z.object({
  version: z.string(),
  remoteControl: z.boolean(),
  checkedAt: z.number(),
});
export type InstalledClaude = z.infer<typeof InstalledClaude>;

/**
 * RL-57 §4.3.1: why a session is not restarted; nothing was typed into its pane. `copy-mode`: the pane
 * is scrolled back (keys would go to tmux, review r2 N1); `step-flags`: a `mesh run` step session whose
 * deny rules or extra folders mesh cannot carry over (review r2 M1); `vim-normal`: Claude's vim editor mode
 * is in NORMAL, where `/exit` would be read as vim keys (review r3 N1).
 */
export const RESTART_REFUSALS = ["busy", "no-pane", "no-id", "aide", "headless", "opencode", "draft", "dialog", "current", "copy-mode", "step-flags", "vim-normal"] as const;
export type RestartRefusal = (typeof RESTART_REFUSALS)[number];

/**
 * RL-57 §4.3.5–8: how a restart that went ahead ended. `ok`: the new Claude runs (its version read);
 * `started`: it started but no version was seen yet; `resume-question`: it waits at Claude's
 * resume-from-summary question; `exit-timeout`: the old Claude did not exit within 30 s (nothing
 * else typed); `not-shell`: the pane's foreground program after the exit is not a shell (nothing
 * typed); `failed`: a tmux or daemon call failed (`text` says which).
 */
export const RESTART_OUTCOMES = ["ok", "started", "resume-question", "exit-timeout", "not-shell", "failed"] as const;
export type RestartOutcome = (typeof RESTART_OUTCOMES)[number];

export type RestartCode = RestartRefusal | RestartOutcome;

/** RL-57 §4.4: the codes `mesh restart` counts as success (exit 0). */
export const RESTART_SUCCESS: readonly RestartCode[] = ["ok", "started", "resume-question"];

/** RL-57 §4.3: what one restart did. */
export interface RestartResult {
  code: RestartCode;
  /** The session's mesh id and name (the name as shown, sid prefix when it has none). */
  sid: string;
  name: string;
  /** One line for the person: the refusal text of §4.3.1 or the outcome. Never prompt text. */
  text: string;
  /** The running version before the restart, when known. */
  from?: string | undefined;
  /** The new Claude's version (`ok`), when read. */
  to?: string | undefined;
}

/** RL-57: true when `code` counts as a successful restart (`RESTART_SUCCESS`). */
export function restartSucceeded(code: RestartCode): boolean {
  return RESTART_SUCCESS.includes(code);
}
