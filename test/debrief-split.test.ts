// RL-51 World tests: the hub splits a debrief when a decider decided only part of it (AC-1 … AC-8,
// AC-10; AC-9 is in test/schemas.test.ts). Written from the spec's contract only
// (docs/specs/RL-51.md). Relay fixture (the mesh-ai hybrid relay, interactive stages run by ann):
// audit (raising) → validate (consumes open, may set confirmed, dismissed) → deputy (consumes
// confirmed, may set accepted, deferred, may_decide S2 S3 S4) → debrief (deps validate, deputy;
// consumes confirmed; when open) → file (consumes accepted, sink) → land-rows (a plain stub).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { MESH_DEBRIEF_SKILL } from "../src/protocol/index.ts";
import { HubStore } from "../src/store/index.ts";
import { type Ck } from "./helpers/calib-kit.ts";
import { auditAndValidate, debriefView, events, record, relayPulse, start } from "./helpers/overlap-kit.ts";
import { PG_URL, PgFixture } from "./helpers/pg.ts";
import { iso, T0 } from "./helpers/pulse-kit.ts";
import { fpOf } from "./helpers/review-kit.ts";
import { acc, AUDIT, disp, fpR, item, LIN, recArgs, Sk, type Json, type PlanIn, type Run } from "./helpers/sink-kit.ts";

