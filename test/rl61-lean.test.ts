// RL-61: the lean paths of `mesh say`, `mesh status`, `mesh jump` (and --next) and the plain status reads
// (src/cli/lean-commands.ts). They must print what the full commands print, with the same exit codes and
// errors, check what they read as the schemas do, and hand back to the full command (sending nothing) for
// what they do not handle.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { dispatch } from "../src/cli/commands.ts";
import type { CliEnv } from "../src/cli/context.ts";
import { LEAN_ENUMS, leanSessionList } from "../src/cli/lean-checks.ts";
import { JUMP_FIELDS, LEAN_COMMANDS, leanSayState, MESSAGE_FIELDS, leanStatusConfig, runLean, STATUS_CONFIG_DEFAULTS } from "../src/cli/lean-commands.ts";
import { meshCommands } from "../src/cli/mesh-commands.ts";
import { DaemonConfig, resolvePaths } from "../src/protocol/index.ts";
import { Message, MessageState, SayResponse, Session, SessionKind, SessionsResponse } from "../src/protocol/session.ts";

const NOW = 1_800_000_000_000;
const KEY = "k".repeat(32);
const VERSION = "0.1.82";

function session(i: number, o: Record<string, unknown> = {}): Record<string, unknown> {
  return { sid: `sid-${i}-abcdef`, claudeSessionIds: [`c${i}`], cwd: `/home/u/src/repo${i}`, kind: "interactive", state: "idle", quiet: false, startedAt: NOW - 7_200_000, lastEventAt: NOW - i * 95_000, turns: i, humanPrompts: i, seenByReconciler: true, pane: `%${i + 1}`, ...o };
}

const SESSIONS = {
  sessions: [
    session(0, { name: "alpha", state: "needs_you", needs: "question", lastMessage: "which way? ü", stateSince: NOW - 9_000 }),
    session(1, { name: "beta", repo: { id: "r1", name: "repo-one" }, state: "needs_you", needs: "permission", stateAt: NOW - 50_000, pid: 42 }),
    session(2, { name: "gamma", state: "working", tmuxSocket: "/tmp/tmux-1/default" }),
    session(3, { name: "bg", kind: "background", bgId: "bg3", state: "needs_you", needs: "dialog", launching: true, pane: undefined }),
    session(4, { name: "susp", suspended: true, state: "working" }),
    session(5, { name: "role", role: "aide", lastStopAt: NOW - 1000 }),
    session(6, { state: "ended" }),
  ],
  messages: [],
};

