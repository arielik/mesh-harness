// RL-44 test kit: a World hub (Relay) and one machine `ann` (repo `svc`) whose daemon has the aide
// paths. Written from docs/specs/RL-44.md only, blind to the implementation.
//
// The seam this kit assumes (RL-44 Implementation plan step 7: "options for the aide paths and a dep
// `readAideConfig()`"; the spec does not name them, so the names here are the test's choice and the
// implementation may rename them here):
// - `new Daemon({..., paths})`: `paths` is a `MeshPaths` with `stateDir`, `configDir`,
//   `claudeConfigDir`, `daemonConfig`, `aideDir` (`<stateDir>/aide`) and `aideHome` (the daemon's
//   own value, used only when the ticket body has none).
// - `deps.readAideConfig()`: the raw `aide` value of `daemon.json` (undefined when absent), read at
//   each ticket (REQ-AD-6).
// - `deps.meshCommand`: as for a run (`src/daemon/runs.ts`); the kit sets `MESH_CMD` (or `o.meshCommand`).
//
// The ticket's folders: the daemon's `stateDir` is `<dir>/state`, its `configDir` is `<dir>/cfg`
// (the World's own `daemon.json` stays in `<dir>`, which holds the checkout, so the checkout is not
// inside `configDir`). The CLI's `aideHome` (`cliAideHome`) and the daemon's (`paths.aideHome`) are
// two different folders, as for a daemon under the systemd unit (REQ-AD-3, review r2 N6).
//
// The modules RL-44 adds are loaded with `load()`: a missing module or export fails the test that
// needs it (it is never skipped), and the other tests of the suite still run.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "vitest";
import { resolvePaths, type DaemonConfig } from "../../src/protocol/index.ts";
import { Relay, sleep } from "./relay-kit.ts";
import type { Json, Person } from "./world.ts";

export const MIN = 60_000;
export const HOUR = 60 * MIN;
/** The Claude Code version the kit's CLI reports in a ticket body (the fake's default, REQ-AD-17 Tests). */
export const CLAUDE_V = "2.1.349";
export const MESH_CMD = ["/usr/bin/node", "/opt/mesh/dist/main.mjs"];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const ROOT = join(import.meta.dirname, "..", "..");

/**
 * Load a module of the repository by its path from the repository root (`src/claude/aide.ts`). A
 * module that does not exist rejects, so the test that needs it fails (not skipped).
 */
export async function load(rel: string): Promise<Json> {
  const url = pathToFileURL(join(ROOT, rel)).href;
  return (await import(/* @vite-ignore */ url)) as Json;
}

/** An export of a module; a missing export fails the test with its name. */
export async function need(rel: string, name: string): Promise<Json> {
  const m = await load(rel);
  expect(m[name], `${rel} exports ${name}`).toBeDefined();
  return m[name];
}

export interface AidePaths {
  stateDir: string;
  configDir: string;
  claudeConfigDir: string;
  daemonConfig: string;
  aideDir: string;
  aideHome: string;
}

export interface Ticket {
  ticket: string;
  sessionId: string;
  argv: string[];
  env: Record<string, string>;
  cwd: string;
  notices: string[];
}

export interface AkOptions {
  /** The `aide` key of daemon.json at start (absent: no key). */
  aide?: unknown;
  /** Extra users of the hub (ann is always there). */
  users?: string[];
  /** The daemon's `meshCommand` (default `MESH_CMD`). The opt-in run of AC-7 gives the built `dist/main.mjs`. */
  meshCommand?: string[];
  /** RL-45: more daemon deps (the fakes of the supervised aide), over the kit's own. */
  deps?: Record<string, unknown>;
  /** RL-45: run on the World before the daemon starts (e.g. to set `w.after`). */
  beforeDaemon?: (w: Relay["w"]) => void;
}

export class Ak {
  r!: Relay;
  p!: Person;
  /** ann's other login: its offers to ann's machine are auto (`self`). */
  self!: string;
  paths!: AidePaths;
  /** The CLI's `aideHome` (the ticket body's), not the daemon's. */
  cliAideHome!: string;
  /** The CLI's `claudeConfigDir` (the ticket body's), not the daemon's. */
  cliClaudeConfigDir!: string;

  get w() {
    return this.r.w;
  }

  static async start(o: AkOptions = {}): Promise<Ak> {
    const k = new Ak();
    k.r = await Relay.start(["ann", ...(o.users ?? [])]);
    o.beforeDaemon?.(k.r.w);
    // The daemon's paths are made before World.person starts the daemon.
    const base = mkdtempSync(join(tmpdir(), "mesh-aide-"));
    const paths: AidePaths = {
      ...pick(resolvePaths({ MESH_CONFIG_DIR: join(base, "cfg"), MESH_STATE_DIR: join(base, "state"), CLAUDE_CONFIG_DIR: join(base, "daemon-claude") }, base)),
      daemonConfig: join(base, "daemon.json"),
      aideDir: join(base, "state", "aide"),
      aideHome: join(base, "daemon-data", "mesh", "aide-home"),
    };
    k.paths = paths;
    k.cliAideHome = join(base, "cli-data", "mesh", "aide-home");
    k.cliClaudeConfigDir = join(base, "cli-claude");
    for (const d of [paths.stateDir, paths.configDir, paths.claudeConfigDir, k.cliClaudeConfigDir]) mkdirSync(d, { recursive: true });
    k.base = base;
    if (o.aide !== undefined) writeFileSync(paths.daemonConfig, JSON.stringify({ aide: o.aide }));
    k.p = await k.r.w.person("ann", "svc", {
      // The hub knows the sessions (an offer or a message can name the aide's sid).
      shareSessions: "all",
      daemonExtra: {
        options: { paths: { ...resolvePaths({ MESH_CONFIG_DIR: paths.configDir, MESH_STATE_DIR: paths.stateDir, CLAUDE_CONFIG_DIR: paths.claudeConfigDir }, base), ...paths } },
        deps: { readAideConfig: () => k.rawAide(), meshCommand: o.meshCommand ?? MESH_CMD, ...(o.deps ?? {}) },
      },
    });
    k.writeConfig();
    await k.r.nick(k.p, "box");
    k.self = await k.r.otherLogin("ann");
    await k.w.flush();
    return k;
  }

