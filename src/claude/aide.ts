// RL-44 REQ-AD-1 (docs/specs/RL-44.md, contract C-9): the aide's launch. `aideArgv` is the only place
// that builds the aide's command line; `writeAideFiles` writes the files the command line names;
// `charterText` is the only place that builds the charter. src/claude imports src/protocol only, so
// the aide text, the hook target and the packs are inputs.

import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../protocol/index.ts";
import { expectedHookKinds, meshHookGroup, type HookTarget } from "./installer.ts";

/**
 * The environment names `mesh aide` removes before it starts Claude Code. The hooks send
 * `MESH_STEP` as `X-Mesh-Step`, so a `mesh aide` typed in a step's shell would otherwise bind the
 * aide to that step.
 */
export const AIDE_ENV_UNSET = ["MESH_STEP", "MESH_RUN", "MESH_AUTOPILOT", "MESH_AIDE", "CLAUDE_PID"] as const;

/** RL-54 REQ-FU-4: the start of the status reason while the supervised aide starts in its pane. */
export const AIDE_STARTING_PREFIX = "Claude is starting in pane";

/** The aide's command line (C-9). `dir` is `<stateDir>/aide`; `--model` only when a model is set. */
export function aideArgv(config: { claudeBin: string; model?: string | undefined }, files: { sessionId: string; dir: string }): string[] {
  const d = files.dir;
  return [
    config.claudeBin,
    "-n",
    "aide",
    "--session-id",
    files.sessionId,
    "--restricted",
    "--tools",
    "Read,Grep,Glob",
    "--permission-mode",
    "dontAsk",
    "--strict-mcp-config",
    "--mcp-config",
    join(d, "mcp.json"),
    "--settings",
    join(d, "settings.json"),
    "--append-system-prompt-file",
    join(d, "charter.md"),
    "--disable-slash-commands",
    ...(config.model !== undefined ? ["--model", config.model] : []),
  ];
}

/**
 * RL-45 REQ-AS-11: the command of the supervised aide's tmux window. A new tmux window takes the tmux
 * server's environment, not the daemon's, so `env` removes the names of `AIDE_ENV_UNSET` there.
 * `configDirEnv` is the daemon's own `CLAUDE_CONFIG_DIR`: when set, the window gets the same value;
 * when undefined or empty, `env` removes it, so Claude uses `~/.claude` and `~/.claude.json`.
 */
export function aideWindowArgv(argv: readonly string[], claudeAbs: string, envBin: string, configDirEnv: string | undefined): string[] {
  const cfg = configDirEnv ? [`CLAUDE_CONFIG_DIR=${configDirEnv}`] : ["-u", "CLAUDE_CONFIG_DIR"];
  return [envBin, ...AIDE_ENV_UNSET.flatMap((n) => ["-u", n]), ...cfg, claudeAbs, ...argv.slice(1)];
}

/**
 * The charter: `text`, then for each pack a blank line, `## Pack <name> (accepted <YYYY-MM-DD>)`
 * (the UTC date of `acceptedAt`), a blank line and its text. Nothing else. Pure.
 */
export function charterText(text: string, packs: readonly { name: string; acceptedAt: string; aideText: string }[]): string {
  const parts = [text];
  for (const p of packs) parts.push("", `## Pack ${p.name} (accepted ${new Date(p.acceptedAt).toISOString().slice(0, 10)})`, "", p.aideText);
  return parts.join("\n");
}

/** One pack of a launch, as `packs.json` holds it for the pack proxy (REQ-AD-14). */
export interface AideLaunchPack {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  inherit: string[];
  /** The allowed tools, as `pack add` captured them, in the order of the manifest's `allow`. */
  tools: { name: string; description?: string | undefined; inputSchema: Record<string, unknown> }[];
}

export interface AideFilesInput {
  /** `<stateDir>/aide`. */
  dir: string;
  /** The charter text (`charterText`). */
  charter: string;
  /** The daemon's hook target (its port and key), for the hook groups `mesh setup` writes. */
  hook: HookTarget;
  /** The Claude Code version of the ticket request; undefined: every hook kind. */
  claudeVersion?: string | undefined;
  /** The absolute folders the aide may not read: stateDir, configDir and the Claude config folders. */
  denyDirs: readonly string[];
  /** The command that starts this mesh (`meshCommand`), for `mcp.json`. */
  meshCommand: readonly string[];
  ticket: string;
  /** The launch's folder (for `packs.json`). */
  cwd: string;
  packs: readonly AideLaunchPack[];
}

/** The fixed `Read` denials, then one rule per folder (absolute, so the rule starts with `//`). */
export function aideDenyRules(dirs: readonly string[]): string[] {
  const fixed = ["**/.env*", "**/*.pem", "**/*.key", "**/id_*", "**/.mesh*", "**/*credentials*", "**/.git/config"];
  return [...fixed, ...dirs.map((d) => `/${d}/**`)].map((r) => `Read(${r})`);
}

/**
 * Write `charter.md`, `settings.json`, `mcp.json` and `packs.json` into `dir`, each atomically with
 * mode 0600. The folder gets mode 0700 each time, also when it exists.
 */
export function writeAideFiles(input: AideFilesInput): void {
  const { dir } = input;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const [cmd, ...rest] = input.meshCommand;
  const env = { MESH_AIDE: input.ticket };
  const settings = {
    hooks: Object.fromEntries(expectedHookKinds(input.claudeVersion).map((kind) => [kind, [meshHookGroup(input.hook, kind)]])),
    permissions: {
      allow: ["mcp__mesh__aide_*", ...input.packs.flatMap((p) => p.tools.map((t) => `mcp__pack-${p.name}__${t.name}`))],
      deny: aideDenyRules(input.denyDirs),
    },
  };
  const mcp = {
    mcpServers: {
      mesh: { command: cmd, args: [...rest, "mcp"], env },
      ...Object.fromEntries(input.packs.map((p) => [`pack-${p.name}`, { command: cmd, args: [...rest, "mcp", "--pack", p.name], env }])),
    },
  };
  const packs = { schema: "aide-packs.v1", cwd: input.cwd, packs: input.packs };
  const write = (name: string, text: string) => writeFileAtomic(join(dir, name), text, { mode: 0o600 });
  write("charter.md", input.charter);
  write("settings.json", `${JSON.stringify(settings, null, 2)}\n`);
  write("mcp.json", `${JSON.stringify(mcp, null, 2)}\n`);
  write("packs.json", `${JSON.stringify(packs, null, 2)}\n`);
}
