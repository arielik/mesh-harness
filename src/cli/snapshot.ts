// RL-59 WP2 (option A+): a V8 startup snapshot of the CLI for the TUI and `mesh jump`.
//
// The snapshot is a heap image with every module of the CLI already loaded (zod schemas built and all),
// so a process started from it skips the 80-120 ms that loading costs. It is tied to the exact Node
// binary, so it can't ship in the package: mesh builds it on this machine, from dist/snapshot.cjs, into
// the cache folder (MESH_CACHE_DIR, else ~/.cache/mesh) under a name holding mesh's version, Node's
// version, the platform and the CPU. src/main.ts hands `mesh`, `mesh tui` and `mesh jump` to it
// (process.execve) when it is there and matches; when it is missing, stale or failed, the command
// runs from the plain bundle as before, and a missing one is built in the background for next time.
//
// MESH_TUI_SNAPSHOT=off turns it off; =on turns it on (the default, see SNAPSHOT_DEFAULT).
//
// Imported by src/main.ts before any command: node: built-ins only.

import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The argument the snapshot entry answers with SNAPSHOT_OK instead of running a command (the build's check). */
export const SNAPSHOT_CHECK = "--snapshot-check";
export const SNAPSHOT_OK = "mesh snapshot ok";
/** The CommonJS bundle the snapshot is built from, next to dist/main.mjs. */
export const SNAPSHOT_BUNDLE = "snapshot.cjs";
/** Whether the TUI and `mesh jump` start from a snapshot when MESH_TUI_SNAPSHOT is not set. */
export const SNAPSHOT_DEFAULT: "on" | "off" = "on";

export interface SnapshotWhere {
  /** The running mesh's version. */
  version: string;
  /** process.execPath, process.version, process.platform, process.arch. */
  execPath: string;
  nodeVersion: string;
  platform: string;
  arch: string;
  /** The folder of dist/main.mjs (realpath), where snapshot.cjs is. */
  distDir: string;
  /** meshCacheDir(env, home). */
  cacheDir: string;
}

export interface SnapshotFiles {
  dir: string;
  key: string;
  blob: string;
  meta: string;
  bundle: string;
}

/** What a snapshot was built from, written next to the blob. */
export interface SnapshotMeta {
  ok: boolean;
  version: string;
  node: string;
  /** Size and mtime of snapshot.cjs when built: a reinstall of the same version is seen as a change. */
  bundleSize: number;
  bundleMtimeMs: number;
  builtAt: string;
  ms?: number;
  bytes?: number;
  error?: string;
}

export function snapshotMode(env: Record<string, string | undefined>): "on" | "off" {
  const v = env.MESH_TUI_SNAPSHOT;
  if (v === "on" || v === "1") return "on";
  if (v === "off" || v === "0") return "off";
  return SNAPSHOT_DEFAULT;
}

export function snapshotFiles(w: SnapshotWhere): SnapshotFiles {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, "_");
  const key = `tui-${safe(w.version)}-node${safe(w.nodeVersion.replace(/^v/, ""))}-${safe(w.platform)}-${safe(w.arch)}`;
  const dir = join(w.cacheDir, "snapshot");
  return { dir, key, blob: join(dir, `${key}.blob`), meta: join(dir, `${key}.json`), bundle: join(w.distDir, SNAPSHOT_BUNDLE) };
}

function readMeta(file: string): SnapshotMeta | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as SnapshotMeta;
  } catch {
    return undefined;
  }
}

export type SnapshotState =
  | { kind: "off" } // MESH_TUI_SNAPSHOT=off
  | { kind: "unavailable" } // no snapshot.cjs (running from source) or no process.execve
  | { kind: "missing" } // never built for this mesh and Node: build it
  | { kind: "stale" } // built from another snapshot.cjs: build it again
  | { kind: "failed"; error: string } // the last build for this mesh and Node failed: retried once a day (stale)
  | { kind: "ready"; blob: string };

/** RL-59 F1 N1: a failed build is tried again (as stale) once this long after it. */
export const SNAPSHOT_RETRY_MS = 24 * 60 * 60_000;

/**
 * Where the snapshot for this mesh and Node stands. A few stat calls and one small read. A failed
 * build older than SNAPSHOT_RETRY_MS counts as stale, so a one-off failure (a check that timed out on a
 * busy machine) does not turn the snapshot off until the next upgrade.
 */
