import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { MeshPaths, ReleaseManifest, UpdateInfo } from "../protocol/index.ts";
import { DaemonHttpError, type DaemonStatus } from "./client.ts";
import { newConfig, type CliEnv } from "./context.ts";
import { findNode, install, installInfo, processSpawn, restartOnly, takeUpgradeLock, upgradeCommand, type SpawnOptions, type SpawnResult, type UpgradeDeps } from "./upgrade.ts";
import { upgradeLockPath } from "./upgrade-lock.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try {
      chmodSync(join(d, "prefix", "lib", "node_modules"), 0o755);
    } catch {
      // not there
    }
    rmSync(d, { recursive: true, force: true });
  }
});

const UID = process.getuid?.() ?? 1000;
const BASE = "https://releases.invalid/mesh/releases";
const tgzBytes = (v: string) => Buffer.from(`fake-tgz:${v}`);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const manifestOf = (v: string, extra: Partial<ReleaseManifest> = {}): ReleaseManifest => ({ version: v, package: `mesh-harness-${v}.tgz`, sha256: sha(tgzBytes(v)), hooksVersion: 3, ...extra });

interface Call {
  file: string;
  args: readonly string[];
  opts: SpawnOptions;
}

interface WorldOpts {
  installed?: string;
  latest?: string;
  /** Versions the release server has (manifest and package). Default: installed and latest. */
  releases?: string[];
  /** The daemon: undefined means none answers. */
  daemon?: (Omit<Partial<DaemonStatus>, "version"> & { version: string | undefined }) | undefined;
  /** How the daemon behaves after POST /local/restart. */
  restart?: "inplace" | "stuck" | "same-boot" | "silent" | "down-then-up" | "dies";
  /** How long the port is silent after the restart (ms of the fake clock). */
  downMs?: number;
  npmFails?: string[];
  /** npm fails for a tarball whose file name matches (a damaged local file). */
  npmFailsFile?: RegExp;
  broken?: string[];
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  /** systemctl / launchctl answers. */
  service?: { active?: boolean; mainPid?: number; launchd?: boolean };
  runs?: { state: string }[];
  setUp?: boolean;
  manifests?: Record<string, ReleaseManifest>;
  tamper?: string[];
  /** What the daemon's POST /local/update-check answers, or the HTTP error it throws. */
  check?: { answer?: { checkedAt: number; update?: UpdateInfo; error?: string }; fail?: { status: number; body?: Record<string, unknown> } };
  /** RL-55 AC-4: the version of the fake hub's /healthz (default 0.1.0); `healthzFails`: it answers 503. */
  hubVersion?: string;
  healthzFails?: boolean;
  /** RL-55 AC-4: the manifest of the latest release answers 503 (offline). */
  latestFails?: boolean;
}

function world(o: WorldOpts = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mesh-upgrade-")));
  dirs.push(root);
  const installed = o.installed ?? "0.1.51";
  const latest = o.latest ?? "0.1.52";
  const prefix = join(root, "prefix");
  const pkgDir = join(prefix, "lib", "node_modules", "mesh-harness");
  mkdirSync(join(pkgDir, "dist"), { recursive: true });
  mkdirSync(join(prefix, "bin"), { recursive: true });
  const setVersion = (v: string) => writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ name: "mesh-harness", version: v }));
  setVersion(installed);
  writeFileSync(join(pkgDir, "dist", "main.mjs"), "// fake\n");
  symlinkSync("../lib/node_modules/mesh-harness/dist/main.mjs", join(prefix, "bin", "mesh"));
  const nodeDir = join(root, "node", "bin");
  mkdirSync(nodeDir, { recursive: true });
  writeFileSync(join(nodeDir, "node"), "");
  writeFileSync(join(nodeDir, "npm"), "");
  const stateDir = join(root, "state");
  const configDir = join(root, "config");
  const paths = {
    stateDir,
    configDir,
    daemonConfig: join(configDir, "daemon.json"),
    claudeSettings: join(root, "claude", "settings.json"),
    opencodePlugin: join(root, "opencode", "plugins", "mesh.js"),
    credentials: join(configDir, "credentials.json"),
  } as unknown as MeshPaths;
  if (o.setUp) {
    mkdirSync(configDir, { recursive: true });
    writeFileSync(paths.daemonConfig, JSON.stringify(newConfig(23456)));
  }

  let t = 1_800_000_000_000;
  const fetched: string[] = [];
  const releases = new Set(o.releases ?? [installed, latest]);
  const manifest = (v: string) => o.manifests?.[v] ?? manifestOf(v);
  const fetchFake = (async (input: string | URL) => {
    const url = String(input);
    fetched.push(url);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
    if (url.endsWith("/healthz")) return o.healthzFails ? new Response("down", { status: 503 }) : json({ ok: true, version: o.hubVersion ?? "0.1.0" });
    let m: RegExpExecArray | null;
    if (url === `${BASE}/latest/download/mesh-harness.json` && o.latestFails) return new Response("down", { status: 503 });
    if (url === `${BASE}/latest/download/mesh-harness.json`) return json(o.manifests?.latest ?? manifestOf(latest));
    if ((m = /\/download\/v([^/]+)\/mesh-harness\.json$/.exec(url))) {
      const v = m[1] as string;
      return releases.has(v) ? json(manifest(v)) : new Response("no", { status: 404 });
    }
    if ((m = /\/download\/v([^/]+)\/mesh-harness-[^/]+\.tgz$/.exec(url))) {
      const v = m[1] as string;
      if (!releases.has(v)) return new Response("no", { status: 404 });
      return new Response(o.tamper?.includes(v) ? Buffer.from("tampered") : tgzBytes(v), { status: 200 });
    }
    return new Response("no", { status: 404 });
  }) as typeof fetch;

  const calls: Call[] = [];
  const signals = new EventEmitter();
  const hooks: { onNpm?: (c: Call) => void } = {};
  const res = (code: number | null, out = ""): SpawnResult => ({ code, out });
  const spawn = async (file: string, args: readonly string[], opts: SpawnOptions): Promise<SpawnResult> => {
    const c = { file, args, opts };
    calls.push(c);
    if (file.endsWith("/npm") && args[0] === "install") {
      hooks.onNpm?.(c);
      const tgz = args[args.length - 1] as string;
      const v = readFileSync(tgz, "utf8").replace(/^fake-tgz:/, "");
      if (o.npmFails?.includes(v) || o.npmFailsFile?.test(tgz)) return res(1, "npm ERR! something broke");
      setVersion(v);
      return res(0);
    }
    if (args[1] === "--version") {
      const v = (JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as { version: string }).version;
      return o.broken?.includes(v) ? res(1, "boom") : res(0, `${v}\n`);
    }
    if (file === "tar") {
      const v = readFileSync(args[1] as string, "utf8").replace(/^fake-tgz:/, "");
      return res(0, JSON.stringify({ name: "mesh-harness", version: v, engines: { node: ">=22" } }));
    }
    if (file === "systemctl" && args[1] === "is-active") return res(o.service?.active ? 0 : 3);
    if (file === "systemctl" && args[1] === "show") return res(0, `${o.service?.mainPid ?? 0}\n`);
    if (file === "systemctl" && args[1] === "restart") {
      restartedAt = t;
      return res(0);
    }
    if (file === "launchctl" && args[0] === "print") return o.service?.launchd ? res(0, `state = running\n\tpid = ${o.service.mainPid ?? 0}\n`) : res(113);
    if (args[1] === "setup") return res(0, "ok");
    return res(0);
  };

  let restartedAt: number | undefined;
  const restartCalls: number[] = [];
  const daemon = o.daemon === undefined ? undefined : ({ hub: "solo", outbox: 0, host: "h", mode: "solo", pid: 4242, node: "v24.22.2", ...o.daemon } as DaemonStatus);
  const onDisk = () => (JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as { version: string }).version;
  const client = daemon && {
    status: async (): Promise<DaemonStatus> => {
      if (restartedAt === undefined) return daemon;
      const since = t - restartedAt;
      const mode = o.restart ?? "inplace";
      if (mode === "stuck") return daemon;
      if (mode === "same-boot") return { ...daemon, version: onDisk() };
      if (mode === "silent" || mode === "dies") throw new Error("unreachable");
      if (since < (o.downMs ?? 1_000)) throw new Error("unreachable");
      const { update: _u, ...rest } = daemon;
      return { ...rest, version: onDisk(), oldHooks: 2, ...(daemon.bootId !== undefined ? { bootId: `${daemon.bootId}-next` } : {}) };
    },
    restart: async () => {
      if (daemon.version === undefined) throw new DaemonHttpError(404, "not found", {});
      restartCalls.push(t);
      restartedAt = t;
      return { restarting: true, pid: 4242 };
    },
    runs: async () => o.runs ?? [],
    updateCheck: async () => {
      checkCalls++;
      if (o.check?.fail) throw new DaemonHttpError(o.check.fail.status, "error", o.check.fail.body ?? {});
      return o.check?.answer ?? { checkedAt: t };
    },
  };
  let checkCalls = 0;
  const out: string[] = [];
  const err: string[] = [];
  const deps: UpgradeDeps = {
    fetch: fetchFake,
    spawn,
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
    io: { out: (s) => out.push(s), err: (s) => err.push(s) },
    env: { PATH: "/usr/bin", MESH_RELEASE_URL: BASE, ...o.env },
    paths,
    self: [join(nodeDir, "node"), join(prefix, "bin", "mesh")],
    version: installed,
    client,
    uid: UID,
    platform: o.platform ?? "linux",
    nodeVersion: "v24.22.2",
    pid: 777,
    alive: (pid) => pid === 4242 && o.restart !== "dies",
    signals,
  };
  const npmCalls = () => calls.filter((c) => c.file.endsWith("/npm"));
  const service = () => calls.filter((c) => c.file === "systemctl" || c.file === "launchctl");
  return { root, prefix, pkgDir, paths, deps, calls, npmCalls, service, fetched, out, err, signals, hooks, restartCalls, checkCalls: () => checkCalls, onDisk, stateDir, advance: (ms: number) => (t += ms), now: () => t, text: () => [...out, ...err].join("\n") };
}

