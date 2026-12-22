/**
 * RL-59 T4: the layouts of the session list (docs/analysis/2026-12-19-tui-redesign-v2.md section 2: Option 1 List,
 * Option 2 Band, Option 3 Detail; S7: no side panel under 180 columns; S8/S9: activity polled only while shown),
 * drawn as screen regions (screen.ts) so that a part whose key did not change costs nothing.
 *
 * - `list`: today's screen, one region.
 * - `band`: FOR YOU pinned under the header, at most a third of the height; one rule line when nothing waits.
 * - `detail`: a read-only panel that follows the cursor: at the right from 180 columns (activity feed under it),
 *   at the bottom below. It shows the row in full, and a live preview of the selected session's pane.
 * - `auto`: detail at 180 columns and more, else list.
 *
 * Pure, except the two pollers at the end (preview, activity), which call the functions they are given.
 */
import type { ActivityFeedView, ActivityItem, PreviewView } from "../../protocol/views.ts";
import { messageStage, sessionLabel } from "../../core/index.ts";
import type { Message, Session } from "../../protocol/index.ts";
import { cell, claudeCell, ctxPercent, ctxWindowOf, tokens } from "./columns.ts";
import { age, cleanLine, detail, forYouCount, MORE_KEY, tasksNote, forYouLine, forYouNameWidth, forYouView, groupOf, listChrome, listHeadLine, renderList, resumeLine, ruleLine, since, themeOf, tildePath, wrapText, type ForYouRow, type HintContext, type ListFrame, type View } from "./render.ts";
import { whoOf } from "./text.ts";
import { debriefFacts, paneCap, PANE_FULL_MIN, type DebriefItem } from "./debriefs.ts";
import { parentsOf } from "./tree.ts";

export { forYouLine, forYouView, ruleLine, type ForYouRow };
import type { Region } from "./screen.ts";
import type { Layout } from "./settings.ts";
import type { IconName, Theme } from "./theme.ts";

/** The width from which Detail puts its panel at the right (S7: never a side panel under it). */
export const DETAIL_SIDE_MIN = 180;
/** The layouts `w` cycles through, in order. */
export const DRAWN_LAYOUTS = ["list", "band", "detail"] as const;
export type DrawnLayout = (typeof DRAWN_LAYOUTS)[number];

/** The layout drawn at a width: `auto` is detail at DETAIL_SIDE_MIN columns and more, else list. */
export function drawnLayout(l: Layout, width: number): DrawnLayout {
  return l === "auto" ? (width >= DETAIL_SIDE_MIN ? "detail" : "list") : l;
}

/** RL-59 T3: the width of the Detail panel's text at a terminal width (right from DETAIL_SIDE_MIN, else the full width). */
export function detailPanelWidth(width: number): number {
  return width >= DETAIL_SIDE_MIN ? Math.min(100, Math.max(60, Math.floor(width * 0.4))) - 1 : width;
}

/** `w`: the layout after the one drawn now (list → band → detail → list). */
export function nextLayout(l: Layout, width: number): DrawnLayout {
  const i = DRAWN_LAYOUTS.indexOf(drawnLayout(l, width));
  return DRAWN_LAYOUTS[(i + 1) % DRAWN_LAYOUTS.length] as DrawnLayout;
}

/** What the activity part shows. */
export interface ActivityState {
  feed?: ActivityFeedView | undefined;
  error?: string | undefined;
}

/** What the preview part shows: the pane of `sid`, or why not. */
export interface PreviewState {
  sid: string;
  lines: readonly string[];
  pane?: string | undefined;
  at?: number | undefined;
  error?: string | undefined;
}

export interface LayoutInput {
  /** The list as drawn today (width and height of the whole screen, the chrome's inputs). */
  view: View;
  layout: DrawnLayout;
  /** FOR YOU rows, in order (empty until T3 lands them). */
  forYou: readonly ForYouRow[];
  activity?: ActivityState | undefined;
  preview?: PreviewState | undefined;
  /** The installed Claude Code version, for the detail's CLAUDE line. */
  installed?: string | undefined;
  /** RL-62 REQ-62-10: the `preview` setting is `on` (default off: no preview region, so no preview read). */
  previewOn?: boolean | undefined;
}

/** RL-62 REQ-62-18: a row of the DEBRIEFS pane (a FOR YOU item whose source is a debrief). */
export function isDebriefItem(r: ForYouRow): r is DebriefItem {
  return r.kind === "debrief" && "src" in r && (r as { src?: { type?: string } }).src?.type === "debrief";
}

