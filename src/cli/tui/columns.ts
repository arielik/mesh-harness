// The columns of the session list: fixed widths, chosen like `ps -o` (`mesh --columns`, the `c`
// picker, ~/.config/mesh/tui.json). STATUS takes the free width; NAME grows into it on wide rows (columnWidths).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { age } from "../../core/fleet.ts";
import { sessionLabel } from "../../core/session-state.ts";
import type { Session } from "../../protocol/index.ts";
import { subCounts } from "./tree.ts";

export const COLUMN_KEYS = [
  "name",
  "repo",
  "dir",
  "step",
  "labels",
  "status",
  "ctx",
  "age",
  "model",
  "effort",
  "mode",
  "turns",
  "prompts",
  "up",
  "instate",
  "auto",
  "msg",
  "shells",
  "sub",
  "kind",
  "agent",
  "claude",
  "rc",
  "pid",
  "sid",
] as const;
export type ColumnKey = (typeof COLUMN_KEYS)[number];

/** The columns of a plain `mesh` (RL-62: SUB before AGE; it hides itself while no row has a value). */
export const DEFAULT_COLUMNS: readonly ColumnKey[] = ["name", "repo", "status", "ctx", "model", "claude", "sub", "age"];

/** The default before MODEL joined it (0.1.83 to 0.1.102); a saved list equal to it is upgraded too. */
export const DEFAULT_COLUMNS_01102: readonly ColumnKey[] = ["name", "repo", "status", "ctx", "claude", "sub", "age"];

/** RL-62 REQ-62-27: the 0.1.82 default; a saved list equal to it is upgraded to DEFAULT_COLUMNS. */
export const DEFAULT_COLUMNS_0182: readonly ColumnKey[] = ["name", "repo", "status", "ctx", "claude", "age"];

/** Columns that stay when the terminal is too narrow for all of them. */
const KEEP: ReadonlySet<ColumnKey> = new Set(["name", "status", "age"]);

/** The narrowest STATUS before other columns are dropped. */
export const STATUS_MIN = 16;

/** What a cell needs besides the session. */
export interface CellInput {
  now: number;
  /** Messages that wait for delivery to this session. */
  pending: number;
  /** The status text of the session (`done: …`, `idle`, `working · turn 4`…). */
  detail: string;
  /** The home folder, shown as `~` in DIR. */
  home?: string | undefined;
  /** The REPO column is shown: NAME then shows only a name the session was given. */
  repoShown?: boolean | undefined;
  /** RL-59 T1: CTX as a percent of the window (the TUI's default) or in tokens (`mesh ls`, the `ctx` setting). */
  ctx?: "percent" | "tokens" | undefined;
  /** RL-59 T1: the `ctxWindow` setting: the window per model. */
  ctxWindow?: Readonly<Record<string, number>> | undefined;
  /** RL-62 REQ-62-27: the SUB value of this row (running direct child sessions, `subCounts`). */
  sub?: number | undefined;
}

export interface Column {
  key: ColumnKey;
  header: string;
  /** Fixed width; 0 for STATUS (the free width). */
  width: number;
  right?: boolean;
  /** What the column is, for the picker and `--columns help`. */
  about: string;
  /** RL-62: hidden while no row of the view has a value (`shownColumns`, with hysteresis). */
  hideEmpty?: boolean;
  cell(s: Session, c: CellInput): string;
}

