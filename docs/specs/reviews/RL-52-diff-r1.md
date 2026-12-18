Author-role: reviewer

Verdict: APPROVED

# RL-52 diff review, round 1

Scope: `git diff origin/main...HEAD` on `feat/checkout-rank` at 5be5395. This is the spec commits
(9028496 to d83aca6, with the spec reviews r1 to r3), the test kit c8254fc, the red tests 65aaaf5,
the build df2db46, ca7a11e and 50a822f, and the docs 5be5395 (23 files outside `docs/specs`). I
checked the diff against `docs/specs/RL-52.md` (approved 2026-12-18) and the bug report of the
mesh-ai session of 2026-12-18. There is no earlier diff review of RL-52. I read the spec reviews r1
to r3 and did not defer to them. Reviewer: cold reviewer, 2026-12-18.

## Runs (Node 24.22.2, pnpm through corepack, git 2.43.0)

- `corepack pnpm install --frozen-lockfile`, then `corepack pnpm check` at 5be5395: exit 0. Lint,
  typecheck and boundaries clean. Tests: 256 files passed, 3 skipped; 4423 tests passed, 129
  skipped, 0 failed. The build after the tests is clean.
- Fail-first: a copy of 65aaaf5 (`git archive`, in the scratch folder; the red tests and the kit, no
  build), the seven RL-52 test files with `-t "RL-52"`: all 47 RL-52 tests fail. The failures are
  on assertions or on the missing export (through `fn` or `need`), not on setup. The daemon tests
  fail on the bug itself: AC-9 gets `<root>/v6worktree/vpc-node-agent`, AC-8 gets `['old']`, AC-12
  gets the bare name `svc`.
- Mutations, each on a copy of 5be5395 in the scratch folder (the worktree was not changed), with
  the RL-52 tests of the matching files:

  | Mutation | RL-52 tests that fail |
  |---|---|
  | rank: main key removed | 4 (AC-2, AC-3, AC-8) |
  | rank: depth key removed | 7 (AC-2, AC-3, AC-8, AC-9, AC-13) |
  | rank: mapped key removed | 3 (AC-2, AC-6, AC-8) |
  | chooser: no HEAD time read for a tie | 2 (AC-4) |
  | chooser: map entry ignored | 5 (AC-6) |
  | map: an entry of another repo accepted | 1 (AC-6) |
  | map: key with white space accepted | 1 (AC-6) |
  | behind: upstream step removed | 1 (AC-5) |
  | behind: symbolic name of `<remote>/HEAD` not read | 7 (AC-5, AC-10, AC-12, AC-13) |
  | runs: no decline on `refuse` | 1 (AC-10) |
  | runs: start log line of 0.1.71 | 3 (AC-9, AC-10) |
  | runs: no `checkoutPick` | 5 (AC-9, AC-10, AC-18) |
  | MM-3 launch: repo name, not the folder | 2 (AC-12) |
  | MM-3 launch: no refusal | 1 (AC-12) |
  | MM-3 launch: reservation kept on refusal | 1 (AC-12) |
  | wrapper: no guard on empty roots | 1 (AC-12) |
  | `rescan`: scan order, no `orderCheckouts` | 1 (AC-8) |
  | proposals: `checkoutStale` never set | 2 (AC-13) |
  | core: no `stale-checkout` refusal | 2 (AC-13) |
  | core: no behind text in the line | 2 (AC-13) |
  | view: no behind text | 1 (AC-11) |
  | view: no `@<sha>` | 1 (AC-11) |
  | AideProposals dep back to the first match | 4 (AC-13, AC-14) |

  Two mutations survive: the dedupe guard of the chooser (N1) and the mapped folders that
  `rescan` adds (N2).
- AC-17 (manual, on ghost-arthas, after the release) is not run. It needs the owner's approval and a
  released daemon. I did not touch the running daemon of this box or its config.

## The search for code that turns a repo into a folder

`grep` over `src/` (not tests) for `findCheckouts(`, `findCheckout`, `resolveRepo(`,
`repoMatches(` and `workspaceRoots`:
- `findCheckouts(` is called only in `src/daemon/repos.ts` (`scanRepos`, `chooseCheckout`) and in
  `Daemon.rescan`. No `.find(...)` over its result is left. AC-14 checks this with a grep test, and
  the mutation that puts the first match back fails it.
- `HeadlessRuns.handleOffer` and `AideProposals.world` take the daemon wrapper
  `Daemon.chooseCheckout` (`src/daemon/daemon.ts:636`, `666`). The MM-3 launch calls the same
  wrapper and passes the folder (`daemon.ts:1704-1716`).
- `scanAgents` and `catalogPushes` read the cached scan, which `rescan` now stores in rank order
  (keys 1, 2, 3 and 5, no process).
- `resolveRepo` (`src/cli/repos.ts`, `mesh run <arg>` typed by a person): unchanged, as the spec
  says. An ambiguous name is an error with the list. The MM-3 launch no longer reaches it with a
  name when there is a choice, because it passes an absolute path, which `resolveRepo` takes as is.
- `src/daemon/tools.ts` (step claim, `mesh_done`), `src/core/offers.ts`, `src/core/suggest.ts`, the
  hub and the TUI only match a repo; they choose no folder. No change is needed, as the spec table
  says.

## What was checked and holds

