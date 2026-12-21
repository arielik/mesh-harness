// RL-64 AC-7 to AC-13 and the hub half of AC-15 (REQ-NYV-8 to REQ-NYV-14, REQ-NYV-16): snooze a Needs-you
// item on the hub. Written from the contract of docs/specs/RL-64.md, Part C. Items by key, events by type.

import { afterEach, describe, expect, it } from "vitest";
import { Ak, attentionWorld, HOUR, NOW } from "./helpers/attention-kit.ts";
import type { Json } from "./helpers/world.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HUB_FEATURES, hubOpenApi } from "../src/protocol/index.ts";

const DAY = 24 * HOUR;
let k: Ak | undefined;
afterEach(async () => {
  await k?.stop();
  k = undefined;
});

const snooze = (ak: Ak, who: string, key: string, until: number, headers: Record<string, string> = {}) => ak.call(who, "POST", "/v1/attention/snooze", { key, until }, headers);
const unsnooze = (ak: Ak, who: string, key: string) => ak.call(who, "POST", "/v1/attention/unsnooze", { key });
const personal = async (ak: Ak, who: string, q = ""): Promise<Json> => {
  const r = await ak.call(who, "GET", `/v1/attention${q}`);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json;
};
const team = async (ak: Ak, q = ""): Promise<Json> => {
  const r = await ak.call("root", "GET", `/v1/attention?team=1${q}`);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json;
};
const keys = (list: Json[]): string[] => list.map((i) => String(i.key));

/** ann owns G with a failed step `a` and a parked step `b`. */
async function failedWorld(): Promise<{ ak: Ak; G: string }> {
  const ak = await Ak.start(NOW);
  k = ak;
  const G = await ak.goal("ann", [{ id: "a" }, { id: "b" }]);
  await ak.patch(`${G}.a`, { state: "failed", outcome: "fail", summary: "tests failed", updatedAt: NOW - HOUR });
  await ak.patch(`${G}.b`, { state: "parked", parkedReason: "round cap (3)", parkedAt: NOW - HOUR, updatedAt: NOW - HOUR });
  return { ak, G };
}

