// RL-43 test kit: the World of RL-22 (attention-kit) with daemons, reads of `GET /local/read/:view`,
// mesh commands run as on a machine (its config folder), and stub daemons. Written from the
// spec's contract only (docs/specs/RL-43.md). Rows are found by ids, never by position.

import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { dispatch } from "../../src/cli/commands.ts";
import { newConfig, saveConfig, type CliEnv } from "../../src/cli/context.ts";
import { meshCommands } from "../../src/cli/mesh-commands.ts";
import { resolvePaths } from "../../src/protocol/index.ts";
import { attentionWorld, type AttWorld } from "./attention-kit.ts";
import { Ck, item } from "./calib-kit.ts";
import { cardsOk, stage } from "./health-kit.ts";
import { body, MIN, type Pk, SOLO } from "./pulse-kit.ts";
import { Relay } from "./relay-kit.ts";
import type { Json, Person } from "./world.ts";

export type Query = Record<string, string | number>;

/** The eight commands of REQ-SR-7. */
export const COMMANDS = ["attention", "questions", "stuck", "runs", "health", "debriefs", "changes", "audit"] as const;
/** Every view of REQ-SR-1. */
export const VIEW_NAMES = [
  "attention",
  "questions",
  "stuck",
  "sessions",
  "fleet",
  "ready",
  "goal",
  "goals",
  "offers",
  "audit",
  "findings",
  "pulses",
  "pulse",
  "health",
  "runs",
  "debriefs",
  "changes",
  "agents",
  "deciders",
  "suggest",
  "status",
  "drafts",
  "coordinators",
  "threads",
] as const;

export const OFFLINE_PREFIX = "the hub is offline: ";
export const NOT_RUNNING = "mesh is not running here: mesh up";
export const OLD_DAEMON = "the mesh daemon is older than this command; restart it: mesh upgrade --restart";

/** `GET /local/read/<view>?<q>` on this machine's daemon, with its key. */
export async function readView(p: Person, view: string, q: Query = {}): Promise<{ status: number; json: Json }> {
  const qs = new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)])).toString();
  const r = await fetch(`http://127.0.0.1:${p.daemon.port}/local/read/${view}${qs ? `?${qs}` : ""}`, { headers: { "x-mesh-key": p.config.key } });
  const text = await r.text();
  let json: Json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = text;
  }
  return { status: r.status, json };
}

/** Any other local route of this machine's daemon. */
export async function local(p: Person, path: string): Promise<Json> {
  const r = await fetch(`http://127.0.0.1:${p.daemon.port}${path}`, { headers: { "x-mesh-key": p.config.key } });
  return r.json();
}

export interface CliOut {
  code: number;
  out: string;
  err: string;
  /** Every URL fetched in this process while the command ran (CLI to daemon, daemon to hub), in order. */
  urls: string[];
}

/** Run a mesh command with the config folder `dir` (a Person's `dir`, or a stub daemon's). */
export async function cli(dir: string, args: string[], o: { daemonReadTimeoutMs?: number; now?: () => number } = {}): Promise<CliOut> {
  const out: string[] = [];
  const err: string[] = [];
  const paths = resolvePaths({ MESH_CONFIG_DIR: dir, MESH_STATE_DIR: join(dir, "state"), CLAUDE_CONFIG_DIR: join(dir, "claude") }, dir);
  const c = {
    io: { out: (t: string) => out.push(t), err: (t: string) => err.push(t) },
    paths,
    env: {},
    cwd: dir,
    self: ["mesh"],
    version: "0.0.0",
    // RL-43: `CliEnv.daemonReadTimeoutMs` (new; passed loosely).
    ...(o.daemonReadTimeoutMs !== undefined ? { daemonReadTimeoutMs: o.daemonReadTimeoutMs } : {}),
    // RL-64: the CLI's clock (`CliEnv.now`).
    ...(o.now !== undefined ? { now: o.now } : {}),
  } as CliEnv;
  const urls: string[] = [];
  const real = globalThis.fetch;
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input: string | URL | Request, init?: RequestInit) => {
    urls.push(input instanceof Request ? input.url : String(input));
    return real(input, init);
  });
  let code: number;
  try {
    code = await dispatch(args, meshCommands(c), "0.0.0", (t) => out.push(t));
  } catch (e) {
    err.push(`mesh: ${e instanceof Error ? e.message : String(e)}`);
    code = 1;
  } finally {
    spy.mockRestore();
  }
  return { code, out: out.join("\n"), err: err.join("\n"), urls };
}

/** The lines of a text, without empty ones. */
export const lines = (text: string): string[] => text.split("\n").filter((l) => l.trim() !== "");
/** The lines that hold `id` as a word (an id is followed by a space, a tab or the end). */
export const linesOf = (text: string, id: string): string[] => lines(text).filter((l) => new RegExp(`(^|\\s|#)${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`).test(l));

