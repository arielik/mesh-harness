# RL-62: TUI layout fixes, a debrief pane and sub-session trees (plan, target 0.1.83)

Status: **approved by the owner 2026-12-21** (see "Owner decisions" below; they override the text after them). Draft 2026-12-21, reviewed by the critic the same day
(`docs/plans/reviews/2026-12-21-tui-rl62-critique.md`, C-1..C-18) and amended here (§R). Base: `main` b80ec56
(0.1.82). No source file was changed to write this plan.

Read with: `docs/analysis/2026-12-19-tui-redesign-v2.md` (the RL-59 design: one cursor, FOR YOU rows, the aide
line, settings), `docs/analysis/2026-12-19-tui-redesign-v1-critique.md` and the ledger
`docs/plans/2026-12-19-tui-redesign-programme.md` (RL-59 to RL-61). The conventions stay: one list and one
cursor (v2 M1), no decision on a closed row (v2 M2), the hub reached only through the daemon (v2 S10), plain
wording, REQ ids, WP tables. RL-62 is free; nothing else uses it.

Mockups use generic sample data (repos `api-server`, `web-app`, `infra`, `billing-svc`, user `dev01`).
Every mockup line has exactly its stated width and each mockup exactly its stated line count; a script built
and checked them (one column per code point, as `cpWidth` counts these glyphs).

---

## Owner decisions (2026-12-21)

- **Plan approved.** Build in the waves of §7.
- **Open question 4: yes.** The aide line is hidden while the aide is stopped or down; the header says `aide stopped` / `aide down`.
- **O9 withdrawn (pane safety): accepted as is, nothing to do.** A child keeps the pane it records, exactly as in 0.1.82.
  Withdrawn: REQ-62-21, REQ-62-22, the "Pane safety (O9)" rule in §3.7, the `paneOf` field (WP-P does not add it), the
  pane-rule parts of WP2 (`applyHook` pane rule, delivery.ts, jump-pane.ts, restart.ts), the PANE fact in the Detail,
  the safety tests in §8, and the C-2 refusal of `⏎` on a child whose parent ended. Kept from C-2: a live child of an
  ended parent leaves the tree and shows `↳ of <parent> (ended)`. Where REQ-62-11 names `paneOf`, read it as
  "a linked child" only if a child has no pane of its own; otherwise a child previews like any session.

## R. Review amendments (2026-12-21)

The critic's verdict was "revise before the build": four musts, seven shoulds, seven nits. Every finding is
taken. Two are taken with a change, and the reason is given in the row.

