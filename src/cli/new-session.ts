// RL-56 F2: start Claude Code in a folder in a new tmux session (plan docs/plans/2026-12-18-tui-tmux-sessions.md §4).
// One code path for the TUI's N picker and `mesh new` (D10).

import { randomInt } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { claudeStatePath, folderTrusted, remoteControlArgv, remoteControlSupport, remoteControlWanted } from "../claude/index.ts";
import { hasSession, jumpToPane, newSession, paneSocket, returnOnExit, run, serverFromEnv, sessionPane, setSessionOption, type Runner, type TmuxServer } from "../mux/index.ts";
import type { DaemonConfig, InstalledClaude } from "../protocol/index.ts";
import { DaemonClient } from "./client.ts";
import type { Command } from "./commands.ts";
import { loadConfig, parseArgs, paths, type CliEnv } from "./context.ts";

export interface FolderEntry {
  name: string;
  path: string;
  git: boolean;
}

/** The most entries `listFolders` returns (plan §9: big folders). */
const MAX_FOLDERS = 500;

/**
 * Subfolders of dir: no dot-folders unless showHidden, directories only (symlinks to directories count),
 * sorted case-insensitively, at most 500. Throws the readdir error message.
 */
export function listFolders(dir: string, o: { showHidden?: boolean } = {}): FolderEntry[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    throw new Error(e instanceof Error ? e.message : String(e), { cause: e });
  }
  const out: FolderEntry[] = [];
  for (const e of entries) {
    if (!o.showHidden && e.name.startsWith(".")) continue;
    const path = join(dir, e.name);
    let isDir = e.isDirectory();
    if (!isDir && e.isSymbolicLink()) {
      try {
        isDir = statSync(path).isDirectory();
      } catch {
        isDir = false; // a broken link
      }
    }
    if (!isDir) continue;
    out.push({ name: e.name, path, git: existsSync(join(path, ".git")) });
  }
  out.sort((a, b) => {
    const x = a.name.toLowerCase();
    const y = b.name.toLowerCase();
    return x < y ? -1 : x > y ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  return out.slice(0, MAX_FOLDERS);
}

/** The slug of a folder: its basename, chars outside [A-Za-z0-9_-] as "-", collapsed, trimmed, 24 chars, "session" when empty. */
function folderSlug(folder: string): string {
  const slug = basename(folder)
    .replace(/[^A-Za-z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/, "");
  return slug || "session";
}

const RAND_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

function rand4(): string {
  let s = "";
  for (let i = 0; i < 4; i++) s += RAND_CHARS[randomInt(RAND_CHARS.length)];
  return s;
}

/**
 * "<slug>-<rand4>": slug = basename with every char outside [A-Za-z0-9_-] turned into "-", runs of "-" collapsed,
 * trimmed of "-", cut to 24 chars, "session" when empty; rand4 = 4 chars of [a-z0-9] from node:crypto randomInt.
 */
export function sessionNameFor(folder: string, rand: () => string = rand4): string {
  return `${folderSlug(folder)}-${rand()}`;
}

/**
 * RL-56 r2 m5: the only variables a new session gets with `-e`, an allow list (fails closed): `-e` values
 * show in `ps` and stay in the tmux session's environment, so no credential (`MESH_TOKEN`, `MESH_HUB*`,
 * a URL with userinfo) and no step or start marker (`MESH_STEP`, `MESH_TUI_TMUX`, ...) may pass. These are
 * the names a Claude session and the mesh hooks and MCP server it starts read.
 */
export const PASSED_ENV: readonly string[] = [
  "PATH",
  "MESH_CONFIG_DIR",
  "MESH_STATE_DIR",
  "MESH_CLAUDE_BIN",
  "MESH_SYSTEM_CA",
  "MESH_ASSETS_DIR",
  "MESH_AIDE_HOME",
  "MESH_UPDATE_CHECK",
];
const PASSED = new Set(PASSED_ENV);

/**
 * REQ-NS-7: the variables a new session gets with `-e`: those in PASSED_ENV that are set. Nothing else
 * (F-13: without them the session gets the tmux server's old environment).
 */
export function passEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (PASSED.has(k)) out[k] = v;
  }
  return out;
}

export interface StartFolderResult {
  /** tmux session name */
  session: string;
  /** "%12" */
  pane: string;
  /** DaemonClient.launch succeeded */
  listed: boolean;
  /** Claude will ask the folder-trust question first */
  untrusted: boolean;
}

/**
 * RL-57 D7 (REQ-RC-2, REQ-RC-3): the `--remote-control <name>` words for the claude argv of an interactive
 * window mesh starts, or []. Asks `<claudeBin> --help` only when the config and the environment want
 * Remote Control and `installed` is not given. Never for the aide, a headless run or `--bg`.
 */
