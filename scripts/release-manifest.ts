// Release asset mesh-harness.json: what a release says about itself (RL-33, ReleaseManifest).
//
//   node scripts/release-manifest.ts <dir>
//
// Reads the version and engines.node from package.json, HOOKS_VERSION, MIN_HUB_VERSION and the hub's schema
// version from the source, hashes <dir>/mesh-harness-<version>.tgz (written by `pnpm pack`) and writes
// <dir>/mesh-harness.json. The release workflow uploads it with the package and SHA256SUMS.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HOOKS_VERSION, MIN_HUB_VERSION, RELEASE_MANIFEST_FILE, ReleaseManifest } from "../src/protocol/index.ts";
import { HubStore } from "../src/store/hub-store.ts";

interface PackageJson {
  version: string;
  engines?: { node?: string };
}

/** The manifest for the package in `dir`, checked against ReleaseManifest; `now` is the publish time. */
export function releaseManifest(dir: string, pkg: PackageJson, now = new Date()): ReleaseManifest {
  const file = `mesh-harness-${pkg.version}.tgz`;
  const sha256 = createHash("sha256").update(readFileSync(join(dir, file))).digest("hex");
  return ReleaseManifest.parse({
    version: pkg.version,
    package: file,
    sha256,
    hooksVersion: HOOKS_VERSION,
    schema: HubStore.SCHEMA_VERSION,
    minHub: MIN_HUB_VERSION,
    ...(pkg.engines?.node ? { engines: pkg.engines.node } : {}),
    publishedAt: now.toISOString(),
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) {
    process.stderr.write("usage: node scripts/release-manifest.ts <dir>\n");
    process.exit(2);
  }
  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")) as PackageJson;
  const manifest = releaseManifest(dir, pkg);
  writeFileSync(join(dir, RELEASE_MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(`wrote ${join(dir, RELEASE_MANIFEST_FILE)} for ${manifest.package} (${manifest.sha256})\n`);
}