| C | Sev | Finding | What changed |
|---|---|---|---|
| C-1 | must | Lineage misses short children and older Claude Code (the 2.1.238 child has no `derived-from`; a 20-60 s child ends before the 30 s sweep) | The live signals (environ, ppid chain) are read **synchronously on the first hook** and stored raw as `lineageHints`; the sweep only resolves hints and reads the transcript head (first 20 records or 64 KB). New REQ-62-37 (a child that exits 2 s after SessionStart with no `derived-from` still links). WP0 now starts from "2.1.238 does not write it" (checked again: 0 records in the 2.1.238 child, 1 in each 2.1.353 child) and finds the first version that does. §2.6, §3.7, REQ-62-20, §7. |
| C-2 | must | A parent that ends first hides live children and leaves a stale `paneOf` | A live child of an ended parent leaves the tree and shows `↳ of <parent> (ended)` in its own group. `⏎` on a `paneOf` child whose parent is not live is refused ("its parent ended; no pane to jump to"). REQ-62-21, 25, 26, tests in §8. |
| C-3 | must | The CTX fix brings back an old CTX after `/clear` | `ctxTokens` is kept only while the transcript path is the one it was read from (new `ctxPath`). A path change or a SessionStart with `source: clear` resets to "—", then the read-back (64 KB → 512 KB → 4 MB) finds the first value. `/clear` fixture added. §3.8 O3, REQ-62-30. |
| C-4 | must | ABOUT repeated the other columns and vanished at 120 columns | ABOUT is now **what the run found**: the hub's `headline` when mesh-ai sends one, else the worst finding's title, else a non-generic step title, else `N findings to review`. The generated "review N findings of …" text is gone. ABOUT stays at every width ≥ 100; the preset is only in the opened debrief. **Changed from the critic:** in the row, the `S1` prefix and `· +4` are left out, because the SEVERITY column says both (C-4's own point: no repeats); the full form `S1 <title> · +4` is used where there is no SEVERITY column (the opened debrief, the one-line pane, the bell). Appendix A asks mesh-ai for a one-line `headline` too. §3.6, REQ-62-14, 16, 19. |
| C-5 | should | Inherited environment can link a session to a "parent" that did not start it (tmux servers started from a Bash tool) | An environ or transcript link is kept only if the parent was live when the child started. A live child whose link the ppid chain does not confirm gets `parentVia: "environ-unverified"` or `"transcript-unverified"`, is never folded or hidden, and shows `↳ of <parent>?`. New REQ-62-38; tmux-server fixtures in §8. |
| C-6 | should | SUB mixed child sessions and Task subagents, and the column came and went | SUB counts running child **sessions** only (the rows that unfold). Task subagents go in STATUS (`· 1 Task (Explore)`) and in the Detail. `hideEmpty` has hysteresis: once shown, SUB stays for the run (or 10 min after its last value). The parent's STATUS no longer says `· 2 sub-sessions`. REQ-62-27, 28, mockups. |
| C-7 | should | Folded by default hides the relationship the owner asked to see | Default `subSessions: open`. `folded` stays an option. §5, REQ-62-36, open question 2 closed. |
| C-8 | should | O11 was a misread: `t asks` is on the aide line by design (aideline.ts:89) | O11 and its open question are removed. REQ-62-35 is now a cheap guard: every chrome line fits the width with ambiguous glyphs counted 2. REQ-62-31 also checks that no `t asks` is drawn for a stopped or down aide. |
| C-9 | should | The `y` hint on a closed debrief row broke v2 M2 | Debrief-row hint: `⏎ open · z snooze 1h · b next debrief · i next · ? keys · q quit`. `y` is only in the opened debrief (its hint line and KEYS fact). M2 and M3 fixed. §3.3, REQ-62-18. |
| C-10 | should | WP4 needed WP2's types; columns and `mesh ls` owned twice; the TUI chain is serial | New **WP-P** (wave 0, ~1 h): the protocol fields only. The columns migration test and `src/cli/ls-command.ts` go to WP6a only. §7 says the TUI chain WP4 → WP5 → WP6b is serial, and WP3-before-WP2 is a hard gate. |
| C-11 | should | The owner asked for the mesh-ai ask to be filed | New **WP-A** (after the owner approves): reserve the id with mesh-ai `scripts/reserve-id.mjs`, write the prompt (with the `headline` ask), add the BACKLOG row, push to mesh-ai `develop`. Non-blocking. §7, Appendix A. |
| C-12 | nit | Smaller function points | Kind `print` from the transcript's `"entrypoint":"sdk-cli"` (checked: all three child transcripts carry it), cmdline as a fallback. Negative cache once 20 records are seen. Depth: two levels drawn, deeper ones flat under level 2; SUB counts direct children. Group heads: `(n)` counts the group's top-level rows, `· k sub-sessions` the children under them (**refined**: a count that changes on fold would be confusing; a working child under an IDLE parent is counted on the IDLE head). `mesh jump --next` keeps its order without debriefs; `?` and the release note say so. `dueAt`: one plan read per goal, cached, as the RL-15 SLA sweep already does (service.ts:6607). `parent` is local only: the `m` panel and the hub fleet show children flat; cross-user parents are out of scope. |
| C-13 | should | Tree glyphs moved the icon column | Cursor and icon columns are fixed for every row; the tree lives inside the NAME cell (`▾ orchestrator (main)`, `  ├ review-95`). ASCII fallbacks `v`/`>` and `\|-`/`` `- `` in the legend. Mockups redrawn. |
| C-14 | should | Offers counted twice; a different wording at 120 columns | `for you (n)` excludes offers; the FOR YOU head says `FOR YOU (3) · 1 offer`. One wording with parentheses and single-space ` · ` separators at every width ≥ 100; under 100: `! 1 · for you 2 · offers 0 · debriefs 4`. Zeros dim. §3.4, REQ-62-8, 9. |
| C-15 | should | The pane at small heights and narrow widths | Under 30 rows the pane is one line (`─ DEBRIEFS (4) · worst S1 G169 infra · b opens ─`) and grows to the cap when the cursor enters it. Drop order under 160 columns written down (§3.6). 80x24 and 100x30 snapshots added to REQ-62-14; new mockup M5 (96x24). |
| C-16 | nit | Debrief cells | GOAL shows `G169` (width 6). WAITING: `3d over` in the warn colour. Only the S1/S2 count is coloured, in the warn role (Appendix B row updated). SOURCE shows the pulse title when the hub has one, never the id `p-8` (the id stays in the opened debrief). |
| C-17 | nit | Aide state twice; `N new` | The header shows the aide state only when the aide line is hidden. `N new` stays on the live-session hint line at ≥ 120 columns. `→`/`←` are in the `?` SUB-SESSIONS section. |
| C-18 | nit | Consistency | Release note: "preview is now off; `c` → Preview turns it on". The fixed pane keeps its empty block and its rule line. The `↑ N more lines` marker is drawn after the sticky column header (REQ-62-1). |

---

## 0. Decisions in one table

| # | Finding | Decision |
|---|---|---|
| F1 | FOR YOU rows sit under the session column header | Three sections, each with its own head. The column header moves to the top of the sessions (sticky). FOR YOU rows get their own layout: icon, name, text, age. |
| F2 | The hint line is a wall of keys | One short line per context (session, parent, child, ended, FOR YOU, debrief, open item). Everything else only in `?`. Decisions such as `y` only inside an opened item (v2 M2). |
| F3 | "o offer" makes no sense | Counters in the header, each thing counted once, zeros included and dim: `needs you (1) · for you (2) · offers (0) · debriefs (4)`. `o` stays bound, only in `?`. |
| F4 | Live preview always on | New setting `preview: off \| on`, default **off**. Off means no region and no `/local/preview` read. A release note says how to turn it on. |
| F5 | Debriefs flood FOR YOU with "Review report findings" | A fixed DEBRIEFS pane at the bottom with its own columns: GOAL, SOURCE, REPO, ITEMS, SEVERITY, ABOUT, WAITING. ABOUT says what the run found (the worst finding, or mesh-ai's headline once it sends one). The hub adds the source, severity counts and top items. `y` inside an opened debrief starts it. A mesh-ai ask (Appendix A, filed by WP-A) adds a report headline and descriptive titles; RL-62 does not wait for it. |
| F6 | `claude -p` children show as unrelated ENDED rows | The daemon reads the child's environment and process tree on its first hook, and its transcript's `derived-from` record later, and links it to a parent that was live when it started. Children show indented under their parent (open by default, `▸`/`▾` to fold). A SUB column counts running child sessions; Task subagents are named in STATUS. Ended children fold away after 10 min. A child never owns the parent's tmux pane (a safety fix). |
| O3 | CTX shows "—" on live sessions | A 64 KB tail with no usage record no longer erases the last value while the transcript path is unchanged; after `/clear` it resets. The daemon reads further back when it must. |
| O9 | A child records the parent's pane | Jump, say, restart and preview could reach the **parent's** pane. A child gets no pane of its own; `⏎` goes to the parent's pane only while the parent lives. |

---

## 1. Owner findings

From two screenshots of 0.1.82: picture 1 is user `ghost`, layout `auto` at about 200 columns (Detail at the right).
Picture 2 is user `ghost2`, the same layout.

- **F1.** At the top, the FOR YOU rows seem to take the REPO, STATUS, CTX and CLAUDE columns of the session table
  below. The text "debrief: Review report findings" sits under REPO/STATUS, and `⏎ opens · decide inside` sits
  under CTX/CLAUDE. The headers make no sense for those rows.
- **F2.** The hint line at the bottom is a mess, with too many options. Move labels (`L`), machines (`m`) and
  other rarely used keys to the `?` overlay only.
- **F3.** `o offer` in the hints makes no sense. Show offers on screen as a count, `offers (0)` most of the time.
  Do the same for other counters where it helps.
- **F4.** The live PREVIEW must be a setting, default OFF.
- **F5.** Debriefs: move them out of FOR YOU into their own fixed pane at the bottom, with their own columns. Each
  row shows 1) its source (audit, pulse or routine), 2) what it is about (which repo, which goal), 3) a friendlier,
  usable description than the constant "Review report findings". If the description needs a mesh-ai change, draft
  the ask.
- **F6.** Sessions like `b-ingest-95`, `b-ingest-53` and `b-ingest-30` (repo mesh-ai, a worktree folder,
  ENDED) are children that the main mesh-ai session started ("working · 5 shells running"). Show a parent/child
  tree, with children indented under their parent and collapsible. Add a column on the parent with a type or a
  count of running sub-agents. It must work for any repo.

Other defects seen in the pictures (O1-O15, details in §2.7):
- O1: the `◆ aide stopped` line.
- O2: the tmux `escape-time` line at the bottom of picture 1.
- O3: rows with CTX "—".
- O4: the `?` icon on every debrief.
- O5: `9 for you · aide 0` in the header.
- O6: the CTX/CLAUDE headings over FOR YOU.
- O7: the KEYS line of an ENDED session.
- O8: PREVIEW on an ended session.
- O9: the shared pane.
- O10: `claude -p` children shown as `interactive`.
- O11: withdrawn after review (C-8): `t asks` is on the aide line, by design (aideline.ts:89); the defect is O1.
- O12: the FOR YOU name width.
- O13: "5 shells running".
- O14: "start it with" on a debrief, with no key to start it.
- O15: debrief order.

---

## 2. Root causes

### 2.1 F1: FOR YOU under the session columns

- `renderList` (src/cli/tui/render.ts:448) pushes the session column header (`headerCells`) **before** the scrolled
  items. The first items are the FOR YOU head and rows (render.ts:458-472), so the header sits above FOR YOU
  whenever FOR YOU is not empty. The Detail and Band layouts call the same `renderList` (layouts.ts:370 and 397 for Detail, 343 for Band).
- `forYouLine` (render.ts:197-210) lines FOR YOU up with the session columns on purpose: NAME takes the
  **session** NAME width (`listColumns`, render.ts:184-187, grown to the longest session name), the text starts
  where REPO starts, and the age ends at the AGE column (`ageEnd`, render.ts:190-194). The text therefore
  covers REPO and STATUS, and CTX/CLAUDE stay empty.
- `forYouHead` (render.ts:223-228) right-aligns `⏎ opens · decide inside`, which lands under CTX, CLAUDE and AGE
  (O6).
- The v2 mockups had the same shape. It looked fine with six mixed items. With nine identical debrief rows it
  reads as a broken table.

### 2.2 F2: the hint line

- `listHints` (render.ts:379-410) lists up to 23 hints with priorities. `hintLine` (render.ts:365-376) keeps every one
  that fits, so at 200 columns **all** of them show (picture 1: `U upgrade · ⏎ open · N new · c settings · / find
  · i next waiting · z snooze 1h · o offer · g goals · p pulses · m machines · r refresh · w layout · ↑↓ j k move ·
  t ask aide · T aide · ? keys · q quit`). Priorities only decide what goes when the terminal is narrow. Nothing
  decides what is worth showing.
- The Detail panel repeats session keys in its KEYS fact (`sessionKeys`, layouts.ts:242-244), including
  `L labels` and `n next step`, even for an ENDED session (O7).

### 2.3 F3: offers

- `{ t: "o offer", p: 10 }` is always in `listHints` (render.ts:396). `o` only moves the cursor to the first
  offer row (tui.ts:2268-2283) and with none says `no offer waits on you …` (tui.ts:240).
- `listHeadLine` (render.ts:520-527) counts offers inside `N for you` (v2 M6), so the number of offers is never
  on screen. `aideHeaderPart` (render.ts:1063-1067) adds `aide N`, where N is the open aide proposals. That is
  the `aide 0` of both pictures (O5), and it says nothing to a reader.

### 2.4 F4: preview

- There is no setting (settings.ts:45, `DEFAULT_SETTINGS`). `composeLayout` reserves preview rows whenever a
  session is selected and there is room: at the right (layouts.ts:375-377, up to 16 rows) and at the bottom
  (layouts.ts:407-410). The `PreviewPoller` then reads `/local/preview` up to twice a second (tui.ts:398,
  568-569; layouts.ts:458).
- It shows on ENDED and pane-less rows as `no pane to preview (a headless run, or not in tmux)` (picture 2, O8),
  because `s` is the selected session whatever its state.

### 2.5 F5: debriefs

- `buildForYou` (src/cli/tui/foryou.ts:159) pushes **every** debrief of `GET /v1/debriefs` as a FOR YOU row.
  `debriefRow` (foryou.ts:98-102) shows `debrief: <step title>`. The title is the preset's constant
  `title: Review report findings` (mesh-ai `.mesh/presets/routine-audit.yaml`, `routine-ci.yaml`, the deputy
  variants and the routine-new templates). All nine rows read the same.
- The hub **does** send more than the TUI shows. `DebriefSummary` (src/protocol/hub.ts:714-729) has `repo`,
  `goal`, `items` (4, 39, 8, … on the live hub) and `residualOf`. `debriefRow` puts only `goal · repo · state`
  in the panel body and never the item count.
- What the hub has and does not send (`HubService.debriefs`, src/hub/service.ts:2384-2425):
  - The goal title, e.g. `code-quality-audit on <repo> (2026-12-18T09:00:00.000Z)`.
  - `goal.refs.pulse` and `goal.refs.slot`, and `goal.preset.name` (`routine-audit`).
  - The resolved `agent` of the goal's first stage.
  - The severity of each item: `debriefData` already loads the items per debrief, and each has a `severity`
    S1-S4.
  - The SLA due time, from `overdueDebriefs`, used for `debrief_overdue` at service.ts:4873-4882.
- `KIND_ICON` maps `debrief` and `debrief_overdue` to the `question` icon `?` (render.ts:172), the same as a
  hub question (O4).
- The hub sorts debriefs by step id (service.ts, `mine.sort((a, b) => cmp(a.id, b.id))`). The TUI ranks them
  last (`RANK`, foryou.ts:40), then by `at`. Nothing sorts by severity (O15).
- The opened debrief says `start it with: mesh debrief <step>` and `nothing to decide here`
  (foryou.ts:101, 248, 307), but no key starts it (O14).

### 2.6 F6: sub-sessions

What the live daemon held when this plan was written (read-only: `mesh ls --json`, `claude agents --json`,
`~/.claude/sessions/<pid>.json`, `/proc`, the transcripts):

- The main session (`mesh-ai (develop)`, pid P, pane `%6`) runs `claude -p "<role prompt>"` from its Bash tool,
  once per worktree (`…/wt-audit/b-ingest`, `…/b-validation`). Each child is a full Claude Code process:
  - it sends hooks;
  - `claude agents --json` lists it, as `kind: interactive`, with a name like `b-ingest-95`;
  - mesh records it as a session of its own.
- Both children carry **`pane: "%6"`, the parent's pane**. The hook sends `$TMUX_PANE` (installer.ts:35,
  hooks.ts:174), the child inherits it from the parent's Bash environment, and `applyHook` stores it
  (src/core/session-state.ts:185). Mesh's own headless runs avoid this by unsetting `TMUX`, `TMUX_PANE` and
  `CLAUDE_PID` (src/core/headless.ts:12). A `claude -p` started by an agent does not.
- They show `kind: interactive` because `claude agents` lists a `-p` process as interactive and `applyEntry` takes
  its kind (session-state.ts:292-295). Only mesh's own runs keep `print`.
- They end after one turn and go to the ENDED group (order.ts). Nothing in the `Session` schema
  (src/protocol/session.ts:67-180) names a parent.
- The parent's "5 shells running" counts the Bash commands that run the children, among others (O13).

Signals that link a child to its parent (all seen on this machine):

1. **The child transcript names its parent.** Line 2 of the child's `.jsonl` is
   `{"type":"derived-from","v":1,"sessionId":"<child>","sessions":[{"type":"claude_code_session","id":"<parent Claude session id>","via":"subprocess","started":"<child>"}]}`.
   The parent id is exactly the main session's current Claude session id. Claude Code writes it at start, it stays
   after the child ends, and the daemon already reads transcripts (CTX, version). **Not every version writes it**
   (review C-1): the third child, on Claude Code 2.1.238 (`b-ingest-53`, CLAUDE `2.1.238↑`), has no `derived-from`
   record at all, while both 2.1.353 children have it at line 2. Every record of all three child transcripts
   carries `"entrypoint":"sdk-cli"`, where an interactive session has `cli` (C-12).
2. **The child's environment names its parent.** Every Bash tool command of a Claude Code session has
   `CLAUDE_CODE_SESSION_ID=<parent Claude session id>` and `CLAUDE_PID=<parent pid>` (also `TMUX_PANE`,
   `CLAUDECODE=1`). A child Claude started there inherits them. `/proc/<child pid>/environ` keeps the
   environment the process was started with, even though the child sets its own values for its own hooks. The
   recorded pid of `b-ingest-95` is its own, not P. Linux only, same user, while the child runs.
3. **The process tree.** The child Claude's ppid chain is `claude(child) → bash → claude(P)`; P is a live session's
   pid. Linux `/proc/<pid>/stat`, `ps -o ppid=` elsewhere. Only while it runs. It is the only signal that proves
   "started by": signals 1 and 2 are inherited by anything started from a Claude Bash tool, a tmux server
   included, and passed on to sessions started there later (C-5).

Signals 2 and 3 exist only while the child runs. The transcript sweep is every 30 s (`transcriptMs`,
daemon.ts:436), and a `claude -p` gate turn takes 20-60 s, so a link read at the sweep misses many children
(C-1). The child is alive at its first hook, which carries its pid: that is when they must be read.
4. **Weak hints.** The same pane as a live session, and a cwd that is a worktree of the parent's repo. Not enough
   to link (two independent sessions can share a folder), but enough to refuse a pane (§3.7).

In-process subagents (the Agent/Task tool, including `isolation: worktree`) are a different thing. They are not
sessions: they run inside the parent's process, and their `SubagentStart`/`SubagentStop` hooks carry the
parent's session id with `agent_id`/`agent_type`. The daemon already stores them as `AgentRun` records
(`captureSubagent`, src/daemon/daemon.ts:1154-1190) with `sid`, `startedAt` and `finishedAt`. So "Task
subagents running now" per session is already known to the daemon and never reaches the TUI.

#### WP0 findings (2026-12-21)

Spike on this machine, read-only apart from five throwaway `claude -p --model haiku` runs in a scratch folder and
one private tmux server (`-L rl62spike`, killed after). Fixtures: `test/fixtures/claude/lineage/` (README there).

1. **Which versions write `derived-from`.** Scan of all 9 153 transcripts under `~/.claude/projects`: every
   `claude -p` that a Claude Code session started has a `via: subprocess` record, on 2.1.330, 2.1.335, 2.1.345
   (2), 2.1.348 (5) and 2.1.353 (7, incl. the spike's three); the 2.1.238 children (one old, one spike) have none.
   About 200 `sdk-cli` transcripts on 2.1.330-2.1.353 have none, and all of them are mesh headless runs (cwd under
   `~/.local/state/mesh/runs/`, started by the daemon, no Claude parent). **The first version that writes it is
   in (2.1.238, 2.1.330]**: nothing in between is installed (installed: 2.1.238 npm, 2.1.348/349/352/353 native)
   and no transcript from 2.1.239-2.1.329 is a `-p` child. Do not gate on a version: try every signal always.
2. **`derived-from` has other `via` values**, also in interactive (`entrypoint: cli`) transcripts from 2.1.328:
   `clear`, `compact`, `resume` (which can name the session **itself**) and `fork`. One file can hold several
   records (a `-p --resume` appends a second, identical `subprocess` record at line 42). A
   `--fork-session` child gets a new id and a record at line 4 that **copies the original's `subprocess` entry**
   (`started` = the original) and adds `fork` and its own `subprocess` entry. So the rule is: link only from an
   entry with `via: "subprocess"` **and `started === sessionId`** of the record; ignore every other entry. The
   record was at line 2-4 in every child, so the 20-record head read is enough.
3. **`entrypoint: sdk-cli`** is on every turn record of every `-p` child on 2.1.238 and 2.1.330-2.1.353. The
   environment variable `CLAUDE_CODE_ENTRYPOINT=cli` is **inherited** from the parent and says nothing about the
   child: read the kind from the transcript (or `-p` in `/proc/<pid>/cmdline`, seen), never from environ.
4. **Environ.** `/proc/<child>/environ` keeps the parent's `CLAUDE_CODE_SESSION_ID` and `CLAUDE_PID` (the hook
   still sends the child's own pid as `X-Claude-Pid`, and that is the pid mesh records), plus
   `CLAUDE_CODE_CHILD_NOTES_DIR=/tmp/claude-<uid>/<slug>/<parent id>/started`, `CLAUDE_CODE_CHILD_SESSION=1`,
   `CLAUDECODE=1` and the parent's `TMUX_PANE`. Seen live on 2.1.353. The 2.1.238 child ended (whole run under
   2.5 s) before the probe, so its environ was not seen; it is a directly exec'd ELF and environ is set at exec, so
   the same keys are expected (REQ-62-37 tests it with a fake /proc). Another OS user's process gives `EACCES`:
   no hint, as expected for a local-only link.
5. **ppid chain.** `claude -p` → `bash` → `bash` (the Bash tool wrapper) → parent `claude`: 3 steps, within 10.
   `/proc/<pid>/stat` must be split after the **last** `)`: the comm `tmux: server` has a space (a naive
   split read the wrong field during the spike).
6. **Cost** (Node, environ + chain to pid 1): 1.3-1.6 ms for the first read of a process, 0.10-0.14 ms warm (avg
   of 1 000). Well inside the 5 ms budget: read synchronously on the first hook; the async fallback is not needed
   but costs nothing to keep.
7. **tmux server from a Bash tool (C-5), reproduced.** The server daemonises (ppid 1); its global environment holds
   the parent's `CLAUDE_CODE_SESSION_ID`, `CLAUDE_PID` and notes dir. A `claude -p` in one of its panes has
   them in environ, writes `derived-from` naming the parent with `started` = itself, and drops a note in the
   parent's notes dir, exactly like a real child; only the ppid chain (`claude → bash → bash → tmux: server → 1`)
   and its pane (`%0` on another socket) differ. REQ-62-38's `-unverified` forms are needed and sufficient.
8. **Agent-tool subagent with `isolation: worktree`**: not a session (this spike ran as one: mesh shows only the
   coordinator, pid and pane of the main session). Its Bash commands carry the **main** session's
   `CLAUDE_CODE_SESSION_ID`/`CLAUDE_PID`, so a `claude -p` it starts links to the main session. Correct.
9. **A further signal, not used:** each 2.1.353 child drops an empty `<child id>.<hex>` file in the parent's
   `CLAUDE_CODE_CHILD_NOTES_DIR` at start (not 2.1.238, not `--resume`; a fork does). It survives the child but
   lives in `/tmp`, is inherited through tmux like environ, and adds nothing over the transcript. Left out.
10. **Headless runs.** The daemon's own environment has no `CLAUDE_*`/`TMUX*` today, but a daemon (re)started
    from a Claude Bash tool would pass `CLAUDE_CODE_SESSION_ID` to every headless run, and each would then write a
    `derived-from` naming that session. `HEADLESS_ENV_UNSET` (src/core/headless.ts) should also drop
    `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_CHILD_NOTES_DIR` and `CLAUDE_CODE_CHILD_SESSION` (WP2, one line).

What this changes:
- **REQ-62-20**: the transcript rule is `via: "subprocess"` with `started === sessionId` (2); `stat` is parsed after
  the last `)` (5); kind comes from the transcript's `entrypoint` or the cmdline, never the inherited
  `CLAUDE_CODE_ENTRYPOINT` (3); `HEADLESS_ENV_UNSET` gains three names (10), so WP2 also owns
  src/core/headless.ts. The 5 ms budget holds (6).
- **REQ-62-37**: unchanged. The first version with `derived-from` cannot be pinned below 2.1.330, so the hint
  read stays mandatory for every version; its fake /proc comes from `proc/bash-child`.
- **REQ-62-38**: unchanged in rule, now backed by a recorded case (`proc/tmux-server`,
  `print-tmux-server-2.1.353.head.jsonl`). When environ and transcript both name the parent but ppid does not,
  store `environ-unverified` (the hint is read first). The "started after the parent ended" case is built from the
  same tree with a parent `endedAt`.

### 2.7 Other defects

| # | What the picture shows | Cause |
|---|---|---|
| O1 | `◆ aide stopped` takes a line, with `t asks` (picture 1, user ghost has no running aide) | `aideLineParts` default branch (src/cli/tui/aideline.ts:86-87) draws any state, `stopped` and `down` included. |
| O2 | `tmux escape-time is 500 ms: …` (150 characters) under the hints | The one-time hint is put in `status` (tui.ts:2572-2580, text keys.ts:219-221) and stays there until something else sets a status. |
| O3 | CTX "—" on IDLE and WORKING rows | Two causes. **(a) a real bug:** `checkTranscripts` (daemon.ts:2730-2745) reads only the last 64 KB (`TRANSCRIPT_TAIL_BYTES`, claude-versions.ts:10). When Claude Code writes many non-message records after the last assistant message (seen: the main session's 16 MB transcript ends with 269 `data-flow-records` lines, no usage record in its last 64 KB), `contextTokens` finds none, and `applyTranscriptMtime` (session-state.ts:505-508) **drops** the old `ctxTokens`. So CTX flips from 52% to "—" on a working session. **(b) expected:** sessions restarted with `U` (RL-57) have a fresh transcript with no assistant turn yet; "—" is right there, but nothing says why. | The drop is on purpose for `/clear` (a new transcript path, session-state.ts:187 and the comment at 505), so the fix must keep that case (C-3).
| O4 | `?` on every debrief | render.ts:172. |
| O5 | `9 for you · aide 0` | render.ts:524 and 1063-1067. |
| O6 | `⏎ opens · decide inside` under CTX/CLAUDE | render.ts:225. |
| O7 | ENDED `b-ingest-95`: `KEYS ⏎ jump · s say · a autopilot · L labels · n next step`, `Remote Control unknown · autopilot nudge, 0 sent` | `sessionKeys` and `sessionFacts` (layouts.ts:216-244) do not look at the state. |
| O8 | `PREVIEW · live` on an ENDED row | layouts.ts:375, 407. |
| O9 | Children own the parent's pane `%6` | §2.6. Consequences: `⏎` on a child jumps to the **parent** (jump-pane.ts:77 checks only `suspended`). `s` would paste into the parent's prompt when the child looks free (delivery.ts:25). `U` passes `paneExists && pidAlive(child)` (src/cli/restart.ts:326), then reads the **parent's** prompt and could type `/exit` into it. The preview shows the parent's screen. |
| O10 | `claude -p` children as `interactive` | session-state.ts:292-295. `/proc/<pid>/cmdline` has `-p`/`--print`; that works only on Linux while the child runs. Every record of a child transcript carries `"entrypoint":"sdk-cli"` (`cli` for an interactive session), which works after the end and on macOS (C-12). |
| O11 | ~~`t asks` at the right end of the hint row~~ | Withdrawn after review (C-8). `t asks` is drawn on the `◆ aide stopped` line on purpose (aideline.ts:89, `spread(left, "t asks", width)`); picture 1 shows it at that line's height. The real defect is O1. |
| O12 | FOR YOU names padded to the longest **session** name | render.ts:184-187, 200. |
| O13 | `5 shells running` on a parent whose shells are mostly its children | `shells` counts Bash commands, children included. |
| O14 | "start it with: mesh debrief G168.debrief", but no key | foryou.ts:101, 248, 307. |
| O15 | Debriefs in step-id order, no severity | §2.5. |

---

## 3. Design

### 3.1 The screen: three sections

Top to bottom, in every layout:

1. **Header**: title and counters; the aide state only when the aide line is hidden (F3, C-17).
2. **FOR YOU**: its own head and row shape; only when it has rows (F1). Plan approvals, gates, questions, offers,
   failed/parked/paused steps, aide proposals and instructions, undelivered messages. No debriefs.
3. **SESSIONS**: the column header (sticky), then the groups as today. Parents carry their children (F6).
4. **DEBRIEFS**: a fixed pane at the bottom of the list column; only when there are debriefs (F5).
5. **Chrome**: the notice slot, the aide line (when it has something to say), the hint line, the status.

One cursor moves through FOR YOU → sessions (and unfolded children) → debriefs (v2 M1 kept). The Detail panel
follows it, as today. The cursor mark and the state icon are at the same two columns on every session row; the
tree is drawn inside the NAME cell (C-13).

**M1 · List, 200x37.** Cursor on a parent session; its children show (`subSessions: open`, the default). The
parent's SUB is 2 (two running children); its Task subagent is named in STATUS. The aide line is on, so the header
has no aide part. The debrief pane is fixed at the bottom, after a block of empty rows. The hints are the
session-row line (`N new` kept at ≥ 120 columns).

```text
mesh 0.1.83 · dev01 · needs you (1) · for you (2) · offers (1) · debriefs (4)                                                                                                                           
                                                                                                                                                                                                        
