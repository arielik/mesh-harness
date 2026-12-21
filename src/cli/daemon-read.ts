// RL-61: the status reads of the daemon (`GET /local/read/<view>`, RL-43 REQ-SR-7) as far as the lean CLI
// paths need them: the eight read commands, what a failed read prints and what a read prints. No zod:
// status-commands.ts (the full commands), client.ts (DaemonClient) and lean-commands.ts share it.

import type { View } from "../core/aide-views.ts";
import type { Attention } from "../protocol/index.ts";
import type { Io } from "./cli-env.ts";
import { DaemonConnectionLost, DaemonHttpError, DaemonTimeout, DaemonUnreachable } from "./daemon-call.ts";

export const NOT_RUNNING = "mesh is not running here: mesh up";
export const OLD_DAEMON = "the mesh daemon is older than this command; restart it: mesh upgrade --restart";
const TEAM_FORBIDDEN = "the team form is for admins";

/** RL-43: the default wait of a status read, longer than the daemon's read deadline (20 s). */
export const READ_TIMEOUT_MS = 30_000;

export interface StatusSpec {
  name: View;
  /** RL-64: the command's name when it is not the view's (`needs-you` reads the `attention` view). */
  command?: string;
  /** RL-64: another name that runs the command (`attention`). */
  alias?: string;
  usage: string;
  summary: string;
  /** Flags that take a value. */
  values: string[];
  /** Flags without a value (besides --json). */
  switches: string[];
  /** Positional arguments it takes (0 or 1). */
  positional: number;
}

/** The eight read commands; the lean path (lean-commands.ts) takes their plain form, with no argument. */
export const SPECS: StatusSpec[] = [
  {
    name: "attention",
    command: "needs-you",
    alias: "attention",
    usage: "usage: mesh needs-you [--team] [--snoozed] [--json]\n       mesh needs-you snooze <id|key> [--until <when>]\n       mesh needs-you unsnooze <id|key>",
    summary: "Needs you: what waits on you (--team: on the team, admins; --snoozed: with the snoozed items)",
    values: [],
    switches: ["team", "snoozed"],
    positional: 0,
  },
  { name: "questions", usage: "usage: mesh questions [--json]", summary: "open questions of agents", values: [], switches: [], positional: 0 },
  { name: "stuck", usage: "usage: mesh stuck [--repo R] [--json]", summary: "stuck sessions and steps, and your parked, paused, failed and gate items", values: ["repo"], switches: [], positional: 0 },
  { name: "runs", usage: "usage: mesh runs [--since D] [--json]", summary: "headless runs of this machine and of the hub", values: ["since"], switches: [], positional: 0 },
  { name: "health", usage: "usage: mesh health [--json]", summary: "the health scorecard per pulse", values: [], switches: [], positional: 0 },
  { name: "debriefs", usage: "usage: mesh debriefs [--json]", summary: "your debriefs", values: [], switches: [], positional: 0 },
  { name: "changes", usage: "usage: mesh changes [--since D] [--json]", summary: "new agent, profile and preset versions", values: ["since"], switches: [], positional: 0 },
  { name: "audit", usage: "usage: mesh audit [<pulse> | --repo R] [--json]", summary: "the newest fired slot of the review pulses: items and delta", values: ["repo"], switches: [], positional: 1 },
];

/** RL-64: the spec of a command name (or alias). */
export function specOf(name: string): StatusSpec | undefined {
  return SPECS.find((s) => (s.command ?? s.name) === name || s.alias === name);
}

/** REQ-SR-7: what a failed read prints. */
export function readFailure(e: unknown): string {
  if (e instanceof DaemonConnectionLost) return e.message;
  if (e instanceof DaemonUnreachable) return NOT_RUNNING;
  if (e instanceof DaemonTimeout) return e.message;
  if (e instanceof DaemonHttpError) {
    const code = e.body.code;
    if (e.status === 403 && code === "team-forbidden") return TEAM_FORBIDDEN;
    if (e.status === 404 && code === undefined) return OLD_DAEMON;
    return e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

/**
 * What a status read prints: an offline reply its text on stderr, exit 1 (`runs` lists this machine's runs
 * anyway); else `body()` on stdout, exit 0.
 */
export function printRead(io: Io, view: string, reply: { offline?: unknown; text?: unknown }, body: () => string): number {
  if (reply.offline && view !== "runs") {
    io.err(reply.text as string);
    return 1;
  }
  io.out(body());
  return 0;
}

/** RL-59 WP4: the personal attention list of a `GET /local/read/attention?format=json` reply; null when the hub is offline. */
export function attentionOf(r: { offline?: unknown; json?: unknown }): Attention[] | null {
  const list = (r.json as { attention?: unknown } | undefined)?.attention;
  return r.offline || !Array.isArray(list) ? null : (list as Attention[]);
}
