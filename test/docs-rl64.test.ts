// RL-64 AC-19 (REQ-NYV-20): the guide and the README name the list "Needs you" and show `mesh needs-you`, the
// snooze verbs, `--snoozed`, the snooze routes, `dashboard_url` and the release line. Written from
// docs/specs/RL-64.md, Part E.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const GUIDE = readdirSync(join(ROOT, "docs/guide"))
  .filter((f) => f.endsWith(".md"))
  .map((f) => `docs/guide/${f}`);
const DOCS = [...GUIDE, "README.md"];

describe("RL-64 AC-19 the docs say Needs you", () => {
  it("test_AC19_no_old_names", () => {
    for (const f of DOCS) {
      const text = read(f);
      for (const bad of [/FOR YOU/, /For you/, /\bAttention\b/, /Needs attention/i, /Team attention/, /bell, for you\b/]) {
        const line = text.split("\n").find((l) => bad.test(l));
        expect(line, `${f}: ${String(bad)}`).toBeUndefined();
      }
    }
  });

  it("test_AC19_the_command_and_its_alias", () => {
    const all = DOCS.map(read).join("\n");
    expect(all).toContain("mesh needs-you");
    expect(all.match(/mesh attention\b/g) ?? []).toHaveLength(1);
    expect(read("docs/guide/status.md")).toMatch(/mesh attention\b.*alias|alias.*mesh attention\b/);
    const howto = read("docs/guide/howto.md");
    for (const w of ["NEEDS YOU · DECIDE", "NEEDS YOU · SESSIONS"]) expect(howto, w).toContain(w);
  });

  it("test_AC19_snooze_routes_config_release", () => {
    const status = read("docs/guide/status.md");
    for (const w of ["mesh needs-you snooze", "mesh needs-you unsnooze", "--snoozed", "--until", "30 days", "attention-snooze"]) expect(status, w).toContain(w);
    const auth = read("docs/guide/auth.md");
    for (const w of ["`POST /v1/attention/snooze`", "`POST /v1/attention/unsnooze`"]) expect(auth, w).toContain(w);
    expect(auth).toMatch(/`goals:decide`[^\n]*`POST \/v1\/attention\/snooze`|`POST \/v1\/attention\/snooze`[^\n]*`goals:decide`/);
    const install = read("docs/guide/install.md");
    for (const w of ["dashboard_url", "MESH_HUB_DASHBOARD_URL"]) expect(install, w).toContain(w);
    const release = read("docs/guide/operations.md")
      .split("\n")
      .find((l) => l.includes("RL-64"));
    expect(release, "release line").toBeDefined();
    for (const w of ["attention-snooze", "upgrade the hub first", "schema 17", "dashboard_url", "snoozed items come back"]) expect(release, w).toContain(w);
  });
});
