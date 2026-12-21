#!/usr/bin/env node
// The `mesh` entry (RL-59 WP2: startup). It imports only node: built-ins and lean files; every command's
// code is loaded with import() once the command is known, so `mesh --version` loads almost nothing,
// `mesh ls` and the TUI load the CLI chunk, and only `mesh hub`, `mesh mcp` and `mesh up` load the hub,
// the MCP SDK or the daemon. Keep it that way: a static import here is paid by every command (see
// test/startup-wp2.test.ts, which fails when a local command loads hono, the MCP SDK, openid-client or pg).
import pkg from "../package.json" with { type: "json" };
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { CLI_FEATURES, dispatch, webRootFor, type Command } from "./cli/commands.ts";
import { exitQuietlyOnClosedPipe } from "./cli/pipes.ts";
import { buildSnapshot, buildSnapshotInBackground, clearSnapshots, snapshotArgv, snapshotEnv, snapshotFiles, snapshotMode, snapshotState, snapshotWhere, startsFromSnapshot } from "./cli/snapshot.ts";
import { EAGER_SYSTEM_CA, meshCacheDir, quietWarnings, startCompileCache, trustSystemCaOnFirstRemoteFetch } from "./cli/startup.ts";
import { trustSystemCertificates } from "./protocol/system-ca.ts";
import type { CliEnv } from "./cli/context.ts";

// `mesh … | head -1`: the reader closing the pipe early ends mesh quietly, not with a stack trace.
exitQuietlyOnClosedPipe(process);

const argv = process.argv.slice(2);
const name = argv[0];

// The fast path: `mesh --version` (also what `mesh upgrade` runs on the new mesh) loads nothing more.
if (name === "--version" || name === "-v" || name === "version") {
  // The version stays the last line: `mesh upgrade` (RL-33) reads the last line of the new mesh's `--version`.
  process.stdout.write(`features: ${CLI_FEATURES.join(" ")}\n${pkg.version}\n`, () => process.exit(0));
  await new Promise<never>(() => {});
}

quietWarnings(process);

/** The real path of this script (the npm bin is a symlink to dist/main.mjs). */
const script = (): string => {
  const s = process.argv[1] ?? "";
  try {
    return realpathSync(s);
  } catch {
    return s;
  }
};
const where = () => snapshotWhere(pkg.version, script(), meshCacheDir(process.env, homedir()));

/**
 * RL-61: the commands with a lean path (src/cli/lean-commands.ts LEAN_COMMANDS; test_RL61_lean_* keeps the two
 * lists equal). For them src/main.ts loads that file alone; it hands back to the full command for what it
 * does not handle.
 */
const LEAN_COMMANDS = new Set(["say", "status", "jump", "needs-you", "attention", "questions", "stuck", "runs", "health", "debriefs", "changes", "audit"]);
const leanFirst = name !== undefined && LEAN_COMMANDS.has(name);

// RL-59 WP2 (A+): the TUI and `mesh jump` start from this machine's startup snapshot when there is one
// for this mesh and Node: this process is replaced by one started from the snapshot, which has the
// whole CLI loaded already. Missing: run as before and build it in the background for next time.
// RL-61: `mesh jump` tries its lean path first (about 50 ms against 140 ms from the snapshot) and comes
// here only when that hands back.
function startFromSnapshot(): void {
  const execve = (process as { execve?: (file: string, args: string[], env: NodeJS.ProcessEnv) => never }).execve;
  const w = where();
  const state = snapshotState(w, process.env, typeof execve === "function");
  if (state.kind === "ready" && execve) {
    try {
      // The same script path as this process (the npm bin path, say), so re-execs and tmux windows match.
      const run = snapshotArgv(process.execPath, state.blob, process.argv[1] ?? script(), argv);
      // RL-59 F1 N2: the preloads of NODE_OPTIONS ran here already; the snapshot process restores them for its children.
      execve.call(process, run[0] as string, run, snapshotEnv(process.env) as NodeJS.ProcessEnv);
    } catch {
      // execve refused: run from the plain bundle below.
    }
  } else if (state.kind === "missing" || state.kind === "stale") {
    buildSnapshotInBackground(w, process.env, script());
  }
}
if (startsFromSnapshot(argv) && !leanFirst) startFromSnapshot();

