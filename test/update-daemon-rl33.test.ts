// RL-33 step 3, the daemon side: the release check on its timer and its cache, the opt-outs, the
// status fields and the team hub gate, `POST /local/update-check` and `POST /local/restart`, and the
// upgrade hold on headless runs and launches. Fake fetch, fake clock and timer, temp folders, the
// in-process hub of the relay kit and the fake claude: nothing reaches a network or a real release.

import { request } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { UPDATE_CHECK_INTERVAL_MS, UPDATE_CHECK_JITTER_MS } from "../src/core/index.ts";
import { Daemon, defaultDeps, type UpdateOptions } from "../src/daemon/index.ts";
import { resolvePaths, type DaemonConfig } from "../src/protocol/index.ts";
import { DaemonStore } from "../src/store/index.ts";
import { isSourceCheckout, updateOptions } from "../src/up.ts";
import { Relay, sleep, until } from "./helpers/relay-kit.ts";
import type { Json, Person } from "./helpers/world.ts";

const KEY = "k".repeat(32);
const BASE = "https://releases.example/mesh/releases";
const HUB = "https://hub.example";
const SHA = "b".repeat(64);
const H = 3_600_000;
const T0 = 2_000_000_000_000;

const manifest = (version: string) => ({ version, package: `mesh-harness-${version}.tgz`, sha256: SHA, hooksVersion: 4, engines: "^22.13.0 || >=24" });

interface Kit {
  daemon: Daemon;
  store: DaemonStore;
  dir: string;
  cacheFile: string;
  now: number;
  /** The fake timer queue (`DaemonDeps.after`). */
  timers: { at: number; ms: number; fn: () => void }[];
  requests: { url: string; headers: unknown; method: string }[];
  logs: string[];
  /** What the release host answers: a version, an error status, or a network failure. */
  latest: string | number | "down";
  /** What the hub's /healthz says (undefined: 503). */
  hubVersion: string | undefined;
  restarts: number;
}

const dirs: string[] = [];
const kits: Kit[] = [];
afterEach(async () => {
  for (const k of kits.splice(0)) {
    await k.daemon.stop();
    k.store.close();
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function kit(o: { version?: string; update?: Partial<UpdateOptions>; config?: Partial<DaemonConfig>; team?: boolean; dir?: string; now?: number; restart?: boolean; latest?: Kit["latest"]; hubVersion?: string } = {}): Promise<Kit> {
  const dir = o.dir ?? realpathSync(mkdtempSync(join(tmpdir(), "mesh-upd-")));
  if (!o.dir) dirs.push(dir);
  const credentialsPath = join(dir, "credentials.json");
  if (o.team) writeFileSync(credentialsPath, JSON.stringify({ hub: HUB, token: "t", user: { id: "ann", name: "Ann", roles: [] } }));
  const k = {
    dir,
    cacheFile: join(dir, "update.json"),
    now: o.now ?? T0,
    timers: [],
    requests: [],
    logs: [],
    latest: o.latest ?? "0.1.52",
    hubVersion: o.hubVersion,
    restarts: 0,
  } as unknown as Kit;
  const fake = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    k.requests.push({ url: u, headers: init?.headers, method: init?.method ?? "GET" });
    if (u.startsWith(BASE)) {
      if (k.latest === "down") throw new TypeError("fetch failed");
      if (typeof k.latest === "number") return new Response("{}", { status: k.latest });
      return Response.json(manifest(k.latest));
    }
    if (u === `${HUB}/healthz`) return k.hubVersion ? Response.json({ ok: true, version: k.hubVersion, schema: 15 }) : new Response("{}", { status: 503 });
    return new Response(JSON.stringify({ error: "not here" }), { status: 503 });
  }) as typeof fetch;
  k.store = await DaemonStore.open(join(dir, "daemon.db"));
  const config = { port: 0, key: KEY, notify: false, workspaceRoots: [], autopilot: "nudge", shareSessions: "steps", accept: ["self"], assignments: "deliver", remoteStop: false, teamOffers: false, updateCheck: true, ...o.config } as DaemonConfig;
  k.daemon = new Daemon({
    config,
    store: k.store,
    credentialsPath,
    version: o.version ?? "0.1.50",
    update: { base: BASE, enabled: true, cacheFile: k.cacheFile, ...o.update },
    deps: defaultDeps({
      listAgents: async () => [],
      paste: async () => true,
      wakeBackground: async () => ({ ok: true }),
      notify: async () => undefined,
      claudeVersion: async () => undefined,
      scanRuns: () => [],
      now: () => k.now,
      log: (l) => void k.logs.push(l),
      fetch: fake,
      hubTimeoutMs: 200,
      after: (ms, fn) => void k.timers.push({ at: k.now + ms, ms, fn }),
      ...(o.restart === false ? {} : { restart: () => void k.restarts++ }),
    }),
    intervals: { reconcileMs: 0, transcriptMs: 0, tickMs: 0, deliveryMs: 0 },
  });
  await k.daemon.start(0);
  kits.push(k);
  return k;
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

/** Move the fake clock forward, running every timer that falls due (and the ones they schedule). */
async function advance(k: Kit, ms: number): Promise<void> {
  const end = k.now + ms;
  for (;;) {
    k.timers.sort((a, b) => a.at - b.at);
    const t = k.timers[0];
    if (!t || t.at > end) break;
    k.timers.shift();
    k.now = Math.max(k.now, t.at);
    t.fn();
    await flush();
  }
  k.now = end;
}

const releaseRequests = (k: Kit) => k.requests.filter((r) => r.url.startsWith(BASE));
const healthz = (k: Kit) => k.requests.filter((r) => r.url.endsWith("/healthz"));

function http(k: Kit, method: string, path: string, headers: Record<string, string> = {}): Promise<{ status: number; json: Json }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: k.daemon.port, method, path, headers: { "x-mesh-key": KEY, ...headers } }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : undefined }));
    });
    req.on("error", reject);
    req.end();
  });
}
const status = async (k: Kit) => (await http(k, "GET", "/local/status")).json;

