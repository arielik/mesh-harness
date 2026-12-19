# mesh TUI redesign, v2 (after the critique)

Design only; no repo file was changed. Read with `2026-12-19-tui-redesign-v1.md` and `2026-12-19-tui-redesign-v1-critique.md`.
Every mockup line is exactly its stated width and each mockup has exactly its stated line count; a script
checked them after this file was written (width rule = `cpWidth` in `columns.ts`). Sample data is generic
(repos `api-server`, `web-app`, `infra`, `billing-svc`, `docs-site`, `data-pipeline`, `cli-tools`,
`notes`; people `@alice`, `@bob`; user `dev01`). The columns are the defaults on `feat/rc-column`
(NAME REPO STATUS CTX CLAUDE AGE), plus RC at 140 and 200 columns. RC shows `on`, `off` or `—`.

Icons: `◇` decision (plan, gate) · `?` question · `→` offer · `◆` aide · `✗` failed step · `●` needs you ·
`◐` working · `◌` stalled/quiet · `✓` turn ended, not seen yet · `○` idle, seen · `▲` upkeep.
Colour (not visible here): CTX yellow ≥ 70 %, red ≥ 85 %; NEEDS YOU yellow; ✗ and STALLED red; ▲ green.

---

## 1. Changelog

### Taken from the critique

| # | Change |
|---|---|
| M1 | **One list, one cursor.** No Tab, no pane focus. FOR YOU items are rows of the same list. The wide panel is read-only, follows the cursor and takes no keys. |
| M2 | **No decisions on list rows.** `y`, `d`, `s` (answer) and `v` work only inside an opened item. `n` keeps its single meaning today (take the next step, on a session row). `v density` is gone. `i` has one meaning: move the cursor to the next thing that waits on you. |
| M3 | **Decisions match the hub.** A plan approve sends the version shown. The personal attention form gets `planVersion` and a stable `key` (hub change, shipped with the hub, step 6). Every commit reads the item again and refuses if it changed or went away. No number keys `1-9`. A gate reject shows the exact `mesh step reject … --reopen` line instead of acting. |
| M4 | **`⏎` opens, `y` commits.** Opening shows the full text (the RL-46 "read to the end" paging still applies to aide proposals). Same shape as `U`→`y` and `x`→`y` today. |
| M5 | **Step 0 is a viewport that follows the cursor**, with `↑ N more` / `↓ N more lines`. Visible in the 100x30 mockups. |
| M6 | **Sessions never enter FOR YOU.** FOR YOU = plan approvals, gates, hub questions, offers, failed/parked/paused steps, aide proposals and pending instructions, undelivered messages. The header counts each once: `3 need you · 6 for you`, and the FOR YOU group has exactly 6 rows. |
| M7 | **Five settings** (section 4), all in the `c` panel, one of them `layout`. |
| S1 | **The aide line is one line.** `t` turns that same line into the prompt; Esc returns. `T` keeps today's panel. |
| S2 | **`#7 text` routing is removed.** You answer inside the opened question with `s`. `@name` routing moves to "later" (exact name match, preview line). |
| S3 | **No `V` key.** Voice is a 30-minute spike; mesh needs no voice code, because ⏎ on the aide row already jumps to its Claude window. |
| S4/S5 | **RC is done** (`feat/rc-column`, from `bridgeSessionId`). **CTX %** uses a 200k window, or 1M once the session has gone past 200k; `ctxWindow` overrides. Colour, no bars in rows. The aide keeps its own `41k/150k` in `T`. |
| S6 | **Unread `✓`** = `lastStopAt` later than the seen time. Seen = you jumped to it from mesh, or a prompt was typed after the stop. Kept in a small file in the state dir. No daemon buffer. |
| S7 | **No side panel under 180 columns.** |
| S8/S9 | **No MESSAGES pane.** Messages show in the selected row's detail. Activity: a thin daemon read view, scope "mine", polled every 30 s and only while it is on screen. |
| S10 | **Hub decisions go through the daemon** (`POST /local/act`, allowlist, `surface: "tui"`). The TUI never holds a hub token. |
| S11 | **`o` is retired as a panel.** It becomes an alias that moves the cursor to the first offer, and the release note says so. |
| N1-N6 | `mesh jump --next` plus a tmux key; `z` (snooze an item, mark a `✓` read); `bell`; `/` find; no history pane; `?` kept. |

### Where I disagree, and why

1. **The "no" key is `d`, not `n`.** The critique keeps `n` as reject/decline inside an opened item. With `d`,
   no key changes its meaning by context. `d` is also today's decline key in the `o` panel, so muscle memory
   carries over. `n` keeps one meaning (next step) everywhere.
2. **The opened item is the confirm; there is no "asks again".** The critique's mock says "y approve v2 (asks
   again)", which brings back the `y y` reflex it warns about in M4. The safety comes from the stale check:
   the commit names the version you saw and is refused if the item changed.
3. **No `c comment` inside an opened plan.** `c` is the settings/columns panel everywhere. Revising a plan shows
   the `mesh goal revise` line, like a gate reject does.
