import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  buildSnapshot,
  clearSnapshots,
  SNAPSHOT_CHECK,
  SNAPSHOT_OK,
  restoreNodeOptions,
  SNAPSHOT_NODE_OPTIONS,
  SNAPSHOT_RETRY_MS,
  snapshotArgv,
  snapshotEnv,
  snapshotFiles,
  snapshotMode,
  snapshotState,
  startsFromSnapshot,
  withoutPreloadFlags,
  withoutSnapshotFlags,
  type SnapshotWhere,
} from "./snapshot.ts";

const root = mkdtempSync(join(tmpdir(), "mesh-snapshot-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;

function place(): SnapshotWhere {
  const base = join(root, String(n++));
  const distDir = join(base, "dist");
  mkdirSync(distDir, { recursive: true });
  writeFileSync(join(distDir, "snapshot.cjs"), "// bundle");
  return { version: "1.2.3", execPath: "/usr/bin/node", nodeVersion: "v24.1.0", platform: "linux", arch: "x64", distDir, cacheDir: join(base, "cache") };
}

/** A spawnSync that "builds" by writing the blob, and answers the check as a good snapshot would. */
function fakeSpawn(o: { build?: number; check?: string }) {
  const calls: string[][] = [];
  const run = (_file: string, args: readonly string[]) => {
    calls.push([...args]);
    if (args.includes("--build-snapshot")) {
      if ((o.build ?? 0) === 0) writeFileSync(args[1] as string, "blob");
      return { status: o.build ?? 0, stdout: "", stderr: o.build ? "Fatal error\nCheckGlobalAndEternalHandles failed" : "" };
    }
    return { status: 0, stdout: o.check ?? `${SNAPSHOT_OK} 1.2.3 (child v24.1.0)\n`, stderr: "" };
  };
  return { run, calls };
}

describe("TUI startup snapshot (RL-58 WP2, option A+)", () => {
  it("is on unless MESH_TUI_SNAPSHOT says off", () => {
    expect(snapshotMode({})).toBe("on");
    expect(snapshotMode({ MESH_TUI_SNAPSHOT: "off" })).toBe("off");
    expect(snapshotMode({ MESH_TUI_SNAPSHOT: "0" })).toBe("off");
    expect(snapshotMode({ MESH_TUI_SNAPSHOT: "on" })).toBe("on");
  });

  it("serves the TUI (plain mesh, tui, its flags) and jump, never help or other commands", () => {
    for (const a of [[], ["tui"], ["jump", "x"], ["-o", "name"], ["--columns=name"], ["--no-tmux"]]) expect(startsFromSnapshot(a)).toBe(true);
    for (const a of [["ls"], ["tui", "--help"], ["jump", "-h"], ["--version"], ["up"], ["mcp"]]) expect(startsFromSnapshot(a)).toBe(false);
  });

  it("is keyed by mesh version, Node version, platform and CPU", () => {
    const w = place();
    const f = snapshotFiles(w);
    expect(f.key).toBe("tui-1.2.3-node24.1.0-linux-x64");
    expect(f.blob).toBe(join(w.cacheDir, "snapshot", "tui-1.2.3-node24.1.0-linux-x64.blob"));
    expect(f.bundle).toBe(join(w.distDir, "snapshot.cjs"));
  });

  it("missing, then ready after a build that passes its check; the argv starts node from it", () => {
    const w = place();
    expect(snapshotState(w, {}, true)).toEqual({ kind: "missing" });
    const s = fakeSpawn({});
    const r = buildSnapshot(w, {}, "/opt/mesh/dist/main.mjs", s.run);
    expect(r.ok).toBe(true);
    expect(s.calls[0]).toEqual(["--snapshot-blob", expect.stringMatching(/\.tmp$/), "--build-snapshot", join(w.distDir, "snapshot.cjs")]);
    expect(s.calls[1]).toEqual(["--snapshot-blob", expect.stringMatching(/\.tmp$/), "/opt/mesh/dist/main.mjs", SNAPSHOT_CHECK]);
    const st = snapshotState(w, {}, true);
    expect(st).toEqual({ kind: "ready", blob: snapshotFiles(w).blob });
    expect(snapshotArgv("/usr/bin/node", snapshotFiles(w).blob, "/opt/mesh/dist/main.mjs", ["tui", "-o", "name"])).toEqual([
      "/usr/bin/node",
      "--snapshot-blob",
      snapshotFiles(w).blob,
      "/opt/mesh/dist/main.mjs",
      "tui",
      "-o",
      "name",
    ]);
  });

  it("off, no bundle (running from source) or no execve: not used", () => {
    const w = place();
    buildSnapshot(w, {}, "/m", fakeSpawn({}).run);
    expect(snapshotState(w, { MESH_TUI_SNAPSHOT: "off" }, true)).toEqual({ kind: "off" });
    expect(snapshotState(w, {}, false)).toEqual({ kind: "unavailable" });
    rmSync(join(w.distDir, "snapshot.cjs"));
    expect(snapshotState(w, {}, true)).toEqual({ kind: "unavailable" });
  });

  it("stale when the bundle changed (a reinstall), or the blob is gone", () => {
    const w = place();
    buildSnapshot(w, {}, "/m", fakeSpawn({}).run);
    writeFileSync(join(w.distDir, "snapshot.cjs"), "// a new build of the same version");
    expect(snapshotState(w, {}, true)).toEqual({ kind: "stale" });
    buildSnapshot(w, {}, "/m", fakeSpawn({}).run);
    rmSync(snapshotFiles(w).blob);
    expect(snapshotState(w, {}, true)).toEqual({ kind: "missing" });
  });

  it("a build that fails, or a blob that fails its check, is never used and not retried by itself", () => {
    for (const s of [fakeSpawn({ build: 134 }), fakeSpawn({ check: "something else" })]) {
      const w = place();
      const r = buildSnapshot(w, {}, "/m", s.run);
      expect(r.ok).toBe(false);
      expect(existsSync(snapshotFiles(w).blob)).toBe(false);
      expect(readdirSync(snapshotFiles(w).dir).filter((x) => x.endsWith(".tmp"))).toEqual([]);
      const st = snapshotState(w, {}, true);
      expect(st.kind).toBe("failed");
      expect(JSON.parse(readFileSync(snapshotFiles(w).meta, "utf8")).ok).toBe(false);
    }
  });

  it("a new build removes the snapshots of other versions; clear removes all", () => {
    const w = place();
    const dir = snapshotFiles(w).dir;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "tui-1.2.2-node24.1.0-linux-x64.blob"), "old");
    writeFileSync(join(dir, "tui-1.2.2-node24.1.0-linux-x64.json"), "{}");
    buildSnapshot(w, {}, "/m", fakeSpawn({}).run);
    expect(readdirSync(dir).sort()).toEqual(["tui-1.2.3-node24.1.0-linux-x64.blob", "tui-1.2.3-node24.1.0-linux-x64.json"]);
    expect(statSync(snapshotFiles(w).blob).size).toBeGreaterThan(0);
    expect(clearSnapshots(w)).toBe(2);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("a re-exec from a snapshot process runs the plain bundle (no --snapshot-blob)", () => {
    expect(withoutSnapshotFlags(["--snapshot-blob", "/c/tui.blob", "--enable-source-maps"])).toEqual(["--enable-source-maps"]);
    expect(withoutSnapshotFlags(["--snapshot-blob=/c/tui.blob"])).toEqual([]);
    expect(withoutSnapshotFlags([])).toEqual([]);
  });
});

describe("RL-58 F1 snapshot review fixes", () => {
  it("test_RL58_F1_N1_failed_retried_after_a_day: a failed build counts as stale 24 h after it", () => {
    const w = place();
    buildSnapshot(w, {}, "/m", fakeSpawn({ build: 134 }).run);
    const builtAt = Date.parse(JSON.parse(readFileSync(snapshotFiles(w).meta, "utf8")).builtAt as string);
    expect(snapshotState(w, {}, true, builtAt + 60_000).kind).toBe("failed");
    expect(snapshotState(w, {}, true, builtAt + SNAPSHOT_RETRY_MS - 1).kind).toBe("failed");
    expect(snapshotState(w, {}, true, builtAt + SNAPSHOT_RETRY_MS)).toEqual({ kind: "stale" });
    // The retry that works makes it ready.
    buildSnapshot(w, {}, "/m", fakeSpawn({}).run);
    expect(snapshotState(w, {}, true, builtAt + SNAPSHOT_RETRY_MS).kind).toBe("ready");
  });

  it("test_RL58_F1_N2_preloads_left_out_of_the_hand_off: memory flags stay; the child restores the full value", () => {
    expect(withoutPreloadFlags("--max-old-space-size=4096 --require ./a.js -r b --import=c.mjs --loader d --experimental-loader=e --enable-source-maps")).toBe("--max-old-space-size=4096 --enable-source-maps");
    expect(withoutPreloadFlags('--require "/a b/x.js" --max-semi-space-size=64')).toBe("--max-semi-space-size=64");
    const plain = { NODE_OPTIONS: "--max-old-space-size=4096", X: "1" };
    expect(snapshotEnv(plain)).toBe(plain);
    expect(snapshotEnv({})).toEqual({});
    const full = "--require ./trace.js --max-old-space-size=4096";
    const env = snapshotEnv({ NODE_OPTIONS: full, X: "1" });
    expect(env).toEqual({ NODE_OPTIONS: "--max-old-space-size=4096", [SNAPSHOT_NODE_OPTIONS]: full, X: "1" });
    restoreNodeOptions(env);
    expect(env).toEqual({ NODE_OPTIONS: full, X: "1" });
  });
});
