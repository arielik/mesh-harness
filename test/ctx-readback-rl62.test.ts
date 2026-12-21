// RL-62 WP3 (plan docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md §3.8 O3, REQ-62-30): the CTX
// read-back in growing windows from a transcript's end, on real files.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CTX_READ_WINDOWS, nodeVersionFs, readContextTokens } from "../src/daemon/claude-versions.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const usage = (input: number) => JSON.stringify({ type: "assistant", isSidechain: false, message: { usage: { input_tokens: input, cache_read_input_tokens: 50_000 } } });
const noiseLine = (i: number) => JSON.stringify({ type: "data-flow-records", i, pad: "x".repeat(900) });

/** A transcript file: `head` lines, then non-message lines until it is about `bytes` long. */
function transcript(head: string[], bytes: number): string {
  const d = mkdtempSync(join(tmpdir(), "mesh-rl62-ctx-"));
  dirs.push(d);
  const lines = [...head];
  let size = lines.join("\n").length;
  for (let i = 0; size < bytes; i++) {
    const l = noiseLine(i);
    lines.push(l);
    size += l.length + 1;
  }
  const path = join(d, "t.jsonl");
  writeFileSync(path, `${lines.join("\n")}\n`);
  return path;
}

/** The real tail, recording the window sizes asked for. */
function recordingTail(): { tail: (p: string, b: number) => string | undefined; asked: number[] } {
  const fs = nodeVersionFs();
  const asked: number[] = [];
  return { asked, tail: (p, b) => (asked.push(b), fs.tail(p, b)) };
}

describe("RL-62 REQ-62-30: readContextTokens", () => {
  it("windows are 64 KB, 512 KB and 4 MB", () => {
    expect(CTX_READ_WINDOWS).toEqual([64 * 1024, 512 * 1024, 4 * 1024 * 1024]);
  });

  it("finds a usage record in the last 64 KB with one read", () => {
    const path = transcript([], 200 * 1024);
    writeFileSync(path, `${noiseLine(0)}\n${usage(1000)}\n`, { flag: "a" });
    const t = recordingTail();
    expect(readContextTokens(path, t.tail)).toEqual({ read: true, tokens: 51_000 });
    expect(t.asked).toEqual([64 * 1024]);
  });

  it("a 1 MB transcript whose last 64 KB has no usage record: found at 512 KB", () => {
    // The usage record sits about 300 KB from the end.
    const path = transcript([usage(1), ...Array.from({ length: 800 }, (_, i) => noiseLine(i)), usage(2000)], 0);
    writeFileSync(path, Array.from({ length: 320 }, (_, i) => noiseLine(i)).join("\n") + "\n", { flag: "a" });
    const t = recordingTail();
    expect(readContextTokens(path, t.tail)).toEqual({ read: true, tokens: 52_000 });
    expect(t.asked).toEqual([64 * 1024, 512 * 1024]);
  });

  it("stops when the file is smaller than the window (no assistant turn yet: —)", () => {
    const path = transcript([JSON.stringify({ type: "user", message: { content: "hi" } })], 10 * 1024);
    const t = recordingTail();
    expect(readContextTokens(path, t.tail)).toEqual({ read: true, tokens: undefined });
    expect(t.asked).toEqual([64 * 1024]);
  });

  it("reads up to 4 MB and no further; a subagent's usage does not count", () => {
    const side = JSON.stringify({ type: "assistant", isSidechain: true, message: { usage: { input_tokens: 9 } } });
    const path = transcript([usage(7), side], 5 * 1024 * 1024);
    const t = recordingTail();
    expect(readContextTokens(path, t.tail)).toEqual({ read: true, tokens: undefined });
    expect(t.asked).toEqual(CTX_READ_WINDOWS);
  });

  it("a shorter window list (a kept value) stops at its end", () => {
    const path = transcript([usage(7)], 1024 * 1024);
    const t = recordingTail();
    expect(readContextTokens(path, t.tail, CTX_READ_WINDOWS.slice(0, 2))).toEqual({ read: true, tokens: undefined });
    expect(t.asked).toEqual([64 * 1024, 512 * 1024]);
  });

  it("an unreadable file is not a read", () => {
    const t = recordingTail();
    expect(readContextTokens("/nonexistent/rl62.jsonl", t.tail)).toEqual({ read: false, tokens: undefined });
  });
});
