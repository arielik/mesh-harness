// RL-62 WP2 (plan docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md §3.7, §8): the pure lineage
// reads, on the WP0 fixtures (test/fixtures/claude/lineage, README there).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentRun, Session } from "../protocol/index.ts";
import { HEAD_RECORDS, isPrintCmdline, parseStat, parseTranscriptHead, readHints, resolveParent, runningSubagents, SUBAGENT_MAX_MS, type LineageFs } from "./lineage.ts";

const FIX = join(import.meta.dirname, "..", "..", "test", "fixtures", "claude", "lineage");
const text = (name: string) => readFileSync(join(FIX, name), "utf8");

/** A fake /proc from a fixture tree (`proc/<case>/<pid>/<file>`), with optional overrides. */
export function fixtureProc(tree: string, over: Record<string, string> = {}): LineageFs {
  return {
    proc(pid, file) {
      const k = `${pid}/${file}`;
      if (k in over) return over[k];
      try {
        return readFileSync(join(FIX, "proc", tree, String(pid), file), "latin1");
      } catch {
        return undefined;
      }
    },
    head: () => undefined,
  };
}

const PARENT_ID = "11111111-1111-4111-8111-111111111111";
const T0 = 1_800_000_000_000;

function session(sid: string, o: Partial<Session> = {}): Session {
  return { sid, claudeSessionIds: [], cwd: "/w", kind: "interactive", state: "idle", quiet: false, startedAt: T0, lastEventAt: T0, turns: 0, humanPrompts: 0, seenByReconciler: false, ...o };
}

describe("RL-62 REQ-62-20 /proc reads", () => {
  it("parseStat splits after the last ')' (comm 'tmux: server' has a space)", () => {
    expect(parseStat(text("proc/tmux-server/5000/stat"))).toEqual({ pid: 5000, ppid: 1 });
    expect(parseStat("77 (a) b) (c) S 12 77 77 0")).toEqual({ pid: 77, ppid: 12 });
    expect(parseStat("garbage")).toBeUndefined();
    expect(parseStat(undefined)).toBeUndefined();
  });

  it("bash-child: the parent's session id from environ, the chain up to the tmux server (no pid 1)", () => {
    const r = readHints(4103, fixtureProc("bash-child"));
    expect(r?.hints).toEqual({ claudeSessionId: PARENT_ID, claudePid: 4000, ancestors: [4102, 4101, 4000, 3990, 3000] });
    // REQ-62-23: the child's own command line, never the inherited CLAUDE_CODE_ENTRYPOINT=cli.
    expect(r?.print).toBe(true);
  });

  it("CLAUDE_PID is kept only when it is a positive number other than the pid itself", () => {
    const env = text("proc/bash-child/4103/environ");
    expect(readHints(4103, fixtureProc("bash-child", { "4103/environ": env.replace("CLAUDE_PID=4000", "CLAUDE_PID=x1") }))?.hints.claudePid).toBeUndefined();
    expect(readHints(4103, fixtureProc("bash-child", { "4103/environ": env.replace("CLAUDE_PID=4000", "CLAUDE_PID=4103") }))?.hints.claudePid).toBeUndefined();
  });

  it("tmux-server: environ names the parent, the chain never reaches it", () => {
    const r = readHints(5003, fixtureProc("tmux-server"));
    expect(r?.hints).toEqual({ claudeSessionId: PARENT_ID, claudePid: 4000, ancestors: [5002, 5001, 5000] });
  });

  it("stops at ten steps, at a loop and at stopAt; nothing readable gives undefined", () => {
    const over: Record<string, string> = {};
    for (let p = 100; p < 130; p++) over[`${p}/stat`] = `${p} (sh) S ${p + 1} 0 0`;
    expect(readHints(100, fixtureProc("none", over))?.hints.ancestors).toHaveLength(10);
    expect(readHints(100, fixtureProc("none", over), 103)?.hints.ancestors).toEqual([101, 102]);
    expect(readHints(200, fixtureProc("none", { "200/stat": "200 (a) S 201", "201/stat": "201 (b) S 200" }))?.hints.ancestors).toEqual([201]);
    expect(readHints(9999, fixtureProc("none"))).toBeUndefined();
  });

  it("isPrintCmdline looks past argv[0]", () => {
    expect(isPrintCmdline("claude\0-p\0hi\0")).toBe(true);
    expect(isPrintCmdline("claude\0--print\0")).toBe(true);
    expect(isPrintCmdline("claude\0--resume\0x\0")).toBe(false);
    expect(isPrintCmdline(text("proc/bash-child/4000/cmdline"))).toBe(false);
  });
});

