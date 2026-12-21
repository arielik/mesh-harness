/**
 * RL-62 F5 (plan docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md §3.6): the DEBRIEFS pane. Debriefs are no
 * longer FOR YOU rows: they are rows of their own pane at the bottom of the list column, with the columns GOAL,
 * SOURCE, REPO, ITEMS, SEVERITY, ABOUT and WAITING, worst first. ABOUT says what the run found (the hub's headline,
 * else the worst finding, else a step title that is not generic, else the item count), so a 0.1.82 hub still gets
 * a useful row. Pure.
 */
import { age } from "../../core/index.ts";
import type { DebriefSummary, Severity } from "../../protocol/index.ts";
import { cell, textWidth } from "./columns.ts";
import { cleanLine } from "./text.ts";
import type { ForYouInput } from "../../core/waiting.ts";
import type { IconName, Theme } from "./theme.ts";

/** The severities, worst first. */
export const SEVERITIES: readonly Severity[] = ["S1", "S2", "S3", "S4"];

/** A debrief's row key (the FOR YOU key it had before RL-62, so a snooze carries over). */
export const debriefKey = (step: string): string => `debrief:${step}`;

/**
 * The rows of the pane: shaped as a FOR YOU item (foryou.ts ForYouItem, src debrief), so ⏎, z and the opened item work
 * as for FOR YOU. Declared here, not imported, so this module depends on neither render.ts nor foryou.ts.
 */
export interface DebriefItem extends ForYouInput {
  icon?: IconName | undefined;
  name?: string | undefined;
  text?: string | undefined;
  title?: string | undefined;
  body?: readonly string[] | undefined;
  src: { type: "debrief"; debrief: DebriefSummary };
  /** An overdue notice of the hub (`debrief_overdue`) names this debrief: WAITING says `over`. */
  overdue?: boolean | undefined;
}

/** The severity counts of a debrief, worst first (none: an older hub). */
export function severityCounts(d: DebriefSummary): [Severity, number][] {
  const out: [Severity, number][] = [];
  for (const s of SEVERITIES) {
    const n = d.severity?.[s] ?? 0;
    if (n > 0) out.push([s, n]);
  }
  return out;
}

/** The worst severity of a debrief: its counts, else its top item; undefined from an older hub. */
export function worstSeverity(d: DebriefSummary): Severity | undefined {
  return severityCounts(d)[0]?.[0] ?? d.top?.[0]?.severity;
}

/** REQ-62-15: worst severity first (S1 → S4), then oldest; a debrief with no severity (an older hub) last. */
export function sortDebriefs(list: readonly DebriefSummary[]): DebriefSummary[] {
  const rank = (d: DebriefSummary) => {
    const w = worstSeverity(d);
    return w === undefined ? SEVERITIES.length : SEVERITIES.indexOf(w);
  };
  return [...list].sort((a, b) => rank(a) - rank(b) || (a.at ?? Number.MAX_SAFE_INTEGER) - (b.at ?? Number.MAX_SAFE_INTEGER) || a.step.localeCompare(b.step));
}

/** A step title that says nothing: `Review report findings` (with or without `(m left)`), or empty. */
export function genericTitle(title: string | undefined): boolean {
  const t = cleanLine(title ?? "").trim();
  return t === "" || /^review report findings(\s*\(\d+ left\))?$/i.test(t);
}

/** What ABOUT says, and where it came from (REQ-62-16). */
export interface About {
  text: string;
  from: "headline" | "finding" | "title" | "count";
}

/** REQ-62-16 (§3.6): the hub's headline, else the worst finding's title, else a non-generic step title, else `N findings to review`. */
export function debriefAbout(d: DebriefSummary): About {
  const headline = cleanLine(d.headline ?? "").trim();
  if (headline) return { text: headline, from: "headline" };
  const top = cleanLine(d.top?.[0]?.title ?? "").trim();
  if (top) return { text: top, from: "finding" };
  if (!genericTitle(d.title)) return { text: cleanLine(d.title).trim(), from: "title" };
  return { text: `${d.items} ${d.items === 1 ? "finding" : "findings"} to review`, from: "count" };
}

