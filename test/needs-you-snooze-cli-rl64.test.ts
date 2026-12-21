// RL-64 AC-14 (REQ-NYV-15): `mesh needs-you snooze <id|key> [--until <when>]` and `unsnooze`. Written from
// docs/specs/RL-64.md, Part C (CLI). The hub of the RL-22 AC-10 world; ann owns G2 (G2.fail failed; G2.stall
// stalled and asked about, so its id names two items).

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HOUR, NOW } from "./helpers/attention-kit.ts";
import { cli, statusWorld, type StatusWorld } from "./helpers/status-kit.ts";

const DAY = 24 * HOUR;
const USAGE = "usage: mesh needs-you [--team] [--snoozed] [--json]";
const p2 = (n: number) => String(n).padStart(2, "0");
const local = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
const hubCalls = (urls: string[]) => urls.filter((u) => u.includes("/v1/attention"));

let sw: StatusWorld | undefined;
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  await sw?.k.stop();
  sw = undefined;
  for (const f of cleanups.splice(0)) await f();
});

describe("RL-64 AC-14 mesh needs-you snooze and unsnooze", () => {
  it("RL-64 AC-14 resolves an id, calls the route and prints the result", async () => {
    sw = await statusWorld();
    const { k, G2, ann } = sw;
    const run = (args: string[]) => cli(ann.dir, args, { now: () => NOW });
    const fail = `${G2}.fail`;
    const r = await run(["needs-you", "snooze", fail, "--until", "4h"]);
    expect(r.err).toBe("");
    expect([r.code, r.out]).toStrictEqual([0, `${fail} snoozed until ${local(NOW + 4 * HOUR)}; mesh needs-you unsnooze ${fail} undoes it`]);
    const evs = await k.events("attention.snoozed");
    expect(evs.map((e) => e.payload)).toStrictEqual([{ key: `failed:${G2}:${fail}:-`, subject: `failed:${fail}`, until: NOW + 4 * HOUR }]);
    // An id that names two items, an unknown id.
    const two = await run(["needs-you", "snooze", `${G2}.stall`]);
    expect(two.code).toBe(2);
    const twoLines = two.err.split("\n");
    expect(twoLines[0]).toBe(`${G2}.stall names 2 items; use a key:`);
    expect(twoLines.slice(1).map((l) => l.trim()).sort()).toStrictEqual([`question:-:${G2}.stall:${sw.q1}`, `stalled:${G2}:${G2}.stall:s-stall`].sort());
    expect(await run(["needs-you", "snooze", "G99.x"])).toMatchObject({ code: 1, err: "no Needs-you item G99.x" });
    // The alias, a key and the default of one day.
    const byKey = await run(["attention", "snooze", `parked:${G2}:${G2}.park:-`]);
    expect([byKey.code, byKey.out]).toStrictEqual([0, `parked:${G2}:${G2}.park:- snoozed until ${local(NOW + DAY)}; mesh needs-you unsnooze parked:${G2}:${G2}.park:- undoes it`]);
    // A hub refusal prints the hub's error.
    const refused = await run(["needs-you", "snooze", `ready-unclaimed:${G2}:${G2}.impl:-`]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("that you may snooze");
    // Unsnooze: the snoozed item still resolves by its id.
    const back = await run(["needs-you", "unsnooze", fail]);
    expect([back.code, back.out, back.err]).toStrictEqual([0, `${fail} is back in Needs you`, ""]);
    expect(await k.events("attention.unsnoozed")).toHaveLength(1);
  });

  it("RL-64 AC-14 a bad --until exits 2 and calls no hub", async () => {
    sw = await statusWorld();
    const { G2, ann } = sw;
    for (const when of ["31d", "soon", "0m", "2020-01-01T00:00:00Z", ""]) {
      const r = await cli(ann.dir, ["needs-you", "snooze", `${G2}.fail`, "--until", when], { now: () => NOW });
      expect(r.code, when).toBe(2);
      expect(r.err.split("\n")[0], when).toBe(USAGE);
      expect(hubCalls(r.urls), when).toStrictEqual([]);
    }
    const iso = new Date(NOW + 2 * DAY).toISOString();
    const ok = await cli(ann.dir, ["needs-you", "snooze", `${G2}.fail`, "--until", iso], { now: () => NOW });
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toContain(`snoozed until ${local(NOW + 2 * DAY)}`);
  });

  it("RL-64 AC-14 a hub without attention-snooze: the older-hub line", async () => {
    const item = { kind: "failed", text: "G1.build failed: x", goal: "G1", step: "G1.build", at: NOW - HOUR, key: "failed:G1:G1.build:-" };
    const posts: string[] = [];
    const server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        if (req.method === "POST") posts.push(req.url ?? "");
        const body = req.method === "GET" && req.url?.startsWith("/v1/attention") ? { attention: [item] } : { error: "not found" };
        res.writeHead(req.method === "GET" ? 200 : 404, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    cleanups.push(() => new Promise<void>((done) => server.close(() => done())));
    const dir = mkdtempSync(join(tmpdir(), "mesh-rl64-old-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, "credentials.json"), JSON.stringify({ hub: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: "t", user: { id: "ann", name: "ann", roles: ["member"] } }));
    for (const verb of ["snooze", "unsnooze"]) {
      const r = await cli(dir, ["needs-you", verb, "G1.build"], { now: () => NOW });
      expect([r.code, r.err], verb).toStrictEqual([1, "the hub is older than this command (no attention-snooze); upgrade the hub"]);
    }
    expect(posts).toStrictEqual(["/v1/attention/snooze", "/v1/attention/unsnooze"]);
  });
});
