// RL-48 the aide pin on the hub: AC-1 (hub part, SQLite in memory), AC-3, AC-8, AC-12. A World hub
// with two machines of ann and one of bob (and an admin, root); the routes `POST
// /v1/machines/:id/aide` and `POST /v1/machines/:id/aide/release`, the sync reply's `aide`, `GET
// /v1/fleet`, the event `machine.aide_pinned`; the stale case by `last_seen` written in the store.
// Written from docs/specs/RL-48.md only, blind to the implementation. A hub without the routes
// answers 404, so these tests fail (they are never skipped).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { describeEvent } from "../src/hub/service.ts";
import { type Json, World } from "./helpers/world.ts";

const H = 3_600_000;

/** `<YYYY-MM-DD hh:mm>` UTC of a hub clock value (REQ-PIN-3). */
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

interface Login {
  token: string;
  machine: string;
  user: string;
}

let w: World;
let desk: Login; // ann's first machine, nickname `desk`
let lap: Login; // ann's second machine, no nickname (hostname `ann-laptop`)
let bobm: Login;
let root: Login;

async function login(name: string, hostname: string): Promise<Login> {
  const l = await w.login(name, { hostname });
  return { token: l.token, machine: l.machine as string, user: l.user.id };
}

beforeEach(async () => {
  w = new World();
  await w.start(["ann", "bob", "root"], { admins: ["root"] });
  desk = await login("ann", "ann-desk");
  lap = await login("ann", "ann-laptop");
  bobm = await login("bob", "bob-desk");
  root = await login("root", "root-desk");
  const n = await w.call(desk.token, "POST", `/v1/machines/${desk.machine}/name`, { nickname: "desk" });
  expect(n.status, JSON.stringify(n.json)).toBe(200);
});
afterEach(async () => {
  await w.stop();
});

const claim = (who: Login, id: string, take = false) => w.call(who.token, "POST", `/v1/machines/${id}/aide`, { take });
const release = (who: Login, id: string, body?: unknown) => w.call(who.token, "POST", `/v1/machines/${id}/aide/release`, body);
const sync = (who: Login, body: Json = {}) => w.call(who.token, "POST", "/v1/sync", body);
const fleet = async (who: Login): Promise<Json[]> => {
  const r = await w.call(who.token, "GET", "/v1/fleet");
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.machines as Json[];
};
const pinned = async (): Promise<Json[]> => (await w.hubStore.eventsOfTypes(["machine.aide_pinned"])) as Json[];
const extra = async (id: string): Promise<Json> => {
  const r = await w.hubStore.db.get<{ extra: string | null }>("SELECT extra FROM machine WHERE id = ?", id);
  return r?.extra ? JSON.parse(r.extra) : {};
};
const setSeen = (id: string, at: number) => w.hubStore.db.run("UPDATE machine SET last_seen = ? WHERE id = ?", at, id);
const withPin = async (...ids: string[]) => {
  const out: string[] = [];
  for (const id of ids) if ((await extra(id)).aide !== undefined) out.push(id);
  return out;
};

describe("RL-48 AC-1 hub: one holder per person", () => {
  it("test_AC1_claim_gives_the_pin_view", async () => {
    const at = w.clock;
    const r = await claim(desk, desk.machine);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toStrictEqual({ aide: { machine: desk.machine, since: at, name: "desk" } });
    expect(await extra(desk.machine)).toMatchObject({ aide: { since: at } });
  });

  it("test_AC1_the_second_machine_is_refused_aide_elsewhere", async () => {
    const at = w.clock;
    expect((await claim(desk, desk.machine)).status).toBe(200);
    w.clock += 5 * 60_000;
    const r = await claim(lap, lap.machine);
    expect(r.status, JSON.stringify(r.json)).toBe(409);
    expect(r.json.code).toBe("aide-elsewhere");
    expect(r.json.error).toBe(`the aide runs on your machine desk (${desk.machine}) since ${fmt(at)} UTC`);
    expect(r.json.details).toStrictEqual({ machine: desk.machine, since: at, name: "desk" });
    expect(await withPin(desk.machine, lap.machine)).toStrictEqual([desk.machine]);
  });

  it("test_AC1_name_is_the_hostname_without_nickname", async () => {
    const r = await claim(lap, lap.machine);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.aide.name).toBe("ann-laptop");
    const d = await claim(desk, desk.machine);
    expect(d.json.error).toContain("the aide runs on your machine ann-laptop (");
  });

  it("test_AC1_concurrent_claims_give_one_200_and_one_409", async () => {
    const [a, b] = await Promise.all([claim(desk, desk.machine), claim(lap, lap.machine)]);
    expect([a.status, b.status].sort()).toStrictEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.json.code).toBe("aide-elsewhere");
    expect(await withPin(desk.machine, lap.machine)).toHaveLength(1);
    expect(await pinned()).toHaveLength(1);
  });

  it("test_AC1_another_person_has_their_own_pin", async () => {
    expect((await claim(desk, desk.machine)).status).toBe(200);
    const b = await claim(bobm, bobm.machine);
    expect(b.status, JSON.stringify(b.json)).toBe(200);
    expect(b.json.aide.machine).toBe(bobm.machine);
  });
});

