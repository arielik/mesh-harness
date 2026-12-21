import { describe, expect, it } from "vitest";
import type { Session } from "../../protocol/index.ts";
import { renderAideLine, renderAidePrompt } from "./aideline.ts";
import { cpWidth, textWidth } from "./columns.ts";
import { composeLayout } from "./layouts.ts";
import { claudeNotice, guardFit, guardWidth, listChrome, loginNotice, updateNotice, type View } from "./render.ts";
import { createTheme } from "./theme.ts";
import { Screen, statsEnabled, SYNC_BEGIN, SYNC_END, visibleWidth, type Frame, type Region } from "./screen.ts";

interface Cell {
  ch: string;
  sgr: string;
}

/** A small terminal model: CUP, ED 2, EL 0/2, SGR, mode 2026, autowrap with a pending-wrap state. */
class VT {
  grid: Cell[][] = [];
  r = 0;
  c = 0;
  sgr = "";
  wrap = false;
  syncDepth = 0;
  cols: number;
  rows: number;
  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    this.clear();
  }
  clear(): void {
    this.grid = Array.from({ length: this.rows }, () => this.blankRow());
  }
  blankRow(): Cell[] {
    return Array.from({ length: this.cols }, () => ({ ch: " ", sgr: "" }));
  }
  apply(data: string): void {
    let i = 0;
    while (i < data.length) {
      if (data[i] === "\x1b") {
        // eslint-disable-next-line no-control-regex -- terminal escapes
        const m = /^\x1b\[([?<]?)([0-9;]*)([A-Za-z])/.exec(data.slice(i));
        if (!m) throw new Error(`unknown escape at ${i}: ${JSON.stringify(data.slice(i, i + 10))}`);
        i += m[0].length;
        const [, priv, params, fin] = m as unknown as [string, string, string, string];
        if (priv === "?") {
          if (params !== "2026") throw new Error(`unexpected mode ${params}`);
          this.syncDepth += fin === "h" ? 1 : -1;
          continue;
        }
        if (fin === "H") {
          const [row, col] = params === "" ? [1, 1] : params.split(";").map(Number);
          this.r = (row ?? 1) - 1;
          this.c = (col ?? 1) - 1;
          this.wrap = false;
        } else if (fin === "J") {
          if (params !== "2") throw new Error("only ED 2");
          this.clear();
        } else if (fin === "K") {
          const row = this.grid[this.r] as Cell[];
          const from = params === "2" ? 0 : this.c;
          for (let k = from; k < this.cols; k++) row[k] = { ch: " ", sgr: "" };
          this.wrap = false;
        } else if (fin === "m") {
          if (params === "" || params === "0") this.sgr = "";
          else this.sgr += `[${params}]`;
        } else throw new Error(`unexpected CSI ${fin}`);
        continue;
      }
      const cp = data.codePointAt(i) as number;
      const ch = String.fromCodePoint(cp);
      i += ch.length;
      const w = cpWidth(cp);
      if (w === 0) continue;
      if (this.wrap || this.c + w > this.cols) {
        if (this.r + 1 >= this.rows) throw new Error("the screen would scroll");
        this.r++;
        this.c = 0;
        this.wrap = false;
      }
      const row = this.grid[this.r] as Cell[];
      row[this.c] = { ch, sgr: this.sgr };
      if (w === 2) row[this.c + 1] = { ch: "", sgr: this.sgr };
      this.c += w;
      if (this.c >= this.cols) {
        this.c = this.cols - 1;
        this.wrap = true;
      }
    }
  }
  dump(): string[] {
    return this.grid.map((row) => row.map((c) => (c.sgr ? `${c.sgr}${c.ch}` : c.ch)).join(""));
  }
}

/** What the screen should show: each line written on a fresh terminal at its place. */
function expected(cols: number, rows: number, regions: readonly Region[]): string[] {
  const vt = new VT(cols, rows);
  for (const r of regions) {
    r.lines.forEach((line, i) => {
      if (r.row + i >= rows || line === "") return;
      vt.apply(`\x1b[${r.row + i + 1};${(r.col ?? 0) + 1}H${line}\x1b[0m`);
    });
  }
  return vt.dump();
}

