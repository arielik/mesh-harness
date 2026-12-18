# Plan: RL-57 — see a session's Claude Code version, restart old ones in place (U), Remote Control on by default

Status: approved by the owner 2026-12-18 (scope below). Release 0.1.77. Spec label RL-57.

## 1. Why

Claude Code updates itself on disk (`~/.local/bin/claude` → `~/.local/share/claude/versions/<v>`), but a
running session keeps the build it started with until it exits. Sessions that stay open for days (often
with `/remote-control` on, so nobody closes them) run old builds: on 2026-12-18, 10 of 14 sessions on
arthas ran 2.1.340–2.1.347 while 2.1.352 was installed. Today the only cure is to close each one by hand
and resume it, and you have to remember its session id, name, model, permission mode and `/rc`.

Owner asks:
1. mesh shows which sessions run an older Claude Code than the one installed;
2. going over a session and pressing **U** restarts it on the new build (close + resume the same conversation);
3. sessions mesh creates from now on start with Remote Control on.

## 2. Lessons from the hand run on 2026-12-18 (these are requirements, not trivia)

- **The version** of a running session is the target of `/proc/<pid>/exe` (`…/versions/2.1.340`). On
  systems without /proc (macOS) the transcript's last JSON line carries `"version"`.
- **`claude -c` is wrong**: it resumes the newest conversation in the folder; two sessions in one folder
  collide. Resume by id: `claude --resume <claude-session-id>` (the id is in the session record:
  `claudeSessionIds` last entry, which matches `transcriptPath`'s basename — prefer the transcript basename).
- **A draft in the prompt box gets sent.** Typing `/exit` into a pane whose prompt held a half-written
  message appended `/exit` to it and submitted it (mesh-ai, 19:43). Escape does not clear the box.
  The restart MUST read the pane first and refuse when the prompt line (the line starting with `❯`
  inside the input box) holds any text.
- **Keep what the person set**: model and permission mode come from the live session record
  (`model`, `permissionMode`, they follow `/model` and shift+tab), not from the old argv.
- **Keep the name.** `--remote-control` without a name made Claude rename the session to an
  auto name (`arthas-buzzing-hellman`). Pass `--name <name>` and `--remote-control <name>` with the
  session's current mesh name.
- **The resume can stop at a question**: for a big old session Claude asks "Resume from summary /
  Resume full session as-is / Don't ask again". The restart does not answer it; it reports it and the
  session shows under NEEDS YOU (it does already, from the pane).
- **The pane may be a shell** (usual: claude typed in a shell) or **claude itself** (pane started with
  argv `claude …`, e.g. `mesh new`, `mesh run`): then exiting closes the pane. Handle both (4.3).

## 3. Decisions

- D1 Version source: `/proc/<pid>/exe` basename when it parses as a version; else the `version` of the
  last parsable line of `transcriptPath` (read the last 64 KiB only); else unknown.
- D2 Installed version: `claudeVersion(run, MESH_CLAUDE_BIN || "claude")` (src/claude/version.ts) on the
  daemon's PATH, cached; refreshed every 10 min and when a session reports a newer version than the cache.
- D3 Outdated = known running version < installed version (compareVersions). Unknown is never outdated.
- D4 Daemon + CLI only. No hub change, no hub schema, no hub feature. The version fields are local
  session fields (`mesh ls --json`, the TUI); they are NOT added to what the daemon syncs to the hub.
- D5 Restart only a session that is `idle` (not working, not needs_you, not stalled, no shells
  running), has a tmux pane on a live server, a known Claude session id, and an empty prompt.
  Never restart the aide this way (the aide has its own restart: refuse with a hint `mesh aide restart`),
  never a headless run, never an OpenCode session.
- D6 Key **U** in the session list: restart the selected session; it asks `restart <name> on Claude <new>? y/n`.
  `mesh restart <session> [--yes]` and `mesh restart --outdated [--yes]` (all outdated idle sessions,
  one after another, report per session). Without --yes on a TTY it asks; not a TTY without --yes → exit 2.
- D7 Remote Control: new daemon config key `claudeRemoteControl` (boolean, default **true**),
  `mesh setup --remote-control on|off`, env `MESH_REMOTE_CONTROL=off` overrides to off. When on, mesh
  adds `--remote-control <name>` to the claude argv of: `mesh new` / the N picker, `mesh run`
  (interactive windows, not `--bg`), and a restart. Not the aide, not headless runs, not `--bg`.
  Only when the installed Claude supports it: `--remote-control` appears in `claude --help`
  (cache with the version); otherwise omit it silently and `mesh doctor` says why.
- D8 A restart always resumes with Remote Control per D7 (the owner wants it on), and with the
  session's name per §2.

## 4. Behaviour

### 4.1 Daemon: version per session
- New module `src/daemon/claude-versions.ts` (pure where possible):
  `runningVersion(pid, transcriptPath, fs)` (D1), `InstalledClaude` cache (D2) with `{version, remoteControl: boolean, checkedAt}`.
- The reconciler (where `transcriptMtime`/pid are refreshed) sets on each session record
  `claudeVersion?: string` (refresh when pid changes; cheap: readlink) and the daemon computes
  `claudeOutdated?: boolean` against the cache. Add both to the session shape in src/protocol/session.ts
  (optional fields; old daemons/clients ignore them) and to `mesh ls --json`.
- Daemon status/IPC exposes the installed version: add `claude: {version, remoteControl}` to the
  existing status reply the TUI already reads (find it; don't invent a new route if one fits).

### 4.2 TUI and ls
- New column `CLAUDE` (key `claude`, not in DEFAULT_COLUMNS): the running version, with a `↑`
  suffix when outdated. `mesh ls --columns name,claude` and `c` column picker know it.
- A notice line above the key hints, like the update notice: `▲ 3 sessions run an older Claude Code
  (2.1.352 is installed): U restarts the selected one` — only when ≥1 outdated session exists.
- Key `U` (capital; check no conflict in any panel/prompt: inside text prompts U is text). On a session
  row: confirm y/n then restart (4.3); status line shows progress and the result text of 4.3. On a row
  that is not restartable, the status line says why (the refusal text) without asking.
- Key hints of the sessions list gain `U upgrade` only while the notice shows (keep the line width).

### 4.3 Restart (`src/cli/restart.ts`, shared by U and `mesh restart`)
`restartSession(s, {tmux, installed, remoteControl, runner, now, sleep}) → RestartResult`:
1. Preconditions (D5) on a fresh read of the session; refusal codes and texts:
   `busy` ("<name> is <state>; restart it when it is idle"), `no-pane`, `no-id`, `aide`, `headless`,
   `opencode`, `draft` ("<name> has text in its prompt; send or clear it first"), `dialog`
   (pane shows a Claude question/menu: lines like `enter to confirm` / `❯ 1.`), `current` (already on
   the installed version — allowed only with `--force`; U on a current session says so).
2. Prompt check: `capturePane`; find the last input box (the `❯ ` line between the two rule lines
   `────`); its text after `❯` trimmed must be empty. Unit-test the parser on real captures (§6).
3. Build argv: `[bin, "--resume", id, "--name", name, "--model", model?, "--permission-mode", mode?,
   "--remote-control", name?]` (model/mode only when known; remote control per D7/D8).
   Shell-quote for send-keys (`-l`), never interpolate unquoted.
4. Pane kind: `#{pane_pid}` == session pid (claude is the pane process) → set `remain-on-exit on` for
   the pane first; else shell pane.
5. Send `/exit` (`send-keys -l /exit` then `Enter`). Wait ≤ 30 s for the pid to end (poll 500 ms).
   Timeout → `exit-timeout`, nothing else typed.
6. Shell pane: check `#{pane_current_command}` is a shell (sh, bash, zsh, fish, dash) else
   `not-shell`; then send the command line + Enter. Claude pane: `respawn-pane -t pane -c cwd <argv>`
   (no shell; argv as separate args), then unset remain-on-exit.
7. Register the new process: call the daemon's launch (DaemonClient.launch {pane,cwd,name,tmuxSocket})
   so the row keeps its name before the first hook (as mesh new does).
8. Wait ≤ 20 s for a claude child (or the pane process) whose exe version is read; result `ok` with
   old→new versions, or `started` (no version seen yet), or `resume-question` when the pane shows the
   resume-from-summary menu ("<name> waits at Claude's resume question; answer it in its pane").
Every outcome is logged by the daemon log line `restart <sid> <code>` (no prompt text).

### 4.4 CLI
- `mesh restart <session>|--outdated [--yes] [--force] [--no-remote-control]`; session by name, sid or
  pane like `mesh jump`. Exit 0 when all requested restarts are ok/started/resume-question, 1 otherwise.
- `mesh setup --remote-control on|off`, printed in `mesh status` only when off.
- `mesh doctor`: line `✓ claude 2.1.352 (remote control: yes)` and `! N sessions run an older Claude
  Code: mesh restart --outdated`.
- Register `restart` in meshCommands(); add CLI feature `claude-restart` and `remote-control` to CLI_FEATURES.

### 4.5 Remote Control on new sessions (D7)
- src/cli/new-session.ts startFolderSession argv: `[bin, "-n", name, ...rc(name)]`.
- src/cli/mesh-commands.ts runCommand `claudeArgv` (interactive only).
- One helper `remoteControlArgv(name, {config, env, installed}) → string[]` in src/claude/ (pure).

## 5. Requirements (each needs a test named test_RL57_<...>)
- REQ-V-1 version from /proc exe; REQ-V-2 transcript fallback; REQ-V-3 unknown never outdated;
  REQ-V-4 installed cache refresh; REQ-V-5 ls --json fields; REQ-V-6 CLAUDE column + ↑; REQ-V-7 notice line.
- REQ-R-1..R-9: each refusal code of 4.3.1; REQ-R-10 draft detection on real captures (empty prompt,
  draft, multi-line draft, menu); REQ-R-11 argv (quoting a name with spaces and quotes, model/mode
  from the record, rc name); REQ-R-12 shell pane flow order (exit, wait, shell check, type);
  REQ-R-13 claude-pane flow (remain-on-exit, respawn-pane argv); REQ-R-14 exit timeout types nothing;
  REQ-R-15 resume-question detection; REQ-R-16 U key: confirm, n cancels, refusal shown without asking;
  REQ-R-17 `mesh restart --outdated` sequential + exit codes; REQ-R-18 aide refused with hint.
- REQ-RC-1 config default true + setup flag + env off; REQ-RC-2 mesh new/N argv; REQ-RC-3 mesh run
  argv, not --bg; REQ-RC-4 omitted when claude lacks the flag; REQ-RC-5 never for the aide.

## 6. Test fixtures
Put real pane captures in `src/cli/fixtures/rl57/`: `idle-empty.txt`, `draft.txt` (a prompt line
`❯ well maybe its just me …`), `resume-question.txt` (the "Resume from summary" menu), `working.txt`.
Shapes (box rules `────`, `❯ ` prompt, status lines under the box) are in §2's examples; the smoke
agent may capture real ones from its fake claude only, so hand-write these from this plan.

## 7. Work packages
- WP-1 contracts: types (session fields, RestartResult codes, InstalledClaude), stubs with exact
  signatures for claude-versions.ts, restart.ts, remoteControlArgv, restartCommand; tmux helpers
  needed (`panePid`, `paneCurrentCommand`, `setPaneOption`, `respawnPane` in src/mux/tmux.ts with tests
  on a private -L server).
- WP-2 daemon versions (4.1) + ls --json + doctor lines.
- WP-3 restart core + `mesh restart` CLI (4.3, 4.4) + fixtures.
- WP-4 TUI: column, notice, U key (4.2), using restartSession via an injectable option (like startFolder).
- WP-5 Remote Control (4.5, D7) + config/setup/status + docs: docs/specs/RL-57.md, docs/guide (howto,
  operations 0.1.77 sentence after 0.1.76), README.
Then integrate, cold diff review loop (≤3 rounds), smoke run (§8), release.

## 8. Manual acceptance (smoke, isolated: private tmux server via TMUX_TMPDIR, private daemon,
MESH_CLAUDE_BIN = a fake claude script that prints a box with `❯ `, records argv to a file, honours
`/exit` typed on stdin, and links its "version" via a fake versions dir so /proc/<pid>/exe… — if the
exe trick cannot be faked, inject the version through the transcript fallback)
1. A fake session on "old" version shows `↑` in CLAUDE and the notice line.
2. U on it, y: pane gets `/exit`, fake exits, new fake starts with `--resume <id> --name <n> --remote-control <n>`.
3. Same with text in the fake prompt: refused `draft`, nothing typed.
4. A claude-as-pane-process session restarts via respawn-pane and the pane survives.
5. `mesh restart --outdated --yes` on two sessions; exit 0.
6. `mesh new` argv contains `--remote-control`; with `MESH_REMOTE_CONTROL=off` it does not.

## 9. Risks
- Prompt parsing depends on Claude's TUI drawing; keep the parser tolerant and refuse when unsure
  (unknown layout → `dialog`/`draft` refusal, never type).
- `--remote-control` sessions appear on claude.ai: on by default per owner; off switch documented.
