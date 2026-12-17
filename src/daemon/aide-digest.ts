// RL-47 (docs/specs/RL-47.md): the daemon side of digests. The digest check at the daemon's tick
// (REQ-DG-4), the send gates and the delivery (REQ-DG-5), the wake budget (REQ-DG-6), the proposal
// read and the back-off (REQ-DG-8), the `GET /local/aide` fields (REQ-DG-9) and the state in
// `<aideDir>/aide-digest.db` (REQ-DG-10). The pure rules are in src/core/aide-digest.ts.

import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { BACKOFF_RUN, backoffStep, buildDigest, snapshotOf, wakeLeft, type Digest, type SnapAttention, type Snapshot, type SnapProposal, type Wakes, type WakeUse } from "../core/index.ts";
import { AideConfig, aideConfigReason, type Attention, type MeshPaths, type Session } from "../protocol/index.ts";
import { AideDigestStore, EMPTY_DIGEST_STATE, type DigestState, type SqliteCtor } from "../store/index.ts";
import type { DigestWake } from "./aide-asks.ts";
import { DIGEST_DROPPED_BY_PERSON, type DigestGate } from "./aide-supervisor.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Send gate 1: at least this long between two digests. */
const SEND_GAP_MS = 10 * MIN;
/** A digest ask not delivered within this long expires (REQ-DG-5 "Deliver" step 4). */
const DELIVER_MS = 2 * MIN;
/** Wake rows older than this are deleted at each check (REQ-DG-10). */
const WAKE_KEEP_MS = 48 * HOUR;
/** "Seen closed in the last 24 h" (REQ-DG-2). */
const SEEN_MS = 24 * HOUR;

export const NO_KEPT = "no kept standing instruction; keep one with: mesh aide notes --confirm <id>";
export const FLEET_PAUSED = "the fleet is paused";
export const FIRST_LOOK = "first look taken; digests start at the next change";
export const SEND_GAP = "waiting: 10 minutes since the last digest";
export const PERSON_FIRST = "waiting: your question comes first";
export const NOT_DELIVERED = "the digest was not delivered within 2 minutes";
const DIGESTS_OFF = "digests are off";

/** A proposal as the proposal read takes it from RL-46's store. */
export interface ProposalFact {
  id: number;
  action: string;
  state: string;
  unprompted: boolean;
  createdAt: number;
  decidedAt?: number | undefined;
}

/** What the digests need of the supervisor (src/daemon/aide-supervisor.ts). */
export interface DigestSupervisor {
  personFirst(): boolean;
  freshen(): Promise<void>;
  digestGate(): DigestGate;
  turnedOff(): void;
  startSupervised(cause: "digest"): Promise<"started" | "waiting">;
  /** Opens the digest's turn and ask only; the first delivery try is the caller's `deliver()`. */
  openDigest(text: string, wake: DigestWake): Promise<number>;
  digestAsk(turn: number): { state: string; createdAt: number } | undefined;
  endDigest(turn: number, state: "expired" | "dropped", reason: string): void;
  deliver(): Promise<void>;
}

export interface DigestDeps {
  paths: MeshPaths;
  now(): number;
  sqlite(): SqliteCtor | undefined;
  readAideConfig(): unknown;
  /** Every session the daemon holds in memory. */
  sessions(): readonly Session[];
  isAideSession(sid: string): boolean;
  /** The ids of the kept standing instructions (`op: "instruct"`, `state: "kept"`). */
  kept(): number[];
  /** The fleet pause of the last sync reply is set (not null and not undefined). */
  fleetPaused(): boolean;
  /** One `GET /v1/attention` (the personal form) through the hub link, with the read deadline; null when it fails. */
  readAttention(): Promise<Attention[] | null>;
  /** RL-46's expiry sweep, then every proposal of its store. */
  proposals(): ProposalFact[];
  supervisor(): DigestSupervisor | undefined;
  log(line: string): void;
}

interface DigestConfig {
  every: number;
  wakes: Wakes;
}

/** A digest whose start runs, or whose turn and ask are open. `dropped`: the reason of a gate that ended it. */
interface Delivering {
  turn?: number | undefined;
  fresh: Snapshot;
  digest: Digest;
  attention: SnapAttention[] | null;
  dropped?: string | undefined;
}

const FINAL = (state: string) => state !== "open" && state !== "confirmed";
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function budgetReason(u: WakeUse, w: Wakes): string {
  return u.heldBy === "day" ? `wake budget used: ${u.usedDay} of ${w.day} today` : `wake budget used: ${u.usedHour} of ${w.hour} this hour`;
}

