// RL-33 step 4: the daemon wiring is importable, and a restart request ends `mesh up` cleanly and
// re-executes it with its own flags. Temp paths, a loopback port and fakes only: no real signal,
// no service manager, no `claude`.
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { newConfig } from "../src/cli/context.ts";
import { resolvePaths, type DaemonConfig } from "../src/protocol/index.ts";
import { stopWaiter, upCommand, type UpDeps } from "../src/up.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

const refused = (port: number) =>
  new Promise<boolean>((r) => {
    const sock = connect(port, "127.0.0.1");
    sock.once("connect", () => {
      sock.destroy();
      r(false);
    });
    sock.once("error", () => r(true));
  });

const script = join(import.meta.dirname, "..", "src", "main.ts");

async function setup() {
  const home = mkdtempSync(join(tmpdir(), "mesh-up-"));
  dirs.push(home);
  const env = {
    HOME: home,
    USER: "tester",
    PATH: "/usr/bin:/bin",
    MESH_CONFIG_DIR: join(home, "config"),
    MESH_STATE_DIR: join(home, "state"),
    CLAUDE_CONFIG_DIR: join(home, "claude"),
    OPENCODE_CONFIG_DIR: join(home, "opencode"),
    MESH_BACKFILL: "off",
    MESH_CLAUDE_BIN: "/bin/false",
  };
  const paths = resolvePaths(env, home);
  mkdirSync(paths.configDir, { recursive: true });
  mkdirSync(paths.stateDir, { recursive: true });
  const config: DaemonConfig = { ...newConfig(await freePort()), updateCheck: false };
  writeFileSync(paths.daemonConfig, JSON.stringify(config));
  const signals = new EventEmitter();
  const reexecCalls: { argv: readonly string[]; env: Record<string, string | undefined> }[] = [];
  const errs: string[] = [];
  let started!: Parameters<NonNullable<UpDeps["onStarted"]>>[0];
  let markReady!: () => void;
  const ready = new Promise<void>((r) => (markReady = r));
  const onStarted: NonNullable<UpDeps["onStarted"]> = (ctx) => {
    started = ctx;
    markReady();
  };
  const deps: UpDeps = {
    onStarted,
    io: { out: () => {}, err: (t) => errs.push(t) },
    paths,
    env,
    self: ["/opt/node/bin/node", script],
    version: "0.0.0-test",
    execArgv: ["--max-old-space-size=512"],
    signals,
    reexec: async (argv, e) => {
      reexecCalls.push({ argv, env: e });
      return 7;
    },
    overrides: {
      listAgents: async () => [],
      shells: () => new Map(),
      paste: async () => false,
      paneText: async () => undefined,
      wakeBackground: async () => ({ ok: false }),
      notify: async () => false,
      launchStep: async () => ({ ok: false, error: "test" }),
      log: () => {},
    },
  };
  return { env, paths, config, signals, reexecCalls, errs, deps, onStarted, ready, ctx: () => started };
}

const health = async (port: number, key: string) => (await fetch(`http://127.0.0.1:${port}/local/health`, { headers: { "x-mesh-key": key } })).status;

