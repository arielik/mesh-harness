// RL-56 F2: start Claude Code in a folder in a new tmux session (plan docs/plans/2026-12-18-tui-tmux-sessions.md §4).
// One code path for the TUI's N picker and `mesh new` (D10).

import { randomInt } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { claudeStatePath, folderTrusted } from "../claude/index.ts";
import { hasSession, jumpToPane, newSession, paneSocket, serverFromEnv, type Runner, type TmuxServer } from "../mux/index.ts";
import { DaemonClient } from "./client.ts";
import type { Command } from "./commands.ts";
import { loadConfig, parseArgs, type CliEnv } from "./context.ts";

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

/** Never passed to a new session: they belong to the TUI's own start, an upgrade, or a step session. */
const NOT_PASSED = new Set(["MESH_TUI_TMUX", "MESH_UPGRADED_FROM", "MESH_STEP", "MESH_AUTOPILOT"]);

/**
 * RL-56 r1 M1: never passed either, since `-e` values show in `ps` and stay in the tmux session's
 * environment: the hub (`MESH_HUB`, every `MESH_HUB_*`), `MESH_TOKEN`, `MESH_KANIDM_SECRET`, and any
 * `MESH_*` name that looks like a credential.
 */
function secretName(k: string): boolean {
  return k === "MESH_HUB" || k.startsWith("MESH_HUB_") || /TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|KEY|_PG_URL/.test(k);
}

/**
 * REQ-NS-7: the variables a new session gets with `-e`: PATH and MESH_* (minus NOT_PASSED and credential
 * names). Nothing else, since `-e` values show in `ps` (F-13: without them the session gets the tmux
 * server's old environment).
 */
export function passEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (k === "PATH" || (k.startsWith("MESH_") && !NOT_PASSED.has(k) && !secretName(k))) out[k] = v;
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
  const name = basename(dir) || dir;
  const pane = await newSession(session, { name: folderSlug(dir), cwd: dir, argv: [o.claudeBin, "-n", name], env: passEnv(o.env) }, tmux);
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
      try {
        daemon = new DaemonClient(loadConfig(c.paths));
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
