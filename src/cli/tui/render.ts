// Pure rendering of the session list (plan §9). No I/O, so it can be snapshot-tested.

import { basename, dirname } from "node:path";
import { activityLine, age, confirmLine, messageStage, needsLabel, offerLine, renderFleet, sessionLabel, sessionStage } from "../../core/index.ts";
import { cell, columnWidths, COLUMNS, cpWidth, ctxPercent, DEFAULT_COLUMNS, fitColumns, headerCells, longestName, PICKER_FOOTER, shownColumns, STATUS_MIN, textWidth, type ColumnKey, type ColumnWidths, type EmptyMemo, type Picker } from "./columns.ts";
import { createTheme, type IconName, type Theme } from "./theme.ts";
import { paneCap, paneLines, PANE_FULL_MIN, type DebriefItem } from "./debriefs.ts";
import { groupOf, GROUP_ORDER, isAide, ordered, since, type Group, type RoleSession } from "./order.ts";
import { buildTree, foldsAway, groupCount, moreText, parentsOf, subCounts, TREE_NARROW_W, treeGlyphs, treeMark, treePrefix, treeRows, type SessionRow, type SubSessionsMode, type TreeGroup, type TreeRow } from "./tree.ts";
import type { AideInstruction, AideNotes, AideProposal, AideTurn, AideView } from "../client.ts";
import type { FolderEntry } from "../new-session.ts";
import type { ForYouInput } from "../../core/waiting.ts";
import { cleanLine, cleanLines, whoOf } from "./text.ts";
import { compareSemver, type DebriefSummary, type DecidedView, type FleetView, type Message, type OfferView, type PulseView, type Session, type UpdateInfo } from "../../protocol/index.ts";

export { cleanLine, cleanLines, whoOf } from "./text.ts";

/**
 * RL-55 REQ-FU-8: after an aide restart, a cursor that was on the `AIDE` row (`onAide`) goes to the
 * new live aide. Else, or with no live aide, it stays on `selected`. Pure.
 */
export function followAide(list: readonly Session[], selected: string | undefined, onAide: boolean): string | undefined {
  if (!onAide) return selected;
  const cur = selected === undefined ? undefined : list.find((s) => s.sid === selected);
  if (cur && groupOf(cur) === "AIDE") return selected;
  const live = list.find((s) => groupOf(s) === "AIDE");
  return live ? live.sid : selected;
}

export { age };
export { groupOf, GROUP_ORDER, isAide, ordered, since, type Group, type RoleSession };

export function detail(s: Session, now: number): string {
  // RL-37: stopped by Ctrl+Z; its pane (if any) shows the program in the shell's foreground now.
  if (s.suspended && s.state !== "ended") return `suspended (Ctrl+Z)${s.pane ? ` in ${s.pane}` : ""}: fg in its shell to resume`;
  // RL-45: an AIDE row gets the text of its stage.
  switch (sessionStage(s)) {
    case "NEEDS YOU":
      return needsLabel(s);
    case "WORKING":
      if (s.launching) return "starting Claude…";
      // No hook yet: the session started before `mesh setup`, so mesh only sees what Claude reports.
      if (s.hooksVersion === undefined && s.turns === 0) return "working · started before mesh setup (restart it to count turns)";
      return `working · turn ${s.turns} · ${age(now - (s.lastTurnStartAt ?? s.lastEventAt))}${shellsNote(s)}${tasksNote(s)}`;
    case "STALLED / QUIET":
      return s.state === "stalled"
        ? "stopped with its step open"
        : `quiet: no transcript activity for ${age(now - Math.max(s.transcriptMtime ?? 0, s.lastEventAt))}`;
    case "ENDED":
      return `ended (${s.endedReason ?? "?"})`;
    default:
      return `${s.lastMessage ? `done: ${s.lastMessage}` : "idle"}${tasksNote(s)}`;
  }
}

/**
 * RL-62 REQ-62-28 (C-6): ` · 1 Task (Explore)`, ` · 3 Task (2 Explore, 1 general-purpose)` when the session runs Task
 * subagents now (`subagents`, from the daemon), else "". Child sessions are not named here: SUB counts them.
 */
