// RL-44 AC-13: docs/guide/aide.md names the commands, the can and cannot table, the best-effort
// sentence, the confirmed say/run sentence, `/clear`, `/compact`, `/exit`, `!` and the trust dialog;
// docs/README.md links it. Written from docs/specs/RL-44.md only. ("Writing a pack" is LC-3.)

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AIDE_FORBIDDEN } from "../src/core/aide-text.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("RL-44 AC-13 docs", () => {
  it("test_AC13_aide_guide", () => {
    expect(existsSync(join(ROOT, "docs/guide/aide.md")), "docs/guide/aide.md").toBe(true);
    const g = read("docs/guide/aide.md");
    for (const w of ["`mesh aide`", "`mesh aide status`", "`mesh aide notes`", "`mesh aide pack add", "`--dir`", "`/clear`", "`/compact`", "`/exit`", "`!`", "Ctrl+C", "Ctrl+D"]) expect(g, w).toContain(w);
    expect(g).toMatch(/trust dialog/i);
    expect(g).toMatch(/best effort/i);
    // The can and cannot table.
    expect(g).toMatch(/^\|.*can.*\|.*cannot.*\|$/im);
    for (const w of ["shell", "write", "web", "subagent", "skill"]) expect(g.toLowerCase(), w).toContain(w);
    // A confirmed `say` or `run` reaches a session that is not confined.
    const sayRun = g.split(/\n\n/).find((p) => p.includes("`say`") && p.includes("`run`"));
    expect(sayRun, "a paragraph that names `say` and `run`").toBeDefined();
    expect(sayRun).toMatch(/not confined/);
    expect(g).toContain("CLAUDE.md");
  });

  it("test_AC13_the_forbidden_list_with_the_commands", () => {
    // REQ-AD-17: "never decides: the forbidden list of 5.3 with the person's commands" (review lc2 r1 N4).
    const g = read("docs/guide/aide.md");
    for (const f of AIDE_FORBIDDEN) expect(g, f.decision).toContain(`| ${f.decision} | ${f.command} |`);
  });

  it("test_AC13_readme_and_status_guide", () => {
    expect(read("docs/README.md")).toMatch(/ask mesh questions in a terminal.*\[The aide\]\(guide\/aide\.md\)/i);
    expect(read("docs/guide/status.md")).toMatch(/aide/);
  });
});