const skipReason = (left: number) => `skipped: ${BACKOFF_RUN} unprompted proposals expired unread in a row (${left} more to skip)`;

export class AideDigests {
  private readonly deps: DigestDeps;
  private store: AideDigestStore | undefined;
  private loaded = false;
  private st: DigestState = { ...EMPTY_DIGEST_STATE };
  private baseline: Snapshot | undefined;
  /** A digest that a check built and that waits for the send gates (memory only). */
  private pending: { digest: Digest; attention: SnapAttention[] | null } | undefined;
  /** A digest whose turn and ask are open (or whose start runs), until the paste or its end. */
  private delivering: Delivering | undefined;
  private checking = false;
  /** The error of a start from a digest refused after the latest check (memory only). */
  private refusal: string | undefined;
  /** The reason of a gate that held at the latest tick (or at the end of the latest check). */
  private gateReason: string | undefined;
  /** The reason of the latest check, until the next check or a delivery. */
  private checkReason: string | undefined;
  private lastEnabled: boolean | undefined;

  constructor(deps: DigestDeps) {
    this.deps = deps;
  }

  private get file(): string {
    return join(this.deps.paths.aideDir, "aide-digest.db");
  }

  /** The store; with `make`, the file is made when it does not exist (only at a write). */
  private db(make: boolean): AideDigestStore | undefined {
    if (this.store) return this.store;
    const Ctor = this.deps.sqlite();
    if (!Ctor) return undefined;
    if (!make && !existsSync(this.file)) return undefined;
    mkdirSync(this.deps.paths.aideDir, { recursive: true, mode: 0o700 });
    this.store = AideDigestStore.open(Ctor, this.file);
    return this.store;
  }

  /** The stored state, read once (a daemon restart reads it again). Makes no file. */
  private load(): void {
    if (this.loaded) return;
    const store = this.db(false);
    if (!this.deps.sqlite()) return;
    this.loaded = true;
    if (!store) return;
    this.st = store.state();
    this.baseline = this.parse(this.st.baseline);
  }

  private parse(text: string | null): Snapshot | undefined {
    if (text === null) return undefined;
    try {
      const v = JSON.parse(text) as Snapshot;
      return v && typeof v === "object" && typeof v.at === "number" && Array.isArray(v.sessions) && Array.isArray(v.proposals) && Array.isArray(v.kept) ? v : undefined;
    } catch {
      return undefined;
    }
  }

  private save(): void {
    const store = this.db(true);
    if (!store) return;
    this.st.baseline = this.baseline ? JSON.stringify(this.baseline) : null;
    store.saveState(this.st);
  }

  close(): void {
    this.store?.close();
    this.store = undefined;
  }

  /** REQ-DG-1: digests run only when `aide` is valid, `enabled` is true and `digest` is a number. */
  private config(): { enabled: boolean; digest?: DigestConfig } {
    const raw = this.deps.readAideConfig();
    if (raw !== undefined && aideConfigReason(raw) !== undefined) return { enabled: false };
    const c = AideConfig.parse(raw ?? {});
    if (!c.enabled) return { enabled: false };
    return { enabled: true, ...(typeof c.digest === "number" ? { digest: { every: c.digest, wakes: c.wakes } } : {}) };
  }

  private wakeUse(w: Wakes, now: number): WakeUse {
    return wakeLeft(w, this.db(false)?.wakeTimes() ?? [], now);
  }

  /** The baseline after `snap`: with a null attention list, the baseline keeps its own list (REQ-DG-4). */
  private withList(snap: Snapshot): Snapshot {
    return snap.attention === null && this.baseline ? { ...snap, attention: this.baseline.attention } : snap;
  }

  private snapshot(at: number, attention: Attention[] | null | SnapAttention[], fromPending = false): Snapshot {
    const sessions = [...this.deps.sessions()];
    const aideSids = sessions.filter((s) => this.deps.isAideSession(s.sid)).map((s) => s.sid);
    const proposals = this.proposalRead();
    if (fromPending) {
      const s = snapshotOf(at, sessions, aideSids, null, proposals, this.deps.kept());
      return { ...s, attention: attention as SnapAttention[] | null };
    }
    return snapshotOf(at, sessions, aideSids, attention as Attention[] | null, proposals, this.deps.kept());
  }

  // ---------- the tick (REQ-DG-4) ----------

