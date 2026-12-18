// AC-14 (MM-1): the repo inventory scan. Checkouts are written as files (no git process).

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeCheckout, fakeWorktree } from "../../test/helpers/git-tree.ts";

const spawned: string[] = [];
vi.mock("node:child_process", () => {
  const record = (name: string) => () => {
    spawned.push(name);
    throw new Error(`the repo scan spawned a process (${name})`);
  };
  return {
    default: {},
    spawn: record("spawn"),
    spawnSync: record("spawnSync"),
    exec: record("exec"),
    execSync: record("execSync"),
    execFile: record("execFile"),
    execFileSync: record("execFileSync"),
    fork: record("fork"),
  };
});

const { scanRepos } = await import("./repos.ts");

const dirs: string[] = [];
const temp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** The tree of the test plan: T plus a git dir store outside it for the worktree. */
function tempTree(): string {
  const T = temp("mesh-scan-");
  const store = temp("mesh-scan-store-");
  fakeCheckout(join(T, "one"), "git@example.org:team/one.git");
  fakeCheckout(join(T, "one", "nested"), "https://example.org/team/nested");
  fakeCheckout(join(T, "g", "two"), "https://example.org/team/two");
  fakeCheckout(join(T, "g", "h", "three"), "https://example.org/team/three");
  fakeCheckout(join(T, ".hidden", "x"), "https://example.org/team/hidden");
  fakeCheckout(join(T, "node_modules", "y"), "https://example.org/team/nm");
  fakeWorktree(join(T, "wt"), join(store, "onewt.git"), "https://example.org/team/onewt");
  fakeCheckout(join(T, "noremote"));
  fakeCheckout(join(T, "fileremote"), "file:///srv/x.git");
  fakeCheckout(join(T, "absremote"), "/srv/y.git");
  fakeCheckout(join(T, "clone-https"), "https://example.org/team/dup.git");
  fakeCheckout(join(T, "clone-ssh"), "git@example.org:team/dup.git");
  return T;
}

const ids = (repos: { id: string }[]) => repos.map((r) => r.id);

let T: string;
beforeEach(() => {
  spawned.length = 0;
  T = tempTree();
});

