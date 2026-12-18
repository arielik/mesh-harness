Author-role: reviewer

Verdict: APPROVED

# RL-50 diff review, round 1

Scope: `git diff origin/main...HEAD` on `feat/stage-caps-s2` (740e619, 6a01aee, 6a94df0, 617573d, 9347740,
4ed8bc5; the spec commits 9df3f90 to 90d2bcc are read as the contract) against `docs/specs/RL-50.md` and the
mesh-ai B-393 request. Reviewer: cold reviewer, 2026-12-18. The spec reviews `RL-50-spec-r1.md` and
`RL-50-spec-r2.md` were read; every claim below was checked again on the code.

## Runs (Node 24.22.2)

- `corepack pnpm install --frozen-lockfile`, then `corepack pnpm check`: exit 0. 252 files passed,
  3 skipped; 4347 tests passed, 128 skipped, 0 failed. Build clean.
- `corepack pnpm schemas`: no diff in `schemas/` (the spec says no API change).
- Red before the build: the test files of the branch with `src/core/policy.ts`, `src/hub/service.ts` and
  `src/protocol/hub.ts` of `origin/main`. 9 tests fail: AC-1, AC-2, AC-6 (agent with S1 in the list),
  AC-6 (RL-21 run-held `triage`), AC-7, AC-9, AC-10, `test_AC11_scopes_no_writes_features` and the RL-31
  `test_AC07_stage_cap_problem` (new signature). AC-3, AC-4, AC-5, AC-6 (list text, person on `triage`)
  and the three AC-8 parts pass on `origin/main`. That is correct: the spec says (F-3) that 0.1.70 already
  applies S2 under a list with S2 and refuses S2 under a list without it. These tests pin the contract.
- Mutations (each on the built branch, then restored; the five touched test files run):

  | Mutation | Tests that fail |
  |---|---|
  | Remove the S1 floor line in `stageCapProblem` | AC-1, AC-6 agent, AC-6 RL-21, AC-7 |
  | Remove the REQ-S2-3 line in `validatePolicies` | AC-2, AC-9 |
  | Floor without the `policy.may_decide` condition | AC-1, RL-31 AC07 |
  | Floor without the `decider.kind === "agent"` condition | AC-1, AC-6 person on `triage` |
  | Review route passes `{kind: "person"}` | AC-6 agent, AC-6 RL-21 |
  | Remote route passes `{kind: "person"}` | AC-7 |
  | Remove `stage-caps-s2` from `HUB_FEATURES` | AC-10, health-hub AC-11, two m46-ops probes, schemas AC-25 |

  Every code change of the diff has a test that turns red without it.
- Postgres: a throwaway `postgres:16-alpine` container, `MESH_TEST_PG_URL` set. A scratch copy of
  `test/stage-caps-s2-rl50.test.ts` (not committed) redirected the kit's `HubStore.open(":memory:")` to a
  fresh Postgres database per test: 13 of 13 pass. The change adds no store method, table or SQL, so
  SQLite and Postgres run the same code path; the run confirms it.

## What was checked and holds

- **The request's acceptance.** S2 under a list with S2 is accepted (AC-3 at L3: accept and defer;
  AC-4 at L4: dismiss). S1 is refused (AC-6, AC-7). S2 under a list without S2 is refused with the old
  text (AC-5).
- **L3 and L4.** The hub has no level (`grep level src/hub/service.ts` finds the share level only). D-1
  maps L3 to `may_set: [accepted, deferred]` and L4 to `may_set: [accepted, deferred, dismissed]`, with
  `may_decide: [S2, S3, S4]`. This is correct while the mesh-ai:ADR-0044 amendment gives S2 the same
  dispositions per level as S3 and S4. AC-3 also proves that the L3 `may_set` refuses `dismissed`.
- **Older hub.** The request says an older hub refuses S2 in the list. It does not: the red-before-build
  run shows 0.1.70 passes AC-3 and AC-4. The spec states this (F-3, Rollout) and makes the gate a client
  rule. The feature still matters, because only a hub with `stage-caps-s2` enforces the S1 floor.
