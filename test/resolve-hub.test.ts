// RL-40 World tests: `POST /v1/items/resolve` closes one finding with evidence (AC-1 … AC-4).
// Written from the spec's contract (docs/specs/RL-40.md). Items by fp, steps by id, events by type.

import { afterEach, describe, expect, it } from "vitest";
import { acc, AUDIT, DAY_MS, disp, fF, fG, fpR, IF, IG, LIN, NOV19, Sk, TRIAGE, type Json, type Person } from "./helpers/sink-kit.ts";

let k: Sk;
afterEach(async () => {
  await k?.stop();
});

const resolve = (who: Person | string, body: Record<string, unknown>) => k.call(who, "POST", "/v1/items/resolve", body);
async function resolveOk(who: Person | string, body: Record<string, unknown>): Promise<Json> {
  const res = await resolve(who, body);
  expect(res.status, JSON.stringify(res.json)).toBe(200);
  await k.w.flush();
  return res.json;
}

/** F and G filed into the r goal; bob holds G's finding step. */
async function filedFG(): Promise<{ rF: string; rG: string }> {
  k = await Sk.start();
  const G1 = await k.run();
  await k.raise(G1, [IF, IG]);
  await k.file(G1, [acc(fF), acc(fG)]);
  const Gr = await k.CG("r");
  const rG = k.fs(Gr, fG);
  await k.hold(k.bob, rG);
  return { rF: k.fs(Gr, fF), rG };
}

const EV = "commit 3ff132b3 touched src/a.ts; finding gone at develop 9a1b";

describe("RL-40 resolve one finding", { timeout: 120_000 }, () => {
  it("AC-1 resolves the item, closes the ready step, notes the held one, emits item.resolved", async () => {
    const { rF, rG } = await filedFG();
    const text = `resolved by ann: ${EV}`;
    const f = await resolveOk(k.ann, { lineage: LIN(), fp: fF, evidence: `  ${EV}  ` });
    expect(f).toStrictEqual({ fp: fF, title: "T-F", from: "accepted", changed: true, closed: [rF], noted: [] });
    const item = await k.item(fF);
    expect(item.state).toBe("resolved");
    expect((item.history as Json[]).at(-1)).toMatchObject({ kind: "resolve", from: "accepted", to: "resolved", by: "ann", evidence: EV });
    expect(await k.step(rF)).toMatchObject({ state: "done", summary: text });
    const es = await k.ev("item.resolved");
    expect(es).toHaveLength(1);
    expect(es[0].user).toBe("ann");
    expect(es[0].payload).toStrictEqual({ lineage: LIN(), fp: fF, from: "accepted", evidence: EV, closed: [rF], by: "ann" });
    const g = await resolveOk(k.ann, { lineage: LIN(), fp: fG, evidence: EV });
    expect(g).toMatchObject({ changed: true, closed: [], noted: [rG] });
    expect(await k.step(rG)).toMatchObject({ state: "claimed", holderUser: "bob" });
    expect(await k.notes(rG)).toContain(text);
  });

  it("AC-2 an item already resolved replies changed false and writes nothing", async () => {
    await filedFG();
    await resolveOk(k.ann, { lineage: LIN(), fp: fF, evidence: EV });
    const before = await k.world();
    const again = await resolveOk(k.ann, { lineage: LIN(), fp: fF, evidence: "again" });
    expect(again).toStrictEqual({ fp: fF, title: "T-F", from: "resolved", changed: false, closed: [], noted: [] });
    expect(await k.world()).toStrictEqual(before);
  });

  it("AC-3 a later audit that raises the fp again marks it regression and opens it", async () => {
    await filedFG();
    await resolveOk(k.ann, { lineage: LIN(), fp: fF, evidence: EV });
    k.tick();
    const G2 = await k.run();
    await k.raise(G2, [IF]);
    const item = await k.item(fF);
    expect(item.state).toBe("open");
    expect((item.history as Json[]).at(-1)).toMatchObject({ kind: "fold", from: "resolved", to: "open", mark: "regression" });
  });

  it("AC-4 refusals write nothing", async () => {
    await filedFG();
    const before = await k.world();
    const refused = async (who: Person | string, body: Record<string, unknown>, status: number, error?: string) => {
      const res = await resolve(who, body);
      expect(res.status, `${JSON.stringify(body)}: ${JSON.stringify(res.json)}`).toBe(status);
      if (error !== undefined) expect(res.json.error).toBe(error);
      await k.w.flush();
      expect(await k.world()).toStrictEqual(before);
    };
    await refused(k.ann, { lineage: "nope|r|audit", fp: fF, evidence: EV }, 404, "no items in nope|r|audit");
    await refused(k.ann, { lineage: LIN(), fp: fpR("zz"), evidence: EV }, 404, `unknown item ${fpR("zz")} in ${LIN()}`);
    await refused(k.ann, { lineage: LIN(), fp: fF, evidence: "   " }, 400);
    await refused(k.ann, { lineage: LIN(), fp: fF, evidence: "x".repeat(501) }, 400);
    await refused(k.ann, { lineage: LIN(), fp: fF }, 400);
    await refused(k.carol, { lineage: LIN(), fp: fF, evidence: EV }, 403);
    await refused(k.bob.login.token, { lineage: LIN(), fp: fF, evidence: EV }, 403);
    // A dismissed or deferred item is a decision, not a finding to resolve: 409.
    const G2 = await k.run({ steps: [AUDIT, TRIAGE({ may_set: ["dismissed", "deferred"] })] });
    await k.raise(G2, [IF, IG]);
    await k.file(G2, [disp(fF, "dismissed"), disp(fG, "deferred", { until: new Date(NOV19 + 7 * DAY_MS).toISOString().slice(0, 10) })], { stage: "triage" });
    const decided = await k.world();
    for (const [f, state] of [
      [fF, "dismissed"],
      [fG, "deferred"],
    ] as const) {
      const res = await resolve(k.ann, { lineage: LIN(), fp: f, evidence: EV });
      expect(res.status, JSON.stringify(res.json)).toBe(409);
      expect(res.json.error).toBe(`${f} is ${state}; nothing to resolve`);
      await k.w.flush();
      expect(await k.world()).toStrictEqual(decided);
    }
  });

  it("AC-6 a later complete audit that no longer raises a resolved item leaves it as it is", async () => {
    const { rG } = await filedFG();
    await resolveOk(k.ann, { lineage: LIN(), fp: fG, evidence: EV });
    const history = ((await k.item(fG)).history as Json[]).length;
    const notes = await k.notes(rG);
    k.tick();
    const G2 = await k.run();
    await k.raise(G2, [IF]);
    expect((await k.item(fG)).state).toBe("resolved");
    expect(((await k.item(fG)).history as Json[]).length, "no second resolved entry").toBe(history);
    expect(await k.notes(rG), "no second note").toStrictEqual(notes);
    const recorded = await k.ev("review.recorded", (e) => e.step === G2.audit);
    expect(recorded.at(-1)?.payload?.fold?.resolved, "not counted again").toBe(0);
  });
});
