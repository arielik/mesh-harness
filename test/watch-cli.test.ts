// RL-49 AC-6 (REQ-WATCH-4): `GET /local/activity` and `mesh watch` against a World hub and daemon
// (docs/specs/RL-49.md, The daemon, The TUI and the CLI). Written from the spec only.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Relay } from "./helpers/relay-kit.ts";

let r: Relay | undefined;
afterEach(async () => {
  await r?.stop();
  r = undefined;
});

const j = (v: unknown) => JSON.stringify(v);

describe("RL-watch AC-6 local read and mesh watch", { timeout: 120_000 }, () => {
  it("RL-watch AC-6 local run with the hub down, a hub step, --once, none, features", async () => {
    r = await Relay.start(["ann"]);
    const ann = await r.headlessPerson("ann");
    const other = await r.w.login("ann", { hostname: "ann-runner" });

    // A step run on another machine of ann: read through the hub.
    const G = await r.goal(ann, [{ id: "remote" }, { id: "never" }]);
    const remote = `${G}.remote`;
    expect((await r.act(other.token, remote, "claim", {})).status).toBe(200);
    expect((await r.act(other.token, remote, "run", { state: "started", runId: "rr1" })).status).toBe(200);
    const pushed = await r.call(other.token, "POST", `/v1/steps/${remote}/activity`, {
      runId: "rr1",
      entries: [
        { seq: 1, at: Date.UTC(2026, 11, 16, 9, 30, 5), kind: "tool", tool: "Bash", text: "git status" },
        { seq: 2, at: Date.UTC(2026, 11, 16, 9, 30, 9), kind: "text", text: "the tree is clean" },
      ],
    });
    expect(pushed.status, j(pushed.json)).toBe(200);
    const viaHub = await r.local(ann, "GET", `/local/activity?step=${remote}`);
    expect(viaHub.status, j(viaHub.json)).toBe(200);
    expect(viaHub.json).toMatchObject({ step: remote, runId: "rr1", state: "running", next: 2 });
    expect(viaHub.json.entries.map((e: { text: string }) => e.text)).toStrictEqual(["git status", "the tree is clean"]);

    const once = await r.cli(ann, ["watch", remote, "--once"]);
    expect(once.code, once.err).toBe(0);
    expect(once.out).toContain("09:30:05");
    expect(once.out).toMatch(/tool\s+Bash\s+git status/);
    expect(once.out).toContain("the tree is clean");
    const none = await r.cli(ann, ["watch", `${G}.never`, "--once"]);
    expect(none.code).toBe(1);
    expect(`${none.out}${none.err}`).toContain(`${G}.never has no headless run`);

    // A run of this machine: mapped from its own stream, with the hub down.
    const runId = "g1-local-run";
    const dir = join(ann.runsDir as string, runId);
    mkdirSync(dir, { recursive: true });
    const at = r.w.clock;
    writeFileSync(join(dir, "run.json"), j({ runId, step: `${G}.local`, goal: G, repo: "svc", state: "finished", exit: "success", acceptedAt: at, deadline: at + 3_600_000, sessionId: "00000000-0000-4000-8000-000000000009", checkout: ann.repoDir, dir, startedAt: at, endedAt: at + 1_000, profile: { name: "default", sha256: "0".repeat(64), base: "read-only" }, budget: { turns: 10, minutes: 10 } }));
    writeFileSync(
      join(dir, "stream.jsonl"),
      [
        j({ type: "system", subtype: "init", model: "claude-opus-5-5" }),
        j({ type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "/w/a.ts" } }] } }),
        j({ type: "result", subtype: "success", num_turns: 1 }),
        "",
      ].join("\n"),
    );
    await r.w.restart(ann);
    await r.w.stopHub();
    const local = await r.local(ann, "GET", `/local/activity?run=${runId}`);
    expect(local.status, j(local.json)).toBe(200);
    expect(local.json).toMatchObject({ runId, step: `${G}.local`, goal: G, state: "ended", next: 3 });
    expect(local.json.entries.map((e: { kind: string; text: string }) => `${e.kind} ${e.text}`)).toStrictEqual(["status started · model claude-opus-5-5", "tool /w/a.ts", "result ended: success · 1 turns"]);
    const page = await r.local(ann, "GET", `/local/activity?run=${runId}&after=1&limit=1`);
    expect(page.json.entries.map((e: { seq: number }) => e.seq)).toStrictEqual([2]);

    const v = await r.cli(ann, ["--version"]);
    expect(v.out.trim().split("\n")[0]?.split(" ").slice(1)).toContain("run-watch");
    await r.w.startHubAgain();
  });
});
