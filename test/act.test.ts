// RL-58 WP4: the personal attention form's `key`, `planVersion`, `act` and `rejectCommand`, and the
// daemon route `POST /local/act` (approve a plan with the version seen, pass a gate, resume a step,
// answer a question; stale and gone items refused; no reject), on the RL-22 AC-10 world.

import { afterEach, describe, expect, it } from "vitest";
import { DaemonClient } from "../src/cli/client.ts";
import { act, type ActDeps } from "../src/daemon/act.ts";
import { attentionKey, type Attention } from "../src/protocol/index.ts";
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

async function attention(s: StatusWorld, who = "ann"): Promise<Attention[]> {
  const r = await s.k.call(who, "GET", "/v1/attention");
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.attention as Attention[];
}

const find = (list: Attention[], f: (a: Attention) => boolean): Attention => {
  const a = list.find(f);
  expect(a, JSON.stringify(list, null, 1)).toBeDefined();
  return a as Attention;
};

describe("RL-58 WP4 the personal attention form", { timeout: 60_000 }, () => {
  it("every item has a unique key that is stable across reads; plans carry planVersion; gates the reject line", async () => {
    const s = await world();
    const { G1, G2 } = s;
    const a = await attention(s);
    const keys = a.map((x) => x.key);
    expect(keys.every((k) => typeof k === "string" && k.length > 0)).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
    for (const x of a) expect(x.key).toBe(attentionKey(x));
    expect((await attention(s)).map((x) => x.key)).toStrictEqual(keys);

    const plan = find(a, (x) => x.kind === "approval" && x.goal === G1 && x.step === undefined);
    expect(plan).toMatchObject({ key: `approval:${G1}:-:-`, planVersion: 2, act: "approve-plan" });
    const gate = find(a, (x) => x.kind === "approval" && x.step === `${G2}.gate`);
    expect(gate).toMatchObject({ key: `approval:${G2}:${G2}.gate:-`, act: "pass-gate", rejectCommand: `mesh step reject ${G2}.gate --reopen <steps> --comment "…"` });
    expect(gate.planVersion).toBeUndefined();
    expect(find(a, (x) => x.kind === "failed" && x.step === `${G2}.fail`).act).toBe("resume-step");
    expect(find(a, (x) => x.kind === "parked" && x.step === `${G2}.park`).act).toBe("resume-step");
    expect(find(a, (x) => x.kind === "question" && x.question === s.q1)).toMatchObject({ act: "answer-question", key: `question:-:${G2}.stall:${s.q1}` });
    const paused = find(a, (x) => x.kind === "paused");
    expect(paused.act).toBeUndefined();
    const ny = find(a, (x) => x.kind === "needs_you" && x.sid === "s-ny");
    expect(ny.key).toBe("needs_you:-:-:s-ny");
  });

  it("the plan item's key stays when a new plan version is proposed; planVersion follows", async () => {
    const s = await world();
    const before = find(await attention(s), (x) => x.kind === "approval" && x.goal === s.G1 && !x.step);
    expect((await s.k.plan("ann", s.G1, [{ id: "a" }, { id: "b" }, { id: "c" }], false)).status).toBe(201);
    const after = find(await attention(s), (x) => x.kind === "approval" && x.goal === s.G1 && !x.step);
    expect(after.key).toBe(before.key);
    expect(after.planVersion).toBe(3);
  });
});

