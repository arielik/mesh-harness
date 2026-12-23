// RL-61: lean paths for the frequent one-call commands, as RL-60 did for `mesh ls` (ls-command.ts):
// `mesh say <session> <text>`, `mesh status`, `mesh jump <session>`, `mesh jump --next` (the tmux
// prefix + J key) and the plain form of the eight status reads (`mesh attention`, `mesh questions`, …).
// src/main.ts loads this file for them before the CLI chunk: no zod, no protocol schemas, no fetch client,
// no TUI. Each reads only what it prints, checks only the fields it reads, and gives back `undefined`
// (src/main.ts then runs the full command, as before) for anything it does not handle: --help, a missing
// or odd daemon.json, flags and forms other than the plain one. A reply that fails the lean check after
// the call goes through the full schema instead (the call is not made again). Output, exit codes and
// error texts are the full commands'; the shared parts (`sayText`, `printStatus`, `jumpTo`, `printRead`)
// are used by both. One known difference, as for `mesh ls`: the lean path reads only the daemon.json
// fields it needs (port, key, the status settings), so a hand-edited daemon.json with another field the
// schema rejects does not stop it, while the full command exits with the schema error. test/rl61-lean.test.ts, test/startup-wp2.test.ts and scripts/startup-smoke.mjs hold the line.

import { findSession } from "../core/session-state.ts";
import { markSeenFile } from "../core/seen.ts";
import { remoteControlWanted } from "../claude/remote-control.ts";
import type { DaemonConfig, Session, UpdateCheckOffReason } from "../protocol/index.ts";
import { compareSemver } from "../protocol/semver.ts";
import { usageText } from "../protocol/usage.ts";
import type { CliEnv } from "./cli-env.ts";
import type { DaemonStatus } from "./client.ts";
import { daemonCall, type DaemonAddress } from "./daemon-call.ts";
import { attentionOf, printRead, READ_TIMEOUT_MS, readFailure, SPECS, specOf } from "./daemon-read.ts";
import { jump, type AttachDeps } from "./jump-pane.ts";
import { jumpNext } from "./jump-next.ts";
import { addressOf, fieldsPass, isBoolean, isInt, isNumber, isRepo, isString, isStringArray, LEAN_ENUMS, leanSessionList, oneOf, rawDaemonConfig, type FieldChecks } from "./lean-checks.ts";

/** The commands with a lean path (src/main.ts keeps its own copy of this list; test_RL61_lean_* compares them). */
export const LEAN_COMMANDS: readonly string[] = ["say", "status", "jump", ...SPECS.flatMap((s) => [s.command ?? s.name, ...(s.alias !== undefined ? [s.alias] : [])])];

const isHelp = (x: string) => x === "--help" || x === "-h";

// ---------- mesh say ----------

/** What `mesh say` prints for the state of the message it sent. */
export function sayText(state: string): string {
  return state === "delivered" ? "Delivered." : "Queued; mesh delivers it as soon as the session can take it.";
}

/** Every field of Message (SayResponse's `message`), as the schema checks it: the reply is small, so all of it is checked. */
export const MESSAGE_FIELDS: FieldChecks = {
  id: [true, isInt],
  sid: [true, isString],
  text: [true, isString],
  state: [true, oneOf(LEAN_ENUMS.messageState)],
  method: [false, isString],
  createdAt: [true, isNumber],
  deliveredAt: [false, isNumber],
  error: [false, isString],
  hubId: [false, isInt],
  hub: [false, isString],
};

/** The state of the message of a `POST /local/say` reply when the reply is what SayResponse accepts; else undefined. */
export function leanSayState(raw: unknown): string | undefined {
  if (typeof raw !== "object" || raw === null || !isString((raw as { sid?: unknown }).sid)) return undefined;
  const m = (raw as { message?: unknown }).message;
  return fieldsPass(m, MESSAGE_FIELDS) ? ((m as { state: string }).state) : undefined;
}

async function say(c: CliEnv, args: string[], daemon: DaemonAddress): Promise<number | undefined> {
  const [target, ...words] = args;
  // The usage error and a session on another machine (`<machine>/<session>`, the hub) are the full command's.
  if (!target || words.length === 0 || target.includes("/")) return undefined;
  const raw = await daemonCall(daemon, "POST", "/local/say", { target, text: words.join(" ") });
  const state = leanSayState(raw) ?? (await import("../protocol/session.ts")).SayResponse.parse(raw).message.state;
  c.io.out(sayText(state));
  return 0;
}

// ---------- mesh status ----------

/** The daemon.json settings `mesh status` prints. */
export type StatusConfig = Pick<DaemonConfig, "remoteStop" | "teamOffers" | "updateCheck" | "tuiTmux" | "claudeRemoteControl">;