  /** Called by the daemon's `tick()` after `autopilot()`. */
  tick(): void {
    this.load();
    this.gateReason = undefined;
    const c = this.config();
    if (this.lastEnabled === true && !c.enabled) this.deps.supervisor()?.turnedOff();
    this.lastEnabled = c.enabled;
    if (!this.gates(c)) return;
    const cfg = c.digest as DigestConfig;
    this.askLife();
    if (this.checking || this.delivering) return;
    const now = this.deps.now();
    if (this.st.lastCheckAt === undefined || now - this.st.lastCheckAt >= cfg.every * MIN) {
      void this.check(cfg).catch((e) => {
        this.checking = false;
        this.deps.log(`aide digest: ${errText(e)}`);
      });
      return;
    }
    if (this.baseline) this.backoffRead();
    if (this.pending) void this.send(cfg).catch((e) => this.deps.log(`aide digest: ${errText(e)}`));
  }

  /** Gates 1 to 3 of REQ-DG-4. False when one holds (its reason is set; a pending digest is dropped). */
  private gates(c: { enabled: boolean; digest?: DigestConfig }): boolean {
    if (!c.enabled || !c.digest) {
      this.stop(DIGESTS_OFF);
      return false;
    }
    if (this.deps.kept().length === 0) {
      this.gateReason = NO_KEPT;
      this.stop(NO_KEPT);
      // Gate 2 clears the baseline and the back-off, so the next kept instruction gives a first look.
      const store = this.db(false);
      const st = this.st;
      // Only when there is something to clear: no write at each tick while no instruction is kept.
      if (store && (this.baseline || st.baseline !== null || st.held > 0 || st.heldBy !== undefined || st.run > 0 || st.skip > 0 || store.seen().length > 0)) {
        this.baseline = undefined;
        this.st = { ...this.st, baseline: null, held: 0, heldBy: undefined, run: 0, skip: 0 };
        store.transaction(() => {
          this.save();
          store.deleteAllSeen();
        });
      }
      return false;
    }
    if (this.deps.fleetPaused()) {
      this.gateReason = FLEET_PAUSED;
      this.stop(FLEET_PAUSED);
      return false;
    }
    return true;
  }

  /** A gate holds: the pending digest is dropped; a delivering ask becomes `dropped` with the gate's reason. */
  private stop(reason: string): void {
    this.pending = undefined;
    const d = this.delivering;
    if (!d) return;
    // With no turn yet (the start or the open runs), `send()` reads `dropped` when its await returns.
    d.dropped = reason;
    if (d.turn !== undefined) this.deps.supervisor()?.endDigest(d.turn, "dropped", reason);
    this.delivering = undefined;
  }

  /** The life of a delivering ask: the 2-minute expiry, the end of a dropped one, a new delivery try. */
  private askLife(): void {
    const d = this.delivering;
    const sup = this.deps.supervisor();
    if (!d || d.turn === undefined || !sup) return;
    const a = sup.digestAsk(d.turn);
    if (!a || a.state !== "queued") {
      this.delivering = undefined;
      return;
    }
    if (this.deps.now() - a.createdAt >= DELIVER_MS) {
      sup.endDigest(d.turn, "expired", NOT_DELIVERED);
      this.delivering = undefined;
      return;
    }
    void sup.deliver().catch(() => undefined);
  }

  /** REQ-DG-4 steps 4 to 8, then (with a pending digest) the send gates, at once. */
  private async check(cfg: DigestConfig): Promise<void> {
    this.checking = true;
    try {
      const tc = this.deps.now();
      // 4. The held check.
      const use = this.wakeUse(cfg.wakes, tc);
      if (!use.left) {
        this.st.held += 1;
        this.st.heldBy = use.heldBy;
        this.st.lastCheckAt = tc;
        this.checkReason = budgetReason(use, cfg.wakes);
        this.save();
        return;
      }
      // 5. The attention read.
      const attention = await this.deps.readAttention().catch(() => null);
      // The continuation: gates 1 to 3 again.
      this.gateReason = undefined;
      const c = this.config();
      if (!this.gates(c)) return;
      // 6. The snapshot, or the first look.
      const snap = this.snapshot(tc, attention);
      const store = this.db(true);
      store?.pruneWakes(this.deps.now() - WAKE_KEEP_MS);
      if (!this.baseline) {
        this.baseline = snap;
        store?.markCounted();
        this.checkReason = FIRST_LOOK;
      } else {
        // 7. The digest.
        const d = buildDigest(this.baseline, snap, { held: this.st.held, heldBy: this.st.heldBy });
        if (d === null) {
          this.baseline = this.withList(snap);
          this.checkReason = undefined;
        } else if (this.st.skip > 0) {
          this.st.skip -= 1;
          this.checkReason = skipReason(this.st.skip);
        } else {
          this.pending = { digest: d, attention: snap.attention };
          this.checkReason = undefined;
        }
      }
      // 8.
      this.st.lastCheckAt = tc;
      this.refusal = undefined;
      this.save();
    } finally {
      this.checking = false;
    }
    if (this.pending) await this.send(cfg);
  }

