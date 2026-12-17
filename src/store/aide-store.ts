// RL-44 REQ-AD-17 (docs/specs/RL-44.md): the aide's own store, `<stateDir>/aide/aide.db`, with its own
// migrations list. Launches (the role, C-3), turns (REQ-AD-11), notes and standing instructions
// (REQ-AD-13). The daemon store and its migrations do not change.

import { chmodSync, closeSync, existsSync, openSync } from "node:fs";
import { openSyncDb, type SyncDb } from "./db.ts";

export const AIDE_MIGRATIONS: readonly string[] = [
  `CREATE TABLE launch (
     id TEXT PRIMARY KEY,
     ticket_hash TEXT NOT NULL,
     cwd TEXT NOT NULL,
     packs TEXT NOT NULL,
     state TEXT NOT NULL,
     sid TEXT,
     pid INTEGER,
     created_at INTEGER NOT NULL,
     bound_at INTEGER,
     ended_at INTEGER
   );
   CREATE UNIQUE INDEX launch_ticket ON launch (ticket_hash);
   CREATE TABLE turn (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     launch TEXT NOT NULL,
     at INTEGER NOT NULL,
     origin TEXT NOT NULL,
     state TEXT NOT NULL,
     after TEXT NOT NULL,
     reads INTEGER NOT NULL,
     ended_at INTEGER
   );
   CREATE INDEX turn_launch ON turn (launch, at);
   CREATE TABLE note (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     text TEXT NOT NULL,
     origin TEXT NOT NULL,
     after TEXT NOT NULL,
     turn INTEGER,
     at INTEGER NOT NULL
   );
   CREATE TABLE instruction (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     op TEXT NOT NULL,
     text TEXT NOT NULL,
     target INTEGER,
     origin TEXT NOT NULL,
     after TEXT NOT NULL,
     turn INTEGER,
     at INTEGER NOT NULL,
     state TEXT NOT NULL
   );`,
];

export type LaunchState = "pending" | "bound" | "superseded" | "expired" | "ended" | "lost";

/** One launch: the daemon's record of one aide start (REQ-AD-5). */
export interface AideLaunch {
  /** The session uuid (`--session-id`). */
  id: string;
  ticketHash: string;
  cwd: string;
  /** The names of the packs of this launch. */
  packs: string[];
  state: LaunchState;
  sid?: string | undefined;
  pid?: number | undefined;
  createdAt: number;
  boundAt?: number | undefined;
  endedAt?: number | undefined;
}

export interface AideTurn {
  id: number;
  launch: string;
  at: number;
  origin: "person" | "agent";
  state: "open" | "closed";
  /** The sources the turn read, in the order it first read them, each once. */
  after: string[];
  reads: number;
  endedAt?: number | undefined;
}

export interface AideNote {
  id: number;
  text: string;
  origin: string;
  after: string[];
  turn?: number | undefined;
  at: number;
}

export interface AideInstruction {
  id: number;
  op: "instruct" | "forget";
  text: string;
  target?: number | undefined;
  origin: string;
  after: string[];
  turn?: number | undefined;
  at: number;
  state: "pending" | "kept";
}

interface LaunchRow {
  id: string;
  ticket_hash: string;
  cwd: string;
  packs: string;
  state: string;
  sid: string | null;
  pid: number | null;
  created_at: number;
  bound_at: number | null;
  ended_at: number | null;
}

interface TurnRow {
  id: number;
  launch: string;
  at: number;
  origin: string;
  state: string;
  after: string;
  reads: number;
  ended_at: number | null;
}

interface NoteRow {
  id: number;
  text: string;
  origin: string;
  after: string;
  turn: number | null;
  at: number;
}

interface InstructionRow extends NoteRow {
  op: string;
  target: number | null;
  state: string;
}

