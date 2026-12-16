Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-43 spec review, round 1

Scope: `docs/specs/RL-43.md` at 771496f on `feat/status-reads`, against the plan
`docs/plans/2026-12-16-aide.md` (C-2 in section 4, sections 5.3 and 5.5, LC-1 in section 7, the
cycle in section 8) and against the code at 771496f. Reviewer: cold reviewer, 2026-12-16. There is
no earlier review of this spec.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `node -e 'JSON.stringify("a\x1b[31m\x7f\x9b\u202e")'`: the output holds `\u001b` escaped, and
  U+007F, U+009F (`\x9b`) and U+202E as raw characters (bytes `7f 9b 202e`). See M2.
- No code changed on the branch; `corepack pnpm check` was not run for this round.

## What was checked and holds

- **Code facts.** The hub route lines in "Source" are correct (`src/hub/app.ts` 268, 400, 434, 527,
  550, 638, 657). `team-forbidden` is at `src/hub/service.ts:5884` (the plan's 5864 is stale; the
  spec has the right line). `showCommand` is at `hub-commands.ts:413`, `nextCommand` at 430.
  `HubRpcError` (`src/daemon/hub-link.ts:14`) has no `code` today; the hub error body has `code`
  (`app.ts:701`), so REQ-SR-2 is right to add it. The offline error is `HubRpcError(503, "the hub
  <url> is offline (since hh:mm UTC)", {offline: true})` (`hub-link.ts:257`); the two login messages
  are those of `hub-link.ts:266` and `:286`. `/local/goals` and `/local/debriefs` read the hub
  through `this.link.rpc` with the 409 "not logged in" answer, as the spec says. `HttpError`
  (`daemon.ts:355`) has no `code`; the final 404 body is `{error: "not found"}` with no `code`
  (`daemon.ts:2292`), so the "404 with no `code`" test of REQ-SR-7 does find an older daemon.
- **Shapes.** The ten personal attention kinds are those of `Attention` (`protocol/hub.ts:969`);
  `Stuck` has `needs`, `forMs`, `turns`, `commitAt`, `claimedAt`, `holder`; `OpenQuestion` has
  `fromUser`, `step`, `at`; `PulseHealth` has `enabled`, `schedule`, `lastSlot.state`, `runs.count`,
  `accepted`; `DebriefSummary` has `state`, `items`, `read`, `repo`, `title`; `ChangeEntry` has
  `kind`, `key`, `hash`, `firstSeen`, `source`, `goal`; `RunCard` has `state` (`fired` is a
  `SlotState`), `firedAt`, `goalState`, `items` with the seven counts, `dispositions` and `delta`
  with `slot`, `goal`, `raised`, `new`, `regression`. `GET /v1/pulses/:id` has `steps` only while
  the snapshot instantiates (`service.ts:5041-5048`), as REQ-SR-5 says. `pulseRuns` defaults to
  `trial=exclude` and pages with `next`. A gate is an `approval` item with a `step`
  (`service.ts:4612`); a plan approval has no `step`.
- **Durations.** `DURATION_RE` (`protocol/duration.ts`) takes `30m`, `4h`, `7d`; the hub's
  `queryTime` takes milliseconds or an ISO time, so sending `since` as milliseconds is valid.
- **Module boundaries.** `src/core/aide-views.ts` may import `protocol` and other `core` files
  (`age()` of `core/fleet.ts`, `repoMatches` of `core/repo-id.ts`); `src/cli/status-commands.ts` may
  import `core`; the daemon may import `core`. No rule of `.dependency-cruiser.cjs` is broken.
- **Plan coverage.** Every view of C-2 is in REQ-SR-1; the eight commands, the five `--json`
  additions, the four C-2 codes and the no-daemon line are there. Plan LC-1 AC-1 to AC-9 each map to
  a spec AC. The additions (409 `hub-login`, pass-through of other hub 4xx, `hub-link.ts` in the
  file list, the renumbered docs test) are declared under "Deviations" and are allowed by the
  section 4 rule (additions only). No product name of a downstream integration is in the spec.
- **Safety (5.3, 5.5).** Every route this spec adds or calls is a read; no write route and no model.
  The text form cleans and cuts every authored string and lists its source.

