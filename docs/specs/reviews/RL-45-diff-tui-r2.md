Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-45 diff review (H5, the TUI part), round 2

Scope: `git diff origin/feat/aide...HEAD` on `tui/aide-session` at 8b0890c (merge base e7a46e6)
against `docs/specs/RL-45.md` (REQ-TU-1 to REQ-TU-8, AC-8 to AC-14 and the TUI parts of AC-12) and
`docs/plans/2026-12-16-aide.md` (5.2, 5.3, 5.5, C-9, section 8). The commits after review r1 are
5936676 (the fixes of M1, N1, N2, N3, N5) and 8b0890c (the tests of M1, M2, N2, N3, N4, N5).
Reviewer: cold reviewer, 2026-12-16. I read review r1 first and checked each of its claims again.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at 8b0890c: **red**, exit 1. Lint clean; typecheck exit 0; `boundaries`: no
  dependency violations (253 modules, 963 dependencies cruised). Tests: 221 files (6 failed, 214
  passed, 1 skipped); 3852 tests (70 failed, 3659 passed, 123 skipped). `build` did not run.
  - 69 failures are the RL-44 LC-2 red tests that the base e7a46e6 brings, the same five files as in
    r1: `src/claude/aide.test.ts` (4), `src/store/aide-store.test.ts` (1), `test/aide-cli.test.ts`
    (23), `test/aide-daemon.test.ts` (39), `test/docs-rl44.test.ts` (2).
  - 1 is `test/up-rl33.test.ts` (a timeout under load). Alone: 8 of 8 pass.
  - The branch adds 10 tests to r1 (3842 to 3852) and no failure.
- The TUI and client tests: `vitest run src/cli/tui src/cli/client.test.ts`: 4 files, 133 passed.
- **Merge probe.** `origin/feat/aide` now has the LC-2 code (0736927 to 7b78e2f). A detached
  worktree at `origin/feat/aide`, then `git merge 8b0890c`: the merge has no text conflict, but
  `tsc --noEmit` fails: `src/cli/client.ts(100,9)` and `(238,9)` TS2393 duplicate function
  implementation (`aideNotes()`), and `src/cli/tui/tui.ts(534,7)` TS2322. With the RL-44
  `aideNotes()` (merged lines 98 to 102) deleted and no other change, `corepack pnpm check` on the
  merge is **green**: exit 0; `boundaries` 264 modules, 1014 dependencies; 224 files passed, 1
  skipped; 3780 tests passed, 123 skipped, 1 todo; build done. See M1.
- Fail-first of the r1 fixes: the tests of 8b0890c on the code of 668ebce (the code that r1
  reviewed), in a detached worktree under the scratchpad (removed after): 9 failed, 124 passed. The
  9 are the M1 tests (3 in `render.test.ts`, 2 in `tui.test.ts`), the N5 tests (2), N3 (1) and N2
  (1), each on its assertion or on the missing export. The M2 and N4 tests pass there, as they
  must: r1 found the code correct and the tests missing.
- Mutation runs at 8b0890c (one change at a time, against `src/cli/tui` and
  `src/cli/client.test.ts`):

  | Change to the implementation | Result |
  |---|---|
  | no `confirmFits` guard before `y` (r1 M1) | 2 red (the two M1 `tui.test.ts` cases) |
  | the guard uses width 1000 | 2 red |
  | `confirmLines` with no way-out tail | 2 red |
  | `confirmFits` allows 7 lines | 2 red |
  | `confirmId` not passed to the layout | 1 red |
  | `if (prompt && key !== "t" && key !== "T")` (r1 M2) | 1 red (AC-13) |
  | `daemonErrorText` does not clean (r1 N2) | 1 red |
  | the turns 404 not handled (r1 N3) | 1 red |
  | `aideSession` without `role` (r1 N4) | 1 red |
  | `panelHeader` never dim (r1 N5) | 2 red |
  | `cleanLines` a no-op (r1, AC-12) | 3 red |
  | `y` sends `reject` (r1, AC-9) | 1 red |
  | the turns 404 sets the status at every read, not once (r1 N3) | **green** |
  | the turn list is not cleared on a failed turns read | **green** |
  | the panel header in `tui.ts` built without `panelHeader` (r1 N5) | **green** |

  The first runs were in a worktree that another session then also used; I ran the three green rows
  and two red rows again in a new worktree, with the same results.
- Probe of the confirm line (a test file that calls `renderAide`, removed after): a 300-character
  instruction at 80 columns wraps to 5 lines and fits. At a height of 4 rows the panel shows the
  last 4 of them, so the first line (`Keep standing instruction i4: "word …`) is not shown, and `y`
  still keeps. See N2.

## What was checked and holds

- **r1 M1, fixed.** `confirmFits(text, width)` is true only when the wrapped confirm line has at
  most 6 lines. `y` is refused when it is false (status `not decided: i<id>; the text does not fit;
  widen the terminal or run: mesh aide notes --confirm i<id>`); `n` still rejects; any other key
  cancels. The render and the guard use the same width (`out.columns ?? 100`). The way out exists:
  RL-44 `mesh aide notes --confirm` takes `i3` (RL-44 REQ-AD-13, `src/cli/aide-commands.ts` on
  `feat/aide`). The forget form uses the target's text, cleaned. Tests at 60 columns (words) and
  80 columns (300 wide characters) press `y` and expect no `instructionDecide`.
