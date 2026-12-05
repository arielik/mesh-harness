// RL-31 AC-08 to AC-12: decider suspension: the routes, a suspended decider's record, the
// overrule-share rule and its config, the CLI and the store (docs/specs/RL-31.md, REQ-SUSP-1 to -8).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildHubConfig } from "../src/hub/config.ts";
import { copyHubToPostgres, HubStore } from "../src/store/index.ts";
import { acc, AUDITOR, DAY, dayOf, def, DEPUTY, dis, Dk, fpOf, I1, I2, I3, II1, II2, II3, item, VALIDATE, type Json } from "./helpers/deputy-kit.ts";
import { record } from "./helpers/overlap-kit.ts";
import { PG_URL, PgFixture } from "./helpers/pg.ts";

let v: Dk | undefined;
const dirs: string[] = [];
const pgdb = new PgFixture();
afterEach(async () => {
  await v?.stop();
  v = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function world(hubYaml?: Record<string, unknown>) {
  v = await Dk.start(hubYaml ? { hubYaml } : {});
  await v.pulse("ann");
  return v;
}

const I4 = fpOf("I4");
const II4 = item("I4", { severity: "S4", title: "T-I4" });

describe("RL-31 AC-08 suspend, list and lift", { timeout: 120_000 }, () => {
  it("test_AC08_person_suspension", async () => {
    const v = await world();
    const s = await v.suspend("bob", { key: DEPUTY.key, reason: "kill switch" }, true);
    expect(s.status, JSON.stringify(s.json)).toBe(201);
    expect(s.json.suspension).toMatchObject({ key: DEPUTY.key, by: { kind: "person", user: "bob" }, reason: "kill switch", via: "svc" });
    const ev = await v.ev("decider.suspended");
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ user: "bob", payload: { key: DEPUTY.key, by: "person", reason: "kill switch", via: "svc" } });
    const again = await v.suspend("bob", { key: DEPUTY.key, reason: "x" });
    expect([again.status, again.json.code]).toStrictEqual([409, "already-suspended"]);
    const list = await v.deciders();
    expect(list.suspensions).toHaveLength(1);
    expect(list.suspensions[0]).toMatchObject({ key: DEPUTY.key, by: { kind: "person", user: "bob" } });
    expect(list.rule).toStrictEqual({ share: 0.2, windowDays: 14, minDecisions: 10 });
    const ann = await v.lift("ann", { key: DEPUTY.key, reason: "mine" });
    expect([ann.status, ann.json.code]).toStrictEqual([403, "not-lifter"]);
    const bob = await v.lift("bob", { key: DEPUTY.key, reason: "ok" });
    expect(bob.status, JSON.stringify(bob.json)).toBe(200);
    expect(bob.json.lifted).toMatchObject({ key: DEPUTY.key });
    expect((await v.ev("decider.lifted"))[0]).toMatchObject({ user: "bob", payload: { key: DEPUTY.key, reason: "ok" } });
    const gone = await v.lift("bob", { key: DEPUTY.key, reason: "ok" });
    expect([gone.status, gone.json.code]).toStrictEqual([404, "not-suspended"]);
    expect((await v.deciders()).suspensions).toStrictEqual([]);
    const bad = await v.suspend("bob", { key: "has space", reason: "x" });
    expect(bad.status).toBe(400);
    const noHeader = await v.w.call(v.svc, "POST", "/v1/deciders/suspend", { key: DEPUTY.key, reason: "x" });
    expect(noHeader.status).toBe(400);
  });

  it("test_AC08_rule_suspension_lift_rights", async () => {
    const v = await world();
    const rule = { key: DEPUTY.key, hash: DEPUTY.hash, by: { kind: "rule" as const, decisions: 10, overruled: 3, windowDays: 14 }, reason: "overruled 3 of 10 decisions in 14 days", at: v.w.clock };
    await v.w.hubStore.saveDeciderSuspension(rule);
    const bob = await v.lift("bob", { key: DEPUTY.key, hash: DEPUTY.hash, reason: "ok" });
    expect([bob.status, bob.json.code]).toStrictEqual([403, "not-lifter"]);
    const carol = await v.lift("carol", { key: DEPUTY.key, hash: DEPUTY.hash, reason: "reviewed" }, true);
    expect(carol.status, JSON.stringify(carol.json)).toBe(200);
    await v.w.hubStore.saveDeciderSuspension(rule);
    const root = await v.lift("root", { key: DEPUTY.key, hash: DEPUTY.hash, reason: "reviewed" });
    expect(root.status, JSON.stringify(root.json)).toBe(200);
  });
});