const fresh = (w: ReturnType<typeof world>, u: Partial<UpdateInfo>): UpdateInfo => ({ current: "0.1.51", latest: "0.1.52", target: "0.1.52", checkedAt: w.now() - 60_000, base: BASE, ...u });

describe("upgrade engine (RL-33)", () => {
  it("test_spawn_wrapper_own_group_and_timeout", async () => {
    const node = process.execPath;
    // Its own process group: the child leads it (its pgid, from ps, is its pid; Linux and macOS).
    const script = "const g=Number(require('child_process').execFileSync('ps',['-o','pgid=','-p',String(process.pid)],{encoding:'utf8'}).trim());console.log(g===process.pid?'leader':'member')";
    const ok = await processSpawn(node, ["-e", script], { timeoutMs: 10_000, detached: true });
    expect(ok.code).toBe(0);
    expect(ok.out.trim()).toBe("leader");
    expect((await processSpawn(node, ["-e", script], { timeoutMs: 10_000 })).out.trim()).toBe("member");
    const slow = await processSpawn(node, ["-e", "setTimeout(() => {}, 60_000)"], { timeoutMs: 300, detached: true });
    expect(slow).toMatchObject({ code: null, timedOut: true });
    const missing = await processSpawn(join(tmpdir(), "no-such-program-rl33"), [], { timeoutMs: 1_000 });
    expect(missing.code).toBeNull();
    expect(missing.error).toBeTruthy();
  });

  it("test_AC09_install_kinds", async () => {
    const w = world({ daemon: { version: "0.1.51" } });
    expect(installInfo(w.deps.self[1] as string, { uid: UID })).toMatchObject({ kind: "prefix", prefix: w.prefix });
    expect(installInfo(w.deps.self[1] as string, { uid: 0 }).kind).toBe("root");
    // Not the owner: a system install.
    expect(installInfo(w.deps.self[1] as string, { uid: UID + 1 }).kind).toBe("system");
    if (UID !== 0) {
      chmodSync(join(w.prefix, "lib", "node_modules"), 0o555);
      expect(installInfo(w.deps.self[1] as string, { uid: UID }).kind).toBe("system");
      chmodSync(join(w.prefix, "lib", "node_modules"), 0o755);
    }
    // A checkout, and an npm link install that resolves to it.
    const checkout = join(w.root, "checkout");
    mkdirSync(join(checkout, ".git"), { recursive: true });
    mkdirSync(join(checkout, "dist"), { recursive: true });
    writeFileSync(join(checkout, "dist", "main.mjs"), "");
    writeFileSync(join(checkout, "package.json"), JSON.stringify({ name: "mesh-harness", version: "0.1.51" }));
    expect(installInfo(join(checkout, "dist", "main.mjs"), { uid: UID })).toMatchObject({ kind: "checkout", root: checkout });
    const linked = join(w.root, "linked");
    mkdirSync(join(linked, "lib", "node_modules"), { recursive: true });
    mkdirSync(join(linked, "bin"), { recursive: true });
    symlinkSync(checkout, join(linked, "lib", "node_modules", "mesh-harness"));
    expect(installInfo(join(linked, "lib", "node_modules", "mesh-harness", "dist", "main.mjs"), { uid: UID }).kind).toBe("checkout");
    // Anything else.
    mkdirSync(join(w.root, "cellar", "dist"), { recursive: true });
    writeFileSync(join(w.root, "cellar", "dist", "main.mjs"), "");
    expect(installInfo(join(w.root, "cellar", "dist", "main.mjs"), { uid: UID }).kind).toBe("other");

    // install refuses a checkout with exit 3 and starts nothing; restartOnly restarts its daemon.
    const c = world({ daemon: { version: "0.1.50" } });
    c.deps.self = [c.deps.self[0] as string, join(checkout, "dist", "main.mjs")];
    const r = await install({}, c.deps);
    expect(r.code).toBe(3);
    expect(r.message).toContain("source checkout");
    expect(c.calls).toHaveLength(0);
    expect(c.fetched).toHaveLength(0);
    // The checkout's version (0.1.51) is what the daemon must come back on.
    const rr = await restartOnly({}, c.deps);
    expect(c.restartCalls).toHaveLength(1);
    expect(rr).toMatchObject({ code: 0, restarted: true, to: "0.1.51" });
    expect(c.npmCalls()).toHaveLength(0);
  });

  it("test_AC10_checksum_and_rollback", async () => {
    // The manifest comes from the CLI's own base even when status.update is fresh; another base is named.
    const a = world({ daemon: { version: "0.1.51" } });
    (a.deps.client as unknown as { status: unknown }).status = async () => ({ hub: "solo", outbox: 0, host: "h", pid: 4242, version: a.npmCalls().length ? a.onDisk() : "0.1.51", update: fresh(a, { base: "https://mirror.invalid/r" }) });
    const r = await install({}, a.deps);
    expect(r).toMatchObject({ code: 0, from: "0.1.51", to: "0.1.52", installed: true, restarted: true });
    expect(a.fetched).toContain(`${BASE}/download/v0.1.52/mesh-harness.json`);
    expect(a.fetched).not.toContain(`${BASE}/latest/download/mesh-harness.json`);
    expect(a.text()).toContain(`the daemon checks https://mirror.invalid/r; installing from ${BASE}`);
    const npm = a.npmCalls()[0] as Call;
    expect(npm.args).toContain("--ignore-scripts");
    expect(npm.args).toEqual(expect.arrayContaining(["install", "--global", "--prefix", a.prefix]));
    expect(npm.opts.detached).toBe(true);
    expect(a.onDisk()).toBe("0.1.52");
    expect(readdirSync(join(a.stateDir, "upgrade")).sort()).toEqual(["mesh-harness-0.1.51.tgz", "mesh-harness-0.1.52.tgz"]);
    expect(existsSync(upgradeLockPath(a.stateDir))).toBe(false);

    // A manifest for another version: nothing installed.
    const b = world({ daemon: { version: "0.1.51" }, manifests: { "0.1.52": manifestOf("0.1.53") } });
    const rb = await install({}, b.deps);
    expect(rb).toMatchObject({ code: 1, message: `release 0.1.52 was not found at ${BASE} (its manifest names 0.1.53)` });
    expect(b.npmCalls()).toHaveLength(0);

    // A wrong SHA-256: nothing installed, no partial file left.
    const c = world({ daemon: { version: "0.1.51" }, tamper: ["0.1.52"] });
    const rc = await install({}, c.deps);
    expect(rc.code).toBe(1);
    expect(rc.message).toMatch(/checksum mismatch for mesh-harness-0\.1\.52\.tgz/);
    expect(c.npmCalls()).toHaveLength(0);
    expect(c.restartCalls).toHaveLength(0);
    expect(existsSync(join(c.stateDir, "upgrade", "mesh-harness-0.1.52.tgz.part"))).toBe(false);

    // http on a non-loopback host: refused before any request.
    const d = world({ daemon: { version: "0.1.51" }, env: { MESH_RELEASE_URL: "http://releases.invalid/r" } });
    const rd = await install({}, d.deps);
    expect(rd.code).toBe(1);
    expect(rd.message).toContain("must use https");
    expect(d.npmCalls()).toHaveLength(0);
    expect(d.fetched).toHaveLength(0);

    // npm fails: the previous package is installed again and the daemon is not restarted.
    const e = world({ daemon: { version: "0.1.51" }, npmFails: ["0.1.52"] });
    const re = await install({}, e.deps);
    expect(re).toMatchObject({ code: 1, to: "0.1.51" });
    expect(re.message).toBe("the upgrade failed (npm install failed); mesh 0.1.51 is installed again");
    expect(e.npmCalls().map((x) => x.args[x.args.length - 1])).toEqual([join(e.stateDir, "upgrade", "mesh-harness-0.1.52.tgz"), join(e.stateDir, "upgrade", "mesh-harness-0.1.51.tgz")]);
    expect(e.restartCalls).toHaveLength(0);
    expect(e.text()).toContain("npm ERR! something broke");

    // The new package does not start: rolled back the same way.
    const f = world({ daemon: { version: "0.1.51" }, broken: ["0.1.52"] });
    const rf = await install({}, f.deps);
    expect(rf.message).toContain("the new mesh does not start");
    expect(f.onDisk()).toBe("0.1.51");
    expect(f.restartCalls).toHaveLength(0);

    // No previous package to go back to: the installer command.
    const g = world({ daemon: { version: "0.1.51" }, npmFails: ["0.1.52"], releases: ["0.1.52"] });
    const rg = await install({}, g.deps);
    expect(rg.message).toContain(`mesh may be broken. Reinstall it: curl -fsSL ${BASE}/latest/download/install.sh | MESH_VERSION=0.1.51 MESH_PREFIX=${g.prefix} sh`);

    // MESH_PACKAGE is ignored; --package of an older version is refused, of the same one reinstalls.
    const h = world({ daemon: { version: "0.1.51" }, env: { MESH_PACKAGE: "/nonexistent/old.tgz" } });
    expect((await install({}, h.deps)).code).toBe(0);
    expect(h.npmCalls()[0]?.args.at(-1)).toBe(join(h.stateDir, "upgrade", "mesh-harness-0.1.52.tgz"));
    const old = join(h.root, "old.tgz");
    writeFileSync(old, tgzBytes("0.1.40"));
    const ro = await install({ packageFile: old }, h.deps);
    expect(ro.code).toBe(2);
    expect(ro.message).toContain("mesh 0.1.40 is older than the installed 0.1.52; mesh does not downgrade");
    const same = join(h.root, "same.tgz");
    writeFileSync(same, tgzBytes("0.1.52"));
    const before = h.npmCalls().length;
    const rs = await install({ packageFile: same }, h.deps);
    expect(rs).toMatchObject({ code: 0, from: "0.1.52", to: "0.1.52" });
    expect(h.text()).toContain("Reinstalling mesh 0.1.52");
    expect(h.npmCalls()).toHaveLength(before + 1);
    // The local file goes to a name of its own: the cached 0.1.52 stays as the way back.
    const cached = join(h.stateDir, "upgrade", "mesh-harness-0.1.52.tgz");
    expect(h.npmCalls().at(-1)?.args.at(-1)).toBe(join(h.stateDir, "upgrade", "mesh-harness-0.1.52-local.tgz"));
    expect(readFileSync(cached, "utf8")).toBe("fake-tgz:0.1.52");

    // A damaged local file of the installed version: npm fails, the cached tarball goes back in.
    const k = world({ installed: "0.1.52", latest: "0.1.52", daemon: { version: "0.1.52" }, npmFailsFile: /-local\.tgz$/ });
    mkdirSync(join(k.stateDir, "upgrade"), { recursive: true });
    writeFileSync(join(k.stateDir, "upgrade", "mesh-harness-0.1.52.tgz"), tgzBytes("0.1.52"));
    const bad = join(k.root, "bad.tgz");
    writeFileSync(bad, tgzBytes("0.1.52"));
    const rk = await install({ packageFile: bad, noRestart: true }, k.deps);
    expect(rk).toMatchObject({ code: 1, message: "the upgrade failed (npm install failed); mesh 0.1.52 is installed again" });
    expect(k.npmCalls().map((c) => c.args.at(-1))).toEqual([join(k.stateDir, "upgrade", "mesh-harness-0.1.52-local.tgz"), join(k.stateDir, "upgrade", "mesh-harness-0.1.52.tgz")]);
  });

  it("test_AC16_release_smoke_step_matches_the_reinstall_line", async () => {
    // The release workflow's smoke step reinstalls the package with --package and greps its output
    // for a line; that line is what install() prints on stdout for the same call.
    const wf = readFileSync(join(import.meta.dirname, "..", "..", ".github", "workflows", "release.yml"), "utf8");
    const step = wf.slice(wf.indexOf("- name: The package reinstalls itself"), wf.indexOf("- name: GitHub release"));
    expect(step).toContain("set -o pipefail");
    expect(step).toMatch(/mesh" upgrade --package "\$PWD\/out\/mesh-harness\.tgz" --no-restart --no-setup \| tee "\$RUNNER_TEMP\/upgrade\.txt"/);
    const m = /grep -qF "([^"]+)" "\$RUNNER_TEMP\/upgrade\.txt"/.exec(step);
    expect(m, "the step greps its output with grep -qF").not.toBeNull();
    const w = world({ installed: "0.1.52", latest: "0.1.52", daemon: { version: "0.1.52" }, setUp: true });
    const same = join(w.root, "same.tgz");
    writeFileSync(same, tgzBytes("0.1.52"));
    const r = await install({ packageFile: same, noRestart: true, noSetup: true }, w.deps);
    expect(r.code).toBe(0);
    const want = (m?.[1] as string).replaceAll("$v", "0.1.52");
    expect(w.out.join("\n")).toContain(want);
  });

  it("test_AC10_engines_refused_before_install", async () => {
    const w = world({ daemon: { version: "0.1.51", node: "v22.12.0" }, manifests: { "0.1.52": manifestOf("0.1.52", { engines: "^22.13.0 || >=24" }) } });
    const r = await install({}, w.deps);
    expect(r.code).toBe(1);
    expect(r.message).toContain("mesh 0.1.52 needs Node ^22.13.0 || >=24; the daemon runs v22.12.0");
    expect(w.npmCalls()).toHaveLength(0);
  });

  it("relaunches on an nvm Node that fits when this Node is too old, with the same flags and the lock free", async () => {
    const w = world({ daemon: { version: "0.1.51", node: "v24.22.2" }, manifests: { "0.1.52": manifestOf("0.1.52", { engines: "^22.13.0 || >=24" }) } });
    const nvm = join(w.root, "home", ".nvm", "versions", "node");
    for (const v of ["v18.20.0", "v22.14.0", "v24.22.2"]) {
      mkdirSync(join(nvm, v, "bin"), { recursive: true });
      writeFileSync(join(nvm, v, "bin", "node"), "");
    }
    const runs: { argv: readonly string[]; env: Record<string, string | undefined>; locked: boolean }[] = [];
    const deps = {
      ...w.deps,
      nodeVersion: "v18.19.1",
      env: { ...w.deps.env, HOME: join(w.root, "home") },
      relaunch: async (argv: readonly string[], env: Record<string, string | undefined>) => {
        runs.push({ argv, env, locked: existsSync(upgradeLockPath(w.stateDir)) });
        return 0;
      },
    };
    const r = await install({ force: true, noSetup: true }, deps);
    expect(r.code).toBe(0);
    const node = join(nvm, "v24.22.2", "bin", "node");
    expect(runs).toHaveLength(1);
    expect(runs[0]?.argv).toEqual([node, deps.self[1], "upgrade", "--force", "--no-setup"]);
    expect(runs[0]?.env.PATH?.split(":")[0]).toBe(join(nvm, "v24.22.2", "bin"));
    expect(runs[0]?.env.MESH_UPGRADE_RELAUNCHED).toBe("1");
    expect(runs[0]?.locked).toBe(false);
    expect(w.npmCalls()).toHaveLength(0);
    expect(w.text()).toContain("this mesh runs Node v18.19.1");
  });

  it("does not relaunch twice, and names the Node to use when it cannot relaunch", async () => {
    const w = world({ daemon: { version: "0.1.51", node: "v24.22.2" }, manifests: { "0.1.52": manifestOf("0.1.52", { engines: "^22.13.0 || >=24" }) } });
    const nvm = join(w.root, "nvm", "versions", "node", "v24.1.0", "bin");
    mkdirSync(nvm, { recursive: true });
    writeFileSync(join(nvm, "node"), "");
    let relaunched = 0;
    const deps = { ...w.deps, nodeVersion: "v18.19.1", env: { ...w.deps.env, NVM_DIR: join(w.root, "nvm"), MESH_UPGRADE_RELAUNCHED: "1" }, relaunch: async () => ++relaunched };
    const r = await install({}, deps);
    expect(r.code).toBe(1);
    expect(relaunched).toBe(0);
    expect(r.message).toContain("this mesh runs v18.19.1. Nothing was changed. Run it on Node v24.1.0: PATH=");
  });

  it("findNode takes the daemon's own Node first, else the newest nvm one that fits", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "mesh-findnode-")));
    dirs.push(root);
    const own = join(root, "own", "node");
    mkdirSync(dirname(own), { recursive: true });
    writeFileSync(own, "");
    for (const v of ["v22.12.0", "v22.20.0", "v24.3.0"]) {
      mkdirSync(join(root, ".nvm", "versions", "node", v, "bin"), { recursive: true });
      writeFileSync(join(root, ".nvm", "versions", "node", v, "bin", "node"), "");
    }
    const engines = "^22.13.0 || >=24";
    expect(findNode(engines, { HOME: root }, { node: "v24.22.2", nodePath: own })).toEqual({ path: own, version: "v24.22.2" });
    expect(findNode(engines, { HOME: root }, { node: "v20.1.0", nodePath: own })?.version).toBe("v24.3.0");
    expect(findNode(engines, { HOME: root })?.version).toBe("v24.3.0");
    expect(findNode(">=26", { HOME: root })).toBeUndefined();
  });

  it("test_AC11_lock", async () => {
    const w = world({ daemon: { version: "0.1.51" } });
    const lock = upgradeLockPath(w.stateDir);
    mkdirSync(w.stateDir, { recursive: true });
    writeFileSync(lock, JSON.stringify({ pid: 4242, startedAt: w.now() - 60_000, phase: "download" }));
    const r = await install({}, w.deps);
    expect(r).toMatchObject({ code: 1, message: "another mesh upgrade is running (pid 4242)" });
    const rr = await restartOnly({}, w.deps);
    expect(rr.code).toBe(1);
    expect(w.fetched).toHaveLength(0);
    expect(w.calls).toHaveLength(0);
    expect(w.restartCalls).toHaveLength(0);
    expect(existsSync(lock)).toBe(true);

    // A dead pid, or a lock 16 minutes old, is taken over.
    writeFileSync(lock, JSON.stringify({ pid: 999_999, startedAt: w.now() - 60_000, phase: "download" }));
    expect((await install({}, w.deps)).code).toBe(0);
    const v = world({ daemon: { version: "0.1.51" } });
    mkdirSync(v.stateDir, { recursive: true });
    writeFileSync(upgradeLockPath(v.stateDir), JSON.stringify({ pid: 4242, startedAt: v.now() - 16 * 60_000, phase: "plan" }));
    expect((await install({}, v.deps)).code).toBe(0);
    expect(existsSync(upgradeLockPath(v.stateDir))).toBe(false);

    // A lock started 20 minutes ago whose holder wrote a phase a minute ago is live.
    const t = world({ daemon: { version: "0.1.51" } });
    mkdirSync(t.stateDir, { recursive: true });
    writeFileSync(upgradeLockPath(t.stateDir), JSON.stringify({ pid: 4242, startedAt: t.now() - 20 * 60_000, touchedAt: t.now() - 60_000, phase: "restart" }));
    expect(await install({}, t.deps)).toMatchObject({ code: 1, message: "another mesh upgrade is running (pid 4242)" });

    // Every phase refreshes touchedAt; a stale take-over leaves no file aside.
    const p = world({ daemon: { version: "0.1.51" } });
    const plock = upgradeLockPath(p.stateDir);
    mkdirSync(p.stateDir, { recursive: true });
    writeFileSync(plock, JSON.stringify({ pid: 999_999, startedAt: p.now() - 60_000, phase: "download" }));
    let during: Record<string, unknown> | undefined;
    p.hooks.onNpm = () => {
      p.advance(5_000);
      during = JSON.parse(readFileSync(plock, "utf8")) as Record<string, unknown>;
    };
    expect((await install({}, p.deps)).code).toBe(0);
    expect(during).toMatchObject({ pid: 777, phase: "install" });
    expect(typeof during?.touchedAt).toBe("number");
    expect(readdirSync(p.stateDir).filter((f) => f.startsWith("upgrade.lock"))).toEqual([]);

    // A lock another process took over is not removed by this run's release.
    const o = world({ daemon: { version: "0.1.51" } });
    const olock = upgradeLockPath(o.stateDir);
    o.hooks.onNpm = () => writeFileSync(olock, JSON.stringify({ pid: 4242, startedAt: o.now(), phase: "plan" }));
    await install({}, o.deps);
    expect(JSON.parse(readFileSync(olock, "utf8"))).toMatchObject({ pid: 4242 });
  });

  it("test_AC11_lock_take_over_is_atomic", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "mesh-upgrade-lock-")));
    dirs.push(root);
    const file = join(root, "upgrade.lock");
    const now = 1_800_000_000_000;
    writeFileSync(file, JSON.stringify({ pid: 999_999, startedAt: now - 60_000, phase: "install" }));
    const clock = { now: () => now, alive: (pid: number) => pid !== 999_999 };
    // Two processes that both read the stale lock: the first takes it over, the second finds the first's.
    const a = takeUpgradeLock(file, { pid: 1001, startedAt: now, phase: "plan" }, clock);
    expect(a).toMatchObject({ ok: true, recovered: { pid: 999_999, phase: "install" } });
    const b = takeUpgradeLock(file, { pid: 1002, startedAt: now, phase: "plan" }, clock);
    expect(b).toEqual({ ok: false, message: "another mesh upgrade is running (pid 1001)" });
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ pid: 1001 });
    expect(readdirSync(root)).toEqual(["upgrade.lock"]);
  });

  it("test_AC11_lock_lost_and_keep_previous_r2", async () => {
    // The lock taken over by another process before npm: this run stops before installing.
    const w = world({ daemon: { version: "0.1.51" } });
    const lock = upgradeLockPath(w.stateDir);
    const f0 = w.deps.fetch;
    w.deps.fetch = (async (input: string | URL, init?: RequestInit) => {
      if (String(input).endsWith("/mesh-harness-0.1.52.tgz")) writeFileSync(lock, JSON.stringify({ pid: 4242, startedAt: w.now(), phase: "plan" }));
      return f0(input, init);
    }) as typeof fetch;
    const r = await install({}, w.deps);
    expect(r).toMatchObject({ code: 1, message: "another mesh upgrade took over the upgrade lock; this one stopped before installing, and nothing was changed" });
    expect(w.npmCalls()).toHaveLength(0);
    expect(JSON.parse(readFileSync(lock, "utf8"))).toMatchObject({ pid: 4242 });

    // The previous release's manifest fails with a 5xx: no unverified download, the upgrade goes on.
    const v = world({ daemon: { version: "0.1.51" } });
    const f1 = v.deps.fetch;
    v.deps.fetch = (async (input: string | URL, init?: RequestInit) =>
      String(input).endsWith("/v0.1.51/mesh-harness.json") ? new Response("down", { status: 503 }) : f1(input, init)) as typeof fetch;
    expect((await install({}, v.deps)).code).toBe(0);
    expect(v.fetched.some((u) => u.endsWith("/mesh-harness-0.1.51.tgz"))).toBe(false);
    expect(v.text()).toMatch(/could not keep mesh 0\.1\.51 to go back to \(.*HTTP 503\)/);

    // A 404 manifest (a release before manifests): its package, unverified.
    const u = world({ daemon: { version: "0.1.51" } });
    const f2 = u.deps.fetch;
    u.deps.fetch = (async (input: string | URL, init?: RequestInit) =>
      String(input).endsWith("/v0.1.51/mesh-harness.json") ? new Response("no", { status: 404 }) : f2(input, init)) as typeof fetch;
    expect((await install({}, u.deps)).code).toBe(0);
    expect(u.text()).toContain("✓ kept mesh 0.1.51 to go back to");
  });

  it("test_AC12_restart_paths", async () => {
    // A daemon that reports a version restarts through the route, never through the service manager.
    for (const platform of ["linux", "darwin"] as const) {
      const w = world({ daemon: { version: "0.1.51" }, platform, service: { active: true, mainPid: 4242, launchd: true } });
      const r = await install({}, w.deps);
      expect(r).toMatchObject({ code: 0, restarted: true, oldHooks: 2 });
      expect(w.restartCalls).toHaveLength(1);
      expect(w.service()).toHaveLength(0);
      expect(w.text()).toContain("✓ daemon restarted (in place, pid 4242), now 0.1.52");
      expect(r.message).toContain("2 open sessions keep their old hooks until you restart them.");
    }

    // The old version still answers after 10 s: fail at once, name the journal, no reinstall.
    const s = world({ daemon: { version: "0.1.51" }, restart: "stuck", service: { mainPid: 4242 } });
    const t0 = s.now();
    const rs = await install({}, s.deps);
    expect(rs.code).toBe(1);
    expect(s.now() - t0).toBeLessThan(15_000);
    expect(rs.message).toContain("the daemon did not come back on 0.1.52 (mesh 0.1.51 still answers). Its log: journalctl --user -u mesh.service -n 50.");
    expect(rs.message).toContain("going back to 0.1.51 is safe only if the log shows the new daemon stopped before it migrated the database");
    expect(s.npmCalls()).toHaveLength(1);
    expect(s.onDisk()).toBe("0.1.52");

    // A silent port with the pid alive is waited on past 30 s.
    const q = world({ daemon: { version: "0.1.51" }, restart: "down-then-up", downMs: 45_000 });
    expect((await install({}, q.deps)).code).toBe(0);

    // The process is gone: on macOS the launchd log; in a terminal the terminal.
    const m = world({ daemon: { version: "0.1.51" }, restart: "dies", platform: "darwin", service: { launchd: true, mainPid: 4242 } });
    const rm = await install({}, m.deps);
    expect(rm.message).toContain(`its process (pid 4242) is gone). Its log: ${join(m.stateDir, "daemon.log")}`);
    const fg = world({ daemon: { version: "0.1.51" }, restart: "silent", service: { mainPid: 1 } });
    const t1 = fg.now();
    const rf = await install({}, fg.deps);
    expect(fg.now() - t1).toBeGreaterThanOrEqual(120_000);
    expect(rf.message).toContain("Its log: the terminal where mesh up runs.");

    // An older daemon (no version, 404): live runs stop the CLI unless --force; then systemctl.
    const o = world({ daemon: { version: undefined }, service: { active: true }, runs: [{ state: "running" }, { state: "finished" }] });
    const ro = await install({}, o.deps);
    expect(ro).toMatchObject({ code: 1, message: "wait for the runs to end, then run mesh upgrade --restart (or pass --force to stop them now)" });
    expect(o.text()).toContain("restarting mesh.service stops 1 headless run and any sessions the daemon launched");
    expect(o.service().filter((c) => c.args.includes("restart"))).toHaveLength(0);
    const o2 = world({ daemon: { version: undefined }, service: { active: true }, runs: [{ state: "running" }] });
    const ro2 = await install({ force: true }, o2.deps);
    expect(ro2.code).toBe(0);
    expect(o2.service().map((c) => [c.file, ...c.args].join(" "))).toContain("systemctl --user restart mesh.service");
    const o3 = world({ daemon: { version: undefined }, service: { active: false } });
    const ro3 = await install({}, o3.deps);
    expect(ro3.message).toContain("restart the daemon yourself (stop mesh up and start it again), then run mesh upgrade --restart to refresh your setup");
    // The terminal UI never takes the service path.
    const o4 = world({ daemon: { version: undefined }, service: { active: true } });
    const ro4 = await restartOnly({ fromTui: true }, o4.deps);
    expect(ro4.message).toBe("this daemon is older than 0.1.51; restart it with: mesh upgrade --restart");
    expect(o4.service()).toHaveLength(0);

    // Target already installed and the daemon older: straight to the restart.
    const p = world({ installed: "0.1.52", latest: "0.1.52", daemon: { version: "0.1.51" } });
    const rp = await install({}, p.deps);
    expect(rp).toMatchObject({ code: 0, restarted: true });
    expect(p.npmCalls()).toHaveLength(0);
    expect(p.restartCalls).toHaveLength(1);
    // Offline, the daemon behind what is installed: the check failure is said, the restart goes on.
    const off = world({ installed: "0.1.52", latest: "0.1.52", daemon: { version: "0.1.51" } });
    off.deps.fetch = (async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    }) as typeof fetch;
    const roff = await install({}, off.deps);
    expect(roff).toMatchObject({ code: 0, restarted: true, to: "0.1.52" });
    expect(off.err.join("\n")).toContain("could not check for updates");
    expect(off.err.join("\n")).toContain("getaddrinfo ENOTFOUND");
    expect(off.restartCalls).toHaveLength(1);
    // Offline and the daemon current: the failure.
    const off2 = world({ installed: "0.1.52", latest: "0.1.52", daemon: { version: "0.1.52" } });
    off2.deps.fetch = off.deps.fetch;
    expect((await install({}, off2.deps)).code).toBe(1);
    expect(off2.restartCalls).toHaveLength(0);

    // The restart of a current daemon: the old process answering on the same version (same bootId)
    // is not "back"; a new bootId is.
    const sb = world({ installed: "0.1.52", latest: "0.1.52", daemon: { version: "0.1.52", bootId: "b1" }, restart: "same-boot" });
    const rsb = await restartOnly({}, sb.deps);
    expect(rsb.code).toBe(1);
    expect(rsb.message).toContain("the daemon did not come back on 0.1.52 (the daemon from before the restart still answers)");
    const nb = world({ installed: "0.1.52", latest: "0.1.52", daemon: { version: "0.1.52", bootId: "b1" } });
    expect(await restartOnly({}, nb.deps)).toMatchObject({ code: 0, restarted: true });

    // Nothing newer and the daemon current: exit 0, nothing done.
    const n = world({ installed: "0.1.52", latest: "0.1.52", daemon: { version: "0.1.52" } });
    expect(await install({}, n.deps)).toMatchObject({ code: 0, message: "mesh 0.1.52 is the latest release" });
    expect(n.restartCalls).toHaveLength(0);
  });

  it("test_AC12_hub_gate_and_setup", async () => {
    // A team daemon whose hub is older: held, unless --force.
    const w = world({ daemon: { version: "0.1.51", mode: "team", hubUrl: "https://hub.invalid" }, setUp: true });
    const r = await install({}, w.deps);
    expect(r.code).toBe(1);
    expect(r.message).toBe("mesh 0.1.52 waits for your hub (0.1.0). Upgrade the hub first, or run: mesh upgrade --force");
    expect(w.npmCalls()).toHaveLength(0);
    const rf = await install({ force: true }, w.deps);
    expect(rf.code).toBe(0);
    // The setup refresh runs the new binary for the agents set up now.
    const setup = w.calls.find((c) => c.args[1] === "setup");
    expect(setup?.args).toEqual([w.deps.self[1], "setup", "--agent", "claude"]);
    const n = world({ daemon: { version: "0.1.51" }, setUp: true, env: { MESH_NO_SETUP: "1" } });
    expect((await install({}, n.deps)).code).toBe(0);
    expect(n.calls.find((c) => c.args[1] === "setup")).toBeUndefined();
  });

  it("a release that names an older minHub does not wait for the hub", async () => {
    const m = { latest: { ...manifestOf("0.1.52"), minHub: "0.1.50" } };
    const daemon = { version: "0.1.51", mode: "team", hubUrl: "https://hub.invalid" } as const;
    const w = world({ daemon, manifests: m, hubVersion: "0.1.50" });
    const r = await install({}, w.deps);
    expect(r.code, r.message).toBe(0);
    expect(w.onDisk()).toBe("0.1.52");
    const old = world({ daemon, manifests: m, hubVersion: "0.1.49" });
    expect((await install({}, old.deps)).message).toBe("mesh 0.1.52 waits for your hub (0.1.49). Upgrade the hub first, or run: mesh upgrade --force");
    expect(old.npmCalls()).toHaveLength(0);
  });

  it("test_AC19_interrupts_and_recovery", async () => {
    const w = world({ daemon: { version: "0.1.51" } });
    let seen: number[] = [];
    w.hooks.onNpm = (c) => {
      expect(c.opts.detached).toBe(true);
      seen = (["SIGINT", "SIGHUP", "SIGTERM"] as const).map((s) => w.signals.listenerCount(s));
      w.signals.emit("SIGINT");
      w.signals.emit("SIGINT");
      w.signals.emit("SIGHUP");
    };
    const r = await install({}, w.deps);
    expect(r.code).toBe(0);
    expect(seen).toEqual([1, 1, 1]);
    expect(w.err.filter((l) => l === "upgrade in progress; it cannot be interrupted safely")).toHaveLength(1);
    expect((["SIGINT", "SIGHUP", "SIGTERM"] as const).map((s) => w.signals.listenerCount(s))).toEqual([0, 0, 0]);

    // A stale lock in phase install whose package does not start: the cached target is reinstalled.
    const a = world({ installed: "0.1.52", latest: "0.1.52", broken: ["0.1.52-bad"], daemon: { version: "0.1.52" } });
    writeFileSync(join(a.pkgDir, "package.json"), JSON.stringify({ name: "mesh-harness", version: "0.1.52-bad" }));
    mkdirSync(join(a.stateDir, "upgrade"), { recursive: true });
    writeFileSync(join(a.stateDir, "upgrade", "mesh-harness-0.1.52.tgz"), tgzBytes("0.1.52"));
    writeFileSync(join(a.stateDir, "upgrade", "mesh-harness-0.1.51.tgz"), tgzBytes("0.1.51"));
    writeFileSync(upgradeLockPath(a.stateDir), JSON.stringify({ pid: 999_999, startedAt: a.now() - 60_000, phase: "install", target: "0.1.52", previous: "0.1.51" }));
    // The repair runs under a lock that carries the cut-short run's phase, target and previous.
    let during: Record<string, unknown> | undefined;
    a.hooks.onNpm = () => (during = JSON.parse(readFileSync(upgradeLockPath(a.stateDir), "utf8")) as Record<string, unknown>);
    const ra = await install({}, a.deps);
    expect(during).toMatchObject({ pid: 777, phase: "install", target: "0.1.52", previous: "0.1.51" });
    expect(a.npmCalls().map((c) => c.args.at(-1))).toEqual([join(a.stateDir, "upgrade", "mesh-harness-0.1.52.tgz")]);
    expect(a.onDisk()).toBe("0.1.52");
    expect(ra).toMatchObject({ code: 0, message: "mesh 0.1.52 is the latest release" });

    // Without the target's tarball: the previous one.
    const b = world({ installed: "0.1.52", latest: "0.1.52", broken: ["0.1.52"], daemon: { version: "0.1.51" } });
    mkdirSync(join(b.stateDir, "upgrade"), { recursive: true });
    writeFileSync(join(b.stateDir, "upgrade", "mesh-harness-0.1.51.tgz"), tgzBytes("0.1.51"));
    writeFileSync(upgradeLockPath(b.stateDir), JSON.stringify({ pid: 999_999, startedAt: b.now() - 60_000, phase: "install", target: "0.1.52", previous: "0.1.51" }));
    const rb = await install({}, b.deps);
    expect(b.npmCalls()[0]?.args.at(-1)).toBe(join(b.stateDir, "upgrade", "mesh-harness-0.1.51.tgz"));
    // Then the normal run upgrades again, and the broken 0.1.52 is rolled back to 0.1.51.
    expect(rb.message).toBe("the upgrade failed (the new mesh does not start); mesh 0.1.51 is installed again");
    expect(b.onDisk()).toBe("0.1.51");

    // A stale lock in phase restart: the run goes on as restartOnly.
    const c = world({ installed: "0.1.52", latest: "0.1.53", daemon: { version: "0.1.51" } });
    mkdirSync(c.stateDir, { recursive: true });
    writeFileSync(upgradeLockPath(c.stateDir), JSON.stringify({ pid: 999_999, startedAt: c.now() - 60_000, phase: "restart", target: "0.1.52", previous: "0.1.51" }));
    const rc = await install({}, c.deps);
    expect(rc).toMatchObject({ code: 0, restarted: true, to: "0.1.52" });
    expect(c.npmCalls()).toHaveLength(0);
    expect(c.restartCalls).toHaveLength(1);
  });
});

