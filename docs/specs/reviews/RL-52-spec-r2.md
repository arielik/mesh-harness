Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-52 spec review, round 2

Scope: `docs/specs/RL-52.md` at 0b97c4f on `feat/checkout-rank` (Draft, revised for r1), against
the bug report of the mesh-ai session (verbatim in the spec), the task scope of the workflow, and
the code (the branch changes only `docs/`; the code is the code of `main` at 0.1.71). Reviewer:
cold reviewer, 2026-12-18. I did not write the spec. I read r1 and checked everything again.

## Runs and reads

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: up to date.
  `git diff --stat main...HEAD`: only `docs/specs/RL-52.md` and the r1 review. I did not run
  `corepack pnpm check` again: no code changed since r1, which ran it (pass).
- Read-only checks on this box (`jq` of one key, `ls`, `test -d`/`-f`, `cat` of `.git/HEAD` and
  `.git/config`; no git process, no write):
  - `workspaceRoots` is `["~/vpc-devel"]`.
  - `~/vpc-devel/vpc-node-agent/.git` and `~/vpc-devel/v6worktree/vpc-node-agent/.git` are
    folders, and `~/vpc-devel/v6worktree` has no `.git`. So both copies are candidates and main
    checkouts; the main copy is at depth 1, the stale copy at depth 2.
  - The other folders named `vpc-node-agent` (`dpu-os-and-runtime/`,
    `dpu-os-and-runtime-wt-img0123/`, `-wt-spec047/`, `-wt-spec048/`, `vpc-infra-deploy/`,
    `vpc-infra-deploy-wt-0123/`, `-wt-deploy251/`) have no `.git`, and each parent has a `.git`.
    They are not checkouts, and the scan does not go into their parents (see M1).
  - The main checkout is on `develop`, `[branch "develop"]` has `remote = origin` and
    `merge = refs/heads/develop`, and `refs/remotes/origin/` has `develop` and no `HEAD`, `main`
    or `master`. So step 2.2 of REQ-CK-4 gives `origin/develop`, as AC-17 says.
- Code reads: `src/daemon/repos.ts` (all), `src/daemon/git.ts` (all), `src/core/repo-id.ts`
  (30-50), `src/daemon/daemon.ts` (195-210, 600-660, 765-800, 825-840, 1625-1665, 2477-2490,
  2898-2912), `src/daemon/runs.ts` (30-60, 230-242, 505-560, 585-700), `src/daemon/aide-proposals.ts`
  (270-300, 405-430, 530-545), `src/core/aide-proposals.ts` (360-400), `src/core/aide-views.ts`
  (172-186, 440-470), `src/daemon/roster.ts` (25-115), `src/protocol/headless.ts` (9-45),
  `src/protocol/config.ts` (95-150), `src/cli/context.ts` (25-60), `src/cli/repos.ts` (1-55),
  `src/cli/status-commands.ts` (60-95), `src/claude/headless.ts` (205-214),
  `test/helpers/world.ts` (236-300, 337-355, 427), `test/helpers/relay-kit.ts` (99-139, 218-226),
  `test/helpers/proposal-kit.ts` (60-100), `test/update-daemon-rl33.test.ts` (459-474),
  `test/suggest.test.ts` (1544-1642), `test/assign.test.ts` (1241-1250, 1395-1422, 2170-2189); the
  docs lines of REQ-CK-10. `grep` over `src` for `findCheckout`, `repoMatches(`, `launchStep`,
  `launchRun`, `resolveRepo(` and `workspaceRoots`.

## What was checked and holds

- **The r1 findings.** M1: the chooser now scans at each choice (`findCheckouts(roots)`), and only
  `scanAgents` and `catalogPushes` read the cached order; the wrapper does not call `rescan`, so
  its comment stays true; AC-18 tests a new clone and a deleted folder with no clock advance. M2:
  the `Pr` option `realChooser` leaves the dep out at both places (`proposal-kit.ts:78-81` and
  `97`). N1 to N5: done as the table at the end of the spec says.
