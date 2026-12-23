// RL-67: the dispatches, in their own file `<stateDir>/dispatch.db` (0600), so an older mesh still opens the
// daemon's other files (docs/specs/RL-67.md, Rollout).

import { chmodSync, closeSync, existsSync, openSync } from "node:fs";
import type { DispatchState } from "../protocol/index.ts";
import { openSyncDb, type SyncDb } from "./db.ts";

export const DISPATCH_MIGRATIONS: readonly string[] = [
  `CREATE TABLE dispatch (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     at INTEGER NOT NULL,
     text TEXT NOT NULL,
     path TEXT,
     tmux_socket TEXT
   );
   CREATE TABLE target (
     dispatch INTEGER NOT NULL,
     n INTEGER NOT NULL,
     name TEXT NOT NULL,
     dir TEXT,
     sid TEXT,
     pane TEXT,
     pane_socket TEXT,
     state TEXT NOT NULL,
     reason TEXT,
     message INTEGER,
     sent_at INTEGER,
     prompt_id TEXT,
     working_at INTEGER,
     at INTEGER NOT NULL,
     PRIMARY KEY (dispatch, n)
   );
   CREATE INDEX target_state ON target (state);`,
];

export interface DispatchRow {
  id: number;
  at: number;
  text: string;
  path?: string | undefined;
  tmuxSocket?: string | undefined;
}

export interface TargetRow {
  dispatch: number;
  n: number;
  name: string;
  /** The folder of a new session; absent for a live session. */
  dir?: string | undefined;
  sid?: string | undefined;
  pane?: string | undefined;
  paneSocket?: string | undefined;
  /** `queued` with a `dir`, no `pane` and no `sid`: not started yet. */
  state: DispatchState;
  reason?: string | undefined;
  /** The message in the daemon's queue. */
  message?: number | undefined;
  /** When the text was pasted. */
  sentAt?: number | undefined;
  promptId?: string | undefined;
  workingAt?: number | undefined;
  /** The last change. */
  at: number;
}

interface RawDispatch {
  id: number;
  at: number;
  text: string;
  path: string | null;
  tmux_socket: string | null;
}
interface RawTarget {
  dispatch: number;
  n: number;
  name: string;
  dir: string | null;
  sid: string | null;
  pane: string | null;
  pane_socket: string | null;
  state: string;
  reason: string | null;
  message: number | null;
  sent_at: number | null;
  prompt_id: string | null;
  working_at: number | null;
  at: number;
}

const opt = <T>(v: T | null): T | undefined => v ?? undefined;
const toDispatch = (r: RawDispatch): DispatchRow => ({ id: r.id, at: r.at, text: r.text, path: opt(r.path), tmuxSocket: opt(r.tmux_socket) });
const toTarget = (r: RawTarget): TargetRow => ({
  dispatch: r.dispatch,
  n: r.n,
  name: r.name,
  dir: opt(r.dir),
  sid: opt(r.sid),
  pane: opt(r.pane),
  paneSocket: opt(r.pane_socket),
  state: r.state as DispatchState,
  reason: opt(r.reason),
  message: opt(r.message),
  sentAt: opt(r.sent_at),
  promptId: opt(r.prompt_id),
  workingAt: opt(r.working_at),
  at: r.at,
});

export class DispatchStore {
  readonly db: SyncDb;

  constructor(db: SyncDb) {
    this.db = db;
  }

  /** Open (make) the file with mode 0600; `:memory:` for tests. */
  static async open(path: string): Promise<DispatchStore> {
    const real = path !== ":memory:";
    if (real) {
      if (!existsSync(path)) closeSync(openSync(path, "a", 0o600));
      chmodSync(path, 0o600);
    }
    const db = await openSyncDb(path, DISPATCH_MIGRATIONS);
    if (real) for (const f of [path, `${path}-wal`, `${path}-shm`]) if (existsSync(f)) chmodSync(f, 0o600);
    return new DispatchStore(db);
  }

  close(): void {
    this.db.close();
  }

  /** REQ-DP-7: the dispatch and one row per target, in one transaction. */
  add(d: Omit<DispatchRow, "id">, targets: readonly { name: string; dir?: string | undefined; sid?: string | undefined }[]): { dispatch: DispatchRow; targets: TargetRow[] } {
    return this.db.transaction(() => {
      const { lastId } = this.db.run("INSERT INTO dispatch (at, text, path, tmux_socket) VALUES (?, ?, ?, ?)", d.at, d.text, d.path ?? null, d.tmuxSocket ?? null);
      targets.forEach((t, n) => {
        this.db.run("INSERT INTO target (dispatch, n, name, dir, sid, state, at) VALUES (?, ?, ?, ?, ?, 'queued', ?)", lastId, n, t.name, t.dir ?? null, t.sid ?? null, d.at);
      });
      return { dispatch: { ...d, id: lastId }, targets: this.targets(lastId) };
    });
  }

  /** The dispatches made at or after `since`, oldest first. */
  since(since: number): DispatchRow[] {
    return this.db.all<RawDispatch>("SELECT * FROM dispatch WHERE at >= ? ORDER BY id", since).map(toDispatch);
  }

  targets(dispatch: number): TargetRow[] {
    return this.db.all<RawTarget>("SELECT * FROM target WHERE dispatch = ? ORDER BY n", dispatch).map(toTarget);
  }

  save(t: TargetRow): void {
    this.db.run(
      "UPDATE target SET sid = ?, pane = ?, pane_socket = ?, state = ?, reason = ?, message = ?, sent_at = ?, prompt_id = ?, working_at = ?, at = ? WHERE dispatch = ? AND n = ?",
      t.sid ?? null,
      t.pane ?? null,
      t.paneSocket ?? null,
      t.state,
      t.reason ?? null,
      t.message ?? null,
      t.sentAt ?? null,
      t.promptId ?? null,
      t.workingAt ?? null,
      t.at,
      t.dispatch,
      t.n,
    );
  }

  /** Delete the dispatches older than `before`, with their text. */
  prune(before: number): void {
    this.db.transaction(() => {
      this.db.run("DELETE FROM target WHERE dispatch IN (SELECT id FROM dispatch WHERE at < ?)", before);
      this.db.run("DELETE FROM dispatch WHERE at < ?", before);
    });
  }
}
