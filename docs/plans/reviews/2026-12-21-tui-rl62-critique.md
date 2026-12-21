# RL-62 critique: function and UI design

Plan reviewed: `docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md` (draft, base `main` b80ec56, 0.1.82).
Brief: owner findings F1-F6. Screenshots: picture 1 (user ghost, Detail at ~200 columns) and picture 2 (user ghost2).
Date 2026-12-21. Read-only: no source file or plan edited, nothing committed.

How this was checked: every file:line claim in §2 that the findings below rely on was read in the code. The live
state was read without changing anything: the b-ingest transcripts in `~/.claude/projects/-home-ghost2-vpc-devel-wt-audit-b-ingest/`,
`mesh ls --json`, `~/.claude/sessions/<pid>.json`, the tmux servers' environment.

Most of the root causes hold up:

- F1: `renderList` pushes the header before the items (render.ts:448-450), and `forYouLine` uses the session
  NAME width and `ageEnd` (render.ts:197-210).
- F2: `listHints` has 23 entries (render.ts:379-410).
- F3: `aideHeaderPart` returns `aide ${openProposals}` (render.ts:1063-1067).
- F4: there is no preview setting (settings.ts:45).
- F5: `DebriefSummary` (hub.ts:714-729) and `debriefs()` (service.ts:2384-2425) are as the plan says.
- F6:
  - the `derived-from` record is present (line 2, byte 202) in the 2.1.353 child transcripts;
  - the parent `mesh-ai (develop)` holds `50c47333…` in `claudeSessionIds`;
  - `applyHook` stores any hook pane (session-state.ts:185);
  - `HEADLESS_ENV_UNSET` is at headless.ts:12;
  - `restartSession` checks only `paneExists && pidAlive` (restart.ts:326);
  - `captureSubagent` is at daemon.ts:1154-1190.
- O3: `applyTranscriptMtime` drops `ctxTokens` when a read finds none (session-state.ts:505-508).

The findings below are where the plan is wrong, incomplete or weak.

---

## A. Functionality

### C-1 (must) · The lineage misses one of the three children in the pictures and every short child on an older Claude Code

**Evidence.**
- `527f4f66-….jsonl` in the b-ingest project folder has no `derived-from` record at all. It is the 34 KB transcript
  of the child that ended at 11:03, and every record in it says `"version":"2.1.238"`. Picture 2 shows
  `b-ingest-53` with CLAUDE `2.1.238↑`. The other two children (2.1.353) have the record at line 2.
- So for children on an older Claude Code, the plan's first signal is absent, and signals 2 and 3 (`/proc/<pid>/environ`
  and ppid) only work **while the child runs**.
- §3.7 runs the link "at most once per 30 s sweep", and the transcript sweep is `transcriptMs: 30_000` (daemon.ts:436).
  A `claude -p` gate-advisor turn takes 20-60 s, so many such children end before the sweep and stay unlinked for
  good. REQ-62-20 does not say *when* the live signals are read.
- The 16 KB head read is also fragile. The 2.1.238 file starts with a `queue-operation` record that holds the whole
  role prompt (`"type":"queue-operation","operation":"enqueue",…"content":"You are the gate-advisor…"`). If a
  version writes that record before `derived-from`, a long prompt pushes the record past 16 KB.

**Amendment.**
- Read the live signals **synchronously on the first hook of a new session**. The pid is known from the hook, and the
  child is alive at SessionStart. Store the raw values at once, as `lineageHints: { claudeSessionId?, claudePid?,
  ancestors: number[] }`, and resolve them to a parent sid later. A parent recorded after the child (for example
  after a daemon restart) then still links.
- Keep the 30 s sweep only to resolve stored hints and to read the transcript head.
- Read the head as "the first 20 records or 64 KB, whichever comes first", not 16 KB.
- New REQ: "a child whose process exits 2 s after SessionStart and whose transcript has no `derived-from` is linked,
  by environ or ppid".
- Change WP0's spike list from "check" to "known": 2.1.238 does not write `derived-from`. Find the first Claude Code
  version that does.

### C-2 (must) · A parent that ends before its children hides live sessions and leaves a stale `paneOf`

