// RL-58 AC-7 to AC-15: close a step as overridden (POST /v1/steps/:id/close, mesh step close), undo it
// with resume, the features and the guide lines. Written from docs/specs/RL-58.md (Parts C to E).
// Steps by id, events by type + step.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Ak, NOW } from "./helpers/attention-kit.ts";
import { Relay } from "./helpers/relay-kit.ts";
import { DEBRIEF, AUDIT, IF, IG, Sk } from "./helpers/sink-kit.ts";
import type { Json } from "./helpers/world.ts";
import { CLI_FEATURES } from "../src/cli/commands.ts";

let k: Ak | undefined;
let r: Relay | undefined;
let sk: Sk | undefined;
afterEach(async () => {
  await k?.stop();
  await r?.stop();
  await sk?.stop();
  k = undefined;
  r = undefined;
  sk = undefined;
});

const close = (ak: Ak, who: string, id: string, reason: unknown = "not needed") => ak.call(who, "POST", `/v1/steps/${id}/close`, { reason });
const notes = async (ak: Ak, id: string): Promise<string[]> => ((await ak.call("ann", "GET", `/v1/steps/${id}`)).json.context.notes as Json[]).map((n) => String(n.text));

/** ann's goal: a; b (deps a); c; d (deps c). */
async function world(): Promise<{ ak: Ak; G: string }> {
  const ak = await Ak.start(NOW);
  k = ak;
  const G = await ak.goal("ann", [{ id: "a" }, { id: "b", deps: ["a"] }, { id: "c" }, { id: "d", deps: ["c"] }]);
  return { ak, G };
}

