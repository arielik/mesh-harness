Author-role: reviewer

Verdict: APPROVED

# RL-46 spec review, round 4

Scope: `docs/specs/RL-46.md` at c9fa701 on `spec/rl46` (the revision for review r3), against the
plan `docs/plans/2026-12-16-aide.md` (C-3 and C-5 in section 4; 5.3, 5.4 and 5.5; LC-5 in section
7; the cycle, the agents and the branch table in section 8), reviews r1 to r3
(`docs/specs/reviews/RL-46-spec-r1.md`, `RL-46-spec-r2.md`, `RL-46-spec-r3.md`), and the code at
`main` 0.1.64 (`bc9030e`). Reviewer: cold reviewer, 2026-12-16. I did not write the spec or the
earlier reviews. Each earlier finding was checked again against the revision; the repairs were
checked for new faults.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 220 files (214 passed, 5 failed, 1 skipped), 3608 passed,
  123 skipped, 69 failed. The 69 failures are the RL-44 LC-2 red tests that the branch already
  holds (for example `test/aide-daemon.test.ts`), red by design, as in r1 to r3. This spec changes
  no code.
- Code reads (all at `main`): `src/daemon/hub-link.ts` (233 `offline`, 245-300 `markOffline`,
  `offlineError`, `rpc`; 302-316 `probe`; 322-420 `flush`, `doFlush`; 428-442 `replay`; 445-460
  `pullInbox`), `src/daemon/daemon.ts` (536 `afterSync`, 636-662 `catalogPassOnce`, 720-736 the
  timers, 1164-1194 `killSuspended`, 1238-1248 `sweepKeptOffers`, 1478-1507 `bindRunSession`,
  1855-1904 `labels`, `unknownOf`, 1907-1919 `assignNext`), `src/daemon/tools.ts` (191
  `stepMessage`,
  218-226 `orQueue`), `src/claude/agents.ts:6`, `src/hub/service.ts` (405, 782, 908, 1019-1032,
  2994-3030, 4228, 4300-4323, 4367, 5097-5121, 8097), `src/protocol/hub.ts` (29, 1042),
  `src/protocol/session.ts` (43, 51), `src/core/session-state.ts` (628, 647),
  `src/mux/exec.ts:20`, `src/up.ts:138`, `test/helpers/world.ts:406`, `test/health-hub.test.ts:439`,
  `test/m46-ops.test.ts` (70, 108), `.dependency-cruiser.cjs`.

## What was checked and holds

