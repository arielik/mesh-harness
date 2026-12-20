// RL-60: mesh setup (and mesh upgrade, whose last step runs the new mesh's setup) builds the TUI startup
// snapshot in the background and removes the snapshots of older versions. The build is started through a
// fake spawn and the cache is a temporary folder: no node process is started, no real cache is touched.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Runner } from "../src/claude/index.ts";
import type { Command } from "../src/cli/commands.ts";
import { meshCommands, type CliEnv } from "../src/cli/mesh-commands.ts";
import {
  buildSnapshot,
  buildSnapshotInBackground,
  SNAPSHOT_LOCK_STALE_MS,
  SNAPSHOT_OK,
  snapshotAtSetup,
  snapshotFiles,
  snapshotWhere,
  takeSnapshotLock,
  type BackgroundDeps,
  type SnapshotWhere,
} from "../src/cli/snapshot.ts";
import { resolvePaths } from "../src/protocol/index.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  // realpath: macOS reports its temp folder through /private/var (a symlink), as setup does (RL-61 CI fix).
  const d = realpathSync(mkdtempSync(join(tmpdir(), "mesh-rl60-snap-")));
  dirs.push(d);
  return d;
};

const KEY = "tui-1.2.3-node24.1.0-linux-x64";
const OLD = "tui-1.2.2-node24.1.0-linux-x64";

function place(): SnapshotWhere {
  const base = tmp();
  const distDir = join(base, "dist");
  mkdirSync(distDir, { recursive: true });
  writeFileSync(join(distDir, "snapshot.cjs"), "// bundle");
  return { version: "1.2.3", execPath: "/usr/bin/node", nodeVersion: "v24.1.0", platform: "linux", arch: "x64", distDir, cacheDir: join(base, "cache") };
}

/** A fake detached spawn: records each start; `fail` makes it throw; fireError() reports a start that failed later. */
function fakeDeps(o: { fail?: boolean; now?: number } = {}) {
  const starts: { file: string; args: string[]; env: Record<string, string | undefined> }[] = [];
  let onError: (() => void) | undefined;
  const deps: BackgroundDeps = {
    spawn(file, args, env, err) {
      if (o.fail) throw new Error("spawn EACCES");
      starts.push({ file, args: [...args], env });
      onError = err;
    },
    now: () => o.now ?? Date.now(),
    pid: 4242,
  };
  return { deps, starts, fireError: () => onError?.() };
}

function oldFiles(w: SnapshotWhere): string {
  const dir = snapshotFiles(w).dir;
  mkdirSync(dir, { recursive: true });
  for (const ext of ["blob", "json", "lock", "4242.tmp"]) writeFileSync(join(dir, `${OLD}.${ext}`), "old");
  // RL-61: a .lock or .tmp younger than 10 minutes is a build in progress and stays; these are an hour old.
  const hourAgo = (Date.now() - 3_600_000) / 1000;
  for (const ext of ["lock", "4242.tmp"]) utimesSync(join(dir, `${OLD}.${ext}`), hourAgo, hourAgo);
  writeFileSync(join(dir, "README"), "not ours");
  return dir;
}

/** A blob that passed its check, as a real build leaves it. */
function built(w: SnapshotWhere): void {
  buildSnapshot(w, {}, "/m", (_f, args) => {
    if (args.includes("--build-snapshot")) writeFileSync(args[1] as string, "blob");
    return { status: 0, stdout: `${SNAPSHOT_OK} 1.2.3\n`, stderr: "" };
  });
}

