// The hub's HTTP API as data: every route, who may call it, its request body and query. `pnpm
// schemas` publishes it as an OpenAPI 3.1 document (schemas/hub-api.openapi.json); a test checks it
// lists exactly the routes src/hub/app.ts serves, with the same authorization rule.

import { z } from "zod";
import {
  AckRequest,
  AidePinRequest,
  AideReleaseRequest,
  AlertWebhook,
  AlertWebhookResult,
  AnswerRequest,
  Approve,
  ArtifactUpload,
  AskRequest,
  AssignRequest,
  StepAssignRequest,
  ClaimRequest,
  CliExchange,
  Decide,
  DeclineRequest,
  DevicePoll,
  DisposeRequest,
  SpotCheckRequest,
  DoneRequest,
  GateDecision,
  GoalDrop,
  GoalMembershipRequest,
  ReviewDecisionsRequest,
  LoginDirect,
  MachineLabels,
  MachineName,
  MessageRequest,
  NewGoal,
  NewTopic,
  GoalFromPreset,
  GoalTopicsChange,
  NoteRequest,
  ProfileSave,
  ProposePlan,
  ReadRequest,
  ReleaseRequest,
  Replan,
  ResumeRequest,
  StepPark,
  StepClose,
  OpenQuestions,
  RetargetRequest,
  ResolveItemRequest,
  ReopenItemRequest,
  RevertRequest,
  OverruleRequest,
  StageDecideRequest,
  DeciderRequest,
  ReviewUpload,
  RunReport,
  ActivityPush,
  RunActivityView,
  RunsPage,
  StopRun,
  StopSession,
  Health,
  FindingsRollup,
  ProfileFit,
  ChangesPage,
  AgentCompare,
  EfficiencyWindow,
  FleetPause,
  FleetPauseRequest,
  FleetResumeRequest,
  FleetState,
  GoalEfficiency,
  Stuck,
  RunCardsPage,
  SinkRequest,
  SyncRequest,
  IDEMPOTENCY_HEADER,
  ON_BEHALF_OF_HEADER,
  SESSION_COOKIE,
} from "./hub.ts";
import { HubEvent } from "./json-schema.ts";
import { PresetCheck, PresetCheckResult, PulseCreate, PulseFire, PulseUpdate } from "./pulse.ts";
import { CatalogPush, CatalogSourceSave } from "./roster.ts";

/** RL-11: the probe bodies. */
const Liveness = z.object({ ok: z.literal(true), version: z.string(), schema: z.number().int(), features: z.array(z.string()), paused: FleetPause.nullable() });
const Readiness = z.object({ ok: z.boolean(), schema: z.number().int().optional(), error: z.string().optional(), version: z.string() });

export type HubRouteRule = "public" | "member" | "admin" | "events";

/** What a service token may do beyond the event feed (`mesh hub token --service <name> --scope …`). */
export const SERVICE_SCOPES = ["goals:read", "goals:write", "live:read", "pulses:write", "profiles:write", "steps:assign", "goals:decide", "questions:answer", "sessions:message", "fleet:pause", "alerts:notify", "sessions:stop", "goals:join"] as const;
export const ServiceScope = z.enum(SERVICE_SCOPES);
export type ServiceScope = z.infer<typeof ServiceScope>;

export interface HubApiRoute {
  method: "GET" | "POST";
  /** Hono-style path: `:name` is a path parameter. */
  path: string;
  rule: HubRouteRule;
  /** A member route a service token with this scope may also call. */
  scope?: ServiceScope;
  summary: string;
  tag: "probes" | "auth" | "daemon" | "goals" | "steps" | "questions" | "analysis" | "admin";
  body?: z.ZodType;
  query?: Record<string, string>;
  /** Response body schema, where the protocol defines one. */
  response?: z.ZodType;
  /** 201 for creations; 302 for redirects; otherwise 200. */
  status?: 200 | 201 | 302;
  /** Server-sent events instead of JSON. */
  sse?: boolean;
  /** A service token with the route's scope may act for a person (the `x-mesh-on-behalf-of` header). */
  onBehalfOf?: boolean;
  /** RL-20: a `POST` that only reads: no idempotency key (nothing is stored), no write. */
  read?: true;
  /** RL-21: a service token must send the header here, also on a read. */
  onBehalfOfRequired?: boolean;
  /** RL-22: a write on which a service may send the header but need not (it then acts as itself). */
  onBehalfOfOptional?: true;
  /** RL-24: the person's roles, besides `member`, that act-for keeps on this route. */
  onBehalfOfRoles?: readonly ("approver" | "admin")[];
}

const TOPIC_QUERY = "topic names, repeated or comma-separated: only goals with every one (`all`: every goal)";
/** MM-4: the query of the suggest routes. */
const SUGGEST_QUERY = { team: "1: also everyone's machines", any: "1: also machines without the repo" };

export const RevokeRequest = z.object({ userId: z.string().optional(), machineId: z.string().optional() });

