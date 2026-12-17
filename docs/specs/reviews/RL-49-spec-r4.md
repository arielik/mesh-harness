Author-role: reviewer

Verdict: APPROVED

# RL-49 spec review, round 4

Scope: `docs/specs/RL-49.md` at 4466c10 on `feat/aide-tmux` (the revision for review r3), against
the owner's request of 2026-12-17 (verbatim in the spec), the AC-19 run
(`docs/specs/reviews/RL-45-tmux-run.md`, "Run 2", O1 to O3), the lab observations L1, L3 and L4
(`docs/plans/2026-12-16-aide-programme.md`), reviews r1 to r3, and the code at 4466c10 (the same
code as `main` at 0.1.69; the branch changes only docs). Reviewer: cold reviewer, 2026-12-17. I did
not write the spec or the earlier reviews. I checked all again.

## Runs (Node 24.22.2, tmux 3.4)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: up to date.
- tmux checks on a private server only (`TMUX_TMPDIR` in the scratch folder, `-L rl49r4` and
  `-L rl49r4b`). The person's tmux server and the box's daemon were not touched. Each server was
  killed after the check.
  - Sessions `mesh`, `work`, `zeta`, and `mesh-aide` with one window `aide` that runs
    `/usr/bin/env sleep 1000`; `set-option -t =mesh-aide: detach-on-destroy off` exits 0.
  - A real client (`script -qfc "tmux -L rl49r4 attach -t work"`) in `work`. `switch-client -c
    <client> -t <aide pane>` moves it to `mesh-aide`, and `#{client_last_session}` is then `work`.
    `list-clients -t =mesh-aide: -F "#{client_name}"` lists that client. `switch-client -c <client>
    -l` exits 0 and the client is in `work` again. This is the client move of REQ-TS-2
    (`moveClientsBack`), and the `prefix + L` claim of REQ-TS-3. Review r3 did not run these two
    calls with a real client; they work as the spec says.
  - `display-message -p -t <pane>` with real tab characters in the format gives
    `mesh-aide<TAB>aide<TAB>1`; for a gone pane (`%99`) exit 0 and two tabs. Note for the
    implementer: tmux does not expand the two characters `\t` in a format, so the code must pass real
    tabs (a JS string `"...\t..."` does). The spec's `\t` means a tab character.

## What I checked and found correct

- The code facts of "The problem", REQ-TS-1 to REQ-TS-9, the rollback text and the line numbers:
  `src/up.ts` 257-288; `src/mux/tmux.ts` 22-26, 48-54, 79-95, 104-119; `src/daemon/aide-supervisor.ts`
  1-2, 81-82, 153, 227-250, 360-406, 449-478, 500-519, 587-608, 626-700, 831-865, 1086-1190;
  `src/daemon/daemon.ts` 218-228, 680-696; `src/cli/aide-commands.ts` 20-29, 324-340, 395-418;
  `src/cli/client.ts` 25-32, 64-82, 258-273; `src/cli/tui/tui.ts` 81-106;
  `src/cli/mesh-commands.ts` 148-156, 873-921; `src/daemon/aide-asks.ts` 5, 82-89;
  `src/core/index.ts` 34; `src/claude/version.ts` 12-18.
- Part A, the owner's tmux problem. In `src/`, only `aideTmuxDeps` (`src/up.ts:274-282`) and
  `mesh run` (`src/cli/mesh-commands.ts:890-901`, out of scope) call `newSession`, `newWindow` or
  `bindReturnKey`. After REQ-TS-1 the daemon makes no session `mesh`, adds no window to it, and binds
  no key; `tuiArgv` goes away. The only daemon call that can name a pane in `mesh` is `kill-pane` of
  a legacy aide pane (only with `legacy` true), which the request asks for. The client move never
  runs for a pane in `mesh`. The CLI's `=mesh` attach (`src/cli/aide-commands.ts:411`) becomes
  `attach-session -t <pane>`. No other `src/` code names the session `mesh` for the aide. The
  problem is solved.
- r3 M1 is fixed. `end` (`src/daemon/aide-supervisor.ts:460-478`) calls `releaseAideClients` before
  the first `signal`, in the branch with a live Claude, so the move runs while the pane is still
  there. The list of End paths is complete: every `this.end(` call (lines 403, 505, 605, 658, 708,
  1046, 1071) goes through `end`, and the two direct `killWindow` calls (243, 515) are for launches
  with no live Claude, where `killAideWindow` moves the clients before `killPane`. AC-17 and AC-18
  test the order of the calls, and AC-14 checks it on a real tmux with a real Claude.
- The pane guard (REQ-TS-2) is stricter than today: session and window must both match, a gone pane
  in either tmux form is not killed, and `legacy` is the only way to kill a pane in `mesh`. The RL-45
  safety rule (kill only the aide's pane) is kept.
- The upgrade from 0.1.66 to 0.1.69: every supervised launch has `meshVersion`
  (`addLaunchExt`, line 374), so `legacy` is true for it, and the upgrade restart, `mesh aide stop`
  and `killLost` can kill its pane in `mesh`. `compareVersions` handles `0.1.69` against `0.1.70`.
- REQ-TS-4 (O1): `beginRestart` clears `wantRestart` and sets `this.restart` before its first `await`
  (line 683-698); `idleMoment` includes `!this.delivering`, so the `deliver()` of `beginRestart` runs.
  The status reason line (after line 1142) is correct, and `stateSub` prints the reason only when the
  two state words agree, which holds in AC-7 and AC-8.
- REQ-TS-5 (O2): the choice of a longer wait is justified from the code (the reply is the final
  state). The sums include the client move of r3 M1. Only the CLI calls `aideStart`, `aideStop` and
  `aideRestart`, so the 150 s wait does not block the TUI.
- REQ-TS-6 (O3), REQ-TS-7 (L1), REQ-TS-8 (L4): correct and testable; the `ASK_LIMITS` move keeps
  the module boundaries.
- REQ-TS-9: all docs and comments that name the aide in session `mesh` are listed
  (`docs/guide/aide.md:108`, `src/cli/mesh-commands.ts:153`, `src/up.ts:257-265`,
  `src/daemon/aide-supervisor.ts:2`, `src/daemon/daemon.ts:223`). `docs/guide/install.md` names no
  session. Old review files stay.
- r3 N1 is fixed (the known cases above the wait).

## Findings

No major findings.

### N1 (minor): the O3 text for the aide is not exact
REQ-TS-6 gives the aide form as `... or run: mesh aide`. It does not say if `mesh aide` replaces the
`tmux <server>attach -t <pane>` part or comes after it. AC-10 says only "it names `mesh aide`". The
implementer can choose; write the full aide text in REQ-TS-6 when the code is written. Also, the
same message from `mesh aide` itself (`src/cli/aide-commands.ts:407`) tells the person to run the
command they just ran; for that caller, the `tmux ... attach -t <pane>` form is the useful one.

### N2 (minor): the order of the ACs
AC-17 and AC-18 come before AC-16. Put them in number order.

## Summary

The spec solves the owner's problem: the supervised aide runs in its own session `mesh-aide`, and the
daemon no longer adds windows to, kills windows in, or makes the session `mesh`, and binds no key.
The kill guard is stricter, an aide of 0.1.66 to 0.1.69 in `mesh` can still be ended, and a person
who jumped to the aide goes back to their last session at each End that the daemon runs (checked on
tmux 3.4 with a real client). O1 to O3, L1 and L4 are correct and testable. The two minor findings
can be fixed in the implementation.
