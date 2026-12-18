# Programme ledger: the aide (2026-12-16)

The single resume point of the aide programme. Plan: `docs/plans/2026-12-16-aide.md`. Budget 300
lines. A closed release collapses to one queue line with its tag and landing SHA.

## Owner brief (decision page answers, 2026-12-16, verbatim choices)

- D1 a: releases 1 to 6 (status-reads, aide, aide-session, aide-proposals, aide-digest, aide-pin).
  LC-7, LC-9, LC-12 are not built.
- D2 a: merge to `main`, bump, push `main` and the tag for each release without asking.
- D3 a: a separate reviewer agent passes the owner gates (spike report, 30-question run, red team);
  the waits "used a week" and "two weeks of digests" are waived. S-a, S-b, S-c, S-j, S-k or S-m
  failed still stops LC-2 (plan section 6).
- D4 a: the plan's shape: one daemon line; specs, red tests, TUI and pure modules run ahead.
- D5 a: H-0 defaults Q1 to Q15 accepted (recorded in plan section 2).
- D6 a: after each tag's release CI is green, message the session "Mesh-ai deputy assignment
  sessions" with tag, hub-first note and rollback line; do not wait for its deploy.
- Assumptions A1 to A6 accepted: done = tag released by `release.yml` plus hand-off, the hub is not
  upgraded here; spec ids are the next free `RL-N` on `main` at first commit; local merge commits
  pushed to `origin/main`, no PRs; spike and opt-in end-to-end use this box's `claude`; versions are
  the next free patch at each tag.
- Not without asking: hub deploy or upgrade, Kubernetes, upgrading or restarting this box's daemon,
  force-push, deleting a branch or tag, work in another repo.

## Queue

| Release | WPs | Spec | State |
|---|---|---|---|
| H-0 | - | - | done (plan section 2) |
| status-reads | LC-1 | RL-43 | done v0.1.64 `bc9030e`; lab hub live (DEPLOY-264) 2026-12-16 |
| aide | LC-2, LC-3, spike s11 | RL-44 | done v0.1.65 `ca903d9`; release CI green; handed off 2026-12-17 |
| aide-session | LC-4 | RL-45 | done v0.1.66 `c1e88af`; CI green; handed off 2026-12-17; AC-19 moved after release (owner) |
| aide-proposals | LC-5 | RL-46 | diff APPROVED r2 (`0016e00`) incl. red team; N3 red-team record on the merged build owed at release |
| aide-digest | LC-6 | RL-47 | build in-flight on `feat/aide-digest` (stacked on proposals), wave 5 |
| aide-pin | LC-8 | RL-48 | after RL-47 in wave 5 on `feat/aide-pin` (stacked on digest) |

## Workspace recipe

- Clone `git@github.com:arielik/mesh-harness.git`; `pnpm install`; `pnpm check` must be green on `main`.
- One worktree per release branch beside the clone: `git worktree add ../mesh-harness-wt-<release> -b feat/<release> origin/main`.
- Another session also lands on `main` (RL-42, v0.1.63 landed while the plan was in review).
  Re-check the next free `RL-N` (`ls docs/specs`) and the version (`git tag`) on `origin/main` just
  before each spec commit and each tag.

## Environment facts

- Plan working labels RL-42 to RL-48 are stale: RL-42 is the debrief auto-close (v0.1.63).
- Toolchain: Node 24 at `~/.nvm/versions/node/v24.22.2/bin` (the default `node` is 18) and
  `corepack pnpm` (pnpm 12.16.1 from `packageManager`); the `pnpm` on PATH is 9.15.9 and calls the
  two-document lockfile broken. Baseline `pnpm check` at `b99e05b`: 209 files, 3491 passed, 122 skipped.

## Gate verdicts