let k: Sk | undefined;
let ck: Ck | undefined;
const dirs: string[] = [];
const pgdb = new PgFixture();
afterEach(async () => {
  await k?.stop();
  k = undefined;
  await ck?.stop();
  ck = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
afterAll(async () => {
  await pgdb.end();
});

// ---- the fixture ---------------------------------------------------------------------------------

/** The 11 items of AC-1: 1 S1, 4 S2, 4 S3, 2 S4. */
const SEV11: Record<string, string> = { s1a: "S1", s2a: "S2", s2b: "S2", s2c: "S2", s2d: "S2", s3a: "S3", s3b: "S3", s3c: "S3", s3d: "S3", s4a: "S4", s4b: "S4" };
/** The 11 items of AC-3: no S1 (5 S2, 4 S3, 2 S4). */
const SEV11_NO_S1: Record<string, string> = { s2a: "S2", s2b: "S2", s2c: "S2", s2d: "S2", s2e: "S2", s3a: "S3", s3b: "S3", s3c: "S3", s3d: "S3", s4a: "S4", s4b: "S4" };
const itemsOf = (sev: Record<string, string>) => Object.entries(sev).map(([r, s]) => item(r, { severity: s, title: `T-${r}` }));
const f = (rule: string) => fpR(rule);
const ALL = Object.keys(SEV11).map(f);
/** The 8 items the deputy accepts in AC-1: 4 S2, 3 S3, 1 S4 (no S1). */
const ACC8 = ["s2a", "s2b", "s2c", "s2d", "s3a", "s3b", "s3c", "s4a"].map(f);
/** The 3 items left in AC-1, most severe first: S1, S3, S4. */
const LEFT3 = [f("s1a"), f("s3d"), f("s4b")];
const ESC3 = [
  { fingerprint: f("s1a"), reason: "s1" },
  { fingerprint: f("s4b"), reason: "no-precedent" },
  { fingerprint: f("s3d"), reason: "low-confidence" },
];
const REASON: Record<string, string> = { [f("s1a")]: "s1", [f("s4b")]: "no-precedent", [f("s3d")]: "low-confidence" };

const VALIDATE: PlanIn = { id: "validate", deps: ["audit"], output: "review-record", consumes: ["open"], may_set: ["confirmed", "dismissed"] };
const DEPUTY = (over: Record<string, unknown> = {}): PlanIn => ({
  id: "deputy",
  deps: ["validate"],
  output: "review-record",
  consumes: ["confirmed"],
  may_set: ["accepted", "deferred"],
  may_decide: ["S2", "S3", "S4"],
  ...over,
});
const DEB = (over: Record<string, unknown> = {}): PlanIn => ({
  id: "debrief",
  title: "Debrief",
  brief: "Debrief brief.",
  mode: "debrief",
  deps: ["validate", "deputy"],
  output: "review-record",
  consumes: ["confirmed"],
  may_set: ["accepted", "dismissed", "deferred"],
  when: { open: true },
  ...over,
});
const FILE: PlanIn = { id: "file", title: "File", brief: "File brief.", deps: ["debrief"], output: "review-record", consumes: ["accepted"], may_set: ["accepted"], sink: { topic: "ci" }, inputs: ["dispositions"] };
const LAND: PlanIn = { id: "land-rows", title: "Land rows", brief: "Land the rows (stub).", deps: ["file"] };
const RELAY = (o: { debrief?: Record<string, unknown>; deputy?: Record<string, unknown> } = {}): PlanIn[] => [AUDIT, VALIDATE, DEPUTY(o.deputy), DEB(o.debrief), FILE, LAND];
/** The local ids of a relay goal: the plan's steps and the goal's own `design` step. */
const PLAN_IDS = ["design", "audit", "validate", "deputy", "debrief", "file", "land-rows"];

const DEPUTY_AGENT = { key: "acme/deputy", hash: "aaaa1111".repeat(8) };

const SPLIT_SUMMARY = (n: number, m: number) => `split: ${n} decided, ${m} left to debrief-rest`;
const SPLIT_NOTE = (n: number, m: number, R: string, e: number, u: number, cause: string) => `split by the hub: ${n} decided, ${m} left to ${R} (${e} escalated, ${u} not decided; cause ${cause})`;

/** ann runs the audit (raising `items`) and the validator (confirming `confirm`, dismissing `dismiss`). */
async function auditValidate(G: Run, items: unknown[], confirm: string[], dismiss: string[] = []): Promise<void> {
  const s = k as Sk;
  await s.raise(G, items);
  await s.stageOk(s.ann, G.s("validate"), { assessment: "issues", dispositions: [...confirm.map((x) => disp(x, "confirmed")), ...dismiss.map((x) => disp(x, "dismissed"))] });
}

/** ann runs the deputy stage: accepts `accept`, lists `escalations` (when given), then `mesh_done` unless `done: false`. */
async function deputy(G: Run, accept: string[], o: { escalations?: unknown[]; done?: boolean; agent?: { key: string; hash?: string }; extra?: Record<string, unknown> } = {}) {
  const s = k as Sk;
  return s.stageOk(
    s.ann,
    G.s("deputy"),
    {
      assessment: "issues",
      dispositions: accept.map((x) => disp(x, "accepted")),
      ...(o.escalations ? { escalations: o.escalations } : {}),
      ...(o.agent ? { agent: o.agent } : {}),
      ...(o.extra ?? {}),
    },
    o.done === false ? { done: false } : {},
  );
}

/** AC-1's run up to the split: 11 raised and confirmed, the deputy accepts 8 and lists `escalations`. */
async function ac1(o: { escalations?: unknown[]; preset?: string } = {}): Promise<{ G: Run; D: string; R: string }> {
  const s = k as Sk;
  const G = await s.run({ steps: RELAY(), ...(o.preset ? { preset: o.preset } : {}) });
  await auditValidate(G, itemsOf(SEV11), ALL);
  s.tick();
  await deputy(G, ACC8, { escalations: o.escalations ?? ESC3 });
  return { G, D: G.s("debrief"), R: G.s("debrief-rest") };
}

// ---- reads -------------------------------------------------------------------------------------

/** `items` of debrief `D` in `who`'s `GET /v1/debriefs` entry (undefined when it is not listed). */
async function listed(D: string): Promise<Json | undefined> {
  const s = k as Sk;
  const res = await s.call(s.ann, "GET", "/v1/debriefs");
  expect(res.status, JSON.stringify(res.json)).toBe(200);
  return (res.json.debriefs as Json[]).find((x) => x.step === D);
}
async function preRead(id: string): Promise<Json> {
  const s = k as Sk;
  const res = await s.call(s.ann, "GET", `/v1/steps/${id}/debrief`);
  expect(res.status, JSON.stringify(res.json)).toBe(200);
  return res.json;
}
/** The fps of the `dispositions` input (artifact `items`) of a step's context; [] when absent. */
async function dispositionsInput(id: string): Promise<string[]> {
  const s = k as Sk;
  const res = await s.call(s.ann, "GET", `/v1/steps/${id}/context`);
  expect(res.status, JSON.stringify(res.json)).toBe(200);
  const ctx = res.json.context ?? res.json;
  const e = ((ctx.inputs ?? []) as Json[]).find((x) => x.artifact === "items");
  if (!e) return [];
  return ((JSON.parse(e.content as string).items ?? []) as Json[]).map((x) => x.fp as string).sort();
}
async function reviewsOf(id: string): Promise<Json[]> {
  const s = k as Sk;
  const res = await s.call(s.ann, "GET", `/v1/steps/${id}/reviews`);
  expect(res.status, JSON.stringify(res.json)).toBe(200);
  return res.json.reviews as Json[];
}
async function stepIds(G: string): Promise<string[]> {
  return (((await (k as Sk).goalView(G)).steps as Json[]).map((x) => x.id as string)).sort();
}
const ids = (G: string, locals: string[]) => locals.map((l) => `${G}.${l}`).sort();
async function goalState(G: string): Promise<string> {
  const v = await (k as Sk).goalView(G);
  return (v.goal?.state ?? v.state) as string;
}
/** The finding-step ids a sink stage placed (the `added` of its `goal.sunk` events), sorted. */
async function sunkBy(stepId: string): Promise<string[]> {
  const es = await (k as Sk).ev("goal.sunk", (e) => e.payload?.from === stepId);
  return es.flatMap((e) => [...((e.payload?.added ?? []) as string[]), ...((e.payload?.reopened ?? []) as string[])]).sort();
}
/** What a "writes nothing" assertion compares for goal `G`: its steps and its events by type. */
async function goalSnap(G: string): Promise<Json> {
  const s = k as Sk;
  const steps = ((await s.goalView(G)).steps as Json[]).map((x) => ({ id: x.id, state: x.state, updatedAt: x.updatedAt })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const counts: Record<string, number> = {};
  for (const e of await s.r.allEvents()) if (e.goal === G) counts[e.type] = (counts[e.type] ?? 0) + 1;
  return { steps, counts };
}
async function restartTick(): Promise<void> {
  const s = k as Sk;
  await s.w.stopHub();
  await s.w.startHubAgain();
  s.tick();
  await s.w.tick();
  await s.w.flush();
  // The daemon's link may have met the stopped hub (a test of the hub, not of the daemon): probe until it is back.
  for (let i = 0; i < 3 && s.ann.daemon.status().hub !== "ok"; i++) await s.ann.daemon.link?.flush({ probeNow: true });
}
async function features(): Promise<string[]> {
  const s = k as Sk;
  return (await s.call(s.ann, "GET", "/healthz")).json.features as string[];
}
const omit = (o: Json, key: string): Json => Object.fromEntries(Object.entries(o).filter(([x]) => x !== key));

/** The expected brief of R: D's brief, a blank line, the head line and one line per item left. */
function residualBrief(D: string, lines: string[]): string {
  return `Debrief brief.\n\nResidual of ${D}: the hub closed the decided part. Items left:\n${lines.join("\n")}`;
}
const escLine = (rule: string, reason: string) => `- ${f(rule)} [${SEV11[rule]}] T-${rule}: escalated by deputy: ${reason}`;
const undecidedLine = (rule: string) => `- ${f(rule)} [${SEV11[rule]}] T-${rule}: not decided`;
const copyBrief = (orig: string, origBrief: string, R: string, local: string) =>
  `${origBrief}\n\nResidual copy of ${orig}: work only on the items of ${R}. Where this brief names the step ${local}, use ${local}-rest; where it names another step that is copied, use that copy.`;

/** Checks of a split debrief `D` of goal `G` into `R` (n decided, m left, e escalated, cause). */
async function expectSplit(G: Run, o: { n: number; m: number; e: number; cause: string; fps: string[] }): Promise<void> {
  const s = k as Sk;
  const D = G.s("debrief");
  const R = G.s("debrief-rest");
  const d = await s.step(D);
  expect(d).toMatchObject({ state: "done", outcome: "done", summary: SPLIT_SUMMARY(o.n, o.m) });
  expect(d.split).toStrictEqual({ residual: R, decided: o.n, left: o.m, fps: o.fps, at: expect.any(Number) });
  const done = await s.ev("step.done", (e) => e.step === D);
  expect(done).toHaveLength(1);
  expect(done[0].user ?? undefined).toBeUndefined();
  expect(done[0].payload).toStrictEqual({ summary: SPLIT_SUMMARY(o.n, o.m), by: "hub", reason: "split", decided: o.n, left: o.m, residual: R, cause: o.cause });
  expect(await s.notes(D)).toContain(SPLIT_NOTE(o.n, o.m, R, o.e, o.m - o.e, o.cause));
  const sp = await s.ev("debrief.split", (e) => e.step === D);
  expect(sp).toHaveLength(1);
  expect(sp[0].goal).toBe(G.G);
  expect(sp[0].user ?? undefined).toBeUndefined();
  expect({ ...sp[0].payload, copies: [...(sp[0].payload.copies as string[])].sort() }).toStrictEqual({
    residual: R,
    copies: [G.s("file-rest"), G.s("land-rows-rest")].sort(),
    decided: o.n,
    left: o.m,
    escalated: o.e,
    cause: o.cause,
  });
  // It never carries reasons, titles or fingerprints.
  const text = JSON.stringify(sp[0].payload);
  for (const x of o.fps) expect(text).not.toContain(x);
  for (const r of Object.values(REASON)) expect(text).not.toContain(r);
  expect(text).not.toContain("T-s");
}

/** Checks of the residual tail of goal `G` after a split of the AC-1 run. */
async function expectTail(G: Run, fps: string[], escalated: { fp: string; reason: string }[]): Promise<void> {
  const s = k as Sk;
  const D = G.s("debrief");
  const R = G.s("debrief-rest");
  const d = await s.step(D);
  const r = await s.step(R);
  expect(r).toMatchObject({ state: "ready", fixCycles: 0, kind: d.kind, repo: d.repo, planVersion: d.planVersion, title: `Debrief (${fps.length} left)` });
  expect([...(r.deps as string[])].sort()).toStrictEqual([...(d.deps as string[])].sort());
  expect(r.policy).toStrictEqual(omit(d.policy as Json, "when"));
  expect(omit(r.residual as Json, "escalated")).toStrictEqual({ of: D, lineage: LIN(), fps });
  if (escalated.length === 0) expect(r.residual.escalated).toBeUndefined();
  else {
    const got = [...(r.residual.escalated as Json[])].sort((a, b) => String(a.fp).localeCompare(String(b.fp)));
    const want = escalated.map((x) => ({ ...x, step: G.s("deputy") })).sort((a, b) => a.fp.localeCompare(b.fp));
    expect(got).toStrictEqual(want);
  }
  // The copies: blocked, the original's fields, deps with D → R and each copied step → its copy.
  const file = await s.step(G.file);
  const land = await s.step(G.s("land-rows"));
  const fr = await s.step(G.s("file-rest"));
  const lr = await s.step(G.s("land-rows-rest"));
  expect(fr).toMatchObject({ state: "blocked", fixCycles: 0, kind: file.kind, repo: file.repo, planVersion: file.planVersion, title: file.title, deps: [R] });
  expect(fr.policy).toStrictEqual(file.policy);
  expect(fr.residual).toStrictEqual({ of: D, lineage: LIN(), fps, copies: G.file });
  expect(fr.brief).toBe(copyBrief(G.file, "File brief.", R, "file"));
  expect(lr).toMatchObject({ state: "blocked", fixCycles: 0, kind: land.kind, repo: land.repo, planVersion: land.planVersion, title: land.title, deps: [G.s("file-rest")] });
  expect(lr.policy ?? undefined).toStrictEqual(land.policy ?? undefined);
  expect(lr.residual).toStrictEqual({ of: D, lineage: LIN(), fps, copies: G.s("land-rows") });
  expect(lr.brief).toBe(copyBrief(G.s("land-rows"), "Land the rows (stub).", R, "land-rows"));
  expect(await stepIds(G.G)).toStrictEqual(ids(G.G, [...PLAN_IDS, "debrief-rest", "file-rest", "land-rows-rest"]));
  // R emits step.ready; a copy emits nothing until it is ready.
  expect(await s.ev("step.ready", (e) => e.step === R)).toHaveLength(1);
  expect(await s.ev("step.ready", (e) => e.step === G.s("file-rest"))).toHaveLength(0);
}

/** A debrief `D` that is not split: ready with `n` items, no split, no step added, no debrief.split, no note. */
async function expectUnsplit(G: Run, n: number, planIds: string[] = PLAN_IDS): Promise<void> {
  const s = k as Sk;
  const D = G.s("debrief");
  const d = await s.step(D);
  expect(d.state).toBe("ready");
  expect(d.split).toBeUndefined();
  expect((await listed(D))?.items).toBe(n);
  expect(await stepIds(G.G)).toStrictEqual(ids(G.G, planIds));
  expect(await s.ev("debrief.split")).toHaveLength(0);
  expect((await s.notes(D)).filter((x) => x.startsWith("split by the hub"))).toStrictEqual([]);
  expect(await s.ev("step.done", (e) => e.step === D)).toHaveLength(0);
}

// =================================================================================================

describe("RL-51 split a debrief when a decider decided only part of it", { timeout: 180_000 }, () => {
  it("RL-51 AC-1 8 decided, 3 escalated: the decided part closes, the 3 go to debrief-rest", async () => {
    k = await Sk.start();
    const { G, D, R } = await ac1();
    // The stage's record and its escalations.
    const rec = await k.ev("review.recorded", (e) => e.step === G.s("deputy"));
    expect(rec).toHaveLength(1);
    expect(rec[0].payload.escalations).toBe(3);
    const [stored] = await reviewsOf(G.s("deputy"));
    expect([...(stored.escalations as Json[])].sort((a, b) => String(a.fingerprint).localeCompare(String(b.fingerprint)))).toStrictEqual(
      [...ESC3].sort((a, b) => a.fingerprint.localeCompare(b.fingerprint)),
    );
    expect(stored.record.escalations).toBeUndefined();
    // The split of the debrief.
    await expectSplit(G, { n: 8, m: 3, e: 3, cause: "ready", fps: LEFT3 });
    await expectTail(
      G,
      LEFT3,
      LEFT3.map((x) => ({ fp: x, reason: REASON[x] as string })),
    );
    expect((await k.step(R)).brief).toBe(residualBrief(D, [escLine("s1a", "s1"), escLine("s3d", "low-confidence"), escLine("s4b", "no-precedent")]));
    // The skill tells a session how to find R: what it says is true of R (review N3).
    expect(MESH_DEBRIEF_SKILL).toContain('has `residualOf`, and its brief has a line that starts "Residual of"');
    expect((await k.step(R)).brief.split("\n").some((l: string) => l.startsWith(`Residual of ${D}:`))).toBe(true);
    // The reads.
    const v = await preRead(R);
    expect(v.residualOf).toBe(D);
    expect((v.items as Json[]).map((x) => x.fp).sort()).toStrictEqual([...LEFT3].sort());
    for (const x of v.items as Json[]) expect(x.escalation, x.fp).toStrictEqual({ reason: REASON[x.fp], step: G.s("deputy") });
    expect((await preRead(D)).split).toMatchObject({ residual: R, decided: 8, left: 3 });
    expect(await listed(R)).toMatchObject({ step: R, residualOf: D, items: 3, source: { kind: "residual" } });
    expect(await listed(D)).toBeUndefined();
    // The decided part runs with no person.
    expect((await k.step(G.file)).state).toBe("ready");
    expect(await dispositionsInput(G.file)).toStrictEqual([...ACC8].sort());
    await k.file(G, ACC8.map((x) => acc(x)));
    const CG = await k.CG();
    expect(await sunkBy(G.file)).toStrictEqual(ACC8.map((x) => k?.fs(CG, x) as string).sort());
    expect((await k.step(G.s("land-rows"))).state).toBe("ready");
    await k.doStep(k.ann, G.s("land-rows"));
    expect((await k.step(G.s("land-rows"))).state).toBe("done");
    expect(await goalState(G.G)).not.toBe("done");
    expect((await k.step(G.s("file-rest"))).state).toBe("blocked");
    expect((await k.step(G.s("land-rows-rest"))).state).toBe("blocked");
    expect(await features()).toContain("debrief-split");
  });

  it("RL-51 AC-1b 2 escalated and 1 not decided", async () => {
    k = await Sk.start();
    const ESC2 = ESC3.filter((x) => x.fingerprint !== f("s3d"));
    const { G, D, R } = await ac1({ escalations: ESC2 });
    await expectSplit(G, { n: 8, m: 3, e: 2, cause: "ready", fps: LEFT3 });
    await expectTail(G, LEFT3, [
      { fp: f("s1a"), reason: "s1" },
      { fp: f("s4b"), reason: "no-precedent" },
    ]);
    expect((await k.step(R)).brief).toBe(residualBrief(D, [escLine("s1a", "s1"), undecidedLine("s3d"), escLine("s4b", "no-precedent")]));
    const v = await preRead(R);
    expect(v.residualOf).toBe(D);
    expect(v.items as Json[]).toHaveLength(3);
    const byFp = new Map((v.items as Json[]).map((x) => [x.fp as string, x] as const));
    expect(byFp.get(f("s1a"))?.escalation).toStrictEqual({ reason: "s1", step: G.s("deputy") });
    expect(byFp.get(f("s4b"))?.escalation).toStrictEqual({ reason: "no-precedent", step: G.s("deputy") });
    expect(byFp.get(f("s3d"))?.escalation).toBeUndefined();
  });

  it("RL-51 AC-2(a) the residual finishes: file-rest files only R's accepted item; the goal is done", async () => {
    k = await Sk.start();
    const { G, R } = await ac1();
    await k.file(G, ACC8.map((x) => acc(x)));
    await k.doStep(k.ann, G.s("land-rows"));
    expect(await goalState(G.G), "control: the goal waits on the residual tail").not.toBe("done");
    // The owner decides R: accepts 1, dismisses 2.
    k.tick();
    const pid = await k.hold(k.ann, R);
    // Accepted with no link: the filer (file-rest) files it. An accepted item with a link is filed already and is no filer's input.
    await k.toolOk(k.ann, pid, "mesh_dispose", { fingerprint: f("s4b"), disposition: "accepted", reason: "R-s4b", answer: "ANS-s4b" });
    for (const r of ["s1a", "s3d"]) await k.toolOk(k.ann, pid, "mesh_dispose", { fingerprint: f(r), disposition: "dismissed", reason: `R-${r}`, answer: `ANS-${r}` });
    await k.toolOk(k.ann, pid, "mesh_review", recArgs({ assessment: "clean" }));
    await k.toolOk(k.ann, pid, "mesh_done", { outcome: "done", summary: "debriefed" });
    expect((await k.step(R)).state).toBe("done");
    expect((await k.step(G.s("file-rest"))).state).toBe("ready");
    expect(await dispositionsInput(G.s("file-rest"))).toStrictEqual([f("s4b")]);
    await k.file(G, [acc(f("s4b"))], { stage: "file-rest" });
    const CG = await k.CG();
    expect(await sunkBy(G.s("file-rest"))).toStrictEqual([k.fs(CG, f("s4b"))]);
    expect((await k.step(G.s("land-rows-rest"))).state).toBe("ready");
    await k.doStep(k.ann, G.s("land-rows-rest"));
    expect(await goalState(G.G)).toBe("done");
    expect(await k.ev("goal.done", (e) => e.goal === G.G)).toHaveLength(1);
  });

  it("RL-51 AC-2(b) the person decides R before file records: each item is filed by one step only", async () => {
    k = await Sk.start();
    const { G, R } = await ac1();
    expect((await k.step(G.file)).state).toBe("ready");
    // The owner accepts 1 item in R while file is ready (no link: file-rest files it).
    k.tick();
    const pid = await k.hold(k.ann, R);
    await k.toolOk(k.ann, pid, "mesh_dispose", { fingerprint: f("s4b"), disposition: "accepted", reason: "R-s4b", answer: "ANS-s4b" });
    await k.toolOk(k.ann, pid, "mesh_review", recArgs({ assessment: "clean" }));
    await k.toolOk(k.ann, pid, "mesh_done", { outcome: "done", summary: "debriefed" });
    expect((await k.step(R)).state).toBe("done");
    expect((await k.item(f("s4b"))).state, "control: R's item is accepted").toBe("accepted");
    // file still sees only the decided part.
    expect(await dispositionsInput(G.file)).toStrictEqual([...ACC8].sort());
    const c = await k.r.act(k.ann, G.file, "claim", {});
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    const evBefore = (await k.r.allEvents()).length;
    const histBefore = ((await k.item(f("s4b"))).history as Json[]).length;
    const bad = await k.call(k.ann, "POST", `/v1/steps/${G.file}/review`, recArgs({ assessment: "clean", dispositions: [...ACC8, f("s4b")].map((x) => acc(x)) }));
    expect(bad.status, JSON.stringify(bad.json)).toBe(422);
    expect(JSON.stringify(bad.json.details)).toContain(f("s4b"));
    expect((await k.r.allEvents()).length).toBe(evBefore);
    expect(await reviewsOf(G.file)).toStrictEqual([]);
    expect(((await k.item(f("s4b"))).history as Json[]).length).toBe(histBefore);
    // The record of the 8, then done: the sink places 8 items, none of R's.
    const good = await k.call(k.ann, "POST", `/v1/steps/${G.file}/review`, recArgs({ assessment: "clean", dispositions: ACC8.map((x) => acc(x)) }));
    expect(good.status, JSON.stringify(good.json)).toBe(201);
    const d = await k.r.act(k.ann, G.file, "done", { outcome: "done", summary: "filed" });
    expect(d.status, JSON.stringify(d.json)).toBe(200);
    await k.w.flush();
    const CG = await k.CG();
    const byFile = await sunkBy(G.file);
    expect(byFile).toStrictEqual(ACC8.map((x) => k?.fs(CG, x) as string).sort());
    expect(byFile).not.toContain(k.fs(CG, f("s4b")));
    // file-rest places only R's item.
    expect((await k.step(G.s("file-rest"))).state).toBe("ready");
    expect(await dispositionsInput(G.s("file-rest"))).toStrictEqual([f("s4b")]);
    await k.file(G, [acc(f("s4b"))], { stage: "file-rest" });
    const byRest = await sunkBy(G.s("file-rest"));
    expect(byRest).toStrictEqual([k.fs(CG, f("s4b"))]);
    // Each item is placed once.
    const all = [...byFile, ...byRest];
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(9);
  });

  it("RL-51 AC-2(c) the person finishes R before file records: file-rest works only on R's items (REQ-SPL-9)", async () => {
    k = await Sk.start();
    const { G, R } = await ac1();
    expect((await k.step(G.file)).state).toBe("ready");
    // The owner accepts 1 item in R (no link) and finishes R while file is still ready.
    k.tick();
    const pid = await k.hold(k.ann, R);
    await k.toolOk(k.ann, pid, "mesh_dispose", { fingerprint: f("s4b"), disposition: "accepted", reason: "R-s4b", answer: "ANS-s4b" });
    await k.toolOk(k.ann, pid, "mesh_review", recArgs({ assessment: "clean" }));
    await k.toolOk(k.ann, pid, "mesh_done", { outcome: "done", summary: "debriefed" });
    expect((await k.step(R)).state).toBe("done");
    // file-rest depends only on R, so it is ready first. Its deps reach no step with `split`:
    // only its `residual.fps` keep it off the decided part.
    expect((await k.step(G.file)).state, "control: file did not record").toBe("ready");
    const FR = G.s("file-rest");
    expect((await k.step(FR)).state).toBe("ready");
    expect(await dispositionsInput(FR)).toStrictEqual([f("s4b")]);
    // A record of file-rest with an item of the decided part is refused, and nothing is written.
    const c = await k.r.act(k.ann, FR, "claim", {});
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    const evBefore = (await k.r.allEvents()).length;
    const bad = await k.call(k.ann, "POST", `/v1/steps/${FR}/review`, recArgs({ assessment: "clean", dispositions: [acc(f("s4b")), acc(ACC8[0] as string)] }));
    expect(bad.status, JSON.stringify(bad.json)).toBe(422);
    expect(JSON.stringify(bad.json.details)).toContain(ACC8[0]);
    expect((await k.r.allEvents()).length).toBe(evBefore);
    expect(await reviewsOf(FR)).toStrictEqual([]);
    // The record of R's item, then done: file-rest places it only.
    const good = await k.call(k.ann, "POST", `/v1/steps/${FR}/review`, recArgs({ assessment: "clean", dispositions: [acc(f("s4b"))] }));
    expect(good.status, JSON.stringify(good.json)).toBe(201);
    const d = await k.r.act(k.ann, FR, "done", { outcome: "done", summary: "filed" });
    expect(d.status, JSON.stringify(d.json)).toBe(200);
    await k.w.flush();
    const CG = await k.CG();
    expect(await sunkBy(FR)).toStrictEqual([k.fs(CG, f("s4b"))]);
    // file still sees the 8 items of the decided part.
    expect(await dispositionsInput(G.file)).toStrictEqual([...ACC8].sort());
  });

  it("RL-51 AC-3 all decided closes as today: skipped by when, or closed by RL-42 with cause ready", async () => {
    k = await Sk.start();
    const items = itemsOf(SEV11_NO_S1);
    const all = Object.keys(SEV11_NO_S1).map(f);
    // (a) with when: skipped, no residual.
    const Ga = await k.run({ steps: RELAY() });
    await auditValidate(Ga, items, all);
    k.tick();
    await deputy(Ga, all);
    expect((await k.step(Ga.s("debrief"))).state).toBe("skipped");
    expect(await k.maybeStep(Ga.s("debrief-rest"))).toBeUndefined();
    expect(await k.ev("debrief.split")).toHaveLength(0);
    // (b) no when: RL-42 closes it at once, cause ready.
    k.tick();
    const Gb = await k.run({ steps: RELAY({ debrief: { when: undefined } }), preset: "relay2" });
    await auditValidate(Gb, items, all);
    k.tick();
    await deputy(Gb, all);
    const D = Gb.s("debrief");
    const SUMMARY = "auto-closed: no items left to decide (11 decided elsewhere)";
    expect(await k.step(D)).toMatchObject({ state: "done", outcome: "done", summary: SUMMARY });
    const done = await k.ev("step.done", (e) => e.step === D);
    expect(done).toHaveLength(1);
    expect(done[0].user ?? undefined).toBeUndefined();
    expect(done[0].payload).toStrictEqual({ summary: SUMMARY, by: "hub", reason: "auto-closed", decided: 11, cause: "ready" });
    expect(await k.notes(D)).toContain("auto-closed by the hub: no items left to decide (11 decided elsewhere; cause ready)");
    expect(await k.maybeStep(Gb.s("debrief-rest"))).toBeUndefined();
    expect((await k.step(D)).split).toBeUndefined();
    expect(await k.ev("debrief.split")).toHaveLength(0);
  });

  it("RL-51 AC-4(a1) the observe variant: debrief deps validate only, deputy with no may_set", async () => {
    k = await Sk.start();
    const G = await k.run({ steps: [AUDIT, VALIDATE, DEPUTY({ may_set: undefined, may_decide: undefined }), DEB({ deps: ["validate"] }), FILE, LAND] });
    await auditValidate(G, itemsOf(SEV11), ALL);
    k.tick();
    await deputy(G, []);
    await expectUnsplit(G, 11);
    expect(await features(), "the hub has the split").toContain("debrief-split");
  });

  it("RL-51 AC-4(a2) deputy in the debrief's deps with no may_set", async () => {
    k = await Sk.start();
    const G = await k.run({ steps: RELAY({ deputy: { may_set: undefined, may_decide: undefined } }) });
    await auditValidate(G, itemsOf(SEV11), ALL);
    k.tick();
    await deputy(G, []);
    await expectUnsplit(G, 11);
    expect(await features(), "the hub has the split").toContain("debrief-split");
  });

  it("RL-51 AC-4(b) a decider that escalates all 11 changes nothing", async () => {
    k = await Sk.start();
    const G = await k.run({ steps: RELAY() });
    await auditValidate(G, itemsOf(SEV11), ALL);
    k.tick();
    await deputy(G, [], { escalations: ALL.map((x) => ({ fingerprint: x, reason: "low-confidence" })) });
    expect((await k.ev("review.recorded", (e) => e.step === G.s("deputy")))[0]?.payload.escalations).toBe(11);
    await expectUnsplit(G, 11);
  });

  it("RL-51 AC-4(c) a suspended decider's 8 dispositions change nothing", async () => {
    k = await Sk.start();
    const sus = await k.call(k.ann, "POST", "/v1/deciders/suspend", { key: DEPUTY_AGENT.key, reason: "kill switch" });
    expect(sus.status, JSON.stringify(sus.json)).toBe(201);
    // A headless deputy: its record's decider is the agent key (RL-31).
    const G = await k.run({ steps: RELAY({ deputy: { mode: "headless", agent: "deputy" } }) });
    await auditValidate(G, itemsOf(SEV11), ALL);
    k.tick();
    // The record names its decider (an agent key), so it goes to the route, as a headless run's daemon sends it.
    expect((await k.r.act(k.ann, G.s("deputy"), "claim", {})).status).toBe(200);
    const res = await k.call(k.ann, "POST", `/v1/steps/${G.s("deputy")}/review`, recArgs({ assessment: "issues", dispositions: ACC8.map((x) => disp(x, "accepted")), agent: DEPUTY_AGENT }));
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect((await k.r.act(k.ann, G.s("deputy"), "done", { outcome: "done", summary: "ok" })).status).toBe(200);
    await k.w.flush();
    expect((await k.ev("review.recorded", (e) => e.step === G.s("deputy")))[0]?.payload.suspended, "control: the decider is suspended").toBe(true);
    await expectUnsplit(G, 11);
    expect(await features(), "the hub has the split").toContain("debrief-split");
  });

  it("RL-51 AC-4(d) a plan with no decider stage", async () => {
    k = await Sk.start();
    const G = await k.run({ steps: [AUDIT, VALIDATE, DEB({ deps: ["validate"] }), FILE, LAND] });
    await auditValidate(G, itemsOf(SEV11), ALL.filter((x) => x !== f("s4a") && x !== f("s4b")), [f("s4a"), f("s4b")]);
    await expectUnsplit(G, 9, ["design", "audit", "validate", "debrief", "file", "land-rows"]);
    expect(await features(), "the hub has the split").toContain("debrief-split");
  });

  it("RL-51 AC-5 idempotent: a restart and a hold-release of R write nothing", async () => {
    k = await Sk.start();
    const { G, R } = await ac1();
    expect((await k.step(R)).state, "control: split").toBe("ready");
    const before = await goalSnap(G.G);
    await restartTick();
    expect(await goalSnap(G.G)).toStrictEqual(before);
    // The owner holds and releases R with no decision: R has `residual`, so it is never split.
    k.tick();
    await k.hold(k.ann, R);
    await k.release(k.ann, R);
    const r = await k.step(R);
    expect(r.state).toBe("ready");
    expect(r.split).toBeUndefined();
    expect(await stepIds(G.G)).toStrictEqual(ids(G.G, [...PLAN_IDS, "debrief-rest", "file-rest", "land-rows-rest"]));
    expect(await k.ev("debrief.split")).toHaveLength(1);
    expect(await k.ev("step.done", (e) => e.step === R)).toHaveLength(0);
    const after = await goalSnap(G.G);
    await restartTick();
    expect(await goalSnap(G.G)).toStrictEqual(after);
  });

  it("RL-51 AC-5 a plan that already has a step debrief-rest leaves debrief ready with no write", async () => {
    k = await Sk.start();
    const taken: PlanIn = { id: "debrief-rest", title: "Taken", brief: "b", deps: ["audit"] };
    const G = await k.run({ steps: [...RELAY(), taken] });
    await auditValidate(G, itemsOf(SEV11), ALL);
    k.tick();
    await deputy(G, ACC8, { escalations: ESC3 });
    expect((await k.ev("review.recorded", (e) => e.step === G.s("deputy")))[0]?.payload.escalations, "control: the escalations are stored").toBe(3);
    await expectUnsplit(G, 3, [...PLAN_IDS, "debrief-rest"]);
    expect((await k.step(G.s("debrief-rest"))).residual).toBeUndefined();
  });

  it("RL-51 REQ-SPL-4 a validator is never a decider stage: its dismissals change nothing (review N1)", async () => {
    k = await Sk.start();
    // The debrief consumes open and confirmed, so its consumes meet the validator's (open). The
    // validator's may_set has no accepted or deferred: it is not a decider stage.
    const G = await k.run({ steps: [AUDIT, VALIDATE, DEB({ deps: ["validate"], consumes: ["open", "confirmed"] }), FILE, LAND] });
    await auditValidate(G, itemsOf(SEV11), ALL.filter((x) => x !== f("s4a") && x !== f("s4b")), [f("s4a"), f("s4b")]);
    await expectUnsplit(G, 9, ["design", "audit", "validate", "debrief", "file", "land-rows"]);
  });

  it("RL-51 REQ-SPL-4 a step with residual is never split, even with an item a decider decided (review N1)", async () => {
    k = await Sk.start();
    const { G, R } = await ac1();
    // AC-5 cannot reach this guard: every item of R is left. Here R's set also has an item of the
    // decided part (written in the store), so the other checks of the rule would split R.
    const r = await k.step(R);
    await k.patchStep(R, { residual: { ...(r.residual as Json), fps: [...LEFT3, ACC8[0]] } });
    k.tick();
    await k.hold(k.ann, R);
    await k.release(k.ann, R);
    const after = await k.step(R);
    expect(after.state).toBe("ready");
    expect(after.split).toBeUndefined();
    expect(await k.maybeStep(`${R}-rest`)).toBeUndefined();
    expect(await k.ev("debrief.split")).toHaveLength(1);
    expect(await stepIds(G.G)).toStrictEqual(ids(G.G, [...PLAN_IDS, "debrief-rest", "file-rest", "land-rows-rest"]));
  });

  it("RL-51 REQ-SPL-9 R's debrief set is residual.fps: an item of the decided part confirmed again is not in R (review N1)", async () => {
    k = await Sk.start();
    const { R } = await ac1();
    // An item of the decided part goes back to confirmed (written in the store: no route reverts a stage decision).
    const row = await k.w.hubStore.getItem(LIN(), ACC8[0] as string);
    expect(row, "control: the item row").toBeDefined();
    await k.w.hubStore.saveItem({ ...(row as object), state: "confirmed" } as never);
    expect((await k.item(ACC8[0] as string)).state, "control: confirmed").toBe("confirmed");
    const v = await preRead(R);
    expect((v.items as Json[]).map((x) => x.fp).sort()).toStrictEqual([...LEFT3].sort());
    expect(await listed(R)).toMatchObject({ step: R, items: 3 });
  });

  it.each(["file", "file-rest"])("RL-51 REQ-SPL-9, -9a each sink places only its part; %s finishes first (review N1)", async (first) => {
    k = await Sk.start();
    const { G, R } = await ac1();
    // R's item is accepted with a link: a sink places it, and no filer has it as input.
    k.tick();
    await k.debriefAccept(k.ann, R, f("s4b"));
    expect((await k.step(R)).state).toBe("done");
    // file records the 8 with links (so a sink can place them) and finishes after or before file-rest.
    const FR = G.s("file-rest");
    expect((await k.r.act(k.ann, G.file, "claim", {})).status).toBe(200);
    const good = await k.call(k.ann, "POST", `/v1/steps/${G.file}/review`, recArgs({ assessment: "clean", dispositions: ACC8.map((x) => acc(x)) }));
    expect(good.status, JSON.stringify(good.json)).toBe(201);
    const finish = async (id: string) => {
      const s = k as Sk;
      if (id === FR) {
        expect((await s.r.act(s.ann, FR, "claim", {})).status).toBe(200);
        const rec = await s.call(s.ann, "POST", `/v1/steps/${FR}/review`, recArgs({ assessment: "clean" }));
        expect(rec.status, JSON.stringify(rec.json)).toBe(201);
      }
      const d = await s.r.act(s.ann, id, "done", { outcome: "done", summary: "filed" });
      expect(d.status, JSON.stringify(d.json)).toBe(200);
      await s.w.flush();
    };
    // The sink that runs first could place the other part's items; the second finds them placed.
    for (const id of first === "file" ? [G.file, FR] : [FR, G.file]) await finish(id);
    const CG = await k.CG();
    expect(await sunkBy(G.file)).toStrictEqual(ACC8.map((x) => k?.fs(CG, x) as string).sort());
    expect(await sunkBy(FR)).toStrictEqual([k.fs(CG, f("s4b"))]);
  });
});

// ---- AC-6: a debrief left ready before this release ---------------------------------------------

/**
 * A run whose debrief was left `ready` before this release: the deputy (a decider stage) accepted 8
 * and escalated nothing, and the debrief became ready with no split. The hub of this release would
 * split it at once, so its state is written directly in the store: the deputy `done`, the debrief
 * `ready`.
 */
async function preRelease(preset = "relay", debrief?: Record<string, unknown>): Promise<{ G: Run; D: string; R: string }> {
  const s = k as Sk;
  const G = await s.run({ steps: RELAY(debrief ? { debrief } : {}), preset });
  await auditValidate(G, itemsOf(SEV11), ALL);
  s.tick();
  await deputy(G, ACC8, { done: false });
  await s.patchStep(G.s("deputy"), { state: "done", outcome: "done", summary: "ok", holderUser: undefined, holderSid: undefined, holderMachine: undefined });
  await s.patchStep(G.s("debrief"), { state: "ready" });
  await s.w.flush();
  const D = G.s("debrief");
  expect((await s.step(D)).state, "control: ready, not split").toBe("ready");
  expect(await s.maybeStep(G.s("debrief-rest"))).toBeUndefined();
  return { G, D, R: G.s("debrief-rest") };
}

describe("RL-51 AC-6 held, decided here, backfill", { timeout: 180_000 }, () => {
  it("RL-51 AC-6(a) the first tick splits a debrief left ready before this release; a second tick writes nothing", async () => {
    k = await Sk.start();
    const { G, D, R } = await preRelease();
    await restartTick();
    await expectSplit(G, { n: 8, m: 3, e: 0, cause: "backfill", fps: LEFT3 });
    await expectTail(G, LEFT3, []);
    expect((await k.step(R)).brief).toBe(residualBrief(D, [undecidedLine("s1a"), undecidedLine("s3d"), undecidedLine("s4b")]));
    const before = await goalSnap(G.G);
    k.tick();
    await k.w.tick();
    await k.w.flush();
    expect(await goalSnap(G.G)).toStrictEqual(before);
  });

  it("RL-51 AC-6(b)(c) held: not split while held; decided here: never split; released with no decision: split, cause release", async () => {
    k = await Sk.start();
    const one = await preRelease("relay");
    const two = await preRelease("relay2");
    // Both are held before the first tick.
    const pid1 = await k.hold(k.ann, one.D);
    await k.hold(k.ann, two.D);
    await restartTick();
    for (const x of [one, two]) {
      const d = await k.step(x.D);
      expect(d.state).toBe("claimed");
      expect(d.split).toBeUndefined();
      expect(await k.maybeStep(x.R)).toBeUndefined();
    }
    // (b) The owner decides 1 item in the first and releases it: decided here, never split.
    k.tick();
    await k.toolOk(k.ann, pid1, "mesh_dispose", { fingerprint: f("s1a"), disposition: "dismissed", reason: "R-s1a", answer: "ANS-s1a" });
    await k.release(k.ann, one.D);
    expect((await k.step(one.D)).state).toBe("ready");
    expect((await k.step(one.D)).split).toBeUndefined();
    expect(await k.maybeStep(one.R)).toBeUndefined();
    // (c) The second is released with no decision: the release splits it.
    k.tick();
    await k.release(k.ann, two.D);
    const d2 = await k.step(two.D);
    expect(d2).toMatchObject({ state: "done", summary: SPLIT_SUMMARY(8, 3) });
    expect((await k.ev("step.done", (e) => e.step === two.D))[0]?.payload).toStrictEqual({ summary: SPLIT_SUMMARY(8, 3), by: "hub", reason: "split", decided: 8, left: 3, residual: two.R, cause: "release" });
    expect((await k.ev("debrief.split", (e) => e.step === two.D))[0]?.payload.cause).toBe("release");
    expect((await k.step(two.R)).state).toBe("ready");
    // A hub restart does not split the first (an item was decided here).
    await restartTick();
    expect((await k.step(one.D)).state).toBe("ready");
    expect((await k.step(one.D)).split).toBeUndefined();
    expect(await k.maybeStep(one.R)).toBeUndefined();
    expect(await k.ev("debrief.split", (e) => e.step === one.D)).toHaveLength(0);
  });

  it("RL-51 REQ-SPL-5 R gets D's overdue: no second debrief.overdue for a level D reached (review N1)", async () => {
    k = await Sk.start();
    const { D, R } = await preRelease("relay", { sla: "2h" });
    await k.hold(k.ann, D);
    await restartTick();
    // D breaches its SLA while it is held.
    k.tick(3 * 3_600_000);
    await k.w.tick();
    await k.w.flush();
    const overdue = () => k?.ev("debrief.overdue", (e) => e.payload?.to === "assignee") as Promise<Json[]>;
    expect((await overdue()).map((e) => e.step), "control: D is overdue").toStrictEqual([D]);
    expect((await k.step(D)).overdue?.assigneeAt).toBeDefined();
    // The release splits D; R has D's SLA clock and D's overdue, so the tick emits nothing new.
    k.tick();
    await k.release(k.ann, D);
    expect((await k.step(D)).state).toBe("done");
    expect((await k.step(R)).overdue).toStrictEqual((await k.step(D)).overdue);
    k.tick();
    await k.w.tick();
    await k.w.flush();
    expect((await overdue()).map((e) => e.step)).toStrictEqual([D]);
  });
});

// ---- AC-7: escalations checked ------------------------------------------------------------------

describe("RL-51 AC-7 escalations checked", { timeout: 120_000 }, () => {
  it("RL-51 AC-7 refused with 422 and nothing written; an empty list is stored with no key", async () => {
    k = await Sk.start();
    const s = k;
    const G = await s.run({ steps: RELAY() });
    const items = itemsOf(SEV11);
    const post = (id: string, body: Record<string, unknown>) => s.call(s.ann, "POST", `/v1/steps/${id}/review`, recArgs(body));
    const nothingWritten = async (id: string, fn: () => Promise<void>) => {
      const ev = (await s.r.allEvents()).length;
      const rv = (await reviewsOf(id)).length;
      await fn();
      expect((await s.r.allEvents()).length, `no event for ${id}`).toBe(ev);
      expect((await reviewsOf(id)).length, `no record for ${id}`).toBe(rv);
    };
    const refused = async (id: string, body: Record<string, unknown>, problem: string) => {
      await nothingWritten(id, async () => {
        const res = await post(id, body);
        expect(res.status, JSON.stringify(res.json)).toBe(422);
        expect(res.json.details).toContain(problem);
      });
    };
    // A raising record.
    expect((await s.r.act(s.ann, G.audit, "claim", {})).status).toBe(200);
    await refused(G.audit, { assessment: "issues", items, escalations: [{ fingerprint: f("s1a"), reason: "s1" }] }, `escalations need consumes; ${G.audit} raises items`);
    // Posted to the route (no daemon), so the keys carry the recorded rule `other:<rule>`: the fps are then `fpR(rule)`.
    const recorded = items.map((i) => ({ ...i, key: { ...i.key, rule: `other:${i.key.rule}` } }));
    expect((await post(G.audit, { assessment: "issues", items: recorded })).status).toBe(201);
    expect((await s.r.act(s.ann, G.audit, "done", { outcome: "done", summary: "ok" })).status).toBe(200);
    await s.w.flush();
    // A stage's record: an fp not in the consumed set, an fp listed twice, an fp that also has a disposition.
    expect((await s.r.act(s.ann, G.s("validate"), "claim", {})).status).toBe(200);
    const NOFP = fpR("not-raised");
    await refused(G.s("validate"), { escalations: [{ fingerprint: NOFP, reason: "x" }] }, `escalation of ${NOFP}: no item ${NOFP} in the record of ${G.audit}`);
    await refused(
      G.s("validate"),
      {
        escalations: [
          { fingerprint: f("s2a"), reason: "x" },
          { fingerprint: f("s2a"), reason: "y" },
        ],
      },
      `escalation of ${f("s2a")}: listed twice`,
    );
    await refused(G.s("validate"), { dispositions: [disp(f("s2a"), "confirmed")], escalations: [{ fingerprint: f("s2a"), reason: "x" }] }, `escalation of ${f("s2a")}: it also has a disposition`);
    // An empty list: stored with no escalations key.
    const ok = await post(G.s("validate"), { assessment: "issues", dispositions: ALL.map((x) => disp(x, "confirmed")), escalations: [] });
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    const [rv] = await reviewsOf(G.s("validate"));
    expect("escalations" in rv).toBe(false);
    expect("escalations" in rv.record).toBe(false);
    expect("escalations" in ((await s.ev("review.recorded", (e) => e.step === G.s("validate")))[0]?.payload ?? {})).toBe(false);
    // A debrief's record.
    const G2 = await s.run({ steps: [AUDIT, { id: "debrief", mode: "debrief", deps: ["audit"], output: "review-record", consumes: ["open"], may_set: ["dismissed"] }], preset: "relay2" });
    await s.raise(G2, [items[1]]);
    expect((await s.r.act(s.ann, G2.s("debrief"), "claim", {})).status).toBe(200);
    await refused(G2.s("debrief"), { assessment: "clean", escalations: [{ fingerprint: f("s2a"), reason: "x" }] }, `escalations are for a stage; ${G2.s("debrief")} is a debrief`);
  });
});

// ---- AC-8: supersede ----------------------------------------------------------------------------

/** A pulse relay: headless audit → validate → deputy (a decider) → debrief (deps validate, deputy). */
const PULSE_TEXT = `description: Audit, validate, deputy, debrief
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
    may_set: [confirmed, dismissed]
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
    may_set: [accepted, deferred]
    may_decide: [S2, S3, S4]
    title: Deputy
    brief: Deputy.
  - id: debrief
    kind: review
    repo: "{repo}"
    deps: [validate, deputy]
    mode: debrief
    output: review-record
    consumes: [confirmed]
    may_set: [accepted, dismissed, deferred]
    title: Debrief
    brief: Debrief.
`;

describe("RL-51 AC-8 supersede", { timeout: 120_000 }, () => {
  it("RL-51 AC-8 the next fire carries R's items with the step key of D", async () => {
    const s = await start();
    ck = s.k;
    const { pk } = s;
    const [A, B, C, E] = ["A", "B", "C", "E"].map((x) => fpOf(x));
    const its = ["A", "B", "C", "E"].map((x) => item(x, { severity: x === "A" ? "S2" : "S3" }));
    await pk.pulseOk("ann", relayPulse({ overlap: "supersede" }, PULSE_TEXT, "relay-split"));
    await pk.tickAt(T0);
    const G1 = (await pk.slotOf("p-1", iso(T0))).goal as string;
    const lineage = await auditAndValidate(ck, G1, its, [A, B, C, E].map((x) => ({ fingerprint: x, disposition: "confirmed", reason: "real" })));
    await record(ck, `${G1}.deputy`, { dispositions: [{ fingerprint: A, disposition: "accepted", reason: "fix it" }], agent: DEPUTY_AGENT });
    const R = `${G1}.debrief-rest`;
    const res = await ck.r.call(ck.c.ann, "GET", `/v1/steps/${R}`);
    expect(res.status, `the split added ${R}: ${JSON.stringify(res.json)}`).toBe(200);
    expect(res.json.context.step.state).toBe("ready");
    // The next fire supersedes G1: the carry has D's local id and R's 3 fps.
    await pk.tickAt(T0 + 86_400_000);
    const s2 = await pk.slotOf("p-1", iso(T0 + 86_400_000));
    expect(s2.superseded).toStrictEqual([G1]);
    expect(s2.carry).toStrictEqual([{ step: "debrief", lineage, fps: [B, C, E].sort() }]);
    const G2 = s2.goal as string;
    await auditAndValidate(ck, G2, [], [], "partial");
    expect(((await debriefView(ck, `${G2}.debrief`)).items as Json[]).map((i) => i.fp).sort()).toStrictEqual([B, C, E].sort());
  });

  it("RL-51 REQ-SPL-4 more than 500 items left: the debrief is not split (review N2)", async () => {
    const s = await start();
    ck = s.k;
    const { pk } = s;
    const OLD = Array.from({ length: 500 }, (_, i) => `old${String(i).padStart(3, "0")}`);
    await pk.pulseOk("ann", relayPulse({ overlap: "supersede" }, PULSE_TEXT, "relay-split"));
    // Fire 1: 500 items confirmed; the deputy decides none, so the debrief is not split.
    await pk.tickAt(T0);
    const G1 = (await pk.slotOf("p-1", iso(T0))).goal as string;
    await auditAndValidate(
      ck,
      G1,
      OLD.map((x) => item(x, { severity: "S3" })),
      OLD.map((x) => ({ fingerprint: fpOf(x), disposition: "confirmed", reason: "real" })),
    );
    await record(ck, `${G1}.deputy`, { agent: DEPUTY_AGENT });
    expect((await ck.r.call(ck.c.ann, "GET", `/v1/steps/${G1}.debrief-rest`)).status, "control: no split in fire 1").toBe(404);
    // Fire 2 carries the 500 and adds 2; the deputy accepts 1, so 501 are left.
    await pk.tickAt(T0 + 86_400_000);
    const s2 = await pk.slotOf("p-1", iso(T0 + 86_400_000));
    expect((s2.carry as Json[])[0]?.fps).toHaveLength(500);
    const G2 = s2.goal as string;
    const [X, Y] = ["new1", "new2"].map((x) => fpOf(x));
    await auditAndValidate(
      ck,
      G2,
      ["new1", "new2"].map((x) => item(x, { severity: "S3" })),
      [X, Y].map((x) => ({ fingerprint: x, disposition: "confirmed", reason: "real" })),
      "partial",
    );
    await record(ck, `${G2}.deputy`, { dispositions: [{ fingerprint: X, disposition: "accepted", reason: "fix it" }], agent: DEPUTY_AGENT });
    const D = `${G2}.debrief`;
    const res = await ck.r.call(ck.c.ann, "GET", `/v1/steps/${D}`);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json.context.step.state).toBe("ready");
    expect(res.json.context.step.split).toBeUndefined();
    expect((await ck.r.call(ck.c.ann, "GET", `/v1/steps/${D}-rest`)).status).toBe(404);
    expect(await events(ck, "debrief.split")).toHaveLength(0);
    expect(((await debriefView(ck, D)).items as Json[]).length).toBe(501);
  });
});

// ---- AC-10: redaction ---------------------------------------------------------------------------

describe("RL-51 AC-10 redaction", { timeout: 120_000 }, () => {
  it("RL-51 AC-10 an escalation reason with the daemon key is stored redacted and counted", async () => {
    k = await Sk.start();
    const G = await k.run({ steps: RELAY() });
    await auditValidate(G, itemsOf(SEV11), ALL);
    k.tick();
    const key = k.ann.config.key as string;
    const accept = ACC8.map((x, i) => (i === 0 ? disp(x, "accepted", { reason: `r ${key}` }) : disp(x, "accepted")));
    await deputy(G, [], { extra: { dispositions: accept }, escalations: [{ fingerprint: f("s1a"), reason: `s1 ${key}` }, ESC3[1], ESC3[2]] });
    const [rv] = await reviewsOf(G.s("deputy"));
    const esc = ((rv.escalations ?? []) as Json[]).find((x) => x.fingerprint === f("s1a"));
    expect(esc?.reason).toBe("s1 [REDACTED]");
    expect(JSON.stringify(rv)).not.toContain(key);
    // The record's redactions count is kept on its review artifact (StoredReview has no count).
    const art = (await k.r.artifactsOf(G.G, k.ann)).find((a) => a.id === rv.artifact);
    expect(art?.redactions).toBe(2);
  });
});

// ---- the store keeps the new fields (SQLite and Postgres) ---------------------------------------

const SPLIT_STEP = {
  id: "G1.debrief",
  goal: "G1",
  planVersion: 1,
  kind: "review",
  repo: "r",
  title: "Debrief",
  brief: "b",
  deps: ["G1.validate", "G1.deputy"],
  state: "done",
  fixCycles: 0,
  updatedAt: 5,
  split: { residual: "G1.debrief-rest", decided: 8, left: 3, fps: LEFT3, at: 5 },
};
const RESIDUAL_STEP = {
  id: "G1.debrief-rest",
  goal: "G1",
  planVersion: 1,
  kind: "review",
  repo: "r",
  title: "Debrief (3 left)",
  brief: "b",
  deps: ["G1.validate", "G1.deputy"],
  state: "ready",
  fixCycles: 0,
  updatedAt: 5,
  residual: { of: "G1.debrief", lineage: "relay|r|audit", fps: LEFT3, escalated: [{ fp: LEFT3[0], reason: "s1", step: "G1.deputy" }] },
};
const COPY_STEP = { ...RESIDUAL_STEP, id: "G1.file-rest", title: "File", state: "blocked", deps: ["G1.debrief-rest"], residual: { of: "G1.debrief", lineage: "relay|r|audit", fps: LEFT3, copies: "G1.file" } };
const REVIEW = {
  goal: "G1",
  step: "G1.deputy",
  round: 1,
  lineage: "relay|r|audit",
  raising: false,
  complete: true,
  record: { subject: {}, coverage: "complete", assessment: "issues", items: [], dispositions: [], summary: "s" },
  artifact: "A1",
  undeclaredRules: 0,
  decider: { kind: "person", user: "ann" },
  by: "ann",
  mediaType: "text/markdown",
  content: "c",
  redactions: 0,
  at: 5,
  escalations: ESC3,
};

async function roundTrip(store: HubStore): Promise<void> {
  await store.saveSteps([SPLIT_STEP, RESIDUAL_STEP, COPY_STEP] as never);
  expect(((await store.getStep(SPLIT_STEP.id)) as Json)?.split).toStrictEqual(SPLIT_STEP.split);
  expect(((await store.getStep(RESIDUAL_STEP.id)) as Json)?.residual).toStrictEqual(RESIDUAL_STEP.residual);
  expect(((await store.getStep(COPY_STEP.id)) as Json)?.residual).toStrictEqual(COPY_STEP.residual);
  await store.addReview(REVIEW as never);
  const got = (await store.getReview("G1.deputy", 1)) as Json;
  expect(got.escalations).toStrictEqual(ESC3);
  expect(got.record.escalations).toBeUndefined();
}

describe("RL-51 AC-1 the store keeps split, residual and escalations", { timeout: 60_000 }, () => {
  it("RL-51 AC-1 store round trip (SQLite)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rl51-"));
    dirs.push(dir);
    const store = await HubStore.open(join(dir, "hub.db"));
    try {
      await roundTrip(store);
    } finally {
      await store.close();
    }
  });

  it.skipIf(!PG_URL)("RL-51 AC-1 store round trip (Postgres)", async () => {
    const store = await HubStore.open(await pgdb.fresh());
    try {
      await roundTrip(store);
    } finally {
      await store.close();
    }
  });
});

