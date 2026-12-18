// RL-47 test kit: digests on the RL-45 kit (`As`: a World hub, ann's daemon with the fake tmux and
// fake Claude deps, the World clock). Written from docs/specs/RL-47.md only, blind to the
// implementation.
//
// What the kit does, and the seams it assumes (the spec does not name them, so these are the test's
// choice; the implementation may rename them here):
// - The daemon's `tick()` (REQ-DG-4, every 15 s in production) is called by the test with
//   `Dg.tick()`; the World gives the daemon no tick timer (`tickMs: 0`). The World hub answers the
//   attention read at once, so the check's continuation (REQ-DG-4) ends within the settle time.
// - The aide's sessions and the worker sessions are seen through the reconciler (`claude agents`
//   entries): `idle`, `busy` (working) or `waiting` with `permission prompt` (`needs_you`). Each
//   observation lists the aide's entry and every worker, so the reconciler ends no session.
// - A kept standing instruction comes from the supervised aide: a person's ask, the paste, an
//   `aide_notes instruct` in that turn, the `Stop`, then `POST /local/aide/instruction-decide`
//   (`keep`). The kit then lets 2 minutes and 1 second pass (send gate 3, REQ-DG-5).
// - A digest's paste is a paste whose text starts with `MESH: a digest from mesh`.
// - The attention reads are the `GET /v1/attention` requests of ann's daemon (`p.requests`).
// - `startSupervised` calls are counted with a spy on the daemon's supervisor: the first own property
//   of the daemon that has a function `startSupervised` (AC-13: "a spy on the supervisor").
// - `Dg.tick()` waits for the digest work that the tick starts: the daemon's `digests` (its
//   `check` and `send`) and the supervisor's `deliver` are wrapped, and the tick waits until every
//   call that runs has ended. A fixed real-time settle is not enough on a slow runner: the attention
//   read and the paste can end after it, and the test then reads the state of the tick before. While a
//   test holds a call on purpose (`Dg.holds`, or `p.hold`), the tick does not wait for it.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { As, hhmm, HOUR, MIN, rows, type Sup } from "./aide-session-kit.ts";
import { sleep } from "./relay-kit.ts";
import type { Json, Person } from "./world.ts";

export { hhmm, HOUR, MIN };

/** The kept standing instruction of the kit (the guide's example, REQ-DG-11). */
export const RULE = "on a digest, propose a nudge for a stalled step of mine";
export const DIGEST_HEAD = "MESH: a digest from mesh (";
export const NO_KEPT = "no kept standing instruction; keep one with: mesh aide notes --confirm <id>";
export const FIRST_LOOK = "first look taken; digests start at the next change";
export const BUSY = "waiting: the aide is busy";
export const PERSON_FIRST = "waiting: your question comes first";
export const PAUSED = "the fleet is paused";
export const TEN_MIN = "waiting: 10 minutes since the last digest";
export const STOPPED = "the aide is stopped; the next question or mesh aide start starts it";
export const TERMINAL = "the aide runs in a terminal; digests reach only the supervised aide";
export const DROPPED_BY_PERSON = "a question from your person came first";
export const NOT_DELIVERED = "the digest was not delivered within 2 minutes";
/** The grammar of a digest line (REQ-DG-3), and of the `- more` line. */
export const LINE = /^- [a-z_-]+( [a-z]+=[A-Za-z0-9._:/-]+)*$/;

export const AIDE_PID = 47_000;

export interface Worker {
  pid: number;
  name: string;
  sessionId: string;
  status: "idle" | "busy" | "waiting";
  waitingFor?: string;
}

export interface DgOptions {
  /** `aide.digest` (default 15); `undefined` leaves the key out. */
  digest?: number | "off" | undefined;
  wakes?: { hour: number; day: number };
  /** More of the `aide` key (over `{enabled: true, idleStop: "off", digest}`); `null`: no `aide` key. */
  aide?: Record<string, unknown> | null;
  /** Number of worker sessions `w1`..`wN` (default 3), all idle. */
  workers?: number;
  /** Make the supervised aide with a kept instruction (default true). */
  kept?: boolean;
  deps?: Record<string, unknown>;
  tmux?: boolean;
}

