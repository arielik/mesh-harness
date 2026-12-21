// RL-62 WP6A: the sub-session tree (REQ-62-25, 26, 27 pure parts).
import { describe, expect, it } from "vitest";
import type { Session } from "../../protocol/index.ts";
import { buildTree, CHILDREN_SHOWN, ENDED_CHILD_MS, foldsAway, groupCount, parentsOf, subCounts, treeMark, treePrefix, treeRows, type SessionRow, type TreeGroup } from "./tree.ts";

const NOW = 50_000_000;
let n = 0;
const s = (name: string, over: Partial<Session> = {}): Session => ({
  sid: `sid-${name}`,
  name,
  claudeSessionIds: [`c-${name}`],
  cwd: `/home/u/src/${name}`,
  kind: "interactive",
  state: "working",
  quiet: false,
  startedAt: NOW - 3_600_000,
  lastEventAt: NOW - 1000 * ++n,
  turns: 1,
  humanPrompts: 0,
  seenByReconciler: true,
  ...over,
});
const child = (name: string, parent: string, over: Partial<Session> = {}) => s(name, { parent: `sid-${parent}`, parentVia: "ppid", kind: "print", ...over });

/** A compact picture of the tree: one string per row, `GROUP|prefix name|mark`. */
const draw = (groups: TreeGroup[], ascii = false) =>
  groups.flatMap((g) => [
    `${g.group} ${groupCount(g)}`,
    ...g.rows.map((r) => (r.k === "more" ? `${treePrefix(r, ascii)}… ${r.n} more` : `${treePrefix(r, ascii)}${r.s.name ?? ""}${treeMark(r) ? ` [${treeMark(r)}]` : ""}`)),
  ]);

describe("RL-62 tree (REQ-62-25)", () => {
  it("test_RL62_tree_children_under_their_parent_open_by_default_in_the_parent_group", () => {
    const sessions = [
      s("orch", { lastEventAt: NOW - 5 }),
      child("review-95", "orch"),
      child("ingest-53", "orch", { state: "idle" }),
      child("ingest-30", "orch", { state: "ended", endedAt: NOW - 60_000 }),
      s("docs"),
    ];
    const g = buildTree(sessions, { now: NOW });
    expect(draw(g)).toEqual(["WORKING (2) · 3 sub-sessions", "▾ orch", "  ├ review-95", "  ├ ingest-53", "  └ ingest-30", "docs"]);
    expect(draw(g, true)).toEqual(["WORKING (2) · 3 sub-sessions", "v orch", "  |- review-95", "  |- ingest-53", "  `- ingest-30", "docs"]);
    const ended = treeRows(g).find((r) => r.k === "session" && r.s.name === "ingest-30") as SessionRow;
    expect(foldsAway(ended, NOW)).toBe("folds away in 9m");
    expect(subCounts(sessions).get("sid-orch")).toBe(2);
  });

  it("test_RL62_tree_folded_parent_keeps_its_counts_and_folded_mode", () => {
    const sessions = [s("orch"), child("a", "orch"), child("b", "orch")];
    const folded = buildTree(sessions, { now: NOW, fold: new Map([["sid-orch", true]]) });
    expect(draw(folded)).toEqual(["WORKING (1) · 2 sub-sessions", "▸ orch"]);
    expect(draw(buildTree(sessions, { now: NOW, mode: "folded" }))).toEqual(draw(folded));
    expect(draw(buildTree(sessions, { now: NOW, mode: "folded", fold: new Map([["sid-orch", false]]) }))).toEqual(["WORKING (1) · 2 sub-sessions", "▾ orch", "  ├ a", "  └ b"]);
  });

  it("test_RL62_tree_parent_ended_2_children_working_are_lifted_with_ended", () => {
    const sessions = [s("orch", { state: "ended", endedAt: NOW - 5000 }), child("a", "orch"), child("b", "orch")];
    expect(draw(buildTree(sessions, { now: NOW }))).toEqual(["WORKING (2)", "a [↳ of orch (ended)]", "b [↳ of orch (ended)]", "ENDED (1)", "orch"]);
  });

  it("test_RL62_tree_needs_you_or_stalled_child_is_lifted_and_still_counted_in_SUB", () => {
    const sessions = [s("orch"), child("asks", "orch", { state: "needs_you", needs: "permission" }), child("stuck", "orch", { state: "stalled" }), child("ok", "orch")];
    expect(draw(buildTree(sessions, { now: NOW }))).toEqual([
      "NEEDS YOU (1)",
      "asks [↳ of orch]",
      "WORKING (1) · 1 sub-session",
      "▾ orch",
      "  └ ok",
      "STALLED / QUIET (1)",
      "stuck [↳ of orch]",
    ]);
    expect(subCounts(sessions).get("sid-orch")).toBe(3);
  });

  it("test_RL62_tree_grandchild_drawn_at_child_level_after_its_parent", () => {
    const sessions = [s("orch", { lastEventAt: NOW }), child("mid", "orch", { lastEventAt: NOW - 10 }), child("other", "orch", { lastEventAt: NOW - 20 }), child("grand", "mid", { lastEventAt: NOW - 30 })];
    expect(draw(buildTree(sessions, { now: NOW }))).toEqual(["WORKING (1) · 3 sub-sessions", "▾ orch", "  ├ mid", "  ├ grand [↳ of mid]", "  └ other"]);
    // SUB counts direct children only.
    expect(subCounts(sessions)).toEqual(new Map([["sid-orch", 2], ["sid-mid", 1]]));
  });

  it("test_RL62_tree_7_children_show_5_and_more", () => {
    const kids = Array.from({ length: 7 }, (_, i) => child(`k${i}`, "orch", { lastEventAt: NOW - 10 - i }));
    const sessions = [s("orch", { lastEventAt: NOW }), ...kids];
    const g = buildTree(sessions, { now: NOW });
    expect(draw(g)).toEqual(["WORKING (1) · 7 sub-sessions", "▾ orch", ...kids.slice(0, CHILDREN_SHOWN).map((k) => `  ├ ${k.name}`), "  └ … 2 more"]);
    expect(treeRows(buildTree(sessions, { now: NOW, expanded: new Set(["sid-orch"]) }))).toHaveLength(8);
    expect(treeRows(buildTree(sessions, { now: NOW, complete: true }))).toHaveLength(8);
    // Six children: no cut.
    expect(treeRows(buildTree(sessions.slice(0, 7), { now: NOW }))).toHaveLength(7);
  });

  it("test_RL62_tree_working_child_under_idle_parent_counts_on_the_idle_head", () => {
    const sessions = [s("orch", { state: "idle", lastStopAt: NOW - 1000 }), child("w", "orch"), s("solo")];
    expect(draw(buildTree(sessions, { now: NOW }))).toEqual(["WORKING (1)", "solo", "IDLE (1) · 1 sub-session", "▾ orch", "  └ w"]);
  });

  it("test_RL62_tree_unverified_child_is_lifted_when_its_parent_is_folded_never_hidden", () => {
    const sessions = [s("orch"), child("u", "orch", { parentVia: "environ-unverified" }), child("v", "orch")];
    expect(draw(buildTree(sessions, { now: NOW }))).toEqual(["WORKING (1) · 2 sub-sessions", "▾ orch", "  ├ u", "  └ v"]);
    expect(draw(buildTree(sessions, { now: NOW, mode: "folded" }))).toEqual(["WORKING (2) · 1 sub-session", "▸ orch", "u [↳ of orch?]"]);
    // The cut never hides an unverified child.
    const kids = Array.from({ length: 7 }, (_, i) => child(`k${i}`, "orch", { lastEventAt: NOW - 10 - i, ...(i === 6 ? { parentVia: "transcript-unverified" as const } : {}) }));
    const rows = draw(buildTree([s("orch", { lastEventAt: NOW }), ...kids], { now: NOW }));
    expect(rows).toContain("  ├ k6");
    expect(rows.at(-1)).toBe("  └ … 1 more");
  });

  it("test_RL62_tree_flat_is_the_0182_list", () => {
    const sessions = [s("orch"), child("a", "orch"), child("b", "orch", { state: "ended", endedAt: NOW - 1000 })];
    expect(draw(buildTree(sessions, { now: NOW, mode: "flat" }))).toEqual(["WORKING (2)", "orch", "a", "ENDED (1)", "b"]);
  });

  it("test_RL62_tree_self_reference_cycle_and_unknown_parent_are_top_level", () => {
    const sessions = [s("self", { parent: "sid-self" }), s("x", { parent: "sid-y" }), s("y", { parent: "sid-x" }), s("orphan", { parent: "sid-gone" })];
    expect(parentsOf(sessions).size).toBe(0);
    const rows = treeRows(buildTree(sessions, { now: NOW }));
    expect(rows.every((r) => r.k === "session" && r.depth === 0 && r.children === 0 && treeMark(r) === "")).toBe(true);
    expect(rows).toHaveLength(4);
    expect(subCounts(sessions).size).toBe(0);
  });
});