// Each test starts a real daemon (and one the Solo hub); a loaded full run needs more than 5 s.
describe("upCommand (RL-33 step 4)", { timeout: 30_000 }, () => {
  it("test_restart_request_stops_cleanly_and_reexecutes_up_with_its_flags", async () => {
    const t = await setup();
    const run = upCommand(t.deps).run(["--no-solo"]);
    await t.ready;
    expect(await refused(t.config.port)).toBe(false);
    t.ctx().restart();
    expect(await run).toBe(7);
    expect(t.reexecCalls).toHaveLength(1);
    expect(t.reexecCalls[0]?.argv).toEqual(["/opt/node/bin/node", "--max-old-space-size=512", script, "up", "--no-solo"]);
    expect(t.reexecCalls[0]?.env).toBe(t.env);
    expect(await refused(t.config.port)).toBe(true);
    expect(t.signals.listenerCount("SIGINT") + t.signals.listenerCount("SIGTERM")).toBe(0);
    expect(t.errs.join("\n")).toMatch(/restarting the daemon in place/);
    // The store was closed: a second daemon opens it and starts on the same port.
    const again = await setup();
    const second = upCommand({ ...t.deps, signals: again.signals, onStarted: again.onStarted }).run(["--no-solo"]);
    await again.ready;
    expect(await refused(t.config.port)).toBe(false);
    again.signals.emit("SIGTERM");
    expect(await second).toBe(0);
  });

  it("test_signal_ends_up_without_reexec", async () => {
    const t = await setup();
    const run = upCommand(t.deps).run(["--no-solo"]);
    await t.ready;
    t.signals.emit("SIGINT");
    expect(await run).toBe(0);
    expect(t.reexecCalls).toEqual([]);
    expect(await refused(t.config.port)).toBe(true);
    expect(t.signals.listenerCount("SIGINT") + t.signals.listenerCount("SIGTERM")).toBe(0);
  });

  it("test_restart_stops_the_solo_hub_too", async () => {
    const t = await setup();
    const run = upCommand(t.deps).run([]);
    await t.ready;
    const solo = JSON.parse(readFileSync(t.paths.soloCredentials, "utf8")) as { hub: string };
    expect((await fetch(`${solo.hub}/healthz`)).ok).toBe(true);
    t.ctx().restart();
    expect(await run).toBe(7);
    await expect(fetch(`${solo.hub}/healthz`)).rejects.toThrow();
    expect(t.reexecCalls[0]?.argv.slice(-1)).toEqual(["up"]);
  });

  it("test_failed_reexec_says_how_to_start_again", async () => {
    const t = await setup();
    const run = upCommand({ ...t.deps, reexec: async () => Promise.reject(new Error("reexec: the terminal is still in raw mode")) }).run(["--no-solo"]);
    await t.ready;
    t.ctx().restart();
    expect(await run).toBe(1);
    expect(t.errs.join("\n")).toMatch(/could not restart itself \(reexec: the terminal is still in raw mode\); start it again with: mesh up/);
  });

  it("test_upgradeHeld_follows_the_lock_in_the_state_dir", async () => {
    const t = await setup();
    const run = upCommand(t.deps).run(["--no-solo"]);
    await t.ready;
    const lock = join(t.paths.stateDir, "upgrade.lock");
    expect(t.ctx().upgradeHeld()).toBe(false);
    writeFileSync(lock, JSON.stringify({ pid: process.pid, startedAt: Date.now(), phase: "install" }));
    expect(t.ctx().upgradeHeld()).toBe(true);
    unlinkSync(lock);
    expect(t.ctx().upgradeHeld()).toBe(false);
    t.signals.emit("SIGTERM");
    expect(await run).toBe(0);
  });

  it("test_the_daemon_answers_while_up", async () => {
    const t = await setup();
    const run = upCommand(t.deps).run(["--no-solo"]);
    await t.ready;
    expect(await health(t.config.port, t.config.key)).toBe(200);
    t.signals.emit("SIGTERM");
    expect(await run).toBe(0);
  });
});

describe("stopWaiter", () => {
  it("test_a_request_before_the_wait_ends_it_at_once", async () => {
    const signals = new EventEmitter();
    const w = stopWaiter(signals);
    w.request();
    expect(await w.wait()).toBe("restart");
    expect(signals.listenerCount("SIGTERM")).toBe(0);
  });

  it("test_a_signal_ends_it_and_a_later_request_does_nothing", async () => {
    const signals = new EventEmitter();
    const w = stopWaiter(signals);
    const p = w.wait();
    signals.emit("SIGTERM");
    expect(await p).toBe("signal");
    w.request();
    expect(signals.listenerCount("SIGINT")).toBe(0);
  });
});
