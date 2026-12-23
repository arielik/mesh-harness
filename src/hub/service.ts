// Hub service: the single writer (plan §8). Every mutation runs in one transaction that writes the
// state change and its event; once it commits, the bus hints SSE subscribers. Store calls are async
// (M4.6): within a transaction they are awaited in order, so events keep their order.

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { AuthError, loginIdentity, pkceChallenge, randomId, Tokens, type AuthProvider, type Identity } from "../auth/index.ts";
import {
  acceptMatches,
  cutText,
  agentFileHash,
  agentFront,
  canonicalKey,
  catalogDigest,
  repoFromRemote,
  suggest,
  endOffersLeavingReady,
  machineName,
  sessionName,
  agentContext,
  blindConflict,
  blindPartners,
  builtinProfile,
  BUILTIN_PROFILES,
  compileProfile,
  effectiveBudget,
  INPUT_KEYWORDS,
  parseProfile,
  profileSha256,
  profileSnapshot,
  parsePreset,
  presetKind,
  presetKindProblem,
  presetWarnings,
  blindSeparated,
  canApprove,
  claim,
  debriefAssignee,
  DEBRIEF_CONSUMES,
  isDebrief,
  judgeDone,
  reopenText,
  validatePolicies,
  goalFile,
  goalRollup,
  planFile,
  stepFacts,
  stepRecord,
  finish,
  isOwnerOrAdmin,
  materialize,
  needsLabel,
  release,
  settle,
  fingerprint,
  foldItems,
  isRaising,
  lineageOf,
  local,
  pageItems,
  repoName,
  runOf,
  SEVERITY_RANK,
  skipSummary,
  uniqueFps,
  whenHolds,
  closesCycle,
  findingBrief,
  findingStepId,
  findingTitle,
  lineageRepo,
  DEBRIEF_PERSON_VIAS,
  isMovedAway,
  keyPathRepo,
  targetRepo,
  refillBySeverity,
  consumedNow,
  coveredBy,
  isDeciding,
  overruleShare,
  references,
  stageCapProblem,
  reopen,
  repoMatches,
  takeOver,
  validatePlan,
  pause,
  sessionVisible,
  instantiate,
  manualSlot,
  nextSlot,
  nextSpreadSlot,
  dueSpreadSlots,
  parseCron,
  parseDurationSpec,
  periodMs,
  profileNames,
  overlapBusy,
  pulseCandidates,
  scheduleText,
  validTimeZone,
  agentStats as computeAgentStats,
  calibrationStatus,
  countedDismissals,
  CALIBRATE_PRESET,
  flagEntries,
  openCalibration,
  presetText,
  raisingAgents,
  uncalibrated,
  openSpotChecks,
  recentSamples,
  SPOT_CHECK_PRESET,
  SPOT_MAX_SAMPLES,
  SPOT_WEEK_MS,
  spotCheckGoals,
  spotU,
  spotWhy,
  uncalibratedDisagreements,
  type AgentRef,
  type Counted,
  type Entry,
  refKey,
  type Materialized,
  type Principal,
  type Role,
  stageTimes,
  fitProfile,
  timeline as changeTimeline,
  type FitRun,
  type Sighting,
  slaState,
  redactSecrets,
  ACTIVITY_TEXT_MAX,
  ACTIVITY_TOOL_MAX,
  pinChange,
  pinHolder,
} from "../core/index.ts";
import type {
  ActivityEntry,
  ActivityPush,
  RunActivityView,
  AcState,
  AgentCompare,
  ProfileFit,
  AgentStats,
  ChangeEntry,
  ChangesPage,
  HashSide,
  GoalCalibration,
  GoalSpotCheck,
  SpotAdvice,
  SpotCheckRequest,
  SpotCheckResult,
  SpotCheckSampleView,
  SpotCheckView,
  SpotDecideRequest,
  SpotSample,
  SpotVerdictsRequest,
  SpotVerdictsResult,
  DismissalRef,
  Disposition,
  ItemHistoryEntry,
  AgentCopy,
  AgentDef,
  AgentFront,
  AgentGroup,
  AgentsView,
  AgentVersion,
  CatalogDefView,
  CatalogPush,
  CatalogSourceSave,
  CatalogSourceView,
  AssignRequest,
  StepAssignRequest,
  AssignResult,
  GoalAssignResult,
  MessageResult,
  SuggestView,
  GoalWithdrawResult,
  OfferLine,
  OfferTarget,
  OfferView,
  TeamMachine,
  StepOffer,
  Attention,
  Failure,
  Round,
  Verdict,
  DoneResult,
  Goal,
  GoalDetail,
  GoalMembership,
  ListedGoal,
  StepState,
  Topic,
  TopicView,
  InboxMessage,
  FleetMachine,
  FleetView,
  AidePin,
  LiveSession,
  LiveView,
  MachineLabels,
  MachineLabelsView,
  LoginResult,
  Plan,
  PlanInput,
  ProviderInfo,
  Question,
  Session,
  Step,
  StepContext,
  StepView,
  SyncRequest,
  SyncResponse,
  TimelineEntry,
  TrailFile,
  UserView,
  ServiceScope,
  ProfileSnapshot,
  ProfileView,
  RunTelemetry,
  Health,
  FindingsRollup,
  RollupRow,
  EfficiencyWindow,
  GoalEfficiency,
  StepWindowRow,
  Stuck,
  OpenQuestions,
  TeamAttention,
  TeamAttentionItem,
  HealthTotal,
  PulseHealth,
  RunCard,
  RunCardsPage,
  RunItems,
  RunRow,
  RunsPage,
  StageCard,
  StepInput,
  StoredArtifact,
  ArtifactKind,
  ArtifactMediaType,
  Decider,
  ClosedStep,
  ConsumedItem,
  DebriefItem,
  DebriefList,
  DebriefSource,
  DebriefSummary,
  DebriefTopItem,
  DebriefView,
  DecidedView,
  DisposeRequest,
  DisposeResult,
  DispositionRow,
  DispositionVia,
  Note,
  RevertRequest,
  RevertResult,
  OverruleRequest,
  OverruleResult,
  StageDecisions,
  StageDecideRequest,
  StageDecideResult,
  StageDecisionView,
  DeciderRequest,
  DeciderSuspension,
  DeciderList,
  Fold,
  ItemRow,
  ItemState,
  ItemView,
  RecordDisposition,
  OverruleRef,
  StepPolicy,
  ReviewDecisionsRequest,
  ReviewDecisionsResult,
  PlanStep,
  ReviewEvidence,
  ReviewResult,
  SinkRequest,
  SinkResult,
  RetargetRequest,
  RetargetResult,
  ResolveItemRequest,
  ResolveItemResult,
  ReopenItemRequest,
  ReopenItemResult,
  ReviewUpload,
  StoredRecord,
  Severity,
  StoredReview,
  StoredReviewItem,
  FireResult,
  FleetPause,
  FleetPauseRequest,
  FleetResumeRequest,
  FleetState,
  GoalFromPreset,
  GoalState,
  Pulse,
  PresetCheck,
  PresetCheckResult,
  PulseCreate,
  PulseFire,
  PulseDetail,
  PulseSlot,
  PulseUpdate,
  PulseView,
  PulseWhen,
  PulseWhenInput,
  SlotReason,
} from "../protocol/index.ts";
import { PulseSlot as PulseSlotSchema, StateTimeReport, SLA_DECIDER, StepState as StepStateSchema, type Carry } from "../protocol/index.ts";
import { AGENT_NAME_RE, ALL_TOPIC, TargetRepo, CATALOG_REPO_MAX, HEADLESS_DEFAULTS, parseRosterKey, ROSTER_KEY_RULE, MAX_LABELS, TopicName, goalHasTopics, normalizeTopics, parseLabels } from "../protocol/index.ts";
import { FIGURE_EVENTS, goalCard, rollup, stepWindow, turnsSinceCommit } from "../core/efficiency.ts";
import { AlertWebhook, type AlertItem, type AlertWebhookResult } from "../protocol/index.ts";
import { attentionAct, attentionKey, attentionSubject, gateRejectCommand, SNOOZE_MAX_MS, type AttentionSnoozeRequest, type AttentionSnoozeResult, type AttentionUnsnoozeRequest } from "../protocol/index.ts";
import { HubStore, type AlertEpisodeRow, type EventRow, type FleetPauseRow, type HubSession, type MachineRow, type MachineUsageLimit, type NewEvent, type StoredProfile, type UserRow } from "../store/index.ts";
import { LocalHintBus, type HintBus } from "./bus.ts";
import type { HubConfig } from "./config.ts";

/** RL-11: the sort key of a `GET /v1/runs` row and its opaque cursor. Newest first; ties by goal, step, round. */
interface RunKey {
  at: number;
  goal: string;
  step: string;
  round: number;
}
const textCmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const runCursor = {
  cmp: (a: RunKey, b: RunKey): number => b.at - a.at || textCmp(a.goal, b.goal) || textCmp(a.step, b.step) || a.round - b.round,
  encode: (k: RunKey): string => Buffer.from(JSON.stringify([k.at, k.goal, k.step, k.round]), "utf8").toString("base64url"),
  decode(s: string): RunKey | undefined {
    try {
      const v: unknown = JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
      if (!Array.isArray(v) || v.length !== 4) return undefined;
      const [at, goal, step, round] = v as unknown[];
      if (typeof at !== "number" || !Number.isFinite(at) || typeof goal !== "string" || typeof step !== "string" || typeof round !== "number" || !Number.isInteger(round)) return undefined;
      return { at, goal, step, round };
    } catch {
      return undefined;
    }
  },
};

/** RL-17: the position of a change entry (`firstSeen` descending, then kind, key, hash). */
interface ChangeKey {
  at: number;
  kind: string;
  key: string;
  hash: string;
}
const changeCursor = {
  encode: (k: ChangeKey): string => Buffer.from(JSON.stringify([k.at, k.kind, k.key, k.hash]), "utf8").toString("base64url"),
  decode(s: string): ChangeKey | undefined {
    try {
      const v: unknown = JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
      if (!Array.isArray(v) || v.length !== 4) return undefined;
      const [at, kind, key, hash] = v as unknown[];
      if (typeof at !== "number" || !Number.isFinite(at) || typeof kind !== "string" || typeof key !== "string" || typeof hash !== "string") return undefined;
      return { at, kind, key, hash };
    } catch {
      return undefined;
    }
  },
};

/** RL-11/RL-17: a `since`/`until` query value: milliseconds or an ISO time (400 otherwise). */
function queryTime(name: string, v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const bad = () => new HubError(400, `${name} must be milliseconds since the epoch or an ISO time`);
  if (/^\d{1,15}$/.test(v)) return Number(v);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(v)) throw bad();
  const t = Date.parse(v);
  if (Number.isNaN(t)) throw bad();
  return t;
}

export class HubError extends Error {
  status: number;
  details?: unknown;
  /** RL-21: a stable refusal code beside the message (`code` in the error body), where one is defined. */
  code?: string | undefined;
  /** RL-29: one entry per failing decision (`problems` in the error body). */
  problems?: string[] | undefined;
  constructor(status: number, message: string, details?: unknown, code?: string) {
    super(message);
    this.status = status;
    this.details = details;
    this.code = code;
  }
}

/** RL-21: a refusal with a stable code and no details. */
const refuse = (status: number, code: string, message: string) => new HubError(status, message, undefined, code);

/** RL-14 thresholds of the stuck signal; RL-22 (`coded`): the team attention read answers `bad-query`. */
function stuckQuery(q: { needsYouMs?: string | undefined; turns?: string | undefined; trial?: string | undefined }, coded = false): { needsYouMs: number; turns: number; trial: "exclude" | "include" } {
  const bad = (message: string) => (coded ? refuse(400, "bad-query", message) : new HubError(400, message));
  let needsYouMs = 1_800_000;
  if (q.needsYouMs !== undefined) {
    needsYouMs = /^\d{1,9}$/.test(q.needsYouMs) ? Number(q.needsYouMs) : NaN;
    if (!Number.isInteger(needsYouMs) || needsYouMs < 60_000 || needsYouMs > 604_800_000) throw bad("needsYouMs must be a whole number from 60000 to 604800000");
  }
  let turns = 40;
  if (q.turns !== undefined) {
    turns = /^\d{1,5}$/.test(q.turns) ? Number(q.turns) : NaN;
    if (!Number.isInteger(turns) || turns < 1 || turns > 10_000) throw bad("turns must be a whole number from 1 to 10000");
  }
  const trial = q.trial ?? "exclude";
  if (trial !== "exclude" && trial !== "include") throw bad("trial must be exclude or include");
  return { needsYouMs, turns, trial };
}

/** RL-22: `limit` of the team attention and open-question reads: 1-5000, default 2000. */
/** RL-64: the `snoozed` query of the Needs-you reads. */
function snoozedQuery(raw: string | undefined): "exclude" | "include" {
  if (raw === undefined || raw === "exclude") return "exclude";
  if (raw === "include") return "include";
  throw refuse(400, "bad-query", "snoozed must be exclude or include");
}

function limitQuery(raw: string | undefined): number {
  if (raw === undefined) return 2000;
  const n = /^\d{1,4}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 5000) throw refuse(400, "bad-query", "limit must be a whole number from 1 to 5000");
  return n;
}

export interface Actor extends Principal {
  machineId?: string | undefined;
  tokenHash: string;
  tokenKind: string;
  /** mesh-ai B-178: the service account acting for this person (`userId`), when one is. */
  via?: string | undefined;
  /** RL-46 REQ-PR-12: `aide/<sid>` when the person confirmed an operation that their aide proposed (a label, not proof). */
  proposedBy?: string | undefined;
}

/** The event payload field naming the service that acted for the person (mesh-ai B-178). */
const viaOf = (actor: { via?: string | undefined }): { via?: string } => (actor.via ? { via: actor.via } : {});
/** RL-46 REQ-PR-12: the event payload field of the aide's mark. */
const markOf = (actor: { proposedBy?: string | undefined }): { proposedBy?: string } => (actor.proposedBy ? { proposedBy: actor.proposedBy } : {});
/** RL-46 REQ-PR-12: the end of the `offer` and `run_stop` machine messages of a marked operation. */
const markText = (actor: { proposedBy?: string | undefined }): string => (actor.proposedBy ? " (proposed by your aide)" : "");

/** RL-28 REQ-REOPEN-7: the `state` values of `GET /v1/goals`. */
const GOAL_LIST_STATES: readonly string[] = ["open", "done", "dropped", "all"];
/** RL-68: an agent key without its source host, as the daemon writes it: the repo name in lower case and the agent name. */
const shortAgentKey = (key: string): string => {
  const [agent, repo] = key.split("/").reverse();
  return repo === undefined ? key : `${repo.toLowerCase()}/${agent}`;
};
/** RL-28 REQ-REOPEN-8: a done goal a person may reopen (not clean-audit, pulse, calibration or spot-check). */
const reopenable = (g: Goal): boolean => !g.sink && g.refs?.pulse === undefined && !g.calibration && !g.spotCheck;
/** The list state of a goal: a done goal waiting for an amendment's decision is open. */
const listState = (g: { state: string; planPending: boolean }): string => (g.state === "dropped" ? "dropped" : g.state === "done" && !g.planPending ? "done" : "open");
/** RL-22: the end of a session message relayed by a service for a person. */
const viaText = (actor: { via?: string | undefined }): string => (actor.via ? ` (via ${actor.via})` : "");

/** RL-17: a pulse's roster pins as event payload (`agents`: `{key, hash}` sorted and distinct), or nothing. */
const pinsOf = (p: Pulse): { agents?: { key: string; hash: string }[] } => {
  const seen = new Map<string, { key: string; hash: string }>();
  for (const d of Object.values(p.agents ?? {})) seen.set(`${d.key}\n${d.hash}`, { key: d.key, hash: d.hash });
  const agents = [...seen.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0));
  return agents.length ? { agents } : {};
};

interface LoginAttempt {
  provider: string;
  client: "cli" | "web";
  nonce: string;
  verifier: string;
  redirectUri: string;
  cliPort?: number | undefined;
  cliChallenge?: string | undefined;
  /** The CLI cannot receive a localhost redirect (a remote shell): show the code to paste instead. */
  cliPaste?: boolean | undefined;
  hostname?: string | undefined;
}

interface DeviceAttempt {
  provider: string;
  hostname?: string | undefined;
  client: "cli" | "web";
  /** The provider's own state for `complete` (see `StartResult`). */
  state: Record<string, unknown>;
}

interface CliCode {
  userId: string;
  roles: Role[];
  cliChallenge: string;
}

const LOGIN_TTL = 10 * 60_000;
/** How long a CLI's one-time login code lives: long enough to copy it from a browser into a terminal. */
const CLI_CODE_TTL = 5 * 60_000;
const ONLINE_MS = 2 * 60_000;
const DAY_MS = 86_400_000;
/** RL-51 REQ-SPL-4: the most items a split leaves to the residual debrief (as a record's 500 items). */
const SPLIT_MAX_LEFT = 500;
/** RL-25: a firing alert's episode is notified again (a reminder) at most this often. */
export const ALERT_REMIND_MS = 4 * 3_600_000;
/** RL-25: a person's machines seen within this long receive alert notices. */
const ALERT_RECIPIENT_MS = 14 * DAY_MS;
/** RL-25: resolved alert episodes are kept this long after their last change. */
const ALERT_KEEP_MS = 7 * DAY_MS;
/** RL-54: a run's machine may push activity this long after its `finished` report. */
export const ACTIVITY_GRACE_MS = 60_000;
/** RL-54: the newest entries kept per run. */
export const MAX_RUN_ACTIVITY = 500;

/** RL-25: what an alert's notices and event say about it. */
interface AlertInfo {
  alertname?: string | undefined;
  severity?: string | undefined;
  summary: string;
  runbook?: string | undefined;
  dashboard?: string | undefined;
  url?: string | undefined;
}

function alertInfo(a: AlertItem): AlertInfo {
  const present = (v: string | undefined) => (v !== undefined && v.trim() !== "" ? v : undefined);
  const link = (v: string | undefined) => (v !== undefined && v.length <= 2000 ? present(v) : undefined);
  // eslint-disable-next-line no-control-regex -- control characters are what is replaced
  const summary = (present(a.annotations.summary) ?? present(a.annotations.description) ?? present(a.labels.alertname) ?? a.fingerprint).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").slice(0, 200);
  return {
    alertname: present(a.labels.alertname),
    severity: present(a.labels.severity),
    summary,
    runbook: link(a.annotations.runbook_url),
    dashboard: link(a.annotations.dashboard),
    url: link(a.generatorURL),
  };
}

/** RL-25: the fields of `o` that are set. */
const defined = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** RL-2: the order of a lineage's items on every backend: most severe first, then first seen, then fp. */
/** RL-15: the vias of a debrief's own decisions (a person's in the session, or the hub's after the SLA). RL-29: or a client's. */
const DEBRIEF_VIAS: ReadonlySet<string> = new Set(["debrief-session", "auto-accept", "review-submit"]);

function byItemOrder(a: ItemRow, b: ItemRow): number {
  return SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.first.at - b.first.at || (a.fp < b.fp ? -1 : a.fp > b.fp ? 1 : 0);
}

/**
 * RL-62: the agent of a debrief's run (the raising stage): the record's deciding agent, else the
 * newest run's agent key, else the stage's agent.
 */
function debriefAgent(run: Step | undefined, record: StoredReview | undefined): string | undefined {
  if (record?.decider.kind === "agent") return record.decider.key;
  if (!run) return undefined;
  const runs = (run.rounds ?? []).filter((r) => r.telemetry?.agentKey !== undefined);
  return runs.at(-1)?.telemetry?.agentKey ?? run.policy?.agent;
}

/** RL-15/RL-29: the fps of a carry entry: at most 1000, the most severe kept (item order), stored sorted. */
export function carryFps(rows: readonly ItemRow[]): string[] {
  return [...rows].sort(byItemOrder).slice(0, 1000).map((r) => r.fp).sort();
}

/** RL-9: the goal id in the step ids of a sink dry run that would open its clean-audit goal. */
const NEW_GOAL = "<new>";
/** RL-9: the states a sync or a refile leaves alone apart from a note. */
const HELD_OR_FAILED: ReadonlySet<string> = new Set(["claimed", "paused", "parked", "failed"]);
/** RL-10: open finding steps (a move takes them). */
const OPEN_STATES: ReadonlySet<string> = new Set(["ready", "blocked"]);
/** RL-10: closed finding steps. */
const CLOSED_STATES: ReadonlySet<string> = new Set(["done", "skipped", "dropped"]);
/** RL-58: the states a person may close a step from. */
const CLOSABLE_STATES: ReadonlySet<string> = new Set(["ready", "blocked", "failed", "parked", "paused"]);
/** RL-10: a placeholder goal id of a work (a clean-audit goal still to be opened; private-use characters, no `.`); never stored. */
const PLACEHOLDER = /\uE000\d+\uE000/g;

/** RL-31: a stage: a consuming step that is not a debrief. */
function isStage(p: StepPolicy | undefined): boolean {
  return p?.consumes !== undefined && p.mode !== "debrief";
}

/** RL-34: a step that decides items of another goal's debrief (`decides_for`); its decisions are stage decisions. */
function decidesRemote(p: StepPolicy | undefined): boolean {
  return p?.decides_for !== undefined;
}

/** RL-31: a stage decision: a `stage` disposition by an agent decider. */
function isStageDecision(d: DispositionRow): d is DispositionRow & { decider: { kind: "agent"; key: string; hash?: string | undefined } } {
  return d.via === "stage" && d.decider.kind === "agent";
}

/** RL-9: who decided, as notes and summaries name them: the person's user, or the agent key. */
function deciderText(d: Decider): string {
  return d.kind === "person" ? d.user : d.key;
}

/**
 * RL-42: the kind of write that left a debrief with nothing to decide (`backfill`: the check at a hub
 * start). RL-51: `ready` (the transaction made the debrief ready) and `release` (a person released it).
 */
type AutoCloseCause = "fold" | "disposition" | "revert" | "resolve" | "reopen" | "backfill" | "ready" | "release";

/** RL-51 REQ-SPL-7: what checked a debrief for a split. */
type SplitCause = "ready" | "release" | "backfill";

/** RL-42 and RL-51: what a `goalTx` checks at its end: the lineages whose item states it wrote, and the debriefs it made ready or released. */
interface TxChecks {
  written: Map<string, AutoCloseCause>;
  debriefs: Map<string, SplitCause>;
}

/** RL-51: whether `step` depends on the step `id`, directly or through other steps. */
function dependsOn(step: Step, id: string, byId: ReadonlyMap<string, Step>): boolean {
  const seen = new Set<string>();
  const todo = [...step.deps];
  while (todo.length) {
    const x = todo.pop() as string;
    if (x === id) return true;
    if (seen.has(x)) continue;
    seen.add(x);
    todo.push(...(byId.get(x)?.deps ?? []));
  }
  return false;
}

/**
 * RL-51: the decider stages of debrief step `d`: done stages (not a debrief, not a raising step)
 * whose `may_set` has `accepted` or `deferred`, whose `consumes` meets `d`'s, and that `d` depends on.
 */
function deciderStages(d: Step, steps: readonly Step[]): Map<string, Step> {
  const byId = new Map(steps.map((s) => [s.id, s] as const));
  const consumes: readonly string[] = d.policy?.consumes ?? DEBRIEF_CONSUMES;
  const out = new Map<string, Step>();
  for (const s of steps) {
    const p = s.policy;
    if (s.state !== "done" || !isStage(p) || isRaising(p) || !p?.consumes) continue;
    if (!p.may_set?.some((x) => x === "accepted" || x === "deferred")) continue;
    if (!p.consumes.some((x) => consumes.includes(x))) continue;
    if (dependsOn(d, s.id, byId)) out.set(s.id, s);
  }
  return out;
}

/** RL-51 REQ-SPL-9a: the items left at a split of every split debrief that `step` depends on. */
function splitFpsOf(step: Step, steps: readonly Step[]): Set<string> {
  const byId = new Map(steps.map((s) => [s.id, s] as const));
  const out = new Set<string>();
  const seen = new Set<string>();
  const todo = [...step.deps];
  while (todo.length) {
    const id = todo.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    const s = byId.get(id);
    if (!s) continue;
    for (const fp of s.split?.fps ?? []) out.add(fp);
    todo.push(...s.deps);
  }
  return out;
}

const HOLDER_FIELDS = ["outcome", "summary", "holderUser", "holderSid", "holderMachine", "claimedAt", "pausedAt", "roundStartedAt", "parkedReason", "parkedAt"] as const;

/** RL-9: a done or dropped finding step reopened (rule 3): blocked until settled, a new fix cycle, rounds kept. */
function reopenedFinding(cur: Step, now: number): Step {
  const next: Step = { ...cur, state: "blocked", fixCycles: cur.fixCycles + 1, updatedAt: now };
  for (const k of HOLDER_FIELDS) delete next[k];
  // MM-3: a later holder's work is not reported to the offerer of an accepted offer.
  if (next.offer?.state === "accepted") delete next.offer;
  return next;
}

/** RL-10: a moved-away finding step revived: `movedTo` and holder fields cleared, no deps, same fix cycle, notes and rounds kept. */
function revivedFinding(cur: Step, repo: string, now: number): Step {
  const next: Step = { ...cur, state: "blocked", repo, deps: [], updatedAt: now };
  for (const k of HOLDER_FIELDS) delete next[k];
  delete next.movedTo;
  if (next.offer?.state === "accepted") delete next.offer;
  return next;
}

/** RL-9: an item a sink considers, with the fingerprints its fix cannot land before. */
interface SinkItem {
  row: ItemRow;
  requires: readonly string[];
  /** The item's latest `accepted` disposition (rule 3 reopens a closed step only after a newer one). */
  accepted?: { at: number; step: string } | undefined;
}

/** RL-10: one clean-audit goal of a work (read once per call), or one still to be opened. */
interface WorkGoal {
  repo: string;
  topic: string;
  /** The goal, when it exists (set by `writeWork` when it opens one). */
  goal: Goal | undefined;
  /** The goal id in the step ids: the goal's, or a placeholder (`PLACEHOLDER`). */
  gid: string;
  /** The goal's owner, or the owner a new goal gets. */
  owner: string;
  existing: Step[];
  all: Map<string, Step>;
  changed: Set<string>;
  /** Steps created or moved here (`goal.sunk` and `SinkResult`). */
  added: string[];
  /** Steps reopened or revived by a sink. */
  reopened: string[];
  /** Its place in `Work.goals` (insertion order). */
  ord: number;
}

/** RL-10: the live finding steps of one lineage by fingerprint, over the clean-audit goals that are not dropped (built once per call). */
type FindingIndex = Map<string, { goal: Goal; step: Step }[]>;

/**
 * RL-10: the placing work of one call (sink, backfill, fold move, retarget, revert): decided in
 * memory over several clean-audit goals, then written once by `writeWork`. Every text naming a step
 * id may hold a placeholder, rendered at write time.
 */
interface Work {
  now: number;
  from: string;
  fromStep?: string | undefined;
  /** Who ends offers (the caller), else each goal's owner. */
  user?: string | undefined;
  goals: Map<string, WorkGoal>;
  byKey: Map<string, string>;
  /** The work's goals that hold a finding step of `(lineage, fp)` at its home id (moved-away ones included), by `lineage\u0000fp`. */
  byFinding: Map<string, Set<WorkGoal>>;
  loaded: Set<string>;
  allGoals?: Goal[] | undefined;
  seq: number;
  notes: { gid: string; step: string; user: string; text: string }[];
  dropped: { gid: string; step: string; user: string; to: string }[];
  reopens: { gid: string; step: string; user: string; reason: "refiled" | "moved" | "reverted" }[];
  touched: { gid: string; id: string; lineage: string; requires: readonly string[]; deps: "replace" | "add"; user: string }[];
  noted: Set<string>;
  skipped: number;
  /** Item notes and skipped moves (`RetargetResult.notes`). */
  resultNotes: string[];
  cache: Map<string, StoredReview[]>;
}

export class HubService {
  readonly store: HubStore;
  readonly config: HubConfig;
  readonly tokens: Tokens;
  /** SSE hints; across replicas when the hub runs on Postgres (see bus.ts). */
  readonly bus: HintBus;
  now: () => number;

  constructor(store: HubStore, config: HubConfig, now: () => number = () => Date.now(), opts: { bus?: HintBus } = {}) {
    this.store = store;
    this.config = config;
    this.tokens = new Tokens(store, config.policies);
    this.now = now;
    this.bus = opts.bus ?? new LocalHintBus();
  }

  // ---------- helpers ----------
  // Views that read several rows run in a transaction too, so a concurrent write never tears them.

  private async emit(e: Omit<NewEvent, "at"> & { at?: number }): Promise<void> {
    // RL-30 REQ-STRIAL-1: step and run events of a trial goal carry `trial: true`.
    if (/^(step|run)\./.test(e.type) && (await this.trialGoal(e.goal, e.step))) e = { ...e, payload: { ...e.payload, trial: true } };
    const seq = await this.store.appendEvent({ ...e, at: e.at ?? this.now() });
    if (seq !== undefined) this.store.afterCommit(() => this.bus.publish({ type: "changed", seq }));
  }

  /**
   * RL-30: whether the goal (`goal`, else the goal of `step`) is a trial goal (REQ-STRIAL-1, -2). A
   * goal's `trial` never changes, so a transaction reads each goal once.
   */
  private async trialGoal(goal: string | undefined, step: string | undefined): Promise<boolean> {
    let id = goal;
    if (id === undefined && step !== undefined) id = (await this.store.getStep(step))?.goal;
    if (id === undefined) return false;
    const memo = this.store.txMemo();
    const key = `trial:${id}`;
    const known = memo?.get(key);
    if (known !== undefined) return known as boolean;
    const g = await this.store.getGoal(id);
    if (g && memo) memo.set(key, g.trial === true);
    return g?.trial === true;
  }

  private provider(id: string): AuthProvider {
    const p = this.config.providers.find((x) => x.id === id);
    if (!p) throw new HubError(404, `unknown auth provider "${id}"`);
    return p;
  }

  userView(u: UserRow): UserView {
    return { id: u.id, name: u.name, roles: u.roles };
  }

  /** RL-22: `coded` adds the `goal-unknown` code (the routes of RL-22 §Codes only). */
  private async goalOr404(id: string, coded = false): Promise<Goal> {
    const g = await this.store.getGoal(id);
    if (!g) throw new HubError(404, `no goal ${id}`, undefined, coded ? "goal-unknown" : undefined);
    return g;
  }

  /**
   * A transaction that reads a goal's plans or steps and then writes from what it read. It is
   * serialised against every other such transaction before its first read (`HubStore.serialize`),
   * so with several replicas on Postgres it decides from current state, as on SQLite.
   */
  private goalTx<T>(fn: () => Promise<T>): Promise<T> {
    return this.store.tx(async () => {
      await this.store.serialize();
      if (this.itemWrites.getStore()) return await fn();
      // RL-42: the lineages whose item states this transaction wrote, checked for empty debriefs at its end.
      // RL-51: the debriefs it made ready or released, checked for a close or a split at its end.
      const checks: TxChecks = { written: new Map(), debriefs: new Map() };
      return await this.itemWrites.run(checks, async () => {
        const out = await fn();
        if (checks.written.size) await this.autoCloseDebriefs(checks.written, this.now());
        await this.debriefChecks(checks, this.now());
        return out;
      });
    });
  }

  /** RL-42: note that this transaction wrote the state of an item of `lineage`. */
  private itemStateWritten(lineage: string, cause: AutoCloseCause): void {
    this.itemWrites.getStore()?.written.set(lineage, cause);
  }

  /** RL-22: `coded` adds the `step-unknown` code (the routes of RL-22 §Codes only). */
  private async stepOr404(id: string, coded = false): Promise<Step> {
    const s = await this.store.getStep(id);
    if (!s) throw new HubError(404, `no step ${id}`, undefined, coded ? "step-unknown" : undefined);
    return s;
  }

  /**
   * Save a step's transition from the state it was read in (`prev`). Claims run in `goalTx` like the
   * other step transitions, so this is a guard: should a write outside that lock have changed the
   * step since the read, it answers 409 instead of overwriting it.
   */
  private async saveStepFrom(next: Step, prev: Step): Promise<void> {
    if (!(await this.store.saveStepIf(next, prev))) throw new HubError(409, `${prev.id} changed just now; try again`);
  }

  private async sessionOf(sid: string | undefined): Promise<Session | undefined> {
    return sid ? (await this.store.getSession(sid))?.session : undefined;
  }

  /** Queue a message for a session's machine and wake that daemon. */
  private async message(toSid: string | undefined, fromUser: string, kind: string, text: string, data?: Record<string, unknown>): Promise<number | undefined> {
    if (!toSid) return undefined;
    const hs = await this.store.getSession(toSid);
    if (!hs || hs.session.state === "ended") return undefined;
    const m = await this.store.addMessage({ toMachine: hs.machineId, toSid, fromUser, kind, text, ...(data ? { data } : {}) }, this.now());
    this.store.afterCommit(() => this.bus.publish({ type: "wake", machine: hs.machineId }));
    return m.id;
  }

  // ---------- offers (MM-3) ----------

  /**
   * The caller machine of an offer decision: the token's machine; without one, the machine of the
   * caller's own known session `sid`. `foreign`: `sid` is a session the hub has that belongs to
   * another user, or (with a machine token) to another machine. A `sid` the hub has no record of
   * is never foreign and never gives a machine.
   */
  private async callerMachine(actor: Actor, sid: string | undefined): Promise<{ machine?: MachineRow | undefined; foreign: boolean }> {
    const hs = sid ? await this.store.getSession(sid) : undefined;
    if (actor.machineId) {
      const foreign = hs !== undefined && (hs.userId !== actor.userId || hs.machineId !== actor.machineId);
      return { machine: await this.store.getMachine(actor.machineId), foreign };
    }
    const foreign = hs !== undefined && hs.userId !== actor.userId;
    return { machine: hs && !foreign ? await this.store.getMachine(hs.machineId) : undefined, foreign };
  }

  private refuseForeign(r: { foreign: boolean }, sid: string | undefined): void {
    if (r.foreign) throw new HubError(403, `session ${sid ?? ""} is not yours on this machine`);
  }

  /** A machine reference: an id, else the caller's nickname, else `<user>/<nickname>`. */
  private async findMachine(actor: Actor, ref: string): Promise<MachineRow | undefined> {
    const byId = await this.store.getMachine(ref);
    if (byId) return byId;
    const mine = await this.store.machineByNickname(actor.userId, ref);
    if (mine) return mine;
    const parts = ref.split("/");
    if (parts.length === 2 && parts[0] && parts[1]) return await this.store.machineByNickname(parts[0], parts[1]);
    return undefined;
  }

  private async machineOr404(actor: Actor, ref: string, coded = false): Promise<MachineRow> {
    const m = await this.findMachine(actor, ref);
    if (!m) throw new HubError(404, `no machine ${ref}`, undefined, coded ? "machine-unknown" : undefined);
    return m;
  }

  /** A session reference on a machine, among the non-ended sessions the caller may see. */
  private async findSessionOn(actor: Actor, m: MachineRow, ref: string, coded = false): Promise<HubSession> {
    const all = (await this.store.listSessions({ live: true })).filter(
      (hs) => hs.machineId === m.id && hs.session.state !== "ended" && sessionVisible(actor.userId, { userId: hs.userId, step: hs.session.step }, m.share),
    );
    const bySid = all.find((hs) => hs.session.sid === ref);
    if (bySid) return bySid;
    // A session's own name first, then the name it is shown under (`sessionName`: an unnamed session
    // shows as its repo, as in "accepted by m2/demo"), then a sid prefix of at least 4.
    const byName = all.filter((hs) => hs.session.name === ref);
    const byShown = byName.length ? byName : all.filter((hs) => sessionName(hs.session) === ref);
    const hits = byShown.length ? byShown : ref.length >= 4 ? all.filter((hs) => hs.session.sid.startsWith(ref)) : [];
    if (hits.length === 0) throw new HubError(404, `no session ${ref} on ${machineName(m)}`, undefined, coded ? "session-unknown" : undefined);
    if (hits.length > 1) throw new HubError(409, `"${ref}" matches several sessions on ${machineName(m)}`, undefined, coded ? "session-ambiguous" : undefined);
    return hits[0] as HubSession;
  }

  /**
   * `to` of an assign: `<machine>`, `<machine>/<session>`, `<user>/<nickname>` or `<user>/<nickname>/<session>`.
   * RL-21: with `owner` (a service acting for that person), the resolved machine must be the owner's,
   * checked before any session lookup, and the resolved session too; `coded` adds the refusal codes.
   */
  private async resolveTarget(
    actor: Actor,
    to: string,
    o: { owner?: string | undefined; coded?: boolean; team?: boolean } = {},
  ): Promise<{ machine: MachineRow; session?: HubSession | undefined; team?: true }> {
    let team = false;
    const r = await this.resolveTargetIn(actor, to, o, () => (team = true));
    return team ? { ...r, team: true } : r;
  }

  /** RL-26: another non-service user of this hub. */
  private async isTeammate(userId: string, of: string): Promise<boolean> {
    if (userId === of) return false;
    const u = await this.store.getUser(userId);
    return u !== undefined && !u.roles.includes("service");
  }

  private async resolveTargetIn(
    actor: Actor,
    to: string,
    o: { owner?: string | undefined; coded?: boolean; team?: boolean },
    markTeam: () => void,
  ): Promise<{ machine: MachineRow; session?: HubSession | undefined }> {
    const coded = o.coded === true;
    let team = false;
    const own = async (m: MachineRow): Promise<MachineRow> => {
      if (o.owner !== undefined && m.userId !== o.owner) {
        // RL-26: an act-for assign may name a teammate's machine whose owner opted in to team offers.
        if (!o.team || m.teamOffers !== true || !(await this.isTeammate(m.userId, o.owner))) throw refuse(403, "machine-not-yours", `machine not yours: ${to}`);
        team = true;
        markTeam();
      }
      return m;
    };
    const session = async (m: MachineRow, ref: string): Promise<HubSession> => {
      if (team) throw refuse(403, "team-offer-session", `a teammate's machine takes the offer, never one of their sessions: name ${machineName(m)} only`);
      const hs = await this.findSessionOn(actor, m, ref, coded);
      if (o.owner !== undefined && hs.userId !== o.owner) throw refuse(403, "session-not-yours", `session not yours: ${to}`);
      return hs;
    };
    const parts = to.split("/");
    if (parts.length === 1) return { machine: await own(await this.machineOr404(actor, to, coded)) };
    if (parts.length === 2) {
      const [a, b] = parts as [string, string];
      const m = a ? await this.findMachine(actor, a) : undefined;
      if (m) {
        const mm = await own(m);
        return { machine: mm, session: await session(mm, b) };
      }
      return { machine: await own(await this.machineOr404(actor, to, coded)) };
    }
    if (parts.length === 3) {
      const [a, b, c] = parts as [string, string, string];
      const m = await own(await this.machineOr404(actor, `${a}/${b}`, coded));
      return { machine: m, session: await session(m, c) };
    }
    throw new HubError(404, `no machine ${to}`, undefined, coded ? "machine-unknown" : undefined);
  }

  private async machineNameOf(id: string): Promise<string> {
    const m = await this.store.getMachine(id);
    return m ? machineName(m) : id;
  }

  /** Target text: `<machine name>` or `<machine name>/<session name>`. */
  private async targetText(to: OfferTarget): Promise<string> {
    const name = await this.machineNameOf(to.machine);
    if (!to.sid) return name;
    const hs = await this.store.getSession(to.sid);
    return `${name}/${hs ? sessionName(hs.session) : to.sid.slice(0, 8)}`;
  }

  /** The policy verdict for an offer: the named session's override, else the machine's policy. */
  private autoFor(target: { machine: MachineRow; session?: HubSession | undefined }, by: { userId: string; machine?: MachineRow | undefined }): boolean {
    const policy = target.session?.session.accept ?? target.machine.accept;
    const bm = by.machine;
    return acceptMatches(policy, { byUser: by.userId, byMachine: bm ? { id: bm.id, userId: bm.userId, ...(bm.nickname ? { nickname: bm.nickname } : {}) } : undefined }, { userId: target.machine.userId });
  }

  /** Queue a machine-wide message (`toSid: ""`) and wake that machine's daemon. */
  private async machineMessage(machine: string, fromUser: string, kind: string, text: string, data: Record<string, unknown>): Promise<number> {
    const m = await this.store.addMessage({ toMachine: machine, toSid: "", fromUser, kind, text, data }, this.now());
    this.store.afterCommit(() => this.bus.publish({ type: "wake", machine }));
    return m.id;
  }

  /** Offer a ready step (inside `goalTx`): set the offer, message the target machine, emit `step.offered`. */
  /** RL-5: offer data of a roster-key step: the goal's pin, or why there is none (never resolves). */
  private static rosterOffer(step: Step, goal: Goal): Record<string, unknown> {
    const agent = step.policy?.agent;
    if (agent === undefined || !agent.includes("/")) return {};
    const def = goal.agents?.[agent];
    return def ? { agentDef: def } : { agentError: `${agent} is not pinned in ${goal.id}` };
  }

  private async offerStep(
    step: Step,
    target: { machine: MachineRow; session?: HubSession | undefined },
    by: { userId: string; sid?: string | undefined; machine?: MachineRow | undefined; proposedBy?: string | undefined },
    opts: { note?: string | undefined; stick: boolean; goal: Goal; snapshot?: ProfileSnapshot | undefined; deadline?: number | undefined },
  ): Promise<Step> {
    return (await this.offerStepMessage(step, target, by, opts)).step;
  }

  /** `offerStep`, also giving the id of the offer message (RL-21). */
  private async offerStepMessage(
    step: Step,
    target: { machine: MachineRow; session?: HubSession | undefined },
    by: { userId: string; sid?: string | undefined; machine?: MachineRow | undefined; via?: string | undefined; proposedBy?: string | undefined },
    opts: { note?: string | undefined; stick: boolean; goal: Goal; snapshot?: ProfileSnapshot | undefined; deadline?: number | undefined; headless?: boolean | undefined; team?: boolean | undefined },
  ): Promise<{ step: Step; message: number }> {
    const now = this.now();
    // RL-26: a team offer waits for the machine owner's accept, whatever the accept policy says.
    const team = opts.team === true;
    const auto = team ? false : this.autoFor(target, by);
    const sid = target.session?.session.sid;
    // RL-1: a headless offer carries the profile snapshot, budget, deadline and agent. RL-21: also
    // a step run headless by the assign (`headless`).
    const snap = step.policy?.mode === "headless" || opts.headless === true ? opts.snapshot : undefined;
    const via = by.via;
    const headless: Record<string, unknown> = snap
      ? {
          mode: "headless",
          profile: snap,
          budget: effectiveBudget(step.policy),
          deadline: opts.deadline ?? now + this.config.thresholds.offerExpiryMs,
          ...(step.policy?.agent ? { agent: step.policy.agent } : {}),
          ...HubService.rosterOffer(step, opts.goal),
        }
      : {};
    const offer: StepOffer = {
      to: { machine: target.machine.id, ...(sid ? { sid } : {}) },
      by: by.userId,
      ...(by.sid ? { bySid: by.sid } : {}),
      ...(by.machine ? { byMachine: by.machine.id } : {}),
      at: now,
      state: "offered",
      auto,
      ...(opts.stick ? { stick: true } : {}),
      ...(opts.note ? { note: opts.note } : {}),
      ...(snap ? { profile: { name: snap.name, sha256: snap.sha256 }, mode: "headless" as const } : {}),
      ...(via ? { via } : {}),
      ...(team ? { team: true as const } : {}),
    };
    const next: Step = { ...step, offer, updatedAt: now };
    await this.saveStepFrom(next, step);
    const message = await this.machineMessage(
      target.machine.id,
      by.userId,
      "offer",
      `MESH: @${by.userId} offers step ${step.id} "${step.title}" (repo ${step.repo}) to this machine${opts.note ? `: ${opts.note}` : ""}${via ? ` (via ${via}${team ? ", team offer" : ""})` : ""}${markText(by)}`,
      { step: step.id, goal: step.goal, repo: step.repo, topics: opts.goal.topics ?? [], auto, by: by.userId, ...(via ? { via } : {}), ...(team ? { team: true } : {}), ...(sid ? { sid } : {}), ...(opts.note ? { note: opts.note } : {}), ...headless, ...markOf(by) },
    );
    await this.emit({
      type: "step.offered",
      user: by.userId,
      sid: by.sid,
      goal: step.goal,
      step: step.id,
      payload: {
        machine: target.machine.id,
        ...(sid ? { sid } : {}),
        auto,
        ...(opts.note ? { note: opts.note } : {}),
        ...(opts.stick ? { stick: true } : {}),
        ...(via ? { via } : {}),
        ...(team ? { team: true } : {}),
        ...(snap ? { mode: "headless", profile: snap.name } : {}),
        ...markOf(by),
      },
    });
    return { step: next, message };
  }

  /** A message to the offering session (none when it is absent, unknown or ended). */
  private async reportBack(step: Step, offer: StepOffer, kind: string, text: string): Promise<void> {
    await this.message(offer.bySid, offer.by, kind, text, { step: step.id, goal: step.goal });
  }

  /** Emit `step.ready`; a goal with a stick then offers the step to the stick's target. */
  private async emitReady(goalId: string, stepId: string): Promise<void> {
    await this.emit({ type: "step.ready", goal: goalId, step: stepId });
    // RL-51 REQ-SPL-10: a debrief made ready is checked at the end of the transaction (a release keeps its cause).
    const checks = this.itemWrites.getStore();
    if (checks && !checks.debriefs.has(stepId)) checks.debriefs.set(stepId, "ready");
    const goal = await this.store.getGoal(goalId);
    if (!goal?.stick) return;
    const s = await this.store.getStep(stepId);
    if (s) await this.stickOffer(goal, s);
  }

  /** Offer a ready step to its goal's stick target. RL-24: a headless one is held while the fleet is paused. */
  private async stickOffer(goal: Goal, s: Step): Promise<void> {
    const stick = goal.stick;
    if (!stick || s.state !== "ready" || s.kind === "gate" || s.offer?.state === "offered") return;
    // RL-4: a debrief is never offered; only its assignee runs it.
    if (isDebrief(s.policy)) return;
    const machine = await this.store.getMachine(stick.to.machine);
    if (!machine) return;
    let session: HubSession | undefined;
    if (stick.to.sid) {
      session = await this.store.getSession(stick.to.sid);
      if (!session || session.session.state === "ended" || session.machineId !== machine.id) return;
    }
    const guard = await this.headlessGuard(s, machine, goal);
    if (!guard.ok) return;
    if (s.policy?.mode === "headless" && (await this.holdForPause([s.id]))) return;
    // RL-65 REQ-UH-7: no headless stick offer to a machine under a usage hold; the step waits in its held list.
    if (s.policy?.mode === "headless" && (await this.holdForUsage(machine, s.id))) return;
    const byMachine = stick.byMachine ? await this.store.getMachine(stick.byMachine) : undefined;
    await this.offerStep(s, { machine, session }, { userId: stick.by, sid: stick.bySid, machine: byMachine }, { stick: true, goal, snapshot: guard.snapshot });
  }

  /** End offers of steps that left `ready` in this transaction (`endOffersLeavingReady`). */
  private async emitOffersEnded(actor: { userId: string } | undefined, ended: readonly Step[]): Promise<void> {
    for (const s of ended) {
      if (!s.offer) continue;
      await this.emit({ type: "step.offer_withdrawn", user: actor?.userId, goal: s.goal, step: s.id, payload: { machine: s.offer.to.machine, reason: `step ${s.state}` } });
    }
  }

  /** The claim itself (gate, parked and blind checks, the conditional save, `step.claimed`). */
  private async claimInTx(actor: Actor, step: Step, sid: string | undefined, holderMachine: string | undefined): Promise<Step> {
    await this.refuseNonAssignee(actor, step);
    if (step.kind === "gate") throw new HubError(409, `${step.id} is a gate: a person decides it (mesh step approve ${step.id}, or the web dashboard)`);
    if (step.state === "parked") throw new HubError(409, `${step.id} is parked (${step.parkedReason ?? "by a rule"}); a person resumes it (mesh step resume ${step.id})`);
    const blind = blindConflict(step, await this.store.listSteps({ goal: step.goal }), { userId: actor.userId, sid }, this.config.blindGuard);
    if (blind) throw new HubError(409, blind);
    const r = claim(step, { userId: actor.userId, sid, machine: holderMachine }, this.now());
    if (!r.ok) throw new HubError(r.status, r.error);
    const claimed: Step = r.step.roundStartedAt === undefined ? { ...r.step, roundStartedAt: this.now() } : r.step;
    // Conditional on the state read above: with several replicas, exactly one concurrent claim wins.
    if (!(await this.store.claimStep(claimed, step))) throw new HubError(409, `${step.id} was claimed by someone else just now`);
    const goal = await this.store.getGoal(step.goal);
    if (goal && step.kind === "design" && goal.state === "backlog") await this.store.saveGoal({ ...goal, state: "design", updatedAt: this.now() });
    await this.emit({ type: "step.claimed", user: actor.userId, sid, goal: step.goal, step: step.id, ...(actor.proposedBy ? { payload: markOf(actor) } : {}) });
    return claimed;
  }

  /** After a claim that is an accept: the offer is `accepted`, `step.accepted`, report back. */
  private async markAccepted(actor: Actor, claimed: Step, sid: string | undefined): Promise<Step> {
    const offer = claimed.offer as StepOffer;
    const now = this.now();
    const next: Step = { ...claimed, offer: { ...offer, state: "accepted", decidedAt: now } };
    await this.saveStepFrom(next, claimed);
    await this.emit({ type: "step.accepted", user: actor.userId, sid, goal: claimed.goal, step: claimed.id, payload: { machine: offer.to.machine, ...(sid ? { sid } : {}) } });
    const accepted = await this.holderText(next);
    await this.reportBack(next, offer, "offer_accepted", `MESH: ${accepted} accepted ${claimed.id} "${claimed.title}".`);
    return next;
  }

  /** `<machine name>/<session name>` of a step's holder (the machine name only without a session record). */
  private async holderText(s: Step): Promise<string> {
    const name = await this.machineNameOf(s.holderMachine ?? s.offer?.to.machine ?? "");
    const hs = s.holderSid ? await this.store.getSession(s.holderSid) : undefined;
    return hs ? `${name}/${sessionName(hs.session)}` : name;
  }

  /** RL-21: a step for the assign and suggest routes, or a coded 404. */
  private async stepOrRefuse(id: string): Promise<Step> {
    const s = await this.store.getStep(id);
    if (!s) throw refuse(404, "step-unknown", `no step ${id}`);
    return s;
  }

  async assignStep(actor: Actor, id: string, req: StepAssignRequest): Promise<AssignResult> {
    return await this.goalTx(async () => {
      const step = await this.stepOrRefuse(id);
      if (step.kind === "gate") throw refuse(409, "step-gate", `${step.id} is a gate: a person decides it`);
      if (step.state !== "ready") throw refuse(409, "step-not-ready", `${step.id} is ${step.state}, not ready`);
      if (isDebrief(step.policy)) throw refuse(409, "step-debrief", `${step.id} is a debrief step: only ${await this.assigneeOf(step)} runs it (mesh debrief ${step.id})`);
      if (step.offer?.state === "offered") throw refuse(409, "step-offered", `${step.id} is already offered to ${await this.targetText(step.offer.to)}; withdraw it first (mesh withdraw ${step.id})`);
      // RL-21: a service acting for a person names no session of its own and sets no stick.
      if (actor.via) {
        if (req.sid !== undefined) throw refuse(400, "on-behalf-of-option", "sid is not accepted when a service acts for a person");
        if (req.stick) throw refuse(400, "on-behalf-of-option", "stick is not accepted when a service acts for a person");
      }
      const target = await this.resolveTarget(actor, req.to, { owner: actor.via ? actor.userId : undefined, coded: true, team: actor.via !== undefined });
      // RL-26: a teammate's machine receives only what the step declares.
      if (target.team && (req.mode !== undefined || req.profile !== undefined)) throw refuse(403, "team-offer-override", `machine not yours: ${req.to}`);
      const goal = await this.goalOr404(step.goal);
      const run = await this.headlessRun(actor, step, target, req);
      const guard = await this.headlessGuard(step, target.machine, goal, run);
      if (!guard.ok) throw refuse(409, guard.code, guard.error);
      // RL-24: no headless offer while the fleet is paused.
      const paused = step.policy?.mode === "headless" || run !== undefined ? await this.store.getFleetPause() : undefined;
      if (paused) throw HubService.fleetPaused(paused);
      // RL-65 REQ-UH-7: no headless run is assigned to a machine under a usage hold.
      const limited = step.policy?.mode === "headless" || run !== undefined ? this.usageHoldOf(target.machine) : undefined;
      if (limited) throw this.usageLimitedError(target.machine, limited);
      const caller = await this.callerMachine(actor, req.sid);
      this.refuseForeign(caller, req.sid);
      const by = { userId: actor.userId, sid: req.sid, machine: caller.machine, via: actor.via, proposedBy: actor.proposedBy };
      const { step: next, message } = await this.offerStepMessage(step, target, by, { note: req.note, stick: false, goal, snapshot: guard.snapshot, headless: run !== undefined, team: target.team });
      if (req.stick) await this.setStick(goal, next.offer as StepOffer);
      return { step: next, auto: (next.offer as StepOffer).auto, message };
    });
  }

  /**
   * RL-21: the headless run an assign asks for (`mode`, `profile`), or undefined when it asks for
   * none. Only on the caller's own machine, never into a session or with a stick; a service acting for
   * a person names a built-in or a profile registered by that person.
   */
  private async headlessRun(actor: Actor, step: Step, target: { machine: MachineRow; session?: HubSession | undefined }, req: StepAssignRequest): Promise<{ profile: string } | undefined> {
    if (req.mode === undefined && req.profile === undefined) return undefined;
    const declared = step.policy?.mode === "headless";
    if (target.machine.userId !== actor.userId) throw refuse(403, "machine-not-yours", `machine not yours: ${req.to}`);
    if (target.session) throw refuse(400, "headless-session-target", `a headless run is never bound to a session; name the machine only (${machineName(target.machine)})`);
    if (req.stick) throw refuse(400, "headless-stick", "stick cannot carry a headless mode or profile");
    if (!declared && req.profile === undefined) throw refuse(400, "profile-required", `${step.id} is not headless: name the profile to run it with`);
    if (!declared && req.mode === undefined) throw refuse(400, "profile-needs-headless", `${step.id} is not headless: a profile needs mode headless`);
    const name = req.profile ?? step.policy?.profile ?? HEADLESS_DEFAULTS.profile;
    if (declared && step.policy?.profile !== undefined && name !== step.policy.profile) throw refuse(409, "profile-mismatch", `${step.id} runs with profile ${step.policy.profile}, not ${name}`);
    if (actor.via && req.profile !== undefined && !(declared && step.policy?.profile !== undefined) && !(await this.store.getGoal(step.goal))?.profiles && !builtinProfile(req.profile)) {
      const p = await this.store.getProfile(req.profile);
      if (p && p.createdBy !== actor.userId) throw refuse(403, "profile-not-yours", `profile ${req.profile} is not ${actor.userId}'s; name a built-in or one of theirs`);
    }
    return declared && req.profile === undefined ? undefined : { profile: name };
  }

  private async setStick(goal: Goal, o: Pick<StepOffer, "to" | "by" | "bySid" | "byMachine">): Promise<Goal> {
    const now = this.now();
    const g: Goal = { ...goal, stick: { to: o.to, by: o.by, ...(o.bySid ? { bySid: o.bySid } : {}), ...(o.byMachine ? { byMachine: o.byMachine } : {}), at: now }, updatedAt: now };
    await this.store.saveGoal(g);
    return g;
  }

  async assignGoal(actor: Actor, id: string, req: AssignRequest): Promise<GoalAssignResult> {
    return await this.goalTx(async () => {
      const goal = await this.goalOr404(id);
      if (goal.state === "done" || goal.state === "dropped") throw new HubError(409, `${goal.id} is ${goal.state}`);
      const target = await this.resolveTarget(actor, req.to);
      const caller = await this.callerMachine(actor, req.sid);
      this.refuseForeign(caller, req.sid);
      // RL-1: headless steps the target cannot run are skipped (not offered, not counted). RL-24:
      // while the fleet is paused a headless step it can run is left out (held when sticking).
      const paused = await this.store.getFleetPause();
      const ready: { step: Step; snapshot?: ProfileSnapshot | undefined }[] = [];
      const leftOut: string[] = [];
      for (const s of await this.offerableSteps(goal.id)) {
        const guard = await this.headlessGuard(s, target.machine, goal);
        if (!guard.ok) continue;
        if (paused && s.policy?.mode === "headless") leftOut.push(s.id);
        else ready.push({ step: s, snapshot: guard.snapshot });
      }
      if (ready.length === 0 && !req.stick) {
        if (paused && leftOut.length) throw HubService.fleetPaused(paused);
        throw new HubError(409, `${goal.id} has no ready step to offer`);
      }
      if (req.stick && leftOut.length) await this.holdForPause(leftOut);
      const by = { userId: actor.userId, sid: req.sid, machine: caller.machine, proposedBy: actor.proposedBy };
      const offered: Step[] = [];
      for (const r of ready) offered.push(await this.offerStep(r.step, target, by, { note: req.note, stick: false, goal, snapshot: r.snapshot }));
      const sid = target.session?.session.sid;
      const saved = req.stick
        ? await this.setStick(goal, { to: { machine: target.machine.id, ...(sid ? { sid } : {}) }, by: actor.userId, bySid: req.sid, byMachine: caller.machine?.id })
        : goal;
      return { goal: saved, steps: offered, auto: this.autoFor(target, by) };
    });
  }

  /** The steps a goal assign offers: ready, not a gate, not a debrief (RL-4), no open offer; by id. */
  private async offerableSteps(goalId: string): Promise<Step[]> {
    return (await this.store.listSteps({ goal: goalId }))
      .filter((s) => s.state === "ready" && s.kind !== "gate" && !isDebrief(s.policy) && s.offer?.state !== "offered")
      .sort((a, b) => cmp(a.id, b.id));
  }

  // ---------- headless steps, profiles, artifacts, runs (RL-1) ----------

  /** A built-in or registered profile as a snapshot, or undefined. */
  private async resolveProfile(name: string): Promise<ProfileSnapshot | undefined> {
    const b = builtinProfile(name);
    if (b) return profileSnapshot(b.name, b.base, b.settings);
    const p = await this.store.getProfile(name);
    return p ? { name: p.name, base: p.base, sha256: p.sha256, settings: p.settings, ...(p.push ? { push: p.push } : {}) } : undefined;
  }

  /**
   * May this machine be offered this step? Interactive steps always; a headless step only on a
   * machine that reports it can run one, with a profile that still resolves. RL-3: a goal with
   * `profiles` (made by a pulse or by ingest) offers only the profiles of its snapshot.
   */
  private async headlessGuard(
    step: Step,
    machine: MachineRow,
    goal?: Goal,
    /** RL-21: the assign's headless run (its profile name), also for a step that does not declare headless. */
    run?: { profile: string },
  ): Promise<{ ok: true; snapshot?: ProfileSnapshot | undefined } | { ok: false; error: string; code: string }> {
    if (step.policy?.mode !== "headless" && !run) return { ok: true };
    if (machine.headless !== true) return { ok: false, code: "headless-unsupported", error: `${machineName(machine)} cannot run headless steps (it needs mesh 0.1.15 with workspaceRoots set)` };
    const name = run?.profile ?? step.policy?.profile ?? HEADLESS_DEFAULTS.profile;
    const snapshot = goal?.profiles ? goal.profiles[name] : await this.resolveProfile(name);
    if (!snapshot) {
      return goal?.profiles
        ? { ok: false, code: "headless-profile-not-pinned", error: `${step.id}: profile ${name} is not in the goal's snapshot` }
        : { ok: false, code: "headless-profile-unknown", error: `${step.id}: unknown profile ${name}` };
    }
    // RL-32: a run that may push runs only in its profile owner's goal, on the owner's machine, under a daemon that guards pushes.
    if (snapshot.push?.branches.length) {
      if (goal?.ownerId !== snapshot.push.owner) return { ok: false, code: "run-push-goal-owner", error: `${step.id}: profile ${name} pushes ${snapshot.push.branches.join(", ")} and runs only in a goal of @${snapshot.push.owner}` };
      if (machine.userId !== snapshot.push.owner) return { ok: false, code: "run-push-not-owner", error: `${step.id}: profile ${name} pushes ${snapshot.push.branches.join(", ")} and runs only on a machine of @${snapshot.push.owner}` };
      if (machine.runPush !== true) return { ok: false, code: "run-push-unsupported", error: `${step.id}: ${machineName(machine)} runs an older mesh that cannot guard a run's pushes; ask ${machine.userId} to upgrade` };
    }
    return { ok: true, snapshot };
  }

  private profileView(p: StoredProfile): ProfileView {
    return { name: p.name, base: p.base, sha256: p.sha256, settings: p.settings, ...(p.push ? { push: p.push } : {}), builtIn: false, description: p.description ?? "", text: p.text, createdBy: p.createdBy, updatedAt: p.updatedAt };
  }

  /** `GET /v1/profiles`: the built-ins first, then registered ones by name. */
  async listProfiles(): Promise<ProfileView[]> {
    const builtIns: ProfileView[] = BUILTIN_PROFILES.map((b) => ({ ...profileSnapshot(b.name, b.base, b.settings), builtIn: true, description: b.description }));
    return [...builtIns, ...(await this.store.listProfiles()).map((p) => this.profileView(p))];
  }

  async getProfileView(name: string): Promise<ProfileView> {
    const b = builtinProfile(name);
    if (b) return { ...profileSnapshot(b.name, b.base, b.settings), builtIn: true, description: b.description };
    const p = await this.store.getProfile(name);
    if (!p) throw new HubError(404, `no profile ${name}`);
    return this.profileView(p);
  }

  /** RL-16 `GET /v1/profiles/:name/fit`: denied commands and unused tools of a profile's runs, read only. */
  async profileFit(name: string, q: { days?: string | undefined; trial?: string | undefined }): Promise<ProfileFit> {
    let days = 14;
    if (q.days !== undefined) {
      days = /^\d{1,2}$/.test(q.days) ? Number(q.days) : NaN;
      if (!Number.isInteger(days) || days < 1 || days > 90) throw new HubError(400, "days must be a whole number from 1 to 90");
    }
    const trial = q.trial ?? "exclude";
    if (trial !== "exclude" && trial !== "include") throw new HubError(400, "trial must be exclude or include");
    return this.store.tx(async () => {
      const view = await this.getProfileView(name);
      const until = this.now();
      const since = until - days * 86_400_000;
      const goals = new Map<string, Goal | undefined>();
      const runs: FitRun[] = [];
      // A step's updatedAt is at least the finishedAt of each of its rounds (as GET /v1/runs).
      for (const step of await this.store.listSteps({ updatedSince: since })) {
        for (const round of step.rounds ?? []) {
          const t = round.telemetry;
          if (!t || t.profile !== name || round.finishedAt < since || round.finishedAt > until) continue;
          if (!goals.has(step.goal)) goals.set(step.goal, await this.store.getGoal(step.goal));
          const goal = goals.get(step.goal);
          if (!goal || (trial === "exclude" && goal.trial === true)) continue;
          runs.push({ finishedAt: round.finishedAt, telemetry: t });
        }
      }
      return fitProfile({
        profile: { name: view.name, builtIn: view.builtIn, base: view.base, sha256: view.sha256, settings: view.settings, text: view.text },
        runs,
        window: { since, until, days },
        trial,
      });
    });
  }

  /** `POST /v1/profiles`: register or replace (its creator or an admin). */
  async saveProfile(actor: Actor, body: { name: string; text: string }): Promise<{ view: ProfileView; created: boolean }> {
    return await this.store.tx(async () => {
      if (builtinProfile(body.name)) throw new HubError(409, `${body.name} is a built-in profile`);
      const parsed = parseProfile(body.text);
      if ("error" in parsed) throw new HubError(400, parsed.error);
      // Read-check-write under the store's write lock (Postgres: taken before the read), so two
      // first-time saves of one name by different users cannot both see "no owner" and race.
      await this.store.serialize();
      const existing = await this.store.getProfile(body.name);
      if (existing && existing.createdBy !== actor.userId && !actor.roles.includes("admin")) {
        throw new HubError(403, `profile ${body.name} belongs to @${existing.createdBy}; an admin may replace it`);
      }
      // RL-32: a pushing profile runs with its creator's credentials, so only the creator writes it.
      if (existing && existing.createdBy !== actor.userId && (existing.push?.branches.length || parsed.file.push?.length)) {
        throw refuse(403, "push-profile-owner", `profile ${body.name} ${existing.push?.branches.length ? "pushes" : "would push"} with @${existing.createdBy}'s credentials; only @${existing.createdBy} may change it`);
      }
      const { base, settings } = compileProfile(parsed.file);
      const createdBy = existing?.createdBy ?? actor.userId;
      const push = parsed.file.push ? { branches: parsed.file.push, owner: createdBy } : undefined;
      const p: StoredProfile = {
        name: body.name,
        text: body.text,
        createdBy,
        updatedAt: this.now(),
        base,
        sha256: profileSha256(base, settings, push),
        settings,
        description: parsed.file.description ?? "",
        ...(push ? { push } : {}),
      };
      await this.store.saveProfile(p);
      await this.emit({ type: "profile.saved", user: actor.userId, payload: { name: p.name, sha256: p.sha256, ...viaOf(actor) } });
      return { view: this.profileView(p), created: !existing };
    });
  }

  private lastArtifactMs = 0;
  private lastArtifactRand: Buffer | undefined;

  /** "a-" + a ULID (Crockford base32: 10 characters of time, 16 of randomness), monotonic within a millisecond. */
  private newArtifactId(now: number): string {
    const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let rand: Buffer;
    if (now === this.lastArtifactMs && this.lastArtifactRand) {
      rand = Buffer.from(this.lastArtifactRand);
      for (let i = rand.length - 1; i >= 0; i--) {
        rand[i] = ((rand[i] as number) + 1) & 0xff;
        if (rand[i] !== 0) break;
      }
    } else rand = randomBytes(10);
    this.lastArtifactMs = now;
    this.lastArtifactRand = rand;
    let time = "";
    let t = Math.max(0, Math.floor(now));
    for (let i = 0; i < 10; i++) {
      time = (ALPHABET[t % 32] as string) + time;
      t = Math.floor(t / 32);
    }
    let bits = 0n;
    for (const b of rand) bits = (bits << 8n) | BigInt(b);
    let r = "";
    for (let i = 0; i < 16; i++) {
      r = (ALPHABET[Number(bits & 31n)] as string) + r;
      bits >>= 5n;
    }
    return `a-${time}${r}`;
  }

  /** `POST /v1/steps/:id/artifacts`: store an artifact for the held step's current round. */
  async uploadArtifact(
    actor: Actor,
    id: string,
    b: { kind: ArtifactKind; title?: string | undefined; mediaType: ArtifactMediaType; content: string; redactions: number; sid?: string | undefined },
  ): Promise<StoredArtifact> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(id);
      const refused = new HubError(409, `${step.id} is ${step.state}; only a held step takes artifacts`);
      const stopped = step.stoppedRun;
      if (stopped && step.state === "parked") {
        // RL-26: one transcript of the stopped run, from its machine and holder.
        if (b.kind !== "transcript" || actor.machineId !== stopped.machine || actor.userId !== stopped.holder) throw refused;
        const round = (step.rounds?.length ?? 0) + 1;
        if ((await this.store.listArtifacts({ step: step.id, round })).some((x) => x.kind === "transcript" && x.by === stopped.holder && x.createdAt >= stopped.at)) throw refused;
      } else {
        if (step.state !== "claimed" && step.state !== "paused") throw refused;
        if (step.holderUser !== actor.userId && !actor.roles.includes("admin")) throw new HubError(403, `${step.id} is held by ${step.holderUser}`);
      }
      // The event names the uploading session: never another user's (or, with a machine token, another machine's).
      if (b.sid) this.refuseForeign(await this.callerMachine(actor, b.sid), b.sid);
      const bytes = Buffer.byteLength(b.content, "utf8");
      const { maxBytes, perRound } = this.config.artifacts;
      if (bytes > maxBytes) throw new HubError(413, `artifact is ${bytes} bytes; the limit is ${maxBytes}`);
      const round = (step.rounds?.length ?? 0) + 1;
      const recordArtifact = (await this.store.getReview(step.id, round))?.artifact;
      if ((await this.store.listArtifacts({ step: step.id, round })).filter((x) => x.id !== recordArtifact).length >= perRound) throw new HubError(409, `${step.id} round ${round} already has ${perRound} artifacts`);
      const now = this.now();
      const content = Buffer.from(b.content, "utf8");
      const a: StoredArtifact = {
        id: this.newArtifactId(now),
        goal: step.goal,
        step: step.id,
        round,
        kind: b.kind,
        mediaType: b.mediaType,
        bytes,
        sha256: createHash("sha256").update(content).digest("hex"),
        redactions: b.redactions,
        ...(b.title ? { title: b.title } : {}),
        createdAt: now,
        by: actor.userId,
      };
      await this.store.addArtifact(a, content);
      await this.emit({
        type: "step.artifact",
        user: actor.userId,
        sid: b.sid,
        goal: step.goal,
        step: step.id,
        payload: { id: a.id, kind: a.kind, round: a.round, bytes: a.bytes, sha256: a.sha256, redactions: a.redactions },
      });
      return a;
    });
  }

  /** `GET /v1/artifacts/:id`: content is null once pruned. */
  async getArtifact(id: string): Promise<{ artifact: StoredArtifact; content: string | null }> {
    const r = await this.store.getArtifact(id);
    if (!r) throw new HubError(404, `no artifact ${id}`);
    return { artifact: r.artifact, content: r.content ? r.content.toString("utf8") : null };
  }

  /** `GET /v1/goals/:id/artifacts`. */
  async goalArtifacts(goalId: string): Promise<StoredArtifact[]> {
    return this.store.tx(async () => {
      const goal = await this.goalOr404(goalId);
      return await this.store.listArtifacts({ goal: goal.id });
    });
  }

  /** `POST /v1/steps/:id/run`: a headless run started or finished (with its telemetry). */
  async runReport(
    actor: Actor,
    id: string,
    b: {
      state: "started" | "finished";
      runId: string;
      round?: number | undefined;
      telemetry?: RunTelemetry | undefined;
      branch?: string | undefined;
      commit?: string | undefined;
      usageLimit?: { resetsAt: number; held: boolean } | undefined;
    },
  ): Promise<Step> {
    // RL-13: a commit belongs to a round, set by the report of a finished run.
    if (b.commit !== undefined && (b.state !== "finished" || b.round === undefined)) throw new HubError(400, "commit needs a finished report with a round");
    // RL-65 REQ-UH-10: a usage limit comes with the finished report only.
    if (b.usageLimit !== undefined && b.state !== "finished") throw new HubError(400, "usageLimit needs a finished report");
    return await this.goalTx(async () => {
      const step = await this.stepOr404(id);
      const admin = actor.roles.includes("admin");
      if (b.usageLimit !== undefined) {
        // RL-65 REQ-UH-10: only the run's machine reports its usage limit.
        const rec = await this.store.currentRunRecord(step.id);
        if (!rec || rec.runId !== b.runId || rec.machine === null || rec.machine !== actor.machineId) throw new HubError(403, `${b.runId}: only the run's machine reports its usage limit`);
      }
      if (b.state === "started") {
        if (step.state !== "claimed" && step.state !== "paused") throw new HubError(409, `${step.id} is ${step.state}; only a held step starts a run`);
        if (step.holderUser !== actor.userId && !admin) throw new HubError(403, `${step.id} is held by ${step.holderUser}`);
        const p = step.offer?.profile;
        await this.emit({
          type: "run.started",
          user: actor.userId,
          goal: step.goal,
          step: step.id,
          payload: { runId: b.runId, ...(actor.machineId ? { machine: actor.machineId } : {}), ...(p ? { profile: p.name, profileHash: p.sha256 } : {}) },
        });
        // RL-3: the run of a pending pulse slot started.
        await this.markSlotStarted(step);
        // RL-54: the run's record (a repeated report of the same run changes nothing).
        await this.store.addRunRecord({ step: step.id, runId: b.runId, goal: step.goal, machine: actor.machineId ?? null, startedAt: this.now() });
        return step;
      }
      // RL-54 r1 N1: only the run's machine, the step's holder or an admin ends a recorded run.
      const rec = await this.store.currentRunRecord(step.id);
      if (rec?.runId === b.runId) {
        const own = (rec.machine !== null && rec.machine === actor.machineId) || step.holderUser === actor.userId;
        if (!own && !admin) throw new HubError(403, `${b.runId} is not your run`);
        await this.store.finishRunRecord(step.id, b.runId, this.now());
      }
      let out = step;
      if (b.round !== undefined) {
        const r = step.rounds?.find((x) => x.n === b.round);
        if (!r) throw new HubError(404, `${step.id} has no round ${b.round}`);
        if (r.user !== actor.userId && !admin) throw new HubError(403, `round ${b.round} of ${step.id} is by ${r.user}`);
        if (b.telemetry || b.branch || b.commit) {
          const now = this.now();
          const round: Round = {
            ...r,
            ...(b.telemetry ? { telemetry: b.telemetry } : {}),
            ...(b.branch ? { branch: b.branch } : {}),
            ...(b.commit ? { commit: b.commit } : {}),
            // RL-11: the machine that ran it.
            ...(b.telemetry && actor.machineId ? { machine: actor.machineId } : {}),
          };
          out = { ...step, rounds: (step.rounds ?? []).map((x) => (x.n === b.round ? round : x)), ...(b.branch ? { branch: b.branch } : {}), updatedAt: now };
          await this.saveStepFrom(out, step);
        }
      }
      await this.emit({
        type: "run.finished",
        user: actor.userId,
        goal: step.goal,
        step: step.id,
        payload: { runId: b.runId, ...(b.round !== undefined ? { round: b.round } : {}), ...(b.branch ? { branch: b.branch } : {}), ...(b.commit ? { commit: b.commit } : {}), ...(b.telemetry ?? {}) },
      });
      if (b.usageLimit !== undefined && actor.machineId) out = await this.usageLimited(actor, out, b.runId, b.round, b.usageLimit);
      return out;
    });
  }

  // ---------- usage hold (RL-65 Part B) ----------

  /** RL-65: the machine's usage hold, when it is in force. */
  private usageHoldOf(m: MachineRow | undefined, now = this.now()): MachineUsageLimit | undefined {
    return m?.usageLimit !== undefined && m.usageLimit.until > now ? m.usageLimit : undefined;
  }

  /** RL-65 REQ-UH-7: the 409 of a headless assign to a machine under a usage hold. */
  private usageLimitedError(m: MachineRow, hold: MachineUsageLimit): HubError {
    return refuse(409, "usage-limited", `${machineName(m)} is held by a Claude usage limit until ${new Date(hold.until).toISOString()}`);
  }

  /** RL-65 (inside `goalTx`): add a step to the held list of a machine's usage hold; false when no hold is in force. */
  private async holdForUsage(m: MachineRow, stepId: string): Promise<boolean> {
    const hold = this.usageHoldOf(m);
    if (!hold) return false;
    if (!hold.held.includes(stepId)) await this.store.setMachineUsageLimit(m.id, { ...hold, held: [...hold.held, stepId] });
    return true;
  }

  /**
   * RL-65 REQ-UH-5, REQ-UH-6 (inside `goalTx`): a finished run of this machine hit the Claude usage limit.
   * Set or extend the machine's hold; with `held`, give the step back (ready, no holder, offer withdrawn,
   * `usageHold`), without a round or a failure.
   */
  private async usageLimited(actor: Actor, step: Step, runId: string, round: number | undefined, u: { resetsAt: number; held: boolean }): Promise<Step> {
    const machineId = actor.machineId as string;
    const now = this.now();
    const until = Math.min(u.resetsAt * 1000, now + 7 * DAY_MS);
    let machine = await this.store.getMachine(machineId);
    if (!machine) return step;
    if (until > now) {
      const cur = this.usageHoldOf(machine, now);
      const next: MachineUsageLimit = cur ? { ...cur, until: Math.max(cur.until, until) } : { until, since: now, runId, held: [] };
      if (!cur || next.until !== cur.until) {
        await this.store.setMachineUsageLimit(machineId, next);
        await this.emit({ type: "machine.usage_limited", user: actor.userId, goal: step.goal, step: step.id, payload: { machine: machineId, until: next.until, runId, step: step.id } });
        machine = { ...machine, usageLimit: next };
      }
    }
    const s = (await this.store.getStep(step.id)) ?? step;
    const offer = s.offer;
    // The run's own session (a `print` session of this machine) may hold the step; no other session.
    const holder = s.holderSid !== undefined ? await this.store.getSession(s.holderSid) : undefined;
    const runHolder = s.holderSid === undefined || (holder?.machineId === machineId && holder.session.kind === "print");
    const ours = u.held && round === undefined && s.state === "claimed" && s.holderMachine === machineId && runHolder && offer?.state === "accepted" && offer.to.machine === machineId;
    if (!ours) return s;
    const hold = this.usageHoldOf(machine, now);
    const next: Step = { ...s, state: "ready", offer: { ...offer, state: "withdrawn", decidedAt: now }, updatedAt: now };
    for (const k of ["holderUser", "holderSid", "holderMachine", "claimedAt", "pausedAt"] as const) delete next[k];
    if (hold) next.usageHold = { machine: machineId, until: hold.until, runId };
    else delete next.usageHold;
    await this.saveStepFrom(next, s);
    await this.emit({ type: "step.offer_withdrawn", user: actor.userId, goal: s.goal, step: s.id, payload: { machine: machineId, reason: "usage limit" } });
    const goal = await this.store.getGoal(s.goal);
    // A pulse slot whose run step is given back is pending again (its window can still run out), and its
    // next attempt may offer the step to this machine again once the machine is not held.
    if (goal?.refs?.pulse !== undefined && goal.refs.slot !== undefined && (await this.runStepOf(goal)) === s.id) {
      const slot = await this.store.getSlot(goal.refs.pulse, goal.refs.slot);
      if (slot?.state === "fired") {
        const { startedAt: _st, ...rest } = slot;
        await this.store.saveSlot({ ...rest, tried: slot.tried.filter((t) => t.machine !== machineId) });
      }
    }
    if (!hold) {
      if (goal) await this.emitReady(goal.id, s.id);
      return (await this.store.getStep(s.id)) ?? next;
    }
    await this.store.addNote({ step: s.id, user: actor.userId, text: `Held: Claude usage limit on ${machineName(machine)} until ${new Date(hold.until).toISOString()}; it is offered again after that`, at: now });
    await this.emit({ type: "step.noted", user: actor.userId, goal: s.goal, step: s.id });
    await this.emit({ type: "run.usage_held", user: actor.userId, goal: s.goal, step: s.id, payload: { runId, machine: machineId, until: hold.until } });
    await this.holdForUsage(machine, s.id);
    return next;
  }

  /**
   * RL-65 REQ-UH-8 (tick, one transaction per machine): end each usage hold whose time has come: clear it,
   * remove `usageHold` from its held steps, offer again by stick each one still ready in an open goal (not a
   * pulse goal's run step: the slot's next attempt offers it), and emit `machine.usage_resumed`.
   */
  private async usageHoldTick(now: number): Promise<void> {
    for (const seen of await this.store.listMachines()) {
      if (seen.usageLimit === undefined || seen.usageLimit.until > now) continue;
      try {
        await this.goalTx(async () => {
          const m = await this.store.getMachine(seen.id);
          const hold = m?.usageLimit;
          if (!m || !hold || hold.until > now) return;
          await this.store.setMachineUsageLimit(m.id, undefined);
          let offered = 0;
          for (const id of hold.held) {
            let s = await this.store.getStep(id);
            if (!s) continue;
            if (s.usageHold !== undefined) {
              const { usageHold: _u, ...rest } = s;
              const cleared: Step = { ...rest, updatedAt: now };
              await this.saveStepFrom(cleared, s);
              s = cleared;
            }
            const goal = await this.store.getGoal(s.goal);
            if (s.state !== "ready" || !goal?.stick || goal.state === "done" || goal.state === "dropped") continue;
            if (goal.refs?.pulse !== undefined && (await this.runStepOf(goal)) === s.id) continue;
            await this.stickOffer(goal, s);
            if ((await this.store.getStep(s.id))?.offer?.state === "offered") offered++;
          }
          await this.emit({ type: "machine.usage_resumed", payload: { machine: m.id, held: offered } });
        });
      } catch (e) {
        process.stderr.write(`hub tick failed: ${errorText(e)}\n`);
      }
    }
  }

  /** RL-54: `POST /v1/steps/:id/activity`: the run's machine pushes activity entries of the step's current run. */
  async pushActivity(actor: Actor, id: string, b: ActivityPush): Promise<{ stored: number }> {
    const step = await this.stepOr404(id);
    const run = await this.store.currentRunRecord(step.id);
    if (!run || run.runId !== b.runId) throw new HubError(409, `${b.runId} is not the step's run`);
    if (run.machine === null || actor.machineId !== run.machine) throw new HubError(403, `only the run's machine pushes its activity`);
    if (run.finishedAt !== undefined && this.now() - run.finishedAt > ACTIVITY_GRACE_MS) throw new HubError(403, `${b.runId}: run ended`);
    const entries = b.entries.map((e) => ({
      seq: e.seq,
      value: {
        seq: e.seq,
        at: e.at,
        kind: e.kind,
        ...(e.tool !== undefined ? { tool: cutText(redactSecrets(e.tool).text, ACTIVITY_TOOL_MAX) } : {}),
        text: cutText(redactSecrets(e.text).text, ACTIVITY_TEXT_MAX),
      },
    }));
    return { stored: await this.store.appendRunActivity(step.id, run.runId, entries, MAX_RUN_ACTIVITY) };
  }

  /** RL-54: `GET /v1/steps/:id/activity`: a reader (an admin, the goal's owner or a member) reads the current run's activity. */
  async readActivity(actor: Actor, id: string, after: number, limit: number): Promise<RunActivityView> {
    const step = await this.stepOr404(id);
    const goal = await this.goalOr404(step.goal);
    const reader = actor.roles.includes("admin") || goal.ownerId === actor.userId || (await this.store.goalMembers(goal.id)).includes(actor.userId);
    if (!reader) throw new HubError(403, `not a member of ${goal.id}`);
    const run = await this.store.currentRunRecord(step.id);
    if (!run) return { step: step.id, goal: goal.id, runId: null, machine: null, state: "none", sending: false, entries: [], next: after, dropped: 0 };
    const machine = run.machine !== null ? await this.store.getMachine(run.machine) : undefined;
    const state = run.finishedAt !== undefined ? "ended" : machine !== undefined && this.now() - machine.lastSeen > this.config.thresholds.machineOfflineMs ? "unknown" : "running";
    const entries = (await this.store.runActivity(step.id, run.runId, after, limit)) as ActivityEntry[];
    return { step: step.id, goal: goal.id, runId: run.runId, machine: run.machine, state, sending: machine?.runActivity === true, entries, next: entries.at(-1)?.seq ?? after, dropped: run.dropped };
  }

  /**
   * What a step's `inputs` serve (inside a transaction), in policy order: artifacts of the last round
   * of the named steps (`artifacts`: of each dependency), never of a blind partner or an unread
   * dependency; RL-2 `previous` (the fold base of a raising step's lineage) and `dispositions` (the
   * items the step may act on now, or a raising step's open items).
   *
   * An item list (`dispositions`, the debrief items) is never cut inside an item: it serves whole
   * items up to the size limits and says in `page` which ones; `itemsFrom` (mesh_context's
   * `items_from`) serves only the item lists, from that index on.
   */
  private async stepInputs(step: Step, goal: Goal, itemsFrom?: number): Promise<StepInput[]> {
    const p = step.policy;
    if (!p?.inputs?.length && !isDebrief(p)) return [];
    const steps = await this.store.listSteps({ goal: step.goal });
    const hidden = new Set(blindPartners(step, steps).map((o) => o.id));
    const reads = p?.reads ? new Set(p.reads.map((r) => `${step.goal}.${r}`)) : undefined;
    const out: StepInput[] = [];
    const seen = new Set<string>();
    let served = 0;
    const MAX_ONE = 50_000;
    const MAX_ALL = 200_000;
    const paging = itemsFrom !== undefined;
    const push = (input: Omit<StepInput, "content" | "truncated">, text: string): boolean => {
      if (served >= MAX_ALL) return false;
      const content = text.slice(0, MAX_ONE);
      served += content.length;
      out.push({ ...input, content, truncated: text.length > MAX_ONE });
      return true;
    };
    // Served even when the other inputs used the room up: then with no items and a page that says
    // where the rest is.
    const pushItems = (input: Omit<StepInput, "content" | "truncated" | "page">, head: Record<string, unknown>, items: readonly unknown[]): void => {
      const room = Math.max(0, Math.min(MAX_ONE, MAX_ALL - served));
      const { content, page } = pageItems(head, items, itemsFrom ?? 0, room, room === MAX_ONE);
      served += content.length;
      out.push({ ...input, content, truncated: false, ...(page ? { page } : {}) });
    };
    const fromSteps = async (ids: readonly string[]): Promise<boolean> => {
      for (const id of ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const s = steps.find((x) => x.id === id) ?? (await this.store.getStep(id));
        if (!s || hidden.has(s.id)) continue;
        if (reads && step.deps.includes(s.id) && !reads.has(s.id)) continue;
        const n = s.rounds?.at(-1)?.n;
        if (n === undefined) continue;
        for (const a of await this.store.listArtifacts({ step: s.id, round: n })) {
          if (a.prunedAt !== undefined) continue;
          if (served >= MAX_ALL) return false;
          const got = await this.store.getArtifact(a.id);
          if (!got?.content) continue;
          push({ from: s.id, artifact: a.id, kind: a.kind, ...(a.title ? { title: a.title } : {}) }, got.content.toString("utf8"));
        }
      }
      return true;
    };
    // RL-4: a debrief starts with its items and the run's report.
    if (isDebrief(p)) {
      const d = await this.debriefData(step, goal, steps);
      if (d.run && d.items.length) pushItems({ from: d.run.id, artifact: "debrief", kind: "review", title: `debrief items (${d.items.length})` }, { lineage: d.lineage }, d.items);
      if (!paging && d.run && d.report?.content) push({ from: d.run.id, artifact: d.report.artifact.id, kind: "report", title: d.report.artifact.title ?? "report" }, d.report.content);
    }
    let full = false;
    for (const x of p?.inputs ?? []) {
      if (x === "dispositions") {
        const items = await this.dispositionsInput(step, goal, steps);
        if (items) pushItems({ from: items.from, artifact: "items", kind: "review", title: "items and dispositions" }, { lineage: items.lineage }, items.items);
        continue;
      }
      if (paging || full || served >= MAX_ALL) continue;
      if (x === "artifacts") {
        full = !(await fromSteps(step.deps));
      } else if (x === "previous") {
        if (!isRaising(p)) continue;
        const base = await this.foldBase(lineageOf(goal, step), step.id, (step.rounds?.length ?? 0) + 1);
        if (base) push({ from: base.step, artifact: base.artifact, kind: "review", title: `previous review record (${base.goal} round ${base.round})` }, JSON.stringify(base.record));
      } else if (x === "calibration") {
        // RL-6: the dismissals a calibration goal lists.
        const input = await this.calibrationInput(goal);
        if (input) push({ from: goal.id, artifact: "calibration", kind: "review", title: input.title }, input.content);
      } else if (x === "spot-check") {
        // RL-18: the samples of a spot-check goal.
        const input = await this.spotCheckInput(goal);
        if (input) push({ from: goal.id, artifact: "spot-check", kind: "review", title: input.title }, input.content);
      } else if (!INPUT_KEYWORDS.has(x)) {
        full = !(await fromSteps([`${step.goal}.${x}`]));
      }
    }
    return out;
  }

  // ---------- review records and items (RL-2) ----------

  /** The last complete raising record of a lineage, other than (step, round). */
  private async foldBase(lineage: string, stepId: string, round: number): Promise<StoredReview | undefined> {
    return (await this.store.listReviews({ lineage, raising: true, complete: true })).filter((r) => !(r.step === stepId && r.round === round)).at(-1);
  }

  /** The review record of a step with the highest round. */
  private async latestReview(stepId: string): Promise<StoredReview | undefined> {
    let best: StoredReview | undefined;
    for (const r of await this.store.listReviews({ step: stepId })) if (!best || r.round > best.round) best = r;
    return best;
  }

  /** The run of a consuming step and the run's record (undefined parts when there is none). */
  private async runRecordOf(step: Step, steps: readonly Step[]): Promise<{ run?: Step; record?: StoredReview }> {
    const run = runOf(step, steps, (s) => s.policy);
    if (!run) return {};
    const record = await this.latestReview(run.id);
    return record ? { run, record } : { run };
  }

  /** Item views (rows with their history) of a lineage, for the given rows. */
  private async withHistory(lineage: string, rows: readonly ItemRow[]): Promise<ItemView[]> {
    const out: ItemView[] = [];
    for (const r of rows) out.push({ ...r, history: await this.store.itemHistory(lineage, r.fp) });
    return out;
  }

  /**
   * The `dispositions` input of a step, or undefined when there are no items for it. A consuming
   * step's items carry the evidence and proposal of its run's latest record (`ConsumedItem`).
   */
  private async dispositionsInput(step: Step, goal: Goal, steps: readonly Step[]): Promise<{ from: string; lineage: string; items: (ItemView | ConsumedItem)[] } | undefined> {
    const p = step.policy;
    if (isRaising(p)) {
      const lineage = lineageOf(goal, step);
      const rows = (await this.store.listItems(lineage)).filter((r) => r.state !== "resolved").sort(byItemOrder);
      return rows.length ? { from: step.id, lineage, items: await this.withHistory(lineage, rows) } : undefined;
    }
    if (!p?.consumes) return undefined;
    // RL-29: the run's record and what was carried into the debriefs the step depends on.
    const { run, record, lineage, fps } = await this.consumedSet(step, goal, steps);
    if (!run || !lineage || (!record && !fps.size)) return undefined;
    const consumes: readonly ItemState[] = p.consumes;
    const rows = (await this.rowsOf(lineage, fps)).filter((r) => consumedNow(r, consumes));
    if (!rows.length) return undefined;
    const items: ConsumedItem[] = [];
    for (const v of await this.withHistory(lineage, rows)) {
      const first = record?.record.items.find((i) => i.fp === v.fp) ?? (await this.lastRecordItem(lineage, v));
      items.push({ ...v, evidence: first?.evidence ?? [], ...(first?.proposal !== undefined ? { proposal: first.proposal } : {}) });
    }
    return { from: run.id, lineage, items };
  }

  /**
   * RL-29: what a consuming step works from: its run, the run's latest record and lineage, and the
   * record's fps with the `carry` of the debrief steps it depends on (in its goal slot, same lineage).
   */
  private async consumedSet(step: Step, goal: Goal, steps: readonly Step[]): Promise<{ run?: Step; record?: StoredReview; lineage?: string; fps: Set<string> }> {
    const { run, record } = await this.runRecordOf(step, steps);
    if (!run) return { fps: new Set() };
    // RL-51 REQ-SPL-9: a step of a residual tail works on the items left at the split.
    if (step.residual) return { run, ...(record ? { record } : {}), lineage: step.residual.lineage, fps: new Set(step.residual.fps) };
    const lineage = record?.lineage ?? lineageOf(goal, run);
    const fps = new Set(record ? uniqueFps(record.record.items) : []);
    const pulse = goal.refs?.pulse;
    const slotId = goal.refs?.slot;
    if (pulse !== undefined && slotId !== undefined) {
      const byId = new Map(steps.map((s) => [s.id, s] as const));
      const debriefs = new Set<string>();
      const seen = new Set<string>();
      const todo = [...step.deps];
      while (todo.length) {
        const id = todo.pop() as string;
        if (seen.has(id)) continue;
        seen.add(id);
        const s = byId.get(id);
        if (!s) continue;
        if (isDebrief(s.policy)) debriefs.add(local(s));
        todo.push(...s.deps);
      }
      if (debriefs.size) {
        const slot = await this.store.getSlot(pulse, slotId);
        for (const c of slot?.carry ?? []) if (debriefs.has(c.step) && c.lineage === lineage) for (const fp of c.fps) fps.add(fp);
      }
    }
    // RL-51 REQ-SPL-9a: the items left at a split go to the residual tail, never to the original dependants.
    for (const fp of splitFpsOf(step, steps)) fps.delete(fp);
    return { run, ...(record ? { record } : {}), lineage, fps };
  }

  /** `holds` for `settle`: does each `when` step's run's record have an item it consumes? */
  private async holdsFor(steps: readonly Step[]): Promise<(s: Step) => boolean> {
    const map = new Map<string, boolean>();
    for (const s of steps) {
      const when = s.policy?.when;
      if (!when) continue;
      if (isDebrief(s.policy)) {
        // RL-15: a debrief looks at its debrief set (its run's record and what was carried into it).
        const goal = await this.store.getGoal(s.goal);
        const set = goal ? await this.debriefSet(s, goal, steps) : undefined;
        const rows = set?.lineage ? await this.rowsOf(set.lineage, set.fps) : [];
        map.set(s.id, set?.record || rows.length ? whenHolds(when, s.policy?.consumes ?? [], rows.map((r) => ({ state: r.state, severity: r.severity, link: r.link }))) : false);
        continue;
      }
      // RL-29: a consuming step also looks at what was carried into the debriefs it depends on.
      const goal = await this.store.getGoal(s.goal);
      const set = goal ? await this.consumedSet(s, goal, steps) : undefined;
      const rows = set?.lineage ? await this.rowsOf(set.lineage, set.fps) : [];
      map.set(s.id, set?.record || rows.length ? whenHolds(when, s.policy?.consumes ?? [], rows.map((r) => ({ state: r.state, severity: r.severity, link: r.link }))) : false);
    }
    return (s) => map.get(s.id) ?? false;
  }

  /** `settle` with the hub's `holds`; skipped steps get their summary. */
  private async settleSteps(steps: readonly Step[], now: number): Promise<{ changed: Step[]; skipped: string[] }> {
    const r = settle(steps, now, await this.holdsFor(steps));
    const skipped = new Set(r.skipped);
    const changed = r.changed.map((s) => {
      if (!skipped.has(s.id)) return s;
      const run = runOf(s, steps, (x) => x.policy);
      return { ...s, summary: skipSummary(run ? local(run) : local(s), s.policy?.when ?? {}, s.policy?.consumes ?? []) };
    });
    return { changed, skipped: r.skipped };
  }

  private async emitSkipped(goalId: string, ids: readonly string[], at?: number): Promise<void> {
    for (const id of ids) await this.emit({ ...(at !== undefined ? { at } : {}), type: "step.skipped", goal: goalId, step: id, payload: { reason: "when" } });
  }

  /**
   * A goal is done when every step is done, skipped or dropped and one is not the design step. RL-9:
   * a clean-audit goal is never completed by its steps.
   */
  private static goalComplete(goal: Pick<Goal, "sink">, steps: readonly Step[]): boolean {
    if (goal.sink) return false;
    return steps.length > 0 && steps.every((s) => s.state === "done" || s.state === "skipped" || s.state === "dropped") && steps.some((s) => s.kind !== "design");
  }

  private async deciderOf(step: Step, actor: Actor, agent: ReviewUpload["agent"]): Promise<Decider> {
    if (await this.runHeld(step)) return { kind: "agent", key: agent?.key ?? `${repoName(step.repo)}/${local(step)}`, ...(agent?.hash ? { hash: agent.hash } : {}) };
    return { kind: "person", user: actor.userId };
  }

  /** `POST /v1/steps/:id/review`: the review record of the held step's current round. */
  async submitReview(actor: Actor, id: string, b: ReviewUpload): Promise<ReviewResult> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(id);
      const p = step.policy;
      if (!p?.output) throw new HubError(409, `${step.id} has no output: review-record`);
      if (step.state !== "claimed" && step.state !== "paused") throw new HubError(409, `${step.id} is ${step.state}; only a held step takes a review record`);
      // RL-4: a debrief's record is the person's: no admin exception.
      const debrief = isDebrief(p);
      if (step.holderUser !== actor.userId && (debrief || !actor.roles.includes("admin"))) throw new HubError(403, `${step.id} is held by ${step.holderUser}`);
      if (b.sid) this.refuseForeign(await this.callerMachine(actor, b.sid), b.sid);
      const n = (step.rounds?.length ?? 0) + 1;
      if (await this.store.getReview(step.id, n)) throw new HubError(409, `${step.id} round ${n} already has a review record`);

      const goal = await this.goalOr404(step.goal);
      const steps = await this.store.listSteps({ goal: goal.id });
      const raising = isRaising(p);
      const { run } = raising ? { run: step } : await this.runRecordOf(step, steps);
      const lineage = lineageOf(goal, run ?? step);
      const now = this.now();
      const decider = await this.deciderOf(step, actor, b.agent);
      const { undeclaredRules, redactions, agent, sid, escalations: escIn, ...fields } = b;
      const escalations = escIn ?? [];
      const items: StoredReviewItem[] = fields.items.map(({ eh, ...i }) => ({ ...i, fp: fingerprint(i.key), ...(eh ? { eh } : {}) }));
      const fps = uniqueFps(items);
      const first = new Map<string, StoredReviewItem>();
      for (const it of items) if (!first.has(it.fp)) first.set(it.fp, it);

      // Problems: the two record-level ones, then the first failing check of each disposition.
      const problems: string[] = [];
      const ignored: { fingerprint: string; reason: string }[] = [];
      const already: string[] = [];
      const toApply: RecordDisposition[] = [];
      // RL-18: agent dispositions applied because they agree with a person (RL-6 rule 2) are never sampled.
      const agreeing = new Set<string>();
      if (raising && fields.dispositions.length) problems.push(`dispositions need consumes; ${step.id} raises items`);
      // RL-51 REQ-SPL-1: escalations are a stage's.
      if (raising && escalations.length) problems.push(`escalations need consumes; ${step.id} raises items`);
      if (debrief && escalations.length) problems.push(`escalations are for a stage; ${step.id} is a debrief`);
      if (!raising && fields.items.length) problems.push(`${step.id} consumes items; its record may not raise new ones`);
      // RL-10: one fingerprint listed for two repos (absent: the lineage repo) cannot be placed.
      if (raising) {
        for (const fp of fps) {
          const repos = [...new Set(items.filter((i) => i.fp === fp).map((i) => i.repo ?? lineageRepo(lineage)))];
          if (repos.length > 1) problems.push(`item ${fp} is listed for more than one repo (${repos.join(", ")}); put the repo in its key`);
        }
      }
      // RL-31: a stage's caps, the overrule guard of an agent's dispositions, and a suspended decider.
      const stage = !raising && !debrief;
      const capped = stage && (p.may_decide !== undefined || p.max_defer_days !== undefined);
      const today = new Date(now).toISOString().slice(0, 10);
      const suspension = stage && decider.kind === "agent" ? coveredBy(await this.store.listDeciderSuspensions(), decider) : undefined;
      if (!raising) {
        const consumes: readonly ItemState[] = p.consumes ?? [];
        const runFps = debrief ? (await this.debriefSet(step, goal, steps)).fps : (await this.consumedSet(step, goal, steps)).fps;
        const given = new Set<string>();
        for (const d of fields.dispositions) {
          const fp = d.fingerprint;
          let problem: string | undefined;
          const current = runFps.has(fp) && !given.has(fp) ? await this.store.getItem(lineage, fp) : undefined;
          const guard = stage && decider.kind === "agent" && current ? await this.overruleGuard(lineage, current, d) : undefined;
          // RL-9: requires names the fixes an accepted one cannot land before.
          if (d.requires && d.disposition !== "accepted") problem = "requires is only for accepted";
          else if (!p.may_set?.includes(d.disposition)) problem = `${step.id} may not set ${d.disposition} (may_set: ${p.may_set?.join(", ") ?? "none"})`;
          else if (d.disposition === "deferred" && !d.until) problem = "deferred needs until (YYYY-MM-DD)";
          else if (given.has(fp)) problem = "listed twice";
          else if (!runFps.has(fp)) problem = `no item ${fp} in the record of ${run?.id ?? step.id}`;
          else if (capped && current && (problem = stageCapProblem(p, current, d, decider, today, step.id))) {
            // RL-31 REQ-CAP-2 to -4: a capped disposition refuses the record, even one the guard would ignore.
          } else if (guard) ignored.push({ fingerprint: fp, reason: guard });
          else {
            // RL-4: an fp this debrief decided with mesh_dispose is never applied again by its record.
            const session = debrief ? await this.sessionDecision(lineage, fp, step.id, n) : undefined;
            // RL-6: precedence looks at the latest person entry in the goal (an agent's entry after it never counts).
            const person =
              !session && decider.kind === "agent"
                ? (await this.store.listDispositions({ lineage, fp, goal: step.goal })).filter((x) => x.decider.kind === "person").at(-1)
                : undefined;
            if (session) {
              if (session.disposition === d.disposition) already.push(fp);
              else problem = `${fp} was decided in this debrief as ${session.disposition}; list that decision or leave it out`;
            } else if (person?.decider.kind === "person") {
              // RL-6: an agent disposition agreeing with the person is applied while the item's state is consumed.
              const row = await this.store.getItem(lineage, fp);
              if (person.disposition === d.disposition && row && consumes.includes(row.state)) {
                toApply.push(d);
                agreeing.add(fp);
              } else ignored.push({ fingerprint: fp, reason: `decided by ${person.decider.user} in this goal` });
            } else {
              const row = await this.store.getItem(lineage, fp);
              if (!row || !consumes.includes(row.state)) problem = `item ${fp} is ${row?.state ?? "unknown"}; ${step.id} acts on ${consumes.join(", ")}`;
              else toApply.push(d);
            }
          }
          given.add(fp);
          if (problem) problems.push(`disposition of ${fp}: ${problem}`);
        }
        // RL-51 REQ-SPL-1: each escalation names an item of the consumed set, once, with no disposition.
        if (!debrief) {
          const listed = new Set<string>();
          const disposed = new Set(fields.dispositions.map((d) => d.fingerprint));
          for (const e of escalations) {
            const fp = e.fingerprint;
            let problem: string | undefined;
            if (!runFps.has(fp)) problem = `no item ${fp} in the record of ${run?.id ?? step.id}`;
            else if (listed.has(fp)) problem = "listed twice";
            else if (disposed.has(fp)) problem = "it also has a disposition";
            listed.add(fp);
            if (problem) problems.push(`escalation of ${fp}: ${problem}`);
          }
        }
      }
      if (problems.length) throw new HubError(422, `the review record has ${problems.length} problem(s): ${problems.join("; ")}`, problems);
      // RL-31 REQ-SUSP-5: a suspended decider's record is stored and applies nothing.
      if (suspension && decider.kind === "agent") {
        for (const d of toApply) ignored.push({ fingerprint: d.fingerprint, reason: `decider ${decider.key} is suspended` });
        toApply.length = 0;
        agreeing.clear();
      }

      const seenAt = { goal: goal.id, step: step.id, round: n, at: now };
      const states = new Map<string, ItemState>();
      let fold: Fold | undefined;
      let resolved: string[] = [];
      if (raising) {
        // The fold against the lineage's last complete raising record.
        const rows = new Map((await this.store.listItems(lineage)).map((r) => [r.fp, r] as const));
        const base = await this.foldBase(lineage, step.id, n);
        const f = foldItems({ items: [...first.values()], complete: fields.coverage === "complete", previous: base ? uniqueFps(base.record.items) : undefined, rows, today: new Date(now).toISOString().slice(0, 10) });
        for (const it of items) {
          const mark = f.marks.get(it.fp);
          if (mark) it.mark = mark;
        }
        const carried = new Set(f.carried);
        const retargeted: { row: ItemRow; from: string; to: string }[] = [];
        for (const fp of fps) {
          const it = first.get(fp) as StoredReviewItem;
          const row = rows.get(fp);
          const state = f.states.get(fp) ?? "open";
          // RL-10: an item with repo sets the row's; without, the row keeps its own (a retarget survives).
          const next: ItemRow = row
            ? { ...row, state, title: it.title, severity: it.severity, category: it.category, last: seenAt, ...(it.repo !== undefined ? { repo: it.repo } : {}) }
            : {
                lineage,
                fp,
                state,
                rule: it.key.rule,
                ...(it.key.path !== undefined ? { path: it.key.path } : {}),
                ...(it.key.symbol !== undefined ? { symbol: it.key.symbol } : {}),
                title: it.title,
                severity: it.severity,
                category: it.category,
                raisedBy: agent ? { key: agent.key, ...(agent.hash ? { hash: agent.hash } : {}) } : { key: `${repoName(step.repo)}/${local(step)}` },
                first: seenAt,
                last: seenAt,
                ...(it.repo !== undefined ? { repo: it.repo } : {}),
              };
          if (row && targetRepo(row) !== targetRepo(next)) retargeted.push({ row: next, from: targetRepo(row), to: targetRepo(next) });
          if (it.eh) next.eh = it.eh;
          else delete next.eh;
          await this.store.saveItem(next);
          this.itemStateWritten(lineage, "fold");
          states.set(fp, state);
          await this.store.addItemHistory(lineage, fp, { ...seenAt, from: row?.state ?? null, to: state, kind: "fold", mark: f.marks.get(fp) ?? "new", ...(carried.has(fp) ? { carried: true as const } : {}) });
        }
        for (const fp of f.resolved) {
          const row = rows.get(fp);
          if (!row) continue;
          await this.store.saveItem({ ...row, state: "resolved" });
          this.itemStateWritten(lineage, "fold");
          await this.store.addItemHistory(lineage, fp, { ...seenAt, from: row.state, to: "resolved", kind: "fold", mark: "resolved" });
        }
        // RL-10: an item whose target repo changed moves its open finding steps (before the resolved sync).
        if (retargeted.length) await this.foldMove(goal, step, lineage, retargeted, actor.userId, now);
        fold = f.fold;
        resolved = f.resolved;
        // RL-9: resolved findings close their steps; findings raised again note their done steps.
        const again = [...f.marks].filter(([, m]) => m === "repeat" || m === "regression").map(([fp]) => fp);
        await this.syncFold(lineage, step.id, f.resolved, again, now);
      }

      // Dispositions of a consuming record (only when the whole record has no problem).
      const applied: { fp: string; disposition: string; from: ItemState }[] = [];
      const via: DispositionVia = debrief ? "debrief-session" : "stage";
      // RL-10: one index of the lineage's live finding steps for the whole batch.
      const ix = toApply.length ? await this.findingIndex(lineage) : undefined;
      for (const d of toApply) {
        const row = await this.store.getItem(lineage, d.fingerprint);
        if (!row) continue;
        await this.applyDisposition(lineage, row, d, decider, via, seenAt, undefined, ix);
        applied.push({ fp: d.fingerprint, disposition: d.disposition, from: row.state });
        if (debrief) await this.debriefNote(actor, step, sid, `debrief: ${d.disposition} ${d.fingerprint} "${row.title}": ${d.reason}`, now);
      }

      const record: StoredRecord = { ...fields, items };
      const content = Buffer.from(JSON.stringify(record), "utf8");
      const artifact: StoredArtifact = {
        id: this.newArtifactId(now),
        goal: goal.id,
        step: step.id,
        round: n,
        kind: "review",
        mediaType: "application/json",
        bytes: content.length,
        sha256: createHash("sha256").update(content).digest("hex"),
        redactions,
        title: "review record",
        createdAt: now,
        by: actor.userId,
      };
      await this.store.addArtifact(artifact, content);
      const review: StoredReview = {
        goal: goal.id,
        step: step.id,
        round: n,
        lineage,
        raising,
        complete: fields.coverage === "complete",
        record,
        ...(fold ? { fold } : {}),
        artifact: artifact.id,
        undeclaredRules,
        decider,
        by: actor.userId,
        ...(sid ? { sid } : {}),
        at: now,
        ...(escalations.length ? { escalations } : {}),
      };
      if (!(await this.store.addReview(review))) throw new HubError(409, `${step.id} round ${n} already has a review record`);
      await this.emit({
        at: now,
        type: "review.recorded",
        user: actor.userId,
        sid,
        goal: goal.id,
        step: step.id,
        payload: {
          round: n,
          lineage,
          coverage: fields.coverage,
          assessment: fields.assessment,
          items: fps.length,
          artifact: artifact.id,
          ...(fold ? { fold } : {}),
          dispositions: applied.length,
          ignored: ignored.length,
          already: already.length,
          undeclaredRules,
          ...(suspension ? { suspended: true } : {}),
          ...(escalations.length ? { escalations: escalations.length } : {}),
        },
      });
      for (const a of applied) {
        await this.emit({
          at: now,
          type: "item.disposed",
          user: actor.userId,
          goal: goal.id,
          step: step.id,
          payload: { lineage, fp: a.fp, disposition: a.disposition, from: a.from, decider: decider.kind, via, round: n },
        });
      }
      // RL-6: a recorded dismissal may open a calibration goal for the agent that raised the item.
      if (applied.some((a) => a.disposition === "dismissed")) await this.calibrationAfterDismissal(lineage, goal.id, now);
      // RL-18: sample the record's eligible agent decisions for a person's spot check.
      if (decider.kind === "agent" && decider.hash && goal.trial !== true && this.config.spotChecks) {
        const eligible = applied.filter((a) => !agreeing.has(a.fp)).map((a) => ({ fp: a.fp, disposition: a.disposition as Disposition }));
        if (eligible.length) await this.spotCheckSample({ key: decider.key, hash: decider.hash }, lineage, goal.id, step.id, n, now, eligible);
      }
      return {
        review,
        items: fps.map((fp) => {
          const mark = first.get(fp)?.mark;
          return { fp, ...(mark ? { mark } : {}), state: states.get(fp) ?? "open", title: first.get(fp)?.title ?? "" };
        }),
        resolved,
        applied: applied.length,
        ignored,
        already,
      };
    });
  }

  /**
   * Apply one disposition to an item row (state, `dismissedEh`, `until`, `link`) and add its history
   * entry. Returns the stored disposition as a row.
   */
  private async applyDisposition(
    lineage: string,
    row: ItemRow,
    d: Pick<RecordDisposition, "fingerprint" | "disposition" | "reason" | "until" | "link" | "requires">,
    decider: Decider,
    via: DispositionVia,
    seenAt: { goal: string; step: string; round: number; at: number },
    answer?: string,
    ix?: FindingIndex,
    overrules?: OverruleRef,
  ): Promise<DispositionRow> {
    const next: ItemRow = { ...row, state: d.disposition };
    if (d.disposition === "dismissed") {
      if (row.eh) next.dismissedEh = row.eh;
      else delete next.dismissedEh;
    }
    if (d.disposition === "deferred" && d.until) next.until = d.until;
    if (d.disposition === "accepted" && d.link) next.link = d.link;
    await this.store.saveItem(next);
    this.itemStateWritten(lineage, "disposition");
    await this.store.addItemHistory(lineage, d.fingerprint, {
      ...seenAt,
      from: row.state,
      to: d.disposition,
      kind: "disposition",
      disposition: d.disposition,
      reason: d.reason,
      decider,
      via,
      ...(answer !== undefined ? { answer } : {}),
      ...(d.link ? { link: d.link } : {}),
      ...(d.until ? { until: d.until } : {}),
      ...(d.requires?.length ? { requires: d.requires } : {}),
      ...(overrules ? { overrules } : {}),
    });
    // RL-9: a dismissal or deferral drops the item's ready finding steps (held ones get a note).
    await this.syncDisposition(lineage, d.fingerprint, d, decider, seenAt.at, ix);
    return {
      lineage,
      fp: d.fingerprint,
      goal: seenAt.goal,
      step: seenAt.step,
      round: seenAt.round,
      disposition: d.disposition,
      from: row.state,
      reason: d.reason,
      decider,
      via,
      ...(answer !== undefined ? { answer } : {}),
      ...(d.link ? { link: d.link } : {}),
      ...(d.until ? { until: d.until } : {}),
      ...(d.requires?.length ? { requires: d.requires } : {}),
      ...(overrules ? { overrules } : {}),
      at: seenAt.at,
    };
  }

  /** `GET /v1/steps/:id/reviews`: a step's review records by round. */
  async stepReviews(id: string): Promise<{ reviews: StoredReview[] }> {
    return this.store.tx(async () => {
      const step = await this.stepOr404(id);
      return { reviews: (await this.store.listReviews({ step: step.id })).sort((a, b) => a.round - b.round) };
    });
  }

  /**
   * `GET /v1/items?lineage=`: the items of a lineage, most severe first, then first seen, then fp.
   * RL-35: each item carries the evidence and proposal of the record its `last` names (the record that
   * raised it last), as `ReviewItem` has them. The text is untrusted data: the hub passes it through.
   */
  async lineageItems(lineage: string): Promise<{ lineage: string; items: ConsumedItem[] }> {
    return this.store.tx(async () => {
      const rows = await this.store.listItems(lineage);
      const recs = new Map<string, StoredReview | undefined>();
      const items: ConsumedItem[] = [];
      for (const v of (await this.withHistory(lineage, rows)).sort(byItemOrder)) {
        const key = `${v.last.step}#${v.last.round}`;
        if (!recs.has(key)) recs.set(key, await this.store.getReview(v.last.step, v.last.round));
        const rec = recs.get(key);
        const it = rec?.lineage === lineage ? rec.record.items.find((i) => i.fp === v.fp) : undefined;
        items.push({ ...v, evidence: it?.evidence ?? [], ...(it?.proposal !== undefined ? { proposal: it.proposal } : {}) });
      }
      return { lineage, items };
    });
  }

  // ---------- debriefs (RL-4) ----------

  /** The assignee of a debrief step, resolved now (`@owner` → the goal's owner at this moment). */
  private async assigneeOf(step: Step, goal?: Goal): Promise<string> {
    return debriefAssignee(step.policy, (goal ?? (await this.goalOr404(step.goal))).ownerId);
  }

  /** Only a debrief's assignee may hold it (no admin or owner exception). */
  private async refuseNonAssignee(actor: Actor, step: Step, goal?: Goal): Promise<void> {
    if (!isDebrief(step.policy)) return;
    const assignee = await this.assigneeOf(step, goal);
    if (actor.userId !== assignee) throw new HubError(403, `${step.id} is a debrief for ${assignee}; only they can take it`);
  }

  private async debriefOr409(id: string): Promise<Step> {
    const step = await this.stepOr404(id);
    if (!isDebrief(step.policy)) throw new HubError(409, `${step.id} is not a debrief step`);
    return step;
  }

  /**
   * What a debrief step works from: its run, the run's record's lineage, the debrief items (items it
   * may act on now, most severe first, with evidence locations and near-matches) and the run's report.
   */
  private async debriefData(
    step: Step,
    goal: Goal,
    steps: readonly Step[],
  ): Promise<{ run?: Step; record?: StoredReview; lineage?: string; items: DebriefItem[]; report?: { artifact: StoredArtifact; content: string | null } }> {
    const { run, record } = await this.runRecordOf(step, steps);
    if (!run) return { items: [] };
    const lineage = record?.lineage ?? lineageOf(goal, run);
    const report = await this.runReportOf(run);
    const out = { run, ...(record ? { record } : {}), lineage, ...(report ? { report } : {}) };
    // RL-15: the debrief set: the run's record and the items carried from superseded goals.
    const set = await this.debriefSet(step, goal, steps);
    if (!record && !set.fps.size) return { ...out, items: [] };
    const consumes: readonly ItemState[] = step.policy?.consumes ?? DEBRIEF_CONSUMES;
    const rows = (await this.rowsOf(lineage, set.fps)).filter((r) => consumes.includes(r.state)).sort(byItemOrder);
    if (!rows.length) return { ...out, items: [] };
    const all = await this.store.listItems(lineage);
    const items: DebriefItem[] = [];
    for (const v of await this.withHistory(lineage, rows)) {
      const first = record?.record.items.find((i) => i.fp === v.fp) ?? (await this.lastRecordItem(lineage, v));
      // RL-51 REQ-SPL-13: an escalated item of a residual debrief carries its reason.
      const esc = step.residual?.escalated?.find((x) => x.fp === v.fp);
      items.push({
        ...v,
        ...(esc ? { escalation: { reason: esc.reason, step: esc.step } } : {}),
        evidence: (first?.evidence ?? []).map((e) => ({ path: e.path, ...(e.lines ? { lines: e.lines } : {}) })),
        nearMatches: all
          .filter((o) => o.fp !== v.fp && o.rule === v.rule && ((v.path !== undefined && o.path === v.path) || (v.symbol !== undefined && o.symbol === v.symbol && o.path !== v.path)))
          .sort((a, b) => cmp(a.fp, b.fp))
          .map((o) => ({ fp: o.fp, state: o.state, title: o.title, ...(o.symbol !== undefined ? { symbol: o.symbol } : {}) })),
      });
    }
    return { ...out, items };
  }

  /**
   * RL-15: the debrief set of a debrief step: the fps of its run's latest record (none without one)
   * and of its goal slot's `carry` entries for its local id and its run's lineage.
   */
  private async debriefSet(step: Step, goal: Goal, steps: readonly Step[]): Promise<{ lineage?: string; record?: StoredReview; fps: Set<string> }> {
    const { run, record } = await this.runRecordOf(step, steps);
    if (!run) return { fps: new Set() };
    // RL-51 REQ-SPL-9: a residual debrief's set is the items left at the split.
    if (step.residual) return { lineage: step.residual.lineage, ...(record ? { record } : {}), fps: new Set(step.residual.fps) };
    const lineage = record?.lineage ?? lineageOf(goal, run);
    const fps = new Set(record ? uniqueFps(record.record.items) : []);
    const pulse = goal.refs?.pulse;
    const slotId = goal.refs?.slot;
    if (pulse !== undefined && slotId !== undefined) {
      const slot = await this.store.getSlot(pulse, slotId);
      for (const c of slot?.carry ?? []) if (c.step === local(step) && c.lineage === lineage) for (const fp of c.fps) fps.add(fp);
    }
    return { lineage, ...(record ? { record } : {}), fps };
  }

  /** The item rows of `fps` in a lineage (missing ones left out). */
  private async rowsOf(lineage: string, fps: Iterable<string>): Promise<ItemRow[]> {
    const rows: ItemRow[] = [];
    for (const fp of fps) {
      const row = await this.store.getItem(lineage, fp);
      if (row) rows.push(row);
    }
    return rows;
  }

  /** RL-15: the first item with a row's fp in the review record its `last` names (a carried item's evidence). */
  private async lastRecordItem(lineage: string, row: ItemRow): Promise<StoredReviewItem | undefined> {
    const rec = await this.store.getReview(row.last.step, row.last.round);
    return rec?.lineage === lineage ? rec.record.items.find((i) => i.fp === row.fp) : undefined;
  }

  /** The run step's `report` artifact uploaded last in its highest round that has one. */
  private async runReportOf(run: Step): Promise<{ artifact: StoredArtifact; content: string | null } | undefined> {
    const reports = (await this.store.listArtifacts({ step: run.id })).filter((a) => a.kind === "report");
    if (!reports.length) return undefined;
    const top = Math.max(...reports.map((a) => a.round));
    const a = reports.filter((x) => x.round === top).at(-1) as StoredArtifact;
    const got = await this.store.getArtifact(a.id);
    return { artifact: got?.artifact ?? a, content: got?.content ? got.content.toString("utf8") : null };
  }

  /** The latest debrief disposition of `fp` by this step in round `n` (whatever happened since). */
  private async sessionDecision(lineage: string, fp: string, stepId: string, n: number): Promise<DispositionRow | undefined> {
    return (await this.store.listDispositions({ lineage, fp, step: stepId })).filter((d) => DEBRIEF_VIAS.has(d.via) && d.round === n).at(-1);
  }

  /**
   * A debrief disposition is revertable while it is the latest history entry of its item. Only the
   * last disposition row of an item is ever a candidate, so two equal rows are never both revertable.
   */
  private async isRevertable(d: DispositionRow, laterRows: readonly DispositionRow[] = []): Promise<boolean> {
    if (!DEBRIEF_VIAS.has(d.via)) return false;
    if (laterRows.some((o) => o.lineage === d.lineage && o.fp === d.fp)) return false;
    const last = (await this.store.itemHistory(d.lineage, d.fp)).at(-1);
    return (
      last?.kind === "disposition" &&
      last.via === d.via &&
      last.step === d.step &&
      last.round === d.round &&
      last.at === d.at &&
      last.disposition === d.disposition &&
      last.from === d.from
    );
  }

  /** Debrief dispositions as the lists show them (each with its item's title and whether it is revertable). */
  private async decidedViews(rows: readonly DispositionRow[]): Promise<DecidedView[]> {
    const out: DecidedView[] = [];
    for (let i = 0; i < rows.length; i++) {
      const d = rows[i] as DispositionRow;
      out.push({ ...d, title: (await this.store.getItem(d.lineage, d.fp))?.title ?? "", revertable: await this.isRevertable(d, rows.slice(i + 1)) });
    }
    return out;
  }

  /** A note on the step (as `POST /v1/steps/:id/note`), with its `step.noted` event. */
  private async debriefNote(actor: Actor, step: Step, sid: string | undefined, text: string, at: number): Promise<Note> {
    const note = await this.store.addNote({ step: step.id, user: actor.userId, ...(sid ? { sid } : {}), text, at });
    await this.emit({ at, type: "step.noted", user: actor.userId, sid, goal: step.goal, step: step.id });
    return note;
  }

  /** `POST /v1/steps/:id/read`: the assignee marks the pre-read as read. */
  async readStep(actor: Actor, id: string): Promise<{ read: { user: string; at: number; round: number } }> {
    return await this.goalTx(async () => {
      const step = await this.debriefOr409(id);
      await this.refuseNonAssignee(actor, step);
      if (step.state !== "ready" && step.state !== "claimed" && step.state !== "paused") throw new HubError(409, `${step.id} is ${step.state}`);
      const now = this.now();
      const read = { user: actor.userId, at: now, round: (step.rounds?.length ?? 0) + 1 };
      await this.saveStepFrom({ ...step, read, updatedAt: now }, step);
      await this.emit({ at: now, type: "step.read", user: actor.userId, goal: step.goal, step: step.id, payload: { round: read.round } });
      return { read };
    });
  }

  /** `GET /v1/steps/:id/debrief`: the pre-read and the decisions of a debrief step. */
  async debriefView(id: string): Promise<DebriefView> {
    return this.store.tx(async () => {
      const step = await this.debriefOr409(id);
      const goal = await this.goalOr404(step.goal);
      const steps = await this.store.listSteps({ goal: goal.id });
      const d = await this.debriefData(step, goal, steps);
      const decided = await this.decidedViews((await this.store.listDispositions({ step: step.id })).filter((x) => DEBRIEF_VIAS.has(x.via)));
      return {
        step: step.id,
        goal: goal.id,
        title: step.title,
        repo: step.repo,
        state: step.state,
        assignee: await this.assigneeOf(step, goal),
        ...(d.run ? { run: d.run.id, lineage: d.lineage } : {}),
        ...(d.report ? { report: d.report } : {}),
        items: d.items,
        decided,
        ...(step.read ? { read: step.read } : {}),
        ...(step.residual ? { residualOf: step.residual.of } : {}),
        ...(step.split ? { split: step.split } : {}),
      };
    });
  }

  /** `GET /v1/debriefs`: the caller's open debriefs and their revertable decisions of the last 7 days. */
  async debriefs(actor: Actor): Promise<DebriefList> {
    return this.store.tx(async () => {
      const goals = new Map<string, Goal | undefined>();
      const goalOf = async (id: string): Promise<Goal | undefined> => {
        if (!goals.has(id)) goals.set(id, await this.store.getGoal(id));
        return goals.get(id);
      };
      const mine: Step[] = [];
      for (const state of ["ready", "claimed", "paused"] as const) {
        for (const s of await this.store.listSteps({ state })) {
          if (!isDebrief(s.policy)) continue;
          const g = await goalOf(s.goal);
          if (g && debriefAssignee(s.policy, g.ownerId) === actor.userId) mine.push(s);
        }
      }
      mine.sort((a, b) => cmp(a.id, b.id));
      const debriefs: DebriefSummary[] = [];
      const now = this.now();
      // RL-62: one plan read per goal and one pulse read per pulse in this call.
      const plans = new Map<string, Promise<Plan[]>>();
      const pulses = new Map<string, Promise<string | undefined>>();
      const plansOf = (id: string): Promise<Plan[]> => {
        if (!plans.has(id)) plans.set(id, this.store.listPlans(id));
        return plans.get(id) as Promise<Plan[]>;
      };
      const pulseTitleOf = (id: string): Promise<string | undefined> => {
        // A title the hub made up at create (`<preset> on <repo>`) is not a title: it would only repeat the preset and repo.
        if (!pulses.has(id)) pulses.set(id, this.store.getPulse(id).then((p) => (p && p.title !== `${p.preset.name} on ${repoName(typeof p.params.repo === "string" ? p.params.repo : "repo")}` ? p.title : undefined)));
        return pulses.get(id) as Promise<string | undefined>;
      };
      for (const s of mine) {
        const g = (await goalOf(s.goal)) as Goal;
        const steps = await this.store.listSteps({ goal: g.id });
        const d = await this.debriefData(s, g, steps);
        // RL-62 REQ-62-19: where it came from, what it holds and when it is due.
        const pulse = g.refs?.pulse;
        const pulseTitle = pulse !== undefined ? await pulseTitleOf(pulse) : undefined;
        const agent = debriefAgent(d.run, d.record);
        const source: DebriefSource = {
          kind: s.residual ? "residual" : pulse !== undefined ? "pulse" : "goal",
          ...(pulse !== undefined ? { pulse } : {}),
          ...(pulseTitle ? { pulseTitle } : {}),
          ...(g.preset?.name ? { preset: g.preset.name } : {}),
          ...(agent ? { agent } : {}),
          ...(g.refs?.slot !== undefined ? { slot: g.refs.slot } : {}),
        };
        const severity: Partial<Record<Severity, number>> = {};
        for (const i of d.items) severity[i.severity] = (severity[i.severity] ?? 0) + 1;
        // The items come in item order (worst severity first, then oldest).
        const top: DebriefTopItem[] = d.items.slice(0, 3).map((i) => ({ severity: i.severity, title: i.title }));
        const sla = s.policy?.mode === "debrief" && s.policy.sla !== undefined ? slaState(s, new Map(steps.map((x) => [x.id, x] as const)), await plansOf(g.id), now) : undefined;
        debriefs.push({
          step: s.id,
          goal: s.goal,
          title: s.title,
          repo: s.repo,
          state: s.state,
          items: d.items.length,
          read: s.read?.round === (s.rounds?.length ?? 0) + 1,
          // RL-60: when its round began (else its last change), so the TUI can fold old debriefs.
          at: s.roundStartedAt ?? s.updatedAt,
          ...(s.residual ? { residualOf: s.residual.of } : {}),
          source,
          goalTitle: g.title,
          severity,
          top,
          round: (s.rounds?.length ?? 0) + 1,
          ...(sla ? { dueAt: sla.dueAt } : {}),
        });
      }
      const since = this.now() - 7 * DAY_MS;
      const ids = (await this.store.listSteps({ updatedSince: since })).filter((s) => isDebrief(s.policy)).map((s) => s.id);
      const rows = (await this.store.listDispositions({ steps: ids, since })).filter((d) => DEBRIEF_PERSON_VIAS.has(d.via));
      const decided: DecidedView[] = [];
      for (let i = 0; i < rows.length; i++) {
        const d = rows[i] as DispositionRow;
        if (d.decider.kind !== "person" || d.decider.user !== actor.userId) continue;
        if (!(await this.isRevertable(d, rows.slice(i + 1)))) continue;
        decided.push({ ...d, title: (await this.store.getItem(d.lineage, d.fp))?.title ?? "", revertable: true });
      }
      decided.reverse();
      decided.sort((a, b) => b.at - a.at);
      return { debriefs, decided };
    });
  }

  /** `POST /v1/steps/:id/dispositions`: one decision of the person in a held debrief. */
  async disposeStep(actor: Actor, id: string, b: DisposeRequest): Promise<DisposeResult> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(id);
      const p = step.policy;
      if (!isDebrief(p)) throw new HubError(409, `${step.id} is not a debrief step; a stage records its dispositions in its review record (mesh_review)`);
      if (step.state !== "claimed" && step.state !== "paused") throw new HubError(409, `${step.id} is ${step.state}; only a held debrief takes dispositions`);
      if (step.holderUser !== actor.userId) throw new HubError(403, `${step.id} is held by ${step.holderUser}`);
      if (b.sid) this.refuseForeign(await this.callerMachine(actor, b.sid), b.sid);
      if (b.requires && b.disposition !== "accepted") throw new HubError(422, "requires is only for accepted");
      const n = (step.rounds?.length ?? 0) + 1;
      if (await this.store.getReview(step.id, n)) throw new HubError(409, `${step.id} round ${n} already has a review record`);
      const goal = await this.goalOr404(step.goal);
      const steps = await this.store.listSteps({ goal: goal.id });
      const { run, record } = await this.runRecordOf(step, steps);
      const lineage = record?.lineage ?? lineageOf(goal, run ?? step);
      const consumes: readonly ItemState[] = p?.consumes ?? DEBRIEF_CONSUMES;
      const fp = b.fingerprint;
      const runFps = (await this.debriefSet(step, goal, steps)).fps;
      let problem: string | undefined;
      let row: ItemRow | undefined;
      if (!p?.may_set?.includes(b.disposition)) problem = `${step.id} may not set ${b.disposition} (may_set: ${p?.may_set?.join(", ") ?? "none"})`;
      else if (b.disposition === "deferred" && !b.until) problem = "deferred needs until (YYYY-MM-DD)";
      else if (!runFps.has(fp)) problem = `no item ${fp} in the record of ${run?.id ?? step.id}`;
      else {
        row = await this.store.getItem(lineage, fp);
        // A change of mind: the item's latest disposition is this step's in this round.
        const latest = (await this.store.listDispositions({ lineage, fp })).at(-1);
        const own = latest !== undefined && latest.step === step.id && latest.round === n && DEBRIEF_VIAS.has(latest.via);
        if (!row || (!consumes.includes(row.state) && !own)) problem = `item ${fp} is ${row?.state ?? "unknown"}; ${step.id} acts on ${consumes.join(", ")}`;
      }
      if (problem || !row) throw new HubError(422, problem ?? `no item ${fp}`);
      const now = this.now();
      const seenAt = { goal: goal.id, step: step.id, round: n, at: now };
      const disposition = await this.applyDisposition(lineage, row, b, { kind: "person", user: actor.userId }, "debrief-session", seenAt, b.answer);
      const note = await this.debriefNote(actor, step, b.sid, `debrief: ${b.disposition} ${fp} "${row.title}": ${b.reason}`, now);
      await this.emit({
        at: now,
        type: "item.disposed",
        user: actor.userId,
        goal: goal.id,
        step: step.id,
        payload: { lineage, fp, disposition: b.disposition, from: row.state, decider: "person", via: "debrief-session", round: n },
      });
      if (b.disposition === "dismissed") await this.calibrationAfterDismissal(lineage, goal.id, now);
      await this.saveStepFrom({ ...step, updatedAt: now }, step);
      const after = await this.debriefData(step, goal, steps);
      const saved = (await this.store.getItem(lineage, fp)) as ItemRow;
      const [item] = await this.withHistory(lineage, [saved]);
      return { disposition, item: item as ItemView, left: after.items.length, note };
    });
  }

  /**
   * RL-31 REQ-OVR-6: the `ignored` reason of an agent's stage disposition of an item whose latest
   * deciding entry is a person's overrule and whose state is still the overrule's, or undefined. An
   * agreeing disposition that adds a link the row does not hold (a filer) is not ignored.
   */
  private async overruleGuard(lineage: string, row: ItemRow, d: Pick<RecordDisposition, "disposition" | "link">): Promise<string | undefined> {
    const last = (await this.store.itemHistory(lineage, row.fp)).filter(isDeciding).at(-1);
    if (last?.kind !== "disposition" || last.via !== "overrule" || last.decider.kind !== "person" || row.state !== last.disposition) return undefined;
    if (d.disposition === last.disposition && d.link !== undefined && d.link !== row.link) return undefined;
    return `overruled by ${last.decider.user}`;
  }

  /** RL-31: a stage's deciding stage decision of `fp` (its last agent `stage` disposition that changed the item), or undefined. */
  private async decidingStageDecision(stepId: string, fp: string): Promise<DispositionRow | undefined> {
    return (await this.store.listDispositions({ step: stepId, fp })).filter((x) => isStageDecision(x) && x.disposition !== x.from).at(-1);
  }

  /** RL-31: is `d` still the item's latest deciding entry, with the item in `d`'s state? */
  private async standing(d: DispositionRow, row: ItemRow | undefined): Promise<boolean> {
    if (!row || row.state !== d.disposition) return false;
    const last = (await this.store.itemHistory(d.lineage, d.fp)).filter(isDeciding).at(-1);
    return last?.kind === "disposition" && last.via === "stage" && last.step === d.step && last.round === d.round && last.at === d.at && references({ key: d.decider.kind === "agent" ? d.decider.key : "", ...(d.decider.kind === "agent" && d.decider.hash ? { hash: d.decider.hash } : {}), disposition: d.disposition, round: d.round, at: d.at }, last);
  }

  /** RL-31: who may overrule a stage decision in `goal`: its owner, the assignee of any of its debrief steps, or an admin. */
  private async isOverruler(actor: Actor, goal: Goal): Promise<boolean> {
    if (actor.userId === goal.ownerId || actor.roles.includes("admin")) return true;
    return (await this.store.listSteps({ goal: goal.id })).some((s) => isDebrief(s.policy) && debriefAssignee(s.policy, goal.ownerId) === actor.userId);
  }

  /** RL-31 `POST /v1/steps/:id/dispositions/overrule`: a person changes a stage decision. */
  async overruleDisposition(actor: Actor, id: string, b: OverruleRequest): Promise<OverruleResult> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(id, true);
      if (!isStage(step.policy) && !decidesRemote(step.policy)) throw refuse(409, "not-a-stage", `${step.id} is not a stage (a consuming step that is not a debrief, or a decides_for step)`);
      const goal = await this.goalOr404(step.goal);
      if (!(await this.isOverruler(actor, goal)) && !(await this.isRemoteOverruler(actor, step))) throw refuse(403, "not-overruler", `only the owner of ${goal.id}, the assignee of its review or an admin overrules a decision of ${step.id}`);
      const fp = b.fingerprint;
      const d = await this.decidingStageDecision(step.id, fp);
      if (!d || d.decider.kind !== "agent") throw refuse(404, "no-stage-decision", `${step.id} has no decision of ${fp} to overrule`);
      const row = await this.store.getItem(d.lineage, fp);
      if (!row || !(await this.standing(d, row))) throw refuse(409, "overrule-stale", `${fp} changed after ${step.id} decided it (it is ${row?.state ?? "unknown"} now); nothing to overrule`);
      const now = this.now();
      const today = new Date(now).toISOString().slice(0, 10);
      const problems: string[] = [];
      if (b.disposition === d.disposition) problems.push(`${fp}: ${step.id} already set ${d.disposition}; pick another disposition`);
      if (b.disposition === undefined && d.from === "open") problems.push(`${fp}: the state before ${step.id} decided it is open, which is not a disposition; pick one (confirmed)`);
      const result = (b.disposition ?? d.from) as Disposition;
      if (result === "deferred" && !b.until) problems.push(`${fp}: deferred needs until (YYYY-MM-DD)`);
      if (b.until !== undefined && b.until <= today) problems.push(`${fp}: until ${b.until} is not later than ${today}`);
      if (b.requires && result !== "accepted") problems.push(`${fp}: requires is only for accepted`);
      if (problems.length) {
        const e = refuse(422, "overrule-invalid", `the overrule of ${fp} has ${problems.length} problem(s): ${problems.join("; ")}`);
        e.problems = problems;
        throw e;
      }
      const overrules = { key: d.decider.key, ...(d.decider.hash ? { hash: d.decider.hash } : {}), disposition: d.disposition, round: d.round, at: d.at };
      const person: Decider = { kind: "person", user: actor.userId };
      const seenAt = { goal: goal.id, step: step.id, round: d.round, at: now };
      const disposition = await this.applyDisposition(
        d.lineage,
        row,
        { fingerprint: fp, disposition: result, reason: b.reason, ...(b.until ? { until: b.until } : {}), ...(b.requires ? { requires: b.requires } : {}) },
        person,
        "overrule",
        seenAt,
        undefined,
        undefined,
        overrules,
      );
      // REQ-OVR-4 step 2: an accepted stage decision set back to confirmed drops the item's finding steps.
      if (d.disposition === "accepted" && result === "confirmed") {
        for (const { goal: g, step: s } of await this.findingStepsOf(d.lineage, fp)) {
          const text = `overruled by ${actor.userId}: ${b.reason}`;
          if (s.state === "ready" || s.state === "blocked") await this.closeFinding(g, s, { state: "dropped", summary: text, by: actor.userId, reason: "overruled" }, now);
          else if (HELD_OR_FAILED.has(s.state)) await this.noteFinding(s, text, actor.userId, now);
        }
      }
      const note = await this.store.addNote({ step: step.id, user: actor.userId, text: `overrule: ${result} ${fp} "${row.title}" (was ${d.disposition} by ${d.decider.key}): ${b.reason}`, at: now });
      await this.emit({ at: now, type: "step.noted", user: actor.userId, goal: goal.id, step: step.id, ...(actor.via ? { payload: viaOf(actor) } : {}) });
      const service = actor.via ? { service: actor.via } : {};
      await this.emit({
        at: now,
        type: "item.disposed",
        user: actor.userId,
        goal: goal.id,
        step: step.id,
        payload: { lineage: d.lineage, fp, disposition: result, from: row.state, decider: "person", via: "overrule", round: d.round, ...service },
      });
      const { disposition: _was, ...ref } = overrules;
      await this.emit({ at: now, type: "item.overruled", user: actor.userId, goal: goal.id, step: step.id, payload: { lineage: d.lineage, fp, from: d.disposition, to: result, overruled: ref, ...service } });
      if (result === "dismissed") await this.calibrationAfterDismissal(d.lineage, goal.id, now);
      const suspended = goal.trial === true ? undefined : await this.overruleShareRule(d.decider, now);
      const saved = (await this.store.getItem(d.lineage, fp)) as ItemRow;
      const [item] = await this.withHistory(d.lineage, [saved]);
      return { item: item as ItemView, overruled: d, disposition, note, ...(suspended ? { suspended } : {}) };
    });
  }

  /** RL-34: an overruler of the goal whose debrief a `decides_for` step decides for. */
  private async isRemoteOverruler(actor: Actor, step: Step): Promise<boolean> {
    const review = step.policy?.decides_for;
    const goal = review === undefined ? undefined : await this.store.getGoal(review.slice(0, review.indexOf(".")));
    return goal !== undefined && (await this.isOverruler(actor, goal));
  }

  /**
   * RL-34 `POST /v1/steps/:id/stage-decisions`: the held headless step whose plan names `review`
   * (`decides_for`), a debrief of another goal, decides open items of that debrief. Each is a stage
   * decision of the run's agent, recorded in this step's goal and round, under this step's `may_set`
   * and caps. All or nothing.
   */
  async stageDecide(actor: Actor, id: string, b: StageDecideRequest): Promise<StageDecideResult> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(id, true);
      const p = step.policy;
      if (step.state !== "claimed" && step.state !== "paused") throw refuse(409, "not-held", `${step.id} is ${step.state}; only a held step decides`);
      if (step.holderUser !== actor.userId) throw refuse(403, "not-holder", `${step.id} is held by ${step.holderUser}`);
      if (b.sid) this.refuseForeign(await this.callerMachine(actor, b.sid), b.sid);
      if (p?.decides_for !== b.review) throw refuse(403, "not-named", `the plan of ${step.id} does not name ${b.review} (decides_for: ${p?.decides_for ?? "none"})`);
      const review = await this.store.getStep(b.review);
      if (!review) throw refuse(404, "no-review", `no step ${b.review}`);
      if (!isDebrief(review.policy) || review.goal === step.goal) throw refuse(409, "not-a-review", `${review.id} is not a debrief step of another goal`);
      const goal = await this.goalOr404(step.goal);
      const reviewGoal = await this.goalOr404(review.goal);
      const assignee = debriefAssignee(review.policy, reviewGoal.ownerId);
      if (actor.userId !== goal.ownerId) throw refuse(403, "not-reviewer", `only the owner of ${goal.id} (${goal.ownerId}) decides for ${review.id} through ${step.id}`);
      if (goal.ownerId !== reviewGoal.ownerId && goal.ownerId !== assignee)
        throw refuse(403, "not-reviewer", `the owner of ${goal.id} (${goal.ownerId}) is neither the owner of ${reviewGoal.id} nor the assignee of ${review.id}`);
      const decider = await this.deciderOf(step, actor, b.agent);
      if (decider.kind === "agent" && coveredBy(await this.store.listDeciderSuspensions(), decider)) throw refuse(409, "decider-suspended", `decider ${decider.key} is suspended`);

      const set = await this.debriefSet(review, reviewGoal, await this.store.listSteps({ goal: reviewGoal.id }));
      const lineage = set.lineage ?? lineageOf(reviewGoal, review);
      const consumes: readonly ItemState[] = review.policy?.consumes ?? DEBRIEF_CONSUMES;
      const now = this.now();
      const today = new Date(now).toISOString().slice(0, 10);
      const n = (step.rounds?.length ?? 0) + 1;
      const problems: string[] = [];
      const rows = new Map<string, ItemRow>();
      const given = new Set<string>();
      for (const d of b.dispositions) {
        const fp = d.fingerprint;
        const row = set.fps.has(fp) ? await this.store.getItem(lineage, fp) : undefined;
        let problem: string | undefined;
        if (d.requires && d.disposition !== "accepted") problem = "requires is only for accepted";
        else if (!p.may_set?.includes(d.disposition)) problem = `${step.id} may not set ${d.disposition} (may_set: ${p.may_set?.join(", ") ?? "none"})`;
        else if (d.disposition === "deferred" && !d.until) problem = "deferred needs until (YYYY-MM-DD)";
        else if (given.has(fp)) problem = "listed twice";
        else if (!row) problem = `no item ${fp} in the review of ${review.id}`;
        else if (!consumes.includes(row.state)) problem = `item ${fp} is ${row.state}; ${review.id} acts on ${consumes.join(", ")}`;
        else problem = stageCapProblem(p, row, d, decider, today, step.id) ?? (await this.personDecided(lineage, row, [goal.id, reviewGoal.id]));
        if (row && !given.has(fp)) rows.set(fp, row);
        given.add(fp);
        if (problem) problems.push(`disposition of ${fp}: ${problem}`);
      }
      if (problems.length) {
        const e = refuse(422, "stage-decide-invalid", `the decisions have ${problems.length} problem(s): ${problems.join("; ")}`);
        e.problems = problems;
        throw e;
      }

      const seenAt = { goal: goal.id, step: step.id, round: n, at: now };
      const ix = await this.findingIndex(lineage);
      const applied: StageDecideResult["applied"] = [];
      for (const d of b.dispositions) {
        const row = rows.get(d.fingerprint) as ItemRow;
        await this.applyDisposition(lineage, row, d, decider, "stage", seenAt, undefined, ix);
        applied.push({ fp: d.fingerprint, disposition: d.disposition, from: row.state });
      }
      for (const a of applied) {
        await this.emit({
          at: now,
          type: "item.disposed",
          user: actor.userId,
          goal: goal.id,
          step: step.id,
          payload: { lineage, fp: a.fp, disposition: a.disposition, from: a.from, decider: decider.kind, via: "stage", round: n, review: review.id },
        });
      }
      if (applied.some((a) => a.disposition === "dismissed")) await this.calibrationAfterDismissal(lineage, goal.id, now);
      if (decider.kind === "agent" && decider.hash && goal.trial !== true && this.config.spotChecks) await this.spotCheckSample({ key: decider.key, hash: decider.hash }, lineage, goal.id, step.id, n, now, applied);
      return { step: step.id, review: review.id, round: n, lineage, applied };
    });
  }

  /**
   * RL-34: `decided by <user>` when a person decided the item in one of `goals` (a disposition or a
   * revert), or the item's latest deciding entry is a person's overrule (any goal); else undefined.
   */
  private async personDecided(lineage: string, row: ItemRow, goals: readonly string[]): Promise<string | undefined> {
    const history = await this.store.itemHistory(lineage, row.fp);
    const person = history.filter((h) => (h.kind === "disposition" || h.kind === "revert") && h.decider.kind === "person" && goals.includes(h.goal)).at(-1);
    if (person && (person.kind === "disposition" || person.kind === "revert") && person.decider.kind === "person") return `decided by ${person.decider.user}`;
    const over = await this.overruleGuard(lineage, row, { disposition: row.state as Disposition });
    return over === undefined ? undefined : `decided by ${over.slice("overruled by ".length)}`;
  }

  /** RL-31 `GET /v1/steps/:id/stage-decisions`: a stage's decisions, every round, with the item and whether a person may overrule each. */
  async stageDecisions(id: string): Promise<StageDecisions> {
    return this.store.tx(async () => {
      const step = await this.stepOr404(id, true);
      if (!isStage(step.policy) && !decidesRemote(step.policy)) throw refuse(409, "not-a-stage", `${step.id} is not a stage (a consuming step that is not a debrief, or a decides_for step)`);
      const rows = (await this.store.listDispositions({ step: step.id })).filter(isStageDecision);
      const decisions: StageDecisionView[] = [];
      for (const r of rows) {
        const item = await this.store.getItem(r.lineage, r.fp);
        if (!item) continue;
        const history = await this.store.itemHistory(r.lineage, r.fp);
        const last = await this.decidingStageDecision(step.id, r.fp);
        const mine = last !== undefined && last.at === r.at && last.round === r.round && r.disposition !== r.from;
        const over = history.find((h) => h.kind === "disposition" && h.overrules !== undefined && references(h.overrules, r));
        decisions.push({
          ...r,
          title: item.title,
          severity: item.severity,
          state: item.state,
          overrulable: mine && (await this.standing(r, item)),
          ...(over?.kind === "disposition" && over.decider.kind === "person" ? { overruledBy: { user: over.decider.user, at: over.at, disposition: over.disposition } } : {}),
        });
      }
      return { step: step.id, decisions };
    });
  }

  // ---------- decider suspension (RL-31) ----------

  /**
   * RL-31 REQ-SUSP-6 (inside the overrule's transaction): when the overruled decider ref has a hash,
   * no suspension covers it and its overrule share reaches the configured rule, record a rule
   * suspension and emit `decider.suspended`. Returns the suspension made, if any.
   */
  private async overruleShareRule(decider: { key: string; hash?: string | undefined }, now: number): Promise<DeciderSuspension | undefined> {
    const rule = this.config.deciderSuspend;
    if (!rule || !decider.hash) return undefined;
    if (coveredBy(await this.store.listDeciderSuspensions(), decider)) return undefined;
    const trial = new Set((await this.store.listGoals()).filter((g) => g.trial === true).map((g) => g.id));
    const rows = (await this.store.listDispositions({ since: now - rule.windowMs })).filter((r) => !trial.has(r.goal));
    const history = new Map<string, ItemHistoryEntry[]>();
    for (const r of rows) {
      const k = `${r.lineage}\n${r.fp}`;
      if (!history.has(k)) history.set(k, await this.store.itemHistory(r.lineage, r.fp));
    }
    const share = overruleShare(rows, (l, fp) => history.get(`${l}\n${fp}`) ?? [], decider, now - rule.windowMs);
    if (share.decisions < rule.minDecisions || share.overruled / share.decisions < rule.share) return undefined;
    const windowDays = Math.round(rule.windowMs / 86_400_000);
    const suspension: DeciderSuspension = {
      key: decider.key,
      hash: decider.hash,
      by: { kind: "rule", decisions: share.decisions, overruled: share.overruled, windowDays },
      reason: `overruled ${share.overruled} of ${share.decisions} decisions in ${windowDays} days`,
      at: now,
    };
    await this.store.saveDeciderSuspension(suspension);
    await this.emit({ at: now, type: "decider.suspended", payload: { key: decider.key, hash: decider.hash, by: "rule", reason: suspension.reason, decisions: share.decisions, overruled: share.overruled, windowDays } });
    return suspension;
  }

  /** RL-31 `POST /v1/deciders/suspend`: any member takes decision rights from an agent key (or one hash of it). */
  async suspendDecider(actor: Actor, b: DeciderRequest): Promise<{ suspension: DeciderSuspension }> {
    return await this.goalTx(async () => {
      const existing = (await this.store.listDeciderSuspensions()).find((x) => x.key === b.key && x.hash === b.hash);
      if (existing) throw refuse(409, "already-suspended", `${b.key}${b.hash ? ` ${b.hash.slice(0, 12)}` : ""} is already suspended (${existing.reason})`);
      const now = this.now();
      const suspension: DeciderSuspension = { key: b.key, ...(b.hash ? { hash: b.hash } : {}), by: { kind: "person", user: actor.userId }, reason: b.reason, at: now, ...viaOf(actor) };
      await this.store.saveDeciderSuspension(suspension);
      await this.emit({ at: now, type: "decider.suspended", user: actor.userId, payload: { key: b.key, ...(b.hash ? { hash: b.hash } : {}), by: "person", reason: b.reason, ...viaOf(actor) } });
      return { suspension };
    });
  }

  /** RL-31 `POST /v1/deciders/lift`: an admin, an approver, or the person who made a person suspension lifts it. */
  async liftDecider(actor: Actor, b: DeciderRequest): Promise<{ lifted: DeciderSuspension }> {
    return await this.goalTx(async () => {
      const existing = (await this.store.listDeciderSuspensions()).find((x) => x.key === b.key && x.hash === b.hash);
      if (!existing) throw refuse(404, "not-suspended", `${b.key}${b.hash ? ` ${b.hash.slice(0, 12)}` : ""} is not suspended`);
      const elevated = actor.roles.includes("admin") || actor.roles.includes("approver");
      const own = existing.by.kind === "person" && existing.by.user === actor.userId;
      if (!elevated && !own) throw refuse(403, "not-lifter", existing.by.kind === "rule" ? "only an admin or an approver lifts a suspension made by the rule" : `only ${existing.by.user}, an admin or an approver lifts this suspension`);
      const now = this.now();
      await this.store.deleteDeciderSuspension(b.key, b.hash);
      await this.emit({ at: now, type: "decider.lifted", user: actor.userId, payload: { key: b.key, ...(b.hash ? { hash: b.hash } : {}), reason: b.reason, ...viaOf(actor) } });
      return { lifted: existing };
    });
  }

  /** RL-31 `GET /v1/deciders`: the active suspensions and the overrule-share rule. */
  async deciders(): Promise<DeciderList> {
    const r = this.config.deciderSuspend;
    return { suspensions: await this.store.listDeciderSuspensions(), rule: r ? { share: r.share, windowDays: Math.round(r.windowMs / 86_400_000), minDecisions: r.minDecisions } : null };
  }

  /** `POST /v1/steps/:id/dispositions/revert`: undo a debrief decision while it is the item's latest change. */
  async revertDisposition(actor: Actor, id: string, b: RevertRequest): Promise<RevertResult> {
    return await this.goalTx(async () => {
      const step = await this.debriefOr409(id);
      const fp = b.fingerprint;
      const d = (await this.store.listDispositions({ step: step.id, fp })).filter((x) => DEBRIEF_VIAS.has(x.via)).at(-1);
      if (!d) throw new HubError(404, `${step.id} has no debrief disposition of ${fp}`);
      const goal = await this.goalOr404(step.goal);
      // RL-15: the debrief's assignee may revert too (an auto-accept has no person decider).
      const names = [...new Set([...(d.decider.kind === "person" ? [d.decider.user] : []), await this.assigneeOf(step, goal)])];
      if (!names.includes(actor.userId) && actor.userId !== goal.ownerId && !actor.roles.includes("admin")) throw new HubError(403, `only ${names.join(", ")}, the goal owner or an admin can revert this`);
      if (!(await this.isRevertable(d))) throw new HubError(409, `${fp} changed after the debrief decided it; nothing to revert`);
      const row = await this.store.getItem(d.lineage, fp);
      if (!row) throw new HubError(409, `${fp} changed after the debrief decided it; nothing to revert`);
      const now = this.now();
      const to = d.from;
      const next: ItemRow = { ...row, state: to };
      if (to === "dismissed" && row.eh) next.dismissedEh = row.eh;
      else delete next.dismissedEh;
      if (to !== "deferred") delete next.until;
      await this.store.saveItem(next);
      this.itemStateWritten(d.lineage, "revert");
      await this.store.addItemHistory(d.lineage, fp, {
        at: now,
        goal: step.goal,
        step: step.id,
        round: d.round,
        from: d.disposition,
        to,
        kind: "revert",
        disposition: d.disposition,
        decider: { kind: "person", user: actor.userId },
        via: "ui",
        ...(b.reason ? { reason: b.reason } : {}),
      });
      const note = await this.debriefNote(actor, step, undefined, `debrief: reverted ${fp} to ${to} (was ${d.disposition})`, now);
      await this.emit({
        at: now,
        type: "item.reverted",
        user: actor.userId,
        goal: step.goal,
        step: step.id,
        payload: { lineage: d.lineage, fp, from: d.disposition, to, round: d.round, via: "ui" },
      });
      // RL-9: the item's finding steps follow the revert.
      await this.syncRevert(d, next, step.id, actor.userId, now);
      const [item] = await this.withHistory(d.lineage, [next]);
      return { item: item as ItemView, reverted: d, note };
    });
  }

  /**
   * RL-29 `POST /v1/steps/:id/decisions`: the assignee decides every item of a review's open set and
   * the review finishes in the same transaction: the decisions, the round's review record, the step
   * done, the settle of the goal's steps (with sinks and the goal's completion) and calibration.
   */
  async decideReview(actor: Actor, id: string, b: ReviewDecisionsRequest): Promise<ReviewDecisionsResult> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(id, true);
      const p = step.policy;
      if (!isDebrief(p)) throw refuse(409, "not-a-review", `${step.id} is not a review (a debrief step)`);
      const goal = await this.goalOr404(step.goal);
      if (goal.spotCheck) throw refuse(409, "not-a-review", `${step.id} is a spot check; send its verdicts to /v1/steps/${step.id}/spot-verdicts`);
      const assignee = await this.assigneeOf(step, goal);
      if (actor.userId !== assignee) throw refuse(403, "not-assignee", `${step.id} is a review for ${assignee}; only they can decide it`);
      if (!(step.state === "ready" || step.state === "paused" || (step.state === "claimed" && step.holderUser === actor.userId))) throw refuse(409, "review-not-open", await this.notOpenText(step));
      const n = (step.rounds?.length ?? 0) + 1;
      if (await this.store.getReview(step.id, n)) throw refuse(409, "review-recorded", `${step.id} round ${n} already has a review record`);
      const steps = await this.store.listSteps({ goal: goal.id });
      const d = await this.debriefData(step, goal, steps);
      const lineage = d.lineage ?? lineageOf(goal, d.run ?? step);
      const now = this.now();
      const today = new Date(now).toISOString().slice(0, 10);

      // Problems: undecided items, unknown items, then the first failing check of each decision.
      const open = new Set(d.items.map((i) => i.fp));
      const given = new Set(b.decisions.map((x) => x.fingerprint));
      const incomplete = [...open].filter((fp) => !given.has(fp)).map((fp) => `${fp}: no decision`);
      const unknown: string[] = [];
      const invalid: string[] = [];
      const seen = new Set<string>();
      for (const x of b.decisions) {
        const fp = x.fingerprint;
        if (!open.has(fp)) unknown.push(`${fp}: not an open item of ${step.id}`);
        else if (seen.has(fp)) invalid.push(`${fp}: listed twice`);
        else if (!p?.may_set?.includes(x.disposition)) invalid.push(`${fp}: ${step.id} may not set ${x.disposition} (may_set: ${p?.may_set?.join(", ") ?? "none"})`);
        else if (x.disposition === "deferred" && !x.until) invalid.push(`${fp}: deferred needs until (YYYY-MM-DD)`);
        else if (x.until !== undefined && x.until <= today) invalid.push(`${fp}: until ${x.until} is not later than ${today}`);
        else if (x.requires && x.disposition !== "accepted") invalid.push(`${fp}: requires is only for accepted`);
        seen.add(fp);
      }
      const problems = [...incomplete, ...unknown, ...invalid];
      if (problems.length) {
        const code = incomplete.length ? "review-incomplete" : unknown.length ? "review-unknown-item" : "review-invalid";
        const e = refuse(422, code, `the decisions of ${step.id} have ${problems.length} problem(s): ${problems.join("; ")}`);
        e.problems = problems;
        throw e;
      }

      // The round's earlier decisions: this step's session decisions of round n still standing.
      const sessionRows = (await this.store.listDispositions({ step: step.id })).filter((x) => x.via === "debrief-session" && x.round === n && !given.has(x.fp));
      const earlier: DispositionRow[] = [];
      for (let i = 0; i < sessionRows.length; i++) {
        const row = sessionRows[i] as DispositionRow;
        if (await this.isRevertable(row, sessionRows.slice(i + 1))) earlier.push(row);
      }

      const person: Decider = { kind: "person", user: actor.userId };
      const seenAt = { goal: goal.id, step: step.id, round: n, at: now };
      const ix = b.decisions.length ? await this.findingIndex(lineage) : undefined;
      for (const x of b.decisions) {
        const row = (await this.store.getItem(lineage, x.fingerprint)) as ItemRow;
        await this.applyDisposition(lineage, row, x, person, "review-submit", seenAt, undefined, ix);
        // REQ-REVDEC-7: `via` of item.disposed is the disposition route; the act-for service is `service`.
        await this.emit({
          at: now,
          type: "item.disposed",
          user: actor.userId,
          goal: goal.id,
          step: step.id,
          payload: { lineage, fp: x.fingerprint, disposition: x.disposition, from: row.state, decider: "person", via: "review-submit", round: n, ...(actor.via ? { service: actor.via } : {}) },
        });
        await this.store.addNote({ step: step.id, user: actor.userId, text: `debrief: ${x.disposition} ${x.fingerprint} "${row.title}": ${x.reason}`, at: now });
        await this.emit({ at: now, type: "step.noted", user: actor.userId, goal: goal.id, step: step.id, ...(actor.via ? { payload: viaOf(actor) } : {}) });
      }

      const dispositions: RecordDisposition[] = [
        ...earlier.map((x) => ({
          fingerprint: x.fp,
          disposition: x.disposition,
          reason: x.reason,
          ...(x.until ? { until: x.until } : {}),
          ...(x.link ? { link: x.link } : {}),
          ...(x.requires?.length ? { requires: x.requires } : {}),
        })),
        ...b.decisions,
      ];
      const count = (k: string) => dispositions.filter((x) => x.disposition === k).length;
      const counts = { accepted: count("accepted"), dismissed: count("dismissed"), deferred: count("deferred") };
      const tally = `${counts.accepted} accepted, ${counts.dismissed} dismissed, ${counts.deferred} deferred`;
      const summary = `${tally} by ${actor.userId}`;
      const assessment = counts.accepted > 0 ? "issues" : "clean";
      const record: StoredRecord = { subject: {}, coverage: "complete", assessment, items: [], dispositions, summary };
      const content = Buffer.from(JSON.stringify(record), "utf8");
      const artifact: StoredArtifact = {
        id: this.newArtifactId(now),
        goal: goal.id,
        step: step.id,
        round: n,
        kind: "review",
        mediaType: "application/json",
        bytes: content.length,
        sha256: createHash("sha256").update(content).digest("hex"),
        redactions: 0,
        title: "review record",
        createdAt: now,
        by: actor.userId,
      };
      await this.store.addArtifact(artifact, content);
      const review: StoredReview = { goal: goal.id, step: step.id, round: n, lineage, raising: false, complete: true, record, artifact: artifact.id, undeclaredRules: 0, decider: person, by: actor.userId, at: now };
      if (!(await this.store.addReview(review))) throw refuse(409, "review-recorded", `${step.id} round ${n} already has a review record`);
      await this.emit({
        at: now,
        type: "review.recorded",
        user: actor.userId,
        goal: goal.id,
        step: step.id,
        payload: { round: n, lineage, coverage: "complete", assessment, items: 0, artifact: artifact.id, dispositions: dispositions.length, ignored: 0, already: earlier.length, undeclaredRules: 0, ...viaOf(actor) },
      });

      const { all, settled, nowReady } = await this.finishUnclaimed(actor, goal, step, steps, n, summary, tally, now);
      if (b.decisions.some((x) => x.disposition === "dismissed")) await this.calibrationAfterDismissal(lineage, goal.id, now);

      const changed = new Set(settled.changed.map((s) => s.id));
      const sinkStep = settled.changed.find((s) => s.state === "ready" && s.policy?.sink);
      const topic = sinkStep?.policy?.sink?.topic.trim().toLowerCase();
      const result: ReviewDecisionsResult = {
        step: step.id,
        goal: goal.id,
        round: n,
        counts,
        next: all.filter((s) => changed.has(s.id)).map((s) => ({ step: s.id, state: s.state })),
        sink: topic !== undefined ? { topic, title: `Clean audits: ${topic} on ${repoName(lineageRepo(lineage))}` } : null,
      };
      await this.supersedeReviews(nowReady, now);
      return result;
    });
  }

  /** The step is done without a claim; the holder fields are cleared (no session finished it). */
  private async finishUnclaimed(actor: Actor, goal: Goal, step: Step, steps: readonly Step[], n: number, summary: string, tally: string, now: number) {
    const round: Round = {
      n,
      user: actor.userId,
      finishedAt: now,
      outcome: "done",
      summary,
      artifactIds: (await this.store.listArtifacts({ step: step.id, round: n })).map((a) => a.id),
      ...(step.read && step.read.round === n ? { read: { user: step.read.user, at: step.read.at } } : {}),
    };
    const finished: Step = { ...step, state: "done", outcome: "done", summary, rounds: [...(step.rounds ?? []), round], updatedAt: now };
    for (const f of ["holderUser", "holderSid", "holderMachine", "claimedAt", "pausedAt", "roundStartedAt"] as const) delete finished[f];
    let all = steps.map((s) => (s.id === step.id ? finished : s));
    const settled = await this.settleSteps(all, now);
    all = all.map((s) => settled.changed.find((x) => x.id === s.id) ?? s);
    await this.saveStepFrom(finished, step);
    const others = endOffersLeavingReady(steps, settled.changed, now);
    await this.store.saveSteps(others.steps);
    await this.emitOffersEnded(actor, others.ended);
    await this.emit({ at: now, type: "step.done", user: actor.userId, goal: goal.id, step: step.id, payload: { summary, round: n, ...viaOf(actor) } });
    if (step.holderSid) await this.message(step.holderSid, actor.userId, "finished", `MESH: ${step.id} was finished from a client by ${actor.userId} (${tally})`);
    const nowReady = settled.changed.filter((s) => s.state === "ready").map((s) => s.id);
    for (const r of nowReady) await this.emitReady(goal.id, r);
    await this.emitSkipped(goal.id, settled.skipped, now);
    await this.sinkAfter(goal, all, [step.id, ...settled.skipped], now);
    if (HubService.goalComplete(goal, all) && goal.state !== "done") {
      const doneGoal: Goal = { ...goal, state: "done", updatedAt: now };
      await this.store.saveGoal(doneGoal);
      await this.markGoalDone(doneGoal, now);
    }
    return { all, settled, nowReady };
  }

  /** RL-29: why a review is not open for a decision; a superseded one names the review that took it over. */
  private async notOpenText(step: Step): Promise<string> {
    if (step.state === "dropped") {
      const sup = (await this.store.eventsOf({ type: "review.superseded", step: step.id })).at(-1);
      if (sup) return `${step.id} is dropped: superseded by ${String(sup.payload.by)}`;
    }
    if (step.state === "claimed") return `${step.id} is claimed by ${step.holderUser ?? "someone"}`;
    return `${step.id} is ${step.state}`;
  }

  /**
   * RL-29 (the last part of a write whose settle made steps ready, inside its transaction): for each
   * review of a non-trial pulse goal among `ready`, the open reviews of the same pulse and lineage
   * other than the newest goal's are superseded into it when no one has started deciding them.
   */
  private async supersedeReviews(ready: readonly string[], now: number): Promise<void> {
    for (const id of ready) {
      const r = await this.store.getStep(id);
      if (r?.state !== "ready" || !isDebrief(r.policy)) continue;
      const goal = await this.store.getGoal(r.goal);
      const pulse = goal?.refs?.pulse;
      if (!goal || pulse === undefined || goal.trial === true || goal.state === "done" || goal.state === "dropped") continue;
      const lineage = (await this.debriefSet(r, goal, await this.store.listSteps({ goal: goal.id }))).lineage;
      if (!lineage) continue;
      const group: { goal: Goal; step: Step; steps: Step[] }[] = [];
      const goalIds = new Set((await this.store.listSlots({ pulse, state: "fired" })).flatMap((x) => (x.goal !== undefined ? [x.goal] : [])));
      for (const gid of goalIds) {
        const g = await this.store.getGoal(gid);
        if (!g || g.refs?.pulse !== pulse || g.trial === true || g.state === "done" || g.state === "dropped") continue;
        const steps = await this.store.listSteps({ goal: g.id });
        for (const s of steps) {
          if (!isDebrief(s.policy) || (s.state !== "ready" && s.state !== "claimed" && s.state !== "paused")) continue;
          if ((await this.debriefSet(s, g, steps)).lineage === lineage) group.push({ goal: g, step: s, steps });
        }
      }
      group.sort((a, b) => a.goal.createdAt - b.goal.createdAt || cmp(a.goal.id, b.goal.id) || cmp(a.step.id, b.step.id));
      const newest = group.at(-1);
      if (!newest) continue;
      const into = group.find((x) => x.goal.id === newest.goal.id) as (typeof group)[number];
      for (const o of group) {
        if (o.goal.id === newest.goal.id || (o.step.state !== "ready" && o.step.state !== "paused")) continue;
        const n = (o.step.rounds?.length ?? 0) + 1;
        if ((await this.store.listDispositions({ step: o.step.id })).some((x) => x.round === n)) continue;
        // REQ-REVSUP-3: RL-15's waiting goal, the review itself allowed to be paused.
        if (o.steps.some((x) => x.id !== o.step.id && (x.state === "claimed" || x.state === "paused"))) continue;
        if (overlapBusy(o.steps, await this.runStepOf(o.goal)) !== undefined) continue;
        await this.supersedeReview(o, into, lineage, pulse, now);
      }
    }
  }

  /** RL-29: carry an older review's open set into the newer review, sink what its goal filed, drop its goal. */
  private async supersedeReview(o: { goal: Goal; step: Step; steps: Step[] }, into: { goal: Goal; step: Step }, lineage: string, pulse: string, now: number): Promise<void> {
    const fps = (await this.debriefData(o.step, o.goal, o.steps)).items.map((i) => i.fp);
    const slotId = into.goal.refs?.slot;
    const slot = fps.length && slotId !== undefined ? await this.store.getSlot(pulse, slotId) : undefined;
    if (slot) {
      const carry = [...(slot.carry ?? [])];
      const at = carry.findIndex((c) => c.step === local(into.step) && c.lineage === lineage);
      const merged = carryFps(await this.rowsOf(lineage, new Set([...(at >= 0 ? (carry[at] as Carry).fps : []), ...fps])));
      if (at >= 0) carry[at] = { ...(carry[at] as Carry), fps: merged };
      else carry.push({ step: local(into.step), lineage, fps: merged });
      await this.store.saveSlot({ ...slot, carry });
    }
    for (const x of o.steps) {
      if (!x.policy?.sink || x.state === "done" || x.state === "skipped" || x.state === "dropped" || x.state === "failed") continue;
      await this.runSink(o.goal, x, o.steps, now);
    }
    await this.dropGoal(o.goal.id, "superseded", now, { comment: `superseded by ${into.step.id}` });
    await this.emit({ at: now, type: "review.superseded", goal: o.goal.id, step: o.step.id, payload: { lineage, pulse, by: into.step.id, goal: into.goal.id, carried: fps.length } });
  }

  // ---------- suggest (MM-4) ----------

  /** Ranked machines for a subject (inside a read-only transaction). */
  private async suggestView(actor: Actor, target: string, steps: string[], repos: string[], topics: string[], q: { team: boolean; any: boolean }): Promise<SuggestView> {
    const all = q.team ? await this.store.listMachines() : await this.store.listMachines({ userId: actor.userId });
    const mine = all.filter((m) => m.userId === actor.userId);
    const callerNicknames = new Set(mine.flatMap((m) => (m.nickname ? [m.nickname] : [])));
    const cm = actor.machineId ? await this.store.getMachine(actor.machineId) : undefined;
    const callerMachine = cm ? { id: cm.id, userId: cm.userId, ...(cm.nickname ? { nickname: cm.nickname } : {}) } : undefined;
    // RL-21: for a service acting for a person, only that person's own sessions.
    const sessions = (await this.store.listSessions({ live: true })).filter((hs) => !actor.via || hs.userId === actor.userId);
    const suggestions = suggest({ caller: actor.userId, callerMachine, now: this.now(), onlineMs: ONLINE_MS, repos, topics, any: q.any, machines: all, callerNicknames, sessions });
    return { target, steps, repos, topics, team: q.team, any: q.any, suggestions };
  }

  /** `GET /v1/steps/:id/suggest`: read-only, no event. */
  async suggestStep(actor: Actor, id: string, q: { team: boolean; any: boolean }): Promise<SuggestView> {
    // RL-21: a service acting for a person ranks that person's machines only.
    if (actor.via && q.team) throw refuse(400, "on-behalf-of-option", "team is not accepted when a service acts for a person");
    return this.store.tx(async () => {
      const step = await this.stepOrRefuse(id);
      if (step.kind === "gate") throw refuse(409, "step-gate", `${step.id} is a gate: a person decides it`);
      if (step.state !== "ready") throw refuse(409, "step-not-ready", `${step.id} is ${step.state}, not ready`);
      const topics = (await this.store.getGoal(step.goal))?.topics ?? [];
      return await this.suggestView(actor, step.id, [step.id], step.repo ? [step.repo] : [], [...topics], q);
    });
  }

  /** `GET /v1/goals/:id/suggest`: the subject is the steps a goal assign would offer. Read-only. */
  async suggestGoal(actor: Actor, id: string, q: { team: boolean; any: boolean }): Promise<SuggestView> {
    return this.store.tx(async () => {
      const goal = await this.goalOr404(id);
      if (goal.state === "done" || goal.state === "dropped") throw new HubError(409, `${goal.id} is ${goal.state}`);
      const offerable = await this.offerableSteps(goal.id);
      const repos = offerable.length
        ? [...new Set(offerable.map((s) => s.repo).filter((r): r is string => !!r))].sort(cmp)
        : goal.primaryRepo
          ? [goal.primaryRepo]
          : [];
      return await this.suggestView(actor, goal.id, offerable.map((s) => s.id), repos, [...(goal.topics ?? [])], q);
    });
  }

  async acceptStep(actor: Actor, id: string, sid: string | undefined): Promise<Step> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(id);
      const offer = step.offer;
      if (offer?.state !== "offered") throw new HubError(409, `${step.id} has no open offer`);
      const caller = await this.callerMachine(actor, sid);
      this.refuseForeign(caller, sid);
      if (!caller.machine || caller.machine.id !== offer.to.machine) throw new HubError(403, `${step.id} is offered to ${await this.machineNameOf(offer.to.machine)}, not to this machine`);
      if (sid !== undefined) HubService.refuseHeadlessAccept(step);
      // RL-24: after today's checks, so a wrong machine or a session keeps its refusal.
      const paused = offer.mode === "headless" || step.policy?.mode === "headless" ? await this.store.getFleetPause() : undefined;
      if (paused) throw HubService.fleetPaused(paused);
      const claimed = await this.claimInTx(actor, step, sid, caller.machine.id);
      return await this.markAccepted(actor, claimed, sid);
    });
  }

  /** RL-21: a headless offer is never accepted into a session (the machine's daemon runs it). */
  private static refuseHeadlessAccept(step: Step): void {
    if (step.offer?.mode === "headless" || step.policy?.mode === "headless") {
      throw refuse(409, "offer-headless", `${step.id} is offered to run headless; the machine's daemon starts it, or withdraw it first (mesh withdraw ${step.id})`);
    }
  }

  /**
   * RL-21: is the step held by a headless run? Declared headless, or held through an accepted
   * headless offer by a run's own session (`kind: "print"`).
   */
  private async runHeld(step: Step, holder?: HubSession | undefined): Promise<boolean> {
    if (step.policy?.mode === "headless") return true;
    if (step.offer?.state !== "accepted" || step.offer.mode !== "headless" || !step.holderSid) return false;
    const hs = holder ?? (await this.store.getSession(step.holderSid));
    return hs?.session.sid === step.holderSid && hs.session.kind === "print";
  }

  async declineStep(actor: Actor, id: string, note: string | undefined): Promise<Step> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(id);
      const offer = step.offer;
      if (offer?.state !== "offered") throw new HubError(409, `${step.id} has no open offer`);
      const target = await this.store.getMachine(offer.to.machine);
      const name = target ? machineName(target) : offer.to.machine;
      const caller = await this.callerMachine(actor, undefined);
      const named = offer.to.sid ? await this.store.getSession(offer.to.sid) : undefined;
      const policy = named?.session.accept ?? target?.accept;
      const cm = caller.machine;
      const allowed =
        target !== undefined &&
        (target.userId === actor.userId ||
          acceptMatches(policy, { byUser: actor.userId, byMachine: cm ? { id: cm.id, userId: cm.userId, ...(cm.nickname ? { nickname: cm.nickname } : {}) } : undefined }, { userId: target.userId }));
      if (!allowed) throw new HubError(403, `only the owner of ${name} can decline ${step.id}`);
      const now = this.now();
      const { note: _assignNote, ...rest } = offer;
      const next: Step = { ...step, offer: { ...rest, state: "declined", ...(note ? { note } : {}), decidedAt: now }, updatedAt: now };
      await this.saveStepFrom(next, step);
      await this.emit({ type: "step.declined", user: actor.userId, goal: step.goal, step: step.id, payload: { machine: offer.to.machine, ...(note ? { note } : {}) } });
      await this.reportBack(step, offer, "offer_declined", `MESH: ${name} declined ${step.id} "${step.title}"${note ? `: ${note}` : ""}. It is ready again.`);
      return next;
    });
  }

  /** End an open offer as withdrawn (inside `goalTx`). */
  private async withdrawOffer(actor: { userId: string; proposedBy?: string | undefined }, step: Step, reason?: string): Promise<Step> {
    const offer = step.offer as StepOffer;
    const now = this.now();
    const next: Step = { ...step, offer: { ...offer, state: "withdrawn", decidedAt: now }, updatedAt: now };
    await this.saveStepFrom(next, step);
    await this.emit({ type: "step.offer_withdrawn", user: actor.userId, goal: step.goal, step: step.id, payload: { machine: offer.to.machine, ...(reason ? { reason } : {}), ...markOf(actor) } });
    return next;
  }

  async withdrawStep(actor: Actor, id: string): Promise<Step> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(id);
      const offer = step.offer;
      if (offer?.state !== "offered") throw new HubError(409, `${step.id} has no open offer`);
      if (actor.userId !== offer.by && !actor.roles.includes("admin")) throw new HubError(403, `only @${offer.by} or an admin can withdraw the offer of ${step.id}`);
      return await this.withdrawOffer(actor, step);
    });
  }

  async withdrawGoal(actor: Actor, id: string): Promise<GoalWithdrawResult> {
    return await this.goalTx(async () => {
      const goal = await this.goalOr404(id);
      const admin = actor.roles.includes("admin");
      const clear = goal.stick !== undefined && (goal.stick.by === actor.userId || admin);
      const open = (await this.store.listSteps({ goal: goal.id })).filter((s) => s.offer?.state === "offered" && (admin || s.offer.by === actor.userId));
      if (!clear && open.length === 0) throw new HubError(409, `${goal.id} has no stick and no open offer of yours`);
      const withdrawn: string[] = [];
      for (const s of open) withdrawn.push((await this.withdrawOffer(actor, s)).id);
      let saved = goal;
      if (clear) {
        const { stick: _s, ...rest } = goal;
        saved = { ...rest, updatedAt: this.now() };
        await this.store.saveGoal(saved);
      }
      return { goal: saved, withdrawn: withdrawn.sort(cmp) };
    });
  }

  /** Open offers on ready steps to any of the caller's machines, by offer time then step id. */
  async offers(viewer: Actor): Promise<OfferView[]> {
    return this.store.tx(async () => {
      const mine = new Set((await this.store.listMachines({ userId: viewer.userId })).map((m) => m.id));
      const out: OfferView[] = [];
      for (const s of await this.store.listSteps({ state: "ready" })) {
        const o = s.offer;
        if (o?.state !== "offered" || !mine.has(o.to.machine)) continue;
        out.push({
          step: s.id,
          goal: s.goal,
          title: s.title,
          repo: s.repo,
          kind: s.kind,
          machine: o.to.machine,
          ...(o.to.sid ? { sid: o.to.sid } : {}),
          to: await this.targetText(o.to),
          by: o.by,
          ...(o.bySid ? { bySid: o.bySid } : {}),
          ...(o.byMachine ? { byMachine: o.byMachine } : {}),
          at: o.at,
          expiresAt: o.at + this.config.thresholds.offerExpiryMs,
          auto: o.auto,
          ...(o.note ? { note: o.note } : {}),
          ...(o.via ? { via: o.via } : {}),
          ...(o.mode ? { mode: o.mode } : {}),
          ...(o.profile ? { profile: o.profile } : {}),
          ...(o.team ? { team: true as const } : {}),
        });
      }
      return out.sort((a, b) => a.at - b.at || cmp(a.step, b.step));
    });
  }

  /** RL-26 `GET /v1/machines?offers=team`: the teammates' machines that accept team offers. */
  async teamMachines(viewer: Actor): Promise<{ machines: TeamMachine[] }> {
    return this.store.tx(async () => {
      const now = this.now();
      const out: TeamMachine[] = [];
      for (const m of await this.store.listMachines()) {
        if (m.teamOffers !== true || !(await this.isTeammate(m.userId, viewer.userId))) continue;
        out.push({
          id: m.id,
          name: machineName(m),
          ...(m.nickname ? { nickname: m.nickname } : {}),
          owner: m.userId,
          labels: m.labels ?? [],
          online: now - m.lastSeen < ONLINE_MS,
          lastSeen: m.lastSeen,
          headless: m.headless === true,
          repos: (m.repos ?? []).map((r) => r.name),
          ...(this.usageHoldOf(m, now) ? { usageLimit: { until: (m.usageLimit as MachineUsageLimit).until, since: (m.usageLimit as MachineUsageLimit).since } } : {}),
        });
      }
      out.sort((a, b) => Number(b.online) - Number(a.online) || cmp(a.owner, b.owner) || cmp(a.name, b.name));
      return { machines: out };
    });
  }

  // ---------- auth ----------

  providersInfo(): ProviderInfo[] {
    return this.config.providers.map((p) => ({ id: p.id, kind: p.kind, label: p.label, flows: p.flows() }));
  }

  /** Who a presented token belongs to. */
  async authenticate(token: string): Promise<Actor | undefined> {
    const row = await this.tokens.verify(token, this.now());
    if (!row) return undefined;
    const user = await this.store.getUser(row.userId);
    if (!user) return undefined;
    return { userId: user.id, roles: user.roles as Role[], scopes: row.scopes, machineId: row.machineId, tokenHash: row.hash, tokenKind: row.kind };
  }

  /**
   * mesh-ai B-178: who a request runs as. A service token (the `service` role without `member`)
   * may name a person in `x-mesh-on-behalf-of` on the routes that allow it (`allowed`); the request
   * then runs as that person with the member role only, and `via` names the service. A service's
   * write on such a route needs the header. Anyone else sending it is refused. RL-24: `keep` names the
   * person's roles the route keeps besides member; only `POST /v1/fleet/pause` and
   * `POST /v1/fleet/resume` keep `admin` (owner decision MESH-OQ-AIOPS-12).
   */
  async actingFor(caller: Actor, header: string | undefined, route: { allowed: boolean; write: boolean; keep?: readonly Role[] | undefined }): Promise<Actor> {
    const service = caller.roles.includes("service") && !caller.roles.includes("member");
    if (header === undefined) {
      if (service && route.allowed && route.write) throw refuse(400, "on-behalf-of-required", "on-behalf-of required: a service writes for a person (x-mesh-on-behalf-of)");
      return caller;
    }
    if (!service) throw refuse(403, "on-behalf-of-not-service", "on-behalf-of is for service tokens only");
    if (!route.allowed) throw refuse(400, "on-behalf-of-not-accepted", "on-behalf-of is not accepted on this route");
    const id = header.trim();
    const user = id ? await this.store.getUser(id) : undefined;
    if (!user || user.roles.includes("service")) throw refuse(403, "user-unknown", `unknown user ${JSON.stringify(id)}`);
    const kept = (user.roles as Role[]).filter((r) => r !== "member" && route.keep?.includes(r) === true);
    return { userId: user.id, roles: ["member", ...kept], tokenHash: caller.tokenHash, tokenKind: caller.tokenKind, via: caller.userId };
  }

  /**
   * mesh-ai B-178 (H3): a pulse made or changed for a person runs only on machines that person owns,
   * so `target.machines` must name at least one, each the person's own (by id, `user/nickname` or
   * bare nickname); labels may narrow it further.
   */
  private async checkTargetForPerson(actor: Actor, target: { machines?: readonly string[] | undefined }): Promise<void> {
    if (!actor.via) return;
    const names = target.machines ?? [];
    if (names.length === 0) throw new HubError(400, "target.machines required: a pulse made for a person names the person's own machines");
    const mine = await this.store.listMachines({ userId: actor.userId });
    for (const n of names) {
      const own = mine.some((m) => n === m.id || (m.nickname !== undefined && (n === m.nickname || n === `${actor.userId}/${m.nickname}`)));
      if (!own) throw new HubError(403, `machine not yours: ${n}`);
    }
  }

  /**
   * The machine a CLI login is for. With an installation id (v0.1.5+): the machine with that id, else
   * this person's machine on this host that has none yet (one an older CLI made: adopted, so its
   * history stays), else a new one. So one person on two OS users or containers of a host gets two
   * machines. Without an id (an older CLI): person + hostname, as before.
   */
  private async machineFor(userId: string, hostname: string | undefined, installId?: string | undefined): Promise<string> {
    const host = hostname?.trim() || "unknown";
    const mine = await this.store.listMachines({ userId });
    const existing = installId
      ? (mine.find((m) => m.installId === installId) ?? mine.find((m) => m.hostname === host && !m.installId))
      : mine.find((m) => m.hostname === host);
    const id = existing?.id ?? `m-${randomBytes(4).toString("hex")}`;
    await this.store.upsertMachine({ id, userId, hostname: host, installId }, this.now());
    return id;
  }

  private async issue(identity: Identity, client: "cli" | "web", hostname: string | undefined, installId?: string | undefined): Promise<LoginResult> {
    return await this.store.tx(async () => {
      const { user, roles } = await loginIdentity(this.store, identity, { roleMappings: this.config.roleMappings, bootstrapAdmins: this.config.bootstrapAdmins }, this.now());
      const machine = client === "cli" ? await this.machineFor(user.id, hostname, installId) : undefined;
      const t = await this.tokens.issue(client === "cli" ? "device" : "web", user.id, this.now(), { machineId: machine, label: hostname });
      await this.emit({ type: "user.logged_in", user: user.id, payload: { provider: identity.provider, client, machine } });
      return { token: t.token, user: { id: user.id, name: user.name, roles }, machine, expiresAt: t.expiresAt };
    });
  }

  /** none/token providers. */
  async loginDirect(providerId: string, input: { token?: string | undefined; hostname?: string | undefined; install?: string | undefined; client: "cli" | "web" }): Promise<LoginResult> {
    const p = this.provider(providerId);
    const flow = p.flows().includes("none") ? "none" : "token";
    if (flow === "token" && !input.token) throw new HubError(400, "token required");
    const id = await p.complete(flow === "none" ? { flow: "none" } : { flow: "token", token: input.token as string });
    if (id === "pending") throw new HubError(500, "unexpected pending login");
    return await this.issue(id, input.client, input.hostname, input.install);
  }

  /** Redirect flow start (hub-mediated, plan §4.4). Returns the IdP URL. */
  async loginStart(
    providerId: string,
    client: "cli" | "web",
    opts: { cliPort?: number | undefined; cliChallenge?: string | undefined; cliPaste?: boolean | undefined; hostname?: string | undefined },
  ): Promise<string> {
    const p = this.provider(providerId);
    if (!p.flows().includes("redirect")) throw new HubError(400, `provider ${providerId} has no browser login`);
    if (client === "cli" && !opts.cliChallenge) throw new HubError(400, "cli_challenge is required");
    if (client === "cli" && !opts.cliPort && !opts.cliPaste) throw new HubError(400, "cli_port (or cli_mode=paste) is required");
    const state = randomId();
    const attempt: LoginAttempt = {
      provider: providerId,
      client,
      nonce: randomId(),
      verifier: randomId(32),
      redirectUri: `${this.config.url}/auth/${providerId}/callback`,
      cliPort: opts.cliPort,
      cliChallenge: opts.cliChallenge,
      cliPaste: client === "cli" && opts.cliPaste === true ? true : undefined,
      hostname: opts.hostname,
    };
    await this.store.putLoginAttempt(`state:${state}`, attempt as unknown as Record<string, unknown>, this.now());
    const r = await p.start("redirect", { state, nonce: attempt.nonce, pkceChallenge: pkceChallenge(attempt.verifier), redirectUri: attempt.redirectUri });
    if (r.kind !== "redirect") throw new HubError(500, "provider did not return a redirect");
    return r.url;
  }

  /**
   * IdP callback. Returns where to send the browser and, for web logins, the session token; for a
   * CLI in paste mode, the one-time code to show instead of a redirect.
   */
  async loginCallback(providerId: string, callbackUrl: string): Promise<{ redirect: string; webToken?: LoginResult; pasteCode?: string }> {
    const state = new URL(callbackUrl).searchParams.get("state") ?? "";
    // Read and consume the attempt in one transaction: a replayed callback finds nothing.
    const attempt = await this.store.tx(async () => {
      const a = await this.store.getLoginAttempt<LoginAttempt>(`state:${state}`, this.now(), LOGIN_TTL);
      if (!a || a.provider !== providerId) throw new HubError(400, "unknown or expired login; start again");
      // Another replica may have read it too: only the caller whose delete removed it goes on.
      if (!(await this.store.deleteLoginAttempt(`state:${state}`))) throw new HubError(400, "unknown or expired login; start again");
      return a;
    });
    const id = await this.provider(providerId).complete({ flow: "redirect", callbackUrl, pkceVerifier: attempt.verifier, state, nonce: attempt.nonce, redirectUri: attempt.redirectUri });
    if (id === "pending") throw new HubError(500, "unexpected pending login");
    if (attempt.client === "web") return { redirect: "/", webToken: await this.issue(id, "web", undefined) };
    // CLI: hand a one-time code to the CLI's localhost listener; it proves itself with its PKCE verifier.
    const code = randomId(24);
    await this.store.putLoginAttempt(`code:${code}`, { identity: id, cliChallenge: attempt.cliChallenge, hostname: attempt.hostname } as unknown as Record<string, unknown>, this.now());
    // A remote shell's CLI can't receive a redirect to its own localhost: the person pastes the code.
    // The code alone is useless without the CLI's PKCE verifier, so showing it is safe.
    if (attempt.cliPaste) return { redirect: "", pasteCode: code };
    return { redirect: `http://127.0.0.1:${attempt.cliPort}/callback?code=${encodeURIComponent(code)}` };
  }

  async cliExchange(code: string, verifier: string, hostname: string | undefined, installId?: string | undefined): Promise<LoginResult> {
    // Read and burn the code in one transaction, so it is used at most once.
    const rec = await this.store.tx(async () => {
      const r = await this.store.getLoginAttempt<{ identity: Identity; cliChallenge: string; hostname?: string } & Partial<CliCode>>(`code:${code}`, this.now(), CLI_CODE_TTL);
      // Another replica may have read it too: only the caller whose delete removed it goes on.
      if (!r || !(await this.store.deleteLoginAttempt(`code:${code}`))) return undefined;
      return r;
    });
    if (!rec || pkceChallenge(verifier) !== rec.cliChallenge) throw new HubError(401, "invalid or expired login code");
    return await this.issue(rec.identity, "cli", hostname ?? rec.hostname, installId);
  }

  async deviceStart(providerId: string, hostname: string | undefined, client: "cli" | "web" = "cli") {
    const p = this.provider(providerId);
    if (!p.flows().includes("device")) throw new HubError(400, `provider ${providerId} has no device login`);
    const r = await p.start("device", { state: "", nonce: "", pkceChallenge: "", redirectUri: "" });
    if (r.kind !== "device") throw new HubError(500, "provider did not start a device login");
    // The provider's state (the device code) lives in the database, not in this process, so the
    // CLI's polls can land on any replica. It never goes back to the client.
    const { state, ...shown } = r;
    const attempt: DeviceAttempt = { provider: providerId, hostname, client, state };
    await this.store.putLoginAttempt(`device:${r.pollId}`, attempt as unknown as Record<string, unknown>, this.now());
    return shown;
  }

  async devicePoll(providerId: string, pollId: string, hostname: string | undefined, installId?: string | undefined): Promise<LoginResult | "pending"> {
    const key = `device:${pollId}`;
    const rec = await this.store.getLoginAttempt<DeviceAttempt>(key, this.now(), LOGIN_TTL);
    if (!rec || rec.provider !== providerId) throw new HubError(404, "unknown or expired device login");
    let id: Identity | "pending";
    try {
      id = await this.provider(providerId).complete({ flow: "device", pollId, state: rec.state });
    } catch (e) {
      // A refusal or expiry ends the attempt; an unreachable identity provider may come back.
      if (!(e instanceof AuthError && e.status >= 500)) await this.store.deleteLoginAttempt(key);
      throw e;
    }
    if (id === "pending") {
      // Keep the provider's poll pacing (interval, slow_down); a no-op if the attempt is gone.
      await this.store.updateLoginAttempt(key, rec as unknown as Record<string, unknown>);
      return "pending";
    }
    // The identity provider hands out the tokens only once, so only one poll gets here.
    await this.store.deleteLoginAttempt(key);
    return await this.issue(id, rec.client, hostname ?? rec.hostname, installId);
  }

  async logout(actor: Actor): Promise<void> {
    await this.store.revokeToken(actor.tokenHash);
  }

  async me(actor: Actor): Promise<{ user: UserView; machine?: string | undefined }> {
    const u = await this.store.getUser(actor.userId) as UserRow;
    return { user: this.userView(u), machine: actor.machineId };
  }

  // ---------- goals and plans ----------

  async createGoal(
    actor: Actor,
    input: {
      title: string;
      primaryRepo?: string | undefined;
      repos?: string[] | undefined;
      issueUrl?: string | undefined;
      refs?: Record<string, string> | undefined;
      reworks?: string[] | undefined;
      preset?: { name: string; text: string } | undefined;
      priority: number;
      topics?: string[] | undefined;
    },
  ): Promise<Goal> {
    return await this.store.tx(async () => {
      const now = this.now();
      const topics = await this.knownTopics(input.topics ?? []);
      const goal = await this.store.createGoal({
        title: input.title,
        ownerId: actor.userId,
        state: "backlog",
        ...(input.primaryRepo ? { primaryRepo: input.primaryRepo } : {}),
        ...(input.repos?.length ? { repos: input.repos } : {}),
        ...(input.issueUrl ? { issueUrl: input.issueUrl } : {}),
        ...(input.refs && Object.keys(input.refs).length ? { refs: input.refs } : {}),
        ...(input.reworks?.length ? { reworks: input.reworks } : {}),
        ...(input.preset ? { preset: input.preset } : {}),
        ...(topics.length ? { topics } : {}),
        priority: input.priority,
        createdAt: now,
        updatedAt: now,
      });
      const design: Step = {
        id: `${goal.id}.design`,
        goal: goal.id,
        planVersion: 0,
        kind: "design",
        repo: input.primaryRepo ?? "",
        title: "Design",
        brief: [
          `Design "${input.title}".`,
          `1. Read the relevant code${input.repos?.length ? ` (also in: ${input.repos.join(", ")})` : ""} and write a design document, e.g. docs/design/${goal.id.toLowerCase()}-<slug>.md, with the approach, risks and how it will be tested.`,
          "2. Split the work into steps (implement / test / review / docs), one repo each, with dependencies where order matters; steps without dependencies on each other can be done in parallel by other people.",
          "3. Propose them with mesh_plan (design_ref = where the document is). A person approves or asks for changes; you get a message either way. Then end your turn.",
          ...(input.preset
            ? [
                "",
                `Follow the plan template "${input.preset.name}": keep its step ids, kinds and rules (blind, target, route, gates); fill in repo, title and brief per step, and the acceptance criteria (acs) from the design. Template:`,
                input.preset.text,
              ]
            : []),
        ].join("\n"),
        deps: [],
        state: "ready",
        fixCycles: 0,
        updatedAt: now,
      };
      await this.store.saveSteps([design]);
      await this.emit({ type: "goal.created", user: actor.userId, goal: goal.id, payload: { title: goal.title, ...(topics.length ? { topics } : {}), ...viaOf(actor) } });
      await this.creatorJoins(actor, goal.id, now);
      await this.emit({ type: "step.ready", goal: goal.id, step: design.id });
      return goal;
    });
  }

  /**
   * All goals, or those carrying every topic in `topics` (`all` matches every goal). RL-3: goals
   * made by a pulse are left out unless `pulses`.
   */
  async listGoals(
    topics: readonly string[] = [],
    o: { pulses?: boolean | undefined; member?: string | undefined; state?: string | undefined } = {},
    viewer?: Actor,
  ): Promise<ListedGoal[]> {
    const state = o.state;
    if (state !== undefined && !GOAL_LIST_STATES.includes(state)) throw new HubError(400, `state must be one of ${GOAL_LIST_STATES.join(", ")}`, undefined, "bad-query");
    return this.store.tx(async () => {
      const want = await this.knownTopics(topics);
      const members = await this.store.membersByGoal();
      const pending = await this.store.pendingPlanGoals();
      const member = o.member === "me" ? viewer?.userId : o.member;
      const listed = (await this.store.listGoals())
        .filter((g) => goalHasTopics(g, want) && (o.pulses === true || g.refs?.pulse === undefined))
        .map((g) => ({ ...g, members: members.get(g.id) ?? [], planPending: g.state !== "dropped" && pending.has(g.id) }));
      return listed.filter((g) => (member === undefined || g.members.includes(member)) && (state === undefined || listState(g) === state || state === "all"));
    });
  }

  // ---------- goal members (RL-28) ----------

  /** REQ-GOALMEM-6: a person who asks for a goal becomes its first member (a service owner does not). */
  private async creatorJoins(owner: { userId: string; via?: string | undefined }, goal: string, now: number): Promise<void> {
    const u = await this.store.getUser(owner.userId);
    if (!u || !u.roles.includes("member")) return;
    if (await this.store.addGoalMember(goal, u.id, now)) await this.emit({ type: "goal.joined", user: u.id, goal, payload: { ...viaOf(owner) } });
  }

  /** `POST /v1/goals/:id/join`: the caller (or the person a service acts for) becomes a member. */
  async joinGoal(actor: Actor, id: string): Promise<GoalMembership> {
    return await this.goalTx(async () => {
      const goal = await this.goalOr404(id, true);
      if (goal.state === "dropped") throw refuse(409, "goal-closed", `${goal.id} is dropped`);
      const changed = await this.store.addGoalMember(goal.id, actor.userId, this.now());
      if (changed) await this.emit({ type: "goal.joined", user: actor.userId, goal: goal.id, payload: { ...viaOf(actor) } });
      const members = await this.store.goalMembers(goal.id);
      return { goal: goal.id, members, joined: members.includes(actor.userId), changed };
    });
  }

  /** `POST /v1/goals/:id/leave`: the caller (or the person a service acts for) stops being a member. */
  async leaveGoal(actor: Actor, id: string): Promise<GoalMembership> {
    return await this.goalTx(async () => {
      const goal = await this.goalOr404(id, true);
      const changed = await this.store.removeGoalMember(goal.id, actor.userId);
      if (changed) await this.emit({ type: "goal.left", user: actor.userId, goal: goal.id, payload: { ...viaOf(actor) } });
      const members = await this.store.goalMembers(goal.id);
      return { goal: goal.id, members, joined: members.includes(actor.userId), changed };
    });
  }

  // ---------- topics ----------

  /** `all` first (every goal), then the defined topics by name, each with its number of goals. */
  async listTopics(): Promise<TopicView[]> {
    return this.store.tx(async () => {
      const goals = await this.store.listGoals();
      const count = new Map<string, number>();
      for (const g of goals) for (const t of g.topics ?? []) count.set(t, (count.get(t) ?? 0) + 1);
      const defined = (await this.store.listTopics()).map((t) => ({ ...t, goals: count.get(t.name) ?? 0 }));
      return [{ name: ALL_TOPIC, description: "every goal", goals: goals.length }, ...defined];
    });
  }

  async createTopic(actor: Actor, input: { name: string; description?: string | undefined }): Promise<TopicView> {
    const name = topicName(input.name);
    if (name === ALL_TOPIC) throw new HubError(409, `"${ALL_TOPIC}" is built in: every goal is in it`);
    return await this.store.tx(async () => {
      const topic: Topic = { name, ...(input.description?.trim() ? { description: input.description.trim() } : {}), createdBy: actor.userId, createdAt: this.now() };
      if (!(await this.store.createTopic(topic))) throw new HubError(409, `topic ${name} exists`);
      await this.emit({ type: "topic.created", user: actor.userId, payload: { topic: name } });
      return { ...topic, goals: 0 };
    });
  }

  /** Delete a topic (its creator or an admin) and take it off every goal. */
  async deleteTopic(actor: Actor, raw: string): Promise<{ name: string; goals: string[] }> {
    const name = topicName(raw);
    if (name === ALL_TOPIC) throw new HubError(409, `"${ALL_TOPIC}" is built in and can't be deleted`);
    return await this.store.tx(async () => {
      await this.store.serialize();
      const topic = await this.store.getTopic(name);
      if (!topic) throw new HubError(404, `no topic ${name}`);
      if (topic.createdBy !== actor.userId && !actor.roles.includes("admin")) throw new HubError(403, `only ${topic.createdBy} or an admin can delete topic ${name}`);
      const now = this.now();
      const touched: string[] = [];
      for (const g of await this.store.listGoals()) {
        if (!g.topics?.includes(name)) continue;
        const rest = g.topics.filter((t) => t !== name);
        const { topics: _drop, ...without } = g;
        await this.store.saveGoal({ ...without, ...(rest.length ? { topics: rest } : {}), updatedAt: now });
        touched.push(g.id);
      }
      // RL-3: pulses (deleted ones too) lose the topic, so a later fire does not fail on it.
      for (const p of await this.store.listPulses({ deleted: true })) {
        if (!p.topics.includes(name)) continue;
        await this.store.savePulse({ ...p, topics: p.topics.filter((t) => t !== name), updatedAt: now });
        await this.emit({ type: "pulse.updated", user: actor.userId, payload: { pulse: p.id, version: p.version, fields: ["topics"] } });
      }
      await this.store.deleteTopic(name);
      await this.emit({ type: "topic.deleted", user: actor.userId, payload: { topic: name, goals: touched } });
      return { name, goals: touched };
    });
  }

  /** Tag or untag a goal. Any member may: topics are shared labels, not ownership. */
  async changeGoalTopics(actor: Actor, id: string, change: { add: string[]; remove: string[] }): Promise<Goal> {
    return await this.store.tx(async () => {
      await this.store.serialize();
      const goal = await this.goalOr404(id);
      const add = await this.knownTopics(change.add);
      const remove = new Set(normalizeTopics(change.remove.map(topicName)));
      const before = goal.topics ?? [];
      const after = normalizeTopics([...before.filter((t) => !remove.has(t)), ...add]);
      if (after.join(",") === before.join(",")) return goal;
      const { topics: _old, ...rest } = goal;
      const next: Goal = { ...rest, ...(after.length ? { topics: after } : {}), updatedAt: this.now() };
      await this.store.saveGoal(next);
      await this.emit({
        type: "goal.topics",
        user: actor.userId,
        goal: goal.id,
        payload: { added: after.filter((t) => !before.includes(t)), removed: before.filter((t) => !after.includes(t)), topics: after },
      });
      return next;
    });
  }

  /** Normalised topic names that all exist (400 naming the unknown ones). `all` is dropped. */
  private async knownTopics(names: readonly string[]): Promise<string[]> {
    const want = normalizeTopics(names.map(topicName));
    if (want.length === 0) return [];
    const defined = new Set((await this.store.listTopics()).map((t) => t.name));
    const unknown = want.filter((t) => !defined.has(t));
    if (unknown.length) throw new HubError(400, `unknown topic${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")} (define with: mesh topic add <name>)`);
    return want;
  }

  async goalDetail(id: string): Promise<GoalDetail> {
    return this.store.tx(async () => {
      const goal = await this.goalOr404(id);
      const steps = await this.store.listSteps({ goal: goal.id });
      const holders: NonNullable<GoalDetail["holders"]> = {};
      for (const s of steps) {
        if (!s.holderSid || (s.state !== "claimed" && s.state !== "paused")) continue;
        const hs = await this.store.getSession(s.holderSid);
        if (hs) holders[s.id] = { sid: hs.session.sid, state: hs.session.state, ...(hs.session.needs ? { needs: hs.session.needs } : {}), ...(hs.session.agent ? { agent: hs.session.agent } : {}), user: hs.userId };
      }
      const offers: Record<string, OfferLine> = {};
      for (const s of steps) {
        const o = s.offer;
        if (!o) continue;
        offers[s.id] = {
          to: await this.targetText(o.to),
          state: o.state,
          by: o.by,
          at: o.at,
          ...(o.state === "accepted" ? { accepted: await this.holderText(s) } : {}),
          ...(o.note ? { note: o.note } : {}),
        };
      }
      return {
        goal,
        steps,
        plans: await this.store.listPlans(goal.id),
        holders,
        ...(Object.keys(offers).length ? { offers } : {}),
        ...(goal.stick ? { stick: await this.targetText(goal.stick.to) } : {}),
        members: await this.store.goalMembers(goal.id),
      };
    });
  }

  /**
   * The trail files for a goal, as they should be committed: goal.yaml (with its roll-up once done),
   * every plan version and the design step's record once the design is done.
   */
  async goalFiles(id: string): Promise<TrailFile[]> {
    return this.store.tx(async () => {
      const goal = await this.goalOr404(id);
      const files = [await this.goalYaml(goal), ...(await this.store.listPlans(goal.id)).map(planFile)];
      const steps = await this.store.listSteps({ goal: goal.id });
      // Steps no agent session closes: the design (on approval) and gates (a person decides).
      for (const st of steps) if ((st.kind === "design" || st.kind === "gate") && (st.rounds?.length ?? 0) > 0 && st.state !== "dropped") files.push(await this.recordOf(st, steps));
      return files;
    });
  }

  private async goalYaml(goal: Goal): Promise<TrailFile> {
    if (goal.state !== "done") return goalFile(goal);
    const steps = await this.store.listSteps({ goal: goal.id });
    const events = await this.store.eventsFor({ goal: goal.id });
    const facts = new Map(steps.map((st) => [st.id, stepFacts(st, events)]));
    const doneAt = events.filter((e) => e.type === "goal.done").at(-1)?.at ?? goal.updatedAt;
    return goalFile(goal, goalRollup(goal, steps, await this.store.listPlans(goal.id), facts, doneAt), doneAt);
  }

  private async recordOf(step: Step, steps?: readonly Step[]): Promise<TrailFile> {
    steps ??= await this.store.listSteps({ goal: step.goal });
    const plan = (await this.store.listPlans(step.goal)).find((p) => p.version === step.planVersion);
    return stepRecord(step, stepFacts(step, await this.store.eventsFor({ step: step.id })), (await this.store.listNotes(step.id)).filter((n) => !n.text.startsWith("Reopened by")), plan, blindSeparated(step, steps));
  }

  async stepView(id: string): Promise<StepView> {
    return this.store.tx(async () => {
      const context = await this.context(id);
      return { context, facts: stepFacts(context.step, await this.store.eventsFor({ step: context.step.id })) };
    });
  }

  async timeline(goalId: string): Promise<TimelineEntry[]> {
    return this.store.tx(async () => {
      const goal = await this.goalOr404(goalId);
      return (await this.store.eventsFor({ goal: goal.id }))
        .filter((e) => !e.type.startsWith("session.turn") && e.type !== "message.delivered" && e.type !== "session.skill_used")
        .map((e) => ({ seq: e.seq, at: e.at, type: e.type, user: e.user, step: e.step, text: describeEvent(e.type, e.step ?? e.goal, e.payload) }));
    });
  }

  /** Reopen the design (plan §3.4 replan): a new plan version replaces steps not yet done. */
  async replan(actor: Actor, goalId: string, comment: string | undefined): Promise<GoalDetail> {
    await this.goalTx(async () => {
      const goal = await this.goalOr404(goalId, true);
      if (!isOwnerOrAdmin(actor, goal.ownerId) && !actor.roles.includes("approver")) throw refuse(403, "not-approver", `only the goal owner, approvers or admins can replan ${goal.id}`);
      // RL-28 REQ-REOPEN-4, -8: a done goal reopens to design (not a clean-audit or hub-opened goal).
      if (goal.state === "dropped" || (goal.state === "done" && !reopenable(goal))) throw refuse(409, "goal-closed", `${goal.id} is ${goal.state}`);
      const design = await this.store.getStep(`${goal.id}.design`);
      if (!design) throw refuse(404, "design-unknown", `${goal.id} has no design step`);
      const now = this.now();
      const reopened: Step = { ...design, state: "ready", updatedAt: now };
      delete reopened.outcome;
      const previousSid = design.holderSid;
      delete reopened.holderUser;
      delete reopened.holderSid;
      delete reopened.holderMachine;
      delete reopened.claimedAt;
      // MM-3: a later holder's work is not reported to the offerer of an accepted offer.
      if (reopened.offer?.state === "accepted") delete reopened.offer;
      await this.saveStepFrom(reopened, design);
      await this.store.addNote({ step: reopened.id, user: actor.userId, text: `Replan requested${comment ? `: ${comment}` : ""}`, at: now });
      await this.store.saveGoal({ ...goal, state: "design", updatedAt: now });
      await this.message(
        previousSid,
        actor.userId,
        "replan",
        `MESH: ${actor.userId} asked to replan ${goal.id}${comment ? `: ${comment}` : ""}. Claim ${reopened.id} with mesh_claim, update the design and propose a new plan with mesh_plan.`,
        actor.via ? viaOf(actor) : undefined,
      );
      await this.emit({ type: "goal.replan", user: actor.userId, goal: goal.id, step: reopened.id, payload: { comment, ...viaOf(actor) } });
      if (goal.state === "done") await this.emit({ type: "goal.reopened", user: actor.userId, goal: goal.id, payload: { from: "done", to: "design", ...(comment ? { comment } : {}), ...viaOf(actor) } });
      await this.emitReady(goal.id, reopened.id);
    });
    return await this.goalDetail(goalId);
  }

  async proposePlan(actor: Actor, goalId: string, input: PlanInput & { approve: boolean; preset?: { name: string; text: string } | undefined }): Promise<{ plan: Plan; detail?: GoalDetail; warnings?: string[] }> {
    const result = await this.goalTx(async () => {
      const goal = await this.goalOr404(goalId);
      // RL-9: before any other check.
      if (goal.sink) throw new HubError(409, `${goal.id} is a clean-audit goal; its steps come from audits`);
      // RL-28 REQ-REOPEN-1: a done goal takes an amendment (it stays done until the approval);
      // REQ-REOPEN-8: not a goal the hub opened (pulse, calibration, spot check).
      if (goal.state === "dropped") throw new HubError(409, `${goal.id} is ${goal.state}`);
      if (goal.state === "done" && !reopenable(goal)) throw refuse(409, "goal-closed", `${goal.id} is done`);
      const errors = [...validatePlan(input.steps), ...validatePolicies(input.steps, input.acs)];
      for (const s of input.steps) if (s.profile !== undefined && !(await this.resolveProfile(s.profile))) errors.push(`step "${s.id}": unknown profile "${s.profile}"`);
      // RL-5: roster keys must resolve to a catalog definition.
      errors.push(...(await this.pinAgents(input.steps, goal.agents ?? {})).problems);
      if (errors.length) throw new HubError(422, `the plan has ${errors.length} problem(s): ${errors.join("; ")}`, errors);
      // RL-9: sink topics must be defined topics (stored as topic names).
      await this.checkSinkTopics(input.steps);
      const plans = await this.store.listPlans(goal.id);
      const now = this.now();
      const plan: Plan = {
        goal: goal.id,
        version: (plans.at(-1)?.version ?? 0) + 1,
        ...(input.design_ref ? { designRef: input.design_ref } : {}),
        steps: input.steps,
        ...(input.acs?.length ? { acs: input.acs } : {}),
        proposedBy: actor.userId,
        proposedAt: now,
        decision: "pending",
      };
      // A newer proposal supersedes pending ones. "superseded" is not a human request for changes,
      // so design rounds count only "revised" (M4, R4).
      for (const p of plans) if (p.decision === "pending") await this.store.savePlan({ ...p, decision: "superseded", decidedAt: now });
      await this.store.savePlan(plan);
      // A plan made from a template (`mesh goal plan --preset`): the goal records it, so its review
      // lineages carry the preset name like a pulse's goals (RL-3), not "-".
      const preset = input.preset && (goal.preset?.name !== input.preset.name || goal.preset.text !== input.preset.text) ? { preset: input.preset } : {};
      const amends = goal.state === "in_progress" || goal.state === "done";
      if (!amends || "preset" in preset) await this.store.saveGoal({ ...goal, ...preset, ...(!amends ? { state: "awaiting_approval" as const } : {}), updatedAt: now });
      await this.emit({ type: "plan.proposed", user: actor.userId, goal: goal.id, payload: { version: plan.version, steps: plan.steps.length } });
      return plan;
    });
    const goal = await this.goalOr404(goalId);
    let warnings: string[] = [];
    if (goal.preset) {
      try {
        warnings = presetWarnings(parsePreset(goal.preset.name, goal.preset.text), input.steps);
      } catch {
        warnings = [`template ${goal.preset.name} could not be read; not compared`];
      }
    }
    const w = warnings.length ? { warnings } : {};
    if (input.approve) return { plan: result, detail: await this.approvePlan(actor, goalId, result.version), ...w };
    return { plan: result, ...w };
  }

  async approvePlan(actor: Actor, goalId: string, version?: number, comment?: string): Promise<GoalDetail> {
    await this.goalTx(async () => {
      const goal = await this.goalOr404(goalId, true);
      if (!canApprove(actor, goal.ownerId)) throw refuse(403, "not-approver", `only the goal owner, approvers or admins can approve ${goal.id}`);
      const plans = await this.store.listPlans(goal.id);
      const plan = version ? plans.find((p) => p.version === version) : plans.filter((p) => p.decision === "pending").at(-1);
      if (!plan) throw refuse(404, "plan-none", `no pending plan for ${goal.id}`);
      if (plan.decision !== "pending") throw refuse(409, "plan-decided", `plan v${plan.version} is already ${plan.decision}`);
      const now = this.now();
      // RL-5 (R-6): pin the plan's new roster keys; a key pinned before keeps its pin.
      const pins = await this.pinAgents(plan.steps, goal.agents ?? {});
      if (pins.problems.length) throw new HubError(422, `the plan has ${pins.problems.length} problem(s): ${pins.problems.join("; ")}`, pins.problems);
      if (Object.keys(pins.agents).length > Object.keys(goal.agents ?? {}).length) await this.store.saveGoal({ ...goal, agents: pins.agents, updatedAt: now });
      await this.store.savePlan({ ...plan, decision: "approved", decidedBy: actor.userId, decidedAt: now, ...(comment ? { comment } : {}) });
      const existing = await this.store.listSteps({ goal: goal.id });
      const m = materialize(goal.id, plan.version, plan.steps, existing, now);
      const design = existing.find((s) => s.kind === "design");
      const changes = [...m.upserts];
      if (design && design.state !== "done") {
        const round = {
          n: (design.rounds?.length ?? 0) + 1,
          user: design.holderUser ?? plan.proposedBy,
          ...(design.holderSid ? { sid: design.holderSid } : {}),
          ...(design.roundStartedAt ?? design.claimedAt ? { startedAt: (design.roundStartedAt ?? design.claimedAt) as number } : {}),
          finishedAt: now,
          outcome: "done" as const,
          summary: `plan v${plan.version} approved by ${actor.userId}`,
          ...(plan.designRef ? { artifacts: [{ path: plan.designRef }] } : {}),
        };
        const d: Step = { ...design, state: "done", outcome: "done", summary: design.summary ?? `plan v${plan.version} approved`, rounds: [...(design.rounds ?? []), round], updatedAt: now };
        delete d.roundStartedAt;
        changes.push(d);
        await this.emit({ type: "step.done", user: actor.userId, goal: goal.id, step: d.id, payload: { summary: d.summary } });
        if (design.offer?.state === "accepted") {
          await this.reportBack(design, design.offer, "offer_done", `MESH: ${design.id} "${design.title}" (offered to ${await this.machineNameOf(design.offer.to.machine)}) is done: ${d.summary ?? ""}`);
        }
      }
      const designSid = design?.holderSid;
      await this.message(
        designSid,
        actor.userId,
        "plan_approved",
        `MESH: plan v${plan.version} for ${goal.id} was approved by ${actor.userId}${comment ? ` (${comment})` : ""}. mesh updated .mesh/goals/${goal.id}/plan.v${plan.version}.yaml with the approval; commit it with the design. The steps are open now.`,
        { goal: goal.id, version: plan.version, ...viaOf(actor) },
      );
      await this.applyApproved(actor, goal, plan, existing, changes, m, now);
    });
    return await this.goalDetail(goalId);
  }

  /**
   * The tail of an approval (inside `goalTx`): save the materialized `changes`, settle steps with
   * `when`, set the goal's state, and emit `plan.approved`, ended offers, ready, skipped, done and
   * dropped steps. Shared by `approvePlan` and RL-3's create-with-plan.
   */
  private async applyApproved(by: { userId: string; via?: string | undefined }, goal: Goal, plan: Plan, existing: readonly Step[], changes: Step[], m: Materialized, now: number): Promise<void> {
    const first = endOffersLeavingReady(existing, changes, now);
    await this.store.saveSteps(first.steps);
    const afterFirst = await this.store.listSteps({ goal: goal.id });
    // RL-2: settle decides new, changed or reset steps with `when` (skipped or ready).
    const settled = await this.settleSteps(afterFirst, now);
    const second = endOffersLeavingReady(afterFirst, settled.changed, now);
    const ready = second.steps;
    await this.store.saveSteps(ready);
    const finalSteps = afterFirst.map((s) => ready.find((x) => x.id === s.id) ?? s);
    const fresh = await this.store.getGoal(goal.id);
    const complete = HubService.goalComplete(fresh ?? goal, finalSteps);
    // RL-28 REQ-REOPEN-2: an approved amendment that adds work reopens a done goal.
    const reopens = (fresh ?? goal).state === "done" && !complete;
    await this.store.saveGoal({ ...(fresh ?? goal), state: complete ? "done" : "in_progress", updatedAt: now });
    await this.emit({ type: "plan.approved", user: by.userId, goal: goal.id, payload: { version: plan.version, ...viaOf(by) } });
    if (reopens) await this.emit({ type: "goal.reopened", user: by.userId, goal: goal.id, payload: { from: "done", to: "in_progress", version: plan.version, ...viaOf(by) } });
    await this.emitOffersEnded(by, [...first.ended, ...second.ended]);
    const finalState = new Map(finalSteps.map((s) => [s.id, s.state]));
    for (const s of [...m.upserts, ...ready].filter((x) => x.state === "ready" && finalState.get(x.id) === "ready")) await this.emitReady(goal.id, s.id);
    await this.emitSkipped(goal.id, settled.skipped);
    // RL-9: a sink stage skipped here still sinks.
    await this.sinkAfter(fresh ?? goal, finalSteps, settled.skipped, now);
    if (complete && (fresh ?? goal).state !== "done") await this.markGoalDone(fresh ?? goal);
    for (const s of m.upserts.filter((x) => x.state === "dropped")) await this.emit({ type: "step.dropped", goal: goal.id, step: s.id });
    for (const s of m.changedForHolder) {
      await this.message(s.holderSid, by.userId, "replan", `MESH: the brief of your step ${s.id} changed in plan v${plan.version}. Call mesh_context to read it.`);
    }
    await this.supersedeReviews(ready.filter((x) => x.state === "ready" && finalState.get(x.id) === "ready").map((x) => x.id), now);
  }

  async revisePlan(actor: Actor, goalId: string, comment: string | undefined): Promise<GoalDetail> {
    await this.goalTx(async () => {
      const goal = await this.goalOr404(goalId, true);
      if (!canApprove(actor, goal.ownerId)) throw refuse(403, "not-approver", `only the goal owner, approvers or admins can revise ${goal.id}`);
      const plan = (await this.store.listPlans(goal.id)).filter((p) => p.decision === "pending").at(-1);
      if (!plan) throw refuse(404, "plan-none", `no pending plan for ${goal.id}`);
      const now = this.now();
      await this.store.savePlan({ ...plan, decision: "revised", decidedBy: actor.userId, decidedAt: now, ...(comment ? { comment } : {}) });
      if (goal.state === "awaiting_approval") await this.store.saveGoal({ ...goal, state: "design", updatedAt: now });
      const design = await this.store.getStep(`${goal.id}.design`);
      await this.message(
        design?.holderSid,
        actor.userId,
        "plan_revised",
        `MESH: plan v${plan.version} for ${goal.id} needs changes: ${comment ?? "(no comment)"}. Update the design and propose again with mesh_plan.${viaText(actor)}`,
        { goal: goal.id, version: plan.version, ...viaOf(actor) },
      );
      await this.emit({ type: "plan.revised", user: actor.userId, goal: goal.id, payload: { version: plan.version, comment, ...viaOf(actor) } });
    });
    return await this.goalDetail(goalId);
  }

  // ---------- steps ----------

  /**
   * Steps, filtered. MM-3: with `ready` and a `viewer`, steps with an open offer to another machine
   * than the viewer's token machine are left out (unless the viewer made the offer), and steps
   * offered to the viewer's machine come first.
   */
  async listSteps(filter: { goal?: string | undefined; ready?: boolean; repo?: string | undefined; mine?: string | undefined }, viewer?: { userId: string; machineId?: string | undefined }): Promise<Step[]> {
    let steps = await this.store.listSteps({ goal: filter.goal, state: filter.ready ? "ready" : undefined, holderUser: filter.mine });
    // RL-4: a debrief is never picked from a ready list (mesh next, mesh_next, the TUI n key, autopilot).
    if (filter.ready) steps = steps.filter((s) => !isDebrief(s.policy));
    if (filter.repo) {
      const want = filter.repo;
      steps = steps.filter((s) => !s.repo || s.repo === want || repoMatches({ id: want, name: want.slice(want.lastIndexOf("/") + 1) }, s.repo) || repoMatches({ id: s.repo, name: s.repo.slice(s.repo.lastIndexOf("/") + 1) }, want));
    }
    if (filter.ready && viewer) {
      const here = (s: Step) => s.offer?.state === "offered" && viewer.machineId !== undefined && s.offer.to.machine === viewer.machineId;
      steps = steps.filter((s) => s.offer?.state !== "offered" || here(s) || s.offer.by === viewer.userId);
      // RL-9: within each part and each goal, finding steps are refilled by severity.
      steps = [...refillBySeverity(steps.filter(here)), ...refillBySeverity(steps.filter((s) => !here(s)))];
    } else if (filter.ready) steps = refillBySeverity(steps);
    return steps;
  }

  /** A step's context. `forAgent`: what the agent holding it may see (blind and reads rules, M4.5). */
  async context(stepId: string, forAgent = false, itemsFrom?: number): Promise<StepContext> {
    return this.store.tx(async () => {
      const step = await this.stepOr404(stepId);
      const goal = await this.goalOr404(step.goal);
      const plan = (await this.store.listPlans(goal.id)).filter((p) => p.decision === "approved").at(-1);
      const deps: Step[] = [];
      for (const d of step.deps) {
        const s = await this.store.getStep(d);
        if (s) deps.push(s);
      }
      const acs = plan?.acs?.length ? (step.policy?.acs?.length ? plan.acs.filter((a) => step.policy?.acs?.includes(a.id)) : plan.acs) : undefined;
      const ctx: StepContext = {
        step,
        goal,
        designRef: plan?.designRef,
        deps: deps.map((d) => ({ id: d.id, title: d.title, state: d.state, summary: d.summary, branch: d.branch, mr: d.mr })),
        notes: await this.store.listNotes(step.id),
        openQuestions: (await this.store.openQuestions()).filter((q) => q.step === step.id),
        ...(acs ? { acs } : {}),
      };
      const inputs = await this.stepInputs(step, goal, itemsFrom);
      if (inputs.length) ctx.inputs = inputs;
      return forAgent ? agentContext(ctx, await this.store.listSteps({ goal: goal.id })) : ctx;
    });
  }

  private async machineOf(actor: Actor, sid: string | undefined): Promise<string | undefined> {
    return (sid ? (await this.store.getSession(sid))?.machineId : undefined) ?? actor.machineId;
  }

  /**
   * Claim a step. MM-3: runs in `goalTx`, so it never erases an offer committed before it. While the
   * step has an open offer: a claim from the target machine is an accept, a claim by the offerer
   * from elsewhere withdraws the offer, any other claim is refused.
   */
  async claimStep(actor: Actor, stepId: string, sid: string | undefined): Promise<Step> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(stepId);
      const offer = step.offer;
      if (offer?.state !== "offered") return await this.claimInTx(actor, step, sid, await this.machineOf(actor, sid));
      const caller = await this.callerMachine(actor, sid);
      this.refuseForeign(caller, sid);
      if (caller.machine && caller.machine.id === offer.to.machine) {
        HubService.refuseHeadlessAccept(step);
        const claimed = await this.claimInTx(actor, step, sid, caller.machine.id);
        return await this.markAccepted(actor, claimed, sid);
      }
      if (actor.userId === offer.by) {
        const claimed = await this.claimInTx(actor, step, sid, await this.machineOf(actor, sid));
        return await this.withdrawOffer(actor, claimed, "claimed by the offerer");
      }
      throw new HubError(409, `${step.id} is offered to ${await this.machineNameOf(offer.to.machine)}`);
    });
  }

  async releaseStep(actor: Actor, stepId: string, note: string | undefined): Promise<Step> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(stepId);
      const goal = await this.goalOr404(step.goal);
      const r = release(step, { userId: actor.userId }, isOwnerOrAdmin(actor, goal.ownerId), this.now());
      if (!r.ok) throw new HubError(r.status, r.error);
      const next: Step = { ...r.step };
      // MM-3: a later holder's work is not reported to the offerer of an accepted offer.
      if (next.offer?.state === "accepted") delete next.offer;
      await this.saveStepFrom(next, step);
      if (note) await this.store.addNote({ step: step.id, user: actor.userId, text: note, at: this.now() });
      await this.emit({ type: "step.released", user: actor.userId, goal: step.goal, step: step.id, payload: { note } });
      // RL-51 REQ-SPL-10: a released debrief is checked at the end of the transaction.
      this.itemWrites.getStore()?.debriefs.set(step.id, "release");
      await this.slotReleased(goal, step, note);
      return next;
    });
  }

  async noteStep(actor: Actor, stepId: string, text: string, sid: string | undefined) {
    return await this.store.tx(async () => {
      const step = await this.stepOr404(stepId);
      const note = await this.store.addNote({ step: step.id, user: actor.userId, ...(sid ? { sid } : {}), text, at: this.now() });
      await this.emit({ type: "step.noted", user: actor.userId, sid, goal: step.goal, step: step.id });
      return note;
    });
  }

  async doneStep(
    actor: Actor,
    stepId: string,
    input: {
      summary: string;
      outcome: "done" | "fail";
      branch?: string | undefined;
      mr?: string | undefined;
      commit?: string | undefined;
      reopen: string[];
      sid?: string | undefined;
      model?: string | undefined;
      artifacts?: { path: string; sha?: string | undefined }[] | undefined;
      /** When the daemon finished it; offline replays keep the real time. */
      at?: number | undefined;
      verdict?: Verdict | undefined;
      findings?: { new: number; repeat: number; regression: number } | undefined;
      blockers?: number | undefined;
      failures?: Failure[] | undefined;
      acs?: Record<string, AcState> | undefined;
      acs_addressed?: string[] | undefined;
      closeAsFail?: true | undefined;
    },
  ): Promise<DoneResult> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(stepId);
      const goal = await this.goalOr404(step.goal);
      if (step.kind === "gate") throw new HubError(409, `${step.id} is a gate: a person decides it (mesh step approve ${step.id})`);
      // RL-2: the record carries the findings of a step with output; it never reopens anything.
      if (step.policy?.output && input.reopen.length) throw new HubError(400, "a step with output: review-record reopens nothing; its record carries the findings");
      const now = input.at !== undefined && input.at <= this.now() && input.at > this.now() - 30 * 86_400_000 ? input.at : this.now();
      const explicit = input.reopen.map((r) => (r.includes(".") ? r : `${step.goal}.${r}`));
      const all = await this.store.listSteps({ goal: step.goal });
      for (const id of explicit) {
        const s = all.find((x) => x.id.toLowerCase() === id.toLowerCase());
        if (!s) throw new HubError(404, `cannot reopen ${id}: no such step`);
        if (s.state !== "done") throw new HubError(409, `cannot reopen ${id}: it is ${s.state}, not done`);
      }
      // A verdict decides the outcome when given (a review that requests changes failed).
      let outcome: "done" | "fail" = input.verdict ? (["changes_requested", "blocked", "fail"].includes(input.verdict) ? "fail" : "done") : input.outcome;
      if (outcome === "done" && explicit.length) throw new HubError(400, "reopen only makes sense with outcome fail");
      if (step.state !== "claimed" && step.state !== "paused") throw new HubError(409, `${step.id} is ${step.state}; claim it first`);
      if (step.holderUser !== actor.userId && !actor.roles.includes("admin")) throw new HubError(403, `${step.id} is held by ${step.holderUser}`);
      // RL-2 (REQ-5): a step with output closes done only with a review record, and always done with one.
      const n = (step.rounds?.length ?? 0) + 1;
      const rec = step.policy?.output ? await this.store.getReview(step.id, n) : undefined;
      if (step.policy?.output && !rec && outcome === "done") {
        throw new HubError(409, `${step.id} needs a review record for round ${n} (output: review-record); submit it with mesh_review, then call mesh_done`);
      }
      // RL-18: a spot check is done only when every sample has a verdict.
      if (goal.spotCheck && step.id === `${goal.id}.check` && outcome === "done" && input.closeAsFail !== true) {
        const k = goal.spotCheck.samples.filter((x) => !x.verdict).length;
        if (k > 0) throw new HubError(409, `${step.id} has ${k} sample(s) without a verdict; record each with mesh_spot_check, then mesh_done`);
      }
      // RL-1: the daemon's close-as-fail (a run that ended without mesh_done) fails the step even
      // with a record in the round: the run never said it was done.
      const closing = input.closeAsFail === true;
      if (closing) outcome = "fail";
      else if (rec) outcome = "done";
      // Criteria exist only when the plan defines them: ids the plan doesn't know are dropped, and a
      // wrong id never fails the call.
      const plan = (await this.store.listPlans(step.goal)).find((p) => p.version === step.planVersion);
      const known = new Set((plan?.acs ?? []).map((a) => a.id));
      const okAc = (id: string) => known.has(id);
      const acs = Object.fromEntries(Object.entries(input.acs ?? {}).filter(([k]) => okAc(k)));
      const addressed = (input.acs_addressed ?? []).filter(okAc);
      const failures = (input.failures ?? []).map((f) => {
        const { ac, ...rest } = f;
        return ac && okAc(ac) ? f : rest;
      });
      const round: Round = {
        n,
        user: actor.userId,
        ...(input.sid ? { sid: input.sid } : {}),
        ...(step.roundStartedAt ?? step.claimedAt ? { startedAt: (step.roundStartedAt ?? step.claimedAt) as number } : {}),
        finishedAt: now,
        outcome,
        summary: input.summary,
        ...(input.model ? { model: input.model } : {}),
        ...(input.artifacts?.length ? { artifacts: input.artifacts.map((a) => ({ path: a.path, ...(a.sha ? { sha: a.sha } : {}) })) } : {}),
        ...(input.branch ? { branch: input.branch } : {}),
        ...(input.mr ? { mr: input.mr } : {}),
        ...(input.commit ? { commit: input.commit } : {}),
        ...(input.verdict ? { verdict: input.verdict } : {}),
        ...(input.findings ? { findings: input.findings } : {}),
        ...(input.blockers !== undefined ? { blockers: input.blockers } : {}),
        ...(failures.length ? { failures } : {}),
        ...(Object.keys(acs).length ? { acs } : {}),
        ...(addressed.length ? { acsAddressed: addressed } : {}),
      };
      // RL-1: the round's hub-stored artifacts, in upload order.
      const artifactIds = (await this.store.listArtifacts({ step: step.id, round: round.n })).map((a) => a.id);
      if (artifactIds.length) round.artifactIds = artifactIds;
      if (rec?.fold) round.fold = rec.fold;
      // RL-4: the pre-read of a debrief in this round.
      if (step.read && step.read.round === n) round.read = { user: step.read.user, at: step.read.at };
      // A recorded round is done: judgeDone's caps, parking and failure routing do not apply.
      const decision = rec && !closing ? ({ action: "done" } as const) : judgeDone(step, round, explicit, plan?.acs);

      if (decision.action === "reject") {
        // Not accepted: the holder keeps the step, the attempt is a round (a second miss parks).
        const kept: Step = { ...step, rounds: [...(step.rounds ?? []), { ...round, outcome: "fail", reconcile: { missing: decision.missing } }], roundStartedAt: now, updatedAt: now };
        await this.saveStepFrom(kept, step);
        await this.emit({ at: now, type: "step.rejected", user: actor.userId, sid: input.sid, goal: step.goal, step: step.id, payload: { reason: decision.reason, missing: decision.missing } });
        return { step: kept, reopened: [], nowReady: [], goalDone: false, rejected: decision.reason };
      }
      if (decision.action === "park") {
        const parked: Step = { ...step, state: "parked", parkedReason: decision.reason, parkedAt: now, summary: input.summary, outcome: "fail", rounds: [...(step.rounds ?? []), { ...round, parked: decision.reason }], updatedAt: now };
        delete parked.holderUser;
        delete parked.holderSid;
        delete parked.holderMachine;
        delete parked.claimedAt;
        delete parked.roundStartedAt;
        await this.saveStepFrom(parked, step);
        await this.emit({ at: now, type: "step.parked", user: actor.userId, sid: input.sid, goal: step.goal, step: step.id, payload: { reason: decision.reason, round: round.n } });
        // RL-31 REQ-SKIP-3: a skip_on_fail stage that parks is skipped (the parked round and event stay).
        if (parked.policy?.skip_on_fail) {
          const skipped = (await this.skipStage(actor.userId, parked, "parked", `skipped: the stage parked: ${decision.reason}`, now)) ?? parked;
          return { step: skipped, reopened: [], nowReady: [], goalDone: false, parked: decision.reason, record: await this.recordOf(skipped, all) };
        }
        return { step: parked, reopened: [], nowReady: [], goalDone: false, parked: decision.reason, record: await this.recordOf(parked, all) };
      }

      const routed = decision.action === "reopen" ? decision.reopen.filter((id) => all.some((x) => x.id === id && x.state === "done")) : [];
      const toReopen = [...new Set([...explicit, ...routed])];
      const fin = finish(step, { userId: actor.userId, sid: input.sid }, { ...input, outcome }, toReopen.length > 0, actor.roles.includes("admin"), now);
      if (!fin.ok) throw new HubError(fin.status, fin.error);
      if (toReopen.length) round.reopen = toReopen;
      const finished: Step = { ...fin.step, rounds: [...(step.rounds ?? []), round] };
      delete finished.roundStartedAt;
      const r = { step: finished };
      let steps = all.map((s) => (s.id === r.step.id ? r.step : s));
      const reopenChanges = reopen(steps, toReopen, now);
      const wanted = new Set(toReopen.map((f) => f.toLowerCase()));
      const reopened = reopenChanges.filter((x) => wanted.has(x.id.toLowerCase()));
      steps = steps.map((s) => reopenChanges.find((x) => x.id === s.id) ?? s);
      const settled = await this.settleSteps(steps, now);
      const ready = settled.changed;
      steps = steps.map((s) => ready.find((x) => x.id === s.id) ?? s);
      const changed = new Map<string, Step>([[r.step.id, r.step], ...reopenChanges.map((s) => [s.id, s] as const), ...ready.map((s) => [s.id, s] as const)]);
      await this.saveStepFrom(r.step, step);
      const others = endOffersLeavingReady(all, [...changed.values()].filter((s) => s.id !== r.step.id), now);
      await this.store.saveSteps(others.steps);
      await this.emitOffersEnded(actor, others.ended);
      await this.emit({
        at: now,
        type: outcome === "done" ? "step.done" : "step.failed",
        user: actor.userId,
        sid: input.sid,
        goal: step.goal,
        step: step.id,
        payload: { summary: input.summary, mr: input.mr, reopen: toReopen, round: round.n, ...(input.commit ? { commit: input.commit } : {}), ...(input.model ? { model: input.model } : {}), ...(input.verdict ? { verdict: input.verdict } : {}), ...(input.failures?.length ? { buckets: input.failures.map((f) => f.bucket) } : {}) },
      });
      if (step.offer?.state === "accepted") {
        const name = await this.machineNameOf(step.offer.to.machine);
        await this.reportBack(step, step.offer, outcome === "done" ? "offer_done" : "offer_failed", `MESH: ${step.id} "${step.title}" (offered to ${name}) ${outcome === "done" ? "is done" : "failed"}: ${input.summary}`);
      }
      const why = reopenText(step, round, input.summary);
      for (const s of reopened) {
        const before = all.find((x) => x.id === s.id);
        await this.emit({ type: "step.reopened", user: actor.userId, goal: step.goal, step: s.id, payload: { by: step.id, reason: why, fixCycles: s.fixCycles, ...(input.failures?.length ? { buckets: input.failures.map((f) => f.bucket) } : {}) } });
        await this.store.addNote({ step: s.id, user: actor.userId, text: `Reopened by ${step.id}: ${why}`, at: now });
        await this.message(before?.holderSid, actor.userId, "reopened", `MESH: step ${s.id} was reopened by ${step.id}: ${why}. Claim it again with mesh_claim to fix it.`);
      }
      const nowReady = [...changed.values()].filter((s) => s.state === "ready").map((s) => s.id);
      for (const id of nowReady) await this.emitReady(step.goal, id);
      await this.emitSkipped(step.goal, settled.skipped, now);
      // RL-9: a sink stage done or skipped now adds the items filed in this goal to its clean-audit goal.
      await this.sinkAfter(goal, steps, [r.step.id, ...settled.skipped], now);
      const goalDone = HubService.goalComplete(goal, steps);
      let files: TrailFile[] | undefined;
      if (goalDone && goal.state !== "done") {
        const doneGoal: Goal = { ...goal, state: "done", updatedAt: now };
        await this.store.saveGoal(doneGoal);
        await this.markGoalDone(doneGoal, now);
        files = [await this.goalYaml(doneGoal)];
      }
      // RL-29: a review this write moved blocked → ready (not one reopened from done) may supersede older ones (last in the transaction).
      await this.supersedeReviews(nowReady.filter((id) => all.find((x) => x.id === id)?.state === "blocked"), now);
      // RL-31 REQ-SKIP-2: a skip_on_fail stage that failed is skipped (the failed round and event stay).
      if (r.step.state === "failed" && r.step.policy?.skip_on_fail) {
        const skipped = (await this.skipStage(actor.userId, r.step, "failed", `skipped: the stage failed: ${input.summary}`, now)) ?? r.step;
        const after = await this.store.listSteps({ goal: step.goal });
        const g = await this.goalOr404(step.goal);
        const ended = g.state === "done" && goal.state !== "done";
        return {
          step: skipped,
          reopened: [],
          nowReady: after.filter((s) => s.state === "ready" && all.find((x) => x.id === s.id)?.state !== "ready").map((s) => s.id),
          goalDone: g.state === "done",
          record: await this.recordOf(skipped, after),
          ...(ended ? { files: [await this.goalYaml(g)] } : {}),
        };
      }
      const record = await this.recordOf(r.step, steps);
      return { step: r.step, reopened: reopened.map((s) => s.id), nowReady, goalDone, record, ...(files ? { files } : {}) };
    });
  }

  /** A person (or a recorded rule) decides a gate step (M4.5). */
  async decideGate(actor: Actor, stepId: string, input: { approve: boolean; comment?: string | undefined; rule?: string | undefined; inputs?: Record<string, unknown> | undefined; reopen?: string[] | undefined }): Promise<DoneResult> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(stepId, true);
      const goal = await this.goalOr404(step.goal);
      if (step.kind !== "gate") throw refuse(409, "not-gate", `${step.id} is not a gate step`);
      if (!canApprove(actor, goal.ownerId)) throw refuse(403, "not-approver", `only the goal owner, approvers or admins decide ${step.id}`);
      if (step.state !== "ready") throw refuse(409, "gate-not-ready", `${step.id} is ${step.state}; a gate is decided when its dependencies are done`);
      const now = this.now();
      const all = await this.store.listSteps({ goal: step.goal });
      const explicit = (input.reopen ?? []).map((r) => (r.includes(".") ? r : `${step.goal}.${r}`));
      if (!input.approve && explicit.length === 0) throw refuse(400, "reopen-required", "rejecting a gate needs the steps to reopen (reopen: [...])");
      for (const id of explicit) if (!all.some((x) => x.id === id && x.state === "done")) throw refuse(409, "reopen-unknown", `cannot reopen ${id}: no such done step`);
      const round: Round = {
        n: (step.rounds?.length ?? 0) + 1,
        user: actor.userId,
        finishedAt: now,
        outcome: input.approve ? "done" : "fail",
        verdict: input.approve ? "approved" : "changes_requested",
        gate: { by: actor.userId, ...(input.rule ? { rule: input.rule } : {}), ...(input.inputs ? { inputs: input.inputs } : {}), ...(input.comment ? { comment: input.comment } : {}) },
        ...(input.comment ? { summary: input.comment } : {}),
        ...(explicit.length ? { reopen: explicit } : {}),
      };
      const decided: Step = { ...step, state: input.approve ? "done" : "blocked", outcome: input.approve ? "done" : "fail", summary: input.comment ?? (input.approve ? "approved" : "changes requested"), rounds: [...(step.rounds ?? []), round], updatedAt: now };
      let steps = all.map((s) => (s.id === step.id ? decided : s));
      const reopenChanges = reopen(steps, explicit, now);
      steps = steps.map((s) => reopenChanges.find((x) => x.id === s.id) ?? s);
      const settled = await this.settleSteps(steps, now);
      const ready = settled.changed;
      steps = steps.map((s) => ready.find((x) => x.id === s.id) ?? s);
      const changed = new Map<string, Step>([[decided.id, decided], ...reopenChanges.map((s) => [s.id, s] as const), ...ready.map((s) => [s.id, s] as const)]);
      await this.saveStepFrom(decided, step);
      const others = endOffersLeavingReady(all, [...changed.values()].filter((s) => s.id !== decided.id), now);
      await this.store.saveSteps(others.steps);
      await this.emitOffersEnded(actor, others.ended);
      await this.emit({ type: input.approve ? "gate.approved" : "gate.rejected", user: actor.userId, goal: step.goal, step: step.id, payload: { gate: step.policy?.gate, rule: input.rule, comment: input.comment, reopen: explicit, ...viaOf(actor) } });
      for (const s of reopenChanges.filter((x) => explicit.includes(x.id))) {
        await this.store.addNote({ step: s.id, user: actor.userId, text: `Reopened by gate ${step.id}: ${input.comment ?? "changes requested"}`, at: now });
        await this.emit({ type: "step.reopened", user: actor.userId, goal: step.goal, step: s.id, payload: { by: step.id, reason: input.comment, fixCycles: s.fixCycles, ...viaOf(actor) } });
      }
      const nowReady = [...changed.values()].filter((s) => s.state === "ready").map((s) => s.id);
      for (const id of nowReady) await this.emitReady(step.goal, id);
      await this.emitSkipped(step.goal, settled.skipped);
      await this.sinkAfter(goal, steps, settled.skipped, now);
      const goalDone = HubService.goalComplete(goal, steps);
      let files: TrailFile[] | undefined;
      if (goalDone && goal.state !== "done") {
        const doneGoal: Goal = { ...goal, state: "done", updatedAt: now };
        await this.store.saveGoal(doneGoal);
        await this.markGoalDone(doneGoal);
        files = [await this.goalYaml(doneGoal)];
      }
      const record = await this.recordOf(decided, steps);
      await this.supersedeReviews(nowReady.filter((id) => all.find((x) => x.id === id)?.state === "blocked"), now);
      return { step: decided, reopened: explicit, nowReady, goalDone, record, ...(files ? { files } : {}) };
    });
  }

  /** A person lets a parked step go on: it waits for its dependencies again, rounds are kept. */
  async resumeStep(actor: Actor, stepId: string, comment: string | undefined): Promise<Step> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(stepId, true);
      let goal = await this.goalOr404(step.goal);
      if (!canApprove(actor, goal.ownerId)) throw refuse(403, "not-approver", `only the goal owner, approvers or admins resume ${step.id}`);
      // RL-58 review r1 F2: a closed step of a dropped goal stays closed; one whose close completed the goal reopens it.
      if (step.closed && goal.state === "dropped") throw refuse(409, "goal-closed", `${goal.id} is dropped`);
      // RL-28 REQ-REOPEN-8: a done goal the hub opened (pulse, clean-audit, calibration, spot-check) is not reopened.
      if (step.closed && goal.state === "done" && !reopenable(goal)) throw refuse(409, "goal-closed", `${goal.id} is done and was opened by the hub; it is not reopened`);
      // RL-58: a step closed as overridden is resumed too.
      if (step.state !== "parked" && step.state !== "failed" && !(step.state === "skipped" && step.closed)) throw refuse(409, "step-not-resumable", `${step.id} is ${step.state}, not parked or failed`);
      const was = step.closed ? step.summary : step.parkedReason;
      const now = this.now();
      if (step.closed && goal.state === "done") {
        goal = { ...goal, state: "in_progress", updatedAt: now };
        await this.store.saveGoal(goal);
        await this.store.addNote({ step: step.id, user: actor.userId, text: `reopened by @${actor.userId}: resume of closed ${step.id}`, at: now });
        await this.emit({ type: "goal.reopened", user: actor.userId, goal: goal.id, step: step.id, payload: { from: "done", to: "in_progress", ...viaOf(actor) } });
      }
      const next: Step = { ...step, state: "blocked", updatedAt: now };
      if (step.closed) {
        delete next.summary;
        if (step.closed.summary !== undefined) next.summary = step.closed.summary;
      }
      delete next.closed;
      delete next.parkedReason;
      delete next.parkedAt;
      delete next.outcome;
      delete next.stoppedRun;
      const before = await this.store.listSteps({ goal: step.goal });
      const all = before.map((s) => (s.id === step.id ? next : s));
      const settled = await this.settleSteps(all, now);
      const ready = settled.changed;
      const final = ready.find((x) => x.id === step.id) ?? next;
      await this.saveStepFrom(final, step);
      const others = endOffersLeavingReady(before, ready.filter((x) => x.id !== step.id), now);
      await this.store.saveSteps(others.steps);
      await this.emitOffersEnded(actor, others.ended);
      await this.store.addNote({ step: step.id, user: actor.userId, text: `Resumed by ${actor.userId}${comment ? `: ${comment}` : ""} (was: ${was ?? step.state})`, at: now });
      await this.emit({ type: "step.resumed", user: actor.userId, goal: step.goal, step: step.id, payload: { comment, was, ...viaOf(actor) } });
      if (final.state === "ready") await this.emitReady(step.goal, step.id);
      await this.emitSkipped(step.goal, settled.skipped);
      const after = all.map((s) => ready.find((x) => x.id === s.id) ?? s);
      await this.sinkAfter(goal, after, settled.skipped, now);
      if (HubService.goalComplete(goal, after) && goal.state !== "done") {
        await this.store.saveGoal({ ...goal, state: "done", updatedAt: now });
        await this.markGoalDone(goal);
      }
      const answer = (await this.store.getStep(step.id)) ?? final;
      await this.supersedeReviews(ready.filter((x) => x.state === "ready").map((x) => x.id), now);
      return answer;
    });
  }

  /**
   * RL-22: a person parks a claimed or paused step by hand. The holder is told to stop (one inbox
   * message); no process is signalled, no round is added and no outcome is set.
   */
  async parkStep(actor: Actor, stepId: string, reason: string): Promise<Step> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(stepId, true);
      const goal = await this.goalOr404(step.goal);
      if (goal.state === "done" || goal.state === "dropped") throw refuse(409, "goal-closed", `${goal.id} is ${goal.state}`);
      if (!canApprove(actor, goal.ownerId)) throw refuse(403, "not-approver", `only the goal owner, approvers or admins park ${step.id}`);
      if (step.kind === "gate") throw refuse(409, "step-gate", `${step.id} is a gate step; a gate is decided, not parked`);
      if (isDebrief(step.policy)) throw refuse(409, "step-debrief", `${step.id} is a debrief step; a debrief is not parked by hand`);
      if (step.state === "parked") throw refuse(409, "step-parked", `${step.id} is already parked`);
      if (step.state !== "claimed" && step.state !== "paused") throw refuse(409, "step-not-parkable", `${step.id} is ${step.state}; only a claimed or paused step is parked by hand`);
      const now = this.now();
      const parkedReason = `operator: ${reason}`;
      const parked: Step = { ...step, state: "parked", parkedReason, parkedAt: now, updatedAt: now };
      delete parked.holderUser;
      delete parked.holderSid;
      delete parked.holderMachine;
      delete parked.claimedAt;
      delete parked.roundStartedAt;
      await this.saveStepFrom(parked, step);
      await this.emit({
        at: now,
        type: "step.parked",
        user: actor.userId,
        goal: step.goal,
        step: step.id,
        payload: { reason: parkedReason, operator: true, was: step.state, ...(step.holderUser ? { holder: step.holderUser } : {}), ...viaOf(actor) },
      });
      await this.message(
        step.holderSid,
        actor.userId,
        "parked",
        `MESH: @${actor.userId} parked step ${step.id}: ${reason}. Stop working on it; your notes are kept. A person resumes it (mesh step resume ${step.id}).${viaText(actor)}`,
        { step: step.id, ...viaOf(actor) },
      );
      return parked;
    });
  }

  /**
   * RL-58 `POST /v1/steps/:id/close`: a person closes a ready, blocked, failed, parked or paused step as
   * overridden. It becomes `skipped` through RL-31's skip path (offer withdrawn, dependents settled) and
   * keeps `closed`, which `settle` and `reopen` respect; resume undoes it.
   */
  async closeStep(actor: Actor, stepId: string, reason: string): Promise<{ step: string; state: "skipped" }> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(stepId, true);
      const goal = await this.goalOr404(step.goal);
      if (goal.state === "done" || goal.state === "dropped") throw refuse(409, "goal-closed", `${goal.id} is ${goal.state}`);
      if (!canApprove(actor, goal.ownerId)) throw refuse(403, "not-approver", `only the goal owner, approvers or admins close ${step.id}`);
      if (step.state === "claimed") throw refuse(409, "step-held", `${step.id} is claimed by @${step.holderUser ?? "?"}; park it (mesh step park ${step.id}) or stop its run first`);
      if (!CLOSABLE_STATES.has(step.state)) throw refuse(409, "step-not-closable", `${step.id} is ${step.state}; only a ready, blocked, failed, parked or paused step is closed`);
      const now = this.now();
      const cur: Step = { ...step, closed: { by: actor.userId, reason, at: now, was: step.state, ...(step.summary !== undefined ? { summary: step.summary } : {}) } };
      const skipped = await this.skipStage(actor.userId, cur, "closed", `closed by @${actor.userId}: ${reason}`, now, { text: reason, was: step.state, ...viaOf(actor) });
      if (!skipped) throw refuse(409, "step-changed", `${step.id} changed meanwhile; try again`);
      await this.store.addNote({ step: step.id, user: actor.userId, text: `Closed by ${actor.userId}: ${reason} (was: ${step.state})`, at: now });
      return { step: step.id, state: "skipped" };
    });
  }

  /**
   * RL-26 `POST /v1/steps/:id/stop-run`: park a step held by a headless run (RL-22's park effect,
   * reason `stopped: <reason>`) and ask the run's machine to kill the run (one `run_stop` message).
   * Rights: `canApprove` (under act-for the goal owner only), or the holder machine's owner with
   * their own token.
   */
  async stopRun(actor: Actor, id: string, reason: string): Promise<{ step: Step; message: number; online: boolean }> {
    return await this.goalTx(async () => {
      const step = await this.stepOrRefuse(id);
      const goal = await this.goalOr404(step.goal);
      if (goal.state === "done" || goal.state === "dropped") throw refuse(409, "goal-closed", `${goal.id} is ${goal.state}`);
      const machine = step.holderMachine ? await this.store.getMachine(step.holderMachine) : undefined;
      const ownMachine = !actor.via && machine !== undefined && machine.userId === actor.userId;
      if (!canApprove(actor, goal.ownerId) && !ownMachine) throw refuse(403, "not-approver", `only the goal owner, approvers or admins stop the run of ${step.id}`);
      const held = (step.state === "claimed" || step.state === "paused") && step.holderMachine !== undefined;
      const accepted = step.holderSid === undefined && step.offer?.state === "accepted" && step.offer.mode === "headless" && step.offer.to.machine === step.holderMachine;
      if (!held || !machine || !((await this.runHeld(step)) || accepted)) {
        throw refuse(409, "not-a-run", `${step.id} is not held by a headless run; park it instead (mesh step park ${step.id})`);
      }
      if (machine.runStop !== true) throw refuse(409, "run-stop-unsupported", `${machineName(machine)} runs an older mesh that cannot stop a run; park the step and ask ${machine.userId} to upgrade`);
      const now = this.now();
      const runId = (await this.store.eventsFor({ step: step.id })).filter((e) => e.type === "run.started").at(-1)?.payload?.runId;
      const via = viaOf(actor);
      const stoppedRun = { machine: machine.id, holder: step.holderUser ?? machine.userId, at: now, by: actor.userId, ...(typeof runId === "string" ? { runId } : {}), ...via };
      const next: Step = { ...step, state: "parked", parkedReason: `stopped: ${reason}`, parkedAt: now, stoppedRun, updatedAt: now };
      for (const f of ["holderUser", "holderSid", "holderMachine", "claimedAt", "pausedAt", "roundStartedAt"] as const) delete next[f];
      await this.saveStepFrom(next, step);
      const mark = markOf(actor);
      const data = { step: step.id, goal: step.goal, reason, by: actor.userId, ...(typeof runId === "string" ? { runId } : {}), ...via, ...mark };
      const message = await this.machineMessage(machine.id, actor.userId, "run_stop", `MESH: @${actor.userId} stopped the headless run of ${step.id}: ${reason}${actor.via ? ` (via ${actor.via})` : ""}${markText(actor)}`, data);
      await this.emit({ type: "run.stop_requested", user: actor.userId, goal: step.goal, step: step.id, payload: { machine: machine.id, ...(typeof runId === "string" ? { runId } : {}), reason, ...via, ...mark } });
      await this.emit({
        type: "step.parked",
        user: actor.userId,
        goal: step.goal,
        step: step.id,
        payload: { reason: `stopped: ${reason}`, operator: true, stopped: true, was: step.state, ...(step.holderUser ? { holder: step.holderUser } : {}), ...via, ...mark },
      });
      // RL-31 REQ-SKIP-3: a stop-run of a skip_on_fail stage is final: the stage is skipped.
      const final = next.policy?.skip_on_fail ? ((await this.skipStage(actor.userId, next, "parked", `skipped: the stage parked: stopped: ${reason}`, now)) ?? next) : next;
      return { step: final, message, online: now - machine.lastSeen < ONLINE_MS };
    });
  }

  /**
   * RL-26 `POST /v1/sessions/:sid/stop`: ask the session's machine to interrupt or end it (one
   * machine-wide `stop` message). Only on a machine whose owner allowed remote stops; the session's
   * owner, `canApprove` on the goal of its step (under act-for the goal owner only), or an admin.
   */
  async stopSession(actor: Actor, sid: string, mode: "interrupt" | "end", reason: string): Promise<{ message: number; online: boolean }> {
    return await this.store.tx(async () => {
      const hs = await this.store.getSession(sid);
      if (!hs) throw refuse(404, "session-unknown", `no session ${sid}`);
      const s = hs.session;
      if (s.state === "ended") throw refuse(409, "session-ended", `${sid} has ended`);
      if (s.kind === "print") throw refuse(409, "session-is-run", `${sid} is a headless run; stop it with mesh stop <step>`);
      const goalId = s.step ? (await this.store.getStep(s.step))?.goal : undefined;
      const goal = goalId ? await this.store.getGoal(goalId) : undefined;
      const allowed = hs.userId === actor.userId || (goal !== undefined && canApprove(actor, goal.ownerId)) || actor.roles.includes("admin");
      if (!allowed) throw refuse(403, "not-allowed", `only the owner of ${sid}, the goal's approvers or an admin stop it`);
      const machine = await this.store.getMachine(hs.machineId);
      if (!machine || machine.remoteStop !== true) {
        const name = machine ? machineName(machine) : hs.machineId;
        throw refuse(409, "stop-refused", `${name}'s owner has not allowed remote stops; ask ${machine?.userId ?? hs.userId} to stop it`);
      }
      if (s.agent === "opencode") throw refuse(409, "stop-unsupported", `${sid} is an OpenCode session; mesh does not stop it`);
      const via = viaOf(actor);
      const message = await this.machineMessage(
        machine.id,
        actor.userId,
        "stop",
        `MESH: @${actor.userId} asks to ${mode} session ${sessionName(s)}: ${reason}${actor.via ? ` (via ${actor.via})` : ""}`,
        { sid, mode, reason, by: actor.userId, ...via },
      );
      await this.emit({ type: "session.stop_requested", user: actor.userId, sid, payload: { machine: machine.id, mode, reason, ...(s.step ? { step: s.step } : {}), ...via } });
      return { message, online: this.now() - machine.lastSeen < ONLINE_MS };
    });
  }

  async takeStep(actor: Actor, stepId: string, sid: string | undefined): Promise<Step> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(stepId);
      const goal = await this.goalOr404(step.goal);
      await this.refuseNonAssignee(actor, step, goal);
      const holder = await this.sessionOf(step.holderSid);
      const stalledSince = holder?.state === "stalled" ? (holder.lastStopAt ?? holder.lastEventAt) : undefined;
      const previous = step.holderUser;
      const previousSid = step.holderSid;
      const r = takeOver(step, { userId: actor.userId, sid, machine: await this.machineOf(actor, sid) }, {
        privileged: isOwnerOrAdmin(actor, goal.ownerId),
        stalledSince,
        now: this.now(),
        rules: { takeoverAfterMs: this.config.thresholds.takeoverAfterMs },
      });
      if (!r.ok) throw new HubError(r.status, r.error);
      const taken: Step = { ...r.step };
      // MM-3: a later holder's work is not reported to the offerer of an accepted offer.
      if (taken.offer?.state === "accepted") delete taken.offer;
      await this.saveStepFrom(taken, step);
      if (previous && previous !== actor.userId) {
        await this.emit({ type: "step.taken_over", user: actor.userId, sid, goal: step.goal, step: step.id, payload: { from: previous } });
        await this.message(previousSid, actor.userId, "taken_over", `MESH: ${actor.userId} took over step ${step.id}. Stop working on it; your notes are kept.`);
      }
      return taken;
    });
  }

  // ---------- questions and messages ----------

  async ask(actor: Actor, input: { text: string; sid?: string | undefined; step?: string | undefined }): Promise<Question> {
    return await this.store.tx(async () => {
      const step = input.step ? await this.store.getStep(input.step) : undefined;
      const owner = step ? (await this.store.getGoal(step.goal))?.ownerId : undefined;
      // MM-3: the offerer of an accepted offer may answer questions on the step.
      const offer = step?.offer?.state === "accepted" ? step.offer : undefined;
      const q = await this.store.addQuestion({
        ...(step ? { step: step.id } : {}),
        ...(input.sid ? { sid: input.sid } : {}),
        fromUser: actor.userId,
        toUsers: [...new Set([actor.userId, ...(owner ? [owner] : []), ...(offer ? [offer.by] : [])])],
        text: input.text,
        at: this.now(),
      });
      await this.emit({ type: "question.asked", user: actor.userId, sid: input.sid, goal: step?.goal, step: step?.id, payload: { question: q.id } });
      if (step && offer) {
        const name = await this.machineNameOf(offer.to.machine);
        await this.reportBack(step, offer, "offer_question", `MESH: question on ${step.id} (offered to ${name}) from @${actor.userId}: ${input.text}. Answer with: mesh answer ${q.id} <text>`);
      }
      return q;
    });
  }

  async answer(actor: Actor, id: number, text: string): Promise<Question> {
    return await this.store.tx(async () => {
      const q = await this.store.getQuestion(id);
      if (!q) throw refuse(404, "question-unknown", `no question ${id}`);
      if (q.answer !== undefined) throw refuse(409, "question-answered", `question ${id} is already answered`);
      if (!q.toUsers.includes(actor.userId) && !actor.roles.includes("admin")) throw refuse(403, "not-addressed", `question ${id} is not addressed to you`);
      const answered: Question = { ...q, answer: text, answeredBy: actor.userId, answeredAt: this.now() };
      await this.store.saveQuestion(answered);
      await this.message(q.sid, actor.userId, "answer", `MESH: answer from ${actor.userId} to your question "${q.text}": ${text}${viaText(actor)}`, actor.via ? viaOf(actor) : undefined);
      await this.emit({ type: "question.answered", user: actor.userId, step: q.step, payload: { question: id, ...viaOf(actor) } });
      return answered;
    });
  }

  async say(actor: Actor, input: { toSid?: string | undefined; to?: string | undefined; toStep?: string | undefined; text: string }): Promise<MessageResult> {
    return await this.store.tx(async () => {
      if (input.toSid === undefined && input.to !== undefined) {
        // MM-4: `<machine>/<session>`, resolved like an assign target (only visible sessions match).
        const t = await this.resolveTarget(actor, input.to);
        if (!t.session) throw new HubError(400, "say needs a session: <machine>/<session>");
        const target = t.session.session.sid;
        const id = await this.message(target, actor.userId, "say", input.text, actor.via || actor.proposedBy ? { ...viaOf(actor), ...markOf(actor) } : undefined);
        if (id === undefined) throw refuse(404, "session-unknown", `session ${target} is not live on any machine`);
        await this.emit({ type: "message.sent", user: actor.userId, sid: target, payload: { id, ...viaOf(actor), ...markOf(actor) } });
        return { id, toSid: target, to: `${machineName(t.machine)}/${sessionName(t.session.session)}` };
      }
      const sid = input.toSid ?? (input.toStep ? (await this.stepOr404(input.toStep, true)).holderSid : undefined);
      if (!sid) throw refuse(409, "step-unheld", `${input.toStep} has no session holding it`);
      if (input.toSid !== undefined) {
        // MM-1: a session the caller cannot see answers like an unknown one; nothing is queued.
        const hs = await this.store.getSession(input.toSid);
        const share = hs ? (await this.store.getMachine(hs.machineId))?.share : undefined;
        if (hs && !sessionVisible(actor.userId, { userId: hs.userId, step: hs.session.step }, share)) throw refuse(404, "session-unknown", `session ${sid} is not live on any machine`);
      }
      const id = await this.message(sid, actor.userId, "say", input.text, actor.via || actor.proposedBy ? { ...viaOf(actor), ...markOf(actor) } : undefined);
      if (id === undefined) throw refuse(404, "session-unknown", `session ${sid} is not live on any machine`);
      await this.emit({ type: "message.sent", user: actor.userId, sid, payload: { id, ...viaOf(actor), ...markOf(actor) } });
      return { id, toSid: sid };
    });
  }

  // ---------- daemon sync and inbox ----------

  async sync(actor: Actor, req: SyncRequest): Promise<SyncResponse> {
    if (!actor.machineId) throw new HubError(403, "sync needs a device token (mesh login)");
    const machine = actor.machineId;
    return await this.store.tx(async () => {
      const now = this.now();
      let accepted = 0;
      for (const e of req.events) {
        const payload: Record<string, unknown> = { ...e.payload, machine };
        // RL-30 REQ-STRIAL-2: the hub, not the daemon, says whether a run or skill use is trial work.
        if (e.type === "agent.finished" || e.type === "session.skill_used") {
          delete payload.trial;
          if (await this.trialGoal(undefined, e.step)) payload.trial = true;
        }
        const seq = await this.store.appendEvent({ id: e.id, at: e.at, type: e.type, user: actor.userId, sid: e.sid, step: e.step, payload });
        if (seq !== undefined) {
          accepted++;
          this.store.afterCommit(() => this.bus.publish({ type: "changed", seq }));
        }
      }
      const notHeld: { sid: string; step: string }[] = [];
      for (const s of req.sessions) {
        const existing = await this.store.getSession(s.sid);
        if (existing && existing.userId !== actor.userId) continue; // never overwrite another user's session
        // RL-14: state time stays on the machine; the hub keeps it per (step, sid) only.
        const { stateTime: _local, ...rest } = s;
        await this.store.upsertSession(rest, actor.userId, machine, now);
        if (s.step !== undefined) {
          const st = await this.store.getStep(s.step);
          if (!st || !heldBy(st, s.sid, actor.userId, machine)) notHeld.push({ sid: s.sid, step: s.step });
        }
      }
      // RL-14: absolute state time per (step, sid); a bad entry is skipped, never failing the sync.
      for (const raw of req.stateTime ?? []) {
        const p = StateTimeReport.safeParse(raw);
        if (!p.success) continue;
        const r = p.data;
        const st = await this.store.getStep(r.step);
        if (!st) continue;
        const owner = await this.store.getSession(r.sid);
        if (owner && owner.userId !== actor.userId) continue;
        await this.store.putStepTime({ step: st.id, sid: r.sid, goal: st.goal, userId: actor.userId, machineId: machine, asOf: r.asOf, days: r.days });
      }
      // A sync lists all the sessions the machine shares, so one it no longer lists (it dropped its
      // step, or the machine went back to sharing step holders only) leaves the live view. The row
      // stays: messages to a former holder and the time rules still read it.
      await this.store.unlistSessions(machine, req.sessions.map((s) => s.sid));
      const facts = req.machine
        ? {
            share: req.machine.share,
            ...(req.machine.repos ? { repos: req.machine.repos } : {}),
            ...(req.machine.accept ? { accept: req.machine.accept } : {}),
            ...(req.machine.headless !== undefined ? { headless: req.machine.headless } : {}),
            // RL-26: absent means false, so a downgraded daemon clears them.
            remoteStop: req.machine.remoteStop === true,
            teamOffers: req.machine.teamOffers === true,
            runStop: req.machine.runStop === true,
            runPush: req.machine.runPush === true,
            runActivity: req.machine.runActivity === true,
          }
        : undefined;
      const prior = facts ? await this.store.getMachine(machine) : undefined;
      await this.store.touchMachine(machine, now, req.counts, facts);
      const stored = await this.store.getMachine(machine);
      if (facts && prior && ((prior.remoteStop === true) !== facts.remoteStop || (prior.teamOffers === true) !== facts.teamOffers)) {
        await this.emit({ type: "machine.consent_changed", user: prior.userId, payload: { machine, remoteStop: facts.remoteStop, teamOffers: facts.teamOffers } });
      }
      // RL-5: agent files of the machine's repos; reports outside its inventory are dropped.
      if (req.machine?.agents !== undefined) {
        const inventory = new Set((stored?.repos ?? []).map((r) => r.id));
        const kept = req.machine.agents.filter((a) => inventory.has(a.repo));
        if (await this.store.replaceMachineAgents(machine, kept, now)) {
          await this.emit({ type: "agents.reported", user: actor.userId, payload: { machine, count: kept.length } });
        }
      }
      // MM-1: the stored share level tells the daemon this hub applies the visibility rule.
      const share = stored?.share;
      // RL-14: present when the body has a step-holding session (an empty list unmarks them all).
      // RL-24: the fleet pause, so the daemon starts no queued headless run while it lasts.
      const paused = HubService.pauseOf(await this.store.getFleetPause());
      // RL-48 REQ-PIN-5: the person's aide pin, after this sync's `touchMachine`.
      const aide = HubService.pinView(await this.store.listMachines({ userId: actor.userId }), now);
      return { accepted, ...(share ? { share } : {}), ...(req.sessions.some((s) => s.step !== undefined) ? { notHeld } : {}), paused, aide };
    });
  }

  async inbox(actor: Actor): Promise<InboxMessage[]> {
    if (!actor.machineId) throw new HubError(403, "inbox needs a device token");
    return (await this.store.inbox(actor.machineId)).map((m) => ({ id: m.id, toSid: m.toSid, kind: m.kind, text: m.text, fromUser: m.fromUser, createdAt: m.createdAt, ...(m.data ? { data: m.data } : {}) }));
  }

  async ack(actor: Actor, id: number, state: "delivered" | "failed", method: string | undefined): Promise<boolean> {
    if (!actor.machineId) throw new HubError(403, "ack needs a device token");
    const machine = actor.machineId;
    return await this.store.tx(async () => {
      const ok = await this.store.ackMessage(id, machine, state, method, this.now());
      if (!ok) return false;
      await this.emit({ type: "message.delivered", user: actor.userId, payload: { id, state, method } });
      // RL-26: the first ack of a stop says how it ended.
      const m = await this.store.getMessage(id);
      const d = m?.data ?? {};
      const str = (v: unknown) => (typeof v === "string" ? v : undefined);
      const base = { machine, outcome: method ?? state, state, by: str(d.by) ?? m?.fromUser, ...(str(d.via) ? { via: str(d.via) } : {}) };
      if (m?.kind === "run_stop") {
        const step = str(d.step);
        await this.emit({ type: "run.stopped", user: actor.userId, goal: str(d.goal), step, payload: { ...base, step, ...(str(d.runId) ? { runId: str(d.runId) } : {}) } });
      } else if (m?.kind === "stop") {
        await this.emit({ type: "session.stopped", user: actor.userId, sid: str(d.sid), payload: { ...base, sid: str(d.sid), mode: str(d.mode) } });
      }
      return true;
    });
  }

  // ---------- alerts (RL-25) ----------

  /**
   * RL-25: an Alertmanager webhook. Each alert's person (`labels.person`, an exact user id) is
   * notified on their machines seen in the last 14 days, once per episode (fingerprint and
   * `startsAt`), again after 4 hours, and told when it resolves. One transaction under the
   * serialize lock, so replicas and Alertmanager peers decide from one current row.
   */
  async alertWebhook(actor: Actor, readBody: () => Promise<unknown>): Promise<AlertWebhookResult> {
    if (!actor.roles.includes("service") || actor.roles.includes("member")) throw refuse(403, "service-only", "only a service token posts alerts");
    const raw = await readBody();
    const version = raw !== null && typeof raw === "object" ? (raw as { version?: unknown }).version : undefined;
    if (typeof version === "string" && version !== "4") throw refuse(400, "alert-version", `webhook version ${version} is not supported; expected 4`);
    const parsed = AlertWebhook.safeParse(raw);
    if (!parsed.success) throw new HubError(400, "invalid alert webhook body", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`), "alert-body");
    const now = this.now();
    return await this.goalTx(async () => {
      const r: AlertWebhookResult = { received: parsed.data.alerts.length, notified: 0, reminded: 0, resolved: 0, suppressed: 0, skipped: [] };
      for (const a of parsed.data.alerts) await this.alertOne(actor.userId, a, now, r);
      return r;
    });
  }

  /** RL-25: one alert of a webhook (inside its transaction); counts it in `r`. */
  private async alertOne(service: string, a: AlertItem, now: number, r: AlertWebhookResult): Promise<void> {
    const skip = (reason: AlertWebhookResult["skipped"][number]["reason"]) => void r.skipped.push({ fingerprint: a.fingerprint, reason });
    const person = (a.labels.person ?? "").trim();
    if (!person) return skip("no-person");
    const user = await this.store.getUser(person);
    if (!user || user.roles.includes("service")) return skip("person-unknown");
    const startsAt = Date.parse(a.startsAt);
    const row = await this.store.getAlertEpisode(a.fingerprint, person);
    const info = alertInfo(a);
    const sameEpisode = row !== undefined && row.startsAt === startsAt;
    if (a.status === "resolved") {
      // Only the row's own episode resolves: a late resolve of an earlier one changes nothing.
      if (row?.state !== "firing" || !sameEpisode) return void r.suppressed++;
      await this.cancelNotices(row, now);
      const delivered: string[] = [];
      for (const n of row.notices) if (!delivered.includes(n.machine) && (await this.store.getMessage(n.message))?.state === "delivered") delivered.push(n.machine);
      for (const m of delivered) await this.machineMessage(m, service, "alert", `MESH ALERT resolved: ${info.summary}`, this.alertData(a, info, startsAt, "resolved", false));
      await this.store.saveAlertEpisode({ ...row, state: "resolved", resolvedAt: now, updatedAt: now });
      await this.emitAlert(service, a, info, person, startsAt, "resolved", false, delivered);
      r.resolved++;
      return;
    }
    // A late repeat of a resolved episode, or a repeat within the reminder interval.
    if (sameEpisode && (row.state === "resolved" || now - row.notifiedAt < ALERT_REMIND_MS)) return void r.suppressed++;
    const machines = (await this.store.listMachines({ userId: person })).filter((m) => m.lastSeen >= now - ALERT_RECIPIENT_MS).map((m) => m.id);
    if (machines.length === 0) return skip("no-machine");
    const reminder = sameEpisode && row.state === "firing";
    if (row) await this.cancelNotices(row, now);
    const text = `MESH ALERT${info.severity ? ` ${info.severity.toUpperCase()}` : ""}: ${info.summary}`;
    const queued: AlertEpisodeRow["notices"] = [];
    for (const m of machines) queued.push({ machine: m, message: await this.machineMessage(m, service, "alert", text, this.alertData(a, info, startsAt, "firing", reminder)) });
    await this.store.saveAlertEpisode({
      fingerprint: a.fingerprint,
      person,
      state: "firing",
      startsAt,
      updatedAt: now,
      ...(info.alertname ? { alertname: info.alertname } : {}),
      ...(info.severity ? { severity: info.severity } : {}),
      summary: info.summary,
      notifiedAt: now,
      notices: reminder && row ? [...row.notices, ...queued] : queued,
    });
    await this.emitAlert(service, a, info, person, startsAt, "firing", reminder, machines);
    if (reminder) r.reminded++;
    else r.notified++;
  }

  /** RL-25: cancel the notices of an episode that are still pending. */
  private async cancelNotices(row: AlertEpisodeRow, now: number): Promise<void> {
    for (const n of row.notices) await this.store.cancelMessage(n.message, now);
  }

  private alertData(a: AlertItem, info: AlertInfo, startsAt: number, status: "firing" | "resolved", reminder: boolean): Record<string, unknown> {
    const { alertname, severity, summary, runbook, dashboard, url } = info;
    return { alert: defined({ fingerprint: a.fingerprint, status, reminder, alertname, severity, summary, startsAt, runbook, dashboard, url }) };
  }

  private async emitAlert(service: string, a: AlertItem, info: AlertInfo, person: string, startsAt: number, status: "firing" | "resolved", reminder: boolean, machines: string[]): Promise<void> {
    const payload = defined({ fingerprint: a.fingerprint, person, status, reminder, alertname: info.alertname, severity: info.severity, startsAt, machines });
    await this.emit({ type: "alert.notified", user: service, payload });
  }

  // ---------- views ----------

  async attentionFor(viewer: Actor): Promise<Attention[]> {
    return this.store.tx(async () => {
      const out: Attention[] = [];
      const goals = await this.store.listGoals();
      // RL-58 REQ-NY-1: nothing of a done or dropped goal is listed.
      const closedGoals = new Set(goals.filter((g) => g.state === "done" || g.state === "dropped").map((g) => g.id));
      const stepGoal = new Map((await this.store.listSteps()).map((s) => [s.id, s.goal] as const));
      const ofClosedGoal = (step: string | undefined) => step !== undefined && closedGoals.has(stepGoal.get(step) ?? "");
      for (const g of goals) {
        if (g.state === "awaiting_approval" && canApprove(viewer, g.ownerId)) {
          const plan = (await this.store.listPlans(g.id)).filter((p) => p.decision === "pending").at(-1);
          out.push({ kind: "approval", text: `Plan v${plan?.version ?? "?"} for ${g.id} "${g.title}" awaits approval`, goal: g.id, at: plan?.proposedAt ?? g.updatedAt, ...(plan ? { planVersion: plan.version } : {}) });
        }
      }
      const machines = await this.store.listMachines();
      const nameOf = (id: string) => {
        const m = machines.find((x) => x.id === id);
        return m ? machineName(m) : id;
      };
      const myMachines = new Set(machines.filter((m) => m.userId === viewer.userId).map((m) => m.id));
      // RL-59 F1 N4: the steps of a goal are read once per goal, not once per ready gate.
      const goalSteps = new Map<string, Promise<Step[]>>();
      const stepsOf = (goal: string): Promise<Step[]> => {
        let p = goalSteps.get(goal);
        if (!p) goalSteps.set(goal, (p = this.store.listSteps({ goal })));
        return p;
      };
      for (const s of await this.store.listSteps({ state: "ready" })) {
        if (closedGoals.has(s.goal)) continue;
        const g = goals.find((x) => x.id === s.goal);
        if (s.kind === "gate" && g && canApprove(viewer, g.ownerId)) {
          const done = (await stepsOf(s.goal)).filter((x) => x.state === "done" && s.deps.includes(x.id)).map((x) => x.id);
          out.push({ kind: "approval", text: `Gate ${s.policy?.gate ?? s.id} for ${s.goal} "${g.title}" waits for a decision`, goal: s.goal, step: s.id, at: s.updatedAt, rejectCommand: gateRejectCommand(s.id, done) });
        }
        const o = s.offer;
        if (o?.state === "offered" && myMachines.has(o.to.machine)) {
          out.push({ kind: "offer", text: `@${o.by} offers ${s.id} "${s.title}" to ${nameOf(o.to.machine)}`, goal: s.goal, step: s.id, at: o.at });
        }
        if (o?.state === "expired" && o.by === viewer.userId) {
          out.push({ kind: "offer_expired", text: `the offer of ${s.id} to ${nameOf(o.to.machine)} expired; it is ready again`, goal: s.goal, step: s.id, at: o.decidedAt ?? s.updatedAt });
        }
      }
      for (const q of await this.store.openQuestions()) {
        if (q.toUsers.includes(viewer.userId) && !ofClosedGoal(q.step)) out.push({ kind: "question", text: `${q.fromUser} asks: ${q.text}`, step: q.step, sid: q.sid, question: q.id, at: q.at });
      }
      const owned = new Set(goals.filter((g) => g.ownerId === viewer.userId).map((g) => g.id));
      for (const s of await this.store.listSteps()) {
        const mine = owned.has(s.goal) || s.holderUser === viewer.userId;
        if (!mine || closedGoals.has(s.goal)) continue;
        if (s.state === "failed") out.push({ kind: "failed", text: `${s.id} failed: ${s.summary ?? ""}`, goal: s.goal, step: s.id, at: s.updatedAt });
        if (s.state === "paused") out.push({ kind: "paused", text: `${s.id} is paused (holder ${s.holderUser} went away)`, goal: s.goal, step: s.id, at: s.pausedAt ?? s.updatedAt });
        if (s.state === "parked") out.push({ kind: "parked", text: `${s.id} is parked: ${s.parkedReason ?? ""}`, goal: s.goal, step: s.id, at: s.parkedAt ?? s.updatedAt });
        const hs = await this.sessionOf(s.holderSid);
        if (s.state === "claimed" && hs?.state === "stalled") out.push({ kind: "stalled", text: `${s.id} stalled in ${s.holderUser}'s session`, goal: s.goal, step: s.id, sid: hs.sid, at: hs.lastStopAt ?? hs.lastEventAt });
      }
      // RL-15: overdue debriefs, for the assignee once breached and for the owner once escalated.
      for (const o of await this.overdueDebriefs(goals, this.now())) {
        if (!(o.sla.breached && o.assignee === viewer.userId) && !(o.sla.escalated && o.owner === viewer.userId)) continue;
        out.push({
          kind: "debrief_overdue",
          text: `Debrief ${o.step.id} "${o.step.title}" is overdue: waiting since ${new Date(o.sla.since).toISOString()}, SLA ${o.step.policy?.sla ?? ""}`,
          goal: o.goal.id,
          step: o.step.id,
          at: o.sla.dueAt,
        });
      }
      for (const hs of await this.store.listSessions()) {
        if (hs.userId === viewer.userId && hs.session.state === "needs_you" && !ofClosedGoal(hs.session.step)) {
          out.push({ kind: "needs_you", text: `${hs.session.repo?.name ?? hs.session.name ?? hs.session.sid.slice(0, 8)}: ${needsLabel(hs.session)}`, step: hs.session.step, sid: hs.session.sid, at: hs.session.lastStopAt ?? hs.session.lastEventAt });
        }
      }
      // RL-59 WP4: a stable key per item, and the act it allows.
      return out
        .map((a) => {
          const act = attentionAct(a);
          return { ...a, key: attentionKey(a), ...(act ? { act } : {}) };
        })
        .sort((a, b) => b.at - a.at);
    });
  }

  async live(viewer: Actor, topics: readonly string[] = [], q: { snoozed?: string | undefined } = {}): Promise<LiveView> {
    const mode = snoozedQuery(q.snoozed);
    return this.store.tx(async () => {
      const want = await this.knownTopics(topics);
      const now = this.now();
      const users = (await this.store.listUsers()).filter((u) => !(u.roles.includes("service") && !u.roles.includes("member")));
      const machines = await this.store.listMachines();
      const shareOf = new Map(machines.map((m) => [m.id, m.share]));
      const sessions = (await this.store.listSessions()).filter((hs) => hs.session.state !== "ended" || now - (hs.session.endedAt ?? 0) < 10 * 60_000);
      const people = users.map((u) => {
        const ms = machines
          .filter((m) => m.userId === u.id)
          .map((m) => ({ id: m.id, hostname: m.hostname, ...(m.nickname ? { nickname: m.nickname } : {}), online: now - m.lastSeen < ONLINE_MS, lastSeen: m.lastSeen, counts: m.counts }));
        const ss = sessions
          .filter((hs) => hs.userId === u.id && sessionVisible(viewer.userId, { userId: hs.userId, step: hs.session.step }, shareOf.get(hs.machineId)))
          .map((hs) => liveSession(hs));
        return { user: this.userView(u), online: ms.some((m) => m.online), machines: ms, sessions: ss };
      });
      const goals: LiveView["goals"] = [];
      const pending = await this.store.pendingPlanGoals();
      for (const g of (await this.store.listGoals()).filter((x) => goalHasTopics(x, want) && x.refs?.pulse === undefined)) {
        const all = await this.store.listSteps({ goal: g.id });
        const stepStates = Object.fromEntries(StepStateSchema.options.map((st) => [st, 0])) as Record<StepState, number>;
        for (const s of all) stepStates[s.state]++;
        const steps = all.filter((s) => s.state !== "dropped");
        goals.push({
          id: g.id,
          title: g.title,
          state: g.state,
          owner: g.ownerId,
          topics: g.topics ?? [],
          done: steps.filter((s) => s.state === "done").length,
          total: steps.length,
          holders: [...new Set(steps.filter((s) => s.holderUser && (s.state === "claimed" || s.state === "paused")).map((s) => s.holderUser as string))],
          stepStates,
          review: all.filter((s) => isDebrief(s.policy) && (s.state === "ready" || s.state === "claimed" || s.state === "paused")).length,
          planPending: g.state !== "dropped" && pending.has(g.id),
        });
      }
      const hostnames = new Map(machines.map((m) => [m.id, m.hostname]));
      // RL-30 REQ-EFFHUB-5: keyless runs and skill uses would push every other event out.
      const activity = (await this.store.recentEvents(40, { excludeKeylessAgents: true, excludeTypes: ["session.skill_used"] }))
        .filter((e) => !e.type.startsWith("session.turn"))
        .reverse()
        .map((e) => ({ seq: e.seq, at: e.at, type: e.type, user: e.user, goal: e.goal, step: e.step, text: describeEvent(e.type, e.step ?? e.goal, e.payload, hostnames) }));
      const { items: attention, snoozed } = await this.withSnoozes(await this.attentionFor(viewer), mode, now);
      const dashboardUrl = this.config.dashboardUrl;
      return { now, me: this.userView(await this.store.getUser(viewer.userId) as UserRow), people, goals, attention, ...(snoozed !== undefined ? { snoozed } : {}), activity, ...(dashboardUrl !== undefined ? { dashboardUrl } : {}) };
    });
  }

  /**
   * "My mesh" (MM-1): every machine of the caller, each with all the caller's non-ended sessions
   * on it whatever the share level. Online machines first, then most recently seen, then by id;
   * sessions most recent first, then by sid.
   */
  async fleet(viewer: Actor): Promise<FleetView> {
    return this.store.tx(async () => {
      const now = this.now();
      const mine = await this.store.listMachines({ userId: viewer.userId });
      const sessions = (await this.store.listSessions({ userId: viewer.userId, live: true })).filter((hs) => hs.session.state !== "ended");
      const holder = pinHolder(mine, now);
      const machines: FleetMachine[] = mine.map((m) => ({
        id: m.id,
        hostname: m.hostname,
        ...(m.nickname ? { nickname: m.nickname } : {}),
        owner: m.userId,
        online: now - m.lastSeen < ONLINE_MS,
        lastSeen: m.lastSeen,
        counts: m.counts,
        ...(m.share ? { share: m.share } : {}),
        repos: m.repos ?? [],
        ...(m.reposAt !== undefined ? { reposAt: m.reposAt } : {}),
        labels: m.labels ?? [],
        ...(m.accept ? { accept: m.accept } : {}),
        ...(holder?.id === m.id && m.aide ? { aide: { since: m.aide.since } } : {}),
        ...(this.usageHoldOf(m, now) ? { usageLimit: { until: (m.usageLimit as MachineUsageLimit).until, since: (m.usageLimit as MachineUsageLimit).since } } : {}),
        current: m.id === viewer.machineId,
        sessions: sessions
          .filter((hs) => hs.machineId === m.id)
          .map((hs) => ({ ...liveSession(hs), lastEventAt: hs.session.lastEventAt, ...(hs.session.accept ? { accept: hs.session.accept } : {}) }))
          .sort((a, b) => b.lastEventAt - a.lastEventAt || cmp(a.sid, b.sid)),
      }));
      machines.sort((a, b) => Number(b.online) - Number(a.online) || b.lastSeen - a.lastSeen || cmp(a.id, b.id));
      return { now, user: this.userView((await this.store.getUser(viewer.userId)) as UserRow), machines };
    });
  }

  /** Name one of the caller's own machines (MM-1); null clears the name. Admins get no exception. */
  async renameMachine(actor: Actor, id: string, nickname: string | null): Promise<{ id: string; hostname: string; nickname?: string }> {
    return await this.store.tx(async () => {
      await this.store.serialize();
      const m = await this.store.getMachine(id);
      if (!m) throw new HubError(404, `no machine ${id}`);
      if (m.userId !== actor.userId) throw new HubError(403, "not your machine");
      const next = nickname ?? undefined;
      const view = (n: string | undefined) => ({ id: m.id, hostname: m.hostname, ...(n ? { nickname: n } : {}) });
      if (next === m.nickname) return view(next);
      if (!(await this.store.setMachineNickname(id, next))) {
        const other = next === undefined ? undefined : await this.store.machineByNickname(actor.userId, next);
        throw new HubError(409, `nickname ${next ?? ""} is already used by your machine ${other?.hostname ?? "?"} (${other?.id ?? "?"})`);
      }
      await this.emit({ type: "machine.named", user: actor.userId, payload: { machine: id, nickname: next ?? null } });
      return view(next);
    });
  }

  /** RL-48: the pin view of the person's machines at `now`; null when no machine holds the pin. */
  private static pinView(rows: readonly MachineRow[], now: number): AidePin | null {
    const h = pinHolder(rows, now);
    const m = h ? rows.find((r) => r.id === h.id) : undefined;
    return m?.aide ? { machine: m.id, since: m.aide.since, name: m.nickname ?? m.hostname } : null;
  }

  /**
   * RL-48 REQ-PIN-3/4: claim (`claim`), move (`take`) or release the aide pin of one of the
   * caller's own machines. One transaction: the `events` lock, then every machine row of the person
   * locked, so two claims of one person (also on two replicas) give one 200 and one 409.
   */
  private async aidePinOp(actor: Actor, id: string, op: "claim" | "take" | "release"): Promise<{ aide: AidePin | null }> {
    return await this.store.tx(async () => {
      await this.store.serialize();
      const m = await this.store.getMachine(id);
      if (!m) throw new HubError(404, `no machine ${id}`, undefined, "machine-unknown");
      if (m.userId !== actor.userId) throw new HubError(403, "not your machine", undefined, "machine-not-yours");
      const now = this.now();
      let rows = await this.store.lockUserMachines(actor.userId);
      if (actor.machineId === id) {
        // A claim, move or release of the caller's own machine is a sign of life, as a sync is
        // (review RL-48-diff-r1 N1): else a machine not seen for 24 h gets 200 {aide: null}.
        await this.store.seeMachine(id, now);
        rows = rows.map((r) => (r.id === id ? { ...r, lastSeen: now } : r));
      }
      const change = pinChange(rows, id, op, now);
      if (change.kind === "refuse") {
        const view = HubService.pinView(rows, now) as AidePin;
        const at = new Date(view.since).toISOString().slice(0, 16).replace("T", " ");
        throw new HubError(409, `the aide runs on your machine ${view.name} (${view.machine}) since ${at} UTC`, view, "aide-elsewhere");
      }
      if (change.kind === "write") {
        if (change.set !== undefined) await this.store.setMachineAide(change.set, { since: now });
        for (const x of change.clear) await this.store.setMachineAide(x, undefined);
        await this.emit({ type: "machine.aide_pinned", user: actor.userId, payload: { machine: change.set ?? null, from: change.from ?? null, cause: change.cause } });
        rows = await this.store.listMachines({ userId: actor.userId });
      }
      return { aide: HubService.pinView(rows, now) };
    });
  }

  /** RL-48 REQ-PIN-3: `POST /v1/machines/:id/aide`. */
  aidePin(actor: Actor, id: string, take: boolean): Promise<{ aide: AidePin | null }> {
    return this.aidePinOp(actor, id, take ? "take" : "claim");
  }

  /** RL-48 REQ-PIN-4: `POST /v1/machines/:id/aide/release`. */
  aideRelease(actor: Actor, id: string): Promise<{ aide: AidePin | null }> {
    return this.aidePinOp(actor, id, "release");
  }

  /**
   * Label one of the caller's own machines (MM-2): replace the list, or add/remove labels. Admins
   * get no exception. Concurrent changes of one machine run one after another.
   */
  async labelMachine(actor: Actor, id: string, change: MachineLabels): Promise<MachineLabelsView> {
    const norm = (items: readonly string[]): string[] => {
      const r = parseLabels(items);
      if ("error" in r) throw new HubError(400, r.error);
      return r.labels;
    };
    const replace = "labels" in change ? norm(change.labels) : undefined;
    const add = "labels" in change ? [] : norm(change.add ?? []);
    const remove = "labels" in change ? [] : norm(change.remove ?? []);
    return await this.store.tx(async () => {
      await this.store.serialize();
      const m = await this.store.getMachine(id);
      if (!m) throw new HubError(404, `no machine ${id}`);
      if (m.userId !== actor.userId) throw new HubError(403, "not your machine");
      const before = m.labels ?? [];
      const next = replace ?? [...new Set([...before, ...add])].filter((l) => !remove.includes(l)).sort(cmp);
      if (next.length > MAX_LABELS) throw new HubError(400, `at most ${MAX_LABELS} labels`);
      if (next.join(",") !== before.join(",")) {
        await this.store.setMachineLabels(id, next);
        await this.emit({ type: "machine.labelled", user: actor.userId, payload: { machine: id, labels: next } });
      }
      const defined = new Set([ALL_TOPIC, ...(await this.store.listTopics()).map((t) => t.name)]);
      return { id: m.id, hostname: m.hostname, ...(m.nickname ? { nickname: m.nickname } : {}), labels: next, unknown: next.filter((l) => !defined.has(l)) };
    });
  }

  async events(after: number, limit: number) {
    return await this.store.events(after, Math.min(Math.max(1, limit), 1000));
  }

  /** Drop hub events older than the retention period (the durable summaries are in git). */
  async pruneEvents(): Promise<number> {
    const days = this.config.eventsRetentionDays;
    if (!days || days <= 0) return 0;
    return await this.store.pruneEvents(this.now() - days * 86_400_000);
  }

  // ---------- pulses and ingest (RL-3) ----------

  /**
   * Validate a preset snapshot with its params (pulse create, an update of `preset`/`params`,
   * ingest): 400 when the sha256 does not match, else 422 listing every problem. Returns the plan
   * as instantiated for "this goal".
   */
  private async presetChecks(preset: { name: string; text: string; sha256: string }, params: Record<string, string>, o: { kind?: boolean } = {}): Promise<PlanInput> {
    const { plan, problems } = await this.presetProblems(preset, params, o);
    if (problems.length || !plan) throw new HubError(422, `the preset has ${problems.length} problem(s): ${problems.join("; ")}`, problems);
    // RL-9: sink topics must be defined topics.
    await this.checkSinkTopics(plan.steps);
    return plan;
  }

  /**
   * RL-20: the problems of `presetChecks` before its sink-topic check (400 when the sha256 does not
   * match), with the plan when the preset instantiated (also when it has problems).
   */
  private async presetProblems(preset: { name: string; text: string; sha256: string }, params: Record<string, string>, o: { kind?: boolean } = {}): Promise<{ plan?: PlanInput | undefined; problems: string[] }> {
    if (createHash("sha256").update(preset.text, "utf8").digest("hex") !== preset.sha256) throw new HubError(400, "preset.sha256 is not the SHA-256 of preset.text");
    const problems: string[] = [];
    const repo = params.repo;
    if (!repo) problems.push("params.repo is required (the repo the preset's steps work in)");
    // RL-19: a preset sent in the request must have a valid kind (a stored one is not re-checked).
    if (o.kind) {
      const problem = presetKindProblem(preset.text);
      if (problem) problems.push(problem);
    }
    let plan: PlanInput;
    try {
      const parsed = parsePreset(preset.name, preset.text);
      try {
        // Without a repo the rest is still checked, against a stand-in name.
        plan = instantiate(parsed, { repo: repo || "repo", goal: "this goal", params });
      } catch (e) {
        problems.push(errorText(e));
        return { problems };
      }
    } catch (e) {
      if (e instanceof HubError) throw e;
      problems.push(`preset ${preset.name}: ${errorText(e)}`);
      return { problems };
    }
    problems.push(...validatePlan(plan.steps), ...validatePolicies(plan.steps, plan.acs));
    const first = plan.steps.filter((s) => s.deps.length === 0);
    if (first.length !== 1 || first[0]?.kind === "gate") problems.push(`a pulse preset needs exactly one first step (no deps, not a gate); ${preset.name} has ${first.length}`);
    for (const name of profileNames(plan.steps)) {
      if (await this.resolveProfile(name)) continue;
      const step = plan.steps.find((s) => (s.profile ?? (s.mode === "headless" ? HEADLESS_DEFAULTS.profile : undefined)) === name);
      problems.push(`step "${step?.id ?? "?"}": unknown profile "${name}"`);
    }
    // RL-5: roster keys must resolve to a catalog definition.
    problems.push(...(await this.pinAgents(plan.steps)).problems);
    return { plan, problems };
  }

  /**
   * RL-20 `POST /v1/presets/check`: the preset checks of pulse create, writing nothing. `problems`
   * are create's 422 `details`, then one per distinct sink-topic 400 (create stops at the first).
   */
  async checkPreset(actor: Actor, body: PresetCheck): Promise<PresetCheckResult> {
    return await this.store.tx(async () => {
      const { plan, problems } = await this.presetProblems(body.preset, body.params, { kind: true });
      if (plan) {
        const steps = plan.steps.map((s) => ({ ...s }));
        for (const s of steps) {
          if (!s.sink) continue;
          try {
            s.sink = { topic: await this.sinkTopic(s.sink.topic) };
          } catch (e) {
            if (!(e instanceof HubError) || e.status !== 400) throw e;
            if (!problems.includes(e.message)) problems.push(e.message);
          }
        }
        plan.steps = steps;
      }
      const { agents } = plan ? await this.pinAgents(plan.steps) : { agents: {} };
      const warnings = await this.pulseWarnings(actor, { preset: body.preset, params: body.params, agents }, body.checkedAgents);
      if (problems.length || !plan) return { ok: false, problems, warnings };
      return { ok: true, problems: [], warnings, steps: plan.steps, agents };
    });
  }

  /** R-6: every profile a plan's steps run with, resolved now. */
  private async snapshotProfiles(steps: PlanInput["steps"]): Promise<Record<string, ProfileSnapshot>> {
    const out: Record<string, ProfileSnapshot> = {};
    for (const name of profileNames(steps)) {
      const snap = await this.resolveProfile(name);
      if (snap) out[name] = snap;
    }
    return out;
  }

  /** The stored schedule of a create or update, after its checks (422). */
  private scheduleOf(input: PulseWhenInput, now: number): PulseWhen {
    if ("every" in input) return { every: input.every, anchor: input.at ?? now };
    const c = parseCron(input.cron);
    if (!c.ok) throw new HubError(422, `bad cron "${input.cron}": ${c.error}`);
    if (!validTimeZone(input.tz)) throw new HubError(422, `unknown time zone "${input.tz}"`);
    const when: PulseWhen = { cron: input.cron, tz: input.tz };
    if (nextSlot(when, now) === undefined) throw new HubError(422, `cron "${input.cron}" never fires`);
    const period = periodMs(when, now);
    if (period !== undefined && period < 5 * 60_000) throw new HubError(422, `cron "${input.cron}" fires more often than every 5m`);
    return when;
  }

  /** `windowMs` and `maxGoalAgeMs`: as given, else min(4h, period) and 2 × period. */
  private static timings(when: PulseWhen, window: string | undefined, maxGoalAge: string | undefined, now: number): { windowMs: number; maxGoalAgeMs: number } {
    const period = periodMs(when, now) ?? 366 * 86_400_000;
    return {
      windowMs: window !== undefined ? parseDurationSpec(window) : Math.min(4 * 3_600_000, period),
      maxGoalAgeMs: maxGoalAge !== undefined ? parseDurationSpec(maxGoalAge) : 2 * period,
    };
  }

  private async pulseView(p: Pulse): Promise<PulseView> {
    const { preset, profiles, agents, ...rest } = p;
    return {
      ...rest,
      preset: { name: preset.name, sha256: preset.sha256, ...(preset.source ? { source: preset.source } : {}) },
      profiles: Object.fromEntries(Object.entries(profiles).map(([k, v]) => [k, v.sha256])),
      agents: Object.fromEntries(Object.entries(agents ?? {}).map(([k, v]) => [k, v.hash])),
      schedule: scheduleText(p.when),
      recent: await this.store.listSlots({ pulse: p.id, limit: 10 }),
    };
  }

  private async pulseOr404(id: string): Promise<Pulse> {
    const p = await this.store.getPulse(id);
    if (!p || p.deletedAt !== undefined) throw new HubError(404, `no pulse ${id}`);
    return p;
  }

  private static ownerOrAdmin(actor: Actor, p: Pulse): void {
    if (actor.userId !== p.owner && !actor.roles.includes("admin")) throw new HubError(403, `only @${p.owner} or an admin can change pulse ${p.id}`);
  }

  /** `POST /v1/pulses`. */
  async createPulse(actor: Actor, body: PulseCreate): Promise<PulseView> {
    // RL-8: the reply carries warnings for agents flagged invalid (computed after the write).
    const { view, pulse } = await this.goalTx(async () => {
      const now = this.now();
      await this.checkTargetForPerson(actor, body.target);
      const plan = await this.presetChecks(body.preset, body.params, { kind: true });
      const topics = await this.knownTopics(body.topics ?? []);
      const when = this.scheduleOf(body.when, now);
      const profiles = await this.snapshotProfiles(plan.steps);
      // RL-5 (R-6): roster keys pinned when the pulse is saved.
      const { agents } = await this.pinAgents(plan.steps);
      const t = HubService.timings(when, body.window, body.maxGoalAge, now);
      const created = await this.store.createPulse({
        owner: actor.userId,
        title: body.title ?? `${body.preset.name} on ${repoName(body.params.repo as string)}`,
        when,
        preset: body.preset,
        params: body.params,
        profiles,
        agents,
        topics,
        target: body.target,
        ...(body.window !== undefined ? { window: body.window } : {}),
        windowMs: t.windowMs,
        overlap: body.overlap,
        ...(body.maxGoalAge !== undefined ? { maxGoalAge: body.maxGoalAge } : {}),
        maxGoalAgeMs: t.maxGoalAgeMs,
        missed: body.missed,
        enabled: body.enabled,
        ...(body.skipUndebriefed !== undefined ? { skipUndebriefed: body.skipUndebriefed } : {}),
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
      // RL-65 REQ-PS-6: the spread ranks by pulse id, so `nextAt` is set once the id is known.
      const nextAt = created.enabled ? nextSpreadSlot(created, await this.store.listPulses(), now) : undefined;
      const p: Pulse = nextAt !== undefined ? { ...created, nextAt } : created;
      if (nextAt !== undefined) await this.store.savePulse(p);
      await this.emit({ type: "pulse.created", user: actor.userId, payload: { pulse: p.id, title: p.title, preset: p.preset.name, sha256: p.preset.sha256, schedule: scheduleText(p.when), ...pinsOf(p), ...viaOf(actor) } });
      return { view: await this.pulseView(p), pulse: p };
    });
    return { ...view, warnings: await this.pulseWarnings(actor, pulse, body.checkedAgents) };
  }

  /**
   * RL-8: one warning per step of the pulse's instantiated plan whose agent the roster flags invalid:
   * a roster key by its pinned catalog definition, a repo agent by the copies the caller can see in
   * the step's repo, except the repo agents in `checked` (the caller checked those in the preset's
   * source checkout, which the roster's copies may not match). Never fails (a plan that cannot be
   * instantiated gives none).
   */
  private async pulseWarnings(actor: Actor, p: Pick<Pulse, "preset" | "params" | "agents">, checked: readonly string[] = []): Promise<string[]> {
    let plan: PlanInput;
    try {
      plan = instantiate(parsePreset(p.preset.name, p.preset.text), { repo: p.params.repo ?? "repo", goal: "this goal", params: p.params });
    } catch {
      return [];
    }
    const out: string[] = [];
    const views = new Map<string, AgentsView>();
    for (const s of plan.steps) {
      const a = s.agent;
      if (a === undefined || a === "") continue;
      if (a.includes("/")) {
        const pin = p.agents?.[a];
        if (!pin) continue;
        const def = (await this.store.listCatalogDefs({ repo: pin.source, name: pin.name })).find((d) => d.hash === pin.hash);
        if (def?.invalid !== undefined) out.push(`step "${s.id}": roster agent ${def.key} has invalid front matter: ${def.invalid}`);
        continue;
      }
      if (checked.includes(a)) continue;
      let view = views.get(a);
      if (!view) {
        view = await this.agentsView(actor, a);
        views.set(a, view);
      }
      const want = s.repo || p.params.repo;
      const group = view.agents.find((g) => g.name === a);
      for (const v of group?.versions ?? []) {
        if (v.invalid === undefined) continue;
        const c = v.copies.find((x) => x.origin === "repo" && x.kind === "claude" && want !== undefined && repoMatches({ id: x.repo.id, name: x.repo.name }, want));
        if (!c) continue;
        out.push(`step "${s.id}": agent ${a} in ${c.repo.name} has invalid front matter: ${v.invalid}`);
        break;
      }
    }
    return out;
  }

  /** `GET /v1/pulses`: by number, deleted ones left out; `mine`: only the caller's. */
  async listPulsesView(actor: Actor, mine: boolean): Promise<PulseView[]> {
    return this.store.tx(async () => {
      const out: PulseView[] = [];
      for (const p of await this.store.listPulses(mine ? { owner: actor.userId } : {})) out.push(await this.pulseView(p));
      return out;
    });
  }

  /** `GET /v1/pulses/:id`. */
  async pulseDetail(id: string): Promise<PulseDetail> {
    return this.store.tx(async () => {
      const pulse = await this.pulseOr404(id);
      const slots = await this.store.listSlots({ pulse: pulse.id, limit: 50 });
      const goals: Record<string, GoalState> = {};
      for (const s of slots) {
        if (s.goal === undefined || goals[s.goal] !== undefined) continue;
        const g = await this.store.getGoal(s.goal);
        if (g) goals[s.goal] = g.state;
      }
      // RL-20: the plan of the stored snapshot (no state read); absent when it no longer instantiates.
      let steps: PlanStep[] | undefined;
      try {
        steps = instantiate(parsePreset(pulse.preset.name, pulse.preset.text), { repo: pulse.params.repo ?? "repo", goal: "this goal", params: pulse.params }).steps;
      } catch {
        steps = undefined;
      }
      return { pulse, schedule: scheduleText(pulse.when), slots, goals, ...(steps ? { steps } : {}) };
    });
  }

  /** `POST /v1/pulses/:id/update`: only the given fields; `preset`/`params` re-snapshot and bump `version`. */
  async updatePulse(actor: Actor, id: string, body: PulseUpdate): Promise<PulseView> {
    const { view, pulse } = await this.goalTx(async () => {
      const p = await this.pulseOr404(id);
      HubService.ownerOrAdmin(actor, p);
      const now = this.now();
      let next: Pulse = { ...p };
      if (body.preset !== undefined || body.params !== undefined) {
        const preset = body.preset ?? p.preset;
        const params = body.params ?? p.params;
        const plan = await this.presetChecks(preset, params, { kind: body.preset !== undefined });
        next = { ...next, preset, params, profiles: await this.snapshotProfiles(plan.steps), agents: (await this.pinAgents(plan.steps)).agents, version: p.version + 1 };
      }
      if (body.topics !== undefined) next.topics = await this.knownTopics(body.topics);
      if (body.when !== undefined) {
        const { nextAt: _old, ...rest } = next;
        next = { ...rest, when: this.scheduleOf(body.when, now) };
      }
      if (body.title !== undefined) next.title = body.title;
      if (body.target !== undefined) next.target = body.target;
      if (body.overlap !== undefined) next.overlap = body.overlap;
      if (body.missed !== undefined) next.missed = body.missed;
      if (body.window !== undefined) next.window = body.window;
      if (body.maxGoalAge !== undefined) next.maxGoalAge = body.maxGoalAge;
      if (body.skipUndebriefed !== undefined) next.skipUndebriefed = body.skipUndebriefed;
      await this.checkTargetForPerson(actor, next.target);
      const t = HubService.timings(next.when, next.window, next.maxGoalAge, now);
      next = { ...next, windowMs: t.windowMs, maxGoalAgeMs: t.maxGoalAgeMs, updatedAt: now };
      if (body.when !== undefined && next.enabled) {
        const at = nextSpreadSlot(next, await this.store.listPulses(), now);
        if (at !== undefined) next.nextAt = at;
      }
      await this.store.savePulse(next);
      await this.emit({ type: "pulse.updated", user: actor.userId, payload: {
          pulse: p.id,
          version: next.version,
          fields: Object.keys(body).filter((f) => f !== "checkedAgents").sort(),
          // RL-17: a re-snapshot names the preset hash and the pins it introduced.
          ...(body.preset !== undefined || body.params !== undefined ? { preset: next.preset.name, sha256: next.preset.sha256, ...pinsOf(next) } : {}),
          ...viaOf(actor),
        },
      });
      return { view: await this.pulseView(next), pulse: next };
    });
    // RL-8: warnings on every update, from the resulting preset, params and pins.
    return { ...view, warnings: await this.pulseWarnings(actor, pulse, body.checkedAgents) };
  }

  async pausePulse(actor: Actor, id: string): Promise<PulseView> {
    return await this.goalTx(async () => {
      const p = await this.pulseOr404(id);
      HubService.ownerOrAdmin(actor, p);
      if (!p.enabled) throw new HubError(409, `pulse ${p.id} is already paused`);
      const { nextAt: _n, ...rest } = p;
      const reason = `paused by ${actor.userId}`;
      const next: Pulse = { ...rest, enabled: false, pausedReason: reason, updatedAt: this.now() };
      await this.store.savePulse(next);
      await this.emit({ type: "pulse.paused", user: actor.userId, payload: { pulse: p.id, reason, ...viaOf(actor), ...markOf(actor) } });
      return await this.pulseView(next);
    });
  }

  async resumePulse(actor: Actor, id: string): Promise<PulseView> {
    return await this.goalTx(async () => {
      const p = await this.pulseOr404(id);
      HubService.ownerOrAdmin(actor, p);
      if (p.enabled) throw new HubError(409, `pulse ${p.id} is not paused`);
      const now = this.now();
      const { pausedReason: _r, nextAt: _n, ...rest } = p;
      const on: Pulse = { ...rest, enabled: true, updatedAt: now };
      const at = nextSpreadSlot(on, await this.store.listPulses(), now);
      const next: Pulse = { ...on, ...(at !== undefined ? { nextAt: at } : {}) };
      await this.store.savePulse(next);
      await this.emit({ type: "pulse.resumed", user: actor.userId, payload: { pulse: p.id, ...viaOf(actor), ...markOf(actor) } });
      return await this.pulseView(next);
    });
  }

  /** `POST /v1/pulses/:id/delete`: a soft delete; its slots and goals stay. */
  async deletePulse(actor: Actor, id: string): Promise<{ pulse: string }> {
    return await this.goalTx(async () => {
      const p = await this.pulseOr404(id);
      HubService.ownerOrAdmin(actor, p);
      const now = this.now();
      const { nextAt: _n, ...rest } = p;
      await this.store.savePulse({ ...rest, enabled: false, deletedAt: now, updatedAt: now });
      await this.emit({ type: "pulse.deleted", user: actor.userId, payload: { pulse: p.id, ...viaOf(actor) } });
      return { pulse: p.id };
    });
  }

  /** `POST /v1/pulses/:id/fire`: a manual slot now (also while paused); `nextAt` is not changed. */
  async firePulse(actor: Actor, id: string, b: PulseFire = {}): Promise<FireResult> {
    const now = this.now();
    const slotId = manualSlot(now);
    const trial = b.trial === true;
    try {
      return {
        slot: await this.goalTx(async () => {
          const p = await this.pulseOr404(id);
          HubService.ownerOrAdmin(actor, p);
          const paused = await this.store.getFleetPause();
          if (paused) throw HubService.fleetPaused(paused);
          return await this.fireSlot(p, slotId, now, now, { manual: true, by: actor.userId, via: actor.via, proposedBy: actor.proposedBy, trial });
        }),
      };
    } catch (e) {
      if (e instanceof HubError) throw e;
      const error = errorText(e).slice(0, 500);
      return {
        slot: await this.goalTx(async () => {
          const p = await this.pulseOr404(id);
          const slot: PulseSlot = { pulse: p.id, slot: slotId, at: now, state: "missed", reason: "error", manual: true, by: actor.userId, ...(trial ? { trial: true as const } : {}), error, tried: [], decidedAt: now };
          if (await this.store.addSlot(slot)) await this.emit({ type: "pulse.missed", payload: { pulse: p.id, slot: slotId, reason: "error", tried: 0, error } });
          return (await this.store.getSlot(p.id, slotId)) ?? slot;
        }),
      };
    }
  }

  /** `POST /v1/goals/from-preset` (ingest): a goal with an approved plan, owned by the caller. */
  async goalFromPreset(actor: Actor, b: GoalFromPreset): Promise<GoalDetail> {
    if (b.refs && (Object.hasOwn(b.refs, "pulse") || Object.hasOwn(b.refs, "slot"))) throw new HubError(400, "refs.pulse and refs.slot are set by pulses only");
    const id = await this.goalTx(async () => {
      const now = this.now();
      const plan = await this.presetChecks(b.preset, b.params, { kind: true });
      const topics = await this.knownTopics(b.topics ?? []);
      const profiles = await this.snapshotProfiles(plan.steps);
      const { agents } = await this.pinAgents(plan.steps);
      const goal = await this.createWithPlan(
        {
          owner: actor.userId,
          title: b.title ?? `${b.preset.name} on ${repoName(b.params.repo as string)}`,
          preset: b.preset,
          params: b.params,
          profiles,
          agents,
          topics,
          priority: b.priority,
          refs: b.refs,
          comment: `ingest (preset ${b.preset.name} ${b.preset.sha256.slice(0, 12)})`,
          extra: viaOf(actor),
          via: actor.via,
        },
        now,
      );
      await this.creatorJoins(actor, goal.id, now);
      return goal.id;
    });
    return await this.goalDetail(id);
  }

  /**
   * Create-with-plan (inside `goalTx`): a goal with plan v1 approved by its owner, no design step,
   * steps materialized and settled as an approval does. No inbox message.
   */
  private async createWithPlan(
    o: {
      owner: string;
      title: string;
      preset: { name: string; text: string; sha256: string };
      params: Record<string, string>;
      profiles: Record<string, ProfileSnapshot>;
      /** RL-5: the roster pins of the goal (R-6). */
      agents: Record<string, AgentDef>;
      topics: readonly string[];
      priority: number;
      refs?: Record<string, string> | undefined;
      comment: string;
      extra: Record<string, unknown>;
      /** RL-6: set on calibration goals only. */
      calibration?: GoalCalibration | undefined;
      /** RL-18: set on spot-check goals only. */
      spotCheck?: GoalSpotCheck | undefined;
      /** RL-11: a trial fire's goal. */
      trial?: boolean | undefined;
      /** RL-22: the service that created the goal for its owner (on `plan.approved`). */
      via?: string | undefined;
    },
    now: number,
  ): Promise<Goal> {
    const repo = o.params.repo as string;
    const goal = await this.store.createGoal({
      title: o.title,
      ownerId: o.owner,
      state: "in_progress",
      primaryRepo: repo,
      preset: { name: o.preset.name, text: o.preset.text },
      ...(o.refs && Object.keys(o.refs).length ? { refs: o.refs } : {}),
      ...(o.topics.length ? { topics: [...o.topics] } : {}),
      priority: o.priority,
      profiles: o.profiles,
      ...(Object.keys(o.agents).length ? { agents: o.agents } : {}),
      ...(o.calibration ? { calibration: o.calibration } : {}),
      ...(o.spotCheck ? { spotCheck: o.spotCheck } : {}),
      ...(o.trial ? { trial: true as const } : {}),
      createdAt: now,
      updatedAt: now,
    });
    const input = instantiate(parsePreset(o.preset.name, o.preset.text), { repo, goal: goal.id, params: o.params });
    const plan: Plan = {
      goal: goal.id,
      version: 1,
      steps: input.steps,
      ...(input.acs?.length ? { acs: input.acs } : {}),
      proposedBy: o.owner,
      proposedAt: now,
      decision: "approved",
      decidedBy: o.owner,
      decidedAt: now,
      comment: o.comment,
    };
    await this.store.savePlan(plan);
    await this.emit({ type: "goal.created", user: o.owner, goal: goal.id, payload: { title: goal.title, preset: o.preset.name, ...o.extra } });
    const m = materialize(goal.id, 1, plan.steps, [], now);
    await this.applyApproved({ userId: o.owner, ...(o.via ? { via: o.via } : {}) }, goal, plan, [], [...m.upserts], m, now);
    return (await this.store.getGoal(goal.id)) ?? goal;
  }

  // ---------- calibration and agent statistics (RL-6) ----------

  /** Everything counting needs (inside the caller's transaction), with the existing unfiltered reads. */
  private async calibrationScan(): Promise<{
    steps: Step[];
    reviews: StoredReview[];
    entries: Entry[];
    raising: Map<string, AgentRef | null>;
    counted: Counted[];
    status: ReturnType<typeof calibrationStatus>;
    goals: Goal[];
    /** RL-11: counted dismissals of trial goals too (`counted` leaves them out). */
    countedAll: Counted[];
    trialGoals: Set<string>;
  }> {
    const steps = await this.store.listSteps({});
    const reviews = await this.store.listReviews({ raising: true });
    const rows = await this.store.listDispositions({});
    // One ordered read of the whole item history, grouped per item (not one read per item).
    const history = new Map<string, ItemHistoryEntry[]>();
    for (const h of await this.store.listItemHistory()) {
      const k = `${h.lineage}\n${h.fp}`;
      const list = history.get(k);
      if (list) list.push(h.entry);
      else history.set(k, [h.entry]);
    }
    const entries = flagEntries(rows, (lineage, fp) => history.get(`${lineage}\n${fp}`) ?? []);
    const raising = raisingAgents(reviews);
    const countedAll = countedDismissals(entries, raising);
    const goals = await this.store.listGoals();
    // RL-11: calibration never counts dismissals made in trial goals.
    const trialGoals = new Set(goals.filter((g) => g.trial === true).map((g) => g.id));
    const counted = countedAll.filter((c) => !trialGoals.has(c.ref.goal));
    return { steps, reviews, entries, raising, counted, status: calibrationStatus(goals), goals, countedAll, trialGoals };
  }

  /** The catalog definition of an agent hash: the first source by repo id with a matching definition (any commit). */
  private async catalogDefOf(agent: AgentRef): Promise<{ source: { repo: string; calibrator?: string | undefined }; def: CatalogDefView } | undefined> {
    if (!agent.hash) return undefined;
    for (const source of await this.store.listCatalogSources()) {
      const def = (await this.store.listCatalogDefs({ repo: source.repo })).find((d) => canonicalKey(source.repo, d.name) === agent.key && d.hash === agent.hash);
      if (def) return { source, def };
    }
    return undefined;
  }

  /** The raising agent of a lineage in a goal: the decider of its newest raising record when an agent. */
  private async raisingAgentOf(lineage: string, goalId: string): Promise<AgentRef | undefined> {
    const rec = (await this.store.listReviews({ lineage, raising: true })).filter((r) => r.goal === goalId).at(-1);
    return rec?.decider.kind === "agent" ? { key: rec.decider.key, hash: rec.decider.hash ?? "" } : undefined;
  }

  /** After a recorded dismissal (inside its transaction): the trigger for the agent that raised the item. */
  private async calibrationAfterDismissal(lineage: string, goalId: string, now: number): Promise<void> {
    const agent = await this.raisingAgentOf(lineage, goalId);
    if (agent) await this.calibrationTrigger(agent, now);
  }

  /** Who calibrates an agent hash, and the repo of its calibration goal. */
  private async calibratorFor(
    agent: AgentRef,
    newest: { ref: DismissalRef } | undefined,
    scan: { steps: readonly Step[]; goals: readonly Goal[] },
  ): Promise<{ user: string; repo: string } | undefined> {
    if (!newest) return undefined;
    const found = await this.catalogDefOf(agent);
    const lineage = newest.ref.lineage;
    const repo = found ? found.source.repo : lineage.slice(lineage.indexOf("|") + 1, lineage.lastIndexOf("|"));
    const exists = async (u: string | undefined) => (u ? (await this.store.getUser(u)) !== undefined : false);
    // 1. The catalog source's calibrator.
    if (found?.source.calibrator && (await exists(found.source.calibrator))) return { user: found.source.calibrator, repo };
    // 2. The owner of the newest pulse goal that ran the agent key (any hash).
    const pulseGoals = new Map(scan.goals.filter((g) => g.refs?.pulse !== undefined && g.trial !== true).map((g) => [g.id, g] as const));
    let best: { at: number; owner: string } | undefined;
    for (const s of scan.steps) {
      const g = pulseGoals.get(s.goal);
      if (!g) continue;
      for (const r of s.rounds ?? []) {
        if (r.telemetry?.agentKey !== agent.key) continue;
        if (!best || r.finishedAt > best.at) best = { at: r.finishedAt, owner: g.ownerId };
      }
    }
    if (best && (await exists(best.owner))) return { user: best.owner, repo };
    // 3. The owner of the goal of the newest uncalibrated dismissal.
    const owner = scan.goals.find((g) => g.id === newest.ref.goal)?.ownerId;
    if (await exists(owner)) return { user: owner as string, repo };
    return undefined;
  }

  /**
   * The calibration trigger (inside the transaction that recorded a dismissal or finished a
   * calibration goal): opens one calibration goal for an agent hash with no open one whose
   * uncalibrated dismissals reach the threshold.
   */
  private async calibrationTrigger(agent: AgentRef, now: number): Promise<void> {
    if (!agent.hash) return;
    const scan = await this.calibrationScan();
    if (openCalibration(scan.goals, agent)) return;
    const list = uncalibrated(scan.counted, scan.status, agent);
    // RL-18: a person's disagreement with the agent's decision counts like a dismissal.
    const dis = uncalibratedDisagreements(scan.goals, agent);
    const t = this.config.calibration.threshold;
    if (list.length + dis.length < t) return;
    const who = await this.calibratorFor(agent, list.at(-1) ?? dis.at(-1), scan);
    if (!who) return;
    const m = dis.length;
    const hash12 = agent.hash.slice(0, 12);
    const text = presetText(CALIBRATE_PRESET);
    const goal = await this.createWithPlan(
      {
        owner: who.user,
        title: `Calibrate ${agent.key}@${hash12}`,
        preset: { name: CALIBRATE_PRESET.name, text, sha256: createHash("sha256").update(text, "utf8").digest("hex") },
        params: { repo: who.repo, agent: agent.key, hash: hash12 },
        profiles: {},
        agents: {},
        topics: [],
        priority: 3,
        comment: `calibration of ${agent.key}@${hash12} (${list.length} dismissals, ${m > 0 ? `${m} disagreements, ` : ""}threshold ${t})`,
        extra: {},
        calibration: { key: agent.key, hash: agent.hash, threshold: t, dismissals: list.map((c) => c.ref), ...(m > 0 ? { disagreements: dis.map((d) => d.ref) } : {}) },
      },
      now,
    );
    await this.emit({
      at: now,
      type: "calibration.opened",
      user: who.user,
      goal: goal.id,
      payload: { key: agent.key, hash: agent.hash, dismissals: list.length, ...(m > 0 ? { disagreements: m } : {}), threshold: t, calibrator: who.user },
    });
  }

  /** Emit `goal.done` (the goal is already saved done); a calibration goal also finishes its calibration. */
  private async markGoalDone(goal: Goal, at?: number): Promise<void> {
    await this.emit({ ...(at !== undefined ? { at } : {}), type: "goal.done", goal: goal.id });
    const c = goal.calibration;
    if (!c) return;
    const assessment = (await this.latestReview(`${goal.id}.calibrate`))?.record.assessment;
    const outcome = assessment === "issues" ? "change" : assessment === "clean" ? "no-change" : "none";
    await this.emit({
      ...(at !== undefined ? { at } : {}),
      type: "calibration.done",
      goal: goal.id,
      payload: { key: c.key, hash: c.hash, dismissals: c.dismissals.length, ...(c.disagreements?.length ? { disagreements: c.disagreements.length } : {}), outcome },
    });
    await this.calibrationTrigger({ key: c.key, hash: c.hash }, at ?? this.now());
  }

  /** RL-11 `GET /v1/runs`: headless runs that closed a round, newest first, with raw waste parts. */
  async listRuns(q: {
    since?: string | undefined;
    until?: string | undefined;
    goal?: string | undefined;
    pulse?: string | undefined;
    repo?: string | undefined;
    agent?: string | undefined;
    user?: string | undefined;
    trial?: string | undefined;
    limit?: string | undefined;
    cursor?: string | undefined;
  }): Promise<RunsPage> {
    const sinceGiven = queryTime("since", q.since);
    const until = queryTime("until", q.until);
    if (sinceGiven !== undefined && until !== undefined && sinceGiven >= until) throw new HubError(400, "since must be before until");
    const trial = q.trial ?? "exclude";
    if (trial !== "exclude" && trial !== "include" && trial !== "only") throw new HubError(400, "trial must be exclude, include or only");
    let limit = 200;
    if (q.limit !== undefined) {
      limit = /^\d{1,4}$/.test(q.limit) ? Number(q.limit) : NaN;
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new HubError(400, "limit must be a whole number from 1 to 1000");
    }
    const after = q.cursor === undefined ? undefined : runCursor.decode(q.cursor);
    if (q.cursor !== undefined && after === undefined) throw new HubError(400, "cursor is not valid");
    const since = sinceGiven ?? this.now() - 30 * 86_400_000;
    return await this.store.tx(async () => {
      // A step's updatedAt is at least the finishedAt of each of its rounds.
      const steps = await this.store.listSteps({ updatedSince: since, ...(q.goal !== undefined ? { goal: q.goal } : {}) });
      const goals = new Map<string, Goal | undefined>();
      const goalOf = async (id: string) => {
        if (!goals.has(id)) goals.set(id, await this.store.getGoal(id));
        return goals.get(id);
      };
      const picked: { step: Step; goal: Goal; round: Round & { telemetry: RunTelemetry } }[] = [];
      for (const step of steps) {
        // The store drops an empty goal filter; an empty or unknown goal gives no rows.
        if (q.goal !== undefined && step.goal.toLowerCase() !== q.goal.toLowerCase()) continue;
        if (q.repo !== undefined && step.repo !== q.repo) continue;
        for (const round of step.rounds ?? []) {
          const t = round.telemetry;
          if (!t || round.finishedAt < since || (until !== undefined && round.finishedAt >= until)) continue;
          if (q.agent !== undefined && t.agentKey !== q.agent) continue;
          if (q.user !== undefined && round.user !== q.user) continue;
          const goal = await goalOf(step.goal);
          if (!goal) continue;
          if (q.pulse !== undefined && goal.refs?.pulse !== q.pulse) continue;
          const isTrial = goal.trial === true;
          if ((trial === "exclude" && isTrial) || (trial === "only" && !isTrial)) continue;
          picked.push({ step, goal, round: round as Round & { telemetry: RunTelemetry } });
        }
      }
      const keyOf = (x: (typeof picked)[number]) => ({ at: x.round.finishedAt, goal: x.goal.id, step: x.step.id, round: x.round.n });
      picked.sort((a, b) => runCursor.cmp(keyOf(a), keyOf(b)));
      const rest = after === undefined ? picked : picked.filter((x) => runCursor.cmp(keyOf(x), after) > 0);
      const page = rest.slice(0, limit);
      const runs: RunRow[] = [];
      for (const x of page) runs.push(await this.runRow(x.step, x.goal, x.round));
      const last = page.at(-1);
      return { runs, ...(rest.length > limit && last ? { next: runCursor.encode(keyOf(last)) } : {}) };
    });
  }

  /** One `RunRow` (inside a transaction): the round's step, goal, raising record and its items now. */
  private async runRow(step: Step, goal: Goal, round: Round & { telemetry: RunTelemetry }): Promise<RunRow> {
    const t = round.telemetry;
    const rec = (await this.store.listReviews({ step: step.id, raising: true })).find((r) => r.round === round.n);
    let items: RunItems | undefined;
    if (rec) {
      items = { raised: 0, open: 0, confirmed: 0, accepted: 0, dismissed: 0, deferred: 0, resolved: 0 };
      for (const fp of new Set(rec.record.items.map((i) => i.fp))) {
        items.raised++;
        const row = await this.store.getItem(rec.lineage, fp);
        if (row) items[row.state]++;
      }
    }
    return {
      runId: t.runId,
      goal: goal.id,
      step: step.id,
      round: round.n,
      kind: step.kind,
      repo: step.repo,
      ...(round.branch !== undefined ? { branch: round.branch } : {}),
      ...(round.commit !== undefined ? { commit: round.commit } : {}),
      user: round.user,
      owner: goal.ownerId,
      ...(round.machine !== undefined ? { machine: round.machine } : {}),
      ...(goal.refs?.pulse !== undefined ? { pulse: goal.refs.pulse } : {}),
      ...(goal.refs?.slot !== undefined ? { slot: goal.refs.slot } : {}),
      trial: goal.trial === true,
      ...(round.startedAt !== undefined ? { startedAt: round.startedAt } : {}),
      finishedAt: round.finishedAt,
      outcome: round.outcome,
      telemetry: t,
      ...(round.fold ? { fold: round.fold } : {}),
      ...(items ? { items } : {}),
      waste: {
        failed: round.outcome === "fail",
        overBudget: t.exit === "killed_budget",
        denials: t.permissionDenials.count,
        allDismissed: items !== undefined && items.raised > 0 && items.dismissed === items.raised,
      },
      artifacts: round.artifactIds ?? [],
    };
  }

  // ---------- RL-12: pulse run cards and the health scorecard ----------

  /** `GET /v1/pulses/:id/runs`: one card per slot, newest first. */
  async pulseRuns(id: string, q: { trial?: string | undefined; limit?: string | undefined; cursor?: string | undefined }): Promise<RunCardsPage> {
    const trial = q.trial ?? "exclude";
    if (trial !== "exclude" && trial !== "include" && trial !== "only") throw new HubError(400, "trial must be exclude, include or only");
    let limit = 20;
    if (q.limit !== undefined) {
      limit = /^\d{1,3}$/.test(q.limit) ? Number(q.limit) : NaN;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new HubError(400, "limit must be a whole number from 1 to 100");
    }
    const after = q.cursor === undefined ? undefined : slotCursor.decode(q.cursor);
    if (q.cursor !== undefined && after === undefined) throw new HubError(400, "cursor is not valid");
    return this.store.tx(async () => {
      const p = await this.pulseOr404(id);
      const passes = (s: PulseSlot) => (trial === "exclude" ? s.trial !== true : trial === "only" ? s.trial === true : true);
      // Read in batches until the page is full (the trial filter may skip slots).
      const page: PulseSlot[] = [];
      let pos = after;
      let more = false;
      for (;;) {
        const batch = await this.store.listSlots({ pulse: p.id, limit: limit + 1, ...(pos ? { before: pos } : {}) });
        for (const s of batch) {
          if (!passes(s)) continue;
          if (page.length === limit) {
            more = true;
            break;
          }
          page.push(s);
        }
        const last = batch.at(-1);
        if (more || batch.length < limit + 1 || !last) break;
        pos = { at: last.at, slot: last.slot };
      }
      const ctx = new CardCtx();
      const cards: RunCard[] = [];
      for (const s of page) {
        const card = await this.runCard(s, ctx);
        if (card.goalState === "done") {
          const prev = await this.previousComplete(p.id, s, ctx);
          if (prev) card.delta = cardDelta(card, prev);
        }
        cards.push(card);
      }
      const last = page.at(-1);
      return { pulse: p.id, cards, ...(more && last ? { next: slotCursor.encode({ at: last.at, slot: last.slot }) } : {}) };
    });
  }

  /** The previous complete run of a slot: among the 50 slots after it, the first done goal of the same trial class. */
  private async previousComplete(pulse: string, s: PulseSlot, ctx: CardCtx): Promise<RunCard | undefined> {
    for (const o of await this.store.listSlots({ pulse, limit: 50, before: { at: s.at, slot: s.slot } })) {
      if ((o.trial === true) !== (s.trial === true) || o.goal === undefined) continue;
      const g = await ctx.goal(this.store, o.goal);
      if (g?.state !== "done") continue;
      return this.runCard(o, ctx);
    }
    return undefined;
  }

  /** One run card (inside a transaction). */
  private async runCard(s: PulseSlot, ctx: CardCtx): Promise<RunCard> {
    const cached = ctx.cards.get(`${s.pulse}\n${s.slot}`);
    if (cached) return { ...cached };
    const now = this.now();
    const goal = s.goal === undefined ? undefined : await ctx.goal(this.store, s.goal);
    const card: RunCard = {
      slot: s.slot,
      at: s.at,
      state: s.state,
      ...(s.reason !== undefined ? { reason: s.reason } : {}),
      ...(s.by !== undefined ? { by: s.by } : {}),
      ...(s.running !== undefined ? { running: s.running } : {}),
      ...(s.error !== undefined ? { error: s.error } : {}),
      ...(s.firedAt !== undefined ? { firedAt: s.firedAt } : {}),
      ...(s.until !== undefined ? { until: s.until } : {}),
      ...(s.startedAt !== undefined ? { startedAt: s.startedAt } : {}),
      decidedAt: s.decidedAt,
      ...(s.goal !== undefined ? { goal: s.goal } : {}),
      manual: s.manual === true,
      trial: s.trial === true,
      catchUp: s.catchUp === true,
      queued: s.queued === true,
      superseded: s.superseded ?? [],
      tries: s.tried.length,
      ...(s.startedAt !== undefined ? { startWaitMs: Math.max(0, s.startedAt - ((s.manual || s.catchUp || s.queued) && s.firedAt !== undefined ? s.firedAt : s.at)) } : {}),
      stages: [],
      totals: { runs: 0, durationMs: 0, turns: 0 },
      dispositions: { confirmed: 0, dismissed: 0, deferred: 0, accepted: 0, byPeople: 0, reverted: 0 },
      reports: [],
      sinks: [],
    };
    if (goal) {
      card.goalTitle = goal.title;
      card.goalState = goal.state;
      card.goalCreatedAt = goal.createdAt;
      const all = await this.store.listSteps({ goal: goal.id });
      const byId = new Map(all.map((x) => [x.id, x] as const));
      const plans = await this.store.listPlans(goal.id);
      let fold: Fold | undefined;
      for (const step of all) {
        if (isMovedAway(step)) continue;
        const stage = stageCard(step, byId, plans, now);
        card.stages.push(stage);
        card.totals.runs += stage.runs;
        card.totals.durationMs += stage.durationMs;
        card.totals.turns += stage.turns;
        if (stage.costUsd !== undefined) card.totals.costUsd = (card.totals.costUsd ?? 0) + stage.costUsd;
        const f = (step.rounds ?? []).filter((r) => r.fold).at(-1)?.fold;
        if (f) {
          fold ??= { new: 0, repeat: 0, regression: 0, resolved: 0, carried: 0 };
          for (const k of ["new", "repeat", "regression", "resolved", "carried"] as const) fold[k] += f[k];
        }
      }
      if (fold) card.fold = fold;
      // Raising records, their lineages and items.
      const pairs = new Map<string, { lineage: string; fp: string }>();
      const lineages = new Set<string>();
      for (const step of all) {
        for (const rec of await this.store.listReviews({ step: step.id, raising: true })) {
          lineages.add(rec.lineage);
          for (const it of rec.record.items) pairs.set(`${rec.lineage}\n${it.fp}`, { lineage: rec.lineage, fp: it.fp });
        }
      }
      if (lineages.size) {
        const items: RunItems = { raised: 0, open: 0, confirmed: 0, accepted: 0, dismissed: 0, deferred: 0, resolved: 0 };
        for (const { lineage, fp } of pairs.values()) {
          items.raised++;
          const row = (await ctx.items(this.store, lineage)).get(fp);
          if (row) items[row.state]++;
        }
        card.items = items;
      }
      for (const lineage of [...lineages].sort()) {
        for (const { entry: e } of await ctx.history(this.store, lineage)) {
          if (e.goal !== goal.id) continue;
          if (e.kind === "disposition") {
            card.dispositions[e.disposition]++;
            if (e.decider.kind === "person") card.dispositions.byPeople++;
          } else if (e.kind === "revert") card.dispositions.reverted++;
        }
      }
      card.reports = (await this.store.listArtifacts({ goal: goal.id })).filter((a) => a.kind === "report").map((a) => a.id);
      // Sinks: the live finding steps of the items filed in this goal.
      const sinks = new Map<string, { goal: string; repo: string; topic: string; steps: number }>();
      for (const lineage of [...lineages].sort()) {
        for (const filed of await this.filedItems(lineage, goal.id)) {
          for (const c of await ctx.cleanGoals(this.store)) {
            // The live finding step of the item in `c` (as findingStepsOf finds it).
            const step = await this.store.getStep(`${c.id}.${findingStepId(lineage, filed.row.fp)}`);
            if (!c.sink || step?.finding?.lineage !== lineage || step.finding.fp !== filed.row.fp || isMovedAway(step)) continue;
            const cur = sinks.get(c.id) ?? { goal: c.id, repo: c.sink.repo, topic: c.sink.topic, steps: 0 };
            cur.steps++;
            sinks.set(c.id, cur);
          }
        }
      }
      card.sinks = [...sinks.values()].sort((a, b) => goalSeq(a.goal) - goalSeq(b.goal) || cmp(a.goal, b.goal));
    }
    ctx.cards.set(`${s.pulse}\n${s.slot}`, card);
    return { ...card };
  }

  // ---------- RL-14: efficiency cards, windows and the stuck signal ----------

  /** `GET /v1/goals/:id/efficiency`: the efficiency card of a goal and its steps (all time). */
  async goalEfficiency(id: string): Promise<GoalEfficiency> {
    return this.store.tx(async () => {
      const goal = await this.goalOr404(id);
      const steps = await this.store.listSteps({ goal: goal.id });
      const rows = await this.store.listStepTimes({ goal: goal.id });
      const types = new Set<string>(FIGURE_EVENTS);
      const events = (await this.store.eventsFor({ goal: goal.id })).filter((e) => types.has(e.type));
      return goalCard(goal, steps, rows, events, this.now());
    });
  }

  /** `GET /v1/efficiency`: figures inside a window, per goal, per repo and in total. */
  async efficiencyWindow(q: { days?: string | undefined; since?: string | undefined; until?: string | undefined; repo?: string | undefined; trial?: string | undefined; steps?: string | undefined }): Promise<EfficiencyWindow> {
    const D = 86_400_000;
    if (q.days !== undefined && (q.since !== undefined || q.until !== undefined)) throw new HubError(400, "days cannot be combined with since or until");
    const time = (name: string, v: string | undefined): number | undefined => {
      if (v === undefined) return undefined;
      const bad = () => new HubError(400, `${name} must be milliseconds since the epoch or an ISO time`);
      if (/^\d{1,15}$/.test(v)) return Number(v);
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(v)) throw bad();
      const t = Date.parse(v);
      if (Number.isNaN(t)) throw bad();
      return t;
    };
    let days: number | undefined;
    if (q.days !== undefined) {
      days = /^\d{1,2}$/.test(q.days) ? Number(q.days) : NaN;
      if (!Number.isInteger(days) || days < 1 || days > 90) throw new HubError(400, "days must be a whole number from 1 to 90");
    }
    const sinceGiven = time("since", q.since);
    const untilGiven = time("until", q.until);
    const trial = q.trial ?? "exclude";
    if (trial !== "exclude" && trial !== "include") throw new HubError(400, "trial must be exclude or include");
    const now = this.now();
    let since: number;
    let until: number;
    if (sinceGiven === undefined && untilGiven === undefined) {
      const midnight = Math.floor(now / D) * D;
      since = midnight - ((days ?? 7) - 1) * D;
      until = now + 1;
    } else {
      until = untilGiven ?? now + 1;
      since = sinceGiven ?? until - 7 * D;
      if (since >= until) throw new HubError(400, "since must be before until");
      if (until - since > 90 * D) throw new HubError(400, "the window is at most 90 days");
    }
    const withSteps = q.steps === "1";
    return this.store.tx(async () => {
      const lc = (x: string) => x.toLowerCase();
      // Candidates: steps with state time overlapping the window, events in it, or rounds finished in it.
      const ids = new Set<string>();
      for (const r of await this.store.listStepTimes({ since, until })) ids.add(lc(r.step));
      const events = await this.store.eventsBetween(since, until, FIGURE_EVENTS);
      for (const e of events) if (e.step) ids.add(lc(e.step));
      const byId = new Map<string, Step>();
      for (const s of await this.store.listSteps({ updatedSince: since })) {
        byId.set(lc(s.id), s);
        if ((s.rounds ?? []).some((r) => r.finishedAt >= since && r.finishedAt < until)) ids.add(lc(s.id));
      }
      const goals = new Map<string, Goal | undefined>();
      const goalOf = async (g: string) => {
        if (!goals.has(g)) goals.set(g, await this.store.getGoal(g));
        return goals.get(g);
      };
      const picked: Step[] = [];
      for (const id of ids) {
        const s = byId.get(id) ?? (await this.store.getStep(id));
        if (!s) continue;
        if (q.repo !== undefined && s.repo !== q.repo) continue;
        const g = await goalOf(s.goal);
        if (!g || (trial === "exclude" && g.trial === true)) continue;
        picked.push(s);
      }
      const rows = await this.store.listStepTimes({ steps: picked.map((s) => s.id) });
      const out: { goal: Goal; rows: StepWindowRow[]; order: Map<string, number> }[] = [];
      const perGoal = new Map<string, (typeof out)[number]>();
      for (const s of picked) {
        const row = stepWindow(
          s,
          rows.filter((r) => lc(r.step) === lc(s.id)),
          events.filter((e) => e.step !== undefined && lc(e.step) === lc(s.id)),
          since,
          until,
        );
        if (!row) continue;
        let g = perGoal.get(s.goal);
        if (!g) {
          const goal = (await goalOf(s.goal)) as Goal;
          const order = new Map((await this.store.listSteps({ goal: goal.id })).map((x, i) => [x.id, i] as const));
          g = { goal, rows: [], order };
          perGoal.set(s.goal, g);
          out.push(g);
        }
        g.rows.push(row);
      }
      out.sort((a, b) => goalSeq(b.goal.id) - goalSeq(a.goal.id));
      const all = out.flatMap((g) => g.rows);
      const repos = [...new Set(all.map((r) => r.repo))].sort().map((repo) => ({ repo, ...rollup(all.filter((r) => r.repo === repo)) }));
      return {
        window: { since, until },
        total: rollup(all),
        repos,
        goals: out.map((g) => {
          const stepRows = [...g.rows].sort((a, b) => (g.order.get(a.step) ?? 0) - (g.order.get(b.step) ?? 0));
          return { goal: g.goal.id, title: g.goal.title, state: g.goal.state, trial: g.goal.trial === true, ...rollup(stepRows), ...(withSteps ? { stepRows } : {}) };
        }),
      };
    });
  }

  /** `GET /v1/stuck`: sessions waiting on a person too long, claimed steps turning without a commit. */
  async stuck(q: { needsYouMs?: string | undefined; turns?: string | undefined; repo?: string | undefined; trial?: string | undefined }): Promise<Stuck> {
    const t = stuckQuery(q);
    return this.store.tx(async () => {
      const { sessions, steps, unmeasured } = await this.stuckRows({ ...t, repo: q.repo }, this.now());
      const repoNames = [...new Set([...sessions.map((x) => x.repo), ...steps.map((x) => x.repo)])].sort();
      return {
        thresholds: { needsYouMs: t.needsYouMs, turns: t.turns },
        sessions,
        steps: steps.map(({ reachedAt: _, ...row }) => row),
        repos: repoNames.map((repo) => ({ repo, sessions: sessions.filter((x) => x.repo === repo).length, steps: steps.filter((x) => x.repo === repo).length })),
        unmeasured,
      };
    });
  }

  /**
   * RL-14 stuck rows (inside the caller's transaction), shared by `GET /v1/stuck` and RL-22's team
   * attention: sessions in needs_you on a step they hold past `needsYouMs`, claimed steps with at
   * least `turns` turns since their last commit. RL-22: each step row carries `reachedAt`, the start
   * of the turn that reached the floor (the `turns`-th turn after the last commit).
   */
  private async stuckRows(
    o: { needsYouMs: number; turns: number; repo?: string | undefined; trial: "exclude" | "include" },
    now: number,
  ): Promise<{ sessions: Stuck["sessions"]; steps: (Stuck["steps"][number] & { reachedAt: number })[]; unmeasured: number }> {
    const goals = new Map<string, Goal | undefined>();
    const passes = async (s: Step) => {
      if (o.repo !== undefined && s.repo !== o.repo) return false;
      if (!goals.has(s.goal)) goals.set(s.goal, await this.store.getGoal(s.goal));
      const g = goals.get(s.goal);
      return g !== undefined && (o.trial === "include" || g.trial !== true);
    };
    const sessions: Stuck["sessions"] = [];
    let unmeasured = 0;
    for (const hs of await this.store.listSessions({ live: true })) {
      const x = hs.session;
      if (x.state !== "needs_you" || x.step === undefined) continue;
      const s = await this.store.getStep(x.step);
      if (!s || !heldBy(s, x.sid, hs.userId, hs.machineId) || !(await passes(s))) continue;
      if (x.stateSince === undefined) {
        unmeasured++;
        continue;
      }
      const forMs = now - x.stateSince;
      if (forMs < o.needsYouMs) continue;
      sessions.push({ sid: x.sid, user: hs.userId, machine: hs.machineId, step: s.id, goal: s.goal, repo: s.repo, ...(x.needs ? { needs: x.needs } : {}), since: x.stateSince, forMs, lastSeenAt: hs.updatedAt });
    }
    sessions.sort((a, b) => b.forMs - a.forMs || (a.sid < b.sid ? -1 : a.sid > b.sid ? 1 : 0));
    const steps: (Stuck["steps"][number] & { reachedAt: number })[] = [];
    for (const s of await this.store.listSteps({ state: "claimed" })) {
      if (!(await passes(s))) continue;
      const evs = (await this.store.eventsFor({ step: s.id })).filter((e) => e.type === "session.turn_started");
      const t = turnsSinceCommit(s, evs);
      if (t.turns < o.turns) continue;
      const after = t.commitAt ?? Number.NEGATIVE_INFINITY;
      const counted = evs.filter((e) => e.at > after).sort((a, b) => a.at - b.at);
      const reachedAt = counted[o.turns - 1]?.at as number;
      steps.push({
        step: s.id,
        goal: s.goal,
        repo: s.repo,
        ...(s.holderUser ? { holder: s.holderUser } : {}),
        turns: t.turns,
        ...(t.commit ? { commit: t.commit, commitAt: t.commitAt } : {}),
        ...(s.claimedAt !== undefined ? { claimedAt: s.claimedAt } : {}),
        reachedAt,
      });
    }
    steps.sort((a, b) => b.turns - a.turns || (a.step < b.step ? -1 : a.step > b.step ? 1 : 0));
    return { sessions, steps, unmeasured };
  }

  /**
   * RL-22: `GET /v1/attention?team=1`: every open item of the team in one read (the kinds and
   * fields of mesh-ai ADR-0025 D24.1), for a service with goals:read or an admin.
   */
  async teamAttention(
    actor: Actor,
    q: { team: string; needsYouMs?: string | undefined; turns?: string | undefined; trial?: string | undefined; limit?: string | undefined; snoozed?: string | undefined },
  ): Promise<TeamAttention> {
    if (q.team !== "1") throw refuse(400, "bad-query", "team must be 1");
    const t = stuckQuery(q, true);
    const limit = limitQuery(q.limit);
    const mode = snoozedQuery(q.snoozed);
    const service = actor.roles.includes("service") && !actor.roles.includes("member");
    if (!service && !actor.roles.includes("admin")) throw refuse(403, "team-forbidden", "team=1 is for admins and service tokens");
    return this.store.tx(async () => {
      const now = this.now();
      const all = await this.teamItems(t, now);
      const { items, snoozed } = await this.withSnoozes(all, mode, now);
      const users = (await this.store.listUsers())
        .filter((u) => !(u.roles.includes("service") && !u.roles.includes("member")))
        .map((u) => u.id)
        .sort();
      return { generatedAt: now, thresholds: { needsYouMs: t.needsYouMs, turns: t.turns }, truncated: items.length > limit, users, items: items.slice(0, limit), ...(snoozed !== undefined ? { snoozed } : {}) };
    });
  }

  /** RL-22: every open item of the team, oldest first (RL-64: before snoozes and `limit`). Inside a transaction. */
  private async teamItems(t: { needsYouMs: number; turns: number; trial: "exclude" | "include" }, now: number): Promise<TeamAttentionItem[]> {
    const goals = await this.store.listGoals();
    const goalById = new Map(goals.map((g) => [g.id, g] as const));
    const open = (g: Goal | undefined): g is Goal => g !== undefined && g.state !== "done" && g.state !== "dropped" && (t.trial === "include" || g.trial !== true);
    const machines = await this.store.listMachines();
    const machineById = new Map(machines.map((m) => [m.id, m] as const));
    const allSteps = await this.store.listSteps();
    const stepById = new Map(allSteps.map((s) => [s.id, s] as const));
    const times = new Map<string, Map<string, Step>>();
    const plansOf = new Map<string, Plan[]>();
    const readyAt = async (s: Step): Promise<number> => {
      if (!times.has(s.goal)) {
        times.set(s.goal, new Map(allSteps.filter((x) => x.goal === s.goal).map((x) => [x.id, x] as const)));
        plansOf.set(s.goal, await this.store.listPlans(s.goal));
      }
      const st = stageTimes(s, times.get(s.goal) as Map<string, Step>, plansOf.get(s.goal) ?? [], now);
      return st.cycleReadyAt ?? st.readyAt ?? s.updatedAt;
    };
    const items: TeamAttentionItem[] = [];
    const add = (
      kind: TeamAttentionItem["kind"],
      o: { goal?: Goal | undefined; step?: Step | undefined; who: string | null | undefined; at: number; text: string; key2?: string | undefined; key3?: string | undefined; key1?: string | undefined },
      extra: Partial<TeamAttentionItem> = {},
    ) => {
      const goalId = o.goal?.id ?? null;
      const stepId = o.step?.id ?? null;
      items.push({
        key: `${kind}:${o.key1 ?? goalId ?? "-"}:${o.key2 ?? stepId ?? "-"}:${o.key3 ?? "-"}`,
        kind,
        goal: goalId,
        step: stepId,
        repo: o.step?.repo ? o.step.repo : (o.goal?.primaryRepo ?? null),
        who: o.who ?? null,
        at: o.at,
        text: o.text,
        ...(o.goal ? { goalTitle: o.goal.title } : {}),
        ...(o.step ? { stepTitle: o.step.title } : {}),
        ...extra,
      });
    };

    for (const g of goals) {
      if (!open(g) || g.state !== "awaiting_approval") continue;
      const plan = (await this.store.listPlans(g.id)).filter((p) => p.decision === "pending").at(-1);
      if (!plan) continue;
      add("plan", { goal: g, who: g.ownerId, at: plan.proposedAt ?? g.updatedAt, text: `Plan v${plan.version} for ${g.id} "${g.title}" awaits approval` }, { planVersion: plan.version });
    }
    for (const s of allSteps) {
      const g = goalById.get(s.goal);
      if (!open(g)) continue;
      const debrief = isDebrief(s.policy);
      if (s.state === "ready" && s.kind === "gate") add("gate", { goal: g, step: s, who: g.ownerId, at: s.updatedAt, text: `Gate ${s.policy?.gate ?? s.id} for ${g.id} "${g.title}" waits for a decision` });
      if (s.state === "ready" && debrief && !(s.read && s.read.round === (s.rounds?.length ?? 0) + 1)) {
        const who = debriefAssignee(s.policy, g.ownerId);
        add("debrief", { goal: g, step: s, who, at: await readyAt(s), text: `Debrief ${s.id} "${s.title}" waits for ${who}` });
      }
      if (s.state === "parked") add("parked", { goal: g, step: s, who: g.ownerId, at: s.parkedAt ?? s.updatedAt, text: `${s.id} is parked: ${s.parkedReason ?? ""}` }, s.parkedReason !== undefined ? { reason: s.parkedReason } : {});
      if (s.state === "failed") add("failed", { goal: g, step: s, who: g.ownerId, at: s.updatedAt, text: `${s.id} failed: ${s.summary ?? ""}` }, s.summary !== undefined ? { reason: s.summary } : {});
      if (s.state === "paused") add("paused", { goal: g, step: s, who: s.holderUser, at: s.pausedAt ?? s.updatedAt, text: `${s.id} is paused (holder ${s.holderUser ?? "?"} went away)` }, s.holderUser ? { holder: s.holderUser } : {});
      if (s.state === "claimed" && s.holderSid) {
        const hs = await this.sessionOf(s.holderSid);
        if (hs?.state === "stalled") add("stalled", { goal: g, step: s, who: s.holderUser, at: hs.lastStopAt ?? hs.lastEventAt, text: `${s.id} stalled in ${s.holderUser ?? "?"}'s session`, key3: hs.sid }, { sid: hs.sid });
      }
      if (s.state === "ready" && s.kind !== "gate" && !debrief && !s.holderUser && s.offer?.state !== "offered") {
        add("ready-unclaimed", { goal: g, step: s, who: null, at: await readyAt(s), text: `${s.id} "${s.title}" is ready and unclaimed` }, { stepKind: s.kind, ...(s.policy?.mode ? { mode: s.policy.mode } : {}) });
      }
      if (s.state === "ready" && s.offer?.state === "offered") {
        const m = machineById.get(s.offer.to.machine);
        add("offer", { goal: g, step: s, who: m?.userId, at: s.offer.at, text: `@${s.offer.by} offers ${s.id} "${s.title}" to ${m ? machineName(m) : s.offer.to.machine}` }, { targetMachine: s.offer.to.machine });
      }
    }
    for (const o of await this.overdueDebriefs(goals, now)) {
      add(
        "debrief-overdue",
        { goal: o.goal, step: o.step, who: o.assignee, at: o.sla.dueAt, text: `Debrief ${o.step.id} "${o.step.title}" is overdue: waiting since ${new Date(o.sla.since).toISOString()}, SLA ${o.step.policy?.sla ?? ""}` },
        { sla: { dueAt: o.sla.dueAt, breached: true, escalated: o.sla.escalated }, ...(o.sla.escalated ? { escalatedTo: o.owner } : {}) },
      );
    }
    for (const qu of await this.store.openQuestions()) {
      const s = qu.step ? stepById.get(qu.step) : undefined;
      // RL-58 REQ-NY-2: a question on a step of a done or dropped goal is not listed.
      const qg = s ? goalById.get(s.goal) : undefined;
      if (qg?.state === "done" || qg?.state === "dropped") continue;
      add(
        "hub-question",
        { goal: s ? goalById.get(s.goal) : undefined, step: s, who: qu.toUsers[0], at: qu.at, text: `${qu.fromUser} asks: ${qu.text}`, key3: String(qu.id) },
        { question: qu.id, ...(qu.sid ? { sid: qu.sid } : {}), toUsers: qu.toUsers },
      );
    }
    const stuck = await this.stuckRows({ needsYouMs: t.needsYouMs, turns: t.turns, trial: t.trial }, now);
    for (const r of stuck.steps) {
      const g = goalById.get(r.goal);
      if (!open(g)) continue;
      add("stuck-step", { goal: g, step: stepById.get(r.step), who: r.holder ?? g.ownerId, at: r.reachedAt, text: `${r.step} has ${r.turns} turns since its last commit` }, { turns: r.turns, ...(r.holder ? { holder: r.holder } : {}) });
    }
    for (const r of stuck.sessions) {
      const g = goalById.get(r.goal);
      if (!open(g)) continue;
      add(
        "stuck-session",
        { goal: g, step: stepById.get(r.step), who: r.user, at: r.since, text: `${r.sid} has waited for a person for ${Math.round(r.forMs / 60_000)} min on ${r.step}`, key3: r.sid },
        { sid: r.sid, machine: r.machine, forMs: r.forMs },
      );
    }
    for (const hs of await this.store.listSessions({ live: true })) {
      const x = hs.session;
      if (x.state !== "needs_you") continue;
      const s = x.step ? stepById.get(x.step) : undefined;
      const g = s ? goalById.get(s.goal) : undefined;
      if (s && !open(g)) continue;
      add(
        "needs-you-session",
        { goal: g, step: s, who: hs.userId, at: x.stateSince ?? x.lastStopAt ?? x.lastEventAt, text: `${x.repo?.name ?? x.name ?? x.sid.slice(0, 8)}: ${needsLabel(x)}`, key3: x.sid },
        { sid: x.sid, machine: hs.machineId, ...(x.needs ? { needs: x.needs } : {}) },
      );
    }
    for (const p of await this.store.listPulses({})) {
      if (p.deletedAt !== undefined || !p.enabled) continue;
      const last = await this.lastSlot(p.id, t.trial === "include");
      if (last?.state === "missed") {
        add("slot-missed", { who: p.owner, at: last.at, text: `Pulse ${p.id} "${p.title}" missed its slot ${last.slot}${last.reason ? `: ${last.reason}` : ""}`, key1: p.id, key2: last.slot }, { pulse: p.id, slot: last.slot, ...(last.reason ? { reason: last.reason } : {}) });
      }
      const blocked = await this.blockedBy(p, now);
      if (blocked) {
        const g = goalById.get(blocked.goal);
        add("pulse-blocked", { goal: g, step: stepById.get(blocked.step), who: p.owner, at: g?.createdAt ?? now, text: `Pulse ${p.id} "${p.title}" is blocked by ${blocked.step}`, key1: p.id }, { pulse: p.id });
      }
    }
    items.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return items;
  }

  /**
   * RL-64 REQ-NYV-9, REQ-NYV-10: `exclude` leaves out the items whose subject has a snooze that has not ended and
   * counts them; `include` marks them with `snoozedUntil` and `snoozedBy` (no count).
   */
  private async withSnoozes<T extends { key?: string | undefined; snoozedUntil?: number | undefined; snoozedBy?: string | undefined }>(
    all: T[],
    mode: "exclude" | "include",
    now: number,
  ): Promise<{ items: T[]; snoozed?: number }> {
    const snoozes = await this.store.activeSnoozes(now);
    const of = (i: T) => {
      const subject = attentionSubject(i.key ?? "");
      return subject === undefined ? undefined : snoozes.get(subject);
    };
    if (mode === "include") {
      return {
        items: all.map((i) => {
          const z = of(i);
          return z ? { ...i, snoozedUntil: z.until, snoozedBy: z.by } : i;
        }),
      };
    }
    const items = all.filter((i) => of(i) === undefined);
    return { items, snoozed: all.length - items.length };
  }

  /** RL-64: `GET /v1/attention` (personal form) with the snoozes applied. */
  async personalAttention(viewer: Actor, q: { snoozed?: string | undefined }): Promise<{ attention: Attention[]; snoozed?: number }> {
    const mode = snoozedQuery(q.snoozed);
    return this.store.tx(async () => {
      const { items, snoozed } = await this.withSnoozes(await this.attentionFor(viewer), mode, this.now());
      return { attention: items, ...(snoozed !== undefined ? { snoozed } : {}) };
    });
  }

  /**
   * RL-64: refuse (404 `attention-unknown`) unless `actor` may snooze `subject`: an item of it is in their personal
   * form, or in the team form with them as `who`, or in the team form and they are an admin.
   */
  private async snoozeAllowed(actor: Actor, key: string, subject: string, now: number): Promise<void> {
    if ((await this.attentionFor(actor)).some((i) => attentionSubject(i.key ?? attentionKey(i)) === subject)) return;
    const admin = actor.roles.includes("admin");
    const team = await this.teamItems(stuckQuery({ trial: "include" }, true), now);
    if (team.some((i) => attentionSubject(i.key) === subject && (admin || i.who === actor.userId))) return;
    throw refuse(404, "attention-unknown", `no Needs-you item ${key} that you may snooze`);
  }

  /** RL-64 `POST /v1/attention/snooze`: hide every item of the key's subject until `until`. */
  async snoozeAttention(actor: Actor, b: AttentionSnoozeRequest): Promise<AttentionSnoozeResult> {
    const subject = attentionSubject(b.key);
    if (subject === undefined) throw refuse(400, "bad-key", `${b.key} is not a Needs-you key`);
    const now = this.now();
    if (b.until <= now || b.until > now + SNOOZE_MAX_MS) throw refuse(400, "bad-until", "until must be later than now and at most 30 days ahead");
    return await this.store.tx(async () => {
      await this.snoozeAllowed(actor, b.key, subject, now);
      await this.store.saveSnooze({ subject, key: b.key, until: b.until, by: actor.userId, at: now });
      await this.emit({ type: "attention.snoozed", user: actor.userId, payload: { key: b.key, subject, until: b.until, ...viaOf(actor) } });
      return { key: b.key, subject, snoozedUntil: b.until, snoozedBy: actor.userId };
    });
  }

  /** RL-64 `POST /v1/attention/unsnooze`: end the snooze of the key's subject; without one, write nothing. */
  async unsnoozeAttention(actor: Actor, b: AttentionUnsnoozeRequest): Promise<AttentionSnoozeResult> {
    const subject = attentionSubject(b.key);
    if (subject === undefined) throw refuse(400, "bad-key", `${b.key} is not a Needs-you key`);
    const now = this.now();
    return await this.store.tx(async () => {
      await this.snoozeAllowed(actor, b.key, subject, now);
      if (await this.store.deleteSnooze(subject, now)) await this.emit({ type: "attention.unsnoozed", user: actor.userId, payload: { key: b.key, subject, ...viaOf(actor) } });
      return { key: b.key, subject, snoozedUntil: null };
    });
  }

  /** RL-22: `GET /v1/questions?state=open`: every unanswered question for a service or an admin, those addressed to a member. */
  async openQuestionsFor(actor: Actor, q: { state?: string | undefined; limit?: string | undefined }): Promise<OpenQuestions> {
    if (q.state !== "open") throw refuse(400, "bad-query", "state must be open");
    const limit = limitQuery(q.limit);
    const all = (actor.roles.includes("service") && !actor.roles.includes("member")) || actor.roles.includes("admin");
    return this.store.tx(async () => {
      const qs = (await this.store.openQuestions()).filter((x) => all || x.toUsers.includes(actor.userId)).sort((a, b) => a.at - b.at || a.id - b.id);
      const questions: OpenQuestions["questions"] = [];
      for (const x of qs.slice(0, limit)) {
        const s = x.step ? await this.store.getStep(x.step) : undefined;
        questions.push({
          id: x.id,
          ...(s ? { goal: s.goal, step: s.id, ...(s.repo ? { repo: s.repo } : {}) } : x.step ? { step: x.step } : {}),
          ...(x.sid ? { sid: x.sid } : {}),
          fromUser: x.fromUser,
          toUsers: x.toUsers,
          text: x.text,
          at: x.at,
        });
      }
      return { truncated: qs.length > limit, questions };
    });
  }

  /**
   * RL-19: `GET /v1/findings/rollup`: open and accepted items by severity per (preset, repo) over the
   * lineages with a raising record in the window, with the newest report, the pulse and the kind.
   */
  async findingsRollup(q: { days?: string | undefined; repo?: string | undefined; preset?: string | undefined; trial?: string | undefined }): Promise<FindingsRollup> {
    let days = 30;
    if (q.days !== undefined) {
      days = /^\d{1,3}$/.test(q.days) ? Number(q.days) : NaN;
      if (!Number.isInteger(days) || days < 1 || days > 365) throw new HubError(400, "days must be a whole number from 1 to 365");
    }
    const trial = q.trial ?? "exclude";
    if (trial !== "exclude" && trial !== "include") throw new HubError(400, "trial must be exclude or include");
    const withTrial = trial === "include";
    return this.store.tx(async () => {
      const now = this.now();
      const since = now - days * 86_400_000;
      const goals = new Map((await this.store.listGoals()).map((g) => [g.id, g] as const));
      const livePulses = new Set((await this.store.listPulses({})).filter((p) => p.deletedAt === undefined).map((p) => p.id));
      // Counted records, in insertion order (a later one wins a tie on `at`).
      const counted: StoredReview[] = [];
      for (const r of await this.store.listReviews({ raising: true, since })) {
        if (r.at > now) continue;
        const g = goals.get(r.goal);
        if (!g || g.calibration !== undefined || g.spotCheck !== undefined) continue;
        if (g.trial === true && !withTrial) continue;
        counted.push(r);
      }
      const recordsOf = new Map<string, StoredReview[]>();
      for (const r of counted) {
        const list = recordsOf.get(r.lineage) ?? [];
        list.push(r);
        recordsOf.set(r.lineage, list);
      }
      const lineages = [...recordsOf.keys()].sort(cmp);
      const presetOf = (l: string) => {
        const i = l.indexOf("|");
        return i < 0 ? l : l.slice(0, i);
      };
      // Rows: the lineage repo of each selected lineage, and the target repo of each counted item.
      interface Acc {
        preset: string;
        repo: string;
        contributing: Set<string>;
        open: RollupRow["open"];
        accepted: RollupRow["accepted"];
      }
      const rows = new Map<string, Acc>();
      const rowOf = (preset: string, repo: string): Acc => {
        const key = JSON.stringify([preset, repo]);
        let a = rows.get(key);
        if (!a) {
          a = { preset, repo, contributing: new Set(), ...emptyFindings() };
          rows.set(key, a);
        }
        return a;
      };
      for (const l of lineages) rowOf(presetOf(l), lineageRepo(l)).contributing.add(l);
      for (const item of await this.store.listItemsIn(lineages)) {
        const open = item.state === "open" || item.state === "confirmed";
        if (!open && item.state !== "accepted") continue;
        const a = rowOf(presetOf(item.lineage), targetRepo(item));
        a.contributing.add(item.lineage);
        (open ? a.open : a.accepted)[item.severity]++;
      }
      const picked = [...rows.values()]
        .filter((a) => (q.repo === undefined || a.repo === q.repo) && (q.preset === undefined || a.preset === q.preset))
        .sort((a, b) => cmp(a.repo, b.repo) || cmp(a.preset, b.preset));
      // Source records of each row; the report artifacts of their steps in one read.
      const sourcesOf = new Map<Acc, StoredReview[]>();
      const steps = new Set<string>();
      const order = new Map(counted.map((r, i) => [r, i] as const));
      for (const a of picked) {
        const home = [...a.contributing].filter((l) => lineageRepo(l) === a.repo);
        const src = (home.length ? home : [...a.contributing]).flatMap((l) => recordsOf.get(l) ?? []);
        // Newest first: larger `at`, then later insertion.
        src.sort((x, y) => y.at - x.at || (order.get(y) ?? 0) - (order.get(x) ?? 0));
        sourcesOf.set(a, src);
        for (const r of src) steps.add(r.step);
      }
      const reportsOf = new Map<string, StoredArtifact[]>();
      for (const art of await this.store.listArtifacts({ steps: [...steps].sort(cmp) })) {
        if (art.kind !== "report") continue;
        const list = reportsOf.get(art.step) ?? [];
        list.push(art);
        reportsOf.set(art.step, list);
      }
      const out: RollupRow[] = [];
      for (const a of picked) {
        const src = sourcesOf.get(a) ?? [];
        const newest = src[0] as StoredReview;
        const kindGoal = goals.get(newest.goal);
        const kind = kindGoal?.preset ? presetKind(kindGoal.preset.text) : undefined;
        let pulse: string | undefined;
        for (const r of src) {
          const p = goals.get(r.goal)?.refs?.pulse;
          if (p !== undefined && livePulses.has(p)) {
            pulse = p;
            break;
          }
        }
        let latest: StoredArtifact | undefined;
        for (const step of new Set(src.map((r) => r.step))) {
          for (const art of reportsOf.get(step) ?? []) {
            if (!latest || art.createdAt > latest.createdAt || (art.createdAt === latest.createdAt && art.id > latest.id)) latest = art;
          }
        }
        out.push({
          preset: a.preset,
          repo: a.repo,
          ...(kind !== undefined ? { kind } : {}),
          ...(pulse !== undefined ? { pulse } : {}),
          lineages: a.contributing.size,
          lastRaisedAt: newest.at,
          open: a.open,
          accepted: a.accepted,
          ...(latest
            ? {
                latestReport: {
                  ref: latest.id,
                  at: latest.createdAt,
                  goal: latest.goal,
                  step: latest.step,
                  round: latest.round,
                  ...(latest.title !== undefined ? { title: latest.title } : {}),
                  ...(latest.prunedAt !== undefined ? { pruned: true as const } : {}),
                },
              }
            : {}),
        });
      }
      return { window: { since, until: now, days }, rows: out };
    });
  }

  /** `GET /v1/health`: a scorecard per pulse and a total. */
  async health(q: { days?: string | undefined; repo?: string | undefined; topic?: string | undefined; trial?: string | undefined }): Promise<Health> {
    let days = 7;
    if (q.days !== undefined) {
      days = /^\d{1,2}$/.test(q.days) ? Number(q.days) : NaN;
      if (!Number.isInteger(days) || days < 1 || days > 90) throw new HubError(400, "days must be a whole number from 1 to 90");
    }
    const trial = q.trial ?? "exclude";
    if (trial !== "exclude" && trial !== "include") throw new HubError(400, "trial must be exclude or include");
    const withTrial = trial === "include";
    const topic = q.topic === undefined ? undefined : q.topic.trim().toLowerCase();
    return this.store.tx(async () => {
      const now = this.now();
      const since = now - days * 86_400_000;
      const inWindow = (t: number) => t >= since && t <= now;
      const pulses = (await this.store.listPulses({}))
        .filter((p) => p.deletedAt === undefined)
        .filter((p) => q.repo === undefined || p.params.repo === q.repo)
        .filter((p) => topic === undefined || topic === ALL_TOPIC || p.topics.includes(topic))
        .sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2)));
      const allGoals = await this.store.listGoals();
      const goalById = new Map(allGoals.map((g) => [g.id, g] as const));
      const counted = (g: Goal) => withTrial || g.trial !== true;
      // Runs in the window: steps updated since the window opened (a step's updatedAt ≥ each round's finishedAt).
      const recent = await this.store.listSteps({ updatedSince: since });
      // Raising records once: the lineages each goal names.
      const lineagesOf = new Map<string, Set<string>>();
      for (const r of await this.store.listReviews({ raising: true })) {
        const set = lineagesOf.get(r.goal) ?? new Set<string>();
        set.add(r.lineage);
        lineagesOf.set(r.goal, set);
      }
      const ctx = new CardCtx();
      const out: PulseHealth[] = [];
      const totalLineages = new Set<string>();
      for (const p of pulses) {
        const goals = allGoals.filter((g) => g.refs?.pulse === p.id && counted(g));
        const goalIds = new Set(goals.map((g) => g.id));
        const slotsIn = await this.store.listSlots({ pulse: p.id, since });
        const windowSlots = slotsIn.filter((s) => inWindow(s.at));
        const slots: PulseHealth["slots"] = { due: 0, fired: 0, started: 0, skipped: 0, missed: {}, abandoned: 0, queued: 0 };
        let manual = 0;
        const slotGoals = new Set<string>();
        for (const s of windowSlots) {
          if (s.manual) {
            if (withTrial || s.trial !== true) {
              manual++;
              if (s.goal !== undefined) slotGoals.add(s.goal);
            }
            continue;
          }
          slots.due++;
          if (s.startedAt !== undefined) slots.started++;
          if (s.state === "missed") {
            const r = s.reason ?? "error";
            slots.missed[r] = (slots.missed[r] ?? 0) + 1;
          } else slots[s.state]++;
          if (s.goal !== undefined) slotGoals.add(s.goal);
        }
        const lastSlot = await this.lastSlot(p.id, withTrial);
        const blockedBy = await this.blockedBy(p, now);
        // Runs.
        const runs: PulseHealth["runs"] = { count: 0, durationMs: 0, turns: 0, failed: 0, overBudget: 0, denials: 0, allDismissed: 0 };
        for (const step of recent) {
          if (!goalIds.has(step.goal)) continue;
          const g = goalById.get(step.goal) as Goal;
          for (const round of step.rounds ?? []) {
            const t = round.telemetry;
            if (!t || !inWindow(round.finishedAt)) continue;
            const row = await this.runRow(step, g, round as Round & { telemetry: RunTelemetry });
            runs.count++;
            runs.durationMs += t.durationMs;
            runs.turns += t.turns;
            if (t.costUsdEstimate !== undefined) runs.costUsd = (runs.costUsd ?? 0) + t.costUsdEstimate;
            if (row.waste.failed) runs.failed++;
            if (row.waste.overBudget) runs.overBudget++;
            runs.denials += row.waste.denials;
            if (row.waste.allDismissed) runs.allDismissed++;
          }
        }
        // Goals of the window's slots.
        const gs: PulseHealth["goals"] = { created: 0, done: 0, dropped: 0, open: 0 };
        for (const id of slotGoals) {
          const g = goalById.get(id);
          if (!g || !counted(g)) continue;
          gs.created++;
          if (g.state === "done") gs.done++;
          else if (g.state === "dropped") gs.dropped++;
          else gs.open++;
        }
        // Lineages of the pulse's goals; accepted items and findings.
        const lineages = new Set<string>();
        for (const id of goalIds) for (const l of lineagesOf.get(id) ?? []) lineages.add(l);
        let accepted = 0;
        const decisions = { total: 0, byPeople: 0 };
        const findings = emptyFindings();
        for (const lineage of [...lineages].sort()) {
          totalLineages.add(lineage);
          const items = await ctx.items(this.store, lineage);
          const latestAccepted = new Map<string, { goal: string; at: number }>();
          for (const { fp, entry: e } of await ctx.history(this.store, lineage)) {
            if (e.kind === "disposition" && e.disposition === "accepted") latestAccepted.set(fp, { goal: e.goal, at: e.at });
            // RL-18: decisions in the pulse's goals in the window, and those a person took.
            if (e.kind === "disposition" && goalIds.has(e.goal) && inWindow(e.at)) {
              decisions.total++;
              if (e.decider.kind === "person") decisions.byPeople++;
            }
          }
          for (const row of items.values()) {
            if (row.state === "open" || row.state === "confirmed") findings.open[row.severity]++;
            else if (row.state === "accepted") {
              findings.accepted[row.severity]++;
              const last = latestAccepted.get(row.fp);
              if (last && goalIds.has(last.goal) && inWindow(last.at)) accepted++;
            }
          }
        }
        // Open debriefs of open goals.
        const debriefs: PulseHealth["debriefs"] = { open: 0, overdue: 0, breaches: [] };
        for (const g of goals) {
          if (g.state === "done" || g.state === "dropped") continue;
          const steps = await this.store.listSteps({ goal: g.id });
          const byId = new Map(steps.map((x) => [x.id, x] as const));
          let plans: Plan[] | undefined;
          for (const st of steps) {
            if (st.policy?.mode !== "debrief" || (st.state !== "ready" && st.state !== "claimed" && st.state !== "paused")) continue;
            debriefs.open++;
            plans ??= await this.store.listPlans(g.id);
            const t = stageTimes(st, byId, plans, now);
            const from = t.cycleReadyAt ?? t.readyAt;
            if (from !== undefined) debriefs.oldestMs = Math.max(debriefs.oldestMs ?? 0, Math.max(0, now - from));
            // RL-15: past its SLA.
            const sla = slaState(st, byId, plans, now);
            if (sla?.breached) {
              debriefs.overdue++;
              const n = (st.rounds?.length ?? 0) + 1;
              const autoAccepted = (await this.store.listDispositions({ step: st.id })).filter((d) => d.via === "auto-accept" && d.round === n).length;
              debriefs.breaches.push({
                goal: g.id,
                step: st.id,
                assignee: debriefAssignee(st.policy, g.ownerId),
                owner: p.owner,
                slaMs: sla.slaMs,
                since: sla.since,
                breachedAt: sla.dueAt,
                escalated: sla.escalated,
                autoAccepted,
              });
            }
          }
        }
        debriefs.breaches.sort((a, b) => a.breachedAt - b.breachedAt || cmp(a.step, b.step));
        out.push({
          pulse: p.id,
          title: p.title,
          owner: p.owner,
          enabled: p.enabled,
          schedule: scheduleText(p.when),
          ...(p.pausedReason !== undefined ? { pausedReason: p.pausedReason } : {}),
          ...(p.nextAt !== undefined ? { nextAt: p.nextAt } : {}),
          slots,
          manual,
          ...(lastSlot ? { lastSlot } : {}),
          ...(blockedBy ? { blockedBy } : {}),
          runs,
          goals: gs,
          accepted,
          ...perAccepted(runs.costUsd, accepted),
          debriefs,
          findings,
          decisions,
          ...decisionShare(decisions),
        });
      }
      // Total.
      const total: HealthTotal = {
        pulses: out.length,
        slots: { due: 0, fired: 0, started: 0, skipped: 0, missed: {}, abandoned: 0, queued: 0 },
        manual: 0,
        runs: { count: 0, durationMs: 0, turns: 0, failed: 0, overBudget: 0, denials: 0, allDismissed: 0 },
        goals: { created: 0, done: 0, dropped: 0, open: 0 },
        accepted: 0,
        debriefs: { open: 0, overdue: 0 },
        findings: emptyFindings(),
        calibrations: { open: 0 },
        decisions: { total: 0, byPeople: 0 },
        spotChecks: { open: 0, decided: 0, disagreed: 0 },
      };
      for (const h of out) {
        for (const k of ["due", "fired", "started", "skipped", "abandoned", "queued"] as const) total.slots[k] += h.slots[k];
        for (const [r, n] of Object.entries(h.slots.missed)) total.slots.missed[r] = (total.slots.missed[r] ?? 0) + n;
        total.manual += h.manual;
        for (const k of ["count", "durationMs", "turns", "failed", "overBudget", "denials", "allDismissed"] as const) total.runs[k] += h.runs[k];
        if (h.runs.costUsd !== undefined) total.runs.costUsd = (total.runs.costUsd ?? 0) + h.runs.costUsd;
        for (const k of ["created", "done", "dropped", "open"] as const) total.goals[k] += h.goals[k];
        total.accepted += h.accepted;
        total.debriefs.open += h.debriefs.open;
        total.decisions.total += h.decisions.total;
        total.decisions.byPeople += h.decisions.byPeople;
        total.debriefs.overdue += h.debriefs.overdue;
        if (h.debriefs.oldestMs !== undefined) total.debriefs.oldestMs = Math.max(total.debriefs.oldestMs ?? 0, h.debriefs.oldestMs);
      }
      Object.assign(total, perAccepted(total.runs.costUsd, total.accepted));
      for (const lineage of totalLineages) {
        for (const row of (await ctx.items(this.store, lineage)).values()) {
          if (row.state === "open" || row.state === "confirmed") total.findings.open[row.severity]++;
          else if (row.state === "accepted") total.findings.accepted[row.severity]++;
        }
      }
      for (const g of allGoals) {
        if (!g.calibration || g.state === "done" || g.state === "dropped") continue;
        total.calibrations.open++;
        total.calibrations.oldestMs = Math.max(total.calibrations.oldestMs ?? 0, now - g.createdAt);
      }
      // RL-18: the share of decisions people took, and the hub's spot checks (whatever the filters say).
      Object.assign(total, decisionShare(total.decisions));
      for (const x of openSpotChecks(allGoals)) {
        total.spotChecks.open++;
        total.spotChecks.oldestMs = Math.max(total.spotChecks.oldestMs ?? 0, Math.max(0, now - x.sampledAt));
      }
      for (const g of allGoals) {
        for (const x of g.spotCheck?.samples ?? []) {
          if (!x.verdict || !inWindow(x.verdict.at)) continue;
          total.spotChecks.decided++;
          if (x.verdict.verdict === "disagree") total.spotChecks.disagreed++;
        }
      }
      return { window: { since, until: now, days }, pulses: out, total };
    });
  }

  /** RL-12: what `fireSlot` would find blocking at `now` (read only); undefined when nothing blocks. */
  /** RL-12: a pulse's newest slot that passes trial (the `lastSlot` of `GET /v1/health`). */
  private async lastSlot(pulse: string, withTrial: boolean): Promise<PulseHealth["lastSlot"]> {
    let pos: { at: number; slot: string } | undefined;
    for (let guard = 0; guard < 100; guard++) {
      const batch = await this.store.listSlots({ pulse, limit: 20, ...(pos ? { before: pos } : {}) });
      const hit = batch.find((s) => withTrial || s.trial !== true);
      if (hit) return { slot: hit.slot, at: hit.at, state: hit.state, ...(hit.reason !== undefined ? { reason: hit.reason } : {}) };
      const last = batch.at(-1);
      if (batch.length < 20 || !last) return undefined;
      pos = { at: last.at, slot: last.slot };
    }
    return undefined;
  }

  private async blockedBy(p: Pulse, now: number): Promise<{ goal: string; step: string; ageMs: number } | undefined> {
    if (p.overlap === "allow") return undefined;
    for (const s of await this.store.listSlots({ pulse: p.id, state: "fired" })) {
      if (s.goal === undefined) continue;
      const g = await this.store.getGoal(s.goal);
      if (!g || g.state === "done" || g.state === "dropped" || g.trial === true) continue;
      // Started: marked, or advanceSlot would mark it before retiring.
      let started = s.startedAt !== undefined;
      if (!started) {
        const rsId = await this.runStepOf(g);
        started = await this.slotStarted(g, rsId ? await this.store.getStep(rsId) : undefined);
      }
      // Retired (not started, window over) or abandoned (started, too old) by the fire.
      if (!started && s.until !== undefined && now >= s.until) continue;
      if (started && now - g.createdAt >= p.maxGoalAgeMs) continue;
      const step = overlapBusy(await this.store.listSteps({ goal: g.id }), await this.runStepOf(g));
      if (step !== undefined) return { goal: g.id, step, ageMs: now - g.createdAt };
    }
    return undefined;
  }

  /** `GET /v1/agents/:key/stats`: an agent key's statistics per hash. */
  async agentStats(key: string, daysRaw: string | undefined, trialRaw?: string | undefined): Promise<AgentStats> {
    if (trialRaw !== undefined && trialRaw !== "exclude" && trialRaw !== "include") throw new HubError(400, "trial must be exclude or include");
    let days = 30;
    if (daysRaw !== undefined) {
      days = /^\d+$/.test(daysRaw) ? Number(daysRaw) : NaN;
      if (!Number.isInteger(days) || days < 1 || days > 365) throw new HubError(400, "days must be a whole number from 1 to 365");
    }
    if (!key || key.length > 330 || !key.includes("/")) throw new HubError(400, "an agent key is <repo>/<name>");
    return await this.store.tx(async () => {
      const scan = await this.calibrationScan();
      const since = this.now() - days * 86_400_000;
      const { countedAll, trialGoals, ...rest } = scan;
      return computeAgentStats({ key, days, since, threshold: this.config.calibration.threshold, ...rest, counted: countedAll, trialGoals, includeTrial: trialRaw === "include" });
    });
  }

  /** `GET /v1/changes` (RL-17): when each agent, profile and preset hash first appeared. */
  async changes(q: {
    kind?: string | undefined;
    agent?: string | undefined;
    profile?: string | undefined;
    preset?: string | undefined;
    repo?: string | undefined;
    since?: string | undefined;
    until?: string | undefined;
    trial?: string | undefined;
    limit?: string | undefined;
    cursor?: string | undefined;
  }): Promise<ChangesPage> {
    if (q.kind !== undefined && q.kind !== "agent" && q.kind !== "profile" && q.kind !== "preset") throw new HubError(400, "kind must be agent, profile or preset");
    const since = queryTime("since", q.since);
    const until = queryTime("until", q.until);
    if (since !== undefined && until !== undefined && since >= until) throw new HubError(400, "since must be before until");
    const trial = q.trial ?? "exclude";
    if (trial !== "exclude" && trial !== "include") throw new HubError(400, "trial must be exclude or include");
    let limit = 100;
    if (q.limit !== undefined) {
      limit = /^\d{1,4}$/.test(q.limit) ? Number(q.limit) : NaN;
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new HubError(400, "limit must be a whole number from 1 to 500");
    }
    const after = q.cursor === undefined ? undefined : changeCursor.decode(q.cursor);
    if (q.cursor !== undefined && after === undefined) throw new HubError(400, "cursor is not valid");
    const keyFilters = { agent: q.agent, profile: q.profile, preset: q.preset };
    const anyKey = q.agent !== undefined || q.profile !== undefined || q.preset !== undefined;
    const wanted = (kind: "agent" | "profile" | "preset", key: string) =>
      (q.kind === undefined || q.kind === kind) && (!anyKey || (keyFilters[kind] !== undefined && keyFilters[kind] === key));
    return await this.store.tx(async () => {
      const goals = await this.store.listGoals();
      const goalById = new Map(goals.map((g) => [g.id, g]));
      const counts = (g: Goal | undefined, repo: string) => (trial === "include" || g?.trial !== true) && (q.repo === undefined || repo === q.repo);
      const sightings: Sighting[] = [];
      const add = (s: Sighting) => {
        if (wanted(s.kind, s.key)) sightings.push(s);
      };
      // Goals: the preset each goal was made from.
      for (const g of goals) {
        if (!g.preset || !counts(g, g.primaryRepo ?? "")) continue;
        const hash = createHash("sha256").update(g.preset.text, "utf8").digest("hex");
        add({ kind: "preset", key: g.preset.name, hash, at: g.createdAt, source: "goal", goal: g.id });
      }
      // Runs: every round with telemetry.
      for (const st of await this.store.listSteps({})) {
        const g = goalById.get(st.goal);
        if (!counts(g, st.repo)) continue;
        for (const r of st.rounds ?? []) {
          const t = r.telemetry;
          if (!t) continue;
          const ref = { at: r.finishedAt, source: "run" as const, goal: st.goal, step: st.id, round: r.n, runId: t.runId };
          if (t.agentKey !== undefined && t.agentHash !== undefined) add({ kind: "agent", key: t.agentKey, hash: t.agentHash, ...ref });
          add({ kind: "profile", key: t.profile, hash: t.profileHash, ...ref });
        }
      }
      // Registration events (no repo: left out when a repo is asked for).
      if (q.repo === undefined) {
        const defs = await this.store.listCatalogDefs({});
        const firstPush = new Set<string>();
        const str = (v: unknown) => (typeof v === "string" ? v : undefined);
        for (const e of await this.store.eventsOfTypes(["profile.saved", "pulse.created", "pulse.updated", "catalog.pushed"])) {
          const p = e.payload;
          const pulse = str(p.pulse);
          const ev = { seq: e.seq, id: e.id, type: e.type, at: e.at, user: e.user, ...(pulse !== undefined && e.type.startsWith("pulse.") ? { pulse } : {}) };
          const base = { at: e.at, source: "event" as const, event: ev };
          if (e.type === "profile.saved") {
            const name = str(p.name);
            const sha = str(p.sha256);
            if (name !== undefined && sha !== undefined) add({ kind: "profile", key: name, hash: sha, ...base });
          } else if (e.type === "catalog.pushed") {
            const repo = str(p.repo);
            const commit = str(p.commit);
            if (repo === undefined || commit === undefined) continue;
            for (const d of defs) {
              const k = `${d.source}\n${d.name}\n${d.hash}`;
              if (d.source !== repo || !d.commits.includes(commit) || firstPush.has(k)) continue;
              firstPush.add(k);
              add({ kind: "agent", key: d.key, hash: d.hash, ...base });
            }
          } else {
            const name = str(p.preset);
            const sha = str(p.sha256);
            if (name !== undefined && sha !== undefined) add({ kind: "preset", key: name, hash: sha, ...base });
            if (sha !== undefined && Array.isArray(p.agents))
              for (const a of p.agents as unknown[]) {
                const o = a as { key?: unknown; hash?: unknown } | null;
                if (o && typeof o.key === "string" && typeof o.hash === "string") add({ kind: "agent", key: o.key, hash: o.hash, ...base });
              }
          }
        }
      }
      const all = changeTimeline(sightings);
      const keyOf = (e: (typeof all)[number]): ChangeKey => ({ at: e.firstSeen, kind: e.kind, key: e.key, hash: e.hash });
      const cmpKey = (a: ChangeKey, b: ChangeKey) => b.at - a.at || textCmp(a.kind, b.kind) || textCmp(a.key, b.key) || textCmp(a.hash, b.hash);
      const inWindow = all.filter((e) => (since === undefined || e.firstSeen >= since) && (until === undefined || e.firstSeen < until));
      const rest = after === undefined ? inWindow : inWindow.filter((e) => cmpKey(keyOf(e), after) > 0);
      const page = rest.slice(0, limit);
      const view = (x: { id: string; seq: number; type: string; at: number; user?: string | undefined }) => ({
        id: x.id,
        seq: x.seq,
        type: x.type,
        at: x.at,
        ...(x.user !== undefined ? { user: x.user } : {}),
      });
      const changes: ChangeEntry[] = [];
      for (const e of page) {
        const f = e.first;
        let event: ChangeEntry["event"];
        if (f.source === "event" && f.event) event = view(f.event);
        else if (f.source === "goal" && f.goal !== undefined) {
          const x: EventRow | undefined = (await this.store.eventsOf({ type: "goal.created", goal: f.goal }))[0];
          if (x) event = view(x);
        } else if (f.source === "run" && f.step !== undefined) {
          const x: EventRow | undefined = (await this.store.eventsOf({ type: "run.finished", step: f.step })).find((y) => y.payload.runId === f.runId);
          if (x) event = view(x);
        }
        changes.push({
          kind: e.kind,
          key: e.key,
          hash: e.hash,
          firstSeen: e.firstSeen,
          ...(e.previous !== undefined ? { previous: e.previous } : {}),
          source: f.source,
          ...(f.source === "event" ? {} : { goal: f.goal }),
          ...(f.source === "run" ? { step: f.step, round: f.round, runId: f.runId } : {}),
          ...(f.event?.pulse !== undefined ? { pulse: f.event.pulse } : {}),
          ...(event ? { event } : {}),
          sightings: e.sightings,
        });
      }
      const last = page.at(-1);
      return { changes, ...(rest.length > limit && last ? { next: changeCursor.encode(keyOf(last)) } : {}) };
    });
  }

  /** `GET /v1/agents/:key/compare` (RL-17): the runs and item counts of two hashes of an agent key. */
  async agentCompare(
    key: string,
    q: { from?: string | undefined; to?: string | undefined; since?: string | undefined; until?: string | undefined; repo?: string | undefined; trial?: string | undefined },
  ): Promise<AgentCompare> {
    if (!key || key.length > 330 || !key.includes("/")) throw new HubError(400, "an agent key is <repo>/<name>");
    for (const name of ["from", "to"] as const) {
      const v = q[name];
      if (v === undefined || v === "") throw new HubError(400, `${name} is required`);
      if (v.length > 200) throw new HubError(400, `${name} must be at most 200 characters`);
    }
    const since = queryTime("since", q.since);
    const until = queryTime("until", q.until);
    if (since !== undefined && until !== undefined && since >= until) throw new HubError(400, "since must be before until");
    const trial = q.trial ?? "exclude";
    if (trial !== "exclude" && trial !== "include") throw new HubError(400, "trial must be exclude or include");
    const from = q.from as string;
    const to = q.to as string;
    return await this.store.tx(async () => {
      const scan = await this.calibrationScan();
      const { countedAll, trialGoals, ...rest } = scan;
      const stepRepo = new Map(scan.steps.map((s) => [s.id, s.repo]));
      const goalById = new Map(scan.goals.map((g) => [g.id, g]));
      const stats = computeAgentStats({
        key,
        days: 0,
        since: since ?? 0,
        threshold: this.config.calibration.threshold,
        ...rest,
        counted: countedAll,
        trialGoals,
        includeTrial: trial === "include",
        ...(until !== undefined ? { until } : {}),
        ...(q.repo !== undefined ? { keepStep: (id: string) => stepRepo.get(id) === q.repo } : {}),
      });
      const side = async (hash: string): Promise<HashSide> => {
        const runs: HashSide["runs"] = { count: 0, durationMs: 0, turns: 0, costRuns: 0, failed: 0, overBudget: 0, denials: 0, allDismissed: 0 };
        const picked: { step: Step; goal: Goal; round: Round & { telemetry: RunTelemetry } }[] = [];
        for (const st of scan.steps) {
          if (q.repo !== undefined && st.repo !== q.repo) continue;
          const g = goalById.get(st.goal);
          if (!g || (trial === "exclude" && g.trial === true)) continue;
          for (const r of st.rounds ?? []) {
            const t = r.telemetry;
            if (!t || t.agentKey !== key || t.agentHash !== hash) continue;
            if ((since !== undefined && r.finishedAt < since) || (until !== undefined && r.finishedAt >= until)) continue;
            picked.push({ step: st, goal: g, round: r as Round & { telemetry: RunTelemetry } });
          }
        }
        // The order of `GET /v1/runs` (newest first), so the sums add up the same way.
        const posOf = (x: (typeof picked)[number]) => ({ at: x.round.finishedAt, goal: x.goal.id, step: x.step.id, round: x.round.n });
        picked.sort((a, b) => runCursor.cmp(posOf(a), posOf(b)));
        let firstAt: number | undefined;
        let lastAt: number | undefined;
        for (const x of picked) {
          const row = await this.runRow(x.step, x.goal, x.round);
          const t = x.round.telemetry;
          runs.count++;
          runs.durationMs += t.durationMs;
          runs.turns += t.turns;
          if (t.costUsdEstimate !== undefined) {
            runs.costUsd = (runs.costUsd ?? 0) + t.costUsdEstimate;
            runs.costRuns++;
          }
          if (row.waste.failed) runs.failed++;
          if (row.waste.overBudget) runs.overBudget++;
          runs.denials += row.waste.denials;
          if (row.waste.allDismissed) runs.allDismissed++;
          firstAt = firstAt === undefined ? row.finishedAt : Math.min(firstAt, row.finishedAt);
          lastAt = lastAt === undefined ? row.finishedAt : Math.max(lastAt, row.finishedAt);
        }
        const h = stats.hashes.find((x) => x.hash === hash);
        const items: HashSide["items"] = {
          raised: h?.raised ?? 0,
          new: h?.new ?? 0,
          regressions: h?.regressions ?? 0,
          carried: h?.carried ?? 0,
          accepted: h?.accepted ?? 0,
          dismissedByAgents: h?.dismissedByAgents ?? 0,
          dismissedByPeople: h?.dismissedByPeople ?? 0,
        };
        return { hash, runs, items, ...(firstAt !== undefined ? { firstAt } : {}), ...(lastAt !== undefined ? { lastAt } : {}) };
      };
      return {
        key,
        ...(since !== undefined ? { since } : {}),
        ...(until !== undefined ? { until } : {}),
        ...(q.repo !== undefined ? { repo: q.repo } : {}),
        trial,
        from: await side(from),
        to: await side(to),
      };
    });
  }

  /** The `calibration` input of a calibration goal's step: the listed dismissals with their items and evidence. */
  private async calibrationInput(goal: Goal): Promise<{ title: string; content: string } | undefined> {
    const c = goal.calibration;
    if (!c) return undefined;
    const found = await this.catalogDefOf({ key: c.key, hash: c.hash });
    const dismissals: Record<string, unknown>[] = [];
    for (const ref of c.dismissals) {
      const entry = (await this.store.listDispositions({ lineage: ref.lineage, fp: ref.fp, goal: ref.goal })).find(
        (d) => d.step === ref.step && d.round === ref.round && d.at === ref.at,
      );
      const item = await this.store.getItem(ref.lineage, ref.fp);
      const rec = (await this.store.listReviews({ lineage: ref.lineage, raising: true })).filter((r) => r.goal === ref.goal).at(-1);
      const evidence = rec?.record.items.find((i) => i.fp === ref.fp)?.evidence ?? [];
      dismissals.push({
        lineage: ref.lineage,
        fp: ref.fp,
        goal: ref.goal,
        step: ref.step,
        round: ref.round,
        at: ref.at,
        reason: entry?.reason ?? "",
        ...(entry ? { decider: entry.decider, via: entry.via } : {}),
        ...(entry?.answer !== undefined ? { answer: entry.answer } : {}),
        title: item?.title ?? "",
        severity: item?.severity,
        category: item?.category,
        rule: item?.rule,
        ...(item?.path !== undefined ? { path: item.path } : {}),
        ...(item?.symbol !== undefined ? { symbol: item.symbol } : {}),
        evidence,
      });
    }
    const agent = { key: c.key, hash: c.hash, ...(found ? { text: found.def.text } : {}) };
    // RL-18: the disagreements it lists, with the agent's decision and the person's verdict.
    const listed = c.disagreements ?? [];
    if (!listed.length) return { title: `dismissals of ${c.key}@${c.hash.slice(0, 12)} (${c.dismissals.length})`, content: JSON.stringify({ agent, dismissals }) };
    const samples = new Map<string, SpotSample>();
    for (const g of spotCheckGoals(await this.store.listGoals(), { key: c.key, hash: c.hash })) for (const x of g.spotCheck?.samples ?? []) samples.set(refKey(x), x);
    const disagreements: Record<string, unknown>[] = [];
    for (const ref of listed) {
      const sample = samples.get(refKey(ref));
      const d = await this.decisionDetail(ref);
      const v = sample?.verdict;
      disagreements.push({
        ...ref,
        disposition: sample?.disposition ?? d.entry?.disposition,
        reason: d.entry?.reason ?? "",
        ...(v ? { verdict: { reason: v.reason, answer: v.answer, ...(v.expected !== undefined ? { expected: v.expected } : {}), by: v.by, at: v.at } } : {}),
        ...d.item,
      });
    }
    return {
      title: `dismissals of ${c.key}@${c.hash.slice(0, 12)} (${c.dismissals.length}), disagreements (${listed.length})`,
      content: JSON.stringify({ agent, dismissals, disagreements }),
    };
  }

  /** RL-18: a decision's history entry and its item's fields (title … evidence) as the inputs show them. */
  private async decisionDetail(ref: DismissalRef): Promise<{ entry: DispositionRow | undefined; item: Record<string, unknown>; state: ItemState | undefined }> {
    const entry = (await this.store.listDispositions({ lineage: ref.lineage, fp: ref.fp, goal: ref.goal })).find((d) => d.step === ref.step && d.round === ref.round && d.at === ref.at);
    const row = await this.store.getItem(ref.lineage, ref.fp);
    const rec = (await this.store.listReviews({ lineage: ref.lineage, raising: true })).filter((r) => r.goal === ref.goal).at(-1);
    const evidence = rec?.record.items.find((i) => i.fp === ref.fp)?.evidence ?? [];
    return {
      entry,
      state: row?.state,
      item: {
        title: row?.title ?? "",
        severity: row?.severity,
        category: row?.category,
        rule: row?.rule,
        ...(row?.path !== undefined ? { path: row.path } : {}),
        ...(row?.symbol !== undefined ? { symbol: row.symbol } : {}),
        evidence,
      },
    };
  }

  // ---------- spot checks (RL-18) ----------

  /**
   * Inside the review record's transaction: sample the record's eligible decisions of a deciding agent
   * (record order) by the rate, else the per-week minimum, into its spot-check goal.
   */
  private async spotCheckSample(
    agent: AgentRef,
    lineage: string,
    goalId: string,
    step: string,
    round: number,
    now: number,
    decisions: readonly { fp: string; disposition: Disposition }[],
  ): Promise<void> {
    const cfg = this.config.spotChecks;
    if (!cfg) return;
    let goals = await this.store.listGoals();
    const dispositions = await this.store.listDispositions({ lineage, goal: goalId });
    for (const d of decisions) {
      const why = spotWhy(spotU({ lineage, fp: d.fp, step, round }), cfg, recentSamples(goals, agent, now - SPOT_WEEK_MS));
      if (!why) continue;
      const entry = dispositions.filter((x) => x.fp === d.fp && x.step === step && x.round === round && x.decider.kind === "agent").at(-1);
      if (!entry) continue;
      const sample: SpotSample = { lineage, fp: d.fp, goal: entry.goal, step, round, at: entry.at, disposition: d.disposition, why, sampledAt: now };
      const target = await this.spotCheckTarget(goals, agent);
      let g: Goal | undefined;
      let created = false;
      if (target) {
        g = { ...target, spotCheck: { ...(target.spotCheck as GoalSpotCheck), samples: [...(target.spotCheck as GoalSpotCheck).samples, sample] }, updatedAt: now };
        await this.store.saveGoal(g);
      } else {
        const who = await this.calibratorFor(agent, { ref: sample }, { steps: await this.store.listSteps({}), goals });
        if (!who) continue;
        const hash12 = agent.hash.slice(0, 12);
        const text = presetText(SPOT_CHECK_PRESET);
        g = await this.createWithPlan(
          {
            owner: who.user,
            title: `Spot-check ${agent.key}@${hash12}`,
            preset: { name: SPOT_CHECK_PRESET.name, text, sha256: createHash("sha256").update(text, "utf8").digest("hex") },
            params: { repo: who.repo, agent: agent.key, hash: hash12 },
            profiles: {},
            agents: {},
            topics: [],
            priority: 3,
            comment: `spot checks of ${agent.key}@${hash12} (rate ${cfg.rate}, at least ${cfg.minPerWeek} per week)`,
            extra: {},
            spotCheck: { key: agent.key, hash: agent.hash, samples: [sample] },
          },
          now,
        );
        created = true;
      }
      goals = created ? [...goals, g] : goals.map((x) => (x.id === g?.id ? g : x));
      const n = (g.spotCheck as GoalSpotCheck).samples.length;
      await this.emit({
        at: now,
        type: "spot-check.opened",
        user: g.ownerId,
        goal: g.id,
        step: `${g.id}.check`,
        payload: { key: agent.key, hash: agent.hash, sample: n, lineage, fp: d.fp, decisionGoal: entry.goal, decisionStep: step, round, disposition: d.disposition, why },
      });
    }
  }

  /** The oldest open spot-check goal of an agent hash whose check step is ready and that has room. */
  private async spotCheckTarget(goals: readonly Goal[], agent: AgentRef): Promise<Goal | undefined> {
    const open = spotCheckGoals(goals, agent)
      .filter((g) => g.state !== "done" && g.state !== "dropped" && (g.spotCheck?.samples.length ?? 0) < SPOT_MAX_SAMPLES)
      .sort((a, b) => a.createdAt - b.createdAt || cmp(a.id, b.id));
    for (const g of open) {
      if ((await this.store.getStep(`${g.id}.check`))?.state === "ready") return g;
    }
    return undefined;
  }

  /** The check step of a spot-check goal, or a 409. */
  private spotCheckOf(step: Step, goal: Goal): GoalSpotCheck {
    if (!goal.spotCheck || step.id !== `${goal.id}.check`) throw new HubError(409, `${step.id} is not a spot-check step`);
    return goal.spotCheck;
  }

  /** `POST /v1/steps/:id/spot-checks`: a person's verdict on one sampled decision. */
  async spotCheckVerdict(actor: Actor, id: string, b: SpotCheckRequest): Promise<SpotCheckResult> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(id);
      const goal = await this.goalOr404(step.goal);
      const c = this.spotCheckOf(step, goal);
      if (step.state !== "claimed" && step.state !== "paused") throw new HubError(409, `${step.id} is ${step.state}; only a held spot check takes verdicts`);
      if (step.holderUser !== actor.userId) throw new HubError(403, `${step.id} is held by ${step.holderUser}`);
      if (b.sid) this.refuseForeign(await this.callerMachine(actor, b.sid), b.sid);
      const sample = c.samples[b.sample - 1];
      if (!sample) throw new HubError(404, `${step.id} has no sample ${b.sample}`);
      if (sample.verdict) throw new HubError(409, `sample ${b.sample} of ${step.id} already has a verdict`);
      if (b.expected !== undefined && b.verdict === "agree") throw new HubError(422, "expected is only for disagree");
      if (b.expected !== undefined && b.expected === sample.disposition) throw new HubError(422, `expected ${b.expected} is the agent's decision; record agree`);
      const now = this.now();
      const decided: SpotSample = {
        ...sample,
        verdict: { verdict: b.verdict, reason: b.reason, answer: b.answer, ...(b.expected !== undefined ? { expected: b.expected } : {}), by: actor.userId, at: now },
      };
      const samples = c.samples.map((x, i) => (i === b.sample - 1 ? decided : x));
      await this.store.saveGoal({ ...goal, spotCheck: { ...c, samples }, updatedAt: now });
      await this.saveStepFrom({ ...step, updatedAt: now }, step);
      await this.emit({
        at: now,
        type: "spot-check.decided",
        user: actor.userId,
        sid: b.sid,
        goal: goal.id,
        step: step.id,
        payload: {
          key: c.key,
          hash: c.hash,
          sample: b.sample,
          lineage: sample.lineage,
          fp: sample.fp,
          verdict: b.verdict,
          ...(b.expected !== undefined ? { expected: b.expected } : {}),
        },
      });
      if (b.verdict === "disagree") await this.calibrationTrigger({ key: c.key, hash: c.hash }, now);
      return { sample: { ...decided, n: b.sample }, left: samples.filter((x) => !x.verdict).length };
    });
  }

  /** RL-68 `GET /v1/steps/:id/spot-check`: the samples with their items, for a client or another agent. */
  async spotCheckView(id: string): Promise<SpotCheckView> {
    return this.store.tx(async () => {
      const step = await this.stepOr404(id, true);
      const goal = await this.goalOr404(step.goal);
      const c = this.spotCheckOf(step, goal);
      const samples: SpotCheckSampleView[] = [];
      for (const [i, x] of c.samples.entries()) {
        const d = await this.decisionDetail(x);
        samples.push({ ...x, ...d.item, sample: i + 1, reason: d.entry?.reason ?? "", state: d.state } as SpotCheckSampleView);
      }
      return { step: step.id, goal: goal.id, state: step.state, assignee: debriefAssignee(step.policy, goal.ownerId), agent: { key: c.key, hash: c.hash }, samples };
    });
  }

  /** RL-68: the problems of verdicts on samples of `c`, one text per failing entry. */
  private spotProblems(c: GoalSpotCheck, stepId: string, verdicts: readonly { sample: number; verdict: string; expected?: Disposition | undefined }[]): string[] {
    const seen = new Set<number>();
    const problems: string[] = [];
    for (const v of verdicts) {
      const s = c.samples[v.sample - 1];
      let problem: string | undefined;
      if (!s) problem = `${stepId} has no such sample`;
      else if (seen.has(v.sample)) problem = "listed twice";
      else if (s.verdict) problem = "already has a verdict";
      else if (v.expected !== undefined && v.verdict === "agree") problem = "expected is only for disagree";
      else if (v.expected !== undefined && v.expected === s.disposition) problem = `expected ${v.expected} is the agent's decision; record agree`;
      seen.add(v.sample);
      if (problem) problems.push(`sample ${v.sample}: ${problem}`);
    }
    return problems;
  }

  /** RL-68: save the samples, emit one event per entry, finish the step when no sample waits. */
  private async saveSpotVerdicts(actor: Actor, goal: Goal, step: Step, c: GoalSpotCheck, next: ReadonlyMap<number, SpotSample>, now: number, decider: Decider = { kind: "person", user: actor.userId }): Promise<SpotVerdictsResult> {
    const samples = c.samples.map((x, i) => next.get(i + 1) ?? x);
    const saved: Goal = { ...goal, spotCheck: { ...c, samples }, updatedAt: now };
    await this.store.saveGoal(saved);
    const decided: number[] = [];
    const advised: number[] = [];
    for (const [n, s] of next) {
      const v = s.verdict ?? (s.advice as SpotAdvice);
      (s.verdict ? decided : advised).push(n);
      await this.emit({
        at: now,
        type: s.verdict ? "spot-check.decided" : "spot-check.advised",
        user: actor.userId,
        goal: goal.id,
        step: step.id,
        payload: { key: c.key, hash: c.hash, sample: n, lineage: s.lineage, fp: s.fp, verdict: v.verdict, ...(v.expected !== undefined ? { expected: v.expected } : {}), ...(v.agent ? { agent: v.agent.key } : {}), ...viaOf(actor) },
      });
    }
    const left = samples.filter((x) => !x.verdict).length;
    if (left === 0) await this.finishSpotCheck(actor, saved, step, samples, now, decider);
    else await this.saveStepFrom({ ...step, updatedAt: now }, step);
    if (decided.some((n) => next.get(n)?.verdict?.verdict === "disagree")) await this.calibrationTrigger({ key: c.key, hash: c.hash }, now);
    return { step: step.id, goal: goal.id, decided, advised, left, done: left === 0 };
  }

  /** RL-68: the review record a session would have written, then the step's end. */
  private async finishSpotCheck(actor: Actor, goal: Goal, step: Step, samples: readonly SpotSample[], now: number, decider: Decider): Promise<void> {
    const n = (step.rounds?.length ?? 0) + 1;
    const disagreed = samples.filter((x) => x.verdict?.verdict === "disagree").length;
    const byAgents = samples.filter((x) => x.verdict?.agent).length;
    const tally = `${samples.length - disagreed} agree, ${disagreed} disagree`;
    const summary = byAgents === 0 ? `${tally} by ${actor.userId}` : `${tally} (${byAgents} by another agent, ${samples.length - byAgents} by a person)`;
    const assessment = disagreed > 0 ? "issues" : "clean";
    const steps = await this.store.listSteps({ goal: goal.id });
    if (!(await this.store.getReview(step.id, n))) {
      const lineage = lineageOf(goal, step);
      const record: StoredRecord = { subject: {}, coverage: "complete", assessment, items: [], dispositions: [], summary };
      const content = Buffer.from(JSON.stringify(record), "utf8");
      const artifact: StoredArtifact = {
        id: this.newArtifactId(now),
        goal: goal.id,
        step: step.id,
        round: n,
        kind: "review",
        mediaType: "application/json",
        bytes: content.length,
        sha256: createHash("sha256").update(content).digest("hex"),
        redactions: 0,
        title: "review record",
        createdAt: now,
        by: actor.userId,
      };
      await this.store.addArtifact(artifact, content);
      await this.store.addReview({ goal: goal.id, step: step.id, round: n, lineage, raising: false, complete: true, record, artifact: artifact.id, undeclaredRules: 0, decider, by: actor.userId, at: now });
      await this.emit({
        at: now,
        type: "review.recorded",
        user: actor.userId,
        goal: goal.id,
        step: step.id,
        payload: { round: n, lineage, coverage: "complete", assessment, items: 0, artifact: artifact.id, dispositions: 0, ignored: 0, already: 0, undeclaredRules: 0, ...viaOf(actor) },
      });
    }
    await this.finishUnclaimed(actor, goal, step, steps, n, summary, tally, now);
  }

  /** RL-68 `POST /v1/steps/:id/spot-verdicts`: the assignee's verdicts from a client, all or nothing. */
  async spotVerdicts(actor: Actor, id: string, b: SpotVerdictsRequest): Promise<SpotVerdictsResult> {
    return await this.goalTx(async () => {
      const step = await this.stepOr404(id, true);
      const goal = await this.goalOr404(step.goal);
      if (!goal.spotCheck) throw refuse(409, "not-a-spot-check", `${step.id} is not a spot-check step`);
      const c = this.spotCheckOf(step, goal);
      const assignee = debriefAssignee(step.policy, goal.ownerId);
      if (actor.userId !== assignee) throw refuse(403, "not-assignee", `${step.id} is a spot check for ${assignee}; only they can decide it`);
      if (!(step.state === "ready" || step.state === "paused" || (step.state === "claimed" && step.holderUser === actor.userId))) throw refuse(409, "review-not-open", await this.notOpenText(step));
      this.refuseSpot(step.id, this.spotProblems(c, step.id, b.verdicts));
      const now = this.now();
      const next = new Map<number, SpotSample>();
      for (const v of b.verdicts) {
        const reason = v.reason?.trim() || v.verdict;
        next.set(v.sample, { ...(c.samples[v.sample - 1] as SpotSample), verdict: { verdict: v.verdict, reason, answer: reason, ...(v.expected !== undefined ? { expected: v.expected } : {}), by: actor.userId, at: now } });
      }
      return await this.saveSpotVerdicts(actor, goal, step, c, next, now);
    });
  }

  private refuseSpot(id: string, problems: string[]): void {
    if (problems.length === 0) return;
    const e = refuse(422, "spot-check-invalid", `the verdicts on ${id} have ${problems.length} problem(s): ${problems.join("; ")}`);
    e.problems = problems;
    throw e;
  }

  /**
   * RL-68 `POST /v1/steps/:id/spot-decisions`: the held headless step whose plan names `review`
   * (`decides_for`), a spot-check step, checks its samples. The agent is never the checked one, and
   * never one that decided the sampled item itself. An agreement below S1 is a verdict; a disagreement
   * and an S1 item stay with the person, with the agent's view as advice (never counted).
   */
  async spotDecide(actor: Actor, id: string, b: SpotDecideRequest): Promise<SpotVerdictsResult> {
    return await this.goalTx(async () => {
      const held = await this.stepOr404(id, true);
      if (held.state !== "claimed" && held.state !== "paused") throw refuse(409, "not-held", `${held.id} is ${held.state}; only a held step decides`);
      if (held.holderUser !== actor.userId) throw refuse(403, "not-holder", `${held.id} is held by ${held.holderUser}`);
      if (b.sid) this.refuseForeign(await this.callerMachine(actor, b.sid), b.sid);
      if (held.policy?.decides_for !== b.review) throw refuse(403, "not-named", `the plan of ${held.id} does not name ${b.review} (decides_for: ${held.policy?.decides_for ?? "none"})`);
      const step = await this.store.getStep(b.review);
      if (!step) throw refuse(404, "no-review", `no step ${b.review}`);
      const goal = await this.goalOr404(step.goal);
      if (!goal.spotCheck || step.id !== `${goal.id}.check`) throw refuse(409, "not-a-spot-check", `${step.id} is not a spot-check step`);
      const c = goal.spotCheck;
      const own = await this.goalOr404(held.goal);
      const assignee = debriefAssignee(step.policy, goal.ownerId);
      if (actor.userId !== own.ownerId || (own.ownerId !== goal.ownerId && own.ownerId !== assignee)) throw refuse(403, "not-reviewer", `only the owner of ${goal.id} or the assignee of ${step.id} decides it through their own goal`);
      // The agent is the one the plan runs; the caller's key only has to agree with it.
      const planned = held.policy?.agent;
      if (!b.agent || !planned || !(await this.runHeld(held))) throw refuse(403, "not-an-agent", `${held.id} is not a headless run that names its agent`);
      const key = shortAgentKey(own.agents?.[planned]?.key ?? (planned.includes("/") ? planned : `${repoName(held.repo)}/${planned}`));
      if (shortAgentKey(b.agent.key) !== key) throw refuse(403, "not-an-agent", `${held.id} runs ${key}, not "${b.agent.key}"`);
      const decider = { kind: "agent" as const, key, ...(b.agent.hash ? { hash: b.agent.hash } : {}) };
      if (key === shortAgentKey(c.key)) throw refuse(409, "self-check", `${decider.key} made these decisions; another agent or a person checks them`);
      if (coveredBy(await this.store.listDeciderSuspensions(), decider)) throw refuse(409, "decider-suspended", `decider ${decider.key} is suspended`);
      if (step.state !== "ready") throw refuse(409, "review-not-open", await this.notOpenText(step));
      const problems = this.spotProblems(c, step.id, b.verdicts);
      for (const v of b.verdicts) {
        const s = c.samples[v.sample - 1];
        if (!s) continue;
        // A disagreement waits for the person: no agent may close the sample after it.
        if (v.verdict === "agree" && s.advice?.verdict === "disagree") problems.push(`sample ${v.sample}: ${s.advice.agent.key} disagreed; it waits for a person`);
        const history = await this.store.itemHistory(s.lineage, s.fp);
        if (history.some((h) => h.kind === "disposition" && h.decider.kind === "agent" && shortAgentKey(h.decider.key) === key)) problems.push(`sample ${v.sample}: ${decider.key} decided this item itself`);
      }
      this.refuseSpot(step.id, problems);
      const now = this.now();
      const agent = { key: decider.key, ...(decider.hash ? { hash: decider.hash } : {}) };
      const next = new Map<number, SpotSample>();
      for (const v of b.verdicts) {
        const s = c.samples[v.sample - 1] as SpotSample;
        const view = { verdict: v.verdict, reason: v.reason, ...(v.expected !== undefined ? { expected: v.expected } : {}), by: actor.userId, at: now, agent };
        const severity = (await this.store.getItem(s.lineage, s.fp))?.severity;
        const settles = v.verdict === "agree" && severity !== undefined && severity !== "S1";
        next.set(v.sample, settles ? { ...s, verdict: { ...view, answer: v.reason } } : { ...s, advice: { ...view, goal: own.id, step: held.id } });
      }
      return await this.saveSpotVerdicts(actor, goal, step, c, next, now, decider);
    });
  }

  /** The `spot-check` input of a spot-check goal's step: its samples with the decisions and items. */
  private async spotCheckInput(goal: Goal): Promise<{ title: string; content: string } | undefined> {
    const c = goal.spotCheck;
    if (!c) return undefined;
    const found = await this.catalogDefOf({ key: c.key, hash: c.hash });
    const samples: Record<string, unknown>[] = [];
    for (const [i, x] of c.samples.entries()) {
      const d = await this.decisionDetail(x);
      samples.push({
        sample: i + 1,
        lineage: x.lineage,
        fp: x.fp,
        goal: x.goal,
        step: x.step,
        round: x.round,
        at: x.at,
        disposition: x.disposition,
        why: x.why,
        reason: d.entry?.reason ?? "",
        ...(d.entry?.link !== undefined ? { link: d.entry.link } : {}),
        ...(d.entry?.until !== undefined ? { until: d.entry.until } : {}),
        ...d.item,
        state: d.state,
        ...(x.verdict ? { verdict: x.verdict } : {}),
      });
    }
    const agent = { key: c.key, hash: c.hash, ...(found ? { text: found.def.text } : {}) };
    return { title: `spot checks of ${c.key}@${c.hash.slice(0, 12)} (${c.samples.length})`, content: JSON.stringify({ agent, samples }) };
  }

  /** The run step of a pulse goal: plan v1's step without deps. */
  private async runStepOf(goal: Goal): Promise<string | undefined> {
    const v1 = (await this.store.listPlans(goal.id)).find((p) => p.version === 1);
    const first = v1?.steps.find((s) => s.deps.length === 0);
    return first ? `${goal.id}.${first.id}` : undefined;
  }

  /** The pending slot of a pulse goal whose run step is `step`, or undefined. */
  private async pendingSlotOf(goal: Goal | undefined, step: Step): Promise<PulseSlot | undefined> {
    const pulse = goal?.refs?.pulse;
    const slotId = goal?.refs?.slot;
    if (!goal || pulse === undefined || slotId === undefined) return undefined;
    if ((await this.runStepOf(goal)) !== step.id) return undefined;
    const slot = await this.store.getSlot(pulse, slotId);
    return slot && slot.state === "fired" && slot.startedAt === undefined ? slot : undefined;
  }

  /** A `run.started` report on a pending slot's run step: the slot started. */
  private async markSlotStarted(step: Step): Promise<void> {
    const slot = await this.pendingSlotOf(await this.store.getGoal(step.goal), step);
    if (slot) await this.store.saveSlot({ ...slot, startedAt: this.now() });
  }

  /** A release of a pending slot's run step: the last try's outcome (`capacity:` notes: capacity). */
  private async slotReleased(goal: Goal, step: Step, note: string | undefined): Promise<void> {
    const slot = await this.pendingSlotOf(goal, step);
    const last = slot?.tried.at(-1);
    if (!slot || !last) return;
    const outcome = note?.startsWith("capacity:") ? "capacity" : "released";
    await this.store.saveSlot({ ...slot, tried: [...slot.tried.slice(0, -1), { ...last, outcome }] });
  }

  /** The last try's outcome from the run step's offer to that machine, when it has none yet. */
  private static syncLastTry(slot: PulseSlot, rs: Step): PulseSlot {
    const last = slot.tried.at(-1);
    const o = rs.offer;
    if (!last || last.outcome !== undefined || !o || o.to.machine !== last.machine || o.at < last.at) return slot;
    const outcome = o.state === "declined" ? "declined" : o.state === "expired" || o.state === "withdrawn" ? "timeout" : o.state === "accepted" ? "accepted" : undefined;
    if (!outcome) return slot;
    return { ...slot, tried: [...slot.tried.slice(0, -1), { ...last, outcome }] };
  }

  /** Has the slot's run started (a run report, an interactive claim, or the goal is done)? */
  private async slotStarted(goal: Goal, rs: Step | undefined): Promise<boolean> {
    if (goal.state === "done") return true;
    if (!rs) return false;
    if (rs.policy?.mode === "headless") {
      if (rs.state === "done" || rs.state === "failed") return true;
      // RL-65: only a run started after the step was last given back for a usage limit counts.
      const events = await this.store.eventsFor({ step: rs.id });
      const gaveBack = events.findLastIndex((e) => e.type === "step.offer_withdrawn" && e.payload?.reason === "usage limit");
      return events.some((e, i) => i > gaveBack && e.type === "run.started");
    }
    return rs.state === "claimed" || rs.state === "paused" || rs.state === "done" || rs.state === "failed";
  }

  /**
   * Drop a goal (inside `goalTx`): every step not done, skipped, dropped or failed is dropped (open
   * offers withdrawn); `goal.dropped` and `step.dropped` carry the reason.
   */
  private async dropGoal(goalId: string, reason: "abandoned" | "missed" | "person" | "superseded", now: number, o: { by?: string | undefined; comment?: string | undefined; via?: string | undefined } = {}): Promise<void> {
    const goal = await this.store.getGoal(goalId);
    if (!goal || goal.state === "dropped") return;
    const dropped: Step[] = [];
    const ended: Step[] = [];
    for (const s of await this.store.listSteps({ goal: goal.id })) {
      if (s.state === "done" || s.state === "skipped" || s.state === "dropped" || s.state === "failed") continue;
      const next: Step = { ...s, state: "dropped", updatedAt: now };
      if (s.offer?.state === "offered") {
        next.offer = { ...s.offer, state: "withdrawn", decidedAt: now };
        ended.push(next);
      }
      dropped.push(next);
    }
    if (dropped.length) await this.store.saveSteps(dropped);
    await this.store.saveGoal({ ...goal, state: "dropped", updatedAt: now });
    // RL-9: a person's drop names who dropped it (and why).
    await this.emit({ type: "goal.dropped", user: o.by, goal: goal.id, payload: { reason, ...(o.by ? { by: o.by } : {}), ...(o.comment ? { comment: o.comment } : {}), ...viaOf(o) } });
    for (const s of dropped) await this.emit({ type: "step.dropped", user: o.by, goal: goal.id, step: s.id, payload: { reason } });
    await this.emitOffersEnded(o.by ? { userId: o.by } : undefined, ended);
  }

  // ---------- clean-audit goals (RL-9) ----------

  /** The clean-audit goal of `(repo, topic)`: the goal with that sink that is not dropped (exact strings). */
  private async cleanAuditGoal(repo: string, topic: string): Promise<Goal | undefined> {
    return (await this.store.listGoals()).find((g) => g.sink?.repo === repo && g.sink.topic === topic && g.state !== "dropped");
  }

  /**
   * The filed items of a lineage (`accepted` with a `link`), most severe first. With `goalId`: only the
   * items whose latest `accepted` disposition (any decider) was recorded in that goal, each with the
   * union of `requires` over its `accepted` dispositions there.
   */
  private async filedItems(lineage: string, goalId?: string): Promise<SinkItem[]> {
    const rows = (await this.store.listItems(lineage)).filter((r) => r.state === "accepted" && r.link !== undefined).sort(byItemOrder);
    if (!rows.length) return [];
    const accepted = (await this.store.listDispositions({ lineage })).filter((d) => d.disposition === "accepted");
    const out: SinkItem[] = [];
    for (const row of rows) {
      const mine = accepted.filter((d) => d.fp === row.fp);
      const last = mine.at(-1);
      const latest = last ? { at: last.at, step: last.step } : undefined;
      if (goalId === undefined) {
        out.push({ row, requires: [], accepted: latest });
        continue;
      }
      if (last?.goal !== goalId) continue;
      out.push({ row, requires: [...new Set(mine.filter((d) => d.goal === goalId).flatMap((d) => d.requires ?? []))], accepted: latest });
    }
    return out;
  }

  /**
   * Rule 3: whether an item's latest `accepted` disposition is newer than the last change of its
   * closed finding step to `done`/`dropped` (`updatedAt`). In the same millisecond the event order
   * decides (the `item.disposed` of that disposition after the step's `step.done`/`step.dropped`).
   */
  private async filedAfterClose(cur: Step, row: ItemRow, accepted: { at: number; step: string } | undefined): Promise<boolean> {
    if (!accepted) return false;
    if (accepted.at !== cur.updatedAt) return accepted.at > cur.updatedAt;
    const closed = (await this.store.eventsFor({ step: cur.id })).filter((e) => e.type === "step.done" || e.type === "step.dropped").at(-1)?.seq;
    const filed = (await this.store.eventsFor({ step: accepted.step }))
      .filter((e) => e.type === "item.disposed" && e.payload.lineage === row.lineage && e.payload.fp === row.fp && e.payload.disposition === "accepted")
      .at(-1)?.seq;
    return closed !== undefined && filed !== undefined && filed > closed;
  }

  /** The evidence and proposal of an item in the newest raising record of its lineage that has it. */
  private async itemEvidence(lineage: string, fp: string, cache: Map<string, StoredReview[]>): Promise<{ evidence: ReviewEvidence[]; proposal?: string | undefined }> {
    let recs = cache.get(lineage);
    if (!recs) {
      recs = (await this.store.listReviews({ lineage, raising: true })).sort((a, b) => a.at - b.at);
      cache.set(lineage, recs);
    }
    for (let i = recs.length - 1; i >= 0; i--) {
      const it = (recs[i] as StoredReview).record.items.find((x) => x.fp === fp);
      if (it) return { evidence: it.evidence, ...(it.proposal !== undefined ? { proposal: it.proposal } : {}) };
    }
    return { evidence: [] };
  }

  // ---------- placing finding steps (RL-10) ----------

  /** RL-10: a new work for one call; `now` is the time its writes carry. */
  private newWork(from: string, now: number, o: { fromStep?: string | undefined; user?: string | undefined } = {}): Work {
    return {
      now,
      from,
      fromStep: o.fromStep,
      user: o.user,
      goals: new Map(),
      byKey: new Map(),
      byFinding: new Map(),
      loaded: new Set(),
      seq: 0,
      notes: [],
      dropped: [],
      reopens: [],
      touched: [],
      noted: new Set(),
      skipped: 0,
      resultNotes: [],
      cache: new Map(),
    };
  }

  /** RL-10: every clean-audit goal of `topic` that is not dropped, with its steps, into the work (once per topic). */
  private async loadTopic(w: Work, topic: string): Promise<void> {
    if (w.loaded.has(topic)) return;
    w.loaded.add(topic);
    w.allGoals ??= await this.store.listGoals();
    for (const goal of w.allGoals) {
      if (!goal.sink || goal.sink.topic !== topic || goal.state === "dropped" || w.goals.has(goal.id)) continue;
      const existing = await this.store.listSteps({ goal: goal.id });
      const wg: WorkGoal = { repo: goal.sink.repo, topic, goal, gid: goal.id, owner: goal.ownerId, existing, all: new Map(existing.map((s) => [s.id, s] as const)), changed: new Set(), added: [], reopened: [], ord: w.goals.size };
      w.goals.set(goal.id, wg);
      for (const s of existing) HubService.index(w, wg, s);
      const key = `${goal.sink.repo}\u0000${topic}`;
      if (!w.byKey.has(key)) w.byKey.set(key, goal.id);
    }
  }

  /** RL-10: every topic of a clean-audit goal that is not dropped, into the work. */
  private async loadAllTopics(w: Work): Promise<void> {
    w.allGoals ??= await this.store.listGoals();
    for (const g of w.allGoals) if (g.sink && g.state !== "dropped") await this.loadTopic(w, g.sink.topic);
  }

  /** RL-10: the clean-audit goal of `(repo, topic)` in the work, or a placeholder for one to open. */
  private async workGoal(w: Work, repo: string, topic: string, ownerIfNew: string): Promise<WorkGoal> {
    await this.loadTopic(w, topic);
    const key = `${repo}\u0000${topic}`;
    const gid = w.byKey.get(key);
    if (gid !== undefined) return w.goals.get(gid) as WorkGoal;
    const ph = `\uE000${++w.seq}\uE000`;
    const wg: WorkGoal = { repo, topic, goal: undefined, gid: ph, owner: ownerIfNew, existing: [], all: new Map(), changed: new Set(), added: [], reopened: [], ord: w.goals.size };
    w.goals.set(ph, wg);
    w.byKey.set(key, ph);
    return wg;
  }

  private static put(w: Work, wg: WorkGoal, s: Step): void {
    wg.all.set(s.id, s);
    wg.changed.add(s.id);
    HubService.index(w, wg, s);
  }

  /** RL-10: register a finding step at its home id in the work's `(lineage, fp)` index. */
  private static index(w: Work, wg: WorkGoal, s: Step): void {
    const f = s.finding;
    if (!f || s.id !== `${wg.gid}.${findingStepId(f.lineage, f.fp)}`) return;
    const key = `${f.lineage}\u0000${f.fp}`;
    let set = w.byFinding.get(key);
    if (!set) w.byFinding.set(key, (set = new Set()));
    set.add(wg);
  }

  /** RL-10: the work's goals with a finding step of `(lineage, fp)` at its home id, each with that step, in `Work.goals` order. */
  private static indexed(w: Work, lineage: string, fp: string): { wg: WorkGoal; step: Step }[] {
    const local = findingStepId(lineage, fp);
    const out: { wg: WorkGoal; step: Step }[] = [];
    for (const wg of w.byFinding.get(`${lineage}\u0000${fp}`) ?? []) {
      const step = wg.all.get(`${wg.gid}.${local}`);
      if (step?.finding?.lineage === lineage && step.finding.fp === fp) out.push({ wg, step });
    }
    return out.sort((a, b) => a.wg.ord - b.wg.ord);
  }

  private static note(w: Work, wg: WorkGoal, step: string, user: string, text: string): void {
    w.notes.push({ gid: wg.gid, step, user, text });
  }

  /** RL-10: a note written once per call (held-step notes). */
  private static noteOnce(w: Work, wg: WorkGoal, step: string, user: string, text: string): void {
    const key = `${step}\u0000${text}`;
    if (w.noted.has(key)) return;
    w.noted.add(key);
    HubService.note(w, wg, step, user, text);
  }

  /** RL-10: every finding step of `(lineage, fp)` in the work's goals of `topic`, moved-away ones included. */
  private static findings(w: Work, lineage: string, fp: string, topic: string): { wg: WorkGoal; step: Step }[] {
    return HubService.indexed(w, lineage, fp).filter((f) => f.wg.topic === topic);
  }

  /** The brief of a finding step, built from the item, its newest evidence and its disposition reasons. */
  private async findingBriefOf(w: Work, row: ItemRow): Promise<string> {
    const ev = await this.itemEvidence(row.lineage, row.fp, w.cache);
    const reasons = (await this.store.itemHistory(row.lineage, row.fp)).flatMap((e) => (e.kind === "disposition" ? [`${e.disposition} by ${deciderText(e.decider)}: ${e.reason}`] : []));
    return findingBrief({ item: row, evidence: ev.evidence, proposal: ev.proposal, reasons });
  }

  /** RL-10: "requires of an item": the union of `requires` over all its `accepted` dispositions (any goal). */
  private async itemRequires(lineage: string, fp: string): Promise<string[]> {
    return [...new Set((await this.store.listDispositions({ lineage, fp })).filter((d) => d.disposition === "accepted").flatMap((d) => d.requires ?? []))];
  }

  /** A new finding step of an item in `wg` (RL-9 rule 2 fields). */
  private async newFindingStep(w: Work, wg: WorkGoal, row: ItemRow, fixCycles: number): Promise<Step> {
    return {
      id: `${wg.gid}.${findingStepId(row.lineage, row.fp)}`,
      goal: wg.gid,
      planVersion: 1,
      kind: "implement",
      repo: wg.repo,
      title: findingTitle(row.severity, row.title),
      brief: await this.findingBriefOf(w, row),
      deps: [],
      state: "blocked",
      fixCycles,
      policy: { worktree: true },
      severity: row.severity,
      finding: { lineage: row.lineage, fp: row.fp },
      updatedAt: w.now,
    };
  }

  /**
   * RL-10 "Placing the home step": the one routine of every path that opens a finding step (sink,
   * backfill, revert). A held foreign step stops it with a note; an open one is moved (the move
   * opens the home step); then the home step is created, revived, reopened or left by what exists.
   */
  private async placeHome(w: Work, item: SinkItem, topic: string, o: { kind: "sink" | "backfill" | "revert"; ownerIfNew: string; user?: string | undefined }): Promise<void> {
    const { row, requires, accepted } = item;
    const target = targetRepo(row);
    const home = await this.workGoal(w, target, topic, o.ownerIfNew);
    const user = o.user ?? home.owner;
    const found = HubService.findings(w, row.lineage, row.fp, topic);
    // Foreign step first.
    const foreign = found.filter((f) => f.wg !== home && !isMovedAway(f.step) && !CLOSED_STATES.has(f.step.state));
    const held = foreign.filter((f) => HELD_OR_FAILED.has(f.step.state));
    if (held.length) {
      for (const f of held) HubService.noteOnce(w, f.wg, f.step.id, o.user ?? f.wg.owner, `filed for repo ${target}; move it with: mesh items retarget ${row.lineage} ${row.fp} --repo ${target}`);
      if (o.kind !== "revert") w.skipped++;
      return;
    }
    const open = foreign.find((f) => OPEN_STATES.has(f.step.state));
    if (open) {
      await this.moveStep(w, open.wg, open.step, target, row, open.wg.owner);
      return;
    }
    const id = `${home.gid}.${findingStepId(row.lineage, row.fp)}`;
    const cur = home.all.get(id);
    if (cur && (cur.finding?.lineage !== row.lineage || cur.finding.fp !== row.fp)) {
      // A hash clash: never overwrite another finding's step.
      if (o.kind === "revert") return;
      HubService.note(w, home, id, user, `finding ${row.fp} of ${row.lineage} has the step id of another finding; not added`);
      w.skipped++;
      return;
    }
    if (o.kind === "revert") {
      // Only a live dropped home step reopens, deps unchanged.
      if (!cur || isMovedAway(cur) || cur.state !== "dropped") return;
      HubService.put(w, home, reopenedFinding(cur, w.now));
      HubService.note(w, home, id, user, `reverted by ${w.from}`);
      w.reopens.push({ gid: home.gid, step: id, user, reason: "reverted" });
      return;
    }
    const opening = !cur || isMovedAway(cur) || cur.state === "done" || cur.state === "dropped";
    // A sink or backfill opens only an item filed after the last close of every finding step of it.
    if (opening && !(await this.filedAfterEveryClose(found, row, accepted))) {
      w.skipped++;
      return;
    }
    const title = findingTitle(row.severity, row.title);
    const sink = o.kind === "sink";
    if (!cur) {
      HubService.put(w, home, await this.newFindingStep(w, home, row, 0));
      home.added.push(id);
      if (sink) w.touched.push({ gid: home.gid, id, lineage: row.lineage, requires, deps: "replace", user });
    } else if (isMovedAway(cur)) {
      HubService.put(w, home, { ...revivedFinding(cur, target, w.now), title, severity: row.severity, brief: await this.findingBriefOf(w, row) });
      HubService.note(w, home, id, user, `refiled by ${w.from}`);
      w.reopens.push({ gid: home.gid, step: id, user, reason: "refiled" });
      home.reopened.push(id);
      if (sink) w.touched.push({ gid: home.gid, id, lineage: row.lineage, requires, deps: "replace", user });
    } else if (cur.state === "done" || cur.state === "dropped") {
      HubService.put(w, home, { ...reopenedFinding(cur, w.now), title, severity: row.severity, brief: await this.findingBriefOf(w, row) });
      HubService.note(w, home, id, user, `refiled by ${w.from}`);
      w.reopens.push({ gid: home.gid, step: id, user, reason: "refiled" });
      home.reopened.push(id);
      if (sink) w.touched.push({ gid: home.gid, id, lineage: row.lineage, requires, deps: "add", user });
    } else if (OPEN_STATES.has(cur.state)) {
      const brief = await this.findingBriefOf(w, row);
      if (cur.title !== title || cur.severity !== row.severity || cur.brief !== brief) HubService.put(w, home, { ...cur, title, severity: row.severity, brief, updatedAt: w.now });
      w.skipped++;
    } else if (HELD_OR_FAILED.has(cur.state)) {
      HubService.note(w, home, id, user, `refiled by ${w.from} (${row.severity})`);
      w.skipped++;
    } else w.skipped++;
  }

  /** RL-10: the item's latest `accepted` is newer than the last close of every closed finding step of it (none: true). */
  private async filedAfterEveryClose(found: readonly { step: Step }[], row: ItemRow, accepted: { at: number; step: string } | undefined): Promise<boolean> {
    for (const { step } of found) if (CLOSED_STATES.has(step.state) && !(await this.filedAfterClose(step, row, accepted))) return false;
    return true;
  }

  /**
   * RL-10 "Moving a finding step": the open step `S` of goal `A` moves to the clean-audit goal of
   * `(n, A's topic)`, whose home step is created, revived or reopened. Returns the new id, or
   * undefined when the move is skipped.
   */
  private async moveStep(w: Work, A: WorkGoal, S: Step, n: string, row: ItemRow, user: string): Promise<string | undefined> {
    const t = A.topic;
    if (!(await this.store.getTopic(t))) {
      const text = `move to ${n} skipped: topic ${t} is not defined`;
      HubService.noteOnce(w, A, S.id, user, text);
      w.resultNotes.push(text);
      return undefined;
    }
    const B = await this.workGoal(w, n, t, A.owner);
    const H = `${B.gid}.${findingStepId(row.lineage, row.fp)}`;
    const cur = B.all.get(H);
    if (cur && (cur.finding?.lineage !== row.lineage || cur.finding.fp !== row.fp)) {
      const text = `move to ${n} skipped: finding ${row.fp} of ${row.lineage} has the step id of another finding there`;
      HubService.noteOnce(w, A, S.id, user, text);
      w.resultNotes.push(text);
      return undefined;
    }
    const title = findingTitle(row.severity, row.title);
    let opened = true;
    if (!cur) {
      HubService.put(w, B, await this.newFindingStep(w, B, row, S.fixCycles));
      HubService.note(w, B, H, user, `moved from ${S.id}`);
    } else if (isMovedAway(cur)) {
      HubService.put(w, B, { ...revivedFinding(cur, n, w.now), title, severity: row.severity, brief: await this.findingBriefOf(w, row) });
      HubService.note(w, B, H, user, `moved back from ${S.id}`);
      w.reopens.push({ gid: B.gid, step: H, user, reason: "moved" });
    } else if (CLOSED_STATES.has(cur.state)) {
      HubService.put(w, B, { ...reopenedFinding(cur, w.now), repo: n, deps: [], title, severity: row.severity, brief: await this.findingBriefOf(w, row) });
      HubService.note(w, B, H, user, `moved from ${S.id}`);
      w.reopens.push({ gid: B.gid, step: H, user, reason: "moved" });
    } else {
      // A live open or held home step (not reachable by the one-open-step rule): left as it is.
      HubService.note(w, B, H, user, `moved from ${S.id}`);
      opened = false;
    }
    if (opened) {
      B.added.push(H);
      w.touched.push({ gid: B.gid, id: H, lineage: row.lineage, requires: await this.itemRequires(row.lineage, row.fp), deps: "replace", user });
    }
    HubService.put(w, A, { ...S, state: "dropped", movedTo: H, summary: `moved to ${H}`, updatedAt: w.now });
    w.dropped.push({ gid: A.gid, step: S.id, user, to: H });
    for (const d of A.all.values()) if (d.deps.includes(S.id) && !isMovedAway(d)) HubService.note(w, A, d.id, user, `dep ${S.id} moved to ${H}`);
    return H;
  }

  /**
   * RL-10 retarget step 3 (also the fold move): each live finding step of the item that is not
   * closed and whose goal's repo is not `to`: open → moved, held → the release note.
   */
  private async retargetSteps(w: Work, row: ItemRow, to: string, user: string | undefined, out: { moved: { from: string; to: string }[]; held: string[] }): Promise<void> {
    await this.loadAllTopics(w);
    const hits = HubService.indexed(w, row.lineage, row.fp)
      .filter(({ wg, step }) => wg.goal && !isMovedAway(step) && !CLOSED_STATES.has(step.state) && wg.repo !== to)
      .sort((a, b) => goalSeq(a.wg.gid) - goalSeq(b.wg.gid));
    for (const { wg, step } of hits) {
      if (HELD_OR_FAILED.has(step.state)) {
        HubService.noteOnce(w, wg, step.id, user ?? wg.owner, `retarget to ${to}: release the step, then run the retarget again`);
        if (!out.held.includes(step.id)) out.held.push(step.id);
      } else {
        const H = await this.moveStep(w, wg, step, to, row, user ?? wg.owner);
        if (H !== undefined) out.moved.push({ from: step.id, to: H });
      }
    }
  }

  /** RL-10: RL-9 rule 5 (deps within the step's own goal) for the touched steps, then each changed goal settled. */
  private finishWork(w: Work): void {
    const depsMaps = new Map<string, Map<string, readonly string[]>>();
    for (const t of w.touched) {
      const wg = w.goals.get(t.gid) as WorkGoal;
      let depsMap = depsMaps.get(t.gid);
      if (!depsMap) {
        depsMap = new Map([...wg.all.values()].map((s) => [s.id, s.deps] as const));
        depsMaps.set(t.gid, depsMap);
      }
      const step = wg.all.get(t.id) as Step;
      const deps = t.deps === "replace" ? [] : [...step.deps];
      for (const fp of t.requires) {
        const own = `${wg.gid}.${findingStepId(t.lineage, fp)}`;
        const ownStep = wg.all.get(own);
        let dep: string | undefined;
        if (ownStep?.finding?.fp === fp && !isMovedAway(ownStep)) dep = own;
        else {
          const cands = [...wg.all.values()].filter((s) => s.finding?.fp === fp && !isMovedAway(s));
          const lineages = new Set(cands.map((s) => s.finding?.lineage));
          if (cands.length === 1) dep = (cands[0] as Step).id;
          else {
            HubService.note(w, wg, t.id, t.user, `requires ${fp}: ${lineages.size > 1 ? "ambiguous" : "not in this goal"}`);
            continue;
          }
        }
        if (deps.includes(dep)) continue;
        if (closesCycle(depsMap, t.id, dep)) {
          HubService.note(w, wg, t.id, t.user, `requires ${fp}: cycle`);
          continue;
        }
        deps.push(dep);
        depsMap.set(t.id, [...deps]);
      }
      if (deps.length !== step.deps.length || deps.some((d, i) => d !== step.deps[i])) HubService.put(w, wg, { ...step, deps });
    }
    // State by deps: created, reopened and moved steps come out ready or blocked; dependants of a moved step unblock.
    for (const wg of w.goals.values()) if (wg.changed.size) for (const s of settle([...wg.all.values()], w.now, () => true).changed) HubService.put(w, wg, s);
  }

  /** RL-10: a work's texts and ids as a dry run shows them: a goal still to be opened is `<new>` (sink) or `new:<repo>/<local>` (retarget). */
  private static renderDry(w: Work, form: "sink" | "retarget"): (text: string) => string {
    if (form === "sink") return (text) => text.replace(PLACEHOLDER, NEW_GOAL);
    return (text) =>
      text.replace(/\uE000\d+\uE000(\.[A-Za-z0-9-]+)?/g, (m: string, local: string | undefined) => {
        const ph = local ? m.slice(0, m.length - local.length) : m;
        const repo = w.goals.get(ph)?.repo ?? "";
        return local ? `new:${repo}/${local.slice(1)}` : `new:${repo}`;
      });
  }

  /**
   * RL-10: write a decided work (inside the caller's transaction): the goals to open (by repo, then
   * topic), the steps, offers, moved drops, notes, reopens, ready steps and one `goal.sunk` per goal
   * that got added or reopened steps. Returns the renderer of ids and texts.
   */
  private async writeWork(w: Work): Promise<(text: string) => string> {
    const now = w.now;
    const real = new Map<string, string>();
    const fresh = [...w.goals.values()].filter((g) => !g.goal && (g.added.length || g.reopened.length)).sort((a, b) => (a.repo < b.repo ? -1 : a.repo > b.repo ? 1 : a.topic < b.topic ? -1 : a.topic > b.topic ? 1 : 0));
    for (const wg of fresh) {
      const title = `Clean audits: ${wg.topic} on ${repoName(wg.repo)}`;
      const goal = await this.store.createGoal({
        title,
        ownerId: wg.owner,
        state: "in_progress",
        primaryRepo: wg.repo,
        topics: [wg.topic],
        sink: { repo: wg.repo, topic: wg.topic },
        priority: 3,
        createdAt: now,
        updatedAt: now,
      });
      // An approved plan v1 without steps (validatePlan is not run: finding steps are saved directly).
      await this.store.savePlan({ goal: goal.id, version: 1, steps: [], proposedBy: wg.owner, proposedAt: now, decision: "approved", decidedBy: wg.owner, decidedAt: now });
      await this.emit({ at: now, type: "goal.created", user: wg.owner, goal: goal.id, payload: { title, sink: { repo: wg.repo, topic: wg.topic } } });
      real.set(wg.gid, goal.id);
      wg.goal = goal;
    }
    const render = (text: string) => text.replace(PLACEHOLDER, (m) => real.get(m) ?? m);
    const ordered = [
      ...[...w.goals.values()].filter((g) => g.goal && !real.has(g.gid)).sort((a, b) => goalSeq(a.gid) - goalSeq(b.gid)),
      ...fresh,
    ];
    const before = new Map<string, string>();
    const written: { gid: string; step: Step }[] = [];
    const byId = new Map<string, Step>();
    for (const wg of ordered) {
      if (!wg.changed.size) continue;
      const gid = render(wg.gid);
      const steps = [...wg.changed].map((id) => {
        const s = wg.all.get(id) as Step;
        const out: Step = { ...s, id: render(s.id), goal: gid, deps: s.deps.map(render) };
        if (s.movedTo !== undefined) out.movedTo = render(s.movedTo);
        if (s.summary !== undefined) out.summary = render(s.summary);
        return out;
      });
      for (const s of wg.existing) before.set(s.id, s.state);
      const ended = endOffersLeavingReady(wg.existing, steps, now);
      if (ended.steps.length) await this.store.saveSteps(ended.steps);
      await this.emitOffersEnded({ userId: w.user ?? wg.owner }, ended.ended);
      for (const s of steps) {
        written.push({ gid, step: s });
        byId.set(s.id, s);
      }
    }
    for (const d of w.dropped) {
      await this.emit({ at: now, type: "step.dropped", user: d.user, goal: render(d.gid), step: render(d.step), payload: { reason: "moved", to: render(d.to), by: d.user } });
    }
    for (const n of w.notes) {
      const step = render(n.step);
      await this.store.addNote({ step, user: n.user, text: render(n.text), at: now });
      await this.emit({ at: now, type: "step.noted", user: n.user, goal: render(n.gid), step });
    }
    for (const r of w.reopens) {
      const step = render(r.step);
      await this.emit({ at: now, type: "step.reopened", user: r.user, goal: render(r.gid), step, payload: { by: r.user, reason: r.reason, fixCycles: byId.get(step)?.fixCycles, from: w.from } });
    }
    for (const { gid, step } of written) if (step.state === "ready" && before.get(step.id) !== "ready") await this.emitReady(gid, step.id);
    for (const wg of ordered) {
      if (!wg.added.length && !wg.reopened.length) continue;
      const gid = render(wg.gid);
      await this.emit({
        at: now,
        type: "goal.sunk",
        user: wg.owner,
        goal: gid,
        ...(w.fromStep ? { step: w.fromStep } : {}),
        payload: { goal: gid, from: w.from, added: wg.added.map(render), reopened: wg.reopened.map(render) },
      });
    }
    return render;
  }

  /** A note and `goal.sink_failed` on a sink stage whose sink cannot run (nothing of the sink is written). */
  private async sinkFailed(relayGoal: Goal, sinkStep: Step, reason: string, now: number): Promise<void> {
    await this.store.addNote({ step: sinkStep.id, user: relayGoal.ownerId, text: `sink failed: ${reason}`, at: now });
    await this.emit({ at: now, type: "step.noted", user: relayGoal.ownerId, goal: relayGoal.id, step: sinkStep.id });
    await this.emit({ at: now, type: "goal.sink_failed", user: relayGoal.ownerId, goal: relayGoal.id, step: sinkStep.id, payload: { from: sinkStep.id, reason } });
  }

  /** Sink the items filed in a relay goal by its sink stage (inside the caller's transaction; never fails it for a sink reason). */
  private async runSink(relayGoal: Goal, sinkStep: Step, steps: readonly Step[], now: number): Promise<void> {
    const sink = sinkStep.policy?.sink;
    if (!sink) return;
    const topic = sink.topic.trim().toLowerCase();
    if (topic === ALL_TOPIC || !TopicName.safeParse(topic).success || !(await this.store.getTopic(topic))) {
      await this.sinkFailed(relayGoal, sinkStep, `topic ${topic} is not defined`, now);
      return;
    }
    const run = runOf(sinkStep, steps, (s) => s.policy);
    if (!run) return;
    const lineage = lineageOf(relayGoal, run);
    // RL-51 REQ-SPL-9, -9a: a copy places only the items left at the split; an original dependant never places them.
    const keep = sinkStep.residual ? new Set(sinkStep.residual.fps) : undefined;
    const drop = keep ? undefined : splitFpsOf(sinkStep, steps);
    const items = (await this.filedItems(lineage, relayGoal.id)).filter((i) => (keep ? keep.has(i.row.fp) : !drop?.has(i.row.fp)));
    if (!items.length) return;
    // RL-10: each item is placed in the clean-audit goal of its target repo.
    const w = this.newWork(sinkStep.id, now, { fromStep: sinkStep.id });
    for (const item of items) await this.placeHome(w, item, topic, { kind: "sink", ownerIfNew: relayGoal.ownerId });
    this.finishWork(w);
    await this.writeWork(w);
  }

  /** Run the sink of each of `ids` that has one and is now done or skipped. */
  private async sinkAfter(relayGoal: Goal, steps: readonly Step[], ids: Iterable<string>, now: number): Promise<void> {
    if (relayGoal.sink) return;
    const byId = new Map(steps.map((s) => [s.id, s] as const));
    for (const id of new Set(ids)) {
      const s = byId.get(id);
      if (s?.policy?.sink && (s.state === "done" || s.state === "skipped")) await this.runSink(relayGoal, s, steps, now);
    }
  }

  /** RL-10: every clean-audit goal that is not dropped (any repo; read once per fold or record). */
  private async cleanAuditGoals(): Promise<Goal[]> {
    return (await this.store.listGoals()).filter((g) => g.sink !== undefined && g.state !== "dropped");
  }

  /** The live finding steps of `(lineage, fp)` (RL-10: in every clean-audit goal that is not dropped, moved-away steps left out); one fingerprint. */
  private async findingStepsOf(lineage: string, fp: string): Promise<{ goal: Goal; step: Step }[]> {
    const out: { goal: Goal; step: Step }[] = [];
    for (const goal of await this.cleanAuditGoals()) {
      const step = await this.store.getStep(`${goal.id}.${findingStepId(lineage, fp)}`);
      if (step?.finding?.lineage === lineage && step.finding.fp === fp && !isMovedAway(step)) out.push({ goal, step });
    }
    return out;
  }

  /**
   * RL-10: the live finding steps of a lineage by fingerprint (one step list per clean-audit goal),
   * for a call that looks up many fingerprints (a fold, a batch of dispositions). The same steps
   * `findingStepsOf` finds, in the same order; a step closed later in the call keeps its read state
   * (each close reads the step again).
   */
  private async findingIndex(lineage: string): Promise<FindingIndex> {
    const out: FindingIndex = new Map();
    for (const goal of await this.cleanAuditGoals()) {
      for (const step of await this.store.listSteps({ goal: goal.id })) {
        const f = step.finding;
        if (f?.lineage !== lineage || step.id !== `${goal.id}.${findingStepId(lineage, f.fp)}` || isMovedAway(step)) continue;
        const hits = out.get(f.fp);
        if (hits) hits.push({ goal, step });
        else out.set(f.fp, [{ goal, step }]);
      }
    }
    return out;
  }

  /**
   * Close a ready or blocked finding step (`done` or `dropped`), settle its goal and emit the events.
   * RL-41: returns the state it closed from, or undefined when it was neither ready nor blocked.
   */
  private async closeFinding(goal: Goal, step: Step, o: { state: "done" | "dropped"; summary: string; by: string; reason?: string | undefined }, now: number): Promise<"ready" | "blocked" | undefined> {
    const steps = await this.store.listSteps({ goal: goal.id });
    const cur = steps.find((s) => s.id === step.id) ?? step;
    if (cur.state !== "ready" && cur.state !== "blocked") return undefined;
    const prior = cur.state;
    const closed: Step = { ...cur, state: o.state, summary: o.summary, ...(o.state === "done" ? { outcome: "done" as const } : {}), updatedAt: now };
    const all = steps.map((s) => (s.id === cur.id ? closed : s));
    const settled = settle(all, now, () => true);
    const ended = endOffersLeavingReady(steps, [closed, ...settled.changed.filter((s) => s.id !== closed.id)], now);
    await this.store.saveSteps(ended.steps);
    await this.emitOffersEnded({ userId: o.by }, ended.ended);
    if (o.state === "done") await this.emit({ at: now, type: "step.done", user: o.by, goal: goal.id, step: cur.id, payload: { summary: o.summary, by: o.by } });
    else await this.emit({ at: now, type: "step.dropped", user: o.by, goal: goal.id, step: cur.id, payload: { reason: o.reason, by: o.by } });
    for (const s of settled.changed) if (s.state === "ready") await this.emitReady(goal.id, s.id);
    return prior;
  }

  /** A note on a finding step (as `POST /v1/steps/:id/note`), with its `step.noted` event. */
  private async noteFinding(step: Step, text: string, by: string, now: number): Promise<void> {
    await this.store.addNote({ step: step.id, user: by, text, at: now });
    await this.emit({ at: now, type: "step.noted", user: by, goal: step.goal, step: step.id });
  }

  /** The item → step sync of a disposition (`dismissed` or `deferred`): ready or blocked steps drop, held ones get a note. */
  private async syncDisposition(lineage: string, fp: string, d: { disposition: string; reason: string }, decider: Decider, now: number, ix?: FindingIndex): Promise<void> {
    if (d.disposition !== "dismissed" && d.disposition !== "deferred") return;
    const text = `${d.disposition} by ${deciderText(decider)}: ${d.reason}`;
    for (const { goal, step } of ix ? (ix.get(fp) ?? []) : await this.findingStepsOf(lineage, fp)) {
      const by = decider.kind === "person" ? decider.user : goal.ownerId;
      if (step.state === "ready" || step.state === "blocked") await this.closeFinding(goal, step, { state: "dropped", summary: text, by, reason: d.disposition }, now);
      else if (HELD_OR_FAILED.has(step.state)) await this.noteFinding(step, text, by, now);
    }
  }

  /**
   * RL-10 fold move: `item.retargeted` per item whose target repo the fold changed, then retarget
   * step 3 for each (open steps moved, held ones noted), in the record's transaction.
   */
  private async foldMove(goal: Goal, auditStep: Step, lineage: string, retargeted: readonly { row: ItemRow; from: string; to: string }[], by: string, now: number): Promise<void> {
    for (const r of retargeted) {
      await this.emit({ at: now, type: "item.retargeted", user: by, goal: goal.id, step: auditStep.id, payload: { lineage, fp: r.row.fp, from: r.from, to: r.to, by } });
    }
    const w = this.newWork(auditStep.id, now, { fromStep: auditStep.id });
    const out = { moved: [] as { from: string; to: string }[], held: [] as string[] };
    for (const r of retargeted) await this.retargetSteps(w, r.row, r.to, undefined, out);
    this.finishWork(w);
    await this.writeWork(w);
  }

  /** The item → step sync of a complete raising record: resolved items close their steps; raised-again ones note done steps. */
  private async syncFold(lineage: string, auditStep: string, resolved: readonly string[], again: readonly string[], now: number): Promise<void> {
    if (!resolved.length && !again.length) return;
    const ix = await this.findingIndex(lineage);
    if (!ix.size) return;
    for (const fp of resolved) {
      for (const { goal, step } of ix.get(fp) ?? []) {
        const text = `resolved by ${auditStep}`;
        if (step.state === "ready" || step.state === "blocked") await this.closeFinding(goal, step, { state: "done", summary: text, by: goal.ownerId }, now);
        else if (HELD_OR_FAILED.has(step.state)) await this.noteFinding(step, text, goal.ownerId, now);
      }
    }
    for (const fp of again) {
      for (const { goal, step } of ix.get(fp) ?? []) {
        if (step.state === "done") await this.noteFinding(step, `raised again by ${auditStep}`, goal.ownerId, now);
      }
    }
  }

  /** The item → step sync of a reverted debrief disposition. */
  private async syncRevert(d: DispositionRow, next: ItemRow, debriefStep: string, by: string, now: number): Promise<void> {
    const filed = next.state === "accepted" && next.link !== undefined;
    if ((d.disposition === "dismissed" || d.disposition === "deferred") && filed) {
      // RL-10: only the home step of the topic of each goal whose step this disposition dropped
      // reopens (live and dropped), after the foreign-step check.
      const local = findingStepId(d.lineage, d.fp);
      const topics = new Set<string>();
      for (const g of await this.cleanAuditGoals()) {
        if (!g.sink || topics.has(g.sink.topic)) continue;
        const s = await this.store.getStep(`${g.id}.${local}`);
        if (s?.finding?.lineage === d.lineage && s.finding.fp === d.fp && HubService.droppedBy(s, d)) topics.add(g.sink.topic);
      }
      if (!topics.size) return;
      const w = this.newWork(debriefStep, now, { user: by });
      for (const topic of topics) await this.placeHome(w, { row: next, requires: [] }, topic, { kind: "revert", ownerIfNew: by, user: by });
      this.finishWork(w);
      await this.writeWork(w);
    } else if (d.disposition === "accepted" && !filed) {
      for (const { goal, step } of await this.findingStepsOf(d.lineage, d.fp)) {
        const text = `reverted by ${by}`;
        if (step.state === "ready" || step.state === "blocked") await this.closeFinding(goal, step, { state: "dropped", summary: text, by, reason: "reverted" }, now);
        else if (HELD_OR_FAILED.has(step.state)) await this.noteFinding(step, text, by, now);
      }
    }
  }

  /**
   * RL-10: whether a disposition's item → step sync dropped `step`, decided from the step itself (events
   * are pruned): still dropped, not moved away, last written at the disposition's time, with the
   * `<disposition> by …` summary `syncDisposition` writes. A later reopen and drop changes both.
   */
  private static droppedBy(step: Step, d: DispositionRow): boolean {
    return !isMovedAway(step) && step.state === "dropped" && step.updatedAt === d.at && (step.summary ?? "").startsWith(`${d.disposition} by `);
  }

  /** The 400s of a sink topic (as `mesh topic`); returns the topic name. */
  private async sinkTopic(raw: string): Promise<string> {
    const name = topicName(raw);
    if (name === ALL_TOPIC || !(await this.store.getTopic(name))) throw new HubError(400, `unknown topic ${name} (define with: mesh topic add <name>)`);
    return name;
  }

  /** Check every sink topic of a plan's steps and store it as a topic name. */
  private async checkSinkTopics(steps: PlanStep[]): Promise<void> {
    for (const s of steps) if (s.sink) s.sink = { topic: await this.sinkTopic(s.sink.topic) };
  }

  /** `POST /v1/goals/:id/drop`: a person ends a goal (its owner, an approver or an admin); no step may be held. */
  async dropGoalByPerson(actor: Actor, id: string, reason: string | undefined): Promise<Goal> {
    return await this.goalTx(async () => {
      const goal = await this.goalOr404(id, true);
      if (!canApprove(actor, goal.ownerId)) throw refuse(403, "not-approver", `only the goal owner, approvers or admins can drop ${goal.id}`);
      if (goal.state === "done" || goal.state === "dropped") throw refuse(409, "goal-closed", `${goal.id} is ${goal.state}`);
      const held = (await this.store.listSteps({ goal: goal.id })).filter((s) => s.state === "claimed" || s.state === "paused").map((s) => s.id);
      if (held.length) throw refuse(409, "goal-held", `${goal.id} has held steps: ${held.join(", ")}; release them first`);
      await this.dropGoal(goal.id, "person", this.now(), { by: actor.userId, comment: reason, via: actor.via });
      return (await this.store.getGoal(goal.id)) ?? goal;
    });
  }

  /** The newest goal of a lineage (largest `createdAt`, then goal number): a goal with a review record of it. */
  private async newestGoalOf(lineage: string): Promise<Goal | undefined> {
    let newest: Goal | undefined;
    const goalIds = new Set((await this.store.listReviews({ lineage })).map((r) => r.goal));
    for (const gid of goalIds) {
      const g = await this.store.getGoal(gid);
      if (g && (!newest || g.createdAt > newest.createdAt || (g.createdAt === newest.createdAt && goalSeq(g.id) > goalSeq(newest.id)))) newest = g;
    }
    return newest;
  }

  /**
   * `POST /v1/items/sink`: add a lineage's filed items to the clean-audit goals of (target repo,
   * topic) (backfill, no deps). RL-10: grouped by target repo, one `goals` entry per repo.
   */
  async sinkItems(actor: Actor, b: SinkRequest): Promise<SinkResult> {
    return await this.goalTx(async () => {
      const topic = await this.sinkTopic(b.topic);
      const repo = lineageRepo(b.lineage);
      const existing = await this.cleanAuditGoal(repo, topic);
      const items = await this.filedItems(b.lineage);
      const newest = await this.newestGoalOf(b.lineage);
      let allowed = actor.roles.includes("admin") || actor.userId === newest?.ownerId || actor.userId === existing?.ownerId;
      for (const r of new Set(items.map((i) => targetRepo(i.row)))) {
        if (allowed) break;
        if (r !== repo && (await this.cleanAuditGoal(r, topic))?.ownerId === actor.userId) allowed = true;
      }
      if (!allowed) throw new HubError(403, `only an admin, the owner of the lineage's newest goal or of ${existing?.id ?? "the clean-audit goal"} can sink ${b.lineage}`);
      const minRank = b.min_severity ? SEVERITY_RANK[b.min_severity] : undefined;
      const selected = items.filter((i) => minRank === undefined || SEVERITY_RANK[i.row.severity] <= minRank);
      const w = this.newWork("mesh items sink", this.now());
      for (const item of selected) await this.placeHome(w, item, topic, { kind: "backfill", ownerIfNew: actor.userId });
      this.finishWork(w);
      const render = b.dry_run ? HubService.renderDry(w, "sink") : await this.writeWork(w);
      const repos = [...new Set(selected.map((i) => targetRepo(i.row)))].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
      const goals = repos.map((r) => {
        const gid = w.byKey.get(`${r}\u0000${topic}`);
        const wg = gid !== undefined ? w.goals.get(gid) : undefined;
        return { goal: wg?.goal?.id ?? null, repo: r, added: (wg?.added ?? []).map(render), reopened: (wg?.reopened ?? []).map(render) };
      });
      const goal = goals.length === 1 ? (goals[0] as { goal: string | null }).goal : goals.length === 0 ? (existing?.id ?? null) : null;
      const added = goals.flatMap((g) => g.added);
      const reopened = goals.flatMap((g) => g.reopened);
      return { goal, added, reopened, skipped: w.skipped, notes: w.notes.map((n) => render(n.text)), goals };
    });
  }

  /** `POST /v1/items/retarget` (RL-10): set the target repo of a lineage's items and move their open finding steps. */
  async retargetItems(actor: Actor, b: RetargetRequest): Promise<RetargetResult> {
    if ((b.fps ? 1 : 0) + (b.all ? 1 : 0) !== 1 || (b.repo !== undefined ? 1 : 0) + (b.from_key_path ? 1 : 0) !== 1) {
      throw new HubError(400, "retarget needs fps or all, and repo or from_key_path");
    }
    return await this.goalTx(async () => {
      const lineage = b.lineage;
      const rows = await this.store.listItems(lineage);
      if (!rows.length) throw new HubError(404, `no items in ${lineage}`);
      const byFp = new Map(rows.map((r) => [r.fp, r] as const));
      const fps = b.fps ? [...new Set(b.fps)] : undefined;
      for (const fp of fps ?? []) if (!byFp.has(fp)) throw new HubError(404, `unknown item ${fp} in ${lineage}`);
      const w = this.newWork("mesh items retarget", this.now(), { user: actor.userId });
      let allowed = actor.roles.includes("admin") || actor.userId === (await this.newestGoalOf(lineage))?.ownerId;
      if (!allowed) {
        // The clean-audit goals and their steps are read once, into the work the retarget then uses.
        await this.loadAllTopics(w);
        allowed = [...w.goals.values()].some((wg) => wg.owner === actor.userId && [...wg.all.values()].some((s) => s.finding?.lineage === lineage && !isMovedAway(s)));
      }
      if (!allowed) throw new HubError(403, `only an admin, the owner of the lineage's newest goal or of a clean-audit goal with its steps can retarget ${lineage}`);
      const selected = fps ? fps.map((fp) => byFp.get(fp) as ItemRow) : [...rows].sort(byItemOrder);
      const items: { fp: string; from: string; to: string }[] = [];
      const out = { moved: [] as { from: string; to: string }[], held: [] as string[] };
      const saves: ItemRow[] = [];
      for (const row of selected) {
        let to: string;
        if (b.repo !== undefined) to = b.repo.trim();
        else {
          const k = keyPathRepo(row.path);
          const ok = "repo" in k ? TargetRepo.safeParse(k.repo) : undefined;
          if (!ok?.success) {
            w.resultNotes.push("note" in k && k.note === "none" ? `${row.fp}: no key path` : `${row.fp}: key path ${row.path ?? ""} is not a repo name`);
            continue;
          }
          to = ok.data;
        }
        const from = targetRepo(row);
        let cur = row;
        if (to !== from) {
          cur = { ...row, repo: to };
          saves.push(cur);
          items.push({ fp: row.fp, from, to });
        }
        await this.retargetSteps(w, cur, to, actor.userId, out);
      }
      this.finishWork(w);
      let render: (text: string) => string;
      if (b.dry_run) render = HubService.renderDry(w, "retarget");
      else {
        for (const row of saves) await this.store.saveItem(row);
        for (const it of items) {
          await this.emit({ at: w.now, type: "item.retargeted", user: actor.userId, payload: { lineage, fp: it.fp, from: it.from, to: it.to, by: actor.userId } });
        }
        render = await this.writeWork(w);
      }
      return { items, moved: out.moved.map((m) => ({ from: render(m.from), to: render(m.to) })), held: out.held, notes: w.resultNotes.map(render) };
    });
  }

  /**
   * RL-40 / RL-41: the 404s and the caller rule of `POST /v1/items/resolve` and `/reopen` (an admin, the
   * owner of the lineage's newest goal or of a clean-audit goal with its steps).
   */
  private async itemOfCaller(actor: Actor, lineage: string, fp: string, verb: string): Promise<{ row: ItemRow; ix: FindingIndex }> {
    if (!(await this.store.listItems(lineage)).length) throw new HubError(404, `no items in ${lineage}`);
    const row = await this.store.getItem(lineage, fp);
    if (!row) throw new HubError(404, `unknown item ${fp} in ${lineage}`);
    const ix = await this.findingIndex(lineage);
    const allowed =
      actor.roles.includes("admin") || actor.userId === (await this.newestGoalOf(lineage))?.ownerId || [...ix.values()].some((hits) => hits.some((h) => h.goal.ownerId === actor.userId));
    if (!allowed) throw new HubError(403, `only an admin, the owner of the lineage's newest goal or of a clean-audit goal with its steps can ${verb} items of ${lineage}`);
    return { row, ix };
  }

  /**
   * RL-41: the decider of a resolve or reopen. With `step`: 404 unknown, 403 unless the caller holds it;
   * a held `runHeld` step makes a run call, decided by the run's agent (400 without one).
   */
  private async itemCaller(actor: Actor, b: { step?: string | undefined; agent?: { key: string; hash?: string | undefined } | undefined }): Promise<{ decider: Decider; run: boolean }> {
    const person: Decider = { kind: "person", user: actor.userId };
    if (b.step === undefined) return { decider: person, run: false };
    const step = await this.store.getStep(b.step);
    if (!step) throw new HubError(404, `no step ${b.step}`);
    if ((step.state !== "claimed" && step.state !== "paused") || step.holderUser !== actor.userId) throw new HubError(403, step.holderUser === actor.userId ? `${step.id} is ${step.state}, not held` : `${step.id} is held by ${step.holderUser ?? "nobody"}`);
    if (!(await this.runHeld(step))) return { decider: person, run: false };
    if (!b.agent) throw new HubError(400, "agent required for a run call");
    return { decider: { kind: "agent", key: b.agent.key, ...(b.agent.hash ? { hash: b.agent.hash } : {}) }, run: true };
  }

  /**
   * `POST /v1/items/resolve` (RL-40): resolve one item with evidence and close its finding steps as a
   * fold-resolved item's (ready or blocked → done, held or failed → a note). Retarget's callers only.
   * RL-41: the entry records the decider (a run call's agent; refused while suspended) and `closed`.
   */
  async resolveItem(actor: Actor, b: ResolveItemRequest): Promise<ResolveItemResult> {
    return await this.goalTx(async () => {
      const { lineage, fp, evidence } = b;
      const { row, ix } = await this.itemOfCaller(actor, lineage, fp, "resolve");
      const { decider } = await this.itemCaller(actor, b);
      if (decider.kind === "agent" && coveredBy(await this.store.listDeciderSuspensions(), decider)) throw refuse(409, "decider-suspended", `decider ${decider.key} is suspended`);
      const out: ResolveItemResult = { fp, title: row.title, from: row.state, changed: false, closed: [], noted: [] };
      if (row.state === "resolved") return out;
      if (row.state === "dismissed" || row.state === "deferred") throw new HubError(409, `${fp} is ${row.state}; nothing to resolve`);
      const now = this.now();
      const by = actor.userId;
      await this.store.saveItem({ ...row, state: "resolved" });
      this.itemStateWritten(lineage, "resolve");
      const text = `resolved by ${by}: ${evidence}`;
      const closed: ClosedStep[] = [];
      for (const { goal, step } of ix.get(fp) ?? []) {
        if (step.state === "ready" || step.state === "blocked") {
          const prior = await this.closeFinding(goal, step, { state: "done", summary: text, by }, now);
          if (prior) closed.push({ step: step.id, prior });
          out.closed.push(step.id);
        } else if (HELD_OR_FAILED.has(step.state)) {
          await this.noteFinding(step, text, by, now);
          out.noted.push(step.id);
        }
      }
      await this.store.addItemHistory(lineage, fp, { at: now, goal: row.last.goal, step: row.last.step, round: row.last.round, from: row.state, to: "resolved", kind: "resolve", by, evidence, decider, closed });
      await this.emit({ at: now, type: "item.resolved", user: by, payload: { lineage, fp, from: row.state, evidence, closed: out.closed, by } });
      return { ...out, changed: true };
    });
  }

  /**
   * `POST /v1/items/reopen` (RL-41): a person undoes the item's newest resolve: the item goes back to the
   * resolve's `from`, each finding step it closed and unchanged since goes back to its prior state (fix
   * cycle kept), and its goal is settled (a ready dependant goes back to blocked).
   */
  async reopenItem(actor: Actor, b: ReopenItemRequest): Promise<ReopenItemResult> {
    return await this.goalTx(async () => {
      const { lineage, fp, reason } = b;
      const { row, ix } = await this.itemOfCaller(actor, lineage, fp, "reopen");
      const { decider, run } = await this.itemCaller(actor, b);
      if (run) throw new HubError(403, "reopen is a person's act");
      const last = (await this.store.itemHistory(lineage, fp)).filter((h) => h.to !== h.from).at(-1);
      if (row.state !== "resolved" || last?.kind !== "resolve") throw new HubError(409, `${fp} has no resolve to undo`);
      const to = last.from ?? "open";
      const now = this.now();
      const by = actor.userId;
      // An RL-40 entry has no `closed`: the steps it closed carry its summary and time.
      const restore: ClosedStep[] =
        last.closed ??
        (ix.get(fp) ?? [])
          .filter(({ step }) => step.state === "done" && step.updatedAt === last.at && (step.summary ?? "").startsWith(`resolved by ${last.by}: `))
          .map(({ step }) => ({ step: step.id, prior: "blocked" as const }));
      const out: ReopenItemResult = { fp, title: row.title, to, reopened: [], skipped: [] };
      const byGoal = new Map<string, Map<string, ClosedStep["prior"]>>();
      for (const c of restore) {
        const s = await this.store.getStep(c.step);
        if (!s || s.state !== "done" || s.updatedAt !== last.at || isMovedAway(s)) {
          out.skipped.push(c.step);
          continue;
        }
        const priors = byGoal.get(s.goal) ?? new Map<string, ClosedStep["prior"]>();
        priors.set(s.id, c.prior);
        byGoal.set(s.goal, priors);
      }
      await this.store.saveItem({ ...row, state: to });
      this.itemStateWritten(lineage, "reopen");
      const text = `reopened by ${by}: ${reason}`;
      for (const [goalId, priors] of byGoal) {
        const steps = await this.store.listSteps({ goal: goalId });
        const restored = steps.map((s) => {
          const prior = priors.get(s.id);
          if (!prior) return s;
          const next: Step = { ...s, state: prior, updatedAt: now };
          for (const f of HOLDER_FIELDS) delete next[f];
          if (next.offer?.state === "accepted") delete next.offer;
          return next;
        });
        const settled = settle(restored, now, () => true);
        const after = new Map(restored.map((s) => [s.id, s]));
        for (const s of settled.changed) after.set(s.id, s);
        const changed = [...new Set([...priors.keys(), ...settled.changed.map((s) => s.id)])].map((id) => after.get(id) as Step);
        const ended = endOffersLeavingReady(steps, changed, now);
        await this.store.saveSteps(ended.steps);
        await this.emitOffersEnded({ userId: by }, ended.ended);
        for (const id of priors.keys()) {
          await this.noteFinding(after.get(id) as Step, text, by, now);
          out.reopened.push(id);
        }
        for (const s of restored) if ((s.state === "claimed" || s.state === "paused") && s.deps.some((d) => priors.has(d))) await this.noteFinding(s, text, by, now);
        for (const s of changed) if (s.state === "ready") await this.emitReady(goalId, s.id);
      }
      out.reopened.sort();
      out.skipped.sort();
      await this.store.addItemHistory(lineage, fp, { at: now, goal: row.last.goal, step: row.last.step, round: row.last.round, from: "resolved", to, kind: "reopen", by, decider, reason });
      await this.emit({ at: now, type: "item.reopened", user: by, payload: { lineage, fp, to, reason, reopened: out.reopened, skipped: out.skipped, by } });
      return out;
    });
  }

  /**
   * Advance a pending slot (inside `goalTx`): started → `startedAt`; window over → `missed` and its
   * goal dropped; else (with `attempt`) offer the run step to the next machine.
   */
  private async advanceSlot(slot: PulseSlot, p: Pulse, now: number, o: { attempt: boolean }): Promise<PulseSlot> {
    const goal = slot.goal !== undefined ? await this.store.getGoal(slot.goal) : undefined;
    if (!goal) return slot;
    const rsId = await this.runStepOf(goal);
    const rs = rsId ? await this.store.getStep(rsId) : undefined;
    let s = rs ? HubService.syncLastTry(slot, rs) : slot;
    if (await this.slotStarted(goal, rs)) {
      s = { ...s, startedAt: now };
      await this.store.saveSlot(s);
      return s;
    }
    // RL-24: while the fleet is paused no attempt is made, and a slot whose window ends is missed for it.
    const paused = await this.store.getFleetPause();
    if (s.until !== undefined && now >= s.until) {
      const last = s.tried.at(-1);
      // RL-65 REQ-UH-9: a slot whose run step a usage hold gave back, or whose attempt left out a held machine.
      const limited = rs?.usageHold !== undefined || (s.limited !== undefined && last?.outcome !== "accepted");
      const reason: SlotReason = paused
        ? "fleet_paused"
        : limited
          ? "usage_limit"
          : !last
            ? "no_machine"
            : last.outcome === "capacity"
              ? "capacity"
              : last.outcome === "accepted"
                ? "expired"
                : "not_accepted";
      if (rs?.offer?.state === "offered") await this.withdrawOffer({ userId: p.owner }, rs, "pulse: slot missed");
      await this.dropGoal(goal.id, "missed", now);
      s = { ...s, state: "missed", reason, decidedAt: now };
      await this.store.saveSlot(s);
      await this.emit({ type: "pulse.missed", goal: goal.id, payload: { pulse: p.id, slot: s.slot, reason, tried: s.tried.length } });
      if (paused) await this.countForPause(paused, "missed");
      return s;
    }
    if (o.attempt && !paused && rs?.state === "ready") s = await this.attempt(s, p, goal, rs, now);
    if (s !== slot) await this.store.saveSlot(s);
    return s;
  }

  /**
   * One attempt (inside `goalTx`): wait on an open offer (a person's, or the last try's within its
   * timeout), withdraw a timed-out one, then offer the run step to the first candidate not tried.
   */
  private async attempt(slot: PulseSlot, p: Pulse, goal: Goal, rs: Step, now: number): Promise<PulseSlot> {
    // RL-4: a debrief is never offered (defensive: a pulse's run step is a headless one).
    if (isDebrief(rs.policy)) return slot;
    let s = slot;
    let step = rs;
    const expiry = this.config.thresholds.offerExpiryMs;
    if (step.offer?.state === "offered") {
      const last = s.tried.at(-1);
      if (!last || step.offer.to.machine !== last.machine) return s;
      if (now - step.offer.at < Math.min(expiry, Math.floor(p.windowMs / 3))) return s;
      step = await this.withdrawOffer({ userId: p.owner }, step, "pulse: not accepted in time");
      s = { ...s, tried: [...s.tried.slice(0, -1), { ...last, outcome: "timeout" }] };
    }
    const machines = await this.store.listMachines();
    const candidates = pulseCandidates({
      owner: p.owner,
      repo: step.repo,
      topics: goal.topics ?? [],
      target: p.target,
      headless: step.policy?.mode === "headless",
      tried: new Set(s.tried.map((t) => t.machine)),
      now,
      onlineMs: this.config.thresholds.machineOfflineMs,
      machines,
      sessions: await this.store.listSessions({ live: true }),
    });
    for (const c of candidates) {
      const machine = machines.find((m) => m.id === c.machine);
      if (!machine) continue;
      const guard = await this.headlessGuard(step, machine, goal);
      if (!guard.ok) continue;
      // RL-65 REQ-UH-7, REQ-UH-9: a machine under a usage hold is left out, and the slot records it.
      if (step.policy?.mode === "headless" && this.usageHoldOf(machine, now)) {
        s = { ...s, limited: machine.id };
        continue;
      }
      const offered = await this.offerStep(step, { machine }, { userId: p.owner }, { stick: false, goal, snapshot: guard.snapshot, deadline: Math.min(now + expiry, s.until ?? Number.MAX_SAFE_INTEGER) });
      s = { ...s, tried: [...s.tried, { machine: machine.id, at: now }] };
      await this.setStick((await this.store.getGoal(goal.id)) ?? goal, { to: offered.offer?.to ?? { machine: machine.id }, by: p.owner });
      return s;
    }
    return s;
  }

  /**
   * Fire a slot (inside the pulse's transaction): insert its row (once), retire pending slots whose
   * window is over, abandon started goals past `maxGoalAge`, skip on overlap, else create the goal
   * and make one attempt.
   */
  private async fireSlot(p: Pulse, slotId: string, at: number, now: number, o: { manual?: boolean; by?: string; via?: string | undefined; proposedBy?: string | undefined; catchUp?: boolean; trial?: boolean; spreadMs?: number }): Promise<PulseSlot> {
    const base: PulseSlot = {
      pulse: p.id,
      slot: slotId,
      at,
      state: "fired",
      ...(o.spreadMs ? { spreadMs: o.spreadMs } : {}),
      ...(o.manual ? { manual: true as const, ...(o.by !== undefined ? { by: o.by } : {}) } : {}),
      ...(o.catchUp ? { catchUp: true as const } : {}),
      ...(o.trial ? { trial: true as const } : {}),
      tried: [],
      decidedAt: now,
    };
    if (!(await this.store.addSlot(base))) return (await this.store.getSlot(p.id, slotId)) ?? base;
    // Retire: pending slots whose window is over end now (their goals dropped).
    for (const s of await this.store.listSlots({ pulse: p.id, pending: true })) {
      if (s.slot !== slotId) await this.advanceSlot(s, p, now, { attempt: false });
    }
    // RL-15: under supersede a non-trial fire supersedes waiting goals instead of abandoning them.
    const supersedes = p.overlap === "supersede" && !o.trial;
    // Abandon: started goals older than maxGoalAge.
    for (const s of await this.store.listSlots({ pulse: p.id, state: "fired" })) {
      if (s.slot === slotId || s.startedAt === undefined || s.goal === undefined) continue;
      const g = await this.store.getGoal(s.goal);
      if (!g || g.state === "done" || g.state === "dropped" || now - g.createdAt < p.maxGoalAgeMs) continue;
      if (supersedes && (await this.waitingGoal(g))) continue;
      await this.dropGoal(g.id, "abandoned", now);
      await this.store.saveSlot({ ...s, state: "abandoned", reason: "max_goal_age", decidedAt: now });
      await this.emit({ type: "pulse.abandoned", goal: g.id, payload: { pulse: p.id, slot: s.slot } });
    }
    // RL-65 REQ-DS-1: a finding-audit pulse skips a scheduled slot while its previous goal's debrief is open.
    if (p.skipUndebriefed === true && !o.manual && !o.trial) {
      const open = await this.openDebriefOfPrevious(p, slotId);
      if (open) {
        const skipped: PulseSlot = { ...base, state: "skipped", reason: "debrief_open", debrief: open.debrief };
        await this.store.saveSlot(skipped);
        await this.emit({ type: "pulse.skipped", payload: { pulse: p.id, slot: slotId, reason: "debrief_open", debrief: open.debrief, goal: open.goal } });
        return skipped;
      }
    }
    // Overlap. RL-15: a trial fire applies `skip` under `queue` and `supersede`.
    const policy = o.trial && (p.overlap === "queue" || p.overlap === "supersede") ? "skip" : p.overlap;
    if (policy !== "allow") {
      const running = await this.runningGoal(p, slotId);
      if (running !== undefined) {
        if (policy === "queue") {
          await this.replaceQueued(p, slotId, now, slotId);
          const queued: PulseSlot = { ...base, state: "queued", queued: true, running };
          await this.store.saveSlot(queued);
          await this.emit({ type: "pulse.queued", ...(o.manual && o.by !== undefined ? { user: o.by } : {}), payload: { pulse: p.id, slot: slotId, running } });
          return queued;
        }
        const skipped: PulseSlot = { ...base, state: "skipped", reason: "overlap", running };
        await this.store.saveSlot(skipped);
        await this.emit({ type: "pulse.skipped", payload: { pulse: p.id, slot: slotId, reason: "overlap", running } });
        return skipped;
      }
    }
    // RL-15: a non-trial fire that creates a goal replaces a queued slot.
    if (p.overlap === "queue" && !o.trial) await this.replaceQueued(p, slotId, now, slotId);
    let slot: PulseSlot = base;
    if (supersedes) {
      const sup = await this.supersede(p, slotId, now);
      slot = { ...slot, ...(sup.goals.length ? { superseded: sup.goals } : {}), ...(sup.carry.length ? { carry: sup.carry } : {}) };
    }
    return await this.slotGoal(p, slot, now, { ...o, from: o.manual || o.catchUp ? now : at });
  }

  /** Create a slot's goal, save the fired slot, emit `pulse.fired` and make one attempt (inside the pulse's transaction). */
  private async slotGoal(p: Pulse, base: PulseSlot, now: number, o: { manual?: boolean | undefined; by?: string | undefined; via?: string | undefined; proposedBy?: string | undefined; catchUp?: boolean | undefined; trial?: boolean | undefined; queued?: boolean; from: number }): Promise<PulseSlot> {
    const slotId = base.slot;
    const goal = await this.createWithPlan(
      {
        owner: p.owner,
        title: `${p.title} (${slotId})`,
        preset: p.preset,
        params: p.params,
        profiles: p.profiles,
        agents: p.agents ?? {},
        topics: p.topics,
        priority: 3,
        refs: { pulse: p.id, slot: slotId },
        comment: `pulse ${p.id} (preset ${p.preset.name} ${p.preset.sha256.slice(0, 12)})`,
        extra: { pulse: p.id, slot: slotId, ...(o.trial ? { trial: true } : {}) },
        ...(o.trial ? { trial: true } : {}),
      },
      now,
    );
    let slot: PulseSlot = { ...base, state: "fired", decidedAt: now, goal: goal.id, firedAt: now, until: o.from + p.windowMs };
    await this.store.saveSlot(slot);
    await this.emit({
      type: "pulse.fired",
      ...(o.manual && o.by !== undefined && !o.queued ? { user: o.by } : {}),
      goal: goal.id,
      payload: {
        pulse: p.id,
        slot: slotId,
        ...(o.manual ? { manual: true } : {}),
        ...(o.catchUp ? { catchUp: true } : {}),
        ...(o.trial ? { trial: true } : {}),
        ...(o.queued ? { queued: true } : {}),
        ...(o.via ? { via: o.via } : {}),
        ...markOf(o),
      },
    });
    const rsId = await this.runStepOf(goal);
    const rs = rsId ? await this.store.getStep(rsId) : undefined;
    if (rs?.state === "ready") {
      const tried = await this.attempt(slot, p, goal, rs, now);
      if (tried !== slot) {
        slot = tried;
        await this.store.saveSlot(slot);
      }
    }
    return slot;
  }

  /**
   * RL-65: the open debrief (ready, claimed, paused or parked) of the previous goal of a slot (the goal of
   * the pulse's newest other slot that has a goal and is not a trial), when that goal is open.
   */
  private async openDebriefOfPrevious(p: Pulse, slotId: string): Promise<{ goal: string; debrief: string } | undefined> {
    let prev: PulseSlot | undefined;
    for (let before: { at: number; slot: string } | undefined; !prev; ) {
      const page = await this.store.listSlots({ pulse: p.id, limit: 20, before });
      prev = page.find((s) => s.slot !== slotId && s.goal !== undefined && s.trial !== true);
      const last = page.at(-1);
      if (!last || page.length < 20) break;
      before = { at: last.at, slot: last.slot };
    }
    const g = prev?.goal !== undefined ? await this.store.getGoal(prev.goal) : undefined;
    if (!g || g.state === "done" || g.state === "dropped") return undefined;
    const open = new Set(["ready", "claimed", "paused", "parked"]);
    const d = (await this.store.listSteps({ goal: g.id })).filter((s) => isDebrief(s.policy) && open.has(s.state)).sort((a, b) => cmp(a.id, b.id))[0];
    return d ? { goal: g.id, debrief: d.id } : undefined;
  }

  /**
   * RL-3/RL-15: the running goal of a pulse: the first open, non-trial goal of a `fired` slot other
   * than `exceptSlot`, in slot order, that has machine work (`overlapBusy`).
   */
  private async runningGoal(p: Pulse, exceptSlot: string): Promise<string | undefined> {
    for (const s of await this.store.listSlots({ pulse: p.id, state: "fired" })) {
      if (s.slot === exceptSlot || s.goal === undefined) continue;
      const g = await this.store.getGoal(s.goal);
      // RL-11: a trial goal never blocks a slot.
      if (!g || g.state === "done" || g.state === "dropped" || g.trial === true) continue;
      // Only machine work blocks: a goal parked on its owner (a debrief, an interactive step) does not.
      if (overlapBusy(await this.store.listSteps({ goal: g.id }), await this.runStepOf(g)) !== undefined) return g.id;
    }
    return undefined;
  }

  /** RL-15: an open goal (trial or not) with no machine work and no held step: it only waits on people. */
  private async waitingGoal(g: Goal): Promise<boolean> {
    if (g.state === "done" || g.state === "dropped") return false;
    const steps = await this.store.listSteps({ goal: g.id });
    if (steps.some((x) => x.state === "claimed" || x.state === "paused")) return false;
    return overlapBusy(steps, await this.runStepOf(g)) === undefined;
  }

  /** RL-15: the queued slots of a pulse other than `except` become `skipped` (reason overlap). */
  private async replaceQueued(p: Pulse, except: string | undefined, now: number, replacedBy: string | undefined): Promise<void> {
    for (const q of await this.store.listSlots({ pulse: p.id, state: "queued" })) {
      if (q.slot === except) continue;
      await this.store.saveSlot({ ...q, state: "skipped", reason: "overlap", decidedAt: now });
      await this.emit({
        type: "pulse.skipped",
        payload: { pulse: p.id, slot: q.slot, reason: "overlap", ...(q.running !== undefined ? { running: q.running } : {}), ...(replacedBy !== undefined ? { replacedBy } : {}) },
      });
    }
  }

  /**
   * RL-15 supersede (inside the pulse's transaction): every waiting goal of a fired slot of the pulse
   * other than `slotId` carries its undecided debrief items, sinks what it filed, and is dropped.
   */
  private async supersede(p: Pulse, slotId: string, now: number): Promise<{ goals: string[]; carry: Carry[] }> {
    const goals: string[] = [];
    const carry = new Map<string, { step: string; lineage: string; rows: Map<string, ItemRow> }>();
    for (const s of await this.store.listSlots({ pulse: p.id, state: "fired" })) {
      if (s.slot === slotId || s.goal === undefined) continue;
      const g = await this.store.getGoal(s.goal);
      if (!g || !(await this.waitingGoal(g))) continue;
      const steps = await this.store.listSteps({ goal: g.id });
      for (const d of steps) {
        if (!isDebrief(d.policy) || d.state === "done" || d.state === "skipped" || d.state === "dropped") continue;
        const set = await this.debriefSet(d, g, steps);
        if (!set.lineage) continue;
        const consumes: readonly ItemState[] = d.policy?.consumes ?? DEBRIEF_CONSUMES;
        // RL-51 REQ-SPL-12: a residual debrief carries its items with the step key of the split debrief.
        const stepKey = d.residual ? d.residual.of.slice(g.id.length + 1) : local(d);
        const key = `${stepKey}\n${set.lineage}`;
        const entry = carry.get(key) ?? { step: stepKey, lineage: set.lineage, rows: new Map<string, ItemRow>() };
        for (const fp of set.fps) {
          const row = await this.store.getItem(set.lineage, fp);
          if (row && consumes.includes(row.state)) entry.rows.set(fp, row);
        }
        carry.set(key, entry);
      }
      for (const x of steps) {
        if (!x.policy?.sink || x.state === "done" || x.state === "skipped" || x.state === "dropped" || x.state === "failed") continue;
        await this.runSink(g, x, steps, now);
      }
      await this.dropGoal(g.id, "superseded", now);
      await this.emit({ type: "pulse.superseded", goal: g.id, payload: { pulse: p.id, slot: slotId, goal: g.id, from: s.slot } });
      goals.push(g.id);
    }
    const out: Carry[] = [];
    for (const e of carry.values()) {
      const fps = carryFps([...e.rows.values()]);
      if (fps.length) out.push({ step: e.step, lineage: e.lineage, fps });
    }
    return { goals, carry: out };
  }

  /**
   * RL-15: the SLA debriefs (debriefs with `sla` in open, non-trial goals) that are breached at `now`,
   * with the assignee and the escalation user (the pulse owner, else the goal owner).
   */
  private async overdueDebriefs(goals: readonly Goal[], now: number): Promise<{ goal: Goal; step: Step; sla: NonNullable<ReturnType<typeof slaState>>; assignee: string; owner: string }[]> {
    const out: { goal: Goal; step: Step; sla: NonNullable<ReturnType<typeof slaState>>; assignee: string; owner: string }[] = [];
    const byGoal = new Map(goals.map((g) => [g.id, g] as const));
    for (const state of ["ready", "claimed", "paused"] as const) {
      for (const st of await this.store.listSteps({ state })) {
        if (!isDebrief(st.policy) || st.policy?.sla === undefined) continue;
        const goal = byGoal.get(st.goal) ?? (await this.store.getGoal(st.goal));
        if (!goal || goal.state === "done" || goal.state === "dropped" || goal.trial === true) continue;
        const steps = await this.store.listSteps({ goal: goal.id });
        const sla = slaState(st, new Map(steps.map((x) => [x.id, x] as const)), await this.store.listPlans(goal.id), now);
        if (!sla?.breached) continue;
        out.push({ goal, step: st, sla, assignee: debriefAssignee(st.policy, goal.ownerId), owner: await this.escalationUser(goal) });
      }
    }
    return out;
  }

  /** RL-15: who an overdue debrief escalates to: its goal's pulse owner, else the goal owner. */
  private async escalationUser(goal: Goal): Promise<string> {
    const pulse = goal.refs?.pulse !== undefined ? await this.store.getPulse(goal.refs.pulse) : undefined;
    return pulse?.owner ?? goal.ownerId;
  }

  /** RL-15 tick: `debrief.overdue` once per cycle and level, and the auto-accept of ready debriefs. */
  private async debriefSlaTick(now: number): Promise<void> {
    const ids: string[] = [];
    for (const state of ["ready", "claimed", "paused"] as const) {
      for (const st of await this.store.listSteps({ state })) if (isDebrief(st.policy) && st.policy?.sla !== undefined) ids.push(st.id);
    }
    for (const id of ids) {
      try {
        await this.goalTx(async () => {
          const step = await this.store.getStep(id);
          if (!step || !isDebrief(step.policy) || step.policy?.sla === undefined) return;
          const goal = await this.store.getGoal(step.goal);
          if (!goal || goal.state === "done" || goal.state === "dropped" || goal.trial === true) return;
          const steps = await this.store.listSteps({ goal: goal.id });
          const sla = slaState(step, new Map(steps.map((x) => [x.id, x] as const)), await this.store.listPlans(goal.id), now);
          if (!sla) return;
          const prev = step.overdue;
          let next = prev?.since === sla.since ? { ...prev } : { since: sla.since };
          const round = (step.rounds?.length ?? 0) + 1;
          const assignee = debriefAssignee(step.policy, goal.ownerId);
          const owner = await this.escalationUser(goal);
          const base = { round, since: sla.since, slaMs: sla.slaMs };
          if (sla.breached && next.assigneeAt === undefined) {
            next = { ...next, assigneeAt: now };
            await this.emit({ type: "debrief.overdue", goal: goal.id, step: step.id, payload: { to: "assignee", user: assignee, ...base, dueAt: sla.dueAt } });
          }
          if (sla.escalated && next.ownerAt === undefined && owner !== assignee) {
            next = { ...next, ownerAt: now };
            await this.emit({ type: "debrief.overdue", goal: goal.id, step: step.id, payload: { to: "owner", user: owner, ...base, dueAt: sla.escalateAt } });
          }
          if (sla.breached && step.state === "ready" && step.policy.auto_accept?.length) {
            if ((await this.autoAccept(step, goal, steps, now)) > 0) next = { ...next, autoAt: now };
          }
          if (JSON.stringify(next) !== JSON.stringify(prev)) {
            const cur = (await this.store.getStep(id)) ?? step;
            await this.store.saveStepIf({ ...cur, overdue: next }, cur);
          }
        });
      } catch (e) {
        process.stderr.write(`hub tick failed: ${errorText(e)}\n`);
      }
    }
  }

  /**
   * RL-31 REQ-SKIP-2 to -5 (inside `goalTx`): a skip_on_fail stage becomes `skipped` (holder fields
   * cleared, an open offer withdrawn, `step.skipped` with `reason`), then the goal goes on as after a
   * done step: settle, ready and skipped events, sinks, the goal's completion and review supersede.
   * The save is conditional on `cur`; returns undefined when another write changed the step first.
   */
  private async skipStage(by: string | undefined, cur: Step, reason: "failed" | "parked" | "not_started" | "stalled" | "closed", summary: string, now: number, extra: Record<string, unknown> = {}): Promise<Step | undefined> {
    const goal = await this.goalOr404(cur.goal);
    const before = await this.store.listSteps({ goal: goal.id });
    const skipped: Step = { ...cur, state: "skipped", summary, updatedAt: now };
    for (const k of HOLDER_FIELDS) if (k !== "summary") delete skipped[k];
    const withdrawn = cur.offer?.state === "offered" ? cur.offer : undefined;
    if (withdrawn) skipped.offer = { ...withdrawn, state: "withdrawn", decidedAt: now };
    if (!(await this.store.saveStepIf(skipped, cur))) return undefined;
    if (withdrawn) await this.emit({ at: now, type: "step.offer_withdrawn", user: by, goal: goal.id, step: cur.id, payload: { machine: withdrawn.to.machine, reason: "step skipped" } });
    await this.emit({ at: now, type: "step.skipped", user: by, goal: goal.id, step: cur.id, payload: { reason, ...extra } });
    let all = before.map((s) => (s.id === cur.id ? skipped : s));
    const settled = await this.settleSteps(all, now);
    all = all.map((s) => settled.changed.find((x) => x.id === s.id) ?? s);
    const others = endOffersLeavingReady(before, settled.changed, now);
    await this.store.saveSteps(others.steps);
    await this.emitOffersEnded(by !== undefined ? { userId: by } : undefined, others.ended);
    const nowReady = settled.changed.filter((s) => s.state === "ready").map((s) => s.id);
    for (const id of nowReady) await this.emitReady(goal.id, id);
    await this.emitSkipped(goal.id, settled.skipped, now);
    await this.sinkAfter(goal, all, [cur.id, ...settled.skipped], now);
    if (HubService.goalComplete(goal, all) && goal.state !== "done") {
      const doneGoal: Goal = { ...goal, state: "done", updatedAt: now };
      await this.store.saveGoal(doneGoal);
      await this.markGoalDone(doneGoal, now);
    }
    await this.supersedeReviews(nowReady.filter((id) => before.find((x) => x.id === id)?.state === "blocked"), now);
    return skipped;
  }

  /**
   * RL-42 (inside `goalTx`): each ready debrief step whose lineage is in `written` (every ready debrief
   * when undefined) is closed when nothing is left to decide in it (`autoCloseDebrief`).
   */
  private async autoCloseDebriefs(written: ReadonlyMap<string, AutoCloseCause>, now: number): Promise<void> {
    for (const seen of await this.store.listSteps({ state: "ready" })) {
      if (!isDebrief(seen.policy)) continue;
      const goal = await this.store.getGoal(seen.goal);
      if (!goal) continue;
      const steps = await this.store.listSteps({ goal: goal.id });
      const step = steps.find((x) => x.id === seen.id);
      if (!step) continue;
      const lineage = (await this.debriefSet(step, goal, steps)).lineage;
      const cause = lineage !== undefined ? written.get(lineage) : undefined;
      if (cause !== undefined) await this.autoCloseDebrief(goal, step, steps, cause, now);
    }
  }

  /** RL-42 REQ-DAC-5: once per process, in its first tick as leader: every ready debrief, one transaction each. */
  private async debriefBackfill(now: number): Promise<void> {
    if (this.debriefBackfilled) return;
    const ready = await this.store.listSteps({ state: "ready" });
    this.debriefBackfilled = true;
    for (const seen of ready) {
      if (!isDebrief(seen.policy)) continue;
      try {
        await this.goalTx(async () => {
          const step = await this.store.getStep(seen.id);
          const goal = step ? await this.store.getGoal(step.goal) : undefined;
          if (!step || !goal) return;
          const steps = await this.store.listSteps({ goal: goal.id });
          // RL-51 REQ-SPL-10: after RL-42's backfill of the same step, its split.
          if (!(await this.autoCloseDebrief(goal, step, steps, "backfill", now))) await this.splitDebrief(goal, step, steps, "backfill", now);
        });
      } catch (e) {
        process.stderr.write(`hub tick failed: ${errorText(e)}\n`);
      }
    }
  }

  /**
   * RL-42 REQ-DAC-1 to -3, -7, -8: a ready debrief of an open goal with at least one debrief item, no
   * item left to decide (its debrief data's `items`, as `GET /v1/debriefs` counts them) and no item
   * decided in it is done, and its goal goes on as after a done step. Returns whether it closed it.
   */
  private async autoCloseDebrief(goal: Goal, cur: Step, before: readonly Step[], cause: AutoCloseCause, now: number): Promise<boolean> {
    if (cur.state !== "ready" || !isDebrief(cur.policy) || goal.state === "done" || goal.state === "dropped") return false;
    const set = await this.debriefSet(cur, goal, before);
    if (!set.lineage) return false;
    const rows = await this.rowsOf(set.lineage, set.fps);
    if (!rows.length) return false;
    if ((await this.debriefData(cur, goal, before)).items.length) return false;
    for (const row of rows) {
      const changed = (await this.store.itemHistory(set.lineage, row.fp)).filter((e) => e.to !== e.from).at(-1);
      if (changed?.step === cur.id) return false;
    }
    const n = rows.length;
    const summary = `auto-closed: no items left to decide (${n} decided elsewhere)`;
    const done: Step = { ...cur, state: "done", outcome: "done", summary, updatedAt: now };
    if (!(await this.store.saveStepIf(done, cur))) return false;
    await this.emit({ at: now, type: "step.done", goal: goal.id, step: cur.id, payload: { summary, by: "hub", reason: "auto-closed", decided: n, cause } });
    await this.store.addNote({ step: cur.id, user: goal.ownerId, text: `auto-closed by the hub: no items left to decide (${n} decided elsewhere; cause ${cause})`, at: now });
    await this.emit({ at: now, type: "step.noted", user: goal.ownerId, goal: goal.id, step: cur.id });
    await this.goOnAfterHubDone(goal, before, cur.id, before.map((s) => (s.id === cur.id ? done : s)), now);
    return true;
  }

  /**
   * RL-42 REQ-DAC-2 and RL-51 REQ-SPL-6: the goal of a debrief the hub closed (`closed`) goes on as
   * after a done step: settle, offers, ready and skipped events, sinks, goal done, supersede.
   */
  private async goOnAfterHubDone(goal: Goal, before: readonly Step[], closed: string, after: readonly Step[], now: number): Promise<void> {
    let all = [...after];
    const settled = await this.settleSteps(all, now);
    all = all.map((s) => settled.changed.find((x) => x.id === s.id) ?? s);
    const others = endOffersLeavingReady(before, settled.changed, now);
    await this.store.saveSteps(others.steps);
    await this.emitOffersEnded(undefined, others.ended);
    const nowReady = settled.changed.filter((s) => s.state === "ready").map((s) => s.id);
    for (const id of nowReady) await this.emitReady(goal.id, id);
    await this.emitSkipped(goal.id, settled.skipped, now);
    await this.sinkAfter(goal, all, [closed, ...settled.skipped], now);
    if (HubService.goalComplete(goal, all)) {
      const doneGoal: Goal = { ...goal, state: "done", updatedAt: now };
      await this.store.saveGoal(doneGoal);
      await this.markGoalDone(doneGoal, now);
    }
    await this.supersedeReviews(nowReady.filter((id) => before.find((x) => x.id === id)?.state === "blocked"), now);
  }

  /**
   * RL-51 REQ-SPL-10 (at the end of a `goalTx`): each debrief the transaction made ready or released
   * that is ready now: RL-42's rule first, then the split, with the cause of the trigger. A close or a
   * split can make another debrief ready; it is checked in the same loop.
   */
  private async debriefChecks(checks: TxChecks, now: number): Promise<void> {
    for (let pass = 0; checks.debriefs.size && pass < 50; pass++) {
      const todo = [...checks.debriefs];
      checks.debriefs.clear();
      for (const [id, cause] of todo) {
        const step = await this.store.getStep(id);
        if (!step || step.state !== "ready" || !isDebrief(step.policy)) continue;
        const goal = await this.store.getGoal(step.goal);
        if (!goal) continue;
        const steps = await this.store.listSteps({ goal: goal.id });
        const cur = steps.find((x) => x.id === id) ?? step;
        if (await this.autoCloseDebrief(goal, cur, steps, cause, now)) continue;
        await this.splitDebrief(goal, cur, steps, cause, now);
      }
    }
  }

  /**
   * RL-51 REQ-SPL-4 to -7, -11: a ready debrief of an open goal, with items left to decide, at least
   * one item decided by a decider stage and none decided in it, is split: it is done for the decided
   * part, and a residual debrief R (and a copy of each blocked step that waits for it, behind R) takes
   * the items left. Returns whether it split it. When a check fails, it writes nothing.
   */
  private async splitDebrief(goal: Goal, cur: Step, before: readonly Step[], cause: SplitCause, now: number): Promise<boolean> {
    if (cur.state !== "ready" || !isDebrief(cur.policy) || cur.residual || goal.state === "done" || goal.state === "dropped") return false;
    const set = await this.debriefSet(cur, goal, before);
    if (!set.lineage) return false;
    const lineage = set.lineage;
    const rows = await this.rowsOf(lineage, set.fps);
    if (!rows.length) return false;
    const left = (await this.debriefData(cur, goal, before)).items;
    // REQ-SPL-4: R holds at most 500 items; with more left, the debrief stays whole for its person.
    if (!left.length || left.length > SPLIT_MAX_LEFT) return false;
    const deciders = deciderStages(cur, before);
    if (!deciders.size) return false;
    // An item that is still left to decide here (a debrief that consumes `accepted`) is not counted as decided.
    const leftFps = new Set(left.map((i) => i.fp));
    let byDecider = 0;
    for (const row of rows) {
      const changed = (await this.store.itemHistory(lineage, row.fp)).filter((e) => e.to !== e.from).at(-1);
      // RL-42 REQ-DAC-8: an item decided here leaves the debrief to its person.
      if (changed?.step === cur.id) return false;
      if (!leftFps.has(row.fp) && changed?.kind === "disposition" && changed.via === "stage" && deciders.has(changed.step)) byDecider++;
    }
    if (!byDecider) return false;
    // The residual tail: R, then a copy of each blocked step that waits for the debrief (taken before the settle).
    const byId = new Map(before.map((s) => [s.id, s] as const));
    const copied = before.filter((s) => s.state === "blocked" && s.id !== cur.id && dependsOn(s, cur.id, byId));
    for (const s of [cur, ...copied]) {
      if (local(s).length + "-rest".length > 40 || byId.has(`${s.id}-rest`)) return false;
    }
    // The escalated items: the newest review record of each decider stage; the later record wins.
    const esc = new Map<string, { reason: string; step: Step; at: number }>();
    for (const d of deciders.values()) {
      const r = await this.latestReview(d.id);
      if (!r) continue;
      for (const e of r.escalations ?? []) {
        const had = esc.get(e.fingerprint);
        if (!had || r.at > had.at) esc.set(e.fingerprint, { reason: e.reason, step: d, at: r.at });
      }
    }
    const fps = left.map((i) => i.fp);
    const m = left.length;
    const n = rows.length - m;
    const rId = `${cur.id}-rest`;
    const rLocal = local(cur) + "-rest";
    const summary = `split: ${n} decided, ${m} left to ${rLocal}`;
    const done: Step = { ...cur, state: "done", outcome: "done", summary, split: { residual: rId, decided: n, left: m, fps, at: now }, updatedAt: now };
    // REQ-SPL-11: the conditional save of the debrief is the first write.
    if (!(await this.store.saveStepIf(done, cur))) return false;
    const escalated = left.flatMap((i) => {
      const e = esc.get(i.fp);
      return e ? [{ fp: i.fp, reason: e.reason, step: e.step.id }] : [];
    });
    const lines = left.map((i) => {
      const e = esc.get(i.fp);
      return `- ${i.fp} [${i.severity}] ${i.title}: ${e ? `escalated by ${local(e.step)}: ${e.reason}` : "not decided"}`;
    });
    const policy = cur.policy ? Object.fromEntries(Object.entries(cur.policy).filter(([k]) => k !== "when")) : undefined;
    const residual: Step = {
      id: rId,
      goal: goal.id,
      planVersion: cur.planVersion,
      kind: cur.kind,
      repo: cur.repo,
      title: cutText(`${cur.title} (${m} left)`, 200),
      brief: cutText(`${cur.brief}\n\nResidual of ${cur.id}: the hub closed the decided part. Items left:\n${lines.join("\n")}`, 8000),
      deps: [...cur.deps],
      state: "ready",
      fixCycles: 0,
      ...(policy ? { policy: policy as StepPolicy } : {}),
      ...(cur.overdue ? { overdue: cur.overdue } : {}),
      residual: { of: cur.id, lineage, fps, ...(escalated.length ? { escalated } : {}) },
      updatedAt: now,
    };
    const toCopy = new Map<string, string>([[cur.id, rId], ...copied.map((s) => [s.id, `${s.id}-rest`] as const)]);
    const copies: Step[] = copied.map((s) => ({
      id: `${s.id}-rest`,
      goal: goal.id,
      planVersion: s.planVersion,
      kind: s.kind,
      repo: s.repo,
      title: s.title,
      brief: cutText(
        `${s.brief}\n\nResidual copy of ${s.id}: work only on the items of ${rId}. Where this brief names the step ${local(s)}, use ${local(s)}-rest; where it names another step that is copied, use that copy.`,
        8000,
      ),
      deps: s.deps.map((d) => toCopy.get(d) ?? d),
      state: "blocked",
      fixCycles: 0,
      ...(s.policy ? { policy: s.policy } : {}),
      residual: { of: cur.id, lineage, fps, copies: s.id },
      updatedAt: now,
    }));
    await this.store.saveSteps([residual, ...copies]);
    await this.emit({ at: now, type: "step.done", goal: goal.id, step: cur.id, payload: { summary, by: "hub", reason: "split", decided: n, left: m, residual: rId, cause } });
    const e = escalated.length;
    await this.store.addNote({ step: cur.id, user: goal.ownerId, text: `split by the hub: ${n} decided, ${m} left to ${rId} (${e} escalated, ${m - e} not decided; cause ${cause})`, at: now });
    await this.emit({ at: now, type: "step.noted", user: goal.ownerId, goal: goal.id, step: cur.id });
    await this.emit({ at: now, type: "debrief.split", goal: goal.id, step: cur.id, payload: { residual: rId, copies: copies.map((c) => c.id), decided: n, left: m, escalated: e, cause } });
    await this.emitReady(goal.id, rId);
    await this.goOnAfterHubDone(goal, before, cur.id, [...before.map((s) => (s.id === cur.id ? done : s)), residual, ...copies], now);
    return true;
  }

  /** RL-31 REQ-SKIP-4 tick: a skip_on_fail stage with start_within that waited ready, or stayed paused, that long is skipped. */
  private async stageSkipTick(now: number): Promise<void> {
    const ids: string[] = [];
    for (const state of ["ready", "paused"] as const) {
      for (const st of await this.store.listSteps({ state })) if (st.policy?.skip_on_fail && st.policy.start_within) ids.push(st.id);
    }
    for (const id of ids) {
      try {
        await this.goalTx(async () => {
          const step = await this.store.getStep(id);
          const w = step?.policy?.skip_on_fail && step.policy.start_within ? parseDurationSpec(step.policy.start_within) : undefined;
          if (!step || w === undefined) return;
          const goal = await this.store.getGoal(step.goal);
          if (!goal || goal.state === "done" || goal.state === "dropped") return;
          const within = step.policy?.start_within as string;
          if (step.state === "ready") {
            const steps = await this.store.listSteps({ goal: goal.id });
            const t = stageTimes(step, new Map(steps.map((x) => [x.id, x] as const)), await this.store.listPlans(goal.id), now);
            const from = t.cycleReadyAt ?? t.readyAt;
            if (from === undefined || now < from + w) return;
            await this.skipStage(undefined, step, "not_started", `skipped: not started within ${within}`, now);
          } else if (step.state === "paused") {
            if (step.pausedAt === undefined || now < step.pausedAt + w) return;
            await this.skipStage(undefined, step, "stalled", `skipped: paused for ${within}`, now);
          }
        });
      } catch (e) {
        process.stderr.write(`hub tick failed: ${errorText(e)}\n`);
      }
    }
  }

  /**
   * RL-15 auto-accept (inside `goalTx`): accept each debrief item that is `confirmed`, at a severity of
   * `auto_accept`, whose latest disposition is an agent's `confirmed`, and that this step never
   * auto-accepted before. Returns how many were accepted.
   */
  private async autoAccept(step: Step, goal: Goal, steps: readonly Step[], now: number): Promise<number> {
    const p = step.policy;
    const severities: readonly string[] = p?.auto_accept ?? [];
    const set = await this.debriefSet(step, goal, steps);
    if (!set.lineage) return 0;
    const lineage = set.lineage;
    const consumes: readonly ItemState[] = p?.consumes ?? DEBRIEF_CONSUMES;
    const rows = (await this.rowsOf(lineage, set.fps)).filter((r) => consumes.includes(r.state)).sort(byItemOrder);
    const round = (step.rounds?.length ?? 0) + 1;
    let n = 0;
    for (const row of rows) {
      if (row.state !== "confirmed" || !severities.includes(row.severity)) continue;
      const history = await this.store.itemHistory(lineage, row.fp);
      if (history.some((e) => e.kind === "disposition" && e.via === "auto-accept" && e.step === step.id)) continue;
      const last = history.filter((e) => e.kind === "disposition").at(-1);
      if (last?.kind !== "disposition" || last.disposition !== "confirmed" || last.decider.kind !== "agent") continue;
      // RL-31 REQ-OVR-7: never an item whose latest deciding entry is a person's overrule.
      const decided = history.filter(isDeciding).at(-1);
      if (decided?.kind === "disposition" && decided.via === "overrule") continue;
      const reason = `accepted after the debrief SLA (${p?.sla ?? ""}): confirmed by ${last.decider.key} at ${row.severity}`;
      await this.applyDisposition(lineage, row, { fingerprint: row.fp, disposition: "accepted", reason }, SLA_DECIDER, "auto-accept", { goal: goal.id, step: step.id, round, at: now });
      await this.store.addNote({ step: step.id, user: goal.ownerId, text: `auto-accept: accepted ${row.fp} "${row.title}": ${reason}`, at: now });
      await this.emit({ at: now, type: "step.noted", user: goal.ownerId, goal: goal.id, step: step.id });
      await this.emit({ at: now, type: "item.disposed", goal: goal.id, step: step.id, payload: { lineage, fp: row.fp, disposition: "accepted", from: row.state, decider: "agent", via: "auto-accept", round } });
      n++;
    }
    if (n > 0) await this.emit({ at: now, type: "debrief.auto_accepted", goal: goal.id, step: step.id, payload: { round, items: n } });
    return n;
  }

  /** RL-15 release (one transaction per slot): a queued slot fires once no goal of its pulse is running. */
  private async releaseQueued(now: number): Promise<void> {
    for (const seen of await this.store.listSlots({ state: "queued" })) {
      try {
        await this.goalTx(async () => {
          const s = await this.store.getSlot(seen.pulse, seen.slot);
          if (!s || s.state !== "queued") return;
          const p = await this.store.getPulse(s.pulse);
          if (!p || p.deletedAt !== undefined || p.overlap !== "queue") {
            const fake = p ?? ({ id: s.pulse } as Pulse);
            await this.replaceQueued(fake, undefined, now, undefined);
            return;
          }
          const owner = await this.store.getUser(p.owner);
          if (!owner || !owner.roles.some((r) => r === "member" || r === "approver" || r === "admin")) return;
          if (!p.enabled) return;
          if ((await this.runningGoal(p, s.slot)) !== undefined) return;
          // RL-24: a queued slot released while the fleet is paused is skipped (no goal).
          const paused = await this.store.getFleetPause();
          if (paused) {
            const { running: _r, ...rest } = s;
            await this.skipForPause(paused, { ...rest, state: "skipped", reason: "fleet_paused", decidedAt: now }, "save");
            return;
          }
          await this.slotGoal(p, s, now, { manual: s.manual === true, ...(s.by !== undefined ? { by: s.by } : {}), queued: true, from: now });
        });
      } catch (e) {
        process.stderr.write(`hub tick failed: ${errorText(e)}\n`);
      }
    }
  }

  /**
   * Fire one due pulse (inside its own `goalTx`): re-read it; pause it when its owner is no longer a
   * member; record `hub_down` slots; fire the latest due slot when within its window (or catch up);
   * then move `nextAt`. With `error` (the first transaction threw), the latest slot is recorded
   * `missed` with that error instead of firing.
   */
  private async firePulseTx(id: string, now: number, error?: string): Promise<void> {
    const p = await this.store.getPulse(id);
    if (!p || !p.enabled || p.deletedAt !== undefined || p.nextAt === undefined || p.nextAt > now) return;
    const owner = await this.store.getUser(p.owner);
    if (!owner || !owner.roles.some((r) => r === "member" || r === "approver" || r === "admin")) {
      const { nextAt: _n, ...rest } = p;
      const reason = `owner ${p.owner} is not a member`;
      await this.store.savePulse({ ...rest, enabled: false, pausedReason: reason, updatedAt: now });
      await this.emit({ type: "pulse.paused", payload: { pulse: p.id, reason } });
      return;
    }
    // RL-65 REQ-PS-5: the due slots at their shifted instants (`spreadMs` recorded when not 0).
    const pulses = await this.store.listPulses();
    const due = dueSpreadSlots(p, pulses, p.nextAt, now);
    const lastSlot = due.at(-1) as { at: number; spreadMs: number };
    const last = lastSlot.at;
    const spread = (ms: number) => (ms !== 0 ? { spreadMs: ms } : {});
    const inWindow = now - last < p.windowMs;
    const fires = inWindow || p.missed === "catch-up-once";
    const down = (fires ? due.slice(0, -1) : due).slice(-10);
    for (const d of down) {
      const t = d.at;
      const slot = new Date(t).toISOString();
      if (await this.store.addSlot({ pulse: p.id, slot, at: t, state: "missed", reason: "hub_down", ...spread(d.spreadMs), tried: [], decidedAt: now })) {
        await this.emit({ type: "pulse.missed", payload: { pulse: p.id, slot, reason: "hub_down", tried: 0 } });
      }
    }
    if (fires) {
      const slot = new Date(last).toISOString();
      if (error !== undefined) {
        const message = error.slice(0, 500);
        if (await this.store.addSlot({ pulse: p.id, slot, at: last, state: "missed", reason: "error", ...spread(lastSlot.spreadMs), error: message, tried: [], decidedAt: now })) {
          await this.emit({ type: "pulse.missed", payload: { pulse: p.id, slot, reason: "error", tried: 0, error: message } });
        }
      } else {
        // RL-24: while the fleet is paused the slot that would fire is skipped instead (no goal, no catch-up later).
        const paused = await this.store.getFleetPause();
        if (paused) await this.skipForPause(paused, { pulse: p.id, slot, at: last, state: "skipped", reason: "fleet_paused", ...spread(lastSlot.spreadMs), ...(inWindow ? {} : { catchUp: true as const }), tried: [], decidedAt: now }, "add");
        else await this.fireSlot(p, slot, last, now, { ...(inWindow ? {} : { catchUp: true }), spreadMs: lastSlot.spreadMs });
      }
    }
    const { nextAt: _old, ...rest } = p;
    const next = nextSpreadSlot(p, pulses, now);
    await this.store.savePulse({ ...rest, ...(next !== undefined ? { nextAt: next } : {}) });
  }

  /** Tick: fire every due pulse, each in its own transaction; a throw is recorded as an `error` slot. */
  private async fireDue(now: number): Promise<void> {
    for (const seen of await this.store.duePulses(now)) {
      try {
        await this.goalTx(() => this.firePulseTx(seen.id, now));
      } catch (e) {
        try {
          await this.goalTx(() => this.firePulseTx(seen.id, now, errorText(e)));
        } catch (e2) {
          process.stderr.write(`hub tick failed: ${errorText(e2)}\n`);
        }
      }
    }
  }

  /** Tick: advance every pending slot of a pulse that is not deleted, each in its own transaction. */
  private async advancePending(now: number): Promise<void> {
    for (const seen of await this.store.listSlots({ pending: true })) {
      try {
        await this.goalTx(async () => {
          const s = await this.store.getSlot(seen.pulse, seen.slot);
          if (!s || s.state !== "fired" || s.startedAt !== undefined) return;
          const p = await this.store.getPulse(s.pulse);
          if (!p || p.deletedAt !== undefined) return;
          await this.advanceSlot(s, p, now, { attempt: true });
        });
      } catch (e) {
        process.stderr.write(`hub tick failed: ${errorText(e)}\n`);
      }
    }
  }

  // ---------- roster (RL-5) ----------

  /**
   * A repo copy reported by machine `m` is visible to its user when `m` shares `me` or `all`, and to
   * everyone when it shares `all`; under `steps` (or no stored level) to nobody.
   */
  private static agentCopyVisible(viewer: Actor, m: MachineRow | undefined): boolean {
    return m?.share === "all" || (m?.share === "me" && m.userId === viewer.userId);
  }

  /** `POST /v1/catalog-sources` (admin): register a catalog source or change its folder/calibrator. */
  async saveCatalogSource(actor: Actor, body: CatalogSourceSave): Promise<{ view: CatalogSourceView; created: boolean }> {
    return await this.store.tx(async () => {
      await this.store.serialize();
      const now = this.now();
      const fromRemote = repoFromRemote(body.repo);
      let id: string;
      if (fromRemote && !fromRemote.id.startsWith("local/")) id = fromRemote.id;
      else {
        const lower = body.repo.toLowerCase().replace(/\.git$/, "");
        if (!/^[a-z0-9][a-z0-9.-]*(\/[a-z0-9._-]+)+$/.test(lower)) throw new HubError(422, "repo must be a repo id (host/path) or a remote URL");
        id = lower;
      }
      if (!/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9._-]+)+$/.test(id)) throw new HubError(422, `repo id ${id} cannot be used in an agent key`);
      if (id.length > CATALOG_REPO_MAX) throw new HubError(422, `repo id ${id} is over ${CATALOG_REPO_MAX} characters`);
      const segments = body.folder.split("/");
      if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(body.folder) || segments.some((s) => s === "." || s === "..")) {
        throw new HubError(422, "folder must be a relative path inside the repo");
      }
      const existing = await this.store.getCatalogSource(id);
      // A body without `calibrator` keeps the stored one.
      const view: CatalogSourceView = existing
        ? { ...existing, folder: body.folder, ...(body.calibrator !== undefined ? { calibrator: body.calibrator } : {}) }
        : {
            repo: id,
            name: id.slice(id.lastIndexOf("/") + 1),
            folder: body.folder,
            ...(body.calibrator !== undefined ? { calibrator: body.calibrator } : {}),
            createdBy: actor.userId,
            createdAt: now,
            count: 0,
          };
      await this.store.saveCatalogSource(view);
      await this.emit({ type: "catalog.saved", user: actor.userId, payload: { repo: id, folder: body.folder } });
      return { view, created: !existing };
    });
  }

  /** `GET /v1/catalog-sources`. */
  async listCatalogSources(): Promise<{ sources: CatalogSourceView[] }> {
    return { sources: await this.store.listCatalogSources() };
  }

  /** `POST /v1/catalog-sources/push`: the committed definitions of a source at one commit. */
  async pushCatalog(actor: Actor, body: CatalogPush): Promise<{ source: CatalogSourceView; added: number }> {
    if (!actor.machineId) throw new HubError(403, "a catalog push needs a device token");
    const machineId = actor.machineId;
    return await this.store.tx(async () => {
      // Reads the source and its definitions, then writes current flags and the source row.
      await this.store.serialize();
      const now = this.now();
      const src = await this.store.getCatalogSource(body.repo);
      if (!src) throw new HubError(404, `no catalog source ${body.repo}`);
      const machine = await this.store.getMachine(machineId);
      if (!(machine?.repos ?? []).some((r) => r.id === src.repo)) throw new HubError(403, `this machine does not report ${body.repo} in its repo inventory`);
      const seen = new Set<string>();
      const defs: { path: string; name: string; hash: string; text: string; front: AgentFront }[] = [];
      let total = 0;
      for (const d of body.defs) {
        const rest = d.path.startsWith(`${src.folder}/`) ? d.path.slice(src.folder.length + 1) : undefined;
        const name = rest !== undefined && !rest.includes("/") && rest.endsWith(".md") ? rest.slice(0, -3) : undefined;
        if (name === undefined || !AGENT_NAME_RE.test(name)) throw new HubError(422, `catalog push: ${d.path} is not ${src.folder}/<name>.md`);
        if (seen.has(d.path)) throw new HubError(422, `catalog push: ${d.path} appears twice`);
        seen.add(d.path);
        total += d.text.length;
        defs.push({ path: d.path, name, hash: agentFileHash(d.text), text: d.text, front: agentFront(d.text) });
      }
      if (total > 8_000_000) throw new HubError(422, `catalog push: texts total ${total} characters, over 8000000`);
      const { added } = await this.store.putCatalogDefs(src.repo, body.commit, defs, actor.userId, now);
      const source: CatalogSourceView = {
        ...src,
        commit: body.commit,
        digest: catalogDigest(defs),
        count: defs.length,
        pushedAt: now,
        pushedBy: actor.userId,
      };
      await this.store.saveCatalogSource(source);
      await this.emit({ type: "catalog.pushed", user: actor.userId, payload: { repo: src.repo, commit: body.commit, added, count: defs.length } });
      return { source, added };
    });
  }

  /** Resolve a roster key to one catalog definition (never throws). */
  private async resolveRoster(key: string): Promise<{ ok: true; def: CatalogDefView } | { ok: false; status: number; error: string }> {
    const k = parseRosterKey(key);
    if (!k) return { ok: false, status: 400, error: ROSTER_KEY_RULE };
    const sources = await this.store.listCatalogSources();
    let src = sources.find((s) => s.repo === k.source);
    if (!src) {
      const matches = sources.filter((s) => repoMatches({ id: s.repo, name: s.name }, k.source));
      if (matches.length === 0) return { ok: false, status: 404, error: `no catalog source matches ${k.source}` };
      if (matches.length > 1) return { ok: false, status: 409, error: `${k.source} matches ${matches.length} catalog sources: ${matches.map((s) => s.repo).join(", ")}` };
      src = matches[0]!;
    }
    if (k.ref === undefined) {
      const def = (await this.store.listCatalogDefs({ repo: src.repo, name: k.name, current: true }))[0];
      if (!def) return { ok: false, status: 404, error: `no agent ${k.name} in catalog source ${src.repo}` };
      return { ok: true, def };
    }
    const ref = k.ref;
    const ckey = canonicalKey(src.repo, k.name);
    const found = (await this.store.listCatalogDefs({ repo: src.repo, name: k.name })).filter((d) => d.hash.startsWith(ref) || d.commits.some((c) => c.startsWith(ref)));
    if (found.length === 0) return { ok: false, status: 404, error: `no definition of ${ckey} matches @${ref}` };
    const hashes = new Set(found.map((d) => d.hash));
    if (hashes.size > 1) return { ok: false, status: 409, error: `@${ref} matches ${hashes.size} definitions of ${ckey}; give more characters` };
    const def = found[0]!;
    const commit = [...def.commits].reverse().find((c) => c.startsWith(ref)) ?? def.commits.at(-1) ?? def.commit;
    return { ok: true, def: { ...def, commit } };
  }

  /** `GET /v1/agents/resolve`. */
  async resolveAgent(key: string | undefined): Promise<CatalogDefView> {
    if (key === undefined || key === "") throw new HubError(400, ROSTER_KEY_RULE);
    return await this.store.tx(async () => {
      const r = await this.resolveRoster(key);
      if (!r.ok) throw new HubError(r.status, r.error);
      return r.def;
    });
  }

  /**
   * Pin the roster keys (`agent` with `/`) of steps to catalog definitions (R-6): entries of
   * `existing` are kept; each other key is resolved once. Problems name every step using a key that
   * does not resolve.
   */
  private async pinAgents(
    steps: readonly { id: string; agent?: string | undefined; policy?: { agent?: string | undefined } | undefined }[],
    existing: Record<string, AgentDef> = {},
  ): Promise<{ agents: Record<string, AgentDef>; problems: string[] }> {
    const agents: Record<string, AgentDef> = { ...existing };
    const problems: string[] = [];
    const users = new Map<string, string[]>();
    for (const s of steps) {
      const a = s.agent ?? s.policy?.agent;
      if (a === undefined || !a.includes("/")) continue;
      users.set(a, [...(users.get(a) ?? []), s.id]);
    }
    for (const [key, ids] of users) {
      if (agents[key]) continue;
      const r = await this.resolveRoster(key);
      if (r.ok) agents[key] = { key: r.def.key, source: r.def.source, name: r.def.name, hash: r.def.hash, commit: r.def.commit };
      else for (const id of ids) problems.push(`step "${id}": ${r.error}`);
    }
    return { agents, problems };
  }

  /** `GET /v1/agents`: the roster as the caller sees it. */
  async agentsView(viewer: Actor, name?: string): Promise<AgentsView> {
    return await this.store.tx(async () => {
      const machines = new Map((await this.store.listMachines()).map((m) => [m.id, m]));
      const sources = await this.store.listCatalogSources();
      const sourceName = new Map(sources.map((s) => [s.repo, s.name]));
      const current = await this.store.listCatalogDefs({ current: true, ...(name !== undefined ? { name } : {}) });
      const currentOf = new Map(current.map((d) => [`${d.source}\n${d.name}`, d]));
      type Entry = { copy: AgentCopy; front: AgentFront; name: string; machines: Set<string> };
      // RL-7: `invalid` (front matter that is not valid YAML) is carried like the other fields.
      const frontOf = ({ description, model, tools, rules, invalid }: AgentFront): AgentFront => ({
        ...(description !== undefined ? { description } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(tools !== undefined ? { tools } : {}),
        ...(rules !== undefined ? { rules } : {}),
        ...(invalid !== undefined ? { invalid } : {}),
      });
      const merged = new Map<string, Entry>();
      for (const row of await this.store.listRepoAgents(name !== undefined ? { name } : {})) {
        const m = machines.get(row.machine);
        if (!HubService.agentCopyVisible(viewer, m)) continue;
        const mk = `${row.repo}\n${row.path}\n${row.hash}\n${JSON.stringify(row.pin ?? null)}`;
        const e = merged.get(mk);
        if (e) {
          e.machines.add(row.machine);
          e.copy.machines = e.machines.size;
          e.copy.seenAt = Math.max(e.copy.seenAt, row.at);
          continue;
        }
        const repoName = m?.repos?.find((r) => r.id === row.repo)?.name ?? row.repo.slice(row.repo.lastIndexOf("/") + 1);
        const pin = row.pin;
        const cur = pin ? currentOf.get(`${pin.source}\n${row.name}`) : undefined;
        merged.set(mk, {
          name: row.name,
          machines: new Set([row.machine]),
          front: frontOf(row),
          copy: {
            key: canonicalKey(row.repo, row.name),
            repo: { id: row.repo, name: repoName },
            origin: "repo",
            kind: row.kind,
            path: row.path,
            hash: row.hash,
            machines: 1,
            ...(pin ? { pin } : {}),
            pinned: pin !== undefined,
            behind: pin !== undefined && cur !== undefined && cur.hash !== pin.hash,
            modified: pin !== undefined && row.hash !== pin.hash,
            seenAt: row.at,
          },
        });
      }
      const entries: Entry[] = [...merged.values()];
      for (const d of current) {
        entries.push({
          name: d.name,
          machines: new Set(),
          front: frontOf(d),
          copy: {
            key: d.key,
            repo: { id: d.source, name: sourceName.get(d.source) ?? d.source.slice(d.source.lastIndexOf("/") + 1) },
            origin: "catalog",
            kind: "claude",
            path: d.path,
            hash: d.hash,
            commit: d.commit,
            pinned: false,
            behind: false,
            modified: false,
            seenAt: d.pushedAt,
          },
        });
      }
      const copyOrder = (a: Entry, b: Entry): number =>
        (a.copy.origin === b.copy.origin ? 0 : a.copy.origin === "catalog" ? -1 : 1) || cmp(a.copy.key, b.copy.key) || cmp(a.copy.kind, b.copy.kind) || cmp(a.copy.repo.id, b.copy.repo.id) || cmp(a.copy.path, b.copy.path);
      const byName = new Map<string, Entry[]>();
      for (const e of entries) byName.set(e.name, [...(byName.get(e.name) ?? []), e]);
      const groups: AgentGroup[] = [];
      for (const [agentName, list] of byName) {
        const byHash = new Map<string, Entry[]>();
        for (const e of list.sort(copyOrder)) byHash.set(e.copy.hash, [...(byHash.get(e.copy.hash) ?? []), e]);
        const versions: AgentVersion[] = [...byHash.entries()]
          .map(([hash, es]) => ({ ...es[0]!.front, hash, copies: es.map((e) => e.copy) }))
          .sort((a, b) => b.copies.length - a.copies.length || cmp(a.hash, b.hash));
        const copies = versions.flatMap((v) => v.copies);
        groups.push({
          name: agentName,
          versions,
          diverged: versions.length > 1,
          pinned: copies.some((c) => c.pinned),
          behind: copies.some((c) => c.behind),
          modified: copies.some((c) => c.modified),
          invalid: versions.some((v) => v.invalid !== undefined),
        });
      }
      groups.sort((a, b) => cmp(a.name, b.name));
      return { agents: groups, sources };
    });
  }

  // ---------- time rules (plan §3.4) ----------

  /** Set when the hub is shutting down, so `/readyz` takes it out of the load balancer first. */
  draining = false;

  /**
   * Readiness (`GET /readyz`): the database answers within `timeoutMs` and its schema is at least
   * the one this mesh migrates to. Liveness (`/healthz`) asks nothing of the database.
   */
  async ready(timeoutMs = 3_000): Promise<{ ok: boolean; schema?: number; error?: string }> {
    if (this.draining) return { ok: false, error: "shutting down" };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, fail) => {
      timer = setTimeout(() => fail(new Error(`database did not answer within ${timeoutMs} ms`)), timeoutMs);
    });
    try {
      const schema = await Promise.race([this.store.schemaVersion(), timeout]);
      const want = HubStore.SCHEMA_VERSION;
      // Releases only add to the schema, so a newer one (a rolling upgrade has begun) still serves this
      // release; an older one means migrations have not run.
      return schema >= want ? { ok: true, schema } : { ok: false, schema, error: `schema version ${schema}, this hub needs ${want}` };
    } catch (e) {
      return { ok: false, error: `database unreachable: ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      clearTimeout(timer);
    }
  }

  private lastPrune = 0;
  /** RL-42: the item writes of the current `goalTx`, by lineage. */
  private readonly itemWrites = new AsyncLocalStorage<TxChecks>();
  /** RL-42: whether this process ran the debrief auto-close backfill (its first tick as leader). */
  private debriefBackfilled = false;
  /** RL-1: when artifact content was last pruned (undefined: not since start). */
  private lastArtifactPrune: number | undefined;
  /** RL-54: when run activity was last pruned (undefined: not since start). */
  private lastRunActivityPrune: number | undefined;

  /** RL-1: drop the content of artifacts of done/dropped goals older than `retentionDays`. */
  private async pruneArtifactContent(now: number): Promise<number> {
    const days = this.config.artifacts.retentionDays;
    if (days <= 0) return 0;
    const goals = (await this.store.listGoals()).filter((g) => g.state === "done" || g.state === "dropped").map((g) => g.id);
    return await this.store.pruneArtifacts(goals, now - days * 86_400_000, now);
  }

  async tick(): Promise<void> {
    const now = this.now();
    // RL-25: resolved alert episodes are forgotten a week after they resolved.
    await this.store.pruneAlertEpisodes(now - ALERT_KEEP_MS);
    if (this.lastArtifactPrune === undefined || now - this.lastArtifactPrune >= 6 * 3_600_000) {
      this.lastArtifactPrune = now;
      await this.pruneArtifactContent(now);
    }
    if (this.lastRunActivityPrune === undefined || now - this.lastRunActivityPrune >= 6 * 3_600_000) {
      this.lastRunActivityPrune = now;
      const days = this.config.runActivity.retentionDays;
      await this.store.pruneRunActivity(now - days * DAY_MS, now - (days + 1) * DAY_MS);
    }
    if (now - this.lastPrune > 6 * 3_600_000) {
      this.lastPrune = now;
      const n = await this.pruneEvents();
      if (n) await this.emit({ type: "hub.events_pruned", payload: { count: n, days: this.config.eventsRetentionDays } });
    }
    await this.goalTx(async () => {
      for (const s of await this.store.listSteps({ state: "claimed" })) {
        const hs = s.holderSid ? await this.store.getSession(s.holderSid) : undefined;
        const machine = s.holderMachine ? await this.store.getMachine(s.holderMachine) : undefined;
        // RL-1: a headless step's run session ends when the run does; the daemon closes the step.
        // RL-21: also a step run headless by the assign (run-held).
        const ended =
          !(await this.runHeld(s, hs)) && hs?.session.state === "ended" && hs.session.endedReason !== "clear" && now - (hs.session.endedAt ?? 0) > this.config.thresholds.pauseGraceMs;
        const offline = machine !== undefined && now - machine.lastSeen > this.config.thresholds.machineOfflineMs;
        // Conditional: if another replica's tick (a leadership handover) or a request changed the
        // step since it was read, this tick leaves it alone. So running tick twice pauses once.
        if ((ended || offline) && (await this.store.saveStepIf(pause(s, now), s))) {
          await this.emit({ type: "step.paused", goal: s.goal, step: s.id, payload: { reason: ended ? "holder session ended" : "holder machine offline" } });
        }
      }
      // MM-3: open offers not accepted in time expire; the step is ready for anyone again.
      const expiry = this.config.thresholds.offerExpiryMs;
      for (const s of await this.store.listSteps({ state: "ready" })) {
        const o = s.offer;
        if (o?.state !== "offered" || now - o.at < expiry) continue;
        const next: Step = { ...s, offer: { ...o, state: "expired", decidedAt: now } };
        if (!(await this.store.saveStepIf(next, s))) continue;
        await this.emit({ type: "step.offer_expired", goal: s.goal, step: s.id, payload: { machine: o.to.machine } });
        const name = await this.machineNameOf(o.to.machine);
        await this.reportBack(s, o, "offer_expired", `MESH: the offer of ${s.id} "${s.title}" to ${name} expired (not accepted within ${Math.round(expiry / 60_000)} min). It is ready again.`);
      }
    });
    // RL-42: empty debriefs left by an older hub, once per process.
    await this.debriefBackfill(now);
    // RL-15: debrief SLAs.
    await this.debriefSlaTick(now);
    // RL-31: skip_on_fail stages that did not start or stayed paused too long.
    await this.stageSkipTick(now);
    // RL-65: usage holds that ended, before the pulse slots are advanced.
    await this.usageHoldTick(now);
    // RL-3: end or retry pending pulse slots first, then fire due pulses. RL-15: queued slots in between.
    await this.advancePending(now);
    await this.releaseQueued(now);
    await this.fireDue(now);
  }

  // ---------- fleet pause (RL-24) ----------

  /** This replica's copy of the fleet pause, for the probes only (enforcement reads the store). */
  private pauseCache: FleetPause | null = null;

  /** RL-24: the fleet pause as `/healthz` shows it (no database read). */
  pausedView(): FleetPause | null {
    return this.pauseCache;
  }

  /** RL-24: re-read the fleet pause into this replica's copy (one primary-key read). */
  async refreshPause(): Promise<void> {
    this.pauseCache = HubService.pauseOf(await this.store.getFleetPause());
  }

  private static pauseOf(row: FleetPauseRow | undefined): FleetPause | null {
    if (!row) return null;
    const { held: _h, skipped: _s, missed: _m, ...pause } = row;
    return pause;
  }

  private static refuseNotAdmin(actor: Actor): void {
    if (!actor.roles.includes("admin")) throw refuse(403, "not-admin", "fleet pause and resume are for admins");
  }

  /** RL-24: the refusal of an offer, accept or fire while the fleet is paused. */
  private static fleetPaused(row: FleetPauseRow): HubError {
    return refuse(409, "fleet-paused", `the fleet is paused since ${new Date(row.since).toISOString()} by ${row.by}: ${row.reason}; an admin resumes it (mesh fleet resume)`);
  }

  /** RL-24 (inside `goalTx`): while the fleet is paused, add these steps to its held list; false when not paused. */
  private async holdForPause(ids: readonly string[]): Promise<boolean> {
    const row = await this.store.getFleetPause();
    if (!row) return false;
    const held = [...row.held];
    for (const id of ids) if (!held.includes(id)) held.push(id);
    if (held.length !== row.held.length) await this.store.setFleetPause({ ...row, held }, this.now());
    return true;
  }

  /** RL-24 (inside `goalTx`): count a slot recorded skipped or missed for the pause. */
  private async countForPause(row: FleetPauseRow, field: "skipped" | "missed"): Promise<void> {
    await this.store.setFleetPause({ ...row, [field]: row[field] + 1 }, this.now());
  }

  /** RL-24 (inside `goalTx`): record a slot skipped for the pause (a new row, or a queued one saved), count it and emit `pulse.skipped`. */
  private async skipForPause(row: FleetPauseRow, slot: PulseSlot, how: "add" | "save"): Promise<void> {
    if (how === "add") {
      if (!(await this.store.addSlot(slot))) return;
    } else {
      await this.store.saveSlot(slot);
    }
    await this.countForPause(row, "skipped");
    await this.emit({ type: "pulse.skipped", payload: { pulse: slot.pulse, slot: slot.slot, reason: "fleet_paused" } });
  }

  /**
   * RL-24 `POST /v1/fleet/pause`: store the pause and withdraw every open headless offer (each step
   * is held for the resume). A withdrawn run step offer of a pending pulse slot loses its undecided
   * try, so that machine stays a candidate after the resume.
   */
  async pauseFleet(actor: Actor, req: FleetPauseRequest): Promise<FleetState> {
    HubService.refuseNotAdmin(actor);
    return await this.goalTx(async () => {
      const cur = await this.store.getFleetPause();
      if (cur) throw refuse(409, "fleet-already-paused", `the fleet is already paused since ${new Date(cur.since).toISOString()} by ${cur.by}: ${cur.reason}`);
      const now = this.now();
      const row: FleetPauseRow = { since: now, by: actor.userId, ...viaOf(actor), reason: req.reason, held: [], skipped: 0, missed: 0 };
      for (const s of await this.store.listSteps({ state: "ready" })) {
        const o = s.offer;
        if (o?.state !== "offered" || (o.mode !== "headless" && s.policy?.mode !== "headless")) continue;
        const slot = await this.pendingSlotOf(await this.store.getGoal(s.goal), s);
        await this.withdrawOffer(actor, s, "fleet paused");
        if (!row.held.includes(s.id)) row.held.push(s.id);
        const last = slot?.tried.at(-1);
        if (slot && last && last.outcome === undefined && last.machine === o.to.machine) await this.store.saveSlot({ ...slot, tried: slot.tried.slice(0, -1) });
      }
      await this.store.setFleetPause(row, now);
      await this.emit({ type: "fleet.paused", user: actor.userId, payload: { reason: req.reason, withdrawn: row.held.length, ...viaOf(actor) } });
      const view = HubService.pauseOf(row);
      this.store.afterCommit(() => {
        this.pauseCache = view;
      });
      return { paused: view, withdrawn: row.held.length };
    });
  }

  /**
   * RL-24 `POST /v1/fleet/resume`: clear the pause and offer again, by stick, the steps it held back
   * (not a pulse goal's run step: the slot's next attempt offers it). Nothing is fired.
   */
  async resumeFleet(actor: Actor, req: FleetResumeRequest): Promise<FleetState> {
    HubService.refuseNotAdmin(actor);
    await this.goalTx(async () => {
      const row = await this.store.getFleetPause();
      if (!row) throw refuse(409, "fleet-not-paused", "the fleet is not paused");
      await this.store.setFleetPause(undefined, this.now());
      for (const id of row.held) {
        const s = await this.store.getStep(id);
        const goal = s ? await this.store.getGoal(s.goal) : undefined;
        if (!s || !goal?.stick || goal.state === "done" || goal.state === "dropped") continue;
        if (goal.refs?.pulse !== undefined && (await this.runStepOf(goal)) === s.id) continue;
        await this.stickOffer(goal, s);
      }
      await this.emit({
        type: "fleet.resumed",
        user: actor.userId,
        payload: { pausedAt: row.since, pausedBy: row.by, skipped: row.skipped, missed: row.missed, ...(req.reason ? { reason: req.reason } : {}), ...viaOf(actor) },
      });
      this.store.afterCommit(() => {
        this.pauseCache = null;
      });
    });
    return { paused: null };
  }

  /** Mint a service token: the event feed, plus the member routes its scopes name. */
  async serviceToken(name: string, scopes: ServiceScope[] = []): Promise<string> {
    const user = await this.store.upsertIdentity({ provider: "service", subject: name, name, groups: ["service"] }, this.now());
    await this.store.setUserRoles(user.id, ["service"]);
    return (await this.tokens.issue("service", user.id, this.now(), { label: name, scopes })).token;
  }

  newEventId(): string {
    return randomUUID();
  }
}

/** Code-point order (ids and sids are ASCII), independent of the locale. */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A hub session as /v1/live and /v1/fleet list it. */
function liveSession(hs: HubSession): LiveSession {
  return {
    sid: hs.session.sid,
    machine: hs.machineId,
    user: hs.userId,
    repo: hs.session.repo?.name,
    name: hs.session.name,
    step: hs.session.step,
    state: hs.session.state,
    needs: hs.session.needs,
    autopilot: hs.session.autopilot,
    lastTurnAt: hs.session.lastTurnStartAt,
    ...(hs.session.labels?.length ? { labels: hs.session.labels } : {}),
  };
}

/** `hostnames`: machine id → hostname, for events about a machine (Live's activity). */
export function describeEvent(type: string, subject: string | undefined, payload: Record<string, unknown>, hostnames?: ReadonlyMap<string, string>): string {
  const s = subject ?? "";
  switch (type) {
    case "machine.named": {
      const host = hostnames?.get(String(payload.machine)) ?? String(payload.machine);
      return payload.nickname ? `named machine ${host} ${String(payload.nickname)}` : `cleared the name of machine ${host}`;
    }
    case "machine.aide_pinned": {
      const host = (m: unknown) => hostnames?.get(String(m)) ?? String(m);
      if (payload.cause === "release") return `released the aide pin of machine ${host(payload.from)}`;
      if (payload.cause === "take" && payload.from) return `moved the aide from machine ${host(payload.from)} to ${host(payload.machine)}`;
      return `pinned the aide to machine ${host(payload.machine)}`;
    }
    case "machine.labelled": {
      const host = hostnames?.get(String(payload.machine)) ?? String(payload.machine);
      const ls = (payload.labels as string[] | undefined) ?? [];
      return ls.length ? `labelled machine ${host} ${ls.join(", ")}` : `cleared the labels of machine ${host}`;
    }
    case "agents.reported": {
      const host = hostnames?.get(String(payload.machine)) ?? String(payload.machine);
      return `${host} reported ${String(payload.count)} agent(s)`;
    }
    case "catalog.saved":
      return `registered catalog source ${String(payload.repo)}`;
    case "catalog.pushed":
      return `${String(payload.repo)} pushed at ${String(payload.commit).slice(0, 7)}: ${String(payload.added)} new, ${String(payload.count)} current`;
    case "goal.created":
      return `created ${s} "${String(payload.title ?? "")}"`;
    case "goal.topics": {
      const add = (payload.added as string[] | undefined) ?? [];
      const rm = (payload.removed as string[] | undefined) ?? [];
      return [add.length ? `tagged ${s} ${add.join(", ")}` : "", rm.length ? `${add.length ? "and untagged" : `untagged ${s}`} ${rm.join(", ")}` : ""].filter(Boolean).join(" ");
    }
    case "topic.created":
      return `defined topic ${String(payload.topic)}`;
    case "topic.deleted":
      return `deleted topic ${String(payload.topic)}`;
    case "plan.proposed":
      return `proposed plan v${String(payload.version)} for ${s}`;
    case "plan.approved":
      return `approved plan v${String(payload.version)} for ${s}`;
    case "plan.revised":
      return `asked for changes to ${s}`;
    case "agent.finished":
      return `${String(payload.role ?? "agent")} finished ${String(payload.label ?? "")}`.trim();
    case "session.skill_used":
      return `used skill ${String(payload.skill ?? "")}`.trim();
    case "step.claimed":
      return `claimed ${s}`;
    case "step.offered":
      return `offered ${s} to ${hostnames?.get(String(payload.machine)) ?? String(payload.machine)}`;
    case "step.accepted":
      return `accepted ${s} on ${hostnames?.get(String(payload.machine)) ?? String(payload.machine)}`;
    case "step.declined":
      return `declined ${s} on ${hostnames?.get(String(payload.machine)) ?? String(payload.machine)}`;
    case "step.offer_expired":
      return `the offer of ${s} to ${hostnames?.get(String(payload.machine)) ?? String(payload.machine)} expired`;
    case "step.offer_withdrawn":
      return `withdrew the offer of ${s} to ${hostnames?.get(String(payload.machine)) ?? String(payload.machine)}`;
    case "step.done":
      return `finished ${s}`;
    case "step.failed":
      return `${s} failed`;
    case "step.reopened":
      if (payload.reason === "refiled") return `${s} reopened: its finding was filed again (fix cycle ${String(payload.fixCycles)})`;
      if (payload.reason === "reverted") return `${s} reopened: a dismissal was reverted (fix cycle ${String(payload.fixCycles)})`;
      if (payload.reason === "moved") return `${s} reopened: its finding was moved here (fix cycle ${String(payload.fixCycles)})`;
      return `${s} reopened (fix cycle ${String(payload.fixCycles)})`;
    case "step.taken_over":
      return `took over ${s} from ${String(payload.from)}`;
    case "step.paused":
      return `${s} paused: ${String(payload.reason)}`;
    case "goal.done":
      return `${s} is done`;
    case "goal.joined":
      return `joined ${s}`;
    case "goal.left":
      return `left ${s}`;
    case "goal.reopened":
      return `reopened ${s} (${String(payload.to)})`;
    case "goal.replan":
      return `asked to replan ${s.split(".")[0]}${payload.comment ? `: ${String(payload.comment)}` : ""}`;
    case "step.released":
      return `released ${s}`;
    case "step.noted":
      return `added a note to ${s}`;
    case "step.ready":
      return `${s} is ready`;
    case "step.dropped":
      if (payload.reason === "abandoned") return `${s} dropped: its goal was abandoned`;
      if (payload.reason === "missed") return `${s} dropped: its pulse slot was missed`;
      if (payload.reason === "person") return `${s} dropped: its goal was dropped`;
      if (payload.reason === "dismissed") return `${s} dropped: its finding was dismissed`;
      if (payload.reason === "deferred") return `${s} dropped: its finding was deferred`;
      if (payload.reason === "reverted") return `${s} dropped: its filing was reverted`;
      if (payload.reason === "moved") return `${s} moved to ${String(payload.to)}`;
      return `${s} dropped by a new plan`;
    case "goal.dropped":
      return `${s} dropped (${String(payload.reason)})`;
    // RL-9: clean-audit goals.
    case "goal.sunk": {
      const added = (payload.added as unknown[] | undefined)?.length ?? 0;
      const reopened = (payload.reopened as unknown[] | undefined)?.length ?? 0;
      return `${added + reopened} findings from ${String(payload.from)} (${reopened} reopened)`;
    }
    case "goal.sink_failed":
      return `sink of ${String(payload.from)} failed: ${String(payload.reason)}`;
    case "pulse.created":
      return `created pulse ${String(payload.pulse)} "${String(payload.title ?? "")}"`;
    case "pulse.updated":
      return `updated pulse ${String(payload.pulse)} (v${String(payload.version)})`;
    case "pulse.paused":
      return `paused pulse ${String(payload.pulse)}: ${String(payload.reason)}`;
    case "pulse.resumed":
      return `resumed pulse ${String(payload.pulse)}`;
    case "pulse.deleted":
      return `removed pulse ${String(payload.pulse)}`;
    case "pulse.fired":
      return `pulse ${String(payload.pulse)} fired ${String(payload.slot)}${s ? ` → ${s}` : ""}`;
    case "pulse.skipped":
      if (payload.reason === "debrief_open") return `pulse ${String(payload.pulse)} skipped ${String(payload.slot)} (debrief ${String(payload.debrief)} still open)`;
      return `pulse ${String(payload.pulse)} skipped ${String(payload.slot)} (${String(payload.running)} still running)`;
    case "pulse.missed":
      return `pulse ${String(payload.pulse)} missed ${String(payload.slot)} (${String(payload.reason)})`;
    case "pulse.abandoned":
      return `pulse ${String(payload.pulse)} abandoned ${s || String(payload.slot)}`;
    case "question.asked":
      return `asked a question on ${s}`;
    case "question.answered":
      return `answered a question on ${s}`;
    case "session.waiting":
      return `session on ${s} waits for ${String(payload.needs ?? "input")}`;
    case "session.nudged":
      return `autopilot nudged the session on ${s}`;
    case "session.escalated":
      return `${s} stalled after nudges`;
    case "run.started":
      return `started a headless run of ${s}${payload.profile ? ` (profile ${String(payload.profile)})` : ""}`;
    case "run.finished":
      return `headless run of ${s} ended (${String(payload.exit ?? "reported")})`;
    case "step.artifact":
      return `stored a ${String(payload.kind)} for ${s} (round ${String(payload.round)})`;
    case "profile.saved":
      return `saved profile ${String(payload.name)}`;
    // RL-2: counts, states and fps only (never item titles, evidence, proposals or reasons).
    case "review.recorded":
      return `recorded a review record for ${s} (round ${String(payload.round)}, ${String(payload.items)} item(s))`;
    case "item.disposed":
      return `${String(payload.disposition)} item ${String(payload.fp)} of ${s}`;
    // RL-31: a skip_on_fail stage that failed, parked, did not start or stayed paused.
    case "step.skipped":
      return payload.reason === "closed"
        ? `closed ${s} as overridden`
        : payload.reason === "failed"
        ? `skipped ${s}: the stage failed`
        : payload.reason === "parked"
          ? `skipped ${s}: the stage parked`
          : payload.reason === "not_started"
            ? `skipped ${s}: not started in time`
            : payload.reason === "stalled"
              ? `skipped ${s}: paused too long`
              : `skipped ${s} (nothing to consume)`;
    // RL-31: fp and states; key and hash12 only.
    case "item.overruled":
      return `overruled ${String(payload.fp)} of ${s}: ${String(payload.from)} → ${String(payload.to)}`;
    case "decider.suspended":
      return `suspended decider ${String(payload.key)} ${typeof payload.hash === "string" ? payload.hash.slice(0, 12) : "*"}`;
    case "decider.lifted":
      return `lifted the suspension of ${String(payload.key)} ${typeof payload.hash === "string" ? payload.hash.slice(0, 12) : "*"}`;
    // RL-29: an older open review ended into the newest one of its pulse and lineage.
    case "review.superseded":
      return `review ${s} superseded by ${String(payload.by)}`;
    // RL-4: ids only.
    case "item.reverted":
      return `reverted item ${String(payload.fp)} of ${s}`;
    // RL-10: fp and repo only.
    case "item.retargeted":
      return `retargeted item ${String(payload.fp)} to ${String(payload.to)}`;
    // RL-40: the fp only (never the evidence).
    case "item.resolved":
      return `resolved item ${String(payload.fp)}`;
    // RL-41: the fp only (never the reason).
    case "item.reopened":
      return `reopened item ${String(payload.fp)}`;
    case "step.read":
      return `read the pre-read of ${s}`;
    // RL-6: calibration (key, hash12 and counts only).
    case "calibration.opened":
      return `opened calibration of ${String(payload.key)}@${String(payload.hash ?? "").slice(0, 12)} (${String(payload.dismissals)} dismissals)`;
    case "calibration.done":
      return `calibration of ${String(payload.key)}@${String(payload.hash ?? "").slice(0, 12)} done: ${String(payload.outcome)}`;
    // RL-18: spot checks (key, hash12, sample number, fp and values only).
    case "spot-check.opened":
      return `opened spot check ${String(payload.sample)} of ${String(payload.key)}@${String(payload.hash ?? "").slice(0, 12)} (${String(payload.disposition)} ${String(payload.fp)})`;
    case "spot-check.advised":
      return `${String(payload.agent)} on spot check ${String(payload.sample)} of ${String(payload.key)}@${String(payload.hash ?? "").slice(0, 12)}: ${String(payload.verdict)}, left to a person`;
    case "spot-check.decided":
      return `spot check ${String(payload.sample)} of ${String(payload.key)}@${String(payload.hash ?? "").slice(0, 12)}: ${String(payload.verdict)}`;
    default:
      return `${type.replace(".", " ")} ${s}`.trim();
  }
}

/**
 * RL-14: the held rule (as `runs.ts` decides a run's step): `step` is claimed or paused, and its
 * holder is session `sid`, or it has no holder session and is held by `user` on `machine` (or on no
 * machine).
 */
export function heldBy(step: Step, sid: string, user: string, machine: string): boolean {
  if (step.state !== "claimed" && step.state !== "paused") return false;
  if (step.holderSid !== undefined) return step.holderSid === sid;
  return step.holderUser === user && (step.holderMachine === undefined || step.holderMachine === machine);
}

/** The message of a thrown value. */
function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** A topic name from a request: trimmed and lowercased, 400 when it isn't a valid name. */
function topicName(raw: string): string {
  const name = raw.trim().toLowerCase();
  const p = TopicName.safeParse(name);
  if (!p.success) throw new HubError(400, `bad topic "${raw}": ${p.error.issues[0]?.message ?? "invalid"}`);
  return name;
}

/** The sequence number of a goal id (`G<n>`); goals created later have higher numbers. */
function goalSeq(id: string): number {
  return Number(/^G(\d+)$/.exec(id)?.[1] ?? 0);
}

/** RL-12: the opaque cursor of a run card page: the position `(at, slot)` of the last card. */
const slotCursor = {
  encode: (k: { at: number; slot: string }): string => Buffer.from(JSON.stringify([k.at, k.slot]), "utf8").toString("base64url"),
  decode(s: string): { at: number; slot: string } | undefined {
    try {
      const v: unknown = JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
      if (!Array.isArray(v) || v.length !== 2) return undefined;
      const [at, slot] = v as unknown[];
      // Only values a slot can hold reach SQL (an `at` that is not a whole number fails on Postgres).
      if (typeof at !== "number" || !Number.isSafeInteger(at) || at < 0 || typeof slot !== "string" || !PulseSlotSchema.shape.slot.safeParse(slot).success) return undefined;
      return { at, slot };
    } catch {
      return undefined;
    }
  },
};

/** RL-12: per-request caches of the reads cards and health repeat (goals, items, history, cards). */
class CardCtx {
  private goals = new Map<string, Goal | undefined>();
  private itemRows = new Map<string, Map<string, ItemRow>>();
  private hist = new Map<string, { fp: string; entry: ItemHistoryEntry }[]>();
  cards = new Map<string, RunCard>();
  private clean: Goal[] | undefined;
  /** Clean-audit goals that are not dropped (as `cleanAuditGoals`), read once. */
  async cleanGoals(store: HubStore): Promise<Goal[]> {
    this.clean ??= (await store.listGoals()).filter((g) => g.sink !== undefined && g.state !== "dropped");
    return this.clean;
  }
  async goal(store: HubStore, id: string): Promise<Goal | undefined> {
    if (!this.goals.has(id)) this.goals.set(id, await store.getGoal(id));
    return this.goals.get(id);
  }
  async items(store: HubStore, lineage: string): Promise<Map<string, ItemRow>> {
    let m = this.itemRows.get(lineage);
    if (!m) {
      m = new Map((await store.listItems(lineage)).map((r) => [r.fp, r] as const));
      this.itemRows.set(lineage, m);
    }
    return m;
  }
  async history(store: HubStore, lineage: string): Promise<{ fp: string; entry: ItemHistoryEntry }[]> {
    let h = this.hist.get(lineage);
    if (!h) {
      h = await store.lineageHistory(lineage);
      this.hist.set(lineage, h);
    }
    return h;
  }
}

/** RL-12: one stage of a run card. */
function stageCard(step: Step, byId: ReadonlyMap<string, Step>, plans: readonly Plan[], now: number): StageCard {
  const rounds = step.rounds ?? [];
  const runs = rounds.filter((r) => r.telemetry);
  const newestRun = runs.at(-1)?.telemetry;
  const agent = newestRun?.agentKey ?? step.policy?.agent;
  const last = rounds.at(-1);
  let costUsd: number | undefined;
  for (const r of runs) if (r.telemetry?.costUsdEstimate !== undefined) costUsd = (costUsd ?? 0) + r.telemetry.costUsdEstimate;
  return {
    step: step.id,
    kind: step.kind,
    mode: step.policy?.mode ?? "interactive",
    state: step.state,
    ...(step.holderUser !== undefined && (step.state === "claimed" || step.state === "paused") ? { holder: step.holderUser } : {}),
    ...(agent !== undefined ? { agent } : {}),
    rounds: rounds.length,
    ...(last ? { outcome: last.outcome, finishedAt: last.finishedAt } : {}),
    ...stageTimes(step, byId, plans, now),
    runs: runs.length,
    durationMs: runs.reduce((n, r) => n + (r.telemetry?.durationMs ?? 0), 0),
    turns: runs.reduce((n, r) => n + (r.telemetry?.turns ?? 0), 0),
    ...(costUsd !== undefined ? { costUsd } : {}),
    ...(newestRun ? { exit: newestRun.exit } : {}),
    ...(last?.commit !== undefined ? { commit: last.commit } : {}),
  };
}

/** RL-12: a card's change against the previous complete run. */
function cardDelta(cur: RunCard, prev: RunCard): NonNullable<RunCard["delta"]> {
  return {
    slot: prev.slot,
    goal: prev.goal as string,
    durationMs: cur.totals.durationMs - prev.totals.durationMs,
    turns: cur.totals.turns - prev.totals.turns,
    ...(cur.totals.costUsd !== undefined && prev.totals.costUsd !== undefined ? { costUsd: cur.totals.costUsd - prev.totals.costUsd } : {}),
    raised: (cur.items?.raised ?? 0) - (prev.items?.raised ?? 0),
    new: (cur.fold?.new ?? 0) - (prev.fold?.new ?? 0),
    regression: (cur.fold?.regression ?? 0) - (prev.fold?.regression ?? 0),
  };
}

function emptyFindings(): PulseHealth["findings"] {
  return { open: { S1: 0, S2: 0, S3: 0, S4: 0 }, accepted: { S1: 0, S2: 0, S3: 0, S4: 0 } };
}

/** RL-18: `byPeople / total`, 4 decimals; absent at 0 decisions. */
function decisionShare(d: { total: number; byPeople: number }): { humanDecisionShare?: number } {
  return d.total > 0 ? { humanDecisionShare: Math.round((d.byPeople / d.total) * 10_000) / 10_000 } : {};
}

function perAccepted(costUsd: number | undefined, accepted: number): { costPerAcceptedUsd?: number } {
  return costUsd !== undefined && accepted > 0 ? { costPerAcceptedUsd: Math.round((costUsd / accepted) * 10_000) / 10_000 } : {};
}
