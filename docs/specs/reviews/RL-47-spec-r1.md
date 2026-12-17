Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-47 spec review, round 1

Scope: `docs/specs/RL-47.md` at 0148347 on `spec/rl47`, against the plan
`docs/plans/2026-12-16-aide.md` (contracts C-1, C-4, C-5 and C-7 in section 4; 5.1, 5.2, 5.3 and
5.5; LC-6 in section 7; the cycle, the agents and the branch table in section 8; the cost in
section 9), the approved RL-44 and RL-45 (`docs/specs/RL-44.md`, `docs/specs/RL-45.md`), the draft
RL-46 (`docs/specs/RL-46.md` at 3de8eea on `spec/rl46`), the spike `docs/spikes/s11-aide-launch.md`,
and the code at `bc9030e` (`main`, 0.1.64). Reviewer: cold reviewer, 2026-12-16. There is no earlier
review of this spec.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 220 files, 3608 passed, 123 skipped, 69 failed. The 69
  failures are the RL-44 red tests that the merge e7a46e6 (`spec/aide`) brought
  (`src/claude/aide.test.ts`, `src/store/aide-store.test.ts`, `test/aide-cli.test.ts`,
  `test/aide-daemon.test.ts`, `test/docs-rl44.test.ts`). They are red by design (no RL-44 code yet).
  This spec changes no code.
- Code reads: `src/daemon/daemon.ts` (350, 383, 502, 722-727, 1632, 1640-1661, 1745, 1978-1990,
  2250-2280), `src/daemon/delivery.ts:10-25`, `src/core/fleet.ts:1-12`,
  `src/core/session-state.ts:645-650`, `src/protocol/session.ts` (4, 8, 67-153),
  `src/protocol/hub.ts:960-985`, `src/hub/app.ts:270-278`, `src/store/db.ts:278-296`,
  `src/store/daemon-store.ts:5-10`, `src/cli/mesh-commands.ts:78`, `.dependency-cruiser.cjs`,
  `test/schemas.test.ts:24-30`.

## What was checked and holds

- **Code facts.** These references point at the named code: `daemon.ts:2256` (`tick`), 2275
  (`autopilot`), 350 and 725 (`tickMs` 15 s), 1983 (`fleetPaused`), 1745 (`withReadDeadline`);
  `delivery.ts:17` (`planDelivery`); `fleet.ts:6` (`age`, with the forms `45s`, `12m`, `3h`, `2d`);
  `session-state.ts:647` (`sessionLabel`); `app.ts:274` (`GET /v1/attention` answers
  `{attention}`); `hub.ts:969` (`Attention` has no id); `db.ts:281` (`openSyncDb`), 292-295 (a newer
  version is refused); `daemon-store.ts:8` (4 entries); `mesh-commands.ts:78` (`setupCommand`).
  `Session` has `needs`, `stateSince`, `ctxTokens`, `suspended`, `escalated` and `step`, so
  `SnapSession` can be copied from it. The daemon already reads the personal form of
  `/v1/attention` through its link (`daemon.ts:1657`), so the one hub call of a check works with the
  link's credentials. Exception: M3.
- **Plan coverage.** Plan LC-6 AC-1 to AC-7 map to AC-1 to AC-7. C-7's `DigestItem` kinds and
  fields, the `buildDigest` signature, the six send rules and `TurnOrigin` are kept. C-1 `digest`
  and `wakes` are used as RL-44 stores them. C-4's `wakes` gets the real counts; the other additions
  (`digest`, `lastTurn.origin`) are optional fields. Q6 (off by default, 15 minutes when on, 4 an
  hour, 24 a day, only with a kept standing instruction) is kept, and the re-check after S-i is
  done. Exceptions: M1, M2.
- **Cost.** The two rows of "Cost" follow plan section 9 with `w = 2`: 60k x 2.2 is about 135k cold
  and 60k x 0.3 is about 20k warm for one proposal; 60k x 2 plus output is about 126k cold and 60k x
  0.1 is 6k warm for "nothing for you". 24 wakes give about 0.5M warm and about 3.2M cold.
- **Safety (5.3, 5.5).** A digest holds only fields: `digestValue` keeps `[A-Za-z0-9._:/-]`, so no
  space, line break, control character or hide-set character reaches the aide; `lastMessage`, the
  attention `text` and every other free text are not copied into the snapshot. The envelope's first
  line is fixed text, a time and numbers (S-e). A digest is pasted only (S-g), never joined to a
  running turn. Standing instructions still need the person's `y`; a digest turn only proposes, and
  its proposals are `unprompted` with `after reading: digest`. The origin order puts `digest` below
  `person`, so a person's ask at the `Stop` of a digest turn is downgraded, which is the safe
  direction. No rule of 5.3 or 5.5 is weakened.
