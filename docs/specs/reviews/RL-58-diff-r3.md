Author-role: reviewer

# RL-58 diff review, round 3 (cap round, 2026-12-19)

Verdict: APPROVED

Scope: `git diff b7c92bb..f926624` (`328679d`, `a7df8a6`, record `docs/specs/reviews/RL-58-fix-r2.md`) against round 2
(`docs/specs/reviews/RL-58-diff-r2.md`).

Runs (Node 24.22.2, pnpm 12.16.1 through corepack's `pnpm.mjs`, 2026-12-19, head `f926624`):
- `pnpm exec vitest run test/step-close.test.ts test/needs-you-hygiene.test.ts test/needs-you-hygiene-daemon.test.ts
  src/core test/schemas.test.ts test/health-hub.test.ts`: 39 files, 778 passed.
- `pnpm typecheck`: exit 0.
- The builder's red-before run (3 failed on `8019fa0`) was not repeated; each new assertion targets exactly the
  changed behaviour.

## Round 2 findings

| r2 | State | Evidence |
|---|---|---|
| 1 BLOCKING | fixed | `service.ts:4327-4328`: a closed step of a done goal that is not `reopenable` (RL-28 REQ-REOPEN-8) is refused 409 `goal-closed` before any write; AC-17 (second case) covers a pulse goal and a calibration goal, asserts goal and step unchanged and no `goal.reopened`; REQ-NY-9, Part C, concepts.md and howto §7 amended |
| 2 NON-BLOCKING | fixed | `goal.reopened` payload is `{from, to, via?}`, the step only in the event field; AC-17 asserts the payload exactly |
| 3 NON-BLOCKING | fixed (stronger than asked) | `closed.summary` keeps the pre-close summary; resume and `materialize` (`clearClose`) give it back; AC-19. This matches what resume already does for a plain failed step (its summary is kept) |

## Open findings at the cap

1. NON-BLOCKING — r1 finding 5: closing a `paused` step sends no stop message to the paused holder session
   (`service.ts` closeStep); its later `mesh_done` is refused without explanation. Left by the coordinator.
2. NON-BLOCKING — r1 finding 8: `attentionFor` reads `listSteps()` twice in one transaction. Left by the
   coordinator.
3. NON-BLOCKING — `test/schemas.test.ts` RL-45 AC-25: the strip of `Step.closed` is a no-op (the hub API
   document has no `Step.closed`, per the builder's note); harmless guard, may be removed in a later row.

No BLOCKING finding is open.
