// RL-59 T3: FOR YOU rows and decisions (docs/analysis/2026-12-19-tui-redesign-v2.md M2-M4, M6, S10, S11),
// and the review-1 fixes in the TUI (M1 key queue, M2 safety poll, S1 terminal restore). The TUI runs on a fake
// terminal with a fake DaemonClient; nothing here talks to a daemon, a hub, tmux or claude.

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VtScreen } from "../../../test/helpers/vt-screen.ts";
import type { DaemonClient, EventsOptions } from "../client.ts";
import { attentionKey, type Attention, type Message, type OfferView, type Session } from "../../protocol/index.ts";
import type { LocalEvent } from "../../protocol/local-events.ts";
import { actOutcome, buildForYou, itemKeys, openLines, SNOOZE_FILE, type ForYouItem } from "./foryou.ts";
import { composeLayout } from "./layouts.ts";
import { listHints, READ_TO_THE_END } from "./render.ts";
import { keyLines } from "./overlays.ts";
import { runTui, type TuiOptions } from "./tui.ts";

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
const FAILED_MSG: Message = { id: 9, sid: "s002", text: "use the staging creds", state: "failed", createdAt: NOW - 600_000, error: "pane gone" } as Message;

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

// ---------------------------------------------------------------------------------------------

describe("RL-59 T3 FOR YOU rows", () => {
  it("test_RL59_T3_rows_from_each_source: attention (no sessions, no offers), offers, proposals, instructions, undelivered messages; stable keys", () => {
    const b = buildForYou({
      attention: [PLAN, GATE, QUESTION, FAILED, NEEDS, OFFER_ATT, { kind: "stalled", text: "x", sid: "s009", at: 1 }],
      offers: [OFFER],
      proposals: [proposal(3, 'say to ratelimit "rebase on main first"') as never],
      notes: { instructions: [INSTRUCTION as never], notes: [] },
      messages: [FAILED_MSG, { ...FAILED_MSG, id: 10, state: "pending" } as Message],
      sessions: [sess(2)],
      now: NOW,
    });
    const keys = b.rows.map((r) => r.key);
    expect(keys).toEqual([keyOf(PLAN), keyOf(GATE), keyOf(QUESTION), "offer:G15.ci", "proposal:3", "instruction:4", keyOf(FAILED), "message:9"]);
    expect(keys.some((k) => k.startsWith("needs_you") || k.startsWith("stalled") || k.startsWith("offer:G15:"))).toBe(false);
    const byKey = new Map(b.rows.map((r) => [r.key, r]));
    expect(byKey.get(keyOf(PLAN))?.name).toBe("G14");
    expect(byKey.get(keyOf(QUESTION))?.name).toBe("#7");
    expect(byKey.get("offer:G15.ci")?.text).toBe("offered by @alice: move CI jobs to new runners");
    expect(byKey.get("message:9")?.name).toBe("sess2");
    // Keys are stable across a rebuild with new objects.
    const again = buildForYou({ attention: [{ ...PLAN }], offers: [{ ...OFFER }], now: NOW + 5_000 });
    expect(again.rows.map((r) => r.key)).toEqual([keyOf(PLAN), "offer:G15.ci"]);
  });

  it("test_RL59_T3_counts_and_no_session_duplicates: the header counts each once; FOR YOU is the first group; no needs-you session in it", async () => {
    const f = fakeClient({ messages: [FAILED_MSG] });
    const s = await start(f);
    const screen = s.t.screen();
    await s.stop();
    // RL-62 REQ-62-8: offers are counted apart from the other FOR YOU rows.
    expect(screen).toContain("needs you (1) · decide (5) · offers (1)");
    expect(screen).toContain("NEEDS YOU · DECIDE (6)");
    expect(screen.indexOf("NEEDS YOU · DECIDE (6)")).toBeLessThan(screen.indexOf("NEEDS YOU · SESSIONS (1)"));
    expect(screen).not.toContain("auth-fix needs you");
    expect(screen).not.toContain("offered to you");
    // The undelivered message is a row, not the old footer line.
    expect(screen).toContain('not delivered: "use the staging creds"');
    expect(screen).not.toContain("could not be delivered");
  });

  it("test_RL59_T3_cursor_order: one cursor through FOR YOU and the sessions; the cursor starts on a session", async () => {
    const f = fakeClient();
    const s = await start(f);
    const first = s.lineOf("sess1");
    await s.t.press(UP);
    const onFailed = s.lineOf("3 tests failed");
    await s.t.press(UP, UP, UP, UP, UP);
    const top = s.lineOf("plan v2 waits");
    await s.t.press(UP);
    const stillTop = s.lineOf("plan v2 waits");
    await s.t.press(DOWN, DOWN, DOWN, DOWN, DOWN);
    const back = s.lineOf("sess1");
    await s.stop();
    expect(first).toContain("›");
    expect(onFailed).toContain("›");
    expect(top).toContain("›");
    expect(stillTop).toContain("›");
    expect(back).toContain("›");
  });

  it("test_RL59_T3_cursor_order_band: in Band, j / ↓ go from the band into the sessions (no Tab)", async () => {
    const f = fakeClient();
    const s = await start(f, { layout: "band" });
    await s.t.press(UP);
    const inBand = s.lineOf("3 tests failed");
    const pinned = s.t.screen().includes("NEEDS YOU · DECIDE 5 · 1 offer · pinned");
    await s.t.press("j");
    const inList = s.lineOf("sess1");
    await s.stop();
    expect(pinned).toBe(true);
    expect(inBand).toContain("›");
    expect(inList).toContain("›");
  });

  it("test_RL59_T3_open_close: ⏎ opens in place with only its keys in the hints; Esc closes; no decision on a closed row", async () => {
    const f = fakeClient();
    const s = await start(f);
    await cursorTo(s, "plan v2 waits");
    await s.t.press("y", "d");
    const closedCalls = f.count("act");
    await s.t.press(ENTER);
    const open = s.t.screen();
    await s.t.press(ESC);
    const closed = s.t.screen();
    await s.stop();
    expect(closedCalls).toBe(0);
    expect(open).toContain("y approves v2 (refused if a newer version came meanwhile)");
    expect(open).toContain('to ask for changes instead: mesh goal revise G14 "…"');
    expect(open).toContain("y approve v2 · v full text · Esc close · ? keys");
    expect(open).not.toContain("⏎ jump");
    expect(closed).not.toContain("y approves v2");
    expect(closed).toContain("⏎ open");
    expect(closed).toContain("z snooze 1h");
  });
});