/** Tokens as `850`, `92k`, `1.2M`. */
export function tokens(n: number | undefined): string {
  if (n === undefined) return "—";
  if (n < 1000) return String(n);
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

function folder(s: Session): string {
  return s.cwd.split("/").filter(Boolean).at(-1) ?? "/";
}

const n0 = (n: number | undefined) => (n === undefined ? "—" : String(n));

export const COLUMNS: Readonly<Record<ColumnKey, Column>> = {
  name: {
    key: "name",
    header: "NAME",
    width: 10,
    about: "the session name (else its repo or folder, when REPO is hidden)",
    cell: (s, c) => {
      const n = c.repoShown ? (s.name ?? "—") : sessionLabel(s);
      return s.agent === "opencode" ? `${n} ·oc` : n;
    },
  },
  repo: { key: "repo", header: "REPO", width: 16, about: "the repo, else the folder name", cell: (s) => s.repo?.name ?? folder(s) },
  dir: {
    key: "dir",
    header: "DIR",
    width: 28,
    about: "the working folder (cut at the start)",
    cell: (s, c) => (c.home && (s.cwd === c.home || s.cwd.startsWith(`${c.home}/`)) ? `~${s.cwd.slice(c.home.length)}` : s.cwd),
  },
  step: { key: "step", header: "STEP", width: 12, about: "the mesh step it holds", cell: (s) => s.step ?? "—" },
  labels: { key: "labels", header: "LABELS", width: 16, about: "its labels", cell: (s) => (s.labels?.length ? s.labels.join(",") : "—") },
  status: { key: "status", header: "STATUS", width: 0, about: "what it does now (takes the free width)", cell: (_s, c) => c.detail },
  ctx: {
    key: "ctx",
    header: "CTX",
    width: 5,
    right: true,
    about: "context in use at its last call: percent of its window (or tokens, the ctx setting)",
    cell: (s, c) => (c.ctx === "percent" ? percentCell(ctxPercent(s, c.ctxWindow)) : tokens(s.ctxTokens)),
  },
  age: { key: "age", header: "AGE", width: 4, right: true, about: "time since its last activity", cell: () => "" },
  model: { key: "model", header: "MODEL", width: 10, about: "the model of its last call", cell: (s) => (s.model ? s.model.replace(/^claude-/, "").replace(/-\d{8}$/, "") : "—") },
  effort: { key: "effort", header: "EFFORT", width: 6, about: "the effort of its last turn", cell: (s) => s.effort ?? "—" },
  mode: { key: "mode", header: "MODE", width: 10, about: "the permission mode", cell: (s) => s.permissionMode ?? "—" },
  turns: { key: "turns", header: "TURNS", width: 5, right: true, about: "turns it ran", cell: (s) => String(s.turns) },
  prompts: { key: "prompts", header: "PROMPTS", width: 7, right: true, about: "prompts you typed", cell: (s) => String(s.humanPrompts) },
  up: { key: "up", header: "UP", width: 4, right: true, about: "time since it started", cell: (s, c) => age(c.now - s.startedAt) },
  instate: { key: "instate", header: "INSTATE", width: 7, right: true, about: "time in its current state", cell: (s, c) => (s.stateSince === undefined ? "—" : age(c.now - s.stateSince)) },
  auto: { key: "auto", header: "AUTO", width: 5, about: "the autopilot level", cell: (s) => s.autopilot ?? "nudge" },
  msg: { key: "msg", header: "MSG", width: 3, right: true, about: "messages that wait for delivery", cell: (_s, c) => (c.pending ? `✉${c.pending}` : "") },
  shells: { key: "shells", header: "SH", width: 2, right: true, about: "Bash commands that run now", cell: (s) => (s.shells ? String(s.shells) : "") },
  // RL-62 REQ-62-27: running child sessions (a `claude -p` it started), direct children only; Task subagents are not counted.
  sub: { key: "sub", header: "SUB", width: 3, right: true, hideEmpty: true, about: "running child sessions it started (claude -p), direct children only", cell: (_s, c) => (c.sub ? String(c.sub) : "") },
  kind: { key: "kind", header: "KIND", width: 11, about: "interactive, background, print", cell: (s) => (s.bgId ? `bg ${s.bgId}` : s.kind) },
  agent: { key: "agent", header: "AGENT", width: 8, about: "claude or opencode", cell: (s) => s.agent ?? "claude" },
  // RL-57 REQ-V-6: the Claude Code build the session runs; `↑` when a newer one is installed.
  claude: { key: "claude", header: "CLAUDE", width: 9, about: "the Claude Code version it runs (↑: a newer one is installed)", cell: (s) => claudeCell(s) },
  rc: { key: "rc", header: "RC", width: 3, about: "Remote Control: on, off, or — when unknown", cell: (s) => rcCell(s) },
  pid: { key: "pid", header: "PID", width: 7, right: true, about: "the process id", cell: (s) => n0(s.pid) },
  sid: { key: "sid", header: "SID", width: 8, about: "the mesh session id (start)", cell: (s) => s.sid.slice(0, 8) },
};

/** RL-59 T1: the default context window, and the one a session has once it went past it. */
export const CTX_WINDOW = 200_000;
export const CTX_WINDOW_1M = 1_000_000;

/**
 * RL-59 T1 (v2 S4/S5): the context window of a session: `ctxWindow[model]` (the model with or without its
 * `claude-` prefix), else `windows["*"]` (the `ctxSize` setting) or 200k, raised to 1M once the context went past it. Known gap: a 1M session under 200k
 * counts against 200k (Claude Code's session file names no window).
 */
export function ctxWindowOf(s: Pick<Session, "model" | "ctxTokens">, windows?: Readonly<Record<string, number>>): number {
  if (windows && s.model) {
    const w = windows[s.model] ?? windows[s.model.replace(/^claude-/, "")] ?? windows[`claude-${s.model}`];
    if (w !== undefined && w > 0) return w;
  }
  // The `ctxSize` setting arrives as `*`; a session past it (and under 1M) counts against 1M.
  const base = windows?.["*"] !== undefined && windows["*"] > 0 ? windows["*"] : CTX_WINDOW;
  return (s.ctxTokens ?? 0) > base && base < CTX_WINDOW_1M ? CTX_WINDOW_1M : base;
}

/** RL-59 T1: the context in use as a percent of its window, or undefined when unknown. */
export function ctxPercent(s: Pick<Session, "model" | "ctxTokens">, windows?: Readonly<Record<string, number>>): number | undefined {
  if (s.ctxTokens === undefined) return undefined;
  return (100 * s.ctxTokens) / ctxWindowOf(s, windows);
}

/** `38%`, or `—` when unknown. */
export function percentCell(p: number | undefined): string {
  return p === undefined ? "—" : `${Math.round(p)}%`;
}

/** RL-57 REQ-V-6: the CLAUDE cell: the running version, `↑` when outdated, `—` when unknown. */
export function claudeCell(s: Pick<Session, "claudeVersion" | "claudeOutdated">): string {
  if (!s.claudeVersion) return "—";
  return s.claudeOutdated ? `${s.claudeVersion}↑` : s.claudeVersion;
}

/** The RC cell: `on` while Remote Control is connected, `off` when Claude Code says it is not, `—` when unknown or ended. */
export function rcCell(s: Pick<Session, "remoteControl" | "state">): string {
  if (s.state === "ended" || s.remoteControl === undefined) return "—";
  return s.remoteControl ? "on" : "off";
}

/** Terminal columns of one code point: 0 for combining marks and joiners, 2 for wide and emoji, else 1. */
export function cpWidth(cp: number): number {
  if ((cp >= 0x300 && cp <= 0x36f) || (cp >= 0x200b && cp <= 0x200f) || cp === 0x2060 || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  )
    return 2;
  return 1;
}

/** Terminal columns of a text. */
export function textWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += cpWidth(ch.codePointAt(0) as number);
  return w;
}

