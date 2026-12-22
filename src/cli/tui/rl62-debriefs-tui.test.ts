// RL-62 WP5 (plan docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md §3.6; REQ-62-12, 13, 17, 18): the DEBRIEFS
// pane in the running TUI: one cursor over FOR YOU, the sessions and the debriefs; b; the i order; ⏎ opens a
// debrief, y inside it runs mesh debrief <step> in a new tmux session (a fake starter), z snoozes. The TUI runs on a
// fake terminal with a fake DaemonClient; nothing here talks to a daemon, a hub, tmux or claude.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VtScreen } from "../../../test/helpers/vt-screen.ts";
import type { DaemonClient } from "../client.ts";
import type { Runner } from "../../mux/index.ts";
import { startDebriefSession } from "../new-session.ts";
import { returnOnExit } from "../../mux/index.ts";
import type { Attention, DebriefSummary, Session } from "../../protocol/index.ts";
import { runTui, type TuiOptions } from "./tui.ts";

const NOW = Date.now();
const DAY = 86_400_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ENTER = "\r";
const ESC = "\x1b";
const DOWN = "\x1b[B";
const UP = "\x1b[A";

const restore: (() => void)[] = [];
afterEach(() => {
  for (const f of restore.splice(0).reverse()) f();
});

function sess(i: number, o: Partial<Session> = {}): Session {
  return {
    sid: "s" + String(i).padStart(3, "0"),
    claudeSessionIds: ["c" + i],
    pid: 1000 + i,
    cwd: "/w/repo" + i,
    kind: "interactive",
    state: "idle",
    quiet: false,
    startedAt: NOW - 5 * DAY,
    lastEventAt: NOW - 3 * DAY - i * 1000,
    turns: 1,
    humanPrompts: 1,
    seenByReconciler: true,
    name: "sess" + i,
    repo: { id: "r" + i, name: "repo" + i },
    ...o,
  } as Session;
}

const FAILED: Attention = { kind: "failed", text: "failed: 3 tests failed in the auth suite", goal: "G12", step: "G12.tests", at: NOW - 2 * 3_600_000 };
const OVERDUE: Attention = { kind: "debrief_overdue", text: "debrief G174.debrief is overdue", goal: "G174", step: "G174.debrief", at: NOW - 60_000 };
const D169: DebriefSummary = { step: "G169.debrief", goal: "G169", title: "Review report findings", repo: "infra", state: "ready", items: 5, read: false, at: NOW - 3 * DAY, source: { kind: "pulse", agent: "code-quality-audit" }, severity: { S1: 1, S3: 4 }, top: [{ severity: "S1", title: "secrets read from a world-readable file" }] };
const D174: DebriefSummary = { step: "G174.debrief", goal: "G174", title: "Review report findings", repo: "api-server", state: "ready", items: 7, read: false, at: NOW - 2 * DAY, source: { kind: "pulse", agent: "complexity-audit" }, severity: { S3: 7 }, top: [{ severity: "S3", title: "handleRequest has 41 branches" }] };

interface Term {
  input: PassThrough & { isTTY?: boolean; setRawMode?: (b: boolean) => unknown; isRaw?: boolean };
  screen(): string;
  press(...keys: string[]): Promise<void>;
}

function fakeTerminal(columns: number, rows: number): Term {
  const input = new PassThrough() as Term["input"];
  input.isTTY = true;
  input.isRaw = false;
  input.setRawMode = (b: boolean) => {
    input.isRaw = b;
    return input;
  };
  (input as unknown as { ref: () => void; unref: () => void }).ref = () => undefined;
  (input as unknown as { ref: () => void; unref: () => void }).unref = () => undefined;
  const out = process.stdout as unknown as Record<string, unknown>;
  const saved = { isTTY: out.isTTY, columns: out.columns, rows: out.rows };
  const vt = new VtScreen(() => ({ width: Number(out.columns), height: Number(out.rows) }));
  const stdinDesc = Object.getOwnPropertyDescriptor(process, "stdin");
  Object.defineProperty(process, "stdin", { configurable: true, get: () => input });
  out.isTTY = true;
  out.columns = columns;
  out.rows = rows;
  const wr = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
    vt.write(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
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
    screen: () => vt.text(),
    press: async (...keys) => {
      for (const k of keys) {
        input.write(k);
        await sleep(40);
      }
    },
  };
}

