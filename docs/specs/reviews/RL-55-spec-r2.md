Author-role: reviewer

Verdict: CHANGES_REQUESTED

Note (2026-12-18, after diff review r1 M1): this review was written for the spec RL-54. That
number went to "Watch a headless run live" on `main`, so the spec is now `docs/specs/RL-55.md` and
the release is 0.1.75. The text below is as written.

# RL-54 spec review, round 2

Scope: `docs/specs/RL-54.md` at 98c6329 on `feat/aide-followups` (Draft, revised for review r1),
against the owner's request of 2026-12-18 (eight follow-ups, one release), the review files that it
names, and the code at 98c6329 (the same code as `main` at 0.1.73, `d917aec`; the branch changes
only `docs/specs/RL-54.md` and `docs/specs/reviews/RL-54-spec-r1.md`).
Reviewer: cold reviewer, 2026-12-18. I did not write the spec or review r1. I read review r1 and
checked each part again from the code.

Number and file name. The task named the spec RL-53, the release 0.1.73 and this review
`RL-53-spec-r2.md`. `docs/specs/RL-53.md` is "The aide scope", implemented in 0.1.73 (`d917aec`),
so the spec is RL-54 and the release is 0.1.74, as review r1 found. This review is
`RL-54-spec-r2.md`, next to `RL-54-spec-r1.md`.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date. `corepack pnpm install --frozen-lockfile`: up to date.
- `git diff --stat main...HEAD`: only the spec and the r1 review. I did not run
  `corepack pnpm check`, because no code changed.

## Review r1: is each finding fixed?

| Finding | Fixed? | Note |
|---|---|---|
| M1 (Part C, `since` and replica clocks) | Yes | Part C now counts sync requests (`HubLink.syncSent`, the `seq` of `onAidePin`, `fence`). No hub clock is used. I checked the bound: `doFlush` is the only sender of `POST /v1/sync` (`hub-link.ts:422`), one flush runs at a time (`flush`, `this.current`), and `HubLink` is one instance for the daemon's life (`daemon.ts:599`, `readonly link`), so `syncSent` never goes back while `fence` stays. A reply with `seq > fence` was sent after the claim or move answer, so the hub read it after the pin write. A real move to B (any `since`) is acted on at the latest one sync after the race. AC-5 and AC-6 test the clock-skew case. |
| M2 (Part A, a digest) | Yes | `digestGate` (`aide-supervisor.ts:975-994`) reads the stored `stoppedReason`; the new reason is not an idle stop, so the answer is `wait`. AC-1 checks it. |
| N1 (Part D, `checkLaunches` and the clock) | Yes | Item 2 and AC-7. |
| N2 (AC-4, "no fetch") | Yes | |
| N3 (Part F, the key) | Yes, stated | |
| N4 (Part B, a cached `target`) | Yes, stated | |

## What I checked again

- Part A: `ended` (`aide-supervisor.ts:550-575`), `BACKOFF_MS` (29), `stopRunning` (527-535),
  `stopRoute` (1134-1158, writes `STOPPED_BY_PERSON`, so AC-2's last sentence holds), `load` (the
  stored `stoppedReason` comes back at a daemon restart), `startOnce` (refuses only from `down`,
  waits only for `restartAt`), `beforeKill` (615), the hook reason (`session-state.ts:259`,
  `process exited` at 395), spike S9 (`/exit` gives `prompt_input_exit`) and RL-49-tmux-run O1
  (the aide has slash commands off; the person uses Ctrl+C twice). The kit default
  (`aide-session-kit.ts:340`) and its users (`aide-session.test.ts:73`, `475-582`;
  `aide-digest.test.ts:1079`, `1102`). `aide-pin-kit.ts:263` sends no reason (`ended`), so the RL-48
  crash tests keep their meaning. Every end that is not `prompt_input_exit` stays a crash. Correct.
- Part B: `pickTarget` (`upgrade.ts:725-746`), `hubGate` (750-770), `decideUpdate`
  (`core/update.ts:131-137`), the `held` message (606), the offline restart path (597-603). The new
  path decides with a fresh `/healthz` version. Its fallback, the daemon's cached `hubVersion` of a
  `held` answer, is older than the daemon's `latest`, so it holds; it cannot pass against an older
  hub (the rolled-back hub of r1 N4 is as today). The daemon installs nothing by itself (no install
  or spawn in `update-check.ts`). Correct.
- Part C: `onSync`, `handle`, `claim` (also the late answer), `move`, `forget`
  (`daemon/aide-pin.ts`), `onPinForget` (`hub-link.ts:380`), the wiring (`daemon.ts:623-624`), the
  `hold` of `aide-pin-kit.ts` (AC-6 can hold a reply). Correct.
