// RL-60: the request half of the local daemon client, on node:net. `fetch` costs about 25 ms to load
// (undici) and node:http about the same; a plain HTTP/1.1 exchange with the daemon on 127.0.0.1 needs
// neither. One request per connection (`connection: close`), no keep-alive, no redirects, no compression
// (the request asks for none). The lean `mesh ls` (ls-command.ts) calls `daemonCall`; DaemonClient (client.ts)
// stays on fetch and shares the error classes, so both give the same texts. Nothing here runs at load.

import { connect } from "node:net";
import { KEY_HEADER } from "../protocol/paths.ts";

export class DaemonUnreachable extends Error {
  constructor(port: number, message?: string) {
    super(message ?? `the mesh daemon is not running on 127.0.0.1:${port}. Start it with: mesh up`);
  }
}

/** RL-61: the text of a reply the daemon cut off (its connection closed before the body was complete). */
export const CUT_OFF_TEXT = "the mesh daemon closed the connection before its reply ended";

/**
 * RL-61: a lost connection in the middle of a reply (the content-length not reached, or a chunked body
 * without its last chunk). A DaemonUnreachable, so callers treat it as any other connection error (same
 * exit code); its own text says what happened.
 */
export class DaemonConnectionLost extends DaemonUnreachable {
  constructor(port: number) {
    super(port, CUT_OFF_TEXT);
  }
}

/** RL-60 fix 8: the real wait: "300 ms" under a second, else seconds ("5 s", "1.5 s"). */
export function waitText(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  return `${Math.round(ms / 100) / 10} s`;
}

/** RL-43: the daemon took the connection but did not answer in time (it is running; it is not "not running"). */
export class DaemonTimeout extends Error {
  constructor(ms: number) {
    super(`the mesh daemon did not answer within ${waitText(ms)}`);
  }
}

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

/** The default wait of one daemon call. */
export const CALL_TIMEOUT_MS = 5_000;

/** Where the daemon listens and its key (the `port` and `key` of daemon.json). */
export interface DaemonAddress {
  port: number;
  key: string;
}

/** One HTTP answer: its status and its whole body. */
export interface RawReply {
  status: number;
  body: Buffer;
}

/** Thrown by `localRequest` when its wait passed; `name` is "TimeoutError" as for AbortSignal.timeout. */
class RequestTimeout extends Error {
  override name = "TimeoutError";
}

/** RL-61: thrown by `localRequest` when the connection closed after the head, before the body was complete. */
export class ReplyCutOff extends Error {
  override name = "ReplyCutOff";
  constructor() {
    super(CUT_OFF_TEXT);
  }
}

const HEAD_END = "\r\n\r\n";
const BOM = String.fromCharCode(0xfeff);

/** Decode a chunked body; undefined while it is incomplete or malformed. Trailers are ignored. */
export function dechunk(buf: Buffer): Buffer | undefined {
  const parts: Buffer[] = [];
  let at = 0;
  for (;;) {
    const eol = buf.indexOf("\r\n", at);
    if (eol < 0) return undefined;
    const sizeText = (buf.subarray(at, eol).toString("latin1").split(";")[0] ?? "").trim();
    if (!/^[0-9a-fA-F]+$/.test(sizeText)) return undefined;
    const size = Number.parseInt(sizeText, 16);
    if (size === 0) return Buffer.concat(parts);
    const start = eol + 2;
    if (buf.length < start + size + 2) return undefined;
    parts.push(buf.subarray(start, start + size));
    at = start + size + 2;
  }
}

/**
 * One HTTP/1.1 request to 127.0.0.1:`port`. Rejects with an error named "TimeoutError" once `timeoutMs`
 * has passed (connecting, sending or reading), and with another error when the connection fails or
 * closes before the answer's head arrived. RL-61: after the head, a connection that breaks before the
 * body is complete (content-length not reached, a chunked body without its last chunk) rejects with
 * ReplyCutOff; a body with neither a length nor chunks is everything before the close.
 */
