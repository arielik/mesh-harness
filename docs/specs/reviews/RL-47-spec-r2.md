Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-47 spec review, round 2

Scope: `docs/specs/RL-47.md` at c202759 on `spec/rl47` (the revision for review r1), against the
plan `docs/plans/2026-12-16-aide.md` (C-1, C-4, C-5 and C-7 in section 4; 5.1, 5.2, 5.3 and 5.5;
LC-6 in section 7; the cycle, the agents and the branch table in section 8; section 9), the approved
RL-44 and RL-45 (`docs/specs/RL-44.md`, `docs/specs/RL-45.md`), the draft RL-46 (`docs/specs/RL-46.md`
at 3b5391b on `spec/rl46`, its revision for its review r1), and the code at `bc9030e` (`main`,
0.1.64). Reviewer: cold reviewer, 2026-12-16. Earlier review: `RL-47-spec-r1.md`
(CHANGES_REQUESTED, 3 major, 17 minor). Each r1 finding was checked again against the text, not
against the answer table.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 220 files, 3608 passed, 123 skipped, 69 failed. The 69
  failures are the RL-44 red tests that e7a46e6 brought (`test/aide-daemon.test.ts` and the four
  other RL-44 files), as in r1. This spec changes no code.
- Code reads: `src/daemon/daemon.ts` (350, 723-727, 1650-1660, 1743-1748, 1975-1990, 2256-2280),
  `src/core/fleet.ts:1-12`, `src/core/session-state.ts:647`, `src/protocol/hub.ts:969-977`,
  `.dependency-cruiser.cjs`. Spec reads: RL-45 REQ-AS-2, REQ-AS-3 "Stop", REQ-AS-4, REQ-AS-5,
  REQ-AS-6, REQ-AS-9, REQ-AS-14; RL-46 REQ-PR-1, REQ-PR-5, REQ-PR-8, REQ-PR-14.

## Earlier findings, checked again

| r1 | State now |
|---|---|
| M1 AC-3 budget line | Closed. The timeline holds: first look at `t0`; wakes at +10, +20, +30, +40 (send gate 1 passes at exactly 10 minutes, "below 10" is false); +50 and +60 held (`usedHour` 4 at both); at +70 the +10 wake is 60 minutes old and does not count, so `- budget sub=hour n=2` is sent. The field order of REQ-DG-3 gives that line. `wakeLeft` at 3 599 999 ms and 3 600 000 ms is right. |
| M2 missed expiries | Closed in this spec, given A3. The proposal items compare states by `id`, the back-off reads a half-open window of write times, and every proposal read runs the expiry sweep first. RL-46 at 3b5391b still has no `closed_at` column (REQ-PR-14) and no exported read with a sweep; A3 asks for both, and the spec says it is revised if RL-46 answers otherwise. |
| M3 `fleetPaused` | Closed. Gate 3 holds only when the field is set, as `daemon.ts:1979-1983` reads it. AC-15 has the no-link case. |
| N1 delivering state | Closed; see new N7 for the refused-start edge. |
| N2, N3, N5, N8, N9, N10, N11, N12, N13, N16, N17 | Closed. |
| N4 start after `mesh aide stop` | Partly. The 30-day case is closed by `supervisor.stopped_reason` (A8). The repair leaves two holes (new N3) and old text (new N4). |
| N6 cut rule | Mostly; see new N10. |
| N7 AC-1 substring check | The marker form is good, but it is placed on an input that cannot hold it: new M1. |
| N14 H4 blind | Partly; the snapshot step has no pure signature: new M1. |
| N15 A1 and the older daemon | Answered. A8 has the same status as A1; see new N3. |

## What was checked and holds

- **Code facts.** `tick()` at `daemon.ts:2256` calls `autopilot()` (2275); `tickMs` 15 000
  (`daemon.ts:350`, timer at 725); `withReadDeadline` (1745); the daemon reads `/v1/attention`
  through its link (1657); `fleetPaused` is `FleetPause | null | undefined` with "undefined: treated
  as not paused" (1979-1983); `age` (`fleet.ts:6`) gives `45s`, `12m`, `3h`, `2d`; `sessionLabel`
  (`session-state.ts:647`); `Attention` has `kind`, `text`, `goal?`, `step?`, `sid?`, `question?`,
  `at` and no id (`hub.ts:969`). The in-memory session list keeps ended sessions for 24 h (2264-2266), so
  "ended ones included" is true.
- **RL-45 facts.** `startSupervised` check 2 refuses `ask` in `down`, check 7 makes a non-command
  start wait for a crash back-off; REQ-AS-5 step 4 queues an ask during a start; the idle stop
  reason is `stopped after <idleStop> unused`; `supervisor.stopped_reason` is a column of
  REQ-AS-14; `restartAt` is in the reply of REQ-AS-9.
