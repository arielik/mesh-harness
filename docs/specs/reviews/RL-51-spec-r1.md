Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-51 spec review, round 1

Scope: `docs/specs/RL-51.md` at def875f on `feat/debrief-split`, against the request mesh-ai B-394
(verbatim in the review task), the mesh-ai plan `docs/plans/2026-12-17-deputy-assigned-autonomy-plan.md`
(section 6, rows B-p2b and B-p3a) at mesh-ai `origin/develop` df41ea40, the parallel spec RL-50
(`origin/feat/stage-caps-s2`, 90d2bcc, approved in r2), and the code at def875f (the same code as `main`
at 0.1.70). Reviewer: cold reviewer, 2026-12-17. I did not write the spec. This is the first review of
RL-51; no earlier review exists.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: exit 0.
- Every line reference of the spec was read at its line (list below).
- mesh-ai, read only: `.mesh/deputy/presets/{hybrid,autonomous,observe}/routine-ci.yaml`,
  `packages/event-schema/src/deputy.ts`, `apps/gateway/src/deputy/attention.ts`,
  `scripts/deputy-rows-land.mjs`, the plan above.

## What I checked and found correct

- Line references: `debriefData` 2071, `debriefSet` 2107, `consumedSet` 1612, `emitReady` 992,
  `placeHome` 7276, `runSink` 7564, `supersede` 8230, `autoCloseDebrief` 8416 (`src/hub/service.ts`);
  `ReviewRecord` 92, `StoredRecord` 112, `StoredReview` 121 (`src/protocol/review.ts`); `ReviewUpload`
  326, `DebriefView` 685, `DebriefSummary` 702, `HUB_FEATURES` 1069 (`src/protocol/hub.ts`); `Step`
  `src/protocol/goal.ts:405`; `mesh_review` `src/protocol/tools.ts:68`; `reviewUpload`
  `src/daemon/tools.ts:643`; `src/store/hub-store.ts` 977, 1020, 1168; `src/mcp/shim.ts:68`;
  `cutText` in `src/core/finding-step.ts`. All match.
- "Escalated" today: correct. `ReviewRecord` has `dispositions` only; the hybrid Deputy brief says
  "Set a disposition only for an accept or defer verdict ... Leave every other item to the person";
  the verdict `escalate` and its `DeputyEscalateReason` live only in `deputy.decisions.v1`
  (`deputy.ts:60-63`, `:73`), which the hub stores as an opaque artifact. To the hub an escalated
  item and an untouched item are the same. The new optional `escalations` list is a sound, precise
  definition, and keeping it out of `record` is right: `StoredRecord` extends a strict object, while
  `StoredReview` and `Step` are not strict, so an older hub drops the new keys.
- Older hub: `ReviewUpload` is strict and `body()` lets the `ZodError` reach the handler at
  `src/hub/app.ts:713`, which answers 400. Correct.
- `submitReview` builds `record = { ...fields, items }` (`service.ts:1870`); the implementation must
  take `escalations` out of `fields` first. REQ-SPL-2 says so.
- The decider-stage test agrees with the presets: hybrid `deputy` `may_set: [accepted, deferred]`,
  autonomous `[accepted, deferred, dismissed]`, both `consumes: [confirmed]`, debrief
  `deps: [validate, deputy]`. Validators (`may_set: [confirmed, dismissed]`) are never deciders.
- The design choice (residual person-debrief) is justified: one step, one Needs-you entry, every
  RL-4/RL-15/RL-42 path reused. The finding-step alternative is correctly rejected.
- Idempotency through `saveStepIf` and the `residual` marker is sound. The RL-42 "ready" trigger is a
  real gap of today: a debrief made ready with nothing left closes only at the next process start
  (`autoCloseDebriefs` runs only on item writes, `debriefBackfill` once per process).
