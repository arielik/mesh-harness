Author-role: reviewer

# RL-31 spec review, round 1

Reviewer: cold reviewer (did not write the spec). Date: 2026-12-05.
Artefact: `docs/specs/RL-31.md` revision 1 (commit d050efd).
Request: mesh-ai `docs/prompts/2026-12-05-request-mesh-harness-deputy-hub-features.md` (G-1, G-2, G-3, G-13), row B-315.

## Verdict

CHANGES REQUESTED. 3 blocking findings, 8 non-blocking.

The request is covered: each of G-1, G-2, G-3 and G-13 has requirements, an interface, a `/healthz` name equal
to the request's, docs and ACs. The F-rows I checked match the code (the stage checks and RL-6 precedence at
service.ts:1614-1700, `deciderOf`, `HUB_FEATURES` with 29 names at hub.ts:890, `hub_state` at hub-store.ts:114/:214,
`flagEntries` at calibration.ts:47-66, `StepState`, `saveStepIf`, `step.offer_withdrawn`). The keys are opt-in, the
store schema stays 15, and every route, event and reason is additive. Ids: G-4, G-14 and G-15 exist in the mesh-ai
analysis §6; the REQ prefixes OVR, CAP, SUSP, SKIP and DEPHUB are new to this repo. The safety line holds in
principle: the person outranks the stage (REQ-OVR-3), a suspension ignores rather than refuses (REQ-SUSP-5), and a
failed stage hands every item it did not decide to the person (REQ-SKIP-5). The three blocking findings are
places where the text, as written, breaks that line or cannot run.

## Blocking

**B1. Suspension keys with U+0000 cannot be stored on Postgres (REQ-SUSP-8, AC-12).** `hub_state.k` is `TEXT`
on both stores (hub-store.ts:114, :214). PostgreSQL rejects a NUL byte in a `text` value (`invalid byte sequence for
encoding "UTF8": 0x00`), so the first suspension on a Postgres hub fails, and AC-12 cannot pass. The NUL keys in
service.ts (:572, :6688) are in-memory map keys, not stored. Fix: a separator the key cannot hold. `DeciderRequest.key`
is `^\S{1,200}$` and `hash` is hex, so `decider:<key> <hash or empty>` (one space) is unambiguous; or store
`decider:` + JSON of `[key, hash]`.

**B2. A stage decision that a later stage confirmed cannot be overruled, and AC-03 contradicts REQ-OVR-2.** The
filer (`file`, `consumes: [accepted]`, `may_set: [accepted]`) records `accepted` with a `link` for every item it
files: a second stage decision (via `stage`, agent decider) after the deputy's. REQ-OVR-2 then answers
`409 overrule-stale` for the deputy's `accepted` ("the step's last stage decision ... is not the item's latest decision
entry"). The only way left is to overrule on the `file` step; then the overrule references the filer's key, REQ-OVR-8
flags the filer's decision, and REQ-SUSP-6 counts it against the filer's hash: the rule can suspend the filer for the
deputy's mistake, and the deputy's share never sees it. AC-03 ("the deputy accepts `i1`, `file` files it; `ann`
overrules to `dismissed`") names no step and cannot pass on the deputy step. This is exactly the Deputy's L3/L4 path
(decide, then file), so the Undo the client needs (G-1) fails on the main case. Fix: define the stale test on the
entries that changed the disposition (a later stage entry with the same disposition, as the filer's link entry, does
not make the earlier decision stale), make the overrule reference that earlier (deciding) entry, and state in AC-03
that the overrule is on the `deputy` step and counts in the deputy's share only.

**B3. The precedence guard stops the filer from filing an item a person overruled to `accepted` (REQ-OVR-6 vs
REQ-OVR-5, AC-03).** REQ-OVR-6 ignores every stage disposition of an item whose latest decision entry is an overrule
and whose state equals it, "also when it agrees". REQ-OVR-5 and AC-03 promise that "the next filer stage that has it
in its set files it" (F-23). That filer records `accepted` with a `link`, which agrees with the overrule and keeps the
state, so the guard ignores it: the item is never filed, and the person's decision has no effect. Fix: the guard
ignores a disposition that differs from the overrule's result; an agreeing one is applied (for the filer, it adds the
link). Then AC-04's "agreeing is also ignored" goes (see N2), and the `ignored` reason stays for a differing one.

