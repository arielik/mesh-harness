Author-role: builder

# RL-65 diff fix, round 1

Answers `diff-r1.md` (CHANGES REQUESTED). 2026-12-21.

1. **BLOCKING, fixed.** `src/hub/service.ts`:
   - `slotStarted` counts a headless run step as started only when a `run.started` event comes after the step's
     last `step.offer_withdrawn` with reason `usage limit`. A run that a usage limit gave back no longer starts
     the slot when the hold ends.
   - `usageLimited` now resets the pulse slot in both branches (hold in force, and `until <= now`): it removes
     `startedAt` and removes the held machine from the slot's `tried`. The slot's next attempt can then offer
     the run step to that machine again after the hold ends. While the hold is in force, the attempt leaves the
     machine out and records `limited`, as before, so a window that ends first is still missed for `usage_limit`.
   - New test `test/usage-hold-hub-rl65.test.ts` "RL-65 AC-10 a hold that ends inside a pulse slot's window"
     (sub-case of AC-10/AC-11): hold ends at T+20m in a 50m window; the run step is offered to m1 a second time,
     the slot has no `startedAt` until run r-2 starts. Seen red on the pre-fix `service.ts` (1 offer, not 2).
2. **NON-BLOCKING, fixed.** `openDebriefOfPrevious` reads the pulse's slots in pages of 20 (`limit`, `before`)
   and stops at the first page that holds the previous goal's slot.
3. **NON-BLOCKING, fixed.** `docs/guide/scheduled-reviews.md`: the extra blank line is removed.

Checks (node v24.22.2, pnpm 12.16.1, run one at a time): `pnpm lint` exit 0; `pnpm typecheck` exit 0;
`pnpm boundaries` exit 0 (367 modules); `pnpm test` exit 0, 311 files passed, 3 skipped, 5131 tests passed,
129 skipped; `pnpm build` exit 0; `pnpm smoke:startup` exit 0.
