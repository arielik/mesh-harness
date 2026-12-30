import { request } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeCheckout, fakeWorktree } from "../../test/helpers/git-tree.ts";
import { HOOKS_VERSION, type AgentEntry, type DaemonConfig } from "../protocol/index.ts";
import type { AccountUsage } from "../protocol/usage.ts";
import { DaemonStore } from "../store/index.ts";
import { Daemon, defaultDeps, transcriptGuess, type DaemonDeps } from "./daemon.ts";

const FIX = join(import.meta.dirname, "..", "..", "test", "fixtures", "claude", "hooks");
const fixture = (name: string) => (JSON.parse(readFileSync(join(FIX, `${name}.json`), "utf8")) as { input: Record<string, unknown> }).input;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- HTTP JSON bodies in assertions
type Json = any;

const KEY = "k".repeat(32);
const CONFIG = { port: 0, key: KEY, notify: true, workspaceRoots: [], autopilot: "nudge", shareSessions: "steps", accept: ["self"], assignments: "deliver", remoteStop: false, teamOffers: false, updateCheck: false, tuiTmux: true, claudeRemoteControl: true } as DaemonConfig;
const SID = "f92c48b0-49ed-4650-b8f7-c87574da1f2f";
const CWD = "/work/interactive";

interface Fakes {
  agents: AgentEntry[] | null;
  pastes: { pane: string; text: string }[];
  wakes: { bgId: string; text: string }[];
  notes: string[];
  now: number;
  /** What each tmux pane shows (absent: the pane is gone). */
  screens: Record<string, string>;
  mtimes: Record<string, number>;
  /** Transcript text by path (the CTX column), and the paths read. */
  tails?: Record<string, string>;
  tailReads?: string[];
  /** Every line the daemon logged. */
  logs: string[];
  /** RL-37: pids stopped by job control (true) or running (false); absent: unknown. */
  stopped?: Record<number, boolean>;
  /** RL-39: signals sent, and which pids are alive (absent: alive). */
  signals?: [number, string][];
  /** What the usage poll gets (absent: no answer). */
  usage?: AccountUsage;
  alive?: Record<number, boolean>;
}

let daemon: Daemon;
let store: DaemonStore;
let f: Fakes;
let ids = 0;

async function boot(existing?: DaemonStore) {
  store = existing ?? (await DaemonStore.open(":memory:"));
  const deps: DaemonDeps = defaultDeps({
        harness: () => ({ hash: "h0", parts: { repo: "r0", user: "u0", plugins: "none", mesh: "test" } }),
        claudeVersion: async () => "2.1.318",
        scanRuns: () => [],
    listAgents: async () => f.agents,
    paste: async (pane, text) => {
      f.pastes.push({ pane, text });
      return true;
    },
    wakeBackground: async (t, text) => {
      f.wakes.push({ bgId: t.bgId, text });
      return { ok: true };
    },
    notify: async (title, body) => f.notes.push(`${title}: ${body}`),
    now: () => f.now,
    newId: () => `sid-${++ids}`,
    repoForCwd: (cwd) => (cwd === CWD ? { id: "gitlab.lab/vpc/interactive", name: "interactive" } : undefined),
    mtime: (p) => f.mtimes[p],
    tail: (p) => {
      (f.tailReads ??= []).push(p);
      return f.tails?.[p];
    },
    paneText: async (pane) => f.screens[pane],
    signal: (pid, sig) => {
      (f.signals ??= []).push([pid, sig]);
      if (sig === "SIGKILL") (f.alive ??= {})[pid] = false;
      return true;
    },
    alive: (pid) => f.alive?.[pid] ?? true,
    killGraceMs: 50,
    planUsage: async () => f.usage,
    stopped: (pids) => new Map(pids.flatMap((p) => (f.stopped?.[p] !== undefined ? [[p, f.stopped[p] as boolean] as const] : []))),
    log: (l) => void f.logs.push(l),
  });
  daemon = new Daemon({ config: CONFIG, store, deps, intervals: { reconcileMs: 0, transcriptMs: 0, tickMs: 0, deliveryMs: 0 } });
  await daemon.start(0);
}

beforeEach(async () => {
  ids = 0;
  f = { agents: [], pastes: [], wakes: [], notes: [], now: 1_000_000, screens: {}, mtimes: {}, logs: [] };
  await boot();
});
afterEach(async () => {
  await daemon.stop();
});

