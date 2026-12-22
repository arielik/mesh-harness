// RL-59 T1: the screen layer in the TUI's draw path, the viewport, the `?` overlay, `/` find, CTX percent, the
// settings panel and tui.json, the theme, the mouse setting, the stats corner and the frame budget.
// Driven through `runTui` with a fake terminal (a small VT screen reads what it shows) and a fake DaemonClient.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VtScreen } from "../../../test/helpers/vt-screen.ts";
import type { DaemonClient } from "../client.ts";
import type { Session } from "../../protocol/index.ts";
import { ctxPercent, ctxWindowOf } from "./columns.ts";
import { MOUSE_OFF, MOUSE_ON } from "./mouse.ts";
import { keyLines, renderKeys, renderSettings } from "./overlays.ts";
import { findMatch, HINT_TAIL, hintLine, listHints, renderList, viewport } from "./render.ts";
import { ctxWindows, cycleSetting, DEFAULT_SETTINGS, layoutFor, loadSettings, saveSettings, settingsKey, type SavedSetting } from "./settings.ts";
import { createTheme, MESH_NIGHT } from "./theme.ts";
import { runTui, type TuiOptions } from "./tui.ts";

const NOW = Date.now();
const DOWN = "\x1b[B";
const UP = "\x1b[A";
const LEFT = "\x1b[D";
const ESC = "\x1b";
const ENTER = "\r";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const restore: (() => void)[] = [];
afterEach(() => {
  for (const f of restore.splice(0).reverse()) f();
});

function sess(i: number, o: Partial<Session> = {}): Session {
  return {
    sid: `s${String(i).padStart(3, "0")}`,
    claudeSessionIds: [`c${i}`],
    pid: 1000 + i,
    cwd: `/w/repo${i}`,
    kind: "interactive",
    state: "idle",
    quiet: false,
    // Days ago: AGE does not change while a test runs.
    startedAt: NOW - 5 * 86_400_000,
    lastEventAt: NOW - 3 * 86_400_000 - i * 1000,
    turns: 1,
    humanPrompts: 1,
    seenByReconciler: true,
    name: `sess${i}`,
    repo: { id: `r${i}`, name: `repo${i}` },
    ...o,
  } as Session;
}

interface Term {
  input: PassThrough & { isTTY?: boolean; setRawMode?: (b: boolean) => unknown; isRaw?: boolean };
  frames: string[];
  screen(): string;
  line(row: number): string;
  press(...keys: string[]): Promise<void>;
}

function fakeTerminal(columns = 120, rows = 30): Term {
  const input = new PassThrough() as Term["input"];
  input.isTTY = true;
  input.isRaw = false;
  input.setRawMode = (b: boolean) => {
    input.isRaw = b;
    return input;
  };
  (input as unknown as { ref: () => void; unref: () => void }).ref = () => undefined;
  (input as unknown as { ref: () => void; unref: () => void }).unref = () => undefined;
  const frames: string[] = [];
  const out = process.stdout as unknown as Record<string, unknown>;
  const saved = { isTTY: out.isTTY, columns: out.columns, rows: out.rows };
  const vt = new VtScreen(() => ({ width: Number(out.columns), height: Number(out.rows) }));
  const stdinDesc = Object.getOwnPropertyDescriptor(process, "stdin");
  Object.defineProperty(process, "stdin", { configurable: true, get: () => input });
  out.isTTY = true;
  out.columns = columns;
  out.rows = rows;
  const wr = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
    const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    frames.push(text);
    vt.write(text);
    return true;
  }) as typeof process.stdout.write);
  restore.push(() => {
    wr.mockRestore();
    if (stdinDesc) Object.defineProperty(process, "stdin", stdinDesc);
    out.isTTY = saved.isTTY;
    out.columns = saved.columns;
    out.rows = saved.rows;
  });
  return {
    input,
    frames,
    screen: () => vt.text(),
    line: (r) => vt.line(r),
    press: async (...keys) => {
      for (const k of keys) {
        input.write(k);
        await sleep(30);
      }
    },
  };
}