**Evidence.**
- §3.7 says children are drawn "in the parent's group, whatever their own state", and "when the parent has ended,
  its children fold under it in ENDED". Folded is the default.
- So if the parent ends or crashes while its `claude -p` children still run (they are not killed with it), the
  working children disappear into a folded ENDED row.
- Only needs-you and stalled children are lifted out of the tree.
- `paneOf` still points at the dead parent's pane. Tmux reuses pane ids after a window closes, so `⏎ jumps to the
  parent's pane` can land in an unrelated program. That is the same class of bug O9 fixes.

**Amendment.**
- Add a rule: a live child of an **ended** parent leaves the tree. It shows in its own group as
  `↳ of <parent> (ended)` in STATUS.
- When the parent is not live, `⏎` on a `paneOf` child is refused: "its parent ended; no pane to jump to".
- Add both to REQ-62-25/26 and to the tree unit tests ("parent ended, 2 children working").

### C-3 (must) · The O3 CTX fix brings back a wrong CTX after `/clear`

**Evidence.**
- The value is dropped on purpose today. session-state.ts:505 says "A read that found no assistant message (a new
  transcript after /clear) clears the old value".
- After `/clear`, Claude Code writes a new transcript file and `applyHook` takes the new `transcriptPath`
  (session-state.ts:187). The first read of that file finds no usage record.
- REQ-62-30 ("a tail with no usage record keeps the last `ctxTokens`") would then show the old 80 % on a session
  that has just been cleared, until its next reply.

**Amendment.** Keep `ctxTokens` only when the transcript path is the same as at the last read. Store
`ctxPath` next to `ctxTokens`. When the path changed, or a SessionStart with `source: clear` arrived, reset to
"—" and let the growing read-back (64 KB → 512 KB → 4 MB) find the first value. Add a fixture: `/clear`, then a new
transcript with no assistant turn, then CTX "—".

### C-4 (must) · F5 item 3 is not solved: ABOUT repeats the other columns, and at 120 columns it is gone

**Evidence.**
- §3.6 rule 2 builds `review N findings of <agent> on <repo> (run of <slot date>)`. Each part of that text is already
  in SOURCE (agent), REPO, ITEMS and WAITING (age).
- In M1, the ABOUT cell of G169 reads "review 5 findings of code-quality-audit on infra (run of Fri 18 Dec)", next to
  the cells `code-quality-audit · p-8`, `infra` and `5`. The only new fact is the run date.
- At 120 columns (M2, M4) ABOUT is dropped, and SOURCE takes the room for the preset name (`· routine-audit`), which
  tells the person even less.
- The owner asked for "a friendlier, usable description". The thing that tells two infra audits apart is **what
  they found**, and the plan already fetches that: `top`, at most 3 items as `S<n> <title>` (§3.6 hub fields).

**Amendment.**
- ABOUT = the worst item's title plus a count: `S1 secrets read from a world-readable file in deploy.sh · +4`. Fall
  back to rule 1 (a non-generic step title), then to `N findings to review`.
- Drop the generated "review N findings of …" text.
- Keep ABOUT at every width ≥ 100, and drop the preset from SOURCE first (the preset name only in the opened
  debrief).
- Width order under 160 columns: ABOUT shrinks down to 24, then SOURCE drops `· pulse`, then ABOUT goes (< 100).
- Extend Appendix A. Ask mesh-ai to also write a one-line headline of the report (the audit agent knows what it
  found), and let the hub pass it as `headline` when present. A templated title (`Review {agent} findings on
  {repo}`) still only repeats SOURCE and REPO.

### C-5 (should) · Inherited environment can link sessions that were not started by the "parent"

**Evidence.**
- `derived-from` (`via: subprocess`) and `CLAUDE_CODE_SESSION_ID` are both inherited through the environment.
  Any long-lived process started from a Claude Bash tool passes them to everything it starts later. A tmux server
  is the main case.
- This machine has hundreds of private tmux servers started by agents (`/tmp/tmux-1015/meshdesign-*`,
  `meshlabel-*`: the RL-59 smoke recipe). The user's main server (pid 1870012) is clean today.
- A Claude session started in such a pane, hours after the agent that started the server has ended, would be linked
  to that dead session. Then by C-2 it would be hidden in a folded ENDED row.
- Rule 3 (ppid) is the only signal that proves "started by".

