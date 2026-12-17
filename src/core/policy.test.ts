import { describe, expect, it } from "vitest";
import { PlanStep, StepPolicy, type Message, type PlanAc, type Round, type Session, type Step, type StepContext } from "../protocol/index.ts";
import { materialize, reopen } from "./dag.ts";
import * as policyModule from "./policy.ts";
import { agentContext, blindConflict, blindSeparated, judgeDone, policyOf, reopenText, stageCapProblem, staleRounds, validatePolicies } from "./policy.ts";
import { BUILTIN_PRESETS, instantiate, parsePreset, presetText, presetWarnings } from "./presets.ts";
import { MESSAGE_STAGES, messageStage, partition, SESSION_STAGES, sessionStage, stageSummary, STEP_STAGES, stepStage } from "./stages.ts";
import { validatePlan } from "./dag.ts";

const step = (id: string, policy?: StepPolicy, over: Partial<Step> = {}): Step => ({
  id: `G1.${id}`,
  goal: "G1",
  planVersion: 1,
  kind: "implement",
  repo: "r",
  title: id,
  brief: "b",
  deps: [],
  state: "claimed",
  fixCycles: 0,
  updatedAt: 0,
  holderUser: "alice",
  ...(policy ? { policy } : {}),
  ...over,
});
const round = (over: Partial<Round>): Round => ({ n: 1, user: "bob", finishedAt: 1, outcome: "done", ...over });
const ACS: PlanAc[] = [
  { id: "AC-01", text: "a" },
  { id: "AC-02", text: "b" },
];

describe("judgeDone", () => {
  it("passes a step without a policy straight through", () => {
    expect(judgeDone(step("a"), round({}), [], undefined)).toEqual({ action: "done" });
    expect(judgeDone(step("a"), round({ outcome: "fail" }), [], undefined)).toEqual({ action: "fail" });
    expect(judgeDone(step("a"), round({ outcome: "fail" }), ["b"], undefined)).toMatchObject({ action: "reopen", reopen: ["G1.b"] });
  });

  it("reconcile: rejects once when criteria are missing, then parks", () => {
    const s = step("tp", { must_cover: "all" });
    expect(judgeDone(s, round({ acsAddressed: ["AC-01", "AC-02"] }), [], ACS)).toEqual({ action: "done" });
    const first = judgeDone(s, round({ acsAddressed: ["AC-01"] }), [], ACS);
    expect(first).toMatchObject({ action: "reject", missing: ["AC-02"] });
    const again = judgeDone({ ...s, rounds: [round({ reconcile: { missing: ["AC-02"] }, outcome: "fail" })] }, round({ n: 2, acsAddressed: ["AC-01"] }), [], ACS);
    expect(again).toMatchObject({ action: "park" });
  });

  it("a review's verdict reopens its target; the cap and churn park", () => {
    const r = step("review", { target: "spec", max_rounds: 2, park_on: ["churn"] });
    expect(judgeDone(r, round({ verdict: "approved" }), [], undefined)).toEqual({ action: "done" });
    expect(judgeDone(r, round({ verdict: "changes_requested", findings: { new: 3, repeat: 0, regression: 1 } }), [], undefined)).toMatchObject({ action: "reopen", reopen: ["G1.spec"] });
    expect(judgeDone(r, round({ verdict: "changes_requested", findings: { new: 1, repeat: 0, regression: 2 } }), [], undefined)).toMatchObject({ action: "park", reason: expect.stringMatching(/^churn/) });
    expect(judgeDone({ ...r, rounds: [round({ verdict: "changes_requested", outcome: "fail" })] }, round({ n: 2, verdict: "changes_requested" }), [], undefined)).toMatchObject({ action: "park", reason: expect.stringMatching(/max_rounds 2/) });
  });

  it("routes failures by bucket, parks infra and stalls", () => {
    const v = step("verify", { route: { "impl-bug": "develop", "test-bug": "write-tests", infra: "park" }, park_on: ["stall"] });
    expect(judgeDone(v, round({ verdict: "fail", failures: [{ bucket: "impl-bug", ac: "AC-02" }, { bucket: "test-bug" }] }), [], undefined)).toMatchObject({ action: "reopen", reopen: ["G1.develop", "G1.write-tests"] });
    expect(judgeDone(v, round({ verdict: "fail", failures: [{ bucket: "infra" }] }), [], undefined)).toMatchObject({ action: "park" });
    expect(judgeDone(v, round({ verdict: "fail", failures: [{ bucket: "unclear" }] }), [], undefined)).toEqual({ action: "fail" });
    const prior = [round({ outcome: "fail", acs: { "AC-01": "met" } }), round({ n: 2, outcome: "fail", acs: { "AC-01": "met" } })];
    expect(judgeDone({ ...v, rounds: prior }, round({ n: 3, verdict: "fail", acs: { "AC-01": "met" }, failures: [{ bucket: "impl-bug" }] }), [], undefined)).toMatchObject({ action: "park", reason: expect.stringMatching(/^stall/) });
    expect(staleRounds([round({ acs: { a: "met" } }), round({ acs: { a: "met", b: "met" } }), round({ acs: { a: "met" } })])).toBe(1);
  });

  it("tells a reopened step the bucket, criterion and assertion, never the tester's prose", () => {
    const v = step("verify", { blind: ["impl-plan"] });
    expect(reopenText(v, round({ failures: [{ bucket: "impl-bug", ac: "AC-02", assertion: "expected 2 routes" }] }), "the tester's long summary")).toBe("impl-bug AC-02: expected 2 routes");
    expect(reopenText(v, round({ verdict: "fail" }), "secret")).not.toContain("secret");
    expect(reopenText(step("x"), round({}), "plain")).toBe("plain");
  });
});

