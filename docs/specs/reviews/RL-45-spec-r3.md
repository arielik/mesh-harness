Author-role: reviewer

Verdict: APPROVED

# RL-45 spec review, round 3

Scope: `docs/specs/RL-45.md` at eb0e84e on `spec/aide` (the revision for review r2), against the
plan `docs/plans/2026-12-16-aide.md` (C-1, C-3, C-4, C-7, C-9 in section 4; 5.1, 5.2, 5.3, 5.5;
LC-4 in section 7; the cycle, the agents and the branch table in section 8), the approved RL-44
(`docs/specs/RL-44.md`), reviews r1 and r2 (`docs/specs/reviews/RL-45-spec-r1.md`, `-r2.md`), and
the code at 6fe4b99 (`main`, 0.1.63). Reviewer: cold reviewer, 2026-12-16. I did not write the spec
or the earlier reviews. Each earlier finding was checked again against this revision; the repairs
were checked for new faults.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 215 files (209 passed, 5 failed, 1 skipped), 3491 passed,
  123 skipped, 69 failed. The 69 failures are all in the RL-44 red tests on the branch
  (`src/claude/aide.test.ts`, `src/store/aide-store.test.ts`, `test/aide-cli.test.ts`,
  `test/aide-daemon.test.ts`, `test/docs-rl44.test.ts`), red by design, as in r1 and r2. The 3491
  passed tests are the baseline of `main`. This spec changes no code.
- Code reads (all at `main`): `src/daemon/daemon.ts` (175, 194, 369, 1113-1150 `killSuspended`,
  1157 `stopSession`, 1849, 1859, 2007, 2016, 2228-2233 `/local/kill`), `src/mux/tmux.ts` (1-125),
  `src/claude/trust.ts:1-26`, `src/protocol/config.ts:147`, `src/core/session-state.ts` (132,
  236-251, 628, 662), `src/core/suggest.ts` (98, 108-118), `src/daemon/hub-link.ts` (95, 107-116),
  `src/cli/mesh-commands.ts` (77, 410-423, 754), `src/cli/tui/tui.ts` (32, 38, 164, 382),
  `src/cli/tui/render.ts:298`, `src/cli/client.ts:1-30`, `src/cli/service.ts:47-65`,
  `src/protocol/hooks.ts` (52, 203), `src/daemon/delivery.ts:17`, `src/up.ts` (142, 143),
  `src/store/hub-store.ts:768`, `src/hub/service.ts:2892`, `.dependency-cruiser.cjs`;
  `docs/specs/RL-44.md` (Terms, REQ-AD-1, REQ-AD-3, REQ-AD-5, REQ-AD-9, REQ-AD-11, REQ-AD-15,
  REQ-AD-17, AC-8).

## What was checked and holds

- **Code facts.** Every line reference of the revision points at the named code. The new ones of
  this revision hold: `killSuspended` is at `daemon.ts:1119`, and its 409 text is exactly `<name>
  is not suspended; only a suspended (Ctrl+Z) session can be killed`; it also refuses a pid that
  runs again and a pid that `claude agents` does not list, as REQ-AS-3 says; `/local/kill` calls it
  (`daemon.ts:2228-2232`). `claudeStatePath` (`trust.ts:9-12`) gives `~/.claude.json` with no
  `CLAUDE_CONFIG_DIR`, so the `-u CLAUDE_CONFIG_DIR` form of REQ-AS-11 keeps the person's state
  file. `hasSession` runs `has-session` (no server start); `newSession` runs `new-session -d`.
  `bindReturnKey` binds `switch-client -t =mesh:0`, which holds because the daemon makes the TUI
  window first. RL-44's `turn.launch` is `TEXT NOT NULL` with no foreign key, so the empty string
  of REQ-AS-5 is allowed. Exceptions: N1, N4.
- **Review r1, finding by finding.** M1, M2 and N1 to N11 stay fixed (r2 checked them; I checked
  them again on this revision, with the r2 repairs in place). r1 N11 (b), which r2 found built on a
  wrong reading of `mesh kill`, is now right (r2 M2 below).
