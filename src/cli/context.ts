import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { DaemonConfig, writeFileAtomic, type MeshPaths } from "../protocol/index.ts";

export { paths, parseArgs, stdio, type CliEnv, type Io } from "./cli-env.ts";

export class NotSetUp extends Error {
  constructor(file: string) {
    super(`mesh is not set up (${file} missing). Run: mesh setup`);
  }
}

export function loadConfig(p: MeshPaths): DaemonConfig {
  if (!existsSync(p.daemonConfig)) throw new NotSetUp(p.daemonConfig);
  return DaemonConfig.parse(JSON.parse(readFileSync(p.daemonConfig, "utf8")));
}

export function newConfig(port?: number): DaemonConfig {
  return {
    port: port ?? 20_000 + Math.floor(Math.random() * 20_000),
    key: randomBytes(24).toString("hex"),
    notify: true,
    workspaceRoots: [],
    autopilot: "nudge",
    shareSessions: "me",
    accept: ["self"],
    assignments: "deliver",
    remoteStop: false,
    teamOffers: false,
    updateCheck: true,
    tuiTmux: true,
    claudeRemoteControl: true,
  };
}

export function saveConfig(p: MeshPaths, c: DaemonConfig): void {
  mkdirSync(p.configDir, { recursive: true, mode: 0o700 });
  // The key in this file is also in every installed hook: keep the previous copy as daemon.json.prev.
  writeFileAtomic(p.daemonConfig, `${JSON.stringify(c, null, 2)}\n`, { mode: 0o600, keepPrevious: true });
}
