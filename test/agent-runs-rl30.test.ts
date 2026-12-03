// RL-30 EA1, EA2: every shared subagent run reaches the hub as `agent.finished` (keyless runs without key
// or label), sent once due, with duration, attempt, outcome, tool calls, skills and the held step; and the
// hub reads that show events keep their 0.1.46 content (REQ-EFFHUB-5).

import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stepFacts } from "../src/core/trail.ts";
import type { Step } from "../src/protocol/index.ts";
import { World, type Json, type Person } from "./helpers/world.ts";

// =============================================================================================
// Hub reads (REQ-EFFHUB-3, -5): AC-01 hub side, AC-15 texts, AC-19
// =============================================================================================

describe("RL-30 hub reads of runs and skill uses", { timeout: 60_000 }, () => {
  let w: World;
  let alice: Person;
  let G: string;
  beforeEach(async () => {
    w = new World();
    await w.start(["alice", "bob", "carol"], { admins: ["carol"] });
    alice = await w.person("alice", "r");
    const g = await w.api(alice, "POST", "/v1/goals", { title: "runs", primaryRepo: "r" });
    G = g.json.id as string;
    const p = await w.api(alice, "POST", `/v1/goals/${G}/plan`, { approve: true, steps: [{ id: "a", repo: "r", kind: "implement", title: "a", brief: "do a" }] });
    expect(p.status).toBe(201);
  });
  afterEach(() => w.stop());

  const sync = async (events: Record<string, unknown>[]) => {
    const r = await w.api(alice, "POST", "/v1/sync", { events, counts: {}, sessions: [], machine: { share: "all" } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
  };
  const ev = (type: string, payload: Record<string, unknown>, o: { step?: string; sid?: string } = {}) => ({ id: randomUUID(), at: w.clock, type, ...o, payload });
  const keyless = (sid: string, step?: string) => ev("agent.finished", { role: "Explore", finished: w.clock }, { sid, ...(step ? { step } : {}) });
  const keyed = (sid: string, step?: string) => ev("agent.finished", { key: "ROW-42", label: "reviewer:ROW-42:r1", role: "reviewer", finished: w.clock }, { sid, ...(step ? { step } : {}) });
  const skill = (sid: string, step?: string) => ev("session.skill_used", { skill: "mesh", source: "tool", model: "haiku" }, { sid, ...(step ? { step } : {}) });

  it("test_AC01_hub_side_activity_events_timeline", async () => {
    const s2Run = keyless("s2");
    const s1Run = keyless("s1", `${G}.a`);
    const s1Keyed = keyed("s1", `${G}.a`);
    const s1Skill = skill("s1", `${G}.a`);
    await sync([s2Run, s1Run, s1Keyed, s1Skill]);
    const bob = await w.login("bob");
    const carol = await w.login("carol");
    for (const token of [bob.token, carol.token, alice.login.token]) {
      const live = await w.call(token, "GET", "/v1/live");
      expect(live.status).toBe(200);
      const ids = new Set((live.json.activity as Json[]).map((e) => e.seq));
      const all = await w.hub.svc.events(0, 1000);
      const seqOf = (id: string) => all.find((e) => e.id === id)?.seq;
      expect(ids.has(seqOf(s2Run.id))).toBe(false);
      expect(ids.has(seqOf(s1Run.id))).toBe(false);
      expect(ids.has(seqOf(s1Skill.id))).toBe(false);
      expect(ids.has(seqOf(s1Keyed.id))).toBe(true);
    }
    const svc = await w.hub.svc.serviceToken("feed");
    const events = ((await w.call(svc, "GET", "/v1/events?after=0&limit=1000")).json.events as Json[]).map((e) => e.id);
    for (const e of [s2Run, s1Run, s1Keyed, s1Skill]) expect(events).toContain(e.id);
    const timeline = (await w.api(alice, "GET", `/v1/goals/${G}/timeline`)).json.timeline as Json[];
    const texts = timeline.map((t) => t.text);
    expect(texts).toContain("Explore finished");
    expect(texts).toContain("reviewer finished reviewer:ROW-42:r1");
    expect(timeline.some((t) => t.type === "session.skill_used")).toBe(false);
  });

  it("test_AC15_describe_skill_used", async () => {
    // A skill use on its own: not in the timeline, but its text is defined for any other reader.
    const { describeEvent } = await import("../src/hub/service.ts");
    expect(describeEvent("session.skill_used", `${G}.a`, { skill: "mesh" })).toBe("used skill mesh");
    expect(describeEvent("agent.finished", `${G}.a`, { role: "Explore" })).toBe("Explore finished");
  });

  it("test_AC19_activity_keeps_other_events", async () => {
    // Five step.* events, then 45 keyless runs and skill uses: the 40 newest shown still hold the five.
    const base = (await w.hub.svc.events(0, 1000)).length;
    for (let i = 0; i < 5; i++) await w.hub.svc.store.appendEvent({ at: w.clock, type: "step.noted", user: "alice", goal: G, step: `${G}.a`, payload: {} });
    const flood = Array.from({ length: 45 }, (_, i) => (i % 2 ? keyless("s1", `${G}.a`) : skill("s1", `${G}.a`)));
    await sync(flood);
    const activity = (await w.api(alice, "GET", "/v1/live")).json.activity as Json[];
    expect(activity.filter((e) => e.type === "step.noted")).toHaveLength(5);
    expect(activity.length).toBeGreaterThanOrEqual(Math.min(40, base + 5));
  });
});

describe("RL-30 AC-19 stepFacts ignores runs and skill uses", () => {
  it("test_AC19_models_and_segments", () => {
    const step = { id: "G1.a", goal: "G1" } as Step;
    const base = [
      { at: 1_000, type: "step.claimed", user: "ann", sid: "s1", step: "G1.a", payload: {} },
      { at: 2_000, type: "session.turn_started", user: "ann", sid: "s1", step: "G1.a", payload: { model: "opus", delivered: false } },
      { at: 3_000, type: "session.turn_stopped", user: "ann", sid: "s1", step: "G1.a", payload: {} },
    ];
    const extra = [
      { at: 4_000, type: "agent.finished", user: "ann", sid: "s1", step: "G1.a", payload: { role: "Explore", model: "haiku", finished: 4_000 } },
      { at: 4_500, type: "agent.finished", user: "ann", sid: "s9", step: "G1.a", payload: { key: "K", role: "reviewer", model: "haiku", finished: 4_500 } },
      { at: 5_000, type: "session.skill_used", user: "ann", sid: "s1", step: "G1.a", payload: { skill: "mesh", source: "tool", model: "haiku" } },
    ];
    const without = stepFacts(step, base);
    const withRuns = stepFacts(step, [...base, ...extra]);
    expect(withRuns.models).toEqual(["opus"]);
    expect(withRuns).toStrictEqual(without);
  });
});
