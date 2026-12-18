Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-44 spec review, round 3

Scope: `docs/specs/RL-44.md` at 87a189e on `spec/aide` (revision r2), against the plan
`docs/plans/2026-12-16-aide.md` (C-1, C-3, C-4, C-6, C-9 in section 4; 5.3 and 5.5; LC-2 and LC-3
in section 7; the cycle and the branch table in section 8), reviews r1 and r2
(`docs/specs/reviews/RL-44-spec-r1.md`, `RL-44-spec-r2.md`), and the code at fca6c1f (`main`).
Reviewer: cold reviewer, 2026-12-16. I did not write the spec or the earlier reviews.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. The branch changes only `docs/`, so `corepack pnpm check` was
  not run for this round (baseline on `main`: 209 files, 3491 passed, 122 skipped).
- Code reads: `src/protocol/config.ts` (`DaemonConfig` 43-88, `MeshPaths` 119, `resolvePaths`
  144), `src/cli/context.ts` (`loadConfig` 30, `newConfig`, `saveConfig` 51),
  `src/cli/mesh-commands.ts:176-201` (`mesh setup`), `src/daemon/daemon.ts` (`bindOffered` 1466,
  `acceptLocal` 1473-1506, `acceptHeadless` 1509), `src/core/session-state.ts` (`applyObservation`
  353-397, `DUPLICATE_REASON` 344, `mergeDuplicates` 410-438), `src/protocol/agents.ts` (entry
  `cwd`, `sessionId`, `name`), `src/protocol/session.ts` (`claudeSessionIds` 76, `cwd` 78, `name`
  81), `.dependency-cruiser.cjs`, `package.json` (zod `^4.6.7`).
- Searches: every `DaemonConfig.parse` and `loadConfig(` in `src/` (CLI commands, `src/up.ts:87`,
  `src/cli/upgrade.ts:344`, 486, `src/mcp/shim.ts:33`); every `saveConfig(` in `src/` (one caller,
  `mesh-commands.ts:201`).

## Review r2 findings, checked again

| r2 | Now | Note |
|---|---|---|
| M1 | closed | `charterText(text, packs)` is pure in `src/claude/aide.ts`; its test needs no `src/core` import. The launch's `charter.md` is in `test/aide-daemon.test.ts`, `mesh skill --aide` in `test/aide-cli.test.ts` (`test/` is outside `depcruise src`). `src/core/aide-text.test.ts` imports `src/core` only. |
| N1 | closed | The binding moves to the record `mergeDuplicates` keeps. The kept record is in the same pid group and gets the ids of the ended one (`session-state.ts:428`), so the condition can hold. AC-2 tests it. |
| N2 | closed | A second key while the launch is `pending`; AC-3 and the opt-in run of AC-7 test it. N3 below is a rest. |
| N3 | closed | With a `target`, the aide check runs before the `GET`. N2 below is a wording conflict that this repair made. |
| N4 | closed in part | `.catch(undefined)` keeps every other key and every `mesh_*` tool working. Two rests: M1 (the AC is in the wrong work package) and N1 (`mesh setup` drops the key). |
| N5 | closed | `cwd` is a string in the schema; the route and `mesh doctor` check "absolute"; AC-11 and AC-18. |
| N6 | closed | The CLI sends `aideHome`; `pack add` uses the CLI value; AC-1 runs the daemon with another `XDG_DATA_HOME`. |
| N7 | closed | The checks write nothing; `aideHome` is made after they pass; AC-1 covers a refused ticket with `aide-live`. N4 (a) is a rest. |
| N8 | closed | The text rule covers `mcp.command`, `args` and the `env` values; the screen shows them as they are; AC-22 adds two cases. |
| N9 | closed | Recorded in "Deviations" with H1 as the owner of the plan note. |
| N10 | closed | (a) to (d) are done. |

## What was checked and holds

- **Code facts of the revision.** `DaemonConfig` is a non-strict `z.object` on zod 4, so
  `AideConfig.optional().catch(undefined)` parses a bad object as no key and drops unknown inner
  keys. The places that parse `daemon.json` are as REQ-AD-4 says (CLI, `mesh upgrade`, the shim) and
  also the daemon (`src/up.ts:87`), which then starts with no `aide` key; the ticket route reads the
  raw value again, so it can still answer 400 `aide-config`. `mergeDuplicates` keeps the record of
  the higher rank (step, then `seenByReconciler`) and ends the other as `DUPLICATE_REASON`, as
  REQ-AD-5 says. A reconciler entry has `cwd`, `sessionId` and `name` (`agents.ts`), so the second
  key can be computed. `acceptLocal` sends the `GET` before `findSession` (`daemon.ts:1478`, 1486),
  as REQ-AD-9 says.
- **Safety rules (5.3, 5.5).** No repair weakens one. The second key only adds exclusions. The
  binding move keeps the pid check of REQ-AD-5. The text rule now also covers the strings that run,
  so what `pack add` shows is what runs. `.catch(undefined)` can only remove the aide's config, never
  add a pack or a tool.