function fakeClient(sessions: Session[]): { client: DaemonClient; calls: string[] } {
  const calls: string[] = [];
  const rec =
    <T,>(name: string, f: () => T) =>
    async () => {
      calls.push(name);
      return f();
    };
  const client = {
    sessions: rec("sessions", () => ({ sessions, messages: [] })),
    reconcile: rec("reconcile", () => ({ sessions, messages: [] })),
    status: rec("status", () => ({ hub: "ok", mode: "team", version: "test" })),
    offers: rec("offers", () => []),
    debriefs: rec("debriefs", () => ({ debriefs: [], decided: [] })),
    runs: rec("runs", () => []),
  } as unknown as DaemonClient;
  return { client, calls };
}

async function start(sessions: Session[], o: Partial<TuiOptions> = {}, size: [number, number] = [120, 30]) {
  const t = fakeTerminal(...size);
  const f = fakeClient(sessions);
  const done = runTui(f.client, { header: "mesh test", env: {}, ...o });
  done.catch(() => undefined);
  await sleep(150);
  return {
    t,
    f,
    done,
    stop: async () => {
      t.input.write("\x03");
      await Promise.race([done.catch(() => 0), sleep(500)]);
    },
  };
}

describe("RL-59 T1 screen layer and viewport", () => {
  it("test_RL59_T1_zero_bytes_on_unchanged_frame through the real draw path", async () => {
    const s = await start([sess(1), sess(2), sess(3, { state: "needs_you" })]);
    await sleep(1_100);
    const before = s.t.frames.length;
    const sessionsBefore = s.f.calls.filter((c) => c === "sessions").length;
    // Two refresh ticks with the same data: each draws, none writes.
    await sleep(2_100);
    const after = s.t.frames.length;
    const sessionsAfter = s.f.calls.filter((c) => c === "sessions").length;
    // A key that moves the cursor writes the two rows that changed and the hint line (the idle row adds x kill), not the frame.
    await s.t.press("j");
    const moved = s.t.frames.slice(after).join("");
    await s.stop();
    expect(sessionsAfter).toBeGreaterThanOrEqual(sessionsBefore + 2);
    expect(after).toBe(before);
    expect(moved).toContain("\x1b[?2026h");
    // eslint-disable-next-line no-control-regex -- cursor moves
    expect(moved.match(/\x1b\[\d+;1H/g)?.length).toBe(3);
    expect(moved).not.toContain("\x1b[2J");
  }, 10_000);

  it("test_RL59_T1_viewport_follows_cursor: j moves past the bottom, the list scrolls with ↑/↓ markers", async () => {
    const list = Array.from({ length: 40 }, (_, i) => sess(i + 1));
    const s = await start(list, {}, [100, 20]);
    const first = s.t.screen();
    for (let i = 0; i < 25; i++) s.t.input.write("j");
    await sleep(150);
    const down = s.t.screen();
    await s.t.press(...Array.from({ length: 25 }, () => "k"));
    await sleep(100);
    const up = s.t.screen();
    await s.stop();
    expect(first).toContain("› ○ sess1");
    expect(first).toMatch(/↓ \d+ more lines \(j \/ ↓ scrolls\)/);
    expect(first).not.toMatch(/↑ \d+ more/);
    // 25 rows down: sess26 is selected and in view, with lines above it.
    expect(down).toContain("› ○ sess26");
    expect(down).toMatch(/↑ \d+ more lines/);
    expect(down.split("\n").length).toBe(20);
    expect(up).toContain("› ○ sess1");
    expect(up).toContain("IDLE (40)");
  });

  it("test_RL59_T1_viewport (pure): moves as little as it can, keeps the head with the first row", () => {
    expect(viewport(5, 4, 10)).toEqual({ top: 0, shown: 5, above: 0, below: 0 });
    const a = viewport(100, 0, 10);
    expect(a).toEqual({ top: 0, shown: 9, above: 0, below: 91 });
    const b = viewport(100, 9, 10, a.top);
    expect(b.top + b.shown).toBeGreaterThan(9);
    expect(b.top).toBeGreaterThan(0);
    // Moving up one inside the view does not scroll.
    expect(viewport(100, 8, 10, b.top).top).toBe(b.top);
    // The end: no empty lines under the last item.
    const end = viewport(100, 99, 10, 0);
    expect(end.top + end.shown).toBe(100);
    expect(end.below).toBe(0);
    // lead: the group head above the cursor shows with it.
    expect(viewport(100, 50, 10, 60, 1).top).toBe(49);
  });

  it("test_RL59_T1_render_budget_200_sessions: the frame builds in under 2 ms; only visible rows are built", () => {
    const list = Array.from({ length: 200 }, (_, i) => sess(i + 1, { state: i % 7 === 0 ? "needs_you" : i % 5 === 0 ? "working" : "idle", ctxTokens: 1000 * i }));
    const theme = createTheme({ COLORTERM: "truecolor" });
    const view = { sessions: list, messages: [], now: NOW, width: 140, height: 40, header: "mesh", color: true, theme, selected: "s150" };
    for (let i = 0; i < 20; i++) renderList(view);
    const n = 100;
    const t0 = performance.now();
    let frame = renderList(view);
    for (let i = 1; i < n; i++) frame = renderList({ ...view, top: frame.top });
    const ms = (performance.now() - t0) / n;
    expect(frame.lines).toHaveLength(40);
    expect(frame.sidAt.filter(Boolean).length).toBeLessThan(40);
    expect(ms).toBeLessThan(2);
  });
});

describe("RL-59 T1 keys: ? overlay, hint line, find, Esc alternatives", () => {
  it("test_RL59_T1_keys_overlay: ? lists every key; ?, q, Esc and ← close it; q does not quit there", async () => {
    const s = await start([sess(1)]);
    await s.t.press("?");
    const shown = s.t.screen();
    await s.t.press("q");
    const back = s.t.screen();
    await s.t.press("?", ESC);
    const esc = s.t.screen();
    await s.t.press("?", LEFT);
    const left = s.t.screen();
    let ended = false;
    void s.done.then(() => (ended = true));
    await sleep(20);
    const endedBeforeStop = ended;
    await s.stop();
    expect(shown).toContain("mesh test · KEYS");
    // RL-62 REQ-62-6/7: every key, the SUB-SESSIONS and DEBRIEFS sections too (the overlay scrolls: read it whole).
    const all = keyLines(120).join("\n");
    for (const k of ["/ find", "⏎ jump", "s say", "a autopilot", "L labels", "n take the next ready step", "U restart", "x kill", "t ask the aide", "T the aide", "g goals", "p pulses", "m machines", "O offers", "N new session", "c settings", "r refresh", "Ctrl+R", "l log in", "q quit", "j k"]) expect(all).toContain(k);
    for (const k of ["/ find", "⏎ jump", "s say", "a autopilot", "L labels", "j k"]) expect(shown).toContain(k);
    expect(back).toContain("NAME");
    expect(back).not.toContain("KEYS");
    expect(esc).not.toContain("KEYS");
    expect(left).not.toContain("KEYS");
    expect(endedBeforeStop).toBe(false);
  });

  it("test_RL59_T1_keys_overlay (render): fits the width and scrolls on a short terminal", () => {
    for (const w of [60, 100, 140]) for (const l of renderKeys({ width: w, height: 30, header: "mesh", color: false })) expect(l.length).toBeLessThanOrEqual(w);
    const short = renderKeys({ width: 80, height: 8, header: "mesh", color: false });
    expect(short).toHaveLength(8);
    expect(short.at(-1)).toContain("↓ more");
    expect(keyLines(100).join("\n")).toContain("MOVE");
  });

  it("test_RL59_T1_hint_line: never drops ? and q; shows j k when there is room", () => {
    for (const w of [20, 40, 80, 100, 200]) {
      const h = hintLine(listHints({}), w);
      expect(h.endsWith(HINT_TAIL)).toBe(true);
      if (w >= 40) expect(textLen(h)).toBeLessThanOrEqual(w);
    }
    // RL-62 REQ-62-5/6: `j k` is only in `?`.
    expect(hintLine(listHints({}), 100)).not.toContain("↑↓ j k move");
    expect(keyLines(100).join("\n")).toContain("↑↓ j k move");
    expect(hintLine(listHints({ killKey: true }), 60)).toMatch(/^x kill · /);
  });

  it("test_RL59_T1_find: / filters by name, repo, step and label; ⏎ keeps it; Esc or ← clears", async () => {
    const list = [sess(1, { name: "auth-fix" }), sess(2, { name: "docs", repo: { id: "r-api", name: "api-server" } }), sess(3, { name: "etl", step: "G12.api" }), sess(4, { name: "ui", labels: ["apiwork"] }), sess(5, { name: "notes" })];
    const s = await start(list);
    await s.t.press("/", "a", "p", "i");
    const typing = s.t.screen();
    await s.t.press(ENTER);
    const kept = s.t.screen();
    await s.t.press(ESC);
    const cleared = s.t.screen();
    await s.t.press("/", "n", "o", "t", ENTER, LEFT);
    const left = s.t.screen();
    await s.t.press("/", "z", "z", "z");
    const none = s.t.screen();
    await s.t.press("\x03");
    const ctrlC = s.t.screen();
    await s.stop();
    expect(typing).toContain("find: api▌");
    expect(typing).toContain("/ api · 3 of 5");
    for (const n of ["docs", "etl", "ui"]) expect(kept).toContain(` ${n} `);
    for (const n of ["auth-fix", "notes"]) expect(kept).not.toContain(n);
    expect(kept).toContain("Esc clears find");
    for (const n of ["auth-fix", "docs", "etl", "ui", "notes"]) expect(cleared).toContain(n);
    expect(left).toContain("auth-fix");
    expect(left).not.toContain("/ not");
    expect(none).toContain('No session matches "zzz"');
    expect(ctrlC).toContain("auth-fix");
    expect(findMatch(sess(9, { labels: ["Ops"] }), "ops")).toBe(true);
    expect(findMatch(sess(9), "nomatch")).toBe(false);
  });
});

describe("RL-59 T1 CTX percent", () => {
  it("test_RL59_T1_ctx_percent_colours_and_the_1M_rule", () => {
    expect(ctxWindowOf({ ctxTokens: 150_000 })).toBe(200_000);
    expect(ctxWindowOf({ ctxTokens: 200_001 })).toBe(1_000_000);
    expect(ctxPercent({ ctxTokens: 100_000 })).toBe(50);
    expect(ctxPercent({ ctxTokens: 300_000 })).toBe(30);
    expect(ctxPercent({})).toBeUndefined();
    // ctxWindow by model, with or without the claude- prefix.
    expect(ctxWindowOf({ model: "claude-opus-x", ctxTokens: 10 }, { "opus-x": 500_000 })).toBe(500_000);
    expect(ctxWindowOf({ model: "claude-opus-x", ctxTokens: 10 }, { "claude-opus-x": 400_000 })).toBe(400_000);
    // The ctxSize setting (as "*"): the default window, 1M once past it; a model entry wins.
    expect(ctxWindows(DEFAULT_SETTINGS)).toEqual({ "*": 500_000 });
    expect(ctxWindows({ ctxSize: "auto", ctxWindow: {} })).toEqual({});
    expect(ctxWindowOf({ ctxTokens: 300_000 }, ctxWindows(DEFAULT_SETTINGS))).toBe(500_000);
    expect(ctxWindowOf({ ctxTokens: 600_000 }, ctxWindows(DEFAULT_SETTINGS))).toBe(1_000_000);
    expect(ctxWindowOf({ ctxTokens: 300_000 }, ctxWindows({ ctxSize: "200k", ctxWindow: {} }))).toBe(1_000_000);
    expect(ctxWindowOf({ model: "opus-x", ctxTokens: 10 }, ctxWindows({ ctxSize: "1m", ctxWindow: { "opus-x": 400_000 } }))).toBe(400_000);
    expect(cycleSetting(DEFAULT_SETTINGS, "ctxSize", 1)).toEqual({ ctxSize: "1m" });
    const theme = createTheme({ COLORTERM: "truecolor" });
    const warn = `\x1b[38;2;224;175;104m`;
    const bad = `\x1b[38;2;247;118;142m`;
    const view = (ctxTokens: number, ctx?: "percent" | "tokens") => renderList({ sessions: [sess(1, { ctxTokens })], messages: [], now: NOW, width: 120, height: 10, header: "mesh", color: true, theme, ctx }).lines.join("\n");
    expect(view(100_000)).toContain("50%");
    expect(view(100_000)).not.toContain(warn);
    expect(view(140_000)).toContain(`${warn}  70%`);
    expect(view(170_000)).toContain(`${bad}  85%`);
    // Past 200k the window is 1M: 250k is 25 %, no colour.
    expect(view(250_000)).toContain("25%");
    expect(view(250_000)).not.toContain(bad);
    // tokens: the number, still coloured by its percent.
    expect(view(170_000, "tokens")).toContain(`${bad} 170k`);
    expect(MESH_NIGHT.colors.warn.hex).toBe("#e0af68");
  });
});

describe("RL-59 T1 settings", () => {
  it("test_RL62_REQ36_settings_preview_debriefs_subSessions: defaults, load, save, bad values, the c panel", () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ preview: "off", debriefs: "pane", subSessions: "open" });
    const dir = mkdtempSync(join(tmpdir(), "mesh-rl62-"));
    try {
      expect(loadSettings(dir)).toMatchObject({ preview: "off", debriefs: "pane", subSessions: "open" });
      writeFileSync(join(dir, "tui.json"), JSON.stringify({ escapeTimeHintShown: true, preview: "on", debriefs: "off", subSessions: "flat" }));
      expect(loadSettings(dir)).toMatchObject({ preview: "on", debriefs: "off", subSessions: "flat" });
      saveSettings(dir, { subSessions: "folded" });
      const j = JSON.parse(readFileSync(join(dir, "tui.json"), "utf8")) as Record<string, unknown>;
      expect(j).toMatchObject({ escapeTimeHintShown: true, preview: "on", debriefs: "off", subSessions: "folded" });
      // Unknown values fall back to the defaults.
      writeFileSync(join(dir, "tui.json"), JSON.stringify({ preview: "yes", debriefs: 1, subSessions: "tree" }));
      expect(loadSettings(dir)).toMatchObject({ preview: "off", debriefs: "pane", subSessions: "open" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // The c panel: one row each, after For you; → or Space cycles, saved like the others.
    const p = { cursor: 6 };
    expect(settingsKey(p, DEFAULT_SETTINGS, " ")).toEqual({ kind: "set", change: { preview: "on" } });
    p.cursor = 7;
    expect(settingsKey(p, DEFAULT_SETTINGS, " ")).toEqual({ kind: "set", change: { debriefs: "off" } });
    p.cursor = 8;
    expect(settingsKey(p, DEFAULT_SETTINGS, " ")).toEqual({ kind: "set", change: { subSessions: "folded" } });
    expect(settingsKey(p, { ...DEFAULT_SETTINGS, subSessions: "flat" }, "\x1b[C")).toEqual({ kind: "set", change: { subSessions: "open" } });
    expect(settingsKey(p, DEFAULT_SETTINGS, "\x1b[D")).toEqual({ kind: "set", change: { subSessions: "flat" } });
    // j stops at the last row.
    expect(settingsKey(p, DEFAULT_SETTINGS, "j")).toEqual({ kind: "none" });
    expect(p.cursor).toBe(9);
    const lines = renderSettings({ cursor: 6 }, DEFAULT_SETTINGS, { width: 120, height: 24, header: "mesh", color: false }).join("\n");
    expect(lines).toMatch(/› Preview +off +on: a live preview/);
  });

  it("test_RL59_T1_settings_save_keeps_other_keys", () => {
    const dir = mkdtempSync(join(tmpdir(), "mesh-t1-"));
    try {
      writeFileSync(join(dir, "tui.json"), JSON.stringify({ escapeTimeHintShown: true, columns: ["name", "status"], mouse: "on", ctxWindow: { "opus-x": 1_000_000, bad: "x" } }));
      expect(loadSettings(dir)).toMatchObject({ columns: ["name", "status"], ctx: "percent", layout: "auto", aide: "line", bell: "off", mouse: "on", ctxWindow: { "opus-x": 1_000_000 } });
      saveSettings(dir, { ctx: "tokens" });
      saveSettings(dir, { layout: "band", bell: "needs-you", aide: "off" });
      const j = JSON.parse(readFileSync(join(dir, "tui.json"), "utf8")) as Record<string, unknown>;
      expect(j).toMatchObject({ escapeTimeHintShown: true, columns: ["name", "status"], mouse: "on", ctx: "tokens", layout: "band", bell: "needs-you", aide: "off" });
      expect(loadSettings(dir)).toMatchObject({ ctx: "tokens", layout: "band", bell: "needs-you", aide: "off" });
      // Bad values fall back to the defaults.
      writeFileSync(join(dir, "tui.json"), JSON.stringify({ ctx: "pct", layout: 3, mouse: "yes" }));
      expect(loadSettings(dir)).toMatchObject({ ctx: "percent", layout: "auto", mouse: "off" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(layoutFor(undefined, {}, "detail")).toBe("detail");
    expect(layoutFor(undefined, { MESH_TUI_LAYOUT: "band" }, "detail")).toBe("band");
    expect(layoutFor(undefined, { MESH_TUI_LAYOUT: "nope" }, "detail")).toBe("detail");
    expect(layoutFor("list", { MESH_TUI_LAYOUT: "band" }, "detail")).toBe("list");
    expect(() => layoutFor("side", {}, "auto")).toThrow(/layouts: auto, list, band, detail/);
  });

  it("test_RL59_T1_settings_panel: c opens five settings; a change saves at once; Columns opens the picker and comes back", async () => {
    const saved: SavedSetting[] = [];
    const s = await start([sess(1, { ctxTokens: 92_000 })], { saveSettings: (x) => saved.push(x) });
    const before = s.t.screen();
    await s.t.press("c");
    const panel = s.t.screen();
    await s.t.press(DOWN, " ");
    const changed = s.t.screen();
    await s.t.press(DOWN, " ", DOWN, " ", DOWN, " ", " ");
    const bellAll = s.t.screen();
    await s.t.press(UP, UP, UP, UP, ENTER);
    const picker = s.t.screen();
    await s.t.press(ESC);
    const backToPanel = s.t.screen();
    await s.t.press("q");
    const list = s.t.screen();
    await s.stop();
    // 92k of the default 500k ctxSize.
    expect(before).toContain("18%");
    for (const k of ["SETTINGS", "Columns", "CTX", "Layout", "Aide", "Bell", '"mouse"', "ctxWindow"]) expect(panel).toContain(k);
    expect(changed).toContain("ctx: tokens (saved)");
    // RL-66 REQ-NYV-3: the status line shows the shown bell label.
    expect(bellAll).toContain("bell: all (saved)");
    expect(saved).toEqual([{ ctx: "tokens" }, { layout: "list" }, { aide: "off" }, { bell: "needs-you" }, { bell: "for-you" }]);
    expect(picker).toContain("COLUMNS");
    expect(backToPanel).toContain("SETTINGS");
    expect(list).toContain("92k");
    expect(list).not.toContain("SETTINGS");
  });

  it("test_RL59_T1_settings_panel (render and keys)", () => {
    const p = { cursor: 0 };
    const lines = renderSettings(p, DEFAULT_SETTINGS, { width: 100, height: 20, header: "mesh", color: false, layoutNote: "note" });
    expect(lines).toHaveLength(20);
    expect(lines.join("\n")).toMatch(/› Columns +name,repo,status,ctx,claude,sub/);
    // RL-62 REQ-62-36: Preview (off), Debriefs (pane), Sub-sessions (open).
    expect(lines.join("\n")).toMatch(/ {2}Preview +off /);
    expect(lines.join("\n")).toMatch(/ {2}Debriefs +pane /);
    expect(lines.join("\n")).toMatch(/ {2}Sub-sessions +open /);
    expect(settingsKey(p, DEFAULT_SETTINGS, ENTER)).toEqual({ kind: "columns" });
    expect(settingsKey(p, DEFAULT_SETTINGS, "j")).toEqual({ kind: "none" });
    expect(p.cursor).toBe(1);
    expect(settingsKey(p, DEFAULT_SETTINGS, LEFT)).toEqual({ kind: "set", change: { ctx: "tokens" } });
    expect(settingsKey(p, DEFAULT_SETTINGS, "q")).toEqual({ kind: "close" });
  });
});

describe("RL-59 T1 mouse, theme and stats", () => {
  it("test_RL59_T1_mouse_off_by_default: no mouse mode, a report does nothing", async () => {
    const s = await start([sess(1), sess(2)]);
    await s.t.press("\x1b[<0;10;5M");
    const screen = s.t.screen();
    await s.stop();
    const all = s.t.frames.join("");
    expect(all).not.toContain(MOUSE_ON);
    expect(screen).toContain("› ○ sess1");
  });

  it("test_RL59_T1_mouse_on: click selects, click again jumps, wheel moves; off again on exit", async () => {
    const list = [sess(1), sess(2), sess(3)];
    const s = await start(list, { settings: { mouse: "on" } });
    const rows = s.t.screen().split("\n");
    const row3 = rows.findIndex((l) => l.includes("sess3"));
    await s.t.press(`\x1b[<0;10;${row3 + 1}M`, `\x1b[<0;10;${row3 + 1}m`);
    const clicked = s.t.screen();
    await s.t.press(`\x1b[<0;10;${row3 + 1}M`);
    const jumped = s.t.screen();
    await s.t.press("\x1b[<64;10;5M");
    const wheel = s.t.screen();
    await s.stop();
    const all = s.t.frames.join("");
    expect(all).toContain(MOUSE_ON);
    expect(all.lastIndexOf(MOUSE_OFF)).toBeGreaterThan(all.lastIndexOf(MOUSE_ON));
    expect(clicked).toContain("› ○ sess3");
    // Not in tmux: the jump says how to attach instead.
    expect(jumped).toContain("this session isn't in tmux");
    expect(wheel).toContain("› ○ sess1");
  });

  it("test_RL59_T1_theme: tinted selection, no inverse video; NO_COLOR and MESH_TUI_ASCII", async () => {
    const s = await start([sess(1), sess(2, { state: "needs_you" })], { env: { COLORTERM: "truecolor" } });
    const all = s.t.frames.join("");
    await s.stop();
    expect(all).not.toContain("\x1b[7m");
    expect(all).toContain("\x1b[48;2;40;48;64m");
    const ascii = renderList({ sessions: [sess(1)], messages: [], now: NOW, width: 80, height: 8, header: "h", color: false, theme: createTheme({ MESH_TUI_ASCII: "1", NO_COLOR: "1" }), selected: "s001" }).lines.join("\n");
    expect(ascii).toContain("> o sess1");
    expect(ascii).not.toContain("\x1b[");
  });

  it("test_RL59_T1_stats_corner: MESH_TUI_STATS=1 shows paint time and bytes per frame", async () => {
    const s = await start([sess(1)], { env: { MESH_TUI_STATS: "1" } });
    await s.t.press("j");
    const line = s.t.line(1);
    await s.stop();
    expect(line).toMatch(/build \d+\.\d\d ms · paint \d+\.\d\d ms · \d+ B\/frame/);
    const plain = await start([sess(1)]);
    const l1 = plain.t.line(1);
    await plain.stop();
    expect(l1).not.toContain("B/frame");
  });
});

function textLen(s: string): number {
  return [...s].length;
}
