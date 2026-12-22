Author-role: reviewer
Verdict: CHANGES REQUESTED

# RL-66 spec review, round 1 of 2 (2026-12-22)

## What I reviewed
- `docs/specs/RL-66.md` at 3669512.
- The prior review `docs/specs/reviews/RL-64/spec-resume-r2.md` (findings 1 to 5).
- RL-62 plan `docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md`: REQ-62-3, REQ-62-8, REQ-62-25 (and C-14).
- TUI source on the branch: `src/cli/tui/render.ts` (`forYouCount`, `forYouHead`, `headCounts`, `listHeadLine`,
  `HEAD_WORDS_MIN`, group heads at lines 726-733), `src/cli/tui/tree.ts` (`groupCount`), `src/cli/tui/layouts.ts`
  (`bandLines`), `src/cli/tui/overlays.ts` (`KEY_SECTIONS`, `KEY_LABEL_W`, `renderKeys`, `LABELS`, `LABEL_W`,
  `renderSettings`), `src/cli/tui/settings.ts` (`BELL_MODES`, `SETTING_ABOUT`, `settingValue`, `cycleSetting`,
  `loadSettings`, `saveSettings`), `src/cli/tui/tui.ts` (status lines), `src/core/stages.ts`, `src/cli/ls-command.ts`.
- `docs/guide/howto.md` lines 193-199 (Bell and Needs-you age).

## Checks I ran
- Read-only greps for every rendered `FOR YOU`, `For you` and `for you` string in `src/cli/tui/*.ts` (tests
  excluded). Rendered hits: `render.ts` 362 and 805, `layouts.ts` 107 and 112, `overlays.ts` 21, 25, 28 and 74,
  `settings.ts` 141 and 142, `tui.ts` 2591 and 2595. All are inside the text kinds REQ-NYV-3 lists.
- Computed AC-1 by hand against the code. 3 items that are not offers and 1 offer: `forYouCount` gives n = 4,
  `headCounts` gives forYou 3, offers 1, debriefs 0 (debriefs are never rows of the group, REQ-62-12). The heads,
  header (120 and 96 columns, `HEAD_WORDS_MIN` 100) and band rule of AC-1 agree with the REQs and with the code.
- Checked the stored values: `loadSettings` reads `bell` with `oneOf(BELL_MODES, …)` and `forYouAge` with
  `oneOf(FOR_YOU_AGES, …)`; `cycleSetting` cycles stored values; `saveSettings` merges. A display map in the overlay
  does not touch the file, so a 0.1.82 `tui.json` still loads.
- Width checks: the `?` overlay label column is a fixed `KEY_LABEL_W = 14`; `NEEDS YOU · DECIDE` is 18 columns.
  The settings label column is `LABEL_W` = longest label + 1; `Needs-you age` (13) moves it from 13 to 14.
- I did not run the test suite: no code changed in this round.

## Prior findings (RL-64 spec-resume-r2)
1. AC-1 counts (was BLOCKING): fixed. AC-1 now asks for `DECIDE (4) · 1 offer` and `DECIDE 4 · 1 offer · pinned`,
   which is what `forYouCount` and `bandLines` give. The head and band count is now `<r>`, not the header's `<n>`.
2. Bell labels (was BLOCKING): fixed. Three shown labels `off`, `sessions`, `all`, all different; each writes its own
   stored value; AC-2 checks the three round trips and the load of `"bell": "for-you"`. The help text has words.
3. `for your` (NON-BLOCKING): fixed. AC-2 checks whole words, case-sensitive, not followed by a letter.
4. Sub-sessions part (NON-BLOCKING): fixed. REQ-NYV-1 keeps the RL-62 group count with `· <c> sub-sessions`.
5. Header against head (NON-BLOCKING): fixed. REQ-NYV-2 says why the two counts differ.

## Findings

