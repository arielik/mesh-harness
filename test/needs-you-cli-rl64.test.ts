// RL-64 AC-3 to AC-5 (REQ-NYV-4 to REQ-NYV-6): `mesh needs-you`, with `mesh attention` as its alias, and the
// "Needs you" wording of the plain output. Written from docs/specs/RL-64.md, Part B.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { dispatch } from "../src/cli/commands.ts";
import type { CliEnv } from "../src/cli/context.ts";
import { LEAN_COMMANDS, runLean } from "../src/cli/lean-commands.ts";
import { meshCommands } from "../src/cli/mesh-commands.ts";
import { renderView } from "../src/core/aide-views.ts";
import { resolvePaths } from "../src/protocol/index.ts";
import { HOUR, NOW } from "./helpers/attention-kit.ts";
import { cli, statusWorld, type StatusWorld } from "./helpers/status-kit.ts";

const KEY = "k".repeat(32);
const SUMMARY = "Needs you: what waits on you (--team: on the team, admins; --snoozed: with the snoozed items)";

const json = (res: ServerResponse, status: number, body: unknown) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
};

let close: (() => Promise<void>) | undefined;
let sw: StatusWorld | undefined;
const roots: string[] = [];
afterEach(async () => {
  await close?.();
  close = undefined;
  await sw?.k.stop();
  sw = undefined;
});
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** A fake daemon that answers every read of the attention view with `reply(url)`. */
async function daemon(reply: (url: URL) => unknown): Promise<{ port: number; calls: string[] }> {
  const calls: string[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    req.resume();
    req.on("end", () => {
      calls.push(req.url ?? "");
      const url = new URL(req.url ?? "", "http://x");
      if (!url.pathname.startsWith("/local/read/attention")) return json(res, 404, { error: "no route" });
      json(res, 200, reply(url));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  close = () =>
    new Promise<void>((done) => {
      server.closeAllConnections();
      server.close(() => done());
    });
  return { port: (server.address() as AddressInfo).port, calls };
}

function machine(port: number) {
  const root = mkdtempSync(join(tmpdir(), "mesh-rl64-"));
  roots.push(root);
  const p = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "st") }, root);
  mkdirSync(p.configDir, { recursive: true });
  writeFileSync(p.daemonConfig, JSON.stringify({ port, key: KEY }));
  return () => {
    const out: string[] = [];
    const err: string[] = [];
    const c: CliEnv = { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, paths: p, env: { HOME: root }, cwd: root, self: ["node", "mesh"], version: "0.0.0", daemonReadTimeoutMs: 2_000 };
    return { c, out, err };
  };
}

async function run(make: ReturnType<typeof machine>, argv: string[], leanFirst: boolean): Promise<{ code: number; out: string[]; err: string[] }> {
  const t = make();
  let code: number | undefined;
  if (leanFirst) code = await runLean(argv[0] as string, argv.slice(1), t.c);
  code ??= await dispatch(argv, meshCommands(t.c), "0.0.0", (s) => t.out.push(s));
  return { code, out: t.out, err: t.err };
}

