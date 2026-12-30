# How-to, with examples

Short recipes for the things people do with mesh, each with a worked example. For the ideas behind them see [concepts](concepts.md); for installing, [install](install.md).

The examples use two repos, `payments-api` and `payments-web`, in `~/src`, and two people, alice and bob.

- [1. Start on your own (Solo)](#1-start-on-your-own-solo)
- [2. See and steer your sessions](#2-see-and-steer-your-sessions)
- [3. Join a team hub](#3-join-a-team-hub)
- [4. A goal from design to done](#4-a-goal-from-design-to-done)
- [5. Run the SDD cycle as mesh steps](#5-run-the-sdd-cycle-as-mesh-steps)
- [6. Run the SDD cycle as one unattended programme](#6-run-the-sdd-cycle-as-one-unattended-programme)
- [7. Decide gates, resume parked steps, take over work](#7-decide-gates-resume-parked-steps-take-over-work)
- [8. Work while the hub is down](#8-work-while-the-hub-is-down)
- [9. Export the ledger and ask it questions](#9-export-the-ledger-and-ask-it-questions)
- [10. Write your own plan or template](#10-write-your-own-plan-or-template)
- [11. Run a team hub](#11-run-a-team-hub)
- [12. Troubleshooting](#12-troubleshooting)

---

## 1. Start on your own (Solo)

New to mesh? [Your first hour](first-run.md) walks through this section and a first goal step by step.

```bash
curl -fsSL https://github.com/arielik/mesh-harness/releases/latest/download/install.sh | sh

mesh setup        # hooks + MCP server + the mesh skill
mesh up           # the daemon; it runs a local hub (Solo) until you log in to a team hub
mesh doctor
```

`mesh doctor` should end with:

```
✓ daemon running on 127.0.0.1:31944 (0 live sessions)
✓ Solo: working on the local hub http://127.0.0.1:53111 (log in to a team hub with: mesh login --hub <url>)
```

To keep the daemon running: `mesh up --install`, then run the command it prints (launchd on macOS, systemd on Linux).

## 2. See and steer your sessions

```bash
mesh run payments-api payments-web   # tmux session "mesh": window 0 = the list, one Claude per repo
mesh                                 # the list (also: mesh tui); from any terminal, see below
```

```
mesh 0.1 · alice

    NAME        REPO              STATUS                                          CTX   AGE
NEEDS YOU (1)
› ● —           payments-web      asks: Keep the v1 endpoint for /orders?         59%    2m
WORKING (1)
  ◐ api-fix     payments-api      working · turn 4 · 1m                           32%    1m
IDLE (1)
  ○ —           docs              done: Updated the README                         6%    9m

⏎ jump · N new · s say · a autopilot · L labels · n next step · c settings · / find · ↑↓ j k move · ? keys · q quit
```

Each column has a fixed width; STATUS takes the rest of the line. NAME is the name you gave
the session (`mesh run --session`), REPO its repo or folder, CTX the context the session used on
its last call (input and cache tokens, read from the end of its transcript; `—` until it made
one) as a percent of its context window (0.1.80 and later; yellow from 70 %, red from 85 %). The
window is the `Ctx size` setting (0.1.90 and later; 500k by default), or 1M once the session has gone
past it; `auto` gives the rule of 0.1.80: 200k, or 1M past 200k. Set the window of one model in
`~/.config/mesh/tui.json` (`"ctxWindow": { "claude-opus-4-7": 1000000 }`), which wins over
`Ctx size`, or show tokens with the `ctx` setting. MODEL is the model of the session's last call (`opus-5-6`), so it
follows a `/model` switch after the next answer (within about 30 s). STEP (not shown by default) is the mesh step the session holds,
`—` for a session that holds none. When the terminal is narrow, columns drop from the right; NAME,
STATUS and AGE stay. When the list is taller than the window it scrolls with the cursor; `↑ N more
lines` and `↓ N more lines` say what is out of view. The cursor row is marked `›` and tinted.
The hint line drops the keys that do not fit, never `? keys` and `q quit`.

- **?** shows every key; `?`, `q`, Esc or ← closes it.
- **/** finds: type a part of a session's name, repo, step or label and the list shows only the
  sessions that match (`/ api · 3 of 12` above the columns); ↑↓ move, ⏎ keeps the find, Esc or
  Ctrl+C clears it. With a find kept, Esc or ← clears it.
- **i** moves the cursor to the next thing that waits on you: a session that needs you (the one that
  has waited longest first), then the Needs-you rows in their order, then an unread `✓` session
  (oldest stop first); press it again for the one after, and it wraps around. With nothing waiting
  the status line says `nothing waits on you`.
- **Needs you** is the first part of the list, in two groups. `NEEDS YOU · DECIDE` (0.1.80 and
  later) holds what waits on you that is not a session; `NEEDS YOU · SESSIONS` holds the sessions that
  need you. The same list, outside the terminal UI, is `mesh needs-you` ([status reads](status.md)).
  In `NEEDS YOU · DECIDE`: Plan approvals and gates (`◇`), hub questions (`?`), offers to this machine and your
  debriefs (`→`), the aide's proposals and pending instructions (`◆`), failed, parked or paused steps
  and messages that could not be delivered (`✗`). A session that needs you is never a `NEEDS YOU · DECIDE`
  row (it is under `NEEDS YOU · SESSIONS`), and the header counts each thing once: `needs you (3) ·
  decide (6)`. The cursor goes through `NEEDS YOU · DECIDE` and the sessions as one list (in the band layout too: ↓ from the band
  goes on into the sessions). No key decides on a closed row:
  - **⏎** (or Space) opens the item in place (in the detail layout the panel shows it and says
    `open`): its full text, and the hint line shows only the keys it offers.
  - Inside it, **y** does what it offers: approve plan v2 (the version shown is sent; when a v3 came
    meanwhile it is refused and the item shows v3, nothing approved), pass a gate, resume a failed or
    parked step, accept an offer, confirm an aide proposal (a long one only on its last page: ⏎ shows
    the next page), keep an instruction. **d** declines an offer or rejects a proposal or an
    instruction; on a gate it shows the exact `mesh step reject <step> --reopen … --comment "…"` to
    copy and sends nothing. **s** answers a question (a prompt; the answer goes to the hub as you).
    **v** shows the full text in a pager (a plan: the goal as `mesh show` prints it). Esc, ← or `q`
    close; ↑↓ move on (and close it).
  - Plan approvals, gates, resumes and answers go through the daemon (`/local/act`) as your hub login;
    a hub older than 0.1.80 cannot say the plan version, so the status line says to run
    `mesh goal approve <G>`. A debrief, a paused step or an undelivered message has nothing to
    decide here: it shows the command or the session to go to.
  - **x** (0.1.81 and later) on an opened failed, parked or paused step closes it as overridden, as
    `mesh step close <step> --reason "…"` does: the status line asks for the reason (⏎ sends it, Esc
    cancels, an empty reason sends nothing), and the step becomes skipped; `mesh step resume <step>`
    undoes it. It goes through `/local/act` like the other decisions. A hub without `step-close`
    (older than 0.1.79) is refused and the status line shows the `mesh step close` line to run. The
    hint line shows `x close` only on the items it applies to.
  - **z** on a closed `NEEDS YOU · DECIDE` row snoozes it for an hour, in this TUI only
    (`tui-snooze.json` next to the seen file); the head counts them (`NEEDS YOU · DECIDE (5) · 1
    snoozed`). An item snoozed on the hub (`mesh needs-you snooze`) is not listed at all.
  - **Older items** (0.1.81 and later): items older than the `Needs-you age` setting (7 days by default)
    fold into one last row of the group, `… 12 older · ⏎ shows them`; ⏎ on it shows them for this
    run. They still count: `decide (18)` in the header, `NEEDS YOU · DECIDE (18, 12 older)` on the
    head. The bell and `i` skip them. Only the age counts (a debrief's age is from when its round
    began; a debrief from a hub older than 0.1.81 has no time and never folds).
  - **o** moves the cursor to the first offer. **O** opens the offers and debriefs panel of earlier
    releases (accept, decline, `u` reverts a debrief decision).
- **✓ unread** (0.1.80 and later): an idle session whose turn ended after you last looked at it shows
  `✓` instead of `○`, and the IDLE head counts them (`IDLE (3) · 2 unread`). You have looked at
  a session when you jumped to it from mesh (⏎, `mesh jump`, `mesh jump --next` or `prefix + J`)
  or typed a prompt into it after the stop. **z** marks the selected row read, **Z** every row. The
  times are kept in `tui-seen.json` in the mesh state folder; the first time the list runs, the
  turns that ended before count as read.

- **⏎** jumps to the session's tmux pane. Inside tmux, `prefix + m` brings you back to the list.
  A Claude in a `sudo -i` or `su -` shell reports no pane, because that shell drops `TMUX`; the jump then
  finds the pane from Claude's parent processes. mesh still does not type into such a session (paste, restart).
  A headless run of this machine has no pane: ⏎ opens its read-only watch view (`q` goes back;
  `mesh watch <step>` from a shell, see [watch a headless run](concepts.md#watch-a-headless-run)).
- **`prefix + J`** (or `mesh jump --next` from a shell) goes to the pane of the next session that
  waits on you (permission, question, input), the one that has waited longest first, then the unread
  `✓` sessions (once the list has run and kept its seen file); from that pane it goes on to the next
  and wraps around, and the session it lands on counts as read. When the next thing is a Needs-you item
  (read from the daemon when it answers within 300 ms), it has no pane: the status line names it and
  says to open mesh to decide it. When `mesh` or `mesh run` sets up the tmux session `mesh`,
  it binds `J` on that tmux server, so the key works in every session of the server (as `prefix + m`
  does), only when `J` is free there (it never replaces your binding and refreshes only its own, whose
  command starts with `mesh_key=jump-next`). `MESH_NEXT_KEY=K` picks another key, `MESH_NEXT_KEY=off` none; to bind it
  yourself: `bind-key J run-shell -b "mesh jump --next --from '#{pane_id}' --client '#{client_name}'"`.
  A Claude stopped with Ctrl+Z shows as `suspended (Ctrl+Z) in %N`: its pane shows whatever runs in
  that shell now, so ⏎ tells you to run `fg` there instead of jumping, and mesh types nothing into it.
- **N** (shift-n; `n` still looks for a next step) starts a new Claude Code session. A picker opens at
  the first folder of `aide.roots` ([send work to a repo](#send-work-to-a-repo)), or at the folder you
  started `mesh` in when none is set: `.` (start here), `..`, then its subfolders, git checkouts marked
  `git`. Type to filter (a filter that starts with `.` shows hidden folders), ↑↓ move, → or Tab opens
  a folder, ← (or Backspace on an empty filter) goes up, ⏎ starts, `N` or Esc closes. mesh makes a tmux
  session named `<folder>-<random>` (`payments-api-k3x9`) that runs `claude` in that folder, lists it at
  once and switches you to it; `prefix + m` comes back. When Claude will ask whether you trust the
  folder, the status line says so. Outside tmux it does not switch and prints `tmux attach -t <name>`.
- **U** (shift-u, 0.1.77 and later) restarts the selected session on the Claude Code that is installed
  now. Claude Code updates itself on disk, but a running session keeps its old build until it exits;
  mesh shows the build of each session in the `claude` column (`2.1.347↑` when an older build than the
  installed one runs; `c` or `-o name,claude,status` shows it), and when one is older a line above the
  key hints says `▲ 3 sessions run an older Claude Code (2.1.352 is installed): U restarts the selected
  one`. `U` asks `restart <name> on Claude 2.1.352? y/n`; `y` types `/exit` into its pane, waits for
  Claude to end and resumes the same conversation by its id (`claude --resume <id> --name <name>`,
  with the session's current model, permission mode and Remote Control). mesh restarts only an idle
  session whose prompt box is empty: a half-written message would be sent, so it refuses and says
  `<name> has text in its prompt; send or clear it first`, and it never restarts a working session, the
  aide (`mesh aide restart`), a headless run or an OpenCode session. It also refuses a pane that is
  scrolled back (copy mode: press `q` in it first), whose prompt is in vim NORMAL mode (press `i`
  first) or that shows a turn running. Only the name, model,
  permission mode, folder and environment come back: other flags the session was started with
  (`--settings`, `--mcp-config`, `--plugin-dir`, `--add-dir`, `--append-system-prompt`, …) are not
  carried over, so restart such a session by hand. The one exception is a `mesh run` step window: it
  keeps its step's `--settings` deny rules and a design step's `--add-dir` folders (when mesh cannot
  read them it refuses). If Claude asks "Resume from summary",
  answer it in its pane; the session shows under NEEDS YOU until you do.
- **x** kills an idle or suspended (Ctrl+Z) session's Claude after you press `y` (any other key
  cancels); the hint line shows `x kill` when it applies. **X** (0.1.91 and later) kills any live
  session, a working one too, after the same `y`. Its conversation stays: `claude --resume <id>`
  brings it back. Before 0.1.91, `x` killed only a suspended session.
- **s** sends a message. It is typed into an idle session, or handed over when the session's turn ends.
- **c** opens the settings (0.1.80 and later), saved at once in `~/.config/mesh/tui.json` (other keys
  of the file stay): ↑↓ or `j`/`k` move, ←→ or space change a value, `c`, `q` or Esc close.
  - **Columns**: ⏎ chooses the columns: ↑↓ move, space shows or hides a column, `K`/`J` move it up
    or down, `d` restores the defaults, ⏎ saves the choice, Esc, `q` or `c` cancels.
  - **CTX**: `percent` (default) or `tokens`.
  - **Layout**: `auto` (default), `list`, `band` or `detail`. `list` is the list alone. `band` pins
    `NEEDS YOU · DECIDE` under the header (at most a third of the height, `… N more` past that; one
    line `─ NEEDS YOU · nothing waits on you ─` when empty). `detail` adds a read-only panel that follows
    the cursor: what the row waits for, its last message in full, step and goal, messages to it,
    context, run, Claude version, Remote Control, autopilot, and a live preview of its pane (the last
    lines, read only while shown, at most twice a second). From 180 columns the panel is at the right
    with your activity feed under it (read every 30 s while shown); below 180 it sits under the list,
    full width. `auto` is `detail` from 180 columns, else `list`. **w** cycles list → band → detail
    for this run; ⏎ on Layout here saves the one shown. `mesh --layout <name>` or `MESH_TUI_LAYOUT`
    chooses one for a run.
  - **Aide**: `line` (default) or `off`. The aide line is the line above the hints: the aide's last
    answer for 30 minutes (`◆ #14 12:31 …`), else `aide working 12s on #15 "…"`, else `aide idle`.
    **t** turns that line into the prompt: ⏎ sends, Esc or ← go back (what you typed waits for the
    next `t`), ↑ fills in your last question. With `off`, `t` opens the prompt on the hint line.
    While the aide is stopped or down the line is hidden; `t` then starts the aide and opens the
    prompt at once.
  - **Bell**: `off` (default), `sessions` (`needs-you` in the file) or `all` (`for-you`). With
    `sessions` the list rings the terminal bell once when a session starts to need you (tmux then
    flags the window); `all` also rings for a new `NEEDS YOU · DECIDE` item. What already waits when
    the list starts does not ring. In `tui.json` write the stored value (`"bell": "for-you"`); `all`
    there is not a value and gives `off`.
  - **Needs-you age** (0.1.81 and later, `"forYouAge"` in the file): `1d`, `3d`, `7d` (default),
    `30d` or `all`. `NEEDS YOU · DECIDE` items older than this fold into one row (above); `all` folds
    nothing.
  - **Ctx size** (0.1.90 and later, `"ctxSize"` in the file): `auto`, `200k`, `500k` (default) or
    `1m`. The context window CTX counts against (above); a `"ctxWindow"` entry for the model wins.

  Two keys are in the file only: `"mouse": "on"` (off by default; with it a click selects a row, a
  click on the selected row jumps, the wheel moves, and a plain drag no longer selects text) and
  `"ctxWindow"` (above). `MESH_TUI_ASCII=1` draws the icons in ASCII; `NO_COLOR` turns colour off;
  `MESH_TUI_STATS=1` shows the time and bytes of each frame (and `events open` or `poll`) on the second
  line, or on the header line in band and detail.
- **a** sets autopilot:
  - `nudge` (default): a session that stops mid-step gets "continue" twice, then mesh notifies you;
  - `chain`: when a step is done, the session takes the next ready one;
  - `off`.

The same from the shell:

```bash
mesh ls                                        # plain list (--json for scripts)
mesh ls -o name,repo,model,ctx,status          # the list with these columns, like ps -o
mesh -o name,repo,dir,status,ctx,age           # the live list with these columns, for this run
mesh say payments-web "yes, keep v1 until March"
mesh jump payments-api
mesh new ~/src/payments-api                    # claude there, in a new tmux session payments-api-k3x9
mesh new . --no-switch                         # start it, stay here (prints: Attach with: tmux attach -t …)
mesh restart payments-api                      # resume it on the installed Claude Code (asks y/n; --yes does not)
mesh restart --outdated --yes                  # every idle session on an older Claude Code, one after another
mesh kill                                      # the suspended (Ctrl+Z) sessions
mesh watch G17.api                             # follow a headless run's activity (read-only)
mesh kill twin-9b                              # kill one, after a y (--yes: no question)
mesh autopilot payments-api chain
```

The columns: `name`, `repo`, `dir` (the folder, cut at the start), `step`, `labels`, `status`, `ctx`,
`age`, `model`, `effort`, `mode` (permission mode), `turns`, `prompts` (prompts you typed), `up`
(time since it started), `instate` (time in its current state), `auto`, `msg` (messages that wait),
`shells`, `kind`, `agent`, `claude`, `rc`, `pid` and `sid`. The default is
`name,repo,status,ctx,model,claude,sub,age` (`sub` shows only while a session has running child sessions).
`--columns` wins over the saved choice. What a hidden column would show (a waiting message,
autopilot `chain`, `bg`, labels) goes at the start of STATUS.

Sessions you start yourself with `claude` show up too. With the hooks installed, jump and say work for them.

**Start `mesh` from any terminal** (0.1.76 and later). Outside tmux, `mesh` puts itself in tmux: it makes
the tmux session `mesh` (or reuses it), runs the list in its window `mesh`, and attaches your terminal,
so ⏎ and `prefix + m` work at once. `prefix + d` detaches; `mesh` again returns to the same list (it
never starts a second one). Inside tmux nothing changes. Each such start binds `prefix + m` on your
default tmux server to the list's window, replacing a `prefix + m` binding of your own (or a
`mesh run --no-bind` choice); the opt-outs below avoid that too. To keep the list in place, as before:

```bash
mesh --no-tmux                 # this run only
MESH_TMUX=off mesh             # same, from the environment
mesh setup --tui-tmux off      # always (daemon.json: "tuiTmux": false)
mesh --session work            # use the tmux session "work" instead of "mesh"
```

Without tmux installed the list runs in place and its first status line says that jump and `N` need
tmux. If tmux fails to start, `mesh` prints `mesh: could not start tmux (…); running without it` and
opens the list in place.

**Remote Control** (0.1.77 and later). Claude sessions mesh starts (`mesh new`, `N`, `mesh run` windows and
a restart by `U` or `mesh restart`) start with `--remote-control <name>`, named as in the list, so you
can follow and answer them on claude.ai and in the Claude app. mesh adds it only when your Claude Code
lists `--remote-control` in `claude --help`. The aide, headless runs and `mesh run --bg` never get it.
Sessions you start yourself with `claude` are as you start them. To turn it off:

```bash
MESH_REMOTE_CONTROL=off mesh new .     # this environment only
mesh setup --remote-control off        # always (daemon.json: "claudeRemoteControl": false); on turns it back on
```

`mesh status` prints `remote control: off (…)` while it is off, with the reason.

**Account usage** (0.1.96 and later). The list's header and `mesh status` show the plan usage of your
Claude account, as `/usage` shows it: `5h 23% · 7d 51%` (a window your plan does not have, or one that
has reset since, is left out). From 0.1.98 the daemon asks Claude Code every 5 minutes, and when it starts, with
`claude -p "/usage"`: a local command that uses no tokens. `mesh status` shows the time of the
answer (`as of 11:20 UTC`). When Claude Code gives no answer the last numbers stay, with their time.

The fallback is the Claude Code status line, used when there was no answer for 15 minutes: `mesh
setup` puts a small wrapper around your `statusLine` command in `~/.claude/settings.json`. The
wrapper sends the status-line input to the daemon when it has `rate_limits`, then runs your own
command with the same input, so your status line looks as before. These numbers are from the last
API reply of one session, so an idle session's are old; the daemon takes only numbers that changed in
their own session. Both work only on a subscription login. `mesh setup --uninstall` gives your status
line back.

```bash
mesh setup --statusline off     # your status line alone, no usage (daemon.json: "statusLine": false); on turns it back on
```

`mesh doctor` says when the wrapper is missing or out of date. Sessions that are already open start
to use the wrapper at their next status-line refresh.

**When a new mesh is out** (0.1.51 and later), a green line appears above the key hints, on every panel:

```
▲ mesh 0.1.52 is available (this is 0.1.51) · Ctrl+R upgrades and restarts mesh
```

- **Ctrl+R** asks once (`Upgrade mesh 0.1.51 → 0.1.52 and restart the daemon? … ⏎ upgrade · Esc cancel`), then downloads and verifies the release, installs it, restarts the daemon in place (running headless runs and launched sessions keep going), refreshes the hooks and reopens this window on the new version. A failure puts the previous version back and returns to the list with the reason.
- `this window runs 0.1.51, mesh is 0.1.52 · Ctrl+R reloads it`: mesh was upgraded from another window or a shell; Ctrl+R reloads this one at once.
- `mesh 0.1.53 is available · it waits for your hub (0.1.52) to be upgraded` (dim): on a team hub, upgrade the hub first; a daemon is offered a release only when its hub is new enough for it (from 0.1.104; before, only a release the hub already runs).
- Ctrl+R with no line checks now. The daemon checks every hour; turn it off with `mesh setup --update-check off` or `MESH_UPDATE_CHECK=off` ([install](install.md#install)).

**When the daemon is not logged in** to its team hub, a yellow line appears in the same place (above the update line when both apply), on every panel: `▲ not logged in to mesh.example (the hub refused the login) · l logs in`, or `▲ not logged in to mesh.example · l logs in` when credentials.json (or `MESH_HUB`) names a hub but holds no login. Press **`l`** (lower case; `L` edits labels): the list steps aside and `mesh login` runs for that hub in the normal terminal, the same way as from a shell (browser, pasted code over SSH, token prompt or device code). Ctrl+C cancels. After `Logged in to <hub> as <user>` (or the error) and `Press any key to return`, the list comes back and shows `▲ logging in to mesh.example…` until the daemon reports the new login, usually within a second. If the daemon still reports no login (it reads another config folder, or the hub refused the new login), the line comes back with `the daemon has not picked up the login; see mesh status`. Only an `http://` or `https://` hub address counts, and mesh prints its origin. A credentials.json that is not valid JSON and names no hub leaves the daemon logged out with no such line (unless `MESH_HUB` is set): run `mesh login --hub <url>`. Solo shows no such line.

The same from the shell:

```bash
mesh upgrade --check     # mesh 0.1.52 is available (this is 0.1.51). Run: mesh upgrade
mesh upgrade             # install, restart the daemon in place, refresh the setup
mesh upgrade --restart   # only restart the daemon on what is installed
```

**OpenCode.** After `mesh setup --agent opencode` ([install](install.md#opencode)), OpenCode sessions show up as well, marked `[oc]`/`·oc`, with the same states. Start them from mesh with `--agent opencode`; every `mesh run` form below works, except `--bg`:

```bash
mesh run payments-api --agent opencode                     # opencode --standalone in a tmux window
mesh run payments-api --agent opencode --step G3.api       # holds a step, with the mesh tools
mesh say payments-api "also update the changelog"          # queued in OpenCode, sent when it can take it
```

OpenCode sessions you start yourself with plain `opencode` (the shared background server) report their state, but mesh doesn't know their terminal, so `mesh jump` can't reach them.

### Send work to a repo

Tell mesh once where your repos are (up to 16 folders, separated by commas; `""` removes them):

```bash
mesh setup --aide-roots ~/src
```

This writes `aide.roots` in `daemon.json` and applies without a daemon restart. mesh looks for git
checkouts up to two folder levels down, as it does for `workspaceRoots`. Headless runs still use only
`workspaceRoots`. `N` then opens its folder picker at the first of these folders.

In the list, press `t` and start the text with `@` and a repo name:

```
send to: @payments-api add a CSV export to the invoices page▌
new session in ~/src/payments-api (main) · 1 live session here · ↑↓ chooses
```

- **Enter sends it.** mesh starts Claude Code in that folder, in a new tmux session, and gives it the
  text as its first prompt. The repo's own CLAUDE.md, skills and permissions apply. You stay in the list.
- **Tab** completes the name. **↑** and **↓** choose a session that already runs in that repo instead of a new one.
- **Several repos**: `@payments-api,web move CI to v5`. Tab goes from one repo to the next, and ↑ ↓ act on it. At
  most 8 targets, of which 5 are new sessions; `maxSessions` counts too.
- **Pasted text** keeps its line breaks (shown as `↵`). The limit is 4000 characters.
- **A slash command** of one line (`@web /review`) runs as that command in a new session. A session that already runs
  gets it as text.
- mesh asks for a `y` only for more than 3 targets, a checkout far behind its remote (`staleCheckout`), or a
  session that waits for your answer. Any other key sends nothing, and `t` brings the text back.
- It works with the aide off, too. A text without `@` is a question for [the aide](aide.md).

One line above the key hints follows each send, with failures first:

```
d12: 2 of 3 working · infra: trust question
```

| The line says | What it means |
|---|---|
| `trust question` | Claude asks whether you trust the folder. Go there and answer; the text waits, for up to 24 hours |
| `unsent draft`, `scrolled back (copy mode)`, `vim NORMAL mode` | mesh does not type over what you are doing there. It sends the text when the prompt is empty again |
| `busy` | The session gets the text when its turn ends |
| `working`, `done` | Claude took the text; its turn ended |
| `not seen at the prompt (%12)` | mesh pasted the text and Claude did not report it within 20 s. mesh does not paste twice: look at that pane |
| `Claude reported no prompt for the command; look at %12` | The same for a slash command. A command that only opens a panel (`/status`) always ends like this |

The texts are kept for 7 days in `<stateDir>/dispatch.db`, which only your user can read. They never go to the hub.

## 3. Join a team hub

Someone runs the hub (see [11](#11-run-a-team-hub)) and gives you a token, or the hub uses OIDC. What the team then shares, what stays on your machine and how to go back to Solo: [standalone or joined to a team hub](standalone-or-team.md).

```bash
mesh login --hub https://mesh.example --token 3f9a…      # token provider
mesh login --hub https://mesh.example --provider kanidm  # OIDC in the browser (any OIDC issuer)
mesh login --hub https://mesh.example --name auto        # also name this machine <os-user>-<host>, e.g. ghost2-arthas
mesh status
#   daemon on alice-laptop: team hub https://mesh.example as alice
mesh logout                                              # back to Solo
```

**Over SSH**, in a Linux session with no display (for example a shell opened with `sudo -iu` or `su -`), or with `--no-browser`, `mesh login` opens no browser. It prints the URL: open it on
any machine, sign in, and the page shows a one-time code; paste it into the terminal. With a hub
older than 0.1.2 the browser instead ends on an `http://127.0.0.1:…/callback?code=…` address it
can't open: paste that whole address. `--local` forces the usual localhost redirect, for example
with the port forwarded; a terminal login then still accepts the address pasted if the redirect lands
somewhere it can't be reached.

Each mesh installation has its own id (`install-id` in its config folder), so one person logged in
from two OS users or two containers on one host shows as two machines. From an older CLI (before
0.1.5) both would share one; log in again from each after updating.

**Switching hubs** (`mesh login --hub <other url>`, or a hub that was reset) needs no cleanup: the
daemon tells messages and offers apart by the hub they came from, so the new hub's message 1 is never
taken for the old hub's. A message the hub lists again that the daemon already queued is skipped,
and the daemon log says so once (`hub message 1 from <url> already queued; skipped`).

The web dashboard is at the hub's URL. It has a Live page (who is working on what, and what needs whom), a Goals board, a page per goal with the step graph, and **Mine** (your own machines).

### See all your machines

Log in from each machine you work on. Then, from any of them:

```bash
mesh machines                      # or: mesh fleet; --json for the raw view
#   laptop (alice-laptop) · online · share me · 4 repos · this machine
#     payments-api · fix refunds · working · no step · [perf] · 12s
#     web · G3.web · needs_you (permission) · G3.web · 2m
#
#   build-box · last seen 3h ago · share me · 12 repos · [gpu]
#     no sessions
mesh machine name laptop           # name this machine
mesh machine name gpu --machine build-box   # name another one (id, nickname or hostname)
mesh machine name --clear          # remove this machine's name
mesh login --name laptop           # or name it when you log in (checked before the login)
```

In the TUI, `m` opens the **My machines** panel (your other machines; `m` again goes back, `g`
shows goals). The web dashboard's **Mine** page shows the same, refreshed every 15 seconds.

Sessions without a step appear only from machines whose share level is `me` or `all` (`mesh setup
--share-sessions me`, the default for new setups); see [What the hub sees](install.md#what-the-hub-sees).
The repo count comes from `workspaceRoots` in `daemon.json` (for example `["~/src"]`) plus the
repos of the current sessions; only ids and names are sent.

### Label sessions and machines

Labels say what a session or machine is for. They use the topic-name syntax, at most 10 each; see
[Label](concepts.md) for the rules.

```yaml
# .mesh/agent.yaml at the top of a checkout: the repo default for new sessions there
labels: [perf, dataplane]
```

```bash
mesh run payments-api --label perf          # new sessions in this checkout get perf (replaces the repo default)
mesh label fix-refunds perf,gpu             # set a live session's labels (also remembered for its checkout)
mesh label fix-refunds x --add              # add; --rm removes; --clear removes all
mesh machine label gpu,perf-lab             # label this machine (stored on the hub)
mesh machine label gpu --machine build-box  # label another of your machines; --add, --rm, --clear
mesh machines --label perf                  # only what carries every given label
```

In the TUI, `L` on a session opens `labels for <session>: ` with its current labels; Enter sets
them (an empty line clears them), Esc cancels. A label that is not a topic prints
`not a topic: <label>; mesh topic add <label>`; the label is set anyway.

### Hand work to another machine

Offer a step or a goal to another machine (yours or a teammate's), or to a session on it. Their
accept policy decides whether it is taken at once; otherwise it waits for them. See
[Offers and accept policy](concepts.md#offers-and-accept-policy).

```bash
mesh assign G7.api --to build-box                 # a step to one of your machines (nickname or id)
#   Offered G7.api to build-box (auto-accept).
mesh assign G7 --to bob/laptop --note "the API part"   # a goal's ready steps to bob's machine
#   Offered G7.design to laptop (waits for them to accept).
mesh assign G7 --to build-box/perf --stick        # a session by name; later ready steps go there too
mesh withdraw G7.api                              # take an open offer back; mesh withdraw G7 ends a stick

mesh offers                                       # what is offered to your machines (--json)
#   G7.api "API" · payments-api · from @alice · to build-box · manual · expires in 28m
mesh accept G7.api                                # an idle session here takes it (--session <s>, or --launch)
mesh decline G7.api --note "busy today"

mesh session accept perf --from self,user:bob     # whose offers this session takes automatically (--off, --clear)
mesh setup --accept self,user:bob                 # the machine policy (default self; restart the daemon)
mesh setup --assignments launch                   # deliver (default), launch or off
mesh setup --max-sessions 4                       # under launch: no new session while 4 are live (off: no limit)

mesh say build-box/perf "rebase on main first"    # a message to a session on another machine (bob/laptop/<session> for a teammate's)
#   Sent to build-box/perf; mesh delivers it as soon as the session can take it.
```

Not sure which machine to pick? Ask for a ranked list:

```bash
mesh assign G7 --suggest                          # your machines that have the repo, best first
#   Suggestions for G7 (best first):
#   1. build-box · auto-accept · online · has payments-api · 1 idle session · perf labelled payments · machine labels payments
#   2. laptop · auto-accept · last seen 3h ago · has payments-api · no idle session
#   Assign with: mesh assign G7 --to build-box
mesh assign G7 --suggest --team                   # also teammates' machines (bob/laptop …)
mesh assign G7.api --suggest --any --json         # also machines without the repo; the full view as JSON
```

On the web, a ready step's panel and a goal's header have an **Assign** button: it opens the same
ranked list (with **Team machines** and **Without the repo** switches) and offers with one click.

In the TUI the header counts the offers to this machine and `o` opens them: ⏎ accepts for an idle
session, `d` declines. The web's **Mine** page lists them under **Assigned to you** with a
**Decline** button and the `mesh accept` command (the web cannot accept: it has no session).

The `<session>` of a `<machine>/<session>` target (and of `mesh say`) is the session's name, else
the name it is shown under (an unnamed session shows as its repo, as in `accepted by m2/demo`),
else a sid prefix of at least 4 characters. When several sessions match, use a sid prefix.

Under `shareSessions: steps` the hub does not know an idle session, so a `<machine>/<session>`
target answers 404 until that session holds a step; offer to the machine alone instead.

### Pause all unattended work (admins)

```bash
mesh fleet pause "bad agent release"   # no pulse fires, no headless offer is made, queued runs wait
#   fleet paused: bad agent release (2 headless offer(s) withdrawn)
mesh status
#   fleet paused since 14:05 UTC by @alice: bad agent release (no pulses or headless offers; running work goes on)
mesh fleet resume                      # the held steps are offered again; missed slots are not fired
#   fleet resumed
```

Running runs, claimed steps and interactive sessions go on. See [operations](operations.md#pause-the-fleet).

### Run a step headless

A step a machine runs on its own, with no person watching (an audit, a triage). For the whole path,
from setting up a runner machine to a scheduled, validated and filed audit, see
[scheduled reviews](scheduled-reviews.md). In the plan:

```yaml
# plan.yaml — mesh goal plan G9 --file plan.yaml
steps:
  - id: audit
    repo: payments-api
    kind: review
    title: Audit the error handling
    brief: Read the error paths and report what is missing.
    mode: headless
    agent: auditor          # .claude/agents/auditor.md in payments-api (optional)
    profile: read-only      # or a registered profile; default read-only
    budget: { turns: 20, minutes: 15 }
```

A template can leave the agent and profile open (`agent: "{agent}"`, `profile: "{profile}"`):
`mesh goal plan G9 --preset audit --repo payments-api --params agent=auditor,profile=read-only`.

A profile beyond the three built-ins:

```sh
cat > lint-checks.yaml <<'EOF'
description: read the repo and run its linters
extends: read-only+checks
checks: ["pnpm lint", "pnpm typecheck"]
EOF
mesh profile add lint-checks --file lint-checks.yaml
#   Saved profile lint-checks (sha256 3f9a1c0b7e22).
mesh profile ls
mesh profile show lint-checks        # the compiled Claude Code settings
```

Offer the step to a machine that can run it:

```sh
mesh assign G9.audit --to build-box
```

The machine needs mesh 0.1.15, `workspaceRoots` in its `daemon.json` with a checkout of the repo,
and an accept policy that takes your offer automatically (a manual offer of a headless step waits
and expires; `mesh accept` does not take one). Its daemon accepts, makes a worktree of that checkout
and starts `claude -p`. Then:

```sh
mesh artifact ls G9
#   a-01JD3K…  G9.audit r1  report  4180 B  Error handling audit
mesh artifact show a-01JD3K… > audit.md
```

On the machine, each run has a folder `<stateDir>/runs/<run id>/` (Linux:
`~/.local/state/mesh/runs/`): `run.json`, `stream.jsonl` (Claude Code's output), `stderr.log`,
the profile and MCP config it ran with. The worktree is removed when the run ends; the folder
stays. To read a run as a conversation: `claude --resume <sessionId>` (the `sessionId` in
`run.json`). Claude Code looks a session up by the folder it ran in, so run it from the run's
`worktree` path (`mkdir -p` it again if it was removed). A run that ended without `mesh_done` closed the step as
failed and stored its transcript as an artifact.

### Review an agent's findings

A raising step records findings; a consuming step after it confirms or dismisses them, and runs
only when there is something to look at:

```yaml
# plan.yaml — mesh goal plan G10 --file plan.yaml
steps:
  - id: audit
    repo: alpha
    kind: review
    title: Audit the error handling
    brief: Review the error paths; record each finding with mesh_review.
    mode: headless
    agent: auditor
    output: review-record     # closes done only with a review record
    inputs: [previous]        # the last complete record of this lineage
  - id: validate
    repo: alpha
    kind: review
    title: Validate the audit's findings
    brief: Check each open finding; confirm or dismiss it with a reason.
    deps: [audit]
    mode: headless
    agent: validator
    output: review-record
    consumes: [open]          # the item states it acts on
    may_set: [confirmed, dismissed]
    when: { open: true }      # skipped when no item is open
    inputs: [dispositions]    # the items it may act on now
```

The auditor declares the rules it checks in `.claude/agents/auditor.md`:

```markdown
---
name: auditor
description: Audits error handling
mesh-rules: [E-01, E-02, secrets]
---
Report each finding with key.rule set to one of your rules …
```

A rule it does not declare is recorded as `other:<slug>`. Reuse the previous record's keys for the
same finding: the hub matches findings by rule, path and symbol, never by line numbers.

Read the items of the lineage:

```sh
mesh items G10.audit                 # or the lineage key: mesh items '-|alpha|auditor'
#   q3k7d2m5x4c6v8b2  confirmed  S2  E-01  src/handler.ts  error swallowed in retry loop
mesh items G10.audit --all           # resolved items too
mesh items G10.audit --json          # with each item's history, evidence and proposal
```

In the next goal of the same lineage, findings that come back are `repeat` (dismissed ones stay
dismissed while their evidence is unchanged), findings the audit no longer reports are `resolved`,
and resolved ones that come back are `regression`.

### Debrief an agent's findings

Add a debrief stage after the audit: you (the goal owner, by default) decide each finding in a
session that goes through them with you one at a time. A relay preset with validation, a debrief
and filing is in [scheduled reviews](scheduled-reviews.md#your-own-relay-in-meshpresets).

```yaml
# plan.yaml — mesh goal plan G13 --file plan.yaml
steps:
  - id: audit
    repo: alpha
    kind: review
    title: Audit the error handling
    brief: Review the error paths; record each finding with mesh_review.
    mode: headless
    agent: auditor
    output: review-record
  - id: debrief
    repo: alpha
    kind: review
    title: Decide the audit's findings
    brief: Go through the open findings with the goal owner.
    deps: [audit]
    mode: debrief             # only the assignee runs it; never offered
    output: review-record
    may_set: [accepted, dismissed, deferred]
    # consumes: [open, confirmed] and assignee: "@owner" are the defaults
  - id: file
    repo: alpha
    kind: review
    title: File the accepted findings
    brief: Propose an entry for each accepted finding, then record each one accepted with its link.
    deps: [debrief]
    mode: headless
    agent: filer
    profile: propose-via-branch
    output: review-record
    consumes: [accepted]
    may_set: [accepted]       # needed to record the link of each filed item
    inputs: [dispositions]
    when: { open: true }
```

When the audit is done, the debrief shows under **Assigned to you** on the web Mine page and in the
TUI's `o` panel (`mesh debrief G13.debrief  ready  3 item(s)`). Open its step panel on the goal page
to read the report and the items first, and press **Mark as read**. Then start the session:

```sh
mesh setup                    # installs the mesh-debrief skill (once)
mesh debrief G13.debrief
#   Claimed G13.debrief …
#   Started in tmux session "mesh": alpha
```

The session shows each finding with its evidence from the repo and asks you; each answer is
recorded at once (`mesh_dispose`) with your words, and a note on the step. At the end it submits the
debrief's record and calls `mesh_done`; `file` then runs if you accepted something.

Changed your mind? Revert a decision while it is the item's latest change: `u` on the entry under
DECIDED IN DEBRIEF in the TUI `o` panel, or **Revert** on the Mine page or the step panel.

### Share agents through the roster

Register the repo that holds your shared agents as a catalog source (an admin does this once):

```sh
mesh agent source add https://git.example.com/team/agents.git --folder agents
#   Saved catalog source git.example.com/team/agents (folder agents).
mesh agent source ls
#   git.example.com/team/agents  agents  3 agent(s)  1a2b3c4
```

A machine with a checkout of that repo (share level `me` or `all`, the repo under `workspaceRoots`)
pushes the committed definitions of `agents/` at the remote's default branch on its next repo scan.
See which agents exist where, and which copies drifted:

```sh
mesh agents
#   reviewer  versions 2  copies 3  diverged  pinned  behind  modified
#     5f0c1d2e3a4b  Reviews changes
#       agents/reviewer  catalog 1a2b3c4
#       alpha/reviewer  repo  pin 9f8e7d6
#     77aa01bc23de  Reviews changes
#       beta/reviewer  repo  pin 9f8e7d6  behind  modified
mesh agents --name reviewer --json
```

Install a catalog agent into a repo by pinned reference, then keep it current:

```sh
mesh agent add agents/reviewer --repo ~/src/alpha
#   Installed agents/reviewer@1a2b3c4 into .claude/agents/reviewer.md (hash 5f0c1d2e3a4b); pinned in .mesh/agents.lock.
mesh agent outdated --repo ~/src/alpha
#   reviewer  agents/reviewer@1a2b3c4  behind  latest 2b3c4d5
mesh agent diff reviewer --repo ~/src/alpha
mesh agent update reviewer --repo ~/src/alpha     # asks first; --yes without a terminal
```

Commit `.claude/agents/reviewer.md` and `.mesh/agents.lock` with your change. `mesh agent outdated`
exits 1 when any pin is not `ok`, so it can run in CI.

A headless step can run a catalog agent its repo does not contain: give a roster key as `agent`.

```yaml
steps:
  - id: audit
    kind: review
    repo: alpha
    mode: headless
    agent: agents/reviewer          # or agents/reviewer@1a2b3c4 for one definition
```

The key is pinned by hash when the plan is approved (or the pulse saved); later pushes of the source
do not change what the step runs.

### Run an agent audit on a schedule

A walkthrough with a working set of agents, a repo relay preset and troubleshooting is in
[scheduled reviews](scheduled-reviews.md). A pulse runs a preset on a schedule: the hub creates a goal with an approved plan at each slot and
offers its first step to a machine that takes it now. The machine that should run it needs:

- the repo, and headless runs set up (see *Run a step headless*);
- an accept policy that takes your offers automatically (`accept: ["self"]` in `daemon.json`, the
  default for your own machines; another person's runner needs `user:<you>`);
- a label, if you want to pin the pulse to such machines: `mesh machine label runner`.

The repo carries its agents (`.claude/agents/auditor.md`, `checker.md`, `filer.md`). Add the pulse
from the repo (a repo preset is looked up from the current directory):

```sh
mesh pulse add --preset audit-relay --repo alpha --params agent=auditor,validator=checker,filer=filer \
  --every 7d --labels runner
#   Created pulse p-1 "audit-relay on alpha": every 7d, next run 2026-11-19T10:00:00.000Z.
mesh pulse add --preset audit-relay --repo alpha --params agent=auditor,validator=checker,filer=filer \
  --cron "0 9 * * 1" --tz Europe/Berlin       # Mondays at 09:00 Berlin time
mesh pulse add --preset audit-relay --repo alpha \
  --params agent=auditor,validator=checker,filer=filer,turns=40,minutes=20 --every 1d
                                              # a smaller audit budget (defaults: 80 turns, 60 minutes)
```

When an agent the pulse names is flagged invalid in the roster (its front matter is not valid YAML,
see `mesh agents`), `mesh pulse add` and `mesh pulse update` say so on stderr. The pulse is still
created (or updated) and the command exits 0, but a slot's run of that step would fail at start, so
fix the agent file first:

```sh
mesh pulse add --preset audit-relay --repo alpha --params agent=bad,validator=checker,filer=filer --every 7d
#   Created pulse p-2 "audit-relay on alpha": every 7d, next run 2026-11-19T10:00:00.000Z.
#   warning: step "audit": agent bad in alpha has invalid front matter: front matter is not valid YAML: … (roster)
```

With a preset from your checkout (`.mesh/presets/<name>.yaml`), the steps' agents in that repo are
checked as committed at the snapshot commit, and a warning ends in `(checkout alpha at <commit>)`;
`(roster)` warnings are left for agents without a file there.

Check it, run a slot now, and read what happened:

```sh
mesh pulse ls
#   p-1  active  @alice  every 7d  next 2026-11-19T10:00:00.000Z  last fired  audit-relay on alpha
mesh pulse fire p-1
#   Fired pulse p-1: slot manual:01JCX… → G12.
mesh pulse show p-1
#   p-1 "audit-relay on alpha"  @alice  active
#   schedule: every 7d, next 2026-11-19T10:00:00.000Z
#   preset: audit-relay 999b7a4eb79b, params agent=auditor,validator=checker,filer=filer,repo=alpha
#   target: labels runner
#   slots:
#     manual:01JCX…              fired  G12  tried m-7f3a
#     2026-11-12T10:00:00.000Z  missed (no_machine)  G11
mesh goal ls --pulses                         # pulse goals are hidden from goal lists otherwise
```

A **missed** slot says why: `no_machine` (no candidate was online with the repo, the labels and an
accept policy that takes your offer: check `mesh machines` and the runner's `accept`),
`not_accepted` (every candidate declined or did not answer within a third of the window),
`capacity` (the runner's queue was full), `expired` (accepted but the run did not start before the
window ended), `hub_down` (the hub was not running at that time) or `error` (the fire failed: the
message is in `mesh pulse show --json`). A missed slot's goal is dropped. `mesh pulse pause p-1`,
`mesh pulse resume p-1`, `mesh pulse update p-1 --window 2h` and `mesh pulse rm p-1` change it; a new
`--preset` or `--params` is a new version, and nothing else changes what a slot runs.

### Calibrate an agent

Every dismissal of a finding counts against the agent that raised it. On the web **Roster** page,
**Stats** on an agent's group shows, per copy key and hash, the last 30 days: runs, failures, mean
cost and duration, findings raised, accepted, dismissed by agents and by people, reinstated,
carried, regressions, undeclared rules, the uncalibrated dismissals and the open calibration goal
(the same numbers as `GET /v1/agents/<repo>%2F<name>/stats?days=30`).

When an agent hash's uncalibrated dismissals reach the threshold, the hub opens a goal
`Calibrate <key>@<hash12>` for its calibrator (the catalog source's `calibrator`, else the owner of
the latest pulse that ran the agent, else the owner of the goal of the latest dismissal) and emits
`calibration.opened`. Run its one step:

```sh
mesh run alpha --step G21.calibrate
```

The session reads the input `calibration` from `mesh_context`: each dismissed finding with its
reason, who dismissed it, the item and its evidence, and the agent's definition when the hub has it.
Then either change the agent's definition on the step's branch so such findings are no longer raised
(record `assessment: "issues"` with a summary of the change), or decide that no change is needed
(`assessment: "clean"`, summary `no change: <why>`). The record has no items; then `mesh_done`. The
goal is done, its dismissals are calibrated and `calibration.done` says `change` or `no-change`.

The threshold is set in `mesh-hub.yaml`:

```yaml
calibration:
  threshold: 5     # default
```

## 4. A goal from design to done

```bash
mesh goal new "Refunds API" --repo payments-api --repos payments-web --refs spec=SPEC-7,backlog=ROW-42
#   Created G3 "Refunds API". Start the design with: mesh run --design G3
mesh run --design G3
```

The design session reads the code, writes `docs/design/g3-refunds.md` and proposes a plan with `mesh_plan`. You review it:

```bash
mesh show G3
```

```
G3 · Refunds API
awaiting approval · owner @alice · 0/1 steps done · payments-api
steps: 1 in progress
plan v1 pending · design payments-api@main:docs/design/g3-refunds.md
  approve: mesh goal approve G3   ·   ask for changes: mesh goal revise G3 "<comment>"
```

```bash
mesh goal revise G3 "split the web change into its own step"   # the design session gets the comment
mesh goal approve G3                                             # or: Goals → G3 → Design in the web
mesh next                                                        # what's ready
mesh run payments-api --step G3.api                              # a session that holds G3.api
```

Bob picks the other side in parallel:

```bash
mesh run payments-web --step G3.web --auto chain
```

Each agent finishes with `mesh_done`. mesh writes `.mesh/goals/G3/steps/<step>.md` into the repo, and the agent commits it with the work. When the last step is done, `goal.yaml` gets the roll-up.

### Group goals by topic

Topics are labels for goals, such as `dataplane` or `performance`. Every goal is in the topic `all`. Define the other topics once, then tag goals with them:

```bash
mesh topic add dataplane "packet path work"
mesh topic add performance
mesh goal new "OVS fast path" --repo frr-dplane-ovs --topics dataplane,performance
mesh goal tag G3 dataplane              # mesh goal untag G3 dataplane takes it off
mesh goal ls --topic dataplane          # goals tagged dataplane
mesh goal ls --topic dataplane,performance   # goals tagged with both
mesh topic ls                           # topics and how many goals each has
mesh topic rm performance               # its creator or an admin; untags its goals
```

Any member can tag or untag a goal. A topic has to be defined before you can use it, so a typo such as `dataplan` is refused, not created. A name is up to 40 characters: lowercase letters, digits, `.`, `_` and `-`. On the web, the Goals page has a chip per topic. Turn chips on to show only the goals that carry all of them; a goal you create there gets the topics you have on. A goal's page lists its topics, with × to remove one and a picker to add one. API: `GET /v1/goals?topic=dataplane,performance`, `GET /v1/topics`, `POST /v1/topics`, `POST /v1/goals/<G>/topics` with `{"add": [...], "remove": [...]}`.

## 5. Run the SDD cycle as mesh steps

The `sdd-split` template is the full cycle:

1. spec, then a cold review;
2. R2;
3. implementation and test plans written apart;
4. developer and test-writer blind to each other;
5. combine;
6. verify, with fixes routed by bucket;
7. diff review;
8. R3.

```bash
mesh preset show sdd-split | head -20
cat > acs.yaml <<'EOF'
- { id: AC-01, text: "POST /refunds returns 201 with the refund id", surface: api tests, fails_when: "any other status" }
- { id: AC-02, text: "a refund larger than the charge is refused", surface: api tests, fails_when: "201 for an over-refund" }
EOF
mesh goal new "Refunds API" --repo payments-api
mesh goal plan G4 --preset sdd-split --repo payments-api --acs acs.yaml
mesh show G4
```

The same agents take the steps (`mesh assets install` gives you a set; see [6](#6-run-the-sdd-cycle-as-one-unattended-programme)):

```bash
mesh run payments-api --step G4.spec                    # alice
mesh run payments-api --step G4.spec-review             # bob (alice wrote the spec, so mesh refuses her)
mesh step approve G4.r2 --comment "spec is good"        # alice, the owner
mesh run payments-api --step G4.develop                 # alice; worktree mesh/g4-develop
mesh run payments-api --step G4.write-tests             # bob; worktree from the base; alice is refused (blind)
```

What mesh does with each `mesh_done`:
- **A test plan missing AC-02:** "Not accepted: reconcile: … AC-02 …". The agent keeps the step and adds it.
- **A spec review with `verdict: changes_requested`:** the spec reopens. At the 3rd round, or on churn, the review is parked.
- **A verify with an impl-bug on AC-02:** `failures: [{ac: AC-02, bucket: impl-bug, assertion: "got 201"}]` reopens `develop`. The developer reads only "impl-bug AC-02: got 201". `combine` waits, then runs again.
- **Infra failures, or no progress in two rounds:** the step parks for a person ([7](#7-decide-gates-resume-parked-steps-take-over-work)).

## 6. Run the SDD cycle as one unattended programme

For a batch of work items in one Claude Code session, use the kit:

```bash
cd ~/src/payments-api
mesh assets install          # .claude/agents/*, .claude/workflows/sdd-programme.js, templates/spec.md
echo ".claude/worktrees/" >> .gitignore
git add -A && git commit -m "add the SDD kit"
claude
```

Then ask Claude:

> Run the workflow `.claude/workflows/sdd-programme.js` with args
> `{rows: [{key: "ROW-42", title: "Refunds API", brief: "POST /refunds …"}, {key: "ROW-43", title: "Refund emails", brief: "…"}]}`

Each row ends "ready to land" (branch `impl/ROW-42`, criteria judged) or "parked" with a reason. Nothing is pushed or merged.

With mesh running, every agent is recorded per role under the row's key, and the last step commits them:

```
.mesh/goals/ROW-42/steps/spec-writer.md     reviewer.md    impl-planner.md   test-planner.md
                         developer.md       test-writer.md merger.md          test-executor.md
                         reviewer-diff.md
```

```yaml
# .mesh/goals/ROW-42/steps/test-executor.md (front matter)
schema: mesh.ledger.v1
record: agent-step
key: ROW-42
role: test-executor
workflow: sdd-programme
models: [claude-sonnet-5-5]
rounds:
  - n: 1
    label: test-executor:ROW-42:c1
    model: claude-sonnet-5-5
    model_source: workflow
    duration_s: 84.2
    result: { verdict: FAIL, failing: [{ criterion: AC-02, bucket: impl-bug, note: got 201 }], self_check_clean: true }
  - n: 2
    label: test-executor:ROW-42:c2
    duration_s: 61.0
    result: { verdict: PASS, self_check_clean: true }
```

Without mesh the programme runs the same; only the records are missing. Change the agents and the workflow as you like: mesh relies only on the labels (`<role>:<key>[:<round>]`) and on the result fields named in each agent's "Report" section.

## 7. Decide gates, park and resume steps, take over work

```bash
mesh step approve G4.r3 --rule GATE-1 --comment "CI green, criteria met"
mesh step reject  G4.r3 --reopen develop --comment "AC-02 fails on the staging data"
mesh step park    G4.build wrong branch       # stop work on a claimed or paused step (0.1.42)
#   G4.build parked: operator: wrong branch
mesh step close  G4.lint --reason "fixed by hand on develop"   # close a ready, blocked, failed, parked or paused step as overridden (0.1.79)
#   mesh step resume G4.lint undoes it; it reopens a goal the close completed, but not a pulse, audit, calibration or spot-check goal
mesh step resume  G4.verify --comment "the test database is back"
mesh take G3.web           # continue bob's paused step (after the take-over delay, or at once as the owner)
mesh answer 5 "yes, keep v1 until March"
```

All of these also work in the web: on the Goal page, click the step. Gates waiting for you, parked steps and agents' questions appear on the Live page under "Needs you" (with a [dashboard URL](install.md#installing-a-team-hub), the Live page links to the mesh dashboard instead).

## 8. Work while the hub is down

Nothing to do. Your sessions keep working on the steps they hold:
- `mesh_context` answers from a local copy;
- `mesh_done` writes the step record locally (`recorded_offline: true`);
- notes, releases and questions are queued.

```bash
mesh status
#   daemon on alice-laptop: team hub https://mesh.example as alice
#   hub offline since 14:02 UTC: working locally; 12 event(s) and 2 call(s) are sent when it is back
```

When the hub is back, everything is sent once, and the hub's fuller record replaces the local one. If someone took your step over meanwhile, your result becomes a note on the step, and your local record stays.

## 9. Export the ledger and ask it questions

```bash
mesh ledger export --repo ~/src/payments-api --repo ~/src/payments-web --out ledger.jsonl
#   148 record(s), 3 file(s) not in mesh.ledger.v1 skipped
```

Each line is `{kind: "record", repo, path, ref, commit, record}`. The schemas are in [`schemas/`](../../schemas). Some questions with `jq`:

```bash
# Fix cycles and human prompts per model, for implementation steps
jq -r 'select(.kind=="record" and .record.record=="step" and .record.kind=="implement")
       | [(.record.models|join("+")), .record.fix_cycles, .record.human_prompts] | @tsv' ledger.jsonl \
  | awk -F'\t' '{n[$1]++; f[$1]+=$2; h[$1]+=$3} END {for (m in n) printf "%-30s steps %3d  fix cycles/step %.2f  prompts/step %.1f\n", m, n[m], f[m]/n[m], h[m]/n[m]}'

# Did a harness change help? Rounds per review, by harness hash
jq -r 'select(.record.record=="step" and .record.kind=="review") | [.record.segments[0].harness.hash, (.record.rounds|length)] | @tsv' ledger.jsonl | sort | uniq -c

# Failure buckets across all verify rounds of finished goals
jq -r 'select(.record.record=="goal" and .record.rollup.buckets) | .record.rollup.buckets | to_entries[] | "\(.key) \(.value)"' ledger.jsonl \
  | awk '{s[$1]+=$2} END {for (b in s) print b, s[b]}'

# Programmes: average duration per role
jq -r 'select(.record.record=="agent-step") | .record.role as $r | .record.rounds[] | [$r, .duration_s] | @tsv' ledger.jsonl \
  | awk -F'\t' '{n[$1]++; d[$1]+=$2} END {for (r in n) printf "%-15s %5.1f s\n", r, d[r]/n[r]}'
```

To include the hub's precise events, add `--events`. With a service token: `mesh hub token --service analytics`, then `--hub URL --token T`.

## 10. Write your own plan or template

A plan is YAML. Every rule is optional:

```yaml
# plan.yaml — mesh goal plan G5 --file plan.yaml
acs:
  - { id: AC-01, text: "exports a CSV of refunds", fails_when: "no file or wrong columns" }
steps:
  - { id: export, repo: payments-api, kind: implement, title: CSV export, brief: "…", acs: [AC-01], blind: [check] }
  - { id: check, repo: payments-api, kind: verify, title: Check, brief: "…", deps: [export],
      max_rounds: 2, route: { impl-bug: export, infra: park } }
  - { id: land, repo: payments-api, kind: gate, gate: R3, title: Approve, brief: "a person approves", deps: [check] }
```

A template is the same without repos. Save it as `.mesh/presets/<name>.yaml` in your repo:

```yaml
# .mesh/presets/hotfix.yaml — mesh goal plan G6 --preset hotfix --repo payments-api
description: Fix, independent check, approval
steps:
  - { id: fix, kind: implement, title: Fix, brief: "Fix {goal}; keep the change minimal.", blind: [check] }
  - { id: check, kind: verify, title: Check, brief: "Reproduce the bug, confirm the fix.", deps: [fix], route: { impl-bug: fix } }
  - { id: land, kind: gate, gate: R3, title: Approve, brief: "approve", deps: [check] }
```

`mesh preset ls` lists the built-in and repo templates (from the current folder up to the top of the checkout; the nearer file wins):

```sh
mesh preset ls
#   sdd-split      Spec and a cold review, a person's R2 gate, …
#   sdd-collapse   Spec, cold review, R2, one builder writing the tests …
#   audit-relay    Audit by an agent, validated by an agent, filed by an agent …
#   calibrate      Calibrate an agent from the dismissals of its findings …
#   hotfix         Fix, independent check, approval  [.mesh/presets/hotfix.yaml]
```

A template may give its parameters defaults (`params: {turns: 30}`) and use `{turns}` as a step's
`budget.turns` or `budget.minutes`. `mesh goal new … --preset hotfix` hands the template to the design session.

## 11. Run a team hub

```bash
mesh hub init --users alice,bob --listen 0.0.0.0:7700     # writes mesh-hub.yaml, prints one token per person
mesh hub --config mesh-hub.yaml                            # behind TLS when it leaves your machine
mesh hub token --service analytics --config mesh-hub.yaml  # read-only event feed for analysis
mesh hub backup /backups/mesh-$(date +%F).db --config mesh-hub.yaml   # SQLite; on Postgres use pg_dump
mesh hub revoke --user bob --config mesh-hub.yaml
```

For OIDC (Kanidm, Keycloak, GitLab, Google…), the roles (approver, admin), retention and the blind guard, see [auth](auth.md) and [operations](operations.md). For several replicas on Postgres (`mesh hub migrate`, the container image, `deploy/kubernetes/`), see [operations](operations.md#running-the-hub).

## 12. Troubleshooting

| Symptom | Try |
|---|---|
| A session isn't in the list | `mesh doctor`. Hooks missing? `mesh setup`. Started before `mesh up`? It appears on its next prompt. |
| "mesh doesn't know this Claude session yet" from a tool | The hooks aren't installed in the Claude config that session uses; run `mesh setup` for it. |
| A message never arrives | The session shows a dialog, or isn't in tmux. The TUI footer lists failed deliveries. |
| `mesh_claim` says "is blind to …" | That's the separation rule: someone who didn't work on the other side must take it. In Solo, use another session. |
| A step shows "parked" | Read the reason (`mesh show`, or the step in the web), fix the cause, then `mesh step resume`. |
| "hub login expired" | `mesh login` again, or `l` in the terminal UI. Nothing was lost; work was kept locally. |
| After upgrading Claude Code | `pnpm test:claude` checks everything mesh relies on. |
| Esc is slow in the terminal UI (about half a second) | tmux holds a lone Esc for its `escape-time` (500 ms before tmux 3.5). `mesh doctor` warns above 50 ms, and the terminal UI says it once. Add `set -s escape-time 10` to `~/.tmux.conf` and run `tmux set -s escape-time 10` for the running server. |
| A headless run, pulse or debrief does not do what you expect | See [scheduled reviews: troubleshooting](scheduled-reviews.md#troubleshooting). |