4. **Option 3 is "Detail", not "Side".** The critique's Side falls back to List under 180 columns, so it would not
   be a real choice for most terminals. Detail shows the same read-only panel at the right from 180 columns
   and at the bottom under 180. Nothing gets cramped (S7 holds), and someone who always wants the full detail
   can have it at 100 columns too.
5. **The aide line never disappears.** The critique would show nothing when the aide has no recent answer. The
   user asked for the aide always on screen, and a line that comes and goes can't be found in a fixed place. So
   it always takes the last line above the hints: answer (30 min), `working 12s on #15 …`, or `aide idle · t asks`.
   It is still one line. Aide proposals are FOR YOU rows, not on this line.
6. **No `U` on the ▲ line.** The cursor never reaches notice lines, and making it do so would add a second kind of
   row. The ▲ line names `mesh restart --outdated`. A bulk restart in the TUI can come later as a FOR YOU
   upkeep item, if people ask.
7. **The tmux key for `mesh jump --next` is not `prefix + n`.** That is tmux's default next-window key. Pick a
   key that is free on the user's server (`tmux list-keys`), for example `prefix + J` (open question 5).
8. **Offers and aide proposals can be decided before the hub change.** The daemon already has
   `/local/accept`, `/local/decline` and `/local/proposal-decide`. They don't need to wait for `/local/act`,
   so they ship as their own step (4b), with no hub change.

---

## 2. The three options

All three use the same rows, the same cursor, the same keys (section 3) and the same aide line. Only where
FOR YOU and the detail sit differs. `layout: auto` picks **Detail** at ≥ 180 columns, else **List**.

### Option 1: List (today's screen, plus FOR YOU rows)

FOR YOU is the first group of the list and scrolls with it. Space opens a session's detail in place; ⏎ on an
item opens it in place. The least change from today.

**140x40**: cursor on a session, Space pressed (detail in place); the aide line shows its last answer.

```text
mesh 0.1.79 · dev01 · 3 need you · 6 for you                                                                    ▲ mesh 0.1.80 is out: Ctrl+R
                                                                                                                                            
    NAME        REPO              STATUS                                                                           CTX  CLAUDE      AGE  RC 
FOR YOU (6)                                                                                                        ⏎ opens · decide inside  
  ◇ G14         plan v2 waits for your approval · 5 steps · by dark-mode                                                             9m     
  ◇ G12.gate    gate R1 waits for your decision                                                                                     25m     
  ? #7 @bob     G12.api: which branch for the hotfix?                                                                               31m     
  → G15.ci      offered by @alice: move CI jobs to new runners                                                                       1h     
  ◆ aide p3     proposes: say to ratelimit "rebase on main first"                                                                    2m     
  ✗ G12.tests   failed: 3 tests failed in the auth suite                                                                             2h     
                                                                                                                                            
AIDE (1)                                                                                                                                    
  ◆ aide        aide-home         idle · 4 turns today                                                             27%  2.1.353      2m  —  
                                                                                                                                            
NEEDS YOU (3)                                                                                                                               
› ● auth-fix    api-server        permission: Bash(pnpm test --filter auth)                                        38%  2.1.353     12m  on 
      G12.api "Token checks on every route" · goal G12 4/7 · opus-4-7 high · 76k of 200k · up 2h                                            
      last: "I added the middleware and want to run the auth tests before I commit."                                                        
      ✉ 1 waits: @bob "use the staging creds" (handed over when the turn ends) · autopilot nudge                                            
  ● ui-polish   web-app           asks: keep the v4 fallback or drop it?                                           71%  2.1.347↑     4m  on 
  ● tf-plan     infra             waiting for input · "Plan: 3 to add, 1 to change. Apply?"                        12%  2.1.353      1m  off
                                                                                                                                            
WORKING (3)                                                                                                                                 
  ◐ ratelimit   billing-svc       turn 7 · 3m · 2 shells running · G12.impl                                        44%  2.1.353      3m  on 
  ◐ docs        docs-site         turn 2 · 40s                                                                      9%  2.1.353     40s  off
  ◐ G7.review   api-server        headless run · turn 12 · 6m (⏎ watch)                                            30%  2.1.353      6m  —  
                                                                                                                                            
STALLED / QUIET (1)                                                                                                                         
  ◌ etl         data-pipeline     quiet: no transcript activity for 22m                                            88%  2.1.340↑    22m  off
                                                                                                                                            
IDLE (3) · 2 unread                                                                                                                         
  ✓ dark-mode   web-app           done: Wrote the dark-mode design; plan v2 proposed                               52%  2.1.353      9m  on 
  ✓ release     cli-tools         done: Opened MR !482 with the 2.3.0 changelog                                    18%  2.1.344↑     1h  on 
  ○ scratch     notes             idle                                                                              3%  2.1.353      2h  off
                                                                                                                                            
ENDED (2)                                                                                                                                   
                                                                                                                                            
▲ 3 sessions run an older Claude Code (2.1.353 installed): U restarts the selected one · mesh restart --outdated: all                       
◆ #14 12:31 3 sessions wait on you; the oldest is auth-fix (12m, permission).                                                         t asks
⏎ jump · Space more · s say · n next step · a autopilot · L labels · i next · / find · t aide · c settings · ? keys · q quit                
```

