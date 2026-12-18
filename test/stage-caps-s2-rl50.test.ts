// RL-50 AC-3 to AC-10: a Deputy stage may decide S2 items under `may_decide`; S1 always waits for a
// person (the S1 floor of a severity-capped stage that an agent decides), on the review route and on
// the remote route, at plan time and in the preset check; the feature `stage-caps-s2`
// (docs/specs/RL-50.md, REQ-S2-1 to REQ-S2-5). World: the RL-31 deputy relay. The audit raises I1 (S3),
// I2 (S2), I3 (S1); validate confirms them; the headless stage `deputy` (agent acme/deputy) consumes
// `confirmed`. AC-6 adds the interactive stage `triage`. Steps by id, items by fingerprint.
//
// No Postgres leg: RL-50 adds no stored field, table or store method (spec: Migration none).

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { HUB_FEATURES } from "../src/protocol/index.ts";
import { acc, dayOf, def, DEPUTY, dis, Dk, HOUR, I1, I2, I3, REPO, relayText, type Json, type RelayOpts, type Run } from "./helpers/deputy-kit.ts";
import { snap, T0 } from "./helpers/pulse-kit.ts";

let v: Dk | undefined;
afterEach(async () => {
  await v?.stop();
  v = undefined;
});

const L3 = ["may_set: [accepted, deferred]", "may_decide: [S2, S3, S4]", "max_defer_days: 14"];
const L4 = ["may_set: [accepted, deferred, dismissed]", "may_decide: [S2, S3, S4]"];
const S1_FLOOR = (fp: string, step: string) => `disposition of ${fp}: ${step} may not decide S1 items (S1 always waits for a person)`;
const NO_S1 = (id: string) => `step "${id}": may_decide on a headless step may not list S1 (S1 always waits for a person)`;

const TRIAGE = `  - id: triage
    kind: review
    repo: "{repo}"
    deps: [validate]
    output: review-record
    consumes: [confirmed]
    may_set: [accepted, deferred]
    may_decide: [S1, S2, S3, S4]
    title: Triage
    brief: Triage.
`;

/**
 * The relay text with the deputy's policy lines. `deputy` lines replace the relay's `may_set` when
 * they hold one. `triage` adds the interactive stage; `noDeputyGate` makes the review wait on
 * validate only (no deputy record is needed for the review to be ready).
 */
function text(o: RelayOpts & { triage?: boolean; noDeputyGate?: boolean } = {}): string {
  const own = o.deputy?.some((l) => l.startsWith("may_set:")) ?? false;
  let t = relayText({ ...o, deputy: (o.deputy ?? []).filter((l) => !l.startsWith("may_set:")) });
  if (own) {
    const set = o.deputy?.find((l) => l.startsWith("may_set:")) as string;
    t = t.replace("    agent: deputy\n    output: review-record\n    consumes: [confirmed]\n    may_set: [accepted, deferred, dismissed]\n", `    agent: deputy\n    output: review-record\n    consumes: [confirmed]\n    ${set}\n`);
  }
  if (o.triage) t = t.replace("  - id: review\n", `${TRIAGE}  - id: review\n`);
  if (o.noDeputyGate) t = t.replace("    deps: [deputy]\n    mode: debrief\n", "    deps: [validate]\n    mode: debrief\n");
  return t;
}

/** A pulse of ann on `text(o)`, fired and run to the ready deputy. */
async function world(o: Parameters<typeof text>[0] = {}, run: Parameters<Dk["run"]>[1] = {}): Promise<{ v: Dk; R: Run }> {
  v = await Dk.start();
  const p = await v.pk.pulseOk("ann", { preset: snap("deputy-relay", text(o)), params: { repo: REPO }, when: { every: "30d", at: T0 + 365 * 86_400_000 }, overlap: "allow" });
  expect(p.id).toBe("p-1");
  const R = await v.run("p-1", run);
  expect((await v.step(R.DE)).state, "control: the deputy is ready").toBe("ready");
  return { v, R };
}

const lastEntry = (x: Json) => (x.history as Json[]).at(-1) as Json;
const reviewsOf = async (v: Dk, id: string) => (await v.k.r.call(v.ann, "GET", `/v1/steps/${id}/reviews`)).json.reviews as Json[];
/** Write `may_decide` into the stored policy of `id` (plan validation refuses S1 on a headless step). */
async function storeMayDecide(v: Dk, id: string, may_decide: string[]): Promise<void> {
  const st = await v.w.hubStore.getStep(id);
  await v.patchStep(id, { policy: { ...(st?.policy ?? {}), may_decide } });
  expect((await v.w.hubStore.getStep(id))?.policy?.may_decide).toStrictEqual(may_decide);
}

