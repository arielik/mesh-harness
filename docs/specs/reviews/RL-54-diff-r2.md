Author-role: reviewer

# RL-49 diff review r2 (cap round): watch a headless run live

- **Diff:** `921f5ab..fa9b5e7` (the builder's answer to r1), read with the whole `fe9085a..fa9b5e7`.
- **Contract:** mesh-ai spec 223 §A, §E and AC-01 to AC-06; `docs/specs/RL-49.md`; r1 (`RL-49-diff-r1.md`).
- **Date:** 2026-12-18
- **Verdict:** APPROVED. This is the cap round, so each open finding is marked. None is BLOCKING.

Run by the reviewer on `fa9b5e7`: `npx vitest run src/core/activity.test.ts test/run-activity-hub.test.ts
src/daemon/runs.test.ts src/cli/tui/tui.test.ts test/watch-cli.test.ts test/relay-daemon.test.ts` passed: 6 files,
129 tests. I also ran a probe script that calls `redactSecrets` of `fe9085a` (the tree before RL-49, the same file as
on `origin/main`) and of `fa9b5e7` on 21 header and assignment strings. The probe is not committed.

## r1 findings

| r1 | State | Evidence |
|---|---|---|
| B1 | **Closed** | `activity.test.ts:61-63`: the test now also rejects `glp` and asserts that the text ends with `[RED…`. If the code cut first, the text would end `glpa…`, so the new assertion would fail. |
| N1 | **Closed** | `service.ts:1435-1441`: `finishedAt` is set only when the report names the current run and comes from the record's machine, the step's holder or an admin. Anyone else gets 403. New test `run-activity-hub.test.ts:76`: bob gets 403, the read stays `running`, ann can still push, and ann's `finished` is accepted. |
| N2 | **Closed** | `runs.ts:773`: no push before `startedDone`. New test `runs.test.ts:217`: a 503 on `started` gives no push, and the next tick pushes `[1, 2]`. |
| N3 | **Closed** | `tui.ts:401-405`: when the state becomes `ended`, the view reads the run file once and takes its exit. The AC-5 test now expects `ended (success)`. |
| N4 | **Closed** | `redact.ts:22`: the JSON form is redacted (new positive row). Prose after a header name is kept (2 new negative rows). |
| N5, N6 | **Closed as recorded** | The `RL-49.md` §Known limits text is accurate and matches r1. |
| N7 | **Closed** | `run-activity-hub.test.ts:222-224` pins 400 `on-behalf-of-required`. The split ACs are recorded in r1 and accepted. |
| N8 | Closed in r1 | — |

## The two side effects the builder named

**(a) An older run that never got `finished` is pruned at `startedAt` + `retention_days` + 1. Accepted.**
The `finished` report of a run that is no longer the step's current run now leaves the record unchanged, and still
answers 200. That record can never be read: the read serves only the current run, and a push for it gets 409. Its
entries (at most 500) are deleted at most one day later than before, on the never-finished branch of the prune that
is already there. REQ-WATCH-2's bound still holds, because the prune deletes the record in both cases.

**(b) A header value under 8 characters (`PRIVATE-TOKEN: abc`) is no longer redacted. Not a regression.**
It is redacted less than in r1's tree, but not less than before RL-49. `fe9085a` gives `PRIVATE-TOKEN: abc` unchanged
with count 0, because the older `ASSIGNMENT` form needs a value of at least 6 characters. In all 21 probe strings,
`fa9b5e7` redacts at least what `fe9085a` redacted, with an equal or higher count. Examples:

```
PRIVATE-TOKEN: abc                      main: unchanged 0           new: unchanged 0
-H "PRIVATE-TOKEN: glpat-abc"           main: unchanged 0           new: [REDACTED] 1
X-Auth-Token: 0123456789abcdef;         main: [REDACTED]; 1         new: [REDACTED]; 1
X-Api-Key: s3cr3tvalue trailing         main: [REDACTED] trailing 1 new: [REDACTED] trailing 1
headers = {'X-Api-Key': 'k3y_1234567'}  main: unchanged 0           new: '[REDACTED]' 1
```

The older forms still run before S4, so any value they redacted is still redacted. The rule "MUST NOT redact less
than before" holds.

## Open findings (cap round: each marked)

**N9 (NON-BLOCKING): the 8-character floor in S4 leaves spec 223's own S4 example in clear. `src/core/redact.ts:22`.**
Spec 223 §A.1 lists `Authorization: token xyz123` as an "Example redacted". With the floor, `xyz123` (6 characters)
is kept. Before RL-49 it was also kept, so this is a gap against the spec's example, not a regression. AC-01 does not
list this row. *Fix:* add it to `RL-49.md` §Known limits, and copy it to spec 223 §A.1 when B-382 is next touched. A
lower floor for a value after a scheme (for example 6) would also close it.

**N10 (NON-BLOCKING): prose that is one word of 8 characters or more is still redacted. `src/core/redact.ts:22`.**
A single word of at least 8 characters at the end of a line still matches the single-token branch. For example
`Authorization: required` becomes `Authorization: [REDACTED]`. This is rare and leaks nothing. Recording it is
enough.

**N11 (NON-BLOCKING): the new 403 can lose a run's end telemetry. `src/hub/service.ts:1437-1438`.**
`own` needs the record's machine or the current holder. `mesh_done` deletes `holderUser` (`service.ts:2834`). Take a
run whose record has `machine: null` (`started` with a person's token): after `mesh_done`, only an admin can report
it `finished`. Anyone else gets 403, the whole report rolls back (the round telemetry, the commit and `run.finished`),
and the daemon treats 4xx as final. Headless runs report with a machine token, so this does not happen in today's
flow. *Fix (later):* also accept `rec.machine === null && round.user === actor.userId`, or apply the 403 only to the
`finishedAt` part.

**N12 (NON-BLOCKING): the TUI reads the exit only once. `src/cli/tui/tui.ts:401`.**
Polling has stopped when the view reads the run file. If the run file does not hold `exit` yet at that moment, the
header stays `ended` without the exit. This is cosmetic.

## New defects

None found beyond N9 to N12. The new `AUTH_HEADER` keeps the value group last and has no quote group, so
`redactValues` rebuilds `prefix[REDACTED]`, and a closing quote after the value is kept (the JSON row shows
`"[REDACTED]"}`). The `finished` path still answers 200 when the step has no record (an older hub's runs, or a report
without RL-49).
