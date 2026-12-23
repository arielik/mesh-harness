// RL-67 Part A (docs/specs/RL-67.md): the dispatch engine through a real daemon (HTTP, hooks, both stores), with a
// fake session start and a fake tmux paste. The TUI part is in src/cli/tui/direct.test.ts.

import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Daemon, defaultDeps, type DaemonDeps } from "../src/daemon/index.ts";
import type { DispatchStart } from "../src/daemon/dispatch.ts";
import { resolvePaths, type AgentEntry, type DaemonConfig, type DispatchView, type Session } from "../src/protocol/index.ts";
import { DaemonStore } from "../src/store/index.ts";
import { fakeCheckout, fakeWorktree } from "./helpers/git-tree.ts";

const KEY = "k".repeat(32);
const T0 = Date.parse("2026-12-23T12:34:00Z");
const RULE = "─".repeat(40);
const EMPTY = [RULE, "❯ ", RULE, "  ? for shortcuts"].join("\n");
const DRAFT = [RULE, "❯ half a thought", RULE, "  ? for shortcuts"].join("\n");
const TRUST = "Do you trust the files in this folder?\n❯ 1. Yes, I trust this folder\n  2. No, exit";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- HTTP JSON bodies in assertions
type Json = any;

let root: string;
let daemon: Daemon;
let now: number;
let agents: AgentEntry[];
let pastes: { pane: string; text: string }[];
let screens: Record<string, { screen: string; copyMode: boolean }>;
let starts: DispatchStart[];
/** How the start of a folder goes: an error, not recorded, or it never ends. */
let plan: Record<string, "error" | "unlisted" | "hang">;
let gitOut: (args: readonly string[]) => { code: number; stdout: string };
let config: Partial<DaemonConfig>;
let aide: unknown;
let db: DaemonStore;

const src = () => join(root, "src");

async function boot(): Promise<void> {
  const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "config"), MESH_STATE_DIR: join(root, "state") }, root);
  db = await DaemonStore.open(paths.daemonDb);
  let ids = 0;
  const deps: DaemonDeps = defaultDeps({
    harness: () => ({ hash: "h", parts: { repo: "r", user: "u", plugins: "none", mesh: "t" } }),
    claudeVersion: async () => "2.1.350",
    scanRuns: () => [],
    listAgents: async () => agents,
    paste: async (pane, text) => {
      pastes.push({ pane, text });
      return true;
    },
    wakeBackground: async () => ({ ok: true }),
    notify: async () => undefined,
    now: () => now,
    newId: () => `sid-${now}-${++ids}`,
    mtime: () => undefined,
    tail: () => undefined,
    alive: () => true,
    after: () => undefined,
    readAideConfig: () => aide,
    git: async (_cwd, args) => ({ stderr: "", ...gitOut(args) }),
    paneText: async (pane) => screens[pane]?.screen,
    paneState: async (pane) => screens[pane],
    startSession: async (o) => {
      starts.push(o);
      const how = plan[o.name];
      if (how === "error") throw new Error("tmux new-session failed: no space");
      if (how === "hang") return await new Promise(() => undefined);
      const pane = `%${100 + starts.length}`;
      screens[pane] ??= { screen: EMPTY, copyMode: false };
      if (how === "unlisted") return { session: `${o.name}-x`, pane, listed: false };
      await o.launch({ pane, cwd: o.dir, name: o.name, tmuxSocket: "/tmp/s" });
      return { session: `${o.name}-x`, pane, listed: true };
    },
    log: () => undefined,
  });
  const cfg = { port: 0, key: KEY, notify: false, workspaceRoots: [], autopilot: "off", shareSessions: "steps", accept: ["self"], assignments: "deliver", remoteStop: false, teamOffers: false, updateCheck: false, tuiTmux: true, claudeRemoteControl: true, ...config } as DaemonConfig;
  daemon = new Daemon({ config: cfg, store: db, deps, paths, intervals: { reconcileMs: 0, transcriptMs: 0, tickMs: 0, deliveryMs: 0 } });
  await daemon.start(0);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "mesh-rl67-"));
  for (const d of ["state", "config"]) mkdirSync(join(root, d));
  for (const r of ["payments-api", "web", "infra"]) fakeCheckout(join(src(), r), `git@git.example:team/${r}.git`);
  now = T0;
  agents = [];
  pastes = [];
  screens = {};
  starts = [];
  plan = {};
  gitOut = () => ({ code: 1, stdout: "" });
  config = {};
  aide = { roots: [src()] };
  await boot();
});
afterEach(async () => {
  await daemon.stop();
  db.db.close();
  rmSync(root, { recursive: true, force: true });
});
async function restart(): Promise<void> {
  await daemon.stop();
  db.db.close();
  await boot();
}

