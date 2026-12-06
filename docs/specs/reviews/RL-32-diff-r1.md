Author-role: reviewer

# RL-32 diff review, round 1

- Reviewer: cold diff reviewer (did not write the code or the spec), 2026-12-06
- Diff: `git diff main..HEAD` on branch `b315-run-push` (5 commits, 36 files, +601 / -53), against
  `docs/specs/RL-32.md` revision 1 (spec and diff reviewed together).
- Request: mesh-ai row B-315, owner answer "2 b" of 2026-12-06; consumer mesh-ai `specs/161-deputy-backlog-work.md` §3.9
  (land step under `deputy-land`, `node scripts/deputy-land.mjs <ROW>` pushes `develop` to each push URL of `origin`).
- Verdict: **CHANGES REQUESTED** (4 blocking findings, 7 non-blocking)

## Checks run

All run in this worktree, one at a time, with node v24.22.2 and
`node ~/.cache/node/corepack/v1/pnpm/12.16.1/bin/pnpm.mjs`:

| Command | Result |
|---|---|
| `pnpm exec eslint . --ignore-pattern '.claude/**'` | exit 0 |
| `pnpm typecheck` | exit 0 (`tsc --noEmit && tsc --noEmit -p web`) |
| `pnpm boundaries` | exit 0: no dependency violations (223 modules, 810 dependencies) |
| `pnpm test` | exit 0: 185 files passed, 3285 tests passed, 121 skipped (3406) |
| `pnpm build` | exit 0 |
| `pnpm schemas` | exit 0; `git status --short` empty afterwards (the committed `schemas/` diff is the `runPush` sync field only) |

Extra probe (scratchpad, not in the repo): the generated `pre-push` hook (`installPushGuard`) run directly with
`/bin/sh` (dash) and with bash, an allowed `refs/heads/develop` line on stdin, and an original `pre-push` that exits 7:
the original hook ran with the right arguments and stdin, and the guard exited **0** under both shells (see B1).
`git rev-parse --git-path hooks` honours `core.hooksPath` (`.git/hooks`, then `.husky`, then `/abs/hooks` in a probe
repo), so the forwarding source is correct for husky-style repos.

## AC coverage

| AC | Implemented | Test | Proves the AC? |
|---|---|---|---|
| AC-01 | `PushBranch`, `ProfileFile.push`, `ProfilePush` (src/protocol/goal.ts); `profileSha256`/`profileSnapshot` with `push?` (src/core/profiles.ts:176-184) | `profiles.test.ts` `test_AC01_push_field_and_hash` | Yes; fails on main (no `push` key: strict parse error). |
| AC-02 | `saveProfile` check (src/hub/service.ts:1240-1243), `createdBy` as owner | `run-push-rl32` `test_AC02_push_profile_owner` | Yes for owner vs admin; the non-admin non-owner case is not covered (N1). |
| AC-03 | `headlessGuard` (src/hub/service.ts:1160-1170) | `test_AC03_owner_machine_with_run_push` | Yes for assign; stick, goal-offer and pulse skips and the pinned-snapshot path are not tested (N5). |
| AC-04 | `installPushGuard`, `prePushHook` (src/daemon/push-guard.ts); runs.ts:608-616, :674 | `run-push-daemon-rl32` `test_AC04_only_the_named_branch_as_a_fast_forward` | Yes for refs, tag, non-ff, delete and the forwarded `pre-commit`; nothing tests REQ-PUSH-6's last sentence (forwarding to the repo's own `pre-push` and its status), which is broken (B1). |
| AC-05 | `HUB_FEATURES`, sync `runPush`, `touchMachine` | `test_AC05_healthz_and_fact` | Yes. |
| AC-06 | the three guides | `docs-rl32.test.ts` `test_AC06_docs` | Yes (text presence). |
| AC-07 | — | the checks above | Green. |

## Findings

### Blocking

