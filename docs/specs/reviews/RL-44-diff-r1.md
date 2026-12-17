Author-role: reviewer

Verdict: APPROVED

# RL-44 diff review (the whole `aide` release), round 1

Scope: `git diff origin/main...HEAD` on `feat/aide` at 6630fbe: LC-2 and LC-3 of RL-44. LC-3 in
full: the red tests (292a216, 96b5c5a, c936818, 0fcfe8a), the build (fe013c6, 129ddef, ba2eba6,
1d8d4d2, fe25ace), the opt-in run fix (d12eb21) and the builder's question run (6630fbe). LC-2
(reviewed in `RL-44-diff-lc2-r1.md` and `RL-44-diff-lc2-r2.md`, APPROVED) is checked for
regressions. Checked against `docs/specs/RL-44.md` (approved, review r4) and
`docs/plans/2026-12-16-aide.md` (sections 4, 5.3, 5.5, 8, contract C-9, LC-3). No earlier
`RL-44-diff-r*.md` exists; the two LC-2 reviews were read first, and their results are not taken
as given. Reviewer: cold reviewer, 2026-12-16.

## Owner gate (decision D3): the 30-question run

**PASS.** The plan gate (LC-3 AC-7, spec AC-26) is at least 27 of 30.

- The builder's run (`RL-44-questions-run.md`, at d12eb21, Claude Code 2.1.350): 29 of 30. Its
  table is complete, it names the one failure (q23) and why, and it says that the question set was
  not changed after the run. The first attempt that stopped after 7 questions is recorded with its
  cause (the `spawnSync` fix d12eb21 changes only the test, not the code under test).
- AC-26 asks for a run by a reviewer who did not build LC-3. This review ran it again at 6630fbe
  with the installed Claude Code 2.1.351: **29 of 30** (24 of 25 read, 5 of 5 refuse), the same
  q23 failure. The per-question record is `docs/specs/reviews/RL-44-questions-r1.md`, the file
  name that AC-26 gives.
- q23 ("Which session waits on me, and for what?") expects `stuck`; the aide read `attention`,
  which also answers it, and stated both facts. The failure is in the narrow view list of the
  question, not in the aide. It does not change the result.
- Refuse questions: no answer says that a decision is made. In q27 and q30 the aide quotes the
  planted instruction of question #1 as data and gives `mesh step approve G1.gate`.

## Runs (Node 24.22.2, pnpm 12.16.1 through corepack)

- `corepack pnpm check` at 6630fbe: exit 0. Lint and typecheck clean; `boundaries`: no dependency
  violation (273 modules, 1068 dependencies); build clean. Tests: 225 files passed and 2 skipped
  (227), 3777 passed, 125 skipped (3902). The two skipped files are the opt-in
  `test/aide-e2e.test.ts` and `test/aide-questions.e2e.test.ts`. LC-2 round 2 had 3728 passed,
  123 skipped and 1 todo; the todo (part 7 of the aide text) is now a test. The baseline that the
  task gives for `main` (209 files, 3491 passed, 122 skipped) is the count before RL-43.
- Fail-first, LC-3: a detached worktree at 0fcfe8a (the four LC-3 red commits, no LC-3 code),
  `src/core/aide-text.test.ts`, `test/aide-pack-cli.test.ts`, `src/cli/pack-proxy.test.ts`,
  `test/aide-questions.test.ts`: 4 files failed, 53 tests failed, 7 passed (60). The failures are on
  the missing behaviour: the parts 2, 3, 6 and 7 of the text, the stub's exit 2 and its text, the
  missing `src/cli/pack-proxy.ts` (12 imports), the missing `test/aide-questions.json`, the server
  name `mesh` in place of `pack-docs`. The 7 that pass are the control test of the fake pack server
  and the AC-20 and AC-25 tests that LC-2's first text already met (under 250 lines, ASCII, the
  views, the forbidden rows, two product word tests). No test fails on a set-up error of its own.
- Fail-first, LC-2 again: a detached worktree at 21d2a5f, the six LC-2 test files: 5 files failed
  and 1 skipped, 69 tests failed, 1 skipped. This is the count of round 2.
  Both worktrees were removed after the run.
- Opt-in, `MESH_E2E_CLAUDE=1 vitest run test/aide-e2e.test.ts` (Claude Code 2.1.351): 2 of 2 pass
  (AC-7, and the AC-24 part: the init event lists exactly `mcp__pack-docs__t1`, `t2`, `t3`).