describe("RL-50 AC-3 L3: S2 applied", { timeout: 120_000 }, () => {
  it("RL-50 AC-3 accept S2 and defer S3 under may_decide with S2", async () => {
    const { v, R } = await world({ deputy: L3 });
    // The same stage may not dismiss at L3.
    const bad = await v.submit(R.DE, [dis(I2)]);
    expect(bad.status, JSON.stringify(bad.json)).toBe(422);
    expect(bad.json.details).toStrictEqual([`disposition of ${I2}: ${R.DE} may not set dismissed (may_set: accepted, deferred)`]);
    const until = dayOf(v.w.clock, 7);
    const res = await v.submit(R.DE, [acc(I2), def(I1, until)], undefined, false);
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    const x2 = await v.item(I2);
    expect(x2.state).toBe("accepted");
    expect(lastEntry(x2)).toMatchObject({ kind: "disposition", via: "stage", decider: { kind: "agent", key: DEPUTY.key, hash: DEPUTY.hash }, from: "confirmed", to: "accepted" });
    const x1 = await v.item(I1);
    expect(x1).toMatchObject({ state: "deferred", until });
    expect(lastEntry(x1)).toMatchObject({ kind: "disposition", via: "stage", decider: { kind: "agent", key: DEPUTY.key }, from: "confirmed", to: "deferred" });
    expect(await v.openSet(R.RV)).toStrictEqual([I3]);
  });
});

describe("RL-50 AC-4 L4: S2 dismissed", { timeout: 120_000 }, () => {
  it("RL-50 AC-4 dismiss S2 under may_decide with S2", async () => {
    const { v, R } = await world({ deputy: L4 });
    const res = await v.submit(R.DE, [dis(I2)]);
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect((await v.item(I2)).state).toBe("dismissed");
    expect(lastEntry(await v.item(I2))).toMatchObject({ via: "stage", decider: { kind: "agent", key: DEPUTY.key }, to: "dismissed" });
  });
});

describe("RL-50 AC-5 S2 without S2 in the list", { timeout: 120_000 }, () => {
  it("RL-50 AC-5 refused as today", async () => {
    const { v, R } = await world({ deputy: ["may_set: [accepted, deferred, dismissed]", "may_decide: [S3, S4]"] });
    await v.k.k.claim(v.ann, R.DE);
    const before = await v.snapshot(R.DE);
    const res = await v.submit(R.DE, [acc(I2), acc(I1)], undefined, false);
    expect(res.status, JSON.stringify(res.json)).toBe(422);
    expect(res.json.details).toStrictEqual([`disposition of ${I2}: ${R.DE} may not decide S2 items (may_decide: S3, S4)`]);
    expect(await v.snapshot(R.DE)).toStrictEqual(before);
    for (const f of [I1, I2, I3]) expect((await v.item(f)).state, f).toBe("confirmed");
    expect(await reviewsOf(v, R.DE)).toStrictEqual([]);
  });
});

