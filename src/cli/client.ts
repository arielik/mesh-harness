import { randomUUID } from "node:crypto";
import { z } from "zod";
import { CALL_TIMEOUT_MS, DaemonConnectionLost, DaemonHttpError, DaemonTimeout, DaemonUnreachable } from "./daemon-call.ts";
import { attentionOf, READ_TIMEOUT_MS } from "./daemon-read.ts";
import { HelloEvent, LOCAL_EVENT_TYPES, type LocalEvent } from "../protocol/local-events.ts";
import type { ActivityFeedView, PreviewView } from "../protocol/views.ts";
import type { ActRefusal, ActReply, Attention, AttentionAct } from "../protocol/index.ts";
import { KEY_HEADER, Proposal, SayResponse, type RunActivityView, type RunFile, type UpdateCheckOffReason, type UpdateInfo, Session, SessionsResponse, type DaemonConfig, type FleetPause, type FleetView, type LaunchRequest, type OfferView, type Step, type DebriefList, type PulseList, type RevertResult, type TurnOrigin, type RestartCode, type DispatchRepos, type DispatchRequest, type DispatchTargetView, type DispatchView, type AccountUsage } from "../protocol/index.ts";

// RL-60: the error classes live with the request code (daemon-call.ts, no zod); every caller keeps importing them from here.
export { DaemonConnectionLost, DaemonHttpError, DaemonTimeout, DaemonUnreachable } from "./daemon-call.ts";

/** RL-43: the reply of `GET /local/read/:view` (REQ-SR-2). */
export interface ReadReply {
  view: string;
  at: number;
  offline: boolean;
  text: string;
  json?: unknown;
  authored: string[];
}

/** RL-43: the default wait of `DaemonClient.read` (RL-61: defined in daemon-read.ts). */
export { READ_TIMEOUT_MS } from "./daemon-read.ts";
/** RL-46 REQ-TP-1: the wait of `proposalDecide`. */
const DECIDE_TIMEOUT_MS = 30_000;
/** RL-48 REQ-PIN-10: the wait of `aideMove` and `aideRelease` (the daemon waits for the hub up to 10 s). */
const PIN_TIMEOUT_MS = 15_000;
/**
 * RL-49 REQ-TS-5: the wait of `aideStart`, `aideStop` and `aideRestart`. The reply is the state after
 * the action; the longest normal path (a hung tmux on each call) is about 118 s.
 */
export const AIDE_STATE_TIMEOUT_MS = 150_000;

const isTimeout = (e: unknown): boolean => e instanceof Error && (e.name === "TimeoutError" || (e.cause instanceof Error && e.cause.name === "TimeoutError"));

/**
 * HTTP client for the local daemon API (plan §6.1). It stays on fetch (the tests stub fetch to see and shape
 * its calls); `mesh ls` makes its one call with `daemonCall` (daemon-call.ts), which keeps these error texts.
 */
export class DaemonClient {
  private base: string;
  private key: string;
  private port: number;
  private readTimeoutMs: number;

  /** `readTimeoutMs`: RL-43, the wait of `read` (default 30 s; tests set it lower). */
  constructor(config: Pick<DaemonConfig, "port" | "key">, opts: { readTimeoutMs?: number | undefined } = {}) {
    this.port = config.port;
    this.base = `http://127.0.0.1:${config.port}`;
    this.key = config.key;
    this.readTimeoutMs = opts.readTimeoutMs ?? READ_TIMEOUT_MS;
  }

