import { z } from "zod";
import { AcceptPolicy } from "./config.ts";

export const SessionState = z.enum(["working", "needs_you", "idle", "stalled", "ended"]);
export type SessionState = z.infer<typeof SessionState>;

/** What a needs-you session waits for. */
export const Needs = z.enum(["permission", "question", "dialog", "input"]);
export type Needs = z.infer<typeof Needs>;

export const SessionKind = z.enum(["interactive", "background", "print", "unknown"]);
export type SessionKind = z.infer<typeof SessionKind>;

/** The coding agent a session runs in. Absent means Claude Code (records written before v0.2). */
export const AgentKind = z.enum(["claude", "opencode"]);
export type AgentKind = z.infer<typeof AgentKind>;

export function agentOf(s: { agent?: AgentKind | undefined }): AgentKind {
  return s.agent ?? "claude";
}

export const Repo = z.object({ id: z.string(), name: z.string() });

/**
 * RL-62: how the daemon linked a session to its parent session. `ppid`: the parent's pid is in the
 * child's process ancestry; `environ`: the child's environment names the parent
 * (`CLAUDE_CODE_SESSION_ID`, `CLAUDE_PID`); `transcript`: the child's transcript head has a
 * `derived-from` record (`via: subprocess`). The `-unverified` forms: an environ or transcript link that
 * the ppid chain did not confirm while the child ran (the parent may not have started it).
 */
export const ParentVia = z.enum(["ppid", "environ", "transcript", "environ-unverified", "transcript-unverified"]);
export type ParentVia = z.infer<typeof ParentVia>;

/**
 * RL-62: the raw lineage signals the daemon read on a session's first hook (`/proc/<pid>/environ` and
 * the ppid chain), kept so a parent recorded later still links. Local to the daemon.
 */
export const LineageHints = z.object({
  /** `CLAUDE_CODE_SESSION_ID` the process was started with (the parent's Claude session id). */
  claudeSessionId: z.string().optional(),
  /** `CLAUDE_PID` the process was started with (the parent's pid). */
  claudePid: z.number().int().optional(),
  /** The ppid chain, nearest first, at most 10 pids. */
  ancestors: z.array(z.number().int()).max(10),
});
export type LineageHints = z.infer<typeof LineageHints>;

/** RL-62: the Task (Agent tool) subagents a session runs now; they are not sessions of their own. */
export const SessionSubagents = z.object({
  /** Runs with this sid, started, not finished, started within 6 h; the session not ended. */
  running: z.number().int().min(0),
  /** The `agent_type` of each running run that names one (`Explore`, `general-purpose`, …); repeats kept. */
  types: z.array(z.string()),
});
export type SessionSubagents = z.infer<typeof SessionSubagents>;

/** RL-14: one UTC day of a session's time on one step, per state (milliseconds). */
export const DAY_MS = 86_400_000;
export const StateDay = z
  .object({
    day: z.number().int().min(0).multipleOf(DAY_MS),
    workingMs: z.number().int().min(0).max(DAY_MS),
    needsYouMs: z.number().int().min(0).max(DAY_MS),
    idleMs: z.number().int().min(0).max(DAY_MS),
    stalledMs: z.number().int().min(0).max(DAY_MS),
  })
  .refine((d) => d.workingMs + d.needsYouMs + d.idleMs + d.stalledMs <= DAY_MS, "a day holds at most 86400000 ms");
export type StateDay = z.infer<typeof StateDay>;

/** RL-14: a session's closed state time per step (local to the daemon) and the start of its open interval. */
export const SessionStateTime = z.object({ since: z.number(), steps: z.record(z.string(), z.array(StateDay)), notHeld: z.array(z.string()).optional() });
export type SessionStateTime = z.infer<typeof SessionStateTime>;

/** MM-2: what a session or machine is for. Labels use the topic-name syntax. */
export const LABEL_RULE = "a label is 1-40 characters: lowercase letters, digits, '.', '_' or '-', starting with a letter or digit";
export const MAX_LABELS = 10;
export const Label = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/, LABEL_RULE);

/**
 * Normalise labels: a string is split on `,`; each item is trimmed and lowercased; empty items are
 * dropped, repeats removed, the result sorted. The first item that is not a `Label` is an error, as
 * are more than `MAX_LABELS` distinct labels.
 */
