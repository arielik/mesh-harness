// RL-32 (docs/specs/RL-32.md): the hub side of `run-push`: who may write a pushing profile (AC-02),
// which machine may be offered a run under one (AC-03), the feature and the machine fact (AC-05).
// World: stop-kit's cast (ann owns goals, bob a member with bob-box, root an admin).

import { afterEach, describe, expect, it } from "vitest";
import { cast, goal, messagesOf, type Cast } from "./helpers/stop-kit.ts";
import type { Json } from "./helpers/pulse-kit.ts";

let c: Cast | undefined;
afterEach(async () => {
  await c?.k.stop();
  c = undefined;
});

const LAND = 'extends: read-only+checks\nchecks: ["node scripts/land.mjs *"]\npush: [develop]\n';
const save = (c: Cast, who: string, name: string, text: string) => c.k.call(who, "POST", "/v1/profiles", { name, text });

describe("RL-32 AC-02 only the creator writes a pushing profile", () => {
  it("test_AC02_push_profile_owner", async () => {
    c = await cast();
    const made = await save(c, "bob", "land", LAND);
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    expect(made.json.push).toStrictEqual({ branches: ["develop"], owner: "bob" });
    // An admin may replace other profiles, but not a pushing one, and may not make one push.
    const byAdmin = await save(c, "root", "land", LAND.replace("develop", "main"));
    expect([byAdmin.status, byAdmin.json.code]).toStrictEqual([403, "push-profile-owner"]);
    expect((await save(c, "bob", "plain", "extends: read-only\n")).status).toBe(201);
    const addPush = await save(c, "root", "plain", "extends: read-only\npush: [develop]\n");
    expect([addPush.status, addPush.json.code]).toStrictEqual([403, "push-profile-owner"]);
    // `push: []` gives no push right: an admin may still set it.
    expect((await save(c, "root", "plain", "extends: read-only\npush: []\n")).status).toBe(200);
    expect((await save(c, "root", "plain", "extends: read-only+checks\n")).status).toBe(200);
    expect((await c.k.call("ann", "GET", "/v1/profiles/land")).json.push).toStrictEqual({ branches: ["develop"], owner: "bob" });
    const again = await save(c, "bob", "land", LAND.replace("[develop]", "[develop, release/1]"));
    expect(again.status, JSON.stringify(again.json)).toBe(200);
    expect(again.json.push).toStrictEqual({ branches: ["develop", "release/1"], owner: "bob" });
  });
});

describe("RL-32 AC-03 a pushing run is offered only to its owner's guarded machine", () => {
  it("test_AC03_owner_machine_with_run_push", async () => {
    c = await cast();
    expect((await save(c, "bob", "land", LAND)).status).toBe(201);
    const A = await goal(c, [{ id: "a", mode: "headless", profile: "land" }]);
    const inAnn = await c.k.call("ann", "POST", `/v1/steps/${A}.a/assign`, { to: c.bob.machine });
    expect([inAnn.status, inAnn.json.code]).toStrictEqual([409, "run-push-goal-owner"]);
    const G = await goal(c, [{ id: "a", mode: "headless", profile: "land" }], "bob");
    const assign = (to: string) => c!.k.call("bob", "POST", `/v1/steps/${G}.a/assign`, { to });
    const notOwner = await assign(c.ann.machine);
    expect([notOwner.status, notOwner.json.code]).toStrictEqual([409, "run-push-not-owner"]);
    const older = await assign(c.bob.machine);
    expect([older.status, older.json.code]).toStrictEqual([409, "run-push-unsupported"]);
    c.bob.facts.runPush = true;
    await c.k.sync(c.bob);
    const ok = await assign(c.bob.machine);
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    const offer = (await messagesOf(c, c.bob)).find((m: Json) => m.kind === "offer" && (m.data as Json).step === `${G}.a`);
    expect(((offer?.data as Json).profile as Json).push).toStrictEqual({ branches: ["develop"], owner: "bob" });
  });
});

describe("RL-32 AC-05 feature and machine fact", () => {
  it("test_AC05_healthz_and_fact", async () => {
    c = await cast();
    const h = await c.k.w.call(undefined as never, "GET", "/healthz");
    expect(h.json.features).toContain("run-push");
    c.bob.facts.runPush = true;
    await c.k.sync(c.bob);
    expect((await c.k.w.hubStore.getMachine(c.bob.machine))?.runPush).toBe(true);
    // A sync with `machine` and no runPush (a downgraded daemon) clears it.
    delete c.bob.facts.runPush;
    await c.k.sync(c.bob);
    expect((await c.k.w.hubStore.getMachine(c.bob.machine))?.runPush).toBe(false);
  });
});
