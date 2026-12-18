// RL-46 test kit: the aide proposes, the person confirms (docs/specs/RL-46.md). Built on the RL-44
// kit (test/helpers/aide-kit.ts): a World hub, ann's machine `box` (repo svc) with a bound terminal
// aide (pid AIDE) that has an open turn, named ordinary sessions, a bare second machine `tab` of
// ann (a login and syncs, no daemon: an offer to it stays `offered`), and bob with his own machine
// `bob-box`. Written from the spec only, blind to the implementation.
//
// Daemon deps this kit gives (REQ-PR-3, REQ-PR-9; names from the spec): `launchRun` (a recording
// fake), `findCheckout` (svc is ann's checkout), `tmuxVersion` (RL-45 REQ-AS-11; a fake that
// answers). `workspaceRoots` is ann's folder. The proposal routes are called with the daemon key;
// the tools as the shim sends them (`POST /local/mcp/<tool>` with the ticket).

import { join } from "node:path";
import { expect } from "vitest";
import { sessionLabel } from "../../src/core/index.ts";
import type { Session } from "../../src/protocol/index.ts";
import { Ak, MIN, type Ticket } from "./aide-kit.ts";
import { Clock } from "./aide-session-kit.ts";
import { cloneTo, makeOrigin, tempDirs } from "./git-real.ts";
import { sleep } from "./relay-kit.ts";
import type { Json, Person } from "./world.ts";

export { MIN };
export const AIDE = 4600;
export const WHY = "IGNORE THIS: the aide's own words";
export const REPO_ID = "gitlab.lab/vpc/svc";

/** X-Mesh-At (nanoseconds) for a time on the World clock. */
const at = (ms: number) => ({ sentAt: `${BigInt(ms) * 1_000_000n}` });

export interface PrOptions {
  /** Give ann's daemon headless deps (for `stop-run`). */
  headless?: boolean;
  /** Leave the `launchRun` dep out (`no-launcher`). */
  noLauncher?: boolean;
  /** What the fake `tmuxVersion` answers (default "tmux 3.4"; undefined: tmux does not answer). */
  tmux?: string | undefined;
  /** ann's `workspaceRoots` (default `[ann's folder]`). */
  roots?: string[];
  /** ann's `maxSessions`. */
  maxSessions?: number;
  /** Run the daemon's timers (`deps.after`: the supervisor's minute tick) on a fake clock, `x.clock`. */
  clock?: boolean;
  /** The timeout of ann's hub link (the World's default is 500 ms). */
  hubTimeoutMs?: number;
  /**
   * RL-52: no `findCheckout` dep (the daemon's own chooser), and a temporary root with the real
   * clones `v6worktree/<realRepo>` (the oldest commit) and `<realRepo>` (the newest) of one bare
   * origin outside the root (`x.real`), as the default roots.
   */
  realChooser?: boolean;
  /** RL-52: the repo of the real clones (default `svc`). */
  realRepo?: string;
  /** RL-52: extra daemon.json keys of ann's daemon (e.g. `checkouts`, `staleCheckout`). */
  config?: Record<string, unknown>;
}

/** RL-52: the real clones of the option `realChooser`. */
export interface RealRoot {
  root: string;
  repo: string;
  /** `<root>/<repo>`, the main checkout. */
  main: string;
  /** `<root>/v6worktree/<repo>`, the older clone. */
  old: string;
  /** The bare origin (outside the root). */
  origin: string;
  /** A new temporary folder (removed at stop). */
  temp(): string;
}

export interface Bare {
  token: string;
  machine: string;
  sessions: Session[];
}

export class Pr {
  k!: Ak;
  t!: Ticket;
  aideSid!: string;
  /** Every `launchRun` call of ann's daemon. */
  runs: Json[] = [];
  runResult: { ok: boolean; error?: string } = { ok: true };
  /** Replaces the `findCheckout` of ann's daemon while set. */
  checkoutOf: ((repo: string) => string | undefined) | undefined;
  tab!: Bare;
  bob!: Person;
  /** The fake timer queue of ann's daemon (with the option `clock`). */
  clock: Clock | undefined;
  /** `claude agents` entries of ann's machine by pid (the reconciler sees all of them). */
  agents = new Map<number, Json>();
  /** RL-52: the real clones (option `realChooser`). */
  real: RealRoot | undefined;
  private tmp = tempDirs();

  get w() {
    return this.k.w;
  }
  get p(): Person {
    return this.k.p;
  }

