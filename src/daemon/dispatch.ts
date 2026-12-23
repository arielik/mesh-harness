// RL-67 Part A: the dispatch engine (docs/specs/RL-67.md). One text goes to 1 to 8 targets: a live session, or a
// checkout folder where a new Claude session starts. The rows of dispatch.db are the truth; every step is taken
// from them (`pump`), so a daemon restart goes on where it stopped and no target starts or gets the text twice.

import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isMainCheckout, type FoundCheckout, type GitRun } from "../core/checkouts.ts";
import { findGitDir } from "../core/git.ts";
import { isHidden, sessionLabel } from "../core/index.ts";
import {
  aideRoots,
  DISPATCH_CONFIRM_OVER,
  DISPATCH_NEW_MAX,
  dispatchName,
  DispatchRequest,
  dispatchText,
  isSlashText,
  NO_ROOTS_TEXT,
  type DispatchRepo,
  type DispatchRepos,
  type DispatchView,
  type HookEvent,
  type LaunchRequest,
  type Message,
  type Session,
} from "../protocol/index.ts";
import type { DispatchRow, DispatchStore, TargetRow } from "../store/index.ts";
import { HttpError } from "./http-error.ts";
import { checkoutsUnder, checkStale, type StaleCheckout } from "./repos.ts";

/** REQ-DP-13: a pasted text that Claude does not report within this time was not taken. */
export const DISPATCH_SEEN_MS = 20_000;
/** An idle session with no Stop for this long after the text: its turn was interrupted. */
export const DISPATCH_IDLE_MS = 30_000;
/** A dispatch leaves the list after this long. */
export const DISPATCH_OPEN_MS = 24 * 3_600_000;
/** A settled dispatch stays on the list this long; one with a failure, longer. */
export const DISPATCH_DONE_SHOW_MS = 60_000;
export const DISPATCH_FAILED_SHOW_MS = 10 * 60_000;
const KEEP_MS = 7 * 24 * 3_600_000;
/** The checkouts are scanned again after this long. */
const REPOS_MS = 10_000;

export const NOT_SEEN = "not seen at the prompt";
const INTERRUPTED_START = "interrupted: the daemon stopped during the start";

/** What starts a session (src/up.ts: `startFolderSession`, the code of `N`). */
export interface DispatchStart {
  dir: string;
  name: string;
  /** REQ-DP-9. */
  path?: string | undefined;
  tmuxSocket?: string | undefined;
  /** Records the pane; called as soon as tmux gave one. */
  launch(l: LaunchRequest): Promise<Session | null>;
}
export type StartSession = (o: DispatchStart) => Promise<{ session: string; pane: string; listed: boolean }>;

export interface DispatchDeps {
  open(): Promise<DispatchStore>;
  /** The file exists: open it at start. */
  exists(): boolean;
  now(): number;
  log(line: string): void;
  after(ms: number, fn: () => void): void;
  sessions(): readonly Session[];
  /** The aide's session and headless runs take no dispatch. */
  refused(sid: string): string | undefined;
  /** REQ-DP-1: the raw `aide` value of daemon.json, read at each use. */
  aideConfig(): unknown;
  git: GitRun;
  remoteName(dir: string): string | undefined;
  stale(): StaleCheckout;
  liveCount(): number;
  maxSessions(): number | undefined;
  upgradeHeld(): boolean;
  start: StartSession | undefined;
  launch(l: LaunchRequest): Promise<Session | undefined>;
  queue(sid: string, text: string): Message;
  message(id: number): Message | undefined;
  messagesLike(sid: string, text: string, since: number): Message[];
  deliver(sid: string): void;
  /** Why the daemon holds a message of this session back (REQ-DP-14). */
  blocked(sid: string): string | undefined;
  changed(): void;
}

interface Open {
  d: DispatchRow;
  targets: TargetRow[];
}

const settled = (t: TargetRow): boolean => t.state === "done" || t.state === "failed";
/** A new session that was not started yet. */
const waitsForStart = (t: TargetRow): boolean => t.state === "queued" && t.dir !== undefined && t.pane === undefined && t.sid === undefined;
const norm = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();

/** Claude reports no prompt for a command that only opens a panel (`/status`): it may have run, so the line says where to look. */
const notSeen = (d: DispatchRow, t: TargetRow): string => (t.dir !== undefined && isSlashText(d.text) ? `Claude reported no prompt for the command; look at ${t.pane}` : `${NOT_SEEN} (${t.pane})`);