/**
 * REQ-62-16: ABOUT where there is no SEVERITY cell (the opened debrief, the one-line pane, the bell):
 * `S1 <title> · +4` (the worst severity, then how many other items). The item count needs no prefix.
 */
export function debriefAboutFull(d: DebriefSummary): string {
  const a = debriefAbout(d);
  if (a.from === "count" || a.from === "title") return a.text;
  const w = worstSeverity(d);
  const rest = Math.max(0, d.items - 1);
  return `${w ? `${w} ` : ""}${a.text}${rest ? ` · +${rest}` : ""}`;
}

/** The goal number of a step or goal id: `G169` from `G169.debrief`. */
function goalOf(id: string): string {
  const dot = id.indexOf(".");
  return dot < 0 ? id : id.slice(0, dot);
}

/**
 * The SOURCE cell (§3.6): the agent of the audit stage, then `· <pulse title>` when `wide` and the pulse has one.
 * A residual debrief: `residual of G<n>`. A goal without a pulse and no agent: `goal`. An older hub: `—`.
 * Never the pulse id or the preset (both in the opened debrief).
 */
export function debriefSource(d: DebriefSummary, wide: boolean): string {
  if (d.residualOf !== undefined || d.source?.kind === "residual") return `residual of ${goalOf(d.residualOf ?? d.goal)}`;
  const src = d.source;
  if (!src) return "—";
  const title = src.pulseTitle ? cleanLine(src.pulseTitle).trim() : "";
  const agent = src.agent ? cleanLine(src.agent).trim() : "";
  if (agent) return wide && title && title !== agent ? `${agent} · ${title}` : agent;
  if (src.kind === "pulse") return title || "pulse";
  return "goal";
}

/** The SEVERITY cell: `1 S1 · 4 S3`; `short`: the worst and the rest (`S1 +4`). `—` from an older hub. */
export function severityCell(d: DebriefSummary, short: boolean): string {
  const c = severityCounts(d);
  if (c.length === 0) {
    const w = d.top?.[0]?.severity;
    return w ? (short ? `${w}${d.items > 1 ? ` +${d.items - 1}` : ""}` : w) : "—";
  }
  if (!short) return c.map(([s, n]) => `${n} ${s}`).join(" · ");
  const total = c.reduce((t, [, n]) => t + n, 0);
  const [w] = c[0] as [Severity, number];
  return `${w}${total > 1 ? ` +${total - 1}` : ""}`;
}

/** Overdue: the SLA due time passed, or the hub sent an overdue notice for it. */
export function isOverdue(d: DebriefSummary, now: number, notice = false): boolean {
  return notice || (d.dueAt !== undefined && now > d.dueAt);
}

/** The WAITING cell: the age since the round began; `3d over` when overdue. Empty with no time (an older hub). */
export function waitingCell(d: DebriefSummary, now: number, notice = false): string {
  const over = isOverdue(d, now, notice);
  if (d.at === undefined) return over ? "over" : "";
  const a = age(Math.max(0, now - d.at));
  return over ? `${a} over` : a;
}

/** One debrief as a pane row (a FOR YOU item with src debrief). `overdue`: an overdue notice names it. */
export function debriefItem(d: DebriefSummary, overdue = false): DebriefItem {
  const name = goalOf(d.goal || d.step);
  const about = debriefAboutFull(d);
  return {
    key: debriefKey(d.step),
    kind: "debrief",
    ...(d.at !== undefined ? { at: d.at } : {}),
    label: `${d.step}: ${about}`,
    name,
    text: about,
    title: `${name} · debrief`,
    icon: "debrief",
    src: { type: "debrief", debrief: d },
    ...(overdue ? { overdue } : {}),
  };
}

