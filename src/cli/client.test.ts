// RL-45 REQ-TU-1: the aide methods of DaemonClient against a stub HTTP server. Each test gives the
// stub one reply per path and checks the request (method, path, body, key) and the parsed reply.

import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { KEY_HEADER } from "../protocol/index.ts";
import { DaemonClient, DaemonHttpError } from "./client.ts";

interface Seen {
  method: string;
  url: string;
  key: string | undefined;
  body: unknown;
}

let server: Server | undefined;
afterEach(async () => {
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

/** A stub daemon: `routes` maps "METHOD /path" (no query) to [status, body]. */
async function stub(routes: Record<string, [number, unknown]>): Promise<{ client: DaemonClient; seen: Seen[] }> {
  const seen: Seen[] = [];
  server = createServer((req, res) => {
    void readBody(req).then((text) => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", key: req.headers[KEY_HEADER.toLowerCase()] as string | undefined, body: text ? JSON.parse(text) : undefined });
      const r = routes[`${req.method} ${(req.url ?? "").split("?")[0]}`] ?? [404, { error: "not found" }];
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
