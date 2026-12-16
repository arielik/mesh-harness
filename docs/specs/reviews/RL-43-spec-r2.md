Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-43 spec review, round 2

Scope: `docs/specs/RL-43.md` at 95e9b12 on `feat/status-reads`, against the plan
`docs/plans/2026-12-16-aide.md` (C-2 in section 4, sections 5.3 and 5.5, LC-1 in section 7, the
cycle and the branch table in section 8) and against the code at 95e9b12. Reviewer: cold reviewer,
2026-12-16. Earlier review: `RL-43-spec-r1.md` (2 major, 14 minor). Each r1 finding was checked again
in the code, not taken from the spec's answer table.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `node -e 'JSON.stringify("a\x7f\x9b\u202e\u2028\ufeff\u200b")'`: the output holds U+007F, U+009B,
  U+202E, U+2028, U+FEFF and U+200B raw. The `jsonSafe` set of REQ-SR-6 covers each of them.
- No code changed on the branch; `corepack pnpm check` was not run for this round.

## What was checked and holds

- **Code facts.** Hub routes at `src/hub/app.ts` 268, 400, 434, 527, 550, 638, 657, and
  `/v1/goals/:id/timeline` (449), `/v1/steps/:id/suggest` (606), `/v1/agents?name=` (480). `queryTime`
  at `service.ts:351-359` has the ISO form that REQ-SR-2 quotes. `listSteps` at `service.ts:3790-3793`
  is the two-way `repoMatches` rule; `stuckRows` at `service.ts:5827` is the exact match.
  `team-forbidden` at `service.ts:5884` is in `teamAttention`. `goalOr404` (`service.ts:684`) gives a
  404 with no code, so AC-1's `hub-refused` is right. `step-not-ready` is at `service.ts:2911`
  (`suggestStep`). `rpc` (`hub-link.ts:265-293`) reads the body with `res.json().catch(() => ({}))`,
  marks the link offline only when `fetch` throws, and gives `HubRpcError(401, ...)` for no
  credentials and for a hub 401, as REQ-SR-2 says. `DaemonClient.call` (`client.ts:33-48`) has the 5 s
  timeout and maps every fetch failure to `DaemonUnreachable`; step 4 changes that. `HttpError`
  (`daemon.ts:355`) has no `code`; the final 404 is `{error: "not found"}` (`daemon.ts:2292`).
  `DURATION_RE` is `^[1-9][0-9]{0,5}(m|h|d)$`. `HUB_FEATURES` is at `protocol/hub.ts:1042`.
- **Commands.** No command named `attention`, `questions`, `stuck`, `runs`, `health`, `debriefs`,
  `changes` or `audit` exists today. `HELP_TEXT` has `show` and `next` (`mesh-commands.ts:882-883`).
  The more-line commands exist with `--json`: `mesh ls`, `mesh fleet`, `mesh offers`,
  `mesh pulse ls`, `mesh pulse show <id>`, `mesh items <lineage>`, `mesh agents`.
- **Module boundaries.** `core` may import `protocol` only; `age()` (`core/fleet.ts:6`) and
  `repoMatches` (`core/repo-id.ts:46`) are in `core`. `cli` and `daemon` may import `core`. No name
  that `aide-views.ts` exports collides with an export of `src/core/index.ts`. No rule of
  `.dependency-cruiser.cjs` is broken.
- **Plan coverage.** Every C-2 view, the eight commands, the five `--json` additions and the four
  C-2 codes are there; plan LC-1 AC-1 to AC-9 each map to a spec AC. The additions are in
  "Deviations" and are allowed by the section 4 rule. No product name of a downstream integration is
  in the spec.
- **Safety (5.3, 5.5).** The route and the commands only read. No model. `json` stays the data;
  every `--json` printer escapes the unsafe set.

## Re-check of round 1

