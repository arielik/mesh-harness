// `mesh up`: the local daemon and its Solo hub, wired from the real modules. Outside every
// boundary module, like src/main.ts, so it may import daemon, store, hub and cli; src/main.ts only
// builds the real deps and registers the command, and tests import `upCommand` with temp paths.
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { claudeVersion, listAgents, processRunner, readPlanUsage, run, stopBackground, stoppedPids, toolShells, wakeBackground, type Runner } from "./claude/index.ts";
import { installService, loadConfig, parseArgs, pidAlive, reexec as realReexec, startFolderSession, upgradeHeld, upgradeLockPath, webRootFor, type Command, type Io } from "./cli/index.ts";
import { releaseBase } from "./core/index.ts";
import { Daemon, defaultDeps, InstalledClaudeCache, nodeLineageFs, nodeVersionFs, type DaemonDeps, type UpdateOptions } from "./daemon/index.ts";
import { buildHubConfig, startHub, type RunningHub } from "./hub/index.ts";
import {
  desktopNotify,
  hasSession,
  killPane,
  moveClientsBack,
  newSession,
  newWindow,
  paneSocket,
  paneState,
  paneText,
  paneWhere,
  pasteToPane,
  sendKeyToPane,
  setSessionOption,
  spawnDetached,
  terminalNotify,
  tmuxVersion,
} from "./mux/index.ts";
import { notifyChannels, parseSemver, writeFileAtomic, type Credentials, type DaemonConfig, type MeshPaths } from "./protocol/index.ts";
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
  /** Node's own flags, kept when the daemon re-executes itself. Default: `process.execArgv`. */
  execArgv?: readonly string[];
  /** RL-33: replace this process with `argv` (src/cli/reexec.ts); resolves only on the fallback path. */
  reexec?(argv: readonly string[], env: Record<string, string | undefined>): Promise<number>;
  /** Where SIGINT and SIGTERM arrive. Default: the process (tests: an EventEmitter). */
  signals?: Signals;
  /** Tests: daemon deps that replace the real ones (no `claude`, tmux or desktop calls). */
  overrides?: Partial<DaemonDeps>;
  /** Tests: called once the daemon listens. */
  onStarted?(ctx: { daemon: Daemon; restart(): void; upgradeHeld(): boolean }): void;
}

interface Signals {
  once(sig: "SIGINT" | "SIGTERM", fn: () => void): unknown;
  off(sig: "SIGINT" | "SIGTERM", fn: () => void): unknown;
}

/**
 * Wait until a signal or a restart request ends the daemon. `request` may fire before the wait
 * starts; the wait then ends at once. A restart ends it on the next turn of the event loop, so the
 * route's 202 is written before the server closes.
 */