describe("AC-03 schedule and cache", () => {
  it("test_AC03_check_schedule_and_cache", async () => {
    const k = await kit();
    expect(k.timers.map((t) => t.ms)).toStrictEqual([60_000]);
    await advance(k, 59_999);
    expect(k.requests).toStrictEqual([]);
    await advance(k, 1);
    // One request, to the manifest, with only the User-Agent (no machine, user or hub).
    expect(k.requests).toStrictEqual([{ url: `${BASE}/latest/download/mesh-harness.json`, headers: { "user-agent": "mesh-harness/0.1.50" }, method: "GET" }]);
    const cache = JSON.parse(readFileSync(k.cacheFile, "utf8"));
    expect(cache).toMatchObject({ checkedAt: T0 + 60_000, base: BASE, manifest: { version: "0.1.52" } });
    expect(cache.error).toBeUndefined();
    // The next check: an hour (RL-38) plus up to 10 minutes.
    expect(k.timers).toHaveLength(1);
    const next = k.timers[0]?.ms ?? 0;
    expect(next).toBeGreaterThanOrEqual(UPDATE_CHECK_INTERVAL_MS);
    expect(next).toBeLessThan(UPDATE_CHECK_INTERVAL_MS + UPDATE_CHECK_JITTER_MS);
    await advance(k, UPDATE_CHECK_INTERVAL_MS - 1);
    expect(releaseRequests(k)).toHaveLength(1);
    await advance(k, UPDATE_CHECK_JITTER_MS + 1);
    expect(releaseRequests(k)).toHaveLength(2);

    // A daemon started again with a fresh cache makes no request until the cache turns an hour old.
    await k.daemon.stop();
    k.store.close();
    kits.splice(kits.indexOf(k), 1);
    const checkedAt = JSON.parse(readFileSync(k.cacheFile, "utf8")).checkedAt as number;
    const restartAfter = UPDATE_CHECK_INTERVAL_MS / 3;
    const k2 = await kit({ dir: k.dir, now: checkedAt + restartAfter });
    expect((await status(k2)).update).toMatchObject({ latest: "0.1.52", target: "0.1.52" });
    expect(k2.timers.map((t) => t.at)).toStrictEqual([checkedAt + UPDATE_CHECK_INTERVAL_MS]);
    await advance(k2, UPDATE_CHECK_INTERVAL_MS - restartAfter - 1);
    expect(k2.requests).toStrictEqual([]);
    await advance(k2, 1);
    expect(releaseRequests(k2)).toHaveLength(1);
  });

  it("test_AC03_cache_of_another_base_is_not_used", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "mesh-upd-")));
    dirs.push(dir);
    writeFileSync(join(dir, "update.json"), JSON.stringify({ checkedAt: T0 - H, base: "https://other.example/r", manifest: manifest("0.1.60") }));
    const k = await kit({ dir });
    expect((await status(k)).update).toBeUndefined();
    expect(k.timers.map((t) => t.ms)).toStrictEqual([60_000]);
  });

  it("test_AC03_failure_retry_and_old_result_kept", async () => {
    const k = await kit();
    await advance(k, 60_000);
    expect((await status(k)).update?.target).toBe("0.1.52");
    k.latest = "down";
    await advance(k, UPDATE_CHECK_INTERVAL_MS + UPDATE_CHECK_JITTER_MS);
    expect(releaseRequests(k)).toHaveLength(2);
    expect(k.logs.filter((l) => l.startsWith("update check failed:"))).toHaveLength(1);
    // Retried after 10 minutes, then 1 hour, then the normal interval; logged once per run of failures.
    expect(k.timers.map((t) => t.ms)).toStrictEqual([10 * 60_000]);
    await advance(k, 10 * 60_000);
    expect(releaseRequests(k)).toHaveLength(3);
    expect(k.timers.map((t) => t.ms)).toStrictEqual([H]);
    await advance(k, H);
    expect(releaseRequests(k)).toHaveLength(4);
    expect(k.timers[0]?.ms).toBeGreaterThanOrEqual(UPDATE_CHECK_INTERVAL_MS);
    expect(k.logs.filter((l) => l.startsWith("update check failed:"))).toHaveLength(1);
    // The failure does not show; the last good result does.
    const st = await status(k);
    expect(st.update).toMatchObject({ latest: "0.1.52", target: "0.1.52" });
    expect(JSON.parse(readFileSync(k.cacheFile, "utf8"))).toMatchObject({ manifest: { version: "0.1.52" }, error: expect.stringMatching(/fetch failed/) });
    // A result older than 7 days is no longer shown.
    k.now += 8 * 24 * H;
    expect((await status(k)).update).toBeUndefined();
    // Working again: logged once.
    k.latest = "0.1.53";
    await advance(k, UPDATE_CHECK_INTERVAL_MS + UPDATE_CHECK_JITTER_MS);
    expect(k.logs.filter((l) => l.startsWith("update check works again"))).toHaveLength(1);
    expect((await status(k)).update?.target).toBe("0.1.53");
  });

  it("test_AC03_restart_after_a_failure_waits", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "mesh-upd-")));
    dirs.push(dir);
    writeFileSync(join(dir, "update.json"), JSON.stringify({ checkedAt: 0, base: BASE, error: "x", failedAt: T0 - 60_000 }));
    const k = await kit({ dir });
    expect(k.timers.map((t) => t.at)).toStrictEqual([T0 - 60_000 + 10 * 60_000]);
  });
});