  // ---------- the back-off (REQ-DG-8) ----------

  /**
   * "The proposal read": the sweep and the read of RL-46's proposals, a `proposal_seen` row for each
   * new final state, the rows of deleted proposals go; returns the snapshot's proposals.
   */
  private proposalRead(): SnapProposal[] {
    const now = this.deps.now();
    const all = this.deps.proposals();
    const store = this.db(true);
    if (!store) return all.filter((p) => !FINAL(p.state)).map((p) => ({ id: p.id, action: p.action, state: p.state, unprompted: p.unprompted }));
    return store.transaction(() => {
      const rows = new Map(store.seen().map((r) => [r.id, r]));
      for (const p of all) {
        if (!FINAL(p.state)) continue;
        const r = rows.get(p.id);
        if (r && r.createdAt === p.createdAt) continue;
        const row = { id: p.id, createdAt: p.createdAt, state: p.state, unprompted: p.unprompted, decided: p.decidedAt !== undefined, seenAt: now };
        store.putSeen(row);
        rows.set(p.id, { ...row, counted: false });
      }
      const live = new Map(all.map((p) => [p.id, p]));
      store.deleteSeen([...rows.values()].filter((r) => r.counted && live.get(r.id)?.createdAt !== r.createdAt).map((r) => r.id));
      const out: SnapProposal[] = [];
      for (const p of all) {
        if (!FINAL(p.state)) {
          out.push({ id: p.id, action: p.action, state: p.state, unprompted: p.unprompted });
          continue;
        }
        const r = rows.get(p.id);
        if (r && r.createdAt === p.createdAt && now - r.seenAt <= SEEN_MS) out.push({ id: p.id, action: p.action, state: p.state, unprompted: p.unprompted, closedAt: r.seenAt });
      }
      return out;
    });
  }

  /** "The back-off read": the rows not counted yet, in (`seen_at`, `id`) order, through `backoffStep`. */
  private backoffRead(): void {
    this.proposalRead();
    const store = this.db(true);
    if (!store) return;
    const before = this.st.skip;
    store.transaction(() => {
      const rows = store.uncounted();
      // No write at each tick when there is nothing new to count.
      if (rows.length === 0) return;
      const next = backoffStep({ run: this.st.run, skip: this.st.skip }, rows.map((r) => ({ id: r.id, state: r.state, unprompted: r.unprompted, decided: r.decided, closedAt: r.seenAt })));
      this.st.run = next.run;
      this.st.skip = next.skip;
      // A digest pending when the back-off arms is dropped and counts as the first skip.
      if (next.skip > before && this.pending) {
        this.pending = undefined;
        this.st.skip -= 1;
        this.checkReason = skipReason(this.st.skip);
      }
      store.markCounted(rows.map((r) => r.id));
      this.save();
    });
  }

  // ---------- the send gates and the delivery (REQ-DG-5) ----------

