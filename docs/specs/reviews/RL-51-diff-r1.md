Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-51 diff review, round 1

Scope: `git diff origin/main...HEAD` on `feat/debrief-split` (main at 0.1.70; HEAD 490f678: 1e249cf,
fc3dfce, 36235bd, e4add9f, ca4873f, 490f678, and the red tests bb1f968, 8a4b4e7) against
`docs/specs/RL-51.md` (approved, spec review r3) and the request of mesh-ai B-394. Reviewer: cold
reviewer, 2026-12-18. The earlier reviews (`RL-51-spec-r1.md` to `-r3.md`) are spec reviews; I read
them and checked their points again on the code.

## Runs (Node 24.22.2)

- `corepack pnpm check` at HEAD: exit 0. Lint, typecheck, boundaries and build are clean. Vitest:
  252 files passed, 3 skipped; 4353 tests passed, 129 skipped, 0 failed.
- Postgres: a throwaway `postgres:16-alpine` container (port 55451 on 127.0.0.1, removed after).
  `MESH_TEST_PG_URL=… vitest run test/debrief-split.test.ts test/debrief-auto-close.test.ts`:
  25 of 25 pass, the Postgres leg "RL-51 AC-1 store round trip (Postgres)" included (not skipped).
  The World tests of RL-51 run on SQLite only, as the World tests of RL-42.
- Fail-first: a detached scratch worktree at 8a4b4e7 (the red tests, no implementation).
  `test/debrief-split.test.ts` and `test/schemas.test.ts`: 21 RL-51 tests fail, 0 pass. The positive
  ACs fail on their split assertions. The "nothing changes" ACs (AC-4(a1), AC-4(d)) fail on their
  guard `features()` contains `debrief-split`, which is an acceptable red.
- Mutations: the same worktree at 490f678, one change at a time, the file restored after each, the
  worktree removed after. Each row names the test run.

| # | Mutation | Test | Result |
|---|---|---|---|
| 1 | `consumedSet` keeps the `split.fps` (no REQ-SPL-9a) | AC-2(b) | red |
| 2 | `runSink` of an original does not drop `split.fps` | AC-2(b) | green |
| 3 | `runSink` of a copy is not limited to `residual.fps` | AC-2(a) | green |
| 4 | no `release` trigger | AC-6(b)(c) | red |
| 5 | no "decided here" guard in the split | AC-6(b)(c) | red |
| 6 | no "at least one decided by a decider" guard | AC-4(b), AC-4(c) | red |
| 7 | a taken tail id is not checked | AC-5 (plan has `debrief-rest`) | red |
| 8 | a step with `residual` is not excluded from the split | AC-5 | green |
| 9 | the carry uses R's local id | AC-8 | red |
| 10 | `debriefSet` of R does not use `residual.fps` | AC-1, AC-2(a) | green |
| 11 | `consumedSet` of a copy does not use `residual.fps` | AC-2(a) | green |
| 12 | the pre-read has no `escalation` | AC-1, AC-1b | red |
| 13 | no split in the backfill | AC-6(a) | red |
| 14 | `emitReady` does not queue the debrief check | AC-1, AC-3 | red |
| 15 | `may_set` is not checked for a decider stage | AC-4 (all) | green |
| 16 | the daemon does not redact an escalation reason | AC-10 | red |
| 17 to 21 | each of the five 422 checks of REQ-SPL-1 removed | AC-7 | red (each) |
| 22 | R does not get D's `overdue` | all of the file | green |
| 23 | R keeps D's `when` | all of the file | red |

- Mutation 11, with an added reviewer test (not committed): `ac1()`; the owner holds
  `debrief-rest`, accepts `s4b`, records and finishes it, while `file` is still `ready`; then the
  `dispositions` input of `file-rest`. At HEAD it is `[s4b]`. With mutation 11 it is 9 items: `s4b`
  and the 8 items of the decided part. See M1.

## What was checked and holds

- **Escalated, defined.** Today the hub has no escalation: a Deputy that escalates writes no
  disposition, and the reason is only in the opaque artifact `deputy.decisions.v1`. The release adds
  `escalations` to `ReviewUpload` (strict, at most 500, `reason` 1 to 500 characters), stores them as
  the top-level `escalations` of `StoredReview` (never in `record`, so a 0.1.70 hub reads the review),
  and counts them in `review.recorded`. The five 422 checks are in `submitReview` before any write.
  A suspended decider's record stores them and applies nothing.
- **The rule.** `splitDebrief` checks: `ready`, no `residual`, the goal open, items left, at least one
  item whose newest state-changing entry is a stage decision of a decider stage, no item decided
  here, the tail ids free and at most 40 characters. `deciderStages` follows the Terms: done, a stage,
  not raising, `may_set` with `accepted` or `deferred`, `consumes` in common, a `deps` path to D.
- **Idempotent.** The conditional save of D (`saveStepIf(done, cur)`) is the first write; when it
  fails, nothing is written. A second check finds D `done`. A residual step is never split. A taken
  tail id stops the split before any write. On Postgres, `goalTx` serialises before its first read,
  and the checks map is made inside the `store.tx` callback, so a retry starts clean (as RL-42).
- **Triggers.** `emitReady` queues each debrief it makes ready (`ready`); `releaseStep` queues the
  released debrief (`release`, it wins over `ready`); the backfill runs the split after RL-42's
  backfill of the same step. RL-42 is checked first in each. A close or a split that makes another
  debrief ready is checked in the same loop (at most 50 passes).
