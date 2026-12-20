// RL-59 WP2: startup budget. What each command loads is checked with a module-load probe (a
// module.registerHooks load hook), not with timing alone, so a static import that drags the hub, the
// MCP SDK, OIDC or pg into every command fails here on any machine. The timing check is generous: it
// catches a return to eager loading (about 350 ms before WP2), not noise.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import module from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const MAIN = join(ROOT, "src", "main.ts");
const hasHooks = typeof (module as { registerHooks?: unknown }).registerHooks === "function";

const dir = mkdtempSync(join(tmpdir(), "mesh-startup-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const probe = join(dir, "probe.mjs");
writeFileSync(
  probe,
  [
    'import module from "node:module";',
    'import { writeSync } from "node:fs";',
    "const seen = new Set();",
    "module.registerHooks({ load(url, ctx, next) { seen.add(url); return next(url, ctx); } });",
    'process.on("exit", () => writeSync(2, "\\nMESH_LOADED " + JSON.stringify([...seen]) + "\\n"));',
  ].join("\n"),
);

const env = {
  ...process.env,
  MESH_CONFIG_DIR: join(dir, "config"),
  MESH_STATE_DIR: join(dir, "state"),
  MESH_CACHE_DIR: join(dir, "cache"),
  MESH_TUI_SNAPSHOT: "off",
  MESH_HUB: "",
};
delete (env as Record<string, string | undefined>).TMUX;

/** The files (relative to the repo: src/…, node_modules/…) that `mesh ...args` loaded. */
function loaded(args: string[]): Promise<string[]> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, ["--import", pathToFileURL(probe).href, MAIN, ...args], { stdio: ["ignore", "pipe", "pipe"], env });
    let err = "";
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.stdout.resume();
    child.on("error", fail);
    child.on("close", () => {
      const line = err.split("\n").find((l) => l.startsWith("MESH_LOADED "));
      if (!line) return fail(new Error(`no probe output for mesh ${args.join(" ")}: ${err.slice(0, 500)}`));
      const urls = JSON.parse(line.slice("MESH_LOADED ".length)) as string[];
      done(urls.filter((u) => u.startsWith("file:")).map((u) => u.replace(/^file:\/\/.*?\/(src|node_modules|package\.json)/, "$1")));
    });
  });
}

