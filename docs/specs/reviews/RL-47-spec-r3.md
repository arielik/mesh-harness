Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-47 spec review, round 3

Scope: `docs/specs/RL-47.md` at 97cd9a5 on `spec/rl47` (the revision for review r2), against the
plan `docs/plans/2026-12-16-aide.md` (C-1, C-5 and C-7 in section 4; 5.1, 5.2, 5.3, 5.4 and 5.5;
LC-6 in section 7; the cycle, the agents and the branch table in section 8; section 9), the approved
RL-44 and RL-45 (`docs/specs/RL-44.md`, `docs/specs/RL-45.md`), the draft RL-46
(`docs/specs/RL-46.md` at 838b373 on `spec/rl46`, its revision for its review r2), and the code at
`bc9030e` (`main`, 0.1.64). Reviewer: cold reviewer, 2026-12-16. Earlier reviews:
`RL-47-spec-r1.md` (CHANGES_REQUESTED, 3 major, 17 minor) and `RL-47-spec-r2.md`
(CHANGES_REQUESTED, 1 major, 11 minor). Each r2 finding was checked again against the text, not
against the answer table.

This is round 3. Plan section 8 step 2 says "at most three rounds, then the owner". The two majors
below are wording repairs that need no owner decision, so the verdict is CHANGES_REQUESTED and not
BLOCKED. The owner decides whether a round 4 runs (RL-43 had one).

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 220 files, 3607 passed, 123 skipped, 70 failed. 69 failures
  are the RL-44 red tests that e7a46e6 brought, as in r1 and r2. The 70th,
  `test/up-rl33.test.ts > test_restart_stops_the_solo_hub_too`, passes alone
  (`corepack pnpm vitest run test/up-rl33.test.ts`: 8 passed); it is a timing failure under load,
  not related to this spec. This spec changes no code.
- Code reads: `src/daemon/daemon.ts` (350, 722-727, 1650-1660, 1743-1750, 1975-1990, 2256-2285),
  `src/daemon/delivery.ts:10-20`, `src/core/fleet.ts:1-12`, `src/core/session-state.ts:645-650`,
  `src/protocol/session.ts` (4-9, 86-153), `src/protocol/hub.ts:965-977`, `src/hub/app.ts:270-278`,
  `src/store/db.ts:278-296`, `src/store/daemon-store.ts:5-12`, `src/cli/mesh-commands.ts:78`,
  `.dependency-cruiser.cjs` (all of it). Spec reads: RL-44 REQ-PK-1, REQ-AD-15; RL-45 Terms,
  REQ-AS-3 "Stop", REQ-AS-9, REQ-AS-14; RL-46 REQ-PR-1, REQ-PR-5, REQ-PR-8, REQ-PR-14.

## Earlier findings, checked again

| r2 | State now |
|---|---|
| M1 text safety of AC-1 not testable on `Snapshot` | Closed. `snapshotOf(at, sessions, aideSids, attention, proposals, kept)` is exported and pure; AC-1 runs `buildDigest` over `snapshotOf` of `Session` and `Attention` values with the `QQ` markers and checks `text`, `items` and both snapshots; the two AC-10 cases are `snapshotOf` cases. `aideSids` as a parameter is right: `core` cannot read `aide.db`. |
| N1 pending digest when the back-off arms | Closed (REQ-DG-4, REQ-DG-8, AC-5). |
| N2 two checks can overlap | Closed as asked, but the repair makes the check async and leaves "the tick of its check" undefined: new M1. |
| N3 start rule holes, A8 fallback | Closed. Every `mesh aide stop` and a seen turn-off write `stopped_reason`; H3 adds the writes when RL-45 does not (no migration: the column is in REQ-AS-14). AC-13 has both cases. See N4 for the match. |
| N4 old text | Closed (Deviations, AC-13). |
| N5 rollback advice | Closed. |
| N6 AC-13 counts `tmux -V` | Closed (a spy on `startSupervised`; gate 4 runs no `preflight`). |
| N7 refused start | Closed (order `d2`, start, turn and ask; "refused" ends the delivering state). |
| N8 late confirm | Answered and accepted (REQ-DG-8, guide). |
| N9 config read | Closed (each tick, before gate 1). |
| N10 cut rule | Closed (the first rule wins; `\n` join, no final line break). |
| N11 small gaps | Closed (`heldBy` cleared; `src/core/index.ts` listed; key `<kind>:@<at>`). |

## What was checked and holds

