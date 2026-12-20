// RL-60: kept apart from aide-views.ts (which loads zod through protocol/duration.ts) so the daemon client's
// error texts cost nothing at load. aide-views.ts re-exports it.

/** Whole seconds of `ms`, rounded up, at least 1. */
export function secondsText(ms: number): string {
  return String(Math.max(1, Math.ceil(ms / 1000)));
}