describe("RL-31 AC-09 a suspended decider's record", { timeout: 120_000 }, () => {
  it("test_AC09_stored_and_applies_nothing", async () => {
    const v = await world();
    const R = await v.run();
    expect((await v.suspend("bob", { key: DEPUTY.key, reason: "kill switch" })).status).toBe(201);
    const res = await v.deputy(R, [acc(I1), def(I2, dayOf(v.w.clock, 3))]);
    expect(res.applied).toBe(0);
    expect(res.ignored).toStrictEqual([
      { fingerprint: I1, reason: `decider ${DEPUTY.key} is suspended` },
      { fingerprint: I2, reason: `decider ${DEPUTY.key} is suspended` },
    ]);
    const rec = (await v.ev("review.recorded", (e) => e.step === R.DE))[0] as Json;
    expect(rec.payload.suspended).toBe(true);
    expect((await v.item(I1)).state).toBe("confirmed");
    expect((await v.item(I2)).state).toBe("confirmed");
    expect((await v.step(R.DE)).state).toBe("done");
    expect(await v.openSet(R.RV)).toStrictEqual([I1, I2, I3].sort());
    const recs = await v.k.r.call(v.ann, "GET", `/v1/steps/${R.DE}/reviews`);
    expect(recs.json.reviews).toHaveLength(1);
  });

  it("test_AC09_other_hash_and_raising_record", async () => {
    const v = await world();
    expect((await v.suspend("bob", { key: DEPUTY.key, hash: "eeee5555".repeat(8), reason: "an older hash" })).status).toBe(201);
    expect((await v.suspend("bob", { key: AUDITOR.key, reason: "the auditor too" })).status).toBe(201);
    const R = await v.run();
    expect((await v.items()).map((x) => x.state)).toStrictEqual(["confirmed", "confirmed", "confirmed"]);
    const res = await v.deputy(R, [acc(I1)]);
    expect(res.applied).toBe(1);
    expect(res.ignored).toStrictEqual([]);
    const rec = (await v.ev("review.recorded", (e) => e.step === R.DE))[0] as Json;
    expect(rec.payload.suspended).toBeUndefined();
  });
});

