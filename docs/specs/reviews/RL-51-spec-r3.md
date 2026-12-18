Author-role: reviewer

Verdict: APPROVED

# RL-51 spec review, round 3

Scope: `docs/specs/RL-51.md` at 3009f29 on `feat/debrief-split` (the revision for r2), against the
request mesh-ai B-394 (verbatim in the review task), the mesh-ai plan
`docs/plans/2026-12-17-deputy-assigned-autonomy-plan.md` (section 6, rows B-p2b and B-p3a) at mesh-ai
`origin/develop` df41ea40, the parallel spec RL-50 (`origin/feat/stage-caps-s2`), and the code at
3009f29 (the same code as `main` at 0.1.70). Reviewer: cold reviewer, 2026-12-18. I did not write the
spec. I read r1 and r2 and checked everything again.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: exit 0.
- Every line reference of the spec was read at its line.
- mesh-ai, read only: `.mesh/deputy/presets/hybrid/routine-ci.yaml`,
  `packages/event-schema/src/deputy.ts` (`:60`, `:63`, `:73`), `apps/gateway/src/deputy/attention.ts`
  (`:200`-`:207`), `scripts/deputy-rows-land.mjs` (`stepSlug` `:47`, `acceptedLinks` `:101`, `:283`,
  `:333`, `:336`, `:409`, `:414`).

## The r2 findings

| r2 | Status |
|---|---|
| M1 (land-script contract; `mesh items` is lineage-wide) | Fixed. Point 8 states that `mesh items <step>` reads the whole lineage and requires the `h.step === "<goal>.<from>"` filter for the original and for the copy. I checked that the filter works: `applyDisposition` writes `step` from `seenAt` (`src/hub/service.ts:1981`), and every caller sets `seenAt.step` to the full step id (`:1796`, `:2480`). The filer's accepted entry therefore carries `<goal>.file` or `<goal>.file-rest`. The fail-safe before mesh-ai ships the filter (a refusal, no wrong landing) is correct. |
| M2 (`GET /v1/steps/:id/items` does not exist) | Fixed. The route is gone. AC-2(b) asserts on the `dispositions` input, the `when` check, the record check and the sink. The 422 of AC-2(b) matches the code: an fp that is not in `consumedSet` gives `no item <fp> in the record of <run>` (`service.ts:1756`). |
| N1 to N6 | Fixed. |

## What I checked and found correct

- Line references: `emitReady` 992, `consumedSet` 1612, `submitReview` record 1870, `lineageItems`
  2031, `debriefData` 2071, `debriefSet` 2107, `step.released` 3880, `placeHome` 7276, `runSink` 7564,
  `supersede` 8230, `autoCloseDebrief` 8416 (`src/hub/service.ts`); `ReviewRecord` 92, `StoredRecord`
  112, `StoredReview` 121, `HistoryBase` 157 (`src/protocol/review.ts`); `ReviewUpload` 326,
  `DebriefView` 684, `DebriefSummary` 702, `HUB_FEATURES` 1069 (`src/protocol/hub.ts`); `Step` 405 and
  `PlanStep` brief 582 (`src/protocol/goal.ts`); `mesh_review` `src/protocol/tools.ts:68`;
  `reviewUpload` `src/daemon/tools.ts:643` and the body after `:727`; `src/mcp/shim.ts:78`;
  `src/store/hub-store.ts` 977, 1020, 1168; `lineageOfStep` `src/cli/review-commands.ts:17`. All match.
- "Escalated" today: correct and precise. The hub has no escalation. `ReviewRecord` has
  `dispositions` only. The hybrid Deputy brief says "Leave every other item to the person". The
  verdict `escalate` and its reason live only in `deputy.decisions.v1`, which the gateway reads
  (`attention.ts:205`). The new `escalations` list is kept out of the strict `StoredRecord`, so a
  0.1.70 hub reads the stored review.
- Older daemon and shim: the daemon parses tool input with the non-strict
  `z.object(TOOLS[tool].input)` (`src/daemon/tools.ts:322`) and the shim registers the zod shape, so an
  older component drops `escalations`. An older hub refuses the key with 400 (`ReviewUpload` is
  strict). Rollback is safe for reads; the one write hazard (open copies, ignored `split.fps`) is named
  with its remedy.
