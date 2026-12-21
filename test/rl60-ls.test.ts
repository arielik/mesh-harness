// RL-60: the lean `mesh ls` (src/cli/ls-command.ts, src/cli/daemon-call.ts). It must print what the schema
// path printed, give the same errors, and its field checks must agree with the Session schema.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DaemonHttpError as ClientHttpError, DaemonTimeout as ClientTimeout, DaemonUnreachable as ClientUnreachable } from "../src/cli/client.ts";
import { NotSetUp } from "../src/cli/context.ts";
import { daemonCall, DaemonHttpError, DaemonTimeout, DaemonUnreachable, dechunk } from "../src/cli/daemon-call.ts";
import { LEAN_ENUMS, LEAN_FIELDS, leanDaemonAddress, leanSessions, line, lines, lsCommand } from "../src/cli/ls-command.ts";
import { ordered } from "../src/cli/tui/render.ts";
import { resolvePaths } from "../src/protocol/index.ts";
import { AgentKind, Needs, ParentVia, Session, SessionsResponse, SessionState } from "../src/protocol/session.ts";

const NOW = 1_800_000_000_000;
const KEY = "k".repeat(32);

function session(i: number, o: Record<string, unknown> = {}): Record<string, unknown> {
  return { sid: `sid-${i}-abcdef`, claudeSessionIds: [`c${i}`], cwd: `/home/u/src/repo${i}`, kind: "interactive", state: "idle", quiet: false, startedAt: NOW - 7_200_000, lastEventAt: NOW - i * 95_000, turns: i, humanPrompts: i, seenByReconciler: true, ...o };
}

/** Sessions in every group, with every field the list reads, and one unknown field. */
const REPLY = {
  sessions: [
    session(0, { name: "alpha", state: "needs_you", needs: "question", lastMessage: "which way? ünïcødé ✓", pane: "%3", step: "G1.api", extra: 1 }),
    session(1, { repo: { id: "r1", name: "repo-one" }, state: "working", lastTurnStartAt: NOW - 30_000, shells: 2, labels: ["perf"] }),
    session(2, { name: "gamma", state: "working", quiet: true, transcriptMtime: NOW - 400_000 }),
    session(3, { agent: "opencode", lastMessage: "done it", lastStopAt: NOW - 50_000, bgId: "bg12" }),
    session(4, { name: "aide" }),
    session(5, { name: "role", role: "aide" }),
    session(6, { name: "susp", suspended: true, state: "working", pane: "%9" }),
    session(7, { state: "ended", endedAt: NOW - 1000, endedReason: "exit" }),
    session(8, { state: "needs_you", needs: "dialog", launching: true }),
    session(9, { state: "stalled", step: "G2.x", agent: "claude", launching: false, suspended: false }),
  ],
  messages: [{ id: 1, sid: "sid-0-abcdef", text: "hi", state: "pending", createdAt: NOW - 5000 }],
  aide: ["sid-4-abcdef"],
};

/** What the list printed before RL-60: the schema-parsed reply, in order. */
const listOf = (data: { sessions: Session[]; aide?: string[] | undefined }) => ordered(data.sessions).map((s) => line(s, NOW, data.aide));

