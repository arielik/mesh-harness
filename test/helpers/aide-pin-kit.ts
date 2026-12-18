// RL-48 test kit: a World hub (Relay) and machines ("boxes") of ann whose daemons have the aide
// paths of RL-44 and the fake tmux deps of RL-45. Written from docs/specs/RL-48.md, RL-45.md and
// RL-44.md only, blind to the implementation.
//
// The seam this kit assumes. RL-44: the `paths` option and the deps `readAideConfig` and
// `meshCommand` (as test/helpers/aide-kit.ts). RL-45 REQ-AS-11 names the deps `tmuxVersion()`,
// `openAideWindow({cwd, argv, tuiArgv})` → `{pane, tmuxSocket}`, `killAideWindow(pane, socket)` and
// `aideEndGraceMs`; REQ-AS-2 check 5 names `claudeBin`. RL-48 REQ-PIN-7 names the dep
// `aidePinWaitMs`. The fakes here record every call. When RL-45 lands with other names, the kit is
// the one place to change.
//
// The supervised aide binds as RL-44 REQ-AD-5 says: the `SessionStart` hook with the launch's
// session uuid (the `--session-id` value of the window's argv), from the window's pane.
//
// The modules and routes RL-45 and RL-48 add are reached at run time: a missing route answers 404,
// so the test that needs it fails (it is never skipped), and the other tests of the suite still run.

import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { dispatch } from "../../src/cli/commands.ts";
import type { CliEnv } from "../../src/cli/context.ts";
import { meshCommands } from "../../src/cli/mesh-commands.ts";
import { resolvePaths, type Credentials, type DaemonConfig } from "../../src/protocol/index.ts";
import { MESH_CMD, need, type AidePaths } from "./aide-kit.ts";
import { Relay, sleep } from "./relay-kit.ts";
import { Timers } from "./runs-kit.ts";
import { FAKE_CLAUDE, type Json, type Person } from "./world.ts";

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const SOCK = "/tmp/tmux-fake/default";
/** The text the CLI prints and the daemon answers after a refused claim (REQ-PIN-7). */
export const MOVE_HINT = "; move it here: mesh aide move --here";

/** `<YYYY-MM-DD hh:mm>` UTC of a clock value (REQ-PIN-3, REQ-PIN-7, REQ-PIN-10). */
export const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

/** The paths of the pin routes on the hub. */
export const PIN_PATH = /^\/v1\/machines\/[^/]+\/aide(\/release)?$/;

export interface Window {
  cwd: string;
  argv: string[];
  pane: string;
  tmuxSocket: string;
}

export interface Box {
  p: Person;
  machine: string;
  nick: string;
  paths: AidePaths;
  /** The `aide` key of this machine's daemon.json. */
  aide: unknown;
  windows: Window[];
  killed: { pane: string; socket: string | undefined }[];
  /** Background shells per pid, as the daemon's `shells` dep sees them (empty: none). */
  shells: Map<number, number>;
}

export interface BoxOptions {
  /** The `aide` key (default `{enabled: true}`). */
  aide?: unknown;
  /** Solo credentials (link mode `solo`); the box logs in to the World hub for the token. */
  solo?: boolean;
  /** Log in but write no credentials file (link mode `none`). */
  noCredentials?: boolean;
  /** `aidePinWaitMs` (default: the daemon's own, 3 000 ms). */
  pinWaitMs?: number;
  /**
   * `hubTimeoutMs`: the real-time limit of one hub call (default: the World's, 500 ms). A test that
   * holds a hub call (`p.hold`) across several steps sets it longer than the test: else, on a slow
   * runner, the call times out before the test frees it and the hub never answers it.
   */
  hubTimeoutMs?: number;
}

export class Pk {
  r!: Relay;
  /** The fake timer queue on the World clock (only with `fakeTimers`). */
  t: Timers | undefined;
  boxes: Box[] = [];
  private bases: string[] = [];
  private panes = 700;

  get w() {
    return this.r.w;
  }

  static async start(o: { users?: string[]; fakeTimers?: boolean } = {}): Promise<Pk> {
    const k = new Pk();
    k.r = await Relay.start(["ann", ...(o.users ?? [])]);
    if (o.fakeTimers) {
      k.t = new Timers(k.w);
      k.w.after = k.t.after;
    }
    return k;
  }

