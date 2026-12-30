import { describe, expect, it } from "vitest";
import type { AgentEntry, HookEvent, Session } from "../protocol/index.ts";
import {
  applyHook,
  applyLaunch,
  applyLaunchScreen,
  applyObservation,
  isHidden,
  applyTick,
  applyTranscriptMtime,
  DEFAULT_RULES,
  DUPLICATE_REASON,
  endsWithQuestion,
  findSession,
  promptIsFree,
  type Ctx,
} from "./session-state.ts";

const CWD = "/work/repo";
let counter = 0;
const ctx = (now: number): Ctx => ({ now, newId: () => `sid-${++counter}` });

function hook(kind: HookEvent["kind"], at: number, extra: Partial<HookEvent> = {}): HookEvent {
  return { kind, at, claudeSessionId: "c1", cwd: CWD, pid: 100, ...extra };
}

/** Feed events in order; returns the final sessions. */
function run(events: (HookEvent | { obs: AgentEntry[]; at: number } | { tick: number })[]): Session[] {
  counter = 0;
  let sessions: Session[] = [];
  for (const e of events) {
    if ("obs" in e) sessions = applyObservation(sessions, e.obs, ctx(e.at)).sessions;
    else if ("tick" in e) sessions = applyTick(sessions, ctx(e.tick)).sessions;
    else sessions = applyHook(sessions, e, ctx(e.at)).sessions;
  }
  return sessions;
}

const only = (sessions: Session[]) => {
  expect(sessions).toHaveLength(1);
  return sessions[0] as Session;
};

describe("hook-driven state", () => {
  it("normal turn: start → working → idle with a preview", () => {
    const s = only(
      run([
        hook("SessionStart", 1, { source: "startup", transcriptPath: "/t.jsonl", pane: "%3" }),
        hook("UserPromptSubmit", 2, { promptLength: 10 }),
        hook("Stop", 3, { lastAssistantMessage: "Done.\n\nAll tests pass." }),
      ]),
    );
    expect(s).toMatchObject({
      sid: "sid-1",
      state: "idle",
      pid: 100,
      pane: "%3",
      turns: 1,
      humanPrompts: 1,
      lastMessage: "Done. All tests pass.",
      transcriptPath: "/t.jsonl",
    });
    expect(s.claudeSessionIds).toEqual(["c1"]);
  });

  it("an agent ending its turn with a question needs you", () => {
    const s = only(run([hook("UserPromptSubmit", 1), hook("Stop", 2, { lastAssistantMessage: "Keep the v4 fallback on?" })]));
    expect(s).toMatchObject({ state: "needs_you", needs: "question" });
  });

  it("permission_prompt needs you; idle_prompt changes nothing", () => {
    let s = only(run([hook("UserPromptSubmit", 1), hook("Notification", 2, { notificationType: "permission_prompt" })]));
    expect(s).toMatchObject({ state: "needs_you", needs: "permission" });
    s = only(run([hook("Stop", 1), hook("Notification", 61, { notificationType: "idle_prompt" })]));
    expect(s.state).toBe("idle");
  });

  it("delivered prompts are not counted as human prompts", () => {
    const s = only(run([hook("UserPromptSubmit", 1), hook("Stop", 2), hook("UserPromptSubmit", 3, { delivered: true })]));
    expect(s).toMatchObject({ turns: 2, humanPrompts: 1, state: "working" });
  });

  it("/clear rebinds the new Claude id to the same sid (S9)", () => {
    const s = only(
      run([
        hook("SessionStart", 1, { source: "startup" }),
        hook("SessionEnd", 2, { reason: "clear" }),
        hook("SessionStart", 3, { source: "clear", claudeSessionId: "c2" }),
      ]),
    );
    expect(s.state).toBe("idle");
    expect(s.claudeSessionIds).toEqual(["c1", "c2"]);
  });

  it("a startup id switch without SessionEnd rebinds by pid (S9)", () => {
    const s = only(run([hook("SessionStart", 1), hook("SessionStart", 2, { claudeSessionId: "c2" })]));
    expect(s.claudeSessionIds).toEqual(["c1", "c2"]);
  });

  it("the same pid in another folder is a different session", () => {
    expect(run([hook("SessionStart", 1), hook("SessionStart", 2, { claudeSessionId: "c2", cwd: "/elsewhere" })])).toHaveLength(2);
  });

  it("/exit ends the session and resume revives it with the new pid (S9)", () => {
    let sessions = run([hook("SessionStart", 1), hook("SessionEnd", 2, { reason: "prompt_input_exit" })]);
    expect(only(sessions)).toMatchObject({ state: "ended", endedReason: "prompt_input_exit" });
    sessions = applyHook(sessions, hook("SessionStart", 10, { source: "resume", pid: 200 }), ctx(10)).sessions;
    expect(only(sessions)).toMatchObject({ sid: "sid-1", state: "idle", pid: 200 });
  });
});

