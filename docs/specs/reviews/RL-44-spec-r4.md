Author-role: reviewer

Verdict: APPROVED

# RL-44 spec review, round 4

Scope: `docs/specs/RL-44.md` at f052ab6 on `spec/aide` (revision r3), against the plan
`docs/plans/2026-12-16-aide.md` (C-1, C-3, C-4, C-6, C-9 in section 4; 5.3 and 5.5; LC-2 and LC-3
in section 7; the cycle and the branch table in section 8), reviews r1, r2 and r3
(`docs/specs/reviews/RL-44-spec-r1.md`, `RL-44-spec-r2.md`, `RL-44-spec-r3.md`), and the code at
6fe4b99 (`main`). Reviewer: cold reviewer, 2026-12-16. I did not write the spec or the earlier
reviews.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. The branch changes only `docs/` (7 files against `main`), so
  `corepack pnpm check` was not run for this round (baseline on `main`: 209 files, 3491 passed, 122
  skipped).
- Code reads: `src/cli/mesh-commands.ts` (`setupCommand` 77, `loadConfig` at 182, `saveConfig` at
  201, `skillCommand` 299, `doctorCommand` 310, `line` 416), `src/cli/context.ts` (`loadConfig` 30,
  `saveConfig` 51), `src/protocol/config.ts` (`DaemonConfig` 43-88, non-strict `z.object`),
  `src/daemon/daemon.ts` (`meshCommand` 169, `reservedForOffer` 417, `quiet` 423, `receive` 1049,
  `acceptLocal` 1473-1506, `acceptHeadless` 1509, `assignNext` 1695, `applyEvent` 1875,
  `reconcileOnce` 1988, `say` 2083, `/local/mcp/` 2239), `src/core/session-state.ts` (`findSession`
  628-644), `src/daemon/runs.ts:602`, `src/protocol/tools.ts` (`TOOLS` 9, `ToolCall` 132),
  `src/mcp/shim.ts` (33, 56-57), `src/core/profiles.ts:94`, `src/core/profiles.test.ts:178`,
  `src/store/db.ts:281-283`, `src/store/daemon-store.ts:8`, `src/claude/installer.ts` (44, 57),
  `src/protocol/session.ts:179`, `src/core/offers.ts:48`, `src/main.ts:128`.
- Searches: every writer of `daemon.json` in `src/` (only `saveConfig`, one caller at
  `mesh-commands.ts:201`); every `DaemonConfig.parse` and `loadConfig(` in `src/`; product names of
  downstream integrations in the spec (none).

## Review r3 findings, checked again

| r3 | Now | Note |
|---|---|---|
| M1 | closed | The bad-key case of `pack add` and `pack rm` is in AC-22 (LC-3, `test/aide-pack-cli.test.ts`). AC-11 keeps only what LC-2 builds: the parse, the shim call, the ticket route, `mesh doctor`, `mesh setup`. At LC-2 the `pack` row is the stub (exit 2), and no LC-2 AC expects exit 1 from it. |
| N1 | closed | `mesh setup` writes the raw `aide` value back and prints the `!` line (REQ-AD-4); AC-11 tests a bad key and a valid key with packs and a later inner key (deep equal); Rollout says only an older `mesh setup` loses the packs. N3 below is a rest for `pack add`. |
| N2 | closed | Only the aide check runs before the `GET`; the headless 409 (`daemon.ts:1510`) and the 404 (`daemon.ts:1487`) stay after it; AC-3 tests both. N1 below is a rest. |
| N3 | closed | The launch records its folder and its `realpath`; a session `cwd` equal to either matches; AC-3 adds `aideHome` under a symbolic link. N2 below is a rest (where the `realpath` is stored). |
| N4 | closed | (a) REQ-AD-6 makes `aideHome` only when it is the folder; (b) REQ-PK-4 step 2, AC-12 and AC-22 name the empty `aideHome`; (c) "the item above"; (d) check 2 holds the `claudeConfigDir` and `aideHome` check. |

## What was checked and holds

- **Code facts of the revision.** `setupCommand` is at `mesh-commands.ts:77`; it loads with
  `loadConfig` (182) and writes with `saveConfig` (201), the one writer of `daemon.json` in `src/`.
  `acceptLocal` sends the `GET` at 1478 and gives the 404 at 1487 after `acceptHeadless` (1481) and
  the headless-policy 409 (1482), as REQ-AD-9 and AC-3 say. Every other line reference of the spec
  that I opened is right (list in "Runs").
