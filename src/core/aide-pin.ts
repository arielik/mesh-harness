// RL-48 REQ-PIN-2: the aide pin rule. Pure: one aide per person, across the person's machines.
// The pin is the key `aide: {since}` in `machine.extra`; the holder is the newest pin of a machine
// seen within 24 h.

/** A pin of a machine not seen for this long has no holder (RL-48 "Stale"). */
export const AIDE_PIN_STALE_MS = 24 * 3_600_000;

export interface PinRow {
  id: string;
  lastSeen: number;
  aide?: { since: number } | undefined;
}

export type PinOp = "claim" | "take" | "release";

export type PinChange = { kind: "keep" } | { kind: "refuse"; holder: PinRow } | { kind: "write"; set?: string; clear: string[]; from?: string; cause: "claim" | "take" | "release" };

/** Code point order (not locale order). */
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Of the rows with `aide`, the newest (a tie: the smallest id); undefined when none has `aide`. */
function newest(rows: readonly PinRow[]): PinRow | undefined {
  let best: PinRow | undefined;
  for (const r of rows) {
    if (!r.aide) continue;
    if (!best?.aide || r.aide.since > best.aide.since || (r.aide.since === best.aide.since && byId(r.id, best.id) < 0)) best = r;
  }
  return best;
}

/** The holder: the newest pin, when its machine was seen less than 24 h before `now`. */
export function pinHolder(rows: readonly PinRow[], now: number): PinRow | undefined {
  const n = newest(rows);
  return n && now - n.lastSeen < AIDE_PIN_STALE_MS ? n : undefined;
}

/** What a claim, a take (a move) or a release of `target` writes (REQ-PIN-2). */
export function pinChange(rows: readonly PinRow[], target: string, op: PinOp, now: number): PinChange {
  const holder = pinHolder(rows, now);
  if (op === "release") {
    const own = rows.find((r) => r.id === target);
    return own?.aide ? { kind: "write", clear: [target], from: target, cause: "release" } : { kind: "keep" };
  }
  if (holder?.id === target) return { kind: "keep" };
  if (holder && op === "claim") return { kind: "refuse", holder };
  const others = rows.filter((r) => r.id !== target && r.aide);
  const from = holder ?? newest(others);
  return { kind: "write", set: target, clear: others.map((r) => r.id), ...(from ? { from: from.id } : {}), cause: holder ? "take" : "claim" };
}
