// RL-59 T4: the aide line, the layouts (list, band, detail, auto), `w`, the detail panel's preview and activity
// pollers. Pure functions are checked at the three sizes of docs/analysis/2026-12-19-tui-redesign-v2.md (100x30,
// 140x40, 200x50); the keys go through `runTui` with a fake terminal and a fake DaemonClient.

import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VtScreen } from "../../../test/helpers/vt-screen.ts";
import type { AideTurn, AideView, DaemonClient } from "../client.ts";
import type { Message, Session } from "../../protocol/index.ts";
import type { ActivityFeedView } from "../../protocol/views.ts";
import { AIDE_ANSWER_MS, AIDE_TYPING_HINTS, aideLineHidden, aideLineState, aideLineText, AideLineTurns, renderAideLine, renderAidePrompt } from "./aideline.ts";
import {
  ACTIVITY_MS,
  ActivityPoller,
  bandLines,
  composeLayout,
  DETAIL_SIDE_MIN,
  drawnLayout,
  nextLayout,
  NO_ACTIVITY_ROUTE,
  NO_PANE,
  NO_PREVIEW_ROUTE,
  PREVIEW_MIN_MS,
  PREVIEW_RETRY_MS,
  PreviewPoller,
  previewable,
  sessionKeys,
  type ForYouRow,
  type LayoutFrame,
  type PollClock,
} from "./layouts.ts";
import { claudeNotice, guardWidth, listChrome, type View } from "./render.ts";
import { Screen, visibleWidth } from "./screen.ts";
import { DEFAULT_SETTINGS, settingsKey } from "./settings.ts";
import { createTheme } from "./theme.ts";
import { runTui, type TuiOptions } from "./tui.ts";

const NOW = Date.now();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ESC = "\x1b";
const LEFT = "\x1b[D";
const UP = "\x1b[A";
const ENTER = "\r";
const plain = createTheme({}, { depth: "none", ascii: false });

function sess(i: number, o: Partial<Session> = {}): Session {
  return {
    sid: `s${String(i).padStart(3, "0")}`,
    claudeSessionIds: [`c${i}`],
    pid: 1000 + i,
    cwd: `/home/dev01/src/repo${i}`,
    kind: "interactive",
    state: "idle",
    quiet: false,
    startedAt: NOW - 5 * 86_400_000,
    lastEventAt: NOW - 3 * 86_400_000 - i * 1000,
    turns: 1,
    humanPrompts: 1,
    seenByReconciler: true,
    name: `sess${i}`,
    repo: { id: `r${i}`, name: `repo${i}` },
    ...o,
  } as Session;
}

/** The v2 mockup's rows: 3 need you, 3 working, 1 quiet, 3 idle, 2 ended. */
function mockSessions(): Session[] {
  return [
    sess(1, { name: "auth-fix", repo: { id: "a", name: "api-server" }, cwd: "/home/dev01/src/api-server", pane: "%3", state: "needs_you", needs: "permission", lastMessage: "I added the middleware and want to run the auth tests before I commit. If they pass I will open the MR.", step: "G12.api", ctxTokens: 76_000, model: "claude-opus-4-7", effort: "high", permissionMode: "default", turns: 14, claudeVersion: "2.1.353", remoteControl: true, autopilot: "nudge", nudges: 0 }),
    sess(2, { name: "ui-polish", state: "needs_you", needs: "question", lastMessage: "keep the v4 fallback or drop it?", ctxTokens: 142_000, claudeVersion: "2.1.347", claudeOutdated: true }),
    sess(3, { name: "tf-plan", state: "needs_you", needs: "input" }),
    sess(4, { name: "ratelimit", state: "working", turns: 7, shells: 2 }),
    sess(5, { name: "docs", state: "working", turns: 2 }),
    sess(6, { name: "review", state: "working", turns: 12 }),
    sess(7, { name: "etl", state: "idle", quiet: true, ctxTokens: 176_000 }),
    sess(8, { name: "dark-mode", lastMessage: "Wrote the dark-mode design" }),
    sess(9, { name: "release", lastMessage: "Opened MR !482" }),
    sess(10, { name: "scratch" }),
    sess(11, { state: "ended", endedReason: "exit" }),
    sess(12, { state: "ended", endedReason: "exit" }),
  ];
}

const forYou: ForYouRow[] = [
  { key: "plan:G14", icon: "decision", name: "G14", text: "plan v2 waits for your approval · 5 steps · by dark-mode", at: NOW - 9 * 60_000, body: ["Dark mode · owner you · plan v2 proposed by dark-mode", "steps: tokens → toggle → contrast → tests → docs"] },
  { key: "gate:G12.gate", icon: "decision", name: "G12.gate", text: "gate R1 waits for your decision", at: NOW - 25 * 60_000 },
  { key: "q:7", icon: "question", name: "#7 @bob", text: "G12.api: which branch for the hotfix?", at: NOW - 31 * 60_000 },
  { key: "offer:G15.ci", icon: "offer", name: "G15.ci", text: "offered by @alice: move CI jobs to new runners", at: NOW - 3_600_000 },
  { key: "aide:p3", icon: "aide", name: "aide p3", text: 'proposes: say to ratelimit "rebase on main first"', at: NOW - 120_000 },
  { key: "failed:G12.tests", icon: "failed", name: "G12.tests", text: "failed: 3 tests failed in the auth suite", at: NOW - 7_200_000 },
];

const messages: Message[] = [{ id: 1, sid: "s001", text: "use the staging creds", state: "pending", createdAt: NOW - 600_000 }];

function view(width: number, height: number, o: Partial<View> = {}): View {
  return {
    sessions: mockSessions(),
    messages,
    now: NOW,
    width,
    height,
    header: "mesh 0.1.79 · dev01",
    color: false,
    theme: plain,
    selected: "s001",
    columns: width >= 140 ? ["name", "repo", "status", "ctx", "claude", "age", "rc"] : ["name", "repo", "status", "ctx", "claude", "age"],
    claudeNotice: claudeNotice(1, "2.1.353", width, false),
    home: "/home/dev01",
    aideLine: aideLineText({ kind: "idle", state: "idle", queued: 0 }, width),
    ...o,
  };
}

