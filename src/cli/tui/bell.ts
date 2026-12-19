// RL-59 T2: the terminal bell (setting `bell`: off | needs-you | for-you). A BEL is written once when
// a session newly enters needs-you, and with `for-you` also when a new FOR YOU item appears. Never on
// the first load (what already waits when the TUI starts does not ring). Pure: the TUI writes the BEL.

import type { Session } from "../../protocol/index.ts";
import { needsYou } from "../../core/waiting.ts";
import type { BellMode } from "./settings.ts";

export const BEL = "\x07";

export class BellWatch {
  private needs: Set<string> | undefined;
  private forYou: Set<string> | undefined;

  /** A new list of sessions: true when the bell should ring (a sid entered needs-you; not the first list). */
  sessions(list: readonly Session[], mode: BellMode): boolean {
    const now = new Set(list.filter(needsYou).map((s) => s.sid));
    const before = this.needs;
    this.needs = now;
    if (!before || mode === "off") return false;
    for (const sid of now) if (!before.has(sid)) return true;
    return false;
  }

  /**
   * The FOR YOU items now (their stable keys; RL-59 T3 calls this): true when the bell should ring
   * (`for-you` mode, a key not seen before; not the first call).
   */
  forYouItems(keys: Iterable<string>, mode: BellMode): boolean {
    const now = new Set(keys);
    const before = this.forYou;
    this.forYou = now;
    if (!before || mode !== "for-you") return false;
    for (const k of now) if (!before.has(k)) return true;
    return false;
  }
}
