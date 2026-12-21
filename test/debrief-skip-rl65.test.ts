// RL-65 Part D: a finding-audit pulse (`skipUndebriefed`) skips its slot while the debrief of its previous
// goal is open (docs/specs/RL-65.md, AC-17, AC-18). The mark is set with the CLI (`mesh pulse update
// --skip-undebriefed on`); the previous goal's steps are put in the wanted states through the store.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Relay } from "./helpers/relay-kit.ts";
import { DAY, HOUR, iso, Pk, T0, type Json } from "./helpers/pulse-kit.ts";
import { relayPulse } from "./helpers/overlap-kit.ts";
import type { Person } from "./helpers/world.ts";

let k: Pk | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await k?.stop();
  k = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** ann with a daemon (for the CLI) and logins for every user; clock T0 − 1 h. */
async function cast(): Promise<{ kk: Pk; ann: Person }> {
  const r = await Relay.start(["ann", "bob", "carol", "dave", "root"], { admins: ["carol", "root"] });
  r.w.clock = T0 - HOUR;
  const kk = new Pk(r);
  k = kk;
  for (const u of ["ann", "bob", "carol", "root"]) kk.tok[u] = (await r.w.login(u, { hostname: `${u}-login` })).token;
  const ann = await r.w.person("ann", "alpha");
  await r.w.flush();
  return { kk, ann };
}
const plainDir = () => {
  const d = mkdtempSync(join(tmpdir(), "mesh-rl65-"));
  dirs.push(d);
  return d;
};
async function mark(kk: Pk, ann: Person, id: string, v: "on" | "off"): Promise<void> {
  const res = await kk.r.cli(ann, ["pulse", "update", id, "--skip-undebriefed", v], { cwd: plainDir() });
  expect(res.code, res.err).toBe(0);
}

/** Put goal G in a state that only waits on its debrief (audit and validate done, the debrief in `debrief`). */
async function waitOnDebrief(kk: Pk, G: string, debrief: string): Promise<void> {
  const store = kk.w.hub.svc.store;
  const steps = await store.listSteps({ goal: G });
  await store.saveSteps(steps.map((s) => (s.id === `${G}.debrief` ? { ...s, state: debrief } : { ...s, state: "done", outcome: "done" }) as never));
}
const slotAt = async (kk: Pk, id: string, at: number): Promise<Json | undefined> => kk.maybeSlot(id, iso(at));

describe("RL-65 AC-17 a finding-audit slot skips while the last debrief is open", { timeout: 60_000 }, () => {
  it("RL-65 AC-17 --skip-undebriefed on, debrief ready then parked: the slot is skipped (debrief_open), no goal, no offer, one pulse.skipped, counted by /v1/health", async () => {
    const { kk, ann } = await cast();
    await kk.pulseOk("ann", relayPulse({ maxGoalAge: "30d" }));
    const preset = (await kk.pulseOf("p-1")).preset;
    await mark(kk, ann, "p-1", "on");
    const p = await kk.pulseOf("p-1");
    expect(p.skipUndebriefed).toBe(true);
    expect(p.preset).toStrictEqual(preset);
    expect(p.version).toBe(1);
    await kk.tickAt(T0);
    const G = (await slotAt(kk, "p-1", T0))?.goal as string;
    expect(G).toBeTruthy();
    await waitOnDebrief(kk, G, "ready");
    const offered = (await kk.r.allEvents()).filter((e) => e.type === "step.offered").length;
    for (const [n, state] of [
      [1, "ready"],
      [2, "parked"],
    ] as const) {
      await waitOnDebrief(kk, G, state);
      await kk.tickAt(T0 + n * DAY);
      const s = await slotAt(kk, "p-1", T0 + n * DAY);
      expect(s, state).toMatchObject({ state: "skipped", reason: "debrief_open", debrief: `${G}.debrief` });
      expect(s?.goal).toBeUndefined();
    }
    expect(await kk.goalsOfPulse("p-1")).toStrictEqual([G]);
    expect((await kk.r.allEvents()).filter((e) => e.type === "step.offered")).toHaveLength(offered);
    const skipped = (await kk.pulseEvents("pulse.skipped", "p-1")).map((e) => e.payload);
    expect(skipped).toStrictEqual([0, 1].map((i) => ({ pulse: "p-1", slot: iso(T0 + (i + 1) * DAY), reason: "debrief_open", debrief: `${G}.debrief`, goal: G })));
    const health = await kk.call("ann", "GET", "/v1/health");
    expect(health.status, JSON.stringify(health.json)).toBe(200);
    expect((health.json.pulses as Json[]).find((x) => x.pulse === "p-1")?.slots.skipped).toBe(2);
  });
});

describe("RL-65 AC-18 the slot fires as before", { timeout: 90_000 }, () => {
  it("RL-65 AC-18 debrief done, goal dropped, manual, trial, and a pulse with no mark fire; the marked twin still skips", async () => {
    const { kk, ann } = await cast();
    await kk.pulseOk("ann", relayPulse({ maxGoalAge: "30d" }));
    await kk.pulseOk("ann", relayPulse({ maxGoalAge: "30d" }));
    await mark(kk, ann, "p-1", "on");
    // p-1 and p-2 share their slot time: p-2 fires 5 minutes later (RL-65 Part C).
    const M5 = 5 * 60_000;
    await kk.tickAt(T0);
    await kk.tickAt(T0 + M5);
    const G1 = (await slotAt(kk, "p-1", T0))?.goal as string;
    const G2 = (await slotAt(kk, "p-2", T0 + M5))?.goal as string;
    // The unmarked p-2 fires although its last debrief is open; the marked p-1 skips.
    await waitOnDebrief(kk, G1, "ready");
    await waitOnDebrief(kk, G2, "ready");
    await kk.tickAt(T0 + DAY);
    await kk.tickAt(T0 + DAY + M5);
    expect(await slotAt(kk, "p-2", T0 + DAY + M5)).toMatchObject({ state: "fired" });
    expect(await slotAt(kk, "p-1", T0 + DAY)).toMatchObject({ state: "skipped", reason: "debrief_open" });
    // A manual fire and a trial fire of p-1 fire.
    kk.at(T0 + DAY + HOUR);
    const trial = await kk.act("ann", "p-1", "fire", { trial: true });
    expect(trial.status, JSON.stringify(trial.json)).toBe(201);
    expect(trial.json.slot).toMatchObject({ state: "fired", trial: true });
    expect(await kk.fireOk("ann", "p-1")).toMatchObject({ state: "fired" });
    // The previous goal is now the manual fire's goal: done with its debrief, the next slot fires.
    const manualGoal = (await kk.slotsOf("p-1")).find((s) => s.manual && !s.trial)?.goal as string;
    await waitOnDebrief(kk, manualGoal, "done");
    await kk.tickAt(T0 + 2 * DAY);
    const s2 = await slotAt(kk, "p-1", T0 + 2 * DAY);
    expect(s2).toMatchObject({ state: "fired" });
    // A dropped previous goal with an open debrief: fires.
    await waitOnDebrief(kk, s2?.goal as string, "ready");
    const store = kk.w.hub.svc.store;
    const g = await store.getGoal(s2?.goal as string);
    await store.saveGoal({ ...(g as never as Json), state: "dropped" } as never);
    await kk.tickAt(T0 + 3 * DAY);
    expect(await slotAt(kk, "p-1", T0 + 3 * DAY)).toMatchObject({ state: "fired" });
  });
});
