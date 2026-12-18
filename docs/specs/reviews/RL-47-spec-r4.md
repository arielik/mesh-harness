Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-47 spec review, round 4

Scope: `docs/specs/RL-47.md` at 687a281 on `spec/rl47` (the revision for review r3), against the
plan `docs/plans/2026-12-16-aide.md` (C-1, C-5 and C-7 in section 4; 5.1, 5.2, 5.3, 5.4 and 5.5;
LC-6 in section 7; the cycle, the agents and the branch table in section 8; section 9), the approved
RL-44 and RL-45 (`docs/specs/RL-44.md`, `docs/specs/RL-45.md`), RL-46 (`docs/specs/RL-46.md` at
733670b on `spec/rl46`: approved in its review r4, c08931b), and the code at `05ccd64` (`main`,
0.1.64; no code change since `bc9030e`). Reviewer: cold reviewer, 2026-12-16. Earlier reviews:
`RL-47-spec-r1.md` (3 major, 17 minor), `RL-47-spec-r2.md` (1 major, 11 minor) and
`RL-47-spec-r3.md` (2 major, 5 minor), all CHANGES_REQUESTED. Each r3 finding was checked again
against the text, not against the answer table.

This is round 4. Plan section 8 step 2 says "at most three rounds, then the owner"; this round runs
as RL-43's did. The major below needs no owner decision (the fix is in this spec's own file), so
the verdict is CHANGES_REQUESTED and not BLOCKED.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 220 files, 3608 passed, 123 skipped, 69 failed. The 69
  failures are the RL-44 red tests that e7a46e6 brought (`test/aide-daemon.test.ts`,
  `test/docs-rl44.test.ts` and the three other RL-44 files), as in r1 to r3. This spec changes no
  code.
- Code reads: `src/daemon/daemon.ts` (350, 725, 1979-1983, 2256), `src/protocol/session.ts`
  (130-150), `src/protocol/hub.ts:969`, `src/hub/app.ts:274`, `src/store/db.ts:281`,
  `src/store/daemon-store.ts:8`, `src/cli/mesh-commands.ts:78`, `src/daemon/delivery.ts:17`,
  `src/core/fleet.ts:6`, `src/core/session-state.ts:647`, `.dependency-cruiser.cjs` (`core`,
  `store`, `tsPreCompilationDeps`). Spec reads: RL-45 REQ-AS-3 "Restart" and "Stop", REQ-AS-6
  (a paste makes the turn `running`), REQ-AS-14; RL-46 at 733670b: Status, REQ-PR-1, REQ-PR-5,
  REQ-PR-8 "Expiry" and "Holds", REQ-PR-14; plan C-5.

## Earlier findings, checked again

| r3 | State now |
|---|---|
| M1 "the tick of its check" undefined | Closed. "The check time" fixes `tc` at step 4 for the snapshot's `at`, `lastCheckAt` and the first-look cursor. "The continuation" runs gates 1 to 3, steps 6 to 8, then the send gates and "Deliver" with no wait. RL-45 REQ-AS-6 makes the turn `running` at the paste, and the wake has the paste time. So with the World hub and a fake clock the wake time is `tc`. The AC-3 timeline holds: four wakes at +10 to +40; +50 and +60 held; at +70 the +10 wake is exactly 60 minutes old, `usedHour` is 3, and the line is `- budget sub=hour n=2`. |
| M2 AC-2 claims a delivery that gates 2 and 3 forbid | Closed. AC-2 splits the send gates, gate 2 (first look, AC-9) and gate 3 (dropped, built again at the next due check). This agrees with REQ-DG-4. |
| N1 null attention list in a delivered digest | Closed. One rule ("The null attention list") for every place where a snapshot becomes the baseline; AC-15 has the case. The first-look exception is consistent with "both lists not null". |
| N2 the store cannot import `Snapshot` | Closed. `baseline` is JSON text in the store; the daemon parses it. |
| N3 A3 open in RL-46 | The procedure is in the text, but its condition has now happened: new M1. |
| N4 the idle stop matched by a config value | Closed. The match is on the form. RL-45's other stop reasons were checked (`the aide was stopped after it lost its binding; ...`, `killed by you (mesh kill)`, the trust and "No" reasons, `ended at <hh:mm> ...`): none starts with `stopped after ` and ends with ` unused`. |
| N5 small gaps | Closed: (a) "past gate 1"; (b) absent is `false`; (c) `suspended` has no `forMs`; (d) no back-off read while a check runs, and AC-15 has it. |

