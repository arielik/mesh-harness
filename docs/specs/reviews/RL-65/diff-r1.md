Author-role: reviewer
Verdict: CHANGES REQUESTED

# RL-65 diff review, round 1

Row RL-65 (Programme B of the framework audit, F2-5 and F2-6, owner D6 = wider). Diff: `git diff origin/main...HEAD`
on `audit/b-runs-2026-12-21` (head ac71198), read against `docs/specs/RL-65.md` (R2 recorded), the owner decision
file and the audit finding. Reviewer: cold, 2026-12-21.

Checked by the reviewer (node v24.22.2, pnpm 12.16.1): `pnpm typecheck` exit 0; `pnpm exec vitest run` of the six new
RL-65 test files and the six changed ones (`health-hub`, `m46-ops`, `needs-you-hygiene-daemon`, `pulse-hub`,
`schemas`, `src/cli/commands.test.ts`): 12 files passed, 271 tests passed, 10 skipped. A throw-away repro test
(below, not committed) was run once and removed.

Scope and rules: the change stays inside the spec's Scope (daemon, hub, protocol, CLI, three doc pages, the
regenerated hub API document). No new dependency (no `package.json` or lock change), no new route. The mesh-ai SEV-1
invariants are not touched: nothing here appends to the event log of mesh-ai, defines the event contract, or adds
dashboard logic. Parts A, C, D and E match their REQs and ACs. Test quality: one test per AC, AC-7's green-by-
construction case is stated with its seen-red proof; no tautological test found.

## Findings

1. **BLOCKING: a usage hold that ends inside a pulse slot's window leaves the slot "started" with a run step nobody
   offers, and the pulse's next slots are skipped for `overlap` until `maxGoalAge`.**
   `src/hub/service.ts`: `usageLimited` makes the run step `ready` with `usageHold` and removes the slot's
   `startedAt`; `usageHoldTick` clears `usageHold` when the hold ends and, for a pulse goal's run step, offers
   nothing ("the slot's next attempt offers it"). But in the same tick `advanceSlot` → `slotStarted` now finds a
   `ready` headless run step with no `usageHold` and returns `true` because the step already has the
   `run.started` event of the held run, so the slot gets `startedAt` again and is no longer pending. And even
   while it stays pending, `attempt` never offers the step to the held machine again: `pulseCandidates` leaves out
   every machine in `tried`, and the held machine is in `tried` (with one runner, the live case, there is no other
   candidate). The goal stays open with a `ready` headless step, which `overlapBusy` counts as machine work.
   Repro (pulse-kit, `every 1h`, window 50m, one headless machine): fire at T, accept, `started`, then
   `finished` with `usageLimit {resetsAt: T+20m, held: true}`; ticks at T+20m, T+30m, T+51m, T+1h. Result:
   slot T `{state: "fired", startedAt: T+20m}` (never missed), run step `{state: "ready", offer: "withdrawn"}`
   with 1 offer in total (never offered again), next slot T+1h `{state: "skipped", reason: "overlap"}`. With the
   default 4 h window and a 5-hour limit whose reset falls inside the window, this is a common case: the pulse
   loses its run and is blocked for up to `maxGoalAge` (2 periods by default; 14 days live). The `until <= now`
   branch of `usageLimited` has the same root: the step becomes `ready` again but the slot keeps `startedAt`.
   Fix: (a) in `slotStarted`, do not count a `ready` headless run step as started (or count only a
   `run.started` newer than the step's last usage hold); (b) when a hold ends (and in the `until <= now` branch),
   make a pulse goal's run step whose slot is still in its window offerable to the held machine again, for example
   by removing that machine's entry from the slot's `tried` (or marking the held try so `pulseCandidates` keeps
   it), so the slot's next attempt offers it as the spec says; when the window ends first, the slot is missed with
   `usage_limit` as now. Add one test for this case (a sub-case of AC-10/AC-11): hold ends at T+20m in a 50m
   window → the run step is offered again to the machine by the slot's attempt, and the next slot is not skipped
   for `overlap`.

2. **NON-BLOCKING: `openDebriefOfPrevious` reads every slot of the pulse.** `this.store.listSlots({ pulse: p.id })`
   has no `limit`, and it runs at each scheduled slot of a `skipUndebriefed` pulse. The live finding-audit
   pulses are weekly or 14-daily, so the cost is small today. Fix: page with `limit` (the newest few slots), or
   stop at the first slot with a non-trial goal.

3. **NON-BLOCKING: `docs/guide/scheduled-reviews.md` adds an empty line after the new `--skip-undebriefed` table
   row**, so there are two blank lines before "The other commands:". Fix: drop the added blank line.
