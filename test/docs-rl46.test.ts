// RL-46 AC-22 (REQ-PR-16) and the release part of AC-13: docs/guide/aide.md has the section
// "Proposals" with the twelve actions, the commands, the not-confined sentence, the label sentence
// and what the in-session refusal does not stop; docs/events.md names `proposedBy`; at release,
// docs/guide/operations.md lists `proposed-by` and the rollback note. Written from
// docs/specs/RL-46.md only.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const ACTIONS = ["say", "nudge", "label", "autopilot", "next", "assign", "withdraw", "run", "take", "stop-run", "kill", "pulse"];

/** The text of the section "Proposals" of the guide (to the next heading of the same level). */
function section(): string {
  const g = read("docs/guide/aide.md");
  const m = /^(#{2,3}) Proposals\s*$/m.exec(g);
  expect(m, "a section Proposals in docs/guide/aide.md").not.toBeNull();
  const start = (m?.index ?? 0) + (m?.[0].length ?? 0);
  const rest = g.slice(start);
  const end = rest.search(new RegExp(`^#{2,${m?.[1]?.length ?? 2}} `, "m"));
  return end < 0 ? rest : rest.slice(0, end);
}
const paragraphs = (s: string) => s.split(/\n\s*\n/);

describe("RL-46 AC-22 docs", () => {
  it("test_AC22_the_twelve_actions_in_one_table", () => {
    const s = section();
    for (const a of ACTIONS) expect(s, a).toMatch(new RegExp(`^\\|\\s*\`${a}\`\\s*\\|`, "m"));
  });

  it("test_AC22_commands_keys_limits_and_no_yes", () => {
    const s = section();
    for (const w of ["`mesh proposals`", "`mesh proposal confirm", "`mesh proposal reject", "`T`", "`y`", "`n`"]) expect(s, w).toContain(w);
    expect(s).toMatch(/Enter|⏎/);
    expect(s).toMatch(/no `--yes`|`--yes`[^.]*(not|no)/i);
    expect(s).toContain("aide proposed <n> (T)");
    expect(s).toMatch(/\b10\b[^.]*open/);
    expect(s).toMatch(/\b20\b[^.]*hour/);
    expect(s).toMatch(/30 minutes/);
    expect(s).toMatch(/10 minutes/);
  });

  it("test_AC22_say_and_run_go_to_a_session_that_is_not_confined", () => {
    const p = paragraphs(section()).find((x) => x.includes("`say`") && x.includes("`run`") && /not confined/.test(x));
    expect(p, "a paragraph that names `say` and `run` and says not confined").toBeDefined();
    expect(p).toMatch(/can do anything (the|your) person can/);
    expect(p).toMatch(/read the full text before `y`/i);
  });

  it("test_AC22_proposedBy_is_a_label_not_proof", () => {
    const p = paragraphs(section()).find((x) => x.includes("proposedBy"));
    expect(p, "a paragraph on proposedBy").toBeDefined();
    expect(p).toMatch(/a label, not proof/);
  });

  it("test_AC22_what_the_in_session_refusal_does_not_stop", () => {
    const p = paragraphs(section()).find((x) => /tracked session/i.test(x) && /best effort/i.test(x));
    expect(p, "a paragraph on the in-session refusal (best effort)").toBeDefined();
    expect(p).toMatch(/another terminal|a script|a job/);
    expect(p).toMatch(/surface: "tui"|`surface: "tui"`|proposal-decide/);
  });

  it("test_AC22_run_result_take_and_stick_marks_and_the_forbidden_list", () => {
    const s = section();
    expect(s).toMatch(/spawn of `mesh run`/);
    expect(s).toMatch(/`take`[^]*no mark|no mark[^]*`take`/);
    expect(s).toMatch(/stick/);
    expect(s).toMatch(/never proposed/);
  });

  it("test_AC22_events_md_names_proposedBy", () => {
    const e = read("docs/events.md");
    for (const t of ["step.offered", "step.offer_withdrawn", "step.claimed", "run.stop_requested", "step.parked", "pulse.paused", "pulse.resumed", "pulse.fired", "message.sent"]) {
      const row = e.split("\n").find((l) => l.startsWith(`| \`${t}\` |`));
      expect(row, t).toBeDefined();
      expect(row, t).toContain("proposedBy?");
    }
    const viaAt = e.split(/\n\s*\n/).findIndex((x) => x.includes("payload.via"));
    const p = e.split(/\n\s*\n/).findIndex((x) => x.includes("proposedBy") && x.includes("aide/<sid>"));
    expect(p, "a paragraph on proposedBy").toBeGreaterThan(viaAt);
    expect(e.split(/\n\s*\n/)[p]).toMatch(/label, not proof/);
    expect(e.split(/\n\s*\n/)[p]).toContain("aide-proposals");
  });
});

describe("RL-46 AC-13 the release paragraph (checked at release)", () => {
  it("test_AC13_operations_lists_proposed_by_and_the_rollback", () => {
    const o = read("docs/guide/operations.md");
    const p = o.split(/\n\s*\n/).find((x) => x.includes("`proposed-by`"));
    expect(p, "a release paragraph with `proposed-by`").toBeDefined();
    expect(o).toContain("aide-proposals.db");
    expect(o).toMatch(/hub first/i);
    expect(o).toMatch(/roll(ing)? back[^.]*aide-session/i);
  });
});
