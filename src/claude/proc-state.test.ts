import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { procState, stoppedPids } from "./proc-state.ts";

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function fakeProc(stats: Record<number, string>): string {
  dir = mkdtempSync(join(tmpdir(), "mesh-proc-"));
  for (const [pid, stat] of Object.entries(stats)) {
    mkdirSync(join(dir, pid));
    writeFileSync(join(dir, pid, "stat"), stat);
  }
  return dir;
}

describe("RL-37 process state", () => {
  it("reads the state letter after the command name, which may hold spaces and parentheses", () => {
    const proc = fakeProc({ 10: "10 (claude) T 9 10 9 0 -1", 11: "11 (a (b) c) S 1 11 11", 12: "12 (x) R 1" });
    expect(procState(10, proc)).toBe("T");
    expect(procState(11, proc)).toBe("S");
    expect(procState(99, proc)).toBeUndefined();
  });

  it("stoppedPids: true for T, false otherwise, absent when unknown", () => {
    const proc = fakeProc({ 10: "10 (claude) T 9", 12: "12 (claude) S 1", 13: "13 (claude) t 1" });
    expect(stoppedPids([10, 12, 13, 99, 10], proc)).toEqual(new Map([[10, true], [12, false], [13, false]]));
  });
});
