Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-57 diff review, round 2

Scope: `git diff origin/main...feat/claude-restart` at c0981f5 (merge base and `origin/main` at
4ff58ce): WP-1 to WP-5, the integration commit b135079, the round 1 review c0d2a95 and its fix commit
c0981f5; 53 files, +3758 / -38. Checked against the plan `docs/plans/2026-12-18-claude-restart-rc.md`
and `docs/specs/RL-57.md`. The owner's decisions (key `U`, Remote Control on by default, daemon and CLI
only, no hub change) are not reopened. Reviewer: cold reviewer, 2026-12-18; round 1 is
[RL-57-diff-r1.md](RL-57-diff-r1.md).

## Runs (Node 24.22.2, pnpm 12.16.1)

- `pnpm check` (corepack pnpm 12.16.1 first on `PATH`): exit 0. Lint, typecheck, boundaries clean;
  `pnpm test`: 274 files passed, 3 skipped; 4725 tests passed, 129 skipped, 0 failed; build exit 0.
- tmux 3.4 on private `-L` servers (killed after): a pane with `remain-on-exit on` whose program has
  exited stays dead (not closed) after `set-option -p -u remain-on-exit`, so a failed respawn leaves the
  pane for the person; `respawn-pane` without `-k` right after the pid is gone succeeds. With the pane
  in copy mode (`mode-keys vi`), `send-keys -l -- /exit` goes to copy mode, not to the program, and
  fails with "no current client" (N1).
- I did not touch the default tmux server, the running daemon or `claude`.

## Round 1 findings

- M1 (environment on respawn): fixed. The Claude pane is respawned with `-e` for `passEnv` of the
  caller's environment plus `MESH_STEP` / `MESH_AUTOPILOT` from the record; `launch` gets the step.
  `test_RL57_R13_claude_pane` and `test_RL57_R13_env_and_step` assert the `-e` words.
- M2 (folder on respawn): fixed. No `-c`; tmux keeps the pane's start directory (tmux 3.4 `spawn.c`
  keeps `wp->cwd` on a respawn without `-c`). `test_RL57_R13_subfolder_cwd`.
