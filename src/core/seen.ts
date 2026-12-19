// RL-59 T2: the seen file (docs/analysis/2026-12-19-tui-redesign-v2.md S6). A session is unread when
// its turn ended (`lastStopAt`) after the time you last saw it. You saw it when you jumped to it from
// mesh (⏎ in the TUI, `mesh jump`, `mesh jump --next`), when a prompt was typed after the stop, or
// when you marked it read (`z` / `Z`). The times live in <stateDir>/tui-seen.json, sid -> ms.
//
// Shared by the TUI (a SeenStore: in memory, written debounced and merged with what another process
// wrote) and `mesh jump --next` (read, mark, write at once). No daemon state. Nothing here reads the
// clock, the env or the disk at import.

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Session } from "../protocol/index.ts";

export type SeenMap = Record<string, number>;

export const SEEN_FILE = "tui-seen.json";
/** The TUI writes at most this often (a burst of marks is one write). */
export const SEEN_WRITE_MS = 2_000;

export function seenPath(stateDir: string): string {
  return join(stateDir, SEEN_FILE);
}

/**
 * RL-59 F1 N6: `"$based": 0` in the file says the TUI has not set its baseline yet (every stop it finds
 * counts as seen): `mesh jump` writes it when it makes the file. A file without the key is based (the
 * TUI's own writes, and files of before the key). Not a sid (sids hold no `$`); readers leave it out.
 */
export const SEEN_BASED_KEY = "$based";

/** The file: the seen map, and whether the TUI's baseline was applied. Undefined when there is no file. */
export function readSeenFile(stateDir: string): { map: SeenMap; based: boolean } | undefined {
  let text: string;
  try {
    text = readFileSync(seenPath(stateDir), "utf8");
  } catch {
    return undefined;
  }
  try {
    const j = JSON.parse(text) as unknown;
    if (!j || typeof j !== "object" || Array.isArray(j)) return { map: {}, based: true };
    const out: SeenMap = {};
    let based = true;
    for (const [k, v] of Object.entries(j as Record<string, unknown>)) {
      if (k === SEEN_BASED_KEY) based = v !== 0 && v !== false;
      else if (!k.startsWith("$") && typeof v === "number" && Number.isFinite(v)) out[k] = v;
    }
    return { map: out, based };
  } catch {
    return { map: {}, based: true };
  }
}

/** The seen map of the file; undefined when there is no file (or it cannot be read as a map). */
export function readSeen(stateDir: string): SeenMap | undefined {
  return readSeenFile(stateDir)?.map;
}

