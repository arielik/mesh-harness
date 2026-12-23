// RL-45 REQ-TU-1: the aide methods of DaemonClient against a stub HTTP server. Each test gives the
// stub one reply per path and checks the request (method, path, body, key) and the parsed reply.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEY_HEADER, resolvePaths } from "../protocol/index.ts";
import { aideCommand } from "./aide-commands.ts";
import { DaemonClient, DaemonHttpError, DaemonTimeout } from "./client.ts";
import type { CliEnv } from "./context.ts";

interface Seen {
  method: string;
  url: string;
  key: string | undefined;
  body: unknown;
}

let server: Server | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  const s = server;
  server = undefined;
  if (s) await new Promise<void>((done) => s.close(() => done()));
});

const readBody = (req: IncomingMessage) =>
  new Promise<string>((done) => {
    let text = "";
    req.on("data", (c: Buffer) => (text += c.toString("utf8")));
    req.on("end", () => done(text));
  });

/** A stub daemon: `routes` maps "METHOD /path" (no query) to [status, body], or to "hang" (no answer). */
async function stub(routes: Record<string, [number, unknown] | "hang">): Promise<{ client: DaemonClient; seen: Seen[] }> {
  const seen: Seen[] = [];
  server = createServer((req, res) => {
    void readBody(req).then((text) => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", key: req.headers[KEY_HEADER.toLowerCase()] as string | undefined, body: text ? JSON.parse(text) : undefined });
      const r = routes[`${req.method} ${(req.url ?? "").split("?")[0]}`] ?? [404, { error: "not found" }];
      if (r === "hang") return;
      res.writeHead(r[0], { "content-type": "application/json" });
      res.end(JSON.stringify(r[1]));
    });
  });
  await new Promise<void>((done) => server?.listen(0, "127.0.0.1", () => done()));
  const port = (server.address() as AddressInfo).port;
  return { client: new DaemonClient({ port, key: "k-test" }), seen };
}

const turn = { id: 3, at: 1_000, origin: "person", source: "tui", question: "what is on me", answer: "two reviews", state: "answered", views: ["read:attention"], startedAt: 1_000, endedAt: 2_000 };
const aide44 = { enabled: true, state: "terminal", sid: "s-1", pane: "%4", turnsToday: 2, wakes: { hour: 2, day: 12, usedHour: 0, usedDay: 0 }, packs: [], openProposals: 0 };

