// RL-30 AC-14, AC-16 (REQ-EFFHUB-4, REQ-SKILL-1): the docs name the new and changed events, the trial
// sentence, the two skill hooks, the share rule for runs and skills, the 0.1.47 upgrade, and spike S10.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("RL-30 AC-16 docs", () => {
  it("test_AC16_events", () => {
    const text = read("docs/events.md");
    const rows = text.split("\n");
    const skill = rows.find((l) => l.startsWith("| `session.skill_used` |")) ?? "";
    for (const w of ["`skill`", "`source`", "`tool`", "`command`", "`repo`", "`model`", "`agent`", "`trial`"]) expect(skill, w).toContain(w);
    const run = rows.find((l) => l.startsWith("| `agent.finished` |")) ?? "";
    for (const w of ["`duration_ms`", "`attempt`", "`outcome`", "`ok`", "`failed`", "`cancelled`", "`unknown`", "`tool_calls`", "`skills`", "share level `all`"]) expect(run, w).toContain(w);
    expect(text).toContain("every `step.*` and `run.*` event of a trial goal carries `trial: true`");
    expect(text).toContain("`PostToolUse` with matcher `Skill`");
    expect(text).toContain("`UserPromptExpansion`");
  });

  it("test_AC16_install", () => {
    const text = read("docs/guide/install.md");
    expect(text).toContain("adds 9 hooks");
    const row = text.split("\n").find((l) => l.startsWith("| `PostToolUse` (matcher `Skill`), `UserPromptExpansion` |")) ?? "";
    expect(row).toContain("the skill name, never its arguments or the prompt");
    const para = text.split("\n").find((l) => l.startsWith("**Subagent runs and skills.**")) ?? "";
    expect(para).toContain("A subagent run with a team label is always sent (as before).");
    expect(para).toContain("only from a session that holds a step, or under level `all`; under `me` and `steps` they stay on your machine");
    expect(para).toContain("The run's description and the skill's arguments are never sent.");
    expect(read("docs/guide/overview.md")).toContain("| Hooks (9) |");
  });

  it("test_AC16_operations", () => {
    const text = read("docs/guide/operations.md");
    expect(text).toContain("## Upgrading to 0.1.47");
    expect(text).not.toContain("## Upgrading to 0.1.46");
    const para = text.split("\n").find((l) => l.includes("0.1.47 (RL-30) sends every subagent run")) ?? "";
    for (const w of ["`duration_ms`", "`attempt`", "`outcome`", "`tool_calls`", "`session.skill_used`", "`agent-runs`", "`skills`", "`step-trial`", "No migration", "hooks v3"]) expect(para, w).toContain(w);
    expect(text).toContain("RL-30 adds `agent-runs`, `skills` and `step-trial`");
  });
});

describe("RL-30 AC-14 spike S10", () => {
  it("test_AC14_spike_doc_and_contract", () => {
    const doc = read("docs/spikes/s10-skill-hooks.md");
    for (const v of ["2.1.322", "2.1.335"]) expect(doc).toContain(v);
    for (const s of ["**S1**", "**S2**", "**S3**", "**S4**", "**S5**", "**S6**"]) expect(doc, s).toContain(s);
    expect(doc).toContain("`PostToolUse` carries a model");
    expect(doc).toContain("`UserPromptExpansion` carries `prompt_id`");
    expect(read("docs/spikes/README.md").split("\n").some((l) => l.startsWith("| S10 |") && l.includes("s10-skill-hooks.md"))).toBe(true);
    const contract = read("spikes/contract.ts");
    for (const s of ["S1 ", "S2 ", "S3 ", "S4 ", "S6 "]) expect(contract, s).toContain(`check("${s}`);
  });
});
