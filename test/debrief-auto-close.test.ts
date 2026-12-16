// RL-42 World tests: a ready debrief with nothing left to decide is closed by the hub (AC-1 … AC-6).
// Written from the spec's contract (docs/specs/RL-42.md).

import { afterEach, describe, expect, it } from "vitest";
import { AUDIT, DEBRIEF, fA, fB, IA, IB, LIN, REPO, Sk, type Json, type PlanIn, type Run } from "./helpers/sink-kit.ts";

let k: Sk;
afterEach(async () => {
  await k?.stop();
});

const DEB = (): PlanIn => DEBRIEF({ may_set: ["accepted", "dismissed", "deferred"] });
const AFTER: PlanIn = { id: "after", repo: REPO, deps: ["debrief"] };
const SUMMARY = (n: number) => `auto-closed: no items left to decide (${n} decided elsewhere)`;
const NOTE = (n: number, cause: string) => `auto-closed by the hub: no items left to decide (${n} decided elsewhere; cause ${cause})`;

async function resolve(f: string): Promise<void> {
  const res = await k.call(k.ann, "POST", "/v1/items/resolve", { lineage: LIN(), fp: f, evidence: "fixed in 3ff132b3" });
  expect(res.status, JSON.stringify(res.json)).toBe(200);
  await k.w.flush();
}
async function reopen(f: string): Promise<void> {
  const res = await k.call(k.ann, "POST", "/v1/items/reopen", { lineage: LIN(), fp: f, reason: "not fixed" });
  expect(res.status, JSON.stringify(res.json)).toBe(200);
  await k.w.flush();
}
/** `items` of debrief `D` in ann's `GET /v1/debriefs` (undefined when it is not listed). */
async function left(D: string): Promise<number | undefined> {
  const res = await k.call(k.ann, "GET", "/v1/debriefs");
  expect(res.status).toBe(200);
  return ((res.json.debriefs as Json[]).find((x) => x.step === D)?.items as number | undefined) ?? undefined;
}
const doneEvents = (D: string) => k.ev("step.done", (e) => e.step === D);

/** A goal audit → debrief (→ `after` when given) whose audit raised A and B; the debrief is ready. */
async function debriefOf(steps: PlanIn[] = [AUDIT, DEB(), AFTER]): Promise<{ G: Run; D: string }> {
  const G = await k.run({ steps });
  await k.raise(G, [IA, IB]);
  const D = G.s("debrief");
  expect((await k.step(D)).state, "control: the debrief is ready").toBe("ready");
  expect(await left(D), "control: two items left").toBe(2);
  return { G, D };
}

function expectAutoClosed(step: Json, n: number): void {
  expect(step).toMatchObject({ state: "done", outcome: "done", summary: SUMMARY(n) });
}
async function expectWhy(D: string, n: number, cause: string): Promise<void> {
  const es = await doneEvents(D);
  expect(es).toHaveLength(1);
  expect(es[0].user ?? undefined).toBeUndefined();
  expect(es[0].payload).toStrictEqual({ summary: SUMMARY(n), by: "hub", reason: "auto-closed", decided: n, cause });
  expect(await k.notes(D)).toContain(NOTE(n, cause));
}

