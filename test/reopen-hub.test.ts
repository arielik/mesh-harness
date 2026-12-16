// RL-41 World tests: `POST /v1/items/reopen` undoes a resolve; resolve and reopen take the run's step
// and agent (AC-1 … AC-3). Written from the spec's contract (docs/specs/RL-41.md, mesh-ai spec 221 §A).

import { afterEach, describe, expect, it } from "vitest";
import { acc, AUDIT, FILE, fD, fE, fF, fG, ID, IE, IF, IG, LIN, REPO, Sk, type Json, type Person } from "./helpers/sink-kit.ts";

let k: Sk;
afterEach(async () => {
  await k?.stop();
});

const EV = "commit 3ff132b3 removed the call";
const AGENT = { key: "mesh-ai/needs-you-sweep", hash: "abcd1234".repeat(8) };

const post = (who: Person | string, path: string, body: Record<string, unknown>) => k.call(who, "POST", path, body);
async function ok(who: Person | string, path: string, body: Record<string, unknown>): Promise<Json> {
  const res = await post(who, path, body);
  expect(res.status, `${path} ${JSON.stringify(body)}: ${JSON.stringify(res.json)}`).toBe(200);
  await k.w.flush();
  return res.json;
}
const resolveOk = (body: Record<string, unknown>, who: Person | string = k.ann) => ok(who, "/v1/items/resolve", { lineage: LIN(), evidence: EV, ...body });
const reopenOk = (body: Record<string, unknown>, who: Person | string = k.ann) => ok(who, "/v1/items/reopen", { lineage: LIN(), reason: "not fixed", ...body });
const history = async (f: string) => (await k.item(f)).history as Json[];

/** A goal of ann with one headless step, claimed by `who` (ann): a step whose calls are run calls. */
async function heldRun(who: Person = k.ann): Promise<string> {
  const G = await k.r.goal(k.ann, [{ id: "sweep", repo: REPO, mode: "headless" }]);
  const id = `${G}.sweep`;
  const c = await k.r.act(who, id, "claim", {});
  expect(c.status, `claim ${id}: ${JSON.stringify(c.json)}`).toBe(200);
  await k.w.flush();
  return id;
}

/** F filed into the ci and ops goals (rF ready; oF blocked on oE); D requires F in ci (rD blocked). */
async function twoTopics() {
  k = await Sk.start();
  expect((await k.call(k.ann, "POST", "/v1/topics", { name: "ops" })).status).toBe(201);
  const G1 = await k.run();
  await k.raise(G1, [IF, ID, IE]);
  await k.file(G1, [acc(fF), acc(fD, { requires: [fF] })]);
  const G2 = await k.run({ steps: [AUDIT, FILE({ sink: { topic: "ops" } })] });
  await k.raise(G2, [IF, ID, IE]);
  await k.file(G2, [acc(fE), acc(fF, { requires: [fE] })]);
  const Gci = await k.CG(REPO, "ci");
  const Gops = await k.CG(REPO, "ops");
  const ids = { rF: k.fs(Gci, fF), rD: k.fs(Gci, fD), oF: k.fs(Gops, fF), oE: k.fs(Gops, fE) };
  expect((await k.step(ids.rF)).state, "control: F1 ready").toBe("ready");
  expect((await k.step(ids.oF)).state, "control: F2 blocked").toBe("blocked");
  expect((await k.step(ids.rD)).state, "control: D blocked on F1").toBe("blocked");
  return ids;
}

