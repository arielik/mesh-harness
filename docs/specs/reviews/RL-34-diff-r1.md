Author-role: reviewer
# RL-34 diff review, round 1

- Reviewer: cold diff reviewer, 2026-12-11
- Diff: commit ebf23e2 (`git diff HEAD~1..HEAD`, the RL-34 change itself) against docs/specs/RL-34.md. The requested `git diff origin/main..HEAD` also contains the reverse of RL-33 / v0.1.51 / v0.1.52, because the branch is based on 786e2e9; see N6. Surrounding code read in src/hub/service.ts (submitReview, applyDisposition, debriefSet, overruleGuard, overruleDisposition, stageDecisions, isOverruler, deciderOf, runHeld, claimStep/claimInTx), src/core/policy.ts, src/core/presets.ts, src/protocol/tools.ts.
- Verdict: **APPROVED** (0 BLOCKING, 7 NON-BLOCKING)

## Checks run

- `pnpm exec vitest run test/stage-decide-remote-rl34.test.ts test/docs-rl34.test.ts`: 2 files, 6 tests passed.
- `pnpm typecheck`: exit 0.
- No other check was run. The author's full-suite run (188 files, 3310 passed, 121 skipped) was not repeated.

## Requirement map

- REQ-SDR-1: met. policy.ts:100-115 adds the `decides_for` checks: headless, `may_set` required and only accepted/deferred/dismissed, no `consumes`, and `may_decide`/`max_defer_days` allowed. The StepPolicy regex is in goal.ts. The preset placeholder is in presets.ts, and `instantiate` throws on an unfilled `{param}`.
- REQ-SDR-2: met. The refusal order at service.ts:2384-2400 is exactly the spec's order. Every refusal throws inside `goalTx` before the first write.
- REQ-SDR-3: met as written. The caller must hold the step, `decides_for === review`, and goal B's owner must be goal A's owner or the resolved assignee (`debriefAssignee`). Because the plan's mode is headless, `runHeld` always yields an agent decider. See N1.
- REQ-SDR-4: met in order: requires, may_set, until, listed twice, in set, consumes, caps, then person-decided. All or nothing with 422 `stage-decide-invalid`. See N2 and N3.
- REQ-SDR-5: met. `applyDisposition` runs via `stage` with seenAt = goal B, the step and round n+1. `item.disposed` carries `review`. Calibration runs on a dismissal, and spot-check sampling is gated as in submitReview. The reply has the specified shape.
- REQ-SDR-6: met. Overrule and `GET …/stage-decisions` accept `decidesRemote`. `isRemoteOverruler` adds goal A's overrulers.
- REQ-SDR-7: met. `mesh_decide` adds the run's agent and the sid and redacts reasons. `mesh decide` reads the agent from `$MESH_RUN` (with a path-traversal guard) and the step from `$MESH_STEP`. `OPT_IN_MESH_RULES` admits only `mcp__mesh__mesh_decide`, and `MESH_TOOL_RULES` is unchanged, so no built-in profile hash changes.
- REQ-SDR-8: met. The feature name is sorted, the change is additive, and there is no migration. An older hub drops `decides_for`, and its plan check then refuses `may_set needs consumes`. That is a safe failure, and operations.md documents it.
- REQ-SDR-9: met. `test/docs-rl34.test.ts` asserts it.

## Findings

- **N1 (NON-BLOCKING): the authorisation is anchored on goal B's owner, but the caller is whoever holds the step.**
  - Evidence: service.ts:2389 checks only that the caller holds the step, and service.ts:2397-2399 checks goal B's owner. `claimInTx` (service.ts:~998) lets any member claim a non-debrief step that is not offered. The decider key is client-supplied: `deciderOf` uses `agent?.key`.
  - Effect: member Y cannot open their own goal B against X's review, because the owner check stops that. But if goal B's deciding step is ready and not offered to a machine, Y can claim X's step and decide items of X's debrief. Y cannot reach that debrief any other way, because it is assignee-only. This conforms to the spec's REQ-SDR-3 ("the caller holds the deciding step"), and the claim exposure exists for every step, so it is not a defect against the spec.
  - Fix: either (a) also require `step.holderUser` to be goal B's owner or a person allowed to run the owner's machine, or (b) record in the spec's Decisions section that the client always offers the deciding step to a machine at creation (an offered step is claimable only by its target machine or offerer), so the window is closed by the client. Check which holder the client's runner uses before choosing (a): it may be a service account.
