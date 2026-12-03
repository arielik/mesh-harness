// RL-30 skill capture (EA4): the two hooks, `mesh setup` / `mesh doctor` by Claude Code version,
// the daemon's `session.skill_used` and `skills` on runs, and the hub's handling of the new event.

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RunResult, Runner } from "../src/claude/index.ts";
import { meshCommands, type CliEnv } from "../src/cli/mesh-commands.ts";
import { resolvePaths } from "../src/protocol/index.ts";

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
