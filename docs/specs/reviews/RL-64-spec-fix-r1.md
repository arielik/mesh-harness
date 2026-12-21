Author-role: builder

# RL-64 spec fix, round 1 (2026-12-21)

Answers `docs/specs/reviews/RL-64-spec-r1.md` (CHANGES REQUESTED). All seven findings fixed in `docs/specs/RL-64.md`.

1. BLOCKING, subject of `slot-missed`: Part C now parses the kind at the first `:`; only the eight mapped kinds take
   the four-part check; any other kind is its own subject whatever its parts (1-300 characters, non-empty kind).
   AC-6 adds the ISO-slot `slot-missed` key (maps to itself) and three-part and five-part `failed` keys (none);
   AC-12 adds that the `who` of such an item snoozes it by its team key.
2. BLOCKING, goal page: option (a). Status quotes F3-6 exactly ("everything except sign-in and the goal page").
   `#/goal/<id>` is out of the map; REQ-NYV-17 keeps the goal page with its data routes and adds one
   `Also in the mesh dashboard:` link; AC-16 checks `#/goals` as the link page and `#/goal/G7` as rendered.
3. Who may snooze: a team item with a null `who` in no personal form is admin-only; B-400 MUST NOT offer it to a member
   (rule in Part C, case in AC-12).
4. Rollout names the readers of the default personal form that stop seeing a snoozed item (TUI, aide digest,
   `mesh stuck` waiting join, `mesh jump --next`, `/local/act`), on purpose, none reading `snoozed=include`.
5. REQ-NYV-3: the settings overlay shows the bell value `for-you` as `needs-you` and writes `for-you`.
6. Out of scope names the rest of F3-6 (Agents-view state words and one label table on the mesh-ai side;
   `MESH-OQ-AUDIT-20` deferred by D6).
7. OQ-2 kept; it now names the delete-on-transition alternative and why it is left to a later row.

Checks on this tree: `pnpm lint` exit 0, `pnpm typecheck` exit 0. Row tests: NOT RUN, none exist yet (spec stage;
the change is the spec only).
