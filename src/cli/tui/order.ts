// RL-60: the session order and groups of the list, apart from render.ts so the lean `mesh ls` needs
// neither the renderer nor the protocol schemas. render.ts re-exports all of it. Pure.

import { SESSION_STAGES, sessionStage, type SessionStage } from "../../core/stages.ts";
import type { Session } from "../../protocol/index.ts";

/**
 * RL-45 REQ-TU-6: a session with the aide role. `Session.role` comes with REQ-AS-10; the TUI also sets
 * it on a copy of a live session whose sid is in `SessionsResponse.aide` (RL-44).
 */
export type RoleSession = Session & { role?: "aide" | undefined };

/** RL-45: the session has the aide role. */
export function isAide(s: Session): boolean {
  return (s as RoleSession).role === "aide";
}

/** Session groups come from the stage table in core (one source for every panel); RL-45: the live aide first. */
export type Group = SessionStage | "AIDE";
export const GROUP_ORDER: readonly Group[] = ["AIDE", ...SESSION_STAGES];

export function groupOf(s: Session): Group {
  return isAide(s) && s.state !== "ended" ? "AIDE" : sessionStage(s);
}

/** Sessions in display order (the order the cursor moves through). */
export function ordered(sessions: readonly Session[]): Session[] {
  const rank = (s: Session) => GROUP_ORDER.indexOf(groupOf(s));
  return [...sessions].sort(
    (a, b) => rank(a) - rank(b) || Number(a.suspended === true) - Number(b.suspended === true) || (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0) || a.sid.localeCompare(b.sid),
  );
}

/** Time since the session last did something: its last hook, or its transcript's last write. */
export function since(s: Session, now: number): number {
  const transcript = s.transcriptMtime ?? 0;
  if (s.state === "needs_you" || s.state === "idle") return now - Math.max(s.lastStopAt ?? s.lastEventAt, s.lastStopAt === undefined ? transcript : 0);
  return now - Math.max(s.lastEventAt, transcript);
}