function http(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: Json }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? "" : JSON.stringify(body);
    const req = request(
      {
        host: "127.0.0.1",
        port: daemon.port,
        method,
        path,
        headers: { "x-mesh-key": KEY, "content-type": "application/json", "content-length": Buffer.byteLength(data), ...headers },
      },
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

const post = (slug: string, input: Record<string, unknown>, headers: Record<string, string> = { "x-claude-pid": "4242", "x-tmux-pane": "%7" }) =>
  http("POST", `/mesh/hook/${slug}`, input, headers);
const sessions = async () => (await http("GET", "/local/sessions")).json.sessions as Json[];
const observe = async (entries: AgentEntry[] | null) => {
  f.agents = entries;
  await daemon.reconcile();
};
const live = (status: string, extra: Partial<AgentEntry> = {}): AgentEntry => ({ kind: "interactive", pid: 4242, cwd: CWD, sessionId: SID, status, ...extra });

describe("local API security (plan §6.1)", () => {
  it("rejects requests without the key", async () => {
    expect((await http("GET", "/local/health", undefined, { "x-mesh-key": "nope" })).status).toBe(401);
  });

  it("rejects browser requests (Origin header)", async () => {
    expect((await http("GET", "/local/health", undefined, { origin: "http://evil.example" })).status).toBe(403);
  });

  it("rejects a foreign Host (DNS rebinding)", async () => {
    expect((await http("GET", "/local/health", undefined, { host: "evil.example" })).status).toBe(403);
  });

  it("accepts a local request with the key", async () => {
    expect((await http("GET", "/local/health")).json).toMatchObject({ ok: true });
  });
});

describe("hooks → sessions", () => {
  it("tracks a session from real hook payloads and never stores prompt text", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    let [s] = await sessions();
    expect(s).toMatchObject({ state: "idle", pid: 4242, pane: "%7", repo: { name: "interactive" } });

    await post("prompt", { ...fixture("interactive.UserPromptSubmit"), prompt: "a secret prompt" });
    [s] = await sessions();
    expect(s).toMatchObject({ state: "working", turns: 1, humanPrompts: 1 });
    expect(JSON.stringify(store.hookEvents(s.sid))).not.toContain("a secret prompt");

    await post("stop", { ...fixture("interactive.Stop.first"), last_assistant_message: "Keep the v4 fallback?" });
    [s] = await sessions();
    expect(s).toMatchObject({ state: "needs_you", needs: "question" });
    expect(f.notes).toEqual(["mesh · interactive: asks: Keep the v4 fallback?"]);
  });

  it("counts open sessions still on hooks from an older mesh", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    expect((await http("GET", "/local/status")).json.oldHooks).toBe(1);
    await post("prompt", fixture("interactive.UserPromptSubmit"), { "x-claude-pid": "4242", "x-mesh-hooks": String(HOOKS_VERSION), "x-mesh-at": `${Date.now()}000000` });
    expect((await http("GET", "/local/status")).json.oldHooks).toBe(0);
  });

  it("rejects malformed hook input and unknown hooks", async () => {
    expect((await post("stop", { nope: 1 })).status).toBe(400);
    expect((await post("pre-tool-use", fixture("interactive.Stop.first"))).status).toBe(404);
  });

  it("notifies once per needs-you episode", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    await post("notification", fixture("interactive.Notification.permission_prompt"));
    await observe([live("waiting", { waitingFor: "permission prompt" })]);
    expect(f.notes).toHaveLength(1);
    expect(f.notes[0]).toContain("permission");
  });

  it("survives a restart", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    await daemon.stop();
    await boot(store);
    expect((await sessions()).map((s) => s.pid)).toEqual([4242]);
  });
});

