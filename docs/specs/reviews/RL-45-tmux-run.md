Author-role: developer (H3)

# RL-45: the manual tmux run (plan LC-4 Tests)

The run starts the supervised aide on a Linux box with tmux 3.4 and Claude Code 2.1.351, from the
branch `feat/aide-session` (mesh 0.1.65 source, `node src/main.ts`). Everything runs in a scratch
folder `$SCR`. The run did not touch the box's running daemon, its config, or the user's Claude
Code files.

## Result

- **Pass:** `mesh setup --aide on`, `mesh doctor`, `mesh aide status` (with the preflight line),
  the start on first use (`mesh aide ask`), the tmux session `mesh` with the windows `mesh` (the
  TUI) and `aide`, the `--wait --timeout` exit 3, `mesh aide log`, and `mesh aide stop` (the window
  `aide` is killed, the queued asks become `dropped`).
- **Not done: an answer.** The scratch `CLAUDE_CONFIG_DIR` has no Claude login. So Claude Code in the
  window stops at its first-run screens (the theme, then the login method). The aide never binds,
  and no question gets an answer. An answer needs a run with a logged-in Claude config. The rule of
  this run (no user or global Claude Code files) does not allow that on this box. A reviewer with a
  scratch Claude config that has a login can run the same commands and add the answer here.

## Isolation

```sh
SCR=<scratch folder>
export MESH_CONFIG_DIR=$SCR/config MESH_STATE_DIR=$SCR/state CLAUDE_CONFIG_DIR=$SCR/claude \
  TMUX_TMPDIR=$SCR/tmux XDG_DATA_HOME=$SCR/data MESH_AIDE_HOME=$SCR/data/aide-home \
  MESH_BACKFILL=off MESH_UPDATE_CHECK=off
unset TMUX TMUX_PANE CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_PID CLAUDE_CODE_ENTRYPOINT
mesh() { node "$PWD/src/main.ts" "$@"; }
```

- `TMUX_TMPDIR` gives the daemon its own default tmux server (`$SCR/tmux/tmux-<uid>/default`). The
  daemon uses the default server (REQ-AS-11), so without this it would add the session `mesh` to
  the person's own tmux server.
- Port 31877 (free before the run), no Solo hub (`--no-solo`), notifications off.

## Commands and output

```text
$ mesh setup --port 31877 --no-mcp
Config: $SCR/config/daemon.json (daemon port 31877)
Installed 9 hooks (v3) into $SCR/claude/settings.json.
Skipped the MCP server and the skill (--no-mcp).

$ mesh setup --aide on
The aide is on: on first use (t in mesh, mesh aide ask) mesh starts one confined Claude Code session in tmux (window aide of session mesh) in $SCR/data/aide-home. It reads your mesh state through mesh and answers; it has no shell, no write and no web tool, and it never decides. Each question uses model tokens of your Claude login.

$ mesh setup --notify off
$ mesh up --no-solo > $SCR/daemon.log 2>&1 &      # in the background

$ mesh aide status
state stopped · 0 turns today · packs: none
tmux ok · claude 2.1.351

$ mesh doctor | grep -i 'aide\|daemon'
✓ config $SCR/config/daemon.json
✓ aide: claude 2.1.351 can run the aide
✓ daemon running on 127.0.0.1:31877 (0 live sessions)
✓ aide: the daemon finds tmux and claude 2.1.351

$ mesh aide ask "which sessions need me now?"
asked the aide (turn 1, queued, origin person)

$ mesh aide status
state starting · since 00:49 · 0 turns today · packs: none · mode supervised · pane %1 · 1 queued
tmux ok · claude 2.1.351

$ tmux ls
mesh: 2 windows (created Thu Dec 17 00:49:07 2026)
$ tmux list-windows -t mesh -F '#{window_index} #{window_name} #{pane_id} #{pane_current_command}'
0 mesh %0 node
1 aide %1 claude

$ tmux capture-pane -p -t %1      # trimmed
Welcome to Claude Code v2.1.351
 Let's get started.
 Choose the text style that looks best with your terminal
 ❯ ✔ Auto (match terminal)
$ tmux send-keys -t %1 Enter      # the theme; the next screen is the login
 Select login method:
 ❯ 1. Claude account with subscription · Individual, Team, or Enterprise

$ mesh ls
aide                     -              working     7s  %1  working

$ mesh aide ask --wait --timeout 5 "which sessions need me now?"
no answer within 5 s; the turn goes on: mesh aide log
(exit 3)

$ mesh aide log
#1 00:49 person cli queued
Q: which sessions need me now?
#2 00:49 person cli queued
Q: which sessions need me now?

$ mesh aide stop
aide stopped
$ tmux list-windows -t mesh -F '#{window_index} #{window_name} #{pane_id}'
0 mesh %0
$ mesh aide log
#1 00:49 person cli dropped
Q: which sessions need me now?
   the aide was stopped
#2 00:49 person cli dropped
Q: which sessions need me now?
   the aide was stopped
$ mesh aide status
state stopped · 0 turns today · packs: none
tmux ok · claude 2.1.351

$ cd $SCR/state/aide && stat -c '%a %n' *      # a second short run, 2026-12-17 01:22 UTC (see below)
600 aide.db
600 aide.db-shm
600 aide.db-wal
600 aide-session.db
600 aide-session.db-shm
600 aide-session.db-wal
600 charter.md
600 mcp.json
600 packs.json
600 settings.json

$ cat $SCR/daemon.log
mesh daemon listening on 127.0.0.1:31877
aide: started launch 2f3a09ec-6bdb-4305-8755-e9c9b5c8d062 in pane %1 (ask)
aide: ended launch 2f3a09ec-6bdb-4305-8755-e9c9b5c8d062 (stopped)
```

