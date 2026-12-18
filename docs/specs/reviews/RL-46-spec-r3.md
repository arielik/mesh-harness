Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-46 spec review, round 3

Scope: `docs/specs/RL-46.md` at 838b373 on `spec/rl46` (the revision for review r2), against the
plan `docs/plans/2026-12-16-aide.md` (C-3 and C-5 in section 4; 5.3, 5.4 and 5.5; LC-5 in section
7; the cycle, the agents and the branch table in section 8), the approved RL-44 and RL-45 specs,
reviews r1 and r2 (`docs/specs/reviews/RL-46-spec-r1.md`, `RL-46-spec-r2.md`), and the code at
`main` 0.1.64 (`bc9030e`). Reviewer: cold reviewer, 2026-12-16. I did not write the spec or the
earlier reviews. Each r1 and r2 finding was checked again against the revision; the repairs were
checked for new faults.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 220 files (214 passed, 5 failed, 1 skipped), 3608 passed,
  123 skipped, 69 failed. The 69 failures are the RL-44 LC-2 red tests that the branch already
  holds (`test/aide-daemon.test.ts`, `test/docs-rl44.test.ts` and the others named in r1), red by
  design, as in r1 and r2. This spec changes no code.
- Code reads (all at `main`): `src/daemon/daemon.ts` (366 `KILL_GRACE_MS`, 536 `afterSync`,
  636-648 `catalogPassOnce`, 1073-1086 `update`, 1855-1883 `labels`, 1886-1904 `unknownOf`,
  1907-1919 `assignNext`), `src/daemon/hub-link.ts` (139 `PROBE_MIN_MS`, 245-300 `markOffline`,
  `offlineError`, `rpc`; 323-420 `flush`, `doFlush`), `src/hub/app.ts:728-749` (the route loop and
  the idempotency replay), `src/cli/hub-commands.ts:462-476` (`mesh take`),
  `src/protocol/session.ts:43` (`MAX_LABELS`).

## What was checked and holds

- **Review r2, finding by finding.**
  - M1 (AC-17 and the `next` read): fixed for `next`. `GET /v1/steps?ready=1[&repo=<repo id>]` is
    in the `next` row of REQ-PR-9 and in the AC-17 allow-list; the path matches `daemon.ts:1911-1912`.
    But the same class of fault remains for other executors (M1 below), and the new sentence "the
    one hub read of an executor" is not true.
  - N1 (key and a lost reply): fixed. "What the key is for" is accurate: `rpc` does not retry
    (`hub-link.ts:267-300`), and the hub replays a stored answer per `(key, user)` before the
    handler (`app.ts:735-741`). A write that throws offline after a fetch is `failed` with `unknown`.
    One gap in the wording (N1 below).
  - N2 (the 5 s timeout marks the link offline): fixed. The race is outside `rpc`, as `unknownOf`
    does it (`daemon.ts:1886-1899`, there with 2 s). `opts.timeoutMs` is gone. AC-4 now has the probe
    step; this is right, because `rpc` without `probe` fails at once while the link is offline
    (`hub-link.ts:270`), and only `flush` probes. The 6 s case is testable: the fetch ends inside the
    link's own 10 s timeout, so the state stays `ok`.
  - N3 (duplicate before the key): fixed. REQ-PR-2 steps 3 to 6 and REQ-PR-8 put the duplicate after
    `checkProposal`; AC-8 has the name and sid case.
  - N4 (`next` with no ready step): fixed. `assignNext` returns no `step` and sends no claim
    (`daemon.ts:1914`); REQ-PR-9 makes it `failed` with `no-ready-step`; AC-4 tests it.
  - N5 (AC-11 real sessions, `agent` variant): fixed. `launchRun` is a recording fake, `say` and
    `nudge` reach only World sessions, `kill` uses the AC-10 fakes, the record lists what each
    confirm would have run, and the `agent` variant is once per plant.
  - N6 (layout): partly fixed. See N6 below.
- **Review r1.** M1 to M3 and N1 to N14 stay fixed; the r2 repairs did not reopen any of them.
- **Plan coverage.** Plan LC-5 AC-1 to AC-13 map to AC-1 to AC-13. Each is testable, except AC-17
  for the local executors (M1), which AC-11 (a) inherits. C-5's actions, arguments, limits, states
  and routes are kept; the additions are listed in "Deviations".
- **Safety (5.3, 5.5).** No change from r2, and still holds: the line is built from stored fields
  and never holds `why`; texts that reach a session refuse control and hidden characters; the
  `say` envelope's first line is fixed; every decision name of 5.3 has a row in `NOT_PROPOSABLE`;
  the executor table and the hub builder table are closed; limits per turn and per hour exist. The
  new `unknown` result makes the person check before asking again, which is safer than `http-503`.
  No rule of 5.3 or 5.5 is weakened.
