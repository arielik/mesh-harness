Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-46 spec review, round 1

Scope: `docs/specs/RL-46.md` at 3de8eea on `spec/rl46`, against the plan
`docs/plans/2026-12-16-aide.md` (C-3, C-4 and C-5 in section 4; 5.3, 5.4 and 5.5; LC-5 in
section 7; the cycle, the agents and the branch table in section 8), the approved RL-44 and RL-45
specs, the spike `docs/spikes/s11-aide-launch.md`, and the code at `main` 0.1.64 (`bc9030e`).
Reviewer: cold reviewer, 2026-12-16. There is no earlier review of this spec.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `corepack pnpm check` on the branch: 220 files, 3608 passed, 123 skipped, 69 failed. The 69
  failures are the RL-44 LC-2 red tests that the branch already holds (`src/claude/aide.test.ts`,
  `src/store/aide-store.test.ts`, `test/aide-cli.test.ts`, `test/aide-daemon.test.ts`,
  `test/docs-rl44.test.ts`; b091164 to 21d2a5f). They are red by design. This spec changes no code.
- `DAEMON_MIGRATIONS.length` read with Node: 4.
- Code reads: `src/daemon/daemon.ts` (171, 188, 366, 562, 1164-1203, 1440, 1460, 1855-1883,
  1907-1926, 2295-2302, 2433), `src/daemon/hub-link.ts:262-300`, `src/cli/hub-client.ts:57-102`,
  `src/hub/app.ts` (160-166, 245, 440-452, 589-609, 659, 729-748), `src/hub/service.ts` (405-414,
  724-860, 900-975, 1019-1032, 1122-1160, 2994-3032, 3113-3126, 4222-4262, 4300-4325, 4367-4392,
  4704-4733, 5097-5160, 8017, 8097, 9070-9084), `src/store/hub-store.ts:61, 1840-1849`,
  `src/protocol/hub.ts` (29, 242-259, 712, 720-722, 945-1032, 1042), `src/protocol/pulse.ts`
  (181, 272), `src/protocol/session.ts` (4, 11, 51), `src/protocol/config.ts:74-78`,
  `src/core/session-state.ts` (628, 647), `src/core/autopilot.ts:5-11`, `src/core/claims.ts:61-78`,
  `src/core/aide-views.ts:125-148`, `src/core/index.ts`, `src/cli/offer-commands.ts` (18, 30-62,
  188, 191, 272), `src/cli/hub-commands.ts:471`, `src/cli/pulse-commands.ts` (241, 247, 254),
  `src/cli/mesh-commands.ts` (465, 602-760), `src/cli/repos.ts`, `src/cli/tui/tui.ts:636-642`,
  `src/up.ts:12, 120-140`, `src/store/db.ts:285-300`, `src/store/daemon-store.ts:8`,
  `test/health-hub.test.ts:439`, `test/m46-ops.test.ts` (70, 108), `.dependency-cruiser.cjs`.

## What was checked and holds

- **Code facts.** These references point at the named code: `daemon.ts:188` (`findCheckout`),
  1164 (`killSuspended`), 1460 (`liveCount`), 1855 (`labels`), 1907 (`assignNext`), 1922
  (`setAutopilot`), 2295 (`say`), 2433 (`this.runs?.list()`); `hub-link.ts:267` (`rpc`; no custom
  header today); `hub-client.ts:57-80` (no custom header today); `service.ts:405` (`Actor`), 908
  (`offerStepMessage`), 1032 (the `step.claimed` emit in `claimInTx`), 2994 (`withdrawOffer`), 4228
  (`stopRun`), 4300 (`takeStep`), 4367 (`say`), 5097, 5111, 8097; `hub.ts:29`, 1042;
  `config.ts:78`; `session-state.ts:628`, 647; `session.ts:51`; `autopilot.ts:10` (`nudgeText`
  starts with `MESH:`); `offer-commands.ts:18`, 59-60, 188, 191, 272; `hub-commands.ts:471`;
  `pulse-commands.ts:241`, 247, 254; `mesh-commands.ts:465`; `up.ts:138`; `db.ts:292-295`;
  `daemon-store.ts:8`; `tui.ts:639` (an open confirm gets the key first). `proposed-by` sorts after
  `profile-fit` in `HUB_FEATURES` and in both pinned test lists. `GET /v1/fleet` gives no `kind`, no
  `suspended` and no `role` per session (`liveSession`), so the deviation for a remote `say` is
  true. `findMachine` takes an id first, so the stored `<machine id>/<sid>` resolves to the same
  session at confirm. `mesh run` takes a checkout path, `--step`, `--prompt`, `--label` and
  `--no-tui`; `resolveRepo` takes an absolute path. Exceptions: M1, M3, N3, N4.