The file modes come from a second short run with the same isolation (RL-45-diff r2 N2): `mesh
setup` as above, `mesh up --no-solo`, `mesh aide ask` (the start on first use), `stat`, `mesh aide
stop`, `tmux kill-server`, and the daemon stopped. Port 31877 was free before and after it.

The `mesh ls` row of the window, before Claude starts, is the launching session (`working`), as
REQ-AS-2 step 3 says: it has no role until the binding.

## Stopped after the run

```text
$ tmux kill-server          # the scratch server only (TMUX_TMPDIR is set)
$ kill <pid of "node src/main.ts up --no-solo" on port 31877>
$ ss -ltn | grep -c ':31877 '
0
```

No process of the run is left.

## Run 2: with a logged-in Claude (after the release, 2026-12-17)

The owner moved AC-19 to a check after the release and approved this run with their Claude login.
Build: `main` at 7361991 (mesh 0.1.69, `node src/main.ts`), tmux 3.4, Claude Code 2.1.351. The
isolation is the same as in run 1 (`$SCR`, `TMUX_TMPDIR`, port 31877, `--no-solo`). The only change:
`$SCR/claude/.credentials.json` is a symlink to the person's credentials file, not a copy. It was
removed after the run. The hooks and the MCP server are in `$SCR/claude`, so the aide reported to
the scratch daemon only. The box's running daemon, its config and the person's tmux server were not
touched.

**Result: PASS** for every step of AC-19.

| Step | Result |
|---|---|
| `mesh setup --aide on` | pass |
| `t` in the TUI asks "what is on me" | pass: the TUI shows `asked the aide (queued)`; the window `aide` starts and the row `aide` shows `starting Claude…` |
| The trust question | shown in the window (after the scratch config's theme and security screens); while open, the row is `NEEDS YOU`, `accept Claude's folder trust prompt` (AC-20); answered `Yes` |
| The answer | the aide read `status` and `sessions`; with no hub login it said so and gave the local state and `mesh login` |
| The notice | `aide answered (T)` in the TUI; the row moves to the group `AIDE` with `done: <answer>` |
| `T` | the panel shows `#1 11:07 person tui answered · read: read:status, read:sessions`, the question and the full answer |
| Enter on the `AIDE` row | pass with an attached tmux client (the client moved to the window `aide`). With no client attached, the TUI says `could not switch to %1` |
| `mesh aide restart` | prints `aide idle`; at the next minute tick: `restarting launch …: you asked`, the notes turn #3 (source `restart`) answered, note `n1` written, the old launch ended `restart: you asked`, a new launch in a new pane (`%3`) |
| `mesh aide stop` | `aide stopped: stopped by mesh aide stop`; the window `aide` is closed; state `stopped` |

Observations (minor, not AC failures):
- O1: `mesh aide restart` prints the current state (`aide idle`) and the restart happens at the next
  minute tick, up to 1 minute later. This is as the spec says (a trigger waits for the tick), but the
  person sees no sign that a restart is pending. A line such as `aide idle: restarts at the next idle
  moment` would help.
- O2: in one stop, the CLI printed `the mesh daemon did not answer within 5 s`, but the stop
  completed (the window closed, state `stopped`). That aide's input box held a large unsent paste (a
  fault of this run's test client, which sent NUL bytes for a few seconds), so its Claude was slow to
  end. A later stop of a clean aide returned at once. The CLI timeout of the stop route is shorter
  than the time End can take.
- O3: the jump needs an attached tmux client; the message `could not switch to %1` does not say why.

Cleanup: the scratch tmux server killed, the scratch daemon stopped (port 31877 free), the
credentials symlink removed. No process of the run is left.