export function tasksNote(s: Pick<Session, "subagents" | "state">): string {
  const n = s.subagents?.running ?? 0;
  if (n <= 0 || s.state === "ended") return "";
  const counts = new Map<string, number>();
  for (const t of s.subagents?.types ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
  const types = [...counts].map(([t, k]) => (counts.size === 1 && k === n ? t : `${k} ${t}`)).join(", ");
  return ` · ${n} Task${types ? ` (${types})` : ""}`;
}

/** ` · 2 shells running` when the session's Claude runs Bash tool commands, else "". */
function shellsNote(s: Session): string {
  const n = s.shells ?? 0;
  return n === 0 ? "" : ` · ${n} ${n === 1 ? "shell" : "shells"} running`;
}

/** `<who>: labels a, b` or `<who>: no labels` (MM-2). */
export function labelsLine(s: Session): string {
  return s.labels?.length ? `${whoOf(s)}: labels ${s.labels.join(", ")}` : `${whoOf(s)}: no labels`;
}

/** Text cut or padded to `width` terminal columns (wide characters count 2). */
function fit(text: string, width: number): string {
  return cell(text, width);
}

/**
 * RL-62 REQ-62-35 (C-8): the East Asian *ambiguous* glyphs the chrome uses. A terminal with ambiguous-wide on draws
 * each in 2 columns, so every chrome line leaves one column of room per glyph.
 */
export const GUARD_WIDE: ReadonlySet<string> = new Set(["◆", "⏎", "↑", "↓", "←", "→", "▲"]);

// eslint-disable-next-line no-control-regex -- SGR codes
const SGR = /\x1b\[[0-9;:]*m/g;

/** RL-62 REQ-62-35: a line's width with the GUARD_WIDE glyphs counted as 2 (colour codes ignored). */
export function guardWidth(text: string): number {
  const plain = text.replace(SGR, "");
  let extra = 0;
  for (const ch of plain) if (GUARD_WIDE.has(ch)) extra++;
  return textWidth(plain) + extra;
}

/** RL-62 REQ-62-35: a chrome line that fits `width` with GUARD_WIDE counted as 2: unchanged when it does, else cut (without colour). */
export function guardFit(line: string, width: number): string {
  if (guardWidth(line) <= width) return line;
  const plain = line.replace(SGR, "");
  let out = "";
  let w = 0;
  for (const ch of plain) {
    const cw = guardWidth(ch);
    if (w + cw > width) break;
    out += ch;
    w += cw;
  }
  return out;
}

/** RL-62 REQ-62-34 (O7): how to resume an ended session: `claude --resume <id> (in ~/src/x)`. */
export function resumeLine(s: Session, home?: string): string {
  const id = s.claudeSessionIds.at(-1);
  const where = tildePath(s.cwd, home);
  return id ? `resume: claude --resume ${id} (in ${where})` : `no Claude session id was recorded; start claude in ${where}`;
}

export interface View {
  sessions: Session[];
  messages: Message[];
  selected?: string | undefined;
  now: number;
  width: number;
  height: number;
  header: string;
  status?: string | undefined;
  input?: { label: string; value: string } | undefined;
  /** RL-67 REQ-DP-3: the line under the prompt (what Enter does in the direct form). */
  inputHint?: string | undefined;
  color: boolean;
  /** MM-3: how many steps are offered to this machine (header badge when > 0). */
  offers?: number | undefined;
  /** RL-33: the update notice (from `updateNotice`), in place of the empty line above the hints. */
  notice?: string | undefined;
  /** The login notice (from `loginNotice`), above the update notice. */
  login?: string | undefined;
  /** `l` logs in: the hints name it. */
  loginKey?: boolean | undefined;
  /** RL-39: the selected session is suspended or idle: the hints name `x kill`. */
  killKey?: boolean | undefined;
  /** RL-33: the Ctrl+R confirm line (RL-39: and the kill confirm), in place of the hints. */
  confirm?: string | undefined;
  /** The columns of the list, in order (default `DEFAULT_COLUMNS`). */
  columns?: readonly ColumnKey[] | undefined;
  /** The home folder, shown as `~` in DIR. */
  home?: string | undefined;
  /** RL-45 REQ-TU-4: the aide part of the header (after the offers part), dim when `dim`. */
  aide?: { text: string; dim: boolean } | undefined;
  /** RL-45 REQ-TU-4: the hints name `t` and `T`. */
  aideKeys?: boolean | undefined;
  /** RL-45 REQ-TU-4: the `aide answered (T)` notice, below the update notice. */
  aideNotice?: string | undefined;
  /** RL-57 REQ-V-7: the older-Claude notice (from `claudeNotice`), below the update notice; the session list only. */
  claudeNotice?: string | undefined;
  /** RL-57 REQ-R-16: the hints name `U upgrade` (only while the older-Claude notice shows). */
  upgradeKey?: boolean | undefined;
  /** RL-59 T1: the colours and icons (default: 16 colours, or none without `color`). */
  theme?: Theme | undefined;
  /** RL-59 T1: CTX as a percent of the window (default) or in tokens. */
  ctx?: "percent" | "tokens" | undefined;
  /** RL-59 T1: the `ctxWindow` setting. */
  ctxWindow?: Readonly<Record<string, number>> | undefined;
  /** RL-59 T1: the viewport's first item of the last frame (`ListFrame.top`), so the list scrolls only when it must. */
  top?: number | undefined;
  /** RL-59 T1: the find text; only the sessions it matches show. Undefined: no find. */
  find?: string | undefined;
  /** RL-59 T4: the aide line (aideline.ts), always the line above the hints; undefined: none. */
  aideLine?: string | undefined;
  /** RL-59 T4: a hint line in place of the list's hints (the aide line is the prompt). */
  hints?: string | undefined;
  /** RL-59 T4: only the scrolled part (column header and rows; the find line when a find is on): a layout draws the header and the bottom lines itself. */
  bare?: boolean | undefined;
  /** RL-59 T2: idle sessions whose last turn ended after you saw them: `✓` for `○`, a count on the IDLE head. */
  unread?: ReadonlySet<string> | undefined;
  /**
   * RL-59 T3: the FOR YOU rows (the first group of the list; the header counts them). Undefined: no FOR YOU
   * (the header counts offers as before). The band draws them itself and passes none to its list.
   */
  forYou?: readonly ForYouRow[] | undefined;
  /** RL-59 T3: the FOR YOU row that is open (its key) and the lines it shows under its row (already wrapped). */
  openKey?: string | undefined;
  openLines?: readonly string[] | undefined;
  /** RL-59 T3: FOR YOU items snoozed with `z` (counted on the FOR YOU head). */
  snoozed?: number | undefined;
  /** RL-59 T3: the cursor is on a closed FOR YOU row: the hints say `⏎ open` and `z snooze 1h`. */
  onItem?: boolean | undefined;
  /** RL-62 REQ-62-5: what the row under the cursor is, for its hint line (default: from `onItem`). */
  row?: HintContext | undefined;
  /** RL-62 REQ-62-8: the debriefs waiting on you (the header counts them; default: the FOR YOU debrief rows). */
  debriefs?: number | undefined;
  /** RL-62 REQ-62-32: the tmux escape-time notice (20 s, in the notice slot). */
  tmuxNotice?: string | undefined;
  /** RL-67 REQ-DP-16: the lines of the open dispatches, oldest first. */
  dispatches?: readonly string[] | undefined;
  /** RL-62 REQ-62-12: the rows of the DEBRIEFS pane, worst first (debriefs.ts); none or empty: no pane. */
  debriefRows?: readonly DebriefItem[] | undefined;
  /** RL-62 REQ-62-13: the pane's row cap (default from the height: clamp(floor(H/5), 2, 8)). */
  paneCap?: number | undefined;
  /** RL-62 REQ-62-13: the pane is one line until the cursor enters it (default: under 30 rows). */
  paneShort?: boolean | undefined;
  /** RL-62 REQ-62-25: the `subSessions` setting (default `open`; `flat`: no tree, as in 0.1.82). */
  subSessions?: SubSessionsMode | undefined;
  /** RL-62 REQ-62-25: the fold state of this run, per parent sid (true: folded). */
  fold?: ReadonlyMap<string, boolean> | undefined;
  /** RL-62 REQ-62-25: parents whose `… k more` row was opened: every child shows. */
  expanded?: ReadonlySet<string> | undefined;
  /**
   * RL-62 REQ-62-27 (C-6): when each `hideEmpty` column (SUB) last had a value, kept for the whole TUI run, so
   * the column stays 10 min after its last value and STATUS does not jump. Absent: chosen from `sessions` alone.
   */
  columnMemo?: EmptyMemo | undefined;
}

/**
 * One FOR YOU row (v2 M6: plan approvals, gates, questions, offers, failed steps, aide proposals, undelivered
 * messages; never a session). RL-59 T3 builds them (foryou.ts); the list, the band and the detail panel draw them.
 */
export interface ForYouRow extends ForYouInput {
  /** decision ◇, question ?, offer →, aide ◆, failed ✗ (default: from `kind`, else ◇). */
  icon?: IconName | undefined;
  /** The NAME cell: `G14`, `#7 @bob` (default: the key). */
  name?: string | undefined;
  /** One line: what waits on you (default: `label`, else the key). */
  text?: string | undefined;
  /** The detail panel's title (default: `name · text`). */
  title?: string | undefined;
  /** The detail panel's text, one entry per paragraph (default: `text`); wrapped by the panel. */
  body?: readonly string[] | undefined;
  /** RL-60: the fold row: how many items older than the `forYouAge` setting it stands for. */
  older?: number | undefined;
  /** RL-60: older than the `forYouAge` setting (shown after ⏎ on the fold row): no bell, no `i`. */
  old?: boolean | undefined;
}

/** RL-60: the FOR YOU count (a fold row counts its items) and how many of them are older than the setting. */
export function forYouCount(rows: readonly ForYouRow[]): { n: number; older: number } {
  let n = 0;
  let older = 0;
  for (const r of rows) {
    n += r.older ?? 1;
    if (r.older !== undefined) older += r.older;
    else if (r.old) older++;
  }
  return { n, older };
}

const KIND_ICON: Record<string, IconName> = { debrief: "debrief", debrief_overdue: "debrief", plan: "decision", gate: "decision", attention: "decision", approval: "decision", question: "question", offer: "offer", proposal: "aide", instruction: "aide", aide: "aide", failed: "failed", parked: "failed", paused: "failed", step: "failed", message: "failed" };

/** A FOR YOU item with every display field (the defaults of ForYouRow). */
export function forYouView(r: ForYouRow): { icon: IconName; name: string; text: string } {
  return { icon: r.icon ?? (r.kind !== undefined ? KIND_ICON[r.kind] : undefined) ?? "decision", name: r.name ?? r.key, text: r.text ?? r.label ?? r.key };
}

/**
 * The columns of the list at the view's width and the width of each (RL-59: NAME grows to the longest name of
 * the sessions, all of them so a find does not move the columns; STATUS gets the rest).
 */
export function listColumns(v: Pick<View, "columns" | "width" | "sessions" | "subSessions" | "columnMemo" | "now" | "theme" | "color">): { keys: ColumnKey[]; widths: Record<ColumnKey, number> } {
  if (v.columnMemo) v.columnMemo.now = v.now;
  const keys = fitColumns(shownColumns(v.columns ?? DEFAULT_COLUMNS, v.sessions, v.columnMemo), v.width, INDENT);
  const repoShown = keys.includes("repo");
  const treeW = treeNameWidth(v.sessions, repoShown, v.subSessions, v.width < TREE_NARROW_W, themeOf(v).ascii);
  const widths = columnWidths(keys, v.width, INDENT, Math.max(longestName(v.sessions, repoShown), treeW));
  // Review r1 S-4: in a narrow row NAME cannot grow (STATUS keeps NAME_STATUS_KEEP); the tree prefix then takes
  // its few columns from STATUS (down to STATUS_MIN), so a name the flat list showed whole still shows whole.
  if (treeW > widths.name && widths.status !== undefined) {
    const extra = Math.min(treeW - widths.name, TREE_PREFIX_MAX, Math.max(0, widths.status - STATUS_MIN));
    widths.name += extra;
    widths.status -= extra;
  }
  return { keys, widths };
}

/** The widest tree prefix NAME takes from STATUS in a narrow row (`  ├ `). */
const TREE_PREFIX_MAX = 4;

/**
 * RL-62 REQ-62-25: the widest NAME cell with its tree prefix (`▾ ` on a parent, `  ├ ` on a child), over every
 * session whatever is folded, so a fold or a find does not move the columns. 0 with `flat` or no link.
 */
export function treeNameWidth(sessions: readonly Session[], repoShown: boolean, mode?: SubSessionsMode, narrow = false, ascii = false): number {
  if (mode === "flat") return 0;
  const parents = parentsOf(sessions);
  if (parents.size === 0) return 0;
  const isParent = new Set([...parents.values()].map((p) => p.sid));
  const g = treeGlyphs(ascii);
  const childW = (narrow ? 0 : 2) + Math.max(textWidth(g.mid), textWidth(g.last)) + 1;
  const parentW = Math.max(textWidth(g.open), textWidth(g.folded)) + 1;
  let w = 0;
  for (const s of sessions) {
    const extra = parents.has(s.sid) ? childW : isParent.has(s.sid) ? parentW : 0;
    if (extra) w = Math.max(w, extra + textWidth(COLUMNS.name.cell(s, { now: 0, pending: 0, detail: "", repoShown })));
  }
  return w;
}

/** RL-62 REQ-62-25: the cursor key of a `… k more` row (the cursor stops on it; `→` or `⏎` shows every child). */
export const MORE_KEY = "more:";
export function moreKey(parentSid: string): string {
  return `${MORE_KEY}${parentSid}`;
}

/**
 * RL-62 REQ-62-25, 26: the session tree the list draws: the sessions the find leaves, as tree groups (tree.ts) with
 * the view's `subSessions` mode, fold state and opened `… k more` rows.
 */
export function listTree(v: Pick<View, "sessions" | "find" | "now" | "subSessions" | "fold" | "expanded">): TreeGroup[] {
  const list = v.find !== undefined ? v.sessions.filter((s) => findMatch(s, v.find ?? "")) : v.sessions;
  return buildTree(list, { now: v.now, mode: v.subSessions, fold: v.fold, expanded: v.expanded });
}

/** RL-62 REQ-62-25: the cursor key of a tree row: a session's sid, or the `… k more` row's key. */
export function treeKey(r: TreeRow): string {
  return r.k === "session" ? r.s.sid : moreKey(r.parent.sid);
}

/** RL-62 REQ-62-2: the NAME width of the FOR YOU rows: the longest FOR YOU name, clamped 8-16. */
export const FY_NAME_MIN = 8;
export const FY_NAME_MAX = 16;
export function forYouNameWidth(rows: readonly ForYouRow[]): number {
  let w = 0;
  for (const r of rows) w = Math.max(w, textWidth(forYouView(r).name));
  return Math.min(FY_NAME_MAX, Math.max(FY_NAME_MIN, w));
}

/** RL-62 REQ-62-2: the age cell at the end of a FOR YOU row. */
const FY_AGE_W = 4;

/**
 * One FOR YOU row (RL-62 REQ-62-2, F1): cursor mark, icon, NAME (as wide as the longest FOR YOU name, 8-16), the text,
 * the age right-aligned at the line end. No session column is used. Exactly `width` columns.
 */
export function forYouLine(row: ForYouRow, selected: boolean, v: View, th: Theme, nameW = forYouNameWidth(v.forYou?.length ? v.forYou : [row])): string {
  const r = { ...row, ...forYouView(row) };
  const ago = r.at === undefined ? "" : age(Math.max(0, v.now - r.at));
  const textW = Math.max(0, v.width - 4 - (nameW + 2) - (FY_AGE_W + 2));
  const plain = `${selected ? th.glyph("cursor") : " "} ${th.glyph(r.icon)} ${cell(r.name, nameW)}  ${cell(cleanLine(r.text), textW)}  ${cell(ago, FY_AGE_W, true)}`;
  const line = cell(plain, v.width);
  if (selected) return th.selected(line, v.width);
  const g = th.glyph(r.icon);
  const at = line.indexOf(g);
  return at < 0 ? line : line.slice(0, at) + th.icon(r.icon) + line.slice(at + g.length);
}

/** RL-59 T3: the FOR YOU rows a find shows (name or text, any case). */
export function findForYou(rows: readonly ForYouRow[], query: string | undefined): ForYouRow[] {
  const q = query?.trim().toLowerCase();
  if (!q) return [...rows];
  return rows.filter((r) => {
    const f = forYouView(r);
    return f.name.toLowerCase().includes(q) || f.text.toLowerCase().includes(q);
  });
}

/**
 * RL-62 REQ-62-3: the FOR YOU group's head: `FOR YOU (3) · 1 offer` (then `, k older` in the count and
 * `· s snoozed` as before). Nothing at the right: `⏎ open` is on the hint line when the cursor is on an item.
 */
export function forYouHead(n: number, snoozed: number, width: number, th: Theme, older = 0, offers = 0): string {
  const left = `NEEDS YOU · DECIDE (${n}${older ? `, ${older} older` : ""})${offers ? ` · ${offers} ${offers === 1 ? "offer" : "offers"}` : ""}${snoozed ? ` · ${snoozed} snoozed` : ""}`;
  return th.bold(cell(left, width).trimEnd());
}

/** The cells of one session's row; STATUS is `statusW` wide (Infinity: not cut). */
export function rowCells(
  s: Session,
  keys: readonly ColumnKey[],
  statusW: number,
  o: { now: number; pending: number; home?: string | undefined; ctx?: "percent" | "tokens" | undefined; ctxWindow?: Readonly<Record<string, number>> | undefined; widths?: ColumnWidths | undefined; sub?: number | undefined; tree?: RowTree | undefined },
): string[] {
  // What a hidden column would show goes at the start of STATUS, so nothing is lost.
  const marks = [
    !keys.includes("msg") && o.pending ? `✉${o.pending}` : "",
    !keys.includes("auto") && s.autopilot && s.autopilot !== "nudge" ? s.autopilot : "",
    !keys.includes("kind") && s.bgId ? "bg" : "",
    !keys.includes("labels") && s.labels?.length ? `[${s.labels.join(", ")}]` : "",
  ].filter(Boolean);
  // RL-62 REQ-62-25, 26: `↳ of <parent>` first, `folds away in 9m` last. Review r1 S-3: on a child lifted out
  // because it needs you, what it needs comes first and `↳ of <parent>` after it.
  const status = [...marks, detail(s, o.now)].join(" ");
  const text = (o.tree?.markLast ? [status, o.tree.mark, o.tree.away] : [o.tree?.mark, status, o.tree?.away]).filter(Boolean).join(" · ");
  const input = { now: o.now, pending: o.pending, detail: text, home: o.home, repoShown: keys.includes("repo"), ctx: o.ctx, ctxWindow: o.ctxWindow, sub: o.sub };
  return keys.map((k) => {
    const col = COLUMNS[k];
    if (k === "status") return statusW === Infinity ? col.cell(s, input) : cell(col.cell(s, input), statusW);
    const w = o.widths?.[k] ?? col.width;
    if (k === "age") return cell(age(since(s, o.now)), w, true);
    // RL-62 REQ-62-25 (C-13): the tree is inside the NAME cell; the cursor and icon columns do not move.
    if (k === "name" && o.tree?.prefix) return cell(o.tree.prefix + col.cell(s, input), w);
    return cell(col.cell(s, input), w, col.right, k === "dir");
  });
}

/** RL-62 REQ-62-25, 26: what the tree adds to a row: the NAME prefix, the STATUS start and end (tree.ts). */
export interface RowTree {
  prefix: string;
  mark: string;
  away: string;
  /** Review r1 S-3: `↳ of <parent>` after the status (a child lifted because it needs you: what it needs comes first). */
  markLast?: boolean | undefined;
}

/** RL-62: the RowTree of a session row of the tree, at `now`, with ASCII glyphs or not. */
export function rowTree(r: SessionRow, now: number, ascii: boolean, narrow = false): RowTree {
  return { prefix: treePrefix(r, ascii, narrow), mark: treeMark(r), away: foldsAway(r, now), ...(r.lift === "attention" ? { markLast: true } : {}) };
}

/** The widest STATUS of `mesh ls --columns` when other columns follow it. */
export const TABLE_STATUS_MAX = 60;

/** `mesh ls --columns`: a header and one line per session, STATUS cut at TABLE_STATUS_MAX only when other columns follow it. */
export function table(sessions: readonly Session[], messages: readonly Message[], keys: readonly ColumnKey[], o: { now: number; home?: string | undefined }): string[] {
  const pending = new Map<string, number>();
  for (const m of messages) if (messageStage(m) === "waiting") pending.set(m.sid, (pending.get(m.sid) ?? 0) + 1);
  const subs = subCounts(sessions);
  const rows = ordered(sessions).map((s) => rowCells(s, keys, Infinity, { now: o.now, pending: pending.get(s.sid) ?? 0, home: o.home, sub: subs.get(s.sid) }));
  const si = keys.indexOf("status");
  // STATUS is cut at TABLE_STATUS_MAX when other columns follow it, so they stay in line.
  const statusW = Math.min(TABLE_STATUS_MAX, Math.max(COLUMNS.status.header.length, ...rows.map((r) => [...(r[si] ?? "")].length)));
  const pad = (r: string[]) => r.map((c, i) => (i === si && i < r.length - 1 ? cell(c, statusW) : c)).join("  ").trimEnd();
  const head = keys.map((k) => (k === "status" ? COLUMNS.status.header : cell(COLUMNS[k].header, COLUMNS[k].width, COLUMNS[k].right)));
  return [pad(head), ...rows.map(pad)];
}

/** The row indent: the cursor mark, a space, the group icon, a space. */
const INDENT = 4;

const C = { reset: "\x1b[0m", bold: "\x1b[1m", dim: "\x1b[2m", inverse: "\x1b[7m", yellow: "\x1b[33m", green: "\x1b[32m", red: "\x1b[31m" };

/** RL-59 T1: the theme of a view that did not bring one: 16 colours, or none. */
const THEMES = { on: createTheme({}, { depth: "16", ascii: false }), off: createTheme({}, { depth: "none", ascii: false }) };
export function themeOf(v: { theme?: Theme | undefined; color: boolean }): Theme {
  return v.theme ?? (v.color ? THEMES.on : THEMES.off);
}

/** RL-59 T1: the state icon of each group (theme.ts). */
export const GROUP_ICON: Record<Group, IconName | undefined> = { AIDE: "aide", "NEEDS YOU": "needsYou", WORKING: "working", "STALLED / QUIET": "stalled", IDLE: "idle", ENDED: undefined };

/** RL-59 T1: columns drawn dim (metadata); NAME, STATUS and the counters keep the text colour, CTX its own. */
const PLAIN_COLUMNS: ReadonlySet<ColumnKey> = new Set(["name", "status", "ctx", "msg", "shells"]);

/** RL-59 T1: a session matches the find text: in its name, repo (or folder), step or a label; case-insensitive. */
export function findMatch(s: Session, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const fields = [s.name, s.repo?.name, sessionLabel(s), s.step, ...(s.labels ?? [])];
  return fields.some((f) => f !== undefined && f.toLowerCase().includes(q));
}

/** RL-59 T1: the sessions the find text leaves (all of them with no find). */
export function findFilter(sessions: readonly Session[], query: string | undefined): Session[] {
  return query?.trim() ? sessions.filter((s) => findMatch(s, query)) : [...sessions];
}

/** RL-59 T1: the part of a scrolled list that shows. Markers (`↑ N more`, `↓ N more`) take one line each. */
export interface ViewportResult {
  /** The first item shown. */
  top: number;
  /** Items shown (markers not counted). */
  shown: number;
  /** Items above and below the shown ones (0: no marker). */
  above: number;
  below: number;
}

/**
 * RL-59 T1 (v2 M5): the viewport of a list of `total` items in `room` lines that keeps item `cursor` in view,
 * moving as little as it can from `prevTop` (so the list does not jump on every key). `lead`: items above the
 * cursor to show with it when the list scrolls up (its group head). Pure.
 */
export function viewport(total: number, cursor: number, room: number, prevTop = 0, lead = 0): ViewportResult {
  if (room <= 0 || total <= 0) return { top: 0, shown: 0, above: 0, below: Math.max(0, total) };
  if (total <= room) return { top: 0, shown: total, above: 0, below: 0 };
  const c = Math.min(Math.max(0, cursor), total - 1);
  if (room < 3) {
    const shown = Math.min(room, total - c);
    return { top: c, shown, above: c, below: total - c - shown };
  }
  const fit = (top: number) => {
    let shown = room - (top > 0 ? 1 : 0);
    if (top + shown < total) shown -= 1;
    return Math.max(1, shown);
  };
  let top = Math.min(Math.max(0, prevTop), total - 1);
  for (let i = 0; i < 8; i++) {
    let changed = false;
    if (c < top) {
      top = Math.max(0, c - lead);
      changed = true;
    }
    const shown = fit(top);
    if (c >= top + shown) {
      top = c - shown + 1;
      changed = true;
    }
    // No empty lines under the end of a scrolled list.
    if (top > 0 && total - top < room - 1) {
      top = Math.max(0, total - (room - 1));
      changed = true;
    }
    if (!changed) break;
  }
  const shown = Math.min(fit(top), total - top);
  return { top, shown, above: top, below: total - top - shown };
}

/** RL-59 T1: one hint of the hint line; lower `p` is kept first when the line is too narrow. */
interface Hint {
  t: string;
  p: number;
}

/** RL-59 T1: the end of every hint line; never dropped. */
export const HINT_TAIL = "? keys · q quit";

/**
 * RL-59 T1: the hint line at a width: the hints that fit, by priority, in their order, then `? keys · q quit`
 * (never dropped). RL-62 REQ-62-35: widths count the ambiguous glyphs (`⏎`, arrows) as 2. Pure.
 */
export function hintLine(hints: readonly Hint[], width: number): string {
  const sep = " · ";
  let used = guardWidth(HINT_TAIL);
  const keep = new Set<Hint>();
  for (const h of [...hints].sort((a, b) => a.p - b.p)) {
    const w = guardWidth(h.t) + sep.length;
    if (used + w > width) continue;
    used += w;
    keep.add(h);
  }
  return [...hints.filter((h) => keep.has(h)).map((h) => h.t), HINT_TAIL].join(sep);
}

/**
 * RL-62 REQ-62-5: what the row under the cursor is, for its hint line (§3.3): a live session, a parent (unfolded or
 * folded), a running child, a child out of its tree (its parent ended, or an unverified link), an ended session, a
 * FOR YOU item, a debrief row.
 */
export type HintContext = "session" | "parent-open" | "parent-folded" | "child" | "child-loose" | "ended" | "item" | "debrief" | "more";

/** RL-62 REQ-62-5: `N new` shows on the session hint lines from this width. */
export const HINT_NEW_MIN = 120;

/**
 * RL-62 REQ-62-5 (§3.3): one short hint line per context: only what the row under the cursor does now, then `i`, `/`,
 * `?`, `q`. Everything else is in `?` (REQ-62-6). The prefixes (`Esc clears find`, `x kill`, `U upgrade`,
 * `l log in`) come first, each only when it applies. No decision key (`y`) on a closed row (C-9); no `t`: the aide
 * line says `t asks`.
 */
export function listHints(v: Pick<View, "killKey" | "upgradeKey" | "loginKey" | "find" | "onItem" | "row"> & { width?: number | undefined }): Hint[] {
  const row: HintContext = v.row ?? (v.onItem ? "item" : "session");
  const live = row === "session" || row === "parent-open" || row === "parent-folded";
  const h: (Hint | false | undefined)[] = [
    v.find !== undefined && { t: "Esc clears find", p: 0 },
    v.killKey && { t: "x kill", p: 0 },
    v.upgradeKey && { t: "U upgrade", p: 0 },
    v.loginKey && { t: `${LOGIN_KEY} log in`, p: 0 },
    live && { t: "⏎ jump", p: 1 },
    row === "parent-open" && { t: "← fold", p: 3 },
    row === "parent-folded" && { t: "→ unfold", p: 3 },
    live && { t: "s say", p: 2 },
    row === "child" && { t: "⏎ jump to its parent", p: 1 },
    row === "child-loose" && { t: "⏎ jump", p: 1 },
    row === "ended" && { t: "⏎ how to resume", p: 1 },
    row === "more" && { t: "→ show all", p: 1 },
    row === "more" && { t: "← fold", p: 3 },
    (row === "item" || row === "debrief") && { t: "⏎ open", p: 1 },
    (row === "item" || row === "debrief") && { t: "z snooze 1h", p: 2 },
    row === "debrief" && { t: "b next debrief", p: 3 },
    { t: "i next", p: 4 },
    row !== "debrief" && { t: "/ find", p: 5 },
    live && (v.width === undefined || v.width >= HINT_NEW_MIN) && { t: "N new", p: 6 },
  ];
  return h.filter((x): x is Hint => !!x);
}

/** RL-59 T1: what renderList gives back besides the lines. */
export interface ListFrame {
  lines: string[];
  /** The viewport's first item, for the next frame (`View.top`). */
  top: number;
  /** The session of each screen line (mouse); undefined on other lines. */
  sidAt: (string | undefined)[];
  /** The sessions in display order after the find (the cursor's order). */
  order: Session[];
}

type Item =
  | { k: "gap" }
  | { k: "colhead" }
  | { k: "head"; g: Group; tg: TreeGroup }
  | { k: "row"; s: Session; g: Group; r: SessionRow }
  | { k: "more"; r: Extract<TreeRow, { k: "more" }> }
  | { k: "fyhead"; n: number; older: number; offers: number }
  | { k: "fy"; r: ForYouRow }
  | { k: "open"; line: string };

/** A rule line of exactly `width` columns: `─ left ───── right ─` (RL-59 T4; RL-62: the DEBRIEFS pane's rule too). */
export function ruleLine(left: string, right: string, width: number, th: Theme): string {
  const r = th.glyph("rule");
  const l = left ? `${r} ${left} ` : "";
  const rt = right ? ` ${right} ${r}` : "";
  const lw = textWidth(l);
  const rw = textWidth(rt);
  if (lw + rw + 1 > width) {
    // The right part goes first, then the left is cut.
    if (lw + 1 > width) return th.fg("rule", cell(l, width));
    const fill = width - lw;
    return `${th.fg("rule", r)}${th.bold(l.slice(r.length))}${th.fg("rule", r.repeat(Math.max(0, fill)))}`;
  }
  const fill = width - lw - rw;
  return `${l ? th.fg("rule", r) + th.bold(l.slice(r.length)) : ""}${th.fg("rule", r.repeat(fill))}${rt ? th.dim(rt.slice(0, -r.length)) + th.fg("rule", r) : ""}`;
}

export function render(v: View): string[] {
  return renderList(v).lines;
}

/**
 * The session list (RL-59 T1: a viewport that follows the cursor, rows built only for the lines that show,
 * theme colours, CTX percent, the find, a hint line that keeps `?` and `q`). Exactly `height` lines.
 *
 * RL-62 F1: three sections. FOR YOU (its own head and row shape), then SESSIONS: the column header is the first line
 * of the sessions (REQ-62-1), sticky as the viewport's first line while the viewport starts below it, before the
 * `↑ N more lines` marker. F5: the DEBRIEFS pane is fixed at the bottom of the list (REQ-62-12, 13); the empty rows
 * of a short list go above its rule line.
 */
export function renderList(v: View): ListFrame {
  const th = themeOf(v);
  const lines: string[] = [];
  const sidAt: (string | undefined)[] = [];
  if (!v.bare) lines.push(listHeadLine(v));

  const pendingBySid = new Map<string, number>();
  for (const m of v.messages) if (messageStage(m) === "waiting") pendingBySid.set(m.sid, (pendingBySid.get(m.sid) ?? 0) + 1);
  const all = ordered(v.sessions);
  const list = v.find !== undefined ? all.filter((s) => findMatch(s, v.find ?? "")) : all;
  // RL-62 REQ-62-25, 26: the sessions as a tree (children under their parent, in its group).
  const tree = listTree(v);
  if (!v.bare || v.find !== undefined) lines.push(v.find !== undefined ? th.fg("accent", fit(`  / ${v.find} · ${list.length} of ${all.length} · Esc or ← clears`, v.width).trimEnd()) : "");
  // RL-59 T3: the FOR YOU rows the find shows (the first group).
  const fy = v.forYou ? findForYou(v.forYou, v.find) : [];
  if (all.length === 0) lines.push("  No Claude Code sessions yet. Start one with `claude` or `mesh run <repo>`.");
  else if (list.length === 0) lines.push(fit(`  No session matches "${v.find ?? ""}" (name, repo, step, label).`, v.width).trimEnd());
  const { keys, widths } = listColumns(v);
  const statusW = widths.status ?? 0;
  const colHead = th.dim(fit(`${" ".repeat(INDENT)}${headerCells(keys, widths)}`, v.width).trimEnd());

  // The items of the scrolled part: group heads, rows, a gap between groups. Cheap: no cell is built here.
  const items: Item[] = [];
  let cursor = -1;
  let lead = 0;
  if (fy.length) {
    items.push({ k: "fyhead", ...forYouCount(fy), offers: fy.filter((r) => r.kind === "offer").length });
    for (const r of fy) {
      if (r.key === v.selected) cursor = items.length;
      items.push({ k: "fy", r });
      if (r.key === v.openKey && v.openLines?.length) {
        // An open item: the cursor goes to its last line, so all of it shows; scrolling up keeps its row.
        for (const line of v.openLines) items.push({ k: "open", line });
        if (r.key === v.selected) {
          lead = v.openLines.length + (cursor > 0 && items[cursor - 1]?.k === "fyhead" ? 1 : 0);
          cursor = items.length - 1;
        }
      }
    }
    if (list.length) items.push({ k: "gap" });
  }
  // RL-62 REQ-62-1: the column header is the first line of the SESSIONS section, never above FOR YOU.
  const colIdx = list.length ? items.length : -1;
  if (list.length) items.push({ k: "colhead" });
  tree.forEach((tg, gi) => {
    if (gi > 0) items.push({ k: "gap" });
    items.push({ k: "head", g: tg.group, tg });
    for (const r of tg.rows) {
      if (treeKey(r) === v.selected) cursor = items.length;
      items.push(r.k === "session" ? { k: "row", s: r.s, g: tg.group, r } : { k: "more", r });
    }
  });

  // RL-59 T4: the bottom lines (notices, aide line, hints) in listChrome; none in a bare list.
  const chrome = v.bare ? [] : listChrome(v);
  // RL-62 REQ-62-12, 13: the DEBRIEFS pane, fixed at the bottom of the list.
  const pane = paneLines({
    rows: v.debriefRows ?? [],
    selected: v.selected,
    width: v.width,
    now: v.now,
    cap: v.paneCap ?? paneCap(v.height),
    short: v.paneShort ?? v.height < PANE_FULL_MIN,
    openKey: v.openKey,
    openLines: v.openLines,
    rule: (l, r, w) => ruleLine(l, r, w, th),
    th,
  });
  const room = Math.max(0, v.height - chrome.length - lines.length - pane.lines.length);
  // The cursor is in the pane (or nowhere in the list): the list keeps its place.
  const onList = cursor >= 0;
  if (!onList) cursor = Math.min(Math.max(0, v.top ?? 0), Math.max(0, items.length - 1));
  if (!lead && onList) lead = cursor > 0 && (items[cursor - 1]?.k === "head" || items[cursor - 1]?.k === "fyhead") ? 1 : 0;
  // A group head right under the column header: scrolling up shows the header too.
  if (onList && lead && items[cursor - lead - 1]?.k === "colhead") lead++;
  let vp = viewport(items.length, cursor, room, v.top ?? 0, lead);
  // RL-62 REQ-62-1: sticky column header: when the viewport starts below it, it is the viewport's first line.
  let sticky = false;
  if (colIdx >= 0 && vp.top > colIdx && room > 2) {
    vp = viewport(items.length, cursor, room - 1, v.top ?? 0, lead);
    sticky = vp.top > colIdx;
  }
  for (let i = 0; i < lines.length; i++) sidAt.push(undefined);
  if (sticky) {
    lines.push(colHead);
    sidAt.push(undefined);
  }
  if (vp.above > 0) {
    lines.push(th.dim(`  ↑ ${vp.above} more ${vp.above === 1 ? "line" : "lines"}`));
    sidAt.push(undefined);
  }
  const rowOpts = { now: v.now, home: v.home, ctx: v.ctx ?? "percent", ctxWindow: v.ctxWindow, widths };
  const subs = keys.includes("sub") ? subCounts(v.sessions) : undefined;
  for (let i = vp.top; i < vp.top + vp.shown; i++) {
    const it = items[i] as Item;
    if (it.k === "gap") lines.push("");
    else if (it.k === "colhead") lines.push(colHead);
    else if (it.k === "fyhead") lines.push(forYouHead(it.n, v.snoozed ?? 0, v.width, th, it.older, it.offers));
    else if (it.k === "fy") lines.push(forYouLine(it.r, it.r.key === v.selected, v, th, forYouNameWidth(fy)));
    else if (it.k === "open") lines.push(fit(it.line, v.width).trimEnd());
    else if (it.k === "head") {
      // RL-62 REQ-62-25: `(n)` counts the group's top-level rows, `· k sub-sessions` the children under them.
      const unreadN = it.g === "IDLE" && v.unread?.size ? it.tg.rows.filter((r) => r.k === "session" && v.unread?.has(r.s.sid) && groupOf(r.s) === "IDLE").length : 0;
      const label = `${it.g === "NEEDS YOU" ? "NEEDS YOU · SESSIONS" : it.g} ${groupCount(it.tg)}${unreadN ? ` · ${unreadN} unread` : ""}`;
      lines.push(it.g === "AIDE" ? th.bold(label) : it.g === "NEEDS YOU" ? th.fg("warn", label) : it.g === "STALLED / QUIET" ? th.fg("bad", label) : th.dim(label));
    } else if (it.k === "more") lines.push(moreRow(it.r, moreKey(it.r.parent.sid) === v.selected, widths.name ?? COLUMNS.name.width, v.width, th));
    else {
      // RL-62 REQ-62-25: a child's own state icon (it may be IDLE or ended under a WORKING parent).
      const g = it.r.depth === 1 ? groupOf(it.s) : it.g;
      lines.push(sessionRow(it.s, g, it.s.sid === v.selected, keys, statusW, { ...rowOpts, pending: pendingBySid.get(it.s.sid) ?? 0, sub: subs?.get(it.s.sid), unread: g === "IDLE" && v.unread?.has(it.s.sid) === true, tree: rowTree(it.r, v.now, th.ascii, v.width < TREE_NARROW_W) }, v.width, th));
    }
    sidAt.push(it.k === "row" ? it.s.sid : it.k === "fy" ? it.r.key : it.k === "more" ? moreKey(it.r.parent.sid) : undefined);
  }
  if (vp.below > 0) {
    lines.push(th.dim(`  ↓ ${vp.below} more ${vp.below === 1 ? "line" : "lines"} (j / ↓ scrolls)`));
    sidAt.push(undefined);
  }
  const bodyRoom = v.height - chrome.length - pane.lines.length;
  const body = lines.slice(0, Math.max(0, bodyRoom));
  const bodySids = sidAt.slice(0, body.length);
  // The pane is fixed: the empty rows of a short list go above its rule line.
  while (body.length < bodyRoom) {
    body.push("");
    bodySids.push(undefined);
  }
  const order = treeRows(tree).flatMap((r) => (r.k === "session" ? [r.s] : []));
  return { lines: [...body, ...pane.lines, ...chrome].slice(0, Math.max(0, v.height)), top: vp.top, sidAt: [...bodySids, ...pane.keys].slice(0, Math.max(0, v.height - chrome.length)), order };
}

/** RL-62 REQ-62-25: the `… k more` row: no icon, the text in the NAME cell after its `  └ ` prefix, dim. */
function moreRow(r: Extract<TreeRow, { k: "more" }>, selected: boolean, nameW: number, width: number, th: Theme): string {
  const mark = selected ? th.glyph("cursor") : " ";
  const text = `${treePrefix(r, th.ascii, width < TREE_NARROW_W)}${moreText(r)}`;
  const plain = cell(`${mark}   ${cell(text, Math.max(nameW, textWidth(text)))}  → shows them`, width);
  return selected ? th.selected(plain, width) : th.dim(plain);
}

/** RL-62 REQ-62-8: the header's counters, each thing counted once (v2 M6). */
export interface HeadCounts {
  needs: number;
  /** FOR YOU rows that are neither offers nor debriefs (a fold row counts its items; an overdue notice is an item). */
  forYou: number;
  offers: number;
  debriefs: number;
}

/** RL-62 REQ-62-8: the counters of the list's header. */
export function headCounts(v: Pick<View, "sessions" | "forYou" | "offers" | "debriefs">): HeadCounts {
  const needs = v.sessions.filter((s) => s.state === "needs_you").length;
  let forYou = 0;
  let offers = 0;
  let debriefRows = 0;
  for (const r of v.forYou ?? []) {
    if (r.kind === "offer") offers++;
    else if (r.kind === "debrief") debriefRows++;
    else forYou += r.older ?? 1;
  }
  if (v.forYou === undefined) offers = v.offers ?? 0;
  return { needs, forYou, offers, debriefs: v.debriefs ?? debriefRows };
}

/** RL-62 REQ-62-8: the counters keep their words from this width; under it, the numbers stay and the words go. */
export const HEAD_WORDS_MIN = 100;

/**
 * RL-62 REQ-62-8 (§3.4): the list's header line: `mesh 0.1.83 · dev01 · needs you (1) · for you (2) · offers (0) ·
 * debriefs (4)`; under 100 columns `! 1 · for you 2 · offers 0 · debriefs 4`. A zero is dim, `needs you` above 0
 * in the warn colour. At the right, the aide state (`v.aide`), only when the aide line is hidden (the TUI passes
 * none while it shows). `aide N` is gone (O5).
 */
export function listHeadLine(v: View): string {
  const th = themeOf(v);
  const c = headCounts(v);
  const words = v.width >= HEAD_WORDS_MIN;
  const parts: [string, number][] = [
    [words ? `needs you (${c.needs})` : `! ${c.needs}`, c.needs],
    [words ? `decide (${c.forYou})` : `decide ${c.forYou}`, c.forYou],
    [words ? `offers (${c.offers})` : `offers ${c.offers}`, c.offers],
    [words ? `debriefs (${c.debriefs})` : `debriefs ${c.debriefs}`, c.debriefs],
  ];
  const plainLeft = [v.header, ...parts.map(([t]) => t)].join(" · ");
  const right = v.aide?.text ?? "";
  const leftW = guardWidth(plainLeft);
  if (leftW > v.width) return th.bold(guardFit(plainLeft, v.width));
  const sep = th.dim(" · ");
  const left = [th.bold(v.header), ...parts.map(([t, n], i) => (n === 0 ? th.dim(t) : i === 0 ? th.fg("warn", t) : t))].join(sep);
  const gap = v.width - leftW - guardWidth(right);
  if (!right || gap < 2) return left;
  return `${left}${" ".repeat(gap)}${v.aide?.dim ? th.dim(right) : right}`;
}

/**
 * RL-59 T4: the bottom lines of the session list in every layout: the notices (or one empty line), the aide line,
 * then the hints (or the prompt, or a confirm), failed deliveries and the status.
 */
export function listChrome(v: View): string[] {
  const th = themeOf(v);
  const footer: string[] = [];
  if (v.input) {
    footer.push(th.bold(promptLine(v.input.label, v.input.value, v.width)));
    if (v.inputHint !== undefined) footer.push(th.dim(guardFit(fit(v.inputHint, v.width), v.width)));
  } else if (v.confirm) footer.push(th.bold(guardFit(fit(v.confirm, v.width), v.width)));
  // Cut to the width: a wrapped hint line scrolls the title off the screen (RL-62 REQ-62-35: ambiguous glyphs as 2).
  else footer.push(th.dim(v.hints !== undefined ? guardFit(fit(v.hints, v.width).trimEnd(), v.width) : hintLine(listHints(v), v.width)));
  // RL-59 T3: with FOR YOU, an undelivered message is a FOR YOU row instead of this line.
  const failedDeliveries = v.forYou !== undefined ? [] : v.messages.filter((m) => messageStage(m) === "failed delivery");
  if (failedDeliveries.length) footer.push(th.fg("bad", fit(`${failedDeliveries.length} message(s) could not be delivered: ${failedDeliveries.map((m) => m.error ?? "?").slice(0, 2).join("; ")}`, v.width)));
  if (v.status) footer.push(guardFit(fit(v.status, v.width), v.width));
  return [...noticeSlot(v).map((l) => guardFit(l, v.width)), ...(v.aideLine !== undefined ? [guardFit(v.aideLine, v.width)] : []), ...footer];
}

/** RL-59 T1: one session row: cursor mark, state icon, cells; metadata dim, CTX coloured; the selected row tinted. */
function sessionRow(
  s: Session,
  g: Group,
  selected: boolean,
  keys: readonly ColumnKey[],
  statusW: number,
  o: { now: number; pending: number; home?: string | undefined; ctx: "percent" | "tokens"; ctxWindow?: Readonly<Record<string, number>> | undefined; unread?: boolean; widths?: ColumnWidths | undefined; sub?: number | undefined; tree?: RowTree | undefined },
  width: number,
  th: Theme,
): string {
  const cells = rowCells(s, keys, statusW, o);
  const icon: IconName | undefined = o.unread ? "unread" : GROUP_ICON[g];
  const mark = selected ? th.glyph("cursor") : " ";
  const glyph = icon ? th.glyph(icon) : th.glyph("dot");
  const plain = `${mark} ${glyph} ${cells.join("  ")}`;
  const w = textWidth(plain);
  // The last guard: a row never passes the width (a terminal too narrow for NAME, STATUS and AGE).
  if (w > width) return selected ? th.selected(fit(plain, width), width) : fit(plain, width);
  const pct = keys.includes("ctx") ? ctxPercent(s, o.ctxWindow) : undefined;
  const coloured = cells.map((c, i) => {
    const k = keys[i] as ColumnKey;
    if (k === "ctx") return pct === undefined ? th.dim(c) : th.ctx(pct, c);
    return PLAIN_COLUMNS.has(k) ? c : th.dim(c);
  });
  const line = `${selected ? th.fg("accent", mark) : mark} ${icon ? th.icon(icon) : th.dim(glyph)} ${coloured.join("  ")}${" ".repeat(width - w)}`;
  return selected ? th.selected(line, width) : line;
}

/** The `c` panel: every column with a mark, the cursor on one; a preview header of the choice. */
export function renderPicker(p: Picker, v: { width: number; height: number; header: string; color: boolean; status?: string | undefined }): string[] {
  const paint = (code: string, t: string) => (v.color ? `${code}${t}${C.reset}` : t);
  const head: string[] = [paint(C.bold, fit(v.header, v.width)), "", paint(C.bold, "COLUMNS")];
  const shown = p.order.filter((k) => p.on.has(k) || k === "status");
  const tail = ["", paint(C.dim, fit(`  shown: ${shown.join(",")}`, v.width))];
  const footer = [paint(C.dim, fit(PICKER_FOOTER, v.width)), ...(v.status ? [fit(v.status, v.width)] : [])];
  const room = v.height - footer.length;
  // The rows scroll so the cursor stays in view.
  const rowsRoom = Math.max(1, room - head.length - tail.length);
  const first = Math.min(Math.max(0, p.cursor - rowsRoom + 1), Math.max(0, p.order.length - rowsRoom));
  const rows = p.order.slice(first, first + rowsRoom).map((k, j) => {
    const col = COLUMNS[k];
    const on = p.on.has(k) || k === "status";
    const row = fit(`  ${on ? "[x]" : "[ ]"} ${col.header.padEnd(8)} ${col.width ? String(col.width).padStart(2) : " *"}  ${col.about}`, v.width);
    // RL-59 T1: the cursor row is tinted and marked, not inverse.
    return first + j === p.cursor ? themeOf(v).selected(`${themeOf(v).glyph("cursor")}${row.slice(1)}`, v.width) : row;
  });
  const lines = [...head, ...rows, ...tail];
  const body = lines.length > room ? lines.slice(0, room) : lines;
  while (body.length < room) body.push("");
  return [...body, ...footer];
}

// ---------------------------------------------------------------------------------------------
// RL-33: the update notice

/** Colour unless `NO_COLOR` is set to a non-empty value or `TERM` is `dumb`. */
export function useColor(env: Record<string, string | undefined>): boolean {
  return !env.NO_COLOR && env.TERM !== "dumb";
}

/** What the notice is built from. */
export interface NoticeInput {
  /** This terminal UI's own version. */
  version: string;
  /** The daemon's version (`status.version`; absent from daemons older than 0.1.51). */
  daemon?: string | undefined;
  /** `status.update`. */
  update?: UpdateInfo | undefined;
  /** The notice's name for this install's kind when it does not upgrade itself (`installKindLabel`). */
  manual?: string | undefined;
}

export type NoticeCase =
  | { kind: "window-behind"; daemon: string }
  | { kind: "daemon-behind"; daemon: string }
  | { kind: "available"; target: string }
  | { kind: "manual"; target: string; label: string }
  | { kind: "held"; latest: string; hubVersion?: string | undefined };

/** Which notice applies (plan section 3); the first match wins. A daemon with no version gives none. */
export function noticeCase(n: NoticeInput): NoticeCase | undefined {
  if (n.daemon === undefined) return undefined;
  const d = compareSemver(n.daemon, n.version);
  if (d === 1) return { kind: "window-behind", daemon: n.daemon };
  if (d === -1) return { kind: "daemon-behind", daemon: n.daemon };
  const u = n.update;
  if (u?.target !== undefined && compareSemver(u.target, n.version) === 1) {
    return n.manual === undefined ? { kind: "available", target: u.target } : { kind: "manual", target: u.target, label: n.manual };
  }
  if (u?.held === "hub" && compareSemver(u.latest, n.version) === 1) return { kind: "held", latest: u.latest, hubVersion: u.hubVersion };
  return undefined;
}

/** Below this width the notice takes its short form. */
export const NOTICE_FULL_WIDTH = 70;
/** Below this height there is no notice: sessions come first. */
export const NOTICE_MIN_HEIGHT = 8;

/** The notice's text at a width, without colour (cut with `clip` when even the short form is too long). */
export function noticeText(c: NoticeCase, n: NoticeInput, width: number): string {
  const full = width >= NOTICE_FULL_WIDTH;
  switch (c.kind) {
    case "window-behind":
      return clip(full ? `▲ this window runs ${n.version}, mesh is ${c.daemon} · Ctrl+R reloads it` : `▲ mesh is ${c.daemon} · Ctrl+R reload`, width);
    case "daemon-behind":
      return clip(full ? `▲ the daemon runs ${c.daemon}, this mesh is ${n.version} · Ctrl+R restarts it` : `▲ daemon on ${c.daemon} · Ctrl+R restart`, width);
    case "available":
      return clip(full ? `▲ mesh ${c.target} is available (this is ${n.version}) · Ctrl+R upgrades and restarts mesh` : `▲ mesh ${c.target} available · Ctrl+R upgrade`, width);
    case "manual":
      return clip(full ? `▲ mesh ${c.target} is available (this is ${n.version}) · this install does not upgrade itself (${c.label})` : `▲ mesh ${c.target} available`, width);
    case "held":
      return clip(full ? `mesh ${c.latest} is available · it waits for your hub (${c.hubVersion ?? "version unknown"}) to be upgraded` : `mesh ${c.latest} waits for your hub`, width);
  }
}

/**
 * The update notice line (RL-33, plan section 3), or undefined when there is none. Green, bold where
 * Ctrl+R acts; the held state dim. Without colour the same text (the `▲` keeps it findable).
 */
export function updateNotice(n: NoticeInput, width: number, color: boolean): string | undefined {
  const c = noticeCase(n);
  if (!c) return undefined;
  // RL-62 REQ-62-35: `▲` counts 2 where ambiguous glyphs are wide.
  const raw = noticeText(c, n, width);
  const text = clip(raw, width - (guardWidth(raw) - textWidth(raw)));
  if (!text || !color) return text || undefined;
  const code = c.kind === "held" ? C.dim : c.kind === "manual" ? C.green : `${C.green}${C.bold}`;
  return `${code}${text}${C.reset}`;
}

// ---------------------------------------------------------------------------------------------
// RL-57: the older-Claude notice

/** RL-57 REQ-V-7: the live sessions that run an older Claude Code than the one installed (`claudeOutdated`). */
export function outdatedCount(sessions: readonly Session[]): number {
  return sessions.filter((s) => s.state !== "ended" && s.claudeOutdated === true).length;
}

/**
 * RL-57 REQ-V-7 (plan §4.2): `▲ 3 sessions run an older Claude Code (2.1.352 is installed): U restarts
 * the selected one`, or undefined when no session is outdated. Short form under NOTICE_FULL_WIDTH;
 * green with colour, like the update notice.
 */
export function claudeNotice(outdated: number, installed: string | undefined, width: number, color: boolean): string | undefined {
  if (outdated < 1) return undefined;
  const full = width >= NOTICE_FULL_WIDTH;
  const who = outdated === 1 ? "1 session runs" : `${outdated} sessions run`;
  const long = full ? `▲ ${who} an older Claude Code${installed ? ` (${installed} is installed)` : ""}: U restarts the selected one` : `▲ ${outdated} on an older Claude · U upgrade`;
  // RL-62 REQ-62-35: `▲` counts 2 where ambiguous glyphs are wide.
  const text = clip(long, width - (guardWidth(long) - textWidth(long)));
  if (!text) return undefined;
  return color ? `${C.green}${text}${C.reset}` : text;
}

/** The notices a view can show (RL-45: `aideNotice`, the aide's answer notice; RL-57: `claudeNotice`). */
interface Notices {
  height: number;
  notice?: string | undefined;
  login?: string | undefined;
  aideNotice?: string | undefined;
  claudeNotice?: string | undefined;
  /** RL-62 REQ-62-32: the tmux escape-time notice (shown for 20 s). */
  tmuxNotice?: string | undefined;
  /** RL-67 REQ-DP-16: the lines of the open dispatches, oldest first; the session list only. */
  dispatches?: readonly string[] | undefined;
}

/** The notices a view shows, login first, then update, then the older-Claude one, then the aide's, then tmux's: none under NOTICE_MIN_HEIGHT rows. */
function noticeLines(v: Notices): string[] {
  if (v.height < NOTICE_MIN_HEIGHT) return [];
  // RL-67 REQ-DP-16: one line per open dispatch, the newest three.
  const all = v.dispatches ?? [];
  const more = all.length > 3 ? [`+${all.length - 3} older dispatches`] : [];
  return [v.login, v.notice, v.claudeNotice, v.aideNotice, v.tmuxNotice, ...more, ...all.slice(-3)].filter((l): l is string => !!l);
}

/** The lines between a list and its hints: the notices, or one empty line. */
function noticeSlot(v: Notices): string[] {
  const n = noticeLines(v);
  return n.length ? n : [""];
}

// ---------------------------------------------------------------------------------------------
// The login notice: the daemon is not logged in to its hub

/** The key that logs in again from the terminal UI (`L` is labels; Ctrl+L is a terminal's redraw). */
export const LOGIN_KEY = "l";

/** What the login notice is built from: `GET /local/status` and this terminal's MESH_HUB. */
export interface LoginInput {
  /** `status.hub`: ok, offline, auth-failed or not-logged-in. */
  hub: string;
  mode?: string | undefined;
  hubUrl?: string | undefined;
  loginHub?: string | undefined;
  /** MESH_HUB, the hub `mesh login` uses when nothing else names one. */
  envHub?: string | undefined;
  /** A login just succeeded for this hub and the daemon has not reported it yet. */
  pending?: string | undefined;
}

export type LoginCase = { kind: "refused"; hub: string } | { kind: "no-login"; hub: string } | { kind: "pending"; hub: string };

/**
 * Which login notice applies: the hub refused the daemon's login, or a hub is named (credentials.json
 * or MESH_HUB) but there is no login. Solo, or no hub named anywhere: none.
 */
export function loginCase(n: LoginInput): LoginCase | undefined {
  if (n.mode === "solo") return undefined;
  let c: LoginCase | undefined;
  if (n.hub === "auth-failed") {
    const hub = httpUrl(n.hubUrl) ?? httpUrl(n.envHub);
    if (hub) c = { kind: "refused", hub };
  } else if (n.hub === "not-logged-in") {
    const hub = (n.mode === "team" ? httpUrl(n.loginHub) : undefined) ?? httpUrl(n.envHub);
    if (hub) c = { kind: "no-login", hub };
  }
  const pending = httpUrl(n.pending);
  return c && pending ? { kind: "pending", hub: pending } : c;
}

/** `s` when it parses as an http(s) URL, normalised and without a trailing slash; else undefined. */
export function httpUrl(s: string | undefined): string | undefined {
  if (!s) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href.replace(/\/+$/, "") : undefined;
  } catch {
    return undefined;
  }
}

/** The host of a hub URL (from `httpUrl`). */
export function hubHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "?";
  }
}