describe("RL-45 REQ-TU-1 DaemonClient aide methods", () => {
  it("aideAsk posts text, source and pid with the key, and parses the reply", async () => {
    const { client, seen } = await stub({ "POST /local/aide/ask": [202, { turn: 7, origin: "person", queued: true }] });
    expect(await client.aideAsk("hi", "tui")).toEqual({ turn: 7, origin: "person", queued: true });
    expect(await client.aideAsk("hi", "cli", 4242)).toEqual({ turn: 7, origin: "person", queued: true });
    expect(seen.map((s) => [s.method, s.url, s.key, s.body])).toEqual([
      ["POST", "/local/aide/ask", "k-test", { text: "hi", source: "tui" }],
      ["POST", "/local/aide/ask", "k-test", { text: "hi", source: "cli", pid: 4242 }],
    ]);
  });

  it("aideTurns sends since and limit only when given; aideTurn reads one", async () => {
    const { client, seen } = await stub({ "GET /local/aide/turns": [200, { turns: [turn] }], "GET /local/aide/turns/3": [200, { turn }] });
    expect((await client.aideTurns()).turns).toEqual([turn]);
    await client.aideTurns({ limit: 10 });
    await client.aideTurns({ since: 2, limit: 5 });
    expect((await client.aideTurn(3)).turn.id).toBe(3);
    expect(seen.map((s) => s.url)).toEqual(["/local/aide/turns", "/local/aide/turns?limit=10", "/local/aide/turns?since=2&limit=5", "/local/aide/turns/3"]);
  });

  it("start, stop and restart post and give the state", async () => {
    const { client, seen } = await stub({
      "POST /local/aide/start": [200, { state: "starting" }],
      "POST /local/aide/stop": [200, { state: "stopped" }],
      "POST /local/aide/restart": [200, { state: "idle" }],
    });
    expect(await client.aideStart()).toEqual({ state: "starting" });
    expect(await client.aideStop()).toEqual({ state: "stopped" });
    expect(await client.aideRestart()).toEqual({ state: "idle" });
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual(["POST /local/aide/start", "POST /local/aide/stop", "POST /local/aide/restart"]);
  });

  it("inSession reads the pid as a query", async () => {
    const { client, seen } = await stub({ "GET /local/in-session": [200, { inSession: true, sid: "s-9" }] });
    expect(await client.inSession(77)).toEqual({ inSession: true, sid: "s-9" });
    expect(seen[0]?.url).toBe("/local/in-session?pid=77");
  });

  it("aide parses an RL-44 reply and the RL-45 fields; unknown keys are left out", async () => {
    const full = { ...aide44, state: "working", mode: "supervised", queued: 1, turn: { id: 4, startedAt: 5 }, lastTurn: { id: 3, state: "answered", endedAt: 2_000 }, notices: ["n"], preflight: { tmux: true, claude: "2.1.320", claudeOk: true }, extra: "x" };
    const { client } = await stub({ "GET /local/aide": [200, full] });
    const v = await client.aide();
    expect(v.turn).toEqual({ id: 4, startedAt: 5 });
    expect(v.lastTurn?.state).toBe("answered");
    expect(v.preflight?.claudeOk).toBe(true);
    expect("extra" in v).toBe(false);
    server?.close();
    const { client: c44 } = await stub({ "GET /local/aide": [200, aide44] });
    expect((await c44.aide()).state).toBe("terminal");
  });

  it("aideNotes and instructionDecide", async () => {
    const notes = { instructions: [{ id: 2, op: "instruct", text: "answer in English", at: 1, from: "person", state: "pending" }], notes: [{ id: 1, text: "n", origin: "agent", after: [], at: 1 }] };
    const { client, seen } = await stub({
      "GET /local/aide/notes": [200, notes],
      "POST /local/aide/instruction-decide": [200, { instruction: { ...notes.instructions[0], state: "kept" }, result: "kept" }],
    });
    expect((await client.aideNotes()).instructions[0]?.text).toBe("answer in English");
    expect((await client.instructionDecide(2, "keep")).result).toBe("kept");
    expect(seen[1]?.body).toEqual({ id: 2, decision: "keep" });
  });

  it("a reply that does not parse is a DaemonHttpError 502", async () => {
    const { client } = await stub({ "POST /local/aide/ask": [202, { turn: "seven" }], "GET /local/aide": [200, { state: "sleeping" }] });
    const e1 = await client.aideAsk("hi", "tui").catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(DaemonHttpError);
    expect((e1 as DaemonHttpError).status).toBe(502);
    const e2 = await client.aide().catch((e: unknown) => e);
    expect((e2 as DaemonHttpError).status).toBe(502);
  });

  it("a refusal keeps its status and code", async () => {
    const { client } = await stub({ "POST /local/aide/ask": [409, { error: "the aide is off", code: "aide-off" }] });
    const e = (await client.aideAsk("hi", "tui").catch((x: unknown) => x)) as DaemonHttpError;
    expect(e.status).toBe(409);
    expect(e.body.code).toBe("aide-off");
    expect(e.message).toBe("the aide is off");
  });
});

/** A stored proposal (REQ-PR-1) as the routes give it. */
const proposal = { id: 3, sid: "aide-1", action: "label", args: { session: "s-1", labels: ["a"], mode: "add" }, why: "w", origin: "person", unprompted: false, after: [], askedFrom: "tui", state: "open", createdAt: 1_000, expiresAt: 1_801_000, line: "Add the labels a to web" };

