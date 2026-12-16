Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-44 spec review, round 2

Scope: `docs/specs/RL-44.md` at c05de18 on `spec/aide` (revision r1), against the plan
`docs/plans/2026-12-16-aide.md` (C-1, C-3, C-4, C-6, C-9 in section 4; 5.3 and 5.5; LC-2 and LC-3
in section 7; the cycle, the agents and the branch table in section 8), review r1
(`docs/specs/reviews/RL-44-spec-r1.md`), the spike `docs/spikes/s11-aide-launch.md`, RL-43 as it is
on `feat/status-reads` (9ebec0a), and the code at fca6c1f (`main`). Reviewer: cold reviewer,
2026-12-16. I did not write the spec or review r1.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. The branch changes only `docs/` (5 files against `main`), so
  `corepack pnpm check` was not run for this round.
- Code reads: `src/daemon/daemon.ts` (`reservedForOffer` 417, `quiet` 423, `held` 432, `receive`
  1049-1078, `ownerNotice` 1082, `handleOffer` 1294, `bindOffered` 1466, `acceptLocal` 1473-1506,
  `acceptHeadless` 1509, `toolHost` 1590, `assignNext` 1695, the hook route 1848-1871, `applyEvent`
  1875-1905, `say` 2083, `deliverPending` 2092-2135), `src/daemon/hub-link.ts:459`,
  `src/core/session-state.ts` (`bind` 114, `applyEntry` 286-300, `applyObservation` 353-397,
  `mergeDuplicates` 410-438), `src/protocol/session.ts:179`, `src/protocol/tools.ts:125-139`,
  `src/mcp/shim.ts:33`, 40-75, `src/main.ts:128-136`, `src/claude/installer.ts:30-60`,
  `src/claude/version.ts`, `src/store/db.ts:281-285`, `src/up.ts:140-144`,
  `src/core/profiles.test.ts:170-186`, `src/cli/mesh-commands.ts:416-458`, `src/cli/context.ts:32`,
  51, `src/cli/kill-command.ts:19`, `test/cli-help.test.ts`, `package.json` (`boundaries`),
  `.dependency-cruiser.cjs`; RL-43 REQ-SR-3 and REQ-SR-6 on `feat/status-reads`.
- Searches: every caller of `queueMessage`, `deps.paste` and `wakeBackground` in `src/daemon/`;
  every `DaemonConfig.parse` in `src/`; `SessionsResponse` in `src/`, `scripts/` and `schemas/`.

## Review r1 findings, checked again

| r1 | Now | Note |
|---|---|---|
| M1 | closed | Every exclusion is keyed on `aideSession(sid)` (a launch uuid in `claudeSessionIds`, any state). The only text paths are `deliverPending` (paste, wake) and the Stop reply; both stop at `held`/`quiet`. `receive` "unknown" is acked `failed` at `hub-link.ts:459`, so nothing is queued. AC-28 tests the three cases. Two edges remain: N1, N2. |
| M2 | closed | `acceptLocal` with an aide `target` is 409. N3 is a wording conflict in the ACs that this repair made. |
| M3 | closed | `TOOL_NAMES` has 17 names (`tools.ts:129`); AC-4 loops over it. |
| M4 | closed | `checkPack` checks only the form; the rule failure has its own notice (AC-17). |
| M5 | closed | The protocol `Session` does not change; `SessionsResponse` is not in `schemas/` or `scripts/`. The plan's release table puts the hub field `role` in `aide-session`, so the deferral follows the plan. N9 asks for the plan note. |
| N1 | closed | `claudeVersion(runner, bin)`; AC-1 and AC-18 use `MESH_CLAUDE_BIN`. |
| N2 | closed | `aideDir` made 0700 before `openSyncDb`; AC-7 covers umask 022 and an existing 0755 folder. |
| N3 | closed | Deviation recorded; AC-2 has the `ended` ticket. |
| N4 | closed | REQ-AD-11 and AC-15. |
| N5 | closed | `...` in the table; AC-20 checks ASCII. |
| N6 | closed | The text rule refuses a control or hidden character; `stripUnsafe` removes sequences first. N10 is a small rest. |
| N7 | closed | Each requirement now has an AC. |
| N8 | closed | The files are listed with owners. |
| N9 | closed | The `pack` row calls H6's `packCommand` stub. |
| N10 | closed | Deps `isTTY` and `spawnClaude`; the CLI sends an absolute `--dir`. N6 below is about the other way to reach 400 `aide-dir`. |
| N11 | closed | The ticket body carries `claudeConfigDir`. |
| N12 | closed | AC-24 and Deviations. |
| N13 | closed | REQ-AD-13. |

## What was checked and holds

