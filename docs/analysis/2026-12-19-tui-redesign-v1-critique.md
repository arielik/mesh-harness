# Critique of the mesh TUI redesign v1

Reviewer: critic pass. Read against `2026-12-19-tui-redesign-v1.md` and the code on branch `feat/rc-column`
(`src/cli/tui/tui.ts`, `render.ts`, `columns.ts`, `src/cli/client.ts`, `src/protocol/session.ts`,
`src/protocol/hub.ts`, `src/hub/service.ts`, `src/cli/hub-commands.ts`, `src/daemon/daemon.ts`).
Nothing in the repo was changed.

## 0. Verdict in one paragraph

The inventory (section 1) is the best part of v1: accurate, and it proves the real problem is *reach*, not
*layout*. The four layouts then answer a reach problem with screen real estate. Three of the four add a second
cursor and a pane-focus model (Tab), show the same "needs you" session up to four times on one screen
(row, inbox item, activity line, drawer), and grow a 16-knob settings file. The minimal answer is one list
with one cursor: put the hub items that wait on you *into the session list* as a top group, make `⏎` open
any row in place, and keep every decision behind a detail view. That gets ~80 % of the value of A/B/C at the
cost of D, with no focus model. Wide layouts then become an optional side panel, not a different program.

Mockup check: every mockup was measured with a code-point width; all 14 are exactly their stated width and
line count. The mockups are honest about size; the issues are in what they put on screen.

---

## 1. Ranked issues

### MUST-FIX

**M1. Two cursors and a pane-focus model break "one key, one meaning".**
A 200x50 shows `› ● auth-fix` in SESSIONS *and* `›1 ● auth-fix` in INBOX at the same time; nothing says
which one `y`, `n` or `s` will hit. Tab-focus is the single biggest source of wrong-key accidents in TUIs,
and here the keys are hub decisions.
*Fix:* one cursor over one list (see R1). If a side panel exists (wide only), it is read-only and follows the
cursor; it never takes keys. Drop `Tab` from the design.

**M2. `n` means "take the next ready step" on a session and "reject / decline" on an inbox item.**
Today `n` on a session row calls `client.next(s.sid)` at once, no confirm (`tui.ts` ~1593): it claims work
on the hub. v1 reuses `n` as reject/decline in the inbox. With pane focus (M1), a stray `n` either claims a
step or starts a rejection. `v` has the same split (help overlay: `v density` everywhere, and `v view the plan`
on an inbox item). `i` means "next for you" (overlay), "opens the panel" (D) and "all" (B 100x30).
*Fix:* no `y`/`n` on list rows at all. Decisions live only inside an opened item (⏎), where `y`/`n` are
the only live keys and `n` cannot reach `client.next`. Drop `v density` (see M7). Give `i` one meaning:
"move the cursor to the next item that waits on me".

**M3. One-key decisions do not match what the hub needs.**
- Gate reject needs the steps to reopen: `mesh step reject <step> --reopen a,b` refuses without them
  (`hub-commands.ts` ~596). "n reject" on a gate cannot be one key; it needs a step picker or stays CLI-only.
- Plan approve takes a version (`approvePlan(actor, goalId, version?)`, `service.ts` ~3844); without it the hub
  approves the *latest pending* plan. The personal attention item (`hub.ts` ~1038) has no `planVersion` and no
  stable `key` (only the team form has them). Poll at 10-15 s + "1-9 then y" = you can approve v3 while
  reading v2.
- Number keys `1-9` renumber when an item resolves between your look and your keypress.
*Fix:* (a) send the plan version from the item, and add `planVersion` + `key` to the personal attention form
(small hub change; needs a hub deploy, so plan it into the hub release, not the TUI one); (b) the confirm
re-reads the item and refuses if it changed or vanished; (c) drop `1-9` (the cursor plus `i` is enough);
(d) gate reject: v1 of the feature shows the exact `mesh step reject … --reopen` line instead of acting;
a reopen picker comes later if people ask.

**M4. "y then y" is not a confirm.**
Today every confirm is *a different key* followed by `y` (`U`→y, `x`→y, `Ctrl+R`→y). v1 makes `y` open
the confirm *and* commit it, so `yy` becomes reflex within a day.
*Fix:* opening a decision is `⏎` (shows the full text, the RL-46 "read to the end" rule still applies),
committing is `y`. Same shape as `U`/`x` today.

**M5. The main list cannot scroll today; more chrome makes rows unreachable.**
`render()` cuts the body with "…" when it is taller than the room (`render.ts`, `body = lines.slice(0, room-1)`);
there is no viewport that follows the cursor. Today at 30 lines that bites at ~20 sessions; Option A at 100x30
leaves 18 lines for sessions, D with one expanded row ~16. The selected row can be off-screen.
*Fix:* a cursor-following viewport with "↑ 4 more / ↓ 6 more" lines is step 0 of any option.

