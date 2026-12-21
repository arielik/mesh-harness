// The lean part of the CLI context (RL-60): no zod, no protocol schemas. `mesh` (src/main.ts) imports this
// before it knows the command, so it stays cheap for every command; context.ts re-exports all of it.

import { homedir } from "node:os";
import type { Runner } from "../claude/index.ts";
import { resolvePaths, type MeshPaths } from "../protocol/paths.ts";
import type { BackgroundDeps } from "./snapshot.ts";

export interface Io {
  out(text: string): void;
  err(text: string): void;
  /** RL-1: write text exactly (no newline added), e.g. `mesh artifact show`. */
  write?(text: string): void;
}

export const stdio: Io = {
  out: (t) => process.stdout.write(t.endsWith("\n") ? t : `${t}\n`),
  err: (t) => process.stderr.write(t.endsWith("\n") ? t : `${t}\n`),
  write: (t) => process.stdout.write(t),
};

export function paths(env: Record<string, string | undefined> = process.env): MeshPaths {
  return resolvePaths(env, homedir());
}

/** Tiny flag parser: --flag, --key value, --key=value; everything else is positional. */
export function parseArgs(args: readonly string[], valueFlags: readonly string[] = []) {
  const flags = new Map<string, string | true>();
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "--") {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) flags.set(a.slice(2, eq), a.slice(eq + 1));
      else if (valueFlags.includes(a.slice(2)) && i + 1 < args.length) flags.set(a.slice(2), args[++i] as string);
      else flags.set(a.slice(2), true);
    } else {
      positional.push(a);
    }
  }
  const str = (k: string) => {
    const v = flags.get(k);
    return typeof v === "string" ? v : undefined;
  };
  return { flags, positional, has: (k: string) => flags.has(k), str };
}

export interface CliEnv {
  io: Io;
  paths: MeshPaths;
  env: Record<string, string | undefined>;
  cwd: string;
  /** argv to start this mesh binary (node + script), for tmux windows and services. */
  self: string[];
  runner?: Runner;
  /** Read one line from the person (tests inject one); resolves "" when `signal` aborts. */
  readLine?: (prompt: string, signal: AbortSignal) => Promise<string>;
  version: string;
  /** RL-43: the wait of a status read from the daemon (tests set it; the binary does not). */
  daemonReadTimeoutMs?: number;
  /** RL-64: the CLI's clock (tests set it; default Date.now). */
  now?: () => number;
  /** RL-60: how `mesh setup` starts the snapshot build, and whether this Node has process.execve (tests set it). */
  snapshot?: { deps: BackgroundDeps; hasExecve: boolean };
}
