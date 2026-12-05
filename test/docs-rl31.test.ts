// RL-31 AC-18 (REQ-DEPHUB-4): the docs name the overrule of a stage decision, the stage caps,
// decider suspension and skip_on_fail stages, their routes, events, config and the 0.1.48 upgrade.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const row = (text: string, start: string) => text.split("\n").find((l) => l.startsWith(start)) ?? "";
const para = (text: string, start: string) => text.split("\n").find((l) => l.startsWith(start)) ?? "";

describe("RL-31 AC-18 docs", () => {
  it("test_AC18_events", () => {
    const text = read("docs/events.md");
    const over = row(text, "| `item.overruled` |");
    for (const w of ["`lineage`", "`fp`", "`from`", "`to`", "`overruled`", "`key`", "`hash`", "`round`", "`at`", "`service`"]) expect(over, w).toContain(w);
    const susp = row(text, "| `decider.suspended` |");
    for (const w of ["`key`", "`hash`", "`by`", "`person`", "`rule`", "`reason`", "`decisions`", "`overruled`", "`windowDays`", "`via`"]) expect(susp, w).toContain(w);
    const lifted = row(text, "| `decider.lifted` |");
    for (const w of ["`key`", "`hash`", "`reason`", "`via`"]) expect(lifted, w).toContain(w);
    expect(row(text, "| `item.disposed` |")).toContain("`overrule`");
    const skipped = row(text, "| `step.skipped` |");
    for (const w of ["`when`", "`failed`", "`parked`", "`not_started`", "`stalled`"]) expect(skipped, w).toContain(w);
    expect(row(text, "| `review.recorded` |")).toContain("`suspended`");
  });

  it("test_AC18_concepts", () => {
    const text = read("docs/guide/concepts.md");
    for (const [h, f] of [
      ["**Overruling a stage decision**", "`stage-overrule`"],
      ["**Stage caps**", "`stage-caps`"],
      ["**Suspending a decider**", "`decider-suspend`"],
      ["**A stage that fails or does not start**", "`stage-skip-on-fail`"],
    ]) {
      const p = para(text, h as string);
      expect(p, h).toContain(f as string);
      expect(p, h).toContain("0.1.48");
    }
    const skip = para(text, "**A stage that fails or does not start**");
    expect(skip).toContain("a stop-run of a `skip_on_fail` stage is final and cannot be resumed");
    expect(skip).toContain("a person's park stays `parked`");
    expect(skip).toContain("during a fleet pause no machine takes an offer, so a stage with `start_within` is skipped when the pause outlasts the window");
  });

  it("test_AC18_scheduled_reviews", () => {
    const text = read("docs/guide/scheduled-reviews.md");
    for (const k of ["may_decide", "max_defer_days", "skip_on_fail", "start_within"]) expect(row(text, `| \`${k}\` |`), k).not.toBe("");
  });

  it("test_AC18_auth", () => {
    const text = read("docs/guide/auth.md");
    expect(row(text, "| `POST /v1/steps/:id/dispositions/overrule` |")).toMatch(/`goals:decide` \| required \|.*keeps `admin`/);
    expect(row(text, "| `POST /v1/deciders/suspend` |")).toMatch(/`goals:decide` \| required \|/);
    expect(row(text, "| `POST /v1/deciders/lift` |")).toMatch(/`goals:decide` \| required \|.*keeps `approver` and `admin`/);
    expect(text).toContain("`GET /v1/steps/:id/stage-decisions`");
    expect(text).toContain("`GET /v1/deciders`");
  });

  it("test_AC18_install", () => {
    const text = read("docs/guide/install.md");
    expect(text).toContain("decider_suspend:");
    for (const w of ["share: 0.2", "window: 14d", "min_decisions: 10", "`decider_suspend: false`"]) expect(text, w).toContain(w);
  });

  it("test_AC18_operations", () => {
    const text = read("docs/guide/operations.md");
    expect(text).toContain("## Upgrading to 0.1.48");
    expect(text).not.toContain("## Upgrading to 0.1.47");
    const p = text.split("\n").find((l) => l.includes("0.1.48 (RL-31) adds the overrule of a stage decision")) ?? "";
    for (const w of ["`decider-suspend`", "`stage-caps`", "`stage-overrule`", "`stage-skip-on-fail`", "No migration."]) expect(p, w).toContain(w);
    expect(p).toContain("Upgrade the hub before a preset uses the new keys: an older hub drops them without an error.");
    expect(p).toContain("Do not downgrade the hub after an overrule: an older hub cannot read an item whose history holds one.");
    expect(text).toContain("RL-31 adds `decider-suspend`, `stage-caps`, `stage-overrule` and `stage-skip-on-fail`");
  });
});
