# Programme ledger: TUI in tmux and new sessions (RL-56, 2026-12-18)

The single resume point of this programme. Plan: `docs/plans/2026-12-18-tui-tmux-sessions.md`.

## Owner brief (2026-12-18, in session)

- Key `N` for a new session; `n` stays "next step". The picker does not list `workspaceRoots`.
- "Start a programme workflow and drive it unattended until all is done and merged/deployed":
  merge to `main`, bump, tag and push without asking; deploy = the release CI green plus both local
  daemons (OS users ghost2 and ghost) upgraded. No hub change in this release, so no hub deploy.

## Queue

| Release | Spec | Branch | State |
|---|---|---|---|
| tui-tmux | RL-56 | `feat/tui-tmux` (`../mesh-harness-wt-tui-tmux`) | done v0.1.76 `92f1584`; release green; CI green at `8e1ff29` (macOS test fix); ghost2 and ghost daemons on 0.1.76; hub 0.1.76 DEPLOY-281 |

## Workspace recipe

- Node 24: `export PATH=/home/ghost2/.nvm/versions/node/v24.22.2/bin:$PATH`.
- pnpm: `~/.cache/node/corepack/v1/pnpm/12.16.1/pnpm` (`corepack pnpm` fails: its cached `bin/pnpm.cjs` is missing).
- WP worktrees `../mesh-harness-wt-tui-tmux-wp{2,3,4,5}` on `feat/tui-tmux-wpN`, merged into `feat/tui-tmux`.
- Smoke runs use `TMUX_TMPDIR` in a scratch dir and a private daemon: the owner's default tmux server has live sessions, `mesh` among them.

## RESUME

- **Done 2026-12-18.** Run `wf_d163e32f-1fe` (11 agents): contracts `2830caf`, WP-2..5, integrate `2bda32a`, diff r1
  CHANGES_REQUESTED (M1: MESH_* credentials on tmux argv, fixed with an allow list), r2 APPROVED (minors m1-m5:
  four fixed, m3 a Deviation), smoke run `RL-56-tmux-run.md` items 1-7 pass.
- v0.1.76 landed `92f1584`: release job green; CI failed on macOS only (`test_RL56_picker_start_untrusted`:
  the long `/private/var/folders` path cut the status line), fixed in `8e1ff29` (test only), CI green.
- Deployed: `mesh upgrade --force` (hub 0.1.75 holds a plain upgrade; no hub change in this release) on
  ghost2 (from 0.1.74) and ghost (from 0.1.72). Hub upgrade to 0.1.76 is optional (CLI-only release).
- Owner 2026-12-18: worktrees and local branches removed; hub deployed v0.1.76 (DEPLOY-281, vpc-infra-deploy `580cffbc`,
  `/healthz` 0.1.76 schema 16); `mesh upgrade` on ghost2 and ghost says 0.1.76 is the latest.
