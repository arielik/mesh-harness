// RL-62 WP5 (plan docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md §3.1, §3.2, §3.6; REQ-62-1..4, 12-16):
// FOR YOU as its own section, the sticky column header, and the DEBRIEFS pane with its columns, order and ABOUT.
// Pure: frames from renderList / composeLayout with a plain theme; every line checked for its width.

import { describe, expect, it } from "vitest";
import type { DebriefSummary, Session } from "../../protocol/index.ts";
import { buildDebriefs, debriefAbout, debriefAboutFull, debriefFacts, debriefItem, debriefSource, genericTitle, paneCap, paneOneLineText, paneWidths, severityCell, sortDebriefs, waitingCell, type DebriefItem } from "./debriefs.ts";
import { buildForYou, openHints, openLines } from "./foryou.ts";
import { composeLayout, type ForYouRow } from "./layouts.ts";
import { renderList, type View } from "./render.ts";
import { visibleWidth } from "./screen.ts";
import { createTheme } from "./theme.ts";

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const DAY = 86_400_000;
const plain = createTheme({}, { depth: "none", ascii: false });

function sess(i: number, o: Partial<Session> = {}): Session {
  return {
    sid: `s${String(i).padStart(3, "0")}`,
    claudeSessionIds: [`c${i}`],
    cwd: `/home/dev01/src/repo${i}`,
    kind: "interactive",
    state: "idle",
    quiet: false,
    startedAt: NOW - DAY,
    lastEventAt: NOW - i * MIN,
    turns: 1,
    humanPrompts: 1,
    seenByReconciler: true,
    name: `sess${i}`,
    repo: { id: `r${i}`, name: `repo${i}` },
    ...o,
  } as Session;
}

/** The sessions of the mockups (M1): 1 needs you, 2 working, 3 idle, 1 ended. */
const SESSIONS: Session[] = [
  sess(1, { name: "auth-fix", repo: { id: "a", name: "api-server" }, state: "needs_you", needs: "permission" }),
  sess(2, { name: "orchestrator (main)", repo: { id: "a", name: "api-server" }, state: "working", turns: 37 }),
  sess(3, { name: "docs", repo: { id: "d", name: "docs-site" }, state: "working", turns: 2 }),
  sess(4, { name: "dark-mode", repo: { id: "w", name: "web-app" }, lastMessage: "Wrote the dark-mode design; plan v2 proposed" }),
  sess(5, { name: "release", repo: { id: "c", name: "cli-tools" }, lastMessage: "Opened MR !482 with the 2.3.0 changelog" }),
  sess(6, { name: "scratch", repo: { id: "n", name: "notes" } }),
  sess(7, { name: "etl-backfill", repo: { id: "p", name: "data-pipeline" }, state: "ended", endedReason: "other" }),
];

const FOR_YOU: ForYouRow[] = [
  { key: "plan:G14", kind: "plan", icon: "decision", name: "G14", text: "plan v2 waits for your approval · 5 steps · by dark-mode", at: NOW - 9 * MIN },
  { key: "offer:G15.ci", kind: "offer", icon: "offer", name: "G15.ci", text: "offered by @alice: move CI jobs to the new runners", at: NOW - 60 * MIN },
  { key: "failed:G12.tests", kind: "failed", icon: "failed", name: "G12.tests", text: "failed: 3 tests failed in the auth suite", at: NOW - 120 * MIN },
];

