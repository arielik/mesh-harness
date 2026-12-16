Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-45 diff review (H5, the TUI part), round 1

Scope: `git diff origin/feat/aide...HEAD` on `tui/aide-session` (1c0fd4b, ad8f8ec, ed2e950, d0961cb,
2a39a3f, 41c354e; merge base e7a46e6) against `docs/specs/RL-45.md` (REQ-TU-1 to REQ-TU-8, AC-8 to
AC-14 and the TUI parts of AC-12) and `docs/plans/2026-12-16-aide.md` (5.2, 5.3, 5.5, C-9, section
8). Files: `src/cli/client.ts`, `src/cli/tui/columns.ts`, `render.ts`, `tui.ts`, their tests and the
render snapshot. Reviewer: cold reviewer, 2026-12-16. No earlier `RL-45-diff-tui` review exists.

## Runs (Node 24.22.2, pnpm 12.16.1)

- `corepack pnpm check`: **red**. Lint clean; typecheck exit 0; `boundaries`: no dependency
  violations (253 modules, 963 dependencies cruised). Tests: 221 files (6 failed, 214 passed, 1
  skipped); 3842 tests (70 failed, 3649 passed, 123 skipped). `build` did not run.
- The 70 failures:
  - 69 are the RL-44 LC-2 red tests that the spec merge e7a46e6 brought: `src/claude/aide.test.ts`
    (4), `src/store/aide-store.test.ts` (1), `test/aide-cli.test.ts` (23), `test/aide-daemon.test.ts`
    (39), `test/docs-rl44.test.ts` (2). At the merge base e7a46e6, in a detached worktree, the same
    five files give 69 failed of 69. This diff adds no failure and changes none of these files.
  - 1 is `test/up-rl33.test.ts` `test_upgradeHeld_follows_the_lock_in_the_state_dir` (a 30 s
    timeout under load). Alone it passes: 8 of 8.
  - So the check is red for a reason outside this diff: the branch is cut from the spec merge, not
    from `feat/aide` after LC-2 is merged there, as "Who builds what" says. It cannot be green before
    LC-2 is merged. This review cannot give APPROVED while the check is red.
- The TUI and client tests: `vitest run src/cli/tui src/cli/client.test.ts`: 4 files, 123 passed.
- Fail-first (H5 wrote the tests with the code). A detached worktree at 41c354e under the scratchpad
  (removed after); 28 mutations of the implementation, each run against `src/cli/tui` and
  `src/cli/client.test.ts`. 26 turn a test red, each on the named behaviour:
  `cleanLines` as a no-op (AC-12, 2 tests); no role copy in `withAideRole` (AC-14); no baseline, and
  a notice while the panel is open (AC-10); the prompt keeps control characters, and no 4000 cap
  (AC-8); `y` sends `reject`, and another key decides (AC-9); `t` with the aide off opens the
  prompt (AC-8); a 404 with no code is not "no aide" (AC-13); no `aide()` read every 5 s (AC-10); no
  502 on a bad reply (REQ-TU-1); no `AIDE` group, and an ended aide in `AIDE` (AC-14); the header
  part never dim, and no working part (AC-10); `wrapText` does not break a long word (REQ-TU-8); the
  confirm line not capped (AC-9); the top line does not jump (AC-11); an empty value posts (AC-8);
  source `cli` (AC-8); `o` keeps the panel open (AC-9); the header shown with the aide off (AC-10);
  no old-daemon text on a 404 post (REQ-TU-2); `since` always sent (REQ-TU-1); the hints always name
  `t` and `T` (AC-10). Two stay green: see M2 and N4.
- Probe of the confirm line (a script that calls `instructionConfirmText` and `wrapText`): see M1.

## What was checked and holds

- **REQ-TU-1.** The seven methods go through `call` (5 s) and parse with zod; `z.object` drops
  unknown keys; a reply that does not parse is `DaemonHttpError` 502; a refusal keeps status and
  code. `AideState` is the union of REQ-AS-9. The RL-45 fields of `aide()` are optional, so an RL-44
  reply parses (tested). The schemas of `aide()`, `aideNotes()` and `instructionDecide()` match
  RL-44 REQ-AD-13 and REQ-AD-15. The block is marked for the merge with RL-44.
