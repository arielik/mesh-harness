// RL-62 WP2 (plan docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md §3.7, §8): the daemon links a
// `claude -p` child to its parent from the first hook's /proc read and from the transcript head, sets
// `kind: print`, counts running Task subagents, keeps all of it off the hub, and `mesh ls --json` shows it.
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyParent } from "../src/core/session-state.ts";
import { Daemon, defaultDeps, type DaemonDeps } from "../src/daemon/daemon.ts";
import { syncedSessions } from "../src/daemon/hub-link.ts";
import type { LineageFs } from "../src/daemon/lineage.ts";
import { HEADLESS_ENV_UNSET } from "../src/core/headless.ts";
import { type DaemonConfig, type Session, SessionsResponse } from "../src/protocol/index.ts";
import { DaemonStore } from "../src/store/index.ts";

const FIX = join(import.meta.dirname, "fixtures", "claude", "lineage");
const KEY = "k".repeat(32);
const CONFIG = { port: 0, key: KEY, notify: false, workspaceRoots: [], autopilot: "off", shareSessions: "steps", accept: ["self"], assignments: "deliver", remoteStop: false, teamOffers: false, updateCheck: false, tuiTmux: true, claudeRemoteControl: true } as DaemonConfig;
const PARENT_ID = "11111111-1111-4111-8111-111111111111";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- HTTP JSON bodies in assertions
type Json = any;

interface World {
  daemon: Daemon;
  now: number;
  /** pid → /proc case folder (absent: the process is gone). */
  procs: Map<number, string>;
  /** transcript path → fixture file. */
  heads: Map<string, string>;
  /** Every transcript head read, by path. */
  headReads: string[];
}

let w: World | undefined;
afterEach(async () => {
  await w?.daemon.stop();
  w = undefined;
});

async function boot(withProc = true): Promise<World> {
  const store = await DaemonStore.open(":memory:");
  const procs = new Map<number, string>();
  const heads = new Map<string, string>();
  const lineage: LineageFs = {
    proc(pid, f) {
      const tree = procs.get(pid);
      if (!withProc || tree === undefined) return undefined;
      try {
        return readFileSync(join(FIX, "proc", tree, String(pid), f), "latin1");
      } catch {
        return undefined;
      }
    },
    head(path, bytes) {
      world.headReads.push(path);
      const name = heads.get(path);
      return name === undefined ? undefined : readFileSync(join(FIX, name), "utf8").slice(0, bytes);
    },
  };
  let ids = 0;
  const world = { procs, heads, headReads: [], now: 1_800_000_000_000 } as unknown as World;
  const deps: DaemonDeps = defaultDeps({
    listAgents: async () => [],
    paste: async () => true,
    wakeBackground: async () => ({ ok: true }),
    notify: async () => undefined,
    now: () => world.now,
    newId: () => `sid-${++ids}`,
    repoForCwd: () => undefined,
    mtime: () => undefined,
    scanRuns: () => [],
    claudeVersion: async () => "2.1.353",
    log: () => undefined,
    lineage,
  });
  world.daemon = new Daemon({ config: CONFIG, store, deps, intervals: { reconcileMs: 0, transcriptMs: 0, tickMs: 0, deliveryMs: 0 } });
  await world.daemon.start(0);
  return world;
}

function http(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: Json }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? "" : JSON.stringify(body);
    const req = request(
      { host: "127.0.0.1", port: w?.daemon.port, method, path, headers: { "x-mesh-key": KEY, "content-type": "application/json", "content-length": Buffer.byteLength(data), ...headers } },
      (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : undefined }));
      },
    );
    req.on("error", reject);
    req.end(data);
  });
}

const EVENT: Record<string, string> = { "session-start": "SessionStart", "session-end": "SessionEnd", "subagent-start": "SubagentStart", "subagent-stop": "SubagentStop" };
/** The ancestors of the fixture's processes (shell, tmux server, Bash tool wrappers) run. */
const SHELLS: Record<string, number[]> = { "bash-child": [3000, 3990, 4101, 4102], "tmux-server": [3000, 3990, 5000, 5001, 5002] };
function live(tree: string, ...pids: number[]): void {
  for (const p of [...SHELLS[tree] ?? [], ...pids]) w?.procs.set(p, tree);
}

