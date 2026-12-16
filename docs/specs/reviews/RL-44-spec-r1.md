Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-44 spec review, round 1

Scope: `docs/specs/RL-44.md` at a3355bc on `spec/aide`, against the plan
`docs/plans/2026-12-16-aide.md` (contracts C-1, C-3, C-4, C-6, C-9 in section 4; 5.3 and 5.5;
LC-2 and LC-3 in section 7; the cycle, the agents and the branch table in section 8), the spike
`docs/spikes/s11-aide-launch.md` with its judge file, RL-43 as it is on `feat/status-reads`
(9ebec0a), and the code at fca6c1f (`main`). Reviewer: cold reviewer, 2026-12-16. There is no
earlier review of this spec.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- No code changed on the branch; `corepack pnpm check` was not run for this round.
- Code reads: `src/daemon/daemon.ts` (`reservedForOffer` 417, `quiet` 423, `held` 432,
  `handleOffer` 1294, `acceptLocal` 1473-1500, `sessionAccept` 1571, `assignNext` 1695,
  `setAutopilot` 1710, Stop of a quiet session 1859, `applyEvent` 1875-1905, `reconcileOnce`
  1988-2003, `autopilot` 2063, `say` 2083, `deliverPending` 2092-2135, `/local/mcp/` 2239, the
  route list 2217-2290), `src/daemon/runs.ts:601-602`, `src/daemon/hub-link.ts` (`syncedSessions`
  95, `sessionMetadata` 107), `src/core/offers.ts:48`, `src/claude/installer.ts` (38, 44, 57),
  `src/claude/version.ts`, `src/claude/trust.ts:16`, `src/mcp/shim.ts`, `src/main.ts:128-136`,
  `src/up.ts:135-150`, `src/protocol/tools.ts`, `src/protocol/config.ts` (43, 119-170),
  `src/protocol/session.ts:67`, `src/protocol/hub.ts:70`, `src/store/daemon-store.ts`,
  `src/store/db.ts:281-296`, `src/core/profiles.ts:94`, `src/core/profiles.test.ts:170-186`,
  `src/cli/mesh-commands.ts` (299, 310-350, 416-430), `src/cli/context.ts:51`,
  `test/schemas.test.ts`, `scripts/schemas.ts`, `schemas/hub-api.openapi.json`,
  `test/fixtures/claude/fake-claude/claude`, `.dependency-cruiser.cjs`.
- Command check: each command of the REQ-PK-1 table exists in `src/cli/` (`step approve|reject
  --reopen|resume|park`, `goal approve|revise|replan|drop`, `answer`, `debrief`, `decide`, `items
  resolve|sink|retarget`, `accept`, `decline`, `setup --accept|--team-offers|--remote-stop|
  --share-sessions`, `fleet pause|resume`, `decider suspend|lift`, `pulse add|update|rm`, `profile`,
  `preset`, `topic`, `agent`, `login`, `logout`, `upgrade`, `hub token`).

## What was checked and holds

- **Code facts.** Every line reference of the spec points at the named code: `installer.ts:38`
  (`X-Mesh-Step`), 44 (`meshHookGroup`), 57 (`expectedHookKinds`); `daemon.ts:169`
  (`meshCommand`), 417, 423, 1049, 1695, 1875, 1988, 2083, 2239; `runs.ts:602`; `up.ts:142`;
  `profiles.ts:94`; `tools.ts:9`, 132; `shim.ts:56-57`; `offers.ts:48`; `hub-link.ts:107`;
  `mesh-commands.ts:299`, 310, 416; `db.ts:281`; `context.ts:51`; `main.ts:128`. `DAEMON_MIGRATIONS`
  has 4 entries. `PROMPT_EXPANSION_SINCE` is 2.1.322, so AC-7's "no `UserPromptExpansion` for
  2.1.314" is right. `MIN_CLAUDE_VERSION` is 2.1.314. `DaemonConfig` and `Session` are `z.object`
  (unknown keys dropped), so the rollback notes on `daemon.json` and on stored sessions hold.
  `sessionMetadata` builds its record field by field, so it does not copy `role`. The `trust.ts`
  comment is as the spike says. Exceptions: M3, M5 and N1.
- **The binding point.** `applyEvent` commits `applyHook` and then reads `ev.stepHint`; a binding
  placed between the two runs before the hint and with no `await`, so "the step hint is ignored"
  can be built. `reconcileOnce` commits `applyObservation` after its only `await`, so a binding
  there is in the same synchronous step. `AgentEntry` has `sessionId`.
