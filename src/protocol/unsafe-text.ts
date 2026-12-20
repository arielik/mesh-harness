// RL-61: `stripUnsafe` of aide-pack.ts in a file of its own (no zod), so the lean `mesh jump` can clean a
// line for the tmux status line without loading the protocol schemas. aide-pack.ts re-exports it.

/* eslint-disable no-control-regex -- these patterns match terminal controls on purpose */
const CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const SPACE = /\r\n|[\t\n\r\u2028\u2029]/g;
const DROP = /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
/* eslint-enable no-control-regex */

/**
 * The removal steps of RL-43 `clean`, in its order, with no cut: ANSI escape sequences, then a tab,
 * a line break, U+2028 and U+2029 become a space, then the other control characters and the hide
 * set go. `src/protocol` imports nothing of `src/core`, so this is its own copy.
 */
export function stripUnsafe(s: string): string {
  return s.replace(OSC, "").replace(CSI, "").replace(SPACE, " ").replace(DROP, "");
}
