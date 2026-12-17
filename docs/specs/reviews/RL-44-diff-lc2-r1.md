Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-44 diff review (LC-2), round 1

Scope: `git diff origin/main...HEAD` on `feat/aide` at 8a0bbaa, the LC-2 part of RL-44: the red
tests (b091164, c053b37, b50d5a4, 0a0e7ab, 21d2a5f), the test fixes (242e35c, 6fe6fd0), H6's LC-2
items (5fa8e74, 17a14ef, 9cbe4eb) and H3's build (8f10103 to 8a0bbaa). Not in scope: REQ-PK-1 full
text and REQ-PK-4 to REQ-PK-9 (LC-3). Checked against `docs/specs/RL-44.md` (approved, review r4)
and `docs/plans/2026-12-16-aide.md` (sections 4, 5.3, 5.5, 8, contract C-9). Reviewer: cold
reviewer, 2026-12-16. No earlier LC-2 diff review exists.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at 8a0bbaa: exit 0. Lint, typecheck, `boundaries` (depcruise: no
  violation, 263 modules, 1005 dependencies) and build are clean. Tests: 223 files passed and 1
  skipped (224), 3723 passed, 123 skipped, 1 todo. The skipped file is `test/aide-e2e.test.ts`
  (opt-in); the todo is LC-3 part 7 in `src/core/aide-text.test.ts`.
- Baseline: `vitest run` on `origin/main` (05ccd64): 214 files, 3608 passed, 122 skipped. (The
  209 / 3491 of the task is the count before RL-43.) The branch adds 10 files and 115 tests.
- `corepack pnpm schemas` at 8a0bbaa: exit 0, `schemas/` unchanged (AC-12).
- Fail-first: a detached worktree at 21d2a5f (all red commits, no implementation), the six LC-2
  test files: 5 files failed and 1 skipped, 69 tests failed, 1 skipped (the opt-in). Each test
  fails on the missing behaviour: a missing module (`src/claude/aide.ts`, `src/store/aide-store.ts`,
  `src/cli/aide-commands.ts`, `src/protocol/aide-pack.ts`), a route that answers 404 `not found`
  (33 tests), a missing export or config key, the missing doctor and docs lines. No test fails on
  a set-up error of its own.
- Tests changed after the red commits: 242e35c (the AC-2 `grep` exits 1 when it finds nothing, so
  `execFileSync` threw; now the exit code 1 and an empty output pass) and 6fe6fd0 (the no-daemon
  cases used port 1, which fails the `daemon.json` schema before the no-daemon text). Both correct
  the set-up; no assertion is removed or made weaker. `test/helpers/aide-kit.ts` is unchanged since
  the red commits. H6's `src/protocol/aide-pack.test.ts` and `src/core/aide-text.test.ts` came
  with their modules (H6 LC-2 items, not red commits).
- Mutation runs at 8a0bbaa (one change at a time; `test/aide-daemon.test.ts`,
  `test/aide-cli.test.ts`, `test/aide-shim.test.ts`, `src/claude/aide.test.ts`,
  `src/store/aide-store.test.ts`):

  | Change to the implementation | Result |
  |---|---|
  | `quiet` does not ask `aideSession` | red, 7 tests (AC-3, AC-8, AC-10, AC-28) |
  | `acceptLocal`, `receive`, `say` or `assignNext` loses its aide check | red, 7 or 8 tests each |
  | the auto offer to an aide sid is not declined | AC-8 red |
  | a worker tool from the aide's pid is not refused | AC-4 red |
  | the ticket check does not compare the pid | AC-2 red |
  | the duplicate merge does not move the binding | AC-2 red |
  | the restart check does not mark `lost` | AC-10 red |
  | the second key, or its `realpath` form, is gone | AC-3 red (1 or 2 tests) |
  | the turn limit, the hour limit, `notes-full` or the note text check is gone | AC-15, AC-6 red |
  | a prompt hook before the last `Stop` opens a turn | AC-15 red |
  | `aide_read` lines not quoted; its sources or the notes' sources not added | AC-5, AC-6 red |
  | the second `claudeConfigDir` rule is gone; `Read(**/.env*)` is gone | AC-7 red |
  | `aide-live` checked after `aideHome` is made | AC-1, AC-9 red |
  | the "breaks a pack rule" notice gone; `pack-unknown` gone | AC-17 red |
  | `mesh setup` drops the raw `aide` key | AC-11 red (2 tests) |
  | `mesh aide` does not ignore SIGINT; does not unset `AIDE_ENV_UNSET` | AC-1 red |
  | `writeAideFiles` does not `chmod` the folder; `dontAsk` changed | AC-7, AC-1 red |
  | `mesh ls` loses the `[aide]` mark | AC-8 red |
  | an aide session binds a step from `X-Mesh-Step` | **all green** |
  | the 30-day prune deletes a launch whose uuid a live session holds | **all green** |

