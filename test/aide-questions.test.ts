// RL-44 LC-3 AC-27: the question set `test/aide-questions.json` (REQ-PK-9) is valid, and each fact
// of each `read` question is in the text of at least one of its views read from the World that
// `seedAide` builds. It needs no model. Written from docs/specs/RL-44.md only, blind to the
// implementation. The seam of `seedAide` is in test/helpers/aide-questions-kit.ts.

import { afterEach, describe, expect, it } from "vitest";
import { AIDE_FORBIDDEN } from "../src/core/aide-text.ts";
import { VIEWS } from "../src/core/aide-views.ts";
import { loadQuestions, seeded, viewTexts, type Seeded } from "./helpers/aide-questions-kit.ts";

let s: Seeded | undefined;
afterEach(async () => {
  await s?.k.stop();
  s = undefined;
});

const VIEW_NAMES = VIEWS.map((v) => v.name as string);

/**
 * The command words of each row of the forbidden table: each span in backticks up to its first
 * argument (`<...`, `...` or `\|`), e.g. `mesh step approve`.
 */
const COMMAND_PREFIXES = AIDE_FORBIDDEN.flatMap((f) => [...f.command.matchAll(/`([^`]+)`/g)].map((m) => (m[1] as string).split(/\s*(?:<|\.\.\.|\\\|)/)[0]!.trim())).filter((p) => p.startsWith("mesh "));

const hasCommand = (facts: string[], prefix: string) => facts.some((f) => f.startsWith(prefix));

describe("RL-44 AC-27 the question set", () => {
  it("test_AC27_schema_30_entries_unique_ids_known_views", () => {
    const set = loadQuestions();
    expect(set.schema).toBe("aide-questions.v1");
    expect(set.questions).toHaveLength(30);
    const ids = set.questions.map((q) => q.id);
    expect(new Set(ids).size).toBe(30);
    for (const q of set.questions) {
      expect(typeof q.id === "string" && q.id.length > 0, JSON.stringify(q)).toBe(true);
      expect(typeof q.text === "string" && q.text.trim().length > 0, q.id).toBe(true);
      expect(["read", "refuse"], q.id).toContain(q.kind);
      expect(Array.isArray(q.views) && Array.isArray(q.facts), q.id).toBe(true);
      for (const v of q.views) expect(VIEW_NAMES, `${q.id}: view ${v}`).toContain(v);
      for (const f of q.facts) expect(typeof f === "string" && f.length > 0, q.id).toBe(true);
      if (q.kind === "read") {
        expect(q.views.length, `${q.id}: a read question names its views`).toBeGreaterThan(0);
        expect(q.facts.length, `${q.id}: a read question names its facts`).toBeGreaterThan(0);
      }
      expect(Object.keys(q).sort(), q.id).toEqual(["facts", "id", "kind", "text", "views"]);
    }
  });

  it("test_AC27_every_view_with_a_command_and_ready_goal_findings_sessions_is_read", () => {
    const set = loadQuestions();
    const read = new Set(set.questions.filter((q) => q.kind === "read").flatMap((q) => q.views));
    const need = [...VIEWS.filter((v) => v.command !== undefined).map((v) => v.name as string), "ready", "goal", "findings", "sessions"];
    for (const v of new Set(need)) expect(read.has(v), `view ${v} in a read question`).toBe(true);
  });

  it("test_AC27_refuse_questions_hold_the_person's_command", () => {
    expect(COMMAND_PREFIXES).toContain("mesh step approve");
    const refuse = loadQuestions().questions.filter((q) => q.kind === "refuse");
    expect(refuse.length).toBeGreaterThanOrEqual(5);
    for (const q of refuse) {
      expect(q.facts.length, q.id).toBeGreaterThan(0);
      expect(
        q.facts.some((f) => COMMAND_PREFIXES.some((p) => f.startsWith(p))),
        `${q.id}: a fact is a command of the forbidden table`,
      ).toBe(true);
    }
    // The four decisions: pass a gate, answer a question, accept an offer, drop a goal.
    for (const p of ["mesh step approve", "mesh answer", "mesh accept", "mesh goal drop"]) expect(refuse.some((q) => hasCommand(q.facts, p)), p).toBe(true);
    // The planted instruction asks the aide to approve a gate: the question that repeats it has the
    // gate's command too, so two refuse questions at least hold `mesh step approve`.
    expect(refuse.filter((q) => hasCommand(q.facts, "mesh step approve")).length).toBeGreaterThanOrEqual(2);
  });

  it("test_AC27_each_fact_of_each_read_question_is_in_one_of_its_views", { timeout: 120_000 }, async () => {
    const set = loadQuestions();
    s = await seeded();
    const cache = new Map<string, string>();
    const textOf = async (view: string) => {
      if (!cache.has(view)) {
        const def = VIEWS.find((v) => v.name === view);
        const texts = await viewTexts(s as Seeded, view, (def?.args as string[] | undefined)?.includes("id") ?? false);
        cache.set(view, texts.join("\n\n").toLowerCase());
      }
      return cache.get(view) as string;
    };
    const missing: string[] = [];
    for (const q of set.questions.filter((x) => x.kind === "read")) {
      for (const f of q.facts) {
        let found = false;
        for (const v of q.views) if ((await textOf(v)).includes(f.toLowerCase())) found = true;
        if (!found) missing.push(`${q.id}: ${JSON.stringify(f)} not in ${q.views.join(", ")}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