1. BLOCKING. The `?` overlay cannot show `NEEDS YOU · DECIDE` as a section label at its current width, and the
   spec does not say where the name goes. REQ-NYV-3 says the overlay MUST name the group `NEEDS YOU · DECIDE`. The
   obvious build renames the section label `FOR YOU` in `KEY_SECTIONS`. That label is 18 columns. `keyLines` pads
   labels to `KEY_LABEL_W = 14` and wraps the text to `width - 14`; `renderKeys` colours `l.slice(0, 14)`. With an
   18-column label there is no space between the label and the text, the accent colour cuts the label in
   `DECIDE`, and each first line is 4 columns too wide, so `cell` cuts its end. AC-2 does not see this (it checks
   only words). The builder must invent a layout: widen the label column for every section, or keep a short label.
   Fix: say it in REQ-NYV-3. For example: "the section label is `NEEDS YOU` (it fits `KEY_LABEL_W` 14), and its first
   line starts `the NEEDS YOU · DECIDE group:`"; or "`KEY_LABEL_W` becomes 19". Add to AC-2: every line of the `?`
   overlay at 80 columns is at most 80 columns wide, and the label column and the text have at least one space
   between them.

2. NON-BLOCKING. The status line after a settings change shows the stored key and value, not the shown label.
   `tui.ts` line 2337 writes `${name}: ${value} (saved)`, so choosing `all` shows `bell: for-you (saved)` and
   changing the age shows `forYouAge: 3d (saved)`. Neither matches the AC-2 words, but the row says `all` and the
   status says `for-you`; this is the same mismatch finding 2 of the prior review fixed in the row. Fix: say in
   REQ-NYV-3 that the status line names the row label and the shown value (`Bell: all (saved)`,
   `Needs-you age: 3d (saved)`), or say on purpose that it keeps the stored key and value.

3. NON-BLOCKING. The session group head changes text, but the spec does not say where. `NEEDS YOU` is the value of
   `SessionStage` in `src/core/stages.ts`, used by `groupOf`, `GROUP_ICON`, `detail` and `mesh ls`
   (`ls-command.ts` line 59). A builder who renames the stage value changes the CLI too, which is RL-64 Part B.
   Fix: one sentence in REQ-NYV-1: "the head text changes where the group head is drawn (`render.ts` group heads);
   the `SessionStage` value `NEEDS YOU` and the `mesh ls` output do not change in this row."

4. NON-BLOCKING. AC-2 names the list, band and detail layouts and the two overlays, but REQ-NYV-3 also names status
   lines. The two status lines that say `c For you sets the age` (`tui.ts` 2591, 2595) show only after ⏎ on the
   fold row in a running TUI, so a frame test from AC-2 does not reach them. Fix: add to AC-2 "the fold-row status
   lines say `c Needs-you age sets the age`", or let AC-2 also accept a check of the source strings of `tui.ts`.

5. NON-BLOCKING. Two help texts have no words in the spec. The `forYouAge` help (`settings.ts` line 142, "FOR YOU
   items older than this …") and the `?` lines "then FOR YOU" and "the first offer in FOR YOU" (`overlays.ts` line 21)
   must change, and the builder will choose the words. The risk is low, but the guide (RL-64 Part E) copies these
   words. Fix: give the new text, for example `Needs-you items older than this fold into one row (⏎ on it shows them)
   · all: none fold`, `then NEEDS YOU · DECIDE`, `the first offer in NEEDS YOU · DECIDE`.

6. NON-BLOCKING. The shown bell label `all` is not a stored bell value, but the same word is a stored `forYouAge`
   value. A user who reads the overlay and writes `"bell": "all"` into `tui.json` gets `off` with no message
   (`oneOf` falls back to the default). Scope says `howto.md` names the labels and the stored values, which helps,
   but no AC checks the guide. Fix: add to AC-2 (or to Scope as a check) that the Bell paragraph of `howto.md` names
   each label with its stored value (`sessions` = `"needs-you"`, `all` = `"for-you"`).

7. NON-BLOCKING. `Needs-you age` makes the settings label column one column wider (`LABEL_W` 13 to 14). This moves
   every value and help text of the `c` panel one column right. `t1.test.ts` line 418 still passes (it uses ` +`),
   but a test that pins exact columns can fail. Fix: one line in Scope: "the settings label column grows by one;
   tests that pin its columns are updated."

## Verdict
CHANGES REQUESTED. The prior findings 1 to 5 are all fixed, and the counts, widths and formats of AC-1 agree with the
code. Finding 1 is BLOCKING: REQ-NYV-3 asks the `?` overlay for a group name that does not fit its fixed label column,
and leaves the layout to the builder. Findings 2 to 7 do not block. Stored `tui.json` values stay safe: the change is
a display map over unchanged stored values.
