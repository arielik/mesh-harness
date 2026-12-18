Author-role: reviewer

Verdict: APPROVED

# RL-47 diff review, round 2

Scope: `git diff origin/feat/aide-proposals...HEAD` on `feat/aide-digest` at 1ddeeb9. This is RL-47
only: the spec commits (0148347 to 264b5e0), the red tests f95854e, 4c8a40b, fe317f0, 20009a7,
4b57e99 and 89ad7e6, the build aa187fe to 3ca1108, the round 1 review bc1a9d4 and its fixes
b507463 to 1ddeeb9. The branch is stacked on `aide-proposals` and `aide-session`, which have their
own reviews. I checked the diff against `docs/specs/RL-47.md` (approved 2026-12-16, spec review r6)
and the plan `docs/plans/2026-12-16-aide.md` (C-9, 5.3, 5.5, LC-6, section 8). I read
`RL-47-diff-r1.md` and the six spec reviews first and did not defer to them: I ran the check, the
fail-first run and new mutations myself. Reviewer: cold reviewer, 2026-12-17. I did not build any
part of LC-6.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at 1ddeeb9: **green**, exit 0. Lint clean. Typecheck clean (`tsc` and
  `tsc -p web`). Boundaries: "no dependency violations found (290 modules, 1152 dependencies
  cruised)". Tests: 248 files (245 passed, 3 skipped), 4206 passed, 127 skipped, 0 failed
  (108.5 s). Build complete. Round 1 had 4198 passed; the 8 more are the round 1 fixes (2 for M2,
  2 for M1, 1 for N3, 1 for N2, 2 for N5). Baseline `main`: 209 files, 3491 passed, 122 skipped
  (the difference includes `aide-session` and `aide-proposals`).
- **Fail-first.** A detached worktree at 89ad7e6 (the last red commit) under the scratchpad,
  removed after. `vitest run` of the 9 test files that the red commits add or change: 9 files fail;
  100 tests fail, 155 pass (the passes are the tests that were in these files before RL-47, and the
  5 RL-47 tests that round 1 lists). The failures are on the missing module, export, field, flag,
  text or behaviour (43 on the missing first-look reason, 26 on the missing
  `src/core/aide-digest.ts`, the others on a missing envelope, guide section, state line text,
  migration or origin), not on a setup error. The round 1 fix tests are not red commits; I checked
  them by mutation (below).
- **Mutations** (a scratch worktree at 1ddeeb9, reset after each; `test/aide-digest.test.ts`
  unless I name other files):
  1. The start path no longer checks that the digest is live and no longer runs gates 1 to 3 after
     `startSupervised` (`src/daemon/aide-digest.ts:466` and the `live(d)` check above it):
     `test_AC13_a_gate_that_holds_while_a_digest_starts_the_aide_stops_the_digest` fails. Good.
     Each of the two checks alone is enough to keep the test green, so one is a second guard.
  2. No `live(d)` check after `openDigest` (line 476): `test_AC2_a_gate_that_holds_while_the_digest_turn_opens_drops_its_ask`
     fails. Good.
  3. No `personFirst` check after `openDigest` (line 481):
     `test_AC13_a_person_ask_while_a_digest_starts_the_aide_comes_first` fails. Good.
  4. The person's ask no longer drops a queued digest ask (`src/daemon/aide-supervisor.ts`, the
     line after the start in the ask route): AC-11 fails. Good.
  5. No expiry of a digest ask that has no wake in memory (`aide-supervisor.ts:750`):
     `test_AC16_a_digest_ask_queued_at_a_restart_expires_and_its_items_carry_over` fails. Good.
  6. `digestGate` ignores the restart trigger (`aide-supervisor.ts:910`):
     `test_AC2_idle_with_a_restart_trigger_waits_and_delivers_after_the_restart` fails. Good.
  7. `digestGate` and `idleMoment` both ignore `suspended`:
     `test_AC2_aide_suspended_then_resumed_delivers_at_the_next_tick` fails. Good. With only the
     check in `digestGate` removed, the test stays green, because `idleMoment` (line 643) also
     reads `suspended`. The behaviour is guarded.
  8. `nextAsk` no longer passes a digest ask over while send gate 3 holds (`aide-supervisor.ts:771`):
     all AC-2, AC-11 and AC-13 tests pass (25 of 25). See N2.
  9. No `personFirst` check after the start (line 467): the AC-13 tests pass (12 of 12). See N2.
  10. The back-off read writes also when no row is new (line 383): `test/aide-digest.test.ts` and
      `src/store/aide-store.test.ts` pass (72 of 72). This is a write-count fix with no visible
      behaviour; I accept it with no test.

## Round 1 findings

- **M1 - fixed.** `send()` now holds the delivering digest as `d` and reads `live(d)` after each
  await. `stop()` marks `d.dropped` when no turn exists yet. After the start, gates 1 to 3 and send
  gate 3 run again. `openDigest` opens the turn and the ask only, and `send()` calls `deliver()`
  after it has set `d.turn`. When a gate held during the open, the ask ends `dropped` with the
  gate's reason (REQ-DG-4). I checked the race where another `deliver()` pastes the digest ask
  before `send()` sets `d.turn`: `onRunning` accepts a turn while `d.turn` is undefined, counts the
  wake and clears `delivering`; `send()` then sees `live(d)` false and calls `endDigest`, which does
  nothing for an ask that is not `queued`. The result is correct. Two tests cover the start path
  and the open path (mutations 1 and 2).
- **M2 - fixed.** Two AC-2 cases: a `suspended` aide, and an idle aide above `maxContext` through
  the whole RL-45 restart. Each checks `waiting: the aide is busy`, `pending`, no paste, and the
  delivery after the condition ends (mutations 6 and 7).
