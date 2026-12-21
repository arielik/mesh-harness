// RL-65 Part B, daemon side: a headless run that hit the Claude usage limit (docs/specs/RL-65.md, AC-5 to
// AC-7). The fake claude prints the RL-58 stream lines of the live case, with the reset time set from the
// World clock. Hub replies are the real hub's; a hub without `usage-hold` is a rewritten `/healthz` reply.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HUB_FEATURES } from "../src/protocol/index.ts";
import { Relay } from "./helpers/relay-kit.ts";
import type { Json, Person } from "./helpers/world.ts";

let r: Relay | undefined;
afterEach(async () => {
  await r?.stop();
  r = undefined;
});

const MIN = 60_000;
const INIT = '{"type":"system","subtype":"init","session_id":"$SESSION","model":"fake-model","tools":["Read"],"mcp_servers":[{"name":"mesh","status":"connected"}]}';
const say = (resetsAt?: number) =>
  JSON.stringify({
    type: "assistant",
    message: { model: "<synthetic>", id: "m1", role: "assistant", content: [{ type: "text", text: "You've hit your weekly limit" }], usage: { input_tokens: 0, output_tokens: 0 } },
    error: "rate_limit",
    is_api_error_message: true,
    api_error_status: 429,
    api_error: "usage_limit_reached",
    api_error_params: { rate_limit_info: { status: "rejected", ...(resetsAt !== undefined ? { resetsAt } : {}), rateLimitType: "seven_day" } },
  });
const result = (turns: number) => JSON.stringify({ type: "result", subtype: "success", is_error: true, num_turns: turns, duration_ms: 310, total_cost_usd: 0, api_error_status: 429, api_error: "usage_limit_reached", result: "You've hit your weekly limit", usage: { input_tokens: 0, output_tokens: 0 }, permission_denials: [] });
const WORK = JSON.stringify({ type: "assistant", message: { model: "fake-model", id: "w1", role: "assistant", content: [{ type: "text", text: "edited src/a.ts" }], usage: { input_tokens: 3, output_tokens: 2 } } });

interface K {
  r: Relay;
  ann: Person;
  self: string;
}
async function kit(config: Record<string, unknown> = {}): Promise<K> {
  r = await Relay.start(["ann", "bob", "root"], { admins: ["root"] });
  const ann = await r.headlessPerson("ann", { nick: "hl" });
  if (Object.keys(config).length) await r.w.restart(ann, config as never);
  const self = await r.otherLogin("ann");
  await r.w.flush();
  return { r, ann, self };
}
/** A headless step of ann whose fake run waits for `go`, then prints `lines` and exits 0. */
async function limitedRun(kk: K, lines: string[], go = "end"): Promise<string> {
  const G = await kk.r.goal(kk.self, [{ id: "f", mode: "headless" }]);
  const id = `${G}.f`;
  kk.r.script(id, [{ waitFor: go }, { stdout: [INIT, ...lines] }, { exit: 0 }]);
  await kk.r.autoOffer(kk.ann, id, kk.self);
  await kk.r.pull(kk.ann);
  await kk.r.started(id);
  return id;
}
const posts = (p: Person, id: string, tail: string) => p.sent.filter((s) => s.method === "POST" && s.path === `/v1/steps/${id}${tail}`);
const finishedReport = (p: Person, id: string): Json | undefined => posts(p, id, "/run").map((s) => s.body as Json).find((b) => b?.state === "finished");
const usageFile = (p: Person) => join(p.runsDir as string, "usage-limit.json");
const iso = (ms: number) => new Date(ms).toISOString();

