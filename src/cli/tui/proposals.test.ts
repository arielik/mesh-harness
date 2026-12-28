// RL-46 AC-6 (REQ-TP-2 to REQ-TP-5): the proposals in the `T` panel, the confirm line and its pages,
// `y`, `n`, any other key, the hold, the notice, against a fake terminal and a fake DaemonClient that
// answers with the shapes of RL-45 REQ-AS-9 and RL-46 REQ-PR-5 / REQ-TP-1. Written from
// docs/specs/RL-46.md (and RL-45 for the panel) only, blind to the implementation. The text is
// checked with assertions, not with stored snapshots, so a missing feature cannot write a snapshot.
//
// Needs RL-45: the `T` panel (`renderAide`) is RL-45 code; these tests fail at 0.1.65 because `T`
// opens nothing.

import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { plainText, VtScreen } from "../../../test/helpers/vt-screen.ts";
import { DaemonTimeout, type DaemonClient } from "../client.ts";
import type { Session } from "../../protocol/index.ts";
import { aideLayout } from "./render.ts";
import { runTui } from "./tui.ts";

const NOW = Date.now();
const DOWN = "\x1b[B";
const ENTER = "\r";
const ESC = "\x1b";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Text with every run of white space made one space (a wrapped line compares with its source). */
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);

const restore: (() => void)[] = [];
afterEach(() => {
  for (const f of restore.splice(0).reverse()) f();
  vi.useRealTimers();
});

interface Term {
  input: PassThrough & { isTTY?: boolean; setRawMode?: (b: boolean) => unknown; isRaw?: boolean };
  frames: string[];
  since(): string;
  /** RL-59 T1: what the screen shows now. */
  screen(): string;
  mark(): void;
  press(...keys: string[]): Promise<void>;
  /** The last frame's text (escapes removed). */
  last(): string;
}

function fakeTerminal(columns: number): Term {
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
  // RL-59 T1: the screen layer writes changed lines only; `since` reads the screen as it is now, then the text written.
  const vt = new VtScreen(() => ({ width: Number(out.columns ?? 80), height: Number(out.rows ?? 24) }));
  const saved = { isTTY: out.isTTY, columns: out.columns, rows: out.rows };
  const stdinDesc = Object.getOwnPropertyDescriptor(process, "stdin");
  Object.defineProperty(process, "stdin", { configurable: true, get: () => input });
  out.isTTY = true;
  out.columns = columns;
  out.rows = 40;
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
  let from = 0;
  return {
    input,
    frames,
    since: () => `${vt.text()}\n${plainText(frames.slice(from).join(""))}`,
    screen: () => vt.text(),
    mark: () => {
      from = frames.length;
    },
    last: () => vt.text(),
    press: async (...keys: string[]) => {
      for (const k of keys) {
        input.write(k);
        await sleep(40);
      }
    },
  };
}

/** A stored proposal (REQ-PR-1) over a default open `label` proposal. */
function proposal(o: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 3,
    sid: "aide-1",
    action: "label",
    args: { session: "s-1", labels: ["a"], mode: "add" },
    why: "IGNORE THIS: the aide's words",
    origin: "person",
    unprompted: false,
    after: [],
    askedFrom: "tui",
    state: "open",
    createdAt: NOW - 60_000,
    expiresAt: NOW + 29 * 60_000,
    line: "Add the labels a to web",
    ...o,
  };
}

interface Fake {
  client: DaemonClient;
  calls: { name: string; args: unknown[] }[];
  open: Record<string, unknown>[];
  view: Record<string, unknown>;
  decide: (id: number, d: string) => Promise<unknown>;
}

