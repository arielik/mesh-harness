Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-45 diff review, round 2

Scope: `git diff origin/main...HEAD` on `feat/aide-session` at facf1ec (the whole release
`aide-session`: the red tests 579ef92 to df01d65, the H3 parts fe7f9b9 to b85ee67, the H5 TUI merge
6a68892 with its fixes e152291 to 19d9ad9, and the fixes of round 1, 5b03279 to facf1ec). Checked
against `docs/specs/RL-45.md` (approved 2026-12-16) and the plan `docs/plans/2026-12-16-aide.md`
(5.1, 5.2, 5.3, 5.5, C-9, section 8). Also judged: the recorded tmux run
`docs/specs/reviews/RL-45-tmux-run.md`. Read first: `RL-45-diff-r1.md` and `RL-45-diff-tui-r1.md`
to `r3.md`. I checked their claims again and did not take them as given. Reviewer: cold reviewer,
2026-12-17.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at facf1ec: **green**, exit 0. Lint clean; typecheck clean (`tsc` and
  `tsc -p web`); boundaries "no dependency violations found (279 modules, 1104 dependencies
  cruised)"; tests 232 files (230 passed, 2 skipped), 3925 passed, 125 skipped, 0 failed; build
  complete. Round 1: 3919 passed. The 6 new tests are the tests of r1 N1 (1) and N2 (5). Baseline
  `main`: 209 files, 3491 passed, 122 skipped.
- **Fail-first.** A detached worktree at df01d65 (the last red commit) under the scratchpad,
  removed after. `vitest run` of the eight files that the red commits add or change (the H3 and
  H4 files; the TUI files had their own fail-first in RL-45-diff-tui r1 to r3): 7 files fail, 88
  tests fail, 263 pass. Each RL-45 `describe` of the red commits has failures:
  `proc-ancestry.test.ts` AC-16 (4); `session-state.test.ts` AC-21 (2); `aide-asks.test.ts` AC-2
  (4), AC-18 (1); `suggest.test.ts` AC-15 (2); `schemas.test.ts` AC-25 (1); `docs-rl45.test.ts`
  REQ-AS-13 (2); `aide-session.test.ts` AC-1 (5), AC-2/AC-16 (3), AC-3 (8), AC-4 (8), AC-5 (5),
  AC-6 (1), AC-7/AC-12 (7), AC-15 (2), AC-17 (1), AC-18 (4), AC-20 (2), AC-21 (1), AC-22 (4), AC-23
  (7), AC-24 (5), AC-26 (4), AC-27 (5). `aide-cli.test.ts` passes there (its RL-44 AC-19 row is
  replaced, as the spec says). This is the same result as round 1.
- **Tests after the red commits.** `git diff df01d65 HEAD -- '*.test.ts' test/helpers` changes only
  `test/aide-session.test.ts`: 99 lines added, 4 removed. The 4 removed lines are an import and the
  AC-22 folders, which move out of the config folder for r1 M1. No assertion is removed or made
  weaker.
- **Mutation probes** (a detached worktree at facf1ec under the scratchpad, one change at a time,
  removed after):

  | Change to the implementation | Tests run | Result |
  |---|---|---|
  | `status()` gives `preflight` also with the aide off (r1 N1) | `aide-session` | 1 red (`test_AC10_aide_off_no_preflight_and_no_probe`) |
  | the `Stop` delivery ignores `stop_hook_active: true` (r1 N2 a) | `aide-session` | 1 red |
  | `idleMoment` without the `idle` and `suspended` checks (r1 N2 b) | `aide-session` | 4 red |
  | `idleMoment` without only the `suspended` check | `aide-session` | 2 red |
  | `idleStop` without the idle-moment check (r1 N2 c) | `aide-session` | 2 red |
  | `aideFolderInState` back to the relaxed form of b85ee67 (r1 M1) | `aide-session`, `aide-cli` | 1 red (`test_AC22_refusals_write_nothing`) |
  | the ask text check allows U+009B | `aide-asks`, `aide-session` | 1 red |
  | the ask text check allows U+2028 and U+2029 | `aide-asks`, `aide-session` | 1 red |
  | the agent label is not cleaned by `clean` | `aide-asks`, `aide-session` | 1 red |
  | `ASK_LIMITS.agentHour` 10 to 11 | `aide-asks`, `aide-session` | 1 red |
  | `ASK_LIMITS.hour` 30 to 31 | `aide-asks`, `aide-session` | **0 red** (N1) |
  | `killAideWindow` does not check `windowName` | all | 1 red |
  | `AIDE_ENV_UNSET` without `MESH_AIDE` | `src/claude`, `aide-session` | 3 red |
  | `mesh aide log` and `--wait` text not through `stripUnsafe` | `aide-session`, `aide-cli` | 2 red |
  | TUI `cleanLines` not through `stripUnsafe` | `src/cli/tui` | 4 red |
  | `suggest` does not skip `role: "aide"` | `suggest` | 1 red |

