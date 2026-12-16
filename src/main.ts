#!/usr/bin/env node
import pkg from "../package.json" with { type: "json" };
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { dispatch, exitQuietlyOnClosedPipe, webRootFor, hubInit, meshCommands, parseArgs, paths, stdio, type CliEnv, type Command } from "./cli/index.ts";
import { HubService, loadHubConfig, startHub } from "./hub/index.ts";
import { runShim } from "./mcp/index.ts";
import { DaemonClient } from "./cli/client.ts";
import { runPackProxy } from "./cli/pack-proxy.ts";
import { copyHubToPostgres, describeDbTarget, HubStore, isPostgresUrl } from "./store/index.ts";
import { SERVICE_SCOPES, trustSystemCertificates, type ServiceScope } from "./protocol/index.ts";
import { upCommand } from "./up.ts";
import * as tls from "node:tls";


// `mesh … | head -1`: the reader closing the pipe early ends mesh quietly, not with a stack trace.
exitQuietlyOnClosedPipe(process);

// node:sqlite is still flagged experimental, and process.execve (RL-33 reexec) may be too; keep those
// warnings out of the user's terminal.
const emit = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === "string" ? warning : warning.message;
  if (/SQLite|process\.execve/i.test(text)) return;
  (emit as (...a: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

// A hub behind a company or lab CA: trust what the operating system trusts (MESH_SYSTEM_CA=off: don't).
trustSystemCertificates(tls);

const p = paths();
const self = [process.execPath, process.argv[1] ?? "mesh"];
const env: CliEnv = { io: stdio, paths: p, env: process.env, cwd: process.cwd(), self, version: pkg.version };

const up = upCommand({ io: stdio, paths: p, env: process.env, self, version: pkg.version });

const hubConfigPath = (a: ReturnType<typeof parseArgs>) => {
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
          stdio.out(await svc.serviceToken(name, scopes as ServiceScope[]));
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
      let c: { port?: number; key?: string } = {};
      try {
        if (existsSync(p.daemonConfig)) c = JSON.parse(readFileSync(p.daemonConfig, "utf8")) as { port?: number; key?: string };
      } catch {
        c = {};
      }
      await runPackProxy({ name: pack, paths: p, daemon: new DaemonClient({ port: c.port ?? 0, key: c.key ?? "" }) });
    } else {
      await runShim({ daemonConfigPath: p.daemonConfig, claudePid: process.ppid, version: pkg.version });
    }
    await new Promise<void>((done) => process.stdin.once("close", () => done()));
    return 0;
  },
};

const commands: Command[] = [up, hub, mcp, ...meshCommands(env)];

try {
  process.exitCode = await dispatch(process.argv.slice(2), commands, pkg.version, (s) => stdio.out(s));
} catch (e) {
  stdio.err(`mesh: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