- **Module boundaries.** No new import direction. `charterText` is in `src/claude` and takes the text
  as input (`boundary-claude`); `src/protocol/aide-pack.ts` stays pure.
- **Plan coverage.** Plan LC-2 AC-1 to AC-13 still map to AC-1 to AC-13, and LC-3 AC-1 to AC-7 to
  AC-20 to AC-26. The new deviations (C-1 `cwd` "absolute" checked at use, `aideHome` from the CLI,
  the pack server's folder, the second key, the merge move) are each in "Deviations".
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - AC-11 needs `pack rm` behaviour that LC-2 does not have.** AC-11 (an LC-2 AC) says: "`mesh
  aide pack rm x` exits 1 and `daemon.json` is unchanged" for a bad `aide` key, and "Tests" puts
  "AC-11 (`doctor`, `pack rm`)" in `test/aide-cli.test.ts` (H3). In LC-2 the `pack` row calls H6's
  stub, which "prints `mesh aide pack comes with a later release` on stderr, exit 2" ("Who builds
  what", REQ-AD-3). The `aide` key check of `pack rm` is REQ-PK-4, which is LC-3 (H6, "starts after
  LC-2 is merged"). So at LC-2 the test gets exit 2, not 1, and step 12 ("`corepack pnpm check`
  green") cannot pass. H3 also cannot change the stub (one-owner rule). Fix: move the `pack rm` and
  `pack add` part of the bad-key case to an LC-3 AC (AC-22 or AC-23, `test/aide-pack-cli.test.ts`):
  "with an `aide` key that is not valid, `pack add <dir>` and `pack rm x` print `aide key in
  daemon.json is not valid: <reason>`, exit 1, no server started, `daemon.json` unchanged". Keep in
  AC-11 only the parse, the shim call, the ticket route and `mesh doctor`.

### Minor

- **N1 - `mesh setup` drops a bad `aide` key, with its packs.** `mesh setup` is the one writer of
  `daemon.json` today (`saveConfig`, `mesh-commands.ts:201`). It loads the file with `loadConfig`
  (`context.ts:32`, `DaemonConfig.parse`) and writes the parsed object back. With `.catch(undefined)`
  a bad `aide` object parses as no key, so a later `mesh setup --accept self` (or any other setup
  flag) writes `daemon.json` without the person's `aide` key, and the accepted packs are gone with no
  message. REQ-AD-4 guards `pack add` and `pack rm` for this reason ("so they do not write
  `daemon.json` again without the person's key"), but not `mesh setup`. Losing packs is not a safety
  gap (the aide gets less), so this is minor. Fix: `mesh setup` keeps the raw `aide` value when the
  parsed config has none and the file had one (write it back as it was), or refuses with the same
  text as `pack add`; add the case to AC-11. Say it in "Rollout" either way.
- **N2 - "The other replies do not change" against the new order of `acceptLocal`.** REQ-AD-9 says
  that with a `target` "`acceptLocal` first runs `findSession` and this check, then the `GET`", and
  "The other replies (`not logged in`, 404 for no match, the headless cases) do not change." Today a
  headless step with a `--session` that matches no session gets 409 `<step> runs headless; mesh
  accept <step> without --session` (`acceptHeadless`, `daemon.ts:1510`), because the `GET` comes
  first and the 404 at 1487 is never reached. If the 404 moves before the `GET` with `findSession`,
  that reply becomes 404. Fix: say that before the `GET` only the aide check runs (a `findSession`
  that finds an aide session gives 409 `aide-not-target`); the 404 for no match stays after the
  `GET`, where it is today.
- **N3 - The second key compares paths as strings.** The second key needs the session's `cwd` to be
  "the launch's folder". The session's `cwd` is the one Claude Code reports in `claude agents
  --json` (the process's working folder, a resolved path). The launch's folder is the CLI's
  `path.resolve` of `--dir`, `aide.cwd` or `aideHome`, which keeps a symbolic link (for example a
  `~/.local` that is a link). Then the key never matches, and the trust-dialog window of review r2 N2
  is open again. Fix: the launch records the `realpath` of its folder (the folder exists when the
  launch is recorded), and the second key compares that with the session's `cwd`. One case in AC-3
  (`aideHome` under a symbolic link).
- **N4 - Small gaps.** (a) REQ-AD-6: "When all checks pass, an `aideHome` that does not exist is
  made" - say "when the folder is `aideHome`". With `--dir` or `aide.cwd` nothing needs `aideHome`,
  and AC-12 expects no file under `aideHome`. (b) REQ-PK-4 step 2 makes `aideHome` before the
  question, so `n` in AC-22 ("writes nothing") leaves a new empty folder, and `pack add` makes a
  folder under `aideHome` with "no aide started" (AC-12). Say that the folder is the one thing step
  2 may make, in REQ-PK-4 and AC-12. (c) REQ-PK-2: "the names already match the name pattern below"
  - the pattern is in the item above. (d) REQ-AD-6 lists five ordered checks, but the
  `claudeConfigDir` and `aideHome` "must be absolute" check of the body is not in the list; put it at
  step 2 so the order is complete.
