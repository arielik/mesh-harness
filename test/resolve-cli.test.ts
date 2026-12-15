// RL-40 CLI against a World hub: `mesh items resolve` (AC-5). Written from docs/specs/RL-40.md.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { acc, fF, IF, LIN, Sk } from "./helpers/sink-kit.ts";

let k: Sk | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await k?.stop();
  k = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("RL-40 AC-5 mesh items resolve", { timeout: 120_000 }, () => {
  it("prints the result, already resolved, and refuses a bad --evidence before calling the hub", async () => {
    const s = (k = await Sk.start());
    const G1 = await s.run();
    await s.raise(G1, [IF]);
    await s.file(G1, [acc(fF)]);
    const d = mkdtempSync(join(tmpdir(), "mesh-rl40-cli-"));
    dirs.push(d);
    const cli = (args: string[]) => s.r.cli(s.ann, ["items", "resolve", ...args], { cwd: d });
    const calls = (r: { requests: string[] }) => r.requests.filter((x) => x.includes("/items/resolve"));
    for (const args of [[LIN(), fF], [LIN(), fF, "--evidence", "  "], [LIN(), fF, "--evidence", "x".repeat(501)], [LIN(), "--evidence", "e"]]) {
      const res = await cli(args);
      expect(res.code, args.join(" ")).toBe(2);
      expect(res.err.trim()).not.toBe("");
      expect(calls(res)).toStrictEqual([]);
    }
    const ok = await cli([G1.audit, fF, "--evidence", "row ROVS-354 closed in CHANGELOG"]);
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out.trim()).toBe(`resolved ${fF} "T-F"; closed 1 finding steps; noted 0 held steps`);
    expect((await s.item(fF)).state).toBe("resolved");
    const again = await cli([LIN(), fF, "--evidence", "again", "--json"]);
    expect(again.code, again.err).toBe(0);
    expect(JSON.parse(again.out)).toMatchObject({ fp: fF, changed: false });
    const twice = await cli([LIN(), fF, "--evidence", "again"]);
    expect(twice.out.trim()).toBe("already resolved");
  });
});
