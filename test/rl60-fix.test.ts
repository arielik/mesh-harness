// RL-60 review fixes 3, 5 and 8: the snapshot lock takeover, the close-step 404, the daemon call.
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { daemonCall, DaemonTimeout, waitText } from "../src/cli/daemon-call.ts";
import { SNAPSHOT_LOCK_STALE_MS, takeSnapshotLock, type SnapshotFiles } from "../src/cli/snapshot.ts";
import { act, type ActDeps } from "../src/daemon/act.ts";
import { HubRpcError } from "../src/daemon/hub-link.ts";
import type { Attention } from "../src/protocol/index.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanups.splice(0).reverse()) await f();
});

describe("RL-60 fix 3 the snapshot lock takeover", () => {
  function files(): SnapshotFiles {
    const dir = mkdtempSync(join(tmpdir(), "mesh-rl60-fix3-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return { dir, key: "k" } as unknown as SnapshotFiles;
  }
  function staleLock(f: SnapshotFiles): string {
    const lock = join(f.dir, "k.lock");
    writeFileSync(lock, "9");
    const old = (Date.now() - SNAPSHOT_LOCK_STALE_MS - 60_000) / 1000;
    utimesSync(lock, old, old);
    return lock;
  }

  it("test_RL60_fix_3: a stale lock is renamed aside and taken over; no renamed file is left", () => {
    const f = files();
    const lock = staleLock(f);
    expect(takeSnapshotLock(f, Date.now(), 1)).toBe(lock);
    expect(readFileSync(lock, "utf8")).toBe("1");
    expect(readdirSync(f.dir)).toEqual(["k.lock"]);
    // A fresh lock is not taken over.
    expect(takeSnapshotLock(f, Date.now(), 2)).toBeUndefined();
    expect(readFileSync(lock, "utf8")).toBe("1");
  });

  it("test_RL60_fix_3: of two takers that both saw the stale lock, only one wins; the winner's lock stays", () => {
    const f = files();
    const lock = staleLock(f);
    let a: string | undefined;
    // B saw the stale lock; before it renames, A takes it over and holds a fresh lock.
    const b = takeSnapshotLock(f, Date.now(), 2, {
      beforeTakeover: () => {
        a = takeSnapshotLock(f, Date.now(), 1);
      },
    });
    expect(a).toBe(lock);
    expect(b).toBeUndefined();
    expect(readFileSync(lock, "utf8")).toBe("1");
    expect(readdirSync(f.dir)).toEqual(["k.lock"]);
  });

  it("test_RL60_fix_3: the stale lock gone meanwhile (another taker renamed it): this one creates it", () => {
    const f = files();
    const lock = staleLock(f);
    const b = takeSnapshotLock(f, Date.now(), 2, { beforeTakeover: () => rmSync(lock) });
    expect(b).toBe(lock);
    expect(readFileSync(lock, "utf8")).toBe("2");
    expect(existsSync(lock)).toBe(true);
    expect(readdirSync(f.dir)).toEqual(["k.lock"]);
  });
});

describe("RL-60 fix 5 a close-step 404", () => {
  const FAILED: Attention = { kind: "failed", text: "failed: tests", goal: "G2", step: "G2.fail", at: 1, key: "failed:G2:G2.fail:-", act: "resume-step" };
  const deps = (err: Error, features?: readonly string[]): ActDeps => ({
    attention: () => Promise.resolve([FAILED]),
    post: () => Promise.reject(err),
    ...(features ? { features: () => Promise.resolve(features) } : {}),
  });
  const close = (d: ActDeps) => act({ action: "close-step", key: FAILED.key, text: "dup", surface: "tui" }, d);

  it("test_RL60_fix_5: only a code-less 404 from a hub not known to have step-close is act-hub-old", async () => {
    const r = await close(deps(new HubRpcError(404, "not found")));
    expect(r.body).toMatchObject({ code: "act-hub-old" });
    const r2 = await close(deps(new HubRpcError(404, "not found"), ["goals", "attention"]));
    expect(r2.body).toMatchObject({ code: "act-hub-old" });
  });

  it("test_RL60_fix_5: a 404 with a code, a goal-missing 404, or a 404 from a hub with step-close is act-gone with the hub's text", async () => {
    for (const [e, features] of [
      [new HubRpcError(404, "no step G2.fail", undefined, "step-unknown"), undefined],
      [new HubRpcError(404, "no goal G2"), undefined],
      [new HubRpcError(404, "no such thing", undefined, "other-code"), undefined],
      [new HubRpcError(404, "not found"), ["step-close"]],
    ] as const) {
      const r = await close(deps(e, features));
      expect(r.status, e.message).toBe(409);
      expect(r.body, e.message).toMatchObject({ code: "act-gone", error: `${e.message}; nothing was done`, item: null });
    }
  });

  it("test_RL60_fix_5: another status still throws as before", async () => {
    await expect(close(deps(new HubRpcError(409, "G2.fail is claimed by @bob", undefined, "step-held")))).rejects.toMatchObject({ status: 409 });
  });
});

describe("RL-60 fix 8 the daemon call", () => {
  async function serve(h: Parameters<typeof createServer>[1]): Promise<number> {
    const s: Server = createServer(h);
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    cleanups.push(() => new Promise((r) => s.close(r)));
    cleanups.push(() => s.closeAllConnections());
    return (s.address() as { port: number }).port;
  }

  it("test_RL60_fix_8: the timeout says the real wait", async () => {
    expect(waitText(300)).toBe("300 ms");
    expect(waitText(5_000)).toBe("5 s");
    expect(waitText(1_500)).toBe("1.5 s");
    expect(waitText(150_000)).toBe("150 s");
    expect(new DaemonTimeout(300).message).toBe("the mesh daemon did not answer within 300 ms");
    const port = await serve(() => {
      // never answers
    });
    const e = await daemonCall({ port, key: "k" }, "GET", "/x", undefined, 300).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DaemonTimeout);
    expect((e as Error).message).toBe("the mesh daemon did not answer within 300 ms");
  });

  it("test_RL60_fix_8: a large body in many pieces (length, chunked, until close) arrives whole", async () => {
    const big = { items: Array.from({ length: 20_000 }, (_, i) => ({ i, s: "x".repeat(20) })) };
    const text = JSON.stringify(big);
    const port = await serve((req, res) => {
      const pieces: string[] = [];
      for (let i = 0; i < text.length; i += 997) pieces.push(text.slice(i, i + 997));
      if (req.url === "/len") res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
      else if (req.url === "/chunked") res.writeHead(200, { "content-type": "application/json" });
      else {
        res.shouldKeepAlive = false;
        res.useChunkedEncodingByDefault = false;
        res.writeHead(200, { "content-type": "application/json", connection: "close" });
      }
      let i = 0;
      const next = () => {
        if (i >= pieces.length) return void res.end();
        res.write(pieces[i++]);
        if (i % 50 === 0) setImmediate(next);
        else next();
      };
      next();
    });
    for (const p of ["/len", "/chunked", "/close"]) expect(await daemonCall({ port, key: "k" }, "GET", p, undefined, 5_000), p).toEqual(big);
  });
});
