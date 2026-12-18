Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-57 diff review, round 1

Scope: `git diff origin/main...feat/claude-restart` at b135079 (merge base and `origin/main` at
4ff58ce). This is WP-1 (e0a966b), WP-2 (3d807ec), WP-3 (6e83956), WP-4 (28f244e), WP-5 (7292dec,
ace6f52), their merges and the integration commit b135079: 52 files, +3547 / -38. I checked it against
the plan `docs/plans/2026-12-18-claude-restart-rc.md` and `docs/specs/RL-57.md`. The owner's decisions
(key `U`, Remote Control on by default, daemon and CLI only, no hub change) are not reopened here.
Reviewer: cold reviewer, 2026-12-18. There is no earlier diff review of this work.

## Runs (Node 24.22.2, pnpm 12.16.1)

- `pnpm check` with the corepack pnpm 12.16.1 folder first on `PATH` (so the nested `pnpm lint`
  finds the right pnpm): exit 0. Lint, typecheck and boundaries clean; `pnpm test`: 274 files passed,
  3 skipped; 4721 tests passed, 129 skipped, 0 failed; build exit 0.
- `git merge-tree --write-tree origin/main feat/claude-restart`: no conflicts.
- `parsePrompt` run by hand (Node type stripping) on extra layouts: a placeholder line
  (`❯ Try "…"`) reads as `draft`; a `!` bash-mode prompt reads as `unknown`; a rule with a label
  (`──── mesh ───`) and a todo list under the box still read as `empty`; a draft starting `1. ` reads as
  `dialog`. Every unsure case refuses; none types.
- tmux 3.4 on a private `-L` server (killed after): a pane made by `new-session -e A=1` /
  `new-window -e B=2`, then `respawn-pane -t <pane> -- sh -c 'echo B=$B A=$A'` after it exited with
  `remain-on-exit on`, prints `B= A=`: the respawned program gets neither the window's nor the
  session's `-e` values (M1).
- I did not touch the default tmux server, the running daemon or `claude`.

## What was checked and holds

- **Never typing into a draft or a dialog.** `restartSteps` refuses on the record first
  (`restartRefusal`), then on a fresh `sessions()` read, then checks `paneExists` and the pid, then
  captures the pane and goes on only for `empty`; `draft` → `draft`, everything else (`dialog`,
  `resume-question`, `unknown`) → `dialog`. `/exit` is the first thing typed. The parser finds the last
  `❯` line between two `────` rules, joins the lines under it (multi-line drafts), and treats a
  menu (`❯ 1.`, `enter to confirm`, `esc to cancel`, `Do you want to proceed?`) below or inside the
  box as a dialog. The fixtures cover empty, draft, multi-line draft, the permission menu, the resume
  question and a working pane.
- **Quoting and argv.** `sendLiteral` uses `send-keys -t <pane> -l -- <text>` as separate argv
  words (no shell). `shellLine` single-quotes every word outside `[A-Za-z0-9_@%+=:,./-]` with the
  `'\''` form, which bash, zsh, dash and fish all read back as the same word; the resume id must match
  `SAFE_ID`. `respawnPane` passes `-- <argv…>` as separate tmux arguments (tmux execs them, no shell).
  `restartArgv` takes model and mode from the fresh record and adds `--remote-control <name>` only when
  wanted (D7/D8) and the installed Claude lists the flag.
- **Exit wait.** Polls `pidAlive` every 500 ms for 30 s; on timeout it unsets `remain-on-exit` (if it
  set it) and returns `exit-timeout` with nothing more typed (REQ-R-14 asserts the send-keys log).
- **Pane kind.** `#{pane_pid}` equal to the session pid → Claude pane (`remain-on-exit on` first,
  `respawn-pane` without `-k`, then unset); else shell pane with the `pane_current_command` shell
  check after the exit (`not-shell` types nothing). `mesh new` and `mesh run` start Claude with
  argv words, so tmux execs it directly and `pane_pid` is Claude's pid.
- **Refusals.** aide (role or `SessionsResponse.aide`, with the `mesh aide restart` hint), headless
  (`print`/`background`), OpenCode, busy (not idle, suspended, shells, launching), no pane, no id,
  current (both versions known, `--force` overrides). Unknown running version is never `current`.