/** RL-62 REQ-62-11: a session whose pane can be previewed: live, with a pane of its own (not ended, not headless). */
export function previewable(s: Session): boolean {
  return s.state !== "ended" && s.pane !== undefined && s.pane !== "";
}

export interface LayoutFrame extends ListFrame {
  regions: Region[];
  layout: DrawnLayout;
  /** Where the detail panel is (undefined: none). */
  panel?: "right" | "bottom" | undefined;
  /** What this frame shows, so the TUI reads activity and the preview only while they are on screen. */
  shows: { activity: boolean; preview: number };
}

/** The panel's label column. */
const LABEL_W = 15;

/** RL-59 T4: the band (v2 Option 2): FOR YOU, at most a third of the height, then the SESSIONS rule. */
export function bandLines(v: View, rows: readonly ForYouRow[], sessions: number, th: Theme): string[] {
  // RL-59 T3: an open item's lines show under its row; the band grows by them.
  const open = rows.some((r) => r.key === v.openKey && r.key === v.selected) ? (v.openLines ?? []) : [];
  const cap = Math.max(1, Math.floor(v.height / 3)) + open.length;
  const out: string[] = [];
  if (rows.length === 0) out.push(ruleLine("NEEDS YOU · nothing waits on you", "", v.width, th));
  else {
    const c = forYouCount(rows);
    // RL-62 REQ-62-3: no `⏎ opens · decide inside` at the right; the hint line names ⏎ on an item.
    const offers = rows.filter((r) => r.kind === "offer").length;
    out.push(ruleLine(`NEEDS YOU · DECIDE ${c.n}${c.older ? ` (${c.older} older)` : ""}${offers ? ` · ${offers} ${offers === 1 ? "offer" : "offers"}` : ""} · pinned`, "", v.width, th));
    const room = cap - 1 - open.length;
    const shown = rows.length > room ? Math.max(0, room - 1) : rows.length;
    // The selected row stays in the band when the band is cut.
    const sel = rows.findIndex((r) => r.key === v.selected);
    const first = sel >= shown ? sel - shown + 1 : 0;
    for (const r of rows.slice(first, first + shown)) {
      out.push(forYouLine(r, r.key === v.selected, v, th, forYouNameWidth(rows)));
      if (r.key === v.openKey && r.key === v.selected) for (const l of open) out.push(cell(l, v.width).trimEnd());
    }
    if (rows.length > shown && room > 0) out.push(th.dim(cell(`  … ${rows.length - shown} more`, v.width).trimEnd()));
  }
  out.push(ruleLine(`SESSIONS ${sessions}`, "", v.width, th));
  return out;
}

/** `hh:mm` in UTC, as the aide panel shows times. */
function hhmm(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16);
}

const ACTIVITY_ICON: Record<ActivityItem["kind"], IconName | undefined> = {
  turn: "unread",
  needs: "needsYou",
  done: "unread",
  failed: "failed",
  plan: "decision",
  offer: "offer",
  question: "question",
  aide: "aide",
  info: undefined,
};

/** One activity item: `12:41 ✓ ratelimit finished turn 6`. */
function activityText(it: ActivityItem, th: Theme): { plain: string; icon: IconName | undefined } {
  const icon = ACTIVITY_ICON[it.kind];
  return { plain: `${hhmm(it.at)} ${icon ? th.glyph(icon) : th.glyph("dot")} ${cleanLine(it.text)}`, icon };
}

function colourIcon(line: string, icon: IconName | undefined, th: Theme): string {
  if (!icon) return line;
  const g = th.glyph(icon);
  const at = line.indexOf(g, 6);
  return at < 0 ? line : line.slice(0, at) + th.icon(icon) + line.slice(at + g.length);
}

/** The note when the feed has no hub part, or failed. */
function activityNote(a: ActivityState | undefined): string | undefined {
  if (!a) return "reading…";
  if (a.error) return a.error;
  if (!a.feed) return "reading…";
  if (a.feed.hub === "offline") return "hub offline: this machine's events only";
  if (a.feed.hub === "error") return `hub not read${a.feed.hubError ? `: ${cleanLine(a.feed.hubError)}` : ""}: this machine's events only`;
  if (a.feed.items.length === 0) return "nothing yet";
  return undefined;
}

