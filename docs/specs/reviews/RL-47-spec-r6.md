Author-role: reviewer

Verdict: APPROVED

# RL-47 spec review, round 6

Scope: `docs/specs/RL-47.md` at 01ae5f9 on `spec/rl47` (the revision for review r5), against the
plan `docs/plans/2026-12-16-aide.md` (C-1, C-5 and C-7 in section 4; 5.1 to 5.5; LC-6 in section 7;
the cycle in section 8; section 9), the approved RL-44, RL-45 and RL-46 (`docs/specs/RL-46.md` on
`origin/spec/rl46`, now at d6c531f; the file is the same as at 733670b), and the code: `main` at
793c774 (code as released in 0.1.65, ca903d9) and the RL-45 build on `feat/aide-session` (19d9ad9).
Reviewer: cold reviewer, 2026-12-17. Earlier reviews: `RL-47-spec-r1.md` (3 major, 17 minor),
`RL-47-spec-r2.md` (1 major, 11 minor), `RL-47-spec-r3.md` (2 major, 5 minor), `RL-47-spec-r4.md`
(1 major, 3 minor) and `RL-47-spec-r5.md` (1 major, 3 minor), all CHANGES_REQUESTED. Each r5
finding was checked again against the text and the code, not against the answer table. The r4
closures were read again for regressions from the r5 repair.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 220 files, 3608 passed, 123 skipped, 69 failed. The 69
  failures are the RL-44 red tests that e7a46e6 brought (`test/aide-daemon.test.ts` and four other
  RL-44 files); the branch is not merged with ca903d9, which makes them green on `main`. Same as r1
  to r5. This spec changes no code.
- Code reads on `main`: `src/store/aide-store.ts` (169-171 `toTurn`, 267-269 `saveTurn`, 304-365
  notes and instructions), `src/daemon/daemon.ts` (360, 751, 2032-2037, 2308-2312, 2327),
  `src/cli/mesh-commands.ts:81`, `src/hub/app.ts:268`, `src/daemon/aide.ts:575`,
  `.dependency-cruiser.cjs` (`store: ["protocol"]`, `daemon`, `core`). On `feat/aide-session`:
  `src/store/aide-store.ts:170`, `src/cli/client.ts` (285, 321, 335, 343, 352),
  `src/cli/aide-commands.ts` (18-19, 122-135, 171-200).
- Spec reads: RL-45 REQ-AS-9 (`turn?` and `lastTurn?` of `GET /local/aide`, RL-45.md 496-498);
  RL-46.md on `origin/spec/rl46` against 733670b (no diff).

## Earlier findings, checked again