describe("message delivery (plan §6.4)", () => {
  it("delivers through the Stop hook when the session is working (S1)", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    await post("prompt", fixture("interactive.UserPromptSubmit"));
    const said = await http("POST", "/local/say", { target: "interactive", text: "also run the linter" });
    expect(said.json.message.state).toBe("pending");
    const r1 = await post("stop", fixture("interactive.Stop.first"));
    expect(r1.json).toEqual({ hookSpecificOutput: { hookEventName: "Stop", additionalContext: "also run the linter" } });
    expect(store.message(said.json.message.id)).toMatchObject({ state: "delivered", method: "stop" });
    const r2 = await post("stop", fixture("interactive.Stop.continued"));
    expect(r2.json).toEqual({});
    expect(f.pastes).toEqual([]);
  });

  it("pastes into an idle pane once the reconciler confirms the prompt is free (S8)", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    await observe([live("idle")]);
    await http("POST", "/local/say", { target: "interactive", text: "continue with the tests" });
    await new Promise((r) => setTimeout(r, 20));
    expect(f.pastes).toEqual([{ pane: "%7", text: "continue with the tests" }]);
    // The resulting prompt is mesh's, not a human's.
    await post("prompt", { ...fixture("interactive.UserPromptSubmit"), prompt: "continue with the tests" });
    const [s] = await sessions();
    expect(s).toMatchObject({ turns: 1, humanPrompts: 0, state: "working" });
  });

  it("RL-37: never types into the pane of a suspended (Ctrl+Z) session; delivers after fg", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    f.stopped = { 4242: true };
    await observe([live("idle")]);
    expect((await sessions())[0]).toMatchObject({ suspended: true, pane: "%7" });
    await http("POST", "/local/say", { target: "interactive", text: "hello" });
    await new Promise((r) => setTimeout(r, 20));
    expect(f.pastes).toEqual([]);
    f.stopped = { 4242: false };
    await observe([live("idle")]);
    expect((await sessions())[0]?.suspended).toBeUndefined();
    expect(f.pastes).toEqual([{ pane: "%7", text: "hello" }]);
  });

  it("RL-39: kills a suspended session: SIGTERM and SIGCONT, ended as killed by you", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    f.stopped = { 4242: true };
    await observe([live("idle")]);
    const [s] = await sessions();
    f.alive = { 4242: false };
    const r = await http("POST", "/local/kill", { sid: s?.sid });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ signal: "SIGTERM", session: { state: "ended", endedReason: "killed by you" } });
    expect(f.signals).toEqual([[4242, "SIGTERM"], [4242, "SIGCONT"]]);
  });

  it("RL-39: SIGKILL when the process outlives the grace", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    f.stopped = { 4242: true };
    await observe([live("idle")]);
    const [s] = await sessions();
    const r = await http("POST", "/local/kill", { sid: s?.sid });
    expect(r.json).toMatchObject({ signal: "SIGKILL" });
    expect(f.signals?.map((x) => x[1])).toEqual(["SIGTERM", "SIGCONT", "SIGKILL"]);
  });

  it("RL-39: refuses a session that is not suspended, or that runs again since the last reconcile", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    await observe([live("idle")]);
    const [s] = await sessions();
    let r = await http("POST", "/local/kill", { sid: s?.sid });
    expect(r.status).toBe(409);
    expect(r.json.error).toContain("is not suspended");
    f.stopped = { 4242: true };
    await observe([live("idle")]);
    f.stopped = { 4242: false };
    r = await http("POST", "/local/kill", { sid: s?.sid });
    expect(r.status).toBe(409);
    expect(r.json.error).toContain("runs again");
    expect(f.signals ?? []).toEqual([]);
    expect((await http("POST", "/local/kill", { sid: "nope" })).status).toBe(404);
    expect((await http("POST", "/local/kill", null)).status).toBe(400);
  });

  it("0.1.90: scope idle kills an idle session (SIGTERM, no SIGCONT); scope any a working one; idle refuses working", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    await observe([live("idle")]);
    const [s] = await sessions();
    expect(s?.state).toBe("idle");
    f.alive = { 4242: false };
    const r = await http("POST", "/local/kill", { sid: s?.sid, scope: "idle" });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ signal: "SIGTERM", session: { state: "ended", endedReason: "killed by you" } });
    expect(f.signals).toEqual([[4242, "SIGTERM"]]);
    expect((await http("POST", "/local/kill", { sid: s?.sid, scope: "nope" })).status).toBe(400);
  });

  it("0.1.90: scope idle refuses a working session; scope any kills it", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    await observe([live("busy")]);
    const [s] = await sessions();
    expect(s?.state).toBe("working");
    let r = await http("POST", "/local/kill", { sid: s?.sid, scope: "idle" });
    expect(r.status).toBe(409);
    expect(r.json.error).toContain("not idle; X kills any session");
    expect(f.signals ?? []).toEqual([]);
    f.alive = { 4242: false };
    r = await http("POST", "/local/kill", { sid: s?.sid, scope: "any" });
    expect(r.status).toBe(200);
    expect(f.signals).toEqual([[4242, "SIGTERM"]]);
  });

  it("RL-39 r1 M1: refuses when the pid is no longer this session's Claude (a reused pid)", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    f.stopped = { 4242: true };
    await observe([live("idle")]);
    const [s] = await sessions();
    // The Claude is gone; another stopped process got pid 4242 before the next reconcile.
    f.agents = [];
    const r = await http("POST", "/local/kill", { sid: s?.sid });
    expect(r.status).toBe(409);
    expect(r.json.error).toContain("is no longer");
    expect(f.signals ?? []).toEqual([]);
  });

  it("never types while a permission dialog is open", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    await observe([live("waiting", { waitingFor: "permission prompt" })]);
    await http("POST", "/local/say", { target: "interactive", text: "hello" });
    await new Promise((r) => setTimeout(r, 20));
    expect(f.pastes).toEqual([]);
    await observe([live("idle")]);
    expect(f.pastes).toEqual([{ pane: "%7", text: "hello" }]);
  });

  it("does not paste without a fresh observation", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    await observe([live("idle")]);
    f.now += 60_000;
    f.agents = null; // reconciler unavailable
    await http("POST", "/local/say", { target: "interactive", text: "hello" });
    await daemon.deliverPending();
    expect(f.pastes).toEqual([]);
  });

  it("wakes an idle background session in place (S4)", async () => {
    await observe([{ kind: "background", id: "93474861", sessionId: "bg-1", cwd: CWD, state: "done", pid: 999, status: "idle" }]);
    await http("POST", "/local/say", { target: "93474861", text: "now write the docs" });
    await new Promise((r) => setTimeout(r, 20));
    expect(f.wakes).toEqual([{ bgId: "93474861", text: "now write the docs" }]);
  });

  it("fails pending messages when the session's process disappears", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    await observe([live("busy")]);
    const said = await http("POST", "/local/say", { target: "interactive", text: "x" });
    await observe([]);
    expect(store.message(said.json.message.id)).toMatchObject({ state: "failed", error: "session ended" });
  });

  it("returns 404 for an unknown target", async () => {
    expect((await http("POST", "/local/say", { target: "nothing", text: "x" })).status).toBe(404);
  });
});

