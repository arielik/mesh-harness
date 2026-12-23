import { z } from "zod";
import { DurationSpec, durationMs } from "./duration.ts";
import { Disposition, Fold, ItemState, Severity, StepWhen } from "./review.ts";
import { AGENT_NAME_RE, AGENT_NAME_RULE, AgentDef, parseRosterKey, ROSTER_KEY_RULE } from "./roster.ts";

/**
 * A topic is a label for goals ("dataplane", "performance"). People define topics, then tag goals
 * with them. Every goal is in the implicit topic `all`, which is never stored on a goal.
 */
export const ALL_TOPIC = "all";
export const TopicName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,39}$/, "a topic is 1-40 characters: lowercase letters, digits, '.', '_' or '-', starting with a letter or digit");
export const Topic = z.object({
  name: TopicName,
  description: z.string().max(200).optional(),
  createdBy: z.string(),
  createdAt: z.number(),
});
export type Topic = z.infer<typeof Topic>;

/** Normalise a list of topic names: trimmed, lowercased, without `all`, without repeats, sorted. */
export function normalizeTopics(names: readonly string[]): string[] {
  return [...new Set(names.map((n) => n.trim().toLowerCase()).filter((n) => n && n !== ALL_TOPIC))].sort();
}

/** True when the goal carries every topic in `want` (`all` and an empty list match every goal). */
export function goalHasTopics(goal: { topics?: readonly string[] | undefined }, want: readonly string[]): boolean {
  const have = new Set(goal.topics ?? []);
  return normalizeTopics(want).every((t) => have.has(t));
}

export const GoalState = z.enum(["backlog", "design", "awaiting_approval", "in_progress", "done", "dropped"]);
export type GoalState = z.infer<typeof GoalState>;

/** Generic step kinds (M4.5 adds spec, plan, verify, merge and gate). Roles are free text. */
export const StepKind = z.enum(["design", "spec", "plan", "implement", "test", "verify", "review", "merge", "gate", "docs"]);
export type StepKind = z.infer<typeof StepKind>;

/** `parked`: stopped by a rule (round cap, churn, stall, an unrouted failure); a person decides. */
export const StepState = z.enum(["blocked", "ready", "claimed", "paused", "done", "failed", "parked", "dropped", "skipped"]);
export type StepState = z.infer<typeof StepState>;

/** MM-3: the target of an offer or a goal's stick: a machine, and a session on it when named. */
export const OfferTarget = z.object({ machine: z.string(), sid: z.string().optional() });
export type OfferTarget = z.infer<typeof OfferTarget>;

/** MM-3: where a goal's later ready steps are offered (`mesh assign <G> --stick`). */
export const GoalStick = z.object({
  to: OfferTarget,
  by: z.string(),
  bySid: z.string().optional(),
  byMachine: z.string().optional(),
  at: z.number(),
});
export type GoalStick = z.infer<typeof GoalStick>;

/** RL-1: the name of a permission profile (built in or registered on the hub). */
export const ProfileName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9+._-]{0,39}$/, "a profile name is 1-40 characters: lowercase letters, digits, '+', '.', '_' or '-', starting with a letter or digit");
export type ProfileName = z.infer<typeof ProfileName>;

/** RL-1: the built-in profiles a registered profile extends. */
export const ProfileBase = z.enum(["read-only", "read-only+checks", "propose-via-branch"]);
export type ProfileBase = z.infer<typeof ProfileBase>;

/** RL-1: the Claude Code settings a profile compiles to. */
export const ProfileSettings = z.object({
  permissions: z.object({ allow: z.array(z.string()), deny: z.array(z.string()) }),
  /** The environment variables the run's process gets (absent when the profile sets none). */
  env: z.record(z.string(), z.string()).optional(),
});
export interface ProfileSettings {
  permissions: { allow: string[]; deny: string[] };
  env?: Record<string, string> | undefined;
}

/** RL-32: a branch a run may push: a plain branch name (no `refs/`, no `..`, `//`, `@{`, `.lock` or trailing `/` or `.`). */
export const PushBranch = z
  .string()
  .regex(/^(?!refs\/)(?!HEAD$)(?!.*\.\.)(?!.*\/\/)(?!.*\.lock$)[A-Za-z0-9][A-Za-z0-9._/-]{0,99}(?<![./])$/, "a push branch is a plain branch name (1-100 of A-Z, a-z, 0-9, '.', '_', '/', '-'; not refs/... or HEAD)");