export const HUB_API: readonly HubApiRoute[] = [
  { method: "GET", path: "/health", rule: "public", tag: "probes", response: Liveness, summary: "Liveness (kept for older clients; same as /healthz)." },
  { method: "GET", path: "/healthz", rule: "public", tag: "probes", response: Liveness, summary: "Liveness: the process answers, with the hub's version, the schema it migrates to and its features (no database read)." },
  { method: "GET", path: "/readyz", rule: "public", tag: "probes", response: Readiness, summary: "Readiness: the database answers and is migrated (503 until then); carries the hub's version." },

  { method: "GET", path: "/auth/providers", rule: "public", tag: "auth", summary: "The login providers this hub offers." },
  { method: "POST", path: "/auth/:id/login", rule: "public", tag: "auth", body: LoginDirect, summary: "Log in with a token provider (or the Solo hub's local provider)." },
  {
    method: "GET",
    path: "/auth/:id/start",
    rule: "public",
    tag: "auth",
    status: 302,
    query: {
      client: "cli | web",
      cli_port: "loopback port of a CLI login",
      cli_challenge: "PKCE challenge of a CLI login",
      cli_mode: "paste: the CLI can't receive a localhost redirect (a remote shell); the callback shows the one-time code to paste",
      hostname: "machine name",
    },
    summary: "Start a browser (OIDC) login: redirects to the identity provider.",
  },
  { method: "GET", path: "/auth/:id/callback", rule: "public", tag: "auth", status: 302, summary: "The identity provider's redirect back to the hub (a page with the one-time code for a CLI in paste mode)." },
  { method: "POST", path: "/auth/cli/exchange", rule: "public", tag: "auth", body: CliExchange, summary: "Exchange a CLI login code (with its PKCE verifier) for a token." },
  { method: "POST", path: "/auth/:id/device", rule: "public", tag: "auth", body: LoginDirect, summary: "Start a device-code login (for machines without a browser)." },
  { method: "POST", path: "/auth/:id/device/poll", rule: "public", tag: "auth", body: DevicePoll, summary: "Poll a device-code login (202 while pending)." },
  { method: "POST", path: "/auth/logout", rule: "member", tag: "auth", summary: "Revoke the calling token or web session." },

  { method: "GET", path: "/v1/me", rule: "member", tag: "daemon", summary: "The calling user and machine." },
  { method: "POST", path: "/v1/sync", rule: "member", tag: "daemon", body: SyncRequest, summary: "A daemon reports its sessions and facts (batched, idempotent)." },
  { method: "GET", path: "/v1/inbox", rule: "member", tag: "daemon", summary: "Messages waiting for the calling machine's sessions." },
  { method: "POST", path: "/v1/inbox/:id/ack", rule: "member", tag: "daemon", body: AckRequest, summary: "Mark an inbox message delivered or failed." },
  { method: "GET", path: "/v1/live", rule: "member", scope: "live:read", tag: "daemon", query: { topic: TOPIC_QUERY }, summary: "Live sessions across the team, and goals (filtered by topic)." },
  { method: "GET", path: "/v1/fleet", rule: "member", scope: "live:read", onBehalfOf: true, tag: "daemon", summary: "Every machine logged in as the caller (or the person a service acts for) and what each session on it is doing (read-only)." },
  // RL-24: the fleet pause; act-for keeps the person's admin role here and nowhere else (MESH-OQ-AIOPS-12).
  {
    method: "POST",
    path: "/v1/fleet/pause",
    rule: "member",
    scope: "fleet:pause",
    onBehalfOf: true,
    onBehalfOfRequired: true,
    onBehalfOfRoles: ["admin"],
    tag: "admin",
    body: FleetPauseRequest,
    response: FleetState,
    summary: "Pause the fleet (admins; a service acts for an admin): no pulse fires and no headless offer is made until resumed; running work goes on.",
  },
  {
    method: "POST",
    path: "/v1/fleet/resume",
    rule: "member",
    scope: "fleet:pause",
    onBehalfOf: true,
    onBehalfOfRequired: true,
    onBehalfOfRoles: ["admin"],
    tag: "admin",
    body: FleetResumeRequest,
    response: FleetState,
    summary: "Resume the fleet (admins; a service acts for an admin): the steps the pause held back are offered again; nothing missed is fired.",
  },
  {
    method: "GET",
    path: "/v1/machines",
    rule: "member",
    scope: "live:read",
    onBehalfOf: true,
    onBehalfOfRequired: true,
    tag: "daemon",
    query: { offers: "team (required): teammates' machines whose owner accepts team offers" },
    summary: "Teammates' machines (never the caller's or the acted-for person's own, never a service's) whose owner accepts team offers (daemon config `teamOffers`), online first (read-only).",
  },
  { method: "POST", path: "/v1/machines/:id/name", rule: "member", tag: "daemon", body: MachineName, summary: "Name one of your machines (or clear its name with null)." },
  { method: "POST", path: "/v1/machines/:id/labels", rule: "member", tag: "daemon", body: MachineLabels, summary: "Label one of your machines (replace, or add/remove)." },
  { method: "POST", path: "/v1/machines/:id/aide", rule: "member", tag: "daemon", body: AidePinRequest, summary: "Claim the aide pin for one of your machines (take: true moves it there)." },
  { method: "POST", path: "/v1/machines/:id/aide/release", rule: "member", tag: "daemon", body: AideReleaseRequest, summary: "Release the aide pin of one of your machines." },
  {
    method: "GET",
    path: "/v1/attention",
    rule: "member",
    scope: "goals:read",
    tag: "daemon",
    query: {
      team: "1: every open item of the team (a service with goals:read, or an admin); a service must send it",
      needsYouMs: "team form: 60000-604800000, default 1800000 (the stuck-session floor)",
      turns: "team form: 1-10000, default 40 (the stuck-step floor)",
      trial: "team form: exclude (default) or include",
      limit: "team form: 1-5000, default 2000",
    },
    summary: "What needs the calling user: questions, gates, stalled steps. With team=1: every open item of the team in one read (TeamAttention).",
  },
  { method: "GET", path: "/v1/stream", rule: "member", scope: "live:read", tag: "daemon", sse: true, summary: "Server-sent hints (changed, wake). Lossy by design: clients refetch." },

  {
    method: "GET",
    path: "/v1/goals",
    rule: "member",
    scope: "goals:read",
    tag: "goals",
    onBehalfOf: true,
    onBehalfOfOptional: true,
    query: {
      topic: TOPIC_QUERY,
      pulses: "1: also goals created by pulses (left out by default)",
      member: "a user id: only the goals that user is a member of (`me`: the caller, or the person a service acts for)",
      state: "open | done | dropped | all: `open` also has done goals with a pending plan, `done` only the other done goals (absent: every goal)",
    },
    summary: "All goals, or those with the given topics, members or state; each with its members and whether a plan is pending.",
  },
  { method: "POST", path: "/v1/goals", rule: "member", scope: "goals:write", onBehalfOf: true, onBehalfOfOptional: true, tag: "goals", body: NewGoal, status: 201, summary: "Create a goal (a service may create it for a person, who then owns it)." },
  {
    method: "POST",
    path: "/v1/goals/from-preset",
    rule: "member",
    scope: "goals:write",
    onBehalfOf: true,
    onBehalfOfOptional: true,
    tag: "goals",
    body: GoalFromPreset,
    status: 201,
    summary: "Ingest: create a goal with an approved plan from a preset snapshot (no design step).",
  },
  { method: "GET", path: "/v1/pulses", rule: "member", scope: "goals:read", tag: "goals", query: { mine: "1: only the caller's pulses" }, summary: "Pulses (schedules that create goals from a preset), by number." },
  { method: "POST", path: "/v1/pulses", rule: "member", scope: "pulses:write", onBehalfOf: true, tag: "goals", body: PulseCreate, status: 201, summary: "Create a pulse: a preset snapshot run on a schedule." },
  { method: "GET", path: "/v1/pulses/:id", rule: "member", scope: "goals:read", tag: "goals", summary: "One pulse with its 50 newest slots, the state of their goals and the plan its snapshot instantiates (steps)." },
  {
    method: "POST",
    path: "/v1/presets/check",
    rule: "member",
    scope: "goals:read",
    tag: "analysis",
    body: PresetCheck,
    response: PresetCheckResult,
    read: true,
    summary:
      "Check a preset and params as pulse create would (a read: a POST only because the preset text is long; it writes nothing, takes no idempotency key and emits no event): ok, the problems with create's texts, the warnings, and when ok the instantiated steps and the roster pins.",
  },
  {
    method: "GET",
    path: "/v1/pulses/:id/runs",
    rule: "member",
    scope: "goals:read",
    tag: "analysis",
    query: { trial: "exclude (default), include or only", limit: "1-100, default 20", cursor: "the next of the previous page" },
    response: RunCardsPage,
    summary: "Run cards of a pulse, newest first: one per slot, with stages (times, runs, cost), fold, item states now, dispositions, reports, sinks and the delta against the previous complete run.",
  },
  {
    method: "GET",
    path: "/v1/health",
    rule: "member",
    scope: "goals:read",
    tag: "analysis",
    query: { days: "1-90, default 7", repo: "only pulses that run in this repo", topic: "only pulses with this topic", trial: "exclude (default) or include" },
    response: Health,
    summary: "Health scorecard per pulse and a total over a window: slots, blockedBy, runs and waste parts, goals, accepted items, cost per accepted item, open debriefs and calibrations, findings by severity.",
  },
  {
    method: "GET",
    path: "/v1/findings/rollup",
    rule: "member",
    scope: "goals:read",
    tag: "analysis",
    query: {
      days: "1-365, default 30: lineages with a raising record in [now - days, now]",
      repo: "only rows of this repo (the items' target repo)",
      preset: "only rows of this preset",
      trial: "exclude (default) or include",
    },
    response: FindingsRollup,
    summary:
      "Findings roll-up per preset and repo: items open (open or confirmed) and accepted now by severity S1-S4, over the lineages audited in the window, with the newest report artifact, the pulse and the preset's kind.",
  },
  {
    method: "GET",
    path: "/v1/goals/:id/efficiency",
    rule: "member",
    scope: "goals:read",
    tag: "analysis",
    response: GoalEfficiency,
    summary:
      "Efficiency card of a goal and each step (all time): milliseconds per session state (working, needs_you, idle, stalled; absent when no session reported any), per session, turns, rounds, fails, parks, commits, take-overs, fix cycles, first-try pass, wall time, headless run totals.",
  },
  {
    method: "GET",
    path: "/v1/efficiency",
    rule: "member",
    scope: "goals:read",
    tag: "analysis",
    query: {
      days: "1-90 whole UTC days up to now (default 7); not with since/until",
      since: "window start, ms or ISO time (default until - 7 days)",
      until: "window end, exclusive, ms or ISO time (default now)",
      repo: "only steps in this repo",
      trial: "exclude (default) or include",
      steps: "1: per-step rows under each goal",
    },
    response: EfficiencyWindow,
    summary: "Efficiency figures inside a window (state time apportioned per UTC day), per goal, per repo and in total.",
  },
  {
    method: "GET",
    path: "/v1/stuck",
    rule: "member",
    scope: "goals:read",
    tag: "analysis",
    query: { needsYouMs: "60000-604800000, default 1800000", turns: "1-10000, default 40", repo: "only steps in this repo", trial: "exclude (default) or include" },
    response: Stuck,
    summary: "Stuck signal: sessions in needs_you longer than a threshold, claimed steps with many turns since their last commit, a per-repo count.",
  },
  { method: "POST", path: "/v1/pulses/:id/update", rule: "member", scope: "pulses:write", onBehalfOf: true, tag: "goals", body: PulseUpdate, summary: "Change a pulse (its owner or an admin); a new preset or params is a new version." },
  { method: "POST", path: "/v1/pulses/:id/pause", rule: "member", scope: "pulses:write", onBehalfOf: true, tag: "goals", summary: "Pause a pulse (its owner or an admin)." },
  { method: "POST", path: "/v1/pulses/:id/resume", rule: "member", scope: "pulses:write", onBehalfOf: true, tag: "goals", summary: "Resume a paused pulse; slots passed while paused are not recorded." },
  {
    method: "POST",
    path: "/v1/pulses/:id/fire",
    rule: "member",
    scope: "pulses:write",
    onBehalfOf: true,
    tag: "goals",
    body: PulseFire,
    status: 201,
    summary: "Fire a manual slot now (also while paused); the schedule is unchanged. `trial: true` fires a trial (left out of statistics, calibration and runs; never blocks a slot).",
  },
  { method: "POST", path: "/v1/pulses/:id/delete", rule: "member", scope: "pulses:write", onBehalfOf: true, tag: "goals", summary: "Remove a pulse; its slots and goals stay." },
  { method: "GET", path: "/v1/goals/:id", rule: "member", scope: "goals:read", tag: "goals", summary: "A goal with its plans and steps." },
  { method: "POST", path: "/v1/goals/:id/plan", rule: "member", tag: "goals", body: ProposePlan, status: 201, summary: "Propose a plan (design sessions)." },
  { method: "POST", path: "/v1/goals/:id/approve", rule: "member", scope: "goals:decide", onBehalfOf: true, onBehalfOfRequired: true, tag: "goals", body: Approve, summary: "Approve the proposed plan (approvers)." },
  { method: "POST", path: "/v1/goals/:id/revise", rule: "member", scope: "goals:decide", onBehalfOf: true, onBehalfOfRequired: true, tag: "goals", body: Decide, summary: "Ask the design session to revise the proposed plan." },
  { method: "POST", path: "/v1/goals/:id/drop", rule: "member", scope: "goals:write", onBehalfOf: true, onBehalfOfOptional: true, tag: "goals", body: GoalDrop, summary: "Drop a goal (its owner, an approver or an admin); no step may be held." },
  { method: "POST", path: "/v1/goals/:id/join", rule: "member", scope: "goals:join", onBehalfOf: true, onBehalfOfRequired: true, tag: "goals", body: GoalMembershipRequest, summary: "Join a goal as a member (yourself, or the person a service acts for)." },
  { method: "POST", path: "/v1/goals/:id/leave", rule: "member", scope: "goals:join", onBehalfOf: true, onBehalfOfRequired: true, tag: "goals", body: GoalMembershipRequest, summary: "Leave a goal (yourself, or the person a service acts for)." },
  { method: "POST", path: "/v1/goals/:id/replan", rule: "member", scope: "goals:decide", onBehalfOf: true, onBehalfOfRequired: true, tag: "goals", body: Replan, summary: "Reopen design for a goal with an approved plan." },
  { method: "GET", path: "/v1/goals/:id/files", rule: "member", scope: "goals:read", tag: "goals", summary: "The record files of a goal, as the ledger writes them." },
  { method: "POST", path: "/v1/goals/:id/topics", rule: "member", scope: "goals:write", tag: "goals", body: GoalTopicsChange, summary: "Tag a goal with topics or untag it (any member)." },
  { method: "GET", path: "/v1/topics", rule: "member", scope: "goals:read", tag: "goals", summary: "Topics with their goal counts; `all` (every goal) first." },
  { method: "POST", path: "/v1/topics", rule: "member", scope: "goals:write", tag: "goals", body: NewTopic, status: 201, summary: "Define a topic." },
  { method: "POST", path: "/v1/topics/:name/delete", rule: "member", scope: "goals:write", tag: "goals", summary: "Delete a topic (its creator or an admin) and untag its goals." },
  { method: "GET", path: "/v1/goals/:id/timeline", rule: "member", scope: "goals:read", tag: "goals", summary: "A goal's history." },
  { method: "POST", path: "/v1/goals/:id/assign", rule: "member", tag: "goals", body: AssignRequest, summary: "Offer every ready step of a goal; --stick: later ready steps too." },
  { method: "GET", path: "/v1/goals/:id/suggest", rule: "member", tag: "goals", query: SUGGEST_QUERY, summary: "Machines to offer a goal's ready steps to, best first, each with a reason (read-only)." },
  { method: "POST", path: "/v1/goals/:id/withdraw", rule: "member", tag: "goals", summary: "End a goal's stick and withdraw your open offers on it." },
  { method: "GET", path: "/v1/goals/:id/artifacts", rule: "member", scope: "goals:read", tag: "goals", summary: "The hub-stored artifacts of a goal's steps (metadata), oldest first." },
  { method: "GET", path: "/v1/artifacts/:id", rule: "member", scope: "goals:read", tag: "goals", summary: "One hub-stored artifact with its content (null once pruned)." },
  { method: "GET", path: "/v1/profiles", rule: "member", scope: "goals:read", tag: "goals", summary: "Permission profiles for headless steps: the built-ins, then registered ones." },
  { method: "GET", path: "/v1/profiles/:name", rule: "member", scope: "goals:read", tag: "goals", summary: "One permission profile with its compiled settings." },
  {
    method: "GET",
    path: "/v1/profiles/:name/fit",
    rule: "member",
    scope: "goals:read",
    tag: "analysis",
    query: { days: "1-90, default 14", trial: "exclude (default) or include" },
    response: ProfileFit,
    summary: "Profile fit over a window: runs per profile hash, denied tools and Bash command words, tools offered but never used, each suggested as an allow or deny rule or held with a reason, and the proposed diff. Read only; nothing is saved.",
  },
  { method: "POST", path: "/v1/profiles", rule: "member", scope: "profiles:write", onBehalfOf: true, tag: "goals", body: ProfileSave, status: 201, summary: "Register or replace a permission profile (its creator or an admin); 200 when replaced." },
  // RL-5: the roster.
  { method: "POST", path: "/v1/catalog-sources", rule: "admin", tag: "admin", body: CatalogSourceSave, status: 201, summary: "Register a catalog source of agent definitions (repo and folder); 200 when it replaced one." },
  { method: "GET", path: "/v1/catalog-sources", rule: "member", scope: "goals:read", tag: "goals", summary: "The catalog sources, by repo id." },
  { method: "POST", path: "/v1/catalog-sources/push", rule: "member", tag: "daemon", body: CatalogPush, summary: "A daemon pushes the committed agent definitions of a catalog source at one commit." },
  { method: "GET", path: "/v1/agents", rule: "member", scope: "goals:read", tag: "goals", query: { name: "exact agent name" }, summary: "The roster: agents of the repos the caller sees and of catalog sources, grouped by name." },
  { method: "GET", path: "/v1/agents/resolve", rule: "member", scope: "goals:read", tag: "goals", query: { key: "<source>/<name>[@<ref>]" }, summary: "Resolve a roster key to one catalog definition with its text." },
  {
    method: "GET",
    path: "/v1/agents/:key/stats",
    rule: "member",
    scope: "goals:read",
    tag: "goals",
    query: { days: "1-365, default 30", trial: "exclude (default) or include: count the work of trial goals in the windowed counts" },
    summary: "Statistics of an agent key per hash: runs, cost, findings, dispositions and calibration (key with / encoded).",
  },
  {
    method: "GET",
    path: "/v1/agents/:key/compare",
    rule: "member",
    scope: "goals:read",
    tag: "analysis",
    query: {
      from: "an agent hash (required)",
      to: "an agent hash (required)",
      since: "from this time (ms since the epoch or an ISO time); default no lower bound",
      until: "before this time (ms since the epoch or an ISO time); default no upper bound",
      repo: "only runs, records and dispositions of steps in this repo",
      trial: "exclude (default) or include",
    },
    response: AgentCompare,
    summary: "Two hashes of an agent key side by side: run counts, turns, duration, cost and waste parts (as GET /v1/runs), items raised, new, accepted and dismissed (as the stats route); sums and counts only.",
  },
  {
    method: "GET",
    path: "/v1/changes",
    rule: "member",
    scope: "goals:read",
    tag: "analysis",
    query: {
      kind: "agent, profile or preset",
      agent: "only this agent key (with profile and preset: any of them)",
      profile: "only this profile name",
      preset: "only this preset name",
      repo: "only sightings in this repo (runs and goals; registration events are left out)",
      since: "firstSeen from (ms since the epoch or an ISO time)",
      until: "firstSeen before (ms since the epoch or an ISO time)",
      trial: "exclude (default) or include",
      limit: "1-500, default 100",
      cursor: "the next of the previous page",
    },
    response: ChangesPage,
    summary: "Change timeline: when each agent, profile and preset hash first appeared, the hash before it and the event that introduced it; newest first.",
  },
  {
    method: "GET",
    path: "/v1/runs",
    rule: "member",
    scope: "goals:read",
    tag: "analysis",
    query: {
      since: "finishedAt from (ms since the epoch or an ISO time); default now - 30 days",
      until: "finishedAt before (ms since the epoch or an ISO time)",
      goal: "only this goal",
      pulse: "only goals of this pulse",
      repo: "only steps in this repo",
      agent: "only runs of this agent key",
      user: "only runs as this user",
      trial: "exclude (default), include or only",
      limit: "1-1000, default 200",
      cursor: "the next of the previous page",
    },
    response: RunsPage,
    summary: "Headless runs that closed a round, newest first: telemetry, item states now and raw waste parts.",
  },

  {
    method: "GET",
    path: "/v1/steps",
    rule: "member",
    scope: "goals:read",
    tag: "steps",
    query: { goal: "goal id", ready: "1: only ready steps", repo: "repo name or id", mine: "1: only steps the caller holds" },
    summary: "Steps, filtered.",
  },
  { method: "GET", path: "/v1/steps/:id/context", rule: "member", tag: "steps", query: { agent: "1: the brief as an agent reads it", items_from: "only the item lists of the inputs (dispositions, debrief items), from this 0-based index" }, summary: "A step's brief: design, dependencies, notes." },
  { method: "GET", path: "/v1/steps/:id", rule: "member", scope: "goals:read", tag: "steps", summary: "One step." },
  { method: "POST", path: "/v1/steps/:id/claim", rule: "member", tag: "steps", body: ClaimRequest, summary: "Claim a ready step (exactly one caller wins)." },
  { method: "POST", path: "/v1/steps/:id/release", rule: "member", tag: "steps", body: ReleaseRequest, summary: "Give a step back with a handoff note." },
  { method: "POST", path: "/v1/steps/:id/note", rule: "member", tag: "steps", body: NoteRequest, summary: "Add a progress note to a step." },
  { method: "POST", path: "/v1/steps/:id/done", rule: "member", tag: "steps", body: DoneRequest, summary: "Finish a step (done, or fail and reopen earlier steps)." },
  { method: "POST", path: "/v1/steps/:id/approve", rule: "member", scope: "goals:decide", onBehalfOf: true, onBehalfOfRequired: true, tag: "steps", body: GateDecision, summary: "Pass a gate step." },
  { method: "POST", path: "/v1/steps/:id/reject", rule: "member", scope: "goals:decide", onBehalfOf: true, onBehalfOfRequired: true, tag: "steps", body: GateDecision, summary: "Reject a gate step (optionally reopening steps)." },
  { method: "POST", path: "/v1/steps/:id/resume", rule: "member", scope: "goals:decide", onBehalfOf: true, onBehalfOfRequired: true, tag: "steps", body: ResumeRequest, summary: "Resume a parked step." },
  {
    method: "POST",
    path: "/v1/steps/:id/park",
    rule: "member",
    scope: "goals:decide", onBehalfOf: true, onBehalfOfRequired: true, 
    tag: "steps",
    body: StepPark,
    summary: "Park a claimed or paused step by hand (the goal owner, approvers, admins): the holder is told to stop; no process is signalled. Resume lets it go on.",
  },
  {
    method: "POST",
    path: "/v1/steps/:id/close",
    rule: "member",
    scope: "goals:decide",
    onBehalfOf: true,
    onBehalfOfRequired: true,
    tag: "steps",
    body: StepClose,
    summary: "Close a ready, blocked, failed, parked or paused step as overridden (the goal owner, approvers, admins): it becomes skipped with the summary `closed by @<user>: <reason>`, its open offer is withdrawn and its dependents go on. Resume undoes it.",
  },
  {
    method: "POST",
    path: "/v1/steps/:id/stop-run",
    rule: "member",
    scope: "goals:decide",
    onBehalfOf: true,
    tag: "steps",
    body: StopRun,
    summary:
      "Park a step held by a headless run (reason `stopped: <reason>`) and ask the run's machine to kill the run; the goal owner, approvers or admins, or the holder machine's owner with their own token. A service acts for a person with the member role only.",
  },
  { method: "POST", path: "/v1/steps/:id/take", rule: "member", tag: "steps", body: ClaimRequest, summary: "Take over a step held by someone else (after the takeover threshold)." },
  {
    method: "POST",
    path: "/v1/steps/:id/assign",
    rule: "member",
    scope: "steps:assign",
    onBehalfOf: true,
    tag: "steps",
    body: StepAssignRequest,
    summary: "Offer a ready step to a machine or session; `mode: headless` with a `profile` runs it headless on the caller's own machine. A service acts for a person (their own machines and sessions only).",
  },
  {
    method: "GET",
    path: "/v1/steps/:id/suggest",
    rule: "member",
    scope: "steps:assign",
    onBehalfOf: true,
    onBehalfOfRequired: true,
    tag: "steps",
    query: SUGGEST_QUERY,
    summary: "Machines to offer a ready step to, best first, each with a reason (read-only). A service acts for a person: that person's machines only.",
  },
  { method: "POST", path: "/v1/steps/:id/accept", rule: "member", tag: "steps", body: ClaimRequest, summary: "Accept a step offered to this machine: claim it for a session." },
  { method: "POST", path: "/v1/steps/:id/decline", rule: "member", tag: "steps", body: DeclineRequest, summary: "Decline an offer (the target machine's owner or a policy match)." },
  { method: "POST", path: "/v1/steps/:id/withdraw", rule: "member", tag: "steps", summary: "Withdraw an open offer (the offerer or an admin)." },
  { method: "GET", path: "/v1/offers", rule: "member", tag: "steps", summary: "Open offers to the caller's machines." },
  { method: "POST", path: "/v1/steps/:id/artifacts", rule: "member", tag: "steps", body: ArtifactUpload, status: 201, summary: "Store an artifact (report, review, transcript) for the held step's current round." },
  { method: "POST", path: "/v1/steps/:id/run", rule: "member", tag: "steps", body: RunReport, summary: "Report a headless run's start or end (with its telemetry)." },
  {
    method: "POST",
    path: "/v1/steps/:id/activity",
    rule: "member",
    tag: "steps",
    body: ActivityPush,
    summary: "Push live activity entries of the step's current headless run (the run's machine only; until 60 s after its finished report). The hub redacts them again, stores each seq once and keeps the newest 500.",
  },
  {
    method: "GET",
    path: "/v1/steps/:id/activity",
    rule: "member",
    scope: "goals:read",
    onBehalfOf: true,
    onBehalfOfRequired: true,
    onBehalfOfRoles: ["admin"],
    tag: "steps",
    query: { after: "entries with a larger seq (default 0)", limit: "1 to 500 (default 200)" },
    response: RunActivityView,
    summary: "The live activity of the step's current headless run, with its state (running, ended, unknown, none). A hub admin, the goal's owner or a goal member only; a service acts for one (admin kept).",
  },
  {
    method: "POST",
    path: "/v1/steps/:id/review",
    rule: "member",
    tag: "steps",
    body: ReviewUpload,
    status: 201,
    summary: "Submit the review record of the held step's current round (fingerprinted and folded by the hub).",
  },
  { method: "GET", path: "/v1/steps/:id/reviews", rule: "member", scope: "goals:read", tag: "steps", summary: "The review records of a step, by round." },
  {
    method: "GET",
    path: "/v1/items",
    rule: "member",
    scope: "goals:read",
    tag: "goals",
    query: { lineage: "the lineage key <preset>|<repo>|<agent> (required)" },
    summary: "The items of a lineage with their history, most severe first, each with the evidence and proposal of the record that raised it last.",
  },
  {
    method: "POST",
    path: "/v1/items/sink",
    rule: "member",
    scope: "goals:write",
    tag: "goals",
    body: SinkRequest,
    summary: "Add a lineage's filed items to the clean-audit goal of (repo, topic) (backfill).",
  },
  {
    method: "POST",
    path: "/v1/items/retarget",
    rule: "member",
    scope: "goals:write",
    tag: "goals",
    body: RetargetRequest,
    summary: "Set the target repo of a lineage's items and move their open finding steps.",
  },
  {
    method: "POST",
    path: "/v1/items/resolve",
    rule: "member",
    scope: "goals:write",
    tag: "goals",
    body: ResolveItemRequest,
    summary: "Resolve one item of a lineage with evidence and close its open finding steps.",
  },
  {
    method: "POST",
    path: "/v1/items/reopen",
    rule: "member",
    scope: "goals:write",
    tag: "goals",
    body: ReopenItemRequest,
    summary: "Undo the newest resolve of one item: restore its state and the finding steps that resolve closed (a person only).",
  },
  { method: "POST", path: "/v1/steps/:id/read", rule: "member", tag: "steps", body: ReadRequest, summary: "Mark the pre-read of a debrief step as read (its assignee only)." },
  {
    method: "GET",
    path: "/v1/steps/:id/debrief",
    rule: "member",
    scope: "goals:read",
    tag: "steps",
    summary: "A debrief step's pre-read: the run's report, the items to decide (with evidence locations and near-matches) and the decisions made.",
  },
  { method: "GET", path: "/v1/debriefs", rule: "member", tag: "steps", summary: "The caller's debriefs and their revertable debrief decisions of the last 7 days." },
  {
    method: "POST",
    path: "/v1/steps/:id/dispositions",
    rule: "member",
    tag: "steps",
    body: DisposeRequest,
    status: 201,
    summary: "Record one decision of the person in a held debrief step (mesh_dispose).",
  },
  {
    method: "POST",
    path: "/v1/steps/:id/spot-checks",
    rule: "member",
    tag: "steps",
    body: SpotCheckRequest,
    status: 201,
    summary: "Record a person's verdict (agree or disagree) on one sampled decision in a held spot-check step (mesh_spot_check).",
  },
  {
    method: "POST",
    path: "/v1/steps/:id/dispositions/revert",
    rule: "member",
    tag: "steps",
    body: RevertRequest,
    summary: "Revert a debrief decision while it is the item's latest change (the decider, the goal owner or an admin).",
  },
  {
    method: "POST",
    path: "/v1/steps/:id/dispositions/overrule",
    rule: "member",
    scope: "goals:decide",
    onBehalfOf: true,
    onBehalfOfRequired: true,
    onBehalfOfRoles: ["admin"],
    tag: "steps",
    body: OverruleRequest,
    summary: "Overrule an agent's decision of a stage (the goal owner, a review assignee or an admin; a service acting for one) (RL-31).",
  },
  {
    method: "GET",
    path: "/v1/steps/:id/stage-decisions",
    rule: "member",
    scope: "goals:read",
    tag: "steps",
    summary: "The decisions agents made in a stage, every round, with the item and whether a person may overrule each (RL-31).",
  },
  {
    method: "POST",
    path: "/v1/steps/:id/stage-decisions",
    rule: "member",
    tag: "steps",
    body: StageDecideRequest,
    summary: "The held headless step whose plan names a debrief of another goal (decides_for) decides that debrief's open items, as a stage decision of its agent (RL-34).",
  },
  {
    method: "POST",
    path: "/v1/deciders/suspend",
    rule: "member",
    scope: "goals:decide",
    onBehalfOf: true,
    onBehalfOfRequired: true,
    tag: "steps",
    body: DeciderRequest,
    status: 201,
    summary: "Suspend a deciding agent (a key, or one hash of it): its stage records are stored and apply nothing (RL-31).",
  },
  {
    method: "POST",
    path: "/v1/deciders/lift",
    rule: "member",
    scope: "goals:decide",
    onBehalfOf: true,
    onBehalfOfRequired: true,
    onBehalfOfRoles: ["approver", "admin"],
    tag: "steps",
    body: DeciderRequest,
    summary: "Lift a decider suspension (an admin, an approver, or the person who made it) (RL-31).",
  },
  { method: "GET", path: "/v1/deciders", rule: "member", scope: "goals:read", tag: "steps", summary: "The active decider suspensions and the overrule-share rule (RL-31)." },
  {
    method: "POST",
    path: "/v1/steps/:id/decisions",
    rule: "member",
    scope: "goals:decide",
    onBehalfOf: true,
    onBehalfOfRequired: true,
    tag: "steps",
    body: ReviewDecisionsRequest,
    summary: "Decide every open item of a review (a debrief step) and finish it in one request: the assignee, or a service acting for them (RL-29).",
  },

  { method: "POST", path: "/v1/questions", rule: "member", tag: "questions", body: AskRequest, status: 201, summary: "Ask a person a question (mesh_ask)." },
  {
    method: "GET",
    path: "/v1/questions",
    rule: "member",
    scope: "goals:read",
    tag: "questions",
    query: { state: "open (required)", limit: "1-5000, default 2000" },
    response: OpenQuestions,
    summary: "Unanswered questions, oldest first: every one for a service or an admin, those addressed to the caller for a member.",
  },
  { method: "POST", path: "/v1/questions/:id/answer", rule: "member", scope: "questions:answer", onBehalfOf: true, onBehalfOfRequired: true, tag: "questions", body: AnswerRequest, summary: "Answer a question; the answer is delivered to the asking session." },
  {
    method: "POST",
    path: "/v1/sessions/:sid/stop",
    rule: "member",
    scope: "sessions:stop",
    onBehalfOf: true,
    tag: "questions",
    body: StopSession,
    summary:
      "Interrupt (`interrupt`) or end (`end`) a session, only on a machine whose owner allowed remote stops (daemon config `remoteStop`); the session's owner, the goal's approvers or an admin. A service acts for a person with the member role only.",
  },
  { method: "POST", path: "/v1/messages", rule: "member", scope: "sessions:message", onBehalfOf: true, onBehalfOfRequired: true, tag: "questions", body: MessageRequest, status: 201, summary: "Send a message to a session (by sid or <machine>/<session>) or to whoever holds a step." },

  {
    method: "GET",
    path: "/v1/events",
    rule: "events",
    tag: "analysis",
    query: { after: "return events with a sequence number above this", limit: "at most this many (default 500)" },
    response: z.object({ events: z.array(HubEvent) }),
    summary: "The event log, gap-free and in commit order (service tokens and admins).",
  },
  {
    method: "POST",
    path: "/v1/alerts/webhook",
    rule: "member",
    scope: "alerts:notify",
    tag: "admin",
    body: AlertWebhook,
    response: AlertWebhookResult,
    summary: "Alertmanager webhook (version 4): notify each alert's person on their machines.",
  },
  { method: "GET", path: "/v1/admin/users", rule: "admin", tag: "admin", summary: "All users." },
  { method: "POST", path: "/v1/admin/revoke", rule: "admin", tag: "admin", body: RevokeRequest, summary: "Revoke the tokens of a user or a machine." },
];

