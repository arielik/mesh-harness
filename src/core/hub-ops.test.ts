// RL-46 AC-12 and the builder part of AC-17: `hubOps` of src/core/hub-ops.ts (REQ-PR-10) builds
// each request of the CLI commands of REQ-PR-11 with the same method, path and body as 0.1.64, and
// has the six builders (ten requests) and no other. Written from docs/specs/RL-46.md only, blind to
// the implementation. The module is loaded at run time, so a missing module fails each test here
// (it is never skipped) and the rest of the suite still runs.

import { describe, expect, it } from "vitest";

interface HubRequest {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
}
type Builder = (a: Record<string, unknown>) => HubRequest;

async function hubOps(): Promise<Record<string, Builder>> {
  const m = (await import(/* @vite-ignore */ new URL("./hub-ops.ts", import.meta.url).href)) as { hubOps?: Record<string, Builder> };
  expect(m.hubOps, "src/core/hub-ops.ts exports hubOps").toBeDefined();
  return m.hubOps as Record<string, Builder>;
}

/**
 * The literal requests of the CLI at 0.1.64 (src/cli/offer-commands.ts, hub-commands.ts,
 * pulse-commands.ts). `mesh pulse pause|resume` call `post(path)`, whose default body is `{}`.
 */
const LITERAL: { cmd: string; op: string; args: Record<string, unknown>; req: HubRequest }[] = [
  { cmd: "mesh assign G1.a --to box", op: "assign", args: { target: "G1.a", to: "box", stick: false }, req: { method: "POST", path: "/v1/steps/G1.a/assign", body: { to: "box", stick: false } } },
  { cmd: "mesh assign G1 --to box --stick --note x", op: "assign", args: { target: "G1", to: "box", stick: true, note: "x" }, req: { method: "POST", path: "/v1/goals/G1/assign", body: { to: "box", stick: true, note: "x" } } },
  { cmd: "mesh assign G1.a --to box/s1", op: "assign", args: { target: "G1.a", to: "box/s1", stick: false }, req: { method: "POST", path: "/v1/steps/G1.a/assign", body: { to: "box/s1", stick: false } } },
  { cmd: "mesh withdraw G1.a", op: "withdraw", args: { target: "G1.a" }, req: { method: "POST", path: "/v1/steps/G1.a/withdraw", body: {} } },
  { cmd: "mesh withdraw G1", op: "withdraw", args: { target: "G1" }, req: { method: "POST", path: "/v1/goals/G1/withdraw", body: {} } },
  { cmd: "mesh take G1.a", op: "take", args: { step: "G1.a" }, req: { method: "POST", path: "/v1/steps/G1.a/take", body: {} } },
  { cmd: "mesh stop G1.a wrong base", op: "stopRun", args: { step: "G1.a", reason: "wrong base" }, req: { method: "POST", path: "/v1/steps/G1.a/stop-run", body: { reason: "wrong base" } } },
  { cmd: "mesh pulse fire p-1", op: "pulse", args: { id: "p-1", op: "fire" }, req: { method: "POST", path: "/v1/pulses/p-1/fire", body: {} } },
  { cmd: "mesh pulse fire p-1 --trial", op: "pulse", args: { id: "p-1", op: "fire", trial: true }, req: { method: "POST", path: "/v1/pulses/p-1/fire", body: { trial: true } } },
];

describe("RL-46 AC-12 hubOps against the literal requests of 0.1.64", () => {
  it("test_AC12_each_command_request_equals_the_builder", async () => {
    const ops = await hubOps();
    for (const row of LITERAL) {
      const f = ops[row.op];
      expect(typeof f, row.op).toBe("function");
      const r = (f as Builder)(row.args);
      expect({ method: r.method, path: r.path, ...(r.body !== undefined ? { body: r.body } : {}) }, row.cmd).toEqual(row.req);
    }
  });

  it("test_AC12_pulse_pause_and_resume", async () => {
    const ops = await hubOps();
    for (const op of ["pause", "resume"]) expect((ops.pulse as Builder)({ id: "p-1", op }), op).toEqual({ method: "POST", path: `/v1/pulses/p-1/${op}`, body: {} });
  });
});

describe("RL-46 AC-17 the builders", () => {
  it("test_AC17_six_builders_and_no_other", async () => {
    const ops = await hubOps();
    expect(Object.keys(ops).sort()).toEqual(["assign", "message", "pulse", "stopRun", "take", "withdraw"]);
  });

  it("test_AC17_ten_requests", async () => {
    const ops = await hubOps();
    const b = ops as Record<string, Builder>;
    const all = [
      b.assign?.({ target: "G1.a", to: "m1", stick: false }),
      b.assign?.({ target: "G1", to: "m1", stick: true }),
      b.withdraw?.({ target: "G1.a" }),
      b.withdraw?.({ target: "G1" }),
      b.take?.({ step: "G1.a" }),
      b.stopRun?.({ step: "G1.a", reason: "r" }),
      b.pulse?.({ id: "p-1", op: "pause" }),
      b.pulse?.({ id: "p-1", op: "resume" }),
      b.pulse?.({ id: "p-1", op: "fire" }),
      b.message?.({ to: "m1/s1", text: "t" }),
    ].map((r) => `${r?.method} ${r?.path}`);
    expect(all).toEqual([
      "POST /v1/steps/G1.a/assign",
      "POST /v1/goals/G1/assign",
      "POST /v1/steps/G1.a/withdraw",
      "POST /v1/goals/G1/withdraw",
      "POST /v1/steps/G1.a/take",
      "POST /v1/steps/G1.a/stop-run",
      "POST /v1/pulses/p-1/pause",
      "POST /v1/pulses/p-1/resume",
      "POST /v1/pulses/p-1/fire",
      "POST /v1/messages",
    ]);
  });

  it("test_AC17_the_optional_fields", async () => {
    const ops = await hubOps();
    expect((ops.take as Builder)({ step: "G1.a", sid: "s-1" })).toMatchObject({ method: "POST", path: "/v1/steps/G1.a/take", body: { sid: "s-1" } });
    expect((ops.assign as Builder)({ target: "G1.a", to: "m1", stick: false, note: "n", sid: "s-1" }).body).toEqual({ to: "m1", stick: false, note: "n", sid: "s-1" });
    expect((ops.message as Builder)({ to: "m1/s-1", text: "MESH: x\n> y" })).toEqual({ method: "POST", path: "/v1/messages", body: { to: "m1/s-1", text: "MESH: x\n> y" } });
    expect((ops.pulse as Builder)({ id: "p-1", op: "fire", trial: true }).body).toEqual({ trial: true });
  });

  it("test_AC17_each_path_segment_is_encoded", async () => {
    const ops = await hubOps();
    expect((ops.assign as Builder)({ target: "G1.a b", to: "m1", stick: false }).path).toBe("/v1/steps/G1.a%20b/assign");
    expect((ops.withdraw as Builder)({ target: "G/1" }).path).toBe("/v1/goals/G%2F1/withdraw");
    expect((ops.take as Builder)({ step: "G1.a?x" }).path).toBe("/v1/steps/G1.a%3Fx/take");
    expect((ops.stopRun as Builder)({ step: "G1.#", reason: "r" }).path).toBe("/v1/steps/G1.%23/stop-run");
    expect((ops.pulse as Builder)({ id: "p 1", op: "fire" }).path).toBe("/v1/pulses/p%201/fire");
  });
});
