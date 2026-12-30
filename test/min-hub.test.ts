// MIN_HUB_VERSION (src/protocol/update.ts): a release waits only for a hub older than it needs. The hub API is
// pinned here, so a change to it makes someone decide whether the minimum moves too.
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { UpdateChecker } from "../src/daemon/update-check.ts";
import { compareSemver, MIN_HUB_VERSION, ReleaseManifest } from "../src/protocol/index.ts";
import { HubStore } from "../src/store/hub-store.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** The hub API and schema that MIN_HUB_VERSION was last checked against. */
const CHECKED = { api: "2cfc4ed44359fb6a3d61e3bc8fc928ac590862a3c4534632c1c00c6cac1d96f0", schema: 17 };

describe("MIN_HUB_VERSION", () => {
  it("was checked against this hub API and schema", () => {
    const api = createHash("sha256").update(read("schemas/hub-api.openapi.json")).digest("hex");
    expect(
      { api, schema: HubStore.SCHEMA_VERSION },
      "the hub API or schema changed: if the daemon or CLI needs the change, set MIN_HUB_VERSION to this release; then update CHECKED",
    ).toEqual(CHECKED);
  });

  it("is a release, not newer than this one", () => {
    const { version } = JSON.parse(read("package.json")) as { version: string };
    expect([-1, 0]).toContain(compareSemver(MIN_HUB_VERSION, version));
  });

  it("the manifest takes it, and drops one that does not parse", () => {
    const m = { version: "0.2.0", package: "mesh-harness-0.2.0.tgz", sha256: "a".repeat(64), hooksVersion: 3 };
    expect(ReleaseManifest.parse({ ...m, minHub: "0.1.100" }).minHub).toBe("0.1.100");
    expect(ReleaseManifest.parse({ ...m, minHub: "soon" }).minHub).toBeUndefined();
  });

  it("the daemon offers a release its hub is new enough for, also from its cache, and holds it for an older hub", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mesh-minhub-"));
    dirs.push(dir);
    const manifest = { version: "0.1.103", package: "mesh-harness-0.1.103.tgz", sha256: "a".repeat(64), hooksVersion: 3, minHub: "0.1.100" };
    const checker = (hub: string, file: string) =>
      new UpdateChecker({ base: "https://m.example/r", enabled: true, cacheFile: join(dir, file) }, "0.1.101", {
        fetch: (async (u: string | URL) => Response.json(String(u).endsWith("/healthz") ? { version: hub } : manifest)) as typeof fetch,
        now: () => 1_800_000_000_000,
        log: () => undefined,
        after: () => undefined,
        random: () => 0,
        link: () => ({ mode: "team", hubUrl: "https://hub.example" }),
      });
    const ok = checker("0.1.102", "a.json");
    await ok.check();
    expect(ok.info()).toMatchObject({ target: "0.1.103", hubVersion: "0.1.102" });
    const again = checker("0.1.102", "a.json");
    again.start();
    expect(again.info()).toMatchObject({ target: "0.1.103" });
    const old = checker("0.1.99", "b.json");
    await old.check();
    expect(old.info()).toMatchObject({ held: "hub", hubVersion: "0.1.99" });
  });
});
