Author-role: gate-advisor

Verdict: ESCALATE
Gate: R2
Row: RL-64 (mesh-harness, spec `docs/specs/RL-64.md` at 11e9212 on `audit/a-vocab-2026-12-21`)
Conditions reported false: D4 (false), D3 (reported doubtful)
Date: 2026-12-21

Reasons:
- D1: true in fact. `docs/specs/reviews/RL-64-spec-r2.md` starts with `Author-role: reviewer`, says
  `Verdict: APPROVED` at round 2 (the cap); N1 to N3 are marked NON-BLOCKING. Round 1's two BLOCKING findings are
  fixed in e564ba6 (`RL-64-spec-fix-r1.md`), as the r2 table shows.
- D2: true in fact. I ran the cheap check myself on 11e9212 (node v24.22.2, pnpm 12.16.1, one script at a time,
  `set -o pipefail`): `pnpm lint` exit 0 (15 s); `pnpm typecheck` exit 0 (18 s); `pnpm boundaries` exit 0
  (367 modules, 1618 dependencies, no violations); `pnpm test` exit 0 (305 files passed, 3 skipped; 5109 tests
  passed, 129 skipped; 119 s); `pnpm build` exit 0; `pnpm smoke:startup` exit 0 (all ok).
- D4: false, and the risk is the owner's. Part C and "Cross-repo coupling" add a new external hub interface that
  another repo consumes: two write routes (`POST /v1/attention/snooze`, `POST /v1/attention/unsnooze`, scope
  `goals:decide`, act-for REQUIRED for a service token), the `snoozed=exclude|include` query on
  `GET /v1/attention` and `GET /v1/live`, the reply fields `snoozed`, `snoozedUntil`, `snoozedBy`, the hub events
  `attention.snoozed` and `attention.unsnoozed`, a store migration, and the healthz feature `attention-snooze`.
  mesh-ai B-400 consumes them through the gateway (`apps/gateway/src/hub/wire.ts` `TeamAttention`). The fields are
  optional and the r1 reviewer found the gateway's zod object non-strict, so it is not a breaking change, and a
  revert of the hub removes it (snoozes come back). But the advisor rule sends every interface change that another
  repo consumes to the owner, and the spec also fixes a product decision the owner has not seen: a snooze is per
  subject for the whole team (OQ-1: one person's snooze also hides the item from an approver), it outlives a
  resolved item for up to 30 days (OQ-2), and a null-`who` item (`ready-unclaimed`) is admin-only. The owner's
  D2 `all` and the audit's F3-2 item 5 ("Snooze. New; it needs hub state") ask for a snooze; they do not choose
  this contract.
- D3: false in effect. No ADR covers the change. The team form's cross-repo contract is mesh-ai ADR-0025 D24.1
  ("Cross-repo requirement on B-249: what the team form MUST return"); RL-64 extends it and adds a write route
  that a mesh-ai relay will call. Under ADR-0025's own pattern (MESH-ADR-0025-OQ-01 default, "mesh-ai consumes the
  hub's interface", no sdn-adr system ADR) such hub contracts are ratified by an ADR-0025 amendment in mesh-ai, and
  the dashboard's snooze relay needs a new D-number under SEV-1 I-04 (the spec says so in Out of scope). The spec
  ships the hub half before that amendment exists. Making that amendment a condition here would be a new ADR
  change, which the rule does not let an advisor turn into a condition.
- D5: true in fact. Scope stays in mesh-harness (TUI, CLI, hub, web, docs); the mesh-ai side is out of scope.
- D6: true in fact. Not a tag, push, force operation or deletion.

Note for the orchestrator (not a condition): Parts A, B (without `--snoozed` and the snooze verbs), D and E carry
no cross-repo contract beyond an optional `dashboardUrl` on `GET /v1/live` and the `dashboard_url` deploy key.
If the owner wants the vocabulary work to go on while the snooze waits, that split is the owner's choice of scope.

Owner question (ESCALATE only): Do you approve the hub snooze contract of RL-64 Part C as written (a team-wide
snooze per subject, OQ-1; `POST /v1/attention/snooze` and `/unsnooze` under `goals:decide` with act-for; the
`snoozed` query, count and fields; the events `attention.snoozed` and `attention.unsnoozed`; feature
`attention-snooze`) as an optional extension of mesh-ai ADR-0025 D24.1 with no system ADR, to be ratified by the
ADR-0025 amendment that mesh-ai B-400 writes, so that RL-64 R2 may be recorded now?

Read:
- /home/ghost2/vpc-devel/mesh-ai/.claude/agents/gate-advisor.md
- /home/ghost2/vpc-devel/mesh-ai/CLAUDE.md, block "Gate approval — rule GATE-1" (mesh-harness has no CLAUDE.md)
- docs/specs/RL-64.md (11e9212)
- docs/specs/reviews/RL-64-spec-r1.md, RL-64-spec-fix-r1.md, RL-64-spec-r2.md
- /home/ghost2/vpc-devel/mesh-ai/reviews/owner/2026-12-21-framework-audit-programmes-decisions.md
- /home/ghost2/vpc-devel/mesh-ai/adr/0025-mesh-hub-backend.md, D24.1 and the AI-ops amendment's consequences
  (cross-repo coupling, MESH-ADR-0025-OQ-01 default)
- /home/ghost2/vpc-devel/mesh-ai/docs/audits/2026-12-20-framework-audit/03-ui-layout-comparison.md, F3-2 and F3-6
- `git -C <worktree> log --oneline -5`, `git status --porcelain` (clean before this file)
- `pnpm lint`, `pnpm typecheck`, `pnpm boundaries`, `pnpm test`, `pnpm build`, `pnpm smoke:startup` (numbers above)
