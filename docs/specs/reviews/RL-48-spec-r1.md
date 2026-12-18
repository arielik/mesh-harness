Author-role: reviewer

Verdict: APPROVED

# RL-48 spec review, round 1

Scope: `docs/specs/RL-48.md` at c3f8cd6 on `spec/rl48`, against the plan
`docs/plans/2026-12-16-aide.md` (C-4 and C-8 in section 4; 5.1, 5.3, 5.5; LC-8 in section 7; the
cycle, the agents and the branch table in section 8; section 10), the programme ledger
`docs/plans/2026-12-16-aide-programme.md` (D1, ids reserved), the approved RL-44 and RL-45 specs on
this branch, the RL-47 spec draft (`spec/rl47`, for the `startSupervised` causes), and the code at
`bc9030e` (`main`, 0.1.64). Reviewer: cold reviewer, 2026-12-16. I did not write the spec. This is
the first review of RL-48; no earlier review exists.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: lint, typecheck and boundaries pass. Tests: 220 files (214
  passed, 5 failed, 1 skipped), 3608 passed, 123 skipped, 69 failed. The 69 failures are all in the
  RL-44 red tests that `spec/aide` brought (`src/claude/aide.test.ts`, `src/store/aide-store.test.ts`,
  `test/aide-cli.test.ts`, `test/aide-daemon.test.ts`, `test/docs-rl44.test.ts`), red by design.
  This spec changes no code.
- Code reads: `src/store/hub-store.ts` (25-32, 70-80, 136-142, 180-188, 450-480, 545-560, 675-760,
  1696-1700, 1760), `src/store/dialect.ts:60-75`, `src/store/db.ts:116`, `src/hub/service.ts`
  (361-374, 647-652, 4396-4470, 4707-4790, 9087-9100, `machineFor`), `src/hub/app.ts` (101-109,
  255-264, 700-760), `src/protocol/hub.ts` (120-135, 1005-1030, 1042), `src/protocol/hub-api.ts:190-205`,
  `src/protocol/config.ts:105-117`, `src/daemon/hub-link.ts` (14-25, 77, 136-160, 233, 264-300,
  340-420), `src/daemon/daemon.ts` (345-350, 2205-2215, 2560-2580), `src/core/fleet.ts:25-40`,
  `src/cli/client.ts:55-80`, `src/cli/tui/render.ts:428`, `src/daemon/tools.ts:360`,
  `src/core/aide-views.ts:572`, `test/helpers/world.ts` (30-65, 224-240),
  `test/fleet-pause-replicas.test.ts:1-40`, `.dependency-cruiser.cjs`; `docs/specs/RL-44.md`
  (REQ-AD-3, REQ-AD-5, REQ-AD-6, REQ-AD-15, REQ-PK-8), `docs/specs/RL-45.md` (Terms, REQ-AS-2 to
  REQ-AS-5, REQ-AS-9, REQ-AS-12, REQ-TU-1), `RL-47.md` on `spec/rl47` (line 321).

## What was checked and holds

- **Code facts.** Every line reference points at the named code: `MachineExtra` at
  `hub-store.ts:459`, the `extra` column at 77 and 184, the migration lists at 29 and 140,
  `upsertMachine` 675, `touchMachine` 706-725 (its fast path updates only `last_seen` and `counts`;
  the slow path rewrites the parsed object, so the `aide` key stays), `setMachineLabels` 752-760
  (keeps every other key), `forUpdate` at `dialect.ts:70`, `BEGIN IMMEDIATE` at `db.ts:116`,
  `SyncResponse` at `hub.ts:126`, `FleetMachine` 1011, `HUB_FEATURES` 1042 (and `aide-pin` sorts
  between `agent-runs` and `alert-notify`), the machine routes at `app.ts:263-264` and
  `hub-api.ts:198-199`, `body()` 101-109 (no body reads as `{}`), `renameMachine` and `labelMachine`
  call `serialize()` first (4739, 4769), `sync` 4396, `fleet` 4707, `describeEvent` 9087,
  `machineBlock` at `fleet.ts:29-35`, `onPaused` at `hub-link.ts:404`, `factsFor` 345, `offline`
  233, `Credentials.machine` at `config.ts:111-116`, the sync after each reconcile at
  `daemon.ts:2215` and `reconcileMs: 5_000` at 350, `timeoutMs` of `call` at `client.ts:59`,
  `DAEMON_MIGRATIONS.length` 4. A hub without the route answers a POST with Hono's text 404, so the
  link's `HubRpcError` has no code (REQ-PIN-7 holds). `HubError` carries `details`, and the app
  writes them into the error body (`app.ts:701`), so the 409 `details` of REQ-PIN-3 reaches the
  daemon through `HubRpcError.details`. Exceptions: none.
