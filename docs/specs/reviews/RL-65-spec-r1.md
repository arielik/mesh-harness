Author-role: reviewer
Verdict: CHANGES REQUESTED

# RL-65 spec review, round 1

Scope: `docs/specs/RL-65.md` at aae6e26 on `audit/b-runs-2026-12-21` (Draft, 2026-12-21), read cold against the
owner's decision D6 = `wider` (mesh-ai `reviews/owner/2026-12-21-framework-audit-programmes-decisions.md`), the
audit findings F2-5 and F2-6 with sections 2.5 and 2.6 (mesh-ai
`docs/audits/2026-12-20-framework-audit/02-performance-scale.md`), the row brief, and the code the spec cites
(`src/daemon/runs.ts`, `src/daemon/repos.ts`, `src/core/telemetry.ts`, `src/core/presets.ts`,
`src/hub/service.ts` `fireSlot`, `advanceSlot`, `attempt`, `firePulseTx`, `dueSlots`, `runningGoal`,
`holdForPause`, `src/protocol/pulse.ts`). Live data: `mesh pulse ls --json` of 2026-12-21 (28 pulses).

Id check: `docs/specs/RL-65.md` is absent on origin/main (after a fetch on 2026-12-21; no RL-59 to RL-69 spec
there). RL-65 stands.

The structure, the RFC 8174 boilerplate, the REQ/AC labels and the code references are sound; Part A and most of
Part B are well specified. Four findings block: two parts would not do what the owner decided on the live pulse
set, one requirement leaves the common usage-limit case unrecorded, and one requirement contradicts another.

## Findings

1. **BLOCKING — Part D: a preset `kind` cannot mark the finding-audit pulses.** The finding-audit pulse is defined
   by the pinned preset's top-level `kind: finding-audit`, and Rollout step 1 adds that line to
   `routine-audit.yaml` and `routine-audit-shadow.yaml`. Live, those presets are shared with pulses that are not
   finding audits: `routine-audit` also runs `harness-efficiency` (p-5, p-7, p-9), which the audit shows as the
   productive kind (10 accepted findings in the window), and `routine-audit-shadow` also runs
   `formal-models-ci` (p-12), a monitor that F2-6 says MUST keep running. With the rollout as written, those
   pulses would skip their slots too. The audit names finding audits by agent (`code-quality-audit`,
   `complexity-audit`, `dataplane-audit`), and one preset serves several agents. The Rollout list is also
   incomplete: the finding-audit pulses pin presets from vpc-node-agent, rust-ovs, frr-dplane-ovs,
   sdn-formal-models, vpc-gateway-agent, frr-dplane-vpp, vpp-sdn-geneve-plugin and gateway-builder, not only the
   three repos it names.
   Fix: mark the finding-audit pulse per pulse, not per preset. For example, a pulse field (`skipUndebriefed:
   true`, set with `mesh pulse update`) or a pulse param read before the preset kind. Then Rollout sets it on
   the 15 finding-audit pulses from mesh-ai under D5, with no producer-repo change. Update the Terminology,
   REQ-DS-1, REQ-DS-3, AC-17, AC-18 and the Protocol scope line to match.

2. **BLOCKING — Part C: `every` pulses are left out, but they cluster too.** REQ-PS-2 gives no offset to an
   `every` pulse. Live, p-22, p-24, p-26 and p-28 (`every 14d`, complexity audits) all have `nextAt`
   2026-12-26T01:00Z, and p-4, p-6 and p-10 all have 2027-01-02T01:00Z. Those are clusters of 4 and 3 on one minute,
   one machine and one login. That is the problem of Problem item 3, and F2-5 item 3 asks for "no more than 2 pulses
   on the same minute". D6 says "spread pulse slots", not only cron slots. The Problem section counts only the cron
   clusters, so it understates the case.
   Fix: put every scheduled pulse (cron and `every`) in the spread group of its base slot time. Keep the "next
   base slot at least 1 hour later" rule for both kinds. Name the `every` clusters in Problem item 3, and change
   REQ-PS-2, AC-14 and the scheduled-reviews doc line.

3. **BLOCKING — Part B: a slot that fires during a hold is recorded `no_machine`, not `usage_limit`.** All 28
   live pulses target the one machine `m-620d6b83`. While its hold is in force, REQ-UH-7 leaves it out of every
   pulse attempt. So a slot that fires during the hold is never tried. Its window (4 h) ends, and `advanceSlot`
   records `no_machine`, because its run step never carried `usageHold`. REQ-UH-9 gives the reason
   `usage_limit` only to a slot whose own run came back held, so the new reason misses the common case of a
   weekly limit that spans days. Also, the row brief says the hub "holds new headless runs while a usage limit is
   in force … and resumes them after it instead of failing them". For pulse slots the spec does neither past the
   window, and it does not say that this is intended.
   Fix: (a) a pending slot whose window ends while a usage hold left out at least one candidate it would otherwise
   have tried (or the run step carries `usageHold`) MUST be missed with `usage_limit`. To make this
   computable, record it on the slot (for example `limited: <machine>` when an attempt leaves out a held machine).
   Extend AC-11 with a slot that fires during the hold. (b) State in Part B, with the reason, that a pulse slot is
   not held past its window (the next slot runs after the reset, spread by Part C), or else hold it. Add it to Out
   of scope or to an OQ so the choice is explicit against the brief.

