Author-role: reviewer

Verdict: APPROVED

# RL-51 diff review, round 2

Scope: `git diff origin/main...HEAD` on `feat/debrief-split` (merge base `a4c691b`, main at 0.1.70;
HEAD `4111950`) against `docs/specs/RL-51.md` (approved, spec review r3) and the request of mesh-ai
B-394. Round 1 (`RL-51-diff-r1.md`) found M1, N1, N2 and N3. Since then: `6387f13` (M1), `ee594da`
(N3), `cd0afeb` (N2), `4111950` (N1). Reviewer: cold reviewer, 2026-12-18. I read round 1 and the
three spec reviews, and checked each point again on the code at HEAD.

## Runs (Node 24.22.2)

- `corepack pnpm install --frozen-lockfile`, then `corepack pnpm check` at HEAD: exit 0. Lint,
  typecheck, boundaries and build are clean. Vitest: 252 files passed, 3 skipped; 4361 tests passed,
  129 skipped, 0 failed. (The stderr line `hub tick failed: slot write failed` comes from a fault that
  `test/pulse-hub.test.ts` injects. It is not from RL-51.)
- Postgres: a throwaway `postgres:16-alpine` container (`127.0.0.1:55452`, removed after).
  `MESH_TEST_PG_URL=… vitest run test/debrief-split.test.ts test/debrief-auto-close.test.ts`: 33 of
  33 pass, "RL-51 AC-1 store round trip (Postgres)" included (not skipped). All 14 test files that use
  `PgFixture` or `MESH_TEST_PG_URL`: 256 of 256 pass. The World tests of RL-51 run on SQLite only, as
  the World tests of RL-42. The split uses only store calls that both stores have (`saveStepIf`,
  `saveSteps`, `itemHistory`, `latestReview`). On Postgres, `goalTx` serialises before its first read,
  so the conditional save of D stays the guard against a second split.
- Fail-first: a scratch worktree at `8a4b4e7` (the red tests, no implementation), with the test files
  and helpers of HEAD. `test/debrief-split.test.ts` and `test/schemas.test.ts`: 28 RL-51 tests fail.
  Two RL-51 tests pass there: "a validator is never a decider stage" and "more than 500 items left:
  the debrief is not split". Both assert "nothing changes", which is also true with no implementation.
  Each fails when its guard is removed (mutations 15 and N2 below), so each is a real regression
  test. I accept this.
- RL-50: with the `src/core/policy.ts` and `src/hub/service.ts` changes of `feat/stage-caps-s2` applied
  to a scratch copy of HEAD (not a merge, not committed), `test/debrief-split.test.ts` passes (26
  pass, 1 Postgres leg skipped). `git merge-tree` shows conflicts only in the feature lists
  (`src/protocol/hub.ts` and the three pinned test lists), as the Status section says.
- Mutations: a scratch worktree at HEAD, one change at a time in `src/hub/service.ts`, the file
  restored after each, the worktree removed after.

| # | Mutation (round 1 number) | Test | Result |
|---|---|---|---|
| 11 | `consumedSet` of a copy does not use `residual.fps` | AC-2(c) | red (9 items, not `[s4b]`) |
| 10 | `debriefSet` of R does not use `residual.fps` | REQ-SPL-9 "R's debrief set" | red |
| 15 | `may_set` is not checked for a decider stage | REQ-SPL-4 "a validator is never" | red |
| 8 | a step with `residual` is not excluded from the split | REQ-SPL-4 "a step with residual" | red (R `done`) |
| 2 | `runSink` of an original does not drop `split.fps` | REQ-SPL-9, -9a sinks | red (1 of 2 orders) |
| 3 | `runSink` of a copy is not limited to `residual.fps` | REQ-SPL-9, -9a sinks | red (1 of 2 orders) |
| 22 | R does not get D's `overdue` | REQ-SPL-5 "R gets D's overdue" | red |
| N2 | no "at most 500 left" condition | REQ-SPL-4 "more than 500" | red (D `done`) |
| 1 | `consumedSet` keeps the `split.fps` | AC-2 | red |
| 6 | no "at least one decided by a decider" guard | AC-4 | red (2) |
| 5 | no "decided here" guard | AC-6 | red |
| 14 | `emitReady` does not queue the debrief check | AC-1 | red |
| 4 | no `release` trigger | AC-6 | red (2) |
| 12 | the pre-read has no `escalation` | AC-1 | red (2) |

Each RL-51 guard that round 1 found with no failing test now has one. For mutations 2 and 3, only one
of the two orders fails, which is expected: the sink that runs first places an item, and the second
sink finds it placed.

## What was checked and holds

