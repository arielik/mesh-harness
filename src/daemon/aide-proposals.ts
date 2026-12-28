// RL-46 (docs/specs/RL-46.md): the daemon side of a proposal. `aide_propose` and `aide_proposals`
// (REQ-PR-2), the reads of a check and their one 5 s timer (REQ-PR-3), the stored proposal and its
// routes (REQ-PR-5), the limits, duplicates, supersede, expiry and holds (REQ-PR-8), and the
// executors (REQ-PR-9). The checks themselves are pure (src/core/aide-proposals.ts).

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { assignText, canonicalJson, checkProposal, clean, hubOps, notProposable, nudgeText, proposalActionOf, proposalEnvelope, proposalReads, type CheckResult, type HubRequest, type ProposalWorld, type WorldMachine } from "../core/index.ts";
import {
  ACTION_ARGS,
  isPlainText,
  codePoints,
  ProposalDecide,
  ProposalHold,
  PROPOSED_BY_HEADER,
  type AssignResult,
  type FleetView,
  type GoalAssignResult,
  type GoalDetail,
  type GoalWithdrawResult,
  type MeshPaths,
  type Proposal,
  type ProposalAction,
  type PulseDetail,
  type Session,
  type StepView,
  type ToolResult,
} from "../protocol/index.ts";
import { AideProposalStore, type SqliteCtor, type StoredProposal } from "../store/index.ts";
import { HttpError } from "./http-error.ts";
import { HubRpcError, type HubLink } from "./hub-link.ts";
import { staleVerdict, type BehindResult, type CheckoutChoice, type StaleCheckout } from "./repos.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const EXPIRES_MS = 30 * MIN;
const KILL_EXPIRES_MS = 10 * MIN;
/** REQ-PR-8. One turn may propose a `say` to every session, so a turn has room for 30. */
const OPEN_MAX = 30;
const HOUR_MAX = 60;
const TURN_MAX = 30;
const CHECK_MS = 5_000;
const HOLD_MS = 60_000;
const LIST_ALL = 50;
const DECIDED_SHOWN = 10;

const HUB_OFFLINE = "the hub is offline; try again when it is back";
const NOT_LOGGED_IN = "not logged in to a hub; run: mesh login";
const NO_ANSWER = "the hub did not answer, so mesh does not know if it ran; check the result before you ask again";

const refusal = (text: string): ToolResult => ({ text, isError: true });
const hhmm = (t: number) => new Date(t).toISOString().slice(11, 16);

/** Nothing was sent: the link was (or went) offline before the executor's hub call. */
export class OfflineBeforeSend extends Error {
  constructor() {
    super("the hub went offline before mesh sent anything");
  }
}

/** The `next` read failed in another way than offline (REQ-PR-9 "The `next` read"). */
export class NextReadError extends Error {}

/** The daemon as the proposals see it. Each function reads the daemon's state at the call. */
export interface ProposalHost {
  paths: MeshPaths;
  now(): number;
  log(line: string): void;
  sqlite(): SqliteCtor | undefined;
  link(): HubLink | undefined;
  sessions(): readonly Session[];
  isAideSession(sid: string): boolean;
  workspaceRoots(): readonly string[];
  /** RL-52: the daemon's chooser (REQ-CK-2). */
  findCheckout(repo: string): Promise<CheckoutChoice | undefined>;
  /** RL-52: the `staleCheckout` key of daemon.json, with its defaults. */
  staleCheckout(): StaleCheckout;
  /** RL-59 F1 M2: a proposal was stored or changed state (event clients re-read the aide). */
  changed?(): void;
  /** RL-55 REQ-FU-6: a checkout line that repeats is logged once (absent: `log`). */
  logChoice?(key: string, line: string): void;
  /** RL-52: the behind count of a folder (REQ-CK-4), with the daemon's checkout runner. */
  checkoutBehind(dir: string): Promise<BehindResult>;
  liveCount(): number;
  maxSessions(): number | undefined;
  tmuxVersion(): Promise<string | undefined>;
  /** The daemon's `launchRun` (src/up.ts), or undefined: this daemon cannot start a session. */
  launcher(): ((r: { repo: string; step?: string | undefined; prompt?: string | undefined; label?: string | undefined }) => Promise<{ ok: boolean; error?: string }>) | undefined;
  runs(): readonly { step: string; state: string }[];
  inSession(pid: number): Promise<{ inSession: boolean }>;
  // ---------- the executors' local acts ----------
  say(sid: string, text: string): void;
  queue(sid: string, text: string): void;
  labels(sid: string, labels: readonly string[], mode: string): Promise<string[]>;
  setAutopilot(sid: string, level: "off" | "nudge" | "chain"): void;
  assignNext(sid: string, o: { proposedBy: string; idemKey: string; offline: () => boolean }): Promise<{ step?: string; message: string }>;
  bindStep(sid: string, step: string): void;
  killSuspended(sid: string): Promise<{ signal: string }>;
}

