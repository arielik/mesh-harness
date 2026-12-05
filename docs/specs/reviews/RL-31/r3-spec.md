Author-role: reviewer

# RL-31 spec review, round 3

Reviewer: cold reviewer (did not write the spec). Date: 2026-12-05.
Artefact: `docs/specs/RL-31.md` revision 3 (commit ae2746a).
Request: mesh-ai `docs/prompts/2026-12-05-request-mesh-harness-deputy-hub-features.md` (G-1, G-2, G-3, G-13), row B-315.
Round 3 of 3 (cap): each open finding is marked BLOCKING or NON-BLOCKING.

## Verdict

APPROVED. 0 blocking findings, 3 non-blocking.

Both round-2 blocking findings are closed:
- r2 B1 (an agreeing agent `confirmed` re-arms `auto_accept`): REQ-OVR-6 now applies an agreeing agent disposition
  only when it adds a `link` the row does not hold, and lists every other one in `ignored` with `overruled by <user>`;
  REQ-OVR-7 is restated on the latest deciding entry; AC-04 has the re-arm case with `validate`. Checked against
  `autoAccept` (service.ts:7733-7734): with the agreeing `confirmed` ignored, the overrule stays the latest
  `disposition` entry (a person's), so F-6 already excludes it, and REQ-OVR-7 holds even if a later non-deciding
  entry were written.
- r2 B2 (AC-03 drop reason): REQ-OVR-4 step 2 now runs only for an `accepted` → `confirmed` overrule; a `dismissed`
  or `deferred` result drops through `syncDisposition` inside `applyDisposition` (service.ts:1900, :7169-7177) with
  reason `dismissed`/`deferred` and summary `<disposition> by <user>: <reason>`; AC-03 asserts exactly that and that no
  `overruled` drop is made. `syncDisposition` returns early for `confirmed`, so step 2 is the only drop on that path.

The round-2 non-blocking findings N1 to N7 are answered (agent-only guard; REQ-OVR-11 one `ignored` entry per
fingerprint with a fixed reason order; `policyOf` named in §Core, and its fixed key list at src/core/policy.ts:13
confirms the need; `validate` in the AC relay; REQ-SKIP-4 late `409` and holder fields, matching `HOLDER_FIELDS`
at service.ts:507; the two limits in Out and the contract; `requires?: fingerprint[] 1..20`).

## Blocking

None.

## Non-blocking

**N1 (NON-BLOCKING). The position of the overrule guard among the F-3 checks is stated only implicitly.**
§Service says "caps, then the overrule guard, then RL-6, then the suspension", REQ-OVR-6 says the link exception
"then goes on to the checks of F-3 and F-2", and REQ-SUSP-5 says "passed the checks of F-3". In `submitReview`
(service.ts:1666-1694) F-3 is a chain: `requires`, `may_set`, `until`, listed twice, in the run's set, and, last, the
item's state in `consumes`. AC-04's re-arm case only holds when the guard runs *before* the state check: `validate`
consumes `[open]`, `i1` is `confirmed`, so a guard placed after the state check answers 422 and fails the `validate`
run instead of listing `i1` in `ignored`. AC-04 pins the observable result, so an implementer is not misled for long,
but state the order once in REQ-OVR-6 or §Service: F-3's checks up to "the item in the run's set", then the caps
(REQ-CAP-2 to -4), then the guard, then (for the link exception and unguarded items) the state check and RL-6, then
the suspension. That also settles that a guarded disposition outside `may_set` is still a 422, as REQ-CAP-4 already
does for caps.

**N2 (NON-BLOCKING). The "filed before" limit is wider than Out states.** Out names an item filed, overruled to
`dismissed`, then overruled to `accepted`. The same holds for AC-04's last case: `i1` filed, overruled to `confirmed`
(F dropped with `overruled`), then accepted by `ann` in a review: `applyDisposition` keeps the `link`, `consumedNow`
(F-23) treats it as filed, and no finding step exists. The person sees and decided the item, so nothing is hidden,
and 0.1.47's RL-4 revert has the same shape, but the client should know. Widen the Out bullet and the contract's
Limits line to "an item filed before and later accepted again, by an overrule or by a person's review decision".

**N3 (NON-BLOCKING). AC-04's re-arm case assumes the audit raises `i1` again in the next goal.** `validate`'s run set
is the audit record's items (`consumedSet`, service.ts:1537-1541); if the audit does not list `i1`, `validate`'s
record of `i1` fails "no item in the record" (422) rather than reaching the guard. Say "whose audit raises `i1`
again", as AC-03's last sentence does for `i2`.

## Checked and fine

- Coverage of the request: G-1 (route, act-for with `goals:decide`, person as decider, overruled agent key/hash in
  `overrules`, precedence across goals while the item keeps the state, readable via item history, `stage-decisions`
  and `item.overruled`), G-2 (`may_decide`, `max_defer_days`, 422), G-3 (person route + CLI, overrule-share rule,
  suspended stage leaves items), G-13 (fail, park, not started, stalled → `skipped`, the review lists every item it
  did not decide). `/healthz` names equal the request's four; `HUB_FEATURES` has 29 names today (hub.ts:890), sorted.
- Verifiable requirements: every REQ has a named AC; refusal codes, texts, event payloads and timeline texts are
  given exactly.
- Safety: a person's overrule is bounded by nothing a stage is bounded by (REQ-OVR-3); no agent disposition changes or
  re-records an overruled item while it keeps the state, except a filer adding a link to a person's `accepted`;
  a person's interactive or debrief decision ends the guard; suspension and skip apply nothing and leave items to the
  review; a crash after `mesh_review` keeps only what was recorded and it is overrulable; fleet pause with
  `start_within` skips to the person's review.
- Compatibility: opt-in policy keys (added to `policyOf`), additive routes, events, reasons, `via`; store schema 15;
  `hub_state` keys without NUL; upgrade-first and no-downgrade notes (F-15, F-19); the docs tests that carry
  "Upgrading to 0.1.47" (rl11 to rl17, rl19, rl29, rl30) match `grep -l` on `test/`; docs/guide/install.md and
  auth.md exist.
- Symbols cited exist: `saveStepIf` (hub-store.ts:959), `HOLDER_FIELDS` (service.ts:507), `step-not-resumable`
  (service.ts:3735), `DurationSpec` (protocol/duration.ts:15).
- Ids: no new external ids; REQ prefixes OVR, CAP, SUSP, SKIP, DEPHUB new to this repo; mesh-ai G-4, G-14, G-15 cited
  only as out of scope.