export class Dispatches {
  private readonly deps: DispatchDeps;
  private store: DispatchStore | undefined;
  private opening: Promise<DispatchStore> | undefined;
  private open: Open[] = [];
  private working = false;
  private closed = false;
  private scan: { at: number; key: string; found: DispatchRepo[] } | undefined;

  constructor(deps: DispatchDeps) {
    this.deps = deps;
  }

  private async db(): Promise<DispatchStore> {
    this.opening ??= this.deps.open().then((s) => (this.store = s));
    try {
      return await this.opening;
    } catch (e) {
      this.opening = undefined;
      throw e;
    }
  }

  /** REQ-DP-17: at daemon start. */
  async load(): Promise<void> {
    if (!this.deps.exists()) return;
    const store = await this.db();
    // The daemon stopped while the file was opened.
    if (this.closed) return store.close();
    const now = this.deps.now();
    store.prune(now - KEEP_MS);
    this.open = store.since(now - DISPATCH_OPEN_MS).map((d) => ({ d, targets: store.targets(d.id) }));
    for (const o of this.open) for (const t of o.targets) if (t.state === "starting" && t.pane === undefined) this.fail(t, INTERRUPTED_START);
    this.pump();
    this.work();
  }

  close(): void {
    this.closed = true;
    this.store?.close();
    this.store = undefined;
  }

  // ---------- the repos ----------

  /** `GET /local/dispatch/repos`. */
  async repos(): Promise<DispatchRepos> {
    const roots = aideRoots(this.deps.aideConfig());
    const key = JSON.stringify(roots);
    const now = this.deps.now();
    if (!this.scan || this.scan.key !== key || now - this.scan.at > REPOS_MS) this.scan = { at: now, key, found: roots.length ? await this.list(roots) : [] };
    return { roots, repos: this.scan.found };
  }

  private async list(roots: readonly string[]): Promise<DispatchRepo[]> {
    const found = checkoutsUnder(roots);
    // RL-52: the HEAD time is read only for the checkouts of a repo that tie without it (no main checkout).
    const groups = new Map<string, FoundCheckout[]>();
    for (const c of found) if (c.repo) groups.set(c.repo.id, [...(groups.get(c.repo.id) ?? []), c]);
    const times = new Map<string, number>();
    for (const g of groups.values()) {
      if (g.length < 2 || g.some(isMainCheckout)) continue;
      await Promise.all(
        g.map(async (c) => {
          const r = await this.deps.git(c.dir, ["log", "-1", "--format=%ct", "HEAD"]).catch(() => undefined);
          const t = r?.stdout.trim() ?? "";
          if (r?.code === 0 && /^\d+$/.test(t)) times.set(c.dir, Number(t));
        }),
      );
    }
    return found.map((c) => {
      const branch = branchOf(c.dir);
      const headTime = times.get(c.dir);
      return { name: basename(c.dir), dir: c.dir, worktree: c.worktree, depth: c.depth, ...(c.repo ? { repo: c.repo } : {}), ...(branch ? { branch } : {}), ...(headTime !== undefined ? { headTime } : {}) };
    });
  }

  // ---------- a new dispatch ----------

