import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Session } from "../../protocol/index.ts";
import { cell, COLUMN_KEYS, COLUMNS, rcCell, textWidth, DEFAULT_COLUMNS, DEFAULT_COLUMNS_0182, DEFAULT_COLUMNS_01102, fitColumns, HIDE_EMPTY_MS, loadColumns, openPicker, parseColumns, pickerColumns, pickerKey, saveColumns, shownColumns, tokens, tuiConfigPath, type ColumnKey, type EmptyMemo } from "./columns.ts";
import { render, table } from "./render.ts";

const NOW = 10_000_000;
const s = (over: Partial<Session> = {}): Session => ({
  sid: "abcdef1234",
  claudeSessionIds: ["c"],
  cwd: "/home/u/vpc-devel/sdn-architecture-and-standards",
  repo: { id: "x/sdn-architecture-and-standards", name: "sdn-architecture-and-standards" },
  kind: "interactive",
  state: "idle",
  quiet: false,
  startedAt: NOW - 3_600_000,
  lastEventAt: NOW - 60_000,
  lastStopAt: NOW - 60_000,
  lastMessage: "Docs updated.",
  turns: 3,
  humanPrompts: 2,
  seenByReconciler: true,
  ...over,
});

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("columns", () => {
  it("defaults to name, repo, status, ctx, claude, sub, age", () => {
    expect(DEFAULT_COLUMNS).toStrictEqual(["name", "repo", "status", "ctx", "model", "claude", "sub", "age"]);
  });

  it("shows Remote Control as on, off or unknown", () => {
    expect(rcCell(s({ remoteControl: true }))).toBe("on");
    expect(rcCell(s({ remoteControl: false }))).toBe("off");
    expect(rcCell(s({}))).toBe("—");
    expect(rcCell(s({ remoteControl: true, state: "ended" }))).toBe("—");
    expect(COLUMNS.rc.header).toBe("RC");
    expect(parseColumns("name,rc")).toStrictEqual(["name", "rc", "status"]);
    expect(DEFAULT_COLUMNS).not.toContain("rc");
  });

  it("parses a list, adds STATUS when missing and refuses an unknown key", () => {
    expect(parseColumns("name, REPO,ctx,name")).toStrictEqual(["name", "repo", "ctx", "status"]);
    expect(() => parseColumns("name,branch")).toThrow(`unknown column "branch"; columns: ${COLUMN_KEYS.join(", ")}`);
    expect(() => parseColumns(" , ")).toThrow("no columns given");
  });

  it("formats tokens", () => {
    expect([tokens(undefined), tokens(850), tokens(92_400), tokens(999_499), tokens(1_234_000)]).toStrictEqual(["—", "850", "92k", "999k", "1.2M"]);
  });

  it("cuts to a fixed width, at the end or the start", () => {
    expect(cell("frr-dplane-ovs", 10)).toBe("frr-dplan…");
    expect(cell("abc", 5, true)).toBe("  abc");
    expect(cell("/a/b/c/def", 6, false, true)).toBe("…c/def");
  });

  it("counts wide characters as two columns, so no row passes the width", () => {
    expect(textWidth("🚀a界")).toBe(5);
    expect(cell("🚀🚀🚀🚀🚀🚀", 5)).toBe("🚀🚀…");
    expect(textWidth(cell("🚀🚀🚀🚀🚀🚀", 6))).toBe(6);
    expect(cell("ab🚀", 6, true)).toBe("  ab🚀");
    for (const width of [20, 30, 60, 100]) {
      const lines = render({ sessions: [s({ name: "🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀", lastMessage: "完了しました 🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀" })], messages: [], now: NOW, width, height: 12, header: "H", color: false });
      for (const l of lines) expect(textWidth(l), `${width}: ${l}`).toBeLessThanOrEqual(width);
    }
  });

  it("drops columns from the right when the terminal is narrow, never NAME, STATUS or AGE", () => {
    expect(fitColumns(["name", "repo", "step", "status", "ctx", "age", "model"], 60, 4)).toStrictEqual(["name", "repo", "status", "age"]);
    expect(fitColumns(["name", "repo", "status", "age"], 10, 4)).toStrictEqual(["name", "status", "age"]);
  });

  it("renders a row of fixed-width cells with a header", () => {
    const lines = render({ sessions: [s({ name: "planner", ctxTokens: 92_400, model: "claude-opus-5-5", claudeVersion: "2.1.352", claudeOutdated: true })], messages: [], now: NOW, width: 100, height: 10, header: "H", color: false });
    expect(lines[2]).toBe("    NAME        REPO              STATUS                            CTX  MODEL       CLAUDE      AGE");
    expect(lines[4]).toBe("  ○ planner     sdn-architectur…  done: Docs updated.               46%  opus-5-5    2.1.352↑     1m");
  });

  it("shows the session label in NAME when REPO is hidden, and keeps hidden marks in STATUS", () => {
    const lines = render({
      sessions: [s({ autopilot: "chain", labels: ["docs"], ctxTokens: 5 })],
      messages: [],
      now: NOW,
      width: 80,
      height: 10,
      header: "H",
      color: false,
      columns: ["name", "model", "status", "age"],
    });
    expect(lines[4]).toBe("  ○ sdn-archi…  —           chain [docs] done: Docs updated.                  1m");
  });

  it("MODEL drops the claude- prefix and a date suffix", () => {
    const m = (model?: string) => COLUMNS.model.cell(s({ model }), { now: NOW, pending: 0, detail: "" });
    expect([m("claude-opus-5-6"), m("claude-haiku-4-5-20251001"), m()]).toStrictEqual(["opus-5-6", "haiku-4-5", "—"]);
  });

  it("prints a plain table for mesh ls --columns", () => {
    const out = table([s({ ctxTokens: 1500 })], [], ["sid", "dir", "status", "ctx"], { now: NOW, home: "/home/u" });
    expect(out).toStrictEqual(["SID       DIR                           STATUS                 CTX", "abcdef12  …-architecture-and-standards  done: Docs updated.     2k"]);
  });

  it("saves and loads the choice, keeping other keys of tui.json", () => {
    const d = mkdtempSync(join(tmpdir(), "mesh-cols-"));
    dirs.push(d);
    expect(loadColumns(d)).toBeUndefined();
    writeFileSync(tuiConfigPath(d), JSON.stringify({ other: 1 }));
    saveColumns(d, ["name", "ctx", "status"]);
    expect(JSON.parse(readFileSync(tuiConfigPath(d), "utf8"))).toStrictEqual({ other: 1, columns: ["name", "ctx", "status"] });
    expect(loadColumns(d)).toStrictEqual(["name", "ctx", "status"]);
    writeFileSync(tuiConfigPath(d), JSON.stringify({ columns: ["bogus"] }));
    expect(loadColumns(d)).toBeUndefined();
  });

  it("picker: toggles, moves, restores defaults, never hides STATUS", () => {
    const p = openPicker(["name", "status", "age"]);
    expect(p.order.slice(0, 4)).toStrictEqual(["name", "status", "age", "repo"]);
    pickerKey(p, "j");
    pickerKey(p, " ");
    expect(pickerColumns(p)).toStrictEqual(["name", "status", "age"]);
    pickerKey(p, "j");
    pickerKey(p, "j");
    pickerKey(p, " ");
    pickerKey(p, "K");
    pickerKey(p, "K");
    expect(pickerColumns(p)).toStrictEqual(["name", "repo", "status", "age"]);
    pickerKey(p, "d");
    expect(pickerColumns(p)).toStrictEqual([...DEFAULT_COLUMNS]);
    expect(pickerKey(p, "\r")).toBe("save");
    expect(pickerKey(p, "\x1b")).toBe("cancel");
  });
});

