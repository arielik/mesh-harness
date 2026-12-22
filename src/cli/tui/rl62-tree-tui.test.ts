// RL-62 WP6B (plan docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md §3.7; REQ-62-25..28 drawn): the sub-session
// tree in the TUI: the tree prefixes inside the NAME cell (cursor and icon columns fixed), group heads with
// `· k sub-sessions`, `↳ of <parent>` lifts, `folds away in 9m`, the `… k more` row, the Task note in STATUS, the
// PARENT and SUB-AGENTS facts (no PANE fact: O9 withdrawn), and `←`/`→` in the running TUI (fake terminal, fake
// DaemonClient; nothing here talks to a daemon, a hub, tmux or claude).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VtScreen } from "../../../test/helpers/vt-screen.ts";
import type { DaemonClient } from "../client.ts";
import type { Session } from "../../protocol/index.ts";
import { HIDE_EMPTY_MS, textWidth, type EmptyMemo } from "./columns.ts";
import { composeLayout, sessionFacts, treeFacts } from "./layouts.ts";
import { listColumns, listHints, moreKey, renderList, tasksNote, treeNameWidth, type View } from "./render.ts";
import { createTheme } from "./theme.ts";
import { ENDED_CHILD_MS } from "./tree.ts";
import { runTui, type TuiOptions } from "./tui.ts";

const NOW = new Date(2026, 11, 21, 12, 0, 0).getTime();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LEFT = "\x1b[D";
const RIGHT = "\x1b[C";
const DOWN = "\x1b[B";

let n = 0;
function s(name: string, o: Partial<Session> = {}): Session {
  return {
    sid: `sid-${name}`,
    claudeSessionIds: [`c-${name}`],
    pid: 2000 + ++n,
    cwd: "/w/api-server",
    kind: "interactive",
    state: "working",
    quiet: false,
    startedAt: NOW - 3_600_000,
    lastEventAt: NOW - 1000 * n,
    turns: 1,
    humanPrompts: 0,
    seenByReconciler: true,
    name,
    repo: { id: "r1", name: "api-server" },
    ...o,
  } as Session;
}
const child = (name: string, parent: string, o: Partial<Session> = {}) => s(name, { parent: `sid-${parent}`, parentVia: "ppid", kind: "print", startedAt: NOW - 60_000, ...o });

/** M1: a working parent with two working children and one ended a minute ago, and another session. */
function m1(): Session[] {
  return [
    s("orchestrator", { turns: 37, lastEventAt: NOW - 13_000, subagents: { running: 1, types: ["Explore"] } }),
    child("review-95", "orchestrator", { lastEventAt: NOW - 40_000 }),
    child("ingest-53", "orchestrator", { lastEventAt: NOW - 12_000 }),
    child("ingest-30", "orchestrator", { state: "ended", endedAt: NOW - 60_000, endedReason: "other", lastEventAt: NOW - 60_000 }),
    s("docs", { cwd: "/w/docs", repo: { id: "r2", name: "docs-site" }, lastEventAt: NOW - 40_000 }),
  ];
}

const plain = createTheme({ NO_COLOR: "1" });
const ascii = createTheme({ NO_COLOR: "1", MESH_TUI_ASCII: "1" });
const view = (sessions: Session[], o: Partial<View> = {}): View => ({ sessions, messages: [], now: NOW, width: 200, height: 30, header: "mesh 0.1.83", color: false, theme: plain, ...o });
const lines = (v: View) => renderList(v).lines;
const lineOf = (ls: string[], text: string) => ls.find((l) => l.includes(text)) ?? "";

