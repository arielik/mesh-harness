// RL-37: which Claude Code processes are stopped by job control (Ctrl+Z). A stopped Claude still
// exists, so `claude agents` lists it, but its pane shows the program in the shell's foreground now.

import { readFileSync } from "node:fs";

/** The state letter of /proc/<pid>/stat ("R", "S", "T", …), or undefined when it can't be read. */
export function procState(pid: number, proc = "/proc"): string | undefined {
  let stat: string;
  try {
    stat = readFileSync(`${proc}/${pid}/stat`, "utf8");
  } catch {
    return undefined;
  }
  // pid (comm) state …; comm may hold spaces and parentheses.
  const close = stat.lastIndexOf(")");
  if (close < 0) return undefined;
  const state = stat.slice(close + 2, close + 3);
  return state || undefined;
}

/**
 * Of these pids, the state of each that /proc can tell: true when stopped by job control (state
 * `T`), false when not. A pid is absent when that can't be known (no /proc: not Linux; or gone).
 */
export function stoppedPids(pids: Iterable<number>, proc = "/proc"): Map<number, boolean> {
  const out = new Map<number, boolean>();
  for (const pid of new Set(pids)) {
    const st = procState(pid, proc);
    if (st !== undefined) out.set(pid, st === "T");
  }
  return out;
}