const pulse = (agent: string, pulseTitle?: string) => ({ kind: "pulse" as const, pulse: "p-8", preset: "routine-audit", agent, ...(pulseTitle ? { pulseTitle } : {}) });
const D169: DebriefSummary = { step: "G169.debrief", goal: "G169", title: "Review report findings", repo: "infra", state: "ready", items: 5, read: false, at: NOW - 3 * DAY, dueAt: NOW - DAY, source: pulse("code-quality-audit", "weekly audit"), severity: { S1: 1, S3: 4 }, top: [{ severity: "S1", title: "secrets read from a world-readable file in deploy.sh" }, { severity: "S3", title: "retry loop without a cap in the queue worker" }], round: 1, goalTitle: "code-quality-audit on infra (2026-12-18T09:00:00.000Z)" };
const D166: DebriefSummary = { step: "G166.debrief", goal: "G166", title: "Review report findings", repo: "billing-svc", state: "ready", items: 39, read: false, at: NOW - 3 * DAY, source: pulse("code-quality-audit"), severity: { S2: 2, S3: 37 }, top: [{ severity: "S2", title: "token check skipped on the /admin routes" }] };
const D175: DebriefSummary = { step: "G175.debrief", goal: "G175", title: "Review report findings", repo: "web-app", state: "ready", items: 4, read: false, at: NOW - 2 * DAY, source: pulse("nightly-ci"), severity: { S2: 4 }, top: [{ severity: "S2", title: "e2e job times out on the new runners" }] };
const D174: DebriefSummary = { step: "G174.debrief", goal: "G174", title: "Review report findings", repo: "api-server", state: "ready", items: 7, read: false, at: NOW - 2 * DAY + MIN, source: pulse("complexity-audit"), severity: { S3: 7 }, top: [{ severity: "S3", title: "handleRequest has 41 branches" }] };
/** A 0.1.82 hub: none of the RL-62 fields. */
const OLD: DebriefSummary = { step: "G160.debrief", goal: "G160", title: "Review report findings (3 left)", repo: "infra", state: "ready", items: 8, read: false, at: NOW - 5 * DAY };

const DEBRIEFS = buildDebriefs({ debriefs: [D174, D175, D166, D169], now: NOW }).rows;

function view(width: number, height: number, o: Partial<View> = {}): View {
  return {
    sessions: SESSIONS,
    messages: [],
    now: NOW,
    width,
    height,
    header: "mesh 0.1.83 · dev01",
    color: false,
    theme: plain,
    selected: "s002",
    forYou: FOR_YOU,
    debriefRows: DEBRIEFS,
    debriefs: DEBRIEFS.length,
    ...o,
  };
}

/** A frame's lines, each checked to be at most \`width\` columns; exactly \`height\` lines. */
function frame(v: View): string[] {
  const f = renderList(v);
  expect(f.lines).toHaveLength(v.height);
  for (const l of f.lines) expect(visibleWidth(l), l).toBeLessThanOrEqual(v.width);
  return f.lines.map((l) => l.trimEnd());
}

const at = (lines: readonly string[], text: string) => lines.findIndex((l) => l.includes(text));

