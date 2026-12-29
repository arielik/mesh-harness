// RL-59 WP5: `mesh jump --next`: go to the pane of the next session that waits on you
// (docs/analysis/2026-12-19-tui-redesign-v2.md, N1). The order is core/waiting.ts; the tmux key
// (`prefix + J`, bound on the whole tmux server of the mesh session, see tui-tmux.ts) runs it with --from and --client.
// RL-61: this file loads no zod, protocol schemas, fetch client or TUI: the lean `mesh jump --next`
// (lean-commands.ts) passes its own `sessions` and `attention`; the defaults load DaemonClient when called.

import { needsLabel } from "../core/session-state.ts";
import { markSeenFile, readSeenFile } from "../core/seen.ts";
import { NOTHING_WAITS, nextWaiting, waitingOrder, type WaitingEntry } from "../core/waiting.ts";
import { displayMessage, jumpToPane, serverFromEnv, type TmuxOpts } from "../mux/index.ts";
import type { Attention, Session } from "../protocol/index.ts";
import type { DaemonClient } from "./client.ts";
import { type CliEnv, parseArgs } from "./cli-env.ts";
import { attachCommand } from "../claude/background.ts";
import { jump, withPanes, type AttachDeps } from "./jump-pane.ts";
import { cleanLine, whoOf } from "./tui/text.ts";

export const JUMP_USAGE = "usage: mesh jump <session> | mesh jump --next [--from PANE] [--client NAME]";

export { NOTHING_WAITS };

/** "name (waits for permission)" style text for an entry. */
export function entryText(e: WaitingEntry): string {
  if (e.tier === "foryou") return e.item.label ?? e.key;
  const what = e.tier === "needs" ? needsLabel(e.session) : "finished";
  return `${whoOf(e.session)}: ${what}`;
}

export interface JumpNextDeps {
  /** The live sessions (default: the daemon's /local/sessions). */
  sessions?: () => Promise<readonly Session[]>;
  /** RL-59 T2: the state folder of the seen file (default the mesh state folder); "" leaves it out. */
  stateDir?: string | undefined;
  /** The clock (default Date.now). */
  now?: () => number;
  /** RL-59 T3: the personal attention list (default: the daemon's, when it answers within ATTENTION_WAIT_MS). */
  attention?: () => Promise<readonly Attention[] | null>;
  /** RL-59 F1 S3: whether stdin is a terminal (default process.stdin.isTTY); `claude attach` needs one. */
  isTTY?: boolean;
  /** RL-61: the spawn and clock of `claude attach` (tests). */
  attach?: AttachDeps;
}

/** RL-59 T3: how long `mesh jump --next` waits for the attention list; slower, and the FOR YOU tier is left out. */
export const ATTENTION_WAIT_MS = 300;

