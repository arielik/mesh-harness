// mesh up: the local daemon (plan §6). Receives the hooks, reconciles with `claude agents --json`,
// tracks transcript activity, delivers messages and notifies. M4: works without the hub (local-first)
// and captures workflow programmes (subagent hooks + Claude Code's workflow files).

import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { homedir, hostname } from "node:os";
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { claudeVersion, computeHarness, parsePrompt, pasteBlock, pastedText, readAgentFiles, run as runCommand, scanWorkflowRuns, type HeadlessRunner, type RunResult } from "../claude/index.ts";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  applyHook,
  applyObservation,
  applyRunSession,
  applyTick,
  endSessions,
  agentRecords,
  applyTranscriptMtime,
  applyLaunch,
  applyLaunchScreen,
  applyParent,
  applySubagents,
  isHidden,
  decide,
  parseLabel,
  DEFAULT_RULES,
  findSession,
  needsLabel,
  pickSession,
  sessionLabel,
  sessionName,
  agentFileHash,
  catalogDigest,
  type FactEvent,
  type Result,
  type Rules,
} from "../core/index.ts";
import {
  HookInput,
  hookKindFromSlug,
  HOOKS_VERSION,
  notifyChannels,
  KEY_HEADER,
  LaunchRequest,
  MAX_LABELS,
  OpenCodeEvent,
  OpenCodePoll,
  OPENCODE_PLUGIN_VERSION,
  openCodeToHookEvent,
  parseAccept,
  parseLabels,
  SayRequest,
  SKILL_NAME,
  stopReply,
  toHookEvent,
  ToolCall,
  TOOL_NAMES,
  AIDE_TOOL_NAMES,
  type AideToolName,
  type Attention,
  type MeshPaths,
  type AgentOutcome,
  type AgentRun,
  type Credentials,
  type DoneResult,
  type FleetView,
  type PulseList,
  type PulseView,
  type Harness,
  type InboxMessage,
  type LabelsResult,
  type OfferView,
  type DebriefList,
  type RevertResult,
  type Step,
  type StepContext,
  type StepView,
  type ToolName,
  type AgentEntry,
  type DaemonConfig,
  type DispatchView,
  type HookEvent,
  type HookHeaders,
  type HookKind,
  type Message,
  type NotifyTarget,
  type OpenCodeReply,
  type AgentReport,
  type CatalogSourceView,
  type Repo,
  type Session,
  type SessionsResponse,
  type FleetPause,
  type UpdateInfo,
  type UpdateCheckOffReason,
  parseSemver,
  type RunActivityView,
  PROPOSED_BY_HEADER,
  AideConfig,
  RESTART_OUTCOMES,
  RESTART_REFUSALS,
} from "../protocol/index.ts";
import { DispatchStore, type DaemonStore } from "../store/index.ts";
import { MESSAGE_TTL_MS, planDelivery } from "./delivery.ts";
import { commonDir, findGitDir, findRepoRoot, headCommit, remoteNameForCwd, repoForCwd } from "./git.ts";
import { checkoutKey, initialLabels } from "./labels.ts";
import { HubLink, HubRpcError, type LinkMode, type LinkStatus, readError } from "./hub-link.ts";
import {
  checkoutBehind,
  checkoutMap,
  checkStale,
  ChoiceLog,
  chooseCheckout,
  findCheckouts,
  mappedCheckouts,
  orderCheckouts,
  REPO_SCAN_MS,
  repoInventory,
  scanRepos,
  STALE_CHECKOUT_DEFAULT,
  type CheckoutChoice,
  type CheckoutMap,
  type FoundCheckout,
  type StaleCheckout,
} from "./repos.ts";
import { UpdateChecker, type UpdateOptions } from "./update-check.ts";
import { HeadlessRuns } from "./runs.ts";
import { accrue, finalPending, withHeld } from "../core/state-time.ts";
import {
  auditJoin,
  firedCard,
  isReviewPulse,
  parseSince,
  pulseInRepo,
  readyRepoIs,
  renderView,
  secondsText,
  stuckJoin,
  UNAVAILABLE_VIEWS,
  unavailableText,
  viewDef,
  type RenderCtx,
  type View,
} from "../core/aide-views.ts";
import { limiter } from "../core/limiter.ts";
import { catalogPushes, scanAgents, type GitRun } from "./roster.ts";
import { runTool, stepMessage, type ToolHost } from "./tools.ts";
import { writePending, writeTrail } from "./trail.ts";
import type { PendingCall } from "../store/index.ts";
import { AideHost, NOT_FOR_AIDE } from "./aide.ts";
import { AideSupervisor, inSession } from "./aide-supervisor.ts";
import { AidePinClient } from "./aide-pin.ts";
import { HttpError } from "./http-error.ts";
import { Dispatches, type StartSession } from "./dispatch.ts";
import { act, ActReplies } from "./act.ts";
import { CTX_READ_WINDOWS, isOutdated, readContextTokens, readRunningVersion, remoteControlOf, type InstalledClaudeCache, type VersionFs } from "./claude-versions.ts";
import { AideProposals, NextReadError, OfflineBeforeSend } from "./aide-proposals.ts";
import { AideDigests } from "./aide-digest.ts";
import { run as runTmux, type Runner } from "../mux/exec.ts";
import { ActivityFeed, Preview, type ActivityFeedView, type PreviewView } from "./views.ts";
import type { LiveView } from "../protocol/index.ts";
import { StatusLineInput } from "../protocol/hooks.ts";
import { STATUSLINE_ROUTE, USAGE_POLL_MS, sameUsage, usageFromStatusLine, type AccountUsage } from "../protocol/usage.ts";
import { EventStream, type EventStreamOptions } from "./events.ts";
import { HEAD_BYTES, HEAD_RECORDS, parseTranscriptHead, readHints, resolveParent, runningSubagents, SUBAGENT_MAX_MS, type LineageFs, type TranscriptHead } from "./lineage.ts";
import type { Invalidation } from "../protocol/local-events.ts";

export interface DaemonDeps {
  listAgents(): Promise<AgentEntry[] | null>;
  paste(pane: string, text: string, server: { socketPath?: string | undefined }): Promise<boolean>;
  /** The text a tmux pane shows, or undefined when the pane is gone (a window `mesh run` opened). */
  paneText?(pane: string, server: { socketPath?: string | undefined }): Promise<string | undefined>;
  wakeBackground(t: { bgId: string; sessionId: string; cwd: string }, text: string): Promise<{ ok: boolean; error?: string }>;
  /** Tell the person. `target` is the session concerned, for a notification in its own terminal. */
  notify(title: string, body: string, target?: NotifyTarget): Promise<unknown>;
  now(): number;
  newId(): string;
  repoForCwd(cwd: string): Repo | undefined;
  mtime(path: string): number | undefined;
  /** The last `bytes` of a file as text, or undefined when it cannot be read (the CTX column). */
  tail?(path: string, bytes: number): string | undefined;
  log(line: string): void;
  /** fetch used for the hub (tests inject one). */
  fetch?: typeof fetch;
  /** Provenance of a session's work (M4): harness hash, Claude Code version. */
  harness?(cwd: string, meshVersion: string): Harness | undefined;
  claudeVersion?(): Promise<string | undefined>;
  /**
   * RL-57 D1: file access for the Claude Code version each session runs (`/proc/<pid>/exe`, the
   * transcript's end). Without it the daemon reads no versions (src/up.ts gives the real one).
   */
  versionFs?: VersionFs;
  /**
   * Claude Code's `sessions` folder (`<claude config dir>/sessions`): the RC column reads
   * `<pid>.json` there through `versionFs.read`. Without it Remote Control is unknown.
   */
  claudeSessionsDir?: string;
  /** RL-57 D2: the installed Claude Code, cached (src/up.ts: `MESH_CLAUDE_BIN`, else `claude`, on the daemon's PATH). */
  installedClaude?: Pick<InstalledClaudeCache, "current" | "due" | "refresh" | "noteRunning">;
  /** The account's plan usage, asked of Claude Code (undefined: it did not give it). Without it only status lines give it. */
  planUsage?(): Promise<AccountUsage | undefined>;
  /** Claude Code's own records of a subagent, and of workflow runs since a time (backfill). */
  readAgent?(transcriptPath: string, agentId: string): ReturnType<typeof readAgentFiles>;
  scanRuns?(since: number): AgentRun[];
  /** Hub call timeout (tests use a short one). */
  hubTimeoutMs?: number;
  /** RL-59 WP3: options of `GET /local/events` (tests set short timers). */
  events?: EventStreamOptions;
  /**
   * Bash tool commands each of these Claude processes runs now (absent pid: unknown). A running
   * command keeps its session working (not idle, quiet or stalled). Default: none known.
   */
  shells?(pids: readonly number[]): ReadonlyMap<number, number>;
  /**
   * RL-37: whether each of these Claude processes is stopped by job control (Ctrl+Z); absent pid:
   * unknown. Default: none known.
   */
  stopped?(pids: readonly number[]): ReadonlyMap<number, boolean>;
  /** Is this process alive? (OpenCode sessions end when their server's process is gone.) */
  alive?(pid: number): boolean;
  /** MM-1: the repos of the checkouts under the workspace roots (ids and names only). */
  scanRepos?(roots: readonly string[]): Repo[];
  /** RL-5: the agent files of the scanned checkouts (default: `scanAgents`). */
  scanAgents?(checkouts: readonly { dir: string; repo: Repo | undefined }[]): AgentReport[];
  /** RL-5: run git in a checkout (catalog pushes; default: the git binary). */
  git?(cwd: string, args: readonly string[]): Promise<RunResult>;
  /**
   * MM-3: start a session for an offered step (`assignments: launch`, no idle session): by default
   * `mesh run <repo> --step <step> --no-tui`, detached. Without it a launch counts as failed.
   */
  launchStep?(repo: string, step: string): Promise<{ ok: boolean; error?: string }>;
  /**
   * RL-46 REQ-PR-9: start a new session for a confirmed `run` proposal: `mesh run <repo> [--step S]
   * [--prompt P] [--label L] --no-tui`, detached. `repo` is the checkout folder. Without it a `run`
   * is not proposable (`no-launcher`).
   */
  launchRun?(r: { repo: string; step?: string | undefined; prompt?: string | undefined; label?: string | undefined }): Promise<{ ok: boolean; error?: string }>;
  /**
   * RL-33: shut down as on SIGTERM and re-execute this process on the installed mesh
   * (`POST /local/restart`). Given by the daemon wiring (src/up.ts); without it the route is 501.
   */
  restart?(): void;
  /** RL-33: an upgrade holds the lock: start no headless run and launch no session for an offer. */
  upgradeHeld?(): boolean;
  /** RL-1: the process runner of headless runs. Without it (or `runsDir`) headless offers are declined. */
  headless?: HeadlessRunner;
  /** RL-1: where run directories live (`<stateDir>/runs`). */
  runsDir?: string;
  /** RL-1: the executable of headless runs (`MESH_CLAUDE_BIN`, else `claude`). */
  claudeBin?: string;
  /** RL-1: the absolute command that starts this mesh, for the run's `mcp.json`. */
  meshCommand?: string[];
  /**
   * RL-1: the checkout of a repo on this machine (tests). Default (RL-52): the best-ranked checkout
   * under workspaceRoots, or the daemon.json `checkouts` map (`chooseCheckout`).
   */
  findCheckout?(repo: string): string | undefined;
  /**
   * RL-67 REQ-DP-14: what a pane shows (with colour codes: Claude draws a suggested prompt dim) and whether it is in
   * copy mode; undefined when it is gone. Without it nothing is checked before a paste.
   */
  paneState?(pane: string, server: { socketPath?: string | undefined }): Promise<{ screen: string; copyMode: boolean } | undefined>;
  /** RL-67 REQ-DP-8: start Claude in a folder in a new tmux session, in this process (the code of `N`). */
  startSession?: StartSession;
  /** RL-26: send one key to a tmux pane (a session's interrupt key). Without it nothing is sent. */
  sendKey?(pane: string, key: string, server: { socketPath?: string | undefined }): Promise<boolean>;
  /** RL-26: signal a session's agent process (default: `process.kill`); false when it failed. */
  signal?(pid: number, signal: "SIGTERM" | "SIGCONT" | "SIGKILL"): boolean;
  /** RL-39: overrides `KILL_GRACE_MS` (tests). */
  killGraceMs?: number;
  /** RL-26: `claude stop <bgId>`: stop a background session's process. */
  stopBackground?(bgId: string): Promise<{ ok: boolean; error?: string }>;
  /** RL-30: run `fn` in `ms` (default: an unref'd setTimeout; tests use a fake queue). */
  after?(ms: number, fn: () => void): void;
  /**
   * RL-44: the raw `aide` value of daemon.json (undefined: no key), read at each ticket and each
   * `GET /local/aide`. Default: read from `paths.daemonConfig`.
   */
  readAideConfig?(): unknown;
  /** RL-45 REQ-AS-11: `tmux -V` on the daemon's default tmux server, or undefined. Without it there is no supervised aide. */
  tmuxVersion?(): Promise<string | undefined>;
  /**
   * RL-45 REQ-AS-11, RL-49 REQ-TS-1: open the window `aide` in the aide's own tmux session `mesh-aide`
   * (made when it does not exist). `warning`: a problem that does not stop the start (it is logged).
   */
  openAideWindow?(a: { cwd: string; argv: string[] }): Promise<{ pane: string; tmuxSocket?: string | undefined; warning?: string | undefined }>;
  /**
   * RL-45 REQ-AS-11, RL-49 REQ-TS-2: kill the aide's pane, only when it is in the window `aide` of the
   * session `mesh-aide` (or of `mesh` when `legacy`: a launch of 0.1.66 to 0.1.69).
   */
  killAideWindow?(pane: string, socket: string | undefined, legacy: boolean): Promise<boolean>;
  /** RL-49 REQ-TS-2: move the clients of `mesh-aide` back before the End of the aide's pane ends that session. */
  releaseAideClients?(pane: string, socket: string | undefined): Promise<number>;
  /** RL-45 REQ-AS-3: how long End waits for the aide's session to end after SIGTERM (default 5 000). */
  aideEndGraceMs?: number;
  /** RL-48 REQ-PIN-7: how long a start waits for the claim of the aide pin (default 3 000). */
  aidePinWaitMs?: number;
  /** RL-59 WP7: runs `tmux capture-pane` for `GET /local/views/preview` (tests: a fake). Default: the real tmux. */
  previewRunner?: Runner;
  /**
   * RL-62 REQ-62-20: `/proc` and transcript-head reads that link a session to the session that started
   * it (src/up.ts gives `nodeLineageFs()`). Without it no session is linked.
   */
  lineage?: LineageFs;
}

/** RL-62: the first-hook lineage read should stay under this (plan §3.7; WP0 measured about 0.1-1.6 ms). */
const LINEAGE_BUDGET_MS = 5;

/** `kill -0`: EPERM means the process exists but belongs to someone else. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

const claudeHome = () => process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");

/** Where Claude Code keeps a session's transcript: projects/<cwd, every other character as ->/<id>.jsonl. */
export function transcriptGuess(s: Session, home = claudeHome()): string | undefined {
  if (s.agent === "opencode") return undefined;
  const id = s.claudeSessionIds.at(-1);
  if (!id || !s.cwd) return undefined;
  return join(home, "projects", s.cwd.replace(/[^a-zA-Z0-9]/g, "-"), `${id}.jsonl`);
}

/** Where a session runs, for a notification written to its own terminal. */
function notifyTarget(s: Session): NotifyTarget {
  return { ...(s.pid !== undefined ? { pid: s.pid } : {}), ...(s.pane ? { pane: s.pane } : {}), ...(s.tmuxSocket ? { tmuxSocket: s.tmuxSocket } : {}) };
}

/** The last `bytes` of a file as UTF-8 text (the first character may be cut), or undefined. */
export function readTail(path: string, bytes: number): string | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    const n = Math.min(size, bytes);
    const buf = Buffer.alloc(n);
    readSync(fd, buf, 0, n, size - n);
    return buf.toString("utf8");
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export const defaultDeps = (overrides: Partial<DaemonDeps> & Pick<DaemonDeps, "listAgents" | "paste" | "wakeBackground" | "notify">): DaemonDeps => ({
  now: () => Date.now(),
  newId: () => randomUUID(),
  repoForCwd,
  mtime: (p) => {
    try {
      return statSync(p).mtimeMs;
    } catch {
      return undefined;
    }
  },
  tail: readTail,
  log: (line) => process.stderr.write(`${new Date().toISOString()} ${line}\n`),
  harness: (cwd, meshVersion) => computeHarness({ repoRoot: findRepoRoot(cwd), claudeHome: claudeHome(), meshVersion }),
  claudeVersion: () => claudeVersion(),
  readAgent: (path, id) => readAgentFiles(path, id),
  scanRuns: (since) => scanWorkflowRuns(claudeHome(), since),
  alive: pidAlive,
  scanRepos,
  signal: (pid, signal) => {
    try {
      process.kill(pid, signal);
      return true;
    } catch {
      return false;
    }
  },
  ...overrides,
});