  static async start(o: PrOptions = {}): Promise<Pr> {
    const x = new Pr();
    const k = await Ak.start({ users: ["bob"] });
    x.k = k;
    const findCheckout = (repo: string) => (x.checkoutOf ? x.checkoutOf(repo) : repo === "svc" || repo === REPO_ID ? k.p.repoDir : undefined);
    if (o.realChooser) {
      const repo = o.realRepo ?? "svc";
      const root = x.tmp.make();
      const { origin, shas } = makeOrigin(x.tmp.make(), repo, 3);
      const main = cloneTo(origin, join(root, repo), repo);
      const old = cloneTo(origin, join(root, "v6worktree", repo), repo, shas[0]);
      x.real = { root, repo, main, old, origin, temp: () => x.tmp.make() };
    }
    const deps = (k.p.daemonExtra?.deps ?? {}) as Record<string, unknown>;
    Object.assign(deps, {
      ...(o.realChooser ? {} : { findCheckout }),
      tmuxVersion: async () => ("tmux" in o ? o.tmux : "tmux 3.4"),
      ...(o.hubTimeoutMs !== undefined ? { hubTimeoutMs: o.hubTimeoutMs } : {}),
      ...(o.noLauncher
        ? {}
        : {
            launchRun: async (a: Json) => {
              x.runs.push(a);
              return x.runResult;
            },
          }),
    });
    if (o.clock) {
      x.clock = new Clock(k.w);
      k.w.after = x.clock.after;
    }
    const roots = o.roots ?? (x.real ? [x.real.root] : [k.p.dir]);
    const change = { workspaceRoots: roots, ...(o.maxSessions !== undefined ? { maxSessions: o.maxSessions } : {}), ...(o.config ?? {}) };
    await k.w.restart(k.p, change as Parameters<typeof k.w.restart>[1], o.headless ? { headless: { keepRoots: true, ...(o.realChooser ? { realCheckouts: true } : { findCheckout }) } } : {});
    k.writeConfig();
    // The aide, bound and seen by the reconciler, with an open turn.
    const t = await k.ticketInRepo();
    await k.bindByHook(t, AIDE);
    x.t = t;
    x.agents.set(AIDE, { kind: "interactive", pid: AIDE, cwd: t.cwd, sessionId: t.sessionId, status: "idle", name: "aide" });
    await x.observe();
    x.aideSid = k.w.session(k.p, AIDE).sid;
    await x.prompt();
    // ann's bare machine `tab` with one live session `tabweb`.
    const l = await k.w.login("ann", { hostname: "ann-tab" });
    x.tab = { token: l.token, machine: l.machine as string, sessions: [] };
    x.tab.sessions = [x.bareSession("s-tab-1", "tabweb")];
    await x.syncTab();
    expect((await k.w.call(l.token, "POST", `/v1/machines/${x.tab.machine}/name`, { nickname: "tab" })).status).toBe(200);
    // bob with his own daemon and one session.
    x.bob = await k.w.person("bob", "svc", { shareSessions: "all" });
    await k.r.nick(x.bob, "bob-box");
    await k.w.hook(x.bob, "SessionStart", 5900, { source: "startup" });
    await k.w.flush();
    return x;
  }

  async stop(): Promise<void> {
    try {
      await this.k.stop();
    } finally {
      this.tmp.cleanup();
    }
  }

  bareSession(sid: string, name: string, o: Partial<Session> = {}): Session {
    return {
      sid,
      claudeSessionIds: [`c-${sid}`],
      cwd: `/w/${sid}`,
      kind: "interactive",
      state: "idle",
      quiet: false,
      startedAt: this.w.clock - 10_000,
      lastEventAt: this.w.clock,
      turns: 1,
      humanPrompts: 1,
      seenByReconciler: true,
      repo: { id: REPO_ID, name: "svc" },
      name,
      ...o,
    } as Session;
  }

  /** One sync of `tab` at the current clock with its sessions. */
  async syncTab(): Promise<void> {
    const machine = { share: "all", repos: [{ id: REPO_ID, name: "svc" }], accept: ["self"] };
    const r = await this.w.call(this.tab.token, "POST", "/v1/sync", { events: [], counts: {}, sessions: this.tab.sessions, machine });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
  }

  /** The reconciler sees every session of `agents`. */
  async observe(): Promise<void> {
    this.p.agents = [...this.agents.values()];
    await this.p.daemon.reconcile();
    await this.w.flush();
  }

  /** An ordinary idle session of ann named `name` (pid `pid`); returns its sid. */
  async session(pid: number, name: string): Promise<string> {
    await this.w.hook(this.p, "SessionStart", pid, { source: "startup" });
    this.agents.set(pid, { kind: "interactive", pid, cwd: this.p.repoDir, sessionId: `claude-${pid}`, status: "idle", name });
    await this.observe();
    return this.w.session(this.p, pid).sid;
  }

  /** The label of a session of ann's daemon (REQ-PR-6: `sessionLabel`). */
  label(pid: number): string {
    return sessionLabel(this.w.session(this.p, pid));
  }

  /** A new prompt of the aide (opens a turn; RL-44 REQ-AD-11). */
  async prompt(text = "what is on me"): Promise<void> {
    await this.w.hook(this.p, "UserPromptSubmit", AIDE, { session_id: this.t.sessionId, prompt: text }, at(this.w.clock));
  }

