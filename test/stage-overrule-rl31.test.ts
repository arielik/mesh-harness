// RL-31 AC-01 to AC-05: a person overrules a stage decision (`POST /v1/steps/:id/dispositions/overrule`),
// the precedence of the overrule over later agent dispositions, `auto_accept`, the calibration flag and
// `GET /v1/steps/:id/stage-decisions` (docs/specs/RL-31.md, REQ-OVR-1 to -11). Steps by id, items by
// fingerprint, events by type + step.

import { afterEach, describe, expect, it } from "vitest";
import { acc, AUDITOR, con, DAY, dayOf, def, DEPUTY, dis, Dk, FILER, HOUR, I1, I2, I3, II1, II2, II3, VALIDATE, type Json, type Run } from "./helpers/deputy-kit.ts";
import { record } from "./helpers/overlap-kit.ts";

let v: Dk | undefined;
afterEach(async () => {
  await v?.stop();
  v = undefined;
});

async function world(o: Parameters<Dk["pulse"]>[1] = {}, hubYaml?: Record<string, unknown>): Promise<{ v: Dk; R: Run }> {
  v = await Dk.start(hubYaml ? { hubYaml } : {});
  await v.pulse("ann", o);
  const R = await v.run();
  expect((await v.step(R.DE)).state, "control: the deputy is ready").toBe("ready");
  return { v, R };
}

const lastEntry = (x: Json) => (x.history as Json[]).at(-1) as Json;
const deciding = (x: Json) => (x.history as Json[]).filter((e) => e.kind === "disposition" && e.from !== e.to);

describe("RL-31 AC-01 overrule a stage decision", { timeout: 120_000 }, () => {
  it("test_AC01_revert_by_default_through_a_service", async () => {
    const { v, R } = await world();
    await v.deputy(R, [acc(I1)]);
    const stage = lastEntry(await v.item(I1));
    expect(stage).toMatchObject({ kind: "disposition", via: "stage", decider: { kind: "agent", key: DEPUTY.key, hash: DEPUTY.hash }, from: "confirmed", to: "accepted" });
    const seq = await v.lastSeq();
    v.tick();
    const res = await v.overruleAs("ann", R.DE, { fingerprint: I1, reason: "not sure" });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    const x = await v.item(I1);
    expect(x.state).toBe("confirmed");
    expect(lastEntry(x)).toMatchObject({
      kind: "disposition",
      via: "overrule",
      decider: { kind: "person", user: "ann" },
      disposition: "confirmed",
      from: "accepted",
      to: "confirmed",
      reason: "not sure",
      step: R.DE,
      round: 1,
      overrules: { key: DEPUTY.key, hash: DEPUTY.hash, disposition: "accepted", round: 1, at: stage.at },
    });
    expect(res.json.overruled).toMatchObject({ fp: I1, disposition: "accepted", via: "stage", at: stage.at });
    expect(res.json.disposition).toMatchObject({ fp: I1, disposition: "confirmed", via: "overrule", decider: { kind: "person", user: "ann" } });
    expect(res.json.item.state).toBe("confirmed");
    expect(res.json.suspended).toBeUndefined();
    const evs = await v.since(seq);
    const disposed = evs.filter((e) => e.type === "item.disposed");
    expect(disposed).toHaveLength(1);
    expect(disposed[0]).toMatchObject({ user: "ann", step: R.DE, payload: { fp: I1, disposition: "confirmed", from: "accepted", decider: "person", via: "overrule", round: 1, service: "svc" } });
    const over = evs.filter((e) => e.type === "item.overruled");
    expect(over).toHaveLength(1);
    expect(over[0]).toMatchObject({ user: "ann", goal: R.G, step: R.DE, payload: { lineage: v.lineage, fp: I1, from: "accepted", to: "confirmed", overruled: { key: DEPUTY.key, hash: DEPUTY.hash, round: 1, at: stage.at }, service: "svc" } });
    expect(await v.notes(R.DE)).toContain(`overrule: confirmed ${I1} "T-I1" (was accepted by ${DEPUTY.key}): not sure`);
    expect(await v.openSet(R.RV)).toStrictEqual([I1, I2, I3].sort());
    const again = await v.overrule("ann", R.DE, { fingerprint: I1, disposition: "dismissed", reason: "no" });
    expect([again.status, again.json.code]).toStrictEqual([409, "overrule-stale"]);
  });
});

