// RL-54 AC-4 (REQ-WATCH-2, REQ-WATCH-5): the daemon pushes a running run's activity (docs/specs/RL-54.md,
// The daemon). HeadlessRuns with a fake hub link and a fake clock; the sync fact on a World daemon.

import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { World } from "../../test/helpers/world.ts";
import { HubRpcError, type HubLink } from "./hub-link.ts";
import { HeadlessRuns, type RunsDeps } from "./runs.ts";

const STEP = "G1.audit";
const RUN = "g1-audit-run1";
const T0 = 1_900_000_000_000;

type Call = { method: string; path: string; body: { runId?: string; entries?: { seq: number }[] } | undefined };

class Fake {
  dir = mkdtempSync(join(tmpdir(), "mesh-rl49-runs-"));
  runsDir = join(this.dir, "runs");
  runDir = join(this.runsDir, RUN);
  clock = T0;
  alive = true;
  runActivity = true;
  calls: Call[] = [];
  queued: unknown[] = [];
  /** Answers of the next activity pushes (status), in order; none: 200. */
  answers: number[] = [];
  offline = false;
  /** The next `/run` reports that answer 503. */
  runFails = 0;
  runs: HeadlessRuns;

  constructor() {
    mkdirSync(this.runDir, { recursive: true });
    writeFileSync(
      join(this.runDir, "run.json"),
      JSON.stringify({ runId: RUN, step: STEP, goal: "G1", repo: "svc", state: "running", acceptedAt: T0, deadline: T0 + 3_600_000, sessionId: "00000000-0000-4000-8000-000000000001", checkout: this.dir, dir: this.runDir, startedAt: T0, pid: 4242, startId: "s-4242", profile: { name: "default", sha256: "0".repeat(64), base: "read-only" }, budget: { turns: 30, minutes: 600 } }),
    );
    writeFileSync(join(this.runDir, "end.json"), JSON.stringify({ startedDone: true }));
    writeFileSync(join(this.runDir, "stream.jsonl"), "");
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the link's getters read the fake
    const f = this;
    const link = {
      get offline() {
        return f.offline;
      },
      rpc: async (method: string, path: string, body?: unknown) => {
        if (f.offline) throw new HubRpcError(503, "the hub is offline", { offline: true });
        f.calls.push({ method, path, body: body as Call["body"] });
        if (path.endsWith("/run") && f.runFails > 0) {
          f.runFails--;
          throw new HubRpcError(503, "simulated 503");
        }
        if (path.endsWith("/activity")) {
          const status = f.answers.shift() ?? 200;
          if (status !== 200) throw new HubRpcError(status, `simulated ${status}`);
          return { stored: (body as { entries: unknown[] }).entries.length };
        }
        if (method === "GET") return { context: { step: { id: STEP, state: "done", rounds: [] } } };
        return {};
      },
      queue: (c: unknown) => void f.queued.push(c),
      enqueue: (c: unknown) => void f.queued.push(c),
    } as unknown as HubLink;
    const deps: RunsDeps & { runActivity: () => boolean } = {
      runner: {
        start: async () => ({ ok: false, error: "not in this test" }),
        alive: () => f.alive,
        kill: async () => undefined,
        git: async () => ({ code: 0, stdout: "", stderr: "" }),
      },
      runsDir: this.runsDir,
      claudeBin: "claude",
      meshCommand: ["mesh"],
      workspaceRoots: () => [this.dir],
      findCheckout: async () => undefined,
      staleCheckout: () => ({ behind: 200, action: "off" }),
      link: () => link,
      machineId: () => "m-1",
      secrets: () => [],
      liveCount: () => 0,
      maxSessions: () => undefined,
      pendingCallPaths: () => [],
      sessions: () => [],
      repoForCwd: () => undefined,
      registerRunSession: async () => undefined,
      endRunSessions: () => undefined,
      now: () => f.clock,
      log: () => undefined,
      runActivity: () => f.runActivity,
    };
    this.runs = new HeadlessRuns(deps);
    this.runs.load();
  }
  /** Append `n` assistant text lines (one entry each). */
  lines(n: number, tag = "t"): void {
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push(JSON.stringify({ type: "assistant", message: { id: `${tag}${i}`, content: [{ type: "text", text: `${tag} ${i}` }] } }));
    appendFileSync(join(this.runDir, "stream.jsonl"), `${out.join("\n")}\n`);
  }
  pushes(): Call[] {
    return this.calls.filter((c) => c.method === "POST" && c.path === `/v1/steps/${STEP}/activity`);
  }
  state(): { offset?: number; seq?: number; stopped?: number } {
    const p = join(this.runDir, "activity.json");
    return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as { offset?: number; seq?: number; stopped?: number }) : {};
  }
  async tick(ms = 0): Promise<void> {
    this.clock += ms;
    await this.runs.reconcile();
  }
  stop(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

const fakes: Fake[] = [];
const fake = () => {
  const f = new Fake();
  fakes.push(f);
  return f;
};
afterEach(() => {
  for (const f of fakes.splice(0)) f.stop();
});

const seqs = (c: Call | undefined) => (c?.body?.entries ?? []).map((e) => e.seq);

describe("RL-watch AC-4 daemon push", () => {
  it("RL-watch AC-4 pushes new lines at most every 5 s and advances activity.json", async () => {
    const f = fake();
    f.lines(2);
    await f.tick();
    expect(f.pushes().map(seqs)).toStrictEqual([[1, 2]]);
    expect(f.pushes()[0]?.body?.runId).toBe(RUN);
    const size = readFileSync(join(f.runDir, "stream.jsonl")).length;
    expect(f.state()).toMatchObject({ offset: size, seq: 2 });
    f.lines(1, "u");
    await f.tick(1_000);
    expect(f.pushes()).toHaveLength(1);
    await f.tick(4_000);
    expect(f.pushes().map(seqs)).toStrictEqual([[1, 2], [3]]);
    expect(f.state().seq).toBe(3);
    // A half line waits for its end.
    appendFileSync(join(f.runDir, "stream.jsonl"), '{"type":"assistant","message":{"content":[{"type":"text","text":"half');
    await f.tick(5_000);
    expect(f.pushes()).toHaveLength(2);
    expect(f.queued).toStrictEqual([]);
  });

  it("RL-watch AC-4 350 pending go in 4 sequential calls in one tick", async () => {
    const f = fake();
    f.lines(350);
    await f.tick();
    expect(f.pushes().map((c) => c.body?.entries?.length)).toStrictEqual([100, 100, 100, 50]);
    expect(seqs(f.pushes()[3]).at(-1)).toBe(350);
  });

  it("RL-watch AC-4 a 5xx is sent again next tick; a 403 stops the run's pushes", async () => {
    const f = fake();
    f.lines(3);
    f.answers = [502];
    await f.tick();
    expect(f.state().seq ?? 0).toBe(0);
    await f.tick(5_000);
    expect(f.pushes().map(seqs)).toStrictEqual([[1, 2, 3], [1, 2, 3]]);
    expect(f.state().seq).toBe(3);
    f.lines(1);
    f.answers = [403];
    await f.tick(5_000);
    expect(f.state().stopped).toBe(403);
    f.lines(1);
    await f.tick(5_000);
    await f.tick(5_000);
    expect(f.pushes()).toHaveLength(3);
  });

  it("RL-watch AC-4 offline: nothing is queued", async () => {
    const f = fake();
    f.lines(2);
    f.offline = true;
    await f.tick();
    expect(f.calls).toStrictEqual([]);
    expect(f.queued).toStrictEqual([]);
    expect(f.state().seq ?? 0).toBe(0);
    f.offline = false;
    await f.tick(5_000);
    expect(f.pushes().map(seqs)).toStrictEqual([[1, 2]]);
  });

  it("RL-watch AC-4 with 600 pending only the newest 500 are sent", async () => {
    const f = fake();
    f.lines(600);
    await f.tick();
    const sent = f.pushes().flatMap(seqs);
    expect(sent).toHaveLength(500);
    expect(sent[0]).toBe(101);
    expect(sent.at(-1)).toBe(600);
  });

  it("RL-watch AC-4 the last push comes before the finished report", async () => {
    const f = fake();
    f.lines(1);
    await f.tick();
    f.lines(2, "end");
    writeFileSync(join(f.runDir, "exit"), "0");
    f.alive = false;
    await f.tick(500);
    const iPush = f.calls.findLastIndex((c) => c.path.endsWith("/activity"));
    const iFinished = f.calls.findIndex((c) => c.method === "POST" && c.path === `/v1/steps/${STEP}/run`);
    expect(iFinished).toBeGreaterThan(-1);
    expect(iPush).toBeGreaterThan(-1);
    expect(iPush).toBeLessThan(iFinished);
    expect(seqs(f.calls[iPush])).toStrictEqual([2, 3]);
  });

  it("RL-watch AC-4 r1 N2 no push until the hub has the started report", async () => {
    const f = fake();
    writeFileSync(join(f.runDir, "end.json"), JSON.stringify({}));
    f.runFails = 1;
    f.lines(2);
    await f.tick();
    expect(f.pushes()).toStrictEqual([]);
    await f.tick(5_000);
    expect(seqs(f.pushes()[0])).toStrictEqual([1, 2]);
  });

  it("RL-watch AC-4 runActivity false: no push", async () => {
    const f = fake();
    f.runActivity = false;
    f.lines(2);
    await f.tick();
    await f.tick(5_000);
    expect(f.pushes()).toStrictEqual([]);
  });
});

describe("RL-watch AC-4 sync fact", { timeout: 60_000 }, () => {
  let w: World | undefined;
  afterEach(async () => {
    await w?.stop();
    w = undefined;
  });
  it("RL-watch AC-4 the sync carries runActivity, false when turned off", async () => {
    w = new World();
    await w.start(["ann"]);
    const p = await w.person("ann", "svc", { headless: {} });
    await w.flush();
    expect(p.syncs.at(-1)?.machine?.runActivity).toBe(true);
    await w.restart(p, { runActivity: false } as never);
    await w.flush();
    expect(p.syncs.at(-1)?.machine?.runActivity).toBe(false);
  });
});