export async function sessionRemoteControl(
  name: string,
  o: {
    config: { claudeRemoteControl?: boolean | undefined } | undefined;
    env: Record<string, string | undefined>;
    claudeBin: string;
    installed?: Pick<InstalledClaude, "remoteControl"> | undefined;
    runner?: Runner | undefined;
  },
): Promise<string[]> {
  if (!remoteControlWanted(o)) return [];
  const installed = o.installed ?? (await remoteControlSupport(o.runner ?? run, o.claudeBin));
  return remoteControlArgv(name, { config: o.config, env: o.env, installed });
}

/** daemon.json of env's paths, or undefined when mesh is not set up (the defaults apply). */
function configFromEnv(env: Record<string, string | undefined>): { claudeRemoteControl?: boolean } | undefined {
  try {
    return loadConfig(paths(env));
  } catch {
    return undefined;
  }
}

/** How long `mesh debrief <step> --session …` (hub reads, the claim, the checkout scan, the tmux calls) may take. */
export const DEBRIEF_START_MS = 90_000;

/**
 * RL-62 REQ-62-18: start the debrief `step` from the TUI. Runs `mesh debrief <step> --session debrief-<rand4> --no-tui
 * --no-bind` (argv `self`) and waits for it: `mesh run` claims the step and makes the new tmux session with Claude
 * in its first window, so the session lives as long as the Claude session. Sets `detach-on-destroy off` on it (best
 * effort): when Claude exits, the client moves to another session and is not detached. With `returnTo` (the TUI's
 * tmux session) the client goes back there and the debrief session closes (`returnOnExit`). It does not switch the
 * client: the caller does. Throws with the command's error output when it fails.
 */
export async function startDebriefSession(o: {
  step: string;
  self: readonly string[];
  cwd: string;
  server: TmuxServer;
  env: Record<string, string | undefined>;
  runner?: Runner;
  rand?: () => string;
  /** The tmux session to go back to when Claude exits. */
  returnTo?: string | undefined;
}): Promise<{ session: string; pane: string }> {
  const tmux = { ...o.server, ...(o.runner ? { runner: o.runner } : {}) };
  let session: string | undefined;
  for (let i = 0; i < NAME_TRIES && !session; i++) {
    const name = `debrief-${(o.rand ?? rand4)()}`;
    if (!(await hasSession(name, tmux))) session = name;
  }
  if (!session) throw new Error("could not find a free tmux session name for debrief");
  const [cmd, ...pre] = o.self;
  if (cmd === undefined) throw new Error("no mesh command to run");
  const r = await (o.runner ?? run)(cmd, [...pre, "debrief", o.step, "--session", session, "--no-tui", "--no-bind"], { cwd: o.cwd, env: o.env, timeoutMs: DEBRIEF_START_MS });
  if (r.code !== 0) {
    const said = r.stderr
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("warning:"));
    throw new Error(said.join("; ") || `mesh debrief exited ${r.code}`);
  }
  const pane = await sessionPane(session, tmux);
  if (!pane) throw new Error(`mesh debrief ${o.step} ran, but tmux session ${session} is not there`);
  await setSessionOption(session, "detach-on-destroy", "off", tmux);
  if (o.returnTo) await returnOnExit(session, pane, o.returnTo, tmux);
  return { session, pane };
}

/** Tries at a free session name before giving up. */
const NAME_TRIES = 5;

/**
 * Start Claude Code in `dir` in a new tmux session `<slug>-<rand4>` on `server` (plan §4.1). It does not
 * switch the client: the caller does.
 */