## Findings

### Major

- **M1 - the CLI's 5 s timeout is shorter than one hub call, so a slow or blackholed hub reads as
  "mesh is not running here".** `DaemonClient.call` (`src/cli/client.ts:39`) aborts after 5 000 ms
  and turns any fetch failure, a timeout included, into `DaemonUnreachable`. The hub link waits up
  to 10 000 ms for one call (`hub-link.ts:274`, `timeoutMs ?? 10_000`; `src/up.ts` and `src/main.ts`
  set no `hubTimeoutMs`), and the link becomes `offline` only after that call fails. REQ-SR-7 maps
  "the daemon does not answer" to `mesh is not running here: mesh up`. Scenario: the hub's network
  drops packets (no RST); the link status is still `ok`; `mesh attention` waits 5 s and prints
  `mesh is not running here: mesh up`, exit 1, while the daemon runs. Plan LC-1 AC-5 says a hub
  view then says the hub is offline. The same happens for `audit` over many review pulses (one
  detail plus up to five pages of cards per pulse, 4 at a time) on a slow hub. The World `offline`
  flag (`test/helpers/world.ts:364`) fails at once, so AC-5 passes in the tests and fails in use.
  Fix: give `DaemonClient.read` its own timeout above the daemon's bound (for example 30 s), and/or
  give one read a deadline in the daemon (for example 20 s) after which a hub view answers
  `offline: true` or 502 `hub-unreachable`; state that a CLI timeout on `read` is not "not
  running" (only a refused connection is). Add the case to AC-5 with a hub that does not answer
  (a World or stub hub that holds the reply).