- **Version detection.** `runningVersion`: `/proc/<pid>/exe` basename (with ` (deleted)` stripped),
  else the last parsable `version` of the last 64 KiB of the transcript, else unknown. `isOutdated` is
  false whenever either side is unknown. The daemon reads again when the pid or transcript path changes
  (and, while unknown, when the transcript changes); `InstalledClaudeCache` refreshes every 10 min,
  shares concurrent reads and is re-read when a session runs a newer build.
- **No hub sync change.** `syncedSessions` drops `claudeVersion` and `claudeOutdated` for every share
  level (tested); see N2 for the schema line.
- **Remote Control only where D7 says.** `mesh new`/`N` (`startFolderSession`), `mesh run`
  interactive Claude windows (not `--bg`, not OpenCode), and a restart; `aideArgv` and headless argv
  are untouched; off by `claudeRemoteControl: false` or `MESH_REMOTE_CONTROL=off`; omitted when
  `--help` does not list it; `mesh doctor` says why.
- **U key.** Handled after the watch view, the confirm line and text prompts, so `U` typed into `s say`
  is text (`test_RL57_U_is_text_in_prompts`). A refusal shows without asking; `y`/`Y` restarts, any
  other key cancels; one restart at a time; `onKey` runs unawaited so the list stays live.
- **Requirements and tests.** Every REQ-V, REQ-R and REQ-RC has a `test_RL57_*` test that asserts
  behaviour (argv, send-keys order, exit codes, frames), including real-tmux tests on `-L` servers.
- **Docs.** README, howto and the operations 0.1.77 sentence match the behaviour (see N6).

## Findings

### Major

- **M1. A restart of a Claude pane loses the environment mesh started it with.** In the Claude-pane
  branch, `restartSteps` calls `respawnPane(pane, { argv, cwd: fresh.cwd }, tmux)` with no `env`
  (`src/cli/restart.ts`, step 6). The panes that take this branch are exactly the ones mesh made:
  `mesh new` / `N` start Claude with `-e` for `passEnv` (`PATH`, `MESH_CONFIG_DIR`,
  `MESH_STATE_DIR`, `MESH_CLAUDE_BIN`, `MESH_SYSTEM_CA`, …, REQ-NS-7 / F-13), and `mesh run` with
  `-e MESH_STEP=<step> -e MESH_AUTOPILOT=<level>`. As run above on tmux 3.4, `respawn-pane` gives the
  new program none of those values, so the restarted Claude runs with the tmux server's old `PATH`
  (the F-13 trap), its hooks report to the default daemon instead of the one `MESH_CONFIG_DIR` names,
  and a `mesh run` step window loses `MESH_STEP` and `MESH_AUTOPILOT` (and the restart's `launch`
  placeholder carries no `step` either). The shell-pane branch keeps them (the shell has them). No test
  catches it: `test_RL57_R13_claude_pane` asserts a `respawn-pane` argv with no `-e`.
  Fix: pass `env` to `respawnPane`: `passEnv` of the caller's environment, plus `MESH_STEP` /
  `MESH_AUTOPILOT` from the fresh record when it has `step` / `autopilot`; pass `step` to
  `daemon.launch` too. Assert the `-e` words in REQ-R-13's test.

- **M2. The respawn uses the session's current `cwd`, not the folder the conversation belongs to.**
  `respawn-pane -c fresh.cwd`: `Session.cwd` follows each hook's `cwd` (`applyHook`:
  `if (ev.cwd) s.cwd = ev.cwd`), which is Claude's current directory and moves when its Bash tool
  `cd`s into a subfolder. `claude --resume <id>` looks for the conversation under the project folder
  of the directory it starts in (`~/.claude/projects/<encoded cwd>/<id>.jsonl`), so a session that
  last ran in `repo/src` is closed and the new Claude cannot find its conversation; the result says
  `started` and the person sees an error in the pane. (The shell branch is not hit: the shell's cwd is
  where `claude` was typed.) Without `-c`, tmux respawns in the pane's start directory, which is the
  folder mesh started Claude in.
  Fix: drop `-c`, or pass the pane's `#{pane_start_path}` (or the folder that holds
  `transcriptPath`'s project), and test the Claude-pane flow with a record whose `cwd` is a subfolder.

### Minor

