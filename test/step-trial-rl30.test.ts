// RL-30 EA3: `trial: true` on every step and run event of a trial goal (REQ-STRIAL-1 to -4), set by the
// hub for its own events through `emit` and for synced `agent.finished` / `session.skill_used`.

import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { HUB_FEATURES } from "../src/protocol/index.ts";
import { body, DAY, MIN, Pk, T0, TWO_HL, type Bare } from "./helpers/pulse-kit.ts";
import type { Json } from "./helpers/world.ts";

let k: Pk;
afterEach(async () => {
  await k?.stop();
});

const ofGoal = (G: string) => (e: Json) => e.goal === G || (typeof e.step === "string" && e.step.startsWith(`${G}.`));
const stepOrRun = (e: Json) => /^(step|run)\./.test(e.type as string);

/**
 * Fire p-1 (trial or not); drive its first step through offer, accept, run, park, resume, done; the second
 * becomes ready, is accepted and fails with a reopen of the first.
 */
async function drive(m: Bare, trial: boolean): Promise<string> {
  const res = await k.act("ann", "p-1", "fire", trial ? { trial: true } : {});
  expect(res.status, JSON.stringify(res.json)).toBe(201);
  const G = res.json.slot.goal as string;
  const a = `${G}.run`;
  const ok = async (verb: string, b: Record<string, unknown> = {}, token = m.token) => {
    const r = await k.stepAct(token, a, verb, b);
    expect(r.status, `${verb} ${a}: ${JSON.stringify(r.json)}`).toBe(200);
  };
  await ok("accept");
  await ok("run", { state: "started", runId: `r-${G}` });
  await ok("park", { reason: "check" }, k.tok.ann);
  await ok("resume", { comment: "go on" }, k.tok.ann);
  await ok("accept");
  await ok("done", { summary: "ok" });
  await ok("run", { state: "finished", runId: `r-${G}` });
  const next = await k.stepAct(m.token, `${G}.next`, "accept");
  expect(next.status, JSON.stringify(next.json)).toBe(200);
  const fail = await k.stepAct(m.token, `${G}.next`, "done", { summary: "again", outcome: "fail", reopen: ["run"] });
  expect(fail.status, JSON.stringify(fail.json)).toBe(200);
  return G;
}

describe("RL-30 AC-06 trial on step and run events", { timeout: 60_000 }, () => {
  it("test_AC06_every_step_and_run_event_of_a_trial_goal", async () => {
    k = await Pk.start({ clock: T0 - DAY });
    await k.pulseOk("ann", body({}, "two-hl", TWO_HL));
    const m = await k.bare("ann", "ann-box", { headless: true });
    const T1 = await drive(m, true);
    k.at(T0 - DAY + MIN);
    const G1 = await drive(m, false);
    const all = await k.r.allEvents();
    const trialEvents = all.filter(ofGoal(T1)).filter(stepOrRun);
    const types = new Set(trialEvents.map((e) => e.type));
    for (const t of ["step.ready", "step.offered", "step.accepted", "step.claimed", "run.started", "run.finished", "step.parked", "step.resumed", "step.done", "step.reopened"]) expect(types, t).toContain(t);
    for (const e of trialEvents) expect(e.payload.trial, `${e.type as string} ${e.step as string}`).toBe(true);
    expect(trialEvents.some((e) => e.type === "step.ready" && e.step === `${T1}.next`)).toBe(true);
    for (const e of all.filter(ofGoal(G1)).filter(stepOrRun)) expect("trial" in e.payload, `${e.type as string}`).toBe(false);
    // goal.created and pulse.fired keep their 0.1.46 payloads.
    expect((await k.eventsOfGoal("goal.created", T1))[0].payload.trial).toBe(true);
    expect("trial" in (await k.eventsOfGoal("goal.created", G1))[0].payload).toBe(false);
  });
});

describe("RL-30 AC-07 AC-08 synced events and old events", { timeout: 60_000 }, () => {
  it("test_AC07_synced_agent_and_skill_events", async () => {
    k = await Pk.start({ clock: T0 - DAY });
    await k.pulseOk("ann", body({}, "two-hl", TWO_HL));
    const T1 = (await k.act("ann", "p-1", "fire", { trial: true })).json.slot.goal as string;
    const G1 = (await k.fireOk("ann", "p-1")).goal as string;
    const m = await k.bare("ann", "ann-box");
    const ev = (type: string, step: string | undefined, payload: Record<string, unknown> = {}) => ({ id: randomUUID(), at: k.w.clock, type, ...(step ? { step } : {}), payload });
    const sent = [
      ev("agent.finished", `${T1}.run`, { role: "Explore", finished: 1 }),
      ev("session.skill_used", `${T1}.run`, { skill: "mesh", source: "tool" }),
      ev("agent.finished", `${G1}.run`, { role: "Explore", finished: 1, trial: true }),
      ev("session.skill_used", `${G1}.run`, { skill: "mesh", source: "tool", trial: true }),
      ev("agent.finished", undefined, { role: "Explore", finished: 1, trial: true }),
      ev("session.turn_started", `${T1}.run`, { delivered: false }),
    ];
    const res = await k.w.call(m.token, "POST", "/v1/sync", { events: sent, counts: {}, sessions: [], machine: { share: "steps" } });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    const byId = new Map((await k.r.allEvents()).map((e) => [e.id, e]));
    const got = sent.map((s) => byId.get(s.id)?.payload as Json);
    expect(got[0].trial).toBe(true);
    expect(got[1].trial).toBe(true);
    expect("trial" in got[2]).toBe(false);
    expect("trial" in got[3]).toBe(false);
    expect("trial" in got[4]).toBe(false);
    expect(got[5]).toStrictEqual({ delivered: false, machine: m.machine });
  });

  it("test_AC08_events_before_the_upgrade_stay", async () => {
    k = await Pk.start({ clock: T0 - DAY });
    await k.pulseOk("ann", body({}, "two-hl", TWO_HL));
    const T1 = (await k.act("ann", "p-1", "fire", { trial: true })).json.slot.goal as string;
    // As a 0.1.46 hub wrote them: straight into the log, no trial.
    await k.w.hub.svc.store.appendEvent({ id: "old-1", at: k.w.clock, type: "step.claimed", user: "ann", goal: T1, step: `${T1}.run`, payload: {} });
    await k.w.hub.svc.store.appendEvent({ id: "old-2", at: k.w.clock, type: "agent.finished", user: "ann", step: `${T1}.run`, payload: { key: "K", role: "r" } });
    const res = await k.call("root", "GET", "/v1/events?after=0&limit=1000");
    expect(res.status).toBe(200);
    const old = (res.json.events as Json[]).filter((e) => e.id === "old-1" || e.id === "old-2");
    expect(old.map((e) => e.payload)).toStrictEqual([{}, { key: "K", role: "r" }]);
  });

  it("test_AC15_features", async () => {
    for (const f of ["agent-runs", "skills", "step-trial"]) expect(HUB_FEATURES).toContain(f);
  });
});
