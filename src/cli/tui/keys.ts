// RL-59 WP1: the TUI's input layer. One stdin chunk can hold several keys (key repeat under load, a
// paste, a slow SSH link), and one key can be split over two chunks. `splitKeys` cuts a chunk into
// keys; `createKeyReader` keeps the carry and the UTF-8 decoder between chunks; `createKeyQueue` runs
// one key at a time, so a key never runs while the previous key's action still awaits.
// Also here: the tmux `escape-time` check that `mesh doctor` and the TUI's one-time hint share.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { StringDecoder } from "node:string_decoder";

const ESC = "\x1b";
/** Bracketed paste markers (mode 2004): the terminal wraps a paste in these. */
export const PASTE_START = "\x1b[200~";
export const PASTE_END = "\x1b[201~";
/** Turn bracketed paste on and off (written with the alternate screen). */
export const PASTE_ON = "\x1b[?2004h";
export const PASTE_OFF = "\x1b[?2004l";

/** The wait before a chunk that ends in a partial escape sequence is taken as it is. */
export const PARTIAL_WAIT_MS = 30;
/** The wait for the rest of a bracketed paste that came in several chunks. */
export const PASTE_WAIT_MS = 500;

export interface SplitResult {
  /** Whole keys, in order: one character (a code point), a whole escape sequence, Alt+key, or a whole paste. */
  keys: string[];
  /** A partial escape sequence or paste at the end of the input, to put in front of the next chunk. */
  carry: string;
}

/** Whether `key` is a bracketed paste (`PASTE_START` … `PASTE_END`). */
export function isPaste(key: string): boolean {
  return key.startsWith(PASTE_START);
}

/** The text of a bracketed paste key (without the markers). */
export function pasteText(key: string): string {
  if (!isPaste(key)) return key;
  const body = key.slice(PASTE_START.length);
  return body.endsWith(PASTE_END) ? body.slice(0, -PASTE_END.length) : body;
}

const isParam = (c: number) => c >= 0x30 && c <= 0x3f;
const isInter = (c: number) => c >= 0x20 && c <= 0x2f;
const isFinal = (c: number) => c >= 0x40 && c <= 0x7e;

/**
 * The end (exclusive) of the escape sequence that starts at `i` (`s[i]` is ESC), or -1 when the input
 * ends before the sequence does.
 */
function seqEnd(s: string, i: number): number {
  const n = s.length;
  if (i + 1 >= n) return -1;
  const c1 = s[i + 1] as string;
  if (c1 === "[") {
    // A bracketed paste runs to its end marker.
    if (s.startsWith(PASTE_START, i)) {
      const e = s.indexOf(PASTE_END, i + PASTE_START.length);
      return e < 0 ? -1 : e + PASTE_END.length;
    }
    if (n - i < PASTE_START.length && PASTE_START.startsWith(s.slice(i))) return -1;
    // CSI: parameter bytes, intermediate bytes, one final byte (SGR mouse `ESC [ < b;x;y M` included).
    let j = i + 2;
    while (j < n && isParam(s.charCodeAt(j))) j++;
    while (j < n && isInter(s.charCodeAt(j))) j++;
    if (j >= n) return -1;
    const f = s.charCodeAt(j);
    if (!isFinal(f)) return j; // not a valid sequence: cut it before the stray byte
    // X10 mouse: `ESC [ M` and three bytes.
    if (j === i + 2 && f === 0x4d) return i + 6 <= n ? i + 6 : -1;
    return j + 1;
  }
  if (c1 === "O") {
    // SS3: optional digits and `;` (modifiers), one final byte.
    let j = i + 2;
    while (j < n && (isParam(s.charCodeAt(j)) || isInter(s.charCodeAt(j)))) j++;
    if (j >= n) return -1;
    return isFinal(s.charCodeAt(j)) ? j + 1 : j;
  }
  // RL-59 fix N5: ESC then any other key is Esc, then that key. The TUI has no Alt bindings, and Esc
  // followed fast by a key (over SSH, or tmux with a low escape-time) arrives in one chunk.
  return i + 1;
}

/**
 * Split `chunk` (after `carry`, the partial sequence the last call kept) into keys.
 *
 * - CSI (`ESC [ … final`, SGR mouse included) and SS3 (`ESC O x`) are one key each. `ESC x` is Esc, then x
 *   (RL-59 fix N5: no Alt bindings, and a fast Esc then a key must not be lost).
 * - Every other character is one key; a UTF-8 character outside the BMP (a surrogate pair) is one key.
 * - A bracketed paste (`ESC [200~ … ESC [201~`) is one key.
 * - A partial sequence at the end goes to `carry`, unless `flush` is set (the wait for the rest is over),
 *   then it is taken as it is. A lone ESC (the whole input is `ESC`) is Esc at once, never carried.
 */
export function splitKeys(chunk: string, carry = "", flush = false): SplitResult {
  const s = carry + chunk;
  const keys: string[] = [];
  if (s === ESC) return { keys: [ESC], carry: "" };
  let i = 0;
  while (i < s.length) {
    if (s[i] === ESC) {
      const e = seqEnd(s, i);
      if (e < 0) {
        if (!flush) return { keys, carry: s.slice(i) };
        // The wait is over: a paste cut short is still a paste; ESC alone is Esc, `ESC [` is one key that
        // matches nothing, and a longer sequence cut short is one key that matches nothing.
        const rest = s.slice(i);
        keys.push(rest.startsWith(PASTE_START) ? rest + PASTE_END : rest);
        return { keys, carry: "" };
      }
      keys.push(s.slice(i, e));
      i = e;
      continue;
    }
    const cp = s.codePointAt(i) as number;
    const w = cp > 0xffff ? 2 : 1;
    keys.push(s.slice(i, i + w));
    i += w;
  }
  return { keys, carry: "" };
}