/** The activity section at the right: a rule, then the newest items; exactly `height` lines. */
export function activityLines(a: ActivityState | undefined, width: number, height: number, th: Theme): string[] {
  const out = [ruleLine("ACTIVITY · mine · every 30 s", "", width, th)];
  const note = activityNote(a);
  for (const it of a?.feed?.items ?? []) {
    if (out.length >= height - (note && a?.feed?.items.length ? 1 : 0)) break;
    const t = activityText(it, th);
    out.push(colourIcon(cell(`  ${t.plain}`, width).trimEnd(), t.icon, th));
  }
  if (note && out.length < height) out.push(th.dim(cell(`  ${note}`, width).trimEnd()));
  return out.slice(0, height);
}

/** The one ACTIVITY line of the bottom panel. */
function activityOneLine(a: ActivityState | undefined, width: number, th: Theme): string {
  const items = (a?.feed?.items ?? []).slice(0, 4).map((it) => activityText(it, th).plain);
  const text = items.length ? items.join(" · ") : (activityNote(a) ?? "");
  return `  ${th.dim(cell("ACTIVITY", LABEL_W))}${cell(text, Math.max(0, width - 2 - LABEL_W)).trimEnd()}`;
}

/** The selected session's panel title: `auth-fix` and `api-server · ~/src/api-server`. */
function sessionTitle(s: Session, home: string | undefined): { left: string; right: string } {
  return { left: s.name ?? s.repo?.name ?? s.sid.slice(0, 8), right: [s.repo?.name, tildePath(s.cwd, home)].filter(Boolean).join(" · ") };
}

/** The messages to a session, newest first: `✉ waits 12:12 "use the staging creds"`. */
function messageParts(sid: string, messages: readonly Message[]): string[] {
  return messages
    .filter((m) => m.sid === sid)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 3)
    .map((m) => {
      const st = messageStage(m);
      const mark = st === "waiting" ? "✉ waits" : st === "failed delivery" ? `✗ not delivered${m.error ? ` (${cleanLine(m.error)})` : ""}` : "✓";
      return `${mark} ${hhmm(m.createdAt)} "${cleanLine(m.text)}"`;
    });
}

export interface DetailContext {
  now: number;
  messages: readonly Message[];
  installed?: string | undefined;
  home?: string | undefined;
  ctxWindow?: Readonly<Record<string, number>> | undefined;
  /** RL-62 REQ-62-28: every session (the PARENT and SUB-AGENTS facts look up the parent and the children). */
  sessions?: readonly Session[] | undefined;
}

/** RL-62 REQ-62-28: how the daemon linked a child to its parent, as the PARENT fact says it. */
const VIA_TEXT: Record<NonNullable<Session["parentVia"]>, string> = {
  ppid: "linked by the process tree",
  environ: "linked by its environment",
  transcript: "linked by its transcript",
  "environ-unverified": "linked by its environment, unverified (the process tree does not confirm it)",
  "transcript-unverified": "linked by its transcript, unverified (the process tree does not confirm it)",
};

