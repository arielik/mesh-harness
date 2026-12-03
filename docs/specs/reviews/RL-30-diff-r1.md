# RL-30 diff review, round 1

- Reviewer: cold diff reviewer (2026-12-03)
- Diff: `git diff origin/main..HEAD` on branch `b281-agent-runs` (12 commits, 51 files, +2531 / -100), against
  `docs/specs/RL-30.md` revision 3 (spec review r3 APPROVED, `docs/specs/reviews/RL-30/r3-spec.md`).
- Verdict: **CHANGES REQUESTED** (one blocking finding, B1)

## Checks run

All of them were run in this worktree, one at a time, after `pnpm install --frozen-lockfile`:

| Command | Result |
|---|---|
| `pnpm lint` | exit 0 |
| `pnpm typecheck` | exit 0 |
| `pnpm boundaries` | exit 0: no dependency violations (220 modules, 797 dependencies) |
| `pnpm test` | exit 1: 176 files, 3224 passed, 1 failed, 119 skipped. The failure is `test/m45-cli.test.ts > test_AC15_records_before_start` with `listen EADDRINUSE 127.0.0.1:44091`, a port collision (the B-298 flake). Run again on its own, `test/m45-cli.test.ts` passes 13 of 13. |
| `pnpm build` | exit 0 |
| `pnpm schemas` | exit 0, leaves no diff (AC-17) |

### Mutation checks (do the tests fail without the code?)

- I removed the `agent_runs_since` window from `sendIfDue` and `sweepAgentRuns`. `test/agent-runs-rl30.test.ts`,
  `test/skills-rl30.test.ts`, `test/m4*.test.ts` and `src/daemon` all still pass (191 passed). See **B1**.
- I removed the 15 s timer for a Task subagent. `test_AC04_task_subagent_at_15s` fails, which is correct.
- `src/daemon/daemon.ts` was put back byte for byte after each mutation, and the worktree is clean.

## Blocking

**B1: The test for the `agent_runs_since` window (REQ-AGRUN-1, AC-03 "captured before `agent_runs_since`
… found again by backfill: no event") passes without the code it is meant to test.**
`test_AC03_runs_before_the_window_are_never_sent` saves the old run with `at = 2_000`, so
`agentRunsSavedSince(since)` never returns it. It then calls `alice.daemon.backfill()`, but the test daemon has no
`deps.scanRuns`, so `backfill` returns at its first line. That return comes before `saveAndRender` and before
`sweepAgentRuns`, so `sendIfDue` is never reached for that run. I removed both `finishedAt < since` checks and
the test still passed.

The window is the deliberate compatibility decision in §Compatibility: without it, the first 0.1.47 sweep would
enqueue every stored run in a burst. A regression of that decision has to fail a test.

Fix: make backfill really find the old run. Set `deps.scanRuns` to return it, as
`test_AC03_once_across_reenrichment_backfill_restart` does, or write it with `writeWorkflow` and use
`scanWorkflowRuns`, with `finishedAt` before `agent_runs_since` and `state: "done"`. That run goes through
`saveAndRender`, then `sendIfDue`, and is saved with a fresh `at`, so the sweep also sees it. Assert no
`agent.finished`. Then confirm the test fails with the window check removed.

## Non-blocking

- **N1 (process, before R3):** `docs/specs/RL-30.md` still says `Status: Draft (2026-12-03), revision 3`. I found no
  `Gate: R2` record in mesh-ai `progress/B-281.md` or in the spec. The spec review is APPROVED at r3. The R2
  record and the Status line should be written, under the harness repo's convention as for RL-29 ("Approved (R2
  recorded …)"), before R3 is recorded on this code.
- **N2 (AC-06 coverage):** `test/step-trial-rl30.test.ts` drives claim, run.started, park, resume, done,
  run.finished and the next `step.ready`. It does not drive `step.offered`, `step.accepted`, `step.rejected`, a
  `when` skip (`step.skipped`) or a reopen (`step.reopened`), which AC-06 names. I grepped `src/hub/service.ts`, and
  every `step.*` and `run.*` event goes through `emit`, whose regex covers all of them. So the behaviour is right
  and only the AC's listed sequence is incomplete. Adding a reject and a reopen would close it.