- **Review r2, finding by finding.**
  - M1 (`CLAUDE_CONFIG_DIR=~/.claude` moves the state file): fixed. `aideWindowArgv` sets the
    variable only when the daemon has one, else removes it with `-u`; AC-1 snapshots both forms;
    "Deviations" says it. The deny folder and Claude's folder agree in both cases (one edge: N6 d).
  - M2 (`mesh kill` ends only a suspended session): fixed. Terms, REQ-AS-3, REQ-AS-4, REQ-AS-13,
    AC-4, "Deviations" and implementation step 7 now say that `mesh kill` reaches only a suspended
    aide, that `end_requested` is set after the RL-39 checks, and that `mesh aide stop` stops a
    running aide. One refusal path is left (N1).
  - N1 (a restart gives a queued ask to the old session): fixed. From the notes ask to the new
    binding only the notes ask is delivered; AC-3 tests it.
  - N2 (two starts at the same time): fixed with the one-start rule and the ticket route case;
    AC-1 and AC-26 test it. Its edge with check 7 is N2 below.
  - N3 (the launch of a queued turn): fixed. A queued turn gets the delivering launch at delivery;
    only delivered turns count.
  - N4 (`stop` with a `lost` launch): fixed; AC-23 tests it.
  - N5 (the state while a terminal launch is `pending`): fixed; AC-26 tests it.
  - N6 (a), (b), (c): fixed.
- **Plan coverage.** Plan LC-4 AC-1 to AC-17 map to AC-1 to AC-17, and every plan acceptance item
  has a testable AC with a test file. C-4's routes, reply shapes, state names and codes are kept;
  the additions are optional fields and new codes, which section 4 allows. C-7's origin rules, 5.1
  (start, one per daemon, restart, stop, crash, daemon restart) and 5.2 are carried.
- **Safety (5.3, 5.5).** Unchanged by this revision and still holds: every text to the aide starts
  with a fixed `MESH:` line whose only session text is a cleaned label of at most 40 characters;
  the ask text refuses ESC, CR, C1 controls and the hide set; an `agent` ask is quoted and marked as
  data; asks have their own limits; the general message queue never reaches an aide session; the
  aide gets no new tool; the daemon does not write `~/.claude.json`. No rule of 5.3 or 5.5 is
  weakened.
- **Module boundaries.** No placement of this revision breaks `.dependency-cruiser.cjs`:
  `aideWindowArgv` stays in `src/claude` (imports `protocol` only), the `killSuspended` change is in
  `src/daemon`, the `mesh aide` attach runs `tmux` from `src/cli` (processes are allowed in `cli`,
  `claude` and `mux`), and the TUI parts import `protocol` and `mux` only.
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

None.

### Minor

- **N1 - A failed SIGTERM leaves `end_requested` on the launch.** REQ-AS-3 "Stop" says "A refused
  kill changes nothing: no `end_requested`", and "`killSuspended` sets `end_requested` on the launch
  just before its first signal". But `killSuspended` can still refuse after that point: when
  `signal(pid, "SIGTERM")` returns false it answers 409 `could not signal pid <pid>`
  (`daemon.ts:1136`). The flag then stays on a live launch, and the next real crash of that session
  is counted as a daemon end (no back-off, no crash count). Fix: set `end_requested` right after the
  SIGTERM call returns true (nothing runs between that and the end, the code is synchronous there),
  or clear it on that refusal. AC-4 can add the case with a fake `signal` that returns false.
- **N2 - Check 7 and the one-start rule.** REQ-AS-2 check 7: during a crash back-off an `ask` or
  `up` start "waits for the back-off; nothing is opened now". "One start at a time" says that while
  a start runs, a second call joins it and the ticket route refuses. The spec does not say whether a
  start that waits at check 7 still "runs". If it does, the ticket route says `an aide is starting
  already` for up to 15 minutes, `mesh aide start` joins the waiting start in place of clearing
  `restartAt` and starting now (REQ-AS-4, REQ-AS-9), and the crash timer's own
  `startSupervised("crash")` joins a start that waits for it. Fix: at check 7 the call ends at once
  (the ask is queued and its turn made, REQ-AS-5 step 4) and holds no start lock; only the crash
  timer starts at `restartAt`.
