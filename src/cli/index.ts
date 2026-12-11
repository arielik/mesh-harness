// Command-line entry: command table, TUI (plan §9).
export { DaemonClient, DaemonUnreachable } from "./client.ts";
export { dispatch, usage, webRootFor, type Command } from "./commands.ts";
export { loadConfig, NotSetUp, parseArgs, paths, stdio, type Io } from "./context.ts";
export { exitQuietlyOnClosedPipe } from "./pipes.ts";
export { meshCommands, type CliEnv } from "./mesh-commands.ts";
export { installService, launchdPlist, systemdUnit, type ServiceSpec } from "./service.ts";
export { hubInit } from "./hub-commands.ts";
export { checkReexecReady, processReexecDeps, reexec, ReexecNotReady, selfArgv, type ReexecDeps } from "./reexec.ts";
export { pidAlive, readUpgradeLock, UPGRADE_LOCK_STALE_MS, upgradeHeld, upgradeLockPath, type UpgradeLock } from "./upgrade-lock.ts";
export { HubClient, loadCredentials } from "./hub-client.ts";