describe("RL-48 AC-3 hub: the 24 h rule, the sync reply and the fleet", () => {
  it("test_AC3_sync_reply_and_fleet_show_the_holder", async () => {
    const before = await sync(lap);
    expect(before.status).toBe(200);
    expect(before.json).toHaveProperty("aide", null);
    const at = w.clock;
    expect((await claim(desk, desk.machine)).status).toBe(200);
    const s = await sync(lap);
    expect(s.json.aide).toStrictEqual({ machine: desk.machine, since: at, name: "desk" });
    const ms = await fleet(lap);
    expect(ms.find((m) => m.id === desk.machine)?.aide).toStrictEqual({ since: at });
    expect(ms.find((m) => m.id === lap.machine)).not.toHaveProperty("aide");
    // Bob's sync names no machine of ann.
    expect((await sync(bobm)).json.aide).toBeNull();
  });

  it("test_AC3_stale_holder_25h", async () => {
    expect((await claim(desk, desk.machine)).status).toBe(200);
    await setSeen(desk.machine, w.clock - 25 * H);
    const s = await sync(lap);
    expect(s.status).toBe(200);
    expect(s.json).toHaveProperty("aide", null);
    for (const m of await fleet(lap)) expect(m, m.id).not.toHaveProperty("aide");
    const c = await claim(lap, lap.machine);
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect(c.json.aide).toStrictEqual({ machine: lap.machine, since: w.clock, name: "ann-laptop" });
    expect(await withPin(desk.machine, lap.machine)).toStrictEqual([lap.machine]);
    const ev = await pinned();
    expect(ev).toHaveLength(2);
    expect(ev[1]).toMatchObject({ user: desk.user, payload: { machine: lap.machine, from: desk.machine, cause: "claim" } });
  });

  it("test_AC3_holder_seen_23h_ago_still_holds", async () => {
    expect((await claim(desk, desk.machine)).status).toBe(200);
    await setSeen(desk.machine, w.clock - 23 * H);
    expect((await sync(lap)).json.aide?.machine).toBe(desk.machine);
    const c = await claim(lap, lap.machine);
    expect(c.status, JSON.stringify(c.json)).toBe(409);
    expect(c.json.code).toBe("aide-elsewhere");
    expect(await withPin(desk.machine, lap.machine)).toStrictEqual([desk.machine]);
  });

  it("test_AC3_claim_from_a_machine_not_seen_for_25h_is_a_sign_of_life", async () => {
    // Review RL-48-diff-r1 N1: the claim sets `last_seen` of the caller's own row, so the claim
    // answers the new pin (not null) and a second machine gets 409.
    await setSeen(lap.machine, w.clock - 25 * H);
    const c = await claim(lap, lap.machine);
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect(c.json.aide).toStrictEqual({ machine: lap.machine, since: w.clock, name: "ann-laptop" });
    const seen = await w.hubStore.db.get<{ last_seen: number }>("SELECT last_seen FROM machine WHERE id = ?", lap.machine);
    expect(seen?.last_seen).toBe(w.clock);
    const d = await claim(desk, desk.machine);
    expect(d.status, JSON.stringify(d.json)).toBe(409);
    expect(d.json.code).toBe("aide-elsewhere");
    expect(await withPin(desk.machine, lap.machine)).toStrictEqual([lap.machine]);
  });

  it("test_AC3_claim_for_another_machine_does_not_touch_its_last_seen", async () => {
    // Only the caller's own row gets the sign of life: a release of another machine changes nothing.
    await setSeen(lap.machine, w.clock - 25 * H);
    expect((await release(desk, lap.machine, {})).status).toBe(200);
    const seen = await w.hubStore.db.get<{ last_seen: number }>("SELECT last_seen FROM machine WHERE id = ?", lap.machine);
    expect(seen?.last_seen).toBe(w.clock - 25 * H);
  });

  it("test_AC3_sync_of_the_holder_keeps_it_fresh", async () => {
    expect((await claim(desk, desk.machine)).status).toBe(200);
    w.clock += 20 * H;
    expect((await sync(desk)).status).toBe(200);
    w.clock += 20 * H;
    expect((await sync(lap)).json.aide?.machine).toBe(desk.machine);
  });
});

