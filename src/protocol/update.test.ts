import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DaemonConfig } from "./config.ts";
import { compareSemver, isPrerelease, jsonSchemas, parseSemver, ReleaseManifest, UpdateCheckOffReason, UpdateInfo } from "./index.ts";

const SHA = "a".repeat(64);
const manifest = { version: "0.1.52", package: "mesh-harness-0.1.52.tgz", sha256: SHA, hooksVersion: 3 };

describe("RL-33 AC-01 versions and the release manifest", () => {
  it("test_AC01_semver_order", () => {
    // Numeric parts, compared as numbers.
    expect(compareSemver("0.1.50", "0.1.52")).toBe(-1);
    expect(compareSemver("0.1.52", "0.1.50")).toBe(1);
    expect(compareSemver("0.1.9", "0.1.10")).toBe(-1);
    expect(compareSemver("0.2.0", "0.1.99")).toBe(1);
    expect(compareSemver("1.0.0", "0.99.99")).toBe(1);
    expect(compareSemver("0.1.51", "0.1.51")).toBe(0);
    // A pre-release ranks below its release, and above the previous release.
    expect(compareSemver("0.2.0-rc.1", "0.2.0")).toBe(-1);
    expect(compareSemver("0.2.0", "0.2.0-rc.1")).toBe(1);
    expect(compareSemver("0.2.0-rc.1", "0.1.99")).toBe(1);
    // Pre-release identifiers: numeric ones as numbers, numeric below alphanumeric, longer set higher.
    expect(compareSemver("0.2.0-rc.2", "0.2.0-rc.10")).toBe(-1);
    expect(compareSemver("0.2.0-alpha", "0.2.0-beta")).toBe(-1);
    expect(compareSemver("0.2.0-1", "0.2.0-alpha")).toBe(-1);
    expect(compareSemver("0.2.0-alpha", "0.2.0-alpha.1")).toBe(-1);
    expect(compareSemver("0.2.0-rc.1", "0.2.0-rc.1")).toBe(0);
    // The semver spec's own ordering example.
    const order = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"];
    for (let i = 0; i + 1 < order.length; i++) expect([order[i], compareSemver(order[i] as string, order[i + 1] as string)]).toStrictEqual([order[i], -1]);
    // Build metadata is ignored.
    expect(compareSemver("0.1.52+build.7", "0.1.52")).toBe(0);
    expect(compareSemver("0.1.52+a", "0.1.52+b")).toBe(0);
    // Unparsable is unknown, on either side.
    for (const bad of ["dev", "", "0.1", "v0.1.52", "0.1.52.1", "01.1.52", "0.1.52-", "0.1.52-rc..1", " 0.1.52"]) {
      expect([bad, compareSemver(bad, "0.1.52")]).toStrictEqual([bad, undefined]);
      expect([bad, compareSemver("0.1.52", bad)]).toStrictEqual([bad, undefined]);
    }
    expect(parseSemver("1.2.3-rc.1+x")).toStrictEqual({ major: 1, minor: 2, patch: 3, pre: ["rc", "1"] });
    expect(isPrerelease("0.2.0-rc.1")).toBe(true);
    expect(isPrerelease("0.2.0+meta")).toBe(false);
    expect(isPrerelease("dev")).toBe(false);

    // The manifest: a good one parses, unknown keys are dropped.
    expect(ReleaseManifest.parse({ ...manifest, minHub: "0.1.50", later: 1, engines: "^22.13.0 || >=24" })).toStrictEqual({ ...manifest, minHub: "0.1.50", engines: "^22.13.0 || >=24" });
    // Control first, then the refusals.
    expect(ReleaseManifest.safeParse(manifest).success).toBe(true);
    for (const pkg of ["../mesh-harness-0.1.52.tgz", "dir/mesh-harness-0.1.52.tgz", "https://example.com/mesh-harness-0.1.52.tgz", "mesh-harness-0.1.52.tgz?x=1", "other-0.1.52.tgz", "mesh-harness-0.1.52.tar.gz"])
      expect([pkg, ReleaseManifest.safeParse({ ...manifest, package: pkg }).success]).toStrictEqual([pkg, false]);
    for (const sha of ["a".repeat(63), "a".repeat(65), "A".repeat(64), "g".repeat(64), ""])
      expect([sha, ReleaseManifest.safeParse({ ...manifest, sha256: sha }).success]).toStrictEqual([sha, false]);
    expect(ReleaseManifest.safeParse({ ...manifest, version: "latest" }).success).toBe(false);
    expect(ReleaseManifest.safeParse({ ...manifest, hooksVersion: 3.5 }).success).toBe(false);
    expect(ReleaseManifest.safeParse({ version: "0.1.52", package: manifest.package, sha256: SHA }).success).toBe(false);
  });

  it("test_AC01_update_info_shape", () => {
    const held = { current: "0.1.51", latest: "0.1.52", held: "hub", hubVersion: "0.1.51", checkedAt: 1, base: "https://example.com/releases" };
    expect(UpdateInfo.parse(held)).toStrictEqual(held);
    const offered = { current: "0.1.51", latest: "0.1.52", target: "0.1.52", hooksVersion: 3, checkedAt: 1, base: "https://example.com/releases" };
    expect(UpdateInfo.parse(offered)).toStrictEqual(offered);
    expect(UpdateInfo.safeParse({ ...held, held: "other" }).success).toBe(false);
    expect(UpdateInfo.safeParse({ current: "0.1.51", latest: "0.1.52", checkedAt: 1 }).success).toBe(false);
    expect(UpdateCheckOffReason.options).toStrictEqual(["config", "env", "checkout", "version"]);
  });

  it("test_AC01_config_key", () => {
    const minimal = { port: 31944, key: "0123456789abcdef" };
    expect(DaemonConfig.parse(minimal).updateCheck).toBe(true);
    expect(DaemonConfig.parse({ ...minimal, updateCheck: false }).updateCheck).toBe(false);
    expect(DaemonConfig.safeParse({ ...minimal, updateCheck: "off" }).success).toBe(false);
  });

  it("test_AC01_schema_export", () => {
    const schema = jsonSchemas()["release-manifest"] as { $id: string; required: string[]; properties: Record<string, unknown> };
    expect(schema.$id).toBe("https://mesh.local/schemas/release-manifest.json");
    expect(schema.required).toEqual(expect.arrayContaining(["version", "package", "sha256", "hooksVersion"]));
    expect(Object.keys(schema.properties)).toEqual(["version", "package", "sha256", "hooksVersion", "schema", "minHub", "engines", "publishedAt"]);
    const committed = readFileSync(join(import.meta.dirname, "..", "..", "schemas", "release-manifest.json"), "utf8");
    expect(`${JSON.stringify(schema, null, 2)}\n`).toBe(committed);
  });
});
