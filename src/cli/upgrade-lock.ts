// RL-33: the upgrade lock, `<stateDir>/upgrade.lock`. `mesh upgrade` creates it (O_EXCL) and
// rewrites its phase; the daemon only reads it, to hold new headless runs and launches while a
// package is being replaced. A lock whose process is gone or that is older than 15 minutes is stale.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const UPGRADE_LOCK_STALE_MS = 15 * 60_000;

export interface UpgradeLock {
  pid: number;
  startedAt: number;
  phase: string;
  /** Refreshed at every phase, so a slow live upgrade is never taken for a stale one. */
  touchedAt?: number;
  target?: string;
  previous?: string;
}

/** When the lock was last written by its holder: its last phase, else its start. */
export const lockTouched = (l: UpgradeLock): number => Math.max(l.startedAt, l.touchedAt ?? 0);

/** A lock whose holder is alive and that was written in the last 15 minutes. */
export function lockLive(l: UpgradeLock, clock: { now(): number; alive(pid: number): boolean }): boolean {
  return clock.now() - lockTouched(l) < UPGRADE_LOCK_STALE_MS && clock.alive(l.pid);
}

export const upgradeLockPath = (stateDir: string): string => join(stateDir, "upgrade.lock");

/** Is this process alive? (Signal 0 sends nothing; EPERM means it exists under another user.) */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as { code?: string }).code === "EPERM";
  }
}

/** The lock as written, "unreadable" while it is empty or half written, undefined when there is none. */
export function readUpgradeLock(file: string): UpgradeLock | "unreadable" | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    return (e as { code?: string }).code === "ENOENT" ? undefined : "unreadable";
  }
  try {
    const v = JSON.parse(text) as Partial<UpgradeLock>;
    if (typeof v.pid !== "number" || !Number.isInteger(v.pid) || v.pid <= 0 || typeof v.startedAt !== "number") return "unreadable";
    const { touchedAt, ...rest } = v;
    return { ...rest, pid: v.pid, startedAt: v.startedAt, phase: typeof v.phase === "string" ? v.phase : "", ...(typeof touchedAt === "number" ? { touchedAt } : {}) };
  } catch {
    return "unreadable";
  }
}

export interface LockClock {
  now(): number;
  alive(pid: number): boolean;
}

/** Is an upgrade running now? A lock that cannot be read counts while its file is under 15 minutes old. */
export function upgradeHeld(file: string, clock: LockClock = { now: Date.now, alive: pidAlive }): boolean {
  const lock = readUpgradeLock(file);
  if (lock === undefined) return false;
  if (lock === "unreadable") {
    try {
      return clock.now() - statSync(file).mtimeMs < UPGRADE_LOCK_STALE_MS;
    } catch {
      return false;
    }
  }
  return lockLive(lock, clock);
}
