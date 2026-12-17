// RL-47 (docs/specs/RL-47.md): the pure digest module. The snapshot copy (REQ-DG-2), the digest
// (REQ-DG-3, C-7), the wake budget (REQ-DG-6) and the back-off step (REQ-DG-8). The daemon gathers
// the inputs and stores the results.

import type { Attention, Needs, Session, SessionState } from "../protocol/index.ts";
import { age } from "./fleet.ts";
import { sessionLabel } from "./session-state.ts";

// ---------- REQ-DG-2 the snapshot ----------

export interface SnapSession {
  sid: string;
  name: string;
  state: SessionState;
  needs?: Needs;
  step?: string;
  escalated: boolean;
  suspended: boolean;
  ctxTokens?: number;
  stateSince?: number;
}

export interface SnapAttention {
  key: string;
  kind: string;
  step?: string;
  goal?: string;
  sid?: string;
  question?: number;
  at: number;
}

export interface SnapProposal {
  id: number;
  action: string;
  state: string;
  unprompted: boolean;
  closedAt?: number;
}

export interface Snapshot {
  at: number;
  /** Every local session the daemon holds in memory, ended ones included. */
  sessions: SnapSession[];
  /** null: not read at this check (no hub link, offline, an error). */
  attention: SnapAttention[] | null;
  /** Proposals open now, or seen closed in the last 24 h (REQ-DG-8). */
  proposals: SnapProposal[];
  /** Ids of the kept standing instructions, ascending. */
  kept: number[];
}

function snapSession(s: Session): SnapSession {
  const out: SnapSession = { sid: s.sid, name: sessionLabel(s), state: s.state, escalated: s.escalated === true, suspended: s.suspended === true };
  if (s.needs !== undefined) out.needs = s.needs;
  if (s.step !== undefined) out.step = s.step;
  if (s.ctxTokens !== undefined) out.ctxTokens = s.ctxTokens;
  if (s.stateSince !== undefined) out.stateSince = s.stateSince;
  return out;
}

function snapAttention(a: Attention): SnapAttention {
  const id = a.question ?? a.step ?? a.goal ?? a.sid;
  const out: SnapAttention = { key: id === undefined ? `${a.kind}:@${a.at}` : `${a.kind}:${id}`, kind: a.kind, at: a.at };
  if (a.step !== undefined) out.step = a.step;
  if (a.goal !== undefined) out.goal = a.goal;
  if (a.sid !== undefined) out.sid = a.sid;
  if (a.question !== undefined) out.question = a.question;
  return out;
}

/**
 * REQ-DG-2: copy only the fields of the snapshot types. Aide sessions and launching placeholders are
 * left out; an attention item of any session of this daemon is left out. No free text is copied.
 */
export function snapshotOf(at: number, sessions: Session[], aideSids: string[], attention: Attention[] | null, proposals: SnapProposal[], kept: number[]): Snapshot {
  const aide = new Set(aideSids);
  const all = new Set(sessions.map((s) => s.sid));
  return {
    at,
    sessions: sessions.filter((s) => !aide.has(s.sid) && s.launching !== true).map(snapSession),
    attention: attention === null ? null : attention.filter((a) => a.sid === undefined || (!all.has(a.sid) && !aide.has(a.sid))).map(snapAttention),
    proposals: proposals.map((p) => ({ ...p })),
    kept: [...kept].sort((a, b) => a - b),
  };
}

// ---------- REQ-DG-3 buildDigest ----------

export const DIGEST_KINDS = ["needs_you", "stalled", "escalated", "suspended", "ended-with-step", "context", "duplicate", "attention-new", "attention-gone", "proposal-expired", "proposal-failed", "budget", "notes"] as const;
export type DigestKind = (typeof DIGEST_KINDS)[number];

export interface DigestItem {
  kind: DigestKind;
  session?: string;
  step?: string;
  id?: string;
  sub?: string;
  forMs?: number;
  n?: number;
}

export interface DigestOpts {
  held: number;
  heldBy?: "hour" | "day" | undefined;
}

export interface Digest {
  items: DigestItem[];
  text: string;
}

/** The most code points of a digest text. */
export const DIGEST_MAX = 2000;
/** A `context` item from this many tokens. */
export const DIGEST_CONTEXT_TOKENS = 160_000;

