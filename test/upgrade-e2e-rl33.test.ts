// RL-33 end to end. AC-13: the daemon wiring (`upCommand` from src/up.ts) restarts itself on
// `POST /local/restart` and a run alive across it is loaded again, never signalled. AC-14: the
// upgrade engine against a real npm prefix and a loopback release: a fixture package with no
// dependencies (test/fixtures/upgrade-package, packed by test/helpers/release-kit.ts), npm isolated
// in a temp folder and offline. No network, no real release, no service manager, no real daemon.
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, connect } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { processStartId } from "../src/claude/index.ts";
import { newConfig } from "../src/cli/context.ts";
import { install, processSpawn, type UpgradeDeps } from "../src/cli/upgrade.ts";
import { upgradeLockPath } from "../src/cli/upgrade-lock.ts";
import { resolvePaths, RunFile, type DaemonConfig } from "../src/protocol/index.ts";
import { upCommand, type UpDeps } from "../src/up.ts";
import { addRelease, fixtureTarball, isolatedNpmEnv, NODE_BIN, npmInstallInto, serveRelease, tempDirs } from "./helpers/release-kit.ts";

const { tmp, cleanup } = tempDirs("mesh-rl33-e2e-");
const children: number[] = [];
afterEach(() => {
  // Only the processes this file started.
  for (const pid of children.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
  cleanup();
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

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// ---- AC-13 ----------------------------------------------------------------------------------

/** A stand-in for a headless run's process: records any SIGTERM, SIGINT or SIGHUP it gets, and lives on. */
async function runProcess(signalLog: string): Promise<number> {
  const code = `const fs=require("fs");for(const s of ["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>fs.appendFileSync(process.argv[1],s+"\\n"));fs.writeFileSync(process.argv[1],"");setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ["-e", code, signalLog], { detached: true, stdio: "ignore" });
  child.unref();
  const pid = child.pid as number;
  children.push(pid);
  for (let i = 0; i < 100 && !existsSync(signalLog); i++) await new Promise((r) => setTimeout(r, 20));
  return pid;
}

interface Started {
  run: Promise<number>;
  signals: EventEmitter;
}

describe("RL-33 AC-13 the daemon restarts itself", { timeout: 60_000 }, () => {
  it("test_AC13_daemon_restarts_itself", async () => {
    const home = tmp();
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

    // A headless run in flight: its process (started here) and its run file, as the daemon writes them.
    const signalLog = join(home, "run-signals.log");
    const pid = await runProcess(signalLog);
    const startId = processStartId(pid);
    expect(startId).toBeDefined();
    const runDir = join(paths.stateDir, "runs", "r-ac13");
    mkdirSync(runDir, { recursive: true });
    const now = Date.now();
    const runFile = RunFile.parse({
      runId: "r-ac13",
      step: "G1.h",
      goal: "G1",
      repo: "svc",
      state: "running",
      acceptedAt: now,
      deadline: now + 3_600_000,
      sessionId: "00000000-0000-4000-8000-000000000013",
      checkout: home,
      dir: runDir,
      startedAt: now,
      pid,
      startId,
      profile: { name: "read-only", sha256: "a".repeat(64), base: "read-only" },
      budget: { turns: 50, minutes: 600 },
    });
    writeFileSync(join(runDir, "run.json"), JSON.stringify(runFile));

    const logs: string[] = [];
    const errs: string[] = [];
    const reexecCalls: (readonly string[])[] = [];
    const script = join(import.meta.dirname, "..", "src", "main.ts");
    const start = async (): Promise<Started> => {
      const signals = new EventEmitter();
      let ready!: () => void;
      const up = new Promise<void>((r) => (ready = r));
      const deps: UpDeps = {
        io: { out: () => {}, err: (t) => errs.push(t) },
        paths,
        env,
        self: [process.execPath, script],
        version: "0.0.0-test",
        execArgv: [],
        signals,
        reexec: async (argv) => {
          reexecCalls.push(argv);
          return 0;
        },
        onStarted: () => ready(),
        overrides: {
          listAgents: async () => [],
          shells: () => new Map(),
          paste: async () => false,
          paneText: async () => undefined,
          wakeBackground: async () => ({ ok: false }),
          notify: async () => false,
          launchStep: async () => ({ ok: false, error: "test" }),
          log: (l) => void logs.push(l),
        },
      };
      const run = upCommand(deps).run(["--no-solo"]);
      await up;
      return { run, signals };
    };
    const call = (method: string, path: string) => fetch(`http://127.0.0.1:${config.port}${path}`, { method, headers: { "x-mesh-key": config.key, "user-agent": "mesh-test" } });
    const runs = async () => ((await (await call("GET", "/local/runs")).json()) as { runs: RunFile[] }).runs;

    const first = await start();
    const bootOf = async () => ((await (await call("GET", "/local/status")).json()) as { bootId?: string }).bootId;
    const boot1 = await bootOf();
    expect(boot1).toBeTruthy();
    expect(logs).toContain(`run r-ac13: adopted (pid ${pid})`);
    expect((await runs()).map((r) => [r.runId, r.state, r.endedAt])).toEqual([["r-ac13", "running", undefined]]);

    // The restart route: 202, then a clean stop and one re-execution of `up` with its flags.
    const res = await call("POST", "/local/restart");
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ restarting: true, pid: process.pid });
    expect(await first.run).toBe(0);
    expect(reexecCalls).toEqual([[process.execPath, script, "up", "--no-solo"]]);
    expect(await refused(config.port)).toBe(true);
    expect(first.signals.listenerCount("SIGINT") + first.signals.listenerCount("SIGTERM")).toBe(0);
    expect(logs.some((l) => l.startsWith("restart requested (user agent: mesh-test)"))).toBe(true);

    // What the re-executed process does: start again on the same store (so it was closed) and port.
    const adopted = logs.length;
    const second = await start();
    // Same process and version, a new bootId: how mesh upgrade tells the new daemon from the old.
    expect(await bootOf()).not.toBe(boot1);
    expect(logs.slice(adopted)).toContain(`run r-ac13: adopted (pid ${pid})`);
    expect((await runs()).map((r) => [r.runId, r.state, r.endedAt])).toEqual([["r-ac13", "running", undefined]]);
    // A second request within 30 s is refused, by the new daemon too.
    expect((await call("POST", "/local/restart")).status).toBe(429);
    expect(reexecCalls).toHaveLength(1);

    // The run lived through it, and nothing signalled it.
    expect(alive(pid)).toBe(true);
    expect(processStartId(pid)).toBe(startId);
    expect(readFileSync(signalLog, "utf8")).toBe("");

    second.signals.emit("SIGTERM");
    expect(await second.run).toBe(0);
    expect(alive(pid)).toBe(true);
    expect(readFileSync(signalLog, "utf8")).toBe("");
    expect(errs.join("\n")).toMatch(/restarting the daemon in place/);
    // The process outlives both stops (as the fallback without execve does): no timer of a stopped
    // daemon may fire on its closed store (the first backfill is 2 s after start).
    await new Promise((r) => setTimeout(r, 2_500));
  });
});

