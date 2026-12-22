Author-role: reviewer
Verdict: APPROVED

# RL-66 build diff review, round 1 of 2 (2026-12-22)

## What I reviewed
- `git diff 0e18cdd 49e775c` in `/home/ghost/vpc-devel/wt-rl66` (one commit, 49e775c, 19 files, +195 -66).
- The spec `docs/specs/RL-66.md` (Approved): REQ-NYV-1 to REQ-NYV-3, AC-1, AC-2, the Scope note, Scope and Out of scope.
- The spec review `docs/specs/reviews/RL-66/spec-r2.md`: NON-BLOCKING findings 1 to 5.
- Code: `render.ts` (`forYouHead`, the group head in `renderList`, `listHeadLine`), `layouts.ts` (`bandLines`),
  `overlays.ts` (`KEY_SECTIONS`, `LABELS`), `settings.ts` (`BELL_LABELS`, `SETTING_ABOUT`, `settingValue`,
  `cycleSetting`), `tui.ts` (the settings status line, the two fold-row status lines), and `docs/guide/howto.md`
  (the Bell paragraph).
- Tests: the new `src/cli/tui/rl66.test.ts`, and the changed lines of `layouts.test.ts`, `render.test.ts`, the
  snapshot, `rl60.test.ts`, `rl62-*.test.ts`, `t1.test.ts`, `t2.test.ts`, `t3.test.ts` and `tui.test.ts`.

## Checks I ran
- `corepack pnpm exec vitest run src/cli/tui` at 49e775c: 21 files passed (21), 478 tests passed (478).
- `corepack pnpm typecheck` at 49e775c: `tsc --noEmit && tsc --noEmit -p web`, no error.
- Grep of `FOR YOU`, `For you` and `for you` as whole words (`(?![A-Za-z])`) in the non-test files of
  `src/cli/tui/`. All hits are in comments (`//`, `*`, `/**`). No hit is in a string that the TUI renders.
- Grep of `settingValue` and `BELL_LABELS`: `settingValue` has one caller (`renderSettings`); `cycleSetting` and
  `loadSettings` read the stored value `s[row]`, not the label. So the cycle and the file stay on the stored values.
- I did not run the fail-first proof again. The progress file records it (5 failed, 34 passed at 0e18cdd).

## Requirement and AC check
- REQ-NYV-1: `forYouHead` writes `NEEDS YOU · DECIDE (<r>[, <k> older])…`; the rest of the head is unchanged. The
  session group head is `NEEDS YOU · SESSIONS` plus `groupCount`, and only in the drawn text: the stage value
  `it.g` and its colour test stay `NEEDS YOU`, as the Scope note says. Met.
- REQ-NYV-2: the header counter reads `decide (<n>)` from 100 columns and `decide <n>` under 100. Counts and colours
  do not change. The band rule reads `NEEDS YOU · nothing waits on you` and `NEEDS YOU · DECIDE <r>… · pinned`. Met.
- REQ-NYV-3: the settings label `Needs-you age`, both help texts, the `?` section label `NEEDS YOU` and its four
  changed phrases, and the two fold-row status lines all have the exact words of the spec. The bell row and the
  status line show `off`, `sessions`, `all`; the stored values and the key `forYouAge` do not change. Met.
- AC-1: `test_RL66_AC1_heads_header_band` checks both heads, the header at 120 and 96 columns, no `for you` at either
  width, and both band rules, with the numbers of the AC (2 sessions, 3 items, 1 offer). Met.
- AC-2: `test_RL66_AC2_no_old_name_and_bell_labels` checks the three layouts at three widths, `keyLines`,
  `renderKeys` and the settings panel with the cursor on each row (so each help text is drawn), with a whole-word
  pattern that does not match `for your`. It checks `Needs-you age`, the three bell labels (all different), that
  each step of the cycle writes its own stored value, that a 0.1.82 file (`"forYouAge": "3d"`, `"bell": "for-you"`)
  loads, the `?` overlay width and the space at column 14. Met.

## spec-r2 NON-BLOCKING findings
1. Status lines: taken. `rl60.test.ts` now pins both fold-row lines in full, and `t1.test.ts` pins
   `bell: all (saved)` through the driven TUI.
2. Status-line vocabulary: kept as the spec says (`bell: all (saved)`). No action was due.
3. Guide: taken. The Bell paragraph names `off`, `sessions` (`needs-you` in the file), `all` (`for-you`), says to
   write the stored value, and says that `all` in the file gives `off`. This is correct: `loadSettings` reads `bell`
   with `oneOf(BELL_MODES, …)`. The AC-2 test also checks the paragraph.
4. `render.test.ts` `?` line: taken (`… bell, Needs-you age, preview …`).
5. Spec Status section: taken; it now records R2 and the round-1 fix.

## Old tests that changed
Each changed old test checks the same thing as before with the new words: the head, the header counter, the band
rule or the session group head. No assertion was removed. Two old assertions became stronger (`rl60.test.ts` now
pins the full status lines). The snapshot changes in two lines only: the header counter and the session head.

## Scope
The diff touches only the TUI labels, the TUI tests, the howto Bell paragraph and the RL-66 progress file. No code
identifier, no `tui.json` key or value, no `mesh ls` output and no hub or daemon file changes.

## Findings

1. NON-BLOCKING. `rl66.test.ts` line 476 checks the space at column 14 of `keyLines(120)` only when the first 14
   characters are not blank. That holds for every label line today, so the check is real. But the AC-2 overlay-width
   check uses `l.length`, not the visible width. With `color: false` the two are the same, so the check is correct
   here. Fix (optional): use `visibleWidth` so that the check stays true if a later test turns colour on.

2. NON-BLOCKING. In `settings.ts`, `BELL_LABELS` sits between `BELL_MODES` and `type BellMode`, so the constant
   and its type are split. Fix (optional): move `BELL_LABELS` after `type BellMode` and type it as
   `Record<BellMode, string>`.

3. NON-BLOCKING. Some test names and comments still say `For you` (for example `rl60.test.ts`
   `test_RL60_age_setting_in_tui: … changing For you in c …`) and `t3.test.ts` line 329 checks both `NEEDS YOU` and
   `NEEDS YOU · DECIDE`, where the second string contains the first. These are not rendered text and are out of
   the AC-2 scope. Fix (optional): rename at the next touch of those files.

## Verdict
APPROVED. REQ-NYV-1 to REQ-NYV-3 and AC-1 and AC-2 are met. No string the TUI renders says `FOR YOU`, `For you` or
`for you`. The stored `tui.json` key `forYouAge` and the bell values `off`, `needs-you` and `for-you` load and save
unchanged. The tests are one per AC, not tautological, and the changed old tests check what they checked before.
The howto Bell paragraph is correct. Nothing outside the scope changed. The TUI tests (478 of 478) and the
typecheck pass. All three findings are NON-BLOCKING.
