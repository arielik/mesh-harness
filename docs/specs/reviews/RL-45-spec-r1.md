Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-45 spec review, round 1

Scope: `docs/specs/RL-45.md` at cbe6210 on `spec/aide`, against the plan
`docs/plans/2026-12-16-aide.md` (contracts C-1, C-3, C-4, C-7 and C-9 in section 4; 5.1, 5.2, 5.3
and 5.5; LC-4 in section 7; the cycle, the agents and the branch table in section 8), the approved
RL-44 (`docs/specs/RL-44.md`, review r4), the spike `docs/spikes/s11-aide-launch.md`, and the code
at 6fe4b99 (`main`, 0.1.63). Reviewer: cold reviewer, 2026-12-16. There is no earlier review of
this spec.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 215 files, 3491 passed, 123 skipped, 69 failed. The 69
  failures are all in the RL-44 red tests that another agent committed to the branch during this
  review (`src/claude/aide.test.ts`, `src/store/aide-store.test.ts`, `test/aide-cli.test.ts`,
  `test/aide-daemon.test.ts`, `test/docs-rl44.test.ts`; b091164 to 21d2a5f). They are red by
  design (no RL-44 code yet). The 3491 passed tests are the baseline of `main`. This spec changes no
  code.
- `DAEMON_MIGRATIONS.length` read with Node: 4.
- Code reads: `src/daemon/daemon.ts` (175, 369, 658, 1157, 1840-1871, 2007-2023),
  `src/daemon/delivery.ts:17-34`, `src/daemon/hub-link.ts:85-130`, `src/core/session-state.ts`
  (125-137, 230-250, 620-670), `src/core/suggest.ts:97-125`, `src/core/stages.ts:8`,
  `src/protocol/session.ts` (67, 140, 179-199), `src/protocol/hooks.ts` (52, 203),
  `src/protocol/duration.ts:5`, `src/claude/installer.ts:20-50`, `src/claude/trust.ts`,
  `src/mux/tmux.ts:30-95`, `src/up.ts:140-146`, `src/cli/mesh-commands.ts` (48, 77, 416-454,
  735-790), `src/cli/client.ts:10-45`, `src/cli/service.ts:47-62`, `src/cli/tui/tui.ts` (29-51,
  164, 636-740), `src/cli/tui/render.ts` (1-30, 182, 298), `src/cli/tui/columns.ts:123-160`,
  `src/store/db.ts:281-300`, `src/store/hub-store.ts:768`, `src/hub/service.ts:2892`,
  `schemas/hub-api.openapi.json`, `docs/guide/install.md` (3, 119), `.dependency-cruiser.cjs`,
  `package.json` (`boundaries` cruises all of `src`, test files included).

## What was checked and holds

- **Code facts.** These references point at the named code: `daemon.ts:175` (`signal`), 369
  (`typed`), 1157 (`stopSession`), 1849-1853 (the `typed` match), 1859 (the quiet `Stop`), 2007
  (`launch`), 2016 (`checkLaunches`); `delivery.ts:17`; `hooks.ts:52`, 203; `installer.ts:44-46`
  (the `Stop` hook is HTTP with `timeout: 3`); `session-state.ts:132` (placeholder adoption),
  240-250, 628, 662; `suggest.ts:98`, 112; `hub-link.ts:95`, 107; `hub-store.ts:768`;
  `service.ts:2892`; `tmux.ts:34`, 48, 61, 86; `up.ts:142`, 143; `mesh-commands.ts:77`, 754-768;
  `db.ts:292-295`; `daemon-store.ts:8`; `duration.ts:5`; `render.ts:11`, 298; `tui.ts:164`, 636,
  639, 661, 699, 723. `t` and `T` are free in `tui.ts`. `LaunchRequest` has `pane`, `tmuxSocket`,
  `cwd` and `name`. `Session` is a non-strict `z.object`, so the rollback notes on an older hub and
  an older daemon hold. `sessionMetadata` builds its record field by field, so it must copy `role`
  (REQ-AS-10 says so). `Session` is inlined once in `schemas/hub-api.openapi.json`, so AC-25 is
  testable. The service unit has `KillMode=process`, so a tmux server that the daemon starts
  outlives a daemon restart. Exceptions: N1.
- **Spike results.** The table of S-e, S-f, S-g, S-h, S-k and S-l matches the spike file. S-f's
  "No, exit ends Claude Code" is not used (N4).
