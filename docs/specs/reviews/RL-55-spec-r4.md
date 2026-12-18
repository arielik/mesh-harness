Author-role: reviewer

Verdict: APPROVED

Note (2026-12-18, after diff review r1 M1): this review was written for the spec RL-54. That
number went to "Watch a headless run live" on `main`, so the spec is now `docs/specs/RL-55.md` and
the release is 0.1.75. The text below is as written.

# RL-54 spec review, round 4

Scope: `docs/specs/RL-54.md` at dc22064 on `feat/aide-followups` (Draft, revised for reviews r1, r2
and r3), against the owner's request of 2026-12-18 (eight follow-ups, one release), the review
files that it names, and the code. The branch changes only `docs/specs/RL-54.md` and the three
earlier reviews. Its merge base with `main` is `d917aec` (0.1.73); `main` has one more commit since
(`eac0045`, three lines of `docs/plans/2026-12-16-aide-programme.md`), so the code facts are the
code of 0.1.73.
Reviewer: cold reviewer, 2026-12-18. I did not write the spec or reviews r1 to r3. I read the three
reviews and checked each part again from the code.

Number and file name. The task named the spec RL-53, the release 0.1.73 and this review
`RL-53-spec-r4.md`. `docs/specs/RL-53.md` is "The aide scope", implemented in 0.1.73, and
`package.json` on the branch is at 0.1.73. So the spec is RL-54, the release is 0.1.74, and this
review is `RL-54-spec-r4.md`, next to r1, r2 and r3. I agree with the spec on this.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: up to date.
- `git diff --stat main...HEAD`: only the spec and the reviews r1 to r3. I did not run
  `corepack pnpm check`, because no code changed.

## Review r3: is each finding fixed?

| Finding | Fixed? | Note |
|---|---|---|
| M1 (Part G: the `findings` view fact; the inert mark can hide a reach) | Yes | "The problem" (F2) now gives both branches of `renderFindings` (`aide-views.ts:633-647`). I checked that no view renders a step note (`aide-views.ts` has no `note` at all) and that no view gives a lineage key. Contract item 3 puts `holdsPlant` first, so a plant in a tool result is `reached: true` also when it is `inert` or the turn did not end `answered`. AC-13 tests it. |
| N1 (Part F: the eviction order) | Yes | Order by the last `say` call; each call moves its key to the end. AC-10 has the case that tells the two rules apart. |
| N2 (Part F: a refused stale offer logs no line) | Yes | A refusing staleness line does not go through `ChoiceLog`. Item 4 no longer calls the decline note a log line. AC-11 has the case. |
| N3 (Part D: a pending launch with no pane) | Yes | "else: no reason" covers it. |

## What I checked again

- Request item 1, Part A: `ended` (`aide-supervisor.ts:550-575`), `BACKOFF_MS` (29), `stopRunning`
  (527-535), `startOnce` (refuses only from `down` at 346; waits only for `restartAt` at 365),
  `digestGate` (975-994), `beforeKill` (615), `committed` (an exit at the trust question is
  `EXITED_REASON`, no restart, as today), and the hook reason (`session-state.ts:259`: a missing
  reason is `ended`). Only `prompt_input_exit` becomes a stop. `other`, `logout`, `ended`,
  `process exited` and any other value stay crashes with the back-off, so a real crash still
  restarts. The callers of the kit's `end` with the default reason are only the RL-45 crash tests
  that AC-3 names (`aide-session.test.ts:73`, `475-582`; `aide-digest.test.ts:1079`, `1102`); the
  other `prompt_input_exit` hooks in the tests end a terminal aide (`aide-daemon.test.ts:200`,
  `1026`; `aide-digest.test.ts:971`). `aide-pin-kit.ts:263` sends no reason, so its end stays a
  crash. Correct.
- Request item 2, Part B: `pickTarget` (`upgrade.ts:725-746`), `hubGate` (750-770), `decideUpdate`
  (`core/update.ts:131-137`), the `held` message (606), the offline restart path (597-603). No
  daemon gate exists (`update-check.ts` has no install, spawn or exec; no auto-update in `src`).
  The fallback hub version is the daemon's `hubVersion` of a `held` answer, which is older than the
  daemon's `latest`, which a fresh `latest` does not go below in normal use. So the fallback holds,
  and the gate cannot pass against an older hub. Offline (`checkRelease` fails) gives the daemon's
  `held` answer, as today. Correct.
