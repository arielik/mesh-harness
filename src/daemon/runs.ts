// RL-1: headless runs. An auto-accepted headless offer is never bound to a session: the daemon
// accepts it at the hub, writes a run file and starts `claude -p` in a fresh detached worktree (or
// queues it at maxSessions). `reconcile()` checks budgets and ends: a run that ended without an
// accepted mesh_done is closed as failed with a rendered transcript, a `propose-via-branch` run's
// commits are pushed to mesh/<slug>, and the telemetry goes to the hub. Run files survive the
// daemon: a restart adopts live runs and reaps dead ones (it never signals a process it cannot
// identify).

import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, appendFileSync } from "node:fs";
import { hostname } from "node:os";
import { basename, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { HeadlessRunner } from "../claude/index.ts";
import { installPushGuard } from "./push-guard.ts";
import { activityFromStream, agentFileHash, builtinProfile, HEADLESS_ENV_UNSET, headlessArgv, headlessPrompt, parseAgentFile, profileRunEnv, profileSha256, redactSecrets, renderTail, runApiFailure, stepSlug, telemetryFromStream, usageLimitOf, withRunFloor } from "../core/index.ts";
import {
  AgentDef,
  MESH_TOOL_RULES,
  ProfileSettings,
  ProfileSnapshot,
  COMMIT_RE,
  RunFile,
  writeFileAtomic,
  type InboxMessage,
  type RunExit,
  type RunTelemetry,
  type Session,
  type Step,
  type StepView,
  type StoredArtifact,
  type DoneResult,
  type Repo,
  type CatalogDefView,
  type ActivityEntry,
  type RunActivityView,
} from "../protocol/index.ts";
import { headCommit, remoteNameForCwd } from "./git.ts";
import { HubRpcError, type HubLink } from "./hub-link.ts";
import { CheckoutUpdater, checkStale, type CheckoutChoice, type StaleCheckout } from "./repos.ts";

export interface RunsDeps {
  runner: HeadlessRunner;
  runsDir: string;
  claudeBin: string;
  /** The absolute command that starts this mesh (`mcp.json` runs `<command> mcp`). */
  meshCommand: readonly string[];
  workspaceRoots(): readonly string[];
  /** RL-52: the chosen checkout of a repo on this machine (the daemon's ranked chooser). */
  findCheckout(repo: string): Promise<CheckoutChoice | undefined>;
  /** RL-52: the `staleCheckout` key of daemon.json, with its defaults. */
  staleCheckout(): StaleCheckout;
  /** RL-55 REQ-FU-6: a checkout line that repeats is logged once (absent: `log`). */
  logChoice?(key: string, line: string): void;
  link(): HubLink | undefined;
  /** This machine's id at the hub. */
  machineId(): string | undefined;
  /** Literals redacted from transcripts (the daemon key, the hub token). */
  secrets(): string[];
  /** The live count for maxSessions (sessions, pending launches, runs whose session is not seen yet). */
  liveCount(): number;
  maxSessions(): number | undefined;
  /** RL-24: the hub's last sync reply says the fleet is paused (no queued run starts). */
  fleetPaused?(): boolean;
  /** RL-33: a mesh upgrade holds the lock: no run starts, queued or newly offered (it stays queued). */
  upgradeHeld?(): boolean;
  /** Paths of the calls queued while the hub was offline. */
  pendingCallPaths(): string[];
  sessions(): readonly Session[];
  /** The repo of a folder (its name names the agent: `<repo name>/<agent>`). */
  repoForCwd(cwd: string): Repo | undefined;
  /**
   * RL-7: make a running run's session exist and hold its step (no hook needed): reuse or create the
   * session of `claudeSessionId` (or bind the live session `sid`), and bind the step at the hub once
   * per (sid, step). Returns the session's sid.
   */
  registerRunSession(r: { runId: string; claudeSessionId: string; pid: number; cwd: string; step: string; sid?: string | undefined }): Promise<string | undefined>;
  /** RL-7: end these live sessions (the run ended). */
  endRunSessions(sids: ReadonlySet<string>, reason: string): void;
  now(): number;
  log(line: string): void;
  /** RL-26: tell the machine's owner (a stopped run's end). */
  notify?(body: string): Promise<unknown>;
  /** RL-54: push the runs' activity to the hub (`runActivity` in daemon.json; absent: true). */
  runActivity?(): boolean;
  /** RL-65: the hub's features (its `/healthz`); undefined: not known. */
  hubFeatures?(): Promise<readonly string[] | undefined>;
}

/** RL-1: one `--agents` entry built from an agent file (tools plus the mesh tool rules). */
function agentsJsonEntry(text: string): Record<string, unknown> {
  const a = parseAgentFile(text);
  const tools = a.tools ? [...a.tools, ...MESH_TOOL_RULES.filter((r) => !a.tools?.includes(r))] : undefined;
  return { description: a.description ?? "", prompt: a.body.trim(), ...(tools ? { tools } : {}), ...(a.model ? { model: a.model } : {}) };
}

/**
 * RL-1: how long a run's `claude -p` may stay after its step's mesh_done was accepted (background
 * sub-agent notifications can wake it again) before the daemon ends it like a budget kill. The run
 * then finishes with its normal exit, never `killed_budget`.
 */
export const DONE_GRACE_MS = 60_000;

/** RL-54: a running run's activity is pushed at most this often. */
export const ACTIVITY_PUSH_MS = 5_000;
/** RL-54: at most this many pending entries are sent (the newest); the hub sees the seq gap. */
const ACTIVITY_KEEP = 500;
const ACTIVITY_BATCH = 100;
const ACTIVITY_BATCH_BYTES = 64 * 1024;
const ACTIVITY_CALLS = 5;
/** RL-54: a push answered with one of these is final for the run. */
const ACTIVITY_FINAL = [400, 403, 404, 409];

/** RL-54: `<runDir>/activity.json`: the stream offset read so far, the last seq sent, and why pushes stopped. */
interface ActivityState {
  offset: number;
  seq: number;
  stopped?: number;
}

export type OfferOutcome = { state: "delivered" | "failed"; method: string } | "retry";

/** Run-directory sidecar: what the offer said and which local sessions are the run's. */
interface RunMeta {
  offerId?: number | undefined;
  title?: string | undefined;
  agent?: string | undefined;
  /** RL-5: for a roster key (`agent` with `/`), the goal's pin the offer carried, or why there is none. */
  agentDef?: AgentDef | undefined;
  agentError?: string | undefined;
  /** Daemon session ids of the run's session (registered with the run's sessionId). */
  sids: string[];
  /** Why the run did not start, when it did not. */
  notStarted?: string | undefined;
  /** RL-7: a mesh_done of the run's step from one of its sessions was accepted (or queued offline). */
  doneAccepted?: boolean | undefined;
  /** RL-1: when that mesh_done was accepted (the grace period of DONE_GRACE_MS starts then). */
  doneAcceptedAt?: number | undefined;
}

/** Run-directory sidecar: progress of the run's hub calls, so a retry goes on where it stopped. */
interface RunEnd {
  startedDone?: boolean;
  decided?: "closed" | "own-round" | "none";
  round?: number;
  transcriptDone?: boolean;
  doneDone?: boolean;
  pushDone?: boolean;
  branch?: string;
  /** RL-13: the commit `push()` pushed; unset when nothing was pushed (the report then sends `baseCommit`). */
  pushedCommit?: string;
  finishedDone?: boolean;
  releaseDone?: boolean;
  /** RL-65: the run's usage limit as reported (`none`: not a usage-limit run, or a hub without `usage-hold`). */
  usage?: "none" | { resetsAt: number; held: boolean };
}

type CallResult<T> = { ok: true; value: T } | { ok: false; retry: boolean };

const readJsonFile = <T>(path: string, fallback: T): T => {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
};

/**
 * RL-8: the error of a failed git call: the last non-blank stderr line (git prints progress lines such
 * as `Preparing worktree …` first), or the exit code when stderr is blank.
 */
export function gitError(r: { code: number; stderr: string }): string {
  const lines = r.stderr.split("\n").map((l) => l.replace(/\r$/, "").trim()).filter((l) => l !== "");
  return lines.at(-1) ?? `git exited with code ${r.code}`;
}

export class HeadlessRuns {
  private readonly deps: RunsDeps;
  private runs = new Map<string, RunFile>();
  private busy = false;
  /** RL-8: runIds whose start is in progress in this process (a run is started at most once). */
  private starting = new Set<string>();
  /** The start in progress of each runId in `starting`, for a reconcile to wait on. */
  private starts = new Map<string, Promise<void>>();
  /** RL-54: when each run's activity was last sent (in this process). */
  private activityAt = new Map<string, number>();
  /** RL-65 Part A: the checkout updates before a run. */
  private readonly updater: CheckoutUpdater;
  /** RL-65 REQ-UH-4: no queued run starts before this time (`<runsDir>/usage-limit.json`). */
  private usageUntil: number | undefined;

  constructor(deps: RunsDeps) {
    this.deps = deps;
    this.updater = new CheckoutUpdater({
      git: (cwd, args, o) => deps.runner.git(cwd, args, o),
      remoteName: remoteNameForCwd,
      sessionIn: (dir) => deps.sessions().some((s) => s.state !== "ended" && (s.cwd === dir || s.cwd.startsWith(`${dir}/`))),
      env: () => process.env,
      now: () => deps.now(),
      log: (l) => deps.log(l),
    });
  }

  // ---------- usage limit (RL-65) ----------

  private usageFile(): string {
    return join(this.deps.runsDir, "usage-limit.json");
  }

  /** RL-65 REQ-UH-4: the local usage limit, when it is in force (read from its file once). */
  usageLimitedUntil(): number | undefined {
    if (this.usageUntil === undefined) {
      const v = readJsonFile<{ until?: unknown }>(this.usageFile(), {});
      this.usageUntil = typeof v.until === "number" ? v.until : 0;
    }
    return this.deps.now() < this.usageUntil ? this.usageUntil : undefined;
  }

  /** RL-65: keep the later reset time of a usage-limit run (it lasts over a daemon restart). */
  private setUsageLimit(until: number): void {
    const cur = this.usageLimitedUntil() ?? 0;
    if (until <= cur) return;
    this.usageUntil = until;
    mkdirSync(this.deps.runsDir, { recursive: true });
    writeFileAtomic(this.usageFile(), `${JSON.stringify({ until })}\n`);
  }

  // ---------- files ----------

  private file(run: RunFile, name: string): string {
    return join(run.dir, name);
  }

  private save(run: RunFile): void {
    const parsed = RunFile.parse(run);
    this.runs.set(parsed.runId, parsed);
    writeFileAtomic(this.file(parsed, "run.json"), `${JSON.stringify(parsed, null, 2)}\n`);
  }

  private metas = new Map<string, RunMeta>();

  private meta(run: RunFile): RunMeta {
    let m = this.metas.get(run.runId);
    if (!m) {
      m = { sids: [], ...readJsonFile<Partial<RunMeta>>(this.file(run, "meta.json"), {}) } as RunMeta;
      this.metas.set(run.runId, m);
    }
    return m;
  }

  private saveMeta(run: RunFile, m: RunMeta): void {
    this.metas.set(run.runId, m);
    writeFileAtomic(this.file(run, "meta.json"), `${JSON.stringify(m)}\n`);
  }

  private end(run: RunFile): RunEnd {
    return readJsonFile<RunEnd>(this.file(run, "end.json"), {});
  }

  private saveEnd(run: RunFile, e: RunEnd): void {
    writeFileAtomic(this.file(run, "end.json"), `${JSON.stringify(e)}\n`);
  }

  private read(run: RunFile, name: string): string {
    try {
      return readFileSync(this.file(run, name), "utf8");
    } catch {
      return "";
    }
  }

  /** `Daemon.start()`: read every run file; adopt live runs, reap dead ones, queue queued ones again. */
  load(): void {
    let names: string[];
    try {
      names = readdirSync(this.deps.runsDir);
    } catch {
      return;
    }
    for (const name of names.sort()) {
      const path = join(this.deps.runsDir, name, "run.json");
      if (!existsSync(path)) continue;
      const parsed = RunFile.safeParse(readJsonFile<unknown>(path, undefined));
      if (!parsed.success) {
        this.deps.log(`run file ${path} is not valid; skipped`);
        continue;
      }
      const run = parsed.data;
      this.runs.set(run.runId, run);
      if (run.state !== "running" || run.endedAt !== undefined) continue;
      const exitFile = existsSync(this.file(run, "exit"));
      const live = !exitFile && run.pid !== undefined && run.startId !== undefined && this.deps.runner.alive(run.pid, run.startId);
      if (live) {
        this.deps.log(`run ${run.runId}: adopted (pid ${run.pid})`);
        continue;
      }
      // Ended while the daemon was down (or the pid now names another process): reaped, never signalled.
      this.markEnded(run);
      this.deps.log(`run ${run.runId}: reaped`);
    }
  }

  /** Runs for `GET /local/runs`, by `acceptedAt`. */
  list(): RunFile[] {
    return [...this.runs.values()].sort((a, b) => a.acceptedAt - b.acceptedAt || (a.runId < b.runId ? -1 : 1));
  }

  /** The machine can run headless steps: a runner, a runs directory and a workspace root. */
  canRun(): boolean {
    return this.deps.workspaceRoots().length > 0;
  }

  /** Daemon sessions that are this run's (registered with its sessionId). */
  private runSids(run: RunFile): Set<string> {
    const out = new Set<string>([run.sessionId, ...this.meta(run).sids]);
    for (const s of this.deps.sessions()) if (s.claudeSessionIds.includes(run.sessionId)) out.add(s.sid);
    return out;
  }

  /** Does this daemon session belong to the run (registered with its sessionId, or remembered in meta)? */
  private ownsSid(run: RunFile, sid: string, claudeSessionIds: readonly string[] | undefined): boolean {
    return run.sessionId === sid || (claudeSessionIds?.includes(run.sessionId) ?? false) || this.meta(run).sids.includes(sid);
  }

  /**
   * Is this daemon session a running headless run's session (including a run whose process ended
   * and that waits for the hub)? Such a session gets no messages. A finished run's session is not
   * muted: a person may resume it (`claude --resume <sessionId>`) and use it as any other session.
   */
  isRunSession(sid: string): boolean {
    const s = this.deps.sessions().find((x) => x.sid === sid);
    for (const run of this.runs.values()) {
      if (run.state === "running" && this.ownsSid(run, sid, s?.claudeSessionIds)) return true;
    }
    return false;
  }

  /**
   * When this daemon session belongs to a finished run: the latest time such a run ended. The daemon
   * keeps the session's undelivered messages for an hour after that (AC-39: still in the inbox after
   * the run ends), then settles them as usual.
   */
  finishedRunEnd(sid: string): number | undefined {
    const s = this.deps.sessions().find((x) => x.sid === sid);
    let end: number | undefined;
    for (const run of this.runs.values()) {
      if (run.state !== "finished" || !this.ownsSid(run, sid, s?.claudeSessionIds)) continue;
      const at = run.endedAt ?? run.acceptedAt;
      if (end === undefined || at > end) end = at;
    }
    return end;
  }

  /** A session started with a run's sessionId: remember it; returns the run's step. */
  onSessionStart(sid: string, claudeSessionId: string): string | undefined {
    for (const run of this.runs.values()) {
      // RL-8: a never-started run (no startedAt) never gets a session.
      if (run.state !== "running" || run.startedAt === undefined || run.sessionId !== claudeSessionId) continue;
      const m = this.meta(run);
      if (!m.sids.includes(sid)) this.saveMeta(run, { ...m, sids: [...m.sids, sid] });
      return run.step;
    }
    return undefined;
  }

  /** RL-7: remember a daemon session as the run's (the daemon registered or bound it). */
  adoptSid(runId: string, sid: string): void {
    const run = this.runs.get(runId);
    if (!run) return;
    const m = this.meta(run);
    if (!m.sids.includes(sid)) this.saveMeta(run, { ...m, sids: [...m.sids, sid] });
  }

  /**
   * RL-7: the running run whose started `claude` process has this pid, while its mesh_done has not
   * been accepted (a tool call from it may bind the run's session).
   */
  runForPid(pid: number): { runId: string; claudeSessionId: string; step: string; worktree: string } | undefined {
    for (const run of this.runs.values()) {
      if (run.state !== "running" || run.endedAt !== undefined || run.pid !== pid || !run.worktree) continue;
      if (this.meta(run).doneAccepted === true) continue;
      return { runId: run.runId, claudeSessionId: run.sessionId, step: run.step, worktree: run.worktree };
    }
    return undefined;
  }

  /** RL-7: a mesh_done of `step` from this session was accepted: the run's step is never bound again. */
  doneAccepted(sid: string, step: string): void {
    for (const run of this.runs.values()) {
      if (run.state !== "running" || run.step !== step || !this.runSids(run).has(sid)) continue;
      const m = this.meta(run);
      if (m.doneAccepted !== true) this.saveMeta(run, { ...m, doneAccepted: true, doneAcceptedAt: this.deps.now() });
    }
  }

  /** RL-7: the sessions of every running run that has not ended (the tick never stalls or presumes them ended). */
  liveRunSids(): Set<string> {
    const out = new Set<string>();
    for (const run of this.runs.values()) {
      if (run.state !== "running" || run.endedAt !== undefined) continue;
      for (const sid of this.runSids(run)) out.add(sid);
    }
    return out;
  }

  /**
   * Runs that count for maxSessions without a live session of their own: a run whose start is in
   * progress (RL-8), and a running run whose session has not shown up (or has ended already). Each
   * run counts at most once; a run with a live session is counted through that session.
   */
  heldWithoutSession(): number {
    let n = 0;
    for (const run of this.runs.values()) {
      const seen = () => this.deps.sessions().some((s) => s.state !== "ended" && s.claudeSessionIds.includes(run.sessionId));
      if (this.starting.has(run.runId)) {
        if (!seen()) n++;
        continue;
      }
      if (run.state !== "running" || run.endedAt !== undefined || run.startedAt === undefined) continue;
      if (!seen()) n++;
    }
    return n;
  }

  /** RL-8: is there room for one more start (checked with no `await` before `beginStart`)? */
  private hasRoom(): boolean {
    const max = this.deps.maxSessions();
    return max === undefined || this.deps.liveCount() < max;
  }

  /**
   * RL-8: reserve the start of a queued run (synchronous, so no other offer or queue pass can begin it
   * too). Returns the current run file, or undefined when it is not queued or already being started.
   */
  private beginStart(runId: string): RunFile | undefined {
    const cur = this.runs.get(runId);
    if (!cur || cur.state !== "queued" || cur.endedAt !== undefined || this.starting.has(runId)) return undefined;
    this.starting.add(runId);
    return cur;
  }

  /** RL-8: start a run reserved by `beginStart`; the reservation ends when the start has ended. */
  private start(run: RunFile): Promise<void> {
    const p = (async () => {
      try {
        await this.startInner(run);
      } finally {
        this.starting.delete(run.runId);
        this.starts.delete(run.runId);
      }
    })();
    this.starts.set(run.runId, p);
    return p;
  }

  /**
   * RL-8: leftover run sessions: live `print` sessions whose pid is a finished run's pid and whose
   * Claude session ids hold that run's session id, never a session of a running run. The pid alone
   * never matches (pids are reused).
   */
  leftoverSids(): Set<string> {
    const protect = new Set<string>();
    for (const r of this.runs.values()) if (r.state === "running") for (const sid of this.runSids(r)) protect.add(sid);
    const out = new Set<string>();
    const sessions = this.deps.sessions();
    for (const f of this.runs.values()) {
      if (f.state !== "finished" || f.pid === undefined) continue;
      for (const s of sessions) {
        if (s.state === "ended" || s.kind !== "print" || s.pid !== f.pid || !s.claudeSessionIds.includes(f.sessionId) || protect.has(s.sid)) continue;
        out.add(s.sid);
      }
    }
    return out;
  }

  /** RL-8: end every leftover run session (at daemon start and on every reconcile pass). */
  sweepLeftovers(): void {
    const sids = this.leftoverSids();
    if (sids.size > 0) this.deps.endRunSessions(sids, "headless run finished");
  }

  /**
   * An ended run waits for the hub (offline, or a call of its step queued while offline): the
   * daemon flushes before the runs pass, so a queued mesh_done is replayed first.
   */
  waitingOnHub(): boolean {
    const link = this.deps.link();
    const paths = this.deps.pendingCallPaths();
    return [...this.runs.values()].some(
      (r) => r.state === "running" && r.endedAt !== undefined && (link?.offline === true || paths.some((p) => p.startsWith(this.stepPath(r.step, "/")))),
    );
  }

  /**
   * A hub call of a run waits for a retry (its `run started`, an end-of-run call, or a release)
   * while the link is offline: the daemon then checks the hub at once instead of waiting for the
   * probe backoff, so a call that got no answer (hub down, reply lost) is retried on a later tick.
   */
  retryDue(): boolean {
    if (this.deps.link()?.offline !== true) return false;
    return [...this.runs.values()].some((r) => {
      if (r.state === "queued") return this.deps.now() >= r.deadline;
      if (r.state !== "running") return false;
      return r.endedAt !== undefined || (r.startedAt !== undefined && !this.end(r).startedDone);
    });
  }

  /** A session stored an artifact; a run's session counts its redactions. */
  artifactStored(sid: string, id: string, redactions: number): void {
    for (const run of this.runs.values()) {
      if (run.state !== "running") continue;
      if (!this.runSids(run).has(sid)) continue;
      appendFileSync(this.file(run, "artifacts.jsonl"), `${JSON.stringify({ id, redactions })}\n`);
      return;
    }
  }

  /** RL-2: the running run a daemon session belongs to (its worktree and agent), if any. */
  runForSid(sid: string): { worktree?: string | undefined; agent?: { name: string; key: string; hash: string } | undefined; agentFile?: string | undefined; agentRulesFile?: string | undefined } | undefined {
    for (const run of this.runs.values()) {
      if (run.state !== "running" || run.endedAt !== undefined) continue;
      if (!this.runSids(run).has(sid)) continue;
      // RL-5: a roster run's definition is `<runDir>/agent.md`; RL-2: a repo agent's is snapshotted
      // there at start too, with its `agent.rules.yaml` (a run started by an older daemon has neither).
      const agentFile = this.file(run, "agent.md");
      const agentRulesFile = this.file(run, "agent.rules.yaml");
      return { worktree: run.worktree, agent: run.agent, ...(existsSync(agentFile) ? { agentFile } : {}), ...(existsSync(agentRulesFile) ? { agentRulesFile } : {}) };
    }
    return undefined;
  }

  /** RL-2: a session's review record was stored; a run's session counts its undeclared rules. */
  reviewStored(sid: string, undeclaredRules: number): void {
    for (const run of this.runs.values()) {
      if (run.state !== "running") continue;
      if (!this.runSids(run).has(sid)) continue;
      appendFileSync(this.file(run, "reviews.jsonl"), `${JSON.stringify({ undeclaredRules })}\n`);
      return;
    }
  }

  // ---------- hub calls ----------

  /**
   * One hub call of a run, with `Idempotency-Key: run-<runId>-<name>`. Retried later (offline, 5xx,
   * network) or final: any other 4xx is logged and counts as done.
   */
  private async call<T>(run: RunFile, name: string, method: "GET" | "POST", path: string, body?: unknown, key?: string): Promise<CallResult<T>> {
    const link = this.deps.link();
    if (!link) return { ok: false, retry: true };
    try {
      return { ok: true, value: await link.rpc<T>(method, path, body, key ?? (method === "POST" ? `run-${run.runId}-${name}` : undefined)) };
    } catch (e) {
      if (e instanceof HubRpcError && e.status < 500) {
        this.deps.log(`run ${run.runId}: ${method} ${path} refused by the hub: ${e.message}`);
        return { ok: false, retry: false };
      }
      return { ok: false, retry: true };
    }
  }

  private stepPath(step: string, tail = ""): string {
    return `/v1/steps/${encodeURIComponent(step)}${tail}`;
  }

  // ---------- offers ----------

  /** A headless offer (auto, assignments deliver or launch). */
  async handleOffer(m: InboxMessage, title: string): Promise<OfferOutcome> {
    const d = m.data ?? {};
    const step = String(d.step);
    const repo = typeof d.repo === "string" ? d.repo : "";
    const goal = typeof d.goal === "string" ? d.goal : step.split(".")[0] ?? step;
    const key = `offer-${m.id}`;
    // A restarted daemon may see the offer again: never accept and start it twice.
    const existing = [...this.runs.values()].find((r) => this.meta(r).offerId === m.id);
    if (existing) return { state: "delivered", method: existing.state === "queued" ? "queued" : "headless" };
    const decline = async (note: string): Promise<OfferOutcome> => {
      const link = this.deps.link();
      if (!link) return "retry";
      try {
        await link.rpc("POST", this.stepPath(step, "/decline"), { note }, key);
        return { state: "delivered", method: "declined" };
      } catch (e) {
        if (e instanceof HubRpcError && e.status < 500 && e.status !== 401) return { state: "failed", method: e.message };
        return "retry";
      }
    };
    if (!this.canRun()) return await decline("this machine cannot run headless steps");
    const choice = await this.deps.findCheckout(repo);
    if (!choice) return await decline(`repo ${repo} is not on this machine`);
    const checkout = choice.dir;
    // RL-65 Part A: fetch and fast-forward the chosen checkout before the staleness check (fail soft).
    const update = await this.updater.update(checkout);
    const head = update === "ff" ? headCommit(checkout) : choice.head;
    const snap = ProfileSnapshot.safeParse(d.profile);
    if (!snap.success) return { state: "failed", method: "the offer carries no valid profile" };
    const b = (d.budget ?? {}) as { turns?: unknown; minutes?: unknown; usd?: unknown };
    const budget = {
      turns: typeof b.turns === "number" ? b.turns : 30,
      minutes: typeof b.minutes === "number" ? b.minutes : 30,
      ...(typeof b.usd === "number" ? { usd: b.usd } : {}),
    };
    // RL-52 REQ-CK-6: the staleness check of the chosen checkout, before the accept. The note names
    // no folder (the hub never gets a path).
    const cfg = this.deps.staleCheckout();
    const verdict = await checkStale(checkout, this.deps.runner.git.bind(this.deps.runner), cfg, remoteNameForCwd);
    // RL-55 REQ-FU-6: a refusal is logged at each call; a line that does not refuse, once.
    if (verdict.line && !verdict.refuse && this.deps.logChoice) this.deps.logChoice(`stale:${checkout}`, verdict.line);
    else if (verdict.line) this.deps.log(verdict.line);
    if (verdict.refuse && verdict.stale) {
      return await decline(`the checkout of ${repo} on this machine is ${verdict.stale.count} commits behind ${verdict.stale.ref} (limit ${verdict.stale.behind})`);
    }
    const link = this.deps.link();
    if (!link) return "retry";
    try {
      await link.rpc<Step>("POST", this.stepPath(step, "/accept"), {}, key);
    } catch (e) {
      if (e instanceof HubRpcError && e.status < 500 && e.status !== 401) return { state: "failed", method: e.message };
      return "retry";
    }
    const now = this.deps.now();
    const runId = `${stepSlug(step)}-${now.toString(36)}`;
    const dir = join(this.deps.runsDir, runId);
    mkdirSync(dir, { recursive: true });
    const run: RunFile = {
      runId,
      step,
      goal,
      repo,
      state: "queued",
      acceptedAt: now,
      deadline: typeof d.deadline === "number" ? d.deadline : now + 30 * 60_000,
      sessionId: randomUUID(),
      checkout,
      checkoutPick: {
        why: choice.why,
        candidates: choice.candidates,
        ...(head ? { head } : {}),
        update,
        ...(verdict.known ? { behind: verdict.known.count, ref: verdict.known.ref, stale: verdict.known.count >= cfg.behind } : {}),
      },
      dir,
      profile: { name: snap.data.name, sha256: snap.data.sha256, base: snap.data.base, ...(snap.data.push ? { push: snap.data.push.branches } : {}) },
      budget,
    };
    const agentDef = AgentDef.safeParse(d.agentDef);
    this.saveMeta(run, {
      offerId: m.id,
      title,
      ...(typeof d.agent === "string" && d.agent ? { agent: d.agent } : {}),
      ...(agentDef.success ? { agentDef: agentDef.data } : {}),
      ...(typeof d.agentError === "string" ? { agentError: d.agentError } : {}),
      sids: [],
    });
    writeFileAtomic(this.file(run, "profile.json"), JSON.stringify(snap.data.settings));
    this.save(run);
    // RL-8: the capacity check and the reservation happen with no await between them. RL-33: while
    // an upgrade holds the lock the run is saved and left queued, exactly as when there is no room.
    const held = this.deps.upgradeHeld?.() === true;
    // RL-65 REQ-UH-4: under a local usage limit the run waits in the queue too.
    const limited = this.usageLimitedUntil();
    const reserved = !held && limited === undefined && this.hasRoom() ? this.beginStart(runId) : undefined;
    if (reserved) {
      await this.start(reserved);
      return { state: "delivered", method: "headless" };
    }
    this.deps.log(
      held
        ? `run ${runId}: queued (a mesh upgrade is in progress)`
        : limited !== undefined
          ? `run ${runId}: queued (Claude usage limit until ${new Date(limited).toISOString()})`
          : `run ${runId}: queued (maxSessions ${this.deps.maxSessions()})`,
    );
    return { state: "delivered", method: "queued" };
  }

  // ---------- start ----------

  private repoName(run: RunFile): string {
    return this.deps.repoForCwd(run.checkout)?.name ?? (basename(run.repo) || basename(run.checkout));
  }

  /** The run did not start: it ends at once (`crashed`) and is closed with this reason. */
  private notStarted(run: RunFile, reason: string): void {
    this.saveMeta(run, { ...this.meta(run), notStarted: reason });
    this.save({ ...run, state: "running", endedAt: this.deps.now() });
    this.deps.endRunSessions(this.runSids(run), "headless run ended");
    this.deps.log(`run ${run.runId}: headless run of ${run.step} did not start: ${reason}`);
  }

  private async startInner(run: RunFile): Promise<void> {
    const { runner } = this.deps;
    const meta = this.meta(run);
    const worktree = join(run.dir, "worktree");
    const add = await runner.git(run.checkout, ["worktree", "add", "--detach", worktree, "HEAD"]);
    if (add.code !== 0) return this.notStarted(run, `could not make a worktree: ${gitError(add)}`);
    const head = await runner.git(worktree, ["rev-parse", "HEAD"]);
    let next: RunFile = { ...run, worktree, ...(head.code === 0 ? { baseCommit: head.stdout.trim() } : {}) };
    this.save(next);
    const [cmd, ...rest] = this.deps.meshCommand;
    writeFileAtomic(this.file(run, "mcp.json"), JSON.stringify({ mcpServers: { mesh: { command: cmd ?? "mesh", args: [...rest, "mcp"] } } }));
    if (!existsSync(this.file(run, "profile.json"))) {
      // A run file written without its profile.json: a built-in profile with the same hash is rebuilt.
      const b = builtinProfile(run.profile.name);
      if (!b || profileSha256(b.base, b.settings) !== run.profile.sha256) return this.notStarted(next, "the run's profile.json is missing");
      writeFileAtomic(this.file(run, "profile.json"), JSON.stringify(b.settings));
    }
    // A profile's `env` reaches the run's process; mesh's own variables are set after it.
    let profileEnv: Record<string, string>;
    try {
      const settings = ProfileSettings.parse(JSON.parse(readFileSync(this.file(run, "profile.json"), "utf8")));
      const got = profileRunEnv(settings);
      if ("error" in got) return this.notStarted(next, `the run's profile is refused: ${got.error}`);
      profileEnv = got.env;
      const floored = withRunFloor(settings);
      if (floored !== settings) writeFileAtomic(this.file(run, "profile.json"), JSON.stringify(floored));
    } catch (e) {
      return this.notStarted(next, `the run's profile.json is not valid: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
    // RL-32: a run whose profile has `push` gets a git that refuses any other push (fail closed).
    let guardEnv: Record<string, string> = {};
    if (run.profile.push) {
      const hooks = await runner.git(worktree, ["rev-parse", "--git-path", "hooks"]);
      if (hooks.code !== 0) return this.notStarted(next, `could not set the push guard: ${gitError(hooks)}`);
      try {
        guardEnv = installPushGuard(run.dir, resolve(worktree, hooks.stdout.trim()), run.profile.push, run.profile.name);
      } catch (e) {
        return this.notStarted(next, `could not set the push guard: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    let agentName = meta.agent;
    if (meta.agent?.includes("/")) {
      // RL-5: a roster key runs the pinned catalog definition; nothing is read from the worktree.
      const def = meta.agentDef;
      if (!def) return this.notStarted(next, `roster agent ${meta.agent} was not resolved by the hub: ${meta.agentError ?? "no definition"}`);
      const link = this.deps.link();
      let text: string;
      try {
        if (!link) throw new Error("no hub configured");
        const got = await link.rpc<CatalogDefView>("GET", `/v1/agents/resolve?key=${encodeURIComponent(`${def.source}/${def.name}@${def.hash}`)}`);
        text = got.text;
      } catch (e) {
        return this.notStarted(next, `roster agent ${def.key} is not available: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (typeof text !== "string" || agentFileHash(text) !== def.hash) return this.notStarted(next, `roster agent ${def.key} does not match its hash`);
      // RL-7: an agent whose front matter is not valid YAML never runs (no default settings).
      const invalid = parseAgentFile(text).invalid;
      if (invalid !== undefined) return this.notStarted(next, `roster agent ${def.key} has invalid front matter: ${invalid}`);
      writeFileAtomic(this.file(run, "agent.md"), text);
      writeFileAtomic(this.file(run, "agents.json"), JSON.stringify({ [def.name]: agentsJsonEntry(text) }));
      agentName = def.name;
      next = { ...next, agent: { name: def.name, key: def.key, hash: def.hash } };
      this.save(next);
    } else if (meta.agent) {
      const path = join(worktree, ".claude", "agents", `${meta.agent}.md`);
      let text: string;
      try {
        text = readFileSync(path, "utf8");
      } catch {
        return this.notStarted(next, `no agent ${meta.agent} in ${this.repoName(run)}/.claude/agents`);
      }
      const invalid = parseAgentFile(text).invalid;
      if (invalid !== undefined) return this.notStarted(next, `agent ${meta.agent} has invalid front matter: ${invalid}`);
      writeFileAtomic(this.file(run, "agents.json"), JSON.stringify({ [meta.agent]: agentsJsonEntry(text) }));
      // RL-2: the definition the run started with declares its rules at mesh_review, whatever the run
      // checks out in its worktree later (`<runDir>/agent.md` plus `agent.rules.yaml` when present).
      writeFileAtomic(this.file(run, "agent.md"), text);
      let rulesYaml: string | undefined;
      try {
        rulesYaml = readFileSync(join(worktree, ".claude", "agents", `${meta.agent}.rules.yaml`), "utf8");
      } catch {
        rulesYaml = undefined;
      }
      if (rulesYaml !== undefined) writeFileAtomic(this.file(run, "agent.rules.yaml"), rulesYaml);
      next = { ...next, agent: { name: meta.agent, key: `${this.repoName(run)}/${meta.agent}`, hash: agentFileHash(text) } };
      this.save(next);
    }
    const argv = headlessArgv({
      claudeBin: this.deps.claudeBin,
      prompt: headlessPrompt(run.step, meta.title ?? run.step),
      sessionId: run.sessionId,
      maxTurns: run.budget.turns + 1,
      runDir: run.dir,
      agent: agentName,
      usd: run.budget.usd,
    });
    // RL-7: terminal- and session-binding variables of the daemon never reach the run.
    const r = await runner.start({ argv, cwd: worktree, env: { ...profileEnv, ...guardEnv, MESH_STEP: run.step, MESH_RUN: run.runId }, unsetEnv: HEADLESS_ENV_UNSET, runDir: run.dir });
    if (!r.ok) return this.notStarted(next, r.error);
    // RL-8: a run that is no longer queued (never expected with the start guard) never goes back to running.
    if (this.runs.get(run.runId)?.state !== "queued") {
      this.deps.log(`run ${run.runId}: no longer queued at start; stopping pid ${r.pid}`);
      void runner.kill(r.pid, r.startId).catch((e) => this.deps.log(`run ${run.runId}: kill failed: ${String(e)}`));
      return;
    }
    next = { ...next, state: "running", pid: r.pid, startId: r.startId, startedAt: this.deps.now() };
    this.save(next);
    this.deps.log(`run ${run.runId}: started ${run.step} (pid ${r.pid}) in ${run.checkout} at ${next.baseCommit ? next.baseCommit.slice(0, 12) : "?"}`);
    // RL-7: the run's session exists and holds the step before the hub hears the run started.
    try {
      await this.deps.registerRunSession({ runId: run.runId, claudeSessionId: run.sessionId, pid: r.pid, cwd: worktree, step: run.step });
    } catch (e) {
      this.deps.log(`run ${run.runId}: could not register its session: ${String(e)}`);
    }
    await this.reportStarted(next);
  }

  private async reportStarted(run: RunFile): Promise<void> {
    const e = this.end(run);
    if (e.startedDone || run.startedAt === undefined) return;
    const r = await this.call(run, "started", "POST", this.stepPath(run.step, "/run"), { state: "started", runId: run.runId });
    if (r.ok || !r.retry) this.saveEnd(run, { ...this.end(run), startedDone: true });
  }

  // ---------- stop (RL-26) ----------

  /**
   * A `run_stop` message: kill the running run of `step` (as a budget kill; it finishes as
   * `killed_operator`), drop a queued one without starting it and without a hub call, or say that
   * its process had ended already or that nothing of the step runs here.
   */
  stop(step: string, o: { runId?: string | undefined; reason: string; by: string; via?: string | undefined }): "killed" | "dropped" | "already-ended" | "no-run" {
    const runs = [...this.runs.values()].filter((r) => r.step === step && (o.runId === undefined || r.runId === o.runId || r.state === "queued"));
    const live = runs.find((r) => r.state === "running");
    if (live) {
      if (live.endedAt !== undefined || live.pid === undefined || live.startId === undefined) return "already-ended";
      if (existsSync(this.file(live, "exit")) || !this.deps.runner.alive(live.pid, live.startId)) return "already-ended";
      this.save({ ...live, stoppedByOperator: true, stopReason: o.reason, stoppedBy: { by: o.by, ...(o.via ? { via: o.via } : {}) } });
      this.deps.log(`run ${live.runId}: stopped by @${o.by}: ${o.reason}`);
      void this.deps.runner.kill(live.pid, live.startId).catch((e) => this.deps.log(`run ${live.runId}: kill failed: ${String(e)}`));
      return "killed";
    }
    const queued = runs.find((r) => r.state === "queued" && !this.starting.has(r.runId));
    if (queued) {
      this.save({ ...queued, state: "released", stoppedByOperator: true, stopReason: o.reason });
      this.deps.log(`run ${queued.runId}: dropped from the queue (stopped by @${o.by})`);
      return "dropped";
    }
    return "no-run";
  }

  // ---------- activity (RL-54) ----------

  /**
   * Send the run's new activity: the complete stream lines after the saved offset, mapped and
   * redacted, the newest ACTIVITY_KEEP at most, in up to ACTIVITY_CALLS sequential calls (a line's
   * entries never span two), stopping at the first failure. Never queued: a live view has no value
   * later. A 400, 403, 404 or 409 stops the run's pushes for good.
   */
  private async pushActivity(run: RunFile, force: boolean): Promise<void> {
    // r1 N2: the hub has no run record before it has the started report (a push would be a final 409).
    if (this.deps.runActivity?.() === false || run.startedAt === undefined || !this.end(run).startedDone) return;
    const path = this.file(run, "activity.json");
    const st = readJsonFile<ActivityState>(path, { offset: 0, seq: 0 });
    if (st.stopped !== undefined) return;
    const now = this.deps.now();
    const last = this.activityAt.get(run.runId);
    if (!force && last !== undefined && now - last < ACTIVITY_PUSH_MS) return;
    const link = this.deps.link();
    if (!link || link.offline) return;
    const buf = this.readFrom(run, "stream.jsonl", st.offset);
    const end = buf.lastIndexOf(0x0a);
    if (end < 0) return;
    // Each complete line's entries and the offset just after it.
    const groups: { entries: ActivityEntry[]; end: number }[] = [];
    let seq = st.seq;
    let pos = 0;
    while (pos <= end) {
      const nl = buf.indexOf(0x0a, pos);
      const entries = activityFromStream([buf.subarray(pos, nl).toString("utf8")], { secrets: this.deps.secrets(), firstSeq: seq + 1, now }) as ActivityEntry[];
      seq += entries.length;
      pos = nl + 1;
      groups.push({ entries, end: st.offset + pos });
    }
    const total = groups.reduce((n, g) => n + g.entries.length, 0);
    let skip = Math.max(0, total - ACTIVITY_KEEP);
    for (const g of groups) {
      const cut = Math.min(skip, g.entries.length);
      g.entries = g.entries.slice(cut);
      skip -= cut;
    }
    const batches: { entries: ActivityEntry[]; end: number; seq: number }[] = [];
    let cur: { entries: ActivityEntry[]; end: number; seq: number; bytes: number } | undefined;
    for (const g of groups) {
      const entries = g.entries.slice(0, ACTIVITY_BATCH);
      const bytes = entries.reduce((n, x) => n + Buffer.byteLength(JSON.stringify(x)) + 1, 0);
      if (cur && cur.entries.length > 0 && (cur.entries.length + entries.length > ACTIVITY_BATCH || cur.bytes + bytes > ACTIVITY_BATCH_BYTES)) {
        batches.push(cur);
        cur = undefined;
      }
      cur ??= { entries: [], end: st.offset, seq: st.seq, bytes: 0 };
      cur.entries.push(...entries);
      cur.bytes += bytes;
      cur.end = g.end;
      cur.seq = entries.at(-1)?.seq ?? g.entries.at(-1)?.seq ?? cur.seq;
    }
    if (cur) batches.push(cur);
    let saved: ActivityState = { offset: st.offset, seq: st.seq };
    // Lines that give no entry only move the offset.
    if (total === 0) {
      writeFileAtomic(path, `${JSON.stringify({ offset: st.offset + end + 1, seq: st.seq })}\n`);
      return;
    }
    this.activityAt.set(run.runId, now);
    for (const [i, b] of batches.entries()) {
      if (i >= ACTIVITY_CALLS) break;
      if (b.entries.length > 0) {
        try {
          await link.rpc("POST", this.stepPath(run.step, "/activity"), { runId: run.runId, entries: b.entries });
        } catch (e) {
          if (e instanceof HubRpcError && ACTIVITY_FINAL.includes(e.status)) {
            writeFileAtomic(path, `${JSON.stringify({ ...saved, stopped: e.status })}\n`);
            this.deps.log(`run ${run.runId}: activity push refused by the hub (${e.status}: ${e.message}); no more pushes for this run`);
          }
          return;
        }
      }
      saved = { offset: b.end, seq: Math.max(saved.seq, b.seq) };
      writeFileAtomic(path, `${JSON.stringify(saved)}\n`);
    }
  }

  /** The bytes of a run file from `offset` to its end (empty when it is missing). */
  private readFrom(run: RunFile, name: string, offset: number): Buffer {
    let fd: number | undefined;
    try {
      fd = openSync(this.file(run, name), "r");
      const size = fstatSync(fd).size;
      if (size <= offset) return Buffer.alloc(0);
      const buf = Buffer.alloc(size - offset);
      const n = readSync(fd, buf, 0, buf.length, offset);
      return buf.subarray(0, n);
    } catch {
      return Buffer.alloc(0);
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }

  /**
   * RL-54 `GET /local/activity`: the activity of a run of this machine (by runId, or the newest run of
   * `step`), mapped from its whole stream (`at` is the read time), or undefined when it is not here.
   */
  localActivity(q: { runId?: string | undefined; step?: string | undefined }, after: number, limit: number): RunActivityView | undefined {
    const run = q.runId !== undefined ? this.runs.get(q.runId) : this.list().filter((r) => r.step === q.step).at(-1);
    if (!run) return undefined;
    const stream = this.read(run, "stream.jsonl");
    const lines = stream.split("\n").slice(0, -1);
    const all = activityFromStream(lines, { secrets: this.deps.secrets(), firstSeq: 1, now: this.deps.now() }) as ActivityEntry[];
    const entries = all.filter((e) => e.seq > after).slice(0, limit);
    const ended = run.state === "finished" || run.state === "released" || run.endedAt !== undefined;
    const turns = telemetryFromStream(stream, { durationMs: 0, exitCode: undefined, killedForBudget: false }).turns;
    return {
      step: run.step,
      goal: run.goal,
      runId: run.runId,
      machine: this.deps.machineId() ?? null,
      state: ended ? "ended" : "running",
      sending: this.deps.runActivity?.() !== false,
      entries,
      next: entries.at(-1)?.seq ?? after,
      dropped: 0,
      turns,
    };
  }

  // ---------- reconcile ----------

  /** Queue, budgets, ends. Called from the daemon's reconcile (never on a timer of its own). */
  async reconcile(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.queuePass();
      let ended = false;
      for (const run of [...this.runs.values()]) {
        if (run.state !== "running") continue;
        // A run still being started: wait for its start, which registers its session and sends its own
        // `started` report (RL-7). Not waiting would send that report a second time, or end the run
        // before the hub heard it started; skipping it would leave a run that already exited unended.
        await this.starts.get(run.runId)?.catch(() => undefined);
        const cur = this.runs.get(run.runId) as RunFile;
        if (cur.endedAt === undefined) {
          if (!this.end(cur).startedDone) await this.reportStarted(cur);
          await this.pushActivity(cur, false);
          this.checkDoneGrace(cur);
          this.checkBudget(this.runs.get(run.runId) as RunFile);
          // The run as checkBudget left it (killedForBudget): a run that dies at once from the signal
          // ends as killed_budget, not crashed.
          await this.detectEnd(this.runs.get(run.runId) as RunFile);
        }
        const now = this.runs.get(run.runId) as RunFile;
        if (now.endedAt !== undefined && now.state === "running") {
          await this.finish(now);
          if ((this.runs.get(run.runId) as RunFile).state === "finished") ended = true;
        }
      }
      if (ended) await this.queuePass();
      this.sweepLeftovers();
    } finally {
      this.busy = false;
    }
  }

  /** Queued runs, oldest first: release those past their deadline, start while there is room. */
  private async queuePass(): Promise<void> {
    const queued = [...this.runs.values()].filter((r) => r.state === "queued").sort((a, b) => a.acceptedAt - b.acceptedAt);
    for (const queuedRun of queued) {
      // RL-8: a run whose start is in progress (or that changed meanwhile) is neither started nor released.
      const run = this.runs.get(queuedRun.runId);
      if (!run || run.state !== "queued" || this.starting.has(run.runId)) continue;
      const now = this.deps.now();
      if (now >= run.deadline) {
        const e = this.end(run);
        if (!e.releaseDone) {
          const note = `capacity: no free session on ${hostname()} before the run deadline`;
          const r = await this.call(run, "release", "POST", this.stepPath(run.step, "/release"), { note });
          if (!r.ok && r.retry) continue;
          this.saveEnd(run, { ...this.end(run), releaseDone: true });
        }
        this.save({ ...run, state: "released" });
        this.deps.log(`run ${run.runId}: released (no free session before the deadline)`);
        continue;
      }
      if (this.deps.fleetPaused?.() || this.deps.upgradeHeld?.() || this.usageLimitedUntil() !== undefined) continue;
      const reserved = this.hasRoom() ? this.beginStart(run.runId) : undefined;
      if (reserved) await this.start(reserved);
    }
  }

  /**
   * RL-1: a run whose step's mesh_done was accepted and that is still alive DONE_GRACE_MS later is
   * ended (SIGTERM, then SIGKILL, as the budget kill); it finishes with its normal exit.
   */
  private checkDoneGrace(run: RunFile): void {
    if (run.pid === undefined || run.startId === undefined || run.startedAt === undefined || run.killedForBudget || run.stoppedAfterDone) return;
    const m = this.meta(run);
    if (m.doneAccepted !== true) return;
    if (m.doneAcceptedAt === undefined) {
      // Accepted by a daemon that kept no time: the grace period starts now.
      this.saveMeta(run, { ...m, doneAcceptedAt: this.deps.now() });
      return;
    }
    if (this.deps.now() < m.doneAcceptedAt + DONE_GRACE_MS) return;
    if (existsSync(this.file(run, "exit")) || !this.deps.runner.alive(run.pid, run.startId)) return;
    this.save({ ...run, stoppedAfterDone: true });
    this.deps.log(`run ${run.runId}: still running ${DONE_GRACE_MS / 1000} s after its mesh_done; stopping it`);
    void this.deps.runner.kill(run.pid, run.startId).catch((e) => this.deps.log(`run ${run.runId}: kill failed: ${String(e)}`));
  }

  private checkBudget(run: RunFile): void {
    if (run.pid === undefined || run.startId === undefined || run.startedAt === undefined || run.killedForBudget || run.stoppedAfterDone) return;
    if (this.deps.now() < run.startedAt + run.budget.minutes * 60_000) return;
    // RL-1: after an accepted mesh_done the grace period ends the run, never the budget.
    if (this.meta(run).doneAccepted === true) return;
    if (existsSync(this.file(run, "exit")) || !this.deps.runner.alive(run.pid, run.startId)) return;
    this.save({ ...run, killedForBudget: true });
    this.deps.log(`run ${run.runId}: budget of ${run.budget.minutes} min used up; stopping it`);
    void this.deps.runner.kill(run.pid, run.startId).catch((e) => this.deps.log(`run ${run.runId}: kill failed: ${String(e)}`));
  }

  private exitCode(run: RunFile): number | undefined {
    const t = this.read(run, "exit").trim();
    return /^-?\d+$/.test(t) ? Number(t) : undefined;
  }

  private async detectEnd(run: RunFile): Promise<void> {
    if (run.pid === undefined || run.startId === undefined) return;
    if (!existsSync(this.file(run, "exit"))) {
      if (this.deps.runner.alive(run.pid, run.startId)) return;
      // The process is gone; its waiter writes the exit file a moment later.
      for (let i = 0; i < 10 && !existsSync(this.file(run, "exit")); i++) await new Promise((r) => setTimeout(r, 50));
    }
    this.markEnded(run);
    // What the run left behind in its process group (a background process of a tool call) is stopped.
    // Only for an end this daemon saw; a run reaped after a restart is never signalled.
    const pid = run.pid;
    if (this.deps.runner.reapGroup) void this.deps.runner.reapGroup(pid, run.runId).catch((e) => this.deps.log(`run ${run.runId}: group cleanup failed: ${String(e)}`));
  }

  private markEnded(ended: RunFile): void {
    // The latest run file: what changed while detectEnd waited for the exit file is kept.
    const run = this.runs.get(ended.runId) ?? ended;
    const exitCode = this.exitCode(run);
    this.save({ ...run, endedAt: run.endedAt ?? this.deps.now(), ...(exitCode !== undefined ? { exitCode } : {}) });
    // RL-7: the run's sessions end with it, before the end-of-run hub calls.
    this.deps.endRunSessions(this.runSids(run), "headless run ended");
  }

  private telemetry(run: RunFile): { telemetry: RunTelemetry; exit: RunExit } {
    const t = telemetryFromStream(this.read(run, "stream.jsonl"), {
      durationMs: run.startedAt !== undefined && run.endedAt !== undefined ? Math.max(0, run.endedAt - run.startedAt) : 0,
      exitCode: run.exitCode,
      killedForBudget: run.killedForBudget === true,
      stoppedAfterDone: run.stoppedAfterDone === true,
      stoppedByOperator: run.stoppedByOperator === true,
    });
    let redactions = 0;
    for (const line of this.read(run, "artifacts.jsonl").split("\n")) {
      try {
        const v = JSON.parse(line) as { redactions?: unknown };
        if (typeof v.redactions === "number") redactions += v.redactions;
      } catch {
        // blank line
      }
    }
    let undeclaredRules = 0;
    for (const line of this.read(run, "reviews.jsonl").split("\n")) {
      try {
        const v = JSON.parse(line) as { undeclaredRules?: unknown };
        if (typeof v.undeclaredRules === "number") undeclaredRules += v.undeclaredRules;
      } catch {
        // blank line
      }
    }
    const telemetry: RunTelemetry = {
      ...t,
      runId: run.runId,
      profile: run.profile.name,
      profileHash: run.profile.sha256,
      ...(run.agent ? { agentKey: run.agent.key, agentHash: run.agent.hash } : {}),
      undeclaredRules,
      redactions,
    };
    return { telemetry, exit: t.exit };
  }

  /** End of a run, steps 2–4 (each resumable); waits while the hub is away or a call of the step is queued. */
  private async finish(run: RunFile): Promise<void> {
    const link = this.deps.link();
    const prefix = this.stepPath(run.step, "/");
    if (!link || link.offline || this.deps.pendingCallPaths().some((p) => p.startsWith(prefix))) return;
    const { telemetry, exit } = this.telemetry(run);
    let e = this.end(run);
    const meta = this.meta(run);
    const sids = this.runSids(run);

    // RL-26: a run stopped by a person uploads its transcript and reports its end; no done, no push.
    if (!e.decided && run.stoppedByOperator) {
      e = { ...e, decided: "none" };
      this.saveEnd(run, e);
    }
    if (run.stoppedByOperator && !e.transcriptDone) {
      const r = redactSecrets(renderTail(this.read(run, "stream.jsonl"), this.read(run, "stderr.log"), exit), this.deps.secrets());
      const up = await this.call<StoredArtifact>(run, "transcript", "POST", this.stepPath(run.step, "/artifacts"), {
        kind: "transcript",
        mediaType: "text/plain",
        title: `run transcript (${exit})`,
        content: r.text,
        redactions: r.count,
      });
      if (!up.ok && up.retry) return;
      e = { ...e, transcriptDone: true };
      this.saveEnd(run, e);
    }

    // RL-65 Part B: a usage-limit run sets the local limit; on a hub with `usage-hold` its report says so.
    if (e.usage === undefined) {
      const u = !run.stoppedByOperator && meta.notStarted === undefined && meta.doneAccepted !== true ? usageLimitOf(this.read(run, "stream.jsonl")) : undefined;
      if (!u) e = { ...e, usage: "none" };
      else {
        this.setUsageLimit(u.resetsAt * 1000);
        let features: readonly string[] | undefined;
        try {
          features = await this.deps.hubFeatures?.();
        } catch {
          return;
        }
        e = { ...e, usage: features?.includes("usage-hold") === true ? { resetsAt: u.resetsAt, held: u.turns <= 1 } : "none" };
        this.deps.log(`run ${run.runId}: Claude usage limit until ${new Date(u.resetsAt * 1000).toISOString()}; no queued run starts before then`);
      }
      this.saveEnd(run, e);
    }
    const usage = e.usage === "none" ? undefined : e.usage;

    if (!e.decided) {
      const got = await this.call<StepView>(run, "step", "GET", this.stepPath(run.step));
      if (!got.ok && got.retry) return;
      if (!got.ok) e = { ...e, decided: "none" };
      else {
        const st = got.value.context.step;
        const held = (st.state === "claimed" || st.state === "paused") && st.holderMachine === this.deps.machineId() && (!st.holderSid || sids.has(st.holderSid));
        if (held) e = { ...e, decided: "closed" };
        else {
          const own = [...(st.rounds ?? [])].reverse().find((r) => r.sid !== undefined && sids.has(r.sid));
          e = own ? { ...e, decided: "own-round", round: own.n } : { ...e, decided: "none" };
        }
      }
      this.saveEnd(run, e);
    }

    if (e.decided === "closed") {
      if (!e.transcriptDone && meta.notStarted !== undefined) {
        // RL-8: a run that did not start has no transcript to store.
        e = { ...e, transcriptDone: true };
        this.saveEnd(run, e);
      }
      if (!e.transcriptDone) {
        const r = redactSecrets(renderTail(this.read(run, "stream.jsonl"), this.read(run, "stderr.log"), exit), this.deps.secrets());
        const up = await this.call<StoredArtifact>(run, "transcript", "POST", this.stepPath(run.step, "/artifacts"), {
          kind: "transcript",
          mediaType: "text/plain",
          title: `run transcript (${exit})`,
          content: r.text,
          redactions: r.count,
        });
        if (!up.ok && up.retry) return;
        e = { ...e, transcriptDone: true };
        this.saveEnd(run, e);
      }
      if (!e.doneDone && usage?.held === true) {
        // RL-65 REQ-UH-1: the hub gives the step back on the finished report; no done, no push.
        e = { ...e, doneDone: true, decided: "none" };
        this.saveEnd(run, e);
      }
      if (!e.doneDone) {
        const summary = meta.notStarted
          ? `headless run of ${run.step} did not start: ${meta.notStarted}`
          : (runApiFailure(this.read(run, "stream.jsonl"), hostname()) ?? `headless run ended without mesh_done (exit ${exit})`);
        const sid = [...sids].find((x) => x !== run.sessionId && this.deps.sessions().some((s) => s.sid === x));
        // RL-1: closeAsFail, so a review record stored by the run does not close the step done.
        const done = await this.call<DoneResult>(run, "done", "POST", this.stepPath(run.step, "/done"), { outcome: "fail", summary, reopen: [], closeAsFail: true, ...(sid ? { sid } : {}) });
        if (!done.ok && done.retry) return;
        const n = done.ok ? done.value.step.rounds?.at(-1)?.n : undefined;
        // A refused done (the step was released or taken meanwhile) closed nothing: no round, no push.
        e = done.ok && n !== undefined ? { ...e, doneDone: true, round: n } : { ...e, doneDone: true, decided: "none" };
        this.saveEnd(run, e);
      }
    }

    if ((e.decided === "closed" || e.decided === "own-round") && !e.pushDone) {
      const pushed = await this.push(run);
      if (pushed === "retry") return;
      e = { ...e, pushDone: true, ...(pushed ? { branch: pushed.branch, pushedCommit: pushed.commit } : {}) };
      this.saveEnd(run, e);
    }

    if (!e.finishedDone) {
      // RL-54: the last activity goes before the end report.
      await this.pushActivity(run, true);
      // RL-13: the run's result commit: what it pushed, else the commit it started from. Both are
      // fixed once the push step is done, so a retried report sends the same value.
      const commit = e.round !== undefined ? (e.pushedCommit ?? run.baseCommit) : undefined;
      const body = {
        state: "finished",
        runId: run.runId,
        ...(e.round !== undefined ? { round: e.round } : {}),
        telemetry,
        ...(e.branch ? { branch: e.branch } : {}),
        ...(commit && COMMIT_RE.test(commit) ? { commit } : {}),
        ...(usage ? { usageLimit: usage } : {}),
      };
      const r = await this.call(run, "finished", "POST", this.stepPath(run.step, "/run"), body);
      if (!r.ok && r.retry) return;
      e = { ...e, finishedDone: true };
      this.saveEnd(run, e);
    }

    let kept: string | undefined;
    if (run.worktree && existsSync(run.worktree)) {
      // RL-26: a stopped run's commits are kept in its worktree.
      const head = run.stoppedByOperator ? await this.deps.runner.git(run.worktree, ["rev-parse", "HEAD"]) : undefined;
      if (head && head.code === 0 && head.stdout.trim() !== run.baseCommit) {
        kept = run.worktree;
        this.deps.log(`run ${run.runId}: commits kept in ${kept}`);
      } else {
        const rm = await this.deps.runner.git(run.checkout, ["worktree", "remove", "--force", run.worktree]);
        if (rm.code !== 0) this.deps.log(`run ${run.runId}: could not remove its worktree: ${gitError(rm)}`);
      }
    }
    if (run.stoppedByOperator && run.stoppedBy) {
      const who = `@${run.stoppedBy.by} stopped the headless run of ${run.step}: ${run.stopReason ?? ""}${run.stoppedBy.via ? ` (via ${run.stoppedBy.via})` : ""}`;
      await this.deps.notify?.(`${who}${kept ? `; commits kept in ${kept}` : ""}`);
    }
    const final = this.runs.get(run.runId) ?? run;
    // RL-8: every live `print` session of the run ends with it (one revived after the end included).
    const runSids = this.runSids(final);
    const livePrint = new Set(this.deps.sessions().filter((s) => runSids.has(s.sid) && s.kind === "print" && s.state !== "ended").map((s) => s.sid));
    if (livePrint.size > 0) this.deps.endRunSessions(livePrint, "headless run finished");
    this.save({ ...final, state: "finished", exit });
    this.deps.log(`run ${run.runId}: finished (${exit})`);
  }

  /** `propose-via-branch` only: push the worktree's commits to mesh/<slug>. Returns the branch and the pushed commit, or undefined. */
  private async push(run: RunFile): Promise<{ branch: string; commit: string } | undefined | "retry"> {
    if (run.profile.base !== "propose-via-branch" || !run.worktree || !run.baseCommit || !existsSync(run.worktree)) return undefined;
    const head = await this.deps.runner.git(run.worktree, ["rev-parse", "HEAD"]);
    const commit = head.stdout.trim();
    if (head.code !== 0 || commit === run.baseCommit) return undefined;
    const branch = `mesh/${stepSlug(run.step)}`;
    const p = await this.deps.runner.git(run.worktree, ["push", "origin", `HEAD:refs/heads/${branch}`]);
    if (p.code === 0) return { branch, commit };
    const note = await this.call(run, "note", "POST", this.stepPath(run.step, "/note"), { text: `headless run: could not push ${branch}: ${gitError(p)}` });
    if (!note.ok && note.retry) return "retry";
    return undefined;
  }
}