- **M2 - REQ-SR-6's reason for leaving `json` raw is wrong, and `--json` then writes terminal
  controls.** REQ-SR-6 says "`json` is not cleaned (a JSON encoder escapes control characters)".
  `JSON.stringify` escapes only U+0000 to U+001F, `"` and `\`; it leaves U+007F, the C1 range
  U+0080 to U+009F (`\x9b` is the one-byte CSI) and bidi controls such as U+202E raw (Runs above).
  REQ-SR-7 prints `JSON.stringify(json, null, 2)` on stdout for all eight commands, so a question
  text that holds `\x9b2J` or U+202E reaches the person's terminal from `mesh questions --json`.
  The spec's own `clean` treats U+007F to U+009F as unsafe, and AC-7 lists `\x7f` and `\x9b`; the
  stated reason contradicts it. Fix: keep `json` unchanged in the route (AC-7 is right that the
  data is not changed), and make the CLI's `--json` printer write every U+007F to U+009F (and the
  characters of N12, if taken) as `\uXXXX` escapes, which is still the same JSON value. Correct the
  sentence in REQ-SR-6, and add to AC-7: `mesh questions --json` output holds no raw byte of that
  range. REQ-SR-8's five `--json` additions can use the same printer.

### Minor

- **N1 - a hub answer that is not JSON does not become 502.** REQ-SR-2 maps "an answer that is not
  JSON" to 502 `hub-unreachable`, but `rpc` reads the body with `res.json().catch(() => ({}))`
  (`hub-link.ts:283`): a 200 with an HTML page returns `{}`, and the renderer then fails with a
  `TypeError` (500, no `code`). Fix: name the change in Implementation plan step 2 (the link reports
  a body that is not JSON), or say that the renderer checks the shape and answers 502.
- **N2 - no AC for 502 `hub-unreachable` or the pass-through codes.** C-2 lists 502
  `hub-unreachable`; the spec adds `hub-refused` and the pass-through of `step-not-ready`. No AC
  tests them. Fix: add to AC-1 or AC-5 a hub that answers 500 (502 `hub-unreachable`), an unknown
  goal (404 `hub-refused`) and `suggest` on a step that is not ready (409 `step-not-ready`).
- **N3 - the source label of an attention item is not defined.** Terms lists "an attention item
  `text`" as authored (the hub builds it from titles, question texts, `summary` and `parkedReason`,
  `service.ts:4601-4647`), but the label list has no attention kind. The `stuck` rows that quote
  "the item text" have the same gap. Fix: say which label each attention item gets (for example
  `step:<step>`, else `goal:<goal>`, else `question:<n>`, else `session:<8>`), and say that the hub
  run row and the debrief row use `run:` and `step:`.
- **N4 - two repo matches in one `stuck` read.** `GET /v1/stuck?repo=R` keeps a row only when
  `s.repo === R` (`service.ts:5827`), while `GET /v1/steps?repo=R` uses `repoMatches` both ways and
  also keeps steps with no repo (`service.ts:3790-3793`). With `--repo mesh-harness` (a short name)
  the stuck part is empty and the attention part is not. "(the hub's repo match)" hides this. Fix:
  state the two rules, or filter the stuck rows in the daemon with the same `repoMatches` rule and
  read `/v1/stuck` without `repo`. `/v1/steps` without `ready` returns every step of the hub; say
  that this read is the cost of `--repo`.
- **N5 - `repoMatches` takes a `Repo`, not a string.** REQ-SR-5 says the step's `repo` "matches R
  (`repoMatches` of `src/core`)". The function is `repoMatches(repo: Repo, query)`
  (`core/repo-id.ts:46`). Say how the step's string becomes a `Repo` (as `nextCommand` does:
  `{id: s.repo, name: <last path part>}`).
- **N6 - the local run row prints `running` for every run.** `/local/runs` returns `RunFile`s with a
  `state` (`queued` first, `protocol/headless.ts:14`); the row `<step> running <age> <repo>` is
  wrong for a queued run. Fix: `<step> <state> <age of startedAt or acceptedAt> <repo>`. Also name
  the hub run fields: `<turns>` is `telemetry.turns`, the age is of `finishedAt`. And say whether
  `since` filters the local runs too.
- **N7 - the more line of `findings` names a command that fails.** With no `id`, `findings` reads
  the roll-up, and its more line is `… N more: mesh items --json`; `mesh items` with no lineage
  prints its usage and exits 2 (`review-commands.ts:274-277`). For `attention --team` the line
  should say `mesh attention --team --json`. Fix: give the more line per view and form, or drop the
  command for `findings` with no `id`.
- **N8 - `limit` and the grouped attention text.** REQ-SR-3 says "at most `limit` rows"; the
  personal attention text has heading lines. Say whether a heading counts as a row, and that the
  cut keeps the kind order (the newest items of the first kinds win).
- **N9 - AC-8 asks more than the unchanged `test/cli-help.test.ts` checks.** The generic case
  asserts `^usage:` only (`cli-help.test.ts:41`); `usage: mesh <name>` is asserted only for the
  seven names at line 44. Either add the eight names to that list (and change "unchanged" in
  Tests), or reduce AC-8 to `usage:`.
- **N10 - `mesh runs --json` offline is not one value.** REQ-SR-7 says "with `--json`, the local
  `json`"; REQ-SR-2 says `json` is `{hub: null, local: [...]}`. Say which one is printed (the whole
  `json` is simpler and keeps one shape).
- **N11 - `since` "an ISO time" has no form.** The hub accepts only
  `YYYY-MM-DDTHH:MM[:SS[.mmm]](Z|±HH:MM)` (`service.ts:355`). Say that `parseSince` accepts that
  form, so that the CLI, the route and the hub agree and AC-10 can test a bad ISO time.
- **N12 - `clean` keeps bidi and zero-width characters.** U+200B to U+200F, U+202A to U+202E and
  U+2066 to U+2069 can reorder or hide text on the screen (an id that reads as another). They are
  not control characters in the C0 or C1 sense, so the plan does not require it; consider adding
  them to `clean` and to AC-7.
- **N13 - an audit fails when a pulse goes away during the read.** A pulse deleted between
  `GET /v1/pulses` and its detail or runs read answers 404, and the whole `audit` answers 404
  `hub-refused`. Say that a 404 on one pulse leaves that pulse out.
- **N14 - wrong cross-reference and an incomplete deviation.** Status, Rollout: "says so
  (REQ-SR-9)" should be REQ-SR-7. Deviations, Files: the CLI tests are in the new
  `test/status-reads-cli.test.ts`, not in `test/cli.test.ts` as the plan's LC-1 Tests line says;
  record it with the route tests.

## Re-check of earlier rounds

None: this is round 1.
