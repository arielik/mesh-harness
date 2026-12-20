# Programme ledger: RL-59 TUI redesign and performance

Owner brief (2026-12-19): "start all the proposals given, defer for now making ctx faster we're ok with the
30s, be as parallel as possible loop until done and drive it unattended and take your recommendations to go
forward without interrupting me".

Sources: docs/analysis/2026-12-19-tui-redesign-v2.md (layouts List / Band / Detail, one cursor, FOR YOU rows,
aide line, key map, five settings, build order 0-8) and docs/analysis/2026-12-19-tui-performance-stack.md
(input fix, startup and memory, startup snapshot, screen layer, theme, event stream, hub push, regions and
preview). Recommendations taken as decided where the analysis left a question open:

- Default layout `auto` (Detail at 180+ columns, else List). Mouse off by default. `ctx: percent` default.
- Plan approval from the TUI: yes, with the plan version you saw and a stale check (v2 step 6).
- Activity scope: "mine" (your goals and machine).
- Remote Control on the aide: stays off (RL-57 REQ-RC-5); voice is a separate spike, not in this programme.
- `mesh jump --next` tmux key: `prefix + J` in the `mesh` tmux session only, when free.
- Out of scope: a fresher CTX (no transcript read on hooks; the 30 s sweep stays), one MCP endpoint in the
  daemon, a native rewrite (decide again 2027-05).

Base: branch feat/tui-programme (RC column 4bb40d1, docs d52f704).

## Wave 1 (parallel; each WP owns its files)

| WP | What | Owns |
|---|---|---|
| WP1 input | `splitKeys` (CSI/SS3/UTF-8, carry buffer), serial key queue, lone Esc at once; `mesh doctor` reports tmux `escape-time` > 50 ms; one-time hint | new src/cli/tui/keys.ts; tui.ts input plumbing only (onData/onKey dispatch); doctor in src/cli/mesh-commands.ts |
| WP2 startup | lazy `import()` per command, inline deps, no CA merge for local commands, compile cache; startup snapshot for the TUI and `mesh jump` built at setup/first run, keyed by Node version, plain fallback | src/main.ts, tsdown.config.ts, src/cli/index.ts dispatch, new src/cli/snapshot*.ts, package.json scripts |
| WP3 events | daemon `GET /local/events` (SSE: session upserts/removes, messages, status, invalidations), client cap, restart/sleep gaps; hub `changed` forwarded as `attention`/`fleet`/`pulses` invalidations; client `events()` with poll fallback on 404 | new src/daemon/events.ts; daemon.ts route + emit points; hub-link.ts forward; src/cli/client.ts `events()` |
| WP4 act | hub: `planVersion` and stable `key` in the personal attention form; daemon `POST /local/act` (approve plan with version, pass gate, resume step, answer question; allowlist, `surface: "tui"`, stale check, `rev`); client `act()` | src/hub/service.ts attention form, src/hub/app.ts if needed, new src/daemon/act.ts, daemon.ts route, client.ts `act()` |
| WP5 next | shared "what waits on you" order (needs-you sessions, FOR YOU items, unread) in core; `mesh jump --next`; tmux `prefix + J` in the `mesh` session when free | new src/core/waiting.ts, jump command in src/cli/mesh-commands.ts, tmux setup code |
| WP6 screen | screen layer (line diff, one write per frame in mode 2026, full frame on resize, regions, 0 bytes when unchanged); theme (named truecolor palette, 256/16 fallback, NO_COLOR, tinted selection); mouse SGR parser (off by default) | new src/cli/tui/screen.ts, theme.ts, mouse.ts (+ tests); no tui.ts/render.ts edits |
| WP7 views | daemon read views `activity` (from hub `/v1/live`, mine, cached 30 s) and `preview` (tmux capture-pane of a session, last 20 lines); client methods | new src/daemon/views.ts, daemon.ts routes, client.ts methods |

## Wave 2 (TUI track, in order, on the merged wave 1)