describe("windows mesh run opened", () => {
  const TRUST = "Quick safety check: Is this a project you created or one you trust?\n❯ No, exit\n  Yes, I trust this folder";

  it("lists a window waiting at the trust prompt as needing you, then hands it to the real session", async () => {
    f.screens["%7"] = TRUST;
    const r = await http("POST", "/local/launch", { pane: "%7", cwd: CWD, name: "interactive·G1.design", step: "G1.design" });
    expect(r.status).toBe(200);
    let [s] = await sessions();
    expect(s).toMatchObject({ launching: true, state: "needs_you", needs: "dialog", pane: "%7", step: "G1.design" });
    expect(f.notes).toEqual(["mesh · interactive·G1.design: accept Claude's folder trust prompt"]);

    await post("session-start", fixture("interactive.SessionStart.startup"));
    const all = await sessions();
    expect(all).toHaveLength(1);
    [s] = all;
    expect(s.sid).toBe(r.json.session.sid);
    expect(s.launching).toBeUndefined();
    expect(s).toMatchObject({ state: "idle", pid: 4242, step: "G1.design" });
  });

  it("drops the placeholder when its window closes before Claude starts", async () => {
    f.screens["%7"] = TRUST;
    await http("POST", "/local/launch", { pane: "%7", cwd: CWD });
    delete f.screens["%7"];
    await observe([]);
    expect(await sessions()).toEqual([]);
  });

  it("rejects a malformed launch", async () => {
    expect((await http("POST", "/local/launch", { pane: "7", cwd: CWD })).status).toBe(400);
  });
});

