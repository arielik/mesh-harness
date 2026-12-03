# RL-30 spec review, round 3

Reviewer: cold reviewer (did not write the spec). Date: 2026-12-03.
Artefact: `docs/specs/RL-30.md` revision 3 (commit fb33205).
Request: mesh-ai `docs/prompts/2026-11-27-request-mesh-harness-effectiveness-agent-runs.md` (EA1 to EA5), row B-281.
Rounds 1 and 2: `reviews/RL-30/r1-spec.md`, `reviews/RL-30/r2-spec.md`. Round 3 of 3: every open finding is marked
BLOCKING or NON-BLOCKING.

## Verdict

APPROVED. 0 blocking findings, 3 non-blocking.

Revision 3 resolves the round 2 findings:
- **B1 (offline step records).** Resolved. The `stepFacts` rule now lives in `src/core/trail.ts` (§Core,
  REQ-EFFHUB-5), and `stepFacts` has exactly three callers: service.ts:3142, :3150, :3156 and tools.ts:755
  (`finishOffline`). One filter in `stepFacts` therefore covers the hub trail records, the goal rollup and the
  daemon's offline record. `stepFacts` takes `payload.model` from every event of the step and opens a segment for
  every event with a `sid` (trail.ts:44-62), so skipping the two types at the top keeps the 0.1.46 models and
  segments. AC-19 now tests the offline path with keyed and keyless runs and a skill event.
- **N1 (no credentials).** Resolved. REQ-AGRUN-12 and AC-03: the run is marked `sent` and dropped, which matches
  `enqueue` (hub-link.ts:222-227) and the 0.1.46 behaviour for every event.
- **N2 (`inspect` ignores the matcher).** Resolved. F-21 is accurate (installer.ts:111-124). REQ-SKILL-2 and AC-13
  require a stale report for a missing or wrong matcher. `installInto` first runs `uninstallFrom`, which removes the
  mesh handler from any group, so `mesh setup` does rewrite the group with `matcher: "Skill"` as AC-13 expects.
- **N3 (window on keyed runs).** Resolved. §Compatibility states it as deliberate, with the bound on the loss and the
  reason (no burst of every stored keyed run).
- **N4 (release note).** Resolved. F-22, Terminology, REQ-EFFHUB-6 and §Docs name the `v0.1.47` annotated tag
  message and release commit body.
- **N5 (versions below 2.1.322).** Resolved. REQ-SKILL-1 states that S1 to S3 and S6 are untested on 2.1.314 to
  2.1.321, requires the release note to say so, and gives the reason `PostToolUse` stays expected there.

Standing checks:
- **Coverage of the request.** Complete. EA1 (every run, narrowed to shared runs and stated for the consumer:
  REQ-AGRUN-1, REQ-EFFHUB-6), EA2 (`duration_ms`, `attempt`, `outcome`, `tool_calls`: REQ-AGRUN-4 to -7), EA3
  (`trial`: REQ-STRIAL-1 to -4), EA4 (skill name: REQ-SKILL-1 to -8) and EA5 (features and read contract:
  REQ-EFFHUB-1, §Hub read contract) each map to at least one AC.
- **Verifiable requirements.** Every REQ has an AC with concrete fixtures, times and expected payloads.
- **Backward compatibility.** No route, field or type is removed. `session.skill_used` passes a 0.1.46 hub's
  `SyncEvent` regex (F-7). `schemas/hub-event.json` lists no type enum. The daemon store already has the `kv` table
  (daemon-store.ts:46), so `agent_runs_since` needs no schema change. Every visible change for an old client is
  listed in REQ-EFFHUB-2.
- **No invented ids.** `MESH-OQ-EFF-5` and `-11` exist in mesh-ai `OPEN-QUESTIONS.md`. The REQ prefixes `AGRUN`,
  `STRIAL`, `SKILL` and `EFFHUB` are unused elsewhere. The spike number S10 is the next free one in
  `docs/spikes/README.md`.
- **Consistency with existing specs.** The headings follow `assets/sdd/templates/spec.md` and RL-29. The nine docs
  tests named in §Compatibility are exactly the ones asserting "Upgrading to 0.1.46" (`grep -l` over `test/`).
  overview.md:14 ("Hooks (7)") and install.md:8 ("adds 7 hooks") are the two texts §Docs moves to 9.

## Non-blocking

**N1 (NON-BLOCKING). Negative requirements worded with a bare MUST.** REQ-SKILL-4 ("Neither hook kind MUST change a
session's state ...") and REQ-SKILL-8 ("No event, `AgentRun` row, store row or log line MUST carry ...") put the
negation outside the keyword. Under RFC 2119 and ADR-0067 the binding form is "MUST NOT". Suggested wording: "A hook
of either kind MUST NOT change ..." and "An event, `AgentRun` row, store row or log line MUST NOT carry ...". The
intent is clear and the ACs (AC-09, AC-11) test it, so this does not block.

**N2 (NON-BLOCKING). `recentEvents` changes from a seq window to a filtered query.** Today `recentEvents(limit)`
takes the seq range `max - limit .. max` (hub-store.ts:1744-1748). The spec requires the filter to run "before the 40
are taken", which means an `ORDER BY seq DESC LIMIT ?` query with the `WHERE` clauses. The interface line in
§Service names the new options but not that the window semantics change. The implementer SHOULD keep other callers
of `recentEvents` (if any) on the unfiltered path, and AC-19's last sentence already tests the result.

**N3 (NON-BLOCKING). Keyed runs now land in the daemon's `event_log`.** Because a keyed `agent.finished` now
carries `step` (REQ-AGRUN-9), `enqueue` copies it into `event_log` too, which 0.1.46 never did. REQ-EFFHUB-5 states
this and `stepFacts` is the only reader, so it is harmless. The spec could add one line saying whether `event_log`
pruning (if any) covers these rows, so the table does not grow with every run of a long step. Not required for this
release.

## Checks run

- Read revision 3 in full, the round 1 and round 2 reviews, the request, the Review history rows.
- Verified F-20 and F-21 against `src/daemon/hub-link.ts:222-228` and `src/claude/installer.ts:111-124`; checked
  `uninstallFrom` and `installInto` (installer.ts:61-89) for the AC-13 rewrite.
- Listed every caller of `stepFacts` (`src/hub/service.ts:3142`, `:3150`, `:3156`; `src/daemon/tools.ts:755`) and
  read `stepFacts` (src/core/trail.ts:33-90) to confirm the filter point keeps the 0.1.46 models, segments and
  holders.
- Checked `recentEvents` (src/store/hub-store.ts:1744-1748) for the REQ-EFFHUB-5 "before the 40" rule.
- Checked the daemon store `kv` table (src/store/daemon-store.ts:46, :301-314) for `agent_runs_since`.
- Grepped `test/` for "Upgrading to 0.1.46" (nine files, as §Compatibility lists) and `docs/guide/` for
  "7 hooks" and "Hooks (7)".
