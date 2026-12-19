import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Message, Session, SessionsResponse } from "../protocol/index.ts";
import { LOCAL_EVENTS_SCHEMA, type Invalidation } from "../protocol/local-events.ts";

/**
 * RL-59 WP3: `GET /local/events`, a Server-Sent Events stream of the daemon's state.
 *
 * On connect a client gets `hello` (rev, bootId, the `/local/sessions` snapshot and the status);
 * then `session`, `messages`, `status` and `invalidate` events. The daemon calls `poke()` at its
 * commit points; a flush (at most one per `coalesceMs`) compares what the list shows with what was
 * last sent and sends only the differences, so a burst of hooks is one event per session and an
 * idle daemon sends nothing but the heartbeat comment. No replay buffer: a client that sees a gap
 * reconnects and takes a new `hello`.
 */
export interface EventSourceDeps {
  snapshot(): SessionsResponse;
  status(): Record<string, unknown>;
  log(line: string): void;
}

export interface EventStreamOptions {
  /** Most clients at once; one more is answered 429 (default 16). */
  maxClients?: number;
  /** Changes within this window go out as one flush (default 25 ms). */
  coalesceMs?: number;
  /** A `: ping` comment this often (default 15 s). */
  heartbeatMs?: number;
  /** While a client is connected, look for changes no commit point announced this often (default 3 s; 0: never). */
  sweepMs?: number;
  /** A client whose unsent output passes this is dropped; it reconnects and re-lists (default 1 MiB). */
  maxBufferBytes?: number;
  /** RL-59 F1 S5: after a snapshot that failed, the flush is tried again this much later (default 1 s). */
  retryMs?: number;
}

interface Client {
  id: number;
  res: ServerResponse;
}

export const EVENTS_MAX_CLIENTS = 16;

export class EventStream {
  readonly bootId: string;
  private rev = 0;
  private nextId = 1;
  private clients = new Map<number, Client>();
  private flushTimer: NodeJS.Timeout | undefined;
  private heartbeat: NodeJS.Timeout | undefined;
  private sweeper: NodeJS.Timeout | undefined;
  private pendingInvalid = new Set<Invalidation>();
  private dirty = false;
  private closed = false;
  /** What the clients were last told (set at a hello or a flush). */
  private sentSessions = new Map<string, string>();
  private sentMessages = new Map<number, string>();
  private sentStatus = "";
  private sentAide = "";
  private readonly o: Required<EventStreamOptions>;

  private deps: EventSourceDeps;

  constructor(deps: EventSourceDeps, opts: EventStreamOptions & { bootId?: string } = {}) {
    this.deps = deps;
    this.bootId = opts.bootId ?? randomUUID();
    this.o = {
      maxClients: opts.maxClients ?? EVENTS_MAX_CLIENTS,
      coalesceMs: opts.coalesceMs ?? 25,
      heartbeatMs: opts.heartbeatMs ?? 15_000,
      sweepMs: opts.sweepMs ?? 3_000,
      maxBufferBytes: opts.maxBufferBytes ?? 1 << 20,
      retryMs: opts.retryMs ?? 1_000,
    };
  }

  /** The number of connected clients. */
  get size(): number {
    return this.clients.size;
  }

  /** The current rev (the last event's). */
  get revision(): number {
    return this.rev;
  }

  /** Serve one `GET /local/events` (the caller has checked the key). */
  attach(req: IncomingMessage, res: ServerResponse): void {
    if (this.closed) {
      json(res, 503, { error: "the daemon is stopping" });
      return;
    }
    if (this.clients.size >= this.o.maxClients) {
      json(res, 429, { error: `too many event clients (at most ${this.o.maxClients}); poll /local/sessions instead`, code: "events-busy" });
      return;
    }
    // Changes made before this client came are sent to the others first, so the hello below is
    // exactly the state every client holds at this rev. RL-59 F1 S5: when that flush fails, the others
    // would miss those changes once the hello below re-baselines: they are ended, so they reconnect
    // and take a hello of their own.
    if (this.clients.size > 0) {
      this.dirty = true;
      if (!this.flush()) this.endClients();
    }
    // Read before the stream opens: a snapshot that throws is the route's error, not a broken stream.
    const snapshot = this.deps.snapshot();
    const status = this.deps.status();
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
    res.flushHeaders();
    req.socket.setNoDelay(true);
    req.socket.setKeepAlive(true);
    const c: Client = { id: this.nextId++, res };
    this.clients.set(c.id, c);
    const drop = () => this.drop(c);
    res.on("close", drop);
    res.on("error", drop);
    this.baseline(snapshot, status);
    this.write(c, frame("hello", { rev: this.rev, schema: LOCAL_EVENTS_SCHEMA, bootId: this.bootId, snapshot, status }));
    this.timers();
  }

  /** Something the list shows may have changed: flush within `coalesceMs`. Cheap when no client listens. */
  poke(): void {
    if (this.clients.size === 0) return;
    this.dirty = true;
    this.schedule();
  }

  /** Tell clients to re-read these views (coalesced with other changes). */
  invalidate(what: readonly Invalidation[]): void {
    if (this.clients.size === 0 || what.length === 0) return;
    for (const w of what) this.pendingInvalid.add(w);
    this.schedule();
  }

