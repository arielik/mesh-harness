# RL-30 diff review, round 2

- Reviewer: cold diff reviewer (2026-12-03)
- Diff: `git diff origin/main..HEAD` on branch `b281-agent-runs` (13 commits, 54 files, +2714 / -105), against
  `docs/specs/RL-30.md` revision 3 (spec review r3 APPROVED, `docs/specs/reviews/RL-30/r3-spec.md`). This round
  reviews the round 1 answers in `d6df4f0` and checks the rest of the diff again.
- Verdict: **APPROVED** (no blocking finding)

## Checks run

All of them were run in this worktree, one at a time, after `pnpm install --frozen-lockfile`:

| Command | Result |
|---|---|
| `pnpm lint` | exit 0 |
| `pnpm typecheck` | exit 0 |
| `pnpm boundaries` | exit 0: no dependency violations (220 modules, 797 dependencies) |
| `pnpm test` | exit 1: 176 files, 3225 passed, 1 failed, 120 skipped. The failure is `test/m45-cli.test.ts > test_AC15_daemon_failure_warns_and_starts` with `listen EADDRINUSE 127.0.0.1:44371`. This is the B-298 port collision, in a different test from round 1. Run again on its own, `test/m45-cli.test.ts` passes 13 of 13. This diff does not cause it. |
| `pnpm build` | exit 0 |
| `pnpm schemas` | exit 0, leaves no diff (AC-17) |

The Postgres legs of the store contract suite and m46 are skipped because `MESH_TEST_PG_URL` is unset. The new
`txMemo` contract test therefore ran only on SQLite here (see N2).

### Mutation checks (do the tests fail without the code?)

- I removed both `finishedAt < agent_runs_since` checks in `src/daemon/daemon.ts` (`sendIfDue` and
  `sweepAgentRuns`). `test_AC03_runs_before_the_window_are_never_sent` now **fails**. Round 1 B1 is resolved.
- I emptied `NOT_FACTS` in `src/core/trail.ts`. `test_AC19_models_and_segments` and
  `test_AC19_offline_step_record_ignores_runs_and_skills` both **fail**. Round 1 N3 is resolved.
- After each mutation I restored the file with `git checkout`, and the worktree is clean.

## Round 1 findings

| Id | State | Evidence |
|---|---|---|
| B1 | Resolved | Backfill now finds `old1` (finished before the window) through `deps.scanRuns`, together with `new1` (inside the window). Only `new1` reaches the hub (`at = since + 1`). `old1.sent` is falsy and the outbox is empty. The test fails when the window checks are removed. |
| N1 | Open, process | The spec Status notes the r3 APPROVED review and says R2 is not yet recorded. R2 is left to the gate step. Record it before R3. |
| N2 | Mostly resolved | AC-06 now drives `step.offered`, `step.accepted`, `step.claimed` and `step.reopened` (a failed done with `reopen`), and checks that each one carries `trial: true` on the trial goal and has no `trial` on the other goal. `step.rejected` and `step.skipped` are still not driven (N1 below). |
| N3 | Resolved | The offline record is compared with `toBe` against a second goal's record written by a session with no run or skill use. Goal ids and sids are normalised. |
| N4 | Resolved | AC-01 checks the outbox, calls `w.flush()`, then sends a second run and checks again. |
| N5 | Resolved | `Db.txMemo()` is added to both `SqliteDb` and `PgDb`. It is per transaction: the map is created in the `Tx`/`PgTx` record, and a nested `transaction` sees the same map. `trialGoal` caches only a goal it found, so a goal created later in the same transaction is not cached as non-trial. A goal's `trial` is fixed at creation, so the cache cannot go stale. A `PgDb` retry opens a new `PgTx`, so it gets a fresh map. |
| N6 | Resolved | The installer header no longer counts the hooks. |
| N7 | Open, release | The v0.1.47 tag message and release commit body still have to carry the REQ-EFFHUB-6 sentence, the REQ-SKILL-1 note and the spike result. This is not part of this diff. |

## Blocking

None.

## Non-blocking

- **N1 (AC-06 coverage, low risk):** `step.rejected` and a `when` skip (`step.skipped`) are still not driven by
  `test/step-trial-rl30.test.ts`. Every `step.*` event goes through `emit`, and that is where the trial check is,
  so the behaviour is correct. Only the AC's list of events is not fully exercised. One reject in `drive` would
  close this.
- **N2 (Postgres leg):** the `txMemo` contract test is in the shared `contract(d)` suite, so it covers `PgDb`
  when `MESH_TEST_PG_URL` is set. That leg was skipped here. The `PgDb` code follows the same pattern as
  `afterCommit`. Run the Postgres leg once before release if a database is available.
- **N3 (N5 test reach):** no test shows that `emit` uses the memo, for example by counting `getGoal` calls. It is
  a performance detail and the result is the same either way, so I did not request one.

## What I checked again and found correct

The round 1 list ("What I checked and found correct" in `RL-30-diff-r1.md`) still holds for the code changed in
`d6df4f0`. That commit changes only the files listed above, plus the spec Status line. It adds no route, field or
event, and no dependency. It touches no unrelated file. It adds no secret: the new test data uses placeholder
ids and models only.

## Follow-up

- 2026-12-03 (follow-up, RELEASE gate-advisor condition 4): N7 is closed by the v0.1.47 annotated tag message at c2a3cf7, which holds the REQ-EFFHUB-6 sample sentence, the S10 spike result, the REQ-SKILL-1 untested note for 2.1.314-2.1.321 and the §Docs names; the release commit 35af380 body is left unrewritten, and the tag message is the complete release note.