**M6. The inbox duplicates the session list.**
"Needs you" sessions are already the first session group. In A they appear as a row, inbox item 1, an
activity line ("auth-fix needs permission") and the drawer. The mockups even disagree with themselves: D says
"9 wait on you: 2 sessions" while the header says "3 need you" (tf-plan is missing from the inbox), and
"inbox 9" lists 10 entries (the ▲ line is unnumbered).
*Fix:* sessions never enter the inbox. The inbox is only what is *not* a session row: plan approvals, gates,
hub questions, offers, failed/parked/paused steps, aide proposals and pending instructions, undelivered
messages. Count it once in the header ("5 for you").

**M7. Too many knobs (16 rows in section 5).**
Breakpoints, sidebar side and width, drawer modes, inbox kind order, snooze length, `panes.messages`, density,
icons, activity scope... Each one doubles snapshot-test cases, and none of them was asked for.
*Fix:* keep five, all in the `c` panel, all in `tui.json`:
1. `columns` (exists), 2. `ctx`: `percent` | `tokens`, 3. `layout`: `list` | `band` | `side` (+ `auto`),
4. `aide`: `line` | `off`, 5. `bell`: `off` | `needs-you` | `for-you`.
`icons: ascii` only as an env fallback (`MESH_TUI_ASCII=1`), not a setting. Everything else is a fixed
decision.

### SHOULD-FIX

**S1. The aide strip costs 2-3 lines for one line of value.**
The always-on part shows the last answer and a hint "aide › t to type · @name … · T opens the aide". It is
not an input until `t` is pressed, so it cannot be "always listening" anyway: a live text field would eat
every list key (`j`, `s`, `n`...). That is correct, and it means the second line is just a hint.
*Fix:* one line: `◆ #14 <last answer, cut>   t asks`; `t` turns that same line into the prompt (no extra
line), Esc returns. `T` keeps today's full panel. Show the answer line only for a while after an answer
(say 30 min) or while the aide is working; otherwise the line shows proposals waiting, or nothing.

**S2. Cut `#7 text` routing; make `@name` later.**
`#` routing means an ordinary aide question that starts with "#1 priority…" is sent to the hub as an answer,
under the user's name, to whoever asked question 1. Answers belong to the opened question item (`⏎` then `s`).
`@name` duplicates `s` on a row; keep it as a nice-to-have only with an exact-name match (no prefix match)
and the preview line v1 already draws.

**S3. Voice: the claim is backed, but by binary strings only.**
Checked: the 2.1.353 binary carries `voice-call.node`, `audio-capture.node`, "/voice call", "Voice calls need
the ALSA sound library…", dictation strings. So a voice mode exists; how it starts and whether it works in
the aide (slash commands off) is unverified. v1 says this honestly. Mesh-side voice work = zero: ⏎ on the
aide row already jumps to its pane (RL-55 REQ-FU-8), where Claude Code's own dictation would run. *Fix:*
drop `V` from the design until a 30-minute spike shows the keystroke; record "Remote Control on the aide"
(phone voice) as an owner decision, not a design item.

**S4. RC detection is not "unknown".**
Claude Code writes `bridgeSessionId` into `~/.claude/sessions/<pid>.json` when Remote Control is connected,
including `/rc` typed later; the `feat/rc-column` branch already reads it (`Session.remoteControl`). Update
section 2 and the cost table (RC is S, already in flight).

**S5. CTX % needs a defined window, and colour, not a bar.**
The transcript model string does not say "1M". *Fix:* window = 200k unless `ctxTokens > 200k` was ever seen
for the session (then 1M), `tui.json ctxWindow` overrides; show `38%`, yellow ≥ 70 %, red ≥ 85 %. No bars in
list rows. Keep the aide's own `41k/150k` (its limit is mesh's `maxContext`, not the model window).

**S6. Unread `✓` from data that exists, not from TUI snapshot diffs.**
`Session.lastStopAt` exists. Unread = `lastStopAt > seen[sid]`. Seen = you jumped to it from mesh, *or* a
prompt was submitted after the stop (the user was there in the pane; the session's `lastEventAt`/state tell
it). No daemon ring buffer and no "lost while the TUI was closed" problem. Store `seen` in the state dir.

**S7. A at 140 columns is cramped; the sidebar threshold is wrong.**
At 140x40 the sidebar is 50 columns: inbox text cut to ~28 chars ("permission: Bash(pnpm …"), goal titles to
20, session STATUS to 38. Neither pane is readable. *Fix:* side layouts only from ≥ 180 columns; 100-179 is
the list (with an optional pinned band).

