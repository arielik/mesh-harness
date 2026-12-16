Author-role: reviewer

Verdict: APPROVED

# RL-43 spec review, round 4

Scope: `docs/specs/RL-43.md` at d8d9416 on `feat/status-reads`, against the plan
`docs/plans/2026-12-16-aide.md` (C-2 in section 4, sections 5.3 and 5.5, LC-1 in section 7, the
cycle and the branch table in section 8) and against the code at d8d9416. Reviewer: cold reviewer,
2026-12-16. Earlier reviews: `RL-43-spec-r1.md` (2 major, 14 minor), `RL-43-spec-r2.md` (1 major,
13 minor) and `RL-43-spec-r3.md` (2 major, 5 minor). Each r3 finding was checked again in the code,
not taken from the spec's answer table.

## Runs (Node 24.22.2)

- `git pull --ff-only`: up to date.
- `git diff --stat 9ebec0a..HEAD`: only `docs/specs/RL-43.md` changed since round 3. No code changed
  on the branch; `corepack pnpm check` was not run for this round.
- Code reads: `src/hub/service.ts` (`attentionFor` 4594-4650, team attention 5927-6017,
  `stuckRows` 5815-5865, `listSteps` 3786-3793, `queryTime` 353-357, `team-forbidden` 5884,
  `heldBy` 9284), `src/hub/app.ts` (`onError` 701), `src/protocol/hub.ts` (`Stuck`,
  `TEAM_ATTENTION_KINDS`, `TeamAttentionItem`), `src/protocol/session.ts` (`Needs`),
  `src/core/session-state.ts` (`needsLabel` 655), `src/core/offers.ts` (`machineName`),
  `src/daemon/hub-link.ts` (`HubRpcError`, `rpc`, `offlineError` 255-258), `src/daemon/daemon.ts`
  (`HttpError` 355, `after` 473, link `timeoutMs` 500, local routes 2221-2285),
  `src/cli/hub-commands.ts` (283, 413, 430, 439), `src/cli/roster-commands.ts:22`,
  `test/helpers/world.ts` (55, 110-111, 309-313, 354, 362), `test/cli-help.test.ts`,
  `src/protocol/duration.ts`, `.dependency-cruiser.cjs`.

## What was checked and holds

- **Attention label table (r3 M2).** Each row was checked against the text that the hub writes:
  - personal plan `approval` and team `plan`: goal title only;
  - gate: `Gate <policy.gate> for <goal> "<goal title>"`;
  - `question` and `hub-question`: `<fromUser> asks: <text>`;
  - `offer`, `debrief_overdue`, `debrief`, `ready-unclaimed`: step title; `failed`: `summary`;
    `parked`: `parkedReason`;
  - `needs_you` and `needs-you-session`: session repo name or `name`, then `needsLabel`, which
    holds `lastMessage` for a question;
  - `slot-missed` and `pulse-blocked`: pulse title;
  - `paused`, `stalled`, `stuck-step`, `stuck-session`: ids, user names and numbers.

  The labels follow the writer of the text, not the item fields, as r3 M2 asked. A kind that is
  not in the table gets `attention:<kind>`, and its text is still cleaned.
- **AC-16 (r3 M1).** It now names a team `slot-missed` item, which the hub makes
  (`service.ts:6003`, with `pulse`). The Tests line seeds a pulse with a missed last slot. The
  `needs_you`, gate and `paused` cases match the table and can be seeded.
- **World seams (r3 N1).** Step 8 names `hold.until` as a function run per call, and
  `rawReplyOnce`. The slow-hub case of AC-5 works with them: `/v1/pulses` alone takes 200 ms, and
  the detail reads that follow pass the 300 ms deadline. Each call stays below the World's
  `hubTimeoutMs` of 500 (`world.ts:362`), so the link does not go offline. The silent hub (hold
  never released) ends at 500 ms through the link's `AbortSignal.timeout`. `rpc` then marks the link
  offline and throws the 503 `offline` error (`hub-link.ts:276-278`), so the read answers with
  `offline: true`, as AC-5 says.
- **Read deadline timer (r3 N2).** REQ-SR-2 names a real timer and says why `this.after`
  (`daemon.ts:473`) is not used.
- **Deviations (r3 N3).** Docs tests per release (`docs-rl44` for `aide`, `docs-rl45`,
  `docs-rl46`). The plan's "RL-43 approved" and the spike gate are mapped to RL-44.
- **Offline text (r3 N4).** The text starts with `the hub is offline: `, which holds the words of
  plan LC-1 AC-5.
