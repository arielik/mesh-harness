Author-role: reviewer

Verdict: APPROVED

# RL-57 diff review, round 3

Scope: `git diff origin/main...feat/claude-restart` at fc978d9 (merge base and `origin/main` at
4ff58ce): WP-1 to WP-5, the integration commit b135079, the round 1 and round 2 reviews and their fix
commits c0981f5 and fc978d9; 54 files, +4158 / -38. Checked against the plan
`docs/plans/2026-12-18-claude-restart-rc.md` and `docs/specs/RL-57.md`. The owner's decisions (key `U`,
Remote Control on by default, daemon and CLI only, no hub change) are not reopened. Reviewer: cold
reviewer, 2026-12-18; earlier rounds are [RL-57-diff-r1.md](RL-57-diff-r1.md) and
[RL-57-diff-r2.md](RL-57-diff-r2.md).

## Runs (Node 24.22.2, pnpm 12.16.1)

- `pnpm check` (the corepack pnpm 12.16.1 folder and Node 24 first on `PATH`; with only the pnpm
  binary given by path, the nested `pnpm lint` picks up the wrong pnpm and fails): exit 0. Lint,
  typecheck, boundaries clean; `pnpm test`: 274 files passed, 3 skipped; 4732 tests passed, 129
  skipped, 0 failed; build exit 0. The worktree is clean after the build.
- tmux 3.4 on a private `-L` server (killed after): the default pane runs `-bash` (a login shell)
  and `#{pane_current_command}` reports `bash`, so the shell check of step 6 matches tmux's own
  default panes.
- I did not touch the default tmux server, the running daemon or `claude`.

## Round 2 findings

