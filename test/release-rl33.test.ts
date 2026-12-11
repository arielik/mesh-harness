// RL-33 AC-16: the release manifest script, the release workflow's assets, and install.sh against a
// loopback release (checksum by version, `upgrade --restart` for an existing setup). npm runs
// isolated and offline on a fixture package with no dependencies; nothing reaches the network, and a
// fake systemctl on PATH stands in for the real one.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { HOOKS_VERSION, ReleaseManifest } from "../src/protocol/index.ts";
import { releaseManifest } from "../scripts/release-manifest.ts";

const ROOT = join(import.meta.dirname, "..");
const INSTALL_SH = join(ROOT, "scripts", "install.sh");
// The Node and npm install.sh runs with: the ones of this test's Node, else the first npm on PATH
// (a test runner can run on a Node of its own that has no npm beside it).
const NODE_BIN = [dirname(process.execPath), ...(process.env.PATH ?? "").split(":")].find((d) => d !== "" && existsSync(join(d, "npm")) && existsSync(join(d, "node")));
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string; engines: { node: string } };

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "mesh-rl33-release-"));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

describe("release manifest (RL-33 AC-16)", () => {
  it("test_AC16_manifest_script", () => {
    const out = tmp();
    const tgz = Buffer.from("not really a tarball\n");
    writeFileSync(join(out, `mesh-harness-${pkg.version}.tgz`), tgz);
    execFileSync(process.execPath, [join(ROOT, "scripts", "release-manifest.ts"), out], { stdio: "pipe" });
    const m = ReleaseManifest.parse(JSON.parse(readFileSync(join(out, "mesh-harness.json"), "utf8")));
    expect(m).toMatchObject({ version: pkg.version, package: `mesh-harness-${pkg.version}.tgz`, sha256: sha(tgz), hooksVersion: HOOKS_VERSION, engines: pkg.engines.node });
    expect(m.schema).toBeGreaterThan(0);
    expect(releaseManifest(out, { version: pkg.version }, new Date("2026-01-02T03:04:05Z"))).toMatchObject({ publishedAt: "2026-01-02T03:04:05.000Z" });
    expect(releaseManifest(out, { version: pkg.version })).not.toHaveProperty("engines");
    expect(() => releaseManifest(out, { version: "9.9.9" })).toThrow(/ENOENT/);
  });

  it("test_AC16_workflow_assets", () => {
    const wf = readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8");
    expect(wf).toContain("node scripts/release-manifest.ts out");
    expect(wf).toMatch(/sha256sum mesh-harness-\*\.tgz mesh-harness\.tgz install\.sh > SHA256SUMS/);
    const create = wf.split("\n").find((l) => l.includes("gh release create")) ?? "";
    for (const asset of ["out/mesh-harness.json", "out/SHA256SUMS", "out/mesh-harness.tgz", "out/install.sh"]) expect(create).toContain(asset);
    expect(wf).toMatch(/upgrade --package "\$PWD\/out\/mesh-harness\.tgz" --no-restart --no-setup/);
    expect(wf).toContain('grep -q "reinstalled mesh $v"');
  });
});

// ---- install.sh against a loopback release ----

/** A package named mesh-harness with no dependencies; its bin logs its arguments to $FIXTURE_LOG. */
function fixturePackage(dir: string, version: string, withUpgrade: boolean): Buffer {
  const p = join(dir, `src-${version}-${withUpgrade ? "new" : "old"}`, "package");
  mkdirSync(p, { recursive: true });
  writeFileSync(join(p, "package.json"), JSON.stringify({ name: "mesh-harness", version, bin: { mesh: "bin.js" } }));
  writeFileSync(
    join(p, "bin.js"),
    `#!/usr/bin/env node
const a = process.argv.slice(2);
if (a[0] === "--version") { console.log(${JSON.stringify(version)}); process.exit(0); }
if (process.env.FIXTURE_LOG) require("fs").appendFileSync(process.env.FIXTURE_LOG, a.join(" ") + "\\n");
if (a[0] === "upgrade" && !${withUpgrade}) { console.log('mesh: unknown command "upgrade"'); process.exit(2); }
process.exit(0);
`,
  );
  chmodSync(join(p, "bin.js"), 0o755);
  const tgz = join(dir, `mesh-harness-${version}-${withUpgrade}.tgz`);
  execFileSync("tar", ["-czf", tgz, "-C", dirname(p), "package"]);
  return readFileSync(tgz);
}

