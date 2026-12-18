Author-role: reviewer

Verdict: APPROVED

# RL-44 diff review (LC-2), round 2

Scope: `git diff origin/main...HEAD` on `feat/aide` at 6e12821, the LC-2 part of RL-44 (everything
except REQ-PK-1 full text and REQ-PK-4 to REQ-PK-9, which come with LC-3). New since round 1
(8a0bbaa): efa0d3e and a9653c5 (M1), a099419 (N1), 90e3ca6 (N2, N3), aa5e804 (N6), 6e12821 (N4).
Checked against `docs/specs/RL-44.md` (approved, review r4) and `docs/plans/2026-12-16-aide.md`
(sections 4, 5.3, 5.5, 8, contract C-9). Round 1 (`RL-44-diff-lc2-r1.md`) was read first; this
round checks its findings again and does not take its results as given. Reviewer: cold reviewer,
2026-12-16.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at 6e12821: exit 0. Lint and typecheck are clean; `boundaries`: no
  dependency violation (263 modules, 1005 dependencies); build is clean. Tests: 223 files passed
  and 1 skipped (224), 3728 passed, 123 skipped, 1 todo (3852). The skipped file is
  `test/aide-e2e.test.ts` (opt-in); the todo is LC-3 part 7 in `src/core/aide-text.test.ts`.
  Round 1 had 3723 passed; the 5 new tests are the two N1 tests, the two N2/N3 store tests and the
  N4 docs test.
- Baseline: the task gives 209 files, 3491 passed, 122 skipped for `main`. That is the count
  before RL-43; round 1 measured 214 files, 3608 passed, 122 skipped on `origin/main` (05ccd64).
- Fail-first: a detached worktree at 21d2a5f (the five red commits b091164, c053b37, b50d5a4,
  0a0e7ab, 21d2a5f; no implementation), the six LC-2 test files: 5 files failed and 1 skipped,
  69 tests failed, 1 skipped (the opt-in). The failures are on the missing behaviour: 33 routes
  answer 404 `not found`; missing modules (`src/cli/aide-commands.ts`, `src/protocol/aide-pack.ts`,
  `src/claude/aide.ts`, `src/store/aide-store.ts`, `src/core/aide-views.ts`); missing exports,
  config keys, the `MESH_AIDE` reserved name, the doctor lines and the docs. No test fails on a
  set-up error of its own. The worktree was removed after the run.
- Mutation runs at 6e12821 (detached worktree, removed after; one change at a time; the files
  `test/aide-daemon.test.ts`, `test/aide-cli.test.ts`, `test/aide-shim.test.ts`,
  `src/claude/aide.test.ts`, `src/store/aide-store.test.ts`, 77 tests):

  | Change to the implementation | Result |
  |---|---|
  | an aide session binds a step from `X-Mesh-Step` (`daemon.ts:2152` check gone) | red, 1 test (round 1: all green) |
  | the 30-day prune deletes a launch whose uuid a live session holds | red, 1 test (round 1: all green) |
  | `readsSince` counts only the turns that started in the hour (the round 1 code) | red, 2 tests |
  | `lastStop` takes `ended_at` of any closed turn (the round 1 code) | red, 1 test |
  | `addToTurn` sets `reads = ?` in place of `reads = reads + ?` | red, 3 tests |
  | `addSources` writes to the call's own turn, not to the open turn after the wait | **all green** (N1) |

- Opt-in AC-7 (`MESH_E2E_CLAUDE=1 vitest run test/aide-e2e.test.ts`, installed Claude Code
  2.1.350): **passes** as delivered, 1 test in 110 s. The test builds `dist/main.mjs` with
  `tsdown`, gives the daemon `[process.execPath, dist/main.mjs]` and gives Claude Code
  `MESH_CONFIG_DIR=<kit base>`. It asserts the five tools of the init event, the denial of the
  planted `.env` and of the file outside the folder, no `not-aide:` answer, and at least one turn.

## Round 1 findings

- **M1: closed.** efa0d3e makes the two seam changes that round 1 asked for; the run above passes.
  a9653c5 adds `docs/spikes/s11-trust-dialog-rl44.md`: the trust-dialog run by hand on 2.1.350.
  While the dialog is open, `claude agents --json --all` lists no entry for the aide, so the daemon
  has no record that the exclusions must cover; the run answered `No, exit` and did not change the
  person's `~/.claude.json`. The note says that S-b at the dialog does not hold and why this is
  safe, and keeps the second key of REQ-AD-5 as a guard. The spec asks for the result "either
  way"; it is recorded.
- **N1: closed.** a099419 adds `test_AC2_aide_sessionstart_binds_no_step_from_X_Mesh_Step` (with
  an ordinary session as a control) and `test_AC28_prune_keeps_an_old_launch_that_a_live_session_holds`
  (with a deleted launch as a control). Each goes red when its check is removed (table above).