/** Text cut or padded to exactly `width` terminal columns (`…` marks a cut). */
export function cell(text: string, width: number, right = false, cutStart = false): string {
  if (width <= 0) return "";
  const w = textWidth(text);
  if (w <= width) return right ? " ".repeat(width - w) + text : text + " ".repeat(width - w);
  const chars = [...text];
  if (cutStart) chars.reverse();
  let kept = "";
  let used = 0;
  for (const ch of chars) {
    const cw = cpWidth(ch.codePointAt(0) as number);
    if (used + cw > width - 1) break;
    kept = cutStart ? ch + kept : kept + ch;
    used += cw;
  }
  const pad = " ".repeat(width - 1 - used);
  return cutStart ? `…${kept}${pad}` : `${kept}…${pad}`;
}

/**
 * Parse a column list (`name,repo,ctx`). Throws an Error that names the bad key and the valid ones.
 * Repeated keys count once. STATUS is added at the end when it is missing (it is the free width).
 */
export function parseColumns(spec: string): ColumnKey[] {
  const out: ColumnKey[] = [];
  for (const raw of spec.split(",")) {
    const k = raw.trim().toLowerCase();
    if (!k) continue;
    if (!(COLUMN_KEYS as readonly string[]).includes(k)) throw new Error(`unknown column "${raw.trim()}"; columns: ${COLUMN_KEYS.join(", ")}`);
    if (!out.includes(k as ColumnKey)) out.push(k as ColumnKey);
  }
  if (out.length === 0) throw new Error(`no columns given; columns: ${COLUMN_KEYS.join(", ")}`);
  if (!out.includes("status")) out.push("status");
  return out;
}

/** RL-62: a `hideEmpty` column shows for 10 min after the last row value it had, so the columns do not jump. */
export const HIDE_EMPTY_MS = 10 * 60_000;