## What was checked and holds

- **r1 M1, fixed.** `src/protocol/fs.ts` is equal to `main` again: `aideFolderInState` refuses a
  folder equal to or inside `stateDir` or `configDir`, with no exception (C-9, REQ-AS-1, REQ-AS-2
  check 6). The AC-22 tests use a sibling folder of the root, and a new assertion refuses a folder
  inside the config folder when the config folder holds the state folder. The probe shows that this
  assertion fails with the relaxed form. "Deviations" says that `src/protocol/fs.ts` is not changed.
- **r1 N1, fixed.** `test_AC10_aide_off_no_preflight_and_no_probe` reads `GET /local/aide` twice
  with the aide off: no `preflight`, no `tmux` call, and no `claude --version` call after the one
  read at daemon start (the daemon's own record). The probe turns it red.
- **r1 N2, fixed.** One test for the continued `Stop` (AC-1), two for the restart at an idle moment
  (busy, suspended; AC-3) and two for `idleStop` (busy, suspended; AC-4). Each probe turns them red.
- **r1 N3, fixed.** "Deviations" names `src/store/db.ts` and the missing
  `src/daemon/aide-supervisor.test.ts`; "Tests" points to it.
- **r1 N4, fixed.** One exported `inSession(pid, sessions)` in `src/daemon/aide-supervisor.ts`. The
  route `GET /local/in-session` and the ask origin both call it, so they cannot disagree. The
  `ancestors` import leaves `daemon.ts`.
- **The rest of round 1** holds at facf1ec: start (REQ-AS-2), window and C-9 (`aideWindowArgv`,
  `CLAUDE_CONFIG_DIR`, the deny rules, `killAideWindow` only for a window named `aide` with
  `-S <socket>`), end, stop and crash (REQ-AS-3, REQ-AS-4), restart, asks and the envelope
  (REQ-AS-5, REQ-AS-6), turns and texts (REQ-AS-7, REQ-AS-14), role and hub (REQ-AS-10), commands
  (REQ-AS-12). The commits after round 1 change only `fs.ts`, the shared `inSession`, the tests
  and the spec.
- **Plan 5.3.** No aide tool, executor or proposal action is added. The restart envelope names
  only the existing `aide_notes` tool.
- **Plan 5.5.** Every envelope starts with `MESH: ` and its first line holds no ask text
  (`askEnvelope`, the AC-18 property test). The ask text refuses control and hidden characters and
  strips nothing. An agent ask is quoted with `> ` lines and marked as data. Asks have limits per
  queue, hour and origin. A suspended or busy session is never typed into (`planDelivery`). Answers
  and questions reach the terminal only through `stripUnsafe` (CLI) and `cleanLines` (TUI), and
  `--json` through `jsonSafe`. `source: "tui"` gives origin `person` without proof; the spec says
  so (REQ-AS-5 "best effort", C-3), and the guide says the mark is best effort.
- **C-9 confinement.** The argv after the binary is RL-44's C-9 argv; the window removes the
  `AIDE_ENV_UNSET` names; the working folder is never inside `stateDir` or `configDir` (r1 M1 fix).
- **TUI after the merge.** The three findings of RL-45-diff-tui r3 stay fixed: one zod-checked
  `aideNotes()`; `cleanLines` calls `stripUnsafe` per line (the probe turns 4 tests red); the
  refusal of `y` is in "Deviations" and says `enlarge the terminal`. The TUI suites pass unchanged
  in the full check.
- **Boundaries.** `pnpm boundaries` is clean. `proc-ancestry.ts` is in `src/claude`; the shared
  `inSession` is in `src/daemon` and imports `ancestors` from `src/claude`.
- **Names (plan section 8).** The only names of other projects in the added lines are the test
  fixture repos `vpc-node-agent` and `proto-defs`, which `main` already uses
  (`src/cli/show.test.ts`, the render snapshot), and the review texts that quote them. No product
  name of a downstream integration is added.
- **Docs.** `docs/guide/aide.md` "The aide in tmux" and the `install.md` lines say what REQ-AS-13
  asks: setup flags, tmux and the daemon's `PATH`, start on first use and `start: "up"`, the trust
  question, `t` and `T`, restarts, `idleStop`, crashes, `mesh kill` only for a suspended aide, the
  best-effort session mark, the environment of a tmux server that the daemon starts, and that the
  texts stay on this machine. `test/docs-rl45.test.ts` checks them.

## The recorded tmux run (AC-19)

`RL-45-tmux-run.md` is unchanged since round 1 (b85ee67). The isolation is good: its own
`TMUX_TMPDIR`, config, state and Claude folder, a free port, no hub, and nothing left after the run.
The parts that it records pass: `mesh setup --aide on`, `mesh doctor`, `mesh aide status` with the
preflight line, the start on first use, the session `mesh` with the windows `mesh` and `aide`, the
`--wait --timeout` exit 3, `mesh aide log`, and `mesh aide stop` (window closed, queued asks
`dropped`).

The scratch Claude folder has no login, so Claude stopped at its first-run screens and the aide
never bound. So none of the AC-19 steps after the binding ran. I did not run them either: this box
has no Claude config with a login other than the person's own, and the run rule forbids the
person's Claude files. See M1.

## Findings

- **M1 (major, open from r1 M2) - AC-19 is not met: the recorded tmux run has no answer.** No
  commit after round 1 addresses it, and no owner waiver is recorded in the spec or in a review.
  AC-19 asks for: `t` in the TUI asks "what is on me", the window `aide` starts (the trust question
  answered when shown), the answer shows in `T`, the notice shows, Enter on the `AIDE` row jumps to
  the pane, `mesh aide restart` writes a note and starts a new session, and `mesh aide stop` closes
  the window. The run records only the start, the layout, `--wait` without an answer, `log` and
  `stop`; it asks from `mesh aide ask`, not from `t`. The spec ("Who builds what") names H5 as the
  author of the run; the file says "developer (H3)". Scenario: the release goes out and the first
  real answer path (paste of the envelope into a real Claude pane, the `Stop` capture, the notice,
  the restart with a note) has run only against a fake tmux and a fake Claude. Fix: run AC-19 with
  a scratch Claude config that the person logs in once, and record each AC-19 step with its output
  in `RL-45-tmux-run.md`. Or the owner records in writing (in the spec "Deviations" or a review
  file) that AC-19 is waived or moved to the release step for this release.
- **N1 (minor, new) - the limit of 30 asks an hour has no test.** REQ-AS-5 step 3 says 429
  `ask-rate` after 30 asks in the last hour. The probe that sets `ASK_LIMITS.hour` to 31 passes
  every test. AC-18 names only the sixth queued ask and the eleventh `agent` ask, so this is a gap
  in the tests, not in the AC. Fix: one `askRateError` case in `src/daemon/aide-asks.test.ts`
  (`lastHour: 30` gives the error for `person`, `29` gives none).
- **N2 (minor, new) - the run file states a file mode that it does not show.**
  `RL-45-tmux-run.md` says "the files are mode 0600" under an `ls -l` command, but the output lists
  only the names. Fix: give the `ls -l` output (or `stat -c '%a %n'`) when the run is recorded
  again for M1.

## Declared choices

Accepted, as in round 1: the state machine tests run through the real daemon and a fake tmux; the
`closed` state of RL-44 for a turn closed by a typed prompt; the refusals of a start keep their
reason in memory only. Accepted: the AC-10 test allows the one `claude --version` read at daemon
start, because it is the daemon's own record and not an aide check.

## To close

M1 fixed (the AC-19 run recorded with an answer, the `T` panel, the notice, the jump, the restart
and the stop), or waived by the owner in writing. N1 and N2 fixed or answered. `corepack pnpm
check` green again after the fixes.
