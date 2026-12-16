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

describe("RL-44 AC-6 AC-15 the aide store", () => {
  it("test_AC6_16KB_cut_keeps_the_newest_notes", async () => {
    const { AideStore } = await mod();
    const dir = mkdtempSync(join(tmpdir(), "mesh-aide-store-"));
    dirs.push(dir);
    const s = await AideStore.open(join(dir, "aide.db"));
    try {
      for (let i = 0; i < 60; i++) s.addNote({ text: `${String(i).padStart(3, "0")} ${"x".repeat(296)}`, origin: "person", after: [], at: i }, 16384);
      const notes = s.notes();
      expect(notes.reduce((a: number, n: { text: string }) => a + Buffer.byteLength(n.text, "utf8"), 0)).toBeLessThanOrEqual(16384);
      expect(notes.at(-1).text.startsWith("059 ")).toBe(true);
      expect(notes[0].text.startsWith("000 ")).toBe(false);
    } finally {
      s.close();
    }
  });

  it("test_AC15_reads_of_the_turns_of_the_last_hour", async () => {
    const { AideStore } = await mod();
    const dir = mkdtempSync(join(tmpdir(), "mesh-aide-store-"));
    dirs.push(dir);
    const s = await AideStore.open(join(dir, "aide.db"));
    try {
      const a = s.openTurn("L", 1000, "person");
      s.saveTurn({ ...a, reads: 40 });
      s.closeTurns("L", 2000);
      const b = s.openTurn("L", 3000, "person");
      s.saveTurn({ ...b, reads: 5 });
      expect(s.readsSince("L", 0)).toBe(45);
      // Review lc2 r1 N2: turn a started before 1000 but ended at 2000, in the window.
      expect(s.readsSince("L", 1000)).toBe(45);
      expect(s.readsSince("L", 2000)).toBe(5);
      expect(s.lastStop("L")).toBe(2000);
      expect(s.openTurnOf("L").id).toBe(b.id);
      expect(s.turnsSince(1000)).toBe(2);
    } finally {
      s.close();
    }
  });

  it("test_AC15_an_open_turn_counts_in_the_hour_however_old", async () => {
    const { AideStore } = await mod();
    const dir = mkdtempSync(join(tmpdir(), "mesh-aide-store-"));
    dirs.push(dir);
    const s = await AideStore.open(join(dir, "aide.db"));
    try {
      const a = s.openTurn("L", 1000, "person");
      s.saveTurn({ ...a, reads: 30 });
      expect(s.readsSince("L", 5000)).toBe(30);
      s.closeTurns("L", 6000);
      expect(s.readsSince("L", 5000)).toBe(30);
      expect(s.readsSince("L", 6000)).toBe(0);
    } finally {
      s.close();
    }
  });

  it("test_AC15_last_stop_is_a_Stop_and_addToTurn_adds_to_the_row", async () => {
    const { AideStore } = await mod();
    const dir = mkdtempSync(join(tmpdir(), "mesh-aide-store-"));
    dirs.push(dir);
    const s = await AideStore.open(join(dir, "aide.db"));
    try {
      const a = s.openTurn("L", 1000, "person");
      s.closeTurns("L", 2000, "stop");
      const b = s.openTurn("L", 3000, "person");
      // A new prompt closes b: that is not a Stop.
      s.closeTurns("L", 4000, "prompt");
      expect(s.lastStop("L")).toBe(2000);
      expect(s.openTurnOf("L")).toBeUndefined();
      // Two calls from the same old row: both reads and both sources stay.
      s.addToTurn(b.id, ["read:status"], true);
      s.addToTurn(b.id, ["read:runs", "read:status"], true);
      const row = s.db.get("SELECT reads, after, state FROM turn WHERE id = ?", b.id) as { reads: number; after: string; state: string } | undefined;
      expect([row?.reads, JSON.parse(row?.after ?? "[]"), row?.state]).toEqual([2, ["read:status", "read:runs"], "closed"]);
      expect(a.id).not.toBe(b.id);
    } finally {
      s.close();
    }
  });
});
