Author-role: reviewer

Verdict: APPROVED

# RL-49 diff review, round 1

Scope: `git diff origin/main...HEAD` on `feat/aide-tmux` at f4c0886. This is the spec commits
(4c05dd8 to 24a0633, with the four spec reviews), the red tests 3171141, the build 703ff0b,
2068748, cb61f36 and b751cdd, and the test follow-up f4c0886 (17 files outside `docs/specs`). I
checked the diff against `docs/specs/RL-49.md` (approved 2026-12-17) and the owner's request of
2026-12-17. There is no earlier diff review of RL-49. I read the spec reviews r1 to r4 and did not
defer to them. Reviewer: cold reviewer, 2026-12-17.

## Runs (Node 24.22.2, pnpm through corepack)

- `corepack pnpm check` at f4c0886: lint clean, typecheck clean (`tsc` and `tsc -p web`),
  boundaries clean. Tests: 254 files, 4330 passed, 128 skipped, **1 failed**:
  `test/upgrade-e2e-rl33.test.ts` `test_AC13_daemon_restarts_itself` timed out at 60 s under the
  load of the full run. Run alone, the file passes (2 of 2, 6.5 s). The test does not touch tmux or
  the aide, and RL-49 does not change its code path. `corepack pnpm build` run after: clean. I count
  this as a load flake, not an RL-49 fault.
- Fail-first: a detached worktree at 3171141 (the red tests, no build), the four RL-49 test files
  (`test/aide-session.test.ts`, `test/docs-rl49.test.ts`, `src/cli/client.test.ts`,
  `src/cli/tui/tui.test.ts`): 38 tests fail, 150 pass. Every RL-49 test (AC-1 to AC-13, AC-15 to
  AC-18) is in the 38. The failures are on assertions (or on the missing export through `need`),
  not on setup. The two RL-45 tests that f4c0886 changes (AC-3 one minute tick, AC-20 trust reason)
  follow REQ-TS-4 and REQ-TS-7 and keep all their other checks.
- Mutations, each on a scratch worktree at f4c0886 (removed after), the same four files:

  | Mutation | Tests that fail |
  |---|---|
  | `killAideWindow` without the session check | 2 (AC-4) |
  | `legacy` ignored (any pane in `mesh` killed) | 2 (AC-4) |
  | client move without `windows === 1` | 2 (AC-15, AC-17) |
  | `end` without `releaseClients` | 3 (AC-18) |
  | `releaseClients` error not caught | 1 (AC-18) |
  | restart not at once on an idle aide | 3 (AC-7, RL-45 AC-3) |
  | no `restart pending` reason | 1 (AC-8) |
  | restart guard `!this.restart && !this.moving` dropped | 1 (AC-8) |
  | `aideStop` back to the 5 s wait | 2 (AC-9) |
  | generic text on `DaemonTimeout` | 1 (AC-9) |
  | no `mesh aide` in the jump text of the aide | 1 (AC-10) |
  | `legacy` always false | 2 (AC-5) |
  | `attach-session -t =mesh` again | 1 (AC-6) |
  | `set-option -t =mesh-aide` (no `:`) | 1 (AC-1) |
  | no cap of 4 clients | 1 (AC-15) |
  | 3 s timeout of the move calls dropped | 2 (AC-15) |
  | no `duplicate session` retry | 2 (AC-16) |
  | no trust hint in the status reason | 2 (AC-11, RL-45 AC-20) |
  | no `aide starting: in tmux session mesh-aide` line | 1 (AC-11) |
  | `warning` not logged | 1 (AC-1) |

  One mutation survives: `killAideWindow` also takes an empty window name. It is equivalent: the
  session check still needs `mesh-aide` (or `mesh` with `legacy`), and a gone pane gives an empty
  session too.
