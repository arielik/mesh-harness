// `mesh ls` (RL-60: lean). `mesh ls` is the CLI call people and scripts make most, so src/main.ts loads
// this file alone for it: no zod, no protocol schemas, no renderer, no fetch. The daemon's reply is checked
// field by field for what the list reads (`leanSessions`); a reply that does not pass, and `--json` and
// `--columns`, go through the full schema (SessionsResponse), as before. test/startup-wp2.test.ts and
// scripts/startup-smoke.mjs hold the line.

import { age } from "../core/fleet.ts";
import { needsLabel, sessionLabel } from "../core/session-state.ts";
import type { Session, SessionsResponse } from "../protocol/index.ts";
import { parseArgs, type CliEnv } from "./cli-env.ts";
import type { Command } from "./commands.ts";
import { daemonCall } from "./daemon-call.ts";
import { isBoolean, isNumber, isRepo, isString, leanDaemonAddress, leanSessionList, LEAN_ENUMS, oneOf, type Check } from "./lean-checks.ts";
import { COLUMN_KEYS, parseColumns, type ColumnKey } from "./tui/columns.ts";
import { groupOf, since } from "./tui/order.ts";
import { buildTree, moreText, treeMark, treeRows, type TreeRow } from "./tui/tree.ts";

export { LEAN_ENUMS, leanDaemonAddress } from "./lean-checks.ts";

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
  // RL-62 REQ-62-29: the tree.
  parent: [false, isString],
  parentVia: [false, oneOf(LEAN_ENUMS.parentVia)],
  endedAt: [false, isNumber],
};

/**
 * RL-60: the reply of `GET /local/sessions` when every field the list reads has the type the schema gives
 * it; else undefined (the caller then parses the reply with SessionsResponse). Fields the list does not
 * read are not checked. Pure.
 */
export function leanSessions(raw: unknown): Pick<SessionsResponse, "sessions" | "aide"> | undefined {
  return leanSessionList(raw, LEAN_FIELDS);
}

/** One row of the plain list; RL-62: `row` puts a child under its parent (`  └ `) and names a lifted child's parent. */
export function line(s: Session, now: number, aide: readonly string[] = [], row?: TreeRow): string {
  const g = groupOf(s);
  const what =
    s.suspended && s.state !== "ended" ? `suspended (Ctrl+Z)${s.pane ? ` in ${s.pane}` : ""}: fg in its shell to resume` : g === "NEEDS YOU" ? needsLabel(s) : g === "IDLE" && s.lastMessage ? `done: ${s.lastMessage}` : g.toLowerCase();
  const ago = age(since(s, now));
  // RL-44 REQ-AD-9: the aide is marked as OpenCode is.
  const name = s.agent === "opencode" ? `${sessionLabel(s)} [oc]` : aide.includes(s.sid) ? `${sessionLabel(s)} [aide]` : sessionLabel(s);
  const label = row?.k === "session" && row.depth === 1 ? `  └ ${name}` : name;
  const mark = row ? treeMark(row) : "";
  return `${label.padEnd(24)} ${(s.step ?? "-").padEnd(14)} ${s.state.padEnd(9)} ${ago.padStart(4)}  ${s.pane ?? s.bgId ?? "-"}  ${mark ? `${mark} · ` : ""}${what}`;
}

/**
 * RL-62 REQ-62-29: the plain list: sessions in display order, each child right under its parent (`  └ `),
 * a child outside its parent's tree marked `↳ of <parent>`. Every session is listed (no fold, no cut).
 */
export function lines(sessions: readonly Session[], now: number, aide: readonly string[] = []): string[] {
  return treeRows(buildTree(sessions, { now, complete: true })).map((r) => (r.k === "session" ? line(r.s, now, aide, r) : `  └ ${moreText(r)}`));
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
      const list = lines(data.sessions, now, data.aide);
      if (list.length === 0) c.io.out("No sessions.");
      for (const l of list) c.io.out(l);
      return 0;
    },
  };
}
