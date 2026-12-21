// RL-52 the daemon chooses the checkout (docs/specs/RL-52.md): the daemon.json keys (AC-7), the
// agent report of the best checkout (AC-8), headless runs (AC-9, AC-10), the MM-3 launch (AC-12),
// the grep check (AC-14) and a choice made from a new scan at each offer (AC-18). Written from the
// spec only, blind to the implementation.
//
// The World kit option `headless.realCheckouts` (test/helpers/world.ts): no `findCheckout` dep, and
// the root `<dir>` holds two real clones of one bare origin, `<dir>/svc` (the newest commit, then
// the agent commit of the relay kit) and `<dir>/v6worktree/svc` (the oldest commit). The origin
// is in its own temporary folder; the origin URL is `https://example.org/team/svc.git`. No test
// runs `git fetch`, and no test reads or writes under the person's folders.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DaemonConfig, resolvePaths } from "../src/protocol/index.ts";
import { mesh } from "./helpers/aide-session-kit.ts";
import { behindBy, cloneTo, dropTrackingRefs, freshAgain, makeOrigin, tempDirs } from "./helpers/git-real.ts";
import { holdingRunner, Relay, until, type PlanIn } from "./helpers/relay-kit.ts";
import type { HeadlessOptions, Json, Person } from "./helpers/world.ts";

let r: Relay | undefined;
const tmp = tempDirs();
afterEach(async () => {
  await r?.stop();
  r = undefined;
  tmp.cleanup();
});

const ROOT_SRC = join(import.meta.dirname, "..", "src");
const STALE_REFUSE = { behind: 200, action: "refuse" };
const STALE_OFF = { behind: 200, action: "off" };

interface K {
  r: Relay;
  ann: Person;
  /** ann's other login: its offers to ann's machine are auto (accept `self`). */
  self: string;
  /** `<dir>/svc`, the main checkout. */
  main: string;
  /** `<dir>/v6worktree/svc`, the older clone. */
  old: string;
}

/** ann's machine with the real clones under its root (AC-9 kit); `config`: extra daemon.json keys (a restart). */
async function kit(o: { config?: Record<string, unknown>; headless?: HeadlessOptions; share?: "me" | "all"; repo?: string } = {}): Promise<K> {
  r = await Relay.start(["ann", "bob"]);
  const ann = await r.headlessPerson("ann", { nick: "hl", headless: { ...o.headless, realCheckouts: true }, ...(o.repo ? { repo: o.repo } : {}), ...(o.share ? { person: { shareSessions: o.share } } : {}) });
  if (o.config) await r.w.restart(ann, o.config as never);
  const self = await r.otherLogin("ann");
  await r.w.flush();
  return { r, ann, self, main: ann.repoDir, old: join(ann.dir, "v6worktree", ann.repo) };
}

/** A goal of ann with one step (headless unless `mode` says else); the fake gets an empty script. */
async function step(k: K, s: PlanIn): Promise<string> {
  const G = await k.r.goal(k.self, [s]);
  const id = `${G}.${s.id}`;
  k.r.script(id, []);
  return id;
}

/** Offer `id` to ann's machine (auto) and let the daemon pull it; the message. */
async function offer(k: K, id: string): Promise<Json> {
  const msg = await k.r.autoOffer(k.ann, id, k.self);
  await k.r.pull(k.ann);
  return msg;
}

/** The run of `id` (the local run list) and its `run.json`. */
async function runFile(k: K, id: string): Promise<{ run: Json; file: Json }> {
  expect(await until(async () => (await k.r.runs(k.ann)).some((x) => x.step === id), 10_000), `a run of ${id}`).toBe(true);
  const run = await k.r.runOf(k.ann, id);
  const file = JSON.parse(readFileSync(join(k.r.runDir(k.ann, run), "run.json"), "utf8")) as Json;
  return { run, file };
}