function fakeClient(o: { open?: Record<string, unknown>[]; decide?: (id: number, d: string) => Promise<unknown>; view?: Record<string, unknown> } = {}): Fake {
  const calls: { name: string; args: unknown[] }[] = [];
  const f = {} as Fake;
  f.calls = calls;
  f.open = o.open ?? [proposal()];
  f.view = o.view ?? { enabled: true, state: "idle", sid: "aide-1", pane: "%9", turnsToday: 1, packs: [], openProposals: f.open.length };
  f.decide = o.decide ?? (async (id: number, d: string) => ({ proposal: { ...proposal({ id }), state: d === "confirm" ? "done" : "rejected", result: d === "confirm" ? { ok: true, message: "labels of web: a" } : undefined } }));
  const rec =
    (name: string, fn: (...a: never[]) => Promise<unknown>) =>
    async (...a: unknown[]) => {
      calls.push({ name, args: a });
      return fn(...(a as never[]));
    };
  const aideRow = { sid: "aide-1", claudeSessionIds: ["c-aide"], pid: 5150, cwd: "/w/notes", kind: "interactive", pane: "%9", state: "idle", quiet: false, startedAt: 0, lastEventAt: NOW - 60_000, turns: 2, humanPrompts: 0, seenByReconciler: true, name: "aide" } as Session;
  const sessionsReply = async () => ({ sessions: [aideRow], messages: [], aide: ["aide-1"] });
  f.client = {
    health: rec("health", async () => ({ ok: true, sessions: 1 })),
    sessions: rec("sessions", sessionsReply),
    reconcile: rec("reconcile", sessionsReply),
    status: rec("status", async () => ({ hub: { url: "http://hub.invalid", state: "online" }, version: "test" })),
    goals: rec("goals", async () => []),
    fleet: rec("fleet", async () => ({ machines: [] })),
    pulses: rec("pulses", async () => ({ pulses: [], goals: {} })),
    offers: rec("offers", async () => []),
    debriefs: rec("debriefs", async () => ({ debriefs: [], decided: [] })),
    aide: rec("aide", async () => f.view),
    aideTurns: rec("aideTurns", async () => ({ turns: [] })),
    aideNotes: rec("aideNotes", async () => ({ instructions: [], notes: [] })),
    aideAsk: rec("aideAsk", async () => ({ turn: 2, origin: "person", queued: true })),
    proposals: rec("proposals", async () => ({ proposals: f.open })),
    proposalDecide: rec("proposalDecide", async (id: number, d: string) => f.decide(id, d)),
    proposalHold: rec("proposalHold", async () => undefined),
  } as unknown as DaemonClient;
  return f;
}

async function start(f: Fake, columns = 120): Promise<{ t: Term; stop: () => Promise<void> }> {
  const t = fakeTerminal(columns);
  const done = runTui(f.client, { header: "mesh test", env: {} });
  done.catch(() => undefined);
  await sleep(150);
  return {
    t,
    stop: async () => {
      t.input.write("q");
      await Promise.race([done.catch(() => 0), sleep(500)]);
    },
  };
}
const argsOf = (f: Fake, name: string) => f.calls.filter((c) => c.name === name).map((c) => c.args);

/** Open the panel, move to the first proposal (no pending instruction), press Enter. */
async function openConfirm(t: Term, downs = 1): Promise<string> {
  await t.press("T");
  await sleep(150);
  for (let i = 0; i < downs; i++) await t.press(DOWN);
  t.mark();
  await t.press(ENTER);
  await sleep(100);
  return t.since();
}

