// RL-65 Part B, hub side: a finished run report with `usageLimit` sets the machine's usage hold, gives a
// held step back, keeps headless work away from the machine until the reset, and ends the hold at the
// first tick after it (docs/specs/RL-65.md, AC-8 to AC-12). Machines are bare logins that sync.

import { afterEach, describe, expect, it } from "vitest";
import { body, DAY, HOUR, iso, MIN, Pk, SOLO_HL, T0, type Bare, type Json } from "./helpers/pulse-kit.ts";

let k: Pk | undefined;
afterEach(async () => {
  await k?.stop();
  k = undefined;
});

const TH = { thresholds: { offer_expiry: "2h", machine_offline: "15m" } };
const START = T0 + HOUR;

async function cast(): Promise<{ kk: Pk; m1: Bare; m2: Bare }> {
  const kk = await Pk.start({ clock: START, hubYaml: TH });
  k = kk;
  const m1 = await kk.bare("bob", "m1", { headless: true });
  const m2 = await kk.bare("bob", "m2", { headless: true });
  return { kk, m1, m2 };
}
const stepAs = (kk: Pk, who: string, id: string, verb: string, b: Record<string, unknown> = {}) => kk.call(who, "POST", `/v1/steps/${id}/${verb}`, b);
const ev = async (kk: Pk, type: string, step?: string): Promise<Json[]> => (await kk.r.allEvents()).filter((e) => e.type === type && (step === undefined || e.step === step));
const hold = async (kk: Pk, m: Bare) => (await kk.w.hub.svc.store.getMachine(m.machine))?.usageLimit;
const fleetOf = async (kk: Pk, m: Bare): Promise<Json> => ((await kk.call("bob", "GET", "/v1/fleet")).json.machines as Json[]).find((x) => x.id === m.machine) as Json;

/** A headless step of bob offered to `m` (optionally with a stick on its goal), accepted and started as run `runId`. */
async function running(kk: Pk, m: Bare, runId: string, o: { stick?: boolean } = {}): Promise<string> {
  const G = await kk.r.goal(kk.tok.bob as string, [{ id: "h", mode: "headless" }]);
  const id = `${G}.h`;
  const a = o.stick ? await kk.call("bob", "POST", `/v1/goals/${G}/assign`, { to: m.machine, stick: true }) : await stepAs(kk, "bob", id, "assign", { to: m.machine });
  expect(a.status, JSON.stringify(a.json)).toBe(200);
  expect((await kk.w.call(m.token, "POST", `/v1/steps/${id}/accept`, {})).status).toBe(200);
  const s = await kk.w.call(m.token, "POST", `/v1/steps/${id}/run`, { state: "started", runId });
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  return id;
}
const finished = (kk: Pk, m: Bare, id: string, runId: string, resetsAt: number, held: boolean) => kk.w.call(m.token, "POST", `/v1/steps/${id}/run`, { state: "finished", runId, usageLimit: { resetsAt: Math.floor(resetsAt / 1000), held } });

describe("RL-65 AC-8 a held run gives its step back and holds the machine", { timeout: 60_000 }, () => {
  it("RL-65 AC-8 ready, no holder, usageHold, offer withdrawn (usage limit), no round, note, events, machine view; a later report keeps the later time; 30 days is capped at 7", async () => {
    const { kk, m1 } = await cast();
    const id = await running(kk, m1, "r-1");
    const until = START + 2 * HOUR;
    const res = await finished(kk, m1, id, "r-1", until, true);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    const s = await kk.step(id);
    expect(s.state).toBe("ready");
    for (const f of ["holderUser", "holderSid", "holderMachine"]) expect(s[f], f).toBeUndefined();
    expect(s.usageHold).toStrictEqual({ machine: m1.machine, until, runId: "r-1" });
    expect(s.offer.state).toBe("withdrawn");
    expect(s.rounds ?? []).toStrictEqual([]);
    expect((await ev(kk, "step.offer_withdrawn", id)).map((e) => e.payload)).toStrictEqual([{ machine: m1.machine, reason: "usage limit" }]);
    const notes = (await kk.call("bob", "GET", `/v1/steps/${id}`)).json.context.notes as Json[];
    expect(notes.map((n) => n.text)).toContain(`Held: Claude usage limit on m1 until ${iso(until)}; it is offered again after that`);
    expect((await ev(kk, "run.usage_held", id)).map((e) => e.payload)).toStrictEqual([{ runId: "r-1", machine: m1.machine, until }]);
    expect((await ev(kk, "machine.usage_limited")).map((e) => e.payload)).toStrictEqual([{ machine: m1.machine, until, runId: "r-1", step: id }]);
    expect((await fleetOf(kk, m1)).usageLimit).toStrictEqual({ until, since: START });
    expect((await finished(kk, m1, id, "r-1", START + HOUR, false)).status).toBe(200);
    expect((await hold(kk, m1))?.until).toBe(until);
    expect(await ev(kk, "machine.usage_limited")).toHaveLength(1);
    expect((await finished(kk, m1, id, "r-1", START + 30 * DAY, false)).status).toBe(200);
    expect((await hold(kk, m1))?.until).toBe(START + 7 * DAY);
  });
});

