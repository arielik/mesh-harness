// RL-31 test kit: overrule of a stage decision, stage caps, decider suspension and skip_on_fail stages
// through the hub (World). Written from docs/specs/RL-31.md (§Acceptance criteria, World).
//
// World: pulse `p-1` of ann, preset `deputy-relay`: audit (headless, raising) → validate (headless
// stage, `consumes: [open]`, `may_set: [confirmed]`, agent `acme/validate`) → deputy (headless stage,
// `consumes: [confirmed]`, `may_set: [accepted, deferred, dismissed]`, agent `acme/deputy`) → review
// (debrief, `consumes: [confirmed]`, `when: {open: true}`) → file (headless stage, `consumes:
// [accepted]`, `may_set: [accepted]`, `sink: {topic: audit}`, agent `acme/filer`). The audit raises
// I1 (S3), I2 (S2), I3 (S1). Users ann (owner), bob (member), carol (approver), root (admin); the
// service `svc` (goals:decide, goals:read). Goals are fired by hand, one minute apart.

import { expect } from "vitest";
import { Ck, fpOf, item } from "./calib-kit.ts";
import { topic } from "./health-kit.ts";
import { record } from "./overlap-kit.ts";
import { Rk } from "./review-kit.ts";
import { snap, T0, type Pk } from "./pulse-kit.ts";
import type { Json, Person } from "./world.ts";

export const H = "x-mesh-on-behalf-of";
export const MIN = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;
export const REPO = "alpha";

export const AUDITOR = { key: "acme/audit", hash: "dddd4444".repeat(8) };
export const VALIDATE = { key: "acme/validate", hash: "bbbb2222".repeat(8) };
export const DEPUTY = { key: "acme/deputy", hash: "aaaa1111".repeat(8) };
export const FILER = { key: "acme/filer", hash: "cccc3333".repeat(8) };

export const I1 = fpOf("I1");
export const I2 = fpOf("I2");
export const I3 = fpOf("I3");
export const II1 = item("I1", { severity: "S3", title: "T-I1" });
export const II2 = item("I2", { severity: "S2", title: "T-I2" });
export const II3 = item("I3", { severity: "S1", title: "T-I3" });

/** The hub's UTC date `days` after `ms`. */
export const dayOf = (ms: number, days = 0) => new Date(ms + days * DAY).toISOString().slice(0, 10);

export interface RelayOpts {
  /** Extra policy lines of the deputy step (8 spaces of indent are added). */
  deputy?: string[];
  /** Extra policy lines of the review step. */
  review?: string[];
  /** The review's assignee (default @owner). */
  assignee?: string;
  /** The preset name (default deputy-relay); another name is another lineage. */
  preset?: string;
}

const lines = (xs: string[] | undefined) => (xs ?? []).map((l) => `    ${l}\n`).join("");

export function relayText(o: RelayOpts = {}): string {
  return `description: Deputy relay
steps:
  - id: audit
    kind: review
    repo: "{repo}"
    mode: headless
    agent: auditor
    output: review-record
    title: Audit
    brief: Audit.
  - id: validate
    kind: review
    repo: "{repo}"
    deps: [audit]
    mode: headless
    agent: validator
    output: review-record
    consumes: [open]
    may_set: [confirmed]
    title: Validate
    brief: Validate.
  - id: deputy
    kind: review
    repo: "{repo}"
    deps: [validate]
    mode: headless
    agent: deputy
    output: review-record
    consumes: [confirmed]
    may_set: [accepted, deferred, dismissed]
${lines(o.deputy)}    title: Deputy
    brief: Deputy.
  - id: review
    kind: review
    repo: "{repo}"
    deps: [deputy]
    mode: debrief
    output: review-record
    consumes: [confirmed]
    may_set: [accepted, deferred, dismissed]
    when: { open: true }
${o.assignee ? `    assignee: ${o.assignee}\n` : ""}${lines(o.review)}    title: Review
    brief: Review.
  - id: file
    kind: review
    repo: "{repo}"
    deps: [review]
    mode: headless
    agent: filer
    output: review-record
    when: { open: true }
    consumes: [accepted]
    may_set: [accepted]
    sink: { topic: audit }
    inputs: [dispositions]
    title: File
    brief: File.
`;
}

export const acc = (f: string, reason = "fix it", extra: Record<string, unknown> = {}) => ({ fingerprint: f, disposition: "accepted", reason, ...extra });
export const dis = (f: string, reason = "noise", extra: Record<string, unknown> = {}) => ({ fingerprint: f, disposition: "dismissed", reason, ...extra });
export const def = (f: string, until: string, reason = "later") => ({ fingerprint: f, disposition: "deferred", reason, until });
export const con = (f: string, reason = "real") => ({ fingerprint: f, disposition: "confirmed", reason });