describe("RL-61 the lean checks agree with the schemas", () => {
  it("test_RL61_lean_command_list_of_main_is_the_lean_list", () => {
    const main = readFileSync(join(import.meta.dirname, "..", "src", "main.ts"), "utf8");
    const m = /const LEAN_COMMANDS = new Set\((\[[^\]]*\])\)/.exec(main);
    expect(m).not.toBeNull();
    expect(JSON.parse((m as RegExpExecArray)[1] as string)).toEqual([...LEAN_COMMANDS]);
  });

  it("test_RL61_lean_enum_values_are_the_schema_values", () => {
    expect([...LEAN_ENUMS.kind]).toEqual(SessionKind.options);
    expect([...LEAN_ENUMS.messageState]).toEqual(MessageState.options);
  });

  it("test_RL61_lean_jump_fields_required_as_in_the_schema", () => {
    for (const [field, [required]] of Object.entries(JUMP_FIELDS)) {
      const schema = (Session.shape as Record<string, { safeParse(v: unknown): { success: boolean } }>)[field];
      expect(schema, field).toBeDefined();
      expect(!schema?.safeParse(undefined).success, field).toBe(required);
    }
  });

  it("test_RL61_lean_jump_a_wrong_field_fails_both_checks", () => {
    const wrong: Record<string, unknown[]> = {
      sid: [1, null],
      claudeSessionIds: ["c1", [1], null],
      cwd: [2],
      kind: ["daemon", 1],
      state: ["bogus"],
      lastEventAt: ["1"],
      name: [1],
      repo: ["r", { id: "x" }],
      bgId: [1],
      pane: [1],
      tmuxSocket: [1],
      pid: [1.5, "1"],
      needs: ["other"],
      lastMessage: [1],
      launching: ["yes"],
      suspended: [1],
      role: ["boss"],
      stateSince: ["x"],
      stateAt: [true],
      lastStopAt: ["x"],
    };
    expect(Object.keys(wrong).sort()).toEqual(Object.keys(JUMP_FIELDS).sort());
    for (const [field, values] of Object.entries(wrong)) {
      for (const v of values) {
        const reply = { ...SESSIONS, sessions: [session(1, { [field]: v })] };
        expect(leanSessionList(reply, JUMP_FIELDS), `${field}=${JSON.stringify(v)}`).toBeUndefined();
        expect(SessionsResponse.safeParse(reply).success, `${field}=${JSON.stringify(v)}`).toBe(false);
      }
    }
    const lean = leanSessionList(SESSIONS, JUMP_FIELDS);
    expect(lean?.sessions.length).toBe(SESSIONS.sessions.length);
    expect(SessionsResponse.safeParse(SESSIONS).success).toBe(true);
  });

  it("test_RL61_lean_say_reads_only_a_valid_message_state", () => {
    const ok = { message: { id: 1, sid: "s", text: "t", state: "delivered", createdAt: NOW, method: "tmux", deliveredAt: NOW, error: "e", hubId: 3, hub: "h" }, sid: "s" };
    expect(leanSayState(ok)).toBe(SayResponse.parse(ok).message.state);
    expect(leanSayState({ ...ok, message: { ...ok.message, state: "pending" } })).toBe("pending");
    for (const k of Object.keys(MESSAGE_FIELDS)) {
      const schema = (Message.shape as Record<string, { safeParse(v: unknown): { success: boolean } }>)[k];
      expect(!schema?.safeParse(undefined).success, k).toBe(MESSAGE_FIELDS[k]?.[0]);
    }
    expect(Object.keys(MESSAGE_FIELDS).sort()).toEqual(Object.keys(Message.shape).sort());
    const wrong: Record<string, unknown[]> = { id: ["1", 1.5], sid: [1], text: [null], state: ["queued", 1], method: [1], createdAt: ["x"], deliveredAt: ["x"], error: [1], hubId: [1.5], hub: [1] };
    for (const [k, values] of Object.entries(wrong)) {
      for (const v of values) {
        const reply = { ...ok, message: { ...ok.message, [k]: v } };
        expect(leanSayState(reply), `${k}=${JSON.stringify(v)}`).toBeUndefined();
        expect(SayResponse.safeParse(reply).success, `${k}=${JSON.stringify(v)}`).toBe(false);
      }
    }
    for (const bad of [null, "x", {}, { message: null, sid: "s" }, { message: ok.message }, { message: ok.message, sid: 1 }]) {
      expect(leanSayState(bad), JSON.stringify(bad)).toBeUndefined();
      expect(SayResponse.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("test_RL61_lean_status_defaults_are_the_schema_defaults", () => {
    const full = DaemonConfig.parse({ port: 20_000, key: KEY });
    for (const [k, v] of Object.entries(STATUS_CONFIG_DEFAULTS)) expect(full[k as keyof typeof full], k).toBe(v);
    expect(leanStatusConfig({ port: 20_000, key: KEY })).toEqual(STATUS_CONFIG_DEFAULTS);
    const set = { remoteStop: true, teamOffers: true, updateCheck: false, tuiTmux: false, claudeRemoteControl: false };
    expect(leanStatusConfig({ port: 20_000, key: KEY, ...set })).toEqual(set);
    for (const k of Object.keys(STATUS_CONFIG_DEFAULTS)) {
      expect(leanStatusConfig({ port: 20_000, key: KEY, [k]: "yes" }), k).toBeUndefined();
      expect(DaemonConfig.safeParse({ port: 20_000, key: KEY, [k]: "yes" }).success, k).toBe(false);
    }
  });
});

// ---------- side by side: the lean path and the full command, against one fake daemon ----------

type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void;
let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

const json = (res: ServerResponse, status: number, body: unknown) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
};

async function daemon(handler: Handler): Promise<{ port: number; calls: string[] }> {
  const calls: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => (body += c));
    req.on("end", () => {
      calls.push(`${req.method} ${req.url}`);
      if (req.headers["x-mesh-key"] !== KEY) return json(res, 401, { error: "unauthorized" });
      handler(req, body, res);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  close = () =>
    new Promise<void>((done) => {
      server.closeAllConnections();
      server.close(() => done());
    });
  return { port: (server.address() as AddressInfo).port, calls };
}

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** A set-up machine (daemon.json with `config`, or none) and what a run printed. */
function world(config: Record<string, unknown> | string | undefined, env: Record<string, string | undefined> = {}) {
  const root = mkdtempSync(join(tmpdir(), "mesh-rl61-"));
  roots.push(root);
  const p = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "st") }, root);
  if (config !== undefined) {
    mkdirSync(p.configDir, { recursive: true });
    writeFileSync(p.daemonConfig, typeof config === "string" ? config : JSON.stringify(config));
  }
  const make = () => {
    const out: string[] = [];
    const err: string[] = [];
    const c: CliEnv = { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, paths: p, env: { HOME: root, ...env }, cwd: root, self: ["node", "mesh"], version: VERSION, daemonReadTimeoutMs: 2_000 };
    return { c, out, err };
  };
  return { p, make };
}

