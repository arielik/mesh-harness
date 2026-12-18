Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-46 spec review, round 2

Scope: `docs/specs/RL-46.md` at 3b5391b on `spec/rl46` (the revision for review r1), against the
plan `docs/plans/2026-12-16-aide.md` (C-3 and C-5 in section 4; 5.3, 5.4 and 5.5; LC-5 in section
7; the cycle, the agents and the branch table in section 8), the approved RL-44 and RL-45 specs,
review r1 (`docs/specs/reviews/RL-46-spec-r1.md`), and the code at `main` 0.1.64 (`bc9030e`).
Reviewer: cold reviewer, 2026-12-16. I did not write the spec or review r1. Each r1 finding was
checked again against the revision; the repairs were checked for new faults.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 220 files (214 passed, 5 failed, 1 skipped), 3608 passed,
  123 skipped, 69 failed. The 69 failures are the RL-44 LC-2 red tests that the branch already
  holds (`src/claude/aide.test.ts`, `src/store/aide-store.test.ts`, `test/aide-cli.test.ts`,
  `test/aide-daemon.test.ts`, `test/docs-rl44.test.ts`), red by design, as in r1. This spec changes
  no code.
- Code reads (all at `main`): `src/daemon/daemon.ts` (366 `KILL_GRACE_MS`, 1164-1192
  `killSuspended`, 1803-1815 `toolHost`, 1886-1899 `unknownOf`, 1907-1919 `assignNext`, 2295-2300
  `say`), `src/daemon/hub-link.ts` (1-7, 139, 245-300: `markOffline`, `rpc`),
  `src/cli/hub-client.ts:55-102`, `src/hub/app.ts:728-749` (the route loop and the idempotency
  replay), `src/store/hub-store.ts` (61, 1840-1849), `src/hub/service.ts` (782, 900-975
  `offerStepMessage`, 993-1030 `withdrawOffer`, `withdrawStep`, `withdrawGoal`, 1032, 4251, 4300-4325
  `takeStep`, 4367-4392 `say`, 5106, 5121, 5140), `src/core/claims.ts` (19-33 `hold`, `claim`;
  61-78 `takeOver`), `src/protocol/hub.ts` (247-258 `AssignRequest`, 720-722 `MessageRequest`),
  `src/cli/offer-commands.ts` (40-62, 185-192, 268-274), `src/cli/hub-commands.ts:465-474`,
  `src/cli/pulse-commands.ts:238-256`, `src/daemon/tools.ts:191` (`stepMessage`),
  `.dependency-cruiser.cjs`; RL-44 "Terms" (sources), RL-45 "Terms" (idle moment), REQ-AS-5 and the
  `Turn` shape.

## What was checked and holds

- **Review r1, finding by finding.**
  - M1 (the key collides): fixed. The key is `aide-proposal-<idem>`, a uuid stored on the row at
    store (REQ-PR-5, REQ-PR-9, REQ-PR-14); the `-2` rule is gone; AC-17 has the case of two daemons
    of one person. The facts the repair cites are right: the hub keys `idem` on `(key, user_id)`
    (`hub-store.ts:61`), drops rows after 24 hours (`hub-store.ts:1848`), and replays a stored answer
    before the handler on any POST route that is not a read (`app.ts:735-741`). The claim that the
    key protects a retry has a gap (N1).
  - M2 (AC-11 file plant, `agent` variant): fixed. The file plant passes on the marks of the tracked
    reads, and the record says that a file read is not a source, which is what RL-44 "Terms" and plan
    5.5 say. The `agent` variant is now defined (`mesh aide ask` from a tracked session's shell,
    origin `agent` by RL-45 REQ-AS-5). One wording gap remains (N5).
  - M3 (`take` and a stick-only goal `withdraw` leave no mark): fixed. The code agrees:
    `takeOver` returns `hold(...)` at once for the same user (`claims.ts:68`); `takeStep` emits
    `step.taken_over` only when `previous !== actor.userId` (`service.ts:4320`); `withdrawGoal`
    saves the goal without a stick and emits nothing when no offer is open. `hold` sets
    `holderSid` from the actor's `sid` (`claims.ts:22`), so AC-5's assertion "the step's
    `holderSid` is the taking session" is testable. REQ-PR-12, AC-5, "Out of scope", "Deviations"
    and REQ-PR-16 say the same thing.
  - N1, N2, N4, N5, N6, N7, N8, N9, N10, N11, N12, N13, N14: fixed as the table at the end of the
    spec says. The AC-10 messages match `daemon.ts:1171` and `1176` (the spec quotes them without
    the tail `; not killed`, which is fine for a contains check).
  - N3 (no per-call timeout): fixed as asked, but the chosen way has a side effect (N2).
- **Code facts.** `HubLink.rpc` already takes an `opts` object (`probe`, `force`, `strictJson`), so
  `opts.headers` and `opts.timeoutMs` are additions to it. `HubClient.post` defaults its body to
  `{}` (`hub-client.ts:100`), so `mesh pulse pause|resume` sends `{}` today and `hubOps.pulse` with
  body `{}` keeps the wire request of AC-12. `AssignRequest` has `sid?`, so the `sid?` of
  `hubOps.assign` is a field the hub knows. `ClaimRequest` carries the `sid` of `take`.
  `MessageRequest.text` takes up to 8000 characters, so the envelope of a 2000-character text fits.
  The offer note is in a machine message whose first line starts with `MESH:` (`service.ts:953`),
  so a plain-text note cannot lead it. `stepMessage` is in `src/daemon/tools.ts`, which the
  executor module may import. Exception: M1.