describe("RL-48 AC-8 hub: route checks", () => {
  it("test_AC8_unknown_machine_404", async () => {
    for (const r of [await claim(desk, "m-ffffffff"), await release(desk, "m-ffffffff", {})]) {
      expect(r.status, JSON.stringify(r.json)).toBe(404);
      expect(r.json).toMatchObject({ code: "machine-unknown", error: "no machine m-ffffffff" });
    }
  });

  it("test_AC8_machine_of_another_user_403_also_for_admin", async () => {
    for (const r of [await claim(desk, bobm.machine), await release(desk, bobm.machine, {}), await claim(root, desk.machine, true), await release(root, desk.machine, {})]) {
      expect(r.status, JSON.stringify(r.json)).toBe(403);
      expect(r.json).toMatchObject({ code: "machine-not-yours", error: "not your machine" });
    }
    expect(await withPin(desk.machine, lap.machine, bobm.machine)).toStrictEqual([]);
  });

  it("test_AC8_bad_bodies_400", async () => {
    const url = `/v1/machines/${desk.machine}/aide`;
    expect((await w.call(desk.token, "POST", url, { take: "yes" })).status).toBe(400);
    expect((await w.call(desk.token, "POST", url, { take: false, extra: 1 })).status).toBe(400);
    expect((await w.call(desk.token, "POST", url, {})).status).toBe(400);
    expect((await release(desk, desk.machine, { take: true })).status).toBe(400);
    expect(await withPin(desk.machine)).toStrictEqual([]);
  });

  it("test_AC8_release_with_no_body_reads_as_empty", async () => {
    const r = await release(desk, desk.machine);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toStrictEqual({ aide: null });
  });

  it("test_AC8_second_claim_by_holder_same_since_no_write_no_event", async () => {
    const at = w.clock;
    expect((await claim(desk, desk.machine)).status).toBe(200);
    const x = await extra(desk.machine);
    w.clock += 60_000;
    const again = await claim(desk, desk.machine);
    expect(again.status).toBe(200);
    expect(again.json.aide).toStrictEqual({ machine: desk.machine, since: at, name: "desk" });
    const move = await claim(desk, desk.machine, true);
    expect(move.status).toBe(200);
    expect(move.json.aide.since).toBe(at);
    expect(await extra(desk.machine)).toStrictEqual(x);
    expect(await pinned()).toHaveLength(1);
  });

  it("test_AC8_move_takes_the_pin_and_emits_take", async () => {
    expect((await claim(desk, desk.machine)).status).toBe(200);
    w.clock += 60_000;
    const m = await claim(lap, lap.machine, true);
    expect(m.status, JSON.stringify(m.json)).toBe(200);
    expect(m.json.aide).toStrictEqual({ machine: lap.machine, since: w.clock, name: "ann-laptop" });
    expect(await withPin(desk.machine, lap.machine)).toStrictEqual([lap.machine]);
    const ev = await pinned();
    expect(ev).toHaveLength(2);
    expect(ev[1]).toMatchObject({ type: "machine.aide_pinned", user: desk.user, payload: { machine: lap.machine, from: desk.machine, cause: "take" } });
  });

  it("test_AC8_release_by_holder_clears_the_pin", async () => {
    expect((await claim(desk, desk.machine)).status).toBe(200);
    const r = await release(desk, desk.machine, {});
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toStrictEqual({ aide: null });
    expect(await withPin(desk.machine, lap.machine)).toStrictEqual([]);
    const ev = await pinned();
    expect(ev).toHaveLength(2);
    expect(ev[0]).toMatchObject({ payload: { machine: desk.machine, from: null, cause: "claim" } });
    expect(ev[1]).toMatchObject({ user: desk.user, payload: { machine: null, from: desk.machine, cause: "release" } });
    expect((await sync(lap)).json.aide).toBeNull();
  });

  it("test_AC8_release_by_another_machine_answers_the_pin_and_writes_nothing", async () => {
    const at = w.clock;
    expect((await claim(desk, desk.machine)).status).toBe(200);
    const r = await release(lap, lap.machine, {});
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toStrictEqual({ aide: { machine: desk.machine, since: at, name: "desk" } });
    expect(await withPin(desk.machine, lap.machine)).toStrictEqual([desk.machine]);
    expect(await pinned()).toHaveLength(1);
  });

  it("test_AC8_pin_write_keeps_the_other_keys_and_sync_and_labels_keep_aide", async () => {
    const facts = { share: "me", accept: ["self"], repos: [{ id: "gitlab.lab/vpc/svc", name: "svc" }], headless: true, remoteStop: true, teamOffers: true };
    const s = await sync(desk, { machine: facts });
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    expect((await w.call(desk.token, "POST", `/v1/machines/${desk.machine}/labels`, { labels: ["gpu"] })).status).toBe(200);
    const before = await extra(desk.machine);
    expect(before).toMatchObject({ labels: ["gpu"], accept: ["self"], remoteStop: true, teamOffers: true });
    expect((await claim(desk, desk.machine)).status).toBe(200);
    const after = await extra(desk.machine);
    const { aide, ...rest } = after;
    expect(aide).toStrictEqual({ since: w.clock });
    expect(rest).toStrictEqual(before);
    // A sync with machine facts and a label change keep `aide`.
    w.clock += 1_000;
    expect((await sync(desk, { machine: { ...facts, repos: [] } })).status).toBe(200);
    expect((await w.call(desk.token, "POST", `/v1/machines/${desk.machine}/labels`, { add: ["perf"] })).status).toBe(200);
    expect((await extra(desk.machine)).aide).toStrictEqual(aide);
    // And a release keeps every other key.
    expect((await release(desk, desk.machine, {})).status).toBe(200);
    const released = await extra(desk.machine);
    expect(released).not.toHaveProperty("aide");
    expect(released).toMatchObject({ labels: ["gpu", "perf"], accept: ["self"], remoteStop: true, teamOffers: true });
  });
});

describe("RL-48 AC-12 describeEvent", () => {
  const hosts = new Map([
    ["m-0000000a", "ann-desk"],
    ["m-0000000b", "ann-laptop"],
  ]);

  it("test_AC12_three_texts", () => {
    expect(describeEvent("machine.aide_pinned", undefined, { machine: "m-0000000a", from: null, cause: "claim" }, hosts)).toBe("pinned the aide to machine ann-desk");
    expect(describeEvent("machine.aide_pinned", undefined, { machine: "m-0000000b", from: "m-0000000a", cause: "take" }, hosts)).toBe("moved the aide from machine ann-desk to ann-laptop");
    expect(describeEvent("machine.aide_pinned", undefined, { machine: null, from: "m-0000000a", cause: "release" }, hosts)).toBe("released the aide pin of machine ann-desk");
  });

  it("test_AC12_claim_over_a_stale_pin_is_a_pin", () => {
    expect(describeEvent("machine.aide_pinned", undefined, { machine: "m-0000000b", from: "m-0000000a", cause: "claim" }, hosts)).toBe("pinned the aide to machine ann-laptop");
  });
});