- **REQ-TU-2.** `t` is a third prompt kind, after the confirm, prompt and picker branches and before
  the panel branches; it opens on the list and on `o`, `p`, `m`, `g` and `T` (the prompt takes the
  panel's last line). Enter posts `aideAsk(trim, "tui")`; empty sends nothing; Esc and Ctrl+C
  cancel; control characters of a chunk are dropped, a tab is a space, a key sequence adds nothing;
  the value stops at 4000 code points; Backspace removes one code point. The refusal texts are the
  ones of the spec.
- **REQ-TU-3.** The panel reads `aide()` every second and the turns and notes every 2 s while open;
  closed, `aide()` is read with the offers every 5 s. The timers stop on close, on a jump and on
  quit, and start again after a jump. `o`, `p`, `m`, `g` close it. The state line, the pending
  entries, the turn lines (`#<id> <hh:mm> <origin> <source or pane> <state>[ · read: …]`, `Q:`, the
  answer or `(waiting)`, `(working <n>s)`, the reason) and the footer are as specified; the view
  opens at the end; `j`, `k`, PgUp and PgDn scroll; the cursor is kept inside the list when it
  shrinks. The confirm sends the id of the entry that the line shows (fields, not a list index at
  `y` time).
- **REQ-TU-4.** The header part, `dim` at 0 on the list, the hints only with an aide, the notice
  with the baseline, 10 s, not while the panel is open, and cleared when `T` opens.
- **REQ-TU-6.** `Group` is `SessionStage | "AIDE"`; `SESSION_STAGES` in core is unchanged; `detail`
  uses `sessionStage`, so other rows do not change; `ICON.AIDE` is `◆`. The plain `mesh ls` line
  gets `aide` through `groupOf` (`src/cli/mesh-commands.ts:418`, no change to that file).
- **REQ-TU-7.** Answer, question, reason, source, views, pack names and instruction texts pass
  `cleanLines` before `wrapText` or `cell` measures them. The AC-12 test feeds the seven sequences of
  the spec and finds none in the panel text.
- **REQ-TU-8.** `wrapText` is pure, splits on line breaks, breaks at spaces, breaks a long word
  inside by `cpWidth`, keeps empty lines, gives `[""]` for an empty text.
- **AC-13 "unchanged".** No line of an existing test or snapshot is removed; only the import line of
  `render.test.ts` gains names.
- **Boundaries and ownership.** Only `src/cli/client.ts`, `src/cli/tui/*` and their tests change.
  `render.ts` imports only types from `client.ts`. `boundaries` is clean.
- **Plan 5.3, 5.5, C-9.** The TUI adds no action of the forbidden set; its only effect besides the
  ask is `instruction-decide` after a person's `y`. Nothing here builds or changes the launch (C-9)
  or the envelope. Asks are plain text with no control character before they leave the TUI.
- **Names.** No downstream product name is added. The only workspace name in the diff is the
  fixture repo `vpc-node-agent` in test text, which `main` already uses in 10 test files.
- **Docs.** The diff has no docs part; REQ-AS-13 (`aide.md`, `t`, `T`) is H3's. AC-19 (the recorded
  tmux run) comes after the merge into `feat/aide-session` and is open.

## Findings

- **M1 (major) - the confirm line of a standing instruction can hide part of the text, and `y`
  still keeps it.** `src/cli/tui/render.ts:754` cuts the wrapped confirm line at 6 lines, and
  `src/cli/tui/tui.ts` accepts `y` whatever was cut. REQ-TU-3 says "at most 6 lines, so the full
  text is visible before `y`"; plan 5.5 makes the `y` on a standing instruction a control against
  prompt injection. An instruction may have 300 characters (RL-44 REQ-AD-13). Probe results (lines
  of the wrapped confirm line, 6 shown):
  - 300 ASCII characters in words: 60 columns 8 lines; 80 columns 6; 100 columns 5.
  - 300 wide (CJK) characters: 60 columns 13; 80 columns 10; 100 columns 8; 120 columns 7.

  So at the reference width of 80 a 300-character CJK instruction shows about half its text and not
  the `y keep · n reject` end, and `y` keeps it. An aide that writes the harmful part at the end of
  the text is not seen. The 6-line rule of the spec cannot hold for every valid text. Fix: when the
  wrapped line does not fit in 6 lines (or in the rows the panel has), do not take `y`. For example:
  show the first lines and the status `the text does not fit; widen the terminal or run: mesh aide
  notes --confirm i<id>`, with `n` and cancel as now; or page the text with Enter as plan 5.4 does.
  Add a test at 60 columns and one with 300 wide characters at 80 columns that presses `y` and
  expects no `instructionDecide` call. Record the change of REQ-TU-3 in the spec's Deviations (or
  ask the spec owner to amend REQ-TU-3).
