Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-45 spec review, round 2

Scope: `docs/specs/RL-45.md` at 84e1ca3 on `spec/aide` (the revision for review r1), against the
plan `docs/plans/2026-12-16-aide.md` (C-1, C-3, C-4, C-7, C-9 in section 4; 5.1, 5.2, 5.3, 5.5;
LC-4 in section 7; the cycle, the agents and the branch table in section 8), the approved RL-44
(`docs/specs/RL-44.md`), review r1 (`docs/specs/reviews/RL-45-spec-r1.md`), and the code at
6fe4b99 (`main`, 0.1.63). Reviewer: cold reviewer, 2026-12-16. I did not write the spec or review
r1. Each r1 finding was checked again against the revision; the repairs were checked for new
faults.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 215 files (209 passed, 5 failed, 1 skipped), 3491 passed,
  123 skipped, 69 failed. The 69 failures are all in the RL-44 red tests on the branch
  (`src/claude/aide.test.ts`, `src/store/aide-store.test.ts`, `test/aide-cli.test.ts`,
  `test/aide-daemon.test.ts`, `test/docs-rl44.test.ts`), red by design, as in r1. The 3491 passed
  tests are the baseline of `main`. This spec changes no code.
- Code reads (all at `main`): `src/cli/tui/tui.ts` (32, 38, 164, 382, 636, 639, 661, 699, 723),
  `src/mux/tmux.ts` (1-125: `base`, `pasteToPane`, `jumpToPane`, `hasSession`, `newSession`,
  `newWindow`, `bindReturnKey`, `paneSocket`), `src/mux/index.ts`, `src/claude/index.ts`,
  `src/claude/trust.ts:1-26`, `src/protocol/hooks.ts` (52, 203-206), `src/daemon/daemon.ts` (175,
  369, 1100-1185 `killSuspended` and `stopSession`, 1840-1862, 2007, 2016, 2228-2233
  `/local/kill`), `src/core/session-state.ts` (132, 236-251, 628-645, 662), `src/core/suggest.ts`
  (98, 112), `src/daemon/hub-link.ts` (95, 107), `src/up.ts` (142, 143),
  `src/cli/mesh-commands.ts` (77, 416-423, 735-790), `src/cli/tui/render.ts` (1-30, 298),
  `docs/specs/RL-44.md` (Terms, REQ-AD-5, REQ-AD-6, REQ-AD-9, REQ-AD-17).

## What was checked and holds

