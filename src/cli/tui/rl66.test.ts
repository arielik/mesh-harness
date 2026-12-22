// RL-66 (docs/specs/RL-66.md): one name, "Needs you", in the TUI. AC-1: the heads, the header counters and the band
// rule; AC-2: no `FOR YOU` / `For you` / `for you` word anywhere the TUI renders, and the bell labels.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Session } from "../../protocol/index.ts";
import { composeLayout, type ForYouRow } from "./layouts.ts";
import { keyLines, renderKeys, renderSettings } from "./overlays.ts";
import { listHeadLine, renderList, type View } from "./render.ts";
import { tuiConfigPath } from "./columns.ts";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, settingsKey, SETTING_ROWS, type TuiSettings } from "./settings.ts";
import { createTheme } from "./theme.ts";

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const plain = createTheme({}, { depth: "none", ascii: false });

function sess(i: number, o: Partial<Session> = {}): Session {
  return {
    sid: `s${String(i).padStart(3, "0")}`,
    claudeSessionIds: [`c${i}`],
    cwd: `/home/dev01/src/repo${i}`,
    kind: "interactive",
    state: "idle",
    quiet: false,
    startedAt: NOW - 86_400_000,
    lastEventAt: NOW - i * MIN,
    turns: 1,
    humanPrompts: 1,
    seenByReconciler: true,
    name: `sess${i}`,
    repo: { id: `r${i}`, name: `repo${i}` },
    ...o,
  } as Session;
}

const SESSIONS = [sess(1, { state: "needs_you", needs: "permission" }), sess(2, { state: "needs_you", needs: "question" }), sess(3, { state: "working" }), sess(4)];
const ROWS: ForYouRow[] = [
  { key: "plan:G14", kind: "plan", icon: "decision", name: "G14", text: "plan v2 waits for your approval", at: NOW - 9 * MIN },
  { key: "gate:G12", kind: "gate", icon: "decision", name: "G12.gate", text: "gate R1 waits for your decision", at: NOW - 20 * MIN },
  { key: "failed:G12.tests", kind: "failed", icon: "failed", name: "G12.tests", text: "failed: 3 tests", at: NOW - 30 * MIN },
  { key: "offer:G15.ci", kind: "offer", icon: "offer", name: "G15.ci", text: "offered by @alice", at: NOW - 60 * MIN },
];

function view(width: number, o: Partial<View> = {}): View {
  return { sessions: SESSIONS, messages: [], now: NOW, width, height: 40, header: "mesh 0.1.89 · dev01", color: false, theme: plain, selected: "s003", forYou: ROWS, debriefs: 0, ...o };
}

const OLD_NAME = /FOR YOU(?![A-Za-z])|For you(?![A-Za-z])|for you(?![A-Za-z])/;
const BELL_LABELS = { off: "off", "needs-you": "sessions", "for-you": "all" } as const;

describe("RL-66 Needs you in the TUI", () => {
  it("test_RL66_AC1_heads_header_band", () => {
    const list = renderList(view(120)).lines.join("\n");
    expect(list).toContain("NEEDS YOU · DECIDE (4) · 1 offer");
    expect(list).toContain("NEEDS YOU · SESSIONS (2)");
    expect(listHeadLine(view(120))).toContain("needs you (2) · decide (3) · offers (1) · debriefs (0)");
    expect(listHeadLine(view(96))).toContain("! 2 · decide 3 · offers 1 · debriefs 0");
    for (const w of [120, 96]) expect(listHeadLine(view(w))).not.toContain("for you");
    const band = (rows: ForYouRow[]) => composeLayout({ view: view(120, { forYou: rows }), layout: "band", forYou: rows }).regions.flatMap((r) => r.lines).join("\n");
    expect(band(ROWS)).toContain("NEEDS YOU · DECIDE 4 · 1 offer · pinned");
    expect(band([])).toContain("NEEDS YOU · nothing waits on you");
  });

  it("test_RL66_AC2_no_old_name_and_bell_labels", () => {
    const shown: string[] = [];
    for (const layout of ["list", "band", "detail"] as const) for (const w of [96, 120, 200]) shown.push(...composeLayout({ view: view(w, { height: 40 }), layout, forYou: ROWS }).regions.flatMap((r) => r.lines));
    shown.push(...keyLines(200), ...renderKeys({ width: 120, height: 80, header: "mesh", color: false }));
    for (let cursor = 0; cursor < SETTING_ROWS.length; cursor++) shown.push(...renderSettings({ cursor }, DEFAULT_SETTINGS, { width: 160, height: 30, header: "mesh", color: false }));
    const bad = shown.find((l) => OLD_NAME.test(l));
    expect(bad).toBeUndefined();
    // `for your` is not the old name.
    expect(OLD_NAME.test("mesh 0.1.89 waits for your hub")).toBe(false);

    const settingsText = (s: TuiSettings) => renderSettings({ cursor: 0 }, s, { width: 200, height: 30, header: "mesh", color: false }).join("\n");
    expect(settingsText(DEFAULT_SETTINGS)).toContain("Needs-you age");
    const bellRow = (s: TuiSettings) => renderSettings({ cursor: 0 }, s, { width: 200, height: 30, header: "mesh", color: false }).find((l) => /^\s+Bell /.test(l)) ?? "";
    const labels = (Object.keys(BELL_LABELS) as (keyof typeof BELL_LABELS)[]).map((bell) => bellRow({ ...DEFAULT_SETTINGS, bell }).replace(/^\s+Bell\s+/, "").split(/\s{2,}/)[0]);
    expect(labels).toEqual(["off", "sessions", "all"]);
    expect(new Set(labels).size).toBe(3);

    // Choosing each label in turn writes its own stored value.
    const dir = mkdtempSync(join(tmpdir(), "rl66-"));
    let s: TuiSettings = { ...DEFAULT_SETTINGS, bell: "off" };
    const p = { cursor: SETTING_ROWS.indexOf("bell") };
    const written: string[] = [];
    for (let i = 0; i < 3; i++) {
      const a = settingsKey(p, s, " ");
      if (a.kind !== "set") throw new Error(`no set: ${a.kind}`);
      saveSettings(dir, a.change);
      s = loadSettings(dir);
      written.push((JSON.parse(readFileSync(tuiConfigPath(dir), "utf8")) as { bell: string }).bell);
    }
    expect(written).toEqual(["needs-you", "for-you", "off"]);

    // A file of 0.1.82 still loads.
    writeFileSync(tuiConfigPath(dir), JSON.stringify({ forYouAge: "3d", bell: "for-you" }));
    expect(loadSettings(dir)).toMatchObject({ forYouAge: "3d", bell: "for-you" });

    // The ? overlay fits its width and keeps a space after its label column.
    for (const w of [60, 100, 140]) for (const l of renderKeys({ width: w, height: 80, header: "mesh", color: false })) expect(l.length).toBeLessThanOrEqual(w);
    for (const l of keyLines(120)) if (l.slice(0, 14).trim()) expect(l[13]).toBe(" ");
    // The guide names each shown bell label with its stored value.
    const howto = readFileSync(join(import.meta.dirname, "../../../docs/guide/howto.md"), "utf8");
    const bell = howto.split("\n").findIndex((l) => l.includes("**Bell**"));
    const para = howto.split("\n").slice(bell, bell + 6).join(" ");
    for (const w of ["`sessions` (`needs-you` in the file)", "`all` (`for-you`)"]) expect(para, w).toContain(w);
  });
});
