# Operations

## Running the hub

```bash
mesh hub init --users alice,bob --listen 0.0.0.0:7700   # once
mesh hub --config mesh-hub.yaml                          # serves the API and the web dashboard
```

Put it behind TLS (any reverse proxy) when it leaves loopback, and set `url:` to the public address. The proxy must not buffer responses: daemons and the dashboard hold a Server-Sent Events stream open, with a ping every 25 s.

There are two ways to run it:

| | One replica on SQLite (the default) | Several replicas on Postgres |
|---|---|---|
| `db:` | a file, `mesh-hub.db` | `postgres://user:pass@db.example.com/mesh` |
| Replicas | exactly one process per file | any number, behind a load balancer, no sticky sessions |
| Restarts and upgrades | a short gap | rolling, with no gap |
| Backup | `mesh hub backup` | the database's own tools |
| Good for | Solo, a team on one machine or VM | a hub run as shared infrastructure |

Don't start two hubs on one SQLite file. On Postgres, every replica migrates the schema at startup under a lock (the first one does the work), hints reach SSE subscribers on every replica (`LISTEN/NOTIFY`), and the periodic work (retention, pausing abandoned claims) runs on one replica at a time. Each replica uses up to 12 database connections.

### Configuration from the environment

Every setting is in `mesh-hub.yaml`; these variables override it (useful in containers):

| Variable | Overrides |
|---|---|
| `MESH_HUB_CONFIG` | the path of `mesh-hub.yaml` (instead of `--config`) |
| `MESH_HUB_DB` | `db:`: a SQLite file or a `postgres://` URL |
| `MESH_HUB_URL` | `url:`, the public address |
| `MESH_HUB_LISTEN` | `listen:`, `host:port` |
| the name in `client_secret_env` | an OIDC provider's client secret |

The startup line prints the database with its password hidden.

### Probes

Both answer without a login.

- `GET /healthz`: liveness. 200 while the process answers, with `{"ok":true,"version":"0.1.55","schema":N,"features":[…]}` (from 0.1.30): the hub's version, the schema this release migrates to (from the code, not the database) and the names of the features it has (`agent-compare`, `alert-notify`, `changes`, `commits`, `debrief-sla`, `efficiency`, `findings-rollup`, `fleet-pause`, `health`, `overlap-policy`, `preset-check`, `profile-fit`, `pulse-runs`, `run-stop`, `runs`, `session-stop`, `spot-checks`, `step-assign-for`, `team-offers`, `trial` in 0.1.43; 0.1.42 adds `decide-for`, `questions-list`, `step-park`, `team-attention`; RL-24 adds `fleet-pause`; RL-25 adds `alert-notify`; RL-26 adds `run-stop`, `session-stop` and `team-offers`; RL-28 adds `goal-members`; RL-29 adds `review-decisions`; RL-30 adds `agent-runs`, `skills` and `step-trial`; RL-31 adds `decider-suspend`, `stage-caps`, `stage-overrule` and `stage-skip-on-fail`; RL-32 adds `run-push`; RL-34 adds `stage-decide-remote`; RL-50 adds `stage-caps-s2`; a release adds names and never removes one). A client checks `features` instead of guessing from a 404. From RL-24 it also carries `paused`: `null`, or the fleet pause `{since, by, via?, reason}` (see [Pause the fleet](#pause-the-fleet)); an older hub has no `paused`, which a client reads as "unknown". It does not touch the database, so a database outage does not get the hub restarted. `GET /health` answers the same (not to be confused with `GET /v1/health`, the pulse scorecard, which needs a login; see [concepts](concepts.md#pulse-health)).
- `GET /readyz`: readiness. 200 with `{"ok":true,"schema":N,"version":"…"}` when the database answers within 3 s and has this release's schema or a newer one (a rolling upgrade has begun); 503 with an `error` (and the `version`) otherwise, and while the hub shuts down.

The hub listens only once its migrations are done.

### Container image and Kubernetes

The repository's `Dockerfile` builds the hub image (Node 24, runs as uid 1000, listens on `0.0.0.0:7700`, reads `/etc/mesh/mesh-hub.yaml`):

```bash
docker build -t mesh-hub .
# one replica on SQLite, with the file in a volume:
docker run -d -p 7700:7700 -v ./mesh-hub.yaml:/etc/mesh/mesh-hub.yaml:ro \
  -v mesh-data:/data -e MESH_HUB_DB=/data/mesh-hub.db mesh-hub
# or on Postgres (run as many as you like):
docker run -d -p 7700:7700 -v ./mesh-hub.yaml:/etc/mesh/mesh-hub.yaml:ro \
  -e MESH_HUB_DB='postgres://mesh:…@db.example.com/mesh' mesh-hub
```

`deploy/kubernetes/` is a generic example with two replicas, probes, a PodDisruptionBudget and a Secret for the database URL and the OIDC client secret. It brings no database. See its [README](../../deploy/kubernetes/README.md).

### Moving from SQLite to Postgres

```bash
# stop the hub first
MESH_HUB_DB='postgres://mesh:…@db.example.com/mesh' mesh hub migrate --from mesh-hub.db
# or: mesh hub migrate --from mesh-hub.db --to postgres://…
```

A one-off, offline copy: every row with its ids, event sequence numbers and times. It runs as one transaction and checks each table's row count before it commits. It refuses a database that already holds a hub; `--force` replaces that hub. Then set `db:` (or `MESH_HUB_DB`) to the URL and start the hub. Keep the SQLite file as a backup. Passing the URL through `MESH_HUB_DB` keeps its password out of your shell history and the process list.

## Backup and restore

On SQLite:

```bash
mesh hub backup /backups/mesh-$(date +%F).db --config mesh-hub.yaml   # safe while the hub runs (VACUUM INTO)
```

To restore: stop the hub, copy the backup over the `db:` file, start the hub.

