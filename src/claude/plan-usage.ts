// The plan usage of the Claude account, asked of Claude Code itself: `claude -p "/usage"` prints what
// `/usage` shows. It is a local command: no model request, no tokens (measured: about 5 s, cost 0).
import { parseUsageText, type AccountUsage } from "../protocol/usage.ts";
import type { Runner } from "./exec.ts";

/** No hooks (mesh would list the run as a session), no saved session, no MCP servers. */
export const PLAN_USAGE_ARGS: readonly string[] = [
  "-p",
  "/usage",
  "--no-session-persistence",
  "--strict-mcp-config",
  "--settings",
  '{"disableAllHooks":true}',
];

/** The usage now, or undefined when Claude Code did not give it. `cwd`: a folder without project settings. */
export async function readPlanUsage(runner: Runner, bin: string, cwd: string, now: () => number): Promise<AccountUsage | undefined> {
  // TZ: the reset times are printed in the local zone; in UTC they can be read without a zone table.
  const r = await runner(bin, PLAN_USAGE_ARGS, { cwd, timeoutMs: 60_000, env: { TZ: "UTC" } });
  return r.code === 0 ? parseUsageText(r.stdout, now()) : undefined;
}
