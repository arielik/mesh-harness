Author-role: reviewer
Verdict: CHANGES REQUESTED

# RL-64 spec review after the owner resume, round 2 (2026-12-21)

Round 2 is the cap round of this resume (owner decision file mesh-ai `reviews/owner/2026-12-21-parked-rows-decisions.md`,
assumption A3). Each open finding is marked BLOCKING or NON-BLOCKING.

Reviewed: `docs/specs/RL-64.md` at 3545f79 on `audit/a-vocab-2026-12-21`, against the round-1 review
`docs/specs/reviews/RL-64/spec-resume-r1.md` and the fix `docs/specs/reviews/RL-64/spec-resume-fix-r1.md`
(`git diff 98903dd 3545f79`), the owner decision D2, RL-62 plan `docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md`
(REQ-62-3, REQ-62-8, REQ-62-12, REQ-62-25), and the TUI code and tests on the branch (`src/cli/tui/render.ts`,
`layouts.ts`, `overlays.ts`, `settings.ts`, `rl62-sections.test.ts`, `t3.test.ts`).

Checks run by this reviewer:
- `git diff --stat 08fd9d2 3545f79`: only `docs/specs/RL-64.md`, `docs/specs/progress/RL-64.md` and the two review
  files changed; no code changed since the cheap check of the R2 record (08fd9d2) and of the fix (same numbers), so the
  cheap check was not run again.
- mesh-ai `node scripts/gate-record-check.mjs --root <worktree> --check-paths docs/specs/RL-64.md docs/specs/progress/RL-64.md`:
  clean, 2 records in 2 files.

## Round-1 findings
1. Part A against RL-62 REQ-62-8 (was BLOCKING): fixed for the header. REQ-NYV-2 now amends REQ-62-8 in one word; the
   counts it names match `headCounts` (`for you` excludes offers and debriefs, a fold row counts its items) and the
   wide and narrow forms match `listHeadLine` (`HEAD_WORDS_MIN` 100). The head grammar of REQ-NYV-1 matches
   `forYouHead` and the band grammar of REQ-NYV-2 matches `bandLines`. But AC-1 does not follow them (new finding 1).
2. ADR-0025 D40 citation: fixed in the Status prose and the progress resume line.
3. OQ-1, OQ-2 answered by D2: fixed. Not promoting them to global ids is accepted: mesh-harness keeps no
   `OPEN-QUESTIONS.md`, and the only other citing document is this row's own gate-advisor file.
4. R2 record line: left as recorded, accepted (a gate record is not rewritten); the new R2 carries the owner reference.
5. r2 N1 to N3: fixed (AC-12 key `failed::G1.s:-`, the no-`:` parsing sentence, the null-`who` wording). The
   null-`who` sentence now also names unsnooze; D2's "null-who items admin-only" covers both routes. Part C's contract
   is otherwise unchanged from the text D2 approved.

## Findings

1. BLOCKING — AC-1 counts the DECIDE head and the band rule without the offer, which contradicts REQ-NYV-1, REQ-NYV-2
   and RL-62's tested behaviour. REQ-NYV-1 keeps "the same count ... as the RL-62 head `FOR YOU (…)` has now; only
   `FOR YOU` changes", and the band rule keeps "the parts of the RL-62 rule, only `FOR YOU` changed". In RL-62 the
   head and band count every FOR YOU row, offers included (`forYouCount` adds every row; `rl62-sections.test.ts`
   `test_RL62_REQ_62_3...`: 2 items + 1 offer give `FOR YOU (3) · 1 offer`, 2 items + 2 offers give
   `FOR YOU (4) · 2 offers`; `t3.test.ts` `FOR YOU 5 · 1 offer · pinned`). Only the header counter excludes offers.
   AC-1's frame (3 items that are not offers and 1 offer) therefore gives `NEEDS YOU · DECIDE (4) · 1 offer` and
   `NEEDS YOU · DECIDE 4 · 1 offer · pinned` under the REQs, while AC-1 asks for `(3)` and `3`. The band rule's
   `<n>` also reuses the symbol REQ-NYV-2 just defined as the header count (offers excluded), so the REQ text reads
   both ways. A test written from AC-1 fails against a build that follows the REQs; a builder who follows AC-1 changes
   the head and band counts of REQ-62-3, which this spec says it does not amend. Same class as round-1 finding 1.
   Fix: in AC-1 write `NEEDS YOU · DECIDE (4) · 1 offer` and `NEEDS YOU · DECIDE 4 · 1 offer · pinned` (header
   unchanged: `decide (3)`, `offers (1)`); in REQ-NYV-1 and the band rule of REQ-NYV-2 name the count as "every
   Needs-you row, offers included, a fold row counting its items" and use another symbol than the header's `<n>`.

