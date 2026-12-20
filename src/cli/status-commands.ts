// RL-43 REQ-SR-7: the eight status reads. Each reads `GET /local/read/<view>` of this machine's
// daemon and prints its text, or with --json its json.

import { jsonSafe, parseSince, type View } from "../core/aide-views.ts";
import { DaemonClient, DaemonConnectionLost, DaemonHttpError, DaemonTimeout, DaemonUnreachable, type ReadReply } from "./client.ts";
import type { Command } from "./commands.ts";
import { loadConfig, NotSetUp, parseArgs, type CliEnv } from "./context.ts";

export const NOT_RUNNING = "mesh is not running here: mesh up";
export const OLD_DAEMON = "the mesh daemon is older than this command; restart it: mesh upgrade --restart";
const TEAM_FORBIDDEN = "the team form is for admins";

interface StatusSpec {
  name: View;
  usage: string;
  summary: string;
  /** Flags that take a value. */
  values: string[];
  /** Flags without a value (besides --json). */
  switches: string[];
  /** Positional arguments it takes (0 or 1). */
  positional: number;
}

const SPECS: StatusSpec[] = [
  { name: "attention", usage: "usage: mesh attention [--team] [--json]", summary: "what waits on you (--team: on the team; admins)", values: [], switches: ["team"], positional: 0 },
  { name: "questions", usage: "usage: mesh questions [--json]", summary: "open questions of agents", values: [], switches: [], positional: 0 },
  { name: "stuck", usage: "usage: mesh stuck [--repo R] [--json]", summary: "stuck sessions and steps, and your parked, paused, failed and gate items", values: ["repo"], switches: [], positional: 0 },
  { name: "runs", usage: "usage: mesh runs [--since D] [--json]", summary: "headless runs of this machine and of the hub", values: ["since"], switches: [], positional: 0 },
  { name: "health", usage: "usage: mesh health [--json]", summary: "the health scorecard per pulse", values: [], switches: [], positional: 0 },
  { name: "debriefs", usage: "usage: mesh debriefs [--json]", summary: "your debriefs", values: [], switches: [], positional: 0 },
  { name: "changes", usage: "usage: mesh changes [--since D] [--json]", summary: "new agent, profile and preset versions", values: ["since"], switches: [], positional: 0 },
  { name: "audit", usage: "usage: mesh audit [<pulse> | --repo R] [--json]", summary: "the newest fired slot of the review pulses: items and delta", values: ["repo"], switches: [], positional: 1 },
];

const HELP_MORE: Partial<Record<string, string>> = {
  runs: "  --since D   hub runs since a duration (30m, 4h, 7d) or an ISO time (2026-12-01T00:00Z)",
  changes: "  --since D   changes since a duration (30m, 4h, 7d) or an ISO time (2026-12-01T00:00Z)",
};

function statusCommand(c: CliEnv, s: StatusSpec): Command {
  return {
    name: s.name,
    summary: s.summary,
    help: [s.usage, ...(HELP_MORE[s.name] ? [HELP_MORE[s.name] as string] : []), "  --json      print the route's json (docs/guide/status.md)"].join("\n"),
    async run(argv) {
      const a = parseArgs(argv, s.values);
      const usage = () => {
        c.io.err(s.usage);
        return 2;
      };
      for (const [flag, v] of a.flags) {
        if (flag === "json" || s.switches.includes(flag)) {
          if (v !== true) return usage();
        } else if (!s.values.includes(flag) || typeof v !== "string") return usage();
      }
      if (a.positional.length > s.positional) return usage();
      const args: Record<string, string> = {};
      if (a.has("team")) args.team = "1";
      const repo = a.str("repo");
      if (repo !== undefined) args.repo = repo;
      const since = a.str("since");
      if (since !== undefined) {
        if (parseSince(since, Date.now()) === undefined) return usage();
        args.since = since;
      }
      const id = a.positional[0];
      if (id !== undefined) {
        if (repo !== undefined) return usage();
        args.id = id;
      }
      const json = a.has("json");
      let config;
      try {
        config = loadConfig(c.paths);
      } catch (e) {
        if (!(e instanceof NotSetUp)) throw e;
        c.io.err(NOT_RUNNING);
        return 1;
      }
      let reply: ReadReply;
      try {
        reply = await new DaemonClient(config, { readTimeoutMs: c.daemonReadTimeoutMs }).read(s.name, args, json ? "json" : "text");
      } catch (e) {
        c.io.err(readFailure(e));
        return 1;
      }
      if (reply.offline && s.name !== "runs") {
        c.io.err(reply.text);
        return 1;
      }
      c.io.out(json ? jsonSafe(JSON.stringify(reply.json, null, 2)) : reply.text);
      return 0;
    },
  };
}

/** REQ-SR-7: what a failed read prints. */
function readFailure(e: unknown): string {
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

/** The eight commands of REQ-SR-7. */
export function statusCommands(c: CliEnv): Command[] {
  return SPECS.map((s) => statusCommand(c, s));
}
