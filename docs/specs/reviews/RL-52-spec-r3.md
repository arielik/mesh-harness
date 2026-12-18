Author-role: reviewer

Verdict: APPROVED

# RL-52 spec review, round 3

Scope: `docs/specs/RL-52.md` at ef6a849 on `feat/checkout-rank` (Draft, revised for r1 and r2),
against the bug report of the mesh-ai session (verbatim in the spec), the task scope of the
workflow, and the code (the branch changes only `docs/`; the code is the code of `main` at 0.1.71,
`52a3058`). Reviewer: cold reviewer, 2026-12-18. I did not write the spec. I read r1 and r2 and
checked everything again.

## Runs and reads

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: up to date.
  `git diff --stat main...HEAD`: only `docs/specs/RL-52.md` and the reviews r1 and r2. I did not run
  `corepack pnpm check`: no code changed since r1, which ran it (pass).
- No command touched the person's checkouts, the daemon of this box or its config. I relied on the
  box facts of r1 and r2 (both copies of `vpc-node-agent` have a `.git` folder; the main copy is on
  `develop` with only `refs/remotes/origin/develop`; the nested folders under
  `dpu-os-and-runtime*` and `vpc-infra-deploy*` have no `.git`).
- Code reads: `src/daemon/repos.ts` (all), `src/daemon/git.ts` (40-127), `src/core/repo-id.ts`
  (30-50), `src/daemon/daemon.ts` (600-660, 770-840, 1620-1670, 2898-2910),
  `src/daemon/runs.ts` (30-60, 230-242, 500-560, 590-600, 692-700),
  `src/daemon/aide-proposals.ts` (405-430), `src/core/aide-views.ts` (445-465),
  `src/daemon/roster.ts` (28-33), `src/protocol/config.ts` (140-150), `src/protocol/headless.ts`
  (17-26), `src/cli/context.ts` (28-56), `src/cli/repos.ts` (25-55), `test/helpers/world.ts`
  (236-360). `grep` over `src` and `test` for `findCheckout`, `findCheckouts`, `repoMatches(`,
  `workspaceRoots`, `launchStep`, `launchRun`, `resolveRepo(`, `launches)` expectations, exact log
  expectations and `runs` view expectations.

## What was checked and holds

- **The r2 findings.** M1: "The problem, from the code" now says that the scan does not go into a
  folder with `.git`, that the nested folders of the report are never scanned, and "Out of scope"
  says no change is necessary. This is correct: `findCheckouts` returns at a folder with `.git`
  (`repos.ts:70-73`) before it reads its names. N1 to N5: done as the table at the end of the spec
  says (the wrapper tests the roots first; `rescan` adds mapped folders only with roots; the
  `realCheckouts` kit; `maxSessions: 1` in AC-12; the feature-branch sentence; the dedup of `dir`;
  the lower-case `asRepo` name; "a worktree at the same commit").
- **All callers.** `grep` finds the first-match expression only at `daemon.ts:613` (headless runs)
  and `643` (aide proposals). `findCheckouts(` is called only there, in `scanRepos`
  (`repos.ts:61`) and in `rescan` (`daemon.ts:780`). The MM-3 launch (`daemon.ts:1649`) passes the
  bare name to `mesh run`, which resolves it with `resolveRepo` by folder name; two folders named
  `vpc-node-agent` give the ambiguity error. `launchRun` is used only by the confirmed `run`
  proposal, which already passes the chosen folder. REQ-CK-2, 3 and 7 cover all of them through one
  ranked chooser in `src/daemon/repos.ts`, and AC-14 makes a return of the old expression fail.
- **Other places.** The table is right. `repoMatches(` in `src/cli/hub-commands.ts:448`,
  `src/daemon/tools.ts:283` and `455`, `src/core/offers.ts:54`, `src/core/suggest.ts:108-114`,
  `src/core/aide-views.ts:180-186` and `src/hub/service.ts` filters steps, sessions or catalog
  sources; none turns a repo into a folder. `mesh run` typed by a person (`resolveRepo`) keeps the
  ambiguity error, with a reason (`src/cli` may not import `src/daemon`). The TUI chooses no folder.
  The step claim and `mesh_done` use the session's own folder. The repo inventory is sorted and
  deduplicated (`repoInventory`), so the scan order does not change it.
- **The observed case.** Both copies are main checkouts (a `.git` folder, folder name equal to the
  repo name). `~/vpc-devel/vpc-node-agent` is at depth 1 and `~/vpc-devel/v6worktree/vpc-node-agent`
  at depth 2, so key 3 chooses the main copy with no git call. A worktree (`.git` file) or a folder
  with another name ranks after every main checkout. AC-2 (facts), AC-3 and AC-9 (real git, with
  `candidates` 3 and 2) test it, so an AC fails when the stale copy wins or is not found.
