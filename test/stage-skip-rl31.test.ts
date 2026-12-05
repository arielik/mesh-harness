// RL-31 AC-14 to AC-16: a `skip_on_fail` stage that fails, parks, does not start or stays paused
// becomes skipped and its dependants go on (docs/specs/RL-31.md, REQ-SKIP-2 to -6). Steps by id,
// items by fingerprint, events by type + step.

import { afterEach, describe, expect, it } from "vitest";
import { acc, dis, Dk, HOUR, I1, I2, I3, MIN, type Json } from "./helpers/deputy-kit.ts";

let v: Dk | undefined;
afterEach(async () => {
  await v?.stop();
  v = undefined;
});

const SKIP = ["skip_on_fail: true"];

async function world(deputy: string[] | undefined, hubYaml?: Record<string, unknown>) {
  v = await Dk.start(hubYaml ? { hubYaml } : {});
  await v.pulse("ann", deputy ? { deputy } : {});
  const R = await v.run();
  expect((await v.step(R.DE)).state, "control: the deputy is ready").toBe("ready");
  return { v, R };
}

const close = (v: Dk, id: string, body: Record<string, unknown>) => v.k.k.close(v.ann, id, body);
const order = (evs: Json[], step: string) => evs.filter((e) => e.step === step && ["step.failed", "step.parked", "step.skipped"].includes(e.type)).map((e) => [e.type, e.payload.reason]);

/** A bare machine of `user` with runStop, for an offer or a headless run. */
async function machine(v: Dk, user: string, accept: string[] = ["self"]) {
  return v.pk.bare(user, `${user}-box`, { repos: ["alpha"], headless: true, runStop: true, accept, share: "all" });
}

describe("RL-31 AC-14 a failed stage counts as skipped", { timeout: 120_000 }, () => {
  it("test_AC14_close_as_fail_before_the_record", async () => {
    const { v, R } = await world(SKIP);
    await v.k.k.claim(v.ann, R.DE);
    const seq = await v.lastSeq();
    const res = await close(v, R.DE, { outcome: "fail", summary: "crashed", closeAsFail: true });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    const evs = await v.since(seq);
    expect(order(evs, R.DE)).toStrictEqual([
      ["step.failed", undefined],
      ["step.skipped", "failed"],
    ]);
    const st = await v.step(R.DE);
    expect(st.state).toBe("skipped");
    expect(st.summary).toBe("skipped: the stage failed: crashed");
    expect(st.rounds).toHaveLength(1);
    expect(st.rounds[0].outcome).toBe("fail");
    expect((await v.step(R.RV)).state).toBe("ready");
    expect(await v.openSet(R.RV)).toStrictEqual([I1, I2, I3].sort());
    await v.decide(R, [acc(I1), dis(I2), dis(I3)]);
    await v.file(R, [I1]);
    expect(await v.pk.goalState(R.G)).toBe("done");
  });

  it("test_AC14_done_with_fail", async () => {
    const { v, R } = await world(SKIP);
    await v.k.k.claim(v.ann, R.DE);
    const res = await close(v, R.DE, { outcome: "fail", summary: "gave up" });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(await v.step(R.DE)).toMatchObject({ state: "skipped", summary: "skipped: the stage failed: gave up" });
    expect((await v.step(R.RV)).state).toBe("ready");
  });

  it("test_AC14_crash_after_the_record_keeps_it", async () => {
    const { v, R } = await world(SKIP);
    const sub = await v.submit(R.DE, [acc(I1)]);
    expect(sub.status, JSON.stringify(sub.json)).toBe(201);
    const res = await close(v, R.DE, { outcome: "fail", summary: "crashed", closeAsFail: true });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect((await v.step(R.DE)).state).toBe("skipped");
    expect((await v.item(I1)).state).toBe("accepted");
    const view = await v.stageDecisions(R.DE);
    expect((view.json.decisions as Json[]).map((d) => [d.fp, d.overrulable])).toStrictEqual([[I1, true]]);
    expect(await v.openSet(R.RV)).toStrictEqual([I2, I3].sort());
  });

  it("test_AC14_without_skip_on_fail", async () => {
    const { v, R } = await world(undefined);
    await v.k.k.claim(v.ann, R.DE);
    await close(v, R.DE, { outcome: "fail", summary: "crashed", closeAsFail: true });
    expect((await v.step(R.DE)).state).toBe("failed");
    expect((await v.step(R.RV)).state).toBe("blocked");
    expect(await v.ev("step.skipped", (e) => e.step === R.DE)).toStrictEqual([]);
  });
});

