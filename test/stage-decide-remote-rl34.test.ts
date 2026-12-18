// RL-34: a decides_for step of goal B decides open items of goal A's debrief
// (`POST /v1/steps/:id/stage-decisions`, `mesh_decide`, `mesh decide`), as a stage decision of its agent
// under its may_set and caps, overrulable (RL-31 G-1) and suspendable (G-3); refused once a person decided
// the item (docs/specs/RL-34.md, AC-01 to AC-06). World: the RL-31 deputy relay (goal A) and an ingest goal B.

import { afterEach, describe, expect, it } from "vitest";
import { validatePolicies } from "../src/core/index.ts";
import { parseProfile } from "../src/core/profiles.ts";
import { HUB_FEATURES, PlanStep } from "../src/protocol/index.ts";
import { acc, dayOf, def, DEPUTY, dis, Dk, I1, I2, I3, REPO, type Json, type Run } from "./helpers/deputy-kit.ts";
import { snap } from "./helpers/pulse-kit.ts";

let v: Dk | undefined;
afterEach(async () => {
  await v?.stop();
  v = undefined;
});

const ASSIGN = `description: assign
steps:
  - id: deputy
    kind: review
    repo: "{repo}"
    mode: headless
    agent: deputy
    decides_for: "{review_step}"
    may_set: [accepted, deferred, dismissed]
    may_decide: [S2, S3]
    max_defer_days: 14
    title: Deputy
    brief: Decide.
`;

/** Goal A with I1 (S3), I2 (S2), I3 (S1) confirmed and its review ready; `stage` = the deputy stage's dispositions. */
async function world(stage: unknown[] = []): Promise<{ v: Dk; R: Run }> {
  v = await Dk.start();
  await v.pulse("ann");
  const R = await v.run();
  await v.deputy(R, stage);
  // RL-51: a deputy that decided part of the review splits it; the items left wait in its residual debrief.
  const rv = await v.step(R.RV);
  if (rv.split) expect((await v.step(rv.split.residual as string)).state, "control: the residual review is ready").toBe("ready");
  else expect(rv.state, "control: the review is ready").toBe("ready");
  return { v, R };
}

