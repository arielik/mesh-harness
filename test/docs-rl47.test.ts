// RL-47 AC-20 (REQ-DG-11): docs/guide/aide.md gains the section "Digests". Written from
// docs/specs/RL-47.md only ("Tests": the docs test).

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

describe("RL-47 AC-20 the guide section Digests", () => {
  it("test_AC20_names_the_setup_flag_and_the_kept_instruction_rule", () => {
    const s = section(read("docs/guide/aide.md"), "Digests");
    expect(s).toContain("mesh setup --aide-digest");
    expect(s).toMatch(/off\|on\|N/);
    expect(s).toContain("mesh aide notes --confirm");
    expect(s).toMatch(/kept/);
    expect(s).toMatch(/standing instruction/);
    expect(s).toMatch(/never a message text|no message text|not a message text/i);
  });

  it("test_AC20_names_the_send_rules_the_wake_budget_and_the_two_minute_rule", () => {
    const s = section(read("docs/guide/aide.md"), "Digests");
    expect(s).toContain("`wakes`");
    expect(s).toMatch(/2 minutes/);
    expect(s).toMatch(/10 minutes/);
    expect(s).toMatch(/paused/);
    expect(s).toMatch(/idle/);
    expect(s).toContain("mesh aide status");
  });

  it("test_AC20_names_the_back_off_and_the_start_rule_after_mesh_aide_stop", () => {
    const s = section(read("docs/guide/aide.md"), "Digests");
    expect(s).toMatch(/back-off/i);
    expect(s).toMatch(/three/);
    expect(s).toMatch(/expir/);
    expect(s).toContain("mesh aide stop");
    expect(s).toMatch(/idle stop/);
    expect(s).toContain("unprompted");
    expect(s).toContain("after reading: digest");
  });

  it("test_AC20_prints_the_cost_table_with_the_1_hour_cache", () => {
    const s = section(read("docs/guide/aide.md"), "Digests");
    expect(s).toMatch(/1-h(our)? cache/);
    expect(s).toMatch(/\|.*[Cc]old.*\|.*[Ww]arm.*\|/);
    expect(s).toMatch(/about 135k/);
    expect(s).toMatch(/about 6k/);
    expect(s).toMatch(/API key/);
  });
});
