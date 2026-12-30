# Install

Requirements: Claude Code (2.1.314 or later) or OpenCode (2.2.4 or later, see [OpenCode](#opencode)), Node 22.13+ or 24, `curl`, and tmux for `mesh run`, jump, paste delivery and the aide in tmux ([the aide](aide.md#the-aide-in-tmux)).

```bash
curl -fsSL https://github.com/arielik/mesh-harness/releases/latest/download/install.sh | sh

mesh setup      # writes ~/.config/mesh/daemon.json, adds 9 hooks to ~/.claude/settings.json,
                # registers the mesh MCP server and installs the mesh skill (~/.claude/skills/mesh)
mesh up         # the daemon; or `mesh up --install` and run the printed command to keep it running
mesh doctor     # checks claude, curl, tmux (and its escape-time), hooks, MCP, daemon and hub
mesh status     # Solo, team hub, or "hub offline, working locally"
```

You are now in **Solo** mode: goals, plans, steps and records work on a local hub inside the daemon. The CLI uses it automatically. Its web dashboard is at the URL `mesh status` prints. To choose between Solo and a team hub, see [standalone or joined to a team hub](standalone-or-team.md).

The installer puts the package under `~/.local` with npm (the command is `~/.local/bin/mesh`; no sudo). Options, as environment variables: `MESH_VERSION=0.2.0` for a given release, `MESH_PREFIX` for another location, `MESH_PACKAGE=<file or URL>` to install a package you already have, `MESH_REPO` for a fork, `MESH_RELEASE_URL` for a mirror of the releases (below). From 0.1.51 on the installer checks the package against the release's `SHA256SUMS` (with `sha256sum` or `shasum`) before npm sees it, and stops on a mismatch; for the latest release it first reads the version from the release's `mesh-harness.json`, so the package and the sums come from the same release. A release older than 0.1.51 has no sums: the installer says so and installs. A `MESH_PACKAGE` is installed as given. Other ways in:

- `npm install -g mesh-harness`, once the package is published to npm (the release workflow does it when the repository has an `NPM_TOKEN` secret);
- from a clone: `pnpm install && pnpm build`, then `alias mesh="node $PWD/dist/main.mjs"`.

**Updating.** From 0.1.51 on, the terminal UI (`mesh`) tells you when a newer release exists, with one green line above its key hints:

    ▲ mesh 0.1.52 is available (this is 0.1.51) · Ctrl+R upgrades and restarts mesh

Press **Ctrl+R**, then Enter on the confirm line (Esc or any other key cancels). mesh downloads the release package, checks its SHA-256 against the release's manifest (`mesh-harness.json`), installs it with npm (`--ignore-scripts`) into the prefix the running mesh came from, restarts the daemon in place, refreshes the hooks, the MCP server and the skills for the agents you set up (and starts the build of the [TUI startup snapshot](#startup-speed-the-cache-folder-and-the-tui-snapshot) in the background), and reopens the terminal UI on the new version. If the install or the check of the new package fails, the previous version is installed again and the daemon is not touched. From a shell, **`mesh upgrade`** does the same with no prompt (typing it is the consent): `mesh upgrade --check` only looks (`--json` for scripts), `mesh upgrade --restart` restarts the daemon on what is installed and refreshes the setup, `--package FILE` installs a local package. Exit codes: 0 upgraded or already current, 1 failed, 2 usage or a refused downgrade, 3 this install does not upgrade itself. `mesh status` and `mesh doctor` also report a known update.

The other notices: `this window runs 0.1.51, mesh is 0.1.52 · Ctrl+R reloads it` (a window left open while mesh was upgraded elsewhere; Ctrl+R reloads it at once), `the daemon runs 0.1.51, this mesh is 0.1.52 · Ctrl+R restarts it` (a daemon never restarted after an update), and, dim, `mesh 0.1.53 is available · it waits for your hub (0.1.52) to be upgraded` (the hub-first rule below). A terminal under 70 columns gets a short form. Colour is off when `NO_COLOR` is set or `TERM` is `dumb`.

A yellow `▲ not logged in to <hub> … · l logs in` line (above the update line when both show) means the daemon has no working login to its team hub; `l` runs `mesh login` for that hub without leaving mesh (Ctrl+C cancels).

Only an install made by the installer or `npm install -g` into a prefix you own, as a user other than root, upgrades itself. A source checkout, a system prefix you cannot write, mesh run as root and an install by another tool (Homebrew, Nix, pnpm, a container image) still get the notice, ending in `this install does not upgrade itself (<kind>)`; update those the way they were installed. mesh never downgrades.

**Upgrade the hub first.** Each release names the oldest hub it works with (`minHub` in its manifest, from 0.1.104). On a team hub, a daemon is offered a release only when the hub runs that version or a newer one, so a release that needs nothing new of the hub does not wait for it. A mesh older than 0.1.104 does not read `minHub`: it waits until the hub runs the release itself. Until then the notice is the dim "waits for your hub" line, and Ctrl+R says so. `mesh upgrade --force` skips the wait. In Solo there is no wait. From 0.1.75, `mesh upgrade` checks the hub's version again before it says "waits for your hub" (the daemon's answer can be up to an hour old); offline, it uses the daemon's last answer.

**A Node too old for the release.** A release names the Node it needs (`engines` in its manifest). When the Node that runs `mesh upgrade` is older (a shell without nvm finds the system Node, say), `mesh upgrade` runs itself again, with the same flags, on a Node that fits: the daemon's own Node (from 0.1.94), else the newest one under `$NVM_DIR` or `~/.nvm`. It says so in one line. When it finds none, it changes nothing and says which Node the release needs. Ctrl+R in the terminal UI does not run itself again: it shows the command to type.

**Running work survives.** The daemon restarts in place (same process id, same service unit, same terminal): headless runs in flight and the tmux sessions the daemon launched keep running, and the new daemon loads the runs again. For the minute the package is replaced, the daemon starts no new headless run and launches no session; those start right after. Open Claude Code and OpenCode sessions keep their old hooks and their `mesh mcp` until you restart them; `mesh doctor` lists how many. An upgrade ignores Ctrl+C and a closed terminal while it installs; a `mesh upgrade` run later repairs one that was cut short (a power cut, `kill -9`).

Run the installer again to come from 0.1.50 or earlier, to install a given release (`MESH_VERSION`), or to repair a mesh that no longer starts. When you already ran `mesh setup`, the installer runs `mesh upgrade --restart` (the hooks, the skill and the MCP server, and the daemon restarted in place); with a release older than 0.1.51 it refreshes the setup and restarts the user service as before.

**Update checks.** The daemon looks for a new release 60 s after it starts and then every hour, and keeps the answer in `<stateDir>/update.json` (so restarts make no extra requests); Ctrl+R with no notice and `mesh upgrade --check` check at once. Each check is one HTTPS request for `mesh-harness.json` from `https://github.com/arielik/mesh-harness/releases/latest/download/` (the releases of `MESH_REPO` for a fork, or `MESH_RELEASE_URL`), with the header `User-Agent: mesh-harness/<version>` and nothing else: no machine id, no user, no hub address. No GitHub API and no token. On a team hub the daemon also reads the hub's public `/healthz` for its version. A failed check shows nothing, blocks nothing and is tried again after 10 minutes. Turn checks off with `mesh setup --update-check off` (then restart the daemon) or `MESH_UPDATE_CHECK=off` in the daemon's environment (the service unit); a source checkout never checks. `mesh upgrade --check` still checks when you ask.

What the checksum proves: the package is the one the release's manifest names, not damaged or truncated, and from the same release. It does not prove who made the release (the trust anchor is HTTPS to the release host, as for the installer). The package's dependencies come from the npm registry at install time and are outside the checksum, as with the installer.

**A releases mirror.** A team that cannot reach GitHub serves the release assets from any static web server at `<base>/latest/download/<file>` and `<base>/download/v<version>/<file>` and sets `MESH_RELEASE_URL=<base>` for the daemon, `mesh upgrade` and the installer. The base must be `https:` (`http:` only on a loopback host). A mirror is trusted like the code it serves. `schemas/release-manifest.json` describes `mesh-harness.json`.

To join a team hub (what the team then shares, what stays local, and how to go back: [standalone or joined to a team hub](standalone-or-team.md)):

```bash
mesh login --hub https://mesh.example --token <token>   # or --provider kanidm (OIDC in the browser; over SSH, paste the code it shows)
mesh logout                                             # back to Solo
```

## Installing a team hub

The hub is the same `mesh` binary (`mesh hub`). Pick how to run it:

- **One replica on SQLite** (the default). `mesh hub init` and `mesh hub --config mesh-hub.yaml` on any machine or VM, or the container image with the file in a volume. Back up with `mesh hub backup`.
- **Several replicas on Postgres**. Set `db:` (or `MESH_HUB_DB`) to a `postgres://` URL and run as many replicas as you like behind a load balancer. Use the container image built from the `Dockerfile`, and `deploy/kubernetes/` as a starting point. Back up with the database's own tools (`pg_dump`, snapshots).

A hub that started on SQLite moves to Postgres once with `mesh hub migrate`. Details in [operations](operations.md#running-the-hub).

**A link to the mesh-ai dashboard** (RL-64). When your team runs the mesh-ai dashboard, set its base URL in the hub config, `dashboard_url: https://dash.example` (an `http` or `https` URL; a trailing `/` is removed), or in the environment, `MESH_HUB_DASHBOARD_URL`, which wins over the file. Another value stops the hub at start with an error that names `dashboard_url`. With it, the hub's web UI after sign-in shows Live (Needs you), Goals, Mine (Agents) and Roster as one link each to the dashboard, and its nav links there; the sign-in page and the goal page stay (the goal page adds a link to the goal in the dashboard). `GET /v1/live` carries it as `dashboardUrl`. Without it the web UI keeps its views.

Uninstall: `mesh setup --uninstall` restores your settings file byte for byte and removes the MCP server, the skill and, if you installed it, the OpenCode plugin. Then `npm uninstall -g --prefix ~/.local mesh-harness` removes the command.

## OpenCode

mesh tracks OpenCode sessions too (OpenCode v2, 2.2.4 or later):

```bash
mesh setup --agent opencode   # OpenCode only; --agent all for Claude Code and OpenCode
opencode service restart      # OpenCode loads plugins at start: restart open sessions and the desktop app too
mesh doctor                   # checks opencode, the plugin and the skill
```

This writes two files and edits none:
- the plugin `~/.config/opencode/plugins/mesh-harness.js`. It reports session state to the daemon, gives OpenCode the mesh MCP tools and hands sessions mesh's messages;
- the skill `~/.config/opencode/skills/mesh/SKILL.md`.

`OPENCODE_CONFIG_DIR` moves both. `mesh setup --agent opencode --uninstall` removes them; `opencode.json` is never touched. Like the hooks, the plugin never sends prompt text, only its length.

OpenCode sessions show in the list with `[oc]` (`mesh ls`) or `·oc` (the TUI). Sessions on the shared background server (the default `opencode`, and the desktop app) report their state but not their terminal, so `mesh jump` can't reach them. `mesh run --agent opencode` starts `opencode --standalone`: a private server per window, so mesh knows the pane, the step and the autopilot level.

## The mesh skill

`mesh setup` installs a Claude Code skill at `~/.claude/skills/mesh/SKILL.md`: how to work on a mesh step, which tools to call, how to ask your person. Claude loads it only when a session needs it, so sessions that don't use mesh carry nothing extra. The MCP server adds one always-on sentence pointing at it. `mesh skill` (or `mesh --skill`) prints the copy that matches your mesh; the same text is in [`skills/mesh/SKILL.md`](../../skills/mesh/SKILL.md). Older versions of mesh added a block to `~/.claude/CLAUDE.md` instead; `mesh setup` removes it. A skill named `mesh` that mesh did not write is left alone.

## Notifications

When a session needs you, mesh tells you. Choose how with `mesh setup --notify <mode>`:

| Mode | What you get |
|---|---|
| `desktop` (default) | the OS notification service (`notify-send` on Linux, Notification Center on macOS) |
| `terminal` | an OSC 9 notification written to the session's own terminal. Terminals that support OSC 9 (iTerm2, WezTerm, Ghostty, kitty, Windows Terminal and others) show it, also when the session runs on another machine over SSH. Inside tmux it needs `set -g allow-passthrough on` (tmux 3.3+). |
| `both` | both of the above |
| `off` | none |

## What the hub sees

On a team hub, the daemon always reports a session in full while it holds a mesh step, and how many sessions the machine has in each state. What else it reports depends on the machine's share level (`shareSessions` in `daemon.json`):

| Level | What the daemon sends | Who sees a session without a step |
|---|---|---|
| `steps` | step holders, counts and the level; no repo inventory | nobody (it stays on your machine) |
| `me` (default for new setups) | also the sessions without a step, as metadata, and the repo inventory | only you (Mine page, `mesh machines`) |
| `all` | the same as `me` | the whole team (Live page, `GET /v1/live`) |

A session holding a step is visible to everyone whatever the level. Admins see other people's `me` sessions only as counts.

**Subagent runs and skills.** A subagent run with a team label is always sent (as before). Other subagent runs and skill names are sent only from a session that holds a step, or under level `all`; under `me` and `steps` they stay on your machine. The run's description and the skill's arguments are never sent.

```sh
mesh setup --share-sessions me      # the default for new setups; restart the daemon
mesh setup --share-sessions all     # show them to the team
mesh setup --share-sessions steps   # report step holders only
```

`--share` is an alias of `--share-sessions`. An existing `daemon.json` keeps its level (one without the field means `steps`) until you give one.

A session without a step is reported as metadata only: its state and what it is waiting for, repo name, session name, its labels, its accept override (if any), agent, autopilot level, turn counts, timestamps and its role (`aide`). Its folder, tmux pane, process, transcript and message text stay local. If you switch back to `steps`, those sessions leave the Live page, the Mine page and `GET /v1/live` at the daemon's next sync. The same happens when a session finishes or releases its step. The hub keeps its last record of the session, without showing it, so it can still deliver messages to it (hub v0.1.9 and later; older hubs keep showing the last record).

The repo inventory (`me` and `all`) is the ids and names of the git checkouts under `workspaceRoots` (two folder levels deep) and of the current sessions' repos, never a path. The daemon rescans at most every 5 minutes and sends the list only when it changes. Under `steps` it sends an empty inventory, which clears one stored earlier.

Every sync also carries the machine's **accept policy** (`accept` in `daemon.json`, below), so the hub can decide when an offer is made whether it is taken automatically. `assignments` stays on the machine.

Upgrading: upgrade every hub replica to v0.1.10 before the daemons. A `me` daemon sends its sessions without a step only after its hub confirmed (in the sync reply) that it applies the visibility rule; until then it sends step holders only and logs `the hub does not support share level me; sending step holders only`. A v0.1.7 to v0.1.9 daemon set to `all` reports no share level, so its sessions without a step are shown to their owner only until it is updated.

## Offers: `accept`, `assignments` and `maxSessions`

These fields of `daemon.json` say what happens when someone offers this machine work (`mesh assign`, see [Offers and accept policy](concepts.md#offers-and-accept-policy)):

| Field | Values | Default |
|---|---|---|
| `accept` | whose offers are accepted automatically: a list of rules `self` (your own offers), `user:<id>`, `machine:<nickname or id>`, or `["off"]` alone | `["self"]` |
| `assignments` | what the daemon does with an offer: `deliver` (accept an automatic offer for an idle session in the repo, else list it for you), `launch` (as `deliver`, but start a session with `mesh run <repo> --step <step> --no-tui` when none is idle), `off` (decline every offer) | `deliver` |
| `maxSessions` | under `assignments: launch`: an offer starts a session only while fewer than this many sessions are live on the machine (non-ended sessions, plus sessions launched for an offer in the last two minutes that have not shown up yet); otherwise the offer is listed for you. A whole number from 1 to 1000. It does not limit `mesh run`, `mesh accept --launch` or sessions you start yourself | absent (no limit) |

```sh
mesh setup --accept self,user:bob    # or: --accept off; restart the daemon
mesh setup --assignments launch      # deliver, launch or off
mesh setup --max-sessions 4          # or: --max-sessions off (no limit); restart the daemon
```

A `daemon.json` without these fields works as before (the defaults). The hub sees `accept` (synced with the machine facts), not `assignments` or `maxSessions`.

## Headless runs

A daemon (mesh 0.1.15 or later) with at least one `workspaceRoots` entry runs headless steps
offered to it (see [Headless steps](concepts.md#headless-steps)); it tells the hub so on every
sync.

- **`MESH_CLAUDE_BIN`**: the Claude Code executable headless runs start (default `claude` on the
  daemon's `PATH`). Set it in the daemon's environment (the service unit) when `claude` lives
  elsewhere.
- **Runs directory**: `<stateDir>/runs/` (Linux: `~/.local/state/mesh/runs/`), one folder per run
  with its run file and logs. mesh never deletes them; remove old ones by hand.
- A run counts toward `maxSessions` whatever `assignments` says (`deliver` and `launch` both run
  headless offers, `off` declines them); at the cap it is queued. Your own open sessions on the
  machine count too.
- Setting up a machine for scheduled reviews, step by step: [scheduled reviews](scheduled-reviews.md#set-up-a-runner-machine).

### Which checkout a run uses (0.1.72)

A repo can have more than one checkout under the workspace roots: the main clone, its git
worktrees, and old copies. For a headless run, a `run` proposal of the aide and a launch of
`assignments: launch`, the daemon scans the roots again and ranks the checkouts of the repo. The
first key that differs decides:

1. A folder from the `checkouts` map of `daemon.json`.
2. The **main checkout**: the folder name is the repo name (in lower case), and `.git` is a folder
   (not a git worktree).
3. The least depth below the root.
4. The newest `HEAD` commit (git reads it only for checkouts that tie on keys 2 and 3).
5. The scan order (roots in config order, names sorted).

Do not add a root inside another root. The daemon counts each folder once, at its least depth. So
with the roots `~/vpc-devel` and `~/vpc-devel/v6worktree`, an old copy in `v6worktree/` has the same
depth as the main checkout, and only the `HEAD` commit time decides.

When the main checkout has another name (for example the clone `sdn-vpc-api` of the repo
`vpc-api`), or you want another folder, add a `checkouts` map:

```json
"checkouts": {
  "vpc-api": "~/vpc-devel/sdn-vpc-api",
  "gitlab.lab/vpc/vpc-node-agent": "/srv/checkouts/vpc-node-agent"
}
```

A key is a repo id, a path suffix or a name. A value is an absolute folder or starts with `~/`. The
folder must be the root of a checkout of that repo; else the daemon logs
`daemon.json checkouts: <key> -> <folder> refused: <reason>; the scan chooses` and uses the
ranking. The map applies only on a machine with workspace roots. Restart the daemon after a change.

The daemon then checks how far the chosen checkout is behind its remote. It does not fetch: it
compares `HEAD` with a local remote-tracking ref, the default branch of the remote
(`<remote>/HEAD`), else the upstream of the checked-out branch, else `<remote>/main` or
`<remote>/master`. A checkout on a feature branch with an upstream and no `<remote>/HEAD` is
compared with that upstream, so it can look fresh. The `staleCheckout` key sets the rule:

```json
"staleCheckout": { "behind": 200, "action": "warn" }
```

- `warn` (default): at `behind` or more commits, the daemon logs
  `checkout <dir> is <n> commits behind <ref> (staleCheckout.behind 200); it is used`, and the run
  starts.
- `refuse`: the run does not start. The daemon declines the offer (the hub can offer the step to
  another machine), a `run` proposal is refused (`stale-checkout`), and a launch is not made.
- `off`: no check.

When the daemon cannot find the count (no remote, no remote-tracking ref), it logs
`behind count unknown` and the run starts, also with `refuse`.

The daemon log names the folder and `HEAD` of each run:
`checkout of <repo>: <dir> at <HEAD> (main, 1 of 3; next: <dir>)` and
`run <id>: started <step> (pid <n>) in <dir> at <HEAD>`. `mesh runs` shows
`from <dir> @<HEAD>`, and `mesh runs --json` gives `checkoutPick` in each run file.
From 0.1.75, the daemon logs the `checkout of` line and the `behind` line of a folder when they
change, and at least once an hour, not at each retry of an offer. A `refused` line is logged each
time.

On the hub, `artifacts` in `mesh-hub.yaml` sets the limits of hub-stored artifacts:

```yaml
artifacts:
  max_bytes: 1048576     # per artifact (default 1 MiB)
  per_round: 10          # per step round (default 10)
  retention_days: 365    # content of done/dropped goals' artifacts is pruned after this; 0 keeps it
```

The daemon accepts local request bodies up to 4 MiB, so a `max_bytes` above about 4 MiB is limited
by the daemon, not the hub.

`calibration` sets when the hub opens a calibration goal for an agent (v0.1.20):

```yaml
calibration:
  threshold: 5           # uncalibrated dismissals of one agent hash that open a calibration goal (whole number ≥ 1)
```

`spot_checks` turns on spot checks of deciding agents (0.1.35; off when the key is absent, see
[concepts](concepts.md#spot-checks)). An empty value takes the defaults:

```yaml
spot_checks:
  rate: 0.05             # share of eligible agent decisions sampled (0 to 1)
  min_per_week: 1        # samples per agent hash per 7 days, at least (0 to 100); rate and min_per_week can't both be 0
```

`decider_suspend` is the overrule-share rule (0.1.48, see [concepts](concepts.md#overrule-caps-suspension-and-skipped-stages)):
when people overrule a share of an agent hash's stage decisions, the hub suspends that hash. The
defaults apply when the key is absent or empty; `decider_suspend: false` turns the rule off (a
person's suspension works either way):

```yaml
decider_suspend:
  share: 0.2             # suspend at this share of overruled decisions (more than 0, at most 1)
  window: 14d            # the decisions counted: those of the last 1d to 90d
  min_decisions: 10      # and only from this many decisions in the window (1 to 1000)
```

## Hooks

| Hook | Kind | Why |
|---|---|---|
| `SessionStart`, `UserPromptSubmit`, `Notification`, `SessionEnd` | async `curl` | session state, model, human prompts (never their text) |
| `Stop` | HTTP, 3 s timeout | turn end, effort and permission mode, and the moment mesh can hand the agent a queued message |

Each hook sends the version of the hook commands (`X-Mesh-Hooks`) and, for the async ones, the time it ran (`X-Mesh-At`, from `date +%s%N`; seconds only where `date` has no `%N`). Async hooks can arrive out of order; a hook that certainly ran before the one that set the session's current state updates counters but not the state. `mesh doctor` reports hooks written by an older mesh, and open sessions still sending them.
| `SubagentStart`, `SubagentStop` | async `curl` | workflow programmes: role, timing, Claude Code's own record of each subagent |
| `PostToolUse` (matcher `Skill`), `UserPromptExpansion` | async `curl` | the skill name, never its arguments or the prompt (0.1.47; `UserPromptExpansion` needs Claude Code 2.1.322 or later, and `mesh setup` leaves it out on an older one) |

All hooks call `127.0.0.1` only. A daemon that is not running costs nothing; the `Stop` hook gets "connection refused" at once.

## After upgrading Claude Code

```bash
pnpm test:claude   # re-checks every Claude Code behaviour mesh relies on (haiku, about a minute)
```

## A hub behind a company or lab CA

Node.js checks TLS against its own bundled list and ignores the operating system's certificate store.
mesh adds the system store (Node 22.19+ or 24.5+), so a hub whose certificate chains to a CA
installed on the machine (for example in `/usr/local/share/ca-certificates/` and `update-ca-certificates`)
works for `mesh login`, the daemon and the MCP server, as it does for curl. The daemon (`mesh up`) and
`mesh hub` add it at start; other commands add it just before their first https request, so commands that
only talk to the local daemon (`mesh ls`, the TUI, `mesh mcp`) don't spend the 70 ms it takes. On an
older Node, point `NODE_EXTRA_CA_CERTS` at the CA file instead. `MESH_SYSTEM_CA=off` turns the system
store off.

## Startup speed: the cache folder and the TUI snapshot

Each `mesh` command loads only its own code (`mesh --version` about 35 ms, `mesh ls` about 150 ms, where
0.1.78 took about 350 ms for any command), and mesh keeps two kinds of files it can rebuild at any time in
its cache folder, `MESH_CACHE_DIR`, else `$XDG_CACHE_HOME/mesh`, else `~/.cache/mesh`:

- `compile-cache/`: Node's compiled code for mesh (one subfolder per Node version). `MESH_COMPILE_CACHE=off`
  turns it off.
- `snapshot/`: a V8 startup snapshot of the CLI (about 12 MB), from which the list (plain `mesh`, `mesh tui`)
  and `mesh jump` start with everything already loaded: the list's first frame comes in about 100 ms instead
  of about 140 ms (0.1.78: about 340 ms). It is built on this machine for this mesh and this Node, checked
  once before it is used. From 0.1.81, `mesh setup` starts its build in the background (detached: setup does
  not wait for it, and prints one line saying so), and so does `mesh upgrade` (and Ctrl+R and the installer),
  whose last step runs the new mesh's `mesh setup`; the first start of the list after an install or an
  upgrade is then already fast. The same step removes the snapshots of other mesh (and Node) versions from
  the folder. Otherwise it is built in the background on the first start of the list that finds it missing
  or out of date (an upgrade of Node), or with `mesh snapshot build`. One lock file per version keeps a
  setup and a start of the list from building it at the same time. A build that fails never fails setup or
  an upgrade: the list starts as before until it is there, and a failed build is tried again a day later
  or at the next `mesh setup`. `mesh snapshot` says where it stands, `mesh snapshot clear` removes it,
  and `MESH_TUI_SNAPSHOT=off` never uses or builds it (setup leaves the folder alone). It needs
  `process.execve` (Node 22.15+ or 23.11+); elsewhere setup skips it without a word.

Removing the cache folder is always safe.
