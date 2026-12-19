// RL-58 AC-1 to AC-4: attention lists no item of a done or dropped goal (personal and team views).
// Written from docs/specs/RL-58.md (Part A). Items by kind + step.

import { afterEach, describe, expect, it } from "vitest";
import { Ak, NOW } from "./helpers/attention-kit.ts";
import type { Json } from "./helpers/world.ts";

let k: Ak | undefined;
afterEach(async () => {
  await k?.stop();
  k = undefined;
});

async function personal(ak: Ak, who: string): Promise<Json[]> {
  const r = await ak.call(who, "GET", "/v1/attention");
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.attention as Json[];
}
async function team(ak: Ak): Promise<Json[]> {
  const r = await ak.w.call(ak.reader, "GET", "/v1/attention?team=1");
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.items as Json[];
}
const steps = (items: Json[], kind: string) => items.filter((x) => x.kind === kind).map((x) => x.step as string).sort();

/** ann's goals: D (dropped), F (done) and O (open), each with one step `a`. */
async function goals(): Promise<{ ak: Ak; D: string; F: string; O: string }> {
  const ak = await Ak.start(NOW);
  k = ak;
  const D = await ak.goal("ann", [{ id: "a" }], "dropped one");
  const F = await ak.goal("ann", [{ id: "a" }], "done one");
  const O = await ak.goal("ann", [{ id: "a" }], "open one");
  return { ak, D, F, O };
}

describe("RL-58 attention of closed goals", () => {
  it("RL-58 AC-1 a failed step of a dropped or done goal is not in the personal attention", async () => {
    const { ak, D, F, O } = await goals();
    for (const G of [D, F, O]) await ak.patch(`${G}.a`, { state: "failed", outcome: "fail", summary: "headless run ended without mesh_done (exit success)" });
    await ak.patchGoal(D, { state: "dropped" });
    await ak.patchGoal(F, { state: "done" });
    expect(steps(await personal(ak, "ann"), "failed")).toStrictEqual([`${O}.a`]);
  });

  it("RL-58 AC-2 a question on a step of a dropped goal is not in the personal attention", async () => {
    const { ak, D, O } = await goals();
    const qd = await ak.ask("bob", "which branch?", { step: `${D}.a` });
    const qo = await ak.ask("bob", "which lane?", { step: `${O}.a` });
    const before = (await personal(ak, "ann")).filter((x) => x.kind === "question").map((x) => x.question);
    expect(before.sort()).toStrictEqual([qd, qo].sort());
    await ak.patchGoal(D, { state: "dropped" });
    expect((await personal(ak, "ann")).filter((x) => x.kind === "question").map((x) => x.question)).toStrictEqual([qo]);
  });

  it("RL-58 AC-3 a needs_you session on a step of a dropped goal is not in the personal attention", async () => {
    const { ak, D, O } = await goals();
    await ak.session("ann", "s-d", { state: "needs_you", needs: "question", step: `${D}.a`, stateSince: NOW, lastStopAt: NOW });
    await ak.session("ann", "s-o", { state: "needs_you", needs: "question", step: `${O}.a`, stateSince: NOW, lastStopAt: NOW });
    await ak.session("ann", "s-n", { state: "needs_you", needs: "question", stateSince: NOW, lastStopAt: NOW });
    await ak.patchGoal(D, { state: "dropped" });
    const sids = (await personal(ak, "ann")).filter((x) => x.kind === "needs_you").map((x) => x.sid as string);
    expect(sids.sort()).toStrictEqual(["s-n", "s-o"]);
  });

  it("RL-58 AC-4 a question on a step of a dropped goal is not in the team attention", async () => {
    const { ak, D, O } = await goals();
    const qd = await ak.ask("bob", "which branch?", { step: `${D}.a` });
    const qo = await ak.ask("bob", "which lane?", { step: `${O}.a` });
    expect((await team(ak)).filter((x) => x.kind === "hub-question").map((x) => x.question).sort()).toStrictEqual([qd, qo].sort());
    await ak.patchGoal(D, { state: "dropped" });
    expect((await team(ak)).filter((x) => x.kind === "hub-question").map((x) => x.question)).toStrictEqual([qo]);
  });
});