- Supersede: `waitingGoal` refuses a goal with machine work, so `file` of the decided part is never
  dropped while it runs. Carry by D's local id matches the carry lookup (`c.step === local(step)`,
  `service.ts:2116`; `debriefs.add(local(s))`, `:1630`).
- `placeHome` updates an open finding step in place, so a second sink of the same item adds no second
  finding step.
- The S1 floor: the split applies no disposition; R keeps D's `auto_accept`, which the schema limits
  to S3 and S4. The split itself cannot make a non-person decide S1.
- OpenAPI: `Step`, `DebriefView` and `DebriefSummary` do not appear as typed schemas in
  `schemas/hub-api.openapi.json`; only the review body changes. Event types are free strings.
- Module boundaries: hub imports core (`cutText`) and protocol only; the daemon change stays in
  daemon and protocol. No rule of `.dependency-cruiser.cjs` is broken.
- The gateway contract answers the request's question (a field on the goal read, a field on the
  debrief read, and an event), with field names and routes.

## Findings

### M1 (major): the test fixture lets a headless Deputy decide S1, and RL-50 refuses that plan
The relay fixture of the acceptance criteria gives `deputy` `may_decide: [S1, S2, S3, S4]`. AC-1 does
not give the severities of the 11 items, so the 8 that the deputy accepts may include S1: a non-person
applies S1 in the test that is to prove the request. Also, RL-50 ships in the same 0.1.71 release and
refuses this plan: REQ-S2-3 refuses `may_decide` with `S1` on a `mode: headless` step at plan time,
and REQ-S2-2 refuses an S1 disposition from an agent at record time. After the merge, AC-1 to AC-8
cannot run as written.
Fix: use `may_decide: [S2, S3, S4]` (the L3 list after the amendment) or `[S3, S4]` (the preset of
today). Give the 11 items severities in AC-1 (for example: 1 S1 that the deputy escalates with reason
`s1`, 1 S2 escalated `no-precedent`, 1 S3 with no entry, 8 S2 to S4 accepted). Say that the test must
pass with RL-50 merged.

### M2 (major): the original dependants of D are not limited to the decided part
REQ-SPL-9 limits the copies to `residual.fps`, but nothing limits `file`, `land-rows` and the other
steps that wait for D to the decided part. `file` becomes ready in the same transaction as R. If the
person decides in R before `file` runs (the runner is busy or offline, or the fleet is paused), the
items accepted in R are `accepted` rows of the same run and goal. Then `file`'s consumed set,
`dispositions` input and `when` include them, the filer reserves and commits rows for them, and
`file-rest` does the same again. The result is two backlog rows per item and two landings. The spec
claims "the decided part is never placed twice"; the opposite case, the residual part filed twice,
is open.
Fix: record the items left at the split on D (for example `split.fps`, at most 500) and require that
every step that depends on D and is not in the residual tail excludes those fps from its consumed set,
its `when` check, its `dispositions` input and its sink (`filedItems` filter). Add a check to AC-2:
the owner decides in `debrief-rest` before `file` records; `file` still lists only the 8.

### M3 (major): `land-rows-rest` cannot run in the mesh-ai relay as copied
A copy keeps the original brief. The brief of `land-rows` runs `node scripts/deputy-rows-land.mjs
<goal>`. That script refuses unless `MESH_STEP` is `<goal>.land-rows` (mesh-ai
`scripts/deputy-rows-land.mjs:333`), takes the branch `mesh/<goal>-file` (`--from` default `file`,
`:283`, `:336`) and reads `mesh items <goal>.file` (`:409`). So `land-rows-rest` refuses and, by its
brief, ends with a question for the owner: a second person hand-off, and the residual rows are never
landed. "Contract for the gateway", point 7, and "Who builds what" do not list this coupling, and the
spec states as a fact that `land-rows-rest` lands the items.
Fix: add to "Contract for the gateway" (and to "Who builds what") what a step-bound script must do with
a copy: find the original by `residual.copies` (or by the `-rest` suffix), accept
`MESH_STEP=<goal>.<id>-rest`, and take the branch of the copied filer (`--from file-rest`). Say that
until mesh-ai does this, the residual tail files but does not land. Alternatively, define a hub-side
way for a copy to know its source (for example `MESH_STEP` stays the copy, and `mesh_context` serves
`residual`), and say which.

