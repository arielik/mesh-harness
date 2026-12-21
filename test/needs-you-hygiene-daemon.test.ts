// RL-58 AC-5, AC-6: a headless run that hit the Claude usage limit or an expired login fails its step
// with a summary that names the cause. Written from docs/specs/RL-58.md (Part B). The fake claude prints
// the stream lines of the two live cases (cut to the fields mesh reads).

import { hostname } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { Relay } from "./helpers/relay-kit.ts";
import { runApiFailure } from "../src/core/telemetry.ts";
import { HUB_FEATURES } from "../src/protocol/index.ts";

let r: Relay;
afterEach(async () => {
  await r?.stop();
});

const INIT = '{"type":"system","subtype":"init","session_id":"$SESSION","model":"fake-model","tools":["Read"],"mcp_servers":[{"name":"mesh","status":"connected"}]}';
const RESETS = 1797580800;
const LIMIT_SAY = JSON.stringify({
  type: "assistant",
  message: { model: "<synthetic>", id: "m1", role: "assistant", content: [{ type: "text", text: "You've hit your weekly limit · resets 8am (UTC)" }], usage: { input_tokens: 0, output_tokens: 0 } },
  error: "rate_limit",
  is_api_error_message: true,
  api_error_status: 429,
  api_error: "usage_limit_reached",
  api_error_params: { rate_limit_info: { status: "rejected", resetsAt: RESETS, rateLimitType: "seven_day" } },
});
const LIMIT_RESULT = JSON.stringify({ type: "result", subtype: "success", is_error: true, num_turns: 1, duration_ms: 310, total_cost_usd: 0, api_error_status: 429, api_error: "usage_limit_reached", result: "You've hit your weekly limit · resets 8am (UTC)", usage: { input_tokens: 0, output_tokens: 0 }, permission_denials: [] });
const AUTH_TEXT = "Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again";
const AUTH_SAY = JSON.stringify({ type: "assistant", message: { model: "<synthetic>", id: "m1", role: "assistant", content: [{ type: "text", text: AUTH_TEXT }], usage: { input_tokens: 0, output_tokens: 0 } }, error: "authentication_failed", is_api_error_message: true, api_error_params: { login_expired: true } });
const AUTH_RESULT = JSON.stringify({ type: "result", subtype: "success", is_error: true, num_turns: 1, duration_ms: 36, total_cost_usd: 0, api_error_status: null, result: AUTH_TEXT, usage: { input_tokens: 0, output_tokens: 0 }, permission_denials: [] });

/** ann's headless step whose fake run prints `lines` and exits 0; returns the step after the run ended. */
async function failedRun(lines: string[], o: { olderHub?: boolean } = {}) {
  r = await Relay.start(["ann", "bob", "root"], { admins: ["root"] });
  const ann = await r.headlessPerson("ann", { nick: "hl" });
  // RL-65: a hub without `usage-hold` (its /healthz reply), where an unstarted usage-limit run still fails.
  if (o.olderHub) ann.rawReplyOnce(/^\/healthz$/, 200, JSON.stringify({ ok: true, version: "0.1.82", features: HUB_FEATURES.filter((f) => f !== "usage-hold") }));
  const self = await r.otherLogin("ann");
  await r.w.flush();
  const G = await r.goal(self, [{ id: "f", mode: "headless" }]);
  const id = `${G}.f`;
  r.script(id, [{ stdout: [INIT, ...lines] }, { exit: 0 }]);
  await r.autoOffer(ann, id, self);
  await r.pull(ann);
  await r.started(id);
  await r.endRun(ann, id);
  return { step: await r.stepOf(id), run: await r.runOf(ann, id) };
}

describe("RL-58 the cause of a failed run", { timeout: 40_000 }, () => {
  it("RL-58 AC-5 a run that hit the usage limit fails with the usage-limit summary", async () => {
    const { step, run } = await failedRun([LIMIT_SAY, LIMIT_RESULT], { olderHub: true });
    expect(step.state).toBe("failed");
    expect(step.rounds.at(-1).summary).toBe(`Claude usage limit reached (resets ${new Date(RESETS * 1000).toISOString()}); the run did not start work`);
    expect(run.exit).toBe("success");
  });

  it("RL-58 AC-16 a run that hit the limit after working says it stopped mid-work", async () => {
    const work = JSON.stringify({ type: "assistant", message: { model: "fake-model", id: "w1", role: "assistant", content: [{ type: "text", text: "edited src/a.ts" }], usage: { input_tokens: 3, output_tokens: 2 } } });
    const result = JSON.stringify({ ...(JSON.parse(LIMIT_RESULT) as Record<string, unknown>), num_turns: 6 });
    const { step } = await failedRun([work, LIMIT_SAY, result]);
    expect(step.rounds.at(-1).summary).toBe(`Claude usage limit reached (resets ${new Date(RESETS * 1000).toISOString()}) after 6 turns; the run stopped mid-work`);
    const auth = JSON.stringify({ ...(JSON.parse(AUTH_RESULT) as Record<string, unknown>), num_turns: 4 });
    expect(runApiFailure([AUTH_SAY, auth].join("\n"), "box")).toBe("Claude login expired on box after 4 turns; the run stopped mid-work; run claude auth login there");
  });

  it("RL-58 AC-6 a run whose login expired fails with the login summary", async () => {
    const { step } = await failedRun([AUTH_SAY, AUTH_RESULT]);
    expect(step.state).toBe("failed");
    expect(step.rounds.at(-1).summary).toBe(`Claude login expired on ${hostname()}; run claude auth login there`);
  });
});
