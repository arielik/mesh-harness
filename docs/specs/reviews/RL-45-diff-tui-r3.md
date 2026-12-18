Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-45 diff review (H5, the TUI part), round 3

Scope: `git diff origin/feat/aide...HEAD` on `tui/aide-session` at e748b74 (merge base e7a46e6)
against `docs/specs/RL-45.md` (REQ-TU-1 to REQ-TU-8, AC-8 to AC-14 and the TUI parts of AC-12) and
`docs/plans/2026-12-16-aide.md` (5.2, 5.3, 5.5, C-9, section 8). The commits after review r2 are
66532ad (the fix of r2 N2) and e748b74 (the tests of r2 N2 and N3). Reviewer: cold reviewer,
2026-12-16. I read reviews r1 and r2 first and checked their claims again.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at e748b74: **red**, exit 1. Lint clean; typecheck exit 0; `boundaries`: no
  dependency violations (253 modules, 963 dependencies cruised). Tests: 221 files (6 failed, 214
  passed, 1 skipped); 3857 tests (70 failed, 3664 passed, 123 skipped). `build` did not run.
  - 69 failures are the RL-44 LC-2 red tests that the base e7a46e6 brings, the same five files as in
    r1 and r2: `src/claude/aide.test.ts` (4), `src/store/aide-store.test.ts` (1),
    `test/aide-cli.test.ts` (23), `test/aide-daemon.test.ts` (39), `test/docs-rl44.test.ts` (2).
  - 1 is `test/up-rl33.test.ts` (a 30 s timeout under load), the same test as in r2.
  - The branch adds 5 tests to r2 (3852 to 3857) and no failure.
- The TUI and client tests: `vitest run src/cli/tui src/cli/client.test.ts`: 4 files, 138 passed.
- **Merge probe.** `origin/feat/aide` is now at 96b5c5a (LC-2 approved in `RL-44-diff-lc2` r2, and
  the LC-3 red tests). A detached worktree at `origin/feat/aide`, then `git merge e748b74`: no text
  conflict, but `tsc --noEmit` fails with the same three errors as in r2:
  `src/cli/client.ts(100,9)` and `(238,9)` TS2393 (two `aideNotes()`), and `src/cli/tui/tui.ts(534,7)`
  TS2322 (the untyped RL-44 `aideNotes()` reply is given to the typed panel state). See M1.
