Author-role: reviewer

# RL-32 diff review, round 2

- Reviewer: cold diff reviewer (did not write the code or the spec), 2026-12-06
- Diff: `git diff 36653a4..HEAD` on branch `b315-run-push` (b840789 code, cc5367e spec revision 2; 14 files,
  +182 / -124), against `docs/specs/RL-32.md` revision 2 and round 1 (`RL-32-diff-r1.md`).
- Consumer checked: mesh-ai `specs/161-deputy-backlog-work.md` §3.8 (profile table) and §3.9 (land step under
  `deputy-land`), and the mesh-ai test tree its `pnpm test` runs.
- Cap round: every open finding is marked BLOCKING or NON-BLOCKING.
- Verdict: **CHANGES REQUESTED** (1 blocking finding, 5 non-blocking)

## Checks run

All run in this worktree, one at a time, with `node ~/.cache/node/corepack/v1/pnpm/12.16.1/bin/pnpm.mjs`:

| Command | Result |
|---|---|
| `pnpm exec eslint . --ignore-pattern '.claude/**'` | exit 0 |
| `pnpm typecheck` | exit 0 (`tsc --noEmit && tsc --noEmit -p web`) |
| `pnpm boundaries` | exit 0: no dependency violations (223 modules, 810 dependencies) |
| `pnpm test` | exit 0: 185 files passed, 3285 tests passed, 121 skipped (3406) |
| `pnpm build` | exit 0 |
| `pnpm schemas` | exit 0; `git status --short` empty afterwards |

## Round 1 findings

| # | Resolution | Status |
|---|---|---|
| B1 | push-guard.ts drops `exec` and ends with `exit $?` after the pipeline; a POSIX pipeline's status is its last command's, so the repo's `pre-push` status now stands. AC-04 adds a repo `pre-push` that refuses `release` while the profile allows `release`; the push exits non-zero and the remote has no `release` (this case passes 0 on the r1 tree, so it fails there). The blank-line nit (empty `$input`) was not taken; harmless, git sends no empty push to `pre-push`. | Resolved |
| B2 | The guard is opt-in: only a profile with the key `push` (`push: [...]` or `push: []`) gets it (runs.ts:608-618, REQ-PUSH-5, -10); `push: []` is accepted (schema `.min(1)` dropped) and gives no push right (service.ts:1166, :1242). Runs under profiles without `push` are as in 0.1.48, so `reserve-id.mjs` keeps working; the Decisions, Compatibility and contract sections say so and name `reserve-id.mjs`. See R2-B1 for one sentence of the contract that the change made wrong. | Resolved in code; contract text, R2-B1 |
| B3 | `parseProfile` refuses a pushing profile that extends `propose-via-branch` or allows `Edit`, `Write` or `NotebookEdit` (profiles.ts:213-217); AC-01 covers both; the contract's `deputy-land` extends `read-only+checks` and says spec 161 §3.8 must change. The control covers the named tools only (R2-N1). | Resolved |
| B4 | `headlessGuard` refuses a pushing snapshot unless `goal.ownerId === push.owner` (`run-push-goal-owner`, checked first); every caller (service.ts:975, :1051, :1107, :7719) passes the goal, and an undefined goal fails closed. AC-03 adds `ann`'s goal → 409. The client is unaffected: spec 161 creates the goal through `from-preset` acting for the policy owner (161:255), so the owner is the goal's owner. | Resolved |
| N1 | REQ-PUSH-3 reworded (admin only; non-admin keeps the 0.1.48 403). | Taken |
| N2 | REQ-PUSH-7 and the contract's "Not enforced" bullet name filtered environments and `pnpm turbo` strict mode (not verified). | Taken |
| N3 | Not taken (hub is the authority on the owner). Acceptable: defence in depth only; the hub check is now two-sided (goal and machine). NON-BLOCKING. | Not taken, accepted |
| N4 | REQ-PUSH-5 says "at the start". | Taken |
| N5 | Not taken (all offer paths share `headlessGuard`). Acceptable for the stick/team/pulse paths; the pinned-snapshot read (`goal.profiles[name].push`) stays untested, but it is the same object path the offer uses. NON-BLOCKING. | Not taken, accepted |
| N6 | Not taken. Acceptable; the two lines are unchanged since r1 and read correctly. NON-BLOCKING. | Not taken, accepted |
| N7 | Status records revision 2; `PushBranch` refuses `HEAD` (AC-01). The R2 gate record is still to be written before R3. | Taken |

