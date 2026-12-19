// RL-58 WP7: the read views of the Detail layout (src/daemon/views.ts): the activity feed (scope
// "mine", order, cache, offline) and the pane preview (SGR only, limits, refusals). Fake hub and tmux.

import { describe, expect, it } from "vitest";
import type { RunResult, RunOptions } from "../mux/exec.ts";
import type { LiveView, Session } from "../protocol/index.ts";
import { ActivityFeed, keepSgr, localActivity, mergeActivity, mineFromLive, oneLine, Preview, stripAnsi, type ActivityItem, type ProposalRecord } from "./views.ts";
import { HttpError } from "./http-error.ts";

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);

function session(o: Partial<Session> & { sid: string }): Session {
  return { claudeSessionIds: [], cwd: "/w", kind: "interactive", state: "idle", quiet: false, startedAt: 0, lastEventAt: 0, turns: 1, humanPrompts: 1, seenByReconciler: true, ...o } as Session;
}

function live(o: Partial<LiveView> = {}): LiveView {
  return {
    now: 0,
    me: { id: "u-ann", name: "ann", roles: [] },
    people: [],
    goals: [
      { id: "G1", title: "mine", state: "active", owner: "u-ann", topics: [], done: 0, total: 1, holders: [], stepStates: {} as never, review: 0, planPending: false },
      { id: "G2", title: "bob's", state: "active", owner: "u-bob", topics: [], done: 0, total: 1, holders: [], stepStates: {} as never, review: 0, planPending: false },
      { id: "G3", title: "bob's, ann holds a step", state: "active", owner: "u-bob", topics: [], done: 0, total: 1, holders: ["u-ann"], stepStates: {} as never, review: 0, planPending: false },
    ],
    attention: [],
    activity: [],
    ...o,
  };
}

describe("RL-58 WP7 activity: scope mine", () => {
  it("keeps your events and events on goals you own or hold a step of; drops the rest", () => {
    const v = live({
      activity: [
        { seq: 1, at: 10, type: "step.done", user: "u-bob", step: "G1.impl", text: "finished G1.impl" },
        { seq: 2, at: 11, type: "step.failed", user: "u-bob", step: "G2.impl", text: "G2.impl failed" },
        { seq: 3, at: 12, type: "plan.proposed", user: "u-ann", goal: "G2", text: "proposed a plan for G2" },
        { seq: 4, at: 13, type: "step.offered", user: "u-bob", step: "G3.a", text: "offered G3.a to box" },
        { seq: 5, at: 14, type: "goal.created", user: "u-carl", goal: "G9", text: "created G9" },
      ],
      attention: [{ kind: "offer", text: "G7.x is offered to box", step: "G7.x", at: 15 }],
    });
    const got = mineFromLive(v);
    expect(got.map((i) => [i.ref, i.kind])).toEqual([
      ["G1.impl", "done"],
      ["G2", "plan"],
      ["G3.a", "offer"],
      ["G7.x", "offer"],
    ]);
    expect(got.every((i) => i.source === "hub")).toBe(true);
  });

  it("local events: turns finished, needs you, ended, aide proposals; hidden and aide sessions skipped", () => {
    const sessions = [
      session({ sid: "s1", name: "auth-fix", lastStopAt: 100, turns: 6, lastMessage: "All tests pass" }),
      session({ sid: "s2", name: "etl", state: "needs_you", needs: "permission", stateSince: 120, lastStopAt: 90, turns: 2 }),
      session({ sid: "s3", name: "busy", state: "working", lastStopAt: 50 }),
      session({ sid: "s4", name: "gone", state: "ended", endedAt: 130, endedReason: "exit" }),
      session({ sid: "s5", state: "ended", launching: true, endedAt: 140 }),
      session({ sid: "s6", name: "aide", role: "aide", lastStopAt: 150 }),
    ];
    const proposals: ProposalRecord[] = [{ id: 3, action: "nudge etl", state: "done", createdAt: 110, decidedAt: 125 }];
    const got = mergeActivity(localActivity(sessions, proposals));
    expect(got.map((i) => [i.at, i.kind, i.text, i.ref])).toEqual([
      [130, "info", "gone ended: exit", "s4"],
      [125, "aide", "aide proposal p3 done", "p3"],
      [120, "needs", "etl needs you: permission", "s2"],
      [110, "aide", "aide proposed p3: nudge etl", "p3"],
      [100, "turn", "auth-fix finished turn 6: All tests pass", "s1"],
      [90, "turn", "etl finished turn 2", "s2"],
    ]);
  });

  it("merge: newest first, hub before local at the same time, at most 50", () => {
    const items: ActivityItem[] = Array.from({ length: 60 }, (_, i) => ({ at: i, kind: "info", text: `l${i}`, source: "local" }));
    items.push({ at: 59, kind: "done", text: "h", source: "hub" });
    const got = mergeActivity(items);
    expect(got).toHaveLength(50);
    expect(got[0]).toMatchObject({ at: 59, source: "hub" });
    expect(got[1]).toMatchObject({ at: 59, source: "local" });
    expect(got.map((i) => i.at)).toEqual([...got.map((i) => i.at)].sort((a, b) => b - a));
  });

  it("text is one line without escapes or control characters, cut to 200", () => {
    expect(oneLine(`a${ESC}[31mred${ESC}[0m\n b${BEL}`)).toBe("ared b");
    expect(oneLine("x".repeat(300))).toHaveLength(200);
  });
});