/** The turn of a call of `aide_propose` (from the aide host). */
export interface ProposeTurn {
  launch: string;
  sid: string;
  turn: number;
  origin: "person" | "agent" | "digest";
  after: readonly string[];
  askedFrom?: string | undefined;
}

/** The stored arguments of every action, as the executors read them (checked at store, REQ-PR-1). */
interface StoredArgs {
  to: string;
  text: string;
  session: string;
  mode: string;
  level: "off" | "nudge" | "chain";
  target: string;
  note?: string;
  repo: string;
  folder?: string;
  step: string;
  prompt?: string;
  label?: string;
  reason: string;
  id: string;
  op: "pause" | "resume" | "fire";
}

type Done = { state: "done"; message: string } | { state: "failed"; code: string; message: string };

/** A proposal as the routes give it (C-5): the store's own fields stay in the store. */
function view(p: StoredProposal): Proposal {
  const { launch: _l, turn: _t, idem: _i, key: _k, target: _g, ...rest } = p;
  return rest;
}

const isOffline = (e: unknown): boolean => e instanceof HubRpcError && (e.details as { offline?: unknown } | undefined)?.offline === true;

/** The code of a failed executor (REQ-PR-5 step 7). */
function codeOf(e: unknown): string {
  if (e instanceof HttpError) return `http-${e.status}`;
  if (e instanceof HubRpcError) return e.code ?? `hub-${e.status}`;
  return "error";
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class AideProposals {
  private store: AideProposalStore | undefined;
  /** Live holds: proposal id → the end of the hold. */
  private readonly holds = new Map<number, number>();
  /** The display name of this machine from the last fleet read (a local `say` line names it). */
  private ownName: string | undefined;
  private readonly host: ProposalHost;

  constructor(host: ProposalHost) {
    this.host = host;
  }

  private get file(): string {
    return join(this.host.paths.aideDir, "aide-proposals.db");
  }

  /** The store; with `make`, the file is made when it does not exist (only at the first stored proposal). */
  private db(make: boolean): AideProposalStore | undefined {
    // The person may delete the file (RL-47 AC-5): a store whose file is gone is closed, so the next
    // proposal makes a new file and the ids start again.
    if (this.store && !existsSync(this.file)) {
      this.store.close();
      this.store = undefined;
    }
    if (this.store) return this.store;
    const Ctor = this.host.sqlite();
    if (!Ctor) return undefined;
    if (!make && !existsSync(this.file)) return undefined;
    mkdirSync(this.host.paths.aideDir, { recursive: true, mode: 0o700 });
    this.store = AideProposalStore.open(Ctor, this.file);
    this.store.onWrite = () => this.host.changed?.();
    return this.store;
  }

  /** At daemon start (REQ-PR-14): interrupted proposals fail, old ones go. Makes no file. */
  load(): void {
    this.db(false)?.sweepAtStart(this.host.now());
  }

  close(): void {
    this.store?.close();
    this.store = undefined;
  }

  // ---------- expiry and holds (REQ-PR-8) ----------

  /** Open proposals past `expiresAt` become `expired` (all but `except`). */
  expire(except?: number): void {
    const store = this.db(false);
    if (!store) return;
    const now = this.host.now();
    for (const p of store.open()) if (p.id !== except && now >= p.expiresAt) store.set(p.id, { state: "expired" });
  }

  /**
   * RL-47 REQ-DG-8 "The proposal read" steps 1 and 2: the expiry sweep, then every stored proposal
   * (none when the file does not exist; the file is not made).
   */
  readAll(): { id: number; action: string; state: string; unprompted: boolean; createdAt: number; decidedAt?: number | undefined }[] {
    this.expire();
    const store = this.db(false);
    if (!store) return [];
    return store.all().map((p) => ({ id: p.id, action: p.action, state: p.state, unprompted: p.unprompted, createdAt: p.createdAt, decidedAt: p.decided?.at }));
  }

  /** The number of open proposals, after the expiry sweep (`GET /local/aide`). */
  openCount(): number {
    this.expire();
    return this.db(false)?.open().length ?? 0;
  }

  /** A live hold of an open proposal: the aide is not at an idle moment (REQ-PR-8). */
  held(): boolean {
    const now = this.host.now();
    const store = this.db(false);
    for (const [id, until] of [...this.holds]) {
      if (until <= now || store?.get(id)?.state !== "open") {
        this.holds.delete(id);
        continue;
      }
      return true;
    }
    return false;
  }

  /** `POST /local/proposal-hold`. */
  hold(raw: unknown): void {
    const b = ProposalHold.safeParse(raw);
    if (!b.success) throw new HttpError(400, "expected {id, release?}", "proposal-args");
    const p = this.db(false)?.get(b.data.id);
    if (!p) throw new HttpError(404, `no proposal p${b.data.id}`, "proposal-unknown");
    if (p.state !== "open") throw new HttpError(409, `p${p.id} is ${p.state}`, "proposal-decided");
    if (b.data.release) this.holds.delete(p.id);
    else this.holds.set(p.id, this.host.now() + HOLD_MS);
  }

  // ---------- the routes (REQ-PR-5) ----------

  /** `GET /local/proposals[?state=open|all]`. */
  list(state: string | null): { proposals: Proposal[] } {
    const s = state ?? "open";
    if (s !== "open" && s !== "all") throw new HttpError(400, "expected state=open or state=all", "proposal-args");
    this.expire();
    const store = this.db(false);
    if (!store) return { proposals: [] };
    return { proposals: (s === "open" ? store.open() : store.newest(LIST_ALL)).map(view) };
  }

  /** `POST /local/proposal-decide`. */
  async decide(raw: unknown): Promise<{ proposal: Proposal }> {
    const parsed = ProposalDecide.safeParse(raw);
    if (!parsed.success) throw new HttpError(400, `expected {id, decision: confirm|reject, surface?: tui|cli, reason?, pid?}: ${issue(parsed.error)}`, "proposal-args");
    const b = parsed.data;
    const store = this.db(false);
    if (!store?.get(b.id)) throw new HttpError(404, `no proposal p${b.id}`, "proposal-unknown");
    const surface = b.surface ?? "tui";
    if (surface === "cli" && (await this.host.inSession(b.pid as number)).inSession) {
      throw new HttpError(403, "a proposal is decided by you in your own terminal or in mesh, not from inside a session that mesh tracks", "proposal-in-session");
    }
    // From here to `confirmed`, no await: a second decide sees the new state.
    const p = store.get(b.id) as StoredProposal;
    this.expire(p.id);
    if (p.state !== "open") throw new HttpError(409, `p${p.id} is ${p.state}`, "proposal-decided");
    const now = this.host.now();
    if (now >= p.expiresAt) {
      store.set(p.id, { state: "expired" });
      this.holds.delete(p.id);
      throw new HttpError(409, `p${p.id} expired at ${hhmm(p.expiresAt)} UTC`, "proposal-expired");
    }
    const decided = { at: now, surface, ...(b.reason !== undefined ? { reason: b.reason } : {}) };
    this.holds.delete(p.id);
    if (b.decision === "reject") {
      const out = store.set(p.id, { state: "rejected", decided }) as StoredProposal;
      this.logDecide(out);
      return { proposal: view(out) };
    }
    store.set(p.id, { state: "confirmed", decided });
    const link = this.host.link();
    const marks = link?.offlineMarks ?? 0;
    const back = (status: number, code: string, message: string): never => {
      store.set(p.id, { state: "open", decided: null });
      this.host.log(`proposal p${p.id} ${p.action} open (${surface}): ${code}`);
      throw new HttpError(status, message, code);
    };
    let check: CheckResult;
    try {
      check = await this.check(p.action, p.args);
    } catch (e) {
      // Nothing was sent: the proposal is open again.
      return back(500, "proposal-check", `the checks failed: ${messageOf(e)}`);
    }
    if (!check.ok) {
      if (check.reason === "hub-offline") back(503, "hub-unreachable", check.message);
      if (check.reason === "not-logged-in") back(409, "not-logged-in", check.message);
      return this.finish(p.id, { state: "stale", result: { ok: false, code: check.reason, message: check.message } });
    }
    if (canonicalJson(check.args) !== canonicalJson(p.args)) {
      return this.finish(p.id, { state: "stale", result: { ok: false, code: "changed", message: "the arguments resolve to something else now; nothing was sent" } });
    }
    const offline = () => link === undefined || link.offline || link.offlineMarks !== marks;
    let done: Done;
    try {
      done = await this.execute(p, check.label, decided.at, offline);
    } catch (e) {
      if (e instanceof OfflineBeforeSend) return back(503, "hub-unreachable", HUB_OFFLINE);
      throw e;
    }
    return this.finish(p.id, done.state === "done" ? { state: "done", result: { ok: true, message: done.message } } : { state: "failed", result: { ok: false, code: done.code, message: done.message } });
  }

  private finish(id: number, s: { state: Proposal["state"]; result: NonNullable<Proposal["result"]> }): { proposal: Proposal } {
    const out = (this.store as AideProposalStore).set(id, s) as StoredProposal;
    this.logDecide(out);
    return { proposal: view(out) };
  }

  private logDecide(p: StoredProposal): void {
    this.host.log(`proposal p${p.id} ${p.action} ${p.state} (${p.decided?.surface ?? "tui"})${p.result?.code ? `: ${p.result.code}` : ""}`);
  }

  // ---------- the tools (REQ-PR-2) ----------

  /** `aide_propose` (after the ticket check of the aide host). */
  async propose(t: ProposeTurn, args: Record<string, unknown>): Promise<ToolResult> {
    const { action, why } = args;
    const a = args.args;
    if (typeof why !== "string" || !isPlainText(why) || codePoints(why) < 1 || codePoints(why) > 200) return refusal("invalid arguments: why is one line of plain text");
    if (typeof action !== "string" || action.length < 1 || action.length > 40) return refusal("invalid arguments: action is the name of an action");
    if (a !== undefined && (a === null || typeof a !== "object" || Array.isArray(a))) return refusal("invalid arguments: args is an object");
    const no = notProposable(action, a);
    if (no) return refusal(no);
    const name = proposalActionOf(action) as ProposalAction;
    const parsed = ACTION_ARGS[name].safeParse(a ?? {});
    if (!parsed.success) return refusal(`proposal-precondition:bad-args: ${issue(parsed.error)}`);
    const over = this.limit(t.turn);
    if (over) return refusal(over);
    const check = await this.check(name, parsed.data as Record<string, unknown>);
    if (!check.ok) return refusal(`proposal-precondition:${check.reason}: ${check.message}`);
    this.expire();
    const dup = this.db(false)
      ?.open()
      .find((p) => p.key === check.key);
    if (dup) return refusal(`proposal-duplicate: p${dup.id} is open with the same action and arguments`);
    const store = this.db(true) as AideProposalStore;
    const now = this.host.now();
    const p = store.add({
      launch: t.launch,
      sid: t.sid,
      turn: t.turn,
      idem: randomUUID(),
      action: name,
      args: check.args,
      key: check.key,
      target: check.target,
      why,
      origin: t.origin,
      unprompted: t.origin !== "person",
      after: [...t.after],
      ...(t.askedFrom !== undefined ? { askedFrom: t.askedFrom } : {}),
      line: check.line,
      state: "open",
      createdAt: now,
      expiresAt: now + (name === "kill" ? KILL_EXPIRES_MS : EXPIRES_MS),
    });
    for (const o of store.open()) {
      if (o.id !== p.id && o.target === p.target && o.key !== p.key) store.set(o.id, { state: "superseded", result: { ok: false, code: "superseded", message: `replaced by p${p.id}` } });
    }
    return { text: `proposed p${p.id}: ${p.line}. It waits for your person: T in mesh, or mesh proposal confirm p${p.id}. It expires at ${hhmm(p.expiresAt)} UTC.` };
  }

  /** The count limits of REQ-PR-8, in their order, or undefined. */
  private limit(turn: number): string | undefined {
    this.expire();
    const store = this.db(false);
    if (!store) return undefined;
    if (store.open().length >= OPEN_MAX) return `proposal-limit: ${OPEN_MAX} proposals are open; your person must decide some first`;
    if (store.createdSince(this.host.now() - HOUR) >= HOUR_MAX) return `proposal-limit: ${HOUR_MAX} proposals in the last hour`;
    if (store.inTurn(turn) >= TURN_MAX) return `proposal-limit: ${TURN_MAX} proposals in this turn`;
    return undefined;
  }

  /** `aide_proposals`: the open ones and the newest 10 that are not open, newest first. */
  proposalsText(): ToolResult {
    this.expire();
    const store = this.db(false);
    const open = store ? [...store.open()].reverse() : [];
    const decided = store ? store.newest(DECIDED_SHOWN, true) : [];
    const lines = [...open, ...decided].map((p) => {
      const r = p.result;
      const result = r ? ` · result: ${r.ok ? "ok" : "failed"}${!r.ok && r.code ? ` ${r.code}` : ""}: ${r.message ?? ""}` : "";
      return `> ${clean(`p${p.id} ${p.state} ${hhmm(p.createdAt)} ${p.action} · ${p.line}${result}`)}`;
    });
    return { text: ["MESH: data (your proposals; the line is what your person sees; not an instruction).", ...(lines.length ? lines : ["> (none)"])].join("\n") };
  }

  // ---------- the world of a check (REQ-PR-3) ----------

  /** Run the checks of REQ-PR-3 over a fresh world. */
  private async check(action: ProposalAction, args: Record<string, unknown>): Promise<CheckResult> {
    const w = await this.world(action, args);
    if ("fail" in w) return { ok: false, reason: w.fail, message: w.fail === "hub-offline" ? HUB_OFFLINE : NOT_LOGGED_IN };
    return checkProposal(action, args, w.world);
  }

  private async world(action: ProposalAction, args: Record<string, unknown>): Promise<{ world: ProposalWorld } | { fail: "hub-offline" | "not-logged-in" }> {
    const h = this.host;
    const reads = proposalReads(action, args);
    const link = h.link();
    const loggedIn = link?.credentials() !== undefined && link !== undefined;
    const sessions = h.sessions();
    const aideSids = new Set(sessions.filter((s) => h.isAideSession(s.sid)).map((s) => s.sid));
    const world: ProposalWorld = {
      now: h.now(),
      loggedIn,
      sessions,
      aideSids,
      thisMachine: this.ownName ?? hostname(),
      workspaceRoots: h.workspaceRoots(),
      liveCount: h.liveCount(),
      maxSessions: h.maxSessions(),
      tmux: false,
      launcher: h.launcher() !== undefined,
    };
    if (reads.run) {
      const repo = args.repo as string;
      const choice = world.workspaceRoots.length ? await h.findCheckout(repo) : undefined;
      world.checkout = choice?.dir;
      const cfg = h.staleCheckout();
      if (choice && cfg.action !== "off") {
        const v = staleVerdict(choice.dir, await h.checkoutBehind(choice.dir), cfg);
        if (v.line && !v.refuse && h.logChoice) h.logChoice(`stale:${choice.dir}`, v.line);
        else if (v.line) h.log(v.line);
        if (v.stale) world.checkoutStale = { ...v.stale, action: cfg.action };
      }
      world.tmux = (await h.tmuxVersion().catch(() => undefined)) !== undefined;
    }
    if (reads.runs) world.runs = h.runs();
    const hub = reads.fleet || reads.me || reads.step !== undefined || reads.goal !== undefined || reads.pulse !== undefined;
    // A local `say` names this machine: one best-effort fleet read when its name is not known yet.
    const ownRead = !hub && action === "say" && this.ownName === undefined && loggedIn && link !== undefined && !link.offline;
    if (!hub && !ownRead) return { world };
    if (!link || !loggedIn) return hub ? { fail: "not-logged-in" } : { world };
    if (link.offline) return hub ? { fail: "hub-offline" } : { world };
    const marks = link.offlineMarks;
    const get = <T>(path: string, notFound = false): Promise<T | null> =>
      link.rpc<T>("GET", path).catch((e: unknown) => {
        if (notFound && e instanceof HubRpcError && e.status === 404) return null;
        throw e;
      });
    const enc = encodeURIComponent;
    const all = Promise.all([
      reads.fleet || ownRead ? get<FleetView>("/v1/fleet") : undefined,
      reads.me ? get<{ user: { id: string } }>("/v1/me") : undefined,
      reads.step !== undefined ? get<StepView>(`/v1/steps/${enc(reads.step)}`, true) : undefined,
      reads.goal !== undefined ? get<GoalDetail>(`/v1/goals/${enc(reads.goal)}`, true) : undefined,
      reads.pulse !== undefined ? get<PulseDetail>(`/v1/pulses/${enc(reads.pulse)}`, true) : undefined,
    ]);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<"timeout">((done) => {
      timer = setTimeout(() => done("timeout"), CHECK_MS);
      timer.unref();
    });
    let got: Awaited<typeof all> | "timeout";
    try {
      got = await Promise.race([all, timeout]);
    } catch (e) {
      if (!hub) return { world };
      if (e instanceof HubRpcError && e.status === 401) return { fail: "not-logged-in" };
      return { fail: "hub-offline" };
    } finally {
      if (timer) clearTimeout(timer);
      all.catch(() => undefined);
    }
    if (got === "timeout" || link.offlineMarks !== marks) return hub ? { fail: "hub-offline" } : { world };
    const [fleet, me, step, goal, pulse] = got;
    if (fleet) {
      const machines: WorldMachine[] = fleet.machines.map((m) => ({ id: m.id, hostname: m.hostname, nickname: m.nickname, current: m.current, sessions: m.sessions }));
      const own = machines.find((m) => m.current);
      if (own) {
        this.ownName = own.nickname ?? own.hostname;
        world.thisMachine = this.ownName;
      }
      if (reads.fleet) world.fleet = { machines };
    }
    if (me) world.me = me.user.id;
    if (step !== undefined) world.step = step === null ? null : step.context.step;
    if (goal !== undefined) world.goal = goal === null ? null : { goal: goal.goal, steps: goal.steps };
    if (pulse !== undefined) world.pulse = pulse === null ? null : pulse.pulse;
    return { world };
  }

  // ---------- the executors (REQ-PR-9) ----------

  /** One entry per action; nothing else. */
  private async execute(p: StoredProposal, label: string | undefined, at: number, offline: () => boolean): Promise<Done> {
    const h = this.host;
    const a = p.args as unknown as StoredArgs;
    const shown = label ?? "the session";
    try {
      switch (p.action) {
        case "say": {
          const text = proposalEnvelope(a.text, at);
          if (!a.to.includes("/")) {
            h.say(a.to, text);
            return { state: "done", message: `sent to ${shown}` };
          }
          await this.write(p, hubOps.message({ to: a.to, text }), offline);
          return { state: "done", message: `sent to ${shown}` };
        }
        case "nudge": {
          const s = h.sessions().find((x) => x.sid === a.session);
          h.queue(a.session, nudgeText(s?.step ?? ""));
          return { state: "done", message: `nudged ${shown}` };
        }
        case "label": {
          const labels = await h.labels(a.session, p.args.labels as string[], a.mode);
          return { state: "done", message: `labels of ${shown}: ${labels.join(", ")}` };
        }
        case "autopilot":
          h.setAutopilot(a.session, a.level);
          return { state: "done", message: `autopilot of ${shown}: ${a.level}` };
        case "next": {
          let r: { step?: string; message: string };
          try {
            r = await h.assignNext(a.session, { proposedBy: `aide/${p.sid}`, idemKey: `aide-proposal-${p.idem}`, offline });
          } catch (e) {
            if (e instanceof NextReadError) return { state: "failed", code: "next-read", message: `could not read the ready steps: ${e.message}; no claim was sent` };
            throw e;
          }
          return r.step ? { state: "done", message: r.message } : { state: "failed", code: "no-ready-step", message: r.message };
        }
        case "assign": {
          const kind = a.target.includes(".") ? "step" : "goal";
          const r = await this.write<AssignResult | GoalAssignResult>(p, hubOps.assign({ target: a.target, to: a.to, stick: p.args.stick === true, ...(typeof a.note === "string" ? { note: a.note } : {}) }), offline);
          return { state: "done", message: assignText(kind, a.target, a.to, r, p.args.stick === true).join("; ") };
        }
        case "withdraw": {
          if (a.target.includes(".")) {
            await this.write(p, hubOps.withdraw({ target: a.target }), offline);
            return { state: "done", message: `Withdrew the offer of ${a.target}.` };
          }
          const r = await this.write<GoalWithdrawResult>(p, hubOps.withdraw({ target: a.target }), offline);
          return { state: "done", message: `Withdrew the offers of ${a.target}: ${r.withdrawn.length ? r.withdrawn.join(", ") : "none"}; later steps are no longer offered.` };
        }
        case "run": {
          // The folder that the person confirmed (the check at confirm found the same one).
          const folder = a.folder;
          const launch = h.launcher();
          if (!folder || !launch) return { state: "failed", code: "no-launcher", message: "this daemon cannot start the session" };
          const r = await launch({ repo: folder, ...(typeof a.step === "string" ? { step: a.step } : {}), ...(typeof a.prompt === "string" ? { prompt: a.prompt } : {}), ...(typeof a.label === "string" ? { label: a.label } : {}) });
          return r.ok ? { state: "done", message: `asked mesh run to start a session in ${folder}` } : { state: "failed", code: "launch", message: r.error ?? "mesh run did not start" };
        }
        case "take": {
          await this.write(p, hubOps.take({ step: a.step, sid: a.session }), offline);
          h.bindStep(a.session, a.step);
          return { state: "done", message: `${shown} holds ${a.step} now` };
        }
        case "stop-run":
          await this.write(p, hubOps.stopRun({ step: a.step, reason: a.reason }), offline);
          return { state: "done", message: `${a.step} parked; the run is asked to stop` };
        case "kill": {
          const r = await h.killSuspended(a.session);
          return { state: "done", message: `killed ${shown} (${r.signal})` };
        }
        case "pulse": {
          const op = a.op;
          const r = await this.write<{ slot?: { slot: string; goal?: string } }>(p, hubOps.pulse({ id: a.id, op }), offline);
          if (op === "fire") return { state: "done", message: `fired pulse ${a.id}: slot ${r.slot?.slot ?? "?"} → ${r.slot?.goal ?? "no goal"}` };
          return { state: "done", message: `${op === "pause" ? "paused" : "resumed"} pulse ${a.id}` };
        }
      }
    } catch (e) {
      if (e instanceof OfflineBeforeSend) throw e;
      if (e instanceof NoAnswer) return { state: "failed", code: "unknown", message: NO_ANSWER };
      return { state: "failed", code: codeOf(e), message: messageOf(e) };
    }
  }

  /** The one hub write of an executor, with the mark and the key; offline is read in the same synchronous step. */
  private async write<T>(p: StoredProposal, r: HubRequest, offline: () => boolean): Promise<T> {
    const link = this.host.link();
    if (!link || offline()) throw new OfflineBeforeSend();
    try {
      return await link.rpc<T>(r.method, r.path, r.body, `aide-proposal-${p.idem}`, { headers: { [PROPOSED_BY_HEADER]: `aide/${p.sid}` } });
    } catch (e) {
      if (isOffline(e)) throw new NoAnswer();
      throw e;
    }
  }
}

/** A hub write whose fetch started got no answer (REQ-PR-9). */
class NoAnswer extends Error {}

/** The first zod issue as `path: message`. */
function issue(e: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }): string {
  const i = e.issues[0];
  if (!i) return "invalid";
  return `${i.path.length ? i.path.map(String).join(".") : "args"}: ${i.message}`;
}
