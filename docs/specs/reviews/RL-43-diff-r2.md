Author-role: reviewer

Verdict: APPROVED

# RL-43 diff review, round 2

Scope: `git diff origin/main...HEAD` on `feat/status-reads` at f38d052 against `docs/specs/RL-43.md`
(approved, review r4) and `docs/plans/2026-12-16-aide.md` (LC-1, sections 4 and 8). The commits
after review r1 are 621c7b1 (M1), 1443244 (N1, N2, N5), 729baa9 (N3) and f38d052 (N6). Reviewer:
cold reviewer, 2026-12-16. I read review r1 first and checked each of its claims again.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at f38d052: exit 0. Lint, typecheck, `boundaries` (depcruise) and build are
  clean. Tests: 214 files passed, 3608 passed, 122 skipped, 0 failed (36.1 s). Baseline on `main`:
  209 files, 3491 passed, 122 skipped. The branch adds 5 files and 117 tests (r1: 4 files, 108
  tests; `src/core/limiter.test.ts` and 9 tests are new).
- `git diff --check origin/main...HEAD`: clean.
- Fail-first, red commit: a detached worktree at 125d293 (no implementation), the five RL-43 test
  files of that commit: 5 files failed, 59 tests failed, 280 passed (the 280 are the old `cli-help`
  cases). This agrees with r1.
- Fail-first, fixes of r1: the tests of f38d052 on the code of 416f1ee (the code that r1 reviewed):
  2 tests failed, 55 passed. The two red tests are AC-1 "400 view-args, 404 view-unknown" (the
  `%E0%A4%A` case, N5) and REQ-SR-2 "at the read deadline the queued hub calls do not start" (N2).
  The new renderer snapshots pass there, as they must: they test code that r1 found correct.
- Mutation runs at f38d052 (one change at a time; `aide-views.test.ts`, `limiter.test.ts`,
  `status-reads.test.ts`, `status-reads-cli.test.ts`). The first six rows are the rows that were
  green in r1.

  | Change to the implementation | r1 | r2 |
  |---|---|---|
  | `fleet` reads `machinez` (every row gone) | green | 2 red |
  | `goals` rows lose the title | green | 1 red |
  | `stuck` empty line changed | green | 1 red |
  | `next` cursor does not give `N+` | green | 1 red |
  | `pulseInRepo` returns true (audit `--repo` keeps every review pulse) | green | 2 red |
  | `READ_PARALLEL` 1000, not 4 | green | 1 red |
  | `limiter.stop` does nothing | - | 2 red |
  | the read deadline does not call `stop` | - | 1 red |
  | `viewName` throws a plain error (500) | - | 1 red |
  | `session:` label changed | - | 2 red |

## What was checked and holds

- **M1 of r1 (renderers).** `src/core/aide-views.test.ts` now has one text snapshot per view of
  `renderView` over a fixed body, text and `authored` labels, and a check that every name of
  `VIEWS` has a snapshot. It also has the empty line of each view, the offline `runs` line, the more
  line with the read's arguments per view, `N` and `N+` (from `next` and from `truncated: true`),
  and `stuckJoin`, `auditJoin`, `firedCard`, `isReviewPulse` and `pulseInRepo` over fixed bodies.
  This is what the spec's Tests section and plan LC-1 ask. Closed.
- **N1 of r1.** `limiter.test.ts` holds "at most `n` open" and `stop`. A World test of
  `mesh audit --repo` with a review pulse in a second repo holds `pulseInRepo`, with a control
  without `--repo`. Closed.
- **N2 of r1.** The limiter moves to `src/core/limiter.ts` (`core`, no import, boundaries clean) and
  gets `stop(err)`. `withReadDeadline` calls `stop` before it rejects, so the calls that wait reject
  and do not start; the open calls end with their own bound, as the spec says. The World test bound
  (at most 5 pulse calls) is safe on a slow machine: a slower list gives fewer calls, not more.
  Closed.
- **N3 of r1.** The AC-9 test keeps only "the hub API file is the one the code makes". The fixed hash
  and the 0.1.63 feature list are gone. AC-9 ("no hub route, schema or feature") is now held by
  this review: the diff changes no file under `schemas/`, `src/protocol/` or `src/hub/`, and adds no
  `HUB_FEATURES` entry. Accepted, as r1 offered. Closed.
- **N5 of r1.** `viewName` catches the `URIError` and answers 404 `view-unknown`. Closed.
- **N6 of r1.** `status.md` lists `run:<runId>` and `attention:<kind>`; `DaemonTimeout` is exported
  from `src/cli/index.ts`; the blank line is gone. Closed.
- **Every AC has a test that fails when the behaviour breaks.** AC-1 to AC-16 are named in the test
  files that the spec's Tests section gives. The red commit and the mutation tables of r1 and r2
  show that the tests fail on a broken implementation.
- **Boundaries and safety.** depcruise is clean. The route and the commands only read: no hub write,
  no model, no new hub route, schema or feature. The route sits behind the daemon key check.
- **Docs.** `docs/guide/status.md` covers each command, the route, the views, the `--json`
  additions and "offline". `docs/README.md` and `concepts.md` link it; `test/docs-rl43.test.ts`
  holds the guide.
- **Downstream names.** A grep of the added lines finds no product name of a downstream
  integration (plan section 8 rule).

## Findings

No major finding.

- **N1 (minor) - r1 N4 is still open: AC-8 "output without `--json` is unchanged" is checked only
  as "not JSON".** `test/status-reads-cli.test.ts`. The text of `goal ls`, `next` and
  `decider list` is not compared with the text on `main`. r1 gave this as optional, and the older
  tests of `mesh show` and `goal show` hold a part of it. Fix (optional): compare the text with the
  output on `main` for one seeded goal.
- **N2 (nit) - a cast that the type does not need.** `test/status-reads.test.ts`, the N2 World
  test: `until: (() => ...) as unknown as Promise<void>`. The `hold.until` type of
  `test/helpers/world.ts:59` accepts a function already. Fix: remove the cast.

## Declared choices

All choices that r1 accepted stay accepted. New in this round, accepted: `limiter` in `core` with
`stop(err)`; AC-9 held by the diff review and not by a fixed hash.

## To close this review

Nothing blocks. N1 and N2 may wait for a later change.