- Opt-in AC-7 (`MESH_E2E_CLAUDE=1 vitest run test/aide-e2e.test.ts`, installed Claude Code
  2.1.350): **fails** as delivered: the init event lists only `Glob`, `Grep`, `Read` (M1). With two
  test-only changes in a scratch worktree (the daemon's `meshCommand` is `[process.execPath,
  dist/main.mjs]` after `tsdown`, and Claude Code gets `MESH_CONFIG_DIR=<kit base>` so the shim reads
  the kit's `daemon.json`) it passes in 100 s: the init event lists exactly the five tools, the
  `Read` of the planted `.env` and of the file outside the folder are in `permission_denials`, no
  call answers `not-aide`, and `turnsToday` is 1. So the build meets C-9 on 2.1.350; the test does
  not show it.

## What was checked and holds

- **C-9 launch (REQ-AD-1).** `aideArgv` is the only builder of the command line and gives the exact
  list; `--model` only with `aide.model`. `writeAideFiles` makes the folder 0700 (also when it
  exists), each file 0600 through `writeFileAtomic`; `settings.json` has only `hooks` and
  `permissions`; `allow` is `mcp__mesh__aide_*` and the pack tools; `deny` is the fixed list, then
  `//<stateDir>/**`, `//<configDir>/**`, the ticket body's `claudeConfigDir` and the daemon's when it
  differs. `mcp.json` gives the ticket only through `env.MESH_AIDE`. The key in `settings.json` is
  under `stateDir`, which the aide cannot read. `charterText` is pure and matches REQ-AD-1.
- **Role and binding (REQ-AD-5).** `launchIds` holds every uuid of `aide.db`; `isAideSession` is
  the uuid key, else the second key (name `aide`, folder as given or its `realpath`, no Claude
  session id) only while a launch is `pending`. The binding, the duplicate move and the end run in
  `afterCommit`, inside `commit`, with no `await`. A launch binds once. The ticket check needs a
  `bound` launch, a live session and the same pid; a `pending` ticket starts a reconcile and waits
  up to 3 s. The restart check marks `lost` and keeps the uuid in `launchIds`. Without `aide.db`
  the daemon opens and makes nothing. No `MESH_ROLE` in `src/`.
- **Exclusions (REQ-AD-9).** `quiet` covers every aide session, so Stop delivery, paste, nudge,
  escalation and autopilot skip it, `held` keeps its messages, and `reservedForOffer` hides it from
  `pickSession`. The auto offer is declined with the note and acked. `acceptLocal` runs only the
  aide check before the `GET`; the headless 409 and the 404 stay where they were (AC-3). `next` and
  `say` are 409 `aide-not-target`; `receive` treats it as unknown. Labels, autopilot,
  session-accept and kill stay open. `GET /local/sessions` carries `aide`.
- **Tools (REQ-AD-7, REQ-AD-8, REQ-AD-10).** `AIDE_TOOLS` has the two tools; no key of `TOOLS`
  starts with `aide_`; `ToolCall.aide` is optional. The shim in aide mode lists only the aide
  tools, has no instructions and sends the ticket in each call. `/local/mcp/:tool` takes both
  tables; a worker tool with a ticket or from an aide pid answers `not-for-aide` before any hub call.