describe("AC-14 scanRepos", () => {
  it("test_AC14_depth_0_root_is_checkout", () => {
    expect(ids(scanRepos([join(T, "one")]))).toEqual(["example.org/team/one"]);
  });

  it("test_AC14_depth_1_and_2_found", () => {
    const found = ids(scanRepos([T]));
    expect(found).toContain("example.org/team/one");
    expect(found).toContain("example.org/team/two");
  });

  it("test_AC14_depth_3_not_found", () => {
    const found = ids(scanRepos([T]));
    expect(found).toContain("example.org/team/two"); // positive control: depth 2 is scanned
    expect(found).not.toContain("example.org/team/three");
  });

  it("test_AC14_skips_hidden_and_node_modules", () => {
    const found = ids(scanRepos([T]));
    expect(found.length).toBeGreaterThan(0);
    expect(found).not.toContain("example.org/team/hidden");
    expect(found).not.toContain("example.org/team/nm");
  });

  it("test_AC14_no_descent_into_checkout", () => {
    const found = ids(scanRepos([T]));
    expect(found).toContain("example.org/team/one");
    expect(found).not.toContain("example.org/team/nested");
  });

  it("test_AC14_worktree_git_file", () => {
    expect(ids(scanRepos([T]))).toContain("example.org/team/onewt");
  });

  it("test_AC14_skips_no_remote_and_local_ids", () => {
    const found = ids(scanRepos([T]));
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((id) => id.startsWith("local/"))).toEqual([]);
    expect(found.join(" ")).not.toMatch(/srv|noremote|fileremote|absremote/);
  });

  it("test_AC14_dedupes_https_and_ssh", () => {
    expect(ids(scanRepos([T])).filter((id) => id === "example.org/team/dup")).toHaveLength(1);
  });

  it("test_AC14_sorted_exact_list", () => {
    expect(scanRepos([T])).toEqual([
      { id: "example.org/team/dup", name: "dup" },
      { id: "example.org/team/one", name: "one" },
      { id: "example.org/team/onewt", name: "onewt" },
      { id: "example.org/team/two", name: "two" },
    ]);
  });

  it("test_AC14_sorted_by_name_then_id", () => {
    const R = temp("mesh-scan-sort-");
    fakeCheckout(join(R, "b"), "https://example.org/zz/app");
    fakeCheckout(join(R, "a"), "https://example.org/aa/app");
    fakeCheckout(join(R, "c"), "https://example.org/team/aardvark");
    expect(scanRepos([R])).toEqual([
      { id: "example.org/team/aardvark", name: "aardvark" },
      { id: "example.org/aa/app", name: "app" },
      { id: "example.org/zz/app", name: "app" },
    ]);
  });

  it("test_AC14_missing_root_ignored", () => {
    const expected = scanRepos([T]);
    expect(expected.length).toBeGreaterThan(0);
    expect(scanRepos([join(T, "nope"), T])).toEqual(expected);
    expect(scanRepos([join(T, "nope")])).toEqual([]);
  });

  it("test_AC14_tilde_expanded", () => {
    const home = process.env.HOME;
    process.env.HOME = T;
    try {
      const viaTilde = scanRepos(["~"]);
      expect(viaTilde.length).toBeGreaterThan(0);
      expect(viaTilde).toEqual(scanRepos([T]));
      mkdirSync(join(T, "sub"));
      fakeCheckout(join(T, "sub", "deep"), "https://example.org/team/deep");
      expect(ids(scanRepos(["~/sub"]))).toEqual(["example.org/team/deep"]);
    } finally {
      process.env.HOME = home;
    }
  });

  it("test_AC14_no_paths_in_output", () => {
    const result = scanRepos([T]);
    expect(result.length).toBeGreaterThan(0);
    const text = JSON.stringify(result);
    expect(text).not.toContain(T);
    expect(text).not.toContain(basename(T));
    for (const r of result) {
      expect(r.id.startsWith("/")).toBe(false);
      expect(r.name.startsWith("/")).toBe(false);
      expect(Object.keys(r).sort()).toEqual(["id", "name"]);
    }
  });

  it("test_AC14_cap_500", () => {
    const R = temp("mesh-scan-many-");
    for (let i = 0; i < 510; i++) fakeCheckout(join(R, `r${String(i).padStart(3, "0")}`), `https://example.org/many/r${String(i).padStart(3, "0")}`);
    const out = scanRepos([R]);
    expect(out).toHaveLength(500);
  });

  it("test_AC14_no_child_process", () => {
    const out = scanRepos([T]);
    expect(out.length).toBeGreaterThan(0);
    expect(spawned).toEqual([]);
  });
});

// =============================================================================================
// RL-52 (docs/specs/RL-52.md): the scan facts (AC-1), the ranking (AC-2) and the scan order
// (AC-8). Written from the spec only. The new exports are read at run time, so a missing export
// fails each test here (never skipped). No process is spawned (the mock above).
// =============================================================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- exports of RL-52, read at run time
type Any = any;
const rl52 = async (name: string): Promise<Any> => {
  const m = (await import("./repos.ts")) as Record<string, unknown>;
  expect(m[name], `src/daemon/repos.ts exports ${name}`).toBeTypeOf("function");
  return m[name];
};

describe("RL-52 AC-1 findCheckouts gives depth and worktree", () => {
  it("RL-52 AC-1 depth 0 for a root that is a checkout, 1 and 2 below a root, worktree only for the .git file", async () => {
    const { findCheckouts } = await import("./repos.ts");
    const at0 = findCheckouts([join(T, "one")]) as Any[];
    expect(at0).toHaveLength(1);
    expect(at0[0]).toMatchObject({ dir: join(T, "one"), depth: 0, worktree: false });
    const all = findCheckouts([T]) as Any[];
    const by = (d: string) => all.find((c) => c.dir === d);
    expect(by(join(T, "one"))).toMatchObject({ depth: 1, worktree: false });
    expect(by(join(T, "g", "two"))).toMatchObject({ depth: 2, worktree: false });
    expect(by(join(T, "wt"))).toMatchObject({ depth: 1, worktree: true });
    expect(all.filter((c) => c.worktree === true).map((c) => c.dir)).toStrictEqual([join(T, "wt")]);
    for (const c of all) {
      expect(typeof c.depth, c.dir).toBe("number");
      expect(typeof c.worktree, c.dir).toBe("boolean");
    }
    expect(spawned).toEqual([]);
  });
});

