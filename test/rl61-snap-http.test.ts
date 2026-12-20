// RL-61: (1) the snapshot prune keeps other Node versions' snapshots and builds in progress; (2) a daemon
// reply cut off before its body ended is a lost connection, not an empty body (mesh ls, DaemonClient).
// Temporary folders and a local server on 127.0.0.1 only: no real cache, daemon or hub is touched.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DaemonClient, DaemonConnectionLost as ClientConnectionLost, DaemonUnreachable as ClientUnreachable } from "../src/cli/client.ts";
import { CUT_OFF_TEXT, daemonCall, DaemonConnectionLost, DaemonUnreachable, localRequest, ReplyCutOff } from "../src/cli/daemon-call.ts";
import { lsCommand } from "../src/cli/ls-command.ts";
import { pruneOthers, SNAPSHOT_BUSY_MS, SNAPSHOT_OTHER_NODE_MS, snapshotAtSetup, snapshotFiles, type BackgroundDeps, type SnapshotWhere } from "../src/cli/snapshot.ts";
import { resolvePaths } from "../src/protocol/index.ts";

const dirs: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
});
const tmp = (p: string) => {
  const d = mkdtempSync(join(tmpdir(), p));
  dirs.push(d);
  return d;
};

// --- (1) prune -------------------------------------------------------------------------------------------

const NOW = Date.now();
const KEY = "tui-1.2.3-node24.1.0-linux-x64";

function place(): SnapshotWhere {
  const base = tmp("mesh-rl61-snap-");
  const distDir = join(base, "dist");
  mkdirSync(distDir, { recursive: true });
  writeFileSync(join(distDir, "snapshot.cjs"), "// bundle");
  return { version: "1.2.3", execPath: "/usr/bin/node", nodeVersion: "v24.1.0", platform: "linux", arch: "x64", distDir, cacheDir: join(base, "cache") };
}

/** Writes `name` in the snapshot folder, last read and written `ageMs` before NOW. */
function put(w: SnapshotWhere, name: string, ageMs = 0): void {
  const dir = snapshotFiles(w).dir;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), "x");
  const t = (NOW - ageMs) / 1000;
  utimesSync(join(dir, name), t, t);
}
const ls = (w: SnapshotWhere) => readdirSync(snapshotFiles(w).dir).sort();
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