/** RL-32: the most branches a profile's `push` names. */
export const PUSH_BRANCHES_MAX = 10;
/**
 * RL-32 (`run-push`): the branches a run under this profile may push (empty: the run's processes push
 * nothing), and the profile's creator, whose goals and machines alone run it when it names a branch.
 */
export const ProfilePush = z.object({ branches: z.array(PushBranch).max(PUSH_BRANCHES_MAX), owner: z.string() });
export type ProfilePush = z.infer<typeof ProfilePush>;

export const ProfileSnapshot = z.object({ name: ProfileName, base: ProfileBase, sha256: z.string(), settings: ProfileSettings, push: ProfilePush.optional() });
export type ProfileSnapshot = z.infer<typeof ProfileSnapshot>;

/** RL-6: one counted dismissal, as its item history entry names it. */
export const DismissalRef = z.object({
  lineage: z.string(),
  fp: z.string(),
  goal: z.string(),
  step: z.string(),
  round: z.number().int(),
  at: z.number(),
});
export type DismissalRef = z.infer<typeof DismissalRef>;

/** RL-6: what a calibration goal calibrates: the agent key and hash, the threshold, the dismissals it lists. */
export const GoalCalibration = z.object({
  key: z.string(),
  hash: z.string(),
  threshold: z.number().int().min(1),
  dismissals: z.array(DismissalRef),
  /** RL-18: counted disagreements (a person's `disagree` verdict on a spot-checked decision); present when non-empty. */
  disagreements: z.array(DismissalRef).optional(),
});
export type GoalCalibration = z.infer<typeof GoalCalibration>;

/** RL-18: a person's verdict on a spot-checked decision. */
export const SpotVerdict = z.object({
  verdict: z.enum(["agree", "disagree"]),
  reason: z.string(),
  answer: z.string(),
  /** With `disagree`: the decision the person would have taken. */
  expected: Disposition.optional(),
  by: z.string(),
  at: z.number(),
  /** RL-68: the agent that agreed, when a run of a `decides_for` step gave the verdict (absent: a person). */
  agent: z.object({ key: z.string(), hash: z.string().optional() }).optional(),
});
export type SpotVerdict = z.infer<typeof SpotVerdict>;

/** RL-68: another agent's view that a person still has to settle (it disagrees, or the item is S1). Never counted. */
export const SpotAdvice = SpotVerdict.omit({ answer: true, agent: true }).extend({
  agent: z.object({ key: z.string(), hash: z.string().optional() }),
  goal: z.string(),
  step: z.string(),
});
export type SpotAdvice = z.infer<typeof SpotAdvice>;

/** RL-18: one sampled agent decision (its history entry's ref, its value, why and when it was sampled). */
export const SpotSample = DismissalRef.extend({
  disposition: Disposition,
  why: z.enum(["rate", "minimum"]),
  sampledAt: z.number(),
  verdict: SpotVerdict.optional(),
  /** RL-68: the latest view of another agent on a sample that waits for a person. */
  advice: SpotAdvice.optional(),
});
export type SpotSample = z.infer<typeof SpotSample>;

/** RL-18: what a spot-check goal checks: the deciding agent key and hash and its samples. */
export const GoalSpotCheck = z.object({
  key: z.string(),
  hash: z.string(),
  samples: z.array(SpotSample).min(1).max(50),
});
export type GoalSpotCheck = z.infer<typeof GoalSpotCheck>;