2. BLOCKING — REQ-NYV-3 and AC-2 make two of the three bell modes look the same, or drop one. `BELL_MODES` is
   `["off", "needs-you", "for-you"]` (`src/cli/tui/settings.ts` line 19): `needs-you` rings when a session needs
   you, `for-you` also on a new item. REQ-NYV-3 says the settings overlay MUST show `for-you` as `needs-you` and
   that choosing `needs-you` MUST write `for-you`; AC-2 checks it. Then the overlay shows `off`, `needs-you`,
   `needs-you`, and either the sessions-only mode cannot be chosen any more (choosing `needs-you` writes `for-you`)
   or a `tui.json` with `"bell": "needs-you"` shows the same label as one with `"for-you"`. This is a regression of
   a shipped setting, and the shown label of the sessions-only mode is a user-visible naming choice (the subject of
   this row) that the builder would have to invent. The help text of the bell row (`settings.ts` line 141, "a new
   FOR YOU item (for-you)") also needs words.
   Fix: name both shown labels and the help text in REQ-NYV-3, for example `needs-you` (value) shown as `sessions`
   and `for-you` shown as `needs-you` (matching the group heads `NEEDS YOU · SESSIONS` and Needs you of OQ-4), each
   choice writing its own stored value; AC-2 checks all three choices round-trip (`off`, `needs-you`, `for-you`
   in the file) and that no two shown labels are the same. Part E's docs follow the same labels.

3. NON-BLOCKING — AC-2's `for you` check matches `for your`. The TUI renders `mesh <v> waits for your hub`
   (`render.ts` line 950, the update notice of the list) and hub item texts such as "plan v2 waits for your approval"
   (the RL-62 fixtures) and `waits for your gate decision` (`src/core/aide-views.ts` line 441). A plain substring test
   fails on these, or pushes the builder to change unrelated text. Fix: AC-2 checks the words `for you` not followed by
   a letter (case-sensitive `FOR YOU`, `For you`, `for you` as whole words).

4. NON-BLOCKING — the session head `NEEDS YOU · SESSIONS (<n>)` of REQ-NYV-1 omits RL-62 REQ-62-25's
   `· k sub-sessions` part (`groupCount` in `render.ts` line 732). Read as "only the name changes", the builder keeps
   it; say so: `NEEDS YOU · SESSIONS` followed by the RL-62 group count (`(<n>)`, then `· <k> sub-sessions`).

5. NON-BLOCKING — after the rename the header says `decide (3)` and the head below it `DECIDE (4) · 1 offer` for
   the same frame. RL-62 had the same split (`for you (3)` against `FOR YOU (4) · 1 offer`), so it is not new, but the
   word "decide" now names an offer in one place and not in the other. Worth one sentence in the spec (the head counts
   the group's rows; the header counts each thing once) so that a reader of AC-1 sees it is meant.

## Verdict
CHANGES REQUESTED. Findings 1 and 2 are BLOCKING: AC-1 contradicts the REQs it checks, and REQ-NYV-3 breaks the bell
setting and leaves a user-visible label to the builder. Both are in Part A (spec text only); Part C, the contract the
owner approved in D2, has no finding. Findings 3 to 5 do not block. This is the cap round: under the owner decision file
(assumption A3) a BLOCKING finding parks the row again.
