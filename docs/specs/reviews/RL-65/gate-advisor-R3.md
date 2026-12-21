Author-role: gate-advisor

Verdict: APPROVE
Gate: R3
Row: RL-65 (mesh-harness, diff `git diff origin/main...1e96352` on `audit/b-runs-2026-12-21`, base b80ec56; spec `docs/specs/RL-65.md`)
Conditions reported false: D4 (false in form: changed hub API)
Date: 2026-12-21
Advisor: fresh context, read the artefacts only; I did not write the spec, the code or any review round.

Reasons:
- D1: true in fact. `docs/specs/reviews/RL-65/diff-r2.md` line 1 is `Author-role: reviewer`, `Verdict: APPROVED` at the
  cap round (r2). The r1 BLOCKING finding (a hold that ends inside a pulse slot's window) is closed in 3caab0d: I read
  the fix in `slotStarted` (only a `run.started` after the last `step.offer_withdrawn` with reason `usage limit`
  counts) and in `usageLimited` (the slot loses `startedAt` and the held machine leaves `tried`). The two r2
  findings are NON-BLOCKING.
- D2: true in fact. I ran the repo's full cheap check (`pnpm check`, its steps one at a time) at 1e96352; all green
  (numbers below), the full `pnpm test` included, which the orchestrator had not run.
- D3: true in fact. No C-number contract and no ADR changes; mesh-harness keeps no `adr/`. No new dependency
  (`package.json` and `pnpm-lock.yaml` are not in the diff).
- D4: false in form, but the risk is not one the owner must judge:
  - The built interface change is the one the R2 advisor judged on the spec, and no more: `schemas/hub-api.openapi.json`
    adds `skipUndebriefed` (pulse create/update bodies), `usage_limit` and `debrief_open` (SlotReason, two places) and
    the optional `usageLimit {resetsAt, held}` on the run report. `TeamMachine`/`FleetMachine` gain an optional
    `usageLimit`; `HUB_FEATURES` adds `debrief-skip`, `pulse-spread`, `usage-hold`; the CLI adds the feature
    `checkout-update` and the opt-in flag `--skip-undebriefed on|off`. No route is new, no field is removed or
    renamed, nothing changes for a caller that does not send the new fields.
  - The owner decided the function: D6 = `wider` names "runner fetch before a run, hold runs on a usage limit, spread
    pulse slots" (F2-5) and "skip a finding-audit slot nobody debriefed" (F2-6); D5 = `full` allows updating pulses
    and fast-forwarding runner clones.
  - The runner-clone change is not destructive: `updateCheckout` (src/daemon/repos.ts) only fetches (no prompt, 30 s)
    and runs `git merge --ff-only`, and only when HEAD is on a branch whose upstream is the remote default branch, the
    tree has no tracked changes, no live session works in the dir, and HEAD is an ancestor of the tip. It never resets,
    rebases, stashes or checks out; every refusal logs one line and the run goes on from HEAD.
  - The one consumer in another repo, the mesh-ai gateway, tolerates it: `apps/gateway/src/hub/wire.ts` reads
    `lastSlot.reason` as `z.string()` and the `missed` map as `z.record(z.string(), …)`; no `.strict()` object there,
    and `git grep` finds no use of the SlotReason values in mesh-ai `apps`/`packages`. The new 409 code
    `usage-limited` goes through the gateway's generic `hubCode()` pass-through (`apps/gateway/src/hub/client.ts`).
  - The daemon gates the `usageLimit` report on the hub feature `usage-hold` (read at each usage-limit run), so a
    mixed fleet falls back to today's RL-58 behaviour.
  - The rollback risk (an older hub fails to parse slot rows with `usage_limit` or `debrief_open`) is stated in the
    spec's "Rolling back", stays in this repo, and is fixed by deploying forward; under D5 a crash-looping deploy is
    rolled back before such rows can exist.
- D5: true in fact. The diff stays inside the spec: hub, daemon, CLI, schema, the three docs pages and tests. The
  narrowing the R2 advisor accepted (a pulse slot is missed with `usage_limit`, not held past its window) is what
  the code does (`advancePending` reason precedence `fleet_paused`, then `usage_limit`).
- D6: true in fact. Not a tag, a push, a force operation or a deletion.

Notes for the R3 record (not conditions): name the cheap-check numbers below; record `heavy lane: NOT RUN` with its
reason (no hub or daemon of this branch is deployed; the live check runs at the deploy under owner D5) and
`full CI NOT RUN by owner policy 2026-10-19`. The r2 NON-BLOCKING finding 1 (a stick offer outside the slot's
`tried` when the reset time is already past at report time) MAY go to a backlog row; it mislabels a rare slot miss
(`no_machine` for `not_accepted`) and loses nothing.

Cheap check (run by the advisor, 2026-12-21, worktree `/home/ghost2/vpc-devel/wt-audit/b-runs` at 1e96352,
node v24.22.2, pnpm 12.16.1 through `pnpm.mjs`, the steps of `pnpm check` one at a time):
- `pnpm lint`: exit 0.
- `pnpm typecheck`: exit 0.
- `pnpm boundaries`: exit 0, no dependency violations (367 modules, 1618 dependencies).
- `pnpm test`: exit 0, 311 files passed, 3 skipped (314); 5131 tests passed, 129 skipped (5260); 116.9 s. (The
  two `hub tick failed: slot write failed` lines come from a failure `test/pulse-hub.test.ts` injects.)
- `pnpm build`: exit 0.
- `pnpm smoke:startup`: exit 0, every line `ok`.
- `git status --porcelain` after the runs: empty.

Read: the mesh-ai CLAUDE.md block "Gate approval — rule GATE-1"; mesh-ai `.claude/agents/gate-advisor.md`;
`docs/specs/reviews/RL-65/diff-r2.md`, `gate-advisor-R2.md`; `docs/specs/RL-65.md` ("Rolling back");
`docs/specs/progress/RL-65.md`; mesh-ai `reviews/owner/2026-12-21-framework-audit-programmes-decisions.md`;
`git log`, `git diff --stat origin/main...HEAD`, `git diff origin/main...HEAD` of `schemas`, `src/protocol`,
`src/store`, `src/core`, `src/claude`, `src/hub/service.ts`, `src/daemon`, `src/cli`; mesh-ai
`apps/gateway/src/hub/wire.ts` and `git grep` in mesh-ai `apps`, `packages` for the slot reasons, `usageLimit` and
hub refusal codes; `package.json` scripts; the cheap-check commands above. The spec cites no ADR (mesh-harness has none).
