// RL-34 AC-06: the docs name the decides_for step, its routes and tools, its checks and codes, and the feature.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("RL-34 AC-06 docs", () => {
  it("test_AC06_docs", () => {
    const concepts = read("docs/guide/concepts.md");
    const start = concepts.indexOf("**Deciding another goal's review** (RL-34, feature `stage-decide-remote`)");
    expect(start).toBeGreaterThan(0);
    const p = concepts.slice(start, concepts.indexOf("\n\n", start));
    for (const w of ["`decides_for: G12.review`", "`POST /v1/steps/:id/stage-decisions`", "`mesh_decide`", "`mcp__mesh__mesh_decide`", "`mesh decide <review-step>", "`not-reviewer`", "`decider-suspended`", "`422 stage-decide-invalid`", "`decided by <user>`", "`via: \"stage\"`"]) expect(p, w).toContain(w);
    const ops = read("docs/guide/operations.md");
    expect(ops).toContain("RL-34 adds `stage-decide-remote`; a release adds names");
    expect(ops).toContain("Upgrade the hub before a preset uses `decides_for`");
    expect(read("docs/events.md")).toContain("`review` (RL-34: the review step a `decides_for` step decided for)");
  });
});