const RULE_TEXT: Record<HubRouteRule, string> = {
  public: "No authentication.",
  member: "Any logged-in user (bearer token or web session).",
  admin: "Admins only.",
  events: "Service tokens and admins.",
};

/** The API as an OpenAPI 3.1 document. */
export function hubOpenApi(version = "1"): Record<string, unknown> {
  const schema = (s: z.ZodType, io: "input" | "output") => z.toJSONSchema(s, { io, unrepresentable: "any", target: "draft-2020-12" });
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of HUB_API) {
    const path = r.path.replace(/:([a-zA-Z]+)/g, "{$1}");
    const params: unknown[] = [...r.path.matchAll(/:([a-zA-Z]+)/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
    for (const [name, description] of Object.entries(r.query ?? {})) params.push({ name, in: "query", required: false, description, schema: { type: "string" } });
    if (r.method === "POST" && r.rule !== "public" && r.read !== true) {
      params.push({ name: IDEMPOTENCY_HEADER, in: "header", required: false, description: "Repeat-safe retries: a repeated key returns the first response.", schema: { type: "string" } });
    }
    if (r.onBehalfOf) {
      const need = r.onBehalfOfRequired ? "required for a service on this route" : r.onBehalfOfOptional ? "optional: without it the service acts as itself" : "required for a service's writes";
      params.push({ name: ON_BEHALF_OF_HEADER, in: "header", required: false, description: `Service tokens only: the user id of the person this request acts for (${need}).`, schema: { type: "string" } });
    }
    const status = String(r.status ?? 200);
    const responses: Record<string, unknown> = {
      [status]: r.sse
        ? { description: "Server-sent events: hello, changed, wake, ping.", content: { "text/event-stream": { schema: { type: "string" } } } }
        : status === "302"
          ? { description: "Redirect." }
          : { description: "OK", content: { "application/json": { schema: r.response ? schema(r.response, "output") : { type: "object" } } } },
    };
    if (r.rule !== "public") responses["401"] = { description: "Login required." };
    if (r.rule === "admin" || r.rule === "events" || r.scope) responses["403"] = { description: "Forbidden." };
    if (r.body) responses["400"] = { description: "Invalid request: { error, details }." };
    const op: Record<string, unknown> = {
      operationId: `${r.method.toLowerCase()}${r.path.replace(/[/:]+([a-zA-Z])/g, (_, ch: string) => ch.toUpperCase()).replace(/[^a-zA-Z]/g, "")}`,
      summary: r.summary,
      description: r.scope ? `${RULE_TEXT[r.rule]} Also service tokens with the scope \`${r.scope}\`.` : RULE_TEXT[r.rule],
      tags: [r.tag],
      ...(params.length ? { parameters: params } : {}),
      ...(r.body ? { requestBody: { required: false, content: { "application/json": { schema: schema(r.body, "input") } } } } : {}),
      responses,
      ...(r.rule === "public" ? { security: [] } : {}),
    };
    paths[path] = { ...(paths[path] ?? {}), [r.method.toLowerCase()]: op };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "mesh hub API",
      version,
      description: "The HTTP API of `mesh hub`. Errors are JSON: { error, details? }. POST routes that write accept an idempotency key header for safe retries.",
    },
    servers: [{ url: "https://mesh.example", description: "your hub (placeholder)" }],
    security: [{ bearer: [] }, { session: [] }],
    components: {
      securitySchemes: {
        bearer: { type: "http", scheme: "bearer", description: "A token from `mesh login`, a machine token, or a service token." },
        session: { type: "apiKey", in: "cookie", name: SESSION_COOKIE, description: "The web dashboard's session (writes must come from the hub's own origin)." },
      },
    },
    tags: [
      { name: "probes" },
      { name: "auth" },
      { name: "daemon", description: "Used by `mesh up` on each machine." },
      { name: "goals" },
      { name: "steps" },
      { name: "questions" },
      { name: "analysis" },
      { name: "admin" },
    ],
    paths,
  };
}
