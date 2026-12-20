#!/usr/bin/env node
// RL-59 WP2: checks on the built package (run after `pnpm build`; CI runs it). In throwaway folders only.
// 1. `dist/main.mjs --version` works and starts under a generous budget (median of 9).
// 2. Module-load probe: `mesh ls` loads no chunk holding the hub, the daemon, the store, the MCP SDK or
//    OIDC (chunks are recognised by the source comments the bundler writes in them).
// 3. The TUI startup snapshot builds with this Node and starts (`mesh snapshot build`, then the check).
// 4. RL-60: `mesh ls` against a fake daemon (a child process on 127.0.0.1, never the user's) lists its
//    sessions, loads no zod, protocol schemas or fetch client, and its median of 10 is under the budget:
//    80 ms, or twice the `--version` median of step 1 on a slower machine, whichever is larger
//    (MESH_SMOKE_LS_MS sets it). Why: the lean `mesh ls` is the `--version` start plus one small file
//    read, one loopback request and the list code, about 10 ms more (45 ms against 35 ms on the machine
//    that set it); before RL-60 it was about 4.5 times `--version` (158 ms), so either bound fails a
//    return to loading the CLI chunk, zod or fetch.
// 5. RL-61: the lean `mesh say`, `mesh status`, `mesh attention`, `mesh jump <session>` and `mesh jump --next`
//    against the same fake daemon: each prints what it should, loads no zod, protocol schemas, fetch client
//    or CLI chunk, and its median of 10 is under the same budget (MESH_SMOKE_LEAN_MS sets it). Before RL-61
//    each loaded the CLI chunk (about 160 ms; `mesh jump --next` about 210 ms).
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
let fake;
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

  // 4
  const key = "k".repeat(32);
  const now = Date.now();
  const sessions = Array.from({ length: 12 }, (_, i) => ({ sid: `smoke-${i}`, claudeSessionIds: [`c${i}`], cwd: `/tmp/smoke/repo${i}`, kind: "interactive", name: `smoke-${i}`, state: i % 3 === 0 ? "working" : "idle", quiet: false, startedAt: now - 3_600_000, lastEventAt: now - i * 60_000, turns: i, humanPrompts: i, seenByReconciler: true }));
  const replies = {
    "/local/sessions": { sessions, messages: [] },
    "/local/say": { message: { id: 1, sid: "smoke-1", text: "hi", state: "delivered", createdAt: now }, sid: "smoke-1" },
    "/local/status": { hub: "ok", mode: "team", user: "smoke", outbox: 0, host: "smoke-host", hubUrl: "https://hub.invalid" },
    "/local/read/attention": { view: "attention", at: now, offline: false, text: "smoke attention", authored: [] },
    "/local/read/attention?format=json": { view: "attention", at: now, offline: false, text: "", json: { attention: [] }, authored: [] },
  };
  const daemonCode = `const key = ${JSON.stringify(key)}; const replies = ${JSON.stringify(JSON.stringify(replies))};
const bodies = JSON.parse(replies);
require("node:http").createServer((req, res) => { req.resume(); req.on("end", () => { const body = bodies[req.url]; const ok = req.headers["x-mesh-key"] === key && body !== undefined; res.writeHead(ok ? 200 : 401, { "content-type": "application/json" }); res.end(ok ? JSON.stringify(body) : '{"error":"unauthorized"}'); }); })
  .listen(0, "127.0.0.1", function () { process.stdout.write("PORT " + this.address().port + "\\n"); });`;
  fake = spawn(process.execPath, ["-e", daemonCode], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise((done, fail) => {
    let text = "";
    fake.stdout.on("data", (d) => {
      text += d;
      const m = /PORT (\d+)/.exec(text);
      if (m) done(Number(m[1]));
    });
    fake.on("exit", (code) => fail(new Error(`the fake daemon exited (${code})`)));
  });
  mkdirSync(env.MESH_CONFIG_DIR, { recursive: true });
  writeFileSync(join(env.MESH_CONFIG_DIR, "daemon.json"), JSON.stringify({ port, key }));
  const lsTimes = [];
  let ls;
  for (let i = 0; i < 11; i++) {
    const t = performance.now();
    ls = spawnSync(process.execPath, [main, "ls"], { env, encoding: "utf8" });
    if (i > 0) lsTimes.push(performance.now() - t);
  }
  check(ls.status === 0 && ls.stdout.trim().split("\n").length === sessions.length && ls.stdout.includes("smoke-0"), `mesh ls lists the fake daemon's ${sessions.length} sessions${ls.status === 0 ? "" : ` (${ls.status}: ${ls.stderr.trim()})`}`);
  lsTimes.sort((a, b) => a - b);
  const lsP50 = lsTimes[Math.floor(lsTimes.length / 2)];
  const lsBudget = Number(process.env.MESH_SMOKE_LS_MS ?? Math.max(80, 2 * p50));
  check(lsP50 < lsBudget, `mesh ls median ${lsP50.toFixed(0)} ms < ${lsBudget.toFixed(0)} ms (--version median ${p50.toFixed(0)} ms)`);
  if (typeof module.registerHooks === "function") {
    const r = spawnSync(process.execPath, ["--import", pathToFileURL(join(dir, "probe.mjs")).href, main, "ls"], { env, encoding: "utf8" });
    const line = r.stderr.split("\n").find((l) => l.startsWith("MESH_LOADED ")) ?? "MESH_LOADED []";
    const files = JSON.parse(line.slice(12)).filter((u) => u.startsWith("file:")).map((u) => fileURLToPath(u));
    const lean = /^\/\/ (?:\S*node_modules\/\.pnpm\/zod@|src\/protocol\/(?:index|session|config)\.ts|src\/cli\/(?:client|mesh-commands|context)\.ts|src\/cli\/tui\/(?:render|tui)\.ts)/m;
    const bad = files.filter((f) => lean.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length + 1));
    check(r.status === 0 && files.length > 1 && bad.length === 0, `mesh ls (set up) loads ${files.length} files, none with zod, the protocol schemas, the fetch client or the CLI chunk${bad.length ? ` (loaded: ${bad.join(", ")})` : ""}`);
  }

  // 5
  const leanBudget = Number(process.env.MESH_SMOKE_LEAN_MS ?? Math.max(80, 2 * p50));
  const leanRuns = [
    { args: ["say", "smoke-1", "hi"], code: 0, out: /^Delivered\.$/m },
    { args: ["status"], code: 0, out: /^daemon on smoke-host: team hub https:\/\/hub\.invalid as smoke$/m },
    { args: ["attention"], code: 0, out: /^smoke attention$/m },
    // The fake daemon's sessions have no pane: what to do instead.
    { args: ["jump", "smoke-1"], code: 1, out: /^this session isn't in tmux; switch to its terminal yourself$/m },
    // The fake daemon's sessions are working or idle and there is no seen file: nothing waits.
    { args: ["jump", "--next"], code: 0, out: /^nothing waits on you$/m },
  ];
  for (const l of leanRuns) {
    const what = `mesh ${l.args.join(" ")}`;
    const times = [];
    let r;
    for (let i = 0; i < 11; i++) {
      const t = performance.now();
      r = spawnSync(process.execPath, [main, ...l.args], { env, encoding: "utf8" });
      if (i > 0) times.push(performance.now() - t);
    }
    check(r.status === l.code && l.out.test(r.stdout + r.stderr), `${what} prints what it should (${r.status}: ${(r.stdout + r.stderr).trim().split("\n")[0]})`);
    times.sort((a, b) => a - b);
    const med = times[Math.floor(times.length / 2)];
    check(med < leanBudget, `${what} median ${med.toFixed(0)} ms < ${leanBudget.toFixed(0)} ms (--version median ${p50.toFixed(0)} ms)`);
    if (typeof module.registerHooks === "function") {
      const p = spawnSync(process.execPath, ["--import", pathToFileURL(join(dir, "probe.mjs")).href, main, ...l.args], { env, encoding: "utf8" });
      const line = p.stderr.split("\n").find((x) => x.startsWith("MESH_LOADED ")) ?? "MESH_LOADED []";
      const files = JSON.parse(line.slice(12)).filter((u) => u.startsWith("file:")).map((u) => fileURLToPath(u));
      const lean = /^\/\/ (?:\S*node_modules\/\.pnpm\/zod@|src\/protocol\/(?:index|session|config|update)\.ts|src\/cli\/(?:client|mesh-commands|context|status-commands)\.ts|src\/cli\/tui\/(?:render|tui|foryou)\.ts)/m;
      const bad = files.filter((f) => lean.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length + 1));
      check(files.length > 1 && bad.length === 0, `${what} loads ${files.length} files, none with zod, the protocol schemas, the fetch client or the CLI chunk${bad.length ? ` (loaded: ${bad.join(", ")})` : ""}`);
    }
  }
} finally {
  fake?.kill();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