describe("RL-58 WP7 activity: cache and offline", () => {
  function feed(o: { live?: () => Promise<LiveView> | undefined; offline?: boolean } = {}) {
    const t = { now: 1_000, reads: 0, offline: o.offline ?? false, sessions: [session({ sid: "s1", name: "a", lastStopAt: 5 })] };
    const f = new ActivityFeed({
      now: () => t.now,
      live: () => {
        t.reads++;
        return o.live ? o.live() : Promise.resolve(live({ activity: [{ seq: 1, at: 7, type: "step.done", user: "u-ann", step: "G1.a", text: "finished G1.a" }] }));
      },
      offline: () => t.offline,
      sessions: () => t.sessions,
      proposals: () => [],
    });
    return { t, f };
  }

  it("reads the hub at most once per 30 s; local events are fresh each read", async () => {
    const { t, f } = feed();
    const a = await f.read();
    expect(a.hub).toBe("ok");
    expect(a.items.map((i) => i.ref)).toEqual(["G1.a", "s1"]);
    t.now += 29_999;
    t.sessions = [session({ sid: "s1", name: "a", lastStopAt: 9 })];
    const b = await f.read();
    expect(t.reads).toBe(1);
    expect(b.hubAt).toBe(1_000);
    expect(b.items.map((i) => i.ref)).toEqual(["s1", "G1.a"]);
    t.now += 1;
    await f.read();
    expect(t.reads).toBe(2);
  });

  it("reads at the same time share one hub call", async () => {
    const { t, f } = feed();
    await Promise.all([f.read(), f.read(), f.read()]);
    expect(t.reads).toBe(1);
  });

  it("offline: local events only, hub 'offline', and the failure is cached too", async () => {
    const { t, f } = feed({ offline: true, live: () => Promise.reject(new Error("hub offline since 12:00")) });
    const v = await f.read();
    expect(v).toMatchObject({ hub: "offline", hubError: "hub offline since 12:00" });
    expect(v.items.map((i) => i.source)).toEqual(["local"]);
    await f.read();
    expect(t.reads).toBe(1);
  });

  it("a failure while online is 'error'; not logged in is 'none' with local events", async () => {
    expect((await feed({ live: () => Promise.reject(new Error("500")) }).f.read()).hub).toBe("error");
    const none = await feed({ live: () => undefined }).f.read();
    expect(none).toMatchObject({ hub: "none" });
    expect(none.hubAt).toBeUndefined();
    expect(none.items).toHaveLength(1);
  });
});

