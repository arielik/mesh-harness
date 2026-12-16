Author-role: reviewer

Verdict: CHANGES_REQUESTED

# RL-43 spec review, round 3

Scope: `docs/specs/RL-43.md` at ce3a10a on `feat/status-reads`, against the plan
`docs/plans/2026-12-16-aide.md` (C-2 in section 4, sections 5.3 and 5.5, LC-1 in section 7, the
cycle and the branch table in section 8) and against the code at ce3a10a. Reviewer: cold reviewer,
2026-12-16. Earlier reviews: `RL-43-spec-r1.md` (2 major, 14 minor) and `RL-43-spec-r2.md` (1 major,
13 minor). Each r2 finding was checked again in the code, not taken from the spec's answer table.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- No code changed on the branch; `corepack pnpm check` was not run for this round.
- Code reads: `src/protocol/hub.ts` (`Attention` 969, `Stuck` 1558, `TEAM_ATTENTION_KINDS` 1570,
  `TeamAttentionItem`, `RunCard` 1185), `src/hub/service.ts` (personal attention 4595-4650, team
  attention 5970-6017, `stuckRows` 5820-5860, `listSteps` 3786-3793, `queryTime` 351-359),
  `src/daemon/hub-link.ts` (`HubRpcError`, `rpc`), `src/cli/client.ts`, `src/cli/context.ts`,
  `src/cli/hub-commands.ts`, `test/helpers/world.ts`, `test/cli-help.test.ts`,
  `.dependency-cruiser.cjs`.

## What was checked and holds

- **Code facts.** The hub route lines of "Source", `team-forbidden` at `service.ts:5884` (with the
  hub's `code` in the error body, `app.ts:701`), `queryTime` (`service.ts:355`), the two-way rule of
  `listSteps` (`service.ts:3790-3793`), the exact match of `stuckRows` (`service.ts:5827`), the
  `user` of a stuck session (`protocol/hub.ts:1561`, `service.ts:5845`), `DebriefSummary.repo`
  (`service.ts:2237`), `PlanStep.repo` (`protocol/goal.ts:579`), `showCommand` (413), the `show` case
  of `goal` (283), `nextCommand` (430), `HELP_TEXT` and `meshCommands` (`mesh-commands.ts:873`, 894),
  `AGENTS_USAGE` (`roster-commands.ts:22`), `HUB_FEATURES` (`protocol/hub.ts:1042`), `/local/runs`
  and `/local/status` (`daemon.ts:2221`, 2246), `RunFile.state`, `acceptedAt`, `startedAt`
  (`protocol/headless.ts`). `SlotState` has `fired` as a final state, so "the newest fired card" is
  a completed fire. A device token carries the user's roles (`service.ts:3102`), so `team=1` through
  the daemon gives the same 403 as the CLI.
- **`rpc` and the timeouts.** `rpc` marks the link offline only when `fetch` throws, uses
  `AbortSignal.timeout(timeoutMs ?? 10_000)`, gives `HubRpcError(401, ...)` for no credentials and
  for a hub 401, and reads the body with `res.json().catch(() => ({}))`. Step 2 (`strictJson`) and
  step 4 (`DaemonTimeout`, `readTimeoutMs`) change what the r1 and r2 findings asked. The order
  `hubTimeoutMs` (10 s) < read deadline (20 s) < CLI read timeout (30 s) holds.
- **`ready`.** `readyRepoIs` is the filter of `nextCommand` (`hub-commands.ts:439`:
  `!s.repo || repoMatches({id: s.repo, name: <last part>}, R)`), and `mesh next` uses the same
  credentials (`HubClient.from`), so AC-16's first two sentences can be tested.
- **Module boundaries.** `core` imports `protocol` only (`.dependency-cruiser.cjs:9`);
  `aide-views.ts` imports `age()` and `repoMatches` from `core`. `cli` and `daemon` may import `core`
  (lines 15, 18), so `status-commands.ts` and `hub-commands.ts` can use `jsonSafe`, `parseSince` and
  `secondsText`. No rule is broken.
- **Plan coverage.** Every C-2 view, the eight commands, the five `--json` additions, the four C-2
  codes and the no-daemon line are there. Plan LC-1 AC-1 to AC-9 each map to a spec AC. The
  additions are in "Deviations" and are allowed by the section 4 rule. No product name of a
  downstream integration is in the spec.
- **Safety (5.3, 5.5).** The route and the commands only read; no model; no write route is called.
  Every string from a route body is cleaned before it goes into `text`; `json` stays the data and
  every `--json` printer escapes the unsafe set. The forbidden set of 5.3 is not touched.

## Re-check of round 2

| r2 | State at ce3a10a |
|---|---|
| M1 step `repo` without `clean` | Fixed. REQ-SR-3 cleans every string from a route body; AC-7 has the debrief and run row with an OSC and CSI `repo`. No regression found. |
| N1 stuck session "waits on you" | Fixed (`waits on @<user>`; AC-4). |
| N2 `slot-missed` has no label | Fixed in Terms, but AC-16 tests it in the wrong form (M1 below). |
| N3 `repoIs` with no repo; rule of `ready` | Fixed (`repoIs` true for no repo, `readyRepoIs`, `ready` never sends `repo`; REQ-SR-5 does not scope by a step with no repo). |
| N4 `mesh goal show` | Fixed (both places named). |
| N5 World `hold` ignores the signal | Fixed for the silent hub (step 8). The slow-hub case needs one more World change (N1 below). |
| N6 seam for the CLI timeout | Fixed (`readTimeoutMs`, `CliEnv.daemonReadTimeoutMs`). |
| N7 message below 1 s | Fixed (`secondsText`). |
| N8 `more` in `VIEWS` | Fixed (dropped). |
| N9 more line of `agents` | Fixed. |
| N10 large `since` | Fixed (`max(0, ...)`; AC-16). |
| N11 unit of the cut | Fixed (code points; AC-7). |
| N12 later docs test names | Partly. The LC-3 name is wrong (N3 below). |
| N13 AC order | Fixed. |

## Findings

### Major

- **M1 - AC-16 tests a personal attention item of kind `slot-missed`, which does not exist.** The
  personal form has ten kinds and no `pulse` field (`Attention`, `protocol/hub.ts:969`; the builder
  at `service.ts:4595-4650` makes no pulse item). `slot-missed` is a kind of the team form only
  (`TEAM_ATTENTION_KINDS`, `protocol/hub.ts:1583`; `service.ts:6003`, with `pulse` in the item).
  The tester cannot seed the item that AC-16 names, so the AC cannot pass as written, and the r2 N2
  label is not tested. Fix: "A team attention item of kind `slot-missed` (`mesh attention --team`,
  as an admin) has the label `pulse:<pulse>` in `authored`."
