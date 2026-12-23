// RL-67 REQ-DP-1: `mesh setup --aide-roots` with the RL-45 CLI kit, and what counts as a root.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AideConfig, aideConfigReason, aideRoots } from "../src/protocol/index.ts";
import { mesh } from "./helpers/aide-session-kit.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const x of dirs.splice(0)) rmSync(x, { recursive: true, force: true });
});
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const runner = async (cmd: string, args: readonly string[]) => (args[0] === "--version" && cmd === "claude" ? ok("2.1.349 (Claude Code)\n") : ok());

describe("RL-67 REQ-DP-1 aide.roots", { timeout: 60_000 }, () => {
  it("mesh setup --aide-roots writes only roots; an empty value removes it; a missing folder writes nothing", async () => {
    const root = mkdtempSync(join(tmpdir(), "mesh-rl67-setup-"));
    dirs.push(root);
    const [a, b] = [join(root, "src"), join(root, "work")];
    mkdirSync(a);
    mkdirSync(b);
    expect((await mesh(undefined, ["setup", "--port", "31995"], { root, runner })).code).toBe(0);
    const file = join(root, "daemon.json");
    const read = () => JSON.parse(readFileSync(file, "utf8"));
    const roots0 = read().workspaceRoots;
    writeFileSync(file, JSON.stringify({ ...read(), aide: { enabled: false, model: "m1", later: 1 } }));
    const r = await mesh(undefined, ["setup", "--aide-roots", `${a},${b}`], { root, runner });
    expect(r.code, r.err).toBe(0);
    expect(read().aide).toStrictEqual({ enabled: false, model: "m1", later: 1, roots: [a, b] });
    // AC-9: what headless runs read did not change.
    expect(read().workspaceRoots).toStrictEqual(roots0);
    expect(r.out).toContain(`N opens at ${a}`);
    const bad = await mesh(undefined, ["setup", "--aide-roots", join(root, "nope")], { root, runner });
    expect(bad.code).toBe(1);
    expect(bad.err).toContain("does not exist");
    expect(read().aide.roots).toStrictEqual([a, b]);
    expect((await mesh(undefined, ["setup", "--aide-roots", ""], { root, runner })).code).toBe(0);
    expect(read().aide).toStrictEqual({ enabled: false, model: "m1", later: 1 });
  });

  it("a malformed list counts as absent and leaves the aide key valid", () => {
    for (const roots of ["x", ["rel"], [1], Array.from({ length: 17 }, () => "/a")]) {
      expect(aideConfigReason({ enabled: true, roots })).toBeUndefined();
      expect(AideConfig.parse({ enabled: true, roots }).roots).toBeUndefined();
      expect(aideRoots({ roots })).toEqual([]);
    }
    expect(aideRoots({ roots: ["/a", "~/b"] })).toEqual(["/a", "~/b"]);
    expect(aideRoots(undefined)).toEqual([]);
  });
});