export const Goal = z.object({
  id: z.string(),
  title: z.string(),
  ownerId: z.string(),
  state: GoalState,
  primaryRepo: z.string().optional(),
  /** Other repos the design may touch (`mesh run --design` adds them with --add-dir). */
  repos: z.array(z.string()).optional(),
  issueUrl: z.string().optional(),
  /** Goals this one redoes (rework after merge). */
  reworks: z.array(z.string()).optional(),
  /** Plan template the design should follow (name and text), from `mesh goal new --preset`. */
  preset: z.object({ name: z.string(), text: z.string() }).optional(),
  /** Ids the team's own process uses for this work, e.g. {spec: "SPEC-7", backlog: "ROW-42"}. */
  refs: z.record(z.string(), z.string()).optional(),
  /** Topics this goal is tagged with, sorted (`all` is implicit and never listed). */
  topics: z.array(z.string()).optional(),
  priority: z.number().int(),
  /** MM-3: later ready steps of this goal are offered to this target (`--stick`). */
  stick: GoalStick.optional(),
  /** RL-3: the profile snapshots this goal's offers use (goals made by a pulse or by ingest). */
  profiles: z.record(z.string(), ProfileSnapshot).optional(),
  /** RL-5: roster keys of its steps pinned to catalog definitions, keyed by the policy string. */
  agents: z.record(z.string(), AgentDef).optional(),
  /** RL-6: set only on calibration goals (opened by the hub when an agent hash reaches the threshold). */
  calibration: GoalCalibration.optional(),
  /** RL-18: set only on spot-check goals (opened by the hub when `spot_checks` samples an agent decision). */
  spotCheck: GoalSpotCheck.optional(),
  /** RL-9: set only on clean-audit goals (opened by the hub for a sink stage's repo and topic). */
  sink: z.object({ repo: z.string(), topic: z.string() }).optional(),
  /** RL-11: made by a trial fire of a pulse (left out of statistics, calibration and runs by default). */
  trial: z.literal(true).optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type Goal = z.infer<typeof Goal>;

/** RL-1: what a headless run may spend. */
export const StepBudget = z
  .object({
    turns: z.number().int().min(1).max(500).optional(),
    minutes: z.number().int().min(1).max(1440).optional(),
    usd: z.number().gt(0).max(1000).optional(),
  })
  .strict();
export type StepBudget = z.infer<typeof StepBudget>;

/** RL-1: what a headless step without `profile`/`budget.turns`/`budget.minutes` runs with. */
export const HEADLESS_DEFAULTS = { profile: "read-only", turns: 30, minutes: 30 } as const;

/** RL-1: hub-stored output of a step's round (not part of the repo). */
export const ArtifactKind = z.enum(["report", "review", "transcript"]);
export type ArtifactKind = z.infer<typeof ArtifactKind>;
export const ArtifactMediaType = z.enum(["text/markdown", "application/json", "text/plain"]);
export type ArtifactMediaType = z.infer<typeof ArtifactMediaType>;

export const StoredArtifact = z.object({
  /** "a-" + a 26-character ULID. */
  id: z.string(),
  goal: z.string(),
  step: z.string(),
  round: z.number().int().min(1),
  kind: ArtifactKind,
  mediaType: ArtifactMediaType,
  bytes: z.number().int(),
  /** 64 hex of the stored UTF-8 content. */
  sha256: z.string(),
  redactions: z.number().int().min(0),
  title: z.string().max(200).optional(),
  createdAt: z.number(),
  /** The uploading user's id. */
  by: z.string(),
  prunedAt: z.number().optional(),
});
export type StoredArtifact = z.infer<typeof StoredArtifact>;

/** RL-1: how a headless run ended (`error_*` = any error subtype of the CLI's result). */
export const RunExit = z.string().regex(/^(success|error_[a-z_]+|killed_budget|killed_operator|crashed|no_result)$/);
export type RunExit = z.infer<typeof RunExit>;

/** RL-1: what a headless run did, from its stream (complete) or the daemon (partial). */
export const RunTelemetry = z.object({
  runId: z.string(),
  model: z.string().optional(),
  agentKey: z.string().optional(),
  agentHash: z.string().optional(),
  profile: ProfileName,
  profileHash: z.string(),
  sessionId: z.string().optional(),
  turns: z.number().int().min(0),
  turnsApprox: z.boolean(),
  tokensIn: z.number().int(),
  tokensOut: z.number().int(),
  cacheRead: z.number().int(),
  cacheWrite: z.number().int(),
  costUsdEstimate: z.number().optional(),
  durationMs: z.number().int(),
  exit: RunExit,
  permissionDenials: z.object({ count: z.number().int(), tools: z.array(z.string()) }),
  tools: z.array(z.string()).optional(),
  mcpServers: z.array(z.string()).optional(),
  /** RL-11: tool names the run called, strictly ascending. */
  toolsUsed: z
    .array(z.string().min(1).max(200))
    .min(1)
    .max(200)
    .refine((xs) => xs.every((x, i) => i === 0 || (xs[i - 1] as string) < x), "toolsUsed must be sorted and distinct")
    .optional(),
  /** RL-11: permission denials grouped by tool and (Bash) the command's first word. */
  denied: z
    .array(z.object({ tool: z.string().min(1).max(200), command: z.string().min(1).max(64).optional(), count: z.number().int().min(1) }).strict())
    .min(1)
    .max(50)
    .refine((xs) => new Set(xs.map((d) => `${d.tool}\n${d.command === undefined ? "-" : `+${d.command}`}`)).size === xs.length, "denied entries must be distinct by tool and command")
    .optional(),
  /** 0 in S1. */
  undeclaredRules: z.number().int(),
  redactions: z.number().int(),
});
export type RunTelemetry = z.infer<typeof RunTelemetry>;

/** RL-1: the limits of a registered profile's YAML (`mesh profile --help` and the guide list them). */
export const PROFILE_LIMITS = { description: 200, checks: 50, check: 1000, rules: 100, rule: 300 } as const;

/** RL-1: the YAML text of a registered profile. */
export const ProfileFile = z
  .object({
    description: z.string().max(PROFILE_LIMITS.description, `a description is at most ${PROFILE_LIMITS.description} characters`).optional(),
    extends: ProfileBase.default("read-only"),
    checks: z
      .array(z.string().min(1, "a check is a command, not empty").max(PROFILE_LIMITS.check, `a check is at most ${PROFILE_LIMITS.check} characters`))
      .max(PROFILE_LIMITS.checks, `a profile has at most ${PROFILE_LIMITS.checks} checks`)
      .optional(),
    allow: z
      .array(z.string().min(1, "a rule is not empty").max(PROFILE_LIMITS.rule, `a rule is at most ${PROFILE_LIMITS.rule} characters`))
      .max(PROFILE_LIMITS.rules, `allow has at most ${PROFILE_LIMITS.rules} rules`)
      .optional(),
    deny: z
      .array(z.string().min(1, "a rule is not empty").max(PROFILE_LIMITS.rule, `a rule is at most ${PROFILE_LIMITS.rule} characters`))
      .max(PROFILE_LIMITS.rules, `deny has at most ${PROFILE_LIMITS.rules} rules`)
      .optional(),
    /** Environment variables for the run's process; names and values are checked by `parseProfile`. */
    env: z.record(z.string(), z.string({ error: "an env value is a string (quote numbers and booleans)" })).optional(),
    /** RL-32: branches a run under this profile may push from its own processes (`run-push`); `[]` = none. */
    push: z
      .array(PushBranch)
      .max(PUSH_BRANCHES_MAX, `push names at most ${PUSH_BRANCHES_MAX} branches`)
      .refine((xs) => new Set(xs).size === xs.length, "push names each branch once")
      .optional(),
  })
  .strict();
export type ProfileFile = z.infer<typeof ProfileFile>;

/** RL-1: a profile as `GET /v1/profiles` shows it. */
export interface ProfileView extends ProfileSnapshot {
  builtIn: boolean;
  description: string;
  /** Registered profiles only. */
  text?: string;
  createdBy?: string;
  updatedAt?: number;
}

/** MM-3: an offer's life: `offered` until it is accepted, declined, expired or withdrawn. */
export const OfferState = z.enum(["offered", "accepted", "declined", "expired", "withdrawn"]);
export type OfferState = z.infer<typeof OfferState>;

/**
 * MM-3: an offer of a ready step to a machine (and session). `by` = the offering user, `bySid` =
 * the offering session, `byMachine` = the machine it was made from, `auto` = the hub's policy
 * verdict, `stick` = made by a goal's stick.
 */
export const StepOffer = z.object({
  to: OfferTarget,
  by: z.string(),
  bySid: z.string().optional(),
  byMachine: z.string().optional(),
  at: z.number(),
  state: OfferState,
  auto: z.boolean(),
  stick: z.boolean().optional(),
  note: z.string().optional(),
  decidedAt: z.number().optional(),
  /** RL-1: the profile snapshot a headless offer carried (the hub's record of what the run may do). */
  profile: z.object({ name: ProfileName, sha256: z.string() }).optional(),
  /** RL-21: set on every headless offer (declared or chosen at assign); never accepted into a session. */
  mode: z.literal("headless").optional(),
  /** RL-21: the service that made the offer for `by`. */
  via: z.string().optional(),
  /** RL-26: an offer a service made for a person to a teammate's machine (never auto). */
  team: z.literal(true).optional(),
});
export type StepOffer = z.infer<typeof StepOffer>;

/** A file a step produced, as given to mesh_done; sha is the git blob id when mesh could read the file. */
export const Artifact = z.object({ path: z.string().min(1).max(500), sha: z.string().optional() });
export type Artifact = z.infer<typeof Artifact>;

export const Bucket = z.enum(["spec-gap", "impl-bug", "test-bug", "infra", "unclear"]);
export type Bucket = z.infer<typeof Bucket>;
export const Verdict = z.enum(["approved", "changes_requested", "blocked", "pass", "fail"]);
export type Verdict = z.infer<typeof Verdict>;
export const AcState = z.enum(["met", "not_met", "unrun"]);
export type AcState = z.infer<typeof AcState>;
export const AcId = z.string().regex(/^[A-Za-z][A-Za-z0-9._-]{0,39}$/, "acceptance criterion ids look like AC-01");

export const Findings = z.object({ new: z.number().int().min(0), repeat: z.number().int().min(0), regression: z.number().int().min(0) });
export const Failure = z.object({ test: z.string().max(300).optional(), ac: AcId.optional(), bucket: Bucket, assertion: z.string().max(1000).optional() });
export type Failure = z.infer<typeof Failure>;

/** RL-13: a full git object name, lower-case hex (SHA-1 or SHA-256). */
export const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export const Commit = z.string().regex(COMMIT_RE, "a full commit id (40 or 64 lower-case hex characters)");

/** One mesh_done on a step: a step reopened for fixing has several rounds (M4, R3). */
export const Round = z.object({
  n: z.number().int().positive(),
  user: z.string(),
  sid: z.string().optional(),
  startedAt: z.number().optional(),
  finishedAt: z.number(),
  outcome: z.enum(["done", "fail"]),
  summary: z.string().optional(),
  /** Model the agent reported (mesh_done), when it did. */
  model: z.string().optional(),
  artifacts: z.array(Artifact).optional(),
  reopen: z.array(z.string()).optional(),
  branch: z.string().optional(),
  mr: z.string().optional(),
  /** RL-13: the head commit of the step's work when the round closed. */
  commit: Commit.optional(),
  // M4.5 (all optional): what the round found.
  verdict: Verdict.optional(),
  findings: Findings.optional(),
  blockers: z.number().int().min(0).optional(),
  failures: z.array(Failure).optional(),
  /** Per acceptance criterion: judged by verify/test/review steps. */
  acs: z.record(AcId, AcState).optional(),
  /** Criteria this round's work addresses (implementing and planning steps). */
  acsAddressed: z.array(AcId).optional(),
  /** The hub's reconcile check found criteria the step did not cover. */
  reconcile: z.object({ missing: z.array(AcId) }).optional(),
  /** Gate decisions: who, by which rule, with which inputs. */
  gate: z.object({ by: z.string(), rule: z.string().optional(), inputs: z.record(z.string(), z.unknown()).optional(), comment: z.string().optional() }).optional(),
  /** The rule that parked the step after this round. */
  parked: z.string().optional(),
  /** RL-1: ids of the hub-stored artifacts of this round, in upload order. */
  artifactIds: z.array(z.string()).optional(),
  /** RL-1: what the headless run of this round did. */
  telemetry: RunTelemetry.optional(),
  /** RL-2: the fold of the round's review record (raising steps only). Separate from `findings`. */
  fold: Fold.optional(),
  /** RL-4: the pre-read of a debrief step in this round (copied from `Step.read` at done). */
  read: z.object({ user: z.string(), at: z.number() }).optional(),
  /** RL-11: the machine whose `finished` run report carried this round's telemetry. */
  machine: z.string().optional(),
});
export type Round = z.infer<typeof Round>;

export const Step = z.object({
  /** `<goal>.<local id>`, e.g. G17.dplane. */
  id: z.string(),
  goal: z.string(),
  planVersion: z.number().int(),
  kind: StepKind,
  repo: z.string(),
  title: z.string(),
  brief: z.string(),
  /** Full ids of the steps this one waits for. */
  deps: z.array(z.string()),
  state: StepState,
  holderUser: z.string().optional(),
  holderSid: z.string().optional(),
  holderMachine: z.string().optional(),
  branch: z.string().optional(),
  mr: z.string().optional(),
  summary: z.string().optional(),
  fixCycles: z.number().int(),
  outcome: z.enum(["done", "fail"]).optional(),
  claimedAt: z.number().optional(),
  pausedAt: z.number().optional(),
  /** When the current round started: first claim, or the reopen that started a fix cycle. */
  roundStartedAt: z.number().optional(),
  rounds: z.array(Round).optional(),
  /** Optional rules from the plan (M4.5); ids are local to the goal. */
  policy: z.lazy(() => StepPolicy).optional(),
  parkedReason: z.string().optional(),
  parkedAt: z.number().optional(),
  /** MM-3: the step's last offer (kept after it ends; a new offer replaces it). */
  offer: StepOffer.optional(),
  /** RL-4: the last pre-read of a debrief step (`POST /v1/steps/:id/read`). */
  read: z.object({ user: z.string(), at: z.number(), round: z.number().int().min(1) }).optional(),
  /** RL-9: the severity of a finding step (from its item). */
  severity: Severity.optional(),
  /** RL-9: the item a finding step fixes (its lineage and fingerprint). */
  finding: z.object({ lineage: z.string(), fp: z.string() }).optional(),
  /** RL-10: set only on a moved-away finding step: the full id of the step it was moved to. */
  movedTo: z.string().optional(),
  /**
   * RL-15: the hub's SLA bookkeeping of a debrief step for the waiting cycle that began at `since`:
   * when it emitted `debrief.overdue` to the assignee and to the owner, and when it last auto-accepted.
   */
  overdue: z.object({ since: z.number(), assigneeAt: z.number().optional(), ownerAt: z.number().optional(), autoAt: z.number().optional() }).optional(),
  /** RL-26: the headless run a stop-run took the step from (removed by resume). */
  stoppedRun: z.object({ machine: z.string(), holder: z.string(), at: z.number(), by: z.string(), runId: z.string().optional(), via: z.string().optional() }).optional(),
  /** RL-65: a step a Claude usage limit gave back: the machine, when its hold ends, and the run (removed when the hold ends). */
  usageHold: z.object({ machine: z.string(), until: z.number(), runId: z.string() }).optional(),
  /** RL-58: set only on a step a person closed as overridden (`skipped`): who, why, when, its state and summary before (removed by resume, which gives the summary back). */
  closed: z.object({ by: z.string(), reason: z.string(), at: z.number(), was: z.string(), summary: z.string().optional() }).optional(),
  /**
   * RL-51 REQ-SPL-8: only on a split debrief: its residual debrief's full id, the counts and the items
   * left to decide at the split (`fps`, most severe first).
   */
  split: z.object({ residual: z.string(), decided: z.number().int(), left: z.number().int(), fps: z.array(z.string()), at: z.number() }).optional(),
  /**
   * RL-51 REQ-SPL-8: only on a step of a residual tail: the split debrief (`of`), its lineage, the
   * items left at the split, the step a copy copies (`copies`), and the escalated items (R only).
   */
  residual: z
    .object({
      of: z.string(),
      lineage: z.string(),
      fps: z.array(z.string()),
      copies: z.string().optional(),
      escalated: z.array(z.object({ fp: z.string(), reason: z.string(), step: z.string() })).optional(),
    })
    .optional(),
  updatedAt: z.number(),
});
export type Step = z.infer<typeof Step>;

const HOUR_MS = 3_600_000;
/** RL-15: a debrief SLA, 1h to 30d. */
export const SlaSpec = DurationSpec.refine((v) => {
  const ms = durationMs(v);
  return ms === undefined || (ms >= HOUR_MS && ms <= 30 * 24 * HOUR_MS);
}, "sla is 1h to 30d");
const AUTO_ACCEPT_RULE = "auto_accept takes S3 and S4 only (S1 and S2 always wait for a person)";
/** RL-15: the severities a debrief may auto-accept after its SLA. */
export const AutoAccept = z
  .array(z.enum(["S3", "S4"], { error: AUTO_ACCEPT_RULE }))
  .min(1)
  .max(2)
  .refine((a) => new Set(a).size === a.length, "auto_accept lists each severity once");

/** RL-31: `start_within`, 5m to 7d. */
export const StartWithin = DurationSpec.refine((v) => {
  const ms = durationMs(v);
  return ms === undefined || (ms >= 5 * 60_000 && ms <= 7 * 24 * HOUR_MS);
}, "start_within is 5m to 7d");

const localId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "step ids are lower-case letters, digits and dashes (max 40)");

/**
 * Optional rules a plan step may carry (M4.5). All generic: no roles engine, no workflow engine. A
 * plan without them works as before. Ids are local step ids of the same plan.
 */
export const StepPolicy = z.object({
  /** Free text, e.g. test-planner; grouped in the ledger. */
  role: z.string().max(60).optional(),
  /** Acceptance criteria this step covers or addresses. */
  acs: z.array(AcId).max(100).optional(),
  /** Steps this one must not see: their summary, notes, branch are hidden; their holders can't take it. */
  blind: z.array(localId).max(20).optional(),
  /** If set, the only dependencies whose summary and branch this step sees. */
  reads: z.array(localId).max(20).optional(),
  /** Paths the step's session may not read (best effort: Claude Code deny rules via `mesh run`). */
  forbid: z.array(z.string().min(1).max(200)).max(20).optional(),
  /** The shared contract (e.g. the spec's interface section) this step works from. */
  contract: z.string().max(300).optional(),
  /** Rounds before the step is parked for a person. */
  max_rounds: z.number().int().min(1).max(20).optional(),
  /** Park on churn (most findings regress the writer's own repairs) or stall (no new AC met). */
  park_on: z.array(z.enum(["churn", "stall"])).max(2).optional(),
  /** Where each failure bucket goes: a step to reopen, or park. */
  route: z.partialRecord(Bucket, z.union([localId, z.literal("park")])).optional(),
  /** For a review: the step its verdict is about (changes_requested reopens it). */
  target: localId.optional(),
  /** Reconcile: the step's acs_addressed must include all plan ACs (or these). */
  must_cover: z.union([z.literal("all"), z.array(AcId)]).optional(),
  /** `mesh run --step` makes a worktree and branch for it (base: from the goal's base, not HEAD). */
  worktree: z.union([z.boolean(), z.literal("base")]).optional(),
  /** The step (or goal) this one redoes. */
  reworks: z.string().max(100).optional(),
  /** For gate steps: the gate's name (R1, R2, R3). */
  gate: z.string().max(20).optional(),
  /**
   * RL-1: `headless` = a machine runs the step unattended (`claude -p`). RL-4: `debrief` = only its
   * assignee runs it, in an interactive session that records the person's decisions one at a time.
   */
  mode: z.enum(["interactive", "headless", "debrief"]).optional(),
  /**
   * RL-1: an agent name in the step repo's `.claude/agents/`. RL-5: or a roster key
   * `<source>/<name>[@<ref>]` (a catalog definition, pinned by hash when the plan is approved).
   */
  agent: z
    .string()
    .superRefine((s, ctx) => {
      if (s.includes("/")) {
        if (!parseRosterKey(s)) ctx.addIssue({ code: "custom", message: ROSTER_KEY_RULE });
      } else if (!AGENT_NAME_RE.test(s)) ctx.addIssue({ code: "custom", message: AGENT_NAME_RULE });
    })
    .optional(),
  /** RL-1: the permission profile of a headless run. */
  profile: ProfileName.optional(),
  /** RL-1: turns, minutes and dollars a headless run may spend. */
  budget: StepBudget.optional(),
  /** RL-1: what mesh_context serves as untrusted input (artifacts of the named steps). */
  inputs: z
    .array(z.union([z.enum(["previous", "dispositions", "artifacts", "calibration"]), localId]))
    .max(20)
    .optional(),
  /** RL-2: the step closes done only with a review record (`mesh_review`). */
  output: z.enum(["review-record"]).optional(),
  /** RL-2: run only when the run's record has an item this step consumes; else the step is skipped. */
  when: StepWhen.optional(),
  /** RL-2: the item states this step acts on (a consuming step: its record disposes, never raises). */
  consumes: z.array(ItemState.exclude(["resolved"])).min(1).max(5).optional(),
  /** RL-2: the dispositions this step may record. */
  may_set: z.array(Disposition).min(1).max(4).optional(),
  /** RL-4: who runs a debrief step: `@owner` (the goal's owner at the time of each check) or a user id. */
  assignee: z.union([z.literal("@owner"), z.string().regex(/^[^@\s]\S{0,99}$/, "assignee is a user id or @owner")]).optional(),
  /** RL-9: items filed in the run go, one step each, to the clean-audit goal of (repo, topic). */
  sink: z.object({ topic: z.string().min(1).max(40) }).strict().optional(),
  /** RL-15: how long a debrief may wait before the hub raises it (1h to 30d). */
  sla: SlaSpec.optional(),
  /** RL-15: after the SLA, the hub accepts agent-confirmed items of these severities (S3, S4 only). */
  auto_accept: AutoAccept.optional(),
  /** RL-31: the severities a consuming stage may decide (its record is refused for any other). */
  may_decide: z
    .array(Severity)
    .min(1)
    .max(4)
    .refine((a) => new Set(a).size === a.length, "may_decide lists each severity once")
    .optional(),
  /** RL-31: the longest deferral (days from today) a consuming stage may record. */
  max_defer_days: z.number().int().min(1).max(365).optional(),
  /** RL-34: the debrief step of another goal (full id, `G12.review`) whose open items this headless step may decide. */
  decides_for: z
    .string()
    .regex(/^G[0-9]+\.[a-z0-9][a-z0-9-]{0,39}$/, "decides_for names a step of another goal (G<n>.<id>)")
    .optional(),
  /** RL-31: a headless stage that fails, parks or does not start becomes skipped (its dependants go on). */
  skip_on_fail: z.literal(true).optional(),
  /** RL-31: with skip_on_fail, how long the stage may wait ready or stay paused (5m to 7d). */
  start_within: StartWithin.optional(),
});
export type StepPolicy = z.infer<typeof StepPolicy>;
export const POLICY_KEYS = Object.keys(StepPolicy.shape) as (keyof StepPolicy)[];

/** One step as written in a plan (`mesh goal plan`, `mesh_plan`). Ids are local to the goal. */
export const PlanStep = z.object({
  id: localId,
  repo: z.string().min(1),
  kind: StepKind.exclude(["design"]),
  title: z.string().min(1).max(200),
  brief: z.string().min(1).max(8000),
  deps: z.array(z.string()).default([]),
  ...StepPolicy.shape,
});
export type PlanStep = z.infer<typeof PlanStep>;

/** An acceptance criterion of the plan (optional, M4.5). */
export const PlanAc = z.object({ id: AcId, text: z.string().min(1).max(2000), surface: z.string().max(200).optional(), fails_when: z.string().max(2000).optional() });
export type PlanAc = z.infer<typeof PlanAc>;

export const PlanInput = z.object({
  design_ref: z.string().optional(),
  steps: z.array(PlanStep),
  acs: z.array(PlanAc).max(100).optional(),
});
export type PlanInput = z.infer<typeof PlanInput>;

/** `superseded`: replaced by a newer proposal before anyone decided (not a human request for changes). */
export const PlanDecision = z.enum(["pending", "approved", "revised", "superseded"]);

export const Plan = z.object({
  goal: z.string(),
  version: z.number().int(),
  designRef: z.string().optional(),
  steps: z.array(PlanStep),
  acs: z.array(PlanAc).optional(),
  proposedBy: z.string(),
  proposedAt: z.number(),
  decision: PlanDecision,
  decidedBy: z.string().optional(),
  decidedAt: z.number().optional(),
  comment: z.string().optional(),
});
export type Plan = z.infer<typeof Plan>;

export const Note = z.object({ id: z.number().int(), step: z.string(), user: z.string(), sid: z.string().optional(), text: z.string(), at: z.number() });
export type Note = z.infer<typeof Note>;

export const Question = z.object({
  id: z.number().int(),
  step: z.string().optional(),
  sid: z.string().optional(),
  fromUser: z.string(),
  toUsers: z.array(z.string()),
  text: z.string(),
  at: z.number(),
  answer: z.string().optional(),
  answeredBy: z.string().optional(),
  answeredAt: z.number().optional(),
});
export type Question = z.infer<typeof Question>;

/** Where a session's harness came from (M4, R2): hashes only, never file contents. */
export const Harness = z.object({ hash: z.string(), parts: z.record(z.string(), z.string()) });
export type Harness = z.infer<typeof Harness>;

/** One session's stretch of work on a step (M4, R2). */
export const Segment = z.object({
  sid: z.string(),
  user: z.string().optional(),
  from: z.number(),
  to: z.number().optional(),
  model: z.string().optional(),
  modelSource: z.enum(["hook", "agent", "workflow"]).optional(),
  effort: z.string().optional(),
  permissionMode: z.string().optional(),
  claudeCode: z.string().optional(),
  harness: Harness.optional(),
  repoCommit: z.string().optional(),
  mesh: z.string().optional(),
  turns: z.number().int(),
  humanPrompts: z.number().int(),
  nudges: z.number().int(),
  waits: z.object({ count: z.number().int(), minutes: z.number() }),
  activeMinutes: z.number(),
});
export type Segment = z.infer<typeof Segment>;

/** Facts about one step, computed from hub events (journeys doc §3.1). */
export const StepFacts = z.object({
  holders: z.array(z.object({ user: z.string(), from: z.number(), to: z.number().optional() })),
  sessions: z.array(z.string()),
  models: z.array(z.string()),
  turns: z.number().int(),
  humanPrompts: z.number().int(),
  nudges: z.number().int(),
  waits: z.object({ count: z.number().int(), minutes: z.number() }),
  fixCycles: z.number().int(),
  startedAt: z.number().optional(),
  finishedAt: z.number().optional(),
  segments: z.array(Segment).default([]),
});
export type StepFacts = z.infer<typeof StepFacts>;

/** A file mesh asks a session to commit (step records, plan versions, goal.yaml). */
export const TrailFile = z.object({ path: z.string(), text: z.string() });
export type TrailFile = z.infer<typeof TrailFile>;