- Real tmux 3.4, private server (`TMUX_TMPDIR` in the scratch folder and `-L rl49r`, killed after;
  the person's tmux server was not used): sessions `work`, `zeta`, `mesh-aide` (`detach-on-destroy
  off` set with the target `=mesh-aide:`, exit 0); one client attached to `work` through `script`.
  `switch-client -t =mesh-aide:`, then `switch-client -c <client> -l`: the client is in `work`. See
  N1 for what `prefix + L` does after `mesh-aide` ends.

## The search for code that touches the session `mesh` or binds a key

`grep` over `src/` (not tests) for `bindReturnKey`, `=mesh`, `"mesh"` and `TMUX_SESSION`:
- `src/up.ts`: only `AIDE_TMUX_SESSION = "mesh-aide"`, and the string `"mesh"` once, in the
  `legacy` branch of `killAideWindow` (it kills a recorded pane, only in the window `aide`).
  `bindReturnKey`, `windowName` and `TMUX_SESSION_NAME` are gone from `src/up.ts`.
- `src/cli/mesh-commands.ts:873-893`: `mesh run` keeps its session `mesh` and `prefix + m`. That
  is out of scope by the spec and needs `mesh run` by the person; the daemon never calls it.
- `src/cli/aide-commands.ts`: `attach-session -t <pane>`; no `=mesh`.
- No other path. `openAideWindow` makes no session `mesh`, adds no window to another session,
  calls no `bind-key` and no `-g` option. `tuiArgv` is gone from the dep, the types and the call.

## What was checked and holds

- **The own session (REQ-TS-1).** `openAideWindow`: `has-session -t =mesh-aide`; if absent,
  `new-session -d -s mesh-aide -n aide`, then `set-option -t =mesh-aide: detach-on-destroy off`
  (no `-g`, no `-s`); a failed option gives `warning`, which `startSupervised` logs as
  `aide: <warning>`. If present, one `new-window -d -t =mesh-aide:`, no option. A `duplicate
  session` error runs one `new-window`; any other error is thrown. All calls on the default server.
- **Kill only the aide's pane (REQ-TS-2).** `paneWhere` reads session, window and window count;
  a non-zero exit, a wrong field count, and the tmux 3.4 gone-pane form (only tabs) all fail the
  positive match. `killAideWindow` kills only (`mesh-aide`, `aide`), or (`mesh`, `aide`) with
  `legacy`. The client move rule (`mesh-aide`, `aide`, 1 window) is one shared helper of
  `killAideWindow` and `releaseAideClients`. `moveClientsBack`: `list-clients -t =mesh-aide:`, at
  most 4 `switch-client -c <c> -l`, 3 s each, failures ignored, no option, no key.
- **The End order.** `end` calls `releaseClients` after `requestEnd` and before the first SIGTERM,
  only for a bound launch with a live Claude; an error is logged and the End goes on. A pending or
  lost launch goes through `killWindow`, where `killAideWindow` moves the clients before the kill.
- **The old window in `mesh` (End step 3, the request's "say how").** `killWindow` sets `legacy`
  when the launch's `meshVersion` is absent or below `AIDE_OWN_SESSION_SINCE` (0.1.70). A launch
  recorded by 0.1.66 to 0.1.69 is therefore killed in `mesh` by the upgrade restart
  (`finishRestart` → `end`), by `mesh aide stop`, and as a lost launch by `killLost` at start,
  restart or stop. AC-5 tests the bound stop and the lost start. `releaseAideClients` never moves a
  client of `mesh`. A launch of this release is never legacy. The guide says the same.
- **The jump and `mesh aide` (REQ-TS-3).** The TUI jump is `switch-client -t <pane>` as before, so
  tmux records the last session and `prefix + L` goes back (checked on real tmux above). `mesh
  aide` outside tmux attaches to `-t <pane>`, which tmux resolves to `mesh-aide` (or `mesh` for a
  legacy aide).
- **O1 (REQ-TS-4).** `restartRoute` checks `restart` and `moving`, sets `wantRestart` and calls
  `beginRestart` with no `await` between; `beginRestart` sets `restart` before its first `await`.
  The reason `restart pending (you asked): ...` shows only for `wantRestart`, which only the person
  sets (`trigger` returns `you asked` for it; the context, age, pack and upgrade triggers do not
  set it). The CLI prints `aide working: restarting: you asked` on an idle aide.
- **O2 (REQ-TS-5).** `AIDE_STATE_TIMEOUT_MS = 150_000` on `aideStart`, `aideStop`, `aideRestart`;
  `aideStatus` stays at 5 s. On `DaemonTimeout`, `stateSub` prints `the mesh daemon did not answer
  within 150 s; the <sub> may still complete; see: mesh aide status` and exits 1. The choice (a
  longer wait, not an early answer) and the 118 s sum are justified in the spec from the code; I
  rechecked the tmux default 10 s, the 3 s move calls, the 5 s grace and the preflight.
- **O3 (REQ-TS-6).** `jumpToPane` returns the stderr. `jumpFailText` gives the `no current client`
  text with `tmux [-S <socket> ]attach`, or `mesh aide` for the aide (role `aide`, or a launching
  session named `aide`); another error gives `(tmux: <error>)` through `cleanLine`.
- **L1 and L4 (REQ-TS-7, REQ-TS-8).** The setup text names `mesh-aide` and the trust sentence; the
  trust reason ends `; answer it: mesh aide`; `mesh aide start` with `starting` and no reason
  prints the hint (not for `stop`). `ASK_LIMITS` moved to `src/core/aide-views.ts`; the daemon and
  the help line read it; boundaries pass.
- **Docs (REQ-TS-9).** `docs/guide/aide.md` names `mesh-aide`, `prefix + L`, the client move, the
  `/exit` fallback, the old window in `mesh`, `tmux unbind-key m`, the restart at once and the
  150 s wait. `docs/guide/install.md` names no session (no change needed). `operations.md` has the
  0.1.70 entry. Code comments in `src/up.ts`, `src/daemon/aide-supervisor.ts`, `src/daemon/daemon.ts`
  and `showSupervised` are updated. Old specs and reviews are unchanged. No other doc in
  `docs/guide` names the aide in the session `mesh` except the 0.1.66 history entry, which is
  correct history.

## Findings

### Major

None.

### Minor

- **N1. `prefix + L` has no last session after the aide's session ends.** Checked on tmux 3.4 (see
  Runs): a client in `work` that jumped to the aide and went back with `prefix + L` has
  `client_last_session` = `mesh-aide`. When the aide restarts, stops or stops when idle, and its
  window was the only one, tmux ends `mesh-aide` and clears that pointer; the new `mesh-aide` does
  not restore it. `prefix + L` then fails with `can't find last session` until the person jumps to
  the aide again. This is inside the spec (it asks that `prefix + L` work after a jump, and that
  holds), and it is much smaller than the 0.1.69 fault. But the owner named `prefix + L`, so the
  guide should say it in one sentence ("after the aide restarts or stops, `prefix + L` has no last
  session until you go to the aide again"). A later change can keep the session across a restart
  (open the new window before the End of the old one, or keep a spare window).
- **N2. `mesh aide` inside tmux can tell the person to run `mesh aide`.** `showSupervised` uses
  `jumpFailText` with role `aide`, so a `no current client` failure there ends with
  `or run: mesh aide`, the command that just failed. The case is rare inside tmux (a shell in tmux
  has a client). A text without the `mesh aide` hint, or with `tmux attach -t <pane>`, fits better
  for this caller.
- **N3. `AIDE_OWN_SESSION_SINCE` is fixed at `0.1.70`; `package.json` is 0.1.69.** The value must be
  the version of the release that ships this change. No test ties the two. If another release takes
  0.1.70 first and still opens the aide in `mesh`, its launches are not legacy, and their windows in
  `mesh` are not ended. Check the value at the version bump. (A build of this branch at 0.1.69
  treats its own launches as legacy; that is harmless, because the pane id is its own.)
- **N4. AC-1 lost one RL-45 check.** The old RL-45 AC-1 test checked that the aide window argv has
  no `-e` (no environment on the tmux command line). The new AC-1 test checks the argv tail but not
  the absence of `-e`. Add `expect(ns).not.toContain("-e")`.

## Verdict

APPROVED. 0 majors, 4 minors. N1 is a one-sentence guide addition worth doing before the release;
N2 to N4 can go with it or later.