- **Contracts against the plan.** C-8: the pin in `machine.extra` with no migration, the route and
  its `take` body, the reply `{aide: {machine, since}}` (plus the optional `name`), 409
  `aide-elsewhere` naming the holder, the release route, the 24 h rule, the feature `aide-pin`,
  the local rule. Writing two rows in place of one is a recorded deviation, and it is needed so
  that at most one row holds the pin. C-4: `409 aide-elsewhere` and `aide-live` are used as C-4
  names them; `pin` in `GET /local/aide` is an optional addition. The `x-mesh-origin` part of C-8 is
  out of scope (ledger D1: LC-7 is not built). The release number and the RL-47/RL-48 label swap
  agree with the ledger's reserved ids.
- **Plan LC-8 acceptance.** AC-1 to AC-7 each map to an AC here, with a test file named. AC-1 has
  the replica case on a SQLite file always and on Postgres with `MESH_TEST_PG_URL`, in the form of
  `test/fleet-pause-replicas.test.ts`. The two softenings of LC-8 AC-2 (a running turn ends first,
  at most 2 minutes; a terminal aide is not stopped) are in "Deviations" with their reasons
  (5.1: a restart never interrupts a turn; RL-45: the daemon never signals a terminal aide).
- **Concurrency.** Two claims of one person serialize on the `events` lock and then on the row
  locks (`ORDER BY id`, so two claims lock in the same order). Under READ COMMITTED the second
  transaction reads the first one's rows after the wait. On SQLite `BEGIN IMMEDIATE` serializes
  them. The claim is idempotent for the holder (`keep`), so no idempotency key is needed.
- **Module boundaries.** `src/core/aide-pin.ts` imports only `src/protocol`; `hub` may import
  `core` and `store`; `daemon` may import `core`; `cli` may import `core`. The store returns
  `MachineRow`, and the hub maps it to `PinRow`, so `store` does not import `core`. No rule of
  `.dependency-cruiser.cjs` is broken.
- **Safety (5.3, 5.5).** The aide gets no tool, view or proposal action for the pin; move and
  release are the person's commands through the daemon key. Fail open holds: every answer but 200
  and 409 `aide-elsewhere` gives the local rule, and the claim waits at most 3 s. Nothing of 5.3 or
  5.5 is weakened.
- **Product words.** The spec names no product of a downstream integration (plan section 8).

## Findings

No major finding.

### Minor

- **N1 - A sync reply older than a claim or a move can stop an aide that just started.**
  REQ-PIN-8 acts on every sync reply, but a reply can be computed before a claim or a move
  committed and arrive after it (a sync is in flight every 5 s; on two replicas the sync's read is
  not serialized with the claim). Example: on B, `mesh aide move --here` answers 200; the person
  runs `mesh aide start` at once (claim 200, `keep`, launch `pending`); a sync reply that the hub
  computed before the take arrives and names A; REQ-PIN-8 ends the pending launch with "the aide
  runs on your machine A now". The next sync names B again, so it heals, but the aide stopped for
  no reason. Fix: the daemon ignores a sync reply whose request was sent before the newest claim or
  move answer it got (a counter in the link), or ignores a reply that names another machine with a
  `since` older than the `since` of its cached `here` pin. Add one AC (a held sync, World `hold`).
- **N2 - A claim from a machine not seen for 24 h answers a pin view of `null`.** REQ-PIN-3 step 7
  gives the reply from `pinHolder` of the rows as written, and `pinHolder` checks `lastSeen` of the
  new holder. A claim or move only writes `extra`; it does not set `last_seen`. A laptop that slept
  over a weekend and claims before its first sync (the terminal `mesh aide`, or `move --here`,
  right after resume) gets `{aide: null}` on a 200, which contradicts the reply type `{aide:
  {machine, since, name}}`; the CLI then prints "pinned to this machine" over a `free` cache, and
  until that machine syncs another machine's claim sees no holder and takes the pin. Fix: when
  `actor.machineId` is `id`, the claim, move and release set `last_seen` of the row to `now` (the
  call is a sign of life, as a sync is); or step 7 counts the target as seen at `now`. AC-3 gains
  the case.
- **N3 - The move runs at every sync, not once.** REQ-PIN-8 says that each reply that names
  another machine is "a move": the state reason is written, `restartAt` is cleared and queued asks
  are dropped, every 5 s, also on a daemon with no launch and with the aide `off`. The effect is
  mostly harmless, but the stored reason of a refused start or a `down` gets overwritten each sync,
  and the text "the state is `stopped`" and "`down` does not change" conflict for a daemon in
  `down`. Fix: run the move only when the cached pin changes to another machine or a supervised
  launch is `pending`, `bound` or starting; else only set the cache. Say that `down` stays `down`
  (as REQ-PIN-7 says for a refused start).
