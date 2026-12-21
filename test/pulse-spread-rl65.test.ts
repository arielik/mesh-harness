// RL-65 Part C: pulse slots that share a minute are spread by a deterministic offset (docs/specs/RL-65.md,
// AC-13 to AC-16, AC-19). Hub tests through the World (bare logins, no daemon); the offsets of AC-14 and
// the order part of AC-15 on the pure functions. Slot instants are computed here from fixed constants.

import { afterEach, describe, expect, it } from "vitest";
import { nextSpreadSlot, spreadOffset, type SpreadPulse } from "../src/core/index.ts";
import { body, DAY, HOUR, iso, MIN, Pk, T0 } from "./helpers/pulse-kit.ts";

let k: Pk | undefined;
afterEach(async () => {
  await k?.stop();
  k = undefined;
});

/** Monday 2026-11-16 06:00 Europe/Paris (CET, UTC+1). */
const MON6 = Date.UTC(2026, 10, 16, 5);
const PARIS = { cron: "0 6 * * 1", tz: "Europe/Paris" };

/**
 * Pulses p-1 … p-<max> of ann: those in `ids` on `cron "0 6 * * 1" Europe/Paris`, the others on
 * `every 1d` from T0 (09:00Z, never 05:00Z, so never in the 06:00 Paris group).
 */
async function pulses(ids: number[], max: number, when: Record<string, unknown> = PARIS): Promise<Pk> {
  const kk = k ?? (await Pk.start());
  k = kk;
  const have = (await kk.call("ann", "GET", "/v1/pulses")).json.pulses.length as number;
  for (let n = have + 1; n <= max; n++) await kk.pulseOk("ann", body(ids.includes(n) ? { when } : {}));
  return kk;
}
const slotOf = (kk: Pk, id: string, at: number) => kk.slotOf(id, iso(at));

describe("RL-65 AC-13 a spread group fires 5 minutes apart", { timeout: 60_000 }, () => {
  it("RL-65 AC-13 p-3, p-7, p-12 on cron 0 6 * * 1 Paris fire at 06:00, 06:05, 06:10 with spreadMs 0, 300000, 600000", async () => {
    const kk = await pulses([3, 7, 12], 12);
    const want: [string, number][] = [
      ["p-3", 0],
      ["p-7", 5 * MIN],
      ["p-12", 10 * MIN],
    ];
    for (const [id, off] of want) expect((await kk.pulseOf(id)).nextAt, id).toBe(MON6 + off);
    for (const [id, off] of want) {
      await kk.tickAt(MON6 + off);
      const s = await slotOf(kk, id, MON6 + off);
      expect(s).toMatchObject({ at: MON6 + off, state: "fired" });
      expect(s.spreadMs ?? 0, id).toBe(off);
      for (const [other, o2] of want) if (o2 > off) expect(await kk.slotsOf(other), `${other} has not fired at ${iso(MON6 + off)}`).toStrictEqual([]);
    }
  });
});

describe("RL-65 AC-14 what gets no offset, the cap, every pulses", { timeout: 60_000 }, () => {
  const P = (id: string, when: SpreadPulse["when"], windowMs = 4 * HOUR): SpreadPulse => ({ id, when, windowMs, enabled: true });
  const FRI9 = Date.UTC(2026, 10, 20, 9);
  const utc = (cron: string) => ({ cron, tz: "UTC" });

  it("RL-65 AC-14 lone, short-period and manual slots get none; the cap; every 14d gets 0..15 min without drift; cron and every share a group", async () => {
    const lone = P("p-1", utc("0 9 * * 5"));
    expect(spreadOffset(lone, [lone], FRI9)).toBe(0);
    expect(nextSpreadSlot(lone, [lone], FRI9 - MIN)).toBe(FRI9);
    const daily = P("p-2", { every: "1d", anchor: T0 });
    expect(nextSpreadSlot(daily, [daily], T0 - MIN)).toBe(T0);
    const h1 = P("p-3", utc("*/30 * * * *"));
    const h2 = P("p-4", utc("*/30 * * * *"));
    expect(nextSpreadSlot(h2, [h1, h2], T0 - MIN)).toBe(T0);
    const g = [P("p-5", utc("0 6 * * 1")), P("p-6", utc("0 6 * * 1")), P("p-7", utc("0 6 * * 1"), 4 * MIN)];
    const MON6Z = Date.UTC(2026, 10, 16, 6);
    expect(g.map((p) => spreadOffset(p, g, MON6Z))).toStrictEqual([0, 5 * MIN, 2 * MIN]);
    const A = T0 + HOUR;
    const ev = ["p-22", "p-24", "p-26", "p-28"].map((id) => P(id, { every: "14d", anchor: A }));
    expect(ev.map((p) => nextSpreadSlot(p, ev, A - MIN))).toStrictEqual([A, A + 5 * MIN, A + 10 * MIN, A + 15 * MIN]);
    expect(ev.map((p) => nextSpreadSlot(p, ev, (nextSpreadSlot(p, ev, A - MIN) as number) + 1))).toStrictEqual([0, 5, 10, 15].map((m) => A + 14 * DAY + m * MIN));
    const mixed = [P("p-1", utc("0 9 * * 1")), P("p-2", { every: "7d", anchor: T0 })];
    expect(mixed.map((p) => spreadOffset(p, mixed, T0))).toStrictEqual([0, 5 * MIN]);
    // A manual fire of a spread pulse: at the fire time, no offset.
    const kk = await pulses([3, 7], 7);
    kk.at(MON6 - HOUR);
    const manual = await kk.fireOk("ann", "p-7");
    expect(manual.at).toBe(MON6 - HOUR);
    expect(manual.spreadMs).toBeUndefined();
  });
});