- Fail-first of the r2 fixes: the tests of e748b74 on the code of 8b0890c (the code that r2
  reviewed), in a detached worktree under the scratchpad (removed after): 2 failed, 136 passed. The
  2 are the N2 tests (`render.test.ts` "r2 N2 ..." and `tui.test.ts` "N2: a confirm line taller than
  the terminal ..."). The three N3 tests pass there, as they must: r2 found that code correct and the
  tests missing.
- Mutation runs at e748b74 (one change at a time, against `src/cli/tui` and
  `src/cli/client.test.ts`):

  | Change to the implementation | Result |
  |---|---|
  | the turns 404 sets `OLD_AIDE_DAEMON` at every read (r2 N3, green in r2) | 1 red |
  | the turn list is not cleared on a failed turns read (r2 N3, green in r2) | 1 red |
  | the panel header in `tui.ts` built without `panelHeader` (r2 N3, green in r2) | 1 red |
  | the `y` guard in `tui.ts` does not pass `out.rows` (r2 N2) | 1 red |
  | `aideLayout` does not pass `v.height` to `confirmLines` (r2 N2) | 2 red |
  | `confirmRoom` ignores the height (r2 N2) | 2 red |

  The rows of r2 (the `confirmFits` guard, the AC-9 `y`, AC-13, the cleaning) were not run again;
  the code they cover did not change after r2 except `confirmFits` and `confirmLines`, which the
  rows above cover.

## What was checked and holds

- **r2 N2, fixed.** `confirmRoom(height)` is `min(6, height)`. `confirmFits(text, width, height)`
  and `confirmLines(text, width, id, height)` use it; `aideLayout` passes `v.height`, and the `y`
  guard in `tui.ts` passes `out.rows ?? 30`, the same value that the panel gets as `height`. The
  footer is the end of the panel and the layout keeps its last `height` lines, so a confirm line of
  at most `height` lines is shown in full. A height of 0 refuses `y`. `n` still rejects. The render
  test checks that at 80 columns and 5 rows the first line `Keep standing instruction i7: "word`
  stays and `y keep` is not offered; at 6 rows it is.
- **r2 N3, fixed.** One `tui.test.ts` case per part: a status set after the first 404 read stays
  (`i4 rejected`, no `OLD_AIDE_DAEMON`); a failed turns read removes the turns of an earlier read
  and shows `No questions yet. Press t to ask.`; the `o` panel's frame has `\x1b[2m · aide 0`. The
  three mutations that stayed green in r2 now turn red.
- **The fixes of r1** (M1, M2, N2 to N5) as r2 found them. No other behaviour changed.
- **REQ-TU-1 to REQ-TU-8 and AC-8 to AC-14**, as r1 and r2 found them. AC-13 "unchanged": no line of
  an existing test or snapshot is removed. The new test that sets `process.stdout.rows` to 5 goes
  through the `start()` helper, which puts `columns` and `rows` back after the test.
- **Boundaries and ownership.** Only `src/cli/client.ts`, `src/cli/tui/*`, their tests, the
  snapshot and the r1 and r2 review files change. `boundaries` is clean.
- **Plan 5.3, 5.5, C-9.** The TUI adds no action of the forbidden set. Its only effects are the ask
  and `instruction-decide` after a person's `y` or `n`. After the r2 N2 fix, `y` keeps only a text
  that the panel shows in full at that width and that height (5.5). Nothing here builds or changes
  the launch (C-9) or the envelope.
- **Names.** No downstream product name is added. The workspace names in the diff are the fixture
  repos `vpc-node-agent` and `proto-defs` in test text, which `main` already uses.
- **Docs.** The diff has no docs part; REQ-AS-13 is H3's. AC-19 (the recorded tmux run) comes after
  the merge into `feat/aide-session` and is open.

## Findings

- **M1 (major, open from r2 M1) - the check is red, and the branch does not compile when it is
  merged with `feat/aide`.** No commit after r2 addresses it. The base is still e7a46e6, with the
  69 LC-2 red tests and no LC-2 code. LC-2 is now approved on `origin/feat/aide`
  (`RL-44-diff-lc2` r2), so the condition of the spec ("cut from `feat/aide` once LC-2 is merged
  there") is met. The merge probe gives the same three typecheck errors as in r2. Fix, as r2 said:
  merge `origin/feat/aide` into `tui/aide-session` (no force-push needed); keep one `aideNotes()`,
  the zod-checked one; decide with H3 for RL-44 `aideStatus()` and `aideDecide()` beside `aide()`
  and `instructionDecide()`; make `cleanLines` call `stripUnsafe` per line (r1 N1; `render.ts:603`
  to `606` still say it waits for the merge). Then run `corepack pnpm check` again. Note: the merge
  now also brings the LC-3 red tests (292a216, 96b5c5a). If they stay red on `feat/aide`, record in
  the next round which failures are LC-3's, so that the check of this branch can be read.
- **N1 (minor, open from r2 N1) - the spec does not record the refusal of `y`.** REQ-TU-3 says the
  confirm line is at most 6 lines "so the full text is visible before `y`". The code refuses `y`
  with the status `not decided: i<id>; the text does not fit; ...` when the line does not fit the
  width, and since 66532ad also the height. Neither `docs/specs/RL-45.md` on this branch nor on
  `origin/spec/aide`, `origin/feat/aide` or `origin/main` says so. Fix: an entry in "Deviations"
  (or an amendment of REQ-TU-3 by the spec owner) that names the refusal, its two causes (width and
  height) and its text.
- **N2 (minor, new) - on a short terminal the refusal tells the person to widen it.**
  `confirmTooLongText` (`render.ts:710`) says `the text does not fit; widen the terminal or run:
  mesh aide notes --confirm i<id>`. Since 66532ad the cause can be the height: at 80 columns and 5
  rows a 6-line text is refused, and a wider terminal helps only if it makes the text shorter than 5
  lines. The way out (`mesh aide notes --confirm`) is correct. Fix: say `enlarge the terminal` (or
  name both: `widen or heighten the terminal`), and change the test strings that match it.

## Declared choices

Accepted: `confirmRoom` as the one place that limits the confirm line by height; the `y` guard and
the layout use the same `out.rows ?? 30`. The choices accepted in r1 and r2 stay accepted.

## To close

M1 fixed (the branch merged with `feat/aide`, one `aideNotes()`, `cleanLines` through
`stripUnsafe`, the check green or each remaining failure named as an LC-3 red test of the base).
N1 and N2 fixed or answered. AC-19 is recorded after the merge into `feat/aide-session`.
