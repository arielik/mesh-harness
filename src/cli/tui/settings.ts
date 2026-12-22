/**
 * RL-59 T1: the TUI settings (docs/analysis/2026-12-19-tui-redesign-v2.md section 4). Ten are in the `c` panel
 * (columns, ctx, layout, aide, bell; RL-60 forYouAge; RL-62 preview, debriefs, subSessions; ctxSize); two are in the file
 * only (`mouse`, `ctxWindow`). All live in
 * ~/.config/mesh/tui.json next to keys other code keeps there (the escape-time hint); a save keeps them.
 *
 * RL-59 T4 draws every `layout` (layouts.ts) and the `aide` line (aideline.ts); `bell` rings since RL-59 T2 (bell.ts).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_COLUMNS, loadColumns, tuiConfigPath, type ColumnKey } from "./columns.ts";

export const LAYOUTS = ["auto", "list", "band", "detail"] as const;
export type Layout = (typeof LAYOUTS)[number];
export const CTX_MODES = ["percent", "tokens"] as const;
export type CtxMode = (typeof CTX_MODES)[number];
export const AIDE_MODES = ["line", "off"] as const;
export type AideMode = (typeof AIDE_MODES)[number];
export const BELL_MODES = ["off", "needs-you", "for-you"] as const;
/** RL-66 REQ-NYV-3: the shown label of each stored bell value (the stored values stay). */
export const BELL_LABELS = { off: "off", "needs-you": "sessions", "for-you": "all" } as const;
export type BellMode = (typeof BELL_MODES)[number];
export const MOUSE_MODES = ["off", "on"] as const;
/** RL-60: FOR YOU items older than this fold into one last row of the group (`all`: none fold). */
export const FOR_YOU_AGES = ["1d", "3d", "7d", "30d", "all"] as const;
export type ForYouAge = (typeof FOR_YOU_AGES)[number];
const DAY_MS = 86_400_000;
/** RL-60: a `forYouAge` setting in ms (undefined: `all`, nothing folds). */
export function forYouAgeMs(a: ForYouAge): number | undefined {
  return a === "all" ? undefined : Number(a.slice(0, -1)) * DAY_MS;
}
export type MouseMode = (typeof MOUSE_MODES)[number];
/** RL-62 F4: the live preview of the selected session's pane (Detail); off by default. */
export const PREVIEW_MODES = ["off", "on"] as const;
export type PreviewMode = (typeof PREVIEW_MODES)[number];
/** RL-62 F5: debriefs in their own pane at the bottom of the list, or none (the header still counts them; `O` lists them). */
export const DEBRIEF_MODES = ["pane", "off"] as const;
export type DebriefMode = (typeof DEBRIEF_MODES)[number];
/** RL-62 F6: child sessions under their parent, unfolded (`open`) or folded at the start, or flat as in 0.1.82. */
export const SUB_SESSION_MODES = ["open", "folded", "flat"] as const;
export type SubSessionMode = (typeof SUB_SESSION_MODES)[number];
/** The default context window of a session (a `ctxWindow` entry for its model wins). `auto`: 200k, or 1M once past 200k. */
export const CTX_SIZES = ["auto", "200k", "500k", "1m"] as const;
export type CtxSize = (typeof CTX_SIZES)[number];
/** A `ctxSize` in tokens; undefined for `auto`. */
export function ctxSizeTokens(c: CtxSize): number | undefined {
  return c === "auto" ? undefined : c === "1m" ? 1_000_000 : Number(c.slice(0, -1)) * 1000;
}
/** The window table the views use: `ctxWindow` from the file, with `ctxSize` as the default under `*`. */
export function ctxWindows(s: Pick<TuiSettings, "ctxSize" | "ctxWindow">): Readonly<Record<string, number>> {
  const n = ctxSizeTokens(s.ctxSize);
  return n === undefined ? s.ctxWindow : { "*": n, ...s.ctxWindow };
}