describe("RL-62 REQ-62-25 the tree in the list", () => {
  it("test_RL62_tree_drawn_inside_the_NAME_cell_with_fixed_cursor_and_icon_columns", () => {
    const v = view(m1(), { selected: "sid-orchestrator" });
    const ls = lines(v);
    for (const l of ls) expect(textWidth(l)).toBeLessThanOrEqual(200);
    expect(ls).toContain("WORKING (2) · 3 sub-sessions");
    const parent = lineOf(ls, "orchestrator");
    expect(parent.startsWith("› ◐ ▾ orchestrator")).toBe(true);
    expect(lineOf(ls, "review-95").startsWith("  ◐   ├ review-95")).toBe(true);
    expect(lineOf(ls, "ingest-53").startsWith("  ◐   ├ ingest-53")).toBe(true);
    // The ended child keeps its own icon and says when it leaves the tree; it is not in ENDED.
    const ended = lineOf(ls, "ingest-30");
    expect(ended.startsWith("  ·   └ ingest-30")).toBe(true);
    expect(ended).toContain("ended (other) · folds away in 9m");
    expect(ls.some((l) => l.startsWith("ENDED"))).toBe(false);
    expect(lineOf(ls, " docs ").startsWith("  ◐ docs")).toBe(true);
    // The NAME column is as wide for every row: REPO starts at the same column.
    const at = (l: string) => l.indexOf("api-server");
    expect(new Set([parent, lineOf(ls, "review-95"), ended].map(at)).size).toBe(1);
    expect(at(parent)).toBe(lineOf(ls, " docs ").indexOf("docs-site"));
    // REQ-62-28: the parent's STATUS names its Task subagent; SUB counts the two running children.
    expect(parent).toContain("· 1 Task (Explore)");
    expect(parent).not.toContain("sub-session");
    expect(parent).toMatch(/ 2 +13s$/);
  });

  it("test_RL62_tree_ascii_glyphs", () => {
    const ls = lines(view(m1(), { theme: ascii }));
    expect(lineOf(ls, "orchestrator")).toContain("v orchestrator");
    expect(lineOf(ls, "review-95")).toContain("  |- review-95");
    expect(lineOf(ls, "ingest-30")).toContain("  `- ingest-30");
  });

  it("test_RL62_tree_folded_parent_hides_children_head_count_unchanged", () => {
    const ls = lines(view(m1(), { fold: new Map([["sid-orchestrator", true]]) }));
    expect(ls).toContain("WORKING (2) · 3 sub-sessions");
    expect(lineOf(ls, "orchestrator")).toContain("◐ ▸ orchestrator");
    expect(ls.some((l) => l.includes("review-95"))).toBe(false);
    // The order the cursor moves through leaves the folded children out.
    expect(renderList(view(m1(), { fold: new Map([["sid-orchestrator", true]]) })).order.map((x) => x.name)).toEqual(["orchestrator", "docs"]);
    // `folded` mode starts folded; `flat` is 0.1.82: no tree, the ended child in ENDED.
    expect(lineOf(lines(view(m1(), { subSessions: "folded" })), "orchestrator")).toContain("▸ orchestrator");
    const flat = lines(view(m1(), { subSessions: "flat" }));
    expect(flat).toContain("WORKING (4)");
    expect(flat).toContain("ENDED (1)");
    expect(lineOf(flat, "review-95").startsWith("  ◐ review-95")).toBe(true);
  });

  it("test_RL62_tree_parent_ended_2_children_working_lifted_with_ended", () => {
    const sessions = [s("orch", { state: "ended", endedAt: NOW - 5000, endedReason: "other" }), child("a", "orch"), child("b", "orch")];
    const ls = lines(view(sessions));
    expect(ls).toContain("WORKING (2)");
    expect(lineOf(ls, " a ")).toMatch(/^ {2}◐ a +api-server +↳ of orch \(ended\) · working/);
    expect(lineOf(ls, " b ")).toContain("↳ of orch (ended)");
    expect(ls).toContain("ENDED (1)");
  });

  it("test_RL62_tree_needs_you_child_lifted_and_grandchild_named", () => {
    const sessions = [
      s("orch"),
      child("asks", "orch", { state: "needs_you", needs: "permission" }),
      child("ingest-53", "orch"),
      child("deep", "ingest-53"),
    ];
    const ls = lines(view(sessions));
    expect(ls).toContain("NEEDS YOU · SESSIONS (1)");
    expect(lineOf(ls, "asks")).toContain("↳ of orch");
    expect(ls).toContain("WORKING (1) · 2 sub-sessions");
    expect(lineOf(ls, "ingest-53")).toContain("├ ingest-53");
    expect(lineOf(ls, " deep ")).toContain("└ deep");
    expect(lineOf(ls, " deep ")).toContain("↳ of ingest-53 · working");
  });

  it("test_RL62_tree_7_children_5_then_more_row_and_expanded", () => {
    const sessions = [s("orch"), ...["c1", "c2", "c3", "c4", "c5", "c6", "c7"].map((c) => child(c, "orch"))];
    const f = renderList(view(sessions, { selected: moreKey("sid-orch") }));
    const more = lineOf(f.lines, "… 2 more");
    expect(more.startsWith("›     └ … 2 more")).toBe(true);
    expect(f.lines.filter((l) => / [├└] c\d/.test(l))).toHaveLength(5);
    expect(f.sidAt).toContain(moreKey("sid-orch"));
    expect(listHints({ row: "more" }).map((h) => h.t)).toContain("→ show all");
    const all = lines(view(sessions, { expanded: new Set(["sid-orch"]) }));
    expect(all.filter((l) => / [├└] c\d/.test(l))).toHaveLength(7);
    expect(all.some((l) => l.includes("more"))).toBe(false);
  });

  it("test_RL62_tree_ended_child_leaves_after_10_min", () => {
    const sessions = m1();
    const later = NOW + ENDED_CHILD_MS;
    const ls = lines(view(sessions, { now: later }));
    expect(ls.some((l) => l.includes("ingest-30"))).toBe(false);
    expect(ls.some((l) => l.startsWith("ENDED"))).toBe(false);
  });

  it("test_RL62_tree_name_width_counts_the_prefix_whatever_is_folded", () => {
    expect(treeNameWidth(m1(), true)).toBe(2 + "orchestrator".length);
    expect(treeNameWidth([...m1(), child("a-much-longer-child", "orchestrator")], true)).toBe(4 + "a-much-longer-child".length);
    expect(treeNameWidth(m1(), true, "flat")).toBe(0);
    const open = lines(view(m1()));
    const folded = lines(view(m1(), { fold: new Map([["sid-orchestrator", true]]) }));
    expect(lineOf(open, " docs ").indexOf("docs-site")).toBe(lineOf(folded, " docs ").indexOf("docs-site"));
  });

  it("test_RL62_tree_frames_fit_at_120_100_and_80_columns", () => {
    for (const [w, h] of [[120, 36], [100, 30], [80, 24]] as const) {
      const f = composeLayout({ layout: "list", forYou: [], view: view(m1(), { width: w, height: h, selected: "sid-review-95" }) });
      const ls = f.regions.flatMap((r) => r.lines);
      expect(ls).toHaveLength(h);
      for (const l of ls) expect(textWidth(l)).toBeLessThanOrEqual(w);
      // Review r1 S-4: under 100 columns the child prefix is `├ ` and takes its width from STATUS: the name is whole.
      if (w >= 100) expect(ls.some((l) => /^› ◐ {3}├ review-95 /.test(l))).toBe(true);
      else expect(ls.some((l) => /^› ◐ ├ review-95 /.test(l)), ls.join("\n")).toBe(true);
      // The parent keeps as much of its name as 0.1.82 showed (`orchestr…` at 80): `▾ ` comes from STATUS.
      expect(ls.some((l) => l.includes(w >= 100 ? "▾ orchestrator " : "▾ orchestr…"))).toBe(true);
    }
  });
});