- **M2 - the attention label rule names the wrong source for some kinds.** Terms says "The hub
  builds the item `text` from the record that this label names." The code does not:
  - a gate (personal `approval` with a `step`, `service.ts:4612`): the text holds the goal title
    (`Gate <gate> for <goal> "<goal title>" ...`); the rule gives `step:<step>`;
  - a personal `needs_you` item (`service.ts:4647`): the text is the session's repo name or `name`
    and its `needs`, written by the session; the item has `step` when the session holds one, so the
    rule gives `step:<step>` and not `session:<8>`;
  - in the team form, `needs-you-session` (`service.ts:5994`, `step` set when the session holds
    one, the same text) and `pulse-blocked` (`service.ts:6008`: text `Pulse <id> "<pulse title>"
    is blocked by <step>`, item has `step` and `pulse`) get `step:` for a string of a session or a
    pulse.
  `authored` is the source list that plan LC-1 AC-7 asks for and that the aide quotes as the writer
  of the text (C-3 `MESH: data (text written by <source>)`, plan 5.5). A wrong label tells the
  person and the aide that a step wrote what a session or a pulse wrote. Fix: give the label per
  kind (a short table for the ten personal and the team kinds that carry an authored string), or let
  one item add each record whose authored string the hub puts in its text (gate: `goal:<goal>`;
  `needs_you`, `needs-you-session`: `session:<8>`; `pulse-blocked`: `pulse:<pulse>`). Remove the
  sentence that says the text comes from the labelled record, or make it true. Add to AC-16 a
  `needs_you` item of a session that holds a step: its label is `session:<8>`.

### Minor

- **N1 - the World has no seam for two AC cases.** (a) AC-5's slow hub needs "the World's `hold`
  released by a 200 ms timer per call", but `hold.until` is one promise (`test/helpers/world.ts:55`,
  309): once it resolves, every later call goes through at once, so `audit` is not slow after the
  first call. (b) AC-1 needs a hub that answers 200 with a body that is not JSON; the World's
  `fails` always writes a JSON body (`world.ts:310-313`) and no other option changes the body.
  Implementation plan step 8 and "Deviations" name only the signal change. Fix: name both World
  changes (for example `hold.until` as a function called per request, and a reply option that
  writes a raw body), so that the tester (plan section 8, H4) does not have to invent them.
- **N2 - the timer of the read deadline is not named.** The daemon's own timer is `this.after`,
  which uses `DaemonDeps.after` when it is set (`daemon.ts:473`); the World passes `world.after` to
  every daemon when a test sets it (`world.ts:110-111`, 354), for example a fake queue on the clock.
  A deadline on that timer does not fire in such a test. Say that the read deadline uses a real
  timer (`setTimeout` or `AbortSignal.timeout`), as the link's call bound does.
- **N3 - the later spec numbers in "Deviations" are wrong for LC-3, and the plan's "RL-43" gate is
  not mapped.** LC-3 is in the same release as LC-2 (plan section 3, row 2; LC-3 heading "in RL-43,
  release `aide`"), so it takes no docs test of its own. Docs tests are per release (section 8:
  status-reads, aide, aide-session, aide-proposals): `docs-rl43`, `docs-rl44`, `docs-rl45` (LC-4,
  `aide-session`), `docs-rl46` (LC-5, `aide-proposals`). Also, the plan's "RL-43 approved" (section
  3, order row 2) and "The spike (before RL-43 is approved)" (section 6) mean the aide spec, now
  RL-44; say so, so that nobody holds this spec for the spike.
- **N4 - the offline text does not hold the plan's words.** Plan LC-1 AC-5 says the other views
  "say 'the hub is offline'". The link's text is `the hub <url> is offline (since hh:mm UTC)`
  (`hub-link.ts:257`), which does not hold that string. Either record it under "Deviations" (the
  link's message, with the URL) or start the text with `the hub is offline: ` (as `runs` does).
- **N5 - small reference gaps.** Terms cites `src/cli/hub-commands.ts:438` for the filter of
  `nextCommand`; it is at line 439. REQ-SR-1 lists the exports of `aide-views.ts` without
  `secondsText`, which REQ-SR-2, REQ-SR-7 and step 1 put there; add it to the list.

## Verdict

CHANGES_REQUESTED: 2 major (M1, M2), 5 minor. M1 is one AC sentence. M2 is the label rule in Terms
and one more AC case. No owner decision is needed for the content. This is the third round; plan
section 8 gives the spec to the owner after three rounds, so the owner decides if a round 4 runs on
the revision.
