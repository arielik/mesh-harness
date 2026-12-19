// RL-59 T2: the seen file and the unread rule (core/seen.ts).
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Session } from "../protocol/index.ts";
import { markSeenFile, mergeSeen, promptedSince, pruneSeen, readSeen, readSeenFile, SeenStore, unreadSids, writeSeen } from "./seen.ts";
import { isUnread, waitingOrder } from "./waiting.ts";

function s(sid: string, o: Partial<Session> = {}): Session {
  return { sid, claudeSessionIds: [], cwd: "/w", kind: "interactive", state: "idle", quiet: false, startedAt: 0, lastEventAt: 0, turns: 1, humanPrompts: 1, seenByReconciler: true, ...o };
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), "mesh-seen-"));
  dirs.push(d);
  return d;
}

/** Timers the test fires by hand. */
function manualTimers() {
  const pending: { fn: () => void; ms: number }[] = [];
  return {
    pending,
    setTimer: (fn: () => void, ms: number) => {
      const t = { fn, ms };
      pending.push(t);
      return t;
    },
    clearTimer: (t: unknown) => {
      const i = pending.indexOf(t as never);
      if (i >= 0) pending.splice(i, 1);
    },
    fire: () => {
      for (const t of pending.splice(0)) t.fn();
    },
  };
}

describe("RL-59 T2 seen file", () => {
  it("test_RL59_T2_seen_write_read: atomic write (no temp file left), read back; a bad file reads as empty; no file is undefined", () => {
    const d = temp();
    expect(readSeen(d)).toBeUndefined();
    writeSeen(d, { a: 1, b: 2 }, 42);
    expect(readSeen(d)).toEqual({ a: 1, b: 2 });
    expect(existsSync(join(d, "tui-seen.json.42.tmp"))).toBe(false);
    writeFileSync(join(d, "tui-seen.json"), "not json");
    expect(readSeen(d)).toEqual({});
    writeFileSync(join(d, "tui-seen.json"), JSON.stringify({ a: 5, b: "x", c: null }));
    expect(readSeen(d)).toEqual({ a: 5 });
  });

  it("test_RL59_T2_seen_prune: ended and gone sessions leave the map, also from the file at the next write", () => {
    expect(pruneSeen({ a: 1, b: 2, c: 3 }, [s("a"), s("b", { state: "ended" })])).toEqual({ a: 1 });
    const d = temp();
    writeSeen(d, { a: 1, gone: 2 });
    const t = manualTimers();
    const store = new SeenStore({ stateDir: d, ...t });
    store.update([s("a")], 10);
    store.prune([s("a")]);
    t.fire();
    expect(JSON.parse(readFileSync(join(d, "tui-seen.json"), "utf8"))).toEqual({ a: 1 });
  });

  it("test_RL59_T2_seen_debounce: a burst of marks is one write, after the debounce; flush writes at once", () => {
    const d = temp();
    writeSeen(d, {});
    const t = manualTimers();
    const store = new SeenStore({ stateDir: d, writeMs: 2_000, ...t });
    store.update([s("a"), s("b")], 1);
    store.mark(["a"], 100);
    store.mark(["b"], 101);
    store.mark(["a"], 50); // older: no change
    expect(t.pending).toHaveLength(1);
    expect(t.pending[0]?.ms).toBe(2_000);
    expect(store.writes).toBe(0);
    t.fire();
    expect(store.writes).toBe(1);
    expect(readSeen(d)).toEqual({ a: 100, b: 101 });
    store.mark(["a"], 200);
    store.flush();
    expect(store.writes).toBe(2);
    expect(t.pending).toHaveLength(0);
    expect(readSeen(d)).toEqual({ a: 200, b: 101 });
    // Nothing changed: no write.
    store.flush();
    expect(store.writes).toBe(2);
  });

  it("test_RL59_T2_seen_merge_other_process: a write keeps a mark mesh jump --next made; sync picks it up", () => {
    const d = temp();
    writeSeen(d, { a: 1 });
    const t = manualTimers();
    const store = new SeenStore({ stateDir: d, ...t });
    store.update([s("a"), s("b")], 1);
    markSeenFile(d, ["b"], 500);
    store.mark(["a"], 300);
    t.fire();
    expect(readSeen(d)).toEqual({ a: 300, b: 500 });
    markSeenFile(d, ["a"], 900);
    expect(store.sync()).toBe(true);
    expect(store.map.a).toBe(900);
    expect(mergeSeen({ a: 1, b: 9 }, { a: 3, c: 1 })).toEqual({ a: 3, b: 9, c: 1 });
  });

  it("test_RL59_T2_seen_baseline: the first data with no file marks every current stop seen; with a based file it does not", () => {
    const store = new SeenStore({});
    store.update([s("a", { lastStopAt: 10 }), s("b")], 100);
    expect(unreadSids([s("a", { lastStopAt: 10 })], store.map).size).toBe(0);
    const d = temp();
    writeSeen(d, {});
    const t = manualTimers();
    const withFile = new SeenStore({ stateDir: d, ...t });
    withFile.update([s("a", { lastStopAt: 10 })], 100);
    expect([...unreadSids([s("a", { lastStopAt: 10 })], withFile.map)]).toEqual(["a"]);
  });

  it("test_RL59_T2_unread_rule: idle with lastStopAt after the seen time; working, suspended, no stop are not", () => {
    const seen = { a: 10, b: 30 };
    const list = [s("a", { lastStopAt: 20 }), s("b", { lastStopAt: 20 }), s("c", { lastStopAt: 5 }), s("d", { state: "working", lastStopAt: 50 }), s("e", { lastStopAt: 50, suspended: true }), s("f")];
    expect([...unreadSids(list, seen)]).toEqual(["a", "c"]);
    expect(list.filter((x) => isUnread(x, seen)).map((x) => x.sid)).toEqual(["a", "c"]);
  });

  it("test_RL59_T2_prompt_rule: humanPrompts that grew after the stop mark it seen at the turn's start; a mesh-started turn does not", () => {
    const prompts = new Map<string, number>();
    const seen = { a: 1, b: 1 };
    // First look: the counts are the base.
    expect(promptedSince([s("a", { lastStopAt: 10, humanPrompts: 1 }), s("b", { lastStopAt: 10, humanPrompts: 1 })], seen, prompts, 100)).toEqual({});
    const later = [s("a", { state: "working", lastStopAt: 10, lastTurnStartAt: 40, humanPrompts: 2 }), s("b", { state: "working", lastStopAt: 10, lastTurnStartAt: 40, humanPrompts: 1 })];
    expect(promptedSince(later, seen, prompts, 100)).toEqual({ a: 40 });
  });

  it("test_RL59_T2_waiting_with_seen: the unread tier is in the order only with a seen map", () => {
    const list = [s("n", { state: "needs_you", stateSince: 5 }), s("u", { lastStopAt: 20 })];
    expect(waitingOrder({ sessions: list }).map((e) => e.key)).toEqual(["n"]);
    expect(waitingOrder({ sessions: list, seen: { u: 10 } }).map((e) => `${e.tier}:${e.key}`)).toEqual(["needs:n", "unread:u"]);
  });
});

