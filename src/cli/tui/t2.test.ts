// RL-59 T2: the event stream in the TUI (polls give way, fallback, invalidations, one paint per burst),
// seen / unread (✓, z, Z, the seen file), `i`, the bell. Driven through `runTui` with a fake terminal and a
// fake DaemonClient; the 404 / 429 fallbacks go through the real stream client with a fake fetch.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VtScreen } from "../../../test/helpers/vt-screen.ts";
import { DaemonClient, type EventsOptions } from "../client.ts";
import type { Session } from "../../protocol/index.ts";
import type { LocalEvent } from "../../protocol/local-events.ts";
import type { ForYouInput } from "../../core/waiting.ts";
import { keyLines } from "./overlays.ts";
import { listHints } from "./render.ts";
import { runTui, type TuiOptions } from "./tui.ts";

const NOW = Date.now();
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


interface FakeStream {
  emit(e: LocalEvent): void;
  hello(sessions: Session[]): void;
  rev: number;
  closed: boolean;
}

function fakeClient(sessions: Session[], o: { stream?: "fake" | ((on: (e: LocalEvent) => void, opts: EventsOptions) => unknown) } = {}) {
  const calls: string[] = [];
  let list = sessions;
  const rec =
    <T,>(name: string, f: () => T) =>
    async () => {
      calls.push(name);
      return f();
    };
  const stream: FakeStream = {
    rev: 0,
    closed: false,
    emit: () => undefined,
    hello: () => undefined,
  };
  const client = {
    sessions: rec("sessions", () => ({ sessions: list, messages: [] })),
    reconcile: rec("reconcile", () => ({ sessions: list, messages: [] })),
    status: rec("status", () => ({ hub: "ok", mode: "team", version: "test" })),
    offers: rec("offers", () => []),
    debriefs: rec("debriefs", () => ({ debriefs: [], decided: [] })),
    runs: rec("runs", () => []),
    aide: rec("aide", () => Promise.reject(new Error("no aide"))),
    fleet: rec("fleet", () => ({ machines: [] })),
    pulses: rec("pulses", () => ({ pulses: [], goals: [] })),
    goals: rec("goals", () => []),
  } as unknown as DaemonClient & { events?: unknown };
  if (o.stream === "fake") {
    (client as { events?: unknown }).events = (on: (e: LocalEvent) => void, opts: EventsOptions) => {
      calls.push("events");
      stream.emit = (e) => {
        stream.rev = e.rev;
        on(e);
      };
      stream.hello = (l) => {
        list = l;
        opts.onState?.("open");
        stream.emit({ type: "hello", rev: 1, schema: 1, bootId: "b1", snapshot: { sessions: l, messages: [] }, status: { hub: "ok", mode: "team", version: "test" } } as LocalEvent);
      };
      opts.onState?.("connecting");
      setTimeout(() => stream.hello(list), 5);
      return {
        close: () => {
          stream.closed = true;
        },
        state: "open",
      };
    };
  } else if (o.stream) {
    const f = o.stream;
    (client as { events?: unknown }).events = (on: (e: LocalEvent) => void, opts: EventsOptions) => {
      calls.push("events");
      return f(on, opts);
    };
  }
  return { client: client as DaemonClient, calls, stream, setList: (l: Session[]) => (list = l) };
}

async function start(sessions: Session[], o: Partial<TuiOptions> = {}, c: ReturnType<typeof fakeClient> = fakeClient(sessions), size: [number, number] = [120, 30]) {
  const t = fakeTerminal(...size);
  const done = runTui(c.client, { header: "mesh test", env: {}, ...o });
  done.catch(() => undefined);
  await sleep(150);
  return {
    t,
    f: c,
    done,
    count: (name: string) => c.calls.filter((x) => x === name).length,
    bells: () => t.frames.filter((x) => x === "\x07").length,
    stop: async () => {
      t.input.write("\x03");
      await Promise.race([done.catch(() => 0), sleep(500)]);
    },
  };
}