describe("RL-64 snooze a Needs-you item", () => {
  it("RL-64 AC-7 the owner snoozes a failed step: every form leaves it out and counts it", async () => {
    const { ak, G } = await failedWorld();
    const key = `failed:${G}:${G}.a:-`;
    expect(keys((await personal(ak, "ann")).attention)).toContain(key);
    const res = await snooze(ak, "ann", key, NOW + HOUR);
    expect(res).toStrictEqual({ status: 200, json: { key, subject: `failed:${G}.a`, snoozedUntil: NOW + HOUR, snoozedBy: "ann" } });
    const p = await personal(ak, "ann");
    expect(keys(p.attention)).not.toContain(key);
    expect(keys(p.attention)).toContain(`parked:${G}:${G}.b:-`);
    expect(p.snoozed).toBe(1);
    const t = await team(ak);
    expect(keys(t.items)).not.toContain(key);
    expect(t.snoozed).toBe(1);
    const live = await ak.call("ann", "GET", "/v1/live");
    expect(keys(live.json.attention)).not.toContain(key);
    expect(live.json.snoozed).toBe(1);
    const evs = await ak.events("attention.snoozed");
    expect(evs.map((e) => [e.user, e.payload])).toStrictEqual([["ann", { key, subject: `failed:${G}.a`, until: NOW + HOUR }]]);
  });

  it("RL-64 AC-8 a team key hides the personal item, a personal key the team item", async () => {
    const ak = await Ak.start(NOW);
    k = ak;
    const G = await ak.goal("ann", [], "plan goal");
    expect((await ak.plan("ann", G, [{ id: "a" }], false)).status).toBe(201);
    await ak.session("ann", "s-ny-0001", { state: "needs_you", needs: "permission", stateSince: NOW - HOUR, lastStopAt: NOW - HOUR, lastEventAt: NOW - HOUR });
    expect(keys((await personal(ak, "ann")).attention)).toEqual(expect.arrayContaining([`approval:${G}:-:-`, "needs_you:-:-:s-ny-0001"]));
    expect(keys((await team(ak)).items)).toEqual(expect.arrayContaining([`plan:${G}:-:-`, "needs-you-session:-:-:s-ny-0001"]));
    expect((await snooze(ak, "ann", `plan:${G}:-:-`, NOW + HOUR)).json.subject).toBe(`plan:${G}`);
    expect(keys((await personal(ak, "ann")).attention)).not.toContain(`approval:${G}:-:-`);
    expect((await snooze(ak, "ann", "needs_you:-:-:s-ny-0001", NOW + HOUR)).json.subject).toBe("session:s-ny-0001");
    const t = await team(ak);
    expect(keys(t.items)).not.toContain("needs-you-session:-:-:s-ny-0001");
    expect(keys(t.items)).not.toContain(`plan:${G}:-:-`);
    expect(t.snoozed).toBe(2);
    expect((await personal(ak, "ann")).attention).toHaveLength(0);
  });

  it("RL-64 AC-9 snoozed=include lists snoozed items with until and by; another value is refused", async () => {
    const { ak, G } = await failedWorld();
    const key = `failed:${G}:${G}.a:-`;
    expect((await snooze(ak, "ann", key, NOW + 2 * HOUR)).status).toBe(200);
    const p = (await personal(ak, "ann", "?snoozed=include")).attention as Json[];
    expect(p.find((i) => i.key === key)).toMatchObject({ snoozedUntil: NOW + 2 * HOUR, snoozedBy: "ann" });
    expect(p.find((i) => i.key === `parked:${G}:${G}.b:-`)).not.toHaveProperty("snoozedUntil");
    const t = (await team(ak, "&snoozed=include")).items as Json[];
    expect(t.find((i) => i.key === key)).toMatchObject({ snoozedUntil: NOW + 2 * HOUR, snoozedBy: "ann" });
    for (const path of ["/v1/attention?snoozed=bogus", "/v1/attention?team=1&snoozed=bogus", "/v1/live?snoozed=bogus"]) {
      const r = await ak.call("root", "GET", path);
      expect([r.status, r.json.code], path).toStrictEqual([400, "bad-query"]);
    }
  });

  it("RL-64 AC-10 a snooze whose until has passed hides nothing", async () => {
    const { ak, G } = await failedWorld();
    const key = `failed:${G}:${G}.a:-`;
    expect((await snooze(ak, "ann", key, NOW + HOUR)).status).toBe(200);
    ak.w.clock = NOW + HOUR;
    const p = await personal(ak, "ann");
    expect(keys(p.attention)).toContain(key);
    expect(p.snoozed).toBe(0);
    const t = await team(ak);
    expect(keys(t.items)).toContain(key);
    expect(t.snoozed).toBe(0);
  });

  it("RL-64 AC-11 unsnooze ends the snooze at once; a second one writes nothing", async () => {
    const { ak, G } = await failedWorld();
    const key = `failed:${G}:${G}.a:-`;
    expect((await snooze(ak, "ann", key, NOW + HOUR)).status).toBe(200);
    expect(await unsnooze(ak, "ann", key)).toStrictEqual({ status: 200, json: { key, subject: `failed:${G}.a`, snoozedUntil: null } });
    expect(keys((await personal(ak, "ann")).attention)).toContain(key);
    expect(keys((await team(ak)).items)).toContain(key);
    expect(await ak.events("attention.unsnoozed")).toHaveLength(1);
    expect((await ak.events("attention.unsnoozed"))[0]?.payload).toStrictEqual({ key, subject: `failed:${G}.a` });
    expect(await unsnooze(ak, "ann", key)).toStrictEqual({ status: 200, json: { key, subject: `failed:${G}.a`, snoozedUntil: null } });
    expect(await ak.events("attention.unsnoozed")).toHaveLength(1);
  });

  it("RL-64 AC-12 refusals write nothing; who may snooze", async () => {
    const a = await attentionWorld();
    const ak = a.k;
    k = ak;
    const B = await ak.goal("bob", [{ id: "x" }], "bob goal");
    await ak.patch(`${B}.x`, { state: "failed", outcome: "fail", summary: "boom", updatedAt: NOW - HOUR });
    const fail = `failed:${a.G2}:${a.G2}.fail:-`;
    const bad = async (who: string, key: string, until: number, code: string, status: number) => {
      const r = await snooze(ak, who, key, until);
      expect([r.status, r.json.code], `${who} ${key} ${until}`).toStrictEqual([status, code]);
    };
    await bad("ann", `failed::${a.G2}.fail:-`, NOW + HOUR, "bad-key", 400);
    await bad("ann", fail, NOW - 1, "bad-until", 400);
    await bad("ann", fail, NOW, "bad-until", 400);
    await bad("ann", fail, NOW + 31 * DAY, "bad-until", 400);
    // bob's failed step is listed only to bob (and to admins in the team form).
    await bad("ann", `failed:${B}:${B}.x:-`, NOW + HOUR, "attention-unknown", 404);
    // A ready-unclaimed item waits on nobody: a member may not snooze it.
    const ready = `ready-unclaimed:${a.G2}:${a.G2}.impl:-`;
    expect(keys((await team(ak)).items)).toContain(ready);
    await bad("ann", ready, NOW + HOUR, "attention-unknown", 404);
    expect(await ak.events("attention.snoozed")).toHaveLength(0);
    expect(keys((await personal(ak, "ann")).attention)).toContain(fail);
    // An admin snoozes bob's item through its team key; up to 30 days is fine.
    expect((await snooze(ak, "root", `failed:${B}:${B}.x:-`, NOW + 30 * DAY)).status).toBe(200);
    expect(keys((await personal(ak, "bob")).attention)).not.toContain(`failed:${B}:${B}.x:-`);
    // The who of a missed slot (bob, P2's owner) snoozes it by its team key, whose slot is an ISO time.
    const missed = ((await team(ak)).items as Json[]).find((i) => i.kind === "slot-missed");
    expect(String(missed?.key)).toMatch(/^slot-missed:p-\d+:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z:-$/);
    expect((await snooze(ak, "bob", String(missed?.key), NOW + HOUR)).status).toBe(200);
    expect(keys((await team(ak)).items)).not.toContain(String(missed?.key));
    expect(await ak.events("attention.snoozed")).toHaveLength(2);
  });

  it("RL-64 AC-13 a service snoozes for the owner, once per idempotency key", async () => {
    const { ak, G } = await failedWorld();
    const key = `failed:${G}:${G}.a:-`;
    const none = await ak.as(undefined, "POST", "/v1/attention/snooze", { key, until: NOW + HOUR });
    expect([none.status, none.json.code]).toStrictEqual([400, "on-behalf-of-required"]);
    // Act-for keeps no admin role on these routes (MESH-OQ-AIOPS-12): a service acting for root may not snooze ann's item.
    const admin = await ak.as("root", "POST", "/v1/attention/snooze", { key, until: NOW + HOUR });
    expect([admin.status, admin.json.code]).toStrictEqual([404, "attention-unknown"]);
    const send = () => ak.as("ann", "POST", "/v1/attention/snooze", { key, until: NOW + HOUR }, ak.svc, { "idempotency-key": "snz-1" });
    const first = await send();
    expect(first).toStrictEqual({ status: 200, json: { key, subject: `failed:${G}.a`, snoozedUntil: NOW + HOUR, snoozedBy: "ann" } });
    ak.w.clock = NOW + 1000;
    expect(await send()).toStrictEqual(first);
    const evs = await ak.events("attention.snoozed");
    expect(evs.map((e) => [e.user, e.payload])).toStrictEqual([["ann", { key, subject: `failed:${G}.a`, until: NOW + HOUR, via: "svc" }]]);
    const un = await ak.as("ann", "POST", "/v1/attention/unsnooze", { key });
    expect(un.status).toBe(200);
    expect((await ak.events("attention.unsnoozed"))[0]?.payload).toStrictEqual({ key, subject: `failed:${G}.a`, via: "svc" });
  });

  it("RL-64 AC-15 /healthz lists attention-snooze", async () => {
    const ak = await Ak.start(NOW);
    k = ak;
    expect(HUB_FEATURES).toContain("attention-snooze");
    expect((await ak.call("ann", "GET", "/healthz")).json.features).toContain("attention-snooze");
    expect((await ak.call("ann", "GET", "/health")).json.features).toContain("attention-snooze");
  });

  it("RL-64 AC-15 events.md lists both events; the hub API document has the routes and the snoozed query", () => {
    const root = join(import.meta.dirname, "..");
    const events = readFileSync(join(root, "docs/events.md"), "utf8");
    for (const t of ["attention.snoozed", "attention.unsnoozed"]) expect(events).toMatch(new RegExp(`^\\| \`${t.replace(".", "\\.")}\` \\|`, "m"));
    for (const doc of [hubOpenApi(), JSON.parse(readFileSync(join(root, "schemas/hub-api.openapi.json"), "utf8"))] as { paths: Record<string, Record<string, { parameters?: { name: string }[] }>> }[]) {
      for (const path of ["/v1/attention/snooze", "/v1/attention/unsnooze"]) expect(doc.paths[path]?.post, path).toBeDefined();
      for (const path of ["/v1/attention", "/v1/live"]) expect((doc.paths[path]?.get?.parameters ?? []).map((p) => p.name), path).toContain("snoozed");
      expect(JSON.stringify(doc)).toContain("snoozedUntil");
    }
  });
});
