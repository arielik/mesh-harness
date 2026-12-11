// Live Bash tool commands of a Claude Code process. A session whose Claude still runs a command
// (a long build in the foreground, or one sent to the background) is at work even when its turn
// ended and its transcript is not changing; its shells say so.

import { readdirSync, readFileSync } from "node:fs";

const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish"]);

/**
 * Claude Code runs each Bash tool command as `<shell> -c "source <home>/shell-snapshots/snapshot-…
 * && eval '…' && pwd -P >| <tmp>/claude-<hex>-cwd"`. Either marker identifies one; a shell that MCP
 * servers or hooks start has neither.
 */
export function isToolShell(argv: readonly string[]): boolean {
  const exe = argv[0]?.split("/").at(-1) ?? "";
  if (!SHELLS.has(exe) || !argv.includes("-c")) return false;
  const cmd = argv.join(" ");
  return cmd.includes("/shell-snapshots/snapshot-") || /pwd -P >\| \S*claude-[0-9a-f]+-cwd/.test(cmd);
}

function readArgv(proc: string, pid: number): string[] | undefined {
  try {
    const raw = readFileSync(`${proc}/${pid}/cmdline`, "utf8");
    return raw.split("\0").filter((x, i, a) => x !== "" || i < a.length - 1);
  } catch {
    return undefined;
  }
}

/** Child pids of `pid` (all its threads), or undefined when /proc can't say. */
function childrenOf(proc: string, pid: number): number[] | undefined {
  let tids: string[];
  try {
    tids = readdirSync(`${proc}/${pid}/task`);
  } catch {
    return undefined;
  }
  const out: number[] = [];
  for (const tid of tids) {
    let text: string;
    try {
      text = readFileSync(`${proc}/${pid}/task/${tid}/children`, "utf8");
    } catch {
      return undefined; // kernel without CONFIG_PROC_CHILDREN: the caller scans /proc instead
    }
    for (const c of text.split(/\s+/)) if (c) out.push(Number(c));
  }
  return out;
}

/** Parent pid of every process, from /proc/<pid>/stat (the fallback when `children` is missing). */
function parents(proc: string): Map<number, number[]> {
  const by = new Map<number, number[]>();
  let names: string[];
  try {
    names = readdirSync(proc);
  } catch {
    return by;
  }
  for (const n of names) {
    if (!/^\d+$/.test(n)) continue;
    try {
      const stat = readFileSync(`${proc}/${n}/stat`, "utf8");
      // pid (comm) state ppid …; comm may hold spaces and parentheses.
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      const list = by.get(ppid) ?? [];
      list.push(Number(n));
      by.set(ppid, list);
    } catch {
      // the process exited meanwhile
    }
  }
  return by;
}

/**
 * How many Bash tool commands each of these Claude processes is running now. A pid is absent when
 * that can't be known (no /proc: not Linux; or the process is gone).
 */
export function toolShells(pids: Iterable<number>, proc = "/proc"): Map<number, number> {
  const out = new Map<number, number>();
  let byParent: Map<number, number[]> | undefined;
  for (const pid of new Set(pids)) {
    let kids = childrenOf(proc, pid);
    if (kids === undefined) {
      try {
        readdirSync(`${proc}/${pid}`);
      } catch {
        continue;
      }
      byParent ??= parents(proc);
      kids = byParent.get(pid) ?? [];
    }
    let n = 0;
    for (const k of kids) {
      const argv = readArgv(proc, k);
      if (argv && isToolShell(argv)) n++;
    }
    out.set(pid, n);
  }
  return out;
}