class Out {
  writes: string[] = [];
  columns: number;
  rows: number;
  constructor(columns: number, rows: number) {
    this.columns = columns;
    this.rows = rows;
  }
  write(d: string): boolean {
    this.writes.push(d);
    return true;
  }
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const WORDS = ["auth-fix", "api-server", "◐", "●", "✓", "permission: Bash", "38%", "2.1.353", "12m", "日本", "on", "·", "—"];
const COLORS = ["\x1b[33m", "\x1b[2m", "\x1b[1m", "\x1b[38;5;111m", "\x1b[38;2;122;162;247m"];

/** A line of exactly width columns or shorter, some with colour. */
function randomLine(r: () => number, width: number): string {
  if (r() < 0.1) return "";
  let out = "";
  let w = 0;
  const target = r() < 0.3 ? width : Math.floor(r() * width);
  while (w < target) {
    let word = WORDS[Math.floor(r() * WORDS.length)] as string;
    while (w + visibleWidth(word) > target && word.length) word = [...word].slice(0, -1).join("");
    if (!word) {
      out += " ".repeat(target - w);
      break;
    }
    const color = r() < 0.3 ? (COLORS[Math.floor(r() * COLORS.length)] as string) : "";
    out += color ? `${color}${word}\x1b[0m` : word;
    w += visibleWidth(word);
    if (w < target) {
      out += " ";
      w++;
    }
  }
  return out;
}

describe("Screen line diff", () => {
  it("leaves the terminal equal to the frame after every paint (random frames)", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = rng(seed);
      const out = new Out(60, 20);
      const vt = new VT(60, 20);
      const screen = new Screen(out);
      let frame = Array.from({ length: 20 }, () => randomLine(r, 60));
      for (let n = 0; n < 60; n++) {
        const before = out.writes.length;
        screen.paint(frame);
        for (const w of out.writes.slice(before)) vt.apply(w);
        expect(vt.dump()).toEqual(expected(60, 20, [{ name: "main", row: 0, lines: frame }]));
        expect(vt.syncDepth).toBe(0);
        frame = frame.map((l) => (r() < 0.15 ? randomLine(r, 60) : l));
        if (r() < 0.1) frame = frame.slice(0, Math.floor(r() * 20));
        else if (frame.length < 20 && r() < 0.5) frame = [...frame, ...Array.from({ length: 20 - frame.length }, () => randomLine(r, 60))];
      }
    }
  });

  it("writes only changed lines, with cursor addressing", () => {
    const out = new Out(40, 5);
    const screen = new Screen(out);
    screen.paint(["a", "b", "c", "d", "e"]);
    const n = screen.paint(["a", "B", "c", "d", "E"]);
    expect(n).toBeGreaterThan(0);
    const last = out.writes.at(-1) as string;
    expect(last).toBe(`${SYNC_BEGIN}\x1b[2;1H\x1b[2KB\x1b[5;1H\x1b[2KE${SYNC_END}`);
    expect(screen.stats.lastLines).toBe(2);
  });

  it("clears rows a shorter frame no longer uses", () => {
    const out = new Out(20, 4);
    const vt = new VT(20, 4);
    const screen = new Screen(out);
    screen.paint(["one", "two", "three", "four"]);
    screen.paint(["one"]);
    for (const w of out.writes) vt.apply(w);
    expect(vt.dump()).toEqual(expected(20, 4, [{ name: "main", row: 0, lines: ["one"] }]));
  });

  it("keeps the last cell of a full-width line (no erase after it)", () => {
    const out = new Out(5, 2);
    const vt = new VT(5, 2);
    const screen = new Screen(out);
    screen.paint(["abcde", "x"]);
    screen.paint(["abcdX", "y"]);
    for (const w of out.writes) vt.apply(w);
    expect(vt.dump()).toEqual(["abcdX", "y    "]);
  });

  it("writes 0 bytes and calls write not at all for an unchanged frame", () => {
    const out = new Out(80, 10);
    const screen = new Screen(out);
    const frame = Array.from({ length: 10 }, (_, i) => `\x1b[33mrow ${i}\x1b[0m`);
    expect(screen.paint(frame)).toBeGreaterThan(0);
    const writes = out.writes.length;
    expect(screen.paint([...frame])).toBe(0);
    expect(screen.paint([...frame])).toBe(0);
    expect(out.writes.length).toBe(writes);
    expect(screen.stats).toMatchObject({ frames: 3, writes: 1, lastBytes: 0, lastLines: 0 });
  });

