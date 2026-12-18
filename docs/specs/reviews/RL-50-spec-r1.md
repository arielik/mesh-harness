Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-50 spec review, round 1

Scope: `docs/specs/RL-50.md` at 9df3f90 on `feat/stage-caps-s2`, against the request mesh-ai B-393
(verbatim in the spec), the mesh-ai plan `docs/plans/2026-12-17-deputy-assigned-autonomy-plan.md`
(mesh-ai `origin/develop` df41ea40), and the code at 9df3f90 (the same code as `main` at 0.1.70).
Reviewer: cold reviewer, 2026-12-17. I did not write the spec. This is the first review of RL-50; no
earlier review exists.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: up to date.
- `corepack pnpm boundaries`: no violations (293 modules). The spec changes only `src/core/policy.ts`,
  `src/hub/service.ts` and `src/protocol/hub.ts`, with no new import. No boundary is crossed.
- `grep -rln may_decide --include='*.yaml' /home/ghost/vpc-devel`: 172 files, each `may_decide: [S3, S4]`.
  F-7 is correct.

## What I checked and found correct

- F-1: `AUTO_ACCEPT_RULE` is at `src/protocol/goal.ts:461`. It is the error text of the `AutoAccept`
  enum only (`:463-467`, used at `:553`). `validatePolicies` limits `auto_accept` to a debrief
  (`src/core/policy.ts:92-97`). `autoAccept` is at `src/hub/service.ts:8490`. The request's premise
  that this rule refuses a stage record is wrong, and the spec says so.
- F-2: `may_decide` is `z.array(Severity)` (`goal.ts:554-560`), `Severity` is `S1` to `S4`
  (`review.ts:7`). The hub has no S3/S4 limit.
- F-3: `stageCapProblem` (`policy.ts:136-137`) is the only severity check. It runs on the review route
  (`service.ts:1739`, `:1757`, only when `capped`) and on the remote route (`service.ts:2469`). So
  0.1.70 applies S2 under a list with S2 and S1 under a list with S1. Correct.
- F-4 and F-5: the mesh-ai stage variants (`hybrid.yaml`, `autonomous.yaml`, lines 11-12) hard-code
  `may_decide: [S3, S4]`; `stageSeverities` (`policy.ts:52-55`) feeds only `deputy_severities`, which
  only the brief reads (`:125`); `pinnedShape` reads the level from `may_set` (`:140-147`). The hub has
  no level. D-1 (L3 and L4 expressed by `may_set`, S2 by `may_decide`) is the right choice and is
  justified: after the mesh-ai:ADR-0044 amendment S2 has the same dispositions per level as S3 and S4.
- F-8: `validatePolicies` runs at `service.ts:3636` (plan) and `:4907` (`presetProblems`, used by
  `POST /v1/presets/check` and by the pulse checks). REQ-S2-3 therefore reaches the preset check and a
  pulse, as the spec says.
- D-2 (no floor on a stage without `may_decide`) is necessary. Every routine preset has a headless
  filer stage with `consumes: [accepted]`, `may_set: [accepted]` and no `may_decide`
  (for example mesh-ai `.mesh/presets/routine-ci.yaml:38-48`). Its decider is an agent and it records
  `accepted` on S1 items. A floor on every agent stage would break it.
- The older-hub case is stated correctly and is safe: 0.1.70 applies S2 under a list with S2 (F-3), so
  the gate is the client's rule, not a hub refusal. The client never lists S1 (F-7), so the missing S1
  floor on an older hub changes nothing for it. Rollback writes no new shape. The spec corrects the
  request on this point and says why; good.
- D-4 keeps `auto_accept` and its text unchanged. REQ-S2-5: `stage-caps-s2` sorts after `stage-caps`
  and before `stage-decide-remote` in `HUB_FEATURES` (`src/protocol/hub.ts:1069`).
- The request's three acceptance cases map to AC-3/AC-4 (S2 under a list with S2), AC-6/AC-7 (S1
  refused) and AC-5 (S2 under a list without S2).
