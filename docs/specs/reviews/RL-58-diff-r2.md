Author-role: reviewer

# RL-58 diff review, round 2 (2026-12-19)

Verdict: CHANGES-REQUESTED

Scope: `git diff bd62244..8019fa0` (`c35ee67`, `4a702f3`, `f8688a4`, record `docs/specs/reviews/RL-58-fix-r1.md`)
against round 1 (`docs/specs/reviews/RL-58-diff-r1.md`).

Runs (Node 24.22.2, pnpm 12.16.1 through corepack's `pnpm.mjs`, 2026-12-19, head `8019fa0`):
- `pnpm exec vitest run test/step-close.test.ts test/needs-you-hygiene.test.ts test/needs-you-hygiene-daemon.test.ts
  src/core test/relay-daemon.test.ts test/schemas.test.ts test/health-hub.test.ts test/status-reads.test.ts`:
  41 files, 857 passed.
- `pnpm typecheck`: exit 0.
- The builder's red-before claims (AC-16, AC-17, AC-18 red without the fix) were not run again; each test
  asserts exactly the behaviour its fix adds, so it is consistent with that claim.

## Round 1 findings

| r1 | State | Evidence |
|---|---|---|
| 1 BLOCKING | fixed | `telemetry.ts` reads `num_turns` (fallback: non-synthetic assistant events); AC-16 runs a 6-turn daemon run and a 4-turn login case; REQ-NY-3 amended |
| 2 BLOCKING | fixed for a plain goal; new defect, finding 1 below | `service.ts:4325-4336`: dropped goal refused 409 `goal-closed`; done goal reopened to `in_progress` with `goal.reopened` and a note; AC-17 |
| 3 BLOCKING | fixed | `dag.ts` `clearClose` on re-block and on drop; AC-18 |
| 4, 6, 7 NON-BLOCKING | fixed | AC-11 now resumes `b` with an unmet dep; concepts.md gate and dependents lines; spec Part C |
| 5, 8 NON-BLOCKING | left (coordinator's call) | still open, not blocking |

The resume reopen otherwise matches the RL-28 amendment reopen (`applyApproved`, `service.ts:3913-3917`): same
`goal.reopened` payload shape (`from: done`, `to: in_progress`), `describeEvent` renders it, and the goal's
steps come back into personal and team attention because the goal is open again.

## Findings

1. BLOCKING — `src/hub/service.ts:4330-4336` (resumeStep). The reopen ignores RL-28 REQ-REOPEN-8
   (`reopenable`, `service.ts:435`): a done goal opened by the hub (a pulse goal, `refs.pulse`; a clean-audit
   `sink`; a `calibration`; a `spotCheck`) MUST NOT be reopened, and replan and amend both refuse it with 409
   `goal-closed` (`service.ts:3762`, `:3800`). Pulse goals are the main source of Needs-you rows, so this path
   will be used on them. Effects: (a) slot accounting: once the close completed the pulse goal, `releaseQueued`
   (`service.ts:8876`) and the overlap check (`runningGoal`/`overlapBusy`) treat the pulse as idle, so a queued
   or next slot may already have opened a new goal; the resume then makes two goals of one pulse run at once,
   which the `skip`/`queue`/`supersede` overlap policies exist to prevent; (b) a calibration goal that completes
   again runs `markGoalDone` again: a second `calibration.done` and a second `calibrationTrigger`
   (`service.ts:5675-5688`). Fix: in `resumeStep`, when `step.closed` and the goal is `done` and
   `!reopenable(goal)`, refuse 409 `goal-closed` (`<goal> is done and was opened by the hub; it is not
   reopened`) and write nothing. Amend REQ-NY-9, Part C and the concepts.md line ("reopens the goal ... unless
   the hub opened it"), and add one case to AC-17 (a pulse goal or a calibration goal: close its last step,
   resume, 409, goal stays done, no `goal.reopened`), seen red on `8019fa0`.

2. NON-BLOCKING — `src/hub/service.ts:4333-4335`: the `goal.reopened` event carries `step` twice (event field and
   payload). Harmless; drop the payload copy or keep it, but say which in the spec.

3. NON-BLOCKING — `src/core/dag.ts` `clearClose` deletes `summary` unconditionally. Today the only summary a
   closed step can carry is the close summary (`skipStage` writes it and `HOLDER_FIELDS` clears the rest), so
   this is correct; a comment-free invariant, worth a test-free note in the spec's step 5 if a later row adds a
   summary to a skipped step.