describe("RL-58 WP7 preview", () => {
  function tmux(stdout: string, code = 0) {
    const calls: { cmd: string; args: readonly string[]; opts?: RunOptions | undefined }[] = [];
    const runner = async (cmd: string, args: readonly string[], opts?: RunOptions): Promise<RunResult> => {
      calls.push({ cmd, args, opts });
      return { code, stdout, stderr: code ? "can't find pane: %9" : "" };
    };
    return { calls, runner };
  }
  const t = { now: 0 };
  const S = session({ sid: "s1", pane: "%7", tmuxSocket: "/tmp/tmux-1/default" });

  it("captures the last N lines of the session's pane on its socket, SGR kept, trailing blank lines dropped", async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
    lines[29] = `${ESC}[1;31mred${ESC}[0m ${ESC}[2Kcleared ${ESC}]0;title${BEL}osc ${ESC}[?25lcursor`;
    const k = tmux(`${lines.join("\n")}\n\n   \n`);
    const p = new Preview({ now: () => t.now, runner: k.runner });
    const v = await p.read("s1", S, 20);
    expect(k.calls[0]?.cmd).toBe("tmux");
    expect(k.calls[0]?.args).toEqual(["-S", "/tmp/tmux-1/default", "capture-pane", "-p", "-e", "-S", "-20", "-t", "%7"]);
    expect(v.sid).toBe("s1");
    expect(v.pane).toBe("%7");
    expect(v.lines).toHaveLength(20);
    expect(v.lines[0]).toBe("line 10");
    expect(v.lines[19]).toBe(`${ESC}[1;31mred${ESC}[0m cleared osc cursor${ESC}[0m`);
  });

  it("keepSgr drops every escape but SGR, and control characters but tab", () => {
    const raw = `a${ESC}[38;2;1;2;3mb${ESC}[Hc${ESC}Pq data${ESC}\\d\te\r${BEL}${ESC}=f${ESC}[38:5:9mg`;
    expect(keepSgr(raw)).toBe(`a${ESC}[38;2;1;2;3mbcd\tef${ESC}[38:5:9mg`);
    expect(stripAnsi(keepSgr(raw))).toBe("abcd\tefg");
  });

  it("without a socket the default server is used", async () => {
    const k = tmux("x\n");
    await new Preview({ now: () => t.now, runner: k.runner }).read("s2", session({ sid: "s2", pane: "%1" }), 5);
    expect(k.calls[0]?.args.slice(0, 2)).toEqual(["capture-pane", "-p"]);
  });

  it("refuses an unknown sid (404), a session without a pane or ended (409), and a pane that is gone (409)", async () => {
    const p = new Preview({ now: () => t.now, runner: tmux("").runner });
    await expect(p.read("nope", undefined, 20)).rejects.toMatchObject({ status: 404, code: "unknown-sid" });
    await expect(p.read("s3", session({ sid: "s3" }), 20)).rejects.toMatchObject({ status: 409, code: "no-pane" });
    await expect(p.read("s4", session({ sid: "s4", pane: "%2", state: "ended", endedAt: 1 }), 20)).rejects.toMatchObject({ status: 409, code: "no-pane" });
    const gone = new Preview({ now: () => t.now, runner: tmux("", 1).runner });
    await expect(gone.read("s1", S, 20)).rejects.toMatchObject({ status: 409, code: "pane-gone" });
  });

  it("at most 4 reads a second per session; other sessions are not held back", async () => {
    const c = { now: 1_000 };
    const k = tmux("x\n");
    const p = new Preview({ now: () => c.now, runner: k.runner });
    for (let i = 0; i < 4; i++) await p.read("s1", S, 20);
    await expect(p.read("s1", S, 20)).rejects.toMatchObject({ status: 429, code: "rate-limited" });
    await p.read("s2", session({ sid: "s2", pane: "%2" }), 20);
    c.now += 1_000;
    await p.read("s1", S, 20);
    expect(k.calls).toHaveLength(6);
  });

  it("lines: default 20, 1 to 200", () => {
    expect(Preview.lines(null)).toBe(20);
    expect(Preview.lines("1")).toBe(1);
    expect(Preview.lines("200")).toBe(200);
    for (const bad of ["0", "201", "-3", "2.5", "x"]) expect(() => Preview.lines(bad)).toThrow(HttpError);
  });
});