/** The start of the local day of `now`. */
function dayStart(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * RL-62 REQ-62-28 (§3.7, M4): the tree facts of a session. A child: PARENT, its parent's name, `(ended)` when it
 * ended, and the signal that linked it (`unverified` when so). A parent: SUB-AGENTS, its running child sessions by
 * name (`(claude -p)` when all are print runs), its running Task subagents, and the child sessions it started
 * today. No PANE fact: a child keeps the pane it records (owner decision 2026-12-21, O9 withdrawn).
 */
export function treeFacts(s: Session, sessions: readonly Session[], now: number): [string, string][] {
  const out: [string, string][] = [];
  const parents = parentsOf(sessions);
  const p = parents.get(s.sid);
  if (s.parent !== undefined && s.parent !== s.sid) {
    const name = p ? sessionLabel(p) : `${s.parent.slice(0, 8)} (not listed)`;
    out.push(["PARENT", [`${name}${p?.state === "ended" ? " (ended)" : ""}`, s.parentVia ? VIA_TEXT[s.parentVia] : ""].filter(Boolean).join(" · ")]);
  }
  const kids = sessions.filter((c) => parents.get(c.sid)?.sid === s.sid);
  const running = kids.filter((c) => c.state !== "ended");
  const tasks = tasksNote(s).replace(/^ · /, "");
  if (kids.length === 0 && !tasks) return out;
  const parts: string[] = [];
  if (kids.length) {
    const names = running.map((c) => whoOf(c)).join(", ");
    const print = running.length > 0 && running.every((c) => c.kind === "print") ? " (claude -p)" : "";
    parts.push(running.length ? `${running.length} running: ${names}${print}` : "none running");
  }
  if (tasks) parts.push(tasks);
  if (kids.length) parts.push(`today: ${kids.filter((c) => c.startedAt >= dayStart(now)).length}`);
  out.push(["SUB-AGENTS", parts.join(" · ")]);
  return out;
}

/** The labelled facts of a session (label, text): what it waits for, its last message, step, goal, messages, context, run, Claude. */
export function sessionFacts(s: Session, c: DetailContext, short = false): [string, string][] {
  const g = groupOf(s);
  const out: [string, string][] = [[`${g === "STALLED / QUIET" ? "QUIET" : g} ${age(since(s, c.now))}`, detail(s, c.now)]];
  // RL-62 REQ-62-28: PARENT (a child) or SUB-AGENTS (a parent), right under the state.
  if (c.sessions) out.push(...treeFacts(s, c.sessions, c.now));
  if (s.lastMessage) out.push(["LAST", `"${cleanLine(s.lastMessage)}"`]);
  if (s.step) {
    out.push(["STEP", `${s.step}${s.asked ? " · asked a question (mesh_ask)" : ""}${s.escalated ? " · escalated to you" : ""}`]);
    const goal = s.step.includes(".") ? s.step.slice(0, s.step.indexOf(".")) : undefined;
    // The bottom panel (short) keeps the goal on the step's line, like the v2 mockup.
    if (goal && short) (out.at(-1) as [string, string])[1] += ` · goal ${goal}`;
    else if (goal) out.push(["GOAL", `${goal} · g lists your goals`]);
  }
  if (s.labels?.length) out.push(["LABELS", s.labels.join(", ")]);
  const msgs = messageParts(s.sid, c.messages);
  out.push(["MESSAGES", msgs.length ? msgs.join(" · ") : "none"]);
  const pct = ctxPercent(s, c.ctxWindow);
  const context = pct === undefined ? "not read yet" : `${tokens(s.ctxTokens)} of ${tokens(ctxWindowOf(s, c.ctxWindow))} · ${Math.round(pct)}%`;
  if (!short) out.push(["CONTEXT", context]);
  const run = [s.model?.replace(/^claude-/, ""), s.effort && `effort ${s.effort}`, s.permissionMode && `mode ${s.permissionMode}`, `${s.turns} turns`, `up ${age(c.now - s.startedAt)}`, short && `context ${context}`].filter(Boolean);
  out.push(["RUN", run.join(" · ")]);
  const version = s.claudeVersion ? (s.claudeOutdated ? `${claudeCell(s)} (${c.installed ?? "a newer one"} installed: U restarts it)` : `${s.claudeVersion}${c.installed && c.installed === s.claudeVersion ? " (latest)" : ""}`) : "version unknown";
  // RL-62 REQ-62-34 (O7): an ended session has no Remote Control and no autopilot to speak of.
  if (s.state === "ended") out.push(["CLAUDE", version]);
  else {
    const rc = s.remoteControl === undefined ? "unknown" : s.remoteControl ? "on" : "off";
    out.push(["CLAUDE", `${version} · Remote Control ${rc} · autopilot ${s.autopilot ?? "nudge"}, ${s.nudges ?? 0} sent`]);
  }
  return out;
}

/**
 * RL-62 REQ-62-5, REQ-62-34: the KEYS fact of the selected session: the keys of its hint line that act on the row (the
 * panel takes none: it names them). An ended session: how to resume it (`⏎` puts that in the status, never jumps).
 */
export function sessionKeys(s: Session, row: HintContext | undefined, home?: string): string {
  if (s.state === "ended" || row === "ended") return `⏎ shows how to resume · ${resumeLine(s, home)}`;
  const keys =
    row === "child"
      ? ["⏎ jump to its parent"]
      : row === "child-loose"
        ? ["⏎ jump"]
        : ["⏎ jump", row === "parent-open" ? "← fold" : row === "parent-folded" ? "→ unfold" : "", "s say"];
  return [...keys, s.suspended || s.state === "idle" ? "x kill" : "", s.claudeOutdated ? "U restart" : ""].filter(Boolean).join(" · ");
}

/** A labelled fact as lines at a width: the label dim, the text wrapped under itself (at most `max` lines). */
function factLines(label: string, text: string, width: number, max: number, th: Theme, pct?: number): string[] {
  const textW = Math.max(8, width - 2 - LABEL_W);
  const parts = wrapText(text, textW);
  const shown = parts.length > max ? [...parts.slice(0, max - 1), cell(parts.slice(max - 1).join(" "), textW).trimEnd()] : parts;
  return shown.map((p, i) => {
    const body = cell(p, textW).trimEnd();
    return `  ${i === 0 ? th.dim(cell(label, LABEL_W)) : " ".repeat(LABEL_W)}${pct !== undefined && i === 0 ? th.ctx(pct, body) : body}`;
  });
}

/** The panel lines of the row under the cursor (a session, a FOR YOU item, or nothing). */
export function detailBody(v: View, item: ForYouRow | undefined, s: Session | undefined, c: DetailContext, width: number, bottom: boolean, th: Theme): string[] {
  // RL-62 REQ-62-18: a debrief shows its facts (FROM, ABOUT, ITEMS, WORST, WAITING, KEYS), opened or not (M3).
  if (item && isDebriefItem(item)) {
    const facts = debriefFacts(item, c.now, v.openKey === item.key);
    return facts.flatMap(([label, text]) => factLines(label, text, width, bottom ? 1 : 2, th));
  }
  if (item) {
    // RL-59 T3: an open item shows its lines (full text and the keys it offers).
    if (v.openKey === item.key && v.openLines?.length) return v.openLines.map((l) => cell(l, width).trimEnd());
    const paras = item.body ?? [forYouView(item).text];
    const lines = paras.flatMap((p) => wrapText(cleanLine(p), Math.max(8, width - 4)).map((l) => `  ${l}`));
    if (item.at !== undefined) lines.push(th.dim(`  waiting ${age(Math.max(0, c.now - item.at))} · ⏎ opens it`));
    return lines;
  }
  // RL-62 REQ-62-25: the `… k more` row of a parent's children.
  if (!s && v.selected?.startsWith(MORE_KEY)) {
    const p = v.sessions.find((x) => x.sid === v.selected?.slice(MORE_KEY.length));
    return [th.dim(cell(`  more sub-sessions of ${p ? sessionLabel(p) : "its parent"} · → shows them all · ← folds them`, width).trimEnd())];
  }
  if (!s) return [th.dim(v.sessions.length ? "  no row selected" : "  no session yet")];
  const out: string[] = [];
  for (const [label, text] of sessionFacts(s, c, bottom)) {
    const pct = label === "CONTEXT" ? ctxPercent(s, c.ctxWindow) : undefined;
    out.push(...factLines(label, text, width, label === "LAST" ? (bottom ? 2 : 4) : label === "MESSAGES" && !bottom ? 3 : bottom ? 1 : 2, th, pct));
  }
  if (!bottom) out.push(...factLines("KEYS", sessionKeys(s, v.row, v.home), width, 2, th));
  return out;
}

/** The preview part: a rule (right) or a label (bottom), then the pane's last lines, as plain text. */
function previewLines(p: PreviewState | undefined, s: Session, width: number, height: number, bottom: boolean, th: Theme): string[] {
  if (height <= 0) return [];
  const mine = p && p.sid === s.sid ? p : undefined;
  const where = mine?.pane ? ` · ${mine.pane}` : "";
  const head = bottom ? `  ${th.dim(cell("PREVIEW", LABEL_W))}${th.dim(`live${where}, read-only`)}` : ruleLine(`PREVIEW${where} · live`, "", width, th);
  const room = height - 1;
  let body: string[];
  if (!mine) body = [th.dim("  reading…")];
  else if (mine.error) body = [th.dim(cell(`  ${mine.error}`, width).trimEnd())];
  else {
    // eslint-disable-next-line no-control-regex -- SGR codes: the preview is drawn as plain text
    const plain = mine.lines.map((l) => cleanLine(l.replace(/\x1b\[[0-9;:]*m/g, "")).trimEnd());
    while (plain.length && plain[plain.length - 1] === "") plain.pop();
    body = plain.slice(-room).map((l) => cell(`  ${l}`, width).trimEnd());
  }
  return [head, ...body].slice(0, height);
}

/** Exactly `height` lines (cut or padded with empty lines). */
function sized(lines: readonly string[], height: number): string[] {
  const out = lines.slice(0, Math.max(0, height));
  while (out.length < height) out.push("");
  return out;
}

/** A region whose key is its content: an unchanged part is skipped without comparing its lines. */
function keyed(name: string, row: number, col: number, width: number, lines: string[]): Region {
  return { name, row, col, width, height: lines.length, lines, key: `${width}|${lines.join("\n")}` };
}

/** Screen rows of a list frame's sidAt, from `row`, in a frame of `height` rows. */
function placeSids(sidAt: readonly (string | undefined)[], row: number, height: number): (string | undefined)[] {
  const out: (string | undefined)[] = new Array<string | undefined>(height).fill(undefined);
  sidAt.forEach((sid, i) => {
    if (row + i < height) out[row + i] = sid;
  });
  return out;
}

/**
 * RL-59 T4: the frame of a layout as screen regions. Every line is at most its region's width; the regions cover
 * the screen exactly once. Band and Detail fall back to List when the terminal is too small for them.
 */
export function composeLayout(inp: LayoutInput): LayoutFrame {
  const v = inp.view;
  const th = themeOf(v);
  const W = v.width;
  const H = v.height;
  const none = { activity: false, preview: 0 };
  const asList = (): LayoutFrame => {
    const f = renderList(v);
    return { ...f, regions: [{ name: "main", row: 0, height: H, lines: f.lines }], layout: "list", shows: none };
  };
  if (inp.layout === "list" || H < 8) return asList();
  const chrome = listChrome(v);
  const head = listHeadLine(v);
  const chromeRow = H - chrome.length;
  const chromeRegion: Region = { name: "chrome", row: chromeRow, height: chrome.length, lines: chrome };
  const headRegion: Region = { name: "head", row: 0, height: 1, lines: [head] };

  if (inp.layout === "band") {
    const band = bandLines(v, inp.forYou, v.sessions.length, th);
    const listRow = 1 + band.length;
    const listH = chromeRow - listRow;
    if (listH < 3) return asList();
    const f = renderList({ ...v, bare: true, height: listH, forYou: undefined, paneCap: paneCap(H), paneShort: H < PANE_FULL_MIN });
    return {
      ...f,
      sidAt: placeSids(f.sidAt, listRow, H),
      layout: "band",
      regions: [headRegion, keyed("band", 1, 0, W, band), { name: "list", row: listRow, height: listH, lines: f.lines }, chromeRegion],
      shows: none,
    };
  }

  // Detail: the row under the cursor in full (RL-62: a FOR YOU item, a debrief of the pane, or a session).
  const item = inp.forYou.find((r) => r.key === v.selected) ?? v.debriefRows?.find((r) => r.key === v.selected);
  const s = item ? undefined : v.sessions.find((x) => x.sid === v.selected);
  const c: DetailContext = { now: v.now, messages: v.messages, installed: inp.installed, home: v.home, ctxWindow: v.ctxWindow, sessions: v.sessions };
  const title = item
    ? { left: item.title ?? `${forYouView(item).name} · ${cleanLine(forYouView(item).text)}`, right: isDebriefItem(item) ? `${cleanLine(item.src.debrief.repo)} · ${item.src.debrief.step}${v.openKey === item.key ? " · open" : ""}` : v.openKey === item.key ? "open" : "" }
    : s
      ? sessionTitle(s, v.home)
      : { left: "DETAIL", right: "" };
  // RL-59 T3: in Detail an open item is marked open; its lines are in the panel, not under its row.
  const lv: View = { ...v, openLines: undefined };

  if (W >= DETAIL_SIDE_MIN) {
    const P = detailPanelWidth(W) + 1;
    const L = W - P;
    const pw = P - 1;
    const midRow = 2;
    const bottomRow = chromeRow - 1;
    const midH = bottomRow - midRow;
    if (midH < 6) return asList();
    // One column of space before the divider (the region pads it). RL-62 REQ-62-13: the pane's cap from the screen height.
    const f = renderList({ ...lv, bare: true, width: L - 1, height: midH, paneCap: paneCap(H), paneShort: H < PANE_FULL_MIN });
    const r = th.glyph("rule");
    const top = th.fg("rule", r.repeat(L) + (th.ascii ? "+" : "┬")) + ruleLine(title.left, title.right, pw, th);
    const bottom = th.fg("rule", r.repeat(L) + (th.ascii ? "+" : "┴") + r.repeat(pw));
    const actH = Math.min(16, Math.max(4, Math.floor(midH / 3)));
    // RL-62 REQ-62-10/11: a preview only with the setting on, and only of a pane that can be previewed.
    const prevH = s && inp.previewOn && previewable(s) ? Math.min(16, Math.max(0, midH - actH - 14)) : 0;
    const previewH = prevH >= 4 ? prevH : 0;
    const detailH = midH - actH - previewH;
    const body = sized(detailBody(v, item, s, c, pw, false, th), detailH);
    const regions: Region[] = [
      headRegion,
      { name: "top", row: 1, height: 1, lines: [top] },
      { name: "list", row: midRow, col: 0, width: L, height: midH, lines: f.lines },
      { name: "divider", row: midRow, col: L, width: 1, height: midH, lines: new Array<string>(midH).fill(th.fg("rule", th.glyph("divider"))), key: `divider|${midH}|${th.depth}` },
      keyed("detail", midRow, L + 1, pw, body),
    ];
    if (s && previewH) regions.push(keyed("preview", midRow + detailH, L + 1, pw, sized(previewLines(inp.preview, s, pw, previewH, false, th), previewH)));
    regions.push(keyed("activity", midRow + detailH + previewH, L + 1, pw, sized(activityLines(inp.activity, pw, actH, th), actH)));
    regions.push({ name: "bottom", row: bottomRow, height: 1, lines: [bottom] }, chromeRegion);
    return { ...f, sidAt: placeSids(f.sidAt, midRow, H), layout: "detail", panel: "right", regions, shows: { activity: true, preview: s && previewH ? previewH - 1 : 0 } };
  }

  // Below 180 columns: the panel at the bottom, full width (S7). RL-62 REQ-62-10: with no preview it is only as
  // high as its content (rule, facts, the activity line), at most the cap; the rest goes to the list.
  const content = detailBody(v, item, s, c, W, true, th);
  const withPreview = s !== undefined && inp.previewOn === true && previewable(s);
  const cap = Math.min(14, Math.max(5, Math.floor(H / 3)));
  const panelH = withPreview ? cap : Math.min(cap, content.length + 2);
  const panelRow = chromeRow - panelH;
  const listH = panelRow - 1;
  if (listH < 4) return asList();
  // RL-62 REQ-62-13: the pane over the bottom panel shows at most 3 rows.
  const f = renderList({ ...lv, bare: true, height: listH, paneCap: Math.min(3, paneCap(H)), paneShort: H < PANE_FULL_MIN });
  const room = panelH - 1;
  const lines = content.slice(0, room);
  let activity = false;
  let preview = 0;
  if (lines.length < room) {
    lines.push(activityOneLine(inp.activity, W, th));
    activity = true;
  }
  if (s && withPreview && room - lines.length >= 3) {
    preview = room - lines.length - 1;
    lines.push(...previewLines(inp.preview, s, W, room - lines.length, true, th));
  }
  const isOpen = item !== undefined && v.openKey === item.key;
  const panel = sized([ruleLine(`${title.left}${title.right && !isOpen ? ` · ${title.right}` : ""}`, isOpen ? "open" : "read-only, follows the cursor", W, th), ...lines], panelH);
  return {
    ...f,
    sidAt: placeSids(f.sidAt, 1, H),
    layout: "detail",
    panel: "bottom",
    regions: [headRegion, { name: "list", row: 1, height: listH, lines: f.lines }, keyed("panel", panelRow, 0, W, panel), chromeRegion],
    shows: { activity, preview },
  };
}

// ---------------------------------------------------------------------------------------------
// The pollers: the preview of the selected session and the activity feed, read only while they show.

/** Timers and clock, so tests can drive the pollers. */
export interface PollClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(h: unknown): void;
}

const realClock: PollClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
};