- **B1 (the repo's own `pre-push` cannot refuse a push; REQ-PUSH-6 not met).** src/daemon/push-guard.ts:40-43:

  ```sh
  if [ -x '<orig>/pre-push' ]; then
    printf '%s\n' "$input" | exec '<orig>/pre-push' "$@"
  fi
  exit 0
  ```

  `exec` as the last element of a pipeline runs in a subshell (dash and bash alike), so it does not replace the
  hook's shell; the pipeline's status is dropped and the script reaches `exit 0`. Probe: original hook exits 7, the
  guard exits 0 under `/bin/sh` → dash and under bash. Every allowed push (exactly the `develop` landing push the
  client relies on) therefore passes even when the repo's own `pre-push` refuses it, which is a silent loss of an
  existing control and contradicts REQ-PUSH-6 ("exit with its status") and the docs ("The repo's own hooks keep
  running"). Fix: `printf '%s\n' "$input" | <orig>/pre-push "$@"; exit $?` (or `exec <orig>/pre-push "$@" <<EOF`
  heredoc of `$input`), and add an AC-04 case with an original `pre-push` that exits non-zero on an allowed ref (the
  push must fail, the remote unchanged), which fails on the current tree. Also send no blank line when `$input` is
  empty (`[ -n "$input" ] && printf …`).

- **B2 (every-run guard breaks the client's existing and planned headless pushes; Compatibility and the client
  contract do not say so).** REQ-PUSH-5 puts the guard on every run and REQ-PUSH-10 names the change in one clause,
  but the consequences for the consumer are not stated and the contract section ("under `deputy-build`,
  `deputy-gate` or any profile without `push`, every such push is refused", RL-32.md:155-156) reads as if that were
  only a gain:
  - mesh-ai's `scripts/reserve-id.mjs` reserves an id by pushing a ledger commit to `develop`
    (`execFileSync(GIT, [... "push", "--quiet", "origin", \`${commit}:refs/heads/${target}\`])`, mesh-ai
    scripts/reserve-id.mjs:410). It runs today inside headless runs: the `backlog-filer` agent (mesh-ai
    .claude/agents/backlog-filer.md:22, run under the registered profile `backlog-filer` by the CI routine presets,
    e.g. apps/gateway/test/fixtures/spec-0108/routine-ci-literal.yaml:2) and spec 161's own `deputy-spec` profile
    (`node scripts/reserve-id.mjs spec *`, `… backlog *`, mesh-ai specs/161-deputy-backlog-work.md:345; AC-03 at
    :544 depends on that push). Under 0.1.49 these runs fail with `mesh: this headless run may not push`, and giving
    them `push: [develop]` would let spec and triage runs fast-forward `develop` too, which spec 161 §3.9 is built to
    prevent.
  - `core.hooksPath` from the environment applies to every repository the run's processes touch, not only the
    worktree: tests that create temporary repos and push to a local bare remote (mesh-ai
    packages/meshctl/src/__acceptance__/spec-0021-git.acceptance.test.ts:53, :95; this repo's own test helpers) fail
    inside a guarded run, and the worktree repo's forwarded hooks run inside those temporary repos.

  Fix: (a) state both effects in §Compatibility and in the "Hub contract consumed by mesh-ai" section, naming
  `reserve-id.mjs` as the known affected path; (b) give the client a way to keep id reservation working without
  granting `develop` (for example let `push` name the guard's scope only for the worktree's own `origin` remote, or
  route the decision back to mesh-ai as an open question before the release), and record which one the client will
  use. The release must not ship while the client's existing `backlog-filer` routine would break silently.

- **B3 (the contract's sample `deputy-land` profile lets the run rewrite the script it is allowed to run).**
  RL-32.md:141-146 and :159-160 present "the profile allowing only the land script, and the land script's checks" as
  controls that stay. The sample profile `extends: propose-via-branch`, whose settings allow `Edit`, `Write` and
  `Bash(git commit *)` (src/core/profiles.ts:44-52). A land run can therefore edit `scripts/deputy-land.mjs` in its
  worktree and then run the allowed `node scripts/deputy-land.mjs <ROW>`: node loads the edited file before the
  script's own detached checkout of `origin/develop` (spec 161 §3.9 step 5), so arbitrary code runs with the owner's
  credentials and the guard (REQ-PUSH-6) still admits any fast-forward of `develop`. The guard limits the ref, not the
  content, so the profile is the only content control and it does not hold. Fix: the contract's profile adds
  `deny: [Edit, Write, NotebookEdit, "Bash(git commit *)"]` (or extends `read-only+checks`, which also drops the
  daemon's `mesh/<slug>` side effect, RL-32.md:161-162), and the section says explicitly that a pushing profile MUST
  NOT allow the run to edit the files its checks execute; consider making the hub refuse `push` on a profile whose
  settings allow `Edit` or `Write`.

- **B4 (who starts a pushing run is not checked).** `headlessGuard` checks the machine's owner and `runPush`
  (src/hub/service.ts:1167-1170) but not who owns the goal or who offers the step. `assign` without `via` resolves any
  machine (`resolveTarget(actor, req.to, { owner: undefined, … })`, service.ts:1046) and AC-03's own test has `ann`
  assign her goal's step under `bob`'s profile `land` to `bob`'s machine with 200 (test/run-push-rl32.test.ts:42-51).
  So any member whose offers the owner's daemon accepts (accept policy, or a manual accept of an offer that looks
  like any other) can run a step of their own goal, with their own title and params, under the owner's pushing
  profile, and push with the owner's credentials; combined with B3, any fast-forward content. The spec's rationale
  ("a push to `develop` happens only with the credentials of the person who wrote the rule", RL-32.md:119-121) holds
  for credentials but not for intent. Fix: REQ-PUSH-4 also requires the step's goal owner to be `push.owner` (and, on
  assign, the actor or the person a service acts for), with a code such as `run-push-not-owner-goal`; the client's
  gateway already creates the land goal for the policy owner, so it is unaffected. Add the case to AC-03.

### Non-blocking

- **N1 (REQ-PUSH-3 vs code for a non-admin).** A non-admin who is not the creator hits the older check first and gets
  `403` without `code` ("belongs to @…; an admin may replace it", service.ts:1237-1239), not `403 push-profile-owner`
  as REQ-PUSH-3 says ("a save … by anyone but its creator"). Either reword REQ-PUSH-3 ("by an admin who is not its
  creator") or order the push check first; add the case to AC-02.

- **N2 (REQ-PUSH-7 misses environment-filtering tools).** The guard lives in `GIT_CONFIG_*`; any tool that starts
  tasks with a filtered environment drops it without any intent to evade: `env -i`, `sudo`, containers, and probably
  Turborepo's default strict env mode (turbo 2.x; mesh-ai pins `turbo ^2.3.3` and its `turbo.json` declares no
  pass-through), which the client's `cheap` command `pnpm turbo run build typecheck test` uses under `deputy-build`,
  `deputy-gate` and `deputy-land` step 7. Verify turbo's behaviour and list "a process started with a filtered
  environment" in REQ-PUSH-7, the docs paragraph and the contract's "Not enforced" bullet. The Terminology's "keeps
  the run's environment" covers it formally, but the contract sentence "every `git push` of the run's process tree"
  (RL-32.md:153) reads wider than it is.

- **N3 (daemon trusts the snapshot's owner).** The daemon installs `push.branches` from the offer
  (runs.ts:543) without checking `push.owner` against its own user. A one-line defence in depth (refuse, or install
  an empty list, when `push.owner` is not this daemon's login) would keep a hub bug or a mis-pinned snapshot from
  granting push rights on the wrong machine.

- **N4 (hooks added after start are not forwarded).** `installPushGuard` lists the hooks folder once
  (push-guard.ts:55). A run whose `pnpm install` installs hooks (husky `prepare`) sees them ignored for the rest of
  the run, because `core.hooksPath` from the environment outranks the repo's config. State it in REQ-PUSH-5 or
  forward every standard hook name with an `[ -x ] || exit 0` check at call time.

- **N5 (AC-03 coverage).** Only the assign path is tested. REQ-PUSH-4 also claims the stick, goal-offer and pulse
  paths skip and that a goal with `profiles` reads the pinned snapshot (incl. `push`); one pulse or pinned-goal case
  would prove REQ-PUSH-2's "`goal.profiles` MUST carry `push`".

- **N6 (`GIT_CONFIG_COUNT` handling untested).** push-guard.ts:66-68 appends after the daemon's own count, which is
  right (the last `core.hooksPath` wins), but no test sets a daemon `GIT_CONFIG_COUNT`; a malformed value silently
  becomes index 0 and overwrites the daemon's key 0. A small unit test of `installPushGuard(…, env)` would pin both.

- **N7 (spec housekeeping).** §Status is "Draft … revision 1"; the R2 record (or the park) belongs there before R3.
  `PushBranch` admits `HEAD` (`refs/heads/HEAD`); refusing it costs one negative look-ahead.

Sound parts, for the record: the stdin parsing (`read -r` over a heredoc of the captured input; values are not
re-expanded), single-quote quoting of every path (`sh()`), the all-zeros test (`*[!0]*`, any length, so SHA-256
repos too), the fast-forward test (`merge-base --is-ancestor`, fails closed on an unknown remote sha), tags and
deletions refused, the fail-closed start (rev-parse failure or install error → `notStarted`, runs.ts:609-616), the
hash keeping 0.1.48 values for profiles without `push`, the owner check against admins, storage in the JSON value
(no migration), and the stated downgrade behaviour.