## New findings

### Blocking

- **R2-B1 (the contract tells the client to give `deputy-build` and `deputy-gate` `push: []`, which breaks their
  test runs).** RL-32.md, "Hub contract consumed by mesh-ai", bullet **Other profiles**: "To make the child
  processes of `deputy-build` and `deputy-gate` push nothing, register them with `push: []`", and two sentences
  later "a profile whose checks run tests that push to temporary bare repos MUST NOT have `push: []` either". Both
  profiles are such profiles: spec 161:346-347 gives `deputy-build` `pnpm test` and `deputy-gate` each `cheap`
  command (`pnpm turbo run build typecheck test`); mesh-ai's root `test` is `turbo run test`, which runs
  `packages/meshctl` `vitest run` (no include filter), which runs
  `src/__acceptance__/spec-0021-git.acceptance.test.ts`, whose sandboxes `git push -q origin …` to a local bare
  remote (:53, :95). Under `push: []` those pushes are refused (or, if turbo's strict env mode drops `GIT_CONFIG_*`,
  the guard silently does not bind and the advice buys nothing). Following the contract's own recommendation
  therefore either reds every build and gate run or gives a false assurance. Fix: delete the recommendation; say
  instead that `deputy-build` and `deputy-gate` cannot take `push: []` while their checks run the repo's tests, so
  their child processes keep the 0.1.48 reach and "only `deputy-land` pushes `develop`" is not enforced by the hub
  for them (the remote's branch protection is the control). Route the same correction to mesh-ai (spec 161:432-435
  claims `run-push` "lets only a run under `deputy-land` push"), as a coupling note, not an edit from here.

### Non-blocking

- **R2-N1 (REQ-PUSH-1 overstates the B3 control).** "so its run cannot change the script that pushes" holds for the
  three named tools only. An `allow` rule such as `Bash(cp *)`, `Bash(tee *)`, `Bash(sed *)`, or a check command that
  writes files, still lets a pushing profile's agent rewrite the script it then runs; `parseProfile` cannot judge a
  Bash rule. For `deputy-land` (`read-only+checks`, one check) it holds. Reword to "MUST NOT … (the hub refuses these
  rules; a profile author MUST NOT add any other rule that writes files)", or similar.
- **R2-N2 (refusal text for `push: []` → `push: [develop]`).** service.ts:1243 chooses "pushes" when
  `existing.push` is set, so an admin adding a branch to a `push: []` profile reads "pushes with @x's credentials"
  instead of "would push". Use `existing.push?.branches.length`.
- **R2-N3 (`push: []` hash change).** Adding `push: []` to an existing profile changes its hash (the snapshot now
  carries `push: {branches: [], owner}`), so pinned goals see a different profile. Expected, but the Compatibility
  section could say it in one clause.
- **R2-N4 (CLI help is dense).** artifact-commands.ts: "With a branch: no Edit/Write, your goals and machines only,
  only you may change it" is accurate; fine as is, noted only because it now carries three rules in one line.
- **R2-N5 (Review history).** Add the round 2 row with this file's verdict.

Sound parts, for the record: the B1 fix and its fail-first test; the guard is opt-in with fail-closed start kept
for guarded profiles; `push: []` admits no push right and an admin may still set it; the goal-owner check precedes
the machine checks and fails closed without a goal; the `deputy-land` sample profile is consistent with the new
parse rule; Compatibility (0.1.48 daemon under `push: []` runs unguarded) is stated.
