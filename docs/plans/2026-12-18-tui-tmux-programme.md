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
| tui-tmux | RL-56 | `feat/tui-tmux` (`../mesh-harness-wt-tui-tmux`) | build run `wf_d163e32f-1fe` started 2026-12-18 |

## Workspace recipe

- Node 24: `export PATH=/home/ghost2/.nvm/versions/node/v24.22.2/bin:$PATH`.
- pnpm: `~/.cache/node/corepack/v1/pnpm/12.16.1/pnpm` (`corepack pnpm` fails: its cached `bin/pnpm.cjs` is missing).
- WP worktrees `../mesh-harness-wt-tui-tmux-wp{2,3,4,5}` on `feat/tui-tmux-wpN`, merged into `feat/tui-tmux`.
- Smoke runs use `TMUX_TMPDIR` in a scratch dir and a private daemon: the owner's default tmux server has live sessions, `mesh` among them.

## RESUME

- Run `wf_d163e32f-1fe`: contracts, WP-2..5 in parallel, integrate, diff review (up to 3 rounds), smoke run.
- Then: merge `feat/tui-tmux` into `main`, bump to the next free patch (0.1.76 unless taken), add CLI_FEATURES, tag, push, watch CI and release.yml (curl api.github.com; no gh), upgrade both daemons.
