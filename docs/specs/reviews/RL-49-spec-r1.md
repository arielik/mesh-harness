Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-49 spec review, round 1

Scope: `docs/specs/RL-49.md` at 4c05dd8 on `feat/aide-tmux`, against the owner's request of
2026-12-17 (verbatim in the spec), the AC-19 run (`docs/specs/reviews/RL-45-tmux-run.md`, "Run 2",
O1 to O3), the lab observations L1, L3 and L4 (`docs/plans/2026-12-16-aide-programme.md`), and the
code at 4c05dd8 (the same code as `main` at 0.1.69). Reviewer: cold reviewer, 2026-12-17. I did not
write the spec. This is the first review of RL-49; no earlier review exists.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm install --frozen-lockfile`: up to date.
- `corepack pnpm boundaries`: no violations (293 modules).
- `corepack pnpm vitest run test/aide-session.test.ts`: 80 passed.
- tmux 3.4 on a private server (`TMUX_TMPDIR` in the scratch folder, `-L rl49rev`). The person's tmux
  server and the box's daemon were not touched. The server was killed after each check.
  - `switch-client -t %1` with no client attached: exit 1, stderr `no current client`. REQ-TS-6 is
    correct.
  - `display-message -p -t %1 "#{session_name}\t#{window_name}"`: `mesh-aide<TAB>aide`.
  - The same call on a gone pane (`%99`): **exit 0**, output `<TAB>` (two empty fields). See N1.
  - `kill-pane` of the only pane of `mesh-aide`: tmux removes the session. REQ-TS-1 is correct.
  - A client attached (through `script`) to session `mesh`, then `switch-client -t <aide pane>`:
    the client is in `mesh-aide`, `#{client_last_session}` is `mesh`. REQ-TS-3 is correct.
  - Then `kill-pane` of the aide pane: **the client detaches from tmux** (`list-clients` is empty;
    the server default `detach-on-destroy` is `on`). See M2.
  - The same with `set-option -t mesh-aide detach-on-destroy previous` before the jump: after
    `kill-pane`, the client is back in `mesh`. The global value stays `on`.

## What I checked and found correct

- Every line reference of "The problem" and of REQ-TS-1 to REQ-TS-7 matches the code (`src/up.ts`
  258, 274-287, 183; `src/mux/tmux.ts` 25, 48-54, 80, 86-95, 116-119; `src/daemon/aide-supervisor.ts`
  1-2, 81, 374, 385, 449-457, 467-468, 512-519, 626-663, 678-700, 1092-1100, 1128-1190, 1142, 1166;
  `src/daemon/daemon.ts:224`; `src/cli/aide-commands.ts` 20-29, 324-340, 406-411; `src/cli/client.ts`
  30, 260-273; `src/claude/version.ts` 12, 24; `src/daemon/aide-pin.ts:22`; `src/cli/tui/tui.ts` 17,
  81-106; `src/cli/mesh-commands.ts` 148-156, 873, 893). `ASK_LIMITS` is at `aide-asks.ts:82`, not 81.
- Part A, the daemon side: with REQ-TS-1 and REQ-TS-2, no call of the daemon names the session
  `mesh` or binds a key, except `kill-pane` of a legacy aide pane, which the request asks for. The
  only callers of `killAideWindow` are `AideSupervisor.killWindow` (`aide-supervisor.ts:453`) and the
  daemon's dep wrapper (`daemon.ts:692`), so the `legacy` rule covers every End path: stop, restart
  (also the upgrade trigger `mesh was upgraded to ...`, `aide-supervisor.ts:673`), idle stop, the
  sweep of an expired launch, and `killLost`.
- The safety rule of RL-45 is not weakened: a non-legacy launch now needs session `mesh-aide` and
  window `aide`, which is stricter than today. A legacy launch keeps today's rule plus a session
  check. A dev version that `compareVersions` cannot read (`0.1.70-dev` gives `NaN`) is not legacy,
  which is the safe side.
- The upgrade from 0.1.69: the old launch carries `meshVersion` `0.1.69` (`addLaunchExt`,
  `aide-supervisor.ts:374`), so End can kill its pane in `mesh`. The aide is not left without an End.
- REQ-TS-4: `beginRestart` clears `wantRestart` and sets `this.restart` before its first `await`, and
  `tick` checks `this.restart` before the trigger, so a route and a tick cannot both begin a
  restart, provided the route has no `await` between its check and the call (N4). Case 1 also fixes
  a fault of today: `wantRestart` set during a running restart stays true and gives a second restart
  `you asked` at the next tick.
- REQ-TS-5: the choice of a longer timeout is justified from the code. The 45 s and 73 s sums agree
  with the timeouts in the code. The placeholder adds `checkLaunches` (`daemon.ts:2477`, two tmux
  calls per launching pane, 20 s), which 90 s still covers.

## Findings