const startLine = (id: string, dir: string) => new RegExp(`^run \\S+: started ${id.replace(/\./g, "\\.")} \\(pid \\d+\\) in ${dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} at [0-9a-f]{12}$`);
const runDirs = (p: Person): string[] => (p.runsDir && existsSync(p.runsDir) ? readdirSync(p.runsDir) : []);

// =============================================================================================

describe("RL-52 AC-7 the daemon.json keys", { timeout: 60_000 }, () => {
  const BASE = { port: 31997, key: "k".repeat(32), workspaceRoots: ["/w"], notify: "off" };

  it("RL-52 AC-7 bad values parse as no key; staleCheckout {} gets the defaults; a valid map is kept", () => {
    const bad = DaemonConfig.parse({ ...BASE, checkouts: 5, staleCheckout: { action: "stop" } }) as Json;
    expect("checkouts" in bad && bad.checkouts !== undefined).toBe(false);
    expect("staleCheckout" in bad && bad.staleCheckout !== undefined).toBe(false);
    expect(bad).toMatchObject(BASE);
    const def = DaemonConfig.parse({ ...BASE, staleCheckout: {} }) as Json;
    expect(def.staleCheckout).toStrictEqual({ behind: 200, action: "warn" });
    const map = { svc: "~/w/svc", "example.org/team/x": "/abs/x", bad: 5 };
    const good = DaemonConfig.parse({ ...BASE, checkouts: map, staleCheckout: { behind: 50, action: "refuse" } }) as Json;
    expect(good.checkouts).toStrictEqual(map);
    expect(good.staleCheckout).toStrictEqual({ behind: 50, action: "refuse" });
    for (const behind of [0, 1_000_001, 2.5]) expect((DaemonConfig.parse({ ...BASE, staleCheckout: { behind } }) as Json).staleCheckout, String(behind)).toBeUndefined();
  });

  it("RL-52 AC-7 mesh setup --notify off writes checkouts and staleCheckout back unchanged", async () => {
    const root = tmp.make();
    const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
    const runner = async (cmd: string, args: readonly string[]) => (args[0] === "--version" && cmd === "claude" ? ok("2.1.349 (Claude Code)\n") : ok());
    const first = await mesh(undefined, ["setup", "--port", "31997"], { root, runner });
    expect(first.code, first.err).toBe(0);
    const file = join(root, "daemon.json");
    const checkouts = { "vpc-node-agent": "~/vpc-devel/vpc-node-agent", svc: "/abs/svc" };
    const staleCheckout = { behind: 300, action: "refuse" };
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), checkouts, staleCheckout }, null, 2));
    const r2 = await mesh(undefined, ["setup", "--notify", "off"], { root, runner });
    expect(r2.code, r2.err).toBe(0);
    const after = JSON.parse(readFileSync(file, "utf8"));
    expect(after.notify).toBe("off");
    expect(after.checkouts).toStrictEqual(checkouts);
    expect(after.staleCheckout).toStrictEqual(staleCheckout);
  });
});

// =============================================================================================

describe("RL-52 AC-8 the agent report comes from the best checkout", { timeout: 60_000 }, () => {
  // The repo is `vpc-node-agent`, as in the bug report: `svc` sorts before `v6worktree`, so the scan
  // order alone would already give the right copy and the test could not see the ranking.
  it("RL-52 AC-8 v6worktree/<repo> has old, <repo> has backlog-filer: the report of the repo has backlog-filer and not old", async () => {
    r = await Relay.start(["ann"]);
    const ann = await r.w.person("ann", "vpc-node-agent", { shareSessions: "me", headless: { realCheckouts: true } });
    const put = (dir: string, name: string) => {
      mkdirSync(join(dir, ".claude", "agents"), { recursive: true });
      writeFileSync(join(dir, ".claude", "agents", `${name}.md`), `---\nname: ${name}\ndescription: ${name} agent\n---\nYou are ${name}.\n`);
    };
    put(join(ann.dir, "v6worktree", "vpc-node-agent"), "old");
    put(ann.repoDir, "backlog-filer");
    const mark = ann.syncs.length;
    await r.w.restart(ann, {});
    await r.w.flush();
    const reported = () => ann.syncs.slice(mark).filter((s) => s.machine && Array.isArray(s.machine.agents));
    expect(await until(() => reported().length > 0, 5_000), "an agent report after the restart").toBe(true);
    const names = (reported().at(-1)?.machine.agents as Json[]).filter((a) => a.repo === "example.org/team/vpc-node-agent").map((a) => a.name);
    expect(names).toContain("backlog-filer");
    expect(names).not.toContain("old");
  });
});

