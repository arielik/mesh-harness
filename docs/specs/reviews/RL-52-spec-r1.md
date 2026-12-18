Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-52 spec review, round 1

Scope: `docs/specs/RL-52.md` at 9028496 on `feat/checkout-rank` (Draft, 2026-12-18), against the
bug report of the mesh-ai session (verbatim in the spec), the task scope of the workflow, and the
code at 9028496 (the same code as `main` at 0.1.71, `52a3058`; the branch changes only the spec).
Reviewer: cold reviewer, 2026-12-18. I did not write the spec. No earlier review of RL-52 exists.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: up to date.
- `corepack pnpm check` on the branch: pass. 256 test files (253 passed, 3 skipped), 4505 tests
  (4376 passed, 129 skipped). The spec changes no code.
- Read-only checks on this box (`stat`, `cat` of `.git` files; no git process, no write):
  - `~/vpc-devel/vpc-node-agent/.git` and `~/vpc-devel/v6worktree/vpc-node-agent/.git` are both
    folders. Both have the origin `.../internal/vpc-node-agent.git`. `v6worktree` has no `.git`.
    So both copies are main checkouts by the spec's term; the main copy is at depth 1 and the stale
    copy at depth 2 under the root `~/vpc-devel`. Key 3 (depth) chooses the main copy.
  - Remote-tracking refs: the main checkout has only `refs/remotes/origin/develop` (loose and
    packed) and no `origin/HEAD`, `origin/main` or `origin/master`. The stale copy has
    `origin/HEAD -> origin/develop`. Of the 37 checkouts at depth 1 under `~/vpc-devel`, 15 have
    `origin/HEAD`, 14 more have `origin/main` or `origin/master`, and 8 have none of the three.
- Code reads: `src/daemon/repos.ts` (1-90), `src/daemon/git.ts` (1-136), `src/core/repo-id.ts`,
  `src/daemon/daemon.ts` (195-210, 595-660, 765-800, 820-840, 1625-1660, 1840-1860, 2895-2912),
  `src/daemon/runs.ts` (30-60, 233-240, 500-560, 585-610, 640-665, 690-700),
  `src/daemon/aide-proposals.ts` (410-430, 530-545), `src/core/aide-proposals.ts` (365-400),
  `src/core/aide-views.ts` (175-185, 440-470), `src/daemon/roster.ts` (25-115),
  `src/protocol/headless.ts` (9-40), `src/protocol/config.ts` (95-150), `src/cli/context.ts`
  (25-60), `src/cli/repos.ts` (25-53), `src/cli/mesh-commands.ts` (780-792), `src/up.ts` (150-170),
  `src/claude/headless.ts` (205-213), `src/cli/status-commands.ts` (29, 70-95),
  `.dependency-cruiser.cjs`, `test/helpers/world.ts` (104, 150, 256, 298, 335-360),
  `test/helpers/proposal-kit.ts` (55-100), `test/helpers/relay-kit.ts:222`,
  `test/update-daemon-rl33.test.ts` (406-475), `test/suggest.test.ts` (1498-1560),
  `src/daemon/repos.test.ts` (1-45); docs line references of REQ-CK-10.

## What was checked and holds

- **Code facts.** The line references point at the named code: `findCheckouts` at
  `repos.ts:68` with `names.sort()` at 82, `SCAN_DEPTH` at 15 and `exists(join(dir, ".git"))` at
  71; the two first-match expressions at `daemon.ts:612-613` and `642-643`; `handleOffer` at
  `runs.ts:519-520`, `checkout` in the run at 550, `worktree add --detach ... HEAD` at 596, the
  start log at 697; `world` at `aide-proposals.ts:422-425`; the `run` case at
  `core/aide-proposals.ts:371-395`; the confirmed launch at `aide-proposals.ts:536-541` and
  `up.ts:156-167`; the MM-3 launch at `daemon.ts:1649`; `resolveRepo` at `cli/repos.ts:33-53`;
  `repoMatches` at `repo-id.ts:46-49`; `catalogPushes` and `scanAgents` in `roster.ts`;
  `RunFile.checkout` and `baseCommit` in `headless.ts`; `renderRuns` at `aide-views.ts:451-461`;
  `DaemonConfig` at `config.ts:98-148` with `aide` at 147; `rawAideKey` at `daemon.ts:2902-2908`;
  the catalog `git` runner at `daemon.ts:833`; the 120 s headless `git` timeout; `asRepo` at
  `aide-views.ts:180`; `fakeCheckout`, `fakeWorktree` and the `node:child_process` mock in
  `repos.test.ts`; the docs lines of REQ-CK-10. The "no agent backlog-filer" failure of the report
  comes from `runs.ts:659`, which reads the agent file in the worktree of the chosen checkout, so
  the chooser fixes it. Exceptions: M2 (a test kit), N4 (a test the spec does not name).
