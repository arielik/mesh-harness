Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-43 diff review, round 1

Scope: `git diff origin/main...HEAD` on `feat/status-reads` at b898f73 (125d293, 24c8047, e6e1065,
1257d73, fe4f460, a8b9384, b60c373, b898f73) against `docs/specs/RL-43.md` (approved, review r4) and
`docs/plans/2026-12-16-aide.md` (LC-1, sections 4 and 8). Reviewer: cold reviewer, 2026-12-16. No
earlier diff review exists for RL-43.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at b898f73: exit 0. Lint, typecheck, `boundaries` (depcruise) and build are
  clean. Tests: 213 files passed, 3599 passed, 122 skipped, 0 failed (39.2 s). Baseline on `main`:
  209 files, 3491 passed, 122 skipped. The branch adds 4 files and 108 tests.
- `corepack pnpm schemas` at b898f73: exit 0, `schemas/` unchanged (AC-9).
- Fail-first: a detached worktree at 125d293 (the red commit, no implementation), the five RL-43
  test files (`src/core/aide-views.test.ts`, `test/status-reads.test.ts`,
  `test/status-reads-cli.test.ts`, `test/cli-help.test.ts`, `test/docs-rl43.test.ts`): 5 files
  failed, 59 tests failed, 280 passed (the 280 are the old `cli-help` cases). Each new test fails:
  the module is missing, the route answers 404 `not found`, the command is unknown, the World seam
  `rawReplyOnce` is missing, or `status.md` is missing.
- Tests changed after the red commit: 24c8047 gives each daemon of the status World its own install
  id and flushes the link before the offline `sessions` and `status` reads; e6e1065 adds the World
  seams of Implementation plan step 8. Both fix the set-up so that it matches the spec's seeded
  World. No assertion was removed or made weaker.
- Mutation runs at b898f73 (one change at a time, the three RL-43 test files):

  | Change to the implementation | Result |
  |---|---|
  | `stuck` keeps a step that is in both parts | AC-4 red |
  | `jsonSafe` returns its input | AC-7 red (unit and CLI) |
  | `t()` does not call `clean` | AC-7 red (3 tests) |
  | every pulse is a review pulse | AC-1, AC-3 (2), AC-14 red |
  | every hub 4xx gets `hub-refused` | AC-1, AC-2 (2) red |
  | `mesh runs` offline exits 1 | AC-5, AC-15 red |
  | `needs_you` label `step:` | AC-16 red |
  | the read deadline never fires | AC-5 (2) red |
  | `DaemonTimeout` not thrown | AC-5 red |
  | `since` not sent to the hub | AC-10, AC-16 red |
  | `fleet` reads a wrong field (every row gone) | all green |
  | `goals` rows lose the title | all green |
  | `stuck` empty line changed | all green |
  | `next` cursor does not give `N+` | all green |
  | `audit --repo` keeps every review pulse | all green |
  | at most 1000 hub calls at a time, not 4 | all green |

- A scratch test printed the text of every view from the status World. Each renderer reads the
  fields of the 0.1.63 bodies (`Stuck`, `TeamAttentionItem`, `OpenQuestions`, `RunRow`,
  `RunCard`, `PulseHealth`, `DebriefSummary`, `ChangeEntry`, `PulseDetail`) and gives sane rows
  today. The green rows of the table above show that no test holds this.

## What was checked and holds

- **Route (REQ-SR-2).** The argument checks give 400 `view-args` for each case of AC-1; an unknown
  view is 404 `view-unknown`. Offline is `HubRpcError` 503 with `details.offline`, and gives 200
  `offline: true`, the `the hub is offline: ` text, no `json`, `authored: []`. `runs` offline gives
  `{hub: null, local}` and the local text. `sessions` and `status` never call the hub. No link or a
  401 gives 409 `hub-login`. 5xx, a 2xx body that is not JSON (`strictJson`, only the read route
  sets it) and the deadline give 502 `hub-unreachable`. Other 4xx pass through with the hub's code,
  else `hub-refused`. The deadline uses an unref'd real `setTimeout` and is cleared. The route sits
  behind the daemon key check, as every local route.
- **Joins (REQ-SR-4, REQ-SR-5).** `stuck` reads `/v1/stuck` without `repo`, keeps parked, paused,
  failed and gate items, applies `repoIs` to the stuck rows and the `/v1/steps?repo=R` answer to
  the attention items, and lists a step of both parts once. `audit` reads `GET /v1/pulses`, one
  detail per pulse (a 404 drops it), the review rule on the instantiated `steps`, `pulseInRepo`
  skips steps with no repo, follows `next` to 100 cards, and picks the newest `firedAt`; a named
  pulse with no review stage is 400, a 404 on a named pulse passes through.
- **Text form (REQ-SR-3, REQ-SR-6).** Every string from a body goes through `clean` (`t`, `sid8`,
  the hash cuts, `clean(kind)`). `clean` removes CSI, OSC, C0, DEL, C1 and the bidi set, turns tab,
  line breaks, U+2028 and U+2029 into a space, and cuts at 200 code points. `jsonSafe` escapes the
  set above U+001F; every `--json` printer of the release (the eight commands, `goal ls`,
  `goal show`, `show`, `next`, `decider list`) uses it. The personal attention cut keeps the kind
  order; the heading count is of the body. Labels follow the Terms table, team and personal.
- **CLI (REQ-SR-7, REQ-SR-8).** Usage errors exit 2 before any call; no `daemon.json` or a refused
  connection prints `mesh is not running here: mesh up`; a timeout is `DaemonTimeout`, with
  `secondsText`; 403 `team-forbidden`, 404 with no code and offline print as specified. The eight
  commands are registered once (no name clash in `meshCommands`). `DaemonClient` keeps 5 s for the
  other methods; a timeout there now says "did not answer" in place of "not running", as
  Implementation plan step 4 says; no caller branches on `DaemonUnreachable`.
