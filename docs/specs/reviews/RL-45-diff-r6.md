Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-45 diff review, round 6

Scope: `git diff origin/main...HEAD` on `feat/aide-session` at a3dd39c. This is the whole release
`aide-session`: the red tests 579ef92 to df01d65, the H3 parts fe7f9b9 to b85ee67, the H5 TUI merge
6a68892 with its fixes e152291 to 19d9ad9, and the fixes of rounds 1 to 4 (5b03279 to 98c4768, and
82c286a). I checked it against `docs/specs/RL-45.md` (approved 2026-12-16) and the plan
`docs/plans/2026-12-16-aide.md` (5.3, 5.5, C-9, section 8). I read `RL-45-diff-r1.md` to `r5.md`
first. I checked their claims again and did not take them as given. Reviewer: cold reviewer,
2026-12-17.

Round 5 left M1 open (AC-19, the tmux run has no answer). This round must judge a new AC-19 record
(the owner gate of a manual run, decision D3), the r4 N1 fix, and look for regressions.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at a3dd39c: **green**, exit 0. Lint clean. Typecheck clean. Boundaries:
  "no dependency violations found (279 modules, 1104 dependencies cruised)". Tests: 232 files (230
  passed, 2 skipped), 3928 passed, 125 skipped, 0 failed. Build complete. Rounds 4 and 5: 3928
  passed. Baseline `main`: 209 files, 3491 passed, 122 skipped.
- **Fail-first.** A detached worktree at df01d65 (the last red commit) under the scratchpad,
  removed after. `vitest run` of the eight files that the red commits add or change in the H3 and
  H4 scope (`proc-ancestry`, `session-state`, `aide-asks`, `suggest`, `schemas`, `docs-rl45`,
  `aide-session`, `aide-cli`): 7 files fail, 88 tests fail, 263 pass. Failures per file:
  `proc-ancestry` 4, `session-state` 2, `aide-asks` 5, `suggest` 2, `schemas` 1, `docs-rl45` 2,
  `aide-session` 72. `aide-cli.test.ts` passes there (its RL-44 AC-19 row is replaced, as the spec
  says). This is the same count as rounds 1 to 5. The red commits come before the first `feat`
  commit (fe7f9b9).
- **Changes since round 5.** `git diff 82c286a a3dd39c` adds only `RL-45-diff-r5.md`. No source,
  test or doc file changes. `git diff 98c4768 a3dd39c` adds the r4 and r5 reviews and the r4 N1
  test (14 lines added, 2 changed in `test/aide-session.test.ts`).
- **Mutation probes** (a detached worktree at a3dd39c under the scratchpad, one change at a time,
  removed after):

  | Change to the implementation | Tests run | Result |
  |---|---|---|
  | the `killLost` branch of stop does not call `dropQueued` (r4 N1) | `aide-session`, `aide-asks`, `aide-cli` | 1 red (`test_AC23_lost_then_stop_kills_the_window_sends_no_signal`), 104 pass |
  | `stopRunning` does not call `dropQueued` | `aide-session` | 1 red (`test_REQAS3_mesh_aide_stop_drops_the_queued_asks`), 79 pass |

## What was checked and holds

- **r4 N1, fixed.** The AC-23 lost-then-stop test queues an ask before the daemon restart, expects
  it `queued` after the restart, and `dropped` with `the aide was stopped` after `mesh aide stop`.
  The probe turns it red.
- **No regression.** No source file changes since 98c4768. The findings of rounds 1 to 4 and of
  RL-45-diff-tui r1 to r3 stay fixed. The probes of rounds 4 and 5 stay valid for the same source.
- **Every AC in scope has a test that fails when the behaviour breaks**, except AC-19, which is a
  recorded run (M1). AC-1 to AC-7, AC-15 to AC-18 and AC-20 to AC-27 had failures in the fail-first
  run. AC-8 to AC-14 are the TUI ACs (RL-45-diff-tui r1 to r3).