- **Code facts.** Every line reference of the revision points at the named code: the r1 N1 repairs
  (`suspendedText` `tui.ts:32`, `jump()` `tui.ts:38`), and the new ones (`offersTimer`
  `tui.ts:382`, `bindReturnKey` `tmux.ts:93`, `paneSocket`, `stopReply` returns
  `hookSpecificOutput.additionalContext`, so AC-1's "(`additionalContext`)" is right). `killPane`,
  `windowName` and `tmuxVersion` do not exist yet, as REQ-AS-11 says. `test/suggest.test.ts` exists;
  `src/cli/client.test.ts` does not, and the Tests list says "new". `line()` in
  `mesh-commands.ts` calls `groupOf` and prints `g.toLowerCase()`, so the `aide` column of REQ-TU-6
  follows. Exceptions: M1, M2, N6.
- **Review r1, finding by finding.**
  - M1 (one per daemon across modes): fixed. REQ-AS-2 check 3 counts a `pending` launch of either
    mode, the ticket route refuses while a supervised launch is `pending`, REQ-AS-5 step 1 refuses
    an ask while a terminal launch is `pending`, `mesh aide stop` ends a `pending` terminal launch
    with no live session, and AC-26 tests both directions. One gap remains: two starts that run at
    the same time (N2).
  - M2 (`aide-session.db` and a terminal aide's answers): fixed. The file is made at the first
    write, a terminal turn's texts are stored, and AC-24 tests it.
  - N1, N2 (the tail is 40 code points; 7960 + 40 = 8000), N3, N4, N7, N8, N9, N10: fixed as the
    table at the end of the spec says.
  - N5: fixed for (a), (b) and (c). The repair leaves one case open (N4 below).
  - N6: (b) fixed; (a) answered, with one wrong word (N6 below); (c) fixed in a way that breaks the
    common case (M1 below).
  - N11: (a), (c), (d), (e), (f) fixed. (b) is built on a wrong reading of `mesh kill` (M2 below).
- **Plan coverage.** Plan LC-4 AC-1 to AC-17 map to AC-1 to AC-17, and every plan acceptance item
  has a testable AC. C-4's routes, reply shapes and codes are kept; the additions are optional
  fields and new codes. C-7's origin rules, 5.1 and 5.2 are carried as r1 found.
- **Safety (5.3, 5.5).** Unchanged from r1 and still holds: every text to the aide starts with a
  fixed `MESH:` line whose only session text is a cleaned label of at most 40 characters; the ask
  text refuses ESC, CR, C1 controls and the hide set; an `agent` ask is quoted and marked as data;
  asks have their own limits; the general message queue never reaches an aide session (RL-44
  REQ-AD-9, keyed on `aideSession`, so it also covers the window of a `lost` launch after the
  `role` field is deleted); the aide gets no new tool. No rule of 5.3 or 5.5 is weakened.
- **Module boundaries.** The new placements (`src/claude/proc-ancestry.ts`, `aideWindowArgv` in
  `src/claude`, the tmux deps built in `src/up.ts`, `src/daemon/aide-asks.ts` and
  `aide-supervisor.ts`, the suggest skip in `src/core/suggest.ts`, the daemon parts of AC-16 and
  AC-21 in `test/aide-session.test.ts`) break no rule of `.dependency-cruiser.cjs`.
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - `CLAUDE_CONFIG_DIR=~/.claude` moves Claude's state file (regression of the r1 N6 c
  repair).** REQ-AS-11 puts `CLAUDE_CONFIG_DIR=<claudeConfigDir>` in every window command, with
  `claudeConfigDir` "its `CLAUDE_CONFIG_DIR`, else `~/.claude`". The code of this repository states
  the rule of Claude Code: the global state is `$CLAUDE_CONFIG_DIR/.claude.json` when the variable
  is set, else `~/.claude.json` (`claudeStatePath`, `src/claude/trust.ts:9-12`). So for a daemon
  with no `CLAUDE_CONFIG_DIR` (the default, and the service unit), the aide's Claude reads and
  writes `~/.claude/.claude.json` and not the person's `~/.claude.json`. That file does not exist,
  or holds other data: the window can open with Claude's first-run screens, every folder trust
  answer of the person is missing, and the trust answer given in the window goes to a file that
  `mesh run` (`folderTrusted`) and the person's own Claude do not read. The spec's sentence "So the
  window's Claude uses the folder that the deny rules name" is true for the folder and hides this
  change. AC-1's snapshot (`CLAUDE_CONFIG_DIR=<the daemon's value>`) fixes the fault in a test.
  Fix: when the daemon has `CLAUDE_CONFIG_DIR`, set it in the command as now; when it has none, add
  `-u CLAUDE_CONFIG_DIR` and set nothing, so Claude uses `~/.claude` and `~/.claude.json`, which is
  the folder the deny rule names. AC-1 snapshots both cases. Update "Deviations".
- **M2 - `mesh kill` ends only a suspended session.** REQ-AS-3 "Stop" makes `mesh kill` of the
  role session a daemon end with state `stopped` and reason `killed by you (mesh kill)`; REQ-AS-4,
  REQ-AS-13 ("`mesh kill` of the aide stops it until the next question"), AC-4 and "Deviations"
  ("Without this, the aide would start again 1 minute after the person killed it") rely on it.
  But `POST /local/kill` (`daemon.ts:2228-2232`) calls `killSuspended` (`daemon.ts:1119`), which
  answers 409 `<name> is not suspended; only a suspended (Ctrl+Z) session can be killed` for every
  session that is not suspended, and also refuses when `/proc` says the pid runs again or when
  `claude agents` does not list the pid. So a blind tester who writes AC-4's kill part against a
  running aide gets 409 and no end, and the guide sentence is wrong for a running aide. Also,
  "the daemon sets `end_requested` before it sends the signal": if it is set before the RL-39
  checks and a check refuses, the flag stays on a live launch, and its next real crash is counted
  as a daemon end. Fix: say that `mesh kill` reaches the aide only when it is suspended (RL-39
  `killSuspended`), that `end_requested` is set after the RL-39 checks pass and just before the
  first signal, and that a refused kill changes nothing. AC-4: "`mesh kill` of a **suspended** role
  session is not a crash; `mesh kill` of a running one is 409 and the launch has no
  `end_requested`". The guide names `mesh aide stop` for a running aide and `mesh kill` only for a
  suspended one.

### Minor

- **N1 - A restart can give a queued ask to the old session.** REQ-AS-3 "Restart" step 4 and AC-3
  say that queued asks "go to the new session". But REQ-AS-6 delivers by `stop` while the session
  works: during the notes turn the role session is `working`, so at the notes turn's `Stop` (with
  `stop_hook_active` not true) the next queued ask is the `Stop` reply. That `Stop` closes the
  notes turn (`answered`, step 2 goes on), End then runs while the ask's turn is `running`, and End
  step 4 makes it `failed`. Fix: from step 1 to step 4 of a restart, no ask but the notes ask is
  delivered (no `Stop` reply, no paste); one line in AC-3 ("an ask queued before the restart is not
  the reply of the notes turn's `Stop`").
- **N2 - Two starts at the same time.** `startSupervised` awaits `tmux -V` and `claude --version`
  (checks 4 and 5) before it records the launch. Two asks that arrive together, or an ask and a
  `POST /local/aide/ticket`, can both pass check 3 (and the ticket route's check 5) before either
  launch is recorded. The second record then supersedes the first (RL-44 REQ-AD-5), and two
  windows open. REQ-AS-9 already names "a start runs" as `starting`. Fix: at most one start runs
  at a time; a second `startSupervised` while one runs joins it (the ask is queued), and the ticket
  route's added case also refuses while a supervised start runs.
- **N3 - Which launch a queued turn belongs to.** RL-44's `turn` row has `launch TEXT NOT NULL`
  (REQ-AD-17). REQ-AS-5 queues an ask with no `pending` or `bound` launch during a crash back-off,
  and asks stay queued across a restart, a crash and `mesh kill`. The spec does not say which
  launch such a turn row holds, nor that delivery moves it to the delivering launch. This matters
  for "the open turn of the launch", for the notes turn's origin ("the lowest origin of the
  launch's turns", REQ-AS-3) and for `turnsToday`. Fix: say that a queued turn holds the launch
  that delivers it, set at delivery (or the newest launch until then, and changed at delivery), and
  that the notes-turn origin counts only turns delivered to the launch.
- **N4 - `mesh aide stop` with a `lost` launch.** REQ-AS-3 "Stop" says both "The state is
  `stopped`" and "It keeps ... a `down` state". REQ-AS-9 says "with no supervised launch, it clears
  `restartAt` ... and does nothing else". After a daemon restart that left a `lost` launch (state
  `down`, the old window still runs, REQ-AS-3), it is not clear whether a `lost` launch is "a
  supervised launch" for `stop`, whether `stop` kills its window (End step 3), and whether the state
  then is `stopped` or stays `down`. The guide tells the person to use `mesh aide stop`. Fix: say
  that `stop` with a `lost` launch runs End step 3 on its window and keeps `down` (or gives
  `stopped`), and add the case to AC-23.
- **N5 - The state while a terminal launch is `pending`.** REQ-AS-9 gives `terminal` only for a
  bound terminal launch with a live session, and `starting` only for the supervised mode. While a
  terminal launch is `pending`, `GET /local/aide` falls to `stopped` (or `off`), the TUI header
  shows nothing, and an ask gets `an aide is starting already in a terminal`. Fix: `state:
  "starting"`, `mode: "terminal"`, with the reason of REQ-AS-5 step 1. Also say what `POST
  /local/aide/stop` answers for a `pending` terminal launch whose session (by RL-44's second key)
  is live, for example while the person sits at the trust dialog: the 409 `aide-live` of a live
  terminal aide, or an end.
- **N6 - Small gaps.** (a) REQ-AS-11: "`hasSession` and `newSession` start one". `tmux has-session`
  does not start a server (it fails with no server); only `new-session` does. Write "`newSession`
  starts one". (b) REQ-AS-9 `POST /local/aide/start` "clears `down` and the crash list, then
  `startSupervised("command")`": in AC-26 that start is 409 `aide-live`, but REQ-AS-2 says "a failed
  check writes nothing". Say whether a refused `start` still clears `down` and the crash list (I
  suggest: it clears them only when checks 1 to 6 pass). (c) REQ-TU-1 `AideState` is the type of
  `state` in `{state: AideState}`, but "the shapes of REQ-AS-9" can also be read as the whole
  `GET /local/aide` reply. Say that `AideState` is the union of state names.

## Verdict

CHANGES_REQUESTED: 2 major (M1, M2), 6 minor. Both majors have a fix inside the spec; no owner
decision is needed. This is round 2 of at most three (plan section 8).