export function stopWaiter(signals: Signals): { request(): void; wait(): Promise<"signal" | "restart"> } {
  let requested = false;
  let wake: (() => void) | undefined;
  return {
    request() {
      requested = true;
      wake?.();
    },
    wait: () =>
      new Promise((done) => {
        const sigs = ["SIGINT", "SIGTERM"] as const;
        const finish = (why: "signal" | "restart") => {
          for (const sig of sigs) signals.off(sig, onSignal);
          wake = undefined;
          done(why);
        };
        const onSignal = () => finish("signal");
        for (const sig of sigs) signals.once(sig, onSignal);
        wake = () => setImmediate(() => finish("restart"));
        if (requested) wake();
      }),
  };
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
      const stopping = stopWaiter(deps.signals ?? process);
      const lockFile = upgradeLockPath(p.stateDir);
      const held = () => upgradeHeld(lockFile, { now: Date.now, alive: pidAlive });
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
        update: updateOptions(config, env, p, deps.version, self[1] as string),
        // RL-44: the aide's folders and files.
        paths: p,
        deps: defaultDeps({
          listAgents: () => listAgents(),
          shells: (pids) => toolShells(pids),
          stopped: (pids) => stoppedPids(pids),
          paste: (pane, text, server) => pasteToPane(pane, text, server),
          paneText: (pane, server) => paneText(pane, server),
          // RL-67 REQ-DP-14: read before a paste, so an unsent draft is not sent with it.
          paneState: (pane, server) => paneState(pane, server),
          // RL-67 REQ-DP-8, REQ-DP-9: the code of `N`, with the PATH of the person's terminal and the daemon's own launch record.
          startSession: (o) =>
            startFolderSession({
              dir: o.dir,
              name: o.name,
              server: o.tmuxSocket ? { socketPath: o.tmuxSocket } : {},
              env: { ...env, ...(o.path ? { PATH: o.path } : {}) },
              claudeBin: env.MESH_CLAUDE_BIN || "claude",
              config,
              daemon: { launch: async (l) => ({ session: await o.launch(l) }) },
            }),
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
          // RL-46 REQ-PR-9: a confirmed `run` proposal: `mesh run <checkout folder> ... --no-tui`, detached.
          launchRun: (r) =>
            spawnDetached(self[0] as string, [
              self[1] as string,
              "run",
              r.repo,
              ...(r.step !== undefined ? ["--step", r.step] : []),
              ...(r.prompt !== undefined ? ["--prompt", r.prompt] : []),
              ...(r.label !== undefined ? ["--label", r.label] : []),
              "--no-tui",
            ]),
          // RL-1: headless steps run as `claude -p` under <stateDir>/runs.
          headless: processRunner,
          runsDir: `${p.stateDir}/runs`,
          claudeBin: env.MESH_CLAUDE_BIN || "claude",
          meshCommand: [self[0] as string, resolve(self[1] as string)],
          // MESH_BACKFILL=off: don't import past workflow runs (test daemons; privacy-minded setups).
          ...(env.MESH_BACKFILL === "off" ? { scanRuns: () => [] } : {}),
          // RL-33: `POST /local/restart` ends the wait below; a live upgrade lock holds new runs.
          restart: () => stopping.request(),
          upgradeHeld: held,
          // RL-44 REQ-AD-6: the `aide` key, read again at each ticket (pack add and model apply without a restart).
          readAideConfig: () => rawAide(p.daemonConfig),
          // RL-45 REQ-AS-2: the Claude the supervised aide runs (`MESH_CLAUDE_BIN`, else `claude`).
          claudeVersion: () => claudeVersion(run, env.MESH_CLAUDE_BIN || "claude"),
          // RL-57 §4.1: the Claude Code version each session runs and the one installed (same binary).
          versionFs: nodeVersionFs(),
          // RL-62 REQ-62-20: /proc and transcript heads link a `claude -p` child to its parent session.
          lineage: nodeLineageFs(),
          claudeSessionsDir: join(p.claudeConfigDir, "sessions"),
          installedClaude: new InstalledClaudeCache({ runner: run, bin: env.MESH_CLAUDE_BIN || "claude" }),
          // The plan usage, from the state folder: it has no project settings.
          planUsage: () => readPlanUsage(run, env.MESH_CLAUDE_BIN || "claude", p.stateDir, Date.now),
          // RL-45 REQ-AS-11: the supervised aide's tmux window, on the daemon's default tmux server.
          ...aideTmuxDeps(run),
          aideEndGraceMs: 5_000,
          ...deps.overrides,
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
      deps.onStarted?.({ daemon, restart: () => stopping.request(), upgradeHeld: held });
      const why = await stopping.wait();
      await daemon.stop();
      await solo?.hub.stop();
      store.close();
      if (why === "signal") return 0;
      // RL-33: come back as the installed mesh in this same process (same pid, terminal, unit), so
      // the service manager sees no stop and the runs and tmux servers this daemon started live on.
      const argv = [self[0] as string, ...(deps.execArgv ?? process.execArgv), self[1] as string, "up", ...args];
      io.err(`mesh: restarting the daemon in place (pid ${process.pid})`);
      try {
        return await (deps.reexec ?? ((a, e) => realReexec(a, e)))(argv, env);
      } catch (e) {
        io.err(`mesh: the daemon could not restart itself (${e instanceof Error ? e.message : String(e)}); start it again with: mesh up`);
        return 1;
      }
    },
  };
}

/**
 * RL-33: the daemon's release check: where (`MESH_RELEASE_URL`, else the releases of `MESH_REPO`) and
 * whether (off for `updateCheck: false`, `MESH_UPDATE_CHECK=off`, a source checkout, a version that
 * does not parse), cached in `<stateDir>/update.json`.
 */
export function updateOptions(config: DaemonConfig, env: Record<string, string | undefined>, p: MeshPaths, version: string, script: string): UpdateOptions {
  const offReason =
    config.updateCheck === false ? "config" : env.MESH_UPDATE_CHECK === "off" ? "env" : isSourceCheckout(script) ? "checkout" : parseSemver(version) ? undefined : "version";
  return { base: releaseBase(env), enabled: offReason === undefined, ...(offReason ? { offReason } : {}), cacheFile: join(p.stateDir, "update.json") };
}

