// RL-43 REQ-SR-7: the eight status reads. Each reads `GET /local/read/<view>` of this machine's
// daemon and prints its text, or with --json its json.

import { jsonSafe, parseSince } from "../core/aide-views.ts";
import { DaemonClient, type ReadReply } from "./client.ts";
import { NOT_RUNNING, printRead, readFailure, SPECS, type StatusSpec } from "./daemon-read.ts";
import type { Command } from "./commands.ts";
import { loadConfig, NotSetUp, parseArgs, type CliEnv } from "./context.ts";
import { needsYouSnooze } from "./needs-you-commands.ts";

export { NOT_RUNNING, OLD_DAEMON } from "./daemon-read.ts";

const HELP_MORE: Partial<Record<string, string>> = {
  attention: [
    "  --team      the team's Needs you (admins)",
    "  --snoozed   also the snoozed items, each with its snooze end and who snoozed it",
    "  snooze <id|key> [--until <when>]   hide an item from Needs you for the whole team until <when>:",
    "              <n>m, <n>h or <n>d from now, or an ISO 8601 date-time; default 1d, at most 30d",
    "  unsnooze <id|key>                  show it again",
    "  <id> is what the list shows (a step id, a goal id, #<question>, or 8+ characters of a session id); a value with : is a key",
    "  alias: mesh attention",
  ].join("\n"),
  runs: "  --since D   hub runs since a duration (30m, 4h, 7d) or an ISO time (2026-12-01T00:00Z)",
  changes: "  --since D   changes since a duration (30m, 4h, 7d) or an ISO time (2026-12-01T00:00Z)",
};

function statusCommand(c: CliEnv, s: StatusSpec): Command {
  return {
    name: s.command ?? s.name,
    ...(s.alias !== undefined ? { aliases: [s.alias] } : {}),
    summary: s.summary,
    help: [s.usage, ...(HELP_MORE[s.name] ? [HELP_MORE[s.name] as string] : []), "  --json      print the route's json (docs/guide/status.md)"].join("\n"),
    async run(argv) {
      // RL-64: `mesh needs-you snooze|unsnooze <id|key>` call the hub.
      if (s.name === "attention" && (argv[0] === "snooze" || argv[0] === "unsnooze")) return needsYouSnooze(c, argv);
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
      if (a.has("snoozed")) args.snoozed = "1";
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
      return printRead(c.io, s.name, reply, () => (json ? jsonSafe(JSON.stringify(reply.json, null, 2)) : reply.text));
    },
  };
}

/** The eight commands of REQ-SR-7. */
export function statusCommands(c: CliEnv): Command[] {
  return SPECS.map((s) => statusCommand(c, s));
}