FOR YOU (3) · 1 offer                                                                                                                                                                                   
  ◇ G14         plan v2 waits for your approval · 5 steps · by dark-mode                                                                                                                              9m
  → G15.ci      offered by @alice: move CI jobs to the new runners                                                                                                                                    1h
  ✗ G12.tests   failed: 3 tests failed in the auth suite                                                                                                                                              2h
                                                                                                                                                                                                        
    NAME                      REPO              STATUS                                                                                                                         CTX  CLAUDE     SUB   AGE
NEEDS YOU (1)                                                                                                                                                                                           
  ● auth-fix                  api-server        permission: Bash(pnpm test --filter auth)                                                                                      38%  2.1.353          12m
                                                                                                                                                                                                        
WORKING (2) · 3 sub-sessions                                                                                                                                                                            
› ◐ ▾ orchestrator (main)     api-server        working · turn 37 · 16m · 5 shells · 1 Task (Explore)                                                                          52%  2.1.353      2   13s
  ◐   ├ review-95             api-server        working · claude -p · turn 1 · 40s · ../wt-audit/review                                                                        33%  2.1.353          40s
  ◐   ├ ingest-53             api-server        working · claude -p · turn 1 · 12s · ../wt-audit/ingest                                                                        12%  2.1.238↑         12s
  ·   └ ingest-30             api-server        ended 1m ago (other) · claude -p · folds away in 9m                                                                            43%  2.1.353           1m
  ◐ docs                      docs-site         working · turn 2 · 40s                                                                                                          9%  2.1.353          40s
                                                                                                                                                                                                        
IDLE (3) · 1 unread                                                                                                                                                                                     
  ✓ dark-mode                 web-app           done: Wrote the dark-mode design; plan v2 proposed                                                                             52%  2.1.353           9m
  ○ release                   cli-tools         done: Opened MR !482 with the 2.3.0 changelog                                                                                  18%  2.1.344↑          1h
  ○ scratch                   notes             idle · no turn since the restart                                                                                                 —  2.1.353           2h
                                                                                                                                                                                                        
ENDED (1)                                                                                                                                                                                               
  · etl-backfill              data-pipeline     ended (other)                                                                                                                  61%  2.1.353          40m
                                                                                                                                                                                                        
                                                                                                                                                                                                        
                                                                                                                                                                                                        
─ DEBRIEFS (4) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    GOAL    SOURCE                  REPO              ITEMS  SEVERITY        ABOUT (the worst finding)                                                                                           WAITING
  ≡ G169    code-quality-audit      infra                 5  1 S1 · 4 S3     secrets read from a world-readable file in deploy.sh                                                                3d over
  ≡ G166    code-quality-audit      billing-svc          39  2 S2 · 37 S3    token check skipped on the /admin routes                                                                                 3d
  ≡ G175    nightly-ci              web-app               4  4 S2            e2e job times out on the new runners                                                                                     2d
  ≡ G174    complexity-audit        api-server            7  7 S3            handleRequest has 41 branches                                                                                            2d
▲ 1 session runs an older Claude Code (2.1.353 installed): U restarts the selected one                                                                                                                  
◆ #14 12:31 3 sessions wait on you; the oldest is auth-fix (12m, permission).                                                                                                                     t asks
⏎ jump · ← fold · s say · i next · / find · N new · ? keys · q quit                                                                                                                                     
```

**M2 · List, 120x36.** Cursor on a debrief row; the parent was folded with `←` (`▸`). The same header wording as at
200 columns; the aide line is hidden (stopped), so the header says `aide stopped` at the right. The pane at 120
columns: SOURCE without the pulse, REPO 12, ABOUT shortened. G169 is overdue (`3d over`, warn colour). The hints
are the debrief-row line: no `y` on a closed row (v2 M2).

```text
mesh 0.1.83 · dev01 · needs you (1) · for you (2) · offers (1) · debriefs (4)                               aide stopped
                                                                                                                        
FOR YOU (3) · 1 offer                                                                                                   
  ◇ G14         plan v2 waits for your approval · 5 steps · by dark-mode                                              9m
  → G15.ci      offered by @alice: move CI jobs to the new runners                                                    1h
  ✗ G12.tests   failed: 3 tests failed in the auth suite                                                              2h
                                                                                                                        
    NAME                    REPO              STATUS                                           CTX  CLAUDE     SUB   AGE
NEEDS YOU (1)                                                                                                           
  ● auth-fix                api-server        permission: Bash(pnpm test --filter auth)        38%  2.1.353          12m
                                                                                                                        