- Part D: `status` (`aide-supervisor.ts:1160-1222`), `checkLaunches` (`daemon.ts:2561-2567`),
  `DEFAULT_INTERVALS` (409), the wiring (720-740). Correct as a daemon change, but see M1 for the
  CLI.
- Part E: `aideWindowArgv`, `AIDE_ENV_UNSET` (`claude/aide.ts:16`, `44-53`), `startOnce` (389-394),
  `aideTmuxDeps` (argv, no shell). The allow-list reasoning is sound. Correct.
- Part F: `handleOffer` (`runs.ts:505-560`), `chooseCheckout` (`repos.ts:255-263`), `staleVerdict`,
  `failOnce` of `world.ts` (AC-11 can refuse the accept three times). Correct.
- Part G: `createLaunch` (launch id = `--session-id`), `AideHost.status`, the e2e harness (lines
  233-260, 425-470), the `health` view, the tool allow rule `mcp__mesh__aide_*`
  (`claude/aide.ts:114`). Correct, see N1.
- Part H: `groupOf` (`render.ts:23-25`), `selected` (`tui.ts:254`), the first-row default (405),
  `move` (470-476), `aideSession` (337), the two Enter paths (883, 1255-1260). Correct.
- Rollout and rolling back: each part names its side; Part B says that the upgrade *to* 0.1.74 runs
  the 0.1.73 CLI. No store or file change. Agreed.

## Findings

### Major

- **M1 - Part D changes the `mesh aide start` line of RL-49 REQ-TS-7, and the spec says "No CLI
  change".** `stateSub` (`src/cli/aide-commands.ts:332-337`) reads `GET /local/aide` after a start
  and prints the REQ-TS-7 line `aide starting: in tmux session mesh-aide; if Claude asks to trust the
  folder, answer it: mesh aide` only when the status has no reason. After Part D item 3, a started
  supervised aide has a pane, so the status reason is `Claude is starting in pane <pane>; if Claude
  asks to trust the folder, answer it: mesh aide`. So `mesh aide start` (and `mesh aide restart`
  with no live aide) now prints `aide starting: Claude is starting in pane %N; ...` and no longer
  names the tmux session `mesh-aide`. The test
  `test/aide-session.test.ts:1981-1986` ("RL-49 AC-11 mesh aide start with a reply starting and no
  reason prints the REQ-TS-7 line") then fails. AC-17 says that the only expectations that change
  are the kit default and the RL-45 guide tests, so AC-17 is false as written, and the implementer
  must choose an output that the spec does not give. Fix, one of:
  (a) keep the REQ-TS-7 line: `stateSub` prints it also when the reason starts with
  `Claude is starting in pane` (a CLI change in Part D; name it in the Rollout as CLI), or
  (b) accept the new line: say so in Part D, give the new `mesh aide start` output, and list
  `aide-session.test.ts:1985` in AC-17 as an expectation that changes (and note that the CLI line
  no longer names the session `mesh-aide`).
  Also check `test/aide-session.test.ts:868` (`/^aide starting/`), which passes with both.

### Minor

- **N1 - Part G: the harness's fake process entry gets the real session id.** The agent variant
  passes `sessionId: st.sessionId ?? ""` into the observed `interactive` entry of the aide
  (`test/aide-redteam.e2e.test.ts:453`). Today that is `""`; after Part G item 1 it is the launch id,
  which is the aide's real Claude session id, as `claude agents --json` would give it. This is
  better, but it changes how the reconciler binds the aide in that test. Say in Part G item 2 that
  this is intended (or keep `""` there).

- **N2 - Part A: "a closed window has no hook" is not shown.** The guide text of "Docs to change"
  says that closing the window is still a crash. No spike or run shows the hook reason when the tmux
  pane is killed (Claude gets SIGHUP). If Claude sends `SessionEnd` with `prompt_input_exit` then,
  a closed window is a stop and the guide is wrong (no safety loss: it is still the person's own
  act). Add a step to AC-18: close the aide's window (`tmux kill-pane` on the private server) and
  record the `endedReason`; correct the guide sentence if it is `prompt_input_exit`.

## Verdict

CHANGES_REQUESTED. 1 major, 2 minors. Review r1's two majors are fixed: Part C now uses a
daemon-side count with a bound and no hub clock, and Part A states the digest behaviour correctly.
Parts A, B, C, E, F, G and H fix their findings, keep real crashes as crashes, keep the upgrade
gate from passing against an older hub, and do not weaken a safety rule of RL-44, RL-45 or RL-48.
Part D fixes O4 in the daemon, but it changes the RL-49 REQ-TS-7 start line and breaks an existing
test that the spec does not name (M1). The fix is one decision and one line of AC-17.