describe("RL-62 F1: FOR YOU as its own section, sticky column header", () => {
  it("test_RL62_REQ_62_1_column_header_is_the_first_line_of_sessions", () => {
    const l = frame(view(200, 37));
    const head = at(l, "NAME");
    expect(head).toBeGreaterThan(at(l, "G12.tests"));
    expect(l[head - 1]).toBe("");
    expect(l[head + 1]).toBe("NEEDS YOU · SESSIONS (1)");
    // Never above FOR YOU.
    expect(at(l, "NEEDS YOU · DECIDE (3)")).toBeLessThan(head);
    expect(l.filter((x) => x.includes("NAME") && x.includes("STATUS"))).toHaveLength(1);
  });

  it("test_RL62_REQ_62_1_sticky_header_then_the_more_marker", () => {
    // Short screen, cursor on the ended row at the end: the viewport starts below the header.
    const f = renderList(view(120, 16, { selected: "s007", debriefRows: [] }));
    const l = f.lines.map((x) => x.trimEnd());
    const head = at(l, "NAME");
    expect(head).toBe(2);
    expect(l[head + 1]).toMatch(/^ {2}↑ \d+ more lines?$/);
    expect(l.filter((x) => x.includes("NAME") && x.includes("STATUS"))).toHaveLength(1);
    expect(l.join("\n")).toContain("etl-backfill");
    // Scrolled back to FOR YOU: the header is in its place again, never over FOR YOU rows.
    const back = frame(view(120, 16, { selected: "plan:G14", debriefRows: [], top: f.top }));
    expect(at(back, "NAME")).toBeGreaterThan(at(back, "G14") > -1 ? at(back, "G14") : -1);
    expect(at(back, "G14")).toBeGreaterThan(-1);
  });

  it("test_RL62_REQ_62_1_no_header_while_only_for_you_rows_show", () => {
    const many: ForYouRow[] = Array.from({ length: 20 }, (_, i) => ({ key: `f${i}`, kind: "failed", icon: "failed" as const, name: `G${i}.x`, text: `failed ${i}`, at: NOW - MIN }));
    const l = frame(view(120, 14, { forYou: many, selected: "f0", debriefRows: [] }));
    expect(at(l, "NAME")).toBe(-1);
  });

  it("test_RL62_REQ_62_2_for_you_row_shape", () => {
    const l = frame(view(120, 36));
    const row = l[at(l, "G12.tests")] as string;
    // cursor, icon, NAME (longest FOR YOU name G12.tests: 9), two spaces, the text, the age at the line end.
    expect(row.startsWith("  ✗ G12.tests  failed: 3 tests failed in the auth suite")).toBe(true);
    expect(row).toMatch(/ 2h$/);
    expect(row).toHaveLength(120);
    expect(l[at(l, "G14")]).toMatch(/^ {2}◇ G14 {8}plan v2 waits/);
  });

  it("test_RL62_REQ_62_3_for_you_head_counts_offers_and_has_no_right_part", () => {
    const l = frame(view(200, 37));
    expect(l[at(l, "NEEDS YOU · DECIDE")]).toBe("NEEDS YOU · DECIDE (3) · 1 offer");
    expect(l.join("\n")).not.toContain("decide inside");
    const two = frame(view(200, 37, { forYou: [...FOR_YOU, { ...(FOR_YOU[1] as ForYouRow), key: "offer:G16.x", name: "G16.x" }], snoozed: 2 }));
    expect(two[at(two, "NEEDS YOU · DECIDE")]).toBe("NEEDS YOU · DECIDE (4) · 2 offers · 2 snoozed");
  });

  it("test_RL62_REQ_62_4_no_for_you_rows_no_head_no_gap", () => {
    const l = frame(view(200, 37, { forYou: [] }));
    expect(at(l, "NEEDS YOU · DECIDE")).toBe(-1);
    expect(l[0]).toContain("decide (0)");
    // The column header follows the header's empty line directly.
    expect(l[1]).toBe("");
    expect(l[2]).toContain("NAME");
  });
});