- **r1 M2, fixed.** The AC-13 test types `t` and `T` as single keys in the say prompt and in the
  `ask aide: ` prompt; the mutation of r1 now turns it red.
- **r1 N1, answered.** `cleanLines` says in its comment that it becomes `stripUnsafe` per line at
  the merge. Accepted; see M1 for when.
- **r1 N2, fixed.** Every daemon error text that reaches the status line goes through
  `daemonErrorText` (`cleanLine`): the ask, the turns read, the decide.
- **r1 N3, fixed.** A 404 with no code from the turns read gives `OLD_AIDE_DAEMON` once and an empty
  turn list. The "once" part has no test (N3).
- **r1 N4, fixed.** A test finds the aide by `role` with no `sid` in `aide()`, and by
  `SessionsResponse.aide`.
- **r1 N5, fixed.** `panelHeader` makes the aide part dim on every panel, and the aide panel's
  header uses it with the width cut. The wiring in `tui.ts` has no test (N3).
- **r1 N6.** Informational; no change needed now (LC-6 widens the turn schema).
- **REQ-TU-1 to REQ-TU-8**, as r1 found them; the fixes change no other behaviour. AC-13 "unchanged":
  no line of an existing test or snapshot is removed.
- **Boundaries and ownership.** Only `src/cli/client.ts`, `src/cli/tui/*`, their tests and the
  snapshot change, plus the r1 review file. `boundaries` is clean.
- **Plan 5.3, 5.5, C-9.** The TUI adds no action of the forbidden set. Its only effects are the ask
  and `instruction-decide` after a person's `y` or `n`; after the fix `y` keeps only a text that the
  person can see in full at that width (5.5). Nothing here builds or changes the launch (C-9) or the
  envelope.
- **Names.** No downstream product name is added. The workspace names in the diff are the fixture
  repos `vpc-node-agent` and `proto-defs` in test text, which `main` already uses.
- **Docs.** The diff has no docs part; REQ-AS-13 is H3's. AC-19 (the recorded tmux run) comes after
  the merge into `feat/aide-session` and is open.

## Findings

- **M1 (major) - the check is red, and the branch does not compile when it is merged with
  `feat/aide`.** The base e7a46e6 has the LC-2 red tests (69 failures) and not the LC-2 code. The
  spec ("Who builds what") cuts this branch from `feat/aide` after LC-2 is there, and LC-2 is now
  on `origin/feat/aide`. A merge of the two has no text conflict, so nothing warns, but the result
  does not typecheck: both RL-44 (`client.ts:100` after the merge, untyped) and this diff
  (`client.ts:238`, zod-checked) add `DaemonClient.aideNotes()`. Fix: merge `origin/feat/aide` into
  `tui/aide-session` (no force-push needed) and keep one `aideNotes()`, the zod-checked one. The
  probe shows that this one deletion makes the check green (224 files, 3780 passed). In the same
  merge: decide for RL-44 `aideStatus()` and `aideDecide()` beside `aide()` and
  `instructionDecide()` (two methods per route; keep them for H3's callers or point the callers at
  the typed methods, with H3), and make `cleanLines` call `stripUnsafe` per line (r1 N1). If the
  branch must wait for LC-2's own review, record that and run the check again after the merge.
- **N1 (minor) - the r1 M1 fix changes REQ-TU-3, and the spec does not say so.** REQ-TU-3 says the
  confirm line is at most 6 lines "so the full text is visible before `y`". The code now refuses
  `y` with a new text when the line does not fit. This keeps the intent of REQ-TU-3, but r1 asked to
  record it. Fix: an entry in the spec's "Deviations" (or an amendment of REQ-TU-3 by the spec
  owner) that names the refusal and its text.
- **N2 (minor) - on a very short terminal the confirm line loses its first lines, and `y` still
  keeps.** `aideLayout` (`src/cli/tui/render.ts`, the last `return`) keeps the last `height` lines
  of the footer when the head does not fit. `confirmFits` checks only the width. A 6-line confirm
  line on a terminal of 5 rows or fewer shows no `Keep standing instruction i<id>: "` start; a 5-line
  one at 4 rows or fewer. (A status line above it is cut first.) The risk is low (such a terminal is rare), but the rule of 5.5
  is "the full text is visible before `y`". Fix: also refuse `y` when the confirm lines and the
  status line do not fit in the rows that the layout keeps for the footer, and add a test.
- **N3 (minor) - three parts of the r1 fixes have no test.** Three mutations stay green (table
  above): the turns 404 status is set at every read (it then overwrites, every 2 s, a status such as
  `asked the aide`); the turn list is not cleared when the turns read fails; the panel headers of
  `o`, `p`, `m`, `g` are built without `panelHeader`. Fix: one `tui.test.ts` case per part (a status
  set after the first 404 read stays; the turns of an earlier read are gone after a failed read; the
  `o` panel's frame has `\x1b[2m · aide 0` with colour).

## Declared choices

Accepted: `confirmFits`, `confirmLines` and `confirmTooLongText` in `render.ts`; the refusal text
names `mesh aide notes --confirm i<id>`; `n` stays allowed on a text that does not fit (a reject
adds nothing); `daemonErrorText` as the one cleaner of error texts; `panelHeader` with a width cut
for the aide panel. The choices accepted in r1 stay accepted.

## To close

M1 fixed (the branch merged with `feat/aide`, one `aideNotes()`, the check green). N1 to N3 fixed or
answered. AC-19 is recorded after the merge into `feat/aide-session`.
