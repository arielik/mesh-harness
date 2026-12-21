Author-role: gate-advisor

Verdict: APPROVE
Gate: R2
Row: RL-65 (mesh-harness, spec `docs/specs/RL-65.md` at 240e560 on `audit/b-runs-2026-12-21`)
Conditions reported false: D4 (false or in doubt); D5 raised as a point (pulse-slot narrowing)
Date: 2026-12-21
Advisor: fresh context, read the artefacts only; I did not write the spec or any review round.

Reasons:
- D1: true in fact. `RL-65-spec-r2.md` line 1 is `Author-role: reviewer`, `Verdict: APPROVED` at the cap round
  (r2). Every r1 BLOCKING finding (1 to 4) is marked fixed, and I checked each fix in the spec text: per-pulse
  `skipUndebriefed` (REQ-DS-0), cron and `every` pulses in one spread group (REQ-PS-2), the `limited` slot field
  and the `usage_limit` miss (REQ-UH-9, AC-11), REQ-CU-5 reworded. The 4 r2 findings are NON-BLOCKING.
- D2: true in fact. I ran the cheap check myself on the worktree at 240e560 (results below). The branch
  changes docs only, so the code tree is the one of origin/main b80ec56.
- D3: true in fact. No C-number contract and no ADR is changed. mesh-harness keeps no `adr/`. The spec adds
  no new route and no new external dependency.
- D4: false in form, but the risk is not one the owner must judge:
  - The owner decided this function. D6 = `wider` names "runner fetch before a run, hold runs on a usage limit,
    spread pulse slots" and "skip a finding-audit slot nobody debriefed". D5 = `full` allows the agent to
    update pulses and to fast-forward runner clones. The hub fields, enum values, events, the 409 and the CLI
    flag are the mechanism of that decision. They do not add a capability that the owner did not ask for.
  - Every change is additive and optional: an optional body field (`usageLimit`), optional stored fields
    (`usageHold`, `debrief`, `limited`, `spreadMs`, `skipUndebriefed`), two new `SlotReason` values, three
    new events, feature flags, and a new opt-in CLI flag. No route is new. No field is removed or renamed. No
    present behaviour changes for a caller that does not send the new field. The new 409 `usage-limited` occurs
    only while a hold is in force, and only a usage-limit run of the same release can start a hold.
  - The hub, the daemon and the CLI ship together as one mesh-harness release. The daemon gates its behaviour
    on the hub feature `usage-hold` (REQ-UH-3), so a mixed fleet degrades to the RL-58 behaviour of today.
  - The one consumer in another repo is the mesh-ai gateway. I checked its hub wire schema
    (`mesh-ai apps/gateway/src/hub/wire.ts`). It reads `lastSlot.reason` as `z.string()` (line 719) and the
    health `missed` map as `z.record(z.string(), …)` (line 677). It does not parse `SlotReason` as an enum.
    So the new reasons and fields do not break it, and no mesh-ai change is needed. The spec puts the dashboard
    out of scope.
  - It is not a breaking change forward. The risk is on rollback: an older hub cannot parse slot rows that
    carry `usage_limit` or `debrief_open`. The spec states this in "Rolling back". The risk is small: those
    rows appear only after a usage hold, or after Rollout step 1 marks pulses, and that step runs after the hub
    is live. D5 rolls back a deploy that crash-loops or fails its live check, and that rollback happens before
    such rows exist. The risk stays in this repo, and the fix is to deploy forward again.
  - The mesh-ai precedent (B-181, B-136, B-154) sends such changes to the advisor. It does not say that they
    must go to the owner. Here the owner already decided the function, and the one consumer in another repo
    tolerates the change.
- D5: true in fact. The spec does less than the row brief in one place: a pulse slot is not held past its
  window. Instead it is missed with the new reason `usage_limit`, and only non-pulse headless steps are resumed.
  The owner's own words in D6 are "hold runs on a usage limit". The spec meets them: while the hold is in force,
  no headless offer goes to the held machine, held non-pulse steps are offered again at the reset, and nothing
  fails as before. The "resumes them after it" text is in the brief, not in the owner record. The narrowing is
  stated with its reason in Part B and in Out of scope: queued duplicate review runs at the reset would make
  the cluster that Part C removes. The reviewer accepted it. It is a narrower scope, not a wider one, and a
  later row can add a pulse hold.
- D6: true in fact. This is not a tag, a push, a force operation or a deletion.

Notes for the builder (not conditions): apply the r2 NON-BLOCKING items 1 to 4 when the spec is next edited.
These are the slot-reason precedence (`fleet_paused`, then `usage_limit`, then the existing order), the REQ
ranges in the Part C and Part D headings, the doubled clause in AC-17, and the doc line for a create or enable
inside a spread window.

Cheap check (run by the advisor, 2026-12-21, worktree `/home/ghost2/vpc-devel/wt-audit/b-runs` at 240e560,
node v24.22.2, pnpm 12.16.1 through `pnpm.mjs`, run one at a time):
- `pnpm lint`: exit 0.
- `pnpm typecheck`: exit 0.
- `pnpm test`: 3 full runs on a loaded host. Run 1: 3 files failed, 302 passed, 3 skipped (tests 3 failed,
  5106 passed, 129 skipped). Run 3: 1 file failed, 304 passed, 3 skipped (tests 1 failed, 5108 passed,
  129 skipped). The failure in run 3 is `test/up-rl33.test.ts` `test_signal_ends_up_without_reexec`: "Test
  timed out in 30000ms". Run alone, that file passes (8 of 8 tests). The branch changes no code
  (`git diff --stat origin/main..HEAD -- src test web schemas package.json` is empty), so these timeouts are
  load flakes, not the row's. The builder's fix record has the same tree green: 305 files, 5109 tests passed.
- `pnpm build`: exit 0.

Read: the mesh-ai CLAUDE.md block "Gate approval — rule GATE-1"; mesh-ai `.claude/agents/gate-advisor.md`;
`docs/specs/RL-65.md`; `docs/specs/reviews/RL-65-spec-r1.md`, `RL-65-spec-fix-r1.md`, `RL-65-spec-r2.md`;
`docs/specs/progress/RL-65.md`; mesh-ai `reviews/owner/2026-12-21-framework-audit-programmes-decisions.md`;
`git log` and `git diff --stat origin/main..HEAD`; `git ls-tree origin/main docs/specs/` (no RL-6x spec there);
`git grep` in mesh-ai `apps/gateway/src/hub` and `apps/dashboard/app/lib` for slot reasons, and
`apps/gateway/src/hub/wire.ts`; the cheap-check commands above. The spec cites no ADR (mesh-harness has none).