/** A config folder whose daemon.json names a stub daemon: `old` answers 404 with no code, `silent` never answers. */
export async function stubDaemon(kind: "old" | "silent"): Promise<{ dir: string; close(): Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), "mesh-stub-"));
  const open: ServerResponse[] = [];
  const server = createServer((_req, res) => {
    if (kind === "silent") {
      open.push(res);
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  saveConfig(resolvePaths({ MESH_CONFIG_DIR: dir, MESH_STATE_DIR: join(dir, "state") }, dir), newConfig(port));
  return {
    dir,
    close: async () => {
      for (const r of open) r.destroy();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A config folder with no daemon.json. */
export function noDaemonDir(): string {
  return mkdtempSync(join(tmpdir(), "mesh-nodaemon-"));
}

export interface StatusWorld extends AttWorld {
  /** Daemons of ann (the goal owner), root (an admin) and bob (a member). */
  ann: Person;
  root: Person;
  bob: Person;
}

/** The RL-22 AC-10 world (attention-kit) plus a daemon for ann, root and bob; the clock at NOW. */
export async function statusWorld(): Promise<StatusWorld> {
  const a = await attentionWorld();
  const w = a.k.w;
  // Each daemon is a machine of its own: the World's default install id of ann (`inst-ann-1`) is the
  // one attention-kit gave ann's synced machine, and the daemon's first sync would unlist s-ny and s-ny2.
  const ann = await w.person("ann", "svc", { install: "inst-ann-daemon" });
  const root = await w.person("root", "svc", { install: "inst-root-daemon" });
  const bob = await w.person("bob", "svc", { install: "inst-bob-daemon" });
  await w.flush();
  return { ...a, ann, root, bob };
}

// ---- audit (REQ-SR-5) -------------------------------------------------------------------------

/** One review step `run` (a review pulse). */
export const SOLO_REVIEW = `description: One review step
steps:
  - id: run
    kind: review
    repo: "{repo}"
    mode: headless
    agent: auditor
    output: review-record
    title: Run
    brief: Run.
`;
export const AUD = { key: "alpha/auditor", hash: "a".repeat(64) };
/** 2026-11-20T12:00:00.000Z. */
export const AUDIT_NOW = Date.UTC(2026, 10, 20, 12);

export interface AuditWorld {
  k: Ck;
  pk: Pk;
  /** p-1 and p-2: review pulses; p-3: an implement pulse (no review stage). */
  review: [string, string];
  other: string;
}

/** ann (daemon) owns p-1 and p-2 (review) and p-3 (implement); nothing is fired yet. */
export async function auditWorld(): Promise<AuditWorld> {
  const k = await Ck.start({ clock: AUDIT_NOW - 2 * 86_400_000 });
  const pk = k.pulses();
  const a = await pk.pulseOk("ann", body({ params: { repo: "alpha" }, overlap: "allow" }, "rev-a", SOLO_REVIEW));
  const b = await pk.pulseOk("ann", body({ params: { repo: "alpha" }, overlap: "allow" }, "rev-b", SOLO_REVIEW));
  const c = await pk.pulseOk("ann", body({ params: { repo: "alpha" }, overlap: "allow" }, "impl", SOLO));
  return { k, pk, review: [a.id as string, b.id as string], other: c.id as string };
}

/** Fire `pulse` and finish its step `run` with `n` items; returns the slot and the goal. */
export async function fireDone(a: AuditWorld, pulse: string, n: number, tag: string): Promise<{ slot: string; goal: string }> {
  a.k.tick(MIN);
  const slot = await a.pk.fireOk("ann", pulse);
  const G = slot.goal as string;
  a.k.tick(MIN);
  await stage(a.k, a.k.c.ann, `${G}.run`, { items: Array.from({ length: n }, (_, i) => item(`${tag}-${i}`)), agent: AUD });
  return { slot: slot.slot as string, goal: G };
}

/** The newest card of `pulse` (GET /v1/pulses/:id/runs). */
export async function newestCard(a: AuditWorld, pulse: string): Promise<Json> {
  return ((await cardsOk(a.k, pulse)).cards as Json[])[0];
}

/** p-2 fired and done (2 items), then p-1 twice (2 items, then 3: a delta), then p-3 fired (newest, not a review pulse). */
export async function firedAuditWorld(): Promise<AuditWorld> {
  const a = await auditWorld();
  await fireDone(a, a.review[1], 2, "b0");
  await fireDone(a, a.review[0], 2, "a0");
  await fireDone(a, a.review[0], 3, "a1");
  a.k.tick(MIN);
  await a.pk.fireOk("ann", a.other);
  a.k.tick(MIN);
  return a;
}

/** The three audit lines of REQ-SR-5 for a card (the age in line 1 is not checked here). */
export function auditLines(pulse: string, card: Json): { first: RegExp; items: string; delta: RegExp } {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const i = card.items as Json;
  return {
    first: new RegExp(`^${esc(pulse)} ".*" slot ${esc(card.slot as string)} fired \\S+ ago · goal ${esc(card.goal as string)} ${esc(card.goalState as string)}$`),
    items: `items: raised ${i.raised} · open ${i.open} · confirmed ${i.confirmed} · accepted ${i.accepted} · dismissed ${i.dismissed} · deferred ${i.deferred} · resolved ${i.resolved}`,
    delta: new RegExp(`^delta to ${esc(card.delta.slot as string)} \\(${esc(card.delta.goal as string)}\\): raised \\+1, new [+-]?\\d+, regression [+-]?\\d+$`),
  };
}

// ---- local runs (REQ-SR-3) --------------------------------------------------------------------

/** A Relay with ann's headless daemon (max one session, one live session) and a queued run. */
export async function queuedRunWorld(): Promise<{ r: Relay; ann: Person; step: string }> {
  const r = await Relay.start(["ann", "root"], { admins: ["root"] });
  const ann = await r.headlessPerson("ann", { nick: "hl" });
  await r.w.restart(ann, { maxSessions: 1 });
  const self = await r.otherLogin("ann");
  await r.w.flush();
  await r.w.hook(ann, "SessionStart", 1);
  await r.w.flush();
  const G = await r.goal(self, [{ id: "q", mode: "headless" }]);
  const step = `${G}.q`;
  r.script(step, [{ waitFor: "end" }]);
  await r.autoOffer(ann, step, self);
  await r.pull(ann);
  return { r, ann, step };
}
