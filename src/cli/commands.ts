import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

export interface Command {
  name: string;
  summary: string;
  /**
   * Printed for `mesh <name> --help` (or `-h`, anywhere after the name) instead of running the
   * command, exit 0. Every command sets it (test/cli-help.test.ts), so asking for help never starts a
   * hub, writes a config file or sends anything, and never ends in a usage error.
   */
  help?: string;
  /** RL-64: other names that run this command; `mesh help` names them on the command's line, not as commands. */
  aliases?: readonly string[];
  run(args: string[]): Promise<number>;
}

/**
 * The built web dashboard next to the running script, if there is one. The script path may be the
 * npm bin symlink (`<prefix>/bin/mesh`), so it is resolved to the real file (`dist/main.mjs`) first.
 */
export function webRootFor(script: string): string | undefined {
  let real: string;
  try {
    real = realpathSync(script);
  } catch {
    real = script;
  }
  const dir = join(dirname(real), "web");
  return existsSync(dir) ? dir : undefined;
}

export function usage(commands: readonly Command[], version: string): string {
  const width = Math.max(...commands.map((c) => c.name.length));
  const lines = commands.map((c) => `  ${c.name.padEnd(width)}  ${c.summary}${c.aliases?.length ? ` (alias: ${c.aliases.map((a) => `mesh ${a}`).join(", ")})` : ""}`);
  return [`mesh ${version}`, "", "Usage: mesh <command> [options]", "", "Commands:", ...lines, ""].join("\n");
}

/** RL-41: the CLI's own features, which `mesh --version` lists in a line before its version line (sorted; a release adds names). */
export const CLI_FEATURES: readonly string[] = ["checkout-update", "claude-restart", "items-reopen", "items-resolve", "new-session", "remote-control", "run-watch", "step-close", "tui-tmux"];

export async function dispatch(
  argv: readonly string[],
  commands: readonly Command[],
  version: string,
  out: (s: string) => void,
): Promise<number> {
  const [name, ...rest] = argv;
  const fallback = commands.find((c) => c.name === "tui");
  if (name === undefined && fallback) return fallback.run([]);
  // `mesh --columns …` / `mesh -o …`: the session list with those columns. RL-56: `mesh --no-tmux` too; RL-59: `mesh --layout …`.
  if (fallback && (name === "-o" || name === "--columns" || name?.startsWith("--columns=") || name === "--layout" || name?.startsWith("--layout=") || name === "--no-tmux")) {
    if (argv.some((x) => x === "--help" || x === "-h") && fallback.help !== undefined) {
      out(fallback.help);
      return 0;
    }
    return fallback.run([...argv]);
  }
  if (name === undefined || name === "help" || name === "--help" || name === "-h") {
    out(usage(commands, version));
    return 0;
  }
  if (name === "--skill") return dispatch(["skill", ...rest], commands, version, out);
  if (name === "--version" || name === "-v" || name === "version") {
    // The version stays the last line: `mesh upgrade` (RL-33) reads the last line of the new mesh's `--version`.
    out(`features: ${CLI_FEATURES.join(" ")}\n${version}`);
    return 0;
  }
  const command = commands.find((c) => c.name === name) ?? commands.find((c) => name !== undefined && c.aliases?.includes(name) === true);
  if (!command) {
    out(`mesh: unknown command "${name}"\n\n${usage(commands, version)}`);
    return 1;
  }
  if (command.help !== undefined && rest.some((x) => x === "--help" || x === "-h")) {
    out(command.help);
    return 0;
  }
  return command.run(rest);
}