- **N1. A placeholder or suggested prompt reads as a draft.** `capture-pane -p` drops styling, so
  Claude's dim placeholder or suggested-next-prompt text in an empty box (`❯ Try "…"`) is a `draft`,
  and `U` refuses an idle session with "has text in its prompt". Safe (nothing typed), but it can make
  `U` refuse sessions that look empty to the person. Consider `capture-pane -e` and ignoring text in
  the dim/faint style on the `❯` line, with a fixture; at least say so in the refusal text or the spec's
  Risks.
- **N2. The hub's `SyncRequest` schema is changed.** `src/protocol/hub.ts` now parses
  `Session.omit({ claudeVersion, claudeOutdated })`. It does no harm (zod strips unknown keys and
  `syncedSessions` already drops the fields), but D4 says no hub schema change, and it only takes
  effect on a hub redeploy. Drop it and keep the `syncedSessions` filter, or record it under
  Deviations.
- **N3. Two refusal rules.** The TUI's `upgradeRefusal` (`src/cli/tui/tui.ts`) and the CLI's
  `restartRefusal` (`src/cli/restart.ts`) disagree: the TUI refuses `kind: "unknown"` and `bgId`
  sessions as headless and accepts any non-empty `claudeSessionIds` / `transcriptPath`, while
  `restartRefusal` does not look at `bgId` and requires a `SAFE_ID`. The fresh read in
  `restartSession` catches the rest, so nothing wrong is typed, but `U` can ask y/n and then refuse.
  Have the TUI call `restartRefusal` (with the `bgId` rule added there).
- **N4. `MESH_REMOTE_CONTROL` is listed twice in `MESH_ENV_RESERVED`** (`src/core/profiles.ts`).
- **N5. A session without a mesh name gets one.** `name = fresh.name ?? sessionLabel(fresh)` goes to
  `--name`, `--remote-control` and `launch`, so restarting an unnamed session renames it (in Claude
  and in mesh) to its label. Probably fine, but it is not what §2 says ("the session's current mesh
  name"); say so in the spec or pass `--name` only when the session has one.
- **N6. Docs.** The operations sentence says "resumes the same conversation by its
  id, name, model and permission mode"; after M1/M2 add that it keeps the session's folder and
  environment.

## Verdict

CHANGES_REQUESTED: 2 major (M1, M2), 6 minor (N1 to N6). The draft/dialog guard, the parser's refusals,
the quoting, the exit wait, the refusal set, version detection, the Remote Control wiring and the `U`
key are correct against the spec, every requirement has a behaviour test, `pnpm check` is green and
the branch merges cleanly. M1 and M2 must be fixed before release: a restart of a session `mesh new`
or `mesh run` started must come back with the same environment and in the folder its conversation
belongs to.

## Resolution (fix round 1)

- M1: fixed. `restartSteps` respawns a Claude pane with `-e` for `passEnv(env)` (new `RestartDeps.env`, given by `mesh restart` and the TUI) plus `MESH_STEP`/`MESH_AUTOPILOT` from the record; `launch` gets the step. Tests: `test_RL57_R13_claude_pane` (checks the `-e` words), `test_RL57_R13_env_and_step`.
- M2: fixed. No `-c` on `respawn-pane`, so tmux uses the pane's start folder (checked on tmux 3.4, private socket). Test: `test_RL57_R13_subfolder_cwd`.
- N1: not fixed; recorded under Deviations in docs/specs/RL-57.md (safe, refuses more often).
- N2: not changed; recorded under Deviations in docs/specs/RL-57.md. Dropping the `omit` makes the generated hub API document gain `claudeVersion`/`claudeOutdated` (18 schema/OpenAPI tests fail), which is the hub schema change D4 rules out; the `omit` is what keeps it unchanged.
- N3: fixed. `upgradeRefusal` calls `restartRefusal`, which now refuses `bgId` sessions as headless; test case added in restart-key.test.ts. Recorded under Deviations.
- N4: fixed. The duplicate `MESH_REMOTE_CONTROL` is gone from `MESH_ENV_RESERVED`.
- N5: fixed. `--name` and the launch name only when the session has a mesh name; a bare `--remote-control` otherwise. Test: `test_RL57_unnamed_keeps_no_name`; spec Part C step 3 and Deviations.
- N6: fixed. The operations 0.1.77 sentence says the restart keeps the session's folder and environment.