/** A stable event id for a subagent, so a re-capture never duplicates its hub event. */
function agentEventId(agentId: string): string {
  const h = createHash("sha256").update(`agent:${agentId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Scalar fields of a typed result, for the hub event (the full result is in the record). */
function scalars(v: unknown): Record<string, unknown> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (typeof x === "number" || typeof x === "boolean") out[k] = x;
    else if (typeof x === "string" && x.length <= 120) out[k] = x;
    else if (Array.isArray(x)) out[`${k}_count`] = x.length;
  }
  return out;
}

/** RL-30: a subagent run is due this long after it finished, whatever its state (REQ-AGRUN-11). */
const AGENT_DUE_MS = 15_000;
/** RL-30: most skill names kept per run (REQ-AGRUN-8). */
const RUN_SKILLS_MAX = 50;

/** RL-30 REQ-AGRUN-6: how a run ended, from Claude Code's workflow state; undefined without a state. */
export function outcomeOf(state: string | undefined): AgentOutcome | undefined {
  if (state === undefined) return undefined;
  if (state === "done") return "ok";
  if (state === "error") return "failed";
  if (state === "start" || state === "progress") return "cancelled";
  return "unknown";
}

const intAtLeast = (v: number | undefined, min: number) => (v !== undefined && Number.isInteger(v) && v >= min ? v : undefined);

/** RL-30 REQ-AGRUN-3 to -8: the `agent.finished` payload; `key` and `label` only for a keyed run. */
export function agentFinishedPayload(run: AgentRun, key: string | undefined, repo: string | undefined): Record<string, unknown> {
  const result = scalars(run.result);
  const span = run.startedAt !== undefined && run.finishedAt !== undefined ? run.finishedAt - run.startedAt : undefined;
  const duration = run.durationMs ?? (span !== undefined && span >= 0 ? span : undefined);
  const attempt = intAtLeast(run.attempt, 1);
  const toolCalls = intAtLeast(run.toolCalls, 0);
  const outcome = outcomeOf(run.state);
  return {
    ...(key ? { key, ...(run.label ? { label: run.label } : {}) } : {}),
    role: run.role,
    ...(run.model ? { model: run.model } : {}),
    ...(run.workflowName ? { workflow: run.workflowName } : {}),
    ...(run.workflowRun ? { workflow_run: run.workflowRun } : {}),
    ...(run.startedAt !== undefined ? { started: run.startedAt } : {}),
    finished: run.finishedAt,
    ...(duration !== undefined && duration >= 0 ? { duration_ms: Math.round(duration) } : {}),
    ...(attempt !== undefined ? { attempt } : {}),
    ...(outcome ? { outcome } : {}),
    ...(toolCalls !== undefined ? { tool_calls: toolCalls } : {}),
    ...(run.skills?.length ? { skills: run.skills.slice(0, RUN_SKILLS_MAX) } : {}),
    ...(result ? { result } : {}),
    ...(repo ? { repo } : {}),
  };
}

/** RL-30: a stable event id for one skill use, so a repeated hook call adds no second event. */
function skillEventId(...parts: string[]): string {
  return agentEventId(`skill:${parts.join(":")}`);
}

export interface Intervals {
  reconcileMs: number;
  transcriptMs: number;
  tickMs: number;
  deliveryMs: number;
  /** RL-25: alert notices arriving within this long of the first are shown as one notification. */
  alertBatchMs: number;
}

export const DEFAULT_INTERVALS: Intervals = { reconcileMs: 5_000, transcriptMs: 30_000, tickMs: 15_000, deliveryMs: 10_000, alertBatchMs: 2_000 };
/** RL-25: an alert notice older than this is acked `stale` and not shown. */
const ALERT_STALE_MS = 24 * 3_600_000;

/** Ended sessions stay visible this long. */
const SHOW_ENDED_MS = 10 * 60_000;
/** Local request bodies (RL-1: 4 MiB, so a 1 MiB mesh_artifact passes the shim). */
const MAX_BODY = 4 << 20;
/** MM-4: how long a launch for an offer counts toward maxSessions before its session shows up. */
const LAUNCH_PENDING_MS = 120_000;
/** RL-26: how often kept headless offers are checked against the hub's open offers. */
const KEPT_SWEEP_MS = 3_600_000;
const KEPT_PREFIX = "headless-offer:";
/** RL-33: `POST /local/restart` is refused this long after the last one (kept in the store, so it outlives the re-execution). */
const RESTART_MIN_GAP_MS = 30_000;
/** RL-39: how long a killed suspended Claude has to exit after SIGTERM before it gets SIGKILL. */
export const KILL_GRACE_MS = 3_000;
const RESTART_KV = "restart:last";
/** RL-5: the back-off of catalog pushes after a 5xx or no answer: 30 s, doubling, at most 15 min. */
const CATALOG_RETRY_MIN_MS = 30_000;
const CATALOG_RETRY_MAX_MS = 15 * 60_000;

/** RL-43: the read deadline of `GET /local/read/:view` (REQ-SR-2). */
const READ_DEADLINE_MS = 20_000;
/** RL-43: the hub calls of one read that run at the same time. */
const READ_PARALLEL = 4;
/** RL-43: the query arguments a view can take (REQ-SR-1), and `format`. */
const READ_ARGS = ["id", "repo", "team", "since", "limit", "snoozed"];
/** RL-43: the views that need an `id`. */
const READ_ID_REQUIRED: readonly View[] = ["goal", "pulse", "suggest"];
/** RL-43: the most run cards an audit reads per pulse to find a fired slot. */
const AUDIT_CARDS_MAX = 100;

/** RL-43: the view name of a read path; a name that does not decode is no view (404 `view-unknown`). */
function viewName(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new HttpError(404, "no such view", "view-unknown");
  }
}

export class Daemon {
  sessions: Session[] = [];
  private server: Server | undefined;
  private timers: NodeJS.Timeout[] = [];
  private delivering = new Set<string>();
  /** Recently typed deliveries, to tag the resulting UserPromptSubmit as not human (RL-45: an ask's has its turn). */
  private typed: { text: string; at: number; turn?: number }[] = [];
  private notified = new Map<string, string>();
  /** The reconcile pass running now, and the one queued behind it (at most one). */
  private reconcileCur: Promise<void> | undefined;
  private reconcileNext: Promise<void> | undefined;
  /**
   * MM-1: the last scan of the workspace roots, redone at most every REPO_SCAN_MS. RL-5: with the
   * agent files and the checkouts of that scan; `seq` counts scans.
   */
  private repoScan: { at: number; repos: Repo[]; agents: AgentReport[]; checkouts: FoundCheckout[]; seq: number } | undefined;
  /** RL-52 REQ-CK-5: the valid entries of the daemon.json `checkouts` map (read at start). */
  private readonly checkoutMap: CheckoutMap;
  private scanSeq = 0;
  port = 0;

  readonly config: DaemonConfig;
  readonly store: DaemonStore;
  readonly deps: DaemonDeps;
  readonly rules: Rules;
  readonly intervals: Intervals;
  readonly link: HubLink | undefined;
  readonly version: string;
  /** RL-43: the deadline of one status read. */
  readonly readDeadlineMs: number;
  /** RL-33: the release check (off unless the wiring gives `update` and nothing turns it off). */
  readonly updates: UpdateChecker;
  /** RL-33: `status.bootId`, new for every Daemon (a re-executed `mesh up` makes a new one). */
  private readonly bootId = randomUUID();
  /** RL-59 WP3: `GET /local/events` (created at start, closed at stop). */
  private events: EventStream | undefined;
  /** RL-59 F1 N7: recent `/local/act` outcomes by the caller's idempotency key. */
  private readonly actReplies = new ActReplies();
  /** RL-55 REQ-FU-6: the checkout lines of the chooser and the staleness check, once per change. */
  private readonly choiceLog = new ChoiceLog(
    (l) => this.deps.log(l),
    () => this.deps.now(),
  );
  private claudeCode: string | undefined;
  private provenanceSent = new Set<string>();
  /** session:step pairs already bound at the hub after a SessionStart. */
  private boundSteps = new Set<string>();
  /** A step's plan mode (null: none), from the step cache or one hub read; a step's mode never changes. */
  private stepModes = new Map<string, string | null>();
  private stepModesReading = new Set<string>();
  /** MM-3: machine-wide offer messages being handled now, and how handled ones were acked. */
  private offersInFlight = new Set<number>();
  /** MM-4: launches started for an offer (by offer message id), counted for maxSessions until seen or expired. */
  private pendingLaunches = new Map<number, { step: string; at: number }>();
  private offersHandled = new Map<number, { state: "delivered" | "failed"; method?: string | undefined; acked: boolean }>();
  /** MM-3: offer messages whose hub call or ack got no answer; a pull retries them. */
  private offersAwaitingRetry = new Set<number>();
  /** RL-25: alert notices waiting to be shown together, and the timer that shows them. */
  private alertBatch: InboxMessage[] = [];
  private alertTimer: ReturnType<typeof setTimeout> | undefined;
  /** The first backfill, 2 s after start; cleared by stop() (RL-33: the process can outlive the stop). */
  private backfillTimer: ReturnType<typeof setTimeout> | undefined;
  /** MM-3: sessions an in-flight offer picked, so a concurrent offer never picks the same one. */
  /**
   * Sessions reserved for offers (MM-3): the session an auto offer picked, by message id, kept until
   * that message is acked or no longer pending, so a retry after a lost reply sends the same sid and
   * no other offer takes it meanwhile; and the sessions a `mesh accept` is accepting right now.
   */
  private offerPicks = new Map<number, string>();
  private localPicks = new Set<string>();
  private reservedForOffer(sid: string): boolean {
    return this.localPicks.has(sid) || [...this.offerPicks.values()].includes(sid) || this.quiet(sid);
  }
  /** RL-1: headless runs (only with a runner and a runs directory). */
  readonly runs: HeadlessRuns | undefined;
  /** RL-44: the aide (only with the `paths` option). */
  readonly aide: AideHost | undefined;
  /** RL-46: the aide's proposals (with the aide). */
  readonly proposals: AideProposals | undefined;
  /** RL-45: the supervised aide (with the aide). */
  readonly supervisor: AideSupervisor | undefined;
  /** RL-47: the digests (with the aide). */
  readonly digests: AideDigests | undefined;
  /** RL-48: the aide pin (with the aide). */
  readonly aidePin: AidePinClient | undefined;
  /** RL-67: the dispatches (only with the `paths` option). */
  readonly dispatches: Dispatches | undefined;
  /** RL-67 REQ-DP-14: why a session's next message waits (a draft, copy mode, …), as of the last try. */
  private readonly pasteWaits = new Map<string, string>();
  /**
   * RL-1: a headless run's session: no messages reach it (no Stop reply, paste, nudge or escalation).
   * RL-44 REQ-AD-9: nor an aide session.
   */
  private quiet(sid: string): boolean {
    return (this.runs?.isRunSession(sid) ?? false) || this.aideSession(sid);
  }
  /** RL-44 REQ-AD-5: an aide session (a launch's uuid, or the second key while a launch is pending). */
  aideSession(sid: string): boolean {
    return this.aide?.isAideSession(sid) ?? false;
  }
  /**
   * RL-1: messages for a session that is quiet, or that belonged to a run that finished less than an
   * hour ago and has not come back, stay pending: neither delivered nor expired. The session has come
   * back when a hook of it arrived after the run ended (`claude --resume <sessionId>`); a session that
   * is ended or gone, or still listed but silent since the run's process ended, has not.
   */
  private held(sid: string, now: number): boolean {
    if (this.quiet(sid)) return true;
    const end = this.runs?.finishedRunEnd(sid);
    if (end === undefined || now - end > MESSAGE_TTL_MS) return false;
    const s = this.sessions.find((x) => x.sid === sid);
    return !s || s.state === "ended" || s.lastEventAt <= end;
  }
  /**
   * RL-1: a pending message's age for the one-hour TTL. A message for a session that belonged to a
   * finished run is aged from the later of its creation and the run's end, so the hour it may have
   * waited while the run was running does not count.
   */
  private messageAge(m: Message, now: number): number {
    return now - Math.max(m.createdAt, this.runs?.finishedRunEnd(m.sid) ?? 0);
  }

  constructor(opts: {
    config: DaemonConfig;
    store: DaemonStore;
    deps: DaemonDeps;
    rules?: Rules;
    intervals?: Partial<Intervals>;
    credentialsPath?: string;
    /** The local hub's credentials, used when no team hub is configured (Solo). */
    solo?: () => Credentials | undefined;
    version?: string;
    /** RL-33: where and whether to look for newer releases (src/up.ts). Without it there are no checks. */
    update?: UpdateOptions;
    /** RL-43: the deadline of one `GET /local/read/:view` (default 20 s). */
    readDeadlineMs?: number;
    /** RL-44: this machine's paths (the aide's folders and files). Without it the daemon has no aide. */
    paths?: MeshPaths;
  }) {
    this.readDeadlineMs = opts.readDeadlineMs ?? READ_DEADLINE_MS;
    this.config = opts.config;
    this.store = opts.store;
    this.deps = opts.deps;
    this.rules = opts.rules ?? DEFAULT_RULES;
    this.intervals = { ...DEFAULT_INTERVALS, ...opts.intervals };
    this.version = opts.version ?? "dev";
    this.checkoutMap = checkoutMap(this.config.checkouts, (l) => this.deps.log(l));
    if (this.config.staleCheckout === undefined && opts.paths && rawConfigKey(opts.paths.daemonConfig, "staleCheckout") !== undefined) {
      this.deps.log(`daemon.json staleCheckout is not valid; behind ${STALE_CHECKOUT_DEFAULT.behind}, action ${STALE_CHECKOUT_DEFAULT.action} apply`);
    }
    const u: UpdateOptions = opts.update ?? { base: "", enabled: false, offReason: "config", cacheFile: "" };
    const off = this.config.updateCheck === false ? "config" : parseSemver(this.version) ? undefined : "version";
    this.updates = new UpdateChecker(off && u.enabled ? { ...u, enabled: false, offReason: off } : u, this.version, {
      fetch: (...a) => (this.deps.fetch ?? fetch)(...a),
      now: () => this.deps.now(),
      log: (l) => this.deps.log(l),
      after: (ms, fn) => (this.deps.after ? this.deps.after(ms, fn) : void setTimeout(fn, ms).unref()),
      random: Math.random,
      link: () => {
        const c = this.link?.credentials();
        return { mode: this.link?.mode ?? "none", ...(c ? { hubUrl: c.hub } : {}) };
      },
    });
    if (opts.credentialsPath) {
      this.link = new HubLink({
        credentialsPath: opts.credentialsPath,
        store: this.store,
        sessions: () => this.sessions.filter((s) => !isHidden(s)),
        share: () => this.config.shareSessions,
        accept: () => this.config.accept,
        headless: () => this.runs?.canRun() ?? false,
        consent: () => ({ remoteStop: this.config.remoteStop === true, teamOffers: this.config.teamOffers === true, runStop: this.runs !== undefined, runPush: this.runs !== undefined, runActivity: this.runs !== undefined && this.config.runActivity !== false }),
        machineRepos: () => this.machineRepos(),
        machineAgents: () => this.machineAgents(),
        afterSync: () => this.catalogPass(),
        onMessage: (m, hub) => this.receive(m, hub),
        onHubChanged: () => this.forgetOffersOfOtherHub(),
        onPulled: (ids) => this.forgetOffers(ids),
        retryDue: () => this.offersAwaitingRetry.size > 0,
        log: (l) => this.deps.log(l),
        now: () => this.deps.now(),
        ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}),
        ...(opts.solo ? { solo: opts.solo } : {}),
        ...(this.deps.hubTimeoutMs ? { timeoutMs: this.deps.hubTimeoutMs } : {}),
        onReplayed: (call, r) => this.replayed(call, r),
        onRejected: (call, e) => this.rejected(call, e),
        onNotHeld: (sids, notHeld) => this.applyNotHeld(sids, notHeld),
        onPaused: (p) => this.applyFleetPause(p),
        onAidePin: (p, seq) => this.aidePin?.onSync(p, seq),
        onPinForget: () => this.aidePin?.forget(),
        onStreamHint: (type) => this.hubHint(type),
      });
    }
    this.dispatches = opts.paths ? this.makeDispatches(opts.paths) : undefined;
    const runner = this.deps.headless;
    const runsDir = this.deps.runsDir;
    this.runs =
      runner && runsDir
        ? new HeadlessRuns({
            runner,
            runsDir,
            claudeBin: this.deps.claudeBin ?? "claude",
            meshCommand: this.deps.meshCommand ?? ["mesh"],
            workspaceRoots: () => this.config.workspaceRoots,
            findCheckout: (repo) => this.chooseCheckout(repo),
            staleCheckout: () => this.staleCheckout(),
            logChoice: (k, l) => this.choiceLog.say(k, l),
            link: () => this.link,
            machineId: () => this.link?.credentials()?.machine,
            secrets: () => [this.config.key, this.link?.credentials()?.token].filter((x): x is string => typeof x === "string" && x.length > 0),
            liveCount: () => this.liveCount(),
            maxSessions: () => this.config.maxSessions,
            fleetPaused: () => this.fleetPaused != null,
            upgradeHeld: () => this.deps.upgradeHeld?.() === true,
            pendingCallPaths: () => this.store.pendingCalls().map((c) => c.path),
            sessions: () => this.sessions,
            repoForCwd: (cwd) => this.deps.repoForCwd(cwd),
            registerRunSession: (r) => this.bindRunSession(r),
            endRunSessions: (sids, reason) => this.endRunSessions(sids, reason),
            now: () => this.deps.now(),
            log: (l) => this.deps.log(l),
            notify: (body) => this.ownerNotice(body),
            runActivity: () => this.config.runActivity !== false,
            // RL-65: the hub's features, read at each usage-limit run (a rolled-back hub drops `usageLimit`).
            hubFeatures: async () => {
              const link = this.link;
              if (!link) return undefined;
              const b = await link.rpc<{ features?: unknown }>("GET", "/healthz");
              return Array.isArray(b.features) ? b.features.filter((f): f is string => typeof f === "string") : undefined;
            },
          })
        : undefined;
    const paths = opts.paths;
    this.proposals = paths
      ? new AideProposals({
          paths,
          now: () => this.deps.now(),
          log: (l) => this.deps.log(l),
          sqlite: () => this.aide?.sqliteCtor(),
          link: () => this.link,
          sessions: () => this.sessions,
          isAideSession: (sid) => this.aideSession(sid),
          workspaceRoots: () => this.config.workspaceRoots ?? [],
          findCheckout: (repo) => this.chooseCheckout(repo),
          staleCheckout: () => this.staleCheckout(),
          logChoice: (k, l) => this.choiceLog.say(k, l),
          changed: () => this.events?.invalidate(["aide"]),
          checkoutBehind: (dir) => checkoutBehind(dir, this.checkoutGit(), remoteNameForCwd),
          liveCount: () => this.liveCount(),
          maxSessions: () => this.config.maxSessions,
          tmuxVersion: async () => (this.deps.tmuxVersion ? await this.deps.tmuxVersion() : undefined),
          launcher: () => this.deps.launchRun?.bind(this.deps),
          runs: () => this.runs?.list() ?? [],
          inSession: (pid) => inSession(pid, this.sessions),
          say: (sid, text) => void this.say(sid, text),
          queue: (sid, text) => {
            this.store.queueMessage(sid, text, this.deps.now());
            void this.deliverPending(sid).catch(() => undefined);
          },
          labels: async (sid, labels, mode) => {
            const r = await this.labels({ target: sid, labels, mode });
            return "session" in r ? (r.session.labels ?? []) : [];
          },
          setAutopilot: (sid, level) => void this.setAutopilot(sid, level),
          assignNext: (sid, o) => this.assignNext(sid, o),
          bindStep: (sid, step) => this.bindOffered(sid, step),
          killSuspended: async (sid) => ({ signal: (await this.killSuspended(sid)).signal }),
        })
      : undefined;
    this.aide = paths
      ? new AideHost({
          proposals: () => this.proposals,
          paths,
          now: () => this.deps.now(),
          readAideConfig: () => (this.deps.readAideConfig ? this.deps.readAideConfig() : rawAideKey(paths.daemonConfig)),
          meshCommand: this.deps.meshCommand ?? ["mesh"],
          hook: () => ({ port: this.port, key: this.config.key }),
          sessions: () => this.sessions,
          reconcile: () => void this.reconcile().catch((e) => this.deps.log(`error: ${String(e)}`)),
          readView: (view, q) => this.readView(view, q),
          log: (l) => this.deps.log(l),
          setRole: (sid, role) => this.setRole(sid, role),
          claimPin: () => this.aidePin?.claim() ?? Promise.resolve({ ok: true as const }),
          changed: () => this.events?.invalidate(["aide"]),
        })
      : undefined;
    this.supervisor =
      this.aide && paths
        ? new AideSupervisor(this.aide, {
            paths,
            version: this.version,
            meshCommand: this.deps.meshCommand ?? ["mesh"],
            rules: this.rules,
            now: () => this.deps.now(),
            after: (ms, fn) => this.after(ms, fn),
            readAideConfig: () => (this.deps.readAideConfig ? this.deps.readAideConfig() : rawAideKey(paths.daemonConfig)),
            sessions: () => this.sessions,
            log: (l) => this.deps.log(l),
            tmuxVersion: async () => (this.deps.tmuxVersion ? await this.deps.tmuxVersion() : undefined),
            claudeVersion: async () => (this.deps.claudeVersion ? await this.deps.claudeVersion() : undefined),
            claudeBin: () => this.deps.claudeBin ?? "claude",
            openAideWindow: async (a) => {
              if (!this.deps.openAideWindow) throw new Error("this daemon cannot open a tmux window");
              return await this.deps.openAideWindow(a);
            },
            killAideWindow: async (pane, socket, legacy) => (this.deps.killAideWindow ? await this.deps.killAideWindow(pane, socket, legacy) : false),
            releaseAideClients: async (pane, socket) => (this.deps.releaseAideClients ? await this.deps.releaseAideClients(pane, socket) : 0),
            signal: (pid, sig) => this.deps.signal?.(pid, sig) ?? false,
            endGraceMs: () => this.deps.aideEndGraceMs ?? 5_000,
            paste: (pane, text, server) => this.deps.paste(pane, text, server),
            placeholder: (l) => this.launch(l),
            markWorking: (sid) => this.markWorking(sid),
            reconcile: () => this.reconcile(),
            typed: (text, turn) => this.typed.push({ text, at: this.deps.now(), turn }),
            held: () => this.proposals?.held() ?? false,
            claimPin: () => this.aidePin?.claim() ?? Promise.resolve({ ok: true as const }),
            checkLaunches: () => this.checkLaunches(),
            changed: () => this.events?.invalidate(["aide"]),
            untype: (turn) => {
              this.typed = this.typed.filter((t) => t.turn !== turn);
            },
          })
        : undefined;
    const sup = this.supervisor;
    this.aidePin = sup
      ? new AidePinClient({
          link: () => this.link,
          log: (l) => this.deps.log(l),
          waitMs: () => this.deps.aidePinWaitMs,
          live: () => sup.liveLaunch(),
          moved: (pin) => void sup.movedTo(pin).catch((e: unknown) => this.deps.log(`aide: ${e instanceof Error ? e.message : String(e)}`)),
          // RL-53: read at each use, so a change of daemon.json applies without a restart. A bad
          // `aide` key is `person`, the rule of RL-48.
          scope: () => {
            const c = AideConfig.safeParse(this.deps.readAideConfig ? this.deps.readAideConfig() : paths ? rawAideKey(paths.daemonConfig) : undefined);
            return c.success ? c.data.scope : "person";
          },
        })
      : undefined;
    this.digests =
      this.aide && sup && paths
        ? new AideDigests({
            paths,
            now: () => this.deps.now(),
            sqlite: () => this.aide?.sqliteCtor(),
            readAideConfig: () => (this.deps.readAideConfig ? this.deps.readAideConfig() : rawAideKey(paths.daemonConfig)),
            sessions: () => this.sessions,
            isAideSession: (sid) => this.aideSession(sid),
            kept: () =>
              this.aide?.aideStore
                ?.instructions()
                .filter((i) => i.op === "instruct" && i.state === "kept")
                .map((i) => i.id) ?? [],
            fleetPaused: () => this.fleetPaused != null,
            readAttention: () => this.readAttention(),
            proposals: () => this.proposals?.readAll() ?? [],
            supervisor: () => sup,
            log: (l) => this.deps.log(l),
          })
        : undefined;
    if (sup && this.digests) {
      const digests = this.digests;
      sup.onDigestRunning = (turn, at) => digests.onRunning(turn, at);
    }
  }

  /** RL-45 REQ-AS-10: set or remove the role on a session record (only the daemon sets it). */
  private setRole(sid: string, role: "aide" | undefined): void {
    const i = this.sessions.findIndex((x) => x.sid === sid);
    const cur = this.sessions[i];
    if (!cur || cur.role === role) return;
    const s: Session = { ...cur };
    if (role) s.role = role;
    else delete s.role;
    this.sessions = this.sessions.map((x, j) => (j === i ? s : x));
    this.store.saveSessions([s], this.deps.now());
    this.events?.poke();
  }

  /**
   * The machine's repo inventory (MM-1): under `me` and `all` the repos under the workspace roots
   * plus those of the current sessions; under `steps` always empty (no scan). Never a path.
   */
  private machineRepos(): Repo[] {
    if (this.config.shareSessions === "steps") return [];
    const scan = this.rescan();
    return repoInventory([...scan.repos, ...this.sessions.filter((x) => x.state !== "ended" && !isHidden(x)).map((x) => x.repo)]);
  }

  /**
   * RL-52 REQ-CK-2: the checkout of a repo for a run, a `run` proposal or an MM-3 launch. No
   * workspace roots: none (the dep and the map are not read). Else the `findCheckout` dep (tests),
   * else the ranked chooser over a new scan of the roots (never the cached scan of `rescan`).
   */
  private async chooseCheckout(repo: string): Promise<CheckoutChoice | undefined> {
    if (this.config.workspaceRoots.length === 0) return undefined;
    if (this.deps.findCheckout) {
      const dir = this.deps.findCheckout(repo);
      return dir ? { dir, repo: this.deps.repoForCwd(dir) ?? { id: repo, name: basename(repo) }, why: "dep", candidates: 1 } : undefined;
    }
    return await chooseCheckout(repo, { roots: this.config.workspaceRoots, map: this.checkoutMap, git: this.checkoutGit(), log: (l, k) => (k === undefined ? this.deps.log(l) : this.choiceLog.say(k, l)) });
  }

  /** RL-52 REQ-CK-4: the `staleCheckout` key, with its defaults. */
  private staleCheckout(): StaleCheckout {
    return this.config.staleCheckout ?? STALE_CHECKOUT_DEFAULT;
  }

  /** RL-5, RL-52: the git runner of the catalog pushes and the checkout checks. */
  private checkoutGit(): GitRun {
    const headless = this.deps.headless;
    return (cwd, args) => (this.deps.git ? this.deps.git(cwd, args) : headless ? headless.git(cwd, args) : runCommand("git", args, { cwd, timeoutMs: 60_000 }));
  }

  /**
   * The scan of the workspace roots, redone when older than REPO_SCAN_MS (never under `steps`).
   * RL-52 REQ-CK-3: the checkouts in rank order (the best one of each repo first), with the valid
   * mapped folders that the scan did not find.
   */
  private rescan(): NonNullable<Daemon["repoScan"]> {
    const now = this.deps.now();
    if (!this.repoScan || now - this.repoScan.at >= REPO_SCAN_MS) {
      const roots = this.config.workspaceRoots;
      const found = findCheckouts(roots);
      const mapped = roots.length ? mappedCheckouts(this.checkoutMap) : [];
      for (const m of mapped) if (!found.some((c) => c.dir === m.dir)) found.push(m);
      const checkouts = orderCheckouts(found, new Set(mapped.map((m) => m.dir)));
      // The default deps set `scanRepos`, which sees only the roots: the mapped repos are added here.
      const repos = repoInventory([...(this.deps.scanRepos ? this.deps.scanRepos(roots) : checkouts.map((c) => c.repo)), ...mapped.map((m) => m.repo)]);
      const agents = (this.deps.scanAgents ?? scanAgents)(checkouts);
      this.repoScan = { at: now, repos, agents, checkouts, seq: ++this.scanSeq };
    }
    return this.repoScan;
  }

  /**
   * RL-5: the agent files of the machine's repos. Under `steps` nothing is read and nothing is sent
   * (the key stays absent); copies the hub stored earlier are kept there and shown to nobody.
   */
  private machineAgents(): AgentReport[] | undefined {
    if (this.config.shareSessions === "steps") return undefined;
    return this.rescan().agents;
  }

  /**
   * RL-5: the catalog pushes of the current scan (`seq`): whether the pass is finished, the pushes
   * the hub settled (accepted or refused with a 4xx) as `repo\ncommit\ndigest`, and when a pass that
   * hit a 5xx or no answer may run again. A new scan starts a fresh record.
   */
  private catalogRound: { seq: number; done: boolean; settled: Set<string>; retryAt: number; backoffMs: number } | undefined;
  private pushing: Promise<void> | undefined;

  /**
   * RL-5: after a sync that followed a new rescan, push the committed definitions of the catalog
   * sources this machine has checked out. Errors never fail the sync; a failed listing is retried
   * at the next rescan.
   */
  private catalogPass(): Promise<void> {
    if (this.pushing) return this.pushing;
    this.pushing = this.catalogPassOnce().finally(() => {
      this.pushing = undefined;
    });
    return this.pushing;
  }

  private async catalogPassOnce(): Promise<void> {
    const link = this.link;
    const scan = this.repoScan;
    if (this.config.shareSessions === "steps" || !link || !scan) return;
    if (this.catalogRound?.seq !== scan.seq) this.catalogRound = { seq: scan.seq, done: false, settled: new Set(), retryAt: 0, backoffMs: CATALOG_RETRY_MIN_MS };
    const round = this.catalogRound;
    if (round.done || this.deps.now() < round.retryAt) return;
    round.done = true;
    let sources: CatalogSourceView[];
    try {
      sources = (await link.rpc<{ sources: CatalogSourceView[] }>("GET", "/v1/catalog-sources")).sources ?? [];
    } catch {
      return; // an older hub (404) or no answer: skipped until the next rescan
    }
    const pushes = await catalogPushes({ sources, checkouts: scan.checkouts, git: this.checkoutGit(), remoteName: remoteNameForCwd, log: (l) => this.deps.log(l) });
    let failed = false;
    for (const push of pushes) {
      const digest = catalogDigest(push.defs.map((d) => ({ path: d.path, hash: agentFileHash(d.text) })));
      const what = `${push.repo}\n${push.commit}\n${digest}`;
      if (round.settled.has(what)) continue;
      const key = `catalog-${createHash("sha256").update(push.repo).digest("hex").slice(0, 12)}-${push.commit}-${digest.slice(0, 12)}`;
      try {
        await link.rpc("POST", "/v1/catalog-sources/push", push, key);
        round.settled.add(what);
      } catch (e) {
        if (e instanceof HubRpcError && e.status < 500) {
          // A refusal (4xx) is deterministic: not sent again before the next rescan.
          round.settled.add(what);
          this.deps.log(`catalog push of ${push.repo} refused: ${e.message}`);
        } else {
          failed = true;
          this.deps.log(`catalog push of ${push.repo} failed: ${String(e instanceof Error ? e.message : e)}`);
        }
      }
    }
    if (failed) {
      // No answer or a 5xx: the unsettled pushes are tried again after a back-off (30 s doubling to
      // 15 min); a new scan resets it.
      round.done = false;
      round.retryAt = this.deps.now() + round.backoffMs;
      round.backoffMs = Math.min(round.backoffMs * 2, CATALOG_RETRY_MAX_MS);
    }
  }

  /** A call queued while offline went through: write the hub's fuller record over the local one. */
  private replayed(call: PendingCall, result: unknown): void {
    this.deps.log(`sent ${call.label} (queued while the hub was offline)`);
    if (!call.cwd || !call.path.endsWith("/done")) return;
    const r = result as Partial<DoneResult>;
    const files = [...(r.record ? [r.record] : []), ...(r.files ?? [])];
    if (files.length) writeTrail(call.cwd, files);
  }

  /** The hub refused a queued call (e.g. the step was taken over meanwhile): tell the person, keep both. */
  private rejected(call: PendingCall, e: HubRpcError): void {
    if (notifyChannels(this.config).any) void this.deps.notify("mesh", `${call.label} (made offline) was refused by the hub: ${e.message}`).catch(() => undefined);
    const m = /^\/v1\/steps\/([^/]+)\/done$/.exec(call.path);
    if (m && this.link) {
      const summary = String(call.body.summary ?? "");
      void this.link
        .rpc("POST", `/v1/steps/${m[1]}/note`, { text: `Result recorded offline and refused by the hub (${e.message}): ${summary}`.slice(0, 7900) }, `${call.key}:note`)
        .catch(() => undefined);
    }
  }

  /** RL-67: the dispatch engine over this daemon's sessions and message queue. */
  private makeDispatches(paths: MeshPaths): Dispatches {
    const file = join(paths.stateDir, "dispatch.db");
    return new Dispatches({
      open: () => DispatchStore.open(file),
      exists: () => existsSync(file),
      now: () => this.deps.now(),
      log: (l) => this.deps.log(l),
      after: (ms, fn) => (this.deps.after ? this.deps.after(ms, fn) : void setTimeout(fn, ms).unref()),
      sessions: () => this.sessions,
      refused: (sid) => (this.aideSession(sid) ? "is the aide; ask it without the @" : this.quiet(sid) ? "is a headless run" : undefined),
      aideConfig: () => (this.deps.readAideConfig ? this.deps.readAideConfig() : rawAideKey(paths.daemonConfig)),
      git: this.checkoutGit(),
      remoteName: remoteNameForCwd,
      stale: () => this.staleCheckout(),
      liveCount: () => this.liveCount(),
      maxSessions: () => this.config.maxSessions,
      upgradeHeld: () => this.deps.upgradeHeld?.() === true,
      start: this.deps.startSession ? (o) => (this.deps.startSession as StartSession)(o) : undefined,
      launch: (l) => this.launch(l),
      queue: (sid, text) => this.store.queueMessage(sid, text, this.deps.now()),
      message: (id) => this.store.message(id),
      messagesLike: (sid, text, since) => this.store.messagesLike(sid, text, since),
      deliver: (sid) => void this.deliverPending(sid).catch((e: unknown) => this.deps.log(`dispatch: ${String(e)}`)),
      blocked: (sid) => this.pasteWaits.get(sid),
      changed: () => this.events?.poke(),
    });
  }

  async start(port = this.config.port): Promise<void> {
    this.sessions = this.store.loadSessions();
    // RL-44: the launches of aide.db (when it exists) and the restart check of the bound one.
    await this.aide?.load(this.sessions);
    // RL-45: the supervised aide's state, lost launches and timers.
    await this.supervisor?.load();
    // RL-30: the window of runs this daemon sends starts with the first 0.1.47 daemon; then the
    // finished runs a restart left unsent are sent or get their timer.
    this.agentRunsSince();
    this.sweepAgentRuns();
    // RL-1: adopt live runs, reap ended ones, queue queued ones again (runs outlive the daemon).
    this.runs?.load();
    // RL-8: run sessions left live by a finished run (also by v0.1.21) end now.
    this.runs?.sweepLeftovers();
    // RL-59 WP3: the local event stream.
    this.events = new EventStream({ snapshot: () => this.snapshot(), status: () => this.status(), log: (l) => this.deps.log(l) }, {
      // RL-59 T2: the safety sweep for status-only changes, every 3 s while a client listens (measured
      // about 0.08 ms CPU per sweep with 30 sessions, 0.24 ms with 100).
      sweepMs: 3_000,
      ...this.deps.events,
      bootId: this.bootId,
    });
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve, reject) => {
      this.server?.once("error", reject);
      this.server?.listen(port, "127.0.0.1", () => resolve());
    });
    const addr = this.server.address();
    this.port = typeof addr === "object" && addr ? addr.port : port;
    const every = (ms: number, fn: () => Promise<unknown> | unknown) => {
      if (ms > 0) this.timers.push(setInterval(() => void Promise.resolve(fn()).catch((e) => this.deps.log(`error: ${String(e)}`)), ms));
    };
    every(this.intervals.reconcileMs, () => this.reconcile());
    every(this.intervals.transcriptMs, () => {
      this.checkTranscripts();
      // RL-62 REQ-62-20: resolve stored lineage hints, read transcript heads.
      this.checkLineage();
    });
    every(this.intervals.tickMs, () => this.tick());
    every(this.intervals.deliveryMs, () => this.deliverPending());
    every(this.intervals.deliveryMs * 3, () => this.link?.pullInbox());
    every(this.intervals.tickMs * 40, () => this.backfill());
    // RL-26: kept headless offers whose offer ended are removed (at start, then hourly).
    every(this.intervals.reconcileMs > 0 ? KEPT_SWEEP_MS : 0, () => this.sweepKeptOffers());
    void this.sweepKeptOffers().catch(() => undefined);
    every(USAGE_POLL_MS, () => this.pollUsage());
    void this.pollUsage();
    // RL-33: the release check (first one 60 s from now, or when a fresh cache turns an hour old).
    this.updates.start();
    if (this.link) {
      this.link.credentials();
      if (this.intervals.reconcileMs > 0) this.link.startStream();
    }
    void this.deps
      .claudeVersion?.()
      .then((v) => (this.claudeCode = v))
      .catch(() => undefined);
    if (this.intervals.reconcileMs > 0) {
      this.backfillTimer = setTimeout(() => {
        this.backfillTimer = undefined;
        this.backfill();
      }, 2_000);
      this.backfillTimer.unref();
    }
    // RL-67 REQ-DP-17: the open dispatches go on. A file that does not open stops only the dispatches.
    await this.dispatches?.load().catch((e: unknown) => this.deps.log(`dispatch.db: ${String(e)}`));
    void this.reconcile()
      // RL-45 REQ-AS-2: `start: "up"` after the first reconcile.
      .then(() => this.supervisor?.startUp())
      .catch((e) => this.deps.log(`error: ${String(e)}`));
    this.deps.log(`mesh daemon listening on 127.0.0.1:${this.port}`);
  }

  async stop(): Promise<void> {
    this.link?.stop();
    this.updates.stop();
    if (this.alertTimer) clearTimeout(this.alertTimer);
    this.alertTimer = undefined;
    if (this.backfillTimer) clearTimeout(this.backfillTimer);
    this.backfillTimer = undefined;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.events?.close();
    if (this.server) {
      this.server.closeAllConnections();
      await new Promise<void>((r) => this.server?.close(() => r()));
    }
    this.server = undefined;
    this.supervisor?.close();
    this.digests?.close();
    this.proposals?.close();
    this.aide?.close();
    this.dispatches?.close();
  }

  // ---------- state ----------

  private commit(result: Result): void {
    const before = new Map(this.sessions.map((s) => [s.sid, s]));
    this.sessions = result.sessions;
    // RL-44 REQ-AD-5: bind, move or end the aide's launch in the same synchronous step.
    this.aide?.afterCommit();
    if (result.changed.length === 0) return;
    // RL-14: every change closes the session's open state-time interval.
    const now = this.deps.now();
    const touched = new Set(result.changed);
    this.sessions = this.sessions.map((s) => (touched.has(s.sid) ? accrue(before.get(s.sid), s, now) : s));
    const changed = this.sessions.filter((s) => result.changed.includes(s.sid));
    for (const s of changed) {
      // MM-2: a session recorded for the first time gets its checkout's labels.
      if (!before.has(s.sid) && s.labels === undefined && s.cwd) {
        const l = initialLabels(s.cwd, (k) => this.store.checkoutLabels(k), (line) => this.deps.log(line));
        if (l?.length) s.labels = l;
      }
      if (!s.repo && s.cwd) {
        const repo = this.deps.repoForCwd(s.cwd);
        if (repo) s.repo = repo;
      }
    }
    this.store.saveSessions(changed, this.deps.now());
    for (const s of changed) {
      this.maybeNotify(before.get(s.sid), s);
      this.observe(before.get(s.sid), s);
    }
    this.events?.poke();
  }

  /** Spool hub events for sessions that hold a step (others stay private, plan Q5). */
  private observe(prev: Session | undefined, s: Session): void {
    if (!this.link || (!s.step && !prev?.step)) return;
    // A placeholder for a window `mesh run` opened is not a session yet.
    if (s.launching || isHidden(s)) return;
    const at = this.deps.now();
    const base = { sid: s.sid, ...(s.step ? { step: s.step } : {}) };
    const add = (type: string, payload: Record<string, unknown> = {}) => this.link?.enqueue({ id: randomUUID(), at, type, ...base, payload: { repo: s.repo?.name, ...payload } });
    if (s.step && !this.provenanceSent.has(`${s.sid}:${s.step}`)) {
      this.provenanceSent.add(`${s.sid}:${s.step}`);
      add("session.provenance", this.provenance(s));
    }
    if (prev && s.claudeSessionIds.length > prev.claudeSessionIds.length) add("session.rebound");
    // Turns are counted from the session's turn counter, so a pasted prompt (state already
    // "working") still counts; delivered = no new human prompt.
    if (s.turns > (prev?.turns ?? 0)) add("session.turn_started", { delivered: s.humanPrompts === (prev?.humanPrompts ?? 0), ...(s.model ? { model: s.model } : {}) });
    if (prev?.state === s.state && prev?.needs === s.needs) return;
    if ((s.state === "idle" || s.state === "needs_you") && prev?.state === "working") add("session.turn_stopped", { ...(s.effort ? { effort: s.effort } : {}), ...(s.permissionMode ? { permission_mode: s.permissionMode } : {}) });
    if (s.state === "needs_you") add("session.waiting", { needs: s.needs });
    else if (s.state === "stalled") add("session.stalled");
    else if (s.state === "ended") add("session.ended", { reason: s.endedReason });
  }

  /** Where this session's work came from (M4, R2): hashes and versions, never file contents. */
  provenance(s: Session): Record<string, unknown> {
    let harness: Harness | undefined;
    try {
      harness = this.deps.harness?.(s.cwd, this.version);
    } catch (e) {
      this.deps.log(`harness hash failed for ${s.cwd}: ${String(e)}`);
    }
    const commit = headCommit(s.cwd);
    return {
      ...(this.claudeCode ? { claude_code: this.claudeCode } : {}),
      ...(harness ? { harness } : {}),
      ...(commit ? { repo_commit: commit } : {}),
      mesh: this.version,
      ...(s.model ? { model: s.model } : {}),
    };
  }

  // ---------- workflow capture (M4, decision 11) ----------

  private captureSubagent(kind: "SubagentStart" | "SubagentStop", ev: HookEvent): void {
    const id = ev.agentId;
    if (!id) return;
    const s = this.sessions.find((x) => x.claudeSessionIds.includes(ev.claudeSessionId));
    const prev = this.store.agentRun(id);
    const run: AgentRun = {
      ...(prev ?? {}),
      agentId: id,
      claudeSessionId: ev.claudeSessionId,
      cwd: ev.cwd || prev?.cwd || s?.cwd || "",
      role: ev.agentType || prev?.role || "agent",
      ...(s ? { sid: s.sid } : {}),
    };
    if (kind === "SubagentStart") {
      if (run.startedAt === undefined) run.startedAt = ev.at;
      this.store.saveAgentRun(run, prev ? parseLabel(prev.label, prev.role)?.key : undefined, ev.at);
      return;
    }
    run.finishedAt = ev.at;
    // RL-30 REQ-AGRUN-9: the step the session holds now goes with the run's event.
    if (s?.step) run.step = s.step;
    this.store.saveAgentRun(run, parseLabel(run.label, run.role)?.key, ev.at);
    const path = ev.agentTranscriptPath;
    if (!path) {
      // RL-30 REQ-AGRUN-11: a Task subagent has no workflow state; it is due 15 s after it finished.
      this.after(AGENT_DUE_MS, () => this.sendRunIfDue(id, true));
      return;
    }
    this.enrichAgent(id, path);
    // Claude Code may write the journal's result line just after the hook; look again shortly. At
    // 15 s the run is due whatever its state (RL-30).
    this.after(2_000, () => this.enrichAgent(id, path));
    this.after(AGENT_DUE_MS, () => {
      this.enrichAgent(id, path);
      this.sendRunIfDue(id, true);
    });
  }

  private after(ms: number, fn: () => void): void {
    const run = () => {
      try {
        fn();
      } catch (e) {
        this.deps.log(`error: ${String(e)}`);
      }
    };
    if (this.deps.after) this.deps.after(ms, run);
    else setTimeout(run, ms).unref();
  }

  /** RL-30: when the first 0.1.47 daemon on this machine started; earlier runs are never sent (REQ-AGRUN-1). */
  private agentRunsSince(): number {
    const v = this.store.getKv("agent_runs_since");
    if (v !== undefined && Number.isFinite(Number(v))) return Number(v);
    const now = this.deps.now();
    this.store.setKv("agent_runs_since", String(now));
    return now;
  }

  /** RL-30: keyless runs (and skill uses) leave the machine only from a step holder, or under level `all`. */
  private shared(step: string | undefined): boolean {
    return step !== undefined || this.config.shareSessions === "all";
  }

  private sendRunIfDue(id: string, force = false): void {
    const run = this.store.agentRun(id);
    if (run) this.sendIfDue(run, force);
  }

  /**
   * RL-30 REQ-AGRUN-1, -11, -12: enqueue a finished run's `agent.finished` once it is due (a final
   * state, or `force` at 15 s), keyed or shared; mark it `sent` in the same store write. A run that
   * is not shared, or due while there are no hub credentials, is marked `sent` and dropped.
   */
  sendIfDue(run: AgentRun, force = false): void {
    if (run.sent || run.finishedAt === undefined || run.finishedAt < this.agentRunsSince()) return;
    const due = force || run.state === "done" || run.state === "error" || this.deps.now() >= run.finishedAt + AGENT_DUE_MS;
    if (!due) return;
    const key = parseLabel(run.label, run.role)?.key;
    const sent: AgentRun = { ...run, sent: true };
    this.store.db.transaction(() => {
      if (key || this.shared(run.step)) {
        this.link?.enqueue({
          id: agentEventId(run.agentId),
          at: run.finishedAt as number,
          type: "agent.finished",
          ...(run.sid ? { sid: run.sid } : {}),
          ...(run.step ? { step: run.step } : {}),
          payload: agentFinishedPayload(run, key, this.deps.repoForCwd(run.cwd)?.name),
        });
      }
      this.store.saveAgentRun(sent, key, this.deps.now());
    });
  }

  /** RL-30 REQ-AGRUN-11: send every due, unsent run of the window; a timer for each one not due yet. */
  sweepAgentRuns(): void {
    const since = this.agentRunsSince();
    const now = this.deps.now();
    for (const run of this.store.agentRunsSavedSince(since)) {
      if (run.sent || run.finishedAt === undefined || run.finishedAt < since) continue;
      if (now >= run.finishedAt + AGENT_DUE_MS || run.state === "done" || run.state === "error") this.sendIfDue(run, true);
      else if (!this.sweepTimers.has(run.agentId)) {
        this.sweepTimers.add(run.agentId);
        this.after(run.finishedAt + AGENT_DUE_MS - now, () => {
          this.sweepTimers.delete(run.agentId);
          this.sendRunIfDue(run.agentId, true);
        });
      }
    }
  }

  private sweepTimers = new Set<string>();

  // ---------- skills (RL-30, EA4) ----------

  /**
   * RL-30 REQ-SKILL-3 to -8: a Skill tool call (PostToolUse) or a typed `/<name>` (UserPromptExpansion)
   * is one skill use: `session.skill_used` when shared, and the name on its subagent run. Only the
   * name is kept, never arguments, the tool response or the prompt.
   */
  private captureSkill(kind: "PostToolUse" | "UserPromptExpansion", ev: HookEvent): void {
    let skill: string | undefined;
    let source: "tool" | "command";
    let id: string;
    if (kind === "PostToolUse") {
      if (ev.toolName !== "Skill" || !ev.skill) return;
      skill = ev.skill;
      source = "tool";
      id = ev.toolUseId ? skillEventId(ev.claudeSessionId, ev.toolUseId) : randomUUID();
    } else {
      if (ev.expansionType !== "slash_command" || ev.commandName === undefined) return;
      const name = ev.commandName.replace(/^\//, "");
      if (!SKILL_NAME.test(name)) return;
      skill = name;
      source = "command";
      id = ev.promptId ? skillEventId(ev.claudeSessionId, "prompt", ev.promptId) : randomUUID();
    }
    const s = this.sessions.find((x) => x.claudeSessionIds.includes(ev.claudeSessionId));
    let run: AgentRun | undefined;
    if (ev.agentId) {
      const prev = this.store.agentRun(ev.agentId);
      run = prev ?? { agentId: ev.agentId, claudeSessionId: ev.claudeSessionId, cwd: ev.cwd, role: "agent", ...(s ? { sid: s.sid } : {}) };
      // A name after the run's event is its own skill use only (REQ-SKILL-6).
      if (!run.sent && !(run.skills ?? []).includes(skill) && (run.skills?.length ?? 0) < RUN_SKILLS_MAX) {
        run = { ...run, skills: [...(run.skills ?? []), skill] };
        this.store.saveAgentRun(run, parseLabel(run.label, run.role)?.key, this.deps.now());
      }
    }
    if (!this.shared(s?.step)) return;
    const model = ev.model ?? run?.model ?? s?.model;
    const repo = this.deps.repoForCwd(ev.cwd)?.name;
    this.link?.enqueue({
      id,
      at: ev.at,
      type: "session.skill_used",
      ...(s ? { sid: s.sid } : {}),
      ...(s?.step ? { step: s.step } : {}),
      payload: { skill, source, ...(repo ? { repo } : {}), ...(model ? { model } : {}), ...(ev.agentId ? { agent: ev.agentId } : {}) },
    });
  }

  enrichAgent(id: string, transcriptPath: string): void {
    const run = this.store.agentRun(id);
    if (!run || !this.deps.readAgent) return;
    let f: ReturnType<typeof readAgentFiles>;
    try {
      f = this.deps.readAgent(transcriptPath, id);
    } catch (e) {
      this.deps.log(`could not read Claude Code's files for agent ${id}: ${String(e)}`);
      return;
    }
    const { roleFromMeta, ...fields } = f;
    const merged: AgentRun = { ...run, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) };
    // The hooks' times are on mesh's clock; keep them.
    if (run.startedAt !== undefined) merged.startedAt = run.startedAt;
    if (run.finishedAt !== undefined) merged.finishedAt = run.finishedAt;
    if ((run.role === "agent" || !run.role) && roleFromMeta) merged.role = roleFromMeta;
    this.saveAndRender(merged, JSON.stringify(merged) !== JSON.stringify(run));
  }

  private saveAndRender(run: AgentRun, changed: boolean): void {
    const key = parseLabel(run.label, run.role)?.key;
    this.store.saveAgentRun(run, key, this.deps.now());
    if (key && changed) this.renderAgentKey(key, run.cwd);
    // RL-30 REQ-AGRUN-11: sent once due (a final state here; else the 15 s timer or a sweep).
    if (run.state === "done" || run.state === "error") this.sendIfDue(run);
  }

  /** Re-render the pending records of one key for the repo `cwd` belongs to. */
  private renderAgentKey(key: string, cwd: string): void {
    const git = findGitDir(cwd);
    if (!git) return;
    const common = commonDir(git);
    const runs = this.store.agentRunsFor(key).filter((r) => {
      const g = findGitDir(r.cwd);
      return g !== undefined && commonDir(g) === common;
    });
    writePending(cwd, key, agentRecords(runs));
  }

  /** Import workflow runs Claude Code recorded while the daemon was down or missed a hook. */
  backfill(): void {
    if (!this.deps.scanRuns) return;
    const now = this.deps.now();
    const since = Number(this.store.getKv("backfill_at") ?? now - 7 * 86_400_000);
    let runs: AgentRun[];
    try {
      runs = this.deps.scanRuns(since);
    } catch (e) {
      this.deps.log(`backfill failed: ${String(e)}`);
      return;
    }
    const keys = new Map<string, string>();
    for (const r of runs) {
      const prev = this.store.agentRun(r.agentId);
      const merged: AgentRun = prev ? { ...r, ...Object.fromEntries(Object.entries(prev).filter(([, v]) => v !== undefined)), result: prev.result ?? r.result } : r;
      if (merged.result === undefined) delete merged.result;
      const changed = JSON.stringify(merged) !== JSON.stringify(prev);
      if (!changed) continue;
      this.saveAndRender(merged, false);
      const key = parseLabel(merged.label, merged.role)?.key;
      if (key) keys.set(`${key}\u0000${merged.cwd}`, merged.cwd);
    }
    for (const [k, cwd] of keys) this.renderAgentKey(k.split("\u0000")[0] as string, cwd);
    if (runs.length) this.deps.log(`backfill: ${runs.length} workflow agent(s) checked, ${keys.size} record set(s) updated`);
    // Overlap two hours: runs still writing their files are looked at again.
    this.store.setKv("backfill_at", String(Math.max(since, now - 2 * 3_600_000)));
    this.sweepAgentRuns();
  }

  /** Change a session outside the reducers (tool calls, autopilot). */
  update(sid: string, patch: Partial<Session> & { clearStep?: boolean }): Session | undefined {
    const i = this.sessions.findIndex((x) => x.sid === sid);
    if (i < 0) return undefined;
    const { clearStep, ...rest } = patch;
    const s: Session = { ...(this.sessions[i] as Session), ...rest };
    if (clearStep) {
      delete s.step;
      delete s.nudges;
      delete s.escalated;
    }
    for (const k of Object.keys(s) as (keyof Session)[]) if (s[k] === undefined) delete s[k];
    this.commit({ sessions: this.sessions.map((x) => (x.sid === sid ? s : x)), changed: [sid] });
    void this.link?.flush();
    return s;
  }

  autopilotOf(s: Session): "off" | "nudge" | "chain" {
    return s.autopilot ?? this.config.autopilot;
  }

  /** A message from the hub inbox: queue it for local delivery. */
  private receive(m: InboxMessage, hub: string): "queued" | "unknown" | "handling" {
    // MM-3: a machine-wide message (no session) is an offer the daemon handles itself.
    if (m.toSid === "") {
      // RL-25: an alert notice for this machine's person.
      if (m.kind === "alert") {
        void this.handleAlert(m).catch((e) => this.deps.log(`alert ${m.id}: ${String(e)}`));
        return "handling";
      }
      // RL-26: a stop of a headless run or of a session, handled once per message as offers are.
      if (m.kind === "run_stop" || m.kind === "stop") {
        void this.handleStop(m).catch((e) => this.deps.log(`${m.kind} ${m.id}: ${String(e)}`));
        return "handling";
      }
      if (m.kind !== "offer") return "unknown";
      void this.handleOffer(m)
        .catch((e) => this.deps.log(`offer ${m.id}: ${String(e)}`))
        // RL-59 WP3: an offer arrived (or was handled): clients re-read their offers.
        .finally(() => this.events?.invalidate(["offers", "attention"]));
      return "handling";
    }
    const s = this.sessions.find((x) => x.sid === m.toSid && x.state !== "ended");
    // RL-44 REQ-AD-9: a message for an aide session is handled as one for an unknown session.
    if (!s || this.aideSession(s.sid)) return "unknown";
    const goal = typeof m.data?.goal === "string" ? m.data.goal : undefined;
    if (m.kind === "plan_approved" && goal) {
      if (s.step === `${goal}.design`) this.update(s.sid, { clearStep: true });
      void this.link
        ?.rpc<{ files: { path: string; text: string }[] }>("GET", `/v1/goals/${encodeURIComponent(goal)}/files`)
        .then(({ files }) => writeTrail(s.cwd, files.filter((f) => f.path.endsWith(`plan.v${String(m.data?.version)}.yaml`) || f.path.endsWith("/steps/design.md"))))
        .catch((e) => this.deps.log(`could not write the approved plan for ${goal}: ${String(e)}`));
    }
    this.store.queueMessage(s.sid, m.text, this.deps.now(), { hub, id: m.id });
    void this.deliverPending(s.sid).catch(() => undefined);
    return "queued";
  }

  /** RL-26: tell the machine's owner through the configured channels. */
  private async ownerNotice(body: string): Promise<void> {
    if (notifyChannels(this.config).any) await this.deps.notify("mesh", body);
  }

  /** RL-26: a `run_stop` or `stop` message (acked once; a retried pull never stops twice). */
  private async handleStop(m: InboxMessage): Promise<void> {
    if (this.offersHandled.has(m.id)) return await this.ackHandled(m.id);
    if (this.offersInFlight.has(m.id)) return;
    this.offersInFlight.add(m.id);
    try {
      const d = m.data ?? {};
      const str = (v: unknown) => (typeof v === "string" ? v : undefined);
      const by = str(d.by) ?? m.fromUser;
      const via = str(d.via);
      const reason = str(d.reason) ?? "";
      const tail = via ? ` (via ${via})` : "";
      if (m.kind === "run_stop") {
        const step = str(d.step);
        const outcome = step && this.runs ? this.runs.stop(step, { runId: str(d.runId), reason, by, via }) : "no-run";
        // A killed run's notice comes when it has finished (it names kept commits).
        if (outcome !== "killed") await this.ownerNotice(`@${by} stopped the headless run of ${step ?? "?"}: ${reason}${tail}`);
        return await this.ackOffer(m, "delivered", outcome);
      }
      const r = await this.stopSession(str(d.sid) ?? "", d.mode === "end" ? "end" : "interrupt", { by, reason });
      if (r.acted) await this.ownerNotice(`@${by} ${d.mode === "end" ? "ended" : "interrupted"} ${r.name}: ${reason}${tail}`);
      return await this.ackOffer(m, r.state, r.method);
    } finally {
      this.offersInFlight.delete(m.id);
    }
  }

  /**
   * RL-39: kill a suspended (Ctrl+Z) Claude of this machine that its person chose in the list or with
   * `mesh kill`. Only a session marked suspended whose process /proc still reports stopped: SIGTERM, then
   * SIGCONT (a stopped process takes its SIGTERM only once it continues); a process still alive after
   * `KILL_GRACE_MS` gets SIGKILL. The session ends as "killed by you". Its transcript stays on disk.
   */
  async killSuspended(sid: string): Promise<{ session: Session; signal: "SIGTERM" | "SIGKILL" }> {
    const s = this.sessions.find((x) => x.sid === sid && x.state !== "ended");
    if (!s) throw new HttpError(404, "no live session with that id");
    const name = sessionName(s);
    if (!s.suspended || s.pid === undefined) throw new HttpError(409, `${name} is not suspended; only a suspended (Ctrl+Z) session can be killed`);
    const pid = s.pid;
    // The flag is from the last reconcile: ask /proc again, so a session resumed since is never killed.
    const now = this.stoppedOf([pid])?.get(pid);
    if (now !== true) throw new HttpError(409, now === false ? `${name} runs again (pid ${pid}); not killed` : `cannot read the state of pid ${pid}; not killed`);
    return await this.terminate(s, true, "suspended");
  }

  /**
   * Kill a live session's Claude that its person chose in the list: `idle` (the `x` key) kills a suspended or an idle
   * session, `any` (the `X` key, after a confirm) any live one. A suspended session goes through `killSuspended`.
   * The same pid check, SIGTERM, grace and SIGKILL; the session ends as "killed by you".
   */
  async killSession(sid: string, scope: "idle" | "any"): Promise<{ session: Session; signal: "SIGTERM" | "SIGKILL" }> {
    const s = this.sessions.find((x) => x.sid === sid && x.state !== "ended");
    if (!s) throw new HttpError(404, "no live session with that id");
    if (s.suspended) return await this.killSuspended(sid);
    const name = sessionName(s);
    if (s.pid === undefined) throw new HttpError(409, `${name} has no known pid; not killed`);
    if (scope === "idle" && s.state !== "idle") throw new HttpError(409, `${name} is ${s.state.replace("_", " ")}, not idle; X kills any session`);
    return await this.terminate(s, false, s.state);
  }

  /** RL-39: the pid check and the signals of a kill; `stopped`: the process is stopped, so it gets SIGCONT too. */
  private async terminate(s: Session, stopped: boolean, what: string): Promise<{ session: Session; signal: "SIGTERM" | "SIGKILL" }> {
    const sid = s.sid;
    const name = sessionName(s);
    const pid = s.pid as number;
    // RL-39 r1 M1: the pid must still be this session's Claude (not a reused pid): `claude agents`
    // lists it, with one of the session's Claude ids when it names one.
    const listed = (await this.deps.listAgents())?.find((e) => e.pid === pid);
    if (!listed || (listed.sessionId !== undefined && !s.claudeSessionIds.includes(listed.sessionId))) {
      throw new HttpError(409, `pid ${pid} is no longer ${name}'s Claude; not killed`);
    }
    const signal = this.deps.signal;
    if (!signal) throw new HttpError(501, "this daemon cannot send signals");
    // RL-45 REQ-AS-3: a kill of the supervised aide is a daemon end, not a crash.
    this.supervisor?.beforeKill(sid);
    if (!signal(pid, "SIGTERM")) throw new HttpError(409, `could not signal pid ${pid}`);
    if (stopped) signal(pid, "SIGCONT");
    let used: "SIGTERM" | "SIGKILL" = "SIGTERM";
    const alive = this.deps.alive ?? (() => false);
    const until = Date.now() + (this.deps.killGraceMs ?? KILL_GRACE_MS);
    while (alive(pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    if (alive(pid)) {
      signal(pid, "SIGKILL");
      used = "SIGKILL";
    }
    this.deps.log(`killed ${what} session ${name} (pid ${pid}, ${used})`);
    // RL-39 r1 M2: like a remote stop, the hub hears of it at once (a step it held pauses from now).
    this.endRunSessions(new Set([sid]), "killed by you");
    return { session: this.sessions.find((x) => x.sid === sid) as Session, signal: used };
  }

  /**
   * RL-26: interrupt (the agent's interrupt key in its tmux pane) or end (interrupt, then SIGTERM
   * to the agent process; a background session: `claude stop <bgId>`) a local session, only when
   * this machine's own config allows remote stops.
   */
  private async stopSession(sid: string, mode: "interrupt" | "end", o: { by: string; reason: string }): Promise<{ state: "delivered" | "failed"; method: string; acted: boolean; name: string }> {
    const fail = (method: string, name = sid) => ({ state: "failed" as const, method, acted: false, name });
    if (this.config.remoteStop !== true) {
      this.deps.log(`stop of ${sid} refused: remoteStop is off on this machine`);
      return fail("stop-refused");
    }
    const s = this.sessions.find((x) => x.sid === sid && x.state !== "ended");
    if (!s) return fail("no-session");
    const name = sessionName(s);
    const server = { socketPath: s.tmuxSocket };
    // RL-37: a suspended session's pane shows another program now; the key would reach that one.
    const interrupt = async () => (s.pane && !s.suspended && this.deps.sendKey ? await this.deps.sendKey(s.pane, "Escape", server) : false);
    if (mode === "interrupt") {
      if (s.suspended) return fail("suspended", name);
      if (!s.pane || !(await interrupt())) return fail("no-pane", name);
      return { state: "delivered", method: "interrupted", acted: true, name };
    }
    // RL-37: a suspended session with no pane on record can still be ended by its pid.
    if (s.pane || (s.suspended && s.pid !== undefined)) {
      await interrupt();
      if (s.pid === undefined || !this.deps.signal?.(s.pid, "SIGTERM")) return fail("no-pane", name);
      // RL-37: a stopped process takes its SIGTERM only once it continues.
      if (s.suspended) this.deps.signal(s.pid, "SIGCONT");
    } else if (s.bgId) {
      const r = (await this.deps.stopBackground?.(s.bgId)) ?? { ok: false };
      if (!r.ok) return fail("no-pane", name);
    } else return fail("no-pane", name);
    this.endRunSessions(new Set([s.sid]), `stopped by @${o.by}: ${o.reason}`);
    return { state: "delivered", method: "ended", acted: true, name };
  }

  /** RL-26: the key of a listed headless offer kept in the daemon store until the offer ends. */
  private static keptKey(step: string): string {
    return `${KEPT_PREFIX}${step}`;
  }

  /** RL-26: remove kept headless offers whose step no longer has an open offer to this machine. */
  private async sweepKeptOffers(): Promise<void> {
    const keys = this.store.kvKeys(KEPT_PREFIX);
    if (keys.length === 0 || !this.link?.credentials() || this.link.offline) return;
    let offers: OfferView[];
    try {
      offers = (await this.link.rpc<{ offers: OfferView[] }>("GET", "/v1/offers")).offers;
    } catch {
      return;
    }
    const machine = this.link.credentials()?.machine;
    const open = new Set(offers.filter((o) => o.machine === machine).map((o) => o.step));
    for (const k of keys) if (!open.has(k.slice(KEPT_PREFIX.length))) this.store.deleteKv(k);
  }

  /** Ack a machine-wide offer message and remember how, so a later pull does not handle it again. */
  private async ackOffer(m: InboxMessage, state: "delivered" | "failed", method?: string): Promise<void> {
    this.offersHandled.set(m.id, { state, method, acked: false });
    await this.ackHandled(m.id);
  }

  /** Send (again) the ack of a handled offer; until the hub takes it, the offer awaits a retry. */
  private async ackHandled(id: number): Promise<void> {
    const h = this.offersHandled.get(id);
    if (!h || !this.link) return;
    const ok = await this.link.ack(id, h.state, h.method);
    const now = this.offersHandled.get(id);
    if (now) now.acked = now.acked || ok;
    if (ok) this.offersAwaitingRetry.delete(id);
    else this.offersAwaitingRetry.add(id);
  }

  /** The inbox now comes from another hub: offer ids handled before name other messages there. */
  private forgetOffersOfOtherHub(): void {
    this.offersHandled.clear();
    this.offersAwaitingRetry.clear();
  }

  /** After a pull: forget handled offers the hub took the ack of and no longer lists. */
  private forgetOffers(listed: readonly number[]): void {
    const pending = new Set(listed);
    for (const [id, h] of this.offersHandled) if (h.acked && !pending.has(id)) this.offersHandled.delete(id);
    for (const id of this.offersAwaitingRetry) if (!pending.has(id) && !this.offersInFlight.has(id)) this.offersAwaitingRetry.delete(id);
    for (const id of this.offerPicks.keys()) if (!pending.has(id) && !this.offersInFlight.has(id)) this.offerPicks.delete(id);
  }

  /**
   * RL-25: an alert notice. It is shown under the `notify` setting, batched with the notices that
   * arrive within `alertBatchMs` of the first, and acked with the configured channels. The offer
   * bookkeeping keeps its id from arrival to ack, so a re-pull never shows it twice.
   */
  private async handleAlert(m: InboxMessage): Promise<void> {
    if (this.offersHandled.has(m.id)) return await this.ackHandled(m.id);
    if (this.offersInFlight.has(m.id)) return;
    this.offersInFlight.add(m.id);
    if (!notifyChannels(this.config).any || this.deps.now() - m.createdAt > ALERT_STALE_MS) {
      try {
        await this.ackOffer(m, "delivered", notifyChannels(this.config).any ? "stale" : "off");
      } finally {
        this.offersInFlight.delete(m.id);
      }
      return;
    }
    this.alertBatch.push(m);
    this.alertTimer ??= setTimeout(() => void this.showAlerts().catch((e) => this.deps.log(`alerts: ${String(e)}`)), this.intervals.alertBatchMs);
  }

  /** RL-25: show the batched alert notices as one notification, then ack each. */
  private async showAlerts(): Promise<void> {
    const batch = this.alertBatch.splice(0);
    this.alertTimer = undefined;
    const first = batch[0];
    if (!first) return;
    const strip = (t: string) => t.replace(/^MESH ALERT:? /, "");
    const title = batch.length === 1 ? "mesh · alert" : `mesh · ${batch.length} alerts`;
    const body = batch.length === 1 ? strip(first.text) : `${strip(first.text)} (+${batch.length - 1} more)`;
    const live = this.sessions.filter((s) => s.kind === "interactive" && s.state !== "ended" && (s.pid !== undefined || s.pane));
    const latest = live.reduce<Session | undefined>((a, s) => (a === undefined || s.lastEventAt > a.lastEventAt ? s : a), undefined);
    let shown: boolean;
    try {
      shown = Boolean(latest ? await this.deps.notify(title, body, notifyTarget(latest)) : await this.deps.notify(title, body));
    } catch {
      shown = false;
    }
    const ch = notifyChannels(this.config);
    const method = ch.desktop && ch.terminal ? "both" : ch.desktop ? "desktop" : "terminal";
    for (const m of batch) {
      try {
        await this.ackOffer(m, shown ? "delivered" : "failed", shown ? method : "no-channel");
      } finally {
        this.offersInFlight.delete(m.id);
      }
    }
  }

  /**
   * MM-3: an offer to this machine. `assignments: off` declines it; an `auto` offer is accepted for
   * an idle session (or, under `launch`, a new one); otherwise it is listed for the person. Hub
   * calls carry `Idempotency-Key: offer-<message id>`, so a retry after a lost reply replays the
   * hub's first answer. While the hub cannot be reached the message stays unacked.
   */
  private async handleOffer(m: InboxMessage): Promise<void> {
    const link = this.link;
    if (!link) return;
    if (this.offersHandled.has(m.id)) return await this.ackHandled(m.id);
    if (this.offersInFlight.has(m.id)) return;
    this.offersInFlight.add(m.id);
    try {
      const d = m.data ?? {};
      const step = typeof d.step === "string" ? d.step : undefined;
      if (!step) return await this.ackOffer(m, "failed", "no step");
      const repo = typeof d.repo === "string" ? d.repo : "";
      const topics = Array.isArray(d.topics) ? d.topics.filter((t): t is string => typeof t === "string") : [];
      const sid = typeof d.sid === "string" ? d.sid : undefined;
      const by = typeof d.by === "string" ? d.by : m.fromUser;
      const title = /^MESH: @\S+ offers step \S+ "(.*)" \(repo /.exec(m.text)?.[1] ?? step;
      const key = `offer-${m.id}`;
      const refused = (e: unknown) => e instanceof HubRpcError && e.status >= 400 && e.status < 500 && e.status !== 401;
      const listed = async () => {
        // RL-26: a listed headless offer is kept until the offer ends, so `mesh accept` can run it.
        if (d.mode === "headless") this.store.setKv(Daemon.keptKey(step), JSON.stringify({ message: m, keptAt: this.deps.now() }));
        const prof = d.mode === "headless" && typeof (d.profile as { name?: unknown } | undefined)?.name === "string" ? `, headless, profile ${(d.profile as { name: string }).name}` : d.mode === "headless" ? ", headless" : "";
        const via = typeof d.via === "string" ? `, via ${d.via}` : "";
        await this.ownerNotice(`@${by} offers ${step} "${title}" (repo ${repo}${prof}${via}): mesh accept ${step} or mesh decline ${step}`);
        await this.ackOffer(m, "delivered", "listed");
      };
      if (this.config.assignments === "off") {
        try {
          await link.rpc("POST", `/v1/steps/${encodeURIComponent(step)}/decline`, { note: "this machine does not take assignments" }, key);
        } catch (e) {
          if (refused(e)) return await this.ackOffer(m, "failed", (e as Error).message);
          this.offersAwaitingRetry.add(m.id);
          return; // the hub is away: handled again on a later pull
        }
        return await this.ackOffer(m, "delivered", "declined");
      }
      // RL-1: a headless offer is never bound to a session; it runs as `claude -p` (or is queued).
      if (d.mode === "headless") {
        if (d.auto !== true) return await listed();
        if (!this.runs) {
          try {
            await link.rpc("POST", `/v1/steps/${encodeURIComponent(step)}/decline`, { note: "this machine cannot run headless steps" }, key);
          } catch (e) {
            if (refused(e)) return await this.ackOffer(m, "failed", (e as Error).message);
            this.offersAwaitingRetry.add(m.id);
            return;
          }
          return await this.ackOffer(m, "delivered", "declined");
        }
        const r = await this.runs.handleOffer(m, title);
        if (r === "retry") {
          this.offersAwaitingRetry.add(m.id);
          return;
        }
        return await this.ackOffer(m, r.state, r.method);
      }
      // RL-44 REQ-AD-9: an auto offer that names an aide session is declined.
      if (d.auto === true && sid !== undefined && this.aideSession(sid)) {
        try {
          await link.rpc("POST", `/v1/steps/${encodeURIComponent(step)}/decline`, { note: "aide-not-target: the aide takes no step" }, key);
        } catch (e) {
          if (refused(e)) return await this.ackOffer(m, "failed", (e as Error).message);
          this.offersAwaitingRetry.add(m.id);
          return;
        }
        return await this.ackOffer(m, "delivered", "declined");
      }
      if (d.auto === true) {
        // A retry keeps the session it picked before (the hub may already hold the step for it);
        // sessions reserved for other offers are left out: offers of one pull run concurrently.
        const before = this.offerPicks.get(m.id);
        const s =
          (before ? this.sessions.find((x) => x.sid === before && x.state !== "ended") : undefined) ??
          pickSession(this.sessions.filter((x) => !this.reservedForOffer(x.sid)), { repo, topics, ...(sid ? { sid } : {}) });
        if (s) {
          this.offerPicks.set(m.id, s.sid);
          let accepted: Step | undefined;
          try {
            accepted = await link.rpc<Step>("POST", `/v1/steps/${encodeURIComponent(step)}/accept`, { sid: s.sid }, key);
          } catch (e) {
            if (refused(e)) {
              this.offerPicks.delete(m.id);
              return await this.ackOffer(m, "failed", (e as Error).message);
            }
            this.offersAwaitingRetry.add(m.id);
            return; // reserved until the retry
          }
          // A retry replays the hub's first answer, which may name the session picked then.
          const holder = accepted?.holderSid && this.sessions.some((x) => x.sid === accepted.holderSid && x.state !== "ended") ? accepted.holderSid : s.sid;
          this.bindOffered(holder, step);
          this.offerPicks.delete(m.id);
          return await this.ackOffer(m, "delivered", "accepted");
        }
        if (this.config.assignments === "launch") {
          // RL-33: while an upgrade holds the lock no session is launched: the offer is listed, as
          // when maxSessions is reached.
          if (this.deps.upgradeHeld?.() === true) {
            this.deps.log(`not starting a session for offered step ${step}: a mesh upgrade is in progress`);
            return await listed();
          }
          // MM-4: check and reserve a place with no await in between, so the offers of one pull
          // (handled concurrently) respect maxSessions together.
          const max = this.config.maxSessions;
          if (max !== undefined) {
            const n = this.liveCount();
            if (n >= max) {
              this.deps.log(`not starting a session for offered step ${step}: ${n} live sessions, maxSessions ${max}`);
              return await listed();
            }
            this.pendingLaunches.set(m.id, { step, at: this.deps.now() });
          }
          // RL-52 REQ-CK-7: the chosen folder (a path, so `mesh run` takes it as is), after the
          // staleness check; with no choice the repo name, as before.
          const choice = await this.chooseCheckout(repo);
          if (choice) {
            const v = await checkStale(choice.dir, this.checkoutGit(), this.staleCheckout(), remoteNameForCwd);
            if (v.refuse && v.line) {
              this.pendingLaunches.delete(m.id);
              this.deps.log(`not starting a session for offered step ${step}: ${v.line}`);
              return await listed();
            }
            if (v.line) this.choiceLog.say(`stale:${choice.dir}`, v.line);
          }
          let r: { ok: boolean; error?: string };
          try {
            r = (await this.deps.launchStep?.(choice?.dir ?? repo.slice(repo.lastIndexOf("/") + 1), step)) ?? { ok: false, error: "no launcher" };
          } catch (e) {
            r = { ok: false, error: String(e) };
          }
          if (!r.ok) this.pendingLaunches.delete(m.id);
          if (r.ok) return await this.ackOffer(m, "delivered", "launched");
          this.deps.log(`could not start a session for offered step ${step}: ${r.error ?? "unknown error"}`);
        }
      }
      await listed();
    } finally {
      this.offersInFlight.delete(m.id);
    }
  }

  /**
   * MM-4: live sessions for `maxSessions`: the non-ended sessions (any agent or kind, launching
   * included) plus launches started for an offer that no session holding that step has shown yet,
   * each for at most LAUNCH_PENDING_MS.
   */
  private liveCount(): number {
    const now = this.deps.now();
    const live = this.sessions.filter((x) => x.state !== "ended");
    for (const [id, p] of this.pendingLaunches) {
      if (now - p.at >= LAUNCH_PENDING_MS || live.some((x) => x.step === p.step)) this.pendingLaunches.delete(id);
    }
    return live.length + this.pendingLaunches.size + (this.runs?.heldWithoutSession() ?? 0);
  }

  /**
   * RL-7: a headless run's session, registered by the daemon itself (rule 1) or bound by a tool call
   * from the run's process (rule 3): the session holds the step locally, is remembered as the run's,
   * and the step is bound at the hub once per (sid, step) with the key a `SessionStart` hook uses.
   * Returns the sid.
   */
  private async bindRunSession(r: { runId: string; claudeSessionId: string; pid: number; cwd: string; step: string; sid?: string | undefined }): Promise<string | undefined> {
    const result = applyRunSession(this.sessions, { ...r, repo: this.deps.repoForCwd(r.cwd) }, this.ctx());
    this.commit(result);
    const sid = result.changed[0];
    if (!sid) return undefined;
    this.runs?.adoptSid(r.runId, sid);
    const key = `${sid}:${r.step}`;
    if (this.link && !this.boundSteps.has(key)) {
      this.boundSteps.add(key);
      try {
        await this.link.rpc("POST", `/v1/steps/${encodeURIComponent(r.step)}/claim`, { sid }, `bind:${sid}:${r.step}`);
      } catch (e) {
        // Offline or refused: the session keeps the step locally.
        this.deps.log(`could not bind ${sid} to ${r.step}: ${String(e)}`);
      }
      // A run may call mesh_done before mesh_context: keep the step's context, so a mesh_done while
      // the hub is offline still writes the step record from local facts.
      try {
        if (!this.link.offline) this.store.cacheStep(await this.link.rpc<StepContext>("GET", `/v1/steps/${encodeURIComponent(r.step)}/context?agent=1`), this.deps.now());
      } catch (e) {
        this.deps.log(`could not read the context of ${r.step}: ${String(e)}`);
      }
    }
    void this.link?.flush();
    return sid;
  }

  /** RL-7: a headless run ended: its live sessions end with it. */
  private endRunSessions(sids: ReadonlySet<string>, reason: string): void {
    const result = endSessions(this.sessions, sids, reason, this.ctx());
    if (result.changed.length === 0) return;
    this.commit(result);
    void this.link?.flush();
  }

  /** A session took an offered step: bind it and queue the brief (delivered when the session is idle). */
  private bindOffered(sid: string, step: string): void {
    this.update(sid, { step, nudges: 0, escalated: false });
    this.store.queueMessage(sid, stepMessage(step), this.deps.now());
    void this.deliverPending(sid).catch(() => undefined);
  }

  /** `POST /local/accept`: accept an offered step for a session of this machine. */
  async acceptLocal(b: { step?: unknown; target?: unknown }): Promise<{ step: string; sid: string; message: string }> {
    const link = this.link;
    if (!link?.credentials()) throw new HttpError(409, "not logged in to a hub; run: mesh login");
    if (typeof b.step !== "string" || !b.step) throw new HttpError(400, "expected {step, target?}");
    // RL-44 REQ-AD-9: an aide session is no target; only this check runs before the hub request.
    if (typeof b.target === "string" && b.target) {
      const t = findSession(this.sessions, b.target);
      if (t && this.aideSession(t.sid)) throw notTarget(t);
    }
    try {
      const view = await link.rpc<StepView>("GET", `/v1/steps/${encodeURIComponent(b.step)}`);
      const st = view.context.step;
      // RL-26: a headless offer to this machine is accepted by starting its run (never into a session).
      const mine = st.offer?.state === "offered" && st.offer.to.machine === link.credentials()?.machine;
      if (mine && (st.offer?.mode === "headless" || st.policy?.mode === "headless")) return await this.acceptHeadless(st, b.target);
      if (st.policy?.mode === "headless") throw new HttpError(409, `${st.id} is a headless step; this machine runs it only from an auto-accepted offer`);
      let s: Session | undefined;
      if (typeof b.target === "string" && b.target) {
        s = findSession(this.sessions, b.target);
        if (!s) throw new HttpError(404, `no live session matches "${b.target}"`);
      } else {
        const named = st.offer?.state === "offered" ? st.offer.to.sid : undefined;
        s = pickSession(this.sessions.filter((x) => !this.reservedForOffer(x.sid)), { repo: st.repo, topics: view.context.goal.topics ?? [], ...(named ? { sid: named } : {}) });
        if (!s) throw new HttpError(409, `no idle session for ${st.repo} on this machine; use --session <s> or --launch`);
      }
      // Reserved while the hub answers, so an auto offer handled meanwhile does not pick it too.
      const picked = s.sid;
      this.localPicks.add(picked);
      try {
        await link.rpc<Step>("POST", `/v1/steps/${encodeURIComponent(st.id)}/accept`, { sid: picked }, randomUUID());
        this.bindOffered(picked, st.id);
      } finally {
        this.localPicks.delete(picked);
      }
      return { step: st.id, sid: s.sid, message: `${sessionName(s)} now holds ${st.id}` };
    } catch (e) {
      throw e instanceof HubRpcError ? new HttpError(e.status, e.message) : e;
    }
  }

  /** RL-26: `mesh accept <step>` of a listed headless offer: start its run from the kept message. */
  private async acceptHeadless(st: Step, target: unknown): Promise<{ step: string; sid: string; message: string }> {
    if (typeof target === "string" && target) throw new HttpError(409, `${st.id} runs headless; mesh accept ${st.id} without --session`);
    if (!this.runs) throw new HttpError(409, `this machine cannot run headless steps; mesh decline ${st.id}`);
    const key = Daemon.keptKey(st.id);
    const raw = this.store.getKv(key);
    const kept = raw ? (JSON.parse(raw) as { message: InboxMessage }).message : undefined;
    if (!kept) throw new HttpError(409, `the offer's run data is not on this machine; ask @${st.offer?.by ?? "the offerer"} to offer it again`);
    const r = await this.runs.handleOffer(kept, st.title);
    if (r === "retry") throw new HttpError(503, "the hub cannot be reached; try again");
    this.store.deleteKv(key);
    if (r.state === "failed" || r.method === "declined") throw new HttpError(409, `${st.id}: ${r.method}`);
    const run = this.runs.list().find((x) => x.step === st.id && x.state !== "finished" && x.state !== "released");
    const runId = run?.runId ?? "?";
    return { step: st.id, sid: "", message: r.method === "queued" ? `accepted ${st.id}; queued (run ${runId})` : `accepted ${st.id}; running headless (run ${runId})` };
  }

  /** `GET /local/offers`: open offers to this machine. */
  async offersLocal(): Promise<{ offers: OfferView[] }> {
    const c = this.link?.credentials();
    if (!this.link || !c) throw new HttpError(409, "not logged in to a hub; run: mesh login");
    try {
      const { offers } = await this.link.rpc<{ offers: OfferView[] }>("GET", "/v1/offers");
      return { offers: offers.filter((o) => o.machine === c.machine) };
    } catch (e) {
      throw e instanceof HubRpcError ? new HttpError(e.status, e.message) : e;
    }
  }

  // ---------- RL-59 WP4 POST /local/act ----------

  /** RL-59 WP4: a hub decision of a local surface (see act.ts), as this daemon's hub login. */
  private async actRoute(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const link = this.link;
    if (!link?.credentials()) throw new HttpError(409, "not logged in to a hub; run: mesh login", "hub-login");
    const r = await act(await readJson(req), {
      attention: async () => {
        const b = await this.withReadDeadline(link.rpc<{ attention?: unknown }>("GET", "/v1/attention", undefined, undefined, { strictJson: true }));
        if (!Array.isArray(b.attention)) throw new HttpError(502, "the hub's attention read has no list", "hub-unreachable");
        return b.attention as Attention[];
      },
      post: (path, body, key) => link.rpc("POST", path, body, key),
      // RL-60: the hub's features, so a close on an older hub is refused before anything is sent.
      features: async () => {
        const b = await this.withReadDeadline(link.rpc<{ features?: unknown }>("GET", "/healthz"));
        return Array.isArray(b.features) ? b.features.filter((f): f is string => typeof f === "string") : undefined;
      },
      log: (line) => this.deps.log(line),
      replies: this.actReplies,
      now: () => this.deps.now(),
    });
    send(res, r.status, r.body);
  }

  /** RL-4 `GET /local/debriefs`: the hub's `GET /v1/debriefs` for this login. */
  async debriefsLocal(): Promise<DebriefList> {
    if (!this.link?.credentials()) throw new HttpError(409, "not logged in to a hub; run: mesh login");
    try {
      return await this.link.rpc<DebriefList>("GET", "/v1/debriefs");
    } catch (e) {
      throw e instanceof HubRpcError ? new HttpError(e.status, e.message) : e;
    }
  }

  // ---------- RL-54 GET /local/activity ----------

  /**
   * RL-54: a run's live activity: mapped here from a run of this machine (by `run`, or the newest run
   * of `step`), works with the hub offline; else the hub's read with this daemon's credential.
   */
  private async activityLocal(q: URLSearchParams): Promise<RunActivityView> {
    const step = q.get("step") ?? undefined;
    const runId = q.get("run") ?? undefined;
    if ((step === undefined) === (runId === undefined)) throw new HttpError(400, "expected step=<id> or run=<runId>");
    const int = (name: string, dflt: number, min: number, max: number): number => {
      const raw = q.get(name);
      if (raw === null) return dflt;
      const n = /^\d{1,15}$/.test(raw) ? Number(raw) : NaN;
      if (!(n >= min && n <= max)) throw new HttpError(400, `${name} must be a whole number from ${min} to ${max}`);
      return n;
    };
    const after = int("after", 0, 0, Number.MAX_SAFE_INTEGER);
    const limit = int("limit", 200, 1, 500);
    const local = this.runs?.localActivity({ runId, step }, after, limit);
    if (local) return local;
    if (runId !== undefined) throw new HttpError(404, `no run ${runId} here`);
    const link = this.link;
    if (!link) throw new HttpError(409, "not logged in to a hub; run: mesh login", "hub-login");
    try {
      return await link.rpc<RunActivityView>("GET", `/v1/steps/${encodeURIComponent(step as string)}/activity?after=${after}&limit=${limit}`, undefined, undefined, { strictJson: true });
    } catch (e) {
      throw readError(e);
    }
  }

  // ---------- RL-59 WP7 read views: GET /local/views/activity, GET /local/views/preview ----------

  private activityFeed: ActivityFeed | undefined;
  private previewView: Preview | undefined;

  /** RL-59 WP7: recent events that concern you (scope "mine"), hub part cached 30 s, local only offline. */
  private async activityFeedLocal(): Promise<ActivityFeedView> {
    this.activityFeed ??= new ActivityFeed({
      now: () => this.deps.now(),
      live: () => (this.link?.credentials() ? this.link.rpc<LiveView>("GET", "/v1/live") : undefined),
      offline: () => this.link?.offline ?? false,
      sessions: () => this.sessions,
      proposals: () => this.proposals?.readAll() ?? [],
    });
    return this.activityFeed.read();
  }

  /** RL-59 WP7: the last `lines` lines of a session's tmux pane, SGR kept, at most 4 reads a second per session. */
  private async previewLocal(q: URLSearchParams): Promise<PreviewView> {
    const sid = q.get("sid");
    if (!sid) throw new HttpError(400, "expected sid=<sid>", "bad-sid");
    const lines = Preview.lines(q.get("lines"));
    this.previewView ??= new Preview({ now: () => this.deps.now(), runner: (cmd, args, o) => (this.deps.previewRunner ?? runTmux)(cmd, args, o) });
    return this.previewView.read(sid, this.sessions.find((s) => s.sid === sid), lines);
  }

  // ---------- RL-43 status reads: GET /local/read/:view ----------

  /** RL-43 REQ-SR-2: one view, read from the hub (through the link) or from this daemon, and rendered. */
  private async readView(name: string, q: URLSearchParams): Promise<Record<string, unknown>> {
    const def = viewDef(name);
    if (!def) throw new HttpError(404, `no view ${name}`, "view-unknown");
    const view = def.name;
    const now = this.deps.now();
    const bad = (why: string) => new HttpError(400, `${view}: ${why}`, "view-args");
    for (const key of new Set(q.keys())) {
      if (key === "format") continue;
      if (!READ_ARGS.includes(key) || !(def.args as string[]).includes(key)) throw bad(`takes no ${key}`);
    }
    const format = q.get("format") ?? "text";
    if (format !== "text" && format !== "json") throw bad("format is text or json");
    const team = q.get("team");
    if (team !== null && team !== "1") throw bad("team is 1");
    const snoozed = q.get("snoozed");
    if (snoozed !== null && snoozed !== "1") throw bad("snoozed is 1");
    const rawLimit = q.get("limit");
    const limit = rawLimit === null ? 20 : /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : NaN;
    if (!(limit >= 1 && limit <= 200)) throw bad("limit is a whole number from 1 to 200");
    const sinceText = q.get("since") ?? undefined;
    const since = sinceText === undefined ? undefined : parseSince(sinceText, now);
    if (sinceText !== undefined && since === undefined) throw bad("since is a duration (30m, 4h, 7d) or an ISO time (2026-12-01T00:00Z)");
    const id = q.get("id") ?? undefined;
    const repo = q.get("repo") ?? undefined;
    if (READ_ID_REQUIRED.includes(view) && !id) throw bad("needs id");
    if (view === "audit" && id !== undefined && repo !== undefined) throw bad("takes id or repo, not both");
    const ctx: RenderCtx = { now, limit, id, repo, team: team === "1", since: sinceText, snoozed: snoozed === "1" };
    const answer = (offline: boolean, json: unknown) => {
      const r = renderView(view, json, ctx, offline);
      return { view, at: now, offline, text: r.text, ...(format === "json" ? { json } : {}), authored: def.authored ? r.authored : [] };
    };
    if (UNAVAILABLE_VIEWS.includes(view)) return { view, at: now, offline: false, text: unavailableText(view), ...(format === "json" ? { json: { available: false } } : {}), authored: [] };
    if (view === "sessions") return answer(this.link?.offline ?? false, this.snapshot());
    if (view === "status") return answer(this.link?.offline ?? false, { ...this.status(), host: hostname() });
    const link = this.link;
    if (!link) throw new HttpError(409, "not logged in to a hub; run: mesh login", "hub-login");
    const lim = limiter(READ_PARALLEL);
    const get = <T>(path: string): Promise<T> => lim.run(() => link.rpc<T>("GET", path, undefined, undefined, { strictJson: true }));
    // At the deadline the calls that wait in the queue reject and do not start (review r1 N2).
    const deadline = <T>(p: Promise<T>): Promise<T> => this.withReadDeadline(p, (e) => lim.stop(e));
    const sinceQ = since !== undefined ? `?since=${since}` : "";
    try {
      if (view === "runs") {
        const local = this.runs?.list() ?? [];
        try {
          return answer(false, { hub: await deadline(get(`/v1/runs${sinceQ}`)), local });
        } catch (e) {
          if (!offlineError(e)) throw e;
          return answer(true, { hub: null, local });
        }
      }
      return answer(false, await deadline(this.readSource(view, get, { id, repo, team: team === "1", snoozed: snoozed === "1", sinceQ })));
    } catch (e) {
      if (offlineError(e)) return { view, at: now, offline: true, text: `the hub is offline: ${(e as Error).message}`, authored: [] };
      throw readError(e);
    }
  }

  /** RL-43: the route body (or the join) of a hub view. */
  private async readSource(view: View, get: <T>(path: string) => Promise<T>, a: { id?: string | undefined; repo?: string | undefined; team: boolean; snoozed?: boolean; sinceQ: string }): Promise<unknown> {
    const enc = encodeURIComponent;
    const id = a.id ?? "";
    switch (view) {
      case "attention": {
        // RL-64: --snoozed asks for the snoozed items too (an older hub ignores the query).
        const q = [...(a.team ? ["team=1"] : []), ...(a.snoozed ? ["snoozed=include"] : [])];
        return get(`/v1/attention${q.length ? `?${q.join("&")}` : ""}`);
      }
      case "questions":
        return get("/v1/questions?state=open");
      case "stuck": {
        const [stuck, attention, steps] = await Promise.all([get("/v1/stuck"), get("/v1/attention"), a.repo !== undefined ? get(`/v1/steps?repo=${enc(a.repo)}`) : undefined]);
        return stuckJoin(stuck, attention, a.repo, steps);
      }
      case "fleet":
        return get("/v1/fleet");
      case "ready": {
        const body = await get<{ steps?: Step[] }>(`/v1/steps?ready=1${a.id !== undefined ? `&goal=${enc(id)}` : ""}`);
        const repo = a.repo;
        return repo === undefined ? body : { ...body, steps: (body.steps ?? []).filter((s) => readyRepoIs(s.repo, repo)) };
      }
      case "goal": {
        const [goal, tl] = await Promise.all([get(`/v1/goals/${enc(id)}`), get<{ timeline?: unknown }>(`/v1/goals/${enc(id)}/timeline`)]);
        return { goal, timeline: tl.timeline };
      }
      case "goals":
        return get("/v1/goals");
      case "offers":
        return get("/v1/offers");
      case "audit":
        return { audit: await this.readAudit(get, a.id, a.repo) };
      case "findings":
        return a.id !== undefined ? get(`/v1/items?lineage=${enc(id)}`) : get("/v1/findings/rollup");
      case "pulses":
        return get("/v1/pulses");
      case "pulse":
        return get(`/v1/pulses/${enc(id)}`);
      case "health":
        return get("/v1/health");
      case "debriefs":
        return get("/v1/debriefs");
      case "changes":
        return get(`/v1/changes${a.sinceQ}`);
      case "agents":
        return get(`/v1/agents${a.id !== undefined ? `?name=${enc(id)}` : ""}`);
      case "deciders":
        return get("/v1/deciders");
      case "suggest":
        return get(`/v1/steps/${enc(id)}/suggest`);
      default:
        throw new HttpError(404, `no view ${view}`, "view-unknown");
    }
  }

  /** RL-43 REQ-SR-5: the newest fired slot of the review pulses in scope, or null. */
  private async readAudit(get: <T>(path: string) => Promise<T>, id: string | undefined, repo: string | undefined) {
    const enc = encodeURIComponent;
    const gone = (e: unknown) => e instanceof HubRpcError && e.status === 404;
    type Detail = { pulse?: { title?: string } };
    let scope: { pulse: string; title: string }[];
    if (id !== undefined) {
      const d = await get<Detail>(`/v1/pulses/${enc(id)}`);
      if (!isReviewPulse(d)) throw new HttpError(400, `${id} has no review stage`, "view-args");
      scope = [{ pulse: id, title: d.pulse?.title ?? "" }];
    } else {
      const { pulses } = await get<{ pulses: PulseView[] }>("/v1/pulses");
      const details = await Promise.all(pulses.map((p) => get<Detail>(`/v1/pulses/${enc(p.id)}`).catch((e: unknown) => (gone(e) ? undefined : Promise.reject(e)))));
      scope = pulses.filter((_, i) => details[i] !== undefined && isReviewPulse(details[i]) && (repo === undefined || pulseInRepo(details[i], repo))).map((p) => ({ pulse: p.id, title: p.title }));
    }
    const found = await Promise.all(
      scope.map(async (s) => {
        let cursor: string | undefined;
        let seen = 0;
        try {
          for (;;) {
            const page = await get<{ cards?: unknown[]; next?: string }>(`/v1/pulses/${enc(s.pulse)}/runs${cursor !== undefined ? `?cursor=${enc(cursor)}` : ""}`);
            const card = firedCard(page);
            seen += page.cards?.length ?? 0;
            if (card || !page.next || seen >= AUDIT_CARDS_MAX) return { ...s, card };
            cursor = page.next;
          }
        } catch (e) {
          // A pulse deleted during the read is left out; a pulse the reader named is not.
          if (id === undefined && gone(e)) return { ...s, card: undefined };
          throw e;
        }
      }),
    );
    return auditJoin(found);
  }

  /**
   * RL-47 REQ-DG-4 step 5: one `GET /v1/attention` (the personal form) through the hub link, with the
   * read deadline. No link, offline, a deadline or any error: null.
   */
  private async readAttention(): Promise<Attention[] | null> {
    const link = this.link;
    if (!link?.credentials()) return null;
    try {
      const r = await this.withReadDeadline(link.rpc<{ attention?: unknown }>("GET", "/v1/attention", undefined, undefined, { strictJson: true, probe: true }));
      return Array.isArray(r.attention) ? (r.attention as Attention[]) : null;
    } catch {
      return null;
    }
  }

  /**
   * RL-43: `p`, or 502 `hub-unreachable` when the read passes its deadline (a real timer). At the
   * deadline `onTimeout` gets the error first.
   */
  private withReadDeadline<T>(p: Promise<T>, onTimeout?: (e: HttpError) => void): Promise<T> {
    const ms = this.readDeadlineMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const e = new HttpError(502, `the hub did not answer this read within ${secondsText(ms)} s`, "hub-unreachable");
        onTimeout?.(e);
        reject(e);
      }, ms);
      timer.unref();
    });
    return Promise.race([p, deadline]).finally(() => clearTimeout(timer));
  }

  /** RL-4 `POST /local/revert`: revert a debrief decision at the hub. */
  async revertLocal(b: { step?: unknown; fingerprint?: unknown }): Promise<RevertResult> {
    if (!this.link?.credentials()) throw new HttpError(409, "not logged in to a hub; run: mesh login");
    if (typeof b.step !== "string" || !b.step || typeof b.fingerprint !== "string" || !b.fingerprint) throw new HttpError(400, "expected {step, fingerprint}");
    try {
      return await this.link.rpc<RevertResult>("POST", `/v1/steps/${encodeURIComponent(b.step)}/dispositions/revert`, { fingerprint: b.fingerprint }, randomUUID());
    } catch (e) {
      throw e instanceof HubRpcError ? new HttpError(e.status, e.message) : e;
    }
  }

  /** `POST /local/decline`: decline an offer at the hub. */
  async declineLocal(b: { step?: unknown; note?: unknown }): Promise<{ step: Step }> {
    if (!this.link?.credentials()) throw new HttpError(409, "not logged in to a hub; run: mesh login");
    if (typeof b.step !== "string" || !b.step) throw new HttpError(400, "expected {step, note?}");
    const note = typeof b.note === "string" && b.note ? b.note : undefined;
    try {
      return { step: await this.link.rpc<Step>("POST", `/v1/steps/${encodeURIComponent(b.step)}/decline`, note ? { note } : {}, randomUUID()) };
    } catch (e) {
      throw e instanceof HubRpcError ? new HttpError(e.status, e.message) : e;
    }
  }

  /** `POST /local/session-accept`: set (or, with null, clear) a session's accept override. */
  sessionAccept(b: { target?: unknown; accept?: unknown }): { session: Session } {
    if (typeof b.target !== "string" || !b.target || (b.accept !== null && !Array.isArray(b.accept))) throw new HttpError(400, "expected {target, accept: [rules] | null}");
    const s = findSession(this.sessions, b.target);
    if (!s) throw new HttpError(404, `no live session matches "${b.target}"`);
    if (b.accept === null) return { session: this.update(s.sid, { accept: undefined }) as Session };
    const r = parseAccept((b.accept as unknown[]).map(String));
    if ("error" in r) throw new HttpError(400, r.error);
    return { session: this.update(s.sid, { accept: r.accept }) as Session };
  }

  private settle(m: Message, state: "delivered" | "failed", detail: string): void {
    if (state === "delivered") this.store.markDelivered(m.id, detail, this.deps.now());
    else this.store.markFailed(m.id, detail);
    if (m.hubId !== undefined) void this.link?.ack(m.hubId, state, state === "delivered" ? detail : undefined, m.hub);
    if (m.hubId !== undefined || state === "delivered") {
      const s = this.sessions.find((x) => x.sid === m.sid);
      if (s?.step) this.link?.enqueue({ id: randomUUID(), at: this.deps.now(), type: "message.delivered", sid: s.sid, step: s.step, payload: { state, method: detail } });
    }
    this.pasteWaits.delete(m.sid);
    this.dispatches?.pump();
    this.events?.poke();
  }

  private toolHost(): ToolHost {
    if (!this.link) throw new HttpError(409, "this daemon has no hub configured; run: mesh login");
    const store = this.store;
    return {
      link: this.link,
      local: {
        now: () => this.deps.now(),
        cache: (ctx) => store.cacheStep(ctx, this.deps.now()),
        cached: (step) => store.cachedStep(step),
        events: (step) => store.eventLogFor(step) as FactEvent[],
        queueCall: (call) => this.link?.queue(call),
      },
      update: (sid, patch) => this.update(sid, patch),
      queue: (sid, text) => void this.store.queueMessage(sid, text, this.deps.now()),
      autopilotOf: (s) => this.autopilotOf(s),
      secrets: () => [this.config.key, this.link?.credentials()?.token].filter((x): x is string => typeof x === "string" && x.length > 0),
      artifactStored: (sid, id, redactions) => this.runs?.artifactStored(sid, id, redactions),
      git: (cwd, args) => (this.deps.headless ? this.deps.headless.git(cwd, args) : runCommand("git", args, { cwd, timeoutMs: 30_000 })),
      runOf: (sid) => this.runs?.runForSid(sid),
      reviewStored: (sid, n) => this.runs?.reviewStored(sid, n),
      isRunSession: (sid) => this.runs?.isRunSession(sid) ?? false,
      doneAccepted: (sid, step) => this.runs?.doneAccepted(sid, step),
      repoForCwd: (cwd) => this.deps.repoForCwd(cwd),
    };
  }

  async callTool(tool: ToolName, call: ToolCall): Promise<{ text: string; isError?: boolean }> {
    // RL-44 REQ-AD-10: a worker tool from the aide (its ticket, or the pid of a live aide session).
    if (call.aide !== undefined || this.aide?.isAidePid(call.pid)) return { text: NOT_FOR_AIDE, isError: true };
    // OpenCode names the session in each MCP call; Claude Code's shim is bound to its Claude pid.
    const byPid = () => this.sessions.find((x) => x.agent !== "opencode" && x.pid === call.pid && x.state !== "ended");
    let s = call.agentSessionId ? this.sessions.find((x) => x.state !== "ended" && x.claudeSessionIds.includes(call.agentSessionId as string)) : byPid();
    // RL-7: a call from a headless run's process binds the run's session when no session of that
    // pid holds a step (hooks missing, or sent to another daemon), until the run's done is accepted.
    if (!call.agentSessionId && !s?.step && this.runs) {
      const r = this.runs.runForPid(call.pid);
      if (r) {
        await this.bindRunSession({ runId: r.runId, claudeSessionId: r.claudeSessionId, pid: call.pid, cwd: r.worktree, step: r.step, sid: s?.sid });
        s = byPid();
      }
    }
    if (!s) {
      return call.agentSessionId
        ? { text: "mesh doesn't know this OpenCode session yet (is the mesh plugin installed? run `mesh doctor`).", isError: true }
        : { text: "mesh doesn't know this Claude session yet (are the hooks installed? run `mesh doctor`).", isError: true };
    }
    return runTool(this.toolHost(), s, tool, call.args, call.key);
  }

  /**
   * MM-2 `POST /local/labels`: set, add or remove a live session's labels (and remember the new list
   * for its checkout), or remember a list for the checkout of a cwd. Every check runs before any
   * write, so a refused call changes nothing.
   */
  async labels(body: unknown): Promise<LabelsResult> {
    const USAGE = "expected {target, labels, mode: set|add|rm} or {cwd, labels}";
    const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
    const raw = b.labels;
    if (!Array.isArray(raw) || !raw.every((l) => typeof l === "string")) throw new HttpError(400, USAGE);
    if (typeof b.target === "string" && b.target) {
      const mode = b.mode;
      if (mode !== "set" && mode !== "add" && mode !== "rm") throw new HttpError(400, USAGE);
      const s = findSession(this.sessions, b.target);
      if (!s) throw new HttpError(404, `no live session matches "${b.target}"`);
      const r = parseLabels(raw as string[]);
      if ("error" in r) throw new HttpError(400, r.error);
      const cur = s.labels ?? [];
      const next =
        mode === "set" ? r.labels : mode === "add" ? [...new Set([...cur, ...r.labels])].sort() : cur.filter((l) => !r.labels.includes(l));
      if (next.length > MAX_LABELS) throw new HttpError(400, `at most ${MAX_LABELS} labels`);
      const updated = this.update(s.sid, { labels: next.length ? next : undefined }) as Session;
      if (s.cwd) this.store.setCheckoutLabels(checkoutKey(s.cwd), next);
      return { session: updated, ...(await this.unknownOf(next)) };
    }
    if (typeof b.cwd === "string" && b.cwd) {
      const r = parseLabels(raw as string[]);
      if ("error" in r) throw new HttpError(400, r.error);
      const key = checkoutKey(b.cwd);
      this.store.setCheckoutLabels(key, r.labels);
      return { cwd: key, labels: r.labels, ...(await this.unknownOf(r.labels)) };
    }
    throw new HttpError(400, USAGE);
  }

  /** Labels that are not topics on the hub; `{}` when no hub could be asked (within 2 s). */
  private async unknownOf(labels: readonly string[]): Promise<{ unknown?: string[] }> {
    const link = this.link;
    if (!link?.credentials()) return {};
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<undefined>((done) => {
        timer = setTimeout(() => done(undefined), 2_000);
        timer.unref();
      });
      const reply = await Promise.race([link.rpc<{ topics: { name: string }[] }>("GET", "/v1/topics"), timeout]);
      if (!reply || !Array.isArray(reply.topics)) return {};
      const defined = new Set(reply.topics.map((t) => t.name));
      return { unknown: labels.filter((l) => !defined.has(l)).sort() };
    } catch {
      return {};
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Claim the next ready step for a session's repo and send it its brief (TUI `n`).
   * RL-46 REQ-PR-9: with `o` (a confirmed `next` proposal), the claim carries the mark and the key; a
   * read that fails throws NextReadError, and when the link is (or went) offline before the claim,
   * OfflineBeforeSend: nothing was sent.
   */
  async assignNext(target: string, o?: { proposedBy: string; idemKey: string; offline: () => boolean }): Promise<{ step?: string; message: string }> {
    const s = findSession(this.sessions, target);
    if (!s) throw new HttpError(404, `no live session matches "${target}"`);
    if (this.aideSession(s.sid)) throw notTarget(s);
    const host = this.toolHost();
    const q = s.repo ? `&repo=${encodeURIComponent(s.repo.id)}` : "";
    let steps: { id: string }[];
    try {
      if (o?.offline()) throw new OfflineBeforeSend();
      steps = (await host.link.rpc<{ steps: { id: string }[] }>("GET", `/v1/steps?ready=1${q}`)).steps;
    } catch (e) {
      if (!o || e instanceof OfflineBeforeSend) throw e;
      if (e instanceof HubRpcError && (e.details as { offline?: unknown } | undefined)?.offline === true) throw new OfflineBeforeSend();
      throw new NextReadError(e instanceof Error ? e.message : String(e));
    }
    const next = steps[0];
    if (!next) return { message: `no ready step for ${s.repo?.name ?? sessionLabel(s)}` };
    if (o?.offline()) throw new OfflineBeforeSend();
    await host.link.rpc("POST", `/v1/steps/${encodeURIComponent(next.id)}/claim`, { sid: s.sid }, o ? o.idemKey : randomUUID(), o ? { headers: { [PROPOSED_BY_HEADER]: o.proposedBy } } : undefined);
    this.update(s.sid, { step: next.id, nudges: 0, escalated: false });
    this.store.queueMessage(s.sid, stepMessage(next.id), this.deps.now());
    void this.deliverPending(s.sid);
    return { step: next.id, message: `${sessionLabel(s)} now holds ${next.id}` };
  }

  setAutopilot(target: string, level: "off" | "nudge" | "chain"): Session {
    const s = findSession(this.sessions, target);
    if (!s) throw new HttpError(404, `no live session matches "${target}"`);
    return this.update(s.sid, { autopilot: level }) as Session;
  }

  /** RL-57 §4.3: a CLI or TUI restart reports its outcome; the log line holds the sid and code only. */
  claudeRestartLog(body: unknown): { ok: true } {
    const b = (body ?? {}) as { sid?: unknown; code?: unknown };
    const codes: readonly string[] = [...RESTART_REFUSALS, ...RESTART_OUTCOMES];
    if (typeof b.sid !== "string" || !/^[\w.-]{1,80}$/.test(b.sid) || typeof b.code !== "string" || !codes.includes(b.code)) {
      throw new HttpError(400, "expected {sid, code} with a restart code");
    }
    this.deps.log(`restart ${b.sid} ${b.code}`);
    return { ok: true };
  }

  status(): {
    /** RL-33: this daemon's version, process id and Node, and a newer release when one is known. */
    version: string;
    pid: number;
    node: string;
    /** Its Node binary: `mesh upgrade` started on a Node too old for a release runs again on this one. */
    nodePath: string;
    update?: UpdateInfo | undefined;
    /** New at every start (an in-place restart too), so `mesh upgrade` sees the restart on the same version and pid. */
    bootId: string;
    /** Why this daemon makes no release checks, when it makes none. */
    updateOff?: UpdateCheckOffReason | undefined;
    hub: LinkStatus;
    mode: LinkMode;
    user?: string | undefined;
    outbox: number;
    queued: number;
    offlineSince?: number | undefined;
    hubUrl?: string | undefined;
    /** The hub credentials.json names while it holds no usable login (team mode, not logged in): the terminal UI offers to log in to it. */
    loginHub?: string | undefined;
    error?: string | undefined;
    /** Live sessions whose hooks come from an older mesh (they started before `mesh setup` updated them). */
    oldHooks: number;
    /** Live OpenCode sessions whose plugin is older than this mesh's. */
    oldPlugin: number;
    /** RL-24: the fleet pause the hub's last sync reply carried. */
    fleetPaused?: FleetPause | undefined;
    /** RL-57 D2: the installed Claude Code as the daemon last read it (absent before the first read). */
    claude?: { version: string; remoteControl: boolean } | undefined;
    /** RL-67 REQ-DP-16: the dispatches the TUI shows (absent when none). */
    dispatches?: DispatchView[] | undefined;
    /** The account's plan usage (absent before the first answer). */
    usage?: AccountUsage | undefined;
  } {
    const oldHooks = this.sessions.filter((x) => x.state !== "ended" && x.hooksVersion !== undefined && x.hooksVersion < HOOKS_VERSION).length;
    const oldPlugin = this.sessions.filter((x) => x.state !== "ended" && x.pluginVersion !== undefined && x.pluginVersion < OPENCODE_PLUGIN_VERSION).length;
    const update = this.updates.info();
    const updateOff = this.updates.enabled ? undefined : this.updates.offReason().reason;
    const dispatches = this.dispatches?.view();
    const installed = this.deps.installedClaude?.current();
    const claude = installed ? { claude: { version: installed.version, remoteControl: installed.remoteControl } } : {};
    const self = { version: this.version, pid: process.pid, node: process.version, nodePath: process.execPath, bootId: this.bootId, ...(updateOff ? { updateOff } : {}), ...(update ? { update } : {}), ...claude, ...(dispatches?.length ? { dispatches } : {}), ...(this.usage ? { usage: this.usage } : {}) };
    if (!this.link) return { ...self, hub: "not-logged-in", mode: "none", outbox: 0, queued: 0, oldHooks, oldPlugin };
    const c = this.link.credentials();
    return {
      ...self,
      hub: this.link.status,
      mode: this.link.mode,
      user: this.link.user,
      outbox: this.store.outboxSize(),
      queued: this.store.pendingCallCount(),
      ...(this.link.offlineSince ? { offlineSince: this.link.offlineSince } : {}),
      ...(c ? { hubUrl: c.hub } : {}),
      ...(!c && this.link.mode === "team" && this.link.namedHub ? { loginHub: this.link.namedHub } : {}),
      error: this.link.lastError,
      oldHooks,
      oldPlugin,
      ...(this.fleetPaused ? { fleetPaused: this.fleetPaused } : {}),
    };
  }

  /**
   * RL-24: the fleet pause from the hub's last sync reply that carried it (undefined: the hub never
   * said, an older hub; treated as not paused). While it is set no queued headless run starts.
   */
  private fleetPaused: FleetPause | null | undefined;

  /** The account usage (in memory only: the poll at the next start gives it again). */
  private usage: AccountUsage | undefined;
  /** When the last poll gave a usage. */
  private usagePolledAt: number | undefined;
  /** The usage each session's status line gave last, by session id. */
  private readonly lineUsage = new Map<string, AccountUsage>();

  /** Ask Claude Code for the usage (every USAGE_POLL_MS). No answer: the last one stays, with its time. */
  async pollUsage(): Promise<void> {
    if (!this.deps.planUsage || this.config.statusLine === false) return;
    const u = await this.deps.planUsage().catch((e: unknown) => void this.deps.log(`usage: ${String(e)}`));
    if (!u) return;
    this.usagePolledAt = this.deps.now();
    this.setUsage(u);
  }

  /** Event clients get a status only when the numbers change. */
  private setUsage(u: AccountUsage): void {
    const changed = !sameUsage(u, this.usage);
    this.usage = u;
    if (changed) this.events?.poke();
  }

  /**
   * A status line's input, used only while the poll gives nothing. It has the numbers of that
   * session's last API reply and an idle session sends the same old ones again and again, so after
   * the first usage only numbers that changed within their own session count.
   */
  private handleStatusLine(input: StatusLineInput): { ok: true } {
    const u = usageFromStatusLine(input, this.deps.now());
    if (!u) return { ok: true };
    const sid = input.session_id ?? "";
    const before = this.lineUsage.get(sid);
    this.lineUsage.set(sid, u);
    if (this.usagePolledAt !== undefined && this.deps.now() - this.usagePolledAt < 3 * USAGE_POLL_MS) return { ok: true };
    if (!this.usage || (before && !sameUsage(u, before))) this.setUsage(u);
    return { ok: true };
  }

  /** RL-24: keep the reply's pause; notify once per change (not for the first reply after start). */
  private applyFleetPause(p: FleetPause | null): void {
    const prev = this.fleetPaused;
    this.fleetPaused = p;
    if (prev === undefined) return;
    if (prev === null ? p === null : p !== null && p.since === prev.since) return;
    if (!notifyChannels(this.config).any) return;
    const text = p ? `fleet paused by @${p.by}${p.via ? ` via ${p.via}` : ""}: ${p.reason}` : "fleet resumed";
    void this.deps.notify("mesh", text).catch(() => undefined);
  }

  private maybeNotify(prev: Session | undefined, s: Session): void {
    if (s.state !== "needs_you") {
      this.notified.delete(s.sid);
      return;
    }
    const key = `${s.needs}:${s.lastStopAt ?? ""}`;
    if (prev?.state === "needs_you" && prev.needs === s.needs && this.notified.get(s.sid) === key) return;
    if (this.notified.get(s.sid) === key) return;
    this.notified.set(s.sid, key);
    if (notifyChannels(this.config).any) void this.deps.notify(`mesh · ${sessionLabel(s)}`, needsLabel(s), notifyTarget(s)).catch(() => undefined);
  }

  private ctx() {
    return { now: this.deps.now(), newId: this.deps.newId, rules: this.rules };
  }

  /** Bash tool commands per Claude pid, or undefined when the daemon can't sample them. */
  private shellsOf(pids: readonly number[]): ReadonlyMap<number, number> | undefined {
    if (!this.deps.shells || pids.length === 0) return undefined;
    try {
      return this.deps.shells(pids);
    } catch (e) {
      this.deps.log(`shell sample failed: ${String(e)}`);
      return undefined;
    }
  }

  /** RL-37: job-control state per Claude pid, or undefined when the daemon can't read it. */
  private stoppedOf(pids: readonly number[]): ReadonlyMap<number, boolean> | undefined {
    if (!this.deps.stopped || pids.length === 0) return undefined;
    try {
      return this.deps.stopped(pids);
    } catch (e) {
      this.deps.log(`process state sample failed: ${String(e)}`);
      return undefined;
    }
  }

  handleHook(kind: HookKind, input: HookInput, headers: HookHeaders): object {
    const now = this.deps.now();
    const ev: HookEvent = toHookEvent(kind, input, headers, now);
    // A turn that ends with a command still running (sent to the background) is not idle.
    if (kind === "Stop" && ev.pid !== undefined && ev.agent !== "opencode") {
      const n = this.shellsOf([ev.pid])?.get(ev.pid);
      if (n !== undefined) ev.shells = n;
    }
    if (kind === "SubagentStart" || kind === "SubagentStop") {
      // A subagent never changes its session's state; it is captured for the ledger only.
      try {
        this.captureSubagent(kind, ev);
        // RL-62 REQ-62-24: the session's running Task subagents.
        this.refreshSubagents();
      } catch (e) {
        this.deps.log(`subagent capture failed: ${String(e)}`);
      }
      return {};
    }
    // RL-30 REQ-SKILL-4: the skill hooks never change a session's state or counters.
    if (kind === "PostToolUse" || kind === "UserPromptExpansion") {
      try {
        if (kind === "UserPromptExpansion" && ev.commandName !== undefined) {
          const s = this.sessions.find((x) => x.state !== "ended" && x.claudeSessionIds.includes(ev.claudeSessionId));
          if (s) this.dispatches?.onCommand(s.sid, ev.commandName, ev.promptId);
        }
        this.captureSkill(kind, ev);
      } catch (e) {
        this.deps.log(`skill capture failed: ${String(e)}`);
      }
      return {};
    }
    // RL-67 REQ-DP-13: Claude wraps a long paste in a tag; what was pasted is compared and recorded.
    const prompt = input.prompt === undefined ? undefined : pastedText(input.prompt);
    let askTyped = false;
    if (kind === "UserPromptSubmit" && prompt !== undefined) {
      this.typed = this.typed.filter((t) => now - t.at < 120_000);
      const i = this.typed.findIndex((t) => t.text.trim() === prompt.trim());
      if (i >= 0) {
        ev.delivered = true;
        askTyped = this.typed[i]?.turn !== undefined;
        this.typed.splice(i, 1);
      }
    }
    const sid = this.applyEvent(ev);
    // RL-67 REQ-DP-13: the text of a dispatch reached the prompt.
    if (kind === "UserPromptSubmit" && prompt !== undefined) this.dispatches?.onPrompt(sid, prompt, ev.promptId);
    // RL-44 REQ-AD-11: the role session's prompt opens a turn, its Stop closes it. RL-45 REQ-AS-6: a
    // prompt that a paste of an ask explains joins the ask's turn.
    const joins = kind === "UserPromptSubmit" && (askTyped || this.supervisor?.joinsPaste(sid) === true);
    const closed = this.aide?.onHook(kind, sid, ev, prompt, joins);
    // RL-45 REQ-AS-6: the role session of a supervised aide: the next ask is this Stop's reply.
    const reply = this.supervisor?.afterHook(kind, sid, ev, closed);
    if (reply) return reply;

    // RL-1: a headless run's session gets no messages; they stay in the inbox.
    if (kind === "Stop" && this.quiet(sid)) return {};
    if (kind === "Stop") {
      if (ev.stopHookActive !== true) {
        const [next] = this.store.pendingMessages(sid);
        if (next) {
          this.settle(next, "delivered", "stop");
          this.deps.log(`delivered message ${next.id} to ${sid} via Stop hook`);
          return stopReply(next.text);
        }
      }
      setTimeout(() => void this.deliverPending(sid).catch(() => undefined), 250).unref();
    }
    return {};
  }

  /** Apply a normalised hook event (from any agent); returns the session's sid. */
  private applyEvent(ev: HookEvent): string {
    const placeholders = new Set(this.sessions.filter((x) => x.launching).map((x) => x.sid));
    const result = applyHook(this.sessions, ev, this.ctx());
    this.commit(result);
    const sid = result.changed[0] as string;
    // RL-62 REQ-62-20, 37: the lineage signals, while the process surely runs.
    try {
      this.readLineage(sid, ev);
    } catch (e) {
      this.deps.log(`lineage read failed: ${String(e)}`);
    }
    this.store.appendHookEvent(sid, ev);
    // RL-67: a turn of a dispatch ended; the first hook of a pane a dispatch opened gets its text queued.
    if (ev.kind === "Stop") this.dispatches?.onStop(sid, ev);
    this.dispatches?.pump();
    // RL-1: the session of a headless run holds the run's step at once, whatever the hub bind answers.
    if (ev.kind === "SessionStart" && this.runs) {
      const runStep = this.runs.onSessionStart(sid, ev.claudeSessionId);
      if (runStep && this.sessions.find((x) => x.sid === sid)?.step !== runStep) this.update(sid, { step: runStep, nudges: 0, escalated: false });
    }
    // The step to bind: the hook's MESH_STEP, else the step of the `mesh run` placeholder this
    // session just took over (MM-3: `mesh accept --launch` and the launcher open such windows).
    // RL-44 REQ-AD-5: an aide session binds no step from X-Mesh-Step.
    const hint = this.aideSession(sid) ? undefined : (ev.stepHint ?? (placeholders.has(sid) ? this.sessions.find((x) => x.sid === sid)?.step : undefined));
    if (ev.kind === "SessionStart" && hint && this.link) {
      const s = this.sessions.find((x) => x.sid === sid);
      // Bind the step to this session at the hub (so its messages reach it), once per session and
      // step. A `mesh run` window's placeholder already carries the step: bind it anyway.
      const key = `${sid}:${hint}`;
      if (s && (s.step !== hint || !this.boundSteps.has(key))) {
        this.boundSteps.add(key);
        const step = hint;
        void this.link
          .rpc("POST", `/v1/steps/${encodeURIComponent(step)}/claim`, { sid }, `bind:${sid}:${step}`)
          .then(() => this.update(sid, { step, nudges: 0, escalated: false }))
          .catch((e) => this.deps.log(`could not bind ${sid} to ${step}: ${String(e)}`));
      }
    }
    return sid;
  }

  // ---------- OpenCode ----------

  /**
   * An event from the mesh plugin in an OpenCode server. The reply may carry a message for the
   * plugin to hand to that session (OpenCode queues it behind a running turn).
   */
  handleOpenCodeEvent(e: OpenCodeEvent): OpenCodeReply {
    const now = this.deps.now();
    if (e.type === "location.shutdown") {
      // A shared server stops one location (folder) at a time; a private one stops with its terminal.
      this.endOpenCodeServer(e.pid, "opencode exited", e.standalone ? undefined : e.cwd);
      return {};
    }
    const ev = openCodeToHookEvent(e, now);
    if (!ev) return {};
    this.applyEvent(ev);
    const [deliver] = this.takeOpenCodeDeliveries([ev.claudeSessionId]);
    return deliver ? { deliver } : {};
  }

  /** Every live session an OpenCode server reported (in that folder, when given) ends with it. */
  private endOpenCodeServer(pid: number, reason: string, cwd?: string): void {
    for (const s of this.sessions.filter((x) => x.agent === "opencode" && x.pid === pid && x.state !== "ended" && (cwd === undefined || x.cwd === cwd))) {
      const id = s.claudeSessionIds.at(-1);
      if (!id) continue;
      this.applyEvent({ kind: "SessionEnd", agent: "opencode", at: this.deps.now(), claudeSessionId: id, cwd: s.cwd, reason });
    }
  }

  /**
   * Messages the plugin can deliver now to these OpenCode sessions (by OpenCode session id): the
   * oldest pending one each, unless a permission prompt is open. Marked delivered when handed over.
   */
  takeOpenCodeDeliveries(ids: readonly string[]): { sessionID: string; text: string }[] {
    const out: { sessionID: string; text: string }[] = [];
    const now = this.deps.now();
    for (const id of ids) {
      const s = this.sessions.find((x) => x.agent === "opencode" && x.state !== "ended" && x.claudeSessionIds.at(-1) === id);
      if (!s) continue;
      const [m] = this.store.pendingMessages(s.sid);
      if (!m || now - m.createdAt > MESSAGE_TTL_MS) continue;
      if (s.state === "needs_you" && (s.needs === "permission" || s.needs === "dialog")) continue;
      this.settle(m, "delivered", "opencode");
      this.deps.log(`delivered message ${m.id} to ${s.sid} via the OpenCode plugin`);
      if (s.state !== "working") this.markWorking(s.sid);
      out.push({ sessionID: id, text: m.text });
    }
    return out;
  }

  /** OpenCode sessions whose server process is gone (killed without a shutdown event). */
  private checkOpenCodeServers(): void {
    const alive = this.deps.alive;
    if (!alive) return;
    const pids = new Set(this.sessions.filter((x) => x.agent === "opencode" && x.state !== "ended" && x.pid !== undefined).map((x) => x.pid as number));
    for (const pid of pids) if (!alive(pid)) this.endOpenCodeServer(pid, "process exited");
  }

  /**
   * One reconcile pass that starts after this call. While a pass runs (the one `start()` begins,
   * or a timer's), the call waits for it and then runs one more; callers waiting meanwhile share
   * that second pass. So a run reaped at start-up is closed when a `reconcile()` returns (RL-7).
   */
  reconcile(): Promise<void> {
    if (!this.reconcileCur) return this.reconcilePass();
    this.reconcileNext ??= this.reconcileCur
      .catch(() => undefined)
      .then(() => {
        this.reconcileNext = undefined;
        return this.reconcilePass();
      });
    return this.reconcileNext;
  }

  private reconcilePass(): Promise<void> {
    const p = this.reconcileOnce().finally(() => {
      if (this.reconcileCur === p) this.reconcileCur = undefined;
    });
    this.reconcileCur = p;
    return p;
  }

  private async reconcileOnce(): Promise<void> {
    const entries = await this.deps.listAgents();
    if (entries !== null) {
      const pids = entries.flatMap((e) => (e.pid !== undefined ? [e.pid] : []));
      this.commit(applyObservation(this.sessions, entries, this.ctx(), this.shellsOf(pids), this.stoppedOf(pids)));
      await this.checkLaunches();
      // RL-57 §4.1: the Claude Code version each session runs, against the installed one.
      this.checkClaudeVersions();
    }
    // RL-1: queue, budgets and ends of headless runs. An ended run waiting for the hub gets a
    // flush first, so a mesh_done queued while offline is replayed before its end is handled.
    // A run's hub call waiting for a retry while the link is offline checks the hub at once.
    const probeNow = this.runs?.retryDue() === true;
    if (probeNow || this.runs?.waitingOnHub()) await this.link?.flush({ probeNow });
    await this.runs?.reconcile();
    if (entries === null) return;
    this.dispatches?.pump();
    await this.deliverPending();
    // RL-45 REQ-AS-6: an ask after each reconcile.
    await this.supervisor?.deliver();
    await this.link?.flush();
  }

  /** `mesh run` opened a window for Claude: record it until Claude's first hook arrives. */
  async launch(l: LaunchRequest): Promise<Session | undefined> {
    const r = applyLaunch(this.sessions, l, this.ctx());
    this.commit(r);
    await this.checkLaunches();
    const sid = r.changed[0];
    return sid ? this.sessions.find((s) => s.sid === sid) : undefined;
  }

  /** Read the panes of windows whose Claude hasn't sent a hook yet (the folder trust prompt). */
  async checkLaunches(): Promise<void> {
    if (!this.deps.paneText) return;
    for (const s of this.sessions.filter((x) => x.launching && x.state !== "ended" && x.pane)) {
      const screen = await this.deps.paneText(s.pane as string, { socketPath: s.tmuxSocket });
      this.commit(applyLaunchScreen(this.sessions, s.sid, screen, this.ctx()));
    }
  }

  /** Sessions whose transcript end this daemon read at least once (the CTX and MODEL columns). */
  private readonly ctxTried = new Set<string>();

  checkTranscripts(): void {
    for (const s of this.sessions) {
      if (s.state === "ended") continue;
      // Sessions that started before `mesh setup` never sent a hook with their transcript's path;
      // Claude Code keeps it under projects/<folder>/<session id>.jsonl.
      const path = s.transcriptPath ?? transcriptGuess(s);
      if (!path) continue;
      const m = this.deps.mtime(path);
      if (m === undefined) continue;
      // The CTX and MODEL columns: read the transcript's end when it changed, and once per session after a start.
      const read = m !== s.transcriptMtime || !this.ctxTried.has(s.sid);
      if (read) this.ctxTried.add(s.sid);
      const tail = this.deps.tail;
      // RL-62 REQ-62-30: a value read from this transcript stays when its end has no usage record
      // (read up to 512 KB, past the 256 KB of 0.1.82, so a newer value is not missed); with no
      // value (a start, a new transcript) read back up to 4 MB. Once per mtime.
      const kept = s.ctxTokens !== undefined && s.ctxPath === path;
      const ctx = read && tail ? readContextTokens(path, tail, kept ? CTX_READ_WINDOWS.slice(0, 2) : CTX_READ_WINDOWS) : undefined;
      this.commit(applyTranscriptMtime(this.sessions, s.sid, m, ctx?.read ? { tokens: ctx.tokens, path, model: ctx.model, at: ctx.at } : undefined));
    }
  }

  // ---------- RL-62 lineage and Task subagents ----------

  /** Sessions whose first-hook lineage read was done (or tried) by this daemon. */
  private readonly lineageTried = new Set<string>();
  /** REQ-62-23: whether a session's command line had `-p`/`--print` at its first hook. */
  private readonly lineagePrint = new Map<string, boolean>();
  /** Transcript heads read; `done`: not read again (20 records seen, all found, or the session ended). */
  private readonly lineageHeads = new Map<string, TranscriptHead & { done: boolean }>();

  /**
   * RL-62 REQ-62-20, 37: on a session's first hook, read its environment and ppid chain (synchronously:
   * a short `claude -p` may end seconds later), store them as `lineageHints` and try to link at once.
   */
  private readLineage(sid: string, ev: HookEvent): void {
    const fs = this.deps.lineage;
    if (!fs || ev.pid === undefined || ev.agent === "opencode" || this.lineageTried.has(sid)) return;
    const s = this.sessions.find((x) => x.sid === sid);
    if (!s || s.lineageHints !== undefined || s.state === "ended" || s.pid !== ev.pid) return;
    this.lineageTried.add(sid);
    const t0 = performance.now();
    // The chain stops at the daemon: its headless runs are its own children.
    const read = readHints(ev.pid, fs, process.pid);
    const ms = performance.now() - t0;
    if (ms > LINEAGE_BUDGET_MS) this.deps.log(`lineage read of pid ${ev.pid} took ${ms.toFixed(1)} ms`);
    if (!read) return;
    if (read.print !== undefined) this.lineagePrint.set(sid, read.print);
    const link = s.parent === undefined ? resolveParent({ ...s, lineageHints: read.hints }, this.sessions, this.deps.now()) : undefined;
    this.commit(applyParent(this.sessions, sid, { hints: read.hints, parent: link?.parent, parentVia: link?.via, print: read.print === true }));
  }

  /**
   * RL-62 REQ-62-20, 23, 38 (the 30 s sweep): for each session with no parent, resolve its stored hints
   * against the sessions known now and read its transcript head for a `derived-from` record; for a
   * linked child not yet `print`, its head's `entrypoint`. A head is read until 20 records were seen
   * (the negative cache), the parent and entrypoint were found, or once after the session ended.
   */
  checkLineage(): void {
    const fs = this.deps.lineage;
    const now = this.deps.now();
    for (const s of this.sessions) {
      if (s.agent === "opencode" || s.launching || isHidden(s)) continue;
      if (s.parent !== undefined && s.kind === "print") continue;
      let head = this.lineageHeads.get(s.sid);
      if (fs && !head?.done) {
        const path = s.transcriptPath ?? transcriptGuess(s);
        const text = path ? fs.head(path, HEAD_BYTES) : undefined;
        if (text !== undefined) {
          const h = parseTranscriptHead(text);
          head = { ...h, done: h.records >= HEAD_RECORDS || (h.parentClaudeId !== undefined && h.entrypoint !== undefined) || s.state === "ended" };
          this.lineageHeads.set(s.sid, head);
        } else if (s.state === "ended") {
          // Review r1 N-5: an ended session's transcript that cannot be read will not appear: one try.
          head = { records: 0, done: true };
          this.lineageHeads.set(s.sid, head);
        }
      }
      const cur = this.sessions.find((x) => x.sid === s.sid) ?? s;
      const link = cur.parent === undefined ? resolveParent(cur, this.sessions, now, head?.parentClaudeId) : undefined;
      const print = this.lineagePrint.get(s.sid) === true || head?.entrypoint === "sdk-cli";
      if (link || (print && cur.parent !== undefined)) this.commit(applyParent(this.sessions, s.sid, { parent: link?.parent, parentVia: link?.via, print }));
    }
    const known = new Set(this.sessions.map((s) => s.sid));
    for (const m of [this.lineageHeads, this.lineagePrint]) for (const sid of m.keys()) if (!known.has(sid)) m.delete(sid);
  }

  /** RL-62 REQ-62-24: each session's running Task subagents, from the `AgentRun` store. */
  private refreshSubagents(): void {
    const now = this.deps.now();
    const runs = this.store.agentRunsSavedSince(now - SUBAGENT_MAX_MS);
    this.commit(applySubagents(this.sessions, runningSubagents(runs, this.sessions, now)));
  }

  /** RL-57: what each session's version was read from (pid, transcript); read again when it changes. */
  private readonly versionReadKey = new Map<string, string>();
  private installedRead: Promise<void> | undefined;

  /**
   * RL-57 §4.1, D1–D3: set `claudeVersion` on each live Claude Code session (read again when its pid
   * changes; while unknown or read from the transcript, also when its transcript changes) and `claudeOutdated` against the
   * installed Claude (D2 cache, read again when due or when a session runs a newer one).
   */
  checkClaudeVersions(): void {
    const fs = this.deps.versionFs;
    if (!fs) return;
    const inst = this.deps.installedClaude;
    let newer = false;
    const installed = inst?.current()?.version;
    const patches = new Map<string, Partial<Session>>();
    for (const s of this.sessions) {
      if (s.state === "ended" || s.agent === "opencode") {
        this.versionReadKey.delete(s.sid);
        continue;
      }
      const path = s.transcriptPath ?? transcriptGuess(s);
      // An exe version holds for the pid (keyed on pid and path); an unknown one or one read from the
      // transcript is read again when the transcript changes too: after a restart the first read can
      // see the old process's last line (review r2 M2).
      const base = `${s.pid ?? "-"}|${path ?? ""}`;
      const withMtime = `${base}|${s.transcriptMtime ?? ""}`;
      const seen = this.versionReadKey.get(s.sid);
      let version = s.claudeVersion;
      if (seen !== base && seen !== withMtime) {
        const read = readRunningVersion(s.pid, path, fs);
        version = read?.version;
        // Only a fresh read asks for a new read of the installed one (a newer build on another PATH would ask every pass).
        if (version !== undefined && inst?.noteRunning(version)) newer = true;
        this.versionReadKey.set(s.sid, read?.from === "exe" ? base : withMtime);
      }
      const patch = this.versionPatch(s, version, installed);
      // Remote Control can be turned on or off at any time (`/remote-control`): read each pass.
      const rc = remoteControlOf(s.pid, this.deps.claudeSessionsDir, fs);
      if (patch || rc !== s.remoteControl) patches.set(s.sid, { ...(patch ?? {}), remoteControl: rc });
    }
    this.applyVersionPatches(patches);
    if (inst && (newer || inst.due(this.deps.now()))) void this.refreshClaude().catch((e) => this.deps.log(`claude version: ${String(e)}`));
  }

  /** RL-57 D2: read the installed Claude Code again, then the outdated marks. Calls meanwhile share the read. */
  refreshClaude(): Promise<void> {
    const inst = this.deps.installedClaude;
    if (!inst) return Promise.resolve();
    this.installedRead ??= (async () => {
      const before = inst.current();
      const now = await inst.refresh().catch(() => undefined);
      if (now && (now.version !== before?.version || now.remoteControl !== before?.remoteControl)) {
        this.deps.log(`claude ${now.version} installed (remote control: ${now.remoteControl ? "yes" : "no"})`);
      }
      const installed = inst.current()?.version;
      const patches = new Map<string, Partial<Session>>();
      for (const s of this.sessions) {
        if (s.state === "ended" || s.agent === "opencode") continue;
        const patch = this.versionPatch(s, s.claudeVersion, installed);
        if (patch) patches.set(s.sid, patch);
      }
      this.applyVersionPatches(patches);
    })().finally(() => {
      this.installedRead = undefined;
    });
    return this.installedRead;
  }

  /** The version fields `s` should have, when they differ from what it has (D3: false is stored as absent). */
  private versionPatch(s: Session, version: string | undefined, installed: string | undefined): Partial<Session> | undefined {
    const outdated = isOutdated(version, installed);
    if (version === s.claudeVersion && outdated === (s.claudeOutdated === true)) return undefined;
    return { claudeVersion: version, claudeOutdated: outdated ? true : undefined };
  }

  private applyVersionPatches(patches: ReadonlyMap<string, Partial<Session>>): void {
    if (patches.size === 0) return;
    const sessions = this.sessions.map((x) => {
      const p = patches.get(x.sid);
      if (!p) return x;
      const s: Session = { ...x, ...p };
      if (s.claudeVersion === undefined) delete s.claudeVersion;
      if (s.claudeOutdated === undefined) delete s.claudeOutdated;
      if (s.remoteControl === undefined) delete s.remoteControl;
      return s;
    });
    this.commit({ sessions, changed: [...patches.keys()] });
  }

  tick(): void {
    const now = this.deps.now();
    this.checkOpenCodeServers();
    this.commit(applyTick(this.sessions, this.ctx(), this.runs?.liveRunSids(), this.debriefSids()));
    // RL-62 REQ-62-24: the 6 h cap and ended sessions.
    this.refreshSubagents();
    this.autopilot();
    // RL-46 REQ-PR-8: open proposals past their time expire.
    this.proposals?.expire();
    // RL-47 REQ-DG-4: the digest check and the send gates.
    this.digests?.tick();
    // Forget long-ended sessions in memory; the store keeps them a week. RL-14: a session whose final
    // state time the hub has not accepted yet stays (at most the week).
    const sent = this.link?.stateTimeSent;
    this.sessions = this.sessions.filter(
      (s) => s.state !== "ended" || now - (s.endedAt ?? 0) < 24 * 60 * 60_000 || (sent !== undefined && now - (s.endedAt ?? 0) < 7 * 24 * 60 * 60_000 && finalPending(s, sent)),
    );
    this.store.pruneSessions(now - 7 * 24 * 60 * 60_000);
    this.store.pruneHookEvents(now - 30 * 24 * 60 * 60_000);
    this.store.pruneEventLog(now - 30 * 24 * 60 * 60_000);
    this.store.pruneStepCache(now - 30 * 24 * 60 * 60_000);
    this.store.pruneAgentRuns(now - 60 * 24 * 60 * 60_000);
  }

  /**
   * The live sessions that hold a debrief step: they wait for their person by design, so they never
   * stall. A step whose mode is not known yet is read from the step cache, else from the hub once
   * (in the background; the next tick uses the answer).
   */
  private debriefSids(): Set<string> {
    const out = new Set<string>();
    for (const s of this.sessions) {
      if (s.state === "ended" || s.step === undefined) continue;
      if (this.stepModeOf(s.step) === "debrief") out.add(s.sid);
    }
    return out;
  }

  private stepModeOf(step: string): string | null | undefined {
    const known = this.stepModes.get(step);
    if (known !== undefined) return known;
    const cached = this.store.cachedStep(step);
    if (cached) {
      const mode = cached.ctx.step.policy?.mode ?? null;
      this.stepModes.set(step, mode);
      return mode;
    }
    const link = this.link;
    if (!link || link.offline || this.stepModesReading.has(step)) return undefined;
    this.stepModesReading.add(step);
    void link
      .rpc<StepView>("GET", `/v1/steps/${encodeURIComponent(step)}`)
      .then((v) => void this.stepModes.set(step, v.context.step.policy?.mode ?? null))
      .catch(() => undefined)
      .finally(() => this.stepModesReading.delete(step));
    return undefined;
  }

  /** Nudge stalled sessions, escalate after two nudges (plan §3.6). */
  autopilot(): void {
    for (const s of this.sessions) {
      if (this.quiet(s.sid)) continue;
      const action = decide(s, this.autopilotOf(s));
      if (!action) continue;
      if (action.kind === "nudge") {
        this.store.queueMessage(s.sid, action.text, this.deps.now());
        this.update(s.sid, { nudges: (s.nudges ?? 0) + 1 });
        this.link?.enqueue({ id: randomUUID(), at: this.deps.now(), type: "session.nudged", sid: s.sid, ...(s.step ? { step: s.step } : {}), payload: { n: (s.nudges ?? 0) + 1 } });
        void this.deliverPending(s.sid);
      } else {
        this.update(s.sid, { escalated: true });
        this.link?.enqueue({ id: randomUUID(), at: this.deps.now(), type: "session.escalated", sid: s.sid, ...(s.step ? { step: s.step } : {}) });
        if (notifyChannels(this.config).any) void this.deps.notify(`mesh · ${sessionLabel(s)}`, `stalled on ${s.step} after 2 nudges`, notifyTarget(s)).catch(() => undefined);
      }
    }
  }

  // ---------- messages ----------

  say(target: string, text: string): { message: Message; sid: string } {
    const s = findSession(this.sessions, target);
    if (!s) throw new HttpError(404, `no live session matches "${target}"`);
    if (this.aideSession(s.sid)) throw notTarget(s);
    const message = this.store.queueMessage(s.sid, text, this.deps.now());
    void this.deliverPending(s.sid).catch(() => undefined);
    return { message, sid: s.sid };
  }

  /** Try to deliver the oldest pending message of each session (or of one session). */
  async deliverPending(onlySid?: string): Promise<void> {
    const now = this.deps.now();
    const pending = this.store.pendingMessages(onlySid);
    const firstPerSession = new Map<string, Message>();
    for (const m of pending) if (!firstPerSession.has(m.sid)) firstPerSession.set(m.sid, m);

    for (const m of pending) {
      // RL-1: a headless run's messages stay in the inbox (no expiry while it runs; aged from the run's end once it finished).
      if (this.messageAge(m, now) > MESSAGE_TTL_MS && !this.held(m.sid, now)) this.settle(m, "failed", "not delivered within an hour");
    }
    for (const [sid, m] of firstPerSession) {
      if (this.messageAge(m, now) > MESSAGE_TTL_MS || this.delivering.has(sid) || this.held(sid, now)) continue;
      const s = this.sessions.find((x) => x.sid === sid);
      const plan = planDelivery(s, now, this.rules);
      if (plan.method === "fail") {
        this.settle(m, "failed", plan.reason);
        continue;
      }
      if (plan.method === "stop" || plan.method === "wait" || !s) continue;
      this.delivering.add(sid);
      try {
        if (plan.method === "paste") {
          // RL-67 REQ-DP-14: an unsent draft would be sent with the text; copy mode and vim NORMAL would eat it.
          const why = await this.pasteHeld(s, m, now);
          if (why !== undefined) {
            if (this.pasteWaits.get(sid) !== why) {
              this.pasteWaits.set(sid, why);
              this.deps.log(`message ${m.id} for ${sid} waits: ${why}`);
              this.events?.poke();
            }
            continue;
          }
          this.pasteWaits.delete(sid);
          // The check read the pane: a hook may have changed the session meanwhile.
          const again = planDelivery(this.sessions.find((x) => x.sid === sid), this.deps.now(), this.rules);
          if (again.method !== "paste" || again.pane !== plan.pane) continue;
          this.typed.push({ text: m.text, at: now });
          const ok = await this.deps.paste(plan.pane, m.text, { socketPath: s.tmuxSocket });
          if (ok) {
            this.settle(m, "delivered", "paste");
            this.markWorking(sid);
          } else {
            this.typed.pop();
          }
        } else if (plan.method === "wake") {
          this.typed.push({ text: m.text, at: now });
          const r = await this.deps.wakeBackground({ bgId: plan.bgId, sessionId: plan.sessionId, cwd: s.cwd }, m.text);
          if (r.ok) {
            this.settle(m, "delivered", "wake");
            this.markWorking(sid);
          } else {
            this.settle(m, "failed", r.error ?? "wake failed");
          }
        }
      } finally {
        this.delivering.delete(sid);
      }
    }
  }

  /**
   * RL-67 REQ-DP-14: why the text may not be pasted into the session now. A Claude that has just started and draws no
   * input box yet would lose it: the first minute, such a screen waits too.
   */
  private async pasteHeld(s: Session, m: Message, now: number): Promise<string | undefined> {
    if (!this.deps.paneState || s.agent === "opencode") return undefined;
    const p = await this.deps.paneState(s.pane as string, { socketPath: s.tmuxSocket });
    if (!p) return undefined;
    const why = pasteBlock(p);
    if (why !== undefined) return why;
    return s.turns === 0 && now - m.createdAt < 60_000 && parsePrompt(p.screen).kind === "unknown" ? "Claude is starting" : undefined;
  }

  /**
   * RL-14: the hub's verdict on the step-holding sessions of a sync body: a session it lists does not
   * hold its step (its state time stops there); one it does not list holds it again.
   */
  private applyNotHeld(sids: readonly string[], notHeld: readonly { sid: string; step: string }[]): void {
    const listed = new Set(notHeld.map((x) => `${x.sid}\n${x.step}`));
    const changed: string[] = [];
    const next = this.sessions.map((s) => {
      if (!sids.includes(s.sid) || s.step === undefined) return s;
      const n = withHeld(s, !listed.has(`${s.sid}\n${s.step}`));
      if (n !== s) changed.push(s.sid);
      return n;
    });
    if (changed.length) this.commit({ sessions: next, changed });
  }

  /** After typing a prompt, don't type again until Claude reports the new state. */
  private markWorking(sid: string): void {
    const i = this.sessions.findIndex((x) => x.sid === sid);
    if (i < 0) return;
    const prev = this.sessions[i] as Session;
    const s: Session = accrue(prev, { ...prev, state: "working" }, this.deps.now());
    delete s.observed;
    delete s.needs;
    this.sessions = this.sessions.map((x, j) => (j === i ? s : x));
    this.store.saveSessions([s], this.deps.now());
    this.events?.poke();
  }

  snapshot(): SessionsResponse {
    const now = this.deps.now();
    return {
      sessions: this.sessions.filter((s) => !isHidden(s) && (s.state !== "ended" || now - (s.endedAt ?? 0) < SHOW_ENDED_MS)),
      messages: this.store.recentMessages(now - SHOW_ENDED_MS),
      ...(this.aide ? { aide: this.aide.roleSids() } : {}),
    };
  }

  private dispatcher(): Dispatches {
    if (!this.dispatches) throw new HttpError(404, "this daemon has no dispatches");
    return this.dispatches;
  }

  // ---------- HTTP ----------

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      this.guard(req);
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const path = url.pathname;
      // ---------- RL-59 WP3 GET /local/events ----------
      if (req.method === "GET" && path === "/local/events") {
        if (!this.events) throw new HttpError(503, "the daemon is not started");
        return this.events.attach(req, res);
      }
      // Before afterChange: a status line posts often, and pokes only when the usage changes.
      if (req.method === "POST" && path === STATUSLINE_ROUTE) {
        const parsed = StatusLineInput.safeParse(await readJson(req));
        if (!parsed.success) throw new HttpError(400, "invalid status-line input");
        return send(res, 200, this.handleStatusLine(parsed.data));
      }
      if (req.method !== "GET") this.afterChange(res, path);
      // ---------- end RL-59 WP3 ----------
      if (req.method === "POST" && path.startsWith("/mesh/hook/")) {
        const kind = hookKindFromSlug(path.slice("/mesh/hook/".length));
        if (!kind) throw new HttpError(404, "unknown hook");
        const parsed = HookInput.safeParse(await readJson(req));
        if (!parsed.success) throw new HttpError(400, "invalid hook input");
        const h = (n: string) => {
          const v = req.headers[n];
          return typeof v === "string" && v !== "" ? v : undefined;
        };
        const headers: HookHeaders = {};
        const pid = h("x-claude-pid");
        const pane = h("x-tmux-pane");
        const tmux = h("x-tmux");
        const autopilot = h("x-mesh-autopilot");
        const stepHint = h("x-mesh-step");
        if (autopilot) headers.autopilot = autopilot;
        if (stepHint) headers.step = stepHint;
        if (pid) headers.claudePid = pid;
        if (pane) headers.tmuxPane = pane;
        if (tmux) headers.tmux = tmux;
        const hooks = h("x-mesh-hooks");
        const sentAt = h("x-mesh-at");
        if (hooks) headers.hooks = hooks;
        if (sentAt) headers.sentAt = sentAt;
        return send(res, 200, this.handleHook(kind, parsed.data, headers));
      }
      if (req.method === "POST" && path === "/mesh/agent-event/opencode") {
        const parsed = OpenCodeEvent.safeParse(await readJson(req));
        if (!parsed.success) throw new HttpError(400, "invalid OpenCode event");
        return send(res, 200, this.handleOpenCodeEvent(parsed.data));
      }
      if (req.method === "POST" && path === "/mesh/agent-poll/opencode") {
        const parsed = OpenCodePoll.safeParse(await readJson(req));
        if (!parsed.success) throw new HttpError(400, "expected {sessionIDs}");
        return send(res, 200, { deliver: this.takeOpenCodeDeliveries(parsed.data.sessionIDs) });
      }
      if (req.method === "GET" && path === "/local/health") {
        return send(res, 200, { ok: true, port: this.port, sessions: this.sessions.filter((s) => s.state !== "ended").length });
      }
      if (req.method === "GET" && path === "/local/sessions") return send(res, 200, this.snapshot());
      if (req.method === "GET" && path === "/local/runs") return send(res, 200, { runs: this.runs?.list() ?? [] });
      if (req.method === "POST" && path === "/local/launch") {
        const body = LaunchRequest.safeParse(await readJson(req));
        if (!body.success) throw new HttpError(400, "expected {pane, cwd}");
        return send(res, 200, { session: (await this.launch(body.data)) ?? null });
      }
      if (req.method === "POST" && path === "/local/labels") return send(res, 200, await this.labels(await readJson(req)));
      if (req.method === "POST" && path === "/local/kill") {
        const raw = await readJson(req);
        const b = (typeof raw === "object" && raw !== null ? raw : {}) as { sid?: unknown; scope?: unknown };
        if (typeof b.sid !== "string" || b.sid === "") throw new HttpError(400, "expected {sid}");
        // No scope (mesh kill, a TUI before 0.1.90): a suspended session only.
        if (b.scope === undefined || b.scope === "suspended") return send(res, 200, await this.killSuspended(b.sid));
        if (b.scope !== "idle" && b.scope !== "any") throw new HttpError(400, "scope: suspended, idle or any");
        return send(res, 200, await this.killSession(b.sid, b.scope));
      }
      if (req.method === "POST" && path === "/local/say") {
        const body = SayRequest.safeParse(await readJson(req));
        if (!body.success) throw new HttpError(400, "expected {target, text}");
        return send(res, 200, this.say(body.data.target, body.data.text));
      }
      // RL-67: the direct form of the `t` prompt.
      if (path === "/local/dispatch/repos" && req.method === "GET") return send(res, 200, await this.dispatcher().repos());
      if (path === "/local/dispatch" && req.method === "POST") return send(res, 202, await this.dispatcher().create(await readJson(req)));
      if (req.method === "POST" && path.startsWith("/local/mcp/")) {
        const name = path.slice("/local/mcp/".length);
        const aideTool = (AIDE_TOOL_NAMES as string[]).includes(name);
        if (!(TOOL_NAMES as string[]).includes(name) && !aideTool) throw new HttpError(404, "unknown tool");
        const call = ToolCall.safeParse(await readJson(req));
        if (!call.success) throw new HttpError(400, "expected {pid, args, key}");
        // RL-44 REQ-AD-10: an aide tool is checked (`not-aide`), counted, then run.
        if (aideTool) return send(res, 200, this.aide ? await this.aide.call(name as AideToolName, call.data) : { text: "not-aide: this daemon has no aide", isError: true });
        return send(res, 200, await this.callTool(name as ToolName, call.data));
      }
      if (req.method === "GET" && path === "/local/status") return send(res, 200, { ...this.status(), host: hostname() });
      if (req.method === "POST" && path === "/local/update-check") {
        if (!this.updates.enabled) return send(res, 409, this.updates.offReason());
        return send(res, 200, await this.updates.checkNow());
      }
      if (req.method === "POST" && path === "/local/restart") return this.restartRoute(req, res);
      if (req.method === "POST" && path === "/local/claude-restart") return send(res, 200, this.claudeRestartLog(await readJson(req)));
      if (req.method === "GET" && path === "/local/goals") {
        if (!this.link?.credentials()) throw new HttpError(409, "not logged in to a hub; run: mesh login");
        const live = await this.link.rpc<{ goals: unknown[] }>("GET", "/v1/live");
        return send(res, 200, { goals: live.goals });
      }
      if (req.method === "GET" && path === "/local/pulses") {
        if (!this.link?.credentials()) throw new HttpError(409, "not logged in to a hub; run: mesh login");
        const [{ pulses }, { goals }] = await Promise.all([
          this.link.rpc<{ pulses: PulseView[] }>("GET", "/v1/pulses"),
          this.link.rpc<{ goals: { id: string; state: string }[] }>("GET", "/v1/goals?pulses=1"),
        ]);
        // The state of each goal the pulses' recent slots name, so the TUI can say where the last run is.
        const named = new Set(pulses.flatMap((x) => x.recent.map((r) => r.goal).filter((g): g is string => g !== undefined)));
        const out: PulseList = { pulses, goals: Object.fromEntries(goals.filter((g) => named.has(g.id)).map((g) => [g.id, g.state])) };
        return send(res, 200, out);
      }
      if (req.method === "POST" && path === "/local/act") return await this.actRoute(req, res);
      if (req.method === "GET" && path === "/local/fleet") {
        if (!this.link?.credentials()) throw new HttpError(409, "not logged in to a hub; run: mesh login");
        return send(res, 200, await this.link.rpc<FleetView>("GET", "/v1/fleet"));
      }
      if (req.method === "POST" && path === "/local/autopilot") {
        const b = (await readJson(req)) as { target?: string; level?: string };
        if (!b.target || (b.level !== "off" && b.level !== "nudge" && b.level !== "chain")) throw new HttpError(400, "expected {target, level: off|nudge|chain}");
        return send(res, 200, this.setAutopilot(b.target, b.level));
      }
      if (req.method === "POST" && path === "/local/next") {
        const b = (await readJson(req)) as { target?: string };
        if (!b.target) throw new HttpError(400, "expected {target}");
        return send(res, 200, await this.assignNext(b.target));
      }
      if (req.method === "POST" && path === "/local/accept") return send(res, 200, await this.acceptLocal((await readJson(req)) as Record<string, unknown>));
      if (req.method === "GET" && path === "/local/offers") return send(res, 200, await this.offersLocal());
      if (req.method === "POST" && path === "/local/decline") return send(res, 200, await this.declineLocal((await readJson(req)) as Record<string, unknown>));
      if (req.method === "GET" && path === "/local/debriefs") return send(res, 200, await this.debriefsLocal());
      if (req.method === "POST" && path === "/local/revert") return send(res, 200, await this.revertLocal((await readJson(req)) as Record<string, unknown>));
      if (req.method === "POST" && path === "/local/session-accept") return send(res, 200, this.sessionAccept((await readJson(req)) as Record<string, unknown>));
      if (req.method === "POST" && path === "/local/reconcile") {
        await this.reconcile();
        return send(res, 200, this.snapshot());
      }
      if (req.method === "GET" && path.startsWith("/local/read/")) return send(res, 200, await this.readView(viewName(path.slice("/local/read/".length)), url.searchParams));
      if (req.method === "GET" && path === "/local/activity") return send(res, 200, await this.activityLocal(url.searchParams));
      // RL-59 WP7: the read views of the TUI's Detail layout (src/daemon/views.ts).
      if (req.method === "GET" && path === "/local/views/activity") return send(res, 200, await this.activityFeedLocal());
      if (req.method === "GET" && path === "/local/views/preview") return send(res, 200, await this.previewLocal(url.searchParams));
      if (req.method === "GET" && path === "/local/in-session") return send(res, 200, await this.inSession(url.searchParams.get("pid")));
      if (path.startsWith("/local/aide")) return await this.aideRoute(req, res, path, url.searchParams);
      if (path === "/local/proposals" || path === "/local/proposal-decide" || path === "/local/proposal-hold") return await this.proposalRoute(req, res, path, url.searchParams);
      throw new HttpError(404, "not found");
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) this.deps.log(`error: ${String(e)}`);
      send(res, status, { error: e instanceof Error ? e.message : String(e), ...(e instanceof HttpError && e.code !== undefined ? { code: e.code } : {}) });
    }
  }

  /** RL-45 REQ-AS-8: `GET /local/in-session?pid=N`: is N or an ancestor the pid of a live session? */
  private async inSession(raw: string | null): Promise<{ inSession: boolean; sid?: string }> {
    const pid = raw !== null && /^\d+$/.test(raw) ? Number(raw) : 0;
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new HttpError(400, "expected pid, a positive whole number", "ask-args");
    return inSession(pid, this.sessions);
  }

  /** RL-44: the aide's routes (REQ-AD-6, REQ-AD-13, REQ-AD-14, REQ-AD-15); RL-45 REQ-AS-9. */
  private async aideRoute(req: IncomingMessage, res: ServerResponse, path: string, q: URLSearchParams): Promise<void> {
    const aide = this.aide;
    const sup = this.supervisor;
    if (!aide || !sup) throw new HttpError(404, "this daemon has no aide");
    if (req.method === "GET" && path === "/local/aide") {
      const st = await sup.status();
      this.digests?.decorate(st);
      if (this.aidePin) st.pin = this.aidePin.view();
      return send(res, 200, st);
    }
    // RL-48 REQ-PIN-9: move or release the aide pin.
    if (req.method === "POST" && (path === "/local/aide/move" || path === "/local/aide/release")) {
      const pin = this.aidePin;
      if (!pin) throw new HttpError(404, "this daemon has no aide");
      const body = await readJson(req);
      if (body !== undefined && body !== null && (typeof body !== "object" || Array.isArray(body) || Object.keys(body).length > 0)) throw new HttpError(400, "expected {}", "pin-args");
      if (path === "/local/aide/move") return send(res, 200, await pin.move());
      const live = sup.liveForRelease();
      if (live !== undefined) throw new HttpError(409, live, "aide-live");
      return send(res, 200, await pin.release());
    }
    if (req.method === "POST" && path === "/local/aide/ask") return send(res, 202, await sup.ask(await readJson(req)));
    if (req.method === "GET" && path === "/local/aide/turns") return send(res, 200, sup.turns(q));
    if (req.method === "GET" && path.startsWith("/local/aide/turns/")) return send(res, 200, sup.turn(path.slice("/local/aide/turns/".length)));
    if (req.method === "POST" && path === "/local/aide/start") return send(res, 200, await sup.startRoute());
    if (req.method === "POST" && path === "/local/aide/stop") return send(res, 200, await sup.stopRoute());
    if (req.method === "POST" && path === "/local/aide/restart") return send(res, 200, await sup.restartRoute());
    if (req.method === "POST" && path === "/local/aide/ticket") return send(res, 200, await aide.ticket(await readJson(req)));
    if (req.method === "GET" && path === "/local/aide/notes") return send(res, 200, aide.notesRoute());
    if (req.method === "POST" && path === "/local/aide/instruction-decide") return send(res, 200, aide.decide(await readJson(req)));
    if (req.method === "POST" && path === "/local/aide/pack-call") {
      await aide.packCall(await readJson(req));
      res.writeHead(204);
      res.end();
      return;
    }
    throw new HttpError(404, "not found");
  }

  /** RL-46 REQ-PR-5: the proposal routes. */
  private async proposalRoute(req: IncomingMessage, res: ServerResponse, path: string, q: URLSearchParams): Promise<void> {
    const p = this.proposals;
    if (!p) throw new HttpError(404, "this daemon has no aide");
    if (req.method === "GET" && path === "/local/proposals") return send(res, 200, p.list(q.get("state")));
    if (req.method === "POST" && path === "/local/proposal-decide") return send(res, 200, await p.decide(await readJson(req)));
    if (req.method === "POST" && path === "/local/proposal-hold") {
      p.hold(await readJson(req));
      res.writeHead(204);
      res.end();
      return;
    }
    throw new HttpError(404, "not found");
  }

  /**
   * RL-33: `POST /local/restart`: answer 202, then shut down and re-execute on the installed mesh
   * (`deps.restart`, given by src/up.ts). Every session holds the daemon key, so each call is logged
   * and a second one within 30 s of the last is refused; the time is kept in the store, so the limit
   * holds across the re-execution.
   */
  private restartRoute(req: IncomingMessage, res: ServerResponse): void {
    const restart = this.deps.restart;
    if (!restart) throw new HttpError(501, "this daemon cannot restart itself");
    const now = this.deps.now();
    const last = Number(this.store.getKv(RESTART_KV) ?? Number.NaN);
    const agent = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"].slice(0, 120) : "unknown";
    if (Number.isFinite(last) && now - last >= 0 && now - last < RESTART_MIN_GAP_MS) {
      this.deps.log(`restart refused: the last one was ${Math.round((now - last) / 1000)} s ago (user agent: ${agent})`);
      throw new HttpError(429, `the daemon was restarted less than ${RESTART_MIN_GAP_MS / 1000} s ago; try again shortly`);
    }
    this.store.setKv(RESTART_KV, String(now));
    this.deps.log(`restart requested (user agent: ${agent}); restarting in place as pid ${process.pid}`);
    send(res, 202, { restarting: true, pid: process.pid });
    restart();
  }

  /**
   * RL-59 WP3: once a request that may change state is answered, event clients get the change
   * (`poke`) and, for routes behind a view the stream does not carry, an invalidation.
   */
  private afterChange(res: ServerResponse, path: string): void {
    const what: Invalidation[] =
      path === "/local/accept" || path === "/local/decline" || path === "/local/next"
        ? ["offers", "attention", "goals"]
        : path.startsWith("/local/aide") || path.startsWith("/local/proposal") || isAideToolPath(path)
          ? ["aide"]
          : path === "/local/revert" || path === "/local/act"
            ? ["attention"]
            : [];
    res.once("finish", () => {
      this.events?.poke();
      if (what.length) this.events?.invalidate(what);
    });
  }

  /** RL-59 WP3: the hub's event stream said something changed: event clients re-read the hub views. */
  private hubHint(type: "hello" | "changed" | "wake"): void {
    this.events?.invalidate(hubHintInvalidations(type));
  }

  /** Local requests only, from processes that know the key; never from a browser (plan §6.1). */
  private guard(req: IncomingMessage): void {
    if (req.headers.origin !== undefined) throw new HttpError(403, "browser requests are not allowed");
    const host = req.headers.host ?? "";
    if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) throw new HttpError(403, "bad host");
    const key = req.headers[KEY_HEADER];
    const want = Buffer.from(this.config.key);
    const got = Buffer.from(typeof key === "string" ? key : "");
    if (got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, "bad key");
  }
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, "body too large");
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}