/** RL-62: when each `hideEmpty` column last had a value (one per TUI run; `shownColumns` updates it). */
export type EmptyMemo = { now: number; seen: Map<ColumnKey, number> };

/**
 * RL-62 REQ-62-27: `keys` without the `hideEmpty` columns no row of `sessions` has a value in. With `memo`
 * (hysteresis), a column that had a value stays until HIDE_EMPTY_MS after the last one; without it, the
 * choice is made from `sessions` alone.
 */
export function shownColumns(keys: readonly ColumnKey[], sessions: readonly Session[], memo?: EmptyMemo): ColumnKey[] {
  if (!keys.some((k) => COLUMNS[k].hideEmpty)) return [...keys];
  const hasValue = (k: ColumnKey) => (k === "sub" ? subCounts(sessions).size > 0 : true);
  return keys.filter((k) => {
    if (!COLUMNS[k].hideEmpty) return true;
    if (hasValue(k)) {
      memo?.seen.set(k, memo.now);
      return true;
    }
    const at = memo?.seen.get(k);
    return at !== undefined && memo !== undefined && memo.now - at < HIDE_EMPTY_MS;
  });
}

/** The columns that fit `width` (row indent included): drop from the right, keeping NAME, STATUS and AGE. */
export function fitColumns(keys: readonly ColumnKey[], width: number, indent: number): ColumnKey[] {
  const cols = [...keys];
  const need = () => indent + cols.reduce((n, k) => n + (k === "status" ? STATUS_MIN : COLUMNS[k].width), 0) + 2 * (cols.length - 1);
  while (need() > width) {
    let i = cols.length - 1;
    while (i >= 0 && KEEP.has(cols[i] as ColumnKey)) i--;
    if (i < 0) break;
    cols.splice(i, 1);
  }
  return cols;
}

/** RL-59 NAME width: the widest NAME gets when the row has spare width (its minimum is COLUMNS.name.width). */
export const NAME_MAX = 28;
/** RL-59 NAME width: NAME takes width from STATUS only while STATUS keeps at least this many columns. */
export const NAME_STATUS_KEEP = 60;

/** The width of each column of a row. */
export type ColumnWidths = Readonly<Partial<Record<ColumnKey, number>>>;

/**
 * The widths of the columns `keys` in a row of `rowWidth` characters (row indent included): every column its
 * fixed width, STATUS the rest. RL-59: NAME grows from its minimum up to NAME_MAX, never wider than
 * `longestName` (the widest NAME cell to show), taking width from STATUS only while STATUS keeps
 * NAME_STATUS_KEEP columns. Narrow rows and short names get exactly the fixed widths.
 */
export function columnWidths(keys: readonly ColumnKey[], rowWidth: number, indent: number, longestName = 0): Record<ColumnKey, number> {
  const out = {} as Record<ColumnKey, number>;
  let fixed = 0;
  for (const k of keys) {
    if (k === "status") continue;
    out[k] = COLUMNS[k].width;
    fixed += COLUMNS[k].width;
  }
  let status = Math.max(0, rowWidth - indent - fixed - 2 * (keys.length - 1));
  if (keys.includes("name") && keys.includes("status")) {
    const min = COLUMNS.name.width;
    const grow = Math.max(0, Math.min(NAME_MAX - min, longestName - min, status - NAME_STATUS_KEEP));
    out.name = min + grow;
    status -= grow;
  }
  out.status = status;
  return out;
}

/** RL-59: the widest NAME cell of `sessions` (REPO shown or not changes what NAME shows). */
export function longestName(sessions: readonly Session[], repoShown: boolean): number {
  let w = 0;
  for (const s of sessions) w = Math.max(w, textWidth(COLUMNS.name.cell(s, { now: 0, pending: 0, detail: "", repoShown })));
  return w;
}

/** The width STATUS gets in a row of `width` characters (NAME grown to `longest` where there is room). */
export function statusWidth(keys: readonly ColumnKey[], width: number, indent: number, longest = 0): number {
  return columnWidths(keys, width, indent, longest).status ?? 0;
}

/** The header line of the list (no indent); `widths`: the STATUS width, or every column's width (columnWidths). */
export function headerCells(keys: readonly ColumnKey[], widths: number | ColumnWidths): string {
  const w = (k: ColumnKey) => (typeof widths === "number" ? (k === "status" ? widths : COLUMNS[k].width) : (widths[k] ?? COLUMNS[k].width));
  return keys.map((k) => cell(COLUMNS[k].header, w(k), k === "status" ? false : COLUMNS[k].right)).join("  ");
}