- **Exclusions that `quiet` gives.** `quiet` feeds `reservedForOffer` (both `pickSession` calls),
  `held` (no delivery, no expiry), the Stop reply and `autopilot`. So a role session is not picked
  by `pickSession`, gets no paste and no nudge. Exceptions: M1 and M2.
- **`MESH_ENV_RESERVED`.** The test walks `src/` only, skips test files and needs every
  `MESH_[A-Z0-9_]*` name there in the list. `MESH_AIDE`, `MESH_AIDE_HOME` and `MESH_AIDE_TEXT` are
  the new names; `MESH_E2E_CLAUDE` is only in `test/`. AC-16 can pass with the test unchanged.
- **Module boundaries.** `src/core/aide-text.ts` imports `VIEWS` from `core`; `src/claude/aide.ts`
  takes the charter and `meshCommand` as input and imports only `claude` and `protocol`;
  `src/daemon` may import `src/protocol/aide-pack.ts`, `src/core/aide-text.ts`,
  `src/claude/aide.ts` and `src/store/aide-store.ts`; `src/cli/pack-proxy.ts` may spawn (the SDK
  client) and import `protocol`; `src/main.ts` is in no module. No rule of `.dependency-cruiser.cjs`
  is broken by the placements. Exception: M4 (a "pure" function that must search `PATH`).
- **Plan coverage.** Plan LC-2 AC-1 to AC-13 map to AC-1 to AC-13, and LC-3 AC-1 to AC-7 to AC-20
  to AC-26. C-9 is copied with `--disable-slash-commands` (S-l). The deny list is the C-9 list, with
  `claudeConfigDir` for `~/.claude`. C-3's header, the 5.3 forbidden set (one row each, with a real
  command), the 5.5 controls (quoted reads, standing instructions only with a `y`, at most 10 of
  300 characters, sources on notes, per-turn and per-hour limits) and the 5.5 open items in the
  guide are all in the spec. The spike conditions 1, 2 and 4 are carried (REQ-PK-6, REQ-AD-5,
  REQ-AD-3). Condition 3 is carried only for role sessions (M1).
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - An aide whose launch is not `bound` is an ordinary session, and the daemon can paste text
  into it.** Every exclusion of REQ-AD-9 is keyed on `role`. But a Claude process started from a
  launch can run with no role in three cases the spec itself makes:
  1. `superseded` (REQ-AD-5, AC-9): the person runs `mesh aide` twice while the first sits at the
     trust dialog (S-f). The first Claude starts later with its uuid; its launch is not `pending`,
     so it is never bound.
  2. `expired`: the person sits more than 10 minutes at the trust dialog.
  3. `lost` at a daemon restart: "Otherwise it removes `role`" on a live session.

  The spike says the reconciler records such a process as an ordinary `interactive` idle session
  with no step (S-b). It is then a target of `pickSession` (auto offer, `mesh accept`), of
  `assignNext`, of `say`, and of a hub inbox message, and `deliverPending` pastes `m.text` as it is
  (`daemon.ts:2115`), with no `MESH:` line. This breaks the judge's condition 3 ("every daemon
  delivery starts with the `MESH:` line; no path sends a text that starts with `!` or `/`"), the
  C-9 rule "Every text the daemon delivers starts with a fixed `MESH:` line" (a 5.5 control), and
  the spec's own sentence "So the daemon sends the aide no text in this release". A bare `!` line
  pasted into the aide runs a shell command as the person (S-e).
  Fix: key the exclusions (`quiet`, `reservedForOffer`, `/local/next`, `/local/say`, `receive`,
  M2's accept) on the launch uuids, not only on `role`: a live session whose `claudeSessionIds`
  hold the uuid of any recorded launch (any state) is excluded. Aide tools still answer `not-aide`
  unless the launch is `bound`. Plan 5.1 says the role is dropped at a restart; that can stay, as
  long as the exclusion stays. Add an AC: the session of a `superseded` launch, of an `expired`
  launch, and of a `lost` launch after a restart is not an offer, `next`, `say` or inbox target,
  and gets no paste.

- **M2 - `mesh accept <step> --session <aide>` gives the aide a step.** `acceptLocal`
  (`daemon.ts:1485-1487`) takes an explicit `target` through `findSession` with no
  `reservedForOffer` filter. REQ-AD-9 covers `pickSession`, `/local/next` and `/local/say`, but not
  this path. The hub then gives the step to the aide's sid; the aide holds a step, `syncedSessions`
  sends it as a full record (with `role`), and the spec's sentence "the aide holds no step, so it is
  never sent as a full record" is false. Plan C-4 says a role session "never gets an offer", and
  LC-2 AC-8 says it is "never an offer target". Fix: `acceptLocal` with a role (or M1 launch)
  session as `target` answers 409 `aide-not-target`, no hub call. Add it to REQ-AD-9 and to AC-8.
  Check the other routes that take a session target (`/local/labels`, `/local/autopilot`,
  `/local/session-accept`, `/local/kill`) and say in REQ-AD-9 that they stay allowed (they give the
  aide no text and no step).

- **M3 - There are seventeen worker tools, not fifteen.** Terms ("the fifteen `mesh_*` tools") and
  AC-4 ("Each of the fifteen worker tools"). `TOOLS` (`src/protocol/tools.ts:9-124`) has 17 keys:
  `mesh_context` to `mesh_dispose`, plus `mesh_spot_check` and `mesh_decide`. The comment on line
  1 of that file is out of date. A test written to AC-4 with fifteen names misses two tools, and
  `mesh_decide` (a stage decision, 5.3) is one of them. Fix: "every name of `TOOL_NAMES` (17 at
  0.1.63)" in Terms and in AC-4, and let the test loop over `TOOL_NAMES`.

