# RL-67 spec review, round 1

Verdict: CHANGES REQUESTED. Reviewer: Claude Opus 5.6, effort high, read-only, 2026-12-23, on revision 1 (not kept in
git). The reviewer read the code and queried the local daemon database; it started no session and ran no tests.
This file holds the findings in short form and what revision 2 did with each.

| # | Severity | Finding | Revision 2 |
|---|---|---|---|
| 1 | BLOCKING | A `mesh new` subprocess swallows a failed launch record; the text is lost silently | Taken: in-process start, REQ-DP-8 |
| 2 | BLOCKING | The placeholder sid does not always survive; an early message fails or expires | Taken: text kept by pane until the first hook, REQ-DP-10 |
| 3 | BLOCKING | "Delivered" only means tmux exited 0 | Taken: confirmed by `UserPromptSubmit`, REQ-DP-13 |
| 4 | BLOCKING | The decide request would block for up to 90 s per session; the client waits 30 s and the TUI takes no key | Taken: rows first, work after, REQ-DP-7, 17, 23 |
| 5 | BLOCKING | "The next Stop" is the wrong answer after Esc | Taken: `promptId`, REQ-DP-29, 30, spikes S-1, S-2 |
| 6 | BLOCKING | The person's "yes, do it" is refused when it is delivered by the Stop of a non-person turn | Taken: REQ-DP-19 |
| 7 | BLOCKING | The direct `@repo` form is what the owner described, and it was last | Taken: it is release 1, REQ-DP-3, 4 |
| 8 | SHOULD | A background command blocks delivery and answer | Taken: REQ-DP-15, 30 |
| 9 | SHOULD | A text can answer another open question by accident | Taken: REQ-DP-4, 21, 27 |
| 10 | SHOULD | The draft check is in cli and cannot be used by the daemon as it is | Taken: REQ-DP-14 |
| 11 | SHOULD | One blocked target delays all answers by 10 minutes | Taken: REQ-DP-31 |
| 12 | SHOULD | The wake must carry the question | Taken: REQ-DP-32 |
| 13 | SHOULD | A full session is heavy for a question; use a headless read-only run | Put to the owner: D2, REQ-DP-35, spike S-3 |
| 14 | SHOULD | All-or-nothing at confirm costs a whole round | Taken: REQ-DP-23 |
| 15 | SHOULD | Duplicate and supersede keys are not defined for a list | Taken: REQ-DP-24 |
| 16 | SHOULD | Repo lookup: row limit, fallback to runner checkouts, precedence | Taken: REQ-DP-1, 2, 26 |
| 17 | SHOULD | The trust mark is wrong under a trusted parent | Taken: "may ask", REQ-DP-21 |
| 18 | SHOULD | `HEAD` is the wrong base for a worktree | Taken: REQ-DP-25 |
| 19 | SHOULD | Slash commands have no path in development repos | Taken: REQ-DP-12 |
| 20 | SHOULD | The `t` prompt joins the lines of a pasted text | Taken: REQ-DP-5 |
| 21 | SHOULD | A session name is not safe on the command line | Taken: REQ-DP-11 |
| 22 | SHOULD | The privacy and retention claims did not match the code | Taken: REQ-DP-34 |
| 23 | SHOULD | Mixed versions: one unknown row hides all proposals | Taken: Rollout, AC-12 |
| 24 | SHOULD | A session started by the daemon gets the daemon's `PATH` | Taken: REQ-DP-9 |
| 25 | NIT | An answer that ends in a question has two states | Taken: REQ-DP-30 |
| 26 | NIT | Failed targets first | Taken: REQ-DP-16 |
| 27 | NIT | Say what the origin rule does not guard against | Taken: Safety |
| 28 | NIT | Too many knobs | In part: own text per target dropped; the limits stay |
| 29 | NIT | Missing acceptance criteria | Taken: AC-5 to AC-8, 10, 12, 14 |

The author checked findings 1, 2, 4, 5, 6, 17, 18, 20 and 23 against the code before the revision. The rest is
taken on the reviewer's evidence.
