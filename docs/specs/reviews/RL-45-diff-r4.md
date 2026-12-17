Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-45 diff review, round 4

Scope: `git diff origin/main...HEAD` on `feat/aide-session` at 98c4768. This is the whole release
`aide-session`: the red tests 579ef92 to df01d65, the H3 parts fe7f9b9 to b85ee67, the H5 TUI merge
6a68892 with its fixes e152291 to 19d9ad9, the fixes of rounds 1 to 3 (5b03279 to 4fa8781, and
98c4768). I checked it against `docs/specs/RL-45.md` (approved 2026-12-16) and the plan
`docs/plans/2026-12-16-aide.md` (5.1, 5.2, 5.3, 5.5, C-9, section 8). I also judged the recorded
tmux run `docs/specs/reviews/RL-45-tmux-run.md`. I read `RL-45-diff-r1.md` to `r3.md` and
`RL-45-diff-tui-r1.md` to `r3.md` first. I checked their claims again and did not take them as
given. Reviewer: cold reviewer, 2026-12-17.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at 98c4768: **green**, exit 0. Lint clean. Typecheck clean (`tsc` and
  `tsc -p web`). Boundaries: "no dependency violations found (279 modules, 1104 dependencies
  cruised)". Tests: 232 files (230 passed, 2 skipped), 3928 passed, 125 skipped, 0 failed. Build
  complete. Round 3: 3926 passed. The 2 new tests are the tests of r3 N1. Baseline `main`: 209
  files, 3491 passed, 122 skipped.
- **Fail-first.** A detached worktree at df01d65 (the last red commit) under the scratchpad,
  removed after. `vitest run` of the eight files that the red commits add or change in the H3 and
  H4 scope (`proc-ancestry`, `session-state`, `aide-asks`, `suggest`, `schemas`, `docs-rl45`,
  `aide-session`, `aide-cli`): 7 files fail, 88 tests fail, 263 pass. Failures per file:
  `proc-ancestry` 4, `session-state` 2, `aide-asks` 5, `suggest` 2, `schemas` 1, `docs-rl45` 2,
  `aide-session` 72. `aide-cli.test.ts` passes there (its RL-44 AC-19 row is replaced, as the spec
  says). This is the same count as rounds 1 to 3. The red commits come before the first `feat`
  commit (fe7f9b9). The TUI files had their own fail-first in RL-45-diff-tui r1 to r3.
- **Tests after the red commits.** Since round 3 only `test/aide-session.test.ts` changes: 42 lines
  added (r3 N1), 0 removed. No assertion is removed or made weaker.
- **Mutation probes** (a detached worktree at 98c4768 under the scratchpad, one change at a time,
  removed after):

  | Change to the implementation | Tests run | Result |
  |---|---|---|
  | `expireAsks` keeps a queued ask for 2 hours, not 1 (r3 N1 a) | `aide-session`, `aide-asks`, `aide-cli` | 1 red |
  | `stopRunning` does not call `dropQueued` (r3 N1 b) | same | 1 red |
  | the `killLost` branch of stop does not call `dropQueued` | same | **0 red** (N1) |
  | `inSession` checks only the pid, not its ancestors | `aide-session`, `src/claude` | 1 red (`test_AC2_AC16_origin_by_pid_and_in_session_route`) |
  | `setRole` never sets `role` | `aide-session`, `suggest`, `src/core` | 3 red (AC-15, AC-21, AC-27) |
  | `aideWindowArgv` does not remove `CLAUDE_CONFIG_DIR` when it is unset | `aide-session`, `src/claude` | 1 red |
  | `ASK_LIMITS.queued` 5 to 6 | `aide-session`, `aide-asks` | 1 red |
  | TUI `AIDE_NOTICE_MS` 10 s to 20 s | `src/cli/tui` | 1 red |
  | TUI notice also with the panel open | `src/cli/tui` | 1 red |

## What was checked and holds

- **r3 N1, fixed.** `test_REQAS5_an_ask_not_delivered_within_an_hour_expires` queues an ask while
  the aide is suspended, advances the fake clock past one hour, expects `expired` with the reason
  `not delivered within an hour`, and checks that the expired ask is not pasted later.
  `test_REQAS3_mesh_aide_stop_drops_the_queued_asks` expects `dropped` with `the aide was stopped`
  and checks that the next aide does not get the old ask. Both probes turn them red.
- **Rounds 1 to 3.** The fixes hold at 98c4768. The only commit after round 3 adds tests. I read
  again: the start checks and their order (REQ-AS-2); End with `end_requested` before the first
  signal (REQ-AS-3); the crash count and back-off (REQ-AS-4); the ask route, the text check, the
  rate rule and the start on first use (REQ-AS-5); one delivery at a time, by paste or by the
  `Stop` reply (REQ-AS-6); one `inSession` walk for the route and for the ask origin (REQ-AS-8);
  the routes (REQ-AS-9); `role` set only by the daemon through `setRole` (REQ-AS-10); the deps on
  the default tmux server, and `killAideWindow` only for a window named `aide` (REQ-AS-11).
- **Every AC in scope has a test that fails when the behaviour breaks**, except AC-19, which is a
  recorded run (M1). AC-1 to AC-7, AC-15 to AC-18 and AC-20 to AC-27 had failures in the fail-first
  run. AC-8 to AC-14 are the TUI ACs (RL-45-diff-tui r1 to r3, and the two TUI probes above).
- **Plan 5.3.** No aide tool, executor or proposal action is added. The new routes are local
  (`/local/aide/*`, `/local/in-session`). The restart envelope names only the existing `aide_notes`
  tool.
