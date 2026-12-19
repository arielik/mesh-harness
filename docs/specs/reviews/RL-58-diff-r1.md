Author-role: reviewer

# RL-58 diff review, round 1 (2026-12-19)

Verdict: CHANGES-REQUESTED

Scope: `git diff ec19140...HEAD` on `feat/needs-you-hygiene` (5 commits, 24 files), spec `docs/specs/RL-58.md`,
builder self-check `docs/specs/reviews/RL-58-self-check.md`.

Runs (Node 24.22.2, pnpm 12.16.1 through corepack's `pnpm.mjs`, 2026-12-19):
- `pnpm exec vitest run test/step-close.test.ts test/needs-you-hygiene.test.ts test/needs-you-hygiene-daemon.test.ts
  test/schemas.test.ts test/health-hub.test.ts test/m46-ops.test.ts test/status-reads.test.ts src/cli/commands.test.ts
  test/team-attention.test.ts test/relay-daemon.test.ts`: 10 files passed; 210 passed, 10 skipped (Postgres legs).
- `pnpm typecheck`: exit 0.
- The red-before claim (15 of 15 on `6764510`) was not run again; the test bodies are consistent with it.

Checked and found correct:
- Personal attention (`attentionFor`): the ready-step loop (gate `approval`, `offer`, `offer_expired`) and the
  owned/held loop (`failed`, `paused`, `parked`, `stalled`) skip closed goals; `question` and `needs_you` skip
  an item whose step is of a closed goal and keep one with no step (or an unknown step). Plan `approval` needs
  `awaiting_approval`, `debrief_overdue` already skips closed goals. Team attention: only `hub-question` leaked;
  it is now filtered. The fixture/status-reads changes are the intended effect (done goal G4's parked step).
- Close: route options match park (`forPerson(..., "goals:decide"), {required: true}`); check order as specified;
  `saveStepIf` compares state + holder only, so the added `closed` field does not defeat the conditional save;
  `HOLDER_FIELDS` clears outcome, holder, parked fields; the offer is withdrawn with `step.offer_withdrawn`;
  `step.skipped` carries `{reason: "closed", text, was, via}`; idempotency is the generic RL-20 handling (AC-10).
- `dag.ts`: `settle` and `reopen` change only for steps with `closed`; every existing skipped step has no
  `closed`, so RL-2/RL-31 behaviour is unchanged for them.
- Schema hash test (RL-45 AC-25) strips exactly the close path and `Step.closed`; the rollback note in the spec
  is accurate.

## Findings

1. BLOCKING — `src/core/telemetry.ts:219-224` (and spec RL-58.md:60-63, REQ-NY-3). `runApiFailure` never looks at
   how much the run did: any stream whose last result is `usage_limit_reached` is reported as "the run did not
   start work". A run that worked for many turns (edits, commits, a push) and then hit the weekly limit mid-way
   ends with the same `result` (`is_error: true`, `api_error: "usage_limit_reached"`) but `num_turns` > 1, and the
   owner is told nothing was done — the exact kind of wrong summary this row exists to remove, and an invitation
   to close the step as overridden without looking at the half-done work.
   Fix: read `last.num_turns` (fallback: count non-synthetic `assistant` events); say "the run did not start
   work" only when it is <= 1, else `Claude usage limit reached after <n> turns (resets <ISO>); the run stopped
   mid-work`. Amend REQ-NY-3 / the contract text, and add one daemon test with `num_turns: 6` and a real
   assistant turn before the 429, red on the current code.

2. BLOCKING — `src/hub/service.ts:4320-4331` (resumeStep) with `skipStage` `service.ts:8571-8575`. Closing the
   last open step of a goal completes it (`goal.done`, `markGoalDone`) — the main use of the feature (close the
   last failed step on the Needs-you list). `resumeStep` has no goal-state check, so `mesh step resume` then puts
   the step back to `blocked`/`ready` inside a `done` goal: the goal stays done, attention hides the step (REQ-NY-1),
   and it can still be offered or claimed. "resume undoes it" (spec Part C, guide concepts.md:18, the CLI output
   line) is false in that case. Fix: for a closed step, refuse 409 `goal-closed` when the goal is done or dropped
   (naming how to reopen the goal), or reopen the goal in the same transaction; state which in the spec and the
   guide line, and add a test (close the only step -> goal done -> resume).

3. BLOCKING — `src/core/dag.ts:188-190` (materialize). A plan revision that changes a closed step's definition makes
   it `blocked` (as specified) but keeps `closed` and the close summary (`{ ...old, ... }`). The stale `closed`
   then (a) makes a later `when`-skip of that step sticky in `settle` and invisible to `reopen`, (b) lets
   `resumeStep` accept it as "closed" while skipped by `when`, and (c) gives a wrong `was` and deletes the
   summary when a later failed round of it is resumed (`service.ts:4327-4330`). It breaks the field's own
   contract (`src/protocol/goal.ts`: "set only on a step a person closed ... (skipped)"). Fix: in `materialize`,
   when the state leaves `skipped`, delete `closed` (and a `closed by @` summary); one test: close a step, replan
   with a changed brief, assert `blocked` and no `closed`.

4. NON-BLOCKING — `test/step-close.test.ts` AC-11. The "unmet deps -> blocked" half is shown only through the
   settle of `b` after `a` is resumed, not by resuming a closed step whose deps are unmet. Fix: resume `a`
   first, then `b`, and assert `b` is `blocked`.

5. NON-BLOCKING — `src/hub/service.ts:4408` (closeStep) on a `paused` step: the holder fields are cleared but the
   paused holder session gets no message (park sends one); if it comes back, its `mesh_done` is refused with no
   explanation. Fix: send the park-style stop message to `holderSid` when `was` is `paused`, or document it.

6. NON-BLOCKING — closing a `gate` step lets its dependents go on with no gate decision recorded. The spec allows it
   on purpose; the guide line (concepts.md:18) SHOULD say so, so an owner does not use close where approve is
   meant.

7. NON-BLOCKING — resume of a closed step does not reopen dependents that already ran on top of the close (they
   stay `done`). Acceptable, but say it in the spec's resume paragraph.

8. NON-BLOCKING — `src/hub/service.ts:4807` and `:4837`: `attentionFor` now reads `listSteps()` twice in one
   transaction; reuse the first read.