- **Code facts.** The new references are right: `receive` at `daemon.ts:1049` (an unknown session
  gives `"unknown"`), `SessionsResponse` at `session.ts:179` (a local body, not in `schemas/`),
  `line` at `mesh-commands.ts:416` (the `[oc]` mark at 421), `mesh ls --json` prints the whole reply
  (so `aide` is in it), `openSyncDb` makes the folder with the umask mode (`db.ts:283`),
  `process.stdin.isTTY` in `kill-command.ts:19`, `claudeVersion` runs `claude` only, `MESH_CLAUDE_BIN`
  at `up.ts:142`, `mesh mcp` takes `claudePid: process.ppid` (`main.ts:133`), the hook sends
  `X-Mesh-At`, `X-Claude-Pid: ${CLAUDE_PID:-$PPID}` and `X-Mesh-Step` (`installer.ts:33-38`), so
  `CLAUDE_PID` in `AIDE_ENV_UNSET` makes the hook report Claude's own pid. `test/cli-help.test.ts`
  loops over every command, so `aide` needs no change there.
- **The binding point.** `applyEvent` commits, then reads the step hint; a binding between the two
  has no `await`. The spike says `claude agents --json` reports the aide with its pid and its Claude
  session id (S-b), so the uuid reaches `claudeSessionIds` through `applyEntry`/`addClaudeId`.
- **Superseded launch with rewritten files.** The files of `<stateDir>/aide/` are shared by all
  launches. A Claude of a superseded launch that reads `mcp.json` after the second ticket gets the
  new ticket. Its calls come from another pid, so the pid check of REQ-AD-5 refuses them, also
  after the 3 s wait. Nothing is weakened.
- **Module boundaries for code.** `src/claude/aide.ts` takes the charter and `meshCommand` as input;
  `src/store/aide-store.ts` imports `protocol` only; `src/protocol/aide-pack.ts` is pure (with
  `stripUnsafe` and `quotePackResult`); `src/cli/pack-proxy.ts` imports `protocol` and the SDK
  client (the spawn is inside `node_modules`, which `processes-only-in-adapters` does not follow);
  `src/up.ts` and `src/main.ts` are in no module. Exception: M1 (test files).
- **Plan coverage.** Plan LC-2 AC-1 to AC-13 map to AC-1 to AC-13 and LC-3 AC-1 to AC-7 to AC-20 to
  AC-26. The 5.3 forbidden set has one row each with a real command. The 5.5 controls are carried
  (quoted reads and pack results, a `y` on each standing instruction, at most 10 of 300 characters,
  sources on notes, per-turn and per-hour limits), and the four open items are in the guide.
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - Two ACs are placed in a `src/core` test that must import `daemon` or `cli`.** "Tests" puts
  "RL-44 AC-20" and "AC-21" in `src/core/aide-text.test.ts`. `pnpm boundaries` runs `depcruise src`
  (`package.json:44`), so test files under `src/core/` are checked, and `boundary-core` allows only
  `protocol`.
  - AC-21 checks "the charter of a launch with two accepted packs". The charter is assembled in the
    daemon (REQ-AD-14: "The charter is `MESH_AIDE_TEXT`, then for each kept pack ..."; REQ-AD-1:
    "the charter text given by the caller (REQ-AD-14 builds it)"). A test in `src/core` cannot
    start a launch or call a daemon function.
  - AC-20 starts with "`mesh skill --aide` prints `MESH_AIDE_TEXT`". That is `skillCommand` in
    `src/cli/mesh-commands.ts`; `src/core` cannot import it.

  A tester who follows "Tests" either breaks `boundary-core` or cannot write the test. Fix: give
  the charter assembly one pure function, for example `charterText(text, packs)` in
  `src/core/aide-text.ts` (H6) or in `src/claude/aide.ts` (H3), that REQ-AD-14 calls; test AC-21 on
  that function in the same module's test, and the launch part in `test/aide-daemon.test.ts`. Move
  the `mesh skill --aide` part of AC-20 to `test/aide-cli.test.ts`. Name the owner of the function
  in "Who builds what".

### Minor

- **N1 - A merge of two records ends the bound launch.** REQ-AD-5: "The launch ends (`ended`)
  when its session ends." RL-37 `mergeDuplicates` (`session-state.ts:410`) ends one of two live
  records with the same pid as `DUPLICATE_REASON` and moves its Claude session ids to the record it
  keeps; it keeps the record the reconciler saw (rank) before a hook record. If the binding went to
  the hook record, the launch becomes `ended` while the aide runs; every aide tool then answers
  `not-aide`. The exclusions still hold (the uuid moves to the kept record), so this is not a safety
  gap. Fix: a session that ends as a duplicate does not end the launch; the binding moves to the
  kept record when it has the launch's uuid and pid. Add it to AC-10 or AC-2.
- **N2 - The exclusions rely on the reconciler seeing the uuid.** `aideSession` is true only when
  `claudeSessionIds` holds the uuid. The spike saw the session id in `claude agents --json`, but it
  did not test the state while the trust dialog is open (S-f), when no hook has fired. A record with
  the pid and no session id in that window is an ordinary session: an auto offer can pick it, and the
  brief is pasted at the trust dialog. Fix: say in REQ-AD-5 that the spike result S-b (session id
  present before any hook) is an assumption the opt-in run of AC-7 checks at the trust dialog, or
  add a second key: while a launch is `pending`, a live record named `aide` in the launch's folder
  with no session id is also an aide session.