export interface TuiSettings {
  columns: readonly ColumnKey[];
  ctx: CtxMode;
  layout: Layout;
  aide: AideMode;
  bell: BellMode;
  /** RL-60: FOR YOU items older than this fold into one row (`⏎` on it shows them for this run). */
  forYouAge: ForYouAge;
  /** RL-62 REQ-62-10: the live preview in Detail (`off`: no region and no preview read). */
  preview: PreviewMode;
  /** RL-62 REQ-62-36: the DEBRIEFS pane. */
  debriefs: DebriefMode;
  /** RL-62 REQ-62-36: how child sessions show. */
  subSessions: SubSessionMode;
  /** The default context window (see CTX_SIZES). */
  ctxSize: CtxSize;
  /** File only: SGR mouse reports (click selects, click again jumps, wheel scrolls). Off: a drag selects text. */
  mouse: MouseMode;
  /** File only: the context window per model, for a session the 200k / 1M rule gets wrong. */
  ctxWindow: Readonly<Record<string, number>>;
}

export const DEFAULT_SETTINGS: TuiSettings = { columns: DEFAULT_COLUMNS, ctx: "percent", layout: "auto", aide: "line", bell: "off", forYouAge: "7d", preview: "off", debriefs: "pane", subSessions: "open", ctxSize: "500k", mouse: "off", ctxWindow: {} };

function oneOf<T extends string>(values: readonly T[], v: unknown): T | undefined {
  return typeof v === "string" && (values as readonly string[]).includes(v) ? (v as T) : undefined;
}

/** A layout name, or an Error that names the valid ones. */
export function parseLayout(name: string): Layout {
  const l = oneOf(LAYOUTS, name.trim().toLowerCase());
  if (!l) throw new Error(`unknown layout "${name}"; layouts: ${LAYOUTS.join(", ")}`);
  return l;
}

function readJson(configDir: string): Record<string, unknown> {
  try {
    const j: unknown = JSON.parse(readFileSync(tuiConfigPath(configDir), "utf8"));
    if (typeof j === "object" && j !== null && !Array.isArray(j)) return j as Record<string, unknown>;
  } catch {
    // no file yet, or not JSON
  }
  return {};
}

function windows(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof v !== "object" || v === null || Array.isArray(v)) return out;
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) if (typeof n === "number" && Number.isFinite(n) && n > 0) out[k] = n;
  return out;
}

/** The saved settings; a missing or invalid key takes its default. */
export function loadSettings(configDir: string): TuiSettings {
  const j = readJson(configDir);
  return {
    columns: loadColumns(configDir) ?? DEFAULT_SETTINGS.columns,
    ctx: oneOf(CTX_MODES, j.ctx) ?? DEFAULT_SETTINGS.ctx,
    layout: oneOf(LAYOUTS, j.layout) ?? DEFAULT_SETTINGS.layout,
    aide: oneOf(AIDE_MODES, j.aide) ?? DEFAULT_SETTINGS.aide,
    bell: oneOf(BELL_MODES, j.bell) ?? DEFAULT_SETTINGS.bell,
    forYouAge: oneOf(FOR_YOU_AGES, j.forYouAge) ?? DEFAULT_SETTINGS.forYouAge,
    preview: oneOf(PREVIEW_MODES, j.preview) ?? DEFAULT_SETTINGS.preview,
    debriefs: oneOf(DEBRIEF_MODES, j.debriefs) ?? DEFAULT_SETTINGS.debriefs,
    subSessions: oneOf(SUB_SESSION_MODES, j.subSessions) ?? DEFAULT_SETTINGS.subSessions,
    ctxSize: oneOf(CTX_SIZES, j.ctxSize) ?? DEFAULT_SETTINGS.ctxSize,
    mouse: oneOf(MOUSE_MODES, j.mouse) ?? DEFAULT_SETTINGS.mouse,
    ctxWindow: windows(j.ctxWindow),
  };
}

/** The settings the `c` panel changes; saved into tui.json, every other key of the file stays. */
export type SavedSetting = Partial<Pick<TuiSettings, "ctx" | "layout" | "aide" | "bell" | "forYouAge" | "preview" | "debriefs" | "subSessions" | "ctxSize" | "columns">>;

export function saveSettings(configDir: string, s: SavedSetting): void {
  const p = tuiConfigPath(configDir);
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  writeFileSync(p, `${JSON.stringify({ ...readJson(configDir), ...s }, null, 2)}\n`);
}

/** The layout of this run: `--layout`, else MESH_TUI_LAYOUT, else the saved one. An invalid env value is ignored. */
export function layoutFor(flag: string | undefined, env: Record<string, string | undefined>, saved: Layout): Layout {
  if (flag !== undefined) return parseLayout(flag);
  return oneOf(LAYOUTS, env.MESH_TUI_LAYOUT?.trim().toLowerCase()) ?? saved;
}

