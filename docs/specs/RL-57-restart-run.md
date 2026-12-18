# RL-57 manual acceptance run (plan section 8)

Date: 2026-12-18. Branch `feat/claude-restart` at 5bf61da, built with `pnpm build` (Node 24.22.2), run as
`node dist/main.mjs`. Plan: `docs/plans/2026-12-18-claude-restart-rc.md` section 8. tmux 3.4.
The build still says 0.1.76 (the version bump comes with the release).

## Isolation

Everything ran in a scratch folder `S=$(mktemp -d /tmp/claude-1015/rl57run.XXXXXX)`, removed at the end.

| What | How |
|---|---|
| tmux "default" server | `TMUX_TMPDIR=$S/tmuxtmp` on every mesh and tmux command (socket `$S/tmuxtmp/tmux-1015/default`) |
| the outer terminal | `tmux -L rl57outer new-session -d -s outer -x 160 -y 45 "env -u TMUX -u TMUX_PANE bash --norc"` (same `TMUX_TMPDIR`), driven with `send-keys`, read with `capture-pane -p` |
| mesh daemon | private `mesh up --no-solo` with `MESH_CONFIG_DIR=$S/cfg`, `MESH_STATE_DIR=$S/state`, `HOME=$S/home`, XDG dirs under `$S/home`, `MESH_BACKFILL=off`, `MESH_UPDATE_CHECK=off`, `MESH_CLAUDE_BIN=$S/fakeclaude`, `CLAUDE_CONFIG_DIR=$S/claudecfg`; hand-written `$S/cfg/daemon.json`: a free port (54436), a scratch key, `notify: false`, `autopilot: off`, `assignments: off`, `updateCheck: false` (no `claudeRemoteControl` key: the default, on). Its log: `claude 2.1.352 installed (remote control: yes)` |
| `mesh` | a shell function `mesh() { node <worktree>/dist/main.mjs "$@"; }`, `$S/bin` first on `PATH` |

### The fake Claude

