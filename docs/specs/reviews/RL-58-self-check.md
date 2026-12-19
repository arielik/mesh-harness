Author-role: builder

# RL-58 self-check (2026-12-19)

Branch `feat/needs-you-hygiene` (worktree `mesh-harness-wt-rl58`, from `origin/main` `ec19140`). Spec
`docs/specs/RL-58.md`. This is the builder's own check, not a review verdict.

| AC | Test | File | Red on the spec commit | Green |
|---|---|---|---|---|
| AC-1 | RL-58 AC-1 a failed step of a dropped or done goal is not in the personal attention | test/needs-you-hygiene.test.ts | yes | yes |
| AC-2 | RL-58 AC-2 a question on a step of a dropped goal is not in the personal attention | test/needs-you-hygiene.test.ts | yes | yes |
| AC-3 | RL-58 AC-3 a needs_you session on a step of a dropped goal is not in the personal attention | test/needs-you-hygiene.test.ts | yes | yes |
| AC-4 | RL-58 AC-4 a question on a step of a dropped goal is not in the team attention | test/needs-you-hygiene.test.ts | yes | yes |
| AC-5 | RL-58 AC-5 a run that hit the usage limit fails with the usage-limit summary | test/needs-you-hygiene-daemon.test.ts | yes | yes |
| AC-6 | RL-58 AC-6 a run whose login expired fails with the login summary | test/needs-you-hygiene-daemon.test.ts | yes | yes |
| AC-7 | RL-58 AC-7 closing a failed step skips it, records it and readies its dependent | test/step-close.test.ts | yes | yes |
| AC-8 | RL-58 AC-8 a closed blocked step stays skipped; a ready step's open offer is withdrawn | test/step-close.test.ts | yes (also with only src/core/dag.ts reverted) | yes |
| AC-9 | RL-58 AC-9 refusals change nothing | test/step-close.test.ts | yes | yes |
| AC-10 | RL-58 AC-10 a service closes for the owner, once per idempotency key | test/step-close.test.ts | yes | yes |
| AC-11 | RL-58 AC-11 resume undoes a close | test/step-close.test.ts | yes | yes |
| AC-12 | RL-58 AC-12 closing a debrief leaves its items' states | test/step-close.test.ts | yes | yes |
| AC-13 | RL-58 AC-13 mesh step close and resume | test/step-close.test.ts | yes | yes |
| AC-14 | RL-58 AC-14 the features | test/step-close.test.ts | yes | yes |
| AC-15 | RL-58 AC-15 the guide lines | test/step-close.test.ts | yes | yes |

Commands (Node 24.22.2, pnpm 12.16.1 through corepack's `pnpm.mjs`), run one at a time:
- Red: the three test files copied onto a detached worktree of `6764510`, `npx vitest run test/step-close.test.ts
  test/needs-you-hygiene.test.ts test/needs-you-hygiene-daemon.test.ts`: 15 failed (15).
- `npx vitest run test/step-close.test.ts`: 9 passed (9); with `src/core/dag.ts` stashed: 1 failed (AC-8), 8 passed.
- `npx vitest run test/needs-you-hygiene.test.ts test/team-attention.test.ts test/team-attention-rl27.test.ts
  test/status-reads.test.ts`: 43 passed (43).
- `npx vitest run test/needs-you-hygiene-daemon.test.ts test/relay-daemon.test.ts`: 57 passed (57).
- `npx vitest run test/schemas.test.ts test/health-hub.test.ts test/m46-ops.test.ts`: 100 passed, 10 skipped.
- `npx eslint . --ignore-pattern '.claude/**'`: exit 0, no output.
- `pnpm typecheck`: exit 0.
- `pnpm test` (full unit suite) on `44a2d52`: 277 files passed, 3 skipped; 4749 tests passed, 129 skipped.
- `node scripts/schemas.ts`: only `schemas/hub-api.openapi.json` changed (the close path and `Step.closed`).

Not run: `pnpm check` as a whole (lint, typecheck and tests ran one at a time as briefed), `pnpm boundaries`,
`pnpm build`, the Playwright web tests, and any check against the live hub or a real Claude run.
