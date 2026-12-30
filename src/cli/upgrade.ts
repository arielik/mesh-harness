// RL-33: the upgrade engine behind `mesh upgrade` and the terminal UI's Ctrl+R.
//
// Two entry points: `install` (plan, lock, download and verify, keep the way back, npm, check,
// rollback, restart the daemon, refresh the setup, finish), only for a `prefix` install, and
// `restartOnly` (lock, restart, setup, finish) for every install kind. Both hold
// `<stateDir>/upgrade.lock` (a live lock holds the daemon's new runs and launches) and ignore SIGINT,
// SIGHUP and SIGTERM while they hold it. Children start through `Spawn`, a small wrapper in this
// file, so that npm runs in its own process group (the shared Runner has no such option).
//
// The rule after npm has run (REQ-UPD-25): this file then calls only Node built-ins and code that has
// already run in this process. Manifests and the daemon config are parsed (zod) before the install,
// the agents to set up are worked out before it, and everything version-specific after it (the setup
// refresh, the daemon) is done by starting the new binary.

import { spawn as nodeSpawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { accessSync, closeSync, constants as fsc, copyFileSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { inspectSettingsFile } from "../claude/index.ts";
import { baseProblem, checkRelease, decideUpdate, fetchHubVersion, nodeSatisfies, packageUrl, releaseBase } from "../core/index.ts";
import { pluginStatus } from "../opencode/index.ts";
import { compareSemver, DaemonConfig, HOOKS_VERSION, writeFileAtomic, type MeshPaths, type ReleaseManifest, type UpdateInfo } from "../protocol/index.ts";
import { DaemonClient, DaemonHttpError, updateCheckOffReason, type DaemonStatus } from "./client.ts";
import type { Command } from "./commands.ts";
import { parseArgs, type CliEnv, type Io } from "./context.ts";
import { loadCredentials } from "./hub-client.ts";
import { LAUNCHD_LABEL } from "./service.ts";
import { holdOutput } from "./pipes.ts";
import { reexec } from "./reexec.ts";
import { lockLive, pidAlive, readUpgradeLock, UPGRADE_LOCK_STALE_MS, upgradeLockPath, type UpgradeLock } from "./upgrade-lock.ts";

export type Env = Record<string, string | undefined>;

/** The package's name; `--package` refuses a tarball of anything else. */
export const PACKAGE_NAME = "mesh-harness";
/** Where npm puts the package under a prefix, and the build's entry point in it. */
const PKG_IN_PREFIX = ["lib", "node_modules", PACKAGE_NAME] as const;
const ENTRY = ["dist", "main.mjs"] as const;

export const DOWNLOAD_TIMEOUT_MS = 2 * 60_000;
export const DOWNLOAD_MAX_BYTES = 200 * 1024 * 1024;
export const NPM_TIMEOUT_MS = 5 * 60_000;
/** A daemon's `status.update` younger than this names the target; else the upgrade checks itself. */
export const STATUS_FRESH_MS = 10 * 60_000;
/** After the 202, the old version may answer this long; then the restart did not happen. */
export const RESTART_OLD_VERSION_MS = 10_000;
/** A silent port is waited on this long while the daemon's process lives. */
export const RESTART_SILENT_MS = 120_000;
const POLL_MS = 500;

// ---------------------------------------------------------------------------------------------
// Install kinds

export type InstallKind = "prefix" | "checkout" | "root" | "system" | "other";

export interface InstallInfo {
  kind: InstallKind;
  /** The real path of the running script. */
  real: string;
  /** The package root (two folders above `dist/main.mjs` or `src/main.ts`). */
  root: string;
  /** For `prefix` and `system`: the npm prefix. */
  prefix?: string;
}

/**
 * Which kind of install runs `script` (normally `process.argv[1]`). Only the layout the installer
 * and `npm install -g` produce, in a prefix the current non-root user owns and can write, upgrades
 * itself; an `npm link` install resolves to its checkout.
 */
export function installInfo(script: string, o: { uid?: number } = {}): InstallInfo {
  const uid = o.uid ?? process.getuid?.() ?? -1;
  let real: string;
  try {
    real = realpathSync(script);
  } catch {
    real = resolve(script);
  }
  const root = dirname(dirname(real));
  if (uid === 0) return { kind: "root", real, root };
  if (existsSync(join(root, ".git")) || existsSync(join(root, "src", "main.ts"))) return { kind: "checkout", real, root };
  const tail = join(...PKG_IN_PREFIX, ...ENTRY);
  const sep = real.endsWith(`/${tail}`) ? real.length - tail.length - 1 : -1;
  if (sep > 0) {
    const prefix = real.slice(0, sep);
    const owned = (dir: string) => {
      try {
        if (statSync(dir).uid !== uid) return false;
        accessSync(dir, fsc.W_OK);
        return true;
      } catch {
        return false;
      }
    };
    const mine = owned(join(prefix, "lib", "node_modules")) && owned(join(prefix, "bin"));
    return { kind: mine ? "prefix" : "system", real, root, prefix };
  }
  return { kind: "other", real, root };
}

/** What an install that does not upgrade itself says (and the notice's short name for it). */
export function installText(i: InstallInfo): string {
  switch (i.kind) {
    case "prefix":
      return `mesh is installed under ${i.prefix}`;
    case "checkout":
      return `mesh runs from a source checkout (${i.root}). Update it with git and pnpm build.`;
    case "root":
      return "mesh does not upgrade itself when run as root. Update it the way it was installed.";
    case "system":
      return `mesh is installed under ${i.prefix}, which you cannot write. Update it the way it was installed, or install your own copy: see docs/guide/install.md.`;
    case "other":
      return `mesh was not installed by its installer or npm (${i.real}). Update it with the tool that installed it.`;
  }
}

/** The notice's name for an install kind that does not upgrade itself. */
export function installKindLabel(kind: InstallKind): string | undefined {
  return { prefix: undefined, checkout: "source checkout", root: "run as root", system: "system install", other: "not installed by npm" }[kind];
}

/** The folder whose package.json is the installed mesh. */
export function packageRoot(i: InstallInfo): string {
  return i.prefix !== undefined ? join(i.prefix, ...PKG_IN_PREFIX) : i.root;
}

/** The `version` in a package folder's package.json, or undefined. */
export function readPackageVersion(dir: string): string | undefined {
  try {
    const v = (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version?: unknown }).version;
    return typeof v === "string" && v ? v : undefined;
  } catch {
    return undefined;
  }
}

/** npm next to this Node, else the first on PATH. */
export function findNpm(node: string, pathVar: string | undefined): string | undefined {
  const near = join(dirname(node), "npm");
  if (existsSync(near)) return near;
  for (const dir of (pathVar ?? "").split(delimiter)) {
    if (dir && existsSync(join(dir, "npm"))) return join(dir, "npm");
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Child processes

export interface SpawnOptions {
  timeoutMs: number;
  /** Its own process group (and session), so the terminal's Ctrl+C and hang-up do not reach it. */
  detached?: boolean;
  env?: Env;
}

export interface SpawnResult {
  /** null when it could not start, was killed, or timed out. */
  code: number | null;
  /** stdout and stderr together (capped). */
  out: string;
  timedOut?: boolean;
  error?: string;
}

export type Spawn = (file: string, args: readonly string[], o: SpawnOptions) => Promise<SpawnResult>;

const OUT_CAP = 1 << 20;

/** The real Spawn: output captured, killed (with its whole group when detached) at the timeout. */
export const processSpawn: Spawn = (file, args, o) =>
  new Promise((done) => {
    let out = "";
    let timedOut = false;
    let settled = false;
    const finish = (r: SpawnResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(r);
    };
    let child: ReturnType<typeof nodeSpawn>;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (o.detached && child?.pid) process.kill(-child.pid, "SIGKILL");
        else child?.kill("SIGKILL");
      } catch {
        // already gone
      }
    }, o.timeoutMs);
    try {
      child = nodeSpawn(file, [...args], { detached: o.detached ?? false, stdio: ["ignore", "pipe", "pipe"], ...(o.env ? { env: o.env as NodeJS.ProcessEnv } : {}) });
    } catch (e) {
      finish({ code: null, out, error: e instanceof Error ? e.message : String(e) });
      return;
    }
    const add = (b: Buffer) => {
      if (out.length < OUT_CAP) out += b.toString("utf8");
    };
    child.stdout?.on("data", add);
    child.stderr?.on("data", add);
    child.once("error", (e) => finish({ code: null, out, error: e.message }));
    child.once("close", (code) => finish({ code: timedOut ? null : code, out, ...(timedOut ? { timedOut } : {}) }));
  });