- **No regression from the repairs.** The raw write of `mesh setup` can only keep the person's
  `aide` value; it adds no pack and no tool. Moving the bad-key case of `pack rm` to LC-3 removes the
  conflict with the stub and leaves the REQ-PK-4 rule in place. The `realpath` match only widens the
  second key, which only adds exclusions. Moving only the aide check before the `GET` keeps every
  other reply of `/local/accept` where it is today.
- **Safety rules (5.3, 5.5).** No repair weakens one. The forbidden table of REQ-PK-1 still has one
  row for each item of 5.3 with the person's command. The 5.5 controls are carried (quoted reads and
  pack results, a `y` for each standing instruction, at most 10 of 300 characters, sources on notes,
  per-turn and per-hour limits), and the four open items are in REQ-AD-17.
- **Module boundaries (`.dependency-cruiser.cjs`).** No new import direction. `charterText` is in
  `src/claude` and takes the text as input; `src/protocol/aide-pack.ts` is pure;
  `src/core/aide-text.test.ts` imports `src/core` only; the CLI-side tests are under `test/`.
- **Plan coverage.** Plan LC-2 AC-1 to AC-13 map to AC-1 to AC-13 here (N4 is a small rest of plan
  AC-11), and LC-3 AC-1 to AC-7 map to AC-20 to AC-26. Each deviation of the revision is in
  "Deviations".
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

None.

### Minor

- **N1 - `acceptLocal` can resolve the target twice.** REQ-AD-9 runs `findSession` and the aide check
  before the `GET`, then "the route goes on as today", and today `findSession` runs again at
  `daemon.ts:1486`, after the `await` of the `GET`. The two calls can give different sessions: the
  aide's `name` is `aide`, so `mesh accept <step> --session aide` with no match before the `GET` can
  match an aide that starts during the `GET`, and that session then gets `bindOffered`. `quiet` still
  stops the paste, but the aide holds a step, which C-4 forbids. The window is one hub round trip,
  so this is minor. Fix: say that the route uses the session it found before the `GET` (and gives
  the 404 for no match after the `GET` from that result), or that the aide check runs again on the
  session found after the `GET`.
- **N2 - Where the `realpath` of the launch's folder is kept.** REQ-AD-5 says the launch records its
  folder as given and its `realpath`, but the `launch` table of REQ-AD-17 has only `cwd`. REQ-AD-5
  also says nothing about a `pending` launch at a daemon restart (RL-33 re-exec while the person is
  at the trust dialog): the uuid key still works from `launchIds`, but the second key needs the
  `realpath`, and the 10-minute expiry needs a start time. Fix: add a column (for example
  `cwd_real TEXT`) or say that the daemon computes the `realpath` again when it loads a `pending`
  launch; say that a `pending` launch stays `pending` at a restart and expires 10 minutes after
  `created_at`.
- **N3 - `pack add` and `pack rm` drop a later inner key.** REQ-AD-4 keeps the whole C-1 shape "so
  that a mesh of this release keeps a key that a later release writes", and `mesh setup` now writes
  the raw `aide` value back. But REQ-PK-4 step 6 writes the parsed config with `saveConfig`, and the
  parse drops the unknown inner keys of `aide` (AC-11). So `pack add` and `pack rm` lose a key that a
  later release wrote inside `aide`, which `mesh setup` keeps. Fix: `pack add` and `pack rm` start
  from the raw `aide` value and change only `packs`; one case in AC-22 or AC-23.
- **N4 - Plan LC-2 AC-11, "an older mesh ... ignores `aide/` and the `aide` key", has no AC of its
  own.** AC-11 here tests that `DAEMON_MIGRATIONS` and the `daemon.db` schema do not change, so an
  older daemon runs on the state folder. That the older config parse ignores the `aide` key is true
  (`DaemonConfig` is a non-strict `z.object`, `config.ts:43`), but no AC says it. Fix: one line in
  AC-11, for example "`DaemonConfig.omit({aide: true}).parse` (the shape of 0.1.63) of a file with a
  full `aide` key succeeds".
- **N5 - Small gaps.** (a) AC-1: "runs that argv ... in `aideHome`, which it made empty" - the daemon
  makes `aideHome` (REQ-AD-6), not `mesh aide`; write "which the ticket route made". (b) REQ-PK-4:
  with a bad `aide` key, `pack ls` reads no `aide.packs` and prints `No packs.`; say that `pack ls`
  prints the same `aide key in daemon.json is not valid` line (exit 1), as `pack add` and `pack rm`
  do.
