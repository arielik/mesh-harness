// RL-32 AC-06 (REQ-PUSH-9): the docs name runs that push, what the guard enforces and what it does not,
// the hub's checks and codes, and the 0.1.49 upgrade.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("RL-32 AC-06 docs", () => {
  it("test_AC06_docs", () => {
    const concepts = read("docs/guide/concepts.md");
    const start = concepts.indexOf("**Runs that push** (0.1.49, feature `run-push`)");
    expect(start).toBeGreaterThan(0);
    const p = concepts.slice(start, concepts.indexOf("\n\n", start));
    for (const w of ["`push: [develop]`", "`pre-push`", "`core.hooksPath`", "fast-forward", "tags are always refused", "`push: []`", "`extends: read-only+checks`", "`run-push-goal-owner`", "`run-push-not-owner`", "`run-push-unsupported`", "`push-profile-owner`", "`git push --no-verify`", "protect the branch on the remote"]) expect(p, w).toContain(w);
    expect(read("docs/guide/scheduled-reviews.md")).toContain("under a profile with `push`, a git hook");
    const ops = read("docs/guide/operations.md");
    expect(ops).toContain("## Upgrading to 0.1.49");
    expect(ops).not.toContain("## Upgrading to 0.1.48");
    const up = ops.split("\n").find((l) => l.includes("0.1.49 (RL-32) adds runs that push")) ?? "";
    for (const w of ["`run-push`", "No migration.", "Upgrade the hub, then the daemons", "A run under a profile without `push` is unchanged", "can no longer push a branch its profile does not name"]) expect(up, w).toContain(w);
    expect(ops).toContain("RL-32 adds `run-push`");
  });
});