// ---------------------------------------------------------------------------------------------
// The lock

export type LockTake = { ok: true; recovered?: UpgradeLock } | { ok: false; message: string };

/**
 * Create the lock with O_EXCL. A lock whose pid is alive and that was written in the last 15 minutes
 * means another upgrade runs; a stale one is taken over and returned as `recovered`, so the caller
 * can repair what that run left (section 5, "Recovery"). The take-over renames the stale file to a
 * name of its own first: only one process can move a given file away, and what it moved is checked
 * again (a live lock moved by mistake goes back), so two upgrades never both take one stale lock.
 */
export function takeUpgradeLock(file: string, lock: UpgradeLock, clock: { now(): number; alive(pid: number): boolean }): LockTake {
  mkdirSync(dirname(file), { recursive: true });
  let recovered: UpgradeLock | undefined;
  const busy = (l: UpgradeLock | "unreadable"): LockTake => ({ ok: false, message: l === "unreadable" ? "another mesh upgrade is running" : `another mesh upgrade is running (pid ${l.pid})` });
  /** Live: the holder runs (an unreadable lock: its file is under 15 minutes old). */
  const live = (l: UpgradeLock | "unreadable", f: string): boolean | undefined => {
    if (l !== "unreadable") return lockLive(l, clock);
    try {
      return clock.now() - statSync(f).mtimeMs < UPGRADE_LOCK_STALE_MS;
    } catch {
      return undefined;
    }
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = openSync(file, "wx", 0o600);
      try {
        writeSync(fd, JSON.stringify(lock));
      } finally {
        closeSync(fd);
      }
      return recovered ? { ok: true, recovered } : { ok: true };
    } catch (e) {
      if ((e as { code?: string }).code !== "EEXIST") throw e;
    }
    const cur = readUpgradeLock(file);
    if (cur === undefined) continue;
    const l = live(cur, file);
    if (l === undefined) continue;
    if (l) return busy(cur);
    const aside = `${file}.stale-${lock.pid}-${randomBytes(4).toString("hex")}`;
    try {
      renameSync(file, aside);
    } catch (e) {
      if ((e as { code?: string }).code === "ENOENT") continue;
      throw e;
    }
    const moved = readUpgradeLock(aside);
    if (moved !== undefined && live(moved, aside)) {
      // Another process wrote a fresh lock between the read and the rename: put it back.
      try {
        linkSync(aside, file);
      } catch {
        // a third process holds the name now; it runs
      }
      rmSync(aside, { force: true });
      return busy(moved);
    }
    rmSync(aside, { force: true });
    if (moved !== undefined && moved !== "unreadable") recovered = moved;
  }
  return { ok: false, message: "could not take the upgrade lock" };
}

// ---------------------------------------------------------------------------------------------
// Dependencies and results

export interface SignalSource {
  on(sig: NodeJS.Signals, fn: () => void): unknown;
  off(sig: NodeJS.Signals, fn: () => void): unknown;
}

/** The part of DaemonClient the upgrade uses. */
export interface UpgradeClient {
  status(): Promise<DaemonStatus>;
  restart(): Promise<{ restarting: boolean; pid: number }>;
  runs(): Promise<{ state: string }[]>;
  /** `POST /local/update-check` (`mesh upgrade --check`); a 409 when the daemon's checks are off, a 404 from a daemon older than 0.1.51. */
  updateCheck(): Promise<{ checkedAt: number; update?: UpdateInfo; error?: string }>;
}

export interface UpgradeDeps {
  fetch: typeof fetch;
  spawn: Spawn;
  now(): number;
  sleep(ms: number): Promise<void>;
  io: Io;
  env: Env;
  paths: MeshPaths;
  /** [node, script]: how this mesh was started. */
  self: readonly string[];
  /** This process's mesh version (the User-Agent of release requests). */
  version: string;
  /** The local daemon, when mesh is set up (daemon.json exists). */
  client?: UpgradeClient | undefined;
  /** Defaults: the process's uid, platform, Node version and pid; `pidAlive`; the process's signals. */
  uid?: number;
  platform?: NodeJS.Platform;
  nodeVersion?: string;
  pid?: number;
  alive?(pid: number): boolean;
  signals?: SignalSource;
  /**
   * Run `argv` (`[node, script, ...args]`) in place of this mesh, with the terminal, and give back its
   * exit code: how an upgrade started on a Node too old for the release runs again on one that fits.
   * Absent: no such run (the upgrade fails with the command to type).
   */
  relaunch?(argv: readonly string[], env: Env): Promise<number>;
}

/** Set on the upgrade a too-old Node started again (see `relaunch`): it never relaunches again. */
export const RELAUNCHED_ENV = "MESH_UPGRADE_RELAUNCHED";

/** A Node on this machine: its binary and its version (`v24.1.0`). */
export interface NodeFound {
  path: string;
  version: string;
}

/**
 * A Node that satisfies `engines`, for an upgrade this Node cannot run: the daemon's own Node first
 * (its status names it from 0.1.94), else the newest nvm one (`$NVM_DIR`, `~/.nvm`). Undefined when
 * none fits.
 */
export function findNode(engines: string, env: Env, status?: { node?: string | undefined; nodePath?: string | undefined }): NodeFound | undefined {
  const fits = (n: NodeFound) => nodeSatisfies(engines, n.version) === true && existsSync(n.path);
  if (status?.nodePath && status.node) {
    const own = { path: status.nodePath, version: status.node };
    if (fits(own)) return own;
  }
  const roots = new Set<string>();
  if (env.NVM_DIR) roots.add(join(env.NVM_DIR, "versions", "node"));
  if (env.HOME) roots.add(join(env.HOME, ".nvm", "versions", "node"));
  const found: NodeFound[] = [];
  for (const root of roots) {
    let names: string[];
    try {
      names = readdirSync(root);
    } catch {
      continue;
    }
    for (const v of names) {
      const n = { path: join(root, v, "bin", "node"), version: v };
      if (fits(n)) found.push(n);
    }
  }
  const bare = (v: string) => v.replace(/^v/, "");
  return found.sort((a, b) => compareSemver(bare(b.version), bare(a.version)) ?? 0)[0];
}

/** The command-line flags of `mesh upgrade` for these options (the relaunch runs the same upgrade). */
function upgradeArgs(opts: InstallOptions): string[] {
  return [
    ...(opts.force ? ["--force"] : []),
    ...(opts.packageFile !== undefined ? ["--package", resolve(opts.packageFile)] : []),
    ...(opts.noSetup ? ["--no-setup"] : []),
    ...(opts.noRestart ? ["--no-restart"] : []),
  ];
}