describe("RL-52 AC-2 rankCheckouts", () => {
  const VNA = { id: "github.com/team/vpc-node-agent", name: "vpc-node-agent" };
  const f = (dir: string, depth: number, order: number, o: Record<string, unknown> = {}) => ({ dir, repo: VNA, depth, worktree: false, order, ...o });
  const best = async (cs: Any[]) => ((await rl52("rankCheckouts"))(cs) as Any[])[0]?.dir;

  it("RL-52 AC-2 the observed case: /w/vpc-node-agent beats /w/v6worktree/vpc-node-agent", async () => {
    const cs = [f("/w/v6worktree/vpc-node-agent", 2, 0), f("/w/vpc-node-agent", 1, 1)];
    const rank = await rl52("rankCheckouts");
    const out = rank(cs) as Any[];
    expect(out.map((c) => c.dir)).toStrictEqual(["/w/vpc-node-agent", "/w/v6worktree/vpc-node-agent"]);
    // A new array: the input keeps its order.
    expect(out).not.toBe(cs);
    expect(cs.map((c) => c.dir)).toStrictEqual(["/w/v6worktree/vpc-node-agent", "/w/vpc-node-agent"]);
  });

  it("RL-52 AC-2 a main checkout at depth 2 beats a worktree at depth 1 and a non-main folder at depth 1", async () => {
    expect(await best([f("/w/wt/vpc-node-agent", 1, 0, { worktree: true }), f("/w/x/vpc-node-agent", 2, 1)])).toBe("/w/x/vpc-node-agent");
    expect(await best([f("/w/vpc-node-agent-wt-x", 1, 0), f("/w/x/vpc-node-agent", 2, 1)])).toBe("/w/x/vpc-node-agent");
  });

  it("RL-52 AC-2 isMainCheckout: the name in lower case, and not a worktree", async () => {
    const isMain = await rl52("isMainCheckout");
    expect(isMain(f("/w/VPC-Node-Agent", 1, 0))).toBe(true);
    expect(isMain(f("/w/vpc-node-agent", 1, 0, { worktree: true }))).toBe(false);
    expect(isMain(f("/w/vpc-node-agent-wt-x", 1, 0))).toBe(false);
    expect(await best([f("/w/a/vpc-node-agent-wt", 1, 0), f("/w/b/VPC-Node-Agent", 2, 1)])).toBe("/w/b/VPC-Node-Agent");
  });

  it("RL-52 AC-2 equal main flag and depth: the newer headTime wins, and one with headTime beats one without", async () => {
    expect(await best([f("/w/a/vpc-node-agent", 2, 0, { headTime: 100 }), f("/w/b/vpc-node-agent", 2, 1, { headTime: 200 })])).toBe("/w/b/vpc-node-agent");
    expect(await best([f("/w/a/vpc-node-agent", 2, 0), f("/w/b/vpc-node-agent", 2, 1, { headTime: 1 })])).toBe("/w/b/vpc-node-agent");
    // The time does not beat the depth.
    expect(await best([f("/w/a/b/vpc-node-agent", 2, 0, { headTime: 999 }), f("/w/vpc-node-agent", 1, 1, { headTime: 1 })])).toBe("/w/vpc-node-agent");
  });

  it("RL-52 AC-2 all keys equal: scan order; mapped beats all", async () => {
    expect(await best([f("/w/b/vpc-node-agent", 2, 1, { headTime: 5 }), f("/w/a/vpc-node-agent", 2, 0, { headTime: 5 })])).toBe("/w/a/vpc-node-agent");
    expect(await best([f("/w/vpc-node-agent", 1, 0, { headTime: 9 }), f("/w/a/b/old-wt", 2, 1, { worktree: true, mapped: true, headTime: 1 })])).toBe("/w/a/b/old-wt");
  });
});