- **N3 - Queued asks with no launch and no back-off.** After `mesh kill` of a suspended aide
  ("queued asks stay queued"), after a placeholder that ended before its binding, and after a
  restart whose new start was refused, asks can be `queued` with no launch, no start running and no
  `restartAt`. Nothing starts the aide for them: they wait for the next ask, or become `expired`
  after 1 hour. When the next ask comes, they are delivered first, also to an aide that the person
  had just killed. This is acceptable, but the spec should say it (REQ-AS-5 and the guide), or drop
  them at those ends as `mesh aide stop` does.
- **N4 - A tmux session that the daemon makes takes the daemon's `update-environment` values.**
  REQ-AS-11 covers a tmux server that the daemon starts. It does not cover the session `mesh` that
  the daemon makes on a server that the person started. The tmux manual says that the variables of
  the `update-environment` option (by default `DISPLAY`, `KRB5CCNAME`, `SSH_ASKPASS`,
  `SSH_AUTH_SOCK`, `SSH_AGENT_PID`, `SSH_CONNECTION`, `WINDOWID`, `XAUTHORITY`) are copied from the
  client into the session environment when a session is made, and that a variable the client does
  not have is marked as removed. The client of `new-session -d` is the daemon (under the service
  unit: `PATH` only). So, until a person's client attaches to `mesh`, each new window of that
  session, also a `mesh run` window made with `newWindow`, can start without `SSH_AUTH_SOCK`. I read
  this in the tmux manual; I did not run it. Fix: after `newSession`, run `tmux set-environment -t
  mesh -u <name>` for each of those names (the global value then applies), or say it in the guide
  and "Deviations" next to the server case.
- **N5 - The default folder of the supervised aide differs from the terminal one.** RL-44 REQ-AD-3
  step 4 sends `aideHome` from the CLI "because the daemon under the systemd unit does not have the
  person's `XDG_DATA_HOME` or `MESH_AIDE_HOME`". REQ-AS-2 check 6 uses the daemon's own `aideHome`.
  So with no `aide.cwd`, a person who set `MESH_AIDE_HOME` (or `XDG_DATA_HOME`) in the shell gets a
  supervised aide in another folder than `mesh aide` uses: the setting is not used, and the trust
  question comes again for the other folder. Fix: `mesh setup --aide on` with no `--aide-dir` and no
  `cwd` writes `cwd` = the CLI's `aideHome`; or the guide says that the supervised aide uses
  `aide.cwd`, else the daemon's default folder, and names `--aide-dir` for that case.
- **N6 - Small gaps.** (a) `mesh aide` (REQ-AS-12) while a supervised start runs with no window yet:
  the reply has `mode: "supervised"`, state `starting` and no `pane`, so `select-window -t <pane>`
  has no target. Say what it prints (for example `the aide is starting; try again in a moment`,
  exit 1). (b) REQ-TU-6 "`mesh ls` finds the aide by `role` only" can be read as a change to RL-44's
  `[aide]` mark, which uses `SessionsResponse.aide` (RL-44 REQ-AD-9, AC-8, a test that this spec does
  not change). Say that the `[aide]` mark stays and that the last column `aide` comes from `role`.
  (c) REQ-AS-5 rate: say whether "30 asks posted in the last hour" counts refused asks (I suggest:
  only asks that made a turn). (d) `CLAUDE_CONFIG_DIR` set to the empty string: REQ-AS-11 removes it
  (`-u`), so Claude uses `~/.claude`, but the daemon's `claudeConfigDir` comes from
  `env.CLAUDE_CONFIG_DIR ?? ~/.claude` (`src/protocol/config.ts:147`, `daemon.ts:194`), which is the
  empty string. Say that an empty value counts as not set for the deny rules too.

## Verdict

APPROVED: 0 major, 6 minor. The minor findings can be fixed in the build (H3 and H5) without a new
spec round; N1 and N2 are the ones a test should cover. The spec's Status is set to "Approved
(2026-12-16)" in the same commit. This is round 3 of at most three (plan section 8).
