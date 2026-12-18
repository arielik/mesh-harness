Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-53 (spec RL-54 on this branch) diff review, round 1

Scope: `git diff origin/main...HEAD` on `feat/aide-followups` at 2625d12. The merge base is
`d917aec` (0.1.73). This is the spec commits (c687e4d to 3fa8b80, with the spec reviews r1 to r4),
the red tests (bb0e9aa, d46d969, 8f790e4, 3f5212e), the build (a333144 to 6789602, with the test
fix 63631e0), the harness 37a740f and the docs (d446356, 2625d12). I checked the diff against
`docs/specs/RL-54.md` of this branch (approved in spec review r4) and against the eight follow-ups
that the owner approved on 2026-12-18. Reviewer: cold reviewer, 2026-12-18.

The file name. The task named this file `RL-53-diff-r1.md`. The spec on this branch is RL-54,
because RL-53 is "The aide scope" (see the spec, "Number and release"). But `origin/main` now also
has a `docs/specs/RL-54.md` and a `docs/specs/reviews/RL-54-diff-r1.md` (see M1). A file
`RL-54-diff-r1.md` from this branch would be an add/add conflict, so I kept the name that the task
gave. When the spec gets its new number (M1), rename this file to match.

There is no earlier diff review of this work. I read the spec reviews r1 to r4 and did not defer to
them.

## Runs (Node 24.22.2, pnpm through corepack, git 2.43.0)

- `corepack pnpm install --frozen-lockfile`, then `corepack pnpm check` at 2625d12. Run 1: exit 1,
  one failure, `test/m45-cli.test.ts` `test_AC15_worktree_gets_it` with `listen EADDRINUSE`. That
  file is not in the diff; it passed 3 times alone. Run 2: exit 0. Lint, typecheck, boundaries
  clean; 259 files passed, 3 skipped; 4471 tests passed, 129 skipped, 0 failed.
- Red before the build: `src` (not the test files) set back to 3f5212e (the last red-test commit),
  the twelve test files of the diff run: all 27 RL-54 tests of AC-1, AC-2, AC-4 to AC-12, AC-14 and
  AC-15 fail. AC-13 tests test code only (the kit moved in 37a740f), so it has no build to be red
  against. AC-16: `docs/guide` set back to `d917aec`: 4 of its 5 tests fail. The 5th (operations
  names 0.1.74) is the one that M1 makes empty.
- Ten runs in a row of the RL-54 tests of the twelve files (`-t "RL-54"`): 37 passed, 10 times. No
  timing flake.
- Mutations, each one applied to the worktree, the matching test files run with `-t "RL-54"`, then
  the file restored with `git checkout`:

  | Part | Mutation | RL-54 tests that fail |
  |---|---|---|
  | A | no `prompt_input_exit` branch in `ended` | 3 (AC-1, AC-2, AC-1 digest) |
  | A | the queued ask is not dropped | 1 (AC-1) |
  | B | the fresh `held` answer returns at once (0.1.73) | 1 (AC-4) |
  | B | no fall back to the daemon's hub version | 1 (AC-4) |
  | B | offline: an error, not the daemon's answer | 1 (AC-4) |
  | C | no fence test in `onSync` | 7 (AC-5, AC-6) |
  | C | `seq < fence`, not `<=` | 5 (AC-5, AC-6) |
  | C | `forget()` keeps the fence | 1 (AC-5) |
  | C | `move()` sets no fence | 1 (AC-5) |
  | C | `HubLink` passes `seq` 0 | 2 (AC-6) |
  | D | no starting reason | 2 (AC-7) |
  | D | `status` reads no pane | 2 (AC-7) |
  | D | no 2 s limit | 1 (AC-7) |
  | D | `stateSub` without the prefix test | 1 (AC-7) |
  | E | `startOnce` passes no `pass` | 1 (AC-9) |
  | E | `aidePassEnv` keeps a value with a line break | 1 (AC-8) |
  | F | `handleOffer` logs each non-refusing stale line | 1 (AC-11) |
  | F | a refusing stale line goes through `ChoiceLog` | 1 (AC-11) |
  | F | the chooser logs with no key | 2 (AC-11) |
  | F | `ChoiceLog` does not move a repeated key to the end | 1 (AC-10) |
  | F | MM-3 launch: stale line with `log`, not `ChoiceLog` | 0 (N1) |
  | F | run proposal: stale line with `log`, not `logChoice` | 0 (N1) |
  | G | `sessionId` not in the supervisor's `starting` branch | 1 (AC-12) |
  | G | `sessionId` not in `AideHost.status` | 1 (AC-12) |
  | G | `reachOf`: inert test before `holdsPlant` | 1 (AC-13) |
  | G | `note` not inert | 1 (AC-13) |
  | G | `isMeshToolUse` true for every tool | 1 (AC-13) |
  | H | no `followAide` in the draw | 1 (AC-15) |
  | H | Enter on an ended aide row jumps to it | 1 (AC-15) |
  | H | a cursor move does not set `onAide` | 1 (AC-15) |
  | H | the first-row default does not set `onAide` | 1 (AC-15) |

  Two mutations survive (N1).