export interface InstallOptions {
  /** Skip the hub gate; with a daemon older than 0.1.51, restart its service although runs are live. */
  force?: boolean;
  /** `--package FILE`: install a local tarball (no manifest, no checksum, no gate). */
  packageFile?: string;
  noSetup?: boolean;
  noRestart?: boolean;
  /** The terminal UI never takes the service-manager path for an older daemon. */
  fromTui?: boolean;
}

export type RestartOptions = Omit<InstallOptions, "packageFile">;

export interface UpgradeResult {
  /** 0 upgraded or already current, 1 failed, 2 a refused downgrade, 3 this install does not upgrade itself. */
  code: 0 | 1 | 2 | 3;
  /** One line: what happened, or why it failed. */
  message: string;
  from?: string;
  to?: string;
  /** A new package was installed. */
  installed?: boolean;
  /** The daemon came back on the installed version. */
  restarted?: boolean;
  /** Open sessions on older hooks after the restart (the daemon's `oldHooks`). */
  oldHooks?: number;
  /** This Node is too old for the release, and this one fits: run the upgrade again with it (internal). */
  relaunch?: NodeFound & { needs: string; mine: string };
}

/** The real deps for a CLI process; `client` only when daemon.json exists. */
export function processUpgradeDeps(c: { io: Io; paths: MeshPaths; env: Env; self: readonly string[]; version: string }): UpgradeDeps {
  let client: UpgradeClient | undefined;
  try {
    if (existsSync(c.paths.daemonConfig)) client = new DaemonClient(DaemonConfig.parse(JSON.parse(readFileSync(c.paths.daemonConfig, "utf8"))));
  } catch {
    client = undefined;
  }
  return {
    fetch: globalThis.fetch,
    spawn: processSpawn,
    now: Date.now,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    io: c.io,
    env: c.env,
    paths: c.paths,
    self: c.self,
    version: c.version,
    client,
    signals: process,
    relaunch: (argv, env) => reexec(argv, env),
  };
}

/** One run's helpers: output that never throws (a closed terminal), the lock, children. */
class Run {
  readonly d: UpgradeDeps;
  readonly lockFile: string;
  readonly dir: string;
  lock: UpgradeLock | undefined;
  private told = false;
  private restoreSignals: (() => void) | undefined;
  private releaseOutput: (() => void) | undefined;

  constructor(d: UpgradeDeps) {
    this.d = d;
    this.lockFile = upgradeLockPath(d.paths.stateDir);
    this.dir = join(d.paths.stateDir, "upgrade");
  }

  say(line: string): void {
    try {
      this.d.io.out(line);
    } catch {
      // the terminal is gone; the upgrade goes on
    }
  }

  warn(line: string): void {
    try {
      this.d.io.err(line);
    } catch {
      // as above
    }
  }

  get pid(): number {
    return this.d.pid ?? process.pid;
  }

  alive(pid: number): boolean {
    return (this.d.alive ?? pidAlive)(pid);
  }

  /**
   * Take the lock and start ignoring SIGINT, SIGHUP and SIGTERM, and errors of the terminal or
   * pipe the output goes to (a closed terminal, `mesh upgrade | head -1`): the upgrade runs to its end.
   */
  take(phase: string): LockTake {
    const lock: UpgradeLock = { pid: this.pid, startedAt: this.d.now(), phase };
    const r = takeUpgradeLock(this.lockFile, lock, { now: () => this.d.now(), alive: (p) => this.alive(p) });
    if (!r.ok) return r;
    this.lock = lock;
    this.releaseOutput = holdOutput();
    const sigs = this.d.signals ?? process;
    const onSignal = () => {
      if (this.told) return;
      this.told = true;
      this.warn("upgrade in progress; it cannot be interrupted safely");
    };
    const names: NodeJS.Signals[] = ["SIGINT", "SIGHUP", "SIGTERM"];
    for (const s of names) sigs.on(s, onSignal);
    this.restoreSignals = () => {
      for (const s of names) sigs.off(s, onSignal);
    };
    return r;
  }

  /** Is the lock file still this run's (not taken over by another process)? */
  private ours(): boolean {
    const cur = readUpgradeLock(this.lockFile);
    return cur !== undefined && cur !== "unreadable" && this.lock !== undefined && cur.pid === this.lock.pid && cur.startedAt === this.lock.startedAt;
  }

