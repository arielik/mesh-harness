// RL-45 (docs/specs/RL-45.md): the supervised aide. The daemon starts the aide in the tmux window
// `aide` of its own tmux session `mesh-aide` (REQ-AS-2; RL-49 REQ-TS-1), restarts it with a notes message first (REQ-AS-3),
// counts crashes with a back-off (REQ-AS-4), takes asks (REQ-AS-5) and delivers them, one at a time,
// in an envelope (REQ-AS-6). Launches, turns and notes stay in `AideHost` (src/daemon/aide.ts); the
// mode, the window, the asks and the supervisor's own state are in aide-session.db (REQ-AS-14).

import { existsSync, mkdirSync, chmodSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { AIDE_STARTING_PREFIX, aidePassEnv, ancestors, aideWindowArgv, compareVersions, MIN_AIDE_CLAUDE_VERSION, parseVersion } from "../claude/index.ts";
import { sessionLabel, type Rules } from "../core/index.ts";
import { AideConfig, aideConfigReason, aideFolderInState, aideKeyText, durationMs, stopReply, type AidePin, type HookEvent, type HookKind, type MeshPaths, type Session } from "../protocol/index.ts";
import type { AideAsk, AideSessionStore, AideStore, AideTurn, LaunchExt } from "../store/index.ts";
import { askEnvelope, askRateError, checkAskText, lowerOrigin, type AskOrigin, type DigestWake } from "./aide-asks.ts";
import { MOVE_HINT, type PinClaim } from "./aide-pin.ts";
import { AIDE_BIND_MS, packList, type AideHost, type Launch } from "./aide.ts";
import { planDelivery } from "./delivery.ts";
import { HttpError } from "./http-error.ts";

/** RL-47: `digest` acts as `ask` (REQ-DG-5 "Start"). */
export type StartCause = "ask" | "up" | "command" | "restart" | "crash" | "digest";

const MIN = 60_000;
const HOUR = 60 * MIN;
/** A UserPromptSubmit this soon after a paste joins the pasted ask's turn (REQ-AS-6). */
const PASTE_JOIN_MS = 3_000;
/** The notes turn of a restart gets this long (REQ-AS-3). */
const NOTES_WAIT_MS = 2 * MIN;
const PREFLIGHT_MS = 60_000;
const BACKOFF_MS = [MIN, 5 * MIN, 15 * MIN];
const AFTER_MAX = 50;

const OFF_TEXT = "the aide is off; turn it on: mesh setup --aide on";
const LOST_REASON = "the aide lost its binding at a daemon restart; run: mesh aide restart";
const LOST_STOPPED = "the aide was stopped after it lost its binding; run: mesh aide start";
const ENDED_WHILE_DOWN = "the aide ended while the daemon was down";
const EXPIRED_REASON = "Claude did not start within 10 minutes (an unanswered folder trust question?); it starts again at the next question";
const EXITED_REASON = 'Claude exited before it started (the folder trust question answered "No"?)';
const KILLED_REASON = "killed by you (mesh kill)";
const STOPPED_ASK = "the aide was stopped";
/** RL-47 A8: the stop reasons of the person's own stops with no supervised launch live. */
export const STOPPED_BY_PERSON = "stopped by mesh aide stop";
export const TURNED_OFF = "the aide was turned off";
/** RL-55 REQ-FU-1: the person ended the aide in its window (`prompt_input_exit`): a stop, not a crash. */
export const ENDED_BY_PERSON = "ended by you in its window at ";
const PERSON_EXIT = "prompt_input_exit";
const ENDED_IN_WINDOW = "the aide was ended in its window";
/** RL-47 REQ-DG-5: a person ask drops a queued digest ask. */
export const DIGEST_DROPPED_BY_PERSON = "a question from your person came first";
/** RL-47: a digest ask queued at a daemon restart ends `expired` with this reason. */
export const DIGEST_LOST_AT_RESTART = "the daemon restarted before the digest was delivered";
/** RL-47 REQ-DG-5 "Deliver" step 4: a digest ask not delivered within this long expires. */
export const DIGEST_DELIVER_MS = 2 * MIN;
/** RL-47 REQ-DG-5 send gate 3: a person turn ended this recently. */
const PERSON_FIRST_MS = 2 * MIN;
/** RL-55 REQ-FU-4: `status` reads the pane of a starting aide at most once in this long. */
const STATUS_PANE_MS = 2_000;
/** RL-48 REQ-PIN-8: a bound aide ends at the latest this long after the pin moved away. */
const MOVE_END_MS = 2 * MIN;

/** RL-47 REQ-DG-5 "Start": the idle stop of RL-45 REQ-AS-3, matched by its form, not by the current `idleStop`. */
export const isIdleStop = (reason: string): boolean => reason.startsWith("stopped after ") && reason.endsWith(" unused");

/** RL-47 REQ-DG-5 send gate 4: what the supervisor's state allows for a digest. */
export type DigestGate = { kind: "deliver" } | { kind: "start" } | { kind: "wait"; reason: string };

const hhmm = (t: number) => new Date(t).toISOString().slice(11, 16);
/** RL-48 REQ-PIN-8: the end reason of a launch after the pin moved away. */
const movedEnd = (p: AidePin): string => `moved to ${p.name} (${p.machine})`;
/**
 * RL-49 REQ-TS-2: the first mesh version whose aide window is in its own session `mesh-aide`. A launch
 * of an older version (or with no recorded version) is legacy: its window may be in the session `mesh`.
 */
export const AIDE_OWN_SESSION_SINCE = "0.1.70";

/** The supervisor's view of the daemon. Each function reads the daemon's deps at the call (tests change them). */
export interface SupervisorDeps {
  paths: MeshPaths;
  version: string;
  meshCommand: readonly string[];
  rules: Rules;
  now(): number;
  after(ms: number, fn: () => void): void;
  readAideConfig(): unknown;
  sessions(): readonly Session[];
  log(line: string): void;
  /** `tmux -V`, or undefined (REQ-AS-2 check 4). */
  tmuxVersion(): Promise<string | undefined>;
  /** The version of the daemon's Claude, or undefined (REQ-AS-2 check 5). */
  claudeVersion(): Promise<string | undefined>;
  /** `MESH_CLAUDE_BIN`, else `claude`. */
  claudeBin(): string;
  /** RL-49 REQ-TS-1: the window `aide` of the session `mesh-aide`; `warning` goes to the log. */
  openAideWindow(a: { cwd: string; argv: string[] }): Promise<{ pane: string; tmuxSocket?: string | undefined; warning?: string | undefined }>;
  /** RL-49 REQ-TS-2: `legacy`: the launch is of a mesh before `AIDE_OWN_SESSION_SINCE` (its window may be in `mesh`). */
  killAideWindow(pane: string, socket: string | undefined, legacy: boolean): Promise<boolean>;
  /** RL-49 REQ-TS-2: move the clients of `mesh-aide` back; kills nothing. */
  releaseAideClients(pane: string, socket: string | undefined): Promise<number>;
  signal(pid: number, signal: "SIGTERM" | "SIGCONT"): boolean;
  endGraceMs(): number;
  paste(pane: string, text: string, server: { socketPath?: string | undefined }): Promise<boolean>;
  /** Record a window as a launching session (the daemon's `launch`); returns the placeholder. */
  placeholder(l: { pane: string; tmuxSocket?: string | undefined; cwd: string; name: string }): Promise<Session | undefined>;
  markWorking(sid: string): void;
  /** One reconcile pass (a fresh observation of the role session before the minute check). */
  reconcile(): Promise<void>;
  /** A typed text, so its UserPromptSubmit is known as a delivery; `drop` takes it back. */
  typed(text: string, turn: number): void;
  untype(turn: number): void;
  /** RL-46 REQ-PR-8: a live hold of an open proposal (the person decides it now). */
  held?(): boolean;
  /** RL-48 REQ-PIN-7: the claim of the aide pin before a start (check P); absent: go on. */
  claimPin?(): Promise<PinClaim>;
  /** RL-55 REQ-FU-4: the reconcile's pane check of the launching sessions; absent: no read. */
  checkLaunches?(): Promise<void>;
  /** RL-58 F1 M2: the supervisor's state changed (down, stopped, a restart time): event clients re-read the aide. */
  changed?(): void;
}

/** The state of the supervised aide in `GET /local/aide` (REQ-AS-9). */
export type AideStateName = "off" | "stopped" | "starting" | "idle" | "working" | "suspended" | "terminal" | "down";

interface Preflight {
  tmux: boolean;
  claude?: string | undefined;
  claudeOk: boolean;
  claudeAbs?: string | undefined;
}

/** An executable on `PATH` (a name with a `/` is checked as it is), or undefined. */
export function resolveOnPath(bin: string, path = process.env.PATH ?? ""): string | undefined {
  const ok = (p: string) => {
    try {
      const st = statSync(p);
      return st.isFile() && (st.mode & 0o111) !== 0;
    } catch {
      return false;
    }
  };
  if (bin.includes("/")) return ok(bin) ? bin : undefined;
  for (const dir of path.split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, bin);
    if (ok(p)) return p;
  }
  return undefined;
}

