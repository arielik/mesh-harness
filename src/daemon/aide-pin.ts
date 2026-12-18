// RL-48 (docs/specs/RL-48.md): the daemon's part of the aide pin. The claim before a start
// (REQ-PIN-7), the pin of each sync reply (REQ-PIN-8) and the local routes (REQ-PIN-9). The cache
// only informs `GET /local/aide`; a start is decided by the claim.

import type { AidePin } from "../protocol/index.ts";
import { HttpError } from "./http-error.ts";
import { HubRpcError, type HubLink, readError } from "./hub-link.ts";

/** The `pin` of `GET /local/aide` (REQ-PIN-9). */
export interface AidePinState {
  state: "here" | "elsewhere" | "free" | "local";
  machine?: string;
  name?: string;
  since?: number;
  reason?: string;
}

/** The result of a claim: go on, or refused (409 `aide-elsewhere`). */
export type PinClaim = { ok: true } | { ok: false; error: string };

export const MOVE_HINT = "; move it here: mesh aide move --here";
const DEFAULT_WAIT_MS = 3_000;
const SOLO = "Solo: no team hub";
const NOT_LOGGED_IN = "not logged in to a hub";
const NO_PIN = "the hub has no aide pin";
const NO_ANSWER = "no answer from the hub yet";
const PIN_LOCAL = "the aide pin needs a team hub; with Solo or without a login, one aide per daemon is the rule";
const PIN_UNSUPPORTED = "the hub has no aide pin (it is older than this mesh); one aide per daemon is the rule until the hub is upgraded";
const OFFLINE = "the hub is offline; move the aide when it is back";
/** RL-53: the reason of the pin view when the aide scope is `machine`. */
export const PER_MACHINE = "aide scope machine: this machine has its own aide";
const SCOPE_MACHINE = "the aide scope of this machine is machine, so it has its own aide and uses no pin; for one aide across your machines: mesh setup --aide-scope person";

/** `<YYYY-MM-DD hh:mm>` of a clock value, UTC. */
export const pinTime = (ms: number): string => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

/** The error of a refused claim (REQ-PIN-7). */
export const elsewhereText = (p: AidePin): string => `the aide runs on your machine ${p.name} (${p.machine}) since ${pinTime(p.since)} UTC${MOVE_HINT}`;

export interface AidePinDeps {
  link(): HubLink | undefined;
  log(line: string): void;
  /** How long a start waits for the claim (undefined: 3 000 ms). */
  waitMs(): number | undefined;
  /** A launch of this daemon (any mode) is pending, or bound with a live session. */
  live(): boolean;
  /** The pin is on another machine: stop the supervised aide (REQ-PIN-8). */
  moved(pin: AidePin): void;
  /** RL-53: the aide scope of `daemon.json` (absent: `person`). */
  scope?(): "person" | "machine";
}

type Answer = { kind: "ok"; pin: AidePin | null } | { kind: "error"; e: unknown } | { kind: "timeout" };

const isPin = (v: unknown): v is AidePin => {
  const o = v as Record<string, unknown> | null;
  return !!o && typeof o === "object" && typeof o.machine === "string" && typeof o.since === "number" && typeof o.name === "string";
};

export class AidePinClient {
  private readonly deps: AidePinDeps;
  private cache: AidePinState | undefined;
  /** At most one claim after a sync reply with no holder. */
  private syncClaim = false;
  /** RL-53: at most one release of this machine's pin at a time. */
  private syncRelease = false;
  /**
   * RL-54 REQ-FU-3: the `syncSent` of the link when an answer put the pin on this machine. A sync
   * reply to a request with a `seq` up to this was sent before that answer, so it can be stale.
   */
  private fence = 0;
  /** RL-54: the last `seq` whose stale reply was logged (one line for each `seq`). */
  private fenceLogged: number | undefined;

  constructor(deps: AidePinDeps) {
    this.deps = deps;
  }

  /** The link and this machine's id when the pin applies (team link with a machine id). */
  private team(): { link: HubLink; me: string } | undefined {
    const link = this.deps.link();
    const c = link?.credentials();
    if (!link || link.mode !== "team" || !c?.machine) return undefined;
    return { link, me: c.machine };
  }

