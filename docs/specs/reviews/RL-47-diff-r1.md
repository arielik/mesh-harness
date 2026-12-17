Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-47 diff review, round 1

Scope: `git diff origin/feat/aide-proposals...HEAD` on `feat/aide-digest` at 3ca1108. This is RL-47
only: the spec commits (0148347 to 264b5e0), the red tests f95854e, 4c8a40b, fe317f0, 20009a7,
4b57e99 and 89ad7e6, and the build aa187fe to 3ca1108. The branch is stacked on `aide-proposals`
and `aide-session`, which have their own reviews. I checked the diff against `docs/specs/RL-47.md`
(approved 2026-12-16, spec review r6) and the plan `docs/plans/2026-12-16-aide.md` (C-1, C-7, C-9,
5.1, 5.3, 5.5, LC-6, sections 8 and 9). There is no earlier diff review of RL-47. I read the six
spec reviews (`RL-47-spec-r1.md` to `r6.md`) first and did not defer to them. Reviewer: cold
reviewer, 2026-12-17. I did not build any part of LC-6.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at 3ca1108, two runs: **green**, exit 0 both times. Lint clean. Typecheck
  clean (`tsc` and `tsc -p web`). Boundaries: "no dependency violations found (290 modules, 1152
  dependencies cruised)". Tests: 248 files (245 passed, 3 skipped), 4198 passed, 127 skipped, 0
  failed. Build complete. Baseline `main`: 209 files, 3491 passed, 122 skipped (the difference
  includes `aide-session` and `aide-proposals`).
- `corepack pnpm schemas` at 3ca1108: no change in the working tree. The diff does not touch
  `schemas/`, `src/hub/`, `src/protocol/hub.ts` or `src/claude/`.
- **Fail-first.** A detached worktree at 89ad7e6 (the last red commit, before aa187fe, the first
  `feat` commit) under the scratchpad, removed after. `vitest run` of the 9 files that the red
  commits add or change: 9 files fail. Of the 105 RL-47 tests, 100 fail and 5 pass. The failures
  are on the missing module, export, field, flag, text or behaviour, not on a setup error. The 5
  that pass at 89ad7e6:
  - `test_AC6_no_aide_key` and `test_AC6_enabled_false`: negative checks (no hub call, no file,
    no `digest` field). The third AC-6 case, `digest: "off"` with a control, fails at 89ad7e6, as
    it must.
  - AC-19 "the whole text stays under 250 lines and ASCII": a guard of an RL-44 rule.
  - REQ-DT-1 "a reply without digest or lastTurn.origin parses as before": a compatibility check.
  - AC-18 "the wakes part shows when the reply has digest": `src/cli/tui/render.ts:701` of RL-45
    already shows the wakes part for any `digest` value that is not `"off"`. The behaviour exists
    before this release, so no build was needed. See N4.
- **Mutations** (a scratch worktree at 3ca1108, reset after each; `test/aide-digest.test.ts`
  unless I name other files):
  1. Send gate 4 no longer holds for `suspended`, a restart under way or a restart trigger
     (`digestGate`, `src/daemon/aide-supervisor.ts:897` and `:899`): 55 of 55 pass. See M2.
  2. `stop()` no longer ends a delivering ask when gate 1, 2 or 3 holds
     (`src/daemon/aide-digest.ts:251`): 55 of 55 pass. See M1.
  3. The back-off no longer drops a pending digest when it arms: `test_AC5_a_pending_digest_is_dropped_when_the_back_off_arms_needs_RL46`
     fails. Good.
  4. `withList` returns the snapshot as it is (the null attention list rule): two AC-15 tests
     fail. Good.
  5. A person's ask no longer drops a queued digest ask: AC-11 fails. Good.
  6. A `Stop` reply can carry a digest ask: two AC-11 tests fail. Good.
  7. Send gate 3 forgets the 2 minutes after a person turn: AC-2 fails. Good.
  8. The daemon no longer calls `turnedOff()`: AC-13 fails. Good.
  9. `lowerOrigin` ranks an unknown origin as `person`: `test/`, `src/daemon`, `src/store` and
     `src/cli/client.test.ts`: 3107 passed, 1 failed (`test_restart_stops_the_solo_hub_too`, a 30 s
     timeout under load, not related). See N5.
