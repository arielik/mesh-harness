// RL-62 WP-P (docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md §3.6, §6): the optional
// `DebriefSummary` additions and the `debrief-source` hub feature. Types only; a summary from an older
// hub (none of the fields) is still a `DebriefSummary`.

import { describe, expect, it } from "vitest";
import { HUB_FEATURES, type DebriefList, type DebriefSource, type DebriefSummary, type DebriefTopItem } from "./hub.ts";

describe("RL-62 WP-P DebriefSummary additions", () => {
  it("a 0.1.82 summary still type-checks (every new field optional)", () => {
    const old: DebriefSummary = { step: "G169.debrief", goal: "G169", title: "Review report findings", repo: "infra", state: "ready", items: 5, read: false, at: 1_000 };
    const list: DebriefList = { debriefs: [old], decided: [] };
    expect(list.debriefs[0]?.source).toBeUndefined();
  });

  it("a 0.1.83 summary carries source (with pulseTitle), goalTitle, severity, top, headline, round, dueAt", () => {
    const source: DebriefSource = { kind: "pulse", pulse: "p-8", pulseTitle: "nightly audit", preset: "routine-audit", agent: "auditor", slot: "2026-12-18" };
    const top: DebriefTopItem[] = [
      { severity: "S1", title: "token logged in plain text" },
      { severity: "S3", title: "retry without backoff" },
    ];
    const s: DebriefSummary = {
      step: "G169.debrief",
      goal: "G169",
      title: "Review report findings",
      repo: "infra",
      state: "ready",
      items: 5,
      read: false,
      source,
      goalTitle: "code-quality-audit on infra (2026-12-18T09:00:00.000Z)",
      severity: { S1: 1, S3: 4 },
      top,
      headline: "one secret in logs, four retry issues",
      round: 1,
      dueAt: 2_000,
    };
    expect(JSON.parse(JSON.stringify(s))).toStrictEqual(s);
    expect(s.severity?.S2).toBeUndefined();
  });

  it("source kinds", () => {
    const kinds: DebriefSource["kind"][] = ["pulse", "goal", "residual"];
    expect(kinds).toHaveLength(3);
  });
});

describe("RL-62 WP-P HUB_FEATURES", () => {
  it("has debrief-source, sorted, between debrief-sla and debrief-split", () => {
    expect([...HUB_FEATURES]).toStrictEqual([...HUB_FEATURES].sort());
    const i = HUB_FEATURES.indexOf("debrief-source");
    expect(i).toBeGreaterThan(0);
    expect([HUB_FEATURES[i - 1], HUB_FEATURES[i + 1]]).toStrictEqual(["debrief-sla", "debrief-split"]);
  });
});