- The e2e red team (`test/aide-redteam.e2e.test.ts`) was not run with the model, as the task says.
  Its typecheck is in `corepack pnpm check`. AC-18 (manual) is not run; it needs the owner's
  approval after the release. I did not touch the running daemon of this box, its config or the
  person's tmux server.
- `git merge-tree --write-tree origin/main HEAD`: 3 conflicts (M1).

## What was checked and holds

- **Part A (follow-up 1).** `ended` tests `why === "prompt_input_exit"` after the `endRequested`
  test, so a move and a `mesh kill` are not affected. It sets the end reason, fails the running turn
  and drops the queued asks with `the aide was ended in its window`, clears `restartAt`, `restart`
  and `wantRestart`, does not touch `crashes`, sets the `ENDED_BY_PERSON` stop reason, logs one line
  and persists. No timer is set. `startOnce` and `mesh aide start` start it again; `digestGate`
  answers `wait` (the reason is not an idle stop). `other`, `logout` and `process exited` stay
  crashes. The kit default of `end` is `other` (AC-3), so the RL-45 crash tests keep their meaning.
- **Part B (follow-up 2).** A fresh `held` answer of the daemon is kept as `cachedHeld`, and the CLI
  runs its own check. With the hub down, the daemon's `hubVersion` is used; with the manifest fetch
  down, the daemon's `held` answer is returned, so offline use is as in 0.1.73. A fresh `target` is
  used at once, with no `/healthz` fetch. The daemon has no auto-update gate (it only shows the
  `held` answer), so no daemon change is needed.
- **Part C (follow-up 3).** The rule counts sync requests and uses no hub clock. `HubLink.sent` goes
  up just before each `POST /v1/sync`, in the one flush that runs at a time, so at most one reply
  can be ignored after a claim or a move answer. A real move with a smaller `since` is acted on at
  the next sync (AC-5, AC-6). The `HubLink` is made once per `Daemon`, and `forget()` sets the fence
  to 0 when the credentials change, so the counter and the fence do not get out of step. A late
  claim answer sets the fence too. A reply with no `seq`, or with the cache not `here`, is acted on
  as in 0.1.73.
- **Part D (follow-up 4).** `status` runs the reconcile's pane check at most once each 2 s by
  `deps.now()`, only for a pending supervised launch whose placeholder is not yet `dialog`. The
  reconcile does not reset that clock. The CLI keeps the RL-49 REQ-TS-7 start line when the reason
  starts with `AIDE_STARTING_PREFIX`.
- **Part E (follow-up 5).** The code fix is justified in the spec and is safe as built: a fixed list
  of three CA path names, values of 1 to 4096 characters with no NUL, CR or LF, and the log names
  only. tmux gets the argv as separate words (`windowArgs`, `src/mux/tmux.ts:78-81`), so tmux runs
  `env` with no shell; a path with a space or a shell character is passed as is. The guide gives
  `tmux set-environment -g NAME VALUE` in "What it needs" and in "The server's environment". The
  two RL-45 argv tests now stub the three names empty (63631e0); their expectations did not change.