describe("RL-64 Part B mesh needs-you", () => {
  it("RL-64 AC-3 mesh needs-you prints what mesh attention prints, lean path included", async () => {
    const d = await daemon((url) => ({ view: "attention", at: NOW, offline: false, text: `text team=${url.searchParams.get("team")}`, json: { attention: [] }, authored: [] }));
    const make = machine(d.port);
    expect(LEAN_COMMANDS).toEqual(expect.arrayContaining(["needs-you", "attention"]));
    for (const flags of [[], ["--json"], ["--team"]]) {
      for (const leanFirst of [true, false]) {
        const a = await run(make, ["attention", ...flags], leanFirst);
        const b = await run(make, ["needs-you", ...flags], leanFirst);
        expect(b, `${flags.join(" ")} lean ${leanFirst}`).toStrictEqual(a);
        expect(b.code).toBe(0);
      }
    }
    expect(new Set(d.calls.map((u) => u.replace(/\?.*/, "")))).toStrictEqual(new Set(["/local/read/attention"]));
    // An offline hub: the same text and exit code 1 both ways.
    await close?.();
    const off = await daemon(() => ({ view: "attention", at: NOW, offline: true, text: "the hub is offline: down", authored: [] }));
    const make2 = machine(off.port);
    const a = await run(make2, ["attention"], true);
    expect(await run(make2, ["needs-you"], true)).toStrictEqual(a);
    expect(a.code).toBe(1);
  });

  it("RL-64 AC-4 mesh help lists mesh needs-you with its alias and no attention line", async () => {
    const make = machine(1);
    const help = await run(make, ["help"], false);
    const lines = help.out.join("\n").split("\n");
    const ny = lines.filter((l) => /^\s+needs-you\s/.test(l));
    expect(ny).toHaveLength(1);
    expect(ny[0]).toContain(SUMMARY);
    expect(ny[0]).toContain("mesh attention");
    expect(lines.filter((l) => /^\s+attention\s/.test(l))).toHaveLength(0);
    const own = (await run(make, ["needs-you", "--help"], false)).out.join("\n");
    expect(own).toContain("mesh needs-you");
    expect(own).toContain("mesh attention");
  });

  it("RL-64 AC-5 the more line, the snoozed line and the snoozed item lines", () => {
    const items = Array.from({ length: 25 }, (_, i) => ({ kind: "failed", text: `s${i} failed`, goal: "G1", step: `G1.s${i}`, at: NOW - i * 1000, key: `failed:G1:G1.s${i}:-` }));
    const ctx = { now: NOW, limit: 20 };
    expect(renderView("attention", { attention: items }, ctx).text.split("\n").at(-1)).toBe("… 5 more: mesh needs-you --json");
    expect(renderView("attention", { attention: items.slice(0, 3), snoozed: 2 }, ctx).text.split("\n").at(-1)).toBe("2 snoozed: mesh needs-you --snoozed");
    expect(renderView("attention", { attention: [], snoozed: 2 }, ctx).text).toBe("Nothing needs you.\n2 snoozed: mesh needs-you --snoozed");
    expect(renderView("attention", { attention: [] }, ctx).text).toBe("Nothing needs you.");
    const until = NOW + 4 * HOUR;
    const d = new Date(until);
    const p = (n: number) => String(n).padStart(2, "0");
    const local = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    const text = renderView("attention", { attention: [{ ...items[0], snoozedUntil: until, snoozedBy: "ann" }, items[1]] }, { ...ctx, snoozed: true }).text;
    const shown = text.split("\n").filter((l) => /G1\.s[01]\s/.test(l));
    expect(shown[0]?.endsWith(` · snoozed until ${local} by @ann`), shown[0]).toBe(true);
    expect(shown[1]).not.toContain("snoozed");
  });

  it("RL-64 AC-5 through the daemon: the snoozed count, and --snoozed lists the item", async () => {
    sw = await statusWorld();
    const { k, G2, ann } = sw;
    const key = `failed:${G2}:${G2}.fail:-`;
    expect((await k.call("ann", "POST", "/v1/attention/snooze", { key, until: NOW + HOUR })).status).toBe(200);
    const plain = await cli(ann.dir, ["needs-you"]);
    expect(plain.code, plain.err).toBe(0);
    expect(plain.out).not.toMatch(new RegExp(`${G2}\\.fail\\s`));
    expect(plain.out.split("\n").at(-1)).toBe("1 snoozed: mesh needs-you --snoozed");
    const all = await cli(ann.dir, ["needs-you", "--snoozed"]);
    expect(all.code, all.err).toBe(0);
    const line = all.out.split("\n").find((l) => l.includes(`${G2}.fail `));
    expect(line).toMatch(/ · snoozed until \d{4}-\d\d-\d\d \d\d:\d\d by @ann$/);
    expect(all.out).not.toContain("snoozed: mesh needs-you");
  });
});
