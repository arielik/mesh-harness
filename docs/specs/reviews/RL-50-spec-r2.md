Author-role: reviewer

Verdict: APPROVED

# RL-50 spec review, round 2

Scope: `docs/specs/RL-50.md` at 61e9135 on `feat/stage-caps-s2`, against the request mesh-ai B-393
(verbatim in the spec), the mesh-ai plan `docs/plans/2026-12-17-deputy-assigned-autonomy-plan.md`
(mesh-ai `origin/develop` df41ea40, §6 rows B-p2b and B-p3a), and the code at 61e9135 (the same code
as `main` at 0.1.70). Reviewer: cold reviewer, 2026-12-17. I did not write the spec. I read review r1
(`RL-50-spec-r1.md`) and checked every fact again.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: up to date.
- `corepack pnpm boundaries`: no violations (293 modules). The change stays in `src/core/policy.ts`,
  `src/hub/service.ts` and `src/protocol/hub.ts`. The new parameter type `Decider` comes from
  `src/protocol/review.ts`, which `src/core/policy.ts` already reaches through `../protocol/index.ts`.
  No boundary is crossed.
- `grep -rh may_decide --include='*.yaml' /home/ghost/vpc-devel | sort | uniq -c`: 172 lines, all
  `may_decide: [S3, S4]`. F-7 is correct.

## What I checked and found correct

- F-1: `AUTO_ACCEPT_RULE` (`src/protocol/goal.ts:461`) is the error text of the `AutoAccept` enum only
  (`:463-467`, used at `:553`). `validatePolicies` limits `auto_accept` to a debrief
  (`src/core/policy.ts:92-97`). `autoAccept` (`src/hub/service.ts:8490-8505`) takes only items whose
  latest disposition is an agent's `confirmed`. It does not touch a stage record. The request's premise
  is wrong, and the spec says so.
- F-2, F-3: `may_decide` is `z.array(Severity)` with `S1` to `S4`. `stageCapProblem`
  (`src/core/policy.ts:136-137`) is the only severity check, on the review route (`service.ts:1739`,
  `:1757`, only when `capped`) and on the remote route (`:2469`, always). The existing RL-34 test
  `test/stage-decide-remote-rl34.test.ts:28` already decides with `may_decide: [S2, S3]`, which confirms
  that 0.1.70 applies S2 under a list with S2.
- F-4, F-5: mesh-ai `.mesh/deputy/stages/hybrid.yaml` and `autonomous.yaml` (lines 11-12) hard-code
  `may_set` and `may_decide: [S3, S4]`; the stage is `mode: headless` (line 4). `stageSeverities`
  (`apps/gateway/src/deputy/policy.ts:52-55`) feeds only `deputy_severities` (`:125`).
  `pinnedShape` (`:140-147`) reads the level from `may_set`. The hub has no level.
- D-1 is the right answer to "what does the hub know of L3/L4": nothing. L3 and L4 are the stage's
  `may_set`; the severity limit is `may_decide`. The mesh-ai plan (line 246-247, MESH-OQ-DEPUTYAUTO-1)
  gives S2 the same dispositions per level as S3 and S4, so one `may_set` per stage is enough.
- F-6: `deciderOf` (`service.ts:1689-1691`) and `runHeld` (`:2966-2975`) match the corrected text
  (declared `mode: headless`, or an accepted headless offer held by a `print` session).
- F-8: `validatePolicies` runs at plan time (`service.ts:3636`) and in `presetProblems` (`:4907`),
  which `presetChecks` (pulse create, pulse update, ingest) and `checkPreset` (`POST /v1/presets/check`)
  call. REQ-S2-3 reaches the pulse and the preset check as stated.
- S1 safety: with the change, an agent decider on a stage with `may_decide` can never apply S1. If the
  list lacks S1, the existing list check refuses; if it holds S1, REQ-S2-2 refuses. Both checks run
  before the overrule guard, the RL-6 precedence and the suspension on the review route, and on the
  remote route after the 409 `decider-suspended` refusal only (which applies nothing). The one agent
  path left (a stage without `may_decide`) is named in Out of scope with the reason (D-2: filer and
  validator stages must go on deciding S1), and the client contract says to always send `may_decide`.
  The mesh-ai Deputy stage always has it.
- auto_accept: D-4 and REQ-S2-4 keep `AutoAccept` at S3 and S4 with the same text. AC-2 and AC-8
  test it.
- Older hub: correct and safe. 0.1.70 applies S2 under a list with S2 and does not refuse S1 in the
  list (F-3); the spec corrects the request on this point. The gate is the client's rule. The client
  never lists S1 (F-7), so an older hub without the floor changes nothing for it. Rollback writes no
  new shape; S2 decisions stay overrulable with the RL-31 overrule, which the older hub has.
- REQ-S2-5: `stage-caps-s2` sorts after `stage-caps` and before `stage-decide-remote` in
  `HUB_FEATURES` (`src/protocol/hub.ts:1069`) and in `test/health-hub.test.ts:439`. The RL-51 branch
  adds `debrief-split` at another place in the same list; the merge is trivial.
- The request's three acceptance cases map to AC-3 and AC-4 (S2 under a list with S2 is accepted),
  AC-6 and AC-7 (S1 refused) and AC-5 (S2 under a list without S2 is refused).
- AC-6 is now testable. The person case uses an interactive stage `triage`; `deciderOf` gives the
  person. The RL-21 case can use the helper pattern of `test/step-assign-for.test.ts:477-493` (offer
  headless, bind to a `print` session, record as the agent). A stored `may_decide` with S1 can be
  written with `store.saveSteps`, as `test/stage-caps-rl31.test.ts:459-461` does.
- The overrule route (`service.ts:2348-2400`) has no severity check, so AC-8 part 1 works for S2.
- Docs: the lines named exist (`scheduled-reviews.md:370`, `:388`; `concepts.md:1171`;
  `operations.md:42`, `:99`). `test/docs-rl31.test.ts` and `test/docs-rl15.test.ts` do not assert the
  text that changes.
- Review r1: M1 and N1 to N4 are each answered as the table in the spec says.

## Findings

No major finding.

### N1 (minor): the fixture does not name the debrief step or the `deputy` stage's `may_set` in AC-6

AC-3 ("the debrief no longer lists them"), AC-7 (a `decides_for` step decides items of "another
goal's debrief") and AC-8 (overrule, SLA) need a debrief step, but the fixture paragraph names only the
audit, the validate stage, `deputy` and `triage`. AC-6 part 1 does not give the `may_set` of `deputy`
(it must hold `accepted`). Add to the fixture: a debrief step (default `consumes: [open, confirmed]`,
`DEBRIEF_CONSUMES`, `src/core/policy.ts:30`) after `deputy`, and in AC-7 the second goal that holds the
`decides_for` step. Say that AC-6 uses the AC-3 `may_set`. The implementer can infer all of this, so
it does not block.

### N2 (minor): name the existing tests that the signature change touches

REQ-S2-2 adds a parameter to `stageCapProblem` between `d` and `today`. The five existing calls in
`src/core/policy.test.ts:480-484` (RL-31 unit test) then no longer compile. Add them to the Tests
section ("the RL-31 calls of `stageCapProblem` gain the decider argument") so that the change is not
read as a test edit outside scope.

## Verdict

APPROVED. The request's acceptance is met, S1 cannot be applied by an agent on a stage with
`may_decide`, the facts F-1 to F-8 are correct, every AC is testable, the older-hub and rollback
cases are safe, and no module boundary is crossed. N1 and N2 can be fixed while the code is built.
