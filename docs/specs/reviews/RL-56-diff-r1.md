Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-56 diff review, round 1

Scope: `git diff origin/main...feat/tui-tmux` at 2bda32a (merge base 6549f17, `origin/main` at
182406a). This is WP-1 (2830caf), WP-2 (a44b0f0), WP-3 (1c24dc4), WP-4 (b43c7d4), WP-5 (eaa74f8), their
merges, and the integration test commit 2bda32a: 29 files, +2078 / -27. I checked the diff against the
plan `docs/plans/2026-12-18-tui-tmux-sessions.md` (revision 2) and `docs/specs/RL-56.md`. The owner's
decisions (key `N`, no `workspaceRoots` rows) are not reopened here. Reviewer: cold reviewer,
2026-12-18. There is no earlier diff review of this work.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `pnpm check` as one script stops at once: its nested `pnpm lint` resolves the `pnpm` on `PATH`,
  which is the wrong one on this box (a toolchain issue, not the diff). So I ran its five parts one
  by one at 2bda32a:
  - `eslint . --ignore-pattern '.claude/**'`: exit 0, no warnings.
  - `pnpm typecheck`: clean.
  - `pnpm boundaries`: no dependency violations (304 modules, 1244 dependencies).
  - `pnpm test`: 266 files passed, 3 skipped; 4603 tests passed, 129 skipped, 0 failed.
  - `pnpm build`: exit 0.
- `git merge-tree --write-tree origin/main feat/tui-tmux`: no conflicts.
- tmux 3.4 on a private socket (`tmux -L`, killed after): `new-session -e FOO=1` puts `FOO` in the
  *session* environment (`show-environment -t s1` lists it) and a later `new-window` in that session
  gets it too (N2, M1).
- I did not touch the default tmux server, the running daemon or `claude`.

## What was checked and holds

- **tmux argv.** `listWindows` runs `list-windows -t =<s>: -F #{window_name}` and gives `[]` on a
  non-zero exit or an empty answer; `attachArgv` adds `-L`/`-S` before `attach-session -t
  =<s>:<w>`. Every new call goes through `windowArgs` / the runner as separate argv words, so a
  folder or session name with spaces or shell characters is never interpreted by a shell. `claude`
  is run as `[claudeBin, "-n", basename]` with no shell (AC-9 asserts the exact argv).
- **The decision (Part A).** `tmuxStartDecision` has the six rules in the spec's order; `TMUX` set
  (non-empty) wins over everything, rule 3 covers the flag, `MESH_TMUX=off` and `tuiTmux: false`,
  rule 4 is the loop guard. `tuiCommand` asks `tmuxVersion()` only when rules 1-4 already say
  bootstrap, so inside tmux no tmux process is spawned at start (REQ-AT-4). Inside the window F1
  makes, `TMUX` is set, so rule 1 wins and the guard is never needed there; rule 4 catches the
  case where it is not.
- **The bootstrap.** `created` → `new-session` (window `mesh`, `-c <cwd>`, argv `[...self, "tui",
  ...tuiArgs]`, `-e MESH_TUI_TMUX=1 -e PATH=…`) then `bind-key m`; an existing session with a `mesh`
  window → nothing created; without one → one `new-window` with the same spec. `tuiArgsForTmux`
  drops `--no-tmux`, `--session NAME` and `--session=NAME` and keeps `-o`/`--columns`. `tmux` is
  resolved on `PATH` (needed: `execve` does not search `PATH`); not found, a failing tmux call,
  or a throwing `reexec` (e.g. `ReexecNotReady`) all give one stderr line and `fallback`, and
  `tuiCommand` then runs the TUI in place with the TUI's exit code (REQ-AT-7). The bootstrap runs
  before `runTui`, so stdin is not yet raw and has no listeners: `checkReexecReady` is satisfied.
- **Wiring.** `dispatch` routes a leading `--no-tmux`; `--session` with no value or a `-` value
  exits 2; `tuiTmux` defaults to `true` in the schema and in `newConfig`; `mesh setup --tui-tmux
  on|off` with a bad value exits 2; `mesh status` prints `tui tmux: off (…)` only when off (from
  the config, or `MESH_TMUX=off`). `MESH_TMUX` and `MESH_TUI_TMUX` are reserved from profiles.
