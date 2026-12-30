// RL-59 NAME width: NAME grows from 10 to at most 28 columns on wide rows (never wider than the longest name),
// taking width from STATUS only while STATUS keeps 60. RL-62 REQ-62-2: the FOR YOU rows have their own NAME width.

import { describe, expect, it } from "vitest";
import type { Session } from "../../protocol/index.ts";
import { columnWidths, COLUMNS, DEFAULT_COLUMNS, fitColumns, NAME_MAX, NAME_STATUS_KEEP, statusWidth, type ColumnKey } from "./columns.ts";
import { composeLayout, type ForYouRow } from "./layouts.ts";
import { renderList, type View } from "./render.ts";
import { createTheme } from "./theme.ts";

const NOW = 1_800_000_000_000;
const INDENT = 4;
const plain = createTheme({}, { depth: "none", ascii: false });
const LONG = "/rc, version and restart"; // 24 characters

function sess(i: number, name: string, o: Partial<Session> = {}): Session {
  return {
    sid: `s${String(i).padStart(3, "0")}`,
    claudeSessionIds: [`c${i}`],
    cwd: `/home/dev01/src/repo${i}`,
    kind: "interactive",
    state: "idle",
    quiet: false,
    startedAt: NOW - 86_400_000,
    lastEventAt: NOW - 60_000 * i,
    lastMessage: "Done.",
    turns: 1,
    humanPrompts: 1,
    seenByReconciler: true,
    name,
    repo: { id: `r${i}`, name: `repo${i}` },
    ...o,
  } as Session;
}

const forYou: ForYouRow[] = [
  { key: "plan:G14", icon: "decision", name: "G14", text: "plan v2 waits for your approval", at: NOW - 9 * 60_000 },
  { key: "q:7", icon: "question", name: "#7 @bob", text: "which branch for the hotfix?", at: NOW - 31 * 60_000 },
];

function view(width: number, names: string[], o: Partial<View> = {}): View {
  return {
    sessions: names.map((n, i) => sess(i + 1, n)),
    messages: [],
    now: NOW,
    width,
    height: 30,
    header: "mesh · dev01",
    color: false,
    theme: plain,
    selected: "s001",
    columns: [...DEFAULT_COLUMNS],
    ...o,
  };
}

/** The header line of a list frame (the line with NAME and STATUS). */
const headerOf = (lines: readonly string[]) => lines.find((l) => l.includes("NAME") && l.includes("STATUS")) ?? "";

