Author-role: reviewer
Verdict: CHANGES REQUESTED

# RL-64 build diff review, round 1 of 2 (2026-12-21)

Reviewed: `git diff 33e5af1..87b8bef` on `audit/a-vocab-2026-12-21` (8 commits, 53 files), against
`docs/specs/RL-64.md` Parts B to E (Part A is RL-66). Cold review: the reviewer did not write this code.

## Checks run by this reviewer

- Cheap check `pnpm check` at 87b8bef (node v24.22.2), exit 0: `eslint .` exit 0; `pnpm typecheck` exit 0;
  `pnpm boundaries` exit 0 (380 modules, 1710 dependencies, no violations); `pnpm test` exit 0, 327 files passed,
  3 skipped (330), 5314 tests passed, 129 skipped (5443); `pnpm build` exit 0; `pnpm smoke:startup` exit 0, every
  line ok. Same numbers as the builder's record in `docs/specs/progress/RL-64.md`.
- `npx playwright test test/e2e-web/dashboard.spec.ts`: NOT RUN to a result. The pinned Playwright wants
  chromium build 1248; this box has 1228 only, so all 3 tests fail at browser launch. A local config with
  `executablePath` set to the 1228 headless shell was not allowed in this session. The builder's record says
  52 passed with that local config, and the spec seen red first. AC-16 to AC-18 still have unit cover in
  `test/needs-you-web-rl64.test.ts` (config, `dashboardUrl`, `/auth/*` unchanged, the route map, the heading).
- Postgres store contract: NOT RUN (no `MESH_TEST_PG_URL`). `pg.ts` `run` returns `rowCount` as `changes`, so
  `deleteSnooze(...) > 0` is correct on Postgres too.

## AC by AC

| AC | Test | Result |
|---|---|---|
| AC-3 | `needs-you-cli-rl64` "mesh needs-you prints what mesh attention prints" (lean and full, `[]`, `--json`, `--team`, offline exit 1) | Pass |
| AC-4 | `needs-you-cli-rl64` AC-4 (one `needs-you` line with summary and alias, no `attention` line, `--help`) | Pass |
| AC-5 | `needs-you-cli-rl64` AC-5 renderer and through the daemon (more line, snoozed line, snoozed tail) | Pass |
| AC-6 | `needs-you-subject-rl64` (every row of the table, team-only keys incl. ISO `slot-missed`, the three malformed keys) | Pass |
| AC-7 | `needs-you-snooze-rl64` AC-7 (reply, personal, team, `/v1/live`, `snoozed: 1`, one event) | Pass |
| AC-8 | AC-8 (team `plan` key hides `approval`; personal `needs_you` hides `needs-you-session`) | Pass |
| AC-9 | AC-9 (`include` both forms; `bogus` 400 `bad-query` on personal, team and live) | Pass |
| AC-10 | AC-10 (clock at `until`: listed again, `snoozed: 0`) | Pass |
| AC-11 | AC-11 (unsnooze lists again, one event; second unsnooze same reply, no event) | Pass |
| AC-12 | AC-12 (bad-key, bad-until past/now/31d, attention-unknown for another member's item and for `ready-unclaimed`, admin by team key, `slot-missed` by its `who`) | Pass |
| AC-13 | AC-13 (act-for, `via` on both events, no header refused, same `Idempotency-Key` one event) | Pass |
| AC-14 | `needs-you-snooze-cli-rl64` (4h, two items exit 2, unknown exit 1, alias, key, default 1d, refusal, unsnooze, bad `--until` with no hub call, ISO, older hub) | Pass |
| AC-15 | AC-15 (`/healthz`, `/health`, `events.md` rows, both API documents) | Pass |
| AC-16 | unit + `e2e-web/dashboard.spec.ts` | Pass (unit); e2e NOT RUN here, see above |
| AC-17 | unit (config, `ftp://x`, `/auth/providers` and `/auth/team/start` equal) + e2e | Pass (unit) |
| AC-18 | unit (source text) + e2e | Pass (unit) |
| AC-19 | `docs-rl64` | Pass, but see finding 2 |

Part C against the approved contract: the routes, body schemas (strict, key 1-300, integer `until`), role
`member`, scope `goals:decide`, act-for required, check order (bad-key, bad-until, attention-unknown), one
transaction with the snooze, the event and the hint, the replace on a second snooze, the replies, the `snoozed`
query on both forms and on `/v1/live`, `limit`/`truncated` after the exclusion, the past-`until` rule, the
feature, the events and the migration (17, SQLite and Postgres, `hub-copy` table) match the spec text.
Changes to existing tests only move pinned numbers (schema 16 to 17, the feature list, the command name in the
more line); none weakens a check.

## Findings

1. **[REQUIRED] Admin rule under act-for is narrower than the contract text and is not recorded**
   (`src/hub/app.ts` the two `forPerson(...)` snooze routes; `src/hub/service.ts` `snoozeAllowed`).
   The contract says an admin may snooze or unsnooze any item of the team form, and that a client (mesh-ai
   B-400) MUST NOT offer it to a member who is not an admin, so it reads as if B-400 offers it to an admin.
   B-400 is the dashboard: it calls through a service token with act-for. `actingFor` keeps only the roles a
   route names in `roles`, and these two routes name none (as `POST /v1/steps/:id/close`, which the spec
   cites). So an admin acting through the dashboard gets 404 `attention-unknown` on another member's item or on
   a `ready-unclaimed` item. Keeping `admin` under act-for is limited by owner decision MESH-OQ-AIOPS-12, so
   the code SHOULD stay as it is. Required: state the narrowing where B-400 will read it: a line in the
   progress file's open points (and in the spec's cross-repo coupling if the spec may get an editorial note),
   and one test line in AC-13 that pins it (a service acting for `root` gets 404 `attention-unknown` on an item
   whose `who` is another member). `docs/guide/auth.md` already describes the narrow rule.
