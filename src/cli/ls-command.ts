// `mesh ls` (RL-60: lean). `mesh ls` is the CLI call people and scripts make most, so src/main.ts loads
// this file alone for it: no zod, no protocol schemas, no renderer, no fetch. The daemon's reply is checked
// field by field for what the list reads (`leanSessions`); a reply that does not pass, and `--json` and
// `--columns`, go through the full schema (SessionsResponse), as before. test/startup-wp2.test.ts and
// scripts/startup-smoke.mjs hold the line.

import { readFileSync } from "node:fs";
import { age } from "../core/fleet.ts";
import { needsLabel, sessionLabel } from "../core/session-state.ts";
import type { MeshPaths } from "../protocol/paths.ts";
import type { Session, SessionsResponse } from "../protocol/index.ts";
import { parseArgs, type CliEnv } from "./cli-env.ts";
import type { Command } from "./commands.ts";
import { daemonCall, type DaemonAddress } from "./daemon-call.ts";
import { COLUMN_KEYS, parseColumns, type ColumnKey } from "./tui/columns.ts";
import { groupOf, ordered, since } from "./tui/order.ts";

/**
 * The port and key of daemon.json when they are what DaemonConfig accepts for them (the only fields
 * `mesh ls` uses); undefined for a missing, unreadable or odd file, which then goes through
 * `loadConfig` and fails (or not) exactly as before.
 */
export function leanDaemonAddress(p: Pick<MeshPaths, "daemonConfig">): DaemonAddress | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(p.daemonConfig, "utf8"));
  } catch {
    return undefined;
  }
  if (typeof raw !== "object" || raw === null) return undefined;
  const { port, key } = raw as { port?: unknown; key?: unknown };
  if (typeof port !== "number" || !Number.isSafeInteger(port) || port < 1024 || port > 65535) return undefined;
  if (typeof key !== "string" || key.length < 16) return undefined;
  return { port, key };
}

/** The values of the enums of Session that the list reads (test_RL60_ls_* checks them against the schema). */
export const LEAN_ENUMS = {
  state: ["working", "needs_you", "idle", "stalled", "ended"],
  needs: ["permission", "question", "dialog", "input"],
  agent: ["claude", "opencode"],
  role: ["aide"],
} as const;

type Check = (v: unknown) => boolean;
const isString: Check = (v) => typeof v === "string";
const isNumber: Check = (v) => typeof v === "number" && Number.isFinite(v);
const isBoolean: Check = (v) => typeof v === "boolean";
const oneOf =
  (values: readonly string[]): Check =>
  (v) =>
    typeof v === "string" && values.includes(v);
const isRepo: Check = (v) => typeof v === "object" && v !== null && isString((v as { id?: unknown }).id) && isString((v as { name?: unknown }).name);

/** Every Session field the list reads, whether the schema requires it, and its check (as the schema's). */
export const LEAN_FIELDS: Readonly<Record<string, readonly [required: boolean, check: Check]>> = {
  sid: [true, isString],
  cwd: [true, isString],
  state: [true, oneOf(LEAN_ENUMS.state)],
  quiet: [true, isBoolean],
  lastEventAt: [true, isNumber],
  name: [false, isString],
  repo: [false, isRepo],
  step: [false, isString],
  pane: [false, isString],
  bgId: [false, isString],
  needs: [false, oneOf(LEAN_ENUMS.needs)],
  lastMessage: [false, isString],
  launching: [false, isBoolean],
  suspended: [false, isBoolean],
  agent: [false, oneOf(LEAN_ENUMS.agent)],
  role: [false, oneOf(LEAN_ENUMS.role)],
  lastStopAt: [false, isNumber],
  transcriptMtime: [false, isNumber],
};

/**
 * RL-60: the reply of `GET /local/sessions` when every field the list reads has the type the schema gives
 * it; else undefined (the caller then parses the reply with SessionsResponse). Fields the list does not
 * read are not checked. Pure.
 */