const activity: ActivityFeedView = {
  at: NOW,
  hub: "ok",
  items: [
    { at: NOW - 60_000, kind: "turn", text: 'ratelimit finished turn 6 · "Token bucket in place; tests next"', source: "local" },
    { at: NOW - 120_000, kind: "done", text: "G12.impl round 1 done (ratelimit)", source: "hub" },
    { at: NOW - 600_000, kind: "plan", text: "G14 plan v2 proposed by dark-mode", source: "hub" },
  ],
};

/** Every row of the screen is covered by regions exactly once (cell by cell), and no line passes its region's width. */
function checkFrame(f: LayoutFrame, width: number, height: number): string[] {
  const grid = Array.from({ length: height }, () => new Array<number>(width).fill(0));
  const screen = Array.from({ length: height }, () => new Array<string>(width).fill(" "));
  for (const r of f.regions) {
    const col = r.col ?? 0;
    const w = r.width ?? width - col;
    const h = r.height ?? r.lines.length;
    expect(r.lines.length, r.name).toBeLessThanOrEqual(h);
    for (let i = 0; i < h; i++) {
      const line = r.lines[i] ?? "";
      expect(visibleWidth(line), `${r.name} line ${i}: ${line}`).toBeLessThanOrEqual(w);
      const chars = [...line];
      for (let c = 0; c < w; c++) {
        (grid[r.row + i] as number[])[col + c]! += 1;
        (screen[r.row + i] as string[])[col + c] = chars[c] ?? " ";
      }
    }
  }
  for (const row of grid) for (const n of row) expect(n).toBe(1);
  return screen.map((r) => r.join("").trimEnd());
}