### M4 (major): AC-5 and AC-6(b) cannot fail on the guard they claim to test
The split is checked only in a transaction that emitted `step.ready` for a debrief and in the first
tick of a process (REQ-SPL-10). A release emits `step.released`, not `step.ready`
(`service.ts:3880`), and `debriefBackfill` runs once per process. So "a later tick does not split it"
in AC-5 (after a hold and a release of `debrief-rest`) and in AC-6(b) (after the session decision and
the release) passes even with the `residual` guard or the decided-here guard removed: no check runs.
The same gap is a behaviour question: a debrief held at deploy time and then released with no decision
is not split until the next hub start.
Fix: in AC-5 and AC-6(b), restart the hub (a new process, its first tick as leader) after the release
and assert no write. Decide whether a release of a ready debrief is a trigger; if it is, add it to
REQ-SPL-10 and test it; if not, say in REQ-SPL-10 and Rollout that such a debrief is split at the next
hub start.

### N1 (minor): the escalation reason is not redacted
`reviewUpload` redacts the `reason` of each disposition and the summary (`src/daemon/tools.ts`, body
built after line 727). The escalation `reason` is free text too and is stored on the review, on R and
in R's brief. Say in REQ-SPL-3 that the daemon redacts it the same way and counts it in `redactions`.

### N2 (minor): the rollback note names the wrong sender
The gateway does not send the review body; the Deputy's agent does, through the daemon, which has no
knowledge of hub features. After a hub rollback, a stage brief rendered while the feature was listed
still asks for `escalations`, and the record gets 400 `invalid request` (unrecognized key). Say so in
"Rolling back", and say what the agent does (call `mesh_review` again without the key).

### N3 (minor): the observe variant is described incompletely
In mesh-ai the observe variant's `debrief` has `deps: [validate]`: the L1 `deputy` is not a dependency
of the debrief at all, so it can never be a decider stage of D for two reasons. Say so in Terms, and
make AC-4(a) say which shape it tests (the real one, or `deputy` in the deps with no `may_set`; both
are useful).

### N4 (minor): R's SLA clock and `overdue`
`stageTimes` gives R the `readyAt` of D (same `deps`), so R inherits D's SLA clock. R gets no
`overdue` field, so for a backfill split of a debrief whose SLA has passed, R emits `debrief.overdue`
again at the next SLA tick. State the intended behaviour (copy `overdue` to R, or accept one repeat).

### N5 (minor): exact feature lists in other tests
`test/health-hub.test.ts`, `test/m46-ops.test.ts` and `test/schemas.test.ts` hold exact feature lists
(they contain `"debrief-auto-close"`). Name them in AC-9 or "Tests"; RL-50 changes the same lines, so
the merge touches them.

### N6 (minor): the conditional save comes first
REQ-SPL-11: say that `saveStepIf` of D is the first write of the split, and that when it fails the
transaction writes nothing (no tail). On a Postgres hub a ready-trigger transaction and the backfill
transaction can check the same D.

### N7 (minor): reasons are lost on supersede
REQ-SPL-12 carries only fingerprints. The escalation reasons stay on the dropped R. Say so in
"Contract for the gateway", point 5, so that the gateway does not expect them in the next goal.

## Summary

The design is right and well argued, the code facts hold, and the gateway contract is clear. Four
changes are needed before approval: a fixture that respects the S1 floor and RL-50 (M1), a limit of
the original dependants to the decided part (M2), the mesh-ai coupling for step-bound scripts of the
copies (M3), and AC-5 and AC-6(b) checks that can fail (M4).