describe("RL-46 REQ-TP-1 DaemonClient proposal methods", () => {
  it("proposals, proposalDecide and proposalHold send their requests and parse the replies", async () => {
    const { client, seen } = await stub({
      "GET /local/proposals": [200, { proposals: [proposal] }],
      "POST /local/proposal-decide": [200, { proposal: { ...proposal, state: "done", result: { ok: true, message: "labels of web: a" } } }],
      "POST /local/proposal-hold": [204, {}],
    });
    expect((await client.proposals("all")).proposals.map((p) => p.id)).toEqual([3]);
    expect((await client.proposalDecide(3, "confirm", "cli", { pid: 42 })).proposal.state).toBe("done");
    await client.proposalHold(3);
    await client.proposalHold(3, true);
    expect(seen.map((x) => [x.method, x.url, x.body])).toEqual([
      ["GET", "/local/proposals?state=all", undefined],
      ["POST", "/local/proposal-decide", { id: 3, decision: "confirm", surface: "cli", pid: 42 }],
      ["POST", "/local/proposal-hold", { id: 3 }],
      ["POST", "/local/proposal-hold", { id: 3, release: true }],
    ]);
  });

  it("proposalDecide waits 30 s, then throws DaemonTimeout", async () => {
    const { client } = await stub({ "POST /local/proposal-decide": "hang" });
    const real = AbortSignal.timeout.bind(AbortSignal);
    const waits: number[] = [];
    // The wait is recorded; the test does not wait 30 s.
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
      waits.push(ms);
      return real(50);
    });
    const e = await client.proposalDecide(3, "reject", "tui").catch((x: unknown) => x);
    expect(waits).toEqual([30_000]);
    expect(e).toBeInstanceOf(DaemonTimeout);
    expect((e as Error).message).toBe("the mesh daemon did not answer within 30 s");
  });

  it("a reply that does not parse is a DaemonHttpError 502", async () => {
    const { client } = await stub({
      "GET /local/proposals": [200, { proposals: [{ id: "three" }] }],
      "POST /local/proposal-decide": [200, { proposal: { ...proposal, state: "maybe" } }],
    });
    // RL-67 (Rollout): one row that this mesh cannot read is counted; it does not hide the list.
    expect(await client.proposals()).toEqual({ proposals: [], newer: 1 });
    for (const call of [() => client.proposalDecide(3, "confirm", "tui")]) {
      const e = await call().catch((x: unknown) => x);
      expect(e).toBeInstanceOf(DaemonHttpError);
      expect((e as DaemonHttpError).status).toBe(502);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// RL-47 REQ-DT-1 (docs/specs/RL-47.md): the client reads an origin and a source as text, and the
// `digest` field and `lastTurn.origin` of `GET /local/aide`. AC-4 (the notes read with a note of
// origin `digest` and an instruction `from: "digest"`) and review r6 N1 (an `AideAskReply` of origin
// `digest`: a person's ask delivered at the `Stop` of a digest turn).

describe("RL-47 REQ-DT-1 DaemonClient reads origin digest", () => {
  it("r6 N1: aideAsk on a person's ask queued behind a running digest turn returns origin digest with no error", async () => {
    const { client } = await stub({ "POST /local/aide/ask": [202, { turn: 9, origin: "digest", queued: true }] });
    expect(await client.aideAsk("and the reviews?", "tui")).toEqual({ turn: 9, origin: "digest", queued: true });
  });

  it("AC-4: aideNotes reads a note of origin digest and an instruction from digest", async () => {
    const notes = {
      instructions: [{ id: 3, op: "instruct", text: "on a digest, propose a nudge", at: 1, from: "digest", state: "pending" }],
      notes: [{ id: 2, text: "seen G4 stalled", origin: "digest", after: ["digest", "read:stuck"], at: 1 }],
    };
    const { client } = await stub({ "GET /local/aide/notes": [200, notes] });
    const n = await client.aideNotes();
    expect(n.instructions[0]?.from).toBe("digest");
    expect(n.notes[0]?.origin).toBe("digest");
  });

  it("a turn of origin and source digest, and a later origin, parse (A1)", async () => {
    const digestTurn = { ...turn, id: 4, origin: "digest", source: "digest", question: "- needs_you session=svc sub=question" };
    const later = { ...turn, id: 5, origin: "robot", source: "pulse" };
    const { client } = await stub({ "GET /local/aide/turns": [200, { turns: [digestTurn, later] }], "GET /local/aide/turns/4": [200, { turn: digestTurn }] });
    const r = await client.aideTurns();
    expect(r.turns.map((t) => [t.origin, t.source])).toEqual([
      ["digest", "digest"],
      ["robot", "pulse"],
    ]);
    expect((await client.aideTurn(4)).turn.origin).toBe("digest");
  });

  it("aide keeps the digest field and lastTurn.origin; wakes as before", async () => {
    const digest = { every: 15, reason: "waiting: the aide is busy", lastAt: 1_000, nextAt: 2_000, skip: 1, pending: true };
    const v44 = { ...aide44, state: "idle", mode: "supervised", queued: 0, wakes: { hour: 4, day: 24, usedHour: 2, usedDay: 2 }, lastTurn: { id: 3, state: "answered", endedAt: 2_000, origin: "digest" }, digest };
    const { client } = await stub({ "GET /local/aide": [200, v44] });
    const v = (await client.aide()) as unknown as Record<string, unknown> & { lastTurn?: { origin?: string }; wakes?: unknown };
    expect(v.digest).toEqual(digest);
    expect(v.lastTurn?.origin).toBe("digest");
    expect(v.wakes).toEqual({ hour: 4, day: 24, usedHour: 2, usedDay: 2 });
  });

  it("a reply without digest or lastTurn.origin (an RL-45 daemon) parses as before", async () => {
    const { client } = await stub({ "GET /local/aide": [200, { ...aide44, state: "idle", lastTurn: { id: 3, state: "answered" } }] });
    const v = (await client.aide()) as unknown as Record<string, unknown>;
    expect("digest" in v).toBe(false);
    expect(v.state).toBe("idle");
  });
});

// ---------------------------------------------------------------------------------------------
// RL-49 AC-9 (docs/specs/RL-49.md REQ-TS-5): a longer CLI wait for start, stop and restart.
// Written from docs/specs/RL-49.md only, blind to the implementation.

/** A daemon that answers each request after `delayMs` (`"hang"`: never). */
async function slowDaemon(delayMs: number | "hang", body: unknown = { state: "stopped" }): Promise<number> {
  server = createServer((req, res) => {
    void readBody(req).then(() => {
      if (delayMs === "hang") return;
      setTimeout(() => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      }, delayMs);
    });
  });
  await new Promise<void>((done) => server?.listen(0, "127.0.0.1", () => done()));
  return (server.address() as AddressInfo).port;
}

describe("RL-49 AC-9 the wait of start, stop and restart", () => {
  it("RL-49 AC-9 aideStop against a daemon that answers after 6 s gives the state, no DaemonTimeout", { timeout: 20_000 }, async () => {
    const port = await slowDaemon(6_000);
    const client = new DaemonClient({ port, key: "k-test" });
    expect(await client.aideStop()).toEqual({ state: "stopped" });
  });

  it("RL-49 AC-9 the request timeout is 150 000 ms for start, stop and restart, and 5 000 ms for aideStatus", async () => {
    const real = AbortSignal.timeout.bind(AbortSignal);
    const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => real(ms));
    const { client } = await stub({
      "POST /local/aide/start": [200, { state: "starting" }],
      "POST /local/aide/stop": [200, { state: "stopped" }],
      "POST /local/aide/restart": [200, { state: "idle" }],
      "GET /local/aide": [200, { ...aide44, state: "idle" }],
    });
    const waits: number[] = [];
    for (const call of [() => client.aideStart(), () => client.aideStop(), () => client.aideRestart(), () => client.aideStatus()]) {
      spy.mockClear();
      await call();
      expect(spy).toHaveBeenCalledTimes(1);
      waits.push(spy.mock.calls[0]?.[0] as number);
    }
    expect(waits).toEqual([150_000, 150_000, 150_000, 5_000]);
  });

  it("RL-49 AC-9 on a DaemonTimeout, mesh aide stop prints the REQ-TS-5 line and exits 1", async () => {
    const port = await slowDaemon("hang");
    // The client's wait ends early here; the message names the wait the client asked for.
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => real(100));
    const root = mkdtempSync(join(tmpdir(), "mesh-rl49-cli-"));
    try {
      writeFileSync(join(root, "daemon.json"), JSON.stringify({ port, key: "k".repeat(32) }));
      const out: string[] = [];
      const err: string[] = [];
      const env = { MESH_CONFIG_DIR: root, MESH_STATE_DIR: join(root, "state") };
      const c = {
        io: { out: (t: string) => out.push(t.replace(/\n$/, "")), err: (t: string) => err.push(t.replace(/\n$/, "")) },
        paths: resolvePaths(env, root),
        env,
        cwd: root,
        self: ["mesh"],
        version: "0.0.0",
      } as unknown as CliEnv;
      const code = await aideCommand(["stop"], c);
      expect(code).toBe(1);
      expect(err.join("\n")).toBe("the mesh daemon did not answer within 150 s; the stop may still complete; see: mesh aide status");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
