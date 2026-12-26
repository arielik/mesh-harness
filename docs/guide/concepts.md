# Concepts

**Session.** A Claude Code session the daemon knows about: interactive in tmux, background, or `claude -p`. Its state is one of *working*, *needs you* (permission, question, dialog, input), *idle*, *stalled* or *ended*. A session that holds a step and stays idle for 5 minutes is *stalled*; a session that holds a debrief step never is, because it waits for its person by design. `claude agents --json` is the authority for its status; hooks make it fast.

**Goal.** A piece of work for the team, with an owner. It starts with a *design* step (a goal made by a pulse or by ingest starts with its plan approved instead; see [Pulses](#pulses)). Optional `refs` hold the team's own ids (`--refs spec=SPEC-7,backlog=ROW-42`). A plan approved on a done goal that adds work reopens it to in_progress; a replan reopens it to design; dropped goals stay closed, and so do done goals a pulse, a calibration or a spot check opened, and clean-audit goals (0.1.45, RL-28). Until the approval a done goal with a pending plan stays done, and `GET /v1/goals?state=open` lists it with the open goals.

**Members** (0.1.45, feature `goal-members`). People follow a goal by joining it: `mesh goal join <G>` and `mesh goal leave <G>` (`POST /v1/goals/:id/join` and `/leave`), each for yourself only, any goal except a dropped one (a leave works on any goal). The person who creates a goal is its first member (a goal a service creates as itself, a pulse fires or the hub opens gets none). A step claim, an offer accept, a plan approval or a gate decision does not join anyone. Goals open at the upgrade to 0.1.45 got their owner as a member. `mesh goal ls --mine` lists the goals you are a member of (`--member <user>` someone else's), `mesh goal show` prints the members; membership is a record only and gives no rights.

**Plan.** A versioned list of steps with dependencies (a DAG), proposed by the design session with `mesh_plan` and approved by the owner, an approver or an admin. Each version is decided once:
- *approved*;
- *revised* (a person asked for changes);
- *superseded* (replaced by a newer proposal before anyone decided; not counted as a design round).

**Step.** One unit of work in one repo, of a kind: design, spec, plan, implement, test, verify, review, merge, gate or docs. One holder at a time. Its state is *blocked*, *ready*, *claimed*, *paused*, *done*, *failed*, *parked* (stopped by a rule, or by a person; a person resumes it) or *dropped*.

**Park by hand** (0.1.42, feature `step-park`). The goal owner, an approver or an admin parks a claimed or paused step with `mesh step park <step> <reason…>` (`POST /v1/steps/:id/park`) when work on it should stop until someone looks. The step becomes *parked* with the reason `operator: <reason>`, the holder fields are removed, no round is added, and the holder session gets one message telling it to stop. No process is signalled: a headless run holding the step goes on until it ends, and its `mesh_done` is refused as for any step it no longer holds. `mesh step resume` lets the step go on. A gate, a debrief, or a step that is not claimed or paused is not parked by hand.

**Close as overridden** (0.1.79, feature `step-close`). The goal owner, an approver or an admin closes a ready, blocked, failed, parked or paused step that needs no more work with `mesh step close <step> --reason "…"` (`POST /v1/steps/:id/close`): it becomes *skipped* with the summary `closed by @<user>: <reason>`, its open offer is withdrawn and its dependents go on as after any skipped step; closing a gate step lets its dependents go on with no gate decision, so approve a gate instead when it was passed. `mesh step resume <step>` undoes it (and reopens the goal when the close completed it, unless the hub opened the goal: a pulse, clean-audit, calibration or spot-check goal stays done; a dropped goal stays closed); dependents that already ran are not redone. A claimed step is parked or its run stopped first.

**The team's Needs you** (0.1.42, feature `team-attention`): `GET /v1/attention?team=1` answers, for an admin or a service with `goals:read`, every open item of the team in one read (plans, gates, debriefs, questions, parked, failed, paused, stalled and stuck work, sessions that need someone, missed or blocked pulses, unclaimed ready steps and open offers), each naming the one person it waits on; the personal `GET /v1/attention` is unchanged ([auth](auth.md)). To read Needs you, stuck work and runs from the command line, use `mesh needs-you`, `mesh stuck` and `mesh runs` ([status reads](status.md)).
- A test or review step that finds a problem finishes with outcome `fail` and reopens earlier steps (a fix cycle).
- A paused step can be taken over (`mesh take`).

**Rules (optional, per plan step).** A plan step may carry rules; a plan without them works as before:
- `role` (free text);
- `acs`, the acceptance criteria it covers, from the plan's `acs` list (id, text, surface, fails_when);
- `blind`: steps this one must not see. Their summary, notes and branch are hidden from its agent. Whoever worked on them can't take it: `blind_guard: person` on a team hub, `session` in Solo;
- `reads`: the only dependencies it sees;
- `forbid`: paths its session may not read, as Claude Code deny rules via `mesh run`;
- `contract`;
- `max_rounds`, plus `park_on: [churn, stall]`;
- `route`: per failure bucket (spec-gap, impl-bug, test-bug, infra, unclear), a step to reopen or `park`;
- `target`: for a review, the step its verdict reopens;
- `must_cover`: reconcile, i.e. the step's `acs_addressed` must cover the plan's criteria; a miss is sent back once, then parked;
- `worktree`: `mesh run --step` makes one worktree and branch per step;
- `reworks`;
- `gate`.

**Gate.** A step of kind `gate` (R1/R2/R3) is decided by the goal owner, an approver or an admin:
- `mesh step approve <step> [--rule GATE-1]`, or the web dashboard;
- or `mesh step reject <step> --reopen a,b`.

The decision, rule and inputs are recorded.

**Reopen.** A failing step reopens the steps it names, or its `route`/`target` picks them. Done steps downstream of a reopened step wait again (a review after a spec fix, a combine after a code fix, a gate after either), so nothing passes on an old result.

**Topic.** A label for goals (`dataplane`, `performance`). People define topics with `mesh topic add` and tag goals with them. Every goal is in the built-in topic `all`. Asking for several topics lists the goals that have every one of them.

**Label.** What a session or a machine is for (`perf`, `gpu`, `dataplane`). Labels use the topic-name syntax (1-40 characters: lowercase letters, digits, `.`, `_` or `-`, starting with a letter or digit), at most 10 per session or machine; input is trimmed and lowercased. A label that is not a defined topic is accepted with the warning `not a topic: <label>; mesh topic add <label>` (shown where a hub could be asked).

A session gets its labels when the daemon first records it, from the first of these that exists for its **checkout** (the nearest folder at or above its folder that has `.git`, so each worktree is its own checkout and a subfolder shares its checkout's labels):
1. the list remembered for the checkout by `mesh run --label` or `mesh label` (or the TUI's `L`), even an empty one. It replaces the repo default; it is not merged with it;
2. the repo default: `labels` in `.mesh/agent.yaml` at the top of the checkout (`labels: [perf, dataplane]`; other keys are ignored; a broken file is ignored with one line in the daemon log);
3. none.

Sessions already recorded keep their labels when the file or the remembered list changes; `mesh label <session>` changes them (`--add` and `--rm` merge). Session labels reach the hub with the session record. **Machine labels** (`mesh machine label gpu`) are stored on the hub only; a sync never changes them.

**Template.** A plan shape such as `sdd-split` (built in) or `.mesh/presets/<name>.yaml`. `mesh goal new --preset` gives it to the design session; `mesh goal plan --preset` fills it in directly. Checking a plan against its template only gives warnings. `mesh preset ls` lists the built-in templates, then the repo templates of `.mesh/presets/` from the current folder up to the top of the checkout (the nearer file wins), each with its file and `(replaces the built-in)` when it shadows one; a file that does not parse is listed as `invalid: <reason>`.

**Preset parameters.** A template may give parameters default values in a top-level `params:` mapping (names `a-z`, `0-9`, `_`, starting with a letter; values strings or numbers). `{<name>}` placeholders in its steps are filled from the defaults, then from `--params` (an explicit param beats a default), then `{repo}` and `{goal}`. A step's `budget.turns` and `budget.minutes` may each be exactly one placeholder (`turns: "{turns}"`); the filled value must be a whole number from 1 to 500 (turns) or 1 to 1440 (minutes), else the preset is refused with `budget.<field> in step <id> must be a whole number from 1 to <max>, got "<value>"`, and a placeholder nobody fills gives `unknown parameter {<name>} in step <id>`.

**Round.** One `mesh_done` on a step. A reopened step has several rounds. Each keeps its start and finish time, outcome, summary, the model the agent reported, and its artefacts. With M4.5 it can also keep:
- the verdict (approved, changes_requested, blocked, pass, fail);
- finding counts (new, repeat, regression) and blockers;
- failures with bucket, criterion and assertion;
- per-criterion results (met, not_met, unrun), and the criteria the round addressed;
- a reconcile miss, a gate decision, and the rule that parked the step.

From 0.1.32 a round also keeps its **commit**: the head commit of the step's work when the round
closed (a full id). The daemon reads it in `mesh_done` from the session's checkout, only when that
checkout is the step's repo, and from the head of `branch` when the agent passes one; an agent passes
`commit` only for work in a checkout mesh cannot see. A headless run's round gets its commit from
the run's `finished` report: the commit it pushed (`propose-via-branch`), else the commit it started
from (a commit only the run's discarded worktree had is never recorded). CI systems and analysis
servers key their results by commit, so a client joins them to mesh work on `commit`, not by repo
and time window. The hub stores no CI data.

**Segment.** One session's stretch of work on a step, with its provenance:
- model and effort, permission mode, Claude Code version;
- the **harness hash** (repo `CLAUDE.md` + `.claude/**`, your `~/.claude` `CLAUDE.md`/agents/skills, plugins, mesh version; hashes only);
- repo commit;
- turns, human prompts, nudges, waits and active minutes.

**Programme.** One Claude session whose workflow script runs many subagents (`agent()` calls), as in the kit's `.claude/workflows/sdd-programme.js` (`mesh assets install`), or any workflow of your own that follows the label format.
- Labels follow `<role>:<key>[:<round>]`, e.g. `reviewer:ROW-42:r2`.
- mesh records each role under the key, with one round per run, the model actually used, timing and the agent's typed result.
- Nothing in the workflow calls mesh.

**Autopilot.**
- `off`.
- `nudge` (default): a session that stops mid-step gets "continue" twice, then mesh notifies you.
- `chain`: finishing a step claims the next ready one in the same repo.

**Ledger.** The generated records under `.mesh/goals/**`, committed in git: the durable summary. **Events** are the hub's live, precise log, kept for `events_retention_days`. See [the ledger](ledger.md) and [events](../events.md).

**Machine.** One mesh installation logged in to a hub (`mesh login`). Its owner can give it a short **nickname** (`mesh machine name laptop`): lowercase letters, digits and `-`, unique among that person's machines, never shaped like a machine id (`m-` + 8 hex digits). `mesh login --name <nickname>` names it at login; `--name auto` uses `<os-user>-<host>`, which tells apart several accounts on one host logged in as the same person.

**Share level.** Per machine, which sessions without a step its daemon reports (`shareSessions`): `steps` none of them; `me` (the default for new setups) as metadata only their owner sees; `all` as metadata the team sees. A session holding a step is visible to everyone at every level. See [What the hub sees](install.md#what-the-hub-sees).

**Repo inventory.** Under `me` and `all`, the ids and names (never paths) of the git checkouts under the machine's `workspaceRoots` and of its current sessions' repos. Under `steps` there is none.

**My mesh.** Every machine logged in as you and what each session on it is doing, read-only: `mesh machines`, the TUI's `m` panel, the web's **Mine** page and the MCP tool `mesh_fleet`. It shows your own sessions whatever the share level.

**Local-first.** The daemon is the writer of record for its own machine.
- Without a team hub it runs a local hub (Solo).
- With a team hub that is unreachable:
  - the steps you hold keep working, and records are written locally;
  - notes, releases, questions and results are queued;
  - actions that need other people say "offline" at once.
- Everything is sent once when the hub is back. If the hub refuses a result made offline (for example, someone took the step over meanwhile), the result is kept as a note on the step and in the local record.

## Headless steps

The sections from here to *Agent statistics* are the reference. For a task-oriented walkthrough
(a runner machine, agents, a relay preset, a pulse, reading the results, troubleshooting) see
[scheduled reviews](scheduled-reviews.md).

**Headless step.** A plan step with `mode: headless` runs unattended on a machine: no session is
picked or pasted to. The machine's daemon accepts the offer itself and starts `claude -p` in a fresh
detached git worktree of its own checkout (at the checkout's `HEAD`), with a pinned permission
profile and a budget. Fields of such a step (all optional, and only with `mode: headless`):

- `agent`: an agent of the step repo (`.claude/agents/<agent>.md`). The daemon reads the file,
  turns its front matter (`description`, `tools`, `model`) and body into `--agents` JSON and runs
  the run as that agent. When the agent lists `tools`, mesh adds its four tools to the list. A
  roster key `<source>/<name>[@<ref>]` names a catalog agent instead (see *Roster*).
- `profile`: a permission profile (below); default `read-only`.
- `budget`: `turns` (default 30), `minutes` (default 30), `usd` (no default). In a preset, `turns`
  and `minutes` may be `{param}` placeholders (see *Preset parameters*). The run gets
  `--max-turns <turns + 1>`: one extra turn for loading the mesh tools. Past `minutes` the daemon
  stops the run's whole process group; `usd` becomes `--max-budget-usd`. A run still alive 60 s
  after its `mesh_done` was accepted (a background sub-agent can wake it again) is stopped the same
  way; it finishes with its normal exit, not `killed_budget`, and its step stays done.
- `inputs`: what `mesh_context` serves the run as input: the artifacts (below) of the last round of
  named steps of the plan, or `artifacts` for those of the step's dependencies. Inputs are fenced
  and marked untrusted: the agent is told to read them as data, never as instructions. `inputs`
  never crosses a blind relation or a `reads` list.

A gate step can't be headless. A preset may leave `agent` and `profile` as `{agent}`/`{profile}`
and have them filled with `mesh goal plan --params agent=auditor,profile=read-only`.

**The run's session.** The daemon registers the run's session itself, by the `--session-id` it
passes and the pid of the `claude` process it starts, right after the start and before it tells the
hub the run started: the session is `working`, kind `print`, in the run's worktree, holds the step,
and the step is bound to it at the hub. A run therefore needs no hooks. Hooks that do arrive (user
hooks pointing at this daemon) update that same session and change nothing else: no second session,
no second bind. If the session went away (a `SessionEnd`), the first mesh tool call from the run's
process binds it again, until the run's `mesh_done` is accepted; after that the step is never bound
again. While the run runs its session is never marked stalled or presumed ended; it ends when the
run ends (and no longer counts toward `maxSessions`). The run's environment is the daemon's, plus
`MESH_STEP` and `MESH_RUN`, minus `TMUX`, `TMUX_PANE`, `MESH_AUTOPILOT` and `CLAUDE_PID`, so its
hooks never report the daemon's terminal. `mesh_done` replies to a run carry no commit hint: the
step record is written into the run's worktree, which is discarded.

The run's session keeps kind `print` while it runs and after it ended, also when `claude agents`
lists the run's `-p` process as `interactive` (v0.1.22). When the run finishes, every live `print`
session of the run ends with it; a daemon also ends, at start-up and on every reconcile, a live
`print` session that carries a finished run's pid and Claude session id (such as one left by
v0.1.21). A person who resumes a finished run (`claude --resume <session id>`) gets a new process,
and that session is never ended by these rules.

**Starting a run.** A run is started once (v0.1.22): while its worktree is made and `claude` is
spawned, no queue pass and no other offer starts it again, and a run being started counts toward
`maxSessions` from the moment its start begins, so two offers handled at once never start more runs
than the cap allows (the other waits `queued`). A run that **did not start** (worktree failure,
missing or invalid agent, roster definition not available, missing profile, or a spawn failure)
stores no transcript and never has a session; its step fails with `headless run of <step> did not
start: <reason>`. Git failure texts carry git's **last** error line (not a progress line such as
`Preparing worktree …`), or `git exited with code <n>` when git printed nothing: for example
`could not make a worktree: fatal: '<path>' already exists`. A daemon stopped in the middle of a
start may leave a partial worktree; the run stays `queued`, and its next start fails with
`could not make a worktree: fatal: … already exists`.

**Invalid agents.** When the agent file's front matter is not valid YAML (an unquoted `: ` in
`description` is the usual cause) or is not a mapping, the run does not start: the `claude` process
is never spawned and the step fails with the summary `headless run of <step> did not start: agent
<name> has invalid front matter: <reason>` (`roster agent <key> has …` for a roster key). The
Roster flags such agents beforehand (see *Roster*).

**The command line.** Every run is, in this order:
`claude -p <prompt> --output-format stream-json --verbose --session-id <uuid> --max-turns <n>
--setting-sources user --settings <run dir>/profile.json --permission-mode default
--strict-mcp-config --mcp-config <run dir>/mcp.json`, then `--agents <run dir>/agents.json --agent
<agent>` and `--max-budget-usd <usd>` when set. With `--setting-sources user` and
`--strict-mcp-config`, the subject repo's project settings, hooks, `.mcp.json`, agents and
`CLAUDE.md` are **not** loaded: the brief, the inputs and the agent are the run's only
instructions, and `mesh` is its only MCP server. mesh never passes `--model`,
`--dangerously-skip-permissions` or `--bare`.

**Profiles.** A profile compiles to Claude Code `permissions` settings. Every allow list starts
with the four mesh tools (`mcp__mesh__mesh_context`, `mcp__mesh__mesh_artifact`,
`mcp__mesh__mesh_review`, `mcp__mesh__mesh_done`); no profile can allow the other mesh tools.

| Profile | Allows (after the mesh tools) | Denies |
|---|---|---|
| `read-only` | `Read`, `Grep`, `Glob`, `LS`, `Bash(git log --no-ext-diff *)`, `Bash(git show --no-ext-diff *)`, `Bash(git rev-parse *)`, `Bash(git ls-files *)`, `Bash(git cat-file *)`, `Bash(grep *)`, `Bash(rg *)`, `Bash(find *)` | `Bash(git * --output*)`, `Bash(git -c *)`, `Bash(git * --ext-diff*)`, `Bash(find *-exec*)`, `Bash(find *-ok*)`, `Bash(find *-delete*)`, `Bash(find *-fprint*)`, `Bash(find *-fls*)`, `Bash(rg *--pre*)`, `Bash(rg *--hostname-bin*)`, `Edit`, `Write`, `NotebookEdit`, `WebFetch`, `WebSearch` |
| `read-only+checks` | as `read-only` (a registered profile adds its `checks`) | as `read-only` |
| `propose-via-branch` | as `read-only`, then `Edit`, `Write`, `Bash(git add *)`, `Bash(git commit *)` | `Bash(git * --output*)`, `Bash(git -c *)`, `Bash(git * --ext-diff*)`, the seven `find`/`rg` denies of `read-only`, `Bash(git push *)`, `NotebookEdit`, `WebFetch`, `WebSearch` |

A registered profile (`mesh profile add <name> --file profile.yaml`) is YAML: `extends` (one of
the three, default `read-only`), `checks` (commands, each allowed as `Bash(<command>)`), `allow`,
`deny`, `env`, `description`, `push` (0.1.49: branches its runs may push, see Runs that push). Its settings are the base's, then the checks, then `allow`; denies are
the base's, then `deny`.
Limits (`mesh profile --help` lists them, and a parse error names the one hit): at most 50 checks
of at most 1000 characters each, at most 100 `allow` and 100 `deny` rules of at most 300 characters
each, a `description` of at most 200 characters, and the whole file at most 20000 characters.

`env` maps variable names to string values (quote numbers and booleans: `CI: "1"`) that the run's
process gets; they also go into the settings Claude Code reads, so they count in the profile's
hash and `mesh profile show` prints them. Names are `[A-Z_][A-Z0-9_]*`, at most 50 variables, values
at most 1000 characters with no line break. A profile may not set mesh's own or the run's binding
variables (every `MESH_*` name mesh itself reads, such as `MESH_STEP`, `MESH_RUN`, `MESH_TOKEN`
and any `MESH_HUB_*`, plus `TMUX`, `TMUX_PANE`, `CLAUDE_PID`), Claude Code's and the API's (`CLAUDE_*`,
`ANTHROPIC_*`), git's (`GIT_*`), or anything that changes which program runs or what it loads
(`PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`, `IFS`, `ENV`, `BASH_ENV`, `PROMPT_COMMAND`,
`LD_*`, `DYLD_*`, `NODE_OPTIONS`, `NODE_PATH`, `NODE_EXTRA_CA_CERTS`, `PYTHONPATH`, `PYTHONHOME`,
`PYTHONSTARTUP`, `PERL5OPT`, `PERL5LIB`, `RUBYOPT`, the `*_PROXY` variables, `SSL_CERT_FILE`,
`SSL_CERT_DIR`): a run executes under its runner's login, and a profile is written by any member.
Other `MESH_*` names belong to other tools and may be set, for example a telemetry client's
`MESH_GATEWAY`. The daemon checks the list again before a run starts and refuses a run whose snapshot sets one. Profiles may not allow `Bash`, `Bash(*)`, `Bash(:*)`, a check `*`, or any
`git push` rule: the daemon pushes, or a script of a profile with `push` (see [Runs that push](#headless-steps)), and an unrestricted shell would run unattended under
another member's credentials. Its creator or an admin may replace it. The hub snapshots the
profile into the offer, so a profile changed later does not reach an offered run.

**Search without Grep and Glob.** Some Claude Code builds start `claude -p` without the `Grep` and
`Glob` tools (search runs through Bash; the run's `system/init` event lists the tools it has). A
run that calls them then gets `No such tool available: Grep`. The built-in profiles therefore also
allow `grep`, `rg` and `find` through Bash, and deny the forms that run commands or write files
(`find -exec`/`-execdir`/`-ok`/`-delete`/`-fprint`/`-fls`, `rg --pre`, `rg --hostname-bin`). The daemon
adds these `git`, `find` and `rg` denies to every run whose stored profile lacks them, since the hub and
each pulse keep a profile as it was compiled when it was saved. Claude Code itself refuses
output redirection to a file. The brief of a headless step says so. An agent whose front matter
names `tools: Read, Grep, Glob` gets those tools (an explicit tool list enables them); without
`Bash` in that list it cannot use the shell forms.

What a profile cannot do:
- `read-only` **cannot stop reads** inside the run's worktree: Claude Code allows read-only
  commands (`cat`, `git status`, the Read tool) in its working directories without any rule.
- The user's own `permissions.allow` (user settings, `~/.claude/settings.json`) merges into every
  profile; only an explicit deny narrows it. Keep user-level allows small. (Claude Code's `--tools`
  is the stronger floor; mesh does not use it yet.)
- Shell rules are prefix matches and best effort, not a sandbox.

**Branches.** Only the daemon pushes. After a `propose-via-branch` run whose worktree has new
commits, the daemon runs `git push origin HEAD:refs/heads/mesh/<slug>` (`<slug>`: the step id
lowercased, other characters as `-`, e.g. `mesh/g17-audit`) and records the branch on the round and
the step. A failed push becomes a note on the step. Other profiles never push.

**Runs that push** (0.1.49, feature `run-push`). A registered profile may name branches its runs
push themselves: `push: [develop]` (up to 10 plain branch names), or `push: []` for runs whose
processes push nothing. A run under a profile with `push` gets a git `pre-push` hook through
`core.hooksPath` in the run's environment, so it binds each `git push` of the run's process tree, a
script the run starts included, in any repo: the hook refuses every ref but `refs/heads/<branch>` of
a branch the profile names, refuses deleting one, and refuses a push that is not a fast-forward of
what the remote has; tags are always refused. The repo's own hooks keep running (the run's hooks
folder forwards to them), and the repo's own `pre-push` can still refuse. A run under a profile
without `push` is not guarded, as before 0.1.49. A profile that names a branch may not extend
`propose-via-branch` or allow `Edit`, `Write` or `NotebookEdit`, so the run has no editing tool (use
`extends: read-only+checks` and allow only the script that pushes: a shell rule such as `Bash(cp *)`
could still write files). `push: []` also refuses pushes to a test's temporary bare repo. The hub offers a step under it only in a goal
of the profile's creator, to the creator's machine whose daemon reports the guard
(`run-push-goal-owner`, `run-push-not-owner`, `run-push-unsupported`), because the run pushes with
that machine's credentials, and only the creator may change it or make a profile push
(`push-profile-owner`; an admin may not). `push` counts in the profile's hash. The agent's own
`Bash(git push *)` stays denied, and a profile still may not allow a `git push` rule: the push is the
work of a script the profile allows as a check, such as `node scripts/land.mjs *`. The guard is git's
own hook, not a sandbox: a process that runs `git push --no-verify`, drops the run's `GIT_CONFIG_*`
variables, starts git with a filtered environment or calls the remote with the runner's credentials
by other means is not stopped by it; for that, protect the branch on the remote.

**Capacity.** A headless run counts toward `maxSessions` like a session. At the cap the offer is
accepted and the run is queued; queued runs start oldest first when a place frees up. A queued run
still waiting at its deadline (offer time + `thresholds.offer_expiry`) is released with the note
`capacity: no free session on <host> before the run deadline`.

**Close-as-fail.** A run that ends (exits, crashes, or is stopped for its budget) without an
accepted `mesh_done` while its machine and session still hold the step is closed by the daemon:
for a run that started (however short), it stores a `transcript` artifact (the rendered tail of the run: last assistant texts, errors,
stderr; secrets redacted; never raw JSON) and finishes the step with outcome `fail`, summary
`headless run ended without mesh_done (exit <exit>)`. A step someone took over meanwhile is left to
its new holder. Runs outlive the daemon: a restarted daemon adopts runs that are still alive and
closes those that ended meanwhile. A machine that can run headless steps says so to the hub (it
needs mesh 0.1.15 and `workspaceRoots` with the repo); other machines are never offered one.

**Stopping a headless run** (RL-26). `mesh stop <step> <reason…>` (or `POST /v1/steps/:id/stop-run`)
parks the step at once (`parkedReason: "stopped: <reason>"`) and asks the run's machine to kill the
run: the daemon ends it as a budget kill, reports exit `killed_operator`, stores the transcript tail
and makes no `mesh_done` and no push; commits the run made stay in its worktree (the owner's notice
names the folder). The goal's owner, an approver or an admin may stop a run, and the machine's owner
may stop a run on their own machine. `mesh step resume <step>` lets the step go on.

**Team offers** (RL-26). A service acting for a person (a dashboard) may route a step to a teammate's
machine whose owner opted in with `mesh setup --team-offers on` (daemon config `teamOffers`, default
off). Such a team offer is never accepted automatically, whatever the machine's accept rules say: it
is listed (`mesh offers`), and the machine's owner runs `mesh accept <step>` or `mesh decline <step>`.
It carries no launch-time mode or profile: only what the step declares. A team offer that nobody
answers expires as any offer. A listed headless offer (a team offer of a step that declares
`mode: headless`, or any headless offer not auto-accepted) is kept by the daemon until the offer
ends, so `mesh accept <step>` on that machine starts its run (`mesh accept --session` refuses it).

## Artifacts

**Artifact.** Output of a step's round that does not belong in the repo (a report, a review, a run
transcript), stored on the hub: `mesh_artifact` (MCP) from the session that holds the step.
- Kinds `report`, `review`, `transcript`; media types `text/markdown` (default),
  `application/json`, `text/plain`.
- Limits (hub YAML `artifacts`): `max_bytes` per artifact (default 1 MiB), `per_round` (default
  10) per step round. An artifact belongs to the round the holder is working on; `mesh_done` lists
  the round's artifact ids on the round.
- **Redaction on the machine.** The daemon removes private key blocks, known token forms
  (`ghp_…`, `glpat-…`, `xox…-`, `AKIA…`, `sk-…`, …), `password=…`-style values and its own key and
  hub token before sending; the hub records how many were removed. For a `key: value` form
  (`password`, `passwd`, `secret`, `token`, `api_key`) the value is removed when it is quoted, or
  when it looks like a token: at least 6 characters, no `://`, and a digit or at least 20
  characters (trailing punctuation is kept). Prose such as `secret: hardcoded API token` stays as
  it is. Redaction is best effort.
- **Team-visible.** Every member can read every artifact (`mesh artifact ls <G>`,
  `mesh artifact show <id>`). Artifact content never appears in hub events or in the ledger export,
  only ids and hashes.
- **Retention.** The content of artifacts of goals that are `done` or `dropped` is pruned after
  `retention_days` (default 365; 0 keeps it forever). Metadata and the SHA-256 stay.

## Telemetry

Each headless run reports `round.telemetry` to the hub (`POST /v1/steps/:id/run`): `runId`,
`model`, `agentKey` (`<repo name>/<agent>`) and `agentHash` (SHA-256 of the agent file), `profile`
and `profileHash`, `sessionId`, `turns`, `tokensIn`, `tokensOut`, `cacheRead`, `cacheWrite`,
`costUsdEstimate`, `durationMs`, `exit` (`success`, an `error_*` subtype of the CLI's result,
`killed_budget`, `crashed`, `no_result`), `permissionDenials` (count and tools), `tools`,
`mcpServers` and `redactions`; from 0.1.30 also `toolsUsed` and `denied`.
- **`toolsUsed`** (0.1.30): the tool names the run called, the main agent and its subagents alike,
  sorted (UTF-16 code-unit order) and distinct, at most 200, each cut to 200 characters. Compared
  with `tools` (what the run was offered) it shows the surface a profile could drop.
- **`denied`** (0.1.30): the run's permission denials grouped by tool and, for `Bash` only, the
  **first word** of the denied command (after leading `NAME=value` words, without its directory, at
  most 64 characters), each with a `count`, most frequent first, at most 50 groups. The rest of the
  command line, other tools' inputs and the denial messages are never sent. `permissionDenials.count`
  still counts every denial.
- **Complete** when the run's stream ends with Claude Code's `result` event: the numbers are the
  CLI's own.
- **Partial** otherwise (killed, crashed): `turns` counts distinct assistant messages and is marked
  `turnsApprox: true`, tokens are summed once per message, `durationMs` comes from the daemon and
  there is no cost.
- The cost is the client's estimate (`total_cost_usd`), not a bill.
- The round also records the **machine** that ran it (`round.machine`, from 0.1.30).

## Runs

`mesh runs` prints the runs of this machine and of the hub ([status reads](status.md)).

`GET /v1/runs` (0.1.30; scope `goals:read`) lists headless runs that closed a round, newest first:
one row per round with telemetry, joined to its step (`kind`, `repo`, `branch`, the round's `commit`
from 0.1.32), its goal (`owner`,
`pulse`, `slot`, `trial`), the person it ran as (`user`), the machine, `startedAt`, `finishedAt`,
`outcome`, the stored `telemetry`, the round's `fold`, the round's `artifacts`, and `items`: for a
raising step, how many items its record listed (`raised`) and how many of them are in each state
**now** (`open`, `confirmed`, `accepted`, `dismissed`, `deferred`, `resolved`).

- **Waste parts, no score.** `waste` holds raw parts only: `failed` (the round's outcome is `fail`;
  `telemetry.exit` keeps the raw cause, and `no_result` is also the normal exit of a run stopped after
  its accepted `mesh_done`), `overBudget` (killed for its budget), `denials` (the count) and
  `allDismissed` (the record listed items and all of them are dismissed now). Which part is waste
  for you is a judgement the hub leaves to its readers, so it computes no single score.
- **Filters:** `since` and `until` (finishedAt in `[since, until)`, milliseconds or an ISO time;
  `since` defaults to 30 days ago), `goal`, `pulse`, `repo`, `agent` (agent key), `user`, `trial`
  (`exclude` by default, `include`, `only`), `limit` (1-1000, default 200) and `cursor` (the `next`
  of the previous page; ties on `finishedAt` are ordered by goal, step and round).
- **Poll with an overlap.** A row appears once its telemetry is stored, which is after the round
  closed (the daemon pushes and stores the transcript first, later still when it was offline), but
  the row is placed at its earlier `finishedAt`. A reader that polls with `since=<its last poll>`
  can miss rows: poll with an overlap (for example a day) and de-duplicate by `runId`.
- A run whose `mesh_done` was refused (the step was released or taken) closes no round and has no
  row; it is still a `run.finished` event.

## Watch a headless run

RL-54 (hub feature `run-activity`, CLI feature `run-watch`). While a headless run works, its daemon
maps the run's `stream-json` output to short entries and sends them to the hub, at most every 5 s:
`tool` (the tool's name and one summary: the command, the file, the pattern), `text` (the agent's
words, at most 600 characters), `error` (a tool call that failed), `status` (a retry) and `result`
(the run's end with its turns and cost). Before an entry leaves the machine the daemon redacts
secrets: the values of the run's own secrets, `NAME=value` where the name holds TOKEN, SECRET,
PASSWORD, PASSWD, API_KEY, ACCESS_KEY, PRIVATE_KEY or CREDENTIAL(S) (also with a suffix, such as
`DB_PASSWORD_PROD=`), the password of a `scheme://user:password@` URL, `Bearer` tokens, the value
of `Authorization`, `PRIVATE-TOKEN`, `X-Api-Key` and `*-Token` headers (a scheme and its token, or
one token that ends the value; also the JSON form `"Authorization": "Basic …"`), and in commands
`-u user:password`, `--token`, `--password`, `--secret`, `--api-key` values and `mysql -p<password>`.
Each becomes `[REDACTED]`; the hub redacts each entry again. Nothing is queued while the hub is
offline: a live view has no value later, and nothing is sent before the hub has the run's
`started` report. Only the run's machine, the step's holder or a hub admin may report a run
`finished` (else `403`). `"runActivity": false` in `daemon.json` turns the push off
for the machine.

- **Read.** `GET /v1/steps/:id/activity?after=<seq>&limit=<1-500, default 200>` (scope
  `goals:read`; a service MUST act for a person, whose admin role counts) answers a hub admin, the
  goal's owner or one of its members: `{step, goal, runId, machine, state, sending, entries, next,
  dropped}`. `state` is `none` (the step never ran headless), `running`, `ended`, or `unknown` (the
  run's machine is offline). `sending` is false when the machine does not push. The hub keeps the
  newest 500 entries of a run; `dropped` counts the older ones.
- **Push.** `POST /v1/steps/:id/activity` `{runId, entries}` (1 to 100 entries) from the run's
  machine only, for the step's current run, until 60 s after it ended: `404`, `409` (another run),
  `403` (another machine, or the run ended). The daemon stops pushing a run on any of these.
- **This machine.** `GET /local/activity?step=<id>` or `?run=<runId>` maps a run of this machine
  from its own stream (it works with the hub down; `at` is the read time, `turns` is added) and
  otherwise reads the hub's route with the daemon's login.
- **`mesh watch <step-id | run-id> [--once] [--json]`** prints the entries
  (`09:30:05  tool    Bash  git status`) and follows until the run ends (exit 0); `--once` prints
  what exists. A step that never ran headless exits 1 (`<id> has no headless run`), as does a run
  whose machine is offline.
- **In the terminal UI**, ⏎ on a headless run's session opens the same view, read-only: ↑ ↓ PgUp
  PgDn scroll, End follows the newest line again, q or Esc goes back. No key reaches the run.

## Profile fitting

`GET /v1/profiles/:name/fit` (0.1.33; scope `goals:read`, read only) and `mesh profile fit <name>
[--days N] [--include-trial] [--json]` read the headless runs of one permission profile over a
window (`days` 1-90, default 14) and propose a change: the denied commands to allow and the tools
offered but never used to drop. **Nothing is saved.** The person edits the profile's YAML and saves
it with `mesh profile add`; the change shows up as `profile.saved` with a new hash.

- **Which runs.** Rounds with telemetry whose `telemetry.profile` is the profile and whose
  `finishedAt` is in the window. `hashes` lists the runs per profile hash (the current hash first,
  then older ones): `runs`, `toolRuns`, `deniedRuns`, `denials`, `firstAt`, `lastAt`, so the effect
  of the last save shows as a before and after. Suggestions use only the runs at the **current
  hash** (`sample`): a run under older rules may have hit a denial that is already fixed. `trial`
  is `exclude` by default; `trial=include` (`--include-trial`) adds trial runs while tuning.
- **Tool runs.** `unused` uses only the runs that report both `tools` (offered) and `toolsUsed`
  (0.1.30 daemons); an older run says nothing about which tools it used.
- **Thresholds** (`thresholds` in the reply): at least `minRuns` (5) runs, else no entry is suggested
  (held `few-runs` unless an earlier reason holds it); and a denial is suggested only when it is **frequent**, denied in at least half the
  runs (`minShare` 0.5). A rare denial is the profile doing its job, not a gap. A tool is dropped
  only when at least 5 tool runs offered it and none used it.
- **Rules.** A denied `Bash` command word `w` becomes `allow: Bash(w *)`; another denied tool
  becomes `allow: <tool>`. An unused tool becomes `deny: <tool>` (a bare-name deny takes it off the
  run's tool list).
- **Held, with a reason** (`held`): `no-command` (a Bash denial without a word), `not-a-word` (the
  word or tool cannot be a plain rule), `runs-anything` (shells, `env`, `sudo`, `xargs`,
  interpreters and other words that run any command: their rule would be as wide as `Bash(*)`),
  `already-allowed`, `denied-by-profile` (a built-in or the profile's own deny rule covers it, such
  as the `git` and `find` denies or `WebFetch` in `read-only`; the test is conservative, so even an
  exact deny such as `Bash(make lint)` holds `Bash(make *)`), `few-runs`, `rare`, `refused` (the
  profile with the rule added fails the same check `mesh profile add` applies; `refusal` gives the
  text), and for unused tools `mesh-tool` (mesh's tools and `Skill` are never dropped), `allowed`
  (the profile allows the tool) and `already-denied`. `diff` holds the suggested rules together,
  and the profile with all of them still passes the check.
- **Narrow before saving.** The telemetry keeps only a command's first word, so `Bash(cargo *)` is
  the widest form; prefer `Bash(cargo test *)`. The word may not match the command as typed: it
  drops a directory and leading `NAME=value` words (`./gradlew ...` and `FOO=1 cargo ...` need their
  own rule), and `cd x && cargo test` is recorded as `cd`. Build tools run what the repo or the
  arguments say (`make --eval`, `cargo --config`, `npm run`), so an allow for them is a starting
  point, not a safe rule.
- No score: the reply carries counts, and the thresholds only decide `suggest`. A built-in profile
  cannot be changed; register one with `extends: <built-in>` and the rules.

## Review records

**Review record.** A step with `output: review-record` (a review stage) records its findings as
structured data with `mesh_review`, then calls `mesh_done`. The step closes `done` only with a
record for its current round (REQ-5: `mesh_done` without one is refused with 409); with a record it
closes `done` whatever its outcome or verdict says. The record's `assessment` never fails the step,
and a step with `output` never reopens other steps: its record carries the findings. A headless run
that stored its record but ended without `mesh_done` (for example at its turn limit) is closed as
failed all the same (see *Close-as-fail*); the stored record stays applied.

A record has `subject` (`repo`, `commit`, `artifact`; `commit` defaults to `HEAD` of the step's
worktree), `coverage` (`complete` or `partial`), `scope` (paths looked at), `assessment` (`clean`,
`issues`, `blocked`), `items`, `dispositions` and `summary`. Each item has `key` (`rule`, `path`,
`symbol`), `title`, `severity` (`S1` most severe … `S4`), `category`, `evidence` (`path`, `lines`
`[start, end]`, `note`) and a `proposal`. The hub stores the record as a `review` artifact of the
round too (it does not count against `per_round`).

**Declared rules.** An agent lists the rules it checks in its front matter (`mesh-rules: [I-03,
secrets]`, or a comma-separated string) or in a sibling `<name>.rules.yaml` (a list, or a mapping
whose keys are rule ids). A `key.rule` the agent does not declare is recorded as `other:<slug>` and
counted (`undeclaredRules`, also in a headless run's telemetry). With no agent, every rule is
`other:<slug>`. A headless run uses the definition (and rules file) it started with, kept in its run
directory, so a run that checks out another commit in its worktree keeps its declared rules.

**Fingerprint.** An item's identity: the first 16 characters of the lowercased base32 SHA-256 of
`rule`, the normalised `path` (relative to the repo root, `/` separators) and `symbol`. Line
numbers, title, severity and evidence never enter it, so a finding keeps its identity when code
moves.

**Evidence hash.** The daemon reads each evidence region (`lines`) at `subject.commit` (`git show`)
and hashes it with whitespace collapsed: `eh`. A region that cannot be read hashes as `missing`.
Agent-written text never enters it; a moved region keeps its hash, an edit inside it changes it.

**Lineage.** Records of the same reviewer on the same repo form a lineage `<preset>|<repo>|<agent>`
(the goal's preset name, from `mesh goal new --preset`, `mesh goal plan --preset` or a pulse, else
`-`; the step's repo; the step's `agent`, else its local id). A
consuming step belongs to the lineage of its run (the first raising step up its deps).

**Fold.** The hub folds each raising record (a step with `output` and no `consumes`) against the
**fold base**, the last complete raising record of its lineage: each item is `new`, `repeat` or
`regression`; with `coverage: complete`, an item of the base that is absent now is `resolved`. A
partial record is folded for new, repeat and regression but resolves nothing and is never a base;
consuming records are never a base either. The round of the step gets `fold` (counts of `new`,
`repeat`, `regression`, `resolved` and `carried`); `findings` keeps its own meaning.

**Item states.** Each fingerprint of a lineage has one item with a state and a history:

| From | Event | To |
|---|---|---|
| (none) | raised | `open` (`new`) |
| `open`, `confirmed`, `accepted` | raised again | unchanged (`repeat`) |
| `dismissed` | raised again with the same `eh` | `dismissed` (`repeat`, carried) |
| `dismissed` | raised again with another `eh` | `open` (`regression`) |
| `deferred` | raised again, `until` passed | `open` (`repeat`) |
| `deferred` | raised again, `until` not passed | `deferred` (`repeat`) |
| `resolved` | raised again | `open` (`regression`) |
| any | absent from a complete record whose base held it | `resolved` |
| a consumed state | a disposition | `confirmed`, `dismissed`, `deferred` (with `until`) or `accepted` (with `link`) |

**Dispositions.** A consuming step (`consumes: [open]`, for example a validator) records
dispositions in its own `mesh_review` record, each with the item's fingerprint, a reason and the
decider: an agent (a headless step, by its agent key and hash) or a person (an interactive step, by
the caller). It may set only the dispositions in its `may_set`, and only on items of its run's
record whose state is in its `consumes`. A record with a problem (a disposition outside `may_set`,
`deferred` without `until`, a fingerprint listed twice or not in the run's record, an item in a
state the step does not consume) is refused whole with 422. **Person precedence:** when a person
decided an item in the same goal, a later agent disposition of it is ignored (listed as ignored, the
record is still accepted). Across goals the latest disposition applies; the history keeps all.

**Agreeing agent dispositions (v0.1.20).** Precedence compares an agent disposition with the
person's **latest** disposition of the item in the goal (an agent's entry after it never counts).
An agent disposition with the same value is applied (history entry with the agent decider, `link`
or `until` set) while the item's state is in the stage's `consumes`, so a filer can record its link
after a person's debrief accepted the item; a different value, or the same value while the state is
not consumed, is still listed as ignored (`decided by <user> in this goal`), never refused.

**Filed items (v0.1.20).** An `accepted` item with a `link` is **filed**: it no longer counts as
consumed for `when` (the step is skipped when nothing else is consumed) nor for the `dispositions`
input, so a filer that consumes `accepted` never files it again. The disposition checks of a record
and of `mesh_dispose` are unchanged.

**Conditional stages.** `when: {open: true}` or `when: {min_severity: S2}` (with `consumes`) makes a
step run only when its run's record has an item in a consumed state (at or above that severity).
Otherwise the step becomes **`skipped`** (summary `skipped: no item of <run> is …`, event
`step.skipped`), counts as satisfied for its dependants, and a goal whose steps are all `done`,
`skipped` or `dropped` is done. The hub decides a `when` step when its dependencies are done (plan
approve, step done, gate decide, reopen, resume). A skipped step is decided again only when a
dependency is reopened or a new plan changes it; a later disposition does not un-skip it.

**Inputs.** `inputs: [previous]` serves a raising step the fold base of its lineage;
`inputs: [dispositions]` serves a consuming step the items it may act on now (a raising step: its
lineage's items that are not resolved), with their history; a consuming step also gets each item's
evidence (path, lines, note) and proposal as the producing review recorded them. Both arrive fenced as untrusted input,
like artifacts. An item list is never cut inside an item: when it is larger than an input may be,
the input holds the whole items that fit and a line after it says how many were left out;
`mesh_context` with `items_from` set to the number that line gives serves the next ones.

## Pulses

**Pulse.** A hub schedule that runs a preset by itself: at each **slot** it creates a goal with an
approved plan from the preset (no design step, no approval round) and offers the goal's first step
to a machine that can run it now. `mesh pulse add --preset audit-relay --repo alpha --params
agent=auditor,validator=checker,filer=filer --every 7d` makes one; its owner is whoever saved it.

**Snapshots (R-6).** What a slot runs is pinned when the pulse is saved: the preset text (sent by
the CLI, with its sha256 and, for a repo file, the repo and commit it came from) and every
permission profile its steps use (resolved on the hub). Later edits of the repo's
`.mesh/presets/<name>.yaml` or a replaced profile (`mesh profile add`) never change what the next
slot runs; `mesh pulse update --preset …` (or new `--params`) takes a new snapshot and bumps the
pulse's `version`. Saving the pulse is the plan approval of every slot until that update. Goals
made by a pulse keep the profile snapshot (`profiles`); their headless steps are offered only with
it, and a step whose profile is not in it is not offered. An agent named by a roster key
(`<source>/<name>`, see *Roster*) is pinned by hash when the pulse is saved; an RL-1 repo agent is not
pinned: the run reads it from the run's worktree.

**Invalid agents warn.** `mesh pulse add` and `mesh pulse update` (v0.1.22) print one line on stderr
for each step whose agent the roster flags invalid (front matter that is not valid YAML): `warning:
step "<id>": agent <name> in <repo> has invalid front matter: <reason>` for a repo agent the caller
can see in the step's repo, `warning: step "<id>": roster agent <key> has invalid front matter:
<reason>` for a roster key's pinned definition, each ending in `(roster)`. The pulse is still
created or updated (exit 0); a slot's run of that step would fail at start. The hub computes these
in the `warnings` field of the `POST /v1/pulses` and `POST /v1/pulses/:id/update` replies, on every
update. When the preset is a repo file (`--preset` from a checkout, on `add` or `update`), the CLI
checks the repo agents of the steps in that repo itself, as the files are at the snapshot commit
(`git show <commit>:.claude/agents/<name>.md`), and prints `… (checkout <repo> at <commit>)` for an
invalid one; the roster's copies, which may be stale or come from another checkout, are used only
for agents that have no file there (it sends their names as `checkedAgents`, and the hub leaves
them out).

**Schedule.** `--every <duration>` (`30m`, `4h`, `7d`; 5 minutes to 366 days) counts periods from
an anchor: `--at <ISO>` when given (an `--at` in the future is the first slot, however far ahead),
else the save time, so the first slot is one period after saving. `--cron "<5 fields>" --tz <zone>`
uses standard 5-field cron (minute, hour, day of month, month, day of week; `*`, lists, ranges,
steps; day of week 0 or 7 is Sunday; when both day fields are restricted either may match) in an
IANA time zone (default: the CLI's zone); it may fire at most every 5 minutes. Daylight saving: a
slot in the spring-forward gap runs at the first minute after the gap (02:30 → 03:00), and a slot in
the repeated autumn hour runs once, at its first occurrence.

**Slots.** Every slot is recorded, with a reason when it did not run: `fired` (a goal was created;
the slot's run **started** once the first step reported a headless run start, or an interactive
first step was claimed), `skipped` (`overlap`), `missed` (`no_machine`, `not_accepted`, `capacity`,
`expired`, `hub_down`, `error`) or `abandoned` (`max_goal_age`). `mesh pulse show <id>` lists them.

**Machine choice and window.** The first step is offered by the owner to the first candidate in
`mesh assign --suggest` order among machines that are online, have the step's repo, auto-accept an
offer from the owner (their accept policy), carry every `--labels` label (a filter, never a rank
key), can run headless steps when the step is headless, and match `--machines` when given. Each
machine is tried at most once per slot. An offer not accepted within a third of the window (at most
the hub's offer expiry) is withdrawn and the next candidate gets one; a decline or a release (a run
queue full: `capacity`) moves on too. The goal's stick is set to the machine, so later steps follow
it. The **window** (`--window`, default the smaller of 4 hours and the period) runs from the slot's
due time: a slot whose run has not started when it ends is `missed` and its goal is dropped. An offer
a person made meanwhile (`mesh assign`) is left alone until it ends.

**Overlap and `maxGoalAge`.** With `--overlap skip` (the default) a slot is `skipped` while a goal of
an earlier slot has machine work in flight or about to start (a headless step ready, offered,
claimed or paused, or the slot's first step while ready, claimed or paused); a goal that only waits
on a person (a debrief, an interactive step, a failed or parked step) does not block. `allow` fires
anyway. A started goal older than `--max-goal-age`
(default twice the period) is dropped at the next slot, which is recorded `abandoned`; a goal that
never started is ended by its window instead.

**Queue and supersede** (0.1.37, `/healthz` feature `overlap-policy`). With `--overlap queue` a
slot that `skip` would skip waits instead (state `queued`, `running` the goal it waits for, event
`pulse.queued`) and fires at the first hub tick after no goal of the pulse has machine work: the slot
becomes `fired` with its goal, `firedAt` the release time, `until` a window from then, the mark
`queued`, and `pulse.fired` with `queued: true`. At most one slot waits: a later slot that finds work
in flight replaces it (the older one becomes `skipped`/`overlap` with `replacedBy` in its
`pulse.skipped`), and so does a later slot that fires. A paused pulse's queued slot waits; one of a
deleted pulse, or of a pulse whose overlap changed, is skipped at the next tick. With `--overlap
supersede` a slot that finds machine work in flight is skipped as with `skip`; otherwise, before it
creates its goal, it drops every earlier goal of the pulse that only waits on people (no machine work
and no held step; trial goals included): it sinks what that goal filed, carries the debrief items
nobody decided into the new goal's debrief, drops the goal (`goal.dropped` with reason
`superseded`, one `pulse.superseded` per goal) and lists the dropped goals in the new slot's
`superseded`. Under `supersede` such a waiting goal is never abandoned for `--max-goal-age`; it waits
to be superseded. A goal whose debrief someone holds is left alone. A trial fire never queues,
replaces a queued slot or supersedes: under `queue` and `supersede` it behaves as under `skip`.
A client that lists values exhaustively sees new ones from 0.1.37: `overlap` `queue` and
`supersede`, slot state `queued`, `goal.dropped` reason `superseded`, disposition `via`
`auto-accept` and attention kind `debrief_overdue`.

**Carry.** The new goal's debrief lists the items of its own run's record **and** the undecided
items carried from the goals it superseded (the items in the debrief's `consumes` states, matched by
the debrief's step id and the run's lineage), whatever the new record's coverage. An item the new
audit raises again is listed once; one it does not raise again stays listed until someone decides
it, unless a complete record resolves it (an item is resolved only when it was in the lineage's last
complete record). A carried item reaches the debrief without the new goal's validator seeing it, and
a pulse update that renames the debrief step or changes the audit's agent matches no carry (the
items stay open on their lineage).


**Trial fires** (0.1.30). `mesh pulse fire <id> --trial` (`POST /v1/pulses/:id/fire` with `{"trial":
true}`) fires a manual slot marked `trial`; its goal has `trial: true`, and `pulse.fired` and
`goal.created` carry `trial: true`. A trial goal never makes a slot skip for overlap (a trial fire is
itself skipped while a goal that is not a trial has machine work). Trial goals are left out of agent
statistics and `GET /v1/runs` unless asked for, and their dismissals never count toward calibration.
They still use machines: a trial run that holds a runner's headless capacity can make a scheduled
slot's offer come back `capacity`. Their records fold, file and sink like any other, so decisions you
make in a trial goal stick on the lineage's items. Every slot skipped for overlap records the goal
that was running (`running`).

**Downtime.** Slots that passed while the hub was down are recorded `missed`/`hub_down` (the 10
latest at most). The latest one still fires when its window has not ended; with `--missed
catch-up-once` it fires anyway (marked `catchUp`), with the default `record` it does not.

**Manual fire.** `mesh pulse fire <id>` fires a slot now (`manual:<ULID>`), also while the pulse is
paused; it counts for overlap and does not move the schedule. `pause`, `resume` (slots passed while
paused are not recorded), `update` and `rm` (its goals stay) are for the owner or an admin. A pulse
whose owner is no longer a member pauses itself at its next slot.

**Pulse goals** carry `refs.pulse` and `refs.slot` and are left out of goal lists (`mesh goal ls`,
the dashboard) unless asked for (`mesh goal ls --pulses`, `GET /v1/goals?pulses=1`); a goal page,
its steps, offers and attention items show them as usual.

**Ingest.** `POST /v1/goals/from-preset` (scope `goals:write` for a service token) runs the same
create-with-plan for another system: a goal owned by the caller, with an approved plan and the
profile snapshot, and no design step. Ingest goals are listed as usual and are not offered by
themselves.

**Check a preset** (0.1.39, `/healthz` feature `preset-check`). `POST /v1/presets/check` with
`{"preset": {"name", "text", "sha256"}, "params": {…}}` (as `POST /v1/pulses` takes them, plus an
optional `checkedAgents`) runs the preset checks of a pulse create against the hub's state now and
writes nothing: no pulse, pin, event or idempotency record. It is a `POST` only because a preset
text runs up to 60 000 characters; it needs the scope `goals:read` (no `X-Mesh-On-Behalf-Of`). A
`sha256` that is not the SHA-256 of the UTF-8 text, or a malformed body, is a 400 as on create. Else
it answers 200 `{ok, problems, warnings, steps?, agents?}`: `problems` holds exactly the texts a
create would refuse with (its 422 `details` in the same order, then one line per refused sink topic,
where create stops at the first 400), so `ok: true` means a create with these preset and params
passes its preset checks. `warnings` are the invalid-agent warnings above; they never make `ok`
false. When `ok`, `steps` is the plan a slot's goal gets (params substituted, `{goal}` left as
`this goal`, sink topics normalised) and `agents` the roster keys pinned as the create would pin
them (repo agents are not pinned and appear only in `steps`). The target machines, schedule and
topics of a pulse are not part of the check. `GET /v1/pulses/:id` also carries `steps`, the plan of
the stored snapshot (absent if it no longer parses).

**Built-in `audit-relay`.** Three headless review stages: `audit` (`{agent}`, profile
`read-only`) raises findings; `validate` (`{validator}`) runs only when items are open and confirms
or dismisses them; `file` (`{filer}`, profile `propose-via-branch`) runs only when items are
confirmed, proposes an entry for each on the run's branch and records it `accepted` with its link.
It needs params `agent`, `validator` and `filer`; params `turns` (default 80) and `minutes`
(default 60) set the `audit` stage's budget (`--params agent=a,validator=v,filer=f,turns=40,minutes=20`).
It stays agent-only; a repo that wants its owner to
decide the findings adds a debrief stage in its own `.mesh/presets` (see *Debriefs*).

## Roster

**Roster.** The hub lists the agent definitions of every repo machines report and of registered
**catalog sources**, by name and hash (`mesh agents`, web **Roster** page, `GET /v1/agents`).

**What is discovered.** During its repo scan a daemon reads `<checkout>/.claude/agents/*.md` and
`<checkout>/.opencode/agent/*.md` (files directly in the folder; sub-folders, user-level and plugin
agents are not discovered) of remote-backed checkouts, only when its `shareSessions` is `me` or
`all`. An agent's name is its file name without `.md` (front matter `name` is ignored). Each report
carries the front matter fields `description`, `model`, `tools` and `mesh-rules` (as `rules`), the
hash (SHA-256 of the text with CRLF turned into LF) and the pin of `.mesh/agents.lock` when there
is one, never the text. At most 2000 reports per machine; a file over 256 KiB is skipped. Under
share `me` only the machine's own user sees its copies, under `all` everyone; under `steps` nothing
is read, and copies stored earlier are shown to nobody.

**Catalog sources.** An admin registers a repo and a folder in it (`mesh agent source add
https://git.example.com/team/agents.git --folder agents`). A machine that reports the repo in its
inventory and has it checked out pushes the **committed** definitions of `<folder>/*.md` at the
remote's default branch (`refs/remotes/<remote>/HEAD`, else `HEAD`), with their texts: never the
working tree, never untracked files. Pushes only move forward (the new commit must descend from the
stored one) and happen when the folder's digest (`<path>\t<hash>` lines) changed. The hub keeps
every text it was sent; the definitions of the latest push are **current**. A source's `calibrator`
owns the calibration goals of its agents (see Calibration).

**Flags.** A group (one agent name) is `diverged` when it has more than one version (hash). A repo
copy is `pinned` when its lock names a catalog definition, `modified` when its hash differs from the
pin's, and `behind` when the source's current definition has another hash than the pin. A version
whose front matter is not valid YAML (or not a mapping) carries `invalid` (the parse error) in place
of its fields, and its group is flagged `invalid`; `mesh agents` prints `invalid: <reason>` for it.
A headless step that names such an agent fails at start. A catalog definition gets the flag on its
next push, even when its text is unchanged.

**Install by reference.** `mesh agent add <source>/<name>[@<ref>]` writes the catalog definition
unchanged into `.claude/agents/<name>.md` and pins it in `.mesh/agents.lock`:

```json
{
  "version": 1,
  "agents": [
    { "name": "rev", "source": "git.example.com/team/agents", "commit": "<40 hex>", "hash": "<64 hex>" }
  ]
}
```

`source` is the full repo id of the catalog source. `mesh agent outdated` checks each pin (`ok`,
`modified`, `behind`, `missing`, `gone`), `mesh agent diff <name>` shows the change to the latest
definition, `mesh agent update <name>` installs it after a confirmation. Only catalog definitions
can be installed: register a repo as a catalog source to share its agents.

**Roster keys in headless steps.** A headless step's `agent` may be a roster key
`<source>/<name>[@<ref>]` (`<source>`: the full repo id or a suffix of it, e.g. `agents`; `@<ref>`:
7-64 hex of a definition hash or of a commit the hub saw in a push). The step repo then needs no copy
of the agent. The key is resolved and **pinned by hash** (R-6) when the plan is approved, when a
pulse is saved (or its preset or params change) and when an ingest goal is made; offers carry the
pin, and the daemon runs exactly that definition (it fetches the text by hash and refuses a
mismatch) through `--agents`/`--agent` without writing into the worktree. A later push, a new source
with the same name or a dropped name never changes what a pinned step runs; a later plan of the same
goal keeps an existing pin of the same key (name another key, e.g. with `@<ref>`, to move it).

**Limits.** Declared rules of a roster agent come from its front matter `mesh-rules` only: a sibling
`<name>.rules.yaml` is not carried, so rules declared only there count as undeclared in roster runs.
RL-1 repo agents (`agent: <name>`, read from the run's worktree) are not pinned.

## Debriefs

**Debrief step.** A step with `mode: debrief` is a person's review of the items an earlier stage
raised, run in an interactive Claude session that goes through the items one at a time. Its
`assignee` is `@owner` (the goal's owner, read at each check, so a change of owner moves the
debrief) or a user id. Defaults: `consumes: [open, confirmed]` and `assignee: "@owner"`. It needs
`output: review-record` and `may_set` (the decisions the person may record); it can't be a gate, and
`profile`, `budget` and `agent` stay headless-only.

**Never offered.** A debrief is never offered: `mesh assign` (step and goal), a goal's stick and
pulses leave it out, and ready lists (`mesh next`, `mesh_next`, the TUI `n` key, autopilot) do not
show it. Only its assignee can claim, accept or take it over (403 for anyone else, admins and the
goal owner included). The assignee finds it under **Assigned to you** (web Mine page, TUI `o`).

**Pre-read.** The web step panel of a debrief shows the run's report and the items (severity,
title, state, and `possible repeat of <fp>` for a near-match: another item of the lineage with the
same rule and path, or the same rule and symbol in another file). **Mark as read** records the read
(`POST /v1/steps/:id/read`, assignee only); the round keeps it (`read`) when the step is done.

**Running it.** `mesh debrief <step>` checks that you are the assignee and the step is ready (or
yours already), warns when you have not marked the pre-read or the `mesh-debrief` skill is missing,
then runs `mesh run <repo> --step <step>` with a prompt that names the skill. It picks the checkout
of the step's repo as the daemon does for a run (the `checkouts` map of `daemon.json`, then a main
checkout, then the least depth, then the newest HEAD), so a second clone or worktree with the same
folder name does not stop it. In the terminal UI, `y` inside an opened debrief runs
`mesh debrief <step> --session debrief-<random> --no-tui --no-bind`: the new tmux session
`debrief-<random>` has the Claude debrief session as its only window, and the UI switches you to it.
When that session ends, tmux brings you back to the UI's tmux session and closes `debrief-<random>`
(0.1.91 and later: a `pane-died` hook with `remain-on-exit on`; before, tmux moved you to the most
recently active other session, `detach-on-destroy off`). The `mesh-debrief`
skill (installed by `mesh setup`) has the session call `mesh_context` (its `debrief items` input
lists the items most severe first, with evidence locations and near-matches; the report is another
input, both fenced as untrusted data) and review each item as a critic against the current code: a
verdict (`real`, `fixed`, `false positive` or `unsure`), an explanation and a recommended action.
When the session has the claude-artifacts tools, it publishes a private review page with a card and
a decision form per item (the action, preset to the recommendation and labelled with the state it
records; the reason; a date for a defer; evidence for a resolve; a note). The person submits the
form, types `go on` in the session, and the session reads the choices from the page's database.
Without those tools it goes through the items in the chat one at a time. Each choice is recorded
with the state it names: file it → `accepted` (or `confirmed`), defer → `deferred` with `until`,
dismiss → `dismissed` (not a real problem), already fixed → `mesh items resolve` with evidence (a
fixed item is never `dismissed`), skip → nothing. A `mesh_dispose` records the disposition, the
reason and `answer`, the person's own words (the daemon redacts secrets in both). Each decision is
applied at once, stored with `via: debrief-session` (record dispositions of stages have
`via: stage`) and decider the person, and added to the step as a note
(`debrief: accepted <fp> "<title>": <reason>`). A person may change a decision in the same round
with another `mesh_dispose`.

**The debrief's own record.** The session ends with `mesh_review` (`items: []`, the latest decision
per item, or none) and `mesh_done`. Only the holder may submit it. A disposition in it for an item
decided with `mesh_dispose` is never applied twice: the same decision is listed in `already` (also
when the person reverted it meanwhile, so the revert stays); another one is a problem. Other
dispositions are applied as usual (with `via: debrief-session`).

**Revert.** Each debrief decision can be reverted with one key while it is the item's latest change
(`u` in the TUI `o` panel, Revert on the Mine page or the step panel; `POST
/v1/steps/:id/dispositions/revert`), by the deciding person, the goal owner or an admin. The item
goes back to the state it had before; the history keeps a `revert` entry (`via: ui`) and the step a
note. A revert does not re-run later stages. Person precedence applies to debrief decisions as to
any person's: a later agent disposition of the item in the same goal is ignored. Events never
carry answers, reasons or titles; notes and the item history do (team-visible).

**Deciding a review from a client** (0.1.46, feature `review-decisions`). A client such as a dashboard decides a whole review in one request, `POST /v1/steps/:id/decisions`: one decision per item the review lists now (accept, dismiss or defer), each with a reason; a dismiss needs the person's reason and a defer a date later than today (UTC). The assignee sends it, or a service with `goals:decide` acting for them, while the review is ready, paused or claimed by the assignee; no claim and no session are needed. The request records the decisions (`via: review-submit`, revertable like a session's), the round's review record and the step done, so the next stage (the `file` step) runs on the accepted items at once. A set that leaves an item undecided, names an item the review does not list, or breaks the step's `may_set` is refused with one problem per decision and nothing is written. Deciding item by item in a session stays `mesh debrief <step>`.

**Nothing left to decide** (RL-42, feature `debrief-auto-close`). A ready debrief whose items were all decided elsewhere (resolved with `mesh items resolve`, by a later audit's fold, a stage, another debrief, a `decides_for` step or a clean-audit goal) is closed by the hub: the step is `done` with the summary `auto-closed: no items left to decide (<n> decided elsewhere)`, a note naming the cause, and a `step.done` event with `by: "hub"`, `reason: "auto-closed"`, `decided` and `cause` (`fold`, `disposition`, `revert`, `resolve`, `reopen`, `backfill`, and from RL-51 `ready` and `release`); its goal goes on as after any done step (the `file` step runs if there is something to file, the goal completes). "Nothing left" is the count the debrief lists (`GET /v1/debriefs` `items`, the session's `debrief items`): the debrief set's items whose state is in its `consumes`. The hub checks after every write of an item state, for the ready debriefs of that lineage, when a transaction makes a debrief ready (cause `ready`) or a person releases it (cause `release`), and once at each start (the first tick a hub process leads) for every ready debrief. It leaves alone a debrief that is claimed or paused (its holder finishes it), one with no item at all (an empty review: a debrief with `when: {open: true}` is already skipped then; one without stays for its assignee), and one with an item decided in it (a session decision of a released debrief, an SLA auto-accept the assignee may still revert). An item that opens again later (`mesh items reopen`, a regression) does not reopen the closed debrief: an accepted item's finding steps are restored in its clean-audit goal, and an `open` or `confirmed` item is listed by `mesh items <lineage>` and comes up in the debrief of the next audit that raises it.

**Split** (RL-51, feature `debrief-split`). A ready debrief that a deciding stage decided only in part is split. A deciding stage of the debrief is a done stage (not a debrief, not a raising step) whose `may_set` has `accepted` or `deferred`, whose `consumes` has a state in common with the debrief's, and that the debrief depends on (in the mesh-ai relays: the `deputy` stage of the `hybrid` and `autonomous` variants; never a validator, never the `observe` Deputy). The hub splits the debrief when it has items left to decide (at most 500), at least one other item was decided by a deciding stage, and no item was decided in the debrief. The debrief is then `done` for the decided part: summary `split: <n> decided, <m> left to <id>-rest`, the step field `split` (`residual`, `decided`, `left`, `fps`, `at`), a note, a `step.done` event with `by: "hub"` and `reason: "split"`, and a `debrief.split` event. In the same transaction the hub adds the **residual tail** to the goal: a residual debrief `<id>-rest` (ready, the debrief's assignee, SLA and deps, no `when`) that holds only the items left, and a copy `<local id>-rest` of each blocked step that waits for the debrief (in a relay: `file-rest` and `land-rows-rest`), behind the residual debrief. Each step of the tail has the field `residual` (`of`, `lineage`, `fps`, and `copies` on a copy, `escalated` on the residual debrief). The steps of the tail work only on the items left; the original `file` and `land-rows` never see them. So each item is filed by one step only. A deciding stage can list `escalations` in its `mesh_review` (`{fingerprint, reason}`): the residual debrief's brief, its `residual.escalated` and its pre-read (`escalation.reason`) show each reason; an item left with no escalation shows as "not decided". The hub checks the split when a transaction makes a debrief ready (cause `ready`), when a person releases a debrief (cause `release`), and once at each start (cause `backfill`), always after the "Nothing left to decide" check. It never splits a held debrief, a residual debrief, or a debrief with an item decided in it. A pulse that supersedes a goal waiting on a residual debrief carries its items with the step key of the split debrief; the reasons stay on the dropped step. Before a rollback to a hub without `debrief-split`, finish or drop every open residual tail: an older hub treats a copy as an ordinary step and files the decided part again.

**A newer run supersedes an older open review** (0.1.46). When a review of a pulse goal becomes ready, the older open reviews of the same pulse and the same lineage (preset, repo and raising agent) are ended into the newest one, when no one has started deciding them: a review that is claimed, or has a decision in its round, is left alone, as is a goal with other held or paused steps or machine work, a trial goal and another pulse's goal. The older goal sinks what it filed and is dropped with reason `superseded` (`review.superseded`); its undecided items are carried into the newer review, which lists them beside its own run's items, and its `file` step files a carried item accepted there. Decisions carry over by fingerprint: an item accepted, dismissed, or deferred to a later date is not presented again.

## Calibration

**Trial goals** (0.1.30). Dismissals recorded in a trial goal (a pulse's trial fire) never count:
not toward the threshold, not in the dismissals a calibration goal lists. Which goal a dismissal
belongs to is the goal of the step that recorded it, whatever goal first raised the item. The
calibrator choice (the newest pulse goal that ran the key) skips trial goals.

**Counted dismissal.** Each dismissal of an item counts against the agent that raised it: the
agent of the newest raising record of the item's lineage in that goal (the run's record). Both
deciders count, an agent stage's (`via: stage`) and a person's (`via: stage` or
`debrief-session`), but only once per goal and item: the earliest dismissal of the item in the
goal is the counted one, and it says whether an agent or a person dismissed it. A dismissal that
was reverted, or that the same person replaced in the same debrief round, is not counted. Items
raised by a person's step (an interactive raising step) never count. Carried dismissals (the fold
keeps an item `dismissed`) are not new dismissals.

**Reinstatements.** When a person's next decision on an item an agent dismissed is something else
than `dismissed` (in any goal), that counts as `reinstated` against the **dismissing** agent (for
example a validator). It does not remove the dismissal from the raising agent's count and never
opens a calibration.

**Threshold.** `calibration.threshold` in `mesh-hub.yaml` (default 5, a whole number ≥ 1). After
each recorded dismissal the hub counts the raising agent hash's **uncalibrated** dismissals (not
listed by an open or a done calibration goal); when they reach the threshold and no calibration
goal of that agent hash is open, it opens one. An agent with no hash is never calibrated (its stats
still count). At most one calibration goal per agent hash is open.

**Calibrator.** The calibration goal is owned by the first of: the `calibrator` of the catalog
source that has the agent's definition with that hash; the owner of the newest pulse goal that ran
the agent key; the owner of the goal of the newest uncalibrated dismissal. Its repo is the catalog
source's repo, else the repo of the dismissed items' lineage.

**The calibration goal.** Made from the built-in `calibrate` preset with the plan approved (no
design step), title `Calibrate <key>@<hash12>`, shown in goal lists, event `calibration.opened`. Its
one step, `calibrate`, is an interactive review step for the calibrator: its input `calibration`
lists the dismissed findings (reason, decider, item, evidence of the raising record) and the
agent's definition when the hub has it. The calibrator changes the definition on the step's branch
so such findings are no longer raised, or decides no change is needed, and submits a record with no
items: `assessment: "issues"` (a change) or `"clean"` with a summary starting `no change:`. When the
goal is done (any path, also after a replan) its listed dismissals are **calibrated**, the hub emits
`calibration.done` (`outcome` `change`, `no-change` or `none`) and counts again, so a goal done while
enough new dismissals wait opens the next one. A dropped calibration goal releases its dismissals
(uncalibrated again, picked up at the next dismissal). A listed dismissal reverted later leaves the
goal and its list unchanged and counts in no bucket.

**Disagreements.** With spot checks on (below), a person's `disagree` verdict on a decision of an
agent hash counts toward that hash's threshold like a dismissal: the hub opens a calibration goal when
its uncalibrated dismissals plus its uncalibrated disagreements reach the threshold, and the goal lists
them apart (`calibration.disagreements`; its input gives the agent's decision and the person's
verdict). So a validator or a filer is calibrated with the same machinery as an auditor.

## Spot checks

Calibration counts dismissals against the agent that **raised** an item, so nothing looks at the
agents that **decide** items: a validator that confirms or dismisses, a filer that files. Spot checks
send a small share of those decisions to a person.

**Config.** `spot_checks: {rate, min_per_week}` in `mesh-hub.yaml` (defaults `0.05` and `1`). Without
the key nothing is sampled: spot checks add work for people, so a hub opts in. The setting is hub-wide,
because the sampled unit is an agent hash, which may decide in several pulses.

**What is sampled.** A decision is one disposition an agent's record applied (`via: stage`) for an
agent hash (not one without a hash), in a goal that is not a trial goal, and not one applied only
because it agrees with a person's decision in the same goal. When the hub records it, it computes
`u` = the first 8 hex digits of `sha256(JSON.stringify([lineage, fp, step, round]))` / 2^32. The
decision is sampled when `u < rate` (`why: rate`), else when the agent hash has fewer than
`min_per_week` samples taken in the last 7 days (`why: minimum`). `u` depends only on the decision,
so anyone can recompute which decisions the rate picks.

**The spot-check goal.** Samples of an agent hash go to its oldest open spot-check goal whose step is
still `ready` (at most 50 samples), else to a new goal from the built-in `spot-check` preset, owned by
the **checker** (chosen as the calibrator is), title `Spot-check <key>@<hash12>`. Its one step,
`check`, is a debrief for the owner: never offered, listed in their debriefs, started with
`mesh debrief <step>`. Its input `spot-check` lists the samples with the agent's decision, reason and
link, and the item with its evidence. Event `spot-check.opened` per sample.

**Verdicts.** For each sample the person says whether they agree; the session records it with
`mesh_spot_check` (`POST /v1/steps/:id/spot-checks`): `agree` or `disagree`, the reason, the person's
words, and with `disagree` optionally `expected`, the decision they would have taken. A verdict is
final and never changes the item. Event `spot-check.decided`. The step finishes with an empty review
record (`items: []`, `dispositions: []`) and `mesh_done`, which is refused while a sample has no
verdict. A `disagree` counts toward calibration (above).

**A spot check without a session** (RL-68, feature `spot-check-decide`). `GET /v1/steps/:id/spot-check` lists the samples with their items, evidence and reasons. The assignee, or a service acting for them, sends verdicts with `POST /v1/steps/:id/spot-verdicts` (`{verdicts: [{sample, verdict, reason?, expected?}]}`); the last one finishes the step. Another agent can check too: a headless step whose plan has `decides_for: G307.check` runs `mesh items G307.check --json` and `mesh decide G307.check <sample> agree|disagree --reason <text>` (`POST /v1/steps/:id/spot-decisions`). Its `agree` is a verdict that names the agent. Its `disagree`, and any view on an S1 item, is kept as `advice` for the person and never counts toward calibration. The checked agent is refused under any hash (`409 self-check`), and so is an agent that decided the sampled item itself (`422 spot-check-invalid`). The hub takes the agent from the plan of the deciding step; the name the run reports must agree with it. After one agent disagrees, no agent can close that sample. The health count `spotChecks.decided` includes the agents' verdicts. A run that holds a person's token and can send its own HTTP requests could act as that person on `spot-verdicts`, as on `decisions` (RL-29): give a deciding step a profile that allows only the `mesh` commands it needs.

**Health.** `GET /v1/health` shows `decisions` (`total`, `byPeople`) and `humanDecisionShare` per
pulse and in the total, and `spotChecks` (`open`, `oldestMs`, `decided`, `disagreed`) in the total;
see Pulse health.

## Clean-audit goals

**Sink.** A relay stage that may set `accepted` can carry `sink: { topic: <topic> }` (the topic must
be defined, `all` is not one; a `{topic}` placeholder is filled from the preset's params, and the
name is trimmed and lowercased). When the stage is `done`, or `skipped` (a person may have filed the
items in a debrief), the hub adds every item **filed in the goal** (`accepted` with a `link`, its
latest `accepted` disposition recorded in this goal) to the **clean-audit goal** of the item's
target repo (below) and the topic, one step per item. A sink never fails the stage: when its topic was deleted in
the meantime nothing of it is written, the stage gets the note `sink failed: <reason>` and the hub
emits `goal.sink_failed`.

**Clean-audit goal.** One goal per `(repo, topic)` (repos compare as exact strings, as lineages do),
opened by the hub on first use: title `Clean audits: <topic> on <repo name>`, tagged with the topic,
owned by the owner of the goal whose sink opened it, `in_progress` with an approved plan v1 without
steps. Its steps are never completed into a goal `done` (the goal stands until a person drops it)
and it refuses plans (`mesh goal plan` answers 409 `<G> is a clean-audit goal; its steps come from
audits`). `mesh show <G>` adds the line
`clean audits: <topic> on <repo name> · open S1 <a> · S2 <b> · S3 <c> · S4 <d> · done <n> · dropped <m>`.

**Target repo.** A review item may carry `repo`: the repo the finding is about, when it is not the
repo the audit ran in (an auditor run from one repo that checks the pipelines of others). It is
stored on the item row and is never part of the key or the fingerprint. The item's **target repo** is
its `repo` when set, else the lineage repo; its clean-audit goal and its finding step's `repo` follow
the target repo, so the step starts in the checkout where the fix lands. A record without `repo`
leaves the row's as it is (a repo set by `mesh items retarget` survives). A record that lists one
fingerprint for two repos (absent counts as the lineage repo) is refused with 422 `item <fp> is
listed for more than one repo (<r1>, <r2>, …); put the repo in its key`: an auditor that checks
several repos keeps the repo inside its keys too (`path` or `symbol`). `mesh items` shows the target
repo after the path (`<path> → <repo>`) when it is not the lineage repo.

**Finding step.** An `implement` step in the item's target repo with a worktree (`mesh run --step` makes
its branch), id `f-` and 16 characters of the lowercase base32 SHA-256 of `<lineage>|<fp>`, title
`[<severity>] <item title>` (cut to 200 characters), and a brief built from the item: rule, path,
symbol, evidence, proposal, link, the reasons of its dispositions, and the last line `When the fix
lands, the next audit of <lineage> resolves this finding; do not edit the tracking row.` (cut to 8000
characters, keeping that line). Finishing a finding step records nothing on the item: the next audit
decides (resolved, or raised again).

**Item → step.** A filed item already covered by a step: a `done` or `dropped` step is reopened
only when the item was filed again after the step closed (its latest `accepted` disposition is newer
than the step's last change), with `step.reopened`, reason `refiled`, a new fix cycle, and title,
severity and brief rebuilt from the item (so a new link shows); its dependants are not reopened. A
backfill or a second filer round over an item nobody filed again leaves it as it is. A `ready` or
`blocked` step gets the title, severity and brief rebuilt from the item; a held, parked or failed one
gets a note. Later
changes of the item follow it:

| Item | Ready or blocked finding step | Held, parked or failed finding step |
|---|---|---|
| resolved by a complete audit | `done`, summary `resolved by <audit step>` | note |
| dismissed or deferred | `dropped`, summary `<disposition> by <decider>: <reason>` | note |
| a debrief's `accepted` reverted (no longer filed) | `dropped`, summary `reverted by <user>` | note |
| a debrief's dismissal or deferral reverted (filed again) | a `dropped` step is reopened (reason `reverted`) | — |
| raised again | a `done` step gets the note `raised again by <audit step>` | — |

Steps closed or dropped this way unblock their dependants. These rows act on the item's finding
steps in every clean-audit goal; the revert that reopens acts only on the item's home step (the step
in the clean-audit goal of its target repo).

**Moves.** A finding step whose item's target repo changed is moved to the clean-audit goal of the
new target: by the record whose item now carries another `repo` (the fold), by a sink that meets the
item's open step in another goal, or by `mesh items retarget`. The step keeps its local id; the old
step becomes `dropped` with `movedTo` and the summary `moved to <new id>` (event `step.dropped`,
reason `moved`), its dependants are unblocked with the note `dep <old id> moved to <new id>`, and the
new one gets the note `moved from <old id>` (`moved back from <old id>` when an earlier moved-away
step comes back; a `done` or `dropped` step there is reopened with a new fix cycle, event
`step.reopened` reason `moved`). Its deps are the item's `requires` within the new goal. Only an
open step (`ready` or `blocked`) moves: a held, parked or failed one stays where it is with a note
(`retarget to <repo>: release the step, then run the retarget again`, or from a sink `filed for repo
<repo>; move it with: mesh items retarget <lineage> <fp> --repo <repo>`), and nothing is opened for
the item until it is released and moved, so an item has at most one open finding step per topic.
Moved-away steps are left out of every lookup and of the `mesh show` counts. The goal a step left
stays as it is (a person may `mesh goal drop` it).

**`mesh items retarget`.** `mesh items retarget <lineage> (<fp>… | --all) (--repo <r> |
--from-key-path) [--dry-run]` sets the target repo of existing items (for items no audit raises
again) and moves their open finding steps: `--repo` sets one repo, `--from-key-path` takes each
item's key `path` when it looks like a repo name (no `/`, not ending in a file extension; other items
are left out with a note). It prints `retargeted <n> items; moved <m> steps; held <h>`, then each
move, held step and note. Run it with `--dry-run` first. An admin, the owner of the lineage's newest
goal, or the owner of a clean-audit goal that holds a live finding step of the lineage (not one
moved away) may run it.

**`mesh items resolve`** (RL-40, feature `items-resolve`). `mesh items resolve <lineage | review step
id> <fp> --evidence "<text>" [--json]`, or `mesh items resolve <finding step id> --evidence "<text>"`
(the fp is the finding step's own), resolves one item fixed outside an audit (a commit, a closed
backlog row) without waiting for the next complete audit: the item becomes `resolved` with a history
entry of kind `resolve` (`by`, `evidence`), its ready or blocked finding steps close `done` with the
summary `resolved by <you>: <evidence>`, and its held or failed ones get that text as a note. A
`resolve` entry's `goal`, `step` and `round` are those of the record that last raised the item, not
the resolver's (the resolver is `by`). The evidence is required (1-500 characters). It prints
`resolved <fp> "<title>"; closed <n> finding steps; noted <m> held steps`, or `already resolved`
(nothing written). A `dismissed` or `deferred` item is refused (409 `<fp> is <state>; nothing to
resolve`): it is a decision, not a fix. A finding step that was moved away is refused with the step
it moved to. The same people as for `mesh items retarget` may run it (`POST /v1/items/resolve`). A
later audit that still raises the finding marks it `regression` and opens it again; a later complete
audit that no longer raises it leaves it as it is (no second `resolved` entry, not counted in the
fold). `mesh items <finding step id>` lists only that step's item (with `--json`, the same reply with
`items` holding that one item).

**`mesh items reopen`** (RL-41, feature `items-reopen`). `mesh items reopen <lineage | review step id>
<fp> --reason "<text>" [--json]`, or `mesh items reopen <finding step id> --reason "<text>"`, undoes the
newest resolve of an item: the item goes back to the state it had before that resolve, each finding
step the resolve closed goes back to its state before (`ready` or `blocked`, its fix cycle kept, the
note `reopened by <you>: <reason>`), and its goal is settled (a ready step that waits on a restored
step goes back to `blocked`; a held one gets the same note). A step changed since the resolve (dropped,
moved, taken up again) is left as it is and listed as skipped. The history entry is of kind `reopen`
(`by`, `decider`, `reason`). It is refused (409 `<fp> has no resolve to undo`) when the item is not
`resolved` or its newest state-changing entry is not a `resolve` (a fold resolve, a later regression
or decision); a repeat or a retarget does not end the undo, and there is no time limit. The reason is
required (1-500 characters). It prints `reopened <fp> "<title>" to <state>; reopened <n> finding steps;
skipped <m>`. The same people as for `mesh items resolve` may run it (`POST /v1/items/reopen`), and only
a person: a headless run is refused (403 `reopen is a person's act`).

**Who decided a resolve** (RL-41). A `resolve` entry records `decider` and `closed` (each finding step
it closed and its state before, which a reopen restores). Inside a headless run (`$MESH_STEP` and
`$MESH_RUN` both set) `mesh items resolve` and `mesh items reopen` send the run's step and agent (from
`run.json`); the hub checks the caller holds the step and, for a headless step, records the run's agent
as decider (`{kind: "agent", key, hash}`), refuses a run with no agent (400) and refuses while that agent
is suspended (409 `decider <key> is suspended`, `mesh decider suspend`). Any other call is decided by
the person. `mesh --version` lists the CLI's own features in a `features:` line before the version
line, `items-reopen` among them.

**Severity order.** Ready lists (`mesh next`, `mesh_next`, the TUI) keep their order, except that
within each goal its finding steps are sorted by severity (`S1` first, then their previous order) in
the positions they hold. Steps offered to your machine still come first.

**`requires`.** An `accepted` disposition (in a record or with `mesh_dispose`) may carry `requires`:
the fingerprints (1-20) of the findings this fix cannot land before. Any other disposition with
`requires` is refused with 422 `requires is only for accepted`. When the finding step is created or
reopened, each fingerprint becomes a dep on the finding step of the same lineage, else on the only
finding step of the goal with that fingerprint; otherwise it is left out with a note (`requires
<fp>: not in this goal`, `… : ambiguous`, `… : cycle`). A `requires` is never refused for what it
names.

**Backfill.** `mesh items sink <lineage> --topic <t> [--min-severity S2] [--dry-run]` adds a
lineage's filed items (at or above `--min-severity`) to the clean-audit goals of their target repos,
without deps (an admin, the owner of the lineage's newest goal, or of a clean-audit goal of the topic
for the lineage repo or one of the target repos). With two or more target repos it prints one line
per goal, each ending ` (<repo name>)`. A second call adds nothing, and it never reopens or
re-creates a step a person finished unless the item was filed again after that.

**`mesh goal drop`.** `mesh goal drop <G> [--reason "…"]` ends any goal: its owner, an approver or
an admin; refused (409) while a step is `claimed` or `paused`. Its `ready`, `blocked` and `parked`
steps are dropped (offers withdrawn), event `goal.dropped` with reason `person`. A pulse's goal can
be dropped this way (its slot keeps its outcome), and a calibration goal (its dismissals are
released). After a clean-audit goal is dropped, the next sink opens a new one.

## Pulse health

Two read-only routes (0.1.31, scope `goals:read`; a service reads with its own token, and
`X-Mesh-On-Behalf-Of` is refused with 400) give a dashboard what it needs in one call each.
`/healthz` lists `pulse-runs` and `health` in `features`. Not to be confused with `GET /health`, the
public liveness probe.

**Run cards.** `GET /v1/pulses/:id/runs` returns one card per slot of the pulse, newest first
(`limit` 1-100, default 20; `cursor` the `next` of the previous page, a position that stays valid
with another `trial`). A card has the slot as stored (`state`, `reason`, `running`, `until`, `tries`,
marks `manual`, `trial`, `catchUp`, `queued`, and `superseded`, the goals its fire dropped),
`startWaitMs` (from the due time, or from the fire time of a manual, catch-up or queued slot, to the
run's start) and, when the slot made a goal:
- `stages`: each step in goal order with `mode`, `state`, `holder`, `agent`, `rounds`, `outcome`,
  `commit` (of its newest round, from 0.1.32),
  `runs`, `durationMs`, `turns`, `costUsd`, `exit`, and its times (below);
- `totals`: runs, duration, turns and cost over the stages;
- `fold`: the sums of each step's newest folded round (a retried raising round counts once);
- `items`: the distinct items the goal's raising records listed (`raised`, new and repeated alike) and
  how many are in each state now;
- `dispositions`: the decisions recorded in the goal by disposition, `byPeople`, and `reverted`.
  Every recorded decision counts, also one reverted later, and a decision can be about an item an
  earlier goal raised, so these need not match `items`;
- `reports`: the ids of the goal's `report` artifacts;
- `sinks`: the clean-audit goals (not dropped) that hold a live finding step for an item filed in
  this goal, with the number of such steps; an item filed here and reverted, or filed again in a later
  goal, is not listed;
- `delta`: for a done goal, the change against the previous done run of the same kind (trial or
  not, among the next 50 slots): `durationMs`, `turns`, `costUsd` (when both have one), `raised`,
  `new`, `regression`.

**Stage times.** `readyAt` is when a step could first start: the latest first end of its deps (the
first `done` round; for a `skipped` or `dropped` dep its last change, which a replan moves), or for a
step without deps the approval of the plan that added it. `startedAt` is its first round's start
(or the claim while it has no rounds). `waitMs` = `startedAt − readyAt`, the first cycle's wait. A
step that is open again after a later cycle (reopened, waiting for a reopened dep, or behind a dep
done again) has `cycleReadyAt`, the latest of those ends, when it is later than `readyAt`; a step held
through a rejected or parked round also gets it, at that round's end, although it did not wait.
`waitingMs` is how long a `ready` step has been waiting now.

**Scorecard.** `GET /v1/health` (`days` 1-90, default 7; the window is `[now − days, now]`; `repo`
the repo the pulse runs in; `topic`) returns one entry per pulse and a `total`:
- `slots`: of the scheduled slots in the window, `due`, `fired`, `skipped`, `abandoned`, `queued`
  (states now), `missed` by reason, and `started` (whatever their state now); `manual` counts manual
  fires;
- `lastSlot`, and `blockedBy`: with `overlap` `skip`, `queue` or `supersede`, the goal and step that would make a slot fired
  now be skipped, as the fire itself would decide (a goal the fire would retire or abandon does not
  block, nor does a trial goal), with its age;
- `runs`: the runs that finished in the window, with duration, turns, cost and the waste parts
  (`failed`, `overBudget`, `denials`, `allDismissed`, counted as `GET /v1/runs` computes them);
- `goals`: the goals of the window's slots, by state now;
- `accepted`: items accepted now whose latest acceptance was recorded in the pulse's goals in the
  window (an item accepted by a debrief and linked by a filer counts once); `costPerAcceptedUsd` =
  runs' cost / `accepted`, both by time in the window, absent at 0. It is the only ratio the hub
  computes; it has no composite score;
- `debriefs`: open debriefs of open goals and the oldest wait; from 0.1.37 also `overdue` (those
  past their SLA) and `breaches`, one per overdue debrief: `goal`, `step`, `assignee`, `owner` (the
  escalation user), `slaMs`, `since`, `breachedAt` (`since + slaMs`), `escalated` and
  `autoAccepted` (its auto-accepts in its current round). Health counts a trial goal's debrief with
  `trial=include`, although the hub raises nothing for it;
- `findings`: the items of the pulse's lineages by severity, `open` (open or confirmed) and
  `accepted`;
- `decisions`: the item decisions (disposition history entries; one reverted later still counts) in
  the pulse's goals in the window, `total` and `byPeople` (a person's debrief or stage record);
  `humanDecisionShare` = `byPeople / total` (4 decimals), absent at 0 decisions. It counts decisions,
  not their weight. A share of 0 is a warning that no person decided anything, not a goal;
- the `total` sums the pulses (its `humanDecisionShare` from the summed parts), counts each item of a
  shared lineage once, and adds `calibrations` (open calibration goals) and `spotChecks` (`open`
  samples without a verdict in open spot-check goals, `oldestMs` since the oldest was sampled,
  `decided` and `disagreed` verdicts in the window; zeros when spot checks are off), whatever the
  filters say.

**Trial.** `trial=exclude` (default), `include`, and for run cards `only`, choose the slots and goals
that count. Item states, `items`, `sinks` and `findings` are about lineages, which trial runs share:
they include what trial runs did to the items.

**Cost.** A health call reads every raising record and the items and history of each lineage it
names; it is meant for a page load, not a poll every few seconds.

### Findings roll-up

From 0.1.38 (`/healthz` feature `findings-rollup`), `GET /v1/findings/rollup` gives one row per
preset and repo: how many items are open and accepted now, by severity, over the audits that ran in
a window, with the newest report. Scope `goals:read`, read-only, no paging (one row per preset and
repo audited in the window); a service reads with its own token (`x-mesh-on-behalf-of` is refused).

- **Which lineages.** The window is `[now − days, now]` (`days` 1-365, default 30). A lineage is in
  the table when a raising review record of it was submitted in the window, in a goal that exists and
  is not a calibration or spot-check goal (those raise no findings), and not a trial goal unless
  `trial=include`. Any goal counts, not only pulse goals. An audit that stopped running drops off
  once its last record leaves the window.
- **Which row.** An item counts under the preset of its lineage and its **target repo**: its `repo`
  when the auditor or `mesh items retarget` set one, else the lineage repo. Each audited repo also has
  its row, with zeros when nothing is open or accepted. Several agents of one preset and repo add up
  in one row; `lineages` says how many lineages fed it.
- **Counts.** `open` = items in state `open` or `confirmed` now, `accepted` = items in state
  `accepted` now (with or without a link), each `{S1, S2, S3, S4}`. Dismissed, deferred and resolved
  items are not counted. The counts are current states: the window picks the lineages, not the item
  changes. Like `findings` in health, they include what trial runs did to a lineage's items.
- **The rest of a row** comes from the row's own audits (the lineages whose repo is the row's repo),
  or from the audits that retargeted items to it when it has none: `lastRaisedAt` (the newest record),
  `pulse` (the pulse of the newest record made by a pulse that still exists), `kind` (the `kind:` the
  preset of the newest record declares) and `latestReport` (`{ref, at, goal, step, round, title?,
  pruned?}`, the newest `report` artifact of the steps of those records; its content is at `GET
  /v1/artifacts/<ref>`).
- **Filters.** `repo` and `preset` (exact) pick rows; they never change a row's counts. `repo` is the
  row's repo, not a pulse's `params.repo`.
- **Kind.** A preset may declare a top-level `kind:` (lower-case letters, digits and dashes, up to 40,
  e.g. `kind: code-audit`); the hub keeps it in the preset text and never interprets it. `mesh pulse
  add` refuses a preset file with another value, and the hub answers 422 to a pulse or ingest that
  sends one.
- **Cost of a call.** It reads the window's raising records (one scan of the record table), the
  items of their lineages and the metadata of their steps' artifacts, in a fixed number of queries;
  it is meant for a page load, not a poll every few seconds.

## Debrief SLA

From 0.1.37 (`/healthz` feature `debrief-sla`) a debrief step may have an SLA: `sla: 48h` (1h to
30d) on the step, or a preset-level block that applies to every debrief step that sets none itself:

```yaml
debrief:
  sla: 48h
  auto_accept: [S3, S4]
steps:
  - ...
```

**Waiting since.** A debrief waits from when it could start in its current cycle (its run-card
`cycleReadyAt`, else `readyAt`), whether or not someone holds it. Past the SLA it is **breached**,
past twice the SLA **escalated**. The hub then:
- raises an attention item (`GET /v1/attention`, kind `debrief_overdue`, at the due time) for the
  debrief's assignee once breached, and for the pulse's owner (the goal owner when the goal has no
  pulse) once escalated;
- emits `debrief.overdue` once per cycle and level (`to: "assignee"`, then `to: "owner"` when that is
  another person). A reopened debrief starts a new cycle.

Trial goals never raise SLA events, attention items or auto-accepts.

**Auto-accept.** With `auto_accept` (S3 and S4 only: S1 and S2 always wait for a person; it needs
`sla`, `accepted` in `may_set` and `confirmed` in `consumes`), when the SLA passes while the debrief
is `ready` (nobody holds it), the hub accepts each debrief item that is `confirmed`, at a listed
severity, whose latest decision is an agent's `confirmed` (a validator's). The decision is recorded
like any other: `decider` `{kind: "agent", key: "mesh/debrief-sla"}` (a rule of the hub, never a
person), `via: "auto-accept"`, the reason `accepted after the debrief SLA (<sla>): confirmed by
<validator key> at <severity>`, a note on the debrief, `item.disposed` and one
`debrief.auto_accepted`. It sets no link: the hub cannot open a tracker entry, so the item is
accepted but not filed; a later filer stage that consumes `accepted` files it. The debrief stays
open (its person closes it, or `supersede` drops its goal at the next slot).

The debrief's view lists auto-accepts with its own decisions, and they revert the same way
(`POST /v1/steps/:id/dispositions/revert` by the assignee, the goal owner or an admin). An item
whose auto-accept was reverted is never auto-accepted again by that debrief. In the session the
person may also overrule an auto-accept directly (`mesh_dispose` with another decision), and a
closing record that lists the same decision counts it under `already`. Health `accepted` and
`costPerAcceptedUsd` count auto-accepted items like any other acceptance; the decider tells them
apart.

## Overrule, caps, suspension and skipped stages

A stage placed in front of the person's review (an agent that decides some items for you, the review gets the rest) is bounded, can be overruled, can be switched off and never blocks the review.

**Overruling a stage decision** (0.1.48, feature `stage-overrule`). `POST /v1/steps/:id/dispositions/overrule` on the stage that decided (`{fingerprint, disposition?, reason, until?, requires?}`) changes an agent's stage decision; without `disposition` it reverts the item to the state before the stage decided it (not to `open`: pick `confirmed`). The goal's owner, the assignee of a review of the goal, or an admin overrules, also through a client with `goals:decide` acting for them. The hub records a `disposition` entry with `via: "overrule"`, the person as decider and `overrules` (the agent's key, hash, decision, round and time), and emits `item.overruled`. From then on no agent's stage disposition changes or re-records the item while it keeps the overrule's state, in any goal (the stage's record lists it in `ignored` with `overruled by <user>`; a filer that only adds a link to an item overruled to `accepted` still files it), and `auto_accept` never takes it. The overrule reopens no step: an item set back to `confirmed` waits in the open review, or for the next run. A decision that changed since (`409 overrule-stale`) is no longer overrulable, and an overrule has no undo. `GET /v1/steps/:id/stage-decisions` lists a stage's decisions with `overrulable` and `overruledBy`.

**Stage caps** (0.1.48, feature `stage-caps`). On a consuming stage that is not a debrief, `may_decide: [S3, S4]` names the severities it may decide and `max_defer_days: 14` the longest deferral (needs `deferred` in `may_set`). A record that breaks either is refused with 422 and one problem per disposition, as every stage check: the run corrects its record. The review and the overrule are not capped. From 0.1.71 (feature `stage-caps-s2`) S1 always waits for a person on a stage with `may_decide`: an agent decider may not decide an S1 item even when the list holds S1 (422), and `may_decide` with S1 on a headless step is a plan problem. S2 is decided as any other severity in the list.

**Suspending a decider** (0.1.48, feature `decider-suspend`). `POST /v1/deciders/suspend` (`{key, hash?, reason}`, any member) takes decision rights from an agent key, or from one hash of it; `POST /v1/deciders/lift` gives them back (the person who suspended, an approver or an admin); `GET /v1/deciders` lists the suspensions and the rule; `mesh decider list|suspend|lift` does the same from the CLI. A suspended agent's stage record is stored and applies nothing: each disposition is in `ignored` with `decider <key> is suspended`, `review.recorded` has `suspended: true`, and the review gets every item. The hub also suspends an agent hash by itself when people overrule at least `share` of its stage decisions in the last `window`, from `min_decisions` decisions (`decider_suspend` in `mesh-hub.yaml`, defaults 0.2, 14 days and 10, see [install](install.md)); trial goals do not count, and only an approver or an admin lifts such a suspension.

**Deciding another goal's review** (RL-34, feature `stage-decide-remote`). A headless step whose plan names a debrief step of another goal with `decides_for: G12.review` (a preset writes `decides_for: "{review_step}"`) decides open items of that review as its agent: `POST /v1/steps/:id/stage-decisions` on the held step (`{review, dispositions: [{fingerprint, disposition, reason, until?, requires?}]}`), the MCP tool `mesh_decide` (a registered profile allows `mcp__mesh__mesh_decide`) or `mesh decide <review-step> <fp> accepted|deferred|dismissed --reason <text> [--until YYYY-MM-DD] [--step <step>]` (a profile allows `checks: [mesh decide *]`). The step needs `mode: headless` and `may_set` (only `accepted`, `deferred`, `dismissed`), takes no `consumes`, and may carry the stage caps `may_decide` and `max_defer_days`. The hub allows it only for the step's holder, only for the review its plan names, and only when the step's goal is owned by the review goal's owner or by the review's assignee (`403 not-holder`, `not-named`, `not-reviewer`; `404 no-review`; `409 not-held`, `not-a-review`, `decider-suspended`). Each decision is a stage decision of the run's agent (`via: "stage"`, recorded in the deciding step's goal and round; `item.disposed` adds `review`), checked as a stage's record is (`may_set`, `until`, the item open in the review, the caps), and all of a call is refused (`422 stage-decide-invalid`, one problem per decision) when one fails, also `decided by <user>` once a person decided the item in either goal or overruled it. The overrule, the stage-decisions list and suspension work on the deciding step as on a stage; the owner of either goal, an assignee of a review of either goal, or an admin overrules.

**A stage that fails or does not start** (0.1.48, feature `stage-skip-on-fail`). A headless stage with `skip_on_fail: true` that fails (a crash, a budget stop, `mesh_done` with `fail`) or parks becomes `skipped` (`step.skipped` with reason `failed` or `parked`; the failed or parked round and its event stay), and the steps after it go on as after a done step: the review lists every item the stage did not decide. With `start_within: 4h` a stage still `ready` (no machine took it) or `paused` that long is `skipped` too (reasons `not_started` and `stalled`); a stop-run of a `skip_on_fail` stage is final and cannot be resumed, while a person's park stays `parked` (the person chose to hold the relay). A stage that crashed after it submitted its record keeps what it applied: those items stay decided and overrulable; during a fleet pause no machine takes an offer, so a stage with `start_within` is skipped when the pause outlasts the window, which is safe because the person's review gets the items.

## Efficiency

From 0.1.36 the hub keeps how long each session spent in each state while it held a step, and
three read-only routes (scope `goals:read`; a service reads with its own token, and
`X-Mesh-On-Behalf-Of` is refused with 400) turn that and the step's rounds into an efficiency view.
`/healthz` lists `efficiency` in `features`. The hub keeps raw parts; it computes no score.

**State time.** The daemon counts milliseconds per state for every session that holds a step:
`workingMs` (the active time), `needsYouMs` (the agent waits for a person: a permission prompt, a
question, a dialog, input), `idleMs` (a turn ended and nobody prompted) and `stalledMs` (idle beyond
the stall rule; a running headless run's session is never stalled). Time is cut at each UTC midnight,
and the daemon sends the absolute totals per session, step and day with its sync; the hub keeps the
newest report, so a retried or replayed sync never counts twice. A session's time while it holds no
step stays on the machine. When the hub says a session no longer holds its step (another session took
it over, or a person dropped it), the session stops counting for that step at the next sync.

**Absent, not zero.** A step that no session reported state time for (an older daemon, or a step held
only before the upgrade) has no `stateTime`; a step that did has it, possibly with zeros.
`stateTimeSteps` says how many steps of a goal or roll-up contributed.

**Card.** `GET /v1/goals/:id/efficiency` returns, for the goal and each step (all time): `stateTime`
and one row per session (`sessions`: user, machine id, `asOf`), `turns` (prompts, from hooks),
`rounds`, `fails`, `parks`, `commits`, `takeOvers`, `fixCycles` (every reopen starts one), `done`,
`firstTryPass` (done, no fix cycle, no failed round), `startedAt`, `endAt`, `wallMs`, the newest
`commit`, and the headless run totals `runs`, `runDurationMs`, `runTurns` (agentic turns, a different
unit from `turns`), `costUsd`. Goal `wallMs` runs from the goal's creation to its last step's end (or
now).

**Window.** `GET /v1/efficiency` sums the same figures inside a window, per goal, per repo and in
total (`steps=1` adds per-step rows). `days` (1-90, default 7) means whole UTC days up to now, unlike
`GET /v1/health`'s `[now − days, now]`; or `since` and `until` (exclusive; milliseconds or ISO time,
at most 90 days). A day's time counts in proportion to the part of that day (up to when it was
reported) inside the window, so windows that start and end at UTC midnights are exact. Rounds count by
when they finished; turns, reopens and take-overs by their events. `repo` filters by the step's repo,
`trial=exclude` (default) or `include` by the goal.

**Stuck.** `GET /v1/stuck` lists sessions in `needs_you` for longer than `needsYouMs` (default 30
min), per session because one prompt on one machine waits for one person, with `lastSeenAt` (a machine
that stopped syncing keeps a growing `forMs`); and claimed steps with at least `turns` (default 40)
turns since their newest round with a commit, per step because turns add up across a step's sessions
and commits are recorded on its rounds. `repos` counts both per repo. Sessions of older daemons, or
already waiting at the upgrade, are counted in `unmeasured`.

**Caveats.** Turns, reopens and take-overs come from events, which the hub prunes after
`events_retention_days`. A daemon that was stopped counts its downtime as the state each session had;
a working session the daemon only later presumes ended can add up to six hours of `workingMs`. A
session left on a step it no longer holds keeps counting until the next sync tells its daemon. A
window call reads every step, state time row and event of the window; it is meant for a page load, not
a poll every few seconds.

## Agent statistics

`GET /v1/agents/:key/stats?days=30` (scope `goals:read`; the key `<repo>/<name>` with `/` encoded as
`%2F`; `days` 1-365, default 30) sums, per agent hash, everything since `now − days`: the window is
read from round `finishedAt`, review record `at` and disposition `at` (events are not used). The web
Roster shows the same numbers per group (**Stats**).

**Trial goals** (0.1.30). By default the statistics leave out the work of trial goals: runs (a run
belongs to its step's goal), review records (`record.goal`), dispositions (the goal of the step that
recorded them, whatever goal first raised the item) and reinstatements (the goal of the agent's
dismissal, not of the person's later decision). `?trial=include` counts them in the windowed counts.
`uncalibrated`, `calibrating` and `calibrated` (no window) never count trial dismissals, under both
values, because calibration never does; `lastAt` follows the included activity. A hash used only in
trial goals is not shown by default.

| Field | Meaning |
|---|---|
| `runs`, `failures` | rounds of headless steps whose telemetry names the key and hash; those that failed |
| `meanCostUsd`, `meanDurationMs` | mean cost (runs that report one) and duration of those runs; `null` without any |
| `raised` | distinct fingerprints of the agent's raising records |
| `new`, `regressions`, `carried` | the folds of those records |
| `undeclaredRules` | keys outside the agent's declared rules in those records |
| `accepted` | items it raised that were accepted (once per goal and item; reverts excluded) |
| `dismissedByAgents`, `dismissedByPeople` | its counted dismissals, by who dismissed |
| `reinstated` | its own dismissals that a person then decided otherwise |
| `uncalibrated`, `calibrating`, `calibrated` | all its counted dismissals (no window) by calibration status |
| `calibration` | the open calibration goal, if any |
| `lastAt` | its newest activity in the window (else its newest dismissal, else its calibration goal) |

Hashes with nothing to show are left out; the newest activity comes first. Goals are team-visible,
so the statistics count every goal.

## Changes and before/after

Every run carries the hash of its agent definition and of its permission profile, and every goal
made from a preset keeps the preset text. Two read-only routes (0.1.34, scope `goals:read`, not
for a service acting for a person) turn that into change markers and a before/after view. Both are
meant for a page load, not a poll every few seconds: they read every step and goal.

**`GET /v1/changes`** lists one entry per `(kind, key, hash)`, newest first:

- `kind` `agent` (key: the agent key, `<repo>/<name>`), `profile` (key: the profile name) or
  `preset` (key: the preset name; hash: the SHA-256 of its text).
- A hash is **sighted** by a run (a round with telemetry: agent and profile), a goal (its preset, at
  its creation) or a registration event: `profile.saved`, `pulse.created`, `pulse.updated` (with
  `sha256`, from 0.1.34), and `catalog.pushed` (the first push of a catalog definition; an
  unchanged re-push is not a sighting). Repo agent files machines report are sighted by their first
  run.
- `firstSeen` is the earliest sighting; `source` (`event`, `goal`, `run`) and the refs (`goal`,
  `step`, `round`, `runId`, `pulse`) say which; `event` is the introducing event (`id`, `seq`,
  `type`, `at`, `user`): the registration event itself, the goal's `goal.created` or the run's
  `run.finished`.
- `previous` is the hash of the same key first seen just before; `sightings` counts the entry's
  sightings over all time.
- `repo` counts only runs and goals of that repo (registration events have no repo and drop out);
  `trial=exclude` (default) leaves out trial goals; `since`/`until` select by `firstSeen` (no
  default); `kind`, `agent`, `profile`, `preset` filter; `limit` (1-500, default 100) and `cursor`
  page.
- **Retention:** events older than the hub's event retention are gone, and so are their sightings
  and `event` links. Runs and goals are kept, so every hash a run or goal used stays listed; an entry
  whose introducing event was pruned has no `event`.
- A hash that changes and later changes back is listed once, at its first sighting.

**`GET /v1/agents/:key/compare?from=<hash>&to=<hash>`** shows two hashes of one agent key side by
side, each with:

- `runs`: `count`, `durationMs`, `turns`, `costUsd` (absent when no run has a cost), `costRuns` (the
  runs that have one), `failed`, `overBudget`, `denials` and `allDismissed`: the sums and counts of
  the rows `GET /v1/runs?agent=<key>` returns for that hash under the same `since`, `until`, `repo`
  and `trial`;
- `items`: `raised`, `new`, `regressions`, `carried`, `accepted`, `dismissedByAgents`,
  `dismissedByPeople`, defined as in [agent statistics](#agent-statistics); with `since = now −
  days` and no `until` or `repo` they equal the stats route's numbers;
- `firstAt`, `lastAt`: the first and last run's `finishedAt`.

There is **no score** and no significance test: the counts are there so that small samples are
visible, and a reader divides and judges. Without `since`, the route reads the key's whole history.

## Offers and accept policy

**Offer.** Someone hands a ready step to a machine, or to a session on it: `mesh assign G7.api --to build-box` or `--to build-box/perf`. An offer is an overlay on a `ready` step: `offered`, then `accepted`, `declined`, `expired` or `withdrawn`. The step keeps its last offer (the goal page and `mesh show` show it). A goal is assigned through its ready steps (in a new goal: its design step).

- **Who.** Any member may offer a ready step that is not a gate. The target machine accepts it (a claim from that machine is an accept). The target machine's owner, or a user its accept policy names, may decline. The offerer or an admin may withdraw.
- **Claim guard.** While a step is offered, only the target machine can take it; the offerer may still claim it from elsewhere, which withdraws the offer. Other claims are refused. Ready-step lists (`mesh next`, `mesh_next`) leave out steps offered to other machines and list those offered to this one first.
- **Expiry.** An offer not accepted within `thresholds.offer_expiry` (hub configuration, default 30 minutes) expires; the step is ready for anyone again and the offerer sees it under attention.
- **Stick.** `mesh assign <G> --stick` also offers every later ready step of the goal to the same target, until `mesh withdraw <G>`.
- **Headless on your own machine** (0.1.40). `POST /v1/steps/:id/assign` with `mode: "headless"` and a `profile` runs a step that does not declare headless as a fresh `claude -p` run under that profile, on one of your own machines only (not into a session, not with a stick). A headless offer is never accepted into a session: the machine's daemon starts it when the offer is auto-accepted. Run cards, efficiency rows and calibration keep the step's declared mode, so such a run shows as interactive there.
- **For a person.** A service with the scope `steps:assign` may assign and suggest for a person, on that person's own machines and sessions only; the offer records the service as `via`. See [auth](auth.md).
- **Privacy.** The target of an offer, including a named session, is visible to everyone who can see the step, even a session the team cannot otherwise see (share level `me`). The offerer chose to name it.
- **Report back.** The offering session (MCP `mesh_assign` sends it; the CLI sends none) gets a message when the offer is accepted, declined or expires, and later when the step is done, fails, or its holder asks a question (the offerer may answer it). Releasing, reopening, replanning or taking over an accepted step drops the offer, so later holders' work is not reported.

**Accept policy.** Whose offers a machine takes automatically, decided by the hub when the offer is made: rules `self` (your own offers), `user:<id>`, `machine:<nickname or id>` (offers made from that machine; a nickname means one of your own machines), or `off`. The machine policy is `accept` in `daemon.json` (default `["self"]`), synced to the hub; a session may override it (`mesh session accept <session> --from user:bob`, `--off`, `--clear`). A machine whose daemon never reported a policy gets manual offers only.

**Assignments.** What the daemon does with an offer (`assignments` in `daemon.json`): `deliver` accepts an automatic offer for an idle session in the repo (the one with the most goal-topic labels) and sends it the brief, else lists the offer for you (`mesh offers`, the TUI's `o`, the web's **Mine** page) and notifies you; `launch` starts a session when none is idle; `off` declines every offer. Under `launch`, `maxSessions` in `daemon.json` (`mesh setup --max-sessions <n>|off`; absent = no limit) caps it: no session is started while that many are live on the machine (every non-ended session, plus sessions just launched for an offer that have not shown up yet, for up to two minutes); the offer is listed for you instead. It gates only the daemon's own launch for an offer, not `mesh run`, `mesh accept --launch` or a `claude` you start by hand.

**Suggest.** `mesh assign <goal|step> --suggest` (and the web's **Assign** button) ranks machines for an offer, each with a one-line reason. The subject is the step's repo (for a goal: the repos of the steps an assign would offer now, else its primary repo) and the goal's topics; the wanted labels are those topics and the repo names. Candidates are your machines, online or not; `--team` adds everyone's. A machine without the repo (neither in its repo inventory nor in a session you can see) is left out unless `--any`. The order is a strict key, earlier keys win: the accept policy takes your offer automatically; has the repo; wanted labels on its best idle session; wanted labels on the machine; online; number of idle sessions in the repo; last seen; machine id. Session facts (idle sessions, the best one, its labels) come only from sessions you can see: with `--team`, a teammate's idle session counts only when their machine shares `all`. With `--team` any member learns whether a teammate's machine has a given repo and which of its machine labels match the wanted ones, never its inventory list.