- **Plan 5.3, plan 5.5, C-9.** No change since round 4. No aide tool, executor or proposal action
  is added. Every envelope starts with `MESH: ` and its first line holds no ask text. The ask text
  check, the three rate limits and the no-typing rule for a busy or suspended session hold.
  `aideWindowArgv` keeps the C-9 argv and the `env -u` list. The aide folder is never inside
  `stateDir` or `configDir`.
- **Module boundaries.** `pnpm boundaries` is clean (numbers above).
- **Names (plan section 8).** The only names of other projects in the added lines are the test
  fixture repos `vpc-node-agent` and `proto-defs`, which `main` already uses. No product name of a
  downstream integration is added.
- **Docs.** No change since round 4. `docs/guide/aide.md` and `install.md` say what REQ-AS-13
  asks, and `test/docs-rl45.test.ts` checks them.

## The AC-19 record and the owner gate (D3)

There is no new AC-19 record to judge. On `feat/aide-session` at a3dd39c (local and `origin`, after
`git fetch` and `git pull --ff-only`), `docs/specs/reviews/RL-45-tmux-run.md` has no commit after
4fa8781 (round 2 N2). The worktree is clean. The file still says "Not done: an answer": the scratch
Claude folder has no login, Claude stops at its first-run screens, and the aide never binds.

The programme ledger on `main` (`docs/plans/2026-12-16-aide-programme.md`, e0d2888) still says that
wave 4 "re-runs it with a scratch config holding a copy of the login (deleted after)". That run is
not on the branch.

Owner decision D3 a lets a separate reviewer agent pass an owner gate. It does not waive the
evidence of the gate. A reviewer can pass AC-19 only from a record that shows the steps AC-19
names. I did not do the run myself: the copy of the login is a step of the run in wave 4, not of
this review, and the run rule forbids the person's Claude files. No owner waiver, and no move of
AC-19 to the release step, is recorded in the spec "Deviations", in a review file, in the ledger or
in a commit message. So M1 stays open.

## Findings

- **M1 (major, open since r1 M2, r2 M1, r3 M1, r4 M1 and r5 M1) - AC-19 is not met: the recorded
  tmux run has no answer.** No commit after round 5 changes the run record. AC-19 asks for: `t` in
  the TUI asks "what is on me", the window `aide` starts (the trust question answered when shown),
  the answer shows in `T`, the notice shows, Enter on the `AIDE` row jumps to the pane, `mesh aide
  restart` writes a note and starts a new session, and `mesh aide stop` closes the window. The
  record asks from `mesh aide ask`, not from `t`, and stops before the binding. Scenario: the
  release goes out, and the real answer path (the paste of the envelope into a real Claude pane,
  the `Stop` capture, the notice, the restart with a note) has run only against a fake tmux and a
  fake Claude. A change in Claude Code's paste or `Stop` behaviour would then show first on the
  person's machine. Fix: do the run of wave 4 (a scratch `CLAUDE_CONFIG_DIR` with a copy of the
  login, deleted after) and record each AC-19 step with its output in `RL-45-tmux-run.md`, then ask
  for round 7. Or the owner records in writing that AC-19 is waived, or moved to the release step.
  Note to the orchestrator: two rounds (r5, r6) ran with no change to the record. A further round
  without the run or a written owner decision gives the same verdict.

No minor finding is open.

## Declared choices

Accepted, as in rounds 1 to 5: the state machine tests run through the real daemon and a fake
tmux; the `closed` state of RL-44 for a turn closed by a typed prompt; the refusals of a start keep
their reason in memory only; the AC-10 test allows the one `claude --version` read at daemon start.

## To close

M1 fixed (the AC-19 run recorded with an answer from `t`, the `T` panel, the notice, the jump, the
restart with a note and the stop), or waived or moved by the owner in writing. `corepack pnpm
check` green again after the fix.
