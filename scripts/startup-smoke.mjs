#!/usr/bin/env node
// RL-58 WP2: checks on the built package (run after `pnpm build`; CI runs it). In throwaway folders only.
// 1. `dist/main.mjs --version` works and starts under a generous budget (median of 9).
// 2. Module-load probe: `mesh ls` loads no chunk holding the hub, the daemon, the store, the MCP SDK or
//    OIDC (chunks are recognised by the source comments the bundler writes in them).
// 3. The TUI startup snapshot builds with this Node and starts (`mesh snapshot build`, then the check).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import module from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const main = join(root, "dist", "main.mjs");
const dir = mkdtempSync(join(tmpdir(), "mesh-smoke-"));
const env = { ...process.env, MESH_CONFIG_DIR: join(dir, "config"), MESH_STATE_DIR: join(dir, "state"), MESH_CACHE_DIR: join(dir, "cache"), MESH_HUB: "" };
delete env.TMUX;
const budgetMs = Number(process.env.MESH_SMOKE_VERSION_MS ?? 400);
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};

try {
  // 1
  const times = [];
  let out = "";
  for (let i = 0; i < 10; i++) {
    const t = performance.now();
    const r = spawnSync(process.execPath, [main, "--version"], { env, encoding: "utf8" });
    if (i > 0) times.push(performance.now() - t);
    out = r.stdout;
    if (r.status !== 0) check(false, `mesh --version exits 0 (${r.status}: ${r.stderr})`);
  }
  times.sort((a, b) => a - b);
  const p50 = times[Math.floor(times.length / 2)];
  check(/^\d+\.\d+\.\d+/.test(out.trim().split("\n").at(-1) ?? ""), "mesh --version ends with the version");
  check(p50 < budgetMs, `mesh --version median ${p50.toFixed(0)} ms < ${budgetMs} ms`);

  // 2
  if (typeof module.registerHooks === "function") {
    const probe = join(dir, "probe.mjs");
    writeFileSync(probe, 'import module from "node:module"; import { writeSync } from "node:fs"; const seen = new Set(); module.registerHooks({ load(url, ctx, next) { seen.add(url); return next(url, ctx); } }); process.on("exit", () => writeSync(2, "\\nMESH_LOADED " + JSON.stringify([...seen]) + "\\n"));');
    const r = spawnSync(process.execPath, ["--import", pathToFileURL(probe).href, main, "ls"], { env, encoding: "utf8" });
    const line = r.stderr.split("\n").find((l) => l.startsWith("MESH_LOADED ")) ?? "MESH_LOADED []";
    const files = JSON.parse(line.slice(12)).filter((u) => u.startsWith("file:")).map((u) => fileURLToPath(u));
    const heavy = /^\/\/ (?:\S*node_modules\/\.pnpm\/(?:hono|@hono|@modelcontextprotocol|openid-client|oauth4webapi|ajv|pg)[@+]|src\/(?:hub|daemon|store|mcp)\/|src\/up\.ts)/m;
    const bad = files.filter((f) => heavy.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length + 1));
    check(files.length > 1 && bad.length === 0, `mesh ls loads ${files.length} files, none with hub, daemon, store, MCP SDK or OIDC code${bad.length ? ` (loaded: ${bad.join(", ")})` : ""}`);
  } else {
    console.log("skip module-load probe: this Node has no module.registerHooks");
  }

  // 3
  const b = spawnSync(process.execPath, [main, "snapshot", "build"], { env, encoding: "utf8" });
  check(b.status === 0, `mesh snapshot build: ${(b.stdout + b.stderr).trim()}`);
  const s = spawnSync(process.execPath, [main, "snapshot"], { env, encoding: "utf8" });
  check(/ready/.test(s.stdout), `mesh snapshot reports ready`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