### M1 (major): REQ-TS-8 needs an import that the module boundaries forbid
REQ-TS-8 builds the help line in `src/cli/aide-commands.ts` from `ASK_LIMITS` in
`src/daemon/aide-asks.ts`. `.dependency-cruiser.cjs` lets `cli` import only `protocol`, `core`,
`claude`, `opencode`, `mux` and `auth`; no file of `src/cli` imports `src/daemon` today. As written,
the implementation fails `pnpm boundaries` (part of `pnpm check`), so AC-12 cannot pass with a green
check.
Fix: move `ASK_LIMITS` to a module both may import (for example `src/core/aide-views.ts`, which
`aide-asks.ts` imports already, or `src/protocol`), keep `aide-asks.ts` using it from there, and say
so in REQ-TS-8 and in the implementation plan. Correct the line to 82.

### M2 (major): the aide's own session detaches a person who looks at the aide
REQ-TS-1 says that tmux removes the session `mesh-aide` when the aide's window closes, and calls
this expected. It does not say what happens to a tmux client that shows the aide at that moment.
With the default `detach-on-destroy on` (checked above, tmux 3.4), that client **detaches from
tmux**. This happens at each End while the person looks at the aide: `mesh aide restart` (the person
jumps to the aide to watch the restart), `mesh aide stop`, the idle stop, a crash, and Ctrl+C in the
aide. The same applies to a person who attached with `mesh aide` from outside tmux. Today the aide
window is one of several windows of `mesh`, so the client moves to another window and stays. This
is a new break of the person's tmux use, of the same kind the owner reports, and AC-1 to AC-14 do
not find it (AC-14 checks only the session `mesh`).
Fix (one of):
- After `new-session`, set the session option on that session only:
  `set-option -t =mesh-aide detach-on-destroy previous` (not `-g`, so no server-wide change). A
  client then goes back to the session it came from, which also matches `prefix + L`. A failure of
  this call (an older tmux without `previous`) is logged and ignored. Add the call to AC-1 (and not
  to AC-2, or also there when the session exists, as you choose), state that it is a session option
  and not a key binding or a global option, and add a step to AC-14: a client that jumped to the
  aide is in `mesh` again after `mesh aide restart` and after `mesh aide stop`.
- Or keep a second window in `mesh-aide` so the session never ends. I do not recommend this: it
  leaves a session that the daemon must own and clean.
Also add the sentence to `docs/guide/aide.md`: when the aide ends while you look at it, tmux takes
you back to your last session.

### N1 (minor): a gone pane gives exit 0 and two empty fields, not a failure
On tmux 3.4, `display-message -p -t %99 "#{session_name}\t#{window_name}"` exits 0 and prints a tab
(checked above). So `paneWhere` returns `{session: "", window: ""}`, not undefined. The kill rule is
still safe (it needs a positive match), but REQ-TS-2's text and `fakeTmux` (which returns exit 1 for
an unknown pane) model only the other form. Say that empty fields count as "not the aide's", and
add the exit-0 empty form to AC-4.

### N2 (minor): AC-10 needs a runner seam in `jump`
`jump` (`src/cli/tui/tui.ts:81`) calls `jumpToPane(s.pane, mine)` with no runner; the TUI tests have
no way to give a fake `switch-client` today. Name the seam (an optional `runner` parameter of
`jump`, or a fake `tmux` on `PATH` in the test), so AC-10 is testable as written.

### N3 (minor): the `legacy` parameter changes two more types
`killAideWindow(pane, socket, legacy)` also changes the dep type at
`src/daemon/aide-supervisor.ts:82`, the optional dep at `src/daemon/daemon.ts:226` and the wrapper
at `src/daemon/daemon.ts:692`. The spec names only the `tuiArgv` change of these places. Also drop
the imports that become unused in `src/up.ts` (`bindReturnKey`, and `windowName` once `paneWhere`
replaces it there), or lint fails.

### N4 (minor): REQ-TS-4, case 3 can print `idle`, and the route must not await before the call
- The idle moment also fails when the role session is idle but a proposal is held
  (`deps.held`), an ask is being delivered, or the session is suspended. Then `status().state` is
  `idle` or `suspended`, and the CLI prints `aide idle: restart pending (you asked): it begins at the
  next idle moment`. That is fine, but REQ-TS-4 says "the person sees `aide working: ...` (case 3)".
  Say that the state word is the session's state and that the reason is what O1 needs.
- State that `restartRoute` checks `this.restart`, `this.moving` and `idleMoment` and calls
  `beginRestart` with no `await` in between, so a tick that runs at the same time cannot begin a
  second restart.

## Summary

Part A is sound on the daemon side: no path touches the session `mesh` except the legacy kill the
request asks for, no key is bound, the pane guard is stricter, and an aide of 0.1.66 to 0.1.69 can
still be ended. Two items must change before approval: M1 (the help line breaks the module
boundaries) and M2 (the new session's end detaches a person who looks at the aide, a new tmux break
of the same kind the owner reports). N1 to N4 are small and can be fixed in the same round.