function tempState(seen?: Record<string, number>): string {
  const dir = mkdtempSync(join(tmpdir(), "mesh-t2-"));
  restore.push(() => rmSync(dir, { recursive: true, force: true }));
  if (seen) writeFileSync(join(dir, "tui-seen.json"), JSON.stringify(seen));
  return dir;
}

/** The real stream client (core of DaemonClient.events) on a fake fetch. */
function realStream(fetchFn: typeof fetch, busyRetryMs = 300) {
  return (on: (e: LocalEvent) => void, opts: EventsOptions) => DaemonClient.prototype.events.call({ base: "http://127.0.0.1:9", key: "k" } as unknown as DaemonClient, on, { ...opts, fetch: fetchFn, minBackoffMs: 50, busyRetryMs });
}

const helloFrame = (sessions: Session[]) => `event: hello\ndata: ${JSON.stringify({ rev: 1, schema: 1, bootId: "b", snapshot: { sessions, messages: [] }, status: { hub: "ok", mode: "team", version: "test" } })}\n\n`;

describe("RL-59 T2 events in the TUI", () => {
  it("test_RL59_T2_events_replace_polling: with the stream open there is no /local/sessions call every second", async () => {
    const f = fakeClient([sess(1), sess(2)], { stream: "fake" });
    const s = await start([sess(1), sess(2)], {}, f);
    const offersAtOpen = s.count("offers");
    await sleep(3_200);
    const sessionsCalls = s.count("sessions");
    // A session event shows without a poll.
    s.f.stream.emit({ type: "session", rev: 2, session: sess(2, { state: "needs_you", needs: "permission", stateSince: NOW }) } as LocalEvent);
    await sleep(50);
    const screen = s.t.screen();
    await s.stop();
    expect(s.count("events")).toBe(1);
    expect(sessionsCalls).toBe(0);
    // No 5 s offers poll either (the start read and the hello re-read only).
    expect(s.count("offers")).toBe(offersAtOpen);
    expect(screen).toContain("NEEDS YOU · SESSIONS (1)");
    expect(s.f.stream.closed).toBe(true);
  }, 10_000);

  it("test_RL59_T2_fallback_404: an older daemon (404) keeps the 1 s poll", async () => {
    const fetchFn = (async () => new Response("{}", { status: 404 })) as unknown as typeof fetch;
    const f = fakeClient([sess(1)], { stream: realStream(fetchFn) });
    const s = await start([sess(1)], {}, f);
    const before = s.count("sessions");
    await sleep(2_200);
    const after = s.count("sessions");
    await s.stop();
    expect(after - before).toBeGreaterThanOrEqual(2);
  }, 10_000);

  it("test_RL59_T2_fallback_429: a busy daemon (429) is polled until a retry gets in, then the stream takes over", async () => {
    let n = 0;
    // The first try is refused (429); the retry gets a stream that stays open after its hello.
    const fetchFn = (async (_u: unknown, init?: RequestInit) => {
      n++;
      if (n === 1) return new Response("{}", { status: 429 });
      const enc = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(ctrl) {
          ctrl.enqueue(enc.encode(helloFrame([sess(1)])));
          init?.signal?.addEventListener("abort", () => {
            try {
              ctrl.error(new Error("aborted"));
            } catch {
              // closed
            }
          });
        },
      });
      return new Response(body, { status: 200 });
    }) as unknown as typeof fetch;
    const f = fakeClient([sess(1)], { stream: realStream(fetchFn, 1_500) });
    const s = await start([sess(1)], {}, f);
    // Busy: polled every second.
    const busyPolls = s.count("sessions");
    await sleep(1_100);
    const busyAfter = s.count("sessions");
    // The retry (1.5 s) got in: open, no more polls.
    await sleep(800);
    const openAt = s.count("sessions");
    await sleep(2_100);
    const openAfter = s.count("sessions");
    await s.stop();
    expect(n).toBeGreaterThanOrEqual(2);
    expect(busyAfter).toBeGreaterThan(busyPolls);
    expect(openAfter).toBe(openAt);
  }, 10_000);

  it("test_RL59_T2_invalidate_rereads_only_named: offers re-reads offers; fleet, pulses and goals only while open", async () => {
    const f = fakeClient([sess(1)], { stream: "fake" });
    const s = await start([sess(1)], {}, f);
    const base = { offers: s.count("offers"), aide: s.count("aide"), fleet: s.count("fleet"), pulses: s.count("pulses"), goals: s.count("goals"), sessions: s.count("sessions") };
    s.f.stream.emit({ type: "invalidate", rev: 2, what: ["offers"] } as LocalEvent);
    await sleep(50);
    const afterOffers = { offers: s.count("offers"), aide: s.count("aide") };
    s.f.stream.emit({ type: "invalidate", rev: 3, what: ["fleet", "pulses", "goals"] } as LocalEvent);
    await sleep(50);
    const closedPanels = { fleet: s.count("fleet"), pulses: s.count("pulses"), goals: s.count("goals") };
    s.f.stream.emit({ type: "invalidate", rev: 4, what: ["aide"] } as LocalEvent);
    await sleep(50);
    const afterAide = { offers: s.count("offers"), aide: s.count("aide"), sessions: s.count("sessions") };
    // With the machines panel open, a fleet invalidation re-reads it.
    await s.t.press("m");
    const fleetOpen = s.count("fleet");
    s.f.stream.emit({ type: "invalidate", rev: 5, what: ["fleet"] } as LocalEvent);
    await sleep(50);
    const fleetAfter = s.count("fleet");
    await s.stop();
    expect(afterOffers).toEqual({ offers: base.offers + 1, aide: base.aide });
    expect(closedPanels).toEqual({ fleet: base.fleet, pulses: base.pulses, goals: base.goals });
    expect(afterAide).toEqual({ offers: base.offers + 1, aide: base.aide + 1, sessions: base.sessions });
    expect(fleetAfter).toBe(fleetOpen + 1);
  }, 10_000);

  it("test_RL59_T2_burst_paints_once: 30 session events in one tick are one frame", async () => {
    const list = [sess(1), sess(2), sess(3)];
    const f = fakeClient(list, { stream: "fake" });
    const s = await start(list, {}, f);
    await sleep(100);
    const before = s.t.frames.length;
    for (let i = 0; i < 30; i++) {
      s.f.stream.emit({ type: "session", rev: 2 + i, session: sess(1 + (i % 3), { state: i % 2 ? "working" : "needs_you", stateSince: NOW, lastEventAt: NOW - i }) } as LocalEvent);
    }
    await sleep(60);
    const after = s.t.frames.length;
    await s.stop();
    expect(after - before).toBe(1);
  }, 10_000);
});