- **Plan coverage.** Plan LC-4 AC-1 to AC-17 map to AC-1 to AC-17. C-4's routes, reply shapes and
  codes are kept; the additions are optional fields and new codes, which section 4 allows. C-7's
  origin rules (TUI and outside shell `person`; inside a tracked session `agent`; a typed prompt
  `person`; a delivery into a running turn downgrades it) are in REQ-AS-5 and REQ-AS-6. 5.1 (start
  on first use and `start: "up"`, restart triggers at an idle moment with the notes message first,
  stop, idle stop, crash back-off 1, 5, 15 minutes then `down`, daemon restart) and 5.2 (8000
  characters, last 50 turns, `t` and `T`, the header, badge and notice, the jump, no control
  character) are in REQ-AS-2 to REQ-AS-7 and REQ-TU-2 to REQ-TU-8. Exceptions: M1, M2.
- **Safety (5.3, 5.5).** Every text that the daemon gives the aide starts with a fixed `MESH:` line
  that holds no ask text (REQ-AS-6, AC-18); the ask text refuses ESC, CR, C1 controls and the hide
  set, so a bracketed paste cannot be ended early; an `agent` ask is quoted with `> ` and marked as
  data; asks have their own limits; the general message queue still never reaches the aide; the
  daemon does not write `~/.claude.json`; the aide gets no new tool. No rule of 5.3 or 5.5 is
  weakened.
- **Module boundaries.** `src/claude/proc-ancestry.ts` reads `/proc` and runs `ps` (`claude` may
  spawn); `aideWindowArgv` is in `src/claude`; the tmux deps are built in `src/up.ts` (no module)
  from `src/mux`; `src/daemon/aide-asks.ts` and `aide-supervisor.ts` import only allowed modules;
  the suggest skip is in `src/core/suggest.ts`, which the hub already imports; the TUI imports
  `stripUnsafe` from `protocol`. No placement breaks `.dependency-cruiser.cjs`. Exception: the
  test placement of N9.
- **Rollback.** The new state is in a second file, so a daemon of `aide` still opens `aide.db`
  (`openSyncDb` refuses only a newer version). `DAEMON_MIGRATIONS` and `AIDE_MIGRATIONS` do not
  change.
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - A supervised start and a terminal launch supersede each other.** Plan 5.1: "One per
  daemon: a second start is refused (409 `aide-live`) and names the running one." REQ-AS-2 check 3
  counts a live role session and a `pending` **supervised** launch. It does not count a `pending`
  **terminal** launch. RL-44 REQ-AD-5 says "A new ticket makes an older `pending` launch
  `superseded`", and REQ-AS-2 "Then" step 1 runs the RL-44 launch steps, which record the launch.
  Scenario: the person runs `mesh aide` and sits at the folder trust dialog in a terminal (RL-44
  allows 10 minutes). A session in another pane runs `mesh aide ask ...`. REQ-AS-5 step 1 finds no
  live role session, step 4 finds no supervised launch, `startSupervised("ask")` passes check 3,
  writes `charter.md`, `settings.json` and `mcp.json` again with the new ticket, and records a new
  launch. The terminal launch becomes `superseded`; the terminal Claude, which reads `mcp.json` only
  after the trust answer, can get the supervised ticket; every aide tool call of the terminal aide
  is `not-aide`; and two aide processes run. The reverse holds too: RL-44's ticket route (check 5)
  does not refuse while a supervised launch is `pending`, and only the CLI's own `GET /local/aide`
  look in REQ-AS-12 keeps `mesh aide` away from it (a race, and nothing for a direct call). So
  REQ-AS-3's "At most one launch is `pending` or `bound` at a time" holds only because a new launch
  silently replaces the other one, and a session of the person can end the person's terminal aide.
  Fix: in REQ-AS-2 check 3, a `pending` launch of either mode whose session is live (or whose 10
  minutes are not over) is 409 `aide-live` (`an aide is starting already`); add the same check to
  the ticket route (REQ-AD-6 check 5 gains "or a `pending` supervised launch"); say what happens to
  a `pending` terminal launch whose terminal was closed (it blocks asks until it expires, or the
  daemon expires it when no live session matches it). Add an AC: an ask while a terminal launch is
  `pending` is 409 `aide-live` and the terminal launch stays `pending`; a ticket while a supervised
  launch is `pending` is 409 `aide-live`.