  it("repaints the whole screen on resize and on invalidate", () => {
    const out = new Out(30, 6);
    const screen = new Screen(out);
    const frame = ["alpha", "beta", "gamma"];
    screen.paint(frame);
    out.columns = 20;
    out.rows = 4;
    expect(screen.paint(frame)).toBeGreaterThan(0);
    const last = out.writes.at(-1) as string;
    expect(last).toContain("\x1b[2J");
    const vt = new VT(20, 4);
    vt.apply(last);
    expect(vt.dump()).toEqual(expected(20, 4, [{ name: "main", row: 0, lines: frame }]));
    expect(screen.paint(frame)).toBe(0);
    screen.invalidate();
    expect(screen.paint(frame)).toBeGreaterThan(0);
    expect(out.writes.at(-1)).toContain("\x1b[2J");
    screen.resize();
    screen.paint(frame);
    expect(screen.stats.full).toBe(4);
  });

  it("wraps every write in mode 2026, one write per paint, and can be told not to", () => {
    const out = new Out(20, 3);
    const screen = new Screen(out);
    screen.paint(["a", "b"]);
    screen.paint(["a", "c"]);
    expect(out.writes).toHaveLength(2);
    for (const w of out.writes) {
      expect(w.startsWith(SYNC_BEGIN)).toBe(true);
      expect(w.endsWith(SYNC_END)).toBe(true);
      expect(w.split(SYNC_BEGIN)).toHaveLength(2);
    }
    const plain = new Out(20, 3);
    new Screen(plain, { sync: false }).paint(["a"]);
    expect(plain.writes[0]).not.toContain("2026");
  });

  it("closes a line that leaves colour on, so it does not leak", () => {
    const out = new Out(20, 2);
    const screen = new Screen(out);
    screen.paint(["\x1b[31mred", "plain"]);
    expect(out.writes[0]).toContain("red\x1b[0m");
  });
});

describe("Screen regions", () => {
  const W = 50;
  const H = 8;
  const layout = (list: string[], panel: string[], footer: string, keys: { list?: number; panel?: number } = {}): Frame => ({
    regions: [
      { name: "list", row: 0, col: 0, width: 30, height: 7, lines: list, key: keys.list },
      { name: "panel", row: 0, col: 31, width: 19, height: 7, lines: panel, key: keys.panel },
      { name: "footer", row: 7, lines: [footer] },
    ],
  });
  const regionsOf = (f: Frame): readonly Region[] => (Array.isArray(f) ? [] : (f as { regions: readonly Region[] }).regions);

  it("paints side-by-side regions and pads short lines to the region width", () => {
    const out = new Out(W, H);
    const vt = new VT(W, H);
    const screen = new Screen(out);
    let f = layout(["› ● auth-fix", "  ◐ docs"], ["STEP G12", "turn 7"], "q quit");
    screen.paint(f);
    f = layout(["  ● auth-fix", "› ◐ docs"], ["STEP", "turn 8 · longer"], "q quit");
    screen.paint(f);
    for (const w of out.writes) vt.apply(w);
    expect(vt.dump()).toEqual(expected(W, H, regionsOf(f)));
    expect(screen.stats.lastLines).toBe(4);
  });

  it("skips a region whose key did not change without reading its lines", () => {
    const out = new Out(W, H);
    const screen = new Screen(out);
    screen.paint(layout(["a"], ["p1"], "f", { list: 1, panel: 1 }));
    const n = screen.paint(layout(["CHANGED but same key"], ["p2"], "f", { list: 1, panel: 2 }));
    const last = out.writes.at(-1) as string;
    expect(n).toBeGreaterThan(0);
    expect(last).not.toContain("CHANGED");
    expect(last).toContain("p2");
    expect(screen.stats.skipped).toBe(1);
    expect(screen.paint(layout(["a"], ["p2"], "f", { list: 1, panel: 2 }))).toBe(0);
    expect(screen.stats.skipped).toBe(3);
  });

  it("repaints everything when the region layout changes", () => {
    const out = new Out(W, H);
    const vt = new VT(W, H);
    const screen = new Screen(out);
    screen.paint(layout(["a"], ["p"], "f"));
    const wide: Frame = { regions: [{ name: "list", row: 0, height: 7, lines: ["a"] }, { name: "footer", row: 7, lines: ["f"] }] };
    screen.paint(wide);
    expect(out.writes.at(-1)).toContain("\x1b[2J");
    for (const w of out.writes) vt.apply(w);
    expect(vt.dump()).toEqual(expected(W, H, regionsOf(wide)));
  });

  it("parks the cursor where asked, and only writes when it moves or lines change", () => {
    const out = new Out(W, H);
    const screen = new Screen(out);
    const f = (col: number): Frame => ({ regions: [{ name: "main", row: 0, lines: ["ask › hi"] }], cursor: { row: 0, col } });
    screen.paint(f(8));
    expect(out.writes.at(-1)).toContain("\x1b[1;9H");
    expect(screen.paint(f(8))).toBe(0);
    expect(screen.paint(f(9))).toBeGreaterThan(0);
    expect(out.writes.at(-1)).toBe(`${SYNC_BEGIN}\x1b[1;10H${SYNC_END}`);
  });
});