  /** Record the phase in the lock; false when the lock is no longer this run's (another upgrade took it over). */
  phase(phase: string, extra: Partial<UpgradeLock> = {}): boolean {
    if (!this.lock) return true;
    this.lock = { ...this.lock, ...extra, phase, touchedAt: this.d.now() };
    if (!this.ours()) {
      this.warn(`mesh: ${this.lockFile} is no longer this upgrade's`);
      return false;
    }
    try {
      writeFileAtomic(this.lockFile, JSON.stringify(this.lock), { mode: 0o600 });
    } catch (e) {
      this.warn(`mesh: could not update ${this.lockFile}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return true;
  }

  /** Remove the lock (only while it is this run's) and restore the signal and output handling. */
  release(): void {
    if (this.lock && this.ours()) rmSync(this.lockFile, { force: true });
    this.lock = undefined;
    this.restoreSignals?.();
    this.restoreSignals = undefined;
    this.releaseOutput?.();
    this.releaseOutput = undefined;
  }

  /** Children see the same Node first on PATH (npm's shebang), in their own process group. */
  spawn(file: string, args: readonly string[], timeoutMs: number): Promise<SpawnResult> {
    const node = this.d.self[0] as string;
    const env: Env = { ...this.d.env, PATH: [dirname(node), this.d.env.PATH].filter(Boolean).join(delimiter) };
    return this.d.spawn(file, args, { timeoutMs, detached: true, env });
  }

  async status(): Promise<DaemonStatus | undefined> {
    try {
      return await this.d.client?.status();
    } catch {
      return undefined;
    }
  }

  tarball(version: string): string {
    return join(this.dir, `${PACKAGE_NAME}-${version}.tgz`);
  }
}

const fail = (code: 1 | 2 | 3, message: string, extra: Partial<UpgradeResult> = {}): UpgradeResult => ({ code, message, ...extra });

/** Which agents `mesh setup` refreshes: what is set up now (worked out before npm runs). */
export function setupAgent(paths: MeshPaths, self: readonly string[]): "claude" | "opencode" | "all" | undefined {
  if (!existsSync(paths.daemonConfig)) return undefined;
  let claude: boolean;
  try {
    const config = DaemonConfig.parse(JSON.parse(readFileSync(paths.daemonConfig, "utf8")));
    claude = inspectSettingsFile(paths.claudeSettings, config).installed.length > 0;
  } catch {
    claude = false;
  }
  let opencode: boolean;
  try {
    const st = pluginStatus(paths.opencodePlugin, { daemonConfigPath: paths.daemonConfig, mcpCommand: [...self, "mcp"] });
    opencode = st.state === "current" || st.state === "outdated";
  } catch {
    opencode = false;
  }
  return claude && opencode ? "all" : opencode ? "opencode" : "claude";
}

// ---------------------------------------------------------------------------------------------
// install and restartOnly

/** Print the result's line (stdout on success, stderr otherwise) and hand it back. */
function done(run: Run, r: UpgradeResult): UpgradeResult {
  if (r.code === 0) run.say(r.message);
  else run.warn(r.message);
  return r;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function brokenText(base: string, version: string, prefix: string): string {
  return `mesh may be broken. Reinstall it: curl -fsSL ${base}/latest/download/install.sh | MESH_VERSION=${version} MESH_PREFIX=${prefix} sh`;
}

/**
 * Steps 1 to 9 of the plan (section 5): only for a `prefix` install. Prints each phase; the result's
 * `message` is printed last.
 */
export async function install(opts: InstallOptions, d: UpgradeDeps): Promise<UpgradeResult> {
  const info = installInfo(d.self[1] as string, d.uid !== undefined ? { uid: d.uid } : {});
  const run = new Run(d);
  if (info.kind !== "prefix" || info.prefix === undefined) return done(run, fail(3, installText(info)));
  const node = d.self[0] as string;
  const npm = findNpm(node, d.env.PATH);
  if (!npm) return done(run, fail(1, `npm was not found next to ${node} or on PATH; nothing was changed`));
  if (opts.packageFile !== undefined && !existsSync(opts.packageFile)) return done(run, fail(1, `${opts.packageFile}: no such file`));
  const taken = run.take("plan");
  if (!taken.ok) return done(run, fail(1, taken.message));
  let r: UpgradeResult;
  try {
    r = await installLocked(run, info, info.prefix, npm, opts, taken.recovered);
    if (!r.relaunch) return done(run, r);
  } finally {
    run.release();
  }
  // The lock is free again: the relaunched upgrade takes it itself.
  const n = r.relaunch;
  if (!n || !d.relaunch) return done(run, r);
  run.say(`this mesh runs Node ${n.mine}; the release needs ${n.needs}: running the upgrade again on ${n.path} (${n.version})`);
  const env: Env = { ...d.env, PATH: [dirname(n.path), d.env.PATH].filter(Boolean).join(delimiter), [RELAUNCHED_ENV]: "1" };
  const code = await d.relaunch([n.path, d.self[1] as string, "upgrade", ...upgradeArgs(opts)], env);
  return { code: code === 0 ? 0 : code === 2 ? 2 : code === 3 ? 3 : 1, message: code === 0 ? "upgraded on another Node" : `the upgrade on ${n.path} ended with exit code ${code}` };
}

/** `mesh upgrade --restart` and the TUI's "daemon behind": restart the daemon on what is installed, then refresh the setup. Every install kind. */
export async function restartOnly(opts: RestartOptions, d: UpgradeDeps): Promise<UpgradeResult> {
  const info = installInfo(d.self[1] as string, d.uid !== undefined ? { uid: d.uid } : {});
  const run = new Run(d);
  const taken = run.take("restart");
  if (!taken.ok) return done(run, fail(1, taken.message));
  try {
    // Worked out before repair can run npm (REQ-UPD-25).
    const agent = setupAgent(d.paths, d.self);
    if (taken.recovered) {
      run.say(`an earlier upgrade was cut short (pid ${taken.recovered.pid}, phase ${taken.recovered.phase || "unknown"}); finishing it`);
      const npm = findNpm(d.self[0] as string, d.env.PATH);
      if (taken.recovered.phase === "install" && info.kind === "prefix" && info.prefix !== undefined && npm && !(await repair(run, info.prefix, npm, taken.recovered))) {
        return done(run, fail(1, brokenText(releaseBase(d.env), taken.recovered.previous ?? d.version, info.prefix)));
      }
    }
    const installed = readPackageVersion(packageRoot(info)) ?? d.version;
    const status = await run.status();
    return done(run, await restartAndSetup(run, opts, { target: installed, from: installed, status, agent, restartOnly: true }));
  } finally {
    run.release();
  }
}

async function installLocked(run: Run, info: InstallInfo, prefix: string, npm: string, opts: InstallOptions, recovered: UpgradeLock | undefined): Promise<UpgradeResult> {
  const d = run.d;
  const base = releaseBase(d.env);
  const pkgDir = packageRoot(info);
  // Worked out before repair or npm runs (REQ-UPD-25).
  const agent = setupAgent(d.paths, d.self);
  if (recovered) {
    run.say(`an earlier upgrade was cut short (pid ${recovered.pid}, phase ${recovered.phase || "unknown"}); repairing it`);
    if (recovered.phase === "restart" || recovered.phase === "setup") {
      const installed = readPackageVersion(pkgDir) ?? d.version;
      return restartAndSetup(run, opts, { target: installed, from: installed, status: await run.status(), agent, restartOnly: true });
    }
    if (recovered.phase === "install" && !(await repair(run, prefix, npm, recovered))) return fail(1, brokenText(base, recovered.previous ?? d.version, prefix));
  }

  // 1. Plan. The installed version is read only now, under the lock.
  const installed = readPackageVersion(pkgDir);
  if (!installed) return fail(1, `cannot read the installed version in ${pkgDir}`);
  const status = await run.status();
  let target: string;
  let manifest: ReleaseManifest | undefined;
  let engines: string | undefined;
  if (opts.packageFile !== undefined) {
    const pk = await readTarballPackage(run, opts.packageFile);
    if (typeof pk === "string") return fail(1, pk);
    if (pk.name !== PACKAGE_NAME) return fail(1, `${opts.packageFile} is not a ${PACKAGE_NAME} package (its name is ${pk.name ?? "missing"})`);
    if (!pk.version || compareSemver(pk.version, pk.version) === undefined) return fail(1, `${opts.packageFile} has no valid version`);
    target = pk.version;
    engines = pk.engines;
  } else {
    const bad = baseProblem(base);
    if (bad) return fail(1, bad);
    const pick = await pickTarget(run, { installed, status, base, force: opts.force === true });
    if (pick.error) {
      // Offline, but the daemon is behind what is installed: that restart needs no release check.
      if (status?.version !== undefined && compareSemver(status.version, installed) === -1) {
        run.warn(pick.error);
        run.say(`mesh ${installed} is installed; the daemon runs ${status.version}`);
        return restartAndSetup(run, opts, { target: installed, from: installed, status, agent, restartOnly: true });
      }
      return fail(1, pick.error);
    }
    if (pick.held) return fail(1, `mesh ${pick.held.latest} waits for your hub (${pick.held.hubVersion ?? "version unknown"}). Upgrade the hub first, or run: mesh upgrade --force`);
    if (!pick.target) {
      if (status?.version !== undefined && compareSemver(status.version, installed) === -1) {
        run.say(`mesh ${installed} is installed; the daemon runs ${status.version}`);
        return restartAndSetup(run, opts, { target: installed, from: installed, status, agent, restartOnly: true });
      }
      return { code: 0, message: `mesh ${installed} is the latest release`, from: installed, to: installed };
    }
    target = pick.target;
    if (status?.update && status.update.base !== base) run.say(`the daemon checks ${status.update.base}; installing from ${base}`);
    try {
      manifest = await checkRelease({ fetch: d.fetch, base, tag: target, version: d.version });
    } catch (e) {
      return fail(1, `release ${target} was not found at ${base} (${errorText(e)})`);
    }
    if (manifest.version !== target) return fail(1, `release ${target} was not found at ${base} (its manifest names ${manifest.version})`);
    engines = manifest.engines;
  }
  const cmp = compareSemver(target, installed);
  if (cmp === undefined) return fail(1, `cannot compare ${target} with the installed ${installed}`);
  if (cmp === -1) {
    return fail(2, `mesh ${target} is older than the installed ${installed}; mesh does not downgrade (use the installer with MESH_VERSION, and expect to restore the daemon database)`);
  }
  if (engines) {
    const mine = d.nodeVersion ?? process.version;
    if (nodeSatisfies(engines, mine) === false) {
      const other = findNode(engines, d.env, status);
      // The TUI owns the terminal, and a relaunched upgrade never relaunches again.
      if (other && d.relaunch && !opts.fromTui && d.env[RELAUNCHED_ENV] !== "1") return { code: 1, message: "", relaunch: { ...other, needs: engines, mine } };
      const hint = other ? ` Run it on Node ${other.version}: PATH=${dirname(other.path)}${delimiter}$PATH mesh upgrade` : "";
      return fail(1, `mesh ${target} needs Node ${engines}; this mesh runs ${mine}. Nothing was changed.${hint}`);
    }
    if (status?.node && nodeSatisfies(engines, status.node) === false) return fail(1, `mesh ${target} needs Node ${engines}; the daemon runs ${status.node}. Nothing was changed`);
  }
  run.say(cmp === 0 ? `Reinstalling mesh ${target} in ${prefix}` : `Upgrading mesh ${installed} → ${target} in ${prefix}`);

  // 2-3. Download and verify (or take the local file).
  mkdirSync(run.dir, { recursive: true });
  run.phase("download", { target, previous: installed });
  const prev = run.tarball(installed);
  let tgz = run.tarball(target);
  if (opts.packageFile !== undefined) {
    if (resolve(opts.packageFile) !== tgz) {
      // A reinstall from a local file keeps the cached tarball of that version as the way back.
      if (tgz === prev) tgz = join(run.dir, `${PACKAGE_NAME}-${target}-local.tgz`);
      copyFileSync(opts.packageFile, tgz);
    }
    run.say(`✓ using ${opts.packageFile}`);
  } else if (manifest) {
    const got = await download(run, packageUrl(base, manifest), tgz, manifest.sha256, manifest.package);
    if (!got.ok) return fail(1, got.message);
    run.say(`✓ downloaded ${manifest.package} (${(got.bytes / 1_048_576).toFixed(1)} MB), sha256 ok`);
  }

  // 4. Keep the way back.
  if (!existsSync(prev) && opts.packageFile === undefined) await keepPrevious(run, base, installed, prev);
  const back = prev !== tgz && existsSync(prev) ? prev : undefined;

  // 5-6. Install and check; roll back on failure. From here on: built-ins and code already run.
  if (!run.phase("install")) return fail(1, "another mesh upgrade took over the upgrade lock; this one stopped before installing, and nothing was changed", { from: installed });
  const r = await npmInstall(run, npm, prefix, tgz);
  let why = r.code === 0 ? undefined : r.timedOut ? "npm install timed out" : `npm install failed${r.error ? `: ${r.error}` : ""}`;
  if (!why) {
    const v = await checkInstalled(run, pkgDir);
    if (v !== target) why = v === undefined ? "the new mesh does not start" : `the new mesh reports ${v}, not ${target}`;
  }
  if (why) {
    if (r.code !== 0 && r.out.trim()) run.warn(r.out.trimEnd().split("\n").slice(-30).join("\n"));
    if (back) {
      run.say(`${why}; reinstalling mesh ${installed}`);
      const again = await npmInstall(run, npm, prefix, back);
      if (again.code === 0 && (await checkInstalled(run, pkgDir)) === installed) {
        return fail(1, `the upgrade failed (${why}); mesh ${installed} is installed again`, { from: installed, to: installed });
      }
    }
    return fail(1, `the upgrade failed (${why}). ${brokenText(base, installed, prefix)}`, { from: installed });
  }
  run.say("✓ installed");

  // 7-9. Restart, setup, finish.
  return restartAndSetup(run, opts, {
    target,
    from: installed,
    status,
    agent,
    ...(manifest ? { hooksVersion: manifest.hooksVersion } : {}),
    ...(back ? { back } : {}),
    installed: true,
  });
}

/** Repair what an upgrade cut short in its `install` phase left: check what is installed, else reinstall the target's or the previous tarball. */
async function repair(run: Run, prefix: string, npm: string, lock: UpgradeLock): Promise<boolean> {
  // Carry the cut-short run's install phase into this run's lock, so a run killed during repair can be repaired too.
  run.phase("install", { ...(lock.target !== undefined ? { target: lock.target } : {}), ...(lock.previous !== undefined ? { previous: lock.previous } : {}) });
  const pkgDir = join(prefix, ...PKG_IN_PREFIX);
  const onDisk = readPackageVersion(pkgDir);
  if (onDisk && (await checkInstalled(run, pkgDir)) === onDisk) {
    run.say(`✓ the installed mesh ${onDisk} starts`);
    return true;
  }
  for (const v of [lock.target, lock.previous]) {
    if (!v) continue;
    const f = run.tarball(v);
    if (!existsSync(f)) continue;
    run.say(`reinstalling mesh ${v} from ${f}`);
    if ((await npmInstall(run, npm, prefix, f)).code === 0 && (await checkInstalled(run, pkgDir)) === v) {
      run.say(`✓ mesh ${v} is installed again`);
      return true;
    }
  }
  return false;
}

interface Pick {
  target?: string;
  held?: { latest: string; hubVersion?: string | undefined };
  error?: string;
}

/**
 * The newest release the hub gate allows (`force` skips it): the daemon's fresh `target`, else a
 * check of our own. RL-55 REQ-FU-2: a fresh `held` answer of the daemon is checked again with a
 * fresh hub version (the daemon's can be up to an hour old); offline, the daemon's answer stays.
 */
async function pickTarget(run: Run, o: { installed: string; status: DaemonStatus | undefined; base: string; force: boolean }): Promise<Pick> {
  const d = run.d;
  const u: UpdateInfo | undefined = o.status?.update;
  let cachedHeld: Pick["held"] | undefined;
  if (!o.force && u && d.now() - u.checkedAt < STATUS_FRESH_MS) {
    if (u.target && compareSemver(u.target, o.installed) === 1) return { target: u.target };
    if (u.held && compareSemver(u.latest, o.installed) === 1) cachedHeld = { latest: u.latest, hubVersion: u.hubVersion };
  }
  let latest: ReleaseManifest;
  try {
    latest = await checkRelease({ fetch: d.fetch, base: o.base, version: d.version });
  } catch (e) {
    if (cachedHeld) return { held: cachedHeld };
    return { error: `could not check for updates: ${errorText(e)}` };
  }
  const fresh = await hubGate(run, o.status);
  // The hub did not answer: the daemon's last hub version, not "version unknown".
  const gate = fresh.hubVersion === undefined && cachedHeld?.hubVersion !== undefined ? { ...fresh, hubVersion: cachedHeld.hubVersion } : fresh;
  const decision = decideUpdate({ current: o.installed, latest: latest.version, minHub: latest.minHub, hubVersion: gate.hubVersion, mode: gate.mode });
  if (decision?.target) return { target: decision.target };
  if (decision?.held) {
    if (!o.force) return { held: { latest: latest.version, hubVersion: gate.hubVersion } };
    run.say(`--force: not waiting for your hub (${gate.hubVersion ?? "version unknown"})`);
    return { target: latest.version };
  }
  return {};
}

/** Mode and hub version for the gate: the daemon's, else the team credentials (no credentials: no gate). */
async function hubGate(run: Run, status: DaemonStatus | undefined): Promise<{ mode: "team" | "solo" | "none"; hubVersion?: string | undefined }> {
  const d = run.d;
  let mode: "team" | "solo" | "none" = "none";
  let hubUrl: string | undefined;
  if (status?.mode) {
    mode = status.mode;
    hubUrl = status.hubUrl;
  } else {
    try {
      const creds = loadCredentials(d.paths);
      if (creds) {
        mode = "team";
        hubUrl = creds.hub;
      }
    } catch {
      mode = "none";
    }
  }
  if (mode !== "team" || !hubUrl) return { mode };
  return { mode, hubVersion: await fetchHubVersion({ fetch: d.fetch, hubUrl, version: d.version }) };
}

/** `package/package.json` of a tarball: name, version and engines.node; a string is the error. */
async function readTarballPackage(run: Run, file: string): Promise<{ name?: string; version?: string; engines?: string } | string> {
  const r = await run.spawn("tar", ["-xzOf", file, "package/package.json"], 30_000);
  if (r.code !== 0) return `cannot read package/package.json from ${file}${r.error ? ` (${r.error})` : ""}`;
  try {
    const j = JSON.parse(r.out) as { name?: unknown; version?: unknown; engines?: { node?: unknown } };
    return {
      ...(typeof j.name === "string" ? { name: j.name } : {}),
      ...(typeof j.version === "string" ? { version: j.version } : {}),
      ...(typeof j.engines?.node === "string" ? { engines: j.engines.node } : {}),
    };
  } catch {
    return `${file} has no readable package/package.json`;
  }
}

/** Download to `dest` through `dest.part`, with a size cap and, when given, the SHA-256 the manifest names. */
async function download(run: Run, url: string, dest: string, sha256: string | undefined, name: string): Promise<{ ok: true; bytes: number } | { ok: false; message: string }> {
  const d = run.d;
  const part = `${dest}.part`;
  let res: Response;
  try {
    res = await d.fetch(url, { headers: { "user-agent": `mesh-harness/${d.version}` }, redirect: "follow", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch (e) {
    return { ok: false, message: `the download of ${url} failed (${errorText(e)}); nothing was changed` };
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return { ok: false, message: `the download of ${url} failed (HTTP ${res.status}); nothing was changed` };
  }
  const hash = createHash("sha256");
  let bytes = 0;
  mkdirSync(dirname(part), { recursive: true });
  const fd = openSync(part, "w", 0o600);
  try {
    if (res.body) {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        bytes += chunk.byteLength;
        if (bytes > DOWNLOAD_MAX_BYTES) throw new Error(`larger than ${DOWNLOAD_MAX_BYTES / 1_048_576} MB`);
        hash.update(chunk);
        writeSync(fd, chunk);
      }
    }
  } catch (e) {
    closeSync(fd);
    rmSync(part, { force: true });
    return { ok: false, message: `the download of ${url} failed (${errorText(e)}); nothing was changed` };
  }
  closeSync(fd);
  const got = hash.digest("hex");
  if (sha256 !== undefined && got !== sha256) {
    rmSync(part, { force: true });
    return { ok: false, message: `checksum mismatch for ${name} (expected ${sha256}, got ${got}); nothing was changed` };
  }
  renameSync(part, dest);
  return { ok: true, bytes };
}

/** Step 4, best effort: the installed version's package, verified when its release has a manifest. */
async function keepPrevious(run: Run, base: string, version: string, dest: string): Promise<void> {
  const d = run.d;
  let got: { ok: true; bytes: number } | { ok: false; message: string };
  try {
    const m = await checkRelease({ fetch: d.fetch, base, tag: version, version: d.version });
    got = m.version === version ? await download(run, packageUrl(base, m), dest, m.sha256, m.package) : { ok: false, message: `the manifest names ${m.version}` };
  } catch (e) {
    if ((e as { status?: number }).status !== 404) {
      run.warn(`could not keep mesh ${version} to go back to (${errorText(e)}); a failed install ends with the installer command`);
      return;
    }
    // A release made before manifests existed (its manifest is a 404): its package, unverified.
    const name = `${PACKAGE_NAME}-${version}.tgz`;
    got = await download(run, packageUrl(base, { version, package: name }), dest, undefined, name);
  }
  if (got.ok) run.say(`✓ kept mesh ${version} to go back to`);
  else run.warn(`could not keep mesh ${version} to go back to (${got.message}); a failed install ends with the installer command`);
}

/** Step 5: the command `install.sh` runs, plus --ignore-scripts, in its own process group. */
function npmInstall(run: Run, npm: string, prefix: string, tgz: string): Promise<SpawnResult> {
  return run.spawn(npm, ["install", "--global", "--prefix", prefix, "--no-fund", "--no-audit", "--ignore-scripts", "--loglevel=error", tgz], NPM_TIMEOUT_MS);
}

/** Step 6: what the installed package's own `--version` prints, or undefined when it does not start. */
async function checkInstalled(run: Run, pkgDir: string): Promise<string | undefined> {
  const r = await run.spawn(run.d.self[0] as string, [join(pkgDir, ...ENTRY), "--version"], 30_000);
  if (r.code !== 0) return undefined;
  const lines = r.out.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines[lines.length - 1];
}

// ---------------------------------------------------------------------------------------------
// mesh upgrade --check

/** What `mesh upgrade --check --json` prints (section 5, "The command"). */
export interface CheckReport {
  /** This mesh's version. */
  current: string;
  /** The daemon's version, when one answers and reports it (0.1.51+). */
  daemon?: string;
  latest?: string;
  /** What `mesh upgrade` installs now: newer than `current` and allowed by the hub gate. */
  target?: string;
  held?: "hub";
  hubVersion?: string;
  install: { kind: InstallKind; prefix?: string };
  checkedAt: number;
  /** Why the check could not run. */
  error?: string;
}

export interface CheckOutcome {
  /** 0 when the check ran, 1 when it could not. */
  code: 0 | 1;
  report: CheckReport;
  /** The lines for a person, in order (the last is the answer). */
  lines: string[];
  /** Side notes (the daemon's checks are off, an older daemon): stderr. */
  notes: string[];
}

/**
 * `mesh upgrade --check`: ask the daemon to check now (`POST /local/update-check`), or check from
 * here when no daemon answers, its checks are off, or it is older than 0.1.51. Without a daemon the
 * hub gate's input comes from the team credentials. Nothing is installed and no lock is taken.
 */
export async function checkForUpdate(d: UpgradeDeps): Promise<CheckOutcome> {
  const info = installInfo(d.self[1] as string, d.uid !== undefined ? { uid: d.uid } : {});
  const run = new Run(d);
  const current = d.version;
  const notes: string[] = [];
  const status = await run.status();
  let base = releaseBase(d.env);
  let latest: string | undefined;
  let target: string | undefined;
  let held: "hub" | undefined;
  let hubVersion: string | undefined;
  let checkedAt = d.now();
  let error: string | undefined;
  let asked = false;
  if (status && d.client) {
    try {
      const r = await d.client.updateCheck();
      asked = true;
      checkedAt = r.checkedAt || checkedAt;
      if (r.error !== undefined) error = r.error;
      if (r.update) {
        base = r.update.base;
        latest = r.update.latest;
        target = r.update.target;
        held = r.update.held;
        hubVersion = r.update.hubVersion;
      }
    } catch (e) {
      if (updateCheckOffReason(e)) {
        const why = e instanceof DaemonHttpError && typeof e.body.error === "string" ? e.body.error : "update checks are off";
        notes.push(`the daemon: ${why}; checking from here`);
      } else if (e instanceof DaemonHttpError && e.status === 404) {
        notes.push("this daemon is older than 0.1.51; restart it with: mesh upgrade --restart");
      } else {
        notes.push(`the daemon did not answer the check (${errorText(e)}); checking from here`);
      }
    }
  }
  if (!asked) {
    try {
      const m = await checkRelease({ fetch: d.fetch, base, version: d.version });
      latest = m.version;
      checkedAt = d.now();
      const gate = await hubGate(run, status);
      if (gate.mode === "team") hubVersion = gate.hubVersion;
      const dec = decideUpdate({ current, latest, minHub: m.minHub, hubVersion: gate.hubVersion, mode: gate.mode });
      target = dec?.target;
      held = dec?.held;
    } catch (e) {
      error = errorText(e);
    }
  }
  // The daemon answers for its own version; this mesh may be newer (a daemon not restarted yet).
  if (target !== undefined && compareSemver(target, current) !== 1) target = undefined;
  if (held !== undefined && (latest === undefined || compareSemver(latest, current) !== 1)) held = undefined;

  const report: CheckReport = {
    current,
    ...(status?.version !== undefined ? { daemon: status.version } : {}),
    ...(latest !== undefined ? { latest } : {}),
    ...(target !== undefined ? { target } : {}),
    ...(held !== undefined ? { held } : {}),
    ...(hubVersion !== undefined ? { hubVersion } : {}),
    install: { kind: info.kind, ...(info.prefix !== undefined ? { prefix: info.prefix } : {}) },
    checkedAt,
    ...(error !== undefined ? { error } : {}),
  };
  const lines: string[] = [];
  const daemonV = status?.version;
  if (daemonV !== undefined) {
    const cmp = compareSemver(daemonV, current);
    if (cmp === -1) lines.push(`the daemon runs ${daemonV}, this mesh is ${current}; restart it with: mesh upgrade --restart`);
    else if (cmp === 1) lines.push(`the daemon runs ${daemonV}, newer than this mesh (${current}); start mesh again to use it`);
  }
  if (error !== undefined) {
    lines.push(`could not check for updates: ${error}`);
    return { code: 1, report, lines, notes };
  }
  if (target !== undefined) {
    lines.push(info.kind === "prefix" ? `mesh ${target} is available (this is ${current}). Run: mesh upgrade` : `mesh ${target} is available (this is ${current}). ${installText(info)}`);
    lines.push(`Release notes: ${base}/tag/v${target}`);
  } else if (held !== undefined && latest !== undefined) {
    lines.push(`mesh ${latest} is available (this is ${current}); it waits for your hub (${hubVersion ?? "version unknown"}) to be upgraded. Upgrade the hub first, or run: mesh upgrade --force`);
  } else if (compareSemver(current, current) === undefined) {
    lines.push(`this mesh's version (${current}) is not a release${latest !== undefined ? `; the latest release is ${latest}` : ""}`);
  } else if (latest !== undefined && compareSemver(latest, current) === -1) {
    lines.push(`mesh ${current} is newer than the latest release (${latest})`);
  } else {
    lines.push(`mesh ${current} is the latest release`);
  }
  return { code: 0, report, lines, notes };
}

// ---------------------------------------------------------------------------------------------
// The command

export const UPGRADE_USAGE = [
  "usage: mesh upgrade [--check] [--json] [--restart] [--package FILE] [--force] [--no-setup] [--no-restart]",
  "  mesh upgrade                 install the newest release mesh may have, restart the daemon in place, refresh the setup",
  "  mesh upgrade --check         only look (--json for a machine-readable answer); exit 1 when the check could not run",
  "  mesh upgrade --restart       restart the daemon on what is installed and refresh the setup (any install)",
  "  --package FILE               install a local mesh-harness .tgz (no download, no checksum, no hub gate)",
  "  --force                      do not wait for the team hub; with a daemon older than 0.1.51, restart its service although runs are live",
  "  --no-setup                   do not run mesh setup afterwards (also MESH_NO_SETUP=1)",
  "  --no-restart                 do not restart the daemon",
  "exit: 0 upgraded or already current, 1 failed, 2 usage or a refused downgrade, 3 this install does not upgrade itself",
].join("\n");

const UPGRADE_FLAGS = new Set(["check", "json", "restart", "package", "force", "no-setup", "no-restart"]);

/** `mesh upgrade`: the CLI face of `install`, `restartOnly` and `checkForUpdate`. Typing it is the consent; there is no prompt. */
export function upgradeCommand(c: CliEnv, makeDeps: (c: CliEnv) => UpgradeDeps = processUpgradeDeps): Command {
  return {
    name: "upgrade",
    summary: "install the newest mesh release and restart the daemon in place (--check to only look)",
    help: UPGRADE_USAGE,
    async run(args) {
      const a = parseArgs(args, ["package"]);
      const usage = (why: string) => {
        c.io.err(`mesh upgrade: ${why}\n${UPGRADE_USAGE.split("\n")[0]}`);
        return 2;
      };
      const unknown = [...a.flags.keys()].find((f) => !UPGRADE_FLAGS.has(f));
      if (unknown !== undefined) return usage(`unknown option --${unknown}`);
      if (a.positional.length > 0) return usage(`unexpected argument ${a.positional[0]}`);
      const pkg = a.flags.get("package");
      if (pkg === true || pkg === "") return usage("--package needs a file");
      const others = ["restart", "package", "force", "no-setup", "no-restart"].filter((f) => a.has(f));
      if (a.has("check") && others.length > 0) return usage(`--check does not go with --${others[0]}`);
      if (a.has("json") && !a.has("check")) return usage("--json goes with --check");
      if (a.has("restart") && a.has("package")) return usage("--restart does not go with --package");
      if (a.has("restart") && a.has("no-restart")) return usage("--restart does not go with --no-restart");
      const d = makeDeps(c);
      if (a.has("check")) {
        const r = await checkForUpdate(d);
        for (const n of r.notes) c.io.err(n);
        if (a.has("json")) c.io.out(JSON.stringify(r.report, null, 2));
        else if (r.code === 0) for (const l of r.lines) c.io.out(l);
        else for (const l of r.lines) c.io.err(l);
        return r.code;
      }
      const opts: RestartOptions = {
        ...(a.has("force") ? { force: true } : {}),
        ...(a.has("no-setup") ? { noSetup: true } : {}),
        ...(a.has("no-restart") ? { noRestart: true } : {}),
      };
      if (a.has("restart")) return (await restartOnly(opts, d)).code;
      return (await install({ ...opts, ...(typeof pkg === "string" ? { packageFile: pkg } : {}) }, d)).code;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Restart, setup, finish (steps 7 to 9)

interface Finish {
  /** The version the daemon must come back on (what is installed). */
  target: string;
  from: string;
  status: DaemonStatus | undefined;
  agent: "claude" | "opencode" | "all" | undefined;
  hooksVersion?: number;
  /** The kept previous tarball, named when the daemon does not come back. */
  back?: string;
  installed?: boolean;
  restartOnly?: boolean;
}

async function restartAndSetup(run: Run, opts: RestartOptions, f: Finish): Promise<UpgradeResult> {
  const d = run.d;
  run.phase("restart", { target: f.target });
  const base: Partial<UpgradeResult> = { from: f.from, to: f.target, ...(f.installed ? { installed: true } : {}) };
  let restarted = false;
  let oldHooks: number | undefined;
  if (opts.noRestart) run.say("the daemon was not restarted (--no-restart)");
  else if (!d.client || !f.status) run.say("the daemon is not running; start it with mesh up");
  else {
    const r = await restartDaemon(run, opts, f);
    if (!r.ok) return fail(1, r.message, base);
    restarted = true;
    oldHooks = r.oldHooks;
  }
  run.phase("setup");
  await refreshSetup(run, opts, f.agent, f.hooksVersion);
  prune(run, [f.target, f.from]);
  const lines = [f.restartOnly ? (restarted ? `The daemon runs mesh ${f.target}.` : `mesh ${f.target} is installed.`) : f.from === f.target ? `Reinstalled mesh ${f.target}.` : `Upgraded to mesh ${f.target}.`];
  if (f.hooksVersion !== undefined && f.hooksVersion > HOOKS_VERSION) lines.push(`Hooks change (v${HOOKS_VERSION} → v${f.hooksVersion}): open sessions keep theirs until restarted.`);
  if (oldHooks) lines.push(`${oldHooks} open session${oldHooks === 1 ? "" : "s"} keep${oldHooks === 1 ? "s" : ""} their old hooks until you restart them.`);
  return { code: 0, message: lines.join(" "), ...base, restarted, ...(oldHooks !== undefined ? { oldHooks } : {}) };
}

type Restarted = { ok: true; oldHooks?: number | undefined } | { ok: false; message: string };

/**
 * Step 7. A daemon that reports a version (0.1.51+) restarts itself in place through
 * `POST /local/restart`, however it runs: never `systemctl` or `launchctl`. An older one only from
 * a shell, through its service manager, and only with no live run or with --force.
 */
async function restartDaemon(run: Run, opts: RestartOptions, f: Finish): Promise<Restarted> {
  const client = run.d.client as UpgradeClient;
  const status = f.status as DaemonStatus;
  if (status.version === undefined) {
    if (opts.fromTui) return { ok: false, message: "this daemon is older than 0.1.51; restart it with: mesh upgrade --restart" };
    return legacyRestart(run, opts, f);
  }
  let pid: number;
  try {
    pid = (await client.restart()).pid;
  } catch (e) {
    return { ok: false, message: `the daemon did not restart (${errorText(e)})` };
  }
  const oldPid = status.pid ?? pid;
  const w = await waitFor(run, f.target, oldPid, false, status.bootId);
  if (!w.ok) return { ok: false, message: await notBackText(run, f, oldPid, w.why) };
  run.say(`✓ daemon restarted (in place, pid ${w.status.pid ?? pid}), now ${f.target}`);
  return { ok: true, oldHooks: w.status.oldHooks };
}

async function legacyRestart(run: Run, opts: RestartOptions, f: Finish): Promise<Restarted> {
  const d = run.d;
  const platform = d.platform ?? process.platform;
  const uid = d.uid ?? process.getuid?.() ?? 0;
  let how: { name: string; file: string; args: string[] } | undefined;
  if (platform === "linux" && (await run.spawn("systemctl", ["--user", "is-active", "mesh.service"], 10_000)).code === 0) {
    how = { name: "mesh.service", file: "systemctl", args: ["--user", "restart", "mesh.service"] };
  } else if (platform === "darwin" && (await run.spawn("launchctl", ["print", `gui/${uid}/${LAUNCHD_LABEL}`], 10_000)).code === 0) {
    how = { name: LAUNCHD_LABEL, file: "launchctl", args: ["kickstart", "-k", `gui/${uid}/${LAUNCHD_LABEL}`] };
  }
  if (!how) return { ok: false, message: "the daemon is older than 0.1.51 and does not run as a service: restart the daemon yourself (stop mesh up and start it again), then run mesh upgrade --restart to refresh your setup" };
  let live: number | undefined;
  try {
    live = (await (d.client as UpgradeClient).runs()).filter((r) => r.state === "running").length;
  } catch (e) {
    live = e instanceof DaemonHttpError && e.status === 404 ? 0 : undefined;
  }
  run.warn(`restarting ${how.name} stops ${live ?? "any"} headless run${live === 1 ? "" : "s"} and any sessions the daemon launched`);
  if (live !== 0 && !opts.force) return { ok: false, message: "wait for the runs to end, then run mesh upgrade --restart (or pass --force to stop them now)" };
  const r = await run.spawn(how.file, how.args, 60_000);
  if (r.code !== 0) return { ok: false, message: `${how.file} ${how.args.join(" ")} failed${r.out.trim() ? `: ${r.out.trim()}` : ""}` };
  const w = await waitFor(run, f.target, undefined, true);
  if (!w.ok) return { ok: false, message: await notBackText(run, f, undefined, w.why) };
  run.say(`✓ daemon restarted (${how.name}), now ${f.target}`);
  return { ok: true, oldHooks: w.status.oldHooks };
}

/**
 * Wait until the daemon answers with `target`. The old version still answering 10 s after the 202
 * fails at once; a silent port is waited on up to 120 s while the old pid lives. `legacy` (a service
 * restart): the old daemon answers until the service manager stops it, so only the 120 s bound holds.
 * `oldBoot`: the daemon's `bootId` before the restart; an answer with it is the old process still
 * answering, even on the target version (`--restart` of a current daemon, a `--package` reinstall).
 */
async function waitFor(run: Run, target: string, oldPid: number | undefined, legacy: boolean, oldBoot?: string): Promise<{ ok: true; status: DaemonStatus } | { ok: false; why: string }> {
  const d = run.d;
  const t0 = d.now();
  for (;;) {
    const st = await run.status();
    const t = d.now() - t0;
    if (st) {
      if (st.version === target && (oldBoot === undefined || st.bootId !== oldBoot)) return { ok: true, status: st };
      const still = st.version === target ? "the daemon from before the restart still answers" : `${st.version ? `mesh ${st.version}` : "the older daemon"} still answers`;
      if (!legacy && t >= RESTART_OLD_VERSION_MS) return { ok: false, why: still };
      if (t >= RESTART_SILENT_MS) return { ok: false, why: still };
    } else {
      if (t >= RESTART_SILENT_MS) return { ok: false, why: `nothing answered for ${RESTART_SILENT_MS / 1000} s` };
      if (oldPid !== undefined && !run.alive(oldPid)) return { ok: false, why: `its process (pid ${oldPid}) is gone` };
    }
    await d.sleep(POLL_MS);
  }
}

/** The failure text of step 7: where the log is, by how the daemon runs, and the way back. */
async function notBackText(run: Run, f: Finish, oldPid: number | undefined, why: string): Promise<string> {
  const d = run.d;
  const platform = d.platform ?? process.platform;
  let where = "the terminal where mesh up runs";
  if (platform === "linux") {
    const r = await run.spawn("systemctl", ["--user", "show", "mesh.service", "-p", "MainPID", "--value"], 10_000);
    const main = Number(r.out.trim());
    if (r.code === 0 && main > 0 && (oldPid === undefined || main === oldPid)) where = "journalctl --user -u mesh.service -n 50";
  } else if (platform === "darwin") {
    const uid = d.uid ?? process.getuid?.() ?? 0;
    const r = await run.spawn("launchctl", ["print", `gui/${uid}/${LAUNCHD_LABEL}`], 10_000);
    if (r.code === 0 && (oldPid === undefined || new RegExp(`\\bpid = ${oldPid}\\b`).test(r.out))) where = join(d.paths.stateDir, "daemon.log");
  }
  const lines = [`the daemon did not come back on ${f.target} (${why}). Its log: ${where}.`];
  if (f.back) lines.push(`The previous package is ${f.back}; going back to ${f.from} is safe only if the log shows the new daemon stopped before it migrated the database.`);
  lines.push("Run mesh upgrade again to retry the restart.");
  return lines.join(" ");
}

/** Step 8: the new binary's `mesh setup` for the agents set up before; a failure is a warning. */
async function refreshSetup(run: Run, opts: RestartOptions, agent: Finish["agent"], hooksVersion: number | undefined): Promise<void> {
  const d = run.d;
  if (opts.noSetup || d.env.MESH_NO_SETUP === "1" || agent === undefined) return;
  const r = await run.spawn(d.self[0] as string, [d.self[1] as string, "setup", "--agent", agent], 120_000);
  if (r.code !== 0) {
    run.warn("mesh setup failed; run it yourself to see why");
    return;
  }
  const what = agent === "opencode" ? "OpenCode plugin" : `hooks${hooksVersion !== undefined ? ` v${hooksVersion}` : ""}, MCP server`;
  run.say(`✓ setup refreshed (${what}, skills)`);
}

/** Step 9: keep only the target's and the previous version's tarballs. */
function prune(run: Run, keep: string[]): void {
  const names = new Set(keep.map((v) => `${PACKAGE_NAME}-${v}.tgz`));
  let files: string[];
  try {
    files = readdirSync(run.dir);
  } catch {
    return;
  }
  for (const f of files) {
    if (names.has(f)) continue;
    if (f.endsWith(".tgz") || f.endsWith(".part")) rmSync(join(run.dir, f), { force: true });
  }
}