- **M4 - `checkPack` must search `PATH`, but it is pure, and the daemon calls it.** REQ-PK-2: a
  bare `mcp.command` must be "found on `PATH`"; the module is "pure, `node:crypto` only" (plan C-6)
  and `checkPack` gets only `{manifestText, aideText, entries}`. A pure function cannot search
  `PATH`. REQ-AD-14 then runs `checkPack` in the daemon at each ticket. Under the systemd unit the
  daemon has only the unit's `PATH` (F-17), so a pack whose server is a bare name in the person's
  `~/.local/bin` fails the rule at every start and is left out with the notice "changed since you
  added it", which is wrong (nothing changed). Fix: `checkPack` checks only the form (no `/`, or an
  absolute path). `pack add` (step 2, the start of the server) is the check that the command runs.
  The daemon does not check `PATH`. Also give the rule failure its own notice (`pack <name> breaks
  a pack rule: <reason>; it is left out`), not the "changed" one.

- **M5 - `Session.role` changes `schemas/hub-api.openapi.json`.** `Session`
  (`src/protocol/session.ts:67`) is the item schema of the hub's machine sync body
  (`src/protocol/hub.ts:70`), and `hubOpenApi()` writes it into `schemas/hub-api.openapi.json`
  (the RL-37 field `suspended` is there, line 980). `test/schemas.test.ts`
  (`test_AC24_openapi_up_to_date`) compares the two. So the spec's step 12 ("`corepack pnpm
  schemas` leaves `schemas/` unchanged"), "Rollout" ("no hub field") and AC-12 ("no change other
  than those this spec lists") are wrong: the hub API gains an optional field. Fix: say that
  `schemas/hub-api.openapi.json` gains the optional `role` on the session item, run `pnpm schemas`
  and commit it, add the file and `test/schemas.test.ts` (if it changes) to "Files not in the plan's
  LC-2 list", and correct "Rollout": the field is in the schema, a hub of this release stores what
  a daemon sends, and this daemon sends it only on a full record (never, once M2 is fixed). An
  older hub drops it. Or keep `role` out of the protocol `Session` (a daemon-side map); then say so.

### Minor

- **N1 - `claudeVersion` runs `claude`, not `MESH_CLAUDE_BIN`.** REQ-AD-2 and REQ-AD-3 step 3 use
  `claudeVersion` (`src/claude/version.ts:20`) for "the Claude binary is `MESH_CLAUDE_BIN`, else
  `claude`", but `claudeVersion(runner)` always runs `claude`. AC-1's fake `--version` test then
  reads the installed `claude`, not the fake. Fix: `claudeVersion(runner, bin = "claude")`, and
  say which binary `mesh doctor` checks for the aide line.
- **N2 - `openSyncDb` makes `aideDir` before `writeAideFiles`.** REQ-AD-6 opens `aide.db` first;
  `openSyncDb` runs `mkdirSync(dirname(path), {recursive: true})` (`db.ts:283`) with the umask
  mode, so the folder is 0755 when `writeAideFiles` runs and AC-7 ("the folder 0700") fails unless
  the writer sets the mode. Fix: make `aideDir` with mode 0700 before the store opens, or let
  `writeAideFiles` `chmod` it; say the mode of `aide.db` (0600; it holds the person's notes).
- **N3 - The ticket on every call is a deviation that is not recorded.** Plan C-3: "the shim's
  first call confirms the binding. A ticket is used once"; LC-2 Files: "ticket on the first call";
  LC-2 AC-2: "a used ticket is refused". REQ-AD-8 sends the ticket in every call, and "used once"
  becomes "bound once". That is stronger and fine, but put it in "Deviations", and add to AC-2 the
  ticket of an `ended` launch (the plain meaning of "a used ticket").
- **N4 - A late `UserPromptSubmit` after the turn's `Stop`.** `UserPromptSubmit` is an async hook
  and `Stop` is a sync HTTP hook. For a short turn the prompt hook can come after `Stop`; REQ-AD-11
  then opens a new turn that no `Stop` closes, and the next prompt's reads join it. Fix: a
  `UserPromptSubmit` whose `X-Mesh-At` is before the last `Stop` of the launch joins nothing and
  opens nothing. Add it to AC-15.
- **N5 - "It is ASCII" against the table.** REQ-PK-1 says the text is ASCII, but the forbidden
  table it requires (and AC-20 checks row by row) holds `…` (U+2026) in five commands. Fix: write
  `...` in the table, and add the ASCII check to AC-20 or AC-25.
- **N6 - The person sees cleaned pack text; the aide gets the raw text.** REQ-PK-4 step 4 shows
  each description, schema and the `AIDE.md` text with control characters removed; REQ-PK-6 and
  REQ-AD-14 serve the captured raw strings and the raw `AIDE.md`. REQ-AD-13 has the right rule for
  notes ("nothing is stripped, so what the person confirms is what was written"). Fix: refuse a
  pack whose `AIDE.md`, captured descriptions or schemas hold a character of the `clean` set other
  than a line break or tab, so the screen and the charter are the same text. Also name the
  function: "RL-43's set" can be read as single characters, which would leave `[2J` of an escape
  sequence on the screen; use `clean`'s sequence removal without its cut.
- **N7 - Requirements with no AC.** REQ-AD-9: a hub inbox message to a role session is handled as
  unknown; `mesh ls --json` carries `role`. REQ-AD-16: `! aide: folder <cwd> is inside the state or
  config folder`. REQ-PK-6: no `packs.json` entry or no `MESH_AIDE` gives no tool and
  `pack-unavailable`. REQ-AD-3: `mesh aide` exits with Claude's exit code and ignores SIGINT while
  Claude runs. Add each to an AC.
- **N8 - Changed files missing from the lists.** Section 8: "a file not listed is not changed".
  Step 7 needs `src/up.ts` (it builds the daemon's options: the aide paths and `readAideConfig`);
  step 2 changes `src/protocol/index.ts`; step 10 changes `src/cli/client.ts`. None is in the plan's
  LC-2 list or in "Files not in the plan's LC-2 list". Add them, with their owner (H3).
- **N9 - LC-3 must change H3's file to fill the `pack` row.** REQ-AD-3: "The `pack` row prints the
  same until LC-3 fills it"; "LC-3 touches only its own files and the one `--pack` branch". The row
  is in `src/cli/aide-commands.ts` (H3). Fix: LC-2 wires the row to a `packCommand` exported by
  `src/cli/aide-pack-commands.ts`, which H6 delivers as a stub with `aide-pack.ts`; or list the
  one-line change as H6's, as with `src/main.ts`.
- **N10 - Two AC-1 checks need a seam.** REQ-AD-3 step 4 sends `<absolute DIR>`, so the CLI turns
  a relative `--dir` into an absolute one and the 400 `aide-dir` of AC-1 is reachable only through
  the route or a relative `aide.cwd`. Say which. The TTY check (step 2) and the run with stdio
  inherited need a test seam (an injected `isTTY`, as `kill-command.ts` reads `process.stdin.isTTY`);
  name it, or the test cannot reach step 3.
- **N11 - `claudeConfigDir` is the daemon's.** The deny rule `Read(/<claudeConfigDir>/**)` uses the
  daemon's `CLAUDE_CONFIG_DIR`, else `~/.claude`. Under the systemd unit the daemon does not have the
  person's `CLAUDE_CONFIG_DIR`, so a person who sets it gets a rule on the wrong folder. Fix: the
  ticket body carries the CLI's `claudeConfigDir` (an addition), or the rule lists both.
- **N12 - AC-24's opt-in "a call to a fourth ... denied with no dialog" cannot happen.** The proxy
  lists three tools, so Claude Code has no fourth tool to call (S-a). The plan has the same clause.
  Test `pack-tool-not-allowed` at the proxy only (in-memory transports), and in the opt-in run check
  that the init event lists exactly the three `mcp__pack-<name>__*` tools.
- **N13 - Wording in REQ-AD-13.** U+2028 and U+2029 are not in RL-43's hide set; REQ-SR-6 turns
  them into a space. Write "the hide set of RL-43 REQ-SR-6, and U+2028, U+2029".