describe("RL-59 T3 decisions", () => {
  it("test_RL59_T3_approve_with_version: y sends the plan version shown; the row leaves and the list is read again", async () => {
    const f = fakeClient();
    const s = await start(f);
    await cursorTo(s, "plan v2 waits");
    const reads = f.count("attention");
    await s.t.press(ENTER, "y");
    await sleep(100);
    const screen = s.t.screen();
    await s.stop();
    expect(f.args("act")).toEqual([[{ action: "approve-plan", key: keyOf(PLAN), planVersion: 2 }]]);
    expect(screen).toContain("approved plan v2 of G14");
    expect(screen).not.toContain("plan v2 waits");
    expect(screen).toContain("NEEDS YOU · DECIDE (4)");
    expect(f.count("attention")).toBeGreaterThan(reads);
  });

  it("test_RL59_T3_stale_refused_shows_fresh: act-stale shows the new version, still open, nothing committed", async () => {
    const fresh = { ...PLAN, planVersion: 3, text: "plan v3 waits for your approval · 6 steps" };
    const f = fakeClient({ act: () => ({ ok: false, status: 409, code: "act-stale", error: "the item changed", item: fresh }) });
    const s = await start(f);
    await cursorTo(s, "plan v2 waits");
    await s.t.press(ENTER, "y");
    await sleep(80);
    const screen = s.t.screen();
    await s.stop();
    expect(f.count("act")).toBe(1);
    expect(screen).toContain("G14 changed while you read it (now plan v3); nothing was done");
    expect(screen).toContain("y approves v3");
    expect(screen).toContain("y approve v3 · v full text");
  });

  it("test_RL59_T3_gone: act-gone removes the row with a short note", async () => {
    const f = fakeClient({ act: () => ({ ok: false, status: 409, code: "act-gone", error: "gone", item: null }) });
    f.st.attention = [GATE];
    const s = await start(f);
    await cursorTo(s, "gate R1");
    await s.t.press(ENTER, "y");
    await sleep(80);
    const screen = s.t.screen();
    await s.stop();
    expect(screen).toContain("G12.gate is gone (decided elsewhere?); nothing was done");
    expect(screen).not.toContain("gate R1 waits");
  });

  it("test_RL59_T3_hub_old: act-hub-old says the hub is too old and shows the CLI command", async () => {
    const f = fakeClient({ act: () => ({ ok: false, status: 409, code: "act-hub-old", error: "older hub", item: PLAN }) });
    const s = await start(f);
    await cursorTo(s, "plan v2 waits");
    await s.t.press(ENTER, "y");
    await sleep(80);
    const screen = s.t.screen();
    await s.stop();
    expect(screen).toContain("the hub is too old to approve a plan from here; run: mesh goal approve G14");
    expect(screen).toContain("plan v2 waits");
  });

  it("test_RL59_T3_gate_reject_shows_command: d on a gate shows the exact command and calls nothing", async () => {
    const f = fakeClient();
    const s = await start(f);
    await cursorTo(s, "gate R1");
    await s.t.press(ENTER, "d");
    const screen = s.t.screen();
    await s.t.press("y");
    await sleep(80);
    await s.stop();
    expect(screen).toContain('to reject G12.gate, run: mesh step reject G12.gate --reopen api,tests --comment "…"');
    expect(f.args("act")).toEqual([[{ action: "pass-gate", key: keyOf(GATE) }]]);
  });

  it("test_RL59_T3_answer: s on a question opens a prompt; ⏎ sends the answer through act", async () => {
    const f = fakeClient();
    const s = await start(f);
    await cursorTo(s, "which branch");
    await s.t.press(ENTER, "y");
    const ySays = s.t.screen();
    await s.t.press("s");
    const prompt = s.t.screen();
    await s.t.press("m", "a", "i", "n", ENTER);
    await sleep(80);
    const screen = s.t.screen();
    await s.stop();
    expect(ySays).toContain("y does nothing on #7; s answers");
    expect(prompt).toContain("answer #7: ");
    expect(f.args("act")).toEqual([[{ action: "answer-question", key: keyOf(QUESTION), text: "main" }]]);
    expect(screen).toContain("answered #7");
  });

  it("test_RL59_T3_offer_accept_decline: y accepts, d declines, through the offer routes", async () => {
    const f = fakeClient({ offers: [OFFER, { ...OFFER, step: "G15.docs", title: "docs" }] });
    const s = await start(f);
    await cursorTo(s, "move CI jobs");
    await s.t.press(ENTER, "y");
    await sleep(80);
    const after = s.t.screen();
    await cursorTo(s, "@alice: docs");
    await s.t.press(ENTER, "d");
    await sleep(80);
    await s.stop();
    expect(f.args("accept")).toEqual([["G15.ci"]]);
    expect(f.args("decline")).toEqual([["G15.docs"]]);
    expect(after).toContain("Accepted G15.ci.");
    expect(f.count("act")).toBe(0);
  });

  it("test_RL59_T3_proposal_confirm_after_last_page: y is refused until the last page; the hold is taken and released", async () => {
    const long = Array.from({ length: 40 }, (_, i) => "word" + i + " of a long message that needs several pages to read").join(" ");
    const f = fakeClient({ attention: [], offers: [], proposals: [proposal(3, 'say to ratelimit "' + long + '"')] });
    const s = await start(f);
    await cursorTo(s, "aide p3");
    await s.t.press(ENTER, "y");
    const refused = s.t.screen();
    const holds = f.count("proposalHold");
    for (let i = 0; i < 20 && s.t.screen().includes("⏎ more (page"); i++) await s.t.press(ENTER);
    await s.t.press("y");
    await sleep(100);
    await s.stop();
    expect(refused).toContain(READ_TO_THE_END);
    expect(refused).toContain("⏎ more (page 1 of");
    expect(holds).toBeGreaterThan(0);
    expect(f.args("proposalDecide")).toEqual([[3, "confirm", "tui"]]);
    // The release after the decision.
    expect(f.args("proposalHold").some((a) => a[1] === true)).toBe(true);
  });

  it("test_RL59_T3_instruction_keep_reject: y keeps a pending instruction", async () => {
    const f = fakeClient({ attention: [], offers: [], instructions: [INSTRUCTION] });
    const s = await start(f);
    await cursorTo(s, "keep standing instruction");
    await s.t.press(ENTER, "y");
    await sleep(80);
    const screen = s.t.screen();
    await s.stop();
    expect(f.args("instructionDecide")).toEqual([[4, "keep"]]);
    expect(screen).toContain("i4 kept");
  });

  it("test_RL59_T3_pager: v shows the plan's text from the goal read; Esc closes it", async () => {
    const f = fakeClient();
    const s = await start(f);
    await cursorTo(s, "plan v2 waits");
    await s.t.press(ENTER, "v");
    await sleep(60);
    const pager = s.t.screen();
    await s.t.press(ESC);
    const back = s.t.screen();
    await s.stop();
    expect(f.args("read")).toEqual([["goal", { id: "G14" }, "text"]]);
    expect(pager).toContain("PLAN v2");
    expect(pager).toContain("3. contrast");
    expect(back).toContain("y approves v2");
  });

  it("test_RL59_T3_act_outcome: every refusal reads as one status line", () => {
    const item = buildForYou({ attention: [PLAN], now: NOW }).rows[0] as ForYouItem;
    expect(actOutcome({ ok: false, status: 409, code: "act-mismatch", error: "the key is another item" }, item)).toEqual({ status: "the key is another item", drop: false });
    expect(actOutcome({ ok: false, status: 400, code: "act-cli-only", error: "x", command: "mesh goal revise G14" }, item).status).toBe("not from the TUI; run: mesh goal revise G14");
    expect(itemKeys(item).y).toBe("y approve v2");
    expect(openLines(item, 100).join("\n")).toContain("refused if a newer version came meanwhile");
  });
});

