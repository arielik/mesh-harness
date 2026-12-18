// RL-57 D7: Remote Control on the Claude sessions mesh starts (plan docs/plans/2026-12-18-claude-restart-rc.md §3 D7, §4.5).
import type { InstalledClaude } from "../protocol/index.ts";

/** RL-57 WP-1 stub marker; the arguments are named so the signatures are the contract. */
function notImplemented(..._args: unknown[]): Error {
  return new Error("RL-57: not implemented");
}

export interface RemoteControlInput {
  /** daemon.json (`claudeRemoteControl`, default true); absent when mesh is not set up (the default applies). */
  config?: { claudeRemoteControl?: boolean | undefined } | undefined;
  /** `MESH_REMOTE_CONTROL=off` turns it off whatever the config says. */
  env: Record<string, string | undefined>;
  /** The installed Claude (D2 cache); undefined when unknown. No `--remote-control` unless `remoteControl` is true. */
  installed: Pick<InstalledClaude, "remoteControl"> | undefined;
}

/** RL-57 D7: true when the config and the environment ask for Remote Control (does not look at the installed Claude). */
export function remoteControlWanted(o: Pick<RemoteControlInput, "config" | "env">): boolean {
  throw notImplemented(o);
}

/**
 * RL-57 D7 (pure): `["--remote-control", name]` when wanted (`remoteControlWanted`) and the
 * installed Claude supports it, else `[]`. Callers append it to the claude argv of an interactive
 * window (`mesh new`, the N picker, `mesh run` without --bg, a restart); never the aide or a headless run.
 */
export function remoteControlArgv(name: string, o: RemoteControlInput): string[] {
  throw notImplemented(name, o);
}

/** RL-57 D7: true when the text of `claude --help` lists the `--remote-control` option. */
export function helpListsRemoteControl(helpText: string): boolean {
  throw notImplemented(helpText);
}