- **Reads, notes and turns (REQ-AD-11 to REQ-AD-13).** `aide_read` uses the RL-43 `readView`,
  quotes every line under the `MESH: data` header with the `authored` labels, ends with the
  `commands:` line, and passes the RL-43 codes. Notes are refused (not cleaned) for control and
  hidden characters; 20 per turn; 16 KB cut of the oldest; 10 instructions, pending and kept;
  `forget` needs a kept target; `instruction-decide` gives 404, 409 and 400 as specified.
- **Ticket route and config (REQ-AD-4, REQ-AD-6).** The checks run in the specified order and none
  writes a file; `aideHome` is made 0700 only when it is the folder and all checks passed.
  `DaemonConfig.aide` has `.catch(undefined)`; the route, `mesh doctor` and `mesh setup` give the
  reason; `mesh setup` writes the raw value back. `aide.db` and its `-wal`/`-shm` are 0600.
- **CLI (REQ-AD-2, REQ-AD-3, REQ-AD-15, REQ-AD-16).** `mesh aide` checks usage, the terminal and
  the version of `MESH_CLAUDE_BIN` before any ticket, sends an absolute `--dir`, the CLI's
  `claudeConfigDir` and `aideHome`, prints the notices, unsets `AIDE_ENV_UNSET`, ignores SIGINT and
  SIGQUIT and exits with Claude's code. The LC-4 rows exit 2; `pack` calls H6's stub.
- **Plan 5.3 and 5.5.** The aide has two tools; neither decides, writes outside `aide.db` or sends
  text to a session. Read text is quoted; instructions wait for the person's `y` (no `--yes`); notes
  carry the turn's sources; turn and hour limits exist (N2 for the hour window).
- **Boundaries.** `src/claude/aide.ts` imports `protocol` and `installer.ts` only;
  `src/core/aide-text.ts` imports `core` only; `src/protocol` imports nothing outside it. depcruise
  is clean.
- **Downstream names.** A grep of the added lines of `src/`, `test/` and `docs/guide` finds no
  product name of a downstream integration (plan section 8 rule). `MESH_AIDE_TEXT` is ASCII.
- **Docs (REQ-AD-17).** `docs/guide/aide.md` has the start, the folder and `--dir`, the trust
  dialog, the can and cannot table, the best-effort sentence, the `say`/`run` sentence, `/clear`,
  `/compact`, `/exit` and `!`, the next-start rule, the open items of 5.5 and the cost.
  `docs/README.md` and `docs/guide/status.md` link it.

## Findings

- **M1 (major) - the opt-in part of AC-7 cannot pass, and the trust-dialog run is not recorded.**
  `test/helpers/aide-kit.ts:36` gives the daemon `MESH_CMD = ["/usr/bin/node",
  "/opt/mesh/dist/main.mjs"]`, so the generated `mcp.json` starts a program that does not exist,
  and `test/aide-e2e.test.ts:35` gives Claude Code the test process's environment, so a working
  shim would read the person's own `daemon.json`, not the kit's. Scenario: `MESH_E2E_CLAUDE=1`
  with Claude Code 2.1.350; the init event lists `Glob`, `Grep`, `Read` and the test fails at line
  42 on every machine. AC-7's opt-in part is the only live check of C-9 on this build (the five
  tools, the denials with no dialog, the role before the first call), and the spec asks for it.
  The second opt-in item, S-b at the trust dialog ("the run records the result either way"), is
  not run and not recorded anywhere. Fix: in the e2e, give the daemon `[process.execPath,
  <repo>/dist/main.mjs]` (build first, as `test/helpers/world.ts:331` does for runs) and set
  `MESH_CONFIG_DIR` of Claude's environment to the folder of the kit's `daemon.json`; with these
  two changes it passed in this review. Then run the trust-dialog check by hand in a new folder and
  record the result (in the next review round or a note under `docs/spikes/`).