/** The pane's rows: snoozed ones left out (counted), worst first. `overdue`: steps an overdue notice names. */
export function buildDebriefs(o: { debriefs?: readonly DebriefSummary[] | undefined; snoozed?: Readonly<Record<string, number>> | undefined; overdue?: ReadonlySet<string> | undefined; now: number }): { rows: DebriefItem[]; snoozed: number } {
  let snoozed = 0;
  const seen = new Set<string>();
  const rows: DebriefItem[] = [];
  for (const d of sortDebriefs(o.debriefs ?? [])) {
    const key = debriefKey(d.step);
    if (seen.has(key)) continue;
    seen.add(key);
    if ((o.snoozed?.[key] ?? 0) > o.now) {
      snoozed++;
      continue;
    }
    rows.push(debriefItem(d, o.overdue?.has(d.step) === true));
  }
  return { rows, snoozed };
}

/** The goal title without its slot suffix: `code-quality-audit on infra` from `… (2026-12-18T09:00:00.000Z)`. */
export function stripSlot(title: string): string {
  return cleanLine(title).replace(/\s*\([^()]*\)\s*$/, "").trim();
}

/** REQ-62-18: the facts of an opened debrief (label, text; an empty label continues the one above). */
export function debriefFacts(item: DebriefItem, now: number, opened: boolean): [string, string][] {
  const d = item.src.debrief;
  const src = d.source;
  const residual = d.residualOf !== undefined || src?.kind === "residual";
  const who = residual ? `residual of ${d.residualOf ?? d.goal}` : `${src?.agent ?? (src?.kind === "pulse" ? "pulse" : "goal")} of ${d.repo}`;
  const pulse = src?.pulse ? ` · pulse ${src.pulse}${src.pulseTitle ? ` "${cleanLine(src.pulseTitle)}"` : ""}` : "";
  const preset = src?.preset ? ` (${src.preset})` : "";
  const goal = `goal ${d.goal}${d.goalTitle ? `: ${stripSlot(d.goalTitle)}` : ""}${src?.slot ? ` · run of ${src.slot}` : ""}`;
  const out: [string, string][] = [
    ["FROM", src || residual ? `${who}${pulse}${preset}` : `${d.repo} (this hub sends no source)`],
    ["", goal],
    ["ABOUT", debriefAboutFull(d)],
  ];
  const sev = severityCounts(d).map(([s, n]) => `${n} ${s}`);
  const round = d.round !== undefined ? `round ${d.round}` : "";
  out.push(["ITEMS", [`${d.items} to review`, ...sev, round, d.read ? "pre-read marked" : "pre-read not marked"].filter(Boolean).join(" · ")]);
  const top = (d.top ?? []).slice(0, 3);
  if (top.length) {
    top.forEach((t, i) => out.push([i === 0 ? "WORST" : "", `${t.severity} ${cleanLine(t.title)}`]));
    const more = d.items - top.length;
    if (more > 0) out.push(["", `… ${more} more (the debrief session goes through each)`]);
  }
  const waited = d.at !== undefined ? age(Math.max(0, now - d.at)) : "";
  const sla = d.dueAt === undefined ? (item.overdue ? "over its SLA" : "") : now > d.dueAt ? `${age(now - d.dueAt)} over its SLA` : `due in ${age(d.dueAt - now)}`;
  const wait = [waited, sla].filter(Boolean).join(" · ");
  if (wait) out.push(["WAITING", wait]);
  out.push(["KEYS", opened ? `y starts it: mesh debrief ${d.step} · z snooze 1h · Esc back` : `⏎ open (inside it, y starts: mesh debrief ${d.step}) · z snooze 1h · b next debrief`]);
  return out;
}

// ---------- the pane ----------