- **References (r3 N5).** `hub-commands.ts:439` and `secondsText` in REQ-SR-1 are correct.
- **Other code facts, checked again.** These hold:
  - `queryTime` accepts the ISO form of REQ-SR-2;
  - `DURATION_RE` accepts `999999d`, and `max(0, ...)` makes it 0;
  - the hub error body carries `code` (`app.ts:701`);
  - `HttpError` and `HubRpcError` have no `code` today, so the spec adds it;
  - a stuck session can be on a `paused` step (`heldBy` accepts `paused`), so a step in both parts
    of AC-4 can be seeded.
- **Module boundaries.** `aide-views.ts` imports `core/fleet.ts` (`age`, line 6) and
  `core/repo-id.ts` (`repoMatches`, line 46) and `protocol`; `core` may import only `protocol`
  (`.dependency-cruiser.cjs:9`). `daemon` and `cli` may import `core` (lines 15, 18). No rule is
  broken.
- **Plan coverage.** These match the plan:
  - the C-2 `VIEWS` shape and view list, the route reply, the four C-2 codes, the eight commands,
    the five `--json` additions and the no-daemon line;
  - plan LC-1 AC-1 to AC-9, each in a spec AC.

  The additions (`hub-login`, pass-through codes, timeouts, `jsonSafe`, files) are in "Deviations",
  as the section 4 rule asks. No product name of a downstream integration is in the spec.
- **Safety (5.3, 5.5).** The route and the commands only read. They start no model and call no
  write route. Every string from a route body is cleaned before it goes into `text`. `json` stays
  the data, and every `--json` printer escapes the unsafe set. The changes of this round do not
  weaken any of this.

## Re-check of round 3

| r3 | State at d8d9416 |
|---|---|
| M1 AC-16 tests a personal `slot-missed` item | Fixed. AC-16 uses the team form, as an admin. |
| M2 the attention label names the wrong source | Fixed. The Terms table matches the hub's texts (see above). Two small gaps remain at the edge of the rule (N1, N2 below); neither gives a wrong writer for an authored string. |
| N1 World seams | Fixed (step 8, AC-1, AC-5, Tests, Deviations). |
| N2 timer of the read deadline | Fixed. |
| N3 later docs test names; plan "RL-43 approved" | Fixed. |
| N4 offline text | Fixed. |
| N5 small reference gaps | Fixed. |

## Findings

### Major

None.

### Minor

- **N1 - two small errors in the authored set.** (a) Terms lists `needs` as an authored string,
  but a session's `needs` is the enum `Needs` (`permission`, `question`, `dialog`, `input`,
  `protocol/session.ts:8`), and so is the `needs` of a stuck session row. The authored part of a
  `needs_you` text is `lastMessage` (through `needsLabel`, `session-state.ts:660`), which Terms
  already lists. (b) The last row of the label table says that `offer_expired` holds "ids, user
  names, numbers only". Its text, and the text of `offer`, also holds the machine name
  (`machineName`: the nickname, else the hostname, `core/offers.ts:9`). The nickname is a short
  lowercase name (`protocol/hub.ts:135`), and every string is cleaned, so nothing unsafe gets
  through. Fix: remove `needs` from the authored set, and write "ids, user and machine names,
  numbers" in the last row.
- **N2 - the label of a row that prints no authored string is not clear.** Terms gives a label to a
  stuck session row (`session:<8>`) and to a stuck step row (`step:<step>`), and the table applies
  to "the attention rows of `stuck`". REQ-SR-2 says that `authored` lists the labels of the authored
  strings in `text`. But REQ-SR-4 writes a stuck step row, a stuck session row (when N1 (a) is
  fixed), a `paused` row and a gate row (`waits for your gate decision`) with no authored string.
  The renderer writer cannot tell if these rows add a label. Fix: say that a row adds the labels of
  the authored strings that it prints. A `stuck` gate or `paused` row and a stuck step row add
  none. A `parked` or `failed` row adds `step:<step>`.
- **N3 - the `stuck` parked and failed rows repeat their prefix.** REQ-SR-4 writes
  `parked: <the item text>`. The item text is already `<step> is parked: <reason>`
  (`service.ts:4630`), so the row reads `parked: G1.a is parked: <reason>`, and a failed row reads
  `failed: G1.a failed: <summary>`. Fix (optional): print the reason (`parkedReason`, `summary`)
  in place of the item text. These fields are in the team item as `reason`, but not in the personal
  item, so the renderer must take the part after the first `: `. Or keep the item text and drop the
  prefix.

## Verdict

APPROVED: 0 major, 3 minor. All findings of rounds 1 to 3 are fixed, and the repairs of round 3
caused no regression. The minor findings can be fixed in the spec before the build starts, or by
the builder with a note in the spec. None of them changes a contract of the plan. The spec's Status
line is set to "Approved (2026-12-16)" in this commit.