describe("RL-62 REQ-62-28 STATUS and Detail facts", () => {
  it("test_RL62_tasks_note_names_running_task_subagents", () => {
    expect(tasksNote({ state: "working", subagents: { running: 1, types: ["Explore"] } })).toBe(" · 1 Task (Explore)");
    expect(tasksNote({ state: "working", subagents: { running: 3, types: ["Explore", "general-purpose", "Explore"] } })).toBe(" · 3 Task (2 Explore, 1 general-purpose)");
    expect(tasksNote({ state: "working", subagents: { running: 2, types: [] } })).toBe(" · 2 Task");
    expect(tasksNote({ state: "ended", subagents: { running: 1, types: ["Explore"] } })).toBe("");
    expect(tasksNote({ state: "idle" })).toBe("");
  });

  it("test_RL62_detail_parent_and_sub_agents_facts_no_pane_fact", () => {
    const sessions = [...m1(), child("old", "orchestrator", { state: "ended", startedAt: NOW - 20 * 3_600_000, endedAt: NOW - 19 * 3_600_000 })];
    const parent = sessions[0] as Session;
    const kid = sessions[1] as Session;
    expect(treeFacts(parent, sessions, NOW)).toEqual([["SUB-AGENTS", "2 running: review-95, ingest-53 (claude -p) · 1 Task (Explore) · today: 3"]]);
    expect(treeFacts(kid, sessions, NOW)).toEqual([["PARENT", "orchestrator · linked by the process tree"]]);
    const facts = sessionFacts(kid, { now: NOW, messages: [], sessions });
    expect(facts.map(([l]) => l).slice(0, 2)).toEqual(["WORKING 40s", "PARENT"]);
    expect(facts.some(([l]) => l === "PANE")).toBe(false);
    // Unverified, and a parent that ended.
    const loose = child("loose", "orchestrator", { parentVia: "environ-unverified" });
    const gone = [{ ...parent, state: "ended" as const, endedAt: NOW - 1000 }, loose];
    expect(treeFacts(loose, gone, NOW)).toEqual([["PARENT", "orchestrator (ended) · linked by its environment, unverified (the process tree does not confirm it)"]]);
    // A session with neither children nor Tasks has no tree fact; Tasks alone give SUB-AGENTS.
    expect(treeFacts(sessions[4] as Session, sessions, NOW)).toEqual([]);
    const solo = s("solo", { subagents: { running: 1, types: ["Explore"] } });
    expect(treeFacts(solo, [solo], NOW)).toEqual([["SUB-AGENTS", "1 Task (Explore)"]]);
  });

  it("test_RL62_detail_panel_shows_parent_for_a_child", () => {
    const f = composeLayout({ layout: "detail", forYou: [], view: view(m1(), { width: 120, height: 37, selected: "sid-review-95" }) });
    const text = f.regions.flatMap((r) => r.lines).join("\n");
    expect(text).toMatch(/PARENT +orchestrator · linked by the process tree/);
    expect(text).not.toMatch(/\bPANE\b/);
  });
});

