// RL-52 the chooser, the staleness check and the map on real git repos (docs/specs/RL-52.md,
// AC-3 to AC-6), plus the case of the bug report: a root with `v6worktree/vpc-node-agent` (an older
// real clone), `vpc-node-agent` (the main checkout), a git worktree and a nested copy inside a
// worktree of another repo. Written from the spec only, blind to the implementation. The new
// exports of src/daemon/repos.ts are read at run time, so a missing export fails each test here.
//
// Every repo is in a temporary folder `mesh-rl52-*` (test/helpers/git-real.ts). No test runs
// `git fetch`, and no test reads or writes under the person's folders.

import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as reposModule from "../src/daemon/repos.ts";
import { remoteNameForCwd } from "../src/daemon/git.ts";
import { cloneTo, dropTrackingRefs, g, makeOrigin, recordingGit, tempDirs, worktreeOf, type GitCallRec } from "./helpers/git-real.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- exports of RL-52, read at run time
type Any = any;
const fn = (name: string): Any => {
  const f = (reposModule as Record<string, unknown>)[name];
  expect(f, `src/daemon/repos.ts exports ${name}`).toBeTypeOf("function");
  return f;
};

const tmp = tempDirs();
afterEach(() => tmp.cleanup());

const HEX = /^[0-9a-f]{40}$/;
const LOG_CT = ["log", "-1", "--format=%ct", "HEAD"];
const isLogCt = (c: GitCallRec) => JSON.stringify(c.args) === JSON.stringify(LOG_CT);

/** The chooser with an empty map (or `raw` as the daemon.json `checkouts` key), recording git and log. */
async function choose(query: string, roots: string[], o: { raw?: Record<string, unknown>; fail?: boolean } = {}) {
  const logs: string[] = [];
  const rec = recordingGit(o.fail ? { fail: true } : {});
  const map = fn("checkoutMap")(o.raw, (l: string) => logs.push(l));
  const choice = (await fn("chooseCheckout")(query, { roots, map, git: rec.git, log: (l: string) => logs.push(l) })) as Any;
  return { choice, logs, calls: rec.calls };
}

/** A root with `v6worktree/svc` (a clone at the oldest commit), `svc` (a clone at the newest), `other-wt-1/svc` (a worktree of `svc`). */
function svcRoot() {
  const d = tmp.make();
  const { origin, shas } = makeOrigin(join(d, "origins"), "svc", 4);
  const root = join(d, "root");
  const old = cloneTo(origin, join(root, "v6worktree", "svc"), "svc", shas[0]);
  const main = cloneTo(origin, join(root, "svc"), "svc");
  const wt = worktreeOf(main, join(root, "other-wt-1", "svc"));
  return { d, root, origin, shas, old, main, wt };
}

// =============================================================================================

describe("RL-52 the case of the bug report", { timeout: 60_000 }, () => {
  it("RL-52 AC-3 vpc-node-agent: the main checkout wins over v6worktree, a worktree and a nested copy", async () => {
    const d = tmp.make();
    const { origin, shas } = makeOrigin(join(d, "origins"), "vpc-node-agent", 6);
    const dpu = makeOrigin(join(d, "origins"), "dpu-os-and-runtime", 2);
    const root = join(d, "vpc-devel");
    // The older real clone, then the main checkout, then a git worktree of the main checkout.
    cloneTo(origin, join(root, "v6worktree", "vpc-node-agent"), "vpc-node-agent", shas[0]);
    const main = cloneTo(origin, join(root, "vpc-node-agent"), "vpc-node-agent");
    worktreeOf(main, join(root, "vpc-node-agent-wt-x"), shas[3]);
    // A nested copy: a clone inside a worktree of another repo. The scan does not go into a folder
    // with `.git`, so it is never a candidate.
    const dpuMain = cloneTo(dpu.origin, join(d, "elsewhere", "dpu-os-and-runtime"), "dpu-os-and-runtime");
    const dpuWt = worktreeOf(dpuMain, join(root, "dpu-os-and-runtime-wt-1"));
    const nested = cloneTo(origin, join(dpuWt, "vpc-node-agent"), "vpc-node-agent", shas[1]);
    expect(existsSync(join(nested, ".git"))).toBe(true);

    const found = (reposModule.findCheckouts([root]) as Any[]).map((c) => c.dir);
    expect(found).not.toContain(nested);
    for (const q of ["vpc-node-agent", "example.org/team/vpc-node-agent"]) {
      const { choice, logs, calls } = await choose(q, [root]);
      expect(choice, q).toMatchObject({ dir: join(root, "vpc-node-agent"), why: "main", candidates: 3, head: shas[5] });
      expect(choice.repo, q).toMatchObject({ id: "example.org/team/vpc-node-agent", name: "vpc-node-agent" });
      expect(calls, q).toStrictEqual([]);
      expect(logs, q).toContain(`checkout of ${q}: ${join(root, "vpc-node-agent")} at ${(shas[5] as string).slice(0, 12)} (main, 1 of 3; next: ${join(root, "v6worktree", "vpc-node-agent")})`);
    }
  });
});