- **Boundaries.** `core/aide-views.ts` imports `protocol/duration.ts`, `core/fleet.ts` and
  `core/repo-id.ts` only; `cli` and `daemon` import `core`. depcruise is clean.
- **Safety.** The route and the commands only read: no hub write, no model, no new hub route,
  schema or feature (AC-9). `json` in the route is the data, unchanged.
- **Docs (REQ-SR-9).** `docs/guide/status.md` has a section per command with an example and
  `--json`, the route, its reply, arguments and codes, the views, the five `--json` additions and
  what "offline" does. `docs/README.md` and `concepts.md` link it. The operations paragraph is a
  release step (plan section 10) and is correctly not in this diff.
- **Downstream names.** A grep of the added lines finds no product name of a downstream
  integration (plan section 8 rule).

## Findings

- **M1 (major) - the renderer unit tests of the spec are missing.** The spec's Tests section asks
  `src/core/aide-views.test.ts` for "the more line, the empty lines, ... the `stuck` and `audit`
  joins over fixed bodies, one text snapshot per view", and plan LC-1 asks "Renderer snapshots per
  view". The file at b898f73 tests only `VIEWS`, `clean`, `jsonSafe`, `parseSince`, `secondsText`,
  `repoIs` and `readyRepoIs`. The World tests check the rows of the eight command views, but for
  `sessions`, `fleet`, `ready`, `goal`, `goals`, `offers`, `findings`, `pulses`, `pulse`,
  `agents`, `deciders`, `suggest` and `status` only AC-1's "non-empty text" holds the text.
  Scenario: `renderFleet` reads `machinez` in place of `machines`; every fleet row is gone and the
  text is `Nothing to show.`; the suite stays green (mutation table). The aide of the next release
  reads these texts. The same gap leaves the empty lines of `stuck`, `questions`, `runs`,
  `debriefs` and `changes` (REQ-SR-3) and the `next`-cursor form of `N+` (AC-11: "a hub page with
  `truncated: true` or `next`") without a test. Fix: add to `aide-views.test.ts` one text snapshot
  per view of `renderView` over a fixed body (rows, ids first, the more line with its command),
  the empty line of each view, `N+` from a `next` cursor, and `stuckJoin` and `auditJoin` over
  fixed bodies.
- **N1 (minor) - `audit --repo` and the 4-call bound have no test.** `pulseInRepo`
  (`src/core/aide-views.ts:507`) can return true for every pulse, and `READ_PARALLEL`
  (`src/daemon/daemon.ts:385`) can be 1000, with the suite green. Neither is in an AC, but both are
  REQ-SR-2 and REQ-SR-5 rules. Fix: a World test with a review pulse in another repo for
  `mesh audit --repo R`; a unit test of `limiter` (at most `n` open).
- **N2 (minor) - the read deadline does not stop the queued calls.** `withReadDeadline`
  (`src/daemon/daemon.ts:1746`) answers 502 at the deadline, but the `limiter` queue of that read
  (line 394) still starts every queued call afterwards. Scenario: `mesh audit` over 60 pulses on a
  slow hub; the CLI gets 502 after 20 s, and the daemon goes on to read the remaining details and
  run pages, 4 at a time, for nobody. The spec says only the calls "still open then end with their
  own bound". Fix: give the limiter an abort flag that the deadline sets, so queued calls reject at
  once.
- **N3 (minor) - the AC-9 test pins 0.1.63 for ever.** `test/status-reads.test.ts:405-453` compares
  `schemas/hub-api.openapi.json` with a fixed sha256 and `HUB_FEATURES` with the 0.1.63 list. The
  next release that adds a hub route or feature (for example `aide-session`) breaks this RL-43
  test, and plan section 10 does not name it among the pins to bump. Fix: drop the fixed hash and
  list (the `pnpm schemas` check of the release already shows a hub change), or add this file to
  the pins of plan section 10.
- **N4 (minor) - AC-8 "output without `--json` is unchanged" is checked only as "not JSON".**
  `test/status-reads-cli.test.ts:271-274`. The older tests of `mesh show` and `goal show`
  (`renderGoal`) cover part of it; `goal ls`, `next` and `decider list` text are not compared.
  Fix (optional): compare the text with the output on `main` for one seeded goal.
- **N5 (nit) - a malformed view name is a 500.** `src/daemon/daemon.ts:2501` calls
  `decodeURIComponent` outside any guard: `GET /local/read/%E0%A4%A` throws `URIError`, the daemon
  logs `error:` and answers 500, not 404 `view-unknown`. Fix: catch the `URIError` and answer
  404 `view-unknown`.
- **N6 (nit) - small text gaps.** `status.md` lists the labels of `authored` without `run:<runId>`
  and `attention:<kind>`. `test/status-reads-cli.test.ts:368` ends with a blank line
  (`git diff --check`). `DaemonTimeout` is not exported from `src/cli/index.ts` next to
  `DaemonUnreachable`. `test/helpers/status-kit.ts` is a new file that the Deviations do not name
  (it is a test helper; no change asked).

## Declared choices

All accepted: 409 `hub-login` and the pass-through codes; the 20 s read deadline and the 30 s
`DaemonClient.read` wait; `strictJson` only on the read route; `jsonSafe` on every `--json` printer
of the release; the World seams (`hold` with the signal, `until` per call, `rawReplyOnce`); the
test file names of the Deviations; the cost of `GET /v1/steps?repo=R` for `stuck --repo`.

## To close this review

Fix M1. N1 to N6 may wait, but N1 and N2 are cheap with M1. Round 2 re-runs `corepack pnpm check`
and the mutation rows of the table that are green today.
