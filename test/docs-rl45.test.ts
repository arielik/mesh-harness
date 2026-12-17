// RL-45 REQ-AS-13: docs/guide/aide.md gains "The aide in tmux"; docs/guide/install.md names tmux for
// the aide and the role. Written from docs/specs/RL-45.md only ("Tests": the docs test).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/** The text of the section `## <title>` up to the next `## `. */
function section(md: string, title: string): string {
  const i = md.search(new RegExp(`^## ${title}\\s*$`, "m"));
  expect(i, `section "## ${title}"`).toBeGreaterThanOrEqual(0);
  const rest = md.slice(i + 3);
  const j = rest.search(/^## /m);
  return j < 0 ? rest : rest.slice(0, j);
}

describe("RL-45 REQ-AS-13 docs", () => {
  it("test_REQ_AS_13_aide_guide_the_aide_in_tmux", () => {
    const s = section(read("docs/guide/aide.md"), "The aide in tmux");
    for (const w of [
      "`mesh setup --aide on`",
      "`--aide off`",
      "`--aide-dir`",
      "`--aide-model`",
      "`mesh aide ask",
      "`--wait`",
      "`mesh aide start`",
      "`mesh aide stop`",
      "`mesh aide restart`",
      "`mesh aide log`",
      "`mesh doctor`",
      "`mesh kill`",
      "`mesh run`",
      "`start: \"up\"`",
      "`idleStop`",
      "`t`",
      "`T`",
      "`NEEDS YOU`",
    ])
      expect(s, w).toContain(w);
    expect(s).toMatch(/tmux/);
    expect(s).toMatch(/PATH/);
    // The trust question in the window.
    expect(s).toMatch(/trust question/i);
    // The crash sentence: exiting the aide in its pane or closing its window is a crash; it starts again in 1 minute.
    expect(s).toMatch(/crash/i);
    expect(s).toMatch(/1 minute/);
    // The best-effort sentence of the session mark.
    expect(s).toMatch(/best effort/i);
    expect(s).toMatch(/data/);
    // Only a suspended (Ctrl+Z) aide for `mesh kill`.
    expect(s).toMatch(/suspended|Ctrl\+Z/);
    // The restart rules and the notes message first.
    for (const w of ["context", "age", "pack", "upgrade"]) expect(s.toLowerCase(), w).toContain(w);
    expect(s).toMatch(/notes/);
    // The back-off and `down`.
    expect(s).toMatch(/`down`|\bdown\b/);
    // A tmux server that the daemon starts has the daemon's environment.
    expect(s).toMatch(/environment/);
    // The answers stay on this machine.
    expect(s).toMatch(/this machine/i);
  });

  it("test_REQ_AS_13_install_guide_tmux_and_role", () => {
    const g = read("docs/guide/install.md");
    expect(g.split("\n").some((l) => /tmux/.test(l) && /aide/.test(l)), "a line that names tmux for the aide").toBe(true);
    expect(g).toContain("its role (`aide`)");
  });
});
