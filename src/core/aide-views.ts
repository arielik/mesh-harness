// RL-43 status reads (docs/specs/RL-43.md): the VIEWS table of contract C-2, one pure renderer per
// view (route body in, `{text, authored}` out), the `stuck` and `audit` joins, and the helpers the
// daemon route and the CLI share: clean, jsonSafe, parseSince, secondsText, repoIs, readyRepoIs.
// No I/O and no clock: the caller gives `now`.

import { DURATION_RE, durationMs } from "../protocol/duration.ts";
import { age } from "./fleet.ts";
import { repoMatches } from "./repo-id.ts";

export type View =
  | "attention"
  | "questions"
  | "stuck"
  | "sessions"
  | "fleet"
  | "ready"
  | "goal"
  | "goals"
  | "offers"
  | "audit"
  | "findings"
  | "pulses"
  | "pulse"
  | "health"
  | "runs"
  | "debriefs"
  | "changes"
  | "agents"
  | "deciders"
  | "suggest"
  | "status"
  | "drafts"
  | "coordinators"
  | "threads";

export type ViewArg = "id" | "repo" | "team" | "since" | "limit" | "snoozed";

export interface ViewDef {
  name: View;
  summary: string;
  phrases: string[];
  args: ViewArg[];
  source: string;
  command?: string;
  authored: boolean;
}

/**
 * The rate limits of `POST /local/aide/ask` (RL-45 REQ-AS-5). RL-49 REQ-TS-8: here in core, so the
 * daemon (the rule) and the CLI (the help) share one value.
 */
export const ASK_LIMITS = { queued: 5, hour: 30, agentHour: 10 } as const;

/** REQ-SR-1: one entry per view. */
export const VIEWS: readonly ViewDef[] = [
  {
    name: "attention",
    summary: "Needs you: what waits on you (or, with team, on the team; with snoozed, also the snoozed items)",
    phrases: ["what is on me", "what needs me", "what waits on the team"],
    args: ["team", "limit", "snoozed"],
    source: "GET /v1/attention (?team=1, ?snoozed=include)",
    command: "mesh needs-you [--team] [--snoozed]",
    authored: true,
  },
  { name: "questions", summary: "open questions of agents", phrases: ["which questions are open", "what did the agents ask"], args: ["limit"], source: "GET /v1/questions?state=open", command: "mesh questions", authored: true },
  {
    name: "stuck",
    summary: "stuck sessions and steps, and your parked, paused, failed and gate items",
    phrases: ["what is stuck", "what is blocked"],
    args: ["repo", "limit"],
    source: "GET /v1/stuck joined with the parked, paused, failed and gate items of GET /v1/attention",
    command: "mesh stuck [--repo R]",
    authored: true,
  },
  { name: "sessions", summary: "the agent sessions of this machine", phrases: ["which sessions run here"], args: ["limit"], source: "/local/sessions", command: "mesh ls --json", authored: true },
  { name: "fleet", summary: "your machines and their sessions", phrases: ["which machines are online"], args: ["limit"], source: "GET /v1/fleet", command: "mesh fleet --json", authored: false },
  {
    name: "ready",
    summary: "steps that are ready to start",
    phrases: ["what can I start", "what is ready"],
    args: ["id", "repo", "limit"],
    source: "GET /v1/steps?ready=1 (&goal=<id>), then the steps with readyRepoIs(step.repo, R)",
    command: "mesh next --json",
    authored: true,
  },
  { name: "goal", summary: "one goal and its steps", phrases: ["how is this goal"], args: ["id", "limit"], source: "GET /v1/goals/:id and GET /v1/goals/:id/timeline", command: "mesh show --json", authored: true },
  { name: "goals", summary: "the goals", phrases: ["which goals are open"], args: ["limit"], source: "GET /v1/goals", command: "mesh goal ls --json", authored: true },
  { name: "offers", summary: "offers to your machines", phrases: ["what was offered to me"], args: ["limit"], source: "GET /v1/offers", command: "mesh offers --json", authored: true },
  {
    name: "audit",
    summary: "the newest fired slot of the review pulses: items and delta",
    phrases: ["how did the last audit go"],
    args: ["id", "repo", "limit"],
    source: "GET /v1/pulses, GET /v1/pulses/:id and GET /v1/pulses/:id/runs (the newest fired review slot)",
    command: "mesh audit",
    authored: true,
  },
  {
    name: "findings",
    summary: "findings by preset and repo, or the items of one lineage",
    phrases: ["what did the reviews find"],
    args: ["id", "limit"],
    source: "GET /v1/items?lineage=<id>; with no id, GET /v1/findings/rollup",
    command: "mesh items --json",
    authored: true,
  },
  { name: "pulses", summary: "the pulses", phrases: ["which pulses run"], args: ["limit"], source: "GET /v1/pulses", command: "mesh pulse ls --json", authored: true },
  { name: "pulse", summary: "one pulse and its slots", phrases: ["how is this pulse"], args: ["id", "limit"], source: "GET /v1/pulses/:id", command: "mesh pulse show --json", authored: true },
  { name: "health", summary: "the health scorecard per pulse", phrases: ["are the pulses healthy"], args: ["limit"], source: "GET /v1/health", command: "mesh health", authored: false },
  { name: "runs", summary: "headless runs of this machine and of the hub", phrases: ["what ran", "what runs now"], args: ["since", "limit"], source: "GET /v1/runs and /local/runs", command: "mesh runs", authored: false },
  { name: "debriefs", summary: "your debriefs", phrases: ["which debriefs wait for me"], args: ["limit"], source: "GET /v1/debriefs", command: "mesh debriefs", authored: true },
  { name: "changes", summary: "new agent, profile and preset versions", phrases: ["what changed"], args: ["since", "limit"], source: "GET /v1/changes", command: "mesh changes", authored: false },
  { name: "agents", summary: "the roster of agents", phrases: ["which agents are there"], args: ["id", "limit"], source: "GET /v1/agents (?name=)", command: "mesh agents [--name <id>] --json", authored: false },
  { name: "deciders", summary: "decider suspensions", phrases: ["which deciders are suspended"], args: ["limit"], source: "GET /v1/deciders", command: "mesh decider list --json", authored: false },
  { name: "suggest", summary: "where a ready step could run", phrases: ["who could take this step"], args: ["id", "limit"], source: "GET /v1/steps/:id/suggest", authored: false },
  { name: "status", summary: "the daemon and its hub link", phrases: ["is mesh running"], args: ["limit"], source: "/local/status", command: "mesh status", authored: false },
  { name: "drafts", summary: "drafts (not available on this hub)", phrases: ["which drafts wait"], args: ["limit"], source: "none in this release", authored: false },
  { name: "coordinators", summary: "coordinators (not available on this hub)", phrases: ["who coordinates"], args: ["limit"], source: "none in this release", authored: false },
  { name: "threads", summary: "threads (not available on this hub)", phrases: ["which threads are open"], args: ["limit"], source: "none in this release", authored: false },
];