- **Module boundaries.** `src/core/aide-digest.ts` imports from `protocol` (and `core/fleet.ts` for
  `age`, which is allowed); the daemon reads the new store from `src/store`; the client and TUI take
  `TurnOrigin` from `src/protocol/aide.ts`. No placement breaks `.dependency-cruiser.cjs`. See N10
  for the wording.
- **Rollback.** The digest state is in a new file `aide-digest.db`, so an older daemon still opens
  `aide.db`, `aide-session.db` and RL-46's `aide-proposals.db`. The `digest` and `wakes` keys are in
  RL-44's schema already. The text columns `origin` and `source` keep a `digest` value; A1 asks the
  older readers to read them as text.
- **RL-46 points.** RL-46 (draft) has `origin: "person" | "digest" | "agent"` on `Proposal`,
  `unprompted = origin !== "person"`, a third file of its own (A6), and a hold that ends the idle
  moment (A4). It has no `TurnOrigin` export yet (A7 and step 2 cover it) and no "time of the final
  state" column (A3; see M2).
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - AC-3 expects a budget line that the contract does not give.** Two faults.
  (a) The count. With `digest: 10`, `wakes.hour: 4` and a change before each check: the first check
  takes the baseline (REQ-DG-4 step 6), the checks at +10, +20, +30 and +40 minutes deliver, the
  check at +50 is held (`held` = 1), and the check at +60 is held too, because the wakes at +10 to
  +40 are all inside the rolling 60 minutes (REQ-DG-6), so `held` = 2. The first digest after that
  (at +70 or later) carries `n=2`, not `n=1`. "The fifth check" is also unclear: with the first look
  it is the fourth delivery. (b) The field order. REQ-DG-3 writes the fields in the order `session`,
  `step`, `id`, `sub`, `for`, `n`, so the line is `- budget sub=hour n=2`; AC-3 says
  `- budget n=1 sub=hour`. As written, H4's red test can never turn green against a build that
  follows REQ-DG-3 and REQ-DG-6. Fix: state the timeline in AC-3 (first look, four deliveries, the
  held checks) and the exact line, for example `- budget sub=hour n=2`; say whether the rolling
  hour includes its lower edge (a wake exactly 60 minutes old), because the +70 check depends on it.
- **M2 - Proposal expiries can be missed by the digest and by the back-off.** RL-46 makes an open
  proposal `expired` lazily: "at the next read of `GET /local/proposals`, `GET /local/aide`,
  `aide_proposals`, a decide, or the supervisor's minute tick" (RL-46 REQ-PR-8 "Expiry"). RL-47
  REQ-DG-2 sets `closedAt` of an expired proposal to `expiresAt`, and both readers compare against a
  time that has already moved on: the `proposal-expired` item needs `closedAt` after `prev.at`
  (REQ-DG-3), and the back-off reads from `proposalCursor` (REQ-DG-8). Scenario: `expiresAt` is
  10:00:00; no TUI is open; a check at 10:00:20 reads the store, where the proposal is still `open`,
  finds nothing and moves the baseline to `at` = 10:00:20; the minute tick at 10:00:40 writes
  `expired`. Its `closedAt` (10:00:00) is before `prev.at`, so no digest ever reports it. The same
  holds for the cursor: a reject at 10:00:10 that the back-off reads at 10:00:15 moves the cursor
  past 10:00:00, so the later-written expiry never counts toward `run`, and plan LC-6 AC-5 ("after
  three unprompted proposals expire unread in a row, the next two digests are skipped") fails in a
  real daemon. AC-5 with a fake clock may pass or fail depending on which sweep runs first. Fix: the
  digest check and the back-off read run RL-46's expiry sweep first (name it in A3: "a read that
  closes due expiries first"), or `closedAt` is the time the final state was written (an RL-46
  column), and the cursor is `(closedAt, id)` so that equal times are not lost or read twice. Add
  the no-TUI case to AC-5.
- **M3 - Gate 3 reads `fleetPaused` wrongly.** REQ-DG-4 gate 3: "The fleet is paused (`fleetPaused`
  is not null, `daemon.ts:1983`)". The field is `FleetPause | null | undefined`, and the code says
  "undefined: the hub never said, an older hub; treated as not paused" (`daemon.ts:1979-1983`). With
  the rule as written, a daemon with no hub link, before its first sync reply, or against a hub that
  never sends the pause, is always "paused": no digest is ever sent, and `digest.reason` says `the
  fleet is paused`. Fix: "`fleetPaused` is set (not null and not undefined)", as the RL-24 code
  treats it; add the no-hub-link case to AC-2 or AC-6 (digests still run, attention is null).

