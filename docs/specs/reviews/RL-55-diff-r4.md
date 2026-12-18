Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-55 (ordered as RL-53) diff review, round 4

Scope: `git diff origin/main...HEAD` on `feat/aide-followups` at 6cf6448. The merge base is still
`d917aec` (0.1.73); `origin/main` is at `5d632e9` (0.1.74). New since round 3: only 6cf6448 (the
spec records diff reviews r2 and r3). No code changed since round 3. I checked the whole diff again
against `docs/specs/RL-55.md` and the eight follow-ups that the owner approved on 2026-12-18. I read
`RL-55-diff-r1.md` to `RL-55-diff-r3.md` and did not defer to them. Reviewer: cold reviewer,
2026-12-18.

The file name. The task named this file `RL-53-diff-r4.md`. Rounds 1 to 3 are
`RL-55-diff-r1.md` to `RL-55-diff-r3.md` (the spec was renumbered; see its "Number and release").
So this file is `RL-55-diff-r4.md`, to keep the rounds together.

The release number. The request says "Release 0.1.73". `main` already released 0.1.73 (RL-53 aide
scope) and 0.1.74 (RL-54 watch). The spec gives 0.1.75. That is correct.

## Runs (Node 24.22.2, pnpm through corepack)

- `corepack pnpm install --frozen-lockfile`, then `corepack pnpm check` at 6cf6448: exit 0. Lint,
  typecheck, boundaries and build clean; 259 files passed, 3 skipped; 4473 tests passed, 129
  skipped, 0 failed.
- The RL-55 tests of the thirteen non-e2e test files of the diff (`-t "RL-55"`): 39 tests, all pass.
- Red before the build: the 14 `src` files of the diff set back to 3f5212e (the last red-test
  commit): 29 of the 39 fail. The 10 that pass are AC-13 (the test kit only) and AC-16 (the docs
  only), as in round 3. `docs/guide` set back to `d917aec`: all 5 tests of
  `test/docs-rl55.test.ts` fail.
- Ten runs in a row of the 39 tests: 39 passed, 10 times. No timing flake.
- Mutations. I chose new mutations where I could, not the round 3 set. Each was applied with `sed`,
  the RL-55 tests of the thirteen files were run, and the file was restored with `git checkout`:

  | Part | Mutation | RL-55 tests that fail |
  |---|---|---|
  | A | `if (why === PERSON_EXIT)` made `if (false)` | 3 |
  | B | a cached `held` answer returns at once (the old behaviour) | 1 |
  | B | offline: the cached `held` answer is not used when the release check fails | 1 |
  | C | the fence test `seq <= this.fence` made `seq < 0` (no fence) | 7 |
  | D | no starting hint in `status` before the dialog shows on screen | 2 |
  | E | the window argv gets no `pass` entries | 2 |
  | F | `ChoiceLog.say` always logs (no repeat check) | 7 |
  | G | no `sessionId` in `status` | 1 |
  | H | no `followAide` in the draw | 1 |

  No mutation survives. The worktree was clean after the runs.
- `git merge-tree --write-tree origin/main HEAD`: still 2 conflicts, `docs/guide/operations.md`
  (the release paragraph) and `src/cli/tui/tui.ts` (the Enter handler). See M1.
- The e2e red team was not run with the model. AC-18 (manual) is not run. I did not touch the
  running daemon of this box, its config or the person's tmux server.

## What was checked and holds

- **r3 N1.** Fixed by 6cf6448: the spec has "Diff review r2: where each finding went" and "Diff
  review r3: where each finding went". The r3 table records M1 as open and gives the steps of the
  merge.
- **Parts A to H.** I read the code again. It is the same code as in round 3:
  - A (follow-up 1): `prompt_input_exit` sets the state to stopped with the reason `ended by the
    person (prompt_input_exit)`, logs `no restart`, and does not count a crash. Other end reasons
    still restart after 1 minute.
  - B (follow-up 2): `mesh upgrade` checks a cached `held` answer again with a fresh hub version.
    The cached answer is used only when the release check fails (offline).
  - C (follow-up 3): a claim or a move sets the fence to the count of `POST /v1/sync` requests; a
    reply with `seq <= fence` that names another machine is ignored and logged once.
  - D (follow-up 4): `status` gives the pane hint while the trust question can be open.
  - E (follow-up 5): the window gets only the allow-listed CA variables of the daemon
    (`NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `SSL_CERT_DIR`); the log names them, not their values.
    The guide also gives `tmux set-environment -g`. A code fix with an allow-list is safe: the names
    are fixed, and the values are paths, not secrets.
  - F (follow-up 6): `ChoiceLog` logs a checkout line only when it changes, or after an hour.
    Refusal lines are still logged every time.
  - G (follow-up 7): `status` carries `sessionId`; the kit marks inert plants; a warm-up ask runs
    before the first agent ask.
  - H (follow-up 8): `followAide` keeps the cursor on the aide row after a restart.
- **Rollout.** A, C, D, E, F and the `sessionId` of G are daemon changes. B, the D start line and H
  are CLI changes. The G harness is test code. No hub change and no store change. Hub first, then
  daemons and CLIs, as for every release. Part B acts from the first `mesh upgrade` that the 0.1.75
  CLI runs. Part C acts when the daemon is upgraded; an old hub is enough.

## Findings

### Major

- **M1. The branch still does not merge with `main` (r2 M1, r3 M1, not done).** The spec says why:
  the task of the author does not permit a merge of another branch, and the merge needs an approval
  of the owner. That is a correct reason for the author, but it does not change the fact. The code
  that would ship after the merge is not the code that was reviewed and tested:
  - `src/cli/tui/tui.ts`, the Enter handler: `main` (RL-54) opens the watch view for a headless run
    with no pane; this branch (Part H) sends Enter on an ended aide row to the live aide. Both must
    stay.
  - `docs/guide/operations.md`, the release paragraph: keep the 0.1.74 (RL-54) sentence of `main`
    and add the 0.1.75 (RL-55) sentence after it.

  Fix (the owner, or the author with the owner's approval): merge `origin/main` into the branch,
  keep both Enter changes, run `corepack pnpm check` on the result, and run the RL-55 tests and the
  RL-54 watch tests of `tui.test.ts`. Then mark the merge done in the spec. A fifth review round
  then needs to look only at the merge commit.

### Minor

None.

## Verdict

CHANGES_REQUESTED: 1 major (M1), 0 minor. The eight follow-ups are implemented as the spec says.
Each RL-55 test was red before the build, each mutation is caught, and the tests are stable in 10
runs. Only the merge with `main` stops the approval. It is an owner decision, not a code fault.