**100x30**: ⏎ on G14 opened it in place. The viewport keeps the cursor on screen (`↓ 4 more lines`). The hint
line shows only the keys of the opened item. The aide is working.

```text
mesh 0.1.79 · dev01 · 3 need you · 6 for you                                                ▲ Ctrl+R
    NAME        REPO              STATUS                                        CTX  CLAUDE      AGE
FOR YOU (6)                                                                ⏎ opens · decide inside  
› ◇ G14         plan v2 waits for your approval · 5 steps · by dark-mode                          9m
      "Dark mode" · owner you · plan v2 proposed 12:31 by dark-mode (web-app) · v1 was revised      
      steps: tokens → toggle → contrast → tests → docs · gate R1 after tests                        
      y approves v2 (refused if v3 came meanwhile) · v full plan · Esc close                        
      to ask for changes instead: mesh goal revise G14 "…"                                          
  ◇ G12.gate    gate R1 waits for your decision                                                  25m
  ? #7 @bob     G12.api: which branch for the hotfix?                                            31m
  → G15.ci      offered by @alice: move CI jobs to new runners                                    1h
  ◆ aide p3     proposes: say to ratelimit "rebase on main first"                                 2m
  ✗ G12.tests   failed: 3 tests failed in the auth suite                                          2h
AIDE (1)                                                                                            
  ◆ aide        aide-home         idle · 4 turns today                          27%  2.1.353      2m
NEEDS YOU (3)                                                                                       
  ● auth-fix    api-server        permission: Bash(pnpm test --filter auth)     38%  2.1.353     12m
  ● ui-polish   web-app           asks: keep the v4 fallback or drop it?        71%  2.1.347↑     4m
  ● tf-plan     infra             waiting for input · "Plan: 3 to add, 1 to…    12%  2.1.353      1m
WORKING (3)                                                                                         
  ◐ ratelimit   billing-svc       turn 7 · 3m · 2 shells running · G12.impl     44%  2.1.353      3m
  ◐ docs        docs-site         turn 2 · 40s                                   9%  2.1.353     40s
  ◐ G7.review   api-server        headless run · turn 12 · 6m (⏎ watch)         30%  2.1.353      6m
STALLED / QUIET (1)                                                                                 
  ◌ etl         data-pipeline     quiet: no transcript activity for 22m         88%  2.1.340↑    22m
IDLE (3) · 2 unread                                                                                 
  ↓ 4 more lines (j / ↓ scrolls)                                                                    
▲ 3 on an older Claude Code · U restarts the selected one                                           
◆ aide working 12s on #15 "which sessions are close to their context limit?"                  t asks
y approve v2 · v full plan · Esc close · i next · t aide · ? keys · q quit                          
```

### Option 2: Band (FOR YOU pinned on top)

The same FOR YOU rows, pinned: they don't scroll away. At most a third of the height (`… N more` past that),
and one line `─ FOR YOU · nothing waits on you ─` when empty. The cursor moves from the band into the
sessions with `j`/`↓`, with no Tab. For people who clear what waits on them first, then work.

**140x40**: cursor on a session; the aide line shows its last answer.

