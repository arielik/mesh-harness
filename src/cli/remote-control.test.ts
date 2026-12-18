// RL-57 D7 (plan docs/plans/2026-12-18-claude-restart-rc.md §4.4, §4.5): mesh setup --remote-control,
// mesh status, mesh run's argv. tmux and claude are faked through a Runner; no tmux server is touched.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Runner } from "../mux/index.ts";
import { headlessArgv } from "../core/index.ts";
import { MESH_ENV_RESERVED } from "../core/profiles.ts";
import { resolvePaths } from "../protocol/index.ts";
import { CLI_FEATURES, type Command } from "./commands.ts";
import { meshCommands, type CliEnv } from "./mesh-commands.ts";

const dirs: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise((r) => s.close(r));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "mesh-rc-"));
  dirs.push(d);
  return d;
};

const HELP = "Usage: claude [options]\n  -n, --name <name>\n  --remote-control [name]  Remote Control\n";

/** A fake runner: tmux answers a pane id, `claude --help` answers `help`; every call is recorded. */
function cli(o: { help?: string } = {}) {
  const root = tmp();
  const out: string[] = [];
  const err: string[] = [];
  const calls: string[][] = [];
  const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude") }, root);
  const runner: Runner = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === "claude" && args[0] === "--help") return { code: 0, stdout: o.help ?? HELP, stderr: "" };
    const sub = args[0] === "-L" || args[0] === "-S" ? args[2] : args[0];
    if (cmd === "tmux" && sub === "has-session") return { code: 1, stdout: "", stderr: "can't find session" };
    if (cmd === "tmux" && (sub === "new-session" || sub === "new-window")) return { code: 0, stdout: "%5\n", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  const env: Record<string, string | undefined> = { HOME: root };
  const c: CliEnv = { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, paths, env, cwd: root, self: ["mesh"], version: "0.1.77", runner };
  const cmd = (name: string) => meshCommands(c).find((x) => x.name === name) as Command;
  const cfg = () => JSON.parse(readFileSync(paths.daemonConfig, "utf8")) as { claudeRemoteControl?: boolean };
  /** the argv of the agent window(s): what follows -F #{pane_id} in new-session/new-window */
  const agentArgv = () =>
    calls
      .filter((c) => c[0] === "tmux" && (c.includes("new-session") || c.includes("new-window")))
      .map((c) => c.slice(c.indexOf("#{pane_id}") + 1))
      .filter((a) => a[0] === "claude");
  const probes = () => calls.filter((c) => c[0] === "claude" && c[1] === "--help");
  return { root, out, err, calls, cmd, cfg, env, agentArgv, probes };
}