describe("RL-61 the snapshot prune", () => {
  it("test_RL61_prune_other_mesh_same_node_removed", () => {
    const w = place();
    for (const n of [`${KEY}.blob`, `${KEY}.json`, "tui-1.2.2-node24.1.0-linux-x64.blob", "tui-1.2.2-node24.1.0-linux-x64.json", "tui-0.9.0-rc.1-node24.1.0-linux-x64.blob", "README"]) put(w, n, MIN);
    expect(pruneOthers(snapshotFiles(w), NOW)).toBe(3);
    expect(ls(w)).toEqual(["README", `${KEY}.blob`, `${KEY}.json`]);
  });

  it("test_RL61_prune_other_node_kept_until_unused_30_days", () => {
    const w = place();
    const recent = ["tui-1.2.3-node22.5.0-linux-x64.blob", "tui-1.2.2-node22.5.0-linux-x64.json", "tui-1.2.3-node24.1.0-darwin-arm64.blob", "tui-1.2.3-node24.1.0-linux-arm64.blob", "tui-1.2.3-node24.10.0-linux-x64.blob"];
    for (const n of recent) put(w, n, SNAPSHOT_OTHER_NODE_MS - DAY);
    put(w, "tui-1.1.0-node18.20.0-linux-x64.blob", SNAPSHOT_OTHER_NODE_MS + DAY);
    put(w, "tui-1.1.0-node18.20.0-linux-x64.json", SNAPSHOT_OTHER_NODE_MS + DAY);
    expect(pruneOthers(snapshotFiles(w), NOW)).toBe(2);
    expect(ls(w)).toEqual([...recent].sort());
  });

  it("test_RL61_prune_other_node_read_recently_is_used", () => {
    const w = place();
    const name = "tui-1.2.3-node22.5.0-linux-x64.blob";
    put(w, name, SNAPSHOT_OTHER_NODE_MS + DAY);
    // Built long ago but read yesterday (atime): still in use by that Node.
    const dir = snapshotFiles(w).dir;
    utimesSync(join(dir, name), (NOW - DAY) / 1000, (NOW - SNAPSHOT_OTHER_NODE_MS - DAY) / 1000);
    expect(pruneOthers(snapshotFiles(w), NOW)).toBe(0);
    expect(ls(w)).toEqual([name]);
  });

  it("test_RL61_prune_young_tmp_and_lock_kept", () => {
    const w = place();
    const young = ["tui-1.2.2-node24.1.0-linux-x64.777.tmp", "tui-1.2.2-node24.1.0-linux-x64.lock", "tui-1.2.2-node24.1.0-linux-x64.lock.stale.9.ab", "tui-1.2.3-node22.5.0-linux-x64.12.tmp"];
    for (const n of young) put(w, n, SNAPSHOT_BUSY_MS - MIN);
    const old = ["tui-1.2.1-node24.1.0-linux-x64.778.tmp", "tui-1.2.1-node24.1.0-linux-x64.lock"];
    for (const n of old) put(w, n, SNAPSHOT_BUSY_MS + MIN);
    // A young lock of another Node is kept too, and so is an old one (other Node: 30 days).
    put(w, "tui-1.2.3-node22.5.0-linux-x64.lock", SNAPSHOT_BUSY_MS + MIN);
    expect(pruneOthers(snapshotFiles(w), NOW)).toBe(2);
    expect(ls(w)).toEqual([...young, "tui-1.2.3-node22.5.0-linux-x64.lock"].sort());
    // A very old tmp of another Node goes.
    put(w, "tui-1.0.0-node20.1.0-linux-x64.5.tmp", SNAPSHOT_OTHER_NODE_MS + DAY);
    expect(pruneOthers(snapshotFiles(w), NOW)).toBe(1);
  });

  it("test_RL61_prune_two_nodes_share_the_cache_setup_does_not_fight", () => {
    // Node 24 and Node 22 each run mesh setup on one cache folder: neither removes the other's snapshot.
    const w24 = place();
    const w22: SnapshotWhere = { ...w24, nodeVersion: "v22.5.0" };
    const deps: BackgroundDeps = { spawn: () => undefined, now: () => NOW, pid: 1 };
    for (const w of [w24, w22]) {
      const f = snapshotFiles(w);
      put(w, `${f.key}.blob`, MIN);
      const b = statSync(f.bundle);
      writeFileSync(f.meta, JSON.stringify({ ok: true, version: "1.2.3", node: w.nodeVersion, bundleSize: b.size, bundleMtimeMs: b.mtimeMs, builtAt: new Date(NOW).toISOString() }));
    }
    expect(snapshotAtSetup(w24, {}, "/m", true, deps)).toEqual({ kind: "ready", pruned: 0 });
    expect(snapshotAtSetup(w22, {}, "/m", true, deps)).toEqual({ kind: "ready", pruned: 0 });
    expect(ls(w24)).toEqual(["tui-1.2.3-node22.5.0-linux-x64.blob", "tui-1.2.3-node22.5.0-linux-x64.json", `${KEY}.blob`, `${KEY}.json`]);
  });
});

// --- (2) cut-off replies ----------------------------------------------------------------------------------

const DKEY = "k".repeat(32);

