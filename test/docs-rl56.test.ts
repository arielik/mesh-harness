// RL-56 AC-14: the guides name mesh from any terminal, N, mesh new, --no-tmux, MESH_TMUX=off and
// tuiTmux. Written from docs/specs/RL-56.md only.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

const GUIDES = ["README.md", "docs/guide/howto.md", "docs/guide/first-run.md"] as const;

describe("RL-56 AC-14 docs", () => {
  for (const g of GUIDES) {
    it(`RL-56 AC-14 test_RL56_docs_${g}: names mesh from any terminal, N, mesh new and the opt-outs`, () => {
      const t = read(g);
      expect(t).toMatch(/any terminal|plain terminal/);
      expect(t).toContain("`N`");
      expect(t).toContain("mesh new");
      expect(t).toContain("--no-tmux");
      expect(t).toContain("MESH_TMUX=off");
      expect(t).toContain("tuiTmux");
      expect(t).toContain("--tui-tmux off");
    });
  }

  it("RL-56 AC-14 test_RL56_docs_hints: the guides show the hints line with N new", () => {
    expect(read("README.md")).toContain("⏎ jump · N new");
    expect(read("docs/guide/howto.md")).toContain("⏎ jump · N new");
  });
});