describe("RL-50 AC-6 S1 refused", { timeout: 180_000 }, () => {
  it("RL-50 AC-6 an agent may not decide S1 under a list that holds S1", async () => {
    const { v, R } = await world({ deputy: L4 });
    await storeMayDecide(v, R.DE, ["S1", "S2", "S3", "S4"]);
    await v.k.k.claim(v.ann, R.DE);
    const before = await v.snapshot(R.DE);
    const res = await v.submit(R.DE, [acc(I3), acc(I2)], undefined, false);
    expect(res.status, JSON.stringify(res.json)).toBe(422);
    expect(res.json.details).toStrictEqual([S1_FLOOR(I3, R.DE)]);
    expect(await v.snapshot(R.DE)).toStrictEqual(before);
    for (const f of [I2, I3]) expect((await v.item(f)).state, f).toBe("confirmed");
    expect(await reviewsOf(v, R.DE)).toStrictEqual([]);
  });

  it("RL-50 AC-6 S1 not in the list keeps the list text", async () => {
    const { v, R } = await world({ deputy: L4 });
    const res = await v.submit(R.DE, [acc(I3)]);
    expect(res.status, JSON.stringify(res.json)).toBe(422);
    expect(res.json.details).toStrictEqual([`disposition of ${I3}: ${R.DE} may not decide S1 items (may_decide: S2, S3, S4)`]);
  });

  it("RL-50 AC-6 a person decider on the interactive stage triage decides S1", async () => {
    const { v, R } = await world({ deputy: L4, triage: true });
    const TR = `${R.G}.triage`;
    expect((await v.step(TR)).state, "control: triage is ready").toBe("ready");
    const res = await v.submit(TR, [acc(I3)]);
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    const x = await v.item(I3);
    expect(x.state).toBe("accepted");
    expect(lastEntry(x)).toMatchObject({ via: "stage", decider: { kind: "person", user: "ann" }, to: "accepted" });
  });

  it("RL-50 AC-6 triage held through an accepted headless offer by a print session is refused S1", async () => {
    const { v, R } = await world({ deputy: L4, triage: true });
    const TR = `${R.G}.triage`;
    // RL-21: a headless machine of ann, a service that assigns for ann, the run's own print session.
    const m = await v.pk.bare("ann", "ann-run", { headless: true });
    const named = await v.w.call(m.token, "POST", `/v1/machines/${m.machine}/name`, { nickname: "run" });
    expect(named.status, JSON.stringify(named.json)).toBe(200);
    const assigner = await v.w.hub.svc.serviceToken("assigner", ["goals:read", "steps:assign"]);
    const off = await v.w.call(assigner, "POST", `/v1/steps/${TR}/assign`, { to: "run", mode: "headless", profile: "read-only" }, { "x-mesh-on-behalf-of": "ann" });
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    const ok = await v.w.call(m.token, "POST", `/v1/steps/${TR}/accept`, {});
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    m.facts.sessions = [{ ...v.pk.idleSession("run-tr"), kind: "print", state: "working", step: TR }];
    await v.pk.sync(m);
    const c = await v.w.call(m.token, "POST", `/v1/steps/${TR}/claim`, { sid: "run-tr" });
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    const st = await v.step(TR);
    expect([st.offer?.state, st.offer?.mode, st.holderSid], "control: run-held").toStrictEqual(["accepted", "headless", "run-tr"]);
    const before = await v.snapshot(TR);
    const res = await v.w.call(m.token, "POST", `/v1/steps/${TR}/review`, { coverage: "complete", assessment: "issues", items: [], dispositions: [acc(I3)], summary: "s", agent: DEPUTY, sid: "run-tr" });
    expect(res.status, JSON.stringify(res.json)).toBe(422);
    expect(res.json.details).toStrictEqual([S1_FLOOR(I3, TR)]);
    expect(await v.snapshot(TR)).toStrictEqual(before);
    expect((await v.item(I3)).state).toBe("confirmed");
    expect(await reviewsOf(v, TR)).toStrictEqual([]);
  });
});

const ASSIGN = (mayDecide: string) => `description: assign
steps:
  - id: deputy
    kind: review
    repo: "{repo}"
    mode: headless
    agent: deputy
    decides_for: "{review_step}"
    may_set: [accepted, deferred]
    may_decide: ${mayDecide}
    title: Deputy
    brief: Decide.
`;

describe("RL-50 AC-7 the remote route", { timeout: 120_000 }, () => {
  it("RL-50 AC-7 decides_for applies S2 and refuses S1", async () => {
    v = await Dk.start();
    await v.pulse("ann");
    const R = await v.run();
    await v.deputy(R, []);
    expect((await v.step(R.RV)).state, "control: the review is ready").toBe("ready");
    const r = await v.w.call(v.tok("ann"), "POST", "/v1/goals/from-preset", { preset: snap("deputy-assign", ASSIGN("[S2, S3, S4]")), params: { repo: REPO, review_step: R.RV } });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const B = `${r.json.goal.id as string}.deputy`;
    await v.k.k.claim(v.ann, B);
    const decide = (body: Record<string, unknown>) => v!.k.r.call(v!.ann, "POST", `/v1/steps/${B}/stage-decisions`, body);
    const ok = await decide({ review: R.RV, dispositions: [acc(I2)], agent: DEPUTY });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect((await v.item(I2)).state).toBe("accepted");
    expect(lastEntry(await v.item(I2))).toMatchObject({ via: "stage", decider: { kind: "agent", key: DEPUTY.key }, step: B });
    await storeMayDecide(v, B, ["S1", "S2", "S3", "S4"]);
    const before = await v.snapshot(R.RV);
    const bad = await decide({ review: R.RV, dispositions: [acc(I3)], agent: DEPUTY });
    expect(bad.status, JSON.stringify(bad.json)).toBe(422);
    expect(bad.json.code).toBe("stage-decide-invalid");
    expect(bad.json.problems).toStrictEqual([S1_FLOOR(I3, B)]);
    expect(await v.snapshot(R.RV)).toStrictEqual(before);
    expect((await v.item(I3)).state).toBe("confirmed");
  });
});