- **Plan 5.5.** Every envelope starts with `MESH: `, and its first line holds no ask text
  (`askEnvelope` in `src/daemon/aide-asks.ts`; the AC-18 property test). An agent ask is quoted
  with `> ` lines and marked as data. The ask text check refuses C0 and C1 controls, DEL, the
  zero-width and bidi marks, U+2028, U+2029 and U+FEFF. Asks have limits per queue (5), per hour
  (30) and per agent origin (10 an hour); each limit has a test that the probes turn red. A
  suspended or busy session is never typed into (`planDelivery`, AC-6). Answers reach the terminal
  only through `stripUnsafe` (CLI) and `cleanLines` (TUI).
- **C-9 confinement.** `aideWindowArgv` keeps RL-44's C-9 argv after the binary. It removes the
  `AIDE_ENV_UNSET` names with `env -u`. It sets `CLAUDE_CONFIG_DIR` to the daemon's value, or
  removes it when the daemon has none. The aide folder is never inside `stateDir` or `configDir`.
- **TUI after the merge.** The findings of RL-45-diff-tui r1 to r3 stay fixed: one `aideNotes()`,
  `cleanLines` calls `stripUnsafe` per line, the refusal of `y` says to enlarge the terminal. The
  TUI suites pass in the full check.
- **Module boundaries.** `pnpm boundaries` is clean. `proc-ancestry.ts` is in `src/claude`, the
  tmux calls (`killPane`, `windowName`, `tmuxVersion`) are in `src/mux`, the supervisor and the
  pure ask parts are in `src/daemon`, the stores are in `src/store`. The files outside the plan's
  LC-4 list are named, with their owner, in the spec "Deviations".
- **Names (plan section 8).** The only name of another project in the added lines is the test
  fixture repo `vpc-node-agent`, which `main` already uses. No product name of a downstream
  integration is added.
- **Docs.** `docs/guide/aide.md` "The aide in tmux" and `install.md` say what REQ-AS-13 asks.
  `test/docs-rl45.test.ts` checks them. The `operations.md` paragraph is a release step (REQ-AS-13,
  plan section 10), not a part of this diff.

## The recorded tmux run (AC-19)

The run file did not change since round 3. Its isolation is good: its own `TMUX_TMPDIR`, config,
state and Claude folder, a free port, no hub, and nothing left after the run. The parts that it
records pass: `mesh setup --aide on`, `mesh doctor`, `mesh aide status` with the preflight line,
the start on first use, the tmux session `mesh` with the windows `mesh` and `aide`, the `--wait
--timeout` exit 3, `mesh aide log`, `mesh aide stop` (the window closes and the queued asks become
`dropped`), and the file modes (`600`).

The scratch Claude folder has no login. Claude stops at its first-run screens, and the aide never
binds. So no AC-19 step after the binding ran. I did not run them either. This box has no Claude
config with a login other than the person's own, and the run rule forbids the person's Claude
files. See M1.

## Findings

- **M1 (major, open since r1 M2, r2 M1 and r3 M1) - AC-19 is not met: the recorded tmux run has no
  answer.** No commit after round 3 addresses it. I found no owner waiver in the spec
  "Deviations", in a review file or in a commit message. AC-19 asks for: `t` in the TUI asks "what
  is on me", the window `aide` starts (the trust question answered when shown), the answer shows in
  `T`, the notice shows, Enter on the `AIDE` row jumps to the pane, `mesh aide restart` writes a
  note and starts a new session, and `mesh aide stop` closes the window. The run asks from `mesh
  aide ask`, not from `t`, and stops before the binding. Scenario: the release goes out, and the
  real answer path (the paste of the envelope into a real Claude pane, the `Stop` capture, the
  notice, the restart with a note) has run only against a fake tmux and a fake Claude. A change in
  Claude Code's paste or `Stop` behaviour would then show first on the person's machine. Round 3
  sent this finding to the owner (plan section 8). The owner's decision is still not recorded. Fix:
  the person logs in once to a scratch Claude config, and the run records each AC-19 step with its
  output in `RL-45-tmux-run.md`. Or the owner records in writing (in the spec "Deviations" or in a
  review file) that AC-19 is waived, or moved to the release step of this release.
- **N1 (minor, new) - the stop of a lost aide drops the queued asks with no test.** In `stop`
  (`src/daemon/aide-supervisor.ts`, the `killLost()` branch), the call
  `this.dropQueued(STOPPED_ASK)` can be removed and the suite stays green.
  `test_AC23_lost_then_stop_kills_the_window_sends_no_signal` checks the window and the signal,
  but no queued ask. Scenario: asks queued before a daemon restart stay `queued` after `mesh aide
  stop` of a lost aide; the next `mesh aide start` pastes an old ask into the new aide, and CI stays
  green. Fix: in the AC-23 lost-then-stop test, queue an ask before the daemon restart (or while
  the state is `down`, when the route queues one) and expect `dropped` with `the aide was stopped`
  after `mesh aide stop`. If no ask can be queued in that state, say so in a comment at the call
  and close the finding.

## Declared choices

Accepted, as in rounds 1 to 3: the state machine tests run through the real daemon and a fake
tmux; the `closed` state of RL-44 for a turn closed by a typed prompt; the refusals of a start keep
their reason in memory only; the AC-10 test allows the one `claude --version` read at daemon start.

## To close

M1 fixed (the AC-19 run recorded with an answer from `t`, the `T` panel, the notice, the jump, the
restart with a note and the stop), or waived or moved by the owner in writing. N1 fixed or
answered. `corepack pnpm check` green again after the fixes.