### Minor

- **N1 - The state between "ask opened" and "turn running" is not defined.** REQ-DG-5 "Deliver"
  step 1 opens a turn and a queued ask, but the pending digest ends only at step 3 (the paste). The
  send gates run "at each tick while a digest is pending", so at the next tick (a) gate 3 sees "an
  ask is `queued`", which is the digest's own ask, and sets `waiting: your question comes first`;
  and (b) if no gate holds, nothing says that "Deliver" does not open a second turn. The same gap
  holds while a digest that started the aide waits for the binding. Fix: after step 1 the pending
  digest is "delivering"; the gates and "Deliver" do not run again until the ask is `running`,
  `expired` or `dropped`; gate 3 counts asks other than the digest's own.
- **N2 - Send gate 2 reads as "add 1 to `held` and set `lastCheckAt` at every tick".** "As REQ-DG-4
  gate 4, but the digest stays pending": gate 4 adds 1 to `held` and sets `lastCheckAt`. Read
  literally, a held send adds 1 every 15 s and keeps pushing the next check away. Fix: say that gate
  2 only sets the reason (and does not change `held` or `lastCheckAt`).
- **N3 - The `digest.reason` lifetime makes most reasons invisible.** REQ-DG-9: `reason` is absent
  "when the last tick sent or built nothing to send". A check runs once per interval and the tick
  every 15 s, so `first look taken ...` and `wake budget used: ...` are gone 15 s after their check,
  and the TUI state line (REQ-DT-2) rarely shows them. AC-9 and the "In each case" part of AC-2 must
  then catch the reason at one tick. Fix: keep the reason of the last check until the next check or
  a send (gate reasons that hold at every tick, 1 to 3 and the send gates, replace it while they
  hold).
- **N4 - A digest can start an aide that the person stopped, after 30 days.** REQ-DG-5 "Start" uses
  "no supervised launch was ever recorded in `aide.db`" and "the last supervised launch ended by the
  idle stop". RL-44 REQ-AD-17 deletes launches older than 30 days that are not bound, and the mode is
  in `aide-session.db` `launch_ext`. A person who ran `mesh aide stop` and keeps digests on (the
  checks still build a pending digest) gets an aide started by a digest 30 days later, against "A
  digest never starts an aide that the person stopped". Fix: decide on a stored fact that retention
  does not delete, for example RL-45's `supervisor.stopped_reason`, or a flag in `aide-digest.db`
  set at a supervised launch and at each stop; add the case to AC-13.
- **N5 - The stop reason is wrong during a crash back-off, and a refused start is retried every 15
  s.** (a) In `stopped` with `restartAt` set (RL-45 REQ-AS-4), REQ-DG-5 gives `the aide is stopped;
  the next question or mesh aide start starts it`, but the back-off starts it by itself. Give the
  back-off reason (or `waiting: the aide starts again at <hh:mm>`). (b) "A refused start is the
  reason; nothing else changes": the digest stays pending, so each tick calls
  `startSupervised("digest")` again, and checks 4 and 5 spawn `tmux -V` and `claude --version` every
  15 s (RL-45 caches only `preflight`, not the checks). Fix: after a refused start, the digest does
  not start the aide again before the next check.
- **N6 - The cut rule of the text is hard to read.** REQ-DG-3: "When the next line would make the
  text longer than 2000 characters with room for the last line, the daemon stops". Fix: "Lines are
  added while the text, plus the line `- more n=<k>` with the largest possible `k`, stays at most
  2000 characters; then the `- more` line is added." Also say that the `- more` line is not a C-7
  kind (AC-19 checks "every kind name of C-7").
- **N7 - AC-1's substring check needs constrained inputs.** "No substring of 8 or more characters of
  a session's `lastMessage` ... is in `text`" fails by chance when a seeded `lastMessage` holds text
  that the format itself writes (` session=`, `needs_you`, an id that is also a step). Fix: say that
  the free texts of the loop are built from characters that `digestValue` replaces (for example each
  holds a space or a character outside the kept set every 4 characters), or that the check is on the
  free text's own marker string.
- **N8 - The back-off cursor has no start value.** REQ-DG-8 reads "since its stored cursor", but
  the first value is not given. With no cursor, every proposal closed before digests were turned on
  (or before the first kept instruction) counts toward `run`. Fix: the cursor is set to the time of
  the first check that writes `aide-digest.db`. Also say whether the back-off read runs while gates 2
  or 3 hold (REQ-DG-8 says only "while digests are on").
