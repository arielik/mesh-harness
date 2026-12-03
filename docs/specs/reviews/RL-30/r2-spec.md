# RL-30 spec review, round 2

Reviewer: cold reviewer (did not write the spec). Date: 2026-12-03.
Artefact: `docs/specs/RL-30.md` revision 2 (commit d4ab98c).
Request: mesh-ai `docs/prompts/2026-11-27-request-mesh-harness-effectiveness-agent-runs.md` (EA1 to EA5), row B-281.
Round 1: `reviews/RL-30/r1-spec.md` (B1 to B3, N1 to N8).

## Verdict

CHANGES REQUESTED. 1 blocking finding, 5 non-blocking.

Revision 2 resolves the three round 1 blockers:
- **B1 (share level `me`).** Resolved. Option (a): `me` counts as `steps` for keyless runs and skill invocations
  (Terminology, REQ-AGRUN-1, REQ-SKILL-5). Runs with no `sid` are covered. AC-01 and AC-11 now check `me` before and
  after the hub confirms it, a teammate, an admin and a service token. This matches hub-link.ts:351-352, where
  `me` counts as `steps` until the hub confirms it.
- **B2 (stale snapshot).** Resolved. "Due" is defined, and REQ-AGRUN-11 and REQ-AGRUN-12 keep a persisted `sent`
  flag. `cancelled` is used only for a run that is due. AC-18 covers the progress-then-done case, a restart and a
  keyed run. backfill (daemon.ts:747) merges `prev` over the scanned run, so `sent` survives a backfill.
- **B3 (timelines).** Resolved for the hub. REQ-EFFHUB-5 states the change per read, REQ-EFFHUB-2 lists the timeline
  change, and AC-19 tests it. `recentEvents` takes a seq window (hub-store.ts:1744-1748). The spec says the new
  filter runs in SQL before the 40 are taken, which is the right point.

Every N-finding from round 1 is addressed. I checked N1 (the docs tests), N2 (`docs/spikes/s10-skill-hooks.md`,
`contract.ts`), N3 (`expectedHookKinds`, the doctor line), N4 and N6 to N8. N5 is relaxed in AC-10.

Other checks:
- Coverage of the request is still complete. EA1 to EA5 and every "Done means" bullet map to an AC. The narrowing of
  EA1 is stated for the consumer (REQ-EFFHUB-6).
- The hub API stays additive. `SyncEvent` accepts `session.skill_used` (hub.ts:36). No route changes.
  `schemas/hub-event.json` keeps no type enum.
- No ids are invented. The REQ prefixes are unused elsewhere. The `MESH-OQ-EFF-*` ids exist in mesh-ai.
- `emit` (service.ts:607) and `sync` (:3969) are the only two `appendEvent` callers, so REQ-STRIAL-1 and
  REQ-STRIAL-2 together cover every event the hub writes.

## Blocking

**B1. Offline step records will pick up the new events. REQ-EFFHUB-5 protects only the hub's `stepFacts`.**
`HubLink.enqueue` copies every event that has a `step` into the daemon's local `event_log`
(hub-link.ts:224-225: "offline step records are computed from it"). It does this before it checks credentials.
`finishOffline` builds the step record from `stepFacts(step, host.local.events(stepId))` and writes it into the
repo's trail (tools.ts:745-757, daemon.ts:1296).