describe("RL-62 tree, ended children (REQ-62-26)", () => {
  const ended = (endedAt: number) => [s("orch"), child("done", "orch", { state: "ended", endedAt })];

  it("test_RL62_tree_ended_child_stays_10_min_under_a_live_parent_then_leaves", () => {
    expect(draw(buildTree(ended(NOW - ENDED_CHILD_MS + 1), { now: NOW }))).toEqual(["WORKING (1) · 1 sub-session", "▾ orch", "  └ done"]);
    const row = treeRows(buildTree(ended(NOW - ENDED_CHILD_MS + 1), { now: NOW }))[1] as SessionRow;
    expect(foldsAway(row, NOW)).toBe("folds away in 1m");
    // Never in ENDED while the parent lives: gone from the TUI list after 10 min.
    expect(draw(buildTree(ended(NOW - ENDED_CHILD_MS), { now: NOW }))).toEqual(["WORKING (1)", "orch"]);
    // mesh ls lists it still.
    expect(draw(buildTree(ended(NOW - ENDED_CHILD_MS * 6), { now: NOW, complete: true }))).toEqual(["WORKING (1) · 1 sub-session", "▾ orch", "  └ done"]);
  });

  it("test_RL62_tree_both_ended_child_under_parent_in_ENDED", () => {
    const sessions = [s("orch", { state: "ended", endedAt: NOW - 3_600_000 }), child("done", "orch", { state: "ended", endedAt: NOW - 3_600_000 })];
    const g = buildTree(sessions, { now: NOW });
    expect(draw(g)).toEqual(["ENDED (1) · 1 sub-session", "▾ orch", "  └ done"]);
    expect(foldsAway(treeRows(g)[1] as SessionRow, NOW)).toBe("");
  });

  it("test_RL62_tree_live_child_of_ended_parent_never_in_a_folded_row", () => {
    const sessions = [s("orch", { state: "ended", endedAt: NOW - 1000 }), child("live", "orch"), child("gone", "orch", { state: "ended", endedAt: NOW - 1000 })];
    const g = buildTree(sessions, { now: NOW, mode: "folded" });
    expect(draw(g)).toEqual(["WORKING (1)", "live [↳ of orch (ended)]", "ENDED (1) · 1 sub-session", "▸ orch"]);
  });
});
