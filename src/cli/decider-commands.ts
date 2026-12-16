// RL-31: `mesh decider list | suspend | lift` (decider suspension at the hub).

import { jsonSafe } from "../core/index.ts";
import type { DeciderList, DeciderSuspension } from "../protocol/index.ts";
import type { Command } from "./commands.ts";
import { parseArgs, type CliEnv } from "./context.ts";
import { HubCallError, HubClient, loadCredentialsOrSolo } from "./hub-client.ts";

const USAGE = [
  "usage: mesh decider list [--json]",
  "       mesh decider suspend <key> [--hash H] --reason TEXT",
  "       mesh decider lift <key> [--hash H] --reason TEXT",
].join("\n");

/** One suspension: `<key> <hash12 or *> <person or rule> <date> <reason>`. */
export function deciderLine(s: DeciderSuspension): string {
  const by = s.by.kind === "person" ? `person ${s.by.user}` : "rule";
  return `${s.key} ${s.hash ? s.hash.slice(0, 12) : "*"} ${by} ${new Date(s.at).toISOString().slice(0, 10)} ${s.reason}`;
}

/** The rule line of `mesh decider list`. */
export function ruleLine(r: DeciderList["rule"]): string {
  return r ? `rule: share ${r.share} over ${r.windowDays} days, at least ${r.minDecisions} decisions` : "rule: off";
}

export function deciderCommand(c: CliEnv): Command {
  return {
    name: "decider",
    summary: "list, suspend or lift decider suspensions (an agent whose stage decisions the hub ignores)",
    help: `${USAGE}\n\nA suspended agent's stage records are stored and apply nothing: its items wait for a person.\nAny member suspends; an admin, an approver or the person who suspended lifts.`,
    async run(args) {
      const a = parseArgs(args, ["hash", "reason"]);
      const [sub, key] = a.positional;
      const reason = a.str("reason");
      if (sub !== "list" && ((sub !== "suspend" && sub !== "lift") || !key || !reason)) {
        c.io.err(USAGE);
        return 2;
      }
      const creds = loadCredentialsOrSolo(c.paths);
      if (!creds) {
        c.io.err("not logged in to a hub; run: mesh login");
        return 1;
      }
      const hub = new HubClient(creds);
      try {
        if (sub === "list") {
          const r = await hub.get<DeciderList>("/v1/deciders");
          // RL-43 REQ-SR-8: the hub's body, as JSON.
          if (a.has("json")) {
            c.io.out(jsonSafe(JSON.stringify(r, null, 2)));
            return 0;
          }
          for (const s of r.suspensions) c.io.out(deciderLine(s));
          c.io.out(ruleLine(r.rule));
          return 0;
        }
        const hash = a.str("hash");
        const body = { key, ...(hash ? { hash } : {}), reason };
        if (sub === "suspend") {
          const r = await hub.post<{ suspension: DeciderSuspension }>("/v1/deciders/suspend", body);
          c.io.out(`suspended ${deciderLine(r.suspension)}`);
        } else {
          const r = await hub.post<{ lifted: DeciderSuspension }>("/v1/deciders/lift", body);
          c.io.out(`lifted ${r.lifted.key} ${r.lifted.hash ? r.lifted.hash.slice(0, 12) : "*"}`);
        }
        return 0;
      } catch (e) {
        if (!(e instanceof HubCallError)) throw e;
        c.io.err(e.message);
        return 1;
      }
    },
  };
}