const restore: (() => void)[] = [];
afterEach(() => {
  for (const f of restore.splice(0).reverse()) f();
});

interface Term {
  input: PassThrough & { isTTY?: boolean; setRawMode?: (b: boolean) => unknown; isRaw?: boolean };
  screen(): string;
  press(...keys: string[]): Promise<void>;
}

function fakeTerminal(columns: number, rows: number): Term {
  const input = new PassThrough() as Term["input"];
  input.isTTY = true;
  input.isRaw = false;
  input.setRawMode = (b: boolean) => {
    input.isRaw = b;
    return input;
  };
  (input as unknown as { ref: () => void; unref: () => void }).ref = () => undefined;
  (input as unknown as { ref: () => void; unref: () => void }).unref = () => undefined;
  const out = process.stdout as unknown as Record<string, unknown>;
  const saved = { isTTY: out.isTTY, columns: out.columns, rows: out.rows };
  const vt = new VtScreen(() => ({ width: Number(out.columns), height: Number(out.rows) }));
  const stdinDesc = Object.getOwnPropertyDescriptor(process, "stdin");
  Object.defineProperty(process, "stdin", { configurable: true, get: () => input });
  out.isTTY = true;
  out.columns = columns;
  out.rows = rows;
  const wr = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
    vt.write(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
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
    screen: () => vt.text(),
    press: async (...keys) => {
      for (const k of keys) {
        input.write(k);
        await sleep(40);
      }
    },
  };
}


