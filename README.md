# mesh-harness

One place to see and steer all your Claude Code and OpenCode sessions, across repos and people, and a ledger in git of how the work went.

**Self-contained.** Everything needed is in this repo:
- the tool;
- an example spec-driven development kit (`assets/sdd`: agents, a programme workflow, a spec template; `mesh assets install`);
- plan templates;
- the docs.

It needs Claude Code on a subscription login, Node and git. It needs no other repository, no API keys and no Agent SDK, and none of its parts depends on a particular identity provider, issue tracker or analysis tool.

- Documentation: [docs/README.md](docs/README.md) · [your first hour (start here)](docs/guide/first-run.md) · [how-to with examples](docs/guide/howto.md)
- Guide: [overview](docs/guide/overview.md) · [concepts](docs/guide/concepts.md) · [scheduled reviews](docs/guide/scheduled-reviews.md) · [the development cycle](docs/guide/cycle.md) · [install](docs/guide/install.md) · [standalone or team hub](docs/guide/standalone-or-team.md) · [auth](docs/guide/auth.md) · [operations](docs/guide/operations.md) · [the ledger](docs/guide/ledger.md) · [events](docs/events.md)
- How it works, in pictures: [docs/explainer/how-mesh-harness-works.html](docs/explainer/how-mesh-harness-works.html)
- The SDD kit: [assets/sdd/README.md](assets/sdd/README.md)
- Design history (optional reading): [docs/analysis/](docs/analysis/README.md) · [implementation plan](docs/plan/implementation-plan.md) · [Claude Code spike results](docs/spikes/README.md)

## Use it (M1: local)

```bash
curl -fsSL https://github.com/arielik/mesh-harness/releases/latest/download/install.sh | sh
# or, once on npm: npm install -g mesh-harness   (from a clone: pnpm install && pnpm build)

mesh setup          # ~/.config/mesh/daemon.json, 7 hooks in ~/.claude/settings.json, the MCP server and the mesh skill
mesh up             # the daemon, with its own local hub (Solo) until you log in to a team hub
mesh status         # team, Solo, or "hub offline, working locally"
mesh doctor         # checks claude, curl, tmux, hooks, daemon

mesh run payments-api payments-web   # tmux session "mesh": window 0 = list, one claude per repo
mesh                # the list: ⏎ jump · N new · s say · / find · c settings · ? keys · q quit (prefix + m comes back)
mesh new ~/src/notes # claude in that folder, in a new tmux session "notes-k3x9"
mesh restart --outdated   # resume sessions on an older Claude Code on the installed one (U in the list)
mesh ls             # same list, plain text (--json)
mesh say <session> "continue with the tests"
mesh jump <session>
mesh jump --next     # the next session that waits on you, oldest first, then unread ones (prefix + J on the tmux server of session "mesh")
mesh setup --uninstall   # removes the hooks, restoring your settings file byte for byte
```

**From any terminal** (0.1.76 and later). `mesh` started outside tmux puts itself in tmux: it makes (or reuses) the tmux session `mesh`, runs the list in its window `mesh` and attaches your terminal, so jump and `prefix + m` work at once. `prefix + d` detaches; `mesh` again comes back to the same list. Inside tmux nothing changes. Turn it off with `mesh --no-tmux`, `MESH_TMUX=off`, or `mesh setup --tui-tmux off` (the `daemon.json` key `tuiTmux`). Without tmux installed the list runs in place and says so.