- **Code facts.** `tick()` at `daemon.ts:2256` is synchronous and calls `autopilot()` (2275);
  `tickMs` 15 000 (350, timer at 725); `withReadDeadline` (1745); the daemon reads `/v1/attention`
  through its link (1657); `fleetPaused` is `FleetPause | null | undefined`, undefined read as not
  paused (1979-1983); ended sessions stay in memory 24 h (2264-2266); `age` (`fleet.ts:6`);
  `sessionLabel` (`session-state.ts:647`); `Attention` has no id (`hub.ts:969`); `GET /v1/attention`
  answers `{attention}` (`app.ts:274`); `openSyncDb` (`db.ts:281`) refuses a newer version
  (292-295); `DAEMON_MIGRATIONS` has 4 entries; `setupCommand` at `mesh-commands.ts:78`;
  `planDelivery` at `delivery.ts:17`. `Session` has `needs`, `launching`, `ctxTokens`, `suspended`,
  `escalated`, `step`, `stateSince`; `Needs` and `SessionState` are closed enums.
- **RL-45 facts.** The idle stop reason is `stopped after <idleStop> unused`; `mesh kill` gives
  `killed by you (mesh kill)`; `enabled` turned false acts as `mesh aide stop`; `POST
  /local/aide/stop` with no live launch only clears `restartAt` (so A8's extra write is needed, as
  the spec says); `supervisor.stopped_reason` is a column of REQ-AS-14.
- **Plan coverage.** LC-6 AC-1 to AC-7 map to AC-1 to AC-7. C-7's kinds, fields, signature, six
  send rules and `TurnOrigin` are kept; C-1 `digest` and `wakes` as RL-44 stores them; `digest` and
  `lastTurn.origin` are optional additions. Q6 is kept, with the S-i re-check. Exception: M2.
- **Safety (5.3, 5.4, 5.5).** `digestValue` keeps `[A-Za-z0-9._:/-]`; free text is not copied by
  `snapshotOf`; the first envelope line is fixed text, a time and numbers; paste only; standing
  instructions still need `y`; a digest turn only proposes, marked `unprompted` and `after reading:
  digest`; the origin order downgrades a person's ask at a digest `Stop`; a digest never starts an
  aide after a person's stop. No rule of 5.3 or 5.5 is weakened.
- **Module boundaries.** `src/core/aide-digest.ts` imports `src/protocol` (`Session`, `Attention`,
  `Needs`, `SessionState`) and `src/core` (`age`, `sessionLabel`): allowed (`core: ["protocol"]`).
  The daemon imports `core` and `store`; `TurnOrigin` in `src/protocol/aide.ts` is reachable from
  `cli`, `daemon` and `core`. No placement of the spec breaks `.dependency-cruiser.cjs`. See N2 for
  a risk in the store.