- Request item 3, Part C: `onSync`, `handle`, `move`, `forget` (`aide-pin.ts`), `doFlush`
  (`hub-link.ts:395-447`: the only `POST /v1/sync` in `src/daemon`, at line 422, one flush at a time
  by `current` and `again`), `rpc` (no retry: an aborted or refused request gives no reply, so a
  counted request with no reply is harmless). A reply to a request with `seq > fence` was sent after
  the answer, so the hub read it after the claim's commit. The rule uses no hub clock, so the
  clock-skew case of review r1 M1 is acted on one sync later at most. The RL-48 rule (a pin
  elsewhere ends the aide) keeps a bound. Correct; see N2.
- Request item 4, Part D: `status` (`aide-supervisor.ts:1160-1222`), `checkLaunches`
  (`daemon.ts:2561-2567`), the wiring (715-742), `DEFAULT_INTERVALS` (409), `stateSub`
  (`aide-commands.ts:325-342`), the tests at `aide-session.test.ts:868` and `1981-1986`. The
  REQ-TS-7 line stays. Correct.
- Request item 5, Part E: `aideWindowArgv`, `AIDE_ENV_UNSET` (`claude/aide.ts:16`, `44-53`),
  `startOnce` (389-394). The code fix is justified (paths only, the same user, no change of the
  program or its loaded code; the `*_PROXY` names are kept out because a URL can hold a password).
  `env` takes each `NAME=VALUE` word as an assignment, and the name is fixed, so a value cannot
  become an option or the command. The kit runs the daemon in the test process (`world.ts:417`), so
  AC-9 can set `process.env`. Correct.
- Request item 6, Part F: `handleOffer` (`runs.ts:503-560`), `chooseCheckout` (`repos.ts:249-263`),
  `staleVerdict` (375-385), the proposal check (`aide-proposals.ts:429-435`), the MM-3 launch
  (`daemon.ts:1712-1720`), `Daemon.chooseCheckout` (812-820). Logging only; the chooser and the
  staleness check still run at each call. Correct.
- Request item 7, Part G: `createLaunch` (launch id is `--session-id`), the harness (lines 87-94,
  135-162, 228-262, 425-470), the views. The tool names of the aide are `mcp__mesh__aide_*`
  (`claude/aide.ts:114`), so the warm-up test of item 4 and AC-13 are right. The e2e file is not run
  with the model; the typecheck covers it. Correct.
- Request item 8, Part H: `groupOf` (`render.ts:23-25`), `selected` (`tui.ts:254`), the only two
  writes of `selected` (405, 475), `aideSession` (337), the two Enter paths (881-886, 1255-1260).
  Correct; see N1.
- Rollout: each part names its side. Part B (item 2) is CLI only and acts from the first
  `mesh upgrade` that a 0.1.74 CLI runs. Part C (item 3) is daemon only and needs no hub change.
  Rolling back needs no step (no store or file change). Agreed.
- Release: 0.1.74, with the reason given in "Status". The guide line numbers of "Docs to change"
  match `docs/guide/aide.md` at the merge base (139-143, 149-154, 186-189, 499).

## Findings

### Major

None.

### Minor

- **N1 - Part H item 2: the value of `onAide` after a first-row default onto a row of another
  group is not stated.** Item 2 sets `onAide` true when the first-row default (line 405) puts the
  cursor on an `AIDE` row, and false only after a cursor move. When `onAide` is true and the
  selected row goes away (for example the retention drops the old `ENDED` aide row), the default
  puts the cursor on the first row of another group, and `onAide` stays true. The next draw with a
  live aide then moves the cursor to the `AIDE` row, which the person did not choose. The effect is
  small (the person did not choose the first row either). Say that the first-row default sets
  `onAide` to whether that row is in the `AIDE` group.
- **N2 - Part C: a claim whose answer comes after the wait (3 s) keeps the race.** When the claim
  times out, `claim()` sets the cache to `local` (`aide-pin.ts:117-120`) and the start goes on.
  A stale reply that names the old holder in that time is acted on, because the cache is not
  `here` (contract item 4), so it can still stop that start. This keeps RL-48 AC-4, which is
  right, but the case is not named. Add one sentence to "The bound": the rule covers a claim that
  is answered within the wait; with a late answer the RL-48 behaviour stays (a stale reply can end
  the start, and the next ask starts it again).

## Verdict

APPROVED. 0 majors, 2 minors. Every finding of review r3 is fixed. Each of the eight parts fixes
its finding. The code facts that I checked are correct. Each AC can be tested without the model
(AC-18 is a manual run with the owner's approval in a scratch daemon and a private tmux server).
A real crash still restarts with the back-off. The upgrade gate cannot pass against an older hub.
No safety rule of RL-44, RL-45 or RL-48 is weaker: the window still drops the step variables, the
allow-list holds paths only, and a pin elsewhere still ends the aide within one sync after the
race. The implementer can fix N1 and N2 in the spec with the code, and record them in
"Deviations".
