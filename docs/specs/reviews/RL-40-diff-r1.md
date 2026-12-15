Author-role: reviewer

Verdict: APPROVED

# RL-40 diff review, round 1

Scope: `git diff origin/main...HEAD` on `feat/rl40-items-resolve` (8d5f0c3, d03f2d1) against
`docs/specs/RL-40.md`. Reviewer: cold reviewer, 2026-12-15.

## Runs

- `pnpm exec vitest run test/resolve-hub.test.ts test/resolve-cli.test.ts`: 2 files, 5 passed.
- `pnpm exec tsc --noEmit`: exit 0.
- Neighbours: `vitest run test/schemas.test.ts test/health-hub.test.ts test/m46-ops.test.ts
  test/retarget-hub.test.ts test/docs-rl22.test.ts test/docs-rl24.test.ts test/docs-rl25.test.ts`:
  7 files, 131 passed, 10 skipped (Postgres legs).
- Fail-first: the two new test files copied onto an `origin/main` worktree: 5 of 5 fail
  (route and subcommand absent).

## What was checked and holds

- State transitions: every non-`resolved` state goes to `resolved` with one `resolve` history entry;
  `resolved` is a no-op with nothing written (AC-2 compares the whole world). Ready/blocked finding
  steps close `done` through `closeFinding` (re-reads the step, settles the goal, `step.done` with
  `by`), held/failed steps (`HELD_OR_FAILED`) get a note; moved-away steps are excluded by
  `findingIndex`. Same shape as `syncFold`, only the summary text and `by` differ, as specified.
- Transactionality: the whole call runs in `goalTx` (`store.tx` + `serialize`), so the item row,
  history entry, step closes, notes and events commit or roll back together; refusals happen before
  any write (AC-4 compares the world after each refusal).
- Race with a live debrief: a person's disposition on an item resolved meanwhile is refused 422 by
  `disposeStep` (`item <fp> is resolved; … acts on …`), and `isRevertable` turns false because the
  last history entry is no longer the disposition. Correct.
- Authorisation: identical in effect to retarget's rule (admin, owner of the newest goal of the
  lineage, or owner of a non-dropped clean-audit goal with a non-moved-away finding step of the
  lineage). For a nightly sweep running as the pulse owner this passes for every lineage whose audit
  run goals or clean-audit goals that person owns (see N6 for the limit).
- `personDecided`: the old filter `kind !== "fold"` would now admit `resolve` entries, which have no
  `decider` (TypeError at runtime). The new filter `disposition || revert` is exactly the old set of
  non-fold kinds, so behaviour for existing kinds is unchanged.
- Other history readers: `isDeciding`, `flagEntries`/`overruleShare` (calibration), `listDispositions`,
  metrics (`service.ts:5636`, `6256`), auto-accept (`8227`), `isRevertable` (`2127`), reasons
  (`7152`) all filter by `kind`; none mis-handles `resolve`. `web/src` renders no item history.
  The mesh-debrief skill reads history as prose; a `resolve` entry with `evidence` reads correctly.
- Event `item.resolved`: emitted once with the specified payload; `describeEvent` never shows the
  evidence; `docs/events.md` row added. `/healthz` feature `items-resolve` added and both health tests
  updated. OpenAPI route generated (schemas test green).
- CLI: usage/exit 2 before any hub call for missing fp, missing/blank/over-long evidence (test checks
  the request log); exit 1 on `HubCallError`; `--json` prints the reply.
- Tests: one test per AC, each red on the old tree, none tautological. AC-3 exercises the existing
  fold, but it is the spec's named guarantee and fails first through the new route.

## Findings

No major findings.

### N1 A later complete audit re-resolves a manually resolved item and counts it again

- Where: `src/core/review.ts:224-229` (`foldItems`, the `previous` loop) with
  `src/hub/service.ts:1811-1816` and `syncFold` (`service.ts:7588`).
- Defect: the fold base is the last complete raising record, which still lists an fp that RL-40
  resolved. When the next complete audit no longer raises it, `foldItems` puts it in `resolved` again:
  a second history entry `fold` `resolved → resolved`, the fold summary's `resolved` count includes an
  item that was already resolved, and `syncFold` adds a second note `resolved by <audit step>` to any
  held finding step that RL-40 already noted. Before RL-40 a row could not be `resolved` while the
  base still listed it, so this is new.
- Scenario: audit G1 raises F; sweep resolves F (step claimed by bob, noted); audit G2 complete,
  clean: G2's fold reports `resolved 1`, item history gets a no-op entry, bob's step gets a second note.