export function snapshotState(w: SnapshotWhere, env: Record<string, string | undefined>, hasExecve: boolean, now: number = Date.now()): SnapshotState {
  if (snapshotMode(env) === "off") return { kind: "off" };
  const f = snapshotFiles(w);
  let bundle: { size: number; mtimeMs: number };
  try {
    bundle = statSync(f.bundle);
  } catch {
    return { kind: "unavailable" };
  }
  if (!hasExecve) return { kind: "unavailable" };
  const meta = readMeta(f.meta);
  if (meta === undefined) return { kind: "missing" };
  if (meta.version !== w.version || meta.node !== w.nodeVersion || meta.bundleSize !== bundle.size || meta.bundleMtimeMs !== bundle.mtimeMs) return { kind: "stale" };
  if (!meta.ok) {
    const at = Date.parse(meta.builtAt);
    if (Number.isFinite(at) && now - at >= SNAPSHOT_RETRY_MS) return { kind: "stale" };
    return { kind: "failed", error: meta.error ?? "unknown error" };
  }
  if (!existsSync(f.blob)) return { kind: "missing" };
  return { kind: "ready", blob: f.blob };
}

/** The commands that start from the snapshot: the TUI (also plain `mesh` and its flags) and `mesh jump`. */
export function startsFromSnapshot(argv: readonly string[]): boolean {
  const name = argv[0];
  if (argv.some((x) => x === "--help" || x === "-h")) return false;
  return name === undefined || name === "tui" || name === "jump" || name === "-o" || name === "--columns" || name.startsWith("--columns=") || name === "--no-tmux";
}

/** The argv that runs `args` from the snapshot: node --snapshot-blob BLOB SCRIPT ...args. */
export function snapshotArgv(execPath: string, blob: string, script: string, args: readonly string[]): string[] {
  return [execPath, "--snapshot-blob", blob, script, ...args];
}

/** RL-59 F1 N2: where the hand-off keeps the full NODE_OPTIONS while the snapshot process starts without its preloads. */
export const SNAPSHOT_NODE_OPTIONS = "MESH_SNAPSHOT_NODE_OPTIONS";

const PRELOAD_FLAGS = new Set(["--require", "-r", "--import", "--loader", "--experimental-loader"]);

/** NODE_OPTIONS split as Node does: on spaces, with double quotes (and \\ escapes) holding spaces. Raw tokens. */
function nodeOptionTokens(opts: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let k = 0; k < opts.length; k++) {
    const ch = opts[k] as string;
    if (ch === "\\" && quoted && k + 1 < opts.length) {
      cur += ch + (opts[++k] as string);
      continue;
    }
    if (ch === '"') quoted = !quoted;
    if (!quoted && /\s/.test(ch)) {
      if (cur) out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * RL-59 F1 N2: NODE_OPTIONS without its preload flags (--require/-r, --import, --loader,
 * --experimental-loader, with their value); the other flags (--max-old-space-size and such) stay.
 */
export function withoutPreloadFlags(opts: string): string {
  return splitPreloads(opts).kept;
}

function splitPreloads(opts: string): { kept: string; dropped: number } {
  const toks = nodeOptionTokens(opts);
  const out: string[] = [];
  let dropped = 0;
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k] as string;
    if (PRELOAD_FLAGS.has(t)) {
      k++;
      dropped++;
      continue;
    }
    const eq = t.indexOf("=");
    if (eq > 0 && PRELOAD_FLAGS.has(t.slice(0, eq))) {
      dropped++;
      continue;
    }
    out.push(t);
  }
  return { kept: out.join(" "), dropped };
}

/**
 * RL-59 F1 N2: the env of the hand-off to the snapshot. The preloads of NODE_OPTIONS already ran in this
 * process, so the snapshot process starts without them (they would run twice); the full value is kept in
 * SNAPSHOT_NODE_OPTIONS, and `restoreNodeOptions` puts it back before any child process starts.
 */
export function snapshotEnv(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const opts = env.NODE_OPTIONS;
  if (!opts) return env;
  const { kept, dropped } = splitPreloads(opts);
  if (dropped === 0) return env;
  return { ...env, NODE_OPTIONS: kept, [SNAPSHOT_NODE_OPTIONS]: opts };
}

/** RL-59 F1 N2: in the snapshot process, NODE_OPTIONS as the user set it (child processes inherit it). */
export function restoreNodeOptions(env: Record<string, string | undefined>): void {
  const full = env[SNAPSHOT_NODE_OPTIONS];
  if (full === undefined) return;
  env.NODE_OPTIONS = full;
  delete env[SNAPSHOT_NODE_OPTIONS];
}