/**
 * A mesh started from a source checkout (`src/main.ts`, or `dist/main.mjs` of a checkout; an `npm link`
 * install resolves to its checkout): the package root has `.git` or `src/main.ts`. The published
 * package has neither.
 */
export function isSourceCheckout(script: string): boolean {
  let real: string;
  try {
    real = realpathSync(script);
  } catch {
    return false;
  }
  const root = dirname(dirname(real));
  return existsSync(join(root, ".git")) || existsSync(join(root, "src", "main.ts"));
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

/** RL-49 REQ-TS-1: the tmux session of the supervised aide. The daemon never touches the session `mesh`. */
export const AIDE_TMUX_SESSION = "mesh-aide";

/** RL-49 REQ-TS-1: the `warning` of `openAideWindow` when the session option could not be set. */
const DOD_WARNING = `could not set detach-on-destroy off on ${AIDE_TMUX_SESSION}`;

/**
 * RL-45 REQ-AS-11, RL-49 REQ-TS-1 and REQ-TS-2: the tmux deps of the supervised aide, on the daemon's
 * default tmux server (no -L, no -S). `openAideWindow` puts the window `aide` in the aide's own
 * session `mesh-aide`: it makes the session (detached, with the option `detach-on-destroy off` as a
 * fallback) when it does not exist, else it adds the window. It makes no session `mesh`, adds no
 * window to another session and binds no key. Every later call for the launch passes the socket that
 * tmux reports for its pane. `killAideWindow` kills only a pane that is in the window `aide` of
 * `mesh-aide` (or, for a launch of 0.1.66 to 0.1.69, of `mesh`); before a kill that ends the session
 * `mesh-aide`, it moves the clients of that session back to their last session.
 */
export function aideTmuxDeps(runner: Runner = run): {
  tmuxVersion(): Promise<string | undefined>;
  openAideWindow(a: { cwd: string; argv: string[] }): Promise<{ pane: string; tmuxSocket?: string | undefined; warning?: string | undefined }>;
  killAideWindow(pane: string, socket: string | undefined, legacy?: boolean): Promise<boolean>;
  releaseAideClients(pane: string, socket: string | undefined): Promise<number>;
} {
  const o = { runner };
  const on = (socket: string | undefined) => ({ runner, ...(socket ? { socketPath: socket } : {}) });
  /** RL-49 REQ-TS-2, the client move rule: only when the end of the pane ends the session `mesh-aide`. */
  const moveRule = async (where: { session: string; window: string; windows: number } | undefined, so: { runner: Runner; socketPath?: string }): Promise<number> => {
    if (where?.session !== AIDE_TMUX_SESSION || where.window !== "aide" || where.windows !== 1) return 0;
    return await moveClientsBack(AIDE_TMUX_SESSION, so);
  };
  return {
    tmuxVersion: () => tmuxVersion(o),
    async openAideWindow(a) {
      const spec = { name: "aide", cwd: a.cwd, argv: a.argv };
      let pane: string;
      let warning: string | undefined;
      if (await hasSession(AIDE_TMUX_SESSION, o)) {
        pane = await newWindow(AIDE_TMUX_SESSION, spec, o);
      } else {
        let made: string | undefined;
        try {
          made = await newSession(AIDE_TMUX_SESSION, spec, o);
        } catch (e) {
          // REQ-TS-1 step 3: the session was made between has-session and new-session; add the window once.
          if (!(e instanceof Error && e.message.includes("duplicate session"))) throw e;
        }
        if (made === undefined) {
          pane = await newWindow(AIDE_TMUX_SESSION, spec, o);
        } else {
          pane = made;
          if (!(await setSessionOption(AIDE_TMUX_SESSION, "detach-on-destroy", "off", o))) warning = DOD_WARNING;
        }
      }
      const tmuxSocket = await paneSocket(pane, o);
      return { pane, ...(tmuxSocket ? { tmuxSocket } : {}), ...(warning ? { warning } : {}) };
    },
    async killAideWindow(pane, socket, legacy = false) {
      const so = on(socket);
      const w = await paneWhere(pane, so);
      if (!w || w.window !== "aide" || !(w.session === AIDE_TMUX_SESSION || (legacy && w.session === "mesh"))) return false;
      await moveRule(w, so);
      return await killPane(pane, so);
    },
    async releaseAideClients(pane, socket) {
      const so = on(socket);
      return await moveRule(await paneWhere(pane, so), so);
    },
  };
}

/** RL-44: the raw `aide` value of daemon.json (undefined: no key). */
function rawAide(file: string): unknown {
  try {
    return (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>).aide;
  } catch {
    return undefined;
  }
}
