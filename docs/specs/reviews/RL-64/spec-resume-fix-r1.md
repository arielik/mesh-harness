Author-role: builder

# RL-64 spec fix after the resume review, round 1 (2026-12-21)

Answers `docs/specs/reviews/RL-64/spec-resume-r1.md` (CHANGES REQUESTED, finding 1 BLOCKING). Changed files:
`docs/specs/RL-64.md`, `docs/specs/progress/RL-64.md`. Part C's contract (owner decision D2) is unchanged; only its
wording changed where finding 5 asked.

## Findings
1. BLOCKING, fixed. Part A now amends RL-62 REQ-62-8 instead of replacing it:
   - REQ-NYV-2: the header counter `for you` becomes `decide`, nothing else of REQ-62-8 changes:
     `needs you (<s>) · decide (<n>) · offers (<m>) · debriefs (<d>)` from 100 columns, `! <s> · decide <n> · offers <m> ·
     debriefs <d>` under 100; each count as REQ-62-8 (offers and debriefs not in `<n>`); no `for you` at any width.
     The band rule is stated in full: `NEEDS YOU · DECIDE <n>[ (<k> older)][ · <m> offer|offers] · pinned`, and
     `NEEDS YOU · nothing waits on you` with no row.
   - REQ-NYV-1: the group head is `NEEDS YOU · DECIDE (<n>[, <k> older])[ · <m> offer|offers][ · <s> snoozed]`, the parts
     of the RL-62 head `FOR YOU (…)` (REQ-62-3), only the name changed.
   - AC-1: 2 `needs_you` sessions, 3 items and 1 offer: heads `NEEDS YOU · DECIDE (3) · 1 offer` and
     `NEEDS YOU · SESSIONS (2)`; header `needs you (2) · decide (3) · offers (1) · debriefs (0)` at 120 columns and
     `! 2 · decide 3 · offers 1 · debriefs 0` at 96, no `for you` at either; band `NEEDS YOU · DECIDE 3 · 1 offer · pinned`.
   - `## Problem` item 1 quotes the post-RL-62 header and band rule.
   - REQ-NYV-3 also names the `?` overlay's `for you age` (now `Needs-you age`); AC-2 checks lower-case `for you` too.
2. NON-BLOCKING, fixed. The Status prose and the progress resume line cite mesh-ai ADR-0025 D40 (the B-400
   amendment; D39 in the owner decision, renumbered at the merge with B-405, mesh-ai 11b66312).
3. NON-BLOCKING, fixed. OQ-1 and OQ-2 each carry "Answered 2026-12-21 by the owner, D2 of mesh-ai
   `reviews/owner/2026-12-21-parked-rows-decisions.md`: kept as written" (OQ-2 keeps its later-row alternative).
   Not promoted to global ids: mesh-harness keeps no `OPEN-QUESTIONS.md` register, and the only other document that
   cites them is this row's own gate-advisor file.
4. NON-BLOCKING, not changed. The R2 record line is left as recorded (a gate record is not rewritten); the prose
   line right after it in `## Status` names D2 and the owner file. The new R2 (below) can carry the owner reference
   in its `gate-run` field.
5. NON-BLOCKING, fixed. AC-12 names the malformed key `failed::G1.s:-`; the Parsing paragraph says a key with no `:`
   is all kind (a named kind: no subject; any other kind: itself); AC-2 checks the bell value `for-you` shown as
   `needs-you` and written back as `for-you`; the null-`who` rule reads "a member who is not an admin MUST NOT be
   able to snooze or unsnooze it (404 `attention-unknown`)".

## Status
`## Status` keeps Approved and the owner's R2 record, with a paragraph saying Part A was amended after R2. Next, as
the review asks: a fresh cold review of the amended text, then a new R2 record whose `verdict-ref` is that review
(default rule for Parts A, B, D and E; D2 still covers Part C). Build waits for it.

## Checks (worktree, node v24.22.2, pnpm 12.16.1, one at a time)
- `eslint . --ignore-pattern '.claude/**'` exit 0; `pnpm typecheck` exit 0; `pnpm boundaries` exit 0 (377 modules,
  1696 dependencies, no violations); `pnpm test` 321 files passed, 3 skipped (324), 5285 tests passed, 129 skipped
  (5414); `pnpm build` exit 0.
- Row tests: none yet (the row is not built; AC-1 to AC-19 are written at build).
- mesh-ai `node scripts/gate-record-check.mjs --root <worktree> --check-paths docs/specs/RL-64.md
  docs/specs/progress/RL-64.md`: clean, 2 records in 2 files.