/** The HTTP status and error code of a daemon error (DaemonHttpError), without importing the client. */
function httpError(e: unknown): { status: number | undefined; code: unknown; message: string } {
  const o = e as { status?: unknown; body?: { code?: unknown }; message?: unknown } | undefined;
  return { status: typeof o?.status === "number" ? o.status : undefined, code: o?.body?.code, message: typeof o?.message === "string" ? o.message : String(e) };
}

/**
 * What makes the preview read again: the session's last event, state and transcript; each second while it works
 * (its pane changes without a hook). With PREVIEW_MIN_MS that is at most 2 reads a second.
 */
export function previewVersion(s: Session, now: number): string {
  return `${s.lastEventAt}:${s.state}:${s.transcriptMtime ?? 0}${s.state === "working" ? `:${Math.floor(now / 1000)}` : ""}`;
}

/** At most this many preview reads a second (v2 / perf plan step 7: at most 2/s). */
export const PREVIEW_MIN_MS = 500;
/** The wait after a 429 from the daemon. */
export const PREVIEW_RETRY_MS = 2_000;
export const NO_PREVIEW_ROUTE = "this daemon has no preview; mesh upgrade --restart adds it";
export const NO_PANE = "no pane to preview (a headless run, or not in tmux)";

/**
 * The preview of the selected session's pane. `show(sid, version)` on every draw: it reads when the session or its
 * version (its last event, state, transcript) changed, at most once per PREVIEW_MIN_MS; `show(undefined)` stops.
 */
