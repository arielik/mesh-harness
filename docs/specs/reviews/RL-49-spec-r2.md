Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-49 spec review, round 2

Scope: `docs/specs/RL-49.md` at 3a959ea on `feat/aide-tmux` (the revision for review r1), against
the owner's request of 2026-12-17 (verbatim in the spec), the AC-19 run
(`docs/specs/reviews/RL-45-tmux-run.md`, "Run 2", O1 to O3), the lab observations L1, L3 and L4
(`docs/plans/2026-12-16-aide-programme.md`), review r1 (`docs/specs/reviews/RL-49-spec-r1.md`), and
the code at 3a959ea (the same code as `main` at 0.1.69). Reviewer: cold reviewer, 2026-12-17. I did
not write the spec or review r1. I checked all again; I did not take r1's results as given.

## Runs (Node 24.22.2, tmux 3.4)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: up to date.
- tmux checks on a private server only (`TMUX_TMPDIR` in the scratch folder, `-L rl49r2`). The
  person's tmux server and the box's daemon were not touched. The server was killed after each check.
  A client was attached with `script -qc "tmux -L rl49r2 attach -t work"`.
  - Sessions `mesh`, `work`, `zeta`; client on `work`; `new-session -d -s mesh-aide -n aide`;
    `switch-client -t <aide pane>`: client in `mesh-aide`, `#{client_last_session}` is `work`.
  - `set-option -t =mesh-aide detach-on-destroy previous`: **exit 1, `no such session: =mesh-aide`**.
    `set-option -t =mesh-aide: ...` and `set-option -t <pane> ...`: exit 0. See M1.
  - With the option set (`=mesh-aide:` form) to `previous`, then `kill-pane` of the aide pane: the
    client goes to **`mesh`**, not to `work`. With `off`: the client goes to **`zeta`**. With the
    default `on`: the client detaches. See M2.
  - `switch-client -c <client> -l` while the client shows `mesh-aide`: the client is in `work`.
  - `list-clients -t =mesh-aide: -F '#{client_name}'`: lists the client (exit 0).
  - `attach-session -t <aide pane>` from outside tmux, with a session `mesh` that has two windows:
    the client attaches to `mesh-aide`, window `aide`. REQ-TS-3 is correct.
  - `display-message -p -t %99 "#{session_name}\t#{window_name}"` (gone pane): exit 0, output one
    tab. REQ-TS-2 handles this form.

## What I checked and found correct

- The code facts of "The problem", REQ-TS-1 to REQ-TS-8 and the rollback text: `src/up.ts` 183,
  258, 268, 274-287; `src/mux/tmux.ts` 25, 48-54, 80, 86-95, 116-119; `src/daemon/aide-supervisor.ts`
  1-2, 81-82, 374, 383-386, 449-457, 467-468, 512-519, 626-663 (650), 678-700, 1086-1126, 1128-1190
  (1142, 1166); `src/daemon/daemon.ts` 224, 226, 692; `src/cli/aide-commands.ts` 20-29, 324-340,
  406-411; `src/cli/client.ts` 30, 260-273; `src/claude/version.ts` 12, 24;
  `src/daemon/aide-pin.ts:22`; `src/cli/tui/tui.ts` 17, 81-106, 873, 1247;
  `src/cli/mesh-commands.ts` 148-156, 873, 893; `src/daemon/aide-asks.ts:82`;
  `src/core/index.ts:34`.
- Part A on the daemon side: in `src/`, only `aideTmuxDeps` (`src/up.ts`) and `mesh run`
  (`src/cli/mesh-commands.ts`, out of scope) call `newSession`, `newWindow` or `bindReturnKey`. With
  REQ-TS-1, no daemon call names the session `mesh` or binds a key. The only remaining touch of
  `mesh` is `kill-pane` of a legacy aide pane, which the request asks for.