export class Dg {
  s!: As;
  a: Sup | undefined;
  /** The status of the aide's own `claude agents` entry. */
  aideStatus: Worker["status"] = "idle";
  aideWaitingFor: string | undefined;
  workers = new Map<string, Worker>();
  /** The id of the kept instruction of the kit. */
  rule: number | undefined;
  /** Calls that the test holds on purpose: while one is on, `tick()` does not wait for the digest work. */
  holds = 0;
  private nextPid = 47_100;
  /** The digest work that runs now (see `track`). */
  private readonly work = new Set<Promise<unknown>>();
  private readonly tracked = new WeakSet<object>();

  get k() {
    return this.s.k;
  }
  get p(): Person {
    return this.s.p;
  }
  get w() {
    return this.s.w;
  }
  get clock() {
    return this.s.clock;
  }

  static async start(o: DgOptions = {}): Promise<Dg> {
    const d = new Dg();
    const digest = "digest" in o ? o.digest : 15;
    const aide = o.aide === null ? null : { ...(digest !== undefined ? { digest } : {}), ...(o.wakes ? { wakes: o.wakes } : {}), ...(o.aide ?? {}) };
    d.s = await As.start({ aide, ...(o.deps ? { deps: o.deps } : {}), ...(o.tmux === false ? { tmux: false } : {}) });
    for (let i = 1; i <= (o.workers ?? 3); i++) d.addWorker(`w${i}`);
    await d.observe();
    if (o.kept !== false) {
      await d.boot();
      await d.clock.advance(2 * MIN + 1000);
    }
    return d;
  }

  async stop(): Promise<void> {
    await this.s.stop();
  }

  // ---- sessions ------------------------------------------------------------------------------

  addWorker(name: string): Worker {
    const pid = ++this.nextPid;
    const wk: Worker = { pid, name, sessionId: `00000000-0000-4000-8000-${String(pid).padStart(12, "0")}`, status: "idle" };
    this.workers.set(name, wk);
    return wk;
  }

  entries(): Json[] {
    return [...this.workers.values()].map((wk) => ({ kind: "interactive", pid: wk.pid, cwd: this.p.repoDir, sessionId: wk.sessionId, status: wk.status, ...(wk.waitingFor ? { waitingFor: wk.waitingFor } : {}), name: wk.name }));
  }

  /** One observation of every session: the aide (when bound and not ended) and the workers. No clock move. */
  async observe(): Promise<void> {
    const aide = this.a ? [{ kind: "interactive", pid: this.a.pid, cwd: this.a.win.cwd, sessionId: this.a.uuid, status: this.aideStatus, ...(this.aideWaitingFor ? { waitingFor: this.aideWaitingFor } : {}), name: "aide" }] : [];
    this.s.lastObs = [...aide, ...this.entries()];
    await this.k.observe(this.s.lastObs);
    await sleep(30);
  }

  /** Set a worker's state through the reconciler. */
  async set(name: string, state: "idle" | "working" | "needs_you"): Promise<void> {
    const wk = this.workers.get(name) ?? this.addWorker(name);
    wk.status = state === "idle" ? "idle" : state === "working" ? "busy" : "waiting";
    if (state === "needs_you") wk.waitingFor = "permission prompt";
    else delete wk.waitingFor;
    await this.observe();
  }

  /** The sid of a worker. */
  sid(name: string): string {
    const wk = this.workers.get(name) as Worker;
    const s = this.w.session(this.p, wk.pid);
    expect(s, `a session for ${name}`).toBeDefined();
    return s.sid;
  }

  /** The aide's own state through the reconciler. */
  async aide(status: Worker["status"], waitingFor?: string): Promise<void> {
    this.aideStatus = status;
    this.aideWaitingFor = waitingFor;
    await this.observe();
  }

  // ---- the supervised aide -------------------------------------------------------------------

  /** Bind the newest window to `pid` with every worker in the observation. */
  async bind(pid = AIDE_PID): Promise<Sup> {
    this.aideStatus = "idle";
    this.a = await this.s.bind(pid, this.entries());
    return this.a;
  }

  /** The aide is idle again (a fresh observation with the workers). */
  async idle(): Promise<void> {
    const a = this.a as Sup;
    this.aideStatus = "idle";
    await this.s.idle(a.pid, a.uuid, a.win, this.entries());
  }

  /** A person's ask, answered by the aide; `inTurn` runs between the paste and the `Stop`. Starts the aide when needed. */
  async personTurn(text: string, inTurn?: (a: Sup) => Promise<void>, pid = AIDE_PID): Promise<number> {
    const r = await this.s.asked(text);
    if (!this.a || this.a.win !== this.s.windows.at(-1)) await this.bind(pid);
    const a = this.a as Sup;
    await this.s.prompt(a, text);
    if (inTurn) await inTurn(a);
    await this.s.stopHook(a, "done");
    await this.idle();
    return r.turn as number;
  }