describe("RL-60 setup builds the TUI startup snapshot", () => {
  it("test_RL60_snap_missing_started_in_background: a detached mesh snapshot build of this mesh, under the lock", () => {
    const w = place();
    const f = fakeDeps();
    const r = snapshotAtSetup(w, { HOME: "/h" }, "/opt/mesh/dist/main.mjs", true, f.deps);
    expect(r).toEqual({ kind: "started", pruned: 0 });
    expect(f.starts).toHaveLength(1);
    const s = f.starts[0];
    expect(s?.file).toBe("/usr/bin/node");
    expect(s?.args).toEqual(["/opt/mesh/dist/main.mjs", "snapshot", "build", "--quiet"]);
    const lock = join(snapshotFiles(w).dir, `${KEY}.lock`);
    expect(s?.env.MESH_SNAPSHOT_LOCK).toBe(lock);
    expect(s?.env.HOME).toBe("/h");
    expect(readFileSync(lock, "utf8")).toBe("4242");
  });

  it("test_RL60_snap_old_versions_removed: only this version's files stay; other files are left alone", () => {
    const w = place();
    const dir = oldFiles(w);
    const r = snapshotAtSetup(w, {}, "/m", true, fakeDeps().deps);
    expect(r).toEqual({ kind: "started", pruned: 4 });
    expect(readdirSync(dir).sort()).toEqual(["README", `${KEY}.lock`]);
  });

  it("test_RL60_snap_ready_not_rebuilt: a current snapshot is kept, old ones still go", () => {
    const w = place();
    built(w);
    const dir = oldFiles(w);
    const f = fakeDeps();
    expect(snapshotAtSetup(w, {}, "/m", true, f.deps)).toEqual({ kind: "ready", pruned: 4 });
    expect(f.starts).toEqual([]);
    expect(readdirSync(dir).sort()).toEqual(["README", `${KEY}.blob`, `${KEY}.json`]);
  });

  it("test_RL60_snap_stale_and_failed_rebuilt: a reinstall of the same version, or a failed build, is built again", () => {
    const w = place();
    built(w);
    writeFileSync(join(w.distDir, "snapshot.cjs"), "// reinstalled");
    const f = fakeDeps();
    expect(snapshotAtSetup(w, {}, "/m", true, f.deps).kind).toBe("started");
    const v = place();
    buildSnapshot(v, {}, "/m", () => ({ status: 134, stdout: "", stderr: "Fatal" }));
    const g = fakeDeps();
    expect(snapshotAtSetup(v, {}, "/m", true, g.deps).kind).toBe("started");
    expect(g.starts).toHaveLength(1);
  });

  it("test_RL60_snap_off_respected: MESH_TUI_SNAPSHOT=off starts nothing and removes nothing", () => {
    const w = place();
    const dir = oldFiles(w);
    const f = fakeDeps();
    for (const v of ["off", "0"]) expect(snapshotAtSetup(w, { MESH_TUI_SNAPSHOT: v }, "/m", true, f.deps)).toEqual({ kind: "off" });
    expect(f.starts).toEqual([]);
    expect(readdirSync(dir)).toHaveLength(5);
  });

  it("test_RL60_snap_unsupported_quiet: no process.execve (Node, platform) or no snapshot.cjs (source) does nothing", () => {
    const w = place();
    const f = fakeDeps();
    expect(snapshotAtSetup(w, {}, "/m", false, f.deps)).toEqual({ kind: "unavailable" });
    rmSync(join(w.distDir, "snapshot.cjs"));
    expect(snapshotAtSetup(w, {}, "/m", true, f.deps)).toEqual({ kind: "unavailable" });
    expect(f.starts).toEqual([]);
    expect(existsSync(w.cacheDir)).toBe(false);
  });

  it("test_RL60_snap_lock_shared_with_tui: a build under way (TUI or setup) is not started twice; a stale lock is taken over", () => {
    const w = place();
    const now = Date.now();
    const f = fakeDeps({ now });
    // The TUI's first start took the lock a moment ago.
    expect(buildSnapshotInBackground(w, {}, "/m", f.deps)).toBe("started");
    expect(snapshotAtSetup(w, {}, "/m", true, f.deps)).toEqual({ kind: "building", pruned: 0 });
    expect(buildSnapshotInBackground(w, {}, "/m", f.deps)).toBe("locked");
    expect(f.starts).toHaveLength(1);
    // A lock left by a build that died long ago does not block.
    const lock = join(snapshotFiles(w).dir, `${KEY}.lock`);
    const old = (now - SNAPSHOT_LOCK_STALE_MS - 1000) / 1000;
    utimesSync(lock, old, old);
    expect(snapshotAtSetup(w, {}, "/m", true, f.deps).kind).toBe("started");
    expect(f.starts).toHaveLength(2);
  });

  it("test_RL60_snap_lock_exclusive: of two takers at once only one gets the lock", () => {
    const w = place();
    const f = snapshotFiles(w);
    const a = takeSnapshotLock(f, Date.now(), 1);
    const b = takeSnapshotLock(f, Date.now(), 2);
    expect(a).toBe(join(f.dir, `${KEY}.lock`));
    expect(b).toBeUndefined();
    expect(readFileSync(a as string, "utf8")).toBe("1");
  });

  it("test_RL60_snap_spawn_failure_releases_lock: a spawn that throws or errors later leaves no lock and never throws", () => {
    const w = place();
    const lock = join(snapshotFiles(w).dir, `${KEY}.lock`);
    const r = snapshotAtSetup(w, {}, "/m", true, fakeDeps({ fail: true }).deps);
    expect(r.kind).toBe("error");
    expect(existsSync(lock)).toBe(false);
    const f = fakeDeps();
    expect(snapshotAtSetup(w, {}, "/m", true, f.deps).kind).toBe("started");
    expect(existsSync(lock)).toBe(true);
    f.fireError();
    expect(existsSync(lock)).toBe(false);
  });

  it("test_RL60_snap_cache_unwritable_never_throws: a cache path that is a file gives an error result", () => {
    const w = place();
    writeFileSync(`${w.cacheDir}.file`, "x");
    const bad = { ...w, cacheDir: join(`${w.cacheDir}.file`, "sub") };
    const r = snapshotAtSetup(bad, {}, "/m", true, fakeDeps().deps);
    expect(r.kind).toBe("error");
  });

  it("test_RL60_snap_same_cache_path_as_tui: setup writes where the TUI start reads (MESH_CACHE_DIR, XDG, ~/.cache)", async () => {
    const t = setupCli();
    expect(await t.setup()).toBe(0);
    const lock = t.f.starts[0]?.env.MESH_SNAPSHOT_LOCK;
    const w = snapshotWhere("1.2.3", t.script, join(t.root, "cache"));
    expect(lock).toBe(join(snapshotFiles(w).dir, `${snapshotFiles(w).key}.lock`));
  });
});

