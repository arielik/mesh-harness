# Plan: "update available" notice and in-place upgrade in the mesh terminal UI (RL-33)

Status: proposed, revision 2, 2026-12-11. Written against v0.1.50 (commit 28c8487). No code is changed by this plan.
Revision 2 answers review r1 (`docs/plans/reviews/2026-12-11-tui-update-available-r1.md`, changes requested); the table at the end says where each finding went.
Target release: 0.1.51. Would become spec `docs/specs/RL-33.md` with the usual impl and test plans under `docs/specs/plans/`.

## Summary

When a newer mesh-harness release exists, the `mesh` terminal UI shows one green line above its key hints:

    ▲ mesh 0.1.52 is available (this is 0.1.50) · Ctrl+R upgrades and restarts mesh

Ctrl+R asks once, then mesh downloads the release package, checks its SHA-256, installs it into the prefix the running
mesh came from, restarts the daemon, refreshes the hooks, and replaces the terminal UI process with the new version.
The same thing is a command, `mesh upgrade` (`--check` to only look), so it can be scripted and tested.

Key decisions:

1. The **daemon** looks for releases (once per machine, every 6 hours, cached); the TUI only reads `GET /local/status`.
2. The source is one small release asset, `mesh-harness.json`, fetched through GitHub's `releases/latest/download/` redirect. No GitHub API, so no API rate limit and no token.
3. The **CLI** does the upgrade (`src/cli/upgrade.ts`); the daemon never spawns npm (the `processes-only-in-adapters` boundary rule forbids it anyway).
4. A daemon on a team hub is offered a release only when the hub already runs that version or a newer one. In Solo there is no gate.
5. Only an install made by the installer or npm into a prefix the person owns upgrades itself. A source checkout, a linked install, a system prefix and any other layout get the notice with a "do it yourself" text, never a failing key.
6. The key is **Ctrl+R**, with one confirm step. The TUI leaves the alternate screen for the upgrade, so progress and errors are plain terminal lines.
7. The daemon and the TUI both come back **in place** with `process.execve` (same process id, same terminal, same tmux pane, same systemd unit). The daemon is never restarted through `systemctl` or `launchctl` by a 0.1.51 mesh, because that kills the headless runs and tmux servers the daemon started. Where Node has no `execve` (22.13 and 22.14) the process starts the new mesh as a child and waits for it.
8. A lock file stops two upgrades at once and holds new headless runs and launches for the minute the package is being replaced. Runs in flight are not touched: the daemon re-executes itself and loads them again.
9. A failed install rolls back to the previous package; nothing is rolled back after the daemon has restarted. The upgrade ignores Ctrl+C and a closed terminal while it installs, and a later `mesh upgrade` repairs an install that was cut short.
10. The release workflow gains `SHA256SUMS` and `mesh-harness.json`; `scripts/install.sh` verifies the checksum too.
11. A terminal UI left open while mesh was upgraded elsewhere (another window, a shell, the installer) says so and reloads with the same key.

## Goals and non-goals

Goals

- G1. A person who keeps `mesh` open learns that a newer release exists without running anything.
- G2. One key press (plus one confirm) brings the terminal UI and the daemon behind it to that release, with no manual reinstall.
- G3. The same upgrade is a CLI command with exit codes and JSON output.
- G4. Nothing breaks for people who are offline, behind a mirror, on a source checkout, or who do not want the check.
- G5. An upgrade that fails leaves a working mesh.

Non-goals

- Upgrading the team hub (a server, often a container; see `docs/guide/operations.md` "Upgrading the hub"). The notice only waits for it.
- Unattended upgrades. mesh never upgrades without the person pressing the key or running the command.
- Signed releases. The SHA-256 comes from the same release as the package: it catches a damaged or truncated download and a mirror out of step, not a compromised release. Signing (GitHub artifact attestations) is a later change.
- Covering the dependencies. The package ships no lockfile (`pnpm-lock.yaml` is not in `files`), so npm resolves the seven dependencies from the npm registry at install time, as with `install.sh` today. The checksum does not cover them. The upgrade runs npm with `--ignore-scripts` so none of them runs code at install time (none has an install script at 0.1.50; the spec confirms it against the installed tree). Bundling them is a later phase.
- Mouse support. The TUI has no mouse handling and no focus that could rest on a footer line, so "select the notice" is the key, not a click.
- Windows. `installService` already supports only Linux and macOS.
- Restarting open Claude Code or OpenCode sessions. They keep the hooks and the `mesh mcp` process they started with, as after any update today.
- Downgrades and version pins. `mesh upgrade` installs the newest release it may, and refuses a package older than the installed one: the daemon store refuses a database migrated by a newer mesh (F-21), so an older daemon would not start. A given release is still installed with the installer and `MESH_VERSION`.

## Current state (verified in the code at v0.1.50)

