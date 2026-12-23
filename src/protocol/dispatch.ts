// RL-67: the dispatch, one text for 1 to 8 targets (docs/specs/RL-67.md, Part A). Pure; imports only zod.

import { z } from "zod";
import { codePoints, isPlainLines } from "./aide.ts";

/** REQ-DP-6: the limits of one dispatch. */
export const DISPATCH_TEXT_MAX = 4000;
export const DISPATCH_TARGETS_MAX = 8;
export const DISPATCH_NEW_MAX = 5;
/** REQ-DP-4: over this many targets a dispatch asks for a `y`. */
export const DISPATCH_CONFIRM_OVER = 3;
/** REQ-DP-1: most folders in `aide.roots`. */
export const AIDE_ROOTS_MAX = 16;

/** REQ-DP-1: one root: an absolute folder, or `~/…`. */
export const AideRoot = z
  .string()
  .max(4096)
  .refine((d) => d.startsWith("/") || d === "~" || d.startsWith("~/"), "an absolute folder or ~/…");

/** REQ-DP-1: the roots of a raw `aide` value of daemon.json; [] when there are none or the list is malformed. */
export function aideRoots(raw: unknown): string[] {
  const roots = typeof raw === "object" && raw !== null ? (raw as { roots?: unknown }).roots : undefined;
  const r = z.array(AideRoot).max(AIDE_ROOTS_MAX).safeParse(roots);
  return r.success ? r.data : [];
}

/** REQ-DP-11: a session name mesh may put in an argument. */
export const DISPATCH_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;

/** REQ-DP-11: a folder name as a session name: other characters become `-`, 1 to 40 characters. */
export function dispatchName(folder: string): string {
  const n = folder
    .replace(/[^A-Za-z0-9 ._-]/g, "-")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 40)
    .trimEnd();
  return DISPATCH_NAME.test(n) ? n : "session";
}

/** A live session, or a checkout folder under the roots (a new session starts there). */
export const DispatchTarget = z.union([z.object({ sid: z.string().min(1).max(200) }).strict(), z.object({ dir: z.string().min(1).max(4096) }).strict()]);
export type DispatchTarget = z.infer<typeof DispatchTarget>;

/** `POST /local/dispatch`. */
export const DispatchRequest = z.object({
  text: z
    .string()
    .refine(isPlainLines, { message: "plain lines: no control or hidden characters" })
    .refine((s) => codePoints(s.trim()) >= 1 && codePoints(s.trim()) <= DISPATCH_TEXT_MAX, { message: `1 to ${DISPATCH_TEXT_MAX} characters` }),
  targets: z.array(DispatchTarget).min(1).max(DISPATCH_TARGETS_MAX),
  /** REQ-DP-4: the person answered `y` to the reasons of a `dispatch-confirm` refusal. */
  confirmed: z.boolean().optional(),
  /** REQ-DP-9: the PATH of the terminal the person works in; the new sessions get it, as with `N`. */
  path: z.string().max(65_536).optional(),
  /** The tmux server of that terminal; absent: the default server. */
  tmuxSocket: z.string().startsWith("/").max(4096).optional(),
});
export type DispatchRequest = z.infer<typeof DispatchRequest>;

/** REQ-DP-16. */
export const DispatchState = z.enum(["starting", "queued", "working", "done", "failed"]);
export type DispatchState = z.infer<typeof DispatchState>;

/** One target as `GET /local/status` shows it (no text). */
export interface DispatchTargetView {
  /** The folder name, or the session's name. */
  name: string;
  state: DispatchState;
  /** Why it waits, or why it failed. */
  reason?: string | undefined;
  sid?: string | undefined;
  pane?: string | undefined;
}

export interface DispatchView {
  id: number;
  at: number;
  targets: DispatchTargetView[];
}

/** One checkout under the roots (`GET /local/dispatch/repos`). */
export interface DispatchRepo {
  /** The folder name. */
  name: string;
  dir: string;
  /** The repo of its remote; absent when it has none. */
  repo?: { id: string; name: string } | undefined;
  branch?: string | undefined;
  worktree: boolean;
  /** Depth below its root. */
  depth: number;
  /** Committer time of HEAD in seconds, read only for checkouts that tie without it. */
  headTime?: number | undefined;
}

export interface DispatchRepos {
  roots: string[];
  repos: DispatchRepo[];
}

/** REQ-DP-1: the refusal of a repo target without roots. */
export const NO_ROOTS_TEXT = "mesh does not know your repo folder; set it: mesh setup --aide-roots ~/src";

const hhmm = (ms: number): string => new Date(ms).toISOString().slice(11, 16);

/** REQ-DP-12: a text of one line that starts with `/` (a slash command). */
export const isSlashText = (text: string): boolean => /^\/[^\n]*$/.test(text.trim());

/** REQ-DP-12: what the session gets. A slash command goes to a new session as it is, so that it runs. */
export function dispatchText(text: string, at: number, isNew: boolean): string {
  const t = text.trim();
  return isNew && isSlashText(t) ? t : `MESH: a task from your person, sent from mesh at ${hhmm(at)} UTC.\n${t}`;
}

/** REQ-DP-16: the line of an open dispatch: failed targets first, then the counts, then what waits. */
export function dispatchLine(d: DispatchView): string {
  const of = (s: DispatchState) => d.targets.filter((t) => t.state === s);
  const n = d.targets.length;
  const parts = of("failed").map((t) => `${t.name} failed: ${t.reason ?? "?"}`);
  const working = of("working").length;
  const done = of("done").length;
  if (n === 1) {
    const t = d.targets[0] as DispatchTargetView;
    if (t.state !== "failed") parts.push(`${t.name}: ${t.reason ?? t.state}`);
  } else {
    if (working) parts.push(`${working} of ${n} working`);
    if (done) parts.push(`${done} of ${n} done`);
    for (const t of d.targets) {
      if (t.state === "starting" || t.state === "queued" || (t.state === "working" && t.reason !== undefined)) parts.push(`${t.name}: ${t.reason ?? t.state}`);
    }
  }
  return `d${d.id}: ${parts.join(" · ")}`;
}