export async function startFolderSession(o: {
  /** absolute, must be an existing directory */
  dir: string;
  /** the TUI's server, or {} for the default */
  server: TmuxServer;
  env: Record<string, string | undefined>;
  /** env.MESH_CLAUDE_BIN || "claude" */
  claudeBin: string;
  /** absent when mesh is not set up */
  daemon?: Pick<DaemonClient, "launch">;
  runner?: Runner;
  rand?: () => string;
  /** RL-67 REQ-DP-11: the session's name for Claude and mesh; absent: the folder's name. */
  name?: string | undefined;
  /** RL-57 D7: daemon.json's `claudeRemoteControl`; absent: read from env's paths (not set up: on). */
  config?: { claudeRemoteControl?: boolean | undefined } | undefined;
  /** RL-57 D7: whether the installed Claude has `--remote-control`; absent: ask `claudeBin --help` through runner. */
  installed?: Pick<InstalledClaude, "remoteControl"> | undefined;
}): Promise<StartFolderResult> {
  const { dir } = o;
  let isDir: boolean;
  try {
    isDir = statSync(dir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw new Error(`${dir} is not a folder`);
  const tmux = { ...o.server, ...(o.runner ? { runner: o.runner } : {}) };
  let session: string | undefined;
  for (let i = 0; i < NAME_TRIES; i++) {
    const name = sessionNameFor(dir, o.rand);
    if (!(await hasSession(name, tmux))) {
      session = name;
      break;
    }
  }
  if (session === undefined) throw new Error(`could not find a free tmux session name for ${dir}`);
  const name = o.name ?? (basename(dir) || dir);
  // RL-57 D7: Remote Control on, named like the session (§2: without a name Claude picks an auto name).
  const rc = await sessionRemoteControl(name, { config: "config" in o ? o.config : configFromEnv(o.env), env: o.env, claudeBin: o.claudeBin, installed: o.installed, runner: o.runner });
  const pane = await newSession(session, { name: folderSlug(dir), cwd: dir, argv: [o.claudeBin, "-n", name, ...rc], env: passEnv(o.env) }, tmux);
  let listed = false;
  if (o.daemon) {
    try {
      const socket = await paneSocket(pane, tmux);
      await o.daemon.launch({ pane, cwd: dir, name, ...(socket ? { tmuxSocket: socket } : {}) });
      listed = true;
    } catch {
      listed = false;
    }
  }
  const untrusted = folderTrusted(dir, claudeStatePath(o.env, o.env.HOME ?? homedir())) === false;
  return { session, pane, listed, untrusted };
}

export const NEW_USAGE = [
  "usage: mesh new [folder] [--no-switch]",
  "Start Claude Code in a folder (default: here) in a new tmux session named <folder>-<random>,",
  "and switch to it when this terminal is in tmux.",
].join("\n");

/** `~` and `~/x` against HOME, then resolved against cwd. */
function folderArg(arg: string | undefined, cwd: string, home: string): string {
  if (arg === undefined) return resolve(cwd);
  if (arg === "~") return resolve(home);
  if (arg.startsWith("~/")) return resolve(home, arg.slice(2));
  return resolve(cwd, arg);
}

/** The single-dash words before `--` (`-x`): unknown options, not folders. */
function singleDash(args: readonly string[]): string[] {
  const end = args.indexOf("--");
  return (end < 0 ? args : args.slice(0, end)).filter((x) => x.startsWith("-") && !x.startsWith("--") && x !== "-");
}

/** `mesh new [folder] [--no-switch]` (plan §4.3). */
export function newCommand(c: CliEnv): Command {
  return {
    name: "new",
    summary: "start Claude Code in a folder in a new tmux session: mesh new [folder] [--no-switch]",
    help: NEW_USAGE,
    async run(args) {
      const a = parseArgs(args);
      // A single-dash word (`-x`) is an unknown option too, not a folder (RL-56 r1 N4).
      const unknown = [...[...a.flags.keys()].filter((k) => k !== "no-switch").map((k) => `--${k}`), ...singleDash(args)];
      if (unknown.length || a.positional.length > 1) {
        c.io.err(unknown.length ? `unknown option ${unknown[0]}\n${NEW_USAGE}` : NEW_USAGE);
        return 2;
      }
      const dir = folderArg(a.positional[0], c.cwd, c.env.HOME ?? homedir());
      let daemon: DaemonClient | undefined;
      let config: DaemonConfig | undefined;
      try {
        config = loadConfig(c.paths);
        daemon = new DaemonClient(config);
      } catch {
        c.io.err("warning: mesh is not set up (run `mesh setup`); this session won't report to mesh.");
      }
      const inTmux = serverFromEnv(c.env.TMUX);
      const server: TmuxServer = inTmux ?? {};
      let r: StartFolderResult;
      try {
        r = await startFolderSession({
          dir,
          server,
          env: c.env,
          claudeBin: c.env.MESH_CLAUDE_BIN || "claude",
          config,
          ...(daemon ? { daemon } : {}),
          ...(c.runner ? { runner: c.runner } : {}),
        });
      } catch (e) {
        c.io.err(e instanceof Error ? e.message : String(e));
        return 1;
      }
      c.io.out(`Started claude in ${dir} as tmux session "${r.session}" (${r.pane}).`);
      let switched = false;
      if (inTmux && !a.has("no-switch")) {
        const j = await jumpToPane(r.pane, { ...server, ...(c.runner ? { runner: c.runner } : {}) });
        if (j.ok) switched = true;
        else c.io.err(`warning: could not switch to it: ${j.error}`);
      }
      if (!switched) c.io.out(`Attach with: tmux attach -t ${r.session}`);
      if (r.untrusted) {
        c.io.out(`Claude asks whether you trust this folder before it starts: ${r.session} (${r.pane}).`);
        c.io.out(`Switch to it (tmux switch-client -t <pane>, or prefix + s) and choose "Yes, I trust this folder".${r.listed ? " The mesh list shows it under NEEDS YOU until you do." : ""}`);
      }
      return 0;
    },
  };
}