| # | Fact | Where |
|---|---|---|
| F-1 | `runTui(client, {header, env})` reads keys in raw mode in `onKey`. Keys in use: `q`, `\x03` (Ctrl+C), `o`, `m`, `p`, `g`, `r`, `a`, `n`, `s`, `L`, `d`, `u`, `\r`, arrows and `j`/`k`. `\x12` (Ctrl+R) is unused. While a `prompt` (say, labels) is open, a control byte other than Enter, Esc, Ctrl+C and Backspace is ignored. | src/cli/tui/tui.ts (`runTui`, `onKey`) |
| F-2 | `draw()` picks one of five views: `renderOffers`, `renderPulses`, `renderMachines`, `renderGoals`, `render` (sessions). Two inline "loading…" frames for pulses and machines are built in `draw()` itself. It passes `color: true` always; nothing reads `NO_COLOR`. | src/cli/tui/tui.ts `draw` |
| F-3 | Sessions view: body, one empty line, the hints line (`⏎ jump · s say · … · q quit`, dim), then a failed-delivery line and the `status` line **below** the hints. Goals view: body, one empty line, its hints, status below. Offers, pulses and machines views: status **above** the footer, the footer (`OFFERS_FOOTER`, `PULSES_FOOTER`, `MACHINES_FOOTER`) last, no empty line. Only the sessions view uses colour (`C.yellow`, `C.red`, `C.dim`, `C.bold`, `C.inverse`; `C.green` is defined and unused). | src/cli/tui/render.ts |
| F-4 | `leave()` (alternate screen off, raw mode off) and `enter()` already bracket a child that takes the terminal (`jump` attaching a background session with `spawn(..., {stdio: "inherit"})`). | src/cli/tui/tui.ts `jump`, `enter`, `leave` |
| F-5 | The TUI header is `mesh ${c.version} · ${USER}`; `hubLabel(status)` is appended. The TUI calls `client.status()` every fifth 1 s tick. | src/cli/mesh-commands.ts `tuiCommand`; tui.ts `refresh` |
| F-6 | `GET /local/status` returns `{...daemon.status(), host}` (`hub, mode, user, outbox, queued, offlineSince, hubUrl, error, oldHooks, oldPlugin, fleetPaused`). It has **no version and no pid**. `GET /local/health` returns `{ok, port, sessions}`. Every `/local/*` route needs the key header and refuses browser origins (`guard`). | src/daemon/daemon.ts `handle`, `status`, `guard`; src/cli/client.ts `DaemonStatus` |
| F-7 | The daemon knows its version (`Daemon.version`, from `pkg.version` in src/main.ts; `"dev"` when not given). `DaemonDeps` already has `fetch?`, `now()`, `log()`, `after?()` for injection. The daemon does **not** know its hub's version: nothing in src/daemon or src/cli reads the hub's `/healthz`. | src/daemon/daemon.ts `DaemonDeps`, `defaultDeps`; src/daemon/hub-link.ts |
| F-8 | The hub's `GET /healthz` is public and returns `{ok, version, schema, features, paused}` (from 0.1.30). | src/hub/app.ts `liveness` |
| F-9 | `mesh up` runs the daemon in the foreground until SIGINT or SIGTERM, then `daemon.stop()`, the Solo hub's `stop()`, `store.close()`. The Solo hub runs inside the daemon process (`startSolo`). `mesh up --install` writes `~/.config/systemd/user/mesh.service` (`ExecStart=<node> <script> up`, `Restart=on-failure`, `RestartSec=3`) or the launchd agent `dev.mesh-harness.daemon` (`KeepAlive` true). `<script>` is `process.argv[1]` as started, normally the bin link `<prefix>/bin/mesh`, which stays valid across an npm reinstall. The unit sets no `KillMode`, so the systemd default `control-group` applies: stopping or restarting the unit signals every process in its cgroup, not only the daemon. | src/main.ts `up`, `startSolo`; src/cli/service.ts `systemdUnit`, `launchdPlist`, `installService`, `LAUNCHD_LABEL` |
| F-10 | A daemon that starts loads the headless runs that are still alive (`this.runs?.load()` in `Daemon.start`). A run's `mcp.json` names `meshCommand` = node plus the resolved script path. Runs are started from inside the daemon: `processRunner.start` spawns a waiter with `detached: true`, which spawns `claude -p` the same way. `detached` gives a new session, not a new cgroup, so under the systemd unit these processes are in the unit's cgroup and a `systemctl --user restart mesh.service` kills them (F-9). The same holds for a tmux server created by `launchStep` (`mesh run … --no-tui` through `spawnDetached`, then `newSession`) when none was running. "A restarted daemon adopts runs" is therefore true only when the daemon process is replaced without the unit being stopped. `install.sh` restarts the unit today. | src/daemon/daemon.ts `start`; src/claude/headless.ts `processRunner`, `WAITER`; src/main.ts `launchStep`, `meshCommand`; src/mux/tmux.ts `newSession`; scripts/install.sh |
| F-11 | `scripts/install.sh` downloads `https://github.com/$MESH_REPO/releases/latest/download/mesh-harness.tgz` (or `/releases/download/v$MESH_VERSION/…`, or `MESH_PACKAGE`), runs `npm install --global --prefix "$PREFIX" --no-fund --no-audit --loglevel=error`, then for an existing setup runs plain `mesh setup` and restarts the systemd unit (`systemctl --user restart mesh.service`) or the launchd agent (`launchctl kickstart -k`). A foreground daemon is only told about. No checksum. | scripts/install.sh |
| F-12 | The release workflow packs with `pnpm pack`, smoke-tests the package through `install.sh` with `MESH_PACKAGE`, and uploads `mesh-harness-X.Y.Z.tgz`, `mesh-harness.tgz`, `install.sh`. | .github/workflows/release.yml |
| F-13 | An npm prefix install is `<prefix>/bin/mesh -> ../lib/node_modules/mesh-harness/dist/main.mjs`. The build is one file of mesh's own code, `dist/main.mjs`, but it is **not self-contained**: tsdown leaves the dependencies external, and the file imports `hono`, `@hono/node-server`, `@modelcontextprotocol/sdk`, `openid-client`, `yaml` and `zod` statically, and `pg`, `node:sqlite` and `zod` lazily, from `<package>/node_modules` (108 packages installed at 0.1.50). Static imports are loaded when a process starts; code inside a dependency can still load more of its own files later (the MCP SDK's validator, for one). npm replaces that whole tree during an upgrade. `webRootFor` already resolves the bin link with `realpathSync`. | tsdown.config.ts; dist/main.mjs import lines; src/cli/commands.ts `webRootFor` |
| F-14 | `HOOKS_VERSION` is 3. `mesh setup` rewrites hooks, MCP registration and skills; without `--agent` it sets up Claude Code only. `mesh doctor` and `status().oldHooks` count open sessions on older hooks. Hooks are `curl -m 2` posts (async) and one HTTP `Stop` hook with a 3 s timeout, so a daemon that is down for a few seconds loses those events and blocks nothing. | src/protocol/hooks.ts; src/claude/installer.ts; src/cli/mesh-commands.ts `setupCommand`, `doctorCommand` |
| F-15 | `compareVersions` compares three numeric parts and ignores pre-release tags. | src/claude/version.ts |
| F-16 | Module boundaries: `daemon` may import `protocol, core, store, claude, mux` and may not import `node:child_process`; `cli` may import `protocol, core, claude, opencode, mux, auth` and may spawn; `src/main.ts` wires both. | .dependency-cruiser.cjs |
| F-17 | Every `MESH_*` name in the source must be in `MESH_ENV_RESERVED` (a test checks it); `MESH_PACKAGE`, `MESH_PREFIX`, `MESH_REPO`, `MESH_VERSION` and `MESH_NO_SETUP` are already there. Every command needs a `help` text (`test/cli-help.test.ts`). `schemas/` is generated from `jsonSchemas()` and `hubOpenApi()` by `scripts/schemas.ts` and checked for drift by `test/schemas.test.ts`; the local daemon API is not part of it. `--remote-stop` (on or off) is parsed by `onOff`, a closure inside `setupCommand`'s `run`. | src/core/profiles.ts; src/core/profiles.test.ts; src/protocol/json-schema.ts; scripts/schemas.ts; src/cli/mesh-commands.ts |
| F-18 | `process.execve(file, args, env)` exists on Node 24 (checked on 24.22.2: the process id is kept and no warning is printed). `args[0]` is the new program's argv[0]. Terminal state carries over: raw mode set before the call is still set in the new program, and `process.on("exit")` handlers do not run (the reviewer checked both under a pty). Node's documentation dates it to 22.15.0 and 23.11.0, marks it experimental and says it is not available on Windows. `package.json` allows Node 22.13 or later in the 22 line and 24 or later, so 22.13 and 22.14 lack it. | Node docs; package.json `engines`; review r1 |
| F-19 | A headless offer does not always go through the queue: `handleOffer` starts the run at once when there is room (`this.hasRoom() ? this.beginStart(runId) : undefined`, then `start`). Only a run that found no room waits for the queued loop, which is where the `fleetPaused` check is. A launch for an offer is the `this.deps.launchStep?.(…)` call in the daemon's offer handling, next to the `maxSessions` check that ends in `listed()`. | src/daemon/runs.ts `handleOffer` and the queued loop; src/daemon/daemon.ts (the `launchStep` call) |
| F-20 | `up` is a constant inside src/main.ts, and that file calls `dispatch(process.argv…)` when it is imported, so a test cannot import the daemon wiring; existing tests start `src/main.ts` as a child process. `cli` may not import `daemon`, `store` or `hub`. | src/main.ts; test/m46-ops.test.ts; .dependency-cruiser.cjs |
| F-21 | A store refuses a database whose schema is newer than its own: `database … has schema version <n>, newer than this mesh (<m>)`. | src/store/db.ts |
| F-22 | `<stateDir>/daemon.log` exists only for the launchd agent (the plist's `StandardOutPath`). The systemd unit logs to the journal; a foreground daemon logs to its terminal. | src/cli/service.ts `launchdPlist`; src/main.ts |

## Design

### 1. Version discovery

**Who checks: the daemon.** It is the one long-lived process per machine, it already has an injected `fetch`, clock and log, and every TUI (there can be several: one per tmux session) reads the same answer from `GET /local/status`, which the TUI polls anyway (F-5). A TUI that checked for itself would repeat the request per window and would need its own cache.

The check logic is pure and shared: `src/core/update.ts` exports `checkRelease({fetch, base, tag?, timeoutMs})` and `decideUpdate({current, latest, hubVersion, mode})`, used by the daemon on its timer and by `mesh upgrade` when it must look for itself (no daemon running, or `--version`).

**Source: the release manifest.** One request:

    GET <base>/latest/download/mesh-harness.json        (redirects followed)

`<base>` is `MESH_RELEASE_URL` when set, else `https://github.com/<MESH_REPO or arielik/mesh-harness>/releases`. A given release is `<base>/download/v<version>/mesh-harness.json`. This is the web download path, not `api.github.com`: it needs no token and is not under the 60-requests-per-hour API limit that machines behind one NAT address share. A team that mirrors releases serves the same two paths from any static web server and sets `MESH_RELEASE_URL`. The base must be `https:`; `http:` is accepted only for a loopback host (the tests use it). Over plain http anyone on the path could rewrite the manifest and the package together, and the checksum would still pass. A mirror is trusted like the code it serves, and the docs say so.

The manifest (new release asset, see section 5):

```ts
// src/protocol/update.ts
export const ReleaseManifest = z.object({
  version: z.string().regex(SEMVER),                                   // "0.1.52"
  package: z.string().regex(/^mesh-harness-[0-9A-Za-z.+-]+\.tgz$/),    // a file name, never a URL or a path
  sha256: z.string().regex(/^[0-9a-f]{64}$/),                          // of that file
  hooksVersion: z.number().int(),                                      // HOOKS_VERSION of that release
  schema: z.number().int().optional(),                                 // HubStore.SCHEMA_VERSION, for information
  engines: z.string().optional(),                                      // package.json engines.node of that release
  publishedAt: z.string().optional(),
});
```

Unknown keys are dropped. The package URL is always built by the client from `<base>/download/v<version>/<package>`, so a manifest cannot point the download somewhere else.

**How often.** First check 60 s after the daemon starts, then every 6 hours with up to 10 minutes of random delay. The result is cached in `<stateDir>/update.json` (`{checkedAt, base, manifest, hubVersion?, error?}`, written with `writeFileAtomic`); a daemon that starts with a cache younger than 6 hours for the same `base` uses it and schedules the next check for when it turns 6 hours old, so a restart loop never becomes a request loop. `POST /local/update-check` (Ctrl+R with no notice, `mesh upgrade --check`) checks now, at most once per 60 s.

**Timeouts and failure.** 10 s for the manifest, 5 s for the hub's `/healthz`. The request carries `User-Agent: mesh-harness/<version>` and nothing else: no machine id, no user, no hub address. A failure (no network, DNS, 404, a manifest that does not parse) is not shown in the TUI. The daemon logs `update check failed: <reason>` once per run of failures, retries after 10 minutes, then 1 hour, then at the normal interval, and keeps showing a cached result that is under 7 days old. `mesh upgrade --check` prints the error and exits 1.

**Offline and air-gapped.** Nothing appears and nothing blocks; the timer is `unref`'d. With a mirror, set `MESH_RELEASE_URL`. The check uses Node's `fetch`, so it follows the same proxy and CA settings as the hub link (`trustSystemCertificates` in src/main.ts; `NODE_USE_ENV_PROXY=1` on Node 24).

**Opt-out.** `updateCheck: false` in `daemon.json` (new key, default true, set with `mesh setup --update-check on|off`, shown by `mesh status`), or `MESH_UPDATE_CHECK=off` in the daemon's environment (same spelling as `MESH_BACKFILL=off`). Either one: the daemon makes no request, `status.update` is absent, the TUI shows no notice. `mesh upgrade` typed by hand still works. The daemon also makes no check when it runs from a source checkout (section 5, install kinds) or its version does not parse (`"dev"`).

**Comparing versions.** New `compareSemver(a, b)` in `src/protocol/update.ts` follows semver precedence, pre-release tags included (`0.2.0-rc.1 < 0.2.0`); build metadata is ignored; a string that does not parse compares as "unknown" and never produces a notice. `compareVersions` in src/claude/version.ts stays as it is for Claude Code versions. Rules:

- A notice needs `target > current`, strictly.
- A pre-release is never offered: a manifest whose `version` has a pre-release tag is ignored (GitHub's `latest` never is one; a mirror might be).
- Running a pre-release of X offers X when X is released.
- A local build that is newer than the latest release (`0.1.53` installed from a tarball while latest is `0.1.52`) gets no notice. mesh never offers a downgrade.
- A source checkout has a real version in `package.json`, so it is recognised by its layout, not its version (section 5).

### 2. Compatibility gating

**A daemon on a team hub is not offered a version newer than its hub.** The documented order is hub first, then daemons (docs/guide/operations.md, "Why the hub first: a newer CLI sends what an older hub refuses"), and the person at the terminal usually cannot upgrade the hub. So, on each check, a daemon in mode `team` also reads `GET <hubUrl>/healthz` (public, F-8) and `decideUpdate` returns:

| Mode | Hub version H | Result |
|---|---|---|
| `solo` or `none` | not used | `target = latest` |
| `team` | `latest <= H` | `target = latest` |
| `team` | `H < latest`, or unknown (hub offline, or older than 0.1.30) | held: `held: "hub"`, no `target` |

A held update shows a dim line with no key (section 3) so the person knows why nothing is offered. `mesh upgrade --force` installs the latest release anyway and says what it skipped.

A hub that runs a version between the daemon's and the latest does not get its daemons a "middle" release offered in this version: the update is held until the hub reaches the latest release (see Later phases).

**Without a daemon** (`mesh upgrade` when nothing answers on the port) the CLI finds the gate's input itself: team credentials from `loadCredentials` mean mode `team` and give the hub URL for `/healthz`; no team credentials mean no gate.

**The Solo hub** lives in the daemon process (F-9), so it is upgraded by the same restart; its database is migrated forward at start, as on any update today.

**Hooks.** The manifest carries the release's `hooksVersion`. The upgrade always refreshes the setup (section 5, step 8), so new hooks are in place for sessions started afterwards. When `hooksVersion` is higher than the running `HOOKS_VERSION`, the confirm line and the result say so: open sessions keep their old hooks until they are restarted, and the count is the daemon's existing `oldHooks`.

**Migrations.** A release that migrates `daemon.db` or the Solo hub database cannot be rolled back once the new daemon has started (F-21). The upgrade therefore verifies the new package before it restarts the daemon and never rolls back after (section 5).

**Node.** The manifest carries the release's `engines` string. Before anything is installed the upgrade checks it against the Node of the upgrading process and the Node of the daemon (new `status.node`; the service unit pins its own Node path, which can differ), and refuses when either is too old: `mesh 0.1.60 needs Node <engines>; the daemon runs v22.13.1`. The check understands the forms the project uses (`^x.y.z`, `>=x`, joined by `||`); a string in another form is not checked.

### 3. The notice

The TUI builds one notice line per draw from `DaemonStatus.update`, its own version (`CliEnv.version`), the daemon's version (new `DaemonStatus.version`) and its own install kind (computed once at start). New pure function `updateNotice(n, width, color)` in src/cli/tui/render.ts returns the line or undefined. Cases, first match wins:

| Case | Condition | Text at width 70 or more | Colour |
|---|---|---|---|
| window behind | daemon version > TUI version | `▲ this window runs 0.1.50, mesh is 0.1.52 · Ctrl+R reloads it` | green, bold |
| daemon behind | daemon version < TUI version | `▲ the daemon runs 0.1.50, this mesh is 0.1.52 · Ctrl+R restarts it` | green, bold |
| available | `target` > TUI version, install upgrades itself | `▲ mesh 0.1.52 is available (this is 0.1.50) · Ctrl+R upgrades and restarts mesh` | green, bold |
| manual | `target` > TUI version, install does not upgrade itself | `▲ mesh 0.1.52 is available (this is 0.1.50) · this install does not upgrade itself (<kind>)`, where `<kind>` is `source checkout`, `system install`, `run as root` or `not installed by npm` | green |
| held | `held: "hub"` and `latest` > TUI version | `mesh 0.1.53 is available · it waits for your hub (0.1.51) to be upgraded` | dim |
| none | otherwise | no line | |

"window behind" covers every terminal UI that was open while mesh was upgraded somewhere else: a second window (one per tmux session is normal), `mesh upgrade` from a shell, the installer. Without it such a window would match no case once the daemon is current, and would run old code for as long as it stays open. "daemon behind" covers a mesh updated by hand whose daemon was never restarted (most often a source checkout after a build), and an upgrade whose restart step failed: the same key finishes the job. Both work for every install kind.

**Colour.** Green (`C.green`, already defined, F-3): yellow means "needs you" and red means "stalled" in this UI, and an update is neither. Bold where a key acts. Without colour the line is the same text; the `▲` marker keeps it findable. Colour is on unless `NO_COLOR` is set to a non-empty value or `TERM` is `dumb`: `runTui` computes `color` from `opts.env` once and uses it for the notice and for the sessions view, which hard-codes `color: true` today (F-2).

**Placement.** The line directly above the key hints, or above the status line on the three panels whose status sits above the footer; nothing else changes height:

| Panel | Today (bottom lines) | With a notice |
|---|---|---|
| sessions (`render`) | body, empty line, hints or input prompt, failed-delivery line, status | the empty line becomes the notice |
| goals (`renderGoals`) | body, empty line, hints, status | the empty line becomes the notice |
| offers, pulses, machines (`renderOffers`, `renderPulses`, `renderMachines`) | body, status, footer | body, notice, status, footer; the body gives up one line |
| pulses and machines "loading…" frames in `draw()` | built inline | built by a small helper in render.ts with the same order |

The status line keeps its place on each panel (below the hints on sessions and goals, above the footer on the other three), so the existing contract "the footer is the last line and a status, when given, the one above it" holds. The hints and footer texts do not change: the notice names its own key, and the sessions hints are already longer than 100 columns.

**Narrow terminals.** The text is chosen by width, then cut with the existing `clip`:

- 70 columns or more: the full text above.
- under 70: a short form, cut with `clip` when even that is too long: `▲ mesh 0.1.52 available · Ctrl+R upgrade`; window behind `▲ mesh is 0.1.52 · Ctrl+R reload`; daemon behind `▲ daemon on 0.1.50 · Ctrl+R restart`; manual `▲ mesh 0.1.52 available`; held `mesh 0.1.53 waits for your hub`.
- under 8 rows: no notice; sessions come first.

With no notice every view renders byte for byte as today, so the existing snapshots do not change.

### 4. The key and the flow

**Key: Ctrl+R (`\x12`).** It is free in the TUI (F-1) and distinct from `r` (reconcile and refresh, sessions panel only), and "R" reads as restart. In raw mode the terminal delivers the byte to mesh; tmux and GNU screen bind nothing to it outside their prefix, and the common terminal emulators pass it through. Only the byte `\x12` is accepted: the extended encodings some terminals can be switched to (CSI-u, modifyOtherKeys) are not sent unless a program asks for them, and the TUI does not. It works on every panel, because it is handled before the panel branches in `onKey`; it does nothing while a say or labels prompt is open (F-1). No second key: one binding to document and test.

**What Ctrl+R does**

| State | Effect |
|---|---|
| window behind | re-executes the TUI at once (section 5, step 10): no confirm, no lock, nothing installed |
| available | opens the confirm line |
| daemon behind | opens the confirm line for a restart only (`Restart the daemon on mesh 0.1.52? It runs 0.1.50. ⏎ restart · Esc cancel`) |
| manual | status: the full text for this install kind (section 5) |
| held | status: `mesh 0.1.53 waits for your hub (0.1.51). Upgrade the hub first, or run: mesh upgrade --force` |
| none | status `checking for updates…`, then `POST /local/update-check`; then the notice appears, or status `mesh 0.1.50 is the latest release`, or `could not check for updates: <reason>`, or, from the 409's `reason`: `update checks are off (mesh setup --update-check on)`, `update checks are off (MESH_UPDATE_CHECK=off)`, `a source checkout is not checked for updates` |
| a daemon with no `version` in its status (older than 0.1.51) | status `this daemon is older than 0.1.51; restart it with: mesh upgrade --restart`. The TUI never takes the service-manager path of section 5 |

**Confirm: yes, one step.** The upgrade restarts the daemon and replaces the UI, and Ctrl+R is one slip away from `r`. The hints line is replaced (like the say prompt) by:

    Upgrade mesh 0.1.50 → 0.1.52 and restart the daemon? 2 headless runs keep running. ⏎ upgrade · Esc cancel

The middle sentence appears only when the daemon reports live runs (`GET /local/runs`); with newer hooks it reads `Hooks change (v3 → v4): open sessions keep theirs until restarted.` Enter starts; Esc, Ctrl+C or any other key cancels.

**Progress and errors.** On Enter the TUI stops its timers, calls `leave()` (F-4) and runs the upgrade in the normal screen, where each phase prints a line and npm's own output is visible if it fails:

    Upgrading mesh 0.1.50 → 0.1.52 in /home/ann/.local
    ✓ downloaded mesh-harness-0.1.52.tgz (1.4 MB), sha256 ok
    ✓ installed
    ✓ daemon restarted (in place, pid 4242), now 0.1.52
    ✓ setup refreshed (hooks v3, MCP server, skills)
    Restarting the mesh terminal UI…

Success: the TUI re-executes itself (section 5, step 10) and the new TUI opens with the new version in its header. Failure: the error and what state mesh is in (for example `npm install failed; mesh 0.1.50 is still installed and running`), then `Press any key to go back to mesh.`; a key press calls `enter()`, restarts the timers and puts the one-line reason in `status`. The lines stay in the terminal's scrollback after mesh quits.

**Interrupts.** After `leave()` the terminal is in cooked mode, so Ctrl+C would signal the whole foreground process group, npm included, and closing the pane would send SIGHUP. From the lock (step 2) to its release, the upgrading process ignores SIGINT, SIGHUP and SIGTERM and answers the first with one line, `upgrade in progress; it cannot be interrupted safely`; npm is started in its own process group so the terminal's signals do not reach it; output errors after a closed terminal are swallowed. The same holds for `mesh upgrade` in a shell. What a kill -9 or a power cut leaves behind is repaired by the next run (section 5, "Recovery").

**Headless runs in flight** keep running. The daemon is restarted in place (section 5, step 7): its process re-executes itself, so the service manager sees no stop, no cgroup and no process group is signalled, and the new daemon loads the runs that are alive (F-10). That is why a 0.1.51 mesh never restarts the unit: `systemctl --user restart mesh.service` would kill every run, and any tmux server the daemon had created for a launched step, with all the Claude sessions in it. During the upgrade the daemon starts no headless run, queued or newly offered, and launches no session for an offer (the lock, section 5), so nothing starts while the package files are being replaced. A run that ends during the few seconds the daemon is down is closed when the new daemon loads it. A run's waiter process that was alive across the re-execution is left as a zombie entry when it ends, until the daemon itself ends: the new program does not know its old children. That is accepted; it costs one process-table entry per such run.

**Open Claude Code and OpenCode sessions** are not touched. Their hooks keep posting to the same port with the same key; events sent during the restart gap are lost and nothing blocks (F-14). Their `mesh mcp` processes are the old version and stay so; they keep talking to the new daemon, as after an `install.sh` update today. They are not immune to the upgrade, though: the dependencies they loaded from `node_modules` were replaced under them (F-13), and a dependency that loads one of its own files for the first time after the swap gets the new copy. This is the installer's behaviour today as well; the manual check before release includes an MCP tool call from a session opened before the upgrade, and bundling the dependencies (Later phases) removes the cause. Sessions on older hooks are counted by `oldHooks`; when the count is above zero after the upgrade, the new TUI's first status line is `Upgraded to mesh 0.1.52. 3 open sessions keep their old hooks until you restart them.`; otherwise `Upgraded to mesh 0.1.52.` The upgrade passes the old version in `MESH_UPGRADED_FROM` to the re-executed TUI, which reads it and deletes it from `process.env` at once, so it never reaches `jump`, `mesh run` or any other child.

**The Solo hub** stops and starts with the daemon. The TUI's goals, pulses and offers panels are empty for those seconds, as during any daemon restart.

### 5. The upgrade mechanism

New `src/cli/upgrade.ts` has two entry points with injected `deps = {fetch, spawn, now, io, env, paths, self, client?}`:

- `install(opts, deps)`: steps 1 to 9 below. Only for a `prefix` install.
- `restartOnly(opts, deps)`: steps 2, 7, 8 and 9. For **every** install kind, a source checkout included; it needs only a daemon that answers `POST /local/restart`. This is "daemon behind" in the TUI and `mesh upgrade --restart`.

Both take the lock, and the installed version (the `version` in the package's `package.json` on disk) is read only while holding it, so it is never read from a folder npm is still writing. `mesh upgrade` and the TUI call the same functions. They are written in TypeScript, not by calling `install.sh`, so that they can verify, lock, roll back and be tested with fakes. Child processes are started by a small wrapper in this file (`cli` may spawn, F-16), because npm must run in its own process group, which the shared `Runner` does not offer.

**Install kinds.** `installInfo(script)` resolves `realpathSync(process.argv[1])` and classifies:

| Kind | Rule | Self-upgrade | Text when refused |
|---|---|---|---|
| `prefix` | the real path is `<prefix>/lib/node_modules/mesh-harness/dist/main.mjs`, and `<prefix>/lib/node_modules` and `<prefix>/bin` are owned by the current user and writable, and that user is not root | yes | |
| `checkout` | the package root has `.git` or `src/main.ts`. An `npm link` install resolves to its checkout and lands here | no | `mesh runs from a source checkout (<root>). Update it with git and pnpm build.` |
| `root` | the process runs as uid 0, whatever the layout (a root-owned `/root/.local` in a container, say) | no | `mesh does not upgrade itself when run as root. Update it the way it was installed.` |
| `system` | the `prefix` layout, but not owned by the current user or not writable | no | `mesh is installed under <prefix>, which you cannot write. Update it the way it was installed, or install your own copy: see docs/guide/install.md.` |
| `other` | anything else (Homebrew, Nix, pnpm or yarn global, an `npx` cache, a container image) | no | `mesh was not installed by its installer or npm (<path>). Update it with the tool that installed it.` |

The rule is positive: only the one layout `install.sh` and `npm install -g` produce upgrades itself. The prefix is always the detected one; `MESH_PREFIX` is not read, so an upgrade can never land beside the running install. `npm` is the one next to `process.execPath`, else the one on `PATH`; without npm the upgrade refuses before it changes anything.

**Steps**

1. **Plan.** Classify the install; refuse with the text above (exit 3) unless `prefix`. Find the target:
   - Normally: the newest release the gate of section 2 allows (`--force` skips the gate). The version comes from the daemon's `status.update.target` when that is under 10 minutes old, else from a fresh `checkRelease`. Either way the upgrade then fetches `<base>/download/v<target>/mesh-harness.json` **itself**, with the base of its own environment, and requires `manifest.version === target`: the notice is only a hint, and the manifest the download is checked against always comes from the place the package comes from. When the daemon's `update.base` differs from the CLI's, one line says so (`the daemon checks <A>; installing from <B>`). A base without that release ends here: `release 0.1.52 was not found at <base>`, exit 1.
   - `--package FILE`: a local `.tgz`, for tests, the release workflow and machines without a route to any release host. The version and name are read from `package/package.json` inside the tarball (`tar -xzOf`) before anything else; the name must be `mesh-harness`. There is no manifest and no checksum, and no gate (the person holds the file). The same version as the installed one is a reinstall and says so.
   - A target older than the installed version is refused in every case: `mesh 0.1.50 is older than the installed 0.1.52; mesh does not downgrade (use the installer with MESH_VERSION, and expect to restore the daemon database)`, exit 2.
   - Nothing newer and the daemon on the installed version: `mesh 0.1.50 is the latest release`, exit 0. Installed version already the target but the daemon older: continue as `restartOnly`.
   - Check the target's `engines` against both Node versions (section 2); refuse before anything changes.
2. **Lock.** Create `<stateDir>/upgrade.lock` with `O_EXCL`, holding `{pid, startedAt, phase, target, previous}`; `phase` is rewritten as the steps go (`download`, `install`, `restart`, `setup`). If it exists, its pid is alive and it is under 15 minutes old: `another mesh upgrade is running (pid N)`, exit 1. A stale lock is taken over after "Recovery" below. From here to step 9 the process ignores SIGINT, SIGHUP and SIGTERM (section 4). The daemon treats a live lock as "hold", through new dep `upgradeHeld?(): boolean` given by the daemon wiring, at all three places a process can start (F-19):
   - `handleOffer` in src/daemon/runs.ts, before `beginStart`: a held offer is saved and left queued, exactly as when there is no room;
   - the queued loop, next to the `fleetPaused` check;
   - the `launchStep` call in src/daemon/daemon.ts: a held launch takes the `listed()` path, as when `maxSessions` is reached.
3. **Download** (not for `--package`). `GET <base>/download/v<target>/<package>` to `<stateDir>/upgrade/<package>.part` (2 minute timeout, 200 MB cap), SHA-256 with `node:crypto`, compare with the manifest of step 1, rename to `<package>`. A mismatch deletes the file: `checksum mismatch for <package> (expected …, got …); nothing was changed`, exit 1.
4. **Keep the way back.** Make sure `<stateDir>/upgrade/mesh-harness-<current>.tgz` exists: it is there when the current version was installed by an upgrade; otherwise download it from `<base>/download/v<current>/` (best effort; verified when that release has a manifest; skipped for `--package`). Without it the upgrade goes on and a failed install ends with the manual command instead of a rollback.
5. **Install.** `npm install --global --prefix <prefix> --no-fund --no-audit --ignore-scripts --loglevel=error <tgz>` (the command `install.sh` runs, plus `--ignore-scripts`), in its own process group, 5 minute timeout. npm replaces the package folder itself and restores it when its own install fails.
6. **Check.** Run `<node> <prefix>/lib/node_modules/mesh-harness/dist/main.mjs --version`; it must print the target. If step 5 or 6 fails: reinstall the tarball of step 4 with the same npm command, check it the same way, print `the upgrade failed (<reason>); mesh <current> is installed again`, release the lock, exit 1. If there is no tarball or the reinstall fails too: `mesh may be broken. Reinstall it: curl -fsSL <base>/latest/download/install.sh | MESH_VERSION=<current> MESH_PREFIX=<prefix> sh`, exit 1. The running daemon has not been restarted yet.
7. **Restart the daemon in place** (skipped with `--no-restart`, or when no daemon answers on the configured port: `the daemon is not running; start it with mesh up`).
   - **A 0.1.51 or later daemon, however it runs** (systemd user service, launchd agent, a foreground `mesh up` in a terminal or tmux window, another supervisor): `POST /local/restart`. The daemon answers 202, then leaves its wait, runs the normal shutdown (`daemon.stop()`, the Solo hub's `stop()`, `store.close()`) and re-executes `[process.execPath, process.argv[1], "up", ...its own flags]` with the helper of step 10. With `execve` the process id does not change: systemd (`Type=simple`, same main pid) and launchd (`KeepAlive`) never see a stop, nothing in the unit's cgroup is signalled, and a foreground daemon keeps its terminal. Without `execve` the old process stays as the parent of the new one and the unit's main pid, which also leaves the cgroup alone. The route logs each call and refuses a second one within 30 s (429): every session on the machine holds the daemon key (it is in the hook commands), so the route must not be a way to keep the daemon down.
   - **An older daemon** (404 on `/local/restart`, and no `version` in its status; reachable only from `mesh upgrade` and `mesh upgrade --restart` in a shell, never from the TUI). It cannot restart itself, so the service manager is the only way, as in `install.sh` today: the systemd unit when `systemctl --user is-active mesh.service` says so, the launchd agent when `launchctl print gui/<uid>/dev.mesh-harness.daemon` finds it (`LAUNCHD_LABEL`). Restarting the unit kills the runs and tmux servers that daemon started (F-10), so the CLI first counts live runs from `GET /local/runs`, prints `restarting mesh.service stops <N> headless runs and any sessions the daemon launched`, and goes on only with no live run or with `--force`; otherwise exit 1 with `wait for the runs to end, or pass --force`. With neither service: `restart the daemon yourself (stop mesh up and start it again)`. This path is needed once per machine, for the daemon that was running before 0.1.51.

   Then wait on `GET /local/status` until `version` is the target:
   - the old version still answers 10 s after the 202: the restart did not happen; fail at once;
   - nothing answers on the port: keep waiting, up to 120 s, while the daemon's pid is alive (a Solo hub migrating a large database is slow); fail when the pid is gone or the time is up.

   On failure: `the daemon did not come back on <target>`, then where its log is, by how it runs (the systemd unit's main pid equal to the `status.pid` read before the restart: `journalctl --user -u mesh.service -n 50`; the launchd agent: `<stateDir>/daemon.log`; otherwise `the terminal where mesh up runs`, F-22), then the kept previous tarball and the rule for using it: `going back to <current> is safe only if the log shows the new daemon stopped before it migrated the database`. Exit 1, no rollback (section 2). The package stays installed; Ctrl+R again (daemon behind) or `mesh upgrade` again retries from this step.
8. **Refresh the setup** (skipped with `--no-setup`, `MESH_NO_SETUP=1`, or when there is no `daemon.json`): run the **new** binary, `<node> <script> setup --agent <claude|opencode|all>`, where the agent is what is installed now (mesh hooks present in the Claude settings via `inspectSettingsFile`; the OpenCode plugin via `pluginStatus`, both evaluated in step 1), so an OpenCode-only setup does not gain Claude hooks. A failure is a warning (`mesh setup failed; run it yourself to see why`), as in `install.sh`. The daemon restarts before the hooks are rewritten on purpose: a new daemon accepts old hooks (it must, for open sessions), while an old daemon need not understand new ones.
9. **Finish.** Remove the lock, restore the signal handling, keep only the target's and the previous version's tarballs in `<stateDir>/upgrade/`, print the summary.
10. **Re-execute** (the TUI after an upgrade, the TUI for "window behind", and the daemon in step 7): `reexec(argv, env)` in new `src/cli/reexec.ts`, with `argv = [process.execPath, ...process.execArgv, process.argv[1], ...process.argv.slice(2)]`.
    - **`process.execve(argv[0], argv, env)` when it is a function** (`argv[0]` is passed both as the file and as the first argument, F-18). The process image is replaced: same pid, same controlling terminal, same tmux pane (the `mesh` window that `mesh run` opens with `[...c.self, "tui"]` stays open), no old code left in memory, and no extra process however many upgrades a long-lived window sees. It is available on the Node the project builds and releases with (24) and from 22.15.
    - **Otherwise** (Node 22.13 and 22.14), or if `execve` throws: spawn the same command with `stdio: "inherit"`, ignore SIGINT in the parent, and exit with the child's code. This is the pattern `jump` already uses (F-4). The cost is one idle old process per upgrade, which is why it is only the fallback.

    **Preconditions**, because `execve` keeps terminal state and runs no `exit` handler (F-18). `reexec` is called only after: `setRawMode(false)`; the `ALT_OFF` write (`leave()` does both); every timer cleared; stdin listeners removed and stdin paused; the lock released; for the daemon, the server closed and the store closed. Nothing in mesh may rely on an `exit` handler for cleanup on this path; the spec lists the ones that exist at the time and moves them before the call.

**Recovery.** A stale lock (its pid is gone, or it is over 15 minutes old) means an upgrade was cut short. The next `mesh upgrade` or Ctrl+R reads its `phase` before taking it over: for `install` it runs the check of step 6 on what is installed, and if that fails reinstalls the lock's `target` tarball when it is in `<stateDir>/upgrade/` and verifies, else the `previous` one, and then goes on as a normal run; for `restart` or `setup` it continues as `restartOnly`. A `mesh` that cannot start at all is the one case mesh cannot repair itself; the failure texts of step 6 give the installer command for it.

The old process runs steps 6 to 9 after its own package folder and `node_modules` were replaced (F-13). The rule for `upgrade.ts` is therefore: after step 5 it calls only Node built-ins and code that has already run once in this process. Everything that needs a dependency is done before step 5 (the manifest and status are parsed with zod in step 1; the agents to refresh are worked out in step 1), and everything version-specific after it (the setup refresh, the daemon, the TUI) is done by starting the new binary. A code review checks the rule; AC-14 exercises it with real npm.

**The command**

    usage: mesh upgrade [--check] [--json] [--restart] [--package FILE] [--force] [--no-setup] [--no-restart]

- `mesh upgrade`: steps 1 to 9. Typing it is the consent; there is no prompt. Exit 0 upgraded or already current, 1 failed, 2 usage or a refused downgrade, 3 this install does not upgrade itself.
- `mesh upgrade --restart`: `restartOnly`. Restarts the daemon on the installed version and refreshes the setup; works for every install kind. `install.sh` uses it.
- `--force`: skip the hub gate; with an older daemon, restart its service although runs are live.
- `mesh upgrade --check`: asks the daemon to check now (or checks itself when no daemon runs) and prints one of `mesh 0.1.52 is available (this is 0.1.50). Run: mesh upgrade`, `mesh 0.1.50 is the latest release`, the held text, or the install-kind text. Exit 0 when the check ran, 1 when it could not. `--json` prints `{current, daemon?, latest?, target?, held?, hubVersion?, install: {kind, prefix?}, checkedAt}`.
- `mesh status` gains one line when an update is known (`update: mesh 0.1.52 is available; run: mesh upgrade`) and `update checks: off` when they are; `mesh doctor` gains a warning `mesh 0.1.52 is available (this is 0.1.50); run: mesh upgrade` and, when the daemon is older than the CLI, `the daemon runs 0.1.50, this mesh is 0.1.52; restart it (mesh upgrade does)`.

**Release workflow and installer**

- .github/workflows/release.yml, after "Pack": write `out/SHA256SUMS` (`sha256sum` of both tarballs and `install.sh`) and `out/mesh-harness.json` with new `scripts/release-manifest.ts` (version and `engines.node` from package.json, `HOOKS_VERSION` and `HubStore.SCHEMA_VERSION` from the source, the tarball's SHA-256); upload both with the release. The smoke step, which has just installed the package into a temporary prefix, also runs `mesh upgrade --package out/mesh-harness.tgz --no-restart --no-setup` there and asserts a real reinstall: exit 0, the line `reinstalled mesh X.Y.Z`, and a newer modification time on the package folder. (`--package` downloads nothing, so it does not need the release that is created afterwards.)
- scripts/install.sh:
  - Checksum. For `latest` it first fetches `latest/download/mesh-harness.json` and reads the version (with `node -p`; Node is already required), then downloads the tarball and `SHA256SUMS` from `download/v<version>/`, so the two never come from different releases when one is published in between. It verifies with `sha256sum` or `shasum -a 256`. A mismatch fails; a release without the files (before 0.1.51), a local `MESH_PACKAGE` file, or a machine with neither tool prints one line and goes on as today.
  - Restart. For an existing setup it runs `"$MESH" upgrade --restart` in place of its own `mesh setup` and `systemctl`/`launchctl` lines, so the installer no longer kills runs either. When the installed mesh has no such command (`MESH_VERSION` older than 0.1.51) it does what it does today.
- src/cli/service.ts `systemdUnit`: add `KillMode=process`, so that a restart of the unit by hand also leaves runs alone. This helps units written from 0.1.51 on; existing unit files are not rewritten, and the upgrade never relies on it.

### 6. Interfaces

**Daemon routes** (src/daemon/daemon.ts `handle`; all under the existing key guard)

| Route | Change |
|---|---|
| `GET /local/status` | adds `version: string`, `pid: number`, `node: string` (`process.version`), `update?: UpdateInfo` |
| `POST /local/update-check` | new. Checks now (at most once per 60 s, else the cached answer). 200 `{checkedAt: number, update?: UpdateInfo, error?: string}`; 409 `{error: string, reason: string}` when checks are off, `reason` being one of `config`, `env`, `checkout`, `version` |
| `POST /local/restart` | new. 202 `{restarting: true, pid: number}`, then the daemon shuts down and re-executes itself; 429 within 30 s of the last call; 501 when the process was built without the `restart` dep (tests, embedders). Each call is logged |

```ts
// src/protocol/update.ts
export const UpdateInfo = z.object({
  current: z.string(),               // the daemon's version
  latest: z.string(),                // the newest release seen
  target: z.string().optional(),     // what an upgrade installs now; absent when held
  held: z.enum(["hub"]).optional(),
  hubVersion: z.string().optional(),
  hooksVersion: z.number().int().optional(),   // of the target
  checkedAt: z.number(),
  base: z.string(),                  // the releases base the daemon checked
});
```

`update` is present only when `latest > current`. `DaemonStatus` in src/cli/client.ts gains the four fields as optional (an older daemon has none) and `DaemonClient` gains `updateCheck()`, `restart()` and `runs()`.

**Daemon wiring.** `Daemon` options gain `update?: {base: string; enabled: boolean; offReason?: string; cacheFile: string}`; `DaemonDeps` gains `restart?(): void` and `upgradeHeld?(): boolean`. The wiring moves out of src/main.ts into new top-level `src/up.ts`, which exports `upCommand(deps)` (`deps`: paths, env, io, `reexec`, the version) and is outside every boundary module, like main.ts, so it may import `daemon`, `store`, `hub` and `cli` (F-20). src/main.ts only builds the real deps and registers the command; tests import `upCommand` and pass a fake `reexec`. `enabled` is false for `updateCheck: false`, `MESH_UPDATE_CHECK=off`, a `checkout` install, or an unparsable version, with `offReason` saying which.

**Config** (src/protocol/config.ts `DaemonConfig`): `updateCheck: z.boolean().default(true)`. Local only; the hub never sees it. `mesh setup --update-check on|off`, parsed by the `onOff` closure already in `setupCommand` (F-17); `newConfig` writes `true`.

**Environment** (`MESH_UPDATE_CHECK`, `MESH_RELEASE_URL` and `MESH_UPGRADED_FROM` are new and are added to `MESH_ENV_RESERVED`; the others are there already, F-17)

| Name | Read by | Meaning |
|---|---|---|
| `MESH_UPDATE_CHECK=off` | daemon | no release checks, no notice |
| `MESH_REPO` | daemon, `mesh upgrade` | GitHub `owner/repo` of the releases (default `arielik/mesh-harness`; already read by `install.sh`) |
| `MESH_RELEASE_URL` | daemon, `mesh upgrade` | base URL of a releases mirror (`https:`, or `http:` on loopback); wins over `MESH_REPO`. The daemon's and the shell's values can differ; the upgrading process's value decides where the package comes from |
| `MESH_NO_SETUP=1` | `mesh upgrade` | skip the setup refresh (as in `install.sh`) |
| `MESH_UPGRADED_FROM` | TUI | set by the upgrade for the re-executed TUI's first status line, read once and deleted; not for people |
| `NO_COLOR`, `TERM=dumb` | TUI | no colour |

`MESH_PACKAGE` is **not** read by `mesh upgrade` or the TUI. People export it for the installer, where it may also be a URL; a value left in a shell must never turn Ctrl+R into "install this old local file without a checksum". The only way to install a local file is `mesh upgrade --package FILE`, typed.

**CLI**: new command `upgrade` (`upgradeCommand(c)` in src/cli/upgrade.ts, added to `meshCommands`, with `help`); `setup` gains `--update-check` (also in `HELP_TEXT.setup`); `status` and `doctor` gain the lines of section 5.

**Files on disk**: `<stateDir>/update.json` (the daemon's cache), `<stateDir>/upgrade.lock`, `<stateDir>/upgrade/*.tgz` (at most two).

**Protocol and schemas.** No hub route, event, feature name or database schema changes (`HUB_FEATURES` and schema 15 stay). `ReleaseManifest` is added to `jsonSchemas()` in src/protocol/json-schema.ts, so `pnpm schemas` writes `schemas/release-manifest.json` for people who build a mirror; `test/schemas.test.ts` covers drift. Release assets gain `mesh-harness.json` and `SHA256SUMS`.

**Docs to update**

- docs/guide/install.md: the "Updating" paragraph (the notice, Ctrl+R, `mesh upgrade`, when the installer is still the way), the installer's options paragraph (checksums, `MESH_RELEASE_URL`), a short "Update checks" paragraph (what is requested, from where, how to turn it off).
- docs/guide/operations.md: the upgrade paragraph gains the 0.1.51 sentence in the house style; step 3 of the upgrade order ("Then the daemons and CLIs") names `mesh upgrade` and the hub gate; "Run the daemon as a service" says that `mesh upgrade` and the installer restart the daemon in place and keep its runs, and that `systemctl --user restart mesh.service` on a unit written before 0.1.51 stops them (write the unit again with `mesh up --install`).
- docs/guide/howto.md and README.md (both describe the terminal UI): the notice and the key.
- docs/specs/RL-33.md with its impl and test plans; .github/workflows/release.yml header comment (the two new assets).

## Requirements

- **REQ-UPD-1** (RL-38, 0.1.59: every hour instead of every 6 hours) The daemon MUST look for a newer release by fetching `mesh-harness.json` from `<base>/latest/download/`, 60 s after start and then every 6 hours, with a 10 s timeout, and MUST cache the answer in `<stateDir>/update.json` so a restart within 6 hours makes no request.
- **REQ-UPD-2** The request MUST carry no identifier of the person, machine or hub. A failed check MUST NOT show in the TUI, block anything, or be retried sooner than 10 minutes.
- **REQ-UPD-3** With `updateCheck: false`, `MESH_UPDATE_CHECK=off`, a source checkout, or an unparsable version, the daemon MUST make no release request and `status.update` MUST be absent.
- **REQ-UPD-4** Versions MUST be compared by semver precedence. A notice MUST need a target strictly newer than the running version; a pre-release MUST never be a target; a downgrade MUST never be offered.
- **REQ-UPD-5** In mode `team` a target MUST be offered only when the hub's version from `/healthz` is the latest release or newer; otherwise, and with the hub's version unknown, the update MUST be reported as `held: "hub"` with no target. In `solo` and `none` the target is the latest release. `mesh upgrade` without a daemon MUST take mode and hub URL from the team credentials.
- **REQ-UPD-6** `GET /local/status` MUST return `version`, `pid`, `node` and, only when a newer release is known, `update` (`UpdateInfo`, with the `base` it was checked at). `POST /local/update-check` MUST check at most once per 60 s and MUST give the reason when checks are off.
- **REQ-UPD-7** The TUI MUST show the notice line of section 3 on all five panels and both loading frames, directly above the key hints, or above the status line on the panels whose status sits above the footer (offers, pulses, machines), in the five cases and two widths given, and MUST render exactly as in 0.1.50 when there is no notice.
- **REQ-UPD-8** The TUI MUST use no colour when `NO_COLOR` is non-empty or `TERM` is `dumb`, for the notice and the sessions view alike.
- **REQ-UPD-9** Ctrl+R (`\x12`) MUST act on every panel as the table in section 4 says, MUST do nothing while a prompt is open, and MUST start an install or a daemon restart only after Enter on the confirm line; any other key cancels. "Window behind" reloads without a confirm.
- **REQ-UPD-10** An install MUST run only for a `prefix` install owned by the current non-root user and MUST go into that same prefix; for every other install kind it MUST change nothing and print that kind's text (`mesh upgrade`: exit 3). A restart of the daemon alone MUST work for every install kind.
- **REQ-UPD-11** The upgrading process MUST fetch the target's manifest itself, from its own base, and require its `version` to be the target; what the daemon reported is never what a download is verified against. A package downloaded from a release MUST match that manifest's SHA-256 before npm sees it; on a mismatch nothing is installed. The package URL MUST be built from the base, the version and the manifest's file name only. A base MUST be `https:`, or `http:` on a loopback host. npm MUST run with `--ignore-scripts`. `MESH_PACKAGE` MUST NOT be read by the upgrade; a target older than the installed version MUST be refused.
- **REQ-UPD-12** A lock (`<stateDir>/upgrade.lock`) MUST make a second concurrent upgrade or restart fail without changing anything; a lock whose process is gone or that is older than 15 minutes MUST be taken over after the recovery of section 5. The installed version MUST be read only under the lock. While the lock is live the daemon MUST NOT start a headless run, whether queued or newly offered (`handleOffer`), and MUST NOT launch a session for an offer; held runs start when the lock is gone.
- **REQ-UPD-13** If the install or the version check of the installed package fails, the upgrade MUST reinstall the previous package when it has one and say which version is installed; it MUST NOT restart the daemon in that case.
- **REQ-UPD-14** The upgrade MUST restart a 0.1.51 or later daemon only through `POST /local/restart`, never through `systemctl` or `launchctl`, however the daemon runs. It MUST then wait for `status.version` to be the target (failing at once when the old version still answers after 10 s; waiting up to 120 s while the port is silent and the pid alive) and report a daemon that did not come back, with the place of its log, without rolling back. The service-manager restart MUST be used only for a daemon that answers 404, only from the CLI, and only with no live run or with `--force`, after saying what it stops.
- **REQ-UPD-15** On `POST /local/restart` the daemon MUST shut down as on SIGTERM and come back as the installed version in the same process (or as a child of it where Node has no `execve`), with no signal to any other process; headless runs and tmux servers alive across it MUST still be alive and the runs loaded again. The route MUST refuse a second call within 30 s and log each call.
- **REQ-UPD-16** After the restart the upgrade MUST run the new version's `mesh setup` for the agents already set up, unless `--no-setup` or `MESH_NO_SETUP=1`; a setup failure is a warning.
- **REQ-UPD-17** Running the upgrade again when the target is installed and the daemon is older, and `mesh upgrade --restart`, MUST only restart the daemon and refresh the setup, under the lock.
- **REQ-UPD-18** After a successful upgrade from the TUI, and after Ctrl+R in a window that is behind, the TUI MUST be running the installed version in the same terminal (`process.execve` when available, else a child that inherits the terminal), called only after raw mode is off, the alternate screen is left, timers are cleared and stdin is paused; after a failed upgrade it MUST return to the old TUI with the reason in the status line. `MESH_UPGRADED_FROM` MUST be deleted from the environment once read.
- **REQ-UPD-19** `mesh upgrade` MUST offer `--check`, `--json`, `--restart`, `--package`, `--force`, `--no-setup`, `--no-restart` with the exit codes of section 5 and a `help` text; `mesh status` and `mesh doctor` MUST report a known update.
- **REQ-UPD-20** The release workflow MUST publish `SHA256SUMS` and `mesh-harness.json`. `install.sh` MUST verify a downloaded package against the `SHA256SUMS` of the same release (for `latest`: the release the manifest names) when the release has it, and MUST restart an existing daemon through `mesh upgrade --restart` when the installed mesh has it. `systemdUnit` MUST set `KillMode=process`.
- **REQ-UPD-21** The docs of section 6 MUST describe the notice, the key, `mesh upgrade`, the hub gate, the opt-out and what the check sends. No company, lab or host name appears in code, tests or docs; the only default URL is the repository's own releases.
- **REQ-UPD-22** The change MUST be additive: no hub route, event, feature or schema change; a 0.1.51 TUI against an older daemon shows no notice; a 0.1.51 CLI against an older daemon says how to restart it by hand.
- **REQ-UPD-23** From taking the lock to releasing it the upgrading process MUST ignore SIGINT, SIGHUP and SIGTERM and MUST run npm in its own process group. An upgrade cut short anyway MUST be repaired by the next run as section 5 "Recovery" says.
- **REQ-UPD-24** The upgrade MUST refuse, before installing, a target whose `engines` the upgrading process's Node or the daemon's Node does not satisfy.
- **REQ-UPD-25** After npm has run, the upgrading process MUST use only Node built-ins and code it has already executed; the dependencies it needs are used before the install.

## Acceptance criteria and tests

No test reaches GitHub or the npm registry: unit tests inject `fetch`, the clock and the process starter; the end-to-end tests serve a manifest and tarballs from a loopback HTTP server through `MESH_RELEASE_URL`, or pass a local file with `--package`; real npm runs isolated and offline (AC-14).

| AC | REQ | Test file and name | What it checks |
|---|---|---|---|
| AC-01 | 4 | src/protocol/update.test.ts `test_AC01_semver_order` | `compareSemver`: numeric parts, pre-release below release, `rc.2 < rc.10`, build metadata ignored, unparsable is unknown; `ReleaseManifest` refuses a `package` with a slash or a URL and a short `sha256` |
| AC-02 | 4, 5, 24 | src/core/update.test.ts `test_AC02_decide_target` | both team rows of the gate table, hub unknown, a pre-release latest, a newer local build, solo and none modes; `engines` check for `^22.13.0 \|\| >=24` against 22.12, 22.13, 23, 24, and an unknown form passing |
| AC-03 | 1, 2 | test/update-daemon-rl33.test.ts `test_AC03_check_schedule_and_cache` | fake fetch and clock: first request at 60 s, next at 6 h, the URL and the `User-Agent` only, cache file written; a new daemon with a fresh cache makes no request; failure retried at 10 min, logged once, old result kept |
| AC-04 | 3 | `test_AC04_opt_out` | `updateCheck: false`, `MESH_UPDATE_CHECK=off`, version `dev`: zero requests, no `update` in status, `POST /local/update-check` is 409 |
| AC-05 | 5, 6 | `test_AC05_status_and_hub_gate` | status has `version`, `pid`, `node`; team mode with a fake `/healthz` gives target and held; `update.base` is the daemon's base; `update-check` twice in 60 s makes one request; the 409 carries `reason` |
| AC-06 | 7, 8 | src/cli/tui/render.test.ts `test_AC06_notice_text_and_place` | `updateNotice` for the five cases (window behind first) at widths 100 and 60, clipped at 20; each of the five views puts it above the hints, or above the status on offers, pulses and machines; height 7 drops it; colour off gives no escape bytes; with no notice the existing snapshots are unchanged |
| AC-07 | 7, 9 | src/cli/tui/tui.test.ts `test_AC07_notice_and_confirm` | fake terminal and fake client with `status.update`: the notice shows on sessions, then after `o`, `p`, `m`, `g`; `\x12` opens the confirm line; Esc cancels; `\x12` inside the say prompt does nothing; held and manual states set the status text; no update calls `updateCheck` and each 409 reason gives its text; `test_AC07_window_behind`: a status whose `version` is newer than the TUI's shows the reload notice and `\x12` calls `reexec` at once, with no confirm, no upgrade call and raw mode already off |
| AC-08 | 9, 18 | `test_AC08_upgrade_from_the_tui` | injected `install`, `restartOnly` and `reexec` fakes: Enter leaves the alternate screen, runs the upgrade once, then calls `reexec` with the process's own argv, after `setRawMode(false)`, with timers cleared and stdin paused (the fake records the state); a failing upgrade waits for a key, re-enters and shows the reason; daemon behind calls `restartOnly` and does not re-execute; `MESH_UPGRADED_FROM` gives the first status line and is gone from `process.env` after; `NO_COLOR=1` gives a frame without colour codes |
| AC-09 | 10 | src/cli/upgrade.test.ts `test_AC09_install_kinds` | temp directories for `prefix`, `checkout` (with `.git`), a symlinked package folder (linked), a read-only prefix, an `other` path, and uid 0 (injected): kind, prefix and refusal text; `install` exits 3 and starts no process; `restartOnly` from a checkout posts `/local/restart` |
| AC-10 | 11, 13 | `test_AC10_checksum_and_rollback` | fake fetch and spawn: the manifest is fetched from the CLI's base even when `status.update` is fresh, and a different daemon base prints the line; a manifest for another version, a wrong SHA-256, an `http:` non-loopback base: npm is never run; npm is run with `--ignore-scripts`; npm exit 1 or a wrong `--version` output reinstalls the previous tarball and never calls a restart; `MESH_PACKAGE` in the environment is ignored; `--package` of an older version exits 2, of the same version reinstalls |
| AC-11 | 12 | `test_AC11_lock` | a live lock makes a second install and a second `restartOnly` fail before any download or restart; a lock with a dead pid or 16 minutes old is taken; test/update-daemon-rl33.test.ts `test_AC11_runs_wait_for_the_lock`: while `upgradeHeld` is true a queued run does not start, a **new headless offer with room** is saved queued and not started, and an offer under `assignments: launch` is listed and `launchStep` is not called; all start once it is false |
| AC-12 | 14, 17 | `test_AC12_restart_paths` | fake spawn and client. A daemon that reports a version: `/local/restart` is posted and **no `systemctl` or `launchctl` command is started**, with a unit whose `MainPID` is the daemon's pid and on `darwin` alike. The old version still answering after 10 s fails at once; a silent port with the pid alive is waited on past 30 s and succeeds; each failure text names the right log place; no reinstall. A daemon that answers 404: with a live run the CLI exits 1 and starts nothing, with `--force` or no run it prints the warning and runs `systemctl --user restart mesh.service`; a foreground one gets the by-hand text. Target already installed goes straight to the restart |
| AC-13 | 15 | test/upgrade-e2e-rl33.test.ts `test_AC13_daemon_restarts_itself` | `upCommand(deps)` imported from src/up.ts with a fake `reexec` and temp paths: `POST /local/restart` answers 202, the daemon stops cleanly (port free, store closed) and `reexec` is called once with `up` and its flags; a second post within 30 s is 429; a run alive across a stop and a second `upCommand` start is loaded again (the existing runs kit); no signal was sent to the run's process |
| AC-14 | 10, 11, 13, 16, 25 | test/upgrade-e2e-rl33.test.ts `test_AC14_upgrade_a_real_prefix` | the end-to-end path with real npm and no network: a fixture package `mesh-harness` with no dependencies, packed at versions 1.0.0, 1.1.0 and a broken 1.2.0 (its bin exits 1); 1.0.0 installed into a temp prefix; a loopback server serves manifests and tarballs. `install` installs 1.1.0 (`<prefix>/bin/mesh --version` prints it, the fixture's `setup` was run with the right `--agent`), a tampered tarball changes nothing, 1.2.0 rolls back to 1.1.0, and `--package` installs a local file. npm is isolated: `npm_config_userconfig`, `npm_config_globalconfig` and `npm_config_cache` point into the temp folder, `npm_config_offline=true`, `npm_config_update_notifier=false`, `HOME` is the temp folder. The test is skipped with a reason when `npm` is not next to the test's Node |
| AC-15 | 5, 19 | src/cli/upgrade.test.ts `test_AC15_command` | `--check` texts and exit codes, `--json` shape, `--force` past the gate, `--restart`, usage error 2; with no daemon, team credentials make the CLI read the hub's `/healthz` and no credentials mean no gate; test/cli-help.test.ts passes for `upgrade`; `status` and `doctor` lines; `setup --update-check off` writes the key |
| AC-16 | 20 | test/release-rl33.test.ts `test_AC16_manifest_and_installer` | `scripts/release-manifest.ts` on a temp folder writes a manifest that parses, with `engines`, whose `sha256` matches; `install.sh` with a loopback release (isolated npm as in AC-14): for `latest` it requests the manifest first and then only `download/v<version>/` paths; good sums install, bad sums fail before npm, no sums file prints the notice and installs; an existing setup gets `upgrade --restart` run; the workflow file names both assets; `systemdUnit` output contains `KillMode=process` (the existing unit test in test/cli.test.ts) |
| AC-17 | 21 | test/docs-rl33.test.ts `test_AC17_docs` | the phrases in install.md, operations.md, howto.md; `schemas/release-manifest.json` exists; every new `MESH_*` name is in `MESH_ENV_RESERVED` (the existing test in src/core/profiles.test.ts) |
| AC-18 | 22 | `pnpm lint`, `pnpm typecheck`, `pnpm boundaries`, `pnpm test`, `pnpm build` green; src/cli/tui/tui.test.ts `test_AC18_older_daemon` | a status without `version` or `update` shows no notice and Ctrl+R reports `this daemon is older than 0.1.51; restart it with: mesh upgrade --restart` and starts nothing |
| AC-19 | 23 | src/cli/upgrade.test.ts `test_AC19_interrupts_and_recovery` | fake spawn: during the install SIGINT, SIGHUP and SIGTERM handlers are installed and npm is spawned with `detached: true`; an emitted SIGINT prints the one line and the run completes; handlers are restored after. A stale lock in phase `install` with a failing version check reinstalls the target tarball when cached, else the previous one; in phase `restart` the run continues as `restartOnly` |

Manual check before release (one person, one machine): a 0.1.51 prefix install with the systemd service, a headless run in flight and a tmux session the daemon launched for an offered step (`assignments: launch`), plus a second tmux session with its own `mesh` window and a Claude session opened before the upgrade; a loopback mirror serving a 0.1.52 build. Press Ctrl+R in the first window. Expected: the TUI window stays and its header shows 0.1.52; `systemctl --user show mesh.service -p MainPID` is unchanged; the run finishes normally and the launched tmux session is still there; the second window shows "this window runs 0.1.51" and reloads with Ctrl+R; an MCP tool call (`mesh_context`) from the old Claude session works; `mesh doctor` is clean. Press Ctrl+C during the npm phase of a second try: the one line, and the upgrade completes. Repeat with a foreground `mesh up`, on macOS with the launchd agent, and once on Node 22.13 for the path without `execve`.

## Work breakdown

Sizes are source lines without tests. Steps 1, 2 and 9 have no dependencies; 3 and 5 depend on 1; 4 comes before the daemon tests of 3 and 8 (it makes the wiring importable); 6 depends on 5; 7 depends on 3 and 6.

| # | Step | Files | Size | Parallel with |
|---|---|---|---|---|
| 0 | Spec `docs/specs/RL-33.md` from this plan, with impl and test plans | docs/specs/RL-33.md, docs/specs/plans/RL-33-*.md | docs | |
| 1 | Protocol: `compareSemver`, `ReleaseManifest`, `UpdateInfo`, config key, reserved env names, schema export | src/protocol/update.ts (new), src/protocol/index.ts, src/protocol/config.ts, src/protocol/json-schema.ts, src/core/profiles.ts, schemas/release-manifest.json (generated) | 120 | 2, 9 |
| 2 | Release assets and installer: manifest script, workflow, installer checksum by version and `upgrade --restart`, `KillMode=process` | scripts/release-manifest.ts (new), .github/workflows/release.yml, scripts/install.sh, src/cli/service.ts | 110 | 1, 9 |
| 3 | Check logic and daemon: `checkRelease`, `decideUpdate`, the `engines` check, timer and cache, hub `/healthz` read, status fields, the two routes (restart with its 30 s limit and log), the hold at `handleOffer`, the queued loop and the `launchStep` call | src/core/update.ts (new), src/core/index.ts, src/daemon/daemon.ts, src/daemon/runs.ts | 280 | 5 |
| 4 | Importable daemon wiring and self-restart: move `up` and `startSolo` from src/main.ts into `upCommand(deps)` in src/up.ts with no behaviour change (first commit), then `restart` and `upgradeHeld` deps, the wait loop that ends on a restart request, the `reexec` helper with its preconditions | src/up.ts (new), src/main.ts, src/cli/reexec.ts (new), src/cli/index.ts | 130 | 5 |
| 5 | Upgrade engine: install kinds, `install` and `restartOnly`, lock with phases and recovery, signals, own spawn wrapper, manifest fetch, download and verify, `--package` (version from the tarball), npm, check, rollback, restart and wait, legacy service path, setup refresh | src/cli/upgrade.ts (new), src/cli/client.ts | 450 | 3, 4 |
| 6 | Command and reports: `mesh upgrade`, `setup --update-check`, `status` and `doctor` lines, help | src/cli/upgrade.ts, src/cli/mesh-commands.ts | 120 | 8 |
| 7 | TUI: notice in the five views and loading frames, `NO_COLOR`, Ctrl+R, confirm, upgrade screen, re-execute, first status line | src/cli/tui/render.ts, src/cli/tui/tui.ts, src/cli/mesh-commands.ts (`tuiCommand` passes version, install kind, upgrade and reexec functions) | 220 | |
| 8 | End-to-end fixtures and tests (fixture package, loopback release server helper) | test/upgrade-e2e-rl33.test.ts, test/release-rl33.test.ts, test/helpers/release-kit.ts (new), test/fixtures/ | tests | 6, 7 |
| 9 | Docs | docs/guide/install.md, docs/guide/operations.md, docs/guide/howto.md, README.md, test/docs-rl33.test.ts | docs | 1, 2 |
| 10 | Release 0.1.51: version, `pnpm check`, tag; confirm the release page has both new assets | package.json | | |

Unit tests are written with each step (the AC table names the file). `runTui` takes the upgrade and re-execute functions through `opts`, so step 7 is tested with fakes and does not wait for step 5.

## Risks

| Risk | Answer |
|---|---|
| `process.execve` is experimental and could change or warn. | It is one call behind `reexec`, with the spawn-and-wait path as the fallback when it is missing or throws; a warning, if a Node version adds one, is filtered in src/main.ts like the SQLite one. |
| Old processes keep running on a replaced `node_modules` (F-13): the daemon for the seconds until its restart, the upgrading process until it re-executes, and every open session's `mesh mcp` for as long as the session lives. A dependency that loads one of its own files late gets the new copy, or nothing for an instant during the swap. | The upgrader uses no dependency after npm runs (REQ-UPD-25); the lock holds new runs and the daemon restarts straight after the check; for `mesh mcp` this is what every installer update does today, the manual check covers a tool call from an old session, and bundling the dependencies (Later phases) removes it. |
| The daemon does not come back (port taken, a migration error). | Reported with the log path; nothing is rolled back, because the databases may have moved forward. The package's own `--version` was checked before the restart, which catches a package that cannot start at all. |
| npm fetches the package's dependencies from the npm registry, unpinned and outside the checksum; a machine that reaches the releases mirror but not a registry fails at step 5. | Same as `install.sh` today, and stated in the non-goals. `--ignore-scripts` stops install-time code. The failure is clean (npm restores, mesh rolls back). Bundling or a shrinkwrap is a later phase. |
| A release raises the Node floor above the Node of the TUI or of the service unit. | The manifest's `engines` is checked against both before anything is installed (REQ-UPD-24). |
| The checksum does not prove who made the release. | Stated in the docs and in non-goals. HTTPS to the release host is the trust anchor, as for piping `install.sh` from the release into `sh` today. |
| The hub gate keeps people on an old version for a long time when the hub is rarely upgraded. | The held line names the hub's version, and `mesh upgrade --force` exists. That is the documented order, not a new limit. |
| `/local/restart` can be called by anything that holds the daemon key, which every session's hooks do. | It only restarts the daemon on what is installed; it is logged and limited to once per 30 s. The key already lets its holder do everything else the local API does. |
| A run's waiter outlives the re-execution and is never reaped by the new daemon image. | One zombie entry per such run until the daemon ends; accepted (section 4). |
| A terminal closed mid-upgrade, or kill -9. | Signals are ignored and npm has its own process group (REQ-UPD-23); the lock's phase lets the next run repair an install (Recovery). |
| Ctrl+R is taken by a person's own tmux or terminal binding. | The notice still shows; `mesh upgrade` does the same from a shell. |
| The service unit's Node (written by `mesh up --install`) differs from the TUI's Node. | The unit runs the bin link, which the upgrade keeps valid, and each process keeps its own Node; the `engines` check covers both (REQ-UPD-24). |

## Open questions

Each has a recommended answer; none blocks the work.

1. **Should a release be able to say which hub it needs (`minHub` in the manifest) instead of the plain "not newer than the hub" rule?** Recommended: no, not now. The plain rule needs no per-release bookkeeping and matches the documented order. Add `minHub` later if the held state proves annoying; the manifest drops unknown keys, so it can be added without breaking 0.1.51 clients.
2. **Should the hub publish the version its daemons should run (a fleet-wide pin)?** Recommended: no. The gate already ties daemons to the hub's version, and a pin is a hub feature with its own spec.
3. **6 hours or 24?** Recommended: 6. It is one small request, and a person should see a release the day it is made.
4. **Should the notice also appear in `mesh ls` and other one-shot commands?** Recommended: no. Only `mesh status` and `mesh doctor` report it; other commands' output is read by scripts.
5. **Should `mesh upgrade` restart open Claude sessions for new hooks?** Recommended: no. It says how many sessions are on old hooks, as `mesh doctor` does; ending someone's sessions is not an upgrade's business.
6. **Should plain `mesh setup` in `install.sh` also detect the installed agents (it sets up Claude Code even for an OpenCode-only setup)?** Recommended: yes, as a follow-up outside this change; the upgrade command already does it.
7. **Release notes in the notice or confirm line?** Recommended: no text in the TUI; `mesh upgrade --check` prints the release page URL (`<base>/tag/v<version>`).
8. **Should the dependencies be bundled into `dist/main.mjs` now, to make the package self-contained?** Recommended: not in 0.1.51. It needs a spike (`pg` and the MCP SDK under a bundler) and changes what every install gets. It is the first later phase, because it fixes three things at once: no registry at upgrade time, dependencies under the checksum, and no files replaced under running `mesh mcp` processes.

## Later phases

Left out of 0.1.51 on purpose (review r1, C-20, C-7, C-10, C-11); none is needed for goals G1 to G5.

1. **Self-contained package**: bundle the dependencies (tsdown `noExternal`) or ship `npm-shrinkwrap.json`, after a spike. See open question 8.
2. **A middle release for a hub in between**: when the hub runs a version between the daemon's and the latest, offer the hub's version. Needs a second manifest fetch and its tests.
3. **Version pins and downgrades**: `mesh upgrade --version X`, with the newer tarball kept and the database warning.
4. **A shortest notice form** for terminals under 40 columns, and the extended key encodings (CSI-u, modifyOtherKeys) if a terminal turns out to need them.
5. **Signed releases** (GitHub artifact attestations) verified by the upgrade and the installer.

## Rollout

1. 0.1.51 ships the feature and is the first release with `mesh-harness.json` and `SHA256SUMS`. People reach 0.1.51 the old way (run the installer again). Nothing changes for a hub.
2. From 0.1.52 on, a 0.1.51 machine sees the notice and upgrades with Ctrl+R or `mesh upgrade`. A team upgrades its hub first; its daemons are offered the release at their next check after that (within 6 hours, or at once with Ctrl+R).
3. The first real upgrade (0.1.51 to 0.1.52) is the manual check above done on the public release, on Linux with systemd and on macOS with launchd, before the release is announced.
4. Turning it off for a fleet: `MESH_UPDATE_CHECK=off` in the service's environment or `mesh setup --update-check off` on each machine. Going back from the feature itself needs nothing: it adds no stored state beyond three files under the state directory.


## Review r1 resolution

Review: `docs/plans/reviews/2026-12-11-tui-update-available-r1.md`. Every claim was checked against the code again before it was used (F-9, F-10, F-13, F-17 to F-22).

| Finding | Severity | Resolution | Where |
|---|---|---|---|
| C-1 | blocker | Adopted. A 0.1.51+ daemon is restarted only through `POST /local/restart` and re-executes in place; the service-manager path is left for a 404 daemon, CLI only, with a warning and `--force` when runs are live. `KillMode=process` added to new units; `install.sh` restarts through `mesh upgrade --restart`. | Summary 7; F-9, F-10; section 4 "Headless runs"; section 5 step 7 and installer bullets; REQ-UPD-14, -15, -20; AC-12, AC-13, AC-16; manual check |
| C-2 | major | Adopted. The hold is checked in `handleOffer` before `beginStart`, in the queued loop, and at the `launchStep` call (which takes `listed()`). | F-19; step 2; REQ-UPD-12; AC-11 |
| C-3 | major | Adopted. The upgrade always fetches the target's manifest from its own base and requires the same version; `UpdateInfo.base` added; a differing daemon base is printed. | Step 1; section 6 `UpdateInfo`, environment table; REQ-UPD-11; AC-05, AC-10 |
| C-4 | major | Adopted. New first case "window behind": notice, and Ctrl+R re-executes with no confirm and no lock. | Summary 11; section 3 cases; section 4 table; REQ-UPD-7, -9, -18; AC-06, AC-07 |
| C-5 | major | Adopted. `install` (prefix only) and `restartOnly` (every kind), both under the lock; the installed version is read only under it. | Section 5 intro; REQ-UPD-10, -12, -17; AC-09, AC-11 |
| C-6 | major | Adopted. `MESH_PACKAGE` is not read; `--package FILE` only, version read from the tarball, same version is a reinstall, older is refused; the smoke step asserts a real reinstall and needs no release. | Step 1; environment table; release workflow bullet; REQ-UPD-11; AC-10, AC-14 |
| C-7 | major | Adopted by cutting: no `--version` in 0.1.51, and any older target is refused with exit 2. | Non-goals; F-21; step 1; Later phases 3 |
| C-8 | major | Adopted. Wiring moves to `upCommand(deps)` in top-level src/up.ts; the npm test is isolated and skippable. | F-20; section 6 "Daemon wiring"; work breakdown 4; AC-13, AC-14 |
| C-9 | major | Adopted. Signals ignored from lock to release, npm in its own process group, lock phases and a recovery rule, a test. | Section 4 "Interrupts"; step 2, step 5, "Recovery"; REQ-UPD-23; AC-19 |
| C-10 | minor | Adopted. F-13 corrected; the upgrader uses no dependency after npm runs; risk and manual check for old `mesh mcp` processes; bundling as a later phase. | F-13; paragraph after step 10; section 4 "Open sessions"; REQ-UPD-25; Risks; manual check |
| C-11 | minor | Adopted. `--ignore-scripts` on both npm commands; the non-goals say the dependencies are outside the checksum; shrinkwrap or bundling later. | Non-goals; step 5; REQ-UPD-11; Risks; Later phases 1 |
| C-12 | minor | Adopted. `https:` only, `http:` on loopback; a mirror is trusted like code. | Section 1 source; environment table; REQ-UPD-11; AC-10 |
| C-13 | minor | Adopted. Reworded. | Section 3 "Placement"; REQ-UPD-7 |
| C-14 | minor | Adopted. The failure text names the log by how the daemon runs. | F-22; step 7 |
| C-15 | minor | Adopted. "Old version still answers" fails after 10 s; a silent port is waited on up to 120 s while the pid lives; the failure prints the previous tarball and when going back is safe. | Step 7; REQ-UPD-14; AC-12 |
| C-16 | minor | Adopted. `status.node` and the manifest's `engines`; checked for both Nodes before installing. | Section 2 "Node"; manifest; REQ-UPD-24; AC-02 |
| C-17 | minor | Adopted. Without a daemon the CLI takes mode and hub URL from the team credentials. | Section 2 "Without a daemon"; REQ-UPD-5; AC-15 |
| C-18 | minor | Adopted. The installer reads the manifest for `latest` and downloads by version. | Installer bullets; REQ-UPD-20; AC-16 |
| C-19 | minor | Adopted. Preconditions of `reexec` stated, `argv[0]` noted, `MESH_UPGRADED_FROM` deleted once read. | F-18; step 10; section 4; REQ-UPD-18; AC-08 |
| C-20 | minor | Adopted. Cut: the capped hub target, `--version`, `MESH_PACKAGE`, the third width, CSI-u, the NFS paragraph. Kept: the "daemon behind" case, because it is the retry path of a failed restart and now the installer's restart. | Section 2 table; section 3 widths; section 4 key; Later phases |
| C-21 | minor | Adopted. Install kind `root` with its own text. | Install kinds table; AC-09 |
| C-22 | nit | Accepted and stated: one zombie entry per run whose waiter spans the re-execution. | Section 4 "Headless runs"; Risks |
| C-23 | nit | Adopted. Only three names are new; `onOff` is the closure already inside `setupCommand`, where the new flag is parsed too. | F-17; section 6 config and environment |
| C-24 | nit | Adopted. The manual notice names the install kind; the 409 carries a reason and the TUI has a text per reason. | Section 3 cases; section 4 table; routes table; AC-05, AC-07 |
| C-25 | nit | Adopted as "neither": only `\x12`. | Section 4 key; REQ-UPD-9 |
| C-26 | nit | Adopted. The route is logged and limited to once per 30 s. A caller cannot be named beyond "holds the key", so the log has the time and the request's user agent only. | Step 7; routes table; REQ-UPD-15; Risks; AC-13 |


## Rollout result (2026-12-11)

- **Built** by Opus agents, plan steps 1 to 9, on `feat/rl33-update-available`. Fable cold diff reviews: r1 changes requested (1 blocker, 1 major, 6 minor, 2 nit), r2 approved (0 blocker, 0 major, 4 minor, 4 nit); see `reviews/2026-12-11-rl33-diff-r1.md` and `-r2.md`. Final gate: eslint, tsc (root and web), depcruise, vitest 198 files (3391 passed, 121 skipped: Postgres), tsdown.
- **0.1.51** was tagged, but its release job failed at `gh release create` after both smoke steps passed. The job log is not public, so the cause is unknown. 0.1.51 has no release package.
- **0.1.52** is 0.1.51 with a release step that retries, finishes a draft left by an earlier attempt, and reports gh's error as a public annotation. It published all five assets on the first attempt.
- **0.1.53** has no code change. It is the proof release.
- **Proof on Linux with systemd (ghost2):**
  - 0.1.50 → 0.1.52 by the installer path (npm into `~/.local`, then `mesh upgrade --restart`, which took the legacy service restart with 0 live runs).
  - `mesh up --install` and `daemon-reload` gave `KillMode=process`.
  - `mesh upgrade --restart` restarted the daemon in place (pid unchanged).
  - `mesh upgrade --check` reported 0.1.53 held by the hub gate (team hub on 0.1.49).
  - `mesh upgrade --force` downloaded 0.1.53, verified its SHA-256, kept 0.1.52 for rollback, installed it, and restarted the daemon in place (pid 3747044 before and after, service active), then refreshed the setup.
  - The CLI run under the system Node 18 refused the upgrade at the engines check, changing nothing; the same command under Node 24 succeeded.
- **Not proven here:** macOS with launchd; Ctrl+R pressed in a real terminal on a public release (the r2 review drove the TUI's Ctrl+R and execve under a pty against a fake daemon); a non-forced upgrade, which needs the team hub on 0.1.53 first.
