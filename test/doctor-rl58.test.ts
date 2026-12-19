// RL-58 WP1: `mesh doctor` reports tmux escape-time above 50 ms, with a fake tmux runner (no tmux starts).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RunResult, Runner } from "../src/claude/index.ts";
import { resolvePaths } from "../src/protocol/index.ts";
import { meshCommands, type CliEnv } from "../src/cli/mesh-commands.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });

async function doctor(tmux: (args: readonly string[]) => RunResult): Promise<{ out: string; calls: string[][] }> {
  const root = mkdtempSync(join(tmpdir(), "mesh-doctor-"));
  dirs.push(root);
  const calls: string[][] = [];
  const runner: Runner = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === "claude" && args[0] === "--version") return ok("2.1.352 (Claude Code)\n");
    if (cmd === "tmux") return tmux(args);
    return ok();
  };
  const out: string[] = [];
  const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude") }, root);
  const c: CliEnv = { io: { out: (t) => out.push(t), err: () => undefined }, paths, env: {}, cwd: root, self: ["mesh"], version: "0.0.0", runner };
  const cmd = meshCommands(c).find((x) => x.name === "doctor") as { run(a: string[]): Promise<number> };
  await cmd.run([]);
  return { out: out.join("\n"), calls };
}

describe("RL-58 WP1 mesh doctor: tmux escape-time", () => {
  it("test_RL58_WP1_doctor_warns_on_slow_escape_time", async () => {
    const { out, calls } = await doctor((args) => (args[0] === "-V" ? ok("tmux 3.4\n") : ok("500\n")));
    expect(calls).toContainEqual(["tmux", "show", "-sv", "escape-time"]);
    expect(out).toContain("! tmux escape-time is 500 ms: Esc waits that long in tmux; add `set -s escape-time 10` to ~/.tmux.conf");
  });

  it("test_RL58_WP1_doctor_quiet_on_fast_escape_time", async () => {
    const { out } = await doctor((args) => (args[0] === "-V" ? ok("tmux 3.5\n") : ok("10\n")));
    expect(out).toContain("✓ tmux");
    expect(out).not.toContain("escape-time");
  });

  it("test_RL58_WP1_doctor_skips_without_a_tmux_server", async () => {
    const { out } = await doctor((args) => (args[0] === "-V" ? ok("tmux 3.4\n") : { code: 1, stdout: "", stderr: "no server running on /tmp/tmux-1/default\n" }));
    expect(out).toContain("✓ tmux");
    expect(out).not.toContain("escape-time");
  });

  it("test_RL58_WP1_doctor_no_tmux_no_escape_check", async () => {
    const { out, calls } = await doctor(() => ({ code: 127, stdout: "", stderr: "not found" }));
    expect(out).toContain("! tmux not found");
    expect(calls).not.toContainEqual(["tmux", "show", "-sv", "escape-time"]);
  });
});