- Spike s11 (spec/aide `2ef3f98`, judge `2a64c88`): PASS. Hard items S-a, S-b, S-c, S-j, S-k, S-m
  re-run by the judge on 2.1.314 and 2.1.350: all pass. S-h partial fail (a charter change needs a new
  session; `/compact` keeps the launch text). S-i: 1-hour cache, cold aide about 8.5k tokens.
  `MIN_AIDE_CLAUDE_VERSION` 2.1.314; `--disable-slash-commands` joins C-9. S-e: a bare `!` in a paste
  runs a shell command even under `--restricted`. S-m: Claude Code passes its whole environment to
  MCP servers (the pack proxy must set the pack server's environment itself).
- Spec review, wave 1 (cap 3): RL-43 majors 2, 1, 2; RL-44 majors 5, 1, 1. Both CHANGES_REQUESTED at r3.
- Spec review r4: RL-43 APPROVED (`83d3ab1`), RL-44 APPROVED (`b2d54b2`); RL-45 APPROVED r3 (`04b4a46`).
- RL-43 diff r2 APPROVED (`e530f13`); release check at `bc9030e`: 214 files, 3608 passed, 122 skipped.
  Release run and main CI green 2026-12-16. Main CI at `6fe4b99` (records only) failed in docker
  build and Postgres container start: runner fault, next run green.

- RL-44: LC-2 diff APPROVED r2; whole-release diff APPROVED r1 (`54449ca`); 30-question run 29/30
  (gate 27). Release check at `ca903d9`: 225 files, 3777 passed, 125 skipped. Release run green; main
  CI failed on macOS only (two pack-proxy tests: `/private` folder, `__CF_USER_TEXT_ENCODING`), fixed
  in `742d340` (tests only).

- RL-45: TUI merged (`6a68892`); red `579ef92..df01d65`; diff r1-r4 left only AC-19 open (the
  first tmux run had no Claude login, so no answer). Wave 4 re-runs it with a scratch config holding a
  copy of the login (deleted after), then review r5.

## Ids reserved

RL-43 status-reads (landed), RL-44 aide (LC-2 + LC-3), RL-45 aide-session, RL-46 aide-proposals,
RL-47 aide-digest, RL-48 aide-pin. Spike `s11`. Re-check before landing.

## Decisions and why

- 2026-12-17 owner: RL-45 AC-19 moved to a check after the release (answered in the session).

- 2026-12-17: RL-46 builds on `feat/aide-proposals` stacked on `feat/aide-session` before RL-45 is
  tagged: RL-45's only open item is a manual-run record, so the daemon line does not fork in code.
  RL-46's diff review reads `origin/feat/aide-session...HEAD`. Land RL-45 first, then merge main in.

- 2026-12-16: RL-47 spec review cap extended to round 6 (same reason: one narrow major); RL-44 diff
  r1 minors N2, N3, N5 fixed by the orchestrator at landing (`9c5fadf`).
- 2026-12-16: the orchestrator, standing in for the owner at the spec review cap (D3), extended RL-43
  and RL-44 to rounds 4 and 5: the open majors were narrow (one AC each, no contract change).
  Wave 1b run `wf_01697edf-989`.

## Open questions and hand-offs

- mesh-ai session ("Mesh-ai deputy assignment sessions") asked 2026-12-16: tell it (a) when the C-6
  pack contract is in an approved committed spec (RL-44): path, commit, any section 4 change to pack
  format, serving, environment or `run` BEFORE the release; (b) each tag: version, commit, spec path.
  It deploys the lab hub; this programme does not (D6).
- Lab hub: v0.1.64 (DEPLOY-264), v0.1.65 (DEPLOY-265), v0.1.66 (DEPLOY-266) live; arthas daemon 0.1.66.
- Finding (mesh-ai, 2026-12-17, outside the aide scope): `mesh upgrade` refused "0.1.66 waits for your
  hub (0.1.65)" after the hub ran 0.1.66 alone; `mesh upgrade --check` refreshed it and the next
  upgrade worked. The update gate reads a cached hub version. Fix after the programme (own spec).

## RESUME

- Stack: main `ca903d9`+ <- `feat/aide-session` (RL-45) <- `feat/aide-proposals` (RL-46) <-
  `feat/aide-digest` (RL-47) <- `feat/aide-pin` (RL-48). Worktrees `../mesh-harness-wt-aide-{session,proposals,digest,pin}`.
- wave 5 run `wf_efb55885-473` done: RL-46 minors N1 N2 N4 (29c9f10); RL-47 diff APPROVED r2 (a8403ce, minors
  N1-N3); RL-48 diff APPROVED r1 (e159c4d, minors N1-N5, N1 to fix before release).
- wave 6 run `wf_734a3b6e-966`: RL-46 merge main + red team r1 on the merged build; RL-47 r2 minors; then
  RL-48 merge digest + r1 minors (N2 recorded as a later fix).
- Owed after release: RL-45 AC-19 manual tmux run with a logged-in Claude (owner decision 2026-12-17:
  moved after release; ask the owner before using their login).
- wave 6 done: RL-46 red team r1 PASS on the merged build (a86fd5e); RL-47 r2 minors (7286bb7); RL-48 r1
  minors N1 N3 N4 N5 (9794a22), N2 recorded in the spec as a later fix.
- v0.1.67 (RL-46) landed 2c3629c, CI and release green, handed off (hub first, `proposed-by`).
- v0.1.68 (RL-47) landed 0507d98: release green, CI red on timing-flaky tests (aide-digest.test.ts:371
  and :865, assign.test.ts:774). Cause of :865 was a code fault (an expired digest ask could be pasted).
- Fix b257f85 (code), 80c834f, 65ecda1 (tests), then v0.1.69 (RL-48) landed 1c7e210: CI and release green.
- Handed off 0.1.68 and 0.1.69 to mesh-ai (deploy 0.1.69, hub first, `aide-pin`).
- Lab: hub v0.1.67 (DEPLOY-267) and v0.1.69 (DEPLOY-268, v0.1.68 skipped) live; arthas daemon at 0.1.69.
  MA-1 lab checks wait for the owner's `meshctl login`.
- **Releases 1-6 done.** Open after release:
  - RL-45 AC-19: done 2026-12-17 with the owner's approval, PASS (`RL-45-tmux-run.md` "Run 2"; minor
    observations O1-O3).
  - Later fixes recorded: RL-48 N2 (stale sync reply); RL-46 red-team harness F1-F3; the update gate's
    cached hub version (own spec).
  - Lab MA-1 on arthas (mesh-ai `progress/B-381.md`, 2026-12-17, hub and daemon 0.1.69): pack add, the 7
    pack tools, the answers and AC-8 (b) pass. Observations for a later fix spec:
    L1 the first supervised start waits on the trust question in a hidden window and stops after 10 min
    (setup or start should say how to answer it, or show the pane);
    L2 the aide pane takes the tmux server's environment, not the daemon's (spec Deviation; the guide
    should name `tmux set-environment -g` for a systemd daemon);
    L3 `mesh aide restart` on an idle aide seems to do nothing; it acts at the next minute tick (same as
    AC-19 run O1: say so in its output);
    L4 the 10-an-hour limit for asks from sessions should be in the `mesh aide ask` help.
    Proposals, digests and the pin are not yet checked in the lab.