- N1, N2: kept and recorded under Deviations; the reasons hold (N1 only refuses more often; N2's `omit`
  is what keeps the hub's generated API document unchanged).
- N3, N4, N5, N6: fixed as described in the round 1 Resolution.

## What was checked and holds

- **Never typing into a draft or a dialog.** Refusal on the record, then on a fresh `sessions()` read,
  then `paneExists` and `pidAlive`, then `parsePrompt` on a capture; only `empty` goes on, and
  `/exit` is the first thing typed. The parser takes the last `❯` line between two `────` rules,
  joins multi-line drafts, and reads a menu (`❯ 1.`, `enter to confirm`, `esc to cancel`,
  `Do you want to proceed?`) inside or below the box as a dialog; no box is `unknown` and refuses.
  The fixtures match the plan's §2/§6 shapes.
- **Quoting and argv.** `send-keys -t <pane> -l -- <text>` as separate argv words; `shellLine` quotes
  every word outside `[A-Za-z0-9_@%+=:,./-]` with the `'\''` form (names with spaces, quotes, `·`,
  model ids with `[1m]`); the resume id must match `SAFE_ID`. `respawnPane` passes `-e K=V`… then
  `-- argv…` as separate tmux arguments, no shell.
- **Exit wait.** 500 ms polls for 30 s; on timeout `remain-on-exit` is unset and `exit-timeout` returns
  with nothing more typed (REQ-R-14 asserts the send-keys log).
- **Pane kind.** `#{pane_pid}` equal to the session pid → Claude pane (`remain-on-exit on`,
  `respawn-pane`, unset); else a shell pane with the `pane_current_command` check after the exit.
- **Name, model, mode, Remote Control.** From the fresh record; `--name` only for a named session (r1
  N5); `--remote-control [name]` only when wanted (config, env, `--no-remote-control`) and the
  installed Claude lists it.
- **Refusals.** aide (role or `SessionsResponse.aide`, with the `mesh aide restart` hint), headless
  (`print`, `background`, `bgId`), OpenCode, busy, no pane, no id, current (both versions known,
  `--force` overrides). The TUI and the CLI now share `restartRefusal`.
- **Version detection on Linux.** `/proc/<pid>/exe` basename (` (deleted)` stripped), re-read when the
  pid changes; the transcript tail (64 KiB) as fallback; `isOutdated` false when either side is
  unknown; the installed cache refreshes every 10 min, shares concurrent reads, re-reads when a session
  runs a newer build. See M2 for the fallback.
- **No hub sync change.** `syncedSessions` drops both fields at every share level (tested); the
  `SyncRequest` `omit` is recorded under Deviations.
- **Remote Control only where D7 says.** `mesh new` / `N` (`startFolderSession`, config from
  `daemon.json` when the caller gives none), `mesh run` interactive Claude windows (not `--bg`, not
  OpenCode), and a restart; `aideArgv` and headless argv untouched; `mesh doctor` says why it is left
  out; `mesh status` prints it only when off.
- **U key.** Handled only on the session list, after text prompts, the confirm line and every panel
  (`test_RL57_U_is_text_in_prompts`); a refusal shows without asking; `y`/`Y` restarts, any other key
  cancels; one restart at a time; the list stays live.
- **Requirements and tests.** Every REQ-V, REQ-R and REQ-RC has a `test_RL57_*` test asserting
  behaviour, including real-tmux tests on `-L` servers.

## Findings

### Major

- **M1. A restart of a `mesh run` step window drops the step's read-deny rules and its `--add-dir`
  folders.** `mesh run` starts a step's Claude with `--settings <stateDir>/step-settings/<step>.json`
  when the step's policy has `forbid` (the Claude Code deny rules that keep the session from reading
  those paths) and with `--add-dir <repo>` for each extra repo of a design step
  (`src/cli/mesh-commands.ts`, `extraArgv` and `claudeArgv`). `restartArgv` (`src/cli/restart.ts`,
  step 3) builds only `--resume`, `--name`, `--model`, `--permission-mode` and `--remote-control`,
  and the Claude-pane branch respawns with that argv. So `U` or `mesh restart` on a step session
  whose step forbids paths resumes it with no deny rules: the session may now read what its step
  forbids, and nothing says so. A design session loses its extra repos the same way. The plan's argv
  (§4.3.3) did not name these flags, but the restart's promise is "the same session on the new build",
  and the round 1 fix already carries the step's `MESH_STEP`/`MESH_AUTOPILOT`.
  Fix: for a session with a `step`, add `--settings <stateDir>/step-settings/<step>.json` when that
  file exists (the CLI has `c.paths`; pass the path through `RestartDeps`), and carry `--add-dir`
  (record the extra folders on the launch, or read them from the old process's argv before `/exit`);
  or refuse such a session with a clear text until it can be carried. Test both in REQ-R-11/R-13.

- **M2. On a host where the exe does not name the version (no /proc: macOS; or an npm install whose exe
  is `node`), a restarted session keeps its old version for good.** `checkClaudeVersions`
  (`src/daemon/daemon.ts`) reads again only when the pid or transcript path changes, and once a version
  is known it keys the read on `pid|path` alone, so a later transcript write never reads again. After a
  restart the first read happens at the first reconcile after the new pid shows up; the new Claude has
  usually written nothing yet (a resume writes no line before the first prompt), so the tail's last
  `version` is the old process's (its `/exit` lines), and that is cached for the life of the new pid.
  Result: the session still shows `2.1.340↑`, still counts in the notice, `U` asks again and
  `mesh restart --outdated` restarts it again on every run. `restartSession`'s `newVersion` falls
  back to the same record (`exeVersion(pid) ?? recorded`), so the outcome text says
  "restarted on Claude 2.1.340". D1 names macOS as the reason for the fallback, so this is the case the
  fallback exists for. No test covers a transcript-sourced version changing (V2 tests only the first
  read).
  Fix: when the version came from the transcript, keep `transcriptMtime` in the read key so a new line
  reads again (the tail read is cheap and only on change); in `newVersion`, do not take the recorded
  version when it equals the pre-restart one (report `started`). Test: a session whose exe is unknown,
  transcript at 2.1.340, then the pid changes and a 2.1.352 line is appended: `claudeVersion` becomes
  2.1.352 and `claudeOutdated` goes away.

### Minor

- **N1. A pane in copy mode.** When the person has scrolled the Claude pane back (copy mode),
  `capture-pane` reads the live screen (so the check passes) but `send-keys` goes to copy mode: with
  vi keys `/` fails ("no current client") and the restart says `failed: could not type /exit`; with
  emacs keys the letters are dropped and it ends `exit-timeout` after 30 s. Nothing reaches Claude, so
  it is safe, but the texts mislead. Check `#{pane_in_mode}` before `/exit` and refuse with
  "<name> is scrolled back (copy mode); press q in its pane first".
- **N2. A working screen with a stale idle record.** `parsePrompt` reads `working.txt` (`esc to
  interrupt` above an empty box) as `empty`; only the record's `idle` keeps `/exit` out of a running
  turn. A turn started between the fresh read and the capture (for example a message sent through
  Remote Control, which these sessions now have) would be ended by `/exit`. Treat a spinner line with
  `esc to interrupt` above the box as busy (refuse `busy`), with `working.txt` as its fixture.
- **N3. Docs: what a restart does not carry.** README, howto and the operations sentence say the
  restart resumes "with its name, model and permission mode" (and folder and environment). Other flags
  the session was started with (`--settings`, `--mcp-config`, `--plugin-dir`, `--add-dir`,
  `--append-system-prompt`, …) are not carried, by design for sessions people start themselves
  (§2: the record, not the old argv). Say so in the how-to, next to the refusals.

## Verdict

CHANGES_REQUESTED: 2 major (M1, M2), 3 minor (N1 to N3). Round 1's M1 and M2 are fixed and tested, and
the draft/dialog guard, quoting, exit wait, pane kind, refusals, Remote Control wiring, `U` key and
hub boundary are correct; `pnpm check` is green. M1 (a step session loses its deny rules on restart)
and M2 (on hosts without a version exe a restarted session stays "outdated" and is restarted again)
must be fixed before release.

## Resolution

- M1: fixed in `src/cli/restart.ts` (`stepArgv`, `flagValues`, `RestartDeps.stateDir`/`argvOf`, refusal `step-flags`); TUI and CLI pass the state folder. Tests `test_RL57_R13_step_flags`, `test_RL57_R13_step_flags_unknown`, `test_RL57_flagValues` in `src/cli/restart.test.ts`; spec Deviations.
- M2: fixed in `src/daemon/daemon.ts` (`checkClaudeVersions` keeps the transcript mtime in the read key for a transcript-sourced version, via `readRunningVersion` in `src/daemon/claude-versions.ts`) and `src/cli/restart.ts` (`newVersion` ignores a recorded version equal to the pre-restart one). Tests `test_RL57_V2_transcript_version_is_read_again_after_a_restart` (test/claude-versions-rl57.test.ts) and `test_RL57_stale_recorded_version`.
- N1: fixed: `#{pane_in_mode}` checked before the capture, refusal `copy-mode` ("<name> is scrolled back (copy mode); press q in its pane first"). Test `test_RL57_copy_mode`.
- N2: fixed: `parsePrompt` returns `busy` for a spinner line with `esc to interrupt` above the box; refused as busy. Tests `test_RL57_R10_parsePrompt` (working.txt) and `test_RL57_working_screen`.
- N3: fixed in README.md, docs/guide/howto.md and docs/guide/operations.md (flags not carried over, the step exception, the copy-mode and working refusals).
