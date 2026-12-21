Author-role: reviewer
Verdict: APPROVED

# RL-65 diff review, round 2 (cap round)

Row RL-65 (Programme B of the framework audit, F2-5 and F2-6, owner D6 = wider). Diff: `git diff origin/main...HEAD`
on `audit/b-runs-2026-12-21` (head 3caab0d), read against `docs/specs/RL-65.md` (R2 recorded), `diff-r1.md` and
the builder's answer `diff-fix-r1.md` (fix commit 3caab0d). Reviewer: cold, 2026-12-21.

Checked by the reviewer (node v24.22.2, pnpm 12.16.1, one at a time): `pnpm typecheck` exit 0; `pnpm lint` exit 0;
`pnpm exec vitest run` of the six RL-65 test files and `test/pulse-hub.test.ts`: 7 files passed, 159 tests passed
(the two `hub tick failed: slot write failed` lines come from a failure that `pulse-hub.test.ts` injects).
Seen red: the new test "RL-65 AC-10 a hold that ends inside a pulse slot's window" run on the `service.ts` of
2fd0acc (pre-fix) fails on the offer count (`[m1]`, not `[m1, m1]`); the file was restored, the worktree is clean.
A throw-away test (below, not committed) was run once and removed.

Scope and rules: the fix stays inside `src/hub/service.ts`, one test and one doc line. No new dependency, no new
route, no contract change. The mesh-ai SEV-1 invariants I-01 to I-08 are not touched (nothing here appends to the
mesh-ai event log, defines the event contract or adds dashboard logic). Test quality: the added test is a sub-case
of AC-10/AC-11 that r1 asked for, it was seen red, it is not tautological.

## Round 1 findings

1. **BLOCKING (r1): a hold that ends inside a slot's window. Closed.** `slotStarted` now counts a headless run step
   as started only for a `run.started` event after the step's last `step.offer_withdrawn` with reason
   `usage limit` (`eventsFor({step})` is ordered by `seq`, and that reason is emitted only by `usageLimited`).
   `usageLimited` resets the slot in both branches: it removes `startedAt` and drops the held machine from `tried`.
   While the hold is in force, `attempt` still leaves the machine out and sets `limited`, so a window that ends first
   is still missed for `usage_limit` (AC-11 test green). When the hold ends, `usageHoldTick` offers nothing for a
   pulse run step, and the slot's attempt offers it to the machine again; the new test shows the second offer and
   that only run r-2 sets `startedAt`. With the step offered again and its new run able to finish, the r1 symptom
   (the next slot skipped for `overlap` until `maxGoalAge`) has no cause left.
2. **NON-BLOCKING (r1): `openDebriefOfPrevious` read every slot. Closed.** It pages with `limit: 20` and `before`,
   the same pattern as the slot reader above it, and stops at the first page holding a non-trial slot with a goal.
3. **NON-BLOCKING (r1): extra blank line in `docs/guide/scheduled-reviews.md`. Closed.**

## Round 2 findings

1. **NON-BLOCKING: in the `until <= now` branch of `usageLimited`, a pulse run step is offered by stick outside the
   slot's `tried`.** The fix removes the machine from `tried`, then `emitReady` → `stickOffer` offers the step to
   the same machine at once (the goal's stick points at it). `attempt` then finds an offer whose machine is not
   `tried.at(-1)` and waits on it as a person's offer, so the pulse's own offer timeout (`min(offerExpiry,
   window/3)`) does not apply and no other machine is tried. Throw-away repro (`every 1h`, window 50m, one headless
   machine; finished with `usageLimit {resetsAt: T-1m, held: true}` at T+5m; machine never accepts): offers
   `[m1, m1]`, slot `tried: []`, at T+51m the slot is `missed` with reason `no_machine` (the honest reason is
   `not_accepted`). The case needs a reset time already past at report time and a machine that then does not
   accept its own offer; a live daemon accepts it. Fix (optional): in that branch, for a pulse run step, do not
   stick-offer (let the slot's attempt offer it and record the try), or record the stick offer as a try.
2. **NON-BLOCKING: the added test stops at the new run's `startedAt`; it does not show the next slot is not skipped
   for `overlap`**, which r1 named as the visible symptom. The root cause (no second offer; old run counted as
   started) is what the test pins, and it was seen red, so no second test is needed under the one-test-per-AC rule.

No BLOCKING finding is open. The row MAY go to R3 under rule GATE-1.
