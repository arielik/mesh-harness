// RL-60: close a failed, parked or paused step from a local surface: `POST /local/act` with `close-step` forwards to
// the hub's `POST /v1/steps/:id/close` (hub feature `step-close`, 0.1.79); an older hub is refused with
// `act-hub-old` and the CLI line. The route runs on the RL-22 AC-10 world (an in-process hub); act() alone runs
// on a fake hub (deps).

import { afterEach, describe, expect, it } from "vitest";
import { act, ActReplies, type ActDeps } from "../src/daemon/act.ts";
import { HubRpcError } from "../src/daemon/hub-link.ts";
import { HUB_FEATURES, type Attention } from "../src/protocol/index.ts";
import { statusWorld, type StatusWorld } from "./helpers/status-kit.ts";
import type { Json, Person } from "./helpers/world.ts";

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const s of stops.splice(0)) await s();
});

async function world(): Promise<StatusWorld> {
  const s = await statusWorld();
  stops.push(() => s.k.stop());
  return s;
}

async function post(p: Person, body: unknown): Promise<{ status: number; json: Json }> {
  const r = await fetch(`http://127.0.0.1:${p.daemon.port}/local/act`, { method: "POST", headers: { "x-mesh-key": p.config.key, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
}

describe("RL-60 POST /local/act close-step (in-process hub)", { timeout: 60_000 }, () => {
  it("test_RL60_close_route_closes_failed_parked_paused: each becomes skipped; the item leaves the list", async () => {
    const s = await world();
    const before = (await s.k.call("ann", "GET", "/v1/attention")).json.attention as Attention[];
    const paused = before.find((a) => a.kind === "paused" && a.step !== undefined);
    expect(paused, JSON.stringify(before)).toBeDefined();
    const targets = [`failed:${s.G2}:${s.G2}.fail:-`, `parked:${s.G2}:${s.G2}.park:-`, paused?.key as string];
    for (const key of targets) {
      const r = await post(s.ann, { action: "close-step", key, text: "not needed any more", surface: "tui" });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json).toMatchObject({ ok: true, action: "close-step", key, item: null });
      const step = key.split(":")[2] as string;
      expect(r.json.result).toMatchObject({ step, state: "skipped" });
      expect((await s.k.step(step)).state).toBe("skipped");
    }
  });

  it("test_RL60_close_route_refusals: no reason, a plan item, a question are refused; nothing changes", async () => {
    const s = await world();
    const key = `failed:${s.G2}:${s.G2}.fail:-`;
    const none = await post(s.ann, { action: "close-step", key, text: "  ", surface: "tui" });
    expect(none.status).toBe(400);
    expect(none.json.code).toBe("act-args");
    const plan = await post(s.ann, { action: "close-step", key: `approval:${s.G1}:-:-`, text: "x", surface: "tui" });
    expect(plan.status).toBe(400);
    expect(plan.json.code).toBe("act-mismatch");
    expect((await s.k.step(`${s.G2}.fail`)).state).toBe("failed");
  });
});

describe("RL-60 act() close-step on a fake hub", () => {
  const FAILED: Attention = { kind: "failed", text: "failed: tests", goal: "G2", step: "G2.fail", at: 1, key: "failed:G2:G2.fail:-", act: "resume-step" };
  function deps(o: { features?: readonly string[] | Error | undefined; post?: (path: string, body: unknown) => unknown } = {}) {
    const posts: { path: string; body: unknown; key: string }[] = [];
    let list: Attention[] = [FAILED];
    const d: ActDeps = {
      attention: () => Promise.resolve(list),
      post: async (path, body, key) => {
        posts.push({ path, body, key });
        const r = o.post ? o.post(path, body) : { step: "G2.fail", state: "skipped" };
        list = [];
        return r;
      },
      ...(o.features !== undefined ? { features: () => (o.features instanceof Error ? Promise.reject(o.features) : Promise.resolve(o.features as readonly string[])) } : {}),
    };
    return { d, posts };
  }

  it("test_RL60_close_forwards_to_hub: POST /v1/steps/:id/close with the reason and the caller's idempotency key", async () => {
    const { d, posts } = deps({ features: HUB_FEATURES });
    const r = await act({ action: "close-step", key: FAILED.key, text: " duplicate of G3 ", surface: "tui", idemKey: "close-1234" }, d);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, action: "close-step", result: { step: "G2.fail", state: "skipped" }, item: null });
    expect(posts).toEqual([{ path: "/v1/steps/G2.fail/close", body: { reason: "duplicate of G3" }, key: "act:close-step:close-1234" }]);
  });

  it("test_RL60_close_hub_old_by_features: a hub without step-close is refused with the CLI line; nothing is sent", async () => {
    const { d, posts } = deps({ features: HUB_FEATURES.filter((f) => f !== "step-close") });
    const r = await act({ action: "close-step", key: FAILED.key, text: "dup", surface: "tui" }, d);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: "act-hub-old", command: 'mesh step close G2.fail --reason "…"' });
    expect((r.body as { error: string }).error).toContain('mesh step close G2.fail --reason "…"');
    expect(posts).toEqual([]);
  });

  it("test_RL60_close_hub_old_by_404: features unknown and an unknown route (404, no code) is act-hub-old", async () => {
    const { d, posts } = deps({
      features: new Error("no healthz"),
      post: () => {
        throw new HubRpcError(404, "not found");
      },
    });
    const r = await act({ action: "close-step", key: FAILED.key, text: "dup", surface: "tui" }, d);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: "act-hub-old", command: 'mesh step close G2.fail --reason "…"' });
    expect(posts).toHaveLength(1);
  });

  it("test_RL60_close_step_unknown_is_not_hub_old: the hub's own 404 (step-unknown) is act-gone with its text (RL-60 fix 5)", async () => {
    const { d } = deps({
      post: () => {
        throw new HubRpcError(404, "no step G2.fail", undefined, "step-unknown");
      },
    });
    const r = await act({ action: "close-step", key: FAILED.key, text: "dup", surface: "tui" }, d);
    expect(r).toMatchObject({ status: 409, body: { code: "act-gone", error: "no step G2.fail; nothing was done" } });
  });

  it("test_RL60_close_hub_refusal_passes_through: a claimed step (409 step-held) is the hub's error", async () => {
    const { d } = deps({
      features: HUB_FEATURES,
      post: () => {
        throw new HubRpcError(409, "G2.fail is claimed by @bob", undefined, "step-held");
      },
    });
    await expect(act({ action: "close-step", key: FAILED.key, text: "dup", surface: "tui" }, d)).rejects.toMatchObject({ status: 409, message: "G2.fail is claimed by @bob" });
  });

  it("test_RL60_close_retry_same_idem_key_answers_once: a retry gets the first answer; the hub is called once", async () => {
    const { d, posts } = deps({ features: HUB_FEATURES });
    const replies = new ActReplies();
    const body = { action: "close-step", key: FAILED.key, text: "dup", surface: "tui", idemKey: "close-retry-1" };
    const a = await act(body, { ...d, replies, now: () => 1 });
    const b = await act(body, { ...d, replies, now: () => 2 });
    expect(a).toEqual(b);
    expect(a.status).toBe(200);
    expect(posts).toHaveLength(1);
  });

  it("test_RL60_close_not_on_other_kinds: a question or a plan takes no close", async () => {
    const q: Attention = { kind: "question", text: "?", goal: "G2", step: "G2.q", question: 3, at: 1 };
    const d: ActDeps = { attention: () => Promise.resolve([q]), post: () => Promise.resolve({}) };
    const r = await act({ action: "close-step", key: "question:G2:G2.q:3", text: "x", surface: "tui" }, d);
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ code: "act-mismatch" });
  });
});
