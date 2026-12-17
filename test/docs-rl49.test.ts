// RL-49 AC-13: docs/guide/aide.md names the session `mesh-aide` and `prefix + L`, and no longer says
// "of the tmux session `mesh`"; src/cli/mesh-commands.ts has no "window aide of session mesh". Written
// from docs/specs/RL-49.md only.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("RL-49 AC-13 docs", () => {
  it("RL-49 AC-13 the aide guide names mesh-aide and prefix + L, and not the session mesh", () => {
    const t = read("docs/guide/aide.md");
    expect(t).toContain("mesh-aide");
    expect(t).toContain("prefix + L");
    expect(t).not.toContain("of the tmux session `mesh`");
  });

  it("RL-49 AC-13 the setup text has no window aide of session mesh", () => {
    // The text `window aide of session mesh-aide` is the new one; only the old session name is refused.
    expect(read("src/cli/mesh-commands.ts")).not.toMatch(/window aide of session mesh(?!-aide)/);
  });
});