```text
mesh 0.1.79 · dev01 · 3 need you · 6 for you                                                                    ▲ mesh 0.1.80 is out: Ctrl+R
─ FOR YOU 6 · pinned ───────────────────────────────────────────────────────────────────────────────────────────── ⏎ opens · decide inside ─
  ◇ G14         plan v2 waits for your approval · 5 steps · by dark-mode                                                             9m     
  ◇ G12.gate    gate R1 waits for your decision                                                                                     25m     
  ? #7 @bob     G12.api: which branch for the hotfix?                                                                               31m     
  → G15.ci      offered by @alice: move CI jobs to new runners                                                                       1h     
  ◆ aide p3     proposes: say to ratelimit "rebase on main first"                                                                    2m     
  ✗ G12.tests   failed: 3 tests failed in the auth suite                                                                             2h     
─ SESSIONS 11 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    NAME        REPO              STATUS                                                                           CTX  CLAUDE      AGE  RC 
AIDE (1)                                                                                                                                    
  ◆ aide        aide-home         idle · 4 turns today                                                             27%  2.1.353      2m  —  
                                                                                                                                            
NEEDS YOU (3)                                                                                                                               
  ● auth-fix    api-server        permission: Bash(pnpm test --filter auth)                                        38%  2.1.353     12m  on 
› ● ui-polish   web-app           asks: keep the v4 fallback or drop it?                                           71%  2.1.347↑     4m  on 
  ● tf-plan     infra             waiting for input · "Plan: 3 to add, 1 to change. Apply?"                        12%  2.1.353      1m  off
                                                                                                                                            
WORKING (3)                                                                                                                                 
  ◐ ratelimit   billing-svc       turn 7 · 3m · 2 shells running · G12.impl                                        44%  2.1.353      3m  on 
  ◐ docs        docs-site         turn 2 · 40s                                                                      9%  2.1.353     40s  off
  ◐ G7.review   api-server        headless run · turn 12 · 6m (⏎ watch)                                            30%  2.1.353      6m  —  
                                                                                                                                            
STALLED / QUIET (1)                                                                                                                         
  ◌ etl         data-pipeline     quiet: no transcript activity for 22m                                            88%  2.1.340↑    22m  off
                                                                                                                                            
IDLE (3) · 2 unread                                                                                                                         
  ✓ dark-mode   web-app           done: Wrote the dark-mode design; plan v2 proposed                               52%  2.1.353      9m  on 
  ✓ release     cli-tools         done: Opened MR !482 with the 2.3.0 changelog                                    18%  2.1.344↑     1h  on 
  ○ scratch     notes             idle                                                                              3%  2.1.353      2h  off
                                                                                                                                            
ENDED (2)                                                                                                                                   
                                                                                                                                            
                                                                                                                                            
                                                                                                                                            
                                                                                                                                            
                                                                                                                                            
▲ 3 sessions run an older Claude Code (2.1.353 installed): U restarts the selected one · mesh restart --outdated: all                       
◆ #14 12:31 3 sessions wait on you; the oldest is auth-fix (12m, permission).                                                         t asks
⏎ jump · Space more · s say · n next step · a autopilot · L labels · i next · / find · t aide · c settings · ? keys · q quit                
```

**100x30**: `t` pressed: the aide line became the prompt, the hints say how to leave it.

```text
mesh 0.1.79 · dev01 · 3 need you · 6 for you                                                ▲ Ctrl+R
─ FOR YOU 6 · pinned ───────────────────────────────────────────────────── ⏎ opens · decide inside ─
  ◇ G14         plan v2 waits for your approval · 5 steps · by dark-mode                          9m
  ◇ G12.gate    gate R1 waits for your decision                                                  25m
  ? #7 @bob     G12.api: which branch for the hotfix?                                            31m
  → G15.ci      offered by @alice: move CI jobs to new runners                                    1h
  ◆ aide p3     proposes: say to ratelimit "rebase on main first"                                 2m
  ✗ G12.tests   failed: 3 tests failed in the auth suite                                          2h
─ SESSIONS 11 ──────────────────────────────────────────────────────────────────────────────────────
    NAME        REPO              STATUS                                        CTX  CLAUDE      AGE
AIDE (1)                                                                                            
  ◆ aide        aide-home         idle · 4 turns today                          27%  2.1.353      2m
NEEDS YOU (3)                                                                                       
  ● auth-fix    api-server        permission: Bash(pnpm test --filter auth)     38%  2.1.353     12m
› ● ui-polish   web-app           asks: keep the v4 fallback or drop it?        71%  2.1.347↑     4m
  ● tf-plan     infra             waiting for input · "Plan: 3 to add, 1 to…    12%  2.1.353      1m
WORKING (3)                                                                                         
  ◐ ratelimit   billing-svc       turn 7 · 3m · 2 shells running · G12.impl     44%  2.1.353      3m
  ◐ docs        docs-site         turn 2 · 40s                                   9%  2.1.353     40s
  ◐ G7.review   api-server        headless run · turn 12 · 6m (⏎ watch)         30%  2.1.353      6m
STALLED / QUIET (1)                                                                                 
  ◌ etl         data-pipeline     quiet: no transcript activity for 22m         88%  2.1.340↑    22m
IDLE (3) · 2 unread                                                                                 
  ✓ dark-mode   web-app           done: Wrote the dark-mode design; plan v2…    52%  2.1.353      9m
  ✓ release     cli-tools         done: Opened MR !482 with the 2.3.0 chang…    18%  2.1.344↑     1h
  ○ scratch     notes             idle                                           3%  2.1.353      2h
ENDED (2)                                                                                           
▲ 3 on an older Claude Code · U restarts the selected one                                           
◆ ask › which sessions are close to their context limit?▌                              ⏎ sends · Esc
typing to the aide · ⏎ sends · Esc back to the list · ↑ your last question                          
```

### Option 3: Detail (the full selected row, always shown, read-only)

The list of Option 1, plus a panel that shows everything about the selected row: what it waits for, the full
last message, step and goal steps, messages to it, context, run, Claude version, Remote Control, autopilot.
For an item, it shows the item's full text. The panel is at the right from 180 columns (with the activity
feed under it) and at the bottom under 180. It takes no keys.

**200x50**: panel at the right with the activity feed ("mine").