export interface Run {
  G: string;
  AU: string;
  V: string;
  DE: string;
  RV: string;
  F: string;
}

export class Dk {
  readonly k: Ck;
  readonly pk: Pk;
  svc = "";
  lineage = "";

  constructor(k: Ck) {
    this.k = k;
    this.pk = k.pulses();
  }

  /** The World at T0 with topic `audit`, carol an approver and the service `svc`. */
  static async start(o: { hubYaml?: Record<string, unknown> } = {}): Promise<Dk> {
    const hubYaml: Record<string, unknown> = { auth: { session: { device_max_age: "60d", device_idle: "30d" } }, ...(o.hubYaml ?? {}) };
    const { k: rk, c } = await Rk.start({ hubYaml, clock: T0 });
    const carol = (await rk.r.w.login("carol", { hostname: "carol-box" })).token;
    const k = new Ck(rk, { ...c, carol });
    await rk.r.w.hubStore.setUserRoles("carol", ["member", "approver"]);
    const v = new Dk(k);
    await topic(k, "audit");
    v.svc = await k.w.hub.svc.serviceToken("svc", ["goals:read", "goals:decide"]);
    return v;
  }

  async stop(): Promise<void> {
    await this.k.stop();
  }
  get w() {
    return this.k.w;
  }
  get ann(): Person {
    return this.k.c.ann;
  }
  get bob(): Person {
    return this.k.c.bob;
  }
  tok(who: string): string {
    return this.pk.tok[who] ?? who;
  }
  tick(ms = MIN): number {
    this.w.clock += ms;
    return this.w.clock;
  }
  get today(): string {
    return dayOf(this.w.clock);
  }

  /** A pulse of `who` running the deputy relay; returns its id. */
  async pulse(who = "ann", o: RelayOpts = {}): Promise<string> {
    const p = await this.pk.pulseOk(who, { preset: snap(o.preset ?? "deputy-relay", relayText(o)), params: { repo: REPO }, when: { every: "30d", at: T0 + 365 * DAY }, overlap: "allow" });
    return p.id as string;
  }

  /** Fire pulse `p` by hand one minute later; returns the goal's step ids. */
  async fire(p = "p-1", who = "ann"): Promise<Run> {
    this.tick();
    const res = await this.pk.act(who, p, "fire", {});
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    const G = res.json.slot.goal as string;
    expect(G, JSON.stringify(res.json)).toBeTruthy();
    return { G, AU: `${G}.audit`, V: `${G}.validate`, DE: `${G}.deputy`, RV: `${G}.review`, F: `${G}.file` };
  }

  /** Fire, audit (raising `items`) and validate (confirms those of `confirm` that are open): the deputy is ready. */
  async run(p = "p-1", o: { items?: unknown[]; confirm?: string[]; who?: string } = {}): Promise<Run> {
    const R = await this.fire(p, o.who);
    const r = await record(this.k, R.AU, { items: o.items ?? [II1, II2, II3], agent: AUDITOR });
    this.lineage = r.review.lineage as string;
    const open = new Set((await this.items()).filter((x) => x.state === "open").map((x) => x.fp as string));
    const confirm = (o.confirm ?? [I1, I2, I3]).filter((f) => open.has(f));
    await record(this.k, R.V, { dispositions: confirm.map((f) => con(f)), agent: VALIDATE });
    return R;
  }

  /** The deputy's record (claimed by ann, decider acme/deputy) and its close; returns the ReviewResult. */
  async deputy(R: Run, dispositions: unknown[], agent: { key: string; hash?: string } = DEPUTY): Promise<Json> {
    return record(this.k, R.DE, { dispositions, agent });
  }
  /** Submit a record on `id` without closing it; the raw response. */
  async submit(id: string, dispositions: unknown[], agent: { key: string; hash?: string } = DEPUTY, claim = true): Promise<{ status: number; json: Json }> {
    if (claim) await this.k.k.claim(this.ann, id);
    return this.k.k.review(this.ann, id, { coverage: "complete", assessment: "issues", items: [], dispositions, summary: "s", agent });
  }
  /** The filer (`step`, default `file`; RL-51: `file-rest` after a split) files `fps` (accepted with a link). */
  async file(R: Run, fps: string[], step = R.F): Promise<Json> {
    return record(this.k, step, { dispositions: fps.map((f) => acc(f, "filed", { link: `https://tracker.example/${f}` })), agent: FILER });
  }
  /**
   * ann decides the review with RL-29's route. RL-51: when the deputy decided only part of the
   * review, the hub split it, and the items left wait in its residual debrief (`split.residual`).
   */
  async decide(R: Run, decisions: unknown[], who = "ann"): Promise<Json> {
    const rv = await this.step(R.RV);
    const id = (rv.split?.residual as string | undefined) ?? R.RV;
    const res = await this.w.call(this.tok(who), "POST", `/v1/steps/${id}/decisions`, { decisions });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    return res.json;
  }