/** mesh setup against temporary config, state, Claude and cache folders; the runner and the spawn are fakes. */
function setupCli(o: { env?: Record<string, string | undefined>; fail?: boolean; hasExecve?: boolean } = {}) {
  const root = tmp();
  const dist = join(root, "pkg", "dist");
  mkdirSync(dist, { recursive: true });
  const script = join(dist, "main.mjs");
  writeFileSync(script, "// main");
  writeFileSync(join(dist, "snapshot.cjs"), "// bundle");
  const out: string[] = [];
  const err: string[] = [];
  const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude") }, root);
  const runner: Runner = async () => ({ code: 0, stdout: "", stderr: "" });
  const f = fakeDeps({ fail: o.fail ?? false });
  const env: Record<string, string | undefined> = { HOME: root, MESH_CACHE_DIR: join(root, "cache"), ...o.env };
  const c: CliEnv = { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, paths, env, cwd: root, self: [process.execPath, script], version: "1.2.3", runner, snapshot: { deps: f.deps, hasExecve: o.hasExecve ?? true } };
  const cmd = meshCommands(c).find((x) => x.name === "setup") as Command;
  return { root, script, out, err, f, setup: (args: string[] = ["--no-mcp"]) => cmd.run(args) };
}

describe("RL-60 mesh setup's snapshot step", () => {
  it("test_RL60_snap_setup_line: setup starts the build, says so in one line and exits 0", async () => {
    const t = setupCli();
    const dir = join(t.root, "cache", "snapshot");
    mkdirSync(dir, { recursive: true });
    // RL-61: an older mesh for this same Node goes (another Node's files stay; test_RL61_prune_*).
    const oldBlob = `tui-0.0.1-node${process.version.replace(/^v/, "")}-${process.platform}-${process.arch}.blob`;
    writeFileSync(join(dir, oldBlob), "old");
    expect(await t.setup()).toBe(0);
    expect(t.f.starts).toHaveLength(1);
    expect(t.f.starts[0]?.args).toEqual([t.script, "snapshot", "build", "--quiet"]);
    const text = t.out.join("\n");
    expect(text).toContain("Building the TUI startup snapshot in the background");
    expect(text).toContain("Removed 1 file(s) of other versions.");
    expect(existsSync(join(dir, oldBlob))).toBe(false);
    // A second setup while the build runs starts no second one.
    expect(await t.setup()).toBe(0);
    expect(t.f.starts).toHaveLength(1);
    expect(t.out.join("\n")).toContain("The TUI startup snapshot is being built");
  });

  it("test_RL60_snap_setup_off_and_unsupported_quiet: no line, no build", async () => {
    for (const t of [setupCli({ env: { MESH_TUI_SNAPSHOT: "off" } }), setupCli({ hasExecve: false })]) {
      expect(await t.setup()).toBe(0);
      expect(t.f.starts).toEqual([]);
      expect(t.out.join("\n")).not.toMatch(/snapshot/i);
      expect(t.err).toEqual([]);
    }
  });

  it("test_RL60_snap_setup_failure_is_a_warning: a build that cannot start never fails setup", async () => {
    const t = setupCli({ fail: true });
    expect(await t.setup()).toBe(0);
    expect(t.out.join("\n")).toContain("warning: the TUI startup snapshot was not built");
    const blocked = join(tmp(), "cachefile");
    writeFileSync(blocked, "x");
    const v = setupCli({ env: { MESH_CACHE_DIR: join(blocked, "sub") } });
    expect(await v.setup()).toBe(0);
    expect(v.out.join("\n")).toContain("warning: the TUI startup snapshot was not built");
  });

  it("test_RL60_snap_setup_from_source_quiet: a mesh run from source (self without a script) is left alone", async () => {
    const t = setupCli();
    const c = meshCommands({ io: { out: (x) => t.out.push(x), err: () => undefined }, paths: resolvePaths({ MESH_CONFIG_DIR: join(t.root, "cfg2"), MESH_STATE_DIR: join(t.root, "st2"), CLAUDE_CONFIG_DIR: join(t.root, "cl2") }, t.root), env: { HOME: t.root }, cwd: t.root, self: ["mesh"], version: "1.2.3", runner: async () => ({ code: 0, stdout: "", stderr: "" }), snapshot: { deps: t.f.deps, hasExecve: true } }).find((x) => x.name === "setup") as Command;
    expect(await c.run(["--no-mcp"])).toBe(0);
    expect(t.f.starts).toEqual([]);
  });
});