/** Write the map atomically (a temp file renamed over the old one); `based` false: the TUI's baseline is not in it yet. */
export function writeSeen(stateDir: string, map: SeenMap, pid = 0, based = true): void {
  mkdirSync(stateDir, { recursive: true });
  const file = seenPath(stateDir);
  const tmp = `${file}.${pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(based ? map : { [SEEN_BASED_KEY]: 0, ...map })}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

/**
 * A stamp of the file (inode and mtime), or undefined when it does not exist. Every write renames a new
 * file in, so the inode changes even when two writes fall in the same mtime tick.
 */
export function seenStamp(stateDir: string): string | undefined {
  try {
    const st = statSync(seenPath(stateDir));
    return `${st.ino}:${st.mtimeMs}`;
  } catch {
    return undefined;
  }
}

/** Both maps, the later time of each sid. */
export function mergeSeen(a: Readonly<SeenMap>, b: Readonly<SeenMap>): SeenMap {
  const out: SeenMap = { ...a };
  for (const [k, v] of Object.entries(b)) if (out[k] === undefined || v > (out[k] as number)) out[k] = v;
  return out;
}

/** The map without the sids of sessions that ended or left the list. */
export function pruneSeen(map: Readonly<SeenMap>, sessions: readonly Session[]): SeenMap {
  const live = new Set(sessions.filter((s) => s.state !== "ended").map((s) => s.sid));
  const out: SeenMap = {};
  for (const [k, v] of Object.entries(map)) if (live.has(k)) out[k] = v;
  return out;
}

/**
 * The sids whose stop counts as seen because a person typed a prompt after it: more human prompts than
 * when last looked (`prompts`, sid -> humanPrompts, is updated). The time recorded is the turn's start
 * (`lastTurnStartAt`) when it is after the stop, else `now`. Returns sid -> that time.
 */
export function promptedSince(sessions: readonly Session[], seen: Readonly<SeenMap>, prompts: Map<string, number>, now: number): SeenMap {
  const out: SeenMap = {};
  for (const s of sessions) {
    const before = prompts.get(s.sid);
    prompts.set(s.sid, s.humanPrompts);
    if (s.state === "ended" || s.lastStopAt === undefined) continue;
    const t = seen[s.sid];
    if (t !== undefined && t >= s.lastStopAt) continue;
    // A person typed (humanPrompts grew while watched); a turn mesh started (a say, a nudge) does not count.
    if (before === undefined || s.humanPrompts <= before) continue;
    const at = s.lastTurnStartAt !== undefined && s.lastTurnStartAt > s.lastStopAt ? Math.min(now, s.lastTurnStartAt) : now;
    out[s.sid] = Math.max(s.lastStopAt, at);
  }
  return out;
}

/** The sids of the live sessions with a stop not seen yet (`isUnread` of core/waiting.ts, as a set). */
export function unreadSids(sessions: readonly Session[], seen: Readonly<SeenMap>): Set<string> {
  const out = new Set<string>();
  for (const s of sessions) {
    if (s.state !== "idle" || s.suspended === true || s.lastStopAt === undefined) continue;
    const t = seen[s.sid];
    if (t === undefined || s.lastStopAt > t) out.add(s.sid);
  }
  return out;
}

/** `mesh jump` / `mesh jump --next`: record `sid` as seen at `at` in the file (read, merge, write). */
export function markSeenFile(stateDir: string, sids: readonly string[], at: number, pid = 0): void {
  const f = readSeenFile(stateDir);
  const map = f?.map ?? {};
  for (const sid of sids) if ((map[sid] ?? 0) < at) map[sid] = at;
  writeSeen(stateDir, map, pid, f?.based ?? false);
}

export interface SeenStoreOptions {
  /** Where the file lives; undefined: in memory only. */
  stateDir?: string | undefined;
  /** Debounce of the writes (default SEEN_WRITE_MS). */
  writeMs?: number;
  /** For the temp file name. */
  pid?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

/**
 * The TUI's seen map. `baseline` (first data): with no file yet, every current stop counts as seen,
 * so a first start shows no ✓ for old turns. Marks are written debounced; a write merges what another
 * process (`mesh jump --next`) wrote, and `sync` picks such a write up when the file changed.
 */
export class SeenStore {
  map: SeenMap = {};
  private readonly o: SeenStoreOptions;
  private loaded = false;
  private based = false;
  /** RL-59 F1 N6: the map holds the TUI's baseline (read from the file's flag, or applied here). */
  private baselined = false;
  private stamp: string | undefined;
  private timer: unknown;
  private dirty = false;
  private prompts = new Map<string, number>();
  /** Sids pruned since the last write: a write does not bring them back from the file. */
  private pruned = new Set<string>();
  /** Writes done (tests). */
  writes = 0;

  constructor(o: SeenStoreOptions = {}) {
    this.o = o;
  }

  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.o.stateDir) return;
    const f = readSeenFile(this.o.stateDir);
    this.baselined = f?.based ?? false;
    this.map = f?.map ?? {};
    this.stamp = seenStamp(this.o.stateDir);
  }

  /**
   * Every new snapshot or session change: load at first, then the prompt rule; the first call with no
   * baseline yet (no file, or a file only `mesh jump` wrote, RL-59 F1 N6) marks every current stop
   * seen, and the file records it. Returns true when the map changed.
   */
  update(sessions: readonly Session[], now: number): boolean {
    this.load();
    const first = !this.based;
    this.based = true;
    let changed = false;
    if (first && !this.baselined) {
      for (const s of sessions) if (s.lastStopAt !== undefined && s.state !== "ended") this.map[s.sid] = Math.max(this.map[s.sid] ?? 0, s.lastStopAt);
      this.baselined = true;
      changed = true;
    }
    const prompted = promptedSince(sessions, this.map, this.prompts, now);
    for (const [sid, t] of Object.entries(prompted)) {
      this.map[sid] = Math.max(this.map[sid] ?? 0, t);
      changed = true;
    }
    if (changed) this.later();
    return changed;
  }

  /** Mark these sessions seen at `at`; true when one was not. */
  mark(sids: Iterable<string>, at: number): boolean {
    this.load();
    let changed = false;
    for (const sid of sids) {
      if ((this.map[sid] ?? 0) >= at) continue;
      this.map[sid] = at;
      this.pruned.delete(sid);
      changed = true;
    }
    if (changed) this.later();
    return changed;
  }

  /** Drop ended or gone sessions (only with a full list); written with the next write. */
  prune(sessions: readonly Session[]): void {
    this.load();
    const next = pruneSeen(this.map, sessions);
    if (Object.keys(next).length !== Object.keys(this.map).length) {
      for (const k of Object.keys(this.map)) if (!(k in next)) this.pruned.add(k);
      this.map = next;
      this.later();
    }
  }

  /** Pick up a write of another process (the file changed); true when the map changed. */
  sync(): boolean {
    this.load();
    if (!this.o.stateDir) return false;
    const m = seenStamp(this.o.stateDir);
    if (m === undefined || m === this.stamp) return false;
    this.stamp = m;
    const disk = readSeen(this.o.stateDir) ?? {};
    const merged = mergeSeen(this.map, disk);
    const changed = Object.entries(merged).some(([k, v]) => this.map[k] !== v);
    this.map = merged;
    return changed;
  }

  private later(): void {
    this.dirty = true;
    if (!this.o.stateDir || this.timer !== undefined) return;
    const set = this.o.setTimer ?? ((fn, ms) => {
      const t = setTimeout(fn, ms);
      t.unref?.();
      return t;
    });
    this.timer = set(() => {
      this.timer = undefined;
      this.flush();
    }, this.o.writeMs ?? SEEN_WRITE_MS);
  }

  /** Write now when something changed (merged with the file, so a jump --next mark is kept). */
  flush(): void {
    if (this.timer !== undefined) {
      (this.o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.timer);
      this.timer = undefined;
    }
    const dir = this.o.stateDir;
    if (!this.dirty || !dir) return;
    this.dirty = false;
    try {
      const file = readSeenFile(dir);
      const disk = file?.map ?? {};
      // Pruned sids stay pruned; marks another process wrote are kept.
      for (const k of this.pruned) delete disk[k];
      this.pruned.clear();
      this.map = mergeSeen(this.map, disk);
      writeSeen(dir, this.map, this.o.pid ?? 0, this.baselined || (file?.based ?? false));
      this.writes++;
      this.stamp = seenStamp(dir);
    } catch {
      // A state folder that cannot be written: the marks stay in memory.
    }
  }
}
