// RL-44 REQ-AD-17 (docs/specs/RL-44.md): the aide's own store, `<stateDir>/aide/aide.db`, with its own
// migrations list. Launches (the role, C-3), turns (REQ-AD-11), notes and standing instructions
// (REQ-AD-13). The daemon store and its migrations do not change.
//
// RL-45 REQ-AS-14 (docs/specs/RL-45.md): the supervised aide's state is in a second file,
// `<stateDir>/aide/aide-session.db`, with its own migrations list (`AideSessionStore`), so a daemon of
// RL-44 still opens `aide.db`. The turn states of RL-45 are written into `aide.db`'s TEXT column.

import { chmodSync, closeSync, existsSync, openSync } from "node:fs";
import type { Proposal, TurnOrigin } from "../protocol/index.ts";
import { openSyncDb, openSyncDbNow, type SqliteCtor, type SyncDb } from "./db.ts";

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

/** RL-45 REQ-AS-7: the turn states. */
export type TurnState = "queued" | "running" | "answered" | "failed" | "expired" | "dropped";
const TURN_STATES: readonly string[] = ["queued", "running", "answered", "failed", "expired", "dropped"];

export interface AideTurn {
  id: number;
  /** The launch: the delivering launch, or for a queued turn the newest launch when it was made (`""`: none). */
  launch: string;
  at: number;
  origin: TurnOrigin;
  state: TurnState;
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

/** RL-45: a state RL-44 wrote (`open`, `stopped`, `closed`) reads as `answered` with `ended_at`, else `running`. */
function turnState(r: TurnRow): TurnState {
  if (TURN_STATES.includes(r.state)) return r.state as TurnState;
  return r.ended_at !== null ? "answered" : "running";
}

/** RL-47 A1 (b): `person`, `digest` and `agent` read as they are; any other origin reads as `agent`, never as `person`. */
export function turnOrigin(raw: string): TurnOrigin {
  return raw === "person" || raw === "digest" ? raw : "agent";
}

function toTurn(r: TurnRow): AideTurn {
  return { id: r.id, launch: r.launch, at: r.at, origin: turnOrigin(r.origin), state: turnState(r), after: list(r.after), reads: r.reads, endedAt: opt(r.ended_at) };
}

/** The SQL of a turn that runs (RL-44's `open`, RL-45's `running`). */
const RUNNING = "state IN ('open', 'running')";
/** The SQL of a turn that reached a session (not `queued`, `expired` or `dropped`). */
const DELIVERED = "state NOT IN ('queued', 'expired', 'dropped')";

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

  openTurn(launch: string, at: number, origin: TurnOrigin, after: readonly string[] = []): AideTurn {
    const r = this.db.run("INSERT INTO turn (launch, at, origin, state, after, reads) VALUES (?, ?, ?, 'running', ?, 0)", launch, at, origin, JSON.stringify(after));
    return { id: r.lastId, launch, at, origin, state: "running", after: [...after], reads: 0 };
  }

  /** RL-45 REQ-AS-5: a turn in state `queued` (an ask not delivered yet). */
  queueTurn(launch: string, at: number, origin: TurnOrigin, after: readonly string[] = []): AideTurn {
    const r = this.db.run("INSERT INTO turn (launch, at, origin, state, after, reads) VALUES (?, ?, ?, 'queued', ?, 0)", launch, at, origin, JSON.stringify(after));
    return { id: r.lastId, launch, at, origin, state: "queued", after: [...after], reads: 0 };
  }

  /** RL-45 REQ-AS-5: a queued turn is delivered: it runs, as a turn of the delivering launch. */
  startTurn(id: number, launch: string, origin: TurnOrigin, after: readonly string[]): void {
    this.db.run("UPDATE turn SET state = 'running', launch = ?, origin = ?, after = ? WHERE id = ?", launch, origin, JSON.stringify(after), id);
  }

  /** RL-45: a turn ends in `state` (failed, expired, dropped) at `at`. */
  endTurn(id: number, state: TurnState, at: number): void {
    this.db.run("UPDATE turn SET state = ?, ended_at = ? WHERE id = ?", state, at, id);
  }

  turn(id: number): AideTurn | undefined {
    const r = this.db.get<TurnRow>("SELECT * FROM turn WHERE id = ?", id);
    return r ? toTurn(r) : undefined;
  }