describe("reconciler observations (S7)", () => {
  const entry = (status: string, extra: Partial<AgentEntry> = {}): AgentEntry => ({
    kind: "interactive",
    pid: 100,
    cwd: CWD,
    sessionId: "c1",
    status,
    ...extra,
  });

  it("creates sessions for processes without hooks", () => {
    const s = only(run([{ obs: [entry("busy", { name: "repo-1" })], at: 1 }]));
    expect(s).toMatchObject({ kind: "interactive", state: "working", name: "repo-1", seenByReconciler: true });
  });

  it("maps waitingFor to needs", () => {
    expect(only(run([{ obs: [entry("waiting", { waitingFor: "permission prompt" })], at: 1 }])).needs).toBe("permission");
    expect(only(run([{ obs: [entry("waiting", { waitingFor: "dialog open" })], at: 1 }])).needs).toBe("dialog");
    expect(only(run([{ obs: [entry("waiting", { waitingFor: "input needed" })], at: 1 }])).needs).toBe("input");
  });

  it("an interrupted turn (no Stop hook) becomes idle from the reconciler (S1)", () => {
    const s = only(run([hook("UserPromptSubmit", 1), { obs: [entry("idle")], at: 5 }]));
    expect(s.state).toBe("idle");
  });

  it("a plain-text question stays needs-you while the reconciler reads idle", () => {
    const s = only(run([hook("Stop", 1, { lastAssistantMessage: "Which one?" }), { obs: [entry("idle")], at: 5 }]));
    expect(s).toMatchObject({ state: "needs_you", needs: "question" });
  });

  it("a crash without SessionEnd ends the session when the pid disappears", () => {
    const s = only(run([hook("SessionStart", 1), { obs: [entry("idle")], at: 2 }, { obs: [], at: 7 }]));
    expect(s).toMatchObject({ state: "ended", endedReason: "process exited" });
  });

  it("does not end sessions the reconciler never saw (e.g. claude -p)", () => {
    expect(only(run([hook("SessionStart", 1), { obs: [], at: 7 }])).state).toBe("idle");
  });

  it("follows /clear through sessionId on the same pid", () => {
    const s = only(run([hook("SessionStart", 1), { obs: [entry("idle", { sessionId: "c2" })], at: 2 }]));
    expect(s.claudeSessionIds).toEqual(["c1", "c2"]);
  });

  it("tracks background sessions by short id and state", () => {
    const bg = (state: string, more: Partial<AgentEntry> = {}): AgentEntry => ({
      kind: "background",
      id: "93474861",
      sessionId: "c9",
      cwd: CWD,
      state,
      ...more,
    });
    let sessions = run([{ obs: [bg("working", { pid: 300, status: "busy" })], at: 1 }]);
    expect(only(sessions)).toMatchObject({ kind: "background", bgId: "93474861", state: "working" });
    sessions = applyObservation(sessions, [bg("done")], ctx(5)).sessions;
    expect(only(sessions).state).toBe("idle");
    sessions = applyObservation(sessions, [bg("stopped")], ctx(9)).sessions;
    expect(only(sessions)).toMatchObject({ state: "ended", endedReason: "stopped" });
  });

  it("ignores finished background sessions it never tracked", () => {
    expect(run([{ obs: [{ kind: "background", id: "x", sessionId: "c9", state: "done" }], at: 1 }])).toHaveLength(0);
  });
});

describe("time rules", () => {
  it("flags a working session whose transcript stopped changing as quiet", () => {
    let sessions = run([hook("UserPromptSubmit", 0)]);
    sessions = applyTranscriptMtime(sessions, "sid-1", 1000).sessions;
    expect(only(applyTick(sessions, ctx(1000 + DEFAULT_RULES.quietAfterMs - 1)).sessions).quiet).toBe(false);
    expect(only(applyTick(sessions, ctx(1000 + DEFAULT_RULES.quietAfterMs + 1)).sessions).quiet).toBe(true);
  });

  it("stalls an idle session holding a step", () => {
    let sessions = run([hook("Stop", 0)]);
    sessions = sessions.map((s) => ({ ...s, step: "G1.a" }));
    expect(only(applyTick(sessions, ctx(DEFAULT_RULES.stallAfterMs + 1)).sessions).state).toBe("stalled");
    expect(only(applyTick(sessions, ctx(DEFAULT_RULES.stallAfterMs - 1)).sessions).state).toBe("idle");
  });

  it("keeps a stalled session stalled when the reconciler reads it idle (no flicker)", () => {
    const idle: AgentEntry = { kind: "interactive", pid: 100, sessionId: "c1", status: "idle" };
    let sessions = run([hook("Stop", 0), { obs: [idle], at: 1 }]);
    sessions = sessions.map((s) => ({ ...s, step: "G1.a" }));
    sessions = applyTick(sessions, ctx(DEFAULT_RULES.stallAfterMs + 1)).sessions;
    expect(only(sessions).state).toBe("stalled");
    const r = applyObservation(sessions, [idle], ctx(DEFAULT_RULES.stallAfterMs + 5_000));
    expect(only(r.sessions).state).toBe("stalled");
    // A new turn still leaves the stall.
    const busy = applyObservation(r.sessions, [{ ...idle, status: "busy" }], ctx(DEFAULT_RULES.stallAfterMs + 10_000));
    expect(only(busy.sessions).state).toBe("working");
  });

  it("never stalls a session in noStall (a debrief), and takes one stalled back to idle", () => {
    let sessions = run([hook("Stop", 0)]);
    sessions = sessions.map((s) => ({ ...s, step: "G1.debrief" }));
    const no = new Set(["sid-1"]);
    expect(only(applyTick(sessions, ctx(DEFAULT_RULES.stallAfterMs + 1), undefined, no).sessions).state).toBe("idle");
    const stalled = applyTick(sessions, ctx(DEFAULT_RULES.stallAfterMs + 1)).sessions;
    expect(only(applyTick(stalled, ctx(DEFAULT_RULES.stallAfterMs + 2), undefined, no).sessions).state).toBe("idle");
  });

  it("presumes a hook-only session ended after long silence", () => {
    const sessions = run([hook("Stop", 0)]);
    expect(only(applyTick(sessions, ctx(DEFAULT_RULES.presumedEndAfterMs + 1)).sessions).endedReason).toBe("presumed ended");
  });
});

