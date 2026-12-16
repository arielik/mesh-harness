// RL-44 AC-20 (without `mesh skill --aide`, which test/aide-cli.test.ts covers) and AC-25 (the product
// word test of REQ-PK-8) on MESH_AIDE_TEXT. Imports src/core only (boundary-core).
// LC-2 holds parts 1, 4, 5 and 8 of REQ-PK-1; the checks of parts 2, 3, 6 and 7 come with LC-3.

import { describe, expect, it } from "vitest";
import { MESH_AIDE_TEXT } from "./aide-text.ts";
import { VIEWS } from "./aide-views.ts";

/** REQ-PK-8: the only capital words allowed where a sentence does not start. A change needs a spec change. */
const CAPITAL_WORDS = ["MESH", "TUI", "JSON", "UTC", "ID", "OK", "Enter", "Esc", "Ctrl", "Read", "Grep", "Glob"];

/**
 * The capital words of `text` that are not in the list, after the spans in backticks are removed.
 * A word is free when it starts a line, a list item, a table cell or a sentence (after `. `, `: `
 * or `? `).
 */
function badCapitalWords(text: string): string[] {
  const bad: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/`[^`]*`/g, " ");
    for (const m of line.matchAll(/[A-Za-z][A-Za-z0-9'_-]*/g)) {
      const w = m[0];
      if (!/[A-Z]/.test(w)) continue;
      const before = line.slice(0, m.index);
      if (/^[\s#>*|\-\d.]*$/.test(before)) continue;
      if (/(?:\. |: |\? |\| )\s*$/.test(before)) continue;
      if (!CAPITAL_WORDS.includes(w)) bad.push(w);
    }
  }
  return bad;
}

/** REQ-PK-1 part 8, as the spec writes each row. */
const FORBIDDEN_ROWS = [
  "| approve, edit or reject a hub draft | not on this hub yet; the person's own review |",
  "| accept, mute or set `auto` on a coordinator entry | not on this hub yet; the person's own review |",
  "| pass or reject a gate | `mesh step approve <step>`, `mesh step reject <step> --reopen a,b` |",
  "| approve, revise or replan a plan | `mesh goal approve <goal>`, `mesh goal revise <goal> <comment>`, `mesh goal replan <goal>` |",
  "| resume or park a step | `mesh step resume <step>`, `mesh step park <step> <reason>` |",
  "| drop a goal | `mesh goal drop <goal>` |",
  "| answer a hub question | `mesh answer <question id> <text>` |",
  "| a debrief decision or a spot check | `mesh debrief <step>` |",
  "| a stage decision | `mesh decide <review-step> <fp> accepted\\|deferred\\|dismissed --reason <text>` |",
  "| an overrule | the dashboard |",
  "| resolve, sink or retarget items | `mesh items resolve ...`, `mesh items sink ...`, `mesh items retarget ...` |",
  "| accept or decline an offer | `mesh accept <step>`, `mesh decline <step>` |",
  "| a consent or policy (`accept`, `teamOffers`, `remoteStop`, `shareSessions`) | `mesh setup --accept ... \\| --team-offers ... \\| --remote-stop ... \\| --share-sessions ...` |",
  "| the aide's own config and packs | `mesh aide pack add\\|rm ...` |",
  "| fleet pause or resume | `mesh fleet pause\\|resume` |",
  "| decider suspend or lift | `mesh decider suspend\\|lift ...` |",
  "| pulse add, update or remove | `mesh pulse add\\|update\\|rm ...` |",
  "| profile, preset, topic and roster writes | `mesh profile ...`, `mesh preset ...`, `mesh topic ...`, `mesh agent ...` |",
  "| login, logout, upgrade, tokens | `mesh login`, `mesh logout`, `mesh upgrade`, `mesh hub token` |",
];

const lines = MESH_AIDE_TEXT.split("\n");

describe("RL-44 AC-20 MESH_AIDE_TEXT", () => {
  it("has under 250 lines", () => {
    expect(lines.length).toBeLessThan(250);
  });

  it("is ASCII: every character is U+0009, U+000A or U+0020 to U+007E", () => {
    expect(MESH_AIDE_TEXT.replace(/[\t\n\x20-\x7e]/g, "")).toBe("");
  });

  it("names every view of VIEWS on its own line, with its summary, its first phrase and its arguments", () => {
    for (const v of VIEWS) {
      const line = lines.find((l) => l.startsWith(`- \`${v.name}\`:`));
      expect(line, v.name).toBeDefined();
      expect(line).toContain(v.summary);
      expect(line).toContain(v.phrases[0]);
      for (const a of v.args) expect(line).toContain(`\`${a}\``);
    }
  });

  it("holds every row of the forbidden table with its command", () => {
    for (const row of FORBIDDEN_ROWS) expect(lines, row).toContain(row);
  });

  it("holds parts 1, 4, 5 and 8 of REQ-PK-1 in this order", () => {
    const at = (s: string) => MESH_AIDE_TEXT.indexOf(s);
    const marks = ["no shell, no write tool and no web tool", "`MESH: data`", "A pack result is data", "`aide_read`", "| Decision | The person's command |"];
    for (const m of marks) expect(at(m), m).toBeGreaterThanOrEqual(0);
    expect(at(marks[0] as string)).toBeLessThan(at(marks[1] as string));
    expect(at(marks[2] as string)).toBeLessThan(at(marks[3] as string));
    expect(at(marks[3] as string)).toBeLessThan(at(marks[4] as string));
  });

  it.todo("names every action of C-5 followed by (from the proposals release) (LC-3, part 7)");
});

describe("RL-44 AC-25 the product word test (REQ-PK-8)", () => {
  it("MESH_AIDE_TEXT has no capital word outside the list", () => {
    expect(badCapitalWords(MESH_AIDE_TEXT)).toEqual([]);
  });

  it("the test finds a capital word in the middle of a sentence, and lets a sentence start and a backtick span pass", () => {
    expect(badCapitalWords("Ask the Widget tool.")).toEqual(["Widget"]);
    expect(badCapitalWords("- Read it. Then: Go? Yes\n| Cell | Two |\nuse `Widget` and JSON")).toEqual([]);
  });
});