function http(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: Json }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? "" : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port: daemon.port, method, path, headers: { "x-mesh-key": KEY, "content-type": "application/json", "content-length": Buffer.byteLength(data), ...headers } }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : undefined }));
    });
    req.on("error", reject);
    req.end(data);
  });
}
const send = (text: string, targets: unknown[], more: Record<string, unknown> = {}) => http("POST", "/local/dispatch", { text, targets, ...more });
const dir = (r: string) => ({ dir: join(src(), r) });
const settle = () => new Promise((r) => setTimeout(r, 20));
const views = async (): Promise<DispatchView[]> => (await http("GET", "/local/status")).json.dispatches ?? [];
const only = async () => ((await views())[0] as DispatchView).targets;
const sessions = async (): Promise<Session[]> => (await http("GET", "/local/sessions")).json.sessions;

let pid = 5000;
interface Claude {
  id: string;
  pid: number;
  pane: string;
  cwd: string;
}
const hook = (c: Claude, slug: string, input: Record<string, unknown> = {}) =>
  http("POST", `/mesh/hook/${slug}`, { session_id: c.id, cwd: c.cwd, hook_event_name: slug, ...input }, { "x-claude-pid": String(c.pid), "x-tmux-pane": c.pane, "x-tmux": "/tmp/s,1,0", "x-mesh-hooks": "3" });
async function idle(c: Claude): Promise<void> {
  agents = [...agents.filter((a) => a.pid !== c.pid), { kind: "interactive", pid: c.pid, cwd: c.cwd, sessionId: c.id, status: "idle" }];
  now += 1000;
  await daemon.reconcile();
  await settle();
}
/** Claude starts in a pane: its first hook, then the listing says it is idle. */
async function claude(pane: string, cwd: string): Promise<Claude> {
  const c = { id: `claude-${++pid}`, pid, pane, cwd };
  screens[pane] ??= { screen: EMPTY, copyMode: false };
  await hook(c, "session-start", { source: "startup" });
  await idle(c);
  return c;
}