// ---------------------------------------------------------------------------------------------
// The saved choice: ~/.config/mesh/tui.json, `{ "columns": ["name", …] }`.

export function tuiConfigPath(configDir: string): string {
  return join(configDir, "tui.json");
}

/** The saved columns, or undefined when there is no valid saved choice. */
export function loadColumns(configDir: string): ColumnKey[] | undefined {
  const p = tuiConfigPath(configDir);
  if (!existsSync(p)) return undefined;
  try {
    const j = JSON.parse(readFileSync(p, "utf8")) as { columns?: unknown };
    if (!Array.isArray(j.columns) || !j.columns.every((x) => typeof x === "string")) return undefined;
    // RL-62: a key this version does not know is dropped, not the whole list (a newer version may add columns).
    const known = j.columns.filter((x: string) => (COLUMN_KEYS as readonly string[]).includes(x.trim().toLowerCase()));
    if (known.length === 0) return undefined;
    const keys = parseColumns(known.join(","));
    // RL-62 REQ-62-27: an earlier default, saved as is, becomes today's default.
    return [DEFAULT_COLUMNS_0182, DEFAULT_COLUMNS_01102].some((d) => keys.join(",") === d.join(",")) ? [...DEFAULT_COLUMNS] : keys;
  } catch {
    return undefined;
  }
}

/** Save the columns; the other keys of tui.json stay. */
export function saveColumns(configDir: string, keys: readonly ColumnKey[]): void {
  const p = tuiConfigPath(configDir);
  let prev: Record<string, unknown> = {};
  try {
    const j: unknown = JSON.parse(readFileSync(p, "utf8"));
    if (typeof j === "object" && j !== null && !Array.isArray(j)) prev = j as Record<string, unknown>;
  } catch {
    // no file yet, or not JSON: write a new one
  }
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  writeFileSync(p, `${JSON.stringify({ ...prev, columns: keys }, null, 2)}\n`);
}

// ---------------------------------------------------------------------------------------------
// The `c` picker: every column, the shown ones first in their order.

export interface Picker {
  /** Every column key, in picker order. */
  order: ColumnKey[];
  on: Set<ColumnKey>;
  cursor: number;
}

export function openPicker(current: readonly ColumnKey[]): Picker {
  return { order: [...current, ...COLUMN_KEYS.filter((k) => !current.includes(k))], on: new Set(current), cursor: 0 };
}

/** The columns the picker would show, in order (STATUS always on). */
export function pickerColumns(p: Picker): ColumnKey[] {
  return p.order.filter((k) => p.on.has(k) || k === "status");
}

/** Apply a key to the picker. Returns "save", "cancel", or undefined (stay open). */
export function pickerKey(p: Picker, key: string): "save" | "cancel" | undefined {
  const at = p.order[p.cursor] as ColumnKey;
  if (key === "\x1b[A" || key === "k") p.cursor = Math.max(0, p.cursor - 1);
  else if (key === "\x1b[B" || key === "j") p.cursor = Math.min(p.order.length - 1, p.cursor + 1);
  else if (key === " ") {
    if (at !== "status") {
      if (p.on.has(at)) p.on.delete(at);
      else p.on.add(at);
    }
  } else if (key === "K" || key === "+") {
    if (p.cursor > 0) {
      [p.order[p.cursor - 1], p.order[p.cursor]] = [at, p.order[p.cursor - 1] as ColumnKey];
      p.cursor--;
    }
  } else if (key === "J" || key === "-") {
    if (p.cursor < p.order.length - 1) {
      [p.order[p.cursor + 1], p.order[p.cursor]] = [at, p.order[p.cursor + 1] as ColumnKey];
      p.cursor++;
    }
  } else if (key === "d") {
    const fresh = openPicker(DEFAULT_COLUMNS);
    p.order = fresh.order;
    p.on = fresh.on;
    p.cursor = 0;
  } else if (key === "\r") return "save";
  else if (key === "\x1b" || key === "q" || key === "c" || key === "\x03") return "cancel";
  return undefined;
}

export const PICKER_FOOTER = "↑↓ move · space show/hide · K/J move up/down · d defaults · ⏎ save · esc cancel";