/**
 * RL-45 REQ-AS-8: is `pid` (or an ancestor) the pid of a live session of `sessions`? The one walk
 * for the route `GET /local/in-session` and the origin of an ask, so the two always agree.
 */
export async function inSession(pid: number, sessions: readonly Session[]): Promise<{ inSession: boolean; sid?: string }> {
  const live = sessions.filter((s) => s.state !== "ended" && s.pid !== undefined);
  for (const p of [pid, ...(await ancestors(pid))]) {
    const s = live.find((x) => x.pid === p);
    if (s) return { inSession: true, sid: s.sid };
  }
  return { inSession: false };
}

export class AideSupervisor {
  private readonly host: AideHost;
  private readonly deps: SupervisorDeps;
  private crashes: number[] = [];
  private downReason: string | undefined;
  private restartAt: number | undefined;
  private stoppedReason: string | undefined;
  private starting: Promise<"started" | "waiting"> | undefined;
  /** A restart in progress: from the notes ask to the end of the old launch. */
  private restart: { reason: string; turn: number; launch: string; ending: boolean } | undefined;
  /** `mesh aide restart`: the trigger `you asked`, waiting for an idle moment. */
  private wantRestart = false;
  private tickOn = false;
  private pasted: { launch: string; turn: number; at: number } | undefined;
  private delivering = false;
  private closed = false;
  /** Launch id → the sid of its placeholder session. */
  private readonly placeholders = new Map<string, string>();
  private preflightCache: { at: number; v: Preflight } | undefined;
  private probing: Promise<Preflight> | undefined;
  private notices: string[] = [];
  /** RL-47: the error of a refused start from a digest (shown by `GET /local/aide` only, never written). */
  private refused: string | undefined;
  /** RL-48 REQ-PIN-8: the pin moved to another machine; the bound aide ends at its next idle moment. */
  private moving: AidePin | undefined;
  /** RL-48: counts the moves, so a start that runs during a move ends its launch once it is recorded. */
  private moveEpoch = 0;
  private lastMove: AidePin | undefined;
  /** RL-48: one per wait for an idle moment after a move (the 2-minute timer belongs to one). */
  private moveSeq = 0;
  /** RL-55 REQ-FU-4: when `status` last called `checkLaunches` (the reconcile does not set it). */
  private statusPaneAt: number | undefined;
  /** RL-47: the daemon's digests hear when a digest ask's turn runs (the paste). */
  onDigestRunning: ((turn: number, at: number) => void) | undefined;

  constructor(host: AideHost, deps: SupervisorDeps) {
    this.host = host;
    this.deps = deps;
    host.events = {
      ended: (l, s) => this.ended(l, s),
      committed: () => this.committed(),
      ticketBlock: () => this.ticketBlock(),
    };
  }

  // ---------- state ----------

  private sess(make = false): AideSessionStore | undefined {
    return this.host.sessionStore(make);
  }

  private ext(id: string): LaunchExt | undefined {
    return this.sess()?.launchExt(id);
  }

  private supervised(id: string): boolean {
    return this.ext(id)?.mode === "supervised";
  }

  private persist(): void {
    this.sess()?.saveSupervisor({ crashes: this.crashes, downReason: this.downReason, restartAt: this.restartAt, stoppedReason: this.stoppedReason });
    this.deps.changed?.();
  }

  private config(): AideConfig | undefined {
    const raw = this.deps.readAideConfig();
    if (raw !== undefined && aideConfigReason(raw) !== undefined) return undefined;
    return AideConfig.parse(raw ?? {});
  }

  /** The supervised launches that are pending or bound. */
  private running(): Launch[] {
    return this.host.allLaunches().filter((l) => (l.state === "pending" || l.state === "bound") && this.supervised(l.id));
  }

  /** The supervised launches that are lost and whose window was not dealt with yet. */
  private lost(): Launch[] {
    return this.host.allLaunches().filter((l) => {
      if (l.state !== "lost") return false;
      const e = this.ext(l.id);
      return e?.mode === "supervised" && !e.endRequested;
    });
  }

  private liveSession(sid: string | undefined): Session | undefined {
    return sid === undefined ? undefined : this.deps.sessions().find((s) => s.sid === sid && s.state !== "ended");
  }

  /** At daemon start, after `AideHost.load`: the stored state, lost launches, timers. */
  async load(): Promise<void> {
    const sess = this.sess();
    if (!sess) return;
    const row = sess.supervisor();
    this.crashes = row.crashes;
    this.downReason = row.downReason;
    this.restartAt = row.restartAt;
    this.stoppedReason = row.stoppedReason;
    const now = this.deps.now();
    for (const l of this.lost()) {
      if (this.liveSession(l.sid)) {
        this.downReason = LOST_REASON;
        continue;
      }
      // REQ-AS-3: nothing is left to protect; the old window goes.
      await this.killWindow(l.id);
      sess.requestEnd(l.id, "lost");
      this.stoppedReason = ENDED_WHILE_DOWN;
    }
    for (const l of this.running()) {
      if (l.state !== "pending") continue;
      const e = this.ext(l.id);
      const ph = this.deps.sessions().find((s) => s.launching && s.state !== "ended" && e?.pane !== undefined && s.pane === e.pane);
      if (ph) this.placeholders.set(l.id, ph.sid);
      this.later(Math.max(0, l.createdAt + AIDE_BIND_MS + 1 - now), () => this.sweep());
    }
    this.persist();
    if (this.restartAt !== undefined) this.scheduleBackoff();
    if (this.running().length > 0) this.ensureTick();
  }

  /** Daemon shutdown: the timers do nothing from now on; the window stays (REQ-AS-3). */
  close(): void {
    this.closed = true;
  }

  /** `start: "up"` (REQ-AS-2), after the daemon's first reconcile. */
  async startUp(): Promise<void> {
    const c = this.config();
    if (!c?.enabled || c.start !== "up" || this.host.role() || this.running().length > 0) return;
    try {
      await this.startSupervised("up");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.deps.log(`aide: start at daemon start refused: ${msg}`);
      if (!this.downReason) this.stoppedReason = msg;
    }
  }

  private later(ms: number, fn: () => void | Promise<void>): void {
    this.deps.after(ms, () => {
      if (this.closed) return;
      void Promise.resolve()
        .then(fn)
        .catch((e) => this.deps.log(`aide: ${e instanceof Error ? e.message : String(e)}`));
    });
  }

  // ---------- start (REQ-AS-2) ----------

  /** The only path that starts a supervised aide. A second call while one runs joins it. */
  startSupervised(cause: StartCause): Promise<"started" | "waiting"> {
    if (this.starting) return this.starting;
    const p = this.startOnce(cause)
      .catch((e: unknown) => {
        // A refused start is the reason of `stopped` (REQ-AS-9), in memory only: it writes nothing.
        // RL-47 REQ-DG-5 "Start" step 3: a refused start from a digest keeps `stoppedReason` as it is.
        if (e instanceof HttpError && e.code !== undefined && !["aide-live", "aide-down", "aide-off"].includes(e.code)) {
          if (cause === "digest") this.refused = e.message;
          else this.stoppedReason = e.message;
        }
        // RL-48 REQ-PIN-7: a refused claim clears the crash back-off.
        if (e instanceof HttpError && e.code === "aide-elsewhere" && this.restartAt !== undefined) {
          this.restartAt = undefined;
          this.persist();
        }
        throw e;
      })
      .finally(() => {
      if (this.starting === p) this.starting = undefined;
    });
    this.starting = p;
    return p;
  }

