// RL-49: `mesh watch <step-id | run-id>`: follow the live activity of a headless run, read-only.

import { activityLine } from "../core/index.ts";
import type { RunActivityView } from "../protocol/index.ts";
import { DaemonClient, DaemonHttpError } from "./client.ts";
import type { Command } from "./commands.ts";
import { loadConfig, parseArgs, type CliEnv } from "./context.ts";

export const WATCH_USAGE = [
  "usage: mesh watch <step-id | run-id> [--once] [--json]",
  "  follow what a headless run does (its tool calls, texts, errors and end), read-only, until it ends;",
  "  a run of this machine is read from its own stream, any other through the hub (the goal's owner,",
  "  members and hub admins only). --once prints what exists and exits; --json prints one JSON entry per line.",
].join("\n");

const POLL_MS = 1_000;

export function watchCommand(c: CliEnv): Command {
  return {
    name: "watch",
    help: WATCH_USAGE,
    summary: "follow a headless run's live activity, read-only: mesh watch <step-id | run-id> [--once] [--json]",
    async run(args) {
      const a = parseArgs(args, []);
      const id = a.positional[0];
      if (!id || a.positional.length > 1 || [...a.flags.keys()].some((k) => k !== "once" && k !== "json")) {
        c.io.err(WATCH_USAGE);
        return 2;
      }
      const client = new DaemonClient(loadConfig(c.paths));
      const local = (await client.runs()).some((r) => r.runId === id);
      const q = local ? { run: id } : { step: id };
      let after = 0;
      for (;;) {
        let page: RunActivityView;
        try {
          page = await client.activity({ ...q, after });
        } catch (e) {
          c.io.err(e instanceof DaemonHttpError ? e.message : e instanceof Error ? e.message : String(e));
          return 1;
        }
        if (page.state === "none") {
          c.io.err(`${id} has no headless run`);
          return 1;
        }
        for (const e of page.entries) c.io.out(a.has("json") ? JSON.stringify(e) : activityLine(e));
        after = page.next;
        // A full page: there is more to read now.
        if (page.entries.length >= 200) continue;
        if (page.state === "ended" || a.has("once")) return 0;
        if (page.state === "unknown") {
          c.io.err(`${id}: the run's machine is offline`);
          return 1;
        }
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
    },
  };
}
