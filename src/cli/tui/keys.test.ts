// RL-59 WP1: the input layer (keys.ts): splitKeys, the reader's carry and wait, the serial key queue, and
// the tmux escape-time check with a fake runner. Nothing here starts tmux.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createKeyQueue, createKeyReader, ESCAPE_HINT_KEY, escapeTimeHint, escapeTimeNotice, escapeTimeText, isPaste, PASTE_END, PASTE_START, pasteText, splitKeys, tmuxEscapeTime } from "./keys.ts";

const ESC = "\x1b";
const UP = "\x1b[A";
const DOWN = "\x1b[B";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "mesh-keys-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.useRealTimers();
});

describe("RL-59 WP1 splitKeys", () => {
  it("test_RL59_WP1_burst_of_three_down_arrows", () => {
    expect(splitKeys(DOWN + DOWN + DOWN)).toEqual({ keys: [DOWN, DOWN, DOWN], carry: "" });
    expect(splitKeys("jjj").keys).toEqual(["j", "j", "j"]);
    expect(splitKeys(`${DOWN}u\r`).keys).toEqual([DOWN, "u", "\r"]);
  });

  it("test_RL59_WP1_csi_ss3_alt_and_mouse", () => {
    expect(splitKeys("\x1b[5~\x1b[6~\x1bOA\x1b[1;5C").keys).toEqual(["\x1b[5~", "\x1b[6~", "\x1bOA", "\x1b[1;5C"]);
    expect(splitKeys("\x1b[<0;12;5M\x1b[<0;12;5m\x1b[<64;3;4M").keys).toEqual(["\x1b[<0;12;5M", "\x1b[<0;12;5m", "\x1b[<64;3;4M"]);
    // RL-59 fix N5: ESC then a key is Esc, then the key (no Alt bindings).
    expect(splitKeys("\x1bxy").keys).toEqual([ESC, "x", "y"]);
    expect(splitKeys("\x03\x12\x7f").keys).toEqual(["\x03", "\x12", "\x7f"]);
    expect(splitKeys("\x1b\x1b[A").keys).toEqual([ESC, UP]);
  });

  it("test_RL59_WP1_utf8_characters", () => {
    expect(splitKeys("é漢😀a").keys).toEqual(["é", "漢", "😀", "a"]);
    expect(splitKeys("\x1bé").keys).toEqual([ESC, "é"]);
  });

  it("test_RL59_WP1_paste_is_one_key", () => {
    const paste = `${PASTE_START}ab\rc\x1bd\te${PASTE_END}`;
    const r = splitKeys(`j${paste}k`);
    expect(r.keys).toEqual(["j", paste, "k"]);
    expect(isPaste(paste)).toBe(true);
    expect(pasteText(paste)).toBe("ab\rc\x1bd\te");
    expect(isPaste("j")).toBe(false);
  });

  it("test_RL59_WP1_split_sequences_carry", () => {
    let r = splitKeys("j\x1b[");
    expect(r).toEqual({ keys: ["j"], carry: "\x1b[" });
    r = splitKeys("B", r.carry);
    expect(r).toEqual({ keys: [DOWN], carry: "" });
    r = splitKeys("\x1b[<0;1");
    expect(r).toEqual({ keys: [], carry: "\x1b[<0;1" });
    expect(splitKeys("2;5M", r.carry).keys).toEqual(["\x1b[<0;12;5M"]);
    r = splitKeys(`${PASTE_START}hello `);
    expect(r.keys).toEqual([]);
    r = splitKeys(`world${PASTE_END}x`, r.carry);
    expect(r.keys).toEqual([`${PASTE_START}hello world${PASTE_END}`, "x"]);
    // A paste marker itself split over chunks.
    r = splitKeys("\x1b[20");
    expect(r.carry).toBe("\x1b[20");
    expect(splitKeys(`0~a${PASTE_END}`, r.carry).keys).toEqual([`${PASTE_START}a${PASTE_END}`]);
    // Flushed after the wait: ESC [ is Alt+[, a cut paste is still a paste.
    expect(splitKeys("", "\x1b[", true).keys).toEqual(["\x1b["]);
    expect(splitKeys("", `${PASTE_START}ab`, true).keys).toEqual([`${PASTE_START}ab${PASTE_END}`]);
  });

  it("test_RL59_T3_fix_N5_esc_then_key_in_one_chunk", () => {
    // Esc then q pressed fast (one chunk over SSH): Esc closes, then q runs; neither is lost.
    expect(splitKeys("\x1bq").keys).toEqual([ESC, "q"]);
    expect(splitKeys("\x1bj\x1b[B").keys).toEqual([ESC, "j", DOWN]);
    // Real sequences are still one key.
    expect(splitKeys("\x1b[A\x1bOB").keys).toEqual([UP, "\x1bOB"]);
  });

  it("test_RL59_WP1_lone_esc_at_once", () => {
    expect(splitKeys(ESC)).toEqual({ keys: [ESC], carry: "" });
    // ESC at the end of a longer chunk may start a split sequence: carried.
    expect(splitKeys("j\x1b")).toEqual({ keys: ["j"], carry: ESC });
  });
});

