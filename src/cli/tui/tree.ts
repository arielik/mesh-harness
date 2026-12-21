// RL-62 F6: sub-session trees (plan 2026-12-21-tui-rl62-layout-and-subagents.md §3.7, REQ-62-25..27). Which
// session is drawn under which, which children are lifted out of the tree, which leave it, and the counts the
// group heads and the SUB column show. Pure and lean (no zod, no renderer): `mesh ls` loads it too.

import { sessionLabel } from "../../core/session-state.ts";
import type { Session } from "../../protocol/index.ts";
import { GROUP_ORDER, groupOf, ordered, type Group } from "./order.ts";

/** The `subSessions` setting: `open` (default), `folded` (every parent starts folded), `flat` (0.1.82: no tree). */
export const SUB_SESSIONS_MODES = ["open", "folded", "flat"] as const;
export type SubSessionsMode = (typeof SUB_SESSIONS_MODES)[number];

/** An ended child stays under its live parent this long after it ended, then leaves the tree. */
export const ENDED_CHILD_MS = 10 * 60_000;
/** More children than this: the first CHILDREN_SHOWN show, then a `… k more` row. */
export const CHILDREN_CUT = 6;
export const CHILDREN_SHOWN = 5;

export interface TreeOptions {
  now: number;
  /** Default `open`. */
  mode?: SubSessionsMode | undefined;
  /** The fold state of this run, per parent sid (true: folded); a parent not in it follows `mode`. */
  fold?: ReadonlyMap<string, boolean> | undefined;
  /** Parents whose `… k more` row was opened (`→`): every child shows. */
  expanded?: ReadonlySet<string> | undefined;
  /** `mesh ls`: the whole list; ended children never leave the tree and no `… k more` cut. */
  complete?: boolean | undefined;
}

/** Why a child is drawn outside its parent's tree: it needs you (or stalled), its parent ended, or an unverified link under a folded parent. */
export type Lift = "attention" | "ended" | "unverified";

export interface SessionRow {
  k: "session";
  s: Session;
  /** 0: a top-level row (a root, a lifted child, a session with no parent); 1: under a parent (grandchildren too). */
  depth: 0 | 1;
  /** Top-level rows: the children under it, drawn or folded (0: no tree mark). */
  children: number;
  /** Top-level rows with children: folded (`▸`) or not (`▾`). */
  folded: boolean;
  /** Depth 1: the last row under its parent (`└`, else `├`). */
  last: boolean;
  /**
   * The parent named at the start of STATUS (`↳ of <parent>`): a lifted child's parent, or, under a parent, a
   * grandchild's own parent (two levels are drawn).
   */
  of?: Session | undefined;
  /** Why it is lifted out of the tree. */
  lift?: Lift | undefined;
  /** An ended child under a live parent: when it leaves the tree (`folds away in 9m`). */
  leavesAt?: number | undefined;
}

/** The `… k more` row under a parent with more than CHILDREN_CUT children. */
export interface MoreRow {
  k: "more";
  parent: Session;
  n: number;
}

export type TreeRow = SessionRow | MoreRow;

export interface TreeGroup {
  group: Group;
  rows: TreeRow[];
  /** The head's `(n)`: the group's top-level rows. */
  top: number;
  /** The head's `· k sub-sessions`: the children under them, drawn or folded. */
  sub: number;
}

const live = (s: Session) => s.state !== "ended";
const unverified = (s: Session) => s.parentVia?.endsWith("-unverified") === true;

/**
 * The parent of each session that has one in `sessions`: never itself, never through a cycle (every session
 * of a cycle counts as having no parent).
 */
export function parentsOf(sessions: readonly Session[]): Map<string, Session> {
  const by = new Map(sessions.map((s) => [s.sid, s]));
  const out = new Map<string, Session>();
  for (const s of sessions) {
    const p = s.parent !== undefined && s.parent !== s.sid ? by.get(s.parent) : undefined;
    if (!p) continue;
    const seen = new Set([s.sid]);
    let at: Session | undefined = p;
    let cycle = false;
    while (at) {
      if (seen.has(at.sid)) {
        cycle = true;
        break;
      }
      seen.add(at.sid);
      at = at.parent !== undefined ? by.get(at.parent) : undefined;
    }
    if (!cycle) out.set(s.sid, p);
  }
  return out;
}

