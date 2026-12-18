// RL-54 World tests of the hub's run record, `POST /v1/steps/:id/activity` (AC-2, REQ-WATCH-2) and
// `GET /v1/steps/:id/activity` (AC-3, REQ-WATCH-3). Written from docs/specs/RL-54.md only.

import { afterEach, describe, expect, it } from "vitest";
import { Relay } from "./helpers/relay-kit.ts";
import type { Json } from "./helpers/world.ts";

const MIN = 60_000;
const DAY = 86_400_000;
const glpat = "glp" + "at-" + "abcdefghijklmnopqrst";

type Login = { token: string; machine: string; user: { id: string } };

class Kit {
  r!: Relay;
  ann!: Login;
  ann2!: Login;
  bob!: Login;
  carl!: Login;
  root!: Login;
  static async start(): Promise<Kit> {
    const k = new Kit();
    k.r = await Relay.start(["ann", "bob", "carl", "root"], { admins: ["root"] });
    const login = async (n: string, host: string) => (await k.r.w.login(n, { hostname: host })) as unknown as Login;
    k.ann = await login("ann", "ann-m");
    k.ann2 = await login("ann", "ann-m2");
    k.bob = await login("bob", "bob-m");
    k.carl = await login("carl", "carl-m");
    k.root = await login("root", "root-m");
    return k;
  }
  get clock(): number {
    return this.r.w.clock;
  }
  set clock(v: number) {
    this.r.w.clock = v;
  }
  /** A goal of ann with one step, claimed by ann's machine M; returns the step id. */
  async claimed(id = "run"): Promise<{ G: string; step: string }> {
    const G = await this.r.goal(this.ann.token, [{ id }]);
    const step = `${G}.${id}`;
    const c = await this.r.act(this.ann.token, step, "claim", {});
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    return { G, step };
  }
  report(token: string, step: string, state: "started" | "finished", runId: string) {
    return this.r.act(token, step, "run", { state, runId });
  }
  async started(token: string, step: string, runId: string): Promise<void> {
    const res = await this.report(token, step, "started", runId);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
  }
  push(token: string, step: string, runId: string, entries: Json[]) {
    return this.r.call(token, "POST", `/v1/steps/${step}/activity`, { runId, entries });
  }
  read(token: string, step: string, q = "", headers: Record<string, string> = {}) {
    return this.r.w.call(token, "GET", `/v1/steps/${step}/activity${q}`, undefined, headers);
  }
  async readOk(token: string, step: string, q = ""): Promise<Json> {
    const res = await this.read(token, step, q);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    return res.json;
  }
}

const entries = (from: number, n: number, text = (i: number) => `line ${i}`): Json[] =>
  Array.from({ length: n }, (_, i) => ({ seq: from + i, at: 1_000 + i, kind: "text", text: text(from + i) }));

let k: Kit | undefined;
afterEach(async () => {
  await k?.r.stop();
  k = undefined;
});