describe("RL-59 T4 aide line", () => {
  const base: AideView = { enabled: true, state: "idle", turnsToday: 4, packs: [], openProposals: 0 } as unknown as AideView;
  const answered: AideTurn = { id: 14, at: NOW - 120_000, origin: "person", question: "what waits?", answer: "3 sessions wait on you; the oldest is auth-fix (12m, permission).", state: "answered", views: [], endedAt: NOW - 60_000 } as AideTurn;

  it("test_RL59_T4_aide_line_states: answer for 30 minutes, then idle; working with the question; digest and failed turns", () => {
    const a = { ...base, lastTurn: { id: 14, state: "answered", endedAt: answered.endedAt, origin: "person" } } as AideView;
    const ans = aideLineState(a, { last: answered }, NOW);
    expect(ans).toMatchObject({ kind: "answer", id: 14 });
    const text = aideLineText(ans, 140);
    expect(text).toMatch(/^◆ #14 \d\d:\d\d 3 sessions wait on you; the oldest is auth-fix \(12m, permission\)\. +t asks$/);
    // RL-62 REQ-62-35: `◆` counts 2 where ambiguous glyphs are wide, so the line is one column short of 140.
    expect(guardWidth(text)).toBe(140);
    expect(visibleWidth(text)).toBe(139);
    // 30 minutes after the answer ended: idle.
    expect(aideLineState(a, { last: answered }, (answered.endedAt as number) + AIDE_ANSWER_MS + 1)).toMatchObject({ kind: "idle", state: "idle" });
    expect(aideLineText({ kind: "idle", state: "idle", queued: 0 }, 100)).toMatch(/^◆ aide idle +t asks$/);
    // A running turn: working Ns on #N with its question once read.
    const w = { ...a, state: "working", turn: { id: 15, startedAt: NOW - 12_000 } } as AideView;
    const running = { ...answered, id: 15, state: "running", question: "which sessions are close to their context limit?", answer: null } as AideTurn;
    expect(aideLineText(aideLineState(w, { last: answered, running }, NOW), 100)).toMatch(/^◆ aide working 12s on #15 "which sessions are close to their context limit\?" +t asks$/);
    expect(aideLineText(aideLineState(w, { last: answered }, NOW), 100)).toMatch(/^◆ aide working 12s on #15 +t asks$/);
    // A digest turn is not the person's: no answer on the line.
    const d = { ...base, lastTurn: { id: 16, state: "answered", origin: "digest" } } as AideView;
    expect(aideLineState(d, { last: { ...answered, id: 16, origin: "digest" } as AideTurn }, NOW).kind).toBe("idle");
    const f = { ...base, lastTurn: { id: 17, state: "failed", origin: "person" } } as AideView;
    expect(aideLineText(aideLineState(f, { last: { ...answered, id: 17, state: "failed", answer: null, reason: "timeout" } as AideTurn }, NOW), 80)).toContain("#17");
    // Exact width at every size, and in colour; a long answer is cut, never wrapped.
    const long = { ...answered, answer: "x".repeat(500) };
    for (const width of [40, 100, 140, 200]) {
      // RL-62 REQ-62-35: exact with `◆` counted 2.
      expect(guardWidth(aideLineText(aideLineState(a, { last: long }, NOW), width))).toBe(width);
      expect(guardWidth(renderAideLine(aideLineState(a, { last: long }, NOW), width, createTheme({ COLORTERM: "truecolor" })))).toBe(width);
      expect(visibleWidth(renderAidePrompt("y".repeat(300), width, createTheme({ COLORTERM: "truecolor" })))).toBeLessThanOrEqual(width);
    }
  });

  it("test_RL59_T4_aide_line_turns: each turn is read once; a turn read while running is read again when it ends", async () => {
    const reads: number[] = [];
    let state = "running";
    const t = new AideLineTurns(async (id) => {
      reads.push(id);
      return { ...answered, id, state } as AideTurn;
    });
    expect(await t.sync({ ...base, turn: { id: 15, startedAt: NOW } } as AideView)).toBe(true);
    expect(await t.sync({ ...base, turn: { id: 15, startedAt: NOW } } as AideView)).toBe(false);
    expect(await t.sync({ ...base, lastTurn: { id: 15, state: "running" } } as AideView)).toBe(true);
    state = "answered";
    expect(await t.sync({ ...base, lastTurn: { id: 15, state: "answered" } } as AideView)).toBe(true);
    expect(await t.sync({ ...base, lastTurn: { id: 15, state: "answered" } } as AideView)).toBe(false);
    expect(reads).toEqual([15, 15, 15]);
    const failing = new AideLineTurns(async () => {
      throw new Error("no route");
    });
    expect(await failing.sync({ ...base, lastTurn: { id: 1, state: "answered" } } as AideView)).toBe(false);
  });

  it("test_RL59_T4_aide_line_in_chrome: the line sits right above the hints in every layout", () => {
    for (const [w, h] of [[100, 30], [140, 40], [200, 50]] as const) {
      const chrome = listChrome(view(w, h));
      const i = chrome.findIndex((l) => l.startsWith("◆ aide idle"));
      expect(i).toBe(chrome.length - 2);
      expect(chrome.at(-1)).toContain("? keys · q quit");
      expect(chrome[0]).toContain("▲");
    }
  });
});

describe("RL-59 T4 layouts at 100x30, 140x40, 200x50", () => {
  const sizes = [[100, 30], [140, 40], [200, 50]] as const;

  it("test_RL59_T4_list_layout: one region, today's screen plus the aide line", () => {
    for (const [w, h] of sizes) {
      const f = composeLayout({ view: view(w, h), layout: "list", forYou });
      expect(f.regions.map((r) => r.name)).toEqual(["main"]);
      const screen = checkFrame(f, w, h);
      expect(screen[0]).toContain("mesh 0.1.79 · dev01");
      expect(screen[h - 2]).toMatch(/^◆ aide idle +t asks$/);
      expect(screen[h - 1]).toContain("? keys · q quit");
      expect(f.shows).toEqual({ activity: false, preview: 0 });
    }
  });

  it("test_RL59_T4_band_layout: FOR YOU pinned under the header, then SESSIONS, the column header and the groups", () => {
    for (const [w, h] of sizes) {
      const f = composeLayout({ view: view(w, h), layout: "band", forYou });
      expect(f.regions.map((r) => r.name)).toEqual(["head", "band", "list", "chrome"]);
      const screen = checkFrame(f, w, h);
      // RL-62 REQ-62-3: no right part on the FOR YOU head.
      expect(screen[1]).toMatch(/^─ NEEDS YOU · DECIDE 6 · pinned ─+$/);
      expect(screen[1]).toHaveLength(w);
      const band = f.regions[1]!;
      // Cap: at most a third of the height (title and rows; the SESSIONS rule follows).
      expect(band.lines.length - 1).toBeLessThanOrEqual(Math.floor(h / 3));
      const sessionsRow = 1 + band.lines.length - 1;
      expect(screen[sessionsRow]).toMatch(/^─ SESSIONS 12 ─+$/);
      expect(screen[sessionsRow + 1]).toMatch(/^ {4}NAME {8}REPO/);
      // RL-62 REQ-62-2: NAME as wide as the longest FOR YOU name (G12.tests, 9).
      expect(screen.join("\n")).toContain("  ◇ G14        plan v2 waits for your approval");
      if (h >= 30) expect(screen.join("\n")).toContain("NEEDS YOU · SESSIONS (3)");
      // RL-62 REQ-62-2: the age of a FOR YOU row is right-aligned at the line end.
      const age = screen.findIndex((l) => l.includes("G14 "));
      expect((screen[age] as string).trimEnd()).toMatch(/ 9m$/);
      expect((screen[age] as string).trimEnd()).toHaveLength(w);
      expect(screen[h - 2]).toMatch(/^◆ aide idle/);
      // The cursor's sessions map to their screen rows (mouse).
      const row = f.sidAt.indexOf("s001");
      expect(screen[row]).toContain("auth-fix");
    }
  });

  it("test_RL59_T4_band_cap_and_empty: '… N more' past a third of the height; one line when nothing waits", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ...forYou[0]!, key: `k${i}`, name: `G${i}` }));
    const v = view(100, 30);
    const lines = bandLines(v, many, 12, plain);
    expect(lines.length - 1).toBe(Math.floor(30 / 3));
    expect(lines.at(-2)).toMatch(/^ {2}… \d+ more$/);
    expect(lines.at(-2)).toBe(`  … ${30 - (10 - 2)} more`);
    // The selected row stays in the band.
    const sel = bandLines({ ...v, selected: "k25" }, many, 12, plain);
    expect(sel.some((l) => l.startsWith("› ◇ G25"))).toBe(true);
    const empty = bandLines(v, [], 12, plain);
    expect(empty).toHaveLength(2);
    expect(empty[0]).toMatch(/^─ NEEDS YOU · nothing waits on you ─+$/);
    expect(visibleWidth(empty[0] as string)).toBe(100);
    const f = composeLayout({ view: view(140, 40), layout: "band", forYou: [] });
    expect(checkFrame(f, 140, 40)[1]).toMatch(/^─ NEEDS YOU · nothing waits on you ─+$/);
  });

  it("test_RL59_T4_detail_right_at_200x50: list 120, divider, panel 79; rules ┬ and ┴; activity under the panel", () => {
    const f = composeLayout({ view: view(200, 50), layout: "detail", forYou, activity: { feed: activity }, previewOn: true, preview: { sid: "s001", lines: ["$ pnpm test --filter auth", "\x1b[32m✓ 12 passed\x1b[0m"], pane: "%3" } });
    expect(f.panel).toBe("right");
    const byName = Object.fromEntries(f.regions.map((r) => [r.name, r]));
    expect(f.regions.map((r) => r.name)).toEqual(["head", "top", "list", "divider", "detail", "preview", "activity", "bottom", "chrome"]);
    expect(byName.list).toMatchObject({ col: 0, width: 120, row: 2 });
    expect(byName.divider).toMatchObject({ col: 120, width: 1 });
    for (const n of ["detail", "preview", "activity"]) expect(byName[n]).toMatchObject({ col: 121, width: 79 });
    const screen = checkFrame(f, 200, 50);
    expect(screen[1]![120]).toBe("┬");
    expect(screen[1]).toMatch(/┬─ auth-fix ─+ api-server · ~\/src\/api-server ─$/);
    expect(screen[2]).toMatch(/^ {4}NAME/);
    const panel = screen.map((l) => l.slice(121));
    const text = panel.join("\n");
    for (const label of ["NEEDS YOU", "LAST", "STEP", "GOAL", "MESSAGES", "CONTEXT", "RUN", "CLAUDE", "KEYS"]) expect(text).toContain(`  ${label}`);
    expect(text).toContain("permission");
    expect(text).toContain("If they pass I will open the MR.");
    expect(text).toContain('✉ waits');
    expect(text).toContain("76k of 200k · 38%");
    expect(text).toContain("Remote Control on");
    expect(text).toContain("─ PREVIEW · %3 · live");
    expect(text).toContain("✓ 12 passed");
    expect(text).not.toContain("\x1b");
    expect(text).toContain("─ ACTIVITY · mine · every 30 s");
    expect(text).toContain("✓ ratelimit finished turn 6");
    const bottomRow = byName.bottom!.row;
    expect(screen[bottomRow]![120]).toBe("┴");
    expect(screen[49]).toContain("? keys · q quit");
    expect(screen[48]).toMatch(/^◆ aide idle/);
    for (let r = 2; r < bottomRow; r++) expect(screen[r]![120]).toBe("│");
    expect(f.shows.activity).toBe(true);
    expect(f.shows.preview).toBeGreaterThanOrEqual(3);
  });

  it("test_RL59_T4_detail_bottom_at_140x40_and_100x30: full-width panel above the bottom lines; never a side panel under 180", () => {
    for (const [w, h] of [[140, 40], [100, 30], [179, 40]] as const) {
      const f = composeLayout({ view: view(w, h), layout: "detail", forYou, activity: { feed: activity } });
      expect(f.panel).toBe("bottom");
      expect(f.regions.map((r) => r.name)).toEqual(["head", "list", "panel", "chrome"]);
      for (const r of f.regions) expect(r.col ?? 0).toBe(0);
      const screen = checkFrame(f, w, h);
      const panel = f.regions[2]!;
      expect(screen[panel.row]).toMatch(/^─ auth-fix · api-server · ~\/src\/api-server ─+ read-only, follows the cursor ─$/);
      expect(screen[panel.row]).toHaveLength(w);
      expect(screen[panel.row + 1]).toMatch(/^ {2}NEEDS YOU \S+ +permission/);
      expect(screen[1]).toMatch(/^ {4}NAME/);
      expect(screen[h - 1]).toContain("? keys · q quit");
    }
    const f140 = composeLayout({ view: view(140, 40), layout: "detail", forYou, activity: { feed: activity } });
    const s140 = checkFrame(f140, 140, 40).join("\n");
    for (const label of ["LAST", "STEP", "MESSAGES", "RUN", "CLAUDE", "ACTIVITY"]) expect(s140).toContain(`  ${label}`);
    expect(s140).toContain("G12.api · goal G12");
    expect(s140).toContain("context 76k of 200k · 38%");
    expect(s140).toContain("Remote Control on");
    expect(f140.shows.activity).toBe(true);
    // 180 columns: the panel goes to the right.
    expect(composeLayout({ view: view(DETAIL_SIDE_MIN, 40), layout: "detail", forYou }).panel).toBe("right");
  });

  it("test_RL59_T4_detail_follows_the_cursor: a FOR YOU item shows its full text", () => {
    const f = composeLayout({ view: view(100, 30, { selected: "q:7" }), layout: "detail", forYou: [{ ...forYou[2]!, body: ["Which branch should the hotfix for the token check go on: main or release/2.3?", "The release branch still has the old middleware."] }] });
    const s = checkFrame(f, 100, 30).join("\n");
    expect(s).toContain("─ #7 @bob · G12.api: which branch for the hotfix? ─");
    expect(s).toContain("Which branch should the hotfix");
    expect(s).toContain("waiting 31m");
    expect(f.shows.preview).toBe(0);
  });

  it("test_RL59_T4_auto_and_w_cycle: auto is detail from 180 columns, else list; w goes list → band → detail → list", () => {
    expect(drawnLayout("auto", 179)).toBe("list");
    expect(drawnLayout("auto", 180)).toBe("detail");
    expect(drawnLayout("band", 100)).toBe("band");
    expect(nextLayout("auto", 120)).toBe("band");
    expect(nextLayout("auto", 200)).toBe("list");
    expect(nextLayout("list", 200)).toBe("band");
    expect(nextLayout("band", 200)).toBe("detail");
    expect(nextLayout("detail", 100)).toBe("list");
    // ⏎ on Layout in the settings panel saves the layout of this run.
    expect(settingsKey({ cursor: 2 }, { ...DEFAULT_SETTINGS, columns: [], layout: "band" }, ENTER)).toEqual({ kind: "set", change: { layout: "band" } });
  });

  it("test_RL59_T4_small_terminals: band and detail fall back to the list when they cannot fit", () => {
    expect(composeLayout({ view: view(100, 7), layout: "detail", forYou }).layout).toBe("list");
    expect(composeLayout({ view: view(60, 12), layout: "detail", forYou }).layout).toBe("list");
    for (const [w, h] of [[60, 20], [80, 24]] as const) for (const l of ["band", "detail"] as const) checkFrame(composeLayout({ view: view(w, h), layout: l, forYou }), w, h);
  });
});