```text
mesh 0.1.79 · dev01 · 3 need you · 6 for you                                                                                                                                ▲ mesh 0.1.80 is out: Ctrl+R
────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┬─ auth-fix ──────────────────────────────────── api-server · ~/src/api-server ─
    NAME        REPO              STATUS                                                       CTX  CLAUDE      AGE  RC │  NEEDS YOU 12m  permission for Bash(pnpm test --filter auth)                  
FOR YOU (6)                                                                                    ⏎ opens · decide inside  │  LAST           "I added the middleware and want to run the auth tests        
  ◇ G14         plan v2 waits for your approval · 5 steps · by dark-mode                                         9m     │                 before I commit. If they pass I will open the MR."            
  ◇ G12.gate    gate R1 waits for your decision                                                                 25m     │  STEP           G12.api "Token checks on every route" · round 1 · held 2h     
  ? #7 @bob     G12.api: which branch for the hotfix?                                                           31m     │  GOAL           G12 Rate limiting for the public API · 4/7                    
  → G15.ci      offered by @alice: move CI jobs to new runners                                                   1h     │                 design ✓  impl ✓  api ●  tests ✗  gate ◇  docs ·              
  ◆ aide p3     proposes: say to ratelimit "rebase on main first"                                                2m     │  MESSAGES       ✉ waits 12:12 @bob "use the staging creds"                    
  ✗ G12.tests   failed: 3 tests failed in the auth suite                                                         2h     │                 ✓ 11:02 you "continue with the tests" (paste)                 
                                                                                                                        │  CONTEXT        76k of 200k · 38%                                             
AIDE (1)                                                                                                                │  RUN            opus-4-7 · effort high · mode default · 14 turns · up 2h10m   
  ◆ aide        aide-home         idle · 4 turns today                                         27%  2.1.353      2m  —  │  CLAUDE         2.1.353 (latest) · Remote Control on · autopilot nudge, 0 sent
                                                                                                                        │  KEYS           ⏎ jump · s say · a autopilot · L labels · n next step         
NEEDS YOU (3)                                                                                                           │                                                                               
› ● auth-fix    api-server        permission: Bash(pnpm test --filter auth)                    38%  2.1.353     12m  on │─ ACTIVITY · mine · every 30 s ────────────────────────────────────────────────
  ● ui-polish   web-app           asks: keep the v4 fallback or drop it?                       71%  2.1.347↑     4m  on │  12:41 ✓ ratelimit finished turn 6 · "Token bucket in place; tests next"      
  ● tf-plan     infra             waiting for input · "Plan: 3 to add, 1 to change. Apply?"    12%  2.1.353      1m  off│  12:40 ✓ G12.impl round 1 done (ratelimit)                                    
                                                                                                                        │  12:33 ✓ G9 Weekly audit done · 2 new findings                                
WORKING (3)                                                                                                             │  12:31 ◇ G14 plan v2 proposed by dark-mode                                    
  ◐ ratelimit   billing-svc       turn 7 · 3m · 2 shells running · G12.impl                    44%  2.1.353      3m  on │  12:20 → @alice offered G15.ci to this machine                                
  ◐ docs        docs-site         turn 2 · 40s                                                  9%  2.1.353     40s  off│  12:05 ✓ release finished turn 9 · "Opened MR !482"                           
  ◐ G7.review   api-server        headless run · turn 12 · 6m (⏎ watch)                        30%  2.1.353      6m  —  │  11:58 ✗ G12.tests failed: 3 tests failed in the auth suite                   
                                                                                                                        │  11:40 ◆ aide proposed p3                                                     
STALLED / QUIET (1)                                                                                                     │                                                                               
  ◌ etl         data-pipeline     quiet: no transcript activity for 22m                        88%  2.1.340↑    22m  off│  read-only: it follows the cursor and takes no keys                           
                                                                                                                        │                                                                               
IDLE (3) · 2 unread                                                                                                     │                                                                               
  ✓ dark-mode   web-app           done: Wrote the dark-mode design; plan v2 proposed           52%  2.1.353      9m  on │                                                                               
  ✓ release     cli-tools         done: Opened MR !482 with the 2.3.0 changelog                18%  2.1.344↑     1h  on │                                                                               
  ○ scratch     notes             idle                                                          3%  2.1.353      2h  off│                                                                               
                                                                                                                        │                                                                               
ENDED (2)                                                                                                               │                                                                               
                                                                                                                        │                                                                               
                                                                                                                        │                                                                               
                                                                                                                        │                                                                               
                                                                                                                        │                                                                               
                                                                                                                        │                                                                               
                                                                                                                        │                                                                               
                                                                                                                        │                                                                               
                                                                                                                        │                                                                               
                                                                                                                        │                                                                               
                                                                                                                        │                                                                               
                                                                                                                        │                                                                               
                                                                                                                        │                                                                               
                                                                                                                        │                                                                               
────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┴───────────────────────────────────────────────────────────────────────────────
▲ 3 sessions run an older Claude Code (2.1.353 installed): U restarts the selected one · mesh restart --outdated: all                                                                                   
◆ #14 12:31 3 sessions wait on you; the oldest is auth-fix (12m, permission).                                                                                                                     t asks
⏎ jump · Space more · s say · n next step · a autopilot · L labels · i next · / find · t aide · c settings · ? keys · q quit                                                                            
```

