Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-45 diff review, round 1

Scope: `git diff origin/main...HEAD` on `feat/aide-session` at b85ee67 (the whole release
`aide-session`: the H3 parts fe7f9b9 to b85ee67, the red tests 579ef92 to df01d65, and the H5 TUI
merge 6a68892 with its fixes e152291, 05183b5, 53d07fa, 19d9ad9). Checked against
`docs/specs/RL-45.md` (approved 2026-12-16) and the plan `docs/plans/2026-12-16-aide.md` (5.1, 5.2,
5.3, 5.5, C-9, section 8). Also judged: the recorded tmux run `docs/specs/reviews/RL-45-tmux-run.md`.
Read first: `RL-45-diff-tui-r1.md` to `r3.md` (no `RL-45-diff-r*.md` exists before this one).
Reviewer: cold reviewer, 2026-12-17.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` on b85ee67: exit 0. lint clean; typecheck clean; boundaries "no dependency
  violations found (279 modules, 1104 dependencies cruised)"; tests 232 files (230 passed, 2
  skipped), 3919 passed, 125 skipped, 0 failed; build complete. Baseline `main`: 209 files, 3491
  passed, 122 skipped.
- Fail-first: a detached worktree at df01d65 (the last red commit; every implementation commit comes
  after it). `vitest run` of the eight test files that the red commits add or change: 7 files fail,
  88 tests fail, 263 pass. Each RL-45 `describe` of the red commits has failures: `aide-asks.test.ts`
  AC-2 (4) and AC-18 (1); `proc-ancestry.test.ts` AC-16 (4); `session-state.test.ts` AC-21 (2);
  `suggest.test.ts` AC-15 (2); `schemas.test.ts` AC-25 (1); `docs-rl45.test.ts` REQ-AS-13 (2);
  `aide-session.test.ts` AC-1 (5), AC-2/AC-16 (3), AC-3 (8), AC-4 (8), AC-5 (5), AC-6 (1), AC-7/AC-12
  (7), AC-15 (2), AC-17 (1), AC-18 (4), AC-20 (2), AC-21 (1), AC-22 (4), AC-23 (7), AC-24 (5), AC-26
  (4), AC-27 (5). `aide-cli.test.ts` passes there (its RL-44 AC-19 row is replaced, as the spec says).
  The worktree was removed after the run.
- No test file and no test helper changed after the red commits: `git diff df01d65 HEAD --
  '*.test.ts' test/helpers` is empty.
- Mutation probes (a scratch worktree at b85ee67, removed after), each run against
  `test/aide-session.test.ts`:
  - `nextAsk` delivers any ask during a restart: 7 tests fail. Good.
  - `ended()` ignores `end_requested`: 1 test fails. Good.
  - the `Stop` delivery does not take the lower origin: 1 test fails. Good.
  - `deliver` also types for `stop` and `wait`: 43 tests fail. Good.
  - `status()` gives `preflight` with the aide off: 0 fail (N1).
  - the `Stop` delivery ignores `stop_hook_active: true`: 0 fail (N2).
  - `idleMoment` without the `idle` and `suspended` checks: 0 fail (N2).
  - `idleStop` without the idle-moment check: 0 fail (N2).
  - `src/protocol/fs.ts` back to `main`: 2 tests fail, both AC-22 (M1).

## What was checked and holds

- **Start (REQ-AS-2).** `startSupervised` is the only start path. The checks run in the order of the
  spec (config, off, down for `ask`/`up`/`crash`, live or pending of either mode, tmux, claude,
  folder, back-off). A failed check writes nothing: `aide-session.db` is made only at step 1
  (`sess(true)`). One start promise; a second call joins it. The ticket route refuses while a
  supervised launch is pending or a start runs (`ticketBlock`). The pending timer and the
  placeholder end follow the spec (`sweep`, `committed`). `start: "up"` runs after the first
  reconcile and is refused in `down`.
- **Window and C-9.** `aideWindowArgv` keeps the C-9 argv after the binary and removes the names of
  `AIDE_ENV_UNSET`; `CLAUDE_CONFIG_DIR` is set to the daemon's value, or removed with `-u`.
  `openAideWindow` makes the session `mesh` (window `mesh` with `<meshCommand> tui`, key `m`) only
  when it does not exist. `killAideWindow` passes `-S <socket>` and kills only a window named `aide`.
  The deny rules still name `stateDir`, `configDir` and both Claude folders.
- **End, stop, crash (REQ-AS-3, REQ-AS-4).** `end_requested` is written before the first signal;
  SIGCONT for a suspended session; the grace wait; the window kill; a running turn becomes `failed`.
  `killSuspended` calls `beforeKill` after the RL-39 checks. The crash list, `down` and `restartAt`
  are stored. The back-off is 1, 5, 15 minutes, then `down`. `mesh aide stop` clears `restartAt`
  and keeps `down`. The lost-launch rules (kill the old window when named `aide`, no signal) hold.
- **Restart.** Triggers in the spec order; only at an idle moment; the notes ask first; only the
  notes ask is delivered until the new binding; the notes turn's `Stop` reply is `{}`; the notes
  turn's origin and `after[]` come from the delivered turns only; 2-minute limit.
- **Asks and the envelope (REQ-AS-5, REQ-AS-6, plan 5.5).** The text check refuses the control
  characters, the hide set, U+2028 and U+2029, and strips nothing. Every envelope starts with
  `MESH: ` and its first line holds only the cleaned label of the asking session (RL-43 `clean`
  removes line breaks). The rate limits are 5 queued, 30 an hour, 10 `agent` an hour. Asks go only
  to a supervised aide. Delivery uses `planDelivery`: no paste into a suspended or busy session. A
  `Stop` delivery is skipped when `stop_hook_active` is true, so no chain of `Stop` replies.
- **Turns and texts (REQ-AS-7, REQ-AS-14).** Answers are cut to exactly 8000 code points. Turns of a
  terminal aide store their texts. `turnsToday` counts delivered turns only. Texts are kept for the
  newest 50 turns; orphan rows are deleted at start. `aide-session.db` has its own migration list,
  mode 0600, and is made only by a write. `DAEMON_MIGRATIONS` and `AIDE_MIGRATIONS` do not change.
- **Role and hub (REQ-AS-10).** `role` is set at the binding in the same step, moved at a duplicate
  merge, removed at `lost`, `superseded` and `expired`, kept on an ended record. `findSession("aide")`
  prefers the live role session. The `Stop` rule keeps the aide `idle`. `sessionMetadata` copies
  `role`; `suggest` skips it. The OpenAPI document changes only by `role`.
- **Forbidden set (plan 5.3).** No aide tool, executor or proposal action is added. The restart
  envelope names only the existing `aide_notes` tool.
- **Commands (REQ-AS-12).** `ask`, `start`, `stop`, `restart`, `log`, the `status` fields, the
  `doctor` line, `mesh aide` showing a running supervised aide (`select-window` then
  `attach-session -t =mesh` with `-S`, or `jumpToPane` on the same server). Every text written to
  the terminal goes through `stripUnsafe` line by line; `--json` uses `jsonSafe`.
- **TUI after the merge.** The three findings of RL-45-diff-tui r3 are fixed: one zod-checked
  `aideNotes()`, `mesh aide notes` uses `instructionDecide`, `cleanLines` calls `stripUnsafe` per
  line (r3 M1); the refusal of `y` is in "Deviations" (r3 N1); the text says `enlarge the terminal`
  (r3 N2). The TUI suites pass unchanged.
- **Boundaries and names.** `pnpm boundaries` is clean; `proc-ancestry.test.ts` imports nothing
  from `src/daemon`. The only names of other projects in the added text are the test fixture repos
  that `main` already uses (accepted in RL-45-diff-tui r1); no product name of a downstream
  integration is added.
- **Docs.** `aide.md` "The aide in tmux" and the `install.md` lines say what REQ-AS-13 asks.
  `operations.md` is a release step and is not expected here.

## Findings

- **M1 (major) - the folder check of C-9 is relaxed to fit a test.** `src/protocol/fs.ts:82-88`
  (`aideFolderInState`) now allows a folder inside `configDir` when `stateDir` is inside
  `configDir`. The plan (C-9: "The working folder is `aide.cwd`, never inside these folders") and the
  spec (REQ-AS-1, REQ-AS-2 check 6; RL-44 REQ-AD-6) say inside `configDir` is refused, with no
  exception. The spec does not record the change, and `src/protocol/fs.ts` is not in the list of
  files of "Deviations". The probe shows the cause: with the `main` version of the function, only
  the two AC-22 tests fail, because `withCli` (`test/helpers/aide-session-kit.ts:370`) sets
  `MESH_CONFIG_DIR` to the test root and the tests give `--aide-dir` folders inside that root. The
  change also applies to the RL-44 ticket route (`src/daemon/aide.ts:615`) and `mesh doctor`.
  Scenario: a person with `MESH_CONFIG_DIR=~/.mesh` and `MESH_STATE_DIR=~/.mesh/state` runs
  `mesh setup --aide on --aide-dir ~/.mesh/work`; it is accepted, and the aide runs with its
  working folder beside `credentials.json` and `daemon.json`. Only the deny rule then stands between
  the aide and those files. Fix: restore `aideFolderInState` of `main`, and change the AC-22 test
  setup so that the aide folders are outside `configDir` (for example a sibling folder of the root,
  or `MESH_CONFIG_DIR=<root>/cfg`). Record the test change in the commit. If the owner wants the
  relaxation, it goes into the spec first, with its reason.
- **M2 (major) - AC-19 is not met: the recorded tmux run has no answer.** AC-19 asks for a run where
  `t` in the TUI asks "what is on me", the answer shows in `T`, the notice shows, Enter on the
  `AIDE` row jumps to the pane, `mesh aide restart` writes a note and starts a new session, and
  `mesh aide stop` closes the window. `RL-45-tmux-run.md` records only the start, the window layout,
  the `--wait` timeout, `log` and `stop`. Claude stopped at its first-run screens (the scratch
  config had no login), so the aide never bound. No AC-19 step after the binding was run: no
  answer, no `T` panel, no notice, no jump from the `AIDE` row, no restart, and the trust question
  was not seen. The spec also names H5 as the author of the run; the file says "developer (H3)".
  Fix: run AC-19 again with a Claude config that has a login, and record each step of AC-19 with
  its output. If the run rule (no user or global Claude files) does not allow a logged-in config,
  the owner decides how to give one (a scratch config that the person logs in once) or records that
  AC-19 is waived for this release.
- **N1 (minor) - the daemon part of AC-10 has no test.** AC-10 says: with the aide off,
  `GET /local/aide` has no `preflight`, and the fake `tmuxVersion` and `claude --version` are not
  called (REQ-AS-9, review r1 N10). The probe that gives `preflight` always passes all tests. The
  TUI tests use a fake client, so they cannot see it. Fix: a test in `test/aide-session.test.ts` with
  `enabled: false` that reads `GET /local/aide` and counts the fake dep calls.
- **N2 (minor) - three guards of AC-1, AC-3 and AC-4 have no test that fails when they break.** The
  probes pass all tests when (a) a `Stop` with `stop_hook_active: true` still gets the next ask
  (AC-1 "with `stop_hook_active` not true"; without the guard, each continued `Stop` takes one more
  ask, so a chain of asks runs in one Claude turn); (b) the idle moment does not check `idle` and
  `suspended` (AC-3 "at the next idle moment"); (c) `idleStop` does not wait for an idle moment
  (AC-4, REQ-AS-3 "End at an idle moment"). The helper `stopHook(a, said, active)` already has the
  flag, but no test sets it. Fix: one test per guard.
- **N3 (minor) - the spec's test and file lists do not match the diff.** The spec's "Tests" and
  "Implementation plan" step 6 name `src/daemon/aide-supervisor.test.ts` (the state machine with a
  fake clock). It does not exist; AC-3, AC-4, AC-20 and AC-23 are tested through the daemon in
  `test/aide-session.test.ts`, which is acceptable. `src/store/db.ts` (`loadSqlite`,
  `openSyncDbNow`) and `src/protocol/fs.ts` (M1) are changed but are not in the "Files not in the
  plan's LC-4 list" entry. Fix: record both in "Deviations".
- **N4 (minor) - two copies of the ancestor walk.** `Daemon.inSession` (`src/daemon/daemon.ts`,
  the route) and `AideSupervisor.inSession` (`src/daemon/aide-supervisor.ts:651`, the origin of an
  ask) do the same walk. A later change to one (LC-5 uses the route for `mesh proposal confirm`) can
  make the route and the ask origin disagree. Fix: the route parses the pid and calls one shared
  function.

## Declared choices

Accepted: the state machine tests run through the real daemon and a fake tmux, not a pure
supervisor test (N3 asks only that the spec says so). Accepted: `closeTurns` by a typed prompt
writes RL-44's `closed` state, which REQ-AS-7 reads as `answered`. Accepted: the refusals of a
start keep their reason in memory only (REQ-AS-9 "writes nothing").

## To close

M1 and M2 fixed, or M2 waived by the owner in writing. N1 to N4 fixed or answered. `corepack pnpm
check` green again after the fixes.
