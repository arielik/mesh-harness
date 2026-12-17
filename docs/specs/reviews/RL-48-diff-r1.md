Author-role: reviewer

Verdict: APPROVED

# RL-48 diff review, round 1

Scope: `git diff origin/feat/aide-digest...HEAD` on `feat/aide-pin` at 475d918. This is RL-48 only:
the spec commits (c3f8cd6, 82b9019), the red tests f720a9a, 759c8d3, 559376b, 0ce7502, 2052265,
862da81 and 8cf93e3, and the build 9039a44 to 475d918 (17 files in `src/`, 811 lines added). The
branch is stacked on `aide-digest`, which has its own reviews. I checked the diff against
`docs/specs/RL-48.md` (approved 2026-12-16) and the plan `docs/plans/2026-12-16-aide.md` (C-4, C-8,
C-9, 5.3, 5.5, LC-8, sections 8 and 10). There is no earlier diff review of RL-48. I read the spec
review `RL-48-spec-r1.md` first and did not defer to it. Reviewer: cold reviewer, 2026-12-17. I did
not build any part of LC-8.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at 475d918: **green**, exit 0. Lint clean. Typecheck clean (`tsc` and
  `tsc -p web`). Boundaries: "no dependency violations found (293 modules, 1161 dependencies
  cruised)". Tests: 253 files (250 passed, 3 skipped), 4287 passed, 128 skipped, 0 failed (108.8 s).
  Build clean. (Baseline on `main`: 209 files, 3491 passed, 122 skipped; the difference is the
  stacked releases plus RL-48.)
- Fail-first: a detached worktree at 8cf93e3 (all seven red commits, no implementation), the seven
  RL-48 test files (`src/core/aide-pin.test.ts`, `src/core/fleet.test.ts`, `test/aide-pin-hub.test.ts`,
  `test/aide-pin-replicas.test.ts`, `test/aide-pin-daemon.test.ts`, `test/docs-rl48.test.ts`,
  `test/schemas.test.ts`): 7 of 7 files fail, 80 tests fail, 101 pass, 1 skipped (Postgres). Every
  RL-48 test fails except `test_AC9_no_pin_text_unchanged`, which is a regression guard and must pass
  before and after. The failures are on assertions and on the missing module, not on setup.
- Postgres: a throwaway `postgres:16-alpine` container, `MESH_TEST_PG_URL` set.
  `test/aide-pin-replicas.test.ts` and `test/fleet-pause-replicas.test.ts`: 4 of 4 pass, three runs.
  The container was removed after.
- Lock mutations, each in the scratch worktree at 475d918 (removed after), replica test on SQLite
  and Postgres, two runs each:
  - `serialize()` and `FOR UPDATE` both removed: the Postgres replica test fails (3 of 3 runs).
  - Only `FOR UPDATE` removed (the `events` lock kept): passes.
  - Only `serialize()` removed (the row locks kept): passes.
  So each lock alone serializes two claims of one person, and the test catches the loss of both.
- Daemon mutations (`test/aide-pin-daemon.test.ts`, 33 tests): no 2-minute timer: 1 fails; no
  ticket claim: 1 fails; queued asks not dropped: 2 fail; a late 409 ignored: 1 fails. Two
  mutations survive (N3).
- Probe (a scratch test, deleted after): a machine with `last_seen` 25 h back claims: 200
  `{"aide":null}`; the other machine then claims: 200 as well (N1).

## What was checked and holds

- **The rule (REQ-PIN-2).** `pinHolder` takes the newest `since`, ties by code point
  (`a < b`, not `localeCompare`), and is a holder only when `now - lastSeen < 24 h`. `pinChange`
  matches each row of the spec: `claim` keeps, refuses or writes; `take` sets the target and clears
  every other pin, `cause: "take"` only with a live holder; `release` writes only when the target row
  has the key, also a stale one. After a write at most one row has `aide`. The unit test covers each
  rule with a fixed clock, 24 h exactly included.
- **The transaction (REQ-PIN-1, REQ-PIN-3).** `aidePinOp` runs in one `store.tx`: `serialize()`
  (the `events` lock), the owner check, `lockUserMachines` (`SELECT ... ORDER BY id FOR UPDATE` on
  Postgres, empty on SQLite under `BEGIN IMMEDIATE`), `pinChange`, the writes, the event, and the
  view of the rows read again. `setMachineAide` reads `extra` with `forUpdate` and keeps every other
  key. `touchMachine` and `setMachineLabels` read `extra` with `forUpdate` too, so a sync and a pin
  write of one row do not lose a key (AC-8 tests both). The lock order with the sync (row lock in
  `touchMachine`, then the `events` lock for a later event) is the same as `labelMachine` today, as
  the spec review N9 says; the claim fails open on a 500.
