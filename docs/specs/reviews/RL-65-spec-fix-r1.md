Author-role: builder

# RL-65 spec fix, round 1

Answers `RL-65-spec-r1.md` (CHANGES REQUESTED). All four BLOCKING findings and the six NON-BLOCKING findings are fixed in `docs/specs/RL-65.md`.

1. BLOCKING, Part D mark: the finding-audit pulse is now marked per pulse with the stored field `skipUndebriefed`, set by `mesh pulse add|update --skip-undebriefed on|off`. It is no longer a preset `kind`. New REQ-DS-0. Terminology, the table, Scope (Protocol and CLI), AC-17 and AC-18 are updated. AC-18 now also checks that a pulse with the same preset and no mark still fires. Rollout marks the 15 live finding-audit pulses by agent from mesh-ai under D5: code-quality-audit p-1, p-3, p-8, p-21, p-23, p-25, p-27; complexity-audit p-4, p-6, p-10, p-22, p-24, p-26, p-28; dataplane-audit p-11. The pulses p-5, p-7, p-9 and p-12 are not marked. No producer repo changes.
2. BLOCKING, Part C `every` pulses: a spread group now holds every scheduled pulse, cron and `every` alike, with the 1-hour rule for both. An `every` period runs from its anchor, so the offset does not drift. Problem item 3 names the `every` clusters. REQ-PS-2, AC-14 and the scheduled-reviews docs line are updated.
3. BLOCKING, Part B slot reason: an attempt that leaves out a held machine records `limited` on the slot. A slot that no machine accepted, and that carries `limited` or a held run step, is missed with `usage_limit`. REQ-UH-9 and AC-11 are updated. AC-11 now covers a slot that fires during the hold. Part B and Out of scope now say that a pulse slot is not held past its window, and why. The protocol gets `PulseSlot.limited`.
4. BLOCKING, REQ-CU-5: reworded as the reviewer suggested. Apart from the fast-forward, the update MUST NOT change local modifications, untracked files, the stash or other branches. The list of forbidden commands stays.
5. `nextSpreadSlot(pulse, pulses, after)` and its due-slot twin are defined. New REQ-PS-6 and AC-19 check that an update or enable at T + 2 min keeps the slot at T + 5 min.
6. Part C now says that a temporary offset collision is by design. A build MUST NOT move another pulse's stored `nextAt`.
7. REQ-DS-4 and the old AC-19 are dropped. The health count is now one assertion in AC-17, and Part D notes that `pulseHealth` already counts it.
8. A `usage_limit_reached` result without `resetsAt` fails as RL-58 and sets no hold. This is in the Part B contract and AC-7.
9. Part D now says how long the skip lasts (`skip`: until `maxGoalAge`; `supersede`: until the debrief is decided) and why it uses D6's one-debrief rule. F2-6 item 1's 3-slot rule and its Needs-you entry are in Out of scope.
10. The fetch uses `GIT_SSH_COMMAND="ssh -o BatchMode=yes"` when neither `GIT_SSH_COMMAND` nor `core.sshCommand` is set.

Cheap check on the fixed tree (2026-12-21): `pnpm lint` 0, `pnpm typecheck` 0, `pnpm test` 305 files passed and 3 skipped (5109 tests passed, 129 skipped), `pnpm build` 0. Row tests: none yet, because the spec is Draft and the builder writes them.