- **All callers.** `grep` finds `findCheckouts(` only at `repos.ts:61`, `daemon.ts:613`, `643` and
  780, and `findCheckout(` only at `runs.ts:519` and `aide-proposals.ts:424`. REQ-CK-2 replaces the
  two first-match expressions, REQ-CK-7 adds the MM-3 launch (it passed only a name), and REQ-CK-3
  orders the scan that `scanAgents` and `catalogPushes` read. AC-14 makes a return of the old
  expression fail. The table of other places is right: `mesh run` typed by a person
  (`resolveRepo`, also for the `--add-dir` repos of a design goal at `mesh-commands.ts:788-790`),
  the TUI, the step claim and `mesh_done` (`findRepoRoot(s.cwd)`), offers and suggestions do not
  turn a repo into a folder, or the person chose the folder. `src/cli` may not import
  `src/daemon`, and only `src/claude`, `src/mux` and `src/cli` may spawn; the chooser takes an
  injected `GitRun`, so no boundary rule breaks.
- **The observed case.** The ranking takes `~/vpc-devel/vpc-node-agent` (main, depth 1) over
  `~/vpc-devel/v6worktree/vpc-node-agent` (main, depth 2), with no git call. Worktrees (`.git`
  file) and folders whose name is not the repo name rank after any main checkout. AC-2 has the
  case with facts only, and AC-3 and AC-9 with real git.
- **The map.** The match rule of REQ-CK-5 in both directions, with `repoMatches`, works for a key
  that is a bare name and a query that is a full id, and the reverse; a key of another host does
  not match. The fall-back on a bad entry is justified (a moved folder must not stop all runs of
  the repo) and logged. `z.record(z.string(), z.unknown())` keeps a bad entry through
  `mesh setup`; zod is 4.6, which has the two-argument `record`. `.catch(undefined)` follows the
  `aide` key. A 0.1.71 daemon strips both keys (`z.object`), as "Rolling back" says.
- **No network.** The calls are `git log -1`, `git rev-parse --verify -q` and
  `git rev-list --count`; none fetches or writes. `remoteNameForCwd` reads the config file. A git
  worktree reads the refs of its common dir. The spec says what happens with no remote and with no
  remote-tracking ref (unknown: no warning, no refusal).
- **The default.** `warn` with `behind` 200 does not stop a run, and an unknown count never stops
  one, also under `refuse`. The reasons in REQ-CK-4 are sound. The decline note of a refusal names
  no folder (MM-1). Except M1, no run that starts today stops.
- **The record.** `checkoutPick` is local (`run.json`), `mesh runs --json` returns the run files
  (`runs.list()`), and `renderRuns` shows the folder and the 7-character `HEAD`. No hub field, no
  feature name, no migration. The rollout and the roll-back hold.
- **`assignments: launch` with no roots.** The `dcast` world of `test/suggest.test.ts:1498-1512`
  has no `headless` option, so its roots are `[]` (`world.ts:256`) and the launch gets `svc`, as
  REQ-CK-7 says.

## Findings

### Major

- **M1 - The chooser reads a scan that can be 5 minutes old; today it scans at each choice.**
  REQ-CK-2 gives `Daemon.chooseCheckout` the `scan` of `this.rescan().checkouts`. `rescan`
  (`daemon.ts:776-785`) keeps its result for `REPO_SCAN_MS` (300 000 ms, `repos.ts:11`). Today
  `daemon.ts:613` and `643` call `findCheckouts` at each offer and each proposal check. Failure:
  a person clones `svc` under a root and, within 5 minutes, asks the aide to start a session in
  `svc`, or a step of `svc` is offered to this machine by name. Today the clone is found. With
  the spec the cached scan has no `svc`: the proposal fails `repo-unknown`, and the offer is
  declined `repo svc is not on this machine`. The reverse also changes: a folder that the person
  moved or deleted stays in the cache, it is chosen, `worktree add` fails, and the run ends "did
  not start" where today the offer is declined and the hub can offer it elsewhere. Also, under
  `shareSessions: steps` the comment of `rescan` says the scan never runs; the chooser now runs
  it (the result stays local, but the comment and REQ-CK-3 must say so). Fix: the chooser scans
  at each choice, as today (`findCheckouts(roots)` and `orderCheckouts`; the scan reads only
  folders and costs little), and REQ-CK-3 keeps the cached order only for `scanAgents` and
  `catalogPushes`. Or: use the cache, and scan again when it has no candidate or the chosen folder
  has no `.git`. Add one AC: a clone made after the first scan is chosen at once.