  /** `POST /local/dispatch`: check, write the rows, answer; the starts and the pastes come after (REQ-DP-7). */
  async create(raw: unknown): Promise<{ id: number; targets: DispatchView["targets"] }> {
    const p = DispatchRequest.safeParse(raw);
    if (!p.success) throw new HttpError(400, p.error.issues[0]?.message ?? "expected {text, targets}", "dispatch-args");
    const req = p.data;
    const bad: string[] = [];
    const reasons: string[] = [];
    const rows: { name: string; dir?: string; sid?: string }[] = [];
    if (req.targets.some((t) => "dir" in t) && aideRoots(this.deps.aideConfig()).length === 0) throw new HttpError(409, NO_ROOTS_TEXT, "dispatch-no-roots");
    const known = req.targets.some((t) => "dir" in t) ? (await this.repos()).repos : [];
    for (const t of req.targets) {
      if ("dir" in t) {
        if (rows.some((r) => r.dir === t.dir)) bad.push(`${basename(t.dir)} is named twice`);
        else if (!known.some((r) => r.dir === t.dir)) bad.push(`${t.dir} is not a checkout under your repo folder`);
        rows.push({ name: basename(t.dir), dir: t.dir });
        continue;
      }
      const s = this.deps.sessions().find((x) => x.sid === t.sid && x.state !== "ended" && !isHidden(x));
      if (!s) {
        bad.push(`session ${t.sid.slice(0, 8)} is gone`);
        continue;
      }
      const no = this.deps.refused(s.sid) ?? (s.launching ? "is still starting" : undefined);
      if (no) bad.push(`${sessionLabel(s)} ${no}`);
      else if (rows.some((r) => r.sid === s.sid)) bad.push(`${sessionLabel(s)} is named twice`);
      else if (s.state === "needs_you") reasons.push(`${sessionLabel(s)} waits for your answer`);
      rows.push({ name: sessionLabel(s), sid: s.sid });
    }
    if (bad.length) throw new HttpError(409, bad.join("; "), "dispatch-target");
    const dirs = rows.flatMap((r) => (r.dir !== undefined ? [r.dir] : []));
    if (dirs.length) {
      if (!this.deps.start) throw new HttpError(409, "this daemon cannot start sessions", "dispatch-target");
      if (dirs.length > DISPATCH_NEW_MAX) throw new HttpError(409, `${dirs.length} new sessions; at most ${DISPATCH_NEW_MAX} in one go`, "dispatch-limit");
      const max = this.deps.maxSessions();
      const live = this.deps.liveCount() + this.open.flatMap((o) => o.targets).filter(waitsForStart).length;
      if (max !== undefined && live + dirs.length > max) throw new HttpError(409, `${live} sessions are live and maxSessions is ${max}`, "dispatch-limit");
      const cfg = this.deps.stale();
      const verdicts = await Promise.all(dirs.map(async (dir) => ({ dir, v: await checkStale(dir, this.deps.git, cfg, (d) => this.deps.remoteName(d)) })));
      for (const { dir, v } of verdicts) {
        if (!v.stale) continue;
        const text = `${basename(dir)} is ${v.stale.count} commits behind ${v.stale.ref}`;
        if (v.refuse) bad.push(text);
        else reasons.push(text);
      }
      if (bad.length) throw new HttpError(409, bad.join("; "), "dispatch-target");
    }
    if (rows.length > DISPATCH_CONFIRM_OVER) reasons.unshift(`${rows.length} targets`);
    if (reasons.length && req.confirmed !== true) throw new HttpError(409, reasons.join(" · "), "dispatch-confirm");
    const store = await this.db();
    const added = store.add({ at: this.deps.now(), text: req.text.trim(), path: req.path, tmuxSocket: req.tmuxSocket }, rows);
    const o: Open = { d: added.dispatch, targets: added.targets };
    this.open.push(o);
    this.deps.log(`dispatch d${o.d.id}: ${rows.length} targets, ${dirs.length} new sessions`);
    this.pump();
    this.work();
    return { id: o.d.id, targets: this.viewOf(o).targets };
  }

  // ---------- the starts ----------

  /** REQ-DP-7: the new sessions, one at a time, beside the request. */
  private work(): void {
    if (this.working || this.closed) return;
    this.working = true;
    void (async () => {
      for (;;) {
        if (this.closed || this.deps.upgradeHeld()) return;
        const o = this.open.find((x) => x.targets.some(waitsForStart));
        const t = o?.targets.find(waitsForStart);
        if (!o || !t) return;
        await this.startOne(o.d, t);
      }
    })()
      .catch((e: unknown) => this.deps.log(`dispatch: ${String(e)}`))
      .finally(() => (this.working = false));
  }

  private async startOne(d: DispatchRow, t: TargetRow): Promise<void> {
    const dir = t.dir as string;
    t.state = "starting";
    this.save(t);
    try {
      if (!this.deps.start) throw new Error("this daemon cannot start sessions");
      const r = await this.deps.start({
        dir,
        name: dispatchName(basename(dir)),
        path: d.path,
        tmuxSocket: d.tmuxSocket,
        launch: async (l) => {
          // The pane first: after this row is written, a restarted daemon still knows where the text belongs.
          t.pane = l.pane;
          t.paneSocket = l.tmuxSocket;
          this.save(t);
          return (await this.deps.launch(l)) ?? null;
        },
      });
      if (this.closed) return;
      if (!r.listed || t.pane === undefined) this.fail(t, `started in tmux session ${r.session}, but mesh could not record it; the text was not sent`);
    } catch (e) {
      if (this.closed) return;
      this.fail(t, e instanceof Error ? e.message : String(e));
    }
    this.pump();
  }

