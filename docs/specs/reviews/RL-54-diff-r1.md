Author-role: reviewer

# RL-49 diff review r1: watch a headless run live

- **Diff:** `fe9085a..8ac3b30` (branch `feat/rl-watch`), 40 files.
- **Contract:** mesh-ai spec 223 §A, §E (REQ-WATCH-1 to -5), AC-01 to AC-06. ADR-0025 §Amendment 2026-12-16 (B-382).
  Design review r3 N14 and N15. Harness spec `docs/specs/RL-49.md`.
- **Date:** 2026-12-16
- **Verdict:** CHANGES-REQUESTED (1 blocking finding, 8 non-blocking)

Run by the reviewer: `npx vitest run src/core/activity.test.ts test/run-activity-hub.test.ts src/daemon/runs.test.ts
src/cli/tui/tui.test.ts test/watch-cli.test.ts` on `8ac3b30` passed: 5 files, 69 tests. I also ran a probe script
against `redactSecrets` and `redactCommand` (the results are quoted below). The probe is not committed.

## Blocking

**B1: AC-1 does not prove "redact before the cut". `src/core/activity.test.ts:61`.**
The test checks that the cut text holds none of `glpat`, `abcdefgh` and `pat-`. Put the token at position 595, cut
first and redact second, and the output is `aaaa…aglpa…`. That output holds none of the three strings, so the
assertion passes with the wrong order. I checked this with the probe:

```
cut-first:    aaaaaglpa…
redact-first: aaaaa[RED…
```

This is the case spec 223 AC-01 names ("the token across the cut point gone (redacted before the cut)"). It is also
the reason REQ-WATCH-1 orders the two steps: a cut MUST NOT leave a token prefix. The code is correct
(`activity.ts:93`), but nothing stops a later change from reversing the order.
*Fix:* also assert that `got[2].text` does not contain `glp` and that it ends with `[RED…`. Then show that the
assertion fails when `cutText` and `redactSecrets` swap places.

## Non-blocking

**N1: Anyone with the member role can end any run's activity. `src/hub/service.ts:1435`.**
`finishRunRecord` runs for every `finished` report. A `finished` report without a `round` has no holder, machine or
admin check, so any member can send `{state: "finished", runId}` for any step's current run. 60 s later the run's
machine gets 403 `run ended`. The daemon treats 403 as final (REQ-WATCH-2), so it stops pushing for the rest of the
run. The read also turns `ended` and the TUI and the dashboard stop polling. The `finished` path was already open
before this change. The new part is that an open path now ends a feed that only the run's machine may feed. This is
an availability issue, not a leak.
*Fix (suggested):* set `finishedAt` only when the caller is the record's `machine`, the step's holder or an admin.

**N2: A push can run before the hub has the `started` report. `src/daemon/runs.ts:773`, `:906`.**
`pushActivity` checks `run.startedAt`, but not `end.startedDone`. Suppose `reportStarted` gets a 5xx (retry), for
example during a hub rolling deploy. The push in the same reconcile can still reach the hub. The hub has no run record
yet, so it answers 409, which is final. The run then shows no activity at all, even though `started` succeeds on the
next tick.
*Fix:* return early while `!this.end(run).startedDone`.

**N3: The TUI header does not show the run's exit. `src/cli/tui/tui.ts:408`, `:398`.**
`exit` is copied from the run file once, when the view opens, and the poll does not update it. A run that ends while
someone watches shows `ended` without the exit. Spec 223 A.4 and RL-49 both say "the header then shows the exit".
*Fix:* re-read the run with `client.runs()` when `state` turns `ended`.

**N4: S4 does not catch a JSON-quoted header, and with the `i` flag it catches prose. `src/core/redact.ts:20`.**
(a) `{"Authorization": "Basic dXNlcjpwYXNzd29yZA=="}` comes back unchanged, because the closing quote after the
name blocks the match. This form appears in scripts inside a `Bash` command. A `Bearer` value in the same form is
still caught by S3. (b) The builder added "any case". With the line-start branch in the shared function, this also
redacts prose: `Authorization: the reader rule applies` becomes `Authorization: [REDACTED]`. The same happens in
artifacts and Deputy reasons. Spec 223 B3 asked for high precision in the shared function.
*Fix (optional):* accept `"Name"\s*:\s*"value"`, and keep the line-start branch case-sensitive.

**N5: Some S1 forms are not caught. `src/core/redact.ts:17`.**
These are inside what the spec allows, so they are recorded only:
- `PGPASSWORD=hunter2` (7 characters, below the 8-character minimum)
- `MESH_TOKEN='abc def ghi jk'` (a quoted value with spaces)
- `export GITLAB_TOKEN=$(cat /x)` (correct: no secret)

The N15 widening (a suffix after the keyword) also redacts paths in the shared function, for example
`GITLAB_TOKEN_FILE=/run/secrets/gitlab` becomes `[REDACTED]`. That is safe, but it hides information in artifacts.
Redaction is best effort and the reader rule is the second line, so no change is needed now.