2. **[REQUIRED] README still names the settings row "for you"** (`README.md` line 51: "`c` opens the
   settings (columns, ctx, layout, aide, bell, for you)"). REQ-NYV-20 forbids "For you" as the list's name;
   this is the settings row that RL-66 and `docs/guide/howto.md` call `Needs-you age`. `test/docs-rl64.test.ts`
   misses it because it matches `For you` with a capital F. Fix: write `Needs-you age`; optionally make the check
   catch `\bfor you\)` or the settings list.
3. [SUGGESTION] `src/protocol/hub.ts` `LiveView`: the `dashboardUrl` doc comment sits on the same line as the
   `activity` field (`... text: string }[];  /** RL-64: ...`). Put it on its own line.
4. [SUGGESTION] The team form's snoozed line is `<k> snoozed: mesh needs-you --team --snoozed`; the spec text
   gives `mesh needs-you --snoozed` only. The `--team` form is the right command for a team read; note it in
   the progress file as the reading taken, or leave it.
5. [SUGGESTION] `schemas/hub-api.openapi.json` describes the new read fields (`snoozed`, `snoozedUntil`,
   `snoozedBy`) only in the `snoozed` query text, because the 200 reply of `GET /v1/attention` and
   `GET /v1/live` is an untyped object there (it was before). Enough for REQ-NYV-16 as written.
6. [SUGGESTION] `scripts/startup-smoke.mjs` measures the lean start of `mesh attention` but not of
   `mesh needs-you`, which is now the main name. `test/needs-you-cli-rl64.test.ts` proves `needs-you` takes the
   lean path; a smoke line would also pin its start time.

## Hard rules

| Rule | Result | Notes |
|---|---|---|
| Scope (mesh-harness only, Parts B to E) | Pass | No TUI label change (RL-66); no other repo touched |
| Spec Approved before code | Pass | R2 by the owner, 98903dd; D2 covers Part C |
| Test per AC, seen red first | Pass | Builder record; one test block per AC; no tautological test found |
| No breaking change | Pass | New fields optional; `mesh attention` kept as alias; older-hub path tested |
| Raw output not committed | Pass | Only source, tests, docs, the e2e hub config |

## Verdict

CHANGES REQUESTED: findings 1 and 2. Both are small; no code change to the hub logic is asked.