describe("RL-60 the lean session check agrees with the schema", () => {
  it("test_RL60_ls_enum_values_are_the_schema_values", () => {
    expect([...LEAN_ENUMS.state]).toEqual(SessionState.options);
    expect([...LEAN_ENUMS.needs]).toEqual(Needs.options);
    expect([...LEAN_ENUMS.agent]).toEqual(AgentKind.options);
    expect([...LEAN_ENUMS.parentVia]).toEqual(ParentVia.options);
    expect(Session.shape.role.safeParse("aide").success).toBe(true);
    expect(Session.shape.role.safeParse("other").success).toBe(false);
  });

  it("test_RL60_ls_required_fields_are_the_schema_required_fields", () => {
    for (const [field, [required]] of Object.entries(LEAN_FIELDS)) {
      const schema = (Session.shape as Record<string, { safeParse(v: unknown): { success: boolean } }>)[field];
      expect(schema, field).toBeDefined();
      expect(!schema?.safeParse(undefined).success, field).toBe(required);
    }
  });

  it("test_RL60_ls_a_valid_reply_lists_as_the_schema_path_did", () => {
    const lean = leanSessions(REPLY);
    expect(lean).toBeDefined();
    expect(listOf(lean as { sessions: Session[]; aide?: string[] })).toEqual(listOf(SessionsResponse.parse(REPLY)));
    expect(leanSessions({ sessions: [], messages: [] })).toEqual({ sessions: [] });
  });

  it("test_RL60_ls_a_wrong_field_the_list_reads_fails_both_checks", () => {
    const wrong: Record<string, unknown[]> = {
      sid: [1, null],
      cwd: [2],
      state: ["bogus", 1],
      quiet: ["no", 0],
      lastEventAt: ["1", null],
      name: [1, null],
      repo: ["r", { id: "x" }, { name: "x" }, null],
      step: [1],
      pane: [1],
      bgId: [1],
      needs: ["other"],
      lastMessage: [1],
      launching: ["yes"],
      suspended: [1],
      agent: ["codex"],
      role: ["boss"],
      lastStopAt: ["x"],
      transcriptMtime: [true],
      parent: [1],
      parentVia: ["mother"],
      endedAt: ["x"],
    };
    expect(Object.keys(wrong).sort()).toEqual(Object.keys(LEAN_FIELDS).sort());
    for (const [field, values] of Object.entries(wrong)) {
      for (const v of values) {
        const reply = { ...REPLY, sessions: [session(1, { [field]: v })] };
        expect(leanSessions(reply), `${field}=${JSON.stringify(v)}`).toBeUndefined();
        expect(SessionsResponse.safeParse(reply).success, `${field}=${JSON.stringify(v)}`).toBe(false);
      }
    }
    for (const field of Object.keys(LEAN_FIELDS).filter((f) => LEAN_FIELDS[f]?.[0])) {
      const s = session(1);
      delete s[field];
      expect(leanSessions({ ...REPLY, sessions: [s] }), field).toBeUndefined();
    }
    for (const bad of [null, [], "x", { sessions: [] }, { messages: [] }, { sessions: [null], messages: [] }, { ...REPLY, aide: [1] }, { ...REPLY, aide: "x" }]) {
      expect(leanSessions(bad), JSON.stringify(bad)).toBeUndefined();
      expect(SessionsResponse.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("RL-60 daemon.json for mesh ls", () => {
  const dir = mkdtempSync(join(tmpdir(), "mesh-rl60-"));
  afterEach(() => rmSync(join(dir, "daemon.json"), { force: true }));
  const at = (c: unknown) => {
    writeFileSync(join(dir, "daemon.json"), typeof c === "string" ? c : JSON.stringify(c));
    return leanDaemonAddress({ daemonConfig: join(dir, "daemon.json") });
  };

  it("test_RL60_ls_daemon_address_takes_a_valid_port_and_key_only", () => {
    expect(at({ port: 20_000, key: KEY, notify: true })).toEqual({ port: 20_000, key: KEY });
    expect(at({ port: 1023, key: KEY })).toBeUndefined();
    expect(at({ port: 65_536, key: KEY })).toBeUndefined();
    expect(at({ port: 20_000.5, key: KEY })).toBeUndefined();
    expect(at({ port: "20000", key: KEY })).toBeUndefined();
    expect(at({ port: 20_000, key: "short" })).toBeUndefined();
    expect(at("{not json")).toBeUndefined();
    expect(at("null")).toBeUndefined();
    expect(leanDaemonAddress({ daemonConfig: join(dir, "missing.json") })).toBeUndefined();
  });
});

type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void;
let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function daemon(handler: Handler): Promise<number> {
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => (body += c));
    req.on("end", () => handler(req, body, res));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  close = () =>
    new Promise<void>((done) => {
      server.closeAllConnections();
      server.close(() => done());
    });
  return (server.address() as AddressInfo).port;
}

const json = (res: ServerResponse, status: number, body: unknown, chunked = false) => {
  const text = JSON.stringify(body);
  if (!chunked) {
    res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
    res.end(text);
    return;
  }
  res.writeHead(status, { "content-type": "application/json" });
  // Split inside a multi-byte character too.
  const bytes = Buffer.from(text);
  const cut = bytes.indexOf(Buffer.from("ü")) + 1;
  res.write(bytes.subarray(0, cut));
  setTimeout(() => res.end(bytes.subarray(cut)), 10);
};

describe("RL-60 daemonCall (node:net) gives what DaemonClient gave", () => {
  it("test_RL60_ls_daemon_call_sends_the_key_and_reads_a_whole_or_chunked_body", async () => {
    const seen: { method: string | undefined; url: string | undefined; key: string; type: string | undefined; body: string }[] = [];
    const port = await daemon((req, body, res) => {
      seen.push({ method: req.method, url: req.url, key: req.headers["x-mesh-key"] as string, type: req.headers["content-type"], body });
      json(res, 200, { echo: body, text: "ünïcødé ✓" }, req.url === "/chunked");
    });
    expect(await daemonCall({ port, key: KEY }, "GET", "/local/sessions")).toEqual({ echo: "", text: "ünïcødé ✓" });
    expect(await daemonCall({ port, key: KEY }, "GET", "/chunked")).toEqual({ echo: "", text: "ünïcødé ✓" });
    expect(await daemonCall({ port, key: KEY }, "POST", "/local/say", { target: "a", text: "é" })).toEqual({ echo: '{"target":"a","text":"é"}', text: "ünïcødé ✓" });
    expect(seen.map((s) => [s.method, s.url, s.key, s.type])).toEqual([
      ["GET", "/local/sessions", KEY, "application/json"],
      ["GET", "/chunked", KEY, "application/json"],
      ["POST", "/local/say", KEY, "application/json"],
    ]);
  });

  it("test_RL60_ls_daemon_call_error_status_non_json_and_null_bodies", async () => {
    const port = await daemon((req, _b, res) => {
      if (req.url === "/err") return json(res, 409, { error: "busy", reason: "x" });
      if (req.url === "/nojson") {
        res.writeHead(500, { "content-type": "text/plain" });
        return res.end("oops");
      }
      if (req.url === "/empty") {
        res.writeHead(204);
        return res.end();
      }
      json(res, 200, null);
    });
    const err = await daemonCall({ port, key: KEY }, "POST", "/err").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DaemonHttpError);
    expect(err).toBeInstanceOf(ClientHttpError);
    expect(err).toMatchObject({ message: "busy", status: 409, body: { error: "busy", reason: "x" } });
    await expect(daemonCall({ port, key: KEY }, "GET", "/nojson")).rejects.toMatchObject({ message: "daemon returned 500", status: 500, body: {} });
    expect(await daemonCall({ port, key: KEY }, "POST", "/empty")).toEqual({});
    expect(await daemonCall({ port, key: KEY }, "GET", "/null")).toBeNull();
  });

  it("test_RL60_ls_daemon_call_no_daemon_and_timeout_texts", async () => {
    const port = await daemon(() => {
      // never answers
    });
    const late = await daemonCall({ port, key: KEY }, "GET", "/local/sessions", undefined, 150).catch((e: unknown) => e);
    expect(late).toBeInstanceOf(DaemonTimeout);
    expect(late).toBeInstanceOf(ClientTimeout);
    expect((late as Error).message).toBe("the mesh daemon did not answer within 150 ms");
    await close?.();
    close = undefined;
    const gone = await daemonCall({ port, key: KEY }, "GET", "/local/sessions").catch((e: unknown) => e);
    expect(gone).toBeInstanceOf(DaemonUnreachable);
    expect(gone).toBeInstanceOf(ClientUnreachable);
    expect((gone as Error).message).toBe(`the mesh daemon is not running on 127.0.0.1:${port}. Start it with: mesh up`);
  });

  it("test_RL60_ls_dechunk", () => {
    expect(dechunk(Buffer.from("3\r\nabc\r\n2;x=y\r\nde\r\n0\r\n\r\n"))?.toString()).toBe("abcde");
    expect(dechunk(Buffer.from("3\r\nabc\r\n"))).toBeUndefined();
    expect(dechunk(Buffer.from("3\r\nab"))).toBeUndefined();
    expect(dechunk(Buffer.from("zz\r\nab\r\n0\r\n\r\n"))).toBeUndefined();
  });
});

describe("RL-60 mesh ls end to end (lsCommand against a fake daemon)", () => {
  function setUp(port: number | undefined) {
    const root = mkdtempSync(join(tmpdir(), "mesh-rl60-ls-"));
    const p = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "st") }, root);
    if (port !== undefined) {
      mkdirSync(p.configDir, { recursive: true });
      writeFileSync(p.daemonConfig, JSON.stringify({ port, key: KEY }));
    }
    const out: string[] = [];
    const err: string[] = [];
    const cmd = lsCommand({ io: { out: (t) => out.push(t), err: (t) => err.push(t) }, paths: p, env: { HOME: "/home/u" }, cwd: root, self: ["node", "mesh"], version: "0.0.0" });
    return { cmd, out, err, p, done: () => rmSync(root, { recursive: true, force: true }) };
  }

  it("test_RL60_ls_plain_json_and_columns_print_as_before", async () => {
    let reply: unknown = REPLY;
    const port = await daemon((req, _b, res) => (req.headers["x-mesh-key"] === KEY && req.url === "/local/sessions" ? json(res, 200, reply) : json(res, 401, { error: "unauthorized" })));
    const t = setUp(port);
    try {
      expect(await t.cmd.run([])).toBe(0);
      expect(t.out.length).toBe(REPLY.sessions.length);
      // The aide group first (role "aide"); `[aide]` marks the sids of `aide`.
      expect(t.out[0]).toMatch(/^role\s/);
      expect(t.out.some((l) => l.startsWith("aide [aide]"))).toBe(true);
      expect(t.out.some((l) => l.includes("asks: which way? ünïcødé ✓"))).toBe(true);
      t.out.length = 0;
      expect(await t.cmd.run(["--json"])).toBe(0);
      expect(t.out).toEqual([JSON.stringify(SessionsResponse.parse(REPLY), null, 2)]);
      expect(t.out[0]).not.toContain('"extra"');
      t.out.length = 0;
      expect(await t.cmd.run(["-o", "name,repo"])).toBe(0);
      expect(t.out[0]).toMatch(/^NAME\s+REPO/);
      reply = { sessions: [], messages: [] };
      t.out.length = 0;
      expect(await t.cmd.run([])).toBe(0);
      expect(t.out).toEqual(["No sessions."]);
      // A reply the list's check refuses goes through the schema and fails as before.
      reply = { ...REPLY, sessions: [session(1, { state: "bogus" })] };
      const e = await t.cmd.run([]).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(Error);
      expect((e as Error).name).toBe("ZodError");
    } finally {
      t.done();
    }
  });

  it("test_RL60_ls_not_set_up_wrong_key_and_odd_config_fail_as_before", async () => {
    const none = setUp(undefined);
    try {
      await expect(none.cmd.run([])).rejects.toBeInstanceOf(NotSetUp);
    } finally {
      none.done();
    }
    const port = await daemon((_req, _b, res) => json(res, 401, { error: "unauthorized" }));
    const t = setUp(port);
    try {
      await expect(t.cmd.run([])).rejects.toMatchObject({ message: "unauthorized", status: 401 });
      // A port DaemonConfig refuses: loadConfig's own error, as before.
      writeFileSync(t.p.daemonConfig, JSON.stringify({ port: 80, key: KEY }));
      const e = await t.cmd.run([]).catch((x: unknown) => x);
      expect((e as Error).name).toBe("ZodError");
      expect((e as Error).message).toContain('"port"');
    } finally {
      t.done();
    }
  });
});

describe("RL-62 mesh ls tree (REQ-62-29)", () => {
  it("test_RL62_ls_text_indents_children_under_their_parent", () => {
    const sessions = [
      session(1, { name: "orch", state: "working", lastEventAt: NOW - 1000 }),
      session(2, { name: "review-95", state: "working", parent: "sid-1-abcdef", parentVia: "ppid", lastEventAt: NOW - 2000 }),
      session(3, { name: "ingest-30", state: "ended", endedAt: NOW - 3_600_000, parent: "sid-1-abcdef", parentVia: "transcript", lastEventAt: NOW - 3_600_000 }),
      session(4, { name: "asks", state: "needs_you", needs: "question", parent: "sid-1-abcdef", parentVia: "environ" }),
      session(5, { name: "solo", state: "idle", lastEventAt: NOW - 5000 }),
      session(6, { name: "orphan", state: "working", parent: "sid-9-gone" }),
    ];
    const lean = leanSessions({ sessions, messages: [] });
    expect(lean).toBeDefined();
    const out = lines((lean as { sessions: Session[] }).sessions, NOW);
    expect(out.map((l) => l.slice(0, 24).trimEnd())).toEqual(["asks", "orch", "  └ review-95", "  └ ingest-30", "orphan", "solo"]);
    // A child outside its parent's tree names it; an ended child is listed however old (no fold in mesh ls).
    expect(out[0]).toContain("↳ of orch · asked a question");
    expect(out[3]).toContain("ended");
    // Without parents the list is the 0.1.82 list.
    const plain = REPLY.sessions.map((x) => ({ ...x })) as unknown as Session[];
    expect(lines(plain, NOW, REPLY.aide)).toEqual(ordered(plain).map((x) => line(x, NOW, REPLY.aide)));
  });

  it("test_RL62_ls_json_carries_parent_parentVia_subagents", async () => {
    const reply = {
      sessions: [session(1, { name: "orch", subagents: { running: 1, types: ["Explore"] } }), session(2, { parent: "sid-1-abcdef", parentVia: "environ-unverified" })],
      messages: [],
    };
    const parsed = SessionsResponse.parse(reply);
    expect(parsed.sessions[0]?.subagents).toEqual({ running: 1, types: ["Explore"] });
    expect(parsed.sessions[1]).toMatchObject({ parent: "sid-1-abcdef", parentVia: "environ-unverified" });
  });
});