- **The S1 floor on every agent path that has `may_decide`.**
  - Review route (`src/hub/service.ts:1757`): `capped` is true when `may_decide` is set; the check runs
    after the `may_set`, `deferred`, twice and run-set checks and before the overrule guard, so a
    suspended agent's S1 record is refused with 422 and is not stored. `current` is undefined only when
    the fp is not in the run set, which is already a problem.
  - Remote route (`:2469`): every disposition passes `stageCapProblem` with the decider. A suspended
    decider gets 409 first.
  - The decider comes from `deciderOf` (`:1689`): agent when `runHeld` (declared `mode: headless`, or an
    accepted headless offer held by a `print` session). AC-6 covers the RL-21 case.
  - A debrief is never offered (`:1004`, `:1077`), its holder is its assignee only, and `mode: debrief`
    excludes `mode: headless`; so no agent holds a debrief record or `mesh_dispose`.
  - The overrule, the revert and `mesh items reopen` are person actions and are unchanged.
  - `auto_accept` keeps `S3`/`S4` and `AUTO_ACCEPT_RULE` (AC-2 parses `["S2"]` and gets the old text;
    AC-8 SLA leaves S2 `confirmed`).
  - Plan time: `decides_for` already needs `mode: headless` (`src/core/policy.ts:103`), so the
    `mode === "headless"` check covers every `decides_for` step.
- **Order.** The floor comes after the list check, so a list without S1 keeps the old text (AC-6, "S1 not
  in the list keeps the list text").
- **Feature.** `stage-caps-s2` is in sorted place in `HUB_FEATURES`; the three pinned lists
  (`health-hub`, `m46-ops`, `schemas`) are updated.
- **Docs.** `scheduled-reviews.md` (table row, Deputy example comment), `concepts.md` (Stage caps),
  `operations.md` (feature list, 0.1.71 line) say the same as the spec. No `docs/events.md` change is
  needed.
- **Presets.** `grep -rn may_decide --include='*.yaml'` over the workspace (2026-12-18): no file lists S1.
  Two mesh-ai worktree presets (`mesh-ai-wt-B-392`, `deputy-finding-*-s2.yaml`) list `[S2, S3, S4]`;
  they are the client side and are valid here.
- **Commits.** Each commit ends with the two required trailer lines. No version bump; the spec ships
  0.1.71 with RL-51.

## Findings

No major finding.

### N1 (minor): S1 is still open to an agent stage without `may_decide`

The task asks that S1 never be applied by a non-person on any path. On this branch that is true only for
a stage that declares `may_decide` (D-2). A headless stage without `may_decide` can still set every
disposition of its `may_set` on an S1 item: for example the validate stages (`may_set: [confirmed,
dismissed]`) dismiss S1 items today, and a stage with `accepted` in `may_set` and no `may_decide` accepts
them. The spec states this in Out of scope and puts the duty on the client ("the client MUST always send
`may_decide` on a Deputy stage"). The request asks for the floor only under a severity list, so this is
not a defect of the diff. Tell mesh-ai in the B-393 hand-back that the gateway must never send a Deputy
stage without `may_decide`, because the hub does not stop it.

### N2 (minor): the audit agent sets the severity that the floor reads

The floor reads the item row's current severity. A later raising record of the audit overwrites it
(`src/hub/service.ts:1817`, `severity: it.severity`). So an audit run that re-rates an S1 item to S2
makes the item decidable by a Deputy stage with S2 in its list. This is the trust model of RL-31 (the
agent rates; the cap reads the rating), not a new path, but the spec does not say it. Add one sentence to
Out of scope, or record it in the mesh-ai Deputy notes.

### N3 (minor): F-7 count is stale

F-7 says 172 preset files list `may_decide`. The grep of 2026-12-18 finds 36 lines (34 with `[S3, S4]`,
2 with `[S2, S3, S4]`). The conclusion (none lists S1) still holds. Correct the number or drop it when
the spec is next edited.

## Verdict

APPROVED. 0 major, 3 minor. `corepack pnpm check` is green, each RL-50 test is red before the build and
red again under the matching mutation, the hub tests pass on SQLite and Postgres, and no agent decider can
apply an S1 disposition on a stage with `may_decide` on the review route or the remote route.