describe("RL-watch AC-2 push", { timeout: 120_000 }, () => {
  it("RL-watch AC-2 r1 N1 only the run's machine, the holder or an admin ends a run", async () => {
    k = await Kit.start();
    const { step } = await k.claimed();
    await k.started(k.ann.token, step, "r1");
    const bob = await k.report(k.bob.token, step, "finished", "r1");
    expect(bob.status, JSON.stringify(bob.json)).toBe(403);
    expect((await k.readOk(k.ann.token, step)).state).toBe("running");
    expect((await k.push(k.ann.token, step, "r1", entries(1, 1))).json).toStrictEqual({ stored: 1 });
    expect((await k.report(k.ann.token, step, "finished", "r1")).status).toBe(200);
    expect((await k.readOk(k.ann.token, step)).state).toBe("ended");
  });

  it("RL-watch AC-2 run record, push checks, dedupe, grace, redaction, cap", async () => {
    k = await Kit.start();
    const { step } = await k.claimed();
    await k.started(k.ann.token, step, "r1");
    const first = await k.push(k.ann.token, step, "r1", entries(1, 3));
    expect(first.status, JSON.stringify(first.json)).toBe(200);
    expect(first.json).toStrictEqual({ stored: 3 });
    expect((await k.push(k.ann.token, step, "r1", entries(1, 3))).json).toStrictEqual({ stored: 0 });
    expect((await k.push(k.ann2.token, step, "r1", entries(4, 1))).status).toBe(403);

    // A newer run of the step: the older runId is 409.
    k.clock += 1_000;
    await k.started(k.ann.token, step, "r2");
    expect((await k.push(k.ann.token, step, "r1", entries(4, 1))).status).toBe(409);
    // A retried `started` of r2 from another machine changes nothing.
    const before = await k.readOk(k.ann.token, step);
    k.clock += 1_000;
    await k.started(k.ann2.token, step, "r2");
    const after = await k.readOk(k.ann.token, step);
    expect(after.machine).toBe(k.ann.machine);
    expect(after.runId).toBe("r2");
    expect(before.machine).toBe(k.ann.machine);
    expect((await k.push(k.ann.token, step, "r2", entries(1, 1))).json).toStrictEqual({ stored: 1 });
    expect((await k.push(k.ann2.token, step, "r2", entries(2, 1))).status).toBe(403);

    // A run reported with a person's token (no machine): read served, every push 403.
    const web = (await k.r.w.hub.svc.tokens.issue("web", k.ann.user.id, k.clock)).token;
    const s2 = await k.claimed("web");
    await k.started(web, s2.step, "rw");
    const rw = await k.readOk(k.ann.token, s2.step);
    expect(rw.machine).toBeNull();
    expect(rw.state).toBe("running");
    for (const t of [web, k.ann.token]) expect((await k.push(t, s2.step, "rw", entries(1, 1))).status).toBe(403);

    expect((await k.push(k.ann.token, "G999.nope", "r1", entries(1, 1))).status).toBe(404);
    expect((await k.push(k.ann.token, step, "r2", entries(10, 101))).status).toBe(400);

    // The step's mesh_done does not end the run's pushes; nor does a park.
    const s3 = await k.claimed("done");
    await k.started(k.ann.token, s3.step, "rd");
    const done = await k.r.act(k.ann.token, s3.step, "done", { outcome: "done", summary: "ok" });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect((await k.push(k.ann.token, s3.step, "rd", entries(1, 1))).json).toStrictEqual({ stored: 1 });
    const s4 = await k.claimed("park");
    await k.started(k.ann.token, s4.step, "rp");
    const park = await k.r.act(k.ann.token, s4.step, "park", { reason: "hold" });
    expect(park.status, JSON.stringify(park.json)).toBe(200);
    expect((await k.push(k.ann.token, s4.step, "rp", entries(1, 1))).json).toStrictEqual({ stored: 1 });

    // Up to 60 s after `finished`.
    const f = await k.report(k.ann.token, s3.step, "finished", "rd");
    expect(f.status, JSON.stringify(f.json)).toBe(200);
    k.clock += 30_000;
    expect((await k.push(k.ann.token, s3.step, "rd", entries(2, 1))).json).toStrictEqual({ stored: 1 });
    k.clock += 31_000;
    const late = await k.push(k.ann.token, s3.step, "rd", entries(3, 1));
    expect(late.status).toBe(403);
    expect(late.json.error).toContain("run ended");

    // The hub redacts again.
    expect((await k.push(k.ann.token, step, "r2", [{ seq: 2, at: 1, kind: "text", text: `token ${glpat} used` }])).json).toStrictEqual({ stored: 1 });
    const red = await k.readOk(k.ann.token, step);
    expect(JSON.stringify(red.entries)).not.toContain(glpat);
    expect(red.entries.at(-1).text).toBe("token [REDACTED] used");

    // 505 entries: the newest 500 are kept, 5 dropped.
    const s5 = await k.claimed("cap");
    await k.started(k.ann.token, s5.step, "rc");
    for (let i = 0; i < 5; i++) expect((await k.push(k.ann.token, s5.step, "rc", entries(1 + i * 100, 100))).json).toStrictEqual({ stored: 100 });
    expect((await k.push(k.ann.token, s5.step, "rc", entries(501, 5))).json).toStrictEqual({ stored: 5 });
    const cap = await k.readOk(k.ann.token, s5.step, "?limit=500");
    expect(cap.dropped).toBe(5);
    expect(cap.entries).toHaveLength(500);
    expect(cap.entries[0].seq).toBe(6);
    expect(cap.next).toBe(505);
  });

  it("RL-watch AC-2 tick prunes runs finished retention_days + 1 ago", async () => {
    k = await Kit.start();
    const old = await k.claimed("old");
    await k.started(k.ann.token, old.step, "ro");
    await k.push(k.ann.token, old.step, "ro", entries(1, 2));
    expect((await k.report(k.ann.token, old.step, "finished", "ro")).status).toBe(200);
    k.clock += 7 * DAY;
    const young = await k.claimed("young");
    await k.started(k.ann.token, young.step, "ry");
    await k.push(k.ann.token, young.step, "ry", entries(1, 2));
    expect((await k.report(k.ann.token, young.step, "finished", "ry")).status).toBe(200);
    k.clock += DAY;
    await k.r.w.tick();
    const gone = await k.readOk(k.ann.token, old.step);
    expect(gone).toMatchObject({ state: "none", runId: null, entries: [] });
    const kept = await k.readOk(k.ann.token, young.step);
    expect(kept).toMatchObject({ state: "ended", runId: "ry" });
    expect(kept.entries).toHaveLength(2);
  });
});

