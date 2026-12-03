# RL-30 spec review, round 1

Reviewer: cold reviewer (did not write the spec). Date: 2026-12-03.
Artefact: `docs/specs/RL-30.md` revision 1 (commit 9ab5547).
Request: mesh-ai `docs/prompts/2026-11-27-request-mesh-harness-effectiveness-agent-runs.md` (EA1 to EA5), row B-281.

## Verdict

CHANGES REQUESTED. 3 blocking findings, 8 non-blocking.

The spec is well grounded: every F-row I checked matches the code (daemon.ts:703-727 and :676-682,
`agentEventId`, `SyncEvent` regex at hub.ts:33-40, `emit` at service.ts:607-610, `HOOK_KINDS` and
`HOOKS_VERSION` 2, the loose `HookInput`, share levels in hub-link.ts). The request is covered item by item
(EA1 to EA5 and every "Done means" bullet have an AC). The `session.skill_used` name that a 0.1.46 hub still accepts,
`PostToolUse` over `PreToolUse`, the hub setting `trial` on synced events, and the three feature names are sound
decisions. No invented ids: `MESH-OQ-EFF-5` and `-11` are in mesh-ai `OPEN-QUESTIONS.md`, and the REQ prefixes
`AGRUN`, `STRIAL`, `SKILL` and `EFFHUB` are not used by any other spec. The headings follow
`assets/sdd/templates/spec.md` and RL-29. The hub API stays additive; `schemas/hub-event.json` lists no type
or payload enum, so it does not change.

## Blocking

**B1. Share level `me` does not share with the team, and the spec relies on the opposite (REQ-AGRUN-1,
REQ-SKILL-5, "Decisions": keyless runs only from shared sessions).** The spec reasons: "Under `me` or `all` the
person already shares session metadata". install.md ("What the hub sees") says that under `me`, a session
without a step is seen by "only you (Mine page, `mesh machines`)", and admins see it "only as counts". Hub events
are not filtered by that rule:
- `home` builds `activity` from `store.recentEvents(40)`, and that list has no visibility filter
  (service.ts:4252-4255). Every teammate would see "Explore finished" and "used skill tldr" lines from a `me`
  session that has no step.
- `GET /v1/events` (service tokens and admins, F-14) would return those events in full, with `sid`, `repo`,
  `model` and the skill name. An admin would then see more than "counts", and the mesh-ai service would
  aggregate them into team measures.

Fix: choose one and state it as a requirement with an AC.
(a) A keyless run or skill invocation of a session without a step is sent only under `all`. Then `me` counts as
`steps` for this rule.
(b) Keep `me`, and add a hub rule that every read showing events (`home.activity`, `timeline`, `GET /v1/events`)
filters `agent.finished` and `session.skill_used` of a step-less session through `sessionVisible`. Also say
what a service token receives.
Either way, update the "Decisions" paragraph and the install.md paragraph it plans to add, and extend AC-01 and
AC-11 to cover the visibility of a `me` session to another user and to an admin.

**B2. `outcome`, `attempt`, `tool_calls` and `duration_ms` are read from a snapshot that may be stale
(REQ-AGRUN-1, -4 to -7).** `enrichAgent` runs right at `SubagentStop` (daemon.ts:676-682). Its first call
reaches `saveAndRender`, which enqueues `agent.finished` once (`agentEvents`) as soon as `finishedAt` is set.
`readAgentFiles` reads `workflows/<run>.json` at that moment (workflow.ts:84-108). The code already re-reads at
2 s and 15 s because "Claude Code may write the journal's result line just after the hook". If the
`workflow_agent` entry still says `progress` or `start` at the first read, REQ-AGRUN-6 maps it to `cancelled` for
a run that succeeded. REQ-AGRUN-2 then fixes the event id, so the later correct state can never replace the
event. `durationMs` and `toolCalls` have the same problem, and so do `skills` that arrive late (async hooks are
not ordered, which is why `X-Mesh-At` exists).

Fix: state when the event is enqueued relative to enrichment. For example, enqueue once the state is final
(`done` or `error`), or at the last re-read (15 s), or at backfill, whichever comes first. Map `start` or
`progress` to `cancelled` only at that last point. Add an AC: a run whose fixture state is `progress` at
`SubagentStop` and `done` at the 2 s re-read gives one event with `outcome: "ok"` and the final `duration_ms` and
`tool_calls`. Also check that a keyed run's 0.1.46 send time is either kept or changed on purpose (§Compatibility).

**B3. The new volume of events crowds the existing timelines, and REQ-EFFHUB-2 does not list this change.**
Synced events now carry a top-level `step` (REQ-AGRUN-9, REQ-SKILL-5). `timeline(goal)` reads
`eventsFor({goal})`, which matches `step LIKE 'G1.%'` (hub-store.ts:1704-1708), and keeps every type except
`session.turn*` and `message.delivered` (service.ts:3164). Every subagent run and every skill call of a step's
session will appear in the goal timeline. Today no `agent.finished` appears there, because it has no `step`.
Under `all`, the home `activity` (the 40 most recent events, service.ts:4252) is filled by these events: one
workflow programme alone produces dozens. A 0.1.46 dashboard sees this as lost activity, which contradicts the
statement "a 0.1.46 client keeps working".