- **Part B start.** `stat` first, at most 5 names, `hasSession` with exact match, so a session is
  never reused; `launch` failure gives `listed: false` and no throw; `untrusted` uses
  `folderTrusted` / `claudeStatePath` as `mesh run` does. `listFolders` follows symlinks to
  folders, skips broken links and files, marks `.git`, sorts case-insensitively with a stable
  tie-break, caps at 500 and rethrows the readdir message.
- **Key conflicts.** `onKey` handles the watch view, the confirm line, a prompt and the columns
  picker before `newPanel`, and `N` opens the panel only after those, so `N` typed in `s say`,
  the aide ask or a confirm is text / that line's answer, as the spec says. Inside the panel every
  printable key (`q`, `j`, `k`, `l`, `n`, `t`…) is filter text, except `N` (close, as specified)
  and Ctrl+C / Ctrl+R. `n` on the sessions panel still calls `client.next` (`test_RL56_n_still_next`).
- **Picker navigation.** At `/` there is no `..` row and ← / Backspace / Enter-on-`..` stop there;
  `basename("/")` shows as `/`. ← lands on the folder we came from (or `.` when it is filtered
  out). A readdir error empties the list, is the status, and is cleared again on the next good
  listing; ← still works (`test_RL56_picker_readdir_error`). Keys other than Esc/`N`/Ctrl+C are
  ignored while a start is on its way, and closing the panel during a start does not reopen it.
- **Panel height.** `renderNewSession` pads the body to `height - footer`, clips each head line to
  the width, scrolls the rows to keep the cursor visible, and slices to exactly `height`
  (`test_RL56_picker_short_terminal`, the 80×24 snapshot).
- **Tests.** Every AC-1 to AC-14 has `test_RL56_*` tests that assert behaviour (argv, `-e` lists,
  exit codes, frames on a real `runTui` with a temp tree), not only that code ran. The real-tmux
  tests use `-L` sockets and kill only that server.
- **Docs.** README, `howto.md` and `first-run.md` match the behaviour (hints line, keys, opt-outs,
  `--session`, the fallback line, `mesh new` examples); `test/docs-rl56.test.ts` checks the names.

## Findings

### Major

- **M1. `N` and `mesh new` put secrets on tmux's command line and into the session environment.**
  `passEnv` (`src/cli/new-session.ts`, `NOT_PASSED`) copies *every* `MESH_*` variable except four.
  That includes `MESH_TOKEN` (a hub token: `src/cli/login.ts:309`, `src/cli/ledger.ts:179`),
  `MESH_KANIDM_SECRET` and the `MESH_HUB_*` family (e.g. `MESH_HUB_DB`), all of which
  `src/core/profiles.ts` already treats as reserved/secret. Each becomes `-e MESH_TOKEN=<value>` in
  the argv of `tmux new-session`, readable by any local user in `ps` while it runs, and (verified
  above) stays in that session's environment (`tmux show-environment -t <name>`) and in every
  window later opened in it. The code's own comment gives the reason not to do this ("`-e` values
  show in `ps`"). A person who exports `MESH_TOKEN` in their shell profile and presses `N` leaks
  it. `test_RL56_startFolderSession_env` has a `SECRET_TOKEN` but no secret `MESH_*` name, so it
  does not catch this.
  Fix: exclude credential names from `passEnv`: at least `MESH_TOKEN`, `MESH_KANIDM_SECRET` and
  every `MESH_HUB_*` (or keep an explicit allow list of the `MESH_*` names a Claude session needs:
  `MESH_CONFIG_DIR`, `MESH_STATE_DIR`, `MESH_CLAUDE_BIN`, `MESH_SYSTEM_CA`, …). Add those names to
  the env test as "not passed", and record the change under "Deviations" in the spec (REQ-NS-7 says
  "every `MESH_*` except four").

### Minor