describe("RL-62 REQ-62-30: CTX per transcript", () => {
  const T1 = "/h/.claude/projects/-work-repo/c1.jsonl";
  const T2 = "/h/.claude/projects/-work-repo/c2.jsonl";

  it("keeps the last value while the path is unchanged and a read finds no usage record", () => {
    let sessions = run([hook("SessionStart", 0, { transcriptPath: T1 })]);
    sessions = applyTranscriptMtime(sessions, "sid-1", 10, { tokens: 52_000, path: T1 }).sessions;
    expect(only(sessions)).toMatchObject({ ctxTokens: 52_000, ctxPath: T1 });
    const r = applyTranscriptMtime(sessions, "sid-1", 20, { tokens: undefined, path: T1 });
    expect(only(r.sessions)).toMatchObject({ ctxTokens: 52_000, ctxPath: T1, transcriptMtime: 20 });
    // Nothing changed: no commit.
    expect(applyTranscriptMtime(r.sessions, "sid-1", 20, { tokens: undefined, path: T1 }).changed).toEqual([]);
  });

  it("resets on a read from another path, and on a read with no path", () => {
    let sessions = run([hook("SessionStart", 0, { transcriptPath: T1 })]);
    sessions = applyTranscriptMtime(sessions, "sid-1", 10, { tokens: 52_000, path: T1 }).sessions;
    const other = only(applyTranscriptMtime(sessions, "sid-1", 20, { tokens: undefined, path: T2 }).sessions);
    expect(other.ctxTokens).toBeUndefined();
    expect(other.ctxPath).toBeUndefined();
    expect(only(applyTranscriptMtime(sessions, "sid-1", 20, { tokens: undefined }).sessions).ctxTokens).toBeUndefined();
    // A value from a new path replaces both.
    expect(only(applyTranscriptMtime(sessions, "sid-1", 20, { tokens: 3000, path: T2 }).sessions)).toMatchObject({ ctxTokens: 3000, ctxPath: T2 });
  });

  it("an mtime alone keeps the value", () => {
    let sessions = run([hook("SessionStart", 0, { transcriptPath: T1 })]);
    sessions = applyTranscriptMtime(sessions, "sid-1", 10, { tokens: 52_000, path: T1 }).sessions;
    expect(only(applyTranscriptMtime(sessions, "sid-1", 30).sessions)).toMatchObject({ ctxTokens: 52_000, transcriptMtime: 30 });
  });

  it("/clear: a SessionStart with source clear and a new transcript resets to —", () => {
    let sessions = run([hook("SessionStart", 0, { transcriptPath: T1 })]);
    sessions = applyTranscriptMtime(sessions, "sid-1", 10, { tokens: 52_000, path: T1 }).sessions;
    sessions = applyHook(sessions, hook("SessionEnd", 20, { reason: "clear" }), ctx(20)).sessions;
    expect(only(sessions).ctxTokens).toBe(52_000);
    sessions = applyHook(sessions, hook("SessionStart", 21, { claudeSessionId: "c2", source: "clear", transcriptPath: T2 }), ctx(21)).sessions;
    const s = only(sessions);
    expect(s.sid).toBe("sid-1");
    expect(s.ctxTokens).toBeUndefined();
    expect(s.ctxPath).toBeUndefined();
    // The new transcript has no assistant turn yet: still —.
    expect(only(applyTranscriptMtime(sessions, "sid-1", 30, { tokens: undefined, path: T2 }).sessions).ctxTokens).toBeUndefined();
  });

  it("review r1 S-1: a late SessionEnd of /clear does not take the old transcript back", () => {
    let sessions = run([hook("SessionStart", 0, { transcriptPath: T1 })]);
    sessions = applyTranscriptMtime(sessions, "sid-1", 10, { tokens: 52_000, path: T1 }).sessions;
    sessions = applyHook(sessions, hook("SessionStart", 21, { claudeSessionId: "c2", source: "clear", transcriptPath: T2 }), ctx(21)).sessions;
    // The old conversation's SessionEnd arrives after the new one's SessionStart (async hooks).
    sessions = applyHook(sessions, hook("SessionEnd", 22, { reason: "clear", transcriptPath: T1 }), ctx(22)).sessions;
    const s = only(sessions);
    expect(s.transcriptPath).toBe(T2);
    expect(s.ctxTokens).toBeUndefined();
    // In order, the SessionEnd before the SessionStart also leaves the new path in place.
    let inOrder = run([hook("SessionStart", 0, { transcriptPath: T1 })]);
    inOrder = applyHook(inOrder, hook("SessionEnd", 20, { reason: "clear", transcriptPath: T1 }), ctx(20)).sessions;
    inOrder = applyHook(inOrder, hook("SessionStart", 21, { claudeSessionId: "c2", source: "clear", transcriptPath: T2 }), ctx(21)).sessions;
    expect(only(inOrder).transcriptPath).toBe(T2);
  });

  it("a SessionStart with source clear resets even on the same path; a resume does not", () => {
    let sessions = run([hook("SessionStart", 0, { transcriptPath: T1 })]);
    sessions = applyTranscriptMtime(sessions, "sid-1", 10, { tokens: 52_000, path: T1 }).sessions;
    expect(only(applyHook(sessions, hook("SessionStart", 20, { source: "resume", transcriptPath: T1 }), ctx(20)).sessions).ctxTokens).toBe(52_000);
    expect(only(applyHook(sessions, hook("SessionStart", 20, { source: "clear", transcriptPath: T1 }), ctx(20)).sessions).ctxTokens).toBeUndefined();
  });

  it("a hook naming a new transcript path resets a value read from the old one", () => {
    let sessions = run([hook("SessionStart", 0, { transcriptPath: T1 })]);
    sessions = applyTranscriptMtime(sessions, "sid-1", 10, { tokens: 52_000, path: T1 }).sessions;
    expect(only(applyHook(sessions, hook("Stop", 20, { transcriptPath: T1 }), ctx(20)).sessions).ctxTokens).toBe(52_000);
    expect(only(applyHook(sessions, hook("Stop", 20, { transcriptPath: T2 }), ctx(20)).sessions).ctxTokens).toBeUndefined();
  });
});