const SAFE = /^[A-Za-z0-9._:/-]$/;

/** REQ-DG-3: each code point not in `[A-Za-z0-9._:/-]` becomes `_`; cut to `max` code points; never empty. */
export function digestValue(s: string, max: number): string {
  const out = [...s].slice(0, max).map((c) => (SAFE.test(c) ? c : "_"));
  return out.length === 0 ? "_" : out.join("");
}

const sessionField = (s: string) => digestValue(s, 40);
const field = (s: string) => digestValue(s, 64);

type ItemFields = { [K in keyof Omit<DigestItem, "kind">]?: DigestItem[K] | undefined };

function item(kind: DigestKind, f: ItemFields): DigestItem {
  const out: DigestItem = { kind };
  if (f.session !== undefined) out.session = sessionField(f.session);
  if (f.step !== undefined) out.step = field(f.step);
  if (f.id !== undefined) out.id = field(f.id);
  if (f.sub !== undefined) out.sub = field(f.sub);
  if (f.forMs !== undefined) out.forMs = f.forMs;
  if (f.n !== undefined) out.n = f.n;
  return out;
}

const live = (s: SnapSession | undefined) => s !== undefined && s.state !== "ended";

function sessionItems(prev: Snapshot, now: Snapshot): DigestItem[] {
  const before = new Map(prev.sessions.map((s) => [s.sid, s]));
  const out: DigestItem[] = [];
  const forMs = (s: SnapSession) => (s.stateSince === undefined ? undefined : now.at - s.stateSince);
  for (const s of now.sessions) {
    const p = before.get(s.sid);
    if (s.state === "needs_you" && p?.state !== "needs_you") out.push(item("needs_you", { session: s.name, step: s.step, sub: s.needs, forMs: forMs(s) }));
    if (s.state === "stalled" && p?.state !== "stalled") out.push(item("stalled", { session: s.name, step: s.step, forMs: forMs(s) }));
    if (s.escalated && p?.escalated !== true) out.push(item("escalated", { session: s.name, step: s.step }));
    if (s.suspended && p?.suspended !== true) out.push(item("suspended", { session: s.name, step: s.step }));
    if (s.state === "ended" && s.step !== undefined && live(p)) out.push(item("ended-with-step", { session: s.name, step: s.step }));
    const big = (x: SnapSession | undefined) => x?.ctxTokens !== undefined && x.ctxTokens >= DIGEST_CONTEXT_TOKENS;
    if (live(s) && big(s) && !big(p)) out.push(item("context", { session: s.name, step: s.step, n: Math.floor((s.ctxTokens ?? 0) / 1000) }));
  }
  const holders = (snap: Snapshot) => {
    const m = new Map<string, number>();
    for (const s of snap.sessions) if (live(s) && s.step !== undefined) m.set(s.step, (m.get(s.step) ?? 0) + 1);
    return m;
  };
  const was = holders(prev);
  for (const [step, n] of holders(now)) if (n >= 2 && (was.get(step) ?? 0) < 2) out.push(item("duplicate", { step, n }));
  return out;
}

function attentionItems(prev: Snapshot, now: Snapshot): DigestItem[] {
  if (prev.attention === null || now.attention === null) return [];
  const out: DigestItem[] = [];
  const idOf = (a: SnapAttention) => (a.question !== undefined ? String(a.question) : a.goal);
  const before = new Set(prev.attention.map((a) => a.key));
  const after = new Set(now.attention.map((a) => a.key));
  for (const a of now.attention) if (!before.has(a.key)) out.push(item("attention-new", { sub: a.kind, step: a.step, id: idOf(a), forMs: now.at - a.at }));
  for (const a of prev.attention) if (!after.has(a.key)) out.push(item("attention-gone", { sub: a.kind, step: a.step, id: idOf(a) }));
  return out;
}

function proposalItems(prev: Snapshot, now: Snapshot): DigestItem[] {
  const before = new Map(prev.proposals.map((p) => [p.id, p.state]));
  const out: DigestItem[] = [];
  for (const state of ["expired", "failed"] as const) {
    for (const p of now.proposals) if (p.state === state && before.get(p.id) !== state) out.push(item(`proposal-${state}`, { id: `p${p.id}`, sub: p.action }));
  }
  return out;
}

