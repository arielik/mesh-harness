Author-role: reviewer
Verdict: APPROVED

# RL-64 build diff review, round 2 of 2 (2026-12-21)

Reviewed: `git diff 33e5af1..79d9565` on `audit/a-vocab-2026-12-21` (10 commits, 55 files), against
`docs/specs/RL-64.md` Parts B to E, with the r1 fix commit 79d9565 read line by line. Cold review: the reviewer
did not write this code.

## Checks run by this reviewer

- Cheap check `pnpm check` at 79d9565 (node v24.22.2), exit 0: lint exit 0; typecheck exit 0; boundaries exit 0
  (380 modules, 1710 dependencies, no violations); test exit 0, 327 files passed, 3 skipped (330), 5314 tests
  passed, 129 skipped (5443); build exit 0; smoke:startup exit 0, every line ok. Same numbers as the builder's
  record after the r1 fixes.
- `npx playwright test test/e2e-web/dashboard.spec.ts`: NOT RUN (chromium build 1248 missing on this box, as in
  r1). AC-16 to AC-18 keep their unit cover in `test/needs-you-web-rl64.test.ts`.
- Postgres store contract: NOT RUN (no `MESH_TEST_PG_URL`); r1 note on `rowCount` still holds.

## Round 1 findings

| r1 | Result |
|---|---|
| 1 [REQUIRED] act-for admin narrowing not recorded | Fixed. AC-13 test now pins it: `ak.as("root", ...)` (service `svc` acting for the admin `root`) on ann's item gives 404 `attention-unknown`. Open point for mesh-ai B-400 in `docs/specs/progress/RL-64.md`; editorial note in the spec's cross-repo coupling section. The note changes no route, schema or check order of Part C; it records the existing rule of `actingFor` and owner decision MESH-OQ-AIOPS-12. |
| 2 [REQUIRED] README settings row "for you" | Fixed. `README.md` line 51 says `Needs-you age`; `test/docs-rl64.test.ts` adds `/bell, for you\b/`, which matches the old line (builder saw it red). No other `For you` / `for you)` list name left in README or `docs/guide/` (grep). |
| 3 [SUGGESTION] `LiveView` comment line | Done. |
| 4 [SUGGESTION] team snoozed line | Reading recorded in the progress file. |
| 5 [SUGGESTION] untyped 200 reply in OpenAPI | Open, NON-BLOCKING (REQ-NYV-16 met as written). |
| 6 [SUGGESTION] no smoke line for `mesh needs-you` | Open, NON-BLOCKING (lean path proved by `test/needs-you-cli-rl64.test.ts`). |

## AC by AC

The r1 table (AC-3 to AC-19) stands: each AC has a named test that proves it, and the fix commit touches no
hub, CLI or web logic. AC-13 gains one assertion; AC-19 gains one pattern. Part C still matches the approved
contract exactly (routes, strict bodies, role, scope, act-for, check order, one transaction, replies, `snoozed`
on both forms and `/v1/live`, events, migration 17). No regression: full suite green.

## Findings (round 2, cap round)

1. NON-BLOCKING: r1 suggestion 5, the OpenAPI 200 reply of `GET /v1/attention` and `GET /v1/live` stays
   untyped; the new read fields are named in the `snoozed` query text only.
2. NON-BLOCKING: r1 suggestion 6, `scripts/startup-smoke.mjs` times `mesh attention`, not `mesh needs-you`.
3. NON-BLOCKING: the spec editorial note uses MUST NOT for B-400 after R2. It states only what the code and
   `docs/guide/auth.md` already do and changes no contract item, so the R2 record stands; the R3 record SHOULD
   name the note.

BLOCKING open: 0.

## Verdict

APPROVED.
