// Spike S10 (RL-30, REQ-SKILL-1): the skill hooks. Runs real Claude Code (haiku) with the two hooks mesh
// uses for skill capture, PostToolUse matcher "Skill" and UserPromptExpansion, and records what they carry.
// Set MESH_SPIKE_CLAUDE to a Claude Code binary to run another installed version.
//
//   S1  PostToolUse (matcher Skill) fires for a Skill tool call in a main session
//   S2  tool_input.skill is the skill name, with the plugin prefix for a plugin skill
//   S3  inside a workflow agent() run and a Task subagent it carries agent_id and agent_type
//   S4  UserPromptExpansion fires for a typed /<name> with command_name and expansion_type "slash_command"
//   S5  whether a typed /<name> of a skill also fires PostToolUse Skill
//   S6  a settings file holding both hooks loads without an error or warning

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { KEY, MODEL, ROOT, Recorder, forgetProject, note, outdir, sh, sleep, workdir, type Recorded } from "./lib.ts";

const BIN = process.env.MESH_SPIKE_CLAUDE ?? "claude";

async function claudeP(args: string[], cwd: string, timeoutMs = 300_000) {
  const t0 = Date.now();
  const child = spawn(BIN, ["-p", ...args], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
  const code = await new Promise<number>((ok) => child.on("close", (c) => ok(c ?? -1)));
  clearTimeout(timer);
  return { code, stdout, stderr, ms: Date.now() - t0 };
}

/** The two skill hooks, as mesh installs them (async curl), pointed at the recorder. */
export function skillHookSettings(port: number): object {
  const curl = (path: string) => ({
    type: "command",
    async: true,
    command: `curl -s -m 2 -o /dev/null --data-binary @- -H 'Content-Type: application/json' -H 'X-Mesh-Key: ${KEY}' -H "X-Claude-Pid: \${CLAUDE_PID:-$PPID}" http://127.0.0.1:${port}${path}`,
  });
  return {
    hooks: {
      PostToolUse: [{ matcher: "Skill", hooks: [curl("/hook/post-tool-use")] }],
      UserPromptExpansion: [{ hooks: [curl("/hook/prompt-expansion")] }],
      SubagentStart: [{ hooks: [curl("/hook/subagent-start")] }],
    },
  };
}

/** A project skill `hello`, a plugin `spikeplug` with skill `greet`, and a one-agent workflow that calls `hello`. */
export function writeSkillProject(dir: string): string {
  const skill = (root: string, name: string) => {
    mkdirSync(join(root, name), { recursive: true });
    writeFileSync(join(root, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${name} skill for the mesh spike. Use it when asked to run ${name}.\n---\nReply with exactly the word ${name.toUpperCase()}-OK and nothing else.\n`);
  };
  skill(join(dir, ".claude", "skills"), "hello");
  const plugin = join(dir, "plugin");
  mkdirSync(join(plugin, ".claude-plugin"), { recursive: true });
  writeFileSync(join(plugin, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "spikeplug", version: "0.0.1", description: "mesh spike plugin" }));
  skill(join(plugin, "skills"), "greet");
  writeFileSync(
    join(dir, "skills.js"),
    `export const meta = { name: 'spike-skills', description: 'one agent that uses a skill' }
const r = await agent('Call the Skill tool with skill "hello", then reply with its answer.', { label: 'explore skills' })
return { r }
`,
  );
  return plugin;
}

/** What spike S10 found on one Claude Code version (REQ-SKILL-1). */
export interface SkillHookResults {
  version: string;
  s1: boolean;
  s2: boolean;
  s3Task: boolean;
  s3Workflow: boolean;
  s4: boolean;
  s5: boolean;
  s6: boolean;
  postToolUseModel: boolean;
  expansionPromptId: boolean;
}

/** Run the S10 sessions against the recorder; notes go to `<out>/results.md`. */
export async function skillHookResults(name = "skills"): Promise<SkillHookResults> {
  const version = (await sh(BIN, ["--version"])).stdout.trim();
  const tag = version.split(" ")[0] ?? "x";
  const out = outdir(`${name}-${tag}`);
  const dir = workdir(`${name}-${tag}`);
  const log = join(out, "results.md");
  const rec = new Recorder(join(out, "events.jsonl"));
  await rec.start();
  await sh("git", ["init", "-q"], { cwd: dir });
  const plugin = writeSkillProject(dir);
  const settings = join(out, "settings.json");
  writeFileSync(settings, JSON.stringify(skillHookSettings(rec.port), null, 2));
  note(log, `# S10 on ${version}\n`);
  const base = ["--model", MODEL, "--settings", settings, "--strict-mcp-config", "--plugin-dir", plugin, "--allowedTools", "Skill Task Agent Workflow", "--output-format", "text"];
  const post = () => rec.of("/hook/post-tool-use").map((e) => e.body);
  const exp = () => rec.of("/hook/prompt-expansion").map((e) => e.body);
  const show = (b: Record<string, unknown>) => {
    const { tool_response: _r, prompt: _p, transcript_path: _t, ...rest } = b;
    return JSON.stringify(rest);
  };
  const r: SkillHookResults = { version: tag, s1: false, s2: false, s3Task: false, s3Workflow: false, s4: false, s5: false, s6: false, postToolUseModel: false, expansionPromptId: false };
  const inAgent = () => post().some((b) => typeof b.agent_id === "string" && typeof b.agent_type === "string");
  try {
    // S1, S2, S6: a Skill tool call in a main session, project skill and plugin skill.
    const r1 = await claudeP([...base, 'Call the Skill tool with skill "hello", then call it with skill "spikeplug:greet". Reply DONE.'], dir);
    await sleep(3_000);
    // The sign-in expiry warning is not about the settings file; only a hook or settings complaint counts.
    const warn = /hook|settings|matcher|UserPromptExpansion|PostToolUse/i.test(r1.stderr);
    note(log, `## main session\nexit ${r1.code}, ${Math.round(r1.ms / 1000)} s, stderr ${JSON.stringify(r1.stderr.trim().slice(0, 300))}`);
    for (const b of post()) note(log, `PostToolUse ${show(b)}`);
    const names = post().map((b) => (b.tool_input as Record<string, unknown> | undefined)?.skill);
    r.s1 = post().length > 0 && post().every((b) => b.tool_name === "Skill" && b.agent_id === undefined);
    r.s2 = names.includes("hello") && names.includes("spikeplug:greet");
    r.s6 = r1.code === 0 && !warn;
    r.postToolUseModel = post().some((b) => "model" in b);
    note(log, `S1 ${r.s1 ? "yes" : "NO"} · S2 names ${JSON.stringify(names)} · S6 ${r.s6 ? "yes" : "NO"}`);
    note(log, `model in PostToolUse: ${r.postToolUseModel ? "yes" : "no"}`);

    // S4, S5: a typed /hello.
    rec.events.length = 0;
    const r2 = await claudeP([...base, "/hello"], dir);
    await sleep(3_000);
    note(log, `\n## typed /hello\nexit ${r2.code}, stdout ${JSON.stringify(r2.stdout.trim().slice(0, 80))}`);
    for (const b of exp()) note(log, `UserPromptExpansion ${show(b)}`);
    for (const b of post()) note(log, `PostToolUse ${show(b)}`);
    const e = exp()[0];
    r.s4 = !!e && typeof e.command_name === "string" && e.expansion_type === "slash_command";
    r.s5 = post().length > 0;
    r.expansionPromptId = !!e && typeof e.prompt_id === "string";
    note(log, `S4 ${r.s4 ? "yes" : "NO"} · S5 ${r.s5 ? "yes (PostToolUse Skill also fired)" : "no"} · prompt_id ${r.expansionPromptId ? "yes" : "no"}`);

    // S3: a Task subagent.
    rec.events.length = 0;
    const r3 = await claudeP([...base, 'Use the Task tool to start a general-purpose subagent with the prompt: Call the Skill tool with skill "hello" and return its answer. Then reply DONE.'], dir);
    await sleep(3_000);
    note(log, `\n## Task subagent\nexit ${r3.code}`);
    for (const b of post()) note(log, `PostToolUse ${show(b)}`);
    r.s3Task = inAgent();

    // S3: a workflow agent().
    rec.events.length = 0;
    const r4 = await claudeP([...base, "Run the workflow script ./skills.js with the Workflow tool, wait for it to finish, then reply DONE."], dir, 600_000);
    await sleep(3_000);
    note(log, `\n## workflow agent()\nexit ${r4.code}`);
    for (const b of post()) note(log, `PostToolUse ${show(b)}`);
    r.s3Workflow = inAgent();
    note(log, `S3 Task ${r.s3Task ? "yes" : "NO"} · workflow ${r.s3Workflow ? "yes" : "NO"}`);
  } finally {
    await rec.stop();
    forgetProject(dir);
  }
  if (process.env.MESH_SPIKE_FIXTURES) writeSkillFixtures(join(out, "events.jsonl"), tag);
  return r;
}

export async function runSkills(): Promise<void> {
  await skillHookResults();
}

/** The three RL-30 hook fixtures (test/fixtures/claude/hooks/rl30.*.json), from one spike run. */
function writeSkillFixtures(eventsFile: string, version: string): void {
  const recs = readFileSync(eventsFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Recorded);
  const swap = (v: unknown) => {
    let s = JSON.stringify(v);
    for (const [from, to] of [[join(process.env.MESH_SPIKE_TMP ?? tmpdir(), "mesh-spike"), "/work"], [homedir(), "/home/dev"]] as const) s = s.split(from).join(to);
    return JSON.parse(s.replace(/-tmp-mesh-spike-/g, "-work-")) as Record<string, unknown>;
  };
  const pick: [string, (r: Recorded) => boolean][] = [
    ["rl30.PostToolUse.skill", (r) => r.path === "/hook/post-tool-use" && r.body.agent_id === undefined],
    ["rl30.PostToolUse.skill.subagent", (r) => r.path === "/hook/post-tool-use" && typeof r.body.agent_id === "string"],
    ["rl30.UserPromptExpansion", (r) => r.path === "/hook/prompt-expansion"],
  ];
  for (const [name, test] of pick) {
    const r = recs.find(test);
    if (!r) continue;
    const input = swap(r.body);
    if ("tool_response" in input) input.tool_response = "<tool response>";
    if (typeof input.prompt === "string") input.prompt = "<prompt text>";
    const fixture = { claudeCodeVersion: version, mode: "print", claudePidHeaderPresent: r.claudePid !== undefined, input };
    writeFileSync(join(ROOT, "test", "fixtures", "claude", "hooks", `${name}.json`), JSON.stringify(fixture, null, 2) + "\n");
  }
}