- Owner request 2026-12-17: fix AC-19 run O1-O3, and move the supervised aide out of the tmux session
  `mesh` (it broke the owner's own session `mesh`, prefix+L). RL-49 on `feat/aide-tmux`
  (`../mesh-harness-wt-aide-tmux`), run `wf_cb4f98e9-5fd`: spec, review, red tests, build, diff review.
  Also lab L1 and L4 if cheap. Then release 0.1.70 (no hub change) and hand off.
- RL-49 diff APPROVED r1 (minors N1, N2, N4 fixed; N3 checked at the bump). v0.1.70 landed 98c97ec, CI and
  release green, handed off. RL-49 AC-14 done with the owner's approval: PASS (`RL-49-tmux-run.md`; O1-O4 minor,
  O2: a person's own exit restarts the aide after 1 min). Lab L2 (the pane's environment) stays a guide note.
- Owner approval 2026-12-17 (in this session, "go for all of it unattended until all done"): the mesh-ai
  request B-393/B-394 (plan mesh-ai `docs/plans/2026-12-17-deputy-assigned-autonomy-plan.md` Phase 2
  B-p2b and Phase 3 B-p3a). RL-50 `stage-caps-s2` (`feat/stage-caps-s2`) and RL-51 `debrief-split`
  (`feat/debrief-split`), run `wf_703637ee-ed4`; release together as 0.1.71, hub first; send mesh-ai the
  tag, the feature names and the residual-step contract.