const hook = (slug: string, id: string, pid: number, extra: Record<string, unknown> = {}) =>
  http("POST", `/mesh/hook/${slug}`, { session_id: id, hook_event_name: EVENT[slug], cwd: "/work/scratch/a", transcript_path: `/t/${id}.jsonl`, ...extra }, { "x-claude-pid": String(pid), "x-tmux-pane": "%7" });
const sessions = async (): Promise<Session[]> => SessionsResponse.parse((await http("GET", "/local/sessions")).json).sessions;
const byId = async (id: string) => (await sessions()).find((s) => s.claudeSessionIds.includes(id)) as Session;

describe("RL-62 REQ-62-20, 37: the first hook's read links a child", () => {
  it("a 2.1.238 child that ends 2 s after SessionStart, no derived-from, links by ppid and is print", async () => {
    w = await boot();
    live("bash-child", 4000, 4103);
    await hook("session-start", PARENT_ID, 4000, { source: "startup" });
    const parent = await byId(PARENT_ID);
    expect(parent.parent).toBeUndefined();
    expect(parent.lineageHints?.ancestors).toEqual([3990, 3000]);
    const child = "44444444-4444-4444-8444-444444444444";
    w.heads.set(`/t/${child}.jsonl`, "print-2.1.238.head.jsonl");
    w.now += 1_000;
    await hook("session-start", child, 4103, { source: "startup" });
    w.now += 2_000;
    w.procs.delete(4103);
    await hook("session-end", child, 4103, { reason: "other" });
    const c = await byId(child);
    expect(c).toMatchObject({ parent: parent.sid, parentVia: "ppid", kind: "print", state: "ended" });
    // The sweep after its end changes nothing; the link stays after the parent ends.
    w.daemon.checkLineage();
    await hook("session-end", PARENT_ID, 4000, { reason: "exit" });
    w.daemon.checkLineage();
    expect(await byId(child)).toMatchObject({ parent: parent.sid, parentVia: "ppid", kind: "print" });
  });

  it("a parent recorded after the child (a daemon restart) links at the sweep from the stored hints", async () => {
    w = await boot();
    live("bash-child", 4103);
    const child = "22222222-2222-4222-8222-222222222222";
    await hook("session-start", child, 4103, { source: "startup" });
    expect((await byId(child)).parent).toBeUndefined();
    await hook("session-start", PARENT_ID, 4000, { source: "startup" });
    w.daemon.checkLineage();
    const parent = await byId(PARENT_ID);
    expect(await byId(child)).toMatchObject({ parent: parent.sid, parentVia: "ppid", kind: "print" });
  });

  it("review r1 M-1: the sweep does not link an ended session to a later session that reused a pid of its chain", async () => {
    w = await boot();
    live("bash-child", 4103);
    const old = "66666666-6666-4666-8666-666666666666";
    await hook("session-start", old, 4103, { source: "startup" });
    w.now += 1_000;
    w.procs.delete(4103);
    await hook("session-end", old, 4103, { reason: "other" });
    expect((await byId(old)).lineageHints?.ancestors).toContain(4102);
    // Later a new Claude gets pid 4102 (the old Bash tool wrapper's).
    w.now += 2 * 60_000;
    live("bash-child", 4000);
    w.procs.set(4102, "bash-child");
    await http("POST", "/mesh/hook/session-start", { session_id: PARENT_ID, hook_event_name: "SessionStart", cwd: "/work/scratch/b", transcript_path: `/t/${PARENT_ID}.jsonl`, source: "startup" }, { "x-claude-pid": "4102", "x-tmux-pane": "%9" });
    w.daemon.checkLineage();
    w.daemon.checkLineage();
    expect((await sessions()).length).toBe(2);
    const o = await byId(old);
    expect(o.parent).toBeUndefined();
    expect(o.state).toBe("ended");
  });

  it("REQ-62-38: a claude -p in a tmux server the parent's Bash tool started is environ-unverified", async () => {
    w = await boot();
    live("bash-child", 4000);
    live("tmux-server", 5003);
    await hook("session-start", PARENT_ID, 4000, { source: "startup" });
    const child = "55555555-5555-4555-8555-555555555555";
    w.now += 1_000;
    await hook("session-start", child, 5003, { source: "startup" });
    expect(await byId(child)).toMatchObject({ parent: (await byId(PARENT_ID)).sid, parentVia: "environ-unverified" });
  });

  it("REQ-62-38: started there after the parent ended: no link, by environ or transcript", async () => {
    w = await boot();
    live("bash-child", 4000);
    live("tmux-server", 5003);
    await hook("session-start", PARENT_ID, 4000, { source: "startup" });
    w.now += 1_000;
    await hook("session-end", PARENT_ID, 4000, { reason: "exit" });
    const child = "55555555-5555-4555-8555-555555555555";
    w.heads.set(`/t/${child}.jsonl`, "print-tmux-server-2.1.353.head.jsonl");
    w.now += 1_000;
    await hook("session-start", child, 5003, { source: "startup" });
    w.daemon.checkLineage();
    const c = await byId(child);
    expect(c.parent).toBeUndefined();
    expect(c.kind).not.toBe("print");
  });
});