- **N3 - "No hub request" against the order of `acceptLocal`.** AC-3: "`mesh accept <step>
  --session <the aide's sid>` is 409 `aide-not-target` with no hub request"; AC-8 and AC-28: "no hub
  call". REQ-AD-9: "The check runs after `findSession` and before the hub's accept." In
  `acceptLocal` the `GET /v1/steps/<step>` call comes before `findSession` (`daemon.ts:1478`). An
  implementation that follows REQ-AD-9 makes one hub request and fails AC-3 when the test counts
  World `requests`. Fix: in REQ-AD-9, resolve the `target` and check it before the `GET`; or write
  "no accept request" in AC-3, AC-8 and AC-28.
- **N4 - The `aide` key can break every `mesh` command.** `DaemonConfig.parse` runs in the CLI
  (`context.ts:32`), in `mesh upgrade`, and in the shim on every worker tool call (`shim.ts:33`). In
  this release the person sets `aide.cwd` and `aide.model` by hand ("Out of scope"). With the C-1
  ranges in the schema, one typo in the `aide` key (`maxContext: 1000`, `model: ""`) makes the whole
  file fail to parse, and every session's `mesh_*` tools fail with it. Fix: say that a bad `aide`
  object does not fail `DaemonConfig` (for example the `aide` schema has `.catch(undefined)`, and the
  ticket route and `mesh doctor` report `aide key in daemon.json is not valid: <reason>`), and add it
  to AC-11.
- **N5 - `aide.cwd` "absolute path" against AC-1.** REQ-AD-4 types `cwd` as "absolute path". AC-1
  expects "a relative `aide.cwd` ... 400 `aide-dir`". If the schema checks "absolute", a relative
  value fails the config parse (N4) and the route never answers 400. Fix: the schema takes a string
  of 1 or more characters; the ticket route and `mesh doctor` check that it is absolute.
- **N6 - `aideHome` from two environments.** The daemon computes `aideHome` from its own
  `MESH_AIDE_HOME` and `XDG_DATA_HOME` (REQ-AD-6); `mesh aide pack add` step 2 computes it in the CLI
  ("folder `aide.cwd` or `aideHome`, made if missing"). Under the systemd unit the daemon does not
  have the person's `XDG_DATA_HOME` (the same reason as r1 N11), so the two can differ; the CLI also
  does not say mode 0700 when it makes the folder. Fix: `pack add` takes the folder from the daemon
  (for example `cwd` of `GET /local/aide`), or the ticket body carries the CLI's `aideHome` as it
  carries `claudeConfigDir`; the CLI makes the folder with mode 0700.
- **N7 - "Nothing is written" with a made `aideHome`.** REQ-AD-6 makes a missing `aideHome` in the
  folder checks, before the `aide-live` check that says "Nothing is written". Fix: check `aide-live`
  first, or make `aideHome` after all checks pass.
- **N8 - The manifest strings are cleaned on the screen but run as written.** REQ-PK-4 step 4: "The
  command, args and names pass `stripUnsafe`". The text rule of REQ-PK-2 (review r1 N6) covers only
  `AIDE.md` and the captured tools. An `args` string with a hidden or bidi character is shown cleaned
  and passed to the server raw. Fix: apply the text rule also to `mcp.command`, `args`, the `env`
  values and the `inherit` names, and show them as they are; add one case to AC-22.
- **N9 - The plan note for `Session.role`.** Plan section 8: "a contract is changed only in section 4
  of this file, with a note to the other owners". C-4 lists `Session.role` above the `--- LC-4 ---`
  line (so in LC-2), and LC-2 Files has `session.ts (role)`; the release table puts the hub field in
  `aide-session`. The spec takes the release table and records the deviation. Fix: add to
  "Deviations" that the plan's C-4 gets a note (H1 or the owner) that `Session.role` comes with
  LC-4, so the LC-4 spec and H5 (who builds the TUI against C-4) read the same thing.
- **N10 - Small gaps.** (a) REQ-PK-7 and C-6 say the server's folder is `aide.cwd`; the spec uses
  the launch's folder (also `--dir` or `aideHome`). That is right, but put it in "Deviations".
  (b) REQ-AD-11 opens a turn at the first aide tool call when none is open; say that a `pack-call`
  report opens one too. (c) REQ-AD-6: `claudeConfigDir` that is not absolute is "400" with no code;
  name it (`aide-dir`, or a new code in the list of "Deviations"). (d) AC-24 checks a changed
  description; add "a tool the server adds after `pack add` is not listed" (REQ-PK-6, plan LC-3
  AC-5 "a tool or description changed later").