**Amendment.**
- A link from environ or the transcript is accepted only if the parent was **live when the child started**
  (`parent.startedAt ≤ child.startedAt ≤ parent.endedAt ?? now`).
- When the child is live at first sight, a link that is not confirmed by the ppid chain is stored as
  `parentVia: "transcript-unverified"` (or `environ-unverified`). An unverified child is never folded away or
  hidden; it shows `↳ of <parent>?`.
- Add fixtures: a tmux server started inside a Claude Bash tool, and a session started there after the parent
  ended.

### C-6 (should) · SUB mixes two different things and makes the column come and go

**Evidence.**
- SUB = running child sessions + running Task subagents (REQ-62-27).
- In M1 the parent shows `SUB 3`, and its unfolded tree shows 3 rows, but they are 2 running children + 1 ended
  child, while the 3 is 2 children + 1 Task subagent. The person reads "3 children" and counts 3 rows that are not
  the same 3.
- Task subagents (Explore, general-purpose) start and stop all the time in normal sessions. With `hideEmpty`, the SUB
  column appears and disappears across the whole list every few seconds, and STATUS width shifts each time.

**Amendment.**
- SUB counts child **sessions** only (the rows you can unfold), running ones. Task subagents go in STATUS as
  `· 1 Task (Explore)` and in the Detail SUB-AGENTS fact.
- `hideEmpty` has hysteresis: once shown, the column stays for the run, or for 10 min after the last value.
- The parent's STATUS drops `· 2 sub-sessions`, since SUB already says it.

### C-7 (should) · Folded by default goes against what the owner asked for

**Evidence.**
- The owner said: "I would expect to see them like in a child/parent relationship … indented under their parent".
- Open question 2 picks folded "because the owner's complaint was clutter". The complaint in picture 2 was three
  unrelated ENDED rows with no link to their parent, not too many rows.
- Folded by default shows a number and hides the relationship the owner asked to see.

**Amendment.** Default `subSessions: open`. Children show while they run and fold away 10 min after they end (as
planned). More than 6 children fold to 5 plus `… k more` (as planned), so 50 children cost 6 rows. `folded` stays
an option.

### C-8 (should) · O11 is a misread; drop REQ-62-35's premise

**Evidence.**
- In picture 1, `t asks` is on the `◆ aide stopped` line (the same y as that line), not on the hint row.
- aideline.ts:89 does this on purpose: `return spread(left, "t asks", width)`.
- So there is nothing to reproduce. The real defect is O1 (an aide line for a stopped aide, with `t asks` that
  cannot work).

**Amendment.**
- Remove O11 and open question 9.
- Keep a smaller REQ-62-35: every chrome line ≤ width with the ambiguous glyphs counted as 2. That is a cheap guard,
  not a bug hunt.
- Also check that `t asks` is not drawn when the aide is `stopped`/`down` (REQ-62-31).

### C-9 (should) · The `y` hint on a closed debrief row breaks v2 M2 and the plan's own §3.6

**Evidence.**
- v2 M2 (docs/analysis/2026-12-19-tui-redesign-v2.md:23): "No decisions on list rows. `y`, `d`, `s` … work only
  inside an opened item".
- §3.6 and REQ-62-18 say "`y` (inside the opened debrief)".
- But the §3.3 table row "a debrief", and the hint lines of M2 and M3 (cursor on a closed debrief row), show
  `⏎ open · y start debrief`.

**Amendment.** Debrief row hint: `⏎ open · z snooze 1h · b next debrief · i next · ? keys · q quit`. `y starts it`
appears only in `openHints` of an opened debrief, and in its KEYS fact. Fix M2 and M3.

### C-10 (should) · WP4 needs WP2's protocol fields; WP4 and WP6a both touch columns; protocol types should land first

**Evidence.**
- REQ-62-11 (WP4, wave 1) needs `Session.paneOf`, which WP2 adds to src/protocol/session.ts in the same wave.
  WP4's worktree does not type-check without it.
- §5 gives WP4 a `loadColumns` test, but WP6a owns columns.ts (`sub`, migration).
- WP2 (`--json`) and WP6a (text) both change `mesh ls` (src/cli/ls-command.ts).
- WP4 → WP5 → WP6b all rewrite `composeLayout`, render.ts and tui.ts, so the TUI side is a serial chain. Only the
  daemon and hub WPs really run in parallel.