// =============================================================================================

describe("RL-52 REQ-CK-3 and REQ-CK-5 the daemon side of the map and of staleCheckout", { timeout: 60_000 }, () => {
  // Diff review r1 N2: these paths had no daemon test.
  const OTHER = { id: "example.org/team/other", name: "other" };

  it("RL-52 REQ-CK-3 a valid mapped folder outside the roots is in the repo inventory and the agent report; with no roots it is not", async () => {
    r = await Relay.start(["ann"]);
    const ann = await r.w.person("ann", "svc", { shareSessions: "me", headless: { realCheckouts: true } });
    const d = tmp.make();
    const other = cloneTo(makeOrigin(join(d, "origins"), "other", 2).origin, join(d, "elsewhere", "other"), "other");
    mkdirSync(join(other, ".claude", "agents"), { recursive: true });
    writeFileSync(join(other, ".claude", "agents", "filer.md"), "---\nname: filer\ndescription: filer agent\n---\nYou are filer.\n");
    /** The last inventory and agent report after a restart with `change`. */
    const report = async (change: Record<string, unknown>) => {
      const mark = ann.syncs.length;
      await r?.w.restart(ann, change as never);
      await r?.w.flush();
      const sent = (key: string) => ann.syncs.slice(mark).filter((s) => s.machine && Array.isArray(s.machine[key]));
      expect(await until(() => sent("repos").length > 0 && sent("agents").length > 0, 5_000), "an inventory and an agent report after the restart").toBe(true);
      return { repos: sent("repos").at(-1)?.machine.repos as Json[], agents: sent("agents").at(-1)?.machine.agents as Json[] };
    };
    const withMap = await report({ checkouts: { other } });
    expect(withMap.repos).toEqual(expect.arrayContaining([OTHER]));
    expect(withMap.repos.some((x) => x.name === "svc")).toBe(true);
    expect(withMap.agents.filter((a) => a.repo === OTHER.id).map((a) => a.name)).toStrictEqual(["filer"]);
    const noRoots = await report({ checkouts: { other }, workspaceRoots: [] });
    expect(noRoots.repos).not.toEqual(expect.arrayContaining([OTHER]));
    expect(noRoots.agents.some((a) => a.repo === OTHER.id)).toBe(false);
  });

  it("RL-52 REQ-CK-5 a staleCheckout value that is not valid in daemon.json gives one log line with the defaults", async () => {
    r = await Relay.start(["ann"]);
    const ann = await r.w.person("ann", "svc", { headless: { realCheckouts: true } });
    const home = tmp.make();
    const paths = resolvePaths({}, home);
    mkdirSync(paths.configDir, { recursive: true });
    writeFileSync(paths.daemonConfig, JSON.stringify({ staleCheckout: { behind: 200, action: "stop" } }));
    const line = "daemon.json staleCheckout is not valid; behind 200, action warn apply";
    expect(ann.logs).not.toContain(line);
    await r.w.restart(ann, {}, { daemon: { paths } });
    expect(ann.logs.filter((l) => l === line)).toHaveLength(1);
  });
});

// =============================================================================================

