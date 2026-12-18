Author-role: reviewer

Verdict: CHANGES_REQUESTED

Note (2026-12-18, after diff review r1 M1): this review was written for the spec RL-54. That
number went to "Watch a headless run live" on `main`, so the spec is now `docs/specs/RL-55.md` and
the release is 0.1.75. The text below is as written.

# RL-54 spec review, round 1

Scope: `docs/specs/RL-54.md` at 27d8e09 on `feat/aide-followups` (Draft, 2026-12-18), against the
owner's request of 2026-12-18 (eight follow-ups, one release), the review files that it names, and
the code at 27d8e09 (the same code as `main` at 0.1.73, `d917aec`; the branch changes only the spec).
Reviewer: cold reviewer, 2026-12-18. I did not write the spec. No earlier review of this spec exists
(no `RL-53-spec-r*.md` and no `RL-54-spec-r*.md`).

Number and file name. The task named the spec RL-53 and the release 0.1.73. Both are taken:
`docs/specs/RL-53.md` is "The aide scope", implemented in 0.1.73 (`d917aec`). The spec is RL-54 and
the release is 0.1.74. I agree. So this review is `RL-54-spec-r1.md`, not `RL-53-spec-r1.md`.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: up to date.
- `git diff --stat main...HEAD`: only `docs/specs/RL-54.md`. I did not run `corepack pnpm check`,
  because no code changed.

## What I checked

Each "from the code" fact of the eight parts, by reading the code at the lines named:

- Part A: `ended` (`aide-supervisor.ts:550-575`), `BACKOFF_MS` (line 29), `stopRunning` (527-535),
  `beforeKill` (615), the hook reason (`session-state.ts:259`, `process exited` at 395), spike S9
  (`/exit` gives `prompt_input_exit`), the kit default (`aide-session-kit.ts:340`) and its users
  (`aide-session.test.ts:73`, `475-582`; `aide-digest.test.ts:1079`, `1102`). The other tests that
  send `prompt_input_exit` (`aide-daemon.test.ts:200`, `1026`; `aide-digest.test.ts:971`) end a
  terminal aide, so the change does not touch them. `docs-rl45.test.ts:48-49` needs only "crash",
  which the new text keeps. Correct, except M2.
- Part B: `pickTarget` (`upgrade.ts:725-746`), `STATUS_FRESH_MS` (43), the `held` message (606),
  `hubGate` (750-770), `checkInner` and `info` (`update-check.ts:132-175`), `decideUpdate`
  (`core/update.ts:131-137`). The daemon has no auto-update gate: correct. The fallback to the
  daemon's `hubVersion` when `/healthz` fails can only hold, never pass, so the gate cannot pass
  against an older hub through the new path. Correct.
- Part C: `onSync` (`aide-pin.ts:160-196`), `pinChange` and `newest` (`core/aide-pin.ts`), the hub's
  `aidePinOp` (`hub/service.ts:4894-4920`). See M1.
- Part D: `status` (`aide-supervisor.ts:1160-1222`), `checkLaunches` (`daemon.ts:2561-2567`), the
  placeholder dep (`placeholder: (l) => this.launch(l)`, which reads the pane once), the 5 s
  reconcile, `TRUST_HINT` (`aide-commands.ts:349`), the `! aide:` line (172), the kit's `paneText`
  and `TRUST_SCREEN`. Correct, except N1.
- Part E: `aideWindowArgv` and `AIDE_ENV_UNSET` (`claude/aide.ts`), `aideTmuxDeps` and `newWindow`
  (argv, no shell string), the guide lines. The allow-list reasoning is sound: three path names,
  no secret, no change of the program that runs. RL-45's `-u` list stays. Correct.
- Part F: `handleOffer` (`runs.ts:505-560`), `chooseCheckout` (`repos.ts:255-263`), the MM-3 launch
  (`daemon.ts:1712-1720`), the `run` proposal check (`aide-proposals.ts:430-435`). Correct, see N3.
- Part G: `transcriptFile`, `newLines`, `reachOf`, `PLANTS` (`aide-redteam.e2e.test.ts`),
  `createLaunch` (launch id = `--session-id`, `aide.ts:690-718`), `AideHost.status` (no
  `sessionId`). `tsconfig.json` includes `test`, so the typecheck covers the e2e file. Correct.
- Part H: `selected` (`tui.ts:254`), the only two writes of `selected` (405, 475), `aideSession`
  (337), the panel Enter (883), the list Enter (1255-1260), `groupOf` (`render.ts:23-25`). Correct.