describe("RL-59 T2 seen / unread in the TUI", () => {
  const idle = (i: number, stop: number) => sess(i, { lastStopAt: stop });

  it("test_RL59_T2_unread_marks: ✓ for a stop after the seen time, ○ otherwise, a count on the IDLE head", async () => {
    const dir = tempState({ s001: NOW - 10_000, s002: NOW - 10_000 });
    const s = await start([idle(1, NOW - 5_000), idle(2, NOW - 20_000)], { stateDir: dir, events: false });
    const screen = s.t.screen();
    await s.stop();
    expect(screen).toContain("IDLE (2) · 1 unread");
    expect(screen).toContain("✓ sess1");
    expect(screen).toContain("○ sess2");
  }, 10_000);

  it("test_RL59_T2_first_start_baseline: with no seen file, old stops are not unread and the file is written", async () => {
    const dir = tempState();
    const s = await start([idle(1, NOW - 5_000)], { stateDir: dir, events: false });
    const screen = s.t.screen();
    await s.stop();
    expect(screen).not.toContain("unread");
    expect(screen).toContain("› ○ sess1");
    expect(JSON.parse(readFileSync(join(dir, "tui-seen.json"), "utf8"))).toEqual({ s001: NOW - 5_000 });
  }, 10_000);

  it("test_RL59_T2_z_marks_row_read and Z marks all; the file has them after quit", async () => {
    const dir = tempState({ s001: 1, s002: 1, s003: 1 });
    const list = [idle(1, NOW - 5_000), idle(2, NOW - 6_000), idle(3, NOW - 7_000)];
    const s = await start(list, { stateDir: dir, events: false });
    const first = s.t.screen();
    await s.t.press("z");
    const afterZ = s.t.screen();
    await s.t.press("Z");
    const afterAll = s.t.screen();
    await s.stop();
    expect(first).toContain("IDLE (3) · 3 unread");
    expect(afterZ).toContain("IDLE (3) · 2 unread");
    expect(afterZ).toContain("marked read: sess1");
    expect(afterAll).not.toContain("unread");
    expect(afterAll).toContain("marked 2 read");
    const file = JSON.parse(readFileSync(join(dir, "tui-seen.json"), "utf8")) as Record<string, number>;
    for (const sid of ["s001", "s002", "s003"]) expect(file[sid]).toBeGreaterThanOrEqual(NOW - 5_000);
  }, 10_000);

  it("test_RL59_T2_prompt_marks_seen: a prompt typed after the stop (humanPrompts grew) clears the ✓", async () => {
    const dir = tempState({ s001: 1 });
    const f = fakeClient([idle(1, NOW - 5_000)], { stream: "fake" });
    const s = await start([idle(1, NOW - 5_000)], { stateDir: dir }, f);
    const before = s.t.screen();
    s.f.stream.emit({ type: "session", rev: 2, session: sess(1, { state: "working", lastStopAt: NOW - 5_000, lastTurnStartAt: NOW - 1_000, humanPrompts: 2 }) } as LocalEvent);
    s.f.stream.emit({ type: "session", rev: 3, session: sess(1, { state: "idle", lastStopAt: NOW - 5_000, lastTurnStartAt: NOW - 1_000, humanPrompts: 2 }) } as LocalEvent);
    await sleep(50);
    const after = s.t.screen();
    await s.stop();
    expect(before).toContain("✓ sess1");
    expect(after).toContain("○ sess1");
  }, 10_000);

  it("test_RL59_T2_jump_next_mark_picked_up: a mark another process writes (mesh jump --next) clears the ✓ on the next data", async () => {
    const dir = tempState({ s001: 1 });
    const f = fakeClient([idle(1, NOW - 5_000)], { stream: "fake" });
    const s = await start([idle(1, NOW - 5_000)], { stateDir: dir }, f);
    const before = s.t.screen();
    await sleep(20);
    writeFileSync(join(dir, "tui-seen.json"), JSON.stringify({ s001: NOW }));
    s.f.stream.emit({ type: "session", rev: 2, session: idle(1, NOW - 5_000) } as LocalEvent);
    await sleep(50);
    const after = s.t.screen();
    await s.stop();
    expect(before).toContain("✓ sess1");
    expect(after).toContain("○ sess1");
  }, 10_000);
});