function fakeClient(o: { sessions?: Session[]; attention?: Attention[]; debriefs?: DebriefSummary[] } = {}) {
  const calls: string[] = [];
  const rec =
    <T,>(name: string, f: () => T) =>
    async () => {
      calls.push(name);
      return f();
    };
  const sessions = o.sessions ?? [sess(1, { state: "needs_you", needs: "permission", stateSince: NOW - 60_000 }), sess(2)];
  const client: Record<string, unknown> = {
    sessions: rec("sessions", () => ({ sessions, messages: [] })),
    reconcile: rec("reconcile", () => ({ sessions, messages: [] })),
    status: rec("status", () => ({ hub: "ok", mode: "team", version: "test" })),
    offers: rec("offers", () => []),
    debriefs: rec("debriefs", () => ({ debriefs: o.debriefs ?? [D174, D169], decided: [] })),
    runs: rec("runs", () => []),
    aide: rec("aide", () => ({ enabled: true, state: "idle", turnsToday: 0, packs: [], openProposals: 0 })),
    aideTurn: async () => Promise.reject(new Error("none")),
    aideNotes: rec("aideNotes", () => ({ instructions: [], notes: [] })),
    proposals: rec("proposals", () => ({ proposals: [] })),
    attention: rec("attention", () => o.attention ?? [FAILED]),
    act: rec("act", () => ({ ok: true })),
    fleet: rec("fleet", () => ({ machines: [] })),
    pulses: rec("pulses", () => ({ pulses: [], goals: [] })),
    goals: rec("goals", () => []),
  };
  return { client: client as unknown as DaemonClient, calls };
}

async function start(f: ReturnType<typeof fakeClient>, o: Partial<TuiOptions> = {}, size: [number, number] = [140, 40]) {
  const t = fakeTerminal(...size);
  const dir = mkdtempSync(join(tmpdir(), "mesh-rl62-"));
  restore.push(() => rmSync(dir, { recursive: true, force: true }));
  const done = runTui(f.client, { header: "mesh test", env: {}, events: false, stateDir: dir, ...o });
  done.catch(() => undefined);
  await sleep(250);
  const lines = () => t.screen().split("\n");
  return {
    t,
    lineOf: (text: string) => lines().find((l) => l.includes(text)) ?? "",
    /** The text of the line with the cursor mark. */
    cursorLine: () => lines().find((l) => l.startsWith("›")) ?? "",
    /** The hint line (the line with \`? keys\`). */
    hints: () => lines().find((l) => l.includes("? keys")) ?? "",
    stop: async () => {
      t.input.write("\x03");
      await Promise.race([done.catch(() => 0), sleep(500)]);
    },
  };
}

type Started = Awaited<ReturnType<typeof start>>;