- M1 (a step session's deny rules and extra folders): fixed. `stepArgv` adds
  `--settings <stateDir>/step-settings/<step>.json` when the file exists (else the old process's
  `--settings`) and the old command line's `--add-dir` values, after `--remote-control`; with no old
  command line a design step, or any step with no state folder, is refused `step-flags`. `mesh run`
  puts `--add-dir` last, so `flagValues(..., many)` reads exactly the folders. TUI and CLI pass
  `stateDir`. Tests `test_RL57_R13_step_flags`, `test_RL57_R13_step_flags_unknown`,
  `test_RL57_flagValues`.
- M2 (transcript-sourced version never read again): fixed. The read key keeps the transcript mtime
  unless the version came from the exe, so a new transcript line after a restart is read;
  `newVersion` ignores a recorded version equal to the pre-restart one. Tests
  `test_RL57_V2_transcript_version_is_read_again_after_a_restart`, `test_RL57_stale_recorded_version`.
- N1 (copy mode): fixed, `#{pane_in_mode}` before the capture, refusal `copy-mode` (`test_RL57_copy_mode`).
- N2 (working screen with a stale idle record): fixed, `parsePrompt` returns `busy` for a spinner line
  with `esc to interrupt` above the box (`working.txt`, `test_RL57_working_screen`).
- N3 (docs on flags not carried): fixed in README, howto and the operations sentence.

## What was checked and holds

- **Never typing into a draft or a dialog.** Order in `restartSteps`: refusal on a fresh `sessions()`
  read (aide, headless, OpenCode, not idle, shells, launching, no pane, no pid, no id, current), then
  `paneExists` and `pidAlive`, then the step flags, then copy mode, then `parsePrompt` on a capture;
  only `empty` goes on and `/exit` is the first thing typed. The parser takes the last `❯` line
  between two `────` rules (the welcome box's `╭───` is not a rule), joins multi-line drafts, reads
  a menu under or inside the box as a dialog (`dialog.txt`: the permission dialog has no bottom rule,
  so no box is found and the menu below wins), and refuses `unknown`. A permission prompt is also
  refused earlier by the record (`needs_you`).
- **Quoting and argv.** `send-keys -t <pane> -l -- <text>` as separate argv words. `shellLine` leaves
  only `[A-Za-z0-9_@%+=:,./-]` words bare and single-quotes the rest with `'\''` (works in sh, bash,
  zsh, dash and fish; bash does not history-expand inside single quotes). The resume id must match
  `SAFE_ID`. `respawnPane` passes `-e K=V`… then `--` and each argv word as its own tmux argument,
  no `-k`, no `-c` (tmux keeps the pane's start folder).
- **Exit wait.** 500 ms polls for 30 s on `kill(pid, 0)`; on timeout `remain-on-exit` is unset and
  `exit-timeout` returns with nothing more typed (REQ-R-14 asserts the send-keys log).
- **Pane kind.** `#{pane_pid}` equal to the session pid → Claude pane (`remain-on-exit on` before
  `/exit`, `respawn-pane` with `passEnv` plus `MESH_STEP`/`MESH_AUTOPILOT`, unset after); else a shell
  pane with the `pane_current_command` check after the exit (`not-shell` types nothing). `mesh new`
  and `mesh run` start Claude by argv (no shell), so their panes are Claude panes.
- **Name, model, mode, Remote Control.** From the fresh record; `--name` only for a named session;
  `--remote-control [name]` only when wanted (config, `MESH_REMOTE_CONTROL=off`, `--no-remote-control`)
  and the installed Claude lists it.
- **Refusals.** aide (role or `SessionsResponse.aide`, with the `mesh aide restart` hint), headless
  (`print`, `background`, `bgId`), OpenCode; one rule (`restartRefusal`) for the TUI and the CLI.
- **Version detection.** `/proc/<pid>/exe` basename (` (deleted)` stripped) held for the pid; the
  transcript's last 64 KiB as fallback, read again on a new transcript line; `isOutdated` false when
  either side is unknown; the installed cache refreshes every 10 min, shares concurrent reads, keeps the
  last value on a failed read, and reads again when a fresh read sees a newer build.
- **No hub sync change.** `syncedSessions` drops both fields at every share level; `SyncRequest`'s
  `omit` keeps the hub's generated API document unchanged (recorded under Deviations).
- **Remote Control only where D7 says.** `mesh new` / `N` (`startFolderSession`, `daemon.json` read
  when the caller gives none), `mesh run` interactive Claude windows (not `--bg`, not OpenCode, before
  `--add-dir`), and a restart; the aide's argv and headless argv untouched; `mesh doctor` says why it
  is left out; `mesh status` prints it only when off; `MESH_REMOTE_CONTROL` is a reserved profile name.
- **U key.** Reached only after the watch view, every confirm, text prompts, the column and folder
  pickers and every panel; the session list only. A refusal shows without asking; `y`/`Y` restarts,
  any other key cancels; one restart at a time (`restarting`); the key handler is not serialised, so
  the list stays live meanwhile. `U upgrade` is in the hints only while the notice shows.
- **Requirements and tests.** Every REQ-V, REQ-R and REQ-RC has a `test_RL57_*` test that asserts
  behaviour, the real-tmux ones on `-L` servers; the docs test checks README, howto and operations.
- **Docs.** README, howto (`U` bullet, `mesh restart` examples, Remote Control paragraph) and the
  operations 0.1.77 sentence match the code (refusals, what is carried and what is not, the off
  switches, no hub change).

## Findings

### Major

None.

### Minor

- **N1. Vim editor mode in NORMAL state is not detected (unverified on a real Claude).** With
  Claude Code's vim mode (`/vim`) left in NORMAL mode, the box is empty and `parsePrompt` says `empty`,
  but `send-keys -l /exit` is read as vim commands: `e` and `x` do nothing on an empty line, `i`
  enters INSERT, `t` is typed, and `Enter` sends the prompt `t` as a turn; the restart then ends
  `exit-timeout` after 30 s saying "nothing else was typed" (`src/cli/restart.ts` step 5). I could not
  check how this Claude build draws NORMAL mode (no real `claude` here). If the mode line under the
  box names it (`-- NORMAL --`), refuse it as `dialog` (or a new code) with a "press i in its pane
  first" text, and add a fixture; if confirmed on a real pane, this is a wrong-behaviour bug and
  should be fixed before release.
- **N2. The spinner look-back can refuse an idle session.** The `busy` rule matches `esc to interrupt`
  anywhere in the 12 lines above the box (`src/cli/restart.ts:68`), so an idle session whose last
  answer quotes that text (likely in sessions working on this very feature) is refused as "working".
  Safe (nothing typed); match the spinner shape (a line ending in `esc to interrupt)`) instead.
- **N3. `shellLine` leaves a word starting with `=` bare.** In zsh an unquoted `=word` is expanded to
  the path of command `word` (or fails "word not found"), so a session named `=x` would be resumed
  with a wrong `--name` or not at all. Quote a word whose first character is `=` or `~`.
- **N4. A `--force` restart on the same build reports `started`.** Without an exe version (no /proc),
  `newVersion` ignores a recorded version equal to `from` (`src/cli/restart.ts:384`), which is always
  the case for a forced restart on the installed build; the outcome is `started` rather than `ok`.
  Cosmetic; worth a line in the spec's Deviations.
- Kept from round 1 (recorded under Deviations, not raised again): dim placeholder or suggested-prompt
  text in an empty box reads as a draft and is refused.

## Verdict

APPROVED: 0 major, 4 minor (N1 to N4). Round 2's M1, M2 and N1 to N3 are fixed and tested; the
draft/dialog guard, quoting, respawn argv, exit wait, pane kind, refusals, version detection, Remote
Control wiring, the `U` key, the hub boundary and the docs are correct; `pnpm check` is green. N1
should be checked on a real Claude pane in the manual acceptance run (plan section 8) before release.

## Disposition (round 3 fixes)

- N1: fixed, `parsePrompt` returns `vim-normal` when `-- NORMAL --` is under the box; refusal `vim-normal`, nothing typed (fixture `src/cli/fixtures/rl57/vim-normal.txt`, `test_RL57_vim_normal`, `test_RL57_R10_parsePrompt`). Not checked on a real pane; recorded under Deviations in docs/specs/RL-57.md for the manual acceptance run.
- N2: fixed, only a spinner-shaped line (glyph, text, closing `(… esc to interrupt …)`) counts as busy (fixture `idle-quotes-spinner.txt`, `test_RL57_R10_parsePrompt`).
- N3: fixed, `shellLine` quotes a word starting with `=` (`~` was already quoted); `test_RL57_R11_shellLine`.
- N4: not fixed (cosmetic); recorded under Deviations in docs/specs/RL-57.md.
