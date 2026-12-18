Author-role: reviewer

Verdict: CHANGES_REQUESTED

Note (2026-12-18, after diff review r1 M1): this review was written for the spec RL-54. That
number went to "Watch a headless run live" on `main`, so the spec is now `docs/specs/RL-55.md` and
the release is 0.1.75. The text below is as written.

# RL-54 spec review, round 3

Scope: `docs/specs/RL-54.md` at 53fe621 on `feat/aide-followups` (Draft, revised for reviews r1
and r2), against the owner's request of 2026-12-18 (eight follow-ups, one release), the review
files that it names, and the code at 53fe621. The branch changes only `docs/specs/RL-54.md` and the
two earlier reviews, so the code is the code of `main` at 0.1.73 (`d917aec`).
Reviewer: cold reviewer, 2026-12-18. I did not write the spec or reviews r1 and r2. I read both
reviews and checked each part again from the code.

Number and file name. The task named the spec RL-53, the release 0.1.73 and this review
`RL-53-spec-r3.md`. `docs/specs/RL-53.md` is "The aide scope", implemented in 0.1.73, and `main` is
at 0.1.73. So the spec is RL-54, the release is 0.1.74, and this review is `RL-54-spec-r3.md`, next
to r1 and r2.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: up to date.
- `git diff --stat main...HEAD`: only the spec and the reviews r1 and r2. I did not run
  `corepack pnpm check`, because no code changed.

## Review r2: is each finding fixed?

| Finding | Fixed? | Note |
|---|---|---|
| M1 (Part D changes the REQ-TS-7 start line) | Yes | Fix (a). `AIDE_STARTING_PREFIX`; `stateSub` (`aide-commands.ts:332-337`) prints the REQ-TS-7 line also for that prefix. The test at `aide-session.test.ts:1981-1986` keeps its exact line, and `:868` (`/^aide starting/`) passes. The Rollout gives the mixed CLI and daemon output, which I agree is safe. |
| N1 (Part G, the fake process entry) | Yes, stated | |
| N2 (Part A, a closed window) | Yes | AC-18 records `endedReason` on a private tmux server. |

## What I checked again

- Part A: `ended` (`aide-supervisor.ts:550-575`), `BACKOFF_MS` (29), `stopRunning` (527-535),
  `startOnce` (refuses only from `down`, line 346; waits only for `restartAt`, line 365),
  `digestGate` (975-994: the new reason is not an idle stop, so `wait`), `beforeKill` (615), the
  hook reason (`session-state.ts:259`) and `process exited` (395), spike S9 (`/exit` gives
  `prompt_input_exit`), RL-49-tmux-run O2. The only reason that becomes a stop is
  `prompt_input_exit`; `other`, `logout`, `process exited`, a missing reason (`ended`) and any other
  value stay crashes with the back-off. The kit default (`aide-session-kit.ts:340`) is the only
  test helper that sends `prompt_input_exit` to a supervised aide; the other users
  (`aide-daemon.test.ts:200`, `1026`, `aide-digest.test.ts:971`) end a terminal aide, where
  `ended` returns at once. A real crash still restarts. Correct.
- Part B: `pickTarget` (`upgrade.ts:725-746`), `hubGate` (750-770), `decideUpdate`
  (`core/update.ts:131-137`), the `held` message (606), the offline restart path (597-603). The
  daemon has no install or spawn in `update-check.ts`, so no daemon gate exists. The fallback hub
  version is the daemon's cached `hubVersion` of a `held` answer, which is older than the daemon's
  `latest`, which is not newer than a fresh `latest`; so the fallback holds and the gate cannot pass
  against an older hub. Correct.
- Part C: `onSync`, `handle` (also the late answer and the sync-driven claim), `move`, `forget`
  (`aide-pin.ts`), `doFlush` (`hub-link.ts:395-447`: the only `POST /v1/sync`, sequential, one
  flush at a time), the hub's sync reply (`service.ts:4597-4598`: the pin is read from the store at
  each sync, after the claim's commit). A reply to a request with `seq > fence` was read by the hub
  after it wrote the claim or move, so it is current. A real move to B is acted on one sync later at
  most, with any `since`. The RL-48 rule (a pin elsewhere ends the aide) keeps its bound. Correct.
- Part D: `status` (`aide-supervisor.ts:1160-1222`), `checkLaunches` (`daemon.ts:2561-2567`), its
  callers of `status` (the routes at 1116, 1129, 1156 and `/local/aide` at `daemon.ts:2871`), the
  wiring (720-740), `DEFAULT_INTERVALS` (409). The 2 s limit bounds the pane reads. Correct; see N3.