  /** The supervised aide with the kit's kept instruction. */
  async boot(pid = AIDE_PID): Promise<void> {
    await this.personTurn(
      "keep a rule",
      async (a) => {
        const r = await this.k.tool("aide_notes", a.pid, { op: "instruct", text: RULE }, a.ticket);
        expect(r.isError, r.text).toBeFalsy();
      },
      pid,
    );
    const n = await this.notes();
    const ins = n.instructions.find((x: Json) => x.text === RULE && x.state === "pending");
    expect(ins, "the pending instruction").toBeDefined();
    const d = await this.s.local("POST", "/local/aide/instruction-decide", { id: ins.id, decision: "keep" });
    expect(d.status, JSON.stringify(d.json)).toBe(200);
    this.rule = ins.id as number;
  }

  /** An aide tool call in the open turn of the bound aide. */
  tool(name: string, args: Record<string, unknown>) {
    const a = this.a as Sup;
    return this.k.tool(name, a.pid, args, a.ticket);
  }

  async notes(): Promise<Json> {
    const r = await this.s.local("GET", "/local/aide/notes");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json;
  }

  // ---- the tick and the digests -------------------------------------------------------------

  /**
   * One daemon tick at the World clock. Then a wait until the digest work that runs has ended (the
   * check's continuation, the send and the paste), and a settle.
   */
  async tick(settle = 120): Promise<void> {
    this.track();
    (this.p.daemon as unknown as { tick(): void }).tick();
    await this.settled();
    await sleep(settle);
  }

  /** Wrap the methods of the digest work of the current daemon (once per daemon: a restart makes a new one). */
  private track(): void {
    const daemon = this.p.daemon as unknown as Record<string, unknown>;
    const digests = daemon.digests as Record<string, unknown> | undefined;
    const sup = Object.values(daemon).find((v) => v !== null && typeof v === "object" && typeof (v as Record<string, unknown>).startSupervised === "function") as Record<string, unknown> | undefined;
    for (const [o, names] of [
      [digests, ["check", "send"]],
      [sup, ["deliver"]],
    ] as const) {
      if (!o || this.tracked.has(o)) continue;
      this.tracked.add(o);
      for (const name of names) {
        const real = (o[name] as (...a: unknown[]) => Promise<unknown>).bind(o);
        o[name] = (...a: unknown[]) => {
          const p = real(...a);
          this.work.add(p);
          p.finally(() => this.work.delete(p)).catch(() => undefined);
          return p;
        };
      }
    }
  }

  /** Wait until no digest work runs (at most `ms`), unless the test holds a call on purpose. */
  private async settled(ms = 10_000): Promise<void> {
    const end = Date.now() + ms;
    while (this.work.size > 0 && this.holds === 0 && !this.p.hold && Date.now() < end) {
      await Promise.race([Promise.allSettled([...this.work]), sleep(50)]);
    }
  }

  /** Let `ms` pass on the World clock (the supervisor's timers run), then tick once. */
  async after(ms: number): Promise<void> {
    await this.clock.advance(ms);
    await this.tick();
  }

  digestPastes(): string[] {
    return this.p.pastes.map((x) => x.text).filter((t) => t.startsWith(DIGEST_HEAD));
  }

  /** The digest lines of the newest digest paste (the envelope's lines after the first). */
  lastDigest(): string[] {
    const t = this.digestPastes().at(-1);
    expect(t, "a digest was pasted").toBeDefined();
    return (t as string).split("\n").slice(1);
  }

  /** The aide takes the newest digest paste and answers it (its prompt, then the `Stop`, then idle). */
  async answerDigest(said = "nothing for you in this digest", inTurn?: (a: Sup) => Promise<void>): Promise<void> {
    const a = this.a as Sup;
    const t = this.digestPastes().at(-1) as string;
    await this.s.prompt(a, t);
    if (inTurn) await inTurn(a);
    await this.s.stopHook(a, said);
    await this.idle();
  }

  attentionReads(): number {
    return this.p.requests.filter((q) => q.method === "GET" && q.path === "/v1/attention").length;
  }

  async status(): Promise<Json> {
    return this.s.status();
  }