- **M2 - The answers of a terminal aide make `aide-session.db`, which the spec says only a
  supervised start or an ask makes.** REQ-AS-7: "At each `Stop` hook of a role session (any mode),
  the open turn of its launch closes: ... `answer` = the hook's `last_assistant_message`", and the
  typed prompt becomes `question`. REQ-AS-14 keeps `question` and `answer` only in `turn_text` of
  `aide-session.db`, and says the file is "made at the first supervised start or the first ask,
  never by a read" and "With no supervised start and no ask, no file is made". AC-24 tests "made
  only by a supervised start or an ask". For a person who uses only the terminal aide, the first
  `Stop` must either make the file (AC-24 fails) or drop the answer (REQ-AS-7 and 5.2 "The daemon
  stores the aide's full last assistant message at its Stop hook" fail, and `mesh aide log` shows no
  answers). Fix: choose one. For example: the file is also made at the first `Stop` of a role
  session, and AC-24 says "made only by a supervised start, an ask or a role session's `Stop`"; or
  the texts of a terminal turn are not stored, and REQ-AS-7, `mesh aide log` and the guide say so
  (and "Deviations" records it against 5.2).

### Minor

- **N1 - Two line references are wrong.** `suspendedText` is at `src/cli/tui/tui.ts:32`, not 29
  (REQ-TU-6); `jump()` is at `tui.ts:38`, not 36 (REQ-TU-3). The names are right.
- **N2 - The cut answer is longer than 8000 characters.** REQ-AS-7: "at most 8000 characters (a
  longer one is cut to 7980 code points and gets `\n… (cut; the full answer is in the pane)`)". That
  tail is 40 code points, so the result is 8020. Also "characters" and "code points" are mixed. Fix:
  cut to 7960 code points, and say code points throughout (AC-24 then checks a length of 8000).
- **N3 - A crash leaves the running turn `running`.** REQ-AS-3 "End" step 4 fails a `running` turn,
  but End runs only for a daemon end. REQ-AS-4 (crash) says nothing about the open turn. After a
  crash during a turn, `turn` stays set in `GET /local/aide`, the header shows `aide: working <n>s`
  without end, and `mesh aide ask --wait` waits for its timeout. Fix: at a crash the `running` turn
  becomes `failed` with reason `the aide ended: <endedReason>`; one line in AC-4.
- **N4 - A `pending` launch whose Claude exits blocks every start for 10 minutes.** The spike (S-f):
  "No, exit" at the trust dialog ends Claude Code before any hook. The window then closes, but the
  launch stays `pending` until RL-44's expiry, the state stays `starting`, and check 3 refuses
  `mesh aide start` with `an aide is starting already`. Fix: when the placeholder ends or its pane is
  gone while the launch is `pending`, the launch is ended at once as a daemon end, state `stopped`,
  reason `Claude exited before it started (the folder trust question answered "No"?)`; one case in
  AC-20.
- **N5 - `stop`, `down` and `start: "up"` around a lost or waiting launch.** (a) `POST
  /local/aide/stop` "with no supervised launch, `{state}` with nothing done": during a crash
  back-off there is no launch, so the timer still runs `startSupervised("crash")` after the person
  stopped the aide. Stop must clear `restartAt` (and say whether it clears the crash list). (b)
  `startSupervised` has no `down` check; only the ask route has one. So at a daemon start with
  `start: "up"` and a launch that became `lost` (its old Claude still runs in the old window, with no
  role), REQ-AS-2 check 3 passes and a second aide window opens beside the old one; plan 5.1 says
  the aide waits for `mesh aide restart`. Fix: `start: "up"` does not run when the state is `down`;
  `start` (REQ-AS-9) also ends the old window of a `lost` launch, as REQ-AS-3 says and REQ-AS-9
  does not. (c) When the session of a `lost` launch is already ended (a reboot), `down` protects
  nothing; consider `stopped` there, so that the next ask starts the aide (Q4).