export class PreviewPoller {
  state: PreviewState | undefined;
  /** The daemon has no preview route (404 with no code): never asked again. */
  missing = false;
  /** Reads started (tests). */
  reads = 0;
  private want: { sid: string; version: string } | undefined;
  private got: { sid: string; version: string } | undefined;
  private inflight = false;
  private last = Number.NEGATIVE_INFINITY;
  private timer: unknown;
  private readonly fetch: (sid: string, lines: number) => Promise<PreviewView>;
  private readonly onChange: () => void;
  private readonly clock: PollClock;
  private lines = 20;

  constructor(fetch: (sid: string, lines: number) => Promise<PreviewView>, onChange: () => void, clock: PollClock = realClock) {
    this.fetch = fetch;
    this.onChange = onChange;
    this.clock = clock;
  }

  show(sid: string | undefined, version = "", lines = 20): void {
    if (sid === undefined) return this.stop();
    this.lines = Math.max(1, Math.min(200, lines));
    this.want = { sid, version };
    this.kick();
  }

  stop(): void {
    this.want = undefined;
    if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
    this.timer = undefined;
  }

  private kick(): void {
    const w = this.want;
    if (this.missing || !w || this.inflight || this.timer !== undefined) return;
    if (this.got && this.got.sid === w.sid && this.got.version === w.version) return;
    const wait = this.last + PREVIEW_MIN_MS - this.clock.now();
    if (wait > 0) {
      this.timer = this.clock.setTimeout(() => {
        this.timer = undefined;
        this.kick();
      }, wait);
      return;
    }
    void this.run(w);
  }