- **No migration (REQ-PIN-1, AC-7).** `HUB_MIGRATIONS`, `HUB_MIGRATIONS_PG`, `SCHEMA_VERSION`,
  `DAEMON_MIGRATIONS`, `AIDE_MIGRATIONS` and `AIDE_SESSION_MIGRATIONS` do not change; the pin is a key
  of `machine.extra`. The test checks the lengths.
- **The OpenAPI (REQ-PIN-6, AC-6).** `schemas/hub-api.openapi.json` gains only the two paths with
  their strict bodies. The RL-45 AC-25 test proves it: it deletes the two paths and the document
  hashes to the RL-45 value. `HUB_FEATURES` has `aide-pin` after `agent-runs`. The route list has
  both routes with rule `member`, tag `daemon`. The edits to the exact-list tests (89ae48d, 475d918)
  only add the feature name and the sync key `aide`; they weaken no check.
- **The sync reply and the fleet (REQ-PIN-5).** `sync` answers `aide` on every reply, after
  `touchMachine`, in the same transaction. `fleet` sets `aide` on the holder only. `renderFleet` puts
  ` · aide` after the labels and before ` · this machine`.
- **The 24 h expiry (AC-3).** Tested at 25 h (no holder, no mark, a claim takes the pin with
  `cause: "claim"` and `from` the stale holder) and at 23 h (409). The holder's own sync keeps it
  fresh.
- **The claim before a start (REQ-PIN-7).** Check P is after check 6 and before check 7 in
  `startOnce`; the folder is made after P; `mesh aide start` clears `down`, the crash list and
  `restartAt` only after P. The ticket route has check 6 after check 5 and before `mkdirSync`. Every
  cause goes through `startOnce`, `digest` included. The wait is a race with a 3 s default, and the
  call is not aborted; a late 200 sets the cache, a late 409 is a move, a late other answer is logged.
- **The local rule.** Solo or no `machine`: no hub call. Offline: no hub call. 404 with no code:
  local, reason `the hub has no aide pin`. Any other answer: local and logged. AC-4 and AC-5 test
  these; the "older hub" helper (0efeef7) answers 404 with no code and removes `aide` from every
  sync reply, which is stronger than the red version.
- **The move (REQ-PIN-8).** A pending launch ends at once; a bound one gets no paste and ends at its
  `Stop`, at the supervisor's minute tick, or at the 2-minute timer; a start that runs during a move
  ends its launch once recorded (the move epoch). Queued asks are `dropped`, `restartAt` is cleared,
  the state is `stopped` with the move reason. A terminal aide is never signalled. `movedTo` does
  nothing when no supervised aide runs, starts or waits, so the spec review N3 (the move at every
  sync) is fixed in the build.
- **The local routes and commands (REQ-PIN-9, REQ-PIN-10).** `release` checks a live launch of
  either mode and a running start first (409 `aide-live`), then the link. `move` sets `previous`
  from the cache before the call. `mesh aide release` reads `GET /local/aide` before the call, so the
  spec review N4 is handled without a route change. Usage errors exit 2 with no call.
- **Module boundaries.** `src/core/aide-pin.ts` imports nothing; `src/daemon/aide-pin.ts` imports
  `src/protocol` and the daemon's own files; depcruise is clean.
- **Safety (5.3, 5.5) and C-9.** The aide gets no new tool, view or proposal action; the pin routes
  are daemon-key routes as `mesh aide start` and `stop` are. No file under `src/claude/` or the aide's
  tool list changes, so the confinement of C-9 is as before. The pin text in the sync reply is a
  machine id, a number and a nickname or hostname; it reaches the aide only as one more field of
  the fleet view, which the aide could read before.
- **Product words.** The diff names no product of a downstream integration (plan section 8).
- **Docs.** `docs/guide/aide.md` "One aide per person" and the `docs/events.md` row are present;
  `describeEvent` gives the three texts. The `docs/guide/operations.md` paragraph is a release step
  (REQ-PIN-11) and is not due yet.

