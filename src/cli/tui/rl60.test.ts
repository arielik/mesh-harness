// RL-60 TUI follow-ups: the claude attach exit code (jump), keys typed while away do not replay (S4), FOR YOU
// age fold (setting forYouAge), and x closes a failed, parked or paused step through /local/act. The TUI runs on a
// fake terminal with a fake DaemonClient; nothing here talks to a daemon, a hub, tmux or claude.

import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VtScreen } from "../../../test/helpers/vt-screen.ts";
import type { DaemonClient, EventsOptions } from "../client.ts";
import { attentionKey, type Attention, type DebriefSummary, type Message, type OfferView, type Session } from "../../protocol/index.ts";
import type { LocalEvent } from "../../protocol/local-events.ts";
import { actOutcome, buildForYou, itemKeys, OLDER_KEY, olderRow, openHints, openLines, type ForYouItem } from "./foryou.ts";
import { keyLines } from "./overlays.ts";
import { forYouCount } from "./render.ts";
import { DEFAULT_SETTINGS, forYouAgeMs, loadSettings, saveSettings, SETTING_ROWS, settingsKey } from "./settings.ts";
import { ATTACH_FAIL_MS, attachResult, jump, runTui, type AttachChild, type TuiOptions } from "./tui.ts";

const NOW = Date.now();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ENTER = "\r";
const ESC = "\x1b";
const DOWN = "\x1b[B";
const UP = "\x1b[A";

const restore: (() => void)[] = [];
afterEach(() => {
  for (const f of restore.splice(0).reverse()) f();
  vi.useRealTimers();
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
    startedAt: NOW - 5 * 86_400_000,
    lastEventAt: NOW - 3 * 86_400_000 - i * 1000,
    turns: 1,
    humanPrompts: 1,
    seenByReconciler: true,
    name: "sess" + i,
    repo: { id: "r" + i, name: "repo" + i },
    ...o,
  } as Session;
}

const PLAN: Attention = { kind: "approval", text: "plan v2 waits for your approval · 5 steps", goal: "G14", at: NOW - 9 * 60_000, planVersion: 2, act: "approve-plan" };
const GATE: Attention = { kind: "approval", text: "gate R1 waits for your decision", goal: "G12", step: "G12.gate", at: NOW - 25 * 60_000, act: "pass-gate", rejectCommand: 'mesh step reject G12.gate --reopen api,tests --comment "…"' };
const QUESTION: Attention = { kind: "question", text: "G12.api: which branch for the hotfix?", goal: "G12", step: "G12.api", question: 7, at: NOW - 31 * 60_000, act: "answer-question" };
const FAILED: Attention = { kind: "failed", text: "failed: 3 tests failed in the auth suite", goal: "G12", step: "G12.tests", at: NOW - 2 * 3_600_000 };
const NEEDS: Attention = { kind: "needs_you", text: "auth-fix needs you", sid: "s001", at: NOW - 60_000 };
const OFFER_ATT: Attention = { kind: "offer", text: "G15.ci offered", goal: "G15", step: "G15.ci", at: NOW };
const OFFER: OfferView = { step: "G15.ci", goal: "G15", title: "move CI jobs to new runners", repo: "infra", kind: "implement", machine: "m1", to: "m1", by: "alice", at: NOW - 3_600_000, expiresAt: NOW + 3_600_000, auto: false } as OfferView;
const keyOf = (a: Attention) => a.key ?? attentionKey(a);

function proposal(id: number, line: string) {
  return { id, sid: "aide", action: "say", args: { to: "ratelimit", text: "rebase" }, why: "it is behind main", origin: "person", unprompted: false, after: [], state: "open", createdAt: NOW - 120_000, expiresAt: NOW + 3_600_000, line };
}
const INSTRUCTION = { id: 4, op: "instruct", text: "Answer in short lines.", at: NOW - 180_000, from: "person", state: "pending" };

interface Term {
  input: PassThrough & { isTTY?: boolean; setRawMode?: (b: boolean) => unknown; isRaw?: boolean };
  frames: string[];
  screen(): string;
  press(...keys: string[]): Promise<void>;
}