On Postgres, `mesh hub backup` refuses. Use the database's own tools: `pg_dump` (and `pg_restore` into an empty database), your operator's backups, or managed snapshots.

What is lost without a backup:
- **Kept anyway:** the ledger in git (goal, plan and step records). Every analysis can be rebuilt from it with `mesh ledger export`.
- **Lost:** live state (claims, messages, questions) and the event log.

## Upgrading the hub

On SQLite: stop the hub, install the new version, start it. Migrations run at startup; back up first.

On Postgres: roll the replicas one at a time. A release only adds to the schema (new tables, nullable columns) and removes things one release later, so old and new replicas run side by side during the rollout: once the first new replica migrates, the old ones stay ready on the newer schema.

A hub never opens a database migrated by a newer one: it stops with `database … has schema version <n>, newer than this mesh (<m>)`. Going back to an older hub means restoring the backup taken before the upgrade.

## Upgrading to 0.1.51

0.1.15 to 0.1.22 add headless steps, review records, pulses, debriefs, the roster and calibration ([scheduled reviews](scheduled-reviews.md)); 0.1.23 makes `--help` print help for every command instead of running it (`mesh setup --help` used to run setup); 0.1.24 fixes review paths in a checkout reached through a symlink and a run killed for its budget being reported as crashed. 0.1.25 lets a pulse fire while its last goal waits only on its owner (a debrief), fails a step whose headless run ended without `mesh_done` even when it submitted a record, ends a run that lingers after its `mesh_done`, maps review rules with the agent definition the run started with, pages long item lists instead of cutting them, gives consuming steps the evidence and proposal of each item, adds `env` to profiles (checks up to 1000 characters), allows grep, rg and find in the built-in profiles, keeps seen hub messages per hub, and makes `--help` exit 0 everywhere. Upgrade the hub first: a 0.1.25 daemon's close-as-fail needs a 0.1.25 hub (an older hub closes such a step as done, as before). 0.1.26 lets a profile's `env` set another tool's `MESH_*` variable (only the names mesh itself reads stay refused; the hub checks a profile when it is registered, so upgrade it before registering one) and adds a pulses panel to the terminal UI (`p`). 0.1.27 adds clean-audit goals: a relay stage with `sink` turns its filed items into steps of one standing goal per repo and topic, with `requires` between fixes, `mesh items sink` for items filed earlier, and `mesh goal drop` for any goal; upgrade the hub first (an older hub refuses a preset with `sink`). 0.1.28 lets a review item name the repo it is about (`repo`): the finding's clean-audit goal and step follow that repo, the open steps of an item whose repo changed are moved, and `mesh items retarget` sets the repo of items no audit raises again; upgrade the hub first, then the daemons of the machines that run auditors, then let the auditors add `repo` (an older hub, or an older daemon's `mesh_review`, refuses an item with `repo`). 0.1.29 adds the service scopes `pulses:write` (the pulse write routes) and `profiles:write` (`POST /v1/profiles`), lets a service token act for a person with `X-Mesh-On-Behalf-Of` on those routes and on `GET /v1/fleet` (only the person's own machines may be a pulse's target), and adds `owner` to each machine of `GET /v1/fleet`; no migration (schema 11). Grant the scopes by minting a new service token ([auth](auth.md)); a service token without them can no longer reach the pulse write routes or `POST /v1/profiles` (it could not before either). 0.1.30 adds `GET /v1/runs` (headless runs with their telemetry, item states and raw waste parts), trial fires (`mesh pulse fire --trial`: left out of statistics, calibration and runs, never blocking a slot), `toolsUsed` and `denied` in run telemetry, the machine of a round, `running` on slots skipped for overlap, and the version, schema and features in the probes; no migration (schema 11). Upgrade the hub first, then the daemons of runner machines (an older daemon sends no `toolsUsed` or `denied`; an older hub drops them). A 0.1.30 `mesh pulse fire --trial` against an older hub exits 1 and says so: the older hub ignored the flag and fired a normal goal, which the message tells you to drop. 0.1.31 adds pulse run cards (`GET /v1/pulses/:id/runs`) and a health scorecard (`GET /v1/health`), both read-only with scope `goals:read`, and the features `health` and `pulse-runs` in `/healthz`; no migration (schema 11), no daemon change. 0.1.32 records the commit of each step round (`commit` on rounds, run rows, run card stages, the `step.done`, `step.failed` and `run.finished` events and step records) and adds the feature `commits`; no migration (schema 11). Upgrade the hub, then every daemon: the daemon reads the commit, so rounds closed through an older daemon have none (an older hub drops the commit a newer daemon sends). 0.1.33 (RL-16) adds profile fitting, `GET /v1/profiles/:name/fit` and `mesh profile fit <name>`, which propose allow and deny rules from a profile's denied commands and unused tools without saving anything, and the `/healthz` feature `profile-fit`; it needs no migration. 0.1.34 (RL-17) adds a change timeline (`GET /v1/changes`: when each agent, profile and preset hash first appeared, with the hash before it and the event that introduced it) and a before/after view of two hashes of an agent (`GET /v1/agents/:key/compare`), both read-only with scope `goals:read`, the features `agent-compare` and `changes`, and `agents` (pins) on `pulse.created` and `preset`, `sha256` and `agents` on a `pulse.updated` that re-snapshots; no migration (schema 11), no daemon change. 0.1.35 (RL-18) adds spot checks of deciding agents (hub config `spot_checks`, off by default: a sample of validator and filer decisions goes to a person's spot-check step, and a disagreement counts toward calibration like a dismissal), `POST /v1/steps/:id/spot-checks` and the MCP tool `mesh_spot_check`, `decisions`, `humanDecisionShare` and `spotChecks` in `GET /v1/health`, the events `spot-check.opened` and `spot-check.decided`, and the feature `spot-checks`; no migration (schema 11). Upgrade the hub, then the daemons of the people who run spot checks (an older daemon has no `mesh_spot_check`). 0.1.36 (RL-14) adds time per session state, an efficiency card per goal and step (`GET /v1/goals/:id/efficiency`), figures over a window (`GET /v1/efficiency`) and a stuck signal (`GET /v1/stuck`), all read-only with scope `goals:read`, and the feature `efficiency`; it migrates the hub to schema 12 (a `step_time` table and an index on event times), so back up first. Upgrade the hub, then every daemon: only an upgraded daemon sends state time, and a step held through an older daemon shows none (absent, not zero). 0.1.37 (RL-15) adds the overlap policies `queue` and `supersede` (`--overlap`), a debrief SLA with optional auto-accept of agent-confirmed S3/S4 items (`debrief: {sla, auto_accept}` in a preset, or `sla` and `auto_accept` on a debrief step), the attention kind `debrief_overdue`, the events `pulse.queued`, `pulse.superseded`, `debrief.overdue` and `debrief.auto_accepted`, and the features `debrief-sla` and `overlap-policy`; no migration (schema 12, from 0.1.36): upgrade the hub first (an older hub refuses `queue` and `supersede` and ignores the SLA fields), and do not downgrade it once a slot was queued or an item auto-accepted (an older hub cannot read the `queued` slot state or the `auto-accept` via). 0.1.38 (RL-19) adds a findings roll-up per preset and repo (`GET /v1/findings/rollup`: open and accepted items by severity, the newest report, the pulse and the preset's kind), read-only with scope `goals:read`, an optional top-level `kind` in a preset, and the feature `findings-rollup`; no migration (schema 12), no daemon change. A CLI older than 0.1.38 drops a preset's `kind` when it sends the preset, so upgrade the CLI of whoever adds or updates pulses. 0.1.39 (RL-20) adds a read-only preset check (`POST /v1/presets/check`: the preset checks of `POST /v1/pulses` on a preset and params, answering `ok`, `problems` with create's texts, `warnings`, and when ok the instantiated `steps` and the roster pins `agents`; scope `goals:read`, no on-behalf, writes nothing), `steps` in `GET /v1/pulses/:id`, and the feature `preset-check`; no migration (schema 12), no daemon change. 0.1.40 (RL-21) lets a service token with the new scope `steps:assign` assign a ready step and rank machines for it acting for a person (`X-Mesh-On-Behalf-Of` on `POST /v1/steps/:id/assign` and `GET /v1/steps/:id/suggest`, the person's own machines and sessions only, the offer and `step.offered` naming the service as `via`), accepts `mode: "headless"` and `profile` in the step assign body (the caller's own machines only), refuses to accept a headless offer into a session (`offer-headless`), adds a stable `code` beside `error` on these refusals and `message` to the assign reply, and adds the feature `step-assign-for`; no migration (schema 12), no daemon change. Grant the scope by minting a new service token ([auth](auth.md)). 0.1.42 (RL-22) lets a service decide for a person (the scopes `goals:decide`, `questions:answer` and `sessions:message`, `X-Mesh-On-Behalf-Of` on the plan, gate, resume, park, answer and message routes, with the person's member role only, and optionally on goal create and drop), adds the team form of attention (`GET /v1/attention?team=1`), the open questions (`GET /v1/questions?state=open`), park by hand (`POST /v1/steps/:id/park`, `mesh step park`), a stable `code` on the refusals of those routes, and the features `decide-for`, `questions-list`, `step-park` and `team-attention`; no migration (schema 12), no daemon change. Re-mint the dashboard's service token to grant the new scopes ([auth](auth.md)). 0.1.43 (RL-24) adds `POST /v1/fleet/pause` and `POST /v1/fleet/resume`, the service scope `fleet:pause` (act-for keeps the person's admin role on these two routes only), `paused` on `/healthz`, `/health` and the sync reply, the slot reason `fleet_paused`, the events `fleet.paused` and `fleet.resumed`, `mesh fleet pause` and `mesh fleet resume`, and the feature `fleet-pause`; it migrates the hub to schema 13 (a `hub_state` table), so back up first. Upgrade every replica before pausing (an older replica does not check the pause), then the daemons (an older daemon still starts a run it already queued). Mint the client's service token again with `fleet:pause`. 0.1.43 (RL-25) adds an Alertmanager webhook that notifies a person on their own machines (`POST /v1/alerts/webhook`, the new service scope `alerts:notify`, the event `alert.notified`, the feature `alert-notify`) and migrates the hub to schema 14 (an `alert_episode` table), so back up first; upgrade the hub, then the daemons: only a 0.1.43 daemon shows a notice (an older one acks it `failed` and shows nothing). Enable the receiver once `/healthz` lists `alert-notify` ([alerts](#alerts-from-alertmanager)). 0.1.43 (RL-26) adds stopping a headless run (`POST /v1/steps/:id/stop-run`, `mesh stop`, exit `killed_operator`), stopping a session on a machine whose owner opted in (`POST /v1/sessions/:sid/stop`, `mesh session stop`, daemon config `remoteStop`), team offers to a teammate's machine that opted in (`GET /v1/machines?offers=team`, daemon config `teamOffers`), `mesh accept` of a listed headless offer, the service scopes `goals:decide` (for stop-run) and `sessions:stop`, and the features `run-stop`, `session-stop` and `team-offers`; no migration (schema 14, from RL-25). Upgrade the hub first, then the daemons: until a daemon of this release has synced, the hub refuses to stop its runs (`run-stop-unsupported`) or sessions (`stop-refused`) and makes no team offer to it; a daemon downgraded later clears those facts at its next sync. Grant the scopes by minting a new service token. 0.1.44 (RL-27) binds the stuck items of the team attention read (`GET /v1/attention?team=1`) to the caller's floors: `needsYouMs` and `turns` are the only stuck thresholds (an item exactly at a floor is returned), a `stuck-session` item's `at` is the instant the session entered needs_you and its `forMs` the time since, and a `stuck-step` item's `turns` is its full count since its last commit; no behaviour change from 0.1.43, no migration (schema 14), no daemon change, no new scope. 0.1.45 (RL-28) adds goal members (`POST /v1/goals/:id/join` and `/leave`, `mesh goal join` and `mesh goal leave`, the service scope `goals:join` for a service acting for a person, `members` on the goal reads, `mesh goal ls --mine`, the events `goal.joined` and `goal.left`), the reopen of a done goal by an approved plan amendment or a replan (`goal.reopened`; a reopened goal emits `goal.done` again when it completes), the `state` filter and `planPending` on `GET /v1/goals`, `stepStates`, `review` and `planPending` on `GET /v1/live`, and the feature `goal-members`. It migrates the hub to schema 15 (a `goal_member` table, and the owner of each open person-origin goal recorded as a member), so back up first: an older hub refuses the migrated database. Upgrade the hub, then the CLI of whoever uses `mesh goal join` or `mesh goal leave`; no daemon change. Mint the client's service token again with `goals:join`. 0.1.46 (RL-29) adds `POST /v1/steps/:id/decisions` (a person, or a service with `goals:decide` acting for one, decides every open item of a review and finishes it), the disposition via `review-submit`, the supersede of an older open review of the same lineage when a newer run's review becomes ready (`review.superseded`; the older goal is dropped with reason `superseded`), and the feature `review-decisions`. No migration; no daemon or CLI change. Upgrade the hub before the client offers the decision controls, and do not downgrade it once a review was decided from a client (an older hub cannot read the `review-submit` via). 0.1.47 (RL-30) sends every subagent run (`agent.finished` without `key` for a run with no team label, from a session that holds a step or under share level `all`) with `duration_ms`, `attempt`, `outcome` and `tool_calls`, captures skill names through two new hooks (`PostToolUse` matcher `Skill`, `UserPromptExpansion`; the event `session.skill_used`, `skills` on `agent.finished`), puts `trial: true` on the step and run events of a trial goal, and adds the features `agent-runs`, `skills` and `step-trial`. No migration. Upgrade the hub, then the daemons, then run `mesh setup` on each machine (hooks v3; open sessions keep their old hooks until restarted). 0.1.48 (RL-31) adds the overrule of a stage decision, the stage caps `may_decide` and `max_defer_days`, decider suspension (`mesh decider`, the `decider_suspend` rule) and `skip_on_fail` stages, with the features `decider-suspend`, `stage-caps`, `stage-overrule` and `stage-skip-on-fail`. No migration. Upgrade the hub before a preset uses the new keys: an older hub drops them without an error. Do not downgrade the hub after an overrule: an older hub cannot read an item whose history holds one. 0.1.49 (RL-32) adds runs that push: a registered profile's `push` names the branches its runs may push themselves (`push: []`: none), the daemon puts a `pre-push` hook on each run under such a profile that refuses any other push (another branch, a tag, a deletion, a push that is not a fast-forward), a profile that pushes may not allow edits, the hub offers a step under it only in its creator's goals and to its creator's machines that report the guard, and only the creator may change it (codes `push-profile-owner`, `run-push-goal-owner`, `run-push-not-owner`, `run-push-unsupported`), with the feature `run-push`. No migration. Upgrade the hub, then the daemons: until a 0.1.49 daemon has synced, the hub offers it no step under a pushing profile. A run under a profile without `push` is unchanged; with `push`, its own processes can no longer push a branch its profile does not name. 0.1.50 keeps a session whose Claude still runs a Bash tool command (a long build in the foreground, or a command sent to the background) working: it is no longer flagged quiet after 20 minutes without transcript writes, set idle when its turn ends, or stalled while the command runs, and the terminal UI says how many commands run (`· 2 shells running`); the daemon counts them from `/proc`, so only on Linux. No migration, no hub change (an older hub drops the session's new `shells` count); upgrade the daemons. 0.1.51 (RL-33) adds the update notice: the daemon looks for a newer release every 6 hours (`mesh-harness.json`, a new release asset beside `SHA256SUMS`), the terminal UI shows `▲ mesh X is available` above its key hints, Ctrl+R (or `mesh upgrade` from a shell) downloads and verifies the package, installs it into the same prefix, restarts the daemon in place and refreshes the setup, and the installer verifies `SHA256SUMS`; the update check is off with `mesh setup --update-check off` or `MESH_UPDATE_CHECK=off` ([install](install.md#install)). No migration, no hub change. On a team hub a daemon is offered a release only once the hub runs it, so upgrade the hub first. 0.1.52 is 0.1.51 with a release job that retries and reports why a GitHub release failed; 0.1.51 has no release package (its release job failed), so reach 0.1.52 the old way, by running the installer again; from 0.1.53 on, `mesh upgrade` or Ctrl+R does it. 0.1.53 changes no code: it is the first release reached through `mesh upgrade`, which proved the RL-33 path on a public release. 0.1.54 (RL-34) adds `stage-decide-remote`: a headless step whose plan names a debrief of another goal (`decides_for`) decides open items of it as its agent (`POST /v1/steps/:id/stage-decisions`, the MCP tool `mesh_decide`, `mesh decide`), overrulable and suspendable as a stage. No migration. Upgrade the hub before a preset uses `decides_for` (an older hub drops the key and then refuses the plan with `may_set needs consumes`), then the daemons and CLI of the machines that run such steps (an older daemon has no `mesh_decide`). 0.1.55 adds a login notice to the terminal UI: when the daemon is not logged in to its hub (no login, or the hub refused it), a yellow line above the key hints says so, and `l` runs `mesh login` without leaving mesh (Ctrl+C cancels the login only). No migration, no hub change; upgrade the daemons. 0.1.56 (RL-35) adds `evidence` and `proposal` to each item of `GET /v1/items` and `mesh items --json`: the evidence and proposal of the review record that the item's `last` names, in the shape of a review item (`[]` and no `proposal` when it has none); the other keys do not change, and the hub passes the text through as is. No migration, no daemon change. Upgrade the hub, then the CLI of whoever reads the items (an older hub sends neither field). 0.1.57 (RL-36) gives the session list fixed-width columns, `NAME REPO STEP STATUS CTX AGE` by default, chosen like `ps -o` with `mesh -o …`, `mesh ls -o …` or the `c` key, which saves the choice in `~/.config/mesh/tui.json`; the daemon reads the end of each transcript when it changes and adds `ctxTokens` (the context in use) to the session record. No migration, no hub change (an older hub drops `ctxTokens`). Upgrade the daemons: an older daemon sends no `ctxTokens`, so CTX shows `—`. 0.1.58 (RL-37) lists a Claude stopped with Ctrl+Z as suspended (`suspended` in the session record, read from `/proc`, so only on Linux): mesh no longer jumps to its pane, types into it or nudges it, since the pane shows whatever runs in that shell's foreground now, and a running session wins a lookup by name; two live records of one Claude process merge into one. No migration, no hub change (an older hub drops `suspended`); upgrade the daemons. 0.1.59 (RL-38, RL-39) makes the daemon look for a release every hour instead of every 6 hours, and kills a suspended session's Claude on request (`x` then `y` in the list, or `mesh kill <session>`, which asks first; `POST /local/kill`): SIGTERM and SIGCONT, then SIGKILL after 3 s. No migration, no hub change; upgrade the daemons. 0.1.64 (RL-43) adds status reads: `mesh attention [--team]`, `mesh questions`, `mesh stuck`, `mesh runs`, `mesh health`, `mesh debriefs`, `mesh changes` and `mesh audit`, each with `--json`, `--json` on `mesh goal ls`, `mesh goal show`, `mesh show`, `mesh next` and `mesh decider list`, and the daemon route `GET /local/read/:view` that serves them ([status reads](status.md)). The daemon reads hub routes that exist since 0.1.63 with its device token. No migration, no hub change, no new feature name; upgrade the daemons and CLI. A CLI of 0.1.64 against an older daemon says the daemon has no status reads. Rolling back is safe. 0.1.65 (RL-44) adds the aide in the terminal: `mesh aide` starts one Claude Code session confined by its launch (`--restricted`, only `Read`, `Grep` and `Glob`, `--permission-mode dontAsk`, only mesh's MCP servers, `--disable-slash-commands`; Claude Code 2.1.314 or later) that answers from the status reads and keeps notes, with `mesh aide status`, `mesh aide notes`, `mesh skill --aide` and read-only packs (`mesh aide pack add|ls|rm`, served through `mesh mcp --pack`) ([the aide](aide.md)). Its state is `<stateDir>/aide/aide.db` with its own migrations; the daemon store does not change. No hub change, no migration; upgrade the daemons and CLI. Rolling back is safe once the aide is stopped; an older `mesh setup` drops the `aide` key from `daemon.json`, so add packs again after the next upgrade. 0.1.66 (RL-45) adds the supervised aide: with `mesh setup --aide on` (off by default) the daemon starts the aide in a window `aide` of the tmux session `mesh` on first use (or at `mesh up` with `aide.start: "up"`), restarts it by its context, age and crash rules, and stops it when idle; `mesh aide ask [--wait]`, `start`, `stop`, `restart` and `log`; in the list, `t` asks the aide and `T` opens its panel ([the aide](aide.md)). The protocol `Session` gets the optional field `role` (`aide`), and the hub's suggest ranking skips such a session. New local state `<stateDir>/aide/aide-session.db` with its own migrations; no hub or daemon store migration, no hub feature. Upgrade the hub first (an older hub drops `role` and may suggest the aide), then the daemons. Rolling back is safe; close the tmux window `aide` by hand. 0.1.67 (RL-46) lets the aide propose and the person confirm: the aide's tools `aide_propose` and `aide_proposals` store a proposal (an assign, a take, a withdraw, a stop of a run, a `say`, a `run`, a kill, a label or a pulse pause, resume or fire), never a decision; `mesh proposals`, `mesh proposal confirm <id>` and `mesh proposal reject <id>`, and the TUI panel, show its full text and the sources the aide read, and only a confirm runs it ([the aide](aide.md#proposals)). The hub reads the header `x-mesh-proposed-by` and copies it into the events as `proposedBy` (a label, not proof); new hub feature `proposed-by`. New local state `<stateDir>/aide/aide-proposals.db` with its own migrations; no hub or daemon store migration. Upgrade the hub first (an older hub ignores the header, and the events carry no `proposedBy`), then the daemons. Rolling back is safe: an older daemon does not open `aide-proposals.db`, so open proposals are not shown and never run. 0.1.68 (RL-47) adds digests: with `mesh setup --aide-digest on|N` (off by default) the daemon checks this machine and your attention list once per interval and gives the supervised aide a short list of what changed (ids, states and numbers, no message text) as one turn, only after you keep a standing instruction, and only when the aide is idle and you are not using it; the aide acts on a digest only by proposals ([digests](aide.md#digests)). The status line of `mesh aide status` and the TUI panel show the digest state and why digests wait. No hub change: the only hub call is the existing `GET /v1/attention`. New local state `<stateDir>/aide/aide-digest.db` with its own migrations; no hub or daemon store migration. Upgrade in any order. Rolling back is safe: an older daemon does not open `aide-digest.db` and sends no digest. 0.1.69 (RL-48) keeps one supervised aide per person: the hub pins the aide to one machine of the person (the key `aide` in `machine.extra`, with `since`), a start on another machine is refused with `aide-elsewhere`, and `mesh aide move --here` and `mesh aide release` move or free the pin; a pin of a machine not seen for 24 hours is free; `mesh fleet` marks the aide's machine ([one aide per person](aide.md#one-aide-per-person)). Hub change: two routes, one optional field in the sync reply and in `GET /v1/fleet`, one event, and the feature `aide-pin`. No hub migration and no daemon store migration. Upgrade the hub first (an older hub answers the claim with 404, and the daemon then uses the local rule), then the daemons. Rolling back is safe; run `mesh aide release` on a machine before its daemon goes back to an older release. 0.1.69 also fixes a fault of 0.1.68: a digest that waited 2 minutes or more could still be pasted into the aide before it expired. 0.1.70 (RL-49) runs the supervised aide in its own tmux session `mesh-aide`: the daemon no longer adds windows to, kills windows in or makes the session `mesh`, and binds no key; before it ends the aide's window, it moves the tmux clients that show the aide back to their last session ([the aide in tmux](aide.md#the-aide-in-tmux)). It also begins `mesh aide restart` at once on an idle aide, gives `mesh aide start`, `stop` and `restart` a 150 s wait, says why a jump from the terminal UI failed, says how to answer the folder trust question, and shows the ask limits in `mesh aide` help. Daemon and CLI only: no hub change, no feature name, no store migration; upgrade the daemons and the CLI in any order. Rolling back is safe: an older daemon can still end an aide window in `mesh-aide` and starts its next aide in `mesh` again; an older `mesh aide` outside tmux attaches to `mesh`, so use `tmux attach -t mesh-aide`. 0.1.71 (RL-50) adds the feature `stage-caps-s2`: a stage with `may_decide` may list S2 and decide S2 items as any other severity in its list, and S1 always waits for a person: when an agent decides, an S1 item is refused with 422 on the stage record and on `POST /v1/steps/:id/stage-decisions` (`stage-decide-invalid`), even when the list holds S1, and a plan or preset that lists S1 in `may_decide` on a headless step is refused. A stage without `may_decide`, a person decider, the overrule, decider suspension and `auto_accept` (S3 and S4 only) do not change. No migration, no daemon change. Upgrade the hub first; a client lists S2 only on a hub with `stage-caps-s2`. Rolling back is safe: S2 items a stage decided stay decided, and the S1 floor is gone until the next upgrade. 0.1.62 sends a headless run's `started` report once (a reconcile during the start sent it twice) and drops STEP from the default columns of the session list (`NAME REPO STATUS CTX AGE`; `c` or `-o` still shows it); no migration, no hub change; upgrade the daemons. 0.1.61 has no release package (its release job failed on a bug that 0.1.62 fixes: a run that exited at once could stay unended). 0.1.23 has no release package. From 0.1.14 or earlier, in this order:

The release `aide-proposals` (RL-46) lets the aide propose acts that you confirm ([the aide](aide.md#proposals)): `aide_propose` and `aide_proposals`, `mesh proposals`, `mesh proposal confirm|reject`, the `T` panel, and the hub mark `proposedBy` on the events of a confirmed hub write, with the feature `proposed-by`. The hub reads one new header (`x-mesh-proposed-by`); no hub route, no migration. The daemon keeps the proposals in a new local file, `<stateDir>/aide/aide-proposals.db`, with its own migrations. Upgrade the hub first, then the daemons and CLI: an older hub ignores the header, so its events carry no `proposedBy`. Rolling back to `aide-session` is safe: that daemon does not open `aide-proposals.db`, so open proposals are not shown and never run, and the events written before keep their `proposedBy`.

1. **Back up the hub** (`mesh hub backup …` on SQLite, `pg_dump` on Postgres).
2. **Upgrade the hub first**, every replica. At start it migrates the schema from 7 (0.1.10 to 0.1.14) to 14, the current `SCHEMA_VERSION`:

   | Schema | Release | Adds |
   |---|---|---|
   | 8 | 0.1.15 | hub-stored artifacts, registered permission profiles |
   | 9 | 0.1.16 | review records, items and their history |
   | 10 | 0.1.17 | pulses and their slots |
   | 11 | 0.1.19 | the roster (agent definitions, catalog sources) |
   | 12 | 0.1.36 | time per session state (`step_time`), an index on event times |
   | 13 | 0.1.43 | the fleet pause (`hub_state`) |
   | 14 | 0.1.43 | Alertmanager episodes (`alert_episode`) |
   | 15 | 0.1.45 | goal members (`goal_member`) |

   0.1.18 and 0.1.20 to 0.1.22 add no migration. `GET /readyz` answers `{"ok":true,"schema":11}` once it is done. On Postgres, finish the rollout before you create pulses. Optional new blocks in `mesh-hub.yaml`: `artifacts` (size limits, retention) and `calibration` (`threshold`), see [install](install.md#headless-runs).
3. **Then the daemons and CLIs**, on every machine: from 0.1.51 on, press Ctrl+R in the terminal UI or run **`mesh upgrade`** (it installs the release, restarts the daemon in place and runs `mesh setup` for you). The hub gate keeps this order: a daemon on a team hub is offered a release only when the hub already runs that version or a newer one, and until then its notice says it waits for the hub (`mesh upgrade --force` skips the gate). Before 0.1.51, run the installer again (for an existing setup it runs `mesh setup` and restarts the daemon), or install and run **`mesh setup`** yourself, then restart the daemon. `mesh setup` refreshes the hooks, the MCP server and the mesh skill, and installs the `mesh-debrief` skill that `mesh debrief` needs. `mesh doctor` checks both skills.
4. On machines that should run scheduled work, set up the runner fields ([Runner machines](#runner-machines)).

Why the hub first: a newer CLI sends what an older hub refuses. A 0.1.21 or later CLI sends preset snapshots with `params:` and `{turns}`-style budget placeholders (`mesh pulse add --preset audit-relay`), which a 0.1.20 hub answers with 422; hubs before 0.1.18 refuse `mode: debrief`, and older ones drop the new step fields.

**Older daemons against a 0.1.22 hub.** They keep working for interactive sessions and steps. For the new features:

| Daemon | What happens |
|---|---|
| 0.1.14 and earlier | It never tells the hub it can run headless steps, so it is never offered one and is never a pulse's candidate (with no other machine the slot is `missed` with `no_machine`). Its sessions have none of the new MCP tools, so they cannot finish a step with `output: review-record` or run a debrief. Its repos' agents are not on the roster. |
| 0.1.15 | Runs headless steps, but has no `mesh_review`: a review stage cannot finish. |
| 0.1.15 to 0.1.20 | A run binds to its step only through the user's hooks; without them (or with hooks of another daemon) every mesh call of the run fails and the step ends `headless run ended without mesh_done`. The run inherits the daemon's `TMUX`/`TMUX_PANE`. An agent with invalid front matter runs anyway, with the default model, all tools and no declared rules. |
| before 0.1.18 | No `mesh_dispose`: debriefs cannot record decisions. |
| before 0.1.19 | Sends no roster reports and cannot run a step whose `agent` is a roster key. |
| 0.1.21 | A run can be started twice; the step then fails with `could not make a worktree: Preparing worktree …`. A run that never started leaves a transcript and a session shown `working` long after. A 0.1.22 daemon ends such leftover sessions at start. |

Upgrade every runner to 0.1.25 before you schedule work on it.

## Pause the fleet

An admin stops new unattended work at once, for example during a bad agent release, a broken shared branch or a leaked credential:

```bash
mesh fleet pause "bad agent release"
mesh fleet resume
```

While the fleet is paused:
- **Stops:** no pulse slot fires (a due or queued slot is recorded `skipped`, reason `fleet_paused`; a pending slot whose window ends is `missed`, reason `fleet_paused`); no headless offer is made by any path (pulses, a goal's stick, `mesh assign`); the pause withdraws every open headless offer (`step.offer_withdrawn`, reason `fleet paused`; the offerer gets no message); a manual `mesh pulse fire`, a headless step assign and the accept of a headless offer answer `409 fleet-paused`; a daemon of this release starts no run it has queued.
- **Goes on:** running headless runs, claimed steps, interactive sessions and interactive offers. Per-pulse pause is separate: a fleet resume never enables a pulse its owner paused.
- **On resume:** the steps the pause held back are offered again to their goal's stick target; a pending pulse slot is offered again by the next tick; a headless offer withdrawn from a goal with no stick (for example one made by `POST /v1/steps/:id/assign`) is not offered again: its offerer assigns it again. Nothing missed is fired.

`GET /healthz` shows the pause (`paused`) to anyone who can reach it, like the version: **do not put secrets in the reason**. Each replica keeps its own copy and re-reads it every 5 s, so on several replicas `/healthz` may lag by up to 5 s; enforcement always reads the database. A daemon older than this release ignores the pause in the sync reply: it never gets a headless offer while paused, but it does start a run it already queued when a session frees up. Every daemon of this release notifies once when the fleet is paused and once when it is resumed, and `mesh status` prints the pause.

## Runner machines

A runner is any machine whose daemon runs headless steps: it needs `workspaceRoots` with checkouts of the repos (each with a git remote), `shareSessions` `me` or `all`, an `accept` policy that takes the pulse owners' offers, and a Claude Code login. Setup step by step: [scheduled reviews](scheduled-reviews.md#set-up-a-runner-machine). To keep one healthy:

- **Keep its checkouts current.** A run works on a worktree of the checkout's `HEAD`, and a repo agent is read from it. mesh never fetches or pulls; do it yourself (a `git pull --ff-only` in each checkout from cron or a timer), and keep local changes out of runner checkouts.
- **Run the daemon as a service** (`mesh up --install`) so runs and pulses survive logouts and reboots. A restarted daemon adopts runs that are still alive and closes those that ended meanwhile. `mesh upgrade`, Ctrl+R in the terminal UI and the installer (0.1.51 and later) restart the daemon in place: it re-executes itself in the same process, so the service manager sees no stop and the headless runs and tmux sessions it started keep running. Do not restart it with `systemctl --user restart mesh.service` on a unit written before 0.1.51: such a unit has no `KillMode`, so systemd stops every process the daemon started, runs included. `mesh up --install` writes the unit again with `KillMode=process` (from 0.1.51), which leaves them alone; `mesh upgrade --restart` restarts the daemon in place whatever the unit says. A machine that sleeps through a pulse's window misses the slot.
- **Disk.** Every run leaves a folder in `<stateDir>/runs/` (Linux: `~/.local/state/mesh/runs/`) with its stream log; mesh never deletes them. Remove old ones by hand or from a timer. The worktree inside is removed when the run ends.
- **Capacity.** `maxSessions` caps runs and sessions together; queued runs start oldest first and are released at their deadline (note `capacity: no free session on <host> before the run deadline`).
- **Permissions.** Runs load your user settings: keep `permissions.allow` in `~/.claude/settings.json` small on a runner, since it adds to every profile. `MESH_CLAUDE_BIN` in the service's environment selects the `claude` executable.
- **Remote stops and team offers** (RL-26; both off by default, set in `daemon.json` with `mesh setup`, shown by `mesh status`). `remoteStop` (`mesh setup --remote-stop on`) lets a goal's owner or approver, the session's owner or an admin interrupt (the agent's interrupt key, `Escape`, in the session's tmux pane) or end (then SIGTERM to the agent process; `claude stop` for a background session) one of this machine's sessions from another machine or a dashboard; the hub refuses a stop to a machine that has not reported it (`stop-refused`), and the daemon checks its own config again before it acts. Every stop it acts on notifies you, naming who stopped the session and why. `teamOffers` (`mesh setup --team-offers on`) lets a dashboard acting for a teammate route steps to this machine: they are listed for you to accept or decline, never auto, and an unanswered one expires after the hub's `offerExpiryMs` (`thresholds.offer_expiry`, 30 minutes by default) as any offer. A daemon of this release also reports `runStop`, so a headless run on it can be stopped (`mesh stop`); restart the daemon after changing either setting.
- **Logs.** The daemon log has one line per run start and finish (`run <id>: started <step> (pid …)`, `finished (<exit>)`, `… did not start: <reason>`).

## Alerts from Alertmanager

The hub can show Alertmanager alerts on a person's own machines, as a desktop or terminal notice from their daemon (RL-25; no mail or chat service). Enable it once `/healthz` lists the feature `alert-notify`.

1. Mint a token for the receiver alone: `mesh hub token --service alertmanager --scope alerts:notify`, and store it where Alertmanager reads it.
2. Add a receiver, and route to it the alerts that carry a `person` label:

   ```yaml
   receivers:
     - name: mesh-hub
       webhook_configs:
         - url: https://<hub>/v1/alerts/webhook
           send_resolved: true
           max_alerts: 100
           http_config:
             authorization:
               type: Bearer
               credentials_file: /etc/alertmanager/secrets/mesh-hub-alert-webhook/token
   ```

The rules:

- `send_resolved: true` is REQUIRED: without it a person is never told an alert ended, and the hub keeps its episode until a resolve comes.
- The `person` label MUST be a hub user id, exactly (case-sensitive; a service account never matches). An alert without it, or with an unknown person, is answered in `skipped` and notifies no one.
- The recipients are the person's machines seen in the last 14 days. A firing alert of a person with none is `skipped` (`no-machine`) and tried again on its next repeat.
- One episode (an alert's fingerprint and `startsAt`) notifies once; repeats from Alertmanager or its cluster peers are suppressed, and a reminder goes out when 4 hours have passed since the last notice, whatever `repeat_interval` is. When it resolves, each machine that showed a notice of it gets a resolved notice.
- A notice not yet shown when a reminder or the resolve comes is cancelled: it leaves the machine's inbox as `failed` with method `cancelled` (message states: `pending`, `delivered`, `failed`), and no `message.delivered` event is written for it. A machine offline for a whole episode shows nothing.
- A daemon shows notices that arrive together as one notification, and acks a notice older than 24 hours `stale` without showing it. `mesh setup --notify off` silences a machine (its notices are acked `off`).
- Resolved episodes are deleted a week after they resolved.

## Retention

`events_retention_days` (default 180; 0 keeps events forever). The hub deletes older events every few hours and logs a `hub.events_pruned` event. Exact timings older than that are gone; the summaries in git stay.

## When the hub is down

People keep working:
- Each daemon works on its local copy of the steps it holds, writes records locally, and queues events and calls.
- `mesh status` shows `hub offline since …, working locally (n waiting)`.
- When the hub is back, each daemon's probe (backing off from 5 s up to 60 s) finds it and sends everything once.
- Refused results are kept as notes.

## The ledger feed for analysis tools

```bash
mesh hub token --service analytics --config mesh-hub.yaml
mesh ledger export --repo ~/src/payments-api --repo ~/src/payments-web \
  --ref origin/HEAD --events --hub https://mesh.example --token "$ANALYTICS_TOKEN" --out ledger.jsonl
```

Each line is a validated `mesh.ledger.v1` record or a hub event (`schemas/ledger-line.json`). Invalid records are reported on stderr and make the exit code 1.

## Releasing mesh

Push a tag `vX.Y.Z` that matches `package.json`'s version. The `release` workflow runs the checks, then publishes:
- a GitHub release with `mesh-harness.tgz` (the npm package) and `install.sh`, which is what `releases/latest/download/install.sh` serves, plus (from 0.1.51) `mesh-harness.json`, the release manifest the daemon's update check and `mesh upgrade` read, and `SHA256SUMS`, which the installer checks;
- the hub image `ghcr.io/<owner>/<repo>-hub:vX.Y.Z` and `:latest`;
- the npm package, only when the repository has an `NPM_TOKEN` secret.

## The hub API

[`schemas/hub-api.openapi.json`](../../schemas/hub-api.openapi.json) describes every hub route as OpenAPI 3.1: who may call it, its request body and query, and the event log's response. `pnpm schemas` writes it from `src/protocol/hub-api.ts`, and a test checks it lists exactly the routes the hub serves.

## Upgrading Claude Code

Run `pnpm test:claude`. It checks the hooks mesh uses, `claude agents --json`, and the workflow files mesh reads (journal, agent meta, run json). If a check fails, mesh's capture of that piece may be wrong until mesh is updated; sessions and the process itself are not affected.

## Privacy switches

- `MESH_BACKFILL=off` (environment of `mesh up`): don't import past workflow runs from Claude Code's files. Only runs seen live through the subagent hooks are recorded.
- `mesh up --no-solo`: no local hub; without a team hub, only the session list works.

## Files mesh writes

Config, credentials, the Claude settings file, `CLAUDE.md`, the skill, service units and records are written atomically (a temporary file in the same folder, flushed, then renamed), so a crash or power cut leaves the old file or the new one, never a broken one. `mesh setup` keeps the previous `daemon.json` as `daemon.json.prev`: its key is also in every installed hook.

## Logs

- The daemon logs to stderr; `mesh up --install` writes them to `~/.local/state/mesh/daemon.log`.
- The hub logs to stderr (in a container, its log).