- **N1 - fixed.** `backoffRead` returns before the write when `uncounted()` is empty.
  `backoffStep` is pure on an empty list, so the result does not change.
- **N2 - fixed in the code.** `expireAsks` ends a queued digest ask with no wake in memory as
  `expired` with the reason `the daemon restarted before the digest was delivered`. A digest ask
  of the same daemon always has a wake in `digestWakes` while it is queued (`openDigest` sets it
  before `addAsk`; only the paste and `endDigest` delete it). The new AC-16 case checks the
  expiry, no wake, and the items in the next digest. The spec line is not added; see N3.
- **N3 - fixed.** The person's ask now drops queued digest asks after the start, and `send()`
  checks send gate 3 after the start and after the open. The test accepts both orders (no digest
  turn, or one dropped for the person) and checks the 2-minute wait after the person's turn.
- **N4 - fixed.** A comment in `src/cli/tui/render.test.ts` says that the rule is RL-45's.
- **N5 - fixed.** `src/daemon/aide-asks.test.ts` tests the nine pairs and an unknown origin on
  each side.

## What was checked and holds

- **5.5 "digests carry fields only" and the AC-1 property test.** I read them again at 1ddeeb9;
  the round 1 fixes do not touch `src/core/aide-digest.ts` or its test. `snapshotOf` copies only
  the fields of `SnapSession`, `SnapAttention` and `SnapProposal`; `lastMessage`, `text`, `cwd`
  and `repo` are never read. Every value in a digest line goes through `digestValue` (cut to the
  code point limit, then each code point outside `[A-Za-z0-9._:/-]` becomes `_`). The property test
  (`src/core/aide-digest.test.ts:306`) runs 500 seeded cases with the spec's hostile set (ESC
  sequences, OSC, CR LF, `MESH:`, `!`, `/exit`, U+202E, U+2066, 300 code points, the empty string,
  pairs of them) in names, steps, goal ids and proposal actions, and a `QQ` marker in each
  `lastMessage` and attention `text`. It checks the 2000 limit, the line grammar, the 40 code
  point `session` field, and no marker in the text, the items and both snapshots. More than 250
  cases make a digest.
- **The envelope.** The fixes do not change it. Its first line holds fixed text, a time and numbers
  only; each later line starts with `- `.
- **Plan 5.3 and C-9.** No change under `src/claude/`. No tool, permission or proposal action is
  added. A digest turn can only propose; gate 2 counts kept instructions only.
- **Module boundaries.** `depcruise` is clean. `src/daemon/aide-digest.ts` now imports the
  constant `DIGEST_DROPPED_BY_PERSON` from `aide-supervisor.ts` (a value import in the same
  layer; before it imported a type only). No cycle is reported.
- **No downstream product names.** I searched the fix commits and the round 1 review. There are
  none (plan section 8 rule).
- **Docs.** `docs/guide/aide.md` "Digests" and `test/docs-rl47.test.ts` do not change in round 2
  and still pass.

## Findings

No major finding.

- **N1 (minor) - a throw from `openDigest` leaves the digest in `delivering` for good.**
  `src/daemon/aide-digest.ts:475`. `send()` sets `this.delivering = d` and then awaits
  `sup.openDigest(...)` with no `try`. When it throws (for example `openStore` cannot open
  `aide.db`, or `addAsk` gets a SQLite error), the tick logs `aide digest: <error>`, but
  `delivering` stays set with no turn. `send()` returns at once while `delivering` is set, and
  `askLife` returns while `d.turn` is undefined, so no digest is sent until a gate (1, 2 or 3)
  calls `stop()`. `GET /local/aide` shows `pending: true` with no reason. The same code was in
  round 1. Scenario: a short disk error at one open stops all digests until the person pauses the
  fleet or turns digests off and on. Fix: catch the throw, set `delivering` to undefined, put `p`
  back as pending, and set a reason (as the refused start does).
- **N2 (minor) - two new guards have no test.** `nextAsk` now passes a digest ask over while
  `personFirst()` holds (`src/daemon/aide-supervisor.ts:771`), and `send()` checks send gate 3
  just after the start (`src/daemon/aide-digest.ts:467`). Mutations 8 and 9 remove each one and
  every test stays green, because the check after `openDigest` and the person-ask drop after the
  start already cover the known paths. The `nextAsk` change also makes a digest ask wait while
  any ask that is not a digest ask is queued (this includes a `restart` ask outside a restart);
  I found no harm in that. Fix: add a test that reaches each guard, or remove the guard that has
  no path of its own. Not a blocker.
- **N3 (minor) - the spec does not say what round 1 added.** Round 1 N2 asked for one line in
  REQ-DG-4 and a case in AC-16 for a digest ask that is queued at a daemon restart. The code and
  the test are there; `docs/specs/RL-47.md` is unchanged (line 392 says only that the pending
  digest is held in memory). The same is true for the N3 rule (send gate 3 after the start and
  after the open; the person's ask drops a digest ask opened during its start). Fix: add the two
  rules to REQ-DG-4 and REQ-DG-5 "Deliver", and the case to AC-16, in a spec revision note before
  the release step.

## Declared choices

Accepted, as in round 1: `ProposalOrigin` as an alias of `TurnOrigin`; digest asks out of the
ask-rate counts and the one-hour ask expiry; the store closes `aide-proposals.db` when the person
deletes the file; the digest reason on a second state line when the line is too wide; the RL-45
text form of `AideView.digest`; `freshen()` before send gate 4; the reason `digests are off` for
gate 1. New in round 2 and accepted: `openDigest` no longer runs the first delivery try (the
caller calls `deliver()`), and the reason text `the daemon restarted before the digest was
delivered`.