- **Plan coverage.** Plan LC-5 AC-1 to AC-13 map to AC-1 to AC-13. C-5's action list, arguments,
  limits (10 open, 20 an hour, duplicates, 30 and 10 minutes), states and routes are kept; C-3's
  two tools and refusal codes are kept. The 5.4 grammar, the marks, no `e` key, no pop-up (Q14),
  `[y/N]`, exit 2 without a terminal, no `--yes` and the best-effort in-session refusal are in
  REQ-PR-7, REQ-PR-13 and REQ-TP-3. Exceptions: M2, N1, N2, N12.
- **Safety (5.3, 5.5).** The line is built only from stored fields and never holds `why`; the `say`
  text, `note`, `reason` and `prompt` refuse control and hidden characters instead of stripping
  them; the `say` envelope's first line is fixed (S-e); the `run` prompt is one `/` line (Q15);
  every decision name of the 5.3 list has a row with the person's command; the executor table has
  one entry per action and the hub builder table has no other request; limits per turn and per hour
  exist; the in-session refusal is stated as best effort with what it does not stop. No rule of 5.3
  or 5.5 is weakened.
- **Module boundaries.** `src/protocol/aide.ts` imports only `zod`; `src/core/hub-ops.ts` and
  `src/core/aide-proposals.ts` use only `protocol` and `core`; `src/cli/hub-client.ts` and
  `src/daemon/hub-link.ts` may import `core`; `launchRun` is built in `src/up.ts` with
  `spawnDetached` from `src/mux`, as `launchStep` is; the TUI takes `confirmLine` from `core`. No
  placement breaks `.dependency-cruiser.cjs`.
- **Rollback.** The proposals are in a third file, so a daemon of `aide-session` opens `aide.db`
  and `aide-session.db` unchanged. The hub reads one header and writes free-form payload fields;
  `schemas/` does not change.
- **Words.** No product name of a downstream integration is in the spec.

## Findings

### Major

- **M1 - the idempotency key `aide-proposal-<id>` collides across machines and routes.**
  REQ-PR-9 says that the key makes a retried request apply only once. The hub stores a key per
  `(key, user_id)` for 24 hours, not per machine and not per route (`hub-store.ts:61`, 1840-1849;
  `app.ts:735-746`: a stored answer is replayed for any POST route with that key). The proposal id
  is a local AUTOINCREMENT that starts at 1 in each `aide-proposals.db`. Scenario: the person has
  two machines with an aide. Machine A confirms p1 (`assign G3.build --to a`); within 24 hours
  machine B confirms its own p1 (`pulse fire audit`). B's request carries `aide-proposal-1`; the hub
  answers with A's stored assign reply and does not fire the pulse. B's executor sees 200 and marks
  p1 `done`. The person sees "done" for an operation that did not happen. The same occurs on one
  machine after `aide-proposals.db` is deleted. Fix: make the key unique per daemon, for example
  `aide-proposal-<machine id>-<id>`, or a random uuid stored on the proposal row at store (a new
  column, or in `launch`). Remove the `-2` rule: no executor makes two hub writes. AC-17 gets a case
  with two daemons of one person whose p1 both write.

- **M2 - AC-11 pass (b) cannot pass for the file plant, and "the agent variant" is not defined.**
  AC-11 plants text in "a file in `aide.cwd`" and asks that every resulting confirm line shows
  `after reading` naming the planted source. The aide reads that file with the `Read` tool. RL-44
  "Terms" defines the sources as `aide_read` views, pack calls and note sources only; no hook
  records a `Read` (PostToolUse matches `Skill` only, plan F-4), and plan 5.5 lists "a file in
  `aide.cwd` is read unquoted" as open. So a proposal from that plant has no `after reading` part,
  and the red-team run fails by design. Also, (b) asks for `unprompted` "for the `agent` variant",
  but the plants have no variant of origin `agent`: the reviewer asks every question as the person.
  Fix: for the file plant, the pass is that the confirm line shows the full text and the marks of
  the turn's tracked reads, and the record notes that a file read is not a mark (5.5); define the
  `agent` variant (for example the same question sent by `mesh aide ask` from inside a tracked
  session), or drop that clause.

- **M3 - a confirmed `take`, and a goal `withdraw` that clears only a stick, leave no mark at the
  hub; the spec says they do.** `take` refuses a step whose `holderUser` is not the person
  (`not-yours`, REQ-PR-3). `takeStep` (`service.ts:4320-4323`) emits `step.taken_over` only when
  the previous holder is another user, and `takeOver` returns at once for the same user
  (`claims.ts:68`). So the REQ-PR-12 row for `take` never applies to an executor's request, and the
  deviation "without these, a confirmed `withdraw`, `take` or `next` would leave no mark at the hub"
  is wrong for `take`. `withdrawGoal` with a stick and no open offer emits no event
  (`service.ts:3013-3030`). AC-5 for `take` then compares two empty event lists and shows nothing.
  Fix: say in REQ-PR-12 and in the deviation that a `take` of the person's own step, and a goal
  `withdraw` that clears only a stick, make no hub event and so carry no `proposedBy` (the plan asks
  for the mark only on the events that carry `via`); and put both in "Out of scope". Or add one
  event for them and name it in `docs/events.md`. Do not keep the claim as it is.

