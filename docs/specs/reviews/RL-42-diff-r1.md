Author-role: reviewer

Verdict: APPROVED

# RL-42 diff review, round 1

Scope: `git diff a9fdd08 0b2a52b` on `feat/rl42-debrief-auto-close` (fbbc4a3, a70cb69, 25c9824, 941bd2d,
0b2a52b) against `docs/specs/RL-42.md` and the owner decision of 2026-12-16 (mesh-ai
`reviews/owner/2026-12-16-empty-debrief-auto-close.md`, option A). Reviewer: cold reviewer, 2026-12-16.

## Runs (Node 24.22.2)

- `npx tsc --noEmit`: exit 0. `npx eslint src/hub/service.ts test/debrief-auto-close.test.ts`: clean.
- `npx vitest run` (whole suite): 209 files passed, 3491 passed, 122 skipped, 0 failed (37.8 s).
- Fail-first: a detached worktree at a70cb69 (the tests, no implementation),
  `test/debrief-auto-close.test.ts`: 6 of 6 fail, each on the auto-close assertion
  (`expectAutoClosed`, lines 66, 82, 95, 116, 132, 174), not on a setup or import error. Removing the
  REQ-DAC-8 check would turn AC-6 red at line 160; removing the held check is covered by AC-2 line 84
  and AC-6 line 152.
- Live data check (read-only, `mesh items G105.debrief --all --json`): no item of the G105 lineage has
  a newest state-changing entry made by `G105.debrief` (7 accepted by G59.debrief or G150.deputy,
  11 resolved by folds, 5 dismissed by G105.validate), so the backfill closes G105.debrief.

## What was checked and holds

- **Trigger coverage.** Every `saveItem` that changes a state is marked: fold (2 sites), `applyDisposition`
  (stage, debrief session, overrule, `decides_for`, review-submit, SLA auto-accept), revert, resolve,
  reopen. Retarget (`saveItem` at service.ts:7791) is not marked, as REQ-DAC-4 says. Every caller of
  these sites runs inside `goalTx` (`submitReview`, `disposeStep`, `overruleDisposition`,
  `stageDecide`, `revertDisposition`, `decideReview`, `resolveItem`, `reopenItem`, `debriefSlaTick`).
- **Transaction and AsyncLocalStorage.** The map is created inside the `store.tx` callback, after
  `serialize()`, so a Postgres retry (`PgDb.transaction` calls `once(fn)` again) starts with a fresh
  map. A nested `goalTx` joins the outer map and does not run a second check. The sqlite turn queue
  runs `fn` through `prev.then(fn)` registered in the caller's context, and `afterCommit` callbacks are
  queued from `transaction()` outside `itemWrites.run`, so no map leaks into the next transaction.
  There is no fire-and-forget promise inside a `goalTx` that later opens one. The check runs under
  the `events` lock, after `fn`, before COMMIT; a throw in `fn` rolls back and closes nothing.
- **Wrong-debrief guards.** `ready` only (claimed and paused are left to the holder; AC-2, AC-6);
  goal not done or dropped; at least one debrief item (`rowsOf` on the debrief set, so a debrief whose
  run raised and carried nothing is left, AC-3); "left to decide" is `debriefData(...).items`, the same
  list `GET /v1/debriefs` counts; REQ-DAC-8 compares the newest `to !== from` entry's `step` with the
  debrief id, which covers session decisions, review-submit and SLA auto-accept (their `seenAt.step`
  is the debrief). Debriefs of other goals that share the lineage are each judged on their own set;
  the lineage key the writes record is the same key `debriefSet` derives (`record.lineage`, else
  `lineageOf`). `saveStepIf(done, cur)` makes a concurrent claim lose cleanly.
- **Settle.** `autoCloseDebrief` mirrors `skipStage`: `settleSteps`, `endOffersLeavingReady`,
  `emitReady` (offers on a stuck goal), `emitSkipped`, `sinkAfter`, `goalComplete` → `markGoalDone`,
  `supersedeReviews` for steps moved from `blocked`. `runSink`, `supersedeReview` and `markGoalDone`
  write no item state, so the loop does not need a second pass.
- **Backfill.** Called from `tick()`, which `server.ts` runs only on the replica holding the tick lock;
  one `goalTx` per ready debrief, each re-reading the step; a leader handover runs it again on the new
  leader, which is harmless (`saveStepIf`, and an already-closed debrief is not `ready`).