  private async call(method: string, path: string, body?: unknown, timeoutMs = CALL_TIMEOUT_MS): Promise<unknown> {
    let res: Response;
    let json: { error?: string };
    try {
      res = await fetch(this.base + path, {
        method,
        headers: { [KEY_HEADER]: this.key, "content-type": "application/json" },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      json = (await res.json().catch((e: unknown) => {
        if (isTimeout(e)) throw e;
        // A body that is not JSON (or none: a 204, an empty success) reads as {}.
        if (e instanceof SyntaxError) return {};
        // RL-61: the body stream failed (undici "terminated": the connection closed before the
        // content-length or the last chunk), so the reply was cut off, not empty.
        throw new DaemonConnectionLost(this.port);
      })) as { error?: string };
    } catch (e) {
      // RL-43: a timeout is a daemon that runs and does not answer; anything else is no daemon.
      if (isTimeout(e)) throw new DaemonTimeout(timeoutMs);
      if (e instanceof DaemonConnectionLost) throw e;
      throw new DaemonUnreachable(this.port);
    }
    if (!res.ok) throw new DaemonHttpError(res.status, typeof json.error === "string" ? json.error : `daemon returned ${res.status}`, json);
    return json;
  }

  /** RL-43: one status read (`GET /local/read/:view`), waiting `readTimeoutMs`. */
  async read(view: string, args: Record<string, string>, format: "text" | "json"): Promise<ReadReply> {
    const q = new URLSearchParams({ ...args, ...(format === "json" ? { format } : {}) }).toString();
    return (await this.call("GET", `/local/read/${encodeURIComponent(view)}${q ? `?${q}` : ""}`, undefined, this.readTimeoutMs)) as ReadReply;
  }

  /** RL-44 REQ-AD-6: a ticket for one aide launch. */
  async aideTicket(body: { cwd?: string; claudeVersion: string; claudeConfigDir: string; aideHome: string }): Promise<{ ticket: string; sessionId: string; argv: string[]; env: Record<string, string>; cwd: string; notices: string[] }> {
    return (await this.call("POST", "/local/aide/ticket", body)) as { ticket: string; sessionId: string; argv: string[]; env: Record<string, string>; cwd: string; notices: string[] };
  }

  /**
   * RL-44 REQ-AD-15: the reply of `GET /local/aide` as the daemon sends it, with no field removed
   * (`mesh aide status --json` prints it). `aide()` gives the same reply, checked.
   */
  async aideStatus(): Promise<Record<string, unknown>> {
    return (await this.call("GET", "/local/aide")) as Record<string, unknown>;
  }

  async health(): Promise<{ ok: boolean; sessions: number }> {
    return (await this.call("GET", "/local/health")) as { ok: boolean; sessions: number };
  }

  async sessions(): Promise<SessionsResponse> {
    return SessionsResponse.parse(await this.call("GET", "/local/sessions"));
  }

  async reconcile(): Promise<SessionsResponse> {
    return SessionsResponse.parse(await this.call("POST", "/local/reconcile"));
  }

  /** RL-67 REQ-DP-3: the checkouts under `aide.roots`. A daemon before RL-67 answers 404. */
  async dispatchRepos(): Promise<DispatchRepos> {
    return (await this.call("GET", "/local/dispatch/repos", undefined, 20_000)) as DispatchRepos;
  }

  /** RL-67 REQ-DP-7: one text to 1 to 8 targets; answers when the rows are written. 409 `dispatch-confirm`: ask, then send `confirmed`. */
  async dispatch(req: DispatchRequest): Promise<{ id: number; targets: DispatchTargetView[] }> {
    return (await this.call("POST", "/local/dispatch", req, 30_000)) as { id: number; targets: DispatchTargetView[] };
  }

  async say(target: string, text: string) {
    return SayResponse.parse(await this.call("POST", "/local/say", { target, text }));
  }

  /**
   * RL-39: kill a session's Claude. No scope: a suspended (Ctrl+Z) one only. `idle`: also an idle one (the `x` key);
   * `any`: any live one (the `X` key). A daemon before 0.1.90 knows no scope and kills only a suspended session.
   */
  async kill(sid: string, scope?: "idle" | "any"): Promise<{ session: Session; signal: "SIGTERM" | "SIGKILL" }> {
    const r = (await this.call("POST", "/local/kill", { sid, ...(scope ? { scope } : {}) })) as { session: unknown; signal: "SIGTERM" | "SIGKILL" };
    return { session: Session.parse(r.session), signal: r.signal };
  }

  async autopilot(target: string, level: "off" | "nudge" | "chain"): Promise<Session> {
    return Session.parse(await this.call("POST", "/local/autopilot", { target, level }));
  }

  /** MM-2: set, add or remove a live session's labels (remembered for its checkout too). */
  async labels(target: string, labels: string[], mode: "set" | "add" | "rm"): Promise<{ session: Session; unknown?: string[] }> {
    const r = (await this.call("POST", "/local/labels", { target, labels, mode })) as { session: unknown; unknown?: string[] };
    return { session: Session.parse(r.session), ...(r.unknown ? { unknown: r.unknown } : {}) };
  }

  /** MM-2: remember labels for the checkout of `cwd`; a session recorded there afterwards gets them. */
  async rememberLabels(cwd: string, labels: string[]): Promise<{ cwd: string; labels: string[]; unknown?: string[] }> {
    return (await this.call("POST", "/local/labels", { cwd, labels })) as { cwd: string; labels: string[]; unknown?: string[] };
  }

  async next(target: string): Promise<{ step?: string; message: string }> {
    return (await this.call("POST", "/local/next", { target })) as { step?: string; message: string };
  }

  async goals(): Promise<{ id: string; title: string; state: string; owner: string; done: number; total: number; holders: string[] }[]> {
    return ((await this.call("GET", "/local/goals")) as { goals: { id: string; title: string; state: string; owner: string; done: number; total: number; holders: string[] }[] }).goals;
  }

  /** RL-3: the hub's pulses, with the state of the goals their recent slots name, through the daemon. */
  async pulses(): Promise<PulseList> {
    return (await this.call("GET", "/local/pulses")) as PulseList;
  }

  /** MM-1: the hub's GET /v1/fleet, through the daemon. */
  async fleet(): Promise<FleetView> {
    return (await this.call("GET", "/local/fleet")) as FleetView;
  }

  /** MM-3: accept an offered step for a session of this machine (`target`, else one the daemon picks). */
  async accept(step: string, target?: string): Promise<{ step: string; sid: string; message: string }> {
    return (await this.call("POST", "/local/accept", { step, ...(target ? { target } : {}) })) as { step: string; sid: string; message: string };
  }

  /** MM-3: open offers to this machine. */
  async offers(): Promise<OfferView[]> {
    return ((await this.call("GET", "/local/offers")) as { offers: OfferView[] }).offers;
  }

  /** RL-4: the caller's debriefs and their revertable debrief decisions (the hub's `GET /v1/debriefs`). */
  async debriefs(): Promise<DebriefList> {
    return (await this.call("GET", "/local/debriefs")) as DebriefList;
  }

  /** RL-4: revert a debrief decision. */
  async revert(step: string, fingerprint: string): Promise<RevertResult> {
    return (await this.call("POST", "/local/revert", { step, fingerprint })) as RevertResult;
  }

  /** MM-3: decline an offer. */
  async decline(step: string, note?: string): Promise<{ step: Step }> {
    return (await this.call("POST", "/local/decline", { step, ...(note ? { note } : {}) })) as { step: Step };
  }

  /** MM-3: set a session's accept override, or with null clear it. */
  async sessionAccept(target: string, accept: string[] | null): Promise<Session> {
    return Session.parse(((await this.call("POST", "/local/session-accept", { target, accept })) as { session: unknown }).session);
  }

  /** Tell the daemon about a window `mesh run` opened for Claude. */
  async launch(l: LaunchRequest): Promise<{ session: Session | null }> {
    return (await this.call("POST", "/local/launch", l)) as { session: Session | null };
  }

  /** RL-57 §4.3: the daemon logs `restart <sid> <code>` (no prompt text). An older daemon: DaemonHttpError 404. */
  async restartLog(sid: string, code: RestartCode): Promise<void> {
    await this.call("POST", "/local/claude-restart", { sid, code });
  }

  async status(): Promise<DaemonStatus> {
    return (await this.call("GET", "/local/status")) as DaemonStatus;
  }

  /**
   * RL-33: ask the daemon to look for a release now (at most once per 60 s; else its cached answer).
   * Checks that are off throw a DaemonHttpError 409 whose body has `reason` (UpdateCheckOffReason).
   */
  async updateCheck(): Promise<{ checkedAt: number; update?: UpdateInfo; error?: string }> {
    return (await this.call("POST", "/local/update-check")) as { checkedAt: number; update?: UpdateInfo; error?: string };
  }

  /** RL-33: the daemon restarts itself in place on the installed mesh (202). An older daemon: DaemonHttpError 404; too soon: 429. */
  async restart(): Promise<{ restarting: boolean; pid: number }> {
    return (await this.call("POST", "/local/restart")) as { restarting: boolean; pid: number };
  }

  /** RL-1: the daemon's headless runs (RL-33 counts the live ones). */
  async runs(): Promise<RunFile[]> {
    return ((await this.call("GET", "/local/runs")) as { runs?: RunFile[] }).runs ?? [];
  }

  /** RL-54: a headless run's live activity, by `run` (a run of this machine) or `step`. */
  async activity(q: { run?: string; step?: string; after: number; limit?: number }): Promise<RunActivityView> {
    const p = new URLSearchParams();
    if (q.run !== undefined) p.set("run", q.run);
    if (q.step !== undefined) p.set("step", q.step);
    p.set("after", String(q.after));
    if (q.limit !== undefined) p.set("limit", String(q.limit));
    return (await this.call("GET", `/local/activity?${p.toString()}`)) as RunActivityView;
  }

  // ----- RL-59 WP7: the read views of the Detail layout (src/daemon/views.ts). -----

  /** RL-59 WP7: recent events that concern you (scope "mine"), newest first, at most 50; the daemon caches the hub part 30 s. */
  async activityFeed(): Promise<ActivityFeedView> {
    return (await this.call("GET", "/local/views/activity")) as ActivityFeedView;
  }

  /** RL-59 WP7: the last `lines` (1 to 200, default 20) lines of a session's tmux pane, SGR colour kept. */
  async preview(sid: string, lines = 20): Promise<PreviewView> {
    return (await this.call("GET", `/local/views/preview?${new URLSearchParams({ sid, lines: String(lines) }).toString()}`)) as PreviewView;
  }

  // ----- RL-59 WP7 end -----

  // ----- RL-45 begin (docs/specs/RL-45.md REQ-TU-1): the aide routes. -----
  // `aide`, `aideNotes` and `instructionDecide` are RL-44 routes (REQ-AD-13, REQ-AD-15), checked with
  // the schemas of this block. `mesh aide notes` uses them too (RL-45-diff-tui r3 M1).

  /** Parse a reply with `schema`; a reply that does not parse is a 502 (REQ-TU-1). */
  private parsed<T>(schema: z.ZodType<T>, body: unknown, path: string): T {
    const r = schema.safeParse(body);
    if (!r.success) throw new DaemonHttpError(502, `the daemon's reply to ${path} does not parse`, { error: r.error.message });
    return r.data;
  }

  /** RL-44 REQ-AD-15 and RL-45 REQ-AS-9: `GET /local/aide`. */
  async aide(): Promise<AideView> {
    return this.parsed(AideView, await this.aideStatus(), "/local/aide");
  }

  /** RL-44 REQ-AD-13: `GET /local/aide/notes`. */
  async aideNotes(): Promise<AideNotes> {
    return this.parsed(AideNotes, await this.call("GET", "/local/aide/notes"), "/local/aide/notes");
  }

  /** RL-44 REQ-AD-13: keep or reject a pending standing instruction. */
  async instructionDecide(id: number, decision: "keep" | "reject"): Promise<AideDecision> {
    return this.parsed(AideDecision, await this.call("POST", "/local/aide/instruction-decide", { id, decision }), "/local/aide/instruction-decide");
  }

  /** REQ-AS-5: ask the aide. `pid`: the asking process, for the origin (C-7). */
  async aideAsk(text: string, source: "tui" | "cli", pid?: number): Promise<AideAskReply> {
    return this.parsed(AideAskReply, await this.call("POST", "/local/aide/ask", { text, source, ...(pid !== undefined ? { pid } : {}) }), "/local/aide/ask");
  }

  /** REQ-AS-9: the turns with `id > since`, the newest `limit` of them, oldest first. */
  async aideTurns(o: { since?: number; limit?: number } = {}): Promise<{ turns: AideTurn[] }> {
    const q = new URLSearchParams({ ...(o.since !== undefined ? { since: String(o.since) } : {}), ...(o.limit !== undefined ? { limit: String(o.limit) } : {}) }).toString();
    return this.parsed(AideTurns, await this.call("GET", `/local/aide/turns${q ? `?${q}` : ""}`), "/local/aide/turns");
  }

  /** REQ-AS-9: one turn; 404 `turn-unknown`. */
  async aideTurn(id: number): Promise<{ turn: AideTurn }> {
    return this.parsed(AideTurnReply, await this.call("GET", `/local/aide/turns/${id}`), "/local/aide/turns/:id");
  }

  /** REQ-AS-9: start the supervised aide. */
  async aideStart(): Promise<{ state: AideState }> {
    return this.parsed(AideStateReply, await this.call("POST", "/local/aide/start", undefined, AIDE_STATE_TIMEOUT_MS), "/local/aide/start");
  }

  /** REQ-AS-9: stop the supervised aide. */
  async aideStop(): Promise<{ state: AideState }> {
    return this.parsed(AideStateReply, await this.call("POST", "/local/aide/stop", undefined, AIDE_STATE_TIMEOUT_MS), "/local/aide/stop");
  }

  /** REQ-AS-9: restart the supervised aide at its next idle moment. */
  async aideRestart(): Promise<{ state: AideState }> {
    return this.parsed(AideStateReply, await this.call("POST", "/local/aide/restart", undefined, AIDE_STATE_TIMEOUT_MS), "/local/aide/restart");
  }

  // ----- RL-48 (docs/specs/RL-48.md REQ-PIN-10): the aide pin routes (REQ-PIN-9). -----

  /** `POST /local/aide/move`: move the aide pin to this machine. */
  async aideMove(): Promise<{ pin: AidePinState; previous?: { machine: string; name: string } | undefined }> {
    return this.parsed(AideMoveReply, await this.call("POST", "/local/aide/move", {}, PIN_TIMEOUT_MS), "/local/aide/move");
  }

  /** `POST /local/aide/release`: release the aide pin of this machine. */
  async aideRelease(): Promise<{ pin: AidePinState }> {
    return this.parsed(AideReleaseReply, await this.call("POST", "/local/aide/release", {}, PIN_TIMEOUT_MS), "/local/aide/release");
  }

  // ----- RL-46 (docs/specs/RL-46.md REQ-TP-1): the proposal routes (REQ-PR-5, REQ-PR-8). -----

  /** `GET /local/proposals`: the open ones (default), or with `all` the newest 50. */
  async proposals(state: "open" | "all" = "open"): Promise<{ proposals: AideProposal[]; newer?: number | undefined }> {
    return this.parsed(AideProposals, await this.call("GET", `/local/proposals?state=${state}`), "/local/proposals");
  }

  /** `POST /local/proposal-decide`. 30 s: an executor can wait for the hub or for a kill's grace time. */
  async proposalDecide(id: number, decision: "confirm" | "reject", surface: "tui" | "cli", o: { reason?: string; pid?: number } = {}): Promise<{ proposal: AideProposal }> {
    const body = { id, decision, surface, ...(o.pid !== undefined ? { pid: o.pid } : {}), ...(o.reason !== undefined ? { reason: o.reason } : {}) };
    return this.parsed(AideProposalReply, await this.call("POST", "/local/proposal-decide", body, DECIDE_TIMEOUT_MS), "/local/proposal-decide");
  }

  /** `POST /local/proposal-hold`: take (or with `release`, end) the 60 s hold of an open proposal. */
  async proposalHold(id: number, release?: boolean): Promise<void> {
    await this.call("POST", "/local/proposal-hold", { id, ...(release === true ? { release: true } : {}) });
  }

  /** REQ-AS-8: is `pid` (or one of its ancestors) a live session of this daemon. */
  async inSession(pid: number): Promise<{ inSession: boolean; sid?: string | undefined }> {
    return this.parsed(InSessionReply, await this.call("GET", `/local/in-session?pid=${encodeURIComponent(String(pid))}`), "/local/in-session");
  }

  // ---------- RL-59 WP3 GET /local/events ----------
  /**
   * Follow the daemon's event stream: `onEvent` gets `hello` (a full snapshot; replace all state),
   * then changes in `rev` order. Reconnects with backoff after a dropped stream, a daemon restart, a
   * `rev` gap, 35 s of silence or a clock jump (sleep), each time with a new `hello`. An older daemon
   * (404) ends in state `unsupported` and a full one (429) is `busy` until a retry gets in: poll
   * `/local/sessions` in both. Call `close()` to stop.
   */
  events(onEvent: (e: LocalEvent) => void, opts: EventsOptions = {}): EventsHandle {
    return followEvents(this.base, this.key, onEvent, opts);
  }
  // ---------- end RL-59 WP3 ----------

  // ----- RL-59 WP4: the attention list and `POST /local/act` (hub decisions through the daemon). -----

  /** The personal attention list (`GET /local/read/attention?format=json`); null when the hub is offline. */
  async attention(): Promise<Attention[] | null> {
    return attentionOf(await this.read("attention", {}, "json"));
  }

  /**
   * `POST /local/act`: one hub decision on an attention item, as the daemon's hub login. A refusal of
   * the act itself (`act-*`: stale, gone, mismatch, hub too old, CLI only) is returned with `ok: false`;
   * any other error (no daemon, no hub login, a hub refusal) throws.
   */
  async act(body: ActBody): Promise<ActResult> {
    try {
      // RL-59 F1 N7: one key per decision; a caller that retries passes the same `idemKey`.
      const idemKey = body.idemKey ?? randomUUID();
      return (await this.call("POST", "/local/act", { ...body, idemKey, surface: body.surface ?? "tui" }, DECIDE_TIMEOUT_MS)) as ActResult;
    } catch (e) {
      if (e instanceof DaemonHttpError && typeof e.body.code === "string" && e.body.code.startsWith("act-")) return { ...(e.body as unknown as ActRefusal), ok: false, status: e.status };
      throw e;
    }
  }
}

/** RL-59 WP4: the body of `DaemonClient.act` (`surface` defaults to `tui`). */
export interface ActBody {
  action: AttentionAct;
  key: string;
  planVersion?: number | undefined;
  text?: string | undefined;
  surface?: "tui" | undefined;
  /** RL-59 F1 N7: the decision's idempotency key (made here when absent); a retry passes the same one. */
  idemKey?: string | undefined;
  /** RL-59 F1 N4: false: the daemon does not read the attention list again after the act. */
  reread?: boolean | undefined;
}
/** RL-59 WP4: what `DaemonClient.act` resolves. */
export type ActResult = (ActReply & { ok: true }) | (ActRefusal & { ok: false; status: number });

/** RL-46 REQ-TP-1: a proposal as the routes give it (the `Proposal` of REQ-PR-1; unknown keys are left out). */
export const AideProposal = Proposal;
export type AideProposal = z.infer<typeof AideProposal>;
/**
 * RL-67 (Rollout): the rows this mesh can read. A row it cannot (an action of a newer daemon) is counted in `newer`
 * and does not hide the others.
 */
const AideProposals = z.object({ proposals: z.array(z.unknown()) }).transform((r) => {
  const read = r.proposals.map((p) => AideProposal.safeParse(p));
  const proposals = read.flatMap((p) => (p.success ? [p.data] : []));
  const newer = read.length - proposals.length;
  return { proposals, ...(newer > 0 ? { newer } : {}) };
});
/** RL-67: what the lists say about the rows they leave out. */
export const newerProposalsText = (n: number): string => `${n} proposal${n === 1 ? " needs" : "s need"} a newer mesh (mesh upgrade)`;
const AideProposalReply = z.object({ proposal: AideProposal });

/** RL-45 REQ-TU-1: the state names of `GET /local/aide` (REQ-AS-9). */
export const AideState = z.enum(["off", "stopped", "starting", "idle", "working", "suspended", "terminal", "down"]);
export type AideState = z.infer<typeof AideState>;

/**
 * RL-47 REQ-DT-1, A1 (a): an origin and a source are read as text, so an origin or a source of a
 * later release does not make a reply fail. The types name the values of this release.
 */
const OriginText = z.string() as unknown as z.ZodType<TurnOrigin>;
export type AideTurnSource = "tui" | "cli" | "restart" | "digest";
const SourceText = z.string() as unknown as z.ZodType<AideTurnSource>;

/** RL-45 REQ-AS-9: a turn of the aide. `question` and `answer` are null when retention removed them. */
export const AideTurn = z.object({
  id: z.number().int(),
  at: z.number(),
  origin: OriginText,
  source: SourceText.optional(),
  question: z.string().nullish(),
  answer: z.string().nullish(),
  state: z.enum(["queued", "running", "answered", "failed", "expired", "dropped"]),
  views: z.array(z.string()),
  startedAt: z.number().optional(),
  endedAt: z.number().optional(),
  reason: z.string().optional(),
  askedFrom: z.string().optional(),
});
export type AideTurn = z.infer<typeof AideTurn>;

/** RL-48 REQ-PIN-9: the `pin` of `GET /local/aide`. */
export const AidePinState = z.object({
  state: z.enum(["here", "elsewhere", "free", "local"]),
  machine: z.string().optional(),
  name: z.string().optional(),
  since: z.number().optional(),
  reason: z.string().optional(),
});
export type AidePinState = z.infer<typeof AidePinState>;
const AideMoveReply = z.object({ pin: AidePinState, previous: z.object({ machine: z.string(), name: z.string() }).optional() });
const AideReleaseReply = z.object({ pin: AidePinState });

/** RL-47 REQ-DG-9: the `digest` field of `GET /local/aide`. */
export const AideDigestView = z.object({ every: z.number(), reason: z.string().optional(), lastAt: z.number().optional(), nextAt: z.number().optional(), skip: z.number(), pending: z.boolean() });
export type AideDigestView = z.infer<typeof AideDigestView>;

/**
 * RL-44 REQ-AD-15 `GET /local/aide`, with the additions of RL-45 REQ-AS-9 (all optional, so the reply
 * of an RL-44 daemon parses). `maxContext` and `digest` are read when a daemon gives them.
 */
export const AideView = z.object({
  enabled: z.boolean(),
  state: AideState,
  reason: z.string().optional(),
  sid: z.string().optional(),
  pane: z.string().optional(),
  cwd: z.string().optional(),
  ctxTokens: z.number().optional(),
  startedAt: z.number().optional(),
  turnsToday: z.number(),
  wakes: z.object({ hour: z.number(), day: z.number(), usedHour: z.number(), usedDay: z.number() }).optional(),
  packs: z.array(z.string()),
  openProposals: z.number(),
  maxContext: z.number().optional(),
  /**
   * RL-47 REQ-DG-9: present only when digests are on. RL-45 typed this field as text, which no daemon
   * sent; the text form stays in the type, so the TUI of RL-45 reads as before (REQ-DT-3).
   */
  digest: z.union([AideDigestView, z.string()]).optional(),
  mode: z.enum(["terminal", "supervised"]).optional(),
  tmuxSocket: z.string().optional(),
  queued: z.number().optional(),
  turn: z.object({ id: z.number(), startedAt: z.number() }).optional(),
  lastTurn: z.object({ id: z.number(), state: AideTurn.shape.state, endedAt: z.number().optional(), origin: OriginText.optional() }).optional(),
  restartAt: z.number().optional(),
  notices: z.array(z.string()).optional(),
  preflight: z.object({ tmux: z.boolean(), claude: z.string().optional(), claudeOk: z.boolean() }).optional(),
  /** RL-48 REQ-PIN-9: the aide pin, from the daemon's cache. */
  pin: AidePinState.optional(),
});
export type AideView = z.infer<typeof AideView>;

/** RL-44 REQ-AD-13: a standing instruction (pending or kept). */
export const AideInstruction = z.object({
  id: z.number().int(),
  op: z.enum(["instruct", "forget"]),
  text: z.string(),
  target: z.number().int().optional(),
  at: z.number(),
  from: OriginText,
  state: z.enum(["pending", "kept"]),
});
export type AideInstruction = z.infer<typeof AideInstruction>;

/** RL-44 REQ-AD-13 `GET /local/aide/notes`. */
export const AideNotes = z.object({
  instructions: z.array(AideInstruction),
  notes: z.array(z.object({ id: z.number().int(), text: z.string(), origin: OriginText, after: z.array(z.string()), at: z.number() })),
});
export type AideNotes = z.infer<typeof AideNotes>;

/** RL-44 REQ-AD-13: the reply of `POST /local/aide/instruction-decide`. */
export const AideDecision = z.object({ instruction: AideInstruction, result: z.enum(["kept", "forgotten", "rejected"]).optional() });
export type AideDecision = z.infer<typeof AideDecision>;

/** RL-45 REQ-AS-5: the reply of `POST /local/aide/ask`. */
export const AideAskReply = z.object({ turn: z.number().int(), origin: OriginText, queued: z.boolean() });
export type AideAskReply = z.infer<typeof AideAskReply>;

const AideTurns = z.object({ turns: z.array(AideTurn) });
const AideTurnReply = z.object({ turn: AideTurn });
const AideStateReply = z.object({ state: AideState });
const InSessionReply = z.object({ inSession: z.boolean(), sid: z.string().optional() });
// ----- RL-45 end -----

/** RL-33: the `reason` of a 409 from `POST /local/update-check`, when it is one. */
export function updateCheckOffReason(e: unknown): UpdateCheckOffReason | undefined {
  if (!(e instanceof DaemonHttpError) || e.status !== 409) return undefined;
  const r = e.body.reason;
  return r === "config" || r === "env" || r === "checkout" || r === "version" ? r : undefined;
}

export interface DaemonStatus {
  hub: string;
  mode?: "team" | "solo" | "none";
  user?: string;
  outbox: number;
  queued?: number;
  offlineSince?: number;
  hubUrl?: string;
  /** The hub credentials.json names while it holds no usable login (missing from older daemons). */
  loginHub?: string;
  error?: string;
  host: string;
  /** Open sessions whose hooks come from an older mesh (missing from older daemons). */
  oldHooks?: number;
  /** Live OpenCode sessions reported by an older mesh plugin. */
  oldPlugin?: number;
  /** RL-24: the fleet pause of the hub's last sync reply (missing from older daemons). */
  fleetPaused?: FleetPause;
  /** RL-33: the daemon's version, process id and Node (missing from daemons older than 0.1.51). */
  version?: string;
  pid?: number;
  node?: string;
  /** The daemon's Node binary (`process.execPath`; missing from daemons older than 0.1.94): `mesh upgrade` can run on it. */
  nodePath?: string;
  /** RL-33: new at every start of the daemon (in place or not), so a restart shows even on the same version and pid. */
  bootId?: string;
  /** RL-33: why the daemon makes no release checks, when it makes none. */
  updateOff?: UpdateCheckOffReason;
  /** RL-33: a release newer than the daemon, when one is known. */
  update?: UpdateInfo;
  /**
   * RL-57 D2: the Claude Code installed on the daemon's PATH, as the daemon last read it, and whether
   * its `--help` lists `--remote-control` (missing from older daemons and before the first read).
   */
  claude?: { version: string; remoteControl: boolean };
  /** RL-67 REQ-DP-16: the open dispatches (absent when none, and from older daemons). */
  dispatches?: DispatchView[];
  /** The account's plan usage from the last status line that gave it (missing from older daemons and before the first). */
  usage?: AccountUsage;
}

// ---------- RL-59 WP3: the event stream client ----------

/** `connecting`, `open` (a hello arrived), `down` (waiting to reconnect), `busy` (429), `unsupported` (404, final), `closed` (final). */
export type EventsState = "connecting" | "open" | "down" | "busy" | "unsupported" | "closed";

export interface EventsOptions {
  /** Each state change; `detail` says why for `down`, `busy` and `unsupported`. */
  onState?(state: EventsState, detail?: string): void;
  /** First reconnect wait (default 500 ms), doubled per failure up to `maxBackoffMs` (default 10 s). */
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** Wait after a 429 (default 30 s). */
  busyRetryMs?: number;
  /** No byte (event or heartbeat) for this long: reconnect (default 35 s). */
  silenceMs?: number;
  fetch?: typeof fetch;
}

export interface EventsHandle {
  close(): void;
  readonly state: EventsState;
}

/** Split an SSE buffer into complete frames; the rest stays for the next chunk. */
export function sseFrames(buf: string): { frames: { event: string; data: string; comment: boolean }[]; rest: string } {
  const frames: { event: string; data: string; comment: boolean }[] = [];
  const text = buf.replace(/\r\n?/g, "\n");
  let start = 0;
  for (;;) {
    const i = text.indexOf("\n\n", start);
    if (i < 0) break;
    const raw = text.slice(start, i);
    start = i + 2;
    let event = "message";
    const data: string[] = [];
    let comment = false;
    for (const line of raw.split("\n")) {
      if (line.startsWith(":")) comment = true;
      else if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    frames.push({ event, data: data.join("\n"), comment: comment && data.length === 0 });
  }
  return { frames, rest: text.slice(start) };
}

function followEvents(base: string, key: string, onEvent: (e: LocalEvent) => void, o: EventsOptions): EventsHandle {
  const doFetch = o.fetch ?? fetch;
  const minBackoff = o.minBackoffMs ?? 500;
  const maxBackoff = o.maxBackoffMs ?? 10_000;
  const busyRetry = o.busyRetryMs ?? 30_000;
  const silenceMs = o.silenceMs ?? 35_000;
  let state: EventsState = "connecting";
  let closed = false;
  let conn: AbortController | undefined;
  let wakeSleep: (() => void) | undefined;
  const set = (s: EventsState, detail?: string) => {
    if (state === s && s !== "down") return;
    state = s;
    o.onState?.(s, detail);
  };
  const pause = (ms: number) =>
    new Promise<void>((r) => {
      const t = setTimeout(r, ms);
      wakeSleep = () => {
        clearTimeout(t);
        r();
      };
    });
  void (async () => {
    let backoff = minBackoff;
    while (!closed) {
      set("connecting");
      conn = new AbortController();
      const ac = conn;
      let why = "the stream ended";
      let silence: ReturnType<typeof setTimeout> | undefined;
      let clock: ReturnType<typeof setInterval> | undefined;
      try {
        const res = await doFetch(`${base}/local/events`, { headers: { [KEY_HEADER]: key, accept: "text/event-stream" }, signal: ac.signal });
        if (res.status === 404) {
          await res.body?.cancel().catch(() => undefined);
          set("unsupported", "this daemon has no /local/events");
          closed = true;
          break;
        }
        if (res.status === 429) {
          await res.body?.cancel().catch(() => undefined);
          set("busy", "the daemon has its most event clients");
          await pause(busyRetry);
          continue;
        }
        if (!res.ok || !res.body) {
          await res.body?.cancel().catch(() => undefined);
          throw new Error(`daemon returned ${res.status}`);
        }
        const arm = () => {
          if (silence) clearTimeout(silence);
          silence = setTimeout(() => {
            why = `no event or heartbeat for ${Math.round(silenceMs / 1000)} s`;
            ac.abort();
          }, silenceMs);
        };
        arm();
        // Sleep: wall time jumps ahead of the timers; nothing held before it can be trusted.
        let last = Date.now();
        clock = setInterval(() => {
          const now = Date.now();
          if (now - last > 5_000 + silenceMs / 2) {
            why = "the clock jumped (sleep?)";
            ac.abort();
          }
          last = now;
        }, 5_000);
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        let rev: number | undefined;
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          arm();
          buf += dec.decode(value, { stream: true });
          const { frames, rest } = sseFrames(buf);
          buf = rest;
          for (const f of frames) {
            if (f.comment || !(LOCAL_EVENT_TYPES as readonly string[]).includes(f.event)) continue;
            const data = JSON.parse(f.data) as Record<string, unknown>;
            let e: LocalEvent;
            if (f.event === "hello") {
              e = { type: "hello", ...HelloEvent.parse(data) };
              rev = e.rev;
            } else {
              if (typeof data.rev !== "number" || rev === undefined || data.rev !== rev + 1) {
                why = `rev gap (${rev ?? "none"} then ${String(data.rev)})`;
                throw new Error(why);
              }
              rev = data.rev;
              e = { type: f.event, ...data } as LocalEvent;
            }
            if (e.type === "hello") {
              backoff = minBackoff;
              set("open");
            }
            onEvent(e);
          }
        }
      } catch (e) {
        if (!ac.signal.aborted && why === "the stream ended") why = e instanceof Error ? e.message : String(e);
      } finally {
        if (silence) clearTimeout(silence);
        if (clock) clearInterval(clock);
        ac.abort();
      }
      if (closed) break;
      set("down", why);
      await pause(why.startsWith("rev gap") ? 0 : backoff);
      backoff = Math.min(backoff * 2, maxBackoff);
    }
    if ((state as EventsState) !== "unsupported") set("closed");
  })();
  return {
    close() {
      closed = true;
      conn?.abort();
      wakeSleep?.();
    },
    get state() {
      return state;
    },
  };
}