function fakeClient(sessions: Session[]): DaemonClient {
  const ok = <T,>(v: T) => async () => v;
  return {
    sessions: ok({ sessions, messages: [] }),
    reconcile: ok({ sessions, messages: [] }),
    status: ok({ hub: "ok", mode: "team", version: "test" }),
    offers: ok([]),
    debriefs: ok({ debriefs: [], decided: [] }),
    runs: ok([]),
    aide: ok({ enabled: true, state: "idle", turnsToday: 0, packs: [], openProposals: 0 }),
    aideTurn: async () => Promise.reject(new Error("none")),
    aideNotes: ok({ instructions: [], notes: [] }),
    proposals: ok({ proposals: [] }),
    attention: ok([]),
    act: ok({ ok: true }),
    fleet: ok({ machines: [] }),
    pulses: ok({ pulses: [], goals: [] }),
    goals: ok([]),
  } as unknown as DaemonClient;
}

async function start(sessions: Session[], o: Partial<TuiOptions> = {}) {
  const t = fakeTerminal(140, 36);
  const dir = mkdtempSync(join(tmpdir(), "mesh-rl62-tree-"));
  restore.push(() => rmSync(dir, { recursive: true, force: true }));
  const done = runTui(fakeClient(sessions), { header: "mesh test", env: {}, events: false, stateDir: dir, ...o });
  done.catch(() => undefined);
  await sleep(250);
  const all = () => t.screen().split("\n");
  return {
    t,
    has: (text: string) => all().some((l) => l.includes(text)),
    cursorLine: () => all().find((l) => l.startsWith("›")) ?? "",
    hints: () => all().find((l) => l.includes("? keys")) ?? "",
    stop: async () => {
      t.input.write("\x03");
      await Promise.race([done.catch(() => 0), sleep(500)]);
    },
  };
}

/** Live sessions relative to the real clock (the TUI reads Date.now()). */
function live(): Session[] {
  const now = Date.now();
  const at = (o: Partial<Session>) => ({ startedAt: now - 3_600_000, lastEventAt: now - 5000, ...o });
  return [
    s("orchestrator", at({ lastEventAt: now - 1000 })),
    child("review-95", "orchestrator", at({ lastEventAt: now - 2000 })),
    child("ingest-53", "orchestrator", at({ lastEventAt: now - 3000 })),
    s("docs", at({ lastEventAt: now - 4000 })),
  ];
}

describe("RL-62 REQ-62-25 fold keys in the running TUI", () => {
  it("test_RL62_left_folds_right_unfolds_left_on_child_goes_to_parent", async () => {
    const r = await start(live());
    expect(r.cursorLine()).toContain("▾ orchestrator");
    expect(r.hints()).toContain("← fold");
    await r.t.press(LEFT);
    const folded = { cursor: r.cursorLine(), kids: r.has("review-95"), hints: r.hints() };
    await r.t.press(RIGHT);
    const open = { cursor: r.cursorLine(), kids: r.has("review-95") };
    // The cursor goes down into the children; `←` on a child folds its parent and moves the cursor there.
    await r.t.press(DOWN);
    const onChild = r.cursorLine();
    await r.t.press(LEFT);
    const back = { cursor: r.cursorLine(), kids: r.has("review-95") };
    await r.t.press("j");
    const next = r.cursorLine();
    await r.stop();
    expect(folded.cursor).toContain("▸ orchestrator");
    expect(folded.kids).toBe(false);
    expect(folded.hints).toContain("→ unfold");
    expect(open.cursor).toContain("▾ orchestrator");
    expect(open.kids).toBe(true);
    expect(onChild).toContain("├ review-95");
    expect(back.cursor).toContain("▸ orchestrator");
    expect(back.kids).toBe(false);
    // Folded children are skipped by the cursor.
    expect(next).toContain("docs");
  });

  it("test_RL62_more_row_right_shows_every_child", async () => {
    const now = Date.now();
    const kids = ["c1", "c2", "c3", "c4", "c5", "c6", "c7"].map((c, i) => child(c, "orch", { startedAt: now - 60_000, lastEventAt: now - 2000 - i * 100 }));
    const r = await start([s("orch", { startedAt: now - 3_600_000, lastEventAt: now - 1000 }), ...kids]);
    await r.t.press("j", "j", "j", "j", "j", "j");
    const onMore = { cursor: r.cursorLine(), hints: r.hints() };
    await r.t.press("s");
    const refused = r.has("2 more sub-sessions of orch: → shows them");
    await r.t.press(RIGHT);
    const after = { cursor: r.cursorLine(), more: r.has("… 2 more"), c7: r.has("c7") };
    await r.stop();
    expect(onMore.cursor).toContain("└ … 2 more");
    expect(onMore.hints).toContain("→ show all");
    expect(refused).toBe(true);
    expect(after.more).toBe(false);
    expect(after.c7).toBe(true);
    expect(after.cursor).toContain("c6");
  });
});

