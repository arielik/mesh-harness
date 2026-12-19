// RL-56 F1 (plan §3, §7 WP-3): the start decision, the bootstrap into tmux, its wiring in the CLI.

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { run, type Runner } from "../mux/index.ts";
import type { Command } from "./commands.ts";
import { meshCommands, type CliEnv } from "./mesh-commands.ts";
import { DaemonConfig, resolvePaths } from "../protocol/index.ts";
import { bootstrapTmux, findOnPath, NO_TMUX_NOTICE, TMUX_LOOP_NOTICE, tmuxStartDecision, tuiArgsForTmux } from "./tui-tmux.ts";

const dirs: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise((r) => s.close(r));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "mesh-tui-tmux-"));
  dirs.push(d);
  return d;
}

/** A folder with an executable file named tmux (never run: the runner is a fake). */
function fakeTmuxDir(): string {
  const d = tmp();
  writeFileSync(join(d, "tmux"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(d, "tmux"), 0o755);
  return d;
}

describe("tmuxStartDecision (plan §3.1, row by row)", () => {
  const base = { env: {}, isTTY: true, noTmuxFlag: false, configOn: true, tmuxAvailable: true };
  it("test_RL56_decision_rule_1: 1: inside tmux runs here, whatever else", () => {
    expect(tmuxStartDecision({ ...base, env: { TMUX: "/tmp/tmux-1/default,1,0", MESH_TUI_TMUX: "1" }, tmuxAvailable: false })).toEqual({ kind: "run" });
  });
  it("test_RL56_decision_rule_1_empty: 1: an empty TMUX does not count as inside tmux", () => {
    expect(tmuxStartDecision({ ...base, env: { TMUX: "" } })).toEqual({ kind: "bootstrap", session: "mesh" });
  });
  it("test_RL56_decision_rule_2: 2: no TTY runs here (runTui gives its own error)", () => {
    expect(tmuxStartDecision({ ...base, isTTY: false, tmuxAvailable: false })).toEqual({ kind: "run" });
  });
  it("test_RL56_decision_rule_3: 3: --no-tmux, MESH_TMUX=off or tuiTmux false run here, without a notice", () => {
    expect(tmuxStartDecision({ ...base, noTmuxFlag: true, tmuxAvailable: false })).toEqual({ kind: "run" });
    expect(tmuxStartDecision({ ...base, env: { MESH_TMUX: "off", MESH_TUI_TMUX: "1" } })).toEqual({ kind: "run" });
    expect(tmuxStartDecision({ ...base, configOn: false })).toEqual({ kind: "run" });
  });
  it("test_RL56_decision_rule_4: 4: already bootstrapped once and still no TMUX: run with the loop notice", () => {
    expect(tmuxStartDecision({ ...base, env: { MESH_TUI_TMUX: "1" }, tmuxAvailable: false })).toEqual({ kind: "run", notice: TMUX_LOOP_NOTICE });
  });
  it("test_RL56_decision_rule_5: 5: tmux missing: run with the install notice", () => {
    expect(tmuxStartDecision({ ...base, tmuxAvailable: false })).toEqual({ kind: "run", notice: NO_TMUX_NOTICE });
  });
  it("test_RL56_decision_rule_6: 6: otherwise bootstrap, session mesh unless --session", () => {
    expect(tmuxStartDecision(base)).toEqual({ kind: "bootstrap", session: "mesh" });
    expect(tmuxStartDecision({ ...base, session: "work" })).toEqual({ kind: "bootstrap", session: "work" });
    expect(tmuxStartDecision({ ...base, env: { MESH_TMUX: "on" } })).toEqual({ kind: "bootstrap", session: "mesh" });
  });
});

describe("tuiArgsForTmux and findOnPath", () => {
  it("drops --no-tmux and --session NAME, keeps the rest (REQ-AT-8)", () => {
    expect(tuiArgsForTmux(["--columns", "name,ctx", "--no-tmux", "--session", "w"])).toEqual(["--columns", "name,ctx"]);
    expect(tuiArgsForTmux(["--session=w", "-o", "name"])).toEqual(["-o", "name"]);
  });
  it("finds an executable on PATH, skips non-executables and folders", () => {
    const a = tmp();
    const b = fakeTmuxDir();
    writeFileSync(join(a, "tmux"), "not executable");
    mkdirSync(join(tmp(), "tmux"));
    expect(findOnPath("tmux", `${a}:${b}`)).toBe(join(b, "tmux"));
    expect(findOnPath("tmux", a)).toBeUndefined();
    expect(findOnPath("tmux", undefined)).toBeUndefined();
    expect(findOnPath(join(b, "tmux"), "")).toBe(join(b, "tmux"));
  });
});

interface Call {
  args: readonly string[];
}

/** A fake tmux: has-session answers `has`, list-windows answers `windows`, `fail` names a subcommand that fails. */
function fakeTmux(o: { has: boolean; windows?: readonly string[]; fail?: string }) {
  const calls: Call[] = [];
  const runner: Runner = async (cmd, args) => {
    expect(cmd).toBe("tmux");
    calls.push({ args });
    const sub = args[0];
    if (sub === o.fail) return { code: 1, stdout: "", stderr: `${sub}: boom\n` };
    if (sub === "has-session") return { code: o.has ? 0 : 1, stdout: "", stderr: "" };
    if (sub === "list-windows") return { code: 0, stdout: (o.windows ?? []).join("\n") + "\n", stderr: "" };
    if (sub === "new-session" || sub === "new-window") return { code: 0, stdout: "%7\n", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  return { calls, runner, subs: () => calls.map((c) => c.args[0]) };
}

function boot(t: ReturnType<typeof fakeTmux>, o: { path?: string; reexecThrows?: boolean; env?: Record<string, string> } = {}) {
  const execs: { argv: readonly string[]; env: Record<string, string | undefined> }[] = [];
  const err: string[] = [];
  const path = o.path ?? fakeTmuxDir();
  const env = { PATH: path, HOME: "/home/x", ...o.env };
  const p = bootstrapTmux({
    session: "mesh",
    cwd: "/work/here",
    self: ["/opt/node/bin/node", "/opt/mesh/dist/main.mjs"],
    tuiArgs: ["--columns", "name,ctx"],
    env,
    runner: t.runner,
    reexec: async (argv, e) => {
      if (o.reexecThrows) throw new Error("reexec: the terminal is still in raw mode");
      execs.push({ argv, env: e });
      return 3;
    },
    stderr: (l) => err.push(l),
  });
  return { p, execs, err, path, env };
}

describe("bootstrapTmux (plan §3.2)", () => {
  it("test_RL56_bootstrap_creates_session: REQ-AT-1, REQ-AT-8: no session: creates it with the TUI window, binds prefix + m, attaches", async () => {
    const t = fakeTmux({ has: false });
    const b = boot(t);
    expect(await b.p).toEqual({ kind: "attached", code: 3 });
    // RL-58 WP5: then prefix + J (list-keys shows it free, so bind-key).
    expect(t.subs()).toEqual(["has-session", "new-session", "bind-key", "list-keys", "bind-key"]);
    expect(t.calls[0]?.args).toEqual(["has-session", "-t", "=mesh"]);
    expect(t.calls[1]?.args).toEqual([
      "new-session", "-d", "-s", "mesh", "-x", "220", "-y", "50",
      "-n", "mesh", "-c", "/work/here", "-e", "MESH_TUI_TMUX=1", "-e", `PATH=${b.path}`, "-P", "-F", "#{pane_id}",
      "/opt/node/bin/node", "/opt/mesh/dist/main.mjs", "tui", "--columns", "name,ctx",
    ]);
    expect(t.calls[2]?.args).toEqual(["bind-key", "m", "switch-client", "-t", "=mesh:mesh"]);
    expect(b.execs).toEqual([{ argv: [join(b.path, "tmux"), "attach-session", "-t", "=mesh:mesh"], env: b.env }]);
    expect(b.err).toEqual([]);
  });

  it("test_RL56_bootstrap_reuses_window: REQ-AT-2: the session has a mesh window: no second TUI, just attach", async () => {
    const t = fakeTmux({ has: true, windows: ["mesh", "repo"] });
    const b = boot(t);
    expect(await b.p).toEqual({ kind: "attached", code: 3 });
    expect(t.subs()).toEqual(["has-session", "list-windows", "bind-key", "list-keys", "bind-key"]);
    expect(t.calls[1]?.args).toEqual(["list-windows", "-t", "=mesh:", "-F", "#{window_name}"]);
    // RL-56 r1 N1: a reused session gets prefix + m too.
    expect(t.calls[2]?.args).toEqual(["bind-key", "m", "switch-client", "-t", "=mesh:mesh"]);
    expect(b.execs).toHaveLength(1);
  });

  it("test_RL56_bootstrap_adds_window: REQ-AT-3: the session lacks a mesh window: adds one, then attaches", async () => {
    const t = fakeTmux({ has: true, windows: ["repo"] });
    const b = boot(t);
    expect(await b.p).toEqual({ kind: "attached", code: 3 });
    expect(t.subs()).toEqual(["has-session", "list-windows", "new-window", "bind-key", "list-keys", "bind-key"]);
    expect(t.calls[2]?.args.slice(0, 6)).toEqual(["new-window", "-d", "-t", "=mesh:", "-n", "mesh"]);
    // RL-56 r1 N1: the added window is not index 0: bind it by name.
    expect(t.calls[3]?.args).toEqual(["bind-key", "m", "switch-client", "-t", "=mesh:mesh"]);
    expect(t.calls[2]?.args).toContain("MESH_TUI_TMUX=1");
    expect(b.execs).toHaveLength(1);
  });

  it("test_RL56_bootstrap_fallback_tmux_error: REQ-AT-7: a tmux failure prints one line, attaches nothing, falls back", async () => {
    for (const [o, subs] of [
      [{ has: false, fail: "new-session" }, ["has-session", "new-session"]],
      [{ has: true, windows: [], fail: "new-window" }, ["has-session", "list-windows", "new-window"]],
    ] as const) {
      const t = fakeTmux(o);
      const b = boot(t);
      const r = await b.p;
      expect(r.kind).toBe("fallback");
      expect(t.subs()).toEqual(subs);
      expect(b.execs).toEqual([]);
      expect(b.err).toHaveLength(1);
      expect(b.err[0]).toMatch(/^mesh: could not start tmux \(tmux new-(session|window) failed: new-(session|window): boom\); running without it$/);
    }
  });

  it("test_RL56_bootstrap_fallback_no_tmux: tmux not on PATH: falls back before any tmux call", async () => {
    const t = fakeTmux({ has: false });
    const b = boot(t, { path: tmp() });
    expect(await b.p).toEqual({ kind: "fallback", error: "tmux not found on PATH" });
    expect(t.calls).toEqual([]);
    expect(b.err).toEqual(["mesh: could not start tmux (tmux not found on PATH); running without it"]);
  });

  it("test_RL56_bootstrap_fallback_reexec: reexec refusing falls back too", async () => {
    const t = fakeTmux({ has: true, windows: ["mesh"] });
    const b = boot(t, { reexecThrows: true });
    expect(await b.p).toEqual({ kind: "fallback", error: "reexec: the terminal is still in raw mode" });
    // RL-56 r2 m4: the list in tmux exists by now, so the line does not say "running without it".
    expect(b.err).toEqual(["mesh: could not attach to tmux (reexec: the terminal is still in raw mode); running here too, the list in tmux stays (tmux attach -t mesh)"]);
  });
});

// A real tmux on a named socket (never the default server): the runner adds -L to every call.
const tmuxOk = (await run("tmux", ["-V"])).code === 0;
const sock = `meshtest-tuitmux-${process.pid}`;
afterAll(async () => {
  if (tmuxOk) await run("tmux", ["-L", sock, "kill-server"]);
});

describe.skipIf(!tmuxOk)("bootstrapTmux on a real tmux (-L socket)", () => {
  it("test_RL56_bootstrap_real_server: creates the session once, then reuses its mesh window", async () => {
    const runner: Runner = (cmd, args, opts) => run(cmd, ["-L", sock, ...args], opts);
    const real = (await run("sh", ["-c", "command -v tmux"])).stdout.trim();
    const execs: (readonly string[])[] = [];
    const go = () =>
      bootstrapTmux({
        session: "meshtt",
        cwd: tmpdir(),
        self: ["/bin/sh", "-c", "sleep 30"],
        tuiArgs: [],
        env: { PATH: process.env.PATH },
        runner,
        reexec: async (argv) => {
          execs.push(argv);
          return 0;
        },
        stderr: () => undefined,
      });
    expect(await go()).toEqual({ kind: "attached", code: 0 });
    expect(await go()).toEqual({ kind: "attached", code: 0 });
    const w = await run("tmux", ["-L", sock, "list-windows", "-t", "=meshtt:", "-F", "#{window_name}"]);
    expect(w.stdout.trim().split("\n")).toEqual(["mesh"]);
    expect(execs).toEqual([
      [real, "attach-session", "-t", "=meshtt:mesh"],
      [real, "attach-session", "-t", "=meshtt:mesh"],
    ]);
  });
});

function cli() {
  const root = tmp();
  const out: string[] = [];
  const err: string[] = [];
  const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude") }, root);
  const runner: Runner = async () => ({ code: 0, stdout: "", stderr: "" });
  const env: Record<string, string | undefined> = {};
  const c: CliEnv = { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, paths, env, cwd: root, self: ["mesh"], version: "0.1.76", runner };
  const cmd = (name: string) => meshCommands(c).find((x) => x.name === name) as Command;
  return { out, err, cmd, paths, env };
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

describe("mesh setup --tui-tmux and mesh status", () => {
  it("test_RL56_config_tuiTmux: daemon.json without tuiTmux parses to true; false stays false", () => {
    const base = DaemonConfig.parse({ port: 31998, key: "k".repeat(32) });
    expect(base.tuiTmux).toBe(true);
    expect(DaemonConfig.parse({ port: 31998, key: "k".repeat(32), tuiTmux: false }).tuiTmux).toBe(false);
  });

  it("test_RL56_config_tuiTmux_setup: defaults on, setup turns it off and on, rejects other values", async () => {
    const t = cli();
    expect(await t.cmd("setup").run(["--port", "31998", "--no-mcp"])).toBe(0);
    const cfg = () => JSON.parse(readFileSync(t.paths.daemonConfig, "utf8")) as { tuiTmux?: boolean };
    expect(cfg().tuiTmux).toBe(true);
    expect(await t.cmd("setup").run(["--tui-tmux", "off", "--no-mcp"])).toBe(0);
    expect(cfg().tuiTmux).toBe(false);
    expect(t.out.join("\n")).toContain("mesh opened outside tmux runs the list where it is");
    expect(await t.cmd("setup").run(["--tui-tmux", "on", "--no-mcp"])).toBe(0);
    expect(cfg().tuiTmux).toBe(true);
    expect(t.out.join("\n")).toContain('starts (or reuses) tmux session "mesh"');
    expect(await t.cmd("setup").run(["--tui-tmux", "maybe"])).toBe(2);
    expect(t.err).toEqual(["--tui-tmux must be on or off"]);
  });

  it("test_RL56_config_tuiTmux_status: status prints the line only when off", async () => {
    const t = cli();
    const port = await fakeDaemon();
    expect(await t.cmd("setup").run(["--port", String(port), "--no-mcp"])).toBe(0);
    t.out.length = 0;
    expect(await t.cmd("status").run([])).toBe(0);
    expect(t.out.some((l) => l.startsWith("tui tmux"))).toBe(false);
    t.env.MESH_TMUX = "off";
    t.out.length = 0;
    await t.cmd("status").run([]);
    expect(t.out).toContain("tui tmux: off (MESH_TMUX=off in this environment)");
    expect(await t.cmd("setup").run(["--tui-tmux", "off", "--no-mcp"])).toBe(0);
    t.out.length = 0;
    await t.cmd("status").run([]);
    expect(t.out).toContain("tui tmux: off (mesh setup --tui-tmux on)");
  });

  it("tui rejects --session without a name", async () => {
    const t = cli();
    expect(await t.cmd("setup").run(["--port", "31997", "--no-mcp"])).toBe(0);
    expect(await t.cmd("tui").run(["--session"])).toBe(2);
    expect(t.err.join("\n")).toContain("--no-tmux");
  });

  it("tui rejects a --session name with . or : (tmux rewrites them; RL-56 r1 N3)", async () => {
    const t = cli();
    expect(await t.cmd("setup").run(["--port", "31997", "--no-mcp"])).toBe(0);
    for (const name of ["a.b", "a:b", "--session=x.y"]) {
      const args = name.startsWith("--") ? [name] : ["--session", name];
      expect(await t.cmd("tui").run(args)).toBe(2);
    }
  });
});