**140x40**: panel at the bottom (one line of activity).

```text
mesh 0.1.79 · dev01 · 3 need you · 6 for you                                                                    ▲ mesh 0.1.80 is out: Ctrl+R
    NAME        REPO              STATUS                                                                           CTX  CLAUDE      AGE  RC 
FOR YOU (6)                                                                                                        ⏎ opens · decide inside  
  ◇ G14         plan v2 waits for your approval · 5 steps · by dark-mode                                                             9m     
  ◇ G12.gate    gate R1 waits for your decision                                                                                     25m     
  ? #7 @bob     G12.api: which branch for the hotfix?                                                                               31m     
  → G15.ci      offered by @alice: move CI jobs to new runners                                                                       1h     
  ◆ aide p3     proposes: say to ratelimit "rebase on main first"                                                                    2m     
  ✗ G12.tests   failed: 3 tests failed in the auth suite                                                                             2h     
AIDE (1)                                                                                                                                    
  ◆ aide        aide-home         idle · 4 turns today                                                             27%  2.1.353      2m  —  
NEEDS YOU (3)                                                                                                                               
› ● auth-fix    api-server        permission: Bash(pnpm test --filter auth)                                        38%  2.1.353     12m  on 
  ● ui-polish   web-app           asks: keep the v4 fallback or drop it?                                           71%  2.1.347↑     4m  on 
  ● tf-plan     infra             waiting for input · "Plan: 3 to add, 1 to change. Apply?"                        12%  2.1.353      1m  off
WORKING (3)                                                                                                                                 
  ◐ ratelimit   billing-svc       turn 7 · 3m · 2 shells running · G12.impl                                        44%  2.1.353      3m  on 
  ◐ docs        docs-site         turn 2 · 40s                                                                      9%  2.1.353     40s  off
  ◐ G7.review   api-server        headless run · turn 12 · 6m (⏎ watch)                                            30%  2.1.353      6m  —  
STALLED / QUIET (1)                                                                                                                         
  ◌ etl         data-pipeline     quiet: no transcript activity for 22m                                            88%  2.1.340↑    22m  off
IDLE (3) · 2 unread                                                                                                                         
  ✓ dark-mode   web-app           done: Wrote the dark-mode design; plan v2 proposed                               52%  2.1.353      9m  on 
  ✓ release     cli-tools         done: Opened MR !482 with the 2.3.0 changelog                                    18%  2.1.344↑     1h  on 
  ○ scratch     notes             idle                                                                              3%  2.1.353      2h  off
ENDED (2)                                                                                                                                   
                                                                                                                                            
                                                                                                                                            
─ auth-fix · api-server · ~/src/api-server ───────────────────────────────────────────────────────────────── read-only, follows the cursor ─
  NEEDS YOU 12m  permission for Bash(pnpm test --filter auth)                                                                               
  LAST           "I added the middleware and want to run the auth tests before I commit. If they pass I will open the MR."                  
  STEP           G12.api "Token checks on every route" · round 1 · held 2h                                                                  
  GOAL           G12 Rate limiting for the public API 4/7 · design ✓  impl ✓  api ●  tests ✗  gate ◇  docs ·                                
  MESSAGES       ✉ waits 12:12 @bob "use the staging creds" · ✓ 11:02 you "continue with the tests" (paste)                                 
  RUN            opus-4-7 · effort high · mode default · 14 turns · up 2h10m · context 76k of 200k (38%)                                    
  CLAUDE         2.1.353 (latest) · Remote Control on · autopilot nudge, 0 sent                                                             
  ACTIVITY       12:41 ✓ ratelimit finished turn 6 · 12:40 ✓ G12.impl done · 12:33 ✓ G9 Weekly audit done                                   
▲ 3 sessions run an older Claude Code (2.1.353 installed): U restarts the selected one · mesh restart --outdated: all                       
◆ aide idle                                                                                                                 t asks · T turns
⏎ jump · Space more · s say · n next step · a autopilot · L labels · i next · / find · t aide · c settings · ? keys · q quit                
```

**100x30**: cursor on the question `#7`: the panel shows its full text and how to answer.

