// RL-45 REQ-AS-8 (docs/specs/RL-45.md): the chain of parent processes of a pid, nearest first. The
// daemon uses it for `GET /local/in-session`: is a process inside a tracked session? On Linux it
// reads /proc; on other platforms it runs `ps` once. This module may spawn processes (F-13).

import { readFileSync } from "node:fs";
import { run, type Runner } from "./exec.ts";

/** The most parents `ancestors` walks. */
export const ANCESTRY_STEPS = 64;

export interface AncestryDeps {
  platform?: NodeJS.Platform;
  /** The text of `/proc/<pid>/stat`, or undefined when it cannot be read. */
  procStat?(pid: number): string | undefined;
  runner?: Runner;
}

/** The ppid in a `/proc/<pid>/stat` text: the second field after the last `)` (the name can hold spaces and brackets). */
export function statPpid(stat: string): number | undefined {
  const close = stat.lastIndexOf(")");
  if (close < 0) return undefined;
  const n = Number(stat.slice(close + 1).trim().split(/\s+/)[1]);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** pid → ppid from the text of `ps -A -o pid=,ppid=`. A line that is not two whole numbers is skipped. */
export function parsePsTable(text: string): Map<number, number> {
  const out = new Map<number, number>();
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (m) out.set(Number(m[1]), Number(m[2]));
  }
  return out;
}

/** The parents of `pid` in a lookup, nearest first; stops at pid 1 or 0, at a pid seen twice, or after 64 steps. */
function walk(pid: number, parent: (p: number) => number | undefined): number[] {
  const out: number[] = [];
  const seen = new Set<number>([pid]);
  let cur = pid;
  for (let i = 0; i < ANCESTRY_STEPS; i++) {
    const pp = parent(cur);
    if (pp === undefined || pp === 0 || seen.has(pp)) break;
    out.push(pp);
    seen.add(pp);
    if (pp === 1) break;
    cur = pp;
  }
  return out;
}

const readStat = (pid: number): string | undefined => {
  try {
    return readFileSync(`/proc/${pid}/stat`, "utf8");
  } catch {
    return undefined;
  }
};

/** The chain of parent pids of `pid`, nearest first. A pid that does not exist gives `[]`. */
export async function ancestors(pid: number, deps: AncestryDeps = {}): Promise<number[]> {
  if (!Number.isInteger(pid) || pid <= 0) return [];
  if ((deps.platform ?? process.platform) === "linux") {
    const stat = deps.procStat ?? readStat;
    return walk(pid, (p) => {
      const t = stat(p);
      return t === undefined ? undefined : statPpid(t);
    });
  }
  const r = await (deps.runner ?? run)("ps", ["-A", "-o", "pid=,ppid="], { timeoutMs: 2_000 });
  if (r.code !== 0) return [];
  const table = parsePsTable(r.stdout);
  return walk(pid, (p) => table.get(p));
}