/** The origin of a hub URL (from `httpUrl`), the form the terminal prints. */
export function hubOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "?";
  }
}

/** The login notice's text at a width, without colour. `key`: `l` logs in (else: run mesh login). */
export function loginText(c: LoginCase, width: number, key = true): string {
  const full = width >= NOTICE_FULL_WIDTH;
  const h = hubHost(c.hub);
  if (c.kind === "pending") return clip(full ? `▲ logging in to ${h}…` : "▲ logging in…", width);
  const act = key ? `${LOGIN_KEY} logs in` : "run: mesh login";
  const why = c.kind === "refused" ? " (the hub refused the login)" : "";
  return clip(full ? `▲ not logged in to ${h}${why} · ${act}` : `▲ not logged in · ${key ? `${LOGIN_KEY} log in` : "mesh login"}`, width);
}

/** The login notice line, or undefined: yellow and bold (only yellow while logging in); plain without colour. */
export function loginNotice(n: LoginInput, width: number, color: boolean, key = true): string | undefined {
  const c = loginCase(n);
  if (!c) return undefined;
  // RL-62 REQ-62-35: `▲` counts 2 where ambiguous glyphs are wide.
  const raw = loginText(c, width, key);
  const text = raw && clip(raw, width - (guardWidth(raw) - textWidth(raw)));
  if (!text || !color) return text || undefined;
  return `${c.kind === "pending" ? C.yellow : `${C.yellow}${C.bold}`}${text}${C.reset}`;
}