/** The attention list, or null when it is not there within `ms` (or fails): the key must stay fast. */
export async function quickAttention(read: () => Promise<readonly Attention[] | null>, ms = ATTENTION_WAIT_MS): Promise<readonly Attention[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => {
    timer = setTimeout(() => done(null), ms);
  });
  try {
    return await Promise.race([read().catch(() => null), late]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * `mesh jump --next`. --from PANE: the pane you are in (default $TMUX_PANE); the next entry after the
 * session in that pane is chosen, so pressing the key again cycles. --client NAME: the tmux client to
 * switch (the key passes #{client_name}); lines then go to that client's status line, and the exit
 * code is 0 so tmux shows no "returned 1" pane.
 */
export async function jumpNext(c: CliEnv, args: readonly string[], deps: JumpNextDeps = {}): Promise<number> {
  const a = parseArgs(args, ["from", "client"]);
  const from = a.str("from") ?? c.env.TMUX_PANE;
  const tmuxClient = a.str("client");
  const server = serverFromEnv(c.env.TMUX);
  const t: TmuxOpts = { ...(server ?? {}), ...(c.runner ? { runner: c.runner } : {}) };
  const say = async (ok: boolean, text: string): Promise<number> => {
    // RL-59 F1 S2: the text holds model output (a session's last message): no control characters.
    if (tmuxClient && (await displayMessage(tmuxClient, `mesh: ${cleanLine(text)}`, t))) return 0;
    (ok ? c.io.out : c.io.err)(text);
    return tmuxClient ? 0 : ok ? 0 : 1;
  };
  let sessions: readonly Session[];
  let daemon: Promise<DaemonClient> | undefined;
  const client = () =>
    (daemon ??= Promise.all([import("./client.ts"), import("./context.ts")]).then(([{ DaemonClient }, { loadConfig }]) => new DaemonClient(loadConfig(c.paths))));
  // RL-59 T3: the FOR YOU tier from the attention list, read beside the sessions (at most ATTENTION_WAIT_MS).
  // With injected sessions and no attention (tests), no daemon is asked.
  const attentionP = quickAttention(deps.attention ?? (deps.sessions ? async () => null : async () => (await client()).attention()));
  try {
    sessions = deps.sessions ? await deps.sessions() : (await (await client()).sessions()).sessions;
  } catch (e) {
    return say(false, `could not read the sessions: ${e instanceof Error ? e.message : String(e)}`);
  }
  // Only sessions on this tmux server (or of unknown server) can be jumped to from here.
  const onServer = sessions.filter((s) => s.state !== "ended" && !(server?.socketPath && s.tmuxSocket && s.tmuxSocket !== server.socketPath));
  const reachable = server ? await withPanes(onServer, t) : onServer;
  // RL-59 T2: the unread tier comes from the seen file; until the TUI set its baseline in it (no file,
  // or one only `mesh jump` wrote, RL-59 F1 N6) it is left out, so old stops do not all count as unread.
  const stateDir = deps.stateDir ?? (c.paths as { stateDir?: string } | undefined)?.stateDir;
  const file = stateDir ? readSeenFile(stateDir) : undefined;
  const seen = file?.based ? file.map : undefined;
  // RL-61: the FOR YOU code (and the TUI it lives with) is loaded only when the list has items.
  const attention = await attentionP;
  const forYou = attention && attention.length > 0 ? (await import("./tui/foryou.ts")).attentionRows(attention) : [];
  const list = waitingOrder({ sessions: reachable, seen, forYou });
  const here = from ? reachable.find((s) => s.pane === from)?.sid : undefined;
  const target = nextWaiting(list, here);
  if (!target) return say(true, NOTHING_WAITS);
  const more = list.length - 1;
  // RL-59 T3: a FOR YOU item has no pane: say what it is and where to decide it.
  if (target.tier === "foryou") return say(true, `${entryText(target)} · open mesh to decide it (it has no pane)${more > 0 ? ` · ${more} more wait` : ""}`);
  if (target.key === here) return say(true, `only this session waits on you (${entryText(target)})`);
  const s = target.session;
  // RL-59 F1 S3: a background session is attached with `claude attach`, which needs a terminal: from
  // the tmux key (run-shell, no TTY) or any other non-terminal, say the command; it is not seen yet.
  if (s.kind === "background" && s.bgId && (tmuxClient !== undefined || !(deps.isTTY ?? process.stdin.isTTY === true))) {
    return say(true, `${entryText(target)} runs in the background; attach with: ${attachCommand(s.bgId).join(" ")}`);
  }
  const r =
    tmuxClient && s.pane && s.kind !== "background"
      ? await jumpToPane(s.pane, t, tmuxClient).then((x) => (x.ok ? { ok: true, message: "" } : { ok: false, message: `could not switch to ${s.pane} (tmux: ${x.error})` }))
      : await jump(s, c.env, undefined, undefined, c.runner, deps.attach);
  if (!r.ok) return say(false, r.message || `could not jump to ${whoOf(s)}`);
  // RL-59 T2: you have seen the session you landed on (RL-61: not when `claude attach` exited with an
  // error after its first 2 s, which `jump` reports as ok with seen: false).
  if (stateDir && !("seen" in r && r.seen === false)) {
    try {
      markSeenFile(stateDir, [s.sid], (deps.now ?? Date.now)(), process.pid);
    } catch {
      // a state folder that cannot be written: the jump still happened
    }
  }
  return say(true, `${entryText(target)}${more > 0 ? ` · ${more} more wait` : ""}`);
}