- **Code facts.** The line references point at the named code: `findCheckouts` at `repos.ts:68`,
  `names.sort()` at 82, `SCAN_DEPTH` at 15, `REPO_SCAN_MS` at 11; `handleOffer` at
  `runs.ts:518-520`, `canRun()` at 238-239, `checkout` at 550, `worktree add --detach ... HEAD` at
  596, the start log at 697; `world` at `aide-proposals.ts:422-425` (the function is already
  async); the MM-4 reservation at `daemon.ts:1638-1645` and the launch at 1649; the catalog git
  runner at 832-833; `rawAideKey` at 2902-2908; `headCommit` at `git.ts:45` (reads a worktree's git
  dir and its common dir, no process); `remoteNameForCwd` at 115; `repo.name` is lower case
  (`repo-id.ts:40-41`); `GitRun` at `roster.ts:31` has the signature of `HeadlessRunner.git`;
  `renderRuns` at `aide-views.ts:451-461`; `aide` at `config.ts:147`; `RunFile` is a plain
  `z.object`. `world.ts:243-245` makes the person folder with `git init` and no remote, and
  `world.ts:298` sets the roots to `[<dir>]` with `headless`; the new `realCheckouts` option is
  necessary and the spec says so.
- **The map.** `checkouts` is a `z.record(z.string(), z.unknown())` with `.catch(undefined)`, so a
  bad entry survives `mesh setup` (`saveConfig` writes the parsed config) and never breaks the
  other keys. Each entry is checked at each choice (exists, `.git`, `repoForCwd` matches the key and
  the query). A bad entry is logged and the ranking chooses; the reason (a moved folder must not
  stop every run of the repo) is sound. The map applies only with workspace roots, so it does not
  make a runner machine.
- **The record.** The start log names the checkout and `baseCommit`; the chooser logs the folder,
  `HEAD`, the reason and the next candidate; `checkoutPick` is in the local `run.json`, `mesh runs`
  shows the folder and the 7-character `HEAD`, and `mesh runs --json` the whole record. No hub
  field, no feature name, no migration. A 0.1.71 daemon drops `checkoutPick` and the two config
  keys, as "Rolling back" says.
- **No network.** The five git calls of REQ-CK-9 read local config and refs only. `symbolic-ref`
  with one argument reads. AC-5 checks that the recording `git` saw no other call. No remote, or no
  remote-tracking ref, gives `unknown`, which never warns and never refuses, also under `refuse`.
- **The default.** `warn` with `behind` 200 starts every run that starts today. With the dep (all
  existing headless tests), the person folder has no remote, so `remoteNameForCwd` gives none and
  the check runs no git process. The new log lines and the longer start line break no existing
  expectation: no test matches the start line or a whole log array. The only changed expectation is
  `test/update-daemon-rl33.test.ts:473`; the other `launches` expectations (`assign.test.ts:1422`,
  `2189`, `suggest.test.ts:1556`, `1594`, `1642`) are in worlds with no `headless` option, so the
  roots are `[]` and the launch still gets `svc`. No existing test renders a local run line of
  `mesh runs` with a fixed text.
- **The ACs.** Each AC names its file, its setup and an observable result. AC-3 with overlapping
  roots holds also when the recording `git` fails the `%ct` calls: `<root>/svc` has the least scan
  order. AC-12 can see that the reservation is gone (`maxSessions: 1`). AC-17 is manual, after the
  release, with the owner's approval, and changes no checkout.

## Findings

### Major

None.

### Minor

- **N1 - AC-14 conflicts with AC-1.** AC-14 says that a grep over `src` finds no `findCheckouts(`
  outside `src/daemon/repos.ts` and `Daemon.rescan`. AC-1 puts `findCheckouts` tests in
  `src/daemon/repos.test.ts`, which is in `src` and is another file. Today no test file under `src`
  calls `findCheckouts` (grep), so the conflict starts with AC-1. Fix: the grep skips `*.test.ts`
  files (or names `src/daemon/repos.test.ts` as allowed).
- **N2 - The log line rule of the wrapper is not clear.** REQ-CK-2 says "Each choice with two or
  more candidates writes one log line" and then "A choice with one candidate, or from the map,
  writes the line without `next`". Say "each choice writes one line; `next` only with two or more
  candidates", and say whether a `dep` answer logs. Also say which `repoForCwd` the `dep` branch
  uses (the daemon dep `this.deps.repoForCwd`, as the world fakes it, or the one of
  `src/daemon/git.ts`); with the world kit the two give different repos for the person folder.
- **N3 - `staleCheckout` and `mesh setup`.** A bad `staleCheckout` parses as no key
  (`.catch(undefined)`), so `mesh setup` drops it when it rewrites the file, while a bad
  `checkouts` entry is kept. This is acceptable (the daemon logs the bad value at start, and the
  default applies), but REQ-CK-5 can say it in one sentence, so that nobody reports it as a bug.

## Verdict

APPROVED. Every caller that turns a repo into a folder goes through one ranked chooser, the
observed case chooses `~/vpc-devel/vpc-node-agent` with no git call, the code facts hold, every AC
is testable, the default starts every run that starts today, and the staleness check reads only
local refs. N1 to N3 can be fixed in the implementation or in a small edit of the spec; none
changes the design.