describe("the model of the last call", () => {
  const T1 = "/h/.claude/projects/-work-repo/c1.jsonl";
  const read = (sessions: Session[], model: string, at: number) => applyTranscriptMtime(sessions, "sid-1", at, { tokens: 1000, path: T1, model, at });

  it("follows a /model switch, which sends no hook", () => {
    const sessions = run([hook("SessionStart", 10, { transcriptPath: T1, model: "claude-sonnet-5-5" })]);
    expect(only(read(sessions, "claude-opus-5-6", 20).sessions).model).toBe("claude-opus-5-6");
  });

  it("does not take back the model from before a resume", () => {
    const sessions = run([hook("SessionStart", 30, { source: "resume", transcriptPath: T1, model: "claude-opus-5-6" })]);
    expect(only(read(sessions, "claude-sonnet-5-5", 20).sessions).model).toBe("claude-opus-5-6");
  });

  it("keeps the [1m] suffix of the same model", () => {
    const sessions = run([hook("SessionStart", 10, { transcriptPath: T1, model: "claude-opus-5-6[1m]" })]);
    expect(only(read(sessions, "claude-opus-5-6", 20).sessions).model).toBe("claude-opus-5-6[1m]");
    expect(only(read(sessions, "claude-sonnet-5-5", 20).sessions).model).toBe("claude-sonnet-5-5");
  });
});

describe("running shells", () => {
  it("a turn that ends with a command still running stays working", () => {
    const s = only(run([hook("UserPromptSubmit", 1), hook("Stop", 2, { shells: 1, lastAssistantMessage: "Build started." })]));
    expect(s).toMatchObject({ state: "working", shells: 1, lastStopAt: 2 });
  });

  it("a question still waits for the person, shells or not", () => {
    const s = only(run([hook("UserPromptSubmit", 1), hook("Stop", 2, { shells: 1, lastAssistantMessage: "Which one?" })]));
    expect(s).toMatchObject({ state: "needs_you", needs: "question" });
  });

  it("a turn that ends with no command running is idle and forgets the count", () => {
    const s = only(run([hook("UserPromptSubmit", 1), hook("Stop", 2, { shells: 1 }), hook("UserPromptSubmit", 3), hook("Stop", 4, { shells: 0 })]));
    expect(s.state).toBe("idle");
    expect(s.shells).toBeUndefined();
  });

  it("an idle observation with a command running keeps the session working", () => {
    counter = 0;
    let sessions = run([hook("UserPromptSubmit", 1), hook("Stop", 2)]);
    const entry: AgentEntry = { kind: "interactive", pid: 100, sessionId: "c1", status: "idle" };
    sessions = applyObservation(sessions, [entry], ctx(3), new Map([[100, 2]])).sessions;
    expect(only(sessions)).toMatchObject({ state: "working", shells: 2 });
    sessions = applyObservation(sessions, [entry], ctx(4), new Map([[100, 0]])).sessions;
    expect(only(sessions).state).toBe("idle");
    expect(only(sessions).shells).toBeUndefined();
  });

  it("an observation without a sample keeps the last count", () => {
    let sessions = run([hook("UserPromptSubmit", 1), hook("Stop", 2, { shells: 1 })]);
    sessions = applyObservation(sessions, [{ kind: "interactive", pid: 100, sessionId: "c1", status: "busy" }], ctx(3)).sessions;
    expect(only(sessions).shells).toBe(1);
  });

  it("a working session running a long command is not quiet", () => {
    let sessions = run([hook("UserPromptSubmit", 0)]);
    sessions = applyTranscriptMtime(sessions, "sid-1", 1000).sessions;
    const late = 1000 + DEFAULT_RULES.quietAfterMs + 1;
    sessions = applyObservation(sessions, [{ kind: "interactive", pid: 100, sessionId: "c1", status: "busy" }], ctx(late), new Map([[100, 1]])).sessions;
    expect(only(applyTick(sessions, ctx(late)).sessions).quiet).toBe(false);
    sessions = applyObservation(sessions, [{ kind: "interactive", pid: 100, sessionId: "c1", status: "busy" }], ctx(late), new Map([[100, 0]])).sessions;
    expect(only(applyTick(sessions, ctx(late)).sessions).quiet).toBe(true);
  });

  it("an idle session holding a step does not stall while a command runs", () => {
    let sessions = run([hook("Stop", 0)]);
    sessions = sessions.map((s) => ({ ...s, step: "G1.a", shells: 1 }));
    expect(only(applyTick(sessions, ctx(DEFAULT_RULES.stallAfterMs + 1)).sessions).state).toBe("idle");
  });
});

describe("helpers", () => {
  it.each([
    ["Is it blue?", true],
    ["Should I proceed? ", true],
    ["**Which option?**", true],
    ["Done.", false],
    ["Why? Because.", false],
    ["", false],
  ])("endsWithQuestion(%j) = %s", (text, expected) => {
    expect(endsWithQuestion(text)).toBe(expected);
  });

  it("promptIsFree needs a fresh idle observation without waitingFor", () => {
    const [s] = run([hook("SessionStart", 0), { obs: [{ kind: "interactive", pid: 100, sessionId: "c1", status: "idle" }], at: 100 }]);
    if (!s) throw new Error("no session");
    expect(promptIsFree(s, 100)).toBe(true);
    expect(promptIsFree(s, 100 + DEFAULT_RULES.observationFreshMs + 1)).toBe(false);
    expect(promptIsFree({ ...s, observed: { at: 100, status: "waiting", waitingFor: "dialog open" } }, 100)).toBe(false);
  });

  it("findSession matches by name, repo, sid prefix and cwd", () => {
    const sessions = run([hook("SessionStart", 0)]).map((s) => ({
      ...s,
      name: "frr · G17",
      repo: { id: "gitlab.lab/vpc/frr-dplane-ovs", name: "frr-dplane-ovs" },
    }));
    expect(findSession(sessions, "frr-dplane-ovs")?.sid).toBe("sid-1");
    expect(findSession(sessions, "frr · g17")?.sid).toBe("sid-1");
    expect(findSession(sessions, "sid-")?.sid).toBe("sid-1");
    expect(findSession(sessions, "repo")?.sid).toBe("sid-1");
    expect(findSession(sessions, "nope")).toBeUndefined();
  });
});