  // ---- the routes -----------------------------------------------------------------------------

  overrule(who: string, id: string, body: Record<string, unknown>, headers: Record<string, string> = {}) {
    return this.w.call(this.tok(who), "POST", `/v1/steps/${id}/dispositions/overrule`, body, headers);
  }
  overruleAs(user: string, id: string, body: Record<string, unknown>) {
    return this.w.call(this.svc, "POST", `/v1/steps/${id}/dispositions/overrule`, body, { [H]: user });
  }
  async overruleOk(who: string, id: string, body: Record<string, unknown>): Promise<Json> {
    const r = await this.overrule(who, id, body);
    expect(r.status, `overrule ${id}: ${JSON.stringify(r.json)}`).toBe(200);
    return r.json;
  }
  async stageDecisions(id: string, who = "ann"): Promise<{ status: number; json: Json }> {
    return this.w.call(this.tok(who), "GET", `/v1/steps/${id}/stage-decisions`);
  }
  suspend(who: string, body: Record<string, unknown>, asSvc = false) {
    return asSvc ? this.w.call(this.svc, "POST", "/v1/deciders/suspend", body, { [H]: who }) : this.w.call(this.tok(who), "POST", "/v1/deciders/suspend", body);
  }
  lift(who: string, body: Record<string, unknown>, asSvc = false) {
    return asSvc ? this.w.call(this.svc, "POST", "/v1/deciders/lift", body, { [H]: who }) : this.w.call(this.tok(who), "POST", "/v1/deciders/lift", body);
  }
  async deciders(who = "ann"): Promise<Json> {
    const r = await this.w.call(this.tok(who), "GET", "/v1/deciders");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json;
  }

  // ---- reads ----------------------------------------------------------------------------------

  async step(id: string): Promise<Json> {
    return this.k.r.stepOf(id);
  }
  async items(lineage = this.lineage): Promise<Json[]> {
    const res = await this.k.r.call(this.ann, "GET", `/v1/items?lineage=${encodeURIComponent(lineage)}`);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    return res.json.items;
  }
  async item(f: string): Promise<Json> {
    const x = (await this.items()).find((i) => i.fp === f);
    expect(x, `item ${f}`).toBeDefined();
    return x as Json;
  }
  async openSet(id: string): Promise<string[]> {
    const res = await this.k.r.call(this.ann, "GET", `/v1/steps/${id}/debrief`);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    return (res.json.items as Json[]).map((i) => i.fp as string).sort();
  }
  async notes(id: string): Promise<string[]> {
    const r = await this.k.r.call(this.ann, "GET", `/v1/steps/${id}`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return ((r.json.context.notes ?? []) as Json[]).map((n) => n.text as string);
  }
  async events(): Promise<Json[]> {
    return this.k.r.allEvents();
  }
  async lastSeq(): Promise<number> {
    return (await this.events()).at(-1)?.seq ?? 0;
  }
  async since(seq: number): Promise<Json[]> {
    return (await this.events()).filter((e) => e.seq > seq);
  }
  async ev(type: string, pred: (e: Json) => boolean = () => true): Promise<Json[]> {
    return (await this.events()).filter((e) => e.type === type && pred(e));
  }
  /** What a refusal must leave alone: every event, the item rows (states and history lengths), the notes of `id`. */
  async snapshot(id: string): Promise<Json> {
    const items = (await this.items()).map((x) => ({ fp: x.fp, state: x.state, n: (x.history as Json[]).length }));
    return { events: (await this.events()).length, items, notes: await this.notes(id) };
  }
  /** Every goal (plain list and `?pulses=1`), by id. */
  async goals(): Promise<Json[]> {
    const all = new Map<string, Json>();
    for (const q of ["", "?pulses=1"]) for (const g of await this.k.goals(this.ann, q)) all.set(g.id, g);
    return [...all.values()];
  }
  /** The clean-audit goal of topic audit, or undefined. */
  async cag(): Promise<Json | undefined> {
    return (await this.goals()).find((g) => g.sink?.topic === "audit" && g.state !== "dropped");
  }
  /** Set a stored step's fields directly. */
  async patchStep(id: string, over: Record<string, unknown>): Promise<void> {
    const s = await this.w.hubStore.getStep(id);
    expect(s, id).toBeDefined();
    await this.w.hubStore.saveSteps([{ ...(s as object), ...over } as never]);
  }
}

export { fpOf, item, T0 };
export type { Json, Person };