- **N6 - The daemon's tmux server and the window's environment.** (a) When no tmux server runs, the
  daemon's `hasSession` and `newWindow` start the person's default server with the daemon's
  environment (under the service unit: only `PATH`). Every later window of that server, also each
  `mesh run` window and each shell the person opens there, gets that environment. The guide and
  "Deviations" should say this. (b) `mesh run` binds the return key `m` when it makes the session;
  the daemon binds none, and a later `mesh run` finds the session and binds nothing. So "a later
  `mesh run` finds the layout it expects" is not complete; say that the key is not bound, or bind it
  the same way. (c) The window's Claude takes `CLAUDE_CONFIG_DIR` from the tmux server, but REQ-AS-2
  gives the deny rules "`claudeConfigDir` the daemon's value". When the two differ, the deny rule
  names the wrong folder. Fix: set `CLAUDE_CONFIG_DIR=<the daemon's value>` in `aideWindowArgv`
  (after the `-u` names), or deny both.
- **N7 - `mesh aide` attaches on the default server only.** REQ-AS-12 runs `tmux select-window` and
  `tmux attach-session -t =mesh` with no socket, but `GET /local/aide` gives `tmuxSocket`. A daemon
  that runs with `$TMUX` of a named server opens the window there (tmux uses `$TMUX` when no `-L` or
  `-S` is given, so "the default tmux server" of REQ-AS-11 depends on the daemon's environment). Fix:
  the CLI passes `-S <tmuxSocket>` when the reply has it; REQ-AS-11 says which server "default"
  means.
- **N8 - The `AIDE` group needs more than a `Session`.** REQ-TU-6 puts a session "whose sid is in
  `SessionsResponse.aide`" in `AIDE` through `groupOf(s)`, but `groupOf` and `ordered` take only a
  `Session`, and `Group` is core's `SessionStage` (`render.ts:8-12`, `core/stages.ts:8`). Say how the
  list reaches them (for example the TUI sets `role: "aide"` on those sessions before it renders, or
  a second parameter), and that `Group` becomes `SessionStage | "AIDE"` in `render.ts` with
  `SESSION_STAGES` in core unchanged. Also say what the plain `mesh ls` line shows for the aide:
  `line()` (`mesh-commands.ts:416`) calls `groupOf`, and with `"AIDE"` its last column becomes
  `aide`.
- **N9 - Two AC parts have no test file, and one natural home breaks `boundaries`.** AC-16's route
  part (`GET /local/in-session` is true, false, and 400 for `pid=x`) and AC-21's `mesh say aide hi`
  is 409 need a daemon, but the Tests list puts AC-16 only in `src/claude/proc-ancestry.test.ts` and
  AC-21 only in `src/core/session-state.test.ts`. `depcruise src` checks test files too, so a test
  in `src/claude` or `src/core` may not import `src/daemon`. Fix: add AC-16 and AC-21 to
  `test/aide-session.test.ts` for their daemon parts.
- **N10 - The TUI's reads of `aide()` with the panel closed.** REQ-TU-3 gives the read interval only
  while the panel is open. The header and the `aide answered (T)` notice need `aide()` also when it
  is closed; give the interval (for example with each session refresh). Say that the first read
  sets the baseline of `lastTurn`, so a TUI that starts after an answer shows no notice. And
  REQ-AS-9's `preflight` runs `tmux -V` and `claude --version` (through `src/claude`): say that the
  daemon computes it only when `aide.enabled` is true, so a TUI with the aide off spawns nothing.
- **N11 - Small gaps.** (a) REQ-AS-13 tells the person to answer the trust question with "Enter on
  the `AIDE` row", but while the launch is `pending` the placeholder has no role and is listed under
  `NEEDS YOU` (AC-20); write "Enter on the `aide` row under `NEEDS YOU`". (b) `mesh kill` of the aide
  is allowed (RL-44 REQ-AD-9) and, with no `end_requested`, counts as a crash, so the aide starts
  again in 1 minute; say so in REQ-AS-4 and the guide, or let `/local/kill` of a supervised role
  session be a daemon end. (c) REQ-AS-14 "made at ... the first ask": an ask that a check refuses
  makes no turn; write "the first ask that makes a turn". (d) The `agent` envelope puts the asking
  session's label, which the session can choose, in the `MESH:` line. It is cleaned and cut to 40
  characters, which is enough for this release, but say in REQ-AS-6 that the label is the only
  session text in that line. (e) Files the spec touches that "Deviations" does not list:
  `src/mux/index.ts` and `src/claude/index.ts` (the new exports), `test/aide-cli.test.ts` (RL-44's
  AC-19 row is replaced). (f) `planDelivery` also returns `wake`; say that it does not occur for the
  aide (an interactive pane).
