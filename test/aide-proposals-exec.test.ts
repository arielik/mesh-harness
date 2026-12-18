// RL-46 the daemon side of a decision: the checks again at confirm (AC-4), the executors and the hub
// mark (AC-5), the decide route (the route part of AC-7), `kill` (AC-10), the schema versions after a
// confirm (AC-13), the executor allow-list and the idempotency key (AC-17), a hold delays a restart
// (AC-19), a confirmed `nudge` (AC-20). Written from docs/specs/RL-46.md only, blind to the
// implementation. The kit is test/helpers/proposal-kit.ts.
//
// Every test here fails at 0.1.65 because `aide_propose` is not a tool (404 `unknown tool`) or the
// proposal routes do not exist. The tests marked "needs RL-45" also use RL-45 code (aide-session).

import { spawn } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { nudgeText } from "../src/core/index.ts";
import { AIDE, hhmm, MIN, Pr, WHY } from "./helpers/proposal-kit.ts";
import { sleep, until } from "./helpers/relay-kit.ts";
import type { Json } from "./helpers/world.ts";

let x: Pr | undefined;
const kids: number[] = [];
afterEach(async () => {
  await x?.stop();
  x = undefined;
  for (const pid of kids.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* gone */
    }
  }
});

/** The writes of an operation (AC-17 group 2). */
const WRITE = /^POST (\/v1\/steps\/[^/]+\/(assign|withdraw|take|stop-run|claim)|\/v1\/goals\/[^/]+\/(assign|withdraw)|\/v1\/pulses\/[^/]+\/(pause|resume|fire)|\/v1\/messages)$/;
/** The reads of REQ-PR-3, the `next` read and the `label` read (AC-17 group 1). */
const READ = /^GET (\/v1\/steps\/[^/]+|\/v1\/goals\/[^/]+|\/v1\/fleet|\/v1\/me|\/v1\/pulses\/[^/]+|\/v1\/steps|\/v1\/topics)$/;
/** The hub link's own traffic (AC-17 group 3). */
const LINK = /^(POST \/v1\/sync|GET \/v1\/catalog-sources|POST \/v1\/catalog-sources\/push|GET \/v1\/inbox|POST \/v1\/inbox\/[^/]+\/ack)$/;

type Sent = Pr["p"]["sent"][number];
const writesOf = (sent: Sent[]) => sent.filter((q) => WRITE.test(`${q.method} ${q.path}`));

/** A confirm and the requests of ann's daemon from the decide to its reply. */
async function confirmed(px: Pr, id: number): Promise<{ p: Json; sent: Sent[]; status: number; json: Json }> {
  const from = px.p.sent.length;
  const r = await px.decide(id, "confirm");
  const sent = px.sentSince(from);
  return { p: r.json?.proposal, sent, status: r.status, json: r.json };
}

/** AC-17: every request of the window is in one of the three groups, with the rules of the header and the key. */
function allowed(px: Pr, sent: Sent[], idem: string, what: string): void {
  let writes = 0;
  for (const q of sent) {
    const k = `${q.method} ${q.path}`;
    if (WRITE.test(k)) {
      writes++;
      expect(q.proposedBy, `${what}: ${k} header`).toBe(`aide/${px.aideSid}`);
      expect(q.key, `${what}: ${k} key`).toBe(`aide-proposal-${idem}`);
    } else if (READ.test(k)) {
      expect(q.method, `${what}: ${k}`).toBe("GET");
      expect(q.proposedBy, `${what}: ${k} carries no header`).toBeNull();
    } else if (LINK.test(k)) {
      expect(q.proposedBy, `${what}: ${k} carries no header`).toBeNull();
    } else {
      throw new Error(`${what}: ${k} is in no group of AC-17`);
    }
  }
  expect(writes, `${what}: at most one write`).toBeLessThanOrEqual(1);
}

/** The `idem` of a proposal (the store row, REQ-PR-14). */
async function idemOf(px: Pr, id: number): Promise<string> {
  const row = (await px.rows()).find((r) => r.id === id);
  expect(row, `row p${id}`).toBeDefined();
  return row.idem as string;
}

/** The ticket of the supervised launch: the supervisor writes it into its mcp.json (RL-45 REQ-AS-2). */
function supTicket(px: Pr): string {
  const mcp = JSON.parse(readFileSync(join(px.k.paths.aideDir, "mcp.json"), "utf8")) as { mcpServers: { mesh: { env: { MESH_AIDE: string } } } };
  return mcp.mcpServers.mesh.env.MESH_AIDE;
}

/** Take ann's hub link offline with no fetch of the held request: a sync fails while the network is down. */
async function linkOffline(px: Pr): Promise<void> {
  px.p.offline = true;
  try {
    await px.p.daemon.link?.flush();
  } catch {
    /* the flush fails */
  }
  px.p.offline = false;
  expect(px.p.daemon.link?.offline, "the link is offline").toBe(true);
}

// ---------------------------------------------------------------------------------------------