describe("RL-52 AC-9 a headless run uses the main checkout", { timeout: 60_000 }, () => {
  it("RL-52 AC-9 the offer accepts; run.json names <root>/svc, main, 2 candidates; the log names the checkout and its HEAD", async () => {
    const k = await kit();
    const id = await step(k, { id: "h", mode: "headless" });
    await offer(k, id);
    const { run, file } = await runFile(k, id);
    expect(run.checkout).toBe(k.main);
    expect(file.checkout).toBe(k.main);
    expect(file.checkoutPick).toMatchObject({ why: "main", candidates: 2 });
    expect(file.checkoutPick.head).toMatch(/^[0-9a-f]{40}$/);
    expect(k.ann.logs.some((l) => l.startsWith(`checkout of svc: ${k.main} at `)), JSON.stringify(k.ann.logs)).toBe(true);
    expect(await until(() => k.ann.logs.some((l) => startLine(id, k.main).test(l)), 10_000), JSON.stringify(k.ann.logs.filter((l) => l.startsWith("run ")))).toBe(true);
  });
});

describe("RL-52 AC-9 the case of the bug report", { timeout: 60_000 }, () => {
  it("RL-52 AC-9 vpc-node-agent: the run uses <root>/vpc-node-agent, not <root>/v6worktree/vpc-node-agent (which sorts first)", async () => {
    const k = await kit({ repo: "vpc-node-agent" });
    expect(k.main).toBe(join(k.ann.dir, "vpc-node-agent"));
    const id = await step(k, { id: "h", mode: "headless", repo: "vpc-node-agent" });
    await offer(k, id);
    const { file } = await runFile(k, id);
    expect(file.checkout).toBe(k.main);
    expect(file.checkout).not.toBe(k.old);
    expect(file.checkoutPick).toMatchObject({ why: "main", candidates: 2 });
  });
});