- The request's acceptance: AC-1 is the literal case (8 decided, 3 escalated, 3 reasons checked on
  R and on its pre-read; `file` and `land-rows` run with no person; one residual step). AC-3 covers
  "all decided closes as today" (with and without `when`, and RL-42 AC-1 to AC-6). AC-4 covers the L1
  Deputy in its real shape and in the `deps` shape.
- RL-42 still passes with the new `ready` and `release` causes. RL-42 needs at least one debrief item
  (`autoCloseDebrief`, `if (!rows.length) return false`), so the empty debrief of RL-42 AC-3 stays
  `ready`. In RL-42 AC-6 the released debrief has an item decided here, so neither rule closes it.
- The S1 floor: the split applies no disposition. Escalations change no item state. R keeps D's
  `auto_accept`, which `AutoAccept` limits to S3 and S4. The copies of `file` consume `accepted` only,
  and REQ-SPL-9a stops the original `file` from acting on R's items. The fixture of AC-1 and AC-3 uses
  `may_decide: [S2, S3, S4]` and never lets the deputy decide S1, so it passes with RL-50 REQ-S2-2 and
  REQ-S2-3 merged. No path lets a non-person apply S1.
- Idempotency: the `saveStepIf` of D is the first write; the `residual` marker stops a second split;
  the taken-id guard stops a replay. AC-5 and AC-6 test a release transaction and a hub restart, so
  the guards can fail the test.
- The residual design (a person-debrief) is justified: one step, one Needs-you entry, and the RL-4,
  RL-15 and RL-42 paths are reused. A finding step is fix work for one accepted item and has no
  decision route.
- Contract for the gateway: the field names (`split.residual`, `residual.of`, `residual.copies`,
  `residual.escalated`, `escalation.reason`, `residualOf`), the routes (`GET /v1/goals/:id`,
  `GET /v1/steps/:id/debrief`, `GET /v1/debriefs`, `GET /v1/attention?team=1` with kind `debrief`,
  `service.ts:6007`) and the event `debrief.split` exist or are defined. Today's gateway finds D
  `done` and drops its entry (`REVIEW_FINISHED`); the contract tells it to point the entry at R.
- Steps outside a plan: R and the copies have `deps`, so `stageTimes` takes `readyAt` from the deps
  (`src/core/stage-times.ts:26`), not from a plan. RL-9 finding steps already live outside a plan.
- Module boundaries: the hub uses core (`cutText`) and protocol; the daemon change stays in daemon and
  protocol. No rule of `.dependency-cruiser.cjs` is broken.
- AC-9: `debrief-sla` < `debrief-split` in sort order; the splice and the hash deletion match
  `test/schemas.test.ts:852`-`:877`.

## Findings

### N1 (minor): no rule when more than 500 items are left
REQ-SPL-8 says `split.fps` and `residual.fps` hold "at most 500" items. A debrief set can hold more:
a record has up to 500 items (`ReviewRecord.items`), and a slot's `carry` adds up to 1000 fps per entry
(`Carry`, `src/protocol/pulse.ts:131`). The spec does not say what the hub does when more than 500
items are left. If the implementation puts a `max(500)` on the new `Step` fields, a stored step with
more fails `Step.parse` on every read of its goal. Add one condition to REQ-SPL-4 ("D has at most 500
items left to decide"; with more, no split) or say that the list is not bounded.

### N2 (minor): the branch name of a copied filer is lower case
Point 8 writes the branch as `mesh/<goal>-file-rest`. The land script builds it with `stepSlug`
(`scripts/deputy-rows-land.mjs:47`), which makes it lower case (`mesh/g17-file-rest` for `G17`). Write
`mesh/<stepSlug(<goal>.file-rest)>` or say "lower case", so that mesh-ai does not build a second form.

## Summary

The r2 revision fixed both major findings: the land-script contract now works with a lineage-wide
`mesh items` (filter by `h.step`), and the AC asserts only on reads that exist. The request's
acceptance is met, the S1 floor holds, the older-hub, older-daemon and rollback cases are safe, and
the gateway contract names its fields and routes. Two minor points remain; they can be fixed in the
implementation branch.