describe("RL-65 AC-9 no headless work for a held machine", { timeout: 60_000 }, () => {
  it("RL-65 AC-9 a pulse attempt picks the other machine, a stick offer is held back, a headless assign is 409, an interactive offer goes", async () => {
    const { kk, m1, m2 } = await cast();
    const id = await running(kk, m1, "r-1");
    expect((await finished(kk, m1, id, "r-1", START + 6 * HOUR, true)).status).toBe(200);
    // Pulse: m1 is a candidate as m2 is; only m2 gets the offer.
    await kk.pulseOk("bob", body({ when: { every: "1d", at: START + 10 * MIN }, window: "50m" }, "solo-hl", SOLO_HL));
    await kk.tickAt(START + 10 * MIN, m1, m2);
    const G = (await kk.slotOf("p-1", iso(START + 10 * MIN), "bob")).goal as string;
    expect((await ev(kk, "step.offered", `${G}.run`)).map((e) => e.payload.machine)).toStrictEqual([m2.machine]);
    // Stick: the headless step that becomes ready is not offered to m1 and waits in the hold's list.
    const S = await kk.r.goal(kk.tok.bob as string, [{ id: "g", kind: "gate", gate: "R1" }, { id: "h", mode: "headless", deps: ["g"] }]);
    expect((await kk.call("bob", "POST", `/v1/goals/${S}/assign`, { to: m1.machine, stick: true })).status).toBe(200);
    expect((await stepAs(kk, "root", `${S}.g`, "approve")).status).toBe(200);
    expect(await ev(kk, "step.offered", `${S}.h`)).toStrictEqual([]);
    expect((await hold(kk, m1))?.held).toContain(`${S}.h`);
    // Assign: headless refused, interactive offered.
    const A = await kk.r.goal(kk.tok.bob as string, [{ id: "h", mode: "headless" }, { id: "i" }]);
    const refused = await stepAs(kk, "bob", `${A}.h`, "assign", { to: m1.machine });
    expect(refused.status, JSON.stringify(refused.json)).toBe(409);
    expect(refused.json).toMatchObject({ code: "usage-limited", error: `m1 is held by a Claude usage limit until ${iso(START + 6 * HOUR)}` });
    expect((await stepAs(kk, "bob", `${A}.i`, "assign", { to: m1.machine })).status).toBe(200);
    expect((await kk.step(`${A}.i`)).offer).toMatchObject({ state: "offered", to: { machine: m1.machine } });
  });
});

describe("RL-65 AC-10 the hold ends at the reset", { timeout: 60_000 }, () => {
  it("RL-65 AC-10 the first tick at until clears the hold, offers the held step again by stick, not one of a dropped goal; usage_resumed held 1", async () => {
    const { kk, m1 } = await cast();
    const id = await running(kk, m1, "r-1", { stick: true });
    const until = START + 2 * HOUR;
    expect((await finished(kk, m1, id, "r-1", until, true)).status).toBe(200);
    const D = await kk.r.goal(kk.tok.bob as string, [{ id: "g", kind: "gate", gate: "R1" }, { id: "h", mode: "headless", deps: ["g"] }]);
    expect((await kk.call("bob", "POST", `/v1/goals/${D}/assign`, { to: m1.machine, stick: true })).status).toBe(200);
    expect((await stepAs(kk, "root", `${D}.g`, "approve")).status).toBe(200);
    expect((await hold(kk, m1))?.held).toStrictEqual([id, `${D}.h`]);
    expect((await kk.call("bob", "POST", `/v1/goals/${D}/drop`, { reason: "not needed" })).status).toBe(200);
    const before = (await ev(kk, "step.offered", id)).length;
    await kk.tickAt(until - MIN, m1);
    expect(await hold(kk, m1)).toBeDefined();
    await kk.tickAt(until, m1);
    expect(await hold(kk, m1)).toBeUndefined();
    expect((await fleetOf(kk, m1)).usageLimit).toBeUndefined();
    const offered = await ev(kk, "step.offered", id);
    expect(offered).toHaveLength(before + 1);
    expect(offered.at(-1)?.payload.machine).toBe(m1.machine);
    expect((await kk.step(id)).usageHold).toBeUndefined();
    expect(await ev(kk, "step.offered", `${D}.h`)).toStrictEqual([]);
    expect((await ev(kk, "machine.usage_resumed")).map((e) => e.payload)).toStrictEqual([{ machine: m1.machine, held: 1 }]);
  });
});