- **M2 (major) - no test fails when `t` or `T` breaks out of an open prompt (AC-13).** The AC-13
  test at `src/cli/tui/tui.test.ts:1320` types `tT` as one chunk (`t.press("s", "tT")`), so the
  chunk never equals `t` or `T`. Mutation: `if (prompt && key !== "t" && key !== "T")` in `onKey`
  leaves all 123 tests green, and a single `t` typed in the say prompt then replaces it with
  `ask aide: `. Fix: type `t` and `T` as separate keys in the say prompt (and in the `ask aide: `
  prompt), and expect `say to twin: tT▌` and no `ask aide: `.
- **N1 (minor) - REQ-TU-7 names RL-44's `stripUnsafe`; the diff has its own `cleanLines`.**
  `src/cli/tui/render.ts:593`. The base e7a46e6 has no `stripUnsafe`, so a copy was needed. It is as
  safe as `stripUnsafe` on `feat/aide` (it also removes C1 `\x9b` CSI and an OSC with no end, where
  `stripUnsafe` leaves the visible rest). Fix: at the merge into `feat/aide-session`, use
  `stripUnsafe` per line, or record the copy in the spec's Deviations. Two copies of a safety filter
  drift.
- **N2 (minor) - daemon error texts reach the status line without cleaning.** `aideAskError`
  (`tui.ts:879`), the turns read (`tui.ts:498`) and the decide error write `e.message` through
  `fit` only. Since REQ-AS-5 step 2, a 409 `aide-down` error carries the daemon's `<reason>`, and
  REQ-TU-7 covers "every … reason … from the daemon". Today the reasons are made by the daemon, so
  the risk is low. Fix: pass these texts through `cleanLines(...).join(" ")`.
- **N3 (minor) - against an RL-44 daemon the panel shows `not found` every 2 s.** RL-44 has
  `GET /local/aide` but not `GET /local/aide/turns`; `loadAideLists` (`tui.ts:496-499`) puts the 404
  message in the status line at each read. Fix: on a 404 with no code from the turns read, show
  `OLD_AIDE_DAEMON` once (as REQ-TU-2 does for the post) and keep an empty turn list.
- **N4 (minor) - the top line's jump by `role` has no test.** `aideSession` (`tui.ts:297`) finds the
  aide by `role` or by `aide.sid`. Mutation: drop the `role` part; all tests stay green, because the
  fake `aide()` always gives `sid`. Fix: one case where `aide()` has no `sid` and the session has
  `role: "aide"` (or comes from `SessionsResponse.aide`).
- **N5 (minor) - the header part is dim only on the session list.** `tui.ts:310` adds ` · aide 0`
  to the header string of the panels, so on `o`, `p`, `m`, `g` and `T` it is not dim. REQ-TU-4 says
  "The header line of every panel gains … (dim when 0)". Fix: build the panel header with
  `headLine` too, or accept it and say so.
- **N6 (minor, informational) - one unknown enum value empties the panel.** `AideTurn.origin`
  (`client.ts:272`) is `person | agent` and `source` is `tui | cli | restart`. C-7 has `digest`
  (LC-6). A daemon that gives one `digest` turn makes the whole turns reply a 502. This is the
  REQ-TU-1 rule; LC-6 must widen the schema with the daemon. No change needed now.

## Declared choices

Accepted: one marked block in `client.ts` for the merge with RL-44; `aide()`, `aideNotes()` and
`instructionDecide()` in that block with schemas; `cpWidth` exported from `columns.ts`; `promptLine`
for every prompt (a long value shows its end); `withAideRole` as the role copy; the notice keyed on
`lastTurn` id and state.

## To close

M1 and M2 fixed with tests; the check green (after LC-2 is merged, or with the branch rebuilt on a
`feat/aide` that has it). N1 to N5 fixed or answered. AC-19 is recorded after the merge.
