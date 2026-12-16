# Programme ledger: the aide (2026-12-16)

The single resume point of the aide programme. Plan: `docs/plans/2026-12-16-aide.md`. Budget 300
lines. A closed release collapses to one queue line with its tag and landing SHA.

## Owner brief (decision page answers, 2026-12-16, verbatim choices)

- D1 a: releases 1 to 6 (status-reads, aide, aide-session, aide-proposals, aide-digest, aide-pin).
  LC-7, LC-9, LC-12 are not built.
- D2 a: merge to `main`, bump, push `main` and the tag for each release without asking.
- D3 a: a separate reviewer agent passes the owner gates (spike report, 30-question run, red team);
  the waits "used a week" and "two weeks of digests" are waived. S-a, S-b, S-c, S-j, S-k or S-m
  failed still stops LC-2 (plan section 6).
- D4 a: the plan's shape: one daemon line; specs, red tests, TUI and pure modules run ahead.
- D5 a: H-0 defaults Q1 to Q15 accepted (recorded in plan section 2).
- D6 a: after each tag's release CI is green, message the session "Mesh-ai deputy assignment
  sessions" with tag, hub-first note and rollback line; do not wait for its deploy.
- Assumptions A1 to A6 accepted: done = tag released by `release.yml` plus hand-off, the hub is not
  upgraded here; spec ids are the next free `RL-N` on `main` at first commit; local merge commits
  pushed to `origin/main`, no PRs; spike and opt-in end-to-end use this box's `claude`; versions are
  the next free patch at each tag.
- Not without asking: hub deploy or upgrade, Kubernetes, upgrading or restarting this box's daemon,
  force-push, deleting a branch or tag, work in another repo.

## Queue

| Release | WPs | Spec | State |
|---|---|---|---|
| H-0 | - | - | done (plan section 2) |
| status-reads | LC-1 | next free (RL-43 at 2026-12-16) | not-started |
| aide | LC-2, LC-3, spike s11 | next free | not-started |
| aide-session | LC-4 | next free | not-started |
| aide-proposals | LC-5 | next free | not-started |
| aide-digest | LC-6 | next free | not-started |
| aide-pin | LC-8 | next free | not-started |

## Workspace recipe

- Clone `git@github.com:arielik/mesh-harness.git`; `pnpm install`; `pnpm check` must be green on `main`.
- One worktree per release branch beside the clone: `git worktree add ../mesh-harness-wt-<release> -b feat/<release> origin/main`.
- Another session also lands on `main` (RL-42, v0.1.63 landed while the plan was in review).
  Re-check the next free `RL-N` (`ls docs/specs`) and the version (`git tag`) on `origin/main` just
  before each spec commit and each tag.

## Environment facts

- Plan working labels RL-42 to RL-48 are stale: RL-42 is the debrief auto-close (v0.1.63).

## Gate verdicts

(none yet)

## Ids reserved

(none yet)

## Decisions and why

(none yet)

## Open questions and hand-offs

(none yet)

## RESUME

- worktree: none yet; branch: `main`; next: LC-1 spec, spike s11, RL for LC-2 draft in parallel.