describe("RL-31 AC-10 the overrule-share rule", { timeout: 180_000 }, () => {
  const RULE = { decider_suspend: { share: 0.3, window: "7d", min_decisions: 4 } };

  it("test_AC10_trips_at_the_share", async () => {
    const v = await world(RULE);
    const R = await v.run("p-1", { items: [II1, II2, II3, II4], confirm: [I1, I2, I3, I4] });
    await v.deputy(R, [acc(I1), acc(I2), dis(I3), dis(I4)]);
    const one = await v.overruleOk("ann", R.DE, { fingerprint: I1, reason: "no" });
    expect(one.suspended).toBeUndefined();
    expect((await v.deciders()).suspensions).toStrictEqual([]);
    const two = await v.overruleOk("ann", R.DE, { fingerprint: I3, reason: "no" });
    expect(two.suspended).toMatchObject({ key: DEPUTY.key, hash: DEPUTY.hash, by: { kind: "rule", decisions: 4, overruled: 2, windowDays: 7 }, reason: "overruled 2 of 4 decisions in 7 days" });
    const ev = await v.ev("decider.suspended");
    expect(ev.map((e) => e.payload)).toStrictEqual([{ key: DEPUTY.key, hash: DEPUTY.hash, by: "rule", reason: "overruled 2 of 4 decisions in 7 days", decisions: 4, overruled: 2, windowDays: 7 }]);
    expect((await v.deciders()).rule).toStrictEqual({ share: 0.3, windowDays: 7, minDecisions: 4 });
  });

  it("test_AC10_window_trial_and_no_hash", async () => {
    const v = await world(RULE);
    // Old decisions (more than 7 days ago) do not count.
    const R = await v.run("p-1", { items: [II1, II2, II3, II4], confirm: [I1, I2, I3, I4] });
    await v.deputy(R, [acc(I1), acc(I2), acc(I3), acc(I4)]);
    v.tick(8 * DAY);
    await v.overruleOk("ann", R.DE, { fingerprint: I1, reason: "no" });
    await v.overruleOk("ann", R.DE, { fingerprint: I2, reason: "no" });
    expect((await v.deciders()).suspensions).toStrictEqual([]);
    // A trial goal: its decisions do not count and an overrule in it never trips the rule.
    const tr = await v.pk.act("ann", "p-1", "fire", { trial: true });
    expect(tr.status, JSON.stringify(tr.json)).toBe(201);
    const G = tr.json.slot.goal as string;
    const I5 = fpOf("I5");
    const I6 = fpOf("I6");
    const I7 = fpOf("I7");
    const I8 = fpOf("I8");
    const trialItems = ["I5", "I6", "I7", "I8"].map((r) => item(r, { severity: "S3" }));
    await record(v.k, `${G}.audit`, { items: [II1, II2, II3, II4, ...trialItems], agent: AUDITOR });
    await record(v.k, `${G}.validate`, { dispositions: [I5, I6, I7, I8].map((f) => ({ fingerprint: f, disposition: "confirmed", reason: "real" })), agent: VALIDATE });
    await record(v.k, `${G}.deputy`, { dispositions: [I5, I6, I7, I8].map((f) => dis(f)), agent: DEPUTY });
    for (const f of [I5, I6, I7]) await v.overruleOk("ann", `${G}.deputy`, { fingerprint: f, reason: "no" });
    expect((await v.deciders()).suspensions).toStrictEqual([]);
    // A decider without a hash never trips it.
    const R3 = await v.run("p-1", { items: [II1, II2, II3, II4, item("J1"), item("J2"), item("J3"), item("J4")], confirm: [fpOf("J1"), fpOf("J2"), fpOf("J3"), fpOf("J4")] });
    await v.deputy(R3, ["J1", "J2", "J3", "J4"].map((r) => dis(fpOf(r))), { key: DEPUTY.key });
    for (const r of ["J1", "J2", "J3"]) await v.overruleOk("ann", R3.DE, { fingerprint: fpOf(r), reason: "no" });
    expect((await v.deciders()).suspensions).toStrictEqual([]);
  });

  it("test_AC10_off_defaults_invalid_and_the_filer", async () => {
    const off = await world({ decider_suspend: false });
    expect((await off.deciders()).rule).toBeNull();
    const R = await off.run("p-1", { items: [II1], confirm: [I1] });
    await off.deputy(R, [dis(I1)]);
    expect((await off.overruleOk("ann", R.DE, { fingerprint: I1, reason: "no" })).suspended).toBeUndefined();
    await off.stop();
    v = undefined;
    const base = { listen: "127.0.0.1:0", db: ":memory:" };
    const cfg = (x: unknown) => buildHubConfig({ ...base, decider_suspend: x }, { baseDir: "/", env: {} }).deciderSuspend;
    expect(buildHubConfig(base, { baseDir: "/", env: {} }).deciderSuspend).toStrictEqual({ share: 0.2, windowMs: 14 * DAY, minDecisions: 10 });
    expect(cfg(null)).toStrictEqual({ share: 0.2, windowMs: 14 * DAY, minDecisions: 10 });
    expect(cfg(false)).toBeUndefined();
    expect(cfg({ share: 0.5 })).toStrictEqual({ share: 0.5, windowMs: 14 * DAY, minDecisions: 10 });
    expect(() => cfg({ share: 0 })).toThrow();
    expect(() => cfg({ window: "100d" })).toThrow();
    expect(() => cfg({ min_decisions: 0 })).toThrow();
    // The overrule counts toward the deputy only, never the filer that filed the item after it.
    const w = await world({ decider_suspend: { share: 1, window: "7d", min_decisions: 1 } });
    const R2 = await w.run("p-1", { items: [II1, II2, II3], confirm: [I1, I2, I3] });
    await w.deputy(R2, [acc(I1)]);
    await w.decide(R2, [dis(I2), dis(I3)]);
    await w.file(R2, [I1]);
    const o = await w.overruleOk("ann", R2.DE, { fingerprint: I1, disposition: "dismissed", reason: "no" });
    expect(o.suspended).toMatchObject({ key: DEPUTY.key, hash: DEPUTY.hash });
    expect((await w.deciders()).suspensions.map((s: Json) => s.key)).toStrictEqual([DEPUTY.key]);
  });
});