/** Packages and source folders a command that only talks to the local daemon must never load. */
const NEVER_LOCAL = [/node_modules\/.*\/(hono|@hono|@modelcontextprotocol|openid-client|oauth4webapi|pg|ajv)\//, /^src\/(hub|daemon|store|mcp|gitlab)\//, /^src\/up\.ts$/, /^src\/cli\/(pack-proxy|aide-pack-commands)\.ts$/];

function offenders(files: string[], rules: RegExp[]): string[] {
  return files.filter((f) => rules.some((r) => r.test(f)));
}

describe.skipIf(!hasHooks)(`what each command loads (RL-59 WP2)${hasHooks ? "" : ": skipped, this Node has no module.registerHooks"}`, () => {
  it("mesh --version loads only the lean entry files, no package", { timeout: 30_000 }, async () => {
    const files = await loaded(["--version"]);
    expect(files.filter((f) => f.startsWith("node_modules/"))).toEqual([]);
    expect(files.sort()).toEqual(["package.json", "src/cli/commands.ts", "src/cli/pipes.ts", "src/cli/snapshot.ts", "src/cli/startup.ts", "src/main.ts", "src/protocol/system-ca.ts"]);
  });

  it("a local command (mesh ls) loads no hub, daemon, store, MCP SDK, OIDC or pg", { timeout: 30_000 }, async () => {
    const files = await loaded(["ls"]);
    expect(files).toContain("src/cli/ls-command.ts");
    expect(offenders(files, NEVER_LOCAL)).toEqual([]);
  });

  it("test_RL60_ls_loads_no_zod_schemas_fetch_client_renderer_or_cli_chunk", { timeout: 30_000 }, async () => {
    // RL-60: `mesh ls` against a fake daemon (a set-up machine) loads its own lean file only.
    const key = "k".repeat(32);
    const server = createServer((req, res) => {
      res.writeHead(req.headers["x-mesh-key"] === key ? 200 : 401, { "content-type": "application/json" });
      res.end(JSON.stringify({ sessions: [], messages: [] }));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const cfg = join(dir, "config", "daemon.json");
    mkdirSync(join(dir, "config"), { recursive: true });
    writeFileSync(cfg, JSON.stringify({ port: (server.address() as AddressInfo).port, key }));
    let files: string[];
    try {
      files = await loaded(["ls"]);
    } finally {
      rmSync(cfg, { force: true });
      await new Promise((done) => server.close(done));
    }
    expect(files).toContain("src/cli/ls-command.ts");
    expect(offenders(files, [/node_modules\/.*\/zod\//, /^src\/protocol\/(index|session|config)\.ts$/, /^src\/cli\/(mesh-commands|client|context|commands-.*)\.ts$/, /^src\/cli\/tui\/(render|tui)\.ts$/, /^src\/core\/index\.ts$/])).toEqual([]);
  });

  it("test_RL61_lean_commands_load_no_zod_schemas_fetch_client_renderer_or_cli_chunk", { timeout: 60_000 }, async () => {
    // RL-61: say, status, the status reads and jump (and --next) against a fake daemon load lean-commands.ts and no CLI chunk.
    const key = "k".repeat(32);
    const now = Date.now();
    const session = { sid: "s-1", claudeSessionIds: ["c1"], cwd: "/tmp/x", kind: "interactive", name: "one", state: "needs_you", needs: "permission", pane: "%1", quiet: false, startedAt: now, lastEventAt: now, turns: 1, humanPrompts: 1, seenByReconciler: true };
    const server = createServer((req, res) => {
      res.writeHead(req.headers["x-mesh-key"] === key ? 200 : 401, { "content-type": "application/json" });
      const url = req.url ?? "";
      if (url === "/local/sessions") return res.end(JSON.stringify({ sessions: [session], messages: [] }));
      if (url === "/local/say") return res.end(JSON.stringify({ message: { id: 1, sid: "s-1", text: "hi", state: "delivered", createdAt: now }, sid: "s-1" }));
      if (url === "/local/status") return res.end(JSON.stringify({ hub: "ok", mode: "team", outbox: 0, host: "box", hubUrl: "https://hub.invalid" }));
      res.end(JSON.stringify({ view: "x", at: now, offline: false, text: "text", json: { attention: [] }, authored: [] }));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const cfg = join(dir, "config", "daemon.json");
    mkdirSync(join(dir, "config"), { recursive: true });
    writeFileSync(cfg, JSON.stringify({ port: (server.address() as AddressInfo).port, key }));
    const runs: Record<string, string[]> = {};
    try {
      for (const args of [["say", "one", "hi"], ["status"], ["attention"], ["questions"], ["jump", "one"], ["jump", "--next"]]) runs[args.join(" ")] = await loaded(args);
    } finally {
      rmSync(cfg, { force: true });
      await new Promise((done) => server.close(done));
    }
    for (const [cmd, files] of Object.entries(runs)) {
      expect(files, cmd).toContain("src/cli/lean-commands.ts");
      expect(offenders(files, [/node_modules\/.*\/zod\//, /^src\/protocol\/(index|session|config|update)\.ts$/, /^src\/cli\/(mesh-commands|client|context|commands-.*|status-commands|ls-command)\.ts$/, /^src\/cli\/tui\/(render|tui|foryou)\.ts$/, /^src\/core\/index\.ts$/]), cmd).toEqual([]);
    }
  });

  it("the TUI command and its help load the same lean set", { timeout: 30_000 }, async () => {
    const files = await loaded(["tui", "--help"]);
    expect(offenders(files, NEVER_LOCAL)).toEqual([]);
  });

  it("mesh hub --help loads no hub code", { timeout: 30_000 }, async () => {
    const files = await loaded(["hub", "--help"]);
    expect(offenders(files, [/^src\/(hub|store|daemon|mcp)\//, /node_modules\/.*\/(hono|@hono|pg|openid-client)\//, /^src\/cli\/mesh-commands\.ts$/])).toEqual([]);
  });

  it("mesh mcp loads the MCP SDK but no CLI commands, hub, daemon, store, OIDC or yaml", { timeout: 30_000 }, async () => {
    const files = await loaded(["mcp"]);
    expect(files).toContain("src/mcp/shim.ts");
    expect(offenders(files, [/^src\/(hub|daemon|store|core|claude|mux)\//, /^src\/cli\/(mesh-commands|client|tui\/.*)\.ts$/, /node_modules\/.*\/(hono|@hono|openid-client|pg|yaml)\//])).toEqual([]);
  });
});

describe("startup time budget (RL-59 WP2)", () => {
  it("mesh --version starts well under the old 350 ms (budget: 1.5 s here, median of 5, from source)", { timeout: 60_000 }, () => {
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      const r = spawnSync(process.execPath, [MAIN, "--version"], { env, encoding: "utf8" });
      times.push(performance.now() - t);
      expect(r.status).toBe(0);
      // The version stays the last line (RL-33: `mesh upgrade` reads it).
      expect(r.stdout.trim().split("\n").at(-1)).toMatch(/^\d+\.\d+\.\d+/);
    }
    times.sort((a, b) => a - b);
    expect(times[2]).toBeLessThan(1500);
  });
});