describe("RL-59 F1 N6 the baseline flag", () => {
  it("test_RL59_F1_N6_jump_wrote_the_file_first: the TUI still sets its baseline once and records it", () => {
    const d = temp();
    // `mesh jump` ran before any TUI: the file exists, with no baseline.
    markSeenFile(d, ["a"], 10);
    expect(readSeenFile(d)).toEqual({ map: { a: 10 }, based: false });
    expect(JSON.parse(readFileSync(join(d, "tui-seen.json"), "utf8"))).toEqual({ $based: 0, a: 10 });
    const t = manualTimers();
    const st = new SeenStore({ stateDir: d, setTimer: t.setTimer, clearTimer: t.clearTimer });
    const list = [s("a", { lastStopAt: 50 }), s("b", { lastStopAt: 60 })];
    st.update(list, 100);
    expect(unreadSids(list, st.map).size).toBe(0);
    st.flush();
    expect(readSeenFile(d)?.based).toBe(true);
    expect(JSON.parse(readFileSync(join(d, "tui-seen.json"), "utf8"))).toEqual({ a: 50, b: 60 });
    // A later start: no second baseline, a new stop is unread.
    const st2 = new SeenStore({ stateDir: d, setTimer: t.setTimer, clearTimer: t.clearTimer });
    const later = [s("a", { lastStopAt: 500 })];
    st2.update(later, 600);
    expect([...unreadSids(later, st2.map)]).toEqual(["a"]);
    // A jump keeps the flag; readSeen leaves it out of the map.
    markSeenFile(d, ["c"], 700);
    expect(readSeenFile(d)?.based).toBe(true);
    expect(readSeen(d)).toEqual({ a: 50, b: 60, c: 700 });
  });
});