describe("RL-42 a debrief with nothing left to decide closes itself", { timeout: 120_000 }, () => {
  it("RL-42 AC-1 resolving the last item closes the debrief and readies its dependant", async () => {
    k = await Sk.start();
    const { G, D } = await debriefOf();
    k.tick();
    await resolve(fA);
    expect((await k.step(D)).state).toBe("ready");
    expect(await left(D)).toBe(1);
    k.tick();
    await resolve(fB);
    expectAutoClosed(await k.step(D), 2);
    await expectWhy(D, 2, "resolve");
    expect((await k.step(G.s("after"))).state).toBe("ready");
    expect(await left(D)).toBeUndefined();
    expect((await k.call(k.ann, "GET", "/healthz")).json.features).toContain("debrief-auto-close");
  });

  it("RL-42 AC-2 a disposition in another debrief closes it; the held debrief stays held", async () => {
    k = await Sk.start();
    const { D } = await debriefOf();
    k.tick();
    const G2 = await k.run({ steps: [AUDIT, DEB()] });
    await k.raise(G2, [IA, IB]);
    const D2 = G2.s("debrief");
    const pid = await k.hold(k.ann, D2);
    for (const f of [fA, fB]) await k.toolOk(k.ann, pid, "mesh_dispose", { fingerprint: f, disposition: "dismissed", reason: `R-${f}`, answer: `ANS-${f}` });
    expectAutoClosed(await k.step(D), 2);
    await expectWhy(D, 2, "disposition");
    expect((await k.step(D2)).state).toBe("claimed");
    expect(await doneEvents(D2)).toHaveLength(0);
  });

  it("RL-42 AC-3 a later audit's fold closes it and completes its goal; a debrief with no item stays", async () => {
    k = await Sk.start();
    const { G, D } = await debriefOf([AUDIT, DEB()]);
    k.tick();
    const G2 = await k.run({ steps: [AUDIT, DEB()] });
    await k.raise(G2, []);
    expect((await k.item(fA)).state, "control: the fold resolved A").toBe("resolved");
    expectAutoClosed(await k.step(D), 2);
    await expectWhy(D, 2, "fold");
    expect((await k.goalView(G.G)).goal?.state ?? (await k.goalView(G.G)).state).toBe("done");
    expect(await k.ev("goal.done", (e) => e.goal === G.G)).toHaveLength(1);
    expect((await k.step(G2.s("debrief"))).state).toBe("ready");
    expect(await doneEvents(G2.s("debrief"))).toHaveLength(0);
  });

  it("RL-42 AC-4 the first tick after a hub start closes a debrief left empty; a second tick writes nothing", async () => {
    k = await Sk.start();
    const { D } = await debriefOf();
    for (const f of [fA, fB]) {
      const row = await k.w.hubStore.getItem(LIN(), f);
      await k.w.hubStore.saveItem({ ...(row as object), state: "dismissed" } as never);
    }
    expect((await k.step(D)).state, "control: nothing closed it yet").toBe("ready");
    await k.w.stopHub();
    await k.w.startHubAgain();
    k.tick();
    await k.w.tick();
    await k.w.flush();
    expectAutoClosed(await k.step(D), 2);
    await expectWhy(D, 2, "backfill");
    const before = await k.world();
    k.tick();
    await k.w.tick();
    await k.w.flush();
    expect(await k.world()).toStrictEqual(before);
  });

  it("RL-42 AC-5 a reopened item does not reopen the debrief; the next audit's debrief lists it", async () => {
    k = await Sk.start();
    const { D } = await debriefOf();
    k.tick();
    await resolve(fA);
    k.tick();
    await resolve(fB);
    expectAutoClosed(await k.step(D), 2);
    const readies = (await k.ev("step.ready", (e) => e.step === D)).length;
    k.tick();
    await reopen(fB);
    expect((await k.item(fB)).state).toBe("open");
    expect((await k.step(D)).state).toBe("done");
    expect(await k.ev("step.ready", (e) => e.step === D)).toHaveLength(readies);
    k.tick();
    const G2 = await k.run({ steps: [AUDIT, DEB()] });
    await k.raise(G2, [IB]);
    expect(await left(G2.s("debrief"))).toBe(1);
  });

  it("RL-42 AC-6 a held debrief is left to its holder; one with an item decided in it stays until that item is decided elsewhere", async () => {
    k = await Sk.start();
    const { D } = await debriefOf();
    const pid = await k.hold(k.ann, D);
    await k.toolOk(k.ann, pid, "mesh_dispose", { fingerprint: fA, disposition: "dismissed", reason: `R-${fA}`, answer: `ANS-${fA}` });
    k.tick();
    await resolve(fB);
    expect((await k.step(D)).state).toBe("claimed");
    await k.release(k.ann, D);
    expect((await k.step(D)).state, "control: released").toBe("ready");
    expect(await left(D), "control: nothing left").toBe(0);
    k.tick();
    await reopen(fB);
    k.tick();
    await resolve(fB);
    expect((await k.step(D)).state).toBe("ready");
    await k.w.stopHub();
    await k.w.startHubAgain();
    k.tick();
    await k.w.tick();
    await k.w.flush();
    expect((await k.step(D)).state).toBe("ready");
    expect(await doneEvents(D)).toHaveLength(0);
    // Once the item decided here is reverted and then decided elsewhere, the debrief closes.
    k.tick();
    await k.revertD(D, fA);
    expect((await k.step(D)).state).toBe("ready");
    k.tick();
    await resolve(fA);
    expectAutoClosed(await k.step(D), 2);
    await expectWhy(D, 2, "resolve");
  });
});