describe("RL-41 reopen a resolve", { timeout: 120_000 }, () => {
  it("RL-41 AC-1 reopen restores the item, the steps it closed and their dependants", async () => {
    const { rF, rD, oF } = await twoTopics();
    const cycles = { rF: (await k.step(rF)).fixCycles, oF: (await k.step(oF)).fixCycles };
    k.tick();
    await resolveOk({ fp: fF });
    expect((await k.step(rD)).state, "control: D ready after the resolve").toBe("ready");
    k.tick();
    const r = await reopenOk({ fp: fF, reason: "  still there  " });
    expect(r).toStrictEqual({ fp: fF, title: "T-F", to: "accepted", reopened: [rF, oF].sort(), skipped: [] });
    expect((await k.item(fF)).state).toBe("accepted");
    expect(await k.step(rF)).toMatchObject({ state: "ready", fixCycles: cycles.rF });
    expect(await k.step(oF)).toMatchObject({ state: "blocked", fixCycles: cycles.oF });
    expect((await k.step(rF)).summary).toBeUndefined();
    expect((await k.step(rD)).state).toBe("blocked");
    for (const id of [rF, oF]) expect(await k.notes(id)).toContain("reopened by ann: still there");
    const reopens = (await history(fF)).filter((h) => h.kind === "reopen");
    expect(reopens).toHaveLength(1);
    expect(reopens[0]).toMatchObject({ from: "resolved", to: "accepted", by: "ann", decider: { kind: "person", user: "ann" }, reason: "still there" });
    const es = await k.ev("item.reopened");
    expect(es).toHaveLength(1);
    expect(es[0].user).toBe("ann");
    expect(es[0].payload).toStrictEqual({ lineage: LIN(), fp: fF, to: "accepted", reason: "still there", reopened: [rF, oF].sort(), skipped: [], by: "ann" });
    expect(await k.activity()).toContain(`reopened item ${fF}`);
    // A step dropped between resolve and reopen is skipped and stays dropped.
    k.tick();
    await resolveOk({ fp: fF });
    k.tick();
    await k.patchStep(oF, { state: "dropped", updatedAt: k.w.clock });
    k.tick();
    const again = await reopenOk({ fp: fF });
    expect(again).toMatchObject({ reopened: [rF], skipped: [oF] });
    expect((await k.step(oF)).state).toBe("dropped");
    expect((await k.step(rF)).state).toBe("ready");
  });

  it("RL-41 AC-2 refusals write nothing; a retarget does not end the undo; an RL-40 entry is restored", async () => {
    k = await Sk.start();
    const G1 = await k.run();
    await k.raise(G1, [IF, IG]);
    await k.file(G1, [acc(fF), acc(fG)]);
    const refused = async (who: Person | string, body: Record<string, unknown>, status: number, error?: string) => {
      const before = await k.world();
      const res = await post(who, "/v1/items/reopen", { lineage: LIN(), fp: fF, reason: "r", ...body });
      expect(res.status, `${JSON.stringify(body)}: ${JSON.stringify(res.json)}`).toBe(status);
      if (error !== undefined) expect(res.json.error).toBe(error);
      await k.w.flush();
      expect(await k.world()).toStrictEqual(before);
    };
    // Not resolved at all.
    await refused(k.ann, {}, 409, `${fF} has no resolve to undo`);
    k.tick();
    await resolveOk({ fp: fF });
    await refused(k.ann, { reason: "   " }, 400);
    await refused(k.ann, { reason: "x".repeat(501) }, 400);
    await refused(k.carol, {}, 403);
    const run = await heldRun();
    await refused(k.ann, { step: run, agent: AGENT }, 403, "reopen is a person's act");
    // A retarget after the resolve changes no state: the undo still holds.
    k.tick();
    await k.retargetOk(k.ann, { lineage: LIN(), fps: [fF], repo: "x" });
    k.tick();
    expect(await reopenOk({ fp: fF })).toMatchObject({ to: "accepted" });
    // A later regression ends the undo.
    k.tick();
    await resolveOk({ fp: fF });
    k.tick();
    const G2 = await k.run();
    await k.raise(G2, [IF, IG]);
    expect((await k.item(fF)).state, "control: regression").toBe("open");
    await refused(k.ann, {}, 409, `${fF} has no resolve to undo`);
    // A fold resolve is not a resolve to undo.
    k.tick();
    const G3 = await k.run();
    await k.raise(G3, [IF]);
    expect((await history(fG)).at(-1), "control: fold resolve").toMatchObject({ kind: "fold", to: "resolved" });
    await refused(k.ann, { fp: fG }, 409, `${fG} has no resolve to undo`);
    const h = await k.call(k.ann, "GET", "/healthz");
    expect(h.json.features).toContain("items-reopen");
    expect(h.json.features).toContain("decider-suspend");
    // A resolve entry in RL-40's form (no `closed`) is restored from the step's summary and updatedAt.
    const k2 = k;
    await k2.stop();
    k = await Sk.start();
    const H1 = await k.run();
    await k.raise(H1, [IF]);
    await k.file(H1, [acc(fF)]);
    const r2 = k.fs(await k.CG(), fF);
    k.tick();
    await resolveOk({ fp: fF });
    await k.w.hubStore.db.run("UPDATE item_history SET value = json_remove(json_remove(value, '$.closed'), '$.decider') WHERE json_extract(value, '$.kind') = 'resolve'");
    expect((await history(fF)).at(-1)).not.toHaveProperty("closed");
    k.tick();
    expect(await reopenOk({ fp: fF })).toMatchObject({ to: "accepted", reopened: [r2], skipped: [] });
    expect((await k.step(r2)).state, "restored blocked, then settled (no deps)").toBe("ready");
  });

  it("RL-41 AC-3 a resolve records its decider and the steps it closed; run-call refusals write nothing", async () => {
    k = await Sk.start();
    const G1 = await k.run();
    await k.raise(G1, [IF, IG, ID]);
    await k.file(G1, [acc(fF), acc(fG), acc(fD)]);
    const Gr = await k.CG();
    const run = await heldRun();
    const refused = async (who: Person | string, body: Record<string, unknown>, status: number, error: string) => {
      const before = await k.world();
      const res = await post(who, "/v1/items/resolve", { lineage: LIN(), evidence: EV, ...body });
      expect(res.status, `${JSON.stringify(body)}: ${JSON.stringify(res.json)}`).toBe(status);
      expect(res.json.error).toBe(error);
      await k.w.flush();
      expect(await k.world()).toStrictEqual(before);
    };
    await refused(k.ann, { fp: fG, step: run }, 400, "agent required for a run call");
    const bobs = await heldRun(k.bob);
    await refused(k.ann, { fp: fG, step: bobs, agent: AGENT }, 403, `${bobs} is held by bob`);
    expect((await k.call(k.ann, "POST", "/v1/deciders/suspend", { key: AGENT.key, reason: "pause" })).status).toBe(201);
    await refused(k.ann, { fp: fG, step: run, agent: AGENT }, 409, `decider ${AGENT.key} is suspended`);
    expect((await k.call(k.ann, "POST", "/v1/deciders/lift", { key: AGENT.key, reason: "resume" })).status).toBe(200);
    k.tick();
    await resolveOk({ fp: fF, step: run, agent: AGENT });
    expect((await history(fF)).at(-1)).toMatchObject({ kind: "resolve", by: "ann", decider: { kind: "agent", key: AGENT.key, hash: AGENT.hash }, closed: [{ step: k.fs(Gr, fF), prior: "ready" }] });
    k.tick();
    await resolveOk({ fp: fD });
    expect((await history(fD)).at(-1)).toMatchObject({ kind: "resolve", decider: { kind: "person", user: "ann" }, closed: [{ step: k.fs(Gr, fD), prior: "ready" }] });
  });
});