**Amendment.**
- Add **WP-P (wave 0, ~1 h)**: the protocol fields only (`Session.parent/parentVia/paneOf/subagents/lineageHints`,
  `DebriefSummary` additions, `HUB_FEATURES`). Merge it before wave 1.
- Give the `columns` migration test to WP6a. Give ls-command.ts to WP6a only; WP2 only adds the fields.
- Say in §7 that the TUI chain is serial, and size the waves that way.
- WP3 merges before WP2 (already planned). Write it as a hard gate, because both touch daemon.ts and
  session-state.ts.

### C-11 (should) · The mesh-ai ask needs its own WP; the owner asked for it to be filed

**Evidence.**
- The owner asked for the mesh-ai ask to be written under mesh-ai `docs/prompts/`, pushed to `develop`, with a
  backlog id.
- Appendix A is "draft only; not filed", and §7 has no WP for it.

**Amendment.** Add WP-A (after the owner approves the plan): reserve the id with mesh-ai `scripts/reserve-id.mjs`,
write the prompt with C-4's headline ask added, add the BACKLOG row, and push to mesh-ai `develop`. It does not
block RL-62.

### C-12 (nit) · Smaller function points

- **Kind signal.** Each record of the child transcripts carries `"entrypoint":"sdk-cli"`, in both 2.1.238 and
  2.1.353. Interactive sessions have `entrypoint: "cli"` in `sessions/<pid>.json`. Use the transcript's
  `entrypoint` for `kind: print` (REQ-62-23). It works after the child ends and on macOS; `/proc/<pid>/cmdline`
  works only on Linux and only while the child runs.
- **Negative cache.** §3.7 re-reads the transcript head of every unlinked live session every 30 s, "until it is
  linked or ended". `derived-from` is written at start, so after one read that has seen 20 records, cache "no
  link".
- **Grandchildren.** A child that runs `claude -p` is not covered. Specify depth: draw up to 2 levels, deeper ones
  flat under the level-2 node, and SUB counts direct children only.
- **Group counts.** A working child under an IDLE parent: does WORKING (n) count it? Say that group heads count the
  rows drawn in that group.
- **`i` and `mesh jump --next`.** REQ-62-17 adds debriefs to `i` but keeps `mesh jump --next` without them. Say
  so in `?` and in the release note, or pass debriefs in both.
- **"No new per-debrief store query".** `dueAt` needs `slaState(st, byId, plans, now)` (service.ts:6611), which
  takes the goal's plans. Check that `debriefData` already loads them, or allow one cached plan read per goal.
- **Other users and machines.** `parent` is local only (REQ-62-20), so the `m` panel and the hub fleet view show
  children flat. Say so in §3.7. Each OS user has their own daemon, so cross-user parents are out of scope.

---

## B. UI design

### C-13 (should) · Tree glyphs break the icon column, the main scanning column

**Evidence.**
- In M1 and M3 the state icon is at column 2 for top-level rows (`› ◐ ▾ orchestrator`) and at column 6 for children
  (`    ├ ◐ review-95`).
- The parent's fold mark takes 2 columns from its NAME (`orchestrator (mai…` at 200 columns in M3), so parent and
  sibling names no longer line up.
- RL-59 made the icon gutter the thing you scan for state.

**Amendment.**
- Keep the cursor and icon at the same columns for every row, and put the tree inside the NAME cell:
  - parent: `▾ orchestrator (main)`;
  - child: `  ├ review-95`;
  - other rows: unchanged.
- Name the ASCII fallbacks in the legend (`v`/`>` and `|-`/`\`-`), next to `≡`→`=`.

### C-14 (should) · Header counters: offers counted twice, and a different wording at 120 columns

**Evidence.**
- §3.4 counts offers in both `for you` and `offers`. v2 M6 says "the header counts each once".
  `for you (2) · offers (1)` reads as 3 things.
- The short form at < 120 columns is `need you 1 · for you 2 · offers 0`: different words ("need" against "needs")
  and no parentheses. The owner's own form is `offers (0)`.
