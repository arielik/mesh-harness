import { secondsText } from "../core/aide-views.ts";
import { KEY_HEADER, SayResponse, type RunFile, type UpdateCheckOffReason, type UpdateInfo, Session, SessionsResponse, type DaemonConfig, type FleetPause, type FleetView, type LaunchRequest, type OfferView, type Step, type DebriefList, type PulseList, type RevertResult } from "../protocol/index.ts";

export class DaemonUnreachable extends Error {
  constructor(port: number) {
    super(`the mesh daemon is not running on 127.0.0.1:${port}. Start it with: mesh up`);
  }
}

/** RL-43: the daemon took the connection but did not answer in time (it is running; it is not "not running"). */
export class DaemonTimeout extends Error {
  constructor(ms: number) {
    super(`the mesh daemon did not answer within ${secondsText(ms)} s`);
  }
}

/** RL-43: the reply of `GET /local/read/:view` (REQ-SR-2). */
export interface ReadReply {
  view: string;
  at: number;
  offline: boolean;
  text: string;
  json?: unknown;
  authored: string[];
}

/** RL-43: the default wait of `DaemonClient.read`, longer than the daemon's read deadline (20 s). */
export const READ_TIMEOUT_MS = 30_000;
const CALL_TIMEOUT_MS = 5_000;

const isTimeout = (e: unknown): boolean => e instanceof Error && (e.name === "TimeoutError" || (e.cause instanceof Error && e.cause.name === "TimeoutError"));

/** The daemon answered with an error status (the message is its `error`; `body` the whole answer). */
export class DaemonHttpError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(status: number, message: string, body: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** HTTP client for the local daemon API (plan §6.1). */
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
        return {};
      })) as { error?: string };
    } catch (e) {
      // RL-43: a timeout is a daemon that runs and does not answer; anything else is no daemon.
      if (isTimeout(e)) throw new DaemonTimeout(timeoutMs);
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

  /** RL-44 REQ-AD-15. */
  async aideStatus(): Promise<Record<string, unknown>> {
    return (await this.call("GET", "/local/aide")) as Record<string, unknown>;
  }

  /** RL-44 REQ-AD-13. */
  async aideNotes(): Promise<{ instructions: Record<string, unknown>[]; notes: Record<string, unknown>[] }> {
    return (await this.call("GET", "/local/aide/notes")) as { instructions: Record<string, unknown>[]; notes: Record<string, unknown>[] };
  }

  /** RL-44 REQ-AD-13. */
  async aideDecide(id: number, decision: "keep" | "reject"): Promise<{ instruction: Record<string, unknown>; result: string }> {
    return (await this.call("POST", "/local/aide/instruction-decide", { id, decision })) as { instruction: Record<string, unknown>; result: string };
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

  async say(target: string, text: string) {
    return SayResponse.parse(await this.call("POST", "/local/say", { target, text }));
  }

  /** RL-39: kill a suspended (Ctrl+Z) session's Claude; the daemon refuses any other session. */
  async kill(sid: string): Promise<{ session: Session; signal: "SIGTERM" | "SIGKILL" }> {
    const r = (await this.call("POST", "/local/kill", { sid })) as { session: unknown; signal: "SIGTERM" | "SIGKILL" };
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
}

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
  /** RL-33: new at every start of the daemon (in place or not), so a restart shows even on the same version and pid. */
  bootId?: string;
  /** RL-33: why the daemon makes no release checks, when it makes none. */
  updateOff?: UpdateCheckOffReason;
  /** RL-33: a release newer than the daemon, when one is known. */
  update?: UpdateInfo;
}