After REQ-AGRUN-9 and REQ-SKILL-5, every `agent.finished` and every `session.skill_used` of a step's session
carries `step`, so both land in `event_log`. This includes keyed runs, which never carried a `step` before.
`stepFacts` (trail.ts:59-61) then adds the subagent's or the skill's `payload.model` to the step's `models`, and
extends the session segment's `to` to the run's `finishedAt`. An offline record therefore differs from the one the
hub would write for the same step. That contradicts REQ-EFFHUB-5 ("a step's models and segments are those of
0.1.46"), but the interface contract puts the filter under §Service (src/hub/service.ts), and AC-19 tests only the
hub.

Fix (two parts):
- State REQ-EFFHUB-5's `stepFacts` rule on `stepFacts` itself in `src/core/trail.ts`, so the hub and the daemon
  share it. Move that bullet from §Service to a §Core line.
- Extend AC-19 with the offline path: a step finished while the hub is offline, after a keyed and a keyless
  `agent.finished` and a `session.skill_used` with `model: "haiku"` were enqueued for it. The offline record lists
  only the session's model and the same segments as without them.

Optionally, state whether these events belong in `event_log` at all.

## Non-blocking

**N1. A daemon with no hub credentials.** `enqueue` writes no outbox row when `credentials()` is undefined
(hub-link.ts:226). REQ-AGRUN-12 says `sent: true` is written "in the same store write as the outbox row". When
there is no row, it does not say whether the run is marked `sent`, which would drop it as 0.1.46 does, or left
unsent. If it is left unsent, the start sweep sends it after `mesh login` and a restart, but a login without a
restart does not send it. Say which one, and add a line to AC-03.

**N2. `inspect` ignores the matcher.** `inspect` compares only `meshHookGroup(t, kind).hooks` (installer.ts:121).
A mesh `PostToolUse` group whose `matcher` is missing or edited is reported as installed and not stale. Such a
group runs a `curl` on every tool call of every session. REQ-SKILL-2 should require `inspect` to report a mesh
`PostToolUse` group without `matcher: "Skill"` as stale, and AC-13 should check it.

**N3. The `agent_runs_since` window also drops keyed runs.** REQ-AGRUN-1 applies the window to keyed runs too.
Take a keyed run that finished while the 0.1.46 daemon was stopped just before the upgrade. 0.1.46's backfill would
have sent it, and the hub would have dropped any duplicate. 0.1.47 never sends it. The trade-off is reasonable,
because it avoids a one-time burst of every stored keyed run. State it in §Compatibility as deliberate, or apply
the window to keyless runs only.

**N4. Where the release note lives.** REQ-EFFHUB-6, §Docs and REQ-SKILL-1 rely on "the release note", but this repo
keeps no CHANGELOG. v0.1.46's note is the annotated tag and commit message. Name the artefact, for example "the
v0.1.47 annotated tag message and release commit body". This makes the coverage sentence and the spike result
checkable at release, and the mesh-ai consumer knows where to read the field names.

**N5. Hook versions below 2.1.322.** `expectedHookKinds` keeps `PostToolUse` (matcher `Skill`) for Claude Code
2.1.314 to 2.1.321, but the spike (S6) runs only from 2.1.322, because nothing lower is installed. Say in
REQ-SKILL-1 that S6 below 2.1.322 is untested, or raise the version floor for both new kinds.

## Checks run

- Read revision 2 in full, the round 1 review, and the request. Compared the review history row with each finding.
- Verified the new code facts F-16 to F-19 and the fix points against `src/daemon/daemon.ts` (captureSubagent,
  enrichAgent, saveAndRender, backfill), `src/daemon/hub-link.ts` (`syncedSessions`, `enqueue`, the `me`
  confirmation), `src/store/daemon-store.ts` (outbox, `agent_run`, `event_log`), `src/store/hub-store.ts`
  (`appendEvent`, `eventsFor`, `recentEvents`, `events`), `src/hub/service.ts` (`emit`, `sync`, `timeline`, `home`,
  `describe`, `HUB_FEATURES`), `src/core/trail.ts` (`stepFacts`), `src/core/agent-ledger.ts` (pending records read
  named fields only, so `sent`, `step` and `skills` do not leak into them), `src/claude/installer.ts`
  (`installInto`, `uninstallFrom`, `inspect`), `src/protocol/hooks.ts`.
- Listed every reader of step-scoped events in the hub (`eventsFor`, `eventsOf`, `eventsBetween`). Apart from
  `timeline` and `stepFacts`, they filter by type (service.ts:3811, :5253, :5409, :6535, :6605). Then I searched the
  daemon for `stepFacts` callers and found the offline path (B1).
