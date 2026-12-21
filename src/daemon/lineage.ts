// RL-62 WP2 (plan docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md §3.7, WP0 findings in §2.6):
// link a session to the session that started it (a `claude -p` run from another session's Bash tool),
// and count the Task subagents a session runs now. Pure, apart from `nodeLineageFs`; the daemon passes
// the file access, the sessions and the clock.
//
// Two steps (C-1). On a session's first hook, while its process surely runs, the daemon reads
// `/proc/<pid>/environ` (CLAUDE_CODE_SESSION_ID, CLAUDE_PID: the values it was started with, the
// parent's) and the ppid chain, and stores them raw as `lineageHints`. The sweep resolves the stored
// hints against the sessions known then and reads the transcript head for a `derived-from` record.

import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import type { AgentRun, LineageHints, ParentVia, Session, SessionSubagents } from "../protocol/index.ts";

/** File access for the lineage reads (tests inject a fake /proc and transcripts). */
export interface LineageFs {
  /** `/proc/<pid>/<file>` as raw text (NUL separators kept), or undefined (no /proc, gone, no permission). */
  proc(pid: number, file: "environ" | "stat" | "cmdline"): string | undefined;
  /** The first `bytes` of a file as UTF-8, or undefined when it cannot be read. */
  head(path: string, bytes: number): string | undefined;
}

/**
 * The real file access (Linux /proc; elsewhere `proc` gives undefined and only the transcript links). By
 * choice there is no `ps -o ppid=` fallback (plan §3.7): on macOS a child links by its transcript's
 * `derived-from` alone, always as `transcript` (review r1 N-6).
 */
