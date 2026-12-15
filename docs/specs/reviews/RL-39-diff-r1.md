# RL-39 diff review, round 1

Commit e380d4c (feat/kill-suspended). Reviewer: an independent Claude subagent (Opus 5.5), 2026-12-15.
Verdict: approve. No major finding. Four minor findings and four nits. Checked and sound: only a live,
suspended session whose /proc state is T at the call; another user's process fails with EPERM (409); the
TUI confirm keeps the sid taken at `x`; the 3 s wait is asynchronous.

| # | Severity | Finding | Answer |
|---|---|---|---|
| M1 | minor | Only /proc state T was checked, not that the pid is still the session's Claude: a reused pid of another stopped job could be signalled. | Fixed: `claude agents` must list the pid with one of the session's Claude ids. Test. |
| M2 | minor | The kill did not flush the hub link (a held step paused late). | Fixed: ends through `endRunSessions`, like a remote stop. |
| M3 | minor | `mesh kill <loose selector> --yes` killed the first of several matches. | Fixed: several matches without one exact sid or name are refused and listed. |
| M4 | minor | Neither question said the session holds a step. | Fixed: "It holds step X, which pauses." Test. |
| N5 | nit | A JSON `null` body answered 500. | Fixed: 400. Test. |
| N6 | nit | `--yes=no` counted as `--yes`. | Fixed: `--yes=…` is refused (exit 2). Test. |
| N7 | nit | The ended reason is another one when something ended the session during the wait. | Spec says so. |
| N8 | nit | The spec omitted the 501. | Spec lists it. |