// ---------------------------------------------------------------------------------------------
// The `c` panel: one row per setting; ←/→ or Space change a value (saved at once), ⏎ on Columns opens the picker.

export type SettingRow = "columns" | "ctx" | "layout" | "aide" | "bell" | "forYouAge" | "preview" | "debriefs" | "subSessions" | "ctxSize";
export const SETTING_ROWS: readonly SettingRow[] = ["columns", "ctx", "layout", "aide", "bell", "forYouAge", "preview", "debriefs", "subSessions", "ctxSize"];

export interface SettingsPanel {
  cursor: number;
}

const CHOICES: Record<Exclude<SettingRow, "columns">, readonly string[]> = { ctx: CTX_MODES, layout: LAYOUTS, aide: AIDE_MODES, bell: BELL_MODES, forYouAge: FOR_YOU_AGES, preview: PREVIEW_MODES, debriefs: DEBRIEF_MODES, subSessions: SUB_SESSION_MODES, ctxSize: CTX_SIZES };

export const SETTING_ABOUT: Record<SettingRow, string> = {
  columns: "the columns of the list (⏎ chooses)",
  ctx: "CTX in percent of the context window, or tokens",
  layout: "auto (detail from 180 columns, else list), list, band, detail · w: for this run",
  aide: "line: the aide's answer or state above the hints (t asks in it; hidden while the aide is stopped or down) · off",
  bell: "the terminal bell: when a session needs you (sessions), or also on a new Needs-you item (all)",
  forYouAge: "Needs-you items older than this fold into one row (⏎ on it shows them) · all: none fold",
  preview: "on: a live preview of the selected session's pane in Detail · off: none, no pane is read",
  debriefs: "pane: debriefs in their own pane at the bottom · off: no pane (the header counts them, O lists them)",
  subSessions: "open: child sessions under their parent · folded: parents start folded (→ unfolds) · flat: no tree",
  ctxSize: "the context window CTX counts against · auto: 200k, 1M once past it · a ctxWindow model entry wins",
};

/** The value of a row as text. */
export function settingValue(s: TuiSettings, row: SettingRow): string {
  return row === "columns" ? s.columns.join(",") : row === "bell" ? BELL_LABELS[s.bell] : s[row];
}

/** The next (dir 1) or previous (-1) value of a row; undefined for Columns. */
export function cycleSetting(s: TuiSettings, row: SettingRow, dir: 1 | -1): SavedSetting | undefined {
  if (row === "columns") return undefined;
  const values = CHOICES[row];
  const i = values.indexOf(s[row]);
  const next = values[(i + dir + values.length) % values.length] as string;
  return { [row]: next } as SavedSetting;
}

export const SETTINGS_FOOTER = "↑↓ j k move · ←→ space change (saved) · ⏎ columns, or saves the layout · c q or Esc close";

/** What a key does in the panel. */
export type SettingsAction = { kind: "close" } | { kind: "columns" } | { kind: "set"; change: SavedSetting } | { kind: "none" };

export function settingsKey(p: SettingsPanel, s: TuiSettings, key: string): SettingsAction {
  const row = SETTING_ROWS[p.cursor] as SettingRow;
  if (key === "\x1b[A" || key === "\x1bOA" || key === "k") p.cursor = Math.max(0, p.cursor - 1);
  else if (key === "\x1b[B" || key === "\x1bOB" || key === "j") p.cursor = Math.min(SETTING_ROWS.length - 1, p.cursor + 1);
  else if (key === "\x1b" || key === "q" || key === "c" || key === "\x03") return { kind: "close" };
  else if (key === "\r" && row === "columns") return { kind: "columns" };
  // RL-59 T4: ⏎ on Layout saves the layout shown (the one `w` chose for this run).
  else if (key === "\r" && row === "layout") return { kind: "set", change: { layout: s.layout } };
  else if (key === " " || key === "\r" || key === "\x1b[C" || key === "\x1bOC") {
    const change = cycleSetting(s, row, 1);
    if (change) return { kind: "set", change };
    if (key === " ") return { kind: "columns" };
  } else if (key === "\x1b[D" || key === "\x1bOD") {
    const change = cycleSetting(s, row, -1);
    if (change) return { kind: "set", change };
  }
  return { kind: "none" };
}