describe("AC-04 opt-out", () => {
  const cases: [string, Parameters<typeof kit>[0], string][] = [
    ["updateCheck false", { config: { updateCheck: false } }, "config"],
    ["MESH_UPDATE_CHECK=off", { update: { enabled: false, offReason: "env" } }, "env"],
    ["a source checkout", { update: { enabled: false, offReason: "checkout" } }, "checkout"],
    ["version dev", { version: "dev" }, "version"],
  ];
  for (const [name, o, reason] of cases) {
    it(`test_AC04_opt_out (${name})`, async () => {
      const k = await kit(o);
      await advance(k, 30 * H);
      const res = await http(k, "POST", "/local/update-check");
      expect(res.status).toBe(409);
      expect(res.json.reason).toBe(reason);
      expect(res.json.error).toMatch(/update|checkout|release/);
      expect(k.requests).toStrictEqual([]);
      expect(k.timers).toStrictEqual([]);
      expect((await status(k)).update).toBeUndefined();
      // mesh status prints the daemon's own reason (MESH_UPDATE_CHECK=off is in its environment only).
      expect((await status(k)).updateOff).toBe(reason);
      expect(existsSync(k.cacheFile)).toBe(false);
    });
  }

  it("test_AC04_no_update_option_means_no_checks", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "mesh-upd-")));
    dirs.push(dir);
    const store = await DaemonStore.open(":memory:");
    const d = new Daemon({
      config: { port: 0, key: KEY, notify: false, workspaceRoots: [], autopilot: "nudge", shareSessions: "steps", accept: ["self"], assignments: "deliver", remoteStop: false, teamOffers: false, updateCheck: true, tuiTmux: true, claudeRemoteControl: true } as DaemonConfig,
      store,
      version: "0.1.50",
      deps: defaultDeps({ listAgents: async () => [], paste: async () => true, wakeBackground: async () => ({ ok: true }), notify: async () => undefined, scanRuns: () => [], claudeVersion: async () => undefined, log: () => {}, after: () => expect.fail("no timer") }),
      intervals: { reconcileMs: 0, transcriptMs: 0, tickMs: 0, deliveryMs: 0 },
    });
    await d.start(0);
    expect(d.updates.enabled).toBe(false);
    expect(d.status().update).toBeUndefined();
    await d.stop();
    store.close();
  });

  it("test_AC04_wiring_off_reasons", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "mesh-upd-")));
    dirs.push(dir);
    const p = resolvePaths({ MESH_CONFIG_DIR: join(dir, "c"), MESH_STATE_DIR: join(dir, "s") }, dir);
    // An npm prefix layout: <prefix>/lib/node_modules/mesh-harness/dist/main.mjs.
    const pkg = join(dir, "prefix", "lib", "node_modules", "mesh-harness");
    mkdirSync(join(pkg, "dist"), { recursive: true });
    writeFileSync(join(pkg, "dist", "main.mjs"), "");
    const installed = join(pkg, "dist", "main.mjs");
    const checkout = join(import.meta.dirname, "..", "src", "main.ts");
    const cfg = { updateCheck: true } as DaemonConfig;
    expect(isSourceCheckout(installed)).toBe(false);
    expect(isSourceCheckout(checkout)).toBe(true);
    expect(isSourceCheckout(join(dir, "missing"))).toBe(false);
    expect(updateOptions(cfg, {}, p, "0.1.50", installed)).toStrictEqual({ base: "https://github.com/arielik/mesh-harness/releases", enabled: true, cacheFile: join(p.stateDir, "update.json") });
    expect(updateOptions(cfg, { MESH_RELEASE_URL: "http://127.0.0.1:9/r" }, p, "0.1.50", installed).base).toBe("http://127.0.0.1:9/r");
    expect(updateOptions({ updateCheck: false } as DaemonConfig, {}, p, "0.1.50", installed)).toMatchObject({ enabled: false, offReason: "config" });
    expect(updateOptions(cfg, { MESH_UPDATE_CHECK: "off" }, p, "0.1.50", installed)).toMatchObject({ enabled: false, offReason: "env" });
    expect(updateOptions(cfg, {}, p, "0.1.50", checkout)).toMatchObject({ enabled: false, offReason: "checkout" });
    expect(updateOptions(cfg, {}, p, "dev", installed)).toMatchObject({ enabled: false, offReason: "version" });
    expect(realpathSync(installed)).toBe(installed);
  });
});