  private async run(w: { sid: string; version: string }): Promise<void> {
    this.inflight = true;
    this.last = this.clock.now();
    this.reads++;
    try {
      const r = await this.fetch(w.sid, this.lines);
      this.state = { sid: w.sid, lines: r.lines, pane: r.pane, at: r.at };
      this.got = w;
    } catch (e) {
      const h = httpError(e);
      if (h.status === 429) {
        // Rate-limited: keep what shows, try again later.
        this.last = this.clock.now() + PREVIEW_RETRY_MS - PREVIEW_MIN_MS;
      } else if (h.status === 404 && h.code === undefined) {
        this.missing = true;
        this.state = { sid: w.sid, lines: [], error: NO_PREVIEW_ROUTE };
      } else {
        this.state = { sid: w.sid, lines: [], error: h.status === 409 ? NO_PANE : `preview: ${h.message}` };
        this.got = w;
      }
    } finally {
      this.inflight = false;
    }
    this.onChange();
    this.kick();
  }
}

/** The activity feed's period (S9). */
export const ACTIVITY_MS = 30_000;
export const NO_ACTIVITY_ROUTE = "this daemon has no activity view; mesh upgrade --restart adds it";

/** The activity feed, read every ACTIVITY_MS only while `show(true)`. */
export class ActivityPoller {
  state: ActivityState = {};
  reads = 0;
  private shown = false;
  private timer: unknown;
  private last = Number.NEGATIVE_INFINITY;
  private inflight = false;
  private missing = false;
  private readonly fetch: () => Promise<ActivityFeedView>;
  private readonly onChange: () => void;
  private readonly clock: PollClock;