  private downError(): HttpError {
    const r = (this.downReason ?? "").replace(/; run: mesh aide (re)?start$/, "");
    return new HttpError(409, `the aide is down: ${r}; run: mesh aide start`, "aide-down");
  }

  /** REQ-AS-2 check 3: a live role session or a pending launch of either mode. */
  private liveCheck(): void {
    this.host.liveCheck();
    for (const l of this.host.pending()) {
      const e = this.ext(l.id);
      if (e?.mode === "supervised") throw new HttpError(409, e.pane ? `an aide is starting already (pane ${e.pane})` : "an aide is starting already", "aide-live");
      throw new HttpError(409, `an aide is starting already in a terminal (since ${hhmm(l.createdAt)}); finish it there, or end it: mesh aide stop`, "aide-live");
    }
  }

  private async startOnce(cause: StartCause): Promise<"started" | "waiting"> {
    const p = this.deps.paths;
    // 1. The aide key.
    const raw = this.deps.readAideConfig();
    const bad = raw === undefined ? undefined : aideConfigReason(raw);
    if (bad !== undefined) throw new HttpError(409, aideKeyText(bad), "aide-config");
    const config = AideConfig.parse(raw ?? {});
    // 2. On, and not down (only `command` and `restart` start from down).
    if (!config.enabled) throw new HttpError(409, OFF_TEXT, "aide-off");
    if (this.downReason !== undefined && (cause === "ask" || cause === "up" || cause === "crash" || cause === "digest")) throw this.downError();
    // 3. One aide per daemon.
    this.liveCheck();
    // 4, 5. tmux and Claude on the daemon's PATH.
    const pre = await this.preflight(true);
    const path = process.env.PATH ?? "";
    if (!pre.tmux) throw new HttpError(409, `the supervised aide needs tmux, and the mesh daemon finds none on its PATH (${path}); install tmux, or use mesh aide in a terminal`, "aide-no-tmux");
    if (!pre.claudeAbs || pre.claude === undefined) throw new HttpError(409, `the mesh daemon finds no claude on its PATH (${path})`, "aide-no-claude");
    if (!pre.claudeOk) throw new HttpError(409, `claude ${pre.claude} on the daemon's PATH is older than ${MIN_AIDE_CLAUDE_VERSION}, which the aide needs; run: claude update`, "aide-no-claude");
    // 6. The folder.
    const folder = config.cwd ?? p.aideHome;
    if (!isAbsolute(folder)) throw new HttpError(409, "the aide folder must be an absolute path", "aide-dir");
    if (aideFolderInState(folder, p)) throw new HttpError(409, `the aide folder ${folder} is inside the state or config folder`, "aide-dir-in-state");
    if (config.cwd !== undefined && !existsSync(config.cwd)) throw new HttpError(409, `the aide folder ${config.cwd} does not exist`, "aide-no-cwd");
    // P. RL-48 REQ-PIN-7: the claim of the aide pin. A refusal makes no folder, no file and no window.
    const claim = this.deps.claimPin ? await this.deps.claimPin() : { ok: true as const };
    if (!claim.ok) throw new HttpError(409, claim.error, "aide-elsewhere");
    const epoch = this.moveEpoch;
    // 7. A crash back-off runs: the start waits for it.
    if (this.restartAt !== undefined && cause !== "command" && cause !== "crash") return "waiting";
    // The checks waited: look again.
    this.liveCheck();
    if (cause === "command") {
      this.downReason = undefined;
      this.crashes = [];
      this.restartAt = undefined;
    }
    if (!existsSync(folder)) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      chmodSync(folder, 0o700);
    }
    // Step 1: the launch.
    const sess = this.sess(true) as AideSessionStore;
    const r = await this.host.createLaunch({ folder, claudeVersion: pre.claude, claudeConfigDir: p.claudeConfigDir, model: config.model, packs: config.packs });
    const id = r.launch.id;
    this.notices = r.notices;
    for (const n of r.notices) this.deps.log(`aide: ${n}`);
    sess.addLaunchExt({ id, mode: "supervised", meshVersion: this.deps.version, packs: r.packs, endRequested: false });
    this.stoppedReason = undefined;
    this.refused = undefined;
    this.persist();
    this.ensureTick();
    this.later(AIDE_BIND_MS + 1, () => this.sweep());
    // Step 2: the window.
    const envBin = resolveOnPath("env") ?? "/usr/bin/env";
    const cfg = process.env.CLAUDE_CONFIG_DIR;
    // RL-55 REQ-FU-5: the daemon's CA variables (names only in the log, never values).
    const pass = aidePassEnv(process.env);
    if (pass.length > 0) this.deps.log(`aide: the window gets ${pass.map(([n]) => n).join(", ")} from the daemon`);
    let win: { pane: string; tmuxSocket?: string | undefined; warning?: string | undefined };
    try {
      win = await this.deps.openAideWindow({ cwd: folder, argv: aideWindowArgv(r.argv, pre.claudeAbs, envBin, cfg === "" ? undefined : cfg, pass) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      sess.requestEnd(id, "no window");
      this.host.setLaunchState(id, "ended");
      this.stoppedReason = `the aide window did not open: ${msg}`;
      this.persist();
      throw new HttpError(500, this.stoppedReason);
    }
    if (win.warning) this.deps.log(`aide: ${win.warning}`);
    sess.setWindow(id, win.pane, win.tmuxSocket);
    this.deps.log(`aide: started launch ${id} in pane ${win.pane} (${cause})`);
    // Step 3: the placeholder (the trust dialog shows as needs_you until the first hook).
    const ph = await this.deps.placeholder({ pane: win.pane, ...(win.tmuxSocket ? { tmuxSocket: win.tmuxSocket } : {}), cwd: folder, name: "aide" });
    if (ph && this.host.launch(id)?.state === "pending") this.placeholders.set(id, ph.sid);
    // RL-48 REQ-PIN-8: the pin moved away while this start ran: its launch ends once it is recorded.
    const moved = this.lastMove;
    if (this.moveEpoch !== epoch && moved) {
      const l = this.host.launch(id);
      if (l && (l.state === "pending" || l.state === "bound")) await this.end(l, movedEnd(moved));
      this.moveDone(moved);
    }
    return "started";
  }

  /**
   * RL-55 REQ-FU-4: while a supervised launch starts and its placeholder does not show the trust
   * question yet, the status runs the reconcile's pane check, at most once each 2 s.
   */
  private async statusPaneCheck(): Promise<void> {
    if (!this.deps.checkLaunches) return;
    const now = this.deps.now();
    if (this.statusPaneAt !== undefined && now - this.statusPaneAt < STATUS_PANE_MS) return;
    const sup = this.host.pending().find((l) => this.supervised(l.id));
    if (!sup) return;
    const sid = this.placeholders.get(sup.id);
    const ph = sid === undefined ? undefined : this.deps.sessions().find((x) => x.sid === sid);
    if (!ph || (ph.state === "needs_you" && ph.needs === "dialog")) return;
    this.statusPaneAt = now;
    try {
      await this.deps.checkLaunches();
    } catch (err) {
      this.deps.log(`aide: could not read the pane of the starting aide: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** REQ-AS-2 checks 4 and 5 (cached for 60 s unless `force`). */
  private async preflight(force: boolean): Promise<Preflight> {
    const now = this.deps.now();
    if (!force && this.preflightCache && now - this.preflightCache.at < PREFLIGHT_MS) return this.preflightCache.v;
    const p = this.probe();
    this.probing = p;
    try {
      const v = await p;
      this.preflightCache = { at: this.deps.now(), v };
      return v;
    } finally {
      if (this.probing === p) this.probing = undefined;
    }
  }

  private async probe(): Promise<Preflight> {
    const tmux = (await this.deps.tmuxVersion().catch(() => undefined)) !== undefined;
    const claudeAbs = resolveOnPath(this.deps.claudeBin());
    const claude = claudeAbs ? await this.deps.claudeVersion().catch(() => undefined) : undefined;
    return { tmux, ...(claude !== undefined ? { claude } : {}), claudeOk: claude !== undefined && compareVersions(claude, MIN_AIDE_CLAUDE_VERSION) >= 0, ...(claudeAbs ? { claudeAbs } : {}) };
  }

  /** The preflight for the status: a probe that runs now is not waited for (the last result, or none). */
  private async statusPreflight(): Promise<Preflight | undefined> {
    if (this.probing) return this.preflightCache?.v;
    return await this.preflight(false);
  }

  /** The ticket route's added case (REQ-AS-2). */
  private ticketBlock(): string | undefined {
    for (const l of this.host.allLaunches()) {
      if (l.state !== "pending") continue;
      const e = this.ext(l.id);
      if (e?.mode === "supervised") return e.pane ? `an aide is starting already (pane ${e.pane})` : "an aide is starting already";
    }
    return this.starting ? "an aide is starting already" : undefined;
  }

  // ---------- end (REQ-AS-3) ----------

  private async killWindow(id: string): Promise<void> {
    const e = this.ext(id);
    if (!e?.pane) return;
    // RL-49 REQ-TS-2: a launch of an older mesh may have its window in the session `mesh`.
    // A version that does not parse (a test or source build) is not legacy.
    const v = e.meshVersion === undefined ? undefined : parseVersion(e.meshVersion);
    const legacy = e.meshVersion === undefined || (v !== undefined && compareVersions(v, AIDE_OWN_SESSION_SINCE) < 0);
    try {
      await this.deps.killAideWindow(e.pane, e.tmuxSocket, legacy);
    } catch (err) {
      this.deps.log(`aide: could not close the window ${e.pane}: ${String(err)}`);
    }
  }

  /** RL-49 REQ-TS-2: before the first signal of an End, move the clients that show the aide back. */
  private async releaseClients(id: string): Promise<void> {
    const e = this.ext(id);
    if (!e?.pane) return;
    try {
      await this.deps.releaseAideClients(e.pane, e.tmuxSocket);
    } catch (err) {
      this.deps.log(`aide: could not move the clients of ${e.pane}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** End: a daemon end, so `end_requested` is set before the first signal. */
  private async end(l: Launch, reason: string): Promise<void> {
    const sess = this.sess(true) as AideSessionStore;
    sess.requestEnd(l.id, reason);
    const s = l.state === "bound" ? this.liveSession(l.sid) : undefined;
    if (s?.pid !== undefined) {
      // RL-49 REQ-TS-2 (r3 M1): Claude's exit on SIGTERM closes the pane, and may end `mesh-aide`.
      await this.releaseClients(l.id);
      this.deps.signal(s.pid, "SIGTERM");
      if (s.suspended) this.deps.signal(s.pid, "SIGCONT");
      const until = Date.now() + this.deps.endGraceMs();
      while (Date.now() < until && this.liveSession(s.sid)) await new Promise((r) => setTimeout(r, 100));
    }
    await this.killWindow(l.id);
    const cur = this.host.launch(l.id);
    if (cur && (cur.state === "pending" || cur.state === "bound")) this.host.setLaunchState(l.id, "ended");
    this.failRunning(l.id, `the aide ended: ${reason}`);
    this.placeholders.delete(l.id);
    if (this.pasted?.launch === l.id) this.pasted = undefined;
    this.deps.log(`aide: ended launch ${l.id} (${reason})`);
  }

  private failRunning(launch: string, reason: string): void {
    const store = this.host.aideStore;
    const t = store?.openTurnOf(launch);
    if (!store || !t) return;
    store.endTurn(t.id, "failed", this.deps.now());
    this.host.setText(t.id, { reason });
  }

  /** Queued asks become `dropped`. */
  private dropQueued(reason: string): void {
    const sess = this.sess();
    const store = this.host.aideStore;
    if (!sess || !store) return;
    const now = this.deps.now();
    for (const a of sess.queuedAsks()) {
      sess.setAskState(a.turn, "dropped");
      store.endTurn(a.turn, "dropped", now);
      this.host.setText(a.turn, { reason });
    }
  }

  /** `mesh aide stop` of a running supervised aide (and `enabled` turned false). */
  private async stopRunning(): Promise<void> {
    this.restartAt = undefined;
    this.restart = undefined;
    this.wantRestart = false;
    for (const l of this.running()) await this.end(l, "stopped");
    this.dropQueued(STOPPED_ASK);
    this.stoppedReason = undefined;
    this.persist();
  }

  /** End step 3 on the old window of a lost launch (start, restart, stop). */
  private async killLost(): Promise<boolean> {
    const lost = this.lost();
    for (const l of lost) {
      await this.killWindow(l.id);
      this.sess()?.requestEnd(l.id, "lost");
    }
    return lost.length > 0;
  }

  // ---------- events of the launches ----------

  /** A bound launch's session ended. A supervised one with no daemon end is a crash (REQ-AS-4). */
  private ended(l: Launch, s: Session | undefined): void {
    const e = this.ext(l.id);
    if (e?.mode !== "supervised") return;
    this.placeholders.delete(l.id);
    if (this.pasted?.launch === l.id) this.pasted = undefined;
    if (e.endRequested) return;
    const why = s?.endedReason ?? "ended";
    const sess = this.sess(true) as AideSessionStore;
    if (why === PERSON_EXIT) {
      // RL-55 REQ-FU-1: the person's own exit at the prompt is a stop: no crash, no restart.
      sess.setEndReason(l.id, `ended by the person (${PERSON_EXIT})`);
      this.failRunning(l.id, ENDED_IN_WINDOW);
      this.dropQueued(ENDED_IN_WINDOW);
      this.restartAt = undefined;
      this.restart = undefined;
      this.wantRestart = false;
      this.stoppedReason = `${ENDED_BY_PERSON}${hhmm(this.deps.now())} UTC; the next question or mesh aide start starts it`;
      this.deps.log(`aide: launch ${l.id} ended by the person (${PERSON_EXIT}); no restart`);
      this.persist();
      return;
    }
    sess.setEndReason(l.id, `crash: ${why}`);
    this.failRunning(l.id, `the aide ended: ${why}`);
    if (this.restart?.launch === l.id) this.restart = undefined;
    const now = this.deps.now();
    this.crashes = [...this.crashes.filter((t) => now - t < HOUR), now];
    const n = this.crashes.length;
    this.deps.log(`aide: launch ${l.id} ended with no daemon end (${why}); crash ${n} within the hour`);
    if (n >= 4) {
      this.downReason = `the aide ended 4 times within an hour (last: ${why}); run: mesh aide start`;
      this.restartAt = undefined;
      this.persist();
      return;
    }
    this.restartAt = now + (BACKOFF_MS[n - 1] as number);
    this.stoppedReason = `ended at ${hhmm(now)} (${why}); starts again at ${hhmm(this.restartAt)}`;
    this.persist();
    this.scheduleBackoff();
  }

  private scheduleBackoff(): void {
    const at = this.restartAt;
    if (at === undefined) return;
    this.later(Math.max(0, at - this.deps.now()), async () => {
      if (this.restartAt !== at) return;
      this.restartAt = undefined;
      this.persist();
      try {
        await this.startSupervised("crash");
      } catch (e) {
        if (!this.downReason) this.stoppedReason = e instanceof Error ? e.message : String(e);
        this.persist();
      }
    });
  }

  /** After every commit: a pending launch whose placeholder ended is a daemon end at once (REQ-AS-2). */
  private committed(): void {
    for (const [id, sid] of [...this.placeholders]) {
      const l = this.host.launch(id);
      if (!l || l.state !== "pending") {
        this.placeholders.delete(id);
        continue;
      }
      const ph = this.deps.sessions().find((x) => x.sid === sid);
      if (!ph || ph.state !== "ended" || ph.endedReason === "started") continue;
      const sess = this.sess(true) as AideSessionStore;
      if (sess.launchExt(id)?.endRequested) continue;
      sess.requestEnd(id, "exited before it started");
      this.host.setLaunchState(id, "ended");
      this.placeholders.delete(id);
      this.stoppedReason = EXITED_REASON;
      this.persist();
    }
  }

  /** RL-39 `killSuspended`, after its checks and before its first signal: a daemon end (REQ-AS-3). */
  beforeKill(sid: string): void {
    const l = this.host.boundLaunchOf(sid);
    if (!l || !this.supervised(l.id)) return;
    this.sess(true)?.requestEnd(l.id, KILLED_REASON);
    this.stoppedReason = KILLED_REASON;
    this.persist();
  }

  /** A pending supervised launch past its bind time: its window goes; the state is `stopped` (REQ-AS-2). */
  private async sweep(): Promise<void> {
    const now = this.deps.now();
    for (const l of this.host.allLaunches()) {
      const e = this.ext(l.id);
      if (e?.mode !== "supervised" || e.endRequested) continue;
      const late = (l.state === "pending" && now - l.createdAt > AIDE_BIND_MS) || l.state === "expired";
      if (!late) continue;
      if (l.state === "pending") this.host.setLaunchState(l.id, "expired");
      await this.end(this.host.launch(l.id) ?? l, "expired");
      this.stoppedReason = EXPIRED_REASON;
      this.persist();
    }
  }

  // ---------- the minute tick (REQ-AS-1, REQ-AS-3) ----------

  private ensureTick(): void {
    if (this.tickOn || this.closed) return;
    this.tickOn = true;
    this.later(MIN, async () => {
      this.tickOn = false;
      try {
        await this.tick();
      } finally {
        if (this.running().length > 0 || this.restart) this.ensureTick();
      }
    });
  }

  private async tick(): Promise<void> {
    if (this.host.role()) await this.deps.reconcile();
    await this.sweep();
    if (this.moving) {
      await this.endMoved(false);
      return;
    }
    const config = this.config();
    if (!config?.enabled) {
      if (this.running().length > 0) await this.stopRunning();
      return;
    }
    this.expireAsks();
    const role = this.host.role();
    if (!role || !this.supervised(role.launch.id)) return;
    const l = role.launch;
    const now = this.deps.now();
    if (l.boundAt !== undefined && now - l.boundAt >= HOUR && this.crashes.length > 0) {
      this.crashes = [];
      this.persist();
    }
    if (this.restart) return;
    const trigger = this.trigger(config, role.launch, role.session);
    if (trigger !== undefined) {
      if (this.idleMoment(role.launch, role.session)) await this.beginRestart(role.launch, trigger);
      return;
    }
    if (config.idleStop !== "off") {
      const ms = durationMs(config.idleStop) as number;
      const store = this.host.aideStore;
      const since = Math.max(store?.lastEnd(l.id) ?? 0, store?.lastOpen(l.id) ?? 0, l.boundAt ?? l.createdAt);
      if (now - since >= ms && this.idleMoment(l, role.session)) {
        await this.end(l, `idle for ${config.idleStop}`);
        this.stoppedReason = `stopped after ${config.idleStop} unused`;
        this.persist();
      }
    }
  }

  /** The first restart trigger that holds (REQ-AS-3), or undefined. */
  private trigger(config: AideConfig, l: Launch, s: Session): string | undefined {
    if (this.wantRestart) return "you asked";
    if (s.ctxTokens !== undefined && s.ctxTokens > config.maxContext) return `context ${Math.round(s.ctxTokens / 1000)}k is above ${Math.round(config.maxContext / 1000)}k`;
    const age = durationMs(config.maxAge);
    if (age !== undefined && this.deps.now() - l.createdAt > age) return `older than ${config.maxAge}`;
    const e = this.ext(l.id);
    if (e && JSON.stringify(packList(config.packs)) !== JSON.stringify(e.packs)) return "the packs changed";
    if (e?.meshVersion !== undefined && e.meshVersion !== this.deps.version) return `mesh was upgraded to ${this.deps.version}`;
    return undefined;
  }

  /** The role session is idle, no turn of the launch runs and no ask is being delivered. */
  private idleMoment(l: Launch, s: Session): boolean {
    return s.state === "idle" && s.suspended !== true && !this.delivering && !this.host.aideStore?.openTurnOf(l.id) && this.deps.held?.() !== true;
  }

  /** REQ-AS-3 step 1: the notes ask at the head of the queue. */
  private async beginRestart(l: Launch, reason: string): Promise<void> {
    const store = this.host.aideStore as AideStore;
    const sess = this.sess(true) as AideSessionStore;
    this.wantRestart = false;
    const delivered = store.deliveredTurns(l.id);
    const origin: AskOrigin = delivered.every((t) => t.origin === "person") ? "person" : "agent";
    const after: string[] = [];
    for (const t of delivered) for (const x of t.after) if (!after.includes(x) && after.length < AFTER_MAX) after.push(x);
    const now = this.deps.now();
    const t = store.queueTurn(l.id, now, origin, after);
    sess.addAsk({ turn: t.id, text: reason, source: "restart", origin, state: "queued", createdAt: now });
    this.host.setText(t.id, { question: askEnvelope({ text: reason, origin, source: "restart", reason }, now), source: "restart" });
    this.restart = { reason, turn: t.id, launch: l.id, ending: false };
    this.deps.log(`aide: restarting launch ${l.id}: ${reason}`);
    this.later(NOTES_WAIT_MS, () => this.finishRestart(t.id));
    this.ensureTick();
    await this.deliver();
  }

  /** REQ-AS-3 steps 3 and 4: End, then a new launch. */
  private async finishRestart(turn: number): Promise<void> {
    const r = this.restart;
    if (!r || r.turn !== turn || r.ending) return;
    r.ending = true;
    const l = this.host.launch(r.launch);
    if (l && (l.state === "bound" || l.state === "pending")) await this.end(l, `restart: ${r.reason}`);
    const sess = this.sess();
    const store = this.host.aideStore;
    if (sess?.ask(turn)?.state === "queued" && store) {
      sess.setAskState(turn, "dropped");
      store.endTurn(turn, "dropped", this.deps.now());
    }
    this.restart = undefined;
    try {
      await this.startSupervised("restart");
    } catch (e) {
      this.stoppedReason = e instanceof Error ? e.message : String(e);
      this.persist();
    }
  }

  // ---------- asks (REQ-AS-5, REQ-AS-6) ----------

  /** Is `pid` (or an ancestor) the pid of a live session (REQ-AS-8)? */
  inSession(pid: number): Promise<{ inSession: boolean; sid?: string }> {
    return inSession(pid, this.deps.sessions());
  }

  /** `POST /local/aide/ask`. */
  async ask(raw: unknown): Promise<{ turn: number; origin: AskOrigin; queued: boolean }> {
    const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const checked = checkAskText(b.text);
    if ("error" in checked) throw new HttpError(400, checked.error, "ask-text");
    if (b.source !== "tui" && b.source !== "cli") throw new HttpError(400, "expected {text, source: tui|cli, pid?}", "ask-args");
    if (b.pid !== undefined && (typeof b.pid !== "number" || !Number.isInteger(b.pid) || b.pid <= 0)) throw new HttpError(400, "pid is a positive whole number", "ask-args");
    const source = b.source;
    let origin: AskOrigin = source === "tui" ? "person" : "agent";
    let askedFrom: string | undefined;
    if (source === "cli" && typeof b.pid === "number") {
      const r = await this.inSession(b.pid);
      const s = r.sid ? this.deps.sessions().find((x) => x.sid === r.sid) : undefined;
      origin = r.inSession ? "agent" : "person";
      if (s) askedFrom = sessionLabel(s);
    }
    // 1. Asks reach only a supervised aide.
    const role = this.host.role();
    if (role && !this.supervised(role.launch.id)) throw new HttpError(409, `the aide runs in a terminal (pid ${String(role.session.pid ?? role.launch.pid)}); ask it there`, "aide-live");
    for (const l of this.host.pending()) {
      if (!this.supervised(l.id)) throw new HttpError(409, `an aide is starting already in a terminal (since ${hhmm(l.createdAt)}); finish it there, or end it: mesh aide stop`, "aide-live");
    }
    // 2. Down.
    if (this.downReason !== undefined) throw this.downError();
    // 3. Rate.
    const now = this.deps.now();
    const sess0 = this.sess();
    const hour = (sess0?.asksSince(now - HOUR) ?? []).filter((a) => a.source !== "digest");
    const rate = askRateError({ queued: sess0?.queuedAsks().filter((a) => a.source !== "digest").length ?? 0, lastHour: hour.length, agentLastHour: hour.filter((a) => a.origin === "agent").length }, origin);
    if (rate !== undefined) throw new HttpError(429, rate, "ask-rate");
    // 4. Start on first use.
    if ((!role || !this.supervised(role.launch.id)) && this.running().length === 0) await this.startSupervised("ask");
    // RL-47 REQ-DG-5 "Deliver" step 5: a person's ask drops a queued digest ask. After the start, so a
    // digest ask opened while the start ran is dropped too.
    if (origin === "person") for (const a of this.sess()?.queuedAsks() ?? []) if (a.source === "digest") this.endDigest(a.turn, "dropped", DIGEST_DROPPED_BY_PERSON);
    // 5. The turn and the ask.
    const store = await this.host.openStore();
    const sess = this.sess(true) as AideSessionStore;
    const at = this.deps.now();
    const t = store.queueTurn(this.host.newestLaunch()?.id ?? "", at, origin);
    sess.addAsk({ turn: t.id, text: checked.text, source, origin, askedFrom, state: "queued", createdAt: at });
    this.host.setText(t.id, { question: checked.text, source });
    await this.deliver();
    return { turn: t.id, origin, queued: sess.ask(t.id)?.state === "queued" };
  }

  /** Asks not delivered within an hour expire (REQ-AS-5). */
  private expireAsks(): void {
    const sess = this.sess();
    const store = this.host.aideStore;
    if (!sess || !store) return;
    const now = this.deps.now();
    for (const a of sess.queuedAsks()) {
      // RL-47: a queued digest ask with no wake in memory was opened before a daemon restart. The
      // digest state of that time is gone, so it ends `expired` (no wake; its items carry over).
      if (a.source === "digest" && !this.digestWakes.has(a.turn)) {
        this.endDigest(a.turn, "expired", DIGEST_LOST_AT_RESTART);
        continue;
      }
      if (a.source === "restart" || a.source === "digest" || now - a.createdAt <= HOUR) continue;
      sess.setAskState(a.turn, "expired");
      store.endTurn(a.turn, "expired", now);
      this.host.setText(a.turn, { reason: "not delivered within an hour" });
    }
  }

  /**
   * The ask to deliver next: the notes ask during a restart, else the oldest queued one. RL-47: a
   * digest ask is delivered by paste only, so for a `Stop` reply (`stop`) it is passed over and does
   * not block the asks behind it. It is passed over too while send gate 3 holds.
   */
  private nextAsk(sess: AideSessionStore, stop = false): AideAsk | undefined {
    const q = sess.queuedAsks();
    if (this.restart) return q.find((a) => a.turn === this.restart?.turn);
    // A digest ask also waits while send gate 3 holds (a person turn ran in the last 2 minutes, or a
    // person's ask came in while the digest was opened); it expires after 2 minutes as before. A
    // digest ask 2 minutes old or older is expired: the digests' next tick ends it, and no delivery
    // between its expiry and that tick may paste it.
    const now = this.deps.now();
    return q.find((a) => a.source !== "restart" && !(a.source === "digest" && (stop || now - a.createdAt >= DIGEST_DELIVER_MS || this.personFirst())));
  }

  private envelope(a: AideAsk, now: number): string {
    return askEnvelope({ text: a.text, origin: a.origin, source: a.source, askedFrom: a.askedFrom, ...(a.source === "restart" ? { reason: a.text } : {}), ...(a.source === "digest" ? { wake: this.digestWakes.get(a.turn) } : {}) }, now);
  }

  /** Mark a queued ask delivered: its turn runs, as a turn of the delivering launch. */
  private startAsk(a: AideAsk, launch: string, method: "paste" | "stop", origin: AskOrigin, after: readonly string[]): void {
    const store = this.host.aideStore as AideStore;
    const sess = this.sess(true) as AideSessionStore;
    const now = this.deps.now();
    store.startTurn(a.turn, launch, origin, after);
    sess.setAskState(a.turn, "delivered", now, method);
    if (a.source === "digest") {
      this.digestWakes.delete(a.turn);
      this.onDigestRunning?.(a.turn, now);
    }
  }

  /** Try to deliver the next ask by a paste (REQ-AS-6). */
  async deliver(): Promise<void> {
    if (this.delivering || this.closed || this.moving) return;
    this.delivering = true;
    try {
      this.expireAsks();
      const role = this.host.role();
      if (!role || !this.supervised(role.launch.id)) return;
      const store = this.host.aideStore;
      const sess = this.sess();
      if (!store || !sess || store.openTurnOf(role.launch.id)) return;
      const next = this.nextAsk(sess);
      if (!next) return;
      const s = role.session;
      const now = this.deps.now();
      const plan = planDelivery(s, now, this.deps.rules);
      if (plan.method === "wake") {
        this.deps.log(`aide: the role session ${s.sid} reads as a background session; the ask waits`);
        return;
      }
      if (plan.method !== "paste") return;
      const text = this.envelope(next, now);
      this.deps.typed(text, next.turn);
      const ok = await this.deps.paste(plan.pane, text, { socketPath: s.tmuxSocket });
      if (!ok) {
        this.deps.untype(next.turn);
        return;
      }
      const t = store.turn(next.turn);
      this.startAsk(next, role.launch.id, "paste", next.origin, t?.after ?? []);
      this.pasted = { launch: role.launch.id, turn: next.turn, at: this.deps.now() };
      this.deps.markWorking(s.sid);
    } finally {
      this.delivering = false;
    }
  }

  /** A UserPromptSubmit of a role session that a paste explains (within 3 s of it) joins its turn. */
  joinsPaste(sid: string): boolean {
    const p = this.pasted;
    const l = this.host.boundLaunchOf(sid);
    if (!p || !l || p.launch !== l.id || this.deps.now() - p.at > PASTE_JOIN_MS) return false;
    this.pasted = undefined;
    return true;
  }

  /**
   * After a hook of a session: for the role session of a supervised launch, the `Stop` reply (the
   * next ask, REQ-AS-6) and a delivery try. `closed`: the turn this `Stop` closed.
   */
  afterHook(kind: HookKind, sid: string, ev: HookEvent, closed: AideTurn | undefined): object | undefined {
    const l = this.host.boundLaunchOf(sid);
    if (!l || !this.supervised(l.id)) return undefined;
    if (kind !== "Stop") {
      void this.deliver().catch(() => undefined);
      return undefined;
    }
    // RL-48 REQ-PIN-8: the pin moved away: no further ask; End at this idle moment.
    if (this.moving) {
      void Promise.resolve()
        .then(() => this.endMoved(false))
        .catch((e) => this.deps.log(`aide: ${e instanceof Error ? e.message : String(e)}`));
      return undefined;
    }
    this.later(250, () => this.deliver());
    if (this.restart) {
      if (closed && closed.id === this.restart.turn) {
        const turn = closed.id;
        this.later(250, () => this.finishRestart(turn));
      }
      return {};
    }
    if (ev.stopHookActive === true) return undefined;
    const sess = this.sess();
    this.expireAsks();
    const next = sess ? this.nextAsk(sess, true) : undefined;
    if (!next) return undefined;
    const now = this.deps.now();
    const origin = closed ? lowerOrigin(next.origin, closed.origin) : next.origin;
    const after = [...(closed?.after ?? [])];
    for (const x of this.host.aideStore?.turn(next.turn)?.after ?? []) if (!after.includes(x)) after.push(x);
    this.startAsk(next, l.id, "stop", origin, after);
    this.deps.markWorking(sid);
    this.deps.log(`aide: delivered ask ${next.turn} by the Stop hook`);
    return stopReply(this.envelope(next, now));
  }

  // ---------- digests (RL-47 REQ-DG-5) ----------

  /** The wake budget of each queued digest ask, for its envelope's first line. */
  private readonly digestWakes = new Map<number, DigestWake>();

  /**
   * RL-47 send gate 3: a turn of origin `person` runs or ended less than 2 minutes ago, or an ask
   * other than a digest ask is queued.
   */
  personFirst(): boolean {
    const store = this.host.aideStore;
    const now = this.deps.now();
    if (store?.turnsIn("running").some((t) => t.origin === "person")) return true;
    const ended = store?.lastEndOf("person");
    if (ended !== undefined && now - ended < PERSON_FIRST_MS) return true;
    return this.sess()?.queuedAsks().some((a) => a.source !== "digest") ?? false;
  }

  /**
   * RL-47: before send gate 4, a fresh observation of the role session when its last one is old (as
   * the minute check does), so the gate and the paste read the session as it is now.
   */
  async freshen(): Promise<void> {
    const role = this.host.role();
    if (!role || !this.supervised(role.launch.id)) return;
    const o = role.session.observed;
    if (o && this.deps.now() - o.at <= this.deps.rules.observationFreshMs) return;
    await this.deps.reconcile();
  }

  /** RL-47 send gate 4: the supervisor's state, read in the daemon (no route, no preflight). */
  digestGate(): DigestGate {
    const role = this.host.role();
    const busy: DigestGate = { kind: "wait", reason: "waiting: the aide is busy" };
    if (role) {
      if (!this.supervised(role.launch.id)) return { kind: "wait", reason: "the aide runs in a terminal; digests reach only the supervised aide" };
      const s = role.session;
      if (this.restart || this.wantRestart || s.suspended || !this.idleMoment(role.launch, s)) return busy;
      const config = this.config();
      if (config && this.trigger(config, role.launch, s) !== undefined) return busy;
      return { kind: "deliver" };
    }
    const pend = this.host.pending();
    if (pend.some((l) => !this.supervised(l.id))) return { kind: "wait", reason: "the aide runs in a terminal; digests reach only the supervised aide" };
    if (this.downReason !== undefined) return { kind: "wait", reason: `the aide is down: ${this.downReason}` };
    if (pend.length > 0 || this.starting) return { kind: "wait", reason: "waiting: the aide is starting" };
    if (this.restartAt !== undefined) return { kind: "wait", reason: `waiting: the aide starts again at ${hhmm(this.restartAt)}` };
    // REQ-DG-5 "Start": the stored stop reason (A8), which retention does not delete.
    const stopped = this.sess()?.supervisor().stoppedReason;
    if (stopped === undefined || isIdleStop(stopped)) return { kind: "start" };
    return { kind: "wait", reason: "the aide is stopped; the next question or mesh aide start starts it" };
  }

  /** RL-47 A8: the daemon saw `enabled` go from true to false with no supervised launch live. */
  turnedOff(): void {
    if (this.running().length > 0) return;
    const sess = this.sess();
    if (!sess) return;
    this.stoppedReason = TURNED_OFF;
    this.refused = undefined;
    this.persist();
  }

  /**
   * RL-47 REQ-DG-5 "Deliver" step 1: the digest's turn (state `queued`, origin `digest`, sources
   * starting with `digest`) and its ask (source `digest`), not through the ask route. Returns the turn
   * id. The first delivery try is the caller's `deliver()`, so the caller holds the turn id before a
   * paste can run (a gate that holds in between ends the ask).
   */
  async openDigest(text: string, wake: DigestWake): Promise<number> {
    const store = await this.host.openStore();
    const sess = this.sess(true) as AideSessionStore;
    const at = this.deps.now();
    const t = store.queueTurn(this.host.newestLaunch()?.id ?? "", at, "digest", ["digest"]);
    this.digestWakes.set(t.id, wake);
    sess.addAsk({ turn: t.id, text, source: "digest", origin: "digest", state: "queued", createdAt: at });
    this.host.setText(t.id, { question: text, source: "digest" });
    return t.id;
  }

  /** RL-47: the state of a digest ask, and its queue time. */
  digestAsk(turn: number): AideAsk | undefined {
    return this.sess()?.ask(turn);
  }

  /** RL-47: a queued digest ask ends `expired` or `dropped` with a reason; no wake is counted. */
  endDigest(turn: number, state: "expired" | "dropped", reason: string): void {
    const sess = this.sess();
    const store = this.host.aideStore;
    if (!sess || !store || sess.ask(turn)?.state !== "queued") return;
    this.digestWakes.delete(turn);
    sess.setAskState(turn, state);
    store.endTurn(turn, state, this.deps.now());
    this.host.setText(turn, { reason });
  }

  // ---------- the aide pin (RL-48 REQ-PIN-8, REQ-PIN-9) ----------

  /** A launch of this daemon (any mode) is pending, or bound with a live session. */
  liveLaunch(): boolean {
    return this.host.allLaunches().some((l) => l.state === "pending" || (l.state === "bound" && this.liveSession(l.sid) !== undefined));
  }

  /**
   * RL-48 REQ-PIN-9 `POST /local/aide/release` check 1: the error when an aide of this daemon is
   * live or a supervised start runs; else undefined.
   */
  liveForRelease(): string | undefined {
    for (const l of this.host.allLaunches()) {
      if (l.state !== "pending" && !(l.state === "bound" && this.liveSession(l.sid) !== undefined)) continue;
      return this.supervised(l.id) ? "stop the aide first: mesh aide stop" : "exit the aide in its terminal first";
    }
    return this.starting ? "stop the aide first: mesh aide stop" : undefined;
  }

  /**
   * RL-48 REQ-PIN-8: the pin is on another machine now. A pending supervised launch ends now; a
   * bound one gets no further ask and ends at its first idle moment, at the latest 2 minutes from
   * now. A terminal aide is never stopped. With no supervised aide, no start and no back-off,
   * nothing changes.
   */
  async movedTo(pin: AidePin): Promise<void> {
    const running = this.running();
    if (running.length === 0 && !this.starting && this.restartAt === undefined && !this.moving) return;
    this.moveEpoch++;
    this.lastMove = pin;
    this.restartAt = undefined;
    this.restart = undefined;
    this.wantRestart = false;
    for (const l of running) if (l.state === "pending") await this.end(l, movedEnd(pin));
    if (this.running().length === 0) {
      this.moving = undefined;
      this.moveDone(pin);
      return;
    }
    const first = this.moving === undefined;
    this.moving = pin;
    this.persist();
    if (first) {
      const seq = ++this.moveSeq;
      this.later(MOVE_END_MS, async () => {
        if (this.moving && this.moveSeq === seq) await this.endMoved(true);
      });
    }
    await this.endMoved(false);
  }

  /** End the bound aide after a move: at an idle moment, or with `force` (the 2 minutes passed). */
  private async endMoved(force: boolean): Promise<void> {
    const pin = this.moving;
    if (!pin) return;
    const role = this.host.role();
    if (!force && role && this.supervised(role.launch.id) && !(role.session.state === "idle" && role.session.suspended !== true && !this.host.aideStore?.openTurnOf(role.launch.id))) return;
    this.moving = undefined;
    for (const l of this.running()) await this.end(l, movedEnd(pin));
    this.moveDone(pin);
  }

  /** After the end of a move: queued asks dropped, no back-off, the state `stopped` with the move reason. */
  private moveDone(pin: AidePin): void {
    this.dropQueued(`the aide moved to ${pin.name}`);
    this.restartAt = undefined;
    this.refused = undefined;
    this.stoppedReason = `the aide runs on your machine ${pin.name} (${pin.machine}) now${MOVE_HINT}`;
    this.persist();
  }

  // ---------- routes (REQ-AS-9) ----------

  async startRoute(): Promise<{ state: AideStateName }> {
    await this.killLost();
    await this.startSupervised("command");
    return { state: (await this.status()).state as AideStateName };
  }

  async restartRoute(): Promise<{ state: AideStateName }> {
    const role = this.host.role();
    if (role && this.supervised(role.launch.id)) {
      // RL-49 REQ-TS-4: no `await` between these checks and `beginRestart`, which sets `this.restart`
      // before its first `await`; so a tick at the same time cannot begin a second restart.
      if (!this.restart && !this.moving) {
        this.wantRestart = true;
        if (this.idleMoment(role.launch, role.session)) await this.beginRestart(role.launch, "you asked");
        else this.ensureTick();
      }
      return { state: (await this.status()).state as AideStateName };
    }
    return this.startRoute();
  }

  async stopRoute(): Promise<{ state: AideStateName }> {
    const role = this.host.role();
    if (role && !this.supervised(role.launch.id)) throw new HttpError(409, `the aide runs in a terminal (pid ${String(role.session.pid ?? role.launch.pid)}); exit it there`, "aide-live");
    for (const l of this.host.pending()) {
      if (this.supervised(l.id)) continue;
      // A pending terminal launch: a live session of it (RL-44's second key) is the person's to end.
      const s = this.deps.sessions().find((x) => x.state !== "ended" && x.claudeSessionIds.length === 0 && x.name === "aide" && (x.cwd === l.cwd || x.cwd === l.real) && this.host.isAideSession(x.sid));
      if (s) throw new HttpError(409, `an aide is starting in a terminal${s.pid !== undefined ? ` (pid ${s.pid})` : ""}; answer or exit it there`, "aide-live");
      this.host.setLaunchState(l.id, "ended");
      this.deps.log(`aide: launch ${l.id} ended: stopped before it started`);
    }
    if (this.running().length > 0) await this.stopRunning();
    else if (await this.killLost()) {
      this.downReason = LOST_STOPPED;
      this.restartAt = undefined;
      this.dropQueued(STOPPED_ASK);
    } else this.restartAt = undefined;
    // RL-47 A8: every `mesh aide stop` writes the stop reason, also with no supervised launch live.
    this.stoppedReason = STOPPED_BY_PERSON;
    this.refused = undefined;
    this.sess(true);
    this.persist();
    return { state: (await this.status()).state as AideStateName };
  }

  /** `GET /local/aide` (REQ-AS-9): RL-44's reply with the supervised aide's fields. */
  async status(): Promise<Record<string, unknown>> {
    await this.statusPaneCheck();
    const base = this.host.status();
    const config = this.config();
    const out: Record<string, unknown> = { ...base };
    const role = this.host.role();
    const sess = this.sess();
    const store = this.host.aideStore;
    let reason = typeof base.reason === "string" ? base.reason : undefined;
    if (role) {
      if (this.supervised(role.launch.id)) {
        const s = role.session;
        const e = this.ext(role.launch.id);
        out.mode = "supervised";
        out.state = s.suspended ? "suspended" : s.state === "working" || this.restart || this.moving ? "working" : "idle";
        if (this.restart) reason = `restarting: ${this.restart.reason}`;
        // RL-49 REQ-TS-4: a restart the person asked for waits for the idle moment.
        else if (this.wantRestart)
          reason = store?.openTurnOf(role.launch.id) ? "restart pending (you asked): it begins when the running turn ends" : "restart pending (you asked): it begins at the next idle moment";
        if (this.moving) reason = `the aide moved to ${this.moving.name}; it stops after this turn`;
        if (e?.tmuxSocket) out.tmuxSocket = e.tmuxSocket;
        if (!out.pane && e?.pane) out.pane = e.pane;
      } else out.mode = "terminal";
    } else {
      const pend = this.host.pending();
      const term = pend.find((l) => !this.supervised(l.id));
      const sup = pend.find((l) => this.supervised(l.id));
      if (term) {
        out.state = "starting";
        out.mode = "terminal";
        reason = `an aide is starting in a terminal (since ${hhmm(term.createdAt)})`;
      } else if (sup || this.starting) {
        out.state = "starting";
        out.mode = "supervised";
        const e = sup ? this.ext(sup.id) : undefined;
        if (e?.pane) out.pane = e.pane;
        if (e?.tmuxSocket) out.tmuxSocket = e.tmuxSocket;
        if (sup) out.sessionId = sup.id;
        const ph = sup ? this.deps.sessions().find((x) => x.sid === this.placeholders.get(sup.id)) : undefined;
        if (ph) {
          out.sid = ph.sid;
          out.cwd = ph.cwd;
          out.startedAt = ph.startedAt;
        }
        if (ph?.state === "needs_you" && ph.needs === "dialog") reason = `waiting at Claude's folder trust question in pane ${String(e?.pane ?? ph.pane)}; answer it: mesh aide`;
        // RL-55 REQ-FU-4: the hint also before the daemon sees the question on screen.
        else if (sup && e?.pane) reason = `${AIDE_STARTING_PREFIX} ${e.pane}; if Claude asks to trust the folder, answer it: mesh aide`;
      } else if (this.downReason !== undefined) {
        out.state = "down";
        reason = this.downReason;
      } else if (config?.enabled) {
        out.state = "stopped";
        reason ??= this.refused ?? this.stoppedReason;
      } else out.state = "off";
    }
    if (reason !== undefined) out.reason = reason;
    else delete out.reason;
    out.queued = sess?.queuedAsks().length ?? 0;
    const running = store?.turnsIn("running").at(-1);
    if (running) out.turn = { id: running.id, startedAt: sess?.ask(running.id)?.deliveredAt ?? running.at };
    const last = store?.lastTurn();
    if (last) out.lastTurn = { id: last.id, state: last.state, ...(last.endedAt !== undefined ? { endedAt: last.endedAt } : {}), origin: last.origin };
    if (this.restartAt !== undefined) out.restartAt = this.restartAt;
    if (this.notices.length) out.notices = this.notices;
    if (config?.enabled) {
      const p = await this.statusPreflight();
      if (p) out.preflight = { tmux: p.tmux, ...(p.claude !== undefined ? { claude: p.claude } : {}), claudeOk: p.claudeOk };
    }
    return out;
  }

  /** One turn as the routes give it. */
  turnView(t: AideTurn): Record<string, unknown> {
    const sess = this.sess();
    const text = sess?.text(t.id);
    const ask = sess?.ask(t.id);
    const source = text?.source ?? ask?.source;
    return {
      id: t.id,
      at: t.at,
      origin: t.origin,
      ...(source === "tui" || source === "cli" || source === "restart" || source === "digest" ? { source } : {}),
      ...(text ? { question: text.question ?? null, answer: text.answer ?? null } : {}),
      state: t.state,
      views: t.after,
      ...(t.state !== "queued" ? { startedAt: ask?.deliveredAt ?? t.at } : {}),
      ...(t.endedAt !== undefined ? { endedAt: t.endedAt } : {}),
      ...(text?.reason ? { reason: text.reason } : {}),
      ...(ask?.askedFrom ? { askedFrom: ask.askedFrom } : {}),
    };
  }

  /** `GET /local/aide/turns?since=&limit=`. Without aide.db: no turns, no file made. */
  turns(q: URLSearchParams): { turns: Record<string, unknown>[] } {
    const sinceRaw = q.get("since");
    const limitRaw = q.get("limit");
    const since = sinceRaw === null ? 0 : /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : Number.NaN;
    const limit = limitRaw === null ? 10 : /^\d+$/.test(limitRaw) ? Number(limitRaw) : Number.NaN;
    if (!Number.isSafeInteger(since) || !Number.isInteger(limit) || limit < 1 || limit > 50) throw new HttpError(400, "expected since (a turn id) and limit (1 to 50)", "turn-args");
    const store = this.host.aideStore;
    if (!store) return { turns: [] };
    return { turns: store.turnsAfter(since, limit).map((t) => this.turnView(t)) };
  }

  /** `GET /local/aide/turns/:id`. */
  turn(raw: string): { turn: Record<string, unknown> } {
    const id = /^\d+$/.test(raw) ? Number(raw) : undefined;
    const t = id === undefined ? undefined : this.host.aideStore?.turn(id);
    if (!t) throw new HttpError(404, `no turn ${raw}`, "turn-unknown");
    return { turn: this.turnView(t) };
  }
}