  async digest(): Promise<Json> {
    return (await this.status()).digest;
  }

  async reason(): Promise<string | undefined> {
    return (await this.digest())?.reason;
  }

  digestDb(): string {
    return join(this.k.paths.aideDir, "aide-digest.db");
  }

  hasDigestDb(): boolean {
    return existsSync(this.digestDb());
  }

  digestRows(sql: string, ...args: unknown[]): Promise<Json[]> {
    return rows(this.digestDb(), sql, ...args);
  }

  async state(): Promise<Json> {
    const r = await this.digestRows("SELECT * FROM digest_state");
    expect(r, "the digest_state row").toHaveLength(1);
    return r[0];
  }

  async turns(): Promise<Json[]> {
    return this.s.turns("?limit=50");
  }

  async digestTurns(): Promise<Json[]> {
    return (await this.turns()).filter((t) => t.origin === "digest");
  }

  /** Every `startSupervised` call of the daemon's supervisor, with its cause. */
  spyStarts(): { calls: unknown[][] } {
    const d = this.p.daemon as unknown as Record<string, unknown>;
    const sup = Object.values(d).find((v) => v !== null && typeof v === "object" && typeof (v as Record<string, unknown>).startSupervised === "function") as Record<string, (...a: unknown[]) => unknown> | undefined;
    expect(sup, "the daemon holds a supervisor with startSupervised").toBeDefined();
    const spy = vi.spyOn(sup as Record<string, (...a: unknown[]) => unknown>, "startSupervised");
    return spy.mock;
  }

  /** A goal of ann whose plan waits for her approval: an `approval` item of her attention. Returns the goal id. */
  async approvalItem(title = "Digest goal"): Promise<string> {
    const g = await this.k.r.call(this.p, "POST", "/v1/goals", { title, primaryRepo: "svc" });
    expect(g.status, JSON.stringify(g.json)).toBe(201);
    const G = g.json.id as string;
    const plan = await this.k.r.call(this.p, "POST", `/v1/goals/${G}/plan`, { steps: [{ id: "a", repo: "svc", kind: "implement", title: "Title a", brief: "b", deps: [] }], approve: false });
    expect(plan.status, JSON.stringify(plan.json)).toBe(201);
    const att = await this.k.r.call(this.p, "GET", "/v1/attention");
    expect(att.json.attention.some((x: Json) => x.kind === "approval" && x.goal === G), "the approval item is in ann's attention").toBe(true);
    return G;
  }

  /** Pause the fleet at the hub as an admin, then let the daemon's link sync. */
  async pauseFleet(): Promise<void> {
    const admin = { userId: "root", roles: ["admin"], tokenHash: "t", tokenKind: "device" };
    await (this.w.hub.svc as unknown as { pauseFleet(a: unknown, r: { reason: string }): Promise<unknown> }).pauseFleet(admin, { reason: "digest test" });
    await this.w.flush();
    await sleep(50);
  }

  // ---- proposals (RL-46) -------------------------------------------------------------------

  /** An `aide_propose` of the bound aide in its open turn: `autopilot off` for a worker (RL-46 REQ-PR-3: no hub read). Returns the proposal id. */
  async propose(worker: string, level: "off" | "nudge" | "chain" = "off"): Promise<number> {
    const r = await this.tool("aide_propose", { action: "autopilot", args: { session: this.sid(worker), level }, why: "digest test" });
    expect(r.isError, r.text).toBeFalsy();
    const m = /proposed p(\d+):/.exec(r.text);
    expect(m, r.text).not.toBeNull();
    return Number((m as RegExpExecArray)[1]);
  }

  /** `GET /local/proposals?state=all` (RL-46 REQ-PR-5). */
  async proposals(): Promise<Json[]> {
    const r = await this.s.local("GET", "/local/proposals?state=all");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.proposals;
  }

  /** `POST /local/proposal-decide` (RL-46 REQ-PR-5). */
  async decide(id: number, decision: "confirm" | "reject"): Promise<Json> {
    const r = await this.s.local("POST", "/local/proposal-decide", { id, decision });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.proposal;
  }

  async resumeFleet(): Promise<void> {
    const admin = { userId: "root", roles: ["admin"], tokenHash: "t", tokenKind: "device" };
    await (this.w.hub.svc as unknown as { resumeFleet(a: unknown, r: object): Promise<unknown> }).resumeFleet(admin, {});
    await this.w.flush();
    await sleep(50);
  }
}