  /** RL-45 REQ-AS-9: the turns with `id > since`, the newest `limit` of them, oldest first. */
  turnsAfter(since: number, limit: number): AideTurn[] {
    return this.db
      .all<TurnRow>("SELECT * FROM turn WHERE id > ? ORDER BY id DESC LIMIT ?", since, limit)
      .map(toTurn)
      .reverse();
  }

  /** RL-45: every turn in a state (oldest first). */
  turnsIn(state: TurnState): AideTurn[] {
    const where = state === "running" ? RUNNING : "state = ?";
    return this.db.all<TurnRow>(`SELECT * FROM turn WHERE ${where} ORDER BY id`, ...(state === "running" ? [] : [state])).map(toTurn);
  }

  /** RL-45: the newest turn that is not `queued`. */
  lastTurn(): AideTurn | undefined {
    const r = this.db.get<TurnRow>("SELECT * FROM turn WHERE state <> 'queued' ORDER BY id DESC LIMIT 1");
    return r ? toTurn(r) : undefined;
  }

  /** RL-45 REQ-AS-3: the turns delivered to a launch. */
  deliveredTurns(launch: string): AideTurn[] {
    return this.db.all<TurnRow>(`SELECT * FROM turn WHERE launch = ? AND ${DELIVERED} ORDER BY id`, launch).map(toTurn);
  }

  /** RL-45 REQ-AS-7: the ids of the newest `n` turns. */
  newestTurnIds(n: number): number[] {
    return this.db.all<{ id: number }>("SELECT id FROM turn ORDER BY id DESC LIMIT ?", n).map((r) => r.id);
  }

  /** The ids of every turn. */
  turnIds(): number[] {
    return this.db.all<{ id: number }>("SELECT id FROM turn").map((r) => r.id);
  }

  /** The open turn of a launch (the newest one when, by a fault, there are more). */
  openTurnOf(launch: string): AideTurn | undefined {
    const r = this.db.get<TurnRow>(`SELECT * FROM turn WHERE launch = ? AND ${RUNNING} ORDER BY id DESC LIMIT 1`, launch);
    return r ? toTurn(r) : undefined;
  }

  /**
   * Close the open turns of a launch. `by`: `stop` (the session's `Stop`; the row state is
   * `stopped`) or `prompt` (a new prompt closed it; the row state is `closed`). Both read as
   * `closed`; only a `Stop` counts for `lastStop` (review lc2 r1 N3).
   */
  closeTurns(launch: string, at: number, by: "stop" | "prompt" = "stop"): void {
    this.db.run(`UPDATE turn SET state = ?, ended_at = ? WHERE launch = ? AND ${RUNNING}`, by === "stop" ? "answered" : "closed", at, launch);
  }

  /** The time of the last `Stop` of a launch (a turn that a new prompt closed does not count). */
  lastStop(launch: string): number | undefined {
    return opt(this.db.get<{ t: number | null }>("SELECT MAX(ended_at) AS t FROM turn WHERE launch = ? AND state IN ('stopped', 'answered')", launch)?.t ?? null);
  }

  /** RL-45 REQ-AS-3: the time the last turn of a launch ended. */
  lastEnd(launch: string): number | undefined {
    return opt(this.db.get<{ t: number | null }>("SELECT MAX(ended_at) AS t FROM turn WHERE launch = ?", launch)?.t ?? null);
  }

  /** RL-47 send gate 3: the time the last delivered turn of an origin ended. */
  lastEndOf(origin: TurnOrigin): number | undefined {
    return opt(this.db.get<{ t: number | null }>(`SELECT MAX(ended_at) AS t FROM turn WHERE origin = ? AND ${DELIVERED}`, origin)?.t ?? null);
  }