| r1 | State at 95e9b12 |
|---|---|
| M1 CLI timeout reads as "not running" | Fixed in the contract (REQ-SR-2 deadline, REQ-SR-7 `DaemonTimeout`, 30 s). The timing holds: a silent hub fails the first call at `hubTimeoutMs` (10 s) < 20 s < 30 s. The tests that prove it have gaps: N5, N6, N7. |
| M2 `--json` writes terminal controls | Fixed. The wrong reason is gone; `jsonSafe` covers U+007F to U+009F and the bidi set (Runs). |
| N1 body that is not JSON | Fixed (step 2, `strictJson`). |
| N2 AC for 502 and pass-through | Fixed (AC-1). |
| N3 attention label | Fixed for the personal form; one team kind has no label (N2 below). |
| N4 two repo matches in `stuck` | Fixed (`/v1/stuck` without `repo`, `repoIs` for both parts). |
| N5 `repoMatches` takes a `Repo` | Fixed (`asRepo`); but `repoIs` is not the whole hub rule (N3 below). |
| N6 local run row | Fixed (`<state>`, `startedAt` else `acceptedAt`, `telemetry.turns`, `since` hub only). |
| N7 more line of `findings` | Fixed. |
| N8 `limit` and headings | Fixed. |
| N9 `cli-help.test.ts` | Fixed (the eight names are added to the list at line 44). |
| N10 `mesh runs --json` offline | Fixed (the whole `json`). |
| N11 ISO form of `since` | Fixed (`parseSince`). |
| N12 bidi and zero-width | Taken. |
| N13 pulse deleted during `audit` | Fixed (AC-14). |
| N14 cross-reference, deviation | Fixed. |

## Findings

### Major

- **M1 - an agent-written step `repo` reaches the text form without `clean`.** REQ-SR-3 cleans only
  "authored strings", and Terms does not list `repo`. The `runs` rows (local and hub) and the
  `debriefs` row print `<repo>` (REQ-SR-3 table). A plan step's `repo` is
  `z.string().min(1)` (`src/protocol/goal.ts:579`) with no character rule; only `TargetRepo`
  (`src/protocol/review.ts:48-53`) refuses control characters, and it is not used for plan steps.
  The hub copies `s.repo` into `DebriefSummary` (`service.ts:2237`) and the stuck rows unchanged. An
  agent writes a plan with `repo: "x\x1b]0;owned\x07\x1b[2J"` through `mesh_plan`; `mesh debriefs`
  and `mesh runs` then write the OSC and CSI sequences raw to the person's terminal, and the aide of
  a later release reads them in `text`. This contradicts C-2 ("control characters removed") and plan
  LC-1 AC-7 for a value that an agent writes. Fix: in REQ-SR-3, every string that a renderer takes
  from a route body passes through `clean` (ids included; for a hub id it is a no-op); the authored
  set only decides which labels go into `authored`. Add to AC-7: a debrief row whose step `repo`
  holds an escape sequence is printed cleaned.

### Minor

- **N1 - a stuck session row says "waits on you" for another person's session.** `GET /v1/stuck`
  is team-wide: `stuckRows` lists every holder's session in `needs_you` with its `user`
  (`service.ts:5845`), and `Stuck.sessions` has `user` (`protocol/hub.ts:1561`). REQ-SR-4 prints
  `waits on you: <needs>` for every stuck session. Fix: `waits on @<user>: <needs>`, or keep only the
  sessions whose `user` is the reader; and say in REQ-SR-4 (and `status.md`) that the stuck part is
  the team's and the attention part is the reader's.
- **N2 - a team attention item of kind `slot-missed` has no source label.** Its text holds the
  pulse title (`service.ts:6003`: `Pulse <id> "<title>" missed its slot ...`), and the item has
  `pulse` but no `step`, `goal`, `question` or `sid`. The rule in Terms ends with `session:<first 8
  of sid>`, so the label is undefined. Fix: add `pulse:<pulse>` before the session step of the rule,
  and say what an item with none of these fields gets.