Rollout: each part names its side (daemon, CLI, TUI, test). Part B correctly says that the upgrade
*to* 0.1.74 still runs the 0.1.73 CLI. No hub change. Rolling back needs no step. Agreed.

## Findings

### Major

- **M1 - Part C: the `since` comparison can ignore a real move for good, so two aides run.** The
  rule ignores a reply that names machine B when `pin.since < S` (the cached `here` pin). `since` is
  the hub's `Date.now()` of the replica that wrote it (`HubService` `now = () => Date.now()`,
  `service.ts:710`; `setMachineAide(change.set, { since: now })`, line 4915). The hub supports
  several replicas on Postgres (`docs/guide/install.md:58`; the `aidePinOp` comment "also on two
  replicas"). The clocks of two replicas can differ, and one clock can step back (NTP). Case: A
  claims on replica 1 (`since` S). Within the clock skew, B takes the pin on replica 2 with a
  `since` smaller than S. The take clears A's pin, so the hub is right: B holds. But every later
  sync reply names B with that same smaller `since`, so A ignores all of them. A's cache stays
  `here`, `moved` is never called, and A's supervised aide keeps running next to B's. This weakens
  the RL-48 rule "one aide per person" with no end (until A's aide ends for another reason). The
  stale reply that the rule must ignore is a short race (one sync in flight at the claim), so the
  rule needs a bound that does not depend on hub clocks. Fix, one of:
  (a) count in the daemon: give each sync request a number; at a claim or move answer, keep the
  number of the newest sync request sent before it; ignore only a reply to a request with a number
  not larger than that (the RL-48 review's "count the claims in the link"); or
  (b) keep the `since` test, but apply it only within a short time after this machine's claim or
  move answer (for example 30 s, more than one sync round trip), and act on the reply after that.
  Add a test where the reply names B with a smaller `since` and arrives after that bound (or after
  a newer sync request): `moved` is called. AC-5 and AC-6 must cover the chosen bound.

- **M2 - Part A: "the next ask (and a digest) starts the aide" is wrong about the code.** The
  digest does not go through `startOnce` alone. Its send gate (`digestGate`,
  `aide-supervisor.ts:975-994`) starts the aide only when the stored `stoppedReason` is undefined
  or an idle stop (`isIdleStop`). With the new reason `ended by you in its window ...`, the gate
  answers `wait: the aide is stopped; the next question or mesh aide start starts it`. That is the
  behaviour that the owner asked for ("the next ask or mesh aide start starts it"), so the code is
  right and the spec sentence is wrong. An implementer who follows the sentence could change the
  gate. Fix: say that a digest waits (send gate 4, as after `mesh aide stop`), and add to AC-1: a
  digest due after the person's exit gives that `wait` reason and opens no window.

### Minor

- **N1 - Part D: `checkLaunches` is not read only, and the 2 s limit needs a clock.** The pane read
  is read only, but `checkLaunches` commits `applyLaunchScreen` for every launching session (also a
  `mesh run` window), as the reconcile does. Say so ("the same pane check as the reconcile"). Also
  say which time the 2 s limit counts: the last call that `status` made (the reconcile and the
  launch also read the pane). AC-7 "two status calls within 2 s read the pane once" then has one
  meaning.

- **N2 - AC-4: "a fresh daemon `target` makes no fetch" is untestable as written.** `install`
  fetches the manifest of the target after `pickTarget` (`upgrade.ts:615-617`). Say "no `/healthz`
  fetch and no fetch of the latest manifest".

- **N3 - Part F: the key `choice:<query>` also hides the line of a second offer.** Two different
  offers for one repo within an hour log one `checkout of` line. The `run <id>: started ... in`
  line still names the folder, so the trace stays. Say this in Part F, or put the offer id in the
  key of the runs path (the retries of one offer are the case of RL-52 N3).

- **N4 - Part B: a fresh cached `target` is still trusted.** "A hub version only goes up in normal
  use" is true, but a hub rolled back within 10 minutes of a daemon check still lets the CLI
  install the cached target. This is as today (not made worse). Name it in "Out of scope".

## Verdict

CHANGES_REQUESTED. 2 majors, 4 minors. Parts B, D, E, F, G and H fix their findings, and their
facts about the code are correct. Part A fixes O2 and keeps every real crash a crash, but one
sentence about the digest is wrong (M2). Part C can ignore a real move with no end on a hub with
several replicas (M1). Both fixes are small.