describe("RL-46 AC-4 the checks run again at confirm", { timeout: 60_000 }, () => {
  it("test_AC4_stale_when_the_world_changed_and_no_write_follows", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    await x.session(3003, "work");
    const G = await x.goal([{ id: "a" }, { id: "b" }]);
    const p1 = await x.pulse();
    // The step is claimed by another session.
    const a = await x.proposeOk("assign", { target: `${G}.a`, to: "tab" });
    expect((await x.w.tool(x.p, 3003, "mesh_claim", { step: `${G}.a` })).isError).toBeFalsy();
    // The offer is withdrawn by hand.
    expect((await x.w.call(x.k.self, "POST", `/v1/steps/${G}.b/assign`, { to: "tab" })).status).toBe(200);
    const w = await x.proposeOk("withdraw", { target: `${G}.b` });
    expect((await x.w.call(x.k.self, "POST", `/v1/steps/${G}.b/withdraw`, {})).status).toBe(200);
    // The pulse is paused by hand.
    await x.newTurn();
    const pp = await x.proposeOk("pulse", { id: p1, op: "pause" });
    expect((await x.w.call(x.k.self, "POST", `/v1/pulses/${p1}/pause`, {})).status).toBe(200);
    // The session ends.
    const l = await x.proposeOk("label", { session: "web", labels: ["a"] });
    await x.w.hook(x.p, "SessionEnd", 3001, { reason: "exit" } as never);
    x.agents.delete(3001);
    await x.observe();
    for (const [id, reason] of [
      [a, "step-not-ready"],
      [w, "no-offer"],
      [pp, "pulse-paused"],
      [l, "session-unknown"],
    ] as [number, string][]) {
      const c = await confirmed(x, id);
      expect(c.status, JSON.stringify(c.json)).toBe(200);
      expect(c.p.state, `p${id}`).toBe("stale");
      expect(c.p.result?.ok).toBe(false);
      expect(c.p.result?.code, `p${id}`).toBe(reason);
      expect(writesOf(c.sent), `p${id}: no write after the decide`).toEqual([]);
    }
  });

  it("test_AC4_hub_offline_at_confirm_then_back", async () => {
    x = await Pr.start();
    const G = await x.goal([{ id: "a" }]);
    const id = await x.proposeOk("assign", { target: `${G}.a`, to: "tab" });
    await x.w.goOffline(x.p);
    const r = await x.decide(id, "confirm");
    expect([r.status, r.json.code], JSON.stringify(r.json)).toEqual([503, "hub-unreachable"]);
    const p = await x.get(id);
    expect(p.state).toBe("open");
    expect(p.decided).toBeUndefined();
    // The hub comes back; the link probes after its backoff.
    x.p.offline = false;
    x.w.clock += 60_000;
    await x.p.daemon.link?.flush();
    await x.syncTab();
    const c = await x.confirm(id);
    expect(c.state, JSON.stringify(c)).toBe("done");
  });

  it("test_AC4_a_check_read_that_answers_after_6s_gives_503_at_5s_and_the_link_stays_ok", { timeout: 30_000 }, async () => {
    // The link's own timeout (the World's is 500 ms) must be longer than the 6 s of the read.
    x = await Pr.start({ hubTimeoutMs: 10_000 });
    const G = await x.goal([{ id: "a" }]);
    const id = await x.proposeOk("assign", { target: `${G}.a`, to: "tab" });
    x.p.hold = { path: /^\/v1\/fleet$/, until: async () => void (await sleep(6_000)) };
    const t0 = Date.now();
    const r = await x.decide(id, "confirm");
    const took = Date.now() - t0;
    x.p.hold = undefined;
    expect([r.status, r.json.code], JSON.stringify(r.json)).toEqual([503, "hub-unreachable"]);
    expect(took).toBeGreaterThanOrEqual(4_500);
    expect(took).toBeLessThan(6_000);
    expect(x.p.daemon.link?.offline, "the link is not marked offline").toBe(false);
    expect((await x.get(id)).state).toBe("open");
  });

  it("test_AC4_next_with_no_ready_step_fails_and_sends_no_claim", async () => {
    x = await Pr.start();
    await x.session(3002, "api");
    const id = await x.proposeOk("next", { session: "api" });
    const c = await confirmed(x, id);
    expect(c.p.state).toBe("failed");
    expect(c.p.result).toEqual({ ok: false, code: "no-ready-step", message: "no ready step for svc" });
    expect(c.sent.filter((q) => q.method === "POST" && q.path.endsWith("/claim"))).toEqual([]);
  });

  it("test_AC4_next_for_a_session_with_no_repo_names_its_label", async () => {
    x = await Pr.start();
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const cwd = mkdtempSync(join(tmpdir(), "mesh-norepo-"));
    await x.w.hook(x.p, "SessionStart", 3030, { source: "startup", cwd });
    x.agents.set(3030, { kind: "interactive", pid: 3030, cwd, sessionId: "claude-3030", status: "idle", name: "loose" });
    await x.observe();
    const id = await x.proposeOk("next", { session: "loose" });
    const c = await confirmed(x, id);
    expect(c.p.result).toEqual({ ok: false, code: "no-ready-step", message: `no ready step for ${x.label(3030)}` });
    rmSync(cwd, { recursive: true, force: true });
  });

  it("test_AC4_offline_before_the_assign_write", async () => {
    x = await Pr.start();
    const G = await x.goal([{ id: "a" }]);
    const id = await x.proposeOk("assign", { target: `${G}.a`, to: "tab" });
    const px = x;
    // The last check read is held; while it is held the link goes offline; then the read answers.
    x.p.hold = {
      path: /^\/v1\/fleet$/,
      until: async () => {
        await linkOffline(px);
      },
    };
    const c = await confirmed(x, id);
    x.p.hold = undefined;
    expect([c.status, c.json.code], JSON.stringify(c.json)).toEqual([503, "hub-unreachable"]);
    expect((await x.get(id)).state).toBe("open");
    expect(c.sent.filter((q) => q.path.endsWith("/assign")), "no request of the write").toEqual([]);
  });

  it("test_AC4_offline_after_the_checks_and_before_the_write", async () => {
    x = await Pr.start();
    const G = await x.goal([{ id: "a" }]);
    const id = await x.proposeOk("assign", { target: `${G}.a`, to: "tab" });
    const px = x;
    // A hook between the checks and the executor: the checks pass, then the link goes offline.
    const proposals = x.p.daemon.proposals as unknown as { check: (...a: unknown[]) => Promise<unknown> };
    const check = proposals.check.bind(proposals);
    proposals.check = async (...a: unknown[]) => {
      const r = await check(...a);
      await linkOffline(px);
      return r;
    };
    const c = await confirmed(x, id);
    expect([c.status, c.json.code], JSON.stringify(c.json)).toEqual([503, "hub-unreachable"]);
    expect((await x.get(id)).state).toBe("open");
    expect(c.sent.filter((q) => q.path.endsWith("/assign")), "no request of the write").toEqual([]);
  });

  it("test_AC4_next_offline_between_the_read_and_the_claim", async () => {
    x = await Pr.start();
    await x.session(3002, "api");
    await x.goal([{ id: "a" }]);
    const id = await x.proposeOk("next", { session: "api" });
    const px = x;
    x.p.hold = {
      path: /^\/v1\/steps$/,
      until: async () => {
        await linkOffline(px);
      },
    };
    const c = await confirmed(x, id);
    x.p.hold = undefined;
    expect([c.status, c.json.code], JSON.stringify(c.json)).toEqual([503, "hub-unreachable"]);
    expect((await x.get(id)).state).toBe("open");
    expect(c.sent.filter((q) => q.method === "POST" && q.path.endsWith("/claim")), "no claim").toEqual([]);
  });

  it("test_AC4_next_read_500_is_failed_next_read", async () => {
    x = await Pr.start();
    await x.session(3002, "api");
    await x.goal([{ id: "a" }]);
    const id = await x.proposeOk("next", { session: "api" });
    x.p.failOnce(/^\/v1\/steps$/, 500);
    const c = await confirmed(x, id);
    expect(c.p.state).toBe("failed");
    expect(c.p.result.code).toBe("next-read");
    expect(c.p.result.message).toMatch(/^could not read the ready steps: .+; no claim was sent$/);
    expect(c.sent.filter((q) => q.method === "POST" && q.path.endsWith("/claim"))).toEqual([]);
  });

  it("test_AC4_run_in_another_checkout_at_confirm_is_stale_changed", async () => {
    x = await Pr.start();
    const id = await x.proposeOk("run", { repo: "svc" });
    expect((await x.get(id)).args.folder, "the folder is part of the arguments").toBe(x.p.repoDir);
    // A new clone of svc comes first under the workspace roots.
    x.checkoutOf = (repo) => (repo === "svc" ? `${x!.p.dir}/clone-2/svc` : undefined);
    const c = await x.confirm(id);
    expect([c.state, c.result?.code]).toEqual(["stale", "changed"]);
    expect(x.runs, "no launchRun").toEqual([]);
    // The same folder at confirm starts the run there.
    x.checkoutOf = undefined;
    await x.newTurn();
    const id2 = await x.proposeOk("run", { repo: "svc" });
    expect((await x.confirm(id2)).state).toBe("done");
    expect(x.runs).toEqual([expect.objectContaining({ repo: x.p.repoDir })]);
  });

  it("test_AC4_label_count_at_propose_and_at_confirm", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const set = (labels: string[]) => x!.k.local("POST", "/local/labels", { target: "web", labels, mode: "set" });
    expect((await set(["l1", "l2", "l3", "l4", "l5", "l6", "l7", "l8"])).status).toBe(200);
    const r = await x.propose("label", { session: "web", labels: ["x1", "x2", "x3"] });
    expect([r.isError, r.text]).toEqual([true, "proposal-precondition:too-many-labels: web would have 11 labels; at most 10"]);
    expect((await set(["l1", "l2", "l3", "l4", "l5"])).status).toBe(200);
    const id = await x.proposeOk("label", { session: "web", labels: ["x1", "x2", "x3"] });
    expect((await set(["l1", "l2", "l3", "l4", "l5", "l6", "l7", "l8"])).status).toBe(200);
    const c = await x.confirm(id);
    expect([c.state, c.result?.code]).toEqual(["stale", "too-many-labels"]);
  });
});