describe("RL-52 AC-8 orderCheckouts", () => {
  const SVC = { id: "example.org/team/svc", name: "svc" };
  const OTH = { id: "example.org/team/oth", name: "oth" };
  const c = (dir: string, repo: Any, depth: number, worktree = false) => ({ dir, repo, depth, worktree });

  it("RL-52 AC-8 the best checkout first for its repo, stable, the checkouts with no repo last in scan order, no process", async () => {
    const order = await rl52("orderCheckouts");
    const found = [
      c("/w/a-norepo", undefined, 1),
      c("/w/oth", OTH, 1),
      c("/w/svc-wt-1", SVC, 1, true),
      c("/w/v6worktree/svc", SVC, 2),
      c("/w/svc", SVC, 1),
      c("/w/x/svc-wt", SVC, 2, true),
      c("/w/z-norepo", undefined, 1),
      c("/w/y/svc-copy", SVC, 2),
    ];
    const out = order(found, new Set<string>()) as Any[];
    expect(out).toHaveLength(found.length);
    expect(new Set(out.map((x) => x.dir))).toStrictEqual(new Set(found.map((x) => x.dir)));
    const svc = out.filter((x) => x.repo?.id === SVC.id).map((x) => x.dir);
    // main d1, main d2, then non-main d1, then non-main d2 in scan order (stable).
    expect(svc).toStrictEqual(["/w/svc", "/w/v6worktree/svc", "/w/svc-wt-1", "/w/x/svc-wt", "/w/y/svc-copy"]);
    expect(out.slice(-2).map((x) => x.dir)).toStrictEqual(["/w/a-norepo", "/w/z-norepo"]);
    // The first checkout of each repo id is the best one (what scanAgents and catalogPushes take).
    expect(out.find((x) => x.repo?.id === SVC.id)?.dir).toBe("/w/svc");
    // A mapped folder comes first for its repo.
    const mapped = order(found, new Set(["/w/x/svc-wt"])) as Any[];
    expect(mapped.find((x) => x.repo?.id === SVC.id)?.dir).toBe("/w/x/svc-wt");
    expect(spawned).toEqual([]);
  });
});

// =============================================================================================
// RL-54 AC-10 (docs/specs/RL-54.md, REQ-FU-6): ChoiceLog. Written from the spec only. The class is
// read at run time, so a missing export fails each test here. The spec says that it "takes
// `log(line)` and `now()`"; the deps value below is both a log function and a {log, now} object,
// so the test does not fix the form of the constructor.
// =============================================================================================

const choiceLog = async () => {
  const m = (await import("./repos.ts")) as Record<string, unknown>;
  expect(m.ChoiceLog, "src/daemon/repos.ts exports ChoiceLog").toBeTypeOf("function");
  const lines: string[] = [];
  const clock = { t: 1_000_000 };
  const now = () => clock.t;
  const log = Object.assign((line: string) => void lines.push(line), { now });
  Object.assign(log, { log });
  const C = m.ChoiceLog as new (a: unknown, b: unknown) => { say(key: string, line: string): void };
  return { cl: new C(log, now), lines, clock };
};

describe("RL-54 AC-10 ChoiceLog", () => {
  it("RL-54 AC-10 one line for three equal says, again on a change, again after an hour, A B A gives three lines", async () => {
    const { cl, lines, clock } = await choiceLog();
    cl.say("choice:svc", "A");
    cl.say("choice:svc", "A");
    cl.say("choice:svc", "A");
    expect(lines).toStrictEqual(["A"]);
    cl.say("choice:svc", "B");
    expect(lines).toStrictEqual(["A", "B"]);
    cl.say("choice:svc", "A");
    expect(lines).toStrictEqual(["A", "B", "A"]);
    clock.t += 3_600_000 - 1;
    cl.say("choice:svc", "A");
    expect(lines).toHaveLength(3);
    clock.t += 1;
    cl.say("choice:svc", "A");
    expect(lines).toStrictEqual(["A", "B", "A", "A"]);
    // Another key is independent.
    cl.say("stale:/w/svc", "A");
    expect(lines).toHaveLength(5);
  });

  it("RL-54 AC-10 at 257 keys the first key is dropped, so its next line logs", async () => {
    const { cl, lines } = await choiceLog();
    for (let k = 1; k <= 256; k++) cl.say(`k${k}`, `line ${k}`);
    expect(lines).toHaveLength(256);
    cl.say("k256", "line 256");
    expect(lines).toHaveLength(256);
    cl.say("k257", "line 257");
    expect(lines).toHaveLength(257);
    cl.say("k1", "line 1");
    expect(lines).toHaveLength(258);
    expect(lines.at(-1)).toBe("line 1");
  });

  it("RL-54 AC-10 the order is by the last say: say k1 again before k257 drops k2, not k1", async () => {
    const { cl, lines } = await choiceLog();
    for (let k = 1; k <= 256; k++) cl.say(`k${k}`, `line ${k}`);
    cl.say("k1", "line 1");
    expect(lines).toHaveLength(256);
    cl.say("k257", "line 257");
    expect(lines).toHaveLength(257);
    cl.say("k1", "line 1");
    expect(lines, "k1 is kept: no line").toHaveLength(257);
    cl.say("k2", "line 2");
    expect(lines, "k2 was dropped: its line logs").toHaveLength(258);
    expect(lines.at(-1)).toBe("line 2");
  });
});