describe("AC-05 status and the hub gate", () => {
  it("test_AC05_status_fields", async () => {
    const k = await kit();
    const st = await status(k);
    expect(st).toMatchObject({ version: "0.1.50", pid: process.pid, node: process.version });
    expect(st.update).toBeUndefined();
    expect(st.updateOff).toBeUndefined();
    // bootId: one per daemon start, the same across answers of one daemon.
    expect(st.bootId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await status(k)).bootId).toBe(st.bootId);
    await advance(k, 60_000);
    expect((await status(k)).update).toStrictEqual({ current: "0.1.50", latest: "0.1.52", target: "0.1.52", hooksVersion: 4, checkedAt: T0 + 60_000, base: BASE });
    // No hub request outside team mode.
    expect(healthz(k)).toStrictEqual([]);
  });

  it("test_AC05_no_update_when_not_newer_or_prerelease", async () => {
    for (const latest of ["0.1.50", "0.1.49", "0.1.53-rc.1"]) {
      const k = await kit({ latest });
      await advance(k, 60_000);
      expect(releaseRequests(k)).toHaveLength(1);
      expect((await status(k)).update).toBeUndefined();
    }
  });

  it("test_AC05_team_hub_gate", async () => {
    const ok = await kit({ team: true, hubVersion: "0.1.52" });
    await advance(ok, 60_000);
    expect(healthz(ok)).toHaveLength(1);
    expect(healthz(ok)[0]?.headers).toStrictEqual({ "user-agent": "mesh-harness/0.1.50" });
    expect((await status(ok)).update).toMatchObject({ target: "0.1.52", hubVersion: "0.1.52", base: BASE });

    const older = await kit({ team: true, hubVersion: "0.1.51" });
    await advance(older, 60_000);
    const u = (await status(older)).update;
    expect(u).toMatchObject({ latest: "0.1.52", held: "hub", hubVersion: "0.1.51" });
    expect(u.target).toBeUndefined();

    const away = await kit({ team: true });
    await advance(away, 60_000);
    expect((await status(away)).update).toMatchObject({ latest: "0.1.52", held: "hub" });
  });

  it("test_AC05_update_check_route", async () => {
    const k = await kit();
    const a = await http(k, "POST", "/local/update-check");
    expect(a.status).toBe(200);
    expect(a.json).toMatchObject({ checkedAt: T0, update: { target: "0.1.52", base: BASE } });
    // Twice within 60 s: one request, the cached answer.
    k.latest = "0.1.53";
    k.now += 59_000;
    const b = await http(k, "POST", "/local/update-check");
    expect(b.json.update.target).toBe("0.1.52");
    expect(releaseRequests(k)).toHaveLength(1);
    k.now += 1_000;
    const c = await http(k, "POST", "/local/update-check");
    expect(c.json.update.target).toBe("0.1.53");
    expect(releaseRequests(k)).toHaveLength(2);
    // A failure is reported in the answer and the last good result kept.
    k.latest = 404;
    k.now += 60_000;
    const d = await http(k, "POST", "/local/update-check");
    expect(d.status).toBe(200);
    expect(d.json.error).toMatch(/HTTP 404/);
    expect(d.json.update.target).toBe("0.1.53");
  });
});