describe("out-of-order async hooks (hooks v2)", () => {
  const sent = (ms: number): Partial<HookEvent> => ({ sentWindow: [ms, ms + 1], hooksVersion: 2 });

  it("a UserPromptSubmit that ran before the Stop that ended its turn does not make the session working again", () => {
    const s = only(
      run([
        hook("SessionStart", 1000, sent(1000)),
        // The prompt hook ran at 1100 but its curl arrived after the (synchronous) Stop at 1500.
        hook("Stop", 1500, { lastAssistantMessage: "Done." }),
        hook("UserPromptSubmit", 1510, { ...sent(1100), promptLength: 5 }),
      ]),
    );
    expect(s.state).toBe("idle");
    expect(s.turns).toBe(1);
    expect(s.humanPrompts).toBe(1);
    expect(s.lastTurnStartAt).toBe(1100);
  });

  it("a late hook does not revive an ended session", () => {
    const s = only(run([hook("SessionStart", 1000, sent(1000)), hook("SessionEnd", 2000, { ...sent(2000), reason: "exit" }), hook("Notification", 2100, { ...sent(1500), notificationType: "permission_prompt" })]));
    expect(s.state).toBe("ended");
  });

  it("a hook that ran after the current state still applies", () => {
    const s = only(run([hook("SessionStart", 1000, sent(1000)), hook("Stop", 1500), hook("UserPromptSubmit", 1700, sent(1600))]));
    expect(s.state).toBe("working");
  });

  it("second-precision timestamps (BSD date) only drop hooks that certainly ran earlier", () => {
    const secs = (s: number): Partial<HookEvent> => ({ sentWindow: [s * 1000, s * 1000 + 1000] });
    // Ran somewhere in [1000, 2000): it may have run after the Stop at 1500, so it applies.
    expect(only(run([hook("SessionStart", 900), hook("Stop", 1500), hook("UserPromptSubmit", 1600, secs(1))])).state).toBe("working");
    // Ran in [1000, 2000) but the Stop came at 2500: certainly earlier, dropped.
    expect(only(run([hook("SessionStart", 900), hook("Stop", 2500), hook("UserPromptSubmit", 2600, secs(1))])).state).toBe("idle");
  });

  it("hooks without a timestamp (v1) behave as before: arrival order wins", () => {
    const s = only(run([hook("SessionStart", 1000), hook("Stop", 1500), hook("UserPromptSubmit", 1510)]));
    expect(s.state).toBe("working");
    expect(s.hooksVersion).toBeUndefined();
  });

  it("records the hook version", () => {
    expect(only(run([hook("SessionStart", 1000, { hooksVersion: 1 })])).hooksVersion).toBe(1);
    expect(only(run([hook("SessionStart", 1000, sent(1000))])).hooksVersion).toBe(2);
  });
});