describe("RL-50 AC-8 unchanged around S2", { timeout: 120_000 }, () => {
  it("RL-50 AC-8 the owner overrules a stage decision of S2", async () => {
    const { v, R } = await world({ deputy: L3 });
    await v.deputy(R, [acc(I2), def(I1, dayOf(v.w.clock, 7))]);
    expect((await v.item(I2)).state).toBe("accepted");
    await v.overruleOk("ann", R.DE, { fingerprint: I2, reason: "a person decides S2" });
    expect((await v.item(I2)).state).toBe("confirmed");
    expect(await v.openSet(R.RV)).toContain(I2);
  });

  it("RL-50 AC-8 a suspended decider's S2 record is stored and applies nothing", async () => {
    const { v, R } = await world({ deputy: L3 });
    expect((await v.suspend("bob", { key: DEPUTY.key, reason: "kill switch" })).status).toBe(201);
    const res = await v.submit(R.DE, [acc(I2), def(I1, dayOf(v.w.clock, 7))]);
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json.applied).toBe(0);
    const rec = (await v.ev("review.recorded", (e) => e.step === R.DE))[0] as Json;
    expect(rec.payload.suspended).toBe(true);
    for (const f of [I1, I2]) expect((await v.item(f)).state, f).toBe("confirmed");
  });

  it("RL-50 AC-8 the SLA accepts S3 and never S2", async () => {
    const { v, R } = await world({ deputy: L3, noDeputyGate: true, review: ["sla: 1h", "auto_accept: [S3, S4]"] }, { confirm: [I1, I2] });
    expect((await v.step(R.RV)).state, "control: the review is ready").toBe("ready");
    expect(await reviewsOf(v, R.DE)).toStrictEqual([]);
    v.tick(2 * HOUR);
    await v.w.tick();
    expect((await v.item(I1)).state).toBe("accepted");
    expect((await v.item(I2)).state).toBe("confirmed");
  });
});

describe("RL-50 AC-9 the preset check", { timeout: 120_000 }, () => {
  it("RL-50 AC-9 S1 on a headless stage is a problem", async () => {
    v = await Dk.start();
    const check = (deputy: string[]) => v!.w.call(v!.tok("ann"), "POST", "/v1/presets/check", { preset: snap("deputy-relay", relayText({ deputy })), params: { repo: REPO } });
    const bad = await check(["may_decide: [S1, S2]"]);
    expect(bad.status, JSON.stringify(bad.json)).toBe(200);
    expect(bad.json.ok).toBe(false);
    expect(bad.json.problems).toStrictEqual([NO_S1("deputy")]);
    const good = await check(["may_decide: [S2, S3, S4]"]);
    expect(good.status, JSON.stringify(good.json)).toBe(200);
    expect(good.json).toMatchObject({ ok: true, problems: [] });
  });
});

describe("RL-50 AC-10 the feature and the guide", { timeout: 120_000 }, () => {
  it("RL-50 AC-10 healthz lists stage-caps-s2 and the guide states the S1 floor", async () => {
    expect(HUB_FEATURES).toContain("stage-caps-s2");
    expect([...HUB_FEATURES]).toStrictEqual([...HUB_FEATURES].sort());
    v = await Dk.start();
    const h = await v.w.call(undefined, "GET", "/healthz");
    expect(h.json.features).toContain("stage-caps-s2");
    const guide = readFileSync("docs/guide/scheduled-reviews.md", "utf8");
    expect(guide).not.toContain("never S1 or S2");
    expect(guide).toContain("stage-caps-s2");
    expect(guide).toContain("S1 always waits for a person");
  });
});