- **N1. The "prefix + m comes back" hint can be wrong.** `startNew` checks `hasSession("mesh")`
  with the name hard-coded, so with `mesh --session work` (whose bootstrap bound `prefix + m` to
  `=work:0`) the hint depends on an unrelated session. And `bindReturnKey` is called only when F1
  *creates* the session: when it reuses an existing `mesh` session (made by hand, or the binding was
  lost with a server restart) nothing is bound, yet the status says `prefix + m comes back`. When
  F1 adds the `mesh` window to an existing session (REQ-AT-3), that window is not index 0, so the
  `=mesh:0` binding reaches another window. This follows the plan's steps, but the hint promises
  more than it checks. Suggest: bind on every bootstrap to `=<session>:mesh` (the window by name),
  and pass the F1 session name to the TUI for the hint check.
- **N2. F1's `-e` values leak into the whole `mesh` session.** `new-session -e` sets the session
  environment, so `MESH_TUI_TMUX=1` and the bootstrap-time `PATH` reach every later window of
  session `mesh` (`mesh run`'s Claude windows, `prefix + c` shells). Harmless for the loop guard
  (`TMUX` is set there, rule 1 wins), but surprising; either note it in the spec or unset
  `MESH_TUI_TMUX` from the session environment after the window starts (`set-environment -u`).
- **N3. `--session` names that tmux rewrites are not refused.** `mesh --session a.b`: tmux makes
  `a_b`, so the next `has-session -t =a.b` fails and `new-session -s a.b` then fails with a
  duplicate name, which ends in the fallback every time. Refuse `.` and `:` in `--session` (exit 2)
  like the other usage errors.
- **N4. `mesh new -x` exits 1, not 2.** `parseArgs` treats a single-dash word as a positional, so
  `-x` becomes the folder and the command exits 1 with `… is not a folder`. Part C says an unknown
  flag exits 2. Treat a positional starting with `-` as an unknown flag.
- **N5. No test that `N` is text in an open prompt.** The code is right (the prompt and confirm
  branches return before the `N` check), but no test types `N` into `s say` or the aide ask and
  asserts the panel did not open. One test pins it.
- **N6. `tuiCommand` does not pass `cwd: c.cwd` to `runTui`.** The picker root falls back to
  `process.cwd()`, which is the same in the binary, but `CliEnv.cwd` is the value tests and
  `bootstrapTmux` use. Pass it for consistency.

## Verdict

CHANGES_REQUESTED: 1 major (M1), 6 minor (N1 to N6). The tmux argv, the decision order, the loop
guard, the fallbacks, the reexec preconditions, the key handling and the panel rendering are correct
against the spec, every REQ-AT and REQ-NS has a behaviour test, `pnpm check`'s parts are green and
the branch merges cleanly. M1 must be fixed before release: pressing `N` must not expose a hub token
on the process list or in the tmux session environment.

## Fixes (round 1)

- M1: fixed in `src/cli/new-session.ts` (`passEnv` drops `MESH_HUB`, `MESH_HUB_*` and credential-like `MESH_*` names); test in `src/cli/new-session.test.ts` (`test_RL56_startFolderSession_env`); recorded under Deviations in `docs/specs/RL-56.md`.
- N1: fixed in `src/cli/tui-tmux.ts` (bind on every bootstrap, to `=<session>:mesh`), `src/mux/tmux.ts` (`bindReturnKey` window argument) and `src/cli/tui/tui.ts` (hint on `MESH_TUI_TMUX=1`); tests in `src/cli/tui-tmux.test.ts` and `src/cli/tui/tui.test.ts`; Deviations.
- N2: not changed; documented under Deviations in `docs/specs/RL-56.md` with the reason.
- N3: fixed in `src/cli/mesh-commands.ts` (`--session` with `.` or `:` exits 2); test in `src/cli/tui-tmux.test.ts`.
- N4: fixed in `src/cli/new-session.ts` (`mesh new -x` exits 2, unknown option); test in `src/cli/new-session.test.ts`.
- N5: test added in `src/cli/tui/tui.test.ts` (`test_RL56_N_in_prompt_is_text`).
- N6: fixed in `src/cli/mesh-commands.ts` (`runTui` gets `cwd: c.cwd`).