## Non-blocking

**N1. "The stage applies nothing" is not always true (REQ-SKIP-5, AC-14).** A close-as-fail fails the step even
with a record in the round (service.ts:3546-3549): a stage that submitted its record and then crashed has applied its
dispositions. Those items are not listed by the review; they stay visible in `stage-decisions` and are overrulable, as
after a successful stage. State that, and in AC-14 use a run that crashes before `mesh_review` (and, optionally, one
after it, asserting the applied decisions show in `GET /v1/steps/:id/stage-decisions`).

**N2. AC-04's `confirmed` record cannot reach the guard.** The world's deputy has `may_set: [accepted, deferred,
dismissed]`; a `confirmed` disposition is refused by the `may_set` check (F-3) before any precedence rule, so the step
gets `422`, not `ignored`. With B3's fix the agreeing case changes anyway; rewrite the case.

**N3. AC-02's "revert of a `validate` decision whose `from` is `open`" is ordered after the stale check.** Every item
the deputy decided makes `validate`'s decision stale (409 before 422). Name the item: one the deputy left undecided
(say `i3`, with the deputy's record not listing it).

**N4. Act-for roles are not stated for the new routes.** F-20 and RL-26 say a service acts with the member role only,
yet `RouteSpec` has `onBehalfOfRoles` (hub-api.ts:112). As written, an admin acting through the client cannot
overrule outside their goals, and no one can lift a rule suspension through the client (REQ-SUSP-2 needs approver or
admin). Either set `onBehalfOfRoles: ["approver", "admin"]` on `/v1/deciders/lift` (and `["admin"]` on the
overrule) or say in the contract section that a rule suspension is lifted with the person's own token (CLI) only.

**N5. A park by hand is not named.** REQ-SKIP-3 covers `judgeDone` and stop-run; `POST /v1/steps/:id/park` is not
mentioned. State that a park by a person stays `parked` (the person chose to hold the relay), and that a person's park
of a `paused` step ends the `stalled` clock of REQ-SKIP-4.

**N6. Stop-run on a `skip_on_fail` stage is final.** Today a stopped run parks and can be resumed; with
`skip_on_fail` the person's stop turns the stage into a final `skipped` (REQ-SKIP-6). That is safe (the items go to
the person), but say it in the concepts paragraph and in the `mesh step stop-run` help so a person does not expect
resume.

**N7. Overruler excludes approvers (REQ-OVR-2: "no approver exception").** Drop, park and stop-run admit "the goal
owner, approvers or admins"; lift admits approvers. Give the reason for the difference in §Decisions, or align.

**N8. AC-02's "the `review` assignee may overrule" tests nothing.** The review is `@owner`, so its assignee is `ann`,
the owner. Use a second debrief or an assignee other than the owner (for example `bob` assigned to `review`) so the
assignee rule is proven, and keep `bob` refused in a goal where he is neither.

Also worth one sentence in the concepts paragraph on `start_within`: during a fleet pause no machine takes an offer,
so a stage with `start_within` is skipped when the pause outlasts W (safe: the person gets the items).

## Checked and fine

- Coverage: G-1 (route, person as decider, overruled agent hash on the entry and the event, precedence, read path for
  who/when), G-2 (`may_decide`, `max_defer_days`, 422 with `problems`), G-3 (person route + CLI, share rule over a
  window, suspended stage leaves items), G-13 (fail, park and not-started-in-window count as skipped; dependants
  settle). The state-bounded precedence (a fold ends the guard) is a stated, reasoned narrowing of "never overwritten".
- Compatibility: new policy keys are opt-in; F-15 (old hub drops them) is answered by the client's feature check and
  the upgrade-first note; the downgrade limit (F-19) is in the release note; `schemas/` lists no `via` enum, so
  REQ-DEPHUB-5's diff is the OpenAPI routes and policy keys only.
- Docs tests: the heading move "Upgrading to 0.1.47" → "0.1.48" and the suites it touches are named.
