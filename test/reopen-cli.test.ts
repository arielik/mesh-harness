// RL-41 CLI against a World hub: `mesh items reopen`, the run's step and agent on `mesh items resolve`,
// and the `features:` line of `mesh --version` (AC-4). Written from docs/specs/RL-41.md.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { acc, fF, fG, IF, IG, LIN, REPO, Sk, type Json } from "./helpers/sink-kit.ts";

let k: Sk | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await k?.stop();
  k = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const AGENT = { key: "mesh-ai/needs-you-sweep", hash: "abcd1234".repeat(8) };

describe("RL-41 AC-4 mesh items reopen", { timeout: 120_000 }, () => {
  it("RL-41 AC-4 reopens, refuses before calling, sends the run's step and agent only in a run, prints features", async () => {
    const s = (k = await Sk.start());
    const G1 = await s.run();
    await s.raise(G1, [IF, IG]);
    await s.file(G1, [acc(fF), acc(fG)]);
    const rF = s.fs(await s.CG(), fF);
    const d = mkdtempSync(join(tmpdir(), "mesh-rl41-cli-"));
    dirs.push(d);
    const cli = (args: string[], env?: Record<string, string>) => s.r.cli(s.ann, args, { cwd: d, ...(env ? { env } : {}) });
    const calls = (r: { requests: string[] }) => r.requests.filter((x) => x.includes("/items/reopen"));

    // Inside a headless run: step and the run.json agent are sent; the resolve records the agent.
    const G = await s.r.goal(s.ann, [{ id: "sweep", repo: REPO, mode: "headless" }]);
    const step = `${G}.sweep`;
    expect((await s.r.act(s.ann, step, "claim", {})).status).toBe(200);
    const runId = "run-rl41";
    const runDir = join(s.ann.dir, "state", "runs", runId);
    mkdirSync(runDir, { recursive: true });
    const at = s.w.clock;
    writeFileSync(join(runDir, "run.json"), JSON.stringify({ runId, step, goal: G, repo: REPO, state: "running", acceptedAt: at, deadline: at + 3_600_000, sessionId: "00000000-0000-4000-8000-000000000000", checkout: d, dir: runDir, profile: { name: "default", sha256: "0".repeat(64), base: "read-only" }, budget: { turns: 10, minutes: 10 }, agent: { name: "needs-you-sweep", ...AGENT } }));
    const inRun = await cli(["items", "resolve", rF, "--evidence", "commit abc"], { MESH_STEP: step, MESH_RUN: runId });
    expect(inRun.code, inRun.err).toBe(0);
    expect(((await s.item(fF)).history as Json[]).at(-1)).toMatchObject({ kind: "resolve", decider: { kind: "agent", key: AGENT.key, hash: AGENT.hash } });
    // A stale MESH_STEP outside a run sends neither: a person's resolve, not refused for the step.
    const stale = await cli(["items", "resolve", LIN(), fG, "--evidence", "commit def"], { MESH_STEP: `${G}.nope` });
    expect(stale.code, stale.err).toBe(0);
    expect(((await s.item(fG)).history as Json[]).at(-1)).toMatchObject({ kind: "resolve", decider: { kind: "person", user: "ann" } });

    for (const args of [[rF], [rF, "--reason", "  "], [rF, "--reason", "x".repeat(501)], [LIN(), "--reason", "r"]]) {
      const res = await cli(["items", "reopen", ...args]);
      expect(res.code, args.join(" ")).toBe(2);
      expect(res.err.trim()).not.toBe("");
      expect(calls(res)).toStrictEqual([]);
    }
    s.tick();
    const ok = await cli(["items", "reopen", rF, "--reason", "x"]);
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out.trim()).toBe(`reopened ${fF} "T-F" to accepted; reopened 1 finding steps; skipped 0`);
    expect((await s.item(fF)).state).toBe("accepted");
    const refused = await cli(["items", "reopen", rF, "--reason", "x"]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(`${fF} has no resolve to undo`);

    const v = await cli(["--version"]);
    expect(v.code).toBe(0);
    const lines = v.out.trim().split("\n");
    expect(lines.at(-1), "the version stays the last line (mesh upgrade reads it)").toBe("0.0.0");
    const features = lines.filter((l) => l.startsWith("features: "));
    expect(features).toHaveLength(1);
    expect(features[0]?.split(" ").slice(1)).toContain("items-reopen");
  });
});