- **Plan coverage.** LC-6 AC-1 to AC-7 map to AC-1 to AC-7. C-7's kinds, fields, signature, six
  send rules and `TurnOrigin` are kept. C-4's `wakes` gets real counts; `digest` and
  `lastTurn.origin` are optional additions (section 4 allows them). Q6 is kept. Exception: M1.
- **Safety (5.3, 5.5).** `digestValue` keeps `[A-Za-z0-9._:/-]`; the grammar line of REQ-DG-3 has no
  space inside a value; the envelope's first line is fixed text, a time and numbers; paste only;
  standing instructions still need `y`; a digest turn only proposes, with `unprompted` and `after
  reading: digest`; the origin order downgrades a person's ask at a digest `Stop`; A1 makes an older
  reader count an unknown origin as the lowest. No rule of 5.3 or 5.5 is weakened. The clear of the
  back-off by gate 2 needs a person action (a forget or a keep needs `y`), so the aide cannot reset
  it.
- **Module boundaries.** `src/core/aide-digest.ts` imports `src/protocol` and `src/core`
  (`core: ["protocol"]`, self allowed). The daemon imports `core` and `store`. `TurnOrigin` in
  `src/protocol/aide.ts` is reachable from `cli`, `daemon` and `core`. A pure snapshot builder in
  `core` (M1 fix) can import `Session` and `Attention` from `protocol` and `sessionLabel` from
  `core`. No rule of `.dependency-cruiser.cjs` breaks.
- **Cost.** Unchanged from r1 and right.
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - The text-safety part of AC-1 (and two cases of AC-10) cannot be tested where the spec
  puts it.** AC-1 says: "A seeded loop ... builds snapshots ... each session's `lastMessage`, each
  attention item's `text` and each question's text holds a marker `QQ...`, ... and no marker is in
  `text`." But a `Snapshot` (REQ-DG-2) has no `lastMessage`, no attention `text` and no question
  text: `SnapSession` and `SnapAttention` leave them out by type. The step that leaves them out is
  the copy from `Session` and `Attention` into the snapshot, and the spec gives that step no name and
  no signature; it is "the daemon makes it at its tick". "Tests" puts AC-1 in
  `src/core/aide-digest.test.ts`, where H4 (blind, plan section 8 step 3) can only build `Snapshot`
  values. So the marker check is true by construction and tests nothing, and plan LC-6 AC-1
  ("property test with hostile names, questions and last messages") has no real test. The same
  holds for two cases of AC-10: "an attention item whose `sid` is a local session's sid gives no
  attention item" and "the aide's session gives no item" are rules of the copy (REQ-DG-2), not of
  `buildDigest`, which sees no role and no local sid list. Fix: export a pure builder from
  `src/core/aide-digest.ts`, for example `snapshotOf(at: number, sessions: Session[], attention:
  Attention[] | null, proposals: SnapProposal[], kept: number[]) -> Snapshot` (it drops aide and
  launching sessions, drops attention items whose `sid` is one of `sessions`, and copies only the
  fields of REQ-DG-2); add it to the list of exported names in "Who builds what"; let the AC-1 loop
  run `buildDigest(snapshotOf(...), snapshotOf(...), opts)` over `Session` and `Attention` values
  with the markers; move the two AC-10 cases to `snapshotOf`.

### Minor

- **N1 - A digest that is pending when the back-off arms is still sent.** `skip` is read only at a
  check (REQ-DG-4 step 7). A digest built before the third unread expiry waits (the aide is busy);
  the expiry arms `skip = 2` at the next tick (REQ-DG-8); the pending digest is then delivered at the
  next idle moment, and only the two after it are skipped. Plan LC-6 AC-5 says "the next two
  digests are skipped". Fix: when `skip` becomes above 0, a pending digest is dropped (its items
  carry over) and counts as the first skip, or "Deliver" also checks `skip`. AC-5 then gets the
  pending case.
- **N2 - Two checks can overlap.** `tick()` runs every 15 s and is synchronous; the check waits up to
  20 s for `GET /v1/attention` (step 5), and `lastCheckAt` is set only at step 8. A tick during a
  slow read sees the check still due and starts a second read, so the plan's "one attention read
  per interval" and AC-15 "exactly one per check" can fail against a slow hub. Fix: one check at a
  time (a tick that finds a check running skips the check part), and say it in REQ-DG-4.
