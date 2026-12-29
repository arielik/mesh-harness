// RL-61: bringing a session to the front (`jump`, moved from tui/tui.ts, which re-exports it), in a file
// without the TUI, so the lean `mesh jump` (lean-commands.ts) loads only this. No zod, no protocol schemas.

import { spawn } from "node:child_process";
import { attachCommand } from "../claude/background.ts";
import { ancestors, type AncestryDeps } from "../claude/proc-ancestry.ts";
import { jumpToPane, panesByPid, serverFromEnv, type Runner, type TmuxOpts } from "../mux/index.ts";
import type { Session } from "../protocol/index.ts";
import { cleanLine } from "./tui/text.ts";

export interface JumpResult {
  ok: boolean;
  message: string;
  /** RL-60 fix 2: false when the jump returned but the session is not to be marked seen (an attach that exited with an error). */
  seen?: boolean;
}

/** RL-37: why a suspended session can't be jumped to. */
export function suspendedText(s: Session): string {
  const where = s.pane ? `pane ${s.pane}, which shows another program now` : "its shell";
  return `this session is suspended (Ctrl+Z) in ${where}; leave that program and run fg there (pid ${s.pid ?? "?"})`;
}

/**
 * RL-60: a `claude attach` that ends with an exit code this soon after it started could not connect (no such
 * session, no background service). Later, any end is the person coming back: Claude Code documents no exit
 * code for a detach (← to agent view, Ctrl+Z, Ctrl+B d, Ctrl+C twice), so a code then is not a failure.
 */
export const ATTACH_FAIL_MS = 2_000;

/** How a `claude attach` child ended: it could not be started, or it closed (code or signal) after `ms`. */
export type AttachEnd = { error: string } | { code: number | null; signal: NodeJS.Signals | null; ms: number };

/** RL-60: what a jump to a background session reports, from how its attach ended. */
export function attachResult(bgId: string, cmdline: string, end: AttachEnd): JumpResult {
  if ("error" in end) return { ok: false, message: `${cmdline} failed (${end.error})` };
  // A signal, Ctrl+C (130) or exit 0: back from the session.
  const errorCode = end.signal === null && end.code !== null && end.code !== 0 && end.code !== 130;
  if (!errorCode) return { ok: true, message: `back from ${bgId}` };
  // Within the first seconds: it could not connect.
  if (end.ms < ATTACH_FAIL_MS) return { ok: false, message: `${cmdline} failed (exit ${end.code})` };
  // RL-60 fix 2: later, an error code is a return too, but not proof the person saw the session.
  return { ok: true, seen: false, message: `${cmdline} exited ${end.code}` };
}

/** RL-60: what a jump needs of the attach child. */
export interface AttachChild {
  on(ev: "close", f: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(ev: "error", f: (e: Error) => void): unknown;
}

/** RL-60: the spawn and clock of a jump's attach (tests). */
export interface AttachDeps {
  spawn?: ((cmd: string, args: string[], o: { stdio: "inherit" }) => AttachChild) | undefined;
  now?: (() => number) | undefined;
}

/**
 * The sessions, with the pane of each live interactive one that reported none, when a parent process of
 * its Claude is a pane's own process on this tmux server. A shell started with `sudo -i` or `su -` in a
 * pane drops TMUX and TMUX_PANE, so the hooks of a Claude in it report no pane. For a jump only: the pane
 * is not stored, because a restart or a paste must not type into a pane that only the parents point to.
 */
export async function withPanes(sessions: readonly Session[], o: TmuxOpts, deps: AncestryDeps = {}): Promise<Session[]> {
  const lost = (s: Session) => !s.pane && s.pid !== undefined && s.kind === "interactive" && s.state !== "ended" && !s.suspended;
  if (!sessions.some(lost)) return [...sessions];
  const panes = await panesByPid(o);
  if (panes.size === 0) return [...sessions];
  return Promise.all(
    sessions.map(async (s) => {
      if (!lost(s)) return s;
      const pid = s.pid as number;
      const owner = [pid, ...(await ancestors(pid, deps))].find((p) => panes.has(p));
      return owner === undefined ? s : { ...s, pane: panes.get(owner) as string, ...(o.socketPath ? { tmuxSocket: o.socketPath } : {}) };
    }),
  );
}

/**
 * Bring a session to the front: switch tmux to its pane, or attach a background session. `runner`:
 * the tmux runner (tests; RL-49 REQ-TS-6).
 */
export async function jump(s: Session, env: Record<string, string | undefined>, beforeAttach?: () => void, afterAttach?: () => void, runner?: Runner, attach: AttachDeps = {}, ancestry: AncestryDeps = {}): Promise<JumpResult> {
  if (s.kind === "background" && s.bgId) {
    beforeAttach?.();
    const [cmd, ...args] = attachCommand(s.bgId);
    const now = attach.now ?? Date.now;
    const started = now();
    const end = await new Promise<AttachEnd>((resolve) => {
      const sp: NonNullable<AttachDeps["spawn"]> = attach.spawn ?? ((c, a, o) => spawn(c, a, o));
      const child = sp(cmd as string, args, { stdio: "inherit" });
      child.on("close", (code: number | null, signal: NodeJS.Signals | null) => resolve({ code, signal, ms: now() - started }));
      child.on("error", (e: Error) => resolve({ error: e.message }));
    });
    afterAttach?.();
    return attachResult(s.bgId, [cmd as string, ...args].join(" "), end);
  }
  // RL-37: the pane of a suspended session shows the program in the shell's foreground now.
  if (s.suspended && s.state !== "ended") return { ok: false, message: suspendedText(s) };
  const mine = serverFromEnv(env.TMUX);
  if (!s.pane && mine) s = (await withPanes([s], { ...mine, ...(runner ? { runner } : {}) }, ancestry))[0] ?? s;
  if (!s.pane) return { ok: false, message: "this session isn't in tmux; switch to its terminal yourself" };
  if (!mine) {
    const server = s.tmuxSocket ? `-S ${s.tmuxSocket} ` : "";
    return { ok: false, message: `not inside tmux; run: tmux ${server}attach \\; switch-client -t ${s.pane}` };
  }
  if (s.tmuxSocket && mine.socketPath && s.tmuxSocket !== mine.socketPath) {
    return { ok: false, message: `that session runs on another tmux server (${s.tmuxSocket})` };
  }
  const r = await jumpToPane(s.pane, { ...mine, ...(runner ? { runner } : {}) });
  return r.ok ? { ok: true, message: "" } : { ok: false, message: jumpFailText(s, r.error) };
}

/** RL-49 REQ-TS-6: why the jump to a session's pane failed, with what to run instead. */
export function jumpFailText(s: Session, error: string): string {
  if (error !== "no current client") return `could not switch to ${s.pane ?? "?"} (tmux: ${cleanLine(error)})`;
  const server = s.tmuxSocket ? `-S ${s.tmuxSocket} ` : "";
  const aide = s.role === "aide" || (s.launching === true && s.name === "aide");
  const instead = aide ? "mesh aide" : `tmux ${server}attach -t ${s.pane ?? "?"}`;
  return `could not switch to ${s.pane ?? "?"}: no tmux client shows this list; attach first (tmux ${server}attach), or run: ${instead}`;
}