  /** End every stream (the daemon stops): clients see the stream end and reconnect. */
  close(): void {
    this.closed = true;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    this.endClients();
  }

  /** End every client's stream; each reconnects and takes a new hello. */
  private endClients(): void {
    for (const c of [...this.clients.values()]) {
      this.clients.delete(c.id);
      c.res.end();
    }
    this.stopTimers();
    this.dirty = false;
    this.pendingInvalid.clear();
  }

  private schedule(ms = this.o.coalesceMs): void {
    if (this.flushTimer || this.closed) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      this.flush();
    }, ms);
    this.flushTimer.unref();
  }

  /**
   * Send what changed since the last flush or hello. False when the snapshot failed: nothing was sent,
   * the change stays due (dirty) and a flush is tried again after `retryMs` (RL-59 F1 S5).
   */
  flush(): boolean {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    if (this.clients.size === 0) {
      this.dirty = false;
      this.pendingInvalid.clear();
      return true;
    }
    const out: string[] = [];
    const next = () => ++this.rev;
    if (this.dirty) {
      this.dirty = false;
      let snap: SessionsResponse;
      let status: Record<string, unknown>;
      try {
        snap = this.deps.snapshot();
        status = this.deps.status();
      } catch (e) {
        this.deps.log(`events: snapshot failed: ${String(e)}`);
        // The "sent" maps are untouched, so the next flush that works sends every change since.
        this.dirty = true;
        this.schedule(this.o.retryMs);
        return false;
      }
      const seen = new Set<string>();
      for (const s of snap.sessions) {
        seen.add(s.sid);
        const text = JSON.stringify(s);
        if (this.sentSessions.get(s.sid) === text) continue;
        this.sentSessions.set(s.sid, text);
        out.push(frame("session", { rev: next(), session: s }));
      }
      for (const sid of [...this.sentSessions.keys()]) {
        if (seen.has(sid)) continue;
        this.sentSessions.delete(sid);
        out.push(frame("session", { rev: next(), sid, gone: true }));
      }
      const changed: Message[] = [];
      const gone: number[] = [];
      const ids = new Set<number>();
      for (const m of snap.messages) {
        ids.add(m.id);
        const text = JSON.stringify(m);
        if (this.sentMessages.get(m.id) === text) continue;
        this.sentMessages.set(m.id, text);
        changed.push(m);
      }
      for (const id of [...this.sentMessages.keys()]) {
        if (ids.has(id)) continue;
        this.sentMessages.delete(id);
        gone.push(id);
      }
      if (changed.length || gone.length) out.push(frame("messages", { rev: next(), messages: changed, gone }));
      const st = JSON.stringify(status);
      if (st !== this.sentStatus) {
        this.sentStatus = st;
        out.push(frame("status", { rev: next(), status }));
      }
      const aide = JSON.stringify(snap.aide ?? []);
      if (aide !== this.sentAide) {
        this.sentAide = aide;
        this.pendingInvalid.add("aide");
        out.push(frame("invalidate", { rev: next(), what: [...this.pendingInvalid], aide: snap.aide ?? [] }));
        this.pendingInvalid.clear();
      }
    }
    if (this.pendingInvalid.size) {
      out.push(frame("invalidate", { rev: next(), what: [...this.pendingInvalid] }));
      this.pendingInvalid.clear();
    }
    if (out.length === 0) return true;
    const text = out.join("");
    for (const c of [...this.clients.values()]) this.write(c, text);
    return true;
  }

  private baseline(snap: SessionsResponse, status: Record<string, unknown>): void {
    this.sentSessions = new Map(snap.sessions.map((s: Session) => [s.sid, JSON.stringify(s)]));
    this.sentMessages = new Map(snap.messages.map((m: Message) => [m.id, JSON.stringify(m)]));
    this.sentStatus = JSON.stringify(status);
    this.sentAide = JSON.stringify(snap.aide ?? []);
    this.dirty = false;
  }

  private write(c: Client, text: string): void {
    if (c.res.writableEnded || c.res.destroyed) return this.drop(c);
    c.res.write(text);
    if (c.res.writableLength > this.o.maxBufferBytes) {
      this.deps.log(`events: client ${c.id} is ${c.res.writableLength} bytes behind; dropped (it re-lists)`);
      this.drop(c);
      c.res.destroy();
    }
  }

  private drop(c: Client): void {
    if (!this.clients.delete(c.id)) return;
    if (this.clients.size === 0) {
      this.stopTimers();
      this.dirty = false;
      this.pendingInvalid.clear();
    }
  }

  private timers(): void {
    if (!this.heartbeat && this.o.heartbeatMs > 0) {
      this.heartbeat = setInterval(() => {
        for (const c of [...this.clients.values()]) this.write(c, ": ping\n\n");
      }, this.o.heartbeatMs);
      this.heartbeat.unref();
    }
    if (!this.sweeper && this.o.sweepMs > 0) {
      this.sweeper = setInterval(() => this.poke(), this.o.sweepMs);
      this.sweeper.unref();
    }
  }

  private stopTimers(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.sweeper) clearInterval(this.sweeper);
    this.heartbeat = undefined;
    this.sweeper = undefined;
  }
}

function frame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}
