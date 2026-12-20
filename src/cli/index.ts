// Command-line entry: command table, TUI (plan §9).
export { DaemonClient, DaemonConnectionLost, DaemonHttpError, DaemonTimeout, DaemonUnreachable, updateCheckOffReason, type DaemonStatus } from "./client.ts";
export { dispatch, usage, webRootFor, type Command } from "./commands.ts";
export { loadConfig, NotSetUp, parseArgs, paths, stdio, type Io } from "./context.ts";
export { exitQuietlyOnClosedPipe } from "./pipes.ts";
export { meshCommands, type CliEnv } from "./mesh-commands.ts";
export { listFolders, newCommand, sessionNameFor, startFolderSession, type FolderEntry, type StartFolderResult } from "./new-session.ts";
export { installService, launchdPlist, systemdUnit, type ServiceSpec } from "./service.ts";
export { hubInit } from "./hub-commands.ts";
export { checkReexecReady, processReexecDeps, reexec, ReexecNotReady, selfArgv, type ReexecDeps } from "./reexec.ts";
export {
  install,
  installInfo,
  installKindLabel,
  installText,
  processSpawn,
  processUpgradeDeps,
  restartOnly,
  takeUpgradeLock,
  upgradeCommand,
  checkForUpdate,
  UPGRADE_USAGE,
  type CheckReport,
  type InstallInfo,
  type InstallKind,
  type InstallOptions,
  type RestartOptions,
  type Spawn,
  type UpgradeClient,
  type UpgradeDeps,
  type UpgradeResult,
} from "./upgrade.ts";
export { pidAlive, readUpgradeLock, UPGRADE_LOCK_STALE_MS, upgradeHeld, upgradeLockPath, type UpgradeLock } from "./upgrade-lock.ts";
export { HubClient, loadCredentials } from "./hub-client.ts";