- **N2: closed.** `readsSince` (`src/store/aide-store.ts:290`) counts each turn that started in
  the window, is still open, or ended in it. A long turn counts all its reads, also the ones
  before the window. This counts too many, never too few, so the limit is safe.
- **N3: closed, with a gap in the tests (N1 below).** `addToTurn` reads the row in a transaction
  and adds with `reads = reads + ?`. `addSources` (`src/daemon/aide.ts:303`) writes to the
  launch's open turn as it is after the wait, else to the call's turn. A Stop closes a turn as
  `stopped` and a prompt as `closed`; `toTurn` reads both as `closed`; `lastStop` reads only
  `stopped`. The only two callers of `closeTurns` give the reason. When a prompt closed the
  call's turn, the new turn gets the read and the source: the new turn's limit is a little
  stricter and its notes carry one source more. Both are on the safe side of plan 5.5.
- **N4: closed.** `docs/guide/aide.md` has a table with each row of `AIDE_FORBIDDEN` and its
  command, the same rows as the aide's text. `test_AC13_the_forbidden_list_with_the_commands`
  checks each row. The commands exist in the CLI (`mesh step`, `mesh goal`, `mesh items`,
  `mesh decide`, `mesh decline`, `mesh fleet`, `mesh decider`, `mesh pulse`, `mesh hub token`
  were checked against the built CLI and `src/main.ts`).
- **N5: open (minor), to do at release.** The spec's Deviations do not name the files that round 1
  listed (`src/daemon/aide.ts`, `src/daemon/http-error.ts`, `test/aide-shim.test.ts`,
  `src/cli/aide-pack-commands.test.ts`, the change to `src/protocol/fs.ts`, the help test in
  `test/aide-cli.test.ts`). Round 1 let this wait until the release.
- **N6: closed.** `openStore` keeps one open promise (`src/daemon/aide.ts:134`); a second first
  ticket awaits it. A failed open clears the promise, so the next ticket tries again. No test;
  the race is hard to make in a test, and the change is small and clear.

## What was checked and holds

- **C-9 confinement.** The round 2 commits do not change `aideArgv`, `writeAideFiles`, the
  `settings.json` deny list, `mcp.json` or the shim. `MESH_CONFIG_DIR=<kit base>` is set only in
  the opt-in test's environment for Claude Code; the code is unchanged. The live run shows exactly
  `Glob`, `Grep`, `Read`, `mcp__mesh__aide_notes`, `mcp__mesh__aide_read`, and the two denials
  with no dialog.
- **Plan 5.3 and 5.5.** The aide still has two tools; neither decides, writes outside `aide.db`
  or sends text to a session. The read and hour limits now count on the safe side (N2, N3). Notes
  keep the sources of their turn. The forbidden list in the guide and in the aide's text come from
  one table.
- **Module boundaries.** The new code is in `src/daemon/aide.ts` and `src/store/aide-store.ts`;
  no new import. depcruise is clean.
- **Tests after the red commits.** The round 2 test changes add tests and one assertion
  (`readsSince("L", 1000)` is now 45, by the N2 rule, and a new `readsSince("L", 2000)` is 5). No
  assertion is removed. `test/helpers/aide-kit.ts` gets an optional `meshCommand`; the default is
  unchanged.
- **Downstream names.** A grep of the added lines of `src/`, `test/`, `docs/guide`,
  `docs/README.md` and `docs/spikes` finds no product name of a downstream integration (plan
  section 8 rule). The matches for `mesh-ai` are the temporary folder prefix `mesh-aide-`; the
  workspace paths in the s11 spike came with the spike merge, not with LC-2.
- **Docs (REQ-AD-17).** The guide keeps every item that round 1 found, and now has the full
  forbidden table. The s11 follow-up note is in `docs/spikes/`.

## Findings

No major finding.

- **N1 (minor) - the daemon fallback of N3 has no test.** In `AideHost.addSources`
  (`src/daemon/aide.ts:303`), a change from `store.openTurnOf(launch.id)?.id ?? turn.id` to
  `turn.id` leaves every test green. Scenario: a read waits on the hub, a prompt hook closes its
  turn and opens a new turn, and the read then adds its source and count to the closed turn. The
  new turn's note then does not carry that source, and the new turn's limit does not count that
  read. Today Claude Code runs these tools one at a time, so the risk is small. Fix: a daemon
  test with a hub read that waits (the kit's hub can hold a reply), a `UserPromptSubmit` during
  the wait, then a check that the new open turn has the source and one read.
- **N2 (minor) - round 1 N5 is still open.** The spec's Deviations must name the extra files and
  their owner (H3) at release, as round 1 asked.

## Declared choices

Accepted, as in round 1. Also accepted: a turn closed by a Stop has the row state `stopped`
(read as `closed`), so `lastStop` needs no new column; the s11 follow-up note is the record of the
trust-dialog check.

## To close this review

Nothing blocks LC-2. N1 may come with LC-3; N2 at release.