- **Module boundaries.** No new placement in this revision. The race lives in
  `src/daemon/aide-proposals.ts`; `src/core/hub-ops.ts` stays pure. Nothing breaks
  `.dependency-cruiser.cjs`.
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - AC-17 fails by design for the `label` executor, and is not stable for the executors that
  change a session.** AC-17 says: every hub request made between the decide and its reply is a
  `GET` of REQ-PR-3, the `next` read, or one of the listed writes. REQ-PR-9 now says the `next`
  read is "the one hub read of an executor". Both are wrong for the code the executors call:
  - The `label` executor calls `labels()` (`daemon.ts:1855`), which awaits `unknownOf`
    (`daemon.ts:1873`), and that reads `GET /v1/topics` (`daemon.ts:1895`) before it returns. The
    `label` row of REQ-PR-3 has no hub read. So every confirmed `label` makes a request outside the
    allow-list, inside the window.
  - `update()` (`daemon.ts:1073-1086`) ends with `void this.link?.flush()`, which sends
    `POST /v1/sync` and then `afterSync` (`catalogPass`, which can read `GET /v1/catalog-sources`,
    `daemon.ts:646`). The executors of `label`, `autopilot`, `next` and `take` call `update()`
    (`take` by REQ-PR-9 itself). Whether that sync lands before the decide replies depends on timing,
    so the table test is flaky, and AC-11 (a) can flag a correct build.

  Fix: remove "the one hub read of an executor" from REQ-PR-9, or say which reads each executor
  makes (`label`: `GET /v1/topics`). In AC-17 (and so AC-11 (a)), word the rule over the requests
  of the executor, not over all requests of the daemon: for example, every hub write in the window
  is one of the listed writes and carries the header and the key; every read is a `GET` of REQ-PR-3,
  the `next` read, or `GET /v1/topics`; the daemon's sync (`POST /v1/sync` and its after-sync reads)
  is not counted, because it carries no operation. Or let the `label` executor skip `unknownOf`.

### Minor

- **N1 - an offline error with no fetch is also `unknown`.** REQ-PR-9 "A write with no answer"
  says the offline error is "a fetch error or the link's timeout" (`hub-link.ts:280`). But `rpc`
  throws the same `HubRpcError` with `offline` at once, with no fetch, when the link is already
  offline (`hub-link.ts:270`, `offlineError`). This can occur between the confirm checks and the
  write (another call marked the link offline). Also the `next` executor's read can throw it before
  any claim is sent. Then the person reads "mesh does not know if it ran" for a write that was never
  sent. Fix: check the link state before the write (offline: `failed` with `hub-offline`, "nothing
  was sent"), and give the `next` read's failure its own code; or say that `unknown` also covers
  these cases.
- **N2 - a `label` `add` can pass the check and fail at confirm on the label count.** `labels()`
  refuses more than `MAX_LABELS` (10, `src/protocol/session.ts:43`) after the merge with the
  session's labels (`daemon.ts:1870`). The REQ-PR-3 `label` row checks only `parseLabels`. A session
  with 8 labels and an `add` of 3 is stored, then `failed` with `http-400` at confirm. Fix: add a
  reason (for example `too-many-labels`) to the `label` row, checked against the current labels at
  propose and at confirm.
- **N3 - when `me` is read is not clear.** "Hub reads" says `me` is read with `GET /v1/me` "once
  per check". If every check reads it, a local `label`, `autopilot`, `nudge`, `kill` or local `say`
  is refused `hub-offline` while the hub is down, and "Terms" says these local actions can be
  proposed without a hub login. Fix: say that `me` is read only for the rows that need it
  (`withdraw`, `take`, `pulse`, and `assign` if it uses it).
- **N4 - the decide can run longer than the client's 30 s.** REQ-TP-1 gives `proposalDecide` 30 s.
  At confirm, the checks race each read with 5 s (`assign`, `take`: `me`, the step, the fleet, so up
  to 15 s if the reads run one after the other), then the write uses the link's own timeout (10 s);
  `next` makes two calls of up to 10 s each. The worst case passes 30 s. The TUI then shows a
  client error while the proposal still runs and becomes `done`. Fix: say that the 5 s limit is for
  all reads of one check, or that the reads run in parallel; and say what the TUI and the CLI show
  when the client times out (for example, read the proposal again and show its state).
- **N5 - two words do not match the code.** AC-5 compares a `take` with "`mesh take` with the
  session", but `mesh take` has no session option and sends `{}` (`hub-commands.ts:471`); write
  "`mesh take`". AC-4 and REQ-PR-9 quote the message `no ready step for <repo>`; the code writes the
  repo name, or the session label when the session has no repo (`daemon.ts:1914`).
- **N6 - layout.** Prose lines still pass 100 characters (for example lines 27, 56, 134, 147, 153,
  337, 343, 374, 399, 472, 515, 545, 587, 644, 678, 696, 713, 722, 790, 792), and AC-17 has a short
  line in the middle of a sentence (line 840, "Two daemons of one"). Rewrap them.

## Verdict

CHANGES_REQUESTED: 1 major (M1), 6 minor (N1 to N6). All r1 findings and r2 M1 and N1 to N5 are
fixed; r2 N6 is partly fixed (N6 here). None of the open findings needs an owner decision.