describe("RL-58 WP4 POST /local/act", { timeout: 60_000 }, () => {
  it("approve-plan with the version seen approves it; again is gone", async () => {
    const s = await world();
    const key = `approval:${s.G1}:-:-`;
    const r = await post(s.ann, { action: "approve-plan", key, planVersion: 2, surface: "tui" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ ok: true, action: "approve-plan", key, item: null });
    expect(Array.isArray(r.json.attention)).toBe(true);
    expect(r.json.result.goal.id).toBe(s.G1);
    const plans = await s.k.store.listPlans(s.G1);
    expect(plans.find((p) => p.version === 2)?.decision).toBe("approved");
    expect(plans.find((p) => p.version === 2)?.decidedBy).toBe("ann");
    const again = await post(s.ann, { action: "approve-plan", key, planVersion: 2, surface: "tui" });
    expect(again.status).toBe(409);
    expect(again.json).toMatchObject({ code: "act-gone", item: null });
  });

  it("approve-plan with an older version is refused with the fresh item; nothing changes", async () => {
    const s = await world();
    const key = `approval:${s.G1}:-:-`;
    const r = await post(s.ann, { action: "approve-plan", key, planVersion: 1, surface: "tui" });
    expect(r.status).toBe(409);
    expect(r.json.code).toBe("act-stale");
    expect(r.json.item).toMatchObject({ key, planVersion: 2 });
    expect(r.json.error).toContain("v2 waits now, you saw v1");
    expect((await s.k.store.listPlans(s.G1)).every((p) => p.decision !== "approved")).toBe(true);
    const none = await post(s.ann, { action: "approve-plan", key, surface: "tui" });
    expect(none.status).toBe(400);
    expect(none.json.code).toBe("act-args");
  });

  it("pass-gate approves the gate", async () => {
    const s = await world();
    const id = `${s.G2}.gate`;
    const r = await post(s.ann, { action: "pass-gate", key: `approval:${s.G2}:${id}:-`, text: "looks good", surface: "tui" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.item).toBeNull();
    const st = await s.k.step(id);
    expect(st.state).toBe("done");
    expect(st.rounds?.at(-1)?.gate).toMatchObject({ by: "ann", comment: "looks good" });
  });

  it("resume-step resumes a failed and a parked step", async () => {
    const s = await world();
    for (const [kind, id] of [
      ["failed", `${s.G2}.fail`],
      ["parked", `${s.G2}.park`],
    ] as const) {
      const r = await post(s.ann, { action: "resume-step", key: `${kind}:${s.G2}:${id}:-`, surface: "tui" });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.item).toBeNull();
      expect(["ready", "blocked"]).toContain((await s.k.step(id)).state);
    }
  });

  it("answer-question answers it; an empty answer is refused", async () => {
    const s = await world();
    const key = `question:-:${s.G2}.stall:${s.q1}`;
    const empty = await post(s.ann, { action: "answer-question", key, text: "  ", surface: "tui" });
    expect(empty.status).toBe(400);
    expect(empty.json.code).toBe("act-args");
    const r = await post(s.ann, { action: "answer-question", key, text: "main", surface: "tui" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.item).toBeNull();
    expect((await s.k.store.openQuestions()).some((q) => q.id === s.q1)).toBe(false);
  });

  it("refuses unknown actions, gate reject (with the command), mismatches, bad surfaces and unknown keys", async () => {
    const s = await world();
    const gateKey = `approval:${s.G2}:${s.G2}.gate:-`;
    const unknown = await post(s.ann, { action: "drop-goal", key: gateKey, surface: "tui" });
    expect(unknown.status).toBe(400);
    expect(unknown.json.code).toBe("act-unknown");
    const reject = await post(s.ann, { action: "reject-gate", key: gateKey, surface: "tui" });
    expect(reject.status).toBe(400);
    expect(reject.json.code).toBe("act-cli-only");
    expect(reject.json.command).toBe(`mesh step reject ${s.G2}.gate --reopen <steps> --comment "…"`);
    expect((await s.k.step(`${s.G2}.gate`)).state).toBe("ready");
    const mismatch = await post(s.ann, { action: "approve-plan", key: gateKey, planVersion: 1, surface: "tui" });
    expect(mismatch.status).toBe(400);
    expect(mismatch.json.code).toBe("act-mismatch");
    const paused = await post(s.ann, { action: "resume-step", key: `paused:${s.G2}:${s.G2}.pause:-`, surface: "tui" });
    expect(paused.status).toBe(400);
    expect(paused.json.code).toBe("act-mismatch");
    const surface = await post(s.ann, { action: "pass-gate", key: gateKey, surface: "web" });
    expect(surface.status).toBe(400);
    expect(surface.json.code).toBe("act-args");
    const gone = await post(s.ann, { action: "pass-gate", key: "approval:G999:G999.gate:-", surface: "tui" });
    expect(gone.status).toBe(409);
    expect(gone.json).toMatchObject({ code: "act-gone", item: null });
    // bob is not the goal owner: the gate is not in his list.
    const bob = await post(s.bob, { action: "pass-gate", key: gateKey, surface: "tui" });
    expect(bob.status).toBe(409);
    expect(bob.json.code).toBe("act-gone");
  });

  it("DaemonClient.attention and act", async () => {
    const s = await world();
    const c = new DaemonClient({ port: s.ann.daemon.port, key: s.ann.config.key });
    const list = await c.attention();
    const plan = find(list ?? [], (x) => x.kind === "approval" && x.goal === s.G1 && !x.step);
    const stale = await c.act({ action: "approve-plan", key: plan.key as string, planVersion: 1 });
    expect(stale).toMatchObject({ ok: false, status: 409, code: "act-stale" });
    const ok = await c.act({ action: "approve-plan", key: plan.key as string, planVersion: plan.planVersion });
    expect(ok).toMatchObject({ ok: true, item: null });
  });
});

describe("RL-58 WP4 act() against an older hub (no key, planVersion or act on items)", () => {
  const old: Attention[] = [
    { kind: "approval", text: "Plan v2 for G1 awaits approval", goal: "G1", at: 1 },
    { kind: "approval", text: "Gate R1 for G2 waits", goal: "G2", step: "G2.gate", at: 2 },
  ];
  const deps = (posts: { path: string; body: unknown }[]): ActDeps => ({
    attention: () => Promise.resolve(old),
    post: (path, body) => {
      posts.push({ path, body });
      return Promise.resolve({});
    },
  });

  it("refuses plan approval with act-hub-old and a clear error; nothing is sent", async () => {
    const posts: { path: string; body: unknown }[] = [];
    const r = await act({ action: "approve-plan", key: "approval:G1:-:-", planVersion: 2, surface: "tui" }, deps(posts));
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: "act-hub-old" });
    expect((r.body as { error: string }).error).toContain("mesh goal approve G1");
    expect(posts).toStrictEqual([]);
  });

  it("passes a gate by the derived key", async () => {
    const posts: { path: string; body: unknown }[] = [];
    const r = await act({ action: "pass-gate", key: "approval:G2:G2.gate:-", surface: "tui" }, deps(posts));
    expect(r.status).toBe(200);
    expect(posts).toStrictEqual([{ path: "/v1/steps/G2.gate/approve", body: {} }]);
  });

  it("a reject names the command made from the gate id", async () => {
    const r = await act({ action: "reject-gate", key: "approval:G2:G2.gate:-", surface: "tui" }, deps([]));
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ code: "act-cli-only", command: 'mesh step reject G2.gate --reopen <steps> --comment "…"' });
  });
});