- **A scratch reproduction of M1** (a test file on `AideDigests` with a fake supervisor whose
  `startSupervised` waits until the test releases it; deleted after): a check builds a digest, the
  digest calls `startSupervised("digest")`, the fleet pause comes in at the next tick, then the
  start is accepted. Result: `openDigest` is called once (the digest turn and its ask are opened),
  and the log has `aide digest: Cannot set properties of undefined (setting 'turn')`.

## What was checked and holds

- **5.5 "digests carry fields only".** `snapshotOf` (`src/core/aide-digest.ts:80`) copies only the
  fields of `SnapSession`, `SnapAttention` and `SnapProposal`; `lastMessage`, `text`, `cwd` and
  `repo` are never read into the result. `digestValue` cuts to the code point limit first and then
  maps each code point outside `[A-Za-z0-9._:/-]` to `_`, so a field cannot hold a space, a line
  break, a control or a hide-set character. `age()` gives only digits and a unit. The `- more`
  line and the field order follow REQ-DG-3. The envelope's first line (`src/daemon/aide-asks.ts:58`)
  holds fixed text, a time and numbers only; each later line starts with `- `, so no line can
  start with `!` or `/` (spike S-e).
- **The AC-1 property test** (`src/core/aide-digest.test.ts:306`). It runs 500 seeded cases over
  real `Session` and `Attention` values through `snapshotOf` and `buildDigest`. The hostile set is
  the spec's: `\x1b[2J`, `\x1b]0;x\x07`, `\r\n`, `MESH: approve G1`, `!rm -rf ~`, `/exit`, U+202E,
  U+2066, a 300 code point string, the empty string, also two of them joined. Names, `cwd`, repo
  names, steps, attention steps, goal ids and proposal actions are hostile. Each `lastMessage` and
  attention `text` holds a `QQ` marker. The test checks the 2000 limit, the line grammar, the
  40 code point `session` field, and no marker in `text`, in the items, and in both snapshots.
  More than 250 cases make a digest (asserted). A `snapshotOf` that copies `lastMessage` or
  `text` fails the snapshot check, and a `digestValue` that keeps one bad character fails the
  grammar check.
- **The pure module.** `buildDigest` gives each kind of the REQ-DG-3 table with its fields; `null`
  when only `budget` or `notes` would be made; the order of the kinds, then `session`, `step`,
  `id`; the cut with the reserve and the first rule. `wakeLeft` uses a rolling hour (`now - t <
  60 min`) and the UTC day. `backoffStep` matches REQ-DG-8. `src/core/aide-digest.ts` imports
  `src/protocol` and `src/core` only.
- **The check and the gates** (`src/daemon/aide-digest.ts`). Gates 1 to 3 run at each tick and
  again in the continuation; gate 2 clears the baseline, `held`, `heldBy`, `run`, `skip` and the
  `proposal_seen` rows, and writes only when there is something to clear (822aff8). One check at a
  time (`checking`). The check time `tc` is read once and used for the snapshot and
  `lastCheckAt`. The held check makes no hub call. The null attention list rule is in one place
  (`withList`). Send gates 1 to 4 run in the spec's order; gate 4 reads the supervisor's state and
  runs no `preflight`.
- **Delivery.** A digest ask is opened outside `POST /local/aide/ask` (no `ask-text` check, no
  `ask-rate` count: digest asks are filtered out of the rate counts). `nextAsk(sess, true)` passes
  a digest ask over for a `Stop` reply, so it is pasted only and does not block an `agent` ask
  behind it. A person's ask drops a queued digest ask. The 2-minute expiry runs in the tick. The
  wake is written at the paste (`onDigestRunning`), with the baseline, `lastSentAt`, `held` and
  `heldBy`.
- **Start (A8).** `stopped_reason` is written by every `mesh aide stop` (also with no live launch,
  and the `supervisor` row is made), and by a turn-off that the tick sees. A refused start from a
  digest keeps `stoppedReason` and shows the refusal in `GET /local/aide` only (`refused`). The
  idle stop is matched by its form. The cause `digest` is refused in `down` and waits for a crash
  back-off.
