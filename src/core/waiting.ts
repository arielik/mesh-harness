// RL-58 WP5: what waits on you, in one order (docs/analysis/2026-12-19-tui-redesign-v2.md, key `i`).
//
// Pure. The order, first tier first:
//   1. needs: live sessions that need you (a permission, a question or mesh_ask, a dialog, waiting
//      for input), the one that has waited longest first;
//   2. foryou: FOR YOU items (attention items, offers, aide proposals), in the order the caller gives;
//   3. unread: sessions whose turn ended (idle) after you last saw them, oldest stop first. Only when
//      the caller passes a `seen` map; without one this tier is empty (nothing to compare with).
// `mesh jump --next` and the TUI's `i` both walk this list with `nextWaiting`.

import type { Session } from "../protocol/index.ts";

/** A FOR YOU row the TUI passes in. `key` must be stable across refreshes and differ from every session sid. */
export interface ForYouInput {
  key: string;
  /** e.g. "attention", "offer", "proposal"; carried through, not used for the order. */
  kind?: string;
  /** When it arrived (ms); carried through, not used for the order. */
  at?: number;
  /** A one-line label for the caller's use. */
  label?: string;
}

export type WaitingTier = "needs" | "foryou" | "unread";

/** What `mesh jump --next` and the TUI's `i` say when nothing waits on you. */
export const NOTHING_WAITS = "nothing waits on you";

/** One thing that waits on you. Session entries have `key === session.sid`. */
export type WaitingEntry =
  | { tier: "needs"; key: string; at: number; session: Session }
  | { tier: "foryou"; key: string; at: number | undefined; item: ForYouInput }
  | { tier: "unread"; key: string; at: number; session: Session };

export interface WaitingInput {
  sessions: readonly Session[];
  forYou?: readonly ForYouInput[] | undefined;
  /** sid -> when you last saw that session (ms). Absent: the unread tier is left out. */
  seen?: Readonly<Record<string, number>> | undefined;
}

/** A session that needs you and can be acted on: needs_you, not ended, not stopped by Ctrl+Z. */
export function needsYou(s: Session): boolean {
  return s.state === "needs_you" && s.suspended !== true;
}

/** Idle after a stop you have not seen: `lastStopAt` later than `seen[sid]` (or no seen time). */
export function isUnread(s: Session, seen: Readonly<Record<string, number>>): boolean {
  if (s.state !== "idle" || s.suspended === true || s.lastStopAt === undefined) return false;
  const t = seen[s.sid];
  return t === undefined || s.lastStopAt > t;
}

/** When a needs-you session started to wait: the state change, else the last event. */
function waitingSince(s: Session): number {
  return s.stateSince ?? s.stateAt ?? s.lastEventAt;
}

const byAt = <T extends { at: number; key: string }>(a: T, b: T) => a.at - b.at || a.key.localeCompare(b.key);

/** Everything that waits on you, in order (see the file comment). */
export function waitingOrder(i: WaitingInput): WaitingEntry[] {
  const needs = i.sessions
    .filter(needsYou)
    .map((s) => ({ tier: "needs" as const, key: s.sid, at: waitingSince(s), session: s }))
    .sort(byAt);
  const seenKeys = new Set(needs.map((e) => e.key));
  const forYou: WaitingEntry[] = [];
  for (const item of i.forYou ?? []) {
    if (seenKeys.has(item.key)) continue; // one entry per key
    seenKeys.add(item.key);
    forYou.push({ tier: "foryou", key: item.key, at: item.at, item });
  }
  const seen = i.seen;
  const unread = seen
    ? i.sessions
        .filter((s) => isUnread(s, seen))
        .map((s) => ({ tier: "unread" as const, key: s.sid, at: s.lastStopAt as number, session: s }))
        .sort(byAt)
    : [];
  return [...needs, ...forYou, ...unread];
}

/**
 * The entry after `after` (a key), wrapping to the first; the first when `after` is absent or no
 * longer in the list; undefined when the list is empty. When `after` is the only entry, it is returned.
 */
export function nextWaiting(list: readonly WaitingEntry[], after?: string): WaitingEntry | undefined {
  if (list.length === 0) return undefined;
  const k = after === undefined ? -1 : list.findIndex((e) => e.key === after);
  return list[(k + 1) % list.length];
}

/** `waitingOrder` plus a `next(after?)` that cycles through it. */
export function waiting(i: WaitingInput): { entries: WaitingEntry[]; next(after?: string): WaitingEntry | undefined } {
  const entries = waitingOrder(i);
  return { entries, next: (after) => nextWaiting(entries, after) };
}