  private stateOf(pin: AidePin | null, me: string): AidePinState {
    if (!pin) return { state: "free" };
    return { state: pin.machine === me ? "here" : "elsewhere", machine: pin.machine, name: pin.name, since: pin.since };
  }

  /** RL-53: the aide scope is `machine`: no claim, no move, no stop by a pin elsewhere. */
  private perMachine(): boolean {
    return this.deps.scope?.() === "machine";
  }

  /** `pin` of `GET /local/aide`, from the cache (no hub call). */
  view(): AidePinState {
    if (this.perMachine()) return { state: "local", reason: PER_MACHINE };
    const link = this.deps.link();
    link?.credentials();
    if (link?.mode === "solo") return { state: "local", reason: SOLO };
    if (!this.team()) return { state: "local", reason: NOT_LOGGED_IN };
    return this.cache ?? { state: "local", reason: NO_ANSWER };
  }

  /** The credentials name another hub or machine: what the cache says is of the old one. */
  forget(): void {
    this.cache = undefined;
    this.fence = 0;
  }

  /** RL-54 REQ-FU-3: an answer of this machine's claim or move put the pin here. */
  private setFence(link: HubLink, pin: AidePin | null, me: string): void {
    if (pin?.machine === me) this.fence = link.syncSent;
  }

  /** The claim before a start (REQ-PIN-7). */
  async claim(): Promise<PinClaim> {
    if (this.perMachine()) return { ok: true };
    const t = this.team();
    if (!t || t.link.offline) return { ok: true };
    const call = this.claimCall(t.link, t.me, false);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<Answer>((done) => {
      timer = setTimeout(() => done({ kind: "timeout" }), this.deps.waitMs() ?? DEFAULT_WAIT_MS);
    });
    const first = await Promise.race([call, timeout]);
    clearTimeout(timer);
    if (first.kind === "timeout") {
      this.cache = { state: "local", reason: NO_ANSWER };
      void call.then((late) => this.handle(late, t.me, true));
      return { ok: true };
    }
    return this.handle(first, t.me, false);
  }

  private claimCall(link: HubLink, me: string, take: boolean): Promise<Answer> {
    return link.rpc<{ aide?: unknown }>("POST", `/v1/machines/${me}/aide`, { take }).then(
      (r) => ({ kind: "ok" as const, pin: isPin(r?.aide) ? r.aide : null }),
      (e: unknown) => ({ kind: "error" as const, e }),
    );
  }

  /** An answer of a claim. `late`: the start did not wait for it; a refusal is a move. */
  private handle(a: Answer, me: string, late: boolean): PinClaim {
    if (a.kind === "timeout") return { ok: true };
    if (a.kind === "ok") {
      this.cache = this.stateOf(a.pin, me);
      const link = this.deps.link();
      if (link) this.setFence(link, a.pin, me);
      return { ok: true };
    }
    const e = a.e;
    if (e instanceof HubRpcError && e.status === 409 && e.code === "aide-elsewhere") {
      const holder = isPin(e.details) ? e.details : undefined;
      if (holder) this.cache = this.stateOf(holder, me);
      // RL-53: the scope became `machine` while the claim ran: a refusal stops nothing.
      if (this.perMachine()) return { ok: true };
      if (late) {
        if (holder) this.deps.moved(holder);
        return { ok: true };
      }
      return { ok: false, error: holder ? elsewhereText(holder) : `${e.message}${MOVE_HINT}` };
    }
    if (e instanceof HubRpcError && e.status === 404 && e.code === undefined) {
      this.cache = { state: "local", reason: NO_PIN };
      return { ok: true };
    }
    this.deps.log(`aide pin: ${e instanceof Error ? e.message : String(e)}; one aide per daemon`);
    return { ok: true };
  }