- **All callers.** The only first-match expressions are `daemon.ts:613` (headless runs) and `643`
  (aide proposals). The MM-3 launch (`daemon.ts:1649`) passes a name that `mesh run` resolves with
  `resolveRepo`; `launchRun` is used only by the `run` proposal; `POST /local/launch` takes a
  session from `mesh run`, not a repo. `scanAgents` and `catalogPushes` take the first checkout of
  a repo id from the cached scan. REQ-CK-2, 3 and 7 cover all of them, and AC-14 makes a return of
  the old expression fail. The table of other places is right: `mesh run` typed by a person, the
  TUI, the step claim and `mesh_done` (`findRepoRoot(s.cwd)`), offers and suggestions do not turn
  a repo into a folder.
- **The observed case.** The candidates are `~/vpc-devel/v6worktree/vpc-node-agent` (main, depth 2,
  order 0) and `~/vpc-devel/vpc-node-agent` (main, depth 1, order 1). Key 3 chooses the main copy
  with no git call. A worktree (`.git` file) or a folder with another name ranks after any main
  checkout. AC-2 (facts), AC-3 and AC-9 (real git) test it. The report's failure ("no agent
  backlog-filer") comes from `runs.ts:659`, which reads the agent file in the worktree of the
  chosen checkout, so the right choice fixes it. Overlapping roots (for example
  `~/vpc-devel/v6worktree` also as a root) give the stale copy depth 1 too; then key 4 (the newer
  `HEAD`) still chooses the main copy.
- **Code facts.** The line references point at the named code (small offsets only, for example
  the git runner of `src/claude/headless.ts` is at 211-213). `repo.name` is lower case
  (`repo-id.ts:40-41`), so `isMainCheckout` with `toLowerCase()` is right. `headCommit` reads
  through a worktree's git dir and its common dir, so `head` needs no git process.
  `RunFile` is a plain `z.object` (not strict), so a 0.1.71 daemon drops `checkoutPick`, as
  "Rolling back" says. The confirm of a proposal compares the arguments (`aide-proposals.ts:295`),
  not the line, so the warning text in the line does not make a confirm `changed`.
- **The map.** The two-way match with `repoMatches` works for a bare name key against a full id
  query and the reverse. The fall-back on a bad entry is justified and logged. The keys are
  `.optional().catch(undefined)` as `aide`, and `z.record(z.string(), z.unknown())` keeps a bad
  entry through `mesh setup`.
- **No network.** The five calls of REQ-CK-9 read only local config and refs; none fetches or
  writes. With no remote or no remote-tracking ref the result is `unknown`, which never warns and
  never refuses, also under `refuse`.
- **The default.** `warn` with `behind` 200 starts every run that starts today. The extra git
  calls go through runners that already exist; the relay-kit runner sends unknown calls to real
  git in a temp repo with no remote, so they give `unknown` and the run goes on. The existing tests
  read `gits` only through filters (`adds`, `pushes`, `removes`), so the new calls break none. The
  only expectation that changes is `test/update-daemon-rl33.test.ts:473`; the other `launches`
  expectations (`assign.test.ts:1422`, `2189`, `suggest.test.ts:1556`, `1642`) are in worlds with
  no `headless` option, so the roots are `[]` and the launch gets `svc`, as REQ-CK-7 says.
- **The record.** `checkoutPick` is in the local `run.json`, `mesh runs --json` returns the run
  files (`/local/runs`), and the decline note names no folder (MM-1). No hub field, no feature
  name, no migration.

## Findings

### Major