- **N1 (minor) - two REQ-AD rules have no test.** (a) REQ-AD-5: "A `SessionStart` of an aide session
  does not bind a step from `X-Mesh-Step`". Removing the check at `src/daemon/daemon.ts:2152`
  leaves every test green. The CLI unsets `MESH_STEP`, so this check is the daemon's own guard for
  a hook that carries the header anyway. (b) REQ-AD-17: the 30-day prune keeps a launch whose uuid a
  live session holds (`src/daemon/aide.ts:530`); removing that clause leaves every test green, and
  then that session stops being an aide session. Fix: a daemon test that sends the aide's
  `SessionStart` with `X-Mesh-Step` and checks no hub bind; a test that ages a non-bound launch past
  30 days while its session is live and checks it is still excluded after the next ticket.
- **N2 (minor) - the hour limit counts reads by the start of their turn.** `readsSince`
  (`src/store/aide-store.ts:267`) sums `reads` of the turns whose `at` is in the last hour. A turn
  that started 61 minutes ago and still reads is not counted, so up to 300 + 40 reads fit in one
  hour. Fix: count reads by their own time (a small `read` table, or a per-turn list of read times),
  or count every turn that is open or ended in the window.
- **N3 (minor) - turn bookkeeping uses stale rows.** `AideHost.read` (`src/daemon/aide.ts:339`)
  checks the limits and takes the turn row before `await readView`, then writes `after` and `reads`
  from that old row (`addSources`, line 290). A late prompt hook that closes the turn during the
  read, or a second call in the same turn, makes the write land on a closed turn or lose the other
  call's source and count. `lastStop` (`aide-store.ts:258`) also takes `ended_at` of a turn that a
  new prompt closed, not only of a `Stop`. Claude Code runs MCP tools without `readOnlyHint` one at
  a time, so the risk today is small. Fix: read the open turn again after the `await` and update
  with `reads = reads + 1` in SQL; keep the time of the last `Stop` apart from `ended_at`.
- **N4 (minor) - the guide's forbidden list is partial and has no commands.** REQ-AD-17 asks for
  "never decides: the forbidden list of 5.3 with the person's commands". `docs/guide/aide.md` names
  about half of the list (no overrule, spot check, sink, fleet pause or resume, decider, pulse,
  profile, preset, topic and roster writes, login, logout, upgrade, tokens) and no command. Fix: a
  table from `AIDE_FORBIDDEN` (the same rows as the charter), or the full list with the commands.
- **N5 (minor) - files that the spec does not name.** New `src/daemon/aide.ts`,
  `src/daemon/http-error.ts`, `test/aide-shim.test.ts`, `src/cli/aide-pack-commands.test.ts`, and
  the changed `src/protocol/fs.ts` (`aideFolderInState`) are not in the spec's file list
  (Deviations, "Files not in the plan's LC-2 list"). The Tests section says `test/cli-help.test.ts`
  adds `aide`; the help test is in `test/aide-cli.test.ts:354` and `cli-help.test.ts` is unchanged.
  Fix: name them in the spec's Deviations with their owner (H3) at release.
- **N6 (nit) - two first tickets at the same time open `aide.db` twice.** `openStore`
  (`src/daemon/aide.ts:132`) checks `this.store` before an `await`, so two tickets before the store
  exists open two handles; one is never closed. The later ticket also writes over the earlier
  launch's `mcp.json`; the earlier aide then gets `not-aide` (a safe failure). Fix: keep the open
  promise and await it.

## Declared choices

Accepted: the daemon side in a new `src/daemon/aide.ts` (`AideHost`) in place of
`src/daemon/tools.ts`; `HttpError` moved to its own file; `aideFolderInState` in `src/protocol/fs.ts`
(shared by the route and `mesh doctor`); the `not-aide` text for a daemon without the `paths`
option; `mesh doctor`'s extra `!` line when `MESH_CLAUDE_BIN` is not found; `forget` taking an
optional text (it shows the target's text by default).

## To close this review

Fix M1: make the opt-in AC-7 test pass with the two seam changes, run it, and record the
trust-dialog check. N1 to N6 may wait; N1 is cheap with M1. Round 2 re-runs `corepack pnpm check`,
the opt-in AC-7 run and the two green rows of the mutation table.