/** RL-44 REQ-AD-9: the refusal of a route that would give an aide session a text or a step. */
/** RL-59 F1 M2: `POST /local/mcp/<aide tool>` (the aide's own tools change what `GET /local/aide` shows). */
export function isAideToolPath(path: string): boolean {
  return path.startsWith("/local/mcp/") && (AIDE_TOOL_NAMES as string[]).includes(path.slice("/local/mcp/".length));
}

/**
 * RL-59 WP3, F1 M2: the views event clients re-read on a hub stream hint. `hello` (a reconnect) and
 * `changed` may hide a missed offer or debrief, so both carry `offers` too.
 */
export function hubHintInvalidations(type: "hello" | "changed" | "wake"): Invalidation[] {
  return type === "wake" ? ["offers", "attention"] : ["attention", "offers", "fleet", "pulses", "goals"];
}

function notTarget(s: Session): HttpError {
  return new HttpError(409, `${sessionName(s)} is the aide; the aide takes no step and no message`, "aide-not-target");
}

/** RL-44: the raw `aide` value of a daemon.json (undefined: no file, no key or no JSON). */
function rawAideKey(file: string): unknown {
  return rawConfigKey(file, "aide");
}

/** RL-44, RL-52: the raw value of a daemon.json key (undefined: no file, no key or no JSON). */
function rawConfigKey(file: string, key: string): unknown {
  try {
    return (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

/** RL-43: the hub link is offline, or this call could not reach the hub. */
function offlineError(e: unknown): boolean {
  return e instanceof HubRpcError && e.status === 503 && (e.details as { offline?: unknown } | undefined)?.offline === true;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}