- **Cost.** Unchanged and right (plan section 9, 1-hour column, `w = 2`).
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - The async check leaves "the tick of its check" undefined, and AC-3 depends on it.** This
  is a regression of the r2 N2 repair. REQ-DG-4 "One check at a time" says that `digestTick`
  "starts the check as async work and does not wait for it", and steps 6 to 8 run "when the
  attention read of step 5 returns". `tick()` is synchronous (`daemon.ts:2256`), so steps 6 to 8
  always run after the tick that started the check has returned. But REQ-DG-5 says the send gates
  run "at each tick while a digest is pending (also the tick of its check)", and AC-3 says "Each is
  pasted in the tick of its check, and the fake clock does not move inside a tick, so each wake's
  time is its check's time". Neither H3 nor H4 can meet "pasted in the tick of its check" as
  written. Also "now" of steps 6 to 8 (the snapshot's `at`, `lastCheckAt`) is not fixed: the time
  the check started or the time the read returned. AC-3 sits on an exact edge: at +70 the +10 wake
  must be exactly 60 minutes old. If the wake is recorded at the next tick, with the clock moved by
  one tick, the wake of +10 is 59 min 45 s old at +70, the +70 check is held, and the line
  `- budget sub=hour n=2` never comes. Fix: (a) say that when the async part of a check ends with
  a pending digest, it runs the send gates and "Deliver" at once, in the same continuation, before
  the next tick; (b) say which time steps 4 to 8 use (for example the time read at step 4, so the
  snapshot's `at`, `lastCheckAt` and the wake share it, also when the read took 19 s); (c) reword
  AC-3: "each is pasted when its check ends, before the next tick (the World hub answers at once,
  the fake clock does not move between the check and the paste)".
- **M2 - AC-2 claims a delivery that gates 2 and 3 forbid.** AC-2 lists six cases, then: "In each
  case `GET /local/aide` `digest.reason` names the gate. When the gate no longer holds, the pending
  digest is delivered at the next tick." For "without a kept instruction", no check runs, so there
  is no pending digest; when the person keeps one, gate 2 has cleared the baseline, and the next
  check takes a first look and sends nothing (REQ-DG-4 gate 2 and step 6, AC-9). For "the fleet is
  paused", gate 3 drops the pending digest (REQ-DG-4 gate 3); after the pause a new digest comes
  only at the next due check, which is "the next tick" only when the interval since `lastCheckAt`
  has passed. A blind H4 writes the sentence as a test for each case, and a build that follows
  REQ-DG-4 fails it. Fix: limit the sentence to the send gates of REQ-DG-5 (the aide works, waits or
  is suspended; a person turn or a queued ask). For gate 2 say "after a kept instruction, the next
  check takes the first look and sends nothing". For gate 3 say "the pending digest is dropped; the
  next due check after the pause builds it again with the carried-over items and delivers it".

### Minor

- **N1 - A delivered digest with a null attention list erases the baseline's attention list.**
  REQ-DG-4 step 7 keeps the baseline's attention list only in the `null` branch. In the "not null"
  branch the pending digest takes "the snapshot's attention list", "Deliver" builds `fresh` "with
  the pending digest's attention list", and step 3 sets the baseline to `fresh`. So a check whose
  read failed (hub offline, a deadline) but that found a session change delivers a digest and
  leaves the baseline with `attention: null`. At the next check the attention kinds need "both lists
  not null", so no `attention-new` is made, and the baseline then takes the new list: an attention
  item that came while the hub was offline is never reported. AC-15 promises the opposite for the
  case with no session change. Fix: whenever a snapshot with `attention: null` becomes the baseline
  (step 7 "null", "Deliver" step 3, the `d2` null drop), the baseline keeps its own attention list;
  add the case "hub offline and a session change at one check" to AC-15.
- **N2 - The store cannot import `Snapshot`.** `Snapshot` is a type of `src/core/aide-digest.ts`.
  `src/store/aide-store.ts` may import only `src/protocol` (`store: ["protocol"]`), and
  `.dependency-cruiser.cjs` sets `tsPreCompilationDeps: true`, so an `import type` counts too. A
  store method typed `saveBaseline(s: Snapshot)` breaks `boundaries`. Fix: say in REQ-DG-10 that the
  store keeps `baseline` as JSON text (or `unknown`) and the daemon parses it into `Snapshot`.
- **N3 - A3 is still open in RL-46, and the revision clause cannot apply after approval.** RL-46 at
  838b373 has no `closed_at` column in `proposal` (REQ-PR-14: `decided_at` only, and no write time
  for an expiry) and no read that runs the sweep first. Its expiry text (REQ-PR-8) is unchanged. The
  spec says "If RL-46 is approved with another answer ..., this spec is revised before its review
  closes", but this review closes when RL-47 is approved, which can come before RL-46's approval.
  Fix: "... this spec is revised before H3 builds; H3 stops and reports when `aide-proposals` is
  released without A3", and raise A3 as a note to RL-46's next review, as A1 and A8 are raised for
  RL-45.
- **N4 - The idle stop is matched by a text that holds a config value.** REQ-DG-5 "Start" reads the
  idle stop as `stopped after <idleStop> unused`. When the person changes `idleStop` after the stop,
  a match against the current value fails and the digest does not start the aide (the safe
  direction, but against AC-13 "after an idle stop, a digest starts it again" when the test changes
  the config). Fix: match the form (`stopped after ` ... ` unused`), or ask RL-45 (A8) for a reason
  code beside the text.
- **N5 - Small gaps.** (a) REQ-DG-1 "no timer work past the first check of REQ-DG-4" uses "check"
  for gate 1; "Digest check" is a defined term for steps 4 to 8. Write "past gate 1". (b)
  `SnapSession.escalated` and `suspended` are `boolean`, but `Session.escalated` and
  `Session.suspended` are optional (`session.ts:135`, `149`); say that absent is `false`. (c) The
  `suspended` item's `forMs` is `now.at - stateSince` (REQ-DG-3), which is the time in the session's
  state, not the time since the suspend; say so, or leave `forMs` out of `suspended`. (d) REQ-DG-8
  runs the back-off read "at each tick on which gates 1 to 3 ... pass", but REQ-DG-4 "One check at a
  time" says a tick during a check runs gates 1 to 3 and the delivering ask "and nothing else". Say
  whether the back-off read runs while a check runs.

## Declared choices

Accepted as in r1 and r2. Also accepted: `snapshotOf` with `aideSids` as a parameter; the write of
`stopped_reason` by every `mesh aide stop` and by a turn-off that the daemon sees, and the accepted
gap when the daemon was down; the late confirm counted as an unread expiry.
