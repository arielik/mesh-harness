Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-55 (ordered as RL-53) diff review, round 3

Scope: `git diff origin/main...HEAD` on `feat/aide-followups` at 2f8769f. The merge base is still
`d917aec` (0.1.73); `origin/main` is at `5d632e9` (0.1.74). New since round 2: only 2f8769f (the
test name of r2 N1). I checked the whole diff again against `docs/specs/RL-55.md` and the eight
follow-ups that the owner approved on 2026-12-18. I read `RL-55-diff-r1.md` and `RL-55-diff-r2.md`
and did not defer to them. Reviewer: cold reviewer, 2026-12-18.

The file name. The task named this file `RL-53-diff-r3.md`. Rounds 1 and 2 are
`RL-55-diff-r1.md` and `RL-55-diff-r2.md` (the spec was renumbered; see its "Number and release").
So this file is `RL-55-diff-r3.md`, to keep the rounds together.

## Runs (Node 24.22.2, pnpm through corepack)

- `corepack pnpm install --frozen-lockfile`, then `corepack pnpm check` at 2f8769f. First run:
  exit 1, one test timed out, `test/upgrade-e2e-rl33.test.ts` `test_AC13_daemon_restarts_itself`
  (60 s), with a load average near 15 on the box. That file is not in the diff. Alone it passed
  3 times in 3 runs (about 6 s each). Second full run: exit 0. Lint, typecheck, boundaries clean;
  259 files passed, 3 skipped; 4473 tests passed, 129 skipped, 0 failed. I count the timeout as
  load, not as a fault of this diff.
- The RL-55 tests of the thirteen non-e2e test files of the diff (`-t "RL-55"`): 39 tests.
- Red before the build: the 14 `src` files (not the test files) set back to 3f5212e, the last
  red-test commit: 29 of the 39 fail. The 10 that pass are AC-13 (the test kit only) and AC-16 (the
  docs only). `docs/guide` set back to `d917aec`: all 5 tests of `test/docs-rl55.test.ts` fail.
- Ten runs in a row of the 39 tests: 39 passed, 10 times. No timing flake.
- Mutations, each applied, the matching test files run with `-t "RL-55"`, the file restored with
  `git checkout`:

  | Part | Mutation | RL-55 tests that fail |
  |---|---|---|
  | A | `if (why === PERSON_EXIT)` made `if (false)` | 3 |
  | B | the cached `held` answer returns before the fresh check | 1 |
  | C | `seq <= this.fence` made `<` | 5 |
  | E | the window argv gets no `pass` entries | 2 |
  | F | run proposal: the behind line with `log`, not `logChoice` | 1 |
  | F | MM-3 launch: the behind line with `deps.log`, not `choiceLog.say` | 1 |
  | G | no `sessionId` in `status` | 1 |
  | H | no `followAide` in the draw | 1 |

  No mutation survives.
- `git merge-tree --write-tree origin/main HEAD`: still 2 conflicts, `docs/guide/operations.md`
  (the release paragraph) and `src/cli/tui/tui.ts` (one hunk, the Enter handler, merged lines
  1347-1369). See M1.
- The e2e red team was not run with the model. AC-18 (manual) is not run. I did not touch the
  running daemon of this box, its config or the person's tmux server.

## What was checked and holds

- **r2 N1.** Fixed by 2f8769f: the test is `RL-55 AC-4 test_RL55_held_answer_is_checked_again`.
- **Parts A to H.** I read the code again. Round 2's description holds:
  - A: `prompt_input_exit` sets the state to stopped with the reason `ended by the person
    (prompt_input_exit)`, logs `no restart`, and does not count a crash. Other reasons and an end
    with no hook still restart after 1 minute (AC-2).
  - B: `mesh upgrade` checks a cached `held` answer again with a fresh hub version; the cached
    answer is used only when the release check fails (offline).
  - C: `HubLink` counts its `POST /v1/sync` requests; a claim or move sets the fence; a reply with
    `seq <= fence` that names another machine is ignored and logged once.
  - D: `status` gives the pane hint while the trust question is open, and reads the pane at most
    once in 2 s.
  - E: the window gets only the allow-listed CA variables of the daemon; the log names them, not
    their values. The guide also gives `tmux set-environment -g`.
  - F: `ChoiceLog` logs a checkout line only when it changes, or after an hour; refusal lines are
    logged every time (daemon.ts:1724-1727, runs.ts:542, aide-proposals.ts:437).
  - G: `status` carries `sessionId`; the kit marks inert plants, `reachOf` checks the tool results
    first, and a warm-up ask runs before the first agent ask.
  - H: `followAide` keeps the cursor on the aide row after a restart.
- **Rollout.** As in rounds 1 and 2: A, C, D, E, F and the `sessionId` of G are daemon; B, the D
  start line and H are CLI; the G harness is test code. No hub change, no store change. Hub first,
  then daemons and CLIs, as for every release. Part B acts from the first `mesh upgrade` that the
  0.1.75 CLI runs.

## Findings

### Major

- **M1. The branch still does not merge with `main` (r2 M1, not done).** Nothing since round 2
  touches it. `git merge-tree` gives the same two conflicts:
  - `src/cli/tui/tui.ts`, the Enter handler: `main` (RL-54) opens the watch view for a headless run
    with no pane; this branch (Part H) sends Enter on an ended aide row to the live aide. Both must
    stay. The code that would ship is not the code that was reviewed and tested.
  - `docs/guide/operations.md`, the release paragraph: keep the 0.1.74 (RL-54) sentence of `main`
    and add the 0.1.75 (RL-55) sentence after it.

  The spec still records the merge as open ("Diff review r1: where each finding went").

  Fix (the author): merge `origin/main` into the branch, keep both Enter changes, run
  `corepack pnpm check` on the result, and run the RL-55 tests and the RL-54 watch tests of
  `tui.test.ts`. Then mark the merge done in the spec.

### Minor

- **N1. The spec does not record diff review r2.** `docs/specs/RL-55.md` has "where each finding
  went" tables for spec reviews r1 to r3 and diff review r1, but none for diff review r2 (M1 open,
  N1 fixed by 2f8769f). Add "Diff review r2: where each finding went", and the same for this round
  when M1 is fixed.

## Verdict

CHANGES_REQUESTED: 1 major (M1), 1 minor (N1). The eight follow-ups are implemented as the spec
says. Each RL-55 test was red before the build, each mutation is caught, and the tests are stable in
10 runs. The branch must take `main`, and pass `corepack pnpm check` on the merged tree, before it
can be released.