**N6: The local read maps the whole stream on every poll. `src/daemon/runs.ts:865-868`.**
`localActivity` reads and maps all of `stream.jsonl`, and runs `telemetryFromStream`, each time the TUI or
`mesh watch` polls (every 1 s). On a long run that is several MB of JSON parsed every second on the daemon's event
loop. Also, `step=` picks the newest run of the step even when it is still `queued`; the read then says `running`
with no stream.
*Fix (later):* cache the mapped entries per run by byte offset.

**N7: Test granularity. `src/daemon/runs.test.ts`, `src/core/activity.test.ts`,
`test/run-activity-hub.test.ts:153`, `src/cli/tui/tui.test.ts`.**
GATE-1 test quality allows at most one test per named AC. AC-4 is split into 8 `it`s, and AC-1, AC-2 and AC-5 are
each split as well (AC-1 as `it.each` tables). Each `it` covers a case named in the AC, and none duplicates
another, so I do not ask for a merge. The recorder SHOULD state the split. There is one weak assertion:
`test/run-activity-hub.test.ts:210` accepts any status ≥ 400 for a service with no act-for header. Pin the exact
status.

**N8: The builder's list of deviations.**
The builder's report was not among the artefacts I received. Below I judge each deviation of `docs/specs/RL-49.md`
from spec 223 §A that I could find:

| # | Deviation | Judgement |
|---|---|---|
| 1 | S1 name `[A-Z0-9_]*…(_[A-Z0-9]+)*=` (r3 N15) | Accepted: r3 N15 offered it; AC-1 rows added; negatives pass. Side effect in N5. |
| 2 | AC-1: `--password=` not expected unchanged from `redactSecrets` (r3 N14) | Accepted: as r3 N14 directs. |
| 3 | S4 header names "any case" | Accepted for header names (HTTP headers are case-insensitive), with the prose caveat in N4(b). |
| 4 | TUI header without the step title | Accepted: the step id is shown, and the title is not in `RunFile`. The exit is a separate gap (N3). |
| 5 | `mesh watch`: `unknown` exits 1, no id exits 2 | Accepted: the contract does not name these cases, and the choices are consistent with the other `mesh` commands. |
| 6 | Local read: `at` = read time, `turns` added, a non-local `run=` → 404, RL-43 error mapping | Accepted: the stream has no event time. `turns` feeds the header. |
| 7 | Hub cuts again after it redacts again; the `runActivity` fact is true only when the daemon runs headless steps | Accepted: a replacement can make a value longer, and a machine with no runner sends nothing. |

None of these weakens a REQ.

## Checks that pass

- **Mapping:** thinking, a `tool_result` without error, a Grep `pattern`, and Edit/Write content never become an
  entry. An error is its first line only, at most 120 characters. An `mcp__*` or other tool shows only its input key
  names. The `Bash` command uses `redactCommand` and every other value uses `redactSecrets`, each with the daemon's
  literals, before the cut (`activity.ts:28-100`).
- **Hub, second pass:** the hub runs `redactSecrets` again on `text` and `tool`, then cuts again
  (`service.ts:1473-1482`). The AC-2 glpat case covers it.
- **Push authorization:** 404, then 409 (not the current run), then 403 (`machine` null or a different machine),
  then 403 `run ended` after the 60 s grace. `machineId` comes from the token row, not from the body. AC-2 covers each
  case, including a retried `started` from a second machine.
- **Read authorization:** an admin, the goal owner or a goal member can read. A service needs the act-for header
  (`forPerson` required, `admin` kept). Any other caller gets 403 with no entries. AC-3 covers each case.
- **Limits:** at most 100 entries per push and at most 600/100 characters per field (zod strict). Each `seq` is
  stored once, under a row lock in a transaction. The hub keeps the newest 500 and counts the rest in `dropped`. The
  daemon sends the newest 500 in at most 5 calls of at most 64 KiB. `tick()` prunes every 6 h: `retention_days`
  after the run finished, or `retention_days` + 1 after it started when it never finished. The test covers the
  boundary (deleted at 8 days, kept at 1 day).
- **4xx stops the push:** 400/403/404/409 write `stopped` and log one line, which holds the status and the hub's
  message and no entry text. A 401, a 5xx or a network error are tried again. The push never uses the outbox.
  `runActivity: false` sends nothing and makes the sync fact false.
- **Migration 16:** it only adds (`CREATE TABLE/INDEX IF NOT EXISTS`) and backfills nothing. The SQLite and PG
  migrations match, and BIGINT values are read back with `Number()`. `hub-copy` copies both tables. The schema
  version is bumped in the contract tests.
- **TUI and `mesh watch`:** the watch view accepts only its own keys (q/Esc, arrows, PgUp/PgDn, End, Ctrl+C). AC-5
  shows that no mutating client call happens. Polling stops at `ended`/`unknown`, and overlapping polls are
  deduplicated by `seq`. A `print` session with no local run keeps the refusal. `mesh watch` reads `run=` for a local
  run id and `step=` otherwise, and `state: "none"` exits 1. `features:` names `run-watch`.
- `/healthz` lists `run-activity`, and `HUB_API` and OpenAPI list both routes.