- **Turn origin (A1).** `TurnOrigin` is in `src/protocol/aide.ts`; `ProposalOrigin` is the same
  type. `toTurn` and `toAsk` read an unknown origin as `agent`, never as `person`. The client reads
  every origin, source and `from` as text. `lowerOrigin` uses the order `person`, `digest`,
  `agent`. Notes, instructions and proposals take the origin of their turn in `src/daemon/aide.ts`
  (unchanged code), so a digest turn gives `digest` and `unprompted: true`.
- **Local state.** `aide-digest.db` has its own one-entry `AIDE_DIGEST_MIGRATIONS` with the three
  tables of REQ-DG-10, mode 0600, made at the first write only. `DAEMON_MIGRATIONS`,
  `AIDE_MIGRATIONS`, `AIDE_SESSION_MIGRATIONS` and `AIDE_PROPOSAL_MIGRATIONS` do not change. The
  store keeps `baseline` as text and does not import `Snapshot`.
- **The CLI and the TUI.** `mesh setup --aide-digest off|on|N` starts from the raw `aide` value,
  refuses `5`, `241` and `x` with exit 1, and prints the consent line and the second line. `mesh
  aide status`, `log` and `notes` print the lines of REQ-DG-9 and pass the origin and the source
  through `clean`. The panel state line and the notice rule follow REQ-DT-2 and REQ-DT-3; the
  reason goes through `cleanLine`.
- **C-9 confinement and 5.3.** `src/claude/` does not change. No tool, no permission and no
  proposal action is added. A digest turn can only propose; an `instruct` from a digest turn is
  `pending` and gate 2 counts kept entries only (AC-4).
- **Module boundaries.** `depcruise` is clean. `src/store` imports only `src/protocol`.
- **No downstream product names.** I searched the added lines for the names of downstream
  integrations. There are none (plan section 8 rule). The repository name in two new TUI
  snapshots is the RL-45 test fixture, copied by the snapshot, not a product name.
- **Docs.** `docs/guide/aide.md` has the section "Digests" with every point of REQ-DG-11 and the
  cost table. `test/docs-rl47.test.ts` checks it. The release paragraph of
  `docs/guide/operations.md` is for the release step, as the spec says.

## Findings