- The pane guard (REQ-TS-2) is stricter than today: a non-legacy launch needs session `mesh-aide` and
  window `aide`; a gone pane in either form is not killed. The only callers of `killAideWindow` are
  `AideSupervisor.killWindow` and the daemon wrapper, so `legacy` reaches every End path (stop,
  restart, the upgrade trigger at `aide-supervisor.ts:673`, idle stop, sweep, `killLost`). A dev
  version (`0.1.70-dev`) gives `NaN` in `compareVersions` and is not legacy: the safe side.
- The upgrade from 0.1.69: the old launch has `meshVersion` `0.1.69` (`addLaunchExt`, line 374), so
  End can still kill its pane in `mesh`. The cases in REQ-TS-2 are complete.
- REQ-TS-3: the jump needs no change; `switch-client` sets the client's last session (checked).
- REQ-TS-4: `beginRestart` clears `wantRestart` and sets `this.restart` before its first `await`;
  `tick` returns when `this.restart` is set (line 647). With the no-`await` rule the route and a tick
  cannot both begin a restart. `deliver` pastes before the reply, so AC-7 can see `working` and
  `restarting: you asked`.
- REQ-TS-8: `ASK_LIMITS` is used only in `src/daemon/aide-asks.ts`; the move to
  `src/core/aide-views.ts` keeps the module boundaries.
- r1 M1, N1 to N4 are fixed as the table says.

## Findings

### M1 (major): `set-option -t =mesh-aide` fails on tmux 3.4, so the r1 M2 fix never takes effect
REQ-TS-1 step 1 and AC-1 give the call `set-option -t =mesh-aide detach-on-destroy previous`. On
tmux 3.4 this exits 1 with `no such session: =mesh-aide` (checked above). `set-option -t` takes a
target pane, and the form `=name` with no `:` does not resolve there (`has-session -t =name` does,
because it takes a target session). So every start logs the warning, the option is never set, and a
person who looks at the aide is detached from tmux at each End: the break that r1 M2 asked to fix.
A fake-tmux test (AC-1) asserts the broken text and passes. Review r1 checked the form
`set-option -t mesh-aide` (no `=`), which works, but is not what the spec writes.
Fix: use `-t =mesh-aide:` (the form that `newWindow` uses, exit 0 checked) or the new pane id, in
REQ-TS-1 and AC-1; or replace the option as M2 says. Add to AC-14 a check that the option (or its
replacement) is in effect on a real tmux (`show-options -t =mesh-aide: detach-on-destroy`).

### M2 (major): `detach-on-destroy previous` is alphabetical, not the person's last session
REQ-TS-1 says that with `previous` "tmux moves the client to the session it showed before, which is
also the session that `prefix + L` gives". This is not what tmux does. `man tmux` (3.4): "If previous
or next, the client is switched to the previous or next session in alphabetical order." `off` gives
"the most recently active of the remaining sessions", which is also not the client's own last
session. Checked above: a client that jumped from `work` goes to `mesh` with `previous` and to
`zeta` with `off`. r1 checked with two sessions only (`mesh` and `mesh-aide`), where the alphabetical
previous is the session the client came from by chance.
For the owner this is the case that matters: they keep their own session `mesh`, which sorts just
before `mesh-aide`. A person who jumps to the aide from any other session and is there at a restart
or stop lands in `mesh`, not where they were, and `prefix + L` then does not lead back. The request
says that after a jump `prefix + L` must take the person back. REQ-TS-9's guide sentence ("tmux takes
you back to your last session") is then also wrong.
Fix (one of):
- Before `kill-pane` of an aide pane in `mesh-aide`, move each client that shows that session back
  to its own last session: `list-clients -t =mesh-aide: -F '#{client_name}'`, then for each
  `switch-client -c <client> -l` (checked above: the client is in `work`). A client with no last
  session (it attached with `mesh aide` from outside tmux) gets an error and then detaches at the
  kill, as tmux does for any last session. This changes no option, no key and no other session. Keep
  `detach-on-destroy` at the default, or set it with the `=mesh-aide:` form only as a fallback for a
  crash or Ctrl+C in the aide (where the daemon does not run the kill), and say which.
