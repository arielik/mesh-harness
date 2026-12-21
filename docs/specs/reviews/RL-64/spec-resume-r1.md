Author-role: reviewer
Verdict: CHANGES REQUESTED

# RL-64 spec review after the owner resume, round 1 (2026-12-21)

Reviewed: `docs/specs/RL-64.md` at 98903dd on `audit/a-vocab-2026-12-21` (Status set to Approved and the R2 record
written `by: owner` for decision D2), with `docs/specs/progress/RL-64.md`, the earlier reviews
(`RL-64-spec-r1.md`, `RL-64-spec-fix-r1.md`, `RL-64-spec-r2.md`, `RL-64/gate-advisor-R2.md`), the owner decision
files (mesh-ai `reviews/owner/2026-12-21-parked-rows-decisions.md` D2, `reviews/owner/2026-12-21-framework-audit-programmes-decisions.md`
D2 and D6), the audit (mesh-ai `docs/audits/2026-12-20-framework-audit/03-ui-layout-comparison.md` F3-2, F3-6), mesh-ai
ADR-0025 as it stands on `audit/a-inbox-2026-12-21` (11b66312), and the code on the branch after the merge of
`origin/main` 16708f2 (08fd9d2: RL-62 and RL-65 landed).

Checks run by this reviewer at 98903dd (node v24.22.2, pnpm 12.16.1, one at a time):
- `eslint . --ignore-pattern '.claude/**'` exit 0; `pnpm typecheck` exit 0; `pnpm boundaries` exit 0 (377 modules,
  1696 dependencies, no violations) — the same numbers as the R2 record.
- `pnpm test`: first run exit 1, 1 file failed, 320 passed, 3 skipped (324); 1 test failed, 5284 passed, 129 skipped
  (5414); a second run printed no FAIL line. A flake on a loaded host (the owner's D6 names a flaky `relay-daemon`
  AC-38 test); not a finding of this spec, but the R2 record's "exit 0" is one green run, not a stable one.
- mesh-ai `node scripts/gate-record-check.mjs --root <worktree> --check-paths docs/specs/RL-64.md docs/specs/progress/RL-64.md`:
  clean, 2 records in 2 files.

The spec text from `## Problem` on is the same as at e564ba6 (the text the r2 reviewer approved and the advisor and the
owner read): the resume changed only `## Status`. So Part C is exactly the contract the owner approved in D2 (team-wide
snooze per subject, the two routes, the `snoozed` query, the events, `attention-snooze`, up to 30 days on a resolved
item, null-`who` items admin-only). Part C needs no change.

## Findings

1. BLOCKING — Part A contradicts RL-62 REQ-62-8, which landed in the merge of 16708f2 (shipped in 0.1.84).
   REQ-NYV-2 says the list's header line "MUST count both in one part, `<n> need you`, where `<n>` is the sessions
   in `needs_you` plus the Needs-you item count, followed by ` (<k> older)`", and AC-1 checks "a header with
   `5 need you` and no `for you`". The code on this branch now draws RL-62's header
   (`src/cli/tui/render.ts` `listHeadLine`, `headCounts`; plan `docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md`
   REQ-62-8): `needs you (1) · for you (2) · offers (0) · debriefs (4)`, each thing counted once, from 100 columns;
   under 100 columns `! 1 · for you 2 · offers 0 · debriefs 4`. REQ-NYV-2 as written would undo REQ-62-8 (one merged
   part, no parentheses, no narrow form) and does not say whether offers and debriefs (now their own counters, and
   debriefs no longer FOR YOU rows, REQ-62-12) are in `<n>`. The progress line "the TUI anchors of Part A are re-read at
   plan time" cannot fix this: a plan cannot change a REQ or an AC, so the builder would have to pick between the two
   approved requirements or break RL-62's render tests. Part A's anchors in `## Problem` (`3 need you · 6 for you`)
   are stale for the same reason.
   Fix: rewrite REQ-NYV-2 and AC-1 against RL-62's header and say that they amend REQ-62-8. One way that keeps
   REQ-62-8's shape: the `for you (n)` counter becomes `decide (n)` (narrow: `decide n`), `needs you (n)` stays the
   session count, `offers` and `debriefs` stay; AC-1 checks `needs you (2) · decide (3)` at 120 columns and
   `! 2 · decide 3` at 96, and no `for you` at either width. The band rule of REQ-NYV-2 keeps RL-62's offers part
   (`NEEDS YOU · DECIDE <n> (<k> older) · <m> offers · pinned`); state it in full instead of `…`. Update the Problem
   text to the post-RL-62 header. Then a fresh cold review of the changed Part A, and a new R2 record whose
   `verdict-ref` is that review (D2 still covers Part C; Parts A, B, D and E rest on the default rule, whose D1 then
   needs the new APPROVED review).

2. NON-BLOCKING — the ratifying decision is cited under its old number. The Status prose says "ratified by the
   ADR-0025 D39 amendment that mesh-ai B-400 holds". mesh-ai 11b66312 renumbered the B-400 amendment to **D40**
   (REQ-HUB-71, REQ-HUB-72) because B-405 reached `develop` first with D39 (the human-check read of `GET /api/ops`).
   On mesh-ai `develop` "ADR-0025 D39" now names a different decision. The ADR's Numbering paragraph maps older
   citations, and the owner file's "D39" is covered by it, but this line was written after the renumber.
   Fix: "ratified by mesh-ai ADR-0025 D40 (the B-400 amendment; D39 in the owner decision, renumbered at the merge
   with B-405, mesh-ai 11b66312)". Do the same in the progress file's resume line.

3. NON-BLOCKING — the owner's answer is not visible in `## Open questions`. D2 approves OQ-1 (team-wide snooze),
   the OQ-2 behaviour (a snooze outlives a resolved item, up to 30 days) and the null-`who` admin-only rule as written.
   OQ-1 and OQ-2 still read as open. Fix: add to each "Answered 2026-12-21 by the owner, D2 of mesh-ai
   `reviews/owner/2026-12-21-parked-rows-decisions.md`: kept as written" (OQ-2 MAY keep its later-row alternative).
   The gate-advisor file cites `OQ-1` and `OQ-2` of this spec from another document; if the repo's open-question
   register applies here, promote them to global ids.

4. NON-BLOCKING — the R2 record line does not name the owner's decision. The record says `by: owner` and its
   `verdict-ref` is the r2 review; the decision file and D2 appear only in the prose line after it. A reader of the
   one-line record cannot find the owner authority. Fix (optional): end the `gate-run` field, or the prose line
   already next to it, with "owner decision D2, mesh-ai reviews/owner/2026-12-21-parked-rows-decisions.md" so the
   record and its source sit on one line; keep `verdict-ref` a single path (`--check-paths` reads it).

5. NON-BLOCKING — the r2 findings N1 to N3 are still open in the text: AC-12 names no malformed key (use
   `failed::G1.s:-`, and say that a key with no `:` is all kind); AC-2 does not check the bell label
   `for-you` shown as `needs-you` and written back as `for-you`; "MAY be snoozed only by an admin" reads better as
   "a member who is not an admin MUST NOT be able to snooze it (404 `attention-unknown`)". Fold them into the fix of
   finding 1, as they touch AC-1/AC-2 and Part C wording only, not the approved contract.

## Verdict
CHANGES REQUESTED: finding 1 blocks. It is in Part A (the TUI name), not in the Part C contract the owner approved; the
fix is a spec text change. Findings 2 to 5 do not block.