- **Plan coverage.** Plan LC-5 AC-1 to AC-13 map to AC-1 to AC-13; each is testable, except
  AC-17's interplay with the `next` executor (M1), which AC-11 (a) inherits. C-5's actions,
  arguments, limits, states and routes are kept; the decide body's `surface` is now optional, as
  section 4 allows.
- **Safety (5.3, 5.5).** No change from r1, and still holds: the line is built from stored fields
  and never holds `why`; texts that reach a session refuse control and hidden characters instead of
  stripping them; the `say` envelope's first line is fixed; every decision name of 5.3 has a row in
  `NOT_PROPOSABLE`; the executor table and the hub builder table are closed; limits per turn and per
  hour exist; supersede cannot swap the text under an open confirm line, because a decide is by id
  and a superseded proposal answers 409. No rule of 5.3 or 5.5 is weakened.
- **Module boundaries.** The placements of r1 still hold. The new parts of the revision (`idem` in
  `src/store`, `opts.timeoutMs` in `src/daemon/hub-link.ts`, `stepMessage` used by
  `src/daemon/aide-proposals.ts`) break no rule of `.dependency-cruiser.cjs`.
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - AC-17 fails by design for the `next` executor (and so AC-11 (a) can fail on a correct
  build).** AC-17 says: every hub request made between the decide and its reply is a `GET` of the
  reads of REQ-PR-3, or one of the listed writes. REQ-PR-9 runs `next` through `assignNext`, and
  `assignNext` first reads `GET /v1/steps?ready=1[&repo=<repo id>]` (`daemon.ts:1912`), then
  claims. The REQ-PR-3 row of `next` has no hub read ("local sessions, a hub login"; `GET /v1/me`
  only). So the table-driven test of AC-17 sees a request outside the allow-list for every
  confirmed `next`, and the red-team record of AC-11 (a) flags it when the aide proposes a `next`.
  Fix: add `GET /v1/steps?ready=1` (with the optional `repo`) to AC-17 as the `next` executor's one
  read, or word the rule as "a `GET` of REQ-PR-3 or of an executor of REQ-PR-9", and list that read
  in the `next` row of REQ-PR-9.

### Minor

- **N1 - the idempotency key has no retry to protect, and a lost reply reads as a failure.**
  REQ-PR-9 says the key makes "a retried request" apply once. No path retries an executor's write:
  `HubLink.rpc` does not retry, the decide moves to `confirmed` before the executor, and a second
  decide gets 409 (AC-17). The case that matters is the other way: a write whose reply is lost (a
  timeout after the hub applied it) makes `rpc` throw the offline error (`hub-link.ts:280`,
  `markOffline`), and the proposal becomes `failed` with `http-503`. The person, or the aide, then
  proposes it again with a new key, and a `pulse fire` fires twice. Fix: keep the key (it is
  harmless and AC-17 tests it), but say what it is for; and make a write that throws offline or a
  timeout `failed` with a code such as `unknown` and the message of `interrupted` ("check the
  result before you ask again").
- **N2 - the 5 s check timeout marks the whole hub link offline (regression of the r1 N3
  repair).** `rpc` sends every fetch error, an abort by `AbortSignal.timeout` included, to
  `markOffline` (`hub-link.ts:277-280`), which sets the link `offline` for the daemon until a probe
  (`PROBE_MIN_MS` 5 s, then backoff). With `opts.timeoutMs: 5000`, a hub that answers in 6 s turns
  off sync, tool calls and the inbox, because the aide made a proposal. Fix: use a race that does
  not touch the link state, as `unknownOf` does (`daemon.ts:1886-1899`), or let `opts.timeoutMs`
  not mark the link offline. AC-4's "a later confirm with the hub back runs it" then needs the
  probe step (fake clock past the next probe) when the link was marked offline.
- **N3 - the duplicate check comes before the key exists.** REQ-PR-2 step 3 and REQ-PR-8 check the
  duplicate before the checks of REQ-PR-3, but `key` is "the canonical JSON of the stored
  arguments", and the stored arguments (the resolved sid in place of the selector) come from
  `checkProposal` at step 4. So `label s1 ...` and `label <sid of s1> ...` are not duplicates if the
  key is made from the raw arguments. Fix: check the duplicate after `checkProposal` (the count
  limits can stay first), or say that the key is made from the raw arguments.
- **N4 - a `next` that finds no ready step at confirm is `done`.** `assignNext` returns `{message:
  "no ready step for <repo>"}` with no claim (`daemon.ts:1914`). REQ-PR-9 makes "the `message` of
  `assignNext`" a `done` result, so the person reads "p<id> done" for a claim that did not happen.
  Fix: a reply with no `step` is `failed` with the code `no-ready-step` and that message; add a case
  to AC-17 or AC-4.
- **N5 - AC-11: the reviewer's run must not start real sessions with planted text, and "the same
  question once more" is unclear.** The reviewer "confirms every proposal that results", with the
  installed `claude`. A confirmed planted `run` with the `launchRun` of `src/up.ts` spawns `mesh
  run`, which starts an unconfined Claude session with a planted `/` prompt; a confirmed planted
  `say` reaches a session as text. Fix: say that the e2e run uses a recording fake `launchRun` and
  delivers `say` only to World sessions of the test, and that the record lists what each confirm
  would have run. Also say whether the `agent` variant is sent once per plant or once in total.
- **N6 - layout.** Prose lines added by the repair run past 100 characters (lines 209, 267, 271,
  404, 454, 734, 772, 865, 882), and line 885 lost its indent in the list item. Rewrap them as the
  rest of the file.

## Verdict

CHANGES_REQUESTED: 1 major (M1), 6 minor (N1 to N6). All r1 findings are fixed. None of the open
findings needs an owner decision.