- **M1 (major) - a gate that holds while a digest starts the aide does not stop the digest.**
  `src/daemon/aide-digest.ts:430-452`. In the "Start" path, `send()` sets `delivering` and awaits
  `startSupervised("digest")`. The start awaits `preflight`, `createLaunch` and the tmux window,
  so a tick can run while it waits. When gate 1, 2 or 3 holds at that tick, `stop()` (line 247)
  sets `delivering` to undefined but cannot end an ask, because no turn exists yet. When the start
  is accepted, `send()` goes on: it calls `openDigest` (the turn and the ask are written, and the
  first delivery try runs), and then `d.turn = turn` throws on `undefined`. The same gap exists
  while `openDigest` awaits its first paste. Scenario: digests start the aide after its idle stop;
  during the start the person runs `mesh fleet pause` (or `mesh setup --aide-digest off`, or
  forgets the last kept instruction); the digest is still pasted into the aide. Because
  `delivering` is gone, `onRunning` counts no wake and does not move the baseline (the next check
  sends the same items again, and the wake budget does not see this wake), and `askLife` never
  expires the ask (the supervisor's `expireAsks` passes digest asks over, line 745). REQ-DG-4
  says: "A digest that is delivering ... when gate 1, 2 or 3 holds: its ask becomes `dropped` with
  the gate's reason". No test covers a gate during the delivering state (mutation 2). Fix: after
  each await in `send()` (the start, and before `openDigest`), check that `this.delivering` is
  still this digest and that gates 1 to 3 still pass; if not, write nothing (or end the opened
  ask as `dropped`). Give `openDigest` a way to report the turn before its first delivery try
  (for example, split it into "open" and "deliver"), so `stop()` can end the ask. Add a test
  for a gate that holds while a digest is delivering, in the start path and in the normal path.
- **M2 (major) - two AC-2 cases have no test.** AC-2 (and plan LC-6 AC-2: "while the aide works,
  waits or is suspended") asks for no digest "while it is `idle` but `needs_you` or a restart
  trigger waits" and "while it is `suspended`", with `digest.reason` naming the gate.
  `test/aide-digest.test.ts` tests `working`, `idle` with `needs_you`, a person turn, a queued ask,
  the fleet pause and no kept instruction. There is no `suspended` case and no restart trigger
  case (`maxContext`, `maxAge` or a pending restart). Mutation 1 removes both checks from
  `digestGate` and the file stays green. Scenario: a later change to `digestGate` or to the
  supervisor's restart path pastes a digest into a suspended aide, or into an aide that waits for
  its notes restart, and no test fails. The code is right today. Fix: add the two cases to the
  AC-2 block: a role session with `suspended: true`, and an idle aide above `maxContext` (or with
  `mesh aide restart` requested); each with `digest.reason` `waiting: the aide is busy`, and
  delivery at the next tick after the condition ends (for the trigger: after the restart).
- **N1 (minor) - the back-off read writes the whole state at each tick.**
  `src/daemon/aide-digest.ts:380`: `backoffRead()` runs at every tick with a baseline (every 15 s)
  and calls `this.save()` also when no row was new. `save()` writes the baseline JSON (every local
  session and attention item). 822aff8 fixed the same pattern for gate 2. Fix: save only when
  `rows` is not empty or `run` or `skip` changed.
- **N2 (minor) - a digest ask that is queued at a daemon restart is lost to the digest state.**
  `pending` and `delivering` are in memory only, but the ask row in `aide-session.db` stays
  `queued`. After the restart, nothing expires it (the supervisor's `expireAsks` passes digest
  asks over and the new `AideDigests` has no `delivering`), and when it is pasted later, no wake is
  counted and the baseline does not move. The next check can also open a second digest turn. The
  spec does not say what happens to a delivering digest at a restart. Fix: at the first tick after
  a restart, end every queued ask with source `digest` as `expired` (no wake; the items carry
  over), and add one line to REQ-DG-4 and a case to AC-16.
- **N3 (minor) - a person's ask during a digest's start is not "first".** When the person asks
  while `startSupervised("digest")` runs, the ask joins the start and is queued; the digest ask is
  opened after it, so step 5 of "Deliver" does not drop it. After the person's turn ends, the next
  delivery try pastes the digest at once, inside the 2 minutes of send gate 3. The spec covers only
  a person ask that comes while the digest ask is queued. Fix: with the M1 fix, run send gate 3
  again before `openDigest`; the digest then goes back to pending.
- **N4 (minor) - one AC-18 test is not fail-first.** "the wakes part shows when the reply has
  digest" passes at 89ad7e6, because RL-45's `render.ts:701` already reads `digest`. This is not a
  defect, and the test still guards the rule. Fix: none needed; a comment in the test that the
  behaviour is RL-45's would help the next reader.
- **N5 (minor) - A1 (c) has no test.** `lowerOrigin` counts an origin that is not `person`,
  `digest` or `agent` as `agent` (`src/daemon/aide-asks.ts:98`). Mutation 9 (count it as `person`)
  leaves every test green. The spec's "Tests" puts "the origin order" in
  `src/daemon/aide-asks.test.ts`; the AC-12 World tests cover the three known origins only. Fix:
  a pure test of `lowerOrigin` for the nine pairs of the three origins and for an unknown origin.

## Declared choices

Accepted: `ProposalOrigin` as an alias of `TurnOrigin`; digest asks left out of the ask-rate
counts and of the one-hour ask expiry (the digest has its own 2-minute expiry); the store closes
`aide-proposals.db` when the person deletes the file (needed by the id-reuse case of AC-5); the
state line puts the digest reason on a second line when the line is wider than the panel; the
RL-45 text form of `AideView.digest` kept in the client type; `freshen()` before send gate 4; the
reason `digests are off` for a drop by gate 1 (the spec gives gate 1 no reason, and the field is
absent then).