- **M1 - The spec says that copies nested in worktrees of other repos are candidates; the scan
  never finds them.** "The problem, from the code" (lines 72-74) says "every copy of the repo
  under the roots is a candidate: the main checkout, its worktrees, other clones, and copies nested
  in worktrees of other repos", and "Out of scope" (lines 539-540) says these copies "stay
  candidates; the ranking puts them last". `findCheckouts` (`repos.ts:71-74`) stops at a folder
  that has `.git` (a folder or a file) and does not go into it. A worktree of another repo has a
  `.git` file, so nothing below it is visited; the spec itself says so at lines 48-49. On this box
  the folders of the report (`dpu-os-and-runtime-wt-*/vpc-node-agent` and the others above) have
  no `.git`, and every parent is a checkout: none of them is a candidate. A nested copy is found
  only when it has its own `.git` and no folder above it, under the root, has one (for example
  `v6worktree/vpc-node-agent`, whose parent is a plain folder). The report's text is wrong here,
  and the spec repeats it as a fact about the code. Failure: the owner reads that the fix leaves
  nested copies in the race and asks for "a scan that skips them"; an implementer writes a test
  for a case the scan cannot produce. Fix: in lines 72-74 say "the main checkout, its worktrees,
  and other clones, also a clone inside a plain folder such as `v6worktree/`"; add one sentence
  that the folders of the report under `dpu-os-and-runtime-wt-*` and `vpc-infra-deploy*` are inside
  checkouts and are never scanned; remove or correct the last bullet of "Out of scope".

### Minor

- **N1 - The map with no workspace roots, and the dep with no roots, are not consistent.**
  REQ-CK-5 says "The wrapper of REQ-CK-2 returns undefined with no roots, so the map is not
  read". But REQ-CK-3 adds a valid mapped folder to the scan list with no such guard, so on a
  machine with no roots (under `shareSessions: me` or `all`) the inventory can get the mapped repo,
  and the hub can then offer steps that `canRun()` declines. Also, the wrapper tests
  `DaemonDeps.findCheckout` before the roots, so with the dep and `roots: []` it answers `dep`
  (tests only). Fix: say in REQ-CK-3 that `rescan` adds mapped folders only when the roots are not
  empty (or say why it adds them), and in REQ-CK-5 write "without the dep" or put the roots test
  first.
- **N2 - The kit of AC-9 and AC-18 needs a real remote on `<root>/svc`.** `World.person` makes
  `<dir>/svc` with `git init` and no remote (`world.ts:243-245`), and makes it the root
  (`world.ts:298`). The world fakes `repoForCwd` only for the daemon dep (`world.ts:427`); the
  real scan uses `repoForCwd` of `src/daemon/git.ts`, which gives undefined for that folder. So
  the "new kit option" must either make the person's `svc` a clone with an origin (and add
  `v6worktree/svc` next to it), or use `keepRoots` with a separate temp root. Say which in
  "Tests", so the AC does not pass for the wrong reason (for example `v6worktree/svc` as the only
  candidate in a variant).
- **N3 - AC-12 cannot see "the reservation is gone" without `maxSessions`.** The MM-4 reservation
  exists only when `maxSessions` is set (`daemon.ts:1638-1645`). Fix: AC-12 sets `maxSessions: 1`
  for the refuse case, so the second offer launches only if the first one removed its reservation.
- **N4 - The comparison ref of a checkout on a feature branch.** With no `<remote>/HEAD`, step 2.2
  takes the upstream of the checked-out branch before `<remote>/main`. A main checkout that the
  person left on `feat/x` (upstream `origin/feat/x`) is then compared with `origin/feat/x`, not
  with the default branch, and can look fresh. This is a fair trade for the repo of the report
  (only `origin/develop`), but REQ-CK-4 and the docs of REQ-CK-10 should say it in one sentence,
  next to "A checkout that nobody fetched ... can look fresh".
- **N5 - Small points.** (a) Overlapping roots can give the same folder twice from
  `findCheckouts` (as today); the chooser then counts it twice in `candidates`, and `next` can name
  the chosen folder. Remove repeated `dir` values before ranking. (b) REQ-CK-5: `asRepo(x) = {id: x
  lower case, name: last path segment}`; say that the name is lower case too, so a key
  `VPC-Node-Agent` matches both ways. (c) AC-5 "A worktree of the clone gives the same count as the
  clone": say "a worktree at the same commit".

## Verdict

CHANGES_REQUESTED: M1, a text fix in two places. The contract is sound: one chooser for every
caller, the observed case chooses `~/vpc-devel/vpc-node-agent` with no git call, the map, the
record and the staleness check need no network, and the default starts every run that starts
today. N1 to N5 can go in the same revision; none of them changes the design.
