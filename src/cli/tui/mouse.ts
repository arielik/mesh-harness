/**
 * RL-58 WP6: mouse input in SGR 1006 form. enableMouse asks the terminal for press, release and wheel reports
 * (mode 1000) in SGR encoding (mode 1006); disableMouse turns both off. Off by default: once a program asks for the
 * mouse, a plain drag no longer selects text, so the TUI turns it on only as a setting.
 *
 * Reports look like ESC [ < b ; x ; y M (press) or ... m (release); x and y are 1-based.
 */

/** Press and release (1000) in SGR encoding (1006). */
export const MOUSE_ON = "\x1b[?1000h\x1b[?1006h";
export const MOUSE_OFF = "\x1b[?1006l\x1b[?1000l";

export function enableMouse(out: { write(data: string): unknown }): void {
  out.write(MOUSE_ON);
}

export function disableMouse(out: { write(data: string): unknown }): void {
  out.write(MOUSE_OFF);
}

export type MouseKind = "press" | "release" | "wheel" | "move";

export interface MouseEvent {
  kind: MouseKind;
  /** 0-based screen row and column. */
  row: number;
  col: number;
  /** 0 left, 1 middle, 2 right (press, release, move); 3 for a move with no button. */
  button: number;
  /** For wheel: -1 up, 1 down (0 otherwise). Left and right wheel come as -2 and 2. */
  delta: number;
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
}

/** One SGR mouse report, anchored. */
// eslint-disable-next-line no-control-regex -- terminal reports start with ESC
const ONE = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/;
/** SGR mouse reports anywhere in a chunk. */
// eslint-disable-next-line no-control-regex -- terminal reports start with ESC
const ANY = /\x1b\[<(\d+);(\d+);(\d+)([Mm])/g;

function decode(b: number, x: number, y: number, final: string): MouseEvent | undefined {
  if (x < 1 || y < 1) return undefined;
  const mods = { shift: (b & 4) !== 0, alt: (b & 8) !== 0, ctrl: (b & 16) !== 0 };
  const base = b & 3;
  const pos = { row: y - 1, col: x - 1 };
  if (b & 64) {
    const delta = base === 0 ? -1 : base === 1 ? 1 : base === 2 ? -2 : 2;
    return { kind: "wheel", ...pos, button: base, delta, ...mods };
  }
  if (b & 32) return { kind: "move", ...pos, button: base, delta: 0, ...mods };
  return { kind: final === "M" ? "press" : "release", ...pos, button: base, delta: 0, ...mods };
}

/** One SGR mouse report as an event; undefined when the text is not exactly one report. */
export function parseMouse(seq: string): MouseEvent | undefined {
  const m = ONE.exec(seq);
  return m ? decode(Number(m[1]), Number(m[2]), Number(m[3]), m[4] as string) : undefined;
}

/** True when a key or chunk starts with an SGR mouse report. */
export function isMouse(s: string): boolean {
  return s.startsWith("\x1b[<");
}

/**
 * Take the mouse reports out of an input chunk: the events in order, and the rest of the chunk (keys) without
 * them. A report cut at the end of the chunk is left in rest for the key splitter's carry buffer.
 */
export function extractMouse(chunk: string): { events: MouseEvent[]; rest: string } {
  if (!chunk.includes("\x1b[<")) return { events: [], rest: chunk };
  const events: MouseEvent[] = [];
  const rest = chunk.replace(ANY, (_all, b: string, x: string, y: string, f: string) => {
    const e = decode(Number(b), Number(x), Number(y), f);
    if (e) events.push(e);
    return "";
  });
  return { events, rest };
}
