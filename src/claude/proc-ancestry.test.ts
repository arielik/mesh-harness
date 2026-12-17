// RL-45 AC-16: `ancestors(pid, deps)` and `parsePsTable(text)` of src/claude/proc-ancestry.ts
// (REQ-AS-8). Written from docs/specs/RL-45.md only. The module is loaded at run time, so a missing
// module or export fails these tests (it never skips them). It imports nothing from src/daemon.
//
// `ancestors` is called with no deps (the defaults read /proc on Linux). `parsePsTable` may return
// a Map or a plain object of pid to ppid, or a list of `{pid, ppid}`; the test reads each of them.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the module under test is loaded by path
type Mod = any;
const mod = async (): Promise<Mod> => (await import(/* @vite-ignore */ pathToFileURL(join(import.meta.dirname, "proc-ancestry.ts")).href)) as Mod;

const kids: ChildProcess[] = [];
afterEach(() => {
  for (const c of kids.splice(0)) c.kill("SIGKILL");
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A shell (level 1) with a `sleep` child (level 2); returns both pids. */
async function twoLevels(): Promise<{ shell: number; leaf: number }> {
  const c = spawn("sh", ["-c", "sleep 30 & echo $!; wait"], { stdio: ["ignore", "pipe", "ignore"] });
  kids.push(c);
  const leaf = await new Promise<number>((resolve, reject) => {
    c.stdout?.once("data", (d: Buffer) => resolve(Number(String(d).trim())));
    c.once("error", reject);
  });
  await sleep(50);
  return { shell: c.pid as number, leaf };
}

/** pid → ppid from whatever `parsePsTable` returns. */
function table(t: unknown): Map<number, number> {
  if (t instanceof Map) return new Map([...t].map(([a, b]) => [Number(a), Number(b)]));
  if (Array.isArray(t)) return new Map(t.map((r: { pid: number; ppid: number }) => [Number(r.pid), Number(r.ppid)]));
  return new Map(Object.entries(t as Record<string, number>).map(([a, b]) => [Number(a), Number(b)]));
}

/** The chain of parents of `pid` in a table, nearest first, as REQ-AS-8 walks it. */
function walk(t: Map<number, number>, pid: number): number[] {
  const out: number[] = [];
  const seen = new Set<number>([pid]);
  let cur = pid;
  for (let i = 0; i < 64; i++) {
    const pp = t.get(cur);
    if (pp === undefined || pp === 0) break;
    if (seen.has(pp)) break;
    out.push(pp);
    seen.add(pp);
    if (pp === 1) break;
    cur = pp;
  }
  return out;
}

describe("RL-45 AC-16 ancestors and parsePsTable", { timeout: 20_000 }, () => {
  it.runIf(process.platform === "linux")("test_AC16_linux_child_two_levels_below", async () => {
    const { ancestors } = await mod();
    const { shell, leaf } = await twoLevels();
    const chain = (await ancestors(leaf)) as number[];
    expect(chain[0]).toBe(shell);
    expect(chain[1]).toBe(process.pid);
    expect(chain.length).toBeLessThanOrEqual(64);
    // The /proc chain of the test: each ppid is the 2nd field after the last `)` of /proc/<pid>/stat.
    const ppid = (p: number) => Number(readFileSync(`/proc/${p}/stat`, "utf8").split(")").at(-1)?.trim().split(/\s+/)[1]);
    expect(ppid(leaf)).toBe(shell);
    expect(existsSync(`/proc/${shell}`)).toBe(true);
  });

  it("test_AC16_a_pid_that_does_not_exist", async () => {
    const { ancestors } = await mod();
    expect((await ancestors(2 ** 22 + 4321)) as number[]).toEqual([]);
  });

  it("test_AC16_parsePsTable_gives_the_same_chain", async () => {
    const { parsePsTable } = await mod();
    // `ps -A -o pid=,ppid=` text: right-aligned columns, a trailing line break.
    const ps = ["    1     0", "  310     1", " 4200   310", " 4201  4200", " 4300  4201", "   77    77", ""].join("\n");
    const t = table(parsePsTable(ps));
    expect(t.get(4300)).toBe(4201);
    expect(walk(t, 4300)).toEqual([4201, 4200, 310, 1]);
    // A loop stops at the pid seen twice.
    expect(walk(t, 77)).toEqual([]);
  });

  it.runIf(process.platform === "linux")("test_AC16_ps_path_and_proc_path_agree", async () => {
    const { ancestors, parsePsTable } = await mod();
    const { leaf } = await twoLevels();
    const { execFileSync } = await import("node:child_process");
    const ps = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" });
    expect(walk(table(parsePsTable(ps)), leaf)).toEqual((await ancestors(leaf)) as number[]);
  });
});