  async stop(): Promise<void> {
    await this.r.stop();
    for (const b of this.bases.splice(0)) rmSync(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }

  /** A machine of ann with the hostname `ann-<nick>` and the nickname `nick`. */
  async box(nick: string, o: BoxOptions = {}): Promise<Box> {
    const base = mkdtempSync(join(tmpdir(), `mesh-pin-${nick}-`));
    this.bases.push(base);
    const paths: AidePaths = {
      ...pick(resolvePaths({ MESH_CONFIG_DIR: join(base, "cfg"), MESH_STATE_DIR: join(base, "state"), CLAUDE_CONFIG_DIR: join(base, "daemon-claude") }, base)),
      daemonConfig: join(base, "daemon.json"),
      aideDir: join(base, "state", "aide"),
      aideHome: join(base, "daemon-data", "mesh", "aide-home"),
    };
    for (const d of [paths.stateDir, paths.configDir, paths.claudeConfigDir]) mkdirSync(d, { recursive: true });
    const box = { nick, paths, aide: o.aide ?? { enabled: true }, windows: [], killed: [], shells: new Map() } as unknown as Box;
    const hostname = `ann-${nick}`;
    let solo: Credentials | undefined;
    if (o.solo) {
      const l = await this.w.login("ann", { hostname });
      solo = { hub: this.w.hub.url, token: l.token, user: l.user, ...(l.machine ? { machine: l.machine } : {}) } as unknown as Credentials;
    }
    const deps: Record<string, unknown> = {
      readAideConfig: () => box.aide,
      meshCommand: MESH_CMD,
      claudeBin: FAKE_CLAUDE,
      tmuxVersion: async () => "tmux 3.4",
      openAideWindow: async (w: { cwd: string; argv: string[] }) => {
        const pane = `%${++this.panes}`;
        box.windows.push({ cwd: w.cwd, argv: w.argv, pane, tmuxSocket: SOCK });
        return { pane, tmuxSocket: SOCK };
      },
      killAideWindow: async (pane: string, socket?: string) => {
        box.killed.push({ pane, socket });
        return true;
      },
      aideEndGraceMs: 0,
      shells: (pids: readonly number[]) => new Map(pids.flatMap((p) => (box.shells.has(p) ? [[p, box.shells.get(p) as number] as const] : []))),
      ...(o.pinWaitMs !== undefined ? { aidePinWaitMs: o.pinWaitMs } : {}),
      ...(o.hubTimeoutMs !== undefined ? { hubTimeoutMs: o.hubTimeoutMs } : {}),
    };
    box.p = await this.w.person("ann", "svc", {
      hostname,
      shareSessions: "all",
      ...(solo ? { solo } : {}),
      ...(o.noCredentials ? { noCredentials: true } : {}),
      daemonExtra: {
        options: { paths: { ...resolvePaths({ MESH_CONFIG_DIR: paths.configDir, MESH_STATE_DIR: paths.stateDir, CLAUDE_CONFIG_DIR: paths.claudeConfigDir }, base), ...paths } },
        deps,
      },
    });
    box.machine = this.w.machineOf(box.p);
    this.writeConfig(box);
    if (!o.solo && !o.noCredentials) {
      const n = await this.w.api(box.p, "POST", `/v1/machines/${box.machine}/name`, { nickname: nick });
      expect(n.status, JSON.stringify(n.json)).toBe(200);
    }
    await this.w.flush();
    this.boxes.push(box);
    return box;
  }

  /** daemon.json of the box (the daemon's and the CLI's): the World config, its port and `aide`. */
  writeConfig(b: Box): void {
    const c: Record<string, unknown> = { ...(b.p.config as DaemonConfig), port: b.p.daemon.port, aide: b.aide };
    writeFileSync(b.paths.daemonConfig, JSON.stringify(c, null, 2));
    writeFileSync(b.p.configPath, JSON.stringify(c, null, 2));
  }

  local(b: Box, method: "GET" | "POST", path: string, body?: unknown) {
    return this.r.local(b.p, method, path, body);
  }

  /** `POST /local/aide/ask` as the TUI sends it. */
  ask(b: Box, text: string) {
    return this.local(b, "POST", "/local/aide/ask", { text, source: "tui" });
  }

  async state(b: Box): Promise<Json> {
    const r = await this.local(b, "GET", "/local/aide");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json;
  }

  async turns(b: Box): Promise<Json[]> {
    const r = await this.local(b, "GET", "/local/aide/turns?limit=50");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.turns as Json[];
  }

  /** The pin requests of the box to the hub (claim, move, release) from index `from` on. */
  pinCalls(b: Box, from = 0): { method: string; path: string }[] {
    return b.p.requests
      .slice(from)
      .filter((q) => PIN_PATH.test(q.path))
      .map((q) => ({ method: q.method, path: q.path }));
  }

  /** The claim request of the box, as the hub sees its path. */
  claimPath(b: Box): { method: string; path: string } {
    return { method: "POST", path: `/v1/machines/${b.machine}/aide` };
  }

  /** The hub's `machine.extra` of the box. */
  async extra(b: Box): Promise<Json> {
    const r = await this.w.hubStore.db.get<{ extra: string | null }>("SELECT extra FROM machine WHERE id = ?", b.machine);
    return r?.extra ? JSON.parse(r.extra) : {};
  }

  async pinnedEvents(): Promise<Json[]> {
    return (await this.w.hubStore.eventsOfTypes(["machine.aide_pinned"])) as Json[];
  }

  /** A claim or a move sent to the hub directly with the box's token (not through its daemon). */
  hubClaim(b: Box, take = false) {
    return this.w.call(b.p.login.token, "POST", `/v1/machines/${b.machine}/aide`, { take });
  }

  /** The newest window's session uuid (`--session-id` of its argv). */
  sessionId(win: Window): string {
    const i = win.argv.indexOf("--session-id");
    expect(i, `--session-id in ${JSON.stringify(win.argv)}`).toBeGreaterThanOrEqual(0);
    return win.argv[i + 1] as string;
  }

  /**
   * Bind the newest window of the box: its Claude sends `SessionStart` with the launch's uuid from the
   * pane. Then the reconciler sees the role session idle (`claude agents --json`): RL-45 pastes an ask
   * only into a pane whose prompt a fresh observation shows free (`promptIsFree`), as the RL-45 kit
   * does (test/helpers/aide-session-kit.ts `idle`).
   */
  async bind(b: Box, pid: number): Promise<void> {
    const win = b.windows.at(-1);
    expect(win, "a window").toBeDefined();
    const w = win as Window;
    await this.w.hook(b.p, "SessionStart", pid, { session_id: this.sessionId(w), cwd: w.cwd, source: "startup" }, { tmuxPane: w.pane });
    await this.observeIdle(b, pid, w);
  }

  /** A fresh observation: the role session `pid` of the window `w` is idle; then a reconcile (it delivers). */
  async observeIdle(b: Box, pid: number, w: Window = b.windows.at(-1) as Window): Promise<void> {
    b.p.agents = [{ kind: "interactive", pid, cwd: w.cwd, sessionId: this.sessionId(w), status: "idle", name: "aide" }] as unknown as typeof b.p.agents;
    await b.p.daemon.reconcile();
    await this.settle();
  }

  /** The role session `pid` of the newest window ends its turn (`Stop` with `said`); returns the hook reply. */
  async stopHook(b: Box, pid: number, said = "answered"): Promise<Json> {
    const win = b.windows.at(-1) as Window;
    const reply = await this.w.hook(b.p, "Stop", pid, { session_id: this.sessionId(win), cwd: win.cwd, stop_hook_active: false, last_assistant_message: said }, { tmuxPane: win.pane });
    await this.settle(300);
    return reply;
  }

  /** The role session's Claude ends (`SessionEnd`): a crash when the daemon did not ask for it. */
  async sessionEnd(b: Box, pid: number): Promise<void> {
    const win = b.windows.at(-1) as Window;
    await this.w.hook(b.p, "SessionEnd", pid, { session_id: this.sessionId(win), cwd: win.cwd }, { tmuxPane: win.pane });
    await this.settle();
  }

  /**
   * Ask on the box, bind the window to `pid`, let the ask's turn end: the aide is bound and idle.
   * Returns the turn id.
   */
  async idleAide(b: Box, pid: number, text = "what runs?"): Promise<number> {
    const a = await this.ask(b, text);
    expect(a.status, JSON.stringify(a.json)).toBe(202);
    await this.bind(b, pid);
    await this.until(() => b.p.pastes.some((x) => x.text.includes(text)), "the ask pasted into the pane");
    await this.stopHook(b, pid);
    await this.until(async () => (await this.state(b)).state === "idle", "the aide idle");
    return a.json.turn as number;
  }

  /**
   * The hub as a hub of `aide-digest` answers this box (a hub older than RL-48): a claim, a move
   * and a release answer 404 with no code (the request is recorded, the hub never sees it), and a
   * sync reply has no `aide` key. For every request from now on.
   */
  olderHub(b: Box): void {
    const link = b.p.daemon.link as unknown as { deps: { fetch?: typeof fetch } };
    const inner = link.deps.fetch ?? fetch;
    link.deps.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (PIN_PATH.test(path)) {
        b.p.requests.push({ method: init?.method ?? "GET", path, key: null });
        return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
      }
      const res = await inner(url, init);
      if (path !== "/v1/sync" || !res.ok) return res;
      const body = (await res.json()) as Json;
      delete body.aide;
      return new Response(JSON.stringify(body), { status: res.status, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
  }

  /** The box's link offline (its requests fail) and known offline by the link. */
  async offline(b: Box): Promise<void> {
    await this.w.goOffline(b.p);
    await b.p.daemon.link?.flush();
  }

  /** The box's link back: probe now, then one sync. */
  async online(b: Box): Promise<void> {
    b.p.offline = false;
    for (let i = 0; i < 3 && b.p.daemon.status().hub !== "ok"; i++) {
      this.w.clock += 61_000;
      await b.p.daemon.link?.flush({ probeNow: true });
    }
    await b.p.daemon.link?.flush();
    await this.settle();
  }

  /** One sync of the box (its sync reply carries the pin). */
  async sync(b: Box): Promise<void> {
    await b.p.daemon.link?.flush();
    await this.settle();
  }

  /** Advance the fake timers and the World clock by `ms` (needs `fakeTimers`), then let the daemon act. */
  async advance(ms: number): Promise<void> {
    expect(this.t, "Pk.start({fakeTimers: true})").toBeDefined();
    (this.t as Timers).advance(ms);
    for (const b of this.boxes) await b.p.daemon.reconcile();
    await this.settle();
  }

  async settle(ms = 150): Promise<void> {
    await sleep(ms);
  }

  /** Poll `cond` for at most `ms` (real time). */
  async until(cond: () => boolean | Promise<boolean>, what: string, ms = 3_000): Promise<void> {
    const end = Date.now() + ms;
    while (!(await cond())) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await sleep(25);
    }
  }
}

function pick(p: ReturnType<typeof resolvePaths>): Pick<AidePaths, "stateDir" | "configDir" | "claudeConfigDir"> {
  return { stateDir: p.stateDir, configDir: p.configDir, claudeConfigDir: p.claudeConfigDir };
}

// ---- the CLI ----------------------------------------------------------------------------------

export interface Run {
  code: number;
  out: string;
  err: string;
  /** `<METHOD> <path>` of every HTTP request the CLI made. */
  requests: string[];
  spawned: string[][];
}

/**
 * Run `body` with a CLI environment rooted at `root` (MESH_CONFIG_DIR: its daemon.json gives the
 * daemon's port and key); records the HTTP requests the CLI makes.
 */
async function withCli(root: string, body: (c: CliEnv & Record<string, unknown>, spawned: string[][]) => Promise<number>, env: Record<string, string> = {}): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const fullEnv = { MESH_CONFIG_DIR: root, MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude"), ...env };
  const c = {
    io: { out: (t: string) => out.push(t.endsWith("\n") ? t.slice(0, -1) : t), err: (t: string) => err.push(t.endsWith("\n") ? t.slice(0, -1) : t) },
    paths: resolvePaths(fullEnv, root),
    env: fullEnv,
    cwd: root,
    self: ["mesh"],
    version: "0.0.0",
  } as unknown as CliEnv & Record<string, unknown>;
  const requests: string[] = [];
  const spawned: string[][] = [];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    requests.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
    return real(input, init);
  });
  vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
    out.push(Buffer.from(chunk as never).toString("utf8").replace(/\n$/, ""));
    return true;
  }) as typeof process.stdout.write);
  let code: number;
  try {
    code = await body(c, spawned);
  } catch (e) {
    err.push(`mesh: ${e instanceof Error ? e.message : String(e)}`);
    code = 1;
  } finally {
    vi.restoreAllMocks();
  }
  return { code, out: out.join("\n"), err: err.join("\n"), requests, spawned };
}

