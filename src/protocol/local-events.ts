import { z } from "zod";
import { Message, Session, SessionsResponse } from "./session.ts";

/**
 * RL-59 WP3: the local event stream, `GET /local/events` (Server-Sent Events). A client takes the
 * `hello` snapshot, then applies the changes in order. Every event carries `rev`, one counter of the
 * daemon: after `hello` each event's `rev` is the one before plus one. A jump in `rev`, a new
 * `bootId` or a dropped stream is a gap: the client reconnects and takes a new `hello`.
 */
export const LOCAL_EVENTS_SCHEMA = 1;

/** What an `invalidate` event tells a client to re-read (only when that view is on screen). */
export const Invalidation = z.enum(["attention", "offers", "fleet", "pulses", "aide", "goals"]);
export type Invalidation = z.infer<typeof Invalidation>;

export const HelloEvent = z.object({
  rev: z.number().int(),
  schema: z.number().int(),
  /** New at every daemon start: a different one than before means a restart. */
  bootId: z.string(),
  /** What `GET /local/sessions` returns. */
  snapshot: SessionsResponse,
  /** What `GET /local/status` returns (without `host`). */
  status: z.record(z.string(), z.unknown()),
});
export type HelloEvent = z.infer<typeof HelloEvent>;

/** One session, in full, as `/local/sessions` lists it; or `gone: true`: it left the list. */
export const SessionEvent = z.union([z.object({ rev: z.number().int(), session: Session }), z.object({ rev: z.number().int(), sid: z.string(), gone: z.literal(true) })]);
export type SessionEvent = z.infer<typeof SessionEvent>;

/** Messages added or changed (in full), and the ids of messages that left the list. */
export const MessagesEvent = z.object({ rev: z.number().int(), messages: z.array(Message), gone: z.array(z.number().int()) });
export type MessagesEvent = z.infer<typeof MessagesEvent>;

/** The daemon status changed (login, hub link, update, Claude version, ...); `status` in full. */
export const StatusEvent = z.object({ rev: z.number().int(), status: z.record(z.string(), z.unknown()) });
export type StatusEvent = z.infer<typeof StatusEvent>;

/** Re-read these views. `aide`: when the aide's role sessions changed, their sids (as `snapshot.aide`). */
export const InvalidateEvent = z.object({ rev: z.number().int(), what: z.array(Invalidation), aide: z.array(z.string()).optional() });
export type InvalidateEvent = z.infer<typeof InvalidateEvent>;

export type LocalEvent =
  | ({ type: "hello" } & HelloEvent)
  | ({ type: "session" } & SessionEvent)
  | ({ type: "messages" } & MessagesEvent)
  | ({ type: "status" } & StatusEvent)
  | ({ type: "invalidate" } & InvalidateEvent);

export const LOCAL_EVENT_TYPES = ["hello", "session", "messages", "status", "invalidate"] as const;
