// RL-58 WP7: the read views of the TUI's Detail layout. `activity`: recent events that concern you
// (scope "mine": your goals and this machine), from the hub's `/v1/live` merged with this machine's
// session events, cached 30 s, local only when the hub is offline. `preview`: the last lines of a
// session's tmux pane, colour kept, everything else stripped, rate-limited per session.

import type { Runner } from "../mux/exec.ts";
import type { LiveView, Session } from "../protocol/index.ts";
import type { ActivityFeedView, ActivityItem, ActivityKind, PreviewView } from "../protocol/views.ts";
import { isHidden } from "../core/index.ts";
import { HttpError } from "./http-error.ts";

export type { ActivityFeedView, ActivityItem, ActivityKind, PreviewView };

// ---------- activity ----------

export const ACTIVITY_MAX = 50;
export const ACTIVITY_TTL_MS = 30_000;
export const ACTIVITY_TEXT_MAX = 200;

/** A local aide proposal as `AideProposals.readAll` lists it. */
export interface ProposalRecord {
  id: number;
  action: string;
  state: string;
  createdAt: number;
  decidedAt?: number | undefined;
}

export interface ActivityFeedDeps {
  now(): number;
  /** The hub's `GET /v1/live`, or undefined when this daemon is not logged in to a hub. */
  live(): Promise<LiveView> | undefined;
  /** True when the hub link is offline (a failed read is then `offline`, not `error`). */
  offline(): boolean;
  sessions(): readonly Session[];
  proposals(): readonly ProposalRecord[];
  ttlMs?: number | undefined;
}