/**
 * The bottom lines of the offers, pulses and machines panels: notice, status, footer (or the confirm
 * line in its place). The notice comes painted and cut already, so it is not clipped again.
 */
function panelFooter(v: { width: number; height: number; status?: string | undefined; notice?: string | undefined; login?: string | undefined; aideNotice?: string | undefined; confirm?: string | undefined }, footer: string): string[] {
  return [...noticeLines(v), ...[...(v.status ? [v.status] : []), v.confirm ?? footer].map((l) => clip(l, v.width))];
}

/** The pulses and machines "loading…" frames: the same order as their panels, not padded. */
export function renderLoading(title: string, footer: string, v: { width: number; height: number; header: string; status?: string | undefined; notice?: string | undefined; login?: string | undefined; aideNotice?: string | undefined; confirm?: string | undefined }): string[] {
  return [v.header, "", title, "  loading…", ...noticeLines(v), ...(v.status ? [v.status] : []), v.confirm ?? footer];
}

export interface GoalRow {
  id: string;
  title: string;
  state: string;
  owner: string;
  done: number;
  total: number;
  holders: string[];
}

/** Shorten to `width` characters (no padding). */
function clip(text: string, width: number): string {
  if (width <= 0) return "";
  return text.length > width ? `${text.slice(0, Math.max(0, width - 1))}…` : text;
}

