// RL-43 unit tests of src/core/aide-views.ts (docs/specs/RL-43.md REQ-SR-1, REQ-SR-2, REQ-SR-6,
// Terms): the VIEWS table, clean, jsonSafe, parseSince, secondsText, repoIs and readyRepoIs.
// The module is loaded at run time, so the rest of the suite runs while it does not exist yet.

import { describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a new module, read loosely
type Mod = any;
const load = async (): Promise<Mod> => import(/* @vite-ignore */ new URL("./aide-views.ts", import.meta.url).href);

const VIEW_NAMES = [
  "attention",
  "questions",
  "stuck",
  "sessions",
  "fleet",
  "ready",
  "goal",
  "goals",
  "offers",
  "audit",
  "findings",
  "pulses",
  "pulse",
  "health",
  "runs",
  "debriefs",
  "changes",
  "agents",
  "deciders",
  "suggest",
  "status",
  "drafts",
  "coordinators",
  "threads",
];
const NO_COMMAND = ["suggest", "drafts", "coordinators", "threads"];
const FIELDS = ["name", "summary", "phrases", "args", "source", "command", "authored"];
const NOW = Date.UTC(2026, 11, 16, 12);

describe("RL-43 REQ-SR-1 the VIEWS table", () => {
  it("RL-43 AC-1 one entry per view, with the fields of REQ-SR-1 only", async () => {
    const { VIEWS } = await load();
    const list: Mod[] = Array.isArray(VIEWS) ? VIEWS : Object.values(VIEWS);
    expect(list.map((v) => v.name).sort()).toStrictEqual([...VIEW_NAMES].sort());
    for (const v of list) {
      for (const f of Object.keys(v)) expect(FIELDS, `${v.name}.${f}`).toContain(f);
      expect(typeof v.summary, v.name).toBe("string");
      expect(v.summary, v.name).not.toContain("\n");
      expect(v.phrases.length, v.name).toBeGreaterThan(0);
      expect(v.args, v.name).toContain("limit");
      for (const a of v.args) expect(["id", "repo", "team", "since", "limit"], `${v.name} arg ${a}`).toContain(a);
      expect(typeof v.source, v.name).toBe("string");
      expect(typeof v.authored, v.name).toBe("boolean");
      if (NO_COMMAND.includes(v.name)) expect(v.command, v.name).toBeUndefined();
      else expect(typeof v.command, v.name).toBe("string");
    }
    const att = list.find((v) => v.name === "attention");
    expect(att.phrases).toContain("what is on me");
    expect(att.args).toContain("team");
    expect(list.find((v) => v.name === "audit").command).toBe("mesh audit");
    expect(list.find((v) => v.name === "ready").args).toStrictEqual(expect.arrayContaining(["id", "repo", "limit"]));
  });
});

describe("RL-43 AC-7 clean", () => {
  it("RL-43 AC-7 removes escape sequences and control characters", async () => {
    const { clean } = await load();
    expect(clean("\x1b[31mred\x1b[0m")).toBe("red");
    expect(clean("a\x1b]0;title\x07b")).toBe("ab");
    expect(clean("a\x1b]0;title\x1b\\b")).toBe("ab");
    expect(clean("a\x00b\x7fc\x9bd")).toBe("abcd");
    expect(clean("x\x1b]0;owned\x07\x1b[2J")).toBe("x");
    expect(clean("a\tb\nc\u2028d\u2029e")).toBe("a b c d e");
    expect(clean("a\u200bb\u202ec\u2066d\ufeffe")).toBe("abcde");
    expect(clean("G12.audit")).toBe("G12.audit");
  });

  it("RL-43 AC-7 cuts to 200 code points ending with …", async () => {
    const { clean } = await load();
    const long = clean("a".repeat(300));
    expect([...long]).toHaveLength(200);
    expect(long).toBe(`${"a".repeat(199)}…`);
    expect(clean("a".repeat(200))).toBe("a".repeat(200));
    const emoji = clean("😀".repeat(300));
    expect([...emoji]).toHaveLength(200);
    expect(emoji).toBe(`${"😀".repeat(199)}…`);
    // No lone surrogate.
    expect(emoji).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
  });
});

describe("RL-43 AC-7 jsonSafe", () => {
  it("RL-43 AC-7 escapes C1, DEL and the bidi set; the JSON value is the same", async () => {
    const { jsonSafe } = await load();
    const value = { text: "q \x7f x \x9b2J y \u202e z \u200b \u2028 \u2066 \ufeff", n: 1 };
    const out = jsonSafe(JSON.stringify(value, null, 2));
    for (const ch of ["\x7f", "\x9b", "\u202e", "\u200b", "\u2028", "\u2066", "\ufeff"]) expect(out.includes(ch), JSON.stringify(ch)).toBe(false);
    for (const esc of ["\\u007f", "\\u009b", "\\u202e", "\\u200b", "\\u2028", "\\u2066", "\\ufeff"]) expect(out.toLowerCase()).toContain(esc);
    expect(JSON.parse(out)).toStrictEqual(value);
    expect(jsonSafe('{"a": "plain"}')).toBe('{"a": "plain"}');
  });
});

describe("RL-43 REQ-SR-2 parseSince and secondsText", () => {
  it("RL-43 AC-10 AC-16 parseSince takes a duration or the hub's ISO form only", async () => {
    const { parseSince } = await load();
    expect(parseSince("30m", NOW)).toBe(NOW - 30 * 60_000);
    expect(parseSince("4h", NOW)).toBe(NOW - 4 * 3_600_000);
    expect(parseSince("2d", NOW)).toBe(NOW - 2 * 86_400_000);
    expect(parseSince("999999d", NOW)).toBe(0);
    expect(parseSince("2026-12-01T00:00Z", NOW)).toBe(Date.parse("2026-12-01T00:00Z"));
    expect(parseSince("2026-12-01T00:00:00.123+02:00", NOW)).toBe(Date.parse("2026-12-01T00:00:00.123+02:00"));
    for (const bad of ["2026-12-01", "yesterday", "0m", "1w", "a".repeat(30), "", "2026-12-01T00:00", "2026-13-01T00:00Z"]) expect(parseSince(bad, NOW), bad).toBeUndefined();
  });

  it("RL-43 AC-5 secondsText: whole seconds, rounded up, at least 1", async () => {
    const { secondsText } = await load();
    expect(secondsText(20_000)).toBe("20");
    expect(secondsText(30_000)).toBe("30");
    expect(secondsText(300)).toBe("1");
    expect(secondsText(200)).toBe("1");
    expect(secondsText(1_001)).toBe("2");
    expect(secondsText(0)).toBe("1");
  });
});

describe("RL-43 Terms repoIs and readyRepoIs", () => {
  it("RL-43 AC-13 repoIs is the rule of GET /v1/steps?repo=R", async () => {
    const { repoIs } = await load();
    expect(repoIs(undefined, "svc")).toBe(true);
    expect(repoIs("", "svc")).toBe(true);
    expect(repoIs("svc", "svc")).toBe(true);
    expect(repoIs("github.com/o/mesh-harness", "mesh-harness")).toBe(true);
    expect(repoIs("mesh-harness", "github.com/o/mesh-harness")).toBe(true);
    expect(repoIs("github.com/o/other", "mesh-harness")).toBe(false);
  });

  it("RL-43 AC-16 readyRepoIs is the one-way rule of mesh next --repo", async () => {
    const { readyRepoIs } = await load();
    expect(readyRepoIs(undefined, "svc")).toBe(true);
    expect(readyRepoIs("", "svc")).toBe(true);
    expect(readyRepoIs("github.com/o/mesh-harness", "mesh-harness")).toBe(true);
    expect(readyRepoIs("mesh-harness", "github.com/o/mesh-harness")).toBe(false);
    expect(readyRepoIs("github.com/o/other", "mesh-harness")).toBe(false);
  });
});