describe("RL-59 NAME width", () => {
  it("test_RL59_name_width_grows_to_fit_at_200_columns", () => {
    const keys = fitColumns(DEFAULT_COLUMNS, 200, INDENT);
    const w = columnWidths(keys, 200, INDENT, LONG.length);
    expect(w.name).toBe(24);
    expect(w.status).toBe(statusWidth(keys, 200, INDENT) - 14); // 14 columns moved from STATUS to NAME
    const f = renderList(view(200, [LONG, "docs"]));
    const row = f.lines.find((l) => l.includes("/rc,")) ?? "";
    expect(row).toContain(`${LONG}  repo1`);
    expect(headerOf(f.lines)).toContain(`NAME${" ".repeat(20)}  REPO`);
    // Every line is exactly within the width.
    for (const l of f.lines) expect(l.length).toBeLessThanOrEqual(200);
  });

  it("test_RL59_name_width_only_as_wide_as_the_longest_name", () => {
    const keys = fitColumns(DEFAULT_COLUMNS, 200, INDENT);
    expect(columnWidths(keys, 200, INDENT, 13).name).toBe(13);
    expect(columnWidths(keys, 200, INDENT, 6).name).toBe(COLUMNS.name.width);
    expect(columnWidths(keys, 200, INDENT, 0).name).toBe(COLUMNS.name.width);
  });

  it("test_RL59_name_width_stays_10_at_100_columns", () => {
    const keys = fitColumns(DEFAULT_COLUMNS, 100, INDENT);
    expect(columnWidths(keys, 100, INDENT, LONG.length).name).toBe(10);
    const f = renderList(view(100, [LONG]));
    expect(f.lines.find((l) => l.includes("/rc,"))).toContain("/rc, vers…  repo1");
  });

  it("test_RL59_name_width_never_above_28", () => {
    for (const width of [200, 260, 400]) {
      const keys = fitColumns(DEFAULT_COLUMNS, width, INDENT);
      expect(columnWidths(keys, width, INDENT, 60).name).toBe(NAME_MAX);
    }
    const name = "a-very-long-session-title-that-goes-on-and-on";
    const f = renderList(view(300, [name]));
    expect(f.lines.find((l) => l.includes("a-very"))).toContain(`${name.slice(0, 27)}…  repo1`);
  });

  it("test_RL59_name_width_status_never_below_60_because_of_name", () => {
    const sets: ColumnKey[][] = [[...DEFAULT_COLUMNS], ["name", "repo", "status", "ctx", "claude", "age", "rc"], ["name", "status", "age"], ["name", "dir", "step", "status", "model", "age"]];
    for (const cols of sets)
      for (let width = 40; width <= 320; width++) {
        const keys = fitColumns(cols, width, INDENT);
        const base = columnWidths(keys, width, INDENT, 0);
        const grown = columnWidths(keys, width, INDENT, 40);
        // NAME only takes what STATUS has above 60; every other column keeps its width.
        expect(grown.status).toBe(Math.min(base.status, Math.max(NAME_STATUS_KEEP, base.status - (NAME_MAX - 10))));
        expect(grown.name - base.name).toBe(base.status - grown.status);
        for (const k of keys) if (k !== "name" && k !== "status") expect(grown[k]).toBe(base[k]);
        if (base.status <= NAME_STATUS_KEEP) expect(grown.name).toBe(10);
      }
  });

  it("test_RL62_REQ_62_2_for_you_name_width_is_its_own", () => {
    for (const width of [100, 200]) {
      const f = renderList(view(width, [LONG, "docs"], { forYou, selected: "s002" }));
      const head = headerOf(f.lines);
      const fy = f.lines.find((l) => l.includes("G14")) ?? "";
      // NAME: the longest FOR YOU name (`#7 @bob`, 7) clamped to 8; the text after two spaces; the age at the line end.
      expect(fy.indexOf("plan v2")).toBe(INDENT + 8 + 2);
      expect(fy.trimEnd()).toMatch(/ 9m$/);
      expect(fy.trimEnd()).toHaveLength(width);
      // The sessions keep their own columns (NAME grows to the longest session name).
      const row = f.lines.find((l) => l.includes("docs")) ?? "";
      expect(row.indexOf("repo2")).toBe(head.indexOf("REPO"));
    }
    // A long FOR YOU name is cut at 16.
    const long: ForYouRow[] = [{ key: "x", icon: "failed", name: "G123.a-very-long-step-name", text: "failed", at: NOW - 60_000 }];
    const f = renderList(view(120, ["docs"], { forYou: long, selected: "s001" }));
    expect(f.lines.find((l) => l.includes("G123")) ?? "").toContain("G123.a-very-lon…  failed");
    // The band: the same row shape, drawn from the whole view.
    const b = composeLayout({ view: view(200, [LONG, "docs"], { forYou, selected: "s002" }), layout: "band", forYou });
    const lines = b.regions.flatMap((r) => r.lines);
    expect(headerOf(lines).indexOf("REPO")).toBe(INDENT + 24 + 2);
    expect((lines.find((l) => l.includes("G14")) ?? "").indexOf("plan v2")).toBe(INDENT + 8 + 2);
  });

  it("test_RL59_name_width_detail_list_at_200_columns", () => {
    // Detail at 200 columns: the list is 119 columns wide (80 for the panel), so STATUS has less than 60 and NAME stays 10.
    const d = composeLayout({ view: view(200, [LONG, "docs"], { forYou, selected: "s002" }), layout: "detail", forYou });
    const list = d.regions.find((r) => r.name === "list")?.lines ?? [];
    const head = headerOf(list);
    expect(head.indexOf("REPO")).toBe(INDENT + 10 + 2);
    expect((list.find((l) => l.includes("G14")) ?? "").indexOf("plan v2")).toBe(INDENT + 8 + 2);
  });
});