/** REQ-62-27: the SUB value of each session: its running (not ended) direct child sessions; absent when 0. */
export function subCounts(sessions: readonly Session[]): Map<string, number> {
  const out = new Map<string, number>();
  const parents = parentsOf(sessions);
  for (const s of sessions) {
    const p = parents.get(s.sid);
    if (p && live(s)) out.set(p.sid, (out.get(p.sid) ?? 0) + 1);
  }
  return out;
}

type Place = { at: "top"; lift?: Lift } | { at: "under"; root: Session } | { at: "gone" };

/**
 * REQ-62-25, 26: the session list as groups of tree rows, in display order. A child is drawn under its parent,
 * in the parent's group, whatever its own state, unless it is lifted out: it needs you or is stalled, its
 * parent ended while it lives, or its link is unverified and its parent is folded. An ended child of a live
 * parent stays ENDED_CHILD_MS, then leaves the list; when both ended it stays under the parent (in ENDED).
 * Two levels are drawn: a grandchild comes right after its own parent, at the child level. A lifted child
 * is a top-level row and carries its own children. `flat`: every session top-level, as in 0.1.82.
 */
export function buildTree(sessions: readonly Session[], o: TreeOptions): TreeGroup[] {
  const mode = o.mode ?? "open";
  const list = ordered(sessions);
  const parents = mode === "flat" ? new Map<string, Session>() : parentsOf(list);
  const folded = (s: Session) => o.fold?.get(s.sid) ?? mode === "folded";
  const places = new Map<string, Place>();
  const place = (s: Session): Place => {
    const known = places.get(s.sid);
    if (known) return known;
    const p = parents.get(s.sid);
    let out: Place;
    if (!p) out = { at: "top" };
    else if (live(s) && (s.state === "needs_you" || s.state === "stalled")) out = { at: "top", lift: "attention" };
    else if (live(s) && !live(p)) out = { at: "top", lift: "ended" };
    else {
      const pp = place(p);
      const root = pp.at === "top" ? p : pp.at === "under" ? pp.root : undefined;
      if (!root) out = { at: "gone" };
      else if (!live(s) && live(p) && !o.complete && o.now - (s.endedAt ?? s.lastEventAt) >= ENDED_CHILD_MS) out = { at: "gone" };
      else if (live(s) && unverified(s) && folded(root)) out = { at: "top", lift: "unverified" };
      else out = { at: "under", root };
    }
    places.set(s.sid, out);
    return out;
  };
  for (const s of list) place(s);

  // The rows under each root: a child, then its own children (depth first), in display order.
  const kids = new Map<string, Session[]>();
  for (const s of list) {
    const p = parents.get(s.sid);
    if (p && places.get(s.sid)?.at === "under") kids.set(p.sid, [...(kids.get(p.sid) ?? []), s]);
  }
  const under = (root: Session): Session[] => {
    const out: Session[] = [];
    const walk = (s: Session) => {
      for (const c of kids.get(s.sid) ?? []) {
        out.push(c);
        walk(c);
      }
    };
    walk(root);
    return out;
  };

  const groups = new Map<Group, TreeGroup>();
  for (const s of list) {
    const pl = places.get(s.sid) as Place;
    if (pl.at !== "top") continue;
    const g = groupOf(s);
    const tg = groups.get(g) ?? { group: g, rows: [], top: 0, sub: 0 };
    groups.set(g, tg);
    const desc = under(s);
    const isFolded = desc.length > 0 && folded(s);
    const p = parents.get(s.sid);
    tg.rows.push({ k: "session", s, depth: 0, children: desc.length, folded: isFolded, last: false, ...(pl.lift ? { lift: pl.lift, of: p } : {}) });
    tg.top++;
    tg.sub += desc.length;
    if (isFolded) continue;
    let shown = desc;
    let hidden = 0;
    if (!o.complete && !o.expanded?.has(s.sid) && desc.length > CHILDREN_CUT) {
      // An unverified child is never hidden by the cut.
      shown = desc.filter((c, i) => i < CHILDREN_SHOWN || unverified(c));
      hidden = desc.length - shown.length;
    }
    shown.forEach((c, i) => {
      const cp = parents.get(c.sid) as Session;
      const leavesAt = !live(c) && live(cp) && !o.complete ? (c.endedAt ?? c.lastEventAt) + ENDED_CHILD_MS : undefined;
      tg.rows.push({ k: "session", s: c, depth: 1, children: 0, folded: false, last: hidden === 0 && i === shown.length - 1, ...(cp.sid !== s.sid ? { of: cp } : {}), ...(leavesAt !== undefined ? { leavesAt } : {}) });
    });
    if (hidden) tg.rows.push({ k: "more", parent: s, n: hidden });
  }
  return GROUP_ORDER.flatMap((g) => {
    const tg = groups.get(g);
    return tg ? [tg] : [];
  });
}