describe("RL-52 AC-3 chooseCheckout picks the main checkout", { timeout: 60_000 }, () => {
  it("RL-52 AC-3 svc by name and by id: <root>/svc, main, 3 candidates, the newest head, no git process, one log line", async () => {
    const s = svcRoot();
    for (const q of ["svc", "example.org/team/svc"]) {
      const { choice, logs, calls } = await choose(q, [s.root]);
      expect(choice, q).toMatchObject({ dir: s.main, why: "main", candidates: 3 });
      expect(choice.head, q).toBe(s.shas[3]);
      expect(choice.head).toMatch(HEX);
      expect(calls, q).toStrictEqual([]);
      const lines = logs.filter((l) => l.startsWith(`checkout of ${q}: `));
      expect(lines, q).toHaveLength(1);
      expect(lines[0]).toMatch(new RegExp(`^checkout of ${q.replace(/\./g, "\\.")}: ${s.main} at ${(s.shas[3] as string).slice(0, 12)} \\(main, 1 of 3; next: (${s.old}|${s.wt})\\)$`));
    }
  });

  it("RL-52 AC-3 overlapping roots: the same choice, each folder counted once, next is not the chosen folder", async () => {
    const s = svcRoot();
    const { choice, logs } = await choose("svc", [s.root, join(s.root, "v6worktree")]);
    expect(choice).toMatchObject({ dir: s.main, why: "main", candidates: 3 });
    const line = logs.find((l) => l.startsWith("checkout of svc: ")) as string;
    expect(line).toBeDefined();
    expect(line).toMatch(/\(main, 1 of 3; next: /);
    expect(line).not.toContain(`next: ${s.main})`);
  });

  it("RL-52 AC-3 overlapping roots, inner root first: the entry with the least depth is kept, so the HEAD time decides", async () => {
    // Diff review r1 N1. `v6worktree/svc` is found first at depth 1 (root `v6worktree`), then at
    // depth 2 (root `<root>`). The chooser keeps depth 1, so the old copy ties with `svc` on the main
    // flag and the depth, and the chooser reads the HEAD time of both.
    const s = svcRoot();
    const { choice, logs, calls } = await choose("svc", [join(s.root, "v6worktree"), s.root]);
    expect(choice).toMatchObject({ dir: s.main, why: "main", candidates: 3, head: s.shas[3] });
    expect(calls.filter(isLogCt).map((c) => c.cwd).sort()).toStrictEqual([s.main, s.old].sort());
    expect(logs).toContain(`checkout of svc: ${s.main} at ${(s.shas[3] as string).slice(0, 12)} (main, 1 of 3; next: ${s.old})`);
  });

  it("RL-52 AC-3 one candidate: why only, and the log line has no next", async () => {
    const d = tmp.make();
    const { origin, shas } = makeOrigin(join(d, "origins"), "svc", 2);
    const root = join(d, "root");
    const main = cloneTo(origin, join(root, "svc"), "svc");
    const { choice, logs } = await choose("svc", [root]);
    expect(choice).toMatchObject({ dir: main, why: "only", candidates: 1, head: shas[1] });
    expect(logs.filter((l) => l.startsWith("checkout of svc: ")).every((l) => !l.includes("next:"))).toBe(true);
    expect((await choose("nope", [root])).choice).toBeUndefined();
  });
});

describe("RL-52 AC-4 the newer HEAD wins between equal candidates", { timeout: 60_000 }, () => {
  /** Two worktrees `a/svc-wt` (older HEAD) and `b/svc-wt` (newer HEAD) at depth 2 of a clone outside the root. */
  function twoWorktrees() {
    const d = tmp.make();
    const { origin, shas } = makeOrigin(join(d, "origins"), "svc", 4);
    const base = cloneTo(origin, join(d, "outside", "svc"), "svc");
    const root = join(d, "root");
    const a = worktreeOf(base, join(root, "a", "svc-wt"), shas[0]);
    const b = worktreeOf(base, join(root, "b", "svc-wt"), shas[3]);
    return { root, a, b, shas };
  }

  it("RL-52 AC-4 b/svc-wt (newer committer date) wins, ranked, with exactly two log -1 calls", async () => {
    const t = twoWorktrees();
    const { choice, calls } = await choose("svc", [t.root]);
    expect(choice).toMatchObject({ dir: t.b, why: "ranked", candidates: 2, head: t.shas[3] });
    expect(calls.filter(isLogCt)).toHaveLength(2);
    expect(calls.filter(isLogCt).map((c) => c.cwd).sort()).toStrictEqual([t.a, t.b].sort());
    expect(calls).toHaveLength(2);
  });

  it("RL-52 AC-4 a git that fails these calls gives the first in scan order", async () => {
    const t = twoWorktrees();
    const { choice, calls } = await choose("svc", [t.root], { fail: true });
    expect(choice).toMatchObject({ dir: t.a, why: "ranked", candidates: 2 });
    expect(calls.filter(isLogCt)).toHaveLength(2);
  });
});

// =============================================================================================

describe("RL-52 AC-5 checkoutBehind", { timeout: 60_000 }, () => {
  /** A clone whose HEAD (branch main) is at commit 2 of 10; origin/main is at the tip (7 ahead). */
  function clone() {
    const d = tmp.make();
    const { origin, shas } = makeOrigin(join(d, "origins"), "svc", 10);
    const dir = cloneTo(origin, join(d, "root", "svc"), "svc", shas[2]);
    return { d, dir, shas: shas as string[] };
  }
  const all: GitCallRec[] = [];
  async function behind(dir: string): Promise<Any> {
    const rec = recordingGit();
    const r = await fn("checkoutBehind")(dir, rec.git, remoteNameForCwd);
    all.push(...rec.calls);
    return r;
  }
  const UNKNOWN_REF = "no remote-tracking ref of the default branch";

  it("RL-52 AC-5 origin/HEAD -> origin/main 5 ahead: origin/main, 5; a plain origin/HEAD: origin/HEAD", async () => {
    const c = clone();
    g(c.dir, ["update-ref", "refs/remotes/origin/main", c.shas[7] as string]);
    expect(await behind(c.dir)).toStrictEqual({ ref: "origin/main", count: 5 });
    // A worktree of the clone at the same commit gives the same count.
    const wt = worktreeOf(c.dir, join(c.d, "root", "x", "svc-wt"));
    expect(await behind(wt)).toStrictEqual({ ref: "origin/main", count: 5 });
    g(c.dir, ["symbolic-ref", "--delete", "refs/remotes/origin/HEAD"]);
    g(c.dir, ["update-ref", "refs/remotes/origin/HEAD", c.shas[7] as string]);
    expect(await behind(c.dir)).toStrictEqual({ ref: "origin/HEAD", count: 5 });
  });

  it("RL-52 AC-5 the upstream of the branch: develop tracks origin/develop 3 ahead; origin/HEAD -> origin/main wins over it", async () => {
    const c = clone();
    g(c.dir, ["checkout", "-q", "-b", "develop", c.shas[2] as string]);
    g(c.dir, ["config", "branch.develop.remote", "origin"]);
    g(c.dir, ["config", "branch.develop.merge", "refs/heads/develop"]);
    dropTrackingRefs(c.dir);
    g(c.dir, ["update-ref", "refs/remotes/origin/develop", c.shas[5] as string]);
    expect(await behind(c.dir)).toStrictEqual({ ref: "origin/develop", count: 3 });
    g(c.dir, ["update-ref", "refs/remotes/origin/main", c.shas[6] as string]);
    g(c.dir, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
    expect(await behind(c.dir)).toStrictEqual({ ref: "origin/main", count: 4 });
  });

  it("RL-52 AC-5 a detached HEAD with only origin/develop: unknown", async () => {
    const c = clone();
    g(c.dir, ["checkout", "-q", "--detach", "HEAD"]);
    dropTrackingRefs(c.dir);
    g(c.dir, ["update-ref", "refs/remotes/origin/develop", c.shas[5] as string]);
    expect(await behind(c.dir)).toStrictEqual({ unknown: UNKNOWN_REF });
  });

  it("RL-52 AC-5 only origin/master: origin/master", async () => {
    const c = clone();
    g(c.dir, ["branch", "--unset-upstream"]);
    dropTrackingRefs(c.dir);
    g(c.dir, ["update-ref", "refs/remotes/origin/master", c.shas[4] as string]);
    expect(await behind(c.dir)).toStrictEqual({ ref: "origin/master", count: 2 });
  });

  it("RL-52 AC-5 no remote-tracking ref, and no remote", async () => {
    const c = clone();
    dropTrackingRefs(c.dir);
    expect(await behind(c.dir)).toStrictEqual({ unknown: UNKNOWN_REF });
    g(c.dir, ["remote", "remove", "origin"]);
    expect(await behind(c.dir)).toStrictEqual({ unknown: "no remote" });
  });

  it("RL-52 AC-5 the check makes only the read-only calls of REQ-CK-9", () => {
    // Runs after the tests above (same file, in order): `all` holds their calls.
    expect(all.length).toBeGreaterThan(0);
    const allowed = (a: string[]): boolean => {
      const s = JSON.stringify(a);
      if (s === JSON.stringify(LOG_CT)) return true;
      if (a[0] === "symbolic-ref") return a.length === 3 && a[1] === "-q" && /^refs\/remotes\/[^\s]+\/HEAD$/.test(a[2] as string);
      if (s === JSON.stringify(["rev-parse", "--symbolic-full-name", "@{upstream}"])) return true;
      if (a[0] === "rev-parse") return a.length === 4 && a[1] === "--verify" && a[2] === "-q" && (a[3] as string).endsWith("^{commit}");
      if (a[0] === "rev-list") return a.length === 3 && a[1] === "--count" && (a[2] as string).startsWith("HEAD..");
      return false;
    };
    for (const c of all) expect(allowed(c.args), JSON.stringify(c.args)).toBe(true);
    for (const bad of ["fetch", "pull", "update-ref", "worktree", "remote", "gc"]) expect(all.some((c) => c.args[0] === bad), bad).toBe(false);
  });
});

// =============================================================================================

describe("RL-52 AC-6 the checkouts map", { timeout: 60_000 }, () => {
  it("RL-52 AC-6 a valid map entry wins over the main checkout", async () => {
    const s = svcRoot();
    const { choice } = await choose("svc", [s.root], { raw: { svc: s.old } });
    expect(choice).toMatchObject({ dir: s.old, why: "map" });
    expect(choice.head).toBe(s.shas[0]);
  });

  it("RL-52 AC-6 a missing folder, a folder that is not a checkout root, a checkout of another repo: logged, the scan chooses", async () => {
    const s = svcRoot();
    const other = makeOrigin(join(s.d, "origins"), "other", 1);
    const otherDir = cloneTo(other.origin, join(s.root, "other"), "other");
    const sub = join(s.main, "src");
    mkdirSync(sub, { recursive: true });
    for (const folder of [join(s.root, "gone"), join(s.root, "v6worktree"), sub, otherDir]) {
      const { choice, logs } = await choose("svc", [s.root], { raw: { svc: folder } });
      expect(choice, folder).toMatchObject({ dir: s.main, why: "main" });
      expect(
        logs.some((l) => l.startsWith(`daemon.json checkouts: svc -> ${folder} refused: `) && l.endsWith("; the scan chooses")),
        `${folder}: ${JSON.stringify(logs)}`,
      ).toBe(true);
    }
  });

  it("RL-52 AC-6 a mapped folder outside the roots is used, and orderCheckouts puts it first for its repo", async () => {
    const s = svcRoot();
    const outside = cloneTo(s.origin, join(s.d, "outside", "svc-copy"), "svc", s.shas[1]);
    const { choice } = await choose("svc", [s.root], { raw: { "example.org/team/svc": outside } });
    expect(choice).toMatchObject({ dir: outside, why: "map" });
    const found = reposModule.findCheckouts([s.root]) as Any[];
    const extra = { dir: outside, repo: { id: "example.org/team/svc", name: "svc" }, depth: 0, worktree: false };
    const ordered = fn("orderCheckouts")([...found, extra], new Set([outside])) as Any[];
    expect(ordered.find((c) => c.repo?.id === "example.org/team/svc")?.dir).toBe(outside);
  });

  it("RL-52 AC-6 checkoutMap drops a relative path, an empty key, a key with a space and a non-string value, and keeps the rest", async () => {
    const s = svcRoot();
    const raw = { rel: "some/where", "": "/abs/x", "a b": "/abs/y", num: 5, svc: s.old, home: "~/w/home" };
    const logs: string[] = [];
    fn("checkoutMap")(raw, (l: string) => logs.push(l));
    for (const key of ["rel", "", "a b", "num"]) expect(logs.some((l) => l.startsWith(`daemon.json checkouts: entry ${key} refused: `)), `${key}: ${JSON.stringify(logs)}`).toBe(true);
    for (const key of ["svc", "home"]) expect(logs.some((l) => l.startsWith(`daemon.json checkouts: entry ${key} refused`)), key).toBe(false);
    expect(logs.filter((l) => l.startsWith("daemon.json checkouts: entry "))).toHaveLength(4);
    // The kept entry still applies.
    const { choice } = await choose("svc", [s.root], { raw });
    expect(choice).toMatchObject({ dir: s.old, why: "map" });
  });

  it("RL-52 AC-6 a key in another case matches both ways", async () => {
    const s = svcRoot();
    const { choice } = await choose("svc", [s.root], { raw: { SVC: s.old } });
    expect(choice).toMatchObject({ dir: s.old, why: "map" });
    rmSync(s.old, { recursive: true, force: true });
    const again = await choose("svc", [s.root], { raw: { SVC: s.old } });
    expect(again.choice).toMatchObject({ dir: s.main, why: "main" });
  });
});