- **Event consumers.** `step.done` without `user`: the hub's activity text (`finished <step>`),
  `core/trail.ts` and `filedAfterClose` do not read `user` or `round`. mesh-ai
  `apps/gateway/src/hub/wire.ts:773` has `user` optional; `eventMetrics.metricRecord` drops undefined
  fields; the audit records require `user` and so skip it. Rollback: an older hub stores and serves
  the payload as free-form.
- **Docs.** `docs/events.md` row, concepts, scheduled reviews; `HUB_FEATURES` sorted with
  `debrief-auto-close`; the two `/healthz` tests updated with it.

## Findings

No BLOCKING finding.

- **N1 (non-blocking) - the backfill flag is set before its first read.** `src/hub/service.ts:8326`
  sets `debriefBackfilled = true` before `listSteps({ state: "ready" })`, which is outside the
  `try`. Scenario: the database fails that one read (a Postgres blip in the first leader tick); the
  tick throws, and this process never runs the backfill again until it restarts. Fix: set the flag
  after the list was read (or wrap the read in the `try` and reset the flag on failure).
- **N2 (non-blocking) - the check scans every ready debrief on every item write.**
  `src/hub/service.ts:8309-8321` lists all `ready` steps and, for each ready debrief, reads its goal,
  the goal's steps, its run record and its slot (`debriefSet`) before it filters on the written
  lineage; this runs inside the `events` lock of each resolve, fold and disposition. With today's
  ~10 ready debriefs this is cheap; it grows with the number of open debriefs. Fix (later): filter on
  the lineage first (for example `debriefSet` only for debriefs whose goal's `refs`/run step can
  match, or a lineage → debrief index), or say in the spec that the cost is bounded by open debriefs.
- **N3 (non-blocking) - an error in the check fails the write that triggered it.** `goalTx`
  (`src/hub/service.ts:698-702`) awaits `autoCloseDebriefs` inside the person's transaction, so a
  throw while closing an unrelated debrief of the same lineage (a missing goal row, a report read)
  turns `mesh items resolve` or a debrief decision into a 500. No throw path was found in the code
  reached today (`runSink`, `markGoalDone`, `supersedeReviews` do not throw on missing data), so this
  is a robustness note. Fix (optional): catch JavaScript errors per debrief and log them as the tick
  does; a SQL error still aborts the transaction on Postgres, which is correct.
- **N4 (non-blocking) - "decided elsewhere" also counts items outside `consumes` that nobody
  decided.** `src/hub/service.ts:8358-8359` uses the number of debrief items. The pulse preset
  `routine-audit` has a debrief with `consumes: [confirmed]`: an item that the validate stage left
  `open` is not left to decide (REQ-DAC-1, as `GET /v1/debriefs` counts it), but the summary says it
  was decided elsewhere. Behaviour is as specified and as before (the person saw 0 items too); only
  the text over-claims. Fix (optional): word it `<N> items, none left to decide`, or count only rows
  whose state is a disposition or `resolved`.
- **N5 (non-blocking, informational) - closing starts the dependants at once.** The backfill on
  deploy closes every empty ready debrief in one tick, and each close readies its dependant and
  offers it on a stuck goal. For G105 this makes `G105.file` ready and offered to ghost2-arthas; its
  `dispositions` input is the accepted items without a `link` (`consumedNow`), today only
  `7rqodw74xzkpjhat` (accepted by G150.deputy), so one filer run files one row. This is what a person
  closing the debrief would cause too; the rollout record should expect these filer runs.
- **N6 (non-blocking) - mesh-ai metrics count an auto-close as a step done on the first try.**
  `apps/gateway/src/metrics/effectiveness.ts:102` and `hub/eventMetrics.ts:460` count every
  `step.done` (as they already count a finding step the hub resolved). Fix (mesh-ai, later): skip
  `step.done` whose payload has `by: "hub"` in effectiveness, if the owner wants auto-closes out of
  the first-try rate. Cross-repo; not a change to this diff.
- **N7 (non-blocking) - AC-4's "a second tick writes nothing" holds by the per-process flag.** The
  second tick in `test/debrief-auto-close.test.ts:118-122` does not run the backfill again, so it
  does not show that a second check finds nothing to do; AC-6's restart (line 161-167) does show the
  rule leaving a debrief alone on a fresh process. No change needed.

## Declared choices

All accepted: the AsyncLocalStorage collector per `goalTx`; `step.done` with `{by: "hub", reason:
"auto-closed", cause}` and no round or review record; settling as `skipStage`; the once-per-process
backfill on the first leader tick; REQ-DAC-8; the stated gap for a debrief without `when` that becomes
ready already empty (it closes at the next item write of its lineage or the next process start);
zero-item debriefs unchanged; reopen never reopens the debrief.
