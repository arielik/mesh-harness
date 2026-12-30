// RL-33 AC-16: the release manifest script, the release workflow's assets, and install.sh against a
// loopback release (checksum by version, `upgrade --restart` for an existing setup). npm runs
// isolated and offline on a fixture package with no dependencies; nothing reaches the network, and a
// fake systemctl on PATH stands in for the real one.
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { HOOKS_VERSION, MIN_HUB_VERSION, ReleaseManifest } from "../src/protocol/index.ts";
import { releaseManifest } from "../scripts/release-manifest.ts";
import { addRelease, fixtureTarball, isolatedNpmEnv, NODE_BIN, serveRelease, sha256 as sha, tempDirs } from "./helpers/release-kit.ts";

const ROOT = join(import.meta.dirname, "..");
const INSTALL_SH = join(ROOT, "scripts", "install.sh");
// install.sh runs with NODE_BIN: this test's Node and its npm, else the first npm on PATH (a test
// runner can run on a Node of its own that has no npm beside it).
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string; engines: { node: string } };

const { tmp, cleanup } = tempDirs("mesh-rl33-release-");
afterAll(cleanup);

describe("release manifest (RL-33 AC-16)", () => {
  it("test_AC16_manifest_script", () => {
    const out = tmp();
    const tgz = Buffer.from("not really a tarball\n");
    writeFileSync(join(out, `mesh-harness-${pkg.version}.tgz`), tgz);
    execFileSync(process.execPath, [join(ROOT, "scripts", "release-manifest.ts"), out], { stdio: "pipe" });
    const m = ReleaseManifest.parse(JSON.parse(readFileSync(join(out, "mesh-harness.json"), "utf8")));
    expect(m).toMatchObject({ version: pkg.version, package: `mesh-harness-${pkg.version}.tgz`, sha256: sha(tgz), hooksVersion: HOOKS_VERSION, minHub: MIN_HUB_VERSION, engines: pkg.engines.node });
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
    // The smoke step's grep against the engine's real output: src/cli/upgrade.test.ts
    // test_AC16_release_smoke_step_matches_the_reinstall_line.
  });
});

// ---- install.sh against a loopback release (test/helpers/release-kit.ts) ----

/** The fixture package; its mesh logs its arguments to $FIXTURE_LOG. */
const fixturePackage = (dir: string, version: string, withUpgrade: boolean): Buffer => fixtureTarball(dir, version, { upgrade: withUpgrade }).bytes;
const serve = serveRelease;
const release = addRelease;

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
      ...isolatedNpmEnv(home),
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
      await rel.close();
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
      await rel.close();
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
      await rel.close();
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
      await rel.close();
    }
  });

  it("test_AC16_installer_manifest_without_sums_fails", { timeout: 120_000 }, async () => {
    // The latest manifest was read (a 0.1.51+ release), so SHA256SUMS must be there: none is a failure.
    const work = tmp();
    const files = new Map<string, Buffer>();
    release(files, "1.1.0", fixturePackage(work, "1.1.0", true), { sums: "none" });
    const rel = await serve(files);
    try {
      const r = await install(rel.url);
      expect(r.code).not.toBe(0);
      expect(r.out).toContain("could not download");
      expect(r.out).toContain("/releases/download/v1.1.0/SHA256SUMS; nothing was installed");
      expect(r.out).not.toContain("predates");
      expect(existsSync(join(r.prefix, "bin", "mesh"))).toBe(false);
    } finally {
      await rel.close();
    }
  });
});
