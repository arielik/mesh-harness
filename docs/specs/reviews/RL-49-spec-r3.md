Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-49 spec review, round 3

Scope: `docs/specs/RL-49.md` at 24f9fdb on `feat/aide-tmux` (the revision for review r2), against
the owner's request of 2026-12-17 (verbatim in the spec), the AC-19 run
(`docs/specs/reviews/RL-45-tmux-run.md`, "Run 2", O1 to O3), the lab observations L1, L3 and L4
(`docs/plans/2026-12-16-aide-programme.md`), reviews r1 and r2, and the code at 24f9fdb (the same
code as `main` at 0.1.69). Reviewer: cold reviewer, 2026-12-17. I did not write the spec or the
earlier reviews. I checked all again.

## Runs (Node 24.22.2, tmux 3.4)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: up to date.
- tmux checks on a private server only (`TMUX_TMPDIR` in the scratch folder, `-L rl49r3` and
  `-L rl49r3b`). The person's tmux server and the box's daemon were not touched. Each server was
  killed after the check.
  - Sessions `mesh`, `work`, `zeta`, then `new-session -d -s mesh-aide -n aide`:
    `set-option -t =mesh-aide: detach-on-destroy off` exits 0, and `show-options -t =mesh-aide:
    detach-on-destroy` gives `off`. The r2 M1 fix is correct.
  - `display-message -p -t <aide pane> "#{session_name}\t#{window_name}\t#{session_windows}"`:
    `mesh-aide\taide\t1`. For a gone pane (`%99`): exit 0, output `\t\t\n`. REQ-TS-2 is correct.
  - `list-clients -t =mesh-aide: -F "#{client_name}"`: exit 0.
  - `switch-client -t <pane>` with `TMUX` set and no client attached: exit 1, stderr
    `no current client`. REQ-TS-6 is correct.
  - `new-session -d -s mesh-aide` when it exists: exit 1, `duplicate session: mesh-aide`. REQ-TS-1
    step 3 is correct.
  - A window made as the aide's is (`new-session -d -s mesh-aide -n aide /usr/bin/env -u FOO sleep
    1000`, so `env` execs the program as `aideWindowArgv` does), then `kill -TERM <pane_pid>`:
    after 0.5 s, `display-message` on the pane gives `\t\t` (gone) and `has-session -t =mesh-aide`
    exits 1. The pane and the session end when the program exits on SIGTERM. See M1.

## What I checked and found correct

- The code facts of "The problem", REQ-TS-1 to REQ-TS-8 and the rollback text: `src/up.ts` 183-184,
  258-288; `src/mux/tmux.ts` 25, 48-54, 79-95, 116-119; `src/daemon/aide-supervisor.ts` 1-2,
  81-82, 215-242, 330-401, 449-457, 460-478, 503-519, 626-700, 831-860, 1086-1190;
  `src/daemon/daemon.ts` 223-226, 688-696, 2466-2482; `src/cli/aide-commands.ts` 20-29, 324-340,
  395-418; `src/cli/client.ts` 30, 64-80, 260-273; `src/cli/tui/tui.ts` 81-106, 873, 1247;
  `src/cli/mesh-commands.ts` 148-156, 873-916; `src/claude/version.ts` 12-26;
  `src/claude/aide.ts` 50-53; `src/daemon/aide-asks.ts` 82-89.
- Part A, the session `mesh`: in `src/`, only `aideTmuxDeps` and `mesh run` (out of scope) call
  `newSession`, `newWindow` or `bindReturnKey`. With REQ-TS-1 no daemon call names the session
  `mesh` or binds a key. The only remaining touch of `mesh` is `kill-pane` of a legacy aide pane,
  which the request asks for. The owner's tmux problem (windows added to and killed in their own
  session `mesh`, and the key `m`) is solved.
- The pane guard (REQ-TS-2) is stricter than today: a non-legacy launch needs session `mesh-aide` and
  window `aide`; a gone pane in either form is not killed. All End paths (stop, restart, the upgrade
  trigger, idle stop, sweep, `killLost`, `load` at line 237-242, the pin move) reach the pane only
  through `AideSupervisor.killWindow`, so `legacy` reaches all of them.
- The upgrade from 0.1.69: each supervised launch since 0.1.66 has `meshVersion`
  (`addLaunchExt`, line 374), so End can still kill its pane in `mesh`.
- REQ-TS-3: the jump needs no change; `attach-session -t <pane>` attaches to the pane's session.
- REQ-TS-4: `beginRestart` clears `wantRestart` and sets `this.restart` before its first `await`;
  `idleMoment` needs `!this.delivering`, so the `deliver()` in `beginRestart` runs. The reply is
  `working` with `restarting: you asked`. `stateSub` prints the reason only when the status state
  equals the reply state; that holds in the cases of AC-7 and AC-8.
- REQ-TS-5: `DaemonClient.call` uses `fetch` with `AbortSignal.timeout`; undici's own header and
  body timeouts are 300 s, above 150 s. The daemon's local server sets no request timeout.
- REQ-TS-8: `ASK_LIMITS` is used only in `src/daemon/aide-asks.ts`; the move to
  `src/core/aide-views.ts` keeps the module boundaries.
- REQ-TS-9: the docs that name the aide in session `mesh` are `docs/guide/aide.md:108`,
  `src/cli/mesh-commands.ts:153`, `src/up.ts:257-265`, `src/daemon/aide-supervisor.ts:2` and
  `src/daemon/daemon.ts:223`; all are in the list. `README.md:31` and `docs/guide/howto.md:70` name
  `prefix + m` of `mesh run`, which stays. The 0.1.66 entry of `operations.md` is history.
- r2 M1, M3, N1 to N3 are fixed as the table says.

## Findings

### M1 (major): for a bound aide the client move never runs; the pane is gone before `killAideWindow`
REQ-TS-2 moves the clients of `mesh-aide` back in `killAideWindow`, "before `killPane`", and only
when `paneWhere` finds the pane in (`mesh-aide`, `aide`). But `end`
(`src/daemon/aide-supervisor.ts:460-478`) first sends SIGTERM to Claude and waits up to
`endGraceMs` until the role session ends, and only then calls `killWindow`. The window runs
`env ... claude` (`aideWindowArgv`, `src/claude/aide.ts:50-53`; `env` execs Claude), and the code
sets no `remain-on-exit`. So when Claude exits on SIGTERM, tmux closes the pane, and when it is the
only window, the session `mesh-aide` ends (checked above with `sleep`). Then `paneWhere` gives a gone
pane, `killAideWindow` returns false, and no client is moved. The client follows the fallback
`detach-on-destroy off` (the most recently active other session, which r2 showed is `zeta`, not
`work`).
This is the case of every End of a bound aide: `mesh aide restart` (`finishRestart` → `end`),
`mesh aide stop` (`stopRunning` → `end`), the idle stop, the upgrade restart and the pin move. The
move runs only for a pending launch (no pid) or a Claude that ignores SIGTERM for 5 s. So r2 M2 is
still not fixed for the paths that matter: after a restart or stop, `prefix + L` does not lead back.
AC-15 tests `killAideWindow` with a live fake pane and passes; AC-14 (manual) would fail at
"after `mesh aide restart` it is in `work`".
Fix: move the clients before the first signal. For example a new dep `releaseAideClients(pane,
socket)` (same server, same guard: `paneWhere` gives `mesh-aide`, `aide`, and 1 window; never for a
legacy pane) that `end` calls before `this.deps.signal`, and keep the call in `killAideWindow` for
the pending case. Add a supervisor-kit AC: for a bound launch, the order of calls is
`list-clients`/`switch-client` before the SIGTERM. Then compute the REQ-TS-5 stop sum again (the
move adds `paneWhere` 10 s + `list-clients` 3 s + `switch-client` 12 s before the grace; 150 s still
covers it). Correct the REQ-TS-1 bullet "An End that the daemon runs" and REQ-TS-9's guide sentence
if the text changes.

### N1 (minor): the start sum leaves out the End of the pin move
REQ-TS-5 says the largest sum is 118 s. `startOnce` can also End the new launch when the pin moved
while the start ran (`src/daemon/aide-supervisor.ts:398-402`: `this.end(l, movedEnd(moved))`), which
adds the End grace and the kill (5 s + 35 s, more with M1's move). The path is then about 158 s,
above 150 s. It is rare and the CLI prints "may still complete", so this is minor. Either name it as
a known case above the wait, or raise the wait (for example 180 s).

## Summary

Part A solves the owner's problem with the session `mesh`: the daemon no longer adds windows to,
kills windows in, or makes that session, and binds no key; the kill guard is stricter, and an aide
of 0.1.66 to 0.1.69 can still be ended. The tmux facts of r2's fixes are correct on tmux 3.4. Part B
(O1 to O3, L1, L4) is correct and testable. One item must change before approval: M1, the client
move runs after Claude has exited and the pane is gone, so for a bound aide the person is not taken
back to their last session at restart or stop. N1 can be fixed in the same round.