/** A raw HTTP server on 127.0.0.1: each connection gets `reply` written, then closed (or left to `act`). */
async function rawServer(act: (s: Socket) => void): Promise<number> {
  const srv = createServer((s) => {
    s.once("data", () => act(s));
    s.on("error", () => undefined);
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  return (srv.address() as { port: number }).port;
}
const BODY = JSON.stringify({ sessions: [], messages: [] });
const lengthCut = (s: Socket) => s.end(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${BODY.length}\r\n\r\n${BODY.slice(0, 10)}`);
const chunkCut = (s: Socket) => s.end(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ntransfer-encoding: chunked\r\n\r\n${BODY.length.toString(16)}\r\n${BODY}\r\n`);
const headOnly = (s: Socket) => s.end(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${BODY.length}\r\n\r\n`);
const resetMid = (s: Socket) => {
  s.write(`HTTP/1.1 200 OK\r\ncontent-length: ${BODY.length}\r\n\r\n${BODY.slice(0, 5)}`);
  setTimeout(() => s.resetAndDestroy(), 20);
};
const whole = (s: Socket) => s.end(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${BODY.length}\r\n\r\n${BODY}`);
const noContent = (s: Socket) => s.end("HTTP/1.1 204 No Content\r\n\r\n");
const emptyOk = (s: Socket) => s.end("HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n");
const untilClose = (s: Socket) => s.end(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\n${BODY}`);
const CUTS = { lengthCut, chunkCut, headOnly, resetMid };

describe("RL-61 a reply cut off before its body ended", () => {
  for (const [name, act] of Object.entries(CUTS)) {
    it(`test_RL61_cutoff_daemon_call_${name}: DaemonConnectionLost, a DaemonUnreachable with its own text`, async () => {
      const port = await rawServer(act);
      await expect(localRequest(port, "GET", "/local/sessions", {}, undefined, 2000)).rejects.toBeInstanceOf(ReplyCutOff);
      const e = await daemonCall({ port, key: DKEY }, "GET", "/local/sessions", undefined, 2000).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(DaemonConnectionLost);
      expect(e).toBeInstanceOf(DaemonUnreachable);
      expect(e).toBeInstanceOf(ClientConnectionLost);
      expect((e as Error).message).toBe(CUT_OFF_TEXT);
      expect(CUT_OFF_TEXT).toBe("the mesh daemon closed the connection before its reply ended");
    });

    it(`test_RL61_cutoff_client_${name}: DaemonClient raises the same error, not a ZodError`, async () => {
      const port = await rawServer(act);
      const client = new DaemonClient({ port, key: DKEY });
      const e = await client.sessions().catch((x: unknown) => x);
      expect(e).toBeInstanceOf(DaemonConnectionLost);
      expect((e as Error).message).toBe(CUT_OFF_TEXT);
    });
  }

  it("test_RL61_cutoff_whole_and_empty_replies_unchanged", async () => {
    for (const act of [whole, untilClose]) {
      const port = await rawServer(act);
      expect(await daemonCall({ port, key: DKEY }, "GET", "/local/sessions")).toEqual({ sessions: [], messages: [] });
      expect(await new DaemonClient({ port, key: DKEY }).sessions()).toMatchObject({ sessions: [], messages: [] });
    }
    for (const act of [noContent, emptyOk]) {
      const port = await rawServer(act);
      expect(await daemonCall({ port, key: DKEY }, "POST", "/x")).toEqual({});
      expect(await new DaemonClient({ port, key: DKEY }).health()).toEqual({});
    }
  });

  it("test_RL61_cutoff_mesh_ls: the lost connection is thrown as for a daemon that is not there (main prints it, exit 1)", async () => {
    for (const act of [lengthCut, chunkCut]) {
      const port = await rawServer(act);
      const root = tmp("mesh-rl61-ls-");
      const p = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "st") }, root);
      mkdirSync(p.configDir, { recursive: true });
      writeFileSync(p.daemonConfig, JSON.stringify({ port, key: DKEY }));
      const out: string[] = [];
      const c = { io: { out: (t: string) => out.push(t), err: (t: string) => out.push(t) }, paths: p, env: { HOME: root }, cwd: root } as unknown as Parameters<typeof lsCommand>[0];
      for (const args of [[], ["--json"]]) {
        const e = await lsCommand(c).run(args).catch((x: unknown) => x);
        expect(e).toBeInstanceOf(ClientUnreachable);
        expect((e as Error).message).toBe(CUT_OFF_TEXT);
        expect((e as Error).name).not.toBe("ZodError");
      }
      expect(out).toEqual([]);
    }
  });
});
