Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-45 diff review, round 3

Scope: `git diff origin/main...HEAD` on `feat/aide-session` at 4fa8781 (the whole release
`aide-session`: the red tests 579ef92 to df01d65, the H3 parts fe7f9b9 to b85ee67, the H5 TUI merge
6a68892 with its fixes e152291 to 19d9ad9, the fixes of round 1, 5b03279 to facf1ec, and the fixes
of round 2, 5f8bd03 and 4fa8781). Checked against `docs/specs/RL-45.md` (approved 2026-12-16) and
the plan `docs/plans/2026-12-16-aide.md` (5.1, 5.3, 5.5, C-9, section 8). Also judged: the recorded
tmux run `docs/specs/reviews/RL-45-tmux-run.md`. Read first: `RL-45-diff-r1.md`, `RL-45-diff-r2.md`
and `RL-45-diff-tui-r1.md` to `r3.md`. I checked their claims again and did not take them as given.
Reviewer: cold reviewer, 2026-12-17.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at 4fa8781: **green**, exit 0. Lint clean; typecheck clean (`tsc` and
  `tsc -p web`); boundaries "no dependency violations found (279 modules, 1104 dependencies
  cruised)"; tests 232 files (230 passed, 2 skipped), 3926 passed, 125 skipped, 0 failed; build
  complete. Round 2: 3925 passed. The 1 new test is the test of r2 N1. Baseline `main`: 209 files,
  3491 passed, 122 skipped.
- **Fail-first.** A detached worktree at df01d65 (the last red commit) under the scratchpad,
  removed after. `vitest run` of the eight files that the red commits add or change in the H3 and
  H4 scope (`proc-ancestry`, `session-state`, `aide-asks`, `suggest`, `schemas`, `docs-rl45`,
  `aide-session`, `aide-cli`): 7 files fail, 88 tests fail, 263 pass. `aide-cli.test.ts` passes
  there (its RL-44 AC-19 row is replaced, as the spec says). The failures are real: 44 are the
  missing routes (`expected 404 to be 202`), 9 are the missing modules `aide-asks.ts` and
  `proc-ancestry.ts`, and the rest are assertions on the missing behaviour (`Session.role`,
  `killPane`, `aideTmuxDeps`, the guide section, the preflight line). This is the same count as
  rounds 1 and 2. The TUI files had their own fail-first in RL-45-diff-tui r1 to r3.
- **Tests after the red commits.** Since round 2 only `src/daemon/aide-asks.test.ts` changes: 9
  lines added (r2 N1). No assertion is removed or made weaker.
- **Mutation probes** (a detached worktree at 4fa8781 under the scratchpad, one change at a time,
  removed after). Tests run: `aide-session`, `aide-asks`, `aide-cli`, and the whole suite where
  the result is 0 red.

  | Change to the implementation | Result |
  |---|---|
  | `ASK_LIMITS.hour` 30 to 31 (r2 N1) | 1 red (`test_REQAS5_thirty_asks_an_hour`) |
  | the first crash back-off 1 minute to 2 minutes | 4 red |
  | `down` at the fifth crash, not the fourth | 3 red |
  | the `Stop` delivery keeps the next ask's origin (no `lowerOrigin`) | 1 red |
  | the ticket route ignores a start that runs | 1 red |
  | the `Stop` delivery ignores `stop_hook_active: true` | 1 red |
  | the person envelope puts the ask text on the `MESH:` line | 13 red |
  | the agent ask is not quoted with `> ` | 5 red |
  | `expireAsks` keeps a queued ask for 2 hours, not 1 | **0 red, whole suite** (N1) |
  | `mesh aide stop` of a running aide does not drop the queued asks | **0 red, whole suite** (N1) |
  | `deliver` does not check for an open turn of the launch | 0 red (`planDelivery` refuses a working session first; no finding) |
  | `idleMoment` does not check `delivering` | 0 red (a race inside one call; no finding) |
  | the restart branch of `afterHook` does not return `{}` | 0 red (`nextAsk` gives only the notes ask during a restart, so the reply is empty either way; no finding) |

## What was checked and holds

- **r2 N1, fixed.** `test_REQAS5_thirty_asks_an_hour` checks 29 (no error) and 30 (`ask-rate`) for
  `person` and `agent`. The probe turns it red.
- **r2 N2, fixed.** `RL-45-tmux-run.md` gives `stat -c '%a %n'` of the aide folder: each file, the
  WAL files too, is `600`. The file says that the modes come from a second short run with the same
  isolation, and that the port was free before and after it.
- **The rest of rounds 1 and 2** holds at 4fa8781. The two commits after round 2 change only a test
  and the run file. I read again: the start checks and their order (REQ-AS-2), End with
  `end_requested` before the first signal (REQ-AS-3), the crash count and back-off (REQ-AS-4), the
  ask route, its rate rule and the start on first use (REQ-AS-5), one delivery at a time by paste
  or by the `Stop` reply (REQ-AS-6), `inSession` shared by the route and the ask origin (REQ-AS-8),
  the routes (REQ-AS-9), `role` only set by the daemon (REQ-AS-10), and `aideTmuxDeps` on the
  default server with `killAideWindow` only for a window named `aide` (REQ-AS-11).
- **Plan 5.3.** No aide tool, executor or proposal action is added. The new routes are local
  (`/local/aide/*`, `/local/in-session`). The restart envelope names only the existing `aide_notes`
  tool.
