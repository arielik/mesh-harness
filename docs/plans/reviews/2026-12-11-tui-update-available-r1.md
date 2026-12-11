# Review r1: docs/plans/2026-12-11-tui-update-available.md (RL-33)

- Plan: docs/plans/2026-12-11-tui-update-available.md (written against v0.1.50, 28c8487)
- Date: 2026-12-11
- Reviewer: critic, cold read against the code at 28c8487
- **Verdict: changes requested** (1 blocker, 8 major, 12 minor, 5 nit)

Fact table check: F-1 to F-12 and F-14 to F-16 match the code. F-13 is wrong (C-10) and F-17 is partly wrong (C-23). F-18 holds: `process.execve` exists on Node v24.22.2 and printed no warning. engines is `^22.13.0 || >=24` (package.json:22-24), so 22.13 and 22.14 do lack it. I also ran it under a pty on 24.22.2. Raw mode set before `execve` carries over into the new program, and `process.on("exit")` handlers do not run. After `setRawMode(false)` the terminal is back in canonical mode. Section 5, step 10 depends on this (see C-19).

---

## C-1 (blocker): a systemd restart kills the headless runs and tmux servers the daemon started
Concerns: decision 8, section 4 "Headless runs in flight", the confirm line ("2 headless runs keep running"), REQ-UPD-14, the manual check ("a headless run started before the key press finishes normally").

- The unit has no `KillMode` (src/cli/service.ts:52-62), so the systemd default `KillMode=control-group` applies. `systemctl --user restart mesh.service` sends SIGTERM to every process in the unit's cgroup, not just to MainPID.
- Headless runs are started from inside the daemon. src/claude/headless.ts:151-153 spawns the waiter with `detached: true`, and the waiter starts `claude -p` the same way (headless.ts:61). `setsid` does not move a process out of a cgroup, so these runs stay in the unit's cgroup and are killed.
- `launchStep` (src/main.ts:93) spawns `mesh run … --no-tui`. When no tmux server is running, that creates one (src/mux/tmux.ts:80) inside the service cgroup. A restart then kills that tmux server and every interactive Claude session in it.
- "Adopted, as today" (F-10, and docs/guide/operations.md:155) is only true for a foreground daemon. install.sh has the same problem today (scripts/install.sh:68). The plan makes it one key press away and promises the opposite in the confirm line.

Change:
- For a 0.1.51+ daemon, always restart with `POST /local/restart`, which shuts down and then `execve`s in place. The pid stays the same, so systemd (`Type=simple`, MainPID unchanged) and launchd (KeepAlive) never see a stop, and no cgroup or process group is killed.
- Keep the pid-matched `systemctl`/`launchctl` path only for a daemon that answers 404 to `/local/restart` (older than 0.1.51). Before using it, warn that live runs and any tmux server the daemon started will be killed, and count them from `GET /local/runs`.
- Optionally, add `KillMode=process` to `systemdUnit` as a separate fix. The upgrade must not rely on it, because existing units are not rewritten.
- Rewrite AC-12 to match. Add an AC with a fake runner showing that the systemd path is not taken for a 0.1.51+ daemon.

## C-2 (major): the run hold misses the direct-start path
Concerns: section 5 step 2, REQ-UPD-12, AC-11.

The plan holds runs "in the queued-run loop … next to the `fleetPaused` check" (src/daemon/runs.ts:783). That covers only `queuePass`. `handleOffer` starts a run straight away when there is room (runs.ts:558, `hasRoom() ? beginStart(runId)` then `start`) and never goes through `queuePass`. So an offer that arrives while the package is being replaced starts `claude -p` with an `mcp.json` that points at a half-replaced package.

Change: check `upgradeHeld()` in `handleOffer` before `beginStart`, and leave the run queued if it is held. Do the same at the `launchStep` call (src/daemon/daemon.ts:1265), which the plan names but does not place. AC-11 must also cover a new headless offer that arrives while held: it is queued, not started, and starts once the lock is gone.

## C-3 (major): `status.update` has nothing to verify a download against, and the TUI and the daemon may use different sources
Concerns: section 5 step 1 ("else the daemon's `status.update`") and step 3, `UpdateInfo` in section 6.

- `UpdateInfo` has no `package`, no `sha256` and no `base`. Step 3 needs all three to build the URL and check the hash, so taking the target "from status.update" cannot work on its own.
- `MESH_RELEASE_URL` and `MESH_REPO` are read by both the daemon (the service's environment) and the CLI/TUI (the shell's environment), and the two can differ. The notice can come from mirror A while the download goes to B, or to GitHub.

Change: `runUpgrade` always fetches `<base>/download/v<target>/mesh-harness.json` itself and requires `manifest.version === target`. Add `base` to `UpdateInfo`. Make the CLI's base the one that counts, and print a line when it differs from the daemon's. Say this in REQ-UPD-11.