export function parseLabels(input: string | readonly string[]): { labels: string[] } | { error: string } {
  const items = typeof input === "string" ? input.split(",") : [...input];
  const set = new Set<string>();
  for (const item of items) {
    const t = item.trim();
    if (t === "") continue;
    const l = t.toLowerCase();
    if (!Label.safeParse(l).success) return { error: `not a label: ${t} (${LABEL_RULE})` };
    set.add(l);
  }
  if (set.size > MAX_LABELS) return { error: `at most ${MAX_LABELS} labels` };
  return { labels: [...set].sort() };
}
export type Repo = z.infer<typeof Repo>;

/** An agent session (Claude Code or OpenCode) as tracked by the local daemon (plan §3.1, §3.3). */
export const Session = z.object({
  /** Stable mesh id; survives /clear, compaction and resume. */
  sid: z.string(),
  /** Absent: Claude Code. */
  agent: AgentKind.optional(),
  /**
   * The agent's own session ids seen for this session (Claude session ids, or OpenCode `ses_…`
   * ids), oldest first; the last one is current. The name predates OpenCode support.
   */
  claudeSessionIds: z.array(z.string()),
  pid: z.number().int().optional(),
  cwd: z.string(),
  repo: Repo.optional(),
  kind: SessionKind,
  name: z.string().optional(),
  /** What the session is for (MM-2), topic-name syntax; absent when none, never []. */
  labels: z.array(Label).max(MAX_LABELS).optional(),
  /** MM-3: per-session accept override; absent = the machine policy applies. */
  accept: AcceptPolicy.optional(),
  /** Short id of a background session (claude attach/stop <id>). */
  bgId: z.string().optional(),
  pane: z.string().optional(),
  tmuxSocket: z.string().optional(),
  state: SessionState,
  needs: Needs.optional(),
  quiet: z.boolean(),
  model: z.string().optional(),
  /** From the last Stop hook. */
  effort: z.string().optional(),
  permissionMode: z.string().optional(),
  startedAt: z.number(),
  lastEventAt: z.number(),
  /**
   * Earliest moment the hook that set the current state could have run. A late async hook that
   * certainly ran before it does not change the state (hooks v2, X-Mesh-At).
   */
  stateAt: z.number().optional(),
  /** Version of the hook commands this session's last hook came from (1 = before versioning). */
  hooksVersion: z.number().int().optional(),
  /** OpenCode: version of the mesh plugin that reported this session. */
  pluginVersion: z.number().int().optional(),
  lastTurnStartAt: z.number().optional(),
  lastStopAt: z.number().optional(),
  /** Short preview of the last assistant message (local only). */
  lastMessage: z.string().optional(),
  transcriptPath: z.string().optional(),
  transcriptMtime: z.number().optional(),
  /**
   * Bash tool commands the session's Claude runs now (a build, a test run, a command sent to the
   * background), at the last sample; absent when none. A running command keeps the session working.
   */
  shells: z.number().int().min(1).optional(),
  /**
   * The context the session used on its last call (input + cache read + cache write tokens of the
   * last main-chain assistant message in its transcript); absent until the daemon read one.
   */
  ctxTokens: z.number().int().min(0).optional(),
  turns: z.number().int(),
  humanPrompts: z.number().int(),
  /** Latest `claude agents --json` view of this session. */
  observed: z
    .object({ at: z.number(), status: z.string().optional(), waitingFor: z.string().optional(), state: z.string().optional() })
    .optional(),
  seenByReconciler: z.boolean(),
  /**
   * RL-37: the session's process is stopped by job control (Ctrl+Z in its shell); its pane, if any,
   * shows whatever runs in the foreground now. Absent when not stopped or unknown (no /proc).
   */
  suspended: z.boolean().optional(),
  /**
   * A window `mesh run` opened whose Claude hasn't sent a hook yet (it may be waiting at the folder
   * trust prompt). The first hook from that pane adopts this record.
   */
  launching: z.boolean().optional(),
  endedAt: z.number().optional(),
  endedReason: z.string().optional(),
  /** Mesh step this session holds. */
  step: z.string().optional(),
  /** Autopilot level (plan §3.6). */
  autopilot: z.enum(["off", "nudge", "chain"]).optional(),
  /** Autopilot nudges sent for the current step, and whether it escalated to the person. */
  nudges: z.number().int().optional(),
  escalated: z.boolean().optional(),
  /** The agent called mesh_ask during this turn: the turn ends waiting for an answer. */
  asked: z.boolean().optional(),
  /** RL-14: when the session entered its current state (unset until its first state change after the upgrade). */
  stateSince: z.number().optional(),
  /** RL-14: state time per step; local to the daemon (never synced in a session record, never stored by the hub). */
  stateTime: SessionStateTime.optional(),
  /**
   * RL-45 REQ-AS-10: the session is the aide's role session. Only the daemon sets it, at the binding;
   * a hook or a sync never sets it. The hub's suggest ranking skips such a session.
   */
  role: z.enum(["aide"]).optional(),
  /**
   * RL-57 D1: the Claude Code version this session's process runs (`/proc/<pid>/exe`, else the
   * transcript's last `version`); absent when unknown. Local to the daemon: never synced to the hub.
   */
  claudeVersion: z.string().optional(),
  /**
   * RL-57 D3: `claudeVersion` is older than the installed Claude Code. Absent or false when the
   * running version or the installed one is unknown. Local to the daemon: never synced to the hub.
   */
  claudeOutdated: z.boolean().optional(),
  /**
   * Remote Control is connected on this session (Claude Code's `sessions/<pid>.json` has a
   * `bridgeSessionId`); false when that file says it is not; absent when unknown. Local to the daemon:
   * never synced to the hub.
   */
  remoteControl: z.boolean().optional(),
  /**
   * RL-62: the sid of the session that started this one (a `claude -p` child, say); absent when none
   * is known. Once set it stays, even after the parent ends. Local to the daemon: never synced to the hub.
   */
  parent: z.string().optional(),
  /** RL-62: how `parent` was found; set with it. Local to the daemon. */
  parentVia: ParentVia.optional(),
  /** RL-62: Task subagents running now; absent when unknown or none. Local to the daemon. */
  subagents: SessionSubagents.optional(),
  /** RL-62: the raw signals read on the first hook to find `parent`. Local to the daemon. */
  lineageHints: LineageHints.optional(),
  /**
   * RL-62: the transcript path `ctxTokens` was read from; `ctxTokens` is kept only while
   * `transcriptPath` equals it. Local to the daemon.
   */
  ctxPath: z.string().optional(),
  /** When a hook last named `model`; an older transcript message does not replace it. Local to the daemon. */
  modelAt: z.number().optional(),
});
export type Session = z.infer<typeof Session>;

