Author-role: builder

# RL-58 fix round 2 (2026-12-19)

Answers `docs/specs/reviews/RL-58-diff-r2.md` (CHANGES-REQUESTED, `b7c92bb`). All three findings taken.

| Finding | Change | Commit | Test | Red on `8019fa0` |
|---|---|---|---|---|
| 1 BLOCKING | `resumeStep`: a closed step of a `done` goal that is not `reopenable` (RL-28 REQ-REOPEN-8: pulse, clean-audit sink, calibration, spot-check) is refused 409 `goal-closed` (`<goal> is done and was opened by the hub; it is not reopened`) before any write; REQ-NY-9, Part C, AC-17, concepts.md and the howto §7 comment line amended | `328679d` | `test/step-close.test.ts` "RL-58 AC-17 resume of a closed step of a done goal the hub opened (pulse, calibration) is refused" (goal and step unchanged, no `goal.reopened`) | yes (200, goal reopened) |
| 2 NON-BLOCKING | `goal.reopened` carries the step once, as the event field; the payload is `{from, to, via?}`; spec says so | `328679d` | "RL-58 AC-17 resume of a closed step reopens a goal …" now asserts the payload exactly | yes (payload had `step`) |
| 3 NON-BLOCKING | `closed.summary` (new optional field) keeps the summary the step had before the close; resume and `materialize` (`clearClose`) give it back instead of deleting the summary; spec Part C steps 1 and 5 amended | `a7df8a6` | "RL-58 AC-19 leaving a close gives the step back the summary it had before" | yes (`closed` had no `summary`) |

Note: `schemas/hub-api.openapi.json` has no `Step.closed` (`node scripts/schemas.ts` changed nothing for N3); the
RL-45 AC-25 strip of `closed` added in `44a2d52` is therefore a no-op, kept as a guard.

Runs (Node 24.22.2, pnpm 12.16.1), one at a time:
- Red: the three new/changed assertions on `8019fa0` plus the test edits: 3 failed, 10 passed (`test/step-close.test.ts`).
- `npx vitest run test/step-close.test.ts src/core` on `a7df8a6`: 677 passed.
- `npx eslint . --ignore-pattern '.claude/**'`: exit 0.
- `pnpm typecheck`: exit 0.
- `pnpm test` on `a7df8a6`: 277 files passed, 3 skipped; 4754 tests passed, 129 skipped.