## C-4 (major): a stale TUI is never told to reload
Concerns: section 3 cases table, REQ-UPD-7.

The plan says several TUIs are normal (one per tmux session). When TUI A upgrades, the daemon comes back on the new version and its `update` disappears, because it is only present when `latest > current` (section 6). TUI B, still running the old code, then matches no case and runs the old version indefinitely. The same happens after `mesh upgrade` from a shell or after install.sh.

Change: add a first case, "this window is behind": `status.version > CliEnv.version` shows `▲ this window runs 0.1.50, mesh is 0.1.52 · Ctrl+R reloads it`. Ctrl+R then only re-executes (step 10, no confirm, no lock). Add it to AC-06 and AC-07.

## C-5 (major): the restart-only path skips the lock and is refused for exactly the installs that need it
Concerns: section 5 step 1 ("go to step 7"), the "daemon behind" row of the cases table, REQ-UPD-17.

- Step 1 refuses every kind except `prefix` with exit 3 before it reaches "go to step 7". "daemon behind" is offered regardless of install kind, and the most common case is a source checkout after `pnpm build` with a foreground daemon. That person sees "Ctrl+R restarts it", and the key then fails with the checkout text.
- "Go to step 7" jumps over step 2, so a restart-only run takes no lock. It can then restart the daemon while another upgrade is in the middle of step 5. The installed version it reads at that moment comes from a package folder npm is still writing.

Change: split `runUpgrade` into `restartOnly`, which works for every install kind and needs nothing but a daemon that answers `/local/restart`, and `install`, which is `prefix` only. Both take the lock. Read the installed version only while holding the lock.

## C-6 (major): `MESH_PACKAGE` and `--package` are underspecified and unsafe as an environment variable
Concerns: section 5 step 1, the Environment table, the release workflow smoke step, AC-14.

- install.sh already reads `MESH_PACKAGE`, and there it may also be a URL (scripts/install.sh:38-41). People export it for a local install. Any leftover value turns every later TUI Ctrl+R into "install this stale local file, with no manifest and no checksum", which may be a downgrade.
- With no manifest, the target version is unknown before npm runs. So the step 1 comparisons, the gate, the "never a downgrade" rule and "already installed, go to 7" cannot be evaluated.
- The smoke step (`mesh upgrade --package out/mesh-harness.tgz --no-restart` in a prefix that already holds that same version) has undefined behaviour. It may exit 0 at "nothing newer" without installing anything. Step 4 would also try to download the current version from a release that does not exist yet, because `gh release create` runs after the smoke step (release.yml:52).