// Every module loaded from here on is compiled once and then read from the cache (the built package only:
// a run from source, as in the tests, leaves the user's cache folder alone).
if (!import.meta.url.endsWith(".ts")) startCompileCache(process.env, homedir());

// A hub behind a company or lab CA: trust what the operating system trusts (MESH_SYSTEM_CA=off: don't).
// The daemon and the hub merge the store now; other commands just before their first https fetch, so
// commands that only talk to the local daemon skip the 70 ms merge.
const trustSystemCa = () => void trustSystemCertificates(process.getBuiltinModule("node:tls"));
if (name !== undefined && EAGER_SYSTEM_CA.has(name)) trustSystemCa();
else trustSystemCaOnFirstRemoteFetch(trustSystemCa);

const { paths, parseArgs, stdio } = await import("./cli/cli-env.ts");
const p = paths();
const self = [process.execPath, process.argv[1] ?? "mesh"];
const env: CliEnv = { io: stdio, paths: p, env: process.env, cwd: process.cwd(), self, version: pkg.version };

/** `mesh up` (the daemon) is loaded only when asked for; the list of commands shows this summary. */
const UP_SUMMARY = "run the local daemon (--install: as a user service)";
const upCommand = async (): Promise<Command> => (await import("./up.ts")).upCommand({ io: stdio, paths: p, env: process.env, self, version: pkg.version });
const up: Command = {
  name: "up",
  summary: UP_SUMMARY,
  async run(args) {
    const real = await upCommand();
    if (real.help !== undefined && args.some((x) => x === "--help" || x === "-h")) {
      stdio.out(real.help);
      return 0;
    }
    return real.run(args);
  },
};

const hubConfigPath = (a: { str(name: string): string | undefined }) => {
  const explicit = a.str("config") ?? process.env.MESH_HUB_CONFIG;
  if (explicit) return resolve(explicit);
  return existsSync("mesh-hub.yaml") ? resolve("mesh-hub.yaml") : undefined;
};

