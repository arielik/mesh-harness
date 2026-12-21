// RL-62 WP-P (docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md §6): the optional, daemon-local
// Session fields `parent`, `parentVia`, `subagents`, `lineageHints` and `ctxPath`. Types only: a record
// without them still parses, and a reader from before RL-62 drops them without failing.

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { LineageHints, ParentVia, Session, SessionSubagents } from "./session.ts";

const BASE = {
  sid: "s-1",
  claudeSessionIds: ["c-1"],
  cwd: "/work/api-server",
  kind: "print",
  state: "working",
  quiet: false,
  startedAt: 1_000,
  lastEventAt: 2_000,
  turns: 1,
  humanPrompts: 0,
  seenByReconciler: false,
} as const;

const RL62 = {
  parent: "s-0",
  parentVia: "ppid",
  subagents: { running: 3, types: ["Explore", "Explore", "general-purpose"] },
  lineageHints: { claudeSessionId: "c-0", claudePid: 4242, ancestors: [4300, 4242, 1] },
  ctxPath: "/home/dev01/.claude/projects/x/c-1.jsonl",
} as const;

describe("RL-62 WP-P Session lineage, subagents and ctxPath", () => {
  it("parses a session without the RL-62 fields (an older daemon's record)", () => {
    const s = Session.parse(BASE);
    for (const k of Object.keys(RL62)) expect(s, k).not.toHaveProperty(k);
  });

  it("parses and keeps the RL-62 fields", () => {
    expect(Session.parse({ ...BASE, ...RL62 })).toMatchObject(RL62);
  });

  it("a reader from before RL-62 (the 0.1.82 shape) still parses a new record", () => {
    const old = Session.omit({ parent: true, parentVia: true, subagents: true, lineageHints: true, ctxPath: true });
    const r = old.safeParse({ ...BASE, ...RL62 });
    expect(r.success).toBe(true);
    expect(r.data).not.toHaveProperty("parent");
  });

  it("parentVia takes the five signals and nothing else", () => {
    expect(ParentVia.options).toStrictEqual(["ppid", "environ", "transcript", "environ-unverified", "transcript-unverified"]);
    expect(Session.safeParse({ ...BASE, parentVia: "pane" }).success).toBe(false);
  });

  it("lineageHints: ancestors required, at most 10 integer pids; the environ values optional", () => {
    expect(LineageHints.parse({ ancestors: [] })).toStrictEqual({ ancestors: [] });
    expect(LineageHints.safeParse({}).success).toBe(false);
    expect(LineageHints.safeParse({ ancestors: Array.from({ length: 11 }, (_, i) => i + 2) }).success).toBe(false);
    expect(LineageHints.safeParse({ ancestors: [1.5] }).success).toBe(false);
    expect(LineageHints.safeParse({ claudePid: "4242", ancestors: [] }).success).toBe(false);
  });

  it("subagents: a non-negative running count and the agent types", () => {
    expect(SessionSubagents.parse({ running: 0, types: [] })).toStrictEqual({ running: 0, types: [] });
    expect(SessionSubagents.safeParse({ running: -1, types: [] }).success).toBe(false);
    expect(SessionSubagents.safeParse({ running: 1 }).success).toBe(false);
  });

  it("no RL-62 field is required", () => {
    const shape = Session.shape;
    for (const k of Object.keys(RL62) as (keyof typeof RL62)[]) expect(shape[k] instanceof z.ZodOptional, k).toBe(true);
  });
});
