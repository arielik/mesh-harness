// RL-33 test kit: a fixture mesh-harness package (test/fixtures/upgrade-package, no dependencies)
// packed at any version, a loopback release server that serves manifests, SHA256SUMS and tarballs
// at the paths a real release has, and the environment that keeps npm isolated and offline. Nothing
// here reaches a network, a real release, the npm registry or the person's npm configuration.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { HOOKS_VERSION } from "../../src/protocol/index.ts";

const FIXTURE = join(import.meta.dirname, "..", "fixtures", "upgrade-package");

/** A folder with both node and npm: this test's Node's, else the first on PATH (a test runner can run on a Node of its own with no npm beside it). */
export const NODE_BIN: string | undefined = [dirname(process.execPath), ...(process.env.PATH ?? "").split(":")].find((d) => d !== "" && existsSync(join(d, "npm")) && existsSync(join(d, "node")));

export const sha256 = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

/** Temp folders removed by `cleanup()` (call it from afterAll or afterEach). */
export function tempDirs(prefix: string): { tmp(): string; cleanup(): void } {
  const dirs: string[] = [];
  return {
    tmp() {
      const d = mkdtempSync(join(tmpdir(), prefix));
      dirs.push(d);
      return d;
    },
    cleanup() {
      for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    },
  };
}

export interface FixtureOptions {
  /** false: the package's mesh has no `upgrade` command (a mesh older than 0.1.51). Default true. */
  upgrade?: boolean;
  /** Every command exits 1, `--version` included. */
  broken?: boolean;
  /** package.json `engines.node`. */
  engines?: string;
}

export interface Tarball {
  file: string;
  bytes: Buffer;
}

let packed = 0;

/** The fixture package at `version`, packed as npm packs (a `package/` folder) into `dir`. */
export function fixtureTarball(dir: string, version: string, o: FixtureOptions = {}): Tarball {
  const work = join(dir, `fixture-${version}-${++packed}`);
  const p = join(work, "package");
  mkdirSync(work, { recursive: true });
  mkdirSync(join(p, "dist"), { recursive: true });
  cpSync(join(FIXTURE, "package.json"), join(p, "package.json"));
  // The package's entry, where the installer and npm put it (dist/ is ignored by git, so the fixture keeps it at its root).
  cpSync(join(FIXTURE, "main.mjs"), join(p, "dist", "main.mjs"));
  const pkg = JSON.parse(readFileSync(join(p, "package.json"), "utf8")) as Record<string, unknown>;
  pkg.version = version;
  pkg.fixture = { ...(o.upgrade === false ? { upgrade: false } : {}), ...(o.broken ? { broken: true } : {}) };
  if (o.engines) pkg.engines = { node: o.engines };
  writeFileSync(join(p, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  chmodSync(join(p, "dist", "main.mjs"), 0o755);
  const file = join(dir, `mesh-harness-${version}-${packed}.tgz`);
  execFileSync("tar", ["-czf", file, "-C", work, "package"]);
  rmSync(work, { recursive: true, force: true });
  return { file, bytes: readFileSync(file) };
}

export interface ReleaseServer {
  /** The release base (`MESH_RELEASE_URL`): `http://127.0.0.1:<port>/releases`. */
  url: string;
  /** Every path requested, in order. */
  requests: string[];
  /** Path → body; change it between requests to change what the server has. */
  files: Map<string, Buffer>;
  server: Server;
  close(): Promise<void>;
}

/** A loopback HTTP server for `files` (404 for anything else). */
export async function serveRelease(files: Map<string, Buffer> = new Map()): Promise<ReleaseServer> {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    requests.push(path);
    const body = files.get(path);
    if (body) res.writeHead(200, { "content-type": "application/octet-stream" }).end(body);
    else res.writeHead(404).end("not found");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/releases`,
    requests,
    files,
    server,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

export interface ReleaseOptions {
  /** SHA256SUMS: right, wrong for every file, or absent. Default "good". */
  sums?: "good" | "bad" | "none";
  /** Publish mesh-harness.json. Default true. */
  manifest?: boolean;
  /** Also make this the `latest` release (its manifest at `latest/download/`). Default true. */
  latest?: boolean;
  /** Serve these bytes as the package while the manifest and sums name `tgz`'s checksum (a damaged download). */
  served?: Buffer;
  engines?: string;
}

/** A release folder at `/releases/download/v<version>/`, as the release workflow publishes it. */
export function addRelease(files: Map<string, Buffer>, version: string, tgz: Buffer, o: ReleaseOptions = {}): void {
  const name = `mesh-harness-${version}.tgz`;
  const dir = `/releases/download/v${version}`;
  const body = o.served ?? tgz;
  files.set(`${dir}/${name}`, body);
  files.set(`${dir}/mesh-harness.tgz`, body);
  const sum = o.sums === "bad" ? "0".repeat(64) : sha256(tgz);
  if (o.sums !== "none") files.set(`${dir}/SHA256SUMS`, Buffer.from(`${sum}  ${name}\n${sum}  mesh-harness.tgz\n`));
  if (o.manifest !== false) {
    const m = { version, package: name, sha256: sha256(tgz), hooksVersion: HOOKS_VERSION, ...(o.engines ? { engines: o.engines } : {}) };
    files.set(`${dir}/mesh-harness.json`, Buffer.from(JSON.stringify(m)));
    if (o.latest !== false) files.set("/releases/latest/download/mesh-harness.json", Buffer.from(JSON.stringify(m)));
  }
}

/** npm's configuration, cache and HOME inside `home`, offline and quiet: never the person's npm. */
export function isolatedNpmEnv(home: string): Record<string, string> {
  return {
    HOME: home,
    npm_config_userconfig: join(home, "npmrc"),
    npm_config_globalconfig: join(home, "npmrc-global"),
    npm_config_cache: join(home, "npm-cache"),
    npm_config_offline: "true",
    npm_config_update_notifier: "false",
  };
}

/** `npm install --global --prefix <prefix> <tarball>` with the npm next to `nodeDir`, isolated in `home`. */
export function npmInstallInto(nodeDir: string, home: string, prefix: string, tarball: string): void {
  execFileSync(join(nodeDir, "npm"), ["install", "--global", "--prefix", prefix, "--no-fund", "--no-audit", "--ignore-scripts", "--loglevel=error", tarball], {
    env: { PATH: [nodeDir, "/usr/bin", "/bin"].join(":"), ...isolatedNpmEnv(home) },
    stdio: "pipe",
  });
}