export function nodeLineageFs(procRoot = "/proc"): LineageFs {
  return {
    proc(pid, file) {
      try {
        return readFileSync(`${procRoot}/${pid}/${file}`, "latin1");
      } catch {
        return undefined;
      }
    },
    head(path, bytes) {
      let fd: number | undefined;
      try {
        fd = openSync(path, "r");
        const buf = new Uint8Array(bytes);
        const n = readSync(fd, buf, 0, bytes, 0);
        return new TextDecoder().decode(buf.subarray(0, n));
      } catch {
        return undefined;
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
    },
  };
}

/** The ppid chain is read at most this far (plan §3.7). */
export const ANCESTORS_MAX = 10;
/** The transcript head: the first 20 records or 64 KB, whichever comes first (C-1, C-12). */
export const HEAD_RECORDS = 20;
export const HEAD_BYTES = 64 * 1024;
/** Task subagents count as running for at most 6 h after they started (a lost SubagentStop, REQ-62-24). */
export const SUBAGENT_MAX_MS = 6 * 60 * 60_000;

/**
 * pid and ppid of a `/proc/<pid>/stat` line. The comm is in parentheses and may hold spaces or
 * parentheses (`tmux: server`), so the fields are split after the **last** `)` (WP0 finding 5).
 */
export function parseStat(text: string | undefined): { pid: number; ppid: number } | undefined {
  if (!text) return undefined;
  const close = text.lastIndexOf(")");
  if (close < 0) return undefined;
  const pid = Number.parseInt(text.slice(0, text.indexOf(" ")), 10);
  // After ") ": state, ppid, …
  const rest = text.slice(close + 2).trim().split(/\s+/);
  const ppid = Number(rest[1]);
  if (!Number.isInteger(pid) || !Number.isInteger(ppid)) return undefined;
  return { pid, ppid };
}

/** NUL-separated `KEY=value` pairs. */
export function parseEnviron(text: string): Map<string, string> {
  const env = new Map<string, string>();
  for (const kv of text.split("\0")) {
    const i = kv.indexOf("=");
    if (i > 0) env.set(kv.slice(0, i), kv.slice(i + 1));
  }
  return env;
}

/** A `claude -p` / `--print` command line (NUL-separated argv; argv[0] skipped). */
export function isPrintCmdline(text: string): boolean {
  return text
    .split("\0")
    .slice(1)
    .some((a) => a === "-p" || a === "--print");
}

const positiveInt = (v: string | undefined): number | undefined => (v !== undefined && /^[1-9][0-9]*$/.test(v) ? Number(v) : undefined);

/** What the first hook's read found: the hints, and whether the command line has `-p` (unknown: undefined). */
export interface FirstHookRead {
  hints: LineageHints;
  print: boolean | undefined;
}

/**
 * REQ-62-20, 37: read a live process's lineage signals: its environment's `CLAUDE_CODE_SESSION_ID` and
 * `CLAUDE_PID`, and its ppid chain (nearest first, at most 10, pid 1 and 0 left out). Never the
 * inherited `CLAUDE_CODE_ENTRYPOINT` (WP0 finding 3). Undefined when nothing could be read (no /proc,
 * the process is gone, another user's process). `stopAt`: a pid the chain does not go past (the
 * daemon's own: its headless runs are its children, not those of the session that started the daemon).
 */
export function readHints(pid: number, fs: LineageFs, stopAt?: number): FirstHookRead | undefined {
  const environ = fs.proc(pid, "environ");
  const ancestors: number[] = [];
  let stat = parseStat(fs.proc(pid, "stat"));
  const statRead = stat !== undefined;
  const seen = new Set<number>([pid]);
  while (stat && stat.ppid > 1 && stat.ppid !== stopAt && ancestors.length < ANCESTORS_MAX && !seen.has(stat.ppid)) {
    ancestors.push(stat.ppid);
    seen.add(stat.ppid);
    stat = parseStat(fs.proc(stat.ppid, "stat"));
  }
  if (environ === undefined && !statRead) return undefined;
  const env = environ !== undefined ? parseEnviron(environ) : new Map<string, string>();
  const hints: LineageHints = { ancestors };
  const id = env.get("CLAUDE_CODE_SESSION_ID");
  if (id) hints.claudeSessionId = id;
  const claudePid = positiveInt(env.get("CLAUDE_PID"));
  if (claudePid !== undefined && claudePid !== pid) hints.claudePid = claudePid;
  const cmdline = fs.proc(pid, "cmdline");
  return { hints, print: cmdline !== undefined && cmdline.length > 0 ? isPrintCmdline(cmdline) : undefined };
}

/** What a transcript head says about lineage and kind. */
export interface TranscriptHead {
  /** The Claude session id of the session that started this one (`derived-from`, `via: subprocess`). */
  parentClaudeId?: string;
  /** The `entrypoint` of the first record that has one (`sdk-cli` for `claude -p`, `cli` interactive). */
  entrypoint?: string;
  /** Complete records read (at most HEAD_RECORDS). */
  records: number;
}

/**
 * REQ-62-20: the first 20 records of a transcript head. A link comes only from a `derived-from` entry
 * with `type: claude_code_session`, `via: "subprocess"` and `started` equal to the record's own
 * `sessionId`, naming another session (WP0 finding 2: `clear`, `compact`, `resume`, `fork` and a
 * fork's copied entry are ignored). Unknown record versions and bad lines are skipped.
 */
export function parseTranscriptHead(text: string, bytes = HEAD_BYTES): TranscriptHead {
  const lines = text.split("\n");
  // A head cut at the byte limit ends in a partial line.
  if (text.length >= bytes && !text.endsWith("\n")) lines.pop();
  const out: TranscriptHead = { records: 0 };
  for (const line of lines) {
    if (out.records >= HEAD_RECORDS) break;
    if (!line.trim()) continue;
    let r: unknown;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    out.records += 1;
    if (typeof r !== "object" || r === null) continue;
    const rec = r as Record<string, unknown>;
    if (out.entrypoint === undefined && typeof rec.entrypoint === "string") out.entrypoint = rec.entrypoint;
    if (out.parentClaudeId !== undefined || rec.type !== "derived-from" || rec.v !== 1 || typeof rec.sessionId !== "string" || !Array.isArray(rec.sessions)) continue;
    for (const e of rec.sessions as unknown[]) {
      if (typeof e !== "object" || e === null) continue;
      const x = e as Record<string, unknown>;
      if (x.type === "claude_code_session" && x.via === "subprocess" && x.started === rec.sessionId && typeof x.id === "string" && x.id !== rec.sessionId) {
        out.parentClaudeId = x.id;
        break;
      }
    }
  }
  return out;
}

/** A found link. */
export interface Link {
  parent: string;
  via: ParentVia;
}

/** The parent was live when the child started (C-5). */
function liveAt(p: Session, at: number, now: number): boolean {
  return p.startedAt <= at && at <= (p.endedAt ?? now);
}

/** `p` is `child` or one of its descendants (a link to it would make a cycle). */
function descends(p: Session, child: Session, bySid: ReadonlyMap<string, Session>): boolean {
  let cur: Session | undefined = p;
  for (let i = 0; cur && i < 50; i++) {
    if (cur.sid === child.sid) return true;
    cur = cur.parent !== undefined ? bySid.get(cur.parent) : undefined;
  }
  return false;
}

/**
 * REQ-62-20, 37, 38: the parent of `child` from its stored hints and, when given, the parent Claude
 * session id its transcript names. In order:
 * - `ppid`: the nearest ancestor pid that is the pid of a session live when the child started (a live
 *   session first; the sweep resolves stored hints long after, when the pids may have been reused);
 * - `environ`: the session whose Claude session id is `CLAUDE_CODE_SESSION_ID`, else whose pid is
 *   `CLAUDE_PID`;
 * - `transcript`: the session whose Claude session id the `derived-from` record names.
 * In practice an environ link is always `environ-unverified`: a parent the chain holds is found by
 * `ppid` first (review r1 N-7); `environ` stays in the enum for older stored values and the tests.
 * An environ or transcript link needs the parent live when the child started; it is `-unverified`
 * when the child's ppid chain was read and does not hold the parent (a tmux server started from a Bash
 * tool passes the same environment on). Never the child itself, a placeholder, an OpenCode session or
 * one of the child's descendants.
 */
export function resolveParent(child: Session, sessions: readonly Session[], now: number, transcriptParent?: string): Link | undefined {
  const bySid = new Map(sessions.map((s) => [s.sid, s]));
  const candidates = sessions.filter((p) => p.sid !== child.sid && p.agent !== "opencode" && !p.launching && p.endedReason !== "duplicate" && p.endedReason !== "started" && !descends(p, child, bySid));
  const hints = child.lineageHints;
  const ancestors = hints?.ancestors ?? [];
  for (const pid of ancestors) {
    // Only an owner that was live when the child started, or, while the child still runs (its chain is
    // live, so the pid is the same process), a live owner the daemon recorded after it. Once the child
    // has ended, the pids of its chain are free, and a later session with one of them is not its parent
    // (pid reuse; review r1 M-1).
    const childLive = child.state !== "ended";
    const owners = candidates.filter((p) => p.pid === pid && (liveAt(p, child.startedAt, now) || (childLive && p.state !== "ended")));
    const p = owners.find((x) => x.state !== "ended") ?? owners.at(-1);
    if (p) return { parent: p.sid, via: "ppid" };
  }
  const confirmed = (p: Session) => hints === undefined || (p.pid !== undefined && ancestors.includes(p.pid)) || (hints.claudePid !== undefined && hints.claudePid === p.pid && ancestors.includes(hints.claudePid));
  const pick = (match: (p: Session) => boolean) => candidates.filter((p) => match(p) && liveAt(p, child.startedAt, now)).at(-1);
  if (hints?.claudeSessionId !== undefined || hints?.claudePid !== undefined) {
    const id = hints.claudeSessionId;
    const p = (id !== undefined ? pick((x) => x.claudeSessionIds.includes(id)) : undefined) ?? (hints.claudePid !== undefined ? pick((x) => x.pid === hints.claudePid) : undefined);
    if (p) return { parent: p.sid, via: confirmed(p) ? "environ" : "environ-unverified" };
  }
  if (transcriptParent !== undefined && !child.claudeSessionIds.includes(transcriptParent)) {
    const p = pick((x) => x.claudeSessionIds.includes(transcriptParent));
    if (p) return { parent: p.sid, via: confirmed(p) ? "transcript" : "transcript-unverified" };
  }
  return undefined;
}

/**
 * REQ-62-24: the Task subagents each session runs now, from the `AgentRun` store: runs of that session
 * (by sid, else by Claude session id) with a `startedAt` within 6 h and no `finishedAt`; none for an
 * ended session. `types` are the runs' `agent_type` (role), oldest first, repeats kept.
 */
export function runningSubagents(runs: readonly AgentRun[], sessions: readonly Session[], now: number): Map<string, SessionSubagents> {
  const byClaudeId = new Map<string, Session>();
  for (const s of sessions) for (const id of s.claudeSessionIds) if (!byClaudeId.has(id) || s.state !== "ended") byClaudeId.set(id, s);
  const bySid = new Map(sessions.map((s) => [s.sid, s]));
  const open = new Map<string, AgentRun[]>();
  for (const r of runs) {
    if (r.startedAt === undefined || r.finishedAt !== undefined || now - r.startedAt > SUBAGENT_MAX_MS) continue;
    const s = (r.sid !== undefined ? bySid.get(r.sid) : undefined) ?? byClaudeId.get(r.claudeSessionId);
    if (!s || s.state === "ended") continue;
    const list = open.get(s.sid) ?? [];
    if (!list.some((x) => x.agentId === r.agentId)) list.push(r);
    open.set(s.sid, list);
  }
  const out = new Map<string, SessionSubagents>();
  for (const [sid, list] of open) {
    list.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
    out.set(sid, { running: list.length, types: list.map((r) => r.role) });
  }
  return out;
}