describe("sessions that started before mesh setup", () => {
  it("finds the transcript where Claude Code keeps it", () => {
    const s = { cwd: "/home/u/src/my.repo", claudeSessionIds: ["old", "c1"] } as Json;
    expect(transcriptGuess(s, "/home/u/.claude")).toBe("/home/u/.claude/projects/-home-u-src-my-repo/c1.jsonl");
    expect(transcriptGuess({ cwd: "/x", claudeSessionIds: [] } as Json, "/h")).toBeUndefined();
  });

  it("tracks their transcript's activity without any hook", async () => {
    await observe([live("busy")]);
    const path = transcriptGuess((await sessions())[0], process.env.CLAUDE_CONFIG_DIR ?? join(process.env.HOME ?? "", ".claude")) as string;
    f.mtimes[path] = f.now - 60_000;
    daemon.checkTranscripts();
    const [s] = await sessions();
    expect(s).toMatchObject({ state: "working", transcriptMtime: f.now - 60_000 });
    expect(s.hooksVersion).toBeUndefined();
  });

  it("reads the context in use from the transcript's end, again only when it changed", async () => {
    await observe([live("busy")]);
    const path = transcriptGuess((await sessions())[0], process.env.CLAUDE_CONFIG_DIR ?? join(process.env.HOME ?? "", ".claude")) as string;
    const msg = (inp: number, side = false) => JSON.stringify({ type: "assistant", isSidechain: side, message: { usage: { input_tokens: inp, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 500 } } });
    f.tails = { [path]: `${msg(10)}\n${msg(7, true)}\n` };
    f.mtimes[path] = f.now - 60_000;
    daemon.checkTranscripts();
    expect((await sessions())[0].ctxTokens).toBe(90_510);
    const reads = f.tailReads?.length;
    daemon.checkTranscripts();
    expect(f.tailReads?.length).toBe(reads);
    f.tails[path] = `${msg(2000)}\n`;
    f.mtimes[path] = f.now - 1000;
    daemon.checkTranscripts();
    expect((await sessions())[0].ctxTokens).toBe(92_500);
    // RL-62 REQ-62-30: the same transcript with no usage record in its end keeps the last value.
    f.tails[path] = `${JSON.stringify({ type: "user", message: { content: "hi" } })}\n`;
    f.mtimes[path] = f.now;
    daemon.checkTranscripts();
    expect((await sessions())[0]).toMatchObject({ ctxTokens: 92_500, ctxPath: path });
  });

  it("shows the model of the last call after a /model switch", async () => {
    await post("session-start", { ...fixture("interactive.SessionStart.startup"), model: "claude-sonnet-5-5" });
    const path = (await sessions())[0].transcriptPath as string;
    const msg = (model: string, at: number) => JSON.stringify({ type: "assistant", timestamp: new Date(at).toISOString(), message: { model, usage: { input_tokens: 1000 } } });
    // Written before the SessionStart (a resume): the hook's model stays.
    f.tails = { [path]: `${msg("claude-haiku-5-5", f.now - 60_000)}\n` };
    f.mtimes[path] = f.now - 60_000;
    daemon.checkTranscripts();
    expect((await sessions())[0].model).toBe("claude-sonnet-5-5");
    f.tails[path] = `${msg("claude-opus-5-6", f.now + 1000)}\n`;
    f.mtimes[path] = f.now + 1000;
    daemon.checkTranscripts();
    expect((await sessions())[0].model).toBe("claude-opus-5-6");
  });

  it("RL-62 REQ-62-30: keeps CTX past 300 non-message lines, resets it on /clear (a new transcript)", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    const sid = (await sessions())[0].sid;
    const path = (await sessions())[0].transcriptPath as string;
    expect(path).toBeTruthy();
    const usage = JSON.stringify({ type: "assistant", message: { usage: { input_tokens: 1000, cache_read_input_tokens: 40_000 } } });
    const noise = Array.from({ length: 300 }, (_, i) => JSON.stringify({ type: "data-flow-records", i, pad: "x".repeat(400) })).join("\n");
    f.tails = { [path]: `${usage}\n` };
    f.mtimes[path] = f.now - 5000;
    daemon.checkTranscripts();
    expect((await sessions())[0]).toMatchObject({ sid, ctxTokens: 41_000, ctxPath: path });
    // The fake returns only what follows the usage record, as a 64 KB tail would.
    f.tails[path] = `${noise}\n`;
    f.mtimes[path] = f.now - 4000;
    daemon.checkTranscripts();
    expect((await sessions())[0]).toMatchObject({ ctxTokens: 41_000, ctxPath: path });
    // /clear: a SessionStart with source clear on the same pid, a new transcript with no assistant turn.
    const next = `${path.replace(/[^/]+\.jsonl$/, "")}cleared.jsonl`;
    const start = fixture("interactive.SessionStart.startup");
    await post("session-start", { ...start, session_id: "cleared", source: "clear", transcript_path: next });
    const [s] = await sessions();
    expect(s.sid).toBe(sid);
    expect(s.ctxTokens).toBeUndefined();
    expect(s.ctxPath).toBeUndefined();
    f.tails[next] = `${JSON.stringify({ type: "user", message: { content: "hi" } })}\n`;
    f.mtimes[next] = f.now;
    daemon.checkTranscripts();
    expect((await sessions())[0].ctxTokens).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------
// MM-2: labels (AC-03 repo default, AC-04 remembered per checkout, AC-05 POST /local/labels,
// AC-06 no hub → no `unknown`).

describe("labels", () => {
  // Copied from the spec, not imported, so a changed text turns the tests red.
  const RULE = "a label is 1-40 characters: lowercase letters, digits, '.', '_' or '-', starting with a letter or digit";
  const BAD_BODY = "expected {target, labels, mode: set|add|rm} or {cwd, labels}";
  const L = (n: number) => Array.from({ length: n }, (_, i) => `l${String(i + 1).padStart(2, "0")}`);

  const roots: string[] = [];
  afterEach(() => {
    for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const tmp = () => {
    const d = realpathSync(mkdtempSync(join(tmpdir(), "mesh-labels-")));
    roots.push(d);
    return d;
  };
  /** A checkout (a `.git` folder) with `.mesh/agent.yaml` holding `yaml` when given. */
  const checkout = (yaml?: string, dir = join(tmp(), "repo")) => {
    fakeCheckout(dir);
    if (yaml !== undefined) agentYaml(dir, yaml);
    return dir;
  };
  const agentYaml = (dir: string, yaml: string) => {
    mkdirSync(join(dir, ".mesh"), { recursive: true });
    writeFileSync(join(dir, ".mesh", "agent.yaml"), yaml);
  };
  const sub = (dir: string, ...parts: string[]) => {
    const d = join(dir, ...parts);
    mkdirSync(d, { recursive: true });
    return d;
  };

  let pids = 5000;
  /** A SessionStart hook from a new session in `cwd`; returns the recorded session. */
  async function hookAt(cwd: string, pid = ++pids): Promise<Json> {
    const r = await post(
      "session-start",
      { session_id: `claude-${pid}`, cwd, hook_event_name: "SessionStart", transcript_path: `/t/${pid}.jsonl`, source: "startup" },
      { "x-claude-pid": String(pid), "x-tmux-pane": `%${pid}` },
    );
    expect(r.status).toBe(200);
    const s = (await sessions()).find((x) => x.pid === pid);
    expect(s, `session for pid ${pid} recorded`).toBeDefined();
    return s;
  }
  const byPid = async (pid: number) => (await sessions()).find((x) => x.pid === pid);
  const bySid = async (sid: string) => (await sessions()).find((x) => x.sid === sid);
  const labelsCall = (body: unknown) => http("POST", "/local/labels", body);
  const label = (target: string, labels: string[], mode: string) => labelsCall({ target, labels, mode });
  const remember = (cwd: string, labels: string[]) => labelsCall({ cwd, labels });

  describe("AC-03 repo default from .mesh/agent.yaml", () => {
    it("test_AC03_repo_default_at_top", async () => {
      const c = checkout("labels: [Perf, dataplane]\n");
      const s = await hookAt(c);
      expect(s.labels).toStrictEqual(["dataplane", "perf"]);
    });

    it("test_AC03_repo_default_from_subfolder", async () => {
      const c = checkout("labels: [Perf, dataplane]\n");
      const s = await hookAt(sub(c, "a", "b"));
      expect(s.labels).toStrictEqual(["dataplane", "perf"]);
    });

    it("test_AC03_other_keys_ignored", async () => {
      const c = checkout("labels: [x]\nowner: someone\n");
      expect((await hookAt(c)).labels).toStrictEqual(["x"]);
    });

    it("test_AC03_no_file", async () => {
      const c = checkout();
      const s = await hookAt(c);
      expect(s.state).toBe("idle");
      expect(Object.hasOwn(s, "labels")).toBe(false);
    });

    it.each([
      ["test_AC03_invalid_yaml", "labels: [a,\n"],
      ["test_AC03_labels_not_a_list", 'labels: "x"\n'],
      ["test_AC03_bad_label_in_file", 'labels: ["bad label"]\n'],
      ["test_AC03_too_many_in_file", `labels: [${L(11).join(", ")}]\n`],
    ])("%s", async (_name, yaml) => {
      const c = checkout(yaml);
      const file = join(c, ".mesh", "agent.yaml");
      const s = await hookAt(c);
      expect(s.state).toBe("idle");
      expect(Object.hasOwn(s, "labels"), JSON.stringify(s.labels)).toBe(false);
      expect(f.logs.filter((l) => l.includes(file))).toHaveLength(1);
      // Positive control: a valid file in a fresh checkout is read by the same daemon.
      const good = checkout("labels: [ok]\n");
      expect((await hookAt(good)).labels).toStrictEqual(["ok"]);
    });

    it("test_AC03_not_a_checkout", async () => {
      const dir = tmp();
      agentYaml(dir, "labels: [x]\n");
      const s = await hookAt(dir);
      expect(Object.hasOwn(s, "labels")).toBe(false);
    });
  });

  describe("AC-04 remembered labels per checkout", () => {
    it("test_AC04_cwd_answer_is_checkout_top", async () => {
      const c = checkout("labels: [perf]\n");
      const r = await remember(sub(c, "sub"), ["GPU"]);
      expect(r.status).toBe(200);
      expect(r.json.cwd).toBe(c);
      expect(r.json.labels).toStrictEqual(["gpu"]);
      expect(Object.hasOwn(r.json, "unknown")).toBe(false);
    });

    it("test_AC04_cwd_outside_checkout_key_is_cwd", async () => {
      const d = tmp();
      const r = await remember(d, ["a"]);
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ cwd: d, labels: ["a"] });
      // A new session in that folder gets the list.
      expect((await hookAt(d)).labels).toStrictEqual(["a"]);
    });

    it("test_AC04_cwd_invalid_400", async () => {
      const c = checkout("labels: [perf]\n");
      expect(await remember(c, ["bad label"])).toEqual({ status: 400, json: { error: `not a label: bad label (${RULE})` } });
      expect((await hookAt(c)).labels).toStrictEqual(["perf"]);
    });

    it("test_AC04_new_session_gets_remembered", async () => {
      const c = checkout("labels: [perf]\n");
      expect((await remember(sub(c, "sub"), ["GPU"])).status).toBe(200);
      expect((await hookAt(sub(c, "other"))).labels).toStrictEqual(["gpu"]);
      expect((await hookAt(c)).labels).toStrictEqual(["gpu"]);
    });

    it("test_AC04_launch_placeholder_gets_remembered", async () => {
      const c = checkout("labels: [perf]\n");
      expect((await remember(c, ["gpu"])).status).toBe(200);
      f.screens["%77"] = "starting";
      const r = await http("POST", "/local/launch", { pane: "%77", cwd: c, name: "repo·x" });
      expect(r.status).toBe(200);
      expect(r.json.session.labels).toStrictEqual(["gpu"]);
      expect((await bySid(r.json.session.sid)).labels).toStrictEqual(["gpu"]);
      // Its first hook adopts it; the labels stay.
      await post("session-start", { session_id: "claude-77", cwd: c, hook_event_name: "SessionStart", transcript_path: "/t/77.jsonl", source: "startup" }, { "x-claude-pid": "77", "x-tmux-pane": "%77" });
      const adopted = await byPid(77);
      expect(adopted.sid).toBe(r.json.session.sid);
      expect(adopted.launching).toBeUndefined();
      expect(adopted.labels).toStrictEqual(["gpu"]);
    });

    it("test_AC04_worktree_is_own_checkout", async () => {
      const root = tmp();
      const c = checkout("labels: [perf]\n", join(root, "main"));
      const wt = fakeWorktree(join(root, "wt"), join(c, ".git", "worktrees", "wt"), "https://example.org/team/repo.git");
      agentYaml(wt, "labels: [wt]\n");
      expect((await remember(c, ["gpu"])).status).toBe(200);
      expect((await hookAt(wt)).labels).toStrictEqual(["wt"]);
      // Positive control: the main checkout got the remembered list.
      expect((await hookAt(c)).labels).toStrictEqual(["gpu"]);
    });

    it("test_AC04_live_session_keeps_labels", async () => {
      const c = checkout("labels: [perf]\n");
      const s = await hookAt(c);
      expect(s.labels).toStrictEqual(["perf"]);
      expect((await remember(c, ["gpu"])).status).toBe(200);
      expect((await bySid(s.sid)).labels).toStrictEqual(["perf"]);
    });

    it("test_AC04_empty_remembered_beats_file", async () => {
      const c = checkout("labels: [perf]\n");
      expect((await hookAt(c)).labels).toStrictEqual(["perf"]);
      const r = await remember(c, []);
      expect(r.status).toBe(200);
      expect(r.json.labels).toStrictEqual([]);
      expect(Object.hasOwn(await hookAt(c), "labels")).toBe(false);
    });

    it("test_AC04_survives_restart", async () => {
      const c = checkout("labels: [perf]\n");
      const path = join(tmp(), "daemon.db");
      await daemon.stop();
      const first = await DaemonStore.open(path);
      await boot(first);
      expect((await remember(c, ["gpu"])).status).toBe(200);
      await daemon.stop();
      first.close();
      const second = await DaemonStore.open(path);
      await boot(second);
      expect((await hookAt(c)).labels).toStrictEqual(["gpu"]);
    });

    it("test_AC04_no_session_change", async () => {
      const c = checkout("labels: [perf]\n");
      await hookAt(c);
      await hookAt(sub(c, "x"));
      const before = await sessions();
      expect((await remember(c, ["gpu"])).status).toBe(200);
      expect(await sessions()).toStrictEqual(before);
    });
  });

  describe("AC-05 POST /local/labels with a target", () => {
    async function two() {
      const c = checkout("labels: [perf]\n");
      const s1 = await hookAt(c);
      const s2 = await hookAt(sub(c, "s2"));
      expect(s1.labels).toStrictEqual(["perf"]);
      expect(s2.labels).toStrictEqual(["perf"]);
      return { c, s1, s2 };
    }

    it("test_AC05_set_add_rm_sequence", async () => {
      const { s1 } = await two();
      const steps: [string[], string, string[]][] = [
        [["b", "a"], "set", ["a", "b"]],
        [["c"], "add", ["a", "b", "c"]],
        [["a", "x"], "rm", ["b", "c"]],
      ];
      for (const [labels, mode, want] of steps) {
        const r = await label(s1.sid, labels, mode);
        expect(r.status, mode).toBe(200);
        expect(r.json.session.sid).toBe(s1.sid);
        expect(r.json.session.labels).toStrictEqual(want);
        expect((await bySid(s1.sid)).labels).toStrictEqual(want);
      }
    });

    it("test_AC05_set_empty_removes_key", async () => {
      const { s1 } = await two();
      const r = await label(s1.sid, [], "set");
      expect(r.status).toBe(200);
      expect(Object.hasOwn(r.json.session, "labels")).toBe(false);
      expect(Object.hasOwn(await bySid(s1.sid), "labels")).toBe(false);
    });

    it("test_AC05_add_normalises", async () => {
      const { s1 } = await two();
      const r = await label(s1.sid, ["Z "], "add");
      expect(r.status).toBe(200);
      expect(r.json.session.labels).toStrictEqual(["perf", "z"]);
    });

    it("test_AC05_remembered_for_checkout", async () => {
      const { c, s1 } = await two();
      expect((await label(s1.sid, ["b", "a"], "set")).status).toBe(200);
      expect((await hookAt(sub(c, "later"))).labels).toStrictEqual(["a", "b"]);
    });

    it("test_AC05_other_session_unchanged", async () => {
      const { s1, s2 } = await two();
      await label(s1.sid, ["b", "a"], "set");
      await label(s1.sid, ["c"], "add");
      await label(s1.sid, ["a", "x"], "rm");
      expect((await bySid(s1.sid)).labels).toStrictEqual(["b", "c"]);
      expect((await bySid(s2.sid)).labels).toStrictEqual(["perf"]);
    });

    it("test_AC05_unknown_target_404", async () => {
      await two();
      expect(await label("nope", ["a"], "set")).toEqual({ status: 404, json: { error: 'no live session matches "nope"' } });
    });

    it("test_AC05_eleven_refused_nothing_changes", async () => {
      const { c, s1 } = await two();
      expect((await label(s1.sid, L(10), "set")).status).toBe(200);
      const r = await label(s1.sid, ["zz"], "add");
      expect(r).toEqual({ status: 400, json: { error: "at most 10 labels" } });
      expect((await bySid(s1.sid)).labels).toStrictEqual(L(10));
      expect((await hookAt(sub(c, "after"))).labels).toStrictEqual(L(10));
      // Directly with set, too.
      expect(await label(s1.sid, L(11), "set")).toEqual({ status: 400, json: { error: "at most 10 labels" } });
      expect((await bySid(s1.sid)).labels).toStrictEqual(L(10));
    });

    it("test_AC05_invalid_label_400", async () => {
      const { s1 } = await two();
      expect(await label(s1.sid, ["bad label"], "set")).toEqual({ status: 400, json: { error: `not a label: bad label (${RULE})` } });
      expect((await bySid(s1.sid)).labels).toStrictEqual(["perf"]);
    });

    it("test_AC05_bad_body_400", async () => {
      const { s1 } = await two();
      for (const body of [{ labels: ["a"] }, { target: s1.sid, labels: ["a"] }, { target: s1.sid, labels: ["a"], mode: "merge" }]) {
        expect(await labelsCall(body), JSON.stringify(body)).toEqual({ status: 400, json: { error: BAD_BODY } });
      }
      expect((await bySid(s1.sid)).labels).toStrictEqual(["perf"]);
    });
  });

  describe("AC-06 without a hub", () => {
    it("test_AC06_no_hub_no_key", async () => {
      const c = checkout();
      const s = await hookAt(c);
      const r = await label(s.sid, ["gpu"], "set");
      expect(r.status).toBe(200);
      expect(r.json.session.labels).toStrictEqual(["gpu"]);
      expect(Object.hasOwn(r.json, "unknown")).toBe(false);
      const rc = await remember(c, ["gpu"]);
      expect(rc.status).toBe(200);
      expect(Object.hasOwn(rc.json, "unknown")).toBe(false);
    });
  });
});

// MM-3 AC-23: the offer routes of the local API on a daemon that is not logged in to a hub.
describe("offers", () => {
  const NOT_LOGGED_IN = { error: "not logged in to a hub; run: mesh login" };

  it("test_AC23_accept_not_logged_in_409", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    expect(await http("POST", "/local/accept", { step: "G1.a" })).toEqual({ status: 409, json: NOT_LOGGED_IN });
    expect(await http("POST", "/local/accept", { step: "G1.a", target: "interactive" })).toEqual({ status: 409, json: NOT_LOGGED_IN });
    expect((await sessions())[0].step).toBeUndefined();
  });

  it("test_AC23_offers_not_logged_in_409", async () => {
    expect(await http("GET", "/local/offers")).toEqual({ status: 409, json: NOT_LOGGED_IN });
  });

  it("test_AC23_session_accept_local", async () => {
    await post("session-start", fixture("interactive.SessionStart.startup"));
    const set = await http("POST", "/local/session-accept", { target: "interactive", accept: ["user:bob", "self"] });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect(set.json.session.accept).toStrictEqual(["user:bob", "self"]);
    expect((await sessions())[0].accept).toStrictEqual(["user:bob", "self"]);
    expect(await http("POST", "/local/session-accept", { target: "interactive", accept: ["bob"] })).toEqual({
      status: 400,
      json: { error: "not an accept rule: bob (an accept rule is self, off, user:<id> or machine:<nickname or id>)" },
    });
    expect((await sessions())[0].accept).toStrictEqual(["user:bob", "self"]);
    const clear = await http("POST", "/local/session-accept", { target: "interactive", accept: null });
    expect(clear.status).toBe(200);
    expect(Object.hasOwn(clear.json.session, "accept")).toBe(false);
    expect(Object.hasOwn((await sessions())[0], "accept")).toBe(false);
    expect(await http("POST", "/local/session-accept", { target: "nope", accept: ["self"] })).toEqual({ status: 404, json: { error: 'no live session matches "nope"' } });
  });
});

describe("GET /local/status: loginHub", () => {
  it("names the hub of a credentials file with no login, only then", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mesh-status-"));
    const credentialsPath = join(dir, "credentials.json");
    const s = await DaemonStore.open(":memory:");
    const d = new Daemon({ config: CONFIG, store: s, deps: defaultDeps({ listAgents: async () => [], paste: async () => true, wakeBackground: async () => ({ ok: true }), notify: async () => undefined, log: () => undefined }), credentialsPath, intervals: { reconcileMs: 0, transcriptMs: 0, tickMs: 0, deliveryMs: 0 } });
    try {
      expect(d.status()).toMatchObject({ hub: "not-logged-in", mode: "none" });
      expect(d.status().loginHub).toBeUndefined();
      writeFileSync(credentialsPath, JSON.stringify({ hub: "https://hub.example/" }));
      expect(d.status()).toMatchObject({ hub: "not-logged-in", mode: "team", loginHub: "https://hub.example" });
      expect(d.status().hubUrl).toBeUndefined();
      writeFileSync(credentialsPath, JSON.stringify({ hub: "https://hub.example", token: "t", user: { id: "ann", name: "Ann", roles: [] } }));
      const later = Date.now() / 1000 + 5;
      utimesSync(credentialsPath, later, later);
      const st = d.status();
      expect(st).toMatchObject({ hub: "ok", mode: "team", hubUrl: "https://hub.example", user: "ann" });
      expect(st.loginHub).toBeUndefined();
    } finally {
      s.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("account usage from the status line", () => {
  const input = (pct: number) => ({ session_id: SID, rate_limits: { seven_day: { used_percentage: pct, resets_at: 1798466400 } } });

  it("keeps the last usage a status line gave and shows it in the status", async () => {
    expect((await http("GET", "/local/status")).json.usage).toBeUndefined();
    expect((await http("POST", "/mesh/statusline", input(51))).status).toBe(200);
    expect((await http("GET", "/local/status")).json.usage).toEqual({ sevenDay: { usedPercent: 51, resetsAt: 1798466400_000 }, at: f.now });
    f.now += 1000;
    await http("POST", "/mesh/statusline", input(51));
    expect(((await http("GET", "/local/status")).json.usage as { at: number }).at).toBe(f.now - 1000);
    await http("POST", "/mesh/statusline", input(52));
    expect((await http("GET", "/local/status")).json.usage).toMatchObject({ sevenDay: { usedPercent: 52 }, at: f.now });
  });

  it("ignores an input without rate_limits, and refuses one without the key", async () => {
    await http("POST", "/mesh/statusline", { session_id: SID });
    expect((await http("GET", "/local/status")).json.usage).toBeUndefined();
    expect((await http("POST", "/mesh/statusline", input(1), { "x-mesh-key": "nope" })).status).toBe(401);
  });

  const shown = async () => ((await http("GET", "/local/status")).json.usage as AccountUsage | undefined)?.sevenDay?.usedPercent;
  const line = (sid: string, pct: number) => http("POST", "/mesh/statusline", { ...input(pct), session_id: sid });

  it("does not take the old numbers of idle sessions", async () => {
    await line("busy", 5);
    await line("idle", 94);
    await line("idle", 94);
    expect(await shown()).toBe(5);
    await line("busy", 6);
    expect(await shown()).toBe(6);
  });

  it("the poll wins over status lines, until it has given nothing for 15 minutes", async () => {
    await line("a", 94);
    f.usage = { sevenDay: { usedPercent: 0, resetsAt: 1798466400_000 }, at: f.now };
    await daemon.pollUsage();
    await line("a", 95);
    expect(await shown()).toBe(0);
    f.now += 5 * 60_000;
    f.usage = { ...f.usage, at: f.now };
    await daemon.pollUsage();
    expect((await http("GET", "/local/status")).json.usage.at).toBe(f.now);
    delete f.usage;
    f.now += 15 * 60_000;
    await daemon.pollUsage();
    expect(await shown()).toBe(0);
    await line("a", 96);
    expect(await shown()).toBe(96);
  });
});
