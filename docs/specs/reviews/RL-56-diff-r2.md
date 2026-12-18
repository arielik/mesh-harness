Author-role: reviewer

Verdict: APPROVED

# RL-56 diff review, round 2

Scope: `git diff origin/main...feat/tui-tmux` at 0b2670b (merge base 6549f17, `origin/main` at
182406a): WP-1 to WP-5, their merges, the integration test commit 2bda32a, the round 1 review
(1165420) and its fix commit 0b2670b. 30 files, +2304 / -29. Checked against the plan
`docs/plans/2026-12-18-tui-tmux-sessions.md` (revision 2) and `docs/specs/RL-56.md`, including its
new Deviations entries. The owner's decisions (key `N`, no `workspaceRoots` rows) are not reopened.
Reviewer: cold reviewer, 2026-12-18. Earlier review: `RL-56-diff-r1.md` (CHANGES_REQUESTED, M1 and
N1 to N6).

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `pnpm check` as one script, with a private `PATH` shim so its nested `pnpm` calls reach 12.16.1:
  exit 0. `eslint .` clean, both `tsc --noEmit` clean, `depcruise`: no dependency violations (304
  modules, 1244 dependencies), `vitest run`: 266 files passed, 3 skipped; 4605 tests passed, 129
  skipped, 0 failed; `tsdown` and the web build: exit 0.
- I did not touch the default tmux server, any existing tmux session, the running daemon or `claude`.

## Round 1 findings, rechecked

- **M1 (credentials in `-e`): fixed.** `passEnv` (`src/cli/new-session.ts`) now drops `MESH_HUB`,
  every `MESH_HUB_*`, and any `MESH_*` name holding `TOKEN`, `SECRET`, `PASSWORD`, `PASSWD`,
  `CREDENTIAL`, `KEY` or `_PG_URL`, on top of the four step and start names. Against every `MESH_*`
  name the source reads (`rg -o 'MESH_[A-Z0-9_]+' src`), the credential-bearing ones (`MESH_TOKEN`,
  `MESH_KANIDM_SECRET`, `MESH_HUB_DB`, `MESH_TEST_PG_URL`, `MESH_HUB_URL`) are all excluded and the
  ones a Claude session needs (`MESH_CONFIG_DIR`, `MESH_STATE_DIR`, `MESH_CLAUDE_BIN`,
  `MESH_SYSTEM_CA`) still pass. `test_RL56_startFolderSession_env` asserts the exact sorted `-e` list,
  so a regression fails it. Recorded under Deviations.
- **N1: fixed.** `bootstrapTmux` binds `prefix + m` on every bootstrap (create, add window, reuse) to
  `=<session>:mesh`; `bindReturnKey` takes an optional window (default `0`, so `mesh run` is
  unchanged). The three bootstrap tests assert the `bind-key` argv. The TUI hint follows
  `MESH_TUI_TMUX=1` instead of a hard-coded `has-session mesh`; tested both ways.
- **N2: kept, documented** under Deviations with a reason that holds (rule 1 wins in those windows,
  `passEnv` never forwards `MESH_TUI_TMUX`).
- **N3: fixed.** `--session` with `.` or `:` (also `--session=x.y`) exits 2; tested.
- **N4: fixed.** `mesh new -x` is `unknown option -x`, exit 2; a word after `--` is still a folder.
- **N5: fixed.** `test_RL56_N_in_prompt_is_text` types `s`, `N` and asserts `say to one: N` with no
  picker and no start.
- **N6: fixed.** `tuiCommand` passes `cwd: c.cwd`.

## What was checked and holds

- **tmux argv and quoting.** Every new tmux call goes through the runner as separate argv words
  (`list-windows -t =<s>: -F #{window_name}`, `attach-session -t =<s>:mesh`, `bind-key m switch-client
  -t =<s>:mesh`, `new-session ... -e K=V ... claude -n <basename>`); no shell sees a folder or
  session name. Session names are `[A-Za-z0-9_-]` slugs that cannot start with `-`.
- **Decision order and loop guard.** `tmuxStartDecision` follows rules 1 to 6 exactly (`TMUX`
  non-empty, TTY, opt-outs, `MESH_TUI_TMUX=1` notice, no-tmux notice, bootstrap). `tmuxVersion()` is
  asked only when rules 1 to 4 already say bootstrap, so inside tmux no tmux process runs (REQ-AT-4).
- **Fallback and reexec.** `tmux` is resolved on `PATH` before anything is created (`execve` does
  not search `PATH`); not found, a failing tmux call, or a throwing `reexec` give one stderr line and
  `fallback`, after which `tuiCommand` runs the TUI in place and returns its code (REQ-AT-7). The
  bootstrap runs before `runTui`, so stdin is neither raw nor listened to (`checkReexecReady`).
  `bindReturnKey` ignores the exit code, so the new always-bind cannot turn a working bootstrap into
  a fallback.