describe("RL-59 WP1 createKeyReader", () => {
  it("test_RL59_WP1_reader_lone_esc_needs_no_timer", () => {
    const got: string[] = [];
    const r = createKeyReader((k) => got.push(...k));
    r.feed(Buffer.from(ESC));
    expect(got).toEqual([ESC]);
  });

  it("test_RL59_WP1_reader_utf8_split_across_chunks", () => {
    const got: string[] = [];
    const r = createKeyReader((k) => got.push(...k));
    const b = Buffer.from("漢😀");
    r.feed(b.subarray(0, 2));
    r.feed(b.subarray(2, 5));
    r.feed(b.subarray(5));
    expect(got).toEqual(["漢", "😀"]);
  });

  it("test_RL59_WP1_reader_split_sequence_and_wait", () => {
    vi.useFakeTimers();
    const got: string[] = [];
    const r = createKeyReader((k) => got.push(...k), { partialMs: 30 });
    r.feed(Buffer.from("\x1b["));
    expect(got).toEqual([]);
    r.feed(Buffer.from("B"));
    expect(got).toEqual([DOWN]);
    // Nothing follows: the partial sequence is taken as it is after the wait.
    r.feed(Buffer.from("j\x1b"));
    expect(got).toEqual([DOWN, "j"]);
    vi.advanceTimersByTime(29);
    expect(got).toEqual([DOWN, "j"]);
    vi.advanceTimersByTime(1);
    expect(got).toEqual([DOWN, "j", ESC]);
    // reset drops a carry and its wait.
    r.feed(Buffer.from("\x1b["));
    r.reset();
    vi.advanceTimersByTime(100);
    expect(got).toEqual([DOWN, "j", ESC]);
  });
});

describe("RL-59 WP1 createKeyQueue", () => {
  it("test_RL59_WP1_serial_queue_order", async () => {
    const log: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const q = createKeyQueue(async (k) => {
      log.push(`start ${k}`);
      if (k === "a") await gate;
      log.push(`end ${k}`);
    });
    q.push("a");
    q.push("b");
    q.push("c");
    await new Promise((r) => setTimeout(r, 10));
    expect(log).toEqual(["start a"]);
    release();
    await q.idle();
    expect(log).toEqual(["start a", "end a", "start b", "end b", "start c", "end c"]);
  });

  it("test_RL59_WP1_queue_error_and_clear", async () => {
    const log: string[] = [];
    const errors: unknown[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const q = createKeyQueue(
      async (k) => {
        if (k === "x") throw new Error("boom");
        if (k === "a") await gate;
        log.push(k);
      },
      (e) => errors.push(e),
    );
    q.push("x");
    q.push("a");
    q.push("b");
    await new Promise((r) => setTimeout(r, 10));
    // "a" has started; "b" has not and is dropped.
    q.clear();
    q.push("c");
    release();
    await q.idle();
    expect(errors).toHaveLength(1);
    expect(log).toEqual(["a", "c"]);
  });
});

describe("RL-59 WP1 tmux escape-time", () => {
  const fake = (stdout: string, code = 0) => vi.fn(async () => ({ code, stdout, stderr: "" }));

  it("test_RL59_WP1_escape_time_read", async () => {
    const run = fake("500\n");
    expect(await tmuxEscapeTime(run)).toBe(500);
    expect(run).toHaveBeenCalledWith("tmux", ["show", "-sv", "escape-time"], { timeoutMs: 5_000 });
    expect(await tmuxEscapeTime(fake("", 1))).toBeUndefined();
    expect(await tmuxEscapeTime(fake("no server running"))).toBeUndefined();
  });

  it("test_RL59_WP1_escape_hint_once", async () => {
    const dir = tmp();
    writeFileSync(join(dir, "tui.json"), JSON.stringify({ columns: ["name", "status"] }));
    expect(await escapeTimeHint({ configDir: dir, runner: fake("500"), inTmux: false })).toBeUndefined();
    expect(await escapeTimeHint({ configDir: dir, runner: fake("10"), inTmux: true })).toBeUndefined();
    const h = await escapeTimeHint({ configDir: dir, runner: fake("500"), inTmux: true });
    // RL-62 REQ-62-32: the TUI shows the short form; mesh doctor keeps the full text.
    expect(h?.text).toBe(escapeTimeNotice(500));
    expect(h?.text).toBe("tmux escape-time is 500 ms: Esc is slow · mesh doctor shows the fix");
    expect(escapeTimeText(500)).toContain("set -s escape-time 10");
    h?.markShown();
    const saved = JSON.parse(readFileSync(join(dir, "tui.json"), "utf8")) as Record<string, unknown>;
    expect(saved).toEqual({ columns: ["name", "status"], [ESCAPE_HINT_KEY]: true });
    expect(await escapeTimeHint({ configDir: dir, runner: fake("500"), inTmux: true })).toBeUndefined();
  });
});
