Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-51 spec review, round 2

Scope: `docs/specs/RL-51.md` at 9bc7f03 on `feat/debrief-split` (the revision for r1), against the
request mesh-ai B-394 (verbatim in the review task), the mesh-ai plan
`docs/plans/2026-12-17-deputy-assigned-autonomy-plan.md` (section 6, rows B-p2b and B-p3a) at mesh-ai
`origin/develop` df41ea40, the parallel branch `origin/feat/stage-caps-s2` (617573d), and the code at
9bc7f03 (the same code as `main` at 0.1.70). Reviewer: cold reviewer, 2026-12-17. I did not write the
spec. I read r1 (`docs/specs/reviews/RL-51-spec-r1.md`) and checked everything again.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: exit 0.
- Every line reference of the spec was read at its line.
- mesh-ai, read only: `.mesh/deputy/presets/hybrid/routine-ci.yaml`,
  `scripts/deputy-rows-land.mjs` (`acceptedLinks` `:101`, `parseArgs` `:283`, `main` `:325`-`:345`,
  the accepted check `:405`-`:417`), the plan above.

## The r1 findings

| r1 | Status |
|---|---|
| M1 (S1 in the fixture) | Fixed for AC-1: `may_decide: [S2, S3, S4]`, the S1 floor, the severities, RL-50 merged. AC-3 is not fixed (N1 below). |
| M2 (original dependants not limited) | Fixed in the hub: `split.fps`, REQ-SPL-9a. But REQ-SPL-9a and AC-2(b) name a route that does not exist (M2 below), and the land script still sees both parts (M1 below). |
| M3 (`land-rows-rest` cannot run) | Not fixed: the script change that point 8 asks for does not work (M1 below). |
| M4 (AC-5, AC-6(b) cannot fail) | Fixed: the release trigger, the restart, AC-6(c). |
| N1 to N7 | Fixed. |

## What I checked and found correct

- Line references: `emitReady` 992, `consumedSet` 1612, `submitReview` record 1870, `debriefData` 2071,
  `debriefSet` 2107, `placeHome` 7276, `runSink` 7564, `supersede` 8230, `autoCloseDebrief` 8416,
  `step.released` 3880 (`src/hub/service.ts`); `ReviewRecord` 92, `StoredRecord` 112, `StoredReview`
  121 (`src/protocol/review.ts`); `ReviewUpload` 326, `DebriefSummary` 702, `HUB_FEATURES` 1069
  (`src/protocol/hub.ts`); `Step` `src/protocol/goal.ts:405`; `mesh_review` `src/protocol/tools.ts:68`;
  `reviewUpload` `src/daemon/tools.ts:643` and the body after `:727`; `src/store/hub-store.ts` 977,
  1020, 1168. Two are off (N4).
- "Escalated" today: correct. The hub has no escalation; `ReviewRecord` has `dispositions` only; the
  hybrid Deputy brief says "Leave every other item to the person"; the verdict and its reason live only
  in `deputy.decisions.v1`. The new `escalations` list, kept out of `record`, is precise and safe:
  `StoredRecord` is strict, `StoredReview` and `Step` are not, so a 0.1.70 hub drops the new keys.
- The decider-stage test agrees with the hybrid preset (`deputy`: `consumes: [confirmed]`,
  `may_set: [accepted, deferred]`; `debrief`: `deps: [validate, deputy]`). `file` has
  `may_set: [accepted]` but does not precede the debrief, so it is never a decider stage. The L1
  Deputy changes nothing (AC-4).
- The design choice (residual person-debrief) is justified and matches the request ("your choice")
  and the plan row B-p3a: one Needs-you entry, every RL-4, RL-15 and RL-42 path reused.
- Idempotency: `saveStepIf` of D first, the `residual` marker, the taken-id guard. Sound.
- Triggers: a release emits `step.released` (`service.ts:3880`), not `step.ready`; the new release
  trigger closes the r1 gap. Resume goes through `blocked` and `settle`, so it emits `step.ready`.
- Supersede: `waitingGoal` uses `overlapBusy` (`src/core/pulse.ts:122`), which skips `blocked`
  steps, so a goal that waits on R with blocked copies is superseded (AC-8 can pass). Carry by D's
  local id matches `debriefSet` (`c.step === local(step)`).
- The sink: `runSink` takes `filedItems(lineage, goal)`, which is goal-wide; the filters of REQ-SPL-9
  and REQ-SPL-9a are needed and sufficient for the hub sink.
- Older daemon or shim: the MCP shim registers each tool with `inputSchema: def.input` (a zod shape,
  unknown keys stripped); the daemon spreads `rec` into the body. An older shim drops `escalations`.
- Older hub: `ReviewUpload` extends a strict object, so it answers 400 to `escalations`. Rollback is
  safe for reads; the one write hazard (open copies) is named with its remedy.
- Step ids: `localId` is `^[a-z0-9][a-z0-9-]{0,39}$` (`goal.ts:475`), so the 40-character guard of
  REQ-SPL-4 is right.
- The S1 floor: the split applies no disposition; escalations change no item state; R's
  `auto_accept` is limited to S3 and S4 by the schema. The split cannot make a non-person decide S1.
- Module boundaries: the hub uses core (`cutText`) and protocol; the daemon change stays in daemon
  and protocol. No rule of `.dependency-cruiser.cjs` is broken.
- The gateway contract gives field names (`split.residual`, `residual.of`, `residual.copies`,
  `residual.escalated`, `escalation.reason`, `residualOf`) and routes (`GET /v1/goals/:id` returns the
  steps through `goalDetail`; `GET /v1/steps/:id/debrief`; the event `debrief.split`).