describe("Screen requestDraw", () => {
  it("merges requests into one paint of the latest frame", () => {
    const queue: (() => void)[] = [];
    const out = new Out(20, 3);
    const screen = new Screen(out, { schedule: (fn) => queue.push(fn) });
    screen.requestDraw(() => ["one"]);
    screen.requestDraw(() => ["two"]);
    screen.requestDraw(() => ["three"]);
    expect(queue).toHaveLength(1);
    expect(screen.drawPending).toBe(true);
    queue.shift()?.();
    expect(out.writes).toHaveLength(1);
    expect(out.writes[0]).toContain("three");
    expect(out.writes[0]).not.toContain("two");
    expect(screen.stats.coalesced).toBe(2);
    expect(screen.flush()).toBe(0);
  });

  it("paints once per event-loop turn with the default scheduler", async () => {
    const out = new Out(20, 3);
    const screen = new Screen(out);
    for (let i = 0; i < 10; i++) screen.requestDraw(() => [`n ${i}`]);
    await new Promise((r) => setImmediate(r));
    expect(out.writes).toHaveLength(1);
    expect(out.writes[0]).toContain("n 9");
  });

  it("cancel drops a pending draw", () => {
    const queue: (() => void)[] = [];
    const out = new Out(20, 3);
    const screen = new Screen(out, { schedule: (fn) => queue.push(fn) });
    screen.requestDraw(() => ["x"]);
    screen.cancel();
    queue.shift()?.();
    expect(out.writes).toHaveLength(0);
  });
});

describe("Screen stats", () => {
  it("reads MESH_TUI_STATS and counts bytes, lines and time", () => {
    expect(statsEnabled({ MESH_TUI_STATS: "1" })).toBe(true);
    expect(statsEnabled({})).toBe(false);
    let t = 0;
    const out = new Out(20, 3);
    const screen = new Screen(out, { now: () => (t += 0.5) });
    const n = screen.paint(["é", "b"]);
    expect(screen.stats.bytes).toBe(n);
    expect(n).toBe(Buffer.byteLength(out.writes[0] as string));
    expect(screen.stats.lastMs).toBe(0.5);
    expect(screen.statsText()).toMatch(/^paint 0\.50 ms · \d+ B · 2 ln · 1\/1 writes · \d+ B$/);
  });
});

describe("Screen budget", () => {
  it("diffs 200 sessions' worth of lines in under 2 ms", () => {
    const rows = 200;
    const width = 200;
    const r = rng(7);
    const out = new Out(width, rows);
    const screen = new Screen(out);
    const frames = Array.from({ length: 21 }, () => Array.from({ length: rows }, () => randomLine(r, width)));
    // Each later frame changes 4 lines of the one before, like a real tick.
    for (let k = 1; k < frames.length; k++) {
      const f = [...(frames[k - 1] as string[])];
      for (let j = 0; j < 4; j++) f[Math.floor(r() * rows)] = randomLine(r, width);
      frames[k] = f;
    }
    for (let i = 0; i < 50; i++) screen.paint(frames[i % 2] as string[]);
    const times: number[] = [];
    for (let i = 1; i < frames.length; i++) {
      const t0 = performance.now();
      screen.paint(frames[i] as string[]);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length / 2)]).toBeLessThan(2);
    const t0 = performance.now();
    expect(screen.paint(frames.at(-1) as string[])).toBe(0);
    expect(performance.now() - t0).toBeLessThan(2);
  });
});