  /** The `aide` key of a sync reply (REQ-PIN-8). */
  onSync(pin: AidePin | null, seq?: number): void {
    const t = this.team();
    if (!t) return;
    // RL-54 REQ-FU-3: a reply to a request sent before this machine's claim or move answer.
    if (pin && pin.machine !== t.me && this.cache?.state === "here" && typeof seq === "number" && seq <= this.fence) {
      if (this.fenceLogged !== seq) {
        this.fenceLogged = seq;
        this.deps.log(`aide pin: a sync reply names ${pin.name} (${pin.machine}), but it was sent before this machine's claim; ignored`);
      }
      return;
    }
    this.cache = this.stateOf(pin, t.me);
    if (this.perMachine()) {
      // RL-53: a pin this machine still holds would refuse the aide of the person's other
      // machines: release it. A pin elsewhere stops nothing here.
      if (pin?.machine === t.me && !this.syncRelease && !t.link.offline) {
        this.syncRelease = true;
        void t.link
          .rpc<{ aide?: unknown }>("POST", `/v1/machines/${t.me}/aide/release`, {})
          .then(
            (r) => {
              this.cache = this.stateOf(isPin(r?.aide) ? r.aide : null, t.me);
              this.deps.log("aide pin: released (aide scope machine)");
            },
            (e: unknown) => this.deps.log(`aide pin: release (aide scope machine): ${e instanceof Error ? e.message : String(e)}`),
          )
          .finally(() => {
            this.syncRelease = false;
          });
      }
      return;
    }
    if (pin?.machine === t.me) return;
    if (pin) {
      this.deps.moved(pin);
      return;
    }
    if (!this.deps.live() || this.syncClaim) return;
    this.syncClaim = true;
    void this.claimCall(t.link, t.me, false)
      .then((a) => this.handle(a, t.me, true))
      .finally(() => {
        this.syncClaim = false;
      });
  }

  /** Checks 1 and 2 of `POST /local/aide/move` (also of the release). */
  private ready(): { link: HubLink; me: string } {
    const t = this.team();
    if (!t) throw new HttpError(409, PIN_LOCAL, "aide-pin-local");
    if (t.link.offline) throw new HttpError(502, OFFLINE, "hub-unreachable");
    return t;
  }

  private hubError(e: unknown): HttpError {
    if (e instanceof HubRpcError) {
      if (e.status === 404 && e.code === undefined) return new HttpError(409, PIN_UNSUPPORTED, "aide-pin-unsupported");
      // Review RL-48-diff-r1 N5: the other hub errors as the read routes answer them.
      return readError(e) as HttpError;
    }
    return new HttpError(500, e instanceof Error ? e.message : String(e));
  }

  /** `POST /local/aide/move` (REQ-PIN-9). */
  async move(): Promise<{ pin: AidePinState; previous?: { machine: string; name: string } }> {
    if (this.perMachine()) throw new HttpError(409, SCOPE_MACHINE, "aide-scope-machine");
    const t = this.ready();
    const before = this.cache;
    let r: { aide?: unknown };
    try {
      r = await t.link.rpc<{ aide?: unknown }>("POST", `/v1/machines/${t.me}/aide`, { take: true });
    } catch (e) {
      throw this.hubError(e);
    }
    this.cache = this.stateOf(isPin(r?.aide) ? r.aide : null, t.me);
    this.setFence(t.link, isPin(r?.aide) ? r.aide : null, t.me);
    const prev = before?.state === "elsewhere" && before.machine !== undefined && before.machine !== t.me ? { machine: before.machine, name: before.name ?? before.machine } : undefined;
    return { pin: this.cache, ...(prev ? { previous: prev } : {}) };
  }

  /** `POST /local/aide/release` after its check 1 (REQ-PIN-9). */
  async release(): Promise<{ pin: AidePinState }> {
    const t = this.ready();
    let r: { aide?: unknown };
    try {
      r = await t.link.rpc<{ aide?: unknown }>("POST", `/v1/machines/${t.me}/aide/release`, {});
    } catch (e) {
      throw this.hubError(e);
    }
    this.cache = this.stateOf(isPin(r?.aide) ? r.aide : null, t.me);
    return { pin: this.cache };
  }
}