describe("blind steps", () => {
  const dev = step("develop", { blind: ["write-tests"] }, { rounds: [round({ user: "alice", sid: "s1" })], state: "done", holderUser: undefined });
  const tests = step("write-tests", { blind: ["develop"] }, { state: "ready", holderUser: undefined });
  const verify = step("verify", undefined, { state: "ready", holderUser: undefined });
  const all = [dev, tests, verify];

  it("refuses whoever worked on the other side (either side may declare it)", () => {
    expect(blindConflict(tests, all, { userId: "alice", sid: "s9" }, "person")).toMatch(/blind to G1.develop/);
    expect(blindConflict(tests, all, { userId: "bob", sid: "s2" }, "person")).toBeUndefined();
    expect(blindConflict(verify, all, { userId: "alice" }, "person")).toBeUndefined();
    // Solo: the same person may play both sides, but never from the same session.
    expect(blindConflict(tests, all, { userId: "alice", sid: "s9" }, "session")).toBeUndefined();
    expect(blindConflict(tests, all, { userId: "alice", sid: "s1" }, "session")).toMatch(/this session/);
    const oneSided = step("write-tests", undefined, { state: "ready", holderUser: undefined });
    expect(blindConflict(oneSided, [dev, oneSided], { userId: "alice" }, "person")).toMatch(/blind/);
  });

  it("records whether the sides were kept apart", () => {
    const done = { ...tests, rounds: [round({ user: "bob" })] };
    expect(blindSeparated(done, [dev, done])).toEqual({ steps: ["develop"], separated: true });
    expect(blindSeparated({ ...done, rounds: [round({ user: "alice" })] }, [dev, done])).toEqual({ steps: ["develop"], separated: false });
    expect(blindSeparated(verify, all)).toBeUndefined();
  });

  it("hides blinded and unread dependencies from the agent", () => {
    const comb = step("verify", { blind: ["develop"], reads: ["combine"] }, { deps: ["G1.develop", "G1.combine", "G1.spec"] });
    const ctx: StepContext = {
      step: comb,
      goal: { id: "G1", title: "t", ownerId: "a", state: "in_progress", priority: 3, createdAt: 0, updatedAt: 0 },
      deps: [
        { id: "G1.develop", title: "d", state: "done", summary: "uses a hash map", branch: "impl/x" },
        { id: "G1.combine", title: "c", state: "done", summary: "merged", branch: "impl/x" },
        { id: "G1.spec", title: "s", state: "done", summary: "spec text" },
      ],
      notes: [],
      openQuestions: [],
    };
    const out = agentContext(ctx, [comb, dev]);
    expect(out.deps.map((d) => [d.id, d.summary, d.branch])).toEqual([
      ["G1.develop", "(hidden: this step is blind to it)", undefined],
      ["G1.combine", "merged", "impl/x"],
      ["G1.spec", "(hidden: this step is blind to it)", undefined],
    ]);
    expect(agentContext({ ...ctx, step: step("x") }, [])).toEqual({ ...ctx, step: step("x") });
  });
});

describe("plan rules", () => {
  it("validates references and needs criteria for must_cover", () => {
    const p = (x: object) => ({ id: "a", repo: "r", kind: "verify" as const, title: "t", brief: "b", deps: [], ...x });
    expect(validatePolicies([p({ blind: ["nope"] })], undefined)).toEqual(['step "a": blind names "nope", which is not a step of this plan']);
    expect(validatePolicies([p({ id: "b" }), p({ target: "b" })], undefined)).toContain('step "a": target "b" must also be in deps (the review waits for its fix)');
    expect(validatePolicies([p({ must_cover: "all" })], undefined)).toEqual(['step "a": must_cover needs the plan\'s acs']);
    expect(validatePolicies([p({ acs: ["AC-09"] })], ACS)).toEqual(['step "a": acceptance criterion AC-09 is not in the plan\'s acs']);
    expect(validatePolicies([p({ kind: "gate", route: { infra: "park" } })], undefined)[0]).toMatch(/gate step/);
  });

  it("carries policies into steps and reruns done work downstream of a reopen", () => {
    const steps = materialize("G1", 1, [
      { id: "a", repo: "r", kind: "implement", title: "a", brief: "b", deps: [], role: "developer", blind: ["c"] },
      { id: "b", repo: "r", kind: "merge", title: "b", brief: "b", deps: ["a"] },
      { id: "c", repo: "r", kind: "verify", title: "c", brief: "b", deps: ["b"] },
      { id: "d", repo: "r", kind: "docs", title: "d", brief: "b", deps: [] },
    ], [], 0).upserts;
    expect(steps[0]?.policy).toEqual({ role: "developer", blind: ["c"] });
    expect(steps[1]?.policy).toBeUndefined();
    const done = steps.map((s) => ({ ...s, state: s.id === "G1.c" ? ("blocked" as const) : ("done" as const) }));
    const ch = reopen(done, ["G1.a"], 5);
    expect(ch.map((s) => [s.id, s.state])).toEqual([
      ["G1.a", "ready"],
      ["G1.b", "blocked"],
    ]);
  });
});