- **The tail.** R and the copies are as REQ-SPL-5: ids, deps (D replaced by R, each copy by its copy),
  policy (R without `when`, copies with all keys), `blocked` copies, briefs cut to 8000, R's title cut
  to 200, `residual.escalated` with the newest record winning. The copy set is taken from `before`.
  `goOnAfterHubDone` is RL-42's settle, moved without change, and the split reuses it.
- **Reads and supersede.** `residualOf`, `escalation` and `split` in the pre-read, `residualOf` in
  `GET /v1/debriefs`, the stored step in the goal and step reads. The carry of R uses D's local id.
  The Contract for the gateway (feature, three ways to find R, `step_id` = R, lifetime) matches the
  code.
- **S1 floor.** No path of this diff writes an item state: the split, the escalations and the residual
  tail change no item. R inherits D's `auto_accept`, which the schema limits to S3 and S4
  (`AUTO_ACCEPT_RULE`), so the SLA cannot accept the escalated S1 item. A copy keeps its original's
  `may_decide`, so the stage caps of RL-31 apply as before. The fixture gives the deputy
  `may_decide: [S2, S3, S4]` and no agent record in the RL-51 tests sets a disposition on the S1
  item; every disposition on `s1a` is a person's (`mesh_dispose` in a debrief session). No path lets a
  non-person apply a decision to an S1 item.
- **Older tests.** The eight adapted tests (ca4873f) change only because a stage that may set
  `accepted` is now a decider stage and the debrief is split; the asserts move to `debrief-rest` and
  `file-rest`. No assert was removed.
- **Schemas and docs.** `HUB_FEATURES` sorted with `debrief-split`; the OpenAPI body change only;
  AC-9 tests the frozen list and the hash. `docs/events.md`, both guides and both skills are changed
  as "Docs to change" says.

## Findings

### M1 (major): the copy's consumed set (REQ-SPL-9) has no test that fails without it

`src/hub/service.ts:1684` makes a step with `residual` consume only `residual.fps`. This is what keeps
`file-rest` off the decided part when the person finishes R before `file` records: `file-rest` deps
are `[debrief-rest]` only, so it can be ready first. Without the line, the `deps` walk of `file-rest`
reaches no step with `split`, and its consumed set is the whole run.

Scenario (reviewer test above): AC-1, then the owner accepts `s4b` in R and finishes R while `file` is
`ready`. With mutation 11, the `dispositions` input of `file-rest` lists 9 items; its record may file
the 8 decided items again (git rows and tracker links twice in mesh-ai). At HEAD the input is `[s4b]`.
AC-2(a) is the test the spec names, but it runs `file` first; the 8 items then have links and are
no filer's input, so it passes with or without the line. AC-2(b) tests only the other order
(REQ-SPL-9a).

Fix: add the reverse order to AC-2 (R finished before `file` records): assert the `dispositions` input
of `file-rest` is `[s4b]`, and that a record of `file-rest` with a disposition for an item of the
decided part is refused with 422. Show that it fails with mutation 11.

### N1 (minor): four more guards have no test that fails without them

- Mutation 15 (`may_set` check): no AC has a stage whose `consumes` meets the debrief's but whose
  `may_set` has no `accepted` or `deferred`. AC-4(d) uses a debrief that consumes `confirmed` and a
  validator that consumes `open`, so the `consumes` check stops it first. A debrief with the default
  `consumes` (`open`, `confirmed`) and a validator that dismisses 2 items would test the Terms
  ("a validator is never a decider stage").
- Mutation 8 (`cur.residual` guard): AC-5's release of R passes without it, because every item of R is
  left, so no item counts as decided by a decider. The guard is safe, but AC-5 does not test what its
  text says.
- Mutation 10 (`debriefSet` of R): no AC makes the debrief set of R differ from the run's confirmed
  items (for example an item of the decided part reverted to `confirmed` after the split).
- Mutations 2 and 3 (sink filters): `placeHome` does not place an item twice, so the counts of
  `goal.sunk` do not change. The filters only decide which step places an item. Say so in a test
  comment, or assert the `from` of each placed item with an R item accepted with a link before
  `file`'s sink.
- Mutation 22 (`overdue` copied to R): no test. A test with an SLA that D breached before the split
  would show that R emits no second `debrief.overdue` for the same level.

### N2 (minor): more than 500 items left are dropped with no trace

`src/hub/service.ts:8643` keeps `left.slice(0, 500)` in `split.fps` and `residual.fps`, while
`split.left`, the summary and the note give the full count. An item after the 500th is in no debrief
and is not removed from the consumed set of `file`. It stays `confirmed` with no step that shows it,
and the goal can finish. A record has up to 500 items, but a slot's `carry` can add more. This is
spec review r3 N1, which the spec did not close. Fix: do not split when more than 500 items are left
(add the condition to REQ-SPL-4), or carry the rest in R.

### N3 (minor): the skill says a residual brief starts with "Residual of"

`skills/mesh-debrief/SKILL.md:27` and `src/protocol/skill.ts:240`: "its brief starts "Residual of"".
R's brief is D's brief, a blank line, then `Residual of <D id>: …` (REQ-SPL-5, the code at
`service.ts:8669`). A session that checks the start of the brief does not find it. Write "its brief
has a line that starts "Residual of"", or point at `residualOf` in the pre-read.

## Summary

The split, the escalations, the triggers, the idempotence and the gateway contract are correct and
match the spec. The S1 floor holds on every path. `corepack pnpm check` passes, the Postgres store leg
passes, and every RL-51 test was red before the build. One major: the guard that keeps `file-rest` off
the decided part in the reverse order has no test that fails without it (M1). Close M1 and send r2.
