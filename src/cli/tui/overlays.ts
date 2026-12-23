/**
 * RL-59 T1: the `?` keys overlay and the `c` settings panel (docs/analysis/2026-12-19-tui-redesign-v2.md
 * sections 2-4). Pure: lines in, lines out, so both can be snapshot-tested.
 */
import { cell, textWidth } from "./columns.ts";
import { themeOf, wrapText } from "./render.ts";
import { SETTING_ABOUT, SETTING_ROWS, SETTINGS_FOOTER, settingValue, type SettingRow, type SettingsPanel, type TuiSettings } from "./settings.ts";
import type { Theme } from "./theme.ts";

interface Frame {
  width: number;
  height: number;
  header: string;
  color: boolean;
  theme?: Theme | undefined;
  status?: string | undefined;
}

/** The sections of the `?` overlay: a label and its lines (each wrapped under the label). */
export const KEY_SECTIONS: readonly (readonly [string, readonly string[]])[] = [
  ["MOVE", ["↑↓ j k move · / find (name, repo, step, label) · Esc or ← clears the find", "i next thing that waits on you: a session that needs you, then NEEDS YOU · DECIDE, then the debriefs, then an unread ✓ (again: the one after)", "o the first offer in NEEDS YOU · DECIDE (the header counts offers)", 'mouse, with "mouse": "on" in tui.json: click selects, click again jumps, wheel scrolls']],
  ["SESSION", ["⏎ jump (headless run: watch; ended: how to resume) · s say · a autopilot nudge·chain·off · L labels", "n take the next ready step · U restart on the installed Claude", "x kill an idle or suspended (Ctrl+Z) session · X kill any session (both ask y; the conversation stays: claude --resume)", "✓ turn ended since you looked · z mark this row read · Z mark every row read"]],
  ["SUB-SESSIONS", ["→ unfolds a parent · ← folds it (on a child: goes to its parent)", "⏎ on a child jumps to its pane (a claude -p child runs in its parent's pane)"]],
  ["DEBRIEFS", ["b next debrief · ⏎ opens one · inside it, y starts it (mesh debrief <step>) · z snoozes one for 1 h", "i visits debriefs too; mesh jump --next does not"]],
  ["NEEDS YOU", ["⏎ or Space opens an item in place (Detail: marks it open); no key decides on a closed row", "inside it: y does what it says (approve plan vN, pass the gate, resume, accept, confirm, keep) · d declines or rejects (a gate: shows the mesh step reject command) · s answers a question · v the full text · Esc ← q close", "on a failed, parked or paused step: x closes it as overridden (asks a reason; Esc cancels; mesh step resume undoes it)", "z snoozes a closed item for 1 h (this TUI only) · items older than the Needs-you age (c) fold into one last row: ⏎ on it shows them"]],
  ["AIDE", ["t ask the aide (starts it when it is stopped or down) · T the aide's turns, notes and proposals", "t turns the aide line into the prompt: ⏎ sends, Esc or ← back, ↑ your last question", "t then @repo your text: starts work in that repo (no aide needed); @a,b for several · Tab completes, ↑↓ choose a live session"]],
  ["PANELS", ["g goals · p pulses · m machines · O offers and debriefs · N new session · each key again goes back"]],
  ["OTHER", ["c settings (columns, ctx, layout, aide, bell, Needs-you age, preview, debriefs, sub-sessions) · r refresh", "w next layout (list → band → detail) for this run; ⏎ on Layout in c saves it", "Ctrl+R upgrade or reload (when ▲ offers it) · l log in (when asked) · q quit"]],
  ["PROMPTS", ["⏎ sends · Esc or Ctrl+C cancels · a confirm line: the key it names, any other key cancels"]],
];

export const KEYS_CLOSE = "? q Esc or ← closes";

/** The label column of the `?` overlay (`SUB-SESSIONS` and a space). */
const KEY_LABEL_W = 14;