- **N9 - A stale baseline after the kept instructions go and come back.** Gate 2 stops the checks
  when no instruction is kept, but the stored baseline stays. When the person keeps one again days
  later, the next check compares against the old baseline and sends a large digest of old changes
  (closed proposals older than 24 h are already gone from the snapshot, other kinds are not). Fix:
  gate 2 clears the baseline, so the next check takes a first look again (AC-9 then covers it).
- **N10 - "imports only `src/protocol`" is not quite true.** "Who builds what" says
  `src/core/aide-digest.ts` imports only `src/protocol`, but REQ-DG-3 uses `age` from
  `src/core/fleet.ts`. A `core`-to-`core` import is allowed by `.dependency-cruiser.cjs`, so only the
  sentence is wrong. Fix: "imports only `src/protocol` and `src/core`".
- **N11 - `TurnOrigin` moves to another file than C-7 names, and this is not a deviation.** Plan C-7
  places "Digest, turn origin, wake budget" in `src/core/aide-digest.ts`. The spec puts `TurnOrigin`
  in `src/protocol/aide.ts`, which is right (the client and `src/daemon/tools.ts` need it, and
  `protocol` cannot import `core`), but "Deviations" lists only the file, not the move. Fix: one
  line in "Deviations".
- **N12 - `SnapProposal.id` is a string; RL-46's `Proposal.id` is a number.** RL-46 shows it as
  `p<id>`. Fix: `id: number` in `SnapProposal`, and the digest field `id=p<id>` (so a proposal id
  and a question id in `id` cannot be confused).
- **N13 - The notice rule changes 5.2 without a deviation.** Plan 5.2: "notice `aide answered (T)`
  for 10 s at Stop unless the panel is open". REQ-DT-3 drops the notice for a digest turn. The
  reason is good (a digest turn is not the person's question), but it is a change to plan behaviour.
  Fix: one line in "Deviations".
- **N14 - H4 is not blind to the implementation.** "Who builds what": "H3 writes it first, with its
  test, so that H4 can write the red tests of AC-1, AC-9 and AC-10 against its exported names". Plan
  section 8 step 3 has H4 write the ACs as failing tests, blind to the implementation. The names
  `buildDigest` and `digestValue` and their types are fixed in REQ-DG-2 and REQ-DG-3; only
  `wakeLeft(wakes, times, now)` and `backoffStep(state, proposals)` lack types. Fix: give those two
  signatures (with the `state` type) in the spec, and let H4 write the red tests from the spec.
- **N15 - A1 asks an approved spec's build to change, and the older daemon is not covered.** A1
  needs RL-45's `AideTurn` schema and `mesh aide log` to read `origin` and `source` as text. RL-45
  is approved and REQ-TU-1 does not say this. Either RL-45 gets a revision (or a note in its diff
  review), or "Rollout" keeps its warning as the only cover. Also, after a rollback an RL-46 daemon
  computes "the lower of two origins" (RL-45 REQ-AS-6, and the notes turn of REQ-AS-3) on turns that
  hold `digest`; say in A1 that an unknown origin counts as the lowest, so no rollback path turns a
  `digest` turn into `person`.
- **N16 - The queue order with an agent ask behind a digest ask is not said.** RL-45 delivers asks
  "one at a time, oldest first". A digest ask at the head is pasted only; if the aide is working (a
  prompt the person typed in the pane), a later `agent` ask cannot be the `Stop` reply until the
  digest ask expires (2 minutes). Fix: say whether the queue skips a digest ask that waits for a
  paste, or accept the wait and say so.
- **N17 - The boundary of the rolling hour is not given.** REQ-DG-6 "wakes in the last 60 minutes":
  say whether a wake exactly 60 minutes old counts (see M1).

## Declared choices

Accepted: the third local file `aide-digest.db` (rollback safety, as RL-45 and RL-46); the origin
order `person` > `digest` > `agent`; `on` writing 15; the threshold of 160 000 tokens for `context`
and the definition of `duplicate`; `budget` and `notes` only with other items; "expire unread" read as
"closed `expired` with no `decided`"; paste-only delivery with the 2-minute expiry and the drop on a
person's ask; the start from a digest only at first use or after the idle stop (narrower than plan
5.1, so safer); the rolling hour and the UTC day; the separate H5 branch `feat/aide-digest-tui`
merged before H3 builds REQ-DG-9's commands.