describe("RL-62 REQ-62-20, 23: the transcript sweep", () => {
  it("review r1 N-5: an ended session whose transcript is missing is read once, not every sweep", async () => {
    w = await boot(false);
    const id = "77777777-7777-4777-8777-777777777777";
    await hook("session-start", id, 4103, { source: "startup" });
    await hook("session-end", id, 4103, { reason: "other" });
    for (let i = 0; i < 3; i++) w.daemon.checkLineage();
    expect(w.headReads.filter((p) => p === `/t/${id}.jsonl`)).toHaveLength(1);
  });

  it("no /proc (macOS, or first seen after it ended): derived-from links as transcript; sdk-cli makes it print", async () => {
    w = await boot(false);
    await hook("session-start", PARENT_ID, 4000, { source: "startup" });
    const child = "22222222-2222-4222-8222-222222222222";
    w.heads.set(`/t/${child}.jsonl`, "print-subprocess-2.1.353.head.jsonl");
    w.now += 1_000;
    await hook("session-start", child, 4103, { source: "startup" });
    expect((await byId(child)).lineageHints).toBeUndefined();
    w.daemon.checkLineage();
    expect(await byId(child)).toMatchObject({ parent: (await byId(PARENT_ID)).sid, parentVia: "transcript", kind: "print" });
  });

  it("an interactive session with no derived-from stays unlinked and interactive", async () => {
    w = await boot(false);
    w.heads.set(`/t/${PARENT_ID}.jsonl`, "interactive-resume-self.derived-from.jsonl");
    await hook("session-start", PARENT_ID, 4000, { source: "startup" });
    w.daemon.checkLineage();
    const s = await byId(PARENT_ID);
    expect(s.parent).toBeUndefined();
    expect(s.kind).not.toBe("print");
  });
});

describe("RL-62 REQ-62-20: applyParent", () => {
  const s = (sid: string, o: Partial<Session> = {}): Session => ({ sid, claudeSessionIds: [], cwd: "/w", kind: "interactive", state: "idle", quiet: false, startedAt: 1, lastEventAt: 1, turns: 0, humanPrompts: 0, seenByReconciler: false, ...o });
  it("sets the parent once, never itself; print only for a linked child; hints once", () => {
    let r = applyParent([s("C")], "C", { parent: "C", parentVia: "ppid", print: true });
    expect(r.changed).toEqual([]);
    r = applyParent(r.sessions, "C", { hints: { ancestors: [1] }, parent: "P", parentVia: "ppid", print: true });
    expect(r.sessions[0]).toMatchObject({ parent: "P", parentVia: "ppid", kind: "print", lineageHints: { ancestors: [1] } });
    r = applyParent(r.sessions, "C", { hints: { ancestors: [2] }, parent: "Q", parentVia: "environ" });
    expect(r.changed).toEqual([]);
    expect(r.sessions[0]).toMatchObject({ parent: "P", parentVia: "ppid", lineageHints: { ancestors: [1] } });
    expect(applyParent([s("D")], "D", { print: true }).changed).toEqual([]);
  });
});