const hub: Command = {
  name: "hub",
  summary: "run the shared hub (init | token | revoke | backup <file> | migrate): mesh hub [--config mesh-hub.yaml]",
  help: [
    "usage: mesh hub [--config mesh-hub.yaml]                 run the hub",
    "       mesh hub init [--users a,b] [--listen HOST:PORT] [--config FILE]   write a config with one token per person",
    "       mesh hub token --service <name> [--scope s1,s2]   mint a service token",
    "       mesh hub revoke --user <id> | --machine <m-…>     revoke device and web tokens",
    "       mesh hub backup <file>                            copy the database",
    "       mesh hub migrate --from <sqlite file> --to postgres://…   move a SQLite hub to Postgres",
    "",
    "Without --config, ./mesh-hub.yaml is used when present. See docs/guide/auth.md and operations.md.",
  ].join("\n"),
  async run(args) {
    const [{ HubService, loadHubConfig, startHub }, { copyHubToPostgres, describeDbTarget, HubStore, isPostgresUrl }, { SERVICE_SCOPES }, { hubInit }] = await Promise.all([
      import("./hub/index.ts"),
      import("./store/index.ts"),
      import("./protocol/index.ts"),
      import("./cli/hub-commands.ts"),
    ]);
    const sub = args[0] && !args[0].startsWith("--") ? args[0] : undefined;
    const rest = sub ? args.slice(1) : args;
    const a = parseArgs(rest, ["config", "users", "listen", "service", "scope", "user", "machine", "from", "to"]);
    if (sub === "init") {
      const path = resolve(a.str("config") ?? "mesh-hub.yaml");
      const users = (a.str("users") ?? process.env.USER ?? "me").split(",").map((u) => u.trim()).filter(Boolean);
      const { tokens } = hubInit(path, users, a.str("listen") ?? "127.0.0.1:7700");
      stdio.out(`Wrote ${path}. Tokens (shown once; each person logs in with \`mesh login --hub <url> --token <token>\`):`);
      for (const [u, t] of Object.entries(tokens)) stdio.out(`  ${u}: ${t}`);
      stdio.out(`${users[0]} is the first admin. Start the hub with: mesh hub --config ${path}`);
      return 0;
    }
    if (sub === "migrate") {
      // The URL may come from the environment (MESH_HUB_DB) so its password stays off the command line.
      const from = a.str("from");
      const envDb = process.env.MESH_HUB_DB;
      const to = a.str("to") ?? (envDb && isPostgresUrl(envDb) ? envDb : undefined);
      if (!from || !to) throw new Error("usage: mesh hub migrate --from <sqlite file> --to postgres://… [--force] (--to defaults to MESH_HUB_DB)");
      const file = resolve(from);
      stdio.out(`Copying ${file} to ${describeDbTarget(to)} (stop every hub using either first)…`);
      const report = await copyHubToPostgres(file, to, { force: a.has("force") });
      for (const t of report.tables) stdio.out(`  ${t.name.padEnd(14)} ${t.rows}`);
      const total = report.tables.reduce((n, t) => n + t.rows, 0);
      stdio.out(`Copied ${total} rows; every table's row count matches${report.replaced ? " (the hub that was there is gone)" : ""}.`);
      stdio.out("Now set db: (or MESH_HUB_DB) to the postgres:// URL and start the hub. Keep the SQLite file as a backup.");
      return 0;
    }
    const config = loadHubConfig(hubConfigPath(a), process.env, process.cwd());
    if (sub === "backup") {
      const target = rest.find((x) => !x.startsWith("--") && x !== a.str("config"));
      if (!target) throw new Error("usage: mesh hub backup <file> [--config mesh-hub.yaml]");
      const file = resolve(target);
      if (existsSync(file)) throw new Error(`${file} exists; pick a new file name`);
      const store = await HubStore.open(config.db);
      try {
        await store.backup(file);
      } finally {
        await store.close();
      }
      stdio.out(`Backed up ${config.db} to ${file}. Restore: stop the hub, copy it over the db file, start the hub.`);
      return 0;
    }
    if (sub === "token" || sub === "revoke") {
      const store = await HubStore.open(config.db);
      try {
        const svc = new HubService(store, config);
        if (sub === "token") {
          const name = a.str("service");
          if (!name) throw new Error(`usage: mesh hub token --service <name> [--scope ${SERVICE_SCOPES.join(",")}]`);
          const scopes = (a.str("scope") ?? "").split(",").filter(Boolean);
          const unknown = scopes.filter((x) => !(SERVICE_SCOPES as readonly string[]).includes(x));
          if (unknown.length) throw new Error(`unknown scope ${unknown.join(", ")}; known: ${SERVICE_SCOPES.join(", ")}`);
          stdio.out(await svc.serviceToken(name, scopes as Parameters<typeof svc.serviceToken>[1]));
        } else {
          const n = await store.revokeTokens({ ...(a.str("user") ? { userId: a.str("user") } : {}), ...(a.str("machine") ? { machineId: a.str("machine") } : {}) });
          stdio.out(`Revoked ${n} token(s).`);
        }
      } finally {
        await store.close();
      }
      return 0;
    }
    if (sub !== undefined) throw new Error(`unknown hub subcommand "${sub}" (use: init, token, revoke, backup, migrate)`);
    const running = await startHub(config, { webRoot: webRootFor(self[1] as string) });
    stdio.out(`mesh hub on ${running.url} (providers: ${config.providers.map((x) => `${x.id}/${x.kind}`).join(", ")}; db ${describeDbTarget(config.db)})`);
    await new Promise<void>((done) => {
      for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => done());
    });
    await running.stop();
    return 0;
  },
};

const mcp: Command = {
  name: "mcp",
  summary: "stdio MCP server for Claude Code (started by Claude, not by you)",
  help: [
    "usage: mesh mcp                the stdio MCP server; Claude Code starts it (mesh setup registers it), not you.",
    "       mesh mcp --pack <name>  the proxy of an accepted aide pack; the aide's Claude Code starts it.",
  ].join("\n"),
  async run(args) {
    const pack = parseArgs(args, ["pack"]).str("pack");
    if (pack !== undefined) {
      // RL-44 REQ-PK-5: the pack proxy in place of the shim. With no daemon.json the report fails,
      // so each call answers pack-unavailable. A daemon.json that is not valid JSON counts as none.
      const [{ runPackProxy }, { DaemonClient }] = await Promise.all([import("./cli/pack-proxy.ts"), import("./cli/client.ts")]);
      let c: { port?: number; key?: string } = {};
      try {
        if (existsSync(p.daemonConfig)) c = JSON.parse(readFileSync(p.daemonConfig, "utf8")) as { port?: number; key?: string };
      } catch {
        c = {};
      }
      await runPackProxy({ name: pack, paths: p, daemon: new DaemonClient({ port: c.port ?? 0, key: c.key ?? "" }) });
    } else {
      const { runShim } = await import("./mcp/index.ts");
      await runShim({ daemonConfigPath: p.daemonConfig, claudePid: process.ppid, version: pkg.version });
    }
    await new Promise<void>((done) => process.stdin.once("close", () => done()));
    return 0;
  },
};