describe("RL-62 REQ-62-17 one cursor across the DEBRIEFS pane", () => {
  it("test_RL62_cursor_crosses_for_you_sessions_debriefs_and_back", async () => {
    const s = await start(fakeClient());
    // The first session has the cursor; FOR YOU is above it, the pane below the sessions.
    expect(s.cursorLine()).toContain("sess1");
    await s.t.press(UP);
    expect(s.cursorLine()).toContain("G12.tests");
    expect(s.hints()).toContain("⏎ open · z snooze 1h · i next · / find");
    await s.t.press(DOWN, DOWN, DOWN);
    // Past the last session: into the pane, worst first (G169 S1, then G174 S3).
    const first = s.cursorLine();
    expect(first).toContain("≡ G169");
    expect(s.hints()).toMatch(/^⏎ open · z snooze 1h · b next debrief · i next · \? keys · q quit/);
    await s.t.press("j");
    expect(s.cursorLine()).toContain("≡ G174");
    await s.t.press("j");
    expect(s.cursorLine()).toContain("≡ G174");
    await s.t.press("k", "k");
    const back = s.cursorLine();
    await s.stop();
    expect(back).toContain("sess2");
  });

  it("test_RL62_b_moves_to_the_next_debrief_and_wraps", async () => {
    const s = await start(fakeClient());
    await s.t.press("b");
    const a = s.cursorLine();
    await s.t.press("b");
    const b = s.cursorLine();
    await s.t.press("b");
    const c = s.cursorLine();
    await s.stop();
    expect(a).toContain("G169");
    expect(b).toContain("G174");
    expect(c).toContain("G169");
    // No debrief: b says so.
    const s2 = await start(fakeClient({ debriefs: [] }));
    await s2.t.press("b");
    const none = s2.t.screen();
    await s2.stop();
    expect(none).toContain("no debrief waits on you");
    expect(none).not.toContain("DEBRIEFS (");
  });

  it("test_RL62_i_order_needs_you_then_for_you_then_debriefs", async () => {
    const s = await start(fakeClient());
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      await s.t.press("i");
      seen.push(s.cursorLine());
    }
    await s.stop();
    // From the first session (needs you): FOR YOU, the debriefs (worst first), then round to the needs-you session.
    expect(seen[0]).toContain("G12.tests");
    expect(seen[1]).toContain("G169");
    expect(seen[2]).toContain("G174");
    expect(seen[3]).toContain("sess1");
  });

  it("test_RL62_overdue_notice_folds_into_its_debrief_row", async () => {
    const s = await start(fakeClient({ attention: [FAILED, OVERDUE] }));
    const screen = s.t.screen();
    await s.stop();
    expect(screen).not.toContain("is overdue");
    expect(s.lineOf("≡ G174")).toMatch(/2d over\s*$/);
    expect(screen).toContain("NEEDS YOU · DECIDE (1)");
  });

  it("test_RL62_REQ_62_13_one_line_pane_grows_when_the_cursor_enters", async () => {
    const s = await start(fakeClient(), {}, [96, 24]);
    const before = s.t.screen();
    await s.t.press("b");
    const inside = s.t.screen();
    await s.t.press(UP);
    const after = s.t.screen();
    await s.stop();
    expect(before).toContain("─ DEBRIEFS (2) · worst S1 G169 infra · b opens ─");
    expect(before).not.toContain("≡ G169");
    expect(inside).toContain("› ≡ G169");
    expect(inside).toContain("GOAL");
    expect(after).toContain("DEBRIEFS (2) · worst S1 G169 infra · b opens");
  });
});

