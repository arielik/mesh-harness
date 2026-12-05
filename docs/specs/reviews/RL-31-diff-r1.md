Author-role: reviewer

# RL-31 diff review, round 1

- Reviewer: cold diff reviewer (did not write the code or the spec), 2026-12-05
- Diff: `git diff origin/main..HEAD` on branch `b315-deputy-hub` (11 commits, 47 files, +3543 / -36), against
  `docs/specs/RL-31.md` revision 3 (spec review r3 APPROVED, `docs/specs/reviews/RL-31/r3-spec.md`).
- Request: mesh-ai row B-315 (G-1, G-2, G-3, G-13).
- Verdict: **APPROVED** (0 blocking findings, 5 non-blocking)

## Checks run

All of them were run in this worktree, one at a time, after `pnpm install --frozen-lockfile`:

| Command | Result |
|---|---|
| `pnpm exec eslint . --ignore-pattern '.claude/**'` | exit 0 |
| `pnpm typecheck` | exit 0 (`tsc --noEmit && tsc --noEmit -p web`) |
| `pnpm boundaries` | exit 0: no dependency violations (222 modules, 807 dependencies) |
| `pnpm test` | exit 0: 182 files passed, 3279 tests passed, 121 skipped (Postgres-gated, no `PG_URL`) |
| `pnpm build` | exit 0 |
| `pnpm schemas` | exit 0, leaves no diff (REQ-DEPHUB-5, AC-19) |

## AC coverage

| AC | Implemented | Test |
|---|---|---|
| AC-01 | `overruleDisposition` (service.ts), route in app.ts and hub-api.ts | `stage-overrule-rl31` `test_AC01_revert_by_default_through_a_service` |
| AC-02 | refusal order 400, 404, `not-a-stage`, `not-overruler`, `no-stage-decision`, `overrule-stale`, `overrule-invalid`; `isOverruler` (owner, debrief assignee, admin; act-for keeps `admin`) | `test_AC02_refusals_in_order` (snapshot shows nothing written), `test_AC02_admin_and_review_assignee` |
| AC-03 | `decidingStageDecision` and `standing` built on deciding entries; RL-9 sync drops with `dismissed`; filer exception in `overruleGuard` | `test_AC03_overrule_on_the_deputy_after_filing` |
| AC-04 | `overruleGuard` before RL-6; REQ-OVR-7 check in `autoAccept`; one `ignored` entry per fp (the suspension pass reads `toApply` only); step 2 drop with `overruled` | four `test_AC04_*` cases incl. the re-arm case and the person decider |
| AC-05 | `stageDecisions`; `flagEntries` via `references` and the next deciding entry | `test_AC05_stage_decisions_view`, `test_AC05_overruled_dismissal_not_counted`, calibration.test.ts |
| AC-06, AC-13 | `validatePolicies`, `policyOf` key list, `StartWithin` refine | policy.test.ts `test_AC06_*`, `test_AC13_*` |
| AC-07 | `stageCapProblem`, checked before the guard (REQ-CAP-4) | `stage-caps-rl31` (3 cases) and `test_AC07_stage_cap_problem` |
| AC-08 to AC-11 | suspend, lift, list; REQ-SUSP-5 in `submitReview`; `overruleShareRule`; `decider_suspend` config; `mesh decider` | `decider-suspend-rl31` AC-08 to AC-11 cases |
| AC-12 | `hub_state` keys `decider:<key>` / `decider:<key> <hash>`, schema 15 | `test_AC12_sqlite_restart_and_keys`; `test_AC12_postgres_copy` skipped here (no `PG_URL`) |
| AC-14 to AC-16 | `skipStage` from `finishStep` (fail and park branches), `stopRun`, `stageSkipTick` with `saveStepIf` | `stage-skip-rl31` AC-14 to AC-16 cases |
| AC-17 | `HUB_FEATURES` (sorted, four names), `describeEvent` texts | `test_AC17_features_and_describe` |
| AC-18 | the six docs | `docs-rl31.test.ts` |
| AC-19 | changed assertions only as §Compatibility names (features list, `DispositionVia`, "Upgrading to 0.1.48" in docs-rl11..rl30, the act-for admin route list in fleet-pause.test.ts) | full suite green |

The new tests are against routes, events, policy keys and store methods that do not exist on `origin/main`, so each
fails on the pre-change tree.

Safety: the overrule is not bounded by `may_set`, `consumes` or caps (REQ-OVR-3); the guard keeps any later agent
disposition from changing or re-recording an overruled item while it keeps the overrule's state, and `auto_accept`
skips it (a person outranks an agent). A suspended decider's record is stored and applies nothing, so its items stay
for the review. A `skip_on_fail` stage's skip applies nothing and settles its dependants, so a failed, parked, late
or stalled stage never hides items from the review; a late `mesh_review` / `mesh_done` of a skipped step answers 409
(tested). Backward compatibility: every key is opt-in, schema stays 15, no route, field or code removed. No secrets
in the diff; commits carry the trailers.

## Findings

### Non-blocking

- **N1 (spec status).** `docs/specs/RL-31.md` §Status still reads "Draft (2026-12-05), revision 3 ... awaiting round 3"
  although `reviews/RL-31/r3-spec.md` is APPROVED. The R2 gate record (or the park) belongs on the spec before R3;
  the gate step should update it.
- **N2 (AC-16 test, vacuous case).** `test_AC16_dropped_goal` drops the goal, which sets every open step to
  `dropped` (service.ts drop path), so `stageSkipTick` never lists the deputy step: the test passes with or
  without the `goal.state === "done" || "dropped"` guard in `stageSkipTick`. It proves "no skip" but not the guard.
  A goal state that keeps a `ready` step (if any) would be the real case; else the guard is defensive only.
- **N3 (AC-16 test, two instances).** AC-16 names "two ticks at 2 h (two hub instances on one Postgres)". The test
  runs two ticks in one process in sequence; the second sees `skipped` and stops. The concurrent case rests on
  `saveStepIf` (used correctly in `skipStage`) and is not exercised.
- **N4 (AC-12 Postgres).** `test_AC12_postgres_copy` is `skipIf(!PG_URL)` and did not run here; the SQLite half ran.
  Run it once on the lane that has Postgres before R3.
- **N5 (cost of the share rule).** `overruleShareRule` calls `listGoals()` (every goal) and one `itemHistory` per
  item in the window on each overrule, inside the overrule's transaction. Correct, and overrules are person-paced;
  note it if a hub grows large.

### Observations (no change asked)

- `overruleGuard` runs before the "item state in `consumes`" check, so an agent disposition of an item an overrule
  holds in a state the stage does not consume is now `ignored` (`overruled by <user>`) rather than refused 422. This
  matches REQ-OVR-6 ("MUST NOT be applied and MUST be listed in `ignored`") and only arises after an overrule, which
  no 0.1.47 hub records.
- The finish fail branch emits `step.failed`, runs the usual settle (nothing becomes ready), then `skipStage` settles
  again; the returned `nowReady` is recomputed from the store, so a caller sees the review readied by the skip.