## Findings

No major finding.

### Minor

- **N1 - A claim from a machine not seen for 24 h answers 200 `{aide: null}`, and a second machine
  then also gets 200.** `aidePinOp` (`src/hub/service.ts:4802`) answers `pinView` of the rows as
  written, and `pinHolder` checks `lastSeen` of the new holder. The claim does not set `last_seen`.
  Probe: lap's `last_seen` 25 h back; lap claims: 200 `{"aide":null}`; desk claims: 200 and takes the
  pin. So for up to one sync interval both daemons start an aide, against AC-1 ("one 200 and one
  409"). The next sync of lap names desk and lap ends its aide, so it heals. `mesh aide move --here`
  in this case prints `the aide is pinned to this machine (?) now.`. The trigger is narrow: the
  first sync after a sleep or an off period of 24 h, raced by an ask or a move (the `up` start runs
  after the first reconcile, which syncs). This is the spec review N2, not fixed. Fix: in
  `aidePinOp`, when `actor.machineId === id`, set `last_seen` of the row to `now` before
  `pinChange` (a claim is a sign of life, as a sync is); add the case to AC-3.
- **N2 - A sync reply older than a claim or a move can still stop an aide that just started.** The
  spec review N1 is not handled: `AidePinClient.onSync` (`src/daemon/aide-pin.ts:149`) acts on every
  reply. Because `movedTo` now does nothing without a running aide, the harm is smaller than the
  spec review says: only a start that runs while such a reply arrives is ended, and the next sync
  corrects the cache. Fix (later): ignore a reply that names another machine with a `since` older
  than the cached `here` pin, or count claims in the link.
- **N3 - Two behaviours have no test that fails when they break.** (a) The guard `this.moving` in
  `deliver()` (`src/daemon/aide-supervisor.ts:827`): with it removed, all 33 daemon tests pass. In
  `test_AC2_running_turn_gets_no_further_ask_and_ends_at_its_Stop` the session is `working`, so no
  paste is possible anyway; the guard matters when the session turns idle without a `Stop` (seen by
  a reconcile) before the minute tick. (b) The clear of `restartAt` after a refused claim
  (`aide-supervisor.ts:298`): with it removed, all tests pass. It matters for `mesh aide start`
  during a back-off; without it the back-off timer claims once more. Also, no test covers a refused
  crash restart or the cause `digest` (spec review N7). Fix: add one test each (an ask queued while
  a move waits and the session is observed idle; `mesh aide start` refused during a back-off, then
  `restartAt` absent and no second claim after the back-off).
- **N4 - "within a minute" is not what the code does.** The CLI line `<previous> stops its aide
  within a minute.` (`src/cli/aide-commands.ts:203`) and the guide (`docs/guide/aide.md:317`,
  "within a minute: it first lets a running turn end, at most 2 minutes") say one minute. The code
  ends an idle aide at the old machine's next sync and a busy one at most 2 minutes after it; an
  offline old machine stops only when it is back. The guide sentence also contradicts itself. This is
  the spec review N5, kept because the spec text fixes the line. Fix (with a spec note): `<previous>
  stops its supervised aide at its next sync, after the turn that runs (at most 2 minutes).`
- **N5 - Hub errors of the local move and release routes are passed through raw.**
  `AidePinClient.hubError` (`src/daemon/aide-pin.ts:173`) gives the hub's status, message and code.
  A hub 401 becomes a local 401, and a hub 4xx or 5xx with no code gives a body with no `code`,
  against the `{error, code}` form of REQ-PIN-9 itself. The read routes map these with `readError`
  (`src/daemon/daemon.ts:2907`: 401 to 409 `hub-login`, 5xx to 502 `hub-unreachable`, else
  `hub-refused`). This follows the spec's literal text (spec review N6). Fix: map the other errors
  with `readError`, after the 404 case.

## Verdict

APPROVED: 0 major, 5 minor. The check is green, every RL-48 test was red before the build, the
locking transaction holds on SQLite and on Postgres (each lock alone is enough, and the test catches
the loss of both), the 24 h rule is exact, the local rule fails open, there is no migration, and the
OpenAPI document changes by the two paths only. No module rule is broken, and no safety rule of 5.3
or 5.5 or the confinement of C-9 is weakened. N1 is the one to fix before the release, because it
is a short window with two aides; it is one line in `aidePinOp` and one test.