- **The ranking (REQ-CK-2).** `compareFacts`: mapped, then main (`!worktree` and the lower-case
  basename equal to `repo.name`, which `repoFromRemote` makes lower case), then depth, then HEAD time
  (one with a time before one without), then scan order. `rankCheckouts` returns a new array.
  `chooseCheckout` reads `git log -1 --format=%ct HEAD` only for the candidates that tie with the
  best on the main flag and the depth; a machine with one main checkout per repo runs no git. An
  error or a bad output gives no time. `why` and the log line follow the spec.
- **The map (REQ-CK-5).** `checkoutMap` keeps entries in file order with the limits of the spec and
  logs each dropped one. `mapEntry` matches both ways with lower-case `asRepo`. `mappedCheckout`
  refuses a missing folder, a folder with no `.git`, a folder with no remote and a checkout of
  another repo; the chooser logs `...; the scan chooses` and goes on with the scan. The fall-back,
  not a refusal, is justified in the spec: a moved folder must not stop all runs of the repo.
- **No roots.** The wrapper returns undefined before it reads the dep or the map. `rescan` adds no
  mapped folder with no roots. `checkProposal` still fails `no-workspace-roots` first, and the MM-3
  launch passes the name as before (AC-12, AC-13).
- **The staleness check (REQ-CK-4, REQ-CK-9).** `checkoutBehind` makes only the five read-only calls
  (AC-5 records them and rejects `fetch`, `pull`, `update-ref`, `worktree`, `remote` and `gc`).
  Comparison ref: `<remote>/HEAD` (named by `symbolic-ref -q`), then the upstream on the same
  remote, then `main`, then `master`. With no remote, no remote-tracking ref or a failed `rev-list`
  the result is `unknown`: one log line, and the work goes on also with `refuse`. A worktree reads
  the refs of its common dir. `off` makes no git call.
- **Warn by default.** `warn` with `behind` 200 starts every run that starts today; the ranking
  removes the observed cause. The justification in the spec is sound.
- **Headless runs (REQ-CK-6).** The check runs before the accept with `runner.git`. `refuse` over
  the limit declines with a note that names no folder (MM-1). `run.json` gets `checkoutPick` (`why`,
  `candidates`, `head`, and `behind`, `ref`, `stale` when the count is known). The start line is
  `run <id>: started <step> (pid <n>) in <checkout> at <12 chars>`. `renderRuns` shows
  `from <checkout> @<7 chars>` and the behind text only when `stale`. A run file of 0.1.71 parses
  and renders with no behind text.
- **MM-3 launch (REQ-CK-7).** The MM-4 reservation is still made with no `await` before it. On a
  refusal the reservation is removed and the offer is listed. `offersInFlight` keeps one handler for
  each offer during the new `await`.
- **Proposals (REQ-CK-8).** `checkoutStale` is set only at or over the limit; `refuse` fails
  `stale-checkout` after `repo-unknown`; `warn` adds the text to the line only. The confirm compares
  the arguments, not the line, so a warning that appears between propose and confirm does not make
  the proposal `changed`.
- **Config and rollout.** `checkouts` (`z.record`, any values) and `staleCheckout` (bounded
  `behind`, enum `action`) both `.catch(undefined)`, so a bad value does not break the other keys;
  `mesh setup` writes them back (AC-7). No hub change, no feature name, no store migration: the run
  file is local and the decline note is free text. `package.json` stays 0.1.71; the version moves
  at the land, as for earlier releases.
- **Docs (REQ-CK-10).** `install.md` has the five keys, the map with an example, the comparison
  ref with the feature-branch sentence, the no-roots rule and the log lines. `scheduled-reviews.md`
  has both rows, `aide.md` names `stale-checkout`, `operations.md` has the 0.1.72 bullet and log
  line. Code comments in `repos.ts`, `daemon.ts` and `roster.ts` are updated.

## Findings

### Major

None.

### Minor

- **N1. The dedupe guard of the chooser has no test that can see it.** `chooseCheckout` keeps one
  entry for each folder, with the least depth, then the least order
  (`src/daemon/repos.ts:275`). With the guard replaced by "the last entry wins", all RL-52 tests
  pass. In AC-3 (roots `[<root>, <root>/v6worktree]`) the last entry of `v6worktree/svc` is also
  the one with the least depth (1), so both forms give the same facts. A test with the roots in the
  other order (`[<root>/v6worktree, <root>]`) sees the difference. Note also that an overlapping
  root gives the old copy depth 1, the same as the main checkout: the HEAD time then decides. This
  follows the spec, but the guide could say "do not add a root inside another root".
- **N2. The mapped folders that `rescan` adds have no daemon test.** REQ-CK-3 adds a valid mapped
  folder outside the roots to the cached scan, so the inventory and the agent report have its repo,
  and adds none with no roots. With the loop that adds them removed
  (`src/daemon/daemon.ts:836`), all tests pass; AC-6 tests only the pure `orderCheckouts`. The log
  line `daemon.json staleCheckout is not valid; ...` is not tested either. Add one daemon test for
  each.
- **N3. A retried offer repeats the check.** In `handleOffer` the chooser and the staleness check
  run before `link()` and the accept RPC. Each `"retry"` (no link, a hub 5xx) runs the scan, up to
  five git calls and writes the `checkout of` and the warning lines again. The cost is small, but a
  hub outage under `warn` fills the daemon log with the same lines. A later change can keep the
  choice of an offer until it is accepted or declined.

## Verdict

APPROVED. 0 majors, 3 minors. The diff does what the spec says, the RL-52 tests were red before
the build, and the mutations of each REQ fail a test, except N1 and N2. N1 and N2 are test gaps and
can go before the release or with the next change. N3 can wait.