- **N2 (NON-BLOCKING): "listed twice" is not reported for a fingerprint outside the review set.**
  - Evidence: service.ts:2418 and 2422. `rows` is filled only when a row exists, so an fp that is not in the set and is listed twice yields `no item …` twice instead of `listed twice`. REQ-SDR-4 puts "listed once" before "in the review step's set". submitReview tracks a separate `given` set (service.ts:~1716).
  - Fix: keep a `given: Set<string>` that is updated for every disposition, and test `given.has(fp)` for "listed twice".
- **N3 (NON-BLOCKING): the overrule branch of `decided by` carries a condition the spec does not state.**
  - Evidence: service.ts:2463 reuses `overruleGuard`, which returns nothing unless `row.state === last.disposition`. REQ-SDR-4 says "the item's latest deciding entry is a person's overrule in any goal", with no state condition.
  - Effect: after a fold changes the item's state (for example a regression back to open), the agent may decide an item whose latest deciding entry is still a person's overrule. This matches RL-31 REQ-OVR-6 and is probably the intended behaviour.
  - Fix: align the spec text ("…and the item is still in the overrule's state"), or drop the state condition for this route.
- **N4 (NON-BLOCKING): the person's debrief record conflicts with a concurrent remote decision.**
  - Evidence: service.ts:1749 (the submitReview debrief path).
  - Effect: suppose a remote decision lands while the assignee's debrief S is live, and the person's later `mesh_review` record lists that fingerprint without having used `mesh_dispose`. The whole record is then refused with 422 (`item … is accepted; … acts on open, confirmed`). In goal A's own relay a stage always runs before the debrief, so this case is new with RL-34. The spec says nothing about it.
  - Fix: state the behaviour in concepts.md (the person drops the item or overrules on the deciding step). Alternatively, in a debrief record, report an item whose latest deciding entry is a remote stage decision as `ignored` (with the `decided by agent …` reason) instead of as a problem.
- **N5 (NON-BLOCKING): there is no liveness check on the review step or goal A.**
  - Evidence: service.ts:2392-2395 check only that S exists, is a debrief, and is in another goal.
  - Effect: the deciding step can still decide items after S is done or dropped, or after goal A is done or dropped. The spec is silent on this.
  - Fix: refuse 409 `not-a-review` (or a new code, added to REQ-SDR-2) when S is `done`, `skipped` or `dropped`, or say in the spec that it is intended.
- **N6 (NON-BLOCKING): the branch base is stale.**
  - Evidence: the branch sits on 786e2e9. origin/main has a89e85d (v0.1.51, RL-33) and 4ca5d8b (v0.1.52), so `git diff origin/main..HEAD` shows 6601 deletions: the update/upgrade code, release-manifest and their tests.
  - Effect: a three-way merge keeps them, but conflicts are likely in docs/guide/operations.md (version strings and the features sentence), test/health-hub.test.ts, test/m46-ops.test.ts and src/cli/*.
  - Fix: rebase onto origin/main and re-run the gate on the rebased tip before R3. On the rebased tip, update the spec's "Facts verified in the code (0.1.50)" to the base version.
- **N7 (NON-BLOCKING): test coverage is thin in places.**
  - Evidence: test/stage-decide-remote-rl34.test.ts.
  - AC-02 does not exercise the foreign-`sid` refusal or the same-goal branch of `not-a-review`. It also shows each refusal by isolating one condition, not by layering failures, so it does not prove precedence between adjacent checks.
  - AC-03's `decided by` covers only the overrule branch. It does not cover a person's `disposition` or `revert` in goal A or goal B.
  - AC-05 does not cover `mesh decide` picking the agent from `$MESH_RUN`, or reason redaction in `mesh_decide`.
  - Fix: if the row is touched again, add a person-`mesh_dispose`-in-goal-A case to the AC-03 problems list, and a same-goal debrief `decides_for` case to AC-02. Both fit inside the existing tests, so the rule of one test per AC is kept.