export const MACHINES_FOOTER = "m back to sessions · g goals · details: mesh machines";

/**
 * The My machines panel of the TUI (`m`, MM-1): the person's other machines and their sessions.
 * Exactly `height` lines; the footer is the last line and a status, when given, the one above it.
 */
export function renderMachines(fleet: FleetView, v: { width: number; height: number; header: string; status?: string | undefined; notice?: string | undefined; login?: string | undefined; aideNotice?: string | undefined; confirm?: string | undefined }): string[] {
  const lines = [v.header, "", "MY MACHINES"];
  if (fleet.machines.every((m) => m.current)) lines.push("  No other machines. Run mesh login on your other machines.");
  else for (const l of renderFleet(fleet, { skipCurrent: true }).split("\n")) lines.push(l === "" ? "" : `  ${l}`);
  const footer = panelFooter(v, MACHINES_FOOTER);
  const room = Math.max(0, v.height - footer.length);
  const body = lines.slice(0, room).map((l) => clip(l, v.width));
  while (body.length < room) body.push("");
  return [...body, ...footer].slice(-Math.max(0, v.height));
}

export const OFFERS_FOOTER = "⏎ accept · d decline · u revert · O back to sessions · details: mesh offers";

/**
 * The Assigned to you panel of the TUI (`o`, MM-3): steps offered to this machine; RL-4: then the
 * caller's debriefs and the decisions made in debriefs (selected as `decided:<step>:<fp>`). Exactly
 * `height` lines; the footer is the last line and a status, when given, the one above it.
 */
