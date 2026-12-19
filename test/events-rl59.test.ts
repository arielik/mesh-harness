// RL-59 WP3: the local event stream `GET /local/events` and `DaemonClient.events`. A real daemon on
// a free port with an in-memory store; hooks go in through `handleHook`, the hub (when there is
// one) is a fake behind `deps.fetch` whose `/v1/stream` the test writes to.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DaemonClient, sseFrames, type EventsState } from "../src/cli/client.ts";
import { Daemon, defaultDeps } from "../src/daemon/index.ts";
import type { EventStreamOptions } from "../src/daemon/events.ts";
import type { DaemonConfig, HookKind } from "../src/protocol/index.ts";
import type { LocalEvent } from "../src/protocol/local-events.ts";
import { DaemonStore } from "../src/store/index.ts";

const KEY = "k".repeat(32);
const CWD = "/work/events";
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await sleep(10);
  }
}

interface Hub {
  write(text: string): void;
  connected: number;
}

async function daemonWith(o: { port?: number; events?: EventStreamOptions; hub?: Hub } = {}) {
  const store = await DaemonStore.open(":memory:");
  const config = { port: o.port ?? 0, key: KEY, notify: false, workspaceRoots: [], autopilot: "off", shareSessions: "steps", accept: ["self"], assignments: "deliver", remoteStop: false, teamOffers: false, updateCheck: false, tuiTmux: true, claudeRemoteControl: true } as DaemonConfig;
  let credentialsPath: string | undefined;
  let fakeFetch: typeof fetch | undefined;
  const hub = o.hub;
  if (hub) {
    const dir = mkdtempSync(join(tmpdir(), "mesh-events-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    credentialsPath = join(dir, "credentials.json");
    writeFileSync(credentialsPath, JSON.stringify({ hub: "http://hub.test", token: "t", user: { id: "ann", name: "ann", roles: ["member"] }, machine: "m-ann" }));
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      if (u.pathname === "/v1/inbox") return json({ messages: [] });
      if (u.pathname === "/v1/stream") {
        const enc = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
          start(ctrl) {
            hub.connected++;
            hub.write = (t) => ctrl.enqueue(enc.encode(t));
            init?.signal?.addEventListener("abort", () => {
              try {
                ctrl.error(new Error("aborted"));
              } catch {
                // closed already
              }
            });
          },
        });
        return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      return json({});
    }) as typeof fetch;
  }
  const daemon = new Daemon({
    config,
    store,
    version: "test",
    ...(credentialsPath ? { credentialsPath } : {}),
    deps: defaultDeps({
      harness: () => undefined,
      claudeVersion: async () => undefined,
      scanRuns: () => [],
      listAgents: async () => [],
      paste: async () => true,
      wakeBackground: async () => ({ ok: true }),
      notify: async () => undefined,
      repoForCwd: () => undefined,
      mtime: () => undefined,
      tail: () => undefined,
      log: () => undefined,
      hubTimeoutMs: 1_000,
      ...(fakeFetch ? { fetch: fakeFetch } : {}),
      events: { coalesceMs: 20, heartbeatMs: 15_000, sweepMs: 0, ...o.events },
    }),
    // The hub stream only runs with a reconcile timer; one that never fires within a test.
    intervals: { reconcileMs: hub ? 3_600_000 : 0, transcriptMs: 0, tickMs: 0, deliveryMs: 0 },
  });
  await daemon.start(config.port);
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await daemon.stop();
    store.close();
  };
  cleanups.push(stop);
  return { daemon, port: daemon.port, stop };
}

function hook(d: Daemon, kind: HookKind, pid: number, extra: Record<string, unknown> = {}) {
  return d.handleHook(kind, { session_id: `claude-${pid}`, cwd: CWD, hook_event_name: kind, transcript_path: `/t/${pid}.jsonl`, ...extra } as never, { claudePid: String(pid), tmuxPane: `%${pid}` });
}

/** Follow the stream with the client; events and states are recorded. */
function follow(port: number, o: Parameters<DaemonClient["events"]>[1] = {}) {
  const events: LocalEvent[] = [];
  const states: { state: EventsState; detail?: string | undefined }[] = [];
  const h = new DaemonClient({ port, key: KEY }).events((e) => events.push(e), { minBackoffMs: 20, maxBackoffMs: 100, ...o, onState: (state, detail) => states.push({ state, detail }) });
  cleanups.push(() => h.close());
  return { events, states, h, of: <T extends LocalEvent["type"]>(t: T) => events.filter((e): e is Extract<LocalEvent, { type: T }> => e.type === t) };
}