describe("RL-67 the direct dispatch", () => {
  it("AC-1 a repo with no session: one starts there and its first prompt is the text, unchanged", async () => {
    for (const [i, text] of ["add a CSV export;", "-x is not an option", "!important: read it", "first line\n\n  second; line"].entries()) {
      const r = await send(text, [dir("payments-api")], { path: "/person/bin:/usr/bin", tmuxSocket: "/tmp/s" });
      expect(r.status).toBe(202);
      expect(r.json.targets).toMatchObject([{ name: "payments-api" }]);
      await settle();
      expect(starts).toHaveLength(i + 1);
      const s = starts[i] as DispatchStart;
      expect(s).toMatchObject({ dir: join(src(), "payments-api"), name: "payments-api", path: "/person/bin:/usr/bin", tmuxSocket: "/tmp/s" });
      // REQ-DP-11: nothing the start gets holds the text.
      expect(JSON.stringify(s)).not.toContain(text.slice(0, 8));
      expect(pastes).toHaveLength(i);
      const c = await claude(`%${101 + i}`, join(src(), "payments-api"));
      expect(pastes).toHaveLength(i + 1);
      expect(pastes[i]?.pane).toBe(c.pane);
      expect(pastes[i]?.text).toMatch(/^MESH: a task from your person, sent from mesh at \d\d:\d\d UTC\.\n/);
      expect(pastes[i]?.text.split("\n").slice(1).join("\n")).toBe(text);
      // REQ-DP-13: working only when Claude reports the prompt.
      expect((await views()).at(-1)?.targets[0]).toMatchObject({ state: "queued", reason: "sent" });
      await hook(c, "prompt", { prompt: pastes[i]?.text, prompt_id: "p1" });
      expect((await views()).at(-1)?.targets[0]?.state).toBe("working");
      // A Stop of another prompt does not end it.
      await hook(c, "stop", { prompt_id: "p0" });
      expect((await views()).at(-1)?.targets[0]?.state).toBe("working");
      await hook(c, "stop", { prompt_id: "p1" });
      expect((await views()).at(-1)?.targets[0]?.state).toBe("done");
      now += 61_000;
    }
    expect(await views()).toEqual([]);
  });

  it("REQ-DP-13 a long text that Claude reports inside its pasted_content tag is seen, for a dispatch and for a say", async () => {
    const wrap = (text = "") => `\n\n<pasted_content id="7a09">\n${text}\n</pasted_content id="7a09">\n`;
    const c = await claude("%7", join(src(), "web"));
    const sid = (await sessions())[0]?.sid;
    await send("do this:\n\n- one;\n- two;", [{ sid }]);
    await settle();
    await hook(c, "prompt", { prompt: wrap(pastes[0]?.text), prompt_id: "p" });
    expect((await only())[0]?.state).toBe("working");
    await hook(c, "stop", { prompt_id: "p" });
    await idle(c);
    await http("POST", "/local/say", { target: sid, text: "a\nb\nc\nd" });
    await settle();
    await hook(c, "prompt", { prompt: wrap(pastes[1]?.text) });
    // mesh typed both: neither counts as a prompt of the person.
    expect((await sessions())[0]).toMatchObject({ turns: 2, humanPrompts: 0 });
  });

  it("REQ-DP-12 a one-line slash command goes to a new session as it is, and to a live one as text", async () => {
    await send("/review the last commit", [dir("web")]);
    await settle();
    const c = await claude("%101", join(src(), "web"));
    expect(pastes[0]?.text).toBe("/review the last commit");
    await hook(c, "prompt-expansion", { command_name: "review", expansion_type: "skill" });
    expect((await only())[0]?.state).toBe("working");
    await hook(c, "stop");
    await idle(c);
    const sid = (await sessions())[0]?.sid;
    await send("/review again", [{ sid }]);
    await settle();
    expect(pastes[1]?.text).toMatch(/^MESH: .*\n\/review again$/);
  });

  it("AC-2 a live session gets the text once and nothing starts", async () => {
    const c = await claude("%7", join(src(), "web"));
    const sid = (await sessions())[0]?.sid;
    expect((await send("fix the header", [{ sid }])).status).toBe(202);
    await settle();
    await daemon.reconcile();
    await daemon.deliverPending();
    expect(starts).toHaveLength(0);
    expect(pastes.map((p) => p.pane)).toEqual([c.pane]);
  });

  it("a busy session gets the text through its Stop hook, and that Stop does not end the target", async () => {
    const c = await claude("%7", join(src(), "web"));
    await hook(c, "prompt", { prompt: "mine", prompt_id: "a" });
    await send("then fix the header", [{ sid: (await sessions())[0]?.sid }]);
    await settle();
    expect((await only())[0]).toMatchObject({ state: "queued", reason: "busy" });
    const r = await hook(c, "stop", { prompt_id: "a" });
    expect(JSON.stringify(r.json)).toContain("then fix the header");
    expect((await only())[0]?.state).toBe("working");
    await hook(c, "stop", { prompt_id: "a", stop_hook_active: true });
    expect((await only())[0]?.state).toBe("done");
    expect(pastes).toHaveLength(0);
  });

  it("AC-3 three targets, one fails to start: the others go on and the failed one is named", async () => {
    plan = { infra: "error" };
    await send("move CI to v5", [dir("infra"), dir("web"), dir("payments-api")]);
    await settle();
    expect(starts.map((s) => s.name)).toEqual(["infra", "web", "payments-api"]);
    for (const [pane, r] of [["%102", "web"], ["%103", "payments-api"]] as const) {
      const c = await claude(pane, join(src(), r));
      await hook(c, "prompt", { prompt: pastes.at(-1)?.text });
    }
    expect((await only()).map((t) => [t.name, t.state])).toEqual([
      ["infra", "failed"],
      ["web", "working"],
      ["payments-api", "working"],
    ]);
    expect((await only())[0]?.reason).toContain("no space");
  });

  it("REQ-DP-8 a start that mesh could not record is failed and names the tmux session", async () => {
    plan = { web: "unlisted" };
    await send("x", [dir("web")]);
    await settle();
    expect((await only())[0]).toMatchObject({ state: "failed", reason: expect.stringContaining("web-x") });
  });

  it("AC-4 the trust question: the text waits, 70 minutes too, and goes once it is answered", async () => {
    screens["%101"] = { screen: TRUST, copyMode: false };
    await send("hello", [dir("web")]);
    await settle();
    await daemon.checkLaunches();
    expect((await only())[0]).toMatchObject({ state: "queued", reason: "trust question" });
    now += 70 * 60_000;
    await daemon.reconcile();
    expect((await only())[0]).toMatchObject({ state: "queued", reason: "trust question" });
    screens["%101"] = { screen: EMPTY, copyMode: false };
    await claude("%101", join(src(), "web"));
    expect(pastes).toHaveLength(1);
  });

  it("the trust question answered with no: the pane is gone and the target is failed", async () => {
    screens["%101"] = { screen: TRUST, copyMode: false };
    await send("hello", [dir("web")]);
    await settle();
    delete screens["%101"];
    now += 5000;
    await daemon.reconcile();
    expect((await only())[0]).toMatchObject({ state: "failed", reason: "Claude ended before it took the text" });
  });

  it("AC-5 a swallowed paste is 'not seen at the prompt', never working, and is not pasted again; a late one counts", async () => {
    await send("hello", [dir("web")]);
    await settle();
    const c = await claude("%101", join(src(), "web"));
    now += 19_000;
    daemon.dispatches?.pump();
    expect((await only())[0]?.state).toBe("queued");
    now += 2_000;
    daemon.dispatches?.pump();
    expect((await only())[0]).toMatchObject({ state: "failed", reason: "not seen at the prompt (%101)" });
    await idle(c);
    expect(pastes).toHaveLength(1);
    // Another prompt is not the text.
    await hook(c, "prompt", { prompt: "something else" });
    expect((await only())[0]?.state).toBe("failed");
    await hook(c, "prompt", { prompt: pastes[0]?.text });
    expect((await only())[0]?.state).toBe("working");
  });

  it("AC-6 a restart between two targets starts and sends each at most once", async () => {
    plan = { web: "hang" };
    await send("hello", [dir("payments-api"), dir("web"), dir("infra")]);
    await settle();
    expect(starts.map((s) => s.name)).toEqual(["payments-api", "web"]);
    plan = {};
    await restart();
    await settle();
    // web had begun and gave no pane: failed, not started again. infra had not begun: it starts now.
    expect(starts.map((s) => s.name)).toEqual(["payments-api", "web", "infra"]);
    expect((await only()).map((t) => t.state)).toEqual(["starting", "failed", "starting"]);
    expect((await only())[1]?.reason).toContain("interrupted");
    await claude("%101", join(src(), "payments-api"));
    expect(pastes).toHaveLength(1);
    await restart();
    await daemon.reconcile();
    await settle();
    expect(pastes).toHaveLength(1);
    expect(statSync(join(root, "state", "dispatch.db")).mode & 0o777).toBe(0o600);
  });

  it("REQ-DP-17 a crash after the message was queued and before the row was saved does not queue it twice", async () => {
    await claude("%7", join(src(), "web"));
    const sid = (await sessions())[0]?.sid as string;
    screens["%7"] = { screen: DRAFT, copyMode: false };
    await send("hello", [{ sid }]);
    await settle();
    await daemon.stop();
    const { DatabaseSync } = await import("node:sqlite");
    const raw = new DatabaseSync(join(root, "state", "dispatch.db"));
    raw.exec("UPDATE target SET message = NULL");
    raw.close();
    db.db.close();
    await boot();
    expect(db.pendingMessages(sid)).toHaveLength(1);
  });

  it("AC-7 a draft, copy mode and vim NORMAL hold the text back; it goes when they are gone", async () => {
    const c = await claude("%7", join(src(), "web"));
    const sid = (await sessions())[0]?.sid;
    screens["%7"] = { screen: DRAFT, copyMode: false };
    await send("hello", [{ sid }]);
    await settle();
    expect(pastes).toHaveLength(0);
    expect((await only())[0]).toMatchObject({ state: "queued", reason: "unsent draft" });
    screens["%7"] = { screen: EMPTY, copyMode: true };
    await idle(c);
    expect((await only())[0]?.reason).toBe("scrolled back (copy mode)");
    screens["%7"] = { screen: `${EMPTY}\n  -- NORMAL --`, copyMode: false };
    await idle(c);
    expect((await only())[0]?.reason).toBe("vim NORMAL mode");
    expect(pastes).toHaveLength(0);
    screens["%7"] = { screen: EMPTY, copyMode: false };
    await idle(c);
    expect(pastes).toHaveLength(1);
  });

  it("REQ-DP-14 a say waits for the draft too", async () => {
    const c = await claude("%7", join(src(), "web"));
    const sid = (await sessions())[0]?.sid;
    screens["%7"] = { screen: DRAFT, copyMode: false };
    await http("POST", "/local/say", { target: sid, text: "hi" });
    await settle();
    expect(pastes).toHaveLength(0);
    screens["%7"] = { screen: EMPTY, copyMode: false };
    await idle(c);
    expect(pastes.map((p) => p.text)).toEqual(["hi"]);
  });

  it("REQ-DP-6 the limits: 8 targets, 5 new, maxSessions for all together, 4000 characters, plain lines", async () => {
    for (let i = 0; i < 9; i++) fakeCheckout(join(src(), `r${i}`), `git@git.example:team/r${i}.git`);
    const many = (n: number) => Array.from({ length: n }, (_, i) => dir(`r${i}`));
    expect((await send("x", many(9))).status).toBe(400);
    expect((await send("x", many(6), { confirmed: true })).json).toMatchObject({ code: "dispatch-limit" });
    expect((await send("x".repeat(4001), [dir("web")])).status).toBe(400);
    expect((await send("a\x1b[31mb", [dir("web")])).status).toBe(400);
    expect((await send("  ", [dir("web")])).status).toBe(400);
    config = { maxSessions: 2 };
    await restart();
    expect((await send("x", many(3))).json).toMatchObject({ code: "dispatch-limit" });
    expect(starts).toHaveLength(0);
    expect((await send("x", many(2))).status).toBe(202);
  });

  it("REQ-DP-4 a y for more than 3 targets, a stale checkout and a session that waits; else none", async () => {
    for (let i = 0; i < 4; i++) fakeCheckout(join(src(), `r${i}`), `git@git.example:team/r${i}.git`);
    const four = [0, 1, 2, 3].map((i) => dir(`r${i}`));
    expect((await send("x", four)).json).toMatchObject({ code: "dispatch-confirm", error: "4 targets" });
    expect(starts).toHaveLength(0);
    expect((await send("x", four, { confirmed: true })).status).toBe(202);
    gitOut = (args) => (args[0] === "rev-list" ? { code: 0, stdout: "250\n" } : args[0] === "symbolic-ref" ? { code: 0, stdout: "refs/remotes/origin/main\n" } : { code: 0, stdout: `${"a".repeat(40)}\n` });
    expect((await send("x", [dir("web")])).json).toMatchObject({ code: "dispatch-confirm", error: "web is 250 commits behind origin/main" });
    gitOut = () => ({ code: 1, stdout: "" });
    const c = await claude("%7", join(src(), "web"));
    await hook(c, "stop", { last_assistant_message: "Shall I drop the table?" });
    const s = (await sessions()).find((x) => x.pane === "%7");
    expect((await send("x", [{ sid: s?.sid }])).json).toMatchObject({ code: "dispatch-confirm", error: expect.stringContaining("waits for your answer") });
  });

  it("REQ-DP-1 no roots: refused with the command, no fallback to workspaceRoots; a folder outside the roots is refused", async () => {
    config = { workspaceRoots: [src()] };
    aide = { enabled: true };
    await restart();
    expect((await send("x", [dir("web")])).json).toMatchObject({ code: "dispatch-no-roots", error: expect.stringContaining("mesh setup --aide-roots") });
    aide = { roots: ["relative"] };
    expect((await http("GET", "/local/dispatch/repos")).json).toEqual({ roots: [], repos: [] });
    aide = { roots: [src()] };
    expect((await send("x", [{ dir: root }])).json).toMatchObject({ code: "dispatch-target" });
    expect((await send("x", [dir("web"), dir("web")])).json).toMatchObject({ code: "dispatch-target" });
    expect((await send("x", [{ sid: "nope" }])).json).toMatchObject({ code: "dispatch-target" });
  });

  it("the repos: each checkout once with its branch, worktrees marked", async () => {
    fakeWorktree(join(src(), "web-fix"), join(root, "store"), "git@git.example:team/web.git");
    writeFileSync(join(root, "store", "HEAD"), "ref: refs/heads/fix/a\n");
    const r = (await http("GET", "/local/dispatch/repos")).json;
    expect(r.repos.map((x: Json) => [x.name, x.branch, x.worktree])).toEqual([
      ["infra", "main", false],
      ["payments-api", "main", false],
      ["web", "main", false],
      ["web-fix", "fix/a", true],
    ]);
  });

  it("an Esc in the middle of the turn is a failure after 30 s idle with no Stop", async () => {
    const c = await claude("%7", join(src(), "web"));
    await send("one", [{ sid: (await sessions())[0]?.sid }]);
    await settle();
    await hook(c, "prompt", { prompt: pastes[0]?.text });
    await idle(c);
    expect((await only())[0]?.state).toBe("working");
    now += 31_000;
    await idle(c);
    expect((await only())[0]).toMatchObject({ state: "failed", reason: "interrupted" });
  });
});