```text
mesh 0.1.79 · dev01 · 3 need you · 6 for you                                                ▲ Ctrl+R
    NAME        REPO              STATUS                                        CTX  CLAUDE      AGE
FOR YOU (6)                                                                ⏎ opens · decide inside  
  ◇ G14         plan v2 waits for your approval · 5 steps · by dark-mode                          9m
  ◇ G12.gate    gate R1 waits for your decision                                                  25m
› ? #7 @bob     G12.api: which branch for the hotfix?                                            31m
  → G15.ci      offered by @alice: move CI jobs to new runners                                    1h
  ◆ aide p3     proposes: say to ratelimit "rebase on main first"                                 2m
  ✗ G12.tests   failed: 3 tests failed in the auth suite                                          2h
AIDE (1)                                                                                            
  ◆ aide        aide-home         idle · 4 turns today                          27%  2.1.353      2m
NEEDS YOU (3)                                                                                       
  ● auth-fix    api-server        permission: Bash(pnpm test --filter auth)     38%  2.1.353     12m
  ● ui-polish   web-app           asks: keep the v4 fallback or drop it?        71%  2.1.347↑     4m
  ● tf-plan     infra             waiting for input · "Plan: 3 to add, 1 to…    12%  2.1.353      1m
WORKING (3)                                                                                         
  ◐ ratelimit   billing-svc       turn 7 · 3m · 2 shells running · G12.impl     44%  2.1.353      3m
  ◐ docs        docs-site         turn 2 · 40s                                   9%  2.1.353     40s
  ◐ G7.review   api-server        headless run · turn 12 · 6m (⏎ watch)         30%  2.1.353      6m
STALLED / QUIET (1)                                                                                 
  ◌ etl         data-pipeline     quiet: no transcript activity for 22m         88%  2.1.340↑    22m
  ↓ 5 more lines (j / ↓ scrolls)                                                                    
─ #7 question from @bob · G12.api ───────────────────────────────────────────────────── 31m · open ─
  "Which branch should the hotfix for the token check go on: main or release/2.3?                   
   The release branch still has the old middleware."                                                
  asked by auth-fix (api-server) while it held G12.api · nobody answered yet                        
  ⏎ opens it, then s answers (sent to the hub as you)                                               
▲ 3 on an older Claude Code · U restarts the selected one                                           
◆ #14 12:31 3 sessions wait on you; the oldest is auth-fix (12m, permission).                 t asks
⏎ open · i next · z snooze 1h · / find · t aide · ? keys · q quit                                   
```

### The `?` overlay (every option, 100x30)

```text
mesh 0.1.79 · dev01 · KEYS                                                           ? or Esc closes
                                                                                                    
MOVE        ↑↓ j k move · i next thing that waits on you · / find (name, repo, step, label)         
            Space more about the row · Esc closes what is open                                      
                                                                                                    
SESSION     ⏎ jump (headless: watch) · s say · a autopilot off·nudge·chain · L labels               
            n take the next ready step · U restart on the installed Claude · x kill (Ctrl+Z only)   
            z mark read (✓ rows; on the IDLE line: all of them)                                     
                                                                                                    
FOR YOU     ⏎ opens the item; inside it: y does what it says (approve v2, pass, accept, resume,     
            confirm, keep) · d declines or rejects · s answers · v shows the full text              
            z snooze 1h (closed item)                                                               
                                                                                                    
AIDE        t ask (the aide line becomes the prompt) · T the aide's turns and notes                 
                                                                                                    
PANELS      g goals · p pulses · m machines · o first offer in FOR YOU · N new session              
                                                                                                    
OTHER       c settings (columns, ctx, layout, aide, bell) · w next layout · r refresh               
            Ctrl+R upgrade or reload (when ▲ offers it) · l log in (when asked) · q quit            
                                                                                                    
Gate reject, plan revise, step park: the opened item shows the mesh command to run.                 
                                                                                                    
                                                                                                    
                                                                                                    
                                                                                                    
                                                                                                    
                                                                                                    
                                                                                                    
                                                                                                    
                                                                                                    
```

---

## 3. The key map (one for every option)

"Today" marks a change from 0.1.78.

