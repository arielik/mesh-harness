// RL-65 Part A: the daemon fetches the chosen checkout and fast-forwards it to the default branch before a
// headless run, fail soft (docs/specs/RL-65.md, AC-1 to AC-4). Real git repos in temporary folders; a clone
// reaches its bare origin through `url.<origin>.insteadOf` (its URL stays https://example.org/...).

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CheckoutUpdater, updateCheckout, type CheckoutUpdateDeps } from "../src/daemon/repos.ts";
import { remoteNameForCwd } from "../src/daemon/git.ts";
import { addCommits, cloneTo, g, makeOrigin, recordingGit, tempDirs } from "./helpers/git-real.ts";
import { Relay, until } from "./helpers/relay-kit.ts";
import type { Json, Person } from "./helpers/world.ts";

let r: Relay | undefined;
const tmp = tempDirs();
afterEach(async () => {
  await r?.stop();
  r = undefined;
  tmp.cleanup();
});

const URL_OF = (name: string) => `https://example.org/team/${name}.git`;
/** `n` new commits on the origin's main; the new tip. */
function originAhead(origin: string, n: number, tag: string): string {
  const tip = g(origin, ["rev-parse", "refs/heads/main"]);
  const time = Number(g(origin, ["log", "-1", "--format=%ct", "refs/heads/main"])) + 60;
  return addCommits(origin, "refs/heads/main", n, { from: tip, start: time, tag }).at(-1) as string;
}