/** Take --snapshot-blob FILE out of execArgv, so a re-exec (upgrade, U) runs the plain bundle of the new mesh. */
export function withoutSnapshotFlags(execArgv: readonly string[]): string[] {
  const out: string[] = [];
  for (let k = 0; k < execArgv.length; k++) {
    const x = execArgv[k] as string;
    if (x === "--snapshot-blob") {
      k++;
      continue;
    }
    if (x.startsWith("--snapshot-blob=")) continue;
    out.push(x);
  }
  return out;
}

type SpawnSync = (file: string, args: readonly string[], o: { cwd: string; env: Record<string, string | undefined>; encoding: "utf8"; timeout: number; stdio: ["ignore", "pipe", "pipe"] }) => { status: number | null; stdout: string; stderr: string; error?: Error };

export type BuildResult = { ok: true; blob: string; ms: number; bytes: number } | { ok: false; error: string };

/**
 * Build the snapshot for this mesh and Node: `node --build-snapshot snapshot.cjs` into a temporary
 * file, then start it once with SNAPSHOT_CHECK (which also spawns a child process, as the TUI does
 * with tmux); only a blob that passes replaces the old one. Writes the meta file either way, and
 * removes snapshots of other mesh versions (pruneOthers). Takes one to a few seconds.
 */
