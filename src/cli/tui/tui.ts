// The `mesh` terminal UI: a live list of your Claude sessions with jump and say (plan §9).
// Plain ANSI in raw mode; it never shows transcripts.

import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { attachCommand, remoteControlWanted } from "../../claude/index.ts";
import { jumpToPane, serverFromEnv, type Runner } from "../../mux/index.ts";
import { HOOKS_VERSION, parseLabels, type InstalledClaude, type RestartRefusal, type RunFile, type DebriefSummary, type DecidedView, type FleetView, type OfferView, type PulseList, type Session, type SessionsResponse } from "../../protocol/index.ts";
import { DaemonHttpError, DaemonTimeout, updateCheckOffReason, type AideNotes, type AideProposal, type AideTurn, type AideView, type DaemonClient, type DaemonStatus, type EventsHandle, type EventsOptions, type EventsState } from "../client.ts";
import { SeenStore, unreadSids } from "../../core/seen.ts";
import { NOTHING_WAITS, waiting, type ForYouInput, type WaitingEntry } from "../../core/waiting.ts";
import type { Invalidation, LocalEvent } from "../../protocol/local-events.ts";
import { BEL, BellWatch } from "./bell.ts";
import { LoginCancelled } from "../login.ts";
import { listFolders, startFolderSession } from "../new-session.ts";
import { refusalText, restartRefusal, restartSession } from "../restart.ts";
import { selfArgv } from "../reexec.ts";
import { DEFAULT_COLUMNS, openPicker, pickerColumns, pickerKey, type ColumnKey, type Picker } from "./columns.ts";
import { createKeyQueue, createKeyReader, isPaste, PASTE_OFF, PASTE_ON, pasteText } from "./keys.ts";
import { isMouse, MOUSE_OFF, MOUSE_ON, parseMouse, type MouseEvent } from "./mouse.ts";
import { renderKeys, renderSettings } from "./overlays.ts";
import { AIDE_TYPING_HINTS, AideLineTurns, aideLineState, renderAideLine, renderAidePrompt } from "./aideline.ts";
import { ActivityPoller, composeLayout, drawnLayout, nextLayout, PreviewPoller, previewVersion, type ForYouRow } from "./layouts.ts";
import { Screen, statsEnabled, visibleWidth, type Region } from "./screen.ts";
import { DEFAULT_SETTINGS, settingsKey, type Layout, type SavedSetting, type SettingsPanel, type TuiSettings } from "./settings.ts";
import { createTheme } from "./theme.ts";
import {
  age,
  AIDE_NOTICE,
  claudeNotice,
  aideHeaderPart,
  aideLayout,
  cleanLine,
  confirmFits,
  confirmTooLongText,
  firstFolderRow,
  followAide,
  groupOf,
  hubHost,
  hubOrigin,
  instructionConfirmText,
  isAide,
  panelHeader,
  labelsLine,
  loginCase,
  loginNotice,
  MACHINES_FOOTER,
  newPanelRows,
  noticeCase,
  ordered,
  orderedProposals,
  outdatedCount,
  pendingInstructions,
  promptLine,
  proposalConfirmLines,
  proposalOutcome,
  proposalPages,
  proposedNotice,
  READ_TO_THE_END,
  findFilter,
  renderGoals,
  renderLoading,
  renderMachines,
  renderNewSession,
  renderOffers,
  renderPicker,
  renderPulses,
  renderWatch,
  PULSES_FOOTER,
  updateNotice,
  useColor,
  watchRoom,
  whoOf,
  type GoalRow,
  type LoginCase,
  type LoginInput,
  type NewPanelState,
  type NoticeCase,
  type NoticeInput,
  type WatchState,
} from "./render.ts";

// RL-58 WP1: bracketed paste on with the alternate screen, so a paste reaches a prompt as one key.
const ALT_ON = `\x1b[?1049h\x1b[?25l${PASTE_ON}`;
const ALT_OFF = `${PASTE_OFF}\x1b[?25h\x1b[?1049l`;

export interface JumpResult {
  ok: boolean;
  message: string;
}

/** RL-39: the confirm line of `x` and the question of `mesh kill`. */
export function killConfirmText(s: Session, now: number): string {
  const id = s.claudeSessionIds.at(-1);
  const resume = id ? ` Its conversation stays: claude --resume ${id}.` : "";
  // RL-39 r1 M4: a step it holds pauses on the hub once it ends.
  const step = s.step ? ` It holds step ${s.step}, which pauses.` : "";
  return `Kill ${whoOf(s)} (pid ${s.pid ?? "?"}, suspended, last active ${age(now - s.lastEventAt)} ago)?${step}${resume} y kill · any other key cancels`;
}

/** RL-37: why a suspended session can't be jumped to. */
export function suspendedText(s: Session): string {
  const where = s.pane ? `pane ${s.pane}, which shows another program now` : "its shell";
  return `this session is suspended (Ctrl+Z) in ${where}; leave that program and run fg there (pid ${s.pid ?? "?"})`;
}

/**
 * Bring a session to the front: switch tmux to its pane, or attach a background session. `runner`:
 * the tmux runner (tests; RL-49 REQ-TS-6).
 */
