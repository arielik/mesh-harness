import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pidAlive, readUpgradeLock, UPGRADE_LOCK_STALE_MS, upgradeHeld, upgradeLockPath } from "./upgrade-lock.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const lockIn = () => {
  const d = mkdtempSync(join(tmpdir(), "mesh-lock-"));
  dirs.push(d);
  return upgradeLockPath(d);
};

describe("upgrade lock (RL-33)", () => {
  const now = 1_800_000_000_000;
  const clock = (alive: boolean) => ({ now: () => now, alive: () => alive });

  it("test_no_lock_holds_nothing", () => {
    const f = lockIn();
    expect(readUpgradeLock(f)).toBeUndefined();
    expect(upgradeHeld(f, clock(true))).toBe(false);
  });

  it("test_live_fresh_lock_holds", () => {
    const f = lockIn();
    writeFileSync(f, JSON.stringify({ pid: 4242, startedAt: now - 60_000, phase: "install", target: "0.1.52", previous: "0.1.51" }));
    expect(readUpgradeLock(f)).toMatchObject({ pid: 4242, phase: "install", target: "0.1.52" });
    expect(upgradeHeld(f, clock(true))).toBe(true);
  });

  it("test_dead_pid_or_old_lock_is_stale", () => {
    const f = lockIn();
    writeFileSync(f, JSON.stringify({ pid: 4242, startedAt: now - 60_000, phase: "install" }));
    expect(upgradeHeld(f, clock(false))).toBe(false);
    writeFileSync(f, JSON.stringify({ pid: 4242, startedAt: now - 16 * 60_000, phase: "install" }));
    expect(upgradeHeld(f, clock(true))).toBe(false);
  });

  it("test_half_written_lock_holds_while_its_file_is_young", () => {
    const f = lockIn();
    writeFileSync(f, "");
    expect(readUpgradeLock(f)).toBe("unreadable");
    expect(upgradeHeld(f, { now: () => Date.now(), alive: () => false })).toBe(true);
    const old = (Date.now() - UPGRADE_LOCK_STALE_MS - 60_000) / 1000;
    utimesSync(f, old, old);
    expect(upgradeHeld(f, { now: () => Date.now(), alive: () => false })).toBe(false);
  });

  it("test_pidAlive_on_this_process", () => {
    expect(pidAlive(process.pid)).toBe(true);
    expect(pidAlive(2 ** 22 + 12345)).toBe(false);
  });
});