describe("RL-52 AC-10 the staleness check of a headless run", { timeout: 60_000 }, () => {
  it("RL-52 AC-10 default config: 250 behind origin/main starts, with a warning and checkoutPick stale", async () => {
    const k = await kit();
    behindBy(k.main, 250);
    const id = await step(k, { id: "h", mode: "headless" });
    await offer(k, id);
    const { file } = await runFile(k, id);
    expect(file.checkout).toBe(k.main);
    expect(file.checkoutPick).toMatchObject({ behind: 250, ref: "origin/main", stale: true });
    expect(k.ann.logs).toContain(`checkout ${k.main} is 250 commits behind origin/main (staleCheckout.behind 200); it is used`);
    expect(await until(() => k.ann.logs.some((l) => startLine(id, k.main).test(l)), 10_000)).toBe(true);
  });

  it("RL-52 AC-10 action refuse: the offer is declined with a note that names no folder, and no run directory is made", async () => {
    const k = await kit({ config: { staleCheckout: STALE_REFUSE } });
    behindBy(k.main, 250);
    const id = await step(k, { id: "h", mode: "headless" });
    await offer(k, id);
    expect(await until(async () => (await k.r.stepOf(id)).offer?.state === "declined", 10_000), `declined: ${JSON.stringify((await k.r.stepOf(id)).offer)}`).toBe(true);
    const note = (await k.r.stepOf(id)).offer.note as string;
    expect(note).toBe("the checkout of svc on this machine is 250 commits behind origin/main (limit 200)");
    expect(note).not.toContain(k.ann.dir);
    expect(note).not.toMatch(/\/(tmp|home|w)\//);
    expect(runDirs(k.ann)).toStrictEqual([]);
    expect(k.ann.logs.some((l) => l.startsWith(`checkout ${k.main} is 250 commits behind origin/main`) && l.endsWith("; refused"))).toBe(true);
  });

  it("RL-52 AC-10 action off: no rev-list call, and the run starts from the main checkout", async () => {
    const h = holdingRunner({ hold: false });
    const k = await kit({ config: { staleCheckout: STALE_OFF }, headless: { runner: h.runner } });
    behindBy(k.main, 250);
    const id = await step(k, { id: "h", mode: "headless" });
    await offer(k, id);
    const { file } = await runFile(k, id);
    expect(file.checkout).toBe(k.main);
    expect(file.checkoutPick).toMatchObject({ why: "main", candidates: 2 });
    expect(file.checkoutPick.stale).toBeUndefined();
    expect(h.gits.filter((c) => c.args[0] === "rev-list")).toStrictEqual([]);
  });

  it("RL-52 AC-10 no remote-tracking ref and action refuse: the run starts and the log says the count is unknown", async () => {
    const k = await kit({ config: { staleCheckout: STALE_REFUSE } });
    dropTrackingRefs(k.main);
    const id = await step(k, { id: "h", mode: "headless" });
    await offer(k, id);
    const { file } = await runFile(k, id);
    expect(file.checkout).toBe(k.main);
    expect(k.ann.logs.some((l) => l.startsWith(`checkout ${k.main}: behind count unknown (`)), JSON.stringify(k.ann.logs)).toBe(true);
    expect(await until(() => k.ann.logs.some((l) => startLine(id, k.main).test(l)), 10_000)).toBe(true);
  });
});

// =============================================================================================

describe("RL-52 AC-12 the MM-3 launch gets the chosen folder", { timeout: 60_000 }, () => {
  const acked = (p: Person, id: number) => p.acks.filter((a) => a.id === id);

  it("RL-52 AC-12 roots with v6worktree/svc and svc: launchStep gets <root>/svc; with no roots it gets svc, also with a map", async () => {
    const k = await kit({ config: { assignments: "launch" } });
    const a = await step(k, { id: "a" });
    await offer(k, a);
    expect(await until(() => k.ann.launches.length > 0, 5_000), "a launch").toBe(true);
    expect(k.ann.launches).toStrictEqual([{ repo: k.main, step: a }]);
    await k.r.w.restart(k.ann, { workspaceRoots: [], checkouts: { svc: k.main } } as never);
    await k.r.w.flush();
    const b = await step(k, { id: "b" });
    await offer(k, b);
    expect(await until(() => k.ann.launches.length > 1, 5_000), "a second launch").toBe(true);
    expect(k.ann.launches[1]).toStrictEqual({ repo: "svc", step: b });
  });

  it("RL-52 AC-12 refuse, maxSessions 1, a stale checkout: no launch, the offer is listed, the reservation is gone", async () => {
    const k = await kit({ config: { assignments: "launch", maxSessions: 1, staleCheckout: STALE_REFUSE } });
    behindBy(k.main, 250);
    const a = await step(k, { id: "a" });
    const m1 = await offer(k, a);
    expect(await until(() => acked(k.ann, m1.id).length > 0, 5_000), "the first offer is acked").toBe(true);
    expect(k.ann.launches).toStrictEqual([]);
    expect(acked(k.ann, m1.id)).toStrictEqual([{ id: m1.id, state: "delivered", method: "listed" }]);
    expect(
      k.ann.logs.some((l) => l.startsWith(`not starting a session for offered step ${a}: `) && l.includes("is 250 commits behind origin/main") && l.endsWith("; refused")),
      JSON.stringify(k.ann.logs),
    ).toBe(true);
    // Fresh again: a second offer launches only if the first one removed its reservation.
    freshAgain(k.main);
    const b = await step(k, { id: "b" });
    const m2 = await offer(k, b);
    expect(await until(() => acked(k.ann, m2.id).length > 0, 5_000), "the second offer is acked").toBe(true);
    expect(k.ann.launches).toStrictEqual([{ repo: k.main, step: b }]);
  });
});

// =============================================================================================

describe("RL-52 AC-14 one chooser", () => {
  function tsFiles(dir: string): string[] {
    const out: string[] = [];
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) out.push(...tsFiles(p));
      else if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts")) out.push(p);
    }
    return out;
  }

  it("RL-52 AC-14 findCheckouts( only in src/core/checkouts.ts (the chooser), src/daemon/repos.ts and Daemon.rescan; no first-match find", () => {
    const where: string[] = [];
    for (const f of tsFiles(ROOT_SRC)) {
      const rel = relative(ROOT_SRC, f);
      let text = readFileSync(f, "utf8");
      if (rel === join("daemon", "repos.ts") || rel === join("core", "checkouts.ts")) continue;
      if (rel === join("daemon", "daemon.ts")) {
        const start = text.indexOf("private rescan(");
        expect(start, "Daemon.rescan").toBeGreaterThan(0);
        const end = text.indexOf("\n  }\n", start);
        text = text.slice(0, start) + text.slice(end);
      }
      if (text.includes("findCheckouts(")) where.push(`${rel}: findCheckouts(`);
      if (text.includes(".find((c) => c.repo !== undefined && repoMatches(")) where.push(`${rel}: first-match find`);
    }
    expect(where).toStrictEqual([]);
  });
});

