// Session state (plan §3.1, §3.3). Pure: callers pass the clock and an id generator.
//
// Two inputs drive state: hook events (fast, but no Stop on interrupted turns and Notification
// timing quirks, spikes S1/S2) and `claude agents --json` observations (authoritative for
// busy/waiting/idle, spike S7). Sessions are bound by Claude pid so /clear, startup id switches and
// resume keep one stable `sid` (spike S9).

import type { AgentEntry, HookEvent, LineageHints, Needs, ParentVia, Repo, Session, SessionKind, SessionSubagents } from "../protocol/index.ts";

export interface Rules {
  /** Idle with an unfinished step for this long → stalled. */
  stallAfterMs: number;
  /** Working but the transcript hasn't changed for this long, and no shell runs → quiet flag. */
  quietAfterMs: number;
  /** No hooks, unchanged transcript and never seen by the reconciler for this long → ended (presumed). */
  presumedEndAfterMs: number;
  /** A reconciler observation older than this is not trusted over hooks. */
  observationFreshMs: number;
}

export const DEFAULT_RULES: Rules = {
  stallAfterMs: 5 * 60_000,
  quietAfterMs: 20 * 60_000,
  presumedEndAfterMs: 6 * 60 * 60_000,
  observationFreshMs: 15_000,
};

export interface Ctx {
  now: number;
  newId: () => string;
  rules?: Rules;
}

export interface Result {
  sessions: Session[];
  /** sids whose record changed. */
  changed: string[];
}

const PREVIEW = 240;

function preview(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW ? `${flat.slice(0, PREVIEW - 1)}…` : flat;
}