const cmp = (a: string | undefined, b: string | undefined) => ((a ?? "") < (b ?? "") ? -1 : (a ?? "") > (b ?? "") ? 1 : 0);

function itemOrder(a: DigestItem, b: DigestItem): number {
  return DIGEST_KINDS.indexOf(a.kind) - DIGEST_KINDS.indexOf(b.kind) || cmp(a.session, b.session) || cmp(a.step, b.step) || cmp(a.id, b.id);
}

/** REQ-DG-3: the line of one item; the fields are always in this order. */
export function digestLine(i: DigestItem): string {
  let l = `- ${i.kind}`;
  if (i.session !== undefined) l += ` session=${i.session}`;
  if (i.step !== undefined) l += ` step=${i.step}`;
  if (i.id !== undefined) l += ` id=${i.id}`;
  if (i.sub !== undefined) l += ` sub=${i.sub}`;
  if (i.forMs !== undefined) l += ` for=${age(i.forMs)}`;
  if (i.n !== undefined) l += ` n=${i.n}`;
  return l;
}

const len = (s: string) => [...s].length;

function digestText(lines: string[]): string {
  const all = lines.join("\n");
  if (len(all) <= DIGEST_MAX) return all;
  const reserve = len(`\n- more n=${lines.length}`);
  const kept: string[] = [];
  let size = 0;
  for (const l of lines) {
    const next = size + (kept.length > 0 ? 1 : 0) + len(l);
    if (next + reserve > DIGEST_MAX) break;
    kept.push(l);
    size = next;
  }
  kept.push(`- more n=${lines.length - kept.length}`);
  return kept.join("\n");
}

/** C-7, REQ-DG-3: what changed from `prev` to `now`, as fields only; null when nothing but `budget` or `notes` changed. */
export function buildDigest(prev: Snapshot, now: Snapshot, opts: DigestOpts): Digest | null {
  const items = [...sessionItems(prev, now), ...attentionItems(prev, now), ...proposalItems(prev, now)];
  if (items.length === 0) return null;
  if (opts.held > 0) items.push(item("budget", { n: opts.held, sub: opts.heldBy }));
  if (now.kept.length !== prev.kept.length || now.kept.some((k, i) => prev.kept[i] !== k)) items.push(item("notes", { n: now.kept.length }));
  items.sort(itemOrder);
  return { items, text: digestText(items.map(digestLine)) };
}

// ---------- REQ-DG-6 the wake budget ----------

export interface Wakes {
  hour: number;
  day: number;
}

export interface WakeUse {
  left: boolean;
  usedHour: number;
  usedDay: number;
  heldBy?: "hour" | "day";
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** REQ-DG-6: a rolling hour (a wake exactly 60 minutes old does not count) and the UTC day. */
export function wakeLeft(wakes: Wakes, times: number[], now: number): WakeUse {
  const day = Math.floor(now / DAY_MS);
  const usedHour = times.filter((t) => t <= now && now - t < HOUR_MS).length;
  const usedDay = times.filter((t) => t <= now && Math.floor(t / DAY_MS) === day).length;
  if (usedHour >= wakes.hour) return { left: false, usedHour, usedDay, heldBy: "hour" };
  if (usedDay >= wakes.day) return { left: false, usedHour, usedDay, heldBy: "day" };
  return { left: true, usedHour, usedDay };
}

// ---------- REQ-DG-8 the back-off ----------

export interface Backoff {
  run: number;
  skip: number;
}

export interface ClosedProposal {
  id: number;
  state: string;
  unprompted: boolean;
  decided: boolean;
  closedAt: number;
}

/** Unread expiries in a row that arm the back-off, and the digests it then skips. */
export const BACKOFF_RUN = 3;
export const BACKOFF_SKIP = 2;

/** REQ-DG-8: count unprompted unread expiries in a row; three arm two skips. `closed` is in (closedAt, id) order. */
export function backoffStep(state: Backoff, closed: ClosedProposal[]): Backoff {
  let { run, skip } = state;
  for (const p of closed) {
    if (!p.unprompted) continue;
    if (p.decided) run = 0;
    else if (p.state === "expired") run += 1;
    if (run >= BACKOFF_RUN) {
      skip = BACKOFF_SKIP;
      run = 0;
    }
  }
  return { run, skip };
}