/** `mesh <args>` on the machine whose config folder is `root` (a box: `box.p.dir`). */
export function mesh(root: string, args: string[]): Promise<Run> {
  return withCli(root, (c) => dispatch(args, meshCommands(c), "0.0.0", (t) => c.io.out(t)));
}

/** A fake Claude for `mesh aide` in a terminal: `--version` prints `version`; a run exits 0. */
export function fakeClaude(dir: string, version = "2.1.349"): string {
  const bin = join(dir, `claude-${version}`);
  writeFileSync(bin, `#!/usr/bin/env node\nif (process.argv[2] === "--version") { console.log("${version} (Claude Code)"); process.exit(0); }\nprocess.exit(0);\n`);
  chmodSync(bin, 0o755);
  return bin;
}

/** `mesh aide` (the terminal aide, RL-44 REQ-AD-3) through `aideCommand(args, deps)` with `isTTY` and `spawnClaude`. */
export async function terminalAide(root: string, claudeBin: string): Promise<Run> {
  const aideCommand = await need("src/cli/aide-commands.ts", "aideCommand");
  return withCli(
    root,
    (c, spawned) =>
      aideCommand([], {
        ...c,
        isTTY: () => true,
        spawnClaude: (bin: string, argv: string[], so: { cwd: string; env: Record<string, string | undefined> }) =>
          new Promise<number>((resolve) => {
            spawned.push([bin, ...argv]);
            const child = spawn(bin, argv, { cwd: so.cwd, env: so.env as NodeJS.ProcessEnv, stdio: "ignore" });
            child.on("exit", (code) => resolve(code ?? 1));
          }),
      }) as Promise<number>,
    { MESH_CLAUDE_BIN: claudeBin, XDG_DATA_HOME: join(root, "cli-xdg") },
  );
}