- The full form fits in 120 columns: `mesh 0.1.83 · dev01 · needs you (1) · for you (2) · offers (0) · debriefs (4)`
  is 77 columns, plus `aide idle`.

**Amendment.**
- `for you (n)` counts FOR YOU rows that are not offers. The FOR YOU head says `FOR YOU (3) · 1 offer`.
- One wording at every width, with parentheses kept. Under 100 columns drop the words, not the numbers:
  `! 1 · for you 2 · offers 0 · debriefs 4`.
- Single-space separators (` · `), as in the RL-59 header.
- Zeros dim, as planned. That is the right answer to "zeros noise" given the owner asked for `offers (0)`.

### C-15 (should) · The debrief pane at small heights and narrow widths

**Evidence.**
- At 80x24 the cap is `clamp(floor(24/5), 2, 8) = 4`, so the pane takes 6 rows. Header 1, notice, aide and hint 3,
  FOR YOU 2 + head + gap: about 9 rows are left for sessions.
- At 80 columns the fixed columns STEP 13 + SOURCE ≥ 10 + REPO 16 + ITEMS 5 + SEVERITY 16 + WAITING 7, plus 6 gaps
  and the indent, need about 100 columns. §3.6 gives no drop order below 120.

**Amendment.**
- Under 30 rows the pane is one line: `─ DEBRIEFS (9) · worst S1 G169 infra · b opens ─`. With the cursor inside
  (`b`), it grows to the cap.
- Column order to drop (narrowest first): SOURCE preset, SOURCE pulse, REPO width 16 → 10, SEVERITY → worst only
  (`S1 +4`), ABOUT.
- Add 80x24 and 100x30 snapshots to REQ-62-14.

### C-16 (nit) · Debrief pane cells

- **STEP.** `G169.debrief`: the `.debrief` suffix repeats the pane's title. Show `G169` (width 6) and give the
  7 columns to ABOUT.
- **WAITING.** `3d !` is cryptic. Use the warn colour on the WAITING cell plus `3d over`, or `!` with a `?`
  legend.
- **SEVERITY.** Appendix B rejects severity colour. Colouring only the S1/S2 count in the warn role, like
  `needs you`, helps the worst-first order to be seen. One role, not a palette.
- **SOURCE.** `pulse p-8` is an internal id. Show the pulse's name if the hub has it, else leave out `p-8` from
  the row (it stays in the opened debrief).

### C-17 (nit) · Hint line and aide state

- The aide state is in two places: the header's right part (`aide idle`) and the aide line (`◆ aide idle  t asks`)
  in M2, M3 and M4. Show it in the header only when the aide line is hidden (stopped, down, or `aide: off`).
- `N new` (RL-56) was a recent, much-used addition. Consider keeping it on the live-session line at ≥ 120 columns,
  after `/ find`. Everything else in §3.3 is the right cut.
- The parent's `→ unfold` / `← fold` hint is good. Also put `→` and `←` on the parent row in the `?`
  SUB-SESSIONS section (already planned), so they can be found without the hint.

### C-18 (nit) · Consistency and layout

- **Preview.** Off by default, no `/local/preview` read, and a toggle in `c`: that solves F4. Release note:
  "preview is now off; `c` → Preview turns it on".
- **Fixed pane.** It leaves a block of empty lines between ENDED and DEBRIEFS (M1, 3 lines). That is right for a
  fixed pane. Keep the rule line, so the eye finds the pane in the same place.
- **Sticky header** (REQ-62-1). Good. Make sure the `↑ N more lines` marker comes **after** the sticky header line,
  not before it.

---

## Verdict

**Revise before the build.** The structure is right and consistent with RL-59: three sections, one cursor, a
fixed debrief pane, a hint line per context, preview off by default, and pane safety for children.

Four musts:

- C-1: the lineage misses short children and older Claude Code.
- C-2: a dead parent hides live children.
- C-3: the CTX fix regresses `/clear`.
- C-4: ABOUT restates the columns, so the owner's "usable description" is not solved.

Also:

- The shoulds C-5..C-11 and C-13..C-15 change REQs, mockups and the WP table, so the plan has to be amended before
  wave 0. C-7 changes a default the owner will see first. C-9 and C-14 fix contradictions with v2.
- The nits can go into the amended plan without another review round.