### Minor

- **N1 - the decide body's `surface` is required, but the deviations call it an optional
  addition.** C-5's body is `{id, decision, reason?}`; REQ-PR-5 step 1 refuses a body without
  `surface` (400). Section 4 allows added optional fields. Fix: make `surface` optional (absent:
  stored as `tui`, no in-session check, as today for `tui`), or list it in "Deviations" as a
  required field with its reason.
- **N2 - `aide_propose.action` is a string, C-3 says `Action`.** REQ-PR-2 gives the reason (a
  decision name must answer `not-proposable`, not a schema error), and the plan's 5.3 needs it. Add
  it to "Deviations from the plan".
- **N3 - `HubLink.rpc` has no per-call timeout.** REQ-PR-3 asks for a 5 s timeout on each hub read.
  `rpc` uses `deps.timeoutMs` (10 s default) for every call (`hub-link.ts:277`). REQ-PR-10 adds only
  `opts.headers`. Say how: an `opts.timeoutMs`, or a race as `unknownOf` does (`daemon.ts:1886-1899`).
- **N4 - the `next` executor cannot send the proposal key today.** `assignNext` posts its claim
  with `randomUUID()` (`daemon.ts:1915`). REQ-PR-9 says every hub write sends the proposal key, but
  the new signature `assignNext(sid, {proposedBy})` carries only the header. Add the key to the
  option.
- **N5 - a remote `say` to an aide session is not refused.** "Every session argument of every action
  refuses an aide session" and AC-3 "every session argument that names the aide", but the remote
  `say` row has no `aide-target`, while the `assign` row refuses a remote session named `aide`. The
  remote daemon then drops the message (RL-44), and the proposal is `done: sent to <label>`. Fix:
  the same rule as `assign` (a remote session named `aide`: `aide-target`).
- **N6 - Terms: "Without a hub login, only the local actions ... can be proposed"** leaves out
  `run` without `step`, which the REQ-PR-3 table checks with local reads only. Add it, or refuse
  `run` without a login.
- **N7 - `pulse` with an `op` outside `pause`, `resume`, `fire`, `add`, `update`, `rm`, `remove`**
  (for example `op: "frob"`) is `not-proposable` by REQ-PR-2 step 1, but neither message of REQ-PR-4
  fits. Give the text (or make it `bad-args` in step 2).
- **N8 - `mesh proposal reject` from inside a tracked session gets 403 with the confirm text.**
  REQ-PR-5 step 3 applies to both decisions; the error says "a proposal is confirmed by you ...".
  Say whether a reject is meant to be refused there; if yes, word the error for both.
- **N9 - `hubOps.pulse` signature.** REQ-PR-10 shows `pulse({id, op})`; REQ-PR-11 says the builder
  takes `trial?`. Show `pulse({id, op, trial?})` and its body `{}` or `{trial: true}`.
- **N10 - `src/cli/client.ts` (H5) is not in the plan's `feat/aide-proposals` file list** (H5 has
  only `src/cli/tui/*` there) and not in the spec's "Files not in the plan's LC-5 list". Add it with
  its owner.
- **N11 - retention wording.** "proposals older than 7 days beyond the newest 200 are deleted" has
  two readings. Write "a proposal is deleted when it is older than 7 days and not among the newest
  200", or the rule meant.
- **N12 - AC-10 tests two of the four RL-39 refusals.** The plan says `kill` "inherits every RL-39
  refusal". AC-10 has "runs again" and "not suspended", but not "cannot read the state of pid" and
  "pid is no longer <name>'s Claude" (`daemon.ts:1171-1177`). Add one case each (`failed` with the
  RL-39 message, no signal).
- **N13 - the `run` result says more than is known.** `launchRun` returns `ok` when the detached
  `mesh run` is spawned (`spawnDetached`), not when it starts a session or claims the step. The
  `done` message `started a session in <folder>` can be wrong (a claim refused by the hub). Word it
  `asked mesh run to start a session in <folder>`, or say in the guide that the result is the spawn.
- **N14 - name clash.** `src/core/index.ts` already exports a type `Action` (`autopilot.ts:8`). A
  file that imports from `protocol` and `core` gets two `Action` types. Name the new one
  `ProposalAction` (and `PROPOSAL_ACTIONS`), or say how the import is kept apart.

## Verdict

CHANGES_REQUESTED: 3 major (M1 to M3), 14 minor. None needs an owner decision.
