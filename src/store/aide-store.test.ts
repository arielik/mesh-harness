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

// RL-46 AC-13 and REQ-PR-14 (docs/specs/RL-46.md): the proposals are in a third file with its own
// migrations list (one entry); the lists of daemon.db, aide.db and aide-session.db do not change.

const PROPOSAL_COLUMNS = ["id", "launch", "sid", "turn", "idem", "action", "args", "key", "target", "why", "origin", "unprompted", "after", "asked_from", "line", "state", "created_at", "expires_at", "decided_at", "surface", "reason", "result"];

describe("RL-46 AC-13 the migrations lists", () => {
  it("test_AC13_daemon_and_aide_lists_unchanged_and_one_proposal_migration", async () => {
    const m = await mod();
    expect(DAEMON_MIGRATIONS.length).toBe(4);
    expect(m.AIDE_MIGRATIONS.length).toBe(1);
    expect(Array.isArray(m.AIDE_PROPOSAL_MIGRATIONS), "AIDE_PROPOSAL_MIGRATIONS").toBe(true);
    expect(m.AIDE_PROPOSAL_MIGRATIONS.length).toBe(1);
    expect(m.AIDE_PROPOSAL_MIGRATIONS).not.toBe(m.AIDE_MIGRATIONS);
  });

  it("test_AC13_aide_session_list_unchanged (needs RL-45)", async () => {
    const m = await mod();
    // RL-45 REQ-AS-14: one entry.
    expect(Array.isArray(m.AIDE_SESSION_MIGRATIONS), "AIDE_SESSION_MIGRATIONS (RL-45)").toBe(true);
    expect(m.AIDE_SESSION_MIGRATIONS.length).toBe(1);
    expect(m.AIDE_PROPOSAL_MIGRATIONS).not.toBe(m.AIDE_SESSION_MIGRATIONS);
  });

  it("test_AC18_the_proposal_table", async () => {
    const m = await mod();
    expect(Array.isArray(m.AIDE_PROPOSAL_MIGRATIONS), "AIDE_PROPOSAL_MIGRATIONS").toBe(true);
    const { openSyncDb } = await import("./db.ts");
    const dir = mkdtempSync(join(tmpdir(), "mesh-aide-store-"));
    dirs.push(dir);
    const file = join(dir, "aide-proposals.db");
    const db = await openSyncDb(file, m.AIDE_PROPOSAL_MIGRATIONS);
    try {
      expect((db.all("PRAGMA table_info(proposal)") as { name: string }[]).map((c) => c.name)).toEqual(PROPOSAL_COLUMNS);
      const notNull = (db.all("PRAGMA table_info(proposal)") as { name: string; notnull: number }[]).filter((c) => c.notnull === 1).map((c) => c.name);
      expect(notNull.sort()).toEqual(["action", "after", "args", "created_at", "expires_at", "idem", "key", "launch", "line", "origin", "sid", "state", "target", "unprompted", "why"].sort());
    } finally {
      db.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// RL-47 AC-4 (store part, A1 part b) and AC-17 (docs/specs/RL-47.md REQ-DG-7, REQ-DG-10): the turn
// read keeps `person`, `digest` and `agent` and reads any other origin as `agent`; `saveTurn` writes
// the origin back as it is; `AIDE_DIGEST_MIGRATIONS` is a list of its own with one entry, and the
// lists of RL-44 and RL-45 keep their lengths (1 and 1).

describe("RL-47 AC-4 the turn origin in the store", () => {
  async function store() {
    const { AideStore } = await mod();
    const dir = mkdtempSync(join(tmpdir(), "mesh-aide-store-"));
    dirs.push(dir);
    const file = join(dir, "aide.db");
    return { s: await AideStore.open(file), file };
  }
  const setOrigin = async (file: string, id: number, origin: string) => {
    const { DatabaseSync } = (await import("node:sqlite")) as unknown as { DatabaseSync: new (p: string) => { prepare(sql: string): { run(...a: unknown[]): void }; close(): void } };
    const db = new DatabaseSync(file);
    try {
      db.prepare("UPDATE turn SET origin = ? WHERE id = ?").run(origin, id);
    } finally {
      db.close();
    }
  };

  it("test_AC4_a_digest_turn_reads_back_as_digest_also_after_saveTurn", async () => {
    const { s } = await store();
    try {
      const t = s.openTurn("L", 1000, "digest", ["digest"]);
      expect(s.turn(t.id).origin).toBe("digest");
      expect(s.turn(t.id).after[0]).toBe("digest");
      s.saveTurn({ ...s.turn(t.id), reads: 2 });
      expect(s.turn(t.id).origin).toBe("digest");
      expect(s.lastTurn().origin).toBe("digest");
    } finally {
      s.close();
    }
  });

  it("test_AC4_an_unknown_origin_reads_as_agent_never_as_person", async () => {
    const { s, file } = await store();
    const t = s.openTurn("L", 1000, "person");
    s.close();
    await setOrigin(file, t.id, "bot");
    const { AideStore } = await mod();
    const s2 = await AideStore.open(file);
    try {
      expect(s2.turn(t.id).origin).toBe("agent");
      s2.saveTurn(s2.turn(t.id));
      expect(s2.turn(t.id).origin).toBe("agent");
    } finally {
      s2.close();
    }
  });
});

describe("RL-47 AC-17 the migrations lists", () => {
  it("test_AC17_digest_migrations_one_entry_and_the_other_lists_unchanged", async () => {
    const m = await mod();
    expect(Array.isArray(m.AIDE_DIGEST_MIGRATIONS), "src/store/aide-store.ts exports AIDE_DIGEST_MIGRATIONS").toBe(true);
    expect(m.AIDE_DIGEST_MIGRATIONS).toHaveLength(1);
    for (const t of ["digest_state", "wake", "proposal_seen"]) expect(m.AIDE_DIGEST_MIGRATIONS[0], t).toMatch(new RegExp(`CREATE TABLE (IF NOT EXISTS )?${t}\\b`));
    expect(m.AIDE_MIGRATIONS).toHaveLength(1);
    expect(m.AIDE_SESSION_MIGRATIONS).toHaveLength(1);
    expect(DAEMON_MIGRATIONS).toHaveLength(4);
  });
});
