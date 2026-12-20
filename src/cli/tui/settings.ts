/**
 * RL-59 T1: the TUI settings (docs/analysis/2026-12-19-tui-redesign-v2.md section 4). Six are in the `c` panel
 * (columns, ctx, layout, aide, bell; RL-60 forYouAge); two are in the file only (`mouse`, `ctxWindow`). All live in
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

export interface TuiSettings {
  columns: readonly ColumnKey[];
  ctx: CtxMode;
  layout: Layout;
  aide: AideMode;
  bell: BellMode;
  /** RL-60: FOR YOU items older than this fold into one row (`⏎` on it shows them for this run). */
  forYouAge: ForYouAge;
  /** File only: SGR mouse reports (click selects, click again jumps, wheel scrolls). Off: a drag selects text. */
  mouse: MouseMode;
  /** File only: the context window per model, for a session the 200k / 1M rule gets wrong. */
  ctxWindow: Readonly<Record<string, number>>;
}

export const DEFAULT_SETTINGS: TuiSettings = { columns: DEFAULT_COLUMNS, ctx: "percent", layout: "auto", aide: "line", bell: "off", forYouAge: "7d", mouse: "off", ctxWindow: {} };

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
    mouse: oneOf(MOUSE_MODES, j.mouse) ?? DEFAULT_SETTINGS.mouse,
    ctxWindow: windows(j.ctxWindow),
  };
}

/** The settings the `c` panel changes; saved into tui.json, every other key of the file stays. */
export type SavedSetting = Partial<Pick<TuiSettings, "ctx" | "layout" | "aide" | "bell" | "forYouAge" | "columns">>;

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

export type SettingRow = "columns" | "ctx" | "layout" | "aide" | "bell" | "forYouAge";
export const SETTING_ROWS: readonly SettingRow[] = ["columns", "ctx", "layout", "aide", "bell", "forYouAge"];

export interface SettingsPanel {
  cursor: number;
}

const CHOICES: Record<Exclude<SettingRow, "columns">, readonly string[]> = { ctx: CTX_MODES, layout: LAYOUTS, aide: AIDE_MODES, bell: BELL_MODES, forYouAge: FOR_YOU_AGES };

export const SETTING_ABOUT: Record<SettingRow, string> = {
  columns: "the columns of the list (⏎ chooses)",
  ctx: "CTX in percent of the context window, or tokens",
  layout: "auto (detail from 180 columns, else list), list, band, detail · w: for this run",
  aide: "line: the aide's answer or state above the hints (t asks in it) · off",
  bell: "the terminal bell: when a session needs you (needs-you), or also a new FOR YOU item (for-you)",
  forYouAge: "FOR YOU items older than this fold into one row (⏎ on it shows them) · all: none fold",
};

/** The value of a row as text. */
export function settingValue(s: TuiSettings, row: SettingRow): string {
  return row === "columns" ? s.columns.join(",") : s[row];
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