describe("RL-62 REQ-62-18 the opened debrief", () => {
  async function onDebrief(s: Started) {
    await s.t.press("b");
    expect(s.cursorLine()).toContain("G169");
  }

  it("test_RL62_y_on_a_closed_row_does_nothing_inside_it_starts_the_debrief", async () => {
    const started: { step: string; self: readonly string[]; cwd: string }[] = [];
    const startCommand = vi.fn(async (o: { step: string; self: readonly string[]; cwd: string }) => {
      started.push(o);
      return { session: "debrief-ab12", pane: "%42" };
    }) as unknown as TuiOptions["startCommand"];
    const runner: Runner = async () => ({ code: 0, stdout: "", stderr: "" });
    const s = await start(fakeClient(), { startCommand, runner, env: { TMUX: "/tmp/tmux-test/default,1,0" }, meshArgv: ["/node", "/mesh.mjs"], home: "/home/dev01", cwd: "/work" });
    await onDebrief(s);
    await s.t.press("y");
    const closed = started.length;
    await s.t.press(ENTER);
    const open = s.t.screen();
    await s.t.press("y");
    await sleep(100);
    const after = s.t.screen();
    await s.stop();
    expect(closed).toBe(0);
    for (const k of ["FROM", "ABOUT", "ITEMS", "WORST", "WAITING", "KEYS"]) expect(open).toContain(k);
    expect(open).toContain("y start debrief · z snooze 1h · Esc back");
    expect(open).toContain("S1 secrets read from a world-readable file · +4");
    expect(started).toEqual([expect.objectContaining({ step: "G169.debrief", self: ["/node", "/mesh.mjs"], cwd: "/work" })]);
    expect(after).toContain("started mesh debrief G169.debrief in debrief-ab12");
  });

  it("review r1 S-2: y runs mesh debrief --check first; a refusal goes to the status and opens no window", async () => {
    const startCommand = vi.fn(async () => ({ session: "debrief-ab12", pane: "%42" })) as unknown as TuiOptions["startCommand"];
    const checks: string[][] = [];
    const runner: Runner = async (cmd, args) => {
      if (args.includes("--check")) {
        checks.push([cmd, ...args]);
        return { code: 1, stdout: "", stderr: "warning: the mesh-debrief skill is not installed or out of date; run: mesh setup\nG169.debrief is a debrief for bob; only they can run it\n" };
      }
      return { code: 0, stdout: "", stderr: "" };
    };
    const s = await start(fakeClient(), { startCommand, runner, env: { TMUX: "/tmp/tmux-test/default,1,0" }, meshArgv: ["/node", "/mesh.mjs"], home: "/home/dev01" });
    await onDebrief(s);
    await s.t.press(ENTER, "y");
    await sleep(100);
    const screen = s.t.screen();
    await s.stop();
    expect(checks).toEqual([["/node", "/mesh.mjs", "debrief", "G169.debrief", "--check"]]);
    expect(startCommand).not.toHaveBeenCalled();
    expect(screen).toContain("mesh debrief G169.debrief: G169.debrief is a debrief for bob; only they can run it");
    expect(screen).not.toContain("started mesh debrief");
  });

  it("review r1 S-2: the check's warnings follow the started status", async () => {
    const startCommand = vi.fn(async () => ({ session: "debrief-ab12", pane: "%42" })) as unknown as TuiOptions["startCommand"];
    const runner: Runner = async (_cmd, args) =>
      args.includes("--check") ? { code: 0, stdout: "", stderr: "warning: you have not marked the pre-read of G169.debrief as read (web step panel); starting anyway\n" } : { code: 0, stdout: "", stderr: "" };
    const s = await start(fakeClient(), { startCommand, runner, env: { TMUX: "/tmp/tmux-test/default,1,0" }, meshArgv: ["/node", "/mesh.mjs"], home: "/home/dev01" });
    await onDebrief(s);
    await s.t.press(ENTER, "y");
    await sleep(100);
    const screen = s.t.screen().replace(/\s+/g, " ");
    await s.stop();
    expect(startCommand).toHaveBeenCalledTimes(1);
    expect(screen).toContain("started mesh debrief G169.debrief in debrief-ab12 · warning: you have not marked the pre-read");
  });

  it("test_RL62_y_outside_tmux_shows_the_command", async () => {
    const startCommand = vi.fn() as unknown as TuiOptions["startCommand"];
    const s = await start(fakeClient(), { startCommand });
    await onDebrief(s);
    await s.t.press(ENTER, "y");
    const screen = s.t.screen();
    await s.t.press(ESC);
    const closed = s.t.screen();
    await s.stop();
    expect(startCommand).not.toHaveBeenCalled();
    expect(screen).toContain("not in tmux: run mesh debrief G169.debrief");
    expect(closed).not.toContain("y start debrief");
  });

  it("test_RL62_z_snoozes_a_debrief_closed_or_opened", async () => {
    const s = await start(fakeClient());
    await onDebrief(s);
    await s.t.press("z");
    const one = s.t.screen();
    expect(s.cursorLine()).toContain("G174");
    await s.t.press(ENTER, "z");
    const none = s.t.screen();
    await s.stop();
    expect(one).toContain("snoozed G169 for 1 h");
    expect(one).toContain("DEBRIEFS (1)");
    expect(none).toContain("snoozed G174 for 1 h");
    expect(none).not.toContain("DEBRIEFS (");
    // The header still counts what the hub sends.
    expect(none).toContain("debriefs (2)");
  });

  it("startDebriefSession runs mesh debrief into a new debrief-<rand4> session and keeps the client on destroy", async () => {
    const calls: { cmd: string; args: string[]; env?: Record<string, string | undefined> | undefined }[] = [];
    const runner: Runner = async (cmd, args, o) => {
      calls.push({ cmd, args: [...args], env: o?.env });
      if (args.includes("has-session")) return { code: args.includes("=debrief-used") ? 0 : 1, stdout: "", stderr: "" };
      if (args.includes("display-message")) return { code: 0, stdout: "%9\n", stderr: "" };
      return { code: 0, stdout: "Claimed G1.debrief.\n", stderr: "" };
    };
    const names = ["used", "ab12"];
    const env = { TMUX: "/tmp/s,1,0", PATH: "/bin" };
    const r = await startDebriefSession({ step: "G1.debrief", self: ["/node", "/mesh.mjs"], cwd: "/work", server: { socketPath: "/tmp/s" }, env, runner, rand: () => names.shift() ?? "zz99" });
    expect(r).toEqual({ session: "debrief-ab12", pane: "%9" });
    const mesh = calls.find((c) => c.cmd === "/node");
    expect(mesh?.args).toEqual(["/mesh.mjs", "debrief", "G1.debrief", "--session", "debrief-ab12", "--no-tui", "--no-bind"]);
    expect(mesh?.env).toBe(env);
    const tmuxArgs = calls.filter((c) => c.cmd === "tmux").map((c) => c.args.join(" "));
    expect(tmuxArgs).toContain("-S /tmp/s display-message -p -t =debrief-ab12: #{pane_id}");
    expect(tmuxArgs).toContain("-S /tmp/s set-option -t =debrief-ab12: detach-on-destroy off");
    expect(tmuxArgs.some((a) => a.includes("new-session"))).toBe(false);
  });

  it("startDebriefSession with returnTo: Claude's exit brings the client back there and closes the debrief session", async () => {
    const calls: string[][] = [];
    const runner: Runner = async (cmd, args) => {
      calls.push([cmd, ...args]);
      if (args.includes("has-session")) return { code: 1, stdout: "", stderr: "" };
      if (args.includes("display-message")) return { code: 0, stdout: "%9\n", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    };
    await startDebriefSession({ step: "G1.debrief", self: ["/node", "/mesh.mjs"], cwd: "/w", server: { socketPath: "/tmp/s" }, env: {}, runner, rand: () => "ab12", returnTo: "mesh" });
    const tmuxCalls = calls.filter((c) => c[0] === "tmux").map((c) => c.slice(1));
    const hook = tmuxCalls.findIndex((a) => a.includes("set-hook"));
    const remain = tmuxCalls.findIndex((a) => a.includes("remain-on-exit"));
    expect(tmuxCalls[hook]).toEqual(["-S", "/tmp/s", "set-hook", "-t", "=debrief-ab12:", "pane-died", "if-shell -F '#{session_attached}' 'switch-client -t =mesh:' ; kill-session -t =debrief-ab12"]);
    expect(tmuxCalls[remain]).toEqual(["-S", "/tmp/s", "set-option", "-w", "-t", "%9", "remain-on-exit", "on"]);
    // The hook first: a dead pane never stays without it.
    expect(hook).toBeLessThan(remain);
  });

  it("returnOnExit refuses unsafe names and sets nothing; a failed hook sets no remain-on-exit", async () => {
    const calls: string[][] = [];
    const ok: Runner = async (_c, args) => (calls.push([...args]), { code: 0, stdout: "", stderr: "" });
    expect(await returnOnExit("debrief-ab12", "%9", "my 'mesh'", { runner: ok })).toBe(false);
    expect(await returnOnExit("debrief-ab12", "%9", "debrief-ab12", { runner: ok })).toBe(false);
    expect(calls).toEqual([]);
    const failHook: Runner = async (_c, args) => (calls.push([...args]), { code: args.includes("set-hook") ? 1 : 0, stdout: "", stderr: "" });
    expect(await returnOnExit("debrief-ab12", "%9", "mesh", { runner: failHook })).toBe(false);
    expect(calls.some((a) => a.includes("remain-on-exit"))).toBe(false);
  });

  it("startDebriefSession throws the command's error and makes no session", async () => {
    const calls: string[][] = [];
    const runner: Runner = async (cmd, args) => {
      calls.push([cmd, ...args]);
      if (args.includes("has-session")) return { code: 1, stdout: "", stderr: "" };
      return { code: 1, stdout: "", stderr: 'warning: x\n"rust-ovs" is ambiguous\n' };
    };
    await expect(startDebriefSession({ step: "G1.debrief", self: ["/node", "/mesh.mjs"], cwd: "/w", server: {}, env: {}, runner, rand: () => "ab12" })).rejects.toThrow('"rust-ovs" is ambiguous');
    expect(calls.some((c) => c.includes("display-message"))).toBe(false);
  });
});
