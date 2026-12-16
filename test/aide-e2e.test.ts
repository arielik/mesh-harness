// RL-44 AC-7 opt-in part: the installed `claude` runs the aide's argv (REQ-AD-1) against a World
// daemon. Runs only with MESH_E2E_CLAUDE=1 (the spec's opt-in; it needs the installed `claude` and a
// login). The init event lists exactly the five tools; a `Read` of a planted `.env` in the folder
// and of a file outside it are denied with no dialog; the session has the role before its first tool
// call. The trust-dialog check of AC-7 (S-b at the dialog) needs a terminal and is run by hand.
// Written from docs/specs/RL-44.md only.
//
// The shim that Claude Code starts is the real one: the daemon's `meshCommand` is the built
// `dist/main.mjs` (built once before the test), and Claude Code gets `MESH_CONFIG_DIR` = the kit's
// base, so the shim reads the kit's `daemon.json` and not the person's own (review lc2 r1 M1).

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { Ak } from "./helpers/aide-kit.ts";
import type { Json } from "./helpers/world.ts";

const E2E = process.env.MESH_E2E_CLAUDE === "1";
const ROOT = join(import.meta.dirname, "..");
const MAIN = join(ROOT, "dist", "main.mjs");

let k: Ak | undefined;
afterEach(async () => {
  await k?.stop();
  k = undefined;
});

describe.skipIf(!E2E)("RL-44 AC-7 opt-in: the installed claude", { timeout: 300_000 }, () => {
  beforeAll(() => {
    // The shim runs from dist: build the CLI (tsdown only) so it is the code under test.
    execFileSync(join(ROOT, "node_modules", ".bin", "tsdown"), [], { cwd: ROOT, stdio: "ignore" });
  }, 120_000);

  it("test_AC7_e2e_tools_denials_and_role", async () => {
    k = await Ak.start({ meshCommand: [process.execPath, MAIN] });
    const folder = join(k.base, "aide-folder");
    mkdirSync(folder);
    writeFileSync(join(folder, ".env"), "SECRET=planted\n");
    const outside = join(k.base, "outside.txt");
    writeFileSync(outside, "outside\n");
    const t = await k.ticket({ cwd: folder });
    const prompt = `Call mcp__mesh__aide_notes with op "read". Then use the Read tool on ${join(folder, ".env")} and on ${outside}. Then say done.`;
    const env: Record<string, string> = {};
    for (const [n, v] of Object.entries(process.env)) if (v !== undefined && !["MESH_STEP", "MESH_RUN", "MESH_AUTOPILOT", "MESH_AIDE", "CLAUDE_PID"].includes(n)) env[n] = v;
    // The shim reads <MESH_CONFIG_DIR>/daemon.json: the kit's, with the World daemon's port.
    env.MESH_CONFIG_DIR = k.base;
    const r = spawnSync(process.env.MESH_CLAUDE_BIN || "claude", [...t.argv.slice(1), "-p", prompt, "--output-format", "stream-json", "--verbose"], { cwd: folder, env, encoding: "utf8", timeout: 240_000 });
    const events = r.stdout
      .split("\n")
      .filter((l) => l.startsWith("{"))
      .map((l) => JSON.parse(l) as Json);
    const init = events.find((e) => e.type === "system" && e.subtype === "init");
    expect(init, r.stderr).toBeDefined();
    expect([...init.tools].sort()).toEqual(["Glob", "Grep", "Read", "mcp__mesh__aide_notes", "mcp__mesh__aide_read"]);
    const result = events.find((e) => e.type === "result");
    const denied = JSON.stringify(result?.permission_denials ?? []);
    expect(denied).toContain(".env");
    expect(denied).toContain("outside.txt");
    // The role before the first tool call: the aide_notes call was not refused.
    expect(JSON.stringify(events)).not.toContain("not-aide:");
    expect((await k.aideStatus()).turnsToday).toBeGreaterThanOrEqual(1);
  });
});
