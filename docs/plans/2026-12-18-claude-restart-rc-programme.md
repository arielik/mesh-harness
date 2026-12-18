# Programme ledger: RL-57 Claude version, restart (U), Remote Control default

Owner brief (2026-12-18): "1 yes, 2. yes this should include new sessions we create from here come with
remote control on and also the ability to detect if out of version and update needed, maybe just going
over the session and doing U can upgrade it". Plan: docs/plans/2026-12-18-claude-restart-rc.md.
Run unattended to merged, released (0.1.77), hub deployed, ghost and ghost2 upgraded.

## Queue
- [x] plan committed (4ff58ce)
- [x] workflow wf_a1e07ac5-bcc: contracts e0a966b, WP-2..5, integrate b135079, review r3 APPROVED, smoke 6/6 (22acef8); live-pane fix 57bf25b (dim suggested prompt is empty)
- [x] release: v0.1.77 tagged (aa5530c) but its release job failed on a racy tmux test (no package); v0.1.78 = 0.1.77 + that fix (ec78009), release job ok; CI green at f3263a4 after a macOS test-timing fix (RL-55 AC-11)
- [x] hub deploy DEPLOY-282 (vpc-infra-deploy 91db7728), /healthz 0.1.78 schema 16
- [x] ghost2 + ghost on 0.1.78 (mesh upgrade)

## RESUME
- 2026-12-18 19:48 workflow wf_a1e07ac5-bcc launched (integration worktree /home/ghost2/vpc-devel/mesh-harness-wt-rl57, branch feat/claude-restart). Resume: Workflow({scriptPath: <session>/workflows/scripts/rl57-claude-restart-programme-wf_a1e07ac5-bcc.js, resumeFromRunId: 'wf_a1e07ac5-bcc'}).
- Hand restart 2026-12-18: 9 of 10 old sessions resumed on 2.1.352 with --remote-control; mesh-ai skipped (a draft got sent, see plan section 2).
- 2026-12-18 21:59 done. Before release: live-pane check found Claude's dim suggested prompt read as a draft; fixed (57bf25b). Worktrees mesh-harness-wt-rl57(-wp2..5) and branches feat/claude-restart(-wp2..5) are still there (merged, not pushed).
