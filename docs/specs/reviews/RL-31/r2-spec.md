Author-role: reviewer

# RL-31 spec review, round 2

Reviewer: cold reviewer (did not write the spec). Date: 2026-12-05.
Artefact: `docs/specs/RL-31.md` revision 2 (commit 37eef13).
Request: mesh-ai `docs/prompts/2026-12-05-request-mesh-harness-deputy-hub-features.md` (G-1, G-2, G-3, G-13), row B-315.

## Verdict

CHANGES REQUESTED. 2 blocking findings, 7 non-blocking.

Every round-1 finding is answered: B1 (keys `decider:<key>` and `decider:<key> <hash>`, F-25, AC-12), B2 (deciding
entries, F-26; the stale test, the `overrules` reference, `flagEntries` and the share all use the deciding stage
decision; AC-03 overrules on the `deputy` step), B3 (the guard ignores only a differing disposition), and N1 to N8
plus the fleet-pause note. The four features are still covered with verifiable requirements, `/healthz` names equal
to the request's, docs, docs tests and ACs. The new F-rows check out: `onBehalfOfRoles` (hub-api.ts:111-112,
app.ts:718), close-as-fail with a record (service.ts:3546-3549), `from`/`to` on a disposition entry
(service.ts:1880-1884). The list of docs tests that carry "Upgrading to 0.1.47" (rl11, -12, -13, -14, -15, -16,
-17, -19, -29, -30) matches `grep -l` on `test/`.

The two blocking findings: B3's fix opened a path by which the SLA auto-accept overrides a person's revert, and
AC-03 asserts a drop reason that REQ-OVR-4's own order cannot produce.

## Blocking

**B1. After B3's fix, an agreeing agent `confirmed` re-arms `auto_accept` on an item a person reverted
(REQ-OVR-6 vs REQ-OVR-7).** `autoAccept` accepts a `confirmed` item when its latest entry of kind `disposition` is an
agent's `confirmed` (service.ts:7733-7734). REQ-OVR-6 now applies a stage disposition that equals the overrule's.
So: a person reverts the deputy's `accepted` to `confirmed` ("I decide this one"); in a later goal a stage whose
`may_set` holds `confirmed` (a validate or pre-filter stage, or a Deputy that confirms as a pre-fill, mesh-ai
analysis §8.7) records `confirmed` for it; the hub applies it (it agrees), it becomes the latest `disposition`
entry, and the next debrief with `sla` and `auto_accept` accepts the item after the SLA without the person. REQ-OVR-7
says "F-6's condition already excludes it", which held in revision 1 and no longer does. That is an agent-driven
overwrite of the person's overrule, which G-1 ("never overwritten by a later agent disposition") and the safety line
forbid. Fix (either):
- REQ-OVR-7: `auto_accept` MUST NOT accept an item whose latest *deciding* entry is an overrule (an agent's
  `confirmed` on a `confirmed` item is not a deciding entry, F-26), and change `autoAccept`'s test accordingly; or
- REQ-OVR-6: an agreeing disposition is applied only when it is a deciding entry or adds a `link` (the filer case of
  REQ-OVR-5); any other agreeing one goes to `ignored` with `overruled by <user>`.
Add the case to AC-04: after `ann` overrules `i1` to `confirmed`, a stage with `confirmed` in `may_set` records
`confirmed` for `i1`, and the debrief with `sla` and `auto_accept: [S3]` past its SLA does not accept `i1`.

**B2. AC-03 asserts `F is dropped with reason overruled`, but REQ-OVR-4 drops it with reason `dismissed` first.**
REQ-OVR-4 step 1 calls `applyDisposition`, which runs the RL-9 `syncDisposition` for a `dismissed` or `deferred`
result (service.ts:1900, :7169-7177): `F` (ready) is dropped there with summary `dismissed by ann: …` and reason
`dismissed`. Step 2's drop with reason `overruled` then finds no ready or blocked step. A faithful implementation
fails AC-03. Fix (either): AC-03 asserts reason `dismissed` and summary `dismissed by ann: …` (step 2's `overruled`
then applies only to a `confirmed` result), or REQ-OVR-4 runs step 2 before step 1 for every result other than
`accepted` and says the RL-9 sync then finds nothing to drop. State which reason the client sees.