function fakeTerminal(columns = 140, rows = 40): Term {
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
    press: async (...keys) => {
      for (const k of keys) {
        input.write(k);
        await sleep(40);
      }
    },
  };
}

interface FakeOpts {
  sessions?: Session[];
  messages?: Message[];
  attention?: Attention[] | null;
  offers?: OfferView[];
  proposals?: ReturnType<typeof proposal>[];
  instructions?: (typeof INSTRUCTION)[];
  act?: (body: Record<string, unknown>) => unknown;
  stream?: boolean;
}

function fakeClient(o: FakeOpts = {}) {
  const calls: { name: string; args: unknown[] }[] = [];
  const st = { attention: o.attention === undefined ? [PLAN, GATE, QUESTION, FAILED, NEEDS, OFFER_ATT] : o.attention, offers: o.offers ?? [OFFER], proposals: o.proposals ?? [], instructions: o.instructions ?? [] };
  let emit: ((e: LocalEvent) => void) | undefined;
  const rec =
    <T,>(name: string, f: (...a: never[]) => T) =>
    async (...a: unknown[]) => {
      calls.push({ name, args: a });
      return f(...(a as never[]));
    };
  const sessions = o.sessions ?? [sess(1, { state: "needs_you", needs: "permission", stateSince: NOW - 60_000 }), sess(2)];
  const client: Record<string, unknown> = {
    sessions: rec("sessions", () => ({ sessions, messages: o.messages ?? [] })),
    reconcile: rec("reconcile", () => ({ sessions, messages: o.messages ?? [] })),
    status: rec("status", () => ({ hub: "ok", mode: "team", version: "test" })),
    offers: rec("offers", () => st.offers),
    debriefs: rec("debriefs", () => ({ debriefs: [], decided: [] })),
    runs: rec("runs", () => []),
    aide: rec("aide", () => ({ enabled: true, state: "idle", turnsToday: 0, packs: [], openProposals: st.proposals.length })),
    aideTurn: rec("aideTurn", () => Promise.reject(new Error("none"))),
    aideNotes: rec("aideNotes", () => ({ instructions: st.instructions, notes: [] })),
    proposals: rec("proposals", () => ({ proposals: st.proposals })),
    proposalHold: rec("proposalHold", () => undefined),
    proposalDecide: rec("proposalDecide", (id: number, decision: string) => {
      st.proposals = st.proposals.filter((p) => p.id !== id);
      return { proposal: { ...proposal(id, "x"), state: decision === "confirm" ? "done" : "rejected", result: { ok: true, message: "sent" } } };
    }),
    instructionDecide: rec("instructionDecide", (id: number, d: string) => {
      st.instructions = st.instructions.filter((x) => x.id !== id);
      return { instruction: INSTRUCTION, result: d === "keep" ? "kept" : "rejected" };
    }),
    attention: rec("attention", () => st.attention),
    act: rec("act", (body: Record<string, unknown>) => {
      const r = (o.act ? o.act(body) : { ok: true, action: body.action, key: body.key, result: {}, item: null }) as Record<string, unknown>;
      // The hub no longer lists an item that was decided or is gone.
      if (r.ok || r.code === "act-gone") st.attention = (st.attention ?? []).filter((a) => keyOf(a) !== body.key);
      return r.ok ? { ...r, attention: st.attention } : r;
    }),
    accept: rec("accept", (step: string) => {
      st.offers = st.offers.filter((x) => x.step !== step);
      return { step, sid: "s002", message: "Accepted " + step + "." };
    }),
    decline: rec("decline", (step: string) => {
      st.offers = st.offers.filter((x) => x.step !== step);
      return { step: { id: step } };
    }),
    read: rec("read", () => ({ view: "goal", at: NOW, offline: false, text: "G14 Dark mode\nPLAN v2\n  1. tokens\n  2. toggle\n  3. contrast", authored: [] })),
    fleet: rec("fleet", () => ({ machines: [] })),
    pulses: rec("pulses", () => ({ pulses: [], goals: [] })),
    goals: rec("goals", () => []),
  };
  if (o.stream) {
    client.events = (on: (e: LocalEvent) => void, opts: EventsOptions) => {
      calls.push({ name: "events", args: [] });
      emit = on;
      opts.onState?.("connecting");
      setTimeout(() => {
        opts.onState?.("open");
        on({ type: "hello", rev: 1, schema: 1, bootId: "b1", snapshot: { sessions, messages: o.messages ?? [] }, status: { hub: "ok", mode: "team", version: "test" } } as LocalEvent);
      }, 5);
      return { close: () => undefined, state: "open" };
    };
  }
  return {
    client: client as unknown as DaemonClient,
    calls,
    st,
    emit: (e: LocalEvent) => emit?.(e),
    count: (name: string) => calls.filter((c) => c.name === name).length,
    args: (name: string) => calls.filter((c) => c.name === name).map((c) => c.args),
  };
}