describe("templates", () => {
  it("instantiate into valid plans, with or without criteria", () => {
    // RL-3: `audit-relay` needs params (agent, validator, filer); RL-6: `calibrate` needs params (agent,
    // hash); their own tests are in presets.test.ts.
    for (const p of BUILTIN_PRESETS.filter((x) => x.name !== "audit-relay" && x.name !== "calibrate" && x.name !== "spot-check")) {
      const withAcs = instantiate(p, { repo: "frr", goal: "G7", acs: ACS });
      expect(validatePlan(withAcs.steps), p.name).toEqual([]);
      expect(validatePolicies(withAcs.steps, withAcs.acs), p.name).toEqual([]);
      expect(withAcs.steps.every((s) => s.repo === "frr" && !s.brief.includes("{goal}"))).toBe(true);
      const bare = instantiate(p, { repo: "frr" });
      expect(validatePolicies(bare.steps, bare.acs), p.name).toEqual([]);
      expect(bare.steps.some((s) => s.must_cover)).toBe(false);
    }
  });

  it("round-trip as text and warn (only) where a plan departs from them", () => {
    const split = BUILTIN_PRESETS.find((p) => p.name === "sdd-split");
    if (!split) throw new Error("sdd-split missing");
    const back = parsePreset("sdd-split", presetText(split));
    expect(back.plan.steps.map((s) => [s.id, s.kind, s.blind])).toEqual(split.plan.steps.map((s) => [s.id, s.kind, s.blind]));
    const plan = instantiate(split, { repo: "r", acs: ACS }).steps.filter((s) => s.id !== "diff-review").map((s) => (s.id === "write-tests" ? { ...s, blind: undefined } : s));
    expect(presetWarnings(split, plan)).toEqual(['template sdd-split: step "write-tests" changes blind', 'template sdd-split: step "diff-review" (review) is missing']);
  });
});

describe("stage table (owner decision 10)", () => {
  const rand = (n: number) => Math.floor(Math.random() * n);
  const pick = <T>(xs: readonly T[]) => xs[rand(xs.length)] as T;

  it("puts every item in exactly one stage and counts are list lengths (random states)", () => {
    for (let i = 0; i < 200; i++) {
      const steps = Array.from({ length: rand(30) }, (_, j) =>
        step(`s${j}`, undefined, { state: pick(["blocked", "ready", "claimed", "paused", "done", "failed", "parked", "dropped"] as const), kind: pick(["implement", "gate", "verify", "review"] as const) }),
      );
      const parts = partition(steps, stepStage, STEP_STAGES);
      expect(parts.map((p) => p.stage)).toEqual([...STEP_STAGES]);
      expect(parts.reduce((n, p) => n + p.items.length, 0)).toBe(steps.length);
      expect(new Set(parts.flatMap((p) => p.items.map((s) => s.id))).size).toBe(steps.length);
      const summary = stageSummary(steps, stepStage, STEP_STAGES);
      expect(summary.split(" · ").filter(Boolean).reduce((n, x) => n + Number(x.split(" ")[0]), 0)).toBe(steps.length);

      const sessions = Array.from({ length: rand(20) }, (_, j) => ({ sid: `x${j}`, state: pick(["working", "needs_you", "idle", "stalled", "ended"] as const), quiet: Math.random() < 0.3 }) as Session);
      const sp = partition(sessions, sessionStage, SESSION_STAGES);
      expect(sp.reduce((n, p) => n + p.items.length, 0)).toBe(sessions.length);

      const messages = Array.from({ length: rand(10) }, (_, j) => ({ id: j, sid: "x", text: "t", state: pick(["pending", "delivered", "failed"] as const), createdAt: 0 }) as Message);
      expect(partition(messages, messageStage, MESSAGE_STAGES).reduce((n, p) => n + p.items.length, 0)).toBe(messages.length);
    }
  });

  it("sends parked, failed and waiting gates to a person", () => {
    expect(stepStage(step("a", undefined, { state: "parked" }))).toBe("needs a person");
    expect(stepStage(step("a", undefined, { state: "ready", kind: "gate" }))).toBe("needs a person");
    expect(stepStage(step("a", undefined, { state: "ready" }))).toBe("ready");
  });
});