const list = (json: string): string[] => {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const opt = <T>(v: T | null): T | undefined => (v === null ? undefined : v);

function toLaunch(r: LaunchRow): AideLaunch {
  return {
    id: r.id,
    ticketHash: r.ticket_hash,
    cwd: r.cwd,
    packs: list(r.packs),
    state: r.state as LaunchState,
    sid: opt(r.sid),
    pid: opt(r.pid),
    createdAt: r.created_at,
    boundAt: opt(r.bound_at),
    endedAt: opt(r.ended_at),
  };
}

function toTurn(r: TurnRow): AideTurn {
  return { id: r.id, launch: r.launch, at: r.at, origin: r.origin === "agent" ? "agent" : "person", state: r.state === "open" ? "open" : "closed", after: list(r.after), reads: r.reads, endedAt: opt(r.ended_at) };
}

function toNote(r: NoteRow): AideNote {
  return { id: r.id, text: r.text, origin: r.origin, after: list(r.after), turn: opt(r.turn), at: r.at };
}

function toInstruction(r: InstructionRow): AideInstruction {
  return { ...toNote(r), op: r.op === "forget" ? "forget" : "instruct", target: opt(r.target), state: r.state === "kept" ? "kept" : "pending" };
}

/** The files of a SQLite database in WAL mode. */
const dbFiles = (path: string) => [path, `${path}-wal`, `${path}-shm`];

export class AideStore {
  readonly db: SyncDb;

  constructor(db: SyncDb) {
    this.db = db;
  }

  /**
   * Open (make) `aide.db` with mode 0600, and `-wal` and `-shm` with mode 0600 when they exist
   * (they hold the person's notes; SQLite makes a later one with the mode of the database file).
   */
  static async open(path: string): Promise<AideStore> {
    if (!existsSync(path)) closeSync(openSync(path, "a", 0o600));
    chmodSync(path, 0o600);
    const db = await openSyncDb(path, AIDE_MIGRATIONS);
    for (const f of dbFiles(path)) if (existsSync(f)) chmodSync(f, 0o600);
    return new AideStore(db);
  }

  close(): void {
    this.db.close();
  }

  // ---------- launches ----------

  launches(): AideLaunch[] {
    return this.db.all<LaunchRow>("SELECT * FROM launch ORDER BY created_at, rowid").map(toLaunch);
  }

  addLaunch(l: AideLaunch): void {
    this.db.run(
      "INSERT INTO launch (id, ticket_hash, cwd, packs, state, sid, pid, created_at, bound_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      l.id,
      l.ticketHash,
      l.cwd,
      JSON.stringify(l.packs),
      l.state,
      l.sid ?? null,
      l.pid ?? null,
      l.createdAt,
      l.boundAt ?? null,
      l.endedAt ?? null,
    );
  }

  /** Write the state, binding and end of a launch. */
  saveLaunch(l: AideLaunch): void {
    this.db.run("UPDATE launch SET state = ?, sid = ?, pid = ?, bound_at = ?, ended_at = ? WHERE id = ?", l.state, l.sid ?? null, l.pid ?? null, l.boundAt ?? null, l.endedAt ?? null, l.id);
  }

  deleteLaunches(ids: readonly string[]): void {
    this.db.transaction(() => {
      for (const id of ids) this.db.run("DELETE FROM launch WHERE id = ?", id);
    });
  }

  // ---------- turns ----------

  openTurn(launch: string, at: number, origin: "person" | "agent"): AideTurn {
    const r = this.db.run("INSERT INTO turn (launch, at, origin, state, after, reads) VALUES (?, ?, ?, 'open', '[]', 0)", launch, at, origin);
    return { id: r.lastId, launch, at, origin, state: "open", after: [], reads: 0 };
  }

  /** The open turn of a launch (the newest one when, by a fault, there are more). */
  openTurnOf(launch: string): AideTurn | undefined {
    const r = this.db.get<TurnRow>("SELECT * FROM turn WHERE launch = ? AND state = 'open' ORDER BY id DESC LIMIT 1", launch);
    return r ? toTurn(r) : undefined;
  }

  /**
   * Close the open turns of a launch. `by`: `stop` (the session's `Stop`; the row state is
   * `stopped`) or `prompt` (a new prompt closed it; the row state is `closed`). Both read as
   * `closed`; only a `Stop` counts for `lastStop` (review lc2 r1 N3).
   */
  closeTurns(launch: string, at: number, by: "stop" | "prompt" = "stop"): void {
    this.db.run("UPDATE turn SET state = ?, ended_at = ? WHERE launch = ? AND state = 'open'", by === "stop" ? "stopped" : "closed", at, launch);
  }

  /** The time of the last `Stop` of a launch (a turn that a new prompt closed does not count). */
  lastStop(launch: string): number | undefined {
    return opt(this.db.get<{ t: number | null }>("SELECT MAX(ended_at) AS t FROM turn WHERE launch = ? AND state = 'stopped'", launch)?.t ?? null);
  }

  saveTurn(t: AideTurn): void {
    this.db.run("UPDATE turn SET after = ?, reads = ?, origin = ? WHERE id = ?", JSON.stringify(t.after), t.reads, t.origin, t.id);
  }

  /**
   * Add sources to a turn and, for a read, one read. It reads the row as it is now, so a call
   * that waited does not write over the work of another call (review lc2 r1 N3).
   */
  addToTurn(id: number, sources: readonly string[], read: boolean): void {
    this.db.transaction(() => {
      const r = this.db.get<TurnRow>("SELECT * FROM turn WHERE id = ?", id);
      if (!r) return;
      const after = list(r.after);
      for (const x of sources) if (!after.includes(x)) after.push(x);
      this.db.run("UPDATE turn SET after = ?, reads = reads + ? WHERE id = ?", JSON.stringify(after), read ? 1 : 0, id);
    });
  }

  /**
   * Reads of the turns of a launch that were open at some time after `since`: the turns that
   * started after it, are still open, or ended after it. A long turn counts all its reads (review
   * lc2 r1 N2: a turn that started before the window can still read in it).
   */
  readsSince(launch: string, since: number): number {
    return this.db.get<{ n: number | null }>("SELECT SUM(reads) AS n FROM turn WHERE launch = ? AND (at > ? OR ended_at IS NULL OR ended_at > ?)", launch, since, since)?.n ?? 0;
  }

  turnsSince(since: number): number {
    return this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM turn WHERE at >= ?", since)?.n ?? 0;
  }

  /** Delete the turns older than `before`, except the newest `keep`. */
  pruneTurns(before: number, keep: number): void {
    this.db.run("DELETE FROM turn WHERE at < ? AND id NOT IN (SELECT id FROM turn ORDER BY at DESC, id DESC LIMIT ?)", before, keep);
  }

  // ---------- notes ----------

  notes(): AideNote[] {
    return this.db.all<NoteRow>("SELECT * FROM note ORDER BY id").map(toNote);
  }

  notesInTurn(turn: number): number {
    return this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM note WHERE turn = ?", turn)?.n ?? 0;
  }

  /** Add a note; then delete the oldest notes while the notes' text is over `maxBytes` (UTF-8). */
  addNote(n: Omit<AideNote, "id">, maxBytes: number): AideNote {
    return this.db.transaction(() => {
      const r = this.db.run("INSERT INTO note (text, origin, after, turn, at) VALUES (?, ?, ?, ?, ?)", n.text, n.origin, JSON.stringify(n.after), n.turn ?? null, n.at);
      const rows = this.db.all<{ id: number; text: string }>("SELECT id, text FROM note ORDER BY id");
      let total = rows.reduce((a, x) => a + Buffer.byteLength(x.text, "utf8"), 0);
      for (const x of rows) {
        if (total <= maxBytes) break;
        this.db.run("DELETE FROM note WHERE id = ?", x.id);
        total -= Buffer.byteLength(x.text, "utf8");
      }
      return { ...n, id: r.lastId };
    });
  }

  // ---------- instructions ----------

  instructions(): AideInstruction[] {
    return this.db.all<InstructionRow>("SELECT * FROM instruction ORDER BY id").map(toInstruction);
  }

  instruction(id: number): AideInstruction | undefined {
    const r = this.db.get<InstructionRow>("SELECT * FROM instruction WHERE id = ?", id);
    return r ? toInstruction(r) : undefined;
  }

  addInstruction(i: Omit<AideInstruction, "id">): AideInstruction {
    const r = this.db.run(
      "INSERT INTO instruction (op, text, target, origin, after, turn, at, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      i.op,
      i.text,
      i.target ?? null,
      i.origin,
      JSON.stringify(i.after),
      i.turn ?? null,
      i.at,
      i.state,
    );
    return { ...i, id: r.lastId };
  }

  keepInstruction(id: number): void {
    this.db.run("UPDATE instruction SET state = 'kept' WHERE id = ?", id);
  }

  deleteInstructions(ids: readonly number[]): void {
    this.db.transaction(() => {
      for (const id of ids) this.db.run("DELETE FROM instruction WHERE id = ?", id);
    });
  }
}
