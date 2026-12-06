// RL-32 AC-04 (docs/specs/RL-32.md): the daemon's push guard binds every git push of the process
// tree of a run whose profile has `push`: with `push: [develop, release]` it fast-forwards those and
// nothing else; with `push: []` it pushes nothing; the repo's own hooks still run and decide.

import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { git, Relay } from "./helpers/relay-kit.ts";
import type { Json } from "./helpers/world.ts";

let r: Relay | undefined;
afterEach(async () => {
  await r?.stop();
  r = undefined;
});

const PUSHES = [
  ["push", "origin", "HEAD:refs/heads/develop"],
  ["push", "origin", "HEAD:refs/heads/main"],
  ["push", "origin", "HEAD:refs/tags/v9"],
  ["push", "--force", "origin", "HEAD~1:refs/heads/develop"],
  ["push", "origin", ":refs/heads/develop"],
  ["push", "origin", "HEAD:refs/heads/release"],
];

describe("RL-32 AC-04 the push guard", { timeout: 60_000 }, () => {
  it("test_AC04_only_the_named_branch_as_a_fast_forward", async () => {
    r = await Relay.start(["ann"]);
    const rr = r;
    const ann = await rr.headlessPerson("ann", { nick: "hl" });
    const self = await rr.otherLogin("ann");
    await rr.w.flush();
    const bare = join(ann.dir, "remote.git");
    git(ann.dir, ["init", "-q", "--bare", bare]);
    git(ann.repoDir, ["remote", "add", "origin", bare]);
    git(ann.repoDir, ["push", "-q", "origin", "HEAD:refs/heads/develop", "HEAD:refs/heads/main"]);
    const base = git(bare, ["rev-parse", "refs/heads/develop"]);
    // The repo's own pre-commit hook leaves a mark; the run's commit must still run it.
    const hooks = join(ann.repoDir, ".git", "hooks");
    mkdirSync(hooks, { recursive: true });
    const mark = join(ann.dir, "pre-commit-ran");
    writeFileSync(join(hooks, "pre-commit"), `#!/bin/sh\ntouch '${mark}'\n`);
    chmodSync(join(hooks, "pre-commit"), 0o755);
    // The repo's own pre-push refuses release: its refusal must stand for an allowed branch.
    writeFileSync(join(hooks, "pre-push"), "#!/bin/sh\nif grep -q refs/heads/release; then exit 1; fi\nexit 0\n");
    chmodSync(join(hooks, "pre-push"), 0o755);
    for (const [name, text] of [
      ["land", 'extends: read-only+checks\nchecks: ["node scripts/land.mjs *"]\npush: [develop, release]\n'],
      ["nopush", "extends: propose-via-branch\npush: []\n"],
    ]) {
      const prof = await rr.call(self, "POST", "/v1/profiles", { name, text });
      expect(prof.status, JSON.stringify(prof.json)).toBe(201);
    }

    const run = async (id: string, profile: string, pushes: string[][]): Promise<Json> => {
      const G = await rr.goal(self, [{ id, mode: "headless", profile } as never]);
      const step = `${G}.${id}`;
      rr.script(step, [{ commit: true }, ...pushes.map((a) => ({ git: a })), { exit: 0 }]);
      await rr.autoOffer(ann, step, self);
      await rr.pull(ann);
      await rr.started(step);
      await rr.endRun(ann, step);
      return rr.calls(step)[0] as Json;
    };

    const landed = await run("land", "land", PUSHES);
    const codes = (landed.git as Json[]).map((g) => g.code);
    expect(codes, JSON.stringify(landed.git)).toStrictEqual([0, 1, 1, 1, 1, 1]);
    expect(git(bare, ["rev-parse", "refs/heads/develop"])).toBe(landed.head);
    expect(git(bare, ["rev-parse", "refs/heads/main"])).toBe(base);
    expect(git(bare, ["tag", "--list"])).toBe("");
    expect(git(bare, ["for-each-ref", "--format=%(refname)", "refs/heads/release"])).toBe("");
    expect((landed.git as Json[])[1]?.stderr).toContain("mesh: this headless run may not push: refs/heads/main");
    expect(existsSync(mark)).toBe(true);

    const other = await run("fix", "nopush", [["push", "origin", "HEAD:refs/heads/scratch"], ["push", "origin", "HEAD:refs/tags/v8"]]);
    expect((other.git as Json[]).map((g) => g.code)).toStrictEqual([1, 1]);
    expect(git(bare, ["for-each-ref", "--format=%(refname)", "refs/heads/scratch", "refs/tags"])).toBe("");
    expect(git(bare, ["rev-parse", "refs/heads/develop"])).toBe(landed.head);
    expect(git(bare, ["rev-parse", "refs/heads/main"])).toBe(base);
    // The daemon's own push of mesh/<step> is not a run's push and still happens.
    expect(git(bare, ["for-each-ref", "--format=%(refname)", "refs/heads/mesh/"])).toContain("fix");
  });
});
