Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-47 spec review, round 5

Scope: `docs/specs/RL-47.md` at c0ef353 on `spec/rl47` (the revision for review r4), against the
plan `docs/plans/2026-12-16-aide.md` (C-1, C-5 and C-7 in section 4; 5.1 to 5.5; LC-6 in section 7;
the cycle in section 8; section 9), the approved RL-44, RL-45 and RL-46 (`docs/specs/RL-46.md` on
`origin/spec/rl46`, now at 1dedff9, a merge of `main`; the file is the same as at 733670b), and the
code. Since r4, `main` moved to ca903d9 (0.1.65): RL-44 is released. So this round reads the
released RL-44 code on `main` and the RL-45 build on `feat/aide-session` (19d9ad9) as well as
bc9030e. Reviewer: cold reviewer, 2026-12-17. Earlier reviews: `RL-47-spec-r1.md` (3 major, 17
minor), `RL-47-spec-r2.md` (1 major, 11 minor), `RL-47-spec-r3.md` (2 major, 5 minor) and
`RL-47-spec-r4.md` (1 major, 3 minor), all CHANGES_REQUESTED. Each r4 finding was checked again
against the text, not against the answer table.

This is round 5. The major below needs no owner decision (the fix is in this spec's own file and a
note to the RL-45 diff review), so the verdict is CHANGES_REQUESTED and not BLOCKED.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 220 files, 3608 passed, 123 skipped, 69 failed. The 69
  failures are the RL-44 red tests that e7a46e6 brought (the branch is not merged with ca903d9,
  which makes them green on `main`), as in r1 to r4. This spec changes no code.
- Code reads on `main` (ca903d9): `src/store/aide-store.ts` (70-80, 160-171, 240-300),
  `src/daemon/aide.ts` (240-300, 550-590), `src/daemon/daemon.ts` (360, 579, 2037, 2308-2312),
  `src/cli/mesh-commands.ts:81`, `src/cli/client.ts:100`, `src/cli/aide-commands.ts:195`,
  `.dependency-cruiser.cjs` (`core`, `store`, `daemon`, `tsPreCompilationDeps`). On bc9030e: the
  lines that the spec cites (350, 569, 1988, 2256, `mesh-commands.ts:78`). On `feat/aide-session`:
  `src/store/aide-store.ts:169-171`, `src/cli/client.ts` (282-292, 328-344, 352).
- Spec reads: RL-46 REQ-PR-1, REQ-PR-5, REQ-PR-8 ("Expiry", "Holds"), REQ-PR-14; RL-45 the
  `aideAsk` and `AideTurn` contract (683-692).

## Earlier findings, checked again

| r4 | State now |
|---|---|
| M1 RL-46 is approved without A3 | Closed. `proposal_seen` in `aide-digest.db` (REQ-DG-10) keeps the time at which this daemon first saw a final state. "The proposal read" (REQ-DG-8) runs RL-46's sweep, reads the store, writes a row per new final state, and deletes counted rows whose proposal is gone. The back-off reads the rows with `counted` = 0 in (`seen_at`, `id`) order and marks them in one transaction, so no proposal is counted twice or lost; the first look marks all rows; gate 2 deletes them. The match on (`id`, `created_at`) covers a deleted `aide-proposals.db`. The read is synchronous and runs only past gates 1 to 3. RL-46's columns (`created_at`, `expires_at`, `decided_at`, `state`, `unprompted`, `action`) are in REQ-PR-14 as the spec says. AC-5 and AC-16 have the new cases. See N1 and N3 for wording. |
| N1 "REQ-DG-4 gate 4" | Closed. Step 4 has its condition and is "the held check"; send gate 2, REQ-DG-6 and AC-15 cite it. No "gate 4" of REQ-DG-4 is left. |
| N2 the tick after a refused start | Closed. Send gate 4 has the refused-start case with its reason and no call; step 8 clears the mark, so the next check's continuation tries once more; a refused start writes no `stopped_reason`; AC-13 counts the calls and checks `stopped_reason`. |
| N3 small gaps | Closed: (a) A4 cites REQ-PR-8 "Holds"; (b) A7, Deviations and step 2 say RL-46 did not add `TurnOrigin`; (c) the `session.ts` lines are right. |

## What was checked and holds

- **Code facts at bc9030e.** `tick()` at `daemon.ts:2256` calls `autopilot()`; `tickMs` 15 000
  (350); `fleetPaused` is set at 1988; `setupCommand` at `mesh-commands.ts:78`. The other facts of
  r4 stand. On `main` these lines moved (N2).
- **RL-44 as released.** `readAideConfig` is a dep of the aide service (`src/daemon/aide.ts:69`,
  `daemon.ts:596`); `GET /local/aide` gives `wakes` with `usedHour: 0` and `usedDay: 0`
  (`src/daemon/aide.ts:575`), as REQ-DG-6 says; `aide.db` stores `origin` as `TEXT NOT NULL`. See M1
  for how the store reads it back.
- **RL-46.** `ProposalState` has the eight states; `open` and `confirmed` are the only states that
  are not final (`confirmed` goes back to `open` at REQ-PR-5 step 7); a decide after `expiresAt`
  gives `expired` with no `decided_at` (REQ-PR-5 step 5); a confirm sets `decided_at` before the
  executor, so `done`, `failed` and `stale` count as decided. `backoffStep` handles each as the spec
  says.