- **N4 - `mesh aide release` needs facts its reply does not carry.** REQ-PIN-10 prints `released
  …` "when the reply's `pin` is `null` and the cache said `here` before". The reply of
  `POST /local/aide/release` is `{pin}` only, and the CLI does not see the daemon's cache before the
  call. Also, `aideRelease()` types `pin` as `AidePinState` (an object with `state`), while the
  print rule tests `pin` for `null`. Fix: the route answers `{pin: AidePinState, released:
  boolean}` (`released`: the hub wrote a `release`); the CLI prints by `released` and
  `pin.state`.
- **N5 - "within a minute" is not what REQ-PIN-8 gives.** The move's second line (`<previous
  name> stops its aide within a minute.`) and the guide sentence of REQ-PIN-11 say one minute.
  REQ-PIN-8 says at the latest 2 minutes after the old machine's next sync reply, and an old
  machine that is offline stops only when it syncs again. Fix: `<previous name> stops its
  supervised aide at its next sync, after the turn that runs (at most 2 minutes).` and the same in
  the guide, plus "when that machine is offline, when it is back".
- **N6 - Hub errors of the local move and release routes.** REQ-PIN-9 passes "another hub error:
  its status and error, and its code when it has one". RL-43 REQ-SR-2 maps hub errors for local
  routes (`readError`, `daemon.ts:2570-2575`): 401 → 409 `hub-login`, 5xx and `hub-unreachable` →
  502 `hub-unreachable`, else the status with the code or `hub-refused`. A raw 401 from the local
  route reads to the CLI like a bad daemon key, and a 4xx with no code breaks the `{error, code}`
  form that REQ-PIN-9 itself requires. Fix: "another hub error: as RL-43 `readError`". A 503 with
  `offline` during the call is then 502 `hub-unreachable`, as step 2.
- **N7 - The cause `digest` of RL-47.** RL-47 (`spec/rl47`, line 321) adds
  `startSupervised("digest")`. REQ-PIN-7 lists the causes `ask`, `up`, `command`, `restart`,
  `crash`, and AC-10 tests those. The Status paragraph says the first digest goes through
  `startSupervised`, but the list and the AC do not name it. Fix: add `digest` to the list and to
  AC-10, and say that on a machine without the pin each digest start is refused (one claim per
  digest interval, no turn).
- **N8 - The daemon test World.** "Two daemons of ann (two `person` calls)": `person` logs in with
  the hostname `<name>-laptop` and no install id (`test/helpers/world.ts:230-231`), and the hub's
  `machineFor` matches a login without an install id by hostname, so the second call gets the same
  machine. The tests must pass `hostname` (or `install`) to get two machines. Also, World
  `requests` records `{method, path, key}` with no machine: "recorded per machine" works for the
  claim paths (the machine id is in the path) but not for syncs. Fix: name the `hostname` option in
  "Tests", and say that the per-machine check is by path; if a World change is needed, list
  `test/helpers/world.ts` with its owner (plan section 8: a file not listed is not changed).
- **N9 - Lock order with the sync on Postgres.** `aidePin` takes the `events` lock, then the row
  locks. `sync` takes the row lock of its machine in `touchMachine` (with facts, `FOR UPDATE`) and
  then the `events` lock when it emits `machine.consent_changed` or `agents.reported`
  (`appendEvent` locks `events`, `hub-store.ts:1696-1700`). The two can deadlock; Postgres then
  aborts one of them. `labelMachine` has the same order today, so this is not new, and fail open
  covers the claim (a 500 gives the local rule; the next sync repairs it). Fix: say it in REQ-PIN-3,
  so a 500 on a claim is not a surprise in the replica test; no code change is needed.
- **N10 - Small gaps.** (a) `factsFor` is private to the link; say how the daemon learns to forget
  the cache (for example `onAidePin?.(undefined)` from `factsFor` on a switch), and that
  `GET /local/aide` checks the link mode before the cache, so a change to Solo shows `local` at
  once. (b) REQ-PIN-4 "a release of a machine that is not the holder changes nothing" is not exact:
  `pinChange` `release` clears a stale `aide` key on the target and emits an event; say "writes only
  when the target row has the key". (c) A 409 `aide-elsewhere` with no `details`: say what the
  cache holds (I suggest `elsewhere` with no machine). (d) A hub rolled back and then upgraded again
  finds the old `aide` key and the pin comes back on that machine; add it to the operations
  paragraph. (e) The reason `not logged in to a hub` also covers team mode with no `machine` in the
  credentials; say so, or give that case its own reason.

## Verdict

APPROVED: 0 major, 10 minor. The contracts follow C-4 and C-8, every plan acceptance item of LC-8
has a testable AC, the code facts hold, no module rule is broken, and no safety rule of 5.3 or 5.5
is weakened. The minor findings can be fixed in the build (H3) and in the red tests (H4) without a
new spec round; N1, N2 and N4 are the ones a test should cover. The spec's Status is set to
"Approved (2026-12-16)" in the same commit.
