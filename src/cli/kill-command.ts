// RL-39: `mesh kill <session>`: kill a stale suspended (Ctrl+Z) Claude of this machine, after a yes.

import { createInterface } from "node:readline/promises";
import { findSession } from "../core/index.ts";
import { DaemonClient } from "./client.ts";
import type { Command } from "./commands.ts";
import { loadConfig, parseArgs, type CliEnv } from "./context.ts";
import { whoOf } from "./tui/render.ts";
import { killConfirmText } from "./tui/tui.ts";

export const KILL_USAGE = [
  "usage: mesh kill <session> [--yes]",
  "  kill a suspended (Ctrl+Z) Claude of this machine: SIGTERM, then SIGKILL when it does not exit.",
  "  It asks first (--yes: does not). Only suspended sessions; with no session it lists them.",
].join("\n");

async function ask(c: CliEnv, prompt: string): Promise<string | undefined> {
  if (c.readLine) return await c.readLine(prompt, new AbortController().signal);
  if (!process.stdin.isTTY) return undefined;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(prompt);
  } catch {
    return "";
  } finally {
    rl.close();
  }
}

export function killCommand(c: CliEnv): Command {
  return {
    name: "kill",
    help: KILL_USAGE,
    summary: "kill a suspended (Ctrl+Z) session's Claude after asking: mesh kill <session> [--yes]",
    async run(args) {
      if (args.some((x) => x.startsWith("--yes="))) {
        c.io.err(KILL_USAGE);
        return 2;
      }
      const a = parseArgs(args, []);
      const client = new DaemonClient(loadConfig(c.paths));
      const all = (await client.sessions()).sessions.filter((s) => s.state !== "ended");
      const suspended = all.filter((s) => s.suspended === true);
      const target = a.positional[0];
      if (!target) {
        if (suspended.length === 0) {
          c.io.out("No suspended sessions.");
          return 0;
        }
        c.io.out("Suspended sessions (mesh kill <session>):");
        for (const s of suspended) c.io.out(`  ${whoOf(s)}  pid ${s.pid ?? "?"}  ${s.pane ?? "-"}  ${s.sid.slice(0, 8)}`);
        return 0;
      }
      // RL-39 r1 M3: a selector that matches several suspended sessions kills none of them.
      const matches = suspended.filter((x) => findSession([x], target) !== undefined);
      const exact = matches.filter((x) => x.sid === target || x.name?.toLowerCase() === target.toLowerCase());
      if (matches.length > 1 && exact.length !== 1) {
        c.io.err(`several suspended sessions match "${target}"; give one's sid:`);
        for (const x of matches) c.io.err(`  ${whoOf(x)}  pid ${x.pid ?? "?"}  ${x.sid.slice(0, 8)}`);
        return 1;
      }
      const s = findSession(suspended, target);
      if (!s) {
        const other = findSession(all, target);
        c.io.err(other ? `${whoOf(other)} is not suspended; mesh kill only kills a suspended (Ctrl+Z) session` : `no suspended session matches "${target}"`);
        return 1;
      }
      if (!a.has("yes")) {
        const q = killConfirmText(s, Date.now()).replace(/ y kill · any other key cancels$/, " [y/N] ");
        const answer = await ask(c, q);
        if (answer === undefined) {
          c.io.err("no terminal to ask on; add --yes to kill without asking");
          return 2;
        }
        if (!/^y(es)?$/i.test(answer.trim())) {
          c.io.out("Not killed.");
          return 1;
        }
      }
      try {
        const r = await client.kill(s.sid);
        c.io.out(`Killed ${whoOf(s)} (pid ${s.pid ?? "?"}${r.signal === "SIGKILL" ? ", SIGKILL: it did not exit on SIGTERM" : ""}).`);
        return 0;
      } catch (e) {
        c.io.err(e instanceof Error ? e.message : String(e));
        return 1;
      }
    },
  };
}