Change: drop `MESH_PACKAGE` from `mesh upgrade`. Keep only `mesh upgrade --package FILE`; the TUI never uses it. Read `package/package.json` out of the tarball first to get the target version, then apply the same downgrade rule as `--version`. Define `--package` of the installed version as a reinstall. In the smoke step, first install a fixture or previous version, or assert that the reinstall really happened (`--version` output and the package folder's mtime).

## C-7 (major): `--version` lets someone downgrade into a daemon that cannot start
Concerns: non-goals ("Downgrades by key … at the person's own risk"), section 5 step 1.

The daemon store and the Solo hub refuse a database migrated by a newer mesh (src/store/db.ts:294, "newer than this mesh"). An older target passes step 6, because `--version` loads nothing from the store. It then fails at step 7, which by design does no rollback. The result is a broken mesh that `mesh upgrade` cannot fix, since it now runs on the old version.

Change: in v1, refuse a target older than the installed version (exit 2, with a pointer to install.sh and `MESH_VERSION`). If downgrades stay, require `--force`, warn about the database, and keep the newer tarball for the way back.

## C-8 (major): AC-13 and AC-14 cannot be run hermetically as written
Concerns: AC-13, AC-14, work breakdown step 4.

- `up` is a module-level constant in src/main.ts:36, and the file calls `dispatch(process.argv…)` at import time (main.ts:242). A test cannot import it to pass in a fake `reexec`. The existing tests spawn `src/main.ts` as a child process (test/m46-ops.test.ts:238), and a child process cannot receive a fake.
  - Change: step 4 must move the `up` wiring into an importable `upCommand(deps)`. It cannot go under src/cli, because `cli` may not import `daemon`, `store` or `hub` (.dependency-cruiser.cjs:17). Put it in a top-level file such as `src/up.ts`, which is outside every boundary module. Name the file in the work breakdown.
- AC-14 runs real npm. Without isolation it reads the developer's `~/.npmrc` (registry, proxy, auth), uses the shared npm cache, and may make network calls for audit, fund or update notices.
  - Change: run it with `npm_config_userconfig`, `npm_config_cache` and `npm_config_globalconfig` pointing at temp files, plus `--offline` and `npm_config_update_notifier=false`. Mark it skippable when `npm` is missing.

## C-9 (major): interrupts during the upgrade are not handled
Concerns: section 4 "Progress and errors", section 5 steps 5 to 7.

After `leave()` the terminal is back in cooked mode. A Ctrl+C sends SIGINT to the whole foreground process group, which includes npm. Closing the tmux pane sends SIGHUP. Either one kills npm partway through reify and kills the TUI. It leaves the lock behind (stale after 15 minutes or once the pid is dead) and possibly a half-installed package with no rollback. `mesh upgrade` typed in a shell has the same problem.

Change: while the upgrade runs, ignore SIGINT, SIGHUP and SIGTERM in the upgrading process and print `upgrade in progress; it cannot be interrupted safely`. Spawn npm with `detached: true` so it is in its own process group. State the recovery rule explicitly: a stale lock plus an installed version that fails the step 6 check means the next `mesh upgrade` reinstalls the target or the previous tarball. Add a test with a fake runner.

## C-10 (minor): F-13 is wrong. The build is not a single self-contained file
Concerns: F-13, the paragraph after step 10 ("safe because the build is one file"), section 4 "Open Claude Code … sessions", the Risks table.

tsdown externalizes `dependencies`. dist/main.mjs imports `hono`, `@hono/node-server`, `@modelcontextprotocol/sdk/server/*.js`, `openid-client`, `pg`, `yaml` and `zod` from `<pkg>/node_modules` (checked in the built dist/main.mjs). npm replaces that tree while old processes are still running. Ajv inside the MCP SDK compiles validators on first use and resolves its runtime modules lazily. So an open session's old `mesh mcp`, the old daemon before its restart, and the TUI during steps 6 to 9 can load files from the new tree, or hit a missing file during the swap.

Change: correct F-13. Make sure steps 6 to 9 run no dependency code path for the first time; preloading before step 5 is one way. Add to the manual check: one MCP tool call from a session opened before the upgrade, made after the upgrade.

## C-11 (minor): the checksum does not cover dependencies, and npm runs their install scripts
Concerns: non-goals, section 5 step 5, the Risks table.

The tarball ships no lockfile, because pnpm-lock is not in `files` (package.json:28-37). `npm install` therefore resolves the seven dependencies by semver range from the registry at upgrade time and runs their lifecycle scripts.

Change: add `--ignore-scripts` to both npm commands (step 5 and the rollback reinstall); none of the seven dependencies needs an install script, but confirm that in the spec. Say plainly in the non-goals that the dependencies are not covered by the checksum. Consider shipping `npm-shrinkwrap.json` later.

## C-12 (minor): a plain-http mirror is accepted
Concerns: `MESH_RELEASE_URL`, REQ-UPD-11.

The manifest and the tarball come from the same `<base>`. Over `http://`, anyone on the path can rewrite both, and the hash check passes.

Change: accept only an `https:` base, plus `http:` on loopback (the tests need that). Document `MESH_RELEASE_URL` as trusted like code.

## C-13 (minor): REQ-UPD-7 contradicts the placement table
Concerns: section 3 "Placement", REQ-UPD-7.

On the offers, pulses and machines panels the plan places the notice above the status line, which sits above the footer (render.ts `renderOffers`/`renderPulses`/`renderMachines` footer arrays). When a status is shown, the notice is therefore not "directly above the key hints".

Change: reword REQ-UPD-7 as "directly above the hints, or above the status line on the panels whose status sits above the footer".

## C-14 (minor): the daemon log path is wrong for systemd and foreground daemons
Concerns: section 5 step 7 failure text.

`<stateDir>/daemon.log` exists only through the launchd plist (src/cli/service.ts:39-42, src/main.ts:53). The systemd unit logs to the journal, and a foreground daemon logs to its own terminal.

Change: print the log location for each restart path, for example `journalctl --user -u mesh.service -n 50` for systemd.

## C-15 (minor): the 30 s wait and the failure output
Concerns: section 5 step 7.

A Solo hub migration on a large database can take longer than 30 s.

Change: tell apart "nothing answers on the port" (keep waiting up to 120 s while the pid is alive) from "the old version still answers" (fail at once). On failure, print the kept previous tarball and say when going back to it is safe: only when the log shows the new daemon failed before it migrated.

## C-16 (minor): the version check runs on the TUI's Node, not the daemon's
Concerns: Risks row "A release raises the Node floor", step 6.

The unit pins an absolute Node path (service.ts:55, `ExecStart=<node>`), which can differ from the TUI's Node (nvm).

Change: add `node: process.version` to `GET /local/status`. Step 6 checks the target's `engines` against both Node versions and refuses before step 5 if either one is too old.

## C-17 (minor): `mesh upgrade` without a running daemon has no defined gate input
Concerns: section 5 step 1 ("a fresh checkRelease with the gate of section 2").

With no daemon there is no `status.mode` or `hubUrl`.

Change: specify that the CLI reads the hub from the credentials (`loadCredentials`) to get mode and hub URL, or that it skips the gate and says so.

## C-18 (minor): race in the install.sh checksum for `latest`
Concerns: section 5 "Release workflow and installer".

Two separate `latest/download` requests, one for the tarball (install.sh:44) and one for SHA256SUMS, can land on either side of a new release being published, which gives a spurious mismatch.

Change: when `MESH_VERSION=latest`, fetch `mesh-harness.json` first. Then download the tarball and SHA256SUMS from `download/v<version>/`.

## C-19 (minor): state the `execve` preconditions in the plan
Concerns: section 5 step 10, the `reexec` helper.

My test on 24.22.2 showed that `execve` keeps raw mode and skips `exit` handlers. The plan should require that `reexec` runs only after `setRawMode(false)`, the `ALT_OFF` write, cleared timers and paused stdin, with no cleanup left that relies on `exit`. It should also say that `execve(file, args, env)` takes argv[0] as the first item of `args`.

`MESH_UPGRADED_FROM` must also be removed from `process.env` once it has been read, so it does not leak into `jump`, `mesh run` or other children.

## C-20 (minor): scope is large for a first version
Concerns: the whole plan.

Candidates to cut:
- The capped hub target: fetching H's manifest so that `current < H < latest` gives `target = H`. Simply hold until `latest <= H`.
- `--version` (see C-7).
- `MESH_PACKAGE` (see C-6).
- Three width variants of every notice: two are enough.
- CSI-u key handling.
- The NFS paragraph.

None of these is needed for G1 to G5, and each adds tests.

## C-21 (minor): the refusal text for root is misleading
Concerns: install kinds table.

A root-owned `/root/.local` (common in containers) is classified `system`, which prints "which you cannot write".

Change: give root its own text, "mesh does not upgrade itself when run as root".

## C-22 (nit): zombie waiters after a foreground `execve`
The run waiter is a child of the daemon (headless.ts:151, unref'd). After `execve` the new image does not know about it, so it stays a zombie when it exits, until the daemon ends. Mention this or accept it in the spec.

## C-23 (nit): F-17 and the Environment table, "each added"
`MESH_PACKAGE`, `MESH_REPO` and `MESH_NO_SETUP` are already in `MESH_ENV_RESERVED` (src/core/profiles.ts:106, 108, 120). Only `MESH_UPDATE_CHECK`, `MESH_RELEASE_URL` and `MESH_UPGRADED_FROM` are new. `onOff` is a local closure inside setup (src/cli/mesh-commands.ts:119), not a shared helper.

## C-24 (nit): wrong texts
- "manual: update it yourself: mesh upgrade --check" points at a command that does not update anything. Use the install-kind text.
- For a checkout, the 409 text "(mesh setup --update-check on)" is wrong, because the checks are off because it is a checkout. Return a reason with the 409.

## C-25 (nit): key encodings
tmux with `extended-keys` on can send `\x1b[27;5;114~` (modifyOtherKeys) rather than CSI-u. Either accept both forms or neither (see C-20).

## C-26 (nit): `/local/restart` is reachable by every session
The daemon key is written into every Claude settings file (src/claude/installer.ts:46, `X-Mesh-Key`), so any session or headless run can restart the daemon. Log the caller and rate-limit the route, for example once per 30 s.

---

## Keep these
- The daemon checks once per machine with a cache and backoff, and the TUI only reads `/local/status`. No API token, and no identifiers in the request.
- The CLI installs and the daemon never spawns: this respects `processes-only-in-adapters` (.dependency-cruiser.cjs:47-52).
- The positive install-kind rule: only the npm-prefix layout upgrades itself, and `MESH_PREFIX` is never read.
- The package URL is built from base, version and a regex-checked file name, and the hash is checked before npm sees anything.
- Rollback before the restart, none after it, and the reasoning about migrations behind that.
- The lock, plus holding new runs while the package is replaced (once C-2 is fixed).
- `execve` with a spawn-and-wait fallback, and the leave/enter bracketing already used by `jump`.
- Additive status fields, no hub or schema change, and a no-op against older daemons.
- Hermetic tests through injected fetch, clock and runner and a loopback release server.
- Green for the notice and colour off for `NO_COLOR`/`TERM=dumb`, with existing snapshots unchanged when there is no notice.
- The plan stays generic: no company, lab or host names, and the only default is the repository's own releases.