describe("RL-31 AC-15 a parked stage counts as skipped; a person's park does not", { timeout: 120_000 }, () => {
  it("test_AC15_max_rounds_park", async () => {
    const { v, R } = await world([...SKIP, "max_rounds: 1"]);
    await v.k.k.claim(v.ann, R.DE);
    const seq = await v.lastSeq();
    const res = await close(v, R.DE, { outcome: "fail", summary: "no luck" });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(order(await v.since(seq), R.DE)).toStrictEqual([
      ["step.parked", "not passed after 1 round(s) (max_rounds 1)"],
      ["step.skipped", "parked"],
    ]);
    const st = await v.step(R.DE);
    expect(st).toMatchObject({ state: "skipped", summary: "skipped: the stage parked: not passed after 1 round(s) (max_rounds 1)" });
    expect(st.rounds[0].parked).toBeDefined();
    expect((await v.step(R.RV)).state).toBe("ready");
    const resume = await v.w.call(v.tok("ann"), "POST", `/v1/steps/${R.DE}/resume`, {});
    expect([resume.status, resume.json.code]).toStrictEqual([409, "step-not-resumable"]);
  });

  it("test_AC15_stop_run_is_final", async () => {
    const { v, R } = await world(SKIP);
    const m = await machine(v, "ann");
    const a = await v.pk.call("ann", "POST", `/v1/steps/${R.DE}/assign`, { to: m.machine });
    expect(a.status, JSON.stringify(a.json)).toBe(200);
    if ((await v.step(R.DE)).state !== "claimed") {
      const acc2 = await v.w.call(m.token, "POST", `/v1/steps/${R.DE}/accept`, {});
      expect(acc2.status, JSON.stringify(acc2.json)).toBe(200);
    }
    const st0 = await v.w.call(m.token, "POST", `/v1/steps/${R.DE}/run`, { state: "started", runId: "run-1" });
    expect(st0.status, JSON.stringify(st0.json)).toBe(200);
    const seq = await v.lastSeq();
    const stop = await v.pk.call("ann", "POST", `/v1/steps/${R.DE}/stop-run`, { reason: "wrong base" });
    expect(stop.status, JSON.stringify(stop.json)).toBe(200);
    expect(order(await v.since(seq), R.DE)).toStrictEqual([
      ["step.parked", "stopped: wrong base"],
      ["step.skipped", "parked"],
    ]);
    const st = await v.step(R.DE);
    expect(st).toMatchObject({ state: "skipped", summary: "skipped: the stage parked: stopped: wrong base" });
    expect(st.stoppedRun).toMatchObject({ machine: m.machine, by: "ann" });
    expect((await v.step(R.RV)).state).toBe("ready");
    const resume = await v.w.call(v.tok("ann"), "POST", `/v1/steps/${R.DE}/resume`, {});
    expect([resume.status, resume.json.code]).toStrictEqual([409, "step-not-resumable"]);
  });

  it("test_AC15_a_persons_park_stays_parked", async () => {
    const { v, R } = await world([...SKIP, "start_within: 2h"]);
    await v.k.k.claim(v.ann, R.DE);
    const park = await v.w.call(v.tok("ann"), "POST", `/v1/steps/${R.DE}/park`, { reason: "hold" });
    expect(park.status, JSON.stringify(park.json)).toBe(200);
    expect((await v.step(R.DE)).state).toBe("parked");
    expect(await v.ev("step.skipped", (e) => e.step === R.DE)).toStrictEqual([]);
    const resume = await v.w.call(v.tok("ann"), "POST", `/v1/steps/${R.DE}/resume`, {});
    expect(resume.status, JSON.stringify(resume.json)).toBe(200);
    expect((await v.step(R.DE)).state).toBe("ready");
    // A park of a paused deputy ends the stalled clock.
    await v.k.k.claim(v.ann, R.DE);
    const t = v.w.clock;
    await v.patchStep(R.DE, { state: "paused", pausedAt: t });
    const park2 = await v.w.call(v.tok("ann"), "POST", `/v1/steps/${R.DE}/park`, { reason: "hold again" });
    expect(park2.status, JSON.stringify(park2.json)).toBe(200);
    v.w.clock = t + 2 * HOUR;
    await v.w.tick();
    expect((await v.step(R.DE)).state).toBe("parked");
    expect(await v.ev("step.skipped", (e) => e.step === R.DE)).toStrictEqual([]);
  });
});