/** Their defaults in DaemonConfig (test_RL61_lean_status_defaults_are_the_schema_defaults checks them). */
export const STATUS_CONFIG_DEFAULTS: StatusConfig = { remoteStop: false, teamOffers: false, updateCheck: true, tuiTmux: true, claudeRemoteControl: true };

/** The settings of a daemon.json object as DaemonConfig gives them; undefined when one is there and not a boolean. */
export function leanStatusConfig(raw: Record<string, unknown>): StatusConfig | undefined {
  const out = { ...STATUS_CONFIG_DEFAULTS };
  for (const k of Object.keys(STATUS_CONFIG_DEFAULTS) as (keyof StatusConfig)[]) {
    const v = raw[k];
    if (v === undefined) continue;
    if (!isBoolean(v)) return undefined;
    out[k] = v as boolean;
  }
  return out;
}

/** `mesh status`: why the daemon makes no release checks. */
const UPDATE_OFF_TEXT: Record<UpdateCheckOffReason, string> = {
  config: "mesh setup --update-check on",
  env: "MESH_UPDATE_CHECK=off in the daemon's environment",
  checkout: "the daemon runs from a source checkout",
  version: "the daemon's version is not a release version",
};

/** What `mesh status` prints for the daemon's status and the daemon.json settings (none: no readable daemon.json). */
export function printStatus(c: Pick<CliEnv, "io" | "env" | "version">, st: DaemonStatus, cfg: StatusConfig | undefined): void {
  const mode = st.mode === "solo" ? `Solo (local hub ${st.hubUrl ?? ""})` : st.mode === "team" ? `team hub ${st.hubUrl ?? ""}` : "no hub";
  c.io.out(`daemon on ${st.host}: ${mode}${st.user ? ` as ${st.user}` : ""}`);
  if (st.hub === "offline") c.io.out(`hub offline${st.offlineSince ? ` since ${new Date(st.offlineSince).toISOString().slice(11, 16)} UTC` : ""}: working locally; ${st.outbox} event(s) and ${st.queued ?? 0} call(s) are sent when it is back`);
  else if (st.hub === "auth-failed") c.io.out("the hub refused our login; run: mesh login");
  else if (st.outbox || st.queued) c.io.out(`${st.outbox} event(s) and ${st.queued ?? 0} call(s) waiting to sync`);
  // The account's plan usage, from the Claude Code status line (mesh setup --statusline).
  const usage = usageText(st.usage, Date.now());
  if (usage) c.io.out(`usage: ${usage} (as of ${new Date(st.usage?.at ?? 0).toISOString().slice(11, 16)} UTC)`);
  // RL-24: the fleet pause of the hub's last sync reply.
  const p = st.fleetPaused;
  if (p) c.io.out(`fleet paused since ${new Date(p.since).toISOString().slice(11, 16)} UTC by @${p.by}${p.via ? ` via ${p.via}` : ""}: ${p.reason} (no pulses or headless offers; running work goes on)`);
  // RL-33: a known release (the daemon's view; held while a team hub is older).
  const u = st.update;
  if (u?.target !== undefined && compareSemver(u.target, c.version) === 1) c.io.out(`update: mesh ${u.target} is available; run: mesh upgrade`);
  else if (u?.held !== undefined && compareSemver(u.latest, c.version) === 1) c.io.out(`update: mesh ${u.latest} waits for your hub (${u.hubVersion ?? "version unknown"}) to be upgraded`);
  // RL-26: the owner's consent settings (mesh setup --remote-stop, --team-offers).
  let off = st.updateOff;
  if (cfg) {
    c.io.out(`remote stops: ${cfg.remoteStop ? "on" : "off"} · team offers: ${cfg.teamOffers ? "on" : "off"}`);
    if (cfg.updateCheck === false) off ??= "config";
    // RL-56: say so only when the TUI does not start tmux.
    if (cfg.tuiTmux === false) c.io.out("tui tmux: off (mesh setup --tui-tmux on)");
    else if (c.env.MESH_TMUX === "off") c.io.out("tui tmux: off (MESH_TMUX=off in this environment)");
    // RL-57 D7: say so only when new sessions do not get Remote Control.
    if (cfg.claudeRemoteControl === false) c.io.out("remote control: off (mesh setup --remote-control on)");
    else if (!remoteControlWanted({ config: cfg, env: c.env })) c.io.out("remote control: off (MESH_REMOTE_CONTROL=off in this environment)");
  }
  // RL-33: the daemon's own reason (MESH_UPDATE_CHECK=off is in its environment, not ours).
  if (off) c.io.out(`update checks: off (${UPDATE_OFF_TEXT[off]})`);
}

async function status(c: CliEnv, daemon: DaemonAddress, raw: Record<string, unknown>): Promise<number | undefined> {
  const cfg = leanStatusConfig(raw);
  if (!cfg) return undefined;
  // As DaemonClient.status(): the reply as it is (the full command does not check it either).
  printStatus(c, (await daemonCall(daemon, "GET", "/local/status")) as DaemonStatus, cfg);
  return 0;
}