describe("windows mesh run opened (launch placeholders)", () => {
  const TRUST = "Accessing workspace:\n/work/repo\n❯ No, exit\n  Yes, I trust this folder\nEnter to confirm";
  const launch = (now: number) => applyLaunch([], { pane: "%7", tmuxSocket: "/tmp/tmux-1/default", cwd: CWD, name: "repo·G1.design", step: "G1.design" }, ctx(now)).sessions;

  it("lists the window as needing you while Claude asks to trust the folder", () => {
    counter = 0;
    let sessions = launch(1000);
    const p = only(sessions);
    expect(p).toMatchObject({ launching: true, state: "working", pane: "%7", step: "G1.design", name: "repo·G1.design" });
    sessions = applyLaunchScreen(sessions, p.sid, TRUST, ctx(2000)).sessions;
    expect(only(sessions)).toMatchObject({ state: "needs_you", needs: "dialog" });
    // Accepted: Claude is starting (no prompt on screen).
    sessions = applyLaunchScreen(sessions, p.sid, "Welcome to Claude Code", ctx(3000)).sessions;
    expect(only(sessions)).toMatchObject({ state: "working" });
  });

  it("the first hook from that pane takes the placeholder over", () => {
    counter = 0;
    let sessions = launch(1000);
    const sid = only(sessions).sid;
    sessions = applyLaunchScreen(sessions, sid, TRUST, ctx(2000)).sessions;
    sessions = applyHook(sessions, hook("SessionStart", 5000, { pane: "%7", tmuxSocket: "/tmp/tmux-1/default" }), ctx(5000)).sessions;
    const s = only(sessions);
    expect(s.sid).toBe(sid);
    expect(s.launching).toBeUndefined();
    expect(s.state).toBe("idle");
    expect(s.step).toBe("G1.design");
    expect(s.claudeSessionIds).toEqual(["c1"]);
  });

  it("a hook from another pane does not take it", () => {
    counter = 0;
    let sessions = launch(1000);
    sessions = applyHook(sessions, hook("SessionStart", 5000, { pane: "%8" }), ctx(5000)).sessions;
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.launching)).toHaveLength(1);
  });

  it("the reconciler seeing Claude first in that folder adopts the placeholder", () => {
    counter = 0;
    let sessions = launch(1000);
    const sid = only(sessions).sid;
    sessions = applyObservation(sessions, [{ pid: 4242, cwd: CWD, kind: "interactive", sessionId: "c1", status: "busy" }], ctx(4000)).sessions;
    const s = only(sessions);
    expect(s).toMatchObject({ sid, pid: 4242, state: "working" });
    expect(s.launching).toBeUndefined();
    // Its hooks then bind by Claude session id.
    sessions = applyHook(sessions, hook("Stop", 6000, { pid: 4242, pane: "%7" }), ctx(6000)).sessions;
    expect(only(sessions)).toMatchObject({ sid, state: "idle" });
  });

  it("a hook bound elsewhere retires the placeholder for its pane, hidden from the list", () => {
    counter = 0;
    let sessions = launch(1000);
    // Two placeholders in one folder: the reconciler can't tell which is which, so it makes a record.
    sessions = applyLaunch(sessions, { pane: "%9", cwd: CWD }, ctx(1100)).sessions;
    sessions = applyObservation(sessions, [{ pid: 4242, cwd: CWD, kind: "interactive", sessionId: "c1", status: "busy" }], ctx(4000)).sessions;
    expect(sessions).toHaveLength(3);
    sessions = applyHook(sessions, hook("SessionStart", 5000, { pid: 4242, pane: "%7" }), ctx(5000)).sessions;
    const retired = sessions.find((s) => s.pane === "%7" && s.launching);
    expect(retired?.state).toBe("ended");
    expect(isHidden(retired as Session)).toBe(true);
    expect(sessions.find((s) => s.pane === "%9")?.launching).toBe(true);
  });

  it("a window closed before Claude started ends its placeholder", () => {
    counter = 0;
    let sessions = launch(1000);
    sessions = applyLaunchScreen(sessions, only(sessions).sid, undefined, ctx(2000)).sessions;
    const s = only(sessions);
    expect(s.state).toBe("ended");
    expect(isHidden(s)).toBe(true);
  });

  it("registering the same pane twice keeps one record", () => {
    counter = 0;
    const sessions = launch(1000);
    expect(applyLaunch(sessions, { pane: "%7", tmuxSocket: "/tmp/tmux-1/default", cwd: CWD }, ctx(1500)).changed).toEqual([]);
  });
});

describe("OpenCode sessions", () => {
  const oc = (kind: HookEvent["kind"], at: number, id: string, extra: Partial<HookEvent> = {}): HookEvent => ({ kind, at, claudeSessionId: id, cwd: CWD, pid: 500, agent: "opencode", ...extra });

  it("never binds by pid: one shared server hosts many sessions", () => {
    const sessions = run([oc("SessionStart", 1, "ses_a"), oc("SessionStart", 2, "ses_b"), oc("UserPromptSubmit", 3, "ses_b")]);
    expect(sessions).toHaveLength(2);
    expect(sessions.map((s) => [s.agent, s.state])).toEqual([
      ["opencode", "idle"],
      ["opencode", "working"],
    ]);
  });

  it("a Claude session with the same pid is never merged into an OpenCode one", () => {
    expect(run([oc("SessionStart", 1, "ses_a"), hook("SessionStart", 2, { pid: 500 })])).toHaveLength(2);
  });

  it("question form, error and Resume", () => {
    let s = only(run([oc("UserPromptSubmit", 1, "ses_a"), oc("Notification", 2, "ses_a", { notificationType: "question", lastAssistantMessage: "Red or blue?" })]));
    expect(s).toMatchObject({ state: "needs_you", needs: "question", lastMessage: "Red or blue?" });
    s = only(run([oc("UserPromptSubmit", 1, "ses_a"), oc("Notification", 2, "ses_a", { notificationType: "question" }), oc("Resume", 3, "ses_a")]));
    expect(s).toMatchObject({ state: "working" });
    expect(s.needs).toBeUndefined();
    s = only(run([oc("UserPromptSubmit", 1, "ses_a"), oc("Notification", 2, "ses_a", { notificationType: "agent_error", lastAssistantMessage: "error: overloaded" })]));
    expect(s).toMatchObject({ state: "needs_you", needs: "input", lastMessage: "error: overloaded" });
  });

  it("Resume does nothing to a session that is not waiting, and a stale one is ignored", () => {
    expect(only(run([oc("UserPromptSubmit", 1, "ses_a"), oc("Stop", 2, "ses_a"), oc("Resume", 3, "ses_a")])).state).toBe("idle");
    const s = only(run([oc("UserPromptSubmit", 1, "ses_a"), oc("Notification", 5, "ses_a", { notificationType: "permission_prompt", sentWindow: [5, 6] }), oc("Resume", 6, "ses_a", { sentWindow: [2, 3] })]));
    expect(s).toMatchObject({ state: "needs_you", needs: "permission" });
  });

  it("a mesh run window waits idle until OpenCode's first prompt creates the session", () => {
    counter = 0;
    let sessions = applyLaunch([], { pane: "%4", cwd: CWD, name: "repo", agent: "opencode" }, ctx(1)).sessions;
    const sid = (sessions[0] as Session).sid;
    sessions = applyLaunchScreen(sessions, sid, "Ask anything…", ctx(2)).sessions;
    expect(sessions[0]).toMatchObject({ agent: "opencode", launching: true, state: "idle" });
    sessions = applyHook(sessions, oc("SessionStart", 3, "ses_a", { pane: "%4" }), ctx(3)).sessions;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ sid, agent: "opencode", name: "repo", state: "idle", claudeSessionIds: ["ses_a"] });
    expect(sessions[0]?.launching).toBeUndefined();
  });
});