| WP | What |
|---|---|
| T1 | screen layer in draw, viewport that follows the cursor, `?` overlay, hint line, `/` find, CTX % with colour, settings panel `c` (layout, columns, ctx, aide, bell) + tui.json + `--layout`/`MESH_TUI_LAYOUT`, theme, mouse setting, `MESH_TUI_STATS`; events client in the refresh loop (poll fallback) |
| T2 | `i` (next that waits), unread ✓ + seen file, `z`/`Z`, bell |
| T3 | FOR YOU rows (read-only), then decisions: offers, aide proposals, instructions (4b), plan/gate/resume/answer via `/local/act` (step 6); `o` alias; opened item ⏎ / y / d / s / v |
| T4 | aide line + `t` in place; Band; Detail + activity + preview; `auto`; `w` cycle |

Then: full suite, review, smoke in a private tmux, release, hub deploy, upgrade both users.

## Numbering
RL-58 and v0.1.79 were taken by a concurrent session (needs-you hygiene, local branch release/0.1.79, local tag
v0.1.79, not pushed as of 2026-12-19 16:11). This programme becomes **RL-59**, released as **0.1.80** on top of
release/0.1.79 (merge it before the version commit). The RL-58 names in tests, code comments and docs of this programme were renamed to RL-59 on 2026-12-19
16:32 (commit messages and branch names keep RL-58).

## Queue
- [x] wave 1 launched 2026-12-19 15:02 (7 agents, worktree isolation, branches feat/tui-wp1..7)
- [x] wave 1 merged into feat/tui-programme (WP7 287d917, WP6 9be668b, WP1 3122e97, WP5 2bf4004, WP3 aec816c, WP4, WP2)
- [x] T1 merged (feat/tui-t1)
- [x] T2 merged 8e2a006 · T4 merged 43f99c5
- [ ] T3 running (agent ac65e30701cf9f261, feat/tui-t3) · review 1 running (agent a7190f7e9aa44fd3b, read-only)
- [ ] review, smoke, release, hub deploy, upgrades

## RESUME
- 2026-12-19 15:02 wave 1 running: RL-59 WP1 input fix: agent a4fc2046db13cbac4; RL-59 WP2 startup and snapshot: agent a3df66b5c3b87f2ed; RL-59 WP3 daemon event stream: agent a54b8bb01c4b9249b; RL-59 WP4 hub decisions act: agent af4ff770bd856bf7f; RL-59 WP5 jump next: agent a1e7948aa963ae301; RL-59 WP6 screen theme mouse: agent a31ed3edb0ffb59e1; RL-59 WP7 activity and preview views: agent a0e91caa5c0e67f31. Each commits on feat/tui-wpN in its own worktree; merge into feat/tui-programme in order WP6, WP1, WP5, WP2, WP3, WP4, WP7.

## Status 2026-12-19 16:45
- Merged into feat/tui-programme: WP1-WP7, T1, T2, T4, T3 (with review-1 TUI fixes M1 M2 S1 S4 N5), F1 (review-1
  S2 S3 S5 N1-N4 N6 N7, daemon side of M2), NAME widening. Renamed RL-58 -> RL-59 in code, tests and docs.
- release/0.1.80 = feat/tui-programme + release/0.1.79 + version commit. Full check green: 298 files, 5016 tests
  passed, 129 skipped; eslint, tsc (main and web), depcruise, build, startup smoke (--version 35 ms, snapshot ok).
- Smoke of the 0.1.80 TUI against the real 0.1.78 daemon in a private tmux (view keys only): FOR YOU filled from
  attention, list/band/detail render, preview and activity say the daemon is too old, q restores the terminal.
- Not done (needs the owner): push main + tags v0.1.79 and v0.1.80 (the 0.1.79 session was also waiting on that
  push), hub deploy of 0.1.80 (needed for plan approval from the TUI), mesh upgrade of the ghost and ghost2 daemons.