interface Run {
  code: number;
  out: string[];
  err: string[];
  /** The lean path handed back to the full command. */
  handedBack?: boolean;
}

/** As src/main.ts: an error of the command is `mesh: <message>`, exit 1. */
async function guarded(io: { err: string[] }, f: () => Promise<number | undefined>): Promise<number | undefined> {
  try {
    return await f();
  } catch (e) {
    io.err.push(`mesh: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

async function full(w: ReturnType<typeof world>, argv: string[]): Promise<Run> {
  const t = w.make();
  const code = (await guarded(t, () => dispatch(argv, meshCommands(t.c), VERSION, (s) => t.out.push(s)))) as number;
  return { code, out: t.out, err: t.err };
}

async function lean(w: ReturnType<typeof world>, argv: string[]): Promise<Run> {
  const t = w.make();
  const code = await guarded(t, () => runLean(argv[0] as string, argv.slice(1), t.c));
  if (code === undefined) return { ...(await full(w, argv)), handedBack: true };
  return { code, out: t.out, err: t.err };
}

/** Run `argv` both ways; they must print the same. Returns the lean run. */
async function same(w: ReturnType<typeof world>, argv: string[]): Promise<Run> {
  const a = await full(w, argv);
  const b = await lean(w, argv);
  expect({ code: b.code, out: b.out, err: b.err }, argv.join(" ")).toEqual(a);
  return b;
}

describe("RL-61 the lean commands print what the full commands print", () => {
  it("test_RL61_lean_say_side_by_side", async () => {
    let mode = "ok";
    const d = await daemon((req, body, res) => {
      if (req.url !== "/local/say") return json(res, 404, { error: "no route" });
      const b = JSON.parse(body) as { target: string; text: string };
      if (mode === "500") return json(res, 500, { error: "boom" });
      if (mode === "garbage") return json(res, 200, "not json");
      if (mode === "odd") return json(res, 200, { message: { id: "x", state: "delivered" }, sid: "s" });
      if (b.target === "nobody") return json(res, 404, { error: 'no live session matches "nobody"' });
      json(res, 200, { message: { id: 1, sid: "s", text: b.text, state: b.target === "later" ? "pending" : "delivered", createdAt: NOW }, sid: "s" });
    });
    const w = world({ port: d.port, key: KEY });
    expect((await same(w, ["say", "alpha", "hello", "there"])).out).toEqual(["Delivered."]);
    expect((await same(w, ["say", "later", "x"])).out).toEqual(["Queued; mesh delivers it as soon as the session can take it."]);
    expect((await same(w, ["say", "nobody", "x"])).err).toEqual(['mesh: no live session matches "nobody"']);
    expect(d.calls.filter((c) => c === "POST /local/say").length).toBe(6);
    // A reply the lean check refuses goes through SayResponse (the call is not made again) and fails as before.
    mode = "odd";
    const odd = await same(w, ["say", "alpha", "x"]);
    expect(odd.handedBack).toBeUndefined();
    expect(odd.code).toBe(1);
    mode = "garbage";
    expect((await same(w, ["say", "alpha", "x"])).code).toBe(1);
    mode = "500";
    expect((await same(w, ["say", "alpha", "x"])).err).toEqual(["mesh: boom"]);
    for (const argv of [["say"], ["say", "x"], ["say", "alpha", "--help"], ["say", "-h"]]) expect((await same(w, argv)).handedBack, argv.join(" ")).toBe(true);
  });

  it("test_RL61_lean_status_side_by_side", async () => {
    let reply: unknown = { hub: "ok", mode: "team", user: "ann", outbox: 0, hubUrl: "https://hub.invalid", host: "box" };
    const d = await daemon((req, _b, res) => (req.url === "/local/status" ? json(res, 200, reply) : json(res, 404, { error: "no route" })));
    const w = world({ port: d.port, key: KEY });
    expect((await same(w, ["status"])).out).toEqual(["daemon on box: team hub https://hub.invalid as ann", "remote stops: off · team offers: off"]);
    reply = { hub: "offline", mode: "solo", outbox: 3, queued: 2, offlineSince: NOW, hubUrl: "http://127.0.0.1:7700", host: "box", fleetPaused: { since: NOW, by: "bob", via: "web", reason: "maint" }, update: { target: "9.9.9", latest: "9.9.9" }, updateOff: "env" };
    const odd = await same(w, ["status"]);
    expect(odd.out.length).toBe(6);
    reply = { hub: "auth-failed", host: "box", outbox: 0, update: { held: "9.9.9", latest: "9.9.9", hubVersion: "0.1.70" } };
    await same(w, ["status"]);
    reply = "not json";
    await same(w, ["status"]);
    const set = world({ port: d.port, key: KEY, remoteStop: true, teamOffers: true, updateCheck: false, tuiTmux: false, claudeRemoteControl: false });
    expect((await same(set, ["status"])).out).toContain("update checks: off (mesh setup --update-check on)");
    const env = world({ port: d.port, key: KEY }, { MESH_TMUX: "off", MESH_REMOTE_CONTROL: "off" });
    expect((await same(env, ["status"])).out).toContain("remote control: off (MESH_REMOTE_CONTROL=off in this environment)");
    // A setting that is not a boolean: the full command (its loadConfig error).
    const bad = await same(world({ port: d.port, key: KEY, tuiTmux: "no" }), ["status"]);
    expect(bad.handedBack).toBe(true);
    expect(bad.err[0]).toContain("tuiTmux");
    expect((await same(w, ["status", "--help"])).handedBack).toBe(true);
  });

  it("test_RL61_lean_reads_side_by_side", async () => {
    let mode = "ok";
    const d = await daemon((req, _b, res) => {
      if (mode === "500") return json(res, 500, { error: "boom" });
      if (mode === "404") return json(res, 404, {});
      if (mode === "forbidden") return json(res, 403, { error: "no", code: "team-forbidden" });
      if (mode === "garbage") return json(res, 200, "not json");
      const u = new URL(req.url as string, "http://x");
      json(res, 200, { view: u.pathname, at: NOW, offline: mode === "offline", text: `text of ${u.pathname}${u.search}`, authored: [] });
    });
    const w = world({ port: d.port, key: KEY });
    for (const view of ["attention", "questions", "stuck", "runs", "health", "debriefs", "changes", "audit"]) {
      expect((await same(w, [view])).out, view).toEqual([`text of /local/read/${view}`]);
      mode = "offline";
      const off = await same(w, [view]);
      expect(off.code, view).toBe(view === "runs" ? 0 : 1);
      mode = "ok";
    }
    for (const m of ["500", "404", "forbidden"]) {
      mode = m;
      const r = await same(w, ["attention"]);
      expect(r.handedBack, m).toBeUndefined();
      expect(r.code, m).toBe(1);
    }
    expect(await same(w, ["attention"])).toMatchObject({ code: 1, err: ["the team form is for admins"] });
    mode = "garbage";
    expect((await same(w, ["attention"])).handedBack).toBeUndefined();
    mode = "ok";
    for (const argv of [["attention", "--json"], ["attention", "--team"], ["audit", "p1"], ["runs", "--since", "4h"], ["stuck", "--bogus"], ["health", "--help"]]) expect((await same(w, argv)).handedBack, argv.join(" ")).toBe(true);
  });

  it("test_RL61_lean_jump_side_by_side", async () => {
    let reply: unknown = SESSIONS;
    let attention: unknown = { view: "attention", at: NOW, offline: false, text: "", json: { attention: [] }, authored: [] };
    const d = await daemon((req, _b, res) => {
      if (req.url === "/local/sessions") return json(res, 200, reply);
      if (req.url === "/local/read/attention?format=json") return json(res, 200, attention);
      json(res, 404, { error: "no route" });
    });
    const w = world({ port: d.port, key: KEY });
    // Not inside tmux: what to run instead; a suspended session; no match; the aide.
    expect((await same(w, ["jump", "alpha"])).err).toEqual(["not inside tmux; run: tmux attach \\; switch-client -t %1"]);
    expect((await same(w, ["jump", "susp"])).err[0]).toContain("suspended (Ctrl+Z)");
    expect((await same(w, ["jump", "nobody"])).err).toEqual(['no live session matches "nobody"']);
    await same(w, ["jump", "aide"]);
    await same(w, ["jump", "repo-one"]);
    await same(w, ["jump", "sid-2"]);
    // --next: the session that waited longest, then the next after --from, a background one, the FOR YOU tier.
    // The order: bg (waited longest), beta, alpha.
    expect((await same(w, ["jump", "--next"])).out).toEqual(["bg: accept Claude's folder trust prompt runs in the background; attach with: claude attach bg3"]);
    expect((await same(w, ["jump", "--next", "--from", "%2"])).err).toEqual(["not inside tmux; run: tmux attach \\; switch-client -t %1"]);
    expect((await same(w, ["jump", "--next", "--from", "%1"])).out[0]).toContain("claude attach bg3");
    attention = { ...(attention as object), json: { attention: [{ kind: "approval", text: "gate R1 \x1b[31mwaits\x1b[0m", goal: "G12", step: "G12.gate", at: 10 }] } };
    expect((await same(w, ["jump", "--next", "--from", "%1"])).out[0]).toBe("G12.gate: gate R1 waits · open mesh to decide it (it has no pane) · 3 more wait");
    attention = { offline: true, text: "offline" };
    await same(w, ["jump", "--next", "--from", "%1"]);
    // A reply the lean check refuses: the schema's error, as before.
    reply = { ...SESSIONS, sessions: [session(1, { kind: "daemon" })] };
    expect((await same(w, ["jump", "alpha"])).err[0]).toContain("invalid_value");
    expect((await same(w, ["jump", "--next"])).err[0]).toMatch(/^could not read the sessions: \[/);
    reply = { sessions: [], messages: [] };
    expect((await same(w, ["jump", "--next"])).out).toEqual(["nothing waits on you"]);
    for (const argv of [["jump"], ["jump", "--help"], ["jump", "--next", "-h"]]) expect((await same(w, argv)).handedBack, argv.join(" ")).toBe(true);
  });

  it("test_RL61_lean_no_daemon_not_set_up_and_odd_config_as_before", async () => {
    const d = await daemon((_req, _b, res) => json(res, 500, { error: "x" }));
    await close?.();
    close = undefined;
    const gone = world({ port: d.port, key: KEY });
    for (const argv of [["say", "a", "b"], ["status"], ["attention"], ["jump", "a"], ["jump", "--next"]]) {
      const r = await same(gone, argv);
      expect(r.handedBack, argv.join(" ")).toBeUndefined();
      expect(r.code).toBe(1);
    }
    expect((await same(gone, ["attention"])).err).toEqual(["mesh is not running here: mesh up"]);
    expect((await same(gone, ["status"])).err).toEqual([`mesh: the mesh daemon is not running on 127.0.0.1:${d.port}. Start it with: mesh up`]);
    for (const config of [undefined, "{not json", { port: 80, key: KEY }, { port: d.port, key: "short" }]) {
      const w = world(config);
      for (const argv of [["say", "a", "b"], ["status"], ["attention"], ["jump", "a"], ["jump", "--next"]]) {
        const r = await same(w, argv);
        expect(r.handedBack, `${JSON.stringify(config)} ${argv.join(" ")}`).toBe(true);
      }
    }
  });

  it("test_RL61_lean_hands_back_without_a_call", async () => {
    const d = await daemon((_req, _b, res) => json(res, 500, { error: "x" }));
    const w = world({ port: d.port, key: KEY });
    const t = w.make();
    for (const argv of [["say"], ["say", "m1/alpha", "hi"], ["say", "a", "--help"], ["status", "-h"], ["attention", "--json"], ["audit", "p1"], ["jump"], ["jump", "--help"], ["ls"], ["next"]]) {
      expect(await runLean(argv[0] as string, argv.slice(1), t.c), argv.join(" ")).toBeUndefined();
    }
    expect(d.calls).toEqual([]);
  });
});