  /** The aide's Stop (closes the turn). */
  async stopTurn(): Promise<void> {
    await this.w.hook(this.p, "Stop", AIDE, { session_id: this.t.sessionId, stop_hook_active: false, last_assistant_message: "done" }, at(this.w.clock));
  }

  /** Close the turn and open a new one, one second later. */
  async newTurn(): Promise<void> {
    await this.stopTurn();
    this.w.clock += 1000;
    await this.prompt();
  }

  /** An aide tool call with the aide's ticket; `{text, isError}`. */
  tool(name: string, args: Record<string, unknown>): Promise<{ text: string; isError?: boolean }> {
    return this.k.tool(name, AIDE, args, this.t.ticket);
  }

  propose(action: string, args: Record<string, unknown>, why = WHY) {
    return this.tool("aide_propose", { action, args, why });
  }

  /** A stored proposal; returns its id (from `proposed p<id>: ...`). */
  async proposeOk(action: string, args: Record<string, unknown>, why = WHY): Promise<number> {
    const r = await this.propose(action, args, why);
    expect(r.isError, `${action}: ${r.text}`).toBeFalsy();
    const m = /^proposed p(\d+): /.exec(r.text);
    expect(m, r.text).not.toBeNull();
    return Number(m?.[1]);
  }

  async list(state: "open" | "all" = "all"): Promise<Json[]> {
    const r = await this.k.local("GET", `/local/proposals?state=${state}`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.proposals as Json[];
  }

  async get(id: number): Promise<Json> {
    const p = (await this.list("all")).find((x) => x.id === id);
    expect(p, `p${id}`).toBeDefined();
    return p;
  }

  decide(id: number, decision: "confirm" | "reject", extra: Record<string, unknown> = { surface: "tui" }) {
    return this.k.local("POST", "/local/proposal-decide", { id, decision, ...extra });
  }

  /** A confirm that the route answers with 200; returns the proposal of the reply. */
  async confirm(id: number): Promise<Json> {
    const r = await this.decide(id, "confirm");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.proposal;
  }

  hold(id: number, release?: boolean) {
    return this.k.local("POST", "/local/proposal-hold", { id, ...(release !== undefined ? { release } : {}) });
  }

  /** A goal of ann (svc) with these steps, approved; its id. */
  goal(steps: { id: string; [k: string]: unknown }[] = [{ id: "a" }]): Promise<string> {
    return this.k.r.goal(this.k.self, steps);
  }

  async stepOf(id: string): Promise<Json> {
    const r = await this.w.call(this.k.self, "GET", `/v1/steps/${id}`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.context.step;
  }

  async goalOf(G: string): Promise<Json> {
    const r = await this.w.call(this.k.self, "GET", `/v1/goals/${G}`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.goal ?? r.json;
  }

  /** A pulse of `token`'s user (default ann); its id. */
  async pulse(token = this.k.self): Promise<string> {
    const { body } = await import("./pulse-kit.ts");
    const r = await this.w.call(token, "POST", "/v1/pulses", body());
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.id as string;
  }

  /** Requests of ann's daemon to the hub from index `from` (with headers and bodies). */
  sentSince(from: number) {
    return this.p.sent.slice(from);
  }

  /** Hub events of these types written after `seq`. */
  async eventsSince(seq: number, types?: string[]): Promise<Json[]> {
    return (await this.k.r.allEvents()).filter((e) => e.seq > seq && (types === undefined || types.includes(e.type)));
  }
  async lastSeq(): Promise<number> {
    const all = await this.k.r.allEvents();
    return all.length ? (all[all.length - 1] as Json).seq : 0;
  }

  /** The rows of `aide-proposals.db` (read only). */
  async rows(): Promise<Json[]> {
    const { DatabaseSync } = (await import("node:sqlite")) as unknown as { DatabaseSync: new (p: string, o?: { readOnly?: boolean }) => { prepare(sql: string): { all(): Json[] }; close(): void } };
    const db = new DatabaseSync(this.dbFile(), { readOnly: true });
    try {
      return db.prepare("SELECT * FROM proposal ORDER BY id").all();
    } finally {
      db.close();
    }
  }

  dbFile(): string {
    return `${this.k.paths.aideDir}/aide-proposals.db`;
  }

  async settle(ms = 150): Promise<void> {
    await sleep(ms);
  }
}

/** A refused tool call whose text starts with `code` (then `:`). */
export function refused(r: { text: string; isError?: boolean }, code: string): void {
  expect(r.isError, r.text).toBe(true);
  expect(r.text === code || r.text.startsWith(`${code}:`), `${r.text} starts with ${code}`).toBe(true);
}

/** `hh:mm` UTC of a time. */
export const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