// ---------- mesh jump ----------

/** Every Session field `mesh jump` and `mesh jump --next` read (findSession, jump, the waiting order, the texts), as the schema checks it. */
export const JUMP_FIELDS: FieldChecks = {
  sid: [true, isString],
  claudeSessionIds: [true, isStringArray],
  cwd: [true, isString],
  kind: [true, oneOf(LEAN_ENUMS.kind)],
  state: [true, oneOf(LEAN_ENUMS.state)],
  lastEventAt: [true, isNumber],
  name: [false, isString],
  repo: [false, isRepo],
  bgId: [false, isString],
  pane: [false, isString],
  tmuxSocket: [false, isString],
  pid: [false, isInt],
  needs: [false, oneOf(LEAN_ENUMS.needs)],
  lastMessage: [false, isString],
  launching: [false, isBoolean],
  suspended: [false, isBoolean],
  role: [false, oneOf(LEAN_ENUMS.role)],
  stateSince: [false, isNumber],
  stateAt: [false, isNumber],
  lastStopAt: [false, isNumber],
};

/** The sessions of a `GET /local/sessions` reply: the lean check, else the full schema (which throws as DaemonClient.sessions() does). */
export async function jumpSessions(raw: unknown): Promise<Session[]> {
  return leanSessionList(raw, JUMP_FIELDS)?.sessions ?? (await import("../protocol/session.ts")).SessionsResponse.parse(raw).sessions;
}

/** `mesh jump <target>` once the sessions are read. */
export async function jumpTo(c: CliEnv, sessions: Session[], target: string, attach?: AttachDeps): Promise<number> {
  const s = findSession(sessions, target);
  if (!s) {
    c.io.err(`no live session matches "${target}"`);
    return 1;
  }
  const r = await jump(s, c.env, undefined, undefined, undefined, attach);
  if (r.message) (r.ok ? c.io.out : c.io.err)(r.message);
  // RL-59 T2: a session you jumped to is seen (its ✓ in the TUI goes).
  if (r.ok && r.seen !== false && c.paths.stateDir) {
    try {
      markSeenFile(c.paths.stateDir, [s.sid], Date.now(), process.pid);
    } catch {
      // the state folder cannot be written: the jump still happened
    }
  }
  return r.ok ? 0 : 1;
}

async function jumpCommand(c: CliEnv, args: string[], daemon: DaemonAddress): Promise<number | undefined> {
  if (args.includes("--next")) {
    // As DaemonClient: the sessions with the default wait, the attention list with the read wait.
    return jumpNext(c, args, {
      sessions: async () => jumpSessions(await daemonCall(daemon, "GET", "/local/sessions")),
      attention: async () => attentionOf((await daemonCall(daemon, "GET", "/local/read/attention?format=json", undefined, READ_TIMEOUT_MS)) as { offline?: unknown; json?: unknown }),
    });
  }
  const [target] = args;
  if (!target) return undefined;
  return jumpTo(c, await jumpSessions(await daemonCall(daemon, "GET", "/local/sessions")), target);
}

// ---------- the status reads ----------

async function read(c: CliEnv, name: string, args: string[], daemon: DaemonAddress): Promise<number | undefined> {
  // Flags, a pulse, --json and the snooze verbs are the full command's (it checks them first).
  const view = specOf(name)?.name;
  if (args.length > 0 || view === undefined) return undefined;
  let reply: unknown;
  try {
    reply = await daemonCall(daemon, "GET", `/local/read/${encodeURIComponent(view)}`, undefined, c.daemonReadTimeoutMs ?? READ_TIMEOUT_MS);
  } catch (e) {
    c.io.err(readFailure(e));
    return 1;
  }
  // As the full command: the reply as it is.
  const r = reply as { offline?: unknown; text?: unknown };
  return printRead(c.io, view, r, () => r.text as string);
}

// ---------- the entry ----------

/**
 * Run `mesh <name> ...args` on its lean path: the exit code, or undefined when the full command is to
 * run instead (nothing was sent then). Errors of the daemon call throw, as in the full command.
 */
export async function runLean(name: string, args: string[], c: CliEnv): Promise<number | undefined> {
  if (!LEAN_COMMANDS.includes(name) || args.some(isHelp)) return undefined;
  // daemon.json: only the port and key (and, for status, the settings it prints) are read; a file without
  // them, or that is not there, goes to the full command, whose loadConfig says why.
  const raw = rawDaemonConfig(c.paths);
  const daemon = addressOf(raw);
  if (!raw || !daemon) return undefined;
  if (name === "say") return say(c, args, daemon);
  if (name === "status") return status(c, daemon, raw);
  if (name === "jump") return jumpCommand(c, args, daemon);
  return read(c, name, args, daemon);
}