describe("RL-58 close a step", () => {
  it("RL-58 AC-7 closing a failed step skips it, records it and readies its dependent", async () => {
    const { ak, G } = await world();
    const a = `${G}.a`;
    await ak.patch(a, { state: "failed", outcome: "fail", summary: "headless run ended without mesh_done (exit success)" });
    const res = await close(ak, "ann", a, "  done by hand  ");
    expect(res).toStrictEqual({ status: 200, json: { step: a, state: "skipped" } });
    const st = await ak.step(a);
    expect(st).toMatchObject({ state: "skipped", summary: "closed by @ann: done by hand", closed: { by: "ann", reason: "done by hand", at: NOW, was: "failed" } });
    expect(st).not.toHaveProperty("outcome");
    const evs = await ak.events("step.skipped", a);
    expect(evs).toHaveLength(1);
    expect([evs[0]?.user, evs[0]?.payload]).toStrictEqual(["ann", { reason: "closed", text: "done by hand", was: "failed" }]);
    expect(await notes(ak, a)).toContain("Closed by ann: done by hand (was: failed)");
    expect((await ak.step(`${G}.b`)).state).toBe("ready");
  });

  it("RL-58 AC-8 a closed blocked step stays skipped; a ready step's open offer is withdrawn", async () => {
    const { ak, G } = await world();
    expect((await close(ak, "ann", `${G}.b`)).status).toBe(200);
    await ak.patch(`${G}.c`, { offer: { to: { machine: ak.m.bob?.machine as string }, by: "ann", at: NOW, state: "offered", auto: false } });
    expect((await close(ak, "ann", `${G}.c`)).status).toBe(200);
    expect((await ak.step(`${G}.c`)).offer?.state).toBe("withdrawn");
    expect(await ak.events("step.offer_withdrawn", `${G}.c`)).toHaveLength(1);
    expect((await ak.step(`${G}.d`)).state).toBe("ready");
    // b's dep a is not done: the settle of c's close left b skipped, and so does a's done.
    expect((await ak.step(`${G}.b`)).state).toBe("skipped");
    await ak.hold(`${G}.a`, "ann", undefined);
    const done = await ak.call("ann", "POST", `/v1/steps/${G}.a/done`, { summary: "ok" });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect((await ak.step(`${G}.b`)).state).toBe("skipped");
  });

  it("RL-58 AC-9 refusals change nothing", async () => {
    const { ak, G } = await world();
    await ak.hold(`${G}.a`, "bob", "s-bob");
    await ak.patch(`${G}.c`, { state: "done", outcome: "done" });
    const X = await ak.goal("ann", [{ id: "x" }]);
    await ak.patchGoal(X, { state: "dropped" });
    const before = JSON.stringify([await ak.step(`${G}.a`), await ak.step(`${G}.c`), await ak.step(`${G}.d`), await ak.step(`${X}.x`)]);
    expect(await close(ak, "ann", `${G}.a`)).toStrictEqual({ status: 409, json: { error: `${G}.a is claimed by @bob; park it (mesh step park ${G}.a) or stop its run first`, code: "step-held" } });
    expect(await close(ak, "ann", `${G}.c`)).toStrictEqual({ status: 409, json: { error: `${G}.c is done; only a ready, blocked, failed, parked or paused step is closed`, code: "step-not-closable" } });
    expect((await close(ak, "ann", `${X}.x`)).json.code).toBe("goal-closed");
    expect((await close(ak, "bob", `${G}.d`)).json).toMatchObject({ code: "not-approver" });
    for (const reason of ["", "   ", "x".repeat(501)]) expect((await close(ak, "ann", `${G}.d`, reason)).status).toBe(400);
    expect(await close(ak, "ann", "G99.a")).toStrictEqual({ status: 404, json: { error: "no step G99.a", code: "step-unknown" } });
    expect(JSON.stringify([await ak.step(`${G}.a`), await ak.step(`${G}.c`), await ak.step(`${G}.d`), await ak.step(`${X}.x`)])).toBe(before);
    expect(await ak.events("step.skipped")).toHaveLength(0);
  });

  it("RL-58 AC-10 a service closes for the owner, once per idempotency key", async () => {
    const { ak, G } = await world();
    expect((await ak.as("apu", "POST", `/v1/steps/${G}.c/close`, { reason: "x" })).json).toMatchObject({ code: "not-approver" });
    const send = () => ak.as("ann", "POST", `/v1/steps/${G}.c/close`, { reason: "dup of c2" }, ak.svc, { "idempotency-key": "close-1" });
    const first = await send();
    expect(first).toStrictEqual({ status: 200, json: { step: `${G}.c`, state: "skipped" } });
    expect(await send()).toStrictEqual(first);
    const evs = await ak.events("step.skipped", `${G}.c`);
    expect(evs).toHaveLength(1);
    expect([evs[0]?.user, evs[0]?.payload.via]).toStrictEqual(["ann", "svc"]);
  });

  it("RL-58 AC-11 resume undoes a close: ready when its deps are met, else blocked", async () => {
    const { ak, G } = await world();
    for (const id of ["a", "b"]) expect((await close(ak, "ann", `${G}.${id}`)).status).toBe(200);
    // a first: its deps are met, so it is ready; then b, whose dep a is not done, is blocked.
    const ra = await ak.call("ann", "POST", `/v1/steps/${G}.a/resume`, {});
    expect(ra.status, JSON.stringify(ra.json)).toBe(200);
    const a = await ak.step(`${G}.a`);
    expect(a.state).toBe("ready");
    expect(a).not.toHaveProperty("summary");
    expect(a).not.toHaveProperty("closed");
    const rb = await ak.call("ann", "POST", `/v1/steps/${G}.b/resume`, {});
    expect(rb.status, JSON.stringify(rb.json)).toBe(200);
    const b = await ak.step(`${G}.b`);
    expect(b.state).toBe("blocked");
    expect(b).not.toHaveProperty("closed");
  });

  it("RL-58 AC-17 resume of a closed step reopens a goal its close completed; a dropped goal is refused", async () => {
    const ak = await Ak.start(NOW);
    k = ak;
    const G = await ak.goal("ann", [{ id: "a" }]);
    const a = `${G}.a`;
    await ak.patch(a, { state: "failed", outcome: "fail", summary: "boom" });
    expect((await close(ak, "ann", a)).status).toBe(200);
    expect((await ak.store.getGoal(G))?.state).toBe("done");
    const res = await ak.call("ann", "POST", `/v1/steps/${a}/resume`, {});
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect((await ak.store.getGoal(G))?.state).toBe("in_progress");
    expect((await ak.step(a)).state).toBe("ready");
    const evs = await ak.events("goal.reopened");
    expect(evs.map((e) => [e.goal, e.step, e.user, e.payload])).toStrictEqual([[G, a, "ann", { from: "done", to: "in_progress" }]]);
    expect(await notes(ak, a)).toContain(`reopened by @ann: resume of closed ${a}`);
    const X = await ak.goal("ann", [{ id: "x" }]);
    expect((await close(ak, "ann", `${X}.x`)).status).toBe(200);
    await ak.patchGoal(X, { state: "dropped" });
    expect((await ak.call("ann", "POST", `/v1/steps/${X}.x/resume`, {})).json).toMatchObject({ code: "goal-closed" });
    expect((await ak.step(`${X}.x`)).state).toBe("skipped");
  });

  it("RL-58 AC-17 resume of a closed step of a done goal the hub opened (pulse, calibration) is refused", async () => {
    const ak = await Ak.start(NOW);
    k = ak;
    const hubGoals: [string, Record<string, unknown>][] = [
      ["pulse", { refs: { pulse: "P1" } }],
      ["calibration", { calibration: { key: "repo/auditor", hash: "a".repeat(64), threshold: 3, dismissals: [] } }],
    ];
    for (const [, extra] of hubGoals) {
      const G = await ak.goal("ann", [{ id: "a" }]);
      expect((await close(ak, "ann", `${G}.a`)).status).toBe(200);
      await ak.patchGoal(G, extra);
      const before = JSON.stringify([await ak.store.getGoal(G), await ak.step(`${G}.a`)]);
      const res = await ak.call("ann", "POST", `/v1/steps/${G}.a/resume`, {});
      expect(res).toStrictEqual({ status: 409, json: { error: `${G} is done and was opened by the hub; it is not reopened`, code: "goal-closed" } });
      expect(JSON.stringify([await ak.store.getGoal(G), await ak.step(`${G}.a`)])).toBe(before);
    }
    expect(await ak.events("goal.reopened")).toHaveLength(0);
  });

  it("RL-58 AC-18 a plan revision that changes a closed step clears the close", async () => {
    const { ak, G } = await world();
    expect((await close(ak, "ann", `${G}.c`)).status).toBe(200);
    const plan = [{ id: "a" }, { id: "b", deps: ["a"] }, { id: "c", brief: "changed" }, { id: "d", deps: ["c"] }];
    const res = await ak.plan("ann", G, plan, true);
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    const c = await ak.step(`${G}.c`);
    expect(c.state).toBe("ready");
    expect(c).not.toHaveProperty("closed");
    expect(c).not.toHaveProperty("summary");
  });

  it("RL-58 AC-19 leaving a close gives the step back the summary it had before", async () => {
    const { ak, G } = await world();
    await ak.patch(`${G}.a`, { state: "failed", outcome: "fail", summary: "boom" });
    await ak.patch(`${G}.c`, { state: "failed", outcome: "fail", summary: "lint red" });
    for (const id of ["a", "c"]) expect((await close(ak, "ann", `${G}.${id}`)).status).toBe(200);
    expect((await ak.step(`${G}.a`)).closed).toMatchObject({ was: "failed", summary: "boom" });
    expect((await ak.call("ann", "POST", `/v1/steps/${G}.a/resume`, {})).status).toBe(200);
    expect((await ak.step(`${G}.a`)).summary).toBe("boom");
    const plan = [{ id: "a" }, { id: "b", deps: ["a"] }, { id: "c", brief: "changed" }, { id: "d", deps: ["c"] }];
    expect((await ak.plan("ann", G, plan, true)).status).toBe(201);
    const c = await ak.step(`${G}.c`);
    expect(c).not.toHaveProperty("closed");
    expect(c.summary).toBe("lint red");
  });

  it("RL-58 AC-12 closing a debrief leaves its items' states", async () => {
    sk = await Sk.start();
    const R = await sk.run({ steps: [AUDIT, DEBRIEF({ may_set: ["accepted", "dismissed"] })] });
    await sk.raise(R, [IF, IG]);
    const D = R.s("debrief");
    expect((await sk.step(D)).state).toBe("ready");
    const before = (await sk.items()).map((i) => [i.fp, i.state]);
    expect(before.length).toBe(2);
    const res = await sk.call(sk.ann, "POST", `/v1/steps/${D}/close`, { reason: "reviewed elsewhere" });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect((await sk.step(D)).state).toBe("skipped");
    expect((await sk.items()).map((i) => [i.fp, i.state])).toStrictEqual(before);
  });

  it("RL-58 AC-13 mesh step close and resume", async () => {
    r = await Relay.start(["ann", "bob"]);
    const ann = await r.w.person("ann", "svc");
    const G = await r.goal(ann, [{ id: "build" }]);
    const id = `${G}.build`;
    const bad = await r.cli(ann, ["step", "close", id]);
    expect(bad.code).toBe(2);
    expect(bad.requests.filter((q) => q.includes("/close"))).toStrictEqual([]);
    const out = await r.cli(ann, ["step", "close", id, "--reason", "not needed"]);
    expect([out.code, out.out.trim()], out.err).toStrictEqual([0, `${id} closed (skipped); mesh step resume ${id} undoes it`]);
    expect(out.requests).toContain(`POST /v1/steps/${id}/close`);
    const back = await r.cli(ann, ["step", "resume", id]);
    expect([back.code, back.out.trim()], back.err).toStrictEqual([0, `${id} is ready again.`]);
  });

  it("RL-58 AC-14 the features", async () => {
    const { ak } = await world();
    expect((await ak.w.call(undefined as never, "GET", "/healthz")).json.features).toEqual(expect.arrayContaining(["attention-goal-state", "step-close"]));
    expect(CLI_FEATURES).toContain("step-close");
  });

  it("RL-58 AC-15 the guide lines", () => {
    const guide = (f: string) => readFileSync(join(import.meta.dirname, "..", "docs", "guide", f), "utf8");
    expect(guide("howto.md")).toMatch(/^mesh step close {2}\S+ --reason "[^"]+" +# .+\(0\.1\.\d+\)$/m);
    expect(guide("concepts.md")).toMatch(/^\*\*Close as overridden\*\*.*mesh step close.*mesh step resume/m);
  });
});