- **Plan 5.5.** Every envelope starts with `MESH: ` and its first line holds no ask text (the AC-18
  property test; the probe turns 13 tests red). An agent ask is quoted with `> ` lines and marked
  as data (5 red). The ask text refuses control and hidden characters. Asks have limits per queue,
  hour and origin. A suspended or busy session is never typed into (`planDelivery`, AC-6). Answers
  and questions reach the terminal only through `stripUnsafe` (CLI) and `cleanLines` (TUI).
- **C-9 confinement.** `aideWindowArgv` keeps RL-44's C-9 argv after the binary, removes the
  `AIDE_ENV_UNSET` names, and sets or removes `CLAUDE_CONFIG_DIR` as REQ-AS-11 says. The aide
  folder is never inside `stateDir` or `configDir` (`src/protocol/fs.ts` is equal to `main`).
- **TUI after the merge.** The findings of RL-45-diff-tui r1 to r3 stay fixed. The TUI suites pass
  in the full check.
- **Boundaries.** `pnpm boundaries` is clean. `proc-ancestry.ts` is in `src/claude`; tmux calls are
  in `src/mux`; the supervisor is in `src/daemon`.
- **Names (plan section 8).** The only names of other projects in the added lines are the test
  fixture repos `vpc-node-agent` and `proto-defs`, which `main` already uses
  (`src/cli/show.test.ts`, the render snapshots), and the review texts that quote them. No product
  name of a downstream integration is added.
- **Docs.** `docs/guide/aide.md` "The aide in tmux" and `install.md` say what REQ-AS-13 asks.
  `test/docs-rl45.test.ts` checks them.

## The recorded tmux run (AC-19)

The run file changed since round 2 only for r2 N2. Its isolation is good: its own `TMUX_TMPDIR`,
config, state and Claude folder, a free port, no hub, and nothing left after the run. The parts that
it records pass: `mesh setup --aide on`, `mesh doctor`, `mesh aide status` with the preflight line,
the start on first use, the tmux session `mesh` with the windows `mesh` and `aide`, the `--wait
--timeout` exit 3, `mesh aide log`, `mesh aide stop` (window closed, queued asks `dropped`), and
the file modes.

The scratch Claude folder still has no login. Claude stops at its first-run screens, and the aide
never binds. So none of the AC-19 steps after the binding ran. I did not run them either: this box
has no Claude config with a login other than the person's own, and the run rule forbids the
person's Claude files. See M1.

## Findings

- **M1 (major, open since r1 M2 and r2 M1) - AC-19 is not met: the recorded tmux run has no
  answer.** No commit after round 2 addresses it, and no owner waiver is recorded in the spec, in a
  review or in a commit. AC-19 asks for: `t` in the TUI asks "what is on me", the window `aide`
  starts (the trust question answered when shown), the answer shows in `T`, the notice shows,
  Enter on the `AIDE` row jumps to the pane, `mesh aide restart` writes a note and starts a new
  session, and `mesh aide stop` closes the window. The run records the start, the layout, `--wait`
  with no answer, `log`, `stop` and the file modes; it asks from `mesh aide ask`, not from `t`.
  Scenario: the release goes out, and the real answer path (the paste of the envelope into a real
  Claude pane, the `Stop` capture, the notice, the restart with a note) has run only against a fake
  tmux and a fake Claude. This is round 3. Plan section 8 says a review goes to the owner after
  three rounds, so this finding goes to the owner now. Fix: the person logs in once to a scratch
  Claude config, and the run records each AC-19 step with its output in `RL-45-tmux-run.md`. Or the
  owner records in writing (in the spec "Deviations" or a review file) that AC-19 is waived or
  moved to the release step of this release.
- **N1 (minor, new) - two queue rules have no test.** (a) REQ-AS-5: "An ask not delivered within 1
  hour becomes `expired` (reason `not delivered within an hour`)." The probe that keeps a queued ask
  for 2 hours passes the whole suite; no test has an `expired` ask. (b) REQ-AS-3 "Stop": queued
  asks become `dropped` at `mesh aide stop`. The probe that removes `dropQueued` from `stopRunning`
  passes the whole suite; `test/aide-session.test.ts` has no `dropped` turn. The recorded run shows
  (b) by hand, but not in a test. Neither rule is named in an AC, so this is a gap in the tests,
  not in the ACs. Scenario: a later change keeps queued asks for ever, or after a stop pastes an old
  ask into the next aide, and CI stays green. Fix: in `test/aide-session.test.ts`, (a) queue an ask
  while the aide is suspended, advance the fake clock past one hour and one minute tick, and expect
  `expired` with the reason; (b) queue an ask while the aide works, run `mesh aide stop`, and
  expect `dropped` with `the aide was stopped`.

## Declared choices

Accepted, as in rounds 1 and 2: the state machine tests run through the real daemon and a fake
tmux; the `closed` state of RL-44 for a turn closed by a typed prompt; the refusals of a start keep
their reason in memory only; the AC-10 test allows the one `claude --version` read at daemon start.

## To close

M1 fixed (the AC-19 run recorded with an answer, the `T` panel, the notice, the jump, the restart
and the stop), or waived or moved by the owner in writing. N1 fixed or answered. `corepack pnpm
check` green again after the fixes.