export function localRequest(port: number, method: string, path: string, headers: Record<string, string>, payload: string | undefined, timeoutMs: number): Promise<RawReply> {
  return new Promise<RawReply>((resolve, reject) => {
    const body = payload === undefined ? undefined : Buffer.from(payload, "utf8");
    const lines = [`${method} ${path} HTTP/1.1`, `host: 127.0.0.1:${port}`, "connection: close", "accept: */*"];
    for (const [k, v] of Object.entries(headers)) lines.push(`${k}: ${v}`);
    if (body !== undefined) lines.push(`content-length: ${body.length}`);
    else if (method !== "GET" && method !== "HEAD") lines.push("content-length: 0");
    const head = Buffer.from(`${lines.join("\r\n")}${HEAD_END}`, "latin1");

    let done = false;
    let status: number | undefined;
    let length: number | undefined;
    let chunked = false;
    /** The body's chunks after the head (joined once, when the answer is read; RL-60 fix 8). */
    const chunks: Buffer[] = [];
    let got = 0;
    /** Before the head: what arrived so far (small; joined as it comes). */
    let headBuf: Buffer = Buffer.alloc(0);
    const socket = connect({ port, host: "127.0.0.1" });
    const timer = setTimeout(() => finish(() => reject(new RequestTimeout(`no answer within ${timeoutMs} ms`))), timeoutMs);
    function finish(fn: () => void): void {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      fn();
    }
    const all = (): Buffer => (chunks.length === 1 ? (chunks[0] as Buffer) : Buffer.concat(chunks, got));
    /** The whole body, or undefined while more is to come (or, at the end, when it was cut short). `end`: the connection closed. */
    const complete = (atEnd: boolean): Buffer | undefined => {
      if (chunked) {
        // Join and decode only when the last chunk can have arrived (a body ends with "0\r\n\r\n"), or at the end.
        if (!atEnd && !tailEndsChunked()) return undefined;
        return dechunk(all());
      }
      if (length !== undefined) return got >= length ? all().subarray(0, length) : undefined;
      return atEnd ? all() : undefined;
    };
    /** The last bytes received end a chunked body (no trailers): "\r\n0\r\n\r\n" or, for an empty body, "0\r\n\r\n". */
    const tailEndsChunked = (): boolean => {
      const tail: Buffer[] = [];
      let n = 0;
      for (let i = chunks.length - 1; i >= 0 && n < 7; i--) {
        const c = chunks[i] as Buffer;
        tail.unshift(c);
        n += c.length;
      }
      const t = Buffer.concat(tail).toString("latin1");
      return t.endsWith("\r\n0\r\n\r\n") || (got === 5 && t === "0\r\n\r\n");
    };
    const ended = () => {
      if (status === undefined) return finish(() => reject(new Error("the connection closed before an answer")));
      // With neither a length nor chunks, the body is everything before the close.
      const whole = complete(true);
      if (whole === undefined) return finish(() => reject(new ReplyCutOff()));
      finish(() => resolve({ status: status as number, body: whole }));
    };
    socket.on("connect", () => {
      socket.write(body === undefined ? head : Buffer.concat([head, body]));
    });
    socket.on("data", (d: Buffer) => {
      if (status === undefined) {
        headBuf = headBuf.length === 0 ? d : Buffer.concat([headBuf, d]);
        const end = headBuf.indexOf(HEAD_END);
        if (end < 0) return;
        const [first = "", ...fields] = headBuf.subarray(0, end).toString("latin1").split("\r\n");
        const m = /^HTTP\/1\.[01] (\d{3})/.exec(first);
        if (!m) return finish(() => reject(new Error(`not an HTTP answer: ${first.slice(0, 40)}`)));
        const code = Number(m[1]);
        for (const f of fields) {
          const colon = f.indexOf(":");
          if (colon < 0) continue;
          const name = f.slice(0, colon).trim().toLowerCase();
          const value = f.slice(colon + 1).trim();
          if (name === "content-length" && /^\d+$/.test(value)) length = Number(value);
          else if (name === "transfer-encoding") chunked = value.toLowerCase().split(",").some((x) => x.trim() === "chunked");
        }
        if (chunked) length = undefined;
        if (code === 204 || code === 304 || method === "HEAD") length = 0;
        d = headBuf.subarray(end + HEAD_END.length);
        headBuf = Buffer.alloc(0);
        status = code;
      }
      if (d.length > 0) {
        chunks.push(d);
        got += d.length;
      }
      const whole = complete(false);
      if (whole !== undefined) finish(() => resolve({ status: status as number, body: whole }));
    });
    socket.on("end", ended);
    socket.on("close", ended);
    socket.on("error", (e) => {
      if (status === undefined) finish(() => reject(e));
      else ended();
    });
  });
}

/**
 * One call to the local daemon API, as DaemonClient makes it: the key header and a JSON body; the answer
 * read as JSON (`{}` when it is not JSON). A timeout is DaemonTimeout, no connection DaemonUnreachable,
 * a status outside 200-299 DaemonHttpError with the daemon's `error` text. RL-61: a reply cut off
 * before its body ended is DaemonConnectionLost (a DaemonUnreachable).
 */
export async function daemonCall(daemon: DaemonAddress, method: string, path: string, body?: unknown, timeoutMs = CALL_TIMEOUT_MS): Promise<unknown> {
  let reply: RawReply;
  try {
    reply = await localRequest(daemon.port, method, path, { [KEY_HEADER]: daemon.key, "content-type": "application/json" }, body !== undefined ? JSON.stringify(body) : undefined, timeoutMs);
  } catch (e) {
    // RL-43: a timeout is a daemon that runs and does not answer; anything else is no daemon.
    if (e instanceof Error && e.name === "TimeoutError") throw new DaemonTimeout(timeoutMs);
    if (e instanceof ReplyCutOff) throw new DaemonConnectionLost(daemon.port);
    throw new DaemonUnreachable(daemon.port);
  }
  let json: { error?: string };
  try {
    // As Response.json(): UTF-8, a leading byte order mark dropped.
    const text = reply.body.toString("utf8");
    json = JSON.parse(text.startsWith(BOM) ? text.slice(1) : text) as { error?: string };
  } catch {
    json = {};
  }
  if (reply.status < 200 || reply.status > 299) throw new DaemonHttpError(reply.status, typeof json.error === "string" ? json.error : `daemon returned ${reply.status}`, json);
  return json;
}