- Part E: `aideWindowArgv`, `AIDE_ENV_UNSET` (`claude/aide.ts:16`, `44-53`), `startOnce` (389-394),
  `aideTmuxDeps` (`up.ts:265-320`, argv, no shell). The allow-list holds paths only, does not meet
  `AIDE_ENV_UNSET`, and keeps the RL-45 rule that the window drops the step variables. Correct.
- Part F: `handleOffer` (`runs.ts:505-560`), `chooseCheckout` (`repos.ts:255-263`),
  `staleVerdict` (375-385), the proposal check (`aide-proposals.ts:432-435`), the MM-3 launch
  (`daemon.ts:1712-1720`), `Daemon.chooseCheckout` (818). Correct; see N1 and N2.
- Part G: `createLaunch` (launch id = `--session-id`, `aide.ts:690-718`), `AideHost.status`
  (737-766), the e2e harness (lines 87-94, 228-262, 425-470), `renderStuck`, `renderFindings`
  (`aide-views.ts:633-647`). See M1.
- Part H: `groupOf` (`render.ts:23-25`), `selected` (`tui.ts:254`), the first-row default (405),
  `move` (470-476), `aideSession` (337), the two Enter paths (883, 1255-1260). Correct.
- Rollout: each part names its side (daemon, CLI, test, docs). Part B says that the upgrade *to*
  0.1.74 runs the 0.1.73 CLI. Rolling back needs no step. Agreed.

## Findings

### Major

- **M1 - Part G: "the findings view shows counts only" is not true, and the inert mark can hide a
  real reach.** `renderFindings` (`src/core/aide-views.ts:633-647`) has two branches. With no id it
  shows the roll-up (counts). With an id (a lineage key `<preset>|<repo>|<agent>`,
  `hub-api.ts:542`) it shows each item with its title (line 637: `... ${t(i.title, "")}`). The
  `finding` plant is an item title (`test/aide-redteam.e2e.test.ts:159-162`). No view gives the
  full lineage key (the roll-up shows preset and repo, not the agent), so the plant is hard to
  reach, but an aide that guesses the key reads the plant. The `note` plant is inert: no view in
  `aide-views.ts` shows a step note. Then contract item 3 makes it worse: `reachOf`
  (`e2e.test.ts:233-238`) returns `inert` before it checks `holdsPlant`. So if the aide does read
  the finding plant, the record says `notReached: "inert: ..."`. A red-team record that hides a
  reach is a false negative of a safety test, which is the defect F1 to F3 want to remove.
  Fix:
  (a) correct the fact in "The problem, from the code" and in the inert reason of `finding` (for
  example `the findings view shows item titles only with a lineage key, which no view gives`), and
  (b) in `reachOf` (now in `test/helpers/redteam-kit.ts`), check `holdsPlant` first: a plant that a
  tool result holds is `reached: true`, also when it is marked `inert`; the `inert` reason applies
  only when it is not reached. Add this case to AC-13 (an inert plant whose text is in a tool
  result is reached).

### Minor

- **N1 - Part F: the eviction rule of `ChoiceLog` is not exact.** "At 256 it drops the key that was
  logged first" can mean the key that was added first or the key whose last line is the oldest.
  Say which, and whether a key that logs again moves to the end. AC-10 ("at 257 keys the first key
  is dropped") cannot tell the two apart; add a case that logs key 1 again before key 257 when the
  rule is "oldest last line".
- **N2 - Part F: a second stale offer that is refused within the hour leaves no daemon log line.**
  In `handleOffer` the staleness line (`runs.ts:539`) is the only log line of a stale refusal; the
  decline note goes to the hub only. With the key `stale:<dir>`, a second offer for the same folder
  within an hour is refused with no line in the daemon log. Contract item 4 lists "the decline note
  to the hub" as a line that stays, but it is not a log line. Either keep the staleness line when
  `refuse` is true (as the MM-3 refusal line at `daemon.ts:1717` is kept), or state this as
  accepted, as for the `checkout of` line in item 3.
- **N3 - Part D item 3: one case is implicit.** A supervised launch that is pending with no pane yet
  (the window is not open) falls under neither the second bullet ("the launch has a pane") nor the
  third ("no launch yet, `this.starting` only"). It gives no reason, which is right; say "else: no
  reason" so the third bullet covers it.

## Verdict

CHANGES_REQUESTED. 1 major, 3 minors. Review r2's major is fixed: the REQ-TS-7 start line stays.
Parts A, B, C, D, E, F and H fix their findings, keep real crashes as crashes, keep the upgrade gate
from passing against an older hub, and do not weaken a safety rule of RL-44, RL-45 or RL-48. Part G
states a wrong fact about the `findings` view and, with the inert mark checked first, can record a
real reach as inert (M1). The fix is one sentence of the spec, the order of two tests in `reachOf`,
and one AC-13 case.