async function fakeDaemon(): Promise<number> {
  const srv = createServer((req, res) => {
    const body = req.url === "/local/status" ? { hub: "ok", mode: "none", outbox: 0, host: "h" } : { ok: true, port: 0, sessions: 0 };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
  servers.push(srv);
  return new Promise((done) => srv.listen(0, "127.0.0.1", () => done((srv.address() as { port: number }).port)));
}

describe("mesh setup --remote-control and mesh status (REQ-RC-1)", () => {
  it("test_RL57_setup_remote_control: defaults on, setup turns it off and on, rejects other values", async () => {
    const t = cli();
    expect(await t.cmd("setup").run(["--port", "31998", "--no-mcp"])).toBe(0);
    expect(t.cfg().claudeRemoteControl).toBe(true);
    expect(await t.cmd("setup").run(["--remote-control", "off", "--no-mcp"])).toBe(0);
    expect(t.cfg().claudeRemoteControl).toBe(false);
    expect(t.out.join("\n")).toContain("Remote Control is off");
    expect(await t.cmd("setup").run(["--remote-control", "on", "--no-mcp"])).toBe(0);
    expect(t.cfg().claudeRemoteControl).toBe(true);
    expect(t.out.join("\n")).toContain("Remote Control is on");
    expect(await t.cmd("setup").run(["--remote-control", "maybe"])).toBe(2);
    expect(t.err).toEqual(["--remote-control must be on or off"]);
    // Another setup flag keeps the setting.
    expect(await t.cmd("setup").run(["--remote-control", "off", "--no-mcp"])).toBe(0);
    expect(await t.cmd("setup").run(["--tui-tmux", "on", "--no-mcp"])).toBe(0);
    expect(t.cfg().claudeRemoteControl).toBe(false);
  });

  it("test_RL57_status_remote_control: status prints the line only when off, with the reason", async () => {
    const t = cli();
    const port = await fakeDaemon();
    expect(await t.cmd("setup").run(["--port", String(port), "--no-mcp"])).toBe(0);
    t.out.length = 0;
    expect(await t.cmd("status").run([])).toBe(0);
    expect(t.out.some((l) => l.startsWith("remote control"))).toBe(false);
    t.env.MESH_REMOTE_CONTROL = "off";
    t.out.length = 0;
    await t.cmd("status").run([]);
    expect(t.out).toContain("remote control: off (MESH_REMOTE_CONTROL=off in this environment)");
    expect(await t.cmd("setup").run(["--remote-control", "off", "--no-mcp"])).toBe(0);
    t.out.length = 0;
    await t.cmd("status").run([]);
    expect(t.out).toContain("remote control: off (mesh setup --remote-control on)");
  });

  it("test_RL57_cli_feature_and_reserved: CLI_FEATURES has remote-control; MESH_REMOTE_CONTROL is reserved for profiles", () => {
    expect(CLI_FEATURES).toContain("remote-control");
    expect(MESH_ENV_RESERVED).toContain("MESH_REMOTE_CONTROL");
  });
});

describe("mesh run Remote Control (REQ-RC-3)", () => {
  it("test_RL57_run_rc_argv: interactive windows get --remote-control <name>, before --add-dir, one claude --help per run", async () => {
    const t = cli();
    expect(await t.cmd("setup").run(["--port", "31998", "--no-mcp"])).toBe(0);
    const a = join(t.root, "repo-a");
    const b = join(t.root, "repo-b");
    mkdirSync(join(a, ".git"), { recursive: true });
    mkdirSync(join(b, ".git"), { recursive: true });
    expect(await t.cmd("run").run([a, b, "--model", "opus", "--no-tui", "--no-bind", "--socket-name", "meshtest-rc"])).toBe(0);
    expect(t.agentArgv()).toEqual([
      ["claude", "-n", "repo-a", "--model", "opus", "--remote-control", "repo-a"],
      ["claude", "-n", "repo-b", "--model", "opus", "--remote-control", "repo-b"],
    ]);
    expect(t.probes()).toHaveLength(1);
  });

  it("test_RL57_run_rc_off_and_unsupported: off by config, by MESH_REMOTE_CONTROL=off, or when claude lacks it (REQ-RC-3, REQ-RC-4)", async () => {
    const dir = (t: ReturnType<typeof cli>) => {
      const d = join(t.root, "repo");
      mkdirSync(join(d, ".git"), { recursive: true });
      return d;
    };
    const off = cli();
    expect(await off.cmd("setup").run(["--port", "31998", "--remote-control", "off", "--no-mcp"])).toBe(0);
    expect(off.cfg().claudeRemoteControl).toBe(false);
    expect(await off.cmd("run").run([dir(off), "--no-tui", "--no-bind", "--socket-name", "meshtest-rc"])).toBe(0);
    expect(off.agentArgv()).toEqual([["claude", "-n", "repo"]]);
    expect(off.probes()).toHaveLength(0);
    const envOff = cli();
    envOff.env.MESH_REMOTE_CONTROL = "off";
    expect(await envOff.cmd("run").run([dir(envOff), "--no-tui", "--no-bind", "--socket-name", "meshtest-rc"])).toBe(0);
    expect(envOff.agentArgv()).toEqual([["claude", "-n", "repo"]]);
    const old = cli({ help: "Usage: claude [options]\n  --resume [id]\n" });
    expect(await old.cmd("run").run([dir(old), "--no-tui", "--no-bind", "--socket-name", "meshtest-rc"])).toBe(0);
    expect(old.agentArgv()).toEqual([["claude", "-n", "repo"]]);
  });

  it("test_RL57_run_bg_never: --bg never gets --remote-control and never asks claude --help (REQ-RC-3)", async () => {
    const t = cli();
    expect(await t.cmd("setup").run(["--port", "31998", "--no-mcp"])).toBe(0);
    const d = join(t.root, "repo");
    mkdirSync(join(d, ".git"), { recursive: true });
    expect(await t.cmd("run").run([d, "--bg", "--prompt", "do it"])).toBe(0);
    const bg = t.calls.filter((c) => c[0] === "claude" && c[1] === "--bg");
    expect(bg).toEqual([["claude", "--bg", "--name", "repo", "do it"]]);
    expect(t.probes()).toHaveLength(0);
  });

  it("test_RL57_run_opencode_never: an OpenCode window gets no --remote-control", async () => {
    const t = cli();
    const d = join(t.root, "repo");
    mkdirSync(join(d, ".git"), { recursive: true });
    expect(await t.cmd("run").run([d, "--agent", "opencode", "--no-tui", "--no-bind", "--socket-name", "meshtest-rc"])).toBe(0);
    const win = t.calls.filter((c) => c[0] === "tmux" && c.includes("new-session")).map((c) => c.slice(c.indexOf("#{pane_id}") + 1));
    expect(win).toEqual([["opencode", "--standalone"]]);
    expect(t.probes()).toHaveLength(0);
  });

  it("test_RL57_headless_never: a headless run's argv never carries --remote-control (REQ-RC-5)", () => {
    expect(headlessArgv({ claudeBin: "claude", prompt: "p", sessionId: "s", maxTurns: 5, runDir: "/tmp/run" })).not.toContain("--remote-control");
  });
});
