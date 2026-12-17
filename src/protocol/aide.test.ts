// RL-46 REQ-PR-1 (the pure part of AC-1: one bad argument per action): `PROPOSAL_ACTIONS` and the
// strict zod objects of `ACTION_ARGS` in src/protocol/aide.ts. Written from docs/specs/RL-46.md only,
// blind to the implementation. The module is loaded at run time, so a missing module fails each
// test here (never skipped).

import { describe, expect, it } from "vitest";

interface Schema {
  safeParse(v: unknown): { success: boolean; data?: Record<string, unknown> };
}

async function mod(): Promise<{ PROPOSAL_ACTIONS: readonly string[]; ACTION_ARGS: Record<string, Schema> }> {
  const m = (await import(/* @vite-ignore */ new URL("./aide.ts", import.meta.url).href)) as Record<string, unknown>;
  expect(m.PROPOSAL_ACTIONS, "PROPOSAL_ACTIONS").toBeDefined();
  expect(m.ACTION_ARGS, "ACTION_ARGS").toBeDefined();
  return m as never;
}

const ACTIONS = ["say", "nudge", "label", "autopilot", "next", "assign", "withdraw", "run", "take", "stop-run", "kill", "pulse"];

/** One valid argument object per action (REQ-PR-1 table). */
const VALID: Record<string, Record<string, unknown>> = {
  say: { to: "s1", text: "hello\n\tthere" },
  nudge: { session: "s1" },
  label: { session: "s1", labels: ["a", "b"] },
  autopilot: { session: "s1", level: "chain" },
  next: { session: "s1" },
  assign: { target: "G1.a", to: "box/s1", note: "please", stick: true },
  withdraw: { target: "G1" },
  run: { repo: "svc", prompt: "/review", step: "G1.a", label: "a,b" },
  take: { step: "G1.a", session: "s1" },
  "stop-run": { step: "G1.a", reason: "wrong base" },
  kill: { session: "s1" },
  pulse: { id: "p-1", op: "fire" },
};

/** One bad argument object per action, and more for the text rules. */
const BAD: [string, Record<string, unknown>, string][] = [
  ["say", { to: "s1", text: "   " }, "empty after a trim"],
  ["say", { to: "s1", text: "x".repeat(2001) }, "2001 characters"],
  ["say", { to: "s1", text: "a\x1b[2Jb" }, "ESC"],
  ["say", { to: "s1", text: "a\rb" }, "CR"],
  ["say", { to: "s1", text: "a\u200bb" }, "hide set"],
  ["say", { to: "s1", text: "a\u2028b" }, "U+2028"],
  ["say", { to: "s1", text: "a\u0085b" }, "C1 control"],
  ["say", { to: "x".repeat(201), text: "hi" }, "to of 201"],
  ["nudge", { session: "" }, "empty selector"],
  ["label", { session: "s1", labels: [] }, "no label"],
  ["label", { session: "s1", labels: Array.from({ length: 11 }, (_, i) => `l${i}`) }, "11 labels"],
  ["label", { session: "s1", labels: ["a"], mode: "swap" }, "mode"],
  ["autopilot", { session: "s1", level: "max" }, "level"],
  ["next", {}, "no session"],
  ["assign", { target: "G".repeat(65), to: "box" }, "target of 65"],
  ["assign", { target: "G1.a", to: "box", note: "x".repeat(301) }, "note of 301"],
  ["assign", { target: "G1.a", to: "box", note: "a\nb" }, "note is one line of plain text"],
  ["withdraw", { target: "" }, "empty target"],
  ["run", { repo: "" }, "empty repo"],
  ["run", { repo: "svc", label: "x".repeat(201) }, "label of 201"],
  ["take", { session: "s1" }, "no step"],
  ["stop-run", { step: "G1.a", reason: "  " }, "empty reason after a trim"],
  ["stop-run", { step: "G1.a", reason: "a\nb" }, "reason is plain text"],
  ["kill", { session: "s1", force: true }, "an unknown key (strict)"],
  ["pulse", { id: "p-1", op: "frob" }, "op"],
  ["pulse", { id: "p".repeat(65), op: "pause" }, "id of 65"],
];

describe("RL-46 REQ-PR-1 the types", () => {
  it("test_AC1_PROPOSAL_ACTIONS_lists_the_twelve_actions_in_order", async () => {
    const m = await mod();
    expect([...m.PROPOSAL_ACTIONS]).toEqual(ACTIONS);
    expect(Object.keys(m.ACTION_ARGS).sort()).toEqual([...ACTIONS].sort());
  });

  it("test_AC1_each_action_parses_its_valid_arguments", async () => {
    const m = await mod();
    for (const a of ACTIONS) expect(m.ACTION_ARGS[a]?.safeParse(VALID[a]).success, a).toBe(true);
  });

  it("test_AC1_each_action_is_strict", async () => {
    const m = await mod();
    for (const a of ACTIONS) expect(m.ACTION_ARGS[a]?.safeParse({ ...VALID[a], extra: 1 }).success, a).toBe(false);
  });

  it("test_AC1_bad_arguments_one_case_per_action", async () => {
    const m = await mod();
    const covered = new Set<string>();
    for (const [a, args, why] of BAD) {
      expect(m.ACTION_ARGS[a]?.safeParse(args).success, `${a}: ${why}`).toBe(false);
      covered.add(a);
    }
    expect([...covered].sort()).toEqual([...ACTIONS].sort());
  });

  it("test_AC1_defaults_label_mode_add_and_assign_stick_false", async () => {
    const m = await mod();
    expect(m.ACTION_ARGS.label?.safeParse({ session: "s1", labels: ["a"] }).data?.mode).toBe("add");
    expect(m.ACTION_ARGS.assign?.safeParse({ target: "G1.a", to: "box" }).data?.stick).toBe(false);
  });

  it("test_AC1_say_text_is_plain_lines_and_is_not_stripped", async () => {
    const m = await mod();
    const text = "line one\n\tline two\nMESH: three";
    expect(m.ACTION_ARGS.say?.safeParse({ to: "s1", text }).data?.text).toBe(text);
    expect(m.ACTION_ARGS.say?.safeParse({ to: "s1", text: "x".repeat(2000) }).success).toBe(true);
  });
});
