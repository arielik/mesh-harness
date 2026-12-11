// RL-33 AC-17 (REQ-UPD-21): the docs describe the update notice, Ctrl+R, mesh upgrade, the hub gate,
// the opt-out (MESH_UPDATE_CHECK, setup --update-check) and what the check sends, KillMode and the
// in-place restart; the manifest schema is published and the new MESH_* names are reserved.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MESH_ENV_RESERVED } from "../src/core/profiles.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const section = (text: string, heading: string) => {
  const start = text.indexOf(`## ${heading}`);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const next = text.indexOf("\n## ", start + 3);
  return text.slice(start, next === -1 ? undefined : next);
};

describe("RL-33 AC-17 docs", () => {
  it("test_AC17_docs", () => {
    const install = read("docs/guide/install.md");
    for (const w of [
      "▲ mesh 0.1.52 is available (this is 0.1.51) · Ctrl+R upgrades and restarts mesh",
      "**Ctrl+R**",
      "**`mesh upgrade`**",
      "`mesh upgrade --check`",
      "`mesh upgrade --restart`",
      "`--package FILE`",
      "3 this install does not upgrade itself",
      "this window runs 0.1.51, mesh is 0.1.52 · Ctrl+R reloads it",
      "it waits for your hub (0.1.52) to be upgraded",
      "**Upgrade the hub first.**",
      "`mesh upgrade --force`",
      "`NO_COLOR`",
      "**Update checks.**",
      "every 6 hours",
      "`User-Agent: mesh-harness/<version>`",
      "no machine id, no user, no hub address",
      "`mesh setup --update-check off`",
      "`MESH_UPDATE_CHECK=off`",
      "`MESH_RELEASE_URL`",
      "`SHA256SUMS`",
      "`--ignore-scripts`",
      "It does not prove who made the release",
      "A mirror is trusted like the code it serves",
      "`schemas/release-manifest.json`",
      "runs `mesh upgrade --restart`",
    ]) expect(install, w).toContain(w);
    // the only default URL is the repository's own releases
    expect(install).toContain("https://github.com/arielik/mesh-harness/releases/latest/download/");

    const ops = read("docs/guide/operations.md");
    const up = section(ops, "Upgrading to 0.1.51");
    for (const w of ["0.1.51 (RL-33) adds the update notice", "`mesh-harness.json`", "`mesh setup --update-check off`", "`MESH_UPDATE_CHECK=off`", "No migration, no hub change.", "upgrade the hub first", "**`mesh upgrade`**", "The hub gate keeps this order", "`mesh upgrade --force` skips the gate"]) expect(up, w).toContain(w);
    expect(ops).not.toContain("## Upgrading to 0.1.49");
    const runners = section(ops, "Runner machines");
    for (const w of ["restart the daemon in place", "`systemctl --user restart mesh.service` on a unit written before 0.1.51", "`KillMode=process`", "`mesh up --install` writes the unit again"]) expect(runners, w).toContain(w);
    const rel = section(ops, "Releasing mesh");
    for (const w of ["`mesh-harness.json`", "`SHA256SUMS`"]) expect(rel, w).toContain(w);
    expect(read("docs/guide/scheduled-reviews.md")).not.toContain("#upgrading-to-0149");

    const howto = section(read("docs/guide/howto.md"), "2. See and steer your sessions");
    for (const w of ["Ctrl+R upgrades and restarts mesh", "⏎ upgrade · Esc cancel", "Ctrl+R reloads it", "waits for your hub", "upgrade the hub first", "`mesh setup --update-check off`", "`MESH_UPDATE_CHECK=off`", "mesh upgrade --check", "mesh upgrade --restart"]) expect(howto, w).toContain(w);

    const readme = read("README.md");
    for (const w of ["**Updates** (0.1.51 and later)", "Ctrl+R upgrades and restarts mesh", "`mesh upgrade`", "upgrade the hub first", "`MESH_UPDATE_CHECK=off`", "`mesh setup --update-check off`"]) expect(readme, w).toContain(w);

    expect(existsSync(join(ROOT, "schemas/release-manifest.json"))).toBe(true);
    for (const n of ["MESH_UPDATE_CHECK", "MESH_RELEASE_URL", "MESH_UPGRADED_FROM"]) expect(MESH_ENV_RESERVED, n).toContain(n);
  });
});