| Key | On a session row | On a FOR YOU row (closed) | Inside an opened item | Anywhere | Today |
|---|---|---|---|---|---|
| `↑` `↓` `j` `k` | move | move | move (closes it) | | `j`/`k` were in no hint |
| `i` | | | | cursor to the next thing that waits on you: a needs-you session, then FOR YOU, then unread `✓` | new |
| `⏎` | jump to its pane (headless run: watch; aide row: the aide's window) | open it in place (Detail: mark it open) | close | | same for sessions; opening an item is new |
| `Space` | more about the row, in place (List, Band) | same as ⏎ | close | | new |
| `Esc` | | | close | close the find, the prompt, `?` | |
| `y` | | | do what the item offers: approve plan vN, pass gate, accept offer, resume step, confirm proposal (after the last page), keep instruction | | new |
| `d` | | | decline offer, reject proposal or instruction; on a gate it shows `mesh step reject G12.gate --reopen …` | | `d` declined in `o` |
| `s` | say to it | | answer the question (prompt; sent to the hub as you) | | same for sessions |
| `v` | | | the full text in a pager (plan: `mesh show` text; a long proposal) | | new |
| `z` | mark a `✓` row read (`Z`: all of them) | snooze 1 h (this TUI only) | | | new |
| `n` | take the next ready step | | | | same |
| `a` `L` `U` `x` | autopilot, labels, restart on the installed Claude, kill a Ctrl+Z session | | | | same |
| `t` | | | | the aide line becomes the prompt; ⏎ sends, Esc returns | `t` opened a footer prompt |
| `T` | | | | the aide panel (turns, notes) | same |
| `/` | | | | find: filters rows by name, repo, step, label; Esc clears | new |
| `g` `p` `m` `N` | | | | goals, pulses, machines panels; new session | same |
| `o` | | | | cursor to the first offer in FOR YOU | was a panel |
| `c` | | | | settings panel: Columns, CTX, Layout, Aide, Bell | was columns only |
| `w` | | | | next layout (list → band → detail), for this run; `c` saves | new |
| `r` `q` `?` | | | | refresh, quit, every key | `?` is new |
| `Ctrl+R` `l` | | | | upgrade or reload, log in (only when a notice offers them) | same |

Removed from v1: `Tab`, `1-9`, `R`, `v density`, `#7` routing, `V`.

---

## 4. Settings

In `~/.config/mesh/tui.json` (today it holds only `columns`; `saveColumns` keeps the other keys). All five are
in the `c` panel.

| Key | Values | Default | Live key |
|---|---|---|---|
| `layout` | `auto` \| `list` \| `band` \| `detail` | `auto` (detail at ≥ 180 columns, else list) | `w` cycles for this run |
| `columns` | column keys (exists) | `name,repo,status,ctx,claude,age` (`feat/rc-column`) | `c` |
| `ctx` | `percent` \| `tokens` | `percent` | `c` |
| `aide` | `line` \| `off` | `line` | `c` (`T` works either way) |
| `bell` | `off` \| `needs-you` \| `for-you` | `off` | `c` |

In the file only, not in the panel: `ctxWindow` (`{"<model>": 1000000}`), for a session whose window the
200k/1M rule gets wrong. Mirrors: `mesh --layout <name>` and `MESH_TUI_LAYOUT`, like `--columns`.
`MESH_TUI_ASCII=1` swaps the icons for fonts without `◐ ◌ ◇`. Fixed, not settings: the confirm inside an
opened item, the band cap (a third of the height), the 180-column threshold, the 30-minute aide answer line,
the 1-hour snooze.

CTX rule: window = 200k, or 1M once the session's `ctxTokens` has gone past 200k, or `ctxWindow`. Known
gap: a 1M session under 200k shows a false yellow. Claude Code's `~/.claude/sessions/<pid>.json` has no model
or window field (checked), so I found no better source.

---

## 5. Build order

Each step ships on its own and is useful alone. Steps 0-4b change nothing on the hub. RC and CLAUDE in the
default columns are done (`feat/rc-column`).

| # | Ship | What it gives | Size | Hub change |
|---|---|---|---|---|
| 0 | Cursor-following viewport (`↑/↓ N more`), `?` overlay, a hint line that never drops `?` and `q`, `/` find | fixes rows you can't reach at ~20 sessions; every key findable | S | no |
| 1 | CTX % with colour, `ctx` and `ctxWindow` settings | the original "context in %" ask | S | no |
| 2 | `mesh jump --next` + a tmux key in the `mesh` session; `i` in the list | go through 5 waiting sessions pane to pane | S | no |
| 3 | Unread `✓` (from `lastStopAt` + a seen file), `z`/`Z`, `bell` | what finished while you were away; tmux flags the window | S | no |
| 4 | FOR YOU rows, **read-only**, from `/local/read/attention?format=json` + offers + aide proposals + failed deliveries; ⏎ shows the full text and the exact `mesh …` command | every hidden hub item becomes visible, at no risk | S-M | no |
| 4b | Decide in FOR YOU what the daemon can already do: accept/decline an offer, confirm/reject an aide proposal (paged), keep/reject an instruction; `o` becomes an alias | the decisions that exist today, in one place | S | no |
| 5 | One-line aide (`t` edits in place; answer, working or idle) | aide always on screen at a cost of 1 line | S | no |
| 6 | **Hub decisions**: `POST /local/act` (approve plan with version, pass gate, resume step, answer question) with a stale check; the hub adds `planVersion` and `key` to the personal attention form | the CLI-only decisions, from the list | M | **yes: hub deploy first** |
| 7 | `layout: band` | pinned FOR YOU | S | no |
| 8 | `layout: detail` + `auto` + the daemon read view `activity` (from `/v1/live`, mine, 30 s) | the full row on wide and narrow screens | M | no (daemon only) |
| later | `@name` in the aide line (exact match, preview); a bulk restart as an upkeep item; a gate-reject step picker | only if asked | S each | no |

Steps 0-5 can go out in one or two releases. Step 6 is the only risky one, so it ships alone and goes to
review on its own.

---

## 6. Open questions for the user

1. **Plan approval from the TUI**, or only gates, resume, answers and offers (and plans stay with `mesh show` +
   `mesh goal approve`)?
2. **Default layout**: `auto` (Detail on wide screens, List below), or List everywhere until you choose?
3. **Activity scope**: only your goals and machine ("mine", proposed), or the team?
4. **Remote Control on the aide** (voice from the phone app): keep it off, as RL-57 REQ-RC-5 decided?
5. **Which tmux key for `mesh jump --next`** (not `prefix + n`, tmux's next-window)? For example `prefix + J`.
