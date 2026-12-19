// RL-58 WP5: the order of what waits on you, and cycling through it.
import { describe, expect, it } from "vitest";
import type { Session } from "../protocol/index.ts";
import { isUnread, needsYou, nextWaiting, waiting, waitingOrder } from "./waiting.ts";

function s(sid: string, o: Partial<Session> = {}): Session {
  return { sid, claudeSessionIds: [], cwd: "/w", kind: "interactive", state: "idle", quiet: false, startedAt: 0, lastEventAt: 0, turns: 0, humanPrompts: 0, seenByReconciler: true, ...o };
}

const keys = (l: { key: string }[]) => l.map((e) => e.key);

describe("waitingOrder (RL-58 WP5)", () => {
  it("test_RL58_WP5_order: needs-you oldest first, then FOR YOU in the given order, then unread oldest stop first", () => {
    const sessions = [
      s("idle-new", { state: "idle", lastStopAt: 900 }),
      s("needs-late", { state: "needs_you", needs: "permission", stateSince: 500, lastEventAt: 500 }),
      s("work", { state: "working", lastStopAt: 100 }),
      s("needs-early", { state: "needs_you", needs: "question", stateSince: 200, lastEventAt: 800 }),
      s("idle-old", { state: "idle", lastStopAt: 300 }),
      s("ended", { state: "ended", lastStopAt: 50 }),
    ];
    const l = waitingOrder({ sessions, forYou: [{ key: "plan:G1", kind: "attention" }, { key: "offer:7", kind: "offer", at: 1 }], seen: {} });
    expect(keys(l)).toEqual(["needs-early", "needs-late", "plan:G1", "offer:7", "idle-old", "idle-new"]);
    expect(l.map((e) => e.tier)).toEqual(["needs", "needs", "foryou", "foryou", "unread", "unread"]);
  });

  it("test_RL58_WP5_waiting_since: without stateSince the state time, then the last event, decides", () => {
    const sessions = [s("b", { state: "needs_you", lastEventAt: 30 }), s("a", { state: "needs_you", stateAt: 20, lastEventAt: 99 }), s("c", { state: "needs_you", lastEventAt: 20 })];
    expect(keys(waitingOrder({ sessions }))).toEqual(["a", "c", "b"]);
  });

  it("test_RL58_WP5_unread: unread needs a seen map; a stop after the seen time is unread, one before is not", () => {
    const sessions = [s("x", { lastStopAt: 100 }), s("y", { lastStopAt: 200 }), s("z")];
    expect(waitingOrder({ sessions })).toEqual([]);
    expect(keys(waitingOrder({ sessions, seen: { x: 150, y: 150 } }))).toEqual(["y"]);
    expect(isUnread(s("z"), {})).toBe(false); // never stopped
    expect(isUnread(s("x", { lastStopAt: 100, suspended: true }), {})).toBe(false);
  });

  it("test_RL58_WP5_suspended: a needs-you session stopped by Ctrl+Z is left out", () => {
    expect(needsYou(s("a", { state: "needs_you", suspended: true }))).toBe(false);
    expect(needsYou(s("a", { state: "needs_you" }))).toBe(true);
  });

  it("test_RL58_WP5_foryou_dedupe: a FOR YOU key shown twice, or equal to a sid, appears once", () => {
    const l = waitingOrder({ sessions: [s("a", { state: "needs_you" })], forYou: [{ key: "a" }, { key: "k" }, { key: "k" }] });
    expect(keys(l)).toEqual(["a", "k"]);
  });

  it("test_RL58_WP5_empty: nothing waits: an empty list and no next", () => {
    expect(waitingOrder({ sessions: [s("w", { state: "working" })], forYou: [] })).toEqual([]);
    expect(nextWaiting([])).toBeUndefined();
    expect(waiting({ sessions: [] }).next("x")).toBeUndefined();
  });
});

describe("nextWaiting (RL-58 WP5)", () => {
  const w = waiting({ sessions: [s("a", { state: "needs_you", lastEventAt: 1 }), s("b", { state: "needs_you", lastEventAt: 2 })], forYou: [{ key: "f" }] });
  it("test_RL58_WP5_cycle: next cycles through the list and wraps", () => {
    expect(w.next()?.key).toBe("a");
    expect(w.next("a")?.key).toBe("b");
    expect(w.next("b")?.key).toBe("f");
    expect(w.next("f")?.key).toBe("a");
  });
  it("test_RL58_WP5_cycle_gone: a key no longer in the list starts again at the first", () => {
    expect(w.next("gone")?.key).toBe("a");
  });
  it("test_RL58_WP5_cycle_single: the only entry is returned again", () => {
    const one = waiting({ sessions: [s("a", { state: "needs_you" })] });
    expect(one.next("a")?.key).toBe("a");
  });
});
