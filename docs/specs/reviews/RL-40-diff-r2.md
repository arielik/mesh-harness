Author-role: reviewer

Verdict: APPROVED

# RL-40 diff review, round 2 (cap round)

Scope: `git diff 7e8bdd5..f975087` on `feat/rl40-items-resolve` (the builder's answer to
`RL-40-diff-r1.md`, N1-N5) and the code it touches. Reviewer: cold reviewer, 2026-12-15.

## Runs

- `pnpm exec vitest run test/resolve-hub.test.ts test/resolve-cli.test.ts src/core/review.test.ts
  src/store/hub-store.contract.test.ts`: 4 files, 156 passed, 96 skipped (Postgres legs).
- `pnpm exec tsc --noEmit`: exit 0.
- Fail-first: the r2 test files on a worktree at 7e8bdd5 (r1 code): 4 failed, namely AC-4 (the new
  409 cases), AC-6, AC-8 and the AC-7 store contract case; the rest pass there as before.

## r1 findings

- N1 fixed. `foldItems` (`src/core/review.ts:226`) skips a base fp whose row is already `resolved`;
  AC-6 proves no second history entry, no second note, fold `resolved` count 0.
  The removed case `test_AC06_resolve_complete from resolved`: the behaviour change is right. Before
  RL-40 a row could be `resolved` while the fold base (`foldBase`: the newest complete raising record
  other than the current one) still lists it only in no reachable way: the only other writer of
  item state `resolved` is the fold itself (`service.ts:1814`), which resolves exactly the fps the
  then-current complete record does not list, and that record becomes the next base. Dispositions
  never act on a `resolved` item (422 in `disposeStep`), and a revert restores a disposition's `from`,
  which is a consumed state. So nothing relied on re-resolving; the deleted case only pinned
  unreachable behaviour. See NB1 for the unit test.
- N2 fixed. 409 `<fp> is <state>; nothing to resolve` after the 403 and the already-resolved no-op,
  before any write; AC-4 compares the world.
- N3 fixed. `lineageOfStep` (`src/cli/review-commands.ts:35`) returns `finding.lineage` and the fp
  for a clean-audit finding step; `resolve` takes the fp from it, refuses a different fp (exit 1) and a
  moved-away step naming `movedTo` (exit 1, nothing posted, AC-8 checks the item stays `accepted`).
  The ordering is sound: a finding step has no review record, so `latest(id)` is empty and the
  finding branch runs before the `consumes` branch. `mesh items <finding step id>` used to exit 1
  (`has no review record`); listing its one item is a new, documented behaviour, not a regression.
- N4 fixed. `historyEntry` (`src/store/hub-store.ts:495`) skips an entry whose `kind` is not in
  `HISTORY_KINDS`; every reader (`itemHistory`, `lineageHistory`, `listItemHistory`,
  `listDispositions`) uses it; a known kind that is malformed still throws, which is right. The
  rollback note is in the spec Status. See NB2, NB3.
- N5 fixed in `docs/guide/concepts.md`.
- N6, N7: handed to the mesh-ai consumer (spec 220), as the spec Status says. Not this repo's.

## Open findings (cap round: each marked)

### NB1 NON-BLOCKING: the deleted unit case is not replaced by an inverted one

- Where: `src/core/review.test.ts:274`.
- The `resolved` case was removed rather than inverted, so `foldItems`' new skip is proven only at
  hub level (AC-6). A pure unit case (`rows: { b: { state: "resolved" } }` → `f.resolved` empty,
  `states` has no `b`) would pin it next to its siblings. Test-quality rule allows one test per AC,
  and AC-6 is that test, so this does not stop the row.

### NB2 NON-BLOCKING: skipping unknown kinds hides them from "last entry" logic

- Where: `src/store/hub-store.ts:495-498`; readers such as `isRevertable` (`service.ts:2127`) and
  auto-accept (`8226`).
- After a rollback onto a hub of this release from a newer one, a newer-kind entry is invisible, so
  e.g. a disposition before it can look revertable again. That is a degraded but non-crashing mode
  and only after a rollback across a newer kind; preferable to the old hub-wide throw. Accept; no
  change needed.

### NB3 NON-BLOCKING: the rollback warning lives only in the spec

- Where: `docs/specs/RL-40.md` Status. mesh-harness has no `CHANGELOG.md`; the spec says "the
  release notes MUST say" but nothing in the diff carries it to the release notes.
- Scenario: the release is cut and deployed; an operator rolls back to 0.1.59 after a sweep ran and
  calibration, metrics and `mesh items` fail.
- Fix: whoever cuts the release puts the sentence in its release notes (or the mesh-ai DEPLOY row
  records it). Not a code defect.

### NB4 NON-BLOCKING: "nothing sent" is not quite literal for a review step id without an fp

- Where: `src/cli/review-commands.ts:182` and `207-210`.
- `mesh items resolve <review step id> --evidence e` passes the first check (no `|`), does the GETs
  of `lineageOfStep`, then exits 2 with the usage. No POST is made, so nothing is written; the spec's
  "nothing sent" reads as "no resolve call". Leave as is or reword the spec to "no resolve call".

No BLOCKING finding.