interface Release {
  url: string;
  requests: string[];
  files: Map<string, Buffer>;
  server: Server;
}

async function serve(files: Map<string, Buffer>): Promise<Release> {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    requests.push(path);
    const body = files.get(path);
    if (body) res.writeHead(200, { "content-type": "application/octet-stream" }).end(body);
    else res.writeHead(404).end("not found");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/releases`, requests, files, server };
}

/** A release folder at `/releases/download/v<version>/` and, for the latest, its manifest. */
function release(files: Map<string, Buffer>, version: string, tgz: Buffer, opts: { sums?: "good" | "bad" | "none"; manifest?: boolean } = {}) {
  const name = `mesh-harness-${version}.tgz`;
  const dir = `/releases/download/v${version}`;
  files.set(`${dir}/${name}`, tgz);
  files.set(`${dir}/mesh-harness.tgz`, tgz);
  const sum = opts.sums === "bad" ? "0".repeat(64) : sha(tgz);
  if (opts.sums !== "none") files.set(`${dir}/SHA256SUMS`, Buffer.from(`${sum}  ${name}\n${sum}  mesh-harness.tgz\n`));
  if (opts.manifest !== false) {
    const m = { version, package: name, sha256: sha(tgz), hooksVersion: HOOKS_VERSION };
    files.set(`${dir}/mesh-harness.json`, Buffer.from(JSON.stringify(m)));
    files.set("/releases/latest/download/mesh-harness.json", Buffer.from(JSON.stringify(m)));
  }
}

interface Run {
  code: number | null;
  out: string;
  prefix: string;
  log: string;
  systemctl: string;
}

/** Runs install.sh with HOME, the prefix, npm's config and cache in a temp folder, offline. */
async function install(base: string, env: Record<string, string> = {}, setup = false): Promise<Run> {
  const home = tmp();
  const shims = join(home, "shims");
  mkdirSync(shims);
  const systemctl = join(home, "systemctl.log");
  // Never the real service manager: record and answer "inactive".
  for (const tool of ["systemctl", "launchctl"]) {
    writeFileSync(join(shims, tool), `#!/bin/sh\necho "${tool} $*" >> "${systemctl}"\nexit 3\n`);
    chmodSync(join(shims, tool), 0o755);
  }
  const config = join(home, ".config", "mesh");
  if (setup) {
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, "daemon.json"), "{}\n");
  }
  const prefix = join(home, "prefix");
  const log = join(home, "mesh-args.log");
  const child = spawn("sh", [INSTALL_SH], {
    env: {
      PATH: [shims, NODE_BIN ?? "", "/usr/bin", "/bin"].join(":"),
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      MESH_CONFIG_DIR: config,
      MESH_PREFIX: prefix,
      MESH_RELEASE_URL: base,
      FIXTURE_LOG: log,
      npm_config_userconfig: join(home, "npmrc"),
      npm_config_globalconfig: join(home, "npmrc-global"),
      npm_config_cache: join(home, "npm-cache"),
      npm_config_offline: "true",
      npm_config_update_notifier: "false",
      ...env,
    },
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const code = await new Promise<number | null>((r) => child.on("close", r));
  const read = (f: string) => (existsSync(f) ? readFileSync(f, "utf8") : "");
  return { code, out, prefix, log: read(log), systemctl: read(systemctl) };
}

describe.skipIf(NODE_BIN === undefined)(`install.sh with a loopback release (RL-33 AC-16)${NODE_BIN ? "" : ": skipped, no npm next to this Node or on PATH"}`, () => {
  it("test_AC16_installer_latest_by_version_with_good_sums", { timeout: 120_000 }, async () => {
    const work = tmp();
    const files = new Map<string, Buffer>();
    release(files, "1.0.0", fixturePackage(work, "1.0.0", true));
    release(files, "1.1.0", fixturePackage(work, "1.1.0", true));
    const rel = await serve(files);
    try {
      const r = await install(rel.url, {}, true);
      expect(r.out).toContain("Checksum verified (mesh-harness-1.1.0.tgz)");
      expect(r.code).toBe(0);
      expect(execFileSync(join(r.prefix, "bin", "mesh"), ["--version"], { env: { PATH: NODE_BIN ?? "" } }).toString().trim()).toBe("1.1.0");
      // The manifest first, then only that release's own folder.
      expect(rel.requests[0]).toBe("/releases/latest/download/mesh-harness.json");
      expect(rel.requests.slice(1).every((p) => p.startsWith("/releases/download/v1.1.0/"))).toBe(true);
      expect(rel.requests).toContain("/releases/download/v1.1.0/SHA256SUMS");
      // An existing setup is restarted and refreshed by the installed mesh, never by the service manager.
      expect(r.log.split("\n")).toContain("upgrade --restart");
      expect(r.log).not.toMatch(/^setup/m);
      expect(r.systemctl).toBe("");
    } finally {
      rel.server.close();
    }
  });

  it("test_AC16_installer_bad_sums_fail_before_npm", { timeout: 120_000 }, async () => {
    const work = tmp();
    const files = new Map<string, Buffer>();
    release(files, "1.1.0", fixturePackage(work, "1.1.0", true), { sums: "bad" });
    const rel = await serve(files);
    try {
      const r = await install(rel.url);
      expect(r.code).not.toBe(0);
      expect(r.out).toMatch(/checksum mismatch for .*mesh-harness-1\.1\.0\.tgz/);
      expect(r.out).not.toContain("Installing into");
      expect(existsSync(join(r.prefix, "bin", "mesh"))).toBe(false);
    } finally {
      rel.server.close();
    }
  });

  it("test_AC16_installer_without_sums_and_pinned_version", { timeout: 120_000 }, async () => {
    const work = tmp();
    const files = new Map<string, Buffer>();
    // An older release: no SHA256SUMS, no manifest, and a mesh with no upgrade command.
    release(files, "0.9.0", fixturePackage(work, "0.9.0", false), { sums: "none", manifest: false });
    const rel = await serve(files);
    try {
      const r = await install(rel.url, { MESH_VERSION: "v0.9.0" }, true);
      expect(r.code).toBe(0);
      expect(r.out).toContain("This release has no SHA256SUMS");
      expect(rel.requests[0]).toBe("/releases/download/v0.9.0/mesh-harness.tgz");
      expect(rel.requests).not.toContain("/releases/latest/download/mesh-harness.json");
      // No upgrade command: plain setup and the old service-manager lines, as before 0.1.51.
      expect(r.log.split("\n")).toEqual(expect.arrayContaining(["upgrade --help", "setup"]));
      expect(r.log).not.toContain("upgrade --restart");
      expect(r.systemctl).toContain("systemctl --user is-active --quiet mesh.service");
      expect(r.systemctl).not.toContain("restart");
    } finally {
      rel.server.close();
    }
  });

  it("test_AC16_installer_latest_without_manifest_and_mirror_rule", { timeout: 120_000 }, async () => {
    const work = tmp();
    const files = new Map<string, Buffer>();
    const tgz = fixturePackage(work, "0.9.0", true);
    files.set("/releases/latest/download/mesh-harness.tgz", tgz);
    const rel = await serve(files);
    try {
      const r = await install(rel.url);
      expect(r.code).toBe(0);
      expect(r.out).toContain("has no mesh-harness.json");
      expect(r.out).toContain("This release has no SHA256SUMS");
      // No setup: nothing is restarted or refreshed.
      expect(r.log).toBe("");
      const bad = await install("http://example.com/releases");
      expect(bad.code).not.toBe(0);
      expect(bad.out).toContain("MESH_RELEASE_URL must be an https: URL");
    } finally {
      rel.server.close();
    }
  });
});