  constructor(fetch: () => Promise<ActivityFeedView>, onChange: () => void, clock: PollClock = realClock) {
    this.fetch = fetch;
    this.onChange = onChange;
    this.clock = clock;
  }

  get polling(): boolean {
    return this.timer !== undefined;
  }

  show(on: boolean): void {
    if (on === this.shown) return;
    this.shown = on;
    if (!on) {
      if (this.timer !== undefined) this.clock.clearInterval(this.timer);
      this.timer = undefined;
      return;
    }
    if (this.missing) return;
    if (this.clock.now() - this.last >= ACTIVITY_MS) void this.run();
    this.timer = this.clock.setInterval(() => void this.run(), ACTIVITY_MS);
  }

  private async run(): Promise<void> {
    if (this.inflight || !this.shown || this.missing) return;
    this.inflight = true;
    this.last = this.clock.now();
    this.reads++;
    try {
      this.state = { feed: await this.fetch() };
    } catch (e) {
      const h = httpError(e);
      if (h.status === 404 && h.code === undefined) {
        this.missing = true;
        if (this.timer !== undefined) this.clock.clearInterval(this.timer);
        this.timer = undefined;
        this.state = { error: NO_ACTIVITY_ROUTE };
      } else this.state = { feed: this.state.feed, error: `activity: ${h.message}` };
    } finally {
      this.inflight = false;
    }
    this.onChange();
  }
}