Fix: state per read (`timeline`, `home.activity`) whether `session.skill_used` and `agent.finished` are shown,
filtered (as `session.turn*` is) or capped, and add the result to REQ-EFFHUB-2's list of visible changes and to an
AC. My recommendation: filter `session.skill_used` from both reads, and filter keyless `agent.finished` from
`activity`. The consumer reads `GET /v1/events`.

## Non-blocking

**N1. Docs tests the heading rename breaks.** "Upgrading to 0.1.46" becomes "Upgrading to 0.1.47". These tests
assert the old heading: `test/docs-rl11`, `-rl12`, `-rl13`, `-rl14`, `-rl15`, `-rl16`, `-rl17`, `-rl19` and
`-rl29` (`-rl20`, `-rl24` and `-rl25` use a regex). §Compatibility and AC-15 name only the `HOOK_KINDS`,
`HOOKS_VERSION`, `HUB_FEATURES` and trial-payload changes. List these tests, as RL-29 revision 4 did for its forced
test changes.

**N2. Where the spike lives.** This repo keeps Claude Code spikes in `docs/spikes/` (README table S1 to S9,
`s2-s3-hook-payloads.md`), and `spikes/contract.ts` (`pnpm test:claude`) "re-checks every Claude Code behaviour
mesh relies on". REQ-SKILL-1 and AC-14 put the result in `docs/analysis/<date>-skill-hooks-spike.md` and do not
extend `contract.ts`. Prefer `docs/spikes/s10-skill-hooks.md` (or the next free S-number) plus a README row, and
add the S1 to S4 checks to `contract.ts`, so a later Claude Code update that breaks the capture is detected.

**N3. REQ-SKILL-2 edge cases.**
- What `mesh setup` does when the Claude Code version cannot be detected (`claude` not on PATH,
  `claudeVersion` returns undefined).
- Below 2.1.322, the setup line still prints `Installed ${HOOK_KINDS.length} hooks`.
- What `mesh doctor` reports when Claude Code is upgraded past 2.1.322 after setup (it should then ask for
  `mesh setup`).
- `installInto(settings, t)` and `installSettingsFile` take no version today; the interface contract should
  name the new parameter.

**N4. A run with no mesh session.** REQ-AGRUN-1 says "its mesh session is a shared session". That is not
defined for a run whose Claude session mesh does not track (no `sid`, for example a backfilled run whose session
is gone, or `captureSubagent` finding no session). Say whether "shared" then follows the share level alone.

**N5. `model` on a skill event inside a subagent.** REQ-SKILL-5 takes the run's `model`, but that model comes
from enrichment at `SubagentStop` (workflow files) and is usually unknown at `PostToolUse` time. AC-10 expects
"the run's model as `model`". Either relax the AC to "when known", or take the model from the hook's payload if the
spike shows one is there.

**N6. Placeholder `AgentRun` rows (REQ-SKILL-6).** Name the defaults (`role: "agent"`, the `cwd` of the hook)
for a row created before `SubagentStart`. Say what happens to a row that never gets a `SubagentStop`: it is never
finished, so it is never sent and stays in `agent_run`.

**N7. The narrowed EA1.** The request's EA1 is a MUST for "every finished `AgentRun`". The spec narrows it to
shared sessions (and B1 may narrow it further). The read contract says so. Also require the release note to
state the narrowing in one sentence, so the B-282 consumer does not report a by-role measure as complete.

**N8. `source: command` ids.** REQ-SKILL-5 makes them random. If the spike shows that `UserPromptExpansion`
carries `prompt_id`, derive the id from the session id and `prompt_id` instead, as `tool_use_id` is used for
`source: tool`. A replayed hook call would then not double-count.

## Checks run

- Read RL-30 in full, the request, RL-29 (structure, compatibility precedent) and the spec template.
- Verified F-1 to F-14 against `src/daemon/daemon.ts`, `src/claude/workflow.ts`, `src/protocol/{hooks,workflow,hub}.ts`,
  `src/claude/installer.ts`, `src/cli/mesh-commands.ts`, `src/hub/service.ts`, `src/store/hub-store.ts`,
  `src/daemon/hub-link.ts`, `docs/events.md`, `docs/guide/{install,operations,overview}.md`.
- Searched the hub for consumers of `agent.finished` (only `describe`) and for reads that list events
  (`timeline`, `home.activity`, `GET /v1/events`). Found B1 and B3.
- Listed every `step.*` and `run.*` emit (all go through `emit` with `goal` and `step`). REQ-STRIAL-1 covers
  them, including `step.failed` (service.ts:3614).
- Checked the ids in mesh-ai `OPEN-QUESTIONS.md` and the REQ prefixes across `docs/`, `src/` and `test/`.