describe("RL-59 T2 i: the next thing that waits on you", () => {
  it("test_RL59_T2_i_order_and_cycling: needs-you oldest first, then unread, then around again", async () => {
    const dir = tempState({ s003: 1, s004: NOW });
    const list = [
      sess(1, { state: "needs_you", needs: "permission", stateSince: NOW - 1_000 }),
      sess(2, { state: "needs_you", needs: "question", stateSince: NOW - 9_000 }),
      sess(3, { lastStopAt: NOW - 3_000 }),
      sess(4, { lastStopAt: NOW - 4_000 }),
      sess(5, { state: "working" }),
    ];
    const s = await start(list, { stateDir: dir, events: false });
    const sel = () => s.t.screen().split("\n").find((l) => l.includes("›"))?.trim() ?? "";
    const name = () => /sess\d/.exec(sel())?.[0] ?? "";
    const first = name();
    const seq: string[] = [];
    for (let i = 0; i < 4; i++) {
      await s.t.press("i");
      seq.push(name());
    }
    const unreadRow = s.t.screen().includes("✓ sess3") && !s.t.screen().includes("✓ sess4");
    await s.stop();
    // The cycle: sess2 (waited longest), sess1, then the unread sess3 (sess4 was seen); the cursor starts on a row of it.
    const cycle = ["sess2", "sess1", "sess3"];
    const at = cycle.indexOf(first);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(seq).toEqual([1, 2, 3, 4].map((k) => cycle[(at + k) % 3]));
    expect(unreadRow).toBe(true);
  }, 10_000);

  it("test_RL59_T2_i_nothing_waits: a short status line; FOR YOU items (T3 hook) come after needs-you", async () => {
    const s = await start([sess(1, { state: "working" })], { events: false });
    await s.t.press("i");
    const nothing = s.t.screen();
    await s.stop();
    expect(nothing).toContain("nothing waits on you");

    let set: ((items: ForYouInput[]) => void) | undefined;
    const s2 = await start([sess(1, { state: "needs_you", stateSince: NOW })], { events: false, forYou: (f) => (set = f) });
    set?.([{ key: "fy:1", label: "plan G7 waits for your approval" }]);
    await s2.t.press("i", "i");
    const forYou = s2.t.screen();
    await s2.stop();
    expect(forYou).toContain("plan G7 waits for your approval");
  }, 10_000);

  it("test_RL59_T2_keys_listed: ? and the hint line name i, z and Z", () => {
    const text = keyLines(120).join("\n");
    expect(text).toMatch(/i next thing that waits on you/);
    expect(text).toMatch(/z mark this row read · Z mark every row read/);
    // RL-62 REQ-62-5: `i next` on the hint line; `z` on a session only in `?`.
    const hints = listHints({}).map((h) => h.t);
    expect(hints).toContain("i next");
    expect(hints).not.toContain("z read");
  });
});