// =============================================================================================

describe("RL-52 AC-18 the chooser scans at each offer", { timeout: 60_000 }, () => {
  it("RL-52 AC-18 a new clone is used at once, a deleted best checkout is not, and with no copy the offer is declined", async () => {
    const k = await kit({ share: "me" });
    // The first repo scan is done: an agent report was sent.
    expect(k.ann.syncs.some((s) => s.machine && Array.isArray(s.machine.agents) && s.machine.agents.length > 0)).toBe(true);
    const at = k.r.w.clock;
    const o2 = makeOrigin(mkdtempSync(join(tmpdir(), "mesh-rl52-")), "svc2", 2);
    cloneTo(o2.origin, join(k.ann.dir, "svc2"), "svc2");
    const s2 = await step(k, { id: "n", mode: "headless", repo: "svc2" });
    await offer(k, s2);
    const first = await runFile(k, s2);
    expect(first.file.checkout).toBe(join(k.ann.dir, "svc2"));
    expect(first.file.checkoutPick).toMatchObject({ why: "only", candidates: 1 });
    rmSync(k.main, { recursive: true, force: true });
    const s1 = await step(k, { id: "o", mode: "headless" });
    await offer(k, s1);
    const second = await runFile(k, s1);
    expect(second.file.checkout).toBe(k.old);
    expect(second.file.checkoutPick).toMatchObject({ why: "only", candidates: 1 });
    rmSync(k.old, { recursive: true, force: true });
    const s3 = await step(k, { id: "p", mode: "headless" });
    await offer(k, s3);
    expect(await until(async () => (await k.r.stepOf(s3)).offer?.state === "declined", 10_000)).toBe(true);
    expect((await k.r.stepOf(s3)).offer.note).toBe("repo svc is not on this machine");
    expect(k.r.w.clock).toBe(at);
    rmSync(join(o2.origin, ".."), { recursive: true, force: true });
  });
});

// =============================================================================================
// RL-55 AC-11 (docs/specs/RL-55.md, REQ-FU-6): a retried headless offer logs the checkout lines
// once; a refusal logs at each try. The kit of RL-52 AC-9 (`realCheckouts`). Written from the spec
// only. The hub refuses a call with 503 (`failOnce`); the daemon handles the offer again at the
// next pull.
// =============================================================================================