**S8. MESSAGES pane and ACTIVITY repeat each other.**
In A 200x50 the 12:36 and 12:12 message lines appear in both. *Fix:* no MESSAGES pane; messages to a session
show in its Space detail; failed deliveries are FOR YOU items.

**S9. The activity feed is team-wide and heavy.**
`/v1/live` does carry `activity` (`service.ts` ~4873, 40 recent events), but it also returns people, goals and
attention; there is no `/local/read/activity` view yet. *Fix:* add a thin read view, poll it only while it is on
screen, every 30 s; default scope "me" (my goals, my machine). Keep it off the default 100-column screen; show
one ticker line at most.

**S10. Hub actions from the TUI: go through the daemon.**
Of the two options in the cost table, pick the daemon route (`POST /local/act`, allowlist: approve plan with
version, approve gate, resume step, answer question, accept/decline offer) with a `surface: "tui"` field like
`proposalDecide` has. One offline error path, one audit trail, the TUI never holds a hub token.

**S11. Offers change muscle memory.**
Today in `o`: `⏎` accepts at once and `d` declines. v1: `⏎` opens, `y` accepts, `n` declines. *Fix:* when
offers move into FOR YOU, retire `o` (keep it as an alias that moves the cursor to the first offer) and say so
in the release note, so there are not two behaviours at once.

### NICE

**N1. Keyboard flow through 5 waiting sessions (biggest productivity gain, smallest code).**
Today: ⏎ jumps into a pane, you answer, then prefix+m back to the list, find the next one. *Add:*
`mesh jump --next` (oldest needs-you session, then unread completions) and bind it in the mesh tmux session
(e.g. prefix+n, next to the RL-56 prefix+m binding). You go pane to pane without passing through the list.
In the list, `i` does the same for the cursor.

**N2. Bulk.** `U` on the ▲ notice line = `mesh restart --outdated` (exists in the CLI) after one confirm
listing the sessions; `z` snooze on FOR YOU items; "mark all read" on the IDLE group line (Space).

**N3. Notifications.** `bell` is the one notification knob that matters: tmux flags the mesh window, so
you see it from any other window. Desktop notifications are out of scope (the daemon could later, via
`notify-send`, but not in this pass).

**N4. Find.** `/` is listed but unspecified. Define: filters rows by name, repo, step, label; Esc clears;
the header shows "filter: auth". Cheap, useful above ~15 sessions.

**N5. Completion history.** The IDLE `✓` rows plus the activity view cover "what finished"; a full history is
`mesh changes` / `mesh runs` in the CLI. Do not build a history pane.

**N6. Help overlay.** Keep `?` exactly as drawn in v1 (it is good), minus `1-9`, `Tab`, `v density`, `#7`.

---

## 2. Per-option verdict

| Option | Verdict | Why |
|---|---|---|
| A Cockpit | **Drop as drawn; keep its drawer idea** | Four regions + drawer + two cursors; at 140 nothing is readable (S7); the sidebar duplicates the list (M6). Its useful part, the selected-row detail, moves to Space (in-list) and to the wide side panel. |
| B Triage | **Merge** into the list as a *pinned* FOR YOU group (setting `layout: band`) | The "clear the band, then work" flow is right, and vertical stacking degrades best. But it does not need a second pane: the same FOR YOU rows, pinned at the top instead of scrolling. Same code, same cursor. |
| C Focus | **Merge** into a wide-only read-only side panel (`layout: side`, ≥ 180 columns) | Best detail per item, wasted space when scanning, narrow list. As a panel that follows the one cursor, it is good on a wide monitor and free to turn off. Its 100x30 form is just Space. |
| D Classic+ | **Keep as the base**, with FOR YOU rows in the list instead of a full-screen `i` panel | Cheapest and least surprising. Its weak point (items wait until you press `i`, and the `i` panel hides the sessions) goes away when the items are rows. |

## 3. Recommended final set for the user (all share one item model, one cursor, one key map)

**Option 1 — "List" (default under 180 columns).** Today's screen, plus a FOR YOU group at the top of the same
list, `⏎` opens any row in place (Space for session detail), CTX %, RC `⇄`, unread `✓`, one aide line, one hint
line + `?`. Mock at 100x30 (measured: 100 wide, 30 lines):

