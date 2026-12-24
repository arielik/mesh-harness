// The plan usage of the Claude account (the numbers `/usage` shows). The daemon asks Claude Code for
// it every 5 minutes (src/claude/plan-usage.ts). While that does not work it uses what Claude Code
// gives to its status-line command, which mesh setup wraps (src/claude/installer.ts). A status line
// has the numbers of its own session's last API reply, so an idle session's can be days old.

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
  /** When the window resets, epoch ms (absent: Claude Code gave a time mesh cannot read). */
  resetsAt?: number | undefined;
}

/** How often the daemon asks Claude Code for the usage. */
export const USAGE_POLL_MS = 5 * 60_000;

/** The account usage the daemon last got. */
export interface AccountUsage {
  fiveHour?: UsageWindow | undefined;
  sevenDay?: UsageWindow | undefined;
  /** When mesh got these numbers, epoch ms. */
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

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `Dec 28, 2pm (UTC)` or, within a day, `3:59am (UTC)`, as epoch ms. */
function resetTime(text: string, now: number): number | undefined {
  const m = /resets (?:([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?(?:,| at) )?(\d{1,2})(?::(\d{2}))?(am|pm) \(UTC\)/.exec(text);
  if (!m) return undefined;
  const hour = (Number(m[4]) % 12) + (m[6] === "pm" ? 12 : 0);
  const minute = Number(m[5] ?? 0);
  const today = new Date(now);
  const year = m[3] ? Number(m[3]) : today.getUTCFullYear();
  if (m[1] === undefined) {
    const at = Date.UTC(year, today.getUTCMonth(), today.getUTCDate(), hour, minute);
    return at > now ? at : at + 86_400_000;
  }
  const month = MONTHS.indexOf(m[1]);
  if (month < 0) return undefined;
  const at = Date.UTC(year, month, Number(m[2]), hour, minute);
  // No year is given: in December, a reset in January is next year's.
  return !m[3] && at < now - 180 * 86_400_000 ? Date.UTC(year + 1, month, Number(m[2]), hour, minute) : at;
}

/** The usage in the text `claude -p "/usage"` prints with TZ=UTC (undefined: it has no limit window). */
export function parseUsageText(text: string, now: number): AccountUsage | undefined {
  const win = (label: string): UsageWindow | undefined => {
    const line = text.split("\n").find((l) => l.startsWith(`${label}: `));
    const pct = line === undefined ? undefined : /: (\d+(?:\.\d+)?)% used/.exec(line)?.[1];
    if (line === undefined || pct === undefined) return undefined;
    const resetsAt = resetTime(line, now);
    return { usedPercent: Number(pct), ...(resetsAt !== undefined ? { resetsAt } : {}) };
  };
  const fiveHour = win("Current session");
  const sevenDay = win("Current week (all models)");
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
    if (w && (w.resetsAt === undefined || w.resetsAt > now)) parts.push(`${label} ${Math.round(w.usedPercent)}%`);
  }
  return parts.join(" · ");
}