describe("RL-31 AC-02 refusals and who may overrule", { timeout: 120_000 }, () => {
  it("test_AC02_refusals_in_order", async () => {
    const { v, R } = await world();
    await v.deputy(R, [acc(I1), def(I2, dayOf(v.w.clock, 1))]);
    const snap = await v.snapshot(R.DE);
    const refused = async (r: Promise<{ status: number; json: Json }>, status: number, code?: string) => {
      const x = await r;
      expect(x.status, JSON.stringify(x.json)).toBe(status);
      if (code) expect(x.json.code).toBe(code);
      return x;
    };
    await refused(v.overrule("ann", R.DE, { fingerprint: I1, reason: "x", extra: 1 }), 400);
    await refused(v.overrule("ann", "G999.deputy", { fingerprint: I1, reason: "x" }), 404);
    await refused(v.overrule("ann", R.RV, { fingerprint: I1, reason: "x" }), 409, "not-a-stage");
    await refused(v.overrule("bob", R.DE, { fingerprint: I1, reason: "x" }), 403, "not-overruler");
    await refused(v.overrule("carol", R.DE, { fingerprint: I1, reason: "x" }), 403, "not-overruler");
    await refused(v.overrule("ann", R.DE, { fingerprint: I3, reason: "x" }), 404, "no-stage-decision");
    const same = await refused(v.overrule("ann", R.DE, { fingerprint: I1, disposition: "accepted", reason: "x" }), 422, "overrule-invalid");
    expect(same.json.problems).toHaveLength(1);
    await refused(v.overrule("ann", R.V, { fingerprint: I3, reason: "x" }), 422, "overrule-invalid");
    await refused(v.overrule("ann", R.DE, { fingerprint: I1, disposition: "deferred", reason: "x" }), 422, "overrule-invalid");
    await refused(v.overrule("ann", R.DE, { fingerprint: I1, disposition: "deferred", until: v.today, reason: "x" }), 422, "overrule-invalid");
    await refused(v.overrule("ann", R.DE, { fingerprint: I1, disposition: "dismissed", requires: [I3], reason: "x" }), 422, "overrule-invalid");
    expect(await v.snapshot(R.DE)).toStrictEqual(snap);
    // The deferral of I2 expired and a run folded it to open: stale.
    v.tick(3 * DAY);
    const R2 = await v.fire();
    await record(v.k, R2.AU, { items: [II1, II2, II3], agent: AUDITOR });
    expect((await v.item(I2)).state).toBe("open");
    await refused(v.overrule("ann", R.DE, { fingerprint: I2, disposition: "dismissed", reason: "x" }), 409, "overrule-stale");
  });

  it("test_AC02_admin_and_review_assignee", async () => {
    const { v, R } = await world();
    await v.deputy(R, [acc(I1), dis(I2)]);
    const root = await v.overrule("root", R.DE, { fingerprint: I1, reason: "admin" });
    expect(root.status, JSON.stringify(root.json)).toBe(200);
    const svcRoot = await v.overruleAs("root", R.DE, { fingerprint: I2, reason: "admin via svc" });
    expect(svcRoot.status, JSON.stringify(svcRoot.json)).toBe(200);
    expect(lastEntry(await v.item(I2)).decider).toStrictEqual({ kind: "person", user: "root" });
    const noHeader = await v.w.call(v.svc, "POST", `/v1/steps/${R.DE}/dispositions/overrule`, { fingerprint: I1, reason: "x" });
    expect(noHeader.status).toBe(400);
    // Pulse Q of ann whose review is bob's: bob may overrule its deputy.
    await v.pulse("ann", { preset: "deputy-q", assignee: "bob" });
    const Q = await v.run("p-2");
    await v.deputy(Q, [acc(I1)]);
    const bob = await v.overrule("bob", Q.DE, { fingerprint: I1, reason: "mine" });
    expect(bob.status, JSON.stringify(bob.json)).toBe(200);
  });
});

