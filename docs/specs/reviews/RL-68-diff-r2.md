Author-role: reviewer
APPROVED

# RL-68 diff review, round 2 (cap round)

- Diff: 788a15f..c16fbf0 against docs/specs/RL-68.md as amended in the same commit.
- Result: 0 BLOCKING, 2 NON-BLOCKING open (N5, N6). B1, B2 and N1 to N4 are closed, B1 with the remainder in N5.
- Line numbers are those of c16fbf0.

## Checks run

- Full `vitest run`: 5377 passed, 1 failed, 129 skipped (the Postgres legs among them). The failure is `test/cli.test.ts` "mesh setup > creates a private config…", a 5 s timeout; this diff does not touch that code. Run alone, the test passed.
- `tsc --noEmit -p .`: exit 0.
- Two throwaway tests (deleted) for the reproductions below.
- Not run: the Postgres legs, a real headless run, a concurrent test.

## Round 1 findings

- **B1: closed, with the remainder in N5.** `spotDecide` takes the agent from `held.policy.agent` (src/hub/service.ts:7652-7657). A step planned as `checker` now gets: `git.example.com/team/alpha/checker` 409 `self-check`; `alpha/deputy` 403 `not-an-agent`; empty key 403 `not-an-agent`. The item-history and suspension checks use the planned key.
- **B2: closed.** After `alpha/deputy` disagrees, an `agree` from the same agent and from a second agent both give 422 "it waits for a person". A second agent's `disagree` replaces the advice and the sample stays blocked for agents. The person can still close it.
- **N1: closed.** The limit is in docs/guide/concepts.md.
- **N2: closed.** `decideReview` answers 409 `not-a-review` for a spot check and names the right route.
- **N3: closed.** When an agent gives the last verdict, the record's decider is that agent (reproduced).
- **N4: closed.** The docs/events.md row and the health sentence in concepts.md are correct.

## `decideReview` refusing a spot check

It breaks no flow found. In this repo only the route at src/hub/app.ts:698 calls it, and the RL-29 tests pass. The person's session flow (`mesh_spot_check`, `mesh_review`, `mesh_done`) does not use it. The mesh-ai gateway relays `/decisions` for reviews (`apps/gateway/src/goals/decisions.ts:212`); for a spot check it now gets a refusal, where an empty set used to close the check with open samples. That client must use `spot-verdicts`.

## Open findings

### N5 (NON-BLOCKING): the planned key keeps the letter case and spelling of the step's repo

src/hub/service.ts:7654-7657.

The daemon's key uses the checkout's repo name, which `repoFromRemote` puts in lower case (src/core/repo-id.ts), and `repoMatches` finds a checkout without regard to case. The hub builds the planned key from `repoName(held.repo)` as written. Reproduced with a step whose repo is `/src/Alpha`:

- Planned `deputy`, honest key `alpha/deputy`: 403 `not-an-agent`. A valid deputy cannot check anything. The same follows when the step's repo is a path or an alias whose last segment differs from the remote's name.
- Planned `checker` (the checked agent), key `Alpha/checker`: 200, `decided: [1]`. The self-check misses it.

The second case is a remainder of B1. It is not BLOCKING because it needs both a plan that spells the repo in another case and a false reported key: the key the daemon really sends is refused with 403, so no honest run of the checked agent passes.

Fix, small and worth doing before the release: put the repo segment in lower case in `shortAgentKey`, so all comparisons use one form, and add the `/src/Alpha` case to AC-03. For a path or an alias, say in concepts.md that the step's repo must end in the repo's name.

### N6 (NON-BLOCKING): a doc comment lost its function

src/hub/service.ts:453-457. `shortAgentKey` was put between the RL-28 REQ-REOPEN-8 comment and `reopenable`, so that comment now stands above the wrong constant.

Fix: move `shortAgentKey` and its comment above the RL-28 comment.