  /** RL-45 REQ-AS-3: the time the last turn of a launch was opened or delivered. */
  lastOpen(launch: string): number | undefined {
    return opt(this.db.get<{ t: number | null }>(`SELECT MAX(at) AS t FROM turn WHERE launch = ? AND ${DELIVERED}`, launch)?.t ?? null);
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

  /** Turns of the time since `since` (RL-45: delivered turns only). */
  turnsSince(since: number): number {
    return this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM turn WHERE at >= ? AND ${DELIVERED}`, since)?.n ?? 0;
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

// ---------- RL-45 REQ-AS-14: aide-session.db ----------

export const AIDE_SESSION_MIGRATIONS: readonly string[] = [
  `CREATE TABLE launch_ext (
     id TEXT PRIMARY KEY,
     mode TEXT NOT NULL,
     pane TEXT,
     tmux_socket TEXT,
     mesh_version TEXT,
     packs TEXT NOT NULL,
     end_requested INTEGER NOT NULL DEFAULT 0,
     end_reason TEXT
   );
   CREATE TABLE ask (
     turn INTEGER PRIMARY KEY,
     text TEXT NOT NULL,
     source TEXT NOT NULL,
     origin TEXT NOT NULL,
     asked_from TEXT,
     state TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     delivered_at INTEGER,
     method TEXT
   );
   CREATE TABLE turn_text (
     turn INTEGER PRIMARY KEY,
     question TEXT,
     answer TEXT,
     source TEXT,
     reason TEXT
   );
   CREATE TABLE supervisor (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     crashes TEXT NOT NULL,
     down_reason TEXT,
     restart_at INTEGER,
     stopped_reason TEXT
   );`,
];

/** The RL-45 record of a launch: its mode and window. A launch with none is a terminal launch. */
export interface LaunchExt {
  id: string;
  mode: "supervised" | "terminal";
  pane?: string | undefined;
  tmuxSocket?: string | undefined;
  meshVersion?: string | undefined;
  /** The accepted packs at launch, with their hashes. */
  packs: { name: string; hash: string }[];
  endRequested: boolean;
  endReason?: string | undefined;
}

export type AskState = "queued" | "delivered" | "expired" | "dropped";

/** One ask (REQ-AS-5); `turn` is its aide.db turn id. */
export interface AideAsk {
  turn: number;
  text: string;
  /** RL-47: `digest` is the daemon's own ask of a digest. */
  source: "tui" | "cli" | "restart" | "digest";
  origin: TurnOrigin;
  askedFrom?: string | undefined;
  state: AskState;
  createdAt: number;
  deliveredAt?: number | undefined;
  method?: string | undefined;
}

export interface TurnText {
  turn: number;
  question?: string | null | undefined;
  answer?: string | null | undefined;
  source?: string | undefined;
  reason?: string | undefined;
}

export interface SupervisorRow {
  crashes: number[];
  downReason?: string | undefined;
  restartAt?: number | undefined;
  stoppedReason?: string | undefined;
}

interface LaunchExtRow {
  id: string;
  mode: string;
  pane: string | null;
  tmux_socket: string | null;
  mesh_version: string | null;
  packs: string;
  end_requested: number;
  end_reason: string | null;
}

interface AskRow {
  turn: number;
  text: string;
  source: string;
  origin: string;
  asked_from: string | null;
  state: string;
  created_at: number;
  delivered_at: number | null;
  method: string | null;
}

interface TurnTextRow {
  turn: number;
  question: string | null;
  answer: string | null;
  source: string | null;
  reason: string | null;
}

function toLaunchExt(r: LaunchExtRow): LaunchExt {
  let packs: { name: string; hash: string }[] = [];
  try {
    const v = JSON.parse(r.packs) as unknown;
    if (Array.isArray(v)) packs = v.filter((x): x is { name: string; hash: string } => !!x && typeof x.name === "string" && typeof x.hash === "string");
  } catch {
    packs = [];
  }
  return {
    id: r.id,
    mode: r.mode === "supervised" ? "supervised" : "terminal",
    pane: opt(r.pane),
    tmuxSocket: opt(r.tmux_socket),
    meshVersion: opt(r.mesh_version),
    packs,
    endRequested: r.end_requested !== 0,
    endReason: opt(r.end_reason),
  };
}

function toAsk(r: AskRow): AideAsk {
  return {
    turn: r.turn,
    text: r.text,
    source: r.source === "restart" || r.source === "digest" || r.source === "cli" ? r.source : "tui",
    origin: turnOrigin(r.origin),
    askedFrom: opt(r.asked_from),
    state: (["queued", "delivered", "expired", "dropped"].includes(r.state) ? r.state : "dropped") as AskState,
    createdAt: r.created_at,
    deliveredAt: opt(r.delivered_at),
    method: opt(r.method),
  };
}

/**
 * RL-45 REQ-AS-14: `<stateDir>/aide/aide-session.db`. The daemon makes it at the first write only
 * (a supervised start, an ask that makes a turn, a role session's prompt or `Stop`); a read never
 * makes it.
 */
export class AideSessionStore {
  readonly db: SyncDb;

  constructor(db: SyncDb) {
    this.db = db;
  }

  /** Open (make) the file with mode 0600, synchronously (the constructor of `loadSqlite`). */
  static open(Ctor: SqliteCtor, path: string): AideSessionStore {
    if (!existsSync(path)) closeSync(openSync(path, "a", 0o600));
    chmodSync(path, 0o600);
    const db = openSyncDbNow(Ctor, path, AIDE_SESSION_MIGRATIONS);
    for (const f of dbFiles(path)) if (existsSync(f)) chmodSync(f, 0o600);
    return new AideSessionStore(db);
  }

  close(): void {
    this.db.close();
  }

  // ---------- launch_ext ----------

  launchExts(): LaunchExt[] {
    return this.db.all<LaunchExtRow>("SELECT * FROM launch_ext").map(toLaunchExt);
  }

  launchExt(id: string): LaunchExt | undefined {
    const r = this.db.get<LaunchExtRow>("SELECT * FROM launch_ext WHERE id = ?", id);
    return r ? toLaunchExt(r) : undefined;
  }

  addLaunchExt(l: LaunchExt): void {
    this.db.run(
      "INSERT INTO launch_ext (id, mode, pane, tmux_socket, mesh_version, packs, end_requested, end_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      l.id,
      l.mode,
      l.pane ?? null,
      l.tmuxSocket ?? null,
      l.meshVersion ?? null,
      JSON.stringify(l.packs),
      l.endRequested ? 1 : 0,
      l.endReason ?? null,
    );
  }

  setWindow(id: string, pane: string, tmuxSocket: string | undefined): void {
    this.db.run("UPDATE launch_ext SET pane = ?, tmux_socket = ? WHERE id = ?", pane, tmuxSocket ?? null, id);
  }

  /** The daemon asked for the end of this launch (before its first signal). */
  requestEnd(id: string, reason: string): void {
    this.db.run("UPDATE launch_ext SET end_requested = 1, end_reason = ? WHERE id = ?", reason, id);
  }

  setEndReason(id: string, reason: string): void {
    this.db.run("UPDATE launch_ext SET end_reason = ? WHERE id = ?", reason, id);
  }

  // ---------- asks ----------

  addAsk(a: AideAsk): void {
    this.db.run(
      "INSERT INTO ask (turn, text, source, origin, asked_from, state, created_at, delivered_at, method) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      a.turn,
      a.text,
      a.source,
      a.origin,
      a.askedFrom ?? null,
      a.state,
      a.createdAt,
      a.deliveredAt ?? null,
      a.method ?? null,
    );
  }

  ask(turn: number): AideAsk | undefined {
    const r = this.db.get<AskRow>("SELECT * FROM ask WHERE turn = ?", turn);
    return r ? toAsk(r) : undefined;
  }

  /** The queued asks, oldest first. */
  queuedAsks(): AideAsk[] {
    return this.db.all<AskRow>("SELECT * FROM ask WHERE state = 'queued' ORDER BY turn").map(toAsk);
  }

  /** Asks posted since `since` (not the daemon's own `restart` asks). */
  asksSince(since: number): AideAsk[] {
    return this.db.all<AskRow>("SELECT * FROM ask WHERE created_at > ? AND source <> 'restart'", since).map(toAsk);
  }

  setAskState(turn: number, state: AskState, at?: number, method?: string): void {
    if (state === "delivered") this.db.run("UPDATE ask SET state = ?, delivered_at = ?, method = ? WHERE turn = ?", state, at ?? null, method ?? null, turn);
    else this.db.run("UPDATE ask SET state = ? WHERE turn = ?", state, turn);
  }

  // ---------- turn texts ----------

  text(turn: number): TurnText | undefined {
    const r = this.db.get<TurnTextRow>("SELECT * FROM turn_text WHERE turn = ?", turn);
    return r ? { turn: r.turn, question: r.question, answer: r.answer, source: opt(r.source), reason: opt(r.reason) } : undefined;
  }

  /** Write the given fields of a turn's texts (the others stay). */
  setText(turn: number, t: Omit<TurnText, "turn">): void {
    this.db.transaction(() => {
      this.db.run("INSERT OR IGNORE INTO turn_text (turn) VALUES (?)", turn);
      for (const k of ["question", "answer", "source", "reason"] as const) {
        if (k in t) this.db.run(`UPDATE turn_text SET ${k} = ? WHERE turn = ?`, t[k] ?? null, turn);
      }
    });
  }

  /** REQ-AS-7: only the turns in `keep` keep their question and answer. */
  dropTexts(keep: readonly number[]): void {
    const ids = keep.length ? keep.join(",") : "-1";
    this.db.run(`UPDATE turn_text SET question = NULL, answer = NULL WHERE turn NOT IN (${ids}) AND (question IS NOT NULL OR answer IS NOT NULL)`);
  }

  /** REQ-AS-14: delete the ask and text rows of turns not in `known`. */
  deleteOrphans(known: readonly number[]): void {
    const set = new Set(known);
    this.db.transaction(() => {
      for (const r of this.db.all<{ turn: number }>("SELECT turn FROM ask UNION SELECT turn FROM turn_text")) {
        if (set.has(r.turn)) continue;
        this.db.run("DELETE FROM ask WHERE turn = ?", r.turn);
        this.db.run("DELETE FROM turn_text WHERE turn = ?", r.turn);
      }
    });
  }

  // ---------- the supervisor ----------

  supervisor(): SupervisorRow {
    const r = this.db.get<{ crashes: string; down_reason: string | null; restart_at: number | null; stopped_reason: string | null }>("SELECT * FROM supervisor WHERE id = 1");
    if (!r) return { crashes: [] };
    let crashes: number[] = [];
    try {
      const v = JSON.parse(r.crashes) as unknown;
      if (Array.isArray(v)) crashes = v.filter((x): x is number => typeof x === "number");
    } catch {
      crashes = [];
    }
    return { crashes, downReason: opt(r.down_reason), restartAt: opt(r.restart_at), stoppedReason: opt(r.stopped_reason) };
  }

  saveSupervisor(s: SupervisorRow): void {
    this.db.run(
      "INSERT INTO supervisor (id, crashes, down_reason, restart_at, stopped_reason) VALUES (1, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET crashes = excluded.crashes, down_reason = excluded.down_reason, restart_at = excluded.restart_at, stopped_reason = excluded.stopped_reason",
      JSON.stringify(s.crashes),
      s.downReason ?? null,
      s.restartAt ?? null,
      s.stoppedReason ?? null,
    );
  }
}

// ---------- RL-46 REQ-PR-14: aide-proposals.db ----------

/**
 * RL-46 REQ-PR-14 (docs/specs/RL-46.md): the proposals are in a third file, `aide-proposals.db`, with
 * its own migrations list, so a daemon of `aide-session` still opens `aide.db` and `aide-session.db`.
 */
export const AIDE_PROPOSAL_MIGRATIONS: readonly string[] = [
  `CREATE TABLE proposal (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     launch TEXT NOT NULL,
     sid TEXT NOT NULL,
     turn INTEGER,
     idem TEXT NOT NULL,
     action TEXT NOT NULL,
     args TEXT NOT NULL,
     key TEXT NOT NULL,
     target TEXT NOT NULL,
     why TEXT NOT NULL,
     origin TEXT NOT NULL,
     unprompted INTEGER NOT NULL,
     after TEXT NOT NULL,
     asked_from TEXT,
     line TEXT NOT NULL,
     state TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     decided_at INTEGER,
     surface TEXT,
     reason TEXT,
     result TEXT
   );
   CREATE INDEX proposal_state ON proposal (state, created_at);`,
];

/** A stored proposal: the `Proposal` of C-5 and the store's own fields (REQ-PR-14). */
export type StoredProposal = Proposal & { launch: string; turn?: number | undefined; idem: string; key: string; target: string };

interface ProposalRow {
  id: number;
  launch: string;
  sid: string;
  turn: number | null;
  idem: string;
  action: string;
  args: string;
  key: string;
  target: string;
  why: string;
  origin: string;
  unprompted: number;
  after: string;
  asked_from: string | null;
  line: string;
  state: string;
  created_at: number;
  expires_at: number;
  decided_at: number | null;
  surface: string | null;
  reason: string | null;
  result: string | null;
}

const PROPOSAL_STATES: readonly string[] = ["open", "confirmed", "done", "failed", "rejected", "expired", "stale", "superseded"];

function parseJson<T>(s: string | null, fallback: T): T {
  if (s === null) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

function toProposal(r: ProposalRow): StoredProposal {
  const decided = r.decided_at !== null ? { at: r.decided_at, surface: r.surface === "cli" ? ("cli" as const) : ("tui" as const), ...(r.reason !== null ? { reason: r.reason } : {}) } : undefined;
  const result = parseJson<Proposal["result"] | undefined>(r.result, undefined);
  return {
    id: r.id,
    sid: r.sid,
    action: r.action as Proposal["action"],
    args: parseJson<Record<string, unknown>>(r.args, {}),
    why: r.why,
    origin: r.origin === "agent" || r.origin === "digest" ? r.origin : "person",
    unprompted: r.unprompted === 1,
    after: parseJson<string[]>(r.after, []),
    ...(r.asked_from !== null ? { askedFrom: r.asked_from } : {}),
    state: (PROPOSAL_STATES.includes(r.state) ? r.state : "failed") as Proposal["state"],
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    line: r.line,
    ...(decided ? { decided } : {}),
    ...(result ? { result } : {}),
    launch: r.launch,
    ...(r.turn !== null ? { turn: r.turn } : {}),
    idem: r.idem,
    key: r.key,
    target: r.target,
  };
}

const KEEP_MS = 7 * 24 * 3_600_000;
const KEEP_NEWEST = 200;

export class AideProposalStore {
  readonly db: SyncDb;

  constructor(db: SyncDb) {
    this.db = db;
  }

  /** Open (make) the file with mode 0600, synchronously (the constructor of `loadSqlite`). */
  static open(Ctor: SqliteCtor, path: string): AideProposalStore {
    if (!existsSync(path)) closeSync(openSync(path, "a", 0o600));
    chmodSync(path, 0o600);
    const db = openSyncDbNow(Ctor, path, AIDE_PROPOSAL_MIGRATIONS);
    for (const f of dbFiles(path)) if (existsSync(f)) chmodSync(f, 0o600);
    return new AideProposalStore(db);
  }

  close(): void {
    this.db.close();
  }

  /** RL-58 F1 M2: called after every add and set (the daemon tells event clients to re-read the aide). */
  onWrite: (() => void) | undefined = undefined;

  /** Store a new proposal; returns it with its id. */
  add(p: Omit<StoredProposal, "id">): StoredProposal {
    const r = this.db.run(
      "INSERT INTO proposal (launch, sid, turn, idem, action, args, key, target, why, origin, unprompted, after, asked_from, line, state, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      p.launch,
      p.sid,
      p.turn ?? null,
      p.idem,
      p.action,
      JSON.stringify(p.args),
      p.key,
      p.target,
      p.why,
      p.origin,
      p.unprompted ? 1 : 0,
      JSON.stringify(p.after),
      p.askedFrom ?? null,
      p.line,
      p.state,
      p.createdAt,
      p.expiresAt,
    );
    this.onWrite?.();
    return this.get(r.lastId) as StoredProposal;
  }

  get(id: number): StoredProposal | undefined {
    const r = this.db.get<ProposalRow>("SELECT * FROM proposal WHERE id = ?", id);
    return r ? toProposal(r) : undefined;
  }

  /** RL-47 REQ-DG-8: every proposal, oldest first. */
  all(): StoredProposal[] {
    return this.db.all<ProposalRow>("SELECT * FROM proposal ORDER BY id").map(toProposal);
  }

  /** The open proposals, oldest first. */
  open(): StoredProposal[] {
    return this.db.all<ProposalRow>("SELECT * FROM proposal WHERE state = 'open' ORDER BY id").map(toProposal);
  }

  /** The newest `n` proposals of any state, newest first (`notOpen`: only those that are not open). */
  newest(n: number, notOpen = false): StoredProposal[] {
    return this.db.all<ProposalRow>(`SELECT * FROM proposal ${notOpen ? "WHERE state <> 'open' " : ""}ORDER BY id DESC LIMIT ?`, n).map(toProposal);
  }

  /** How many proposals were made at or after `since` (any state). */
  createdSince(since: number): number {
    return this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM proposal WHERE created_at >= ?", since)?.n ?? 0;
  }

  /** How many proposals one turn made. */
  inTurn(turn: number): number {
    return this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM proposal WHERE turn = ?", turn)?.n ?? 0;
  }

  /** Change the state, the decision and the result of a proposal. */
  set(id: number, s: { state: Proposal["state"]; decided?: Proposal["decided"] | null; result?: Proposal["result"] | null }): StoredProposal | undefined {
    const cur = this.get(id);
    if (!cur) return undefined;
    const decided = s.decided === undefined ? cur.decided : (s.decided ?? undefined);
    const result = s.result === undefined ? cur.result : (s.result ?? undefined);
    this.db.run(
      "UPDATE proposal SET state = ?, decided_at = ?, surface = ?, reason = ?, result = ? WHERE id = ?",
      s.state,
      decided?.at ?? null,
      decided?.surface ?? null,
      decided?.reason ?? null,
      result ? JSON.stringify(result) : null,
      id,
    );
    this.onWrite?.();
    return this.get(id);
  }

  /**
   * At a daemon start: a proposal left `confirmed` becomes `failed` (`interrupted`), and a proposal
   * older than 7 days that is not among the newest 200 is deleted.
   */
  sweepAtStart(now: number): void {
    const interrupted = JSON.stringify({ ok: false, code: "interrupted", message: "the daemon stopped while it ran; check the result before you ask again" });
    this.db.transaction(() => {
      this.db.run("UPDATE proposal SET state = 'failed', result = ? WHERE state = 'confirmed'", interrupted);
      this.db.run("DELETE FROM proposal WHERE created_at < ? AND id NOT IN (SELECT id FROM proposal ORDER BY id DESC LIMIT ?)", now - KEEP_MS, KEEP_NEWEST);
    });
  }
}

// ---------- RL-47 REQ-DG-10: aide-digest.db ----------

/**
 * RL-47 REQ-DG-10 (docs/specs/RL-47.md): the digest state is in a fourth file, `aide-digest.db`, with
 * its own migrations list, so an older daemon still opens the other files. The daemon makes the file
 * at its first write only.
 */
export const AIDE_DIGEST_MIGRATIONS: readonly string[] = [
  `CREATE TABLE digest_state (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     baseline TEXT,
     last_check_at INTEGER,
     last_sent_at INTEGER,
     held INTEGER NOT NULL DEFAULT 0,
     held_by TEXT,
     run INTEGER NOT NULL DEFAULT 0,
     skip INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE wake (
     turn INTEGER PRIMARY KEY,
     at INTEGER NOT NULL
   );
   CREATE TABLE proposal_seen (
     id INTEGER PRIMARY KEY,
     created_at INTEGER NOT NULL,
     state TEXT NOT NULL,
     unprompted INTEGER NOT NULL,
     decided INTEGER NOT NULL,
     seen_at INTEGER NOT NULL,
     counted INTEGER NOT NULL DEFAULT 0
   );`,
];

/** The row of `digest_state`. `baseline` is the JSON text of a snapshot (the store does not read it). */
export interface DigestState {
  baseline: string | null;
  lastCheckAt?: number | undefined;
  lastSentAt?: number | undefined;
  held: number;
  heldBy?: "hour" | "day" | undefined;
  run: number;
  skip: number;
}

/** One `proposal_seen` row: the time this daemon first saw a proposal in a final state. */
export interface ProposalSeen {
  id: number;
  createdAt: number;
  state: string;
  unprompted: boolean;
  decided: boolean;
  seenAt: number;
  counted: boolean;
}

interface DigestStateRow {
  baseline: string | null;
  last_check_at: number | null;
  last_sent_at: number | null;
  held: number;
  held_by: string | null;
  run: number;
  skip: number;
}

interface ProposalSeenRow {
  id: number;
  created_at: number;
  state: string;
  unprompted: number;
  decided: number;
  seen_at: number;
  counted: number;
}

const toSeen = (r: ProposalSeenRow): ProposalSeen => ({ id: r.id, createdAt: r.created_at, state: r.state, unprompted: r.unprompted === 1, decided: r.decided === 1, seenAt: r.seen_at, counted: r.counted === 1 });

export const EMPTY_DIGEST_STATE: DigestState = { baseline: null, held: 0, run: 0, skip: 0 };

export class AideDigestStore {
  readonly db: SyncDb;

  constructor(db: SyncDb) {
    this.db = db;
  }

  /** Open (make) the file with mode 0600, synchronously (the constructor of `loadSqlite`). */
  static open(Ctor: SqliteCtor, path: string): AideDigestStore {
    if (!existsSync(path)) closeSync(openSync(path, "a", 0o600));
    chmodSync(path, 0o600);
    const db = openSyncDbNow(Ctor, path, AIDE_DIGEST_MIGRATIONS);
    for (const f of dbFiles(path)) if (existsSync(f)) chmodSync(f, 0o600);
    return new AideDigestStore(db);
  }

  close(): void {
    this.db.close();
  }

  state(): DigestState {
    const r = this.db.get<DigestStateRow>("SELECT * FROM digest_state WHERE id = 1");
    if (!r) return { ...EMPTY_DIGEST_STATE };
    return { baseline: r.baseline, lastCheckAt: opt(r.last_check_at), lastSentAt: opt(r.last_sent_at), held: r.held, heldBy: r.held_by === "hour" || r.held_by === "day" ? r.held_by : undefined, run: r.run, skip: r.skip };
  }

  saveState(s: DigestState): void {
    this.db.run(
      "INSERT INTO digest_state (id, baseline, last_check_at, last_sent_at, held, held_by, run, skip) VALUES (1, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET baseline = excluded.baseline, last_check_at = excluded.last_check_at, last_sent_at = excluded.last_sent_at, held = excluded.held, held_by = excluded.held_by, run = excluded.run, skip = excluded.skip",
      s.baseline,
      s.lastCheckAt ?? null,
      s.lastSentAt ?? null,
      s.held,
      s.heldBy ?? null,
      s.run,
      s.skip,
    );
  }

  // ---------- wakes ----------

  addWake(turn: number, at: number): void {
    this.db.run("INSERT OR REPLACE INTO wake (turn, at) VALUES (?, ?)", turn, at);
  }

  wakeTimes(): number[] {
    return this.db.all<{ at: number }>("SELECT at FROM wake ORDER BY at").map((r) => r.at);
  }

  pruneWakes(before: number): void {
    this.db.run("DELETE FROM wake WHERE at < ?", before);
  }

  // ---------- proposal_seen ----------

  seen(): ProposalSeen[] {
    return this.db.all<ProposalSeenRow>("SELECT * FROM proposal_seen ORDER BY id").map(toSeen);
  }

  /** Write a new row, or replace a row of the same id with another `created_at`. */
  putSeen(s: Omit<ProposalSeen, "counted">): void {
    this.db.run("INSERT OR REPLACE INTO proposal_seen (id, created_at, state, unprompted, decided, seen_at, counted) VALUES (?, ?, ?, ?, ?, ?, 0)", s.id, s.createdAt, s.state, s.unprompted ? 1 : 0, s.decided ? 1 : 0, s.seenAt);
  }

  deleteSeen(ids: readonly number[]): void {
    for (const id of ids) this.db.run("DELETE FROM proposal_seen WHERE id = ?", id);
  }

  deleteAllSeen(): void {
    this.db.run("DELETE FROM proposal_seen");
  }

  /** The rows not counted yet, in (`seen_at`, `id`) order. */
  uncounted(): ProposalSeen[] {
    return this.db.all<ProposalSeenRow>("SELECT * FROM proposal_seen WHERE counted = 0 ORDER BY seen_at, id").map(toSeen);
  }

  markCounted(ids?: readonly number[]): void {
    if (ids === undefined) this.db.run("UPDATE proposal_seen SET counted = 1");
    else for (const id of ids) this.db.run("UPDATE proposal_seen SET counted = 1 WHERE id = ?", id);
  }

  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn);
  }
}
