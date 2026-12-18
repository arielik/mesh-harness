Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-55 (ordered as RL-53) diff review, round 2

Scope: `git diff origin/main...HEAD` on `feat/aide-followups` at ad19ec6. The merge base is still
`d917aec` (0.1.73); `origin/main` is at `5d632e9` (0.1.74). New since round 1: b547f15 (the spec,
the reviews, the tests, the comments and the guides renumbered to RL-55 and 0.1.75), a9f6bbd (two
tests for r1 N1) and ad19ec6 (the spec's "Diff review r1: where each finding went"). I checked the
whole diff again against `docs/specs/RL-55.md` and the eight follow-ups that the owner approved on
2026-12-18. I read `RL-55-diff-r1.md` and did not defer to it. Reviewer: cold reviewer, 2026-12-18.

The file name. The task named this file `RL-53-diff-r2.md`. Round 1 was written as
`RL-53-diff-r1.md` and is now `RL-55-diff-r1.md`, renamed with the spec. So this file is
`RL-55-diff-r2.md`, to keep the two rounds together.

## Runs (Node 24.22.2, pnpm through corepack)

- `corepack pnpm install --frozen-lockfile`, then `corepack pnpm check` at ad19ec6: exit 0. Lint,
  typecheck, boundaries clean; 259 files passed, 3 skipped; 4473 tests passed, 129 skipped,
  0 failed.
- The RL-55 tests of the thirteen test files of the diff (`-t "RL-55"`): 39 tests (the 37 of
  round 1 and the 2 of a9f6bbd).
- Red before the build: the 14 `src` files (not the test files) set back to 3f5212e, the last
  red-test commit: 29 of the 39 tests fail, among them the 2 new AC-11 tests. The 10 that pass are
  AC-13 (5, the test kit only) and AC-16 (5, the docs only). `docs/guide` set back to `d917aec`:
  all 5 AC-16 tests fail, also `operations.md names 0.1.75`, so r1's empty test is fixed.
- Ten runs in a row of the 39 tests: 39 passed, 10 times. No timing flake.
- Mutations, each applied, the matching test files run with `-t "RL-55"`, the file restored with
  `git checkout`:

  | Part | Mutation | RL-55 tests that fail |
  |---|---|---|
  | A | `if (why === PERSON_EXIT)` made `false` | 3 |
  | B | the cached `held` answer returns at once | 1 |
  | C | `seq <= this.fence` made `<` | 5 |
  | E | the window argv gets no `pass` | 1 |
  | F | run proposal: the behind line with `log`, not `logChoice` (r1 N1) | 1 |
  | F | MM-3 launch: the behind line with `deps.log`, not `ChoiceLog` (r1 N1) | 1 |
  | G | no `sessionId` in `status` | 1 |
  | H | no `followAide` in the draw | 1 |

  No mutation survives. The two that survived in round 1 are now caught.
- `git merge-tree --write-tree origin/main HEAD`: 2 conflicts, `docs/guide/operations.md` and
  `src/cli/tui/tui.ts` (M1). The add/add conflict of the spec file is gone.
- The e2e red team was not run with the model. AC-18 (manual) is not run. I did not touch the
  running daemon of this box, its config or the person's tmux server.

## What was checked and holds

- **r1 M1, the numbers.** The spec is RL-55 for 0.1.75, with a "Number and release" paragraph. The
  Status, Rollout and Rolling back name 0.1.75 and 0.1.74. The guides say "From 0.1.75"
  (`aide.md:147`, `aide.md:198`, `install.md:34`, `install.md:218`); `operations.md` adds a 0.1.75
  (RL-55) sentence. The spec review files are `RL-55-spec-r*.md`. No `RL-54` or `0.1.74` of this
  work is left in the added lines of `src`, `test` or `docs/guide`, except one test name (N1).
- **r1 N1.** Fixed by a9f6bbd: one test each for the MM-3 launch and the run proposal; each fails
  when its path goes back to a plain log line (see the table).
- **Parts A to H.** I read the code again (`aide-supervisor.ts`, `aide-pin.ts`, `hub-link.ts`,
  `claude/aide.ts`, `upgrade.ts`, `repos.ts`, `tui.ts`). Round 1's description holds. In Part C, a
  sync request in flight while the claim answer comes back has `seq <= fence`, so its reply is
  ignored if it names another machine; a request that the hub handled after the claim names this
  machine, so it is not ignored. At most one late reply is lost, and the next sync corrects the
  cache.
- **Rollout.** As in round 1: A, C, D, E, F and the `sessionId` of G are daemon; B, the D start
  line and H are CLI; the G harness is test code. No hub change, no store change. Hub first, then
  daemons and CLIs, as for every release. Part B acts from the first `mesh upgrade` that the 0.1.75
  CLI runs.

## Findings

### Major

- **M1. The branch still does not merge with `main` (the open part of r1 M1).** The spec records
  it as open ("Diff review r1: where each finding went"). `git merge-tree` gives two conflicts:
  - `src/cli/tui/tui.ts`, the Enter handler: `main` (RL-54) opens the watch view for a headless run
    with no pane; this branch (Part H) sends Enter on an ended aide row to the live aide. Both must
    stay. This is code, so the code that would ship is not the code that was reviewed and tested.
  - `docs/guide/operations.md`, the release paragraph: keep the 0.1.74 (RL-54) sentence of `main`
    and add the 0.1.75 (RL-55) sentence after it.

  Also, `daemon.ts`, `hub-link.ts`, `runs.ts`, `render.ts` and `tui.test.ts` merge with no
  conflict, but no check ran on the merged tree, and the spec's "0.1.74 is the same" (for the code
  facts) is not tested.

  Fix (the author, not the reviewer): merge `origin/main` into the branch, keep both Enter changes
  (the order does not matter: an aide session is not `kind: "print"` with no pane), run
  `corepack pnpm check` on the result, and run the RL-55 tests and the RL-54 watch tests of
  `tui.test.ts`. Then mark M1 done in the spec.

### Minor

- **N1. One test name keeps the old number.** `src/cli/upgrade.test.ts`:
  `"RL-55 AC-4 test_RL54_held_answer_is_checked_again"`. Rename it to `test_RL55_...`, so that a
  search for RL-54 finds only the watch spec.

## Verdict

CHANGES_REQUESTED: 1 major (M1), 1 minor (N1). The renumbering and r1 N1 are done correctly. Each
RL-55 test was red before the build, each mutation is caught, and the tests are stable. The branch
must take `main` before it can be released.