describe("RL-31 AC-11 mesh decider", { timeout: 120_000 }, () => {
  it("test_AC11_cli", async () => {
    const v = await world();
    const s = await v.k.r.cli(v.ann, ["decider", "suspend", DEPUTY.key, "--reason", "kill switch"]);
    expect(s.code, s.err).toBe(0);
    expect(s.out).toContain(DEPUTY.key);
    expect(s.out).toContain("kill switch");
    const l = await v.k.r.cli(v.ann, ["decider", "list"]);
    expect(l.code, l.err).toBe(0);
    const lines = l.out.split("\n");
    expect(lines[0]).toMatch(new RegExp(`^${DEPUTY.key} \\* person ann \\d{4}-\\d{2}-\\d{2} kill switch$`));
    expect(lines.at(-1)).toBe("rule: share 0.2 over 14 days, at least 10 decisions");
    const again = await v.k.r.cli(v.ann, ["decider", "suspend", DEPUTY.key, "--reason", "x"]);
    expect(again.code).toBe(1);
    expect(again.err).toContain("already suspended");
    const noReason = await v.k.r.cli(v.ann, ["decider", "lift", DEPUTY.key]);
    expect(noReason.code).toBe(2);
    expect(noReason.err).toContain("usage: mesh decider");
    const noKey = await v.k.r.cli(v.ann, ["decider", "suspend", "--reason", "x"]);
    expect(noKey.code).toBe(2);
    const lift = await v.k.r.cli(v.ann, ["decider", "lift", DEPUTY.key, "--reason", "ok"]);
    expect(lift.code, lift.err).toBe(0);
    expect((await v.k.r.cli(v.ann, ["decider", "list"])).out.split("\n")).toStrictEqual(["rule: share 0.2 over 14 days, at least 10 decisions"]);
  });
});

describe("RL-31 AC-12 suspensions in the store", { timeout: 60_000 }, () => {
  function file(): string {
    const d = mkdtempSync(join(tmpdir(), "mesh-rl31-"));
    dirs.push(d);
    return join(d, "hub.db");
  }
  const A = { key: DEPUTY.key, hash: DEPUTY.hash, by: { kind: "rule" as const, decisions: 10, overruled: 2, windowDays: 14 }, reason: "r", at: 5 };
  const B = { key: DEPUTY.key, by: { kind: "person" as const, user: "bob" }, reason: "kill", at: 6, via: "svc" };

  it("test_AC12_sqlite_restart_and_keys", async () => {
    expect(HubStore.SCHEMA_VERSION).toBe(15);
    const path = file();
    const s = await HubStore.open(path);
    await s.saveDeciderSuspension(A);
    await s.saveDeciderSuspension(B);
    await s.close();
    const t = await HubStore.open(path);
    try {
      expect(await t.listDeciderSuspensions()).toStrictEqual([B, A]);
      await t.deleteDeciderSuspension(DEPUTY.key, undefined);
      expect(await t.listDeciderSuspensions()).toStrictEqual([A]);
    } finally {
      await t.close();
    }
    const raw = await import("node:sqlite");
    const db = new raw.DatabaseSync(path);
    const keys = (db.prepare("SELECT k FROM hub_state ORDER BY k").all() as { k: string }[]).map((r) => r.k);
    db.close();
    expect(keys).toStrictEqual([`decider:${DEPUTY.key} ${DEPUTY.hash}`]);
    for (const k of keys) expect(k.includes("\u0000")).toBe(false);
  });

  it.skipIf(!PG_URL)("test_AC12_postgres_copy", async () => {
    const path = file();
    const s = await HubStore.open(path);
    await s.saveDeciderSuspension(A);
    await s.saveDeciderSuspension(B);
    await s.close();
    const url = await pgdb.fresh();
    await copyHubToPostgres(path, url);
    const pg = await HubStore.open(url);
    try {
      expect(await pg.schemaVersion()).toBe(15);
      expect(await pg.listDeciderSuspensions()).toStrictEqual([B, A]);
    } finally {
      await pg.close();
    }
  });
});