- The overrule route `POST /v1/steps/:id/dispositions/overrule` exists. The docs that the spec names
  hold the lines it names (`scheduled-reviews.md:370`, `:388`; `concepts.md:1171`; `operations.md:42`,
  `:99`). The repo has no `CHANGELOG.md`.

## Findings

### M1 (major): AC-6 part 3 cannot pass; a headless stage always has an agent decider

AC-6 says: "The same stored `[S1, …]` stage, claimed interactively by the goal owner (person
decider), accepts `i3` → 201." The fixture stage `deputy` is `mode: headless`. `runHeld` returns true
for every step with `policy.mode === "headless"` (`service.ts:2971`), so `deciderOf` returns the agent
(`service.ts:1690`) whoever holds the step. A person can claim the step (`claimInTx`, no offer), but the
decider is still the agent. With REQ-S2-2 the record is 422, not 201. The AC is not testable as
written, and the person case of D-2 has no working test.

F-6 has the same gap: it says the decider is the agent "when a headless run holds the step". The code
says: when the step is declared `mode: headless`, or when a headless offer was accepted by a `print`
session (RL-21).

Fix: in AC-6 part 3 (and AC-1's person case if it is meant to match), use a separate interactive stage
(no `mode`, `consumes: [confirmed]`, `may_decide: [S1, S2, S3, S4]`, valid at plan time by REQ-S2-3)
that the goal owner claims and records → 201. Correct F-6 to the `runHeld` rule. Optionally add the
RL-21 case: the same interactive stage held through an accepted headless offer by a `print` session →
422 with the REQ-S2-2 text (this is the case D-3 gives as the reason for the record-time check).

### N1 (minor): AC-8 depends on state that AC-3 changes

AC-8 starts "after AC-3", but its SLA part needs `i1` and `i2` still `confirmed` by the validate stage
(AC-3 leaves `i1` deferred and `i2` accepted, then overruled by a person). `autoAccept` takes only items
whose latest disposition is an agent's `confirmed` (`service.ts:8486-8488`), so after AC-3 `i1` is not
accepted and `i2` is skipped because of the person's overrule, not because of its severity. The
suspension part also needs a record that was not yet stored. Say that the suspension part and the SLA
part each use a fresh fixture (validate confirms `i1` S3 and `i2` S2; no deputy record).

### N2 (minor): the order statement of REQ-S2-2 is true only for the review route

REQ-S2-2 says the S1 check comes before "the overrule guard, the RL-6 precedence and the suspension".
On the remote route, a suspended decider is refused with 409 `decider-suspended` before the
dispositions are checked (`service.ts:2448`), and there is no overrule guard there. Say that the order
is the RL-31 order on the review route, and that on the remote route the check sits where
`stageCapProblem` is called today (`service.ts:2469`), after the 409 suspension refusal.

### N3 (minor): name the signature change of `stageCapProblem`

AC-1 calls `stageCapProblem` with an agent or a person decider, but today it takes
`(policy, row, d, today, stepId)`. State the new parameter (for example `decider: Pick<Decider,
"kind">`) so that the two callers (`service.ts:1757`, `:2469`) are both changed and the text in AC-1 is
the text returned (without the `disposition of <fp>: ` prefix, which the callers add).

### N4 (minor): state the remaining agent path to S1 in Out of scope

D-2 is right, but the spec should say in plain words that an agent stage without `may_decide` can
still set any disposition in its `may_set` on an S1 item (as in 0.1.70), and that the client must
always send `may_decide` on a Deputy stage to get the floor. This keeps the reader from reading
"S1 always waits for a person" as a hub-wide rule.

## Verdict

CHANGES_REQUESTED for M1. The S1 floor, the S2 contract, the level mapping, the older-hub and
rollback analysis and the facts F-1 to F-5, F-7 and F-8 are correct. After M1 is fixed and N1 to N4
are answered, I expect to approve.