- Follow-ups: `claude attach` exit code on a normal detach (F1 S3 makes non-zero show "failed"); S4 has no
  automated test; mesh ls 155 ms (client.ts node:http + lazy zod); setup does not prebuild the snapshot; FOR YOU
  shows old failed steps and debriefs (18 on ghost2) - consider an age cap or a "close" key via mesh step close.

## Shipped 2026-12-19 22:57
- main = 6bd5dd4, tags v0.1.79 and v0.1.80 pushed; both release jobs succeeded.
- Hub: vpc-infra-deploy 70928da7, DEPLOY-286, hub v0.1.80 (sha256:38d892e8…), /healthz 0.1.80 at 22:56.
- Daemons: ghost2 and OS user ghost upgraded 0.1.78 -> 0.1.80 with mesh upgrade.
- Live check: TUI on the 0.1.80 daemon shows a live pane preview; FOR YOU 10 (was 18 before the hub dropped done goals).
- DEPLOY-285 (mesh-ai gateway, other session) is still unpushed on vpc-infra-deploy branch deploy/needs-you-triage.

## RL-60 follow-ups (0.1.81), started 2026-12-20 00:22, unattended
- feat/rl60-tui (agent a6d2389f5bbf77262): claude attach exit code, S4 test, FOR YOU age fold + forYouAge setting, x closes a step (act close-step).
- feat/rl60-ls (agent aaac231772f0e4527): faster mesh ls (node:http client, lazy schemas), smoke budget.
- feat/rl60-snap (agent ab3e87410d358a92d): setup and upgrade build the startup snapshot, old blobs removed.
- Then: merge, review, full check, v0.1.81, push main + tag, hub deploy (close-step is daemon-side, but the hub moves so the update gate offers 0.1.81), upgrade both daemons.
- 2026-12-20 01:03: all RL-60 branches merged plus review fixes (feat/rl60-fix); v0.1.81 committed and tagged locally; full check green (5080 tests, smoke 8/8). Next: push main + v0.1.81, hub deploy, daemon upgrades.
- 2026-12-20 02:29: shipped. main 07a7a51 + tag v0.1.81 (release ok), hub DEPLOY-287 (vpc-infra-deploy edf07e58) /healthz 0.1.81, ghost2 and ghost daemons on 0.1.81. Live: mesh ls 40-50 ms, snapshot built by upgrade, FOR YOU "10 for you (1 older)".

## RL-61 housekeeping and leftovers (0.1.82), started 2026-12-20 15:34, unattended
- Done: removed the 17 merged agent worktrees of RL-59/RL-60 and their branches, plus feat/rc-column and release/0.1.80 (git branch -d; all merged). Left alone: rlwatch, wf_* worktrees, other sessions' branches.
- feat/rl61-snap-http: snapshot cleanup keeps other Node versions' blobs; a cut-off daemon reply gives a connection error, not a schema error.
- feat/rl61-lean: the lean path for other one-call commands (say, next, and others that make one daemon call).
- Then: merge into feat/rl61, review, full check, v0.1.82, push main + tag, hub deploy, upgrade both daemons.
- 2026-12-20 16:08: RL-61 merged (snap-http, lean) + review fix (late attach failure stays unread in CLI jumps); v0.1.82 committed and tagged; full check green except the known load-flaky m3-flow and opencode tests (11/11 alone), smoke 23/23.
- 2026-12-20 17:20: main bc7f3f7 + tag v0.1.82 pushed, release ok. CI on main had failed since 0.1.81 on macOS only (RL-60 snapshot setup test compared a /var temp path with /private/var); fixed with realpath, and pnpm/action-setup v4 -> v6 (Node 24). CI f17a5c5 green on all 5 jobs, no warnings. Hub deploy of 0.1.82 not done (not asked; CLI only, daemons need it to be offered 0.1.82 or mesh upgrade --force).
- 2026-12-20 17:34: hub DEPLOY-288 (vpc-infra-deploy 00c3e722) /healthz 0.1.82; ghost2 and ghost daemons on 0.1.82; mesh status 40 ms live.