  private async send(cfg: DigestConfig): Promise<void> {
    if (!this.pending || this.checking || this.delivering) return;
    const sup = this.deps.supervisor();
    if (!sup) return;
    const now = this.deps.now();
    // 1.
    if (this.st.lastSentAt !== undefined && now - this.st.lastSentAt < SEND_GAP_MS) {
      this.gateReason = SEND_GAP;
      return;
    }
    // 2.
    const use = this.wakeUse(cfg.wakes, now);
    if (!use.left) {
      this.gateReason = budgetReason(use, cfg.wakes);
      return;
    }
    // 3.
    if (sup.personFirst()) {
      this.gateReason = PERSON_FIRST;
      return;
    }
    // 4.
    await sup.freshen();
    if (!this.pending || this.checking || this.delivering) return;
    const g = sup.digestGate();
    if (g.kind === "wait") {
      this.gateReason = g.reason;
      return;
    }
    if (g.kind === "start" && this.refusal !== undefined) {
      this.gateReason = `the aide did not start: ${this.refusal}`;
      return;
    }
    // Deliver (or Start): a fresh snapshot with the pending digest's attention list.
    const p = this.pending;
    const fresh = this.snapshot(this.deps.now(), p.attention, true);
    const d2 = this.baseline ? buildDigest(this.baseline, fresh, { held: this.st.held, heldBy: this.st.heldBy }) : null;
    if (d2 === null) {
      this.pending = undefined;
      this.baseline = this.withList(fresh);
      this.save();
      return;
    }
    this.pending = undefined;
    const d: Delivering = { fresh, digest: d2, attention: p.attention };
    this.delivering = d;
    if (g.kind === "start") {
      let r: "started" | "waiting";
      try {
        r = await sup.startSupervised("digest");
      } catch (e) {
        // A refused start: back to pending; no turn, no ask, no wake; the baseline does not move.
        if (!this.live(d)) return;
        this.delivering = undefined;
        this.pending = p;
        this.refusal = errText(e);
        this.gateReason = `the aide did not start: ${this.refusal}`;
        return;
      }
      if (!this.live(d)) return;
      if (r !== "started") {
        this.delivering = undefined;
        this.pending = p;
        return;
      }
      // Gates 1 to 3 and send gate 3 again: the start took time, and the person comes first.
      if (!this.gates(this.config())) return;
      if (sup.personFirst()) {
        this.delivering = undefined;
        this.pending = p;
        this.gateReason = PERSON_FIRST;
        return;
      }
    }
    const wake: DigestWake = { usedHour: use.usedHour, hour: cfg.wakes.hour, usedDay: use.usedDay, day: cfg.wakes.day };
    let turn: number;
    try {
      turn = await sup.openDigest(d2.text, wake);
    } catch (e) {
      // The turn or the ask did not open (a store error): back to pending, as a refused start.
      if (!this.live(d)) return;
      this.delivering = undefined;
      this.pending = p;
      this.gateReason = `the digest turn did not open: ${errText(e)}`;
      return;
    }
    if (!this.live(d)) {
      // A gate held while the turn and the ask were opened: the ask ends `dropped` with its reason.
      sup.endDigest(turn, "dropped", d.dropped ?? DIGESTS_OFF);
      return;
    }
    if (sup.personFirst()) {
      // A person's ask was queued while the turn opened (it joined a start): the person comes first;
      // the digest goes back to pending and waits for send gate 3.
      sup.endDigest(turn, "dropped", DIGEST_DROPPED_BY_PERSON);
      this.delivering = undefined;
      this.pending = p;
      this.gateReason = PERSON_FIRST;
      return;
    }
    d.turn = turn;
    await sup.deliver();
  }

  /** The delivering digest `d` was not ended by a gate (or by another end) while `send()` waited. */
  private live(d: Delivering): boolean {
    return this.delivering === d && d.dropped === undefined;
  }

  /** REQ-DG-5 "Deliver" step 3: the digest's turn runs (the paste). */
  onRunning(turn: number, at: number): void {
    const d = this.delivering;
    if (!d || (d.turn !== undefined && d.turn !== turn)) return;
    this.delivering = undefined;
    this.baseline = this.withList(d.fresh);
    this.st.lastSentAt = at;
    this.st.held = 0;
    this.st.heldBy = undefined;
    this.checkReason = undefined;
    this.gateReason = undefined;
    const store = this.db(true);
    if (!store) return;
    store.transaction(() => {
      store.addWake(turn, at);
      this.save();
    });
  }

  // ---------- GET /local/aide (REQ-DG-9) ----------

  /** The real `wakes` counts, and the `digest` field when digests are on. Makes no file. */
  decorate(out: Record<string, unknown>): void {
    this.load();
    const raw = this.deps.readAideConfig();
    const valid = raw === undefined || aideConfigReason(raw) === undefined;
    const c = AideConfig.parse(valid ? (raw ?? {}) : {});
    const now = this.deps.now();
    const use = this.wakeUse(c.wakes, now);
    out.wakes = { hour: c.wakes.hour, day: c.wakes.day, usedHour: use.usedHour, usedDay: use.usedDay };
    if (!valid || !c.enabled || typeof c.digest !== "number") {
      delete out.digest;
      return;
    }
    const every = c.digest;
    const reason = this.gateReason ?? (this.st.skip > 0 ? skipReason(this.st.skip) : this.checkReason);
    out.digest = {
      every,
      ...(reason !== undefined ? { reason } : {}),
      ...(this.st.lastSentAt !== undefined ? { lastAt: this.st.lastSentAt } : {}),
      ...(this.st.lastCheckAt !== undefined ? { nextAt: this.st.lastCheckAt + every * MIN } : {}),
      skip: this.st.skip,
      pending: this.pending !== undefined || this.delivering !== undefined,
    };
  }
}