describe("RL-31 AC-03 after filing, and the filer files an overruled accept", { timeout: 180_000 }, () => {
  it("test_AC03_overrule_on_the_deputy_after_filing", async () => {
    const { v, R } = await world();
    await v.deputy(R, [acc(I1)]);
    await v.decide(R, [def(I2, dayOf(v.w.clock, 1)), acc(I3)]);
    // RL-51: the deputy decided only I1, so the hub split the review: file files I1, file-rest files I3.
    await v.file(R, [I1]);
    await v.file(R, [I3], `${R.F}-rest`);
    expect((await v.item(I1)).link).toBe(`https://tracker.example/${I1}`);
    const cag = await v.cag();
    const F = ((await v.k.goalView(cag?.id as string)).steps as Json[]).find((s) => s.finding?.fp === I1) as Json;
    expect(F.state).toBe("ready");
    const fileView = await v.stageDecisions(R.F);
    expect(fileView.status, JSON.stringify(fileView.json)).toBe(200);
    const filer = (fileView.json.decisions as Json[]).find((d) => d.fp === I1) as Json;
    expect(filer).toMatchObject({ decider: { kind: "agent", key: FILER.key }, overrulable: false });
    const onFile = await v.overrule("ann", R.F, { fingerprint: I1, disposition: "dismissed", reason: "x" });
    expect([onFile.status, onFile.json.code]).toStrictEqual([404, "no-stage-decision"]);
    const before = ((await v.k.goalView(R.G)).steps as Json[]).map((s) => [s.id, s.state]);
    const seq = await v.lastSeq();
    const deputyAt = deciding(await v.item(I1))[0].at;
    const res = await v.overruleOk("ann", R.DE, { fingerprint: I1, disposition: "dismissed", reason: "won't fix" });
    expect(res.disposition.overrules).toStrictEqual({ key: DEPUTY.key, hash: DEPUTY.hash, disposition: "accepted", round: 1, at: deputyAt });
    const f = await v.step(F.id);
    expect(f.state).toBe("dropped");
    expect(f.summary).toBe("dismissed by ann: won't fix");
    const dropped = (await v.since(seq)).filter((e) => e.type === "step.dropped");
    expect(dropped.map((e) => [e.step, e.payload.reason])).toStrictEqual([[F.id, "dismissed"]]);
    expect(((await v.k.goalView(R.G)).steps as Json[]).map((s) => [s.id, s.state])).toStrictEqual(before);

    // A second goal: the deputy dismisses I2 (its deferral expired), ann overrules it to accepted.
    v.tick(2 * DAY);
    const R2 = await v.run();
    expect((await v.item(I2)).state).toBe("confirmed");
    await v.deputy(R2, [dis(I2)]);
    for (const s of [R2.RV, R2.F]) expect(["skipped", "done"]).toContain((await v.step(s)).state);
    await v.overruleOk("ann", R2.DE, { fingerprint: I2, disposition: "accepted", reason: "real after all" });
    const i2 = await v.item(I2);
    expect(i2.state).toBe("accepted");
    expect(i2.link).toBeUndefined();
    // The next goal: the filer's accepted with a link agrees and files I2.
    const R3 = await v.run();
    await v.deputy(R3, []);
    expect((await v.step(R3.F)).state).toBe("ready");
    const filed = await v.file(R3, [I2]);
    expect(filed.ignored).toStrictEqual([]);
    expect(filed.applied).toBe(1);
    expect((await v.item(I2)).link).toBe(`https://tracker.example/${I2}`);
  });
});