describe("RL-62 REQ-62-20, 23 transcript heads (WP0 finding 2)", () => {
  it("a 2.1.353 child: derived-from at line 2, entrypoint sdk-cli", () => {
    expect(parseTranscriptHead(text("print-subprocess-2.1.353.head.jsonl"))).toMatchObject({ parentClaudeId: PARENT_ID, entrypoint: "sdk-cli" });
  });

  it("a 2.1.238 child: no derived-from, entrypoint sdk-cli", () => {
    const h = parseTranscriptHead(text("print-2.1.238.head.jsonl"));
    expect(h.parentClaudeId).toBeUndefined();
    expect(h.entrypoint).toBe("sdk-cli");
  });

  it("a fork links by its own subprocess entry, not the copied one", () => {
    expect(parseTranscriptHead(text("print-fork-session-2.1.353.head.jsonl")).parentClaudeId).toBe(PARENT_ID);
    const copiedOnly = JSON.stringify({ type: "derived-from", v: 1, sessionId: "c", sessions: [{ type: "claude_code_session", id: "p", via: "subprocess", started: "other" }, { type: "claude_code_session", id: "o", via: "fork" }] });
    expect(parseTranscriptHead(`${copiedOnly}\n`).parentClaudeId).toBeUndefined();
  });

  it("the tmux case and a -p --resume name the parent too", () => {
    expect(parseTranscriptHead(text("print-tmux-server-2.1.353.head.jsonl")).parentClaudeId).toBe(PARENT_ID);
    expect(parseTranscriptHead(text("print-resume-2.1.353.derived-from.jsonl")).parentClaudeId).toBe(PARENT_ID);
  });

  it("clear, compact and resume (naming itself) are not sub-sessions; an unknown v is ignored", () => {
    expect(parseTranscriptHead(text("interactive-clear-compact.derived-from.jsonl")).parentClaudeId).toBeUndefined();
    expect(parseTranscriptHead(text("interactive-resume-self.derived-from.jsonl")).parentClaudeId).toBeUndefined();
    const self = JSON.stringify({ type: "derived-from", v: 1, sessionId: "c", sessions: [{ type: "claude_code_session", id: "c", via: "subprocess", started: "c" }] });
    expect(parseTranscriptHead(`${self}\n`).parentClaudeId).toBeUndefined();
    const v2 = JSON.stringify({ type: "derived-from", v: 2, sessionId: "c", sessions: [{ type: "claude_code_session", id: "p", via: "subprocess", started: "c" }] });
    expect(parseTranscriptHead(`${v2}\n`).parentClaudeId).toBeUndefined();
  });

  it("reads at most 20 records and drops a cut last line", () => {
    const late = JSON.stringify({ type: "derived-from", v: 1, sessionId: "c", sessions: [{ type: "claude_code_session", id: "p", via: "subprocess", started: "c" }] });
    const lines = [...Array.from({ length: HEAD_RECORDS }, (_, i) => JSON.stringify({ type: "x", i })), late];
    const h = parseTranscriptHead(`${lines.join("\n")}\n`);
    expect(h).toEqual({ records: HEAD_RECORDS });
    expect(parseTranscriptHead('{"type":"x"}\n{"type":"derived-fr', 30).records).toBe(1);
  });
});

