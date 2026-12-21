// RL-61: the field checks of the lean CLI paths (`mesh ls`, RL-60, and the lean commands of
// lean-commands.ts), without zod. A lean path checks only the fields it reads, each as the schema does;
// a reply that does not pass goes through the full schema, which then gives its usual error.

import { readFileSync } from "node:fs";
import type { MeshPaths } from "../protocol/paths.ts";
import type { Session } from "../protocol/index.ts";
import type { DaemonAddress } from "./daemon-call.ts";

/** The values of the enums the lean paths read (test_RL60_ls_* and test_RL61_lean_* check them against the schema). */
export const LEAN_ENUMS = {
  state: ["working", "needs_you", "idle", "stalled", "ended"],
  needs: ["permission", "question", "dialog", "input"],
  agent: ["claude", "opencode"],
  role: ["aide"],
  kind: ["interactive", "background", "print", "unknown"],
  parentVia: ["ppid", "environ", "transcript", "environ-unverified", "transcript-unverified"],
  messageState: ["pending", "delivered", "failed"],
} as const;

export type Check = (v: unknown) => boolean;
export const isString: Check = (v) => typeof v === "string";
export const isNumber: Check = (v) => typeof v === "number" && Number.isFinite(v);
/** As zod's `z.number().int()`: a safe integer. */
export const isInt: Check = (v) => typeof v === "number" && Number.isSafeInteger(v);
export const isBoolean: Check = (v) => typeof v === "boolean";
export const oneOf =
  (values: readonly string[]): Check =>
  (v) =>
    typeof v === "string" && values.includes(v);
export const isRepo: Check = (v) => typeof v === "object" && v !== null && isString((v as { id?: unknown }).id) && isString((v as { name?: unknown }).name);
export const isStringArray: Check = (v) => Array.isArray(v) && v.every(isString);

/** Fields a lean path reads: whether the schema requires each, and its check (as the schema's). */
export type FieldChecks = Readonly<Record<string, readonly [required: boolean, check: Check]>>;

/** Whether `o` is an object whose fields in `fields` pass their checks (absent ones only when optional). */
export function fieldsPass(o: unknown, fields: FieldChecks): boolean {
  if (typeof o !== "object" || o === null) return false;
  for (const [field, [required, check]] of Object.entries(fields)) {
    const v = (o as Record<string, unknown>)[field];
    if (v === undefined ? required : !check(v)) return false;
  }
  return true;
}

/**
 * The reply of `GET /local/sessions` when every session passes `fields` (and `sessions`, `messages` and
 * `aide` have the shape SessionsResponse gives them); else undefined (the caller then parses the reply
 * with SessionsResponse). Fields not in `fields` are not checked. Pure.
 */
export function leanSessionList(raw: unknown, fields: FieldChecks): { sessions: Session[]; aide?: string[] } | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { sessions, messages, aide } = raw as { sessions?: unknown; messages?: unknown; aide?: unknown };
  if (!Array.isArray(sessions) || !Array.isArray(messages)) return undefined;
  if (aide !== undefined && !isStringArray(aide)) return undefined;
  for (const s of sessions as unknown[]) if (!fieldsPass(s, fields)) return undefined;
  return { sessions: sessions as Session[], ...(aide !== undefined ? { aide: aide as string[] } : {}) };
}

/** daemon.json as JSON (an object), or undefined for a missing, unreadable or odd file. */
export function rawDaemonConfig(p: Pick<MeshPaths, "daemonConfig">): Record<string, unknown> | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(p.daemonConfig, "utf8"));
  } catch {
    return undefined;
  }
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined;
}

/** The port and key of a daemon.json object when they are what DaemonConfig accepts for them; else undefined. */
export function addressOf(raw: Record<string, unknown> | undefined): DaemonAddress | undefined {
  if (raw === undefined) return undefined;
  const { port, key } = raw as { port?: unknown; key?: unknown };
  if (typeof port !== "number" || !Number.isSafeInteger(port) || port < 1024 || port > 65535) return undefined;
  if (typeof key !== "string" || key.length < 16) return undefined;
  return { port, key };
}

/**
 * The port and key of daemon.json when they are what DaemonConfig accepts for them (the only fields
 * a lean path uses); undefined for a missing, unreadable or odd file, which then goes through
 * `loadConfig` and fails (or not) exactly as before.
 */
export function leanDaemonAddress(p: Pick<MeshPaths, "daemonConfig">): DaemonAddress | undefined {
  return addressOf(rawDaemonConfig(p));
}