- Or keep `previous` (with the M1 fix) and state the real behaviour (alphabetical order) in the
  spec and the guide, and accept that a person can land in `mesh`. I do not recommend this: it does
  not meet the request.
In both cases: correct the REQ-TS-1 bullet and the REQ-TS-9 guide sentence; give AC-14 three
sessions (`mesh`, one that sorts after `mesh-aide`, and the session the person jumps from) so that
the check cannot pass by alphabetical chance; and add an AC with fake tmux for the client move if you
take the first option. A crash or Ctrl+C in the aide (no daemon kill) must also be described.

### M3 (major): the 90 s wait does not cover the longest start path that the spec computes
REQ-TS-5 must cover the longest End and start path. Its start sum (73 s) leaves out two calls:
- the `set-option` call that REQ-TS-1 adds (10 s, `src/mux/tmux.ts:25`);
- the placeholder after the window opens: `this.deps.placeholder` is `Daemon.launch`
  (`src/daemon/daemon.ts:696`), which runs `checkLaunches` (`daemon.ts:2477-2482`), `paneText` with
  `paneExists` and `capture-pane`: 20 s per launching pane. Review r1 named this item, but its sum
  (73 + 20 = 93 s) is above 90 s, not below.
The start path is then 20 + 20 + 3 + 40 + 20 = 103 s, and `restart` without a role session runs the
same path (`restartRoute` falls back to `startRoute`). If M2's first option is taken, End adds
`list-clients` and one `switch-client` per client (20 s or more) to stop and to the lost-window part
of start. So `AIDE_STATE_TIMEOUT_MS = 90_000` does not cover the path, against the spec's own
reasoning.
Fix: compute the sums again with the calls of this spec, and set the wait above the largest (for
example 150 s), or bound the new calls. Change the REQ-TS-5 printed text and AC-9 to the new number.

### N1 (minor): the O3 message names the default tmux server only
REQ-TS-6 tells the person to run `tmux attach -t <pane>`. `jump` runs only when `TMUX` is set, and
the server can be a private one (`mine.socketPath`, for example a `-L` socket). The message for "not
inside tmux" (`src/cli/tui/tui.ts:97-100`) already adds `-S <socket>` when the session has one. Use
the same form: `tmux -S <socket> attach -t <pane>` when `s.tmuxSocket` is set. AC-10 can assert it.

### N2 (minor): a session `mesh-aide` made between `has-session` and `new-session`
When `has-session` says no and the person (or a second start) makes `mesh-aide` before
`new-session`, `new-session` fails with `duplicate session` and the start fails with
`the aide window did not open`. The window could open with `newWindow` in that case. This is rare;
either handle it (one retry as step 2) or say in REQ-TS-1 that the start fails and the next start
works.

### N3 (minor): the rollback text and M2
"Rolling back is safe" says an older daemon can End a launch of this release. Also say that an
older daemon does not move clients back (M2) and does not set or clear any `mesh-aide` option, so
after a rollback a person who watches the aide at End is detached, as today.

## Summary

Part A is sound on the daemon side for the session `mesh`: no daemon call names `mesh` except the
legacy kill the request asks for, no key is bound, the pane guard is stricter, and an aide of 0.1.66
to 0.1.69 can still be ended. Part B (O1, L1, L4) is correct and testable. Three items must change
before approval: M1 (the `set-option` target fails on tmux 3.4, so the fix for r1 M2 never takes
effect), M2 (`previous` is alphabetical, so a person who watches the aide at End lands in the
owner's session `mesh`, not where they were), and M3 (the 90 s wait is below the longest start
path). N1 to N3 are small and can be fixed in the same round.