describe("RL-31 AC-16 a stage that does not start or stays paused", { timeout: 120_000 }, () => {
  const TH = { thresholds: { offer_expiry: "1d", machine_offline: "1d" } };

  it("test_AC16_not_started_within", async () => {
    const { v, R } = await world([...SKIP, "start_within: 2h"], TH);
    const readyAt = (await v.step(R.V)).rounds[0].finishedAt as number;
    const m = await machine(v, "bob");
    const a = await v.pk.call("ann", "POST", `/v1/steps/${R.DE}/assign`, { to: m.machine });
    expect(a.status, JSON.stringify(a.json)).toBe(200);
    expect((await v.step(R.DE)).offer?.state).toBe("offered");
    v.w.clock = readyAt + 2 * HOUR - MIN;
    await v.w.tick();
    expect((await v.step(R.DE)).state).toBe("ready");
    v.w.clock = readyAt + 2 * HOUR;
    const seq = await v.lastSeq();
    await v.w.tick();
    await v.w.tick();
    const st = await v.step(R.DE);
    expect(st).toMatchObject({ state: "skipped", summary: "skipped: not started within 2h" });
    expect(st.offer.state).toBe("withdrawn");
    const evs = await v.since(seq);
    expect(evs.filter((e) => e.type === "step.skipped" && e.step === R.DE).map((e) => e.payload)).toStrictEqual([{ reason: "not_started" }]);
    expect(evs.filter((e) => e.type === "step.offer_withdrawn" && e.step === R.DE)).toHaveLength(1);
    expect((await v.step(R.RV)).state).toBe("ready");
  });

  it("test_AC16_stalled_and_late_calls", async () => {
    const { v, R } = await world([...SKIP, "start_within: 2h"], TH);
    await v.k.k.claim(v.ann, R.DE);
    const t = v.w.clock;
    await v.patchStep(R.DE, { state: "paused", pausedAt: t });
    v.w.clock = t + 2 * HOUR - MIN;
    await v.w.tick();
    expect((await v.step(R.DE)).state).toBe("paused");
    v.w.clock = t + 2 * HOUR;
    await v.w.tick();
    const st = await v.step(R.DE);
    expect(st).toMatchObject({ state: "skipped", summary: "skipped: paused for 2h" });
    for (const f of ["holderUser", "holderSid", "holderMachine", "claimedAt", "pausedAt", "roundStartedAt", "outcome"]) expect(st[f], f).toBeUndefined();
    expect((await v.ev("step.skipped", (e) => e.step === R.DE)).map((e) => e.payload)).toStrictEqual([{ reason: "stalled" }]);
    const late = await v.k.k.review(v.ann, R.DE, { coverage: "complete", assessment: "issues", items: [], dispositions: [acc(I1)], summary: "s" });
    expect(late.status).toBe(409);
    const done = await close(v, R.DE, { outcome: "done", summary: "late" });
    expect(done.status).toBe(409);
    expect((await v.item(I1)).state).toBe("confirmed");
  });

  it("test_AC16_dropped_goal", async () => {
    const { v, R } = await world([...SKIP, "start_within: 2h"], TH);
    const drop = await v.w.call(v.tok("ann"), "POST", `/v1/goals/${R.G}/drop`, { reason: "no" });
    expect(drop.status, JSON.stringify(drop.json)).toBe(200);
    const before = (await v.step(R.DE)).state;
    v.tick(3 * HOUR);
    await v.w.tick();
    expect((await v.step(R.DE)).state).toBe(before);
    expect(await v.ev("step.skipped", (e) => e.step === R.DE)).toStrictEqual([]);
  });
});

describe("RL-31 AC-17 features and timeline texts", { timeout: 60_000 }, () => {
  it("test_AC17_features_and_describe", async () => {
    const { HUB_FEATURES } = await import("../src/protocol/index.ts");
    const { describeEvent } = await import("../src/hub/service.ts");
    for (const f of ["decider-suspend", "stage-caps", "stage-overrule", "stage-skip-on-fail"]) expect(HUB_FEATURES).toContain(f);
    expect([...HUB_FEATURES]).toStrictEqual([...HUB_FEATURES].sort());
    v = await Dk.start();
    const h = await v.w.call(undefined, "GET", "/healthz");
    for (const f of ["decider-suspend", "stage-caps", "stage-overrule", "stage-skip-on-fail"]) expect(h.json.features).toContain(f);
    expect(describeEvent("item.overruled", "G1.deputy", { fp: "abc", from: "accepted", to: "confirmed" })).toBe("overruled abc of G1.deputy: accepted → confirmed");
    expect(describeEvent("decider.suspended", undefined, { key: "acme/deputy", hash: "aaaa1111".repeat(8) })).toBe("suspended decider acme/deputy aaaa1111aaaa");
    expect(describeEvent("decider.lifted", undefined, { key: "acme/deputy" })).toBe("lifted the suspension of acme/deputy *");
    const sk = (reason?: string) => describeEvent("step.skipped", "G1.deputy", reason === undefined ? {} : { reason });
    expect(sk()).toBe("skipped G1.deputy (nothing to consume)");
    expect(sk("when")).toBe("skipped G1.deputy (nothing to consume)");
    expect(sk("failed")).toBe("skipped G1.deputy: the stage failed");
    expect(sk("parked")).toBe("skipped G1.deputy: the stage parked");
    expect(sk("not_started")).toBe("skipped G1.deputy: not started in time");
    expect(sk("stalled")).toBe("skipped G1.deputy: paused too long");
  });
});