export function renderOffers(
  offers: readonly OfferView[],
  v: {
    width: number;
    height: number;
    header: string;
    now: number;
    selected?: string | undefined;
    status?: string | undefined;
    debriefs?: readonly DebriefSummary[] | undefined;
    decided?: readonly DecidedView[] | undefined;
    notice?: string | undefined;
    login?: string | undefined;
    aideNotice?: string | undefined;
    confirm?: string | undefined;
  },
): string[] {
  const sel = (id: string) => (id === v.selected ? "› " : "  ");
  const lines = [v.header, "", "ASSIGNED TO YOU"];
  if (offers.length === 0) lines.push("  No offers for this machine.");
  for (const o of offers) lines.push(`${sel(o.step)}${offerLine(o, v.now)}`);
  if (v.debriefs?.length) {
    lines.push("DEBRIEFS");
    for (const d of v.debriefs) lines.push(`${sel(d.step)}mesh debrief ${d.step}  ${d.state}  ${d.items} item(s)  "${d.title}"`);
  }
  if (v.decided?.length) {
    lines.push("DECIDED IN DEBRIEF");
    for (const e of v.decided) lines.push(`${sel(`decided:${e.step}:${e.fp}`)}${e.fp}  ${e.disposition} (was ${e.from})  ${e.step}  "${e.title}"`);
  }
  const footer = panelFooter(v, OFFERS_FOOTER);
  const room = Math.max(0, v.height - footer.length);
  const body = lines.slice(0, room).map((l) => clip(l, v.width));
  while (body.length < room) body.push("");
  return [...body, ...footer].slice(-Math.max(0, v.height));
}

/** The goals view of the TUI (`g`). */
export function renderGoals(goals: readonly GoalRow[], v: { width: number; height: number; header: string; status?: string | undefined; notice?: string | undefined; login?: string | undefined; aideNotice?: string | undefined; confirm?: string | undefined }): string[] {
  const lines = [v.header, "", "GOALS"];
  if (goals.length === 0) lines.push("  No goals. Create one: mesh goal new \"<title>\"");
  for (const g of goals) {
    const bar = g.total ? `${"█".repeat(Math.round((10 * g.done) / g.total))}${"░".repeat(10 - Math.round((10 * g.done) / g.total))}` : "          ";
    const row = `  ${g.id.padEnd(5)} ${fit(g.title, 32)}  ${g.state.replace(/_/g, " ").padEnd(17)} ${bar} ${`${g.done}/${g.total}`.padEnd(5)} ${g.holders.map((h) => `@${h}`).join(" ")}`;
    lines.push(fit(row, v.width));
  }
  const footer = [v.confirm ? fit(v.confirm, v.width) : "g back to sessions · details: mesh show <goal>", ...(v.status ? [fit(v.status, v.width)] : [])];
  const slot = noticeSlot(v);
  const room = v.height - footer.length - slot.length;
  const body = lines.slice(0, room);
  while (body.length < room) body.push("");
  return [...body, ...slot, ...footer];
}

/** RL-54: the watch view of a headless run (read-only). */
export interface WatchState {
  step: string;
  runId: string;
  state: "running" | "ended" | "unknown" | "none";
  startedAt?: number | undefined;
  /** The run's exit, once it ended (from the daemon's run file). */
  exit?: string | undefined;
  turns?: number | undefined;
  entries: { seq: number; at: number; kind: string; tool?: string | undefined; text: string }[];
  next: number;
  /** Follow the newest line; else show from `top`. */
  follow: boolean;
  top: number;
}

export const WATCH_FOOTER = "↑↓ PgUp PgDn scroll · End follow · q back · read-only: nothing you type reaches the run";

/** RL-54: the lines of activity the watch view has room for (its height less header and footer). */
export const watchRoom = (height: number, status: boolean): number => Math.max(1, height - 4 - (status ? 1 : 0));

/** RL-54: the watch view: a header, the entries in order (newest at the bottom when following), the footer. Exactly `height` lines. */
export function renderWatch(w: WatchState, v: { width: number; height: number; header: string; now: number; status?: string | undefined }): string[] {
  const state = w.state === "ended" ? `ended${w.exit ? ` (${w.exit})` : ""}` : w.state === "unknown" ? "machine offline" : w.state;
  const elapsed = w.startedAt !== undefined ? ` · ${age(Math.max(0, v.now - w.startedAt))}` : "";
  const turns = w.turns !== undefined ? ` · ${w.turns} turns` : "";
  const head = [v.header, fit(`WATCH ${w.step} · ${state}${elapsed}${turns}`, v.width), ""];
  const room = watchRoom(v.height, v.status !== undefined);
  const start = w.follow ? Math.max(0, w.entries.length - room) : Math.min(w.top, Math.max(0, w.entries.length - room));
  const body = w.entries.slice(start, start + room).map((e) => fit(`  ${activityLine(e)}`, v.width));
  if (w.entries.length === 0) body.push(w.state === "running" ? "  No activity yet." : "  No activity.");
  while (body.length < room) body.push("");
  return [...head, ...body.slice(0, room), ...(v.status ? [fit(v.status, v.width)] : []), fit(`${w.follow ? "" : "paused · "}${WATCH_FOOTER}`, v.width)];
}

export const PULSES_FOOTER = "p back to sessions · details: mesh pulse show <id> · fire now: mesh pulse fire <id>";

/** When `at` is from `now`: `in 3d`, `5m ago`, or `-`. */
function when(at: number | undefined, now: number): string {
  if (at === undefined) return "-";
  return at >= now ? `in ${age(at - now)}` : `${age(now - at)} ago`;
}

/**
 * The pulses panel of the TUI (`p`, RL-3): every pulse of the hub, the caller's first, with its
 * schedule, next run, and the newest slot with the state of the goal it created. Exactly `height`
 * lines; the footer is the last line and a status, when given, the one above it.
 */