## Findings

### M1 (major): the land-script contract (point 8) does not work; `mesh items <step>` is lineage-wide
Point 8 tells mesh-ai to make `land-rows-rest` "take the branch and the items of the copied filer:
`--from file-rest` (... `mesh items <goal>.file-rest`)". But `mesh items <step>` does not give the
items of a step. The CLI resolves the step to its lineage (`lineageOfStep`,
`src/cli/review-commands.ts:17`) and reads `GET /v1/items?lineage=` (`lineageItems`,
`src/hub/service.ts:2031`): every item of the lineage. The script then keeps every `accepted`
history entry with a `link` and `h.goal === goal` (`acceptedLinks`, mesh-ai
`scripts/deputy-rows-land.mjs:101`), and refuses when those links are not exactly the rows of the
branch (`:414`). So:
- `land-rows-rest`, built exactly as point 8 says, sees the 8 links of `file` and the links of
  `file-rest`, compares them with the rows of `mesh/<goal>-file-rest` only, and always refuses. The
  residual rows are never landed, also after mesh-ai does its part.
- The original `land-rows` refuses too when `file-rest` records its links before `land-rows` runs.
  That is the order of AC-2(b) (the person decides in R while `file` is ready). Then the decided part
  is not landed, and the request ("files and lands the 8") fails in the mesh-ai relay. REQ-SPL-9a
  protects the hub sink and the `file` record, but not this script.
Fix: in "Contract for the gateway" point 8 (and point 7, "Who builds what", Rollout), say that
`mesh items <step>` lists the whole lineage, and that the script, for the original and for the copy,
MUST keep only the accepted-link entries whose `step` is `<goal>.<from>` (`h.step`; the filer's
entry carries its step id). Or define a hub-side step filter (a new read) and say which. Then the
order of AC-2(b) lands each part once.

### M2 (major): REQ-SPL-9a and AC-2(b) name the route `GET /v1/steps/:id/items`, which does not exist
REQ-SPL-9a lists "`GET /v1/steps/:id/items` (`mesh items`)" among the readers of the consumed set,
and AC-2(b) asserts on "`GET /v1/steps/<G>.file/items`". The hub has no such route (the routes under
`/v1/steps/:id` are `context`, `debrief`, `reviews`, `stage-decisions`, `suggest` and the POST
routes; `src/hub/app.ts`). `mesh items` reads `GET /v1/items?lineage=`, which does not use
`consumedSet`. AC-2(b) cannot be implemented as written.
Fix: remove the route from REQ-SPL-9a and AC-2(b), and assert on what exists (the `dispositions`
input of `file`, its `when` check, the record check of `submitReview`, the sink). If a step-scoped
item read is wanted (it would also solve M1), define it as a new route with its OpenAPI change, a
feature, and an AC.

### N1 (minor): AC-3 lets the deputy accept an S1 item
AC-3(a) says "the deputy accepts all 11" and AC-3(b) "11 decided elsewhere". The only item list the
spec defines is the one of AC-1, with 1 S1 item. A headless `deputy` with `may_decide: [S2, S3, S4]`
cannot decide S1 (stage caps today, RL-50 REQ-S2-2 after the merge). Say that AC-3 uses 11 items of
S2 to S4 (or that the S1 item is not in its run).

### N2 (minor): `test/schemas.test.ts` has a frozen list and a document hash
AC-9 says the exact feature lists of `test/schemas.test.ts` "get `debrief-split`". That file holds
`FEATURES_0165` (a frozen 0.1.65 list, `:839`) and adds later features by `splice`
(`test_AC25_HUB_FEATURES_unchanged`, `:871`). It also hashes the whole OpenAPI document against the
0.1.65 hash (`test_AC25_role_is_the_only_change`, `:852`-`:868`), after it deletes the later RL-48
paths. The new `escalations` property changes that hash. Say that the implementation splices
`debrief-split` into the expected list (RL-50 splices `stage-caps-s2` in the same test) and deletes
`escalations` from the review body schema before the hash, so that AC-9 can pass.

### N3 (minor): the literal acceptance of the request is not one test
The request's acceptance is "8 decided and 3 escalated ... one residual step for the 3, which keep
their reasons". AC-1 tests 2 escalated and 1 undecided, so only 2 reasons are checked. The design
covers the literal case, but add it (for example AC-1 with the S3 item escalated too, and a separate
case for the undecided item) so that "the 3 keep their reasons" is tested as asked.

### N4 (minor): two line references are off
`src/mcp/shim.ts:68` registers the aide tools (RL-44); the `mesh_review` tool of a normal session is
registered at `:78`. `DebriefView` is at `src/protocol/hub.ts:684`, not `:685`.

### N5 (minor): the brief of a copy is not cut
REQ-SPL-5 cuts R's brief to 8000 characters but not the copies' briefs (the original brief plus one
line). A plan brief is at most 8000 (`PlanStep`, `goal.ts:582`). Cut the copies' briefs the same way.

### N6 (minor): when the copy set is taken
REQ-SPL-5 copies "every step ... that depends on D ... and is `blocked`". After the settle of
REQ-SPL-6, `file` is `ready`. Say that the copy set is taken before D becomes `done` and before the
settle.

## Summary

The r1 revision fixed the fixture of AC-1, the hub-side limit of the original dependants, the
release trigger and the seven minor findings. The design, the idempotency and the rollback hold. Two
changes are needed before approval: a land-script contract that works with a lineage-wide
`mesh items` (M1), and the removal of a route that does not exist from REQ-SPL-9a and AC-2(b) (M2).