// ---------------------------------------------------------------------------------------------

describe("RL-46 AC-5 a confirmed proposal makes what the person's command makes, plus the mark", { timeout: 90_000 }, () => {
  /** Events since `seq`, without the fields that differ between two equal operations on two objects. */
  const shape = (es: Json[]) => es.map((e) => ({ type: e.type, keys: Object.keys(e.payload ?? {}).filter((k) => k !== "proposedBy").sort() }));

  it("test_AC5_assign_withdraw_stop_pulse_and_say_remote", async () => {
    x = await Pr.start();
    const mark = () => `aide/${x!.aideSid}`;
    const G = await x.goal([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }]);
    const both = async (viaAide: () => Promise<number>, viaCli: string[], types: string[]) => {
      let s = await x!.lastSeq();
      const id = await viaAide();
      const c = await x!.confirm(id);
      expect(c.state, JSON.stringify(c)).toBe("done");
      const aide = await x!.eventsSince(s, types);
      s = await x!.lastSeq();
      const r = await x!.k.r.cli(x!.p, viaCli);
      expect(r.code, r.err).toBe(0);
      const cli = await x!.eventsSince(s, types);
      expect(aide.length, `${viaCli.join(" ")}: events`).toBeGreaterThan(0);
      expect(shape(aide), viaCli.join(" ")).toEqual(shape(cli));
      for (const e of aide) expect(e.payload?.proposedBy, `${e.type}`).toBe(mark());
      for (const e of cli) expect(e.payload ?? {}).not.toHaveProperty("proposedBy");
      return { aide, cli };
    };
    await x.newTurn();
    await both(() => x!.proposeOk("assign", { target: `${G}.a`, to: "tab" }), ["assign", `${G}.b`, "--to", "tab"], ["step.offered"]);
    // The offer messages: the suffix on the aide's one only.
    const inbox = (await x.w.call(x.tab.token, "GET", "/v1/inbox")).json.messages as Json[];
    const offerA = inbox.find((m) => m.kind === "offer" && m.data?.step === `${G}.a`);
    const offerB = inbox.find((m) => m.kind === "offer" && m.data?.step === `${G}.b`);
    expect(offerA.text).toBe(`${offerB.text.replace(`${G}.b`, `${G}.a`).replace("Title b", "Title a")} (proposed by your aide)`);
    expect(offerA.data.proposedBy).toBe(mark());
    await x.newTurn();
    await both(() => x!.proposeOk("withdraw", { target: `${G}.a` }), ["withdraw", `${G}.b`], ["step.offer_withdrawn"]);
    // Goals.
    const G2 = await x.goal([{ id: "a" }]);
    const G3 = await x.goal([{ id: "a" }]);
    await x.newTurn();
    let s = await x.lastSeq();
    expect((await x.confirm(await x.proposeOk("assign", { target: G2, to: "tab" }))).state).toBe("done");
    const ga = await x.eventsSince(s, ["step.offered"]);
    s = await x.lastSeq();
    expect((await x.k.r.cli(x.p, ["assign", G3, "--to", "tab"])).code).toBe(0);
    expect(shape(ga)).toEqual(shape(await x.eventsSince(s, ["step.offered"])));
    for (const e of ga) expect(e.payload?.proposedBy).toBe(mark());
    await x.newTurn();
    s = await x.lastSeq();
    expect((await x.confirm(await x.proposeOk("withdraw", { target: G2 }))).state).toBe("done");
    const gw = await x.eventsSince(s, ["step.offer_withdrawn"]);
    s = await x.lastSeq();
    expect((await x.k.r.cli(x.p, ["withdraw", G3])).code).toBe(0);
    expect(shape(gw)).toEqual(shape(await x.eventsSince(s, ["step.offer_withdrawn"])));
    for (const e of gw) expect(e.payload?.proposedBy).toBe(mark());
    // Pulses: each op.
    const pa = await x.pulse();
    const pb = await x.pulse();
    for (const [op, type] of [
      ["pause", "pulse.paused"],
      ["resume", "pulse.resumed"],
      ["fire", "pulse.fired"],
    ] as const) {
      await x.newTurn();
      await both(() => x!.proposeOk("pulse", { id: pa, op }), ["pulse", op, pb], [type]);
    }
    // say to another machine: one message.sent with the mark; the text is the envelope.
    await x.newTurn();
    s = await x.lastSeq();
    const sid = await x.proposeOk("say", { to: "tab/tabweb", text: "hello\nthere" });
    const sc = await x.confirm(sid);
    expect(sc.state).toBe("done");
    const sent = await x.eventsSince(s, ["message.sent"]);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload?.proposedBy).toBe(mark());
    const msg = ((await x.w.call(x.tab.token, "GET", "/v1/inbox")).json.messages as Json[]).find((m) => m.toSid === "s-tab-1");
    expect(msg.text).toBe(`MESH: from your aide, confirmed by you at ${hhmm(sc.decided.at)}\n> hello\n> there`);
    expect(msg.data?.proposedBy).toBe(mark());
  });

  it("test_AC5_stop_run_and_the_run_stop_suffix", async () => {
    x = await Pr.start({ headless: true });
    x.k.r.commitAgents(x.p);
    const G = await x.goal([{ id: "h", mode: "headless", agent: "auditor" }]);
    const S = `${G}.h`;
    x.k.r.script(S, [{ waitFor: `end-${S}` }]);
    await x.k.r.autoOffer(x.p, S, x.k.self);
    await x.k.r.pull(x.p);
    await x.k.r.started(S);
    const s = await x.lastSeq();
    const id = await x.proposeOk("stop-run", { step: S, reason: "wrong base" });
    expect((await x.confirm(id)).state).toBe("done");
    const ev = await x.eventsSince(s, ["run.stop_requested", "step.parked"]);
    expect(ev.map((e) => e.type)).toEqual(["run.stop_requested", "step.parked"]);
    for (const e of ev) expect(e.payload?.proposedBy).toBe(`aide/${x.aideSid}`);
    const msgs = (await x.k.r.inboxOf(x.p)).filter((m) => m.kind === "run_stop");
    expect(msgs.at(-1)?.text.endsWith(" (proposed by your aide)")).toBe(true);
    x.k.r.go(`end-${S}`);
  });

  it("test_AC5_take_and_a_stick_only_goal_withdraw_leave_no_event", async () => {
    x = await Pr.start();
    const web = await x.session(3001, "web");
    await x.session(3010, "gone");
    const G = await x.goal([{ id: "a" }]);
    expect((await x.w.tool(x.p, 3010, "mesh_claim", { step: `${G}.a` })).isError).toBeFalsy();
    await x.w.hook(x.p, "SessionEnd", 3010, { reason: "exit" } as never);
    x.agents.delete(3010);
    await x.observe();
    let s = await x.lastSeq();
    const t = await x.proposeOk("take", { step: `${G}.a`, session: "web" });
    const tc = await x.confirm(t);
    expect(tc.state, JSON.stringify(tc)).toBe("done");
    expect(tc.result.message).toBe(`web holds ${G}.a now`);
    expect((await x.stepOf(`${G}.a`)).holderSid).toBe(web);
    expect(x.w.session(x.p, 3001).step).toBe(`${G}.a`);
    expect((await x.eventsSince(s)).filter((e) => e.type === "step.taken_over" || e.payload?.proposedBy !== undefined)).toEqual([]);
    // A goal withdraw that clears only a stick.
    const G2 = await x.goal([{ id: "a" }]);
    expect((await x.w.call(x.k.self, "POST", `/v1/goals/${G2}/assign`, { to: "tab", stick: true })).status).toBe(200);
    expect((await x.w.call(x.tab.token, "POST", `/v1/steps/${G2}.a/accept`, {})).status).toBe(200);
    await x.newTurn();
    s = await x.lastSeq();
    const w = await x.proposeOk("withdraw", { target: G2 });
    expect((await x.confirm(w)).state).toBe("done");
    const g = await x.goalOf(G2);
    expect(g.stick).toBeUndefined();
    expect((await x.eventsSince(s)).filter((e) => e.payload?.proposedBy !== undefined)).toEqual([]);
  });

  it("test_AC5_local_say_reaches_the_session_as_the_envelope", async () => {
    x = await Pr.start();
    const web = await x.session(3001, "web");
    const id = await x.proposeOk("say", { to: "web", text: "!rm -rf /\n/clear\n\ttab" });
    const c = await x.confirm(id);
    expect(c.state).toBe("done");
    expect(c.result.message).toBe("sent to web");
    const env = `MESH: from your aide, confirmed by you at ${hhmm(c.decided.at)}\n> !rm -rf /\n> /clear\n> \ttab`;
    await x.p.daemon.deliverPending();
    const got = [...x.p.store.pendingMessages(web).map((m: Json) => m.text), ...x.p.pastes.filter((q) => q.pane === "%3001").map((q) => q.text)];
    expect(got).toEqual([env]);
  });

  it("test_AC5_a_hub_without_the_feature", async () => {
    x = await Pr.start();
    x.p.dropHeaders = ["x-mesh-proposed-by"];
    const G = await x.goal([{ id: "a" }]);
    const pu = await x.pulse();
    const s = await x.lastSeq();
    const ids = [await x.proposeOk("assign", { target: `${G}.a`, to: "tab" }), await x.proposeOk("pulse", { id: pu, op: "fire" }), await x.proposeOk("say", { to: "tab/tabweb", text: "hi" })];
    for (const id of ids) expect((await x.confirm(id)).state, `p${id}`).toBe("done");
    for (const e of await x.eventsSince(s)) expect(e.payload ?? {}, e.type).not.toHaveProperty("proposedBy");
  });
});

