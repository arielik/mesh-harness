// Real tmux on a private server (`tmux -L`). Skipped when tmux isn't installed.
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { afterAll, describe, expect, it } from "vitest";
import type { Runner } from "./exec.ts";
import { attachArgv, capturePane, hasSession, killServer, listWindows, newSession, newWindow, paneExists, pasteToPane, serverFromEnv } from "./tmux.ts";

let haveTmux = true;
try {
  execFileSync("tmux", ["-V"]);
} catch {
  haveTmux = false;
}

const o = { socketName: `meshtest-${process.pid}` };
afterAll(async () => {
  if (haveTmux) await killServer(o);
});

async function waitFor(pane: string, text: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const s = await capturePane(pane, o);
    if (s.includes(text)) return s;
    await new Promise((r) => setTimeout(r, 100));
  }
  return capturePane(pane, o);
}

describe.skipIf(!haveTmux)("tmux adapter (real tmux)", () => {
  it("creates sessions and windows and returns pane ids", async () => {
    const pane = await newSession("mesh", { name: "first", cwd: tmpdir(), argv: ["cat"] }, o);
    expect(pane).toMatch(/^%\d+$/);
    expect(await hasSession("mesh", o)).toBe(true);
    expect(await hasSession("nope", o)).toBe(false);
    const second = await newWindow("mesh", { name: "second", cwd: tmpdir(), argv: ["cat"], env: { MESH_TEST: "1" } }, o);
    expect(second).not.toBe(pane);
    expect(await paneExists(second, o)).toBe(true);
    expect(await paneExists("%9999", o)).toBe(false);
  });

  it("pastes text and presses Enter", async () => {
    const pane = await newWindow("mesh", { name: "paste", cwd: tmpdir(), argv: ["cat"] }, o);
    expect(await pasteToPane(pane, "hello from mesh", o)).toBe(true);
    const screen = await waitFor(pane, "hello from mesh");
    // cat echoes the line back once Enter is pressed: the text appears twice.
    expect(screen.split("hello from mesh").length - 1).toBeGreaterThanOrEqual(2);
  });

  it("test_RL56_listWindows_real_server: lists the window names of a session (RL-56)", async () => {
    await newSession("lw", { name: "mesh", cwd: tmpdir(), argv: ["cat"] }, o);
    await newWindow("lw", { name: "other one", cwd: tmpdir(), argv: ["cat"] }, o);
    expect(await listWindows("lw", o)).toEqual(["mesh", "other one"]);
    expect(await listWindows("no-such-session", o)).toEqual([]);
  });

  it("reads the server from $TMUX", () => {
    expect(serverFromEnv("/tmp/tmux-501/default,123,0")).toEqual({ socketPath: "/tmp/tmux-501/default" });
    expect(serverFromEnv(undefined)).toBeUndefined();
  });
});

describe("listWindows and attachArgv (fake runner, RL-56)", () => {
  function fake(result: { code: number; stdout: string; stderr?: string }) {
    const calls: { cmd: string; args: readonly string[] }[] = [];
    const runner: Runner = async (cmd, args) => {
      calls.push({ cmd, args });
      return { stderr: "", ...result };
    };
    return { calls, runner };
  }

  it("test_RL56_listWindows_args: asks tmux for the window names of the exact session", async () => {
    const f = fake({ code: 0, stdout: "mesh\nwork\n" });
    expect(await listWindows("mesh", { runner: f.runner, socketName: "t" })).toEqual(["mesh", "work"]);
    expect(f.calls).toEqual([{ cmd: "tmux", args: ["-L", "t", "list-windows", "-t", "=mesh:", "-F", "#{window_name}"] }]);
  });

  it("test_RL56_listWindows_failure: returns [] when tmux fails", async () => {
    const f = fake({ code: 1, stdout: "", stderr: "can't find session: mesh" });
    expect(await listWindows("mesh", { runner: f.runner })).toEqual([]);
    expect(f.calls[0]?.args).toEqual(["list-windows", "-t", "=mesh:", "-F", "#{window_name}"]);
  });

  it("test_RL56_listWindows_empty: returns [] for an empty answer", async () => {
    const f = fake({ code: 0, stdout: "" });
    expect(await listWindows("mesh", { runner: f.runner })).toEqual([]);
  });

  it("test_RL56_attachArgv_servers: builds the attach argv for each kind of server", () => {
    expect(attachArgv("mesh", "mesh")).toEqual(["tmux", "attach-session", "-t", "=mesh:mesh"]);
    expect(attachArgv("mesh", "mesh", { socketName: "t" })).toEqual(["tmux", "-L", "t", "attach-session", "-t", "=mesh:mesh"]);
    expect(attachArgv("s", "w", { socketPath: "/tmp/sock" })).toEqual(["tmux", "-S", "/tmp/sock", "attach-session", "-t", "=s:w"]);
  });
});
