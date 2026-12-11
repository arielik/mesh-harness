// RL-33 AC-19 (REQ-UPD-23), the real output path: `mesh upgrade | head -1`. A real child process
// runs the upgrade engine with the CLI's own pipe guard (exitQuietlyOnClosedPipe, as src/main.ts
// installs it) and its stdout going to a pipe whose reader closes while a slow fake npm runs. The
// upgrade must run to its end: package replaced, restart requested, lock removed. Everything is in a
// temp folder: a fake npm (tar), a fake daemon client inside the child, no network.
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { tempDirs } from "./helpers/release-kit.ts";

const SRC = join(import.meta.dirname, "..", "src");
const { tmp, cleanup } = tempDirs("mesh-rl33-closed-out-");
afterAll(cleanup);

const CHILD = `
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { exitQuietlyOnClosedPipe } from ${JSON.stringify(pathToFileURL(join(SRC, "cli", "pipes.ts")).href)};
import { install, processSpawn } from ${JSON.stringify(pathToFileURL(join(SRC, "cli", "upgrade.ts")).href)};
import { stdio } from ${JSON.stringify(pathToFileURL(join(SRC, "cli", "context.ts")).href)};
import { resolvePaths } from ${JSON.stringify(pathToFileURL(join(SRC, "protocol", "index.ts")).href)};
exitQuietlyOnClosedPipe(process);
const [home, node, mesh, pkgFile] = process.argv.slice(2);
const env = { HOME: home, PATH: "/usr/bin:/bin", MESH_CONFIG_DIR: join(home, "config"), MESH_STATE_DIR: join(home, "state") };
const pkgJson = join(home, "prefix", "lib", "node_modules", "mesh-harness", "package.json");
const onDisk = () => JSON.parse(readFileSync(pkgJson, "utf8")).version;
let restarted = false;
const client = {
  status: async () => ({ hub: "solo", outbox: 0, host: "h", mode: "solo", pid: 4242, node: process.version, version: restarted ? onDisk() : "1.0.0", bootId: restarted ? "b2" : "b1" }),
  restart: async () => { restarted = true; writeFileSync(join(home, "restart-requested"), ""); return { restarting: true, pid: 4242 }; },
  runs: async () => [],
  updateCheck: async () => ({ checkedAt: Date.now() }),
};
const r = await install({ packageFile: pkgFile, noSetup: true }, {
  fetch: globalThis.fetch, spawn: processSpawn, now: Date.now, sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
  io: stdio, env, paths: resolvePaths(env, home), self: [node, mesh], version: "1.0.0", client, alive: () => true,
});
writeFileSync(join(home, "result.json"), JSON.stringify(r));
process.exitCode = r.code;
`;

/** A package tarball as npm packs it: package/package.json and package/dist/main.mjs (prints its version). */
function tarball(dir: string, version: string): string {
  const p = join(dir, `pkg-${version}`, "package");
  mkdirSync(join(p, "dist"), { recursive: true });
  writeFileSync(join(p, "package.json"), JSON.stringify({ name: "mesh-harness", version }));
  writeFileSync(join(p, "dist", "main.mjs"), 'import { readFileSync } from "node:fs";\nconsole.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);\n');
  const file = join(dir, `mesh-harness-${version}.tgz`);
  execFileSync("tar", ["-czf", file, "-C", join(dir, `pkg-${version}`), "package"]);
  return file;
}

const uid = process.getuid?.() ?? -1;

describe.skipIf(uid === 0)("RL-33 AC-19 a closed stdout does not stop the upgrade", { timeout: 60_000 }, () => {
  it("test_AC19_closed_stdout_pipe_upgrade_completes", async () => {
    const home = tmp();
    const prefix = join(home, "prefix");
    const pkgDir = join(prefix, "lib", "node_modules", "mesh-harness");
    mkdirSync(join(prefix, "bin"), { recursive: true });
    mkdirSync(pkgDir, { recursive: true });
    execFileSync("tar", ["-xzf", tarball(home, "1.0.0"), "-C", pkgDir, "--strip-components=1"]);
    symlinkSync("../lib/node_modules/mesh-harness/dist/main.mjs", join(prefix, "bin", "mesh"));
    const next = tarball(home, "1.1.0");
    // Node, and next to it a slow npm that unpacks the tarball into the prefix.
    const nodeDir = join(home, "node", "bin");
    mkdirSync(nodeDir, { recursive: true });
    symlinkSync(process.execPath, join(nodeDir, "node"));
    const npm = join(nodeDir, "npm");
    writeFileSync(npm, `#!/bin/sh\nfor a; do tgz="$a"; done\nsleep 1\nrm -rf "${pkgDir}"\nmkdir -p "${pkgDir}"\ntar -xzf "$tgz" -C "${pkgDir}" --strip-components=1\n`);
    chmodSync(npm, 0o755);
    mkdirSync(join(home, "config"), { recursive: true });
    mkdirSync(join(home, "state"), { recursive: true });
    const script = join(home, "child.mjs");
    writeFileSync(script, CHILD);

    const child = spawn(process.execPath, [script, home, join(nodeDir, "node"), join(prefix, "bin", "mesh"), next], { stdio: ["ignore", "pipe", "pipe"] });
    let first = "";
    let err = "";
    // The reader takes the first line and goes away (`| head -1`), while npm still runs.
    child.stdout.once("data", (d: Buffer) => {
      first = d.toString();
      child.stdout.destroy();
    });
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    const code = await new Promise<number | null>((r) => child.on("close", (c) => r(c)));

    expect(first).toContain("Upgrading mesh 1.0.0 → 1.1.0");
    expect(existsSync(join(home, "result.json")), err).toBe(true);
    expect(JSON.parse(readFileSync(join(home, "result.json"), "utf8"))).toMatchObject({ code: 0, from: "1.0.0", to: "1.1.0", installed: true, restarted: true });
    expect(code).toBe(0);
    expect(existsSync(join(home, "restart-requested"))).toBe(true);
    expect(JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")).version).toBe("1.1.0");
    expect(existsSync(join(home, "state", "upgrade.lock"))).toBe(false);
    expect(err).not.toMatch(/EPIPE|Error/);
  });
});