function tempState(): string {
  const dir = mkdtempSync(join(tmpdir(), "mesh-t3-"));
  restore.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function start(f: ReturnType<typeof fakeClient>, o: Partial<TuiOptions> = {}, size: [number, number] = [140, 40]) {
  const t = fakeTerminal(...size);
  const done = runTui(f.client, { header: "mesh test", env: {}, events: o.events ?? (f.calls.length >= 0 && (f.client as { events?: unknown }).events ? undefined : false), stateDir: tempState(), ...o });
  done.catch(() => undefined);
  await sleep(200);
  return {
    t,
    done,
    /** The screen line that holds \`text\`. */
    lineOf: (text: string) => t.screen().split("\n").find((l) => l.includes(text)) ?? "",
    stop: async () => {
      t.input.write("\x03");
      await Promise.race([done.catch(() => 0), sleep(500)]);
    },
  };
}

/** Move the cursor up from the first session to the row that contains \`text\` (FOR YOU is above the sessions). */
async function cursorTo(s: Awaited<ReturnType<typeof start>>, text: string) {
  for (let i = 0; i < 12 && !s.lineOf(text).includes("›"); i++) await s.t.press(UP);
  expect(s.lineOf(text)).toContain("›");
}


const DAY = 86_400_000;

// ---------------------------------------------------------------------------------------------
// (1) claude attach: only a quick non-zero exit (or no claude) is a failure.

function fakeSpawn(ms: number, end: { code?: number | null; signal?: NodeJS.Signals | null; error?: string }) {
  let clock = 1_000;
  const spawned: string[][] = [];
  return {
    spawned,
    deps: {
      now: () => clock,
      spawn: (cmd: string, args: string[]) => {
        spawned.push([cmd, ...args]);
        const c = new EventEmitter();
        setTimeout(() => {
          clock += ms;
          if (end.error !== undefined) c.emit("error", new Error(end.error));
          else c.emit("close", end.code ?? null, end.signal ?? null);
        }, 1);
        return c as unknown as AttachChild;
      },
    },
  };
}

const BG = { sid: "bg", name: "bg", claudeSessionIds: [], cwd: "/w", kind: "background", bgId: "bg-1", state: "idle", quiet: false, startedAt: 0, lastEventAt: 0, turns: 0, humanPrompts: 0, seenByReconciler: true } as unknown as Session;

describe("RL-60 claude attach exit code", () => {
  it("test_RL60_attach_quick_nonzero_exit_fails: a non-zero exit within 2 s could not connect", async () => {
    const f = fakeSpawn(500, { code: 1 });
    const order: string[] = [];
    const r = await jump(BG, {}, () => order.push("leave"), () => order.push("enter"), undefined, f.deps);
    expect(r).toEqual({ ok: false, message: "claude attach bg-1 failed (exit 1)" });
    expect(f.spawned).toEqual([["claude", "attach", "bg-1"]]);
    expect(order).toEqual(["leave", "enter"]);
  });

  it("test_RL60_attach_later_exit_is_a_return: exit 0, 130 and a signal are a normal return", async () => {
    for (const [ms, end] of [
      [60_000, { code: 0 }],
      [100, { code: 0 }],
      [100, { code: 130 }],
      [100, { signal: "SIGHUP" as NodeJS.Signals }],
      [100, { signal: "SIGINT" as NodeJS.Signals }],
    ] as const) {
      const f = fakeSpawn(ms, end);
      expect(await jump(BG, {}, undefined, undefined, undefined, f.deps), JSON.stringify([ms, end])).toEqual({ ok: true, message: "back from bg-1" });
    }
  });

  it("test_RL60_attach_spawn_error_fails: no claude to run is a failure", async () => {
    const f = fakeSpawn(0, { error: "spawn claude ENOENT" });
    expect(await jump(BG, {}, undefined, undefined, undefined, f.deps)).toEqual({ ok: false, message: "claude attach bg-1 failed (spawn claude ENOENT)" });
  });

  it("test_RL60_attach_result_rules: attachResult at the 2 s edge", () => {
    expect(attachResult("b", "claude attach b", { code: 3, signal: null, ms: ATTACH_FAIL_MS - 1 }).ok).toBe(false);
    expect(attachResult("b", "claude attach b", { code: 3, signal: null, ms: ATTACH_FAIL_MS }).ok).toBe(true);
    expect(attachResult("b", "claude attach b", { code: null, signal: "SIGTERM", ms: 10 }).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// (2) S4: keys typed while the TUI is left for an attached session do not replay in the TUI.

describe("RL-60 S4 keys typed while away", () => {
  it("test_RL60_S4_keys_typed_in_attach_do_not_replay: q, x and y typed during the attach neither quit nor confirm", async () => {
    const bg = sess(1, { kind: "background", bgId: "bg-1" } as Partial<Session>);
    const f = fakeClient({ sessions: [bg, sess(2)], attention: [], offers: [] });
    const term: { t?: Term } = {};
    let typedWhileAway = false;
    const fakeJump: NonNullable<TuiOptions["jump"]> = async (_s, _env, before, after) => {
      before?.();
      // What the person types in the attached session: the TUI's stdin is paused, so it waits in the stream.
      term.t?.input.write("q");
      term.t?.input.write("x");
      term.t?.input.write("y");
      typedWhileAway = true;
      await sleep(80);
      after?.();
      return { ok: true, message: "back from bg-1" };
    };
    const s = await start(f, { jump: fakeJump });
    term.t = s.t;
    let finished = false;
    void s.done.then(() => {
      finished = true;
    });
    expect(s.lineOf("sess1")).toContain("›");
    await s.t.press(ENTER);
    await sleep(250);
    const screen = s.t.screen();
    // The TUI still takes keys: ↓ moves the cursor.
    await s.t.press(DOWN);
    const moved = s.lineOf("sess2");
    const stillRunning = !finished;
    await s.stop();
    expect(typedWhileAway).toBe(true);
    expect(stillRunning).toBe(true);
    expect(screen).toContain("back from bg-1");
    expect(screen).not.toMatch(/Kill \S+ \(pid|killing|killed/);
    expect(f.count("kill")).toBe(0);
    expect(f.count("act")).toBe(0);
    expect(moved).toContain("›");
  });
});

// ---------------------------------------------------------------------------------------------
// (3) FOR YOU age: items older than the forYouAge setting fold into one last row.

const OLD_FAILED: Attention = { kind: "failed", text: "failed: old lint run", goal: "G3", step: "G3.lint", at: NOW - 10 * DAY };
const OLD_OVERDUE: Attention = { kind: "debrief_overdue", text: "debrief G4.debrief is overdue", goal: "G4", step: "G4.debrief", at: NOW - 20 * DAY };

describe("RL-60 FOR YOU age", () => {
  it("test_RL60_age_build: buildForYou leaves out and counts rows older than maxAgeMs; showOlder keeps them marked old (RL-62: no debrief rows)", () => {
    const debrief: DebriefSummary = { step: "G5.debrief", goal: "G5", title: "old debrief", repo: "svc", state: "ready", items: 2, read: false, at: NOW - 9 * DAY };
    const noTime: DebriefSummary = { step: "G6.debrief", goal: "G6", title: "older hub debrief", repo: "svc", state: "ready", items: 1, read: false };
    const src = { attention: [PLAN, FAILED, OLD_FAILED, OLD_OVERDUE], debriefs: [debrief, noTime], now: NOW };
    const all = buildForYou(src);
    expect(all.older).toBe(0);
    // RL-62 REQ-62-12: the debriefs are rows of their own pane, never FOR YOU rows (the pane does not fold).
    expect(all.rows).toHaveLength(4);
    expect(all.rows.some((r) => r.kind === "debrief")).toBe(false);
    const folded = buildForYou({ ...src, maxAgeMs: forYouAgeMs("7d") });
    expect(folded.older).toBe(2);
    expect(folded.rows.map((r) => r.key)).toEqual([keyOf(PLAN), keyOf(FAILED)]);
    const shown = buildForYou({ ...src, maxAgeMs: forYouAgeMs("7d"), showOlder: true });
    expect(shown.rows).toHaveLength(4);
    expect(shown.rows.filter((r) => r.old).map((r) => r.key).sort()).toEqual([keyOf(OLD_FAILED), keyOf(OLD_OVERDUE)].sort());
    expect(buildForYou({ ...src, maxAgeMs: forYouAgeMs("30d") }).older).toBe(0);
    expect(buildForYou({ ...src, maxAgeMs: forYouAgeMs("1d") }).older).toBe(2);
    // The fold row counts its items: 2 rows + 2 folded = 4 for you, 2 older.
    expect(forYouCount([...folded.rows, olderRow(folded.older)])).toEqual({ n: 4, older: 2 });
    expect(olderRow(3)).toMatchObject({ key: OLDER_KEY, name: "…", text: "3 older · ⏎ shows them" });
  });

  it("test_RL60_age_setting: forYouAge is in the c panel and tui.json (1d 3d 7d 30d all; default 7d)", () => {
    expect(DEFAULT_SETTINGS.forYouAge).toBe("7d");
    expect(SETTING_ROWS).toContain("forYouAge");
    const cursor = SETTING_ROWS.indexOf("forYouAge");
    expect(settingsKey({ cursor }, DEFAULT_SETTINGS, "\x1b[C")).toEqual({ kind: "set", change: { forYouAge: "30d" } });
    expect(settingsKey({ cursor }, { ...DEFAULT_SETTINGS, forYouAge: "all" }, " ")).toEqual({ kind: "set", change: { forYouAge: "1d" } });
    expect(settingsKey({ cursor }, DEFAULT_SETTINGS, "\x1b[D")).toEqual({ kind: "set", change: { forYouAge: "3d" } });
    const dir = tempState();
    expect(loadSettings(dir).forYouAge).toBe("7d");
    saveSettings(dir, { forYouAge: "all" });
    expect(loadSettings(dir).forYouAge).toBe("all");
    saveSettings(dir, { bell: "for-you" });
    expect(loadSettings(dir)).toMatchObject({ forYouAge: "all", bell: "for-you" });
    expect(JSON.parse(readFileSync(join(dir, "tui.json"), "utf8"))).toMatchObject({ forYouAge: "all" });
    expect(forYouAgeMs("1d")).toBe(DAY);
    expect(forYouAgeMs("30d")).toBe(30 * DAY);
    expect(forYouAgeMs("all")).toBeUndefined();
  });

  it("test_RL60_age_fold_row_and_enter: old items fold into one last row; the header counts them; ⏎ shows them for this run", async () => {
    const f = fakeClient({ attention: [PLAN, FAILED, OLD_FAILED, OLD_OVERDUE], offers: [] });
    const s = await start(f);
    const before = s.t.screen();
    await cursorTo(s, "2 older · ⏎ shows them");
    await s.t.press("z");
    const zSays = s.t.screen();
    await s.t.press(ENTER);
    await sleep(60);
    const after = s.t.screen();
    await s.stop();
    // RL-62 REQ-62-8: the header counts them; the FOR YOU head says how many are older.
    expect(before).toContain("needs you (1) · decide (4) · offers (0)");
    expect(before).toContain("NEEDS YOU · DECIDE (4, 2 older)");
    expect(before).toContain("2 older · ⏎ shows them");
    expect(before).not.toContain("old lint run");
    expect(before).not.toContain("G4.debrief is overdue");
    // The fold row is the last row of the group: after the newer items.
    expect(before.indexOf("2 older · ⏎ shows them")).toBeGreaterThan(before.indexOf("3 tests failed"));
    expect(zSays).toContain("⏎ shows the older items; c Needs-you age sets the age");
    expect(after).toContain("old lint run");
    expect(after).toContain("G4.debrief is overdue");
    expect(after).not.toContain("⏎ shows them");
    expect(after).toContain("showing 2 older items (this run; c Needs-you age sets the age)");
    expect(after).toContain("needs you (1) · decide (4) · offers (0)");
  });

  it("test_RL60_age_setting_in_tui: all shows every item; changing For you in c folds again at once and saves", async () => {
    const saved: unknown[] = [];
    const f = fakeClient({ attention: [PLAN, OLD_FAILED, OLD_OVERDUE], offers: [] });
    const s = await start(f, { settings: { forYouAge: "all" }, saveSettings: (x) => saved.push(x) });
    const all = s.t.screen();
    await s.t.press("c");
    for (let i = 0; i < SETTING_ROWS.indexOf("forYouAge"); i++) await s.t.press("j");
    // all -> 1d
    await s.t.press("\x1b[C");
    const panel = s.t.screen();
    await s.t.press(ESC);
    await sleep(40);
    const folded = s.t.screen();
    await s.stop();
    expect(all).toContain("old lint run");
    expect(all).not.toContain("older");
    expect(panel).toContain("Needs-you age");
    expect(panel).toContain("forYouAge: 1d (saved)");
    expect(saved).toEqual([{ forYouAge: "1d" }]);
    expect(folded).toContain("2 older · ⏎ shows them");
    expect(folded).not.toContain("old lint run");
  });

  it("test_RL60_age_i_skips_folded: i never lands on the fold row or a shown older item", async () => {
    const f = fakeClient({ attention: [PLAN, OLD_FAILED], offers: [], sessions: [sess(1, { state: "needs_you", needs: "permission", stateSince: NOW - 60_000 }), sess(2)] });
    const s = await start(f);
    const marks: string[] = [];
    for (let i = 0; i < 4; i++) {
      await s.t.press("i");
      marks.push(s.lineOf("1 older · ⏎"));
    }
    await cursorTo(s, "1 older · ⏎");
    await s.t.press(ENTER);
    const marks2: string[] = [];
    for (let i = 0; i < 4; i++) {
      await s.t.press("i");
      marks2.push(s.lineOf("old lint run"));
    }
    await s.stop();
    for (const m of marks) expect(m).not.toContain("›");
    for (const m of marks2) expect(m).not.toContain("›");
  });

  it("test_RL60_age_bell_ignores_folded: an item older than the setting does not ring; a new one does", async () => {
    const f = fakeClient({ stream: true, attention: [PLAN], offers: [] });
    const s = await start(f, { events: undefined, settings: { bell: "for-you" } });
    await sleep(100);
    const bells = () => s.t.frames.filter((x) => x === "\x07").length;
    const b0 = bells();
    f.st.attention = [...(f.st.attention ?? []), OLD_FAILED];
    f.emit({ type: "invalidate", rev: 5, what: ["attention"] } as LocalEvent);
    await sleep(100);
    const b1 = bells();
    await cursorTo(s, "1 older · ⏎");
    await s.t.press(ENTER);
    await sleep(60);
    const b2 = bells();
    f.st.attention = [...(f.st.attention ?? []), { kind: "failed", text: "lint failed now", goal: "G20", step: "G20.lint", at: NOW }];
    f.emit({ type: "invalidate", rev: 6, what: ["attention"] } as LocalEvent);
    await sleep(100);
    const b3 = bells();
    await s.stop();
    expect(b0).toBe(0);
    expect(b1).toBe(0);
    expect(b2).toBe(0);
    expect(b3).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------
// (4) x closes a failed, parked or paused step from FOR YOU.

const PAUSED: Attention = { kind: "paused", text: "paused: the holder went away", goal: "G12", step: "G12.docs", at: NOW - 3_600_000 };

describe("RL-60 close a step from FOR YOU", () => {
  it("test_RL60_close_keys: x only on a failed, parked or paused step; in its hints, its lines and the ? overlay", () => {
    const rows = buildForYou({ attention: [PLAN, GATE, QUESTION, FAILED, PAUSED, { ...FAILED, kind: "parked", step: "G12.park", text: "parked" }], now: NOW }).rows;
    const by = (k: string) => rows.find((r) => r.key === k) as ForYouItem;
    expect(itemKeys(by(keyOf(FAILED)))).toMatchObject({ act: "resume-step", x: "x close" });
    expect(itemKeys(by(keyOf(PAUSED)))).toMatchObject({ x: "x close", command: "mesh show G12" });
    expect(itemKeys(by(keyOf(PAUSED))).y).toBeUndefined();
    expect(itemKeys(by("parked:G12:G12.park:-")).x).toBe("x close");
    for (const a of [PLAN, GATE, QUESTION]) expect(itemKeys(by(keyOf(a))).x).toBeUndefined();
    expect(openHints(by(keyOf(FAILED)), 0, 1)).toContain("x close");
    expect(openHints(by(keyOf(PLAN)), 0, 1)).not.toContain("x close");
    expect(openLines(by(keyOf(PAUSED)), 120).join("\n")).toContain("x closes G12.docs as overridden");
    expect(keyLines(160).join("\n")).toContain("x closes it as overridden");
  });

  it("test_RL60_close_sends_close_step: x asks a reason; ⏎ sends close-step with it through act; the row leaves", async () => {
    const f = fakeClient({ offers: [] });
    const s = await start(f);
    await cursorTo(s, "3 tests failed");
    await s.t.press(ENTER, "x");
    const prompt = s.t.screen();
    await s.t.press("f", "l", "a", "k", "y", ENTER);
    await sleep(80);
    const screen = s.t.screen();
    await s.stop();
    expect(prompt).toContain("close G12.tests as overridden, reason (Esc cancels): ");
    expect(f.args("act")).toEqual([[{ action: "close-step", key: keyOf(FAILED), text: "flaky" }]]);
    expect(screen).toContain("closed G12.tests as overridden; mesh step resume G12.tests undoes it");
    expect(screen).not.toContain("3 tests failed");
  });

  it("test_RL60_close_esc_and_empty_send_nothing: Esc cancels; an empty reason sends nothing; x on a plan does nothing", async () => {
    const f = fakeClient({ offers: [] });
    const s = await start(f);
    await cursorTo(s, "3 tests failed");
    await s.t.press(ENTER, "x", "a", ESC);
    const esc = s.t.screen();
    await s.t.press("x", ENTER);
    const empty = s.t.screen();
    await s.t.press(ESC);
    await cursorTo(s, "plan v2 waits");
    await s.t.press(ENTER, "x");
    const plan = s.t.screen();
    await s.stop();
    expect(esc).toContain("not closed; nothing was sent");
    expect(empty).toContain("a close needs a reason; nothing was sent");
    expect(plan).toContain("x does nothing on G14");
    expect(f.count("act")).toBe(0);
  });

  it("test_RL60_close_hub_old: act-hub-old shows the CLI command; the row stays", async () => {
    const command = 'mesh step close G12.tests --reason "…"';
    const f = fakeClient({ offers: [], act: () => ({ ok: false, status: 409, code: "act-hub-old", error: "older hub", item: FAILED, command }) });
    const s = await start(f);
    await cursorTo(s, "3 tests failed");
    await s.t.press(ENTER, "x", "o", "l", "d", ENTER);
    await sleep(80);
    const screen = s.t.screen();
    await s.stop();
    expect(screen).toContain(`the hub is too old to close a step from here; run: ${command}`);
    expect(screen).toContain("3 tests failed");
  });

  it("test_RL60_close_outcome: actOutcome names the close and its undo; hub-old without a command makes one", () => {
    const item = buildForYou({ attention: [PAUSED], now: NOW }).rows[0] as ForYouItem;
    expect(actOutcome({ ok: true, action: "close-step", key: item.key, result: {}, item: null, attention: [] }, item, "close-step").status).toBe("closed G12.docs as overridden; mesh step resume G12.docs undoes it");
    expect(actOutcome({ ok: false, status: 409, code: "act-hub-old", error: "x" }, item, "close-step").status).toBe('the hub is too old to close a step from here; run: mesh step close G12.docs --reason "…"');
  });
});

// ---------------------------------------------------------------------------------------------
// RL-60 review fixes (1, 2, 7).

describe("RL-60 review fixes in the TUI", () => {
  it("test_RL60_fix_1: a daemon that does not know close-step (act-unknown) says it is older and gives the CLI line", () => {
    const item = buildForYou({ attention: [FAILED], now: NOW }).rows[0] as ForYouItem;
    const r = { ok: false, code: "act-unknown", error: "unknown action close-step; one of approve-plan, pass-gate" } as unknown as Parameters<typeof actOutcome>[0];
    const o = actOutcome(r, item, "close-step");
    expect(o).toEqual({ status: 'the daemon is older than this TUI; restart it (mesh upgrade --restart), or run: mesh step close G12.tests --reason "…"', drop: false });
    // Another act-unknown keeps the daemon's text.
    expect(actOutcome(r, item, "resume-step").status).toBe("unknown action close-step; one of approve-plan, pass-gate");
  });

  it("test_RL60_fix_2: an error exit after 2 s is a return that is not marked seen and says the exit code", async () => {
    for (const [ms, code] of [
      [ATTACH_FAIL_MS + 1_000, 1],
      [60_000, 2],
    ] as const) {
      const f = fakeSpawn(ms, { code });
      expect(await jump(BG, {}, undefined, undefined, undefined, f.deps)).toEqual({ ok: true, seen: false, message: `claude attach bg-1 exited ${code}` });
    }
    expect(attachResult("b", "claude attach b", { code: 3, signal: null, ms: ATTACH_FAIL_MS })).toEqual({ ok: true, seen: false, message: "claude attach b exited 3" });
    expect(attachResult("b", "claude attach b", { code: 3, signal: null, ms: ATTACH_FAIL_MS - 1 })).toEqual({ ok: false, message: "claude attach b failed (exit 3)" });
    for (const end of [{ code: 0, signal: null }, { code: 130, signal: null }, { code: null, signal: "SIGHUP" as NodeJS.Signals }]) {
      expect(attachResult("b", "claude attach b", { ...end, ms: 60_000 })).toEqual({ ok: true, message: "back from b" });
    }
  });

  it("test_RL60_fix_7: buildForYou keeps the open item when it only aged past the cut (marked old, not counted)", () => {
    const src = { attention: [PLAN, OLD_FAILED, OLD_OVERDUE], now: NOW, maxAgeMs: forYouAgeMs("7d") };
    const kept = buildForYou({ ...src, keep: keyOf(OLD_FAILED) });
    expect(kept.rows.map((r) => r.key)).toEqual([keyOf(PLAN), keyOf(OLD_FAILED)].sort((a, b) => kept.rows.findIndex((r) => r.key === a) - kept.rows.findIndex((r) => r.key === b)));
    expect(kept.rows.find((r) => r.key === keyOf(OLD_FAILED))?.old).toBe(true);
    expect(kept.older).toBe(1);
    expect(buildForYou(src).older).toBe(2);
    // A keep of a key that is not there changes nothing.
    expect(buildForYou({ ...src, keep: "nope" })).toEqual(buildForYou(src));
  });

  it("test_RL60_fix_7: an open item that ages past forYouAge stays open (no 'no longer waiting on you')", async () => {
    const aging: Attention = { kind: "failed", text: "failed: aging suite", goal: "G30", step: "G30.t", at: Date.now() - DAY + 1_000 };
    const f = fakeClient({ stream: true, attention: [PLAN, aging], offers: [] });
    const s = await start(f, { events: undefined, settings: { forYouAge: "1d" } });
    await cursorTo(s, "aging suite");
    await s.t.press(ENTER);
    const opened = s.t.screen();
    await sleep(1_200);
    f.emit({ type: "invalidate", rev: 5, what: ["attention"] } as LocalEvent);
    await sleep(150);
    const after = s.t.screen();
    await s.stop();
    expect(opened).toContain("x close");
    expect(after).not.toContain("no longer waiting on you");
    expect(after).toContain("aging suite");
    expect(after).toContain("x close");
  });
});
