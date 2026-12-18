# RL-56 manual acceptance run (plan section 8)

Date: 2026-12-18. Branch `feat/tui-tmux` at 1c0e6a3, built with `pnpm build` (Node 24.22.2), run as
`node dist/main.mjs`. Plan: `docs/plans/2026-12-18-tui-tmux-sessions.md` section 8. tmux 3.4.

## Isolation

Everything ran in a scratch folder `S=$(mktemp -d /tmp/claude-1015/rl56run.XXXXXX)`, removed at the end.

| What | How |
|---|---|
| tmux "default" server | `TMUX_TMPDIR=$S/tmuxtmp` on every mesh and tmux command, so the default socket was `$S/tmuxtmp/tmux-1015/default` |
| the outer terminal | `tmux -L rl56outer new-session -d -s outer -x 160 -y 45 "env -u TMUX bash --norc"` (same `TMUX_TMPDIR`), driven with `send-keys` and read with `capture-pane -p`; `TMUX` and `TMUX_PANE` unset in it (a plain terminal) |
| mesh daemon | a private `mesh up --no-solo` with `MESH_CONFIG_DIR=$S/cfg`, `MESH_STATE_DIR=$S/state`, `HOME=$S/home`, XDG dirs under `$S/home`, `MESH_BACKFILL=off`, `MESH_UPDATE_CHECK=off`; hand-written `$S/cfg/daemon.json`: port 54639 (free), a scratch key, `notify: false`, `autopilot: off`, `assignments: off`, `updateCheck: false` |
| Claude | `MESH_CLAUDE_BIN=$S/fakeclaude` (prints `FAKE CLAUDE in $PWD (args: ...)`, then `sleep 3600`; `--version` prints a version); `$S/bin/claude` first on `PATH`, a shim that answers `claude agents` with `[]` (the daemon's agent list calls `claude` by name, not `MESH_CLAUDE_BIN`) |
| Claude trust state | `CLAUDE_CONFIG_DIR=$S/claudecfg`; `$S/claudecfg/.claude.json` trusts `work`, `work/alpha-proj`, `work/alpha-proj/sub1`, `work/beta`, `somewhere`; it has no entry for `work/untrusted-one` |

Folders: `$S/work/{alpha-proj/sub1,beta,untrusted-one}`, `$S/somewhere`. The TUI ran from `$S/work`.

Cleanup: `tmux kill-server` on the private default server and on `-L rl56outer`, `kill` of the private
daemon (its pid only), `rm -rf $S`; `ps` showed nothing left. The owner's tmux server, sessions and
mesh daemon were not touched.

## Results

| # | Item | Result |
|---|---|---|
| 1 | `mesh` with no tmux → TUI in session `mesh`; detach, `mesh` again → same TUI | pass |
| 2 | `MESH_TMUX=off mesh` and `mesh --no-tmux` → TUI in place | pass |
| 3 | `N`, filter, Enter → Claude in the folder, session `<folder>-xxxx`, `prefix + m` back, listed | pass |
| 4 | `N`, →, ←, Enter on `.` → Claude in the TUI's folder | pass |
| 5 | `N` on an untrusted folder → status line says Claude asks about trust | pass (status line); the "trust question first" half is n/a, see below |
| 6 | `mesh new ../somewhere --no-switch` → session name and attach line | pass |
| 7 | `n` on a session still looks for a ready step | pass |

## Details

### 1. Auto-tmux at start

`tmux ls` in the outer pane before: `error connecting to $S/tmuxtmp/tmux-1015/default (No such file or directory)`, `TMUX=[]`.
Typed `mesh`. Screen:

```
mesh 0.1.75 · ghost2
  No Claude Code sessions yet. Start one with `claude` or `mesh run <repo>`.
⏎ jump · N new · s say · a autopilot · L labels · n next step · c columns · ...
[mesh] 0:mesh*                                              "arthas" 16:41 18-Dec-26
```

From outside: `tmux ls` → `mesh: 1 windows (created ...) (attached)`; `list-windows -a` → `mesh:0 mesh node`.
`C-b d` → `[detached (from session mesh)]`, back at the shell. `mesh` again → the same TUI;
`list-windows -a` still only `mesh:0 mesh node` (pane `%0`, one pane), no second `mesh` window.

### 2. Off switches

Detached, then `MESH_TMUX=off mesh`: the TUI drew in the outer pane itself (no tmux status line; the
outer pane's `pane_current_command` was `node`), `tmux ls` showed session `mesh` not attached. `q`.
`mesh --no-tmux`: the same. `q` → back at the shell.

### 3. N, filter, Enter

`mesh` (re-attaches), `N`:

```
New Claude session in: $S/work
filter: ▏
› .  start here (work)
  ..
  alpha-proj
  beta
  untrusted-one
⏎ start · → open · ← up · type to filter · N or Esc back
```

Typed `alph` → `› alpha-proj` selected. Enter:

```
FAKE CLAUDE in $S/work/alpha-proj (args: -n alpha-proj)
[alpha-pro0:alpha-proj*
```

`tmux ls` → `alpha-proj-nzv6: 1 windows ... (attached)` and `mesh: 1 windows`; its pane's path is
`$S/work/alpha-proj`. `C-b m` → the TUI, which lists it (`WORKING (1)`, `◐ alpha-proj alpha-proj starting Claude…`)
with the status line `started alpha-proj-nzv6 in $S/work/alpha-proj; prefix + m comes back` (no trust note: the folder is trusted).

### 4. Browse and start here

`N`, Down, Down (cursor on `alpha-proj`), → : `New Claude session in: $S/work/alpha-proj` with `.`, `..`, `sub1`.
← : back to `$S/work`, cursor on `alpha-proj`. Up, Up → `› .  start here (work)`. Enter →
`FAKE CLAUDE in $S/work (args: -n work)`, session `work-n209`, pane path `$S/work`. `C-b m` → listed
(`WORKING (2)`), status `started work-n209 in $S/work; prefix + m comes back`.

### 5. Untrusted folder

`N`, `unt`, Enter → `FAKE CLAUDE in $S/work/untrusted-one (args: -n untrusted-one)`, session
`untrusted-one-2cxc`. `C-b m` → status line:
`started untrusted-one-2cxc in $S/work/untrusted-one; prefix + m comes back · Claude asks whether you trust this folder first`.
The trusted folders of items 3 and 4 did not get this note. The trust check read the scratch state through
`CLAUDE_CONFIG_DIR`.

n/a part: "Claude's trust question is the first thing shown" is Claude Code's own screen; this run never
starts the real Claude. What mesh controls is checked: the new pane's first and only program is the Claude
binary (`FAKE CLAUDE ...` is the first output of the pane, with no wrapper before it).

### 6. `mesh new` from a shell

Detached; in the plain shell in `$S/work`:

```
$ mesh new ../somewhere --no-switch; echo exit=$?
Started claude in $S/somewhere as tmux session "somewhere-tj8h" (%4).
Attach with: tmux attach -t somewhere-tj8h
exit=0
```

`tmux ls` lists `somewhere-tj8h` (pane path `$S/somewhere`, running the fake Claude); the TUI listed it after.

### 7. `n` still means next step

`mesh`, cursor on the first session, `n` → status line `not logged in to a hub; run: mesh login` (the private
daemon has no hub, so there is no step to find; the daemon log shows the next-step request failing with that
error). The new-session panel did not open and no tmux session was added (`tmux ls` unchanged).

## Observation (not an acceptance failure)

The TUI reads one key per input chunk (all panels, as before RL-56). When two arrow keys arrive in one chunk
(here `tmux send-keys Down Down` in one call), the `N` panel adds the rest of the escape text to the filter
(`filter: [B[B`). Keys sent one at a time, as typed, work. A later change could split a chunk into keys.