// ---- AC-14 ----------------------------------------------------------------------------------

const uid = process.getuid?.() ?? -1;
// npm next to this test's Node, else the first node and npm pair on PATH (a test runner can run on a
// Node of its own with no npm beside it); none: skipped with the reason.
const skipNpm = NODE_BIN === undefined ? "no npm next to this Node or on PATH" : uid === 0 ? "run as root, where mesh does not upgrade itself" : undefined;

describe.skipIf(skipNpm !== undefined)(`RL-33 AC-14 upgrade a real prefix${skipNpm ? `: skipped, ${skipNpm}` : ""}`, { timeout: 180_000 }, () => {
  it("test_AC14_upgrade_a_real_prefix", async () => {
    const nodeDir = NODE_BIN as string;
    const home = tmp();
    const work = join(home, "work");
    mkdirSync(work);
    const prefix = join(home, "prefix");
    const v100 = fixtureTarball(work, "1.0.0");
    const v110 = fixtureTarball(work, "1.1.0");
    const v120 = fixtureTarball(work, "1.2.0");
    const v120broken = fixtureTarball(work, "1.2.0", { broken: true });
    const v130 = fixtureTarball(work, "1.3.0");
    npmInstallInto(nodeDir, home, prefix, v100.file);
    const mesh = join(prefix, "bin", "mesh");
    const version = () => {
      const r = processSpawn(join(nodeDir, "node"), [mesh, "--version"], { timeoutMs: 30_000 });
      return r.then((x) => x.out.trim());
    };
    expect(await version()).toBe("1.0.0");

    const files = new Map<string, Buffer>();
    addRelease(files, "1.0.0", v100.bytes, { latest: false });
    addRelease(files, "1.1.0", v110.bytes);
    const rel = await serveRelease(files);
    const fixtureLog = join(home, "fixture.log");
    const env: Record<string, string> = {
      ...isolatedNpmEnv(home),
      PATH: [nodeDir, "/usr/bin", "/bin"].join(":"),
      USER: "tester",
      MESH_CONFIG_DIR: join(home, "config"),
      MESH_STATE_DIR: join(home, "state"),
      CLAUDE_CONFIG_DIR: join(home, "claude"),
      OPENCODE_CONFIG_DIR: join(home, "opencode"),
      MESH_RELEASE_URL: rel.url,
      // Never read by the upgrade (REQ-UPD-11): the release is what gets installed.
      MESH_PACKAGE: v130.file,
      FIXTURE_LOG: fixtureLog,
      FIXTURE_LOG_VERSION: "1",
    };
    const paths = resolvePaths(env, home);
    mkdirSync(paths.configDir, { recursive: true });
    mkdirSync(paths.stateDir, { recursive: true });
    // mesh is set up (for Claude Code); no daemon answers.
    writeFileSync(paths.daemonConfig, JSON.stringify(newConfig(await freePort())));
    const out: string[] = [];
    const deps: UpgradeDeps = {
      fetch: globalThis.fetch,
      spawn: processSpawn,
      now: Date.now,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      io: { out: (t) => out.push(t), err: (t) => out.push(t) },
      env,
      paths,
      self: [join(nodeDir, "node"), mesh],
      version: "1.0.0",
      client: undefined,
      signals: new EventEmitter(),
    };
    const log = () => (existsSync(fixtureLog) ? readFileSync(fixtureLog, "utf8") : "");
    const lock = upgradeLockPath(paths.stateDir);

    try {
      // 1. The latest release: downloaded, verified, installed, its own setup run with the agent.
      const a = await install({}, deps);
      expect(a, out.join("\n")).toMatchObject({ code: 0, from: "1.0.0", to: "1.1.0", installed: true });
      expect(await version()).toBe("1.1.0");
      expect(log()).toBe("1.1.0: setup --agent claude\n");
      expect(rel.requests).toEqual(
        expect.arrayContaining(["/releases/latest/download/mesh-harness.json", "/releases/download/v1.1.0/mesh-harness.json", "/releases/download/v1.1.0/mesh-harness-1.1.0.tgz", "/releases/download/v1.0.0/mesh-harness-1.0.0.tgz"]),
      );
      expect(rel.requests.some((p) => p.includes("1.3.0"))).toBe(false);
      expect(existsSync(lock)).toBe(false);

      // 2. A damaged download of 1.2.0: the checksum fails and nothing is installed.
      addRelease(files, "1.2.0", v120.bytes, { served: Buffer.concat([v120.bytes, Buffer.from("x")]) });
      const b = await install({}, deps);
      expect(b.code).toBe(1);
      expect(b.message).toMatch(/checksum mismatch for mesh-harness-1\.2\.0\.tgz.*nothing was changed/);
      expect(await version()).toBe("1.1.0");
      expect(log()).toBe("1.1.0: setup --agent claude\n");
      expect(existsSync(lock)).toBe(false);

      // 3. A 1.2.0 that does not start: npm installs it, the check fails, 1.1.0 goes back in; no setup.
      addRelease(files, "1.2.0", v120broken.bytes);
      const c = await install({}, deps);
      expect(c.code).toBe(1);
      expect(c.message).toBe("the upgrade failed (the new mesh does not start); mesh 1.1.0 is installed again");
      expect(await version()).toBe("1.1.0");
      expect(log()).toBe("1.1.0: setup --agent claude\n");
      expect(existsSync(lock)).toBe(false);

      // 4. --package: a local file, no release needed.
      const before = rel.requests.length;
      const d = await install({ packageFile: v130.file, noSetup: true }, deps);
      expect(d, out.join("\n")).toMatchObject({ code: 0, from: "1.1.0", to: "1.3.0", installed: true });
      expect(await version()).toBe("1.3.0");
      expect(rel.requests.slice(before)).toEqual([]);
      expect(log()).toBe("1.1.0: setup --agent claude\n");
      expect(existsSync(lock)).toBe(false);
    } finally {
      await rel.close();
    }
  });
});