/** Read the raw stream for `ms`; frames as text. */
async function raw(port: number, ms: number): Promise<{ status: number; text: string; body: unknown }> {
  const ac = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}/local/events`, { headers: { "x-mesh-key": KEY }, signal: ac.signal });
  if (res.status !== 200) return { status: res.status, text: "", body: await res.json() };
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const dec = new TextDecoder();
  let text = "";
  const t = setTimeout(() => ac.abort(), ms);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
    }
  } catch {
    // aborted
  }
  clearTimeout(t);
  return { status: 200, text, body: undefined };
}

describe("RL-59 WP3: GET /local/events", () => {
  it("test_RL59_EV1_hello_then_upserts_in_rev_order", async () => {
    const { daemon, port } = await daemonWith();
    hook(daemon, "SessionStart", 101);
    const f = follow(port);
    await until(() => f.of("hello").length === 1);
    const hello = f.of("hello")[0]!;
    expect(hello.schema).toBe(1);
    expect(hello.snapshot.sessions.map((s) => s.claudeSessionIds.at(-1))).toEqual(["claude-101"]);
    expect(hello.status.bootId).toBe(hello.bootId);
    expect(f.states.at(-1)?.state).toBe("open");
    hook(daemon, "SessionStart", 102);
    await until(() => f.of("session").length >= 1);
    hook(daemon, "UserPromptSubmit", 102, { prompt: "go" });
    await until(() => f.of("session").filter((e) => "session" in e && e.session.state === "working").length >= 1);
    const sessions = f.of("session");
    const first = sessions[0]!;
    expect("session" in first && first.session.claudeSessionIds.at(-1)).toBe("claude-102");
    // every event after hello is the rev before plus one
    const revs = f.events.map((e) => e.rev);
    revs.slice(1).forEach((r, i) => expect(r).toBe(revs[i]! + 1));
    // the stream carries what /local/sessions lists
    const work = sessions.at(-1)!;
    const listed = (await new DaemonClient({ port, key: KEY }).sessions()).sessions.find((s) => s.claudeSessionIds.at(-1) === "claude-102");
    expect("session" in work && work.session).toEqual(listed);
  });

  it("test_RL59_EV2_a_burst_of_hooks_is_one_session_event", async () => {
    const { daemon, port } = await daemonWith({ events: { coalesceMs: 40 } });
    hook(daemon, "SessionStart", 201);
    const f = follow(port);
    await until(() => f.of("hello").length === 1);
    for (let i = 0; i < 20; i++) hook(daemon, i % 2 ? "UserPromptSubmit" : "PostToolUse", 201, i % 2 ? { prompt: `p${i}` } : { tool_name: "Bash" });
    hook(daemon, "Stop", 201);
    await sleep(200);
    const s = f.of("session");
    expect(s).toHaveLength(1);
    expect("session" in s[0]! && s[0].session.state).toBe("idle");
  });

  it("test_RL59_EV3_messages_and_removal", async () => {
    const { daemon, port } = await daemonWith();
    hook(daemon, "SessionStart", 301);
    const f = follow(port);
    await until(() => f.of("hello").length === 1);
    const sid = f.of("hello")[0]!.snapshot.sessions[0]!.sid;
    await new DaemonClient({ port, key: KEY }).say(sid, "hello there");
    await until(() => f.of("messages").length >= 1);
    const m = f.of("messages")[0]!;
    expect(m.messages[0]).toMatchObject({ sid, text: "hello there" });
    expect(m.gone).toEqual([]);
    hook(daemon, "SessionEnd", 301);
    await until(() => f.of("session").some((e) => "session" in e && e.session.state === "ended"));
  });

  it("test_RL59_EV4_client_cap_answers_429", async () => {
    const { port } = await daemonWith({ events: { maxClients: 2 } });
    const a = follow(port);
    const b = follow(port);
    await until(() => a.of("hello").length === 1 && b.of("hello").length === 1);
    const third = await raw(port, 200);
    expect(third.status).toBe(429);
    expect(third.body).toMatchObject({ code: "events-busy" });
    const c = follow(port, { busyRetryMs: 50 });
    await until(() => c.states.some((s) => s.state === "busy"));
    // a slot frees: the busy client gets in on its next try
    a.h.close();
    await until(() => c.of("hello").length === 1);
  });

  it("test_RL59_EV5_heartbeat_comment", async () => {
    const { port } = await daemonWith({ events: { heartbeatMs: 40 } });
    const r = await raw(port, 200);
    const { frames } = sseFrames(r.text);
    expect(frames[0]?.event).toBe("hello");
    expect(frames.filter((x) => x.comment).length).toBeGreaterThanOrEqual(2);
  });

  it("test_RL59_EV6_idle_daemon_sends_only_heartbeats", async () => {
    const { daemon, port } = await daemonWith({ events: { heartbeatMs: 50, sweepMs: 20 } });
    hook(daemon, "SessionStart", 601);
    const r = await raw(port, 400);
    const { frames } = sseFrames(r.text);
    expect(frames[0]?.event).toBe("hello");
    expect(frames.slice(1).every((x) => x.comment)).toBe(true);
    expect(frames.length).toBeGreaterThanOrEqual(4);
  });

  it("test_RL59_EV7_reconnect_after_daemon_restart_takes_a_new_hello", async () => {
    const first = await daemonWith();
    const port = first.port;
    hook(first.daemon, "SessionStart", 701);
    const f = follow(port);
    await until(() => f.of("hello").length === 1);
    await first.stop();
    await until(() => f.states.some((s) => s.state === "down"));
    const second = await daemonWith({ port });
    hook(second.daemon, "SessionStart", 702);
    await until(() => f.of("hello").length === 2);
    const [h1, h2] = f.of("hello");
    expect(h2!.bootId).not.toBe(h1!.bootId);
    expect(h2!.snapshot.sessions.map((s) => s.claudeSessionIds.at(-1))).toEqual(["claude-702"]);
    expect(f.h.state).toBe("open");
  });

  it("test_RL59_EV8_hub_changed_is_forwarded_as_invalidations", async () => {
    const hub: Hub = { write: () => undefined, connected: 0 };
    const { port } = await daemonWith({ hub });
    await until(() => hub.connected === 1);
    const f = follow(port);
    await until(() => f.of("hello").length === 1);
    hub.write('event: changed\ndata: {"type":"changed","seq":7}\n\n');
    hub.write('event: changed\ndata: {"type":"changed","seq":8}\n\n');
    await until(() => f.of("invalidate").length >= 1);
    await sleep(80);
    const inv = f.of("invalidate");
    expect(inv).toHaveLength(1);
    expect([...inv[0]!.what].sort()).toEqual(["attention", "fleet", "goals", "offers", "pulses"]);
    hub.write('event: wake\ndata: {"type":"wake","machine":"m-ann"}\n\n');
    await until(() => f.of("invalidate").some((e) => e.what.includes("offers")));
  });

  it("test_RL59_EV9_old_daemon_404_reports_unsupported", async () => {
    let hits = 0;
    const srv: Server = createServer((_req, res) => {
      hits++;
      res.writeHead(404, { "content-type": "application/json" });
      res.end('{"error":"not found"}');
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    cleanups.push(() => new Promise<void>((r) => srv.close(() => r())));
    const port = (srv.address() as { port: number }).port;
    const f = follow(port);
    await until(() => f.states.some((s) => s.state === "unsupported"));
    await sleep(100);
    expect(hits).toBe(1);
    expect(f.h.state).toBe("unsupported");
  });

  it("test_RL59_EV10_rev_gap_reconnects", async () => {
    let n = 0;
    const snap = { sessions: [], messages: [] };
    const srv: Server = createServer((_req, res) => {
      n++;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`event: hello\ndata: ${JSON.stringify({ rev: 5, schema: 1, bootId: "b", snapshot: snap, status: {} })}\n\n`);
      if (n === 1) res.write(`event: invalidate\ndata: ${JSON.stringify({ rev: 7, what: ["fleet"] })}\n\n`);
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    cleanups.push(() => {
      srv.closeAllConnections();
      return new Promise<void>((r) => srv.close(() => r()));
    });
    const port = (srv.address() as { port: number }).port;
    const f = follow(port);
    await until(() => f.of("hello").length === 2);
    expect(f.of("invalidate")).toHaveLength(0);
    expect(f.states.find((s) => s.state === "down")?.detail).toMatch(/rev gap/);
  });

  it("test_RL59_EV11_silence_reconnects", async () => {
    let n = 0;
    const srv: Server = createServer((_req, res) => {
      n++;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`event: hello\ndata: ${JSON.stringify({ rev: 1, schema: 1, bootId: "b", snapshot: { sessions: [], messages: [] }, status: {} })}\n\n`);
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    cleanups.push(() => {
      srv.closeAllConnections();
      return new Promise<void>((r) => srv.close(() => r()));
    });
    const port = (srv.address() as { port: number }).port;
    const f = follow(port, { silenceMs: 100 });
    await until(() => n >= 2);
    expect(f.states.find((s) => s.state === "down")?.detail).toMatch(/no event or heartbeat/);
  });

  it("test_RL59_EV12_sse_frames_split_across_chunks", () => {
    const a = sseFrames("event: session\ndata: {\"rev\"");
    expect(a.frames).toEqual([]);
    const b = sseFrames(a.rest + ":1}\r\n\r\n: ping\n\n");
    expect(b.frames).toEqual([
      { event: "session", data: '{"rev":1}', comment: false },
      { event: "message", data: "", comment: true },
    ]);
    expect(b.rest).toBe("");
  });
});