describe("POST /local/restart", () => {
  it("test_AC13_restart_route_limit_and_log", async () => {
    const k = await kit();
    const a = await http(k, "POST", "/local/restart", { "user-agent": "mesh-cli/0.1.51" });
    expect(a).toStrictEqual({ status: 202, json: { restarting: true, pid: process.pid } });
    expect(k.restarts).toBe(1);
    expect(k.logs.filter((l) => l.startsWith("restart requested"))).toStrictEqual([`restart requested (user agent: mesh-cli/0.1.51); restarting in place as pid ${process.pid}`]);
    k.now += 29_000;
    const b = await http(k, "POST", "/local/restart");
    expect(b.status).toBe(429);
    expect(k.restarts).toBe(1);
    expect(k.logs.some((l) => l.startsWith("restart refused"))).toBe(true);
    // The limit is kept in the store, so a daemon started again (after the re-execution) keeps it.
    await k.daemon.stop();
    k.store.close();
    kits.splice(kits.indexOf(k), 1);
    const k2 = await kit({ dir: k.dir, now: k.now + 500 });
    expect((await http(k2, "POST", "/local/restart")).status).toBe(429);
    k2.now += 1_000;
    expect((await http(k2, "POST", "/local/restart")).status).toBe(202);
    expect(k2.restarts).toBe(1);
  });

  it("test_AC13_restart_route_needs_the_dep_and_the_key", async () => {
    const k = await kit({ restart: false });
    expect((await http(k, "POST", "/local/restart")).status).toBe(501);
    expect((await http(k, "POST", "/local/restart", { "x-mesh-key": "nope" })).status).toBe(401);
    expect((await http(k, "POST", "/local/update-check", { "x-mesh-key": "nope" })).status).toBe(401);
  });
});