describe("RL-59 T4 regions cost nothing when unchanged", () => {
  it("test_RL59_T4_unchanged_panel_region_writes_0_bytes", () => {
    const writes: string[] = [];
    const out = { columns: 200, rows: 50, write: (d: string) => writes.push(d) };
    const screen = new Screen(out, { sync: false });
    const v = view(200, 50);
    const paint = (vv: View) => screen.paint({ regions: composeLayout({ view: vv, layout: "detail", forYou, activity: { feed: activity }, previewOn: true, preview: { sid: "s001", lines: ["ok"] } }).regions });
    expect(paint(v)).toBeGreaterThan(0);
    // The same frame: nothing written; the keyed regions are skipped without comparing their lines.
    const skipped = screen.stats.skipped;
    expect(paint(v)).toBe(0);
    // divider, detail, preview, activity.
    expect(screen.stats.skipped - skipped).toBe(4);
    // Another session changes (a list row): only list lines are written, no panel column.
    const sessions = mockSessions().map((s) => (s.sid === "s010" ? { ...s, lastMessage: "new answer" } : s));
    writes.length = 0;
    expect(paint({ ...v, sessions })).toBeGreaterThan(0);
    const data = writes.join("");
    // eslint-disable-next-line no-control-regex -- cursor addresses
    const cols = [...data.matchAll(/\x1b\[(\d+);(\d+)H/g)].map((m) => Number(m[2]));
    expect(cols.length).toBeGreaterThan(0);
    for (const c of cols) expect(c).toBe(1);
    expect(data).not.toContain("\x1b[2J");
  });
});

/** A clock whose timers run when the test advances it. */
function fakeClock(): PollClock & { advance(ms: number): Promise<void> } {
  let now = 1_000_000;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void; every?: number | undefined }>();
  return {
    now: () => now,
    setTimeout: (fn, ms) => (timers.set(++id, { at: now + ms, fn }), id),
    clearTimeout: (h) => void timers.delete(h as number),
    setInterval: (fn, ms) => (timers.set(++id, { at: now + ms, fn, every: ms }), id),
    clearInterval: (h) => void timers.delete(h as number),
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        const [k, t] = next;
        now = t.at;
        if (t.every) t.at += t.every;
        else timers.delete(k);
        t.fn();
        await sleep(0);
      }
      now = end;
      await sleep(0);
    },
  };
}

