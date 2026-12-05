// RL-31 AC-07: the stage caps `may_decide` and `max_defer_days` on a consuming stage's review record
// (docs/specs/RL-31.md, REQ-CAP-2 to -5). Steps by id, items by fingerprint.

import { afterEach, describe, expect, it } from "vitest";
import { acc, dayOf, def, Dk, I1, I2, I3, type Json } from "./helpers/deputy-kit.ts";

let v: Dk | undefined;
afterEach(async () => {
  await v?.stop();
  v = undefined;
});

const CAPS = ["may_decide: [S3, S4]", "max_defer_days: 14"];

async function world(deputy?: string[]) {
  v = await Dk.start();
  await v.pulse("ann", deputy ? { deputy } : {});
  const R = await v.run();
  return { v, R };
}

describe("RL-31 AC-07 stage caps", { timeout: 120_000 }, () => {
  it("test_AC07_may_decide_and_max_defer_days", async () => {
    const { v, R } = await world(CAPS);
    const sev = await v.submit(R.DE, [acc(I2), acc(I3)]);
    expect(sev.status, JSON.stringify(sev.json)).toBe(422);
    expect(sev.json.details).toStrictEqual([
      `disposition of ${I2}: ${R.DE} may not decide S2 items (may_decide: S3, S4)`,
      `disposition of ${I3}: ${R.DE} may not decide S1 items (may_decide: S3, S4)`,
    ]);
    const t = v.w.clock;
    const far = await v.submit(R.DE, [def(I1, dayOf(t, 15))], undefined, false);
    expect(far.status).toBe(422);
    expect(far.json.details).toStrictEqual([`disposition of ${I1}: until ${dayOf(t, 15)} is outside 1 to 14 days from ${dayOf(t)}`]);
    const today = await v.submit(R.DE, [def(I1, dayOf(t))], undefined, false);
    expect(today.status).toBe(422);
    expect(today.json.details).toStrictEqual([`disposition of ${I1}: until ${dayOf(t)} is outside 1 to 14 days from ${dayOf(t)}`]);
    for (const f of [I1, I2, I3]) expect((await v.item(f)).state, f).toBe("confirmed");
    const recs = await v.k.r.call(v.ann, "GET", `/v1/steps/${R.DE}/reviews`);
    expect(recs.json.reviews).toStrictEqual([]);
    const ok = await v.submit(R.DE, [def(I1, dayOf(t, 14))], undefined, false);
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(await v.item(I1)).toMatchObject({ state: "deferred", until: dayOf(t, 14) });
  });

  it("test_AC07_capped_even_when_the_guard_would_ignore", async () => {
    const { v, R } = await world(CAPS);
    await v.deputy(R, [acc(I1)]);
    await v.overruleOk("ann", R.DE, { fingerprint: I1, reason: "hold on" });
    const R2 = await v.run();
    const res = await v.submit(R2.DE, [def(I1, dayOf(v.w.clock, 15))]);
    expect(res.status, JSON.stringify(res.json)).toBe(422);
    const ok = await v.submit(R2.DE, [def(I1, dayOf(v.w.clock, 3))], undefined, false);
    expect(ok.status).toBe(201);
    expect(ok.json.ignored).toStrictEqual([{ fingerprint: I1, reason: "overruled by ann" }]);
  });

  it("test_AC07_without_the_keys_and_the_review", async () => {
    const { v, R } = await world();
    const res = await v.deputy(R, [acc(I2), def(I1, dayOf(v.w.clock, 40))]);
    expect(res.applied).toBe(2);
    // The review debrief decides I3 (S1) without caps.
    const d: Json = await v.decide(R, [acc(I3)]);
    expect(d.counts.accepted).toBe(1);
  });
});
