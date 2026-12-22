Author-role: reviewer
Verdict: APPROVED

# RL-66 spec review, round 2 of 2 (2026-12-22)

## What I reviewed
- `docs/specs/RL-66.md` at d954155, and `git diff 3669512 d954155 -- docs/specs/RL-66.md` (the round-1 fix).
- Round 1: `docs/specs/reviews/RL-66/spec-r1.md`. The earlier review `docs/specs/reviews/RL-64/spec-resume-r2.md`.
- RL-62 plan `docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md`: REQ-62-3, REQ-62-8, REQ-62-25.
- TUI source: `src/cli/tui/render.ts` (`forYouHead` line 361, group heads lines 726-733, header counter line 805),
  `src/cli/tui/layouts.ts` (`bandLines` lines 101-113), `src/cli/tui/overlays.ts` (`KEY_SECTIONS`, `KEY_LABEL_W`,
  `keyLines`, `renderKeys`, `LABELS`, `LABEL_W`, `renderSettings`), `src/cli/tui/settings.ts` (`BELL_MODES`,
  `FOR_YOU_AGES`, `CHOICES`, `SETTING_ABOUT`, `settingValue`, `cycleSetting`, `loadSettings`), `src/cli/tui/tui.ts`
  (settings status line 2337, fold-row status lines 2591 and 2595), and the tests in `src/cli/tui/` that pin these
  strings.
- `docs/guide/howto.md` lines 193-199 (Bell and Needs-you age).
- I did not read the untracked file `src/cli/tui/rl66.test.ts`, as the brief says.

## Checks I ran
- Read-only grep of every rendered `FOR YOU`, `For you` and `for you` string in `src/cli/tui/*.ts` (tests
  excluded). The hits are `render.ts` 362 and 805, `layouts.ts` 107 and 112, `overlays.ts` 21, 25, 28 and 74,
  `settings.ts` 141 and 142, `tui.ts` 2591 and 2595. REQ-NYV-1 to REQ-NYV-3 now give the new words for each hit.
  Nothing is left for the builder to choose.
- `?` overlay width: the new section label `NEEDS YOU` is 9 columns and fits `KEY_LABEL_W = 14` with a space.
  `keyLines` wraps the text to `width - 14`, and `renderKeys` cuts each line to the frame width, so the new AC-2 width
  check is testable and holds for the new text.
- Settings label column: `LABEL_W` is the longest label + 1. `Needs-you age` (13) moves it from 13 to 14, as the
  Scope note says. The value column stays `cell(value, 32)`.
- Session group head: `render.ts` draws `${it.g} ${groupCount(it.tg)}`, and `it.g` is the stage value. The Scope
  note keeps the stage value `NEEDS YOU` and the `mesh ls` output, so the colour test `it.g === "NEEDS YOU"` and
  `ls-command.ts` stay as they are. The builder changes only the drawn text.
- Stored values: `loadSettings` reads `bell` with `oneOf(BELL_MODES, …)` and `forYouAge` with
  `oneOf(FOR_YOU_AGES, …)`; `cycleSetting` cycles stored values in the order `off`, `needs-you`, `for-you`, so the
  shown labels cycle `off`, `sessions`, `all`. The spec asks for a display map only. A `tui.json` written by 0.1.82
  loads, and `"bell": "all"` loads as `off`, as before. Stored values stay safe.
- I did not run the test suite: no code changed in this round.

## Round-1 findings
1. `?` overlay label width (was BLOCKING): fixed. REQ-NYV-3 makes the section label `NEEDS YOU` and gives the new
   words of each line. AC-2 checks the line width and the space after the label column.
2. Settings status line (NON-BLOCKING): answered. REQ-NYV-3 keeps the form `<tui.json key>: <value> (saved)` and
   shows the shown label (`bell: all (saved)`). See finding 2 below.
3. Where the session head changes (NON-BLOCKING): fixed in the Scope note.
4. Fold-row status lines not in an AC (NON-BLOCKING): half fixed. REQ-NYV-3 gives the new words. AC-2 still does
   not name them. See finding 1 below.
5. Help texts without words (NON-BLOCKING): fixed. REQ-NYV-3 gives each text.
6. `"bell": "all"` and the guide (NON-BLOCKING): half fixed. REQ-NYV-3 states the behaviour and that the guide names
   each label with its stored value. No AC checks the guide. See finding 3 below.
7. Settings label column (NON-BLOCKING): fixed in the Scope note.

## Findings

1. NON-BLOCKING. AC-2 does not cover the status lines. REQ-NYV-3 names three status lines: the settings status
   (`bell: all (saved)`) and the two fold-row lines (`c Needs-you age sets the age`). They are built in `tui.ts`,
   not in a frame function, so a frame test of the layouts and overlays does not reach them. The driven-TUI harness
   of `rl60.test.ts` (`start(…)`, `s.t.frames`) can reach them. Fix at build time: add one check to the AC-2 test
   through that harness, or a check of the source strings in `tui.ts`. The builder needs no new words for this.

2. NON-BLOCKING. The settings status line mixes two vocabularies. Its form is `<tui.json key>: <value>`, but for the
   bell the value is the shown label, so `bell: all (saved)` reads as the file line `"bell": "all"`, which loads as
   `off`. The row and the status now agree, which was the aim of round-1 finding 2, and the guide names the stored
   values. The risk is low. A later row can show the row label instead (`Bell: all (saved)`).

3. NON-BLOCKING. No AC checks the guide. Scope says the bell paragraph of `docs/guide/howto.md` names `off`,
   `sessions`, `all` and their stored values. Today it names only `needs-you` and `for-you`. Fix at build time:
   the builder edits lines 193-196, and the review of the build checks the paragraph.

4. NON-BLOCKING. The Scope note names only the tests that pin the settings label column. `render.test.ts` line 1143
   pins the old `?` text `… bell, for you age, preview …`. That test must follow the new words too. This is
   obvious from REQ-NYV-3, so it does not block.

5. NON-BLOCKING. The Status section is stale. It says `Review count: fresh (round 1 is next)` and records the round-0
   fix, but not the round-1 fix of d954155. Fix: update the Status section when R2 is recorded.

## Verdict
APPROVED. The round-1 BLOCKING finding is fixed: the `?` overlay keeps its 14-column label column, and AC-2 checks the
width. Every REQ now gives its exact words, each REQ maps to AC-1 or AC-2, and the counts and formats agree with
`forYouCount`, `bandLines`, `forYouHead` and `groupCount`. The stored `tui.json` key and values do not change, so a
0.1.82 file still loads. Findings 1 to 5 are NON-BLOCKING. This is the cap round, so no finding stays open as
BLOCKING.