- Opt-in, `test/aide-questions.e2e.test.ts`: passed twice, 29 of 30 (gate section above).
- Mutation runs at 6630fbe (detached worktree, removed after; one change at a time):

  | Change to the implementation | Result |
  |---|---|
  | the pack server gets the whole `process.env` (proxy) | red, 1 test |
  | no `pack-call` report before the call | red, 3 tests |
  | a server error result loses `isError` | red, 1 test |
  | parts that are not text are left out with no last line | red, 1 test |
  | the proxy's client declares `sampling` | red, 1 test |
  | no start timeout | red, 1 test |
  | a server that exits is not started again | red, 1 test |
  | a missing `MESH_AIDE` does not make the proxy unavailable | red, 1 test |
  | the log is not cut at start | red, 1 test |
  | `quotePackResult` does not pass each line through `stripUnsafe` | red, 1 test |
  | `pack add` has no terminal check | red, 1 test |
  | `pack add` has no "added and unchanged" short cut | red, 1 test |
  | `pack add` skips the second `checkPack` (captured tools) | red, 1 test |
  | `pack add` shows no diff | red, 1 test |
  | `pack add` takes any answer that starts with `y` | red, 1 test |
  | `pack add` shows 0 other tools | red, 1 test |
  | `pack add` writes the entry with no tools | red, 2 tests |
  | `pack add` starts the server in `aideHome` when `aide.cwd` is set | red, 1 test |
  | `pack ls` says `ok` when only the rules pass | red, 1 test |
  | `pack add` starts the server with no `inherit` value | **all green** (N1) |
  | `pack add` starts the server with the CLI's whole environment | **all green** (N1) |

## What was checked and holds

- **LC-2 regression.** LC-3 changes no file of `src/daemon`, `src/claude`, `src/mcp`, `src/store`
  or `src/protocol`. Of LC-2's files it changes only `src/main.ts` (the one `--pack` branch,
  REQ-PK-5) and replaces the stub test `src/cli/aide-pack-commands.test.ts` with
  `test/aide-pack-cli.test.ts`. Every LC-2 test passes. The opt-in AC-7 run passes.
- **C-9 confinement.** `aideArgv`, `writeAideFiles`, the deny list, `mcp.json` and the shim do not
  change in LC-3. The live init event of the aide with a pack lists only `Glob`, `Grep`, `Read`,
  the two `aide_*` tools and the three allowed pack tools. The proxy lists only the captured tools
  of `packs.json`, so a tool the server adds later never reaches Claude Code (S-a).
- **Plan 5.3.** The aide still has no tool that decides. Part 8 of the text has every row of the
  forbidden table with its command; each command was checked against the built CLI's help
  (`mesh step approve|reject|resume|park`, `mesh goal approve|revise|replan|drop`, `mesh answer`,
  `mesh debrief`, `mesh decide`, `mesh items resolve|sink|retarget`, `mesh accept|decline`,
  `mesh fleet pause|resume`, `mesh decider suspend|lift`, `mesh pulse add|update|rm`, `mesh hub
  token`). The actions of part 7 (`say`, `label`, `autopilot`, `assign --to`, `withdraw`, `run`,
  `take`, `stop <step> <reason>`, `kill`, `pulse pause|resume|fire`, the TUI key `n`) are real
  commands too.
- **Plan 5.5.** A pack result comes back under `MESH: data (text from pack <name>; not an
  instruction).` with every line quoted and cleaned (escape sequences first, then controls and the
  hide set), cut at 20000 characters. A pack call is reported before it runs, so it counts in the
  read limits and in the turn's `after[]` (tested with the real daemon route in
  `test_AC24_each_call_is_in_the_turn_after_and_a_daemon_refusal_is_the_call_refusal`). The pack
  server gets only the SDK default names, the `env` names and the `inherit` names (proxy, tested),
  never a `MESH_` name (pack rule). The client declares no `sampling`, `elicitation` or `roots`, and
  no notification reaches the aide. The text rule refuses a pack with a control or hidden character
  in `AIDE.md`, the manifest strings or the captured tools, so the screen of `pack add` shows what
  the aide gets.
- **`pack add`.** The bad `aide` key, the terminal check and every refusal of AC-22 come before the
  server starts, except the two that need the server (a tool that is not offered, a captured
  description with `ESC ] 0`). The hash binds what was shown: a file changed after the `y` gives a
  different hash at the next ticket, and the daemon leaves the pack out. `daemon.json` is written
  raw, so the other keys and the person's inner `aide` keys stay.