  // ---------- the rows ----------

  private save(t: TargetRow): void {
    t.at = this.deps.now();
    this.store?.save(t);
    this.deps.changed();
  }

  private fail(t: TargetRow, reason: string): void {
    t.state = "failed";
    t.reason = reason.replace(/\s+/g, " ").slice(0, 300);
    this.deps.log(`dispatch d${t.dispatch}.${t.n}: failed: ${t.reason}`);
    this.save(t);
  }

  private setWorking(t: TargetRow, promptId?: string): void {
    t.state = "working";
    t.reason = undefined;
    t.workingAt = this.deps.now();
    t.promptId = promptId;
    this.save(t);
  }

  /** The message of a target, queued once: after a crash between the two files it is found by its text. */
  private enqueue(d: DispatchRow, t: TargetRow, sid: string): void {
    const text = dispatchText(d.text, d.at, t.dir !== undefined);
    const taken = new Set(this.open.flatMap((o) => o.targets).flatMap((x) => (x.message !== undefined ? [x.message] : [])));
    const m = this.deps.messagesLike(sid, text, d.at).find((x) => !taken.has(x.id)) ?? this.deps.queue(sid, text);
    t.sid = sid;
    t.message = m.id;
    t.state = "queued";
    this.save(t);
    this.deps.deliver(sid);
  }

  /** One pass over the open rows: each goes as far as the sessions and the message queue allow. Safe to repeat. */
  pump(): void {
    const now = this.deps.now();
    for (const { d, targets } of this.open) for (const t of targets) if (!settled(t)) this.step(d, t, now);
    this.open = this.open.filter((o) => now - o.d.at < DISPATCH_OPEN_MS);
    if (this.open.some((o) => o.targets.some(waitsForStart))) this.work();
  }

  private step(d: DispatchRow, t: TargetRow, now: number): void {
    const sessions = this.deps.sessions();
    if (now - d.at >= DISPATCH_OPEN_MS) {
      if (t.state !== "working") this.fail(t, "not started within 24 hours");
      return;
    }
    if (t.state === "starting" && t.pane !== undefined) {
      const here = sessions.filter((s) => s.pane === t.pane && (s.tmuxSocket === undefined || t.paneSocket === undefined || s.tmuxSocket === t.paneSocket) && s.lastEventAt >= d.at);
      // REQ-DP-10: a hook came from the pane (only hooks set hooksVersion).
      const s = here.find((x) => x.state !== "ended" && x.launching !== true && x.hooksVersion !== undefined);
      if (s) return this.enqueue(d, t, s.sid);
      if (here.length > 0 && here.every((x) => x.state === "ended")) this.fail(t, "Claude ended before it took the text");
      return;
    }
    if (t.state === "queued" && t.sid !== undefined) {
      if (t.message === undefined) return this.enqueue(d, t, t.sid);
      const m = this.deps.message(t.message);
      if (!m) return this.fail(t, "the message is gone");
      if (m.state === "failed") return this.fail(t, m.error ?? "not delivered");
      if (m.state !== "delivered") return;
      // The Stop hook and the OpenCode plugin hand the text over; a paste must be seen (REQ-DP-13).
      if (m.method !== "paste") return this.setWorking(t);
      if (t.sentAt === undefined) {
        t.sentAt = m.deliveredAt ?? now;
        this.save(t);
        this.deps.after(DISPATCH_SEEN_MS + 100, () => {
          if (!this.closed) this.pump();
        });
      }
      if (now - t.sentAt >= DISPATCH_SEEN_MS) this.fail(t, NOT_SEEN);
      return;
    }
    if (t.state === "working") {
      const s = sessions.find((x) => x.sid === t.sid);
      if (!s || s.state === "ended") return this.fail(t, "the session ended before its turn did");
      const since = Math.max(s.stateSince ?? 0, t.workingAt ?? 0);
      if (s.state === "idle" && s.observed?.status === "idle" && now - since >= DISPATCH_IDLE_MS) this.fail(t, "interrupted");
    }
  }