describe("RL-65 AC-11 pulse slots under a hold are missed for usage_limit", { timeout: 60_000 }, () => {
  it("RL-65 AC-11 a held run step's window ends before until; a slot whose only machine is held records limited, makes no offer, is missed for usage_limit", async () => {
    const kk = await Pk.start({ clock: START, hubYaml: TH });
    k = kk;
    const m1 = await kk.bare("bob", "m1", { headless: true });
    const T = START + 10 * MIN;
    await kk.pulseOk("bob", body({ when: { every: "1h", at: T }, window: "50m" }, "solo-hl", SOLO_HL));
    await kk.tickAt(T, m1);
    const G = (await kk.slotOf("p-1", iso(T), "bob")).goal as string;
    expect((await kk.w.call(m1.token, "POST", `/v1/steps/${G}.run/accept`, {})).status).toBe(200);
    expect((await kk.w.call(m1.token, "POST", `/v1/steps/${G}.run/run`, { state: "started", runId: "r-1" })).status).toBe(200);
    await kk.tickAt(T + 5 * MIN, m1);
    expect((await finished(kk, m1, `${G}.run`, "r-1", T + 3 * HOUR, true)).status).toBe(200);
    await kk.tickAt(T + 30 * MIN, m1);
    await kk.tickAt(T + 51 * MIN, m1);
    expect(await kk.slotOf("p-1", iso(T), "bob")).toMatchObject({ state: "missed", reason: "usage_limit" });
    const offers = (await ev(kk, "step.offered")).length;
    await kk.tickAt(T + HOUR, m1);
    const next = await kk.slotOf("p-1", iso(T + HOUR), "bob");
    expect(next).toMatchObject({ state: "fired", limited: m1.machine, tried: [] });
    expect(await ev(kk, "step.offered")).toHaveLength(offers);
    await kk.tickAt(T + HOUR + 51 * MIN, m1);
    expect(await kk.slotOf("p-1", iso(T + HOUR), "bob")).toMatchObject({ state: "missed", reason: "usage_limit" });
  });
});

describe("RL-65 AC-10 a hold that ends inside a pulse slot's window", { timeout: 60_000 }, () => {
  it("RL-65 AC-10 the slot stays pending, its next attempt offers the run step to the machine again, and only the new run starts the slot", async () => {
    const kk = await Pk.start({ clock: START, hubYaml: TH });
    k = kk;
    const m1 = await kk.bare("bob", "m1", { headless: true });
    const T = START + 10 * MIN;
    await kk.pulseOk("bob", body({ when: { every: "1h", at: T }, window: "50m" }, "solo-hl", SOLO_HL));
    await kk.tickAt(T, m1);
    const G = (await kk.slotOf("p-1", iso(T), "bob")).goal as string;
    const run = `${G}.run`;
    expect((await kk.w.call(m1.token, "POST", `/v1/steps/${run}/accept`, {})).status).toBe(200);
    expect((await kk.w.call(m1.token, "POST", `/v1/steps/${run}/run`, { state: "started", runId: "r-1" })).status).toBe(200);
    await kk.tickAt(T + 5 * MIN, m1);
    expect((await finished(kk, m1, run, "r-1", T + 20 * MIN, true)).status).toBe(200);
    await kk.tickAt(T + 20 * MIN, m1);
    expect((await ev(kk, "step.offered", run)).map((e) => e.payload.machine)).toStrictEqual([m1.machine, m1.machine]);
    expect((await kk.slotOf("p-1", iso(T), "bob")).startedAt).toBeUndefined();
    expect((await kk.w.call(m1.token, "POST", `/v1/steps/${run}/accept`, {})).status).toBe(200);
    expect((await kk.w.call(m1.token, "POST", `/v1/steps/${run}/run`, { state: "started", runId: "r-2" })).status).toBe(200);
    await kk.tickAt(T + 25 * MIN, m1);
    expect(await kk.slotOf("p-1", iso(T), "bob")).toMatchObject({ state: "fired", startedAt: T + 20 * MIN });
  });
});

describe("RL-65 AC-12 usageLimit is refused off the finished report of the run's machine", { timeout: 60_000 }, () => {
  it("RL-65 AC-12 on a started report 400, from another machine 403; neither changes the step or the machine", async () => {
    const { kk, m1, m2 } = await cast();
    const id = await running(kk, m1, "r-1");
    const before = await kk.step(id);
    const started = await kk.w.call(m1.token, "POST", `/v1/steps/${id}/run`, { state: "started", runId: "r-1", usageLimit: { resetsAt: Math.floor((START + HOUR) / 1000), held: true } });
    expect(started.status, JSON.stringify(started.json)).toBe(400);
    const other = await finished(kk, m2, id, "r-1", START + HOUR, true);
    expect(other.status, JSON.stringify(other.json)).toBe(403);
    expect(await kk.step(id)).toStrictEqual(before);
    expect(await hold(kk, m1)).toBeUndefined();
    expect(await hold(kk, m2)).toBeUndefined();
  });
});