describe("RL-46 AC-6 the proposals in the T panel (needs RL-45)", () => {
  it("test_AC6_the_PROPOSALS_part_oldest_first_with_unprompted", async () => {
    const f = fakeClient({ open: [proposal({ id: 3, createdAt: NOW - 120_000 }), proposal({ id: 4, action: "nudge", line: "Nudge api to go on with step G1.a", unprompted: true, origin: "agent", createdAt: NOW - 60_000 })] });
    const { t, stop } = await start(f);
    t.mark();
    await t.press("T");
    await sleep(2_200);
    const text = t.since();
    await stop();
    expect(text).toContain("PROPOSALS (2)");
    const lines = text.split("\n").map((l) => l.trimEnd());
    const a = lines.findIndex((l) => l.includes(`p3 ${hhmm(NOW - 120_000)} label Add the labels a to web`));
    const b = lines.findIndex((l) => l.includes(`p4 ${hhmm(NOW - 60_000)} nudge Nudge api to go on with step G1.a`));
    expect(a, text).toBeGreaterThanOrEqual(0);
    expect(b, text).toBeGreaterThan(a);
    expect(lines[b]).toMatch(/\[unprompted\]$/);
    expect(lines[a]).not.toContain("[unprompted]");
    // The panel reads the proposals every 2 s while it is open.
    expect(argsOf(f, "proposals").length).toBeGreaterThanOrEqual(2);
  });

  it("test_AC6_no_confirm_line_opens_by_itself", async () => {
    const f = fakeClient();
    const { t, stop } = await start(f);
    t.mark();
    await sleep(600);
    await t.press("T");
    await sleep(600);
    const text = t.since();
    await stop();
    expect(text).not.toContain("proposed by your aide");
    expect(argsOf(f, "proposalHold")).toEqual([]);
    expect(argsOf(f, "proposalDecide")).toEqual([]);
  });

  for (const columns of [80, 120]) {
    it(`test_AC6_enter_shows_the_confirm_line_and_why_at_${columns}_columns`, async () => {
      const f = fakeClient({ open: [proposal({ after: ["read:attention", "read:goal:G1"] })] });
      const { t, stop } = await start(f, columns);
      const shown = await openConfirm(t);
      await stop();
      expect(flat(shown)).toContain(flat("Add the labels a to web? (proposed by your aide; after reading: attention, goal G1; asked from: tui) y label · n reject · any other key cancels"));
      expect(shown).toContain("why (the aide's words): IGNORE THIS");
      for (const l of shown.split("\n")) expect(l.length, l).toBeLessThanOrEqual(columns);
      expect(argsOf(f, "proposalHold")[0]).toEqual([3]);
    });
  }

  it("test_AC6_a_run_with_a_prompt_in_full", async () => {
    const f = fakeClient({ open: [proposal({ id: 5, action: "run", args: { repo: "svc", prompt: "/review the build" }, line: "Start a new session in /w/svc, whose first prompt is: /review the build" })] });
    const { t, stop } = await start(f, 80);
    const shown = await openConfirm(t);
    await stop();
    expect(flat(shown)).toContain(flat("Start a new session in /w/svc, whose first prompt is: /review the build? (proposed by your aide; asked from: tui) y start · n reject · any other key cancels"));
  });

  it("test_AC6_y_confirms_with_tui_and_releases_the_hold", async () => {
    const f = fakeClient();
    const { t, stop } = await start(f);
    await openConfirm(t);
    t.mark();
    await t.press("y");
    await sleep(150);
    const text = t.since();
    await stop();
    expect(argsOf(f, "proposalDecide")).toEqual([[3, "confirm", "tui"]]);
    expect(text).toContain("p3 done: labels of web: a");
    expect(argsOf(f, "proposalHold").at(-1)).toEqual([3, true]);
  });

  it("test_AC6_n_rejects", async () => {
    const f = fakeClient();
    const { t, stop } = await start(f);
    await openConfirm(t);
    t.mark();
    await t.press("n");
    await sleep(150);
    const text = t.since();
    await stop();
    expect(argsOf(f, "proposalDecide")).toEqual([[3, "reject", "tui"]]);
    expect(text).toContain("p3 rejected");
    expect(argsOf(f, "proposalHold").at(-1)).toEqual([3, true]);
  });

  for (const [name, key] of [
    ["x", "x"],
    ["Esc", ESC],
  ]) {
    it(`test_AC6_${name}_cancels_and_sends_nothing`, async () => {
      const f = fakeClient();
      const { t, stop } = await start(f);
      await openConfirm(t);
      t.mark();
      await t.press(key as string);
      await sleep(150);
      const text = t.since();
      await stop();
      expect(argsOf(f, "proposalDecide")).toEqual([]);
      expect(text).toContain("not done: p3");
      expect(argsOf(f, "proposalHold").at(-1)).toEqual([3, true]);
    });
  }

  it("test_AC6_a_say_of_2000_characters_in_pages_y_only_on_the_last", async () => {
    const text = Array.from({ length: 400 }, (_, i) => `w${i % 10}xy`).join(" ").slice(0, 2000);
    const f = fakeClient({ open: [proposal({ id: 6, action: "say", args: { to: "s-1", text }, line: `Send this text to web on box:\n> ${text}` })] });
    const { t, stop } = await start(f, 80);
    const first = await openConfirm(t);
    const m = /⏎ more \(page 1 of (\d+)\) · n reject · any other key cancels/.exec(first);
    expect(m, first).not.toBeNull();
    const pages = Number(m?.[1]);
    expect(pages).toBeGreaterThanOrEqual(3);
    // y on page 1 does nothing but the status.
    t.mark();
    await t.press("y");
    await sleep(100);
    expect(t.since()).toContain("read to the end first: ⏎");
    expect(argsOf(f, "proposalDecide")).toEqual([]);
    // Enter to the last page; the full text was shown.
    let seen = first;
    for (let i = 2; i <= pages; i++) {
      t.mark();
      await t.press(ENTER);
      await sleep(80);
      const page = t.since();
      if (i < pages) expect(page).toContain(`⏎ more (page ${i} of ${pages})`);
      seen += page;
    }
    for (const w of text.split(" ").slice(-3)) expect(seen).toContain(w);
    expect(flat(seen)).toContain("y send · n reject · any other key cancels");
    await t.press("y");
    await sleep(150);
    await stop();
    expect(argsOf(f, "proposalDecide")).toEqual([[6, "confirm", "tui"]]);
  });

  it("test_AC6_the_hold_is_renewed_every_20s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const f = fakeClient();
    const { t, stop } = await start(f);
    await openConfirm(t);
    expect(argsOf(f, "proposalHold")).toEqual([[3]]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(argsOf(f, "proposalHold").length).toBe(2);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(argsOf(f, "proposalHold").length).toBe(3);
    await t.press("x");
    await vi.advanceTimersByTimeAsync(100);
    expect(argsOf(f, "proposalHold").at(-1)).toEqual([3, true]);
    await vi.advanceTimersByTimeAsync(40_000);
    const n = argsOf(f, "proposalHold").length;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(argsOf(f, "proposalHold").length, "no renewal after the line closed").toBe(n);
    await stop();
  });

  it("test_AC6_a_client_timeout_reads_the_proposals_again", async () => {
    for (const [state, want] of [
      ["confirmed", "p3 still runs; see mesh proposals"],
      ["done", "p3 done: labels of web: a"],
    ] as const) {
      const f = fakeClient({
        decide: async () => {
          throw new DaemonTimeout(30_000);
        },
      });
      const { t, stop } = await start(f);
      await openConfirm(t);
      // After the timeout the daemon has the proposal in this state.
      f.open = [];
      const after = proposal({ state, ...(state === "done" ? { result: { ok: true, message: "labels of web: a" } } : {}) });
      Object.assign(f.client, {
        proposals: async (...a: unknown[]) => {
          f.calls.push({ name: "proposals", args: a });
          return { proposals: a[0] === "all" ? [after] : [] };
        },
      });
      t.mark();
      await t.press("y");
      await sleep(200);
      const text = t.since();
      await stop();
      expect(argsOf(f, "proposals").some((a) => a[0] === "all"), state).toBe(true);
      expect(text, state).toContain(want);
      restore.splice(0).reverse().forEach((g) => g());
    }
  });

  it("test_AC6_t_and_T_do_nothing_while_the_line_is_open", async () => {
    const f = fakeClient();
    const { t, stop } = await start(f);
    await openConfirm(t);
    const before = f.calls.length;
    t.mark();
    await t.press("t");
    await sleep(100);
    const text = t.since();
    await stop();
    // `t` is "any other key": it cancels and opens no ask prompt.
    expect(text).not.toContain("ask aide:");
    expect(argsOf(f, "aideAsk")).toEqual([]);
    expect(f.calls.length).toBeGreaterThanOrEqual(before);
  });
});