// RL-8 AC-07: a run's `print` session keeps its kind when the reconciler reports the same process
// (`claude agents` lists a `-p` process as `interactive`). Written from docs/specs/RL-8.md only.
describe("RL-8 AC-07 print kind", () => {
  const S = "c-run";
  /** A hook-made session for pid 500 and Claude session S, with `kind` set (as the daemon registers a run's session). */
  const sessionOf = (kind: Session["kind"], extra: Partial<Session> = {}): Session => ({ ...only(run([hook("SessionStart", 1, { pid: 500, claudeSessionId: S })])), kind, ...extra });
  const entry = (extra: Partial<AgentEntry> = {}): AgentEntry => ({ kind: "interactive", pid: 500, cwd: CWD, sessionId: S, status: "busy", ...extra });

  it("test_AC07_same_pid_keeps_print", () => {
    const [p] = applyObservation([sessionOf("print")], [entry()], ctx(5)).sessions;
    // The same entry applied to a non-print twin: what every other field becomes.
    const [twin] = applyObservation([sessionOf("unknown")], [entry()], ctx(5)).sessions;
    expect(p?.kind).toBe("print");
    expect(twin?.kind).toBe("interactive");
    expect(p?.seenByReconciler).toBe(true);
    expect(p?.state).toBe(twin?.state);
    expect(p?.observed).toStrictEqual(twin?.observed);
    expect({ ...p, kind: "x" }).toStrictEqual({ ...twin, kind: "x" });
  });

  it("test_AC07_other_pid_takes_entry_kind", () => {
    const ended = sessionOf("print", { state: "ended", endedAt: 3, endedReason: "run finished" });
    const out = applyObservation([ended], [entry({ pid: 600 })], ctx(5)).sessions;
    const at600 = out.filter((s) => s.pid === 600);
    // Control: the entry was applied (a session for pid 600 exists).
    expect(at600, JSON.stringify(out)).toHaveLength(1);
    expect(at600[0]?.kind).toBe("interactive");
    expect(out.filter((s) => s.pid === 600 && s.kind === "print")).toStrictEqual([]);
  });

  it("test_AC07_non_print_takes_entry_kind", () => {
    const [s] = applyObservation([sessionOf("unknown")], [entry()], ctx(5)).sessions;
    expect(s?.kind).toBe("interactive");
    expect(s?.seenByReconciler).toBe(true);
  });
});