describe("RL-62 REQ-62-24: running Task subagents", () => {
  it("SubagentStart counts, SubagentStop and the 6 h cap clear it", async () => {
    w = await boot(false);
    await hook("session-start", PARENT_ID, 4000, { source: "startup" });
    await hook("subagent-start", PARENT_ID, 4000, { agent_id: "a1", agent_type: "Explore" });
    await hook("subagent-start", PARENT_ID, 4000, { agent_id: "a2", agent_type: "general-purpose" });
    expect((await byId(PARENT_ID)).subagents).toEqual({ running: 2, types: ["Explore", "general-purpose"] });
    await hook("subagent-stop", PARENT_ID, 4000, { agent_id: "a1", agent_type: "Explore" });
    expect((await byId(PARENT_ID)).subagents).toEqual({ running: 1, types: ["general-purpose"] });
    // A lost SubagentStop: gone after 6 h.
    w.now += 6 * 60 * 60_000 + 1;
    w.daemon.tick();
    expect((await byId(PARENT_ID)).subagents).toBeUndefined();
  });

  it("an ended session has none", async () => {
    w = await boot(false);
    await hook("session-start", PARENT_ID, 4000, { source: "startup" });
    await hook("subagent-start", PARENT_ID, 4000, { agent_id: "a1", agent_type: "Explore" });
    await hook("session-end", PARENT_ID, 4000, { reason: "exit" });
    w.daemon.tick();
    expect((await byId(PARENT_ID)).subagents).toBeUndefined();
  });
});

describe("RL-62 local only and mesh ls --json (REQ-62-20, 29)", () => {
  const linked: Session = {
    sid: "C", claudeSessionIds: ["c"], cwd: "/w", kind: "print", state: "working", quiet: false, startedAt: 1, lastEventAt: 1, turns: 0, humanPrompts: 0, seenByReconciler: false,
    parent: "P", parentVia: "environ-unverified", subagents: { running: 1, types: ["Explore"] }, lineageHints: { claudeSessionId: "p", ancestors: [1, 2] }, ctxPath: "/t/c.jsonl",
  };
  it("neither the step path nor the metadata path sends lineage, subagents or ctxPath to the hub", () => {
    for (const share of ["steps", "all"] as const) {
      for (const s of syncedSessions([{ ...linked, step: "G1.a" }, { ...linked, sid: "D" }], share)) {
        for (const k of ["parent", "parentVia", "subagents", "lineageHints", "ctxPath"]) expect(s, `${share} ${s.sid} ${k}`).not.toHaveProperty(k);
      }
    }
  });

  it("GET /local/sessions (what mesh ls --json prints) carries parent, parentVia and subagents", async () => {
    w = await boot();
    live("bash-child", 4000, 4103);
    await hook("session-start", PARENT_ID, 4000, { source: "startup" });
    await hook("subagent-start", PARENT_ID, 4000, { agent_id: "a1", agent_type: "Explore" });
    await hook("session-start", "22222222-2222-4222-8222-222222222222", 4103, { source: "startup" });
    const raw = (await http("GET", "/local/sessions")).json;
    const out = JSON.parse(JSON.stringify(SessionsResponse.parse(raw), null, 2)) as Json;
    const p = out.sessions.find((s: Json) => s.claudeSessionIds.includes(PARENT_ID));
    const c = out.sessions.find((s: Json) => s.sid !== p.sid);
    expect(p.subagents).toEqual({ running: 1, types: ["Explore"] });
    expect(c).toMatchObject({ parent: p.sid, parentVia: "ppid" });
  });

  it("headless runs drop the Claude Code session variables (WP0 finding 10)", () => {
    expect(HEADLESS_ENV_UNSET).toEqual(expect.arrayContaining(["CLAUDE_PID", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_CHILD_NOTES_DIR", "CLAUDE_CODE_CHILD_SESSION"]));
  });
});
