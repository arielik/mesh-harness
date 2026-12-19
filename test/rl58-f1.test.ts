// RL-58 review 1 fixes (F1): the daemon's aide invalidations and hub hints (M2), a failed attach (S3),
// the event stream after a failed snapshot (S5), one attention read (N4) and the act idempotency key (N7).

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DaemonClient } from "../src/cli/client.ts";
import { jump } from "../src/cli/tui/tui.ts";
import { act, ActReplies, type ActDeps } from "../src/daemon/act.ts";
import { hubHintInvalidations, isAideToolPath } from "../src/daemon/daemon.ts";
import { EventStream } from "../src/daemon/events.ts";
import type { Attention, Session, SessionsResponse } from "../src/protocol/index.ts";
import type { LocalEvent } from "../src/protocol/local-events.ts";
import { AideProposalStore } from "../src/store/aide-store.ts";
import { Ak } from "./helpers/aide-kit.ts";
import { attentionWorld } from "./helpers/attention-kit.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await sleep(10);
  }
}
const tmp = (p: string) => {
  const d = mkdtempSync(join(tmpdir(), p));
  cleanups.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
};

describe("RL-58 F1 M2: the daemon tells event clients when the aide changes", { timeout: 60_000 }, () => {
  it("test_RL58_F1_M2_hub_hints_carry_offers: hello and changed re-read offers and attention too", () => {
    for (const t of ["hello", "changed"] as const) expect([...hubHintInvalidations(t)].sort()).toEqual(["attention", "fleet", "goals", "offers", "pulses"]);
    expect([...hubHintInvalidations("wake")].sort()).toEqual(["attention", "offers"]);
  });

  it("test_RL58_F1_M2_aide_tool_routes: /local/mcp/<aide tool> counts as an aide change; worker tools do not", () => {
    expect(isAideToolPath("/local/mcp/aide_notes")).toBe(true);
    expect(isAideToolPath("/local/mcp/aide_propose")).toBe(true);
    expect(isAideToolPath("/local/mcp/mesh_done")).toBe(false);
    expect(isAideToolPath("/local/mcp/")).toBe(false);
    expect(isAideToolPath("/local/aide_notes")).toBe(false);
  });

  it("test_RL58_F1_M2_proposal_writes_are_heard: the proposal store calls onWrite on add and set", () => {
    const d = tmp("mesh-f1-prop-");
    const store = AideProposalStore.open(DatabaseSync as never, join(d, "p.db"));
    cleanups.push(() => store.close());
    let n = 0;
    store.onWrite = () => n++;
    const p = store.add({ launch: "l", sid: "s", turn: 1, idem: "i", action: "say", args: { to: "x", text: "hi" }, key: "k", target: "t", why: "w", origin: "person", unprompted: false, after: [], line: "say hi", state: "open", createdAt: 1, expiresAt: 2 } as never);
    expect(n).toBe(1);
    store.set(p.id, { state: "expired" });
    expect(n).toBe(2);
  });

  it("test_RL58_F1_M2_aide_turn_end_invalidates: a Stop of the aide session sends an aide invalidation", async () => {
    const k = await Ak.start();
    cleanups.push(() => k.stop());
    const pid = 4711;
    await k.aide(pid);
    await k.w.hook(k.p, "UserPromptSubmit", pid, { prompt: "what is up?" });
    await k.w.flush();
    const events: LocalEvent[] = [];
    const h = new DaemonClient({ port: k.p.daemon.port, key: k.p.config.key }).events((e) => events.push(e), { minBackoffMs: 20, maxBackoffMs: 100 });
    cleanups.push(() => h.close());
    await until(() => events.some((e) => e.type === "hello"));
    await sleep(100);
    events.length = 0;
    await k.w.hook(k.p, "Stop", pid, { stop_hook_active: false, last_assistant_message: "all fine" });
    await until(() => events.some((e) => e.type === "invalidate" && e.what.includes("aide")));
    // An ordinary session's Stop sends none.
    const other = 4712;
    await k.ordinary(other);
    await sleep(150);
    events.length = 0;
    await k.w.hook(k.p, "Stop", other, { stop_hook_active: false, last_assistant_message: "done" });
    await sleep(200);
    expect(events.filter((e) => e.type === "invalidate" && e.what.includes("aide"))).toEqual([]);
  });
});