## What was checked and holds

- **Code facts.** `tick()` at `daemon.ts:2256` is synchronous; `tickMs` 15 000 (350, timer at 725);
  `fleetPaused` is `FleetPause | null | undefined` (1979-1983); `Attention` at `hub.ts:969`; `GET
  /v1/attention` answers `{attention}` (`app.ts:274`); `openSyncDb` at `db.ts:281`;
  `DAEMON_MIGRATIONS` at `daemon-store.ts:8`; `setupCommand` at `mesh-commands.ts:78`;
  `planDelivery` at `delivery.ts:17`; `age` at `fleet.ts:6`; `sessionLabel` at
  `session-state.ts:647`; `Session.suspended` and `Session.escalated` are optional booleans (see N3
  for the line order).
- **Plan coverage.** LC-6 AC-1 to AC-7 map to AC-1 to AC-7. C-1 `digest` and `wakes`, C-7's kinds,
  fields, signature, send rules and `TurnOrigin` are kept; Q6 is kept with the S-i re-check.
- **Safety (5.3, 5.4, 5.5).** No change since r3: fields only (`snapshotOf` plus `digestValue`,
  tested by AC-1 with markers); a fixed `MESH:` first line; paste only; a digest turn only proposes,
  marked `unprompted` and `after reading: digest`; standing instructions still need `y`; the origin
  order downgrades a person's ask at a digest `Stop`; a digest never starts an aide after a person's
  stop. The continuation does not weaken a gate: it runs gates 1 to 3 again before steps 6 to 8 and
  then the same send gates. No rule of 5.3 or 5.5 is weakened.
- **Module boundaries.** `src/core/aide-digest.ts` imports `src/protocol` and `src/core`
  (`core: ["protocol"]`); the store keeps the baseline as text and imports only `src/protocol`;
  `TurnOrigin` in `src/protocol/aide.ts`. No rule of `.dependency-cruiser.cjs` breaks.