/** The VIEWS entry of `name`, or undefined. */
export function viewDef(name: string): ViewDef | undefined {
  return VIEWS.find((v) => v.name === name);
}

/** The views this release cannot serve (REQ-SR-2). */
export const UNAVAILABLE_VIEWS: readonly View[] = ["drafts", "coordinators", "threads"];

// ---------- REQ-SR-6 clean and jsonSafe ----------

const CUT = 200;
/* eslint-disable no-control-regex -- these patterns match terminal controls on purpose */
const CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const SPACE = /\r\n|[\t\n\r\u2028\u2029]/g;
const DROP = /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const JSON_ESCAPE = /[\x7f-\x9f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;
/* eslint-enable no-control-regex */

/**
 * A string as the text form may show it: no ANSI sequences, no control or bidi characters; a tab or
 * a line break is one space; at most 200 code points (a cut string ends with `…`).
 */
export function clean(s: string): string {
  const out = s.replace(OSC, "").replace(CSI, "").replace(SPACE, " ").replace(DROP, "");
  const cps = [...out];
  return cps.length > CUT ? `${cps.slice(0, CUT - 1).join("")}…` : out;
}

/** JSON text with the characters of the `clean` set above U+001F written as `\uXXXX` (the same JSON value). */
export function jsonSafe(text: string): string {
  return text.replace(JSON_ESCAPE, (ch) => `\\u${(ch.codePointAt(0) as number).toString(16).padStart(4, "0")}`);
}

// ---------- REQ-SR-2 since and seconds ----------

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/** A duration (`max(0, now - duration)`) or an ISO time in the hub's form, in ms; else undefined. */
export function parseSince(s: string, now: number): number | undefined {
  if (DURATION_RE.test(s)) return Math.max(0, now - (durationMs(s) as number));
  if (!ISO.test(s)) return undefined;
  const t = Date.parse(s);
  return Number.isNaN(t) ? undefined : t;
}

export { secondsText } from "./seconds.ts";

// ---------- Terms: repo matches ----------

const asRepo = (s: string) => ({ id: s, name: s.split("/").at(-1) ?? s });

/** The rule of the hub's `GET /v1/steps?repo=R`: a step with no repo matches every R. */
export function repoIs(stepRepo: string | undefined | null, r: string): boolean {
  if (!stepRepo) return true;
  return stepRepo === r || repoMatches(asRepo(r), stepRepo) || repoMatches(asRepo(stepRepo), r);
}

/** The one-way rule of `mesh next --repo R`. */
export function readyRepoIs(stepRepo: string | undefined | null, r: string): boolean {
  if (!stepRepo) return true;
  return repoMatches(asRepo(stepRepo), r);
}

// ---------- reading bodies loosely ----------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
/** A field as text, cleaned; `dflt` when absent. */
const t = (v: unknown, dflt = "-"): string => (typeof v === "string" ? clean(v) : typeof v === "number" || typeof v === "boolean" ? String(v) : dflt);
const sid8 = (sid: unknown): string => clean(String(sid ?? "")).slice(0, 8);
const ago = (now: number, at: unknown): string => (num(at) !== undefined ? age(now - (at as number)) : "-");

// ---------- the renderers ----------

/** What a renderer gets besides the body. */
export interface RenderCtx {
  now: number;
  limit: number;
  id?: string | undefined;
  repo?: string | undefined;
  team?: boolean | undefined;
  /** The `since` text as the reader gave it (for the more line). */
  since?: string | undefined;
  /** RL-64: the read asked for the snoozed items too (`mesh needs-you --snoozed`). */
  snoozed?: boolean | undefined;
}

export interface Rendered {
  text: string;
  authored: string[];
}

interface Row {
  line: string;
  labels: string[];
}

const EMPTY: Partial<Record<View, string>> = {
  attention: "Nothing needs you.",
  stuck: "Nothing is stuck.",
  questions: "No open questions.",
  runs: "No runs.",
  debriefs: "No debriefs.",
  changes: "No changes.",
  audit: "no fired slot",
};

/** REQ-SR-3: the command that prints every item, with the read's arguments; undefined: none. */
export function moreCommand(view: View, ctx: RenderCtx): string | undefined {
  const since = ctx.since !== undefined ? ` --since ${ctx.since}` : "";
  const repo = ctx.repo !== undefined ? ` --repo ${ctx.repo}` : "";
  switch (view) {
    case "attention":
      return `mesh needs-you${ctx.team ? " --team" : ""}${ctx.snoozed ? " --snoozed" : ""} --json`;
    case "questions":
    case "health":
    case "debriefs":
      return `mesh ${view} --json`;
    case "stuck":
      return `mesh stuck${repo} --json`;
    case "runs":
    case "changes":
      return `mesh ${view}${since} --json`;
    case "audit":
      return `mesh audit${ctx.id !== undefined ? ` ${ctx.id}` : repo} --json`;
    case "ready":
      return `mesh next${ctx.id !== undefined ? ` --goal ${ctx.id}` : ""}${repo} --json`;
    case "goal":
      return `mesh show ${ctx.id ?? "<goal>"} --json`;
    case "pulse":
      return `mesh pulse show ${ctx.id ?? "<pulse>"} --json`;
    case "findings":
      return ctx.id !== undefined ? `mesh items ${ctx.id} --json` : undefined;
    case "agents":
      return ctx.id !== undefined ? `mesh agents --name ${ctx.id} --json` : "mesh agents --json";
    default:
      return viewDef(view)?.command;
  }
}

/** The rows of a view, cut to `limit`, with the more line; the labels of the rows shown. */
function finish(view: View, rows: Row[], ctx: RenderCtx, o: { cutByHub?: boolean; head?: string[]; empty?: string } = {}): Rendered {
  const head = o.head ?? [];
  if (rows.length === 0) return { text: [...head, o.empty ?? EMPTY[view] ?? "Nothing to show."].join("\n"), authored: [] };
  const shown = rows.slice(0, ctx.limit);
  const lines = [...head, ...shown.map((r) => r.line)];
  const rest = rows.length - shown.length;
  if (rest > 0 || o.cutByHub) lines.push(moreLine(view, rest, o.cutByHub === true, ctx));
  return { text: lines.join("\n"), authored: uniq(shown.flatMap((r) => r.labels)) };
}

function moreLine(view: View, n: number, plus: boolean, ctx: RenderCtx): string {
  const cmd = moreCommand(view, ctx);
  return `… ${n}${plus ? "+" : ""} more${cmd !== undefined ? `: ${cmd}` : ""}`;
}

function uniq(xs: string[]): string[] {
  return [...new Set(xs)];
}

/** A hub page that says it was cut. */
const cut = (b: Obj): boolean => b.truncated === true || (typeof b.next === "string" && b.next !== "");

// ---- attention ----

const PERSONAL_KINDS = ["approval", "question", "needs_you", "offer", "debrief_overdue", "failed", "parked", "paused", "stalled", "offer_expired"];

/** Terms: the labels of a personal attention item. */
export function personalLabels(i: Obj): string[] {
  const kind = str(i.kind) ?? "";
  const step = str(i.step);
  const goal = str(i.goal);
  switch (kind) {
    case "approval":
      return step !== undefined ? [`goal:${goal ?? ""}`, `step:${step}`] : [`goal:${goal ?? ""}`];
    case "question":
      return [`question:${String(i.question ?? "")}`];
    case "offer":
    case "debrief_overdue":
    case "failed":
    case "parked":
      return [`step:${step ?? ""}`];
    case "needs_you":
      return [`session:${sid8(i.sid)}`];
    case "offer_expired":
    case "paused":
    case "stalled":
      return [];
    default:
      return [`attention:${clean(kind)}`];
  }
}

/** Terms: the labels of a team attention item. */
export function teamLabels(i: Obj): string[] {
  const kind = str(i.kind) ?? "";
  const step = str(i.step);
  switch (kind) {
    case "plan":
      return [`goal:${str(i.goal) ?? ""}`];
    case "gate":
      return [`goal:${str(i.goal) ?? ""}`, `step:${step ?? ""}`];
    case "hub-question":
      return [`question:${String(i.question ?? "")}`];
    case "offer":
    case "debrief":
    case "debrief-overdue":
    case "failed":
    case "parked":
    case "ready-unclaimed":
      return [`step:${step ?? ""}`];
    case "needs-you-session":
      return [`session:${sid8(i.sid)}`];
    case "slot-missed":
    case "pulse-blocked":
      return [`pulse:${str(i.pulse) ?? ""}`];
    case "paused":
    case "stalled":
    case "stuck-step":
    case "stuck-session":
      return [];
    default:
      return [`attention:${clean(kind)}`];
  }
}

/** The id the plain Needs-you list shows for a personal item (RL-64: what `mesh needs-you snooze <id>` takes). */
export function personalId(i: Obj): string {
  if (str(i.step)) return t(i.step);
  if (str(i.goal)) return t(i.goal);
  if (num(i.question) !== undefined) return `#${String(i.question)}`;
  return sid8(i.sid);
}

/** RL-64: `YYYY-MM-DD HH:MM` in local time. */
export function localMinute(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** RL-64: ` · snoozed until <YYYY-MM-DD HH:MM> by @<user>` (local time) on a snoozed item; else "". */
function snoozedTail(i: Obj): string {
  const until = num(i.snoozedUntil);
  return until === undefined ? "" : ` · snoozed until ${localMinute(until)} by @${t(i.snoozedBy)}`;
}

/** RL-64 REQ-NYV-6: the last line when the hub left snoozed items out. */
function withSnoozedLine(r: Rendered, b: Obj, ctx: RenderCtx): Rendered {
  const k = num(b.snoozed);
  return k !== undefined && k > 0 ? { ...r, text: `${r.text}\n${k} snoozed: mesh needs-you${ctx.team ? " --team" : ""} --snoozed` } : r;
}

function renderAttention(body: unknown, ctx: RenderCtx): Rendered {
  const b = obj(body);
  if (ctx.team) {
    const rows = list(b.items).map((i) => ({
      line: `${t(i.kind)} ${t(i.step ?? i.goal ?? undefined)} ${t(i.who ?? undefined)} ${ago(ctx.now, i.at)} ${t(i.text, "")}${snoozedTail(i)}`,
      labels: teamLabels(i),
    }));
    return withSnoozedLine(finish("attention", rows, ctx, { cutByHub: cut(b) }), b, ctx);
  }
  const items = list(b.attention);
  const kinds = [...PERSONAL_KINDS, ...uniq(items.map((i) => str(i.kind) ?? "").filter((k) => !PERSONAL_KINDS.includes(k)))];
  const ordered = kinds.flatMap((k) => items.filter((i) => (str(i.kind) ?? "") === k).sort((x, y) => (num(y.at) ?? 0) - (num(x.at) ?? 0)));
  if (ordered.length === 0) return withSnoozedLine({ text: EMPTY.attention as string, authored: [] }, b, ctx);
  const shown = ordered.slice(0, ctx.limit);
  const lines: string[] = [];
  let last: string | undefined;
  for (const i of shown) {
    const kind = str(i.kind) ?? "";
    if (kind !== last) {
      lines.push(`${clean(kind)} (${items.filter((x) => (str(x.kind) ?? "") === kind).length})`);
      last = kind;
    }
    lines.push(`  ${personalId(i)}  ${ago(ctx.now, i.at)}  ${t(i.text, "")}${snoozedTail(i)}`);
  }
  const rest = ordered.length - shown.length;
  if (rest > 0) lines.push(moreLine("attention", rest, false, ctx));
  return withSnoozedLine({ text: lines.join("\n"), authored: uniq(shown.flatMap(personalLabels)) }, b, ctx);
}

// ---- questions ----

function renderQuestions(body: unknown, ctx: RenderCtx): Rendered {
  const b = obj(body);
  const rows = list(b.questions).map((q) => ({
    line: `#${t(q.id)} ${ago(ctx.now, q.at)} @${t(q.fromUser)} ${t(q.step)} ${t(q.text, "")}`,
    labels: [`question:${String(q.id ?? "")}`],
  }));
  return finish("questions", rows, ctx, { cutByHub: cut(b) });
}

// ---- stuck (REQ-SR-4) ----

/** The attention items `stuck` keeps: parked, paused, failed, and gates (approval with a step). */
const waits = (i: Obj): boolean => ["parked", "paused", "failed"].includes(str(i.kind) ?? "") || (str(i.kind) === "approval" && str(i.step) !== undefined);

/**
 * REQ-SR-4: `{stuck, waiting}` from `GET /v1/stuck`, the personal `GET /v1/attention` and, with
 * `repo`, the steps of `GET /v1/steps?repo=R`. A step in both parts stays in the stuck part only.
 */
export function stuckJoin(stuck: unknown, attention: unknown, repo?: string, repoSteps?: unknown): { stuck: unknown; waiting: Obj[] } {
  const s = obj(stuck);
  let out: Obj = s;
  if (repo !== undefined) out = { ...s, sessions: list(s.sessions).filter((x) => repoIs(str(x.repo), repo)), steps: list(s.steps).filter((x) => repoIs(str(x.repo), repo)) };
  const inStuck = new Set([...list(out.sessions).map((x) => str(x.step)), ...list(out.steps).map((x) => str(x.step))].filter((x): x is string => x !== undefined));
  const scope = repo !== undefined ? new Set(list(obj(repoSteps).steps).map((x) => str(x.id))) : undefined;
  const waiting = list(obj(attention).attention).filter((i) => waits(i) && !inStuck.has(str(i.step) ?? "") && (scope === undefined || scope.has(str(i.step))));
  return { stuck: out, waiting };
}

function renderStuck(body: unknown, ctx: RenderCtx): Rendered {
  const b = obj(body);
  const s = obj(b.stuck);
  const byNew = (f: (x: Obj) => number | undefined) => (x: Obj, y: Obj) => (f(y) ?? 0) - (f(x) ?? 0);
  const sessions = list(s.sessions)
    .sort(byNew((x) => num(x.since)))
    .map((x) => ({
      line: `${sid8(x.sid)} ${num(x.forMs) !== undefined ? age(x.forMs as number) : "-"} ${t(x.step)} ${t(x.repo)} waits on @${t(x.user)}${str(x.needs) ? `: ${t(x.needs)}` : ""}`,
      labels: str(x.needs) ? [`session:${sid8(x.sid)}`] : [],
    }));
  const since = (x: Obj) => num(x.commitAt) ?? num(x.claimedAt);
  const steps = list(s.steps)
    .sort(byNew(since))
    .map((x) => {
      const a = ago(ctx.now, since(x));
      return { line: `${t(x.step)} ${a} ${t(x.repo)} ${t(x.turns)} turns, no commit since ${a} @${t(x.holder)}`, labels: [] };
    });
  const waiting = list(b.waiting)
    .sort(byNew((x) => num(x.at)))
    .map((i) => {
      const kind = str(i.kind);
      const head = `${t(i.step)} ${ago(ctx.now, i.at)}`;
      if (kind === "parked") return { line: `${head} parked: ${t(i.text, "")}`, labels: personalLabels(i) };
      if (kind === "failed") return { line: `${head} failed: ${t(i.text, "")}`, labels: personalLabels(i) };
      if (kind === "paused") return { line: `${head} paused: holder went away`, labels: [] };
      return { line: `${head} waits for your gate decision`, labels: [] };
    });
  return finish("stuck", [...sessions, ...steps, ...waiting], ctx);
}

// ---- runs ----

/** RL-52 REQ-CK-6: ` from <checkout> @<7 chars>`, and how far behind a stale checkout was. */
function runCheckout(r: Record<string, unknown>): string {
  if (typeof r.checkout !== "string" || !r.checkout) return "";
  const base = typeof r.baseCommit === "string" && r.baseCommit ? ` @${r.baseCommit.slice(0, 7)}` : "";
  const pick = obj(r.checkoutPick);
  const stale = pick.stale === true && num(pick.behind) !== undefined ? ` (${num(pick.behind)} behind ${t(pick.ref)})` : "";
  return ` from ${t(r.checkout)}${base}${stale}`;
}

function renderRuns(body: unknown, ctx: RenderCtx, offline: boolean): Rendered {
  const b = obj(body);
  const local = list(b.local).map((r) => ({ line: `${t(r.step)} ${t(r.state)} ${ago(ctx.now, num(r.startedAt) ?? num(r.acceptedAt))} ${t(r.repo)}${runCheckout(r)}`, labels: [] }));
  const hub = obj(b.hub);
  const remote = list(hub.runs).map((r) => ({
    line: `${t(r.step)} r${t(r.round)} ${t(r.outcome)} ${ago(ctx.now, r.finishedAt)} ${t(r.repo)} ${t(obj(r.telemetry).turns)}t`,
    labels: [],
  }));
  const head = offline ? ["the hub is offline: runs of this machine only"] : [];
  return finish("runs", [...local, ...remote], ctx, { cutByHub: cut(hub), head });
}

// ---- health, debriefs, changes ----

function renderHealth(body: unknown, ctx: RenderCtx): Rendered {
  const rows = list(obj(body).pulses).map((p) => {
    const last = obj(p.lastSlot);
    const slot = p.lastSlot !== undefined ? `· last ${t(last.state)} ${ago(ctx.now, last.at)}` : "· no slot yet";
    return { line: `${t(p.pulse)} ${p.enabled === false ? "paused" : "on"} ${t(p.schedule)} ${slot} · runs ${t(obj(p.runs).count)} · accepted ${t(p.accepted)}`, labels: [] };
  });
  return finish("health", rows, ctx);
}

function renderDebriefs(body: unknown, ctx: RenderCtx): Rendered {
  const rows = list(obj(body).debriefs).map((d) => ({
    line: `${t(d.step)} ${t(d.state)} ${t(d.items)} items ${d.read === true ? "read" : "unread"} ${t(d.repo)} ${t(d.title, "")}`,
    labels: [`step:${str(d.step) ?? ""}`],
  }));
  return finish("debriefs", rows, ctx);
}

function renderChanges(body: unknown, ctx: RenderCtx): Rendered {
  const b = obj(body);
  const rows = list(b.changes).map((c) => ({
    line: `${t(c.kind)} ${t(c.key)} ${clean(str(c.hash) ?? "-").slice(0, 12)} ${ago(ctx.now, c.firstSeen)} ${t(c.source)}${str(c.goal) ? ` ${t(c.goal)}` : ""}`,
    labels: [],
  }));
  return finish("changes", rows, ctx, { cutByHub: cut(b) });
}

// ---- audit (REQ-SR-5) ----

/** REQ-SR-5: the audit object of a fired card of a pulse. */
export interface Audit {
  pulse: string;
  title: string;
  slot: string;
  firedAt: number;
  goal?: string;
  goalState?: string;
  items?: Obj;
  dispositions: unknown;
  delta?: Obj;
}

/** A pulse detail is a review pulse when its snapshot's steps hold a step of kind `review`. */
export function isReviewPulse(detail: unknown): boolean {
  const steps = obj(detail).steps;
  return Array.isArray(steps) && list(steps).some((s) => s.kind === "review");
}

/** A review pulse is in scope of `repo` when one of its steps has a repo that matches. */
export function pulseInRepo(detail: unknown, repo: string): boolean {
  return list(obj(detail).steps).some((s) => str(s.repo) !== undefined && str(s.repo) !== "" && repoIs(str(s.repo), repo));
}

/** The first fired card of a page (newest first), or undefined. */
export function firedCard(page: unknown): Obj | undefined {
  return list(obj(page).cards).find((c) => c.state === "fired");
}

/** REQ-SR-5: the audit of the fired card with the newest `firedAt` over the pulses (`card` per pulse). */
export function auditJoin(found: { pulse: string; title: string; card: Obj | undefined }[]): Audit | null {
  let best: Audit | null = null;
  for (const f of found) {
    const c = f.card;
    if (!c) continue;
    const firedAt = num(c.firedAt) ?? num(c.at) ?? 0;
    if (best && best.firedAt >= firedAt) continue;
    best = {
      pulse: f.pulse,
      title: f.title,
      slot: str(c.slot) ?? "",
      firedAt,
      ...(str(c.goal) !== undefined ? { goal: c.goal as string } : {}),
      ...(str(c.goalState) !== undefined ? { goalState: c.goalState as string } : {}),
      ...(c.items !== undefined ? { items: obj(c.items) } : {}),
      dispositions: c.dispositions,
      ...(c.delta !== undefined ? { delta: obj(c.delta) } : {}),
    };
  }
  return best;
}

const signed = (v: unknown): string => {
  const n = num(v) ?? 0;
  return n > 0 ? `+${n}` : String(n);
};

function renderAudit(body: unknown, ctx: RenderCtx): Rendered {
  const a = obj(obj(body).audit);
  if (obj(body).audit === null || obj(body).audit === undefined) return { text: EMPTY.audit as string, authored: [] };
  const goal = str(a.goal) !== undefined ? `· goal ${t(a.goal)} ${t(a.goalState)}` : "· no goal";
  const first = `${t(a.pulse)} "${t(a.title, "")}" slot ${t(a.slot)} fired ${ago(ctx.now, a.firedAt)} ago ${goal}`;
  const i = obj(a.items);
  const items =
    a.items !== undefined
      ? `items: raised ${t(i.raised)} · open ${t(i.open)} · confirmed ${t(i.confirmed)} · accepted ${t(i.accepted)} · dismissed ${t(i.dismissed)} · deferred ${t(i.deferred)} · resolved ${t(i.resolved)}`
      : "items: none recorded";
  const d = obj(a.delta);
  const delta =
    a.delta !== undefined
      ? `delta to ${t(d.slot)} (${t(d.goal)}): raised ${signed(d.raised)}, new ${signed(d.new)}, regression ${signed(d.regression)}`
      : "delta: none (goal not done, or no earlier complete slot)";
  return { text: [first, items, delta].join("\n"), authored: [`pulse:${str(a.pulse) ?? ""}`] };
}

// ---- the other views: one row per item ----

function renderSessions(body: unknown, ctx: RenderCtx): Rendered {
  const rows = list(obj(body).sessions).map((s) => ({
    line: `${sid8(s.sid)} ${ago(ctx.now, s.lastEventAt)} ${t(s.state)} ${t(obj(s.repo).name)} ${t(s.step)}${str(s.name) ? ` ${t(s.name)}` : ""}`,
    labels: str(s.name) ? [`session:${sid8(s.sid)}`] : [],
  }));
  return finish("sessions", rows, ctx);
}

function renderFleet(body: unknown, ctx: RenderCtx): Rendered {
  const rows = list(obj(body).machines).map((m) => ({
    line: `${t(m.id)} ${ago(ctx.now, m.lastSeen)} ${m.online === true ? "online" : "offline"} ${t(m.nickname ?? m.hostname)}`,
    labels: [],
  }));
  return finish("fleet", rows, ctx);
}

const stepRow = (s: Obj, now: number): Row => ({
  line: `${t(s.id)} ${ago(now, s.updatedAt)} ${t(s.state)} ${t(s.kind)} ${t(s.repo || undefined)} ${str(s.holderUser) ? `@${t(s.holderUser)} ` : ""}${t(s.title, "")}`,
  labels: [`step:${str(s.id) ?? ""}`],
});

function renderReady(body: unknown, ctx: RenderCtx): Rendered {
  return finish("ready", list(obj(body).steps).map((s) => stepRow(s, ctx.now)), ctx);
}

function renderGoal(body: unknown, ctx: RenderCtx): Rendered {
  const d = obj(obj(body).goal);
  const g = obj(d.goal);
  const head = [`${t(g.id)} ${ago(ctx.now, g.updatedAt)} ${t(g.state)} @${t(g.ownerId)} ${t(g.title, "")}`];
  const r = finish("goal", list(d.steps).map((s) => stepRow(s, ctx.now)), ctx, { head, empty: "no steps" });
  return { text: r.text, authored: uniq([`goal:${str(g.id) ?? ""}`, ...r.authored]) };
}

function renderGoals(body: unknown, ctx: RenderCtx): Rendered {
  const rows = list(obj(body).goals).map((g) => ({
    line: `${t(g.id)} ${ago(ctx.now, g.updatedAt)} ${t(g.state)} @${t(g.ownerId)} ${t(g.title, "")}`,
    labels: [`goal:${str(g.id) ?? ""}`],
  }));
  return finish("goals", rows, ctx);
}

function renderOffers(body: unknown, ctx: RenderCtx): Rendered {
  const rows = list(obj(body).offers).map((o) => ({
    line: `${t(o.step)} ${ago(ctx.now, o.at)} ${t(o.to)} by @${t(o.by)} ${t(o.repo)} ${t(o.title, "")}`,
    labels: [`step:${str(o.step) ?? ""}`],
  }));
  return finish("offers", rows, ctx);
}

const sev = (v: unknown): string => {
  const s = obj(v);
  return `S1 ${t(s.S1)} S2 ${t(s.S2)} S3 ${t(s.S3)} S4 ${t(s.S4)}`;
};

function renderFindings(body: unknown, ctx: RenderCtx): Rendered {
  const b = obj(body);
  if (ctx.id !== undefined) {
    const rows = list(b.items).map((i) => ({
      line: `${t(i.fp)} ${ago(ctx.now, obj(i.last).at)} ${t(i.state)} ${t(i.severity)} ${t(i.rule)} ${t(i.title, "")}`,
      labels: [`item:${str(i.fp) ?? ""}`],
    }));
    return finish("findings", rows, ctx);
  }
  const rows = list(b.rows).map((r) => ({
    line: `${t(r.preset)} ${t(r.repo)} ${ago(ctx.now, r.lastRaisedAt)} lineages ${t(r.lineages)} · open ${sev(r.open)} · accepted ${sev(r.accepted)}`,
    labels: [],
  }));
  return finish("findings", rows, ctx);
}

function renderPulses(body: unknown, ctx: RenderCtx): Rendered {
  const rows = list(obj(body).pulses).map((p) => ({
    line: `${t(p.id)} ${ago(ctx.now, p.updatedAt)} ${p.enabled === false ? "paused" : "on"} ${t(p.schedule)} @${t(p.owner)} ${t(p.title, "")}`,
    labels: [`pulse:${str(p.id) ?? ""}`],
  }));
  return finish("pulses", rows, ctx);
}

function renderPulse(body: unknown, ctx: RenderCtx): Rendered {
  const b = obj(body);
  const p = obj(b.pulse);
  const head = [`${t(p.id)} ${p.enabled === false ? "paused" : "on"} ${t(b.schedule)} @${t(p.owner)} ${t(p.title, "")}`];
  const rows = list(b.slots).map((s) => ({ line: `${t(s.slot)} ${ago(ctx.now, s.at)} ${t(s.state)}${str(s.reason) ? ` ${t(s.reason)}` : ""} ${t(s.goal)}`, labels: [] }));
  const r = finish("pulse", rows, ctx, { head, empty: "no slots" });
  return { text: r.text, authored: [`pulse:${str(p.id) ?? ""}`] };
}

function renderAgents(body: unknown, ctx: RenderCtx): Rendered {
  const rows = list(obj(body).agents).map((g) => ({
    line: `${t(g.name)} ${Array.isArray(g.versions) ? g.versions.length : 0} versions${g.pinned === true ? " pinned" : ""}${g.diverged === true ? " diverged" : ""}${g.behind === true ? " behind" : ""}${g.modified === true ? " modified" : ""}${g.invalid === true ? " invalid" : ""}`,
    labels: [],
  }));
  return finish("agents", rows, ctx);
}

function renderDeciders(body: unknown, ctx: RenderCtx): Rendered {
  const b = obj(body);
  const rows = list(b.suspensions).map((s) => {
    const by = obj(s.by);
    return { line: `${t(s.key)} ${str(s.hash) ? clean(s.hash as string).slice(0, 12) : "*"} ${by.kind === "person" ? `person ${t(by.user)}` : "rule"} ${num(s.at) !== undefined ? new Date(s.at as number).toISOString().slice(0, 10) : "-"}`, labels: [] };
  });
  const rule = obj(b.rule);
  const ruleLine = b.rule ? `rule: share ${t(rule.share)} over ${t(rule.windowDays)} days, at least ${t(rule.minDecisions)} decisions` : "rule: off";
  const r = finish("deciders", rows, ctx, { empty: "no suspensions" });
  return { text: `${r.text}\n${ruleLine}`, authored: r.authored };
}

function renderSuggest(body: unknown, ctx: RenderCtx): Rendered {
  const rows = list(obj(body).suggestions).map((s) => ({
    line: `${t(s.machine)} ${ago(ctx.now, s.lastSeen)} ${s.online === true ? "online" : "offline"} @${t(s.user)} ${t(s.name)} idle ${t(s.idle)}${s.auto === true ? " auto" : ""} ${t(s.reason, "")}`,
    labels: [],
  }));
  return finish("suggest", rows, ctx);
}

function renderStatus(body: unknown): Rendered {
  const s = obj(body);
  const parts = [`hub ${t(s.hub)}`, `mode ${t(s.mode)}`, `user ${t(s.user)}`, `outbox ${t(s.outbox)}`];
  if (num(s.queued) !== undefined) parts.push(`queued ${t(s.queued)}`);
  if (str(s.version)) parts.push(`version ${t(s.version)}`);
  return { text: parts.join(" · "), authored: [] };
}

/** The text of `drafts`, `coordinators` and `threads` in this release. */
export function unavailableText(view: View): string {
  return `${view}: not available on this hub`;
}

/**
 * REQ-SR-3: the text form of `view` from its body (the `json` of the route). `offline` only matters
 * for `runs` (local runs only).
 */
export function renderView(view: View, body: unknown, ctx: RenderCtx, offline = false): Rendered {
  switch (view) {
    case "attention":
      return renderAttention(body, ctx);
    case "questions":
      return renderQuestions(body, ctx);
    case "stuck":
      return renderStuck(body, ctx);
    case "sessions":
      return renderSessions(body, ctx);
    case "fleet":
      return renderFleet(body, ctx);
    case "ready":
      return renderReady(body, ctx);
    case "goal":
      return renderGoal(body, ctx);
    case "goals":
      return renderGoals(body, ctx);
    case "offers":
      return renderOffers(body, ctx);
    case "audit":
      return renderAudit(body, ctx);
    case "findings":
      return renderFindings(body, ctx);
    case "pulses":
      return renderPulses(body, ctx);
    case "pulse":
      return renderPulse(body, ctx);
    case "health":
      return renderHealth(body, ctx);
    case "runs":
      return renderRuns(body, ctx, offline);
    case "debriefs":
      return renderDebriefs(body, ctx);
    case "changes":
      return renderChanges(body, ctx);
    case "agents":
      return renderAgents(body, ctx);
    case "deciders":
      return renderDeciders(body, ctx);
    case "suggest":
      return renderSuggest(body, ctx);
    case "status":
      return renderStatus(body);
    case "drafts":
    case "coordinators":
    case "threads":
      return { text: unavailableText(view), authored: [] };
  }
}