describe("RL-65 AC-5 an unstarted usage-limit run is held", { timeout: 60_000 }, () => {
  it("RL-65 AC-5 no /done, the finished report has usageLimit held with the reset time, and a queued run waits for the reset, also over a restart", async () => {
    const kk = await kit({ maxSessions: 1 });
    const resets = Math.floor((kk.r.w.clock + 10 * MIN) / 1000);
    const id = await limitedRun(kk, [say(resets), result(1)]);
    const G2 = await kk.r.goal(kk.self, [{ id: "q", mode: "headless" }]);
    const q = `${G2}.q`;
    kk.r.script(q, []);
    await kk.r.autoOffer(kk.ann, q, kk.self);
    await kk.r.pull(kk.ann);
    expect((await kk.r.runOf(kk.ann, q)).state).toBe("queued");
    kk.r.go("end");
    await kk.r.endRun(kk.ann, id);
    expect(await kk.r.reconcileUntil(kk.ann, async () => finishedReport(kk.ann, id) !== undefined)).toBe(true);
    expect(posts(kk.ann, id, "/done")).toStrictEqual([]);
    expect(finishedReport(kk.ann, id)?.usageLimit).toStrictEqual({ resetsAt: resets, held: true });
    expect((await kk.r.stepOf(id)).state).toBe("ready");
    await kk.r.reconcile(kk.ann);
    expect((await kk.r.runOf(kk.ann, q)).state).toBe("queued");
    await kk.r.w.restart(kk.ann, { maxSessions: 1 } as never);
    await kk.r.reconcile(kk.ann);
    expect((await kk.r.runOf(kk.ann, q)).state).toBe("queued");
    expect(kk.r.calls(q)).toStrictEqual([]);
    kk.r.w.clock = resets * 1000 - 1;
    await kk.r.reconcile(kk.ann);
    expect((await kk.r.runOf(kk.ann, q)).state).toBe("queued");
    kk.r.w.clock = resets * 1000;
    expect(await kk.r.reconcileUntil(kk.ann, async () => kk.r.calls(q).length > 0, 10_000), "the queued run starts after the reset").toBe(true);
  });
});

describe("RL-65 AC-6 a mid-work usage-limit run fails", { timeout: 60_000 }, () => {
  it("RL-65 AC-6 after 6 turns: the RL-58 mid-work summary, and usageLimit held false", async () => {
    const kk = await kit();
    const resets = Math.floor((kk.r.w.clock + 10 * MIN) / 1000);
    const id = await limitedRun(kk, [WORK, say(resets), result(6)]);
    kk.r.go("end");
    await kk.r.endRun(kk.ann, id);
    expect(await kk.r.reconcileUntil(kk.ann, async () => finishedReport(kk.ann, id) !== undefined)).toBe(true);
    const step = await kk.r.stepOf(id);
    expect(step.state).toBe("failed");
    expect(step.rounds.at(-1).summary).toBe(`Claude usage limit reached (resets ${iso(resets * 1000)}) after 6 turns; the run stopped mid-work`);
    expect(finishedReport(kk.ann, id)?.usageLimit).toStrictEqual({ resetsAt: resets, held: false });
  });
});

describe("RL-65 AC-7 no hold without the feature or without a reset time", { timeout: 60_000 }, () => {
  it("RL-65 AC-7 a hub without usage-hold: the RL-58 failure and no usageLimit; no resetsAt: the RL-58 failure, no usageLimit, no local limit", async () => {
    const kk = await kit();
    const resets = Math.floor((kk.r.w.clock + 10 * MIN) / 1000);
    const summary = `Claude usage limit reached (resets ${iso(resets * 1000)}); the run did not start work`;
    // No reset time in the stream, on a hub with usage-hold.
    const b = await limitedRun(kk, [say(), result(1)], "b");
    kk.r.go("b");
    await kk.r.endRun(kk.ann, b);
    expect(await kk.r.reconcileUntil(kk.ann, async () => finishedReport(kk.ann, b) !== undefined)).toBe(true);
    expect((await kk.r.stepOf(b)).rounds.at(-1).summary).toBe("Claude usage limit reached; the run did not start work");
    expect(finishedReport(kk.ann, b)?.usageLimit).toBeUndefined();
    expect(existsSync(usageFile(kk.ann))).toBe(false);
    // A hub without usage-hold (its /healthz reply).
    const a = await limitedRun(kk, [say(resets), result(1)], "a");
    kk.ann.rawReplyOnce(/^\/healthz$/, 200, JSON.stringify({ ok: true, version: "0.1.82", features: HUB_FEATURES.filter((f) => f !== "usage-hold") }));
    kk.r.go("a");
    await kk.r.endRun(kk.ann, a);
    expect(await kk.r.reconcileUntil(kk.ann, async () => finishedReport(kk.ann, a) !== undefined)).toBe(true);
    expect((await kk.r.stepOf(a)).state).toBe("failed");
    expect((await kk.r.stepOf(a)).rounds.at(-1).summary).toBe(summary);
    expect(finishedReport(kk.ann, a)?.usageLimit).toBeUndefined();
  });
});