- **Review r3, finding by finding.**
  - M1 (AC-17 for `label` and the sync of `update()`): fixed. REQ-PR-9 "Hub requests of an
    executor" lists the `next` read and the `label` read `GET /v1/topics`; the code agrees:
    `labels()` sets the labels, then awaits `unknownOf` (`daemon.ts:1871-1873`), a 2 s race whose
    failure gives `{}`. "The one hub read of an executor" is gone. AC-17 now has three groups, and
    group 3 (the link's own traffic) never fails the test, whatever its timing. In the World,
    the daemon's timers are off (`world.ts:406`, all intervals 0), so the only link traffic in the
    window comes from `update()`'s `flush`: `POST /v1/sync`, then `afterSync`
    (`GET /v1/catalog-sources`, `POST /v1/catalog-sources/push`), then `replay`. With no queued
    call and the link not offline, that is all in group 3. The AC-17 test is stable. One gap in the
    wording of group 3 (N1).
  - N1 (offline error with no fetch): fixed. `rpc` checks `credentials()` and the offline state
    synchronously before its first `await` (`hub-link.ts:268-270`), so a read of `HubLink.offline`
    in the same synchronous step as the call is the same test that `rpc` makes. "Offline before a
    send" is therefore sound, and `unknown` is used only after a fetch started. The `next` read has
    its own path (`open` with 503 when offline; `next-read` else). AC-4 tests the write case and the
    case between the `next` read and its claim.
  - N2 (label count): fixed. The `label` row merges as `labels()` does (`daemon.ts:1867-1870`)
    against `MAX_LABELS` (`session.ts:43`), at propose and at confirm; AC-4 has both cases.
  - N3 (when `me` is read): fixed. Only `withdraw`, `take` and `pulse` read `me`; the local checks
    make no hub request; `next` needs only the login. This matches "Terms".
  - N4 (the decide and the 30 s client limit): fixed. One 5 s timer for all reads of a check; the
    budget is in REQ-TP-1; a client timeout reads the proposal again in the TUI and the CLI (AC-6,
    AC-7). A small inaccuracy in the budget (N4).
  - N5 (`mesh take`, the `no ready step` message): fixed. AC-5 says `mesh take`; the message
    `no ready step for <name>` matches `daemon.ts:1914` (repo name, else the session label).
  - N6 (layout): fixed. No prose line passes 100 characters; the lines that do are in code blocks.
- **Reviews r1 and r2.** All findings stay fixed; the r3 repairs did not reopen any of them. The
  r2 M1 repair (the `next` read in AC-17) is now group 1.
- **Code facts.** The line references of REQ-PR-12 point at the right methods or emits
  (`offerStepMessage` 908, `step.claimed` 1032, `withdrawOffer` 2994, `withdrawGoal` 3013,
  `stopRun` 4228, `takeStep` 4300 and the guard at 4320, `say` 4367, `pausePulse` 5097,
  `resumePulse` 5111, the `pulse.fired` emit 8097). `ON_BEHALF_OF_HEADER` is at `hub.ts:29`,
  `HUB_FEATURES` at `hub.ts:1042` (`profile-fit` then `pulse-runs`, so `proposed-by` sorts between
  them). The feature lists of AC-14 are at the cited test lines. `launchRun` beside `launchStep`
  uses `spawnDetached` from `src/mux` (`up.ts:12`, `138`), so `processes-only-in-adapters` holds.
- **Plan coverage.** Plan LC-5 AC-1 to AC-13 map to AC-1 to AC-13, and each is testable now,
  AC-11 (a) included (it uses the groups of AC-17). C-5's actions, arguments, limits, states and
  routes are kept; the additions are listed in "Deviations".
- **Safety (5.3, 5.5).** No change from r3, and still holds: the line is built from stored fields
  and never holds `why`; texts that reach a session refuse control and hidden characters; the
  `say` envelope's first line is fixed; every decision name of 5.3 has a row in `NOT_PROPOSABLE`;
  the executor table and the hub builder table are closed; limits per turn and per hour exist. The
  new "Offline before a send" rule puts a proposal back to `open` only when nothing was sent, and
  `unknown` tells the person to check before asking again. No rule of 5.3 or 5.5 is weakened.
- **Module boundaries.** No new placement. `src/core/aide-proposals.ts` uses `findSession`
  (`core`) and `parseLabels`, `MAX_LABELS` (`protocol`); `src/core/hub-ops.ts` stays pure. Nothing
  in the spec breaks a module rule of `.dependency-cruiser.cjs`. One note on `no-circular` (N3).
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

None.

### Minor

- **N1 - group 3 of AC-17 is a closed list, but the link's own traffic has more requests.** Group 3
  names `POST /v1/sync`, the two catalog requests and the inbox requests. The link also sends
  `GET /health` when it probes (`hub-link.ts:307`, only while offline), and `replay` sends every
  queued call after a sync (`hub-link.ts:428-442`): any path, with its own key, without the
  header. A queued `POST /v1/steps/:id/claim` (from `bindRunSession`, key `bind:<sid>:<step>`, or a
  worker tool's `orQueue`) that a sync in the window replays is on a group 2 path without the
  header, so the rule "a group 2 write without the header or the key fails" flags it. With live
  timers (a daemon that is not the World's), `GET /v1/stream`, the inbox pull and `GET /v1/offers`
  (`sweepKeptOffers`) can also fall in the window. The AC-17 test in the World is stable (timers
  off, nothing queued), so this is wording. Fix: add `GET /health` and the replay of queued calls
  to group 3, and tell a group 2 write by its `aide-proposal-` key, not by its path; or say that
  AC-17 and AC-11 (a) run with the World's daemon (timers off, no queued call).
- **N2 - "or by the hub link" in "What the key is for".** The hub link replays only the calls that
  `queue` stored (`hub-link.ts:424-442`); no executor queues its write. Write "by a future
  release".
- **N3 - say how `src/daemon/aide-proposals.ts` reaches the daemon.** Its executors call
  `assignNext`, `labels`, `setAutopilot`, `say`, `killSuspended`, `update` and the store, and
  `daemon.ts` imports the new module for its routes. `.dependency-cruiser.cjs` has `no-circular`
  with `tsPreCompilationDeps: true`, so a type import of the daemon class from the new module is a
  cycle and fails `boundaries`. `src/daemon/tools.ts` avoids this with the `ToolHost` interface.
  Fix: one sentence in REQ-PR-9 or the implementation plan step 7: the module takes a host
  interface and does not import `daemon.ts`.
- **N4 - the time budget of REQ-TP-1.** The `kill` path also waits for `claude agents`, which has a
  10 s timeout (`src/claude/agents.ts:6`), before the 3 s grace, so `kill` can take 13 s, not 3 s.
  And no action reaches 25 s: `next` has no check read (REQ-PR-3), so its worst case is 20 s, and an
  action with check reads makes one write (15 s). The conclusion (under 30 s with the default link
  timeout) holds. Fix: name the `claude agents` timeout, and say "at most 20 s".

## Verdict

APPROVED: 0 major, 4 minor (N1 to N4). All findings of r1, r2 and r3 are fixed. The minors are
wording and can be repaired by the builder (H3) in the first commit of `feat/aide-proposals`, or
in the spec before that. None needs an owner decision.