describe("RL-31 AC-04 precedence of the overrule", { timeout: 180_000 }, () => {
  it("test_AC04_later_deputy_ignored_and_no_auto_accept", async () => {
    const { v, R } = await world({ review: ["sla: 1h", "auto_accept: [S3]"] });
    await v.deputy(R, [acc(I1)]);
    await v.overruleOk("ann", R.DE, { fingerprint: I1, reason: "hold on" });
    const R2 = await v.run();
    const res = await v.deputy(R2, [acc(I1), def(I2, dayOf(v.w.clock, 5))]);
    expect(res.ignored).toStrictEqual([{ fingerprint: I1, reason: "overruled by ann" }]);
    expect(res.applied).toBe(1);
    expect((await v.item(I1)).state).toBe("confirmed");
    expect((await v.item(I2)).state).toBe("deferred");
    // The review of R is past its SLA: auto_accept does not take I1.
    v.tick(2 * HOUR);
    await v.w.tick();
    expect((await v.item(I1)).state).toBe("confirmed");
    const R3 = await v.run();
    const res3 = await v.deputy(R3, [dis(I1)]);
    expect(res3.ignored).toStrictEqual([{ fingerprint: I1, reason: "overruled by ann" }]);
  });

  it("test_AC04_rearm_by_an_agreeing_confirmed", async () => {
    const { v, R } = await world({ review: ["sla: 1h", "auto_accept: [S3]"] });
    await v.deputy(R, [acc(I1)]);
    await v.overruleOk("ann", R.DE, { fingerprint: I1, reason: "hold on" });
    const n = ((await v.item(I1)).history as Json[]).length;
    const R2 = await v.fire();
    await record(v.k, R2.AU, { items: [II1, II2, II3], agent: AUDITOR });
    const n2 = ((await v.item(I1)).history as Json[]).length;
    const val = await record(v.k, R2.V, { dispositions: [con(I1)], agent: VALIDATE });
    expect(val.ignored).toStrictEqual([{ fingerprint: I1, reason: "overruled by ann" }]);
    expect(((await v.item(I1)).history as Json[]).length).toBe(n2);
    expect(n2).toBeGreaterThanOrEqual(n);
    v.tick(2 * HOUR);
    await v.w.tick();
    expect((await v.item(I1)).state).toBe("confirmed");
  });

  it("test_AC04_suspended_once_person_unguarded_then_0147_rules", async () => {
    const { v, R } = await world();
    await v.deputy(R, [acc(I1)]);
    await v.overruleOk("ann", R.DE, { fingerprint: I1, reason: "hold on" });
    // A suspended decider that also hits the guard: I1 once, with the guard's reason.
    const s = await v.suspend("bob", { key: DEPUTY.key, reason: "kill switch" });
    expect(s.status, JSON.stringify(s.json)).toBe(201);
    const R2 = await v.run();
    const res = await v.deputy(R2, [acc(I1), dis(I2)]);
    expect(res.ignored).toStrictEqual([
      { fingerprint: I1, reason: "overruled by ann" },
      { fingerprint: I2, reason: `decider ${DEPUTY.key} is suspended` },
    ]);
    const l = await v.lift("bob", { key: DEPUTY.key, reason: "ok" });
    expect(l.status, JSON.stringify(l.json)).toBe(200);
    // A person's stage record (an interactive stage: no agent decider) is not guarded.
    const R3 = await v.run();
    const st = await v.w.hubStore.getStep(R3.DE);
    const { mode: _m, agent: _a, ...policy } = (st?.policy ?? {}) as Record<string, unknown>;
    await v.patchStep(R3.DE, { policy });
    const person = await v.deputy(R3, [acc(I1, "a person decides")]);
    expect(person.ignored).toStrictEqual([]);
    expect(person.applied).toBe(1);
    expect(lastEntry(await v.item(I1))).toMatchObject({ decider: { kind: "person", user: "ann" }, via: "stage", disposition: "accepted" });
    // The guard has ended: a later agent decision of I1 follows the 0.1.47 rules (accepted is not consumed).
    const R4 = await v.run();
    const later = await v.submit(R4.DE, [dis(I1)]);
    expect(later.status, JSON.stringify(later.json)).toBe(422);
    expect(JSON.stringify(later.json)).toContain(`item ${I1} is accepted`);
  });

  it("test_AC04_overrule_of_a_filed_accept_to_confirmed_drops_with_overruled", async () => {
    const { v, R } = await world();
    await v.deputy(R, [acc(I1)]);
    await v.decide(R, [dis(I2), dis(I3)]);
    await v.file(R, [I1]);
    const cag = await v.cag();
    const F = ((await v.k.goalView(cag?.id as string)).steps as Json[]).find((s) => s.finding?.fp === I1) as Json;
    expect(F.state).toBe("ready");
    const seq = await v.lastSeq();
    await v.overruleOk("ann", R.DE, { fingerprint: I1, reason: "not yet" });
    const f = await v.step(F.id);
    expect(f.state).toBe("dropped");
    expect((await v.since(seq)).filter((e) => e.type === "step.dropped").map((e) => e.payload.reason)).toStrictEqual(["overruled"]);
  });
});

describe("RL-31 AC-05 stage decisions and calibration", { timeout: 120_000 }, () => {
  it("test_AC05_stage_decisions_view", async () => {
    const { v, R } = await world();
    await v.deputy(R, [dis(I1), dis(I2)]);
    v.tick();
    const o = await v.overruleOk("ann", R.DE, { fingerprint: I1, reason: "real" });
    const view = await v.stageDecisions(R.DE);
    expect(view.status, JSON.stringify(view.json)).toBe(200);
    expect(view.json.step).toBe(R.DE);
    const ds = view.json.decisions as Json[];
    expect(ds.map((d) => [d.fp, d.title, d.severity, d.state, d.overrulable])).toStrictEqual([
      [I1, "T-I1", "S3", "confirmed", false],
      [I2, "T-I2", "S2", "dismissed", true],
    ]);
    expect(ds[0].overruledBy).toStrictEqual({ user: "ann", at: o.disposition.at, disposition: "confirmed" });
    expect(ds[1].overruledBy).toBeUndefined();
    const onReview = await v.stageDecisions(R.RV);
    expect([onReview.status, onReview.json.code]).toStrictEqual([409, "not-a-stage"]);
  });

  it("test_AC05_overruled_dismissal_not_counted", async () => {
    const { v, R } = await world({}, { calibration: { threshold: 5 } });
    await v.deputy(R, [dis(I1), dis(I2)]);
    const before = await v.k.hashStats(AUDITOR.key, AUDITOR.hash);
    expect([before.dismissedByAgents, before.uncalibrated], "control: both dismissals count").toStrictEqual([2, 2]);
    await v.overruleOk("ann", R.DE, { fingerprint: I1, reason: "real" });
    const after = await v.k.hashStats(AUDITOR.key, AUDITOR.hash);
    expect(after.uncalibrated).toBe(1);
  });
});

