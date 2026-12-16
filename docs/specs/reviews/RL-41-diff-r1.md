Author-role: reviewer

Verdict: APPROVED

# RL-41 diff review, round 1

Scope: `git diff 53cadd6 ff0816b` on `feat/rl41-items-reopen` (5d68ac7, 0b63749, 75755aa, 721827b,
ff0816b) against `docs/specs/RL-41.md` and mesh-ai spec 221 §A with AC-01 to AC-04 (Approved).
Reviewer: cold reviewer, 2026-12-16.

## Runs (Node 24.22.2)

- `npx tsc --noEmit`: exit 0. `npx eslint` on the changed sources and the two test files: clean.
- `npx vitest run` (whole suite), first run: 208 files, 1 failed (`test/upgrade-e2e-rl33.test.ts`
  "RL-33 AC-13 the daemon restarts itself", a timing test under load); that file alone: 2 passed;
  second whole run: 208 files, 3485 passed, 122 skipped, 0 failed. The flake is not touched by this
  diff (the daemon restart does not read `mesh --version`).
- Fail-first: a detached worktree at 75755aa (tests and fixtures, no implementation) with
  `test/reopen-hub.test.ts`, `test/reopen-cli.test.ts`, `src/cli/commands.test.ts`: AC-1, AC-2,
  AC-3, AC-4 all fail (4 of 4); `commands.test.ts` passes there because its expectation changed in
  721827b with the code (an edited existing test, not a new one).

## What was checked and holds

- **Resolve widened.** Order: RL-40's 404s and 403 (`itemOfCaller`), then the step checks
  (`itemCaller`: 404, 403 unless claimed or paused by the caller, `runHeld` → run call, 400 without
  `agent`), then 409 for a suspended agent (`coveredBy`, a hash-less suspension covers every hash),
  then RL-40's idempotent `resolved` and 409 for dismissed/deferred. Every refusal is before a write
  (AC-3 compares the whole world). The `resolve` entry is now written after the step closes, inside
  the same `goalTx`, so `closed` holds the prior that `closeFinding` read from a fresh `listSteps`.
  Each fp has at most one finding step per clean-audit goal (`findingIndex` keys on
  `<goal>.<findingStepId>`), so closing one never changes another's prior.
- **Reopen.** 404s/403, then the run-call 403, then 409 unless the item is `resolved` and the newest
  entry with `to !== from` is a `resolve` (a repeat or retarget is skipped, a fold resolve, a
  regression or a later decision ends the undo). A step is restored only when still `done`, with
  `updatedAt === entry.at` and not moved away, else `skipped`. Restored steps get `prior`,
  `HOLDER_FIELDS` cleared (so `summary` and `outcome: "done"` go), an accepted offer removed,
  `fixCycles` untouched. The goal is settled with `settle(…, () => true)` as `closeFinding` settles it;
  offers of steps that leave `ready` are withdrawn; held direct dependants get the note; every step
  that is `ready` after the change emits `step.ready`. One `reopen` entry, one `item.reopened`. Second
  reopen: 409 (state no longer `resolved`); concurrent calls serialize in `goalTx`.
- **RL-40-form entries.** Without `closed`, the steps are the item's finding steps that are `done`,
  carry `resolved by <entry.by>: ` and `updatedAt === entry.at`, prior `blocked`, then settled
  (AC-2 asserts ready with no deps). A step changed since does not match the filter, so it is neither
  restored nor listed: as the contract says.
- **Readers and rollback.** `HISTORY_KINDS` adds `reopen`; a 0.1.60 hub skips the kind (RL-40's
  tolerant reader) and strips `decider`/`closed` from `resolve` (non-strict `z.object`). `isDeciding`,
  calibration and `personDecided` filter on `disposition`/`revert` only, so `resolve` and `reopen` do
  not count. No mesh-ai reader parses hub item-history kinds.