/** The column widths of the pane at a list width (§3.6); `about` 0: no ABOUT (under 100 columns). */
export interface PaneWidths {
  source: number;
  repo: number;
  severity: number;
  /** SEVERITY is worst-only (`S1 +4`, head WORST). */
  short: boolean;
  /** SOURCE adds the pulse title. */
  wide: boolean;
  about: number;
}

const GOAL_W = 6;
const ITEMS_W = 5;
const WAIT_W = 8;
/** Cursor mark, space, icon, space. */
const INDENT = 4;
/** The fewest columns ABOUT keeps from 100 columns. */
export const ABOUT_MIN = 24;

/**
 * REQ-62-14 (§3.6): the widths by the list column's width: 160+ (SOURCE 22 with the pulse title, REPO 16, SEVERITY 14),
 * 120-159 (18, 12, 12), 100-119 (14, 10, worst only); ABOUT takes the rest (at least 24 from 100 columns). Under 100
 * columns ABOUT goes.
 */
export function paneWidths(width: number): PaneWidths {
  const t: Omit<PaneWidths, "about"> =
    width >= 160
      ? { source: 22, repo: 16, severity: 14, short: false, wide: true }
      : width >= 120
        ? { source: 18, repo: 12, severity: 12, short: false, wide: false }
        : { source: 14, repo: 10, severity: 6, short: true, wide: false };
  const fixed = INDENT + (GOAL_W + 2) + (t.source + 2) + (t.repo + 2) + (ITEMS_W + 2) + (t.severity + 2) + WAIT_W;
  return { ...t, about: width >= 100 ? Math.max(0, width - fixed - 2) : 0 };
}

/** The pane's column head: `    GOAL    SOURCE  REPO  ITEMS  SEVERITY  ABOUT (the worst finding)  WAITING`. */
export function paneHead(w: PaneWidths, width: number, findings: boolean): string {
  const about = w.about ? `${cell(findings && w.about >= 25 ? "ABOUT (the worst finding)" : "ABOUT", w.about)}  ` : "";
  const line = `${" ".repeat(INDENT)}${cell("GOAL", GOAL_W)}  ${cell("SOURCE", w.source)}  ${cell("REPO", w.repo)}  ${cell("ITEMS", ITEMS_W, true)}  ${cell(w.short ? "WORST" : "SEVERITY", w.severity)}  ${about}${cell("WAITING", WAIT_W, true)}`;
  return cell(line, width);
}

/** One pane row: cursor, icon, the cells; only the S1/S2 count and an overdue WAITING in the warn colour. Exactly `width` columns. */
export function paneRow(item: DebriefItem, selected: boolean, w: PaneWidths, width: number, now: number, th: Theme): string {
  const d = item.src.debrief;
  const sev = severityCell(d, w.short);
  const worst = worstSeverity(d);
  const over = isOverdue(d, now, item.overdue === true);
  const about = debriefAbout(d).text;
  const cells = {
    goal: cell(item.name ?? d.goal, GOAL_W),
    source: cell(debriefSource(d, w.wide), w.source),
    repo: cell(cleanLine(d.repo), w.repo),
    items: cell(String(d.items), ITEMS_W, true),
    sev: cell(sev, w.severity),
    about: w.about ? `${cell(about, w.about)}  ` : "",
    wait: cell(waitingCell(d, now, item.overdue === true), WAIT_W, true),
  };
  const mark = selected ? th.glyph("cursor") : " ";
  const plain = cell(`${mark} ${th.glyph("debrief")} ${cells.goal}  ${cells.source}  ${cells.repo}  ${cells.items}  ${cells.sev}  ${cells.about}${cells.wait}`, width);
  if (selected) return th.selected(plain, width);
  if (textWidth(`${mark} ${th.glyph("debrief")} ${cells.goal}  ${cells.source}  ${cells.repo}  ${cells.items}  ${cells.sev}  ${cells.about}${cells.wait}`) > width) return plain;
  const hot = worst === "S1" || worst === "S2";
  const sevCell = hot ? paintFirst(cells.sev, th) : th.dim(cells.sev);
  const waitCell = over ? th.fg("warn", cells.wait) : th.dim(cells.wait);
  return `${mark} ${th.icon("debrief")} ${cells.goal}  ${th.dim(cells.source)}  ${th.dim(cells.repo)}  ${cells.items}  ${sevCell}  ${cells.about}${waitCell}`;
}