- `$S/fakeclaude` (`MESH_CLAUDE_BIN`; `$S/bin/claude` execs it, for the daemon's `claude agents`):
  `--version` prints `2.1.352 (Claude Code)` (the "installed" one); `--help` lists `--remote-control [name]`;
  `agents` prints a JSON list of the live fakes (kind, cwd, sessionId, pid, name, status idle), which is where
  the daemon reads session names from. Anything else: `exec $S/versions/<v> $S/fake.sh <v> "$@"`, where
  `$S/versions/2.1.340` and `$S/versions/2.1.352` are copies of `/bin/bash`. A start without `--resume` runs
  2.1.340, a start with `--resume` runs 2.1.352.
- So the **/proc exe trick works**: `readlink /proc/<pid>/exe` → `$S/versions/2.1.340`; no transcript fallback was needed
  (the fake also appends `{"type":"system","sessionId":…,"version":"<v>"}` to its transcript under `$CLAUDE_CONFIG_DIR/projects/…`).
- `fake.sh` appends its argv to `$S/argv.log`, posts `SessionStart` (and `SessionEnd` on exit) to the
  private daemon with the hook headers (`X-Claude-Pid: $$`, `X-Tmux-Pane`, `X-Tmux`), then draws
  a header, a 60-wide `────` rule, the prompt line `❯ `, a second rule and `  ? for shortcuts`, puts the cursor
  after `❯ ` and reads a line (typed text shows on the prompt line until Enter). `/exit` exits.

Sessions: `alpha` and `beta` are shell panes (`tmux new-session -d -s alpha "bash --norc"` in `$S/work/alpha`,
then `claude -n alpha` typed into it); `gamma` and `delta` came from `mesh new` (Claude is the pane process).

Cleanup: `q` in the TUI, `tmux kill-server` on the private default server and on `-L rl57outer`, `kill` of the
private daemon (its pid only), `rm -rf $S`; `ps` showed nothing under `$S` left. The owner's tmux server,
sessions and mesh daemon were not touched; the real `claude` never ran.

## Results

| # | Item | Result |
|---|---|---|
| 1 | a session on an old version shows `↑` in CLAUDE and the notice line | pass |
| 2 | U, y: `/exit` typed, the fake exits, a new fake starts with `--resume <id> --name <n> --remote-control <n>` | pass |
| 3 | text in the fake's prompt: refused `draft`, nothing typed | pass |
| 4 | Claude as the pane process: restarted with respawn-pane, the pane survives | pass |
| 5 | `mesh restart --outdated --yes` on two sessions, exit 0 | pass |
| 6 | `mesh new` argv has `--remote-control`; with `MESH_REMOTE_CONTROL=off` it does not | pass |

## Details

### 1. CLAUDE column and notice

`mesh ls --json` for alpha: `"pid": 236309, "name": "alpha", "state": "idle", "claudeVersion": "2.1.340", "claudeOutdated": true`;
`/local/status` has `"claude":{"version":"2.1.352","remoteControl":true}`. In the outer pane, `mesh` (auto-tmux into
session `mesh`), then `c`, the cursor to `[ ] CLAUDE    9  the Claude Code version it runs (↑: a newer one is installed)`, space, Enter:

```
    NAME        REPO              STATUS                                  CTX   AGE  CLAUDE
IDLE (2)
  ○ alpha       alpha             idle                                      —    1m  2.1.340↑
  ○ beta        beta              idle                                      —    1m  2.1.340↑
▲ 2 sessions run an older Claude Code (2.1.352 is installed): U restarts the selected one
U upgrade · ⏎ jump · N new · s say · a autopilot · L labels · n next step · c columns · …
columns: name,repo,status,ctx,age,claude (saved)
```

### 3. Draft refused (run before item 2)

`tmux send-keys -t beta -l "well maybe its just me"` → beta's pane: `❯ well maybe its just me`. In the TUI, Down
to beta, `U` → `restart beta on Claude 2.1.352? y/n`, `y` → status line
`beta has text in its prompt; send or clear it first`. Daemon log: `restart <beta sid> draft`. beta's pane
unchanged (`❯ well maybe its just me`, no `/exit` appended), `argv.log` unchanged, the fake still on 2.1.340.

### 2. U on a shell pane

Up to alpha, `U` → `restart alpha on Claude 2.1.352? y/n`, `y` → `restarting alpha…`, about 1 s later
`alpha restarted on Claude 2.1.352 (was 2.1.340)`. alpha's pane:

```
 ✻ Fake Claude Code v2.1.340  (session a8ceefc8-…, name alpha)
❯ /exit
(fake claude 2.1.340 exited)
bash-5.2$ $S/fakeclaude --resume a8ceefc8-be12-460c-aca1-df0d61b4f2be --name alpha --remote-control alpha
 ✻ Fake Claude Code v2.1.352  (session a8ceefc8-…, name alpha)
❯
```

`argv.log`: `[--resume] [a8ceefc8-be12-460c-aca1-df0d61b4f2be] [--name] [alpha] [--remote-control] [alpha]` (the id is the
transcript basename of the old process). Daemon log `restart <alpha sid> ok`. The row: `alpha … 2.1.352` (no ↑), the notice now
`▲ 1 session runs an older Claude Code …`.

### 4. Claude as the pane process

`mesh new gamma --no-switch` → session `gamma-zjja`, pane `%4`, `pane_pid` 256988 = the fake's pid (argv
`[-n] [gamma] [--remote-control] [gamma]`). TUI: Up to gamma, `U`, `y` → `gamma restarted on Claude 2.1.352 (was 2.1.340)`.
After: `gamma-zjja %4 260119 2.1.352 dead=0` (same pane, new process, not dead), `remain-on-exit` unset again,
pane path `$S/work/gamma`, `/proc/260119/exe` → `versions/2.1.352`, its environment has `MESH_CONFIG_DIR` and
`CLAUDE_CONFIG_DIR` of the scratch run. argv `[--resume] [a5551c64-…] [--name] [gamma] [--remote-control] [gamma]`.

### 5. mesh restart --outdated --yes

`C-u` cleared beta's draft; `mesh new delta --no-switch` added a Claude-pane session on 2.1.340. Then:

```
$ mesh restart --outdated --yes; echo exit=$?
beta: beta restarted on Claude 2.1.352 (was 2.1.340)
delta: delta restarted on Claude 2.1.352 (was 2.1.340)
exit=0
```

One after another (argv.log 21:18:39 beta, 21:18:40 delta, both `--resume <id> --name <n> --remote-control <n>`); a few
seconds later `mesh ls --columns name,status,claude,pid` shows all four live sessions on `2.1.352`. Again:
`No session runs an older Claude Code than 2.1.352.`, exit 0.

### 6. Remote Control on mesh new

`mesh new gamma` / `mesh new delta` / `mesh new beta`: argv `[-n] [<name>] [--remote-control] [<name>]`.
`MESH_REMOTE_CONTROL=off mesh new eps --no-switch`: argv `[-n] [eps]`.

## Observations (not acceptance failures)

- Ended rows keep their last `claudeOutdated`, so they show `2.1.340↑` in CLAUDE. The notice and
  `mesh restart --outdated` count live sessions only, so nothing acts on them; a later change could drop the ↑ on ended rows.
- Right after `mesh restart` returns, `mesh ls` can show the new pid with the old version for about a second (the
  daemon's next pass reads the new exe); the restart's own result line already names the new version.
- With `U upgrade` added the key-hint line is cut at 160 columns (`… q qu…`), as other long hint lines are.
- Run hygiene: a shell alias named `mesh` defined next to the function broke the function in the interactive outer
  shell, so the first TUI start ran the installed `~/.local/bin/mesh` (against the private daemon); it was quit and the
  run used the worktree build from then on (`type mesh` checked). All results above are from the worktree build.