export interface KeyReader {
  /** Feed one stdin chunk; whole keys go to `onKeys` at once, a partial sequence after a short wait. */
  feed(chunk: Buffer | string): void;
  /** Drop the carry and the pending wait (the TUI leaves the screen). */
  reset(): void;
}

/** A reader that keeps the UTF-8 decoder and the carry between chunks. */
export function createKeyReader(onKeys: (keys: string[]) => void, opts: { partialMs?: number; pasteMs?: number } = {}): KeyReader {
  let decoder = new StringDecoder("utf8");
  let carry = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const emit = (keys: string[]) => {
    if (keys.length > 0) onKeys(keys);
  };
  return {
    feed(chunk) {
      stop();
      const text = typeof chunk === "string" ? chunk : decoder.write(chunk);
      const r = splitKeys(text, carry);
      carry = r.carry;
      emit(r.keys);
      if (carry !== "") {
        const wait = carry.startsWith(PASTE_START) ? (opts.pasteMs ?? PASTE_WAIT_MS) : (opts.partialMs ?? PARTIAL_WAIT_MS);
        timer = setTimeout(() => {
          timer = undefined;
          const f = splitKeys("", carry, true);
          carry = "";
          emit(f.keys);
        }, wait);
      }
    },
    reset() {
      stop();
      carry = "";
      decoder = new StringDecoder("utf8");
    },
  };
}

export interface KeyQueue {
  /** Queue one key; it runs once every key queued before it has finished. */
  push(key: string): void;
  /** Drop the keys that have not started yet. */
  clear(): void;
  /** Resolves when the queue is empty (tests). */
  idle(): Promise<void>;
}

/** Run keys one at a time, in order; an error of one key goes to `onError` and the next key runs. */
export function createKeyQueue(handle: (key: string) => Promise<unknown> | unknown, onError: (e: unknown) => void = () => undefined): KeyQueue {
  let tail: Promise<void> = Promise.resolve();
  let gen = 0;
  return {
    push(key) {
      const g = gen;
      tail = tail.then(async () => {
        if (g !== gen) return;
        try {
          await handle(key);
        } catch (e) {
          onError(e);
        }
      });
    },
    clear() {
      gen++;
    },
    idle() {
      return tail;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// tmux `escape-time`: how long tmux holds an Esc before the pane sees it (500 ms before tmux 3.5).

/** Above this, Esc feels slow; `mesh doctor` warns and the TUI hints once. */
export const ESCAPE_TIME_MAX_MS = 50;
export const ESCAPE_TIME_FIX = "set -s escape-time 10";

type TmuxRunner = (cmd: string, args: readonly string[], opts?: { timeoutMs?: number }) => Promise<{ code: number; stdout: string }>;

/** tmux's `escape-time` in ms, or undefined when tmux is not running (or not installed). */
export async function tmuxEscapeTime(runner: TmuxRunner): Promise<number | undefined> {
  const r = await runner("tmux", ["show", "-sv", "escape-time"], { timeoutMs: 5_000 }).catch(() => undefined);
  if (!r || r.code !== 0) return undefined;
  const t = r.stdout.trim();
  return /^\d+$/.test(t) ? Number(t) : undefined;
}

/** The doctor line and the TUI hint for a slow `escape-time`. */
export function escapeTimeText(ms: number): string {
  return `tmux escape-time is ${ms} ms: Esc waits that long in tmux; add \`${ESCAPE_TIME_FIX}\` to ~/.tmux.conf (and run tmux ${ESCAPE_TIME_FIX})`;
}

/** RL-62 REQ-62-32: the TUI's short form, shown in the notice slot (the full text stays in `mesh doctor`). */
export function escapeTimeNotice(ms: number): string {
  return `tmux escape-time is ${ms} ms: Esc is slow · mesh doctor shows the fix`;
}

/** RL-62 REQ-62-32: how long the TUI shows the escape-time notice. */
export const ESCAPE_NOTICE_MS = 20_000;

/** The key in tui.json that records that the TUI showed the hint. */
export const ESCAPE_HINT_KEY = "escapeTimeHintShown";

function readTuiJson(configDir: string): Record<string, unknown> {
  try {
    const j: unknown = JSON.parse(readFileSync(join(configDir, "tui.json"), "utf8"));
    if (typeof j === "object" && j !== null && !Array.isArray(j)) return j as Record<string, unknown>;
  } catch {
    // no file yet, or not JSON
  }
  return {};
}

/**
 * The TUI's one-time hint: the text when tmux runs with `escape-time` above 50 ms and the hint was not
 * shown before, else undefined. `markShown` records it in tui.json (the other keys stay).
 */
export async function escapeTimeHint(opts: { configDir: string; runner: TmuxRunner; inTmux: boolean }): Promise<{ text: string; markShown(): void } | undefined> {
  if (!opts.inTmux) return undefined;
  if (readTuiJson(opts.configDir)[ESCAPE_HINT_KEY] === true) return undefined;
  const ms = await tmuxEscapeTime(opts.runner);
  if (ms === undefined || ms <= ESCAPE_TIME_MAX_MS) return undefined;
  return {
    text: escapeTimeNotice(ms),
    markShown() {
      const p = join(opts.configDir, "tui.json");
      try {
        mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
        writeFileSync(p, `${JSON.stringify({ ...readTuiJson(opts.configDir), [ESCAPE_HINT_KEY]: true }, null, 2)}\n`);
      } catch {
        // a read-only config folder: the hint shows again next time
      }
    },
  };
}