describe("RL-58 F1 S3: a failed claude attach is a failure", () => {
  it("test_RL58_F1_S3_jump_reports_a_non_zero_attach", async () => {
    const d = tmp("mesh-f1-claude-");
    const fake = join(d, "claude");
    const old = process.env.PATH;
    cleanups.push(() => {
      process.env.PATH = old;
    });
    process.env.PATH = `${d}:${old ?? ""}`;
    const s = { sid: "bg", name: "bg", claudeSessionIds: [], cwd: "/w", kind: "background", bgId: "bg-9", state: "idle", quiet: false, startedAt: 0, lastEventAt: 0, turns: 0, humanPrompts: 0, seenByReconciler: true } as Session;
    writeFileSync(fake, "#!/bin/sh\nexit 3\n");
    chmodSync(fake, 0o755);
    const bad = await jump(s, {});
    expect(bad.ok).toBe(false);
    expect(bad.message).toBe("claude attach bg-9 failed (exit 3)");
    writeFileSync(fake, "#!/bin/sh\nexit 0\n");
    expect(await jump(s, {})).toEqual({ ok: true, message: "back from bg-9" });
  });
});

describe("RL-58 F1 S5: the event stream after a snapshot that failed", () => {
  function session(sid: string, turns: number): Session {
    return { sid, name: sid, claudeSessionIds: [], cwd: "/w", kind: "interactive", state: "idle", quiet: false, startedAt: 0, lastEventAt: 0, turns, humanPrompts: 0, seenByReconciler: true } as Session;
  }
  async function serve(stream: EventStream): Promise<number> {
    const srv: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
      try {
        stream.attach(req, res);
      } catch (e) {
        res.writeHead(500).end(String(e));
      }
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    cleanups.push(() => {
      stream.close();
      srv.closeAllConnections();
      return new Promise<void>((r) => srv.close(() => r()));
    });
    return (srv.address() as { port: number }).port;
  }
  function follow(port: number) {
    const events: LocalEvent[] = [];
    const states: string[] = [];
    const h = new DaemonClient({ port, key: "k".repeat(32) }).events((e) => events.push(e), { minBackoffMs: 20, maxBackoffMs: 50, onState: (s) => states.push(s) });
    cleanups.push(() => h.close());
    return { events, states };
  }

  it("test_RL58_F1_S5_failed_flush_is_retried: the change reaches the client once the snapshot works again", async () => {
    let turns = 1;
    let fail = 0;
    const stream = new EventStream(
      {
        snapshot: (): SessionsResponse => {
          if (fail > 0) {
            fail--;
            throw new Error("boom");
          }
          return { sessions: [session("a", turns)], messages: [] } as unknown as SessionsResponse;
        },
        status: () => ({}),
        log: () => undefined,
      },
      { coalesceMs: 5, heartbeatMs: 0, sweepMs: 0, retryMs: 40 },
    );
    const port = await serve(stream);
    const f = follow(port);
    await until(() => f.events.some((e) => e.type === "hello"));
    turns = 2;
    fail = 1;
    stream.poke();
    await until(() => f.events.some((e) => e.type === "session" && (e as { session?: Session }).session?.turns === 2), 2_000);
  });

  it("test_RL58_F1_S5_attach_after_a_failed_flush_ends_the_others: they reconnect with a hello", async () => {
    let turns = 1;
    let fail = 0;
    const stream = new EventStream(
      {
        snapshot: (): SessionsResponse => {
          if (fail > 0) {
            fail--;
            throw new Error("boom");
          }
          return { sessions: [session("a", turns)], messages: [] } as unknown as SessionsResponse;
        },
        status: () => ({}),
        log: () => undefined,
      },
      { coalesceMs: 60_000, heartbeatMs: 0, sweepMs: 0, retryMs: 60_000 },
    );
    const port = await serve(stream);
    const one = follow(port);
    await until(() => one.events.filter((e) => e.type === "hello").length === 1);
    // A change no flush sent yet, then a second client while the snapshot fails once.
    turns = 2;
    fail = 1;
    const two = follow(port);
    await until(() => two.events.some((e) => e.type === "hello"));
    // The first client was ended and came back with a hello that holds the change.
    await until(() => one.events.filter((e) => e.type === "hello").length === 2);
    const hello = one.events.filter((e) => e.type === "hello").at(-1) as unknown as { snapshot: SessionsResponse };
    expect(hello.snapshot.sessions[0]?.turns).toBe(2);
  });
});

