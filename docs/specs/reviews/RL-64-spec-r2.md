Author-role: reviewer

Verdict: APPROVED

# RL-64 spec review, round 2 (2026-12-21, cap round)

Reviewed: `docs/specs/RL-64.md` at e564ba6 on `audit/a-vocab-2026-12-21` (the fix of round 1,
`docs/specs/reviews/RL-64-spec-fix-r1.md`), against review r1 (`docs/specs/reviews/RL-64-spec-r1.md`), mesh-ai
`docs/audits/2026-12-20-framework-audit/03-ui-layout-comparison.md` F3-6 (lines 277-281), the owner decisions of
2026-12-21 (D2 `all`, D6), and the code on the branch (same code as `origin/main` b80ec56; the branch changes only
the spec, its progress file and the reviews). `origin/main` has no `docs/specs/RL-64.md` (checked after a fetch), so
the id stays RL-64. Spec-only change: no lint, typecheck or test run in this round.

## Review r1: is each finding fixed?

| Finding | Fixed? | Note |
|---|---|---|
| 1 BLOCKING (subject of `slot-missed`) | Yes | Part C parses the kind at the first `:`; only the eight mapped kinds take the four-part check; any other kind is its own subject. I checked the key shapes in the code: `attentionKey` (`src/protocol/hub.ts`) puts a numeric question id or a session id in the third part; the team `add` (`src/hub/service.ts` `teamAttention`) builds `kind:key1|goal:key2|step:key3`; `slot-missed` uses `key2: last.slot` (ISO time, more `:`), `pulse-blocked` `key1: p.id`. No mapped kind can carry a `:` in a part (goal ids, step ids, numeric question ids, session ids). AC-6 and AC-12 have the ISO-slot case. |
| 2 BLOCKING (goal page) | Yes, option (a) | The Status quote now matches F3-6 word for word ("everything except sign-in and the goal page"). `#/goal/<id>` is out of the map; REQ-NYV-17 renders it with its data routes and one `Also in the mesh dashboard:` link; AC-16 checks both `#/goals` (link page, no `/v1/goals` call) and `#/goal/G7` (rendered, `GET /v1/goals/G7`). |
| 3 (null `who`) | Yes | Rule in Part C; AC-12 has the member/`ready-unclaimed` 404 case. `ready-unclaimed` is `who: null` in the code and in no personal kind (`Attention.kind`, `src/protocol/hub.ts:1044`), so the rule is consistent with the existence check. |
| 4 (other readers) | Yes | Rollout names the TUI, `aide-digest.ts` (`readAttention`, the personal form), `stuckJoin` (`aide-views.ts:406`), `mesh jump --next` and `/local/act` (`act.ts`, `attention()` is the personal form); intended, none reads `include`. |
| 5 (bell label) | Yes in REQ-NYV-3 | AC-2 was not extended; see N2. |
| 6 (rest of F3-6) | Yes | Out of scope names the Agents-view state words, the label table and `MESH-OQ-AUDIT-20`. |
| 7 (OQ-2) | Kept, alternative stated | Acceptable as an open question for a later row. |

## Open findings (cap round: each marked)

N1. NON-BLOCKING. AC-12's "a malformed key (400 `bad-key`)" names no key. Since fix 1, a key of an unmapped kind
(`a:b:c`, which round 1's AC-6 used as malformed) has itself as subject and gets 404 `attention-unknown`, not 400.
The test-writer should use a mapped kind with a bad shape (`failed::G1.s:-` or `failed:G1:G1.s`) for the 400 case.
Also state that a key with no `:` has the whole key as its kind (the parse rule says "the text before the first
`:`" only). Fix during the build: name the key in AC-12.

N2. NON-BLOCKING. REQ-NYV-3 now says the settings overlay shows the bell value `for-you` as `needs-you` and that
choosing `needs-you` writes `for-you`, but AC-2 still checks only that `"bell": "for-you"` loads. Add those two
checks to AC-2 when the test is written (at most one test per AC holds: it is the same AC).

N3. NON-BLOCKING. "MAY be snoozed only by an admin" mixes a permission keyword with a restriction. Clearer:
"a member who is not an admin MUST NOT be able to snooze it (404 `attention-unknown`)". The meaning is not in
doubt, so the build may keep the text.

No BLOCKING finding is open. The spec is ready for R2 under rule GATE-1.