- **Schemas and docs.** `ReopenItemRequest` strict, reason trimmed 1-500; OpenAPI regenerated for both
  routes (suite's schema test green); `HUB_FEATURES` sorted with `items-reopen`; `docs/events.md`,
  concepts, scheduled reviews, skill table.
- **CLI.** `runCaller` sends `step` and `agent` only with both `$MESH_STEP` and `$MESH_RUN`; a missing or
  unreadable `run.json` sends `step` alone, and the hub answers 400 for a headless step (fail closed,
  no fallback key). Exit 2 before any call for no fp after a lineage, no or empty or 501-char reason.

## Declared deviations

1. **`features:` line before the version line: accepted.** `checkInstalled`
   (`src/cli/upgrade.ts:856-861`) returns the last non-empty line of the new mesh's `--version`, and
   has done so since RL-33 (d414579); a features line after the version would make every
   `mesh upgrade` into this release report `features: …` as the version and roll back. `install.sh`
   now prints `tail -n 1`. No other caller in this repo parses `--version`. The contract text of
   spec 221 §A.4 still says "after" (see N1).
2. **`<step> is held by nobody`: accepted.** The spec names `<user>`; an unheld step has none. See N3
   for the one case the text misleads.
3. **Restored steps are settled, so the final state may differ from `prior`: accepted.** This is §A.3
   step 3 read literally (settle after the restore); a `prior: "blocked"` step whose deps became done
   meanwhile ends `ready`, which is the only consistent DAG state.
4. **Check order: accepted.** Both routes run RL-40's 404s and 403 first, then the step checks, then
   the route's own refusal (resolve: suspended 409; reopen: run 403, then 409), as §A.1-A.3 order them.

## Findings

No blocking findings.

- **N1 (mesh-ai contract drift).** Spec 221 §A.4 (`mesh-ai/specs/221-deputy-finding-resolve.md`,
  A.4 last sentence) says the `features:` line comes after the version line; the harness puts it
  before (deviation 1, correct). Scenario: a later reader of spec 221, or the R-D brief author, codes
  "the second line". Fix: an R2-neutral note in spec 221 §A.4 (or its review history) recording the
  RL-41 order and why; the L3 brief already tests for the `features:` line, not its position, so
  AC-11 needs no change. Also `mesh-ai/.claude/agents/needs-you-sweep.md:84` compares "the version" of
  `mesh --version` with `0.1.60`: it now reads two lines; say "the last line".
- **N2 (new CLI against an RL-40 hub).** `src/cli/review-commands.ts:180` sends `step` and `agent`
  inside every headless run, and RL-40's `ResolveItemRequest` is strict, so a 0.1.61 CLI against a
  0.1.60 hub gets 400 on every headless `mesh items resolve`. Scenario: the hub is rolled back (or a
  runner's CLI is updated before the hub, against spec 221 §8 step 1) and the nightly p-20 sweep
  resolves nothing, reporting 400s. Fix: state the order "hub before CLI; a hub rollback below RL-41
  needs the runner's CLI rolled back too" in the Rollout paragraph of `docs/specs/RL-41.md:6`, or have
  the CLI omit the two fields when `/healthz` does not list `items-reopen`.
- **N3 (403 text when the caller holds the step in another state).** `src/hub/service.ts:7805`
  refuses a step held by the caller in a state other than `claimed`/`paused` (a parked or failed step
  that keeps `holderUser`) with `<step> is held by <caller>`, which reads as a contradiction. Fix:
  `<step> is <state>, not held` for that case, or document it.
- **N4 (untested contract clauses).** No test covers the held dependant's note (§A.3 step 3, code at
  `src/hub/service.ts:7903`) or the `is held by nobody` text. Not required by AC-01..AC-04; add a line
  to AC-1 if the row is reworked.
- **N5 (agent key is caller-asserted).** The hub takes `agent.key` from the body without comparing it
  with the step's declared agent (`policy.agent`), so a run whose `run.json` names another key is not
  covered by a suspension of the real one. Same trust as `mesh decide` (`deciderOf`) and as spec 221
  §A.1 states (the profile is the binding control); noted for the Deputy threat model only.
