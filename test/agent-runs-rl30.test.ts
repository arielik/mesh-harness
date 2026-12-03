// RL-30 EA1, EA2: every shared subagent run reaches the hub as `agent.finished` (keyless runs without key
// or label), sent once due, with duration, attempt, outcome, tool calls, skills and the held step; and the
// hub reads that show events keep their 0.1.46 content (REQ-EFFHUB-5).

import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scanWorkflowRuns } from "../src/claude/index.ts";
import { stepFacts } from "../src/core/trail.ts";
import type { Step } from "../src/protocol/index.ts";
import { Timers, writeWorkflow, type WfAgent } from "./helpers/runs-kit.ts";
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

// =============================================================================================
// Daemon (REQ-AGRUN-1 to -12): AC-01 to AC-05, AC-18, AC-19 offline path
// =============================================================================================

describe("RL-30 daemon: every finished run", { timeout: 60_000 }, () => {
  let w: World;
  let alice: Person;
  let t: Timers;
  let home: string;
  let G: string;
  beforeEach(async () => {
    w = new World();
    t = new Timers(w);
    w.after = t.after;
    await w.start(["alice", "bob"]);
    alice = await w.person("alice", "r");
    home = mkdtempSync(join(tmpdir(), "mesh-rl30-home-"));
    const g = await w.api(alice, "POST", "/v1/goals", { title: "runs", primaryRepo: "r" });
    G = g.json.id as string;
    expect((await w.api(alice, "POST", `/v1/goals/${G}/plan`, { approve: true, steps: [{ id: "a", repo: "r", kind: "implement", title: "a", brief: "do a" }] })).status).toBe(201);
    w.hook(alice, "SessionStart", 100, { model: "claude-opus-5-5" });
    await w.tool(alice, 100, "mesh_claim", { step: `${G}.a` });
    w.hook(alice, "SessionStart", 200);
  });
  afterEach(async () => {
    await w.stop();
    rmSync(home, { recursive: true, force: true });
  });

  const sub = (kind: "SubagentStart" | "SubagentStop", pid: number, id: string, type: string, transcript?: string) =>
    alice.daemon.handleHook(kind, { session_id: `claude-${pid}`, cwd: alice.repoDir, hook_event_name: kind, agent_id: id, agent_type: type, ...(kind === "SubagentStop" && transcript ? { agent_transcript_path: transcript } : {}) }, {});
  const outboxRuns = () => alice.store.outboxPeek(1000).map((r) => r.value as Json).filter((v) => v.type === "agent.finished");
  const hubRuns = async () => {
    await w.flush();
    return (await w.hub.svc.events(0, 10_000)).filter((e) => e.type === "agent.finished");
  };
  /** Every agent.finished enqueued so far: at the hub after a flush, plus what is still queued. */
  const sent = async () => (await hubRuns()).length + outboxRuns().length;
  const runOf = (id: string) => alice.store.agentRun(id);
  const one = (agents: WfAgent[]) => writeWorkflow(home, agents);

  it("test_AC01_keyless_run_of_a_step_holder", async () => {
    const path = one([{ id: "ak1", label: "explore auth", type: "Explore", state: "done", durationMs: 1178, toolCalls: 3 }]);
    sub("SubagentStart", 100, "ak1", "Explore");
    w.clock += 5_000;
    sub("SubagentStop", 100, "ak1", "Explore", path("ak1"));
    const runs = await hubRuns();
    expect(runs).toHaveLength(1);
    const e = runs[0] as Json;
    expect(e.step).toBe(`${G}.a`);
    expect(e.sid).toBe(w.session(alice, 100).sid);
    expect("key" in e.payload).toBe(false);
    expect("label" in e.payload).toBe(false);
    expect(e.payload).toMatchObject({ role: "Explore", workflow: "sdd-programme", workflow_run: "wf_rl30", model: "claude-opus-5-5", started: expect.any(Number), finished: expect.any(Number) });
    expect(runOf("ak1")?.sent).toBe(true);
  });

  for (const share of ["steps", "me", "all"] as const) {
    it(`test_AC01_keyless_run_without_a_step_under_${share}`, async () => {
      if (share !== "steps") await w.restart(alice, { shareSessions: share });
      const path = one([
        { id: "ak2", label: "explore auth", type: "Explore", state: "done" },
        { id: "ak2b", label: "explore more", type: "Explore", state: "done" },
      ]);
      // Before and after the hub confirmed the level: the same answer.
      sub("SubagentStart", 200, "ak2", "Explore");
      sub("SubagentStop", 200, "ak2", "Explore", path("ak2"));
      expect(outboxRuns()).toHaveLength(share === "all" ? 1 : 0);
      await w.flush();
      sub("SubagentStart", 200, "ak2b", "Explore");
      sub("SubagentStop", 200, "ak2b", "Explore", path("ak2b"));
      expect((await sent())).toBe(share === "all" ? 2 : 0);
      expect(runOf("ak2")?.sent).toBe(true);
      expect(runOf("ak2b")?.sent).toBe(true);
      // A run of a Claude session mesh does not track (no sid).
      const p3 = one([{ id: "ak3", label: "explore more", type: "Explore", state: "done" }]);
      alice.daemon.handleHook("SubagentStop", { session_id: "claude-untracked", cwd: alice.repoDir, hook_event_name: "SubagentStop", agent_id: "ak3", agent_type: "Explore", agent_transcript_path: p3("ak3") }, {});
      expect((await hubRuns()).filter((e) => e.payload.finished !== undefined && e.sid === undefined)).toHaveLength(share === "all" ? 1 : 0);
    });
  }

  it("test_AC02_keyed_run_and_pending_records", async () => {
    const path = one([
      { id: "kk1", label: "reviewer:ROW-42:r1", type: "reviewer", state: "done", result: { verdict: "APPROVED" } },
      { id: "kk2", label: "explore auth", type: "Explore", state: "done" },
    ]);
    for (const id of ["kk1", "kk2"]) {
      sub("SubagentStart", 200, id, id === "kk1" ? "reviewer" : "Explore");
      sub("SubagentStop", 200, id, id === "kk1" ? "reviewer" : "Explore", path(id));
    }
    const runs = await hubRuns();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.payload).toMatchObject({ key: "ROW-42", label: "reviewer:ROW-42:r1", role: "reviewer", outcome: "ok", result: { verdict: "APPROVED" } });
    const pending = join(alice.repoDir, ".git", "mesh", "pending");
    expect(readdirSync(pending)).toEqual(["ROW-42"]);
  });

  it("test_AC03_once_across_reenrichment_backfill_restart", async () => {
    const path = writeWorkflow(home, [{ id: "ak4", label: "explore auth", type: "Explore", state: "done" }], "wf_rl30", alice.repoDir);
    sub("SubagentStart", 100, "ak4", "Explore");
    sub("SubagentStop", 100, "ak4", "Explore", path("ak4"));
    t.advance(16_000);
    (alice.daemon.deps as { scanRuns?: (since: number) => unknown }).scanRuns = (since: number) => scanWorkflowRuns(home, since);
    alice.daemon.backfill();
    expect((await sent())).toBe(1);
    await w.restart(alice);
    (alice.daemon.deps as { scanRuns?: (since: number) => unknown }).scanRuns = (since: number) => scanWorkflowRuns(home, since);
    alice.daemon.backfill();
    t.advance(16_000);
    expect(outboxRuns()).toHaveLength(0);
    expect(await hubRuns()).toHaveLength(1);
  });

  it("test_AC03_runs_before_the_window_are_never_sent", async () => {
    // A run that finished before agent_runs_since, found by backfill; the same scan brings a run of the window.
    const since = w.clock - 1;
    alice.store.setKv("agent_runs_since", String(since));
    const sid = w.session(alice, 100).sid;
    const step = `${G}.a`;
    const base = { claudeSessionId: "claude-100", cwd: alice.repoDir, role: "Explore", sid, step, state: "done" as const };
    const scanned = [
      { ...base, agentId: "old1", startedAt: since - 5_000, finishedAt: since - 1_000 },
      { ...base, agentId: "new1", startedAt: since, finishedAt: since + 1 },
    ];
    (alice.daemon.deps as { scanRuns?: (since: number) => unknown }).scanRuns = () => scanned;
    alice.daemon.backfill();
    t.advance(20_000);
    const runs = await hubRuns();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.at).toBe(since + 1);
    expect(outboxRuns()).toHaveLength(0);
    expect(runOf("new1")?.sent).toBe(true);
    expect(runOf("old1")?.sent).toBeFalsy();
  });

  it("test_AC03_no_credentials_drops_the_run", async () => {
    const creds = readFileSync(alice.credentialsPath, "utf8");
    rmSync(alice.credentialsPath);
    await w.restart(alice);
    const path = one([{ id: "ak5", label: "explore auth", type: "Explore", state: "done" }]);
    sub("SubagentStop", 100, "ak5", "Explore", path("ak5"));
    expect(outboxRuns()).toHaveLength(0);
    expect(runOf("ak5")?.sent).toBe(true);
    writeFileSync(alice.credentialsPath, creds);
    t.advance(20_000);
    expect(outboxRuns()).toHaveLength(0);
    await w.restart(alice);
    t.advance(20_000);
    expect(outboxRuns()).toHaveLength(0);
  });

  it("test_AC04_task_subagent_at_15s", async () => {
    sub("SubagentStart", 100, "task1", "general-purpose");
    w.clock += 4_000;
    sub("SubagentStop", 100, "task1", "general-purpose");
    expect((await sent())).toBe(0);
    t.advance(14_000);
    expect((await sent())).toBe(0);
    t.advance(1_000);
    const runs = await hubRuns();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.payload.duration_ms).toBe(4_000);
    for (const k of ["attempt", "outcome", "tool_calls"]) expect(k in (runs[0]?.payload as object)).toBe(false);
  });

  it("test_AC05_fields_and_outcomes", async () => {
    const path = one([
      { id: "f1", label: "explore a", type: "Explore", state: "done", durationMs: 1178, toolCalls: 3, attempt: 1, result: { verdict: "APPROVED" } },
      { id: "f2", label: "explore b", type: "Explore", state: "error" },
      { id: "f3", label: "explore c", type: "Explore", state: "progress" },
      { id: "f4", label: "explore d", type: "Explore", state: "paused" },
    ]);
    for (const id of ["f1", "f2", "f3", "f4"]) {
      sub("SubagentStart", 100, id, "Explore");
      sub("SubagentStop", 100, id, "Explore", path(id));
    }
    t.advance(15_000);
    const by = new Map((await hubRuns()).map((e) => [e.payload.workflow_run && e.payload.finished && e.id, e.payload as Json]));
    const payloads = [...by.values()];
    expect(payloads).toHaveLength(4);
    const f1 = payloads.find((p) => p.tool_calls === 3) as Json;
    expect(f1).toMatchObject({ outcome: "ok", duration_ms: 1178, attempt: 1, tool_calls: 3, result: { verdict: "APPROVED" } });
    expect(payloads.map((p) => p.outcome).sort()).toEqual(["cancelled", "failed", "ok", "unknown"]);
    for (const p of payloads) for (const v of Object.values(p)) expect(v).not.toBeNull();
  });

  it("test_AC18_waits_for_a_final_state", async () => {
    one([{ id: "w1", label: "explore a", type: "Explore", state: "progress" }]);
    sub("SubagentStart", 100, "w1", "Explore");
    const path = one([{ id: "w1", label: "explore a", type: "Explore", state: "progress" }]);
    sub("SubagentStop", 100, "w1", "Explore", path("w1"));
    expect((await sent())).toBe(0);
    one([{ id: "w1", label: "explore a", type: "Explore", state: "done", durationMs: 2222, toolCalls: 7 }]);
    t.advance(2_000);
    let runs = await hubRuns();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.payload).toMatchObject({ outcome: "ok", duration_ms: 2222, tool_calls: 7 });
    t.advance(13_000);
    expect(await hubRuns()).toHaveLength(1);

    // progress at 0, 2 and 15 s: cancelled at 15 s.
    const p2 = one([{ id: "w2", label: "explore b", type: "Explore", state: "progress" }]);
    sub("SubagentStop", 100, "w2", "Explore", p2("w2"));
    t.advance(14_999);
    expect(await hubRuns()).toHaveLength(1);
    t.advance(1);
    runs = await hubRuns();
    expect(runs).toHaveLength(2);
    expect(runs[1]?.payload.outcome).toBe("cancelled");

    // A keyed run in done at SubagentStop: at once.
    const p3 = one([{ id: "w3", label: "reviewer:ROW-42:r1", type: "reviewer", state: "done" }]);
    sub("SubagentStop", 100, "w3", "reviewer", p3("w3"));
    expect(await hubRuns()).toHaveLength(3);

    // Restarted at 5 s with a run still in progress: the start sweep sends it at 15 s, once.
    const p4 = one([{ id: "w4", label: "explore d", type: "Explore", state: "progress" }]);
    sub("SubagentStop", 100, "w4", "Explore", p4("w4"));
    t.advance(5_000);
    await w.restart(alice);
    t.advance(9_999);
    expect(await hubRuns()).toHaveLength(3);
    t.advance(1);
    expect(await hubRuns()).toHaveLength(4);
    t.advance(30_000);
    expect(await hubRuns()).toHaveLength(4);
  });

  it("test_AC19_offline_step_record_ignores_runs_and_skills", async () => {
    // A second goal held the same way, whose session has no run or skill: its record is the reference.
    const g2 = await w.api(alice, "POST", "/v1/goals", { title: "ref", primaryRepo: "r" });
    const G2 = g2.json.id as string;
    expect((await w.api(alice, "POST", `/v1/goals/${G2}/plan`, { approve: true, steps: [{ id: "a", repo: "r", kind: "implement", title: "a", brief: "do a" }] })).status).toBe(201);
    w.hook(alice, "SessionStart", 300, { model: "claude-opus-5-5" });
    await w.tool(alice, 300, "mesh_claim", { step: `${G2}.a` });
    w.turn(alice, 100, "working");
    w.turn(alice, 300, "working");
    await w.flush();
    await w.stopHub();
    w.clock += 61_000;
    const path = one([
      { id: "o1", label: "reviewer:ROW-42:r1", type: "reviewer", state: "done" },
      { id: "o2", label: "explore a", type: "Explore", state: "done" },
    ]);
    for (const id of ["o1", "o2"]) sub("SubagentStop", 100, id, id === "o1" ? "reviewer" : "Explore", path(id));
    alice.daemon.handleHook("PostToolUse", { session_id: "claude-100", cwd: alice.repoDir, hook_event_name: "PostToolUse", tool_name: "Skill", tool_use_id: "toolu_o", tool_input: { skill: "mesh" }, model: "haiku" }, {});
    const logged = alice.store.eventLogFor(`${G}.a`).map((e) => (e as Json).type);
    expect(logged).toEqual(expect.arrayContaining(["agent.finished", "session.skill_used"]));
    for (const pid of [100, 300]) expect((await w.tool(alice, pid, "mesh_done", { summary: "offline", model: "claude-opus-5-5" })).text).toContain("locally");
    const record = (goal: string, pid: number) =>
      readFileSync(join(alice.repoDir, `.mesh/goals/${goal}/steps/a.md`), "utf8").replaceAll(goal, "GOAL").replaceAll(w.session(alice, pid).sid, "SID");
    const rec = record(G, 100);
    expect(rec).toContain("recorded_offline: true");
    expect(rec).not.toContain("haiku");
    expect(rec).toBe(record(G2, 300));
  });
});
