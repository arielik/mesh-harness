/**
 * RL-58 WP6: the screen layer. It keeps the last frame it painted and writes only the lines that changed, with
 * cursor addressing, as one write wrapped in synchronized output (mode 2026). A frame that did not change writes
 * nothing. The caller builds frames as before (lines of text with SGR colour codes); this layer only decides
 * which bytes reach the terminal.
 *
 * Generic: it knows nothing of sessions or mesh. Regions name parts of the screen (list, panel, footer) so a
 * caller can skip a part it knows is unchanged without the cost of comparing its lines.
 */
import { textWidth } from "./columns.ts";

const ESC = "\x1b[";
/** Begin and end synchronized output (DEC private mode 2026); terminals without it ignore both. */
export const SYNC_BEGIN = "\x1b[?2026h";
export const SYNC_END = "\x1b[?2026l";
const RESET = "\x1b[0m";

/** What the screen writes to: a TTY stream or a test double. */
export interface ScreenOutput {
  write(data: string): unknown;
  columns?: number | undefined;
  rows?: number | undefined;
}

/** One named part of the screen. Rows and columns are 0-based. */
export interface Region {
  name: string;
  /** First screen row of the region. */
  row: number;
  /** First column; 0 by default. */
  col?: number | undefined;
  /** Columns the region owns; the screen width minus col by default. Shorter lines are padded to it. */
  width?: number | undefined;
  /** Rows the region owns; lines.length by default. Rows past the lines are cleared. */
  height?: number | undefined;
  lines: readonly string[];
  /**
   * Optional version of the content. When it equals the key of the last paint (and the layout is the same),
   * the region is skipped without comparing its lines. Leave it out to always compare.
   */
  key?: string | number | undefined;
}

/** Where to leave the terminal cursor after a paint (0-based). */
export interface CursorAt {
  row: number;
  col: number;
}

/** A frame: plain lines (one full-screen region named "main") or regions. */
export type Frame = readonly string[] | { regions: readonly Region[]; cursor?: CursorAt | undefined };

export interface ScreenStats {
  /** Paint calls, including those that wrote nothing. */
  frames: number;
  /** Paints that wrote at least one byte. */
  writes: number;
  /** Full repaints (first paint, resize, invalidate, a new region layout). */
  full: number;
  /** Bytes (UTF-8) written in total. */
  bytes: number;
  /** Of the last paint. */
  lastBytes: number;
  lastLines: number;
  lastMs: number;
  /** Slowest paint so far, in ms. */
  maxMs: number;
  /** Regions skipped by their key, in total. */
  skipped: number;
  /** Draw requests merged into an earlier pending one. */
  coalesced: number;
}

export interface ScreenOptions {
  /** Wrap each write in mode 2026 (default true). */
  sync?: boolean | undefined;
  /** Clock for paint time (default performance.now). */
  now?: (() => number) | undefined;
  /** How requestDraw defers a paint (default setImmediate: at most one paint per event-loop turn). */
  schedule?: ((fn: () => void) => void) | undefined;
}

/** True when MESH_TUI_STATS=1 asks for the stats corner. */
export function statsEnabled(env: Record<string, string | undefined>): boolean {
  return env.MESH_TUI_STATS === "1";
}