export function renderPulses(
  pulses: readonly PulseView[],
  goals: Readonly<Record<string, string>>,
  v: { width: number; height: number; header: string; now: number; me?: string | undefined; status?: string | undefined; notice?: string | undefined; login?: string | undefined; aideNotice?: string | undefined; confirm?: string | undefined },
): string[] {
  const lines = [v.header, "", "PULSES"];
  if (pulses.length === 0) lines.push("  No pulses. Create one: mesh pulse add --preset <name> --repo <repo> --every 7d");
  const rows = [...pulses].sort((a, b) => Number(b.owner === v.me) - Number(a.owner === v.me) || Number(b.enabled) - Number(a.enabled) || (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity));
  const idW = Math.max(4, ...rows.map((p) => p.id.length));
  const titleW = Math.min(36, Math.max(5, ...rows.map((p) => p.title.length)));
  const stateOf = (p: PulseView) => (p.enabled ? "active" : `paused${p.pausedReason ? `: ${p.pausedReason}` : ""}`);
  const stateW = Math.min(24, Math.max(6, ...rows.map((p) => stateOf(p).length)));
  const schedW = Math.min(24, Math.max(8, ...rows.map((p) => p.schedule.length)));
  for (const p of rows) {
    const last = p.recent[0];
    const goal = last?.goal ? `${last.goal}${goals[last.goal] ? ` ${goals[last.goal]?.replace(/_/g, " ")}` : ""}` : "";
    const lastText = last ? `${last.state}${last.reason ? ` (${last.reason})` : ""} ${when(last.firedAt ?? last.decidedAt, v.now)}${goal ? ` → ${goal}` : ""}` : "never ran";
    lines.push(`  ${p.id.padEnd(idW)}  ${fit(p.title, titleW)}  ${fit(stateOf(p), stateW)}  ${fit(p.schedule, schedW)}  next ${fit(when(p.nextAt, v.now), 9)}  last ${lastText}  @${p.owner}`);
  }
  const footer = panelFooter(v, PULSES_FOOTER);
  const room = Math.max(0, v.height - footer.length);
  const body = lines.slice(0, room).map((l) => clip(l, v.width));
  while (body.length < room) body.push("");
  return [...body, ...footer].slice(-Math.max(0, v.height));
}

// ---------------------------------------------------------------------------------------------
// RL-45: the aide (docs/specs/RL-45.md REQ-TU-3, REQ-TU-4, REQ-TU-7, REQ-TU-8)

/**
 * REQ-TU-4: the header of a panel with the aide part (dim when `aide.dim` and `color`). With no aide
 * part the header is as before RL-45. `width` cuts the line (the aide panel); the dim form is used
 * only when the line fits.
 */
export function panelHeader(text: string, aide: { text: string; dim: boolean } | undefined, color: boolean, width?: number): string {
  const part = aide ? ` · ${aide.text}` : "";
  const fits = width === undefined || textWidth(text + part) <= width;
  if (!fits) return cell(text + part, width ?? 0).trimEnd();
  if (!aide || !aide.dim || !color) return text + part;
  return `${text}${C.dim}${part}${C.reset}`;
}

/** RL-67 REQ-DP-5: the line breaks of a prompt's text, as one line shows them. */
export function shownBreaks(value: string): string {
  return value.replace(/\n/g, "↵ ");
}

/** A prompt line with its cursor: the end of a long value, so the line stays in the width. */
export function promptLine(label: string, value: string, width: number): string {
  const text = shownBreaks(value);
  const line = `${label}${text}▌`;
  if (textWidth(line) <= width || width <= textWidth(label) + 2) return line;
  return `${label}${cell(`${text}▌`, width - textWidth(label), false, true)}`;
}


/**
 * REQ-TU-8: `text` broken into lines no wider than `width` display columns. Splits on line breaks,
 * then breaks at spaces; a word wider than `width` is broken inside. Keeps empty lines. `[""]` for "".
 */
export function wrapText(text: string, width: number): string[] {
  const w = Math.max(1, width);
  const out: string[] = [];
  for (const line of text.split(/\r\n|\n|\r/)) {
    let cur = "";
    let curW = 0;
    let started = false;
    const startWith = (word: string) => {
      let chunk = "";
      let chunkW = 0;
      for (const ch of word) {
        const cw = cpWidth(ch.codePointAt(0) as number);
        if (chunkW + cw > w && chunk !== "") {
          out.push(chunk);
          chunk = "";
          chunkW = 0;
        }
        chunk += ch;
        chunkW += cw;
      }
      cur = chunk;
      curW = chunkW;
      started = true;
    };
    for (const word of line.split(" ")) {
      const ww = textWidth(word);
      if (!started) startWith(word);
      else if (curW + 1 + ww <= w) {
        cur += ` ${word}`;
        curW += 1 + ww;
      } else {
        out.push(cur);
        startWith(word);
      }
    }
    out.push(cur);
  }
  return out;
}

/**
 * REQ-TU-4, RL-62 REQ-62-8: the aide part of a header: a running turn, else the aide's state (`aide stopped`,
 * `aide down`, `aide off`, …); dim unless it is down. `aide N` (open proposals) is gone (O5): FOR YOU shows them.
 * The list's header shows it only while the aide line is hidden.
 */
export function aideHeaderPart(a: AideView, now: number): { text: string; dim: boolean } {
  if (a.turn) return { text: `aide working ${Math.max(0, Math.floor((now - a.turn.startedAt) / 1000))}s`, dim: false };
  return { text: `aide ${a.state}`, dim: a.state !== "down" };
}

/** REQ-TU-4: the notice when the aide answered and its panel is closed. */
export const AIDE_NOTICE = "aide answered (T)";

/** REQ-TU-3: the last line of the aide panel. */
export const AIDE_FOOTER = "t ask · ↑↓ select · j/k scroll · ⏎ jump or decide · T back";

/** REQ-TU-3: the empty turn list. */
export const AIDE_NO_TURNS = "No questions yet. Press t to ask.";

/** `hh:mm` in UTC. */
function hhmm(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16);
}

/** The notes' text in bytes (UTF-8) as `1.2k` (1k = 1024 bytes). */
function notesSize(notes: AideNotes): string {
  const bytes = notes.notes.reduce((n, x) => n + Buffer.byteLength(x.text, "utf8"), 0);
  return `${(bytes / 1024).toFixed(1)}k`;
}

/** REQ-TU-3: the top line of the panel. A field the daemon does not give is left out. */
export function aideStateLine(a: AideView, notes: AideNotes | undefined): string {
  const digests = digestsPart(a);
  return digests ? `${aideStateBase(a, notes)} · ${digests}` : aideStateBase(a, notes);
}

/** RL-47 REQ-DT-2: `digests: <reason>` when the reply gives the reason of the digests. */
function digestsPart(a: AideView): string | undefined {
  return typeof a.digest === "object" && a.digest.reason ? `digests: ${cleanLine(a.digest.reason)}` : undefined;
}

/** REQ-TU-3: the state line without the reason of the digests. */
function aideStateBase(a: AideView, notes: AideNotes | undefined): string {
  const k = (n: number) => Math.round(n / 1000);
  const parts = [`AIDE ${a.state}`];
  if (a.ctxTokens !== undefined) parts.push(`ctx ${k(a.ctxTokens)}k${a.maxContext !== undefined ? ` of ${k(a.maxContext)}k` : ""}`);
  // RL-47 REQ-DT-2: the `digest` field is the signal. The RL-45 text form keeps its rule (not "off").
  const wakes = a.digest !== undefined && a.digest !== "off" && a.wakes ? `, ${a.wakes.usedDay} of ${a.wakes.day} digest wakes` : "";
  parts.push(`today: ${a.turnsToday} turns${wakes}`);
  if (notes) parts.push(`notes ${notesSize(notes)}`);
  parts.push(`packs: ${a.packs.length ? a.packs.map(cleanLine).join(", ") : "none"}`);
  if (a.reason) parts.push(cleanLine(a.reason));
  return parts.join(" · ");
}

/** REQ-TU-3: the pending standing instructions, in the order the panel lists them. */
export function pendingInstructions(notes: AideNotes | undefined): AideInstruction[] {
  return (notes?.instructions ?? []).filter((i) => i.state === "pending");
}

/** REQ-TU-3: the most lines the confirm line of a pending entry takes. */
export const CONFIRM_MAX_LINES = 6;

/** RL-45-diff-tui r1 M1: the end of a confirm line whose text does not fit; `y` is not offered. */
export function confirmTooLongText(id: number): string {
  return `the text does not fit; enlarge the terminal or run: mesh aide notes --confirm i${id} · n reject · any other key cancels`;
}

/**
 * The most confirm lines the panel shows in full. The confirm line is the end of the footer, and on a
 * short terminal the panel keeps the last `height` lines (`aideLayout`), so at most `height` of them.
 */
function confirmRoom(height: number | undefined): number {
  return height === undefined ? CONFIRM_MAX_LINES : Math.max(0, Math.min(CONFIRM_MAX_LINES, height));
}

/**
 * RL-45-diff-tui r1 M1 and r2 N2: the wrapped confirm line shows all its text at `width` on a panel
 * of `height` rows. Only then `y` keeps.
 */
export function confirmFits(text: string, width: number, height?: number): boolean {
  return wrapText(text, width).length <= confirmRoom(height);
}

/**
 * REQ-TU-3: the lines of a confirm line at `width` on a panel of `height` rows. An instruction
 * confirm (`id` given) that does not fit shows its first lines and then `confirmTooLongText(id)`, so
 * `y` is never offered on a cut text.
 */
export function confirmLines(text: string, width: number, id?: number, height?: number): string[] {
  const room = confirmRoom(height);
  const wrapped = wrapText(text, width);
  if (wrapped.length <= room || id === undefined) return wrapped.slice(0, room);
  const tail = wrapText(confirmTooLongText(id), width);
  return [...wrapped.slice(0, Math.max(0, room - tail.length)), ...tail].slice(0, room);
}

/** REQ-TU-3: the confirm line of a pending entry (the full text; the panel wraps it). */
export function instructionConfirmText(e: AideInstruction, notes: AideNotes | undefined): string {
  const end = `? (pending since ${hhmm(e.at)}, from a${e.from === "agent" ? "n" : ""} ${e.from} turn) y keep · n reject · any other key cancels`;
  if (e.op === "forget") {
    const target = notes?.instructions.find((i) => i.id === e.target);
    return `Forget standing instruction i${e.target ?? "?"}: "${cleanLine(target?.text ?? e.text)}"${end}`;
  }
  return `Keep standing instruction i${e.id}: "${cleanLine(e.text)}"${end}`;
}

/** The turn text of the panel: per turn a head line, `Q:` and the answer (or the turn's state), wrapped. */
function turnLines(turns: readonly AideTurn[], width: number, now: number): string[] {
  if (turns.length === 0) return [`  ${AIDE_NO_TURNS}`];
  const out: string[] = [];
  const wrapped = (text: string, indent: string, first = "") =>
    cleanLines(text).flatMap((l, i) => wrapText(`${i === 0 ? first : ""}${l}`, width - indent.length).map((x) => (x ? `${indent}${x}` : "")));
  turns.forEach((t, i) => {
    if (i > 0) out.push("");
    const views = t.views.length ? ` · read: ${t.views.join(", ")}` : "";
    out.push(...wrapped(`#${t.id} ${hhmm(t.at)} ${t.origin} ${t.source ?? "pane"} ${t.state}${views}`, "  "));
    if (t.question != null) out.push(...wrapped(t.question, "    ", "Q: "));
    let answer: string;
    if (t.state === "queued") answer = "(waiting)";
    else if (t.state === "running") answer = `(working ${Math.max(0, Math.floor((now - (t.startedAt ?? t.at)) / 1000))}s)`;
    else if (t.state === "answered") answer = t.answer == null ? "(the text is no longer kept)" : t.answer === "" ? "(no answer text)" : t.answer;
    else answer = t.reason ?? t.state;
    out.push(...wrapped(answer, "    "));
  });
  return out;
}

/** What the aide panel is drawn from. `cursor`: 0 the top line, n the n-th pending entry. `scroll`: lines above the end. */
export interface AideFrame {
  width: number;
  height: number;
  header: string;
  now: number;
  color: boolean;
  /** `GET /local/aide`; undefined until the first reply. */
  aide?: AideView | undefined;
  turns: readonly AideTurn[];
  notes?: AideNotes | undefined;
  cursor: number;
  scroll: number;
  status?: string | undefined;
  notice?: string | undefined;
  login?: string | undefined;
  aideNotice?: string | undefined;
  confirm?: string | undefined;
  /** The id of the pending entry that the confirm line decides (an instruction confirm). */
  confirmId?: number | undefined;
  /** REQ-TU-4: the aide part of the header line. */
  headerAide?: { text: string; dim: boolean } | undefined;
  /** RL-46 REQ-TP-2: the open proposals, oldest first. */
  proposals?: readonly AideProposal[] | undefined;
  /** RL-46 REQ-TP-3: the lines of an open proposal confirm (`proposalConfirmLines`), in place of the footer. */
  proposalConfirm?: readonly string[] | undefined;
}