/** The rows of every group, in order (the order the cursor moves through). */
export function treeRows(groups: readonly TreeGroup[]): TreeRow[] {
  return groups.flatMap((g) => g.rows);
}

/** The tree glyphs; `ascii` for MESH_TUI_ASCII=1. */
export function treeGlyphs(ascii: boolean): { open: string; folded: string; mid: string; last: string } {
  return ascii ? { open: "v", folded: ">", mid: "|-", last: "`-" } : { open: "▾", folded: "▸", mid: "├", last: "└" };
}

/** Under this many columns a child's prefix drops its indent (`├ `, not `  ├ `), so NAME keeps the name (review r1 S-4). */
export const TREE_NARROW_W = 100;

/**
 * REQ-62-25: what goes before the name in the NAME cell: `▾ `/`▸ ` on a parent, `  ├ `/`  └ ` on a child, else
 * nothing. `narrow` (under TREE_NARROW_W columns): `├ `/`└ ` on a child.
 */
export function treePrefix(row: TreeRow, ascii = false, narrow = false): string {
  const g = treeGlyphs(ascii);
  const indent = narrow ? "" : "  ";
  if (row.k === "more") return `${indent}${g.last} `;
  if (row.depth === 1) return `${indent}${row.last ? g.last : g.mid} `;
  if (row.children > 0) return `${row.folded ? g.folded : g.open} `;
  return "";
}

/** The NAME cell text of a `… k more` row (after its prefix). */
export function moreText(row: MoreRow): string {
  return `… ${row.n} more`;
}

/** REQ-62-25, 38: what goes at the start of STATUS: `↳ of <parent>`, `(ended)` or `?` after it when so; else "". */
export function treeMark(row: TreeRow): string {
  if (row.k === "more" || !row.of) return "";
  const of = `↳ of ${sessionLabel(row.of)}`;
  if (row.lift === "ended") return `${of} (ended)`;
  if (row.lift === "unverified" || (row.lift !== undefined && unverified(row.s))) return `${of}?`;
  return of;
}

/** REQ-62-26: what goes at the end of STATUS of an ended child under a live parent: `folds away in 9m`; else "". */
export function foldsAway(row: TreeRow, now: number): string {
  if (row.k === "more" || row.leavesAt === undefined) return "";
  return `folds away in ${Math.max(1, Math.ceil((row.leavesAt - now) / 60_000))}m`;
}

/** A group head's count part: `(2) · 3 sub-sessions` (`· 1 sub-session`; nothing after `(n)` when 0). */
export function groupCount(g: Pick<TreeGroup, "top" | "sub">): string {
  return `(${g.top})${g.sub ? ` · ${g.sub} sub-session${g.sub === 1 ? "" : "s"}` : ""}`;
}