  // ---------- the hooks ----------

  /** REQ-DP-13: the session took this prompt. A text that comes late (Claude held it) still counts. */
  onPrompt(sid: string, prompt: string, promptId: string | undefined): void {
    const text = norm(prompt);
    this.take(sid, promptId, (d, t) => norm(dispatchText(d.text, d.at, t.dir !== undefined)) === text);
  }

  /** A typed `/command` ran in the session (UserPromptExpansion names it without its arguments). */
  onCommand(sid: string, command: string, promptId: string | undefined): void {
    const name = command.replace(/^\//, "");
    this.take(sid, promptId, (d, t) => t.dir !== undefined && isSlashText(d.text) && d.text.trim().slice(1).split(/\s/, 1)[0] === name);
  }

  private take(sid: string, promptId: string | undefined, match: (d: DispatchRow, t: TargetRow) => boolean): void {
    for (const { d, targets } of this.open) {
      const t = targets.find((x) => x.sid === sid && (x.state === "queued" || (x.state === "failed" && x.reason === NOT_SEEN)) && match(d, x));
      if (t) return this.setWorking(t, promptId);
    }
  }

  /** The turn of the text ended. */
  onStop(sid: string, ev: Pick<HookEvent, "promptId">): void {
    for (const { targets } of this.open) {
      for (const t of targets) {
        if (t.sid !== sid || t.state !== "working") continue;
        if (t.promptId !== undefined && ev.promptId !== undefined && t.promptId !== ev.promptId) continue;
        t.state = "done";
        this.save(t);
      }
    }
  }

  // ---------- the view ----------

  /** REQ-DP-16: the dispatches the TUI shows, oldest first; no text. */
  view(): DispatchView[] {
    const now = this.deps.now();
    return this.open
      .filter(({ d, targets }) => {
        if (now - d.at >= DISPATCH_OPEN_MS) return false;
        if (targets.some((t) => !settled(t))) return true;
        const last = Math.max(...targets.map((t) => t.at));
        return now - last < (targets.some((t) => t.state === "failed") ? DISPATCH_FAILED_SHOW_MS : DISPATCH_DONE_SHOW_MS);
      })
      .map((o) => this.viewOf(o));
  }

  private viewOf(o: Open): DispatchView {
    return {
      id: o.d.id,
      at: o.d.at,
      targets: o.targets.map((t) => {
        const w = this.waits(t);
        const reason = t.state === "failed" && t.reason === NOT_SEEN && t.pane !== undefined ? notSeen(o.d, t) : (t.reason ?? w?.reason);
        return { name: t.name, state: w?.state ?? t.state, ...(reason ? { reason } : {}), ...(t.sid ? { sid: t.sid } : {}), ...(t.pane ? { pane: t.pane } : {}) };
      }),
    };
  }

  /** Why a target waits, from its session's state now. */
  private waits(t: TargetRow): { state: TargetRow["state"]; reason: string } | undefined {
    const s = this.deps.sessions().find((x) => x.state !== "ended" && (t.sid !== undefined ? x.sid === t.sid : t.pane !== undefined && x.pane === t.pane));
    if (t.state === "starting") return s?.launching && s.state === "needs_you" ? { state: "queued", reason: "trust question" } : undefined;
    if (t.state === "working") return s?.state === "needs_you" ? { state: "working", reason: "needs you" } : undefined;
    if (t.state !== "queued") return undefined;
    if (t.sid === undefined) return { state: "queued", reason: "waits to start" };
    if (t.sentAt !== undefined) return { state: "queued", reason: "sent" };
    const reason = this.deps.blocked(t.sid) ?? (s?.state === "needs_you" ? "waits for your answer there" : s?.suspended ? "suspended" : s?.state === "working" ? "busy" : undefined);
    return reason ? { state: "queued", reason } : undefined;
  }
}

/** The checked-out branch, from .git/HEAD; undefined when detached or unreadable. */
function branchOf(dir: string): string | undefined {
  try {
    const git = findGitDir(dir);
    return git ? /^ref: refs\/heads\/(.+)$/.exec(readFileSync(join(git, "HEAD"), "utf8").trim())?.[1] : undefined;
  } catch {
    return undefined;
  }
}
