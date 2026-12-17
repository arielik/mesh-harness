// RL-48 AC-11: docs/guide/aide.md has the section "One aide per person" and names `mesh aide move
// --here`, `mesh aide release`, `aide-pin`, the 24 h rule, the local rule and the terminal aide
// sentence; docs/events.md names `machine.aide_pinned`. Written from docs/specs/RL-48.md only.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/** The text of the section whose heading is `title` (any level), up to the next heading of that level or higher. */
function section(doc: string, title: string): string | undefined {
  const lines = doc.split("\n");
  const start = lines.findIndex((l) => /^#{1,6} /.test(l) && l.replace(/^#+ /, "").trim() === title);
  if (start < 0) return undefined;
  const level = (lines[start] as string).match(/^#+/)?.[0].length ?? 2;
  const end = lines.findIndex((l, i) => i > start && new RegExp(`^#{1,${level}} `).test(l));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

describe("RL-48 AC-11 docs", () => {
  it("test_AC11_aide_guide_section", () => {
    const s = section(read("docs/guide/aide.md"), "One aide per person");
    expect(s, "a section \"One aide per person\" in docs/guide/aide.md").toBeDefined();
    const t = s as string;
    for (const w of ["`mesh aide move --here`", "`mesh aide release`", "`aide-pin`", "`mesh fleet`"]) expect(t, w).toContain(w);
    // The error another machine gets.
    expect(t).toContain("the aide runs on your machine");
    // The 24 h rule.
    expect(t).toMatch(/24 ?h/);
    // The local rule: Solo, no login, hub offline, an older hub: one aide per daemon.
    expect(t).toMatch(/one aide per daemon/i);
    expect(t).toMatch(/Solo/);
    expect(t).toMatch(/offline/i);
    // The terminal aide sentence: a terminal aide on the old machine runs until you exit it.
    expect(t).toMatch(/terminal aide[^.]*runs until you exit it/i);
    // The old machine stops its supervised aide at its next sync, after the turn that runs (review
    // RL-48-diff-r1 N4, spec "Deviations").
    expect(t).toMatch(/stops its supervised aide at its next sync, after the turn that runs \(at\s+most 2 minutes\)/i);
    expect(t).not.toMatch(/within a minute: it first lets/i);
    // The notes stay on the machine that wrote them; release the pin before a daemon goes back.
    expect(t).toMatch(/notes/i);
    expect(t).toMatch(/older release/i);
  });

  it("test_AC11_events_doc", () => {
    expect(read("docs/events.md")).toContain("machine.aide_pinned");
  });
});
