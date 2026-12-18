// Real tmux on a private server (`tmux -L`). Skipped when tmux isn't installed.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterAll, describe, expect, it } from "vitest";
import type { Runner } from "./exec.ts";
import {
  attachArgv,
  capturePane,
  hasSession,
  killServer,
  listWindows,
  newSession,
  newWindow,
  paneCurrentCommand,
  paneExists,
  panePid,
  pasteToPane,
  respawnPane,
  serverFromEnv,
  setPaneOption,
} from "./tmux.ts";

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

  it("test_RL57_panePid_and_command_real_server: reads the pane's pid and foreground program (RL-57)", async () => {
    const pane = await newSession("rl57pid", { name: "pid", cwd: tmpdir(), argv: ["cat"] }, o);
    const pid = await panePid(pane, o);
    expect(pid).toBeGreaterThan(0);
    // Right after new-session the pane's process can still be the forked tmux server, before its exec.
    for (let i = 0; i < 100 && (await paneCurrentCommand(pane, o)) !== "cat"; i++) await new Promise((r) => setTimeout(r, 20));
    if (existsSync(`/proc/${pid}/comm`)) expect(readFileSync(`/proc/${pid}/comm`, "utf8").trim()).toBe("cat");
    expect(await paneCurrentCommand(pane, o)).toBe("cat");
    expect(await panePid("%9999", o)).toBeUndefined();
    expect(await paneCurrentCommand("%9999", o)).toBeUndefined();
  });

  it("test_RL57_remain_on_exit_and_respawn_real_server: keeps an exited pane and respawns it with separate argv items (RL-57)", async () => {
    const pane = await newSession("rl57respawn", { name: "respawn", cwd: tmpdir(), argv: ["cat"] }, o);
    expect(await setPaneOption(pane, "remain-on-exit", "on", o)).toBe(true);
    const shown = execFileSync("tmux", ["-L", o.socketName, "show-options", "-p", "-t", pane, "remain-on-exit"]).toString();
    expect(shown).toContain("remain-on-exit on");
    // A live pane is not respawned (no -k).
    expect((await respawnPane(pane, { argv: ["true"] }, o)).ok).toBe(false);
    const pid = await panePid(pane, o);
    process.kill(pid as number, "SIGTERM");
    for (let i = 0; i < 40; i++) {
      if (execFileSync("tmux", ["-L", o.socketName, "display-message", "-p", "-t", pane, "#{pane_dead}"]).toString().trim() === "1") break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(await paneExists(pane, o)).toBe(true);
    // Each item is one argument: spaces, quotes and $ reach the program as they are.
    const r = await respawnPane(pane, { argv: ["sh", "-c", 'printf "[%s]" "$@"; echo; exec cat', "sh", "a b", "c'd", "$HOME", "-x"], cwd: tmpdir() }, o);
    expect(r).toEqual({ ok: true });
    const screen = await waitFor(pane, "[-x]");
    expect(screen).toContain("[a b][c'd][$HOME][-x]");
    expect(await setPaneOption(pane, "remain-on-exit", undefined, o)).toBe(true);
    const after = execFileSync("tmux", ["-L", o.socketName, "show-options", "-p", "-t", pane]).toString();
    expect(after).not.toContain("remain-on-exit");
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

describe("RL-57 pane helpers (fake runner)", () => {
  function fake(result: { code: number; stdout: string; stderr?: string }) {
    const calls: (readonly string[])[] = [];
    const runner: Runner = async (_cmd, args) => {
      calls.push(args);
      return { stderr: "", ...result };
    };
    return { calls, runner };
  }

  it("test_RL57_panePid_args: asks display-message for #{pane_pid} and parses it", async () => {
    const f = fake({ code: 0, stdout: "4242\n" });
    expect(await panePid("%3", { runner: f.runner, socketPath: "/tmp/s" })).toBe(4242);
    expect(f.calls).toEqual([["-S", "/tmp/s", "display-message", "-p", "-t", "%3", "#{pane_pid}"]]);
    expect(await panePid("%3", { runner: fake({ code: 0, stdout: "\n" }).runner })).toBeUndefined();
    expect(await panePid("%3", { runner: fake({ code: 1, stdout: "" }).runner })).toBeUndefined();
    expect(await panePid("%3", { runner: fake({ code: 0, stdout: "x" }).runner })).toBeUndefined();
  });

  it("test_RL57_paneCurrentCommand_args: asks for #{pane_current_command}", async () => {
    const f = fake({ code: 0, stdout: "bash\n" });
    expect(await paneCurrentCommand("%3", { runner: f.runner })).toBe("bash");
    expect(f.calls).toEqual([["display-message", "-p", "-t", "%3", "#{pane_current_command}"]]);
  });

  it("test_RL57_setPaneOption_args: sets with -p and unsets with -p -u, never -g", async () => {
    const f = fake({ code: 0, stdout: "" });
    expect(await setPaneOption("%3", "remain-on-exit", "on", { runner: f.runner })).toBe(true);
    expect(await setPaneOption("%3", "remain-on-exit", undefined, { runner: f.runner })).toBe(true);
    expect(f.calls).toEqual([
      ["set-option", "-p", "-t", "%3", "remain-on-exit", "on"],
      ["set-option", "-p", "-u", "-t", "%3", "remain-on-exit"],
    ]);
    expect(await setPaneOption("%3", "x", "y", { runner: fake({ code: 1, stdout: "" }).runner })).toBe(false);
  });

  it("test_RL57_respawnPane_args: passes argv as separate arguments after --, with cwd and env", async () => {
    const f = fake({ code: 0, stdout: "" });
    const argv = ["claude", "--resume", "abc", "--name", "my 'odd' name"];
    expect(await respawnPane("%3", { argv, cwd: "/w d", env: { A: "1" } }, { runner: f.runner, socketName: "t" })).toEqual({ ok: true });
    expect(f.calls).toEqual([["-L", "t", "respawn-pane", "-t", "%3", "-c", "/w d", "-e", "A=1", "--", ...argv]]);
  });

  it("test_RL57_respawnPane_failure: reports stderr, and refuses an empty argv without calling tmux", async () => {
    const f = fake({ code: 1, stdout: "", stderr: "pane %3 still active\n" });
    expect(await respawnPane("%3", { argv: ["x"] }, { runner: f.runner })).toEqual({ ok: false, error: "pane %3 still active" });
    const g = fake({ code: 0, stdout: "" });
    expect((await respawnPane("%3", { argv: [] }, { runner: g.runner })).ok).toBe(false);
    expect(g.calls).toEqual([]);
  });
});