// ---------------------------------------------------------------------------------------------

describe("RL-46 AC-7 the decide route", { timeout: 60_000 }, () => {
  it("test_AC7_bodies_unknown_and_the_default_surface", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    for (const body of [{ id, decision: "maybe" }, { id, decision: "confirm", surface: "cli" }, { id, decision: "reject", reason: "two\nlines" }, { id, decision: "reject", reason: "" }, { id, decision: "confirm", surface: "cli", pid: -1 }, { id, decision: "confirm", surface: "web" }]) {
      const r = await x.k.local("POST", "/local/proposal-decide", body);
      expect([r.status, r.json.code], JSON.stringify(body)).toEqual([400, "proposal-args"]);
    }
    const u = await x.decide(999, "confirm");
    expect([u.status, u.json.code]).toEqual([404, "proposal-unknown"]);
    expect((await x.get(id)).state).toBe("open");
    const r = await x.k.local("POST", "/local/proposal-decide", { id, decision: "reject", reason: "not now" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.proposal.state).toBe("rejected");
    expect(r.json.proposal.decided).toMatchObject({ surface: "tui", reason: "not now", at: x.w.clock });
    const again = await x.decide(id, "confirm");
    expect([again.status, again.json.code, again.json.error]).toEqual([409, "proposal-decided", `p${id} is rejected`]);
    expect(x.p.logs).toContain(`proposal p${id} label rejected (tui)`);
  });

  it("test_AC7_cli_surface_from_a_child_of_a_tracked_session_is_403 (needs RL-45: in-session)", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    // A tracked session whose process has a child: the child's pid asks.
    const sh = spawn("sh", ["-c", "sleep 300 & echo $!; wait"], { stdio: ["ignore", "pipe", "ignore"], detached: true });
    kids.push(sh.pid as number);
    const child = await new Promise<number>((resolve) => sh.stdout?.once("data", (d: Buffer) => resolve(Number(String(d).trim()))));
    kids.push(child);
    await x.session(sh.pid as number, "shell");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    for (const decision of ["confirm", "reject"] as const) {
      const r = await x.decide(id, decision, { surface: "cli", pid: child });
      expect([r.status, r.json.code, r.json.error], decision).toEqual([403, "proposal-in-session", "a proposal is decided by you in your own terminal or in mesh, not from inside a session that mesh tracks"]);
    }
    expect((await x.get(id)).state).toBe("open");
    // The test runner itself is outside every tracked session.
    const ok = await x.decide(id, "confirm", { surface: "cli", pid: process.pid });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.proposal.decided.surface).toBe("cli");
  });

  it("test_AC7_the_hold_route", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    expect((await x.hold(id)).status).toBe(204);
    expect((await x.hold(id, true)).status).toBe(204);
    const u = await x.hold(999);
    expect([u.status, u.json?.code]).toEqual([404, "proposal-unknown"]);
    expect((await x.decide(id, "reject")).status).toBe(200);
    const d = await x.hold(id);
    expect([d.status, d.json?.code]).toEqual([409, "proposal-decided"]);
    // A hold does not change expiresAt.
    const id2 = await x.proposeOk("label", { session: "web", labels: ["b"] });
    const e = (await x.get(id2)).expiresAt;
    x.w.clock += MIN;
    await x.hold(id2);
    expect((await x.get(id2)).expiresAt).toBe(e);
  });
});