/** Goal B of `who` from the assign preset naming `review`; returns its step id (claimed by `who` unless told not to). */
async function assign(v: Dk, review: string, who: "ann" | "bob" = "ann", claim = true): Promise<string> {
  const r = await v.w.call(v.tok(who), "POST", "/v1/goals/from-preset", { preset: snap("deputy-assign", ASSIGN), params: { repo: REPO, review_step: review } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const id = `${r.json.goal.id as string}.deputy`;
  if (claim) await v.k.k.claim(who === "ann" ? v.ann : v.bob, id);
  return id;
}

const decide = (v: Dk, who: "ann" | "bob", id: string, body: Record<string, unknown>) => v.k.r.call(who === "ann" ? v.ann : v.bob, "POST", `/v1/steps/${id}/stage-decisions`, body);

describe("RL-34 AC-01 a remote stage decision", { timeout: 120_000 }, () => {
  it("test_AC01_applies_as_a_stage_decision_of_the_agent", async () => {
    const { v, R } = await world();
    const B = await assign(v, R.RV);
    const G = B.slice(0, B.indexOf("."));
    const until = dayOf(v.w.clock, 7);
    const res = await decide(v, "ann", B, { review: R.RV, dispositions: [acc(I1), def(I2, until)], agent: DEPUTY });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json).toMatchObject({ step: B, review: R.RV, round: 1, lineage: v.lineage, applied: [{ fp: I1, disposition: "accepted", from: "confirmed" }, { fp: I2, disposition: "deferred", from: "confirmed" }] });
    const x = await v.item(I1);
    expect(x.state).toBe("accepted");
    expect((x.history as Json[]).at(-1)).toMatchObject({ kind: "disposition", via: "stage", decider: { kind: "agent", key: DEPUTY.key, hash: DEPUTY.hash }, goal: G, step: B, round: 1, from: "confirmed", to: "accepted" });
    expect(await v.item(I2)).toMatchObject({ state: "deferred", until });
    expect(await v.openSet(R.RV)).toStrictEqual([I3]);
    const ev = await v.ev("item.disposed", (e) => e.step === B);
    expect(ev.map((e) => e.payload)).toMatchObject([
      { fp: I1, disposition: "accepted", decider: "agent", via: "stage", round: 1, review: R.RV },
      { fp: I2, disposition: "deferred", decider: "agent", via: "stage", round: 1, review: R.RV },
    ]);
    // G-1: listed and overrulable on the deciding step, by goal A's owner.
    const listed = await v.stageDecisions(B);
    expect(listed.status, JSON.stringify(listed.json)).toBe(200);
    expect((listed.json.decisions as Json[]).map((d) => [d.fp, d.overrulable])).toStrictEqual([[I1, true], [I2, true]]);
    const over = await v.overrule("ann", B, { fingerprint: I1, reason: "not this one" });
    expect(over.status, JSON.stringify(over.json)).toBe(200);
    expect((await v.item(I1)).state).toBe("confirmed");
  });
});

describe("RL-34 AC-02 refusals in order", { timeout: 120_000 }, () => {
  it("test_AC02_refusals", async () => {
    const { v, R } = await world();
    const body = { review: R.RV, dispositions: [acc(I1)], agent: DEPUTY };
    const code = async (r: Promise<{ status: number; json: Json }>) => {
      const x = await r;
      return [x.status, x.json.code];
    };
    const B = await assign(v, R.RV, "ann", false);
    const snap0 = await v.snapshot(R.RV);
    expect(await code(decide(v, "ann", `${R.G}.nope`, body))).toStrictEqual([404, "step-unknown"]);
    expect(await code(decide(v, "ann", B, body))).toStrictEqual([409, "not-held"]);
    await v.k.k.claim(v.ann, B);
    expect(await code(decide(v, "bob", B, body))).toStrictEqual([403, "not-holder"]);
    expect(await code(decide(v, "ann", B, { ...body, review: R.DE }))).toStrictEqual([403, "not-named"]);
    const other = await assign(v, `${R.G}.gone`);
    expect(await code(decide(v, "ann", other, { ...body, review: `${R.G}.gone` }))).toStrictEqual([404, "no-review"]);
    const stage = await assign(v, R.DE);
    expect(await code(decide(v, "ann", stage, { ...body, review: R.DE }))).toStrictEqual([409, "not-a-review"]);
    const bobs = await assign(v, R.RV, "bob");
    expect(await code(decide(v, "bob", bobs, body))).toStrictEqual([403, "not-reviewer"]);
    const annsHeldByBob = await assign(v, R.RV, "ann", false);
    await v.k.k.claim(v.bob, annsHeldByBob);
    expect(await code(decide(v, "bob", annsHeldByBob, body))).toStrictEqual([403, "not-reviewer"]);
    const s = await v.suspend("ann", { key: DEPUTY.key, reason: "pause" });
    expect(s.status, JSON.stringify(s.json)).toBe(201);
    expect(await code(decide(v, "ann", B, body))).toStrictEqual([409, "decider-suspended"]);
    expect(await v.snapshot(R.RV)).toMatchObject({ items: snap0.items });
  });
});

describe("RL-34 AC-03 checks of each decision, all or nothing", { timeout: 120_000 }, () => {
  it("test_AC03_problems", async () => {
    // I1 was accepted by goal A's stage and overruled back to confirmed by ann: a person decided it.
    const { v, R } = await world([acc(I1)]);
    expect((await v.overrule("ann", R.DE, { fingerprint: I1, reason: "mine" })).status).toBe(200);
    expect((await v.item(I1)).state).toBe("confirmed");
    const B = await assign(v, R.RV);
    const before = await v.snapshot(R.RV);
    const res = await decide(v, "ann", B, {
      review: R.RV,
      dispositions: [dis(I1), def(I2, dayOf(v.w.clock, 30)), acc(I3), dis(I2)],
      agent: DEPUTY,
    });
    expect(res.status, JSON.stringify(res.json)).toBe(422);
    expect(res.json.code).toBe("stage-decide-invalid");
    expect(res.json.problems).toStrictEqual([
      `disposition of ${I1}: decided by ann`,
      `disposition of ${I2}: until ${dayOf(v.w.clock, 30)} is outside 1 to 14 days from ${v.today}`,
      `disposition of ${I3}: ${B} may not decide S1 items (may_decide: S2, S3)`,
      `disposition of ${I2}: listed twice`,
    ]);
    expect(await v.snapshot(R.RV)).toStrictEqual(before);
  });
});

describe("RL-34 AC-04 plan checks of decides_for", () => {
  it("test_AC04_validate_policies", () => {
    const step = (o: Record<string, unknown>) => PlanStep.parse({ id: "d", repo: "r", kind: "review", title: "t", brief: "b", decides_for: "G1.review", ...o });
    expect(validatePolicies([step({ mode: "headless", may_set: ["accepted"], may_decide: ["S3"], max_defer_days: 7 })], undefined)).toStrictEqual([`step "d": max_defer_days needs deferred in may_set`]);
    expect(validatePolicies([step({ mode: "headless", may_set: ["accepted", "deferred"], may_decide: ["S3"], max_defer_days: 7 })], undefined)).toStrictEqual([]);
    expect(validatePolicies([step({ may_set: ["confirmed"] })], undefined)).toStrictEqual([`step "d": decides_for needs mode: headless`, `step "d": decides_for may set only accepted, deferred, dismissed`]);
    expect(validatePolicies([step({ mode: "headless" })], undefined)).toStrictEqual([`step "d": decides_for needs may_set`]);
    expect(PlanStep.safeParse({ id: "d", repo: "r", kind: "review", title: "t", brief: "b", decides_for: "review" }).success).toBe(false);
  });
});

describe("RL-34 AC-05 the tool surfaces and the feature", { timeout: 120_000 }, () => {
  it("test_AC05_mcp_cli_profile_feature", async () => {
    expect(HUB_FEATURES).toContain("stage-decide-remote");
    expect("file" in parseProfile("extends: read-only+checks\nallow: [mcp__mesh__mesh_decide]\nchecks: ['mesh decide *']\n")).toBe(true);
    expect(parseProfile("extends: read-only\nallow: [mcp__mesh__mesh_dispose]\n")).toStrictEqual({ error: "profiles may not allow mcp__mesh__mesh_dispose" });
    const { v, R } = await world();
    const B = await assign(v, R.RV, "ann", false);
    await v.w.hook(v.ann, "SessionStart", 71);
    const c = await v.w.tool(v.ann, 71, "mesh_claim", { step: B });
    expect(c.isError, c.text).toBeFalsy();
    const t = await v.w.tool(v.ann, 71, "mesh_decide" as never, { review: R.RV, dispositions: [acc(I1)] });
    expect(t.isError, t.text).toBeFalsy();
    expect(t.text).toBe(`Decided 1 item(s) of ${R.RV}: ${I1} accepted (was confirmed).`);
    expect((await v.item(I1)).history.at(-1)).toMatchObject({ via: "stage", decider: { kind: "agent", key: `${REPO}/deputy` }, step: B });
    const cli = await v.k.r.cli(v.ann, ["decide", R.RV, I2, "dismissed", "--reason", "noise", "--step", B]);
    expect(cli.code, cli.err).toBe(0);
    expect(cli.out.trim()).toBe(`decided ${I2}: dismissed (was confirmed)`);
    const bad = await v.k.r.cli(v.ann, ["decide", R.RV, I3, "accepted", "--reason", "x", "--step", B]);
    expect(bad.code).toBe(1);
    expect(bad.err).toContain("may not decide S1 items");
  });
});