/**
 * A fake daemon that answers `GET /local/aide` with `reply` (for the pin lines of `mesh aide
 * status`); returns its config folder (with a daemon.json) and a stop function.
 */
export async function fakeDaemon(reply: Json): Promise<{ root: string; stop: () => Promise<void> }> {
  const root = mkdtempSync(join(tmpdir(), "mesh-pin-fake-"));
  const srv = createHttpServer((req, res) => {
    if (req.method === "GET" && req.url?.startsWith("/local/aide")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(reply));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", () => ok()));
  const a = srv.address();
  const port = typeof a === "object" && a ? a.port : 0;
  writeFileSync(join(root, "daemon.json"), JSON.stringify({ port, key: "k".repeat(32), notify: true, workspaceRoots: [], autopilot: "nudge", shareSessions: "steps", accept: ["self"], assignments: "deliver" }));
  return {
    root,
    stop: async () => {
      await new Promise<void>((ok) => srv.close(() => ok()));
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** A valid port where nothing listens (a closed server's port). */
export function closedPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const a = srv.address();
      srv.close(() => resolve(typeof a === "object" && a ? a.port : 0));
    });
  });
}

/** A config folder whose daemon.json names a port where no daemon listens. */
export async function noDaemonRoot(): Promise<{ root: string; stop: () => void }> {
  const root = mkdtempSync(join(tmpdir(), "mesh-pin-none-"));
  const port = await closedPort();
  writeFileSync(join(root, "daemon.json"), JSON.stringify({ port, key: "k".repeat(32) }));
  return { root, stop: () => rmSync(root, { recursive: true, force: true }) };
}