// ---- the hold while an upgrade has the lock (World + relay kit, fake claude) ------------------

describe("AC-11 runs wait for the lock", { timeout: 40_000 }, () => {
  let r: Relay | undefined;
  afterEach(async () => {
    await r?.stop();
    r = undefined;
  });

  async function cast(o: { maxSessions?: number; assignments?: "launch" } = {}): Promise<{ relay: Relay; ann: Person; self: string }> {
    const relay = await Relay.start(["ann", "bob"]);
    r = relay;
    const ann = await relay.headlessPerson("ann", { nick: "hl" });
    if (o.maxSessions !== undefined || o.assignments) await relay.w.restart(ann, { ...(o.maxSessions !== undefined ? { maxSessions: o.maxSessions } : {}), ...(o.assignments ? { assignments: o.assignments } : {}) });
    const self = await relay.otherLogin("ann");
    await relay.w.flush();
    return { relay, ann, self };
  }

  it("test_AC11_new_offer_with_room_is_queued", async () => {
    const { relay, ann, self } = await cast();
    const G = await relay.goal(self, [{ id: "h", mode: "headless" }]);
    const step = `${G}.h`;
    relay.script(step, [{ waitFor: "end" }]);
    ann.upgradeHeld = true;
    await relay.autoOffer(ann, step, self);
    await relay.pull(ann);
    expect(await until(async () => (await relay.runs(ann)).length > 0)).toBe(true);
    expect((await relay.runOf(ann, step)).state).toBe("queued");
    expect(ann.logs.some((l) => /queued \(a mesh upgrade is in progress\)/.test(l))).toBe(true);
    await relay.reconcile(ann);
    await sleep(200);
    expect((await relay.runOf(ann, step)).state).toBe("queued");
    expect(relay.calls(step)).toStrictEqual([]);
    ann.upgradeHeld = false;
    await relay.reconcile(ann);
    await relay.started(step);
    expect((await relay.runOf(ann, step)).state).toBe("running");
  });

  it("test_AC11_queued_run_waits", async () => {
    const { relay, ann, self } = await cast({ maxSessions: 1 });
    await relay.w.hook(ann, "SessionStart", 1);
    await relay.w.flush();
    const G = await relay.goal(self, [{ id: "q", mode: "headless" }]);
    const step = `${G}.q`;
    relay.script(step, [{ waitFor: "end" }]);
    await relay.autoOffer(ann, step, self);
    await relay.pull(ann);
    expect((await relay.runOf(ann, step)).state).toBe("queued");
    ann.upgradeHeld = true;
    await relay.w.hook(ann, "SessionEnd", 1);
    await relay.reconcile(ann);
    await sleep(200);
    expect((await relay.runOf(ann, step)).state).toBe("queued");
    expect(relay.calls(step)).toStrictEqual([]);
    ann.upgradeHeld = false;
    await relay.reconcile(ann);
    await relay.started(step);
    expect((await relay.runOf(ann, step)).state).toBe("running");
  });

  it("test_AC11_no_launch_while_held", async () => {
    const { relay, ann, self } = await cast({ assignments: "launch" });
    const G = await relay.goal(self, [{ id: "a" }, { id: "b" }]);
    ann.upgradeHeld = true;
    const m1 = await relay.autoOffer(ann, `${G}.a`, self);
    await relay.pull(ann);
    expect(await until(() => ann.acks.some((a) => a.id === m1.id))).toBe(true);
    expect(ann.acks.filter((a) => a.id === m1.id)).toStrictEqual([{ id: m1.id, state: "delivered", method: "listed" }]);
    expect(ann.launches).toStrictEqual([]);
    expect(ann.logs.some((l) => l.includes("a mesh upgrade is in progress"))).toBe(true);
    ann.upgradeHeld = false;
    const m2 = await relay.autoOffer(ann, `${G}.b`, self);
    await relay.pull(ann);
    expect(await until(() => ann.acks.some((a) => a.id === m2.id))).toBe(true);
    // RL-52 REQ-CK-7 (AC-16): the launch gets the chosen folder (here the `findCheckout` dep: the person's checkout).
    expect(ann.launches).toStrictEqual([{ repo: ann.repoDir, step: `${G}.b` }]);
  });
});
