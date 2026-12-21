Author-role: reviewer

Verdict: CHANGES REQUESTED

# RL-64 spec review, round 1 (2026-12-21)

Reviewed: `docs/specs/RL-64.md` at f15bcb9 on `audit/a-vocab-2026-12-21`, against mesh-ai
`docs/audits/2026-12-20-framework-audit/03-ui-layout-comparison.md` (F3-6, F3-2 item 5), the owner decisions
of 2026-12-21 (mesh-ai `reviews/owner/2026-12-21-framework-audit-programmes-decisions.md`, D2 `all`, D6
`MESH-OQ-AUDIT-18` deferred with "the hub web UI stays"), and the code on `origin/main` b80ec56.

Checked and right: the personal keys (`attentionKey`, `src/protocol/hub.ts:1082`) and the team keys
(`teamAttention`, `src/hub/service.ts:6174`) pair as the subject table says for plan, gate, question,
failed/parked/paused, stalled, offer, debrief-overdue and needs-you rows; the personal reply is already
`{attention}` (`src/hub/app.ts:285`), so `snoozed` is additive; the mesh-ai gateway's `HubTeamAttention`
(`apps/gateway/src/hub/wire.ts:1083`) is a non-strict zod object, so the new optional fields parse; the
config naming (`dashboard_url`, `MESH_HUB_*`) matches `src/hub/config.ts`; the act-for and RL-20
idempotency handling exists for `goals:decide` routes (`POST /v1/steps/:id/close`); the dashboard links
`?view=attention`, `?view=goals&goal=`, `?view=agents`, `?view=settings&section=roster` are live mesh-ai
links; the RFC 8174 boilerplate is present once and no SHALL is used.

## Findings

1. BLOCKING. The subject rule makes `slot-missed` items unsnoozable, which contradicts the table.
   Part C says "A key with fewer or more than four `:`-separated parts ... has no subject", and REQ-NYV-13
   answers such a key with 400 `bad-key`. A `slot-missed` key is `slot-missed:<pulse>:<slot>:-` and the slot
   is an ISO time (`new Date(t).toISOString()`, `src/hub/service.ts:8974`), for example
   `slot-missed:p-20:2026-12-21T09:00:00.000Z:-`: six parts. The table says every other team kind,
   `slot-missed` named, has "the key itself" as its subject, and F3-2 item 2 puts "slot missed" in the
   "Watching" group that mesh-ai B-400 snoozes. Fix: parse only the kinds of the table (split the kind off
   at the first `:`, and for the mapped kinds take the goal, step and third part from the first three
   separators); a key of any other kind has itself as subject without the four-part check (keep the
   1-300 length check and the existence check of REQ-NYV-13). Add a `slot-missed` key with an ISO slot to
   AC-6 (maps to itself) and to AC-12 or AC-7 (snoozable by its `who`).

2. BLOCKING. Part D misquotes its source and drops the goal page. F3-6 says: "if it stays, it SHOULD link to
   the dashboard for everything except sign-in **and the goal page**". The Status section quotes it as
   "everything except sign-in", and the map and REQ-NYV-17 replace `#/goal/<id>` with a dashboard link
   (AC-16 asserts it). The owner (D6) decided only that the web UI stays; nothing overrides the finding's
   goal-page exception. Fix one of: (a) keep `#/goal/<id>` rendering the hub goal page with its data routes
   when a dashboard URL is set (drop that row from the map, change REQ-NYV-17 and AC-16 to `#/goals` or
   another route, and keep the in-page `#/goal/` links of Live, Mine and Roster working); or (b) keep the
   link but quote F3-6 exactly and state the deviation with its reason under Open questions with a
   global id, so the gate sees it as a deviation and not as the source.

3. NON-BLOCKING. Who may snooze: a team item whose `who` is null (`ready-unclaimed`, which holds the 42
   finding steps that F3-2 calls the main noise of Needs you) can be snoozed only by an admin. State this
   in OQ-1 or the rule, so B-400 does not offer a snooze button to a member on those rows.

4. NON-BLOCKING. Other readers of the default personal form change too and the spec does not say so:
   the aide digest (`src/daemon/aide-digest.ts`), `mesh stuck`'s "waiting" join (`stuckJoin`,
   `src/core/aide-views.ts:406`), `mesh jump --next` and the daemon's `/local/act` item check
   (`src/daemon/act.ts`) will all stop seeing a snoozed item. Add one line under Scope or Rollout naming
   that this is intended (or which of them reads `snoozed=include`).

5. NON-BLOCKING. REQ-NYV-3 says the bell value `for-you` stays accepted and "only their shown labels
   change", but does not say what the settings overlay shows for that value. Say whether it is shown as
   `for-you` or as a new label (for example `needs-you`), so AC-2 can check it.

6. NON-BLOCKING. F3-6 also recommends one label table and the TUI state words in the dashboard's Agents
   view, and asks the TUI to say what it adds over Claude Code agent view (`MESH-OQ-AUDIT-20`, deferred).
   Name these under Out of scope (mesh-ai side, or deferred by D6) so the row's coverage of F3-6 is explicit.

7. NON-BLOCKING. OQ-2 (a snooze outlives a resolved item and hides its next occurrence for up to 30 days)
   can hide a step that fails again. Consider deleting a subject's snooze when the hub writes the
   transition that removes the item (resume, close, answer, approve), which needs no occurrence time; else
   keep OQ-2 as is.