WORKING (2) · 3 sub-sessions                                                                                            
  ◐ ▸ orchestrator (main)   api-server        working · turn 37 · 16m · 5 shells · 1 Task (…   52%  2.1.353      2   13s
  ◐ docs                    docs-site         working · turn 2 · 40s                            9%  2.1.353          40s
                                                                                                                        
IDLE (3) · 1 unread                                                                                                     
  ✓ dark-mode               web-app           done: Wrote the dark-mode design; plan v2 pro…   52%  2.1.353           9m
  ○ release                 cli-tools         done: Opened MR !482 with the 2.3.0 changelog    18%  2.1.344↑          1h
  ○ scratch                 notes             idle · no turn since the restart                   —  2.1.353           2h
                                                                                                                        
ENDED (1)                                                                                                               
  · etl-backfill            data-pipeline     ended (other)                                    61%  2.1.353          40m
                                                                                                                        
                                                                                                                        
                                                                                                                        
                                                                                                                        
                                                                                                                        
                                                                                                                        
─ DEBRIEFS (4) ─────────────────────────────────────────────────────────────────────────────────────────────────────────
    GOAL    SOURCE              REPO          ITEMS  SEVERITY      ABOUT (the worst finding)                     WAITING
› ≡ G169    code-quality-audit  infra             5  1 S1 · 4 S3   secrets read from a world-readable file in…   3d over
  ≡ G166    code-quality-audit  billing-svc      39  2 S2 · 37 S3  token check skipped on the /admin routes           3d
  ≡ G175    nightly-ci          web-app           4  4 S2          e2e job times out on the new runners               2d
  ≡ G174    complexity-audit    api-server        7  7 S3          handleRequest has 41 branches                      2d
                                                                                                                        
⏎ open · z snooze 1h · b next debrief · i next · ? keys · q quit                                                        
```

**M3 · Detail, 200x40.** Cursor on a debrief; the right panel shows it opened. No PREVIEW (off by default), so the
detail gets the rows. The pane sits under the list in the 119-column left column, so it uses the under-120 cells:
SEVERITY becomes WORST (`S1 +4`). `y` is named only in the KEYS fact, as what the opened debrief offers.

```text
mesh 0.1.83 · dev01 · needs you (1) · for you (2) · offers (1) · debriefs (4)                                                                                                                           
────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┬─ G169 · debrief ─────────────────────────────────────── infra · G169.debrief ─
FOR YOU (3) · 1 offer                                                                                                   │  FROM           code-quality-audit of infra · pulse p-8 (routine-audit)       
  ◇ G14         plan v2 waits for your approval · 5 steps · by dark-mode                                             9m │                 goal G169, run of Fri 18 Dec 09:00 UTC                        
  → G15.ci      offered by @alice: move CI jobs to the new runners                                                   1h │  ITEMS          5 to review · 1 S1 · 4 S3 · round 1 · pre-read not marked     
  ✗ G12.tests   failed: 3 tests failed in the auth suite                                                             2h │  WORST          S1 secrets read from a world-readable file in deploy.sh       
                                                                                                                        │                 S3 retry loop without a cap in the queue worker               
    NAME                    REPO              STATUS                                          CTX  CLAUDE     SUB   AGE │                 S3 … 3 more (the debrief session goes through each)           
NEEDS YOU (1)                                                                                                           │  WAITING        3d · 1d over its 2d SLA                                       
  ● auth-fix                api-server        permission: Bash(pnpm test --filter auth)       38%  2.1.353          12m │  KEYS           ⏎ open (inside it, y starts: mesh debrief G169.debrief)       
                                                                                                                        │                 z snooze 1h · b next debrief                                  
WORKING (2) · 3 sub-sessions                                                                                            │                                                                               
  ◐ ▾ orchestrator (main)   api-server        working · turn 37 · 16m · 5 shells · 1 Task …   52%  2.1.353      2   13s │                                                                               
  ◐   ├ review-95           api-server        working · claude -p · turn 1 · 40s · ../wt-a…   33%  2.1.353          40s │                                                                               
  ◐   ├ ingest-53           api-server        working · claude -p · turn 1 · 12s · ../wt-a…   12%  2.1.238↑         12s │                                                                               
  ·   └ ingest-30           api-server        ended 1m ago (other) · claude -p · folds awa…   43%  2.1.353           1m │                                                                               
  ◐ docs                    docs-site         working · turn 2 · 40s                           9%  2.1.353          40s │                                                                               
                                                                                                                        │                                                                               
IDLE (3) · 1 unread                                                                                                     │                                                                               
  ✓ dark-mode               web-app           done: Wrote the dark-mode design; plan v2 pr…   52%  2.1.353           9m │                                                                               
  ○ release                 cli-tools         done: Opened MR !482 with the 2.3.0 changelog   18%  2.1.344↑          1h │                                                                               
  ○ scratch                 notes             idle · no turn since the restart                  —  2.1.353           2h │                                                                               
                                                                                                                        │                                                                               
ENDED (1)                                                                                                               │                                                                               
  · etl-backfill            data-pipeline     ended (other)                                   61%  2.1.353          40m │                                                                               
                                                                                                                        │─ ACTIVITY · mine · every 30 s ────────────────────────────────────────────────
                                                                                                                        │  12:41 ✓ orchestrator (main) finished turn 36 · "Gate R1 passed"              
                                                                                                                        │  12:40 · ingest-30 ended (other) · sub-session of orchestrator (main)         
                                                                                                                        │  12:33 ✓ G174 complexity-audit done · 7 findings for your debrief             
                                                                                                                        │  12:31 ◇ G14 plan v2 proposed by dark-mode                                    
─ DEBRIEFS (4) ──────────────────────────────────────────────────────────────────────────────────────────────────────── │  12:05 ✓ release finished turn 9 · "Opened MR !482"                           
    GOAL    SOURCE          REPO        ITEMS  WORST   ABOUT (the worst finding)                                WAITING │                                                                               
› ≡ G169    code-quality-…  infra           5  S1 +4   secrets read from a world-readable file in deploy.sh     3d over │                                                                               
  ≡ G166    code-quality-…  billing-s…     39  S2 +38  token check skipped on the /admin routes                      3d │                                                                               
  ≡ G175    nightly-ci      web-app         4  S2 +3   e2e job times out on the new runners                          2d │                                                                               
  ≡ G174    complexity-au…  api-server      7  S3 +6   handleRequest has 41 branches                                 2d │                                                                               
────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┴───────────────────────────────────────────────────────────────────────────────
                                                                                                                                                                                                        
◆ aide idle                                                                                                                                                                                       t asks
⏎ open · z snooze 1h · b next debrief · i next · / find · ? keys · q quit                                                                                                                               
```

**M4 · Detail, 120x37 (panel at the bottom).** Cursor on a running child session (`claude -p` started by the
parent). The panel is only as high as its content (no preview). The pane shows 3 of 4 debriefs and says where the
4th is.

```text
mesh 0.1.83 · dev01 · needs you (1) · for you (2) · offers (1) · debriefs (4)                                           
FOR YOU (3) · 1 offer                                                                                                   
  ◇ G14         plan v2 waits for your approval · 5 steps · by dark-mode                                              9m
  → G15.ci      offered by @alice: move CI jobs to the new runners                                                    1h
  ✗ G12.tests   failed: 3 tests failed in the auth suite                                                              2h
                                                                                                                        
    NAME                    REPO              STATUS                                           CTX  CLAUDE     SUB   AGE
NEEDS YOU (1)                                                                                                           
  ● auth-fix                api-server        permission: Bash(pnpm test --filter auth)        38%  2.1.353          12m
                                                                                                                        
WORKING (2) · 3 sub-sessions                                                                                            
  ◐ ▾ orchestrator (main)   api-server        working · turn 37 · 16m · 5 shells · 1 Task (…   52%  2.1.353      2   13s
› ◐   ├ review-95           api-server        working · claude -p · turn 1 · 40s · ../wt-au…   33%  2.1.353          40s
  ◐   ├ ingest-53           api-server        working · claude -p · turn 1 · 12s · ../wt-au…   12%  2.1.238↑         12s
  ·   └ ingest-30           api-server        ended 1m ago (other) · claude -p · folds away…   43%  2.1.353           1m
  ◐ docs                    docs-site         working · turn 2 · 40s                            9%  2.1.353          40s
                                                                                                                        
IDLE (3) · 1 unread                                                                                                     
  ✓ dark-mode               web-app           done: Wrote the dark-mode design; plan v2 pro…   52%  2.1.353           9m
  ○ release                 cli-tools         done: Opened MR !482 with the 2.3.0 changelog    18%  2.1.344↑          1h
  ○ scratch                 notes             idle · no turn since the restart                   —  2.1.353           2h
                                                                                                                        
─ DEBRIEFS (4) ─────────────────────────────────────────────────────────────────────────── 1 more below · b goes there ─
    GOAL    SOURCE              REPO          ITEMS  SEVERITY      ABOUT (the worst finding)                     WAITING
  ≡ G169    code-quality-audit  infra             5  1 S1 · 4 S3   secrets read from a world-readable file in…   3d over
  ≡ G166    code-quality-audit  billing-svc      39  2 S2 · 37 S3  token check skipped on the /admin routes           3d
  ≡ G175    nightly-ci          web-app           4  4 S2          e2e job times out on the new runners               2d
─ review-95 · sub-session of orchestrator (main) ────────────────────────────────── api-server · ~/src/wt-audit/review ─
  WORKING 40s    claude -p (print run) · turn 1 · started by orchestrator (main) from its Bash tool                     
  PARENT         orchestrator (main) · linked at its first hook (process tree) · ⏎ jumps there                          
  LAST           "Verdict: APPROVE · Gate: R1 · 0 blocking findings · conditions reported false: none"                  
  PANE           none of its own: it runs in orchestrator's pane %6, so s say and U restart are off                     
  RUN            opus-5-5 · effort medium · 1 turn · up 40s · context 67k of 200k · 33%                                 
  ACTIVITY       12:41 ✓ orchestrator (main) finished turn 36 · 12:40 · ingest-30 ended (other) · 12:33 ✓ G174 done     
                                                                                                                        
◆ aide idle                                                                                                       t asks
⏎ jump to its parent · i next · / find · ? keys · q quit                                                                
```

**M5 · List, 96x24 (C-15).** Under 100 columns the header drops the words, not the numbers; under 30 rows the
debrief pane is one line until the cursor enters it (`b`). The list scrolls; the `↓ 2 more lines` marker is the last
list row. The aide is down, so the aide line is hidden and the header says so.

```text
mesh 0.1.83 · dev01 · ! 1 · for you 2 · offers 1 · debriefs 4                          aide down
                                                                                                
FOR YOU (3) · 1 offer                                                                           
  ◇ G14         plan v2 waits for your approval · 5 steps · by dark-mode                      9m
  → G15.ci      offered by @alice: move CI jobs to the new runners                            1h
  ✗ G12.tests   failed: 3 tests failed in the auth suite                                      2h
                                                                                                
    NAME                   REPO              STATUS                    CTX  CLAUDE     SUB   AGE
NEEDS YOU (1)                                                                                   
  ● auth-fix               api-server        permission: Bash(pnpm …   38%  2.1.353          12m
                                                                                                
WORKING (2) · 3 sub-sessions                                                                    
› ◐ ▸ orchestrator (main)  api-server        working · turn 37 · 16…   52%  2.1.353      2   13s
  ◐ docs                   docs-site         working · turn 2 · 40s     9%  2.1.353          40s
                                                                                                
IDLE (3) · 1 unread                                                                             
  ✓ dark-mode              web-app           done: Wrote the dark-m…   52%  2.1.353           9m
  ○ release                cli-tools         done: Opened MR !482 w…   18%  2.1.344↑          1h
  ○ scratch                notes             idle · no turn since t…     —  2.1.353           2h
                                                                                                
  ↓ 2 more lines (j / ↓ scrolls)                                                                
─ DEBRIEFS (4) · worst S1 G169 infra · b opens ─────────────────────────────────────────────────
                                                                                                
⏎ jump · → unfold · s say · i next · / find · ? keys · q quit                                   
```

Legend (new glyphs, ASCII fallback with `MESH_TUI_ASCII=1` in brackets): `▸`/`▾` folded/unfolded parent (`>`/`v`),
`├`/`└` a child (`|-`/`` `- ``), `≡` a debrief (`=`), `↳ of <parent>` a child shown outside its tree, `?` after it an
unverified link. `·` is an ended row, as the ENDED group draws it today. `3d over` in WAITING is an overdue debrief.

### 3.2 F1: FOR YOU as its own section

- The FOR YOU head is `FOR YOU (n)`, then `· k offer(s)` when there are offers (C-14), then `, k older` and
  `· s snoozed` as today. Nothing is at the right: `⏎ open` is on the hint line when the cursor is on an item.
- FOR YOU row: `<cursor> <icon> <NAME> <text> <age>`. NAME is as wide as the longest FOR YOU name (8 to 16). The
  text takes the rest, and the age is right-aligned at the line end. No session column is used.
- The session column header is the first line of the SESSIONS section, after the FOR YOU gap. When the viewport
  starts below it, it is drawn as the first line of the viewport instead (sticky), so the columns are always
  named while session rows show; the `↑ N more lines` marker comes after it, never before (C-18). It is never
  drawn while only FOR YOU rows show.
- No FOR YOU rows: no head, no gap. The header still says `for you (0)`.
- Band layout: the band is FOR YOU as today, with the same row shape; the column header moves into the
  list part. Detail: the same left list.

### 3.3 F2: one short hint line per context

The hint line names only what the row under the cursor can do now, plus `i`, `/`, `?`, `q`. Prefixes stay
conditional as today, in this order, each only when it applies: `Esc clears find`, `x kill` (a suspended
session), `U upgrade` (the older-Claude notice shows), `l log in`.

| Cursor on | Hint line (widest form; prefixes left out) |
|---|---|
| a live session | `⏎ jump · s say · i next · / find · N new · ? keys · q quit` (`N new` only at ≥ 120 columns) |
| a parent (folded / unfolded) | `⏎ jump · → unfold · s say · i next · / find · N new · ? keys · q quit` / the same with `← fold` |
| a running child | `⏎ jump to its parent · i next · / find · ? keys · q quit` |
| a child whose parent ended, or an unverified child | `i next · / find · ? keys · q quit` (`⏎` is refused with the reason) |
| an ended session or child | `⏎ how to resume · i next · / find · ? keys · q quit` |
| a FOR YOU item | `⏎ open · z snooze 1h · i next · / find · ? keys · q quit` |
| a debrief row | `⏎ open · z snooze 1h · b next debrief · i next · ? keys · q quit` |
| an opened item | unchanged: `openHints` (y / d / s / x / v / Esc); for an opened debrief `y start debrief · z snooze 1h · Esc back` |
| the aide prompt | unchanged: `AIDE_TYPING_HINTS` |

`t` is not on the hint line: the aide line already ends with `t asks` (aideline.ts:89), and there is no aide line
when `t` cannot work (§3.8 O1). The widest line is 69 columns. Under 100 columns the existing priority drop
applies (`N new` goes first, then `/ find`).

Off the line but still bound and listed in `?`: `a` autopilot, `L` labels, `n` next step, `c` settings, `g` goals,
`p` pulses, `m` machines, `O` offers panel, `o` first offer, `r` refresh, `w` layout, `T` aide panel, `t` ask the aide,
`z`/`Z` mark read (sessions), `↑↓ j k` move, and `N` under 120 columns. `?` gains:
- a SUB-SESSIONS section: `→` unfold, `←` fold (on a parent row, or from a child to its parent), `⏎` on a child
  jumps to its parent's pane (C-17);
- a DEBRIEFS section: `b` next debrief, `⏎` open, `y` start (inside), `z` snooze; and the note
  "`i` visits debriefs too; `mesh jump --next` does not" (C-12).

The Detail KEYS fact follows the same rule. It lists only the keys of that row's line, and for an ENDED row it
shows the resume line instead (O7). An opened debrief's KEYS fact names `y`.

### 3.4 F3: counters in the header

`mesh 0.1.83 · dev01 · needs you (1) · for you (2) · offers (1) · debriefs (4)`, with single-space ` · `
separators as in the RL-59 header (C-14). Rules:

- Each thing is counted once (v2 M6). `for you` counts FOR YOU rows that are not offers; `offers` counts offers.
  So `for you (2) · offers (1)` is three rows, and the FOR YOU head says `FOR YOU (3) · 1 offer`.
- All four counters always show, zeros included. A zero is drawn dim, and `needs you` is drawn in the warn
  colour when it is above 0.
- The same words at every width from 100 columns (the full form is 77 columns). Under 100 columns the words go,
  not the numbers: `! 1 · for you 2 · offers 0 · debriefs 4` (M5).
- The right part shows the aide state only when the aide line is hidden (C-17): `aide stopped`, `aide down` or
  `aide off`. While the aide line shows, it carries the state, and the header's right part is empty.
  `aide 0` is gone (O5).
- `older` and `snoozed` stay on the FOR YOU head, not in the header. The header has no other counters: `unread`
  is on the IDLE head, and the sub-session counts are on the group heads and their parents.

### 3.5 F4: preview off by default

- New setting `preview` (`off` | `on`), default `off`, a row in the `c` panel.
- Off: `composeLayout` adds no preview region, `shows.preview` is 0, and `PreviewPoller.show(undefined)` is called,
  so there is no `/local/preview` read. The right panel gives those rows to the detail body. The bottom panel is
  only as high as its content, at most a third of the height (M4), and the rest goes to the list.
- On: as today, but never for an ENDED session, a pane-less session (headless) or a child without a pane of its
  own (§3.7). Those show no PREVIEW part at all instead of an error line.
- Release note (C-18): "The live preview is now off by default; `c` → Preview turns it on."

### 3.6 F5: the DEBRIEFS pane

**Where.** At the bottom of the list column, above the chrome, in List, Band and Detail. In Detail at 180+
columns it sits under the list in the left column (M3). In Detail under 180 columns it sits between the list and
the bottom panel (M4). The pane is fixed: when the list is short, the empty rows are between the list and the
pane's rule line, so the pane is always in the same place (C-18).

**Height.**
- From 30 rows: a rule line, the column head, then `min(n, cap)` rows. The cap is `clamp(floor(H/5), 2, 8)`, or
  at most 3 in the bottom-panel Detail. When rows are cut, the rule says `k more below · b goes there`, and the
  pane scrolls with the cursor inside it.
- Under 30 rows (C-15): the pane is one line, `─ DEBRIEFS (4) · worst S1 G169 infra · b opens ─` (M5). When the
  cursor enters it (`b`, `i`, or `j` past the last session), it grows to the cap, and the list gives up those rows;
  it shrinks back when the cursor leaves.
- With no debrief there is no pane; the header still says `debriefs (0)`.

**Columns** (C-4, C-15, C-16).

| Column | Width | Content |
|---|---|---|
| GOAL | 6 | `G169` (the pane's title already says "debrief") |
| SOURCE | 22 / 18 / 14 | The agent of the audit stage, then `· <pulse title>` at 160+ columns when the pulse has a title. Goal without a pulse: `goal`. Residual: `residual of G<n>`. Hub older than 0.1.83: `—`. Never the pulse id or the preset (both in the opened debrief). |
| REPO | 16 / 12 / 10 | the debrief's repo (already sent) |
| ITEMS | 5 | items to review (already sent) |
| SEVERITY | 14 / 12 / 6 | `1 S1 · 4 S3`, worst first; under 120 columns only the worst and the rest (`S1 +4`, head WORST). Only the S1/S2 count is coloured, in the warn role. `—` from an older hub. |
| ABOUT | the rest | what the run found (below); at least 24 columns from 100 columns |
| WAITING | 8 | age since the round began (`at`); `3d over` in the warn colour when the SLA has passed |

Widths by the list column's width: 160+ (the first value), 120-159 (the second), 100-119 (the third). Under 160 the
cells shrink in this order until ABOUT has at least 24 columns: SOURCE drops `· <pulse title>`, REPO 16 → 12,
SEVERITY 14 → 12; under 120: SOURCE 14, REPO 10, SEVERITY worst-only. Under 100 columns ABOUT goes, and the
full-height pane needs the cursor inside it (it is one line under 30 rows anyway).

**Order.** Worst severity first (S1 → S4), then oldest. A debrief from an older hub (no severity) goes last.

**ABOUT: what the run found** (C-4). The first rule that applies wins:

1. The hub's `headline`: a one-line summary of the report, once mesh-ai writes one (Appendix A).
2. The title of the worst finding (`top[0].title`): `secrets read from a world-readable file in deploy.sh`.
3. A step title that is not generic. "Generic" means `Review report findings`, with or without `(m left)`, or empty.
4. `N findings to review` (works with a 0.1.82 hub, which sends `items` today).

In the row, rule 2 shows the title alone, because SEVERITY already says `S1` and the count. Where there is no
SEVERITY cell (the opened debrief's ABOUT fact, the one-line pane, the bell text) the full form is used:
`S1 secrets read from a world-readable file in deploy.sh · +4`. The harness keeps no list of mesh-ai preset or
agent names.

**The opened debrief** (`⏎`; in the right panel in Detail, under the row elsewhere) shows the facts FROM (agent, repo,
pulse id and title, preset, goal, run date), ITEMS (with round and pre-read state), WORST (the hub's top three
items as `S<n> <title>`, and `… k more`), WAITING (SLA) and KEYS (M3).

**Keys.**
- `y` (only inside the opened debrief) starts it. It runs `mesh debrief <step>` through the RL-56 new-window path
  (`src/cli/new-session.ts`), which opens a tmux window. Outside tmux the status shows the command to run. The
  CLI's own warnings (pre-read not marked, skill out of date) go to the status line.
- `z` snoozes a debrief for 1 h.
- `b` moves the cursor to the next debrief (the first one from outside the pane).
- `i` visits, in order: needs-you sessions, FOR YOU, debriefs, unread. `mesh jump --next` keeps its order and does not
  visit debriefs (they have no pane to jump to); `?` and the release note say so (C-12).
- The `forYouAge` fold does not apply to the pane. The pane is the place where old debriefs are meant to be seen.

**Bell.** `bell: for-you` also rings for a new debrief, as today.

**`debrief_overdue` attention items** fold into their debrief row, as `over` in WAITING. They no longer appear in
FOR YOU.

**Hub fields** (additive, `DebriefSummary`; feature `debrief-source`; the types land first, in WP-P):

```ts
source?: { kind: "pulse" | "goal" | "residual"; pulse?: string; pulseTitle?: string; preset?: string; agent?: string; slot?: string };
goalTitle?: string;            // the goal title, slot suffix kept (the TUI strips it)
severity?: Partial<Record<"S1" | "S2" | "S3" | "S4", number>>;
top?: { severity: Severity; title: string }[];   // at most 3, worst first
headline?: string;             // the report's one-line headline, when the run wrote one (Appendix A)
round?: number;
dueAt?: number;                // SLA due time when the step has an SLA; overdue = now > dueAt
```

Most of it comes from rows `debriefs()` already reads (the goal, the debrief data with its items, the step
policy). `dueAt` needs `slaState(st, byId, plans, now)`, which takes the goal's plans: the hub reads them once per
goal, cached for the call, as the RL-15 SLA sweep already does (`plans ??= await this.store.listPlans(g.id)`,
service.ts:6607) (C-12). `pulseTitle` comes from the pulse row named by `refs.pulse` (one read per pulse per call).
`headline` is read from the run record or report front matter when present; the exact place is fixed with
mesh-ai (Appendix A), and the field is simply absent until then. No hub schema bump.

### 3.7 F6: sub-sessions

**Link (daemon, new `src/daemon/lineage.ts`).** In two steps (C-1).

*At the first hook of a new session* (synchronously, in the hook handler, before the reply): the hook carries
the session's pid, and a child is alive at SessionStart however short its turn. Read, Linux first:
- `/proc/<pid>/environ`: `CLAUDE_CODE_SESSION_ID` and `CLAUDE_PID` (the values the process was started with, i.e. the
  parent's);
- the ppid chain, at most 10 steps (`/proc/<pid>/stat`; `ps -o ppid=` on macOS).

Store them raw on the session as `lineageHints: { claudeSessionId?, claudePid?, ancestors: number[] }`, then try to
resolve them at once. A parent recorded after the child (after a daemon restart, say) still links later, from the
stored hints. The read is a few small files and stops at 10 steps, so the hook reply is not delayed noticeably;
WP2 measures it (budget 5 ms) and falls back to an async read right after the reply if it is over.

*At the 30 s sweep* (`transcriptMs`), only for unlinked sessions:
1. Resolve stored hints against the sessions now known. `ancestors` to a session's `pid` gives `parentVia: "ppid"`;
   `claudeSessionId` in `claudeSessionIds`, else `claudePid` to a `pid`, gives `"environ"`.
2. Read the transcript head, the first 20 records or 64 KB, whichever comes first. A `derived-from` record naming a
   `claude_code_session` with `via: "subprocess"` gives `"transcript"`. After a read that saw 20 records with no
   such record, the session is marked "no transcript link" and its head is not read again (negative cache, C-12).

Rules for every signal:
- **Live at the start** (C-5). An environ or transcript link is kept only if the parent was live when the child
  started: `parent.startedAt ≤ child.startedAt ≤ (parent.endedAt ?? now)`. A ppid link is live by definition.
- **Verified or not** (C-5). A link from environ or transcript that the ppid chain does not confirm while the
  child runs is stored as `parentVia: "environ-unverified"` or `"transcript-unverified"`. An unverified child is
  drawn under its parent when the parent lives, but is never folded away, never hidden, and shows
  `↳ of <parent>?` in STATUS when outside the tree. A child first seen after it ended (no ppid possible) keeps
  `"transcript"`: it is an ended row either way.
- Never link a session to itself or to one of its own descendants (no cycles). The aide's children link like
  any other.
- Once set, `parent` stays, even after the parent ends.
- The link works for any repo, any agent prompt and any child name. Nothing is mesh-ai-specific.
- `parent` is local to this daemon (C-12). The `m` machines panel and the hub fleet view show children flat, and a
  child started under another OS user (another daemon) is never linked. Out of scope for RL-62.

**Kind** (C-12). A linked child whose transcript records carry `"entrypoint":"sdk-cli"` is `print` (O10). This works
after the child ends and on macOS. While it runs on Linux, a `-p`/`--print` in `/proc/<pid>/cmdline` gives the same
answer earlier.

**Pane safety (O9).** A session whose hook pane equals the pane of a live session that is its parent (or, before
the link is known, a live session whose pid is in its `ancestors`) gets **no** pane: `pane`/`tmuxSocket` are not
stored, and `paneOf: <parent sid>` is. Then:
- `⏎` jumps to the parent's pane, **only while the parent is live**, and says `review-95 runs inside orchestrator
  (main)`. When the parent has ended, `⏎` is refused: "its parent ended; no pane to jump to" (C-2: tmux reuses pane
  ids, so a dead parent's pane can belong to another program).
- `s` say, `U` restart, `x` kill and the preview are refused, with that reason.
- `restartSession` also checks that the pane's process is the session's pid or its pane shell's child
  (`panePid`), not just that the pane exists. This protects every session, not only children.

**Running Task subagents.** From the `AgentRun` store: runs with this `sid`, a `startedAt`, no `finishedAt`, started
within 6 h, and the session not ended (a lost `SubagentStop` cannot pin the count). The result is
`subagents: { running, types }` on the session. `types` are `agent_type` values (`Explore`, `general-purpose`, …).
They are **not** sub-sessions: they are not rows and are not in SUB (C-6).

**Tree (TUI, new pure `src/cli/tui/tree.ts`).**
- Children are drawn under their parent, in the parent's group, whatever their own state. The cursor and the state
  icon stay at their usual columns; the tree is inside the NAME cell (C-13): the parent's name starts with `▾`
  (unfolded) or `▸` (folded), and a child's with two spaces and `├`/`└` (M1, M4).
- **Open by default** (C-7). `←` folds the parent under the cursor, or folds the parent of the child under the
  cursor and moves the cursor there; `→` unfolds. `←` still clears an active find first. The fold state is kept
  for the run, per parent sid.
- **Depth** (C-12): two levels are drawn (parent, children). A grandchild is drawn at the child level, right after
  its own parent, with that parent named in STATUS (`↳ of ingest-53`). SUB counts direct children only.
- **Lifted out of the tree** (shown in their own group, with `↳ of <parent>` at the start of STATUS):
  - a child that **needs you** or is **stalled**: attention beats the tree;
  - a **live child of an ended parent** (C-2): `↳ of <parent> (ended)`;
  - an unverified child while its parent is folded: `↳ of <parent>?`.
  The parent keeps counting them.
- Ended children stay under the parent for **10 minutes** after they end (`folds away in 9m` in STATUS), then
  leave the tree. They are still in `mesh ls --json` and in the parent's SUB-AGENTS fact ("today: 7
  sub-sessions"). While the parent lives they are never in the ENDED group. When parent and child have both
  ended, the child folds under the parent in ENDED.
- More than 6 children: 5 show, then `… k more` (the cursor stops on it; `→` shows them all). So 50 children cost
  6 rows.
- **Group heads** (C-12): `(n)` counts the group's top-level rows; `· k sub-sessions` counts the children under
  them, drawn or folded (M1: `WORKING (2) · 3 sub-sessions`). A working child under an IDLE parent is counted on
  the IDLE head, where it is drawn. The count does not change when a parent is folded.
- Setting `subSessions`: `open` (default) | `folded` | `flat` (flat = today's behaviour, no tree; the pane rule
  REQ-62-21 still applies).

**The SUB column** (key `sub`, header `SUB`, width 3, right-aligned): running child sessions of that row, direct
children only, blank when 0 (C-6).
- It is in the default columns, before AGE, and **hides itself when no row of the view has a value** (a new
  column flag `hideEmpty`; the owner disliked empty columns), with hysteresis: once shown, it stays for the run,
  or until 10 min after the last non-blank value, so the columns do not jump.
- A saved `columns` list that equals the 0.1.82 default is upgraded to the new default; any other saved list
  stays as it is.
- The parent's STATUS names running Task subagents: `· 1 Task (Explore)`, `· 3 Task (2 Explore, 1 general-purpose)`.
  It does not say `· n sub-sessions` (SUB does). Its `5 shells` stays, since it is still true (O13): the Detail
  says which shells are children.
- The Detail panel adds:
  - for a parent, `SUB-AGENTS  2 running: review-95, ingest-53 (claude -p) · 1 Task (Explore) · today: 7`;
  - for a child, `PARENT` (with the signal that linked it, and `unverified` when so) and `PANE` (M4).

**`mesh ls`** (text) indents children under the parent with `└`. `--json` carries `parent`, `parentVia`, `paneOf`
and `subagents`.

### 3.8 The other defects

- **O1** The aide line is not drawn while the aide is `stopped` or `down` and has no answer from the last 30 min,
  nor with `aide: off`. Then no `t asks` is drawn anywhere (C-8), and the header's right part says `aide stopped` /
  `aide down` / `aide off` instead, so the aide stays on screen (v2 item 5's intent), and the row goes back to the
  list. An answer, a running turn, `idle` and the prompt are unchanged.
- **O2** The escape-time hint goes in the notice slot for 20 s as
  `tmux escape-time is 500 ms: Esc is slow · mesh doctor shows the fix`. It is still shown only once (the
  `escapeTimeHintShown` key); the full text stays in `mesh doctor`.
- **O3** (C-3) The daemon stores `ctxPath`, the transcript path `ctxTokens` was read from. A tail with no usage
  record keeps the last `ctxTokens` only while the session's transcript path equals `ctxPath`. When the path changed
  (`/clear` writes a new file; session-state.ts:187), or a SessionStart with `source: clear` arrived, CTX resets to
  "—". When there is no value, the daemon reads back in growing windows (64 KB, 512 KB, 4 MB) until a main-chain
  usage record shows up, once per transcript mtime. A session with no assistant turn since its start (or its
  `/clear`) keeps "—", and the Detail says `CONTEXT  no turn since it started` (or `since /clear`).
- **O4** New icon `debrief` (`≡`, ASCII `=`, accent). `?` stays only for hub questions.
- **O7** The KEYS fact follows the hint rule of its row. An ENDED session shows
  `ENDED 10s (other) · resume: claude --resume <id> (in <cwd>)` and no Remote Control or autopilot facts. `⏎` on an
  ended row puts that resume line in the status; it never jumps, because a pane can be reused.
- **O11** Withdrawn (C-8). What stays is a guard: every chrome line fits the width with the East Asian
  *ambiguous* glyphs (`◆ ⏎ ↑↓ ▲`) counted as 2 (REQ-62-35).
- **O12** Fixed by §3.2. **O13** see §3.7. **O14, O15** see §3.6.

---

## 4. Requirements

REQ ids are kept from the draft; amended rows say which review finding changed them. REQ-62-37 and 38 are new.

| REQ | Requirement | Test |
|---|---|---|
| REQ-62-1 | The session column header is drawn only as the first line of the SESSIONS section, never above FOR YOU. While the viewport starts below it and session rows show, it is the viewport's first line (sticky), and the `↑ N more lines` marker comes after it (C-18). | render snapshot: FOR YOU + sessions, scrolled and not |
| REQ-62-2 | FOR YOU rows use `<cursor> <icon> <NAME> <text> <age>`. NAME width = longest FOR YOU name, clamped 8-16. Age right-aligned at the line end. No session column is used. | render unit |
| REQ-62-3 | The FOR YOU head has no right part; `⏎ opens · decide inside` is gone. With offers it reads `FOR YOU (n) · k offer(s)`. | render unit |
| REQ-62-4 | No FOR YOU rows: no FOR YOU head and no gap; the header counts `for you (0)`. | render unit |
| REQ-62-5 | The hint line per context is the table of §3.3, exactly, plus the conditional prefixes. No `y` on a closed row (C-9). `N new` only at ≥ 120 columns (C-17). The widest is at most 80 columns. | render unit per context |
| REQ-62-6 | Every key removed from the hint line keeps working and is listed in `?`. | keys/overlay unit |
| REQ-62-7 | `?` has SUB-SESSIONS (`→`, `←`, `⏎` on a child) and DEBRIEFS sections, and the `i` / `mesh jump --next` note (§3.3). | overlay unit |
| REQ-62-8 | The header shows `needs you (n) · for you (n) · offers (n) · debriefs (n)` with single-space ` · ` separators, each thing counted once (`for you` excludes offers), zeros included: dim at 0, warn colour for needs you > 0. The same words from 100 columns; under 100: `! n · for you n · offers n · debriefs n`. The right part shows the aide state only when the aide line is hidden; `aide N` is removed (C-14, C-17). | render unit at 200/120/100/96 |
| REQ-62-9 | Offers stay FOR YOU rows. `o` still moves to the first offer and is listed only in `?`. | tui test |
| REQ-62-10 | Setting `preview` (`off` default, `on`). Off: no preview region, `shows.preview` 0, no `/local/preview` request, and the panel rows go to the detail. The bottom panel is as high as its content, at most H/3. Release note (C-18). | layouts unit + tui test with a fake client counting preview calls |
| REQ-62-11 | With `preview: on`, an ENDED, pane-less or `paneOf` session shows no PREVIEW part. | layouts unit |
| REQ-62-12 | Debriefs (and `debrief_overdue` items of a listed debrief) are never FOR YOU rows. They are rows of the DEBRIEFS pane in List, Band and Detail. No debrief: no pane. The pane is fixed at the bottom; empty rows go above its rule line. | foryou + layouts unit |
| REQ-62-13 | From 30 rows: pane height = rule + head + min(n, cap), cap = clamp(floor(H/5), 2, 8) (bottom-panel Detail: at most 3); when cut, the rule says `k more below · b goes there` and the pane scrolls with the cursor. Under 30 rows: one line (`DEBRIEFS (n) · worst S<k> <goal> <repo> · b opens`) that grows to the cap while the cursor is inside (C-15). | layouts unit |
| REQ-62-14 | Pane columns GOAL (6), SOURCE, REPO, ITEMS, SEVERITY, ABOUT, WAITING (8) with the widths and drop order of §3.6: ABOUT kept (≥ 24) from 100 columns; no pulse id or preset in the row; WAITING `Nd over` in the warn colour; only the S1/S2 count coloured (C-4, C-15, C-16). | snapshots 200x37, 120x36, 160, 100x30 and 80x24 |
| REQ-62-15 | Pane order: worst severity, then oldest; no severity last. | unit |
| REQ-62-16 | ABOUT follows §3.6: `headline`, else the worst finding's title, else a non-generic step title, else `N findings to review` (a 0.1.82 hub). The row shows the title alone; the opened debrief, the one-line pane and the bell use `S<n> <title> · +k` (C-4). SOURCE per §3.6. | unit with old and new summaries |
| REQ-62-17 | One cursor: FOR YOU → sessions (children when unfolded) → debriefs. j/k cross into and out of the pane. `b` moves to the next debrief. `i` order: needs-you sessions, FOR YOU, debriefs, unread. The TUI passes the debriefs to `core/waiting.ts` after the FOR YOU rows, so waiting.ts does not change; `mesh jump --next` keeps its order (said in `?` and the release note, C-12). | tui test |
| REQ-62-18 | `⏎` opens a debrief with FROM, ABOUT, ITEMS, WORST (≤3), WAITING, KEYS. `y` **only inside it** runs `mesh debrief <step>` in a new tmux window (the N path); `y` on a closed debrief row does nothing (C-9). Outside tmux the status shows the command. `z` snoozes 1 h. | tui test with a fake runner |
| REQ-62-19 | Hub `GET /v1/debriefs` adds `source` (with `pulseTitle`), `goalTitle`, `severity`, `top` (≤3, worst first), `headline` (when present), `round`, `dueAt`. Feature `debrief-source` is in `/healthz`. At most one plan read per goal and one pulse read per pulse per call (C-12). | hub contract test (sqlite and pg) |
| REQ-62-20 | On the **first hook** of a new session the daemon reads `/proc/<pid>/environ` (`CLAUDE_CODE_SESSION_ID`, `CLAUDE_PID`) and the ppid chain (≤10) and stores them as `lineageHints` (C-1). The 30 s sweep resolves hints, then reads the transcript head (first 20 records or 64 KB) for `derived-from` (`via: subprocess`), with a negative cache after 20 records. `parentVia` is `ppid`, `environ`, `transcript` or an `-unverified` form (REQ-62-38). Never itself, never a cycle. Kept once set. Local only (not in `sessionMetadata` or any hub sync). | lineage unit with fixtures, fake /proc, a clock |
| REQ-62-21 | A session whose hook pane is its parent's pane, or that of a live ancestor by pid, stores no pane, and stores `paneOf` instead. While the parent lives, jump goes to the parent's pane with a status that names the child; when the parent is not live, jump is refused ("its parent ended; no pane to jump to", C-2). Say, restart, kill and preview are refused with "runs inside <parent>". | session-state + delivery + jump unit |
| REQ-62-22 | `restartSession` refuses (`no-pane`) when the pane's process is neither the session's pid nor its parent shell. | restart unit |
| REQ-62-23 | A linked child whose transcript records carry `"entrypoint":"sdk-cli"`, or whose cmdline has `-p`/`--print`, has `kind: print` (C-12). | session-state unit, fixtures from 2.1.238 and 2.1.353 |
| REQ-62-24 | `subagents: {running, types}` from `AgentRun`: this sid, started, not finished, started ≤6 h ago, session not ended. | daemon unit |
| REQ-62-25 | Tree per §3.7: children under the parent in the parent's group; the cursor and icon columns fixed, the tree inside NAME (`▾`/`▸`, `  ├`/`  └`; ASCII `v`/`>`, `\|-`/`` `- ``); **open by default**; `→`/`←`; two levels drawn; lifted out with `↳ of <parent>`: a needs-you or stalled child, a live child of an ended parent (`(ended)`), an unverified child of a folded parent (`?`); >6 children → 5 + `… k more`. Group heads count top-level rows plus `· k sub-sessions` (C-2, C-7, C-12, C-13). | tree unit + render snapshot; "parent ended, 2 children working" |
| REQ-62-26 | Ended children: under the parent for 10 min after `endedAt`, then out of the tree. Never in ENDED while the parent lives; under the parent in ENDED when both have ended. A live child of an ended parent is never in a folded row (C-2). | tree unit with a clock |
| REQ-62-27 | Column `sub` (SUB, width 3, right) = running direct child **sessions** only (C-6). In the default columns before AGE. Hidden when no row of the view has a value, with hysteresis (stays for the run or 10 min after the last value). A saved list equal to the 0.1.82 default is upgraded. | columns unit + settings migration test (WP6a) |
| REQ-62-28 | A parent's STATUS names running Task subagents (`· 1 Task (Explore)`) and does not say `· n sub-sessions` (C-6). The Detail shows SUB-AGENTS (parent) or PARENT (with the signal, and `unverified`) and PANE (child). | layouts unit |
| REQ-62-29 | `mesh ls` indents children with `└`; `--json` carries `parent`, `parentVia`, `paneOf`, `subagents`. | ls unit (WP6a) |
| REQ-62-30 | CTX (C-3): the daemon stores `ctxPath`. A tail with no usage record keeps the last `ctxTokens` only while the transcript path equals `ctxPath`; a path change or a SessionStart `source: clear` resets to "—". With no value, read back 64 KB → 512 KB → 4 MB, once per mtime. | session-state + daemon unit: 300 non-message lines after the last usage (kept); `/clear` then a new transcript with no assistant turn ("—") |
| REQ-62-31 | No aide line while the aide is `stopped`/`down` with no answer in 30 min, or `aide: off`; no `t asks` drawn then (C-8); the header's right part says so. | aideline + render unit |
| REQ-62-32 | The escape-time hint shows in the notice slot for 20 s, short text, once; never in `status`. | tui test |
| REQ-62-33 | Icon `debrief` `≡`/`=`; `?` only for hub questions. | theme unit |
| REQ-62-34 | KEYS fact and `⏎` on an ENDED row per §3.8 O7 (resume line; no jump). | layouts + tui test |
| REQ-62-35 | Every chrome line (header, rules, notice, aide line, hints, status) fits the width with the ambiguous glyphs counted as 2 (C-8). | screen unit at 200/120/96 |
| REQ-62-36 | Settings `preview` (`off`), `debriefs` (`pane` \| `off`) and `subSessions` (`open` default \| `folded` \| `flat`, C-7) are in the `c` panel and tui.json. Unknown values fall back to the defaults. | settings unit |
| REQ-62-37 | **New (C-1).** A child whose process exits 2 s after SessionStart, and whose transcript has no `derived-from` (Claude Code 2.1.238), is linked to its parent by environ or ppid, from the hints read on its first hook. | lineage unit + daemon test with a fake hook and fake /proc |
| REQ-62-38 | **New (C-5).** An environ or transcript link is kept only if the parent was live when the child started. A live child not confirmed by the ppid chain is `environ-unverified` / `transcript-unverified`: never folded or hidden, `↳ of <parent>?` when outside the tree. | lineage unit: a tmux server started in a Claude Bash tool; a session started there after the parent ended (no link); one started while it lived (unverified) |

---

## 5. Settings (~/.config/mesh/tui.json)

| Key | Values | Default | In `c` | Note |
|---|---|---|---|---|
| `preview` | `off`, `on` | `off` | yes (Preview) | F4. Today the preview always shows; after the upgrade it is off until turned on. Release note: "The live preview is now off by default; `c` → Preview turns it on." |
| `debriefs` | `pane`, `off` | `pane` | yes (Debriefs) | `off`: no pane; the header still counts; `O` lists them. |
| `subSessions` | `open`, `folded`, `flat` | `open` (C-7) | yes (Sub-sessions) | `folded` starts every parent folded. `flat` = 0.1.82 behaviour (no tree; REQ-62-21 still applies). |
| `columns` | as today | adds `sub` before `age` | yes | Migration (WP6a): a saved list equal to `name,repo,status,ctx,claude,age` becomes `name,repo,status,ctx,claude,sub,age`. |

There is no new file and no schema version. `saveSettings` already keeps unknown keys. A tui.json written by 0.1.83
read by 0.1.82 ignores the new keys; `sub` in a saved `columns` list is not a known column there, so WP6a checks
that `loadColumns` drops unknown keys rather than the whole list.

---

## 6. Hub, daemon and protocol changes

| Part | Change | Compatibility |
|---|---|---|
| Protocol `DebriefSummary` (src/protocol/hub.ts:714) | optional `source` (with `pulseTitle`), `goalTitle`, `severity`, `top`, `headline`, `round`, `dueAt` (WP-P) | additive; the TUI falls back without them |
| Protocol `HUB_FEATURES` (hub.ts:1216) | `debrief-source` (WP-P) | — |
| Hub `debriefs()` (service.ts:2384) | fill the fields from the goal, `debriefData` items, step policy SLA (one cached plan read per goal), the pulse title | no store migration; **hub deploy needed** (DEPLOY row), else the fallback text shows |
| Protocol `Session` (session.ts:67) | optional `parent`, `parentVia` (`ppid` \| `environ` \| `transcript` \| `environ-unverified` \| `transcript-unverified`), `paneOf`, `subagents`, `lineageHints`, `ctxPath` (WP-P) | stored in the daemon's JSON `session.value` (daemon-store.ts:119-138): no daemon migration. Local only: `sessionMetadata` (hub-link.ts:133) copies none of them; WP2 adds a test that the step path does not either |
| Daemon `lineage.ts` (new) | hints at the first hook (environ, ppid chain); the sweep resolves hints and reads the transcript head (20 records / 64 KB, negative cache); liveness window and unverified links; an injected `proc` reader | Linux: all signals; macOS: ppid by `ps` and the transcript |
| Daemon `applyHook`/`applyEntry` | first-hook hints (REQ-62-20, 37), pane rule (REQ-62-21), kind print (REQ-62-23) | hooks unchanged (no hooks version bump) |
| Daemon `checkTranscripts` | CTX keep while the path is unchanged, reset on `/clear`, grow the read (REQ-62-30) | — |
| Daemon session view | `subagents` from `AgentRun` | — |
| `/local/events` | carries the session upserts already; no change | — |

Release: 0.1.83 (CLI + daemon + hub), hub deploy (bump the pin + CHANGELOG + DEPLOYS line, as for DEPLOY-288),
`mesh upgrade` of both users' daemons. Release notes: preview off by default (and how to turn it on);
sub-sessions open by default (`c` → Sub-sessions); `i` visits debriefs, `mesh jump --next` does not.

---

## 7. Work packages

Waves run in parallel worktrees (`isolation: worktree`), each WP committing on `feat/rl62-<wp>`. Merge order
inside a wave is the table order.

| WP | Wave | What | Owns (files) | Depends on |
|---|---|---|---|---|
| WP-P protocol | 0 | ~1 h (C-10). The types only, no behaviour: `Session.parent/parentVia/paneOf/subagents/lineageHints/ctxPath`, the `DebriefSummary` additions (incl. `headline`, `source.pulseTitle`), `HUB_FEATURES` `debrief-source`. Merged before wave 1, so every wave-1 worktree type-checks. | src/protocol/session.ts, src/protocol/hub.ts, their schema tests | — |
| WP0 spike | 0 | ½ day, findings into this plan. **Known** (C-1): 2.1.238 writes no `derived-from`; 2.1.353 does. Find the first version that writes it. Check `derived-from` for `claude -p` in another folder, `--resume`, `--fork-session`, and an Agent-tool subagent with `isolation: worktree` (expected: no session). Confirm `entrypoint: "sdk-cli"` on every `-p` version in use, that `/proc/<pid>/environ` keeps `CLAUDE_CODE_SESSION_ID` in the child, and the cost of the first-hook read. Record anonymised fixtures, including a tmux server started from a Bash tool (C-5). | `test/fixtures/claude/lineage/*` only | — |
| WP1 hub | 1 | REQ-62-19 | src/hub/service.ts (`debriefs`), hub tests | WP-P |
| WP3 ctx | 1 | REQ-62-30 | src/daemon/claude-versions.ts (reader), src/daemon/daemon.ts `checkTranscripts` only, src/core/session-state.ts `applyTranscriptMtime` (and the SessionStart `clear` reset) only | WP-P. **Hard gate: merges before WP2** (same files, other functions) |
| WP2 lineage | 1 | REQ-62-20..24, 37, 38; 29 (json fields only) | new src/daemon/lineage.ts; src/core/headless.ts (`HEADLESS_ENV_UNSET`, WP0 finding 10); src/core/session-state.ts (`applyHook` hints and pane rule, `applyEntry` kind, new `applyParent`); src/daemon/daemon.ts (call sites, sweep, `subagents`); src/daemon/delivery.ts; src/cli/jump-pane.ts; src/cli/restart.ts; src/daemon/hub-link.ts (test only) | WP-P, WP0; rebased on WP3 before merge |
| WP4 chrome | 1 | REQ-62-5..11, 31-36 | src/cli/tui/render.ts (`listHeadLine`, `listHints`, `listChrome`, `aideHeaderPart`, `KIND_ICON`), aideline.ts, settings.ts, overlays.ts, theme.ts, keys.ts (text), layouts.ts (preview gating, bottom panel height, `sessionKeys`/`sessionFacts`), tui.ts (settings wiring, preview gating, escape notice, ended `⏎`), screen.test.ts | WP-P |
| WP5 sections | 2 | REQ-62-1..4, 12-18 | render.ts (`renderList` items, sticky header, `forYouLine`, `forYouHead`); new src/cli/tui/debriefs.ts (rows, order, ABOUT, widths, one-line pane); foryou.ts (no debriefs); layouts.ts `composeLayout` (pane region); tui.ts (cursor across the pane, `b`, `y` inside via new-session.ts, `z`) | WP4 (serial: same files), WP1 (fields; works without) |
| WP6a tree core | 2 | REQ-62-25..27 (pure parts), 29 (text) | new src/cli/tui/tree.ts; columns.ts (`sub`, `hideEmpty` with hysteresis, migration and its test); src/cli/ls-command.ts (text and `--json` output) | WP2 |
| WP6b tree in the TUI | 3 | REQ-62-25..28 drawn | render.ts (NAME-cell tree prefixes, tree items, group heads), layouts.ts (PARENT, PANE, SUB-AGENTS facts), tui.ts (`→`/`←`, fold state, refusals) | WP5, WP6a (serial after WP5) |
| WP7 ship | 4 | review (Opus, read-only), full check, smoke in a private tmux, version commit, release, hub deploy, upgrades, release notes (§6) | — | all |
| WP-A mesh-ai ask | done 2026-12-21 (B-414, mesh-ai 30453283) | C-11. In mesh-ai: reserve a backlog id with `scripts/reserve-id.mjs`; write `docs/prompts/2026-12-21-request-mesh-ai-debrief-titles.md` from Appendix A (with the `headline` ask); add the BACKLOG.md row; push to mesh-ai `develop`. Non-blocking: RL-62 ships without it. | mesh-ai: docs/prompts/…, BACKLOG.md | owner approval |

Parallelism (C-10):
- The **TUI side is a serial chain**: WP4 → WP5 → WP6b. They all rewrite `composeLayout`, render.ts and tui.ts;
  named functions per WP keep the diffs small, but they do not run side by side.
- The **daemon and hub side** runs in parallel with it: WP1, WP3 then WP2, then WP6a.
- So: wave 0 = WP-P and WP0 (2 agents). Wave 1 = WP1, WP3, WP2, WP4 (4 agents; WP2 merges after WP3). Wave 2 =
  WP5 and WP6a (2 agents). Wave 3 = WP6b. Wave 4 = WP7. The critical path is WP-P → WP4 → WP5 → WP6b → WP7.

---

## 8. Test plan

- **Unit (per REQ, table §4).** Pure modules first: tree.ts, debriefs.ts, lineage.ts (with an injected `proc`,
  file reader and clock), the `hintLine` contexts, settings load/migrate.
- **Snapshots.** The five mockups of §3.1 rebuilt from fixtures by `composeLayout` at 200x37, 120x36, 200x40,
  120x37 and 96x24. Each line is checked for exact width (`cpWidth`) and the frame for exact height. Also 160
  columns (the widest pane cells), 100x30 (List, a parent unfolded, 2 debriefs), 80x24 (the one-line pane) and
  `MESH_TUI_ASCII=1`.
- **Daemon fixtures.**
  - A 2.1.353 child transcript with `derived-from`.
  - A 2.1.238 child with no `derived-from`, whose process exits 2 s after SessionStart: linked from the
    first-hook hints (REQ-62-37).
  - One with only a ppid chain.
  - A tmux server started from a Claude Bash tool: a session started there after the parent ended (no link) and
    one started while it lived (unverified; REQ-62-38).
  - A self reference and a cycle, both refused.
  - Two sessions in one pane (the pane rule).
  - A 1 MB transcript whose last 64 KB has no usage record (CTX kept, then found at 512 KB).
  - `/clear`: a new transcript path with no assistant turn (CTX "—", REQ-62-30).
- **Safety.** `say` to a `paneOf` child is refused without a send-keys call (fake runner). `U` on it is refused
  before any capture. `⏎` on a `paneOf` child whose parent ended is refused without a tmux call. `restartSession`
  with a pane whose pid is another session's is refused.
- **Tree.** "Parent ended, 2 children working": both lifted out with `↳ of <parent> (ended)`; a grandchild; 7
  children (5 + `… 2 more`); group-head counts with a working child under an IDLE parent; SUB hysteresis with a
  clock.
- **Hub contract.** `GET /v1/debriefs` with a pulse goal (with and without a pulse title), a non-pulse goal, a
  residual debrief and an SLA step; one plan read per goal; sqlite and pg (hub-store.contract).
- **TUI.** The cursor crosses FOR YOU → sessions → children → debriefs and back. `b`, `i` (and
  `mesh jump --next`) order. `y` on a closed debrief row does nothing; inside the opened one it calls the
  new-window runner with `mesh debrief <step>`. The one-line pane grows when the cursor enters. Preview off makes
  no preview request. The escape notice is gone after 20 s.
- **Smoke (private tmux, the RL-59 recipe).**
  - A fake parent session and a child posting hooks with the parent's `TMUX_PANE`, plus a fixture transcript.
    Check the tree, SUB, that `s` on the child is refused, and that `⏎` reaches the parent pane.
  - Debriefs from a stub hub at 0.1.82 (fallback text) and 0.1.83 (full).
  - Then by hand on the owner's machine: a real `claude -p` from a Bash tool, on the current Claude Code and on
    the 2.1.238 the third child ran.
- **Full check** as for RL-61: lint, tsc, depcruise, build, startup smoke, the whole suite. The known load-flaky
  tests are run alone.

---

## 9. Risks and open questions

Draft questions 2 (folded or open) and 9 (O11) are closed by the review (C-7, C-8); the list is renumbered.

| # | Question / risk | Recommendation |
|---|---|---|
| 1 | The `derived-from` record is not a documented Claude Code format, and 2.1.238 does not write it. | It is no longer the first signal: the first-hook hints are (C-1). The transcript still matters for children first seen after they ended and after a daemon restart. Parse defensively (unknown `v` ignored). WP0 finds the first version that writes it. If it goes away, a later RL can add a hooks-v4 header fed by a SessionStart `CLAUDE_ENV_FILE` export (Appendix B). |
| 2 | How long do ended children stay? | 10 min under the parent; not configurable (fewer settings). |
| 3 | A child that needs you: in the tree or lifted out? | Lifted into NEEDS YOU with `↳ of <parent>`. Attention beats structure. |
| 4 | The aide line when the aide is stopped. | Hidden, with no `t asks`; the header says `aide stopped`. This narrows v2 item 5 ("never disappears") to states where `t` does something. **Owner: yes (2026-12-21).** |
| 5 | The debrief pane with no debriefs. | Hidden; the header says `debriefs (0)`. A one-line empty pane would be the empty-column problem again. |
| 6 | Should old debriefs fold (`forYouAge`)? | No, not in the pane: it is where they are meant to be seen. Sorting puts the worst first. |
| 7 | `y` starts a debrief from the TUI: new behaviour. | Yes, only inside the opened debrief (v2 M2). It is the CLI command the panel already tells you to type, run through the same path as `N`. |
| 8 | Is the Band layout still useful with a small FOR YOU? | Keep it in RL-62 (no removal in a fix release); revisit in RL-63 with usage data. |
| 9 | Should `parent` reach the hub (fleet view, web, the `m` panel)? | Not now; local only, like `claudeVersion`. Children show flat there. Cross-user parents are out of scope. |
| 10 | Hub not yet deployed when daemons upgrade. | The TUI falls back (REQ-62-16); deploy the hub in the same session as the release. |
| 11 | Parallel WPs editing render.ts, layouts.ts, tui.ts. | They do not run in parallel: the TUI chain is serial (§7). |
| 12 | A lost `SubagentStop` keeps a Task subagent "running". | 6 h cap and an ended session count as 0 (REQ-62-24). It no longer moves SUB (C-6). |
| 13 | The first-hook read (environ + 10 ppid steps) slows the hook reply. | Budget 5 ms, measured in WP0/WP2; fall back to an async read right after the reply. |
| 14 | An unverified link is wrong. | It is never folded or hidden and is marked `?`, so the worst case is a wrongly indented live row with a visible doubt mark. |
| 15 | Where does mesh-ai put the report headline, and when? | Appendix A asks; WP-A files it after the owner approves. Until then ABOUT uses the worst finding's title, which already tells two runs apart. Filed as mesh-ai B-414 on 2026-12-21. |
| 16 | Do pulses have titles in practice? | `PulseFields.title` is optional. Without one, SOURCE shows the agent alone, and the pulse id stays in the opened debrief (C-16). |

---

## Appendix A: the mesh-ai ask (filed 2026-12-21 as mesh-ai B-414)

WP-A files it in mesh-ai as `docs/prompts/2026-12-21-request-mesh-ai-debrief-titles.md`, plus a BACKLOG.md row
whose id comes from `scripts/reserve-id.mjs`, pushed to `develop` (C-11). **Done 2026-12-21:** B-414, mesh-ai
`develop` 30453283 (the owner asked for it in the brief). The text below is what was filed; the row has B-414 for B-NNN.

```markdown
# Request to mesh-ai — a report headline and descriptive debrief step titles

**From:** mesh-harness RL-62 (TUI debrief pane), plan `mesh-harness/docs/plans/2026-12-21-tui-rl62-layout-and-subagents.md`.
**Date:** 2026-12-21. **Hub features read:** `debrief-source` (mesh-harness 0.1.83).

## Why

Every debrief step from a mesh-ai preset has the title `Review report findings`
(`.mesh/presets/routine-audit.yaml`, `.mesh/presets/routine-ci.yaml`, the generated
`.mesh/deputy/presets/*/routine-*.yaml`, and `.claude/skills/routine-new/templates/presets/*`). On 2026-12-21 the
owner had nine debriefs open in the mesh TUI, and all nine read "debrief: Review report findings": nothing said
which audit, which repo, or what it found.

mesh-harness 0.1.83 shows each debrief as a row with its source, repo, item count, severity counts, age, and an
ABOUT cell that says what the run found. Today ABOUT is the title of the worst finding, from the hub's new `top`
field. That tells two runs apart, but it is one finding, not a summary of the report. The audit agent knows what
it found as a whole; mesh-harness does not.

## What mesh-harness asks for

1. **A one-line report headline (main ask).** Have the audit and CI stages write a headline of at most 100
   characters that sums up the report, for example `2 secrets in deploy scripts; retry loops without caps` or
   `nothing new since the last run; 3 old S3 findings still open`. Put it where the hub can read it with the run's
   review record or report (a `headline` field in the review record, or `headline:` in the report's front matter;
   mesh-harness adapts to whichever you choose and will document it in the hub). The hub passes it on as
   `DebriefSummary.headline`, and the TUI shows it first in ABOUT.
2. **Descriptive debrief step titles.** Template the debrief step title in those presets with what is known when
   the goal is created. The audit stage already does this (`title: "{agent} on {repo}"`). For example:
   - routine-audit: `title: "Review {agent} findings on {repo}"`
   - routine-ci: `title: "Triage {agent} CI findings on {repo}"`
   Regenerate the deputy variants (`scripts/deputy-variants.mjs`). The title is what the web step panel,
   `mesh show`, the hub attention text (`Debrief … "<title>" is overdue`) and mesh-ai's own Attention view show.
   A templated title only repeats the source and repo columns of the TUI, so it matters less there than item 1.
3. Find debrief steps by `mode: debrief` (or the step id suffix `.debrief`), not by the title.
   `.claude/agents/needs-you-sweep.md` (the rules that match "titled `Review report findings`, or
   `Review report findings (<m> left)`") and the dashboard Attention tests that assert
   "Review report findings · N items" (spec 0133 AC-09) depend on the title today.
4. No backfill: goals that already exist keep their title and have no headline; mesh-harness falls back for them.

## What mesh-harness does meanwhile

The TUI treats `Review report findings` (with or without `(m left)`) as generic. ABOUT shows the hub's
`headline` when present, else the worst finding's title, else a non-generic step title, else `N findings to
review`. Nothing breaks if this request is never done.

## What mesh-harness does when it lands

Nothing to change in the TUI: a headline is shown as it is. The hub reads it from the place agreed in item 1.
```

BACKLOG.md row (mesh-ai format `| ID | Item | Sev | Source | Status |`):

```markdown
| B-NNN | [S] **Report headline and descriptive debrief titles** — have the audit and CI stages write a one-line report `headline` (≤100 chars) that the hub passes to mesh-harness as `DebriefSummary.headline`; template the `mode: debrief` step title in routine-audit, routine-ci, the generated deputy variants and the routine-new templates (`Review {agent} findings on {repo}`); match debrief steps by mode, not title, in `needs-you-sweep.md` and the spec 0133 Attention tests. Request from mesh-harness RL-62 ([prompt](docs/prompts/2026-12-21-request-mesh-ai-debrief-titles.md)). `Capability: —`, `Use Case: platform`. | SEV-4 | mesh-harness RL-62 | open |
```

---

## Appendix B: rejected alternatives

| Alternative | Why not |
|---|---|
| Keep debriefs in FOR YOU, with their own columns | FOR YOU would mix two row shapes again (F1), and nine debriefs would push the decisions off screen. |
| A debriefs panel behind a key (like `O`) | The owner asked for them on screen. The `O` panel stays for the revert list. |
| `Tab` between the list and the debrief pane | v2 M1 (one cursor). `b` and `i` reach the pane, and j/k cross into it. |
| A generated ABOUT text (`review N findings of <agent> on <repo> (run of <date>)`) | Review C-4: every part of it is already in SOURCE, REPO, ITEMS and WAITING. ABOUT says what the run found instead. |
| ABOUT as `S1 <title> · +4` in the row (the critic's exact form) | SEVERITY already shows `S1` and the count; the row shows the title alone. The full form is used where there is no SEVERITY cell. |
| `y` on a closed debrief row | v2 M2: decisions only inside an opened item (C-9). |
| Link children by shared pane or by "cwd is a worktree of the parent's repo" | False links: two independent sessions can share a folder, and the pane is shared only because of an env leak. These are used only to refuse a pane (REQ-62-21). |
| Trust an environ or transcript link without checking that the parent was live, or without the ppid check | Review C-5: both are inherited through long-lived processes such as a tmux server started from a Bash tool. |
| Read the live signals only at the 30 s sweep | Review C-1: short children end before it. |
| Ask users to start children with `mesh run --parent` or an env var | Does not cover arbitrary `claude -p` lines in agent prompts, which is the case in the pictures. |
| A hooks-v4 header fed by a SessionStart `CLAUDE_ENV_FILE` export (`MESH_PARENT_CLAUDE_SESSION`) | Works on every platform from the first hook, but needs a hooks version bump, every machine to rerun `mesh setup`, and relies on the env file reaching a grandchild's hooks. Kept as the plan B if the first-hook hints and `derived-from` both fall short. |
| Count Task subagents in SUB | Review C-6: SUB would not match the rows that unfold, and the column would flicker. They are named in STATUS and the Detail. |
| Folded by default | Review C-7: it hides the relationship the owner asked to see. `folded` is a setting. |
| Tree glyphs before the state icon | Review C-13: they move the icon column, the column you scan for state. |
| One column per sub-agent type | Too wide for a rare case; the types are in STATUS and the Detail. |
| Show ended children in ENDED (today) | That is the picture-2 problem. |
| Keep the preview on but read it less often | The owner wants it off by default; off also gives the rows back. |
| A `hints: short \| full` setting | `?` already lists every key; one more setting is not worth it. |
| A severity colour palette per debrief row | Only the S1/S2 count is coloured, in the warn role, like `needs you` (C-16); one role, not a palette. The rest of the row stays plain. |

---

## Ledger (build)

- 2026-12-21 11:53 wave 0 started: WP-P (agent af02bf4f63a0cda2a, branch feat/rl62-wpp) and WP0 (agent ab81a6f98b4d99d8b, branch feat/rl62-wp0), worktree isolation, base main a0df984. Integration branch: feat/rl62 (from main). Merge order: WP-P, WP0; then wave 1 (WP1, WP3, WP4 in parallel; WP2 after WP3 merges).
- 2026-12-21 12:02 wave 0 merged (WP-P 182a1f9, WP0 725df60).
- 2026-12-21 13:30 workflow rl62-build done: WP1, WP3, WP4, WP2, WP6A, WP5, WP6B built and merged into feat/rl62; full check green (lint, tsc main+web, depcruise, 5250 tests, build, startup smoke); diff review r1 (2 must, 4 should, 11 nit; docs/plans/reviews/2026-12-21-rl62-diff-r1.md) fixed in ddd0c76..72e5822, suite 5263 passed.
- 2026-12-21 13:31 smoke in a private tmux (-L rl62smoke, view only) against the live 0.1.82 daemon at 200x52 and 120x40: FOR YOU, SESSIONS and the DEBRIEFS pane draw; debrief SOURCE/SEVERITY show "—" and ABOUT "N findings to review" until the hub runs 0.1.83 (fallback works).
- Next (WP7): version 0.1.83, merge feat/rl62 into main, push main and tag, hub deploy, mesh upgrade of ghost and ghost2.
- 2026-12-21 14:28 shipped as **0.1.84** (0.1.83 was taken by RL-65, merged in 4daa1a9): main be6fc5e + tag v0.1.84, release job ok (5 assets); hub DEPLOY-292 (vpc-infra-deploy 790b47b0, sha256:02b94518…99ba), /healthz 0.1.84 with debrief-source; ghost2 and OS user ghost daemons upgraded 0.1.82 -> 0.1.84 with mesh upgrade. Live TUI check: the DEBRIEFS pane shows source, severity and the worst finding from the hub.
- 2026-12-21 17:40 follow-up fix shipped as **0.1.85**: `y` on an opened debrief detached the client and started nothing (`mesh debrief` resolved the repo by bare name, "ambiguous" with two same-name checkouts; its tmux session ended). Now `mesh debrief` picks the checkout with the ranked chooser (moved to src/core/checkouts.ts), and `y` runs `mesh debrief <step> --session debrief-<rand4> --no-tui --no-bind` with `detach-on-destroy off`. main d864413 + tag v0.1.85, release job ok (5 assets); ci on main red on one timing test (m45-cli.test.ts:332, `mesh run --label`, not touched; passes locally), not re-run (no token here). Hub DEPLOY-294 (vpc-infra-deploy 84a81568, sha256:bf1d8b48…b06b), /healthz 0.1.85. OS user ghost upgraded 0.1.84 -> 0.1.85 with mesh upgrade (Node 24 from nvm; the default node is 18). ghost2 not upgraded: its home is not readable by ghost.
- 2026-12-21 19:10 not RL-62, recorded here as the session's ledger: **0.1.86** fixes a finding from a new user joining over SSH: `mesh login --provider sso --device` got 500 `internal error` (Keycloak lists its device endpoint realm-wide; the mesh-hub client has the grant off; the hub did not catch `unauthorized_client`). A refused device login is now a 400 with the issuer's error, the provider stops listing `device`, and the new `oidc` option `device: false` turns it off. main d58ad3c (fix ee84232) + tag v0.1.86; release and ci green. Hub DEPLOY-295 (vpc-infra-deploy 16496525, sha256:04d68380…5cbd, `device: false` on sso): /healthz 0.1.86, /auth/providers lists only `redirect`, `POST /auth/sso/device` answers 400. The join guide (Claude doc "Join the team mesh") no longer suggests `--device` over SSH. OS users ghost (0.1.85 -> 0.1.86) and ghost2 (0.1.84 -> 0.1.86, via sudo -u ghost2, Node 24 from its nvm) upgraded with mesh upgrade.
- 2026-12-21 21:50 **0.1.87** changes the `mesh-debrief` skill and the debrief prompt (client only): the session reviews each item as a critic at the current HEAD, publishes a private review page with a decision form (artifact db `decisions/<fp>`, `meta/submitted`), waits for "go on", then records each choice with the matching state: `accepted`/`confirmed`, `deferred`, `dismissed` with mesh_dispose, `mesh items resolve --evidence` for an item already fixed (never `dismissed`); chat fallback without the artifact tools; spot checks unchanged. main ae8c18b (feat e74edff) + tag v0.1.87, release job ok. No hub deploy (hub stays 0.1.86), so ghost and ghost2 upgraded 0.1.86 -> 0.1.87 with `mesh upgrade --force`; the installed skill has the new text. Not yet run on a real debrief.