/**
 * REQ-TU-3: the state line of the panel. RL-47 REQ-DT-2: when the line with the reason of the digests
 * is wider than the panel, the reason goes on a second line, so the cut to the width does not remove it.
 */
function stateLines(v: AideFrame, prefix: string): string[] {
  if (!v.aide) return [`${prefix}AIDE loading…`];
  const full = `${prefix}${aideStateLine(v.aide, v.notes)}`;
  const digests = digestsPart(v.aide);
  if (!digests || textWidth(full) <= v.width) return [full];
  return [`${prefix}${aideStateBase(v.aide, v.notes)}`, `  ${digests}`];
}

/** The lines kept for the turn text when the proposals do not all fit. */
const PROPOSAL_TURN_LINES = 4;

/** REQ-TU-3: the panel's lines and the largest scroll the turn text allows. */
export function aideLayout(v: AideFrame): { lines: string[]; maxScroll: number } {
  const paint = (code: string, t: string) => (v.color ? `${code}${t}${C.reset}` : t);
  const cut = (t: string) => (textWidth(t) <= v.width ? t : cell(t, v.width).trimEnd());
  const sel = (i: number) => (i === v.cursor ? "› " : "  ");
  const head = [panelHeader(v.header, v.headerAide, v.color, v.width), "", ...stateLines(v, sel(0)).map((l) => paint(C.bold, cut(l)))];
  const pending = pendingInstructions(v.notes);
  if (pending.length) {
    head.push(`PENDING INSTRUCTIONS (${pending.length})`);
    pending.forEach((e, i) => head.push(cut(`${sel(i + 1)}i${e.id} ${e.op === "forget" ? `forget i${e.target ?? "?"}` : "instruct"} ${cleanLine(e.text)}`)));
  }
  const confirm = v.proposalConfirm ? [...v.proposalConfirm] : v.confirm ? confirmLines(v.confirm, v.width, v.confirmId, v.height) : undefined;
  const footer = [...noticeLines(v), ...(v.status ? [cut(v.status)] : []), ...(confirm ? confirm.map((l) => paint(C.bold, l)) : [paint(C.dim, cut(AIDE_FOOTER))])];
  const proposals = v.proposals ?? [];
  if (proposals.length) {
    // A list that does not fit shows the rows around the cursor, so the selected one is always on screen.
    const fit = Math.max(1, v.height - footer.length - head.length - 2);
    const rows = proposals.length <= fit ? proposals.length : Math.max(1, fit - PROPOSAL_TURN_LINES);
    const at = Math.max(0, v.cursor - pending.length - 1);
    const first = Math.min(Math.max(0, at - rows + 1), proposals.length - rows);
    head.push(cut(`PROPOSALS (${proposals.length})${rows < proposals.length ? ` · ${first + 1} to ${first + rows} shown` : ""}`));
    proposals.slice(first, first + rows).forEach((p, i) => head.push(proposalRow(p, sel(pending.length + 1 + first + i), v.width)));
  }
  head.push("TURNS");
  const room = Math.max(0, v.height - footer.length - head.length);
  const body = turnLines(v.turns, v.width, v.now);
  const maxScroll = Math.max(0, body.length - room);
  const s = Math.min(Math.max(0, v.scroll), maxScroll);
  const from = Math.max(0, body.length - room - s);
  const shown = body.slice(from, from + room);
  while (shown.length < room) shown.push("");
  const lines = [...head, ...shown, ...footer];
  // A terminal too short for the head: the footer stays, the head is cut from its end.
  return { lines: lines.length > v.height ? [...head.slice(0, Math.max(0, v.height - footer.length)), ...footer].slice(-Math.max(0, v.height)) : lines, maxScroll };
}

// ---------------------------------------------------------------------------------------------
// RL-46: the proposals of the aide (docs/specs/RL-46.md REQ-TP-2 to REQ-TP-4)

/** REQ-TP-2: the open proposals, oldest first (the id breaks a tie). */
export function orderedProposals(ps: readonly AideProposal[]): AideProposal[] {
  return ps.filter((p) => p.state === "open").sort((a, b) => a.createdAt - b.createdAt || a.id - b.id);
}

/** REQ-TP-2: one proposal row: `p<id> <hh:mm> <action> <the first line>`, cut to the width, `[unprompted]` kept at the end. */
export function proposalRow(p: AideProposal, prefix: string, width: number): string {
  const tail = p.unprompted ? "   [unprompted]" : "";
  const text = `${prefix}p${p.id} ${hhmm(p.createdAt)} ${p.action} ${cleanLine(p.line.split(/\r\n|\n|\r/)[0] ?? "")}`;
  const room = Math.max(0, width - textWidth(tail));
  const cut = textWidth(text) <= room ? text : cell(text, room).trimEnd();
  return tail && textWidth(cut + tail) <= width ? cut + tail : cut;
}

/** REQ-TP-3: the most lines of a confirm text on one page; a longer text is shown in pages. */
export const PROPOSAL_CONFIRM_LINES = 6;
/** REQ-TP-3: the text lines of one page when the text is in pages (the last line of the page is `⏎ more`). */
export const PROPOSAL_PAGE_LINES = 5;

/** REQ-TP-3: the status of `y` on a page that is not the last. */
export const READ_TO_THE_END = "read to the end first: ⏎";

/**
 * REQ-TP-3: the confirm text of a proposal (`confirmLine`, `stripUnsafe` line by line, wrapped to
 * the width) in pages. One page when it fits in 6 lines; else pages of 5 lines. On a short terminal
 * the pages are smaller, so that each page and the `why` line show in full.
 */
export function proposalPages(p: AideProposal, width: number, height: number, now: number): string[][] {
  const lines = cleanLines(confirmLine(p, now)).flatMap((l) => wrapText(l, width));
  const room = Math.max(1, height - 1);
  if (lines.length <= Math.min(PROPOSAL_CONFIRM_LINES, room)) return [lines];
  const size = Math.max(1, Math.min(PROPOSAL_PAGE_LINES, room - 1));
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += size) pages.push(lines.slice(i, i + size));
  return pages;
}

/** REQ-TP-3: the line under a page that is not the last. */
export function proposalMoreLine(page: number, pages: number): string {
  return `⏎ more (page ${page} of ${pages}) · n reject · any other key cancels`;
}

/** REQ-TP-3: the lines of an open proposal confirm: the page (0-based `page`), `⏎ more` when not the last, then the `why` line. */
export function proposalConfirmLines(p: AideProposal, page: number, width: number, height: number, now: number): string[] {
  const pages = proposalPages(p, width, height, now);
  const i = Math.min(Math.max(0, page), pages.length - 1);
  const cut = (t: string) => (textWidth(t) <= width ? t : cell(t, width).trimEnd());
  const more = i < pages.length - 1 ? [cut(proposalMoreLine(i + 1, pages.length))] : [];
  return [...(pages[i] ?? []), ...more, cut(`why (the aide's words): ${cleanLine(p.why)}`)];
}

/** REQ-TP-3: the status after a decide, from the state of the proposal (also after a client timeout). */
export function proposalOutcome(p: AideProposal): string {
  const msg = cleanLine(p.result?.message ?? "");
  switch (p.state) {
    case "done":
      return `p${p.id} done: ${msg}`;
    case "failed":
      return `p${p.id} failed: ${msg}`;
    case "stale":
      return `p${p.id} is stale: ${msg}; nothing was sent`;
    case "confirmed":
      return `p${p.id} still runs; see mesh proposals`;
    case "rejected":
      return `p${p.id} rejected`;
    default:
      return `p${p.id} ${p.state}${msg ? `: ${msg}` : ""}`;
  }
}

/** REQ-TP-4: the notice when the aide proposed and its panel is closed. */
export function proposedNotice(n: number): string {
  return `aide proposed ${n} (T)`;
}

/** REQ-TU-3: the aide panel (`T`). Exactly `height` lines. */
export function renderAide(v: AideFrame): string[] {
  return aideLayout(v).lines;
}


// ---------------------------------------------------------------------------------------------
// RL-56 F2: the new-session panel (`N`), a folder picker

/** RL-56: the state of the `N` panel. `hidden`: `entries` were listed with dot-folders. */
export interface NewPanelState {
  root: string;
  dir: string;
  entries: FolderEntry[];
  filter: string;
  cursor: number;
  error?: string | undefined;
  hidden?: boolean | undefined;
}

/** RL-56: a row of the `N` panel: start here (`.`), the parent (`..`), or a subfolder. */
export type NewPanelRow = { kind: "here"; label: string; path: string } | { kind: "up"; label: ".."; path: string } | { kind: "folder"; label: string; path: string; git: boolean };

export const NEW_FOOTER = "⏎ start · → open · ← up · type to filter · N or Esc back";

/**
 * RL-56 REQ-NS-2: the rows of the `N` panel. `.` first, `..` unless at `/`, then the entries whose
 * name contains the filter (case-insensitive); dot-folders only when the filter starts with `.`. Pure.
 */
export function newPanelRows(s: Pick<NewPanelState, "dir" | "entries" | "filter">): NewPanelRow[] {
  const rows: NewPanelRow[] = [{ kind: "here", label: `.  start here (${basename(s.dir) || "/"})`, path: s.dir }];
  if (s.dir !== "/") rows.push({ kind: "up", label: "..", path: dirname(s.dir) });
  const f = s.filter.toLowerCase();
  const hidden = s.filter.startsWith(".");
  for (const e of s.entries) {
    if (!hidden && e.name.startsWith(".")) continue;
    if (f && !e.name.toLowerCase().includes(f)) continue;
    rows.push({ kind: "folder", label: e.name, path: e.path, git: e.git });
  }
  return rows;
}

/** RL-56: the index of the first folder row (after `.` and `..`), or 0 when there is none. */
export function firstFolderRow(rows: readonly NewPanelRow[]): number {
  const i = rows.findIndex((r) => r.kind === "folder");
  return i < 0 ? 0 : i;
}

/** A path with the home folder shown as `~`. */
export function tildePath(p: string, home: string | undefined): string {
  if (!home || home === "/") return p;
  if (p === home) return "~";
  return p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p;
}

/**
 * RL-56 F2: the new-session panel of the TUI (`N`): the folder, the filter, the rows (scrolled to keep
 * the cursor in view). Exactly `height` lines; the footer is the last line, a status the one above it.
 */
export function renderNewSession(
  p: NewPanelState,
  v: { width: number; height: number; header: string; color: boolean; home?: string | undefined; status?: string | undefined; notice?: string | undefined; login?: string | undefined; aideNotice?: string | undefined; confirm?: string | undefined },
): string[] {
  const paint = (code: string, t: string) => (v.color ? `${code}${t}${C.reset}` : t);
  const head = [v.header, "", clip(`New Claude session in: ${tildePath(p.dir, v.home)}`, v.width), clip(`filter: ${p.filter}▏`, v.width)];
  const footer = panelFooter(v, NEW_FOOTER);
  const room = Math.max(0, v.height - footer.length);
  const rows = newPanelRows(p);
  const cursor = Math.min(Math.max(0, p.cursor), Math.max(0, rows.length - 1));
  const rowsRoom = Math.max(1, room - head.length);
  const first = Math.min(Math.max(0, cursor - rowsRoom + 1), Math.max(0, rows.length - rowsRoom));
  const nameW = Math.min(40, Math.max(0, ...rows.filter((r) => r.kind === "folder").map((r) => textWidth(r.label))));
  const shown = rows.slice(first, first + rowsRoom).map((r, j) => {
    const mark = first + j === cursor ? "› " : "  ";
    const git = r.kind === "folder" && r.git;
    const text = git ? `${mark}${r.label.padEnd(nameW)}  ` : `${mark}${r.label}`;
    const line = clip(text, v.width);
    const row = git && textWidth(line) + 3 <= v.width ? `${line}${paint(C.dim, "git")}` : line.trimEnd();
    return first + j === cursor ? paint(C.bold, row) : row;
  });
  const body = [...head, ...shown].slice(0, room).map((l, i) => (i < head.length ? clip(l, v.width) : l));
  while (body.length < room) body.push("");
  return [...body, ...footer].slice(-Math.max(0, v.height));
}
