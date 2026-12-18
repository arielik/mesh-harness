// RL-57 AC-11: the guides name U, mesh restart, --remote-control, MESH_REMOTE_CONTROL=off and
// claudeRemoteControl; operations.md has the 0.1.77 sentence. Written from docs/specs/RL-57.md only.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("RL-57 AC-11 docs", () => {
  for (const g of ["README.md", "docs/guide/howto.md"] as const) {
    it(`RL-57 AC-11 test_RL57_docs_${g}: names U, mesh restart and the Remote Control switches`, () => {
      const t = read(g);
      expect(t).toContain("`U`");
      expect(t).toContain("mesh restart");
      expect(t).toContain("--remote-control");
      expect(t).toContain("MESH_REMOTE_CONTROL=off");
      expect(t).toContain("claudeRemoteControl");
      expect(t).toContain("--remote-control off");
    });
  }

  it("RL-57 AC-11 test_RL57_docs_operations: the 0.1.77 sentence follows the 0.1.76 one, daemon and CLI only", () => {
    const t = read("docs/guide/operations.md");
    const at76 = t.indexOf("0.1.76 (RL-56)");
    const at77 = t.indexOf("0.1.77 (RL-57)");
    expect(at76).toBeGreaterThan(-1);
    expect(at77).toBeGreaterThan(at76);
    expect(t.slice(at77)).toMatch(/^[^\n]*Daemon and CLI only: no hub change/);
  });
});
