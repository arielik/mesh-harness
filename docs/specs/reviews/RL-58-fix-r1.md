Author-role: builder

# RL-58 fix round 1 (2026-12-19)

Answers `docs/specs/reviews/RL-58-diff-r1.md` (CHANGES-REQUESTED, `bd62244`). Taken: findings 1, 2, 3 (BLOCKING)
and 4, 6, 7 (NON-BLOCKING). Left as the coordinator asked: 5 (no stop message to a paused holder on close) and 8
(the second `listSteps()` read in `attentionFor`).

| Finding | Change | Commit | Test | Red before the fix |
|---|---|---|---|---|
| 1 BLOCKING | `runApiFailure` reads `num_turns` (else non-synthetic assistant messages); more than 1 turn: `… (resets <ISO>) after <N> turns; the run stopped mid-work`, login: `Claude login expired on <m> after <N> turns; the run stopped mid-work; run claude auth login there`; REQ-NY-3 and Part B amended | `c35ee67` | `test/needs-you-hygiene-daemon.test.ts` "RL-58 AC-16 …" (daemon run with `num_turns: 6` after a real assistant turn, plus the login text) | yes (summary said "did not start work") |
| 2 BLOCKING | `resumeStep` of a closed step: goal `done` → `in_progress`, `goal.reopened` (`from: done`, `to: in_progress`, `step`, `via`), note `reopened by @<user>: resume of closed <step>`; goal `dropped` → 409 `goal-closed`; REQ-NY-9, Part C and the concepts.md line amended | `4a702f3` | `test/step-close.test.ts` "RL-58 AC-17 …" | yes (goal stayed `done`) |
| 3 BLOCKING | `materialize`: a closed step that leaves `skipped` (changed definition → blocked, or left out of the plan → dropped) loses `closed` and its summary | `f8688a4` | `test/step-close.test.ts` "RL-58 AC-18 …" | yes (`closed` kept) |
| 4 NON-BLOCKING | AC-11 resumes `a`, then the closed `b` whose dep is not done, and asserts `blocked` and no `closed` | `4a702f3` | "RL-58 AC-11 …" (rewritten, passes on the code before the fixes as well: a test change, not a fix) | n/a |
| 6 NON-BLOCKING | concepts.md: closing a gate lets dependents go on with no gate decision; approve instead when the gate was passed | `4a702f3` | "RL-58 AC-15 …" (unchanged pattern) | n/a |
| 7 NON-BLOCKING | Spec Part C: resume does not reopen dependents that already ran (done stays done, ready goes back to blocked, claimed keeps its holder); also in the guide line | `4a702f3` | none (documentation) | n/a |

Runs (Node 24.22.2, pnpm 12.16.1), one at a time, on `f8688a4`:
- Red: `npx vitest run test/step-close.test.ts test/needs-you-hygiene-daemon.test.ts` with the new tests and no fix:
  3 failed (AC-16, AC-17, AC-18), 11 passed.
- `npx vitest run test/step-close.test.ts src/core`: 675 passed.
- `npx eslint . --ignore-pattern '.claude/**'`: exit 0.
- `pnpm typecheck`: exit 0.
- `pnpm test`: 277 files passed, 3 skipped; 4752 tests passed, 129 skipped.