**Next that waits on you.** `mesh jump --next` switches to the pane of the session that has waited longest for you (a permission, a question, input); run again from that pane, it goes to the next one and wraps around, so you answer them pane to pane without going back to the list. With nothing waiting it says so. When `mesh` or `mesh run` sets up the tmux session `mesh`, it binds `prefix + J` to it on that tmux server, so the key works in every session of that server (as `prefix + m` does), but only when `J` is free there: mesh never replaces a binding of yours, and refreshes only the one it made (its command starts with `mesh_key=jump-next`). `MESH_NEXT_KEY=K` uses another key, `MESH_NEXT_KEY=off` binds none. To bind it yourself (for example in `~/.tmux.conf`): `bind-key J run-shell -b "mesh jump --next --from '#{pane_id}' --client '#{client_name}'"` (use the full path of `mesh` when the tmux server's PATH lacks it).

**New sessions.** In the list, `N` opens a folder picker at your repo folder (`mesh setup --aide-roots ~/src`), or at the folder you started `mesh` in when none is set: type to filter, → opens a folder, ← goes up, ⏎ starts Claude Code there in a new tmux session named `<folder>-<random>` and switches to it; the list shows it at once and `prefix + m` comes back. `mesh new [folder] [--no-switch]` does the same from a shell.

**Send work to a repo without opening it.** With a repo folder set, press `t` in the list and type `@payments-api add a CSV export`: mesh starts Claude Code in that repo and gives it the text as its first prompt; you stay in the list. `@payments-api,web …` sends one text to several repos. See [how-to](docs/guide/howto.md#send-work-to-a-repo).

**Claude Code versions** (0.1.77 and later). A running Claude session keeps the build it started with after Claude Code updates itself. The list's `claude` column (shown by default) shows each session's build (`2.1.347↑` when it is older than the installed one) and a line above the key hints counts them. `U` on a session (or `mesh restart <session>`, `mesh restart --outdated`) types `/exit` and resumes the same conversation by its id, with its name, model and permission mode. It restarts only an idle session with an empty prompt box (a draft would be sent), never the aide, a headless run or an OpenCode session. Other flags a session was started with (`--settings`, `--mcp-config`, `--plugin-dir`, `--add-dir`, `--append-system-prompt`, …) are not carried over, except a `mesh run` step window's `--settings` deny rules and `--add-dir` folders.

**Remote Control** (0.1.77 and later). Sessions mesh starts (`mesh new`, `N`, `mesh run` windows, a restart) get `--remote-control <name>` when your Claude Code has it, so they show on claude.ai and in the Claude app under their mesh name. Not the aide, headless runs or `--bg`. Turn it off with `MESH_REMOTE_CONTROL=off` or `mesh setup --remote-control off` (the `daemon.json` key `claudeRemoteControl`). The `rc` column (`c` to show it, or `mesh --columns …,rc`) shows `on` while a session's Remote Control is connected, `off` when it is not, also when you turned it on or off with `/remote-control` (read from Claude Code's `~/.claude/sessions/<pid>.json`), and `—` when unknown.

**Account usage** (0.1.96 and later). The list's header and `mesh status` show your Claude plan usage as `/usage` shows it (`5h 23% · 7d 51%`). The daemon asks Claude Code for it every 5 minutes (`claude -p "/usage"`, no tokens). `mesh setup` also wraps your Claude Code status line as a fallback; your own status line still runs. Off with `mesh setup --statusline off` ([how-to](docs/guide/howto.md)).

**Keys and settings** (0.1.80 and later). `?` lists every key, `/` finds sessions by name, repo, step or label, and the list scrolls with the cursor (`↑ N more lines`, `↓ N more lines`). CTX shows the percent of the context window (200k, or 1M once a session went past 200k; yellow from 70 %, red from 85 %). `c` opens the settings (columns, ctx, layout, aide, bell, Needs-you age), saved in `~/.config/mesh/tui.json`; `"mouse": "on"` there turns on click and wheel. `i` moves the cursor to the next thing that waits on you (needs you, then the rest of Needs you, then unread). `NEEDS YOU · DECIDE` is the first group of the list, then `NEEDS YOU · SESSIONS`: plan approvals, gates, questions, offers, failed steps, aide proposals and undelivered messages; `⏎` opens one, and inside it `y` does what it offers (approve plan vN, pass, resume, accept, confirm, keep), `d` declines (a gate shows the reject command), `s` answers, `v` shows the full text, and (0.1.81 and later) `x` closes a failed, parked or paused step as overridden after asking for a reason (as `mesh step close`); `z` snoozes a row for an hour; items older than the `Needs-you age` setting (`1d`, `3d`, `7d` by default, `30d`, `all`; 0.1.81 and later) fold into one last row, `… N older · ⏎ shows them`, which the bell and `i` skip; `o` goes to the first offer, `O` opens the offers panel. An idle session whose turn ended since you last jumped to it shows `✓` (`z` marks it read, `Z` all of them), and the `bell` setting rings the terminal bell when a session starts to need you. With a daemon of the same release the list follows its event stream instead of asking every second. The aide line above the hints shows the aide's last answer or what it works on; `t` asks in it. `w` cycles the layouts: list, band (`NEEDS YOU · DECIDE` pinned on top) and detail (a read-only panel on the selected row with a live preview of its pane; at the right from 180 columns with your activity feed, else at the bottom); `auto`, the default, is detail from 180 columns. Details: [how-to](docs/guide/howto.md).

Sessions you start yourself with `claude` show up too. With the hooks, mesh knows their tmux pane, so jump and say work; without them they still appear (from `claude agents --json`) but mesh can't type into them.

**Updates** (0.1.51 and later). When a newer release is out, the list shows `▲ mesh 0.1.52 is available (this is 0.1.51) · Ctrl+R upgrades and restarts mesh` above its key hints. Ctrl+R, then Enter, verifies and installs the release, restarts the daemon in place (running work keeps going) and reopens the list; `mesh upgrade` does the same from a shell (`--check` only looks). On a team hub, upgrade the hub first: a daemon is offered a release only once its hub runs it. The daemon checks every hour with one request to this repository's releases; `mesh setup --update-check off` or `MESH_UPDATE_CHECK=off` turns that off. Details: [install](docs/guide/install.md#install).

**Login.** When the daemon is not logged in to its team hub (the hub refused the login, or credentials.json (or `MESH_HUB`) names a hub but holds no login), the list shows `▲ not logged in to mesh.example (the hub refused the login) · l logs in` above its key hints. `l` runs `mesh login`'s flow for that hub in the normal terminal (browser, pasted code over SSH, token or device code; Ctrl+C cancels) and comes back to the list; the daemon picks up the new login by itself.

Nothing in your agents, skills or workflows needs mesh: without it they run as before. With `mesh up` and no team hub, everything (goals, plans, steps, records) runs on a local hub (Solo). With a team hub that goes away, the steps you hold keep working, records are written locally, and everything is sent once when the hub is back.

How messages reach a session: during a turn, mesh hands them over when the turn ends (Stop hook). At an idle prompt, it pastes them into the tmux pane, but only when Claude reports no dialog open. For background sessions, it wakes them in place. Prompts typed by mesh are not counted as human prompts.

## Use it with a team (M2: hub)

```bash
mesh hub init --users alice,bob --listen 0.0.0.0:7700   # writes mesh-hub.yaml, prints one token per person
mesh hub --config mesh-hub.yaml                          # the shared hub + web dashboard at its URL

mesh login --hub http://hub:7700 --token <token>         # each person, once (OIDC: --provider kanidm)
mesh setup                                               # re-run after upgrading: adds the MCP server

mesh goal new "IPv6 underlay" --repo payments-api --repos payments-web
mesh run --design G1                                     # a design session: writes the design, proposes the plan (mesh_plan)
mesh show G1                                             # the goal and its step DAG; a pending plan shows its changes
mesh goal revise G1 "split out the dplane tests"         # the design session gets the comment and re-proposes
mesh goal approve G1                                     # or approve in the web dashboard (Goals → G1 → Design)
mesh goal plan G1 --file plan.yaml                       # alternatively: write the plan yourself (approved at once)
mesh next                                                # ready steps
mesh run payments-api --step G1.dplane --auto chain    # a Claude session that holds the step
mesh take G1.agent                                       # continue someone's paused step
mesh answer 3 "yes, keep the v4 fallback"
mesh autopilot <session> off|nudge|chain
mesh goal plan G1 --preset sdd-split --repo payments-api --acs acs.yaml   # the SDD cycle as a template (docs/guide/cycle.md)
mesh step approve G1.r2                                  # gates; reject --reopen a,b; resume a parked step
mesh run payments-api --step G1.write-tests --worktree # one worktree and branch per step
```

Every run leaves a trail in the repos, written by mesh and committed by the agents, in the `mesh.ledger.v1` format ([the ledger](docs/guide/ledger.md)): `.mesh/goals/<G>/goal.yaml` (with a roll-up when done), `plan.vN.yaml` (with the approval) and one `steps/<id>.md` record per step (segments with model, effort, Claude Code version and harness hash; rounds; holders, turns, human prompts, nudges, waits, fix cycles, artefacts). Nothing in it is typed by hand.

Workflow programmes (one Claude session whose workflow runs subagents, labelled `<role>:<key>[:<round>]`) are captured too: mesh reads the subagent hooks and Claude Code's workflow files, writes one record per role under `<git dir>/mesh/pending/<key>/`, and `mesh ledger stage <key>` copies them into the tree that commits the ledger. `mesh ledger export --repo A --repo B [--events] --out ledger.jsonl` gives an analysis tool one validated JSONL file.

Agents use eight MCP tools (`mesh_context`, `mesh_next`, `mesh_claim`, `mesh_release`, `mesh_note`, `mesh_done`, `mesh_ask`, `mesh_plan`). With `--auto chain`, finishing a step claims the next ready one in the same repo and hands it over when the turn ends. With `nudge` (default), a session that stops mid-step gets "continue" twice, then mesh notifies you.

To add OIDC, see the commented example in the generated `mesh-hub.yaml` (Kanidm is a preset; any OIDC provider works).

One hub process on a SQLite file is the default. For several replicas behind a load balancer (rolling upgrades, no sticky sessions), point `db:` or `MESH_HUB_DB` at Postgres:

```bash
mesh hub migrate --from mesh-hub.db --to postgres://…    # once, offline: copy a SQLite hub into Postgres
docker build -t mesh-hub .                               # the hub image; deploy/kubernetes/ is a generic example
```

Probes: `GET /healthz` (liveness) and `GET /readyz` (database reachable and migrated). See [operations](docs/guide/operations.md).

## Scheduled agent reviews (0.1.15 and later)

A machine of yours runs agents unattended, on a schedule, and the hub keeps track of what they find:

- **Headless steps**: `claude -p` with one of your repo's agents, a pinned permission profile (`read-only`, `read-only+checks`, `propose-via-branch`) and a budget, in a throwaway worktree, without the repo's project settings or hooks.
- **Review records and relays**: an auditor records findings; the hub compares them with the last run (new, repeat, regression, resolved); a validator confirms or dismisses, you decide in a **debrief** (`mesh debrief <step>`), a filer files. The built-in `audit-relay` preset, or your own in `.mesh/presets`.
- **Pulses**: `mesh pulse add --preset audit-relay --repo demo --params agent=auditor,validator=validator,filer=filer --every 7d`; every slot is recorded (fired, skipped, missed, abandoned) with a reason.
- **Roster, calibration, stats**: `mesh agents` lists every agent of every repo; `mesh agent add` installs shared ones by pinned reference; dismissals count against the agent that raised the finding and open a calibration goal past a threshold.

Walkthrough: [docs/guide/scheduled-reviews.md](docs/guide/scheduled-reviews.md).

## Development

Requires pnpm and tmux. Node 24 is downloaded by pnpm (`devEngines`).

```bash
pnpm check        # lint, typecheck, module boundaries, tests, build, startup smoke check
pnpm smoke:startup   # after pnpm build: --version time, what `mesh ls` loads, the TUI snapshot builds
```

Startup stays lean only if `src/main.ts` imports nothing heavy: each command's code is loaded with `import()` once
the command is known, and `test/startup-wp2.test.ts` fails when a local command loads the hub, the daemon,
the MCP SDK, OIDC or pg. Put new heavy dependencies behind an `import()` in the command that needs them.

Spikes and the end-to-end check run real Claude Code on your subscription (model haiku). They never touch `~/.claude/settings.json`:

```bash
export MESH_SPIKE_TMP=/tmp
pnpm spike print
pnpm spike interactive   # also trusts the scratch folder the next ones use
pnpm spike background
pnpm build && pnpm spike e2e   # M1 end to end
pnpm spike e2e-m2              # M2 end to end: hub, login, MCP tools, chain autopilot
pnpm spike e2e-m3              # M3 end to end: design → revise → approve → two people, two repos → records
pnpm spike e2e-offline         # M4: a programme four ways: no daemon, hub cut, hub restored mid-run, Solo
pnpm spike e2e-m45             # M4.5: criteria, blind sides, a routed impl-bug fix, an R3 gate (two people)
pnpm spike e2e-kit             # the shipped SDD kit: mesh assets install, one Claude session runs the whole cycle
MESH_TEST_PG_URL=postgres://… pnpm spike e2e-scale   # M4.6: two hubs on one Postgres behind a proxy (no Claude)
pnpm test:claude               # contract suite: every Claude Code behaviour mesh relies on (run after upgrading Claude Code)
pnpm schemas                   # regenerate schemas/*.json after changing src/protocol
pnpm test:web                  # Playwright smoke test of the dashboard (after pnpm build)
```

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md): free to use, change and share for any noncommercial purpose (personal, research, education, nonprofit and public institutions). Commercial use needs a separate license from the author. See [NOTICE](NOTICE).