/** One line of text: escapes and control characters removed, whitespace folded, cut to `max`. */
export function oneLine(text: string, max = ACTIVITY_TEXT_MAX): string {
  // eslint-disable-next-line no-control-regex
  const t = stripAnsi(text).replace(/[\x00-\x1f\x7f-\x9f]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** The kind of a hub event type. */
export function kindOfEvent(type: string): ActivityKind {
  if (type === "step.done" || type === "goal.done" || type === "run.finished" || type === "plan.approved") return "done";
  if (type === "step.failed" || type === "step.rejected" || type === "pulse.missed") return "failed";
  if (type.startsWith("plan.")) return "plan";
  if (type.startsWith("step.offer") || type === "step.accepted" || type === "step.declined") return "offer";
  if (type.startsWith("question.")) return "question";
  return "info";
}

/** The goal id of a step id (`G12.impl` → `G12`), or the id itself. */
const goalOf = (id: string): string => id.split(".")[0] ?? id;

/**
 * Scope "mine" of a `/v1/live` view: events you made or on goals you own or hold a step of, and the
 * attention items (already yours: offers, plans to approve, questions, failures).
 */
export function mineFromLive(live: LiveView): ActivityItem[] {
  const me = new Set([live.me.id, live.me.name]);
  const goals = new Set(live.goals.filter((g) => me.has(g.owner) || g.holders.some((h) => me.has(h))).map((g) => g.id));
  const out: ActivityItem[] = [];
  for (const e of live.activity) {
    const goal = e.goal ?? (e.step ? goalOf(e.step) : undefined);
    if (!((e.user !== undefined && me.has(e.user)) || (goal !== undefined && goals.has(goal)))) continue;
    const ref = e.step ?? e.goal;
    out.push({ at: e.at, kind: kindOfEvent(e.type), text: oneLine(e.text), ...(ref ? { ref } : {}), source: "hub" });
  }
  for (const a of live.attention) {
    const kind: ActivityKind =
      a.kind === "offer" || a.kind === "offer_expired" ? "offer" : a.kind === "approval" ? "plan" : a.kind === "question" ? "question" : a.kind === "failed" ? "failed" : "needs";
    const ref = a.step ?? a.goal ?? a.sid;
    out.push({ at: a.at, kind, text: oneLine(a.text), ...(ref ? { ref } : {}), source: "hub" });
  }
  return out;
}

const sessionName = (s: Session): string => s.name ?? s.repo?.name ?? s.sid.slice(0, 8);

/** This machine's events: turns finished, sessions that need you or ended, aide proposals. */
export function localActivity(sessions: readonly Session[], proposals: readonly ProposalRecord[]): ActivityItem[] {
  const out: ActivityItem[] = [];
  for (const s of sessions) {
    if (isHidden(s) || s.role === "aide") continue;
    const name = sessionName(s);
    if (s.lastStopAt !== undefined && s.state !== "working") {
      const msg = s.lastMessage ? `: ${s.lastMessage}` : "";
      out.push({ at: s.lastStopAt, kind: "turn", text: oneLine(`${name} finished turn ${s.turns}${msg}`), ref: s.sid, source: "local" });
    }
    if (s.state === "needs_you") out.push({ at: s.stateSince ?? s.lastEventAt, kind: "needs", text: oneLine(`${name} needs you${s.needs ? `: ${s.needs}` : ""}`), ref: s.sid, source: "local" });
    if (s.state === "ended" && s.endedAt !== undefined) out.push({ at: s.endedAt, kind: "info", text: oneLine(`${name} ended${s.endedReason ? `: ${s.endedReason}` : ""}`), ref: s.sid, source: "local" });
  }
  for (const p of proposals) {
    out.push({ at: p.createdAt, kind: "aide", text: oneLine(`aide proposed p${p.id}: ${p.action}`), ref: `p${p.id}`, source: "local" });
    if (p.decidedAt !== undefined) out.push({ at: p.decidedAt, kind: p.state === "failed" ? "failed" : "aide", text: oneLine(`aide proposal p${p.id} ${p.state}`), ref: `p${p.id}`, source: "local" });
  }
  return out;
}

/** Newest first (ties: hub before local, then text), at most `max`. */
export function mergeActivity(items: readonly ActivityItem[], max = ACTIVITY_MAX): ActivityItem[] {
  return [...items]
    .sort((a, b) => b.at - a.at || (a.source === b.source ? 0 : a.source === "hub" ? -1 : 1) || a.text.localeCompare(b.text))
    .slice(0, max);
}

type HubPart = { hub: ActivityFeedView["hub"]; items: ActivityItem[]; at: number; error?: string };

/** The `activity` view: the hub part is read at most once per `ttlMs` (a failed read too); local events are read each time. */
export class ActivityFeed {
  private cache: HubPart | undefined;
  private pending: Promise<HubPart> | undefined;
  private readonly deps: ActivityFeedDeps;
  constructor(deps: ActivityFeedDeps) {
    this.deps = deps;
  }

  async read(): Promise<ActivityFeedView> {
    const ttl = this.deps.ttlMs ?? ACTIVITY_TTL_MS;
    let hub = this.cache;
    if (!hub || this.deps.now() - hub.at >= ttl) {
      this.pending ??= this.readHub().finally(() => (this.pending = undefined));
      hub = this.cache = await this.pending;
    }
    const local = localActivity(this.deps.sessions(), this.deps.proposals());
    return {
      items: mergeActivity([...hub.items, ...local]),
      at: this.deps.now(),
      hub: hub.hub,
      ...(hub.hub !== "none" ? { hubAt: hub.at } : {}),
      ...(hub.error !== undefined ? { hubError: hub.error } : {}),
    };
  }

  private async readHub(): Promise<HubPart> {
    const at = this.deps.now();
    const p = this.deps.live();
    if (!p) return { hub: "none", items: [], at };
    try {
      return { hub: "ok", items: mineFromLive(await p), at };
    } catch (e) {
      return { hub: this.deps.offline() ? "offline" : "error", items: [], at, error: oneLine(e instanceof Error ? e.message : String(e)) };
    }
  }
}

// ---------- preview ----------

export const PREVIEW_LINES_DEFAULT = 20;
export const PREVIEW_LINES_MAX = 200;
/** At most this many reads of one session per second. */
export const PREVIEW_PER_SECOND = 4;
const PREVIEW_TIMEOUT_MS = 2_000;

/** Every escape sequence: CSI (7- and 8-bit), OSC, DCS/PM/APC/SOS strings, and two- or three-byte escapes. */
// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b(?:\[([0-?]*)([ -/]*)([@-~])|\][\s\S]*?(?:\x07|\x1b\\|$)|[P^_X][\s\S]*?(?:\x1b\\|$)|[ -/]*[0-~]?)|\x9b[0-?]*[ -/]*[@-~]/g;

/** Keep SGR (`ESC [ <digits ; :> m`) and drop every other escape and every control character but tab. */
export function keepSgr(line: string): string {
  const kept = line.replace(ESCAPES, (m: string, params?: string, inter?: string, final?: string) => (final === "m" && !inter && /^[0-9;:]*$/.test(params ?? "") ? m : ""));
  // An ESC left is the start of a kept SGR; any other control character goes.
  // eslint-disable-next-line no-control-regex
  return kept.replace(/[\x00-\x08\x0a-\x1a\x1c-\x1f\x7f-\x9f]/g, "");
}

/** Text without any escape sequence. */
export function stripAnsi(text: string): string {
  return text.replace(ESCAPES, "");
}

export interface PreviewDeps {
  now(): number;
  runner: Runner;
  perSecond?: number | undefined;
}

/** The `preview` view. */
export class Preview {
  /** The times of the reads per session within the last second. */
  private readonly reads = new Map<string, number[]>();
  private readonly deps: PreviewDeps;
  constructor(deps: PreviewDeps) {
    this.deps = deps;
  }

  /** Parse `lines` (default 20, 1 to 200). */
  static lines(raw: string | null): number {
    if (raw === null || raw === "") return PREVIEW_LINES_DEFAULT;
    const n = /^\d{1,4}$/.test(raw) ? Number(raw) : NaN;
    if (!(n >= 1 && n <= PREVIEW_LINES_MAX)) throw new HttpError(400, `lines must be a whole number from 1 to ${PREVIEW_LINES_MAX}`, "bad-lines");
    return n;
  }

  async read(sid: string, session: Session | undefined, lines: number): Promise<PreviewView> {
    if (!session || isHidden(session)) throw new HttpError(404, `no session ${sid}`, "unknown-sid");
    if (!session.pane || session.state === "ended") throw new HttpError(409, `session ${sid} has no pane`, "no-pane");
    const now = this.deps.now();
    const limit = this.deps.perSecond ?? PREVIEW_PER_SECOND;
    for (const [k, v] of this.reads) if (v.every((t) => now - t >= 1_000)) this.reads.delete(k);
    const recent = (this.reads.get(sid) ?? []).filter((t) => now - t < 1_000);
    if (recent.length >= limit) throw new HttpError(429, `too many previews of ${sid}; at most ${limit} a second`, "rate-limited");
    this.reads.set(sid, [...recent, now]);
    const server = session.tmuxSocket ? ["-S", session.tmuxSocket] : [];
    const r = await this.deps.runner("tmux", [...server, "capture-pane", "-p", "-e", "-S", `-${lines}`, "-t", session.pane], { timeoutMs: PREVIEW_TIMEOUT_MS });
    if (r.code !== 0) throw new HttpError(409, `the pane of ${sid} could not be read: ${oneLine(r.stderr) || `exit ${r.code}`}`, "pane-gone");
    const all = r.stdout.split(/\r?\n/);
    while (all.length && stripAnsi(all[all.length - 1] as string).trim() === "") all.pop();
    const out = all.slice(-lines).map((l) => {
      const k = keepSgr(l);
      return k.includes("\x1b[") ? `${k}\x1b[0m` : k;
    });
    return { sid, pane: session.pane, at: now, lines: out };
  }
}