- **N3 (AC-19 offline path):** `test_AC19_offline_step_record_ignores_runs_and_skills` asserts that `haiku` is
  missing from the offline record. It does not compare the session segments (`to`) with a record written without
  the three events, as AC-19 asks. `lastSessionEvent` is computed and then discarded with `void`. The shared
  `stepFacts` rule is covered by `test_AC19_models_and_segments` (`toStrictEqual`), so the risk is low.
- **N4 (AC-01 / AC-11 wording):** the AC-01 share-level loop says "before and after the hub confirmed the level"
  in a comment, but it never syncs between the two checks. AC-11 does call `w.flush()` between them. A `flush`
  in AC-01 would match the AC text.
- **N5 (performance):** `emit` calls `trialGoal`, which does one or two store reads for every `step.*` and `run.*`
  event. The spec's §Service says "reading the goal once per transaction per goal id". This is correct as written,
  but a programme with many step events does extra reads. A small per-transaction cache would match the spec.
- **N6 (nit):** the header comment of `src/claude/installer.ts` still says "Four async command hooks". It was
  stale before this change, and the line next to it was edited.
- **N7 (release, not this diff):** the `v0.1.47` tag message and release commit body must carry the REQ-EFFHUB-6
  coverage sentence, the REQ-SKILL-1 note that S1 to S3 and S6 are untested from 2.1.314 to 2.1.321, and the
  spike result (F-22, §Docs).

## What I checked and found correct

- **REQ-AGRUN-1/-11/-12:** `sendIfDue` is due on `done`, `error`, `force` or `finishedAt + 15 s`. It marks `sent`
  in the same `db.transaction` as `HubLink.enqueue`, which writes `event_log` and `outbox` through the same
  store. Runs that are not shared, and runs seen without credentials, are marked `sent`. The sweep runs at start
  and after `backfill`, keeps a timer set per agent id, and covers the restart case (AC-18).
- **REQ-AGRUN-2 to -9:** the id is still `agentEventId`. A keyless run carries no `key` or `label`. The
  `duration_ms` fallback is `finishedAt − startedAt`. `attempt` and `tool_calls` are integer-guarded. The
  `outcomeOf` map matches the spec table. No field is `null`. `skills` is capped at 50. `step` is kept at
  `SubagentStop`.
- **REQ-AGRUN-10:** `renderAgentKey` still runs only for keyed runs.
- **REQ-SKILL-2:** there are nine kinds at v3, and `PostToolUse` has `matcher: "Skill"`. `inspect` reports a group
  with a missing or wrong matcher as stale. `expectedHookKinds` drops `UserPromptExpansion` below 2.1.322.
  `mesh setup` and `mesh doctor` print the lines the spec gives, and AC-13 covers them.
- **REQ-SKILL-3 to -8:** `SKILL_NAME` is the spec regex. `handleHook` returns `{}` before `applyEvent`. The ids
  come from `tool_use_id` or `prompt_id`. The model order is hook, then run, then session. A placeholder row
  starts with `role: "agent"` and no `startedAt`. A skill that arrives late is not added to `skills`. AC-09
  checks that `secret` appears in no event, row or log.
- **REQ-STRIAL-1 to -4:** `emit` handles every `step.*` and `run.*` event, and no step or run event is appended
  outside `emit`. Sync strips any daemon `trial` and sets it from the step's goal. Old events are untouched
  (AC-08).
- **REQ-EFFHUB-1 to -5:** there are three new features, and m46-ops checks `/healthz`. `describeEvent` gives the
  skill event's text. The timeline filters the skill event. `recentEvents` filters in SQL before `LIMIT`, and the
  store contract test covers it. `stepFacts` skips both types in `src/core/trail.ts`.
- **Backward compatibility:** no route, field or event is removed. `AgentRun` gains only optional fields. The
  `recentEvents` signature is additive. The docs tests move to "Upgrading to 0.1.47" as §Compatibility lists.
- **No unrelated changes:** the `test/docs-rl*.test.ts` changes are the one-line heading moves.
  `daemon.test.ts`, `claude-fixtures.test.ts`, `health-hub.test.ts`, `m45-cli.test.ts` and `m46-ops.test.ts`
  change only for hooks v3, the features list, or the fake `claude --version`.
- **No secrets:** the fixtures replace `tool_response` and `prompt` with placeholders and rewrite home paths. I
  found no tokens or keys in the diff.