describe("RL-62 REQ-62-35 chrome fits with ambiguous glyphs counted 2", () => {
  const NOW = Date.now();
  const sess = (i: number, o: Partial<Session> = {}): Session =>
    ({ sid: `s${i}`, claudeSessionIds: [`c${i}`], cwd: `/w/r${i}`, kind: "interactive", state: "idle", quiet: false, startedAt: NOW - 60_000, lastEventAt: NOW - 1_000, turns: 1, humanPrompts: 1, seenByReconciler: true, name: `n${i}`, ...o }) as Session;
  const sessions = [sess(1, { state: "needs_you", needs: "permission" }), sess(2, { state: "working" }), sess(3, { state: "ended", endedReason: "other" })];
  const th = createTheme({ COLORTERM: "truecolor" });
  const aide = { kind: "answer", id: 14, at: NOW - 60_000, text: "↑ 3 sessions wait on you; ▲ the oldest is n1 ⏎ ".repeat(8) } as const;

  it("test_RL62_REQ35_chrome_lines_fit_at_200_120_96", () => {
    for (const width of [200, 120, 96]) {
      for (const layout of ["list", "band", "detail"] as const) {
        for (const row of ["session", "parent-open", "child", "ended", "item", "debrief"] as const) {
          const v: View = {
            sessions,
            messages: [],
            now: NOW,
            width,
            height: 30,
            header: "mesh 0.1.83 · dev01",
            color: true,
            theme: th,
            selected: "s1",
            row,
            find: "n",
            killKey: true,
            upgradeKey: true,
            loginKey: true,
            aide: { text: "aide stopped", dim: true },
            notice: updateNotice({ version: "0.1.82", daemon: "0.1.82", update: { latest: "0.1.83", target: "0.1.83", checkedAt: NOW } as never, manual: "source checkout" }, width, true),
            login: loginNotice({ hub: "auth-failed", mode: "team", hubUrl: "https://hub.example" }, width, true),
            claudeNotice: claudeNotice(2, "2.1.353", width, true),
            tmuxNotice: "tmux escape-time is 500 ms: Esc is slow · mesh doctor shows the fix ↑↓ ⏎ ▲ ◆".repeat(3),
            aideLine: renderAideLine(aide, width, th),
            status: "⏎ ↑↓ ← → ▲ ◆ ".repeat(40),
          };
          const f = composeLayout({ view: v, layout, forYou: [] });
          const chrome = f.regions.filter((r) => r.name === "chrome" || r.name === "head" || r.name === "main");
          expect(chrome.length).toBeGreaterThan(0);
          const lines = f.regions.find((r) => r.name === "main") ? [f.lines[0] ?? "", ...listChrome(v)] : chrome.flatMap((r) => r.lines);
          for (const l of lines) expect(guardWidth(l), `${width} ${layout} ${row}: ${visibleWidth(l)} ${l}`).toBeLessThanOrEqual(width);
          // The hint line keeps its end.
          expect(lines.some((l) => l.includes("? keys · q quit"))).toBe(true);
          // A hints override (an opened item) and a confirm are cut the same way.
          for (const extra of [{ hints: "y approve plan v2 · d reject · ⏎ ← Esc back · ".repeat(6) }, { confirm: "Restart n1 on 2.1.353? ⏎ ".repeat(12) }]) {
            for (const l of listChrome({ ...v, ...extra })) expect(guardWidth(l)).toBeLessThanOrEqual(width);
          }
        }
      }
      // The aide prompt fits too.
      expect(guardWidth(renderAidePrompt("x".repeat(400), width, th))).toBeLessThanOrEqual(width);
    }
  });

  it("test_RL62_REQ35_guardWidth: the ambiguous glyphs count 2, colour codes none", () => {
    expect(guardWidth("◆ ⏎ ↑↓ ▲ ← →")).toBe(textWidth("◆ ⏎ ↑↓ ▲ ← →") + 7);
    expect(guardWidth("\x1b[1mab\x1b[0m")).toBe(2);
    expect(guardFit("⏎ jump", 6)).toBe("⏎ jum");
    expect(guardFit("abc", 6)).toBe("abc");
  });
});