export function buildSnapshot(w: SnapshotWhere, env: Record<string, string | undefined>, script: string, spawnSync?: SpawnSync): BuildResult {
  const run = spawnSync ?? (process.getBuiltinModule("node:child_process").spawnSync as unknown as SpawnSync);
  const f = snapshotFiles(w);
  const started = Date.now();
  let bundle: { size: number; mtimeMs: number };
  try {
    bundle = statSync(f.bundle);
  } catch {
    return { ok: false, error: `${f.bundle} not found (a mesh run from source has no snapshot)` };
  }
  const meta = (m: Partial<SnapshotMeta> & { ok: boolean }): void => {
    const full: SnapshotMeta = { version: w.version, node: w.nodeVersion, bundleSize: bundle.size, bundleMtimeMs: bundle.mtimeMs, builtAt: new Date().toISOString(), ...m };
    writeFileSync(f.meta, `${JSON.stringify(full, null, 2)}\n`);
  };
  mkdirSync(f.dir, { recursive: true });
  const tmp = join(f.dir, `${f.key}.${process.pid}.tmp`);
  // NODE_OPTIONS could carry flags that don't belong in a snapshot (--require, a loader).
  const childEnv = { ...env, NODE_OPTIONS: "" };
  const fail = (error: string): BuildResult => {
    rmSync(tmp, { force: true });
    try {
      meta({ ok: false, error });
    } catch {
      // The meta file is only a note.
    }
    return { ok: false, error };
  };
  const o = { cwd: f.dir, env: childEnv, encoding: "utf8" as const, timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"] };
  const built = run(w.execPath, ["--snapshot-blob", tmp, "--build-snapshot", f.bundle], o);
  if (built.error || built.status !== 0 || !existsSync(tmp)) return fail(`build failed: ${lastLine(built.error?.message ?? built.stderr) || `exit ${built.status}`}`);
  const check = run(w.execPath, ["--snapshot-blob", tmp, script, SNAPSHOT_CHECK], { ...o, timeout: 30_000 });
  if (check.error || check.status !== 0 || !check.stdout.includes(`${SNAPSHOT_OK} ${w.version}`)) {
    return fail(`check failed: ${lastLine(check.error?.message ?? (check.stderr || check.stdout)) || `exit ${check.status}`}`);
  }
  renameSync(tmp, f.blob);
  const bytes = statSync(f.blob).size;
  const ms = Date.now() - started;
  meta({ ok: true, ms, bytes });
  pruneOthers(f, Date.now());
  return { ok: true, blob: f.blob, ms, bytes };
}

/** RL-61: a .tmp or .lock file younger than this belongs to a build that may still run: never removed. */
export const SNAPSHOT_BUSY_MS = 10 * 60_000;
/** RL-61: files of another Node version, platform or CPU are removed only once unused this long. */
export const SNAPSHOT_OTHER_NODE_MS = 30 * 24 * 60 * 60_000;

/** The part of a snapshot key after mesh's version: "-node<ver>-<platform>-<arch>". */
function runtimeSuffix(key: string): string {
  const i = key.indexOf("-node");
  return i < 0 ? key : key.slice(i);
}

/** A build in progress or its lock: "<key>.<pid>.tmp", "<key>.lock", "<key>.lock.stale.<pid>.<x>". */
function isBuildFile(name: string): boolean {
  return name.endsWith(".tmp") || name.endsWith(".lock") || name.includes(".lock.");
}

/**
 * RL-61: remove the snapshot files of other MESH versions built for this same Node version, platform and
 * CPU (the cache folder can be shared by several Node versions: each keeps its own). Never removes the
 * files of this key, nor a .tmp or .lock younger than SNAPSHOT_BUSY_MS (a build in progress). Files of
 * another Node version, platform or CPU go only when unused for SNAPSHOT_OTHER_NODE_MS (last read or
 * written: the later of atime and mtime). Returns how many files were removed. Best effort.
 */
export function pruneOthers(f: SnapshotFiles, now: number): number {
  const mine = `${runtimeSuffix(f.key)}.`;
  let n = 0;
  let names: string[];
  try {
    names = readdirSync(f.dir);
  } catch {
    return 0; // No folder yet: nothing to remove.
  }
  for (const name of names) {
    if (!name.startsWith("tui-") || name.startsWith(`${f.key}.`)) continue;
    const path = join(f.dir, name);
    try {
      const st = statSync(path);
      const age = now - Math.max(st.mtimeMs, st.atimeMs);
      if (isBuildFile(name) && now - st.mtimeMs < SNAPSHOT_BUSY_MS) continue;
      const at = name.indexOf(mine);
      const sameRuntime = at > "tui-".length;
      if (!sameRuntime && age < SNAPSHOT_OTHER_NODE_MS) continue;
      rmSync(path, { force: true });
      n++;
    } catch {
      // Gone meanwhile, or not ours to remove: leave it.
    }
  }
  return n;
}

/** Remove every snapshot file (`mesh snapshot clear`); returns how many. */
export function clearSnapshots(w: SnapshotWhere): number {
  const dir = snapshotFiles(w).dir;
  let n = 0;
  try {
    for (const name of readdirSync(dir)) {
      if (!name.startsWith("tui-")) continue;
      rmSync(join(dir, name), { force: true });
      n++;
    }
  } catch {
    // No folder: nothing to clear.
  }
  return n;
}

function lastLine(s: string | undefined): string {
  return (s ?? "").trim().split("\n").filter((l) => l.trim() !== "").pop()?.trim().slice(0, 300) ?? "";
}

/** A build lock older than this is left over from a build that died: it is taken over. */
export const SNAPSHOT_LOCK_STALE_MS = 5 * 60_000;

/** What starting a background build needs from the machine (tests pass fakes). */
export interface BackgroundDeps {
  /** Starts the detached `mesh snapshot build --quiet`; calls onError when it could not start. */
  spawn: (file: string, args: readonly string[], env: Record<string, string | undefined>, onError: () => void) => void;
  now: () => number;
  pid: number;
}

const realBackground = (): BackgroundDeps => ({
  spawn(file, args, env, onError) {
    const { spawn } = process.getBuiltinModule("node:child_process");
    // stdio "ignore": the build holds no pipe of the caller (`mesh upgrade` waits for setup's pipes to close).
    const child = spawn(file, [...args], { detached: true, stdio: "ignore", env });
    child.on("error", onError);
    child.unref();
  },
  now: () => Date.now(),
  pid: process.pid,
});

/**
 * RL-60: take the build lock of this key. Created with O_EXCL, so of a TUI start and `mesh setup` (or two
 * TUI starts) at the same moment only one gets it; a lock older than SNAPSHOT_LOCK_STALE_MS is taken over.
 * Returns the lock's path, or undefined when another build holds it.
 */
export function takeSnapshotLock(f: SnapshotFiles, now: number, pid: number, hooks: { beforeTakeover?: () => void } = {}): string | undefined {
  mkdirSync(f.dir, { recursive: true });
  const lock = join(f.dir, `${f.key}.lock`);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(lock, String(pid), { flag: "wx" });
      return lock;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    // RL-60 fix 3: take a stale lock over by renaming it aside (one rename of a file wins), then retry the
    // exclusive create. A taker that renamed a lock another one had just made (not the stale file it saw:
    // another inode, or a fresh one, as an inode number can be reused) puts it back and gives way.
    let aside: string | undefined;
    try {
      const st = statSync(lock);
      if (now - st.mtimeMs < SNAPSHOT_LOCK_STALE_MS) return undefined;
      hooks.beforeTakeover?.();
      aside = `${lock}.stale.${pid}.${Math.random().toString(36).slice(2, 10)}`;
      renameSync(lock, aside);
      const moved = statSync(aside);
      if (moved.ino !== st.ino || now - moved.mtimeMs < SNAPSHOT_LOCK_STALE_MS) {
        try {
          linkSync(aside, lock);
        } catch {
          // A third taker made a lock meanwhile: it holds it.
        }
        return undefined;
      }
    } catch {
      // Gone meanwhile (another taker renamed it): try again.
    } finally {
      if (aside !== undefined) rmSync(aside, { force: true });
    }
  }
  return undefined;
}