export const MessageState = z.enum(["pending", "delivered", "failed"]);
export type MessageState = z.infer<typeof MessageState>;

export const Message = z.object({
  id: z.number().int(),
  sid: z.string(),
  text: z.string(),
  state: MessageState,
  method: z.string().optional(),
  createdAt: z.number(),
  deliveredAt: z.number().optional(),
  error: z.string().optional(),
  /** Id of the hub message this came from (plan §5.4). */
  hubId: z.number().int().optional(),
  /** The hub (its URL) that `hubId` is an id of; absent on rows from before ids were namespaced. */
  hub: z.string().optional(),
});
export type Message = z.infer<typeof Message>;

/** GET /local/sessions. RL-44: `aide`, the sids of the live role sessions (`mesh ls` marks them). */
export const SessionsResponse = z.object({ sessions: z.array(Session), messages: z.array(Message), aide: z.array(z.string()).optional() });
export type SessionsResponse = z.infer<typeof SessionsResponse>;

/** Reply of `POST /local/labels` (MM-2). `unknown`: labels that are not defined topics; absent when no hub could be asked. */
export type LabelsResult =
  | { session: Session; unknown?: string[] | undefined }
  | { cwd: string; labels: string[]; unknown?: string[] | undefined };

/** POST /local/say */
export const SayRequest = z.object({ target: z.string().min(1), text: z.string().min(1).max(8000) });
export type SayRequest = z.infer<typeof SayRequest>;
/** `mesh run` opened a tmux window for Claude (POST /local/launch). */
export const LaunchRequest = z.object({
  pane: z.string().regex(/^%\d+$/),
  tmuxSocket: z.string().optional(),
  cwd: z.string().min(1),
  name: z.string().optional(),
  step: z.string().optional(),
  agent: AgentKind.optional(),
});
export type LaunchRequest = z.infer<typeof LaunchRequest>;
export const SayResponse = z.object({ message: Message, sid: z.string() });
