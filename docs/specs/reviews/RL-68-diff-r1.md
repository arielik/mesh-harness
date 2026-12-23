Author-role: reviewer
CHANGES REQUESTED

# RL-68 diff review, round 1

- Diff: 788a15f against its parent fcc74c7 and docs/specs/RL-68.md.
- Result: 2 BLOCKING, 4 NON-BLOCKING.
- Line numbers are those of 788a15f.

## Checks run

- `vitest run test/spot-check-decide-rl68.test.ts`: 5 passed.
- The 20 test files that name `decideReview`, `review-decisions`, `/decisions`, `spot-check` or `decides_for`: 339 passed, 10 skipped (the run says the Postgres legs of m46 are skipped).
- `tsc --noEmit -p .`: exit 0.
- A throwaway test (deleted) for B1, B2, N1 and N2. Its outputs are quoted below.
- Not run: the full suite, the Postgres legs, a real headless run. Races and replay were judged by reading, not by a concurrent test.

## Findings

### B1 (BLOCKING): the self-check trusts the key the caller sends, and ignores the agent the hub knows

src/hub/service.ts:7647-7650 and :7656 (`spotDecide`), :1982-1985 (`deciderOf`); src/protocol/hub.ts, `SpotDecideRequest.agent`.

`deciderOf` returns `b.agent.key` as sent, and the self-check is an exact string comparison with `c.key`. The "decided this item itself" check and the suspension check use the same string. The hub never compares it with `held.policy.agent`, which the plan stores.

Reproduced, checked agent `alpha/checker`:

- The deciding step's plan says `agent: checker` in repo `/src/alpha`, so the step runs the checked agent. It sends `agent.key = "git.example.com/team/alpha/checker"` and `agree`: 200, `decided: [1]`. In that run this verdict was the last one and finished the goal.
- A step sends `agent: {key: ""}`: 200, `decided: [1]`. An empty key passes `!b.agent`, so a session can hide its name although an absent `agent` is refused.

An honest run is refused correctly: `mesh decide` sends the key from the run file, the daemon and the catalog both use the short `<repo name>/<agent>` form, and a different hash does not help. The gap is a caller that sends another form or a false name. REQ-SPOT-4 says the hub MUST refuse the checked agent.

Compared with `stageDecide` (RL-34, :2798): the holder, session, `decides_for` and owner checks are equivalent, and this route adds the refusal of an absent agent and the `ready` check. Both trust the reported key. The consequence is worse here, because agent identity is the whole control on this route; in `stageDecide` it feeds attribution, caps and suspension.

Fix:
1. Derive the planned key on the hub: `own.agents?.[held.policy.agent]?.key ?? ${repoName(held.repo)}/${held.policy.agent}`. Refuse a step without `policy.agent`.
2. Apply the self-check, the item-history check and the suspension check to the planned key, and refuse a reported key that does not match it (or apply the checks to both).
3. Compare keys in one canonical form (last repo segment plus agent name), and require a non-empty `<repo>/<name>` key in `SpotDecideRequest`.
4. Add the two cases above to AC-03.

A process that holds the owner's token can still lie about what it runs; see N1.

### B2 (BLOCKING): an agent's `agree` closes a sample that already waits for the person

src/hub/service.ts:7514-7529 (`spotProblems` looks only at `s.verdict`) and :7664-7670 (`spotDecide`).

REQ-SPOT-5 says that after an agent's `disagree` "the sample stays open for the person". Nothing enforces this against a later agent call. Reproduced: `beta/deputy` sends `disagree` on sample 2 (`advised: [2]`), then `agree` on the same sample: `decided: [2]`, and the sample holds both the `disagree` advice and an `agree` verdict. A second agent's `agree` takes the same path.

Failure scenario: a run disagrees, then a retry or the next assigned Deputy agrees. If that was the last open sample, the goal finishes, no person sees the disagreement, and it never counts toward calibration.

Fix: in `spotDecide`, when the sample has `advice` with `verdict: "disagree"`, store a later `agree` as advice (or refuse it with a problem text). If a later advice may replace an earlier one, keep the earlier disagreement visible. Add a test for the same agent and for a second agent.

### N1 (NON-BLOCKING): a run with the assignee's token can use the person's route

src/hub/service.ts:7599-7617 (`spotVerdicts`), src/hub/app.ts:685.

The route checks only `actor.userId === assignee`. A headless run on the assignee's machine that can make a raw HTTP call with that token can post verdicts as the person, with no agent name, including on S1 items and as `disagree`, which counts. `POST /v1/steps/:id/decisions` (RL-29) has the same property, so this is an existing trust limit and not a regression; the run's profile is what prevents it.

Fix: state the limit in docs/guide/concepts.md: the deciding profile must not allow raw HTTP or token access.

### N2 (NON-BLOCKING, not introduced here): `POST /v1/steps/:id/decisions` finishes a spot check without a verdict

src/hub/service.ts:3034-3038 (`decideReview`).

A spot-check step is a debrief with no items, so `{decisions: []}` from the assignee passes. Reproduced: 200, the goal is `done` with both samples open. The code of that path is unchanged by this commit, but RL-68 now gives clients a correct route, so a client that uses the old one drops the samples silently.

Fix: refuse a goal with `spotCheck` in `decideReview` and point to `spot-verdicts`.

### N3 (NON-BLOCKING): the review record names a person as decider when only agents decided

src/hub/service.ts:7585 (`finishSpotCheck`).

`decider` is always `{kind: "person", user: actor.userId}`. Reproduced: summary "2 agree, 0 disagree (2 by another agent, 0 by a person)" with `decider: {kind: "person", user: "ann"}`. A reader of the record sees a person's review that did not happen.

Fix: pass the decider in, and record the agent when `spotDecide` finishes the step.

### N4 (NON-BLOCKING): docs/events.md still says a person recorded `spot-check.decided`

docs/events.md, row `spot-check.decided`. An agent's agreement now emits it too, with `agent`; only the new `spot-check.advised` row mentions that. `GET /v1/health` `spotChecks.decided` (src/hub/service.ts:6997-7003) also counts agent verdicts, with no split.

Fix: correct the row, add `agent` to its payload column, and say in concepts.md that `decided` includes agents, or count them apart.

## Focus points

1. **Self-check:** not met, B1. A different hash is refused correctly.
2. **Agent that decided the item:** refused for the reported key; the same bypass as B1.
3. **Advice:** a `disagree` and any S1 view are stored as advice, open no calibration and do not count as a verdict, so they cannot finish the goal by themselves. B2 lets a later `agree` override the disagreement.
4. **`finishUnclaimed`:** the moved body is identical to the old block by diff, called at the same place with the same values. `decideReview` does not change.
5. **Atomicity:** both writes run in `goalTx`, which serializes; all checks come before the first write; `saveStepFrom` guards the step. `spotDecide` needs the check step `ready`, so it cannot write while a person holds or pauses it. `spotVerdicts` accepts the assignee's own held step and messages that session at the end, as `decideReview` does. A repeated request with an idempotency key gets the stored answer; without one, a decided sample gives 422.
6. **Authorization:** reads are open to any member and to a service with `goals:read`, like `stage-decisions`. `spot-verdicts` needs act-for from a service with `goals:decide`, then the assignee check. `spot-decisions` has no service scope and takes no act-for, like `stage-decisions`.
7. **CLI:** `mesh decide` branches only on `agree` and `disagree`, which were never valid dispositions; the finding path is unchanged. `mesh items` branches only for `G<n>.check` with the `spot-check` input; other steps fall through to the old code. One small difference: for a `G<n>.check` step that does not exist, the hub's 404 text replaces "has no review record".
