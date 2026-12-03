// RL-30 skill capture (EA4): the two hooks, `mesh setup` / `mesh doctor` by Claude Code version,
// the daemon's `session.skill_used` and `skills` on runs, and the hub's handling of the new event.

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RunResult, Runner } from "../src/claude/index.ts";
import { meshCommands, type CliEnv } from "../src/cli/mesh-commands.ts";
import { resolvePaths, type AgentRun, type HookInput } from "../src/protocol/index.ts";
import { Timers, writeWorkflow } from "./helpers/runs-kit.ts";
import { World, type Json, type Person } from "./helpers/world.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "mesh-rl30-"));
  dirs.push(d);
  const w = join(d, "w");
  mkdirSync(w);
  return w;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });

function env(root: string, claude: () => string | undefined) {
  const out: string[] = [];
  const runner: Runner = async (cmd, args) => {
    if (cmd === "claude" && args[0] === "--version") {
      const v = claude();
      return v ? ok(`${v} (Claude Code)\n`) : { code: 127, stdout: "", stderr: "not found" };
    }
    return ok();
  };
  const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude") }, root);
  const c: CliEnv = { io: { out: (t) => out.push(t), err: () => undefined }, paths, env: {}, cwd: root, self: ["mesh"], version: "0.0.0", runner };
  const cmd = (name: string) => meshCommands(c).find((x) => x.name === name) as { run(a: string[]): Promise<number> };
  return { out, cmd, paths };
}

describe("AC-13: mesh setup and mesh doctor by Claude Code version", () => {
  it("installs 8 hooks for Claude Code 2.1.314 and doctor does not miss UserPromptExpansion", async () => {
    const t = env(tmp(), () => "2.1.314");
    expect(await t.cmd("setup").run(["--no-mcp"])).toBe(0);
    expect(t.out.join("\n")).toContain("Installed 8 hooks");
    expect(Object.keys(JSON.parse(readFileSync(t.paths.claudeSettings, "utf8")).hooks)).not.toContain("UserPromptExpansion");
    t.out.length = 0;
    await t.cmd("doctor").run([]);
    expect(t.out.join("\n")).toContain("✓ hooks v3 installed");
    expect(t.out.join("\n")).not.toContain("UserPromptExpansion");
  });

  it("installs 9 hooks for 2.1.322 and later", async () => {
    const t = env(tmp(), () => "2.1.335");
    await t.cmd("setup").run(["--no-mcp"]);
    expect(t.out.join("\n")).toContain("Installed 9 hooks");
    expect(t.out.join("\n")).not.toContain("version not detected");
  });

  it("installs all nine with a notice when the version is not detected", async () => {
    const t = env(tmp(), () => undefined);
    await t.cmd("setup").run(["--no-mcp"]);
    const out = t.out.join("\n");
    expect(out).toContain("Installed 9 hooks");
    expect(out).toContain("Claude Code version not detected: installed UserPromptExpansion, which needs Claude Code 2.1.322 or later.");
  });

  it("reports a missing UserPromptExpansion after Claude Code was upgraded", async () => {
    let v = "2.1.314";
    const t = env(tmp(), () => v);
    await t.cmd("setup").run(["--no-mcp"]);
    v = "2.1.335";
    t.out.length = 0;
    expect(await t.cmd("doctor").run([])).toBe(1);
    expect(t.out.join("\n")).toContain("✗ hooks miss UserPromptExpansion (Claude Code 2.1.335); run: mesh setup");
  });

  it("reports a PostToolUse group without matcher Skill as stale", async () => {
    const t = env(tmp(), () => "2.1.335");
    await t.cmd("setup").run(["--no-mcp"]);
    const j = JSON.parse(readFileSync(t.paths.claudeSettings, "utf8"));
    delete j.hooks.PostToolUse[0].matcher;
    writeFileSync(t.paths.claudeSettings, JSON.stringify(j));
    t.out.length = 0;
    expect(await t.cmd("doctor").run([])).toBe(1);
    expect(t.out.join("\n")).toContain("hooks out of date (PostToolUse)");
    await t.cmd("setup").run(["--no-mcp"]);
    expect(JSON.parse(readFileSync(t.paths.claudeSettings, "utf8")).hooks.PostToolUse[0].matcher).toBe("Skill");
  });
});

// =============================================================================================
// Daemon capture (REQ-SKILL-3 to -8) and the hub (AC-11): fixtures from spike S10
// =============================================================================================

const HOOKS = join(import.meta.dirname, "fixtures", "claude", "hooks");
const fixture = (name: string) => (JSON.parse(readFileSync(join(HOOKS, `${name}.json`), "utf8")) as { input: HookInput }).input;