- RL-50 diff APPROVED r1, RL-51 diff APPROVED r2 (minors fixed). v0.1.71 landed a2315a8 (2026-12-18), CI
  and release green; handed off to mesh-ai with the feature names and the RL-51 gateway contract,
  plus two musts: always send `may_decide` on a Deputy stage; change `deputy-rows-land.mjs` (point 8).
- 2026-12-18 mesh-ai status: B-392 merged and deployed (DEPLOY-272). Hub 0.1.71 waits on purpose for
  mesh-ai B-394 (land script, escalations, residual pointer) to merge and deploy, then the hub deploy
  and a /healthz check. Nothing blocked on mesh-harness.
- mesh-ai B-394 merged and deployed (DEPLOY-273). Hub 0.1.71 then waits for the land-script copy MRs in
  vpc-node-agent, rust-ovs and frr-dplane-ovs (held by intermittent GitLab ssh publickey refusals);
  mesh-ai sends the DEPLOY id and /healthz features after the hub deploy.
- **0.1.71 deployed** (mesh-ai report 2026-12-18): hub DEPLOY-274 (vpc-infra-deploy 7977d1a5); /healthz
  0.1.71 lists `stage-caps-s2` and `debrief-split`. Before it: mesh-ai B-394 DEPLOY-273 (dd147033b); the
  land-script copies merged in vpc-node-agent (NA-1776), rust-ovs (ROVS-377), frr-dplane-ovs (FRR-286).
  First tick: no open debrief, no split. The first real split comes with the next Deputy-assigned
  review; mesh-ai reports failures here. The mesh-ai session also upgraded the local mesh to 0.1.71.
- 2026-12-18 bug from mesh-ai (G134.file ran in the stale `v6worktree/vpc-node-agent`; the first sorted
  checkout match wins): RL-52 on `feat/checkout-rank`, run `wf_47ef978e-50a`; release 0.1.72 (daemon only).
- RL-52 diff APPROVED r1 (minors N1 N2 fixed, N3 a Deviation). Flake fix 11d30c4 (RL-47 AC-2, the fake
  clock waits for the reconcile). v0.1.72 landed e5bb23d: release green; CI red on ubuntu only, test
  aide-pin-daemon.test.ts:344 timed out (flake fix in progress on `fix/pin-flake`); hand-off waits for
  a green CI.
- Flake fix dd81fe4 (RL-48 AC-4 pin test, the World's 500 ms hub limit ended the held claim); CI green.
  v0.1.72 handed off to mesh-ai.
- 0.1.72 deployed (mesh-ai): hub DEPLOY-275 (the daemons' update gate needs the hub at the same version
  first); ghost-arthas daemon 0.1.72; ghost2-arthas not upgraded. `mesh runs` shows G160.deputy and
  G161.deputy ran in `v6worktree/vpc-node-agent` at b0a478c (confirmed: both ended 23 h before the
  upgrade). Open: the first vpc-node-agent run on 0.1.72 must name `~/vpc-devel/vpc-node-agent`; mesh-ai reports it.
- Owner 2026-12-18: fix follow-ups 1-8 as one release (RL-53, `feat/aide-followups`, 0.1.73); in parallel
  the guide "standalone or joined to a team hub" (`feat/docs-solo-team`) and a Claude doc for an
  internal colleague who joins the team mesh through Kanidm. Run `wf_184bb652-1fb`.
- Main moved meanwhile (another session): v0.1.73 RL-53 aide scope, v0.1.74 RL-54 watch a run (hub
  schema 16). My follow-ups spec became RL-55; diff r4 M1 (merge with main) closed by the merge 745478a.
  v0.1.75 landed a2971c4 (RL-55 + the guide `docs/guide/standalone-or-team.md`), CI and release green,
  handed off (hub first). Join guide for colleagues: the Claude doc "Join the team mesh"
  (https://claude.ai/artifact/2TGUaVZaGkzf11GNL9rwMr, private to the owner).
- Owner 2026-12-18 "deploy it now": hub v0.1.75 deployed by this session as DEPLOY-278 (vpc-infra-deploy
  c1a6c6a4; digest sha256:ae516e6e...; Argo CD auto-sync from develop took about 10 min). /healthz: 0.1.75,
  schema 16, 43 features. Rollback: v0.1.74 sha256:16369aa3... The local daemon is not upgraded here.