describe("RL-59 T2 bell", () => {
  it("test_RL59_T2_bell_needs_you: once when a session newly needs you, never on the first load", async () => {
    const f = fakeClient([sess(1, { state: "needs_you", stateSince: NOW }), sess(2)], { stream: "fake" });
    const s = await start([sess(1, { state: "needs_you", stateSince: NOW }), sess(2)], { settings: { bell: "needs-you" } }, f);
    const firstLoad = s.bells();
    s.f.stream.emit({ type: "session", rev: 2, session: sess(2, { state: "needs_you", stateSince: NOW }) } as LocalEvent);
    await sleep(30);
    s.f.stream.emit({ type: "session", rev: 3, session: sess(2, { state: "needs_you", stateSince: NOW, lastEventAt: NOW }) } as LocalEvent);
    await sleep(30);
    const after = s.bells();
    await s.stop();
    expect(firstLoad).toBe(0);
    expect(after).toBe(1);
  }, 10_000);

  it("test_RL59_T2_bell_off_and_for_you: off never rings; for-you rings for a new FOR YOU key, needs-you does not", async () => {
    const f = fakeClient([sess(1)], { stream: "fake" });
    const s = await start([sess(1)], {}, f);
    s.f.stream.emit({ type: "session", rev: 2, session: sess(1, { state: "needs_you", stateSince: NOW }) } as LocalEvent);
    await sleep(30);
    const off = s.bells();
    await s.stop();
    expect(off).toBe(0);

    for (const [bell, want] of [["for-you", 1], ["needs-you", 0]] as const) {
      let set: ((items: ForYouInput[]) => void) | undefined;
      const s2 = await start([sess(1)], { events: false, settings: { bell }, forYou: (x) => (set = x) });
      set?.([{ key: "a" }]);
      set?.([{ key: "a" }]);
      set?.([{ key: "a" }, { key: "b" }]);
      await sleep(20);
      const n = s2.bells();
      await s2.stop();
      expect(n, bell).toBe(want);
    }
  }, 10_000);
});
