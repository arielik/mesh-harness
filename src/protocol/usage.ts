// The plan usage of the Claude account (the numbers `/usage` shows), as Claude Code gives them to
// its status-line command. mesh setup wraps the status line so that a copy of that input goes to the
// daemon (src/claude/installer.ts); the daemon keeps the last one (src/daemon/daemon.ts).

// No zod here: the lean `mesh status` path (src/cli/lean-commands.ts) imports this file.

/** The daemon route the status-line wrapper posts to; every mesh wrapper contains it. */
export const STATUSLINE_ROUTE = "/mesh/statusline";

/** The status-line input fields mesh reads (the schema is StatusLineInput in hooks.ts). */
export interface StatusLineLimits {
  rate_limits?: { five_hour?: StatusLineWindowInput | undefined; seven_day?: StatusLineWindowInput | undefined } | undefined;
}
export interface StatusLineWindowInput {
  used_percentage: number;
  resets_at: number;
}

export interface UsageWindow {
  /** Percent of the window used, 0-100 (it can go above 100 with extra usage). */
  usedPercent: number;
  /** When the window resets, epoch ms. */
  resetsAt: number;
}

/** The account usage the daemon last got from a status line. */
export interface AccountUsage {
  fiveHour?: UsageWindow | undefined;
  sevenDay?: UsageWindow | undefined;
  /** When these numbers last changed, epoch ms. */
  at: number;
}

/** The usage in one status-line input (undefined: the input has no limit window). */
export function usageFromStatusLine(input: StatusLineLimits, now: number): AccountUsage | undefined {
  const r = input.rate_limits;
  const win = (w: StatusLineWindowInput | undefined): UsageWindow | undefined =>
    w ? { usedPercent: w.used_percentage, resetsAt: w.resets_at * 1000 } : undefined;
  const fiveHour = win(r?.five_hour);
  const sevenDay = win(r?.seven_day);
  if (!fiveHour && !sevenDay) return undefined;
  return { ...(fiveHour ? { fiveHour } : {}), ...(sevenDay ? { sevenDay } : {}), at: now };
}

/** True when both carry the same windows with the same numbers (`at` does not count). */
export function sameUsage(a: AccountUsage | undefined, b: AccountUsage | undefined): boolean {
  const key = (u: AccountUsage | undefined) => JSON.stringify([u?.fiveHour, u?.sevenDay]);
  return key(a) === key(b);
}

/**
 * The usage as one short text, such as `5h 23% · 7d 51%`. A window whose reset time has passed is
 * left out (its number is from before the reset). Empty when nothing is left.
 */
export function usageText(u: AccountUsage | undefined, now: number): string {
  if (!u) return "";
  const parts: string[] = [];
  for (const [label, w] of [["5h", u.fiveHour], ["7d", u.sevenDay]] as const) {
    if (w && w.resetsAt > now) parts.push(`${label} ${Math.round(w.usedPercent)}%`);
  }
  return parts.join(" · ");
}