describe("RL-62 F5: the DEBRIEFS pane", () => {
  it("test_RL62_REQ_62_12_debriefs_are_never_for_you_rows", () => {
    const b = buildForYou({ debriefs: [D169, OLD], attention: [{ kind: "debrief_overdue", text: "G169.debrief is overdue", goal: "G169", step: "G169.debrief", at: NOW - MIN }], now: NOW });
    expect(b.rows).toHaveLength(0);
    // The pane is at the bottom, right above the chrome; the empty rows of a short list go above its rule.
    const l = frame(view(200, 37));
    const rule = at(l, "─ DEBRIEFS (4) ─");
    expect(rule).toBeGreaterThan(at(l, "etl-backfill"));
    expect(l[rule - 1]).toBe("");
    expect(l[rule + 1]).toMatch(/^ {4}GOAL {4}SOURCE/);
    expect(l[rule + 5]).toContain("G174");
    // No debrief: no pane.
    expect(frame(view(200, 37, { debriefRows: [] })).join("\n")).not.toContain("DEBRIEFS (");
  });

  it("test_RL62_REQ_62_12_pane_in_band_and_detail", () => {
    for (const layout of ["band", "detail"] as const)
      for (const [w, h] of [
        [200, 40],
        [120, 37],
      ] as const) {
        const f = composeLayout({ view: view(w, h), layout, forYou: FOR_YOU });
        const text = f.regions.flatMap((r) => r.lines).join("\n");
        expect(text, `${layout} ${w}`).toContain("DEBRIEFS (4)");
        expect(text).toContain("G169");
      }
    // Detail at 200 columns: the pane is in the left column (under the list).
    const d = composeLayout({ view: view(200, 40), layout: "detail", forYou: FOR_YOU });
    const list = d.regions.find((r) => r.name === "list");
    expect(list?.lines.join("\n")).toContain("─ DEBRIEFS (4)");
  });

  it("test_RL62_REQ_62_13_height_cap_and_more_below", () => {
    expect(paneCap(37)).toBe(7);
    expect(paneCap(30)).toBe(6);
    expect(paneCap(12)).toBe(2);
    expect(paneCap(100)).toBe(8);
    // Bottom-panel Detail (120x37): at most 3 rows; the rule says where the 4th is.
    const f = composeLayout({ view: view(120, 37), layout: "detail", forYou: FOR_YOU });
    const list = (f.regions.find((r) => r.name === "list")?.lines ?? []).map((l) => l.trimEnd());
    const rule = at(list, "DEBRIEFS (4)");
    expect(list[rule]).toMatch(/^─ DEBRIEFS \(4\) ─+ 1 more below · b goes there ─$/);
    expect(list.slice(rule + 2).filter((l) => l.includes("≡"))).toHaveLength(3);
    // The cursor on the 4th: the pane scrolls to keep it in view.
    const g = composeLayout({ view: view(120, 37, { selected: "debrief:G174.debrief" }), layout: "detail", forYou: FOR_YOU });
    const gl = (g.regions.find((r) => r.name === "list")?.lines ?? []).join("\n");
    expect(gl).toContain("› ≡ G174");
    expect(gl).toContain("1 more above");
  });

  it("test_RL62_REQ_62_13_one_line_pane_under_30_rows_grows_with_the_cursor", () => {
    const l = frame(view(96, 24));
    expect(l[at(l, "DEBRIEFS")]).toMatch(/^─ DEBRIEFS \(4\) · worst S1 G169 infra · b opens ─+$/);
    expect(l.filter((x) => x.includes("≡"))).toHaveLength(0);
    expect(paneOneLineText(DEBRIEFS)).toBe("DEBRIEFS (4) · worst S1 G169 infra · b opens");
    // The cursor inside: the pane grows to the cap (floor(24/5) = 4), the list gives up those rows.
    const inside = frame(view(96, 24, { selected: "debrief:G175.debrief" }));
    expect(inside.filter((x) => x.includes("≡"))).toHaveLength(4);
    expect(inside.join("\n")).toContain("› ≡ G175");
    // 80x24: the one-line pane too.
    expect(frame(view(80, 24)).join("\n")).toContain("─ DEBRIEFS (4) · worst S1 G169 infra · b opens ─");
  });

  it("test_RL62_REQ_62_14_columns_at_200_160_120_100_and_80", () => {
    const row = (l: string[], goal: string) => l[at(l, `≡ ${goal}`)] as string;
    // 200: SOURCE 22 with the pulse title, REPO 16, SEVERITY 14.
    const w200 = frame(view(200, 37));
    expect(row(w200, "G169")).toMatch(/^ {2}≡ G169 {4}code-quality-audit · … {2}infra {17}5 {2}1 S1 · 4 S3 {5}secrets read from a world-readable file in deploy\.sh +3d over$/);
    expect(w200[at(w200, "GOAL")]).toContain("ABOUT (the worst finding)");
    expect(row(w200, "G166")).toMatch(/ 3d$/);
    // 160: the widest cells.
    expect(paneWidths(160)).toMatchObject({ source: 22, repo: 16, severity: 14, short: false, wide: true });
    // 120: SOURCE 18, REPO 12, SEVERITY 12; no pulse title.
    const w120 = frame(view(120, 36));
    // The M2 mockup's row, exactly.
    expect(row(w120, "G169")).toBe("  ≡ G169    code-quality-audit  infra             5  1 S1 · 4 S3   secrets read from a world-readable file in…   3d over");
    expect(row(w120, "G166")).toBe("  ≡ G166    code-quality-audit  billing-svc      39  2 S2 · 37 S3  token check skipped on the /admin routes           3d");
    expect(paneWidths(120)).toMatchObject({ source: 18, repo: 12, severity: 12, short: false, wide: false });
    // 100 (and the 119-column list of Detail): worst only, head WORST; ABOUT keeps 24.
    const w100 = frame(view(100, 30));
    expect(row(w100, "G166")).toMatch(/^ {2}≡ G166 {4}code-quality-… {2}billing-s… {5}39 {2}S2 \+38 {2}token check/);
    expect(w100[at(w100, "GOAL")]).toContain("WORST");
    expect(paneWidths(100).about).toBeGreaterThanOrEqual(24);
    expect(paneWidths(119).about).toBeGreaterThanOrEqual(24);
    // 80: ABOUT goes.
    expect(paneWidths(80).about).toBe(0);
    const w80 = frame(view(80, 30));
    expect(w80[at(w80, "GOAL")]).not.toContain("ABOUT");
    // No pulse id or preset in a row, at any width.
    for (const l of [w200, w120, w100, w80]) for (const x of l.filter((y) => y.includes("≡"))) expect(x).not.toMatch(/p-8|routine-audit/);
  });

  it("test_RL62_REQ_62_14_colours: only the S1/S2 count and an overdue WAITING are warn", () => {
    const th = createTheme({}, { depth: "16", ascii: false });
    const l = renderList(view(200, 37, { theme: th, color: true, selected: "s001" })).lines;
    const r169 = l.find((x) => x.includes("G169")) ?? "";
    const r174 = l.find((x) => x.includes("G174")) ?? "";
    const warn = th.fg("warn", "X").split("X")[0] as string;
    expect(r169).toContain(`${warn}1 S1`);
    expect(r169).toContain(`${warn} 3d over`);
    expect(r174).not.toContain(warn);
  });

  it("test_RL62_REQ_62_15_order_worst_then_oldest_no_severity_last", () => {
    const order = sortDebriefs([OLD, D174, D175, D166, D169]).map((d) => d.goal);
    expect(order).toEqual(["G169", "G166", "G175", "G174", "G160"]);
    expect(DEBRIEFS.map((r) => r.name)).toEqual(["G169", "G166", "G175", "G174"]);
  });

  it("test_RL62_REQ_62_16_about_and_source_with_old_and_new_summaries", () => {
    expect(debriefAbout({ ...D169, headline: "1 secret leak, 4 style nits" })).toEqual({ text: "1 secret leak, 4 style nits", from: "headline" });
    expect(debriefAbout(D169)).toEqual({ text: "secrets read from a world-readable file in deploy.sh", from: "finding" });
    expect(debriefAbout({ ...OLD, title: "Fix the flaky deploy job" })).toEqual({ text: "Fix the flaky deploy job", from: "title" });
    expect(debriefAbout(OLD)).toEqual({ text: "8 findings to review", from: "count" });
    expect(debriefAbout({ ...OLD, title: "", items: 1 }).text).toBe("1 finding to review");
    expect(genericTitle("Review report findings")).toBe(true);
    expect(genericTitle("Review report findings (12 left)")).toBe(true);
    expect(genericTitle("Review the auth findings")).toBe(false);
    // The full form where there is no SEVERITY cell.
    expect(debriefAboutFull(D169)).toBe("S1 secrets read from a world-readable file in deploy.sh · +4");
    expect(debriefAboutFull(OLD)).toBe("8 findings to review");
    // SOURCE: the agent (and the pulse title when wide), residual, goal, an older hub.
    expect(debriefSource(D169, true)).toBe("code-quality-audit · weekly audit");
    expect(debriefSource(D169, false)).toBe("code-quality-audit");
    expect(debriefSource({ ...D169, residualOf: "G150.debrief" }, true)).toBe("residual of G150");
    expect(debriefSource({ ...D169, source: { kind: "goal" } }, true)).toBe("goal");
    expect(debriefSource(OLD, true)).toBe("—");
    expect(severityCell(OLD, false)).toBe("—");
    expect(severityCell(D166, true)).toBe("S2 +38");
    expect(waitingCell(D169, NOW)).toBe("3d over");
    expect(waitingCell(OLD, NOW)).toBe("5d");
    expect(waitingCell(OLD, NOW, true)).toBe("5d over");
    // A 0.1.82 hub's row still reads: the count, no source, no severity.
    const l = frame(view(200, 37, { debriefRows: buildDebriefs({ debriefs: [OLD], now: NOW }).rows }));
    expect(l[at(l, "≡ G160")]).toMatch(/^ {2}≡ G160 {4}— {23}infra {17}8 {2}— {15}8 findings to review +5d$/);
  });

  it("test_RL62_REQ_62_18_opened_debrief_facts_and_hints", () => {
    const item = DEBRIEFS[0] as DebriefItem;
    const facts = debriefFacts(item, NOW, false);
    const labels = facts.map(([k]) => k).filter(Boolean);
    expect(labels).toEqual(["FROM", "ABOUT", "ITEMS", "WORST", "WAITING", "KEYS"]);
    const text = facts.map(([k, v]) => `${k} ${v}`).join("\n");
    expect(text).toContain("FROM code-quality-audit of infra · pulse p-8 \"weekly audit\" (routine-audit)");
    expect(text).toContain("goal G169: code-quality-audit on infra");
    expect(text).toContain("ITEMS 5 to review · 1 S1 · 4 S3 · round 1 · pre-read not marked");
    expect(text).toContain("WORST S1 secrets read from a world-readable file in deploy.sh");
    expect(text).toContain(" S3 retry loop without a cap in the queue worker");
    expect(text).toContain("… 3 more");
    expect(text).toMatch(/WAITING 3d · \S+ over its SLA/);
    expect(text).toContain("KEYS ⏎ open (inside it, y starts: mesh debrief G169.debrief) · z snooze 1h · b next debrief");
    expect(debriefFacts(item, NOW, true).at(-1)?.[1]).toBe("y starts it: mesh debrief G169.debrief · z snooze 1h · Esc back");
    expect(openHints(item, 0, 1)).toBe("y start debrief · z snooze 1h · Esc back");
    const open = openLines(item, 120, 0, NOW).join("\n");
    expect(open).toContain("WORST      S1 secrets read");
    // The Detail panel shows the facts with the cursor on a debrief (M3).
    const d = composeLayout({ view: view(200, 40, { selected: item.key }), layout: "detail", forYou: FOR_YOU });
    const panel = d.regions.find((r) => r.name === "detail")?.lines.join("\n") ?? "";
    expect(panel).toContain("FROM");
    expect(panel).toContain("WORST");
    const top = d.regions.find((r) => r.name === "top")?.lines[0] ?? "";
    expect(top).toContain("G169 · debrief");
    expect(top).toContain("infra · G169.debrief");
  });

  it("test_RL62_debrief_item_keys_and_overdue_notice", () => {
    const b = buildDebriefs({ debriefs: [D166, OLD], overdue: new Set(["G160.debrief"]), snoozed: { "debrief:G166.debrief": NOW + MIN }, now: NOW });
    expect(b.snoozed).toBe(1);
    expect(b.rows.map((r) => r.key)).toEqual(["debrief:G160.debrief"]);
    expect(b.rows[0]?.overdue).toBe(true);
    expect(debriefItem(D169)).toMatchObject({ key: "debrief:G169.debrief", kind: "debrief", icon: "debrief", name: "G169" });
  });
});