describe("mesh upgrade command (RL-33)", () => {
  /** The command over a world: its own io (shared with the engine), the world's deps. */
  const cmd = (w: ReturnType<typeof world>) => {
    const c: CliEnv = { io: w.deps.io, paths: w.paths, env: w.deps.env, cwd: w.root, self: [...w.deps.self], version: w.deps.version };
    const up = upgradeCommand(c, () => w.deps);
    return (...args: string[]) => up.run(args);
  };
  const writeCreds = (w: ReturnType<typeof world>) => {
    mkdirSync(w.paths.configDir, { recursive: true });
    writeFileSync(w.paths.credentials, JSON.stringify({ hub: "https://hub.invalid", token: "t", user: { id: "ann", name: "Ann", roles: [] } }));
  };

  it("test_AC15_command", async () => {
    // --check through the daemon: available, with the release page; nothing installed, no lock.
    const a = world({ daemon: { version: "0.1.51" } });
    const a2 = world({ daemon: { version: "0.1.51" }, check: { answer: { checkedAt: 1_800_000_000_000, update: { current: "0.1.51", latest: "0.1.52", target: "0.1.52", checkedAt: 1, base: BASE } } } });
    expect(await cmd(a2)("--check")).toBe(0);
    expect(a2.checkCalls()).toBe(1);
    expect(a2.out).toEqual(["mesh 0.1.52 is available (this is 0.1.51). Run: mesh upgrade", `Release notes: ${BASE}/tag/v0.1.52`]);
    expect(a2.npmCalls()).toHaveLength(0);
    expect(a2.fetched).toEqual([]);
    expect(existsSync(upgradeLockPath(a2.stateDir))).toBe(false);
    // The daemon knows nothing newer: the latest release.
    expect(await cmd(a)("--check")).toBe(0);
    expect(a.out).toEqual(["mesh 0.1.51 is the latest release"]);

    // --json shape.
    expect(await cmd(a2)("--check", "--json")).toBe(0);
    const j = JSON.parse(a2.out.at(-1) as string);
    expect(j).toEqual({ current: "0.1.51", daemon: "0.1.51", latest: "0.1.52", target: "0.1.52", install: { kind: "prefix", prefix: a2.prefix }, checkedAt: 1_800_000_000_000 });

    // The daemon's check failed: the error, exit 1.
    const e = world({ daemon: { version: "0.1.51" }, check: { answer: { checkedAt: 5, error: "https://x: HTTP 404" } } });
    expect(await cmd(e)("--check")).toBe(1);
    expect(e.err).toEqual(["could not check for updates: https://x: HTTP 404"]);
    expect(await cmd(e)("--check", "--json")).toBe(1);
    expect(JSON.parse(e.out.at(-1) as string)).toMatchObject({ error: "https://x: HTTP 404" });

    // Held by the hub (the daemon's answer).
    const h = world({ daemon: { version: "0.1.51", mode: "team" }, check: { answer: { checkedAt: 5, update: { current: "0.1.51", latest: "0.1.52", held: "hub", hubVersion: "0.1.50", checkedAt: 5, base: BASE } } } });
    expect(await cmd(h)("--check")).toBe(0);
    expect(h.out).toEqual(["mesh 0.1.52 is available (this is 0.1.51); it waits for your hub (0.1.50) to be upgraded. Upgrade the hub first, or run: mesh upgrade --force"]);

    // A daemon behind this mesh: said first.
    const b = world({ installed: "0.1.52", latest: "0.1.52", daemon: { version: "0.1.51" } });
    expect(await cmd(b)("--check")).toBe(0);
    expect(b.out).toEqual(["the daemon runs 0.1.51, this mesh is 0.1.52; restart it with: mesh upgrade --restart", "mesh 0.1.52 is the latest release"]);

    // No daemon, no team credentials: checks from here, no gate (no /healthz).
    const n = world({});
    expect(await cmd(n)("--check")).toBe(0);
    expect(n.fetched).toEqual([`${BASE}/latest/download/mesh-harness.json`]);
    expect(n.out[0]).toBe("mesh 0.1.52 is available (this is 0.1.51). Run: mesh upgrade");
    // No daemon, team credentials: the hub's /healthz is the gate (the fake hub runs 0.1.0).
    const t = world({});
    writeCreds(t);
    expect(await cmd(t)("--check", "--json")).toBe(0);
    expect(t.fetched).toContain("https://hub.invalid/healthz");
    expect(JSON.parse(t.out.at(-1) as string)).toMatchObject({ current: "0.1.51", latest: "0.1.52", held: "hub", hubVersion: "0.1.0" });
    expect(JSON.parse(t.out.at(-1) as string).target).toBeUndefined();
    // No daemon and no route to the releases: exit 1.
    const off = world({ env: { MESH_RELEASE_URL: "http://releases.invalid" } });
    expect(await cmd(off)("--check")).toBe(1);
    expect(off.err[0]).toMatch(/^could not check for updates: the releases URL .* must use https/);

    // The daemon's checks are off (409), or it is older than 0.1.51 (404): a note, then a check from here.
    const c409 = world({ daemon: { version: "0.1.51" }, check: { fail: { status: 409, body: { reason: "config", error: "update checks are off (updateCheck: false in daemon.json)" } } } });
    expect(await cmd(c409)("--check")).toBe(0);
    expect(c409.err).toEqual(["the daemon: update checks are off (updateCheck: false in daemon.json); checking from here"]);
    expect(c409.out[0]).toBe("mesh 0.1.52 is available (this is 0.1.51). Run: mesh upgrade");
    const c404 = world({ daemon: { version: undefined }, check: { fail: { status: 404 } } });
    expect(await cmd(c404)("--check")).toBe(0);
    expect(c404.err).toEqual(["this daemon is older than 0.1.51; restart it with: mesh upgrade --restart"]);

    // An install that does not upgrade itself: the kind's text with the answer.
    const r = world({});
    r.deps.uid = 0;
    expect(await cmd(r)("--check")).toBe(0);
    expect(r.out[0]).toBe("mesh 0.1.52 is available (this is 0.1.51). mesh does not upgrade itself when run as root. Update it the way it was installed.");
    expect(await cmd(r)()).toBe(3);

    // Usage errors: exit 2, nothing done.
    const u = world({ daemon: { version: "0.1.51" } });
    for (const args of [["--bogus"], ["now"], ["--json"], ["--check", "--force"], ["--check", "--restart"], ["--package"], ["--restart", "--package", "x.tgz"], ["--restart", "--no-restart"]]) {
      expect(await cmd(u)(...args), args.join(" ")).toBe(2);
    }
    expect(u.calls).toHaveLength(0);
    expect(u.checkCalls()).toBe(0);
    expect(u.err.every((l) => l.startsWith("mesh upgrade: "))).toBe(true);

    // mesh upgrade: steps 1 to 9.
    const i = world({ daemon: { version: "0.1.51" } });
    expect(await cmd(i)()).toBe(0);
    expect(i.onDisk()).toBe("0.1.52");
    expect(i.restartCalls).toHaveLength(1);

    // --force past the hub gate.
    const f = world({ daemon: { version: "0.1.51", mode: "team", hubUrl: "https://hub.invalid" } });
    expect(await cmd(f)()).toBe(1);
    expect(f.npmCalls()).toHaveLength(0);
    expect(await cmd(f)("--force")).toBe(0);
    expect(f.onDisk()).toBe("0.1.52");

    // --restart: the daemon only, no npm.
    const s = world({ installed: "0.1.52", latest: "0.1.52", daemon: { version: "0.1.51" } });
    expect(await cmd(s)("--restart")).toBe(0);
    expect(s.restartCalls).toHaveLength(1);
    expect(s.npmCalls()).toHaveLength(0);

    // --package with --no-restart --no-setup: a reinstall of a local file, no restart.
    const p = world({ daemon: { version: "0.1.51" }, setUp: true });
    const file = join(p.root, "mesh-harness-0.1.51.tgz");
    writeFileSync(file, tgzBytes("0.1.51"));
    expect(await cmd(p)("--package", file, "--no-restart", "--no-setup")).toBe(0);
    expect(p.npmCalls()).toHaveLength(1);
    expect(p.restartCalls).toHaveLength(0);
    expect(p.calls.find((x) => x.args[1] === "setup")).toBeUndefined();
    expect(p.fetched).toEqual([]);
    // A refused downgrade is exit 2.
    const dn = world({ installed: "0.1.52", latest: "0.1.52", daemon: { version: "0.1.52" } });
    const old = join(dn.root, "mesh-harness-0.1.50.tgz");
    writeFileSync(old, tgzBytes("0.1.50"));
    expect(await cmd(dn)("--package", old)).toBe(2);
  });
});