4. **BLOCKING — REQ-CU-5 contradicts REQ-CU-2 and AC-1.** REQ-CU-5 says the checkout update "MUST NOT change the
   working tree, the index, …". A `git merge --ff-only` that moves HEAD (REQ-CU-2, AC-1 "HEAD equals the
   remote's main") rewrites the working tree and the index to the new commit. As written, no build can meet both.
   Fix: say what MUST NOT change: "MUST NOT change a tracked file's local modification, an untracked file, the
   stash or a branch other than the checked-out branch, other than by the fast-forward of REQ-CU-2". Keep the
   list of commands it MUST NOT run.

5. **NON-BLOCKING — Part C: how `nextAt` is found when `now` falls between T and T + offset.** Today `nextAt` is
   `nextSlot(when, now)`, on fire, create, update and enable. If a spread pulse is updated or enabled at 06:02,
   with its shifted slot at 06:05, `nextSlot(when, now) + offset` gives next week, and this week's slot is lost.
   `dueSlots` also walks base times from `nextAt` with `nextSlot`, which REQ-PS-5 must change.
   Fix: define one pure function, `nextSpreadSlot(pulse, pulses, after)`: the earliest T + offset(T) greater than
   `after`, over base slots T greater than `after` − 55 min. Use it, and its due-slot twin, everywhere the hub
   now calls `nextSlot` for a pulse. Add one AC: an update at T + 2 min keeps the slot at T + 5 min.

6. **NON-BLOCKING — Part C: offsets can collide for a time.** When a pulse with a lower id joins a group (enabled
   again, or its schedule changed), it takes a rank that another pulse already has, and the other pulse's stored
   `nextAt` is not moved (by design). Two pulses then share a minute until the next recompute. Say this in the
   contract, so that a builder does not "fix" it by moving stored `nextAt`s.

7. **NON-BLOCKING — REQ-DS-4 and AC-19 test behaviour that does not change.** `pulseHealth` already counts every
   non-missed slot by `slots[s.state]++`, so a `skipped` slot of any reason is counted. Under GATE-1 test
   quality (no unchanged-behaviour test), drop REQ-DS-4 and AC-19, or fold the count into AC-17 as one assertion.

8. **NON-BLOCKING — Part B: a usage-limit result without `resetsAt`.** The definition of a usage-limit run needs
   a `rate_limit_info.resetsAt` number, so a `usage_limit_reached` result without one is not a usage-limit run.
   State that such a run fails as RL-58 and sets no hold, and add it to AC-7 or AC-6.

9. **NON-BLOCKING — Part D: the skip can last until `maxGoalAge`, and it differs from the audit's rule.** F2-6
   item 1 says to skip after 3 slots in a row with an undecided debrief or no accepted finding, and to raise one
   Needs-you entry. The spec skips after one open debrief and relies on `debrief_overdue`. D6's wording ("skip a
   finding-audit slot nobody debriefed") supports the simpler rule, but say so in Source or Out of scope. Also say
   how long the skip lasts. Under `overlap: skip` the previous goal is abandoned after `maxGoalAgeMs` (14 days
   live), so a slot then fires. Under `supersede` a waiting goal is never abandoned
   (`fireSlot`: `if (supersedes && waitingGoal) continue`), so the pulse skips until someone debriefs.

10. **NON-BLOCKING — Part A: ssh prompts.** `GIT_TERMINAL_PROMPT=0` does not stop an ssh passphrase or host-key
    prompt. The 30 s limit ends the wait, but every offer for that repo then waits 30 s (the reuse covers 60 s).
    Consider `GIT_SSH_COMMAND="ssh -o BatchMode=yes"` (when the user has not set one) so that a fetch that cannot
    authenticate fails at once.

## What passes

- Part A order (fetch, then step-2 conditions, then `--ff-only`), fail-soft logging, the single-flight with 60 s
  reuse, and `checkoutPick.update` are clear and testable. The reuse of the RL-52 ref order and of
  `remoteNameForCwd` matches `src/daemon/repos.ts`.
- Part B: the classification reuses the RL-58 turn rule of `runApiFailure`. The feature-gated fallback
  (REQ-UH-3), the 7-day cap, the later-`until` rule, the run-owner check (REQ-UH-10), and the reuse of the RL-24
  `held` pattern are sound. `machine.extra` exists and is rewritten under a row lock, so no migration is right.
- Part D sits in the right place in `fireSlot`: after retire and abandon, before the overlap policy, which today
  treats a goal that waits on its debrief as not running (`runningGoal`: "a goal parked on its owner … does not").
- Rolling back, the OpenAPI note and the ADR note (no new route, no new dependency) are correct.
