// RL-44 AC-7 and AC-11 (store part), REQ-AD-17: `AIDE_MIGRATIONS` is its own list, `AideStore.open`
// makes `aide.db` with the four tables of migration 1 and mode 0600, and `DAEMON_MIGRATIONS` does
// not change. Written from docs/specs/RL-44.md only. The module is loaded at run time, so a missing
// module fails these tests (it never skips them).

import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { DAEMON_MIGRATIONS } from "./daemon-store.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the module under test is loaded by path
type Mod = any;
const mod = async (): Promise<Mod> => (await import(/* @vite-ignore */ pathToFileURL(join(import.meta.dirname, "aide-store.ts")).href)) as Mod;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const COLUMNS: Record<string, string[]> = {
  launch: ["id", "ticket_hash", "cwd", "packs", "state", "sid", "pid", "created_at", "bound_at", "ended_at"],
  turn: ["id", "launch", "at", "origin", "state", "after", "reads", "ended_at"],
  note: ["id", "text", "origin", "after", "turn", "at"],
  instruction: ["id", "op", "text", "target", "origin", "after", "turn", "at", "state"],
};

describe("RL-44 AC-11 the aide store", () => {
  it("test_AC11_own_migrations_and_four_tables", async () => {
    const { AIDE_MIGRATIONS, AideStore } = await mod();
    expect(Array.isArray(AIDE_MIGRATIONS)).toBe(true);
    expect(AIDE_MIGRATIONS.length).toBeGreaterThanOrEqual(1);
    expect(AIDE_MIGRATIONS).not.toBe(DAEMON_MIGRATIONS);
    expect(DAEMON_MIGRATIONS.length).toBe(4);
    const dir = mkdtempSync(join(tmpdir(), "mesh-aide-store-"));
    dirs.push(dir);
    const file = join(dir, "aide.db");
    const s = await AideStore.open(file);
    try {
      expect(existsSync(file)).toBe(true);
      expect(statSync(file).mode & 0o777).toBe(0o600);
      for (const f of ["aide.db-wal", "aide.db-shm"]) if (existsSync(join(dir, f))) expect(statSync(join(dir, f)).mode & 0o777, f).toBe(0o600);
    } finally {
      s.close();
    }
    const { DatabaseSync } = (await import("node:sqlite")) as unknown as { DatabaseSync: new (p: string, o?: { readOnly?: boolean }) => { prepare(sql: string): { all(): { name: string }[]; get(): { version: number } }; close(): void } };
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      for (const [table, cols] of Object.entries(COLUMNS)) expect(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name), table).toEqual(cols);
      expect(db.prepare("SELECT version FROM schema_version").get().version).toBe(AIDE_MIGRATIONS.length);
    } finally {
      db.close();
    }
  });
});