describe("RL-59 T3 snooze, o, i, bell", () => {
  it("test_RL59_T3_snooze: z hides a closed item for 1 h (in the TUI's state file) and counts it", async () => {
    const f = fakeClient();
    const dir = tempState();
    const s = await start(f, { stateDir: dir });
    await cursorTo(s, "3 tests failed");
    await s.t.press("z");
    const screen = s.t.screen();
    await s.stop();
    expect(screen).not.toContain("3 tests failed");
    expect(screen).toContain("NEEDS YOU · DECIDE (4) · 1 offer · 1 snoozed");
    expect(screen).toContain("snoozed G12.tests for 1 h (this TUI only)");
    const file = join(dir, SNOOZE_FILE);
    expect(existsSync(file)).toBe(true);
    const until = (JSON.parse(readFileSync(file, "utf8")) as Record<string, number>)[keyOf(FAILED)] ?? 0;
    expect(until - Date.now()).toBeGreaterThan(59 * 60_000);
    // A new TUI on the same state folder keeps it snoozed.
    const s2 = await start(fakeClient(), { stateDir: dir });
    const again = s2.t.screen();
    await s2.stop();
    expect(again).not.toContain("3 tests failed");
  });

  it("test_RL59_T3_o_alias: o moves the cursor to the first offer; with none it says so; O keeps the panel", async () => {
    const f = fakeClient();
    const s = await start(f);
    await s.t.press("o");
    const onOffer = s.lineOf("move CI jobs");
    await s.t.press("O");
    const panel = s.t.screen();
    await s.t.press("O");
    await s.stop();
    expect(onOffer).toContain("›");
    expect(panel).toContain("ASSIGNED TO YOU");
    const g = fakeClient({ offers: [] });
    const s2 = await start(g);
    await s2.t.press("o");
    const none = s2.t.screen();
    await s2.stop();
    expect(none).toContain("no offer waits on you · O opens the offers and debriefs panel");
  });

  it("test_RL59_T3_i_landing: i walks the needs-you sessions, then lands the cursor on each FOR YOU row", async () => {
    const f = fakeClient();
    const s = await start(f);
    // The cursor starts on sess1 (the only needs-you session): i goes on to FOR YOU, in its order.
    const one = s.lineOf("sess1");
    await s.t.press("i");
    const two = s.lineOf("plan v2 waits");
    await s.t.press("i");
    const three = s.lineOf("gate R1");
    await s.stop();
    expect(one).toContain("›");
    expect(two).toContain("›");
    expect(three).toContain("›");
  });

  it("test_RL59_T3_bell_baseline: what waits at start does not ring; a new item after an invalidation does", async () => {
    const f = fakeClient({ stream: true });
    const s = await start(f, { events: undefined, settings: { bell: "for-you" } });
    await sleep(100);
    const bells0 = s.t.frames.filter((x) => x === "\x07").length;
    f.st.attention = [...(f.st.attention ?? []), { kind: "failed", text: "lint failed", goal: "G20", step: "G20.lint", at: NOW }];
    f.emit({ type: "invalidate", rev: 5, what: ["attention"] } as LocalEvent);
    await sleep(100);
    const bells1 = s.t.frames.filter((x) => x === "\x07").length;
    const screen = s.t.screen();
    await s.stop();
    expect(bells0).toBe(0);
    expect(bells1).toBe(1);
    expect(screen).toContain("lint failed");
  });

  it("test_RL59_T3_hints_and_keys: the hints and the ? overlay name the FOR YOU keys", () => {
    const shown = keyLines(140).join("\n");
    for (const k of ["NEEDS YOU", "NEEDS YOU · DECIDE", "y does what it says", "d declines or rejects", "s answers", "v the full text", "z snoozes", "o the first offer", "O offers and debriefs"]) expect(shown).toContain(k);
    const h = listHints({ onItem: true }).map((x) => x.t);
    expect(h).toContain("⏎ open");
    expect(h).toContain("z snooze 1h");
    // RL-62 REQ-62-9: `o` is only in `?`.
    expect(listHints({}).map((x) => x.t)).not.toContain("o offer");
  });

  it("test_RL59_T3_detail_marks_open: in Detail the panel shows the opened item with its keys; the row does not expand", () => {
    const rows = buildForYou({ attention: [PLAN], now: NOW }).rows;
    const lines = openLines(rows[0] as ForYouItem, 100);
    const v = { sessions: [sess(1)], messages: [], now: NOW, width: 100, height: 30, header: "mesh", color: false, selected: rows[0]?.key, forYou: rows, openKey: rows[0]?.key, openLines: lines };
    const fr = composeLayout({ view: v, layout: "detail", forYou: rows });
    const text = fr.regions.flatMap((r) => r.lines).join("\n");
    expect(text).toContain("open");
    expect(text.split("y approves v2").length - 1).toBe(1);
  });
});