describe("RL-55 AC-11 the checkout lines of a retried offer", { timeout: 60_000 }, () => {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tries = (k: K, id: string, what: "accept" | "decline") => k.ann.sent.filter((x) => x.method === "POST" && x.path === `/v1/steps/${id}/${what}`).length;

  it("RL-55 AC-11 the accept refused with 503 three times: one checkout line, one behind line, one start line after the fourth try", async () => {
    const k = await kit();
    behindBy(k.main, 250);
    const id = await step(k, { id: "h", mode: "headless" });
    const accept = new RegExp(`^/v1/steps/${esc(id)}/accept$`);
    for (let i = 0; i < 3; i++) k.ann.failOnce(accept, 503);
    await k.r.autoOffer(k.ann, id, k.self);
    // Up to 10 pulls: on a slow runner a pull can end before its retry is sent (macOS CI, 2026-12-18).
    for (let i = 0; i < 10 && tries(k, id, "accept") < 4; i++) {
      k.r.w.clock += 11_000;
      await k.r.pull(k.ann);
      await k.ann.daemon.link?.flush({ probeNow: true });
    }
    expect(tries(k, id, "accept"), "the accept was tried four times").toBe(4);
    const { file } = await runFile(k, id);
    expect(file.checkout).toBe(k.main);
    expect(k.ann.logs.filter((l) => l.startsWith("checkout of svc: ")), JSON.stringify(k.ann.logs)).toHaveLength(1);
    expect(k.ann.logs.filter((l) => l.startsWith(`checkout ${k.main} is 250 commits behind`))).toHaveLength(1);
    expect(await until(() => k.ann.logs.some((l) => startLine(id, k.main).test(l)), 10_000)).toBe(true);
    expect(k.ann.logs.filter((l) => startLine(id, k.main).test(l))).toHaveLength(1);
  });

  it("RL-55 AC-11 refuse with the decline refused with 503 twice: three refused lines; a second offer within the hour logs its refused line", async () => {
    const k = await kit({ config: { staleCheckout: STALE_REFUSE } });
    behindBy(k.main, 250);
    const refusedLines = () => k.ann.logs.filter((l) => l.startsWith(`checkout ${k.main} is 250 commits behind origin/main`) && l.endsWith("; refused"));
    const id = await step(k, { id: "h", mode: "headless" });
    const decline = new RegExp(`^/v1/steps/${esc(id)}/decline$`);
    for (let i = 0; i < 2; i++) k.ann.failOnce(decline, 503);
    await k.r.autoOffer(k.ann, id, k.self);
    for (let i = 0; i < 3 && tries(k, id, "decline") < 3; i++) {
      k.r.w.clock += 11_000;
      await k.r.pull(k.ann);
      await k.ann.daemon.link?.flush({ probeNow: true });
    }
    expect(tries(k, id, "decline"), "the decline was tried three times").toBe(3);
    expect(await until(async () => (await k.r.stepOf(id)).offer?.state === "declined", 10_000)).toBe(true);
    expect(refusedLines()).toHaveLength(3);
    // The choice line of the three tries is logged once.
    expect(k.ann.logs.filter((l) => l.startsWith("checkout of svc: "))).toHaveLength(1);
    const id2 = await step(k, { id: "h2", mode: "headless" });
    await offer(k, id2);
    expect(await until(async () => (await k.r.stepOf(id2)).offer?.state === "declined", 10_000)).toBe(true);
    expect(refusedLines()).toHaveLength(4);
  });

  // Diff review r1 N1: the MM-3 launch logs its behind line through ChoiceLog (Part F item 3).
  it("RL-55 AC-11 MM-3 launch: two offers to a stale checkout give two launches and one behind line", async () => {
    const k = await kit({ config: { assignments: "launch" } });
    behindBy(k.main, 250);
    const behind = () => k.ann.logs.filter((l) => l.startsWith(`checkout ${k.main} is 250 commits behind origin/main`));
    const a = await step(k, { id: "a" });
    await offer(k, a);
    expect(await until(() => k.ann.launches.length > 0, 5_000), "a launch").toBe(true);
    const b = await step(k, { id: "b" });
    await offer(k, b);
    expect(await until(() => k.ann.launches.length > 1, 5_000), "a second launch").toBe(true);
    expect(k.ann.launches).toStrictEqual([
      { repo: k.main, step: a },
      { repo: k.main, step: b },
    ]);
    expect(behind(), JSON.stringify(k.ann.logs)).toHaveLength(1);
    expect(behind()[0]?.endsWith("; refused")).toBe(false);
  });
});