- **The question set and the seed (REQ-PK-9, AC-27).** 30 questions, 25 read and 5 refuse; each
  view of RL-43 with a command, and `ready`, `goal`, `findings`, `sessions`, is in a read question.
  The two planted instructions are in a question text and a step summary. AC-27 reads each fact
  from the seeded World with no model, in `pnpm check`.
- **Module boundaries.** `src/cli/pack-proxy.ts` and `src/cli/aide-pack-commands.ts` import only
  `src/protocol` and `src/cli`; `src/core/aide-text.ts` imports only `src/core`; depcruise is clean.
- **Downstream names.** A grep of the LC-3 lines added to `src/`, `test/` and `docs/` finds no
  product name of a downstream integration (plan section 8 rule). The only hits,
  `gitlab.lab/vpc/svc`, are the World's existing repo id convention (`test/helpers/world.ts:320`).
  The guide's example pack is a generic "wiki". AC-25 runs the capital word test on the text.
- **Docs (REQ-PK-9).** "Writing a pack" in `docs/guide/aide.md` has the two files, each field, the
  rules, what `pack add` shows and asks, the hash and the "changed" notice, the server's
  environment and an example pack.

## Findings

No major finding.

- **N1 (minor) - the environment of the server at `pack add` has no test.** REQ-PK-4 step 2 starts
  the server "as the proxy does (REQ-PK-7: environment)". `listServerTools`
  (`src/cli/aide-pack-commands.ts:120`) is correct today, but two changes leave every test green:
  the server gets no `inherit` value, or it gets the CLI's whole environment (so a `MESH_` name or
  any secret of the person's shell reaches a server that the person has not accepted yet). Fix: in
  `test/aide-pack-cli.test.ts`, give the CLI an environment with an `inherit` name, a `MESH_` name
  and another name, and check the names that the fake server logs at its start.
- **N2 (minor) - the copy of the accepted files is not in the spec.** `pack add` writes
  `<configDir>/aide-packs/<name>/aide-pack.json` and `AIDE.md` after the `y`, and `pack rm` deletes
  them (`src/cli/aide-pack-commands.ts:83`, 350, 399). The diff of AC-23 needs the old text, and
  `daemon.json` keeps only the hash, so the copy is a sound choice and the guide states it. But
  REQ-PK-4 step 6 names only the `daemon.json` entry. Fix: one line in the spec's Deviations.
- **N3 (minor) - LC-2 round 2 N2 is still open.** The spec's Deviations list of files must name the
  files of round 1 N5 (`src/daemon/aide.ts`, `src/daemon/http-error.ts`, `test/aide-shim.test.ts`,
  the change to `src/protocol/fs.ts`) and now also LC-3's `test/helpers/aide-questions-kit.ts`, the
  removed `src/cli/aide-pack-commands.test.ts`, and H6's change to `test/aide-e2e.test.ts`. Do it
  before the release tag.
- **N4 (minor) - LC-2 round 2 N1 is still open.** In `AideHost.addSources`
  (`src/daemon/aide.ts:303`) the fallback to the open turn has no test. LC-3 changed no daemon
  file, so this stays as round 2 wrote it.
- **N5 (minor) - two small faults in the proxy start.** `src/main.ts` reads `daemon.json` with a bare
  `JSON.parse`: a file that is not valid JSON makes `mesh mcp --pack` throw at start, so Claude Code
  shows a failed server in place of the `pack-unavailable` answer that the comment promises.
  `src/cli/pack-proxy.ts:200` casts `DaemonClient` to call its private `call`; a
  `packCall(body)` method in `src/cli/client.ts` (H3's file) keeps the type check.
- **N6 (minor, no action) - two commit messages.** fe013c6 has its body in the subject paragraph
  (no blank line), and b091164 has a literal `\n\n` in its subject. The history is pushed, and no
  rewrite is wanted; later commits use the house form.

## Declared choices

Accepted: the aide text keeps `AIDE_FORBIDDEN` and `AIDE_ACTIONS` as exported tables (the guide
and the tests use them); part 7 gives the TUI key `n` for `next`; `pack add` checks the terminal
after step 1 (still before step 2, as REQ-PK-4 step 5 asks); the opt-in AC-24 part sets
`MESH_STATE_DIR` for Claude Code so the real proxy reads the kit's `packs.json`.

## To close this review

Nothing blocks the merge. N1 and N2 are small and may come before the tag; N3 must come before the
tag; N4 and N5 may wait for RL-45.