- **M2 - AC-13 says that a proposal with no `checkoutOf` uses the real chooser; the kit always
  sets the dep.** `test/helpers/proposal-kit.ts:78-81` sets `findCheckout` on the daemon deps in
  every `Pr`, and line 97 passes it again with `headless`. With `checkoutOf` unset the dep
  returns `k.p.repoDir` for `svc`, so the wrapper of REQ-CK-2 answers `why: "dep"` and never
  ranks. The AC as written cannot show that the proposal names `<root>/svc` and not
  `<root>/v6worktree/svc`. The section "Tests" names a kit option only for `test/helpers/world.ts`.
  Fix: add a `Pr` option (for example `realChooser: true`) that leaves `findCheckout` out of the
  deps and sets roots that hold `v6worktree/svc` and `svc` (real clones, as AC-9), and name it in
  AC-13 and in "Tests".

### Minor

- **N1 - The default-branch ref misses the repo of the report.** REQ-CK-4 tries
  `refs/remotes/<remote>/HEAD`, then `main`, then `master`. On this box the main checkout of
  `vpc-node-agent` has only `origin/develop` (its branch is `develop`), so the check gives
  `unknown` for the repo that the report is about; 8 of the 37 checkouts at depth 1 have none of
  the three refs. `git remote set-head -a` needs the network, so the person cannot easily add
  `origin/HEAD`. The check then does nothing where it matters, and AC-17 will show
  `behind count unknown`. Fix: after `<remote>/HEAD`, try the upstream of the checked-out branch
  (`git rev-parse --verify -q @{upstream}^{commit}`, and its name with
  `git rev-parse --abbrev-ref @{upstream}`; both read only local config and refs), then `main`
  and `master`. Add the calls to REQ-CK-9, a case to AC-5 (a branch `develop` that tracks
  `origin/develop`, no `origin/HEAD`), and say in AC-17 which ref the log names.
- **N2 - REQ-CK-4 does not say how it names the branch of `<remote>/HEAD`.** AC-5 and AC-10 expect
  `ref: "origin/main"` when `origin/HEAD` points at `origin/main`. `git rev-parse --verify` gives a
  commit id, not a name, and REQ-CK-9 lists a closed set of three calls. Fix: read the symbolic
  ref (`git symbolic-ref -q refs/remotes/<remote>/HEAD`, read-only, or the loose file in the
  common dir: a symbolic ref is never in `packed-refs`), strip `refs/remotes/`, and use
  `<remote>/HEAD` when it is not symbolic. Add it to REQ-CK-9.
- **N3 - REQ-CK-6 does not name the `git` runner of the check in `HeadlessRuns`, and the map
  does not help a machine with no roots.** `RunsDeps` has `runner.git` (120 s); say that the check
  uses it (or a new dep). `canRun()` (`runs.ts:238-239`) declines every offer when
  `workspaceRoots` is empty, and the proposal keeps `world.workspaceRoots.length ? ... :
  undefined` (`aide-proposals.ts:424`) and `no-workspace-roots` (`core/aide-proposals.ts:372`).
  REQ-CK-8 writes `world.checkout = choice?.dir` with no guard. Say whether the guard stays (a
  `checkouts` map alone does not make a runner machine) and write it in REQ-CK-5 and the docs of
  REQ-CK-10.
- **N4 - An existing test changes with REQ-CK-7 and the spec does not name it.**
  `test/update-daemon-rl33.test.ts:459-474` (`test_AC11_no_launch_while_held`) uses a headless
  person (`relay-kit.ts:222`, so the `findCheckout` dep is set and the roots are `[<dir>]`) with
  `assignments: launch`, and expects `launches` to be `[{repo: "svc", ...}]` (line 473). With
  REQ-CK-7 the wrapper answers `why: "dep"` with `p.repoDir`, so the launch gets the folder and the
  test fails. AC-16 then cannot pass with no test change. Fix: name the change of this
  expectation (the folder `p.repoDir`) in "Tests", next to the `suggest.test.ts:1556` note.
- **N5 - Small text points.** AC-4: say that the clone the two worktrees come from is outside the
  roots (else it is a main candidate and wins). REQ-CK-3: "Checkouts with no repo keep their place
  after the others" says two things; say "after all checkouts with a repo, in scan order". AC-17:
  the expected line is `checkout of <query>: <dir> at ...` (no space before the colon).

## Verdict

CHANGES_REQUESTED: M1 and M2. The ranking, the scope of callers, the map, the record and the
no-network rule are right. M1 needs the chooser to scan at each choice (or to rescan on a miss),
and M2 needs a kit option so that AC-13 tests the real chooser. N1 is minor by the rules of this
review, but without it the staleness check gives `unknown` on the repo of the report; I advise to
fix it in the same revision.