export function leanSessions(raw: unknown): Pick<SessionsResponse, "sessions" | "aide"> | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { sessions, messages, aide } = raw as { sessions?: unknown; messages?: unknown; aide?: unknown };
  if (!Array.isArray(sessions) || !Array.isArray(messages)) return undefined;
  if (aide !== undefined && !(Array.isArray(aide) && aide.every(isString))) return undefined;
  for (const s of sessions as unknown[]) {
    if (typeof s !== "object" || s === null) return undefined;
    for (const [field, [required, check]] of Object.entries(LEAN_FIELDS)) {
      const v = (s as Record<string, unknown>)[field];
      if (v === undefined ? required : !check(v)) return undefined;
    }
  }
  return { sessions: sessions as Session[], ...(aide !== undefined ? { aide: aide as string[] } : {}) };
}

/** One row of the plain list. */
export function line(s: Session, now: number, aide: readonly string[] = []): string {
  const g = groupOf(s);
  const what =
    s.suspended && s.state !== "ended" ? `suspended (Ctrl+Z)${s.pane ? ` in ${s.pane}` : ""}: fg in its shell to resume` : g === "NEEDS YOU" ? needsLabel(s) : g === "IDLE" && s.lastMessage ? `done: ${s.lastMessage}` : g.toLowerCase();
  const ago = age(since(s, now));
  // RL-44 REQ-AD-9: the aide is marked as OpenCode is.
  const label = s.agent === "opencode" ? `${sessionLabel(s)} [oc]` : aide.includes(s.sid) ? `${sessionLabel(s)} [aide]` : sessionLabel(s);
  return `${label.padEnd(24)} ${(s.step ?? "-").padEnd(14)} ${s.state.padEnd(9)} ${ago.padStart(4)}  ${s.pane ?? s.bgId ?? "-"}  ${what}`;
}

/** The full check of a reply (`--json`, `--columns`, and a reply `leanSessions` refuses), as DaemonClient.sessions(). */
async function parsedSessions(raw: unknown): Promise<SessionsResponse> {
  const { SessionsResponse } = await import("../protocol/session.ts");
  return SessionsResponse.parse(raw);
}

export function lsCommand(c: CliEnv): Command {
  return {
    name: "ls",
    help: `usage: mesh ls [--json] [--columns|-o name,repo,…]\n  columns: ${COLUMN_KEYS.join(", ")}`,
    summary: "list your agent sessions (--json, --columns name,repo,ctx,…); [oc] marks OpenCode, [aide] the aide",
    async run(args) {
      const a = parseArgs(args.map((x) => (x === "-o" ? "--columns" : x)), ["columns"]);
      let keys: ColumnKey[] | undefined;
      if (a.has("columns")) {
        const spec = a.str("columns");
        try {
          if (spec === undefined || spec.startsWith("-")) throw new Error(`--columns needs a list; columns: ${COLUMN_KEYS.join(", ")}`);
          keys = parseColumns(spec);
        } catch (e) {
          c.io.err(`mesh: ${e instanceof Error ? e.message : String(e)}`);
          return 2;
        }
      }
      // RL-60: as DaemonClient(loadConfig(...)).sessions(), without loading either when all is well.
      const daemon = leanDaemonAddress(c.paths) ?? (await import("./context.ts")).loadConfig(c.paths);
      const raw = await daemonCall(daemon, "GET", "/local/sessions");
      if (a.has("json")) {
        c.io.out(JSON.stringify(await parsedSessions(raw), null, 2));
        return 0;
      }
      if (keys) {
        const [full, { table }] = await Promise.all([parsedSessions(raw), import("./tui/render.ts")]);
        if (full.sessions.length === 0) c.io.out("No sessions.");
        else for (const l of table(full.sessions, full.messages, keys, { now: Date.now(), home: c.env.HOME })) c.io.out(l);
        return 0;
      }
      const data = leanSessions(raw) ?? (await parsedSessions(raw));
      const now = Date.now();
      const list = ordered(data.sessions);
      if (list.length === 0) c.io.out("No sessions.");
      for (const s of list) c.io.out(line(s, now, data.aide));
      return 0;
    },
  };
}
