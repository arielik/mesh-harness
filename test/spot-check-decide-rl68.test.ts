// RL-68: a spot check decided from a client (`spot-verdicts`) or by another agent's run (`spot-decisions`),
// docs/specs/RL-68.md AC-01 to AC-04.

import { afterEach, describe, expect, it } from "vitest";
import { CHECK, Ck, disp, fpOf, item, P, sha, V } from "./helpers/calib-kit.ts";
import { snap } from "./helpers/pulse-kit.ts";
import { ALPHA } from "./helpers/review-kit.ts";
import type { Json } from "./helpers/world.ts";

let ck: Ck | undefined;
afterEach(async () => {
  await ck?.stop();
  ck = undefined;
});

const OTHER = { key: "alpha/deputy", hash: sha("other-deputy") };
const ASSIGN = `description: assign
steps:
  - id: deputy
    kind: review
    repo: "{repo}"
    mode: headless
    agent: "{agent}"
    decides_for: "{review_step}"
    may_set: [accepted, deferred, dismissed]
    title: Deputy
    brief: Check.
`;

/** ann's spot check of two decisions of CHECK@V (A confirmed, B dismissed); `severity` is the items'. */
async function fixture(severity = "S2") {
  const k = await Ck.start({ threshold: 1, spotChecks: { rate: 1, min_per_week: 0 } });
  ck = k;
  const G = await k.goal(k.c.ann, [P.audit(), P.validate()]);
  await k.raise(k.c.ann, `${G}.audit`, [item("A", { severity }), item("B", { severity })]);
  k.tick();
  await k.agentDispose(k.c.ann, `${G}.validate`, [disp(fpOf("A"), "confirmed", { reason: "looks real" }), disp(fpOf("B"), "dismissed")]);
  k.tick();
  const S = (await k.ev("spot-check.opened"))[0]?.goal as string;
  return { k, S, X: `${S}.check` };
}
async function assign(k: Ck, review: string, agent = "deputy"): Promise<string> {
  const r = await k.r.call(k.c.ann, "POST", "/v1/goals/from-preset", { preset: snap("deputy-spot-check", ASSIGN), params: { repo: ALPHA, review_step: review, agent } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const id = `${r.json.goal.id as string}.deputy`;
  await k.k.claim(k.c.ann, id);
  return id;
}
const samplesOf = async (k: Ck, S: string) => (await k.goalView(S)).goal.spotCheck.samples as Json[];
const calibrations = async (k: Ck) => (await k.ev("calibration.opened")).filter((e) => e.payload.key === CHECK);
const code = (r: { status: number; json: Json }) => [r.status, r.json.code];

describe("RL-68 spot checks decided without a session", { timeout: 120_000 }, () => {
  it("test_AC01_a_service_decides_for_the_assignee", async () => {
    const { k, S, X } = await fixture();
    const svc = await k.w.hub.svc.serviceToken("dash", ["goals:read", "goals:decide"]);
    const token = typeof svc === "string" ? svc : (svc as { token: string }).token;
    const view = await k.w.call(token, "GET", `/v1/steps/${X}/spot-check`);
    expect(view.status, JSON.stringify(view.json)).toBe(200);
    expect(view.json).toMatchObject({ step: X, assignee: "ann", agent: { key: CHECK, hash: V }, samples: [{ sample: 1, title: "T-A", reason: "looks real", disposition: "confirmed" }, { sample: 2, disposition: "dismissed" }] });
    const body = { verdicts: [{ sample: 1, verdict: "agree" }, { sample: 2, verdict: "disagree", expected: "confirmed", reason: "it is real" }] };
    expect(code(await k.r.call(k.c.bob, "POST", `/v1/steps/${X}/spot-verdicts`, body))).toStrictEqual([403, "not-assignee"]);
    const res = await k.w.call(token, "POST", `/v1/steps/${X}/spot-verdicts`, body, { "x-mesh-on-behalf-of": "ann" });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json).toStrictEqual({ step: X, goal: S, decided: [1, 2], advised: [], left: 0, done: true });
    expect((await k.goalView(S)).goal.state).toBe("done");
    expect((await samplesOf(k, S))[1].verdict).toMatchObject({ verdict: "disagree", by: "ann", expected: "confirmed" });
    expect(await calibrations(k)).toHaveLength(1);
  });

  it("test_AC02_another_agent_settles_agreement_only", async () => {
    const { k, S, X } = await fixture();
    const B = await assign(k, X);
    const res = await k.r.call(k.c.ann, "POST", `/v1/steps/${B}/spot-decisions`, { review: X, agent: OTHER, verdicts: [{ sample: 1, verdict: "agree", reason: "src/a.ts:1 shows it" }, { sample: 2, verdict: "disagree", expected: "confirmed", reason: "still there" }] });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json).toMatchObject({ decided: [1], advised: [2], left: 1, done: false });
    const [a, b] = await samplesOf(k, S);
    expect(a.verdict).toMatchObject({ verdict: "agree", agent: OTHER });
    expect(b.verdict).toBeUndefined();
    expect(b.advice).toMatchObject({ verdict: "disagree", expected: "confirmed", agent: OTHER, step: B });
    expect((await k.r.stepOf(X)).state).toBe("ready");
    expect(await calibrations(k)).toHaveLength(0);
    // The disagreement stands: a later agree of an agent does not close it.
    const later = await k.r.call(k.c.ann, "POST", `/v1/steps/${B}/spot-decisions`, { review: X, agent: OTHER, verdicts: [{ sample: 2, verdict: "agree", reason: "on second thought" }] });
    expect(later.json.problems).toStrictEqual([`sample 2: ${OTHER.key} disagreed; it waits for a person`]);
    // The findings route does not finish a spot check with open samples.
    expect(code(await k.r.call(k.c.ann, "POST", `/v1/steps/${X}/decisions`, { decisions: [] }))).toStrictEqual([409, "not-a-review"]);
    const end = await k.r.call(k.c.ann, "POST", `/v1/steps/${X}/spot-verdicts`, { verdicts: [{ sample: 2, verdict: "agree" }] });
    expect(end.json).toMatchObject({ left: 0, done: true });
    expect((await k.goalView(S)).goal.state).toBe("done");
  });

  it("test_AC03_refusals_store_nothing", async () => {
    const { k, S, X } = await fixture();
    const B = await assign(k, X);
    const send = (over: Json) => k.r.call(k.c.ann, "POST", `/v1/steps/${B}/spot-decisions`, { review: X, agent: OTHER, verdicts: [{ sample: 1, verdict: "agree", reason: "r" }], ...over });
    const before = await samplesOf(k, S);
    // The plan's agent counts: another, empty or absent name is refused.
    for (const agent of [{ key: CHECK, hash: V }, { key: "" }, undefined]) expect(code(await send({ agent }))).toStrictEqual([403, "not-an-agent"]);
    // A step that runs the checked agent, whatever host or hash it reports.
    const own = await assign(k, X, CHECK.split("/")[1]);
    for (const key of [CHECK, `git.example.com/team/${CHECK}`, CHECK.replace(/^./, (c) => c.toUpperCase())]) {
      const r = await k.r.call(k.c.ann, "POST", `/v1/steps/${own}/spot-decisions`, { review: X, agent: { key, hash: sha("a new version") }, verdicts: [{ sample: 1, verdict: "agree", reason: "r" }] });
      expect(code(r)).toStrictEqual([409, "self-check"]);
    }
    expect(code(await send({ agent: undefined }))).toStrictEqual([403, "not-an-agent"]);
    expect(code(await send({ review: "G999.check" }))).toStrictEqual([403, "not-named"]);
    expect((await k.r.call(k.c.ann, "POST", "/v1/deciders/suspend", { key: OTHER.key, reason: "pause" })).status).toBe(201);
    expect(code(await send({}))).toStrictEqual([409, "decider-suspended"]);
    expect(await samplesOf(k, S)).toStrictEqual(before);
  });

  it("test_AC03_an_agent_that_decided_the_item_does_not_check_it", async () => {
    const k = await Ck.start({ spotChecks: { rate: 1, min_per_week: 0 } });
    ck = k;
    const second = P.validate({ id: "second", deps: ["validate"], consumes: ["confirmed"], may_set: ["accepted"] });
    const G = await k.goal(k.c.ann, [P.audit(), P.validate(), second]);
    await k.raise(k.c.ann, `${G}.audit`, [item("A")]);
    await k.agentDispose(k.c.ann, `${G}.validate`, [disp(fpOf("A"), "confirmed")]);
    await k.agentDispose(k.c.ann, `${G}.second`, [disp(fpOf("A"), "accepted")], OTHER);
    const S = (await k.ev("spot-check.opened")).find((e) => e.payload.key === CHECK)?.goal as string;
    const B = await assign(k, `${S}.check`);
    const res = await k.r.call(k.c.ann, "POST", `/v1/steps/${B}/spot-decisions`, { review: `${S}.check`, agent: OTHER, verdicts: [{ sample: 1, verdict: "agree", reason: "r" }] });
    expect(code(res)).toStrictEqual([422, "spot-check-invalid"]);
    expect(res.json.problems).toStrictEqual([`sample 1: ${OTHER.key} decided this item itself`]);
  });

  it("test_AC04_an_S1_item_stays_with_the_person", async () => {
    const { k, S, X } = await fixture("S1");
    const B = await assign(k, X);
    const res = await k.r.call(k.c.ann, "POST", `/v1/steps/${B}/spot-decisions`, { review: X, agent: OTHER, verdicts: [{ sample: 1, verdict: "agree", reason: "r" }] });
    expect(res.json, JSON.stringify(res.json)).toMatchObject({ decided: [], advised: [1], left: 2, done: false });
    expect((await samplesOf(k, S))[0]).toMatchObject({ advice: { verdict: "agree" } });
  });
});