- **Key conflicts.** Watch view, confirm line, prompts and the columns picker are handled before the
  panel and before `N`, so `N` in a prompt is text (now tested). In the panel every printable key is
  filter text except `N` (close, as specified); `n` on the sessions panel still calls `next`
  (`test_RL56_n_still_next`); the hints line reads `⏎ jump · N new · s say ...`.
- **Picker.** `.` first, `..` absent at `/`, ← / Backspace / Enter-on-`..` stop at `/`, ← lands on
  the folder we came from, a leading `.` in the filter re-lists with hidden folders, a readdir error
  empties the list, becomes the status and is cleared by the next good listing, keys other than Esc /
  `N` / Ctrl+C are ignored while a start runs, and a panel closed during a start is not reopened.
- **Panel height.** `renderNewSession` pads the body to `height - footer`, scrolls rows to keep the
  cursor visible and slices to exactly `height` (`test_RL56_picker_short_terminal`, 80x24 snapshot).
- **Requirements and tests.** REQ-AT-1 to 8 and REQ-NS-1 to 10 each have `test_RL56_*` tests that
  assert behaviour (argv, exact `-e` lists, exit codes, frames of a real `runTui` on a temp tree);
  the real-tmux tests use `-L` sockets and kill only that server.
- **Docs.** README, `howto.md`, `first-run.md` match the behaviour; `test/docs-rl56.test.ts` pins the
  names.

## Findings

### Major

None.

### Minor

- **m1. The spec body still describes the pre-r1 binding and hint.** `docs/specs/RL-56.md` Part A
  step 2 says `bindReturnKey(session, "m")` only when created; Part B says `prefix + m` is the
  binding to `=mesh:0` and the switched status omits the hint "when session `mesh` does not exist";
  Out of scope still talks about `=mesh:0`. Only the Deviations list says otherwise. Fold the r1
  changes into those paragraphs (or point each at its Deviation) so a reader of the contract does not
  get the old rule.
- **m2. A TUI started by `mesh run` no longer shows the `prefix + m comes back` hint.** `mesh run` binds
  `=mesh:0` (its window 0 is the TUI), but the hint now needs `MESH_TUI_TMUX=1`, which only F1 sets.
  The switch-back works; only the status text is lost, and the spec records it. Setting
  `MESH_TUI_TMUX=1` on `mesh run`'s TUI window (or another marker) would restore it.
- **m3. F1 now rebinds `prefix + m` server-wide on every start.** A person's own `prefix + m` binding,
  or the choice made with `mesh run --no-bind`, is overwritten each time `mesh` is opened outside
  tmux, with no opt-out short of `--no-tmux`. With two `--session` names the last bootstrap wins, so
  the other TUI's hint points at the wrong session. Worth a sentence in the guides at least.
- **m4. A fallback after tmux state was made leaves two TUIs.** When `reexec` throws after
  `new-session` / `new-window` succeeded, the TUI keeps running in the tmux window and a second one
  runs in place. Harmless (two TUIs are allowed), but the stderr line says "running without it" while
  the tmux TUI exists.
- **m5. `passEnv` is a deny list.** It catches today's names, but a future `MESH_*` variable that holds
  a secret under another name (or a URL with credentials, e.g. a `MESH_RELEASE_URL` with userinfo)
  would be forwarded. An allow list of the names a Claude session needs would fail closed.

## Verdict

APPROVED: 0 major, 5 minor (m1 to m5). The r1 major (credentials on tmux's argv) is fixed and pinned
by an exact-list test, N1 and N3 to N6 are fixed with tests, N2 is documented. The tmux argv, the
decision order, the loop guard, the fallbacks, the reexec preconditions, the key handling, the
picker navigation and the panel height are correct against the spec, every REQ-AT and REQ-NS has a
behaviour test, and `pnpm check` passes at 0b2670b.

## Where each finding went (fix round, 2026-12-18)

- m1: fixed in `docs/specs/RL-56.md` Part A (bootstrap steps 3 and 5), Part B (passEnv, start, status line), REQ-NS-6 and Out of scope; Deviations "Review r2" m1.
- m2: fixed in `src/cli/mesh-commands.ts` `runCommand` (`MESH_TUI_TMUX=1` on the TUI window when it binds); tests `src/cli/run-tui-env.test.ts`; Deviations "Review r2" m2.
- m3: not changed; recorded with the reason in `docs/specs/RL-56.md` Deviations "Review r2" m3, and a sentence in `docs/guide/howto.md` section 2.
- m4: fixed in `src/cli/tui-tmux.ts` `bootstrapTmux` (its own stderr line after the tmux steps worked); `test_RL56_bootstrap_fallback_reexec`; Deviations "Review r2" m4.
- m5: fixed in `src/cli/new-session.ts` (`PASSED_ENV` allow list); `test_RL56_startFolderSession_env`; Deviations "Review r2" m5.