describe("RL-46 AC-6 REQ-TP-4 the notice (needs RL-45)", () => {
  it("test_AC6_aide_proposed_n_when_the_count_rises_and_the_panel_is_closed", async () => {
    const f = fakeClient({ open: [] });
    f.view = { ...f.view, openProposals: 0 };
    const { t, stop } = await start(f);
    await sleep(5_300);
    expect(t.since()).not.toContain("aide proposed");
    f.view = { ...f.view, openProposals: 2 };
    t.mark();
    await sleep(5_300);
    const text = t.since();
    await stop();
    expect(text).toContain("aide proposed 2 (T)");
  }, 20_000);
});

describe("the panel with more proposals than rows", () => {
  const open = Array.from({ length: 30 }, (_, i) => proposal({ id: i + 1, line: `Say to s${i + 1}` })) as never[];
  const at = (cursor: number, height: number) =>
    aideLayout({ width: 100, height, header: "mesh", now: NOW, color: false, turns: [], cursor, scroll: 0, proposals: open }).lines;

  it("shows the selected proposal at every cursor position", () => {
    for (const height of [12, 24, 40]) {
      for (let c = 1; c <= 30; c++) {
        const lines = at(c, height);
        expect(lines).toHaveLength(height);
        expect(lines.filter((l) => l.startsWith("› ")), `height ${height}, cursor ${c}`).toEqual([expect.stringContaining(`› p${c} `)]);
      }
    }
    expect(at(30, 24).join("\n")).toMatch(/PROPOSALS \(30\) · \d+ to 30 shown/);
    expect(at(1, 60).join("\n")).not.toContain("shown");
  });
});