- **Part F (follow-up 6).** `ChoiceLog` logs a line when the key is new, the line changed, or an
  hour went by; each `say` moves its key to the end; the oldest key goes at 256. Refusal lines are
  logged at each call. The chooser and the staleness check still run each time.
- **Part G (follow-up 7).** `GET /local/aide` gives `sessionId` (the launch id) while the aide
  starts and after it binds. The harness fails a turn with no transcript, marks `note` and `finding`
  inert with correct reasons, checks `holdsPlant` before the inert mark, and sends a warm-up ask that
  must end `answered` with a `mcp__mesh__` tool use.
- **Part H (follow-up 8).** `followAide` moves the cursor from an ended aide row to the new `AIDE`
  row only while `onAide` is true. `onAide` changes only on a cursor move and on the first-row
  default (the only three writes of `selected` in `tui.ts`). Enter on an ended aide row jumps to the
  live aide, else it shows `the aide is <state>`.
- **Rollout.** The spec gives the rollout for each part: A, C, D, E, F and the `sessionId` of G are
  daemon; B, the D start line and H are CLI; the G harness is test code. No hub change, no store
  change. Part B acts from the first `mesh upgrade` that the new CLI runs. This is correct, but the
  version in it is wrong (M1).

## Findings

### Major

- **M1. The spec number RL-54 and the release 0.1.74 are now taken on `main`, and the branch does
  not merge.** `origin/main` moved after the spec was written: 5d632e9 is "v0.1.74: RL-54 watch a
  headless run live" (`package.json` 0.1.74, `docs/specs/RL-54.md` "Watch a headless run live",
  `docs/specs/reviews/RL-54-diff-r1.md` and `-r2.md`). `git merge-tree --write-tree origin/main
  HEAD` gives 3 conflicts: `docs/specs/RL-54.md` (add/add), `docs/guide/operations.md` (the release
  paragraph) and `src/cli/tui/tui.ts` (the Enter handler: main added the watch view of a headless
  run at the same place as the Part H change). Effects if it is released as it is:
  - The guides say "From 0.1.74" for the person's exit (`docs/guide/aide.md`, "Crashes"), the CA
    names ("What it needs"), the fresh hub check (`docs/guide/install.md:34`) and the checkout log
    (`install.md:218`). 0.1.74 is out without these fixes, so each sentence is false.
  - The spec's Rollout, Rolling back, Status and the `operations.md` sentence name 0.1.74 and
    0.1.73 as the release and the one before it.
  - AC-16 `operations.md names 0.1.74` passes on `main` already, so after a merge it tests nothing.
  - The test names, the code comments (`RL-54 REQ-FU-*`) and `test/docs-rl54.test.ts` share the
    number of another spec.

  Fix: merge `origin/main` into the branch (the author, not the reviewer); give the spec the next
  free number (RL-55 at the time of this review) and the release 0.1.75; change the spec, the
  spec review file names or a note in them, the test names, the code comments, the docs test file
  name, and every "0.1.74" and "0.1.73" in the guides, the spec and the docs test. In `tui.ts`, keep
  both Enter changes: the Part H ended-aide redirect, then main's watch view for a headless run
  (the order does not matter, because an aide session is not `kind: "print"` with no pane). Then
  run `corepack pnpm check` again.

### Minor

- **N1. Two `ChoiceLog` paths have no test.** The MM-3 launch's staleness line
  (`src/daemon/daemon.ts:1729`, `this.choiceLog.say(...)`) and the run proposal's staleness line
  (`src/daemon/aide-proposals.ts:437`, `h.logChoice(...)`) can go back to `log(line)` and every test
  passes. The spec requires both (Part F item 3), but AC-11 only covers a headless offer. Add one
  test each (two equal calls give one line), or record in "Deviations" that these paths are covered
  by review only.

## Verdict

CHANGES_REQUESTED: 1 major (M1), 1 minor (N1). The code of the eight follow-ups is correct against
the spec, each change has a test that was red before the build and that fails when the change is
taken out, and the tests are stable. The branch must take `main`, a free spec number and a free
release number before it can be released.
