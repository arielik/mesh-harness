// `mesh up`: the local daemon and its Solo hub, wired from the real modules. Outside every
// boundary module, like src/main.ts, so it may import daemon, store, hub and cli; src/main.ts only
// builds the real deps and registers the command, and tests import `upCommand` with temp paths.
import { mkdirSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { resolve } from "node:path";
import { listAgents, processRunner, stopBackground, toolShells, wakeBackground } from "./claude/index.ts";
import { installService, loadConfig, parseArgs, webRootFor, type Command, type Io } from "./cli/index.ts";
import { Daemon, defaultDeps } from "./daemon/index.ts";
import { buildHubConfig, startHub, type RunningHub } from "./hub/index.ts";
import { desktopNotify, paneText, pasteToPane, sendKeyToPane, spawnDetached, terminalNotify } from "./mux/index.ts";
import { notifyChannels, writeFileAtomic, type Credentials, type MeshPaths } from "./protocol/index.ts";
import { DaemonStore } from "./store/index.ts";

export interface UpDeps {
  io: Io;
  paths: MeshPaths;
  env: Record<string, string | undefined>;
  /** [node, script]: how this mesh was started (`process.execPath`, `process.argv[1]`). */
  self: readonly string[];
  version: string;
  /** Default: `process.platform` and `homedir()` (for `--install`). */
  platform?: NodeJS.Platform;
  home?: string;
}

const UP_HELP = [
  "usage: mesh up [--no-solo]     run the local daemon in the foreground",
  "       mesh up --install       write a user service for it (systemd or launchd) and print how to enable it",
  "",
  "--no-solo: do not start the Solo hub (the local hub used while no team hub is configured).",
].join("\n");

export function upCommand(deps: UpDeps): Command {
  const { io, paths: p, env, self } = deps;
  return {
    name: "up",
    summary: "run the local daemon (--install: as a user service)",
    help: UP_HELP,
    async run(args) {
      const a = parseArgs(args);
      const config = loadConfig(p);
      if (a.has("install")) {
        const svc = installService(deps.platform ?? process.platform, deps.home ?? homedir(), {
          node: self[0] as string,
          script: self[1] as string,
          path: env.PATH ?? "/usr/bin:/bin",
          logFile: `${p.stateDir}/daemon.log`,
        });
        io.out(`Wrote ${svc.file}. Enable it with:\n  ${svc.enable.join("\n  ")}\nDisable with:\n  ${svc.disable.join("\n  ")}`);
        return 0;
      }
      const store = await DaemonStore.open(p.daemonDb);
      // Solo (M4): a local hub on loopback, used whenever no team hub is configured. Everything works
      // without a team hub; `mesh login` switches to it, `mesh logout` back to Solo.
      let solo: { hub: RunningHub; creds: Credentials } | undefined;
      if (!a.has("no-solo")) {
        try {
          solo = await startSolo(deps);
        } catch (e) {
          io.err(`mesh: the Solo hub did not start (${e instanceof Error ? e.message : String(e)}); team mode still works`);
        }
      }
      const daemon = new Daemon({
        config,
        store,
        credentialsPath: p.credentials,
        ...(solo ? { solo: () => solo?.creds } : {}),
        version: deps.version,
        deps: defaultDeps({
          listAgents: () => listAgents(),
          shells: (pids) => toolShells(pids),
          paste: (pane, text, server) => pasteToPane(pane, text, server),
          paneText: (pane, server) => paneText(pane, server),
          wakeBackground: (t, text) => wakeBackground(t, text),
          // RL-26: a remote stop (only when daemon.json allows it): the interrupt key, `claude stop`.
          sendKey: (pane, key, server) => sendKeyToPane(pane, key, server),
          stopBackground: (bgId) => stopBackground(bgId),
          notify: async (title, body, target) => {
            const ch = notifyChannels(config);
            const sent = await Promise.all([
              ch.desktop ? desktopNotify(title, body) : false,
              ch.terminal && target ? terminalNotify(target, title, body) : false,
            ]);
            return sent.some(Boolean);
          },
          // MM-3: an auto offer with no idle session under `assignments: launch` starts one.
          launchStep: (repo, step) => spawnDetached(self[0] as string, [self[1] as string, "run", repo, "--step", step, "--no-tui"]),
          // RL-1: headless steps run as `claude -p` under <stateDir>/runs.
          headless: processRunner,
          runsDir: `${p.stateDir}/runs`,
          claudeBin: env.MESH_CLAUDE_BIN || "claude",
          meshCommand: [self[0] as string, resolve(self[1] as string)],
          // MESH_BACKFILL=off: don't import past workflow runs (test daemons; privacy-minded setups).
          ...(env.MESH_BACKFILL === "off" ? { scanRuns: () => [] } : {}),
        }),
      });
      try {
        await daemon.start();
      } catch (e) {
        const code = (e as { code?: string }).code;
        io.err(code === "EADDRINUSE" ? `port ${config.port} is in use (another mesh up running?). Pick another: mesh setup --port N` : String(e));
        store.close();
        return 1;
      }
      await new Promise<void>((resolve) => {
        for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => resolve());
      });
      await daemon.stop();
      await solo?.hub.stop();
      store.close();
      return 0;
    },
  };
}

async function startSolo(deps: UpDeps): Promise<{ hub: RunningHub; creds: Credentials }> {
  const p = deps.paths;
  const user = (deps.env.USER ?? userInfo().username ?? "me").replace(/[^A-Za-z0-9._-]/g, "") || "me";
  mkdirSync(p.stateDir, { recursive: true });
  const config = buildHubConfig(
    { listen: "127.0.0.1:0", db: p.soloHubDb, auth: { providers: [{ id: "local", kind: "none", user }], bootstrap_admins: [`local:${user}`] } },
    { baseDir: p.stateDir, env: {} },
  );
  const hub = await startHub(config, { webRoot: webRootFor(deps.self[1] as string) });
  const login = await hub.svc.loginDirect("local", { client: "cli", hostname: hostname() });
  const creds: Credentials = { hub: hub.url, token: login.token, user: login.user, ...(login.machine ? { machine: login.machine } : {}) };
  writeFileAtomic(p.soloCredentials, `${JSON.stringify(creds, null, 2)}\n`, { mode: 0o600 });
  return { hub, creds };
}