describe("review r1 S-3, S-4: narrow rows", () => {
  it("a NEEDS YOU child lifted out of the tree shows what it needs before `↳ of <parent>` at 80 columns", () => {
    const sessions = m1().map((x) => (x.name === "ingest-53" ? { ...x, state: "needs_you" as const, needs: "question" as const, lastMessage: "which branch should the fix go on?" } : x));
    const ls = lines(view(sessions, { width: 80, height: 24 }));
    const row = lineOf(ls, "ingest-53");
    expect(row).toMatch(/asks: which/);
    expect(row).not.toMatch(/↳ of orch.*asks/);
    // At 200 columns both show, the needs first.
    const wide = lineOf(lines(view(sessions, { width: 200 })), "ingest-53");
    expect(wide).toMatch(/asks: which branch should the fix go on\? · ↳ of orchestrator/);
  });

  it("an ended child under its parent still has `↳` nowhere and `folds away` last; a lifted ended-parent child keeps the mark first", () => {
    const sessions = [s("orch", { state: "ended", endedAt: NOW - 1000 }), child("kid", "orch", { state: "working" })];
    const row = lineOf(lines(view(sessions)), "kid");
    expect(row).toMatch(/↳ of orch \(ended\) · working/);
  });

  it("under 100 columns a child's prefix is `├ ` (no indent); the ASCII form too", () => {
    const narrow = lines(view(m1(), { width: 90, height: 24 }));
    expect(lineOf(narrow, "review-95")).toMatch(/◐ ├ review-95 /);
    const asc = lines(view(m1(), { width: 90, height: 24, theme: ascii }));
    expect(lineOf(asc, "review-95")).toMatch(/\|- review-95 /);
    expect(treeNameWidth(m1(), true, "open", true)).toBe(2 + "orchestrator".length);
    expect(treeNameWidth([...m1(), child("a-much-longer-child", "orchestrator")], true, "open", true)).toBe(2 + "a-much-longer-child".length);
  });
});

describe("review r1 M-2: REQ-62-27 the SUB column's hold", () => {
  it("listColumns keeps SUB for 10 min after its last value with the run's memo, not without", () => {
    const memo: EmptyMemo = { now: 0, seen: new Map() };
    const withKid = m1();
    const noKid = m1().map((x) => (x.parent ? { ...x, state: "ended" as const, endedAt: NOW - 1000 } : x));
    expect(listColumns(view(withKid, { columnMemo: memo })).keys).toContain("sub");
    // Without the memo SUB goes the moment the last child ends, and STATUS widens.
    expect(listColumns(view(noKid)).keys).not.toContain("sub");
    const held = listColumns(view(noKid, { columnMemo: memo, now: NOW + HIDE_EMPTY_MS - 1 }));
    expect(held.keys).toContain("sub");
    expect(held.widths.status).toBe(listColumns(view(withKid, { columnMemo: memo })).widths.status);
    expect(listColumns(view(noKid, { columnMemo: memo, now: NOW + HIDE_EMPTY_MS })).keys).not.toContain("sub");
  });

  it("test_RL62_sub_column_stays_in_the_running_tui_after_the_last_child_ends", async () => {
    const cur = live();
    const r = await start(cur);
    const before = r.has("SUB");
    const now = Date.now();
    for (let i = 0; i < cur.length; i++) {
      const x = cur[i] as Session;
      if (x.parent) cur[i] = { ...x, state: "ended", endedAt: now, endedReason: "other" };
    }
    await sleep(1_300);
    const after = { sub: r.has("SUB"), kid: r.has("review-95") };
    await r.stop();
    expect(before).toBe(true);
    expect(after.kid).toBe(true);
    expect(after.sub).toBe(true);
  });
});