describe("RL-37: suspended processes and duplicate records", () => {
  const entry = (extra: Partial<AgentEntry> = {}): AgentEntry => ({ kind: "interactive", pid: 100, sessionId: "c1", status: "idle", ...extra });

  it("a Claude stopped by job control is marked suspended, and running again clears it", () => {
    let sessions = run([hook("SessionStart", 1, { pane: "%1" })]);
    sessions = applyObservation(sessions, [entry()], ctx(2), undefined, new Map([[100, true]])).sessions;
    expect(only(sessions)).toMatchObject({ suspended: true, state: "idle", pane: "%1" });
    // Unknown (no /proc): the flag stays.
    sessions = applyObservation(sessions, [entry()], ctx(3)).sessions;
    expect(only(sessions).suspended).toBe(true);
    sessions = applyObservation(sessions, [entry()], ctx(4), undefined, new Map([[100, false]])).sessions;
    expect(only(sessions).suspended).toBeUndefined();
  });

  it("a hook from the session clears the flag (fg)", () => {
    let sessions = run([hook("SessionStart", 1)]);
    sessions = applyObservation(sessions, [entry()], ctx(2), undefined, new Map([[100, true]])).sessions;
    sessions = applyHook(sessions, hook("UserPromptSubmit", 3), ctx(3)).sessions;
    expect(only(sessions).suspended).toBeUndefined();
  });

  it("findSession prefers a running session to a suspended one of the same name", () => {
    let sessions = run([hook("SessionStart", 1, { pid: 100, claudeSessionId: "old", pane: "%1" }), hook("SessionStart", 2, { pid: 200, claudeSessionId: "new", pane: "%1" })]);
    sessions = sessions.map((s) => ({ ...s, name: "twin" }));
    sessions = applyObservation(sessions, [entry({ pid: 100, sessionId: "old" }), entry({ pid: 200, sessionId: "new" })], ctx(3), undefined, new Map([[100, true], [200, false]])).sessions;
    expect(findSession(sessions, "twin")?.pid).toBe(200);
  });

  /** Two live records of pid 100: the first (seen by the reconciler) and a later one a hook made. */
  function twoRecords(): Session[] {
    let sessions = run([hook("SessionStart", 1, { claudeSessionId: "c0", cwd: "/work/repo/.claude/worktrees/x" })]);
    sessions = applyObservation(sessions, [entry({ sessionId: "c0" })], ctx(2)).sessions;
    sessions = sessions.map((s) => ({ ...s, name: "kit (develop)" }));
    // A hook with a new id from another folder: bind finds no live record of pid 100 in that folder.
    sessions = applyHook(sessions, hook("SessionStart", 3, { claudeSessionId: "c1" }), ctx(3)).sessions;
    expect(sessions.filter((s) => s.state !== "ended")).toHaveLength(2);
    return sessions;
  }

  it("two live records of one listed process merge into the one the reconciler saw", () => {
    const sessions = applyObservation(twoRecords(), [entry({ sessionId: "c1" })], ctx(4)).sessions;
    const live = sessions.filter((s) => s.state !== "ended");
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ sid: "sid-1", name: "kit (develop)", pid: 100 });
    expect(live[0]?.claudeSessionIds).toEqual(expect.arrayContaining(["c0", "c1"]));
    const dup = sessions.find((s) => s.sid === "sid-2") as Session;
    expect(dup).toMatchObject({ state: "ended", endedReason: DUPLICATE_REASON });
    expect(isHidden(dup)).toBe(true);
    // Its hooks then go to the survivor.
    const next = applyHook(sessions, hook("UserPromptSubmit", 5, { claudeSessionId: "c1" }), ctx(5)).sessions;
    expect(next.filter((s) => s.state !== "ended").map((s) => [s.sid, s.state])).toEqual([["sid-1", "working"]]);
  });

  it("the record holding a step survives and keeps it", () => {
    const sessions = twoRecords().map((s) => (s.sid === "sid-2" ? { ...s, step: "G1.a" } : s));
    const live = applyObservation(sessions, [entry({ sessionId: "c1" })], ctx(4)).sessions.filter((s) => s.state !== "ended");
    expect(live.map((s) => [s.sid, s.step, s.name])).toEqual([["sid-2", "G1.a", "kit (develop)"]]);
  });

  it("RL-37 r1 M1: the merged record loses its ids, so a later resume revives the survivor", () => {
    let sessions = applyObservation(twoRecords(), [entry({ sessionId: "c1" })], ctx(4)).sessions;
    expect(sessions.find((s) => s.sid === "sid-2")?.claudeSessionIds).toEqual([]);
    // The process exits, then the person resumes c1 in a new process.
    sessions = applyObservation(sessions, [], ctx(5)).sessions;
    sessions = applyHook(sessions, hook("SessionStart", 6, { claudeSessionId: "c1", pid: 300 }), ctx(6)).sessions;
    const live = sessions.filter((s) => s.state !== "ended");
    expect(live.map((s) => [s.sid, s.name])).toEqual([["sid-1", "kit (develop)"]]);
  });

  it("RL-37 r1 M2: two records holding the same step are not merged", () => {
    const sessions = twoRecords().map((s) => ({ ...s, step: "G1.a" }));
    expect(applyObservation(sessions, [entry({ sessionId: "c1" })], ctx(4)).sessions.filter((s) => s.state !== "ended")).toHaveLength(2);
  });

  it("RL-37 r1 N5: an ended session is no longer suspended", () => {
    let sessions = run([hook("SessionStart", 1)]);
    sessions = applyObservation(sessions, [entry()], ctx(2), undefined, new Map([[100, true]])).sessions;
    sessions = applyObservation(sessions, [], ctx(3)).sessions;
    expect(only(sessions)).toMatchObject({ state: "ended" });
    expect(only(sessions).suspended).toBeUndefined();
  });

  it("records holding different steps are not merged", () => {
    const sessions = twoRecords().map((s) => ({ ...s, step: s.sid === "sid-1" ? "G1.a" : "G2.b" }));
    expect(applyObservation(sessions, [entry({ sessionId: "c1" })], ctx(4)).sessions.filter((s) => s.state !== "ended")).toHaveLength(2);
  });

  it("an OpenCode server's sessions share a pid and are never merged", () => {
    const oc = (at: number, id: string): HookEvent => ({ kind: "SessionStart", at, claudeSessionId: id, cwd: CWD, pid: 500, agent: "opencode" });
    const sessions = run([oc(1, "ses_a"), oc(2, "ses_b")]);
    expect(applyObservation(sessions, [entry({ pid: 500, sessionId: undefined })], ctx(3)).sessions.filter((s) => s.agent === "opencode" && s.state !== "ended")).toHaveLength(2);
  });
});

// RL-45 AC-21 (docs/specs/RL-45.md REQ-AS-10, REQ-AS-7): `findSession("aide")` and the `Stop` rule of
// a session with `role: "aide"`. The role is set on a copy here (only the daemon sets it).
describe("RL-45 AC-21 the role session", () => {
  const withRole = (s: Session): Session => ({ ...s, role: "aide" }) as Session;

  it("test_AC21_findSession_aide_returns_the_role_session_first", () => {
    counter = 0;
    let sessions: Session[] = [];
    for (const [pid, id, cwd] of [
      [101, "c-named", "/work/one"],
      [102, "c-repo", "/work/aide"],
      [103, "c-role", "/srv/aide-home"],
    ] as const) {
      sessions = applyHook(sessions, hook("SessionStart", pid, { pid, claudeSessionId: id, cwd }), ctx(pid)).sessions;
    }
    const [named, inRepo, role] = sessions as [Session, Session, Session];
    sessions = [{ ...named, name: "aide" }, { ...inRepo, repo: { id: "git.example.com/org/aide", name: "aide" } }, withRole(role)];
    expect(findSession(sessions, "aide")?.sid).toBe(role.sid);
    expect(findSession(sessions, "AIDE")?.sid).toBe(role.sid);
    // Control: with no live role session the selector matches as before.
    const noRole = sessions.map((s) => (s.sid === role.sid ? { ...s, state: "ended" as const } : s));
    expect(findSession(noRole, "aide")?.sid).not.toBe(role.sid);
  });

  it("test_AC21_stop_with_a_question_leaves_the_aide_idle", () => {
    counter = 0;
    let sessions = applyHook([], hook("SessionStart", 1, { source: "startup" }), ctx(1)).sessions;
    sessions = applyHook(sessions, hook("UserPromptSubmit", 2), ctx(2)).sessions;
    const control = applyHook(sessions, hook("Stop", 3, { lastAssistantMessage: "Red or blue?" }), ctx(3)).sessions;
    expect(only(control)).toMatchObject({ state: "needs_you", needs: "question" });
    const aide = applyHook(sessions.map(withRole), hook("Stop", 3, { lastAssistantMessage: "Red or blue?" }), ctx(3)).sessions;
    expect(only(aide).state).toBe("idle");
    expect((only(aide) as Session & { role?: string }).role).toBe("aide");
  });
});