- **Cost.** Unchanged and right (plan section 9, 1-hour column, `w = 2`).
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - RL-46 is approved without A3, so the proposal read and the back-off of this spec cannot be
  built as written.** RL-46 was approved in its review r4 (c08931b, `spec/rl46` at 733670b). Its
  `proposal` table (REQ-PR-14) still has `created_at`, `expires_at` and `decided_at`, and no write
  time of a final state. Its expiry (REQ-PR-8 "Expiry") is written at the next read, a decide or the
  minute tick, and no time of that write is kept. Plan C-5 has no such time either. But this spec
  needs it in three places: `SnapProposal.closedAt` "the time at which the store wrote the final
  state (A3)" and "closed in the last 24 h" (REQ-DG-2); the half-open window `proposalCursor <= t <
  now` on that time (REQ-DG-8); and `ClosedProposal.closedAt` of `backoffStep`. AC-5 ("a reject
  that the back-off reads before a later-written expiry with an earlier `expiresAt` does not hide
  that expiry") cannot pass against the approved RL-46 store. The spec still says "A3 is still open
  in RL-46 (draft at 838b373 ...)", which is now wrong. Its own clause ("If RL-46 is approved ...
  with another answer ..., this spec is revised before H3 builds") now applies. If this spec is
  approved as it is, H4 writes red tests from approval against a contract that must change, and H3
  stops for the owner. That stop is not necessary, because this spec can keep the time in its own
  file. Fix (no owner decision, no change to RL-46's file, A6 kept):
  (a) Add a table to `AIDE_DIGEST_MIGRATIONS`. This file is not yet released, so the list stays
  one entry: `proposal_seen (id INTEGER PRIMARY KEY /* RL-46 proposal id */, state TEXT NOT NULL,
  seen_at INTEGER NOT NULL)`.
  (b) At each back-off read (REQ-DG-8), the daemon runs RL-46's expiry sweep (the function of
  `src/daemon/aide-proposals.ts` that REQ-PR-8's reads run), reads the proposals of the RL-46 store,
  and writes a `proposal_seen` row, `seen_at` = now, for each proposal in a final state that has no
  row. `closedAt` is `seen_at`. The back-off reads the new rows in (`seen_at`, `id`) order. This
  replaces the cursor: a row is new once, so no proposal is read twice or lost. At the first look,
  rows are written for every proposal already closed, and they do not count. `decided` is
  `decided_at` not null.
  (c) "Closed in the last 24 h" in REQ-DG-2 uses `seen_at` (or `decided_at ?? expires_at`; say
  which).
  (d) Retention: a `proposal_seen` row goes when RL-46 deletes its proposal, or after 8 days.
  (e) Update A3 (now: "the daemon can run the sweep and read the proposals with `decided_at`", which
  RL-46 gives), the paragraph about 838b373, and the H3 stop clause. Keep AC-5's case: with
  `seen_at`, the reject and the expiry are read in the order in which the daemon saw them.

### Minor

- **N1 - "REQ-DG-4 gate 4" does not exist.** REQ-DG-4 has gates 1 to 3 and steps 4 to 8. REQ-DG-5
  send gate 2 says "reason as REQ-DG-4 gate 4" and "only a check (REQ-DG-4 gate 4) adds to `held`".
  REQ-DG-6 says "A held check (REQ-DG-4 gate 4)". AC-15 says "gates 1 to 4 make none", where "gate
  4" can also be read as send gate 4. Also step 4 has no condition word: "Read the clock ... The
  budget ... has no wake left: `held` gains 1 ...". Fix: "step 4"; write step 4 as "When the
  budget at `tc` has no wake left: ...; the check ends here (no hub call)"; AC-15: "gates 1 to 3,
  the held check of step 4 and the send gates make none".
- **N2 - What a tick does after a refused start is not written.** "Start" step 3 says "The digest
  does not call `startSupervised` again before the next check". But after the refusal the digest is
  pending again. At the next tick the send gates run, gate 4 finds `stopped` with no `restartAt`,
  and "Start" step 2 calls `startSupervised`. REQ-DG-9 lists "a refused start" as a gate that holds
  at each tick, but REQ-DG-5 does not define that gate. Fix: in gate 4, "`stopped` with no
  `restartAt` and a refused start since the last check: reason `the aide did not start: <error>`;
  no call". Also say that a refused digest start writes no `supervisor.stopped_reason`. RL-45
  REQ-AS-3 "Restart" step 4 gives the state `stopped` with the refusal as its reason. If a build
  stores that text in `stopped_reason`, the next check finds neither null nor the idle stop. The
  digest then never tries again, and AC-13 cannot pass.
- **N3 - Small gaps.** (a) A4 is now answered by RL-46 REQ-PR-8 "Holds" (a live hold means "a
  confirm line is open"); say so beside A3. (b) RL-46 REQ-PR-1 gives `Proposal.origin` as an inline
  union and has no `TurnOrigin` (A7 not taken); Implementation plan step 2 covers it, so say "RL-46
  did not add it" in place of "if RL-46 has not". (c) REQ-DG-2 cites "`Session.escalated` and
  `Session.suspended` ... `session.ts:135`, `149`": line 135 is `suspended` and line 149 is
  `escalated`. Swap the names or the lines.

## Declared choices

Accepted as in r1 to r3. Also accepted: one continuation per check that delivers at once; the check
time `tc` for the snapshot and `lastCheckAt`, and the paste time for the wake; the match of the idle
stop by its form.