describe("RL-62 SUB column (REQ-62-27)", () => {
  const parent = s({ sid: "p1", name: "orch", state: "working" });
  const kid = (sid: string, over: Partial<Session> = {}) => s({ sid, name: sid, parent: "p1", parentVia: "ppid", state: "working", ...over });

  it("test_RL62_sub_column_counts_running_direct_children_blank_when_0", () => {
    expect(COLUMNS.sub).toMatchObject({ header: "SUB", width: 3, right: true, hideEmpty: true });
    expect(COLUMNS.sub.cell(parent, { now: NOW, pending: 0, detail: "", sub: 2 })).toBe("2");
    expect(COLUMNS.sub.cell(parent, { now: NOW, pending: 0, detail: "", sub: 0 })).toBe("");
    expect(COLUMNS.sub.cell(parent, { now: NOW, pending: 0, detail: "" })).toBe("");
    expect(DEFAULT_COLUMNS.indexOf("sub")).toBe(DEFAULT_COLUMNS.indexOf("age") - 1);
    const out = table([parent, kid("k1"), kid("k2"), kid("k3", { state: "ended", endedAt: NOW - 1000 })], [], ["name", "sub", "status"], { now: NOW });
    expect(out[0]).toBe("NAME        SUB  STATUS");
    expect(out.find((l) => l.startsWith("orch"))).toMatch(/^orch\s+2 {2}/);
    expect(out.find((l) => l.startsWith("k1"))).toBe(`${cell("k1", 10)}  ${cell("", 3)}  working · turn 3 · 1m`);
  });

  it("test_RL62_sub_column_hides_when_no_row_has_a_value_with_hysteresis", () => {
    const keys: ColumnKey[] = ["name", "status", "sub", "age"];
    expect(shownColumns(keys, [parent])).toStrictEqual(["name", "status", "age"]);
    expect(shownColumns(keys, [parent, kid("k1")])).toStrictEqual(keys);
    // A list with no hideEmpty column is unchanged.
    expect(shownColumns(["name", "status"], [parent])).toStrictEqual(["name", "status"]);
    const memo: EmptyMemo = { now: NOW, seen: new Map() };
    expect(shownColumns(keys, [parent], memo)).not.toContain("sub");
    expect(shownColumns(keys, [parent, kid("k1")], memo)).toContain("sub");
    memo.now = NOW + HIDE_EMPTY_MS - 1;
    expect(shownColumns(keys, [parent, kid("k1", { state: "ended", endedAt: NOW })], memo)).toContain("sub");
    memo.now = NOW + HIDE_EMPTY_MS;
    expect(shownColumns(keys, [parent], memo)).not.toContain("sub");
    // A new value shows it again and restarts the 10 minutes.
    memo.now = NOW + 2 * HIDE_EMPTY_MS;
    expect(shownColumns(keys, [parent, kid("k1")], memo)).toContain("sub");
    memo.now = NOW + 2 * HIDE_EMPTY_MS + 60_000;
    expect(shownColumns(keys, [parent], memo)).toContain("sub");
  });

  it("test_RL62_sub_column_in_the_list_only_when_a_row_has_a_value", () => {
    const head = (sessions: Session[]) => render({ sessions, messages: [], now: NOW, width: 120, height: 12, header: "H", color: false }).find((l) => l.includes("NAME")) ?? "";
    expect(head([parent])).not.toContain("SUB");
    expect(head([parent, kid("k1")])).toMatch(/CLAUDE\s+SUB\s+AGE/);
  });

  it("test_RL62_columns_migration_0182_default_becomes_the_new_default", () => {
    const d = mkdtempSync(join(tmpdir(), "mesh-cols-"));
    dirs.push(d);
    writeFileSync(tuiConfigPath(d), JSON.stringify({ columns: [...DEFAULT_COLUMNS_0182], other: 1 }));
    expect(loadColumns(d)).toStrictEqual([...DEFAULT_COLUMNS]);
    // So does the default before MODEL joined it.
    writeFileSync(tuiConfigPath(d), JSON.stringify({ columns: [...DEFAULT_COLUMNS_01102] }));
    expect(loadColumns(d)).toStrictEqual([...DEFAULT_COLUMNS]);
    // Any other saved list stays as it is.
    writeFileSync(tuiConfigPath(d), JSON.stringify({ columns: ["name", "repo", "status", "ctx", "age"] }));
    expect(loadColumns(d)).toStrictEqual(["name", "repo", "status", "ctx", "age"]);
    writeFileSync(tuiConfigPath(d), JSON.stringify({ columns: ["name", "repo", "status", "ctx", "claude", "age", "rc"] }));
    expect(loadColumns(d)).toStrictEqual(["name", "repo", "status", "ctx", "claude", "age", "rc"]);
  });

  it("test_RL62_columns_load_drops_unknown_keys_not_the_whole_list", () => {
    const d = mkdtempSync(join(tmpdir(), "mesh-cols-"));
    dirs.push(d);
    writeFileSync(tuiConfigPath(d), JSON.stringify({ columns: ["name", "future", "sub", "status", "age"] }));
    expect(loadColumns(d)).toStrictEqual(["name", "sub", "status", "age"]);
    writeFileSync(tuiConfigPath(d), JSON.stringify({ columns: ["future"] }));
    expect(loadColumns(d)).toBeUndefined();
  });
});
