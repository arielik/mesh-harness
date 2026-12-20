// RL-61: the plain-text helpers of render.ts that `mesh jump` needs (who a session is, a line safe to
// show), in a file with no renderer, columns or protocol schemas, so the lean `mesh jump` loads only this.
// render.ts re-exports them.

import type { Session } from "../../protocol/index.ts";
import { stripUnsafe } from "../../protocol/unsafe-text.ts";

/** How a session is named in messages: its name, else its repo, else the start of its sid. */
export function whoOf(s: Session): string {
  return s.name ?? s.repo?.name ?? s.sid.slice(0, 8);
}

/* eslint-disable no-control-regex -- these patterns match terminal controls on purpose */
const OSC_SEQ = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g;
const C1_CSI_SEQ = /\x9b[0-?]*[ -/]*[@-~]/g;
/* eslint-enable no-control-regex */

/**
 * REQ-TU-7: a daemon text as lines that are safe to write: split on line breaks, then RL-44
 * `stripUnsafe` on each line. Before it, each line loses an OSC sequence with no end and an 8-bit
 * CSI sequence, so that their parameters do not show as text. No cut.
 */
export function cleanLines(text: string): string[] {
  return text.split(/\r\n|\n|\r/).map((l) => stripUnsafe(l.replace(OSC_SEQ, "").replace(C1_CSI_SEQ, "")));
}

/** One cleaned line (line breaks become spaces). */
export function cleanLine(text: string): string {
  return cleanLines(text).join(" ");
}