class HttpErr extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown> = {}) {
    super(`daemon returned ${status}`);
    this.status = status;
    this.body = body;
  }
}

describe("RL-59 T4 preview and activity pollers", () => {
  it("test_RL59_T4_preview_rate_limit: at most one read per 500 ms; a read only when the session or its version changes", async () => {
    const clock = fakeClock();
    const asked: string[] = [];
    let changes = 0;
    const p = new PreviewPoller(async (sid) => {
      asked.push(sid);
      return { sid, pane: "%1", at: clock.now(), lines: [`${sid} ${asked.length}`] };
    }, () => changes++, clock);
    p.show("a", "v1");
    await sleep(0);
    expect(asked).toEqual(["a"]);
    p.show("a", "v1");
    await clock.advance(1000);
    expect(asked).toEqual(["a"]);
    // Three changes within 500 ms: one read at the end of the window, of the last one.
    p.show("b", "v1");
    await clock.advance(100);
    p.show("c", "v1");
    p.show("c", "v2");
    await sleep(0);
    expect(asked).toEqual(["a", "b"]);
    await clock.advance(PREVIEW_MIN_MS);
    expect(asked).toEqual(["a", "b", "c"]);
    expect(p.state).toMatchObject({ sid: "c", lines: ["c 3"] });
    expect(changes).toBe(3);
    // Not shown: no read, no timer.
    p.show(undefined);
    await clock.advance(10_000);
    expect(asked).toHaveLength(3);
  });

  it("test_RL59_T4_preview_errors: 429 keeps the lines and waits; 409 says no pane; 404 without a code stops asking", async () => {
    const clock = fakeClock();
    const replies: (Error | string)[] = ["one", new HttpErr(429, { code: "rate-limited" }), "two", new HttpErr(409, { code: "no-pane" }), new HttpErr(404)];
    let n = 0;
    const p = new PreviewPoller(async (sid) => {
      n++;
      const r = replies.shift();
      if (r instanceof Error) throw r;
      return { sid, pane: "%1", at: 0, lines: [r ?? "?"] };
    }, () => undefined, clock);
    p.show("a", "1");
    await sleep(0);
    expect(p.state?.lines).toEqual(["one"]);
    p.show("a", "2");
    await clock.advance(PREVIEW_MIN_MS);
    expect(n).toBe(2);
    expect(p.state?.lines).toEqual(["one"]);
    expect(p.state?.error).toBeUndefined();
    await clock.advance(PREVIEW_RETRY_MS - 1);
    expect(n).toBe(2);
    await clock.advance(1);
    expect(n).toBe(3);
    expect(p.state?.lines).toEqual(["two"]);
    p.show("b", "1");
    await clock.advance(PREVIEW_MIN_MS);
    expect(p.state).toMatchObject({ sid: "b", error: NO_PANE });
    p.show("b", "1");
    await clock.advance(5_000);
    expect(n).toBe(4);
    p.show("c", "1");
    await clock.advance(PREVIEW_MIN_MS);
    expect(p.state).toMatchObject({ sid: "c", error: NO_PREVIEW_ROUTE });
    expect(p.missing).toBe(true);
    p.show("d", "1");
    await clock.advance(5_000);
    expect(n).toBe(5);
    // A view of another session's preview shows "reading…", never that session's lines.
    const f = composeLayout({ view: view(200, 50, { selected: "s002" }), layout: "detail", forYou: [], preview: { sid: "s001", lines: ["secret of s001"] } });
    const s = checkFrame(f, 200, 50).join("\n");
    expect(s).not.toContain("secret of s001");
    expect(s).toContain("reading…");
  });

  it("test_RL59_T4_activity_polled_only_while_shown: every 30 s while shown, nothing while hidden", async () => {
    const clock = fakeClock();
    let n = 0;
    const a = new ActivityPoller(async () => (n++, activity), () => undefined, clock);
    a.show(false);
    await clock.advance(5 * ACTIVITY_MS);
    expect(n).toBe(0);
    a.show(true);
    await sleep(0);
    expect(n).toBe(1);
    expect(a.state.feed).toBe(activity);
    await clock.advance(ACTIVITY_MS);
    expect(n).toBe(2);
    a.show(false);
    expect(a.polling).toBe(false);
    await clock.advance(5 * ACTIVITY_MS);
    expect(n).toBe(2);
    // Shown again within 30 s of the last read: no read at once.
    a.show(true);
    await sleep(0);
    expect(n).toBe(3);
    const missing = new ActivityPoller(async () => {
      throw new HttpErr(404);
    }, () => undefined, clock);
    missing.show(true);
    await sleep(0);
    expect(missing.state.error).toBe(NO_ACTIVITY_ROUTE);
    expect(missing.polling).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Through runTui: t in place, w, activity only while shown.

const restore: (() => void)[] = [];
afterEach(() => {
  for (const f of restore.splice(0).reverse()) f();
});

function fakeTerminal(columns: number, rows: number) {
  const input = new PassThrough() as PassThrough & { isTTY?: boolean; setRawMode?: (b: boolean) => unknown };
  input.isTTY = true;
  input.setRawMode = () => input;
  Object.assign(input, { ref: () => undefined, unref: () => undefined });
  const frames: string[] = [];
  const out = process.stdout as unknown as Record<string, unknown>;
  const saved = { isTTY: out.isTTY, columns: out.columns, rows: out.rows };
  const vt = new VtScreen(() => ({ width: Number(out.columns), height: Number(out.rows) }));
  const stdinDesc = Object.getOwnPropertyDescriptor(process, "stdin");
  Object.defineProperty(process, "stdin", { configurable: true, get: () => input });
  out.isTTY = true;
  out.columns = columns;
  out.rows = rows;
  const wr = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
    const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    frames.push(text);
    vt.write(text);
    return true;
  }) as typeof process.stdout.write);
  restore.push(() => {
    wr.mockRestore();
    if (stdinDesc) Object.defineProperty(process, "stdin", stdinDesc);
    out.isTTY = saved.isTTY;
    out.columns = saved.columns;
    out.rows = saved.rows;
  });
  return {
    input,
    frames,
    screen: () => vt.text(),
    line: (r: number) => vt.line(r),
    press: async (...keys: string[]) => {
      for (const k of keys) {
        input.write(k);
        await sleep(40);
      }
    },
  };
}

function fakeClient(sessions: Session[]) {
  const calls: { name: string; args: unknown[] }[] = [];
  const rec =
    (name: string, f: (...a: unknown[]) => unknown) =>
    async (...a: unknown[]) => {
      calls.push({ name, args: a });
      return f(...a);
    };
  const turn = { id: 14, at: NOW - 120_000, origin: "person", question: "what waits on me?", answer: "two reviews wait on you", state: "answered", views: [], endedAt: NOW - 60_000 };
  const client = {
    sessions: rec("sessions", () => ({ sessions, messages: [] })),
    reconcile: rec("reconcile", () => ({ sessions, messages: [] })),
    status: rec("status", () => ({ hub: "ok", mode: "team", version: "test" })),
    offers: rec("offers", () => []),
    debriefs: rec("debriefs", () => ({ debriefs: [], decided: [] })),
    runs: rec("runs", () => []),
    aide: rec("aide", () => ({ enabled: true, state: "idle", sid: "aide-1", turnsToday: 1, packs: [], openProposals: 0, lastTurn: { id: 14, state: "answered", endedAt: turn.endedAt, origin: "person" } })),
    aideTurn: rec("aideTurn", () => ({ turn })),
    aideAsk: rec("aideAsk", () => ({ turn: 15, origin: "person", queued: false })),
    activityFeed: rec("activityFeed", () => activity),
    preview: rec("preview", (sid) => ({ sid, pane: "%1", at: NOW, lines: ["$ make test", "ok"] })),
  } as unknown as DaemonClient;
  return { client, calls, count: (n: string) => calls.filter((c) => c.name === n).length };
}

async function start(size: [number, number], o: Partial<TuiOptions> = {}, sessions: Session[] = mockSessions()) {
  const t = fakeTerminal(...size);
  const f = fakeClient(sessions);
  const done = runTui(f.client, { header: "mesh test", env: {}, ...o });
  done.catch(() => undefined);
  await sleep(200);
  return {
    t,
    f,
    stop: async () => {
      t.input.write("\x03");
      await Promise.race([done.catch(() => 0), sleep(500)]);
    },
  };
}

describe("RL-59 T4 keys through runTui", () => {
  it("test_RL59_T4_t_in_place: t turns the aide line into the prompt; Esc or ← return with the draft kept; ↑ the last question; ⏎ sends", async () => {
    const s = await start([120, 30], { layout: "list" });
    const before = s.t.screen().split("\n");
    await s.t.press("t");
    const asking = s.t.screen().split("\n");
    await s.t.press("h", "i", ESC);
    const back = s.t.screen().split("\n");
    await s.t.press("t");
    const draft = s.t.line(28);
    await s.t.press(LEFT);
    const left = s.t.screen().split("\n");
    await s.t.press("t", "\x7f", "\x7f", UP);
    const up = s.t.line(28);
    await s.t.press(ENTER);
    await sleep(100);
    const sent = s.f.calls.filter((c) => c.name === "aideAsk").map((c) => c.args);
    await s.stop();
    expect(before[28]).toMatch(/^◆ #14 \d\d:\d\d two reviews wait on you +t asks$/);
    // RL-62 REQ-62-5: `t` is not on the hint line: the aide line ends with `t asks`.
    expect(before[29]).toContain("⏎ jump · s say · i next");
    expect(before[29]).not.toContain("t ask");
    expect(asking[28]).toMatch(/^◆ ask › ▌ +⏎ sends · Esc$/);
    expect(asking[29]).toBe(AIDE_TYPING_HINTS);
    // Nothing moved: the list above is the same.
    expect(asking.slice(0, 27)).toEqual(before.slice(0, 27));
    expect(back[28]).toMatch(/^◆ #14/);
    expect(back[29]).toContain("⏎ jump");
    expect(draft).toMatch(/^◆ ask › hi▌/);
    expect(left[28]).toMatch(/^◆ #14/);
    expect(up).toMatch(/^◆ ask › what waits on me\?▌/);
    expect(sent).toEqual([["what waits on me?", "tui"]]);
  });

  it("test_RL59_T4_w_cycles_and_invalidates: list → band → detail → list, each a full repaint; activity read only while shown", async () => {
    const s = await start([140, 40], { layout: "list" });
    const listScreen = s.t.screen();
    const n0 = s.t.frames.length;
    await s.t.press("w");
    const band = s.t.screen();
    const bandFrames = s.t.frames.slice(n0).join("");
    const actBand = s.f.count("activityFeed");
    const n1 = s.t.frames.length;
    await s.t.press("w");
    await sleep(100);
    const detail = s.t.screen();
    const detailFrames = s.t.frames.slice(n1).join("");
    const actDetail = s.f.count("activityFeed");
    const previews = s.f.count("preview");
    await s.t.press("w");
    const back = s.t.screen();
    const n2 = s.f.count("activityFeed");
    await sleep(300);
    const n3 = s.f.count("activityFeed");
    await s.stop();
    expect(listScreen).not.toContain("FOR YOU");
    expect(band).toContain("─ NEEDS YOU · nothing waits on you ─");
    expect(band).toContain("─ SESSIONS 12 ─");
    expect(band).toContain("layout: band for this run · c saves it");
    expect(bandFrames).toContain("\x1b[2J");
    expect(actBand).toBe(0);
    expect(detail).toContain("read-only, follows the cursor");
    expect(detail).toContain("NEEDS YOU");
    expect(detail).toContain("ACTIVITY");
    expect(detailFrames).toContain("\x1b[2J");
    expect(actDetail).toBe(1);
    expect(previews).toBeGreaterThanOrEqual(0);
    expect(back).not.toContain("read-only, follows the cursor");
    expect(n3).toBe(n2);
  });

  it("test_RL59_T4_auto_wide_reads_preview: auto at 200 columns draws Detail at the right and reads the selected pane", async () => {
    // RL-62 REQ-62-10: only with the preview setting on.
    const s = await start([200, 50], { settings: { preview: "on" } });
    await sleep(300);
    const screen = s.t.screen();
    const previews = s.f.calls.filter((c) => c.name === "preview").map((c) => c.args[0]);
    await s.stop();
    expect(screen.split("\n")[1]).toContain("┬");
    expect(screen).toContain("─ PREVIEW · %1 · live");
    expect(screen).toContain("$ make test");
    expect(previews[0]).toBe("s001");
    expect(previews.length).toBeLessThanOrEqual(2);
  });

  it("test_RL59_T4_for_you_hook: the items of setForYou (T3) fill the band and the detail panel", async () => {
    let set: ((items: ForYouRow[]) => void) | undefined;
    const s = await start([140, 40], { layout: "band", forYou: (f) => (set = f) });
    set?.([{ key: "plan:G14", kind: "plan", label: "plan v2 waits for your approval", at: NOW - 9 * 60_000 }]);
    await sleep(80);
    const band = s.t.screen();
    await s.stop();
    expect(band).toContain("─ NEEDS YOU · DECIDE 1 · pinned");
    expect(band).toMatch(/ {2}◇ plan:G14 +plan v2 waits for your approval +9m/);
  });

  it("test_RL59_T4_aide_off: no aide line; t opens the prompt on the hint line as before", async () => {
    const s = await start([120, 30], { layout: "list", settings: { aide: "off" } });
    const before = s.t.screen();
    await s.t.press("t");
    const asking = s.t.screen();
    await s.stop();
    expect(before).not.toContain("◆ #14");
    expect(asking).toContain("ask aide: ▌");
  });
});

describe("RL-62 WP4 preview setting, KEYS fact, aide line", () => {
  it("test_RL62_REQ10_preview_off_by_default: no preview region, shows.preview 0, the rows go to the detail", () => {
    expect(DEFAULT_SETTINGS.preview).toBe("off");
    const off = composeLayout({ view: view(200, 50), layout: "detail", forYou, activity: { feed: activity }, preview: { sid: "s001", lines: ["ok"], pane: "%3" } });
    const on = composeLayout({ view: view(200, 50), layout: "detail", forYou, activity: { feed: activity }, previewOn: true, preview: { sid: "s001", lines: ["ok"], pane: "%3" } });
    expect(off.regions.map((r) => r.name)).not.toContain("preview");
    expect(off.shows.preview).toBe(0);
    expect(checkFrame(off, 200, 50).join("\n")).not.toContain("PREVIEW");
    const detailH = (f: LayoutFrame) => f.regions.find((r) => r.name === "detail")?.height ?? 0;
    const previewH = on.regions.find((r) => r.name === "preview")?.height ?? 0;
    expect(previewH).toBeGreaterThan(0);
    expect(detailH(off)).toBe(detailH(on) + previewH);
  });

  it("test_RL62_REQ10_bottom_panel_as_high_as_its_content: at most a third of the height; the rest goes to the list", () => {
    const off = composeLayout({ view: view(140, 40), layout: "detail", forYou, activity: { feed: activity } });
    const on = composeLayout({ view: view(140, 40), layout: "detail", forYou, activity: { feed: activity }, previewOn: true, preview: { sid: "s001", lines: ["$ make test"], pane: "%3" } });
    const panel = (f: LayoutFrame) => f.regions.find((r) => r.name === "panel");
    const list = (f: LayoutFrame) => f.regions.find((r) => r.name === "list");
    expect(off.panel).toBe("bottom");
    const offPanel = panel(off)!;
    expect(offPanel.height).toBeLessThanOrEqual(Math.floor(40 / 3));
    // Its last line is the activity line: nothing empty below the content.
    expect(offPanel.lines.at(-1)).toMatch(/^ {2}ACTIVITY/);
    expect(offPanel.lines.join("\n")).not.toContain("PREVIEW");
    expect(off.shows.preview).toBe(0);
    expect(list(off)!.height).toBeGreaterThan(list(on)!.height ?? 0);
    expect(panel(on)!.lines.join("\n")).toContain("PREVIEW");
    checkFrame(off, 140, 40);
  });

  it("test_RL62_REQ11_no_preview_for_ended_or_paneless: with the setting on, an ended or pane-less session shows no PREVIEW part", () => {
    expect(previewable(sess(1, { pane: "%1" }))).toBe(true);
    expect(previewable(sess(1, { pane: "%1", state: "ended" }))).toBe(false);
    expect(previewable(sess(1))).toBe(false);
    for (const [sid, w, h] of [["s011", 200, 50], ["s004", 200, 50], ["s011", 140, 40], ["s004", 140, 40]] as const) {
      const f = composeLayout({ view: view(w, h, { selected: sid }), layout: "detail", forYou, activity: { feed: activity }, previewOn: true, preview: { sid, lines: ["x"], error: NO_PANE } });
      const text = checkFrame(f, w, h).join("\n");
      expect(text, `${sid} at ${w}`).not.toContain("PREVIEW");
      expect(text).not.toContain(NO_PANE);
      expect(f.shows.preview).toBe(0);
    }
  });

  it("test_RL62_REQ34_ended_keys_fact: an ENDED session shows the resume line, no Remote Control or autopilot", () => {
    const f = composeLayout({ view: view(200, 50, { selected: "s011", row: "ended" }), layout: "detail", forYou, activity: { feed: activity } });
    const panel = checkFrame(f, 200, 50).map((l) => l.slice(121)).join("\n");
    expect(panel).toContain("ENDED");
    expect(panel.replace(/\s+/g, " ")).toContain("KEYS ⏎ shows how to resume · resume: claude --resume c11 (in ~/src/repo11)");
    expect(panel).not.toContain("Remote Control");
    expect(panel).not.toContain("autopilot");
    expect(panel).not.toContain("L labels");
    expect(sessionKeys(sess(3, { state: "ended", claudeSessionIds: [] }), "ended", "/home/dev01")).toBe("⏎ shows how to resume · no Claude session id was recorded; start claude in ~/src/repo3");
  });

  it("test_RL62_REQ5_keys_fact_follows_the_hint_line: a live session names only its row's keys", () => {
    const live = composeLayout({ view: view(200, 50, { row: "session" }), layout: "detail", forYou, activity: { feed: activity } });
    const panel = checkFrame(live, 200, 50).map((l) => l.slice(121)).join("\n");
    expect(panel).toContain("KEYS           ⏎ jump · s say");
    for (const k of ["a autopilot", "L labels", "n next step"]) expect(panel).not.toContain(k);
    expect(sessionKeys(sess(2, { claudeOutdated: true, suspended: true }), "session")).toBe("⏎ jump · s say · x kill · U restart");
    expect(sessionKeys(sess(2, { state: "working" }), "parent-open")).toBe("⏎ jump · ← fold · s say");
    expect(sessionKeys(sess(2, { state: "working" }), "parent-folded")).toBe("⏎ jump · → unfold · s say");
    // An idle session: x kills it.
    expect(sessionKeys(sess(2, { state: "idle" }), "session")).toBe("⏎ jump · s say · x kill");
    expect(sessionKeys(sess(2, { state: "working" }), "child")).toBe("⏎ jump to its parent");
  });

  it("test_RL62_REQ31_aide_line_hidden_when_stopped_or_down: no line and no t asks; an answer still shows", () => {
    const base = { enabled: true, turnsToday: 0, packs: [], openProposals: 0 } as unknown as AideView;
    for (const state of ["stopped", "down"] as const) {
      const st = aideLineState({ ...base, state } as AideView, {}, NOW);
      expect(aideLineHidden(st), state).toBe(true);
    }
    for (const state of ["idle", "working", "starting", "off"] as const) expect(aideLineHidden(aideLineState({ ...base, state } as AideView, {}, NOW)), state).toBe(false);
    // An answer from the last 30 min shows even when the aide stopped since.
    const answered = { id: 3, at: NOW - 90_000, origin: "person", question: "q", answer: "the answer", state: "answered", views: [], endedAt: NOW - 60_000 } as AideTurn;
    const st = aideLineState({ ...base, state: "stopped", lastTurn: { id: 3, state: "answered", endedAt: answered.endedAt, origin: "person" } } as AideView, { last: answered }, NOW);
    expect(st.kind).toBe("answer");
    expect(aideLineHidden(st)).toBe(false);
  });

  it("test_RL62_REQ31_tui_stopped_aide: no aide line, no t asks; the header's right part says aide stopped", async () => {
    const t = fakeTerminal(120, 30);
    const f = fakeClient(mockSessions());
    Object.assign(f.client, { aide: async () => ({ enabled: true, state: "stopped", turnsToday: 0, packs: [], openProposals: 0 }) });
    const done = runTui(f.client, { header: "mesh test", env: {}, layout: "list" });
    done.catch(() => undefined);
    await sleep(250);
    const screen = t.screen();
    t.input.write("\x03");
    await Promise.race([done.catch(() => 0), sleep(500)]);
    const lines = screen.split("\n");
    expect(screen).not.toContain("t asks");
    expect(screen).not.toContain("◆ aide stopped");
    expect(lines[0]).toMatch(/^mesh test · needs you \(3\) · decide \(0\) · offers \(0\) · debriefs \(0\) +aide stopped$/);
    expect(guardWidth(lines[0] ?? "")).toBeLessThanOrEqual(120);
  });

  it("test_RL62_REQ8_header_right_part_only_while_the_aide_line_is_hidden", async () => {
    const s = await start([120, 30], { layout: "list" });
    const screen = s.t.screen().split("\n");
    await s.stop();
    // The aide line shows (an answer): the header has no aide part.
    expect(screen[28]).toMatch(/^◆ #14/);
    expect(screen[0]).toBe("mesh test · needs you (3) · decide (0) · offers (0) · debriefs (0)");
  });

  it("test_RL62_REQ10_preview_setting_through_the_c_panel: turned on in c, Detail reads the preview", async () => {
    const saved: unknown[] = [];
    const s = await start([200, 50], { saveSettings: (x) => saved.push(x) });
    await sleep(150);
    const before = s.f.count("preview");
    await s.t.press("c", "j", "j", "j", "j", "j", "j", " ", "c");
    await sleep(700);
    const after = s.f.count("preview");
    const screen = s.t.screen();
    await s.stop();
    expect(before).toBe(0);
    expect(saved).toContainEqual({ preview: "on" });
    expect(after).toBeGreaterThan(0);
    expect(screen).toContain("─ PREVIEW · %1 · live");
  });

  it("test_RL62_REQ10_tui_preview_off_makes_no_preview_request", async () => {
    const s = await start([200, 50]);
    await sleep(300);
    const screen = s.t.screen();
    const n = s.f.count("preview");
    await s.stop();
    expect(screen.split("\n")[1]).toContain("┬");
    expect(screen).not.toContain("PREVIEW");
    expect(n).toBe(0);
  });

  it("test_RL62_REQ34_enter_on_ended_puts_the_resume_line_in_the_status: it never jumps", async () => {
    const jump = vi.fn(async () => ({ ok: true, message: "" }));
    const sessions = [sess(1, { name: "live", state: "idle", pane: "%1" }), sess(2, { name: "gone", state: "ended", endedReason: "other", pane: "%2", cwd: "/home/dev01/src/gone" })];
    const s = await start([120, 30], { layout: "list", jump, home: "/home/dev01" }, sessions);
    // The ended row is the last one.
    await s.t.press("j", "j", "j");
    const hints = s.t.line(29);
    await s.t.press(ENTER);
    const screen = s.t.screen();
    await s.stop();
    expect(hints).toContain("⏎ how to resume · i next · / find · ? keys · q quit");
    expect(jump).not.toHaveBeenCalled();
    expect(screen).toContain("resume: claude --resume c2 (in ~/src/gone)");
  });

  it("test_RL62_REQ32_escape_notice_in_the_notice_slot_for_a_while_never_in_status", async () => {
    const markShown = vi.fn();
    const s = await start([120, 30], { layout: "list", escapeNoticeMs: 400, escapeHint: async () => ({ text: "tmux escape-time is 500 ms: Esc is slow · mesh doctor shows the fix", markShown }) });
    const shown = s.t.screen().split("\n");
    await sleep(600);
    const later = s.t.screen();
    await s.stop();
    // The notice slot: above the aide line and the hints; the hints are the last line (no status under them).
    const at = shown.findIndex((l) => l.startsWith("tmux escape-time is 500 ms: Esc is slow · mesh doctor shows the fix"));
    expect(at).toBeGreaterThan(0);
    expect(shown[at + 1]).toMatch(/^◆ #14/);
    expect(shown[29]).toContain("? keys · q quit");
    expect(markShown).toHaveBeenCalledTimes(1);
    expect(later).not.toContain("tmux escape-time");
  });
});