describe("RL-58 F1 N4 and N7: /local/act", () => {
  const items: Attention[] = [{ kind: "approval", text: "Gate R1 for G2 waits", goal: "G2", step: "G2.gate", at: 2 }];
  function deps(o: { posts: { path: string; key: string }[]; reads: number[]; replies?: ActReplies }): ActDeps {
    return {
      attention: () => {
        o.reads.push(1);
        return Promise.resolve(items);
      },
      post: (path, _body, key) => {
        o.posts.push({ path, key });
        return Promise.resolve({ ok: true });
      },
      ...(o.replies ? { replies: o.replies, now: () => 1_000 } : {}),
    };
  }

  it("test_RL58_F1_N4_reread_false_reads_attention_once", async () => {
    const o = { posts: [] as { path: string; key: string }[], reads: [] as number[] };
    const r = await act({ action: "pass-gate", key: "approval:G2:G2.gate:-", surface: "tui", reread: false }, deps(o));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, item: null, attention: null });
    expect(o.reads).toHaveLength(1);
    const o2 = { posts: [] as { path: string; key: string }[], reads: [] as number[] };
    await act({ action: "pass-gate", key: "approval:G2:G2.gate:-", surface: "tui" }, deps(o2));
    expect(o2.reads).toHaveLength(2);
    const bad = await act({ action: "pass-gate", key: "approval:G2:G2.gate:-", surface: "tui", reread: "no" }, deps(o2));
    expect(bad.body).toMatchObject({ code: "act-args" });
  });

  it("test_RL58_F1_N4_one_listSteps_per_goal_of_ready_gates", { timeout: 60_000 }, async () => {
    const a = await attentionWorld();
    cleanups.push(() => a.k.stop());
    const two = await a.k.goal("ann", [{ id: "g1", kind: "gate", gate: "R1" }, { id: "g2", kind: "gate", gate: "R2" }, { id: "g3", kind: "gate", gate: "R3" }], "three gates");
    const one = await a.k.goal("ann", [{ id: "g1", kind: "gate", gate: "R1" }], "one gate");
    const store = a.k.store as unknown as { listSteps: (f?: { goal?: string }) => Promise<unknown[]> };
    const orig = store.listSteps.bind(store);
    const calls: (string | undefined)[] = [];
    store.listSteps = (f) => {
      calls.push(f?.goal);
      return orig(f);
    };
    cleanups.push(() => {
      store.listSteps = orig;
    });
    const r = await a.k.call("ann", "GET", "/v1/attention");
    expect(r.status).toBe(200);
    const gates = (r.json.attention as Attention[]).filter((x) => x.kind === "approval" && x.step?.startsWith(`${two}.`));
    expect(gates).toHaveLength(3);
    expect(calls.filter((g) => g === two).length).toBe(calls.filter((g) => g === one).length);
  });

  it("test_RL58_F1_N7_one_key_per_decision: the hub gets the caller's key; a retry gets the first answer", async () => {
    const replies = new ActReplies();
    const o = { posts: [] as { path: string; key: string }[], reads: [] as number[], replies };
    const body = { action: "pass-gate", key: "approval:G2:G2.gate:-", surface: "tui", idemKey: "k-12345678" };
    const [a, b] = await Promise.all([act(body, deps(o)), act(body, deps(o))]);
    const c = await act(body, deps(o));
    expect(o.posts).toEqual([{ path: "/v1/steps/G2.gate/approve", key: "act:pass-gate:k-12345678" }]);
    expect(b).toBe(a);
    expect(c).toBe(a);
    // Another decision (another key) runs.
    await act({ ...body, idemKey: "k-87654321" }, deps(o));
    expect(o.posts).toHaveLength(2);
    // A bad key is refused.
    expect((await act({ ...body, idemKey: "short" }, deps(o))).body).toMatchObject({ code: "act-args" });
    // A try that threw is forgotten: the retry runs again.
    let n = 0;
    const flaky: ActDeps = { ...deps(o), post: () => (++n === 1 ? Promise.reject(new Error("offline")) : Promise.resolve({})) };
    const k3 = { ...body, idemKey: "k-flaky-01" };
    await expect(act(k3, flaky)).rejects.toThrow();
    expect((await act(k3, flaky)).status).toBe(200);
    expect(n).toBe(2);
  });

  it("test_RL58_F1_N7_client_sends_a_key: DaemonClient.act makes one when the caller gives none, and keeps a given one", async () => {
    const bodies: Record<string, unknown>[] = [];
    const srv = createServer((req, res) => {
      let t = "";
      req.on("data", (c: Buffer) => (t += c.toString()));
      req.on("end", () => {
        bodies.push(JSON.parse(t) as Record<string, unknown>);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    cleanups.push(() => new Promise<void>((r) => srv.close(() => r())));
    const c = new DaemonClient({ port: (srv.address() as { port: number }).port, key: "k".repeat(32) });
    await c.act({ action: "pass-gate", key: "x" });
    await c.act({ action: "pass-gate", key: "x" });
    await c.act({ action: "pass-gate", key: "x", idemKey: "mine-0001" });
    expect(typeof bodies[0]?.idemKey).toBe("string");
    expect(bodies[0]?.idemKey).not.toBe(bodies[1]?.idemKey);
    expect(bodies[2]?.idemKey).toBe("mine-0001");
  });
});