interface K {
  r: Relay;
  ann: Person;
  self: string;
  origin: string;
}
/** ann's machine with the RL-52 real clones; `<dir>/svc` reaches its origin through insteadOf, level with it. */
async function kit(): Promise<K> {
  r = await Relay.start(["ann"]);
  const ann = await r.headlessPerson("ann", { nick: "hl", headless: { realCheckouts: true } });
  const origin = (ann.origin as { dir: string }).dir;
  g(ann.repoDir, ["config", `url.${origin}.insteadOf`, URL_OF("svc")]);
  g(ann.repoDir, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
  g(ann.repoDir, ["fetch", "-q", "origin"]);
  g(ann.repoDir, ["branch", "-q", "--set-upstream-to=origin/main", "main"]);
  const self = await r.otherLogin("ann");
  await r.w.flush();
  return { r, ann, self, origin };
}
async function offerRun(k: K): Promise<{ id: string; file: Json }> {
  const G = await k.r.goal(k.self, [{ id: "h", mode: "headless" }]);
  const id = `${G}.h`;
  k.r.script(id, []);
  await k.r.autoOffer(k.ann, id, k.self);
  await k.r.pull(k.ann);
  expect(await until(async () => (await k.r.runs(k.ann)).some((x) => x.step === id && x.state !== "queued"), 10_000), `a started run of ${id}`).toBe(true);
  const run = await k.r.runOf(k.ann, id);
  const file = JSON.parse(readFileSync(join(k.r.runDir(k.ann, run), "run.json"), "utf8")) as Json;
  return { id, file };
}

describe("RL-65 AC-1 a clean checkout behind its remote is fast-forwarded", { timeout: 60_000 }, () => {
  it("RL-65 AC-1 main, clean, 3 behind: HEAD becomes the remote main, the worktree starts there, update ff, one fast-forwarded line", async () => {
    const k = await kit();
    const old = g(k.ann.repoDir, ["rev-parse", "HEAD"]);
    const tip = originAhead(k.origin, 3, "new");
    const { file } = await offerRun(k);
    expect(g(k.ann.repoDir, ["rev-parse", "HEAD"])).toBe(tip);
    expect(file.baseCommit).toBe(tip);
    expect(file.checkout).toBe(k.ann.repoDir);
    expect(file.checkoutPick.update).toBe("ff");
    expect(k.ann.logs.filter((l) => l === `checkout ${k.ann.repoDir}: fast-forwarded ${old.slice(0, 12)}..${tip.slice(0, 12)} (3 commits, origin/main)`)).toHaveLength(1);
  });
});

/** A clone of a new origin at `<d>/c`, reaching it through insteadOf, on main with its upstream. */
function clone(d: string): { dir: string; origin: string } {
  const o = makeOrigin(join(d, "o"), "c", 2);
  const dir = cloneTo(o.origin, join(d, "c"), "c");
  g(dir, ["config", `url.${o.origin}.insteadOf`, URL_OF("c")]);
  return { dir, origin: o.origin };
}
function deps(o: { session?: boolean; now?: () => number } = {}): { d: CheckoutUpdateDeps; logs: string[]; calls: { args: string[] }[] } {
  const logs: string[] = [];
  const rg = recordingGit();
  return { d: { git: rg.git, remoteName: remoteNameForCwd, sessionIn: () => o.session === true, env: () => ({}), now: o.now ?? (() => 0), log: (l) => logs.push(l) }, logs, calls: rg.calls };
}

describe("RL-65 AC-2 a checkout that is not plainly behind is left as it is", { timeout: 60_000 }, () => {
  it("RL-65 AC-2 a modified file, a detached HEAD, feat/x, a local commit, a live session: HEAD, branch and tree unchanged, the tracking ref moved, not-ff with the reason", async () => {
    const { dir, origin } = clone(tmp.make());
    const base = g(dir, ["rev-parse", "HEAD"]);
    const state = () => ({ head: g(dir, ["rev-parse", "HEAD"]), branch: g(dir, ["rev-parse", "--abbrev-ref", "HEAD"]), tree: g(dir, ["status", "--porcelain"]) });
    const cases: [string, () => void, string, { session?: boolean }][] = [
      ["modified", () => writeFileSync(join(dir, "file.txt"), "changed\n"), "local changes", {}],
      ["detached", () => { g(dir, ["checkout", "-q", "--", "file.txt"]); g(dir, ["checkout", "-q", "--detach"]); }, "detached HEAD", {}],
      ["feat/x", () => g(dir, ["checkout", "-q", "-b", "feat/x", "main"]), "on feat/x, not the default branch origin/main", {}],
      ["local commit", () => { g(dir, ["checkout", "-q", "main"]); g(dir, ["commit", "-q", "--allow-empty", "-m", "local"]); }, "diverged from origin/main", {}],
      ["session", () => g(dir, ["reset", "-q", "--keep", base]), "a session works in it", { session: true }],
    ];
    for (const [name, setup, reason, o] of cases) {
      setup();
      const tip = originAhead(origin, 1, name.replace(/\W/g, ""));
      const before = state();
      const x = deps(o);
      expect(await updateCheckout(dir, x.d), name).toBe("not-ff");
      expect(state(), name).toStrictEqual(before);
      expect(g(dir, ["rev-parse", "refs/remotes/origin/main"]), name).toBe(tip);
      expect(x.logs, name).toStrictEqual([`checkout ${dir}: not fast-forwarded: ${reason}; the run uses HEAD ${before.head.slice(0, 12)}`]);
      expect(x.calls.some((c) => ["pull", "reset", "rebase", "stash", "checkout"].includes(c.args[0] as string)), name).toBe(false);
    }
  });
});

describe("RL-65 AC-3 a fetch that fails does not stop the run", { timeout: 60_000 }, () => {
  it("RL-65 AC-3 a remote that does not exist: the run starts from the old HEAD, update fetch-failed, one fetch failed line", async () => {
    const k = await kit();
    g(k.ann.repoDir, ["config", `url.${join(k.origin, "missing.git")}.insteadOf`, URL_OF("svc")]);
    g(k.ann.repoDir, ["config", "--unset", `url.${k.origin}.insteadOf`]);
    const old = g(k.ann.repoDir, ["rev-parse", "HEAD"]);
    originAhead(k.origin, 2, "new");
    const { file } = await offerRun(k);
    expect(file.baseCommit).toBe(old);
    expect(file.checkoutPick.update).toBe("fetch-failed");
    const lines = k.ann.logs.filter((l) => l.startsWith(`checkout ${k.ann.repoDir}: fetch failed: `));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(new RegExp(`; the run uses HEAD ${old.slice(0, 12)}$`));
  });
});

describe("RL-65 AC-4 one update at a time, reused for 60 s", { timeout: 60_000 }, () => {
  it("RL-65 AC-4 two offers at once make one fetch; 10 s later none; 61 s later one", async () => {
    const { dir } = clone(tmp.make());
    let now = 1_000_000;
    const x = deps({ now: () => now });
    const fetches = () => x.calls.filter((c) => c.args[0] === "fetch").length;
    const u = new CheckoutUpdater(x.d);
    const [a, b] = await Promise.all([u.update(dir), u.update(dir)]);
    expect([a, b]).toStrictEqual(["current", "current"]);
    expect(fetches()).toBe(1);
    now += 10_000;
    await u.update(dir);
    expect(fetches()).toBe(1);
    now += 61_000;
    await u.update(dir);
    expect(fetches()).toBe(2);
  });
});