- Fix: in `foldItems` skip an fp of `previous` whose row is already `resolved`
  (`if (o.rows.get(fp)?.state === "resolved") continue;`), or accept and say so in the spec.

### N2 Resolving a `dismissed` or `deferred` item turns a stable decision into a future regression

- Where: `src/hub/service.ts:7788` (any state but `resolved` proceeds) with
  `src/core/review.ts:215`.
- Defect: a `dismissed` item re-raised with the same `eh` stays `dismissed` (carried, mark `repeat`).
  Once RL-40 has resolved it, the same re-raise is a `regression` and the item reopens `open` and goes
  back to a debrief, so the dismissal is lost. A sweep that iterates `mesh items --all` will hit this.
- Scenario: F dismissed as a false positive; sweep resolves F because "no longer in the code"; next
  audit still reports F (same false positive) → `regression`, Needs-you grows by one.
- Fix: refuse `dismissed` and `deferred` with 409 (`<fp> is dismissed; nothing to resolve`), or
  document that the sweep MUST only resolve `open`, `confirmed` and `accepted` items (mesh-ai B-376
  spec 220 should state it either way).

### N3 `mesh items resolve <step id>` does not accept a clean-audit finding step id

- Where: `src/cli/review-commands.ts:32` (`lineageOfStep`: `if (!step.policy?.consumes) return undefined`).
- Defect: the step-id form resolves only a raising or consuming step. A finding step of a clean-audit
  goal (the id a sweep or a person actually sees in Needs-you) carries `finding.lineage` but has no
  `consumes`, so the CLI prints `<id> has no review record`, exit 1.
- Scenario: `mesh items resolve G17.f-7xkq… 7xkq2bj5dmr3gq4a --evidence "…"` fails.
- Fix: in `itemsResolve` (or `lineageOfStep`), use `step.finding.lineage` when the step has a
  `finding`; one CLI test line.

### N4 A `resolve` history entry is not readable by an older hub

- Where: `src/store/hub-store.ts:1205-1222` (`ItemHistoryEntry.parse` on every read).
- Defect: after the first resolve, a hub of the previous release (rollback, or an old replica during a
  rolling Postgres deploy) throws on `listItemHistory` / `itemHistory`, which breaks calibration,
  metrics, `mesh items` and auto-accept for the whole hub, not just the item. Same exposure the
  `revert` kind had; no migration or version gate.
- Fix: say in the CHANGELOG entry that the release is not rollback-safe once `items resolve` is used,
  or (better, separate row) make the reader tolerate unknown kinds.

### N5 The history entry's `goal`, `step`, `round` name the audit, not the resolver

- Where: `src/hub/service.ts:7792`; `src/protocol/review.ts:189`.
- Defect: the entry is attributed to the audit that raised the item last, and the `item_history.step`
  column holds that audit step. No current reader misreads it (all filter by `kind`), but any future
  reader that groups history by `step` or `goal` (per-step activity, Deputy reads by goal) will show
  a person's resolve as something the audit step did. It is the spec's decision and is commented in
  `review.ts`.
- Fix: none required; add one sentence to the item-history description in `docs/guide/concepts.md`
  that a `resolve` entry's `goal`/`step`/`round` are the item's `last`, not the caller's.

### N6 Who may run the sweep is narrower than "a group sweep"

- Where: `src/hub/service.ts:7782-7784`.
- Defect: not a code defect; the authorisation is retarget's and is right for a sweep run as the
  owner of the audit pulses. A sweep run as another identity (a group Deputy, a different team
  member, a service token without `admin`) gets 403 per item, and the CLI exits 1 per item.
- Fix: the consuming mesh-ai spec (220, B-376) MUST run the sweep as the pulse owner of the audited
  lineages, and treat a 403 as skip-and-report, not as failure of the run.

### N7 A ready debrief whose items are all resolved stays in Needs-you

- Where: `src/hub/service.ts:1612-1631` (`holdsFor` evaluates `when` only at settle time).
- Defect: outside RL-40's stated scope, but it bears on the purpose (clearing Needs-you). Resolving
  every consumed item of a debrief that is already `ready` leaves the debrief step `ready` with
  nothing to decide; nothing re-settles it.
- Fix: record it for B-376 / a follow-up row (re-settle or skip a ready debrief whose debrief set has
  no consumed item after a resolve), or have the sweep finish such debriefs explicitly.