// RL-55 AC-4 (docs/specs/RL-55.md, REQ-FU-2): a fresh `held` answer of the daemon is checked again
// with a fresh hub version. Written from the spec only.
describe("RL-55 AC-4 the update gate reads a fresh hub version", () => {
  const LATEST = `${BASE}/latest/download/mesh-harness.json`;
  const HEALTHZ = "https://hub.invalid/healthz";
  const team = (o: Partial<WorldOpts>, u: Partial<UpdateInfo>) =>
    world({
      ...o,
      daemon: {
        version: "0.1.51",
        mode: "team",
        hubUrl: "https://hub.invalid",
        update: { current: "0.1.51", latest: "0.1.52", held: "hub", hubVersion: "0.1.51", checkedAt: 1_800_000_000_000 - 60_000, base: BASE, ...u } as UpdateInfo,
      },
    });
  const WAITS = "mesh 0.1.52 waits for your hub (0.1.51). Upgrade the hub first, or run: mesh upgrade --force";

  it("RL-55 AC-4 test_RL55_held_answer_is_checked_again", async () => {
    // The hub was upgraded after the daemon's check: the CLI checks again and installs.
    const w = team({ hubVersion: "0.1.52" }, {});
    const r = await install({}, w.deps);
    expect(r.code, r.message).toBe(0);
    expect(w.onDisk()).toBe("0.1.52");
    expect(w.fetched).toContain(LATEST);
    expect(w.fetched).toContain(HEALTHZ);

    // The hub does not answer: the daemon's hub version, not "version unknown".
    const off = team({ healthzFails: true }, {});
    const ro = await install({}, off.deps);
    expect(ro).toMatchObject({ code: 1, message: WAITS });
    expect(off.fetched).toContain(HEALTHZ);
    expect(off.npmCalls()).toHaveLength(0);

    // The release check fails (offline): the daemon's held answer, as today.
    const nl = team({ latestFails: true, hubVersion: "0.1.52" }, {});
    const rn = await install({}, nl.deps);
    expect(rn).toMatchObject({ code: 1, message: WAITS });
    expect(nl.fetched).toContain(LATEST);
    expect(nl.npmCalls()).toHaveLength(0);

    // A fresh daemon target is used at once: no /healthz, no latest manifest (the target's manifest only).
    const tg = team({ hubVersion: "0.1.52" }, { held: undefined, target: "0.1.52" });
    const rt = await install({}, tg.deps);
    expect(rt.code, rt.message).toBe(0);
    expect(tg.fetched).not.toContain(HEALTHZ);
    expect(tg.fetched).not.toContain(LATEST);
    expect(tg.fetched.some((u) => u.endsWith("/download/v0.1.52/mesh-harness.json"))).toBe(true);
  });
});
