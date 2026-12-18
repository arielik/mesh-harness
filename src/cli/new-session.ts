// RL-56 F2: start Claude Code in a folder in a new tmux session (plan docs/plans/2026-12-18-tui-tmux-sessions.md §4).
// Contract stubs (WP-1); WP-2 implements the bodies. Signatures are fixed by plan §6.2.

import type { Runner, TmuxServer } from "../mux/index.ts";
import type { DaemonClient } from "./client.ts";
import type { Command } from "./commands.ts";
import type { CliEnv } from "./context.ts";

const NOT_YET = "RL-56: not implemented";

export interface FolderEntry {
  name: string;
  path: string;
  git: boolean;
}

/**
 * Subfolders of dir: no dot-folders unless showHidden, directories only (symlinks to directories count),
 * sorted case-insensitively, at most 500. Throws the readdir error message.
 */
export function listFolders(dir: string, o?: { showHidden?: boolean }): FolderEntry[] {
  void dir;
  void o;
  throw new Error(NOT_YET);
}

/**
 * "<slug>-<rand4>": slug = basename with every char outside [A-Za-z0-9_-] turned into "-", runs of "-" collapsed,
 * trimmed of "-", cut to 24 chars, "session" when empty; rand4 = 4 chars of [a-z0-9] from node:crypto randomInt.
 */
export function sessionNameFor(folder: string, rand?: () => string): string {
  void folder;
  void rand;
  throw new Error(NOT_YET);
}

export interface StartFolderResult {
  /** tmux session name */
  session: string;
  /** "%12" */
  pane: string;
  /** DaemonClient.launch succeeded */
  listed: boolean;
  /** Claude will ask the folder-trust question first */
  untrusted: boolean;
}

export async function startFolderSession(o: {
  /** absolute, must be an existing directory */
  dir: string;
  /** the TUI's server, or {} for the default */
  server: TmuxServer;
  env: Record<string, string | undefined>;
  /** env.MESH_CLAUDE_BIN || "claude" */
  claudeBin: string;
  /** absent when mesh is not set up */
  daemon?: Pick<DaemonClient, "launch">;
  runner?: Runner;
  rand?: () => string;
}): Promise<StartFolderResult> {
  void o;
  throw new Error(NOT_YET);
}

/** `mesh new [folder] [--no-switch]` (plan §4.3). Not registered yet (WP-2). */
export function newCommand(c: CliEnv): Command {
  void c;
  return {
    name: "new",
    summary: "start Claude Code in a folder in a new tmux session",
    help: "usage: mesh new [folder] [--no-switch]\nStart Claude Code in a folder (default: here) in a new tmux session named <folder>-<random>,\nand switch to it when this terminal is in tmux.\n",
    run: async () => {
      throw new Error(NOT_YET);
    },
  };
}