// RL-1 AC-02: validatePolicies on the headless fields (docs/specs/RL-1.md). Steps are passed as raw
// objects so the validator sees the fields whatever the schema does with them.
describe("headless policy", () => {
  const ps = (id: string, over: Record<string, unknown> = {}): PlanStep =>
    ({ id, repo: "r", kind: "implement", title: id, brief: "b", deps: [], ...over }) as unknown as PlanStep;
  const NEED = 'step "s": profile, budget and agent need mode: headless';

  it("test_AC02_gate_not_headless", () => {
    const errs = validatePolicies([ps("g", { kind: "gate", mode: "headless" })], undefined);
    expect(errs).toContain('step "g": a gate step can\'t be headless');
    expect(errs.filter((e) => e.includes("headless"))).toHaveLength(1);
  });

  it.each([
    ["profile", "read-only"],
    ["budget", { turns: 3 }],
    ["agent", "auditor"],
  ] as const)("test_AC02_needs_headless %s", (key, value) => {
    expect(validatePolicies([ps("s", { [key]: value })], undefined)).toStrictEqual([NEED]);
    expect(validatePolicies([ps("s", { [key]: value, mode: "interactive" })], undefined)).toStrictEqual([NEED]);
    // All three at once: still one error.
    expect(validatePolicies([ps("s", { profile: "read-only", budget: { turns: 3 }, agent: "auditor" })], undefined)).toStrictEqual([NEED]);
    // Positive control: with mode headless, no error.
    expect(validatePolicies([ps("s", { [key]: value, mode: "headless" })], undefined)).toStrictEqual([]);
  });

  it("test_AC02_inputs_unknown", () => {
    expect(validatePolicies([ps("s", { mode: "headless", inputs: ["nope"] })], undefined)).toStrictEqual(['step "s": inputs names "nope", which is not a step of this plan']);
  });

  it("test_AC02_inputs_blind_both_sides", () => {
    const BLIND = 'step "s": inputs names "develop", which it is blind to';
    const a = validatePolicies([ps("develop"), ps("s", { mode: "headless", blind: ["develop"], inputs: ["develop"] })], undefined);
    expect(a).toContain(BLIND);
    const b = validatePolicies([ps("develop", { blind: ["s"] }), ps("s", { mode: "headless", inputs: ["develop"] })], undefined);
    expect(b).toContain(BLIND);
  });

  it("test_AC02_keywords", () => {
    const kw = { mode: "headless", inputs: ["previous", "dispositions", "artifacts"] };
    expect(validatePolicies([ps("s", kw)], undefined)).toStrictEqual([]);
    // A step named `artifacts` that s is blind to: the keyword still wins, so no "blind to" error.
    expect(validatePolicies([ps("artifacts"), ps("s", { ...kw, blind: ["artifacts"] })], undefined)).toStrictEqual([]);
    // Positive control: the same plan naming a real step it is blind to is refused.
    expect(validatePolicies([ps("develop"), ps("s", { mode: "headless", blind: ["develop"], inputs: ["develop"] })], undefined)).toContain('step "s": inputs names "develop", which it is blind to');
  });

  it("test_AC02_valid_control", () => {
    const steps = [
      ps("develop"),
      ps("s", { mode: "headless", agent: "auditor", profile: "read-only", budget: { turns: 5, minutes: 10, usd: 1 }, inputs: ["develop", "artifacts"], deps: ["develop"] }),
    ];
    expect(validatePolicies(steps, undefined)).toStrictEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// RL-2 AC-02 (unit): plan validation of `output`, `when`, `consumes`, `may_set` and `policyOf`.
// Written from the spec's contracts only (docs/specs/RL-2.md).

describe("review policy", () => {
  const ps = (id: string, over: Record<string, unknown> = {}): PlanStep =>
    ({ id, repo: "r", kind: "implement", title: id, brief: "b", deps: [], ...over }) as unknown as PlanStep;
  const audit = () => ps("a", { output: "review-record" });
  const GATE = 'step "g": a gate step can\'t have output, consumes, may_set or when';
  const NO_RAISER = 'step "s": consumes needs an earlier step with output: review-record that raises items (through deps)';

  it.each([
    ["output", { output: "review-record" }],
    ["consumes", { consumes: ["open"] }],
    ["may_set", { may_set: ["dismissed"] }],
    ["when", { when: { open: true } }],
  ])("test_AC02_gate_fields %s", (_k, field) => {
    const errs = validatePolicies([audit(), ps("g", { kind: "gate", gate: "R1", deps: ["a"], ...field })], undefined);
    expect(errs.filter((e) => e === GATE)).toHaveLength(1);
    // Control: the same gate without the field is valid.
    expect(validatePolicies([audit(), ps("g", { kind: "gate", gate: "R1", deps: ["a"] })], undefined)).toStrictEqual([]);
  });

  it("test_AC02_may_set_needs_consumes", () => {
    expect(validatePolicies([audit(), ps("s", { deps: ["a"], may_set: ["dismissed"] })], undefined)).toStrictEqual(['step "s": may_set needs consumes']);
  });

  it("test_AC02_when_needs_consumes", () => {
    expect(validatePolicies([audit(), ps("s", { deps: ["a"], when: { open: true } })], undefined)).toStrictEqual(['step "s": when needs consumes (the item states it looks at)']);
  });

  it("test_AC02_when_empty", () => {
    expect(validatePolicies([audit(), ps("s", { deps: ["a"], when: {}, consumes: ["open"] })], undefined)).toStrictEqual(['step "s": when needs open: true or min_severity']);
    // Control: min_severity alone is enough.
    expect(validatePolicies([audit(), ps("s", { deps: ["a"], when: { min_severity: "S2" }, consumes: ["open"] })], undefined)).toStrictEqual([]);
  });

  it("test_AC02_consumes_no_raiser", () => {
    expect(validatePolicies([ps("s", { consumes: ["open"] })], undefined)).toStrictEqual([NO_RAISER]);
    // The only upstream review-record step itself consumes: it raises nothing.
    const errs = validatePolicies([ps("x"), ps("v", { deps: ["x"], output: "review-record", consumes: ["open"] }), ps("s", { deps: ["v"], consumes: ["open"] })], undefined);
    expect(errs).toContain(NO_RAISER);
    // A raising step that is not upstream does not count.
    expect(validatePolicies([audit(), ps("s", { consumes: ["open"] })], undefined)).toStrictEqual([NO_RAISER]);
  });

  it("test_AC02_relay_shape_valid", () => {
    const steps = [
      ps("audit", { mode: "headless", agent: "auditor", output: "review-record", inputs: ["previous"] }),
      ps("validate", { deps: ["audit"], mode: "headless", agent: "validator", output: "review-record", when: { open: true }, consumes: ["open"], may_set: ["confirmed", "dismissed"], inputs: ["dispositions"] }),
      ps("debrief", { deps: ["validate"], output: "review-record", when: { open: true, min_severity: "S2" }, consumes: ["open", "confirmed"], may_set: ["accepted", "dismissed", "deferred"] }),
      ps("file", { deps: ["debrief"], output: "review-record", when: { open: true }, consumes: ["accepted"] }),
    ];
    expect(validatePolicies(steps, undefined)).toStrictEqual([]);
  });

  it("test_AC02_two_deps_away", () => {
    expect(validatePolicies([audit(), ps("build", { deps: ["a"] }), ps("check", { deps: ["build"], consumes: ["open"] })], undefined)).toStrictEqual([]);
  });

  it("test_AC02_exact_set", () => {
    const one = (steps: PlanStep[], text: string) => expect(validatePolicies(steps, undefined)).toStrictEqual([text]);
    one([audit(), ps("g", { kind: "gate", gate: "R1", deps: ["a"], consumes: ["open"] })], GATE);
    one([audit(), ps("s", { deps: ["a"], may_set: ["dismissed"] })], 'step "s": may_set needs consumes');
    one([audit(), ps("s", { deps: ["a"], when: { open: true } })], 'step "s": when needs consumes (the item states it looks at)');
    one([audit(), ps("s", { deps: ["a"], when: {}, consumes: ["open"] })], 'step "s": when needs open: true or min_severity');
    one([ps("s", { consumes: ["open"] })], NO_RAISER);
  });

  it("test_AC02_policyOf_fields", () => {
    const fields = { output: "review-record", when: { open: true, min_severity: "S2" }, consumes: ["open", "confirmed"], may_set: ["dismissed"] };
    const pol = policyOf(ps("s", { deps: ["a"], ...fields })) as Record<string, unknown> | undefined;
    for (const [k, v] of Object.entries(fields)) expect(pol?.[k], k).toStrictEqual(v);
  });
});

// ---------------------------------------------------------------------------------------------
// RL-4 AC-02 (unit): debrief policies — validation messages, defaults and the assignee.
// Written from the spec's contracts only (docs/specs/RL-4.md). `debriefAssignee` is read loosely.

describe("RL-4 AC-02 debrief policies", () => {
  const ps = (id: string, over: Record<string, unknown> = {}): PlanStep =>
    ({ id, repo: "r", kind: "implement", title: id, brief: "b", deps: [], ...over }) as unknown as PlanStep;
  const audit = () => ps("audit", { mode: "headless", agent: "auditor", output: "review-record" });
  const debrief = (over: Record<string, unknown> = {}) => ps("debrief", { kind: "review", deps: ["audit"], mode: "debrief", output: "review-record", may_set: ["accepted", "dismissed", "deferred"], ...over });
  const file = (over: Record<string, unknown> = {}) => ps("file", { deps: ["debrief"], output: "review-record", when: { open: true }, consumes: ["accepted"], ...over });
  const relay = () => [audit(), debrief(), file()];
  const NO_RAISER = 'step "debrief": consumes needs an earlier step with output: review-record that raises items (through deps)';

  it("test_AC02_fixture_valid", () => {
    expect(validatePolicies(relay(), undefined)).toStrictEqual([]);
  });

  it("test_AC02_exact_new_messages", () => {
    expect(validatePolicies([audit(), ps("g", { kind: "gate", gate: "R1", deps: ["audit"], mode: "debrief" })], undefined)).toStrictEqual(['step "g": a gate step can\'t be a debrief']);
    expect(validatePolicies([audit(), debrief(), file({ assignee: "bob" })], undefined)).toStrictEqual(['step "file": assignee needs mode: debrief']);
    const { output: _o, ...noOutput } = debrief() as unknown as Record<string, unknown>;
    expect(validatePolicies([audit(), noOutput as unknown as PlanStep, file()], undefined)).toStrictEqual(['step "debrief": a debrief step needs output: review-record']);
    const { may_set: _m, ...noMaySet } = debrief() as unknown as Record<string, unknown>;
    expect(validatePolicies([audit(), noMaySet as unknown as PlanStep, file()], undefined)).toStrictEqual(['step "debrief": a debrief step needs may_set (the decisions the person may record)']);
    // Control: the assignee on a debrief is fine.
    expect(validatePolicies([audit(), debrief({ assignee: "bob" }), file()], undefined)).toStrictEqual([]);
    expect(validatePolicies([audit(), debrief({ assignee: "@owner" }), file()], undefined)).toStrictEqual([]);
  });

  it.each([
    ["agent", "auditor"],
    ["profile", "read-only"],
    ["budget", { turns: 3 }],
  ] as const)("test_AC02_headless_fields_on_debrief %s", (key, value) => {
    expect(validatePolicies([audit(), debrief({ [key]: value }), file()], undefined)).toStrictEqual(['step "debrief": profile, budget and agent need mode: headless']);
  });

  it("test_AC02_no_raising_upstream", () => {
    expect(validatePolicies([debrief({ deps: [] })], undefined)).toStrictEqual([NO_RAISER]);
    // Control: with the raising audit upstream there is no error.
    expect(validatePolicies([audit(), debrief()], undefined)).toStrictEqual([]);
  });

  it("test_AC02_policyOf_defaults", () => {
    const pol = policyOf(debrief()) as Record<string, unknown> | undefined;
    expect(pol?.mode).toBe("debrief");
    expect(pol?.consumes).toStrictEqual(["open", "confirmed"]);
    expect(pol?.assignee).toBe("@owner");
    expect(pol?.may_set).toStrictEqual(["accepted", "dismissed", "deferred"]);
    const kept = policyOf(debrief({ consumes: ["open"], assignee: "carol" })) as Record<string, unknown> | undefined;
    expect(kept?.consumes).toStrictEqual(["open"]);
    expect(kept?.assignee).toBe("carol");
    // An interactive step gets neither default.
    const plain = (policyOf(ps("x", { role: "dev" })) ?? {}) as Record<string, unknown>;
    expect(plain).not.toHaveProperty("assignee");
    expect(plain).not.toHaveProperty("consumes");
    const cons = (policyOf(ps("y", { deps: ["audit"], consumes: ["open"] })) ?? {}) as Record<string, unknown>;
    expect(cons).not.toHaveProperty("assignee");
    expect(cons.consumes).toStrictEqual(["open"]);
  });

  it("test_AC02_debriefAssignee", async () => {
    const core = (await import("./index.ts")) as Record<string, unknown>;
    const debriefAssignee = core.debriefAssignee as (p: StepPolicy | undefined, owner: string) => string;
    expect(typeof debriefAssignee).toBe("function");
    expect(debriefAssignee(undefined, "alice")).toBe("alice");
    expect(debriefAssignee({ mode: "debrief" } as unknown as StepPolicy, "alice")).toBe("alice");
    expect(debriefAssignee({ mode: "debrief", assignee: "@owner" } as unknown as StepPolicy, "alice")).toBe("alice");
    expect(debriefAssignee({ mode: "debrief", assignee: "bob" } as unknown as StepPolicy, "alice")).toBe("bob");
  });
});

// ---------------------------------------------------------------------------------------------
// RL-6 AC-01 (unit): the `calibration` input keyword. Written from the spec's contracts only
// (docs/specs/RL-6.md).
describe("RL-6 calibration input", () => {
  const ps = (id: string, over: Record<string, unknown> = {}): PlanStep =>
    ({ id, repo: "r", kind: "implement", title: id, brief: "b", deps: [], ...over }) as unknown as PlanStep;

  it("test_AC01_input_keywords", () => {
    const kw = (policyModule as unknown as { INPUT_KEYWORDS: ReadonlySet<string> }).INPUT_KEYWORDS;
    expect(kw.has("calibration")).toBe(true);
    // The RL-1/RL-2 keywords stay.
    for (const k of ["previous", "dispositions", "artifacts"]) expect(kw.has(k), k).toBe(true);
    // A plan with inputs [calibration] and no step of that id passes.
    expect(validatePolicies([ps("calibrate", { kind: "review", inputs: ["calibration"], output: "review-record" })], undefined)).toStrictEqual([]);
    // Control: an unknown input name is still reported.
    expect(validatePolicies([ps("calibrate", { kind: "review", inputs: ["nosuch"], output: "review-record" })], undefined)).toStrictEqual(['step "calibrate": inputs names "nosuch", which is not a step of this plan']);
  });
});

// ---------------------------------------------------------------------------------------------
// RL-31 AC-06 and AC-13 (unit): the stage caps `may_decide` and `max_defer_days`, and the keys
// `skip_on_fail` and `start_within`, in `validatePolicies`, the schema and `policyOf`
// (docs/specs/RL-31.md, REQ-CAP-1, REQ-SKIP-1).

describe("RL-31 stage policy keys", () => {
  const ps = (id: string, over: Record<string, unknown> = {}): PlanStep =>
    ({ id, repo: "r", kind: "review", title: id, brief: "b", deps: [], ...over }) as unknown as PlanStep;
  const audit = () => ps("a", { output: "review-record", mode: "headless" });
  const stage = (over: Record<string, unknown> = {}) => ps("s", { deps: ["a"], output: "review-record", consumes: ["confirmed"], may_set: ["accepted", "deferred", "dismissed"], ...over });
  const debrief = (over: Record<string, unknown> = {}) => ps("s", { deps: ["a"], output: "review-record", mode: "debrief", may_set: ["accepted"], ...over });

  it("test_AC06_may_decide_and_max_defer_days", () => {
    const MD = 'step "s": may_decide needs a consuming stage that is not a debrief';
    const MX = 'step "s": max_defer_days needs a consuming stage that is not a debrief';
    expect(validatePolicies([audit(), debrief({ may_decide: ["S3"] })], undefined)).toStrictEqual([MD]);
    expect(validatePolicies([audit(), ps("s", { deps: ["a"], output: "review-record", may_decide: ["S3"] })], undefined)).toStrictEqual([MD]);
    expect(validatePolicies([audit(), ps("s", { deps: ["a"], may_decide: ["S3"] })], undefined)).toStrictEqual([MD]);
    expect(validatePolicies([audit(), debrief({ max_defer_days: 14 })], undefined)).toStrictEqual([MX]);
    expect(validatePolicies([audit(), stage({ may_set: ["accepted"], max_defer_days: 14 })], undefined)).toStrictEqual(['step "s": max_defer_days needs deferred in may_set']);
    expect(StepPolicy.safeParse({ may_decide: ["S3", "S3"] }).success).toBe(false);
    expect(StepPolicy.safeParse({ max_defer_days: 0 }).success).toBe(false);
    expect(StepPolicy.safeParse({ max_defer_days: 366 }).success).toBe(false);
    // Control: a stage with both keys passes, and policyOf keeps them.
    const ok = stage({ may_decide: ["S3", "S4"], max_defer_days: 14 });
    expect(validatePolicies([audit(), ok], undefined)).toStrictEqual([]);
    expect(policyOf(PlanStep.parse(ok))).toMatchObject({ may_decide: ["S3", "S4"], max_defer_days: 14 });
  });

  it("test_AC13_skip_on_fail_and_start_within", () => {
    const SK = 'step "s": skip_on_fail needs a headless consuming stage';
    expect(validatePolicies([audit(), stage({ skip_on_fail: true })], undefined)).toStrictEqual([SK]);
    expect(validatePolicies([audit(), stage({ skip_on_fail: true, mode: "interactive" })], undefined)).toStrictEqual([SK]);
    expect(validatePolicies([audit(), ps("s", { deps: ["a"], output: "review-record", mode: "headless", skip_on_fail: true })], undefined)).toStrictEqual([SK]);
    expect(validatePolicies([audit(), debrief({ skip_on_fail: true })], undefined)).toStrictEqual([SK]);
    expect(validatePolicies([audit(), stage({ mode: "headless", start_within: "2h" })], undefined)).toStrictEqual(['step "s": start_within needs skip_on_fail']);
    expect(StepPolicy.safeParse({ skip_on_fail: true, start_within: "1m" }).success).toBe(false);
    expect(StepPolicy.safeParse({ skip_on_fail: true, start_within: "8d" }).success).toBe(false);
    expect(StepPolicy.safeParse({ skip_on_fail: false }).success).toBe(false);
    // Control: a headless stage with both passes, and policyOf keeps them.
    const ok = stage({ mode: "headless", skip_on_fail: true, start_within: "2h" });
    expect(validatePolicies([audit(), ok], undefined)).toStrictEqual([]);
    expect(StepPolicy.safeParse({ skip_on_fail: true, start_within: "5m" }).success).toBe(true);
    expect(StepPolicy.safeParse({ skip_on_fail: true, start_within: "7d" }).success).toBe(true);
    expect(policyOf(PlanStep.parse(ok))).toMatchObject({ skip_on_fail: true, start_within: "2h" });
  });

  it("test_AC07_stage_cap_problem", () => {
    const row = (severity: string) => ({ severity }) as never;
    const d = (disposition: string, until?: string) => ({ fingerprint: "aaaaaaaaaaaaaaaa", disposition, reason: "r", ...(until ? { until } : {}) }) as never;
    const p = { may_decide: ["S3", "S4"], max_defer_days: 14 } as StepPolicy;
    expect(stageCapProblem(p, row("S2"), d("accepted"), { kind: "agent" }, "2026-12-05", "G1.deputy")).toBe("G1.deputy may not decide S2 items (may_decide: S3, S4)");
    expect(stageCapProblem(p, row("S3"), d("deferred", "2026-12-20"), { kind: "agent" }, "2026-12-05", "G1.deputy")).toBe("until 2026-12-20 is outside 1 to 14 days from 2026-12-05");
    expect(stageCapProblem(p, row("S3"), d("deferred", "2026-12-05"), { kind: "agent" }, "2026-12-05", "G1.deputy")).toBe("until 2026-12-05 is outside 1 to 14 days from 2026-12-05");
    expect(stageCapProblem(p, row("S3"), d("deferred", "2026-12-19"), { kind: "agent" }, "2026-12-05", "G1.deputy")).toBeUndefined();
    expect(stageCapProblem({} as StepPolicy, row("S1"), d("deferred", "2030-01-01"), { kind: "agent" }, "2026-12-05", "G1.deputy")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------
// RL-50 AC-1 and AC-2 (unit): S2 under `may_decide`, and the S1 floor of a severity-capped stage that
// an agent decides, in `stageCapProblem` (with the new decider parameter) and `validatePolicies`
// (docs/specs/RL-50.md, REQ-S2-1 to REQ-S2-4).

describe("RL-50 S2 under the list and the S1 floor", () => {
  const ps = (id: string, over: Record<string, unknown> = {}): PlanStep =>
    ({ id, repo: "r", kind: "review", title: id, brief: "b", deps: [], ...over }) as unknown as PlanStep;
  const audit = () => ps("a", { output: "review-record", mode: "headless" });
  const stage = (over: Record<string, unknown> = {}) => ps("s", { deps: ["a"], output: "review-record", consumes: ["confirmed"], may_set: ["accepted", "deferred", "dismissed"], ...over });

  it("RL-50 AC-1 stageCapProblem takes the decider and refuses S1 for an agent", () => {
    // REQ-S2-2: stageCapProblem(policy, row, d, decider, today, stepId). The cast keeps this file
    // type-correct before and after the signature change.
    type Cap = (policy: StepPolicy, row: never, d: never, decider: { kind: "agent" | "person" }, today: string, stepId: string) => string | undefined;
    const cap = stageCapProblem as unknown as Cap;
    const row = (severity: string) => ({ severity }) as never;
    const accept = { fingerprint: "aaaaaaaaaaaaaaaa", disposition: "accepted", reason: "r" } as never;
    const agent = { kind: "agent" } as const;
    const person = { kind: "person" } as const;
    const T = "2026-12-05";
    const S1_FLOOR = "G1.deputy may not decide S1 items (S1 always waits for a person)";
    expect(cap({ may_decide: ["S2", "S3", "S4"] } as StepPolicy, row("S2"), accept, agent, T, "G1.deputy")).toBeUndefined();
    expect(cap({ may_decide: ["S3", "S4"] } as StepPolicy, row("S2"), accept, agent, T, "G1.deputy")).toBe("G1.deputy may not decide S2 items (may_decide: S3, S4)");
    expect(cap({ may_decide: ["S1", "S2"] } as StepPolicy, row("S1"), accept, agent, T, "G1.deputy")).toBe(S1_FLOOR);
    expect(cap({ may_decide: ["S1", "S2"] } as StepPolicy, row("S1"), accept, person, T, "G1.deputy")).toBeUndefined();
    expect(cap({} as StepPolicy, row("S1"), accept, agent, T, "G1.deputy")).toBeUndefined();
  });

  it("RL-50 AC-2 validatePolicies refuses S1 in may_decide on a headless step", () => {
    const NO_S1 = (id: string) => `step "${id}": may_decide on a headless step may not list S1 (S1 always waits for a person)`;
    expect(validatePolicies([audit(), stage({ mode: "headless", may_decide: ["S1", "S2"] })], undefined)).toStrictEqual([NO_S1("s")]);
    const remote = PlanStep.parse({ id: "d", repo: "r", kind: "review", title: "t", brief: "b", decides_for: "G1.review", mode: "headless", may_set: ["accepted", "deferred"], may_decide: ["S1", "S2"] });
    expect(validatePolicies([remote], undefined)).toStrictEqual([NO_S1("d")]);
    // Controls: an interactive stage may list S1 (a person may hold it); a headless stage may list S2.
    expect(validatePolicies([audit(), stage({ may_decide: ["S1", "S2"] })], undefined)).toStrictEqual([]);
    expect(validatePolicies([audit(), stage({ mode: "headless", may_decide: ["S2", "S3", "S4"] })], undefined)).toStrictEqual([]);
    // D-4: auto_accept is unchanged.
    const aa = StepPolicy.safeParse({ auto_accept: ["S2"] });
    expect(aa.success).toBe(false);
    expect(JSON.stringify(aa.error?.issues)).toContain("auto_accept takes S3 and S4 only (S1 and S2 always wait for a person)");
  });
});