describe("RL-watch AC-3 read", { timeout: 120_000 }, () => {
  it("RL-watch AC-3 slice, state, sending, readers, act-for, healthz", async () => {
    k = await Kit.start();
    const { G, step } = await k.claimed();
    const never = await k.claimed("never");
    expect(await k.readOk(k.ann.token, never.step)).toStrictEqual({ step: never.step, goal: never.G, runId: null, machine: null, state: "none", sending: false, entries: [], next: 0, dropped: 0 });

    await k.started(k.ann.token, step, "r1");
    await k.push(k.ann.token, step, "r1", entries(1, 10));
    const slice = await k.readOk(k.ann.token, step, "?after=3&limit=4");
    expect(slice.entries.map((e: Json) => e.seq)).toStrictEqual([4, 5, 6, 7]);
    expect(slice.next).toBe(7);
    expect(slice).toMatchObject({ step, goal: G, runId: "r1", machine: k.ann.machine, state: "running", sending: false, dropped: 0 });
    expect((await k.readOk(k.ann.token, step, "?after=10")).next).toBe(10);
    for (const q of ["?after=-1", "?after=x", "?limit=0", "?limit=501"]) expect((await k.read(k.ann.token, step, q)).status, q).toBe(400);

    // sending follows the machine fact of the run's machine.
    const sync = (runActivity?: boolean) =>
      k?.r.w.call(k.ann.token, "POST", "/v1/sync", { events: [], counts: {}, sessions: [], machine: { share: "steps", ...(runActivity !== undefined ? { runActivity } : {}) } });
    expect((await sync(true))?.status).toBe(200);
    expect((await k.readOk(k.ann.token, step)).sending).toBe(true);
    expect((await sync())?.status).toBe(200);
    expect((await k.readOk(k.ann.token, step)).sending).toBe(false);

    // Readers: the owner, a member, an admin; not another member.
    expect((await k.r.call(k.bob.token, "POST", `/v1/goals/${G}/join`, {})).status).toBe(200);
    expect((await k.read(k.bob.token, step)).status).toBe(200);
    expect((await k.read(k.root.token, step)).status).toBe(200);
    const carl = await k.read(k.carl.token, step);
    expect(carl.status).toBe(403);
    expect(carl.json.error).toContain(`not a member of ${G}`);
    expect(carl.json.entries).toBeUndefined();

    // A service reads only acting for a reader.
    const svc = await k.r.w.hub.svc.serviceToken("svc", ["goals:read"]);
    const H = "x-mesh-on-behalf-of";
    const bare = await k.read(svc, step);
    expect(bare.status, JSON.stringify(bare.json)).toBe(400);
    expect(bare.json.code).toBe("on-behalf-of-required");
    expect((await k.read(svc, step, "", { [H]: k.bob.user.id })).status).toBe(200);
    expect((await k.read(svc, step, "", { [H]: k.root.user.id })).status).toBe(200);
    expect((await k.read(svc, step, "", { [H]: k.carl.user.id })).status).toBe(403);

    // unknown: the run's machine not seen past the threshold; ended after `finished`.
    k.clock += 16 * MIN;
    expect((await k.readOk(k.root.token, step)).state).toBe("unknown");
    expect((await k.report(k.ann.token, step, "finished", "r1")).status).toBe(200);
    expect((await k.readOk(k.root.token, step)).state).toBe("ended");

    const h = await k.r.w.call(undefined, "GET", "/healthz");
    expect(h.json.features).toContain("run-activity");
  });
});