  /** The temp folder of the daemon's paths (removed by `stop`). */
  base!: string;

  async stop(): Promise<void> {
    await this.r.stop();
    rmSync(this.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }

  /** The raw `aide` value of the daemon's daemon.json (undefined when absent). */
  rawAide(): unknown {
    if (!existsSync(this.paths.daemonConfig)) return undefined;
    return (JSON.parse(readFileSync(this.paths.daemonConfig, "utf8")) as Record<string, unknown>).aide;
  }

  /** The daemon's daemon.json: the World's config with its port, plus the `aide` key when set. */
  writeConfig(aide: unknown = this.rawAide()): void {
    const c: Record<string, unknown> = { ...(this.p.config as DaemonConfig), port: this.p.daemon.port };
    if (aide !== undefined) c.aide = aide;
    writeFileSync(this.paths.daemonConfig, JSON.stringify(c, null, 2));
    // The CLI of the World reads <dir>/daemon.json: the same content.
    writeFileSync(this.p.configPath, JSON.stringify(c, null, 2));
  }

  setAide(aide: unknown): void {
    this.writeConfig(aide);
  }

  local(method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; json: Json }> {
    return this.r.local(this.p, method, path, body);
  }

  /** POST /local/aide/ticket with the CLI's defaults (`claudeVersion`, `claudeConfigDir`, `aideHome`) and `body` over them. */
  ticketRaw(body: Record<string, unknown> = {}) {
    return this.local("POST", "/local/aide/ticket", { claudeVersion: CLAUDE_V, claudeConfigDir: this.cliClaudeConfigDir, aideHome: this.cliAideHome, ...body });
  }

  async ticket(body: Record<string, unknown> = {}): Promise<Ticket> {
    const r = await this.ticketRaw(body);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json as Ticket;
  }

  /** A ticket in ann's checkout (`--dir <repoDir>`): an ordinary session there would get an offer of `svc`. */
  ticketInRepo(): Promise<Ticket> {
    return this.ticket({ cwd: this.p.repoDir });
  }

  /** The launch's SessionStart hook (source startup) from `pid`. */
  bindByHook(t: Ticket, pid: number, headers: Record<string, string> = {}) {
    return this.w.hook(this.p, "SessionStart", pid, { session_id: t.sessionId, cwd: t.cwd, source: "startup" }, headers);
  }

  /** A ticket in the checkout bound to `pid` by its SessionStart; returns the ticket and the session's sid. */
  async aide(pid: number, body?: Record<string, unknown>): Promise<{ t: Ticket; sid: string }> {
    const t = body === undefined ? await this.ticketInRepo() : await this.ticket(body);
    await this.bindByHook(t, pid);
    await this.w.flush();
    const s = this.w.session(this.p, pid);
    expect(s, `a session for pid ${pid}`).toBeDefined();
    return { t, sid: s.sid };
  }

  /** An ordinary idle session in the checkout (SessionStart, then a turn). */
  async ordinary(pid: number): Promise<string> {
    await this.w.hook(this.p, "SessionStart", pid, { source: "startup" });
    await this.w.flush();
    return this.w.session(this.p, pid).sid;
  }

  /** A tool call as the shim sends it: `POST /local/mcp/<tool>` with `aide` when a ticket is given. */
  async call(tool: string, pid: number, args: Record<string, unknown> = {}, ticket?: string): Promise<{ status: number; json: Json }> {
    return this.local("POST", `/local/mcp/${tool}`, { pid, args, key: `${tool}-${randomUUID()}`, ...(ticket !== undefined ? { aide: ticket } : {}) });
  }

  /** An aide tool call that the daemon answers (200); returns `{text, isError}`. */
  async tool(tool: string, pid: number, args: Record<string, unknown>, ticket: string): Promise<{ text: string; isError?: boolean }> {
    const r = await this.call(tool, pid, args, ticket);
    expect(r.status, `${tool}: ${JSON.stringify(r.json)}`).toBe(200);
    return r.json as { text: string; isError?: boolean };
  }

  /** The reconciler sees these `claude agents --json` entries. */
  async observe(entries: Json[]): Promise<void> {
    this.p.agents = entries;
    await this.p.daemon.reconcile();
    await this.w.flush();
  }

  /** A goal of ann in svc with one step `a` (approved); returns the step id. */
  async step(id = "a"): Promise<string> {
    const G = await this.r.goal(this.self, [{ id }]);
    return `${G}.${id}`;
  }

  /** Requests of ann's daemon to the hub, from index `from` on. */
  requestsSince(from: number): { method: string; path: string }[] {
    return this.p.requests.slice(from).map((q) => ({ method: q.method, path: q.path }));
  }

  async aideStatus(): Promise<Json> {
    const r = await this.local("GET", "/local/aide");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json;
  }

  async settle(ms = 150): Promise<void> {
    await sleep(ms);
  }
}

function pick(p: ReturnType<typeof resolvePaths>): Pick<AidePaths, "stateDir" | "configDir" | "claudeConfigDir"> {
  return { stateDir: p.stateDir, configDir: p.configDir, claudeConfigDir: p.claudeConfigDir };
}

/** File mode bits (e.g. 0o600). */
export function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}