- **N3 - `repoIs` is not the whole hub rule, and `ready` does not say which rule it uses.** Terms
  calls `repoIs` "the rule of the hub's `GET /v1/steps?repo=R`", but the hub also keeps a step with no
  repo (`!s.repo`, `service.ts:3791`); `repoIs(undefined, R)` (a review step of a pulse with no repo,
  REQ-SR-5) is not defined. `ready` takes `repo`, but the spec does not say whether the route sends
  `repo=R` to the hub (two-way rule) or filters like `mesh next` (one-way, `hub-commands.ts:438`). The
  more line of `ready` is `mesh next --repo R --json`, so the count and the command can disagree. Fix:
  define `repoIs` for a missing repo, and give `ready` the rule of `mesh next`.
- **N4 - `mesh goal show` is not `showCommand`.** REQ-SR-8 puts `mesh goal show <G> --json` and
  `mesh show <G> --json` in `showCommand` (`hub-commands.ts:413`). `mesh goal show` is the `show`
  case of the `goal` command (`hub-commands.ts:283`). Name both places.
- **N5 - the World's `hold` cannot prove the silent-hub case of AC-5.** The World's hub fetch waits on
  `p.hold.until` (`test/helpers/world.ts:309`) and does not listen to `init.signal`, so the link's
  `AbortSignal.timeout(hubTimeoutMs)` never ends the call. A test that uses `hold` gets the read
  deadline (502) and not `offline: true`. Fix: say in Tests that the silent hub is a real HTTP stub
  that holds the reply (the World's fetch then passes the signal on, line 315), or that the World's
  `hold` is changed to reject when `init.signal` aborts.
- **N6 - the CLI timeout has no named seam.** AC-5 says "the test injects a short timeout" for
  `DaemonClient.read`, but REQ-SR-7 and step 4 name no option: the constructor takes only `port` and
  `key` (`client.ts:26`), and the commands build the client themselves. The tester writes tests
  before the code (plan section 8, H4). Fix: name the seam (for example a `readTimeoutMs` option of
  `DaemonClient` reached from `CliEnv`, or an environment variable for tests).
- **N7 - the deadline message has no format below 1 s.** REQ-SR-2 writes `within <n> s` with `<n>`
  "the deadline in seconds"; AC-5 sets a short `readDeadlineMs` and then expects "`within 20 s` (the
  test's deadline in the text)". With 200 ms, `<n>` can be `0.2`, `0` or `1`. Fix: give the rule (for
  example whole seconds rounded up, at least 1), and write the AC with the value the test sees.
- **N8 - `more` is not in the `VIEWS` shape.** REQ-SR-1 lists the entry as `{name, summary,
  phrases[], args, source, command?, authored}` and then defines a `more` field. Add it to the shape
  (an optional field; plan section 4 allows it) or drop it and keep the more line in the renderers.
- **N9 - the more line of `agents` with `id` drops the name.** The Command column gives
  `mesh agents --json`, which lists every agent; the read was for one name. Use
  `mesh agents --name <id> --json` (`roster-commands.ts:22`).
- **N10 - a large `since` is accepted and then refused by the hub.** `since=999999d` passes
  `DURATION_RE`; `now - duration` is negative, and the hub's `queryTime` refuses it (`^\d{1,15}$`)
  with a 400 that has no code, so the read gives 400 `hub-refused` after the CLI accepted the value.
  Fix: send `max(0, now - duration)`.
- **N11 - the unit of the 200-character cut is not given.** A cut in UTF-16 code units can split a
  surrogate pair and leave a lone surrogate before the `…`. Say "code points".
- **N12 - later plan files still name `test/docs-rl43.test.ts`.** The plan's branch table (section 8)
  gives `test/docs-rl43.test.ts` to `feat/aide`. This spec takes that name for `status-reads`.
  "Deviations" should say that the plan's later file names move by one (`docs-rl44` for `aide`, and
  so on), so that the next spec writer does not reuse the file.
- **N13 - AC order.** AC-12 comes after AC-15. Put it in order.

## Verdict

CHANGES_REQUESTED: 1 major (M1), 13 minor. M1 is one sentence in REQ-SR-3 and one line in AC-7. No
owner decision is needed.