- **Round 1 M1 (closed).** AC-2(c) (`test/debrief-split.test.ts:422`) finishes R while `file` is
  `ready`, asserts that the `dispositions` input of `file-rest` is `[s4b]`, that a record of
  `file-rest` with an item of the decided part is refused with 422 with no event and no record, and
  that `file-rest` places only `s4b`. It fails with mutation 11. The spec text of AC-2(c) matches.
- **Round 1 N1 (closed).** Five new tests, one for each guard (table above).
- **Round 1 N2 (closed).** `SPLIT_MAX_LEFT = 500`; `splitDebrief` returns before any write when more
  than 500 items are left (`src/hub/service.ts:8617`). The `slice(0, 500)` is gone, so `split.fps`,
  `residual.fps`, `residual.escalated` and the brief lines hold every item left. REQ-SPL-4 and
  `docs/guide/concepts.md` say "at most 500". The test carries 500 items into a second fire and adds
  2; the deputy accepts 1, 501 are left, and the debrief stays whole with 501 items.
- **Round 1 N3 (closed).** Both copies of the mesh-debrief skill (`skills/mesh-debrief/SKILL.md`,
  `src/protocol/skill.ts`) say that the pre-read has `residualOf` and that the brief has a line that
  starts "Residual of". AC-1 checks the skill text and the brief.
- **Escalated, defined.** Today the hub records no escalation: a Deputy that escalates writes no
  disposition, and the reason is only in the opaque `deputy.decisions.v1` artifact. RL-51 adds
  `escalations` (strict, at most 500, `reason` 1 to 500 characters) to `ReviewUpload`, stores it as
  the top-level `escalations` of `StoredReview` (not in `record`), refuses it for a raising step or a
  debrief, and refuses an fp that is not in the consumed set, is listed twice, or also has a
  disposition (422 before any write). The daemon redacts each reason (AC-10).
- **The rule, the triggers, idempotence, the residual tail, the reads and the supersede carry.** I
  read `splitDebrief`, `debriefChecks`, `goOnAfterHubDone`, `deciderStages`, `splitFpsOf`, the
  `consumedSet`, `debriefSet` and `runSink` changes, and the carry key again. They match REQ-SPL-4
  to -13, and round 1's notes on them still hold. The first write is the conditional save of D; a
  repeat finds D `done`, a residual step is never split, and a taken tail id stops the split before
  any write. So there is never a second residual step.
- **Design and the Contract for the gateway.** The residual person-debrief is justified in the spec
  ("Design choice"). The contract names the feature, three ways to find R (`split.residual` on the
  goal read, `split.residual` on `GET /v1/steps/<D>/debrief`, `payload.residual` of
  `debrief.split`), `residualOf` on `GET /v1/debriefs`, `step_id` = R, and R's lifetime. The code
  matches.
- **S1 floor, every path.** No RL-51 path writes an item state: the split, the escalations, the
  residual tail and the carry change no item. An escalated S1 item stays `confirmed` and goes to R. R
  is a debrief, so a person decides in it (`mesh_dispose` in a debrief session). R inherits D's
  `auto_accept`, which the schema limits to S3 and S4 (`AUTO_ACCEPT_RULE`,
  `src/protocol/goal.ts:479`), so the SLA tick cannot accept an S1 item. A copy keeps its original's
  `may_decide` and its stage caps, so RL-31 (and RL-50, when merged) apply to a copy as to the
  original. The split counts a stage decision as "decided by a decider" but never applies one. No
  test fixture lets an agent set a disposition on an S1 item. A non-person can not apply a decision
  to an S1 item on any path of this diff.
- **Older tests.** The eight adapted tests (`ca4873f`) are unchanged since round 1; no assert was
  removed.

## Findings

No major findings.

### N1 (minor): the Contract for the gateway does not say what to do when a decider decided part and the hub did not split

After round 1 N2, a debrief that a decider decided in part is not split when more than 500 items are
left. It is also not split while held, when an item was decided in it, or when a tail id is taken.
Then no step of the goal has `split`, and D stays `ready` with all its items. Point 3 of "Contract for
the gateway" tells the gateway to find D as "the step with `split`", but does not say what to do
when there is none. A gateway that waits for a residual step shows no Needs-you entry for that goal.
Fix: add one sentence to point 3: "When no step has `split`, the debrief is not split; point the
entry at the debrief itself, as before this release."

## Summary

Round 1's M1 and N1 to N3 are closed, and each closing test fails when its guard is removed.
`corepack pnpm check` passes. The Postgres legs pass. Every RL-51 test was red before the build,
except two "nothing changes" tests that mutation shows are real. The S1 floor holds on every path.
One minor (N1) on the gateway contract text. Approved.
