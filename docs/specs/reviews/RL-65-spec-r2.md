Author-role: reviewer

Verdict: APPROVED

# RL-65 spec review, round 2 (cap round)

Scope: `docs/specs/RL-65.md` at 9269d54 on `audit/b-runs-2026-12-21` (Draft, revised for review r1), read
against review r1 (`RL-65-spec-r1.md`), the builder's answer (`RL-65-spec-fix-r1.md`), the owner's D6 = `wider`
(mesh-ai `reviews/owner/2026-12-21-framework-audit-programmes-decisions.md`), and the code at 9269d54
(`src/hub/service.ts` `advanceSlot`, `attempt`; `src/core/schedule.ts` `nextSlot`; `src/protocol/pulse.ts`;
`src/hub/app.ts` pulse routes). Live data: `mesh pulse ls --json` of 2026-12-21 (28 pulses).
Reviewer: cold reviewer, 2026-12-21. I did not write the spec or the fix.

## Runs

- `git diff --stat origin/main..HEAD`: only `docs/specs/RL-65.md`, `docs/specs/progress/RL-65.md` and the two r1
  review files. No code changed, so I did not run the cheap check again; the fix file records it green on the
  fixed tree (lint 0, typecheck 0, test 305 files / 5109 tests passed, build 0).

## Review r1: is each finding fixed?

| Finding | Fixed? | Note |
|---|---|---|
| 1 BLOCKING (Part D mark per preset) | Yes | Per-pulse field `skipUndebriefed` (REQ-DS-0), set by `mesh pulse add\|update --skip-undebriefed on\|off` through the existing `POST /v1/pulses` and `POST /v1/pulses/:id/update` (`app.ts:398,451`). I checked the Rollout list against the live pulses: code-quality-audit p-1, p-3, p-8, p-21, p-23, p-25, p-27; complexity-audit p-4, p-6, p-10, p-22, p-24, p-26, p-28; dataplane-audit p-11 (15). harness-efficiency p-5, p-7, p-9 and formal-models-ci p-12 stay unmarked. AC-18 covers an unmarked pulse on the same preset. No producer repo change. |
| 2 BLOCKING (`every` pulses left out) | Yes | The spread group holds cron and `every` pulses alike; Problem item 3 names the live `every` clusters (p-22/24/26/28 at 2026-12-26T01:00Z, p-4/6/10 at 2027-01-02T01:00Z, as `mesh pulse ls` shows). The "no drift" rule (period from the anchor, `nextSlot` at `schedule.ts:185-189`) is stated and tested in AC-14. |
| 3 BLOCKING (slot during a hold is `no_machine`) | Yes | `PulseSlot.limited` is recorded when an attempt leaves out a held machine; a slot with `limited` or a held run step that no machine accepted is missed `usage_limit` (REQ-UH-9, AC-11 now has the fires-during-the-hold case). This fits the code: `advanceSlot` decides the miss reason only at window end (`service.ts:8257-8259`), and an attempt with no candidate waits, so the slot reaches the window end with `limited` set. Part B and Out of scope now say, with the reason, that a pulse slot is not held past its window, and that the brief's "resumes them after it" holds for non-pulse headless steps. |
| 4 BLOCKING (REQ-CU-5 vs REQ-CU-2) | Yes | Reworded as asked; no longer contradicts AC-1. |
| 5 (`nextAt` between T and T + offset) | Yes | `nextSpreadSlot` and its due-slot twin (REQ-PS-6, AC-19). The search back 55 min matches the maximum offset (11 × 5 min); with the 1-hour rule a slot cannot be produced twice or out of order. The hub's pulse `nextSlot` calls (`service.ts:5245, 5367, 5416, 8946, 8994`) are the ones REQ-PS-6 covers; `5195` is the create-time validity check and can stay on `nextSlot`. |
| 6 (temporary offset collision) | Yes | Stated as by design; a build MUST NOT move another pulse's `nextAt`. |
| 7 (unchanged-behaviour test) | Yes | REQ-DS-4 and the old AC-19 dropped; one assertion in AC-17. |
| 8 (usage limit without `resetsAt`) | Yes | Part B contract and AC-7. |
| 9 (skip duration, audit's 3-slot rule) | Yes | Part D says how long the skip lasts under `skip` and `supersede`; the 3-slot rule and Needs-you entry are in Out of scope with D6 as the reason. |
| 10 (ssh prompts) | Yes | `GIT_SSH_COMMAND="ssh -o BatchMode=yes"` unless `GIT_SSH_COMMAND` or `core.sshCommand` is set. |

## New findings (round 2, cap round)

1. **NON-BLOCKING — slot reason precedence.** `advanceSlot` picks `fleet_paused` first today. The spec does
   not say which of `fleet_paused` and `usage_limit` wins when both apply, nor that `limited` outranks a later
   `declined`/`timeout` try on another machine after the hold ends. Suggest the builder keeps `fleet_paused`
   first, then `usage_limit`, then the existing order, and says so in a code comment or the test name of AC-11.
2. **NON-BLOCKING — REQ ranges in headings.** Part C's heading says "REQ-PS-1 to REQ-PS-5" but REQ-PS-6 exists
   (and sits between REQ-PS-2 and REQ-PS-3); Part D's heading says "REQ-DS-1 to REQ-DS-3" but REQ-DS-0 exists.
   Fix the headings (and move REQ-PS-6 after REQ-PS-5) when the spec is next edited.
3. **NON-BLOCKING — AC-17 wording.** The clause "whose previous goal's debrief is `ready`, is a finding-audit
   pulse whose previous goal's debrief is `ready`" is doubled. Delete the repeat.
4. **NON-BLOCKING — create inside a spread window.** With `nextSpreadSlot`, a pulse created or enabled at T + 2
   min that ranks into a group with offset > 2 min fires this period at T + offset, where today it waits for the
   next base slot. That is consistent with REQ-PS-6 and harmless; the scheduled-reviews doc paragraph MAY say it.

No BLOCKING finding is open. The spec is ready for R2 under rule GATE-1.