- **Plan coverage.** LC-6 AC-1 to AC-7 map to AC-1 to AC-7. C-1, C-5 and C-7 are kept as in r4.
- **Safety (5.3, 5.4, 5.5) in this release.** No change since r4: fields only, a fixed `MESH:`
  first line, paste only, a digest turn only proposes, standing instructions need `y`, the origin
  order, no start after a person's stop. The new proposal read adds no hub call and no free text
  (`action` is an enum of RL-46). The rollback path is M1.
- **Module boundaries.** `proposal_seen` is in `src/store/aide-store.ts` with no import of `src/core`;
  the daemon calls RL-46's sweep in `src/daemon/aide-proposals.ts` (same layer). No rule of
  `.dependency-cruiser.cjs` breaks.
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - The released RL-44 store reads a `digest` turn as a `person` turn, so the rollback is not
  safe as "Rollout" and A1 say.** `src/store/aide-store.ts:170` on `main` (0.1.65), `toTurn`:
  `origin: r.origin === "agent" ? "agent" : "person"`. The RL-45 build keeps it
  (`feat/aide-session`, `aide-store.ts:170`). `openTurnOf` and `turnFor` (`src/daemon/aide.ts:253`,
  `281`) use it, and `saveTurn` (`aide-store.ts:268`) writes the origin back. So after a rollback to
  `aide-proposals`, while a digest turn is open (the daemon restart leaves the supervised window, and
  RL-45 binds it again), the older daemon reads the turn as `person`. A note appended in it is stored
  as `person`, an `instruct` is `from: "person"`, and a proposal made in it gets `origin: "person"`
  and `unprompted: false`: the confirm line loses the `unprompted` mark (5.4) and the note loses its
  digest source tag (5.5). A1's "Why" says "no rollback path may turn a `digest` turn into a
  `person` turn", but A1 asks only for the reply schemas, the "lower of two origins" and RL-46's
  `unprompted`; it does not name this store read, which is released code. Also "Rollout" says an
  older `mesh aide log` and TUI "show an error" for a digest turn; with this read they show it as a
  `person` turn, with no error. A second gap of the same kind: the RL-45 build reads a note's
  `origin` and an instruction's `from` as closed enums (`feat/aide-session` `client.ts:335`, `343`:
  `z.enum(["person", "agent"])`). Notes and kept instructions are not limited to the last 10 turns,
  so after a rollback the older notes view and `mesh aide notes` fail while one note or instruction
  of origin `digest` exists, and the 10-turn advice of "Rollout" does not end it. Fix (no owner
  decision):
  (a) A1 also asks that the turn read of the store (`toTurn`) keeps an origin that is not `person`
  or `agent` as `agent` (not `person`), and that the client reads a note's `origin` and an
  instruction's `from` as text. Raise both in the note to the RL-45 diff review (the build is not
  released).
  (b) "Rollout": before the rollback, run `mesh setup --aide-digest off` and wait until no turn of
  origin `digest` is open (`mesh aide status` shows no running digest turn), so no older daemon
  reopens one. Say what an older release shows when A1 is not taken: digest turns as `person` turns
  in `mesh aide log` and the `T` panel, and an error in the notes view while a note or instruction
  of origin `digest` exists (the person forgets or rejects it, or accepts the error).
  (c) Implementation plan step 3 names the change of `toTurn` (and of the `origin` types of
  `AideTurn` and `openTurn`) to `TurnOrigin`. AC-4 then covers it (origin `digest` in `aide.db` and
  in `GET /local/aide/turns`).

### Minor

- **N1 - RL-46's retention is cited the wrong way round.** REQ-DG-8 step 4 says "RL-46 keeps at most
  its newest 200 proposals or 7 days". RL-46 REQ-PR-14 deletes a proposal at a daemon start only
  when it is older than 7 days and is not among the newest 200. So RL-46 keeps at least the newest
  200 and every proposal of the last 7 days (at 20 an hour, up to 3 360). The r4 answer table has it
  right. Fix: "RL-46 keeps the newest 200 proposals and every proposal of the last 7 days, and
  deletes only at a daemon start (REQ-PR-14), so the rows stay at most a few thousand".
- **N2 - The code baseline is old.** RL-44 is released (ca903d9, 0.1.65), but Status and "Builds
  on" say "approved" and pin bc9030e. On `main` the cited lines moved: `tickMs` at `daemon.ts:360`,
  `tick()` at 2308 (with `autopilot()` at 2312), `fleetPaused` set at 2037, `setupCommand` at
  `mesh-commands.ts:81`. The `spec/rl46` head is now 1dedff9 (RL-46.md unchanged since 733670b).
  The facts were right at the pinned commit, so this does not mislead a builder, but H3 builds on a
  later `main`. Fix: re-pin the facts to ca903d9 (or add one line that says RL-44 is released at
  0.1.65 and gives the new lines), and cite RL-44's `status()` (`src/daemon/aide.ts:575`) for the
  `wakes` zeros of REQ-DG-6.
- **N3 - One AC-5 sentence is left from the cursor design.** "A reject that the daemon sees before a
  later-seen expiry with an earlier `expiresAt` does not hide that expiry" does not say earlier than
  what. Every proposal read runs the sweep first, so an expiry whose `expiresAt` is before the read
  that sees a reject is seen in that same read. Only "earlier than the rejected proposal's
  `expiresAt`" can be set up. Fix: say that, and add the tie rule that the test can check: rows of
  one read are counted in `id` order.

## Declared choices

Accepted as in r1 to r4. Also accepted: the time of a final state is the time at which this daemon
first saw it (`seen_at`), not the time RL-46 wrote it; the rows go only when RL-46 deletes the
proposal.