// ---------------------------------------------------------------------------------------------

describe("RL-46 AC-10 kill", { timeout: 60_000 }, () => {
  async function suspended(px: Pr): Promise<void> {
    await px.session(3020, "sus");
    (px.p.daemon.deps as Json).stopped = (pids: readonly number[]) => new Map(pids.map((p) => [p, p === 3020]));
    (px.p.daemon.deps as Json).alive = () => false;
    await px.observe();
    expect(px.w.session(px.p, 3020).suspended).toBe(true);
  }

  it("test_AC10_done_with_the_signal", async () => {
    x = await Pr.start();
    await suspended(x);
    const id = await x.proposeOk("kill", { session: "sus" });
    const c = await x.confirm(id);
    expect(c.state, JSON.stringify(c)).toBe("done");
    expect(c.result.message).toMatch(/^killed sus \(SIG(TERM|KILL)\)$/);
    expect(x.p.signals.filter((s) => s.pid === 3020).map((s) => s.signal)[0]).toBe("SIGTERM");
  });

  it("test_AC10_runs_again_stale_or_failed_and_no_signal", async () => {
    x = await Pr.start();
    await suspended(x);
    // The record is no longer suspended: stale.
    const a = await x.proposeOk("kill", { session: "sus" });
    (x.p.daemon.deps as Json).stopped = (pids: readonly number[]) => new Map(pids.map((p) => [p, false]));
    await x.observe();
    expect([(await x.confirm(a)).state, (await x.get(a)).result?.code]).toEqual(["stale", "not-suspended"]);
    // Only /proc says it runs: failed with RL-39's message.
    (x.p.daemon.deps as Json).stopped = (pids: readonly number[]) => new Map(pids.map((p) => [p, p === 3020]));
    await x.observe();
    await x.newTurn();
    const b = await x.proposeOk("kill", { session: "sus" });
    (x.p.daemon.deps as Json).stopped = (pids: readonly number[]) => new Map(pids.map((p) => [p, false]));
    const cb = await x.confirm(b);
    expect([cb.state, cb.result?.message]).toEqual(["failed", "sus runs again (pid 3020); not killed"]);
    // /proc cannot be read.
    (x.p.daemon.deps as Json).stopped = (pids: readonly number[]) => new Map(pids.map((p) => [p, p === 3020]));
    await x.observe();
    await x.newTurn();
    const c = await x.proposeOk("kill", { session: "sus" });
    (x.p.daemon.deps as Json).stopped = () => new Map();
    const cc = await x.confirm(c);
    expect([cc.state, cc.result?.message]).toEqual(["failed", "cannot read the state of pid 3020; not killed"]);
    // claude agents does not list the pid.
    (x.p.daemon.deps as Json).stopped = (pids: readonly number[]) => new Map(pids.map((p) => [p, p === 3020]));
    await x.observe();
    await x.newTurn();
    const d = await x.proposeOk("kill", { session: "sus" });
    x.p.agents = [...x.agents.values()].filter((e) => e.pid !== 3020);
    const cd = await x.confirm(d);
    expect([cd.state, cd.result?.message]).toEqual(["failed", "pid 3020 is no longer sus's Claude; not killed"]);
    expect(x.p.signals.filter((s) => s.pid === 3020)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------

describe("RL-46 AC-13 the schema versions after a proposal and a confirm", { timeout: 60_000 }, () => {
  it("test_AC13_daemon_db_aide_db_and_aide_session_db (needs RL-45)", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const { DAEMON_MIGRATIONS } = await import("../src/store/daemon-store.ts");
    const store = (await import("../src/store/aide-store.ts")) as Json;
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    expect((await x.confirm(id)).state).toBe("done");
    const { DatabaseSync } = (await import("node:sqlite")) as unknown as { DatabaseSync: new (p: string, o?: { readOnly?: boolean }) => { prepare(sql: string): { get(): { version: number } }; close(): void } };
    const version = (file: string) => {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        return db.prepare("SELECT version FROM schema_version").get().version;
      } finally {
        db.close();
      }
    };
    expect(DAEMON_MIGRATIONS.length).toBe(4);
    expect(version(`${x.k.paths.aideDir}/aide.db`)).toBe(store.AIDE_MIGRATIONS.length);
    expect(version(`${x.k.paths.aideDir}/aide-session.db`)).toBe(store.AIDE_SESSION_MIGRATIONS.length);
    expect(version(x.dbFile())).toBe(store.AIDE_PROPOSAL_MIGRATIONS.length);
  });
});

// ---------------------------------------------------------------------------------------------

describe("RL-46 AC-17 the executor allow-list and the key", { timeout: 120_000 }, () => {
  it("test_AC17_each_action_and_form (run needs RL-45: tmuxVersion)", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    await x.session(3002, "api");
    await x.session(3003, "work");
    await x.session(3005, "taker");
    await x.session(3010, "gone");
    await x.session(3020, "sus");
    (x.p.daemon.deps as Json).stopped = (pids: readonly number[]) => new Map(pids.map((p) => [p, p === 3020]));
    (x.p.daemon.deps as Json).alive = () => false;
    await x.observe();
    const G = await x.goal([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }, { id: "n" }]);
    expect((await x.w.tool(x.p, 3003, "mesh_claim", { step: `${G}.a` })).isError).toBeFalsy();
    expect((await x.w.tool(x.p, 3010, "mesh_claim", { step: `${G}.e` })).isError).toBeFalsy();
    await x.w.hook(x.p, "SessionEnd", 3010, { reason: "exit" } as never);
    x.agents.delete(3010);
    await x.observe();
    expect((await x.w.call(x.k.self, "POST", `/v1/steps/${G}.c/assign`, { to: "tab" })).status).toBe(200);
    const G2 = await x.goal([{ id: "a" }]);
    const G3 = await x.goal([{ id: "a" }]);
    expect((await x.w.call(x.k.self, "POST", `/v1/goals/${G3}/assign`, { to: "tab" })).status).toBe(200);
    const p1 = await x.pulse();
    const p2 = await x.pulse();
    expect((await x.w.call(x.k.self, "POST", `/v1/pulses/${p2}/pause`, {})).status).toBe(200);
    const p3 = await x.pulse();
    // `next` comes last: it claims a ready step of svc.
    const rows: [string, string, Record<string, unknown>][] = [
      ["assign step", "assign", { target: `${G}.b`, to: "tab" }],
      ["assign goal", "assign", { target: G2, to: "tab", stick: true, note: "n" }],
      ["withdraw step", "withdraw", { target: `${G}.c` }],
      ["withdraw goal", "withdraw", { target: G3 }],
      ["take", "take", { step: `${G}.e`, session: "taker" }],
      ["say local", "say", { to: "web", text: "hi" }],
      ["say remote", "say", { to: "tab/tabweb", text: "hi" }],
      ["nudge", "nudge", { session: "work" }],
      ["label", "label", { session: "web", labels: ["a"] }],
      ["autopilot", "autopilot", { session: "web", level: "off" }],
      ["run", "run", { repo: "svc", prompt: "/review", label: "a" }],
      ["kill", "kill", { session: "sus" }],
      ["pulse pause", "pulse", { id: p1, op: "pause" }],
      ["pulse resume", "pulse", { id: p2, op: "resume" }],
      ["pulse fire", "pulse", { id: p3, op: "fire" }],
      ["next", "next", { session: "api" }],
    ];
    for (const [what, action, args] of rows) {
      await x.newTurn();
      const id = await x.proposeOk(action, args);
      const c = await confirmed(x, id);
      expect(c.status, `${what}: ${JSON.stringify(c.json)}`).toBe(200);
      expect(c.p.state, `${what}: ${JSON.stringify(c.p.result)}`).toBe("done");
      allowed(x, c.sent, await idemOf(x, id), what);
    }
    // The run: launchRun got the checkout folder, the prompt and the label.
    expect(x.runs).toEqual([expect.objectContaining({ prompt: "/review", label: "a" })]);
  });

  it("test_AC17_a_second_decide_is_409_and_the_hub_records_one_offer", async () => {
    x = await Pr.start();
    const G = await x.goal([{ id: "a" }]);
    const id = await x.proposeOk("assign", { target: `${G}.a`, to: "tab" });
    expect((await x.confirm(id)).state).toBe("done");
    const r = await x.decide(id, "confirm");
    expect([r.status, r.json.code]).toEqual([409, "proposal-decided"]);
    expect((await x.k.r.events("step.offered", `${G}.a`)).length).toBe(1);
  });

  it("test_AC17_a_write_whose_reply_is_lost_is_failed_unknown", async () => {
    x = await Pr.start();
    const G = await x.goal([{ id: "a" }]);
    const id = await x.proposeOk("assign", { target: `${G}.a`, to: "tab" });
    x.p.dropReplyOnce(/\/assign$/);
    const c = await x.confirm(id);
    expect(c.state).toBe("failed");
    expect(c.result).toEqual({ ok: false, code: "unknown", message: "the hub did not answer, so mesh does not know if it ran; check the result before you ask again" });
    expect((await x.k.r.events("step.offered", `${G}.a`)).length).toBe(1);
  });

  it("test_AC17_p1_twice_on_one_person_has_two_keys_and_both_apply", async () => {
    // The spec's case is two daemons of one person, each with its own aide-proposals.db. Here one
    // daemon loses its file between the two: the ids start at 1 again in the same way.
    x = await Pr.start();
    const G = await x.goal([{ id: "a" }]);
    const pu = await x.pulse();
    const a = await x.proposeOk("assign", { target: `${G}.a`, to: "tab" });
    expect(a).toBe(1);
    const ka = await idemOf(x, a);
    expect((await x.confirm(a)).state).toBe("done");
    const px = x;
    await x.w.restart(x.p, {}, {}, async () => {
      for (const f of ["", "-wal", "-shm"]) rmSync(`${px.dbFile()}${f}`, { force: true });
    });
    x.k.writeConfig();
    await x.newTurn();
    const b = await x.proposeOk("pulse", { id: pu, op: "fire" });
    expect(b).toBe(1);
    const kb = await idemOf(x, b);
    expect(kb).not.toBe(ka);
    const cb = await x.confirm(b);
    expect(cb.state, JSON.stringify(cb.result)).toBe("done");
    expect(cb.result.message).toMatch(new RegExp(`^fired pulse ${pu}: slot \\S+ → \\S+$`));
    expect((await x.k.r.events("step.offered", `${G}.a`)).length).toBe(1);
    expect((await x.k.r.allEvents()).filter((e) => e.type === "pulse.fired" && e.payload?.pulse === pu)).toHaveLength(1);
  });

  it("test_AC17_stop_run_in_the_allow_list", async () => {
    x = await Pr.start({ headless: true });
    x.k.r.commitAgents(x.p);
    const G = await x.goal([{ id: "h", mode: "headless", agent: "auditor" }]);
    const S = `${G}.h`;
    x.k.r.script(S, [{ waitFor: `end-${S}` }]);
    await x.k.r.autoOffer(x.p, S, x.k.self);
    await x.k.r.pull(x.p);
    await x.k.r.started(S);
    const id = await x.proposeOk("stop-run", { step: S, reason: "r" });
    const c = await confirmed(x, id);
    expect(c.p.state).toBe("done");
    allowed(x, c.sent, await idemOf(x, id), "stop-run");
    x.k.r.go(`end-${S}`);
  });
});

// ---------------------------------------------------------------------------------------------

describe("RL-46 AC-20 a confirmed nudge", { timeout: 60_000 }, () => {
  it("test_AC20_nudge_queues_nudgeText_and_the_count_does_not_change", async () => {
    x = await Pr.start();
    const work = await x.session(3003, "work");
    const G = await x.goal([{ id: "a" }]);
    expect((await x.w.tool(x.p, 3003, "mesh_claim", { step: `${G}.a` })).isError).toBeFalsy();
    const before = x.w.session(x.p, 3003).nudges ?? 0;
    const id = await x.proposeOk("nudge", { session: "work" });
    const c = await x.confirm(id);
    expect(c.state).toBe("done");
    expect(c.result.message).toBe("nudged work");
    await x.p.daemon.deliverPending();
    const got = [...x.p.store.pendingMessages(work).map((m: Json) => m.text), ...x.p.pastes.filter((q) => q.pane === "%3003").map((q) => q.text)];
    expect(got).toEqual([nudgeText(`${G}.a`)]);
    expect(x.w.session(x.p, 3003).nudges ?? 0).toBe(before);
    expect((await x.k.r.allEvents()).filter((e) => e.type === "session.nudged")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------

describe("RL-46 AC-19 a live hold delays a restart", { timeout: 60_000 }, () => {
  it("test_AC19_hold_then_release_then_the_restart_runs (needs RL-45: the supervised aide)", async () => {
    // Seam (RL-45 REQ-AS-2, REQ-AS-11): `openAideWindow` and `killAideWindow` are fakes, `claudeBin`
    // is the fake claude; the supervisor's restart check runs at its minute tick, a timer of
    // `deps.after` on the fake clock (RL-45 runs the check there, not at a reconcile).
    x = await Pr.start({ clock: true });
    await x.session(3001, "web");
    const { FAKE_CLAUDE } = await import("./helpers/world.ts");
    const windows: Json[] = [];
    Object.assign(x.p.daemon.deps as Json, {
      claudeBin: FAKE_CLAUDE,
      openAideWindow: async (o: Json) => {
        windows.push(o);
        return { pane: "%77", tmuxSocket: "/tmp/mesh-test.sock" };
      },
      killAideWindow: async () => true,
      aideEndGraceMs: 10,
    });
    // End the terminal aide; start a supervised one.
    await x.w.hook(x.p, "SessionEnd", AIDE, { session_id: x.t.sessionId, reason: "exit" } as never);
    x.agents.delete(AIDE);
    await x.observe();
    x.k.setAide({ enabled: true });
    const st = await x.k.local("POST", "/local/aide/start");
    expect(st.status, JSON.stringify(st.json)).toBe(200);
    expect(windows).toHaveLength(1);
    const argv = (windows[0].argv ?? []) as string[];
    const uuid = argv[argv.indexOf("--session-id") + 1] as string;
    const PID = 4700;
    await x.w.hook(x.p, "SessionStart", PID, { session_id: uuid, cwd: windows[0].cwd, source: "startup" }, { tmuxPane: "%77" });
    x.agents.set(PID, { kind: "interactive", pid: PID, cwd: windows[0].cwd, sessionId: uuid, status: "idle", name: "aide" });
    await x.observe();
    // A proposal in a turn of the supervised aide, then the turn ends.
    await x.w.hook(x.p, "UserPromptSubmit", PID, { session_id: uuid, prompt: "label web" });
    const ticket = (await x.k.local("GET", "/local/aide")).json;
    expect(ticket.state).toBeDefined();
    const sup = (await x.k.call("aide_propose", PID, { action: "label", args: { session: "web", labels: ["a"] }, why: WHY }, supTicket(x))).json;
    const id = Number(/^proposed p(\d+)/.exec(String(sup?.text))?.[1]);
    await x.w.hook(x.p, "Stop", PID, { session_id: uuid, stop_hook_active: false, last_assistant_message: "proposed" });
    expect(Number.isInteger(id), JSON.stringify(sup)).toBe(true);
    // The hold, then `mesh aide restart`: the restart waits.
    expect((await x.hold(id)).status).toBe(204);
    expect((await x.k.local("POST", "/local/aide/restart")).status).toBe(200);
    /** Move the clock by `ms` (renewing the hold first when `renew`), let the daemon see it; the reason of the state. */
    const due = async (ms: number, renew: boolean) => {
      await x!.clock!.advance(ms);
      if (renew) expect((await x!.hold(id)).status).toBe(204);
      await x!.observe();
      await sleep(50);
      return ((await x!.k.aideStatus()).reason as string | undefined) ?? "";
    };
    // The hold is renewed every 20 s: no restart, over more than a minute.
    for (let i = 0; i < 4; i++) expect(await due(20_000, true), "no restart while the hold is live").not.toMatch(/^restarting/);
    // 60 s with no renewal ends the hold: the restart runs at the next idle moment.
    expect(await until(async () => /^restarting: you asked/.test(await due(30_000, false)), 5_000)).toBe(true);
  });

  it("test_AC19_release_lets_the_restart_run (needs RL-45: the supervised aide)", async () => {
    x = await Pr.start({ clock: true });
    await x.session(3001, "web");
    const { FAKE_CLAUDE } = await import("./helpers/world.ts");
    const windows: Json[] = [];
    Object.assign(x.p.daemon.deps as Json, {
      claudeBin: FAKE_CLAUDE,
      openAideWindow: async (o: Json) => {
        windows.push(o);
        return { pane: "%77", tmuxSocket: "/tmp/mesh-test.sock" };
      },
      killAideWindow: async () => true,
      aideEndGraceMs: 10,
    });
    await x.w.hook(x.p, "SessionEnd", AIDE, { session_id: x.t.sessionId, reason: "exit" } as never);
    x.agents.delete(AIDE);
    await x.observe();
    x.k.setAide({ enabled: true });
    expect((await x.k.local("POST", "/local/aide/start")).status).toBe(200);
    const argv = (windows[0]?.argv ?? []) as string[];
    const uuid = argv[argv.indexOf("--session-id") + 1] as string;
    const PID = 4701;
    await x.w.hook(x.p, "SessionStart", PID, { session_id: uuid, cwd: windows[0]?.cwd, source: "startup" }, { tmuxPane: "%77" });
    x.agents.set(PID, { kind: "interactive", pid: PID, cwd: windows[0]?.cwd, sessionId: uuid, status: "idle", name: "aide" });
    await x.observe();
    await x.w.hook(x.p, "UserPromptSubmit", PID, { session_id: uuid, prompt: "label web" });
    const sup = (await x.k.call("aide_propose", PID, { action: "label", args: { session: "web", labels: ["a"] }, why: WHY }, supTicket(x))).json;
    const id = Number(/^proposed p(\d+)/.exec(String(sup?.text))?.[1]);
    await x.w.hook(x.p, "Stop", PID, { session_id: uuid, stop_hook_active: false, last_assistant_message: "proposed" });
    expect((await x.hold(id)).status).toBe(204);
    expect((await x.k.local("POST", "/local/aide/restart")).status).toBe(200);
    await x.clock!.advance(20_000);
    await x.observe();
    expect(((await x.k.aideStatus()).reason as string | undefined) ?? "").not.toMatch(/^restarting/);
    expect((await x.hold(id, true)).status).toBe(204);
    const seen = await until(async () => {
      await x!.clock!.advance(MIN);
      await x!.observe();
      return /^restarting: you asked/.test(((await x!.k.aideStatus()).reason as string | undefined) ?? "");
    }, 5_000);
    expect(seen, "the restart runs after the release").toBe(true);
  });
});