describe("RL-59 T3 aide line and review-1 fixes", () => {
  it("test_RL59_T3_aide_line_follows_aide_session_events: a session event of the aide reads the aide again (no 5 s poll)", async () => {
    const aideS = sess(5, { role: "aide", state: "working" } as Partial<Session>);
    const f = fakeClient({ stream: true, sessions: [aideS, sess(2)] });
    const s = await start(f, { events: undefined });
    await sleep(100);
    const before = f.count("aide");
    f.emit({ type: "session", rev: 3, session: { ...aideS, state: "idle" } } as LocalEvent);
    await sleep(400);
    const after = f.count("aide");
    await s.stop();
    expect(after).toBeGreaterThan(before);
  });

  it("test_RL59_T3_fix_M1_restart_does_not_block_keys: with a restart that never resolves, ↓ moves and Ctrl+C quits", async () => {
    const outdated = sess(1, { claudeVersion: "2.1.340", claudeOutdated: true, pane: "%7", pid: 4242 });
    const f = fakeClient({ attention: [], offers: [], sessions: [outdated, sess(2)] });
    (f.client as unknown as Record<string, unknown>).status = async () => ({ hub: "ok", mode: "team", version: "test", claude: { version: "2.1.352", remoteControl: true } });
    const never = vi.fn(() => new Promise<never>(() => undefined));
    const s = await start(f, { restart: never as unknown as TuiOptions["restart"], remoteControl: true });
    await s.t.press("U");
    await s.t.press("y");
    await sleep(50);
    const restarting = s.t.screen();
    await s.t.press(DOWN);
    const moved = s.lineOf("sess2");
    s.t.input.write("\x03");
    const quit = await Promise.race([s.done.then(() => "quit"), sleep(500).then(() => "blocked")]);
    expect(never).toHaveBeenCalledTimes(1);
    expect(restarting).toContain("restarting");
    expect(moved).toContain("›");
    expect(quit).toBe("quit");
  });

  it("test_RL59_T3_fix_M2_safety_poll_reads_offers_and_aide: with the stream open, the 30 s safety timer reads offers and the aide", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setInterval", "clearInterval", "Date"] });
    const f = fakeClient({ stream: true });
    const s = await start(f, { events: undefined });
    await sleep(100);
    const offers0 = f.count("offers");
    const aide0 = f.count("aide");
    await vi.advanceTimersByTimeAsync(31_000);
    await sleep(50);
    const offers1 = f.count("offers");
    const aide1 = f.count("aide");
    await s.stop();
    expect(offers1).toBeGreaterThan(offers0);
    expect(aide1).toBeGreaterThan(aide0);
  });

  it("test_RL59_T3_fix_S1_terminal_restored_on_exit: an exit handler leaves the alternate screen; quit removes it", async () => {
    const before = process.listeners("exit").length;
    const f = fakeClient({ attention: [], offers: [] });
    const s = await start(f);
    const added = process.listeners("exit").slice(before);
    expect(added.length).toBe(1);
    s.t.frames.length = 0;
    (added[0] as () => void)();
    const written = s.t.frames.join("");
    await s.stop();
    expect(written).toContain("\x1b[?1049l");
    expect(written).toContain("\x1b[?2004l");
    expect(written).toContain("\x1b[?25h");
    expect(process.listeners("exit").length).toBe(before);
  });
});