## Non-blocking

**N1. REQ-OVR-6 does not restrict the guard to agent deciders.** "When a stage's record (any goal, any round) holds a
disposition" also covers an interactive stage whose decider is a person (F-4): one person's overrule would make the
hub ignore another person's later stage decision. RL-6's rule is agent-only (service.ts:1680). Say "an agent
decider's disposition", matching Scope ("outranks every later agent disposition").

**N2. One fingerprint can be listed twice in `ignored`.** REQ-SUSP-5 lists "each one that passed the checks of F-3
and REQ-CAP-2 to -4", which includes those REQ-OVR-6 or RL-6 already listed. State that a disposition keeps the first
reason (the guard's, then RL-6's, then the suspension's), one entry per fingerprint.

**N3. `policyOf` drops unknown keys.** `policyOf` copies a fixed key list from a plan step into the step's policy
(src/core/policy.ts:13); the four new keys must be added there or every stage loses them on the hub (AC-07, AC-13
to -16 would fail). Name `policyOf` in §Core next to `validatePolicies`.

**N4. The AC world names a `validate` stage that is not in the relay.** AC-02 and the world sentence rely on
`validate` (`i1` to `i3` "confirmed by a validate stage before deputy"; AC-02 reverts `validate`'s decision of `i3`).
Add it to the relay: `audit` → `validate` (headless stage, `consumes: [open]`, `may_set: [confirmed]`, agent key) →
`deputy` → `review` → `file`.

**N5. A late run of a `stalled` or `not_started` stage.** After REQ-SKIP-4 skips a `paused` step, its run may come
back. `submitReview` and `finish` take only `claimed` or `paused` (service.ts:1625, :3533), so a late `mesh_review` or
`mesh_done` gets `409` and applies nothing, which is safe. Say so in REQ-SKIP-4 (and that the skip clears the holder
fields, as park does), so the client knows a late record cannot decide items the review already lists.

**N6. A person's overrule has no undo, and an overrule to `accepted` of a once-filed item files nothing.** A second
overrule answers `409 overrule-stale` (AC-01), the item leaves the review's states when the result is `dismissed`,
`deferred` or `accepted`, and RL-4's revert takes debrief vias only (F-1): a person's mis-click stays until a fold.
Also `applyDisposition` keeps the row's `link`, so an item filed, overruled to `dismissed` (F dropped) and later set
`accepted` is "filed" for `consumedNow` (F-23) with its finding step dropped, and REQ-OVR-4 has no counterpart of
RL-4's re-home of a dropped step (service.ts:7214-7230). State both limits in Out or in the concepts paragraph, or
allow the overrule's own `overrules` entry to be reverted by the same route.

**N7. The contract's `requires?: string[]`.** `Requires` is an array of fingerprints (review.ts:72); write
`requires?: fingerprint[] 1..20` in §Hub contract.

## Checked and fine

- Round-1 answers: B1 to B3 and N1 to N8 as listed in the spec's review history; AC-02 now proves the assignee rule
  with `bob` in pulse `Q`; AC-14 has the crash before and after `mesh_review`; AC-15 has the person's park.
- Safety: the person outranks the stage (REQ-OVR-3), the filer's link entry no longer shifts blame or blocks the
  undo, a suspension ignores rather than refuses, a skipped stage applies nothing and its review lists every item it
  did not decide; with B1 fixed the overrule's precedence holds against every automated decider.
- Compatibility: opt-in keys, additive routes, events, reasons and `via`; store schema 15; `decider:` keys hold no
  NUL; upgrade-first and no-downgrade notes; old clients told to read unknown reasons and vias.
- Ids: no new external ids; G-4, G-14, G-15 exist in the mesh-ai analysis §6; REQ prefixes OVR, CAP, SUSP, SKIP,
  DEPHUB are new to this repo.