describe("RL-65 AC-15 the offsets are deterministic", { timeout: 60_000 }, () => {
  it("RL-65 AC-15 another order and a new hub service give the same offsets; p-20 joins at 15 min and moves nobody", async () => {
    const ps = ["p-12", "p-3", "p-7"].map((id) => ({ id, when: PARIS, windowMs: 4 * HOUR, enabled: true }));
    const back = [...ps].reverse();
    for (const p of ps) expect(spreadOffset(p, back, MON6), p.id).toBe(spreadOffset(p, ps, MON6));
    const kk = await pulses([3, 7, 12], 12);
    const before = await Promise.all(["p-3", "p-7", "p-12"].map(async (id) => (await kk.pulseOf(id)).nextAt));
    await kk.w.stopHub();
    await kk.w.startHubAgain();
    // A recompute on the new hub service (pause, resume) gives the same instants.
    kk.at(MON6 - DAY);
    for (const id of ["p-3", "p-7", "p-12"]) {
      expect((await kk.act("ann", id, "pause")).status).toBe(200);
      expect((await kk.act("ann", id, "resume")).status).toBe(200);
    }
    expect(await Promise.all(["p-3", "p-7", "p-12"].map(async (id) => (await kk.pulseOf(id)).nextAt))).toStrictEqual(before);
    await pulses([20], 20);
    expect((await kk.pulseOf("p-20")).nextAt).toBe(MON6 + 15 * MIN);
    expect(await Promise.all(["p-3", "p-7", "p-12"].map(async (id) => (await kk.pulseOf(id)).nextAt))).toStrictEqual(before);
  });
});

describe("RL-65 AC-16 hub_down and fleet_paused records use the shifted instant", { timeout: 60_000 }, () => {
  it("RL-65 AC-16 the hub down across p-7's slot, then the fleet paused at it", async () => {
    // Daily slots (06:00 Paris), so the hub is down across one day only.
    const kk = await pulses([3, 7], 7, { cron: "0 6 * * *", tz: "Europe/Paris" });
    await kk.tickAt(MON6 + DAY + 6 * MIN);
    const down = await slotOf(kk, "p-7", MON6 + 5 * MIN);
    expect(down).toMatchObject({ state: "missed", reason: "hub_down", at: MON6 + 5 * MIN, spreadMs: 5 * MIN });
    expect(await slotOf(kk, "p-7", MON6 + DAY + 5 * MIN)).toMatchObject({ state: "fired", spreadMs: 5 * MIN });
    const paused = await kk.call("root", "POST", "/v1/fleet/pause", { reason: "rl65" });
    expect(paused.status, JSON.stringify(paused.json)).toBe(200);
    await kk.tickAt(MON6 + 2 * DAY + 5 * MIN);
    expect(await slotOf(kk, "p-7", MON6 + 2 * DAY + 5 * MIN)).toMatchObject({ state: "skipped", reason: "fleet_paused", at: MON6 + 2 * DAY + 5 * MIN, spreadMs: 5 * MIN });
  });
});

describe("RL-65 AC-19 an update or an enable between T and T + offset keeps the slot", { timeout: 60_000 }, () => {
  it("RL-65 AC-19 p-7 (T + 5 min) updated with --title at T + 2 min, and p-8 (T + 5 min of its own) paused and resumed at T + 2 min, keep T + 5 min and fire there", async () => {
    // p-7 and p-8 are each the second of their group: 06:00 Paris (p-3, p-7) and 07:00 Paris (p-4, p-8).
    await pulses([3, 7], 3);
    await pulses([4, 8], 4, { cron: "0 7 * * 1", tz: "Europe/Paris" });
    await pulses([7], 7);
    const kk = await pulses([8], 8, { cron: "0 7 * * 1", tz: "Europe/Paris" });
    const T7 = MON6 + HOUR;
    kk.at(MON6 + 2 * MIN);
    expect((await kk.act("ann", "p-7", "update", { title: "renamed" })).status).toBe(200);
    expect((await kk.pulseOf("p-7")).nextAt).toBe(MON6 + 5 * MIN);
    await kk.tickAt(MON6 + 5 * MIN);
    expect(await slotOf(kk, "p-7", MON6 + 5 * MIN)).toMatchObject({ state: "fired" });
    kk.at(T7 + 2 * MIN);
    expect((await kk.act("ann", "p-8", "pause")).status).toBe(200);
    expect((await kk.act("ann", "p-8", "resume")).status).toBe(200);
    expect((await kk.pulseOf("p-8")).nextAt).toBe(T7 + 5 * MIN);
    await kk.tickAt(T7 + 5 * MIN);
    expect(await slotOf(kk, "p-8", T7 + 5 * MIN)).toMatchObject({ state: "fired" });
  });
});