/** A turn that ends by asking the user something (spike S7: such sessions read `idle`). */
export function endsWithQuestion(text: string | undefined): boolean {
  if (!text) return false;
  const t = text.trim().replace(/[*_`)\]"'\s]+$/, "");
  return t.endsWith("?");
}

function blank(sid: string, cwd: string, now: number, kind: SessionKind): Session {
  return {
    sid,
    claudeSessionIds: [],
    cwd,
    kind,
    state: "idle",
    quiet: false,
    startedAt: now,
    lastEventAt: now,
    turns: 0,
    humanPrompts: 0,
    seenByReconciler: false,
  };
}

function addClaudeId(s: Session, id: string | undefined): void {
  if (!id) return;
  const i = s.claudeSessionIds.indexOf(id);
  if (i === s.claudeSessionIds.length - 1 && i >= 0) return;
  if (i >= 0) s.claudeSessionIds.splice(i, 1);
  s.claudeSessionIds.push(id);
}

function revive(s: Session): void {
  if (s.state !== "ended") return;
  s.state = "idle";
  delete s.endedAt;
  delete s.endedReason;
  delete s.needs;
}

function setNeeds(s: Session, needs: Needs): void {
  s.state = "needs_you";
  s.needs = needs;
  s.quiet = false;
}

function setIdle(s: Session): void {
  s.state = "idle";
  delete s.needs;
  s.quiet = false;
}

function setWorking(s: Session): void {
  s.state = "working";
  delete s.needs;
}

function end(s: Session, now: number, reason: string): void {
  s.state = "ended";
  delete s.suspended;
  s.endedAt = now;
  s.endedReason = reason;
  delete s.needs;
  s.quiet = false;
}

/** Find (or create) the session a hook belongs to. Returns a mutable copy and whether it is new. */
function bind(sessions: Session[], ev: HookEvent, ctx: Ctx): { s: Session; index: number } {
  let index = sessions.findIndex((x) => x.claudeSessionIds.includes(ev.claudeSessionId) && x.state !== "ended");
  if (index < 0 && ev.pid !== undefined && ev.agent !== "opencode") {
    // Same live process and folder: /clear or a startup id switch (spike S9). Not for OpenCode: one
    // OpenCode server hosts many sessions, each with its own id.
    index = sessions.findIndex((x) => x.agent !== "opencode" && x.pid === ev.pid && x.cwd === ev.cwd && x.state !== "ended");
  }
  if (index < 0) {
    // Resume of a known (ended) session: newest match wins.
    for (let i = sessions.length - 1; i >= 0; i--) {
      if (sessions[i]?.claudeSessionIds.includes(ev.claudeSessionId)) {
        index = i;
        break;
      }
    }
  }
  if (index < 0 && ev.pane !== undefined) {
    // The first hook from a window `mesh run` opened takes over its placeholder.
    index = sessions.findIndex((x) => x.launching && x.state !== "ended" && samePane(x, ev.pane, ev.tmuxSocket));
  }
  if (index >= 0) {
    const existing = sessions[index] as Session;
    return { s: structuredClone(existing), index };
  }
  return { s: blank(ctx.newId(), ev.cwd, ev.at, "unknown"), index: -1 };
}

function samePane(s: Session, pane: string | undefined, socket: string | undefined): boolean {
  return pane !== undefined && s.pane === pane && (s.tmuxSocket === undefined || socket === undefined || s.tmuxSocket === socket);
}

/** A placeholder another record took over: ended, and hidden from the list (see `isHidden`). */
function retire(s: Session, now: number): void {
  end(s, now, "started");
}

function put(sessions: Session[], s: Session, index: number): Session[] {
  const next = sessions.slice();
  if (index >= 0) next[index] = s;
  else next.push(s);
  return next;
}

export function applyHook(sessions: Session[], ev: HookEvent, ctx: Ctx): Result {
  const bound = bind(sessions, ev, ctx);
  const { s, index } = bound;
  const wasLaunching = s.launching === true;
  delete s.launching;
  if (wasLaunching) {
    // Claude started: from here on the hooks drive the state (the placeholder's is a guess).
    s.kind = "interactive";
    setIdle(s);
  }
  // A placeholder for this pane that another record took over (the reconciler saw Claude first).
  const retired: string[] = [];
  if (ev.pane !== undefined) {
    sessions = sessions.map((x, i) => {
      if (i === index || !x.launching || x.state === "ended" || !samePane(x, ev.pane, ev.tmuxSocket)) return x;
      const y = structuredClone(x);
      retire(y, ctx.now);
      retired.push(y.sid);
      return y;
    });
  }

  if (ev.agent === "opencode") s.agent = "opencode";
  if (ev.pluginVersion !== undefined) s.pluginVersion = ev.pluginVersion;
  // A SessionEnd of `/clear` names the old conversation (its id and transcript); async hooks can bring it
  // after the new conversation's SessionStart, so it must not take either back (review r1 S-1).
  const clearEnd = ev.kind === "SessionEnd" && ev.reason === "clear";
  if (!clearEnd) addClaudeId(s, ev.claudeSessionId);
  if (ev.pid !== undefined) s.pid = ev.pid;
  // RL-37: a hook ran, so the process runs again (fg).
  delete s.suspended;
  if (ev.pane !== undefined) s.pane = ev.pane;
  if (ev.tmuxSocket !== undefined) s.tmuxSocket = ev.tmuxSocket;
  if (ev.transcriptPath !== undefined && !clearEnd) s.transcriptPath = ev.transcriptPath;
  // RL-62 REQ-62-30: the context in use belongs to the transcript it was read from; a new one
  // (`/clear` writes a new file) or a SessionStart after `/clear` starts again at "—".
  if (s.ctxPath !== undefined && s.transcriptPath !== undefined && s.transcriptPath !== s.ctxPath) clearCtx(s);
  if (ev.kind === "SessionStart" && ev.source === "clear") clearCtx(s);
  if (ev.model !== undefined) {
    s.model = ev.model;
    s.modelAt = ev.at;
  }
  if (ev.effort !== undefined) s.effort = ev.effort;
  if (ev.permissionMode !== undefined) s.permissionMode = ev.permissionMode;
  if (ev.autopilot !== undefined && s.autopilot === undefined) s.autopilot = ev.autopilot;
  if (ev.cwd) s.cwd = ev.cwd;
  s.lastEventAt = Math.max(s.lastEventAt, ev.at);
  if (ev.hooksVersion !== undefined) s.hooksVersion = ev.hooksVersion;

  // Async hooks can arrive out of order (a UserPromptSubmit after the Stop that ended its turn, or
  // after SessionEnd). A hook that certainly ran before the hook that set the current state still
  // updates counters and metadata, but not the state.
  const [ranFrom, ranBy] = ev.sentWindow ?? [ev.at, ev.at];
  // Strictly earlier: hooks received in the same millisecond, in order, all apply.
  const stale = s.stateAt !== undefined && ranBy < s.stateAt;
  const before = { state: s.state, needs: s.needs };

  switch (ev.kind) {
    case "SessionStart":
      if (stale) break;
      revive(s);
      if (s.state !== "working") setIdle(s);
      break;
    case "UserPromptSubmit":
      if (!stale) {
        revive(s);
        setWorking(s);
        s.quiet = false;
        delete s.asked;
      }
      s.lastTurnStartAt = Math.max(s.lastTurnStartAt ?? 0, ranFrom);
      s.turns += 1;
      if (!ev.delivered) {
        s.humanPrompts += 1;
        if (!stale) {
          // A person stepped in: autopilot starts counting again.
          delete s.nudges;
          delete s.escalated;
        }
      }
      break;
    case "Notification":
      if (stale) break;
      if (ev.notificationType === "permission_prompt") setNeeds(s, "permission");
      else if (ev.notificationType === "question" || ev.notificationType === "agent_error") {
        // OpenCode: a question form is open, or the turn failed. Both wait for the person.
        setNeeds(s, ev.notificationType === "question" ? "question" : "input");
        const msg = preview(ev.lastAssistantMessage);
        if (msg !== undefined) s.lastMessage = msg;
      } else if (ev.notificationType === "agent_needs_input" || ev.notificationType?.startsWith("elicitation_dialog"))
        setNeeds(s, "input");
      // idle_prompt means "finished about 60 s ago" (spike S2): no state change.
      break;
    case "Stop": {
      s.lastStopAt = Math.max(s.lastStopAt ?? 0, ev.at);
      if (stale) break;
      const msg = preview(ev.lastAssistantMessage);
      if (msg !== undefined) s.lastMessage = msg;
      if (ev.shells !== undefined) setShells(s, ev.shells);
      // RL-45 REQ-AS-7: the aide's question in its answer does not need the person.
      if (s.role !== "aide" && (s.asked || endsWithQuestion(ev.lastAssistantMessage))) setNeeds(s, "question");
      // The turn ended with a command still running (sent to the background): still at work.
      else if (runsShells(s)) setWorking(s);
      else setIdle(s);
      break;
    }
    case "Resume":
      // The person answered the prompt (OpenCode): the turn goes on.
      if (!stale && s.state === "needs_you") setWorking(s);
      break;
    case "SessionEnd":
      // /clear is followed by a SessionStart with a new id on the same pid (spike S9).
      if (ev.reason !== "clear") end(s, ev.at, ev.reason ?? "ended");
      break;
  }
  const setsState =
    !stale &&
    (ev.kind === "SessionStart" ||
      ev.kind === "UserPromptSubmit" ||
      ev.kind === "Stop" ||
      (ev.kind === "SessionEnd" && ev.reason !== "clear") ||
      ((ev.kind === "Notification" || ev.kind === "Resume") && (s.state !== before.state || s.needs !== before.needs)));
  if (setsState) s.stateAt = Math.max(s.stateAt ?? 0, ranFrom);
  return { sessions: put(sessions, s, index), changed: [s.sid, ...retired] };
}

function kindOf(entry: AgentEntry): SessionKind {
  return entry.kind === "interactive" || entry.kind === "background" ? entry.kind : "unknown";
}

function setShells(s: Session, n: number): void {
  if (n > 0) s.shells = n;
  else delete s.shells;
}

/** The session's Claude runs a Bash tool command right now (the last sample said so). */
export function runsShells(s: Session): boolean {
  return (s.shells ?? 0) > 0;
}

function applyEntry(s: Session, e: AgentEntry, now: number, shells?: number, stopped?: boolean): void {
  s.seenByReconciler = true;
  // RL-37: a process stopped by job control (Ctrl+Z); unknown (no /proc) leaves the flag as it is.
  if (stopped === true) s.suspended = true;
  else if (stopped === false || e.pid === undefined) delete s.suspended;
  // A headless run's session (RL-7 `print`) keeps its kind for the same process: `claude agents`
  // lists a `-p` process as interactive. Another pid (a resumed session) takes the entry's kind.
  const keepPrint = s.kind === "print" && e.pid !== undefined && e.pid === s.pid;
  s.kind = keepPrint ? "print" : kindOf(e);
  if (e.pid !== undefined) s.pid = e.pid;
  if (e.name !== undefined) s.name = e.name;
  if (e.id !== undefined) s.bgId = e.id;
  if (e.cwd && !s.cwd) s.cwd = e.cwd;
  addClaudeId(s, e.sessionId);
  s.observed = { at: now };
  if (e.status !== undefined) s.observed.status = e.status;
  if (shells !== undefined) setShells(s, shells);
  if (e.waitingFor !== undefined) s.observed.waitingFor = e.waitingFor;
  if (e.state !== undefined) s.observed.state = e.state;

  if (e.pid !== undefined && e.status !== undefined) {
    revive(s);
    if (e.status === "busy") {
      setWorking(s);
    } else if (e.status === "waiting") {
      const w = e.waitingFor ?? "";
      setNeeds(s, w === "permission prompt" ? "permission" : w === "dialog open" ? "dialog" : "input");
    } else if (e.status === "idle") {
      // A question asked in plain text also reads idle; keep it (spike S7).
      if (s.state === "needs_you" && s.needs === "question") return;
      // Stalled is idle that has lasted (applyTick): an idle reading keeps it. Setting idle here made the
      // row flip between stalled (each tick) and idle (each reconcile) and sent session.stalled again each time.
      if (s.state === "stalled" && !runsShells(s)) return;
      // A command still running under Claude: the session is at work, not free.
      if (runsShells(s)) setWorking(s);
      else setIdle(s);
    }
    return;
  }
  // Background session without a live process.
  switch (e.state) {
    case "working":
      revive(s);
      setWorking(s);
      break;
    case "blocked":
      revive(s);
      setNeeds(s, "input");
      break;
    case "done":
      revive(s);
      if (!(s.state === "needs_you" && s.needs === "question")) setIdle(s);
      break;
    case "failed":
    case "stopped":
      if (s.state !== "ended") end(s, now, e.state);
      break;
  }
}

/** RL-37: the `endedReason` of a record merged into another record of the same process (hidden). */
export const DUPLICATE_REASON = "duplicate";

/**
 * Apply one full `claude agents --json --all` listing. Sessions previously seen by the reconciler
 * whose process is no longer listed have ended (crash without SessionEnd included). `shells`: the
 * Bash tool commands each listed Claude pid runs now (a pid absent: unknown, the last count stays).
 * RL-37: `stopped`: whether each listed pid is stopped by job control (absent: unknown). Two live
 * records of one listed Claude process are merged into one (see `mergeDuplicates`).
 */
export function applyObservation(
  sessions: Session[],
  entries: AgentEntry[],
  ctx: Ctx,
  shells?: ReadonlyMap<number, number>,
  stopped?: ReadonlyMap<number, boolean>,
): Result {
  const next = sessions.map((x) => structuredClone(x));
  const changed = new Set<string>();
  const touched = new Set<string>();

  for (const e of entries) {
    let s =
      (e.pid !== undefined ? next.find((x) => x.pid === e.pid && x.state !== "ended") : undefined) ??
      (e.sessionId ? next.find((x) => x.claudeSessionIds.includes(e.sessionId as string)) : undefined) ??
      (e.id ? next.find((x) => x.bgId === e.id) : undefined);
    if (!s) {
      // Ended background sessions linger in the list; don't resurrect what we never tracked.
      if (e.pid === undefined && (e.state === "stopped" || e.state === "failed" || e.state === "done")) continue;
      // A window `mesh run` opened in this folder: the Claude now running there is its session.
      const placeholders = e.pid !== undefined && e.cwd ? next.filter((x) => x.launching && x.state !== "ended" && x.cwd === e.cwd) : [];
      if (placeholders.length === 1) {
        s = placeholders[0] as Session;
        delete s.launching;
        if (s.state === "needs_you" && s.needs === "dialog") setWorking(s);
      } else {
        s = blank(ctx.newId(), e.cwd ?? "", e.startedAt ?? ctx.now, kindOf(e));
        next.push(s);
      }
    }
    const before = JSON.stringify(s);
    applyEntry(s, e, ctx.now, e.pid !== undefined ? shells?.get(e.pid) : undefined, e.pid !== undefined ? stopped?.get(e.pid) : undefined);
    touched.add(s.sid);
    if (JSON.stringify(s) !== before) changed.add(s.sid);
  }

  const livePids = new Set(entries.filter((e) => e.pid !== undefined).map((e) => e.pid));
  for (const sid of mergeDuplicates(next, livePids as Set<number>, ctx.now)) changed.add(sid);
  for (const s of next) {
    if (touched.has(s.sid) || s.state === "ended" || !s.seenByReconciler) continue;
    if (s.pid !== undefined && !livePids.has(s.pid)) {
      end(s, ctx.now, "process exited");
      changed.add(s.sid);
    }
  }
  return { sessions: next, changed: [...changed] };
}

/**
 * RL-37: a Claude process has one session. When two live Claude Code records hold the same listed
 * pid (a hook made a second record while the first had another folder, say), the record that holds
 * a step survives, else the one the reconciler saw, else the one with the newest event; it gains the
 * other's Claude session ids and the name, labels, accept rule and autopilot it lacks. The other ends
 * as `DUPLICATE_REASON`, loses its ids and is hidden. A group where more than one record holds a step
 * is left as it is.
 * Mutates `next`; returns the sids it changed.
 */
function mergeDuplicates(next: Session[], livePids: ReadonlySet<number>, now: number): string[] {
  const byPid = new Map<number, Session[]>();
  for (const s of next) {
    if (s.state === "ended" || s.launching || s.agent === "opencode" || s.pid === undefined || !livePids.has(s.pid)) continue;
    const list = byPid.get(s.pid) ?? [];
    list.push(s);
    byPid.set(s.pid, list);
  }
  const changed: string[] = [];
  for (const group of byPid.values()) {
    if (group.length < 2) continue;
    // The hub knows one holder of a step; with two records holding steps, which one it is is unknown here.
    if (group.filter((s) => s.step !== undefined).length > 1) continue;
    const rank = (s: Session) => (s.step !== undefined ? 2 : 0) + (s.seenByReconciler ? 1 : 0);
    const keep = [...group].sort((a, b) => rank(b) - rank(a) || b.lastEventAt - a.lastEventAt || (a.sid < b.sid ? -1 : 1))[0] as Session;
    for (const dup of group) {
      if (dup === keep) continue;
      for (const id of dup.claudeSessionIds) if (!keep.claudeSessionIds.includes(id)) keep.claudeSessionIds.push(id);
      if (keep.name === undefined && dup.name !== undefined) keep.name = dup.name;
      if (keep.labels === undefined && dup.labels !== undefined) keep.labels = dup.labels;
      if (keep.accept === undefined && dup.accept !== undefined) keep.accept = dup.accept;
      if (keep.autopilot === undefined && dup.autopilot !== undefined) keep.autopilot = dup.autopilot;
      end(dup, now, DUPLICATE_REASON);
      // Its ids now belong to the survivor: a later resume of one of them must not revive this record.
      dup.claudeSessionIds = [];
      changed.push(dup.sid);
    }
    changed.push(keep.sid);
  }
  return changed;
}

export interface Launch {
  pane: string;
  tmuxSocket?: string | undefined;
  cwd: string;
  name?: string | undefined;
  step?: string | undefined;
  agent?: "claude" | "opencode" | undefined;
}

/**
 * `mesh run` opened a tmux window for Claude. Until Claude's first hook arrives (it may sit at the
 * folder trust prompt, which runs no hooks), list the window as a placeholder bound to its pane.
 */
export function applyLaunch(sessions: Session[], l: Launch, ctx: Ctx): Result {
  if (sessions.some((x) => x.state !== "ended" && samePane(x, l.pane, l.tmuxSocket))) return { sessions, changed: [] };
  const s = blank(ctx.newId(), l.cwd, ctx.now, "interactive");
  s.launching = true;
  s.state = "working";
  s.pane = l.pane;
  if (l.tmuxSocket) s.tmuxSocket = l.tmuxSocket;
  if (l.name) s.name = l.name;
  if (l.step) s.step = l.step;
  if (l.agent === "opencode") s.agent = "opencode";
  return { sessions: [...sessions, s], changed: [s.sid] };
}

/** Claude Code's folder trust prompt, as it reads on screen. */
export function isTrustPrompt(screen: string): boolean {
  return /trust this folder|Do you trust the files in this folder/i.test(screen);
}

/**
 * What a placeholder's pane shows: `undefined` when the pane is gone (the window closed, or Claude
 * exited at the prompt), else its text.
 */
export function applyLaunchScreen(sessions: Session[], sid: string, screen: string | undefined, ctx: Ctx): Result {
  const i = sessions.findIndex((x) => x.sid === sid);
  const orig = sessions[i];
  if (!orig?.launching || orig.state === "ended") return { sessions, changed: [] };
  const s = structuredClone(orig);
  if (screen === undefined) end(s, ctx.now, "window closed before Claude started");
  else if (isTrustPrompt(screen)) setNeeds(s, "dialog");
  // OpenCode creates its session with the first prompt: until then the window waits for one.
  else if (s.agent === "opencode") setIdle(s);
  else setWorking(s);
  if (JSON.stringify(s) === JSON.stringify(orig)) return { sessions, changed: [] };
  return { sessions: put(sessions, s, i), changed: [sid] };
}

/** Records the list never shows: placeholders that ended (taken over, or their window closed), and RL-37 merged duplicates. */
export function isHidden(s: Session): boolean {
  return s.state === "ended" && (s.launching === true || s.endedReason === DUPLICATE_REASON);
}

/** RL-62 REQ-62-30: CTX back to "—" (a new transcript, or `/clear`). */
function clearCtx(s: Session): void {
  delete s.ctxTokens;
  delete s.ctxPath;
}

/**
 * Record the transcript file's modification time (daemon stats it every 30 s) and, when the daemon
 * read it (`ctx`), the context the session uses now (`ctxTokens`, from the transcript's end, with
 * `ctxPath`, the transcript it came from). RL-62 REQ-62-30: a read that found no usage record keeps
 * the last value while `ctx.path` is still `ctxPath` (a long run of non-message records); from
 * another path (a new transcript after `/clear`) it removes it. `ctx.model`, the model of that last
 * call, replaces `model` (a `/model` switch sends no hook), unless a hook named a model after it
 * (a resume with another model). A hook's `[1m]` suffix, which transcripts leave out, stays.
 */
export function applyTranscriptMtime(sessions: Session[], sid: string, mtime: number, ctx?: { tokens: number | undefined; path?: string | undefined; model?: string | undefined; at?: number | undefined }): Result {
  const i = sessions.findIndex((s) => s.sid === sid);
  const cur = sessions[i];
  if (i < 0 || !cur) return { sessions, changed: [] };
  const s: Session = { ...cur, transcriptMtime: mtime };
  if (ctx !== undefined) {
    if (ctx.tokens !== undefined) {
      s.ctxTokens = ctx.tokens;
      if (ctx.path !== undefined) s.ctxPath = ctx.path;
      else delete s.ctxPath;
    } else if (ctx.path === undefined || s.ctxPath !== ctx.path) clearCtx(s);
    const older = s.modelAt !== undefined && (ctx.at === undefined || ctx.at < s.modelAt);
    if (ctx.model !== undefined && !older && ctx.model !== s.model?.replace(/\[[^\]]*\]$/, "")) s.model = ctx.model;
  }
  if (s.model === cur.model && s.transcriptMtime === cur.transcriptMtime && s.ctxTokens === cur.ctxTokens && s.ctxPath === cur.ctxPath) return { sessions, changed: [] };
  return { sessions: put(sessions, s, i), changed: [sid] };
}

/** RL-62: what the daemon learnt of a session's lineage (src/daemon/lineage.ts). */
export interface ParentUpdate {
  /** The signals read on its first hook; stored once. */
  hints?: LineageHints | undefined;
  /** The session that started it, and how that was found. */
  parent?: string | undefined;
  parentVia?: ParentVia | undefined;
  /** REQ-62-23: its transcript says `entrypoint: sdk-cli`, or its command line has `-p`/`--print`. */
  print?: boolean | undefined;
}

/**
 * RL-62 REQ-62-20, 23: store a session's lineage hints (once), its parent (once set it stays; never
 * itself) and, for a linked child that runs `claude -p`, `kind: print` (`applyEntry` keeps `print` for
 * the same pid, though `claude agents` lists a `-p` process as interactive).
 */
export function applyParent(sessions: Session[], sid: string, u: ParentUpdate): Result {
  const i = sessions.findIndex((s) => s.sid === sid);
  const cur = sessions[i];
  if (i < 0 || !cur) return { sessions, changed: [] };
  const s: Session = { ...cur };
  if (u.hints !== undefined && s.lineageHints === undefined) s.lineageHints = u.hints;
  if (u.parent !== undefined && u.parent !== sid && s.parent === undefined) {
    s.parent = u.parent;
    if (u.parentVia !== undefined) s.parentVia = u.parentVia;
  }
  if (u.print === true && s.parent !== undefined) s.kind = "print";
  if (s.lineageHints === cur.lineageHints && s.parent === cur.parent && s.parentVia === cur.parentVia && s.kind === cur.kind) return { sessions, changed: [] };
  return { sessions: put(sessions, s, i), changed: [sid] };
}

/**
 * RL-62 REQ-62-24: set each session's running Task subagents (`bySid`, from `runningSubagents`);
 * sessions absent from it, and ended ones, have none.
 */
export function applySubagents(sessions: Session[], bySid: ReadonlyMap<string, SessionSubagents>): Result {
  const changed: string[] = [];
  const next = sessions.map((cur) => {
    const want = cur.state === "ended" ? undefined : bySid.get(cur.sid);
    const same = want === undefined ? cur.subagents === undefined : cur.subagents !== undefined && cur.subagents.running === want.running && cur.subagents.types.join("\n") === want.types.join("\n");
    if (same) return cur;
    const s: Session = { ...cur };
    if (want === undefined) delete s.subagents;
    else s.subagents = { running: want.running, types: [...want.types] };
    changed.push(s.sid);
    return s;
  });
  return { sessions: changed.length ? next : sessions, changed };
}

/** RL-7: what the daemon knows of a headless run when it registers or binds the run's session. */
export interface RunSessionInput {
  /** The `--session-id` the daemon passed to `claude -p`. */
  claudeSessionId: string;
  /** The pid of the started `claude` process. */
  pid: number;
  /** The run's worktree. */
  cwd: string;
  step: string;
  repo?: Repo | undefined;
  /**
   * A live session (found by pid) to bind instead of the session of `claudeSessionId` (a tool call
   * from the run's process whose session a hook registered under another id).
   */
  sid?: string | undefined;
}

/**
 * RL-7: the daemon registers a headless run's session itself, without hooks. The session of
 * `r.claudeSessionId` is reused (a live one first, else the newest ended one, revived) or created;
 * with `r.sid` that session is bound instead (the run's Claude session id is added to it). The
 * session is `working`, `kind: "print"`, holds `r.step`, and has the run's pid and worktree and no
 * pane. `stateAt` is left as it is, so a later hook is never treated as stale against this.
 */
export function applyRunSession(sessions: Session[], r: RunSessionInput, ctx: Ctx): Result {
  const own = r.sid !== undefined ? sessions.findIndex((x) => x.sid === r.sid && x.state !== "ended") : -1;
  if (own >= 0) {
    // A live session a hook registered for the run's process: it takes the step and the run's id.
    const s = structuredClone(sessions[own] as Session);
    if (!s.claudeSessionIds.includes(r.claudeSessionId)) s.claudeSessionIds.push(r.claudeSessionId);
    s.step = r.step;
    delete s.nudges;
    delete s.escalated;
    return { sessions: put(sessions, s, own), changed: [s.sid] };
  }
  let index = sessions.findIndex((x) => x.claudeSessionIds.includes(r.claudeSessionId) && x.state !== "ended");
  if (index < 0) {
    for (let i = sessions.length - 1; i >= 0; i--) {
      if (sessions[i]?.claudeSessionIds.includes(r.claudeSessionId)) {
        index = i;
        break;
      }
    }
  }
  const s = index >= 0 ? structuredClone(sessions[index] as Session) : blank(ctx.newId(), r.cwd, ctx.now, "print");
  revive(s);
  if (!s.claudeSessionIds.includes(r.claudeSessionId)) s.claudeSessionIds.push(r.claudeSessionId);
  setWorking(s);
  s.kind = "print";
  s.pid = r.pid;
  s.cwd = r.cwd;
  s.step = r.step;
  if (r.repo) s.repo = r.repo;
  s.lastEventAt = Math.max(s.lastEventAt, ctx.now);
  delete s.nudges;
  delete s.escalated;
  delete s.pane;
  delete s.tmuxSocket;
  delete s.launching;
  return { sessions: put(sessions, s, index), changed: [s.sid] };
}

/** RL-7: end these sessions (a headless run ended); sessions already ended stay as they are. */
export function endSessions(sessions: Session[], sids: ReadonlySet<string>, reason: string, ctx: Ctx): Result {
  const changed: string[] = [];
  const next = sessions.map((x) => {
    if (!sids.has(x.sid) || x.state === "ended") return x;
    const s = structuredClone(x);
    end(s, ctx.now, reason);
    changed.push(s.sid);
    return s;
  });
  return { sessions: changed.length ? next : sessions, changed };
}

/**
 * Time-based rules: quiet flag, stalled, presumed end. RL-7: sessions in `keep` (a running headless
 * run's sessions) are never stalled or presumed ended; the run's end ends them. Sessions in `noStall`
 * (a debrief step's session: it waits for its person by design) are never stalled; one stalled
 * already goes back to idle.
 */
export function applyTick(sessions: Session[], ctx: Ctx, keep?: ReadonlySet<string>, noStall?: ReadonlySet<string>): Result {
  const rules = ctx.rules ?? DEFAULT_RULES;
  const changed: string[] = [];
  const next = sessions.map((orig) => {
    if (orig.state === "ended") return orig;
    const s = structuredClone(orig);
    const activity = Math.max(s.lastEventAt, s.transcriptMtime ?? 0);
    if (s.state === "working") {
      // A long command (a build, a test run, a wait) writes nothing to the transcript while it runs.
      const quiet = s.transcriptMtime !== undefined && ctx.now - activity > rules.quietAfterMs && !runsShells(s);
      s.quiet = quiet;
    } else {
      s.quiet = false;
    }
    const kept = keep?.has(s.sid) === true;
    const mayStall = !kept && noStall?.has(s.sid) !== true;
    if (!mayStall && s.state === "stalled") s.state = "idle";
    if (mayStall && s.state === "idle" && s.step !== undefined && !runsShells(s) && ctx.now - (s.lastStopAt ?? s.lastEventAt) > rules.stallAfterMs) {
      s.state = "stalled";
    }
    if (!kept && !s.seenByReconciler && ctx.now - activity > rules.presumedEndAfterMs) {
      end(s, ctx.now, "presumed ended");
    }
    if (JSON.stringify(s) !== JSON.stringify(orig)) {
      changed.push(s.sid);
      return s;
    }
    return orig;
  });
  return { sessions: next, changed };
}

/** Is a fresh reconciler observation telling us the prompt is free (idle, no dialog)? Plan §6.4. */
export function promptIsFree(s: Session, now: number, rules: Rules = DEFAULT_RULES): boolean {
  const o = s.observed;
  if (!o || now - o.at > rules.observationFreshMs) return false;
  return o.status === "idle" && o.waitingFor === undefined;
}

/** Find a session by a user-facing selector: sid prefix, bg id, name, pane, repo name or cwd basename. */
export function findSession(sessions: Session[], selector: string): Session | undefined {
  const q = selector.toLowerCase();
  // RL-37: a suspended session loses to a running one of the same name (names are often reused).
  const live = sessions.filter((s) => s.state !== "ended").sort((a, b) => Number(a.suspended === true) - Number(b.suspended === true));
  // RL-45 REQ-AS-10: `aide` names the live role session before any other match.
  if (q === "aide") {
    const role = live.find((s) => s.role === "aide");
    if (role) return role;
  }
  const exact = (s: Session) =>
    s.sid === selector ||
    s.bgId === selector ||
    s.pane === selector ||
    s.claudeSessionIds.at(-1) === selector ||
    s.name?.toLowerCase() === q ||
    s.repo?.name === q;
  return (
    live.find(exact) ??
    live.find((s) => s.sid.startsWith(selector) || s.claudeSessionIds.some((id) => id.startsWith(selector))) ??
    live.find((s) => s.cwd.toLowerCase().endsWith(`/${q}`))
  );
}

/** Short human label: Claude session name, else repo name, else the folder name. */
export function sessionLabel(s: Session): string {
  if (s.name) return s.name;
  if (s.repo) return s.repo.name;
  const parts = s.cwd.split("/").filter(Boolean);
  return parts.at(-1) ?? s.sid.slice(0, 8);
}

/** What a needs-you session waits for, in words. */
export function needsLabel(s: Session): string {
  switch (s.needs) {
    case "permission":
      return "permission";
    case "question":
      return s.lastMessage ? `asks: ${s.lastMessage}` : "asked a question";
    case "dialog":
      return s.launching ? "accept Claude's folder trust prompt" : "dialog open (workspace trust?)";
    case "input":
      return "waiting for input";
    default:
      return "needs you";
  }
}