// eslint-disable-next-line no-control-regex -- SGR and OSC sequences
const SGR_OR_OSC = /\x1b\[[0-9;:?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

/** Terminal columns of a line that may hold SGR (and OSC 8) sequences. */
export function visibleWidth(line: string): number {
  return textWidth(line.includes("\x1b") ? line.replace(SGR_OR_OSC, "") : line);
}

/** A line that holds SGR codes and does not end in a reset gets one, so colour never leaks into the next write. */
function closed(line: string): string {
  if (!line.includes("\x1b[")) return line;
  return line.endsWith(RESET) || line.endsWith("\x1b[m") ? line : line + RESET;
}

interface Painted {
  key: string | number | undefined;
  lines: string[];
}

/**
 * The screen. Call paint() with each frame, or requestDraw() to merge several reasons to draw into one paint.
 * Call invalidate() after anything else wrote to the terminal (another program, leaving the alternate screen).
 */
export class Screen {
  readonly stats: ScreenStats = { frames: 0, writes: 0, full: 0, bytes: 0, lastBytes: 0, lastLines: 0, lastMs: 0, maxMs: 0, skipped: 0, coalesced: 0 };
  private readonly out: ScreenOutput;
  private readonly sync: boolean;
  private readonly clock: () => number;
  private readonly schedule: (fn: () => void) => void;
  private painted = new Map<string, Painted>();
  private layout = "";
  private size = "";
  private force = true;
  private pending: (() => Frame) | undefined;
  private cursorAt = "";

  constructor(out: ScreenOutput, opts: ScreenOptions = {}) {
    this.out = out;
    this.sync = opts.sync ?? true;
    this.clock = opts.now ?? (() => performance.now());
    this.schedule = opts.schedule ?? ((fn) => void setImmediate(fn));
  }

  /** The next paint repaints the whole screen. */
  invalidate(): void {
    this.force = true;
  }

  /** Same as invalidate(), for the resize handler (a size change is also noticed at paint). */
  resize(): void {
    this.force = true;
  }

  /** Drop a pending requestDraw (on exit). */
  cancel(): void {
    this.pending = undefined;
  }

  /** True while a requestDraw waits to be painted. */
  get drawPending(): boolean {
    return this.pending !== undefined;
  }

  /**
   * Ask for a paint of the frame build() returns. Requests made before that paint runs become one paint, of the
   * latest build function. Returns at once.
   */
  requestDraw(build: () => Frame): void {
    if (this.pending) {
      this.pending = build;
      this.stats.coalesced++;
      return;
    }
    this.pending = build;
    this.schedule(() => this.flush());
  }

  /** Paint a pending requestDraw now; returns the bytes written (0 when none was pending). */
  flush(): number {
    const build = this.pending;
    this.pending = undefined;
    return build ? this.paint(build()) : 0;
  }

  /** Paint a frame; returns the bytes written (0 when nothing changed). */
  paint(frame: Frame): number {
    const t0 = this.clock();
    const cols = Math.max(1, this.out.columns ?? 80);
    const rows = Math.max(1, this.out.rows ?? 24);
    let regions: readonly Region[];
    let cursor: CursorAt | undefined;
    if (isLines(frame)) regions = [{ name: "main", row: 0, height: rows, lines: frame }];
    else ({ regions, cursor } = frame);

    const size = `${cols}x${rows}`;
    let layout = "";
    for (const r of regions) layout += `${r.name}@${r.row},${r.col ?? 0},${r.width ?? ""},${r.height ?? r.lines.length}|`;
    const full = this.force || size !== this.size || layout !== this.layout;
    let body = full ? `${ESC}H${RESET}${ESC}2J` : "";
    if (full) this.painted = new Map();
    let lines = 0;
    for (const r of regions) {
      const prev = this.painted.get(r.name);
      if (!full && prev && r.key !== undefined && prev.key === r.key) {
        this.stats.skipped++;
        continue;
      }
      const col = r.col ?? 0;
      const width = r.width ?? cols - col;
      const height = r.height ?? r.lines.length;
      const fullWidth = col === 0 && width >= cols;
      const next: string[] = new Array<string>(height);
      for (let i = 0; i < height; i++) {
        const line = r.lines[i] ?? "";
        next[i] = line;
        const row = r.row + i;
        if (row >= rows || col >= cols) continue;
        if (full ? line === "" : prev?.lines[i] === line) continue;
        lines++;
        if (fullWidth) {
          // Clear, then write: an erase after a full-width line would hit its last cell (pending wrap).
          body += `${ESC}${row + 1};1H${ESC}2K${closed(line)}`;
        } else {
          const pad = width - visibleWidth(line);
          body += `${ESC}${row + 1};${col + 1}H${closed(line)}${pad > 0 ? " ".repeat(pad) : ""}`;
        }
      }
      this.painted.set(r.name, { key: r.key, lines: next });
    }
    const at = cursor ? `${ESC}${cursor.row + 1};${cursor.col + 1}H` : "";
    if (at !== "" && (body !== "" || at !== this.cursorAt)) body += at;
    this.cursorAt = at;
    this.force = false;
    this.size = size;
    this.layout = layout;

    const data = body === "" ? "" : this.sync ? SYNC_BEGIN + body + SYNC_END : body;
    if (data !== "") this.out.write(data);
    const bytes = data === "" ? 0 : Buffer.byteLength(data);
    const ms = this.clock() - t0;
    const s = this.stats;
    s.frames++;
    if (data !== "") s.writes++;
    if (full) s.full++;
    s.bytes += bytes;
    s.lastBytes = bytes;
    s.lastLines = lines;
    s.lastMs = ms;
    if (ms > s.maxMs) s.maxMs = ms;
    return bytes;
  }

  /** One short line for the MESH_TUI_STATS corner: the last paint's time, bytes and lines, then totals. */
  statsText(): string {
    const s = this.stats;
    return `paint ${s.lastMs.toFixed(2)} ms · ${s.lastBytes} B · ${s.lastLines} ln · ${s.writes}/${s.frames} writes · ${kb(s.bytes)}`;
  }
}

function isLines(frame: Frame): frame is readonly string[] {
  return Array.isArray(frame);
}

function kb(n: number): string {
  return n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
}