export async function jump(s: Session, env: Record<string, string | undefined>, beforeAttach?: () => void, afterAttach?: () => void, runner?: Runner): Promise<JumpResult> {
  if (s.kind === "background" && s.bgId) {
    beforeAttach?.();
    const [cmd, ...args] = attachCommand(s.bgId);
    // RL-58 F1 S3: a failed attach (an exit code, or no claude) is a failure, not "back from".
    const code = await new Promise<number | string>((resolve) => {
      const child = spawn(cmd as string, args, { stdio: "inherit" });
      child.on("close", (c, sig) => resolve(c ?? sig ?? 1));
      child.on("error", (e) => resolve(e.message));
    });
    afterAttach?.();
    if (code !== 0) return { ok: false, message: `${[cmd, ...args].join(" ")} failed (${typeof code === "number" ? `exit ${code}` : code})` };
    return { ok: true, message: `back from ${s.bgId}` };
  }
  // RL-37: the pane of a suspended session shows the program in the shell's foreground now.
  if (s.suspended && s.state !== "ended") return { ok: false, message: suspendedText(s) };
  if (!s.pane) return { ok: false, message: "this session isn't in tmux; switch to its terminal yourself" };
  const mine = serverFromEnv(env.TMUX);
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

/** The hub's state for the TUI header: Solo, offline (working locally), or nothing when all is well. */
export function hubLabel(st: DaemonStatus): string {
  if (st.mode === "solo") return " · solo (local hub)";
  if (st.hub === "offline") {
    const since = st.offlineSince ? ` since ${new Date(st.offlineSince).toISOString().slice(11, 16)} UTC` : "";
    const queued = (st.queued ?? 0) + st.outbox;
    return ` · hub offline${since}, working locally${queued ? ` (${queued} waiting)` : ""}`;
  }
  if (st.hub === "auth-failed") return " · hub login expired (mesh login)";
  return "";
}

/** RL-33: what an upgrade run from the TUI reports (the part of `UpgradeResult` the TUI reads). */
export interface TuiUpgradeResult {
  code: number;
  message: string;
  to?: string | undefined;
  installed?: boolean | undefined;
}

/** RL-33: the upgrade and re-execute functions `runTui` takes, so tests can pass fakes. */
export interface TuiOptions {
  header: string;
  env: Record<string, string | undefined>;
  /** This terminal UI's own mesh version (no notice without it). */
  version?: string | undefined;
  /** How this mesh is installed: `label` (the notice's kind name) and `text` (the refusal) when it does not upgrade itself. */
  install?: { selfUpgrades: boolean; label?: string | undefined; text?: string | undefined } | undefined;
  /** `install` and `restartOnly` of src/cli/upgrade.ts; they print to the normal screen. */
  upgrade?: { install(): Promise<TuiUpgradeResult>; restartOnly(): Promise<TuiUpgradeResult> } | undefined;
  /** Replace this process with `argv` (src/cli/reexec.ts); resolves with a child's exit code when it cannot. */
  reexec?: ((argv: readonly string[], env: Record<string, string | undefined>) => Promise<number>) | undefined;
  /** This process's own command line, for `reexec`. */
  argv?: readonly string[] | undefined;
  /**
   * Log in to `hub` with a normal terminal (`loginAndSave` of src/cli/login.ts); resolves the user.
   * `cancel` aborts on Ctrl+C; a cancelled login rejects (with `LoginCancelled`) and saves nothing.
   */
  login?: ((hub: string, cancel: AbortController) => Promise<{ user: string }>) | undefined;
  /** The columns of the session list (`--columns`, else the saved choice, else the defaults). */
  columns?: readonly ColumnKey[] | undefined;
  /** Save the columns the `c` picker chose (~/.config/mesh/tui.json). */
  saveColumns?: ((keys: readonly ColumnKey[]) => void) | undefined;
  /** The home folder, shown as `~` in the DIR column. */
  home?: string | undefined;
  /** RL-56 F1: a notice shown as the first status line (set by the `tui` command). */
  initialStatus?: string | undefined;
  /** RL-56 F2: the root folder of the N picker; default process.cwd(). */
  cwd?: string | undefined;
  /** RL-56 F2: starts a new Claude session (src/cli/new-session.ts); tests inject a fake. */
  startFolder?: typeof startFolderSession | undefined;
  /** RL-56 F2: the tmux runner of the N start, its switch and its `mesh` session check (tests). */
  runner?: Runner | undefined;
  /** RL-57: restarts a session on the installed Claude (src/cli/restart.ts); tests inject a fake. */
  restart?: typeof restartSession | undefined;
  /**
   * RL-57 D7/D8: Remote Control is wanted (daemon config `claudeRemoteControl` and MESH_REMOTE_CONTROL,
   * resolved by the `tui` command); default `remoteControlWanted({ env })`, read when U restarts.
   */
  remoteControl?: boolean | undefined;
  /** RL-57 review r2 M1: the state folder, where `mesh run` keeps a step's settings (`restartSession`'s `stateDir`). */
  stateDir?: string | undefined;
  /**
   * RL-58 WP1: the one-time hint about a slow tmux `escape-time` (`escapeTimeHint` of keys.ts, set by the
   * `tui` command); shown on the status line when it is free, then marked shown.
   */
  escapeHint?: (() => Promise<{ text: string; markShown(): void } | undefined>) | undefined;
  /** RL-58 T1: the saved settings (tui.json); `columns` above wins over `settings.columns`. */
  settings?: Partial<TuiSettings> | undefined;
  /** RL-58 T1: save a setting the `c` panel changed (tui.json, other keys kept). */
  saveSettings?: ((s: SavedSetting) => void) | undefined;
  /** RL-58 T1: the layout of this run (`--layout`, MESH_TUI_LAYOUT, else the saved one). */
  layout?: Layout | undefined;
  /**
   * RL-58 T2 hook for T3: called once at start with the setter of the FOR YOU items (stable keys). `i`
   * walks them after the sessions that need you; with bell `for-you` a new key rings.
   */
  forYou?: ((set: (items: ForYouInput[]) => void) => void) | undefined;
  /** RL-58 T2: options of the daemon's event stream (tests); `false`: poll only. */
  events?: EventsOptions | false | undefined;
}

/** RL-58 T2: with the event stream open, the sessions are re-listed this often as a safety net. */
export const SAFETY_POLL_MS = 30_000;

/** RL-57: the installed Claude Code the daemon status reports (`claude`, missing from older daemons). */
type ClaudeStatus = { claude?: { version: string; remoteControl: boolean; checkedAt?: number | undefined } | undefined };

/** RL-57 §4.2: the installed Claude of a daemon status, as `restartSession` takes it. */
export function installedOf(st: DaemonStatus | undefined, now = Date.now()): InstalledClaude | undefined {
  const c = (st as (DaemonStatus & ClaudeStatus) | undefined)?.claude;
  if (!c || typeof c.version !== "string") return undefined;
  return { version: c.version, remoteControl: c.remoteControl === true, checkedAt: c.checkedAt ?? now };
}

/**
 * RL-57 REQ-R-16 (plan §4.2, D5): why U refuses a session row without asking, from the record alone
 * (the pane checks, draft and dialog, come in `restartSession`, which reads the session afresh).
 * `installed`: the installed Claude's version; `current` needs it and a known running version.
 * `aideSid`: the live aide's sid when the daemon names it.
 */
export function upgradeRefusal(s: Session, aideSid?: string, installed?: string): RestartRefusal | undefined {
  // The same rule as `mesh restart` and the fresh read in restartSession (review r1 N3): U never asks
  // y/n for a row the restart would then refuse on the record alone.
  return restartRefusal(s, { aide: aideSid !== undefined ? [aideSid] : undefined, installed });
}

/** RL-57 REQ-R-16: the U confirm line (plan D6). */
export function upgradeConfirmText(s: Session, installed: string | undefined): string {
  return `restart ${whoOf(s)} on Claude ${installed ?? "(the installed version)"}? y/n`;
}

/**
 * After a login, the longest "logging in…" stands in for the daemon's answer. The daemon re-reads
 * credentials.json on every status call, so the first status asked after the login normally settles it.
 */
export const LOGIN_PENDING_MS = 5_000;

/** The status line when the daemon still reports no login after the login (L3). */
export const LOGIN_NOT_PICKED_UP = "the daemon has not picked up the login; see mesh status";

const OLD_DAEMON = "this daemon is older than 0.1.51; restart it with: mesh upgrade --restart";

/** RL-45 REQ-TU-2: the status texts of `t` and `T`. */
export const AIDE_OFF_TEXT = "the aide is off; turn it on: mesh setup --aide on";
export const NO_AIDE_TEXT = "this daemon has no aide";
export const OLD_AIDE_DAEMON = "this daemon is older than the aide session; restart it: mesh upgrade --restart";
/** RL-45 REQ-TU-2: the longest question the `t` prompt takes, in characters. */
export const ASK_MAX = 4000;
/** RL-45 REQ-TU-4: how long the `aide answered (T)` notice stays. */
export const AIDE_NOTICE_MS = 10_000;

/** RL-46 REQ-TP-3: how often an open proposal confirm renews its hold (the hold lasts 60 s). */
export const PROPOSAL_HOLD_RENEW_MS = 20_000;

/** RL-45 REQ-TU-6: a copy of the reply with `role: "aide"` on each live session whose sid is in `aide` (RL-44). */
export function withAideRole(r: SessionsResponse): SessionsResponse {
  const sids = (r as { aide?: unknown }).aide;
  if (!Array.isArray(sids) || sids.length === 0) return r;
  return { ...r, sessions: r.sessions.map((s) => (s.state !== "ended" && !isAide(s) && sids.includes(s.sid) ? ({ ...s, role: "aide" } as Session) : s)) };
}

/** RL-45 REQ-TU-2: the status line for a refused ask. */
export function aideAskError(e: unknown): string {
  if (e instanceof DaemonHttpError) {
    if (e.body.code === "aide-off") return AIDE_OFF_TEXT;
    if (e.status === 404 && e.body.code === undefined) return OLD_AIDE_DAEMON;
  }
  return daemonErrorText(e);
}

/** REQ-TU-7 (RL-45-diff-tui r1 N2): an error text from the daemon, cleaned, as one line. */
export function daemonErrorText(e: unknown): string {
  return cleanLine(e instanceof Error ? e.message : String(e));
}

/* eslint-disable no-control-regex -- the ask prompt drops terminal controls on purpose */
const KEY_SEQ = /^\x1b(?:\[|O)[0-9;?]*[ -/]*[@-~]$/;
const PROMPT_DROP = /[\x00-\x1f\x7f-\x9f]/g;
/* eslint-enable no-control-regex */

/** RL-45 REQ-TU-2: what a typed or pasted chunk adds to the ask prompt: no control character; a tab is a space. */
export function askChunk(chunk: string): string {
  if (KEY_SEQ.test(chunk)) return "";
  return chunk.replace(/\t/g, " ").replace(PROMPT_DROP, "");
}

/** RL-33: the status text for a 409 from `POST /local/update-check`, by its reason. */
export function updateCheckOffText(reason: string): string {
  switch (reason) {
    case "config":
      return "update checks are off (mesh setup --update-check on)";
    case "env":
      return "update checks are off (MESH_UPDATE_CHECK=off)";
    case "checkout":
      return "a source checkout is not checked for updates";
    default:
      return "update checks are off";
  }
}

/** RL-33: the first status line of a TUI that an upgrade re-executed. */
export function upgradedLine(version: string, oldHooks: number | undefined): string {
  const n = oldHooks ?? 0;
  return n > 0 ? `Upgraded to mesh ${version}. ${n} open session${n === 1 ? "" : "s"} keep${n === 1 ? "s" : ""} their old hooks until you restart them.` : `Upgraded to mesh ${version}.`;
}

export async function runTui(client: DaemonClient, opts: TuiOptions): Promise<number> {
  const out = process.stdout;
  const input = process.stdin;
  if (!input.isTTY || !out.isTTY) throw new Error("the mesh TUI needs a terminal; use `mesh ls` instead");
  const color = useColor(opts.env);
  // RL-33: set by the upgrade for the re-executed TUI; read once and removed so no child sees it.
  const upgradedFrom = opts.env.MESH_UPGRADED_FROM;
  delete opts.env.MESH_UPGRADED_FROM;
  delete process.env.MESH_UPGRADED_FROM;
  let upgradedPending = upgradedFrom !== undefined && opts.version !== undefined;

  let data: SessionsResponse = { sessions: [], messages: [] };
  let selected: string | undefined;
  /** RL-55 REQ-FU-8: the cursor is on the `AIDE` row (after a move or the first-row default), so it follows a restart. */
  let onAide = false;
  let status: string | undefined = upgradedPending ? upgradedLine(opts.version as string, undefined) : opts.initialStatus;
  /** RL-33: the daemon's last status (version, update) and the open Ctrl+R confirm line. */
  let daemonStatus: DaemonStatus | undefined;
  let confirm:
    | { kind: "install" | "restart"; text: string }
    | { kind: "kill" | "upgrade"; text: string; sid: string; who: string }
    | { kind: "instruction"; text: string; id: number }
    | undefined;
  /** RL-57: the session U restarts now (one at a time). */
  let restarting: string | undefined;
  let upgrading = false;
  /** The `l` login runs on the normal screen; `loginPending`: it succeeded, the daemon has not said so yet. */
  let loggingIn = false;
  let loginPending: { hub: string; at: number; until: number } | undefined;
  let prompt: { kind: "say" | "labels" | "aide" | "find"; label: string; value: string; target: string } | undefined;
  let paused = false;
  /** The columns of the list, and the `c` picker while it is open. */
  let columns: readonly ColumnKey[] | undefined = opts.columns;
  let picker: Picker | undefined;
  let goals: GoalRow[] | undefined;
  /** MM-1: the My machines panel (`m`) is open; `fleet` is its data, refreshed every 5 s. */
  let machines = false;
  let fleet: FleetView | undefined;
  let fleetTimer: NodeJS.Timeout | undefined;
  /** MM-3: steps offered to this machine (refreshed every 5 s; the header badge), and the `o` panel. */
  let offers: OfferView[] = [];
  /** RL-4: the caller's debriefs and debrief decisions (empty when the hub cannot be asked). */
  let debriefs: DebriefSummary[] = [];
  let decided: DecidedView[] = [];
  let offersOpen = false;
  /** RL-3: the pulses panel (`p`) is open; `pulseList` is its data, refreshed every 10 s. */
  let pulsesOpen = false;
  let pulseList: PulseList | undefined;
  let pulsesTimer: NodeJS.Timeout | undefined;
  /** An offer's step id, a debrief's step id, or `decided:<step>:<fp>`. */
  let selectedOffer: string | undefined;
  const panelIds = (): string[] => [...offers.map((o) => o.step), ...debriefs.map((d) => d.step), ...decided.map((e) => `decided:${e.step}:${e.fp}`)];
  /** RL-54: the watch view of a headless run (read-only), and its poll timer. */
  let watch: WatchState | undefined;
  let watchTimer: NodeJS.Timeout | undefined;
  let stopped = false;
  let hubTag = "";
  let ticks = 0;
  /** RL-45: the last `GET /local/aide` reply (undefined: none, or the read failed); `aideMissing`: the daemon has no such route. */
  let aide: AideView | undefined;
  let aideMissing = false;
  /** RL-45-diff-tui r1 N3: the daemon has `GET /local/aide` but not its turns route (RL-44). */
  let aideTurnsMissing = false;
  /** RL-45 REQ-TU-4: `lastTurn` of the last reply (`id:state`); null until the first reply (the baseline). */
  let aideBase: string | null = null;
  let aideNoticeUntil = 0;
  /** RL-45 REQ-TU-3: the `T` panel, its data, its cursor (0: the top line) and scroll (lines above the end). */
  let aideOpen = false;
  let aideTurnList: AideTurn[] = [];
  let aideNotes: AideNotes | undefined;
  let aideCursor = 0;
  let aideScroll = 0;
  let aideMaxScroll = 0;
  let aideTimer: NodeJS.Timeout | undefined;
  let aideListTimer: NodeJS.Timeout | undefined;
  /** RL-46 REQ-TP-2: the open proposals of the panel, oldest first. */
  let aideProposals: AideProposal[] = [];
  /** RL-46 REQ-TP-4: `openProposals` of the last `aide()` read (null: no read yet) and the `aide proposed` notice. */
  let proposalBase: number | null = null;
  let proposedUntil = 0;
  let proposedCount = 0;
  /** RL-46 REQ-TP-3: the open confirm line of a proposal: its page (0-based) and the timer that renews the hold. */
  let proposalConfirm: { p: AideProposal; page: number; timer: NodeJS.Timeout; busy: boolean } | undefined;
  /** RL-56 F2: the new-session panel (`N`), and a start on its way (no key but Esc, N and Ctrl+C counts). */
  let newPanel: NewPanelState | undefined;
  let starting = false;
  /** RL-58 T1: the settings, the layout of this run, the `c` panel, the `?` overlay and the `/` find. */
  let settings: TuiSettings = { ...DEFAULT_SETTINGS, ...opts.settings };
  let layout: Layout = opts.layout ?? settings.layout;
  let settingsPanel: SettingsPanel | undefined;
  /** The picker was opened from the settings panel: closing it goes back there. */
  let pickerFromSettings = false;
  let keysHelp: { top: number } | undefined;
  let find: string | undefined;
  /** RL-58 T1: the list viewport's first item and the session on each screen line (mouse). */
  let listTop = 0;
  let sidAt: (string | undefined)[] = [];
  /**
   * RL-58 T4: the aide line's turns and draft, and the Detail layout's pollers. The band and the detail panel draw
   * the FOR YOU items of `setForYou` (T2; a ForYouRow adds display fields), the cursor on one when `selected` is its key.
   */
  const aideTurns = new AideLineTurns(async (id) => (await client.aideTurn(id)).turn);
  let aideDraft = "";
  let lastAsked: string | undefined;
  const previewPoll = new PreviewPoller((sid, n) => client.preview(sid, n), () => requestDraw());
  const activityPoll = new ActivityPoller(() => client.activityFeed(), () => requestDraw());
  /** RL-58 T1: the screen layer (line diff, one write per frame, mode 2026), the theme, the stats corner. */
  const screen = new Screen(out);
  const theme = createTheme(opts.env);
  const stats = statsEnabled(opts.env);
  const mouseOn = () => settings.mouse === "on";

  const noticeInput = (): NoticeInput => ({
    version: opts.version ?? "",
    daemon: daemonStatus?.version,
    update: daemonStatus?.update,
    manual: opts.install && !opts.install.selfUpgrades ? (opts.install.label ?? "not installed by npm") : undefined,
  });
  const currentNotice = (): NoticeCase | undefined => (opts.version === undefined ? undefined : noticeCase(noticeInput()));
  const loginInput = (st: DaemonStatus): LoginInput => ({
    hub: st.hub,
    mode: st.mode,
    hubUrl: st.hubUrl,
    loginHub: st.loginHub,
    envHub: opts.env.MESH_HUB,
    pending: loginPending && Date.now() < loginPending.until ? loginPending.hub : undefined,
  });
  /** The login `l` would run: the daemon is not logged in to a hub it names (nothing while logging in). */
  const currentLogin = (): LoginCase | undefined => {
    const c = daemonStatus ? loginCase(loginInput(daemonStatus)) : undefined;
    return c?.kind === "pending" ? undefined : c;
  };

  /** RL-45: the live role session (by `role`, or the sid `GET /local/aide` names). */
  const aideSession = (): Session | undefined => data.sessions.find((s) => s.state !== "ended" && (isAide(s) || (aide?.sid !== undefined && s.sid === aide.sid)));
  /** RL-45 REQ-TU-4: `aide()` answers and the state is not `off`, or a role session is live. */
  const aideShown = (): boolean => aide !== undefined && (aide.state !== "off" || aideSession() !== undefined);

  const draw = () => {
    if (paused || stopped) return;
    // RL-58 T4: the activity feed and the preview are read only while the list shows them.
    if (watch || keysHelp || picker || settingsPanel || newPanel || aideOpen || offersOpen || pulsesOpen || machines || goals) {
      activityPoll.show(false);
      previewPoll.stop();
    }
    const width = out.columns ?? 100;
    const notice = opts.version === undefined ? undefined : updateNotice(noticeInput(), width, color);
    const login = daemonStatus ? loginNotice(loginInput(daemonStatus), width, color, opts.login !== undefined) : undefined;
    const now = Date.now();
    const aidePart = aideShown() && aide ? aideHeaderPart(aide, now) : undefined;
    // RL-46 REQ-TP-4: when both notices are due, `aide proposed` wins.
    const aideNoticeText = aideOpen ? undefined : now < proposedUntil ? proposedNotice(proposedCount) : now < aideNoticeUntil ? AIDE_NOTICE : undefined;
    const aideNotice = aideNoticeText && color ? `\x1b[32m\x1b[1m${aideNoticeText}\x1b[0m` : aideNoticeText;
    const extra = { notice, login, aideNotice, confirm: confirm?.text };
    // REQ-TU-4: the aide part is dim when 0 on every panel (RL-45-diff-tui r1 N5).
    const header = panelHeader(opts.header + hubTag, aidePart, color);
    // RL-45 REQ-TU-2: a prompt opened on a panel takes the panel's last line.
    const write = (lines: string[]) => {
      if (prompt && lines.length) lines[lines.length - 1] = promptLine(prompt.label, prompt.value, width);
      paintLines(lines, t0);
    };
    const t0 = performance.now();
    const height = out.rows ?? 30;
    if (watch) return paintLines(renderWatch(watch, { width, height, header: opts.header + hubTag, now: Date.now(), status }), t0);
    if (keysHelp) return paintLines(renderKeys({ width, height, header: opts.header + hubTag, color, theme, status, top: keysHelp.top }), t0);
    if (picker) return paintLines(renderPicker(picker, { width, height, header: opts.header + hubTag, color, status }), t0);
    if (settingsPanel) {
      const layoutNote = layout === settings.layout ? undefined : `now ${layout} for this run (w), saved ${settings.layout} · ⏎ on Layout saves ${layout}`;
      return paintLines(renderSettings(settingsPanel, { ...settings, layout, columns: columns ?? settings.columns }, { width, height, header: opts.header + hubTag, color, theme, status, layoutNote }), t0);
    }
    if (newPanel) {
      return write(renderNewSession(newPanel, { width, height: out.rows ?? 30, header, color, home: opts.home ?? opts.env.HOME, status, ...extra }));
    }
    if (aideOpen) {
      aideCursor = Math.min(aideCursor, pendingInstructions(aideNotes).length + aideProposals.length);
      const r = aideLayout({
        width,
        height: out.rows ?? 30,
        header: opts.header + hubTag,
        headerAide: aidePart,
        now,
        color,
        aide,
        turns: aideTurnList,
        notes: aideNotes,
        cursor: aideCursor,
        scroll: aideScroll,
        status,
        ...extra,
        confirmId: confirm?.kind === "instruction" ? confirm.id : undefined,
        proposals: aideProposals,
        proposalConfirm: proposalConfirm ? proposalConfirmLines(proposalConfirm.p, proposalConfirm.page, width, out.rows ?? 30, now) : undefined,
      });
      aideMaxScroll = r.maxScroll;
      aideScroll = Math.min(aideScroll, r.maxScroll);
      return write(r.lines);
    }
    if (offersOpen) {
      const ids = panelIds();
      if (selectedOffer === undefined || !ids.includes(selectedOffer)) selectedOffer = ids[0];
      return write(renderOffers(offers, { width: out.columns ?? 100, height: out.rows ?? 30, header, now, selected: selectedOffer, status, debriefs, decided, ...extra }));
    }
    if (pulsesOpen) {
      const v = { width: out.columns ?? 100, height: out.rows ?? 30, header, now, status, ...extra };
      return write(pulseList ? renderPulses(pulseList.pulses, pulseList.goals, v) : renderLoading("PULSES", PULSES_FOOTER, v));
    }
    if (machines) {
      const v = { width: out.columns ?? 100, height: out.rows ?? 30, header, status, ...extra };
      return write(fleet ? renderMachines(fleet, v) : renderLoading("MY MACHINES", MACHINES_FOOTER, v));
    }
    if (goals) {
      return write(renderGoals(goals, { width: out.columns ?? 100, height: out.rows ?? 30, header, status, ...extra }));
    }
    const list = visibleOrder();
    selected = followAide(list, selected, onAide);
    // RL-58 T1: a find that shows nothing keeps the cursor for when it is cleared.
    if (list.length > 0 && !list.some((s) => s.sid === selected)) {
      selected = list[0]?.sid;
      onAide = list[0] !== undefined && groupOf(list[0]) === "AIDE";
    }
    // RL-57 REQ-V-7: the older-Claude notice, on the session list only (U acts there).
    const outdatedNotice = claudeNotice(outdatedCount(data.sessions), installedOf(daemonStatus)?.version, width, color);
    // RL-58 T4: the aide line (setting `aide: line`); `t` turns it into the prompt.
    const aideLineOn = settings.aide === "line" && aide !== undefined && aideShown();
    const inLine = aideLineOn && prompt?.kind === "aide";
    const aideLine = !aide || !aideLineOn ? undefined : inLine && prompt ? renderAidePrompt(prompt.value, width, theme) : renderAideLine(aideLineState(aide, aideTurns, now), width, theme);
    const frame = composeLayout({ layout: drawnLayout(layout, width), forYou, activity: activityPoll.state, preview: previewPoll.state, installed: installedOf(daemonStatus)?.version, view: {
      sessions: data.sessions,
      messages: data.messages,
      selected,
      now: Date.now(),
      width: out.columns ?? 100,
      height: out.rows ?? 30,
      header: opts.header + hubTag,
      status,
      input: prompt && !inLine ? { label: prompt.label, value: prompt.value } : undefined,
      color,
      offers: offers.length + debriefs.length,
      loginKey: opts.login !== undefined && currentLogin() !== undefined,
      killKey: list.find((s) => s.sid === selected)?.suspended === true,
      columns,
      home: opts.home,
      aide: aidePart,
      aideKeys: aidePart !== undefined,
      ...extra,
      claudeNotice: outdatedNotice,
      upgradeKey: outdatedNotice !== undefined,
      theme,
      ctx: settings.ctx,
      ctxWindow: settings.ctxWindow,
      top: listTop,
      find,
      unread,
      aideLine,
      hints: inLine ? AIDE_TYPING_HINTS : undefined,
      aideNotice: aideLineOn && aideNoticeText === AIDE_NOTICE ? undefined : aideNotice,
    } });
    listTop = frame.top;
    sidAt = frame.sidAt;
    activityPoll.show(frame.shows.activity);
    const shown = frame.shows.preview ? data.sessions.find((s) => s.sid === selected) : undefined;
    previewPoll.show(shown?.sid, shown ? previewVersion(shown, now) : "", frame.shows.preview);
    paintFrame(frame.regions, t0);
  };

  /** RL-58 T4: paint a layout's regions; one "main" region is a frame of lines (the stats corner on line 2). */
  const paintFrame = (regions: Region[], t0: number) => {
    const main = regions.length === 1 ? regions[0] : undefined;
    if (main?.name === "main") return paintLines([...main.lines], t0);
    buildMs = performance.now() - t0;
    const head = regions.find((r) => r.name === "head");
    if (stats && head) {
      const s = screen.stats;
      const text = ` build ${buildMs.toFixed(2)} ms · paint ${s.lastMs.toFixed(2)} ms · ${s.lastBytes} B/frame · ${s.writes}/${s.frames} writes · events ${streamState === "open" ? "open" : "poll"} `;
      const line = head.lines[0] ?? "";
      const pad = (out.columns ?? 100) - visibleWidth(line) - visibleWidth(text);
      if (pad >= 0) regions = regions.map((r) => (r === head ? { ...r, lines: [`${line}${" ".repeat(pad)}${theme.dim(text)}`] } : r));
    }
    screen.paint({ regions });
  };

  /** RL-58 T1: the sessions the cursor moves through: display order, after the find. */
  const visibleOrder = (): Session[] => findFilter(ordered(data.sessions), find);

  /** RL-58 T1: paint a frame through the screen layer; with MESH_TUI_STATS=1, the stats corner on line 2. */
  let buildMs = 0;
  const paintLines = (lines: string[], t0: number) => {
    buildMs = performance.now() - t0;
    if (stats && lines.length > 1) {
      const s = screen.stats;
      const text = ` build ${buildMs.toFixed(2)} ms · paint ${s.lastMs.toFixed(2)} ms · ${s.lastBytes} B/frame · ${s.writes}/${s.frames} writes · events ${streamState === "open" ? "open" : "poll"} `;
      const width = out.columns ?? 100;
      const used = visibleWidth(lines[1] ?? "");
      const pad = width - used - visibleWidth(text);
      if (pad >= 0) lines[1] = `${lines[1] ?? ""}${" ".repeat(pad)}${theme.dim(text)}`;
    }
    screen.paint(lines);
  };

  const refresh = async (reconcile = false) => {
    try {
      data = withAideRole(reconcile ? await client.reconcile() : await client.sessions());
      afterData(true);
      // Every 5 s; every second while a login waits for the daemon to report it.
      if (ticks++ % 5 === 0 || loginPending) {
        const asked = Date.now();
        applyStatus(await client.status(), asked);
      }
      if (status?.startsWith("daemon")) status = undefined;
    } catch (e) {
      status = `daemon: ${e instanceof Error ? e.message : String(e)}`;
    }
    draw();
  };

  /**
   * A daemon status: the hub tag, the pending login, the upgraded line. `asked`: when a read was asked; a
   * pushed status passes 0, so only a read ends a pending login (the poll keeps running while one waits).
   */
  const applyStatus = (st: DaemonStatus, asked: number) => {
    daemonStatus = st;
    hubTag = hubLabel(daemonStatus);
    // A status asked after the login is fresh (the daemon re-read credentials.json for it), so it
    // ends "logging in…": logged in, or still not (the hub refused the new login, or the daemon
    // reads another config folder), which the status line says. LOGIN_PENDING_MS bounds the wait.
    const pending = loginPending;
    if (pending && asked >= pending.at) {
      const still = loginCase({ ...loginInput(daemonStatus), pending: undefined });
      loginPending = undefined;
      if (still) status = LOGIN_NOT_PICKED_UP;
    }
    if (upgradedPending) {
      upgradedPending = false;
      if (status === upgradedLine(opts.version as string, undefined)) status = upgradedLine(opts.version as string, daemonStatus.oldHooks);
    }
  };

  // ---------- RL-58 T2: events, seen / unread, bell, `i` ----------
  const seenStore = new SeenStore({ stateDir: opts.stateDir, pid: process.pid });
  /** The idle sessions whose turn ended after you saw them (✓). */
  let unread: Set<string> = new Set();
  const bellWatch = new BellWatch();
  /** RL-58 T3: the FOR YOU items `i` walks after the sessions that need you (set through `setForYou`). */
  let forYou: ForYouRow[] = [];
  let streamState: EventsState | undefined;
  let stream: EventsHandle | undefined;
  let drawQueued = false;
  /** Draw on the next turn of the event loop; a burst of events is one frame. */
  const requestDraw = () => {
    if (drawQueued) {
      screen.stats.coalesced++;
      return;
    }
    drawQueued = true;
    setImmediate(() => {
      drawQueued = false;
      draw();
    });
  };
  const ring = () => {
    if (!paused && !stopped) out.write(BEL);
  };
  /** After new session data: the seen map (prompt rule, another process's marks), unread, the bell. `full`: a whole list (prune). */
  const afterData = (full: boolean) => {
    seenStore.sync();
    seenStore.update(data.sessions, Date.now());
    if (full) seenStore.prune(data.sessions);
    unread = unreadSids(data.sessions, seenStore.map);
    if (bellWatch.sessions(data.sessions, settings.bell)) ring();
  };
  const markSeen = (sids: Iterable<string>) => {
    if (seenStore.mark(sids, Date.now())) unread = unreadSids(data.sessions, seenStore.map);
  };
  /**
   * RL-58 T3 hook: the FOR YOU items now (stable keys, see core/waiting.ts ForYouInput). `i` walks them
   * after the sessions that need you; with bell `for-you` a new key rings (the first call sets the base).
   */
  const setForYou = (items: ForYouRow[]) => {
    forYou = items;
    requestDraw();
    if (bellWatch.forYouItems(items.map((x) => x.key), settings.bell)) ring();
  };
  /** RL-58 T3 hook: `i` landed on a FOR YOU item; T3 moves its cursor there. Until then: its label. */
  const showForYou = (e: Extract<WaitingEntry, { tier: "foryou" }>) => {
    status = e.item.label ?? e.key;
  };
  /** `i`: the cursor to the next thing that waits on you (needs you, FOR YOU, unread ✓), after the current one. */
  const nextWaitingKey = () => {
    const e = waiting({ sessions: visibleOrder(), forYou, seen: seenStore.map }).next(selected);
    if (!e) status = NOTHING_WAITS;
    else if (e.tier === "foryou") showForYou(e);
    else {
      selected = e.key;
      onAide = groupOf(e.session) === "AIDE";
      if (status === NOTHING_WAITS) status = undefined;
    }
    draw();
  };
  /** Re-read what an invalidation names, only what is in use (the header reads offers and the aide). */
  const reread = (what: readonly Invalidation[]) => {
    for (const w of new Set(what)) {
      if (w === "offers") void loadOffers();
      else if (w === "aide") {
        void loadAide().then(requestDraw);
        if (aideOpen) void loadAideLists().then(requestDraw);
      } else if (w === "fleet" && machines) void loadFleet();
      else if (w === "pulses" && pulsesOpen) void loadPulses();
      else if (w === "goals" && goals) {
        void client.goals().then(
          (g) => {
            if (goals) goals = g;
            requestDraw();
          },
          () => undefined,
        );
      }
      // "attention": the FOR YOU list of RL-58 T3 re-reads here.
    }
  };
  const onEvent = (e: LocalEvent) => {
    if (e.type === "hello") {
      data = withAideRole(e.snapshot);
      applyStatus(e.status as unknown as DaemonStatus, 0);
      afterData(true);
      if (status?.startsWith("daemon")) status = undefined;
      // Invalidations may have been missed while the stream was down.
      reread(["offers", "aide", "fleet", "pulses", "goals", "attention"]);
    } else if (e.type === "session") {
      const sid = "session" in e ? e.session.sid : e.sid;
      const sessions = data.sessions.filter((s) => s.sid !== sid);
      if ("session" in e) {
        const at = data.sessions.findIndex((s) => s.sid === sid);
        sessions.splice(at < 0 ? sessions.length : at, 0, e.session);
      }
      data = withAideRole({ ...data, sessions });
      afterData(false);
    } else if (e.type === "messages") {
      const gone = new Set([...e.gone, ...e.messages.map((m) => m.id)]);
      data = { ...data, messages: [...data.messages.filter((m) => !gone.has(m.id)), ...e.messages] };
    } else if (e.type === "status") applyStatus(e.status as unknown as DaemonStatus, 0);
    else if (e.type === "invalidate") {
      // A changed aide role list: re-list, so the role marks follow it.
      if (e.aide) void refresh();
      reread(e.what);
    }
    requestDraw();
  };
  // ---------- end RL-58 T2 data ----------

  const enter = () => {
    input.setRawMode(true);
    input.resume();
    // RL-58 T1: mouse reports only with the setting on (off: a drag selects text).
    out.write(mouseOn() ? ALT_ON + MOUSE_ON : ALT_ON);
    paused = false;
    // The alternate screen starts empty (or shows what another program left): paint all of it.
    screen.invalidate();
    draw();
  };
  const leave = () => {
    paused = true;
    activityPoll.show(false);
    previewPoll.stop();
    out.write(mouseOn() ? MOUSE_OFF + ALT_OFF : ALT_OFF);
    input.setRawMode(false);
  };

  const move = (delta: number) => {
    const list = visibleOrder();
    if (list.length === 0) return;
    const i = Math.max(0, list.findIndex((s) => s.sid === selected));
    const next = list[Math.min(list.length - 1, Math.max(0, i + delta))];
    selected = next?.sid;
    onAide = next !== undefined && groupOf(next) === "AIDE";
    draw();
  };

  /** The session under the cursor; RL-58 T1: only one the find shows. */
  const current = () => (find?.trim() ? visibleOrder() : data.sessions).find((s) => s.sid === selected);

  const loadFleet = async () => {
    try {
      fleet = await client.fleet();
      status = undefined;
    } catch (e) {
      status = e instanceof Error ? e.message : String(e);
    }
    draw();
  };
  const loadOffers = async () => {
    try {
      offers = await client.offers();
    } catch {
      offers = [];
    }
    // RL-4: without debriefs (no credentials, hub offline, any error) the panel shows offers only.
    try {
      const d = await client.debriefs();
      debriefs = d.debriefs;
      decided = d.decided;
    } catch {
      debriefs = [];
      decided = [];
    }
    draw();
  };
  const moveOffer = (delta: number) => {
    const ids = panelIds();
    if (ids.length === 0) return;
    const i = Math.max(0, ids.indexOf(selectedOffer ?? ""));
    selectedOffer = ids[Math.min(ids.length - 1, Math.max(0, i + delta))];
    draw();
  };
  const loadPulses = async () => {
    try {
      pulseList = await client.pulses();
      status = undefined;
    } catch (e) {
      status = e instanceof Error ? e.message : String(e);
    }
    draw();
  };
  const closePulses = () => {
    pulsesOpen = false;
    pulseList = undefined;
    if (pulsesTimer) clearInterval(pulsesTimer);
    pulsesTimer = undefined;
  };
  const closeMachines = () => {
    machines = false;
    fleet = undefined;
    if (fleetTimer) clearInterval(fleetTimer);
    fleetTimer = undefined;
  };

  // RL-54: the watch view polls the daemon every second until the run ended or its machine is offline.
  const stopWatchTimer = () => {
    if (watchTimer) clearInterval(watchTimer);
    watchTimer = undefined;
  };
  const pollWatch = async () => {
    const w = watch;
    if (!w) return;
    try {
      const page = await client.activity({ run: w.runId, after: w.next });
      if (watch !== w) return;
      w.entries.push(...page.entries.filter((e) => e.seq > w.next));
      w.next = Math.max(w.next, page.next);
      w.state = page.state;
      if (page.turns !== undefined) w.turns = page.turns;
      if (page.state === "ended" || page.state === "unknown") stopWatchTimer();
      // r1 N3: the header shows the exit of a run that ended while watched.
      if (page.state === "ended" && w.exit === undefined) {
        const run = (await client.runs().catch(() => [] as RunFile[])).find((r) => r.runId === w.runId);
        if (watch === w && run?.exit !== undefined) w.exit = run.exit;
      }
      if (status?.startsWith("watch:")) status = undefined;
    } catch (e) {
      status = `watch: ${e instanceof Error ? e.message : String(e)}`;
    }
    draw();
  };
  const openWatch = (run: RunFile) => {
    watch = { step: run.step, runId: run.runId, state: "running", startedAt: run.startedAt, exit: run.exit, entries: [], next: 0, follow: true, top: 0 };
    status = undefined;
    draw();
    void pollWatch();
    watchTimer = setInterval(() => void pollWatch(), 1_000);
  };
  const closeWatch = () => {
    stopWatchTimer();
    watch = undefined;
    status = undefined;
    draw();
  };
  /** ↑ ↓ PgUp PgDn scroll and pause the follow; End follows again. */
  const scrollWatch = (w: WatchState, delta: number | "end") => {
    const room = watchRoom(out.rows ?? 30, status !== undefined);
    const last = Math.max(0, w.entries.length - room);
    if (delta === "end") {
      w.follow = true;
      return draw();
    }
    const from = w.follow ? last : Math.min(w.top, last);
    w.top = Math.min(last, Math.max(0, from + delta));
    w.follow = false;
    draw();
  };
  /** RL-45: read `GET /local/aide`; a changed `lastTurn` that is `answered` shows the notice while the panel is closed. */
  const loadAide = async (): Promise<unknown> => {
    try {
      const a = await client.aide();
      aideMissing = false;
      const key = a.lastTurn ? `${a.lastTurn.id}:${a.lastTurn.state}` : "";
      // RL-47 REQ-DT-3: a digest turn is not the person's turn, so it shows no notice (its proposals show through the badge).
      const answered = a.lastTurn?.state === "answered" && a.lastTurn.origin !== "digest";
      if (aideBase !== null && key !== aideBase && answered && !aideOpen) aideNoticeUntil = Date.now() + AIDE_NOTICE_MS;
      aideBase = key;
      // RL-46 REQ-TP-4: more open proposals than at the last read, with the panel closed. The first read sets the base.
      const open = a.openProposals;
      if (proposalBase !== null && open > proposalBase && !aideOpen) {
        proposedCount = open - proposalBase;
        proposedUntil = Date.now() + AIDE_NOTICE_MS;
      }
      proposalBase = open;
      aide = a;
      // RL-58 T4: the aide line reads the turns it names (once each).
      if (settings.aide === "line") void aideTurns.sync(a).then((changed) => (changed ? draw() : undefined));
      return undefined;
    } catch (e) {
      // A daemon without the route (404 with no code) has no aide; any other failure shows no aide part.
      if (e instanceof DaemonHttpError && e.status === 404 && e.body.code === undefined) aideMissing = true;
      aide = undefined;
      return e;
    }
  };
  /** RL-45 REQ-TU-3: the panel's turns and notes. */
  const loadAideLists = async () => {
    try {
      aideTurnList = (await client.aideTurns({ limit: 10 })).turns;
      aideTurnsMissing = false;
    } catch (e) {
      aideTurnList = [];
      // RL-45-diff-tui r1 N3: a daemon without the turns route (404 with no code) is said once.
      if (e instanceof DaemonHttpError && e.status === 404 && e.body.code === undefined) {
        if (!aideTurnsMissing) status = OLD_AIDE_DAEMON;
        aideTurnsMissing = true;
      } else status = daemonErrorText(e);
    }
    try {
      aideNotes = await client.aideNotes();
    } catch {
      aideNotes = undefined;
    }
    // RL-46 REQ-TP-2: a daemon without the proposals route shows no proposals.
    try {
      aideProposals = orderedProposals((await client.proposals()).proposals);
    } catch {
      aideProposals = [];
    }
  };
  const startAideTimers = () => {
    if (!aideOpen) return;
    aideTimer ??= setInterval(() => void (aideOpen ? loadAide().then(draw) : undefined), 1_000);
    aideListTimer ??= setInterval(() => void (aideOpen ? loadAideLists().then(draw) : undefined), 2_000);
  };
  const stopAideTimers = () => {
    if (aideTimer) clearInterval(aideTimer);
    if (aideListTimer) clearInterval(aideListTimer);
    aideTimer = aideListTimer = undefined;
  };
  const closeAide = () => {
    aideOpen = false;
    aideTurnList = [];
    aideNotes = undefined;
    aideProposals = [];
    aideTurnsMissing = false;
    stopAideTimers();
  };

  return new Promise<number>((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    let offersTimer: NodeJS.Timeout | undefined;
    // ---------- RL-58 T2: the polls follow the event stream ----------
    let safetyTimer: NodeJS.Timeout | undefined;
    let timersOn = false;
    /**
     * Stream open: a 1 s redraw (ages; a waiting login still polls) and a 30 s safety re-list; the 5 s
     * offers / aide poll gives way to invalidations. Otherwise (no stream, 404, 429, down): today's polls.
     */
    const armPolls = () => {
      if (timer) clearInterval(timer);
      if (offersTimer) clearInterval(offersTimer);
      if (safetyTimer) clearInterval(safetyTimer);
      timer = offersTimer = safetyTimer = undefined;
      if (streamState === "open") {
        timer = setInterval(() => (loginPending ? void refresh() : requestDraw()), 1_000);
        safetyTimer = setInterval(() => void refresh(), SAFETY_POLL_MS);
        return;
      }
      timer = setInterval(() => void refresh(), 1_000);
      offersTimer = setInterval(() => {
        void loadOffers();
        // RL-45 REQ-TU-3: with the panel closed, the aide is read with the offers.
        if (!aideOpen) void loadAide().then(draw);
      }, 5_000);
    };
    const startEvents = () => {
      if (stream || opts.events === false || typeof client.events !== "function") return;
      stream = client.events(onEvent, {
        ...(opts.events ?? {}),
        onState: (s) => {
          if (s === streamState) return;
          streamState = s;
          if (timersOn) armPolls();
        },
      });
    };
    const stopEvents = () => {
      stream?.close();
      stream = undefined;
      streamState = undefined;
    };
    const startTimers = () => {
      timersOn = true;
      armPolls();
      startEvents();
      startAideTimers();
      if (machines && !fleetTimer) fleetTimer = setInterval(() => void (machines ? loadFleet() : undefined), 5_000);
      if (pulsesOpen && !pulsesTimer) pulsesTimer = setInterval(() => void (pulsesOpen ? loadPulses() : undefined), 10_000);
    };
    const stopTimers = () => {
      stopWatchTimer();
      timersOn = false;
      stopEvents();
      if (timer) clearInterval(timer);
      if (offersTimer) clearInterval(offersTimer);
      if (safetyTimer) clearInterval(safetyTimer);
      if (fleetTimer) clearInterval(fleetTimer);
      if (pulsesTimer) clearInterval(pulsesTimer);
      timer = offersTimer = safetyTimer = fleetTimer = pulsesTimer = undefined;
      stopAideTimers();
      seenStore.flush();
    };
    startTimers();
    const onResize = () => {
      screen.resize();
      draw();
    };
    /** Leave the alternate screen with nothing of the TUI left running: no timer, no listener, stdin paused. */
    const shutdown = () => {
      screen.cancel();
      closeProposalConfirm();
      stopTimers();
      out.off("resize", onResize);
      input.off("data", onData);
      keyReader.reset();
      keyQueue.clear();
      leave();
      input.pause();
    };
    const quit = () => {
      stopped = true;
      shutdown();
      resolve(0);
    };
    /** Back from the normal screen: listeners, timers, the alternate screen. */
    const resume = () => {
      input.on("data", onData);
      out.on("resize", onResize);
      startTimers();
      enter();
    };
    const say = (line: string) => {
      try {
        out.write(`${line}\n`);
      } catch {
        // the terminal is gone
      }
    };
    /** One key in raw mode, without the alternate screen. */
    const anyKey = () =>
      new Promise<void>((done) => {
        input.setRawMode(true);
        input.resume();
        input.once("data", () => {
          input.setRawMode(false);
          input.pause();
          done();
        });
      });

    /** Read and drop what is waiting on stdin (typed in cooked mode while away). */
    const drain = () =>
      new Promise<void>((done) => {
        const drop = () => undefined;
        input.setRawMode(true);
        input.on("data", drop);
        input.resume();
        setTimeout(() => {
          input.off("data", drop);
          input.pause();
          input.setRawMode(false);
          done();
        }, 50);
      });

    /** RL-33: replace this TUI with the installed mesh (no confirm for a window that is behind). */
    const reload = async (env: Record<string, string | undefined>): Promise<boolean> => {
      if (!opts.reexec) return false;
      try {
        const code = await opts.reexec(opts.argv ?? selfArgv(), env);
        stopped = true;
        resolve(code);
        return true;
      } catch (e) {
        say(`could not restart the mesh terminal UI: ${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    };

    /**
     * RL-57 REQ-R-16: the answer to the U confirm line: `y` restarts the session (plan §4.3) and the
     * status line shows the result's text; any other key cancels. The rest of the TUI stays live.
     */
    const upgradeSession = async (c: { sid: string; who: string }, key: string) => {
      if (key !== "y" && key !== "Y") {
        status = `not restarted: ${c.who}`;
        return draw();
      }
      const s = data.sessions.find((x) => x.sid === c.sid);
      if (!s) {
        status = `not restarted: ${c.who} is gone`;
        return draw();
      }
      restarting = c.who;
      status = `restarting ${c.who}…`;
      draw();
      try {
        const r = await (opts.restart ?? restartSession)(s, {
          tmux: opts.runner ? { runner: opts.runner } : {},
          daemon: client,
          installed: installedOf(daemonStatus),
          remoteControl: opts.remoteControl ?? remoteControlWanted({ env: opts.env }),
          claudeBin: opts.env.MESH_CLAUDE_BIN || "claude",
          env: opts.env,
          stateDir: opts.stateDir,
        });
        status = r.text;
      } catch (e) {
        status = `could not restart ${c.who}: ${e instanceof Error ? e.message : String(e)}`;
      } finally {
        restarting = undefined;
      }
      return await refresh(true);
    };

    /** RL-33: run the upgrade (or the daemon restart) in the normal screen, then re-execute or come back. */
    const runUpgrade = async (kind: "install" | "restart") => {
      const up = opts.upgrade;
      if (!up || upgrading) return;
      upgrading = true;
      shutdown();
      out.write("\n");
      let r: TuiUpgradeResult;
      try {
        if (kind === "restart") say(`Restarting the daemon on mesh ${opts.version ?? "?"}…`);
        r = kind === "install" ? await up.install() : await up.restartOnly();
      } catch (e) {
        r = { code: 1, message: e instanceof Error ? e.message : String(e) };
        say(r.message);
      }
      upgrading = false;
      if (r.code === 0 && kind === "install" && r.to !== undefined && r.to !== opts.version) {
        say("Restarting the mesh terminal UI…");
        if (await reload({ ...opts.env, MESH_UPGRADED_FROM: opts.version ?? "" })) return;
        r = { code: 1, message: `mesh ${r.to} is installed; quit and start mesh again to use it` };
      }
      if (r.code !== 0) {
        say("Press any key to go back to mesh.");
        await anyKey();
      }
      status = r.message.split("\n")[0];
      daemonStatus = undefined;
      ticks = 0;
      resume();
      void refresh();
    };

    /** `l`: log in again on the normal screen (`mesh login`'s flow), then come back. Ctrl+C there cancels. */
    const runLogin = async (c: LoginCase) => {
      const fn = opts.login;
      if (!fn) {
        status = `run: mesh login --hub ${c.hub}`;
        return draw();
      }
      loggingIn = true;
      shutdown();
      out.write("\n");
      const origin = hubOrigin(c.hub);
      say(`Logging in to ${origin}. Ctrl+C cancels.`);
      const cancel = new AbortController();
      // The terminal is not raw now: Ctrl+C is a SIGINT, which must not end mesh.
      const onSigint = () => cancel.abort();
      process.on("SIGINT", onSigint);
      let line: string;
      try {
        const run = fn(c.hub, cancel);
        run.catch(() => undefined);
        const stopped = new Promise<never>((_, reject) => {
          if (cancel.signal.aborted) reject(new LoginCancelled());
          cancel.signal.addEventListener("abort", () => reject(new LoginCancelled()), { once: true });
        });
        stopped.catch(() => undefined);
        const r = await Promise.race([run, stopped]);
        // eslint-disable-next-line no-control-regex -- the hub's user id reaches the terminal
        const user = r.user.replace(/[\x00-\x1f\x7f]/g, "");
        say(`Logged in to ${origin} as ${user}`);
        line = `logged in to ${hubHost(c.hub)} as ${user}`;
        const at = Date.now();
        loginPending = { hub: c.hub, at, until: at + LOGIN_PENDING_MS };
      } catch (e) {
        if (e instanceof LoginCancelled || cancel.signal.aborted) {
          say("Login cancelled.");
          line = "login cancelled";
        } else {
          const m = e instanceof Error ? e.message : String(e);
          say(m);
          line = `login failed: ${m.split("\n")[0] ?? ""}`;
        }
      } finally {
        process.off("SIGINT", onSigint);
      }
      // Keys typed while away (a browser or device wait) are not the answer to this line.
      await drain();
      say("Press any key to return");
      await anyKey();
      loggingIn = false;
      status = line;
      ticks = 0;
      resume();
      void refresh();
    };

    /** RL-33: Ctrl+R, on every panel (plan section 4). */
    const ctrlR = async () => {
      if (!daemonStatus) {
        try {
          daemonStatus = await client.status();
        } catch (e) {
          status = `daemon: ${e instanceof Error ? e.message : String(e)}`;
          return draw();
        }
      }
      if (daemonStatus.version === undefined) {
        status = OLD_DAEMON;
        return draw();
      }
      const c = currentNotice();
      const from = opts.version ?? "?";
      if (c?.kind === "window-behind") {
        if (!opts.reexec) {
          status = `mesh ${c.daemon} is running; quit and start mesh again to use it`;
          return draw();
        }
        shutdown();
        say(`Restarting the mesh terminal UI on mesh ${c.daemon}…`);
        if (await reload({ ...opts.env })) return;
        say("Press any key to go back to mesh.");
        await anyKey();
        status = "could not restart the mesh terminal UI; quit and start mesh again";
        daemonStatus = undefined;
        ticks = 0;
        resume();
        void refresh();
        return;
      }
      if (c?.kind === "daemon-behind") {
        if (!opts.upgrade) {
          status = "restart the daemon with: mesh upgrade --restart";
          return draw();
        }
        confirm = { kind: "restart", text: `Restart the daemon on mesh ${from}? It runs ${c.daemon}. ⏎ restart · Esc cancel` };
        return draw();
      }
      if (c?.kind === "available") {
        if (!opts.upgrade) {
          status = `mesh ${c.target} is available; run: mesh upgrade`;
          return draw();
        }
        let middle = "";
        const hooks = daemonStatus.update?.hooksVersion;
        if (hooks !== undefined && hooks > HOOKS_VERSION) middle = ` Hooks change (v${HOOKS_VERSION} → v${hooks}): open sessions keep theirs until restarted.`;
        else {
          try {
            const live = (await client.runs()).filter((r) => r.state === "running").length;
            if (live > 0) middle = ` ${live} headless run${live === 1 ? "" : "s"} keep${live === 1 ? "s" : ""} running.`;
          } catch {
            // no count: no sentence
          }
        }
        confirm = { kind: "install", text: `Upgrade mesh ${from} → ${c.target} and restart the daemon?${middle} ⏎ upgrade · Esc cancel` };
        return draw();
      }
      if (c?.kind === "manual") {
        status = opts.install?.text ?? `this install does not upgrade itself (${c.label})`;
        return draw();
      }
      if (c?.kind === "held") {
        status = `mesh ${c.latest} waits for your hub (${c.hubVersion ?? "version unknown"}). Upgrade the hub first, or run: mesh upgrade --force`;
        return draw();
      }
      status = "checking for updates…";
      draw();
      try {
        const r = await client.updateCheck();
        daemonStatus = { ...daemonStatus, ...(r.update ? { update: r.update } : {}) };
        if (currentNotice()) status = undefined;
        else if (r.error !== undefined) status = `could not check for updates: ${r.error}`;
        else status = `mesh ${from} is the latest release`;
      } catch (e) {
        const reason = updateCheckOffReason(e);
        if (reason) status = updateCheckOffText(reason);
        else if (e instanceof DaemonHttpError && e.status === 404) status = OLD_DAEMON;
        else status = `could not check for updates: ${e instanceof Error ? e.message : String(e)}`;
      }
      draw();
    };

    /** RL-45 REQ-TU-3: the keys of the aide panel. */
    const aidePanelKey = async (key: string) => {
      const page = Math.max(1, (out.rows ?? 30) - 10);
      if (key === "\x1b[A") aideCursor = Math.max(0, aideCursor - 1);
      else if (key === "\x1b[B") aideCursor = Math.min(pendingInstructions(aideNotes).length + aideProposals.length, aideCursor + 1);
      else if (key === "j") aideScroll = Math.max(0, aideScroll - 1);
      else if (key === "k") aideScroll = Math.min(aideMaxScroll, aideScroll + 1);
      else if (key === "\x1b[6~") aideScroll = Math.max(0, aideScroll - page);
      else if (key === "\x1b[5~") aideScroll = Math.min(aideMaxScroll, aideScroll + page);
      else if (key === "\r") {
        if (aideCursor === 0) {
          const s = aideSession();
          if (!s) status = `the aide is ${aide?.state ?? "unknown"}`;
          else {
            const r = await jump(s, opts.env, leave, enter);
            status = r.message || undefined;
            if (r.ok) markSeen([s.sid]);
          }
        } else {
          const pending = pendingInstructions(aideNotes);
          const e = pending[aideCursor - 1];
          if (e) confirm = { kind: "instruction", id: e.id, text: instructionConfirmText(e, aideNotes) };
          else {
            // RL-46 REQ-TP-3: Enter on a proposal opens its confirm line. Nothing else opens it (Q14).
            const p = aideProposals[aideCursor - 1 - pending.length];
            if (p) openProposalConfirm(p);
          }
        }
      } else return;
      draw();
    };

    /** RL-46 REQ-PR-8: take or release the hold of a proposal; a failed hold changes nothing here. */
    const hold = (id: number, release = false) => {
      void (release ? client.proposalHold(id, true) : client.proposalHold(id)).catch(() => undefined);
    };
    /** RL-46 REQ-TP-3: show the confirm line of `p` and take its hold, renewed every 20 s. */
    const openProposalConfirm = (p: AideProposal) => {
      hold(p.id);
      proposalConfirm = { p, page: 0, timer: setInterval(() => hold(p.id), PROPOSAL_HOLD_RENEW_MS), busy: false };
    };
    /** RL-46 REQ-TP-3: close the confirm line and release the hold. */
    const closeProposalConfirm = () => {
      const c = proposalConfirm;
      if (!c) return;
      proposalConfirm = undefined;
      clearInterval(c.timer);
      hold(c.p.id, true);
    };
    /** RL-46 REQ-TP-3: the status after `y` or `n`; after a client timeout, from the proposal as the daemon has it now. */
    const decideProposal = async (p: AideProposal, decision: "confirm" | "reject"): Promise<string> => {
      try {
        const r = await client.proposalDecide(p.id, decision, "tui");
        return proposalOutcome(r.proposal);
      } catch (e) {
        if (!(e instanceof DaemonTimeout)) return daemonErrorText(e);
        try {
          const now = (await client.proposals("all")).proposals.find((x) => x.id === p.id);
          return now ? proposalOutcome(now) : `p${p.id} still runs; see mesh proposals`;
        } catch {
          return `p${p.id} still runs; see mesh proposals`;
        }
      }
    };
    /** RL-46 REQ-TP-3, REQ-TP-5: every key goes to an open proposal confirm. */
    const proposalKey = async (key: string) => {
      const c = proposalConfirm as NonNullable<typeof proposalConfirm>;
      // A decide is on its way: no key counts until it answers.
      if (c.busy) return;
      const pages = proposalPages(c.p, out.columns ?? 100, out.rows ?? 30, Date.now()).length;
      const last = c.page >= pages - 1;
      if (key === "\r" && !last) {
        c.page += 1;
        return draw();
      }
      if (key === "y" && !last) {
        status = READ_TO_THE_END;
        return draw();
      }
      if (key !== "y" && key !== "n") {
        closeProposalConfirm();
        status = `not done: p${c.p.id}`;
        return draw();
      }
      c.busy = true;
      status = `p${c.p.id}: ${key === "y" ? "confirming" : "rejecting"}…`;
      draw();
      status = await decideProposal(c.p, key === "y" ? "confirm" : "reject");
      closeProposalConfirm();
      await Promise.all([loadAide(), loadAideLists()]);
      return draw();
    };

    /** RL-56 REQ-NS-2, REQ-NS-8: list the panel's folder (dot-folders when the filter starts with `.`); a readdir error is the status. */
    const loadNew = (p: NewPanelState) => {
      if (p.error !== undefined && status === p.error) status = undefined;
      p.hidden = p.filter.startsWith(".");
      try {
        p.entries = listFolders(p.dir, { showHidden: p.hidden });
        p.error = undefined;
      } catch (e) {
        p.entries = [];
        p.error = daemonErrorText(e);
        status = p.error;
      }
    };
    /** RL-56 REQ-NS-1: `N` opens the panel at the TUI's working folder, closing the other panels. */
    const openNew = () => {
      closeAide();
      if (machines) closeMachines();
      closePulses();
      goals = undefined;
      offersOpen = false;
      const root = opts.cwd ?? process.cwd();
      newPanel = { root, dir: root, entries: [], filter: "", cursor: 0 };
      status = undefined;
      loadNew(newPanel);
      draw();
    };
    /** RL-56 REQ-NS-3: go into `dir`, filter cleared; the cursor on `from` (the folder we came up from) or on `.`. */
    const enterDir = (p: NewPanelState, dir: string, from?: string) => {
      p.dir = dir;
      p.filter = "";
      loadNew(p);
      p.cursor = from === undefined ? 0 : Math.max(0, newPanelRows(p).findIndex((r) => r.kind === "folder" && r.path === from));
    };
    const goUp = (p: NewPanelState) => {
      if (p.dir !== "/") enterDir(p, dirname(p.dir), p.dir);
    };
    /** RL-56: after the filter changed: re-list when its leading `.` changed; `toFirst`: the cursor on the first folder row. */
    const refilter = (p: NewPanelState, toFirst: boolean) => {
      if (p.filter.startsWith(".") !== (p.hidden === true)) loadNew(p);
      const rows = newPanelRows(p);
      p.cursor = toFirst ? firstFolderRow(rows) : Math.min(p.cursor, rows.length - 1);
    };
    /** RL-56 §4.4: Enter starts Claude in `dir` in a new tmux session, then switches to it inside tmux. */
    const startNew = async (dir: string) => {
      const p = newPanel;
      if (!p) return;
      starting = true;
      status = `starting claude in ${dir}…`;
      draw();
      const server = serverFromEnv(opts.env.TMUX);
      const tmux = { ...(server ?? {}), ...(opts.runner ? { runner: opts.runner } : {}) };
      try {
        const start = opts.startFolder ?? startFolderSession;
        const r = await start({ dir, server: server ?? {}, env: opts.env, claudeBin: opts.env.MESH_CLAUDE_BIN || "claude", daemon: client, ...(opts.runner ? { runner: opts.runner } : {}) });
        if (newPanel === p) newPanel = undefined;
        let text: string;
        if (server) {
          const j = await jumpToPane(r.pane, tmux);
          // RL-56 r1 N1, r2 m2: F1 (bootstrapTmux) and mesh run (unless --no-bind) bind prefix + m to this TUI's window and set MESH_TUI_TMUX=1.
          if (j.ok) text = `started ${r.session} in ${dir}${opts.env.MESH_TUI_TMUX === "1" ? "; prefix + m comes back" : ""}`;
          else text = `started ${r.session} in ${dir}; could not switch to it (tmux: ${cleanLine(j.error)}); attach with: tmux attach -t ${r.session}`;
        } else text = `started ${r.session} in ${dir}; attach with: tmux attach -t ${r.session}`;
        status = r.untrusted ? `${text} · Claude asks whether you trust this folder first` : text;
        starting = false;
        await refresh();
      } catch (e) {
        starting = false;
        status = daemonErrorText(e);
        draw();
      }
    };
    /** RL-56 §4.4: the keys of the `N` panel; letters are filter text. */
    const newPanelKey = async (p: NewPanelState, key: string) => {
      if (key === "\x03") return quit();
      if (key === "\x1b" || key === "N") {
        newPanel = undefined;
        status = undefined;
        return draw();
      }
      if (starting) return;
      if (key === "\x12") return await ctrlR();
      const rows = newPanelRows(p);
      const row = rows[Math.min(Math.max(0, p.cursor), rows.length - 1)];
      if (key === "\x1b[A" || key === "\x1bOA" || key === "\x10") p.cursor = Math.max(0, p.cursor - 1);
      else if (key === "\x1b[B" || key === "\x1bOB" || key === "\x0e") p.cursor = Math.min(rows.length - 1, p.cursor + 1);
      else if (key === "\x1b[C" || key === "\x1bOC" || key === "\t") {
        if (row?.kind === "folder") enterDir(p, row.path);
        else if (row?.kind === "up") goUp(p);
      } else if (key === "\x1b[D" || key === "\x1bOD") goUp(p);
      else if (key === "\x7f" || key === "\b") {
        if (p.filter) {
          p.filter = [...p.filter].slice(0, -1).join("");
          refilter(p, false);
        } else goUp(p);
      } else if (key === "\r") {
        if (row?.kind === "here") return await startNew(p.dir);
        if (row?.kind === "folder") return await startNew(row.path);
        if (row?.kind === "up") goUp(p);
      } else {
        const add = askChunk(key);
        if (!add) return;
        p.filter += add;
        refilter(p, true);
      }
      draw();
    };

    // RL-58 WP1: a chunk is split into keys (a burst, a paste, a sequence split over two chunks), and the keys
    // run one at a time: a key never runs while the previous key's action still awaits.
    const keyQueue = createKeyQueue(
      (key) => {
        if (!isPaste(key)) return onKey(key);
        // A paste is text for an open prompt (controls dropped, as askChunk does); elsewhere it is ignored.
        if (!prompt) return;
        const text = askChunk(pasteText(key));
        return text ? onKey(text) : undefined;
      },
      (e) => {
        status = daemonErrorText(e);
        draw();
      },
    );
    const keyReader = createKeyReader((keys) => {
      for (const k of keys) keyQueue.push(k);
    });
    const onData = (b: Buffer) => keyReader.feed(b);
    /** RL-58 T1: a mouse report (only with the `mouse` setting on): on the list, a click selects, a click on the selected row jumps, the wheel moves. */
    const onMouse = async (e: MouseEvent): Promise<void> => {
      if (!mouseOn() || prompt || confirm || proposalConfirm || picker || settingsPanel || keysHelp || newPanel || watch) return;
      if (aideOpen || offersOpen || machines || pulsesOpen || goals) return;
      if (e.kind === "wheel" && (e.delta === 1 || e.delta === -1)) {
        move(3 * e.delta);
        return;
      }
      if (e.kind !== "press" || e.button !== 0) return;
      const sid = sidAt[e.row];
      if (sid === undefined) return;
      if (sid === selected) {
        await onKey("\r");
        return;
      }
      selected = sid;
      onAide = groupOf(data.sessions.find((s) => s.sid === sid) as Session) === "AIDE";
      draw();
    };
    const onKey = async (key: string) => {
      if (upgrading || loggingIn) return;
      if (isMouse(key)) {
        const e = parseMouse(key);
        if (e) await onMouse(e);
        return;
      }
      // RL-58 T1: the `?` overlay takes its own keys; ?, q, Esc and ← close it.
      if (keysHelp) {
        const h = keysHelp;
        if (key === "?" || key === "q" || key === "\x1b" || key === "\x1b[D" || key === "\x1bOD") keysHelp = undefined;
        else if (key === "\x03") return quit();
        else if (key === "\x1b[B" || key === "j") h.top += 1;
        else if (key === "\x1b[A" || key === "k") h.top = Math.max(0, h.top - 1);
        else return;
        return draw();
      }
      // RL-54: the watch view takes only its own keys; nothing typed reaches the run.
      if (watch) {
        const w = watch;
        const page = Math.max(1, watchRoom(out.rows ?? 30, status !== undefined) - 1);
        if (key === "q" || key === "\x1b") return closeWatch();
        if (key === "\x03") return quit();
        if (key === "\x1b[A") return scrollWatch(w, -1);
        if (key === "\x1b[B") return scrollWatch(w, 1);
        if (key === "\x1b[5~") return scrollWatch(w, -page);
        if (key === "\x1b[6~") return scrollWatch(w, page);
        if (key === "\x1b[F" || key === "\x1bOF" || key === "\x1b[4~" || key === "\x1b[8~") return scrollWatch(w, "end");
        return;
      }
      if (proposalConfirm) return await proposalKey(key);
      if (confirm) {
        // Enter starts; any other key (Esc and Ctrl+C included) cancels. RL-39: a kill needs `y`.
        const c = confirm;
        confirm = undefined;
        if (c.kind === "instruction") {
          // RL-45 REQ-TU-3: y keeps, n rejects, any other key cancels.
          const k = key.toLowerCase();
          if (k !== "y" && k !== "n") {
            status = `not decided: i${c.id}`;
            return draw();
          }
          // RL-45-diff-tui r1 M1, r2 N2: `y` keeps only a text that the confirm line showed in full.
          if (k === "y" && !confirmFits(c.text, out.columns ?? 100, out.rows ?? 30)) {
            status = `not decided: i${c.id}; ${confirmTooLongText(c.id).split(" · ")[0]}`;
            return draw();
          }
          try {
            const r = await client.instructionDecide(c.id, k === "y" ? "keep" : "reject");
            status = `i${c.id} ${r.result ?? (k === "y" ? "kept" : "rejected")}`;
          } catch (e) {
            status = daemonErrorText(e);
          }
          await loadAideLists();
          return draw();
        }
        if (c.kind === "kill") {
          if (key !== "y" && key !== "Y") {
            status = `not killed: ${c.who}`;
            return draw();
          }
          status = `killing ${c.who}…`;
          draw();
          try {
            const r = await client.kill(c.sid);
            status = `killed ${c.who}${r.signal === "SIGKILL" ? " (SIGKILL: it did not exit on SIGTERM)" : ""}`;
          } catch (e) {
            status = e instanceof Error ? e.message : String(e);
          }
          return await refresh();
        }
        if (c.kind === "upgrade") return await upgradeSession(c, key);
        if (key === "\r") return await runUpgrade(c.kind);
        return draw();
      }
      if (prompt?.kind === "find") {
        // RL-58 T1: the find filters while you type; ⏎ keeps it, Esc or Ctrl+C clears it, ↑↓ move.
        if (key === "\r") {
          prompt = undefined;
          if (!find?.trim()) find = undefined;
        } else if (key === "\x1b" || key === "\x03") {
          prompt = undefined;
          find = undefined;
        } else if (key === "\x1b[A" || key === "\x1bOA") return move(-1);
        else if (key === "\x1b[B" || key === "\x1bOB") return move(1);
        else if (key === "\x7f" || key === "\b") prompt.value = [...prompt.value].slice(0, -1).join("");
        else {
          const add = askChunk(key);
          if (!add) return;
          prompt.value = [...(prompt.value + add)].slice(0, 200).join("");
        }
        if (prompt) find = prompt.value;
        listTop = 0;
        return draw();
      }
      if (prompt) {
        // RL-58 T4: the aide line as the prompt: Esc or ← go back (the draft waits for the next t); ↑ your last question.
        if (prompt.kind === "aide" && settings.aide === "line") {
          if (key === "\x1b" || key === "\x1b[D" || key === "\x1bOD") {
            aideDraft = prompt.value;
            prompt = undefined;
            return draw();
          }
          if (key === "\x1b[A" || key === "\x1bOA") {
            const q = lastAsked ?? aideTurns.last?.question ?? aideTurns.running?.question;
            if (q) prompt.value = [...q].slice(0, ASK_MAX).join("");
            return draw();
          }
        }
        if (key === "\r") {
          const p = prompt;
          prompt = undefined;
          if (p.kind === "labels") {
            // MM-2: an empty value clears the labels; an invalid one changes nothing.
            const r = parseLabels(p.value);
            if ("error" in r) {
              status = r.error;
              return draw();
            }
            try {
              const res = await client.labels(p.target, r.labels, "set");
              status = labelsLine(res.session) + (res.unknown ?? []).map((l) => ` · not a topic: ${l}; mesh topic add ${l}`).join("");
            } catch (e) {
              status = e instanceof Error ? e.message : String(e);
            }
          } else if (p.kind === "aide") {
            // RL-45 REQ-TU-2: an empty value sends nothing.
            const text = p.value.trim();
            aideDraft = "";
            if (text) {
              lastAsked = text;
              try {
                const r = await client.aideAsk(text, "tui");
                status = r.queued ? "asked the aide (queued)" : "asked the aide";
              } catch (e) {
                status = aideAskError(e);
              }
              await loadAide();
            }
          } else if (p.value.trim()) {
            try {
              const r = await client.say(p.target, p.value.trim());
              status = `message ${r.message.state === "delivered" ? "delivered" : "queued"} for ${p.label.replace(/^say to |: $/g, "")}`;
            } catch (e) {
              status = e instanceof Error ? e.message : String(e);
            }
          }
          await refresh();
        } else if (key === "\x1b" || key === "\x03") {
          prompt = undefined;
          draw();
        } else if (key === "\x7f" || key === "\b") {
          prompt.value = [...prompt.value].slice(0, -1).join("");
          draw();
        } else if (prompt.kind === "aide") {
          const add = askChunk(key);
          if (add) {
            prompt.value = [...(prompt.value + add)].slice(0, ASK_MAX).join("");
            draw();
          }
        } else if (!key.startsWith("\x1b") && key >= " ") {
          prompt.value += key;
          draw();
        }
        return;
      }
      if (picker) {
        const r = pickerKey(picker, key);
        if (r === "save") {
          columns = pickerColumns(picker);
          picker = undefined;
          try {
            opts.saveColumns?.(columns);
            status = `columns: ${columns.join(",")}${opts.saveColumns ? " (saved)" : ""}`;
          } catch (e) {
            status = `columns not saved: ${e instanceof Error ? e.message : String(e)}`;
          }
        } else if (r === "cancel") {
          picker = undefined;
          status = undefined;
        }
        // RL-58 T1: a picker opened from the settings panel goes back to it.
        if (!picker && pickerFromSettings) {
          pickerFromSettings = false;
          settingsPanel = { cursor: 0 };
        }
        return draw();
      }
      if (settingsPanel) {
        const a = settingsKey(settingsPanel, { ...settings, layout, columns: columns ?? settings.columns }, key);
        if (a.kind === "close") {
          settingsPanel = undefined;
          status = undefined;
        } else if (a.kind === "columns") {
          settingsPanel = undefined;
          pickerFromSettings = true;
          picker = openPicker(columns ?? DEFAULT_COLUMNS);
          status = undefined;
        } else if (a.kind === "set") {
          settings = { ...settings, ...a.change };
          if (a.change.layout) {
            layout = a.change.layout;
            screen.invalidate();
          }
          const [name, value] = Object.entries(a.change)[0] as [string, string];
          try {
            opts.saveSettings?.(a.change);
            status = `${name}: ${value}${opts.saveSettings ? " (saved)" : ""}`;
          } catch (e) {
            status = `${name} not saved: ${e instanceof Error ? e.message : String(e)}`;
          }
        } else return;
        return draw();
      }
      if (newPanel) return await newPanelKey(newPanel, key);
      if (key === "\x12") return await ctrlR();
      // `l`, on every panel while the login notice offers it.
      if (key === "l") {
        const c = currentLogin();
        if (c) return await runLogin(c);
      }
      if (key === "q" || key === "\x03") return quit();
      // RL-56 REQ-NS-1: `N` opens the new-session panel, on every panel.
      if (key === "N") return openNew();
      // RL-58 T1: `?` shows every key, on every panel.
      if (key === "?") {
        keysHelp = { top: 0 };
        return draw();
      }
      // RL-45 REQ-TU-2, REQ-TU-3: `t` asks the aide and `T` opens its panel, on every panel.
      if (key === "t" || key === "T") {
        if (aide === undefined && !aideMissing) {
          const err = await loadAide();
          if (err !== undefined && !aideMissing && key === "T") {
            status = daemonErrorText(err);
            return draw();
          }
        }
        if (aideMissing) {
          status = NO_AIDE_TEXT;
          return draw();
        }
        if (key === "t") {
          if (aide?.state === "off") {
            status = AIDE_OFF_TEXT;
            return draw();
          }
          prompt = { kind: "aide", label: "ask aide: ", value: settings.aide === "line" ? aideDraft : "", target: "aide" };
          return draw();
        }
        if (aideOpen) {
          closeAide();
          status = undefined;
          return draw();
        }
        if (machines) closeMachines();
        closePulses();
        goals = undefined;
        offersOpen = false;
        aideOpen = true;
        aideCursor = 0;
        aideScroll = 0;
        aideNoticeUntil = 0;
        proposedUntil = 0;
        status = undefined;
        draw();
        await Promise.all([loadAide(), loadAideLists()]);
        startAideTimers();
        return draw();
      }
      if (key === "o") {
        if (offersOpen) {
          offersOpen = false;
          status = undefined;
          return draw();
        }
        closeAide();
        if (machines) closeMachines();
        closePulses();
        goals = undefined;
        offersOpen = true;
        status = undefined;
        draw();
        return await loadOffers();
      }
      if (offersOpen) {
        if (key === "\x1b[A" || key === "k") return moveOffer(-1);
        if (key === "\x1b[B" || key === "j") return moveOffer(1);
        const step = selectedOffer;
        if (!step) return;
        // RL-4: a decided entry: u reverts it.
        if (step.startsWith("decided:")) {
          if (key !== "u") return;
          const rest = step.slice("decided:".length);
          const cut = rest.lastIndexOf(":");
          const [dStep, fp] = [rest.slice(0, cut), rest.slice(cut + 1)];
          try {
            const r = await client.revert(dStep, fp);
            status = `Reverted ${fp} to ${r.item.state}.`;
          } catch (e) {
            status = e instanceof Error ? e.message : String(e);
          }
          return await loadOffers();
        }
        // RL-4: a debrief: ⏎ says how to start it; nothing else applies.
        if (!offers.some((o) => o.step === step)) {
          if (key === "\r") {
            status = `Start it with: mesh debrief ${step}`;
            draw();
          }
          return;
        }
        if (key === "\r") {
          status = `accepting ${step}…`;
          draw();
          try {
            status = (await client.accept(step)).message;
          } catch (e) {
            status = e instanceof Error ? e.message : String(e);
          }
          return await loadOffers();
        }
        if (key === "d") {
          try {
            await client.decline(step);
            status = `Declined ${step}.`;
          } catch (e) {
            status = e instanceof Error ? e.message : String(e);
          }
          return await loadOffers();
        }
        return;
      }
      if (key === "m") {
        if (machines) {
          closeMachines();
          return draw();
        }
        goals = undefined;
        offersOpen = false;
        closePulses();
        closeAide();
        machines = true;
        draw();
        await loadFleet();
        if (machines && !fleetTimer) fleetTimer = setInterval(() => void (machines ? loadFleet() : undefined), 5_000);
        return;
      }
      if (key === "p") {
        if (pulsesOpen) {
          closePulses();
          status = undefined;
          return draw();
        }
        if (machines) closeMachines();
        closeAide();
        goals = undefined;
        offersOpen = false;
        pulsesOpen = true;
        status = undefined;
        draw();
        await loadPulses();
        if (pulsesOpen && !pulsesTimer) pulsesTimer = setInterval(() => void (pulsesOpen ? loadPulses() : undefined), 10_000);
        return;
      }
      if (key === "g") {
        if (machines) closeMachines();
        closePulses();
        closeAide();
        offersOpen = false;
        if (goals) goals = undefined;
        else {
          try {
            goals = await client.goals();
            status = undefined;
          } catch (e) {
            status = e instanceof Error ? e.message : String(e);
          }
        }
        return draw();
      }
      if (aideOpen) return await aidePanelKey(key);
      if (goals || machines || pulsesOpen) return;
      if (key === "\x1b[A" || key === "k") return move(-1);
      if (key === "\x1b[B" || key === "j") return move(1);
      if (key === "r") {
        status = "refreshing…";
        return void refresh(true);
      }
      if (key === "w") {
        // RL-58 T4: the next layout for this run (list → band → detail); `c` saves it.
        layout = nextLayout(layout, out.columns ?? 100);
        status = `layout: ${layout} for this run · c saves it`;
        screen.invalidate();
        return draw();
      }
      if (key === "c") {
        // RL-58 T1: the settings panel (Columns opens the column picker).
        settingsPanel = { cursor: 0 };
        status = undefined;
        return draw();
      }
      if (key === "/") {
        prompt = { kind: "find", label: "find: ", value: find ?? "", target: "" };
        find = prompt.value;
        return draw();
      }
      if (find !== undefined && (key === "\x1b" || key === "\x1b[D" || key === "\x1bOD")) {
        find = undefined;
        listTop = 0;
        return draw();
      }
      // ---------- RL-58 T2: i (next that waits), Z (all read) ----------
      if (key === "i") return nextWaitingKey();
      if (key === "Z") {
        const n = unread.size;
        markSeen([...unread]);
        status = n ? `marked ${n} read` : "nothing unread";
        return draw();
      }
      const s = current();
      if (!s) return;
      if (key === "z") {
        // RL-58 T2: mark this row's ✓ read (T3: on a FOR YOU item, z snoozes it).
        const was = unread.has(s.sid);
        markSeen([s.sid]);
        status = was ? `marked read: ${whoOf(s)}` : `nothing unread: ${whoOf(s)}`;
        return draw();
      }
      if (key === "\r") {
        // RL-54: a headless run's session has no terminal: Enter opens its watch view instead.
        if (s.kind === "print" && !s.pane) {
          let runs: RunFile[] = [];
          try {
            runs = await client.runs();
          } catch {
            // no runs: the refusal below
          }
          const run = runs.filter((r) => s.claudeSessionIds.includes(r.sessionId)).at(-1);
          if (run) return openWatch(run);
        }
        // RL-55 REQ-FU-8: Enter on an ended aide goes to the live aide, if there is one.
        const target = isAide(s) && s.state === "ended" ? aideSession() : s;
        if (!target) status = `the aide is ${aide?.state ?? "unknown"}`;
        else {
          const r = await jump(target, opts.env, leave, enter);
          status = r.message || undefined;
          // RL-58 T1: tmux switched panes; repaint all of it when this pane shows again.
          if (r.ok) screen.invalidate();
          // RL-58 T2: a session you jumped to is seen.
          if (r.ok) markSeen([target.sid]);
        }
        draw();
      } else if (key === "a") {
        const order = ["nudge", "chain", "off"] as const;
        const cur = s.autopilot ?? "nudge";
        const next = order[(order.indexOf(cur) + 1) % order.length] as "off" | "nudge" | "chain";
        try {
          await client.autopilot(s.sid, next);
          status = `autopilot ${next} for ${s.name ?? s.repo?.name ?? s.sid.slice(0, 8)}`;
        } catch (e) {
          status = e instanceof Error ? e.message : String(e);
        }
        await refresh();
      } else if (key === "n") {
        status = "looking for a ready step…";
        draw();
        try {
          status = (await client.next(s.sid)).message;
        } catch (e) {
          status = e instanceof Error ? e.message : String(e);
        }
        await refresh();
      } else if (key === "s") {
        prompt = { kind: "say", label: `say to ${s.name ?? s.repo?.name ?? s.sid.slice(0, 8)}: `, value: "", target: s.sid };
        draw();
      } else if (key === "x") {
        // RL-39: kill a stale suspended (Ctrl+Z) Claude, after a y.
        if (!s.suspended) {
          status = `x kills only a suspended (Ctrl+Z) session; ${whoOf(s)} is not`;
          return draw();
        }
        confirm = { kind: "kill", text: killConfirmText(s, Date.now()), sid: s.sid, who: whoOf(s) };
        draw();
      } else if (key === "U") {
        // RL-57 REQ-R-16: a row that cannot restart says why without asking.
        if (restarting !== undefined) {
          status = `a restart runs: ${restarting}`;
          return draw();
        }
        const installed = installedOf(daemonStatus)?.version;
        const why = upgradeRefusal(s, aide?.sid, installed);
        if (why) {
          status = refusalText(why, s, { installed });
          return draw();
        }
        confirm = { kind: "upgrade", text: upgradeConfirmText(s, installed), sid: s.sid, who: whoOf(s) };
        draw();
      } else if (key === "L") {
        prompt = { kind: "labels", label: `labels for ${whoOf(s)}: `, value: (s.labels ?? []).join(", "), target: s.sid };
        draw();
      }
    };

    input.on("data", onData);
    out.on("resize", onResize);
    enter();
    void refresh(true);
    void loadOffers();
    void loadAide().then(draw);
    opts.forYou?.(setForYou);
    void opts.escapeHint?.().then(
      (h) => {
        if (!h || stopped || status !== undefined) return;
        status = h.text;
        h.markShown();
        draw();
      },
      () => undefined,
    );
  });
}