/** The first count of a SEVERITY cell (`1 S1` or `S1`) in the warn colour, the rest dim. */
function paintFirst(c: string, th: Theme): string {
  const m = /^(\d+ S[12]|S[12])/.exec(c);
  if (!m) return th.dim(c);
  return th.fg("warn", m[0]) + th.dim(c.slice(m[0].length));
}

/** REQ-62-13: the pane's row cap at a screen height: clamp(floor(H/5), 2, 8). */
export function paneCap(height: number): number {
  return Math.min(8, Math.max(2, Math.floor(height / 5)));
}

/** REQ-62-13: under this many rows the pane is one line until the cursor enters it. */
export const PANE_FULL_MIN = 30;

/** The one-line pane's text (REQ-62-13): `DEBRIEFS (4) · worst S1 G169 infra · b opens`. */
export function paneOneLineText(rows: readonly DebriefItem[]): string {
  const first = rows[0];
  if (!first) return "DEBRIEFS (0)";
  const d = first.src.debrief;
  const w = worstSeverity(d);
  return `DEBRIEFS (${rows.length}) · worst ${w ? `${w} ` : ""}${first.name ?? d.goal} ${cleanLine(d.repo)} · b opens`;
}

/** What the pane is drawn from. */
export interface PaneInput {
  rows: readonly DebriefItem[];
  /** The key under the cursor (the pane's rows scroll to keep it in view). */
  selected?: string | undefined;
  width: number;
  now: number;
  /** Rows of the pane at most (REQ-62-13 cap). */
  cap: number;
  /** One line until the cursor is inside (under 30 rows). */
  short: boolean;
  /** The open item's key and its lines (shown under its row; the pane grows by them). */
  openKey?: string | undefined;
  openLines?: readonly string[] | undefined;
  /** The ruled line: `(l, r, width) => line` (layouts' ruleLine, so the rules look alike). */
  rule: (left: string, right: string, width: number) => string;
  th: Theme;
}

/** The pane's lines and the key of each (mouse); none with no rows (REQ-62-12). */
export function paneLines(p: PaneInput): { lines: string[]; keys: (string | undefined)[] } {
  const n = p.rows.length;
  if (n === 0) return { lines: [], keys: [] };
  const at = p.rows.findIndex((r) => r.key === p.selected);
  const inside = at >= 0;
  if (p.short && !inside) return { lines: [p.rule(paneOneLineText(p.rows), "", p.width)], keys: [p.rows[0]?.key] };
  const cap = Math.max(1, p.cap);
  const shown = Math.min(n, cap);
  const first = inside && at >= shown ? at - shown + 1 : 0;
  const below = n - first - shown;
  const right = below > 0 ? `${below} more below · b goes there` : first > 0 ? `${first} more above` : "";
  const w = paneWidths(p.width);
  const findings = p.rows.some((r) => debriefAbout(r.src.debrief).from === "finding");
  const lines = [p.rule(`DEBRIEFS (${n})`, right, p.width), p.th.dim(paneHead(w, p.width, findings).trimEnd())];
  const keys: (string | undefined)[] = [undefined, undefined];
  for (const r of p.rows.slice(first, first + shown)) {
    lines.push(paneRow(r, r.key === p.selected, w, p.width, p.now, p.th));
    keys.push(r.key);
    if (r.key === p.openKey && r.key === p.selected && p.openLines?.length) {
      for (const l of p.openLines) {
        lines.push(cell(l, p.width).trimEnd());
        keys.push(undefined);
      }
    }
  }
  return { lines, keys };
}