/** The `?` overlay's text lines (before the scroll), at a width. */
export function keyLines(width: number): string[] {
  const labelW = KEY_LABEL_W;
  const out: string[] = [];
  for (const [label, rows] of KEY_SECTIONS) {
    let first = true;
    for (const row of rows) {
      for (const part of wrapText(row, Math.max(10, width - labelW))) {
        out.push(`${(first ? label : "").padEnd(labelW)}${part}`);
        first = false;
      }
    }
    out.push("");
  }
  return out;
}

/** RL-59 T1: the `?` overlay: every key. `top`: lines scrolled (j/k). Exactly `height` lines. */
export function renderKeys(v: Frame & { top?: number | undefined }): string[] {
  const th = themeOf(v);
  const fit = (t: string) => cell(t, v.width).trimEnd();
  const title = `${v.header} · KEYS`;
  const gap = v.width - textWidth(title) - textWidth(KEYS_CLOSE);
  const head = [th.bold(gap >= 2 ? `${title}${" ".repeat(gap)}${KEYS_CLOSE}` : fit(title)), ""];
  const footer = v.status ? [fit(v.status)] : [];
  const room = Math.max(0, v.height - head.length - footer.length);
  const body = keyLines(v.width);
  const top = Math.min(Math.max(0, v.top ?? 0), Math.max(0, body.length - room));
  const shown = body.slice(top, top + room).map((l) => {
    const label = l.slice(0, KEY_LABEL_W);
    return label.trim() ? `${th.fg("accent", label)}${cell(l.slice(KEY_LABEL_W), v.width - KEY_LABEL_W).trimEnd()}` : fit(l);
  });
  if (top + room < body.length && shown.length) shown[shown.length - 1] = th.dim(fit("  ↓ more (j / ↓)"));
  while (shown.length < room) shown.push("");
  return [...head, ...shown, ...footer].slice(0, Math.max(0, v.height));
}

const LABELS: Record<SettingRow, string> = { columns: "Columns", ctx: "CTX", layout: "Layout", aide: "Aide", bell: "Bell", forYouAge: "Needs-you age", preview: "Preview", debriefs: "Debriefs", subSessions: "Sub-sessions", ctxSize: "Ctx size" };
/** The label column of the `c` panel: the longest label and a space. */
const LABEL_W = Math.max(...Object.values(LABELS).map((l) => l.length)) + 1;

/** RL-59 T1: the `c` panel: nine settings (RL-60: Needs-you age; RL-62: Preview, Debriefs, Sub-sessions), the cursor on one, then the file-only keys. Exactly `height` lines. */
export function renderSettings(p: SettingsPanel, s: TuiSettings, v: Frame & { layoutNote?: string | undefined }): string[] {
  const th = themeOf(v);
  const fit = (t: string) => cell(t, v.width);
  const head = [th.bold(fit(v.header).trimEnd()), "", th.bold("SETTINGS")];
  const rows = SETTING_ROWS.map((row, i) => {
    const value = settingValue(s, row);
    const line = fit(`${i === p.cursor ? th.glyph("cursor") : " "} ${LABELS[row].padEnd(LABEL_W)}${cell(value, 32)}  ${SETTING_ABOUT[row]}`);
    return i === p.cursor ? th.selected(line, v.width) : line;
  });
  const windows = Object.entries(s.ctxWindow);
  const tail = [
    "",
    th.dim(fit(`  In ~/.config/mesh/tui.json only: "mouse": "on" | "off" (now ${s.mouse}) · "ctxWindow": { "<model>": tokens }${windows.length ? ` (now ${windows.map(([k, n]) => `${k} ${n}`).join(", ")})` : ""}`).trimEnd()),
    ...(v.layoutNote ? [th.dim(fit(`  ${v.layoutNote}`).trimEnd())] : []),
  ];
  const footer = [th.dim(fit(SETTINGS_FOOTER).trimEnd()), ...(v.status ? [fit(v.status).trimEnd()] : [])];
  const room = Math.max(0, v.height - footer.length);
  const body = [...head, ...rows, ...tail].slice(0, room);
  while (body.length < room) body.push("");
  return [...body, ...footer].slice(-Math.max(0, v.height));
}