/**
 * Start `mesh snapshot build --quiet` detached from this process, so the next start is fast and this
 * one is not slowed down. The build lock (takeSnapshotLock) keeps two builds from running at once; the
 * build removes it when it ends. "locked": another build runs; "error": it could not start.
 */
export function buildSnapshotInBackground(w: SnapshotWhere, env: Record<string, string | undefined>, script: string, deps: BackgroundDeps = realBackground()): "started" | "locked" | "error" {
  let lock: string | undefined;
  try {
    lock = takeSnapshotLock(snapshotFiles(w), deps.now(), deps.pid);
    if (lock === undefined) return "locked";
    const held = lock;
    deps.spawn(w.execPath, [script, "snapshot", "build", "--quiet"], { ...env, MESH_SNAPSHOT_LOCK: held }, () => rmSync(held, { force: true }));
    return "started";
  } catch {
    // The snapshot is only a speed-up.
    if (lock !== undefined) rmSync(lock, { force: true });
    return "error";
  }
}

/** What `mesh setup` did about the snapshot (RL-60). */
export type SetupSnapshot =
  | { kind: "off" } // MESH_TUI_SNAPSHOT=off: nothing touched
  | { kind: "unavailable" } // run from source, or a Node or platform without process.execve: nothing touched
  | { kind: "ready"; pruned: number } // already built for this mesh and Node
  | { kind: "started"; pruned: number } // a background build was started
  | { kind: "building"; pruned: number } // another build holds the lock
  | { kind: "error"; pruned: number; error: string }; // could not start a build (setup goes on)

/**
 * RL-60: `mesh setup` (and so `mesh upgrade`, whose last step runs the new mesh's setup) prepares the
 * TUI startup snapshot: it removes the snapshots of other mesh versions for this Node from the cache
 * folder (RL-61: other Node versions' only when unused for 30 days; see pruneOthers)
 * and, when the one for this mesh and Node is missing, stale or failed, starts its build in the
 * background (detached; the same build and lock as a first TUI start). Never throws.
 */
export function snapshotAtSetup(w: SnapshotWhere, env: Record<string, string | undefined>, script: string, hasExecve: boolean, deps: BackgroundDeps = realBackground()): SetupSnapshot {
  try {
    const st = snapshotState(w, env, hasExecve, deps.now());
    if (st.kind === "off" || st.kind === "unavailable") return st;
    const pruned = pruneOthers(snapshotFiles(w), deps.now());
    if (st.kind === "ready") return { kind: "ready", pruned };
    const r = buildSnapshotInBackground(w, env, script, deps);
    if (r === "error") return { kind: "error", pruned, error: "could not start the build" };
    return { kind: r === "started" ? "started" : "building", pruned };
  } catch (e) {
    return { kind: "error", pruned: 0, error: (e as Error).message };
  }
}

/** The line `mesh setup` prints for its snapshot step, or "" for none. */
export function setupSnapshotLine(r: SetupSnapshot): string {
  const old = "pruned" in r && r.pruned > 0 ? ` Removed ${r.pruned} file(s) of other versions.` : "";
  if (r.kind === "started") return `Building the TUI startup snapshot in the background (mesh snapshot shows it; MESH_TUI_SNAPSHOT=off turns it off).${old}`;
  if (r.kind === "building") return `The TUI startup snapshot is being built (mesh snapshot shows it).${old}`;
  if (r.kind === "ready") return old ? `TUI startup snapshot ready.${old}` : "";
  if (r.kind === "error") return `warning: the TUI startup snapshot was not built (${r.error}); the TUI builds it on its first start.`;
  return "";
}

/** The snapshot facts of the running process. */
export function snapshotWhere(version: string, script: string, cacheDir: string): SnapshotWhere {
  return { version, execPath: process.execPath, nodeVersion: process.version, platform: process.platform, arch: process.arch, distDir: dirname(script), cacheDir };
}
