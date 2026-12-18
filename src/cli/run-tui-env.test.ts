// RL-56 r2 m2: the TUI window `mesh run` makes carries MESH_TUI_TMUX=1 when it binds prefix + m (the TUI's hint).
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolvePaths } from "../protocol/index.ts";
import { meshCommands } from "./mesh-commands.ts";

function fake() {
  const calls: string[][] = [];
  const runner = async (_cmd: string, args: readonly string[]) => {
    calls.push([...args]);
    const sub = args.find((a) => !a.startsWith("-") && a !== "meshtest-fake");
    if (sub === "has-session") return { code: 1, stdout: "", stderr: "no session" };
    if (sub === "new-session" || sub === "new-window") return { code: 0, stdout: "%1\n", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  return { calls, runner };
}

async function runIt(extra: string[]) {
  const root = mkdtempSync(join(tmpdir(), "mesh-run-tui-"));
  mkdirSync(join(root, "repo", ".git"), { recursive: true });
  const f = fake();
  const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "st"), CLAUDE_CONFIG_DIR: join(root, "cl") }, root);
  const c = { io: { out: () => {}, err: () => {} }, paths, env: { HOME: root }, cwd: root, self: ["/n", "/s"], version: "0", runner: f.runner };
  const run = meshCommands(c as never).find((x) => x.name === "run") as { run(a: string[]): Promise<number> };
  expect(await run.run([join(root, "repo"), "--socket-name", "meshtest-fake", ...extra])).toBe(0);
  const tui = f.calls.find((a) => a.includes("new-session") && a.includes("/s"));
  return { tui, calls: f.calls };
}

describe("RL-56 r2 m2: mesh run's TUI window", () => {
  it("test_RL56_run_tui_hint: mesh run sets MESH_TUI_TMUX=1 on its TUI window when it binds prefix + m", async () => {
    const r = await runIt([]);
    expect(r.tui).toContain("MESH_TUI_TMUX=1");
    expect(r.calls.some((a) => a.includes("bind-key"))).toBe(true);
  });

  it("test_RL56_run_tui_hint_no_bind: with --no-bind the TUI window gets no MESH_TUI_TMUX (no hint)", async () => {
    const r = await runIt(["--no-bind"]);
    expect(r.tui).toBeDefined();
    expect(r.tui).not.toContain("MESH_TUI_TMUX=1");
    expect(r.calls.some((a) => a.includes("bind-key"))).toBe(false);
  });
});