const snapshot: Command = {
  name: "snapshot",
  summary: "the TUI startup snapshot of this machine (status | build | clear); MESH_TUI_SNAPSHOT=off turns it off",
  help: [
    "usage: mesh snapshot          where the snapshot is and whether it is used",
    "       mesh snapshot build    build it now (mesh setup, mesh upgrade and the first TUI start build it in the background)",
    "       mesh snapshot clear    remove it (and those of other versions)",
    "",
    "The TUI (plain `mesh`, `mesh tui`) and `mesh jump` start from a V8 startup snapshot of the CLI, built on",
    "this machine for this mesh and Node version and kept in the cache folder (MESH_CACHE_DIR, else",
    "~/.cache/mesh). Without one, or when it does not match, they start as any other command.",
    "MESH_TUI_SNAPSHOT=off: never use it.",
  ].join("\n"),
  async run(args) {
    const sub = args[0];
    const w = where();
    const f = snapshotFiles(w);
    if (sub === "build") {
      const quiet = args.includes("--quiet");
      try {
        const r = buildSnapshot(w, process.env, script());
        if (!quiet) stdio.out(r.ok ? `Built ${r.blob} (${Math.round(r.bytes / 1e6)} MB, ${r.ms} ms).` : `mesh: the snapshot could not be built (${r.error}); the TUI starts without it.`);
        return r.ok ? 0 : 1;
      } finally {
        if (process.env.MESH_SNAPSHOT_LOCK) rmSync(process.env.MESH_SNAPSHOT_LOCK, { force: true });
      }
    }
    if (sub === "clear") {
      stdio.out(`Removed ${clearSnapshots(w)} file(s) from ${f.dir}.`);
      return 0;
    }
    if (sub !== undefined) throw new Error(`unknown snapshot subcommand "${sub}" (use: build, clear)`);
    const hasExecve = typeof (process as { execve?: unknown }).execve === "function";
    const s = snapshotState(w, process.env, hasExecve);
    const text: Record<typeof s.kind, string> = {
      off: "off (MESH_TUI_SNAPSHOT=off)",
      unavailable: hasExecve ? `not available (no ${f.bundle}: mesh runs from source)` : "not available (this Node has no process.execve)",
      missing: "not built yet (mesh setup or the next TUI start builds it in the background, or: mesh snapshot build)",
      stale: "out of date (the next TUI start rebuilds it in the background, or: mesh snapshot build)",
      failed: `the last build failed${s.kind === "failed" ? ` (${s.error})` : ""}; retry with: mesh snapshot build`,
      ready: "ready: the TUI and mesh jump start from it",
    };
    stdio.out(`snapshot: ${text[s.kind]}\nmode:     ${snapshotMode(process.env)}\nfile:     ${f.blob}`);
    return 0;
  },
};

/** RL-61: the lean path of a command of LEAN_COMMANDS: its exit code, or undefined to run the full command. */
async function lean(): Promise<number | undefined> {
  if (!leanFirst) return undefined;
  const code = await (await import("./cli/lean-commands.ts")).runLean(name as string, argv.slice(1), env);
  if (code === undefined && startsFromSnapshot(argv)) startFromSnapshot();
  return code;
}

try {
  const leanCode = await lean();
  if (leanCode !== undefined) process.exitCode = leanCode;
  else {
    // `mesh up`, `mesh hub` and `mesh mcp` need nothing of the CLI chunk; RL-60: `mesh ls` loads only its own lean
    // file. Every other command (and the list of commands) loads the CLI chunk.
    const own = name === "ls" ? (await import("./cli/ls-command.ts")).lsCommand(env) : [up, hub, mcp, snapshot].find((c) => c.name === name);
    const commands: Command[] = own ? [own] : [up, hub, mcp, snapshot, ...(await import("./cli/mesh-commands.ts")).meshCommands(env)];
    process.exitCode = await dispatch(argv, commands, pkg.version, (s) => stdio.out(s));
  }
} catch (e) {
  stdio.err(`mesh: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
