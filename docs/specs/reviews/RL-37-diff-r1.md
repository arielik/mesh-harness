# RL-37 diff review, round 1

Commit d6a771c (fix/stale-sessions). Reviewer: an independent Claude subagent (Opus 5.5), 2026-12-15.
Verdict: changes requested. No major finding. Three minor findings and five nits.

| # | Severity | Finding | Answer |
|---|---|---|---|
| M1 | minor | A merged record kept its Claude session ids, so a later resume revived it instead of the survivor. | Fixed: the merged record's ids are cleared. Test. |
| M2 | minor | With two records holding the same step, the survivor could be the one the hub does not count as the holder. | Fixed: a group where more than one record holds a step is not merged. Test. |
| M3 | minor | Autopilot nudged and escalated a suspended session (nudges queued, a false escalation, then both typed after fg). | Fixed: `decide` returns nothing for a suspended session. Test. |
| N4 | nit | Messages queued for a merged record fail instead of going to the survivor. | Kept, written in the spec: rare, and the sender sees the failure. |
| N5 | nit | `suspended` stayed on an ended session; jump said to fg it. | Fixed: `end` removes it, and jump checks the state. Test. |
| N6 | nit | A remote end could not stop a suspended session without a pane on record. | Fixed: it is ended by its pid (SIGTERM, then SIGCONT). |
| N7 | nit | The spec and `mesh ls` disagreed on the pane in the text; a dead line copied the step. | Fixed: `mesh ls` names the pane; the line is removed. |
| N8 | nit | After SIGTERM and SIGCONT, Claude could stop again on SIGTTOU while resetting the terminal (not verified). | Kept: not verified against Claude Code; the next reconcile then shows it as suspended again, which is true. |