| r5 | State now |
|---|---|
| M1 the released store reads a `digest` turn as a `person` turn | Closed. A1 now has three parts. (a) names every closed enum of the RL-45 client that an origin of `digest` breaks; the lines are right (`client.ts:285` `AideTurn.origin`, `335` `AideInstruction.from`, `343` the note's `origin`, `352` `AideAskReply.origin`). (b) names `toTurn` (`aide-store.ts:170`, released, kept by the RL-45 build) and `saveTurn` (`268`), as the code is. (c) keeps the origin order and `unprompted`. "Rollout" now says what an older release does with and without A1, and gives the steps before a rollback. Step 2 works: `lastTurn` is the newest turn that is not `queued` (RL-45 REQ-AS-9), so a `running` digest turn shows there, and this release adds `lastTurn.origin` (REQ-DG-9); the check runs on this release, before the rollback. Step 3 uses commands that exist (`mesh aide notes --reject <id>`, `aide-commands.ts:19`, `198`), and the note limit is the byte limit of `addNote` (`aide-store.ts:314-324`). Implementation plan step 3 changes `toTurn`, `AideTurn.origin` and `openTurn`; the store imports `TurnOrigin` from `src/protocol`, which `store: ["protocol"]` allows. AC-4 checks the store read, `saveTurn`, a reopened turn, an unknown origin (`bot` reads as `agent`) and the notes read through `DaemonClient`. See N1 for one read that no AC covers. |
| N1 RL-46's retention cited the wrong way round | Closed. REQ-DG-8 step 4 now says what REQ-PR-14 says, with the bound of 3 360 rows. |
| N2 the code baseline is old | Closed. Every re-pinned line was checked on `main` and is right: `tickMs` at `daemon.ts:360`, the timer at 751, `fleetPaused` at 2032-2037, `tick()` at 2308, `autopilot()` called at 2312 and defined at 2327, `setupCommand` at `mesh-commands.ts:81`, `/v1/attention` at `app.ts:268`, `wakes` zeros at `aide.ts:575`. See N2 for the `spec/rl46` head. |
| N3 one AC-5 sentence left from the cursor design | Closed. AC-5 says "an earlier read", compares the two `expiresAt` values, and gives the tie rule (rows of one read are counted in `id` order) with a case that a test can check (expiry then reject in one read gives 0). This agrees with REQ-DG-8 ("in (`seen_at`, `id`) order"). |

## What was checked and holds

- **No regression from the r5 repair.** The r4 closures (`proposal_seen`, the proposal read, the
  first look, the refused start, the held check of step 4) are unchanged in the text. The new
  "Rollout" text and A1 do not change a gate, a send rule or a contract of C-1, C-5 or C-7.
- **Plan coverage.** LC-6 AC-1 to AC-7 map to AC-1 to AC-7. C-1 `digest` and `wakes`, C-5's
  `origin` and `unprompted`, C-7's kinds, fields, signature, send rules and `TurnOrigin` are kept.
- **Safety (5.3, 5.4, 5.5).** Fields only; a fixed `MESH:` first line; paste only; a digest turn only
  proposes, marked `unprompted` and `after reading: digest`; standing instructions still need `y`;
  the origin order `person` > `digest` > `agent`; no start after a person's stop. The r5 repair makes
  the rollback path stronger: with A1 a `digest` turn reads as `agent`, never as `person`; without
  A1 the "Rollout" steps close the open digest turn before the rollback. No rule of 5.3 or 5.5 is
  weakened.
- **Module boundaries.** `src/core/aide-digest.ts` imports `src/protocol` only; the store keeps the
  baseline as text and imports `src/protocol` only; `TurnOrigin` is in `src/protocol/aide.ts`; the
  daemon calls RL-46's sweep in `src/daemon/aide-proposals.ts`. No rule of `.dependency-cruiser.cjs`
  breaks.
- **Cost.** Unchanged and right (plan section 9).
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

None.

### Minor

- **N1 - No AC reads an `AideAskReply` of origin `digest`.** REQ-DT-1 now reads the `origin` of
  `AideAskReply` as text, because "a person's ask delivered at the `Stop` of a digest turn can get
  origin `digest`". AC-12 checks the origin of that turn in the daemon, and AC-4 checks the notes
  read through `DaemonClient`, but no AC sends a person's ask through `DaemonClient.aideAsk` while
  a digest turn runs and checks that the reply parses with `origin: "digest"`. Today
  (`feat/aide-session` `client.ts:352`) that reply fails, so `mesh aide ask` and the TUI ask line
  would show an error. Fix (in the build, no spec round needed): add this case to AC-12 or AC-18,
  for example "`DaemonClient.aideAsk` on a person's ask queued behind a running digest turn returns
  `origin: "digest"` with no error".
- **N2 - The `spec/rl46` head in "Builds on" is a moving point.** "Builds on" says `spec/rl46` is
  "at 1b0692c on 2026-12-17"; it is now at d6c531f (more RL-46 red tests). `RL-46.md` is the same as
  at 733670b, so no fact changes. Fix (optional): cite only "`RL-46.md` unchanged since 733670b", as
  the paragraph after the A table does.

## Declared choices

Accepted as in r1 to r5. Also accepted: the "Rollout" steps are the cover for a rollback when
neither RL-45 nor RL-46 takes A1; a note of origin `digest` stays until newer notes push it out,
and the person accepts the notes-view error or does not roll back.
