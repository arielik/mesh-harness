// RL-62 WP1 (REQ-62-19): the debrief source fields of `GET /v1/debriefs`: source (with the pulse title),
// goalTitle, severity, top, round and dueAt, from a pulse goal (with and without a pulse title), a goal
// without a pulse, and an SLA step; one plan read per goal and one pulse read per pulse in a call.
// The residual case is in test/debrief-split.test.ts (AC-1 list).

import { afterEach, describe, expect, it, vi } from "vitest";
import { type Ck } from "./helpers/calib-kit.ts";
import { Dk, REPO } from "./helpers/debrief-kit.ts";
import { auditAndValidate, HOUR, relayPulse, relayText, start } from "./helpers/overlap-kit.ts";
import { iso, T0 } from "./helpers/pulse-kit.ts";
import { item } from "./helpers/review-kit.ts";
import type { Json } from "./helpers/world.ts";

let k: Ck | undefined;
let dk: Dk | undefined;
afterEach(async () => {
  await k?.stop();
  k = undefined;
  await dk?.r.stop();
  dk = undefined;
});

const ITEMS = [
  item("r-s3a", { severity: "S3", title: "retry without backoff" }),
  item("r-s1", { severity: "S1", title: "secret in logs" }),
  item("r-s4", { severity: "S4", title: "typo" }),
  item("r-s3b", { severity: "S3", title: "missing timeout" }),
  item("r-s2", { severity: "S2", title: "race on close" }),
];
const SLA = "    sla: 2h\n";
/** A second SLA debrief in the same goal (deps validate). */
const DEBRIEF2 = '  - id: debrief2\n    kind: review\n    repo: "{repo}"\n    deps: [validate]\n    mode: debrief\n    output: review-record\n    consumes: [open, confirmed]\n    may_set: [accepted, dismissed, confirmed]\n    sla: 2h\n    title: Debrief two\n    brief: Debrief two.\n';

async function list(c: Ck): Promise<Json[]> {
  const res = await c.r.call(c.c.ann, "GET", "/v1/debriefs");
  expect(res.status, JSON.stringify(res.json)).toBe(200);
  return res.json.debriefs as Json[];
}

describe("RL-62 REQ-62-19 debrief source fields", { timeout: 120_000 }, () => {
  it("a pulse goal with a pulse title and an SLA", async () => {
    const s = await start();
    k = s.k;
    await s.pk.pulseOk("ann", relayPulse({ title: "nightly audit" }, relayText({ debrief: SLA })));
    await s.pk.tickAt(T0);
    const G = (await s.pk.slotOf("p-1", iso(T0))).goal as string;
    await auditAndValidate(k, G, ITEMS, []);
    const ready = ((await k.r.stepOf(`${G}.validate`)).rounds as Json[])[0]?.finishedAt as number;
    const goal = await k.r.call(k.c.ann, "GET", `/v1/goals/${G}`);
    const d = (await list(k)).find((x) => x.step === `${G}.debrief`) as Json;
    expect(d).toMatchObject({ items: 5, state: "ready" });
    expect(d.source).toStrictEqual({ kind: "pulse", pulse: "p-1", pulseTitle: "nightly audit", preset: "relay", agent: "alpha/auditor", slot: iso(T0) });
    expect(d.goalTitle).toBe((goal.json.goal ?? goal.json).title);
    expect(d.severity).toStrictEqual({ S1: 1, S2: 1, S3: 2, S4: 1 });
    expect(d.top).toStrictEqual([
      { severity: "S1", title: "secret in logs" },
      { severity: "S2", title: "race on close" },
      { severity: "S3", title: "retry without backoff" },
    ]);
    expect(d.round).toBe(1);
    expect(d.dueAt).toBe(ready + 2 * HOUR);
    expect(d).not.toHaveProperty("headline");
  });

  it("a pulse without a title (the hub's `<preset> on <repo>`) and a step without an SLA: no pulseTitle, no dueAt", async () => {
    const s = await start();
    k = s.k;
    await s.pk.pulseOk("ann", relayPulse());
    await s.pk.tickAt(T0);
    const G = (await s.pk.slotOf("p-1", iso(T0))).goal as string;
    await auditAndValidate(k, G, ITEMS.slice(0, 1), []);
    const d = (await list(k)).find((x) => x.step === `${G}.debrief`) as Json;
    expect(d.source).toStrictEqual({ kind: "pulse", pulse: "p-1", preset: "relay", agent: "alpha/auditor", slot: iso(T0) });
    expect(d.severity).toStrictEqual({ S3: 1 });
    expect(d.top).toStrictEqual([{ severity: "S3", title: "retry without backoff" }]);
    expect(d).not.toHaveProperty("dueAt");
  });

  it("one plan read per goal and one pulse read per pulse in a call", async () => {
    const s = await start();
    k = s.k;
    await s.pk.pulseOk("ann", relayPulse({ title: "nightly audit" }, relayText({ debrief: SLA }) + DEBRIEF2));
    await s.pk.tickAt(T0);
    const G = (await s.pk.slotOf("p-1", iso(T0))).goal as string;
    await auditAndValidate(k, G, ITEMS, []);
    const store = k.w.hubStore;
    const plans = vi.spyOn(store, "listPlans");
    const pulses = vi.spyOn(store, "getPulse");
    const got = (await list(k)).filter((x) => x.goal === G);
    expect(got.map((x) => x.step)).toStrictEqual([`${G}.debrief`, `${G}.debrief2`]);
    for (const x of got) {
      expect(x.dueAt, String(x.step)).toEqual(expect.any(Number));
      expect((x.source as Json).pulseTitle).toBe("nightly audit");
    }
    expect(plans.mock.calls.filter(([id]) => id === G)).toHaveLength(1);
    expect(pulses.mock.calls.filter(([id]) => id === "p-1")).toHaveLength(1);
  });

  it("review r1 N-9: a pulse with no params.repo does not fail the list", async () => {
    const s = await start();
    k = s.k;
    await s.pk.pulseOk("ann", relayPulse({ title: "nightly audit" }));
    await s.pk.tickAt(T0);
    const G = (await s.pk.slotOf("p-1", iso(T0))).goal as string;
    await auditAndValidate(k, G, ITEMS.slice(0, 1), []);
    const store = k.w.hubStore;
    const real = store.getPulse.bind(store);
    vi.spyOn(store, "getPulse").mockImplementation(async (id: string) => {
      const p = await real(id);
      if (!p) return p;
      const { repo: _repo, ...params } = p.params;
      return { ...p, params };
    });
    const d = (await list(k)).find((x) => x.step === `${G}.debrief`) as Json;
    expect((d.source as Json).pulseTitle).toBe("nightly audit");
  });

  it("a goal without a pulse: kind goal, no pulse, slot or preset", async () => {
    dk = await Dk.start();
    const ids = await dk.relay();
    await dk.auditDone(ids);
    const d = ((await dk.list()).debriefs as Json[]).find((x) => x.step === ids.D) as Json;
    expect(d).toMatchObject({ repo: REPO, items: 3, round: 1, severity: { S1: 1, S2: 1, S3: 1 } });
    expect(d.source).toStrictEqual({ kind: "goal", agent: expect.any(String) });
    expect(d.goalTitle).toEqual(expect.any(String));
    expect((d.top as Json[]).map((x) => x.severity)).toStrictEqual(["S1", "S2", "S3"]);
    expect(d).not.toHaveProperty("dueAt");
  });
});
