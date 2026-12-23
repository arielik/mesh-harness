// How to get a message into a session (plan §6.4, spikes S1, S4, S8). Pure decision; the daemon
// executes it.

import { promptIsFree, runsShells, type Rules } from "../core/index.ts";
import type { Session } from "../protocol/index.ts";

export type DeliveryPlan =
  | { method: "stop" } // wait: the next Stop hook returns it as additionalContext
  | { method: "paste"; pane: string }
  | { method: "wake"; bgId: string; sessionId: string }
  | { method: "wait"; reason: string }
  | { method: "fail"; reason: string };

/** Maximum time a message may stay pending before it is marked failed. */
export const MESSAGE_TTL_MS = 60 * 60_000;

export function planDelivery(s: Session | undefined, now: number, rules?: Rules): DeliveryPlan {
  if (!s || s.state === "ended") return { method: "fail", reason: "session ended" };
  if (s.state === "working") {
    // RL-67 REQ-DP-15: Claude itself is idle and only a background command (a dev server) keeps the session "working":
    // no Stop may come for hours, and the prompt is free. The reading must be newer than the last prompt.
    const free = runsShells(s) && s.pane !== undefined && !s.suspended && promptIsFree(s, now, rules) && (s.observed?.at ?? 0) > (s.lastTurnStartAt ?? 0);
    return free && s.pane ? { method: "paste", pane: s.pane } : { method: "stop" };
  }
  // RL-37: its pane shows the program in the shell's foreground now; typing there reaches that one.
  if (s.suspended) return { method: "wait", reason: "suspended (Ctrl+Z); it gets the message after fg" };
  if (s.state === "needs_you" && (s.needs === "permission" || s.needs === "dialog")) {
    return { method: "wait", reason: `a ${s.needs} dialog is open` };
  }
  if (s.pane && promptIsFree(s, now, rules)) return { method: "paste", pane: s.pane };
  const sessionId = s.claudeSessionIds.at(-1);
  const o = s.observed;
  if (s.kind === "background" && s.bgId && sessionId && o?.state === "done" && o.status !== "waiting" && o.status !== "busy") {
    return { method: "wake", bgId: s.bgId, sessionId };
  }
  if (s.pane) return { method: "wait", reason: "waiting for the prompt to be free" };
  return { method: "wait", reason: "no way to type into this session; it will get the message when its turn ends" };
}