- **N3 - The start rule has two holes, and A8 has no fallback.** (a) `mesh aide stop` when no
  supervised launch is live (for example after an idle stop) does nothing but clear `restartAt`
  (RL-45 REQ-AS-9 `POST /local/aide/stop`). A8 asks for a write of `stopped_reason` only "at each
  end of a supervised aide". So `stopped_reason` stays the idle stop, and the next digest starts the
  aide that the person just stopped, against "A digest never starts an aide that the person
  stopped" and AC-13. (b) The same holds for "`enabled` turned false and on again" with no aide
  running, which REQ-DG-5 lists as a case where no digest starts the aide. Fix: A8 says that every
  `mesh aide stop` and every change of `enabled` to false writes `stopped_reason`, also with no live
  launch; AC-13 gets "`mesh aide stop` after an idle stop". Also say what H3 does when RL-45 is
  released without A8: the column exists, so H3 can write it in `src/daemon/*` on `feat/aide-digest`
  with no migration.
- **N4 - Old text after the N4 repair.** "Deviations" (plan 5.1 line) still says "only when no
  supervised launch was ever recorded, or after the idle stop", and AC-13 starts "no supervised
  launch ever recorded". The rule is now "no `supervisor` row, or `stopped_reason` null, or the idle
  stop" (REQ-DG-5). Fix: use the same words in both places.
- **N5 - The rollback advice does not work.** "Rollout": an older TUI and `mesh aide log` fail
  "until 10 newer turns exist (the panel reads the last 10). To avoid it, ... ask the aide one
  question before the rollback." One question leaves 9 digest turns in the last 10. Fix: "ask until
  10 turns of origin `person` follow the last digest turn", or accept the error and say how long it
  lasts.
- **N6 - AC-13's count of `tmux -V` runs is not exact.** RL-45 REQ-AS-9 runs `tmux -V` for
  `preflight` (cached 60 s) at each `GET /local/aide` while `enabled` is true, and send gate 4 reads
  that state. So the fake's count of `tmux -V` runs mixes start checks and preflight. Fix: AC-13
  counts `startSupervised` calls (a dep spy, or the launch records), and REQ-DG-5 says that gate 4
  reads the state without running `preflight`.
- **N7 - A refused start from a digest has no defined state change.** REQ-DG-5 "Start": "The digest
  is delivering from the queue time", and the delivering state ends only when the ask is `running`,
  `expired` or `dropped`. RL-45 REQ-AS-2: when the running start is refused, "the ask gets that
  refusal and no turn is made". RL-47 then says "the digest stays pending". Also "Start" does not say
  whether step 1 of "Deliver" (the fresh snapshot, `d2`, the turn) runs before or after
  `startSupervised("digest")`. Fix: give the order (for example: build `d2`; when null, drop;
  call `startSupervised`; on a refusal the digest goes back to pending and no turn or ask row is
  written; else open the turn and the ask), and add "refused" to the ends of the delivering state.
- **N8 - A late confirm counts as an unread expiry.** RL-46 REQ-PR-5 step 5: a decide after
  `expiresAt` makes the proposal `expired` with no `decided`. The person read it and pressed `y`,
  but the back-off counts it toward `run`. Fix: say that this is accepted (and the guide says it), or
  count an expiry written by a decide as decided.
- **N9 - Where the config is read.** REQ-DG-1: "The daemon reads `aide` from `daemon.json` again at
  each digest check (RL-45 `readAideConfig`)". Gate 1 runs at every tick, before the test whether a
  check is due, so it needs the config first. Say that the tick reads it (or that gate 1 uses the
  value of the last read and turning digests off waits for the next check). `readAideConfig` is
  RL-44's (RL-45 REQ-AS-1 cites "RL-44 `readAideConfig`").
- **N10 - The cut rule leaves two points open.** (a) Lines are added while the text plus the
  reserved `- more` line fits. When all items fit only without that reserve, the rule cuts the last
  one and adds `- more n=1`, but the next sentence says "when every item fits, there is no `- more`
  line". Say which wins (for example: when all lines fit in 2000, all are added and no `- more` line
  is written; else the reserve rule). (b) Say how lines are joined (`\n`, no final line break), so
  that the 2000 count is exact in AC-10.
- **N11 - Small gaps.** (a) REQ-DG-5 step 3 sets `held = 0` but not `heldBy`; say that `heldBy` is
  cleared with it. (b) Implementation plan step 1 changes `src/core/index.ts`, which is not in the
  "Files not in the plan's LC-6 list" line. (c) Several attention items with no `question`, `step`,
  `goal` or `sid` share the key `<kind>:`; say that they count as one item, or add `at` to the key.

## Declared choices

Accepted as in r1. Also accepted: the clear of the baseline and of the back-off by gate 2; the
paste-only digest ask that does not block an `agent` ask behind it; the start rule read from
`supervisor.stopped_reason` (with N3); `closedAt` as the write time and the half-open window.