```text
mesh 0.1.79 · dev01 · 3 need you · 5 for you · ▲ 0.1.80 Ctrl+R                                      
                                                                                                    
    NAME          STATUS                                                             CTX   AGE  RC  
FOR YOU (5)                                                             ⏎ opens it · decide inside  
  ◇ G14           plan v2 waits for your approval · 5 steps · by dark-mode                    9m    
  ◇ G12.gate      gate R1 waits for your decision                                            25m    
  ? #7 @bob       G12.api: which branch for the hotfix?                                      31m    
  → G15.ci        offered by @alice: move CI jobs to new runners                              1h    
  ✗ G12.tests     failed: 3 tests failed in the auth suite                                    2h    
AIDE (1)                                                                                            
  ◆ aide          idle · 2 proposals (⏎)                                               21%    2m    
NEEDS YOU (3)                                                                                       
› ● auth-fix      permission: Bash(pnpm test --filter auth)                            38%   12m  ⇄ 
  ● ui-polish     asks: keep the v4 fallback or drop it?                               61%    4m  ⇄ 
  ● tf-plan       waiting for input · "Plan: 3 to add, 1 to change. Apply?"            12%    1m  ⇄ 
WORKING (3)                                                                                         
  ◐ ratelimit     turn 7 · 3m · 2 shells running                                       44%    3m  ⇄ 
  ◐ docs          turn 2 · 40s                                                          9%   40s    
  ◐ G7.review     headless run · turn 12 · 6m (⏎ watch)                                30%    6m    
STALLED / QUIET (1)                                                                                 
  ◌ etl           quiet: no transcript activity for 22m                                77%   22m    
IDLE (3) · 2 unread                                                                                 
  ✓ dark-mode     done: Wrote the dark-mode design; plan v2 proposed                   52%    9m  ⇄ 
  ✓ release       done: Opened MR !482 with the 2.3.0 changelog                        18%    1h  ⇄ 
  ○ scratch       idle                                                                  3%    2h    
ENDED (2)                                                                                           
                                                                                                    
▲ 3 sessions on an older Claude Code · U on a row restarts it · mesh restart --outdated for all     
◆ #14 3 sessions wait on you; the oldest is auth-fix (12m, permission).                  t asks     
⏎ jump · Space more · s say · n next step · a autopilot · / find · t aide · ? every key · q quit    
```

`⏎` on a FOR YOU row opens it in place; decisions only there (M2, M4):

```text
FOR YOU (5)                                                             ⏎ opens it · decide inside  
› ◇ G14           plan v2 waits for your approval · 5 steps · by dark-mode                    9m    
      "Dark mode" · owner you · plan v2 proposed 12:31 by dark-mode (web-app) · 2 comments          
      steps: tokens → toggle → contrast → tests → docs (gate R1 after tests)                        
      y approve v2 (asks again) · v full plan (mesh show G14) · c comment · Space close             
  ◇ G12.gate      gate R1 waits for your decision                                            25m    
```

**Option 2 — "Band".** Same as 1, but FOR YOU is pinned (does not scroll away), capped at 1/3 of the height,
one line when empty ("nothing waits on you"). For people who work inbox-first. A setting, not new code.

**Option 3 — "Side" (≥ 180 columns, `auto` picks it).** Option 1 on the left, a read-only right panel that
shows the selected row in full (C's detail: last message, step + goal steps, messages, context, run, Claude,
RC, autopilot) and, below it, the activity ticker. No second cursor. Under 180 it falls back to 1 or 2.

Each is configurable in `c` → Layout; five settings total (M7).

## 4. Build order: small releases, each useful alone

| # | Ship | Size | Useful alone because |
|---|---|---|---|
| 0 | Cursor-following viewport + `?` overlay + hints that never drop `?`/`q` | S | fixes a real bug (M5); makes every key findable |
| 1 | CTX %, RC `⇄`, Claude `↑` marks (in flight on `feat/rc-column`) | S | the user's original ask |
| 2 | `mesh jump --next` + tmux binding; `i` in the list | S | the 5-waiting-sessions loop (N1) |
| 3 | Unread `✓` from `lastStopAt` + seen file; `bell` | S | "what finished while I was away" |
| 4 | FOR YOU rows, **read-only**: ⏎ shows the full text and the exact `mesh …` command | S-M | every hidden hub item becomes visible, zero risk |
| 5 | Decisions from the TUI via `POST /local/act` (plan with version, gate approve, resume, answer, offer); hub adds `planVersion`/`key` to the personal attention form | M | the risky step, isolated and reviewable; needs a hub deploy |
| 6 | One-line aide strip (`t` edits in place) | S | aide always visible, 1 line |
| 7 | `layout: band` | S | pin only |
| 8 | Activity read view + `layout: side` | M | wide monitors |

v1's order put the inbox model, hub decisions and the aide line all into release 1 ("D + foundation"). That
bundles the riskiest change (hub decisions) with the safest ones. Split as above: steps 0-4 change nothing on
the hub and can ship in one or two releases.

## 5. Open questions for the owner

1. Should plan approval ever be possible from the TUI, or only gates/resume/answers/offers (plans read better
   in `mesh show`)?
2. Remote Control on the aide (phone voice) — still off on purpose (RL-57 REQ-RC-5)?
3. Activity scope default: "me" or "team"?