describe("RL-62 REQ-62-20, 37, 38 resolveParent", () => {
  const parent = session("P", { pid: 4000, claudeSessionIds: [PARENT_ID], startedAt: T0 - 60_000 });
  const hintsOf = (tree: string, pid: number) => readHints(pid, fixtureProc(tree))?.hints;

  it("ppid: the chain holds the parent's pid (REQ-62-37, no derived-from needed)", () => {
    const child = session("C", { pid: 4103, lineageHints: hintsOf("bash-child", 4103) });
    expect(resolveParent(child, [parent, child], T0)).toEqual({ parent: "P", via: "ppid" });
    // The parent ended since: the stored hints still link (a pid is live by definition at the read).
    const ended = { ...parent, state: "ended" as const, endedAt: T0 + 5_000 };
    expect(resolveParent(child, [ended, child], T0 + 60_000)).toEqual({ parent: "P", via: "ppid" });
  });

  it("review r1 M-1: an ended child is not linked by ppid to a later session that reused a pid of its chain", () => {
    const a = session("A", { state: "ended", startedAt: 1000, endedAt: 2000, lineageHints: { ancestors: [4242, 900] } });
    const b = session("B", { pid: 4242, claudeSessionIds: ["b"], startedAt: 2000 + 3 * 3600_000 });
    expect(resolveParent(a, [a, b], b.startedAt + 60_000)).toBeUndefined();
    // An ended owner that started after the child is not its parent either.
    const bEnded = { ...b, state: "ended" as const, endedAt: b.startedAt + 1 };
    expect(resolveParent(a, [a, bEnded], b.startedAt + 60_000)).toBeUndefined();
    // The real parent, live when the child started, still links once both have ended.
    const p = session("P", { pid: 4242, claudeSessionIds: ["p"], state: "ended", startedAt: 500, endedAt: 2500 });
    expect(resolveParent(a, [a, p, b], b.startedAt + 60_000)).toEqual({ parent: "P", via: "ppid" });
    // A live child: a live owner recorded after it (a daemon restart) is its parent (the chain is live).
    const c = session("C", { startedAt: 1000, lineageHints: { ancestors: [4242] } });
    expect(resolveParent(c, [c, b], b.startedAt + 60_000)).toEqual({ parent: "B", via: "ppid" });
  });

  it("tmux server started in a Claude Bash tool: started while the parent lived → environ-unverified (REQ-62-38)", () => {
    const child = session("C", { pid: 5003, lineageHints: hintsOf("tmux-server", 5003) });
    expect(resolveParent(child, [parent, child], T0)).toEqual({ parent: "P", via: "environ-unverified" });
    // The transcript names the parent too: environ is read first.
    expect(resolveParent(child, [parent, child], T0, PARENT_ID)).toEqual({ parent: "P", via: "environ-unverified" });
  });

  it("tmux server: a session started there after the parent ended is not linked", () => {
    const ended = { ...parent, state: "ended" as const, endedAt: T0 - 1_000 };
    const child = session("C", { pid: 5003, lineageHints: hintsOf("tmux-server", 5003) });
    expect(resolveParent(child, [ended, child], T0, PARENT_ID)).toBeUndefined();
  });

  it("a pid in the chain links by ppid; a pid owner that ended before the child started does not", () => {
    const p = { ...parent, claudeSessionIds: ["other"], pid: undefined };
    const child = session("C", { lineageHints: { claudePid: 4000, ancestors: [4102, 4101, 4000] } });
    expect(resolveParent(child, [{ ...p, pid: 4000, sid: "Q" }, child], T0)).toEqual({ parent: "Q", via: "ppid" });
    const q = session("Q", { pid: 4000, claudeSessionIds: ["q"], startedAt: T0 - 1 });
    // The pid owner is ended and its window does not hold the child: no ppid; environ by pid, confirmed.
    const qEnded = { ...q, state: "ended" as const, startedAt: T0 - 10, endedAt: T0 - 5 };
    expect(resolveParent(child, [qEnded, child], T0)).toBeUndefined();
  });

  it("transcript: no hints (first seen after it ended) → transcript; hints that do not confirm → transcript-unverified", () => {
    const child = session("C", { state: "ended", endedAt: T0 + 30_000 });
    expect(resolveParent(child, [parent, child], T0 + 60_000, PARENT_ID)).toEqual({ parent: "P", via: "transcript" });
    const hinted = session("C", { lineageHints: { ancestors: [77, 78] } });
    expect(resolveParent(hinted, [parent, hinted], T0, PARENT_ID)).toEqual({ parent: "P", via: "transcript-unverified" });
  });

  it("never itself, never a cycle, never a placeholder or OpenCode session", () => {
    const self = session("C", { pid: 4000, claudeSessionIds: [PARENT_ID], lineageHints: { claudeSessionId: PARENT_ID, ancestors: [4000] } });
    expect(resolveParent(self, [self], T0, PARENT_ID)).toBeUndefined();
    // P is already C's child: C cannot become P's child.
    const c = session("C", { pid: 4103, claudeSessionIds: ["c"] });
    const p = { ...parent, parent: "C", parentVia: "ppid" as const };
    expect(resolveParent({ ...c, lineageHints: { ancestors: [4000] } }, [p, c], T0)).toBeUndefined();
    const child = session("C2", { lineageHints: { claudeSessionId: PARENT_ID, ancestors: [4000] } });
    expect(resolveParent(child, [{ ...parent, launching: true }, child], T0)).toBeUndefined();
    expect(resolveParent(child, [{ ...parent, agent: "opencode" }, child], T0)).toBeUndefined();
  });
});

describe("RL-62 REQ-62-24 runningSubagents", () => {
  const run = (o: Partial<AgentRun>): AgentRun => ({ agentId: "a", claudeSessionId: "c1", cwd: "/w", role: "Explore", ...o });
  it("started, not finished, within 6 h, session not ended; by sid or Claude session id", () => {
    const s1 = session("S1", { claudeSessionIds: ["c1"] });
    const s2 = session("S2", { claudeSessionIds: ["c2"], state: "ended", endedAt: T0 });
    const now = T0 + 1_000;
    const runs = [
      run({ agentId: "a1", sid: "S1", startedAt: T0 - 10 }),
      run({ agentId: "a2", startedAt: T0 - 5, role: "general-purpose" }),
      run({ agentId: "a3", sid: "S1", startedAt: T0 - 20, finishedAt: T0 }),
      run({ agentId: "a4", sid: "S1", startedAt: now - SUBAGENT_MAX_MS - 1 }),
      run({ agentId: "a5", sid: "S1" }),
      run({ agentId: "a6", claudeSessionId: "c2", startedAt: T0 }),
    ];
    const m = runningSubagents(runs, [s1, s2], now);
    expect(m.get("S1")).toEqual({ running: 2, types: ["Explore", "general-purpose"] });
    expect(m.has("S2")).toBe(false);
  });
});