describe("RL-30 daemon: skill uses", { timeout: 60_000 }, () => {
  let w: World;
  let alice: Person;
  let t: Timers;
  let G: string;
  beforeEach(async () => {
    w = new World();
    t = new Timers(w);
    w.after = t.after;
    await w.start(["alice", "bob", "carol"], { admins: ["carol"] });
    alice = await w.person("alice", "r");
    const g = await w.api(alice, "POST", "/v1/goals", { title: "skills", primaryRepo: "r" });
    G = g.json.id as string;
    expect((await w.api(alice, "POST", `/v1/goals/${G}/plan`, { approve: true, steps: [{ id: "a", repo: "r", kind: "implement", title: "a", brief: "do a" }] })).status).toBe(201);
    w.hook(alice, "SessionStart", 100);
    await w.tool(alice, 100, "mesh_claim", { step: `${G}.a` });
    w.hook(alice, "SessionStart", 200);
  });
  afterEach(() => w.stop());

  const skillEvents = async () => {
    await w.flush();
    return (await w.hub.svc.events(0, 10_000)).filter((e) => e.type === "session.skill_used");
  };
  const outboxSkills = () => alice.store.outboxPeek(1000).map((r) => r.value as Json).filter((v) => v.type === "session.skill_used");
  const post = (pid: number, extra: Partial<HookInput> = {}) =>
    alice.daemon.handleHook("PostToolUse", { ...fixture("rl30.PostToolUse.skill"), session_id: `claude-${pid}`, cwd: alice.repoDir, ...extra }, {});
  const expand = (pid: number, extra: Partial<HookInput> = {}) =>
    alice.daemon.handleHook("UserPromptExpansion", { ...fixture("rl30.UserPromptExpansion"), session_id: `claude-${pid}`, cwd: alice.repoDir, ...extra }, {});

  it("test_AC09_tool_and_command_uses_never_carry_arguments", async () => {
    expect(post(100, { tool_input: { skill: "mesh", args: "secret" }, tool_response: "secret" } as Partial<HookInput>)).toEqual({});
    post(100, { tool_input: { skill: "mesh", args: "secret" }, tool_response: "secret" } as Partial<HookInput>);
    expect(expand(100, { command_name: "/tldr", prompt: "/tldr secret", command_args: "secret" } as Partial<HookInput>)).toEqual({});
    post(100, { tool_name: "Bash", tool_use_id: "toolu_bash" });
    expand(100, { expansion_type: "other", prompt_id: "p-other" });
    post(100, { tool_input: { skill: "../../x y" }, tool_use_id: "toolu_bad" });
    const evs = await skillEvents();
    expect(evs.map((e) => [e.payload.skill, e.payload.source])).toEqual([
      ["mesh", "tool"],
      ["tldr", "command"],
    ]);
    const [tool] = evs;
    expect(tool?.sid).toBe(w.session(alice, 100).sid);
    expect(tool?.step).toBe(`${G}.a`);
    expect(tool?.payload).toMatchObject({ skill: "mesh", source: "tool", repo: "r" });
    expect("agent" in (tool?.payload as object)).toBe(false);
    const dump = JSON.stringify([evs, alice.store.outboxPeek(1000), alice.store.db.all("SELECT value FROM agent_run"), alice.store.db.all("SELECT value FROM session"), alice.logs]);
    expect(dump).not.toContain("secret");
  });

  it("test_AC10_skills_of_a_subagent_run", async () => {
    const home = mkdtempSync(join(tmpdir(), "mesh-rl30-sk-"));
    try {
      const path = writeWorkflow(home, [{ id: "sa1", label: "explore auth", type: "Explore", state: "done" }]);
      alice.daemon.handleHook("SubagentStart", { session_id: "claude-100", cwd: alice.repoDir, hook_event_name: "SubagentStart", agent_id: "sa1", agent_type: "Explore" }, {});
      for (const [i, name] of ["b", "a", "b"].entries()) post(100, { ...fixture("rl30.PostToolUse.skill.subagent"), session_id: "claude-100", cwd: alice.repoDir, agent_id: "sa1", tool_use_id: `toolu_s${i}`, tool_input: { skill: name } } as Partial<HookInput>);
      let evs = await skillEvents();
      expect(evs).toHaveLength(3);
      for (const e of evs) {
        expect(e.payload.agent).toBe("sa1");
        expect("model" in e.payload).toBe(false);
      }
      alice.daemon.handleHook("SubagentStop", { session_id: "claude-100", cwd: alice.repoDir, hook_event_name: "SubagentStop", agent_id: "sa1", agent_type: "Explore", agent_transcript_path: path("sa1") }, {});
      await w.flush();
      const run = (await w.hub.svc.events(0, 10_000)).find((e) => e.type === "agent.finished");
      expect(run?.payload.skills).toEqual(["b", "a"]);
      // A name after the run's event: its own event only.
      post(100, { agent_id: "sa1", tool_use_id: "toolu_late", tool_input: { skill: "late" } } as Partial<HookInput>);
      evs = await skillEvents();
      expect(evs).toHaveLength(4);
      expect(alice.store.agentRun("sa1")?.skills).toEqual(["b", "a"]);
      // The run's model, once it has one, goes on later uses.
      alice.daemon.handleHook("SubagentStart", { session_id: "claude-100", cwd: alice.repoDir, hook_event_name: "SubagentStart", agent_id: "sa2", agent_type: "Explore" }, {});
      alice.store.saveAgentRun({ ...(alice.store.agentRun("sa2") as AgentRun), model: "claude-haiku-5-5" }, undefined, w.clock);
      post(100, { agent_id: "sa2", tool_use_id: "toolu_m", tool_input: { skill: "m" } } as Partial<HookInput>);
      expect((await skillEvents()).at(-1)?.payload.model).toBe("claude-haiku-5-5");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("test_AC10_placeholder_rows_and_the_cap", async () => {
    post(100, { agent_id: "early", tool_use_id: "toolu_e", tool_input: { skill: "x" } } as Partial<HookInput>);
    expect(alice.store.agentRun("early")).toMatchObject({ agentId: "early", role: "agent", cwd: alice.repoDir, skills: ["x"] });
    expect(alice.store.agentRun("early")?.startedAt).toBeUndefined();
    alice.daemon.handleHook("SubagentStart", { session_id: "claude-100", cwd: alice.repoDir, hook_event_name: "SubagentStart", agent_id: "early", agent_type: "Explore" }, {});
    expect(alice.store.agentRun("early")).toMatchObject({ role: "Explore", startedAt: w.clock, skills: ["x"] });
    // Never stopped: never due, never sent, even after a sweep.
    post(100, { agent_id: "never", tool_use_id: "toolu_n", tool_input: { skill: "y" } } as Partial<HookInput>);
    alice.daemon.backfill();
    t.advance(60_000);
    await w.flush();
    expect((await w.hub.svc.events(0, 10_000)).filter((e) => e.type === "agent.finished")).toHaveLength(0);
    // 51 distinct names: the first 50 are kept.
    for (let i = 0; i < 51; i++) post(100, { agent_id: "many", tool_use_id: `toolu_c${i}`, tool_input: { skill: `s${i}` } } as Partial<HookInput>);
    expect(alice.store.agentRun("many")?.skills).toEqual(Array.from({ length: 50 }, (_, i) => `s${i}`));
  });

  it("test_AC11_no_state_change_and_share_levels", async () => {
    const before = structuredClone(w.session(alice, 100));
    post(100);
    expand(100);
    expect(w.session(alice, 100)).toStrictEqual(before);
    // s2 holds no step: nothing under steps or me (before and after the hub confirmed me), one under all.
    post(200, { tool_use_id: "toolu_s2a" });
    expect(outboxSkills().filter((e) => e.sid === w.session(alice, 200).sid).length).toBe(0);
    await w.restart(alice, { shareSessions: "me" });
    post(200, { tool_use_id: "toolu_s2b" });
    await w.flush();
    post(200, { tool_use_id: "toolu_s2c" });
    const sid2 = w.session(alice, 200).sid;
    expect((await skillEvents()).filter((e) => e.sid === sid2)).toHaveLength(0);
    await w.restart(alice, { shareSessions: "all" });
    post(200, { tool_use_id: "toolu_s2d" });
    expect((await skillEvents()).filter((e) => e.sid === sid2)).toHaveLength(1);
    // A UserPromptExpansion with a prompt_id posted twice: one event.
    const n = (await skillEvents()).length;
    expand(100, { prompt_id: "p-twice" });
    expand(100, { prompt_id: "p-twice" });
    expect(await skillEvents()).toHaveLength(n + 1);
    // Hub: not in the timeline, not in anyone's activity; GET /v1/events returns it.
    const timeline = (await w.api(alice, "GET", `/v1/goals/${G}/timeline`)).json.timeline as Json[];
    expect(timeline.some((e) => e.type === "session.skill_used")).toBe(false);
    for (const who of ["alice", "bob", "carol"]) {
      const token = who === "alice" ? alice.login.token : (await w.login(who)).token;
      expect(((await w.call(token, "GET", "/v1/live")).json.activity as Json[]).some((e) => e.type === "session.skill_used")).toBe(false);
    }
    const svc = await w.hub.svc.serviceToken("feed");
    expect(((await w.call(svc, "GET", "/v1/events?after=0&limit=1000")).json.events as Json[]).some((e) => e.type === "session.skill_used")).toBe(true);
  });

  it("test_AC12_command_and_tool_paths_are_independent", async () => {
    // S5 was false on 2.1.322 and 2.1.335 (docs/spikes/s10-skill-hooks.md): a typed /mesh fires no
    // PostToolUse, so a later Skill call of the same name is its own use.
    expand(100, { command_name: "mesh", prompt_id: "p-mesh" });
    post(100, { tool_use_id: "toolu_after", tool_input: { skill: "mesh" } } as Partial<HookInput>);
    expect((await skillEvents()).map((e) => e.payload.source)).toEqual(["command", "tool"]);
  });
});
