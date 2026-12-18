// RL-33 step 6: `mesh setup --update-check`, and the update lines of `mesh status` and `mesh doctor`
// (AC-15). The daemon is a loopback fake that answers /local/status and /local/health.

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RunResult, Runner } from "../src/claude/index.ts";
import type { DaemonStatus } from "../src/cli/client.ts";
import { meshCommands, type CliEnv } from "../src/cli/mesh-commands.ts";
import { resolvePaths } from "../src/protocol/index.ts";

const dirs: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise((r) => s.close(r));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });
const runner: Runner = async (cmd, args) => (cmd === "claude" && args[0] === "--version" ? ok("2.1.330 (Claude Code)\n") : ok());

function env(version = "0.1.51") {
  const root = mkdtempSync(join(tmpdir(), "mesh-upgrade-cli-"));
  dirs.push(root);
  const w = join(root, "w");
  mkdirSync(w);
  const out: string[] = [];
  const err: string[] = [];
  const paths = resolvePaths({ MESH_CONFIG_DIR: join(w, "cfg"), MESH_STATE_DIR: join(w, "state"), CLAUDE_CONFIG_DIR: join(w, "claude") }, w);
  const c: CliEnv = { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, paths, env: {}, cwd: w, self: ["mesh"], version, runner };
  const cmd = (name: string) => meshCommands(c).find((x) => x.name === name) as { run(a: string[]): Promise<number> };
  return { c, out, err, cmd, paths };
}

/** A fake daemon on a free loopback port answering with `status`. */
async function fakeDaemon(status: Partial<DaemonStatus>): Promise<number> {
  const srv = createServer((req, res) => {
    const body = req.url === "/local/health" ? { ok: true, port: 0, sessions: 0 } : req.url === "/local/status" ? { hub: "ok", mode: "none", outbox: 0, host: "h", ...status } : undefined;
    res.writeHead(body ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(body ?? { error: "not found" }));
  });
  servers.push(srv);
  return new Promise((done) => srv.listen(0, "127.0.0.1", () => done((srv.address() as { port: number }).port)));
}

const UPDATE = { current: "0.1.51", latest: "0.1.52", target: "0.1.52", checkedAt: 1, base: "https://releases.invalid" };

describe("RL-33 setup, status and doctor", () => {
  it("test_AC15_setup_update_check", async () => {
    const t = env();
    expect(await t.cmd("setup").run(["--port", "31999"])).toBe(0);
    expect(JSON.parse(readFileSync(t.paths.daemonConfig, "utf8")).updateCheck).toBe(true);
    expect(await t.cmd("setup").run(["--update-check", "off"])).toBe(0);
    expect(JSON.parse(readFileSync(t.paths.daemonConfig, "utf8")).updateCheck).toBe(false);
    expect(t.out.join("\n")).toContain("Update checks are off");
    expect(await t.cmd("setup").run(["--update-check", "on"])).toBe(0);
    expect(JSON.parse(readFileSync(t.paths.daemonConfig, "utf8")).updateCheck).toBe(true);
    expect(t.out.join("\n")).toContain("Update checks are on");
    expect(await t.cmd("setup").run(["--update-check", "maybe"])).toBe(2);
    expect(t.err).toEqual(["--update-check must be on or off"]);
  });

  it("test_AC15_status_lines", async () => {
    const t = env();
    const port = await fakeDaemon({ version: "0.1.51", update: UPDATE });
    expect(await t.cmd("setup").run(["--port", String(port), "--update-check", "off"])).toBe(0);
    t.out.length = 0;
    expect(await t.cmd("status").run([])).toBe(0);
    expect(t.out).toContain("update: mesh 0.1.52 is available; run: mesh upgrade");
    expect(t.out).toContain("update checks: off (mesh setup --update-check on)");

    // Held for the hub; checks on: no "off" line.
    const h = env();
    const hp = await fakeDaemon({ version: "0.1.51", mode: "team", update: { current: "0.1.51", latest: "0.1.52", held: "hub", hubVersion: "0.1.50", checkedAt: 1, base: UPDATE.base } });
    await h.cmd("setup").run(["--port", String(hp)]);
    h.out.length = 0;
    await h.cmd("status").run([]);
    expect(h.out).toContain("update: mesh 0.1.52 waits for your hub (0.1.50) to be upgraded");
    expect(h.out.some((l) => l.startsWith("update checks:"))).toBe(false);

    // Nothing known (or this mesh is already newer): no update line.
    const n = env("0.1.52");
    const np = await fakeDaemon({ version: "0.1.51", update: UPDATE });
    await n.cmd("setup").run(["--port", String(np)]);
    n.out.length = 0;
    await n.cmd("status").run([]);
    expect(n.out.some((l) => l.startsWith("update"))).toBe(false);

    // Off in the daemon's environment (MESH_UPDATE_CHECK=off): the daemon's reason is printed.
    const e = env();
    const ep = await fakeDaemon({ version: "0.1.51", updateOff: "env" });
    await e.cmd("setup").run(["--port", String(ep)]);
    e.out.length = 0;
    await e.cmd("status").run([]);
    expect(e.out).toContain("update checks: off (MESH_UPDATE_CHECK=off in the daemon's environment)");
  });

  it("test_AC15_doctor_lines", async () => {
    const t = env();
    const port = await fakeDaemon({ version: "0.1.51", update: UPDATE });
    await t.cmd("setup").run(["--port", String(port)]);
    t.out.length = 0;
    await t.cmd("doctor").run([]);
    expect(t.out).toContain("! mesh 0.1.52 is available (this is 0.1.51); run: mesh upgrade");
    expect(t.out.some((l) => l.includes("the daemon runs"))).toBe(false);

    // A daemon behind this mesh.
    const b = env("0.1.52");
    const bp = await fakeDaemon({ version: "0.1.51", update: UPDATE });
    await b.cmd("setup").run(["--port", String(bp)]);
    b.out.length = 0;
    await b.cmd("doctor").run([]);
    expect(b.out).toContain("! the daemon runs 0.1.51, this mesh is 0.1.52; restart it (mesh upgrade does)");
    expect(b.out.some((l) => l.includes("is available"))).toBe(false);

    // A daemon older than 0.1.51 (no version in its status).
    const o = env();
    const op = await fakeDaemon({});
    await o.cmd("setup").run(["--port", String(op)]);
    o.out.length = 0;
    await o.cmd("doctor").run([]);
    expect(o.out).toContain("! the daemon is older than 0.1.51; restart it with: mesh upgrade --restart");
  });

  it("test_AC15_help", async () => {
    const t = env();
    const up = meshCommands(t.c).find((x) => x.name === "upgrade");
    expect(up?.help).toMatch(/^usage: mesh upgrade \[--check\] \[--json\] \[--restart\] \[--package FILE\] \[--force\] \[--no-setup\] \[--no-restart\]/);
    const setup = meshCommands(t.c).find((x) => x.name === "setup");
    expect(setup?.help).toContain("[--update-check on|off]");
    // The aide flags are in the help (docs-standalone-team-r1 m6).
    for (const f of ["[--aide on|off]", "[--aide-dir DIR]", "[--aide-model M]", "[--aide-digest off|on|N]", "[--aide-scope person|machine]"]) expect(setup?.help).toContain(f);
  });
});
