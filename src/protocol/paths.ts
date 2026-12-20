// File locations and the local daemon's key header. Kept free of zod (RL-60): `mesh ls` reads its daemon
// config through this file without loading the protocol schemas. src/protocol/config.ts re-exports it.

import { join } from "node:path";

export interface MeshPaths {
  credentials: string;
  claudeMd: string;
  /** ~/.claude/skills/mesh/SKILL.md, written by `mesh setup`. */
  claudeSkill: string;
  /** RL-4: ~/.claude/skills/mesh-debrief/SKILL.md, written by `mesh setup`. */
  claudeDebriefSkill: string;
  /** OpenCode's global config folder, the mesh plugin in it and mesh's skill for OpenCode. */
  opencodeConfigDir: string;
  opencodePlugin: string;
  opencodeSkill: string;
  configDir: string;
  stateDir: string;
  daemonConfig: string;
  daemonDb: string;
  claudeConfigDir: string;
  claudeSettings: string;
  /** Solo mode (M4): the daemon's local hub and the credentials it writes for the CLI. */
  soloHubDb: string;
  soloCredentials: string;
  /** This installation's own id, sent at login so the hub tells two installations of one person apart. */
  installId: string;
  /** RL-44: the aide's default folder (Q5): `$MESH_AIDE_HOME`, else `<XDG_DATA_HOME>/mesh/aide-home`. */
  aideHome: string;
  /** RL-44: the aide's generated files and `aide.db`: `<stateDir>/aide`. */
  aideDir: string;
}

/** Resolve file locations from the environment (XDG, with MESH_* overrides for tests). */
export function resolvePaths(env: Record<string, string | undefined>, home: string): MeshPaths {
  const configDir = env.MESH_CONFIG_DIR ?? join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "mesh");
  const stateDir = env.MESH_STATE_DIR ?? join(env.XDG_STATE_HOME ?? join(home, ".local", "state"), "mesh");
  const claudeConfigDir = env.CLAUDE_CONFIG_DIR ?? join(home, ".claude");
  // OpenCode's global config folder (`opencode debug paths`); OPENCODE_CONFIG_DIR replaces it.
  const opencodeConfigDir = env.OPENCODE_CONFIG_DIR ?? join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "opencode");
  return {
    credentials: join(configDir, "credentials.json"),
    claudeMd: join(claudeConfigDir, "CLAUDE.md"),
    claudeSkill: join(claudeConfigDir, "skills", "mesh", "SKILL.md"),
    claudeDebriefSkill: join(claudeConfigDir, "skills", "mesh-debrief", "SKILL.md"),
    opencodeConfigDir,
    opencodePlugin: join(opencodeConfigDir, "plugins", "mesh-harness.js"),
    opencodeSkill: join(opencodeConfigDir, "skills", "mesh", "SKILL.md"),
    configDir,
    stateDir,
    daemonConfig: join(configDir, "daemon.json"),
    daemonDb: join(stateDir, "daemon.db"),
    claudeConfigDir,
    claudeSettings: join(claudeConfigDir, "settings.json"),
    soloHubDb: join(stateDir, "solo-hub.db"),
    soloCredentials: join(stateDir, "solo.json"),
    installId: join(configDir, "install-id"),
    aideHome: env.MESH_AIDE_HOME ?? join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "mesh", "aide-home"),
    aideDir: join(stateDir, "aide"),
  };
}

/** Header carrying the per-user daemon secret on every local request. */
export const KEY_HEADER = "x-mesh-key";
