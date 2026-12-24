// Claude Code adapter: hook installer, agents --json, background wake, version (plan §5.1, §6).
export { listAgents } from "./agents.ts";
export { isToolShell, toolShells } from "./shells.ts";
export { procState, stoppedPids } from "./proc-state.ts";
export { ancestors, parsePsTable, type AncestryDeps } from "./proc-ancestry.ts";
export { attachCommand, stopBackground, wakeBackground, type WakeResult } from "./background.ts";
export { run, type RunOptions, type RunResult, type Runner } from "./exec.ts";
export {
  expectedHookKinds,
  hookCommand,
  hookUrl,
  inspect,
  inspectSettingsFile,
  installInto,
  installSettingsFile,
  MESH_HOOK_PATH,
  meshHookGroup,
  ownStatusLine,
  statusLineCommand,
  statusLineState,
  PROMPT_EXPANSION_SINCE,
  uninstallFrom,
  uninstallSettingsFile,
  type HookStatus,
  type HookTarget,
  type StatusLineState,
} from "./installer.ts";
export { helpListsRemoteControl, remoteControlArgv, remoteControlSupport, remoteControlWanted, type RemoteControlInput } from "./remote-control.ts";
export { PLAN_USAGE_ARGS, readPlanUsage } from "./plan-usage.ts";
export { claudeVersion, compareVersions, MIN_AIDE_CLAUDE_VERSION, MIN_CLAUDE_VERSION, parseVersion } from "./version.ts";
export { AIDE_ENV_UNSET, AIDE_ENV_PASS, AIDE_STARTING_PREFIX, aideArgv, aidePassEnv, aideDenyRules, aideWindowArgv, charterText, writeAideFiles, type AideFilesInput, type AideLaunchPack } from "./aide.ts";
export { installSkill, skillStatus, uninstallSkill, type SkillStatus } from "./skill.ts";
export { claudeMdInstalled, installClaudeMd, installMcp, MCP_NAME, mcpInstalled, uninstallClaudeMd, uninstallMcp } from "./extras.ts";
export { computeHarness } from "./harness.ts";
export { agentPaths, readAgentFiles, scanWorkflowRuns } from "./workflow.ts";
export { claudeStatePath, folderTrusted } from "./trust.ts";
export { parsePrompt, pasteBlock, pastedText, type PromptState } from "./prompt-screen.ts";
export { processRunner, processStartId, type HeadlessRunner, type HeadlessSpec } from "./headless.ts";
