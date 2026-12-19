# Critique: mesh TUI performance and tech stack

2026-12-19. A review of `2026-12-19-tui-performance-stack.md` (called "the analysis" below), read with
`2026-12-19-tui-redesign-v2.md`. No code was changed. Measurements were taken on the same machine as the analysis
(Linux, Node 24.22.2, tmux 3.4, 14 live sessions), with read-only GETs, `/proc` reads and throwaway processes
and tmux servers (`tmux -L <private socket> -f /dev/null`). Web facts were read on 2026-12-19; secondary sources
are marked as such.

## Verdict

**Agree with changes.** The core finding holds and reproduces: rendering costs a fraction of a millisecond, so
a framework or rewrite buys nothing for keypress latency. But the analysis has two wrong mechanisms (the Esc fix
and "hooks included" in the startup gain), it misses the daemon-side latency that push alone cannot remove (CTX
is read every 30 s), it misses where the Node stack really costs (memory: about 1.3 GB of `mesh mcp`
processes per user), and it skips a cheap Node option (a startup snapshot) that halves its own best startup
figure. It also undersells the native case: a native view wins startup by about 10-50x and memory by about 10x,
which is exactly what a speed-first user will notice, and the date it gives for looking again (Node 26 as the
floor) is months away, not years. Ship the staged plan with the fixes below, and put a dated re-decision on the
native view in the plan instead of open-ended triggers.

## Ranked issues

### Must-fix

**M1. The Esc fix is the wrong mechanism, and as written it would make Esc slower outside tmux.**
Evidence (measured, below): a lone Esc reaches a Node raw-mode reader in 0.1-0.3 ms outside tmux, 500-503 ms
through tmux 3.4 with `escape-time 500`, and 10.3-10.4 ms with `escape-time 10`. The 500 ms is spent inside
tmux before the pane sees any byte; no timer in mesh can shorten it. Today's handler has no Esc delay at all (it
compares the chunk to `"\x1b"`), so adding the proposed 25-30 ms "own Esc timer" adds 25-30 ms outside tmux and
changes nothing inside it. The P1 row's "Esc from 500 ms to about 30 ms" comes only from changing
`escape-time`.
Fix: in the new key parser, treat a chunk that is exactly `\x1b` as Esc at once (no timer); use a short timer
only when a chunk ends in a partial sequence (`\x1b[` with no final byte), which is the SSH split case.
Fix the 500 ms in tmux: `escape-time` is a server option (`set -s`), and mesh's session lives on the user's
default server (`tmux new-session -A -s mesh`), so mesh should not set it silently. `mesh doctor` reports it and
offers the one-line fix (`set -s escape-time 10`, the tmux 3.5+ default); the TUI shows a one-time hint when it
sees `escape-time` above 50 ms. Do not let any v2 flow depend on Esc being fast: every Esc action should also have a
non-Esc key (`q` or `←`).

**M2. The dropped-keys bug is confirmed and is the only user-visible correctness bug in the analysis; ship it
first, on its own, and fix the async re-entry with it.**
Evidence: three Down keys or `jjj` written in one `write()` arrive as one 9-byte or 3-byte chunk, outside tmux
and through tmux 3.4 (3 of 3 trials each). `onKey` compares the whole chunk to one key, so all of them are lost;
a paste into the list is lost the same way. Separately, `onData = (b) => void onKey(b)` starts a new async
handler per chunk without waiting for the previous one, so a key typed while an action awaits the daemon runs
against half-updated state; this becomes worse once optimistic rows (analysis section 6) exist.
Fix: a pure `splitKeys(chunk)` (CSI/SS3/UTF-8 aware, with a carry buffer for a split sequence), a serial key
queue (`queue = queue.then(() => onKey(k))`), and tests for bursts, pastes and split sequences. This is a patch
release, independent of the redesign; it should not wait for P1 "with step 0".

**M3. "Event to paint under 50 ms" is not true for the fields the redesign adds; the daemon is the bottleneck,
not the transport.**
Evidence (`src/daemon/daemon.ts`): `DEFAULT_INTERVALS = { reconcileMs: 5_000, transcriptMs: 30_000, tickMs:
15_000, deliveryMs: 10_000 }`. `checkTranscripts()` is the only place that sets `ctxTokens` (the CTX column, which
v2 S5 turns into CTX %), and it runs every 30 s. The analysis says context size "changes on every token" and
should be throttled to once a second per session; in fact the daemon reads it at most every 30 s. Process
liveness comes from a 5 s reconcile, and message delivery runs every 10 s. SSE carries a change in milliseconds,
but only once the daemon knows of it.
Fix: split the budget table by source: hook-driven state (hooks POST at once) under 50 ms; transcript-derived
fields (CTX %, last answer) and reconcile-derived fields need their own targets. Add a daemon step to P5: read the
transcript tail for one session when its `PostToolUse` or `Stop` hook arrives (the tail read is already
offset- and mtime-based), keeping the 30 s sweep as the safety net. Then CTX % lags one tool call, not 0-30 s.

**M4. The startup step claims the wrong beneficiary and misses the biggest cost of the eager imports: memory.**
Evidence: the hooks in `~/.claude/settings.json` are `curl` commands and one `http` hook; none starts `mesh`, so
"345 ms → about 100 ms for every command, hooks included" is wrong on hooks. What does start `mesh` per Claude
session is `mesh mcp`: `ps` shows 14 `mesh mcp` processes at about 94 MB RSS each for this user (1,272 MB) and 13
for the second user (1,136 MB), plus the TUI at 155-159 MB and `mesh up` at 177-197 MB. `mesh --version` alone
peaks at 97.7 MB, against 41 MB for `node -e 0` and 72.6 MB for the TUI-only bundle.
Fix: reframe P3 as "startup and resident memory". Measure `mesh mcp` RSS before and after lazy loading (it needs
the MCP SDK and zod, but not hono, openid-client, yaml or the hub client), and put a per-process RSS budget in the
table. With one MCP process per session, this is the largest machine-wide win in the whole plan, larger than
anything in the TUI.

### Should-fix

**S1. A Node startup snapshot was listed in the sources but not tried; it halves the lean-bundle number.**
Evidence (measured): the TUI-only bundle as CommonJS starts in p50 104.5 ms; the same code baked into a user-land
startup snapshot (`node --build-snapshot`, `v8.startupSnapshot.setDeserializeMainFunction`) starts in p50 53.6 ms
with 54 MB peak RSS (against 72.6 MB). Caveats: the blob is tied to the exact Node binary, so it must be built on
the user's machine (at `mesh setup` or first run, keyed by `process.version`, the same way as the compile
cache) and rebuilt on a Node upgrade; Node warns that `child_process` is "not yet fully verified" in snapshot
builders; the 9.6 MB blob lives in the user's cache folder, not the package.
Fix: add a P3b: try a snapshot for the TUI entry (and `mesh mcp`), with a plain-bundle fallback when the blob is
missing or stale. Put the realistic Node floor in the comparison table: about 55 ms to start with a snapshot,
about 30 ms for `node -e 0`, against about 3-10 ms native.

**S2. Steelman the native view honestly; the analysis compares the wrong numbers.**
The analysis argues the native gain is "about 90 ms once per launch of a screen that stays open for hours". That
holds only if the TUI is opened once a day. The redesign pushes the other way: an always-on aide line and "jump
and come back" flows make it natural to open mesh as a tmux popup (`display-popup -E mesh`) or a split on a key,
many times a day; then 50-100 ms against 3-10 ms is the difference between "appears" and "instant" (the 100 ms
perception limit the analysis itself cites). The native side also wins memory (Vercel's `tui` author reports
3.6-14.8 MB native against 71-128 MB on Node 26 for the same apps; secondary source, M4 Pro) and has no GC (our GC
is not a problem: max pause 3.1 ms, scavenges 0.16-0.21 ms, so this is a minor point). The cost the analysis
lists for a second language is partly already paid: `src/protocol/json-schema.ts` already emits JSON Schema from
the zod types, so a Rust or Go view could generate its protocol types instead of keeping them by hand.
What the steelman still does not win: keypress latency (app share stays under 1 ms either way) and data
freshness (that is the daemon; M3). And "one npm package, Node only" is a real distribution constraint.
Fix: say this plainly in section 4, add a "popup" use case to the startup budget (target under 60 ms, met by the
snapshot), and replace the open-ended triggers with a dated re-decision (see S3).

**S3. The framework landscape has moved closer than the analysis implies; add what it missed and date the
re-decision.**
- Node 26 has been Active LTS since 2026-10-28 (secondary sources quoting the Node schedule), Node 22 reaches end
  of life on 2027-04-30, and `node:ffi` is on by default from Node 26.9 (secondary sources; still experimental).
  OpenTUI's own runtime page still asks for Node >= 26.4 with `--experimental-ffi` and ESM, and Bun >= 1.3.14
  (verified 2026-12-19), so "does not run on Node 22/24" stays true, but "when the floor reaches 26" is a 2027
  question, not a distant one.
- Missed: **Vercel Labs `tui`** (announced 2026-12-04/05; 0.3.0): zero-dependency TypeScript, immediate mode, cell
  diff inside mode 2026, no background work without an `fps` option, runs on Node >= 24, and `scriptc` compiles a
  strict TypeScript subset to a 1.3-1.5 MB native binary that starts in about 3-8 ms (author's numbers via a
  secondary write-up). This is the one option that is native without a second language; it is pre-1.0 and its
  subset excludes heavy npm packages (zod included), so it is a watch item, not a pick.
- Missed: **TermUI** (0.3.x; JSX without React, Node >= 22.3, optional Rust diff engine) and terminui; neither
  fixes anything mesh needs. A 2026 survey of agent harness TUIs (arthurkatcher.com, 2026-08-06) confirms the
  split the analysis describes: Claude Code and Gemini CLI on forked Ink, Codex CLI and another vendor's CLI on
  Ratatui, opencode on OpenTUI, Crush on Bubble Tea v2.
- Bun as the runtime was not considered as its own option: `bun build --compile --bytecode` would make OpenTUI
  usable today and is how Claude Code itself ships, at the price of a large per-platform binary (Bun is not
  installed here, so not measured).
Fix: add rows for `tui`+`scriptc` and a Bun-compiled build to the options table, and set the re-decision for
2027-05 (after Node 22 EOL): re-measure the step-8 build, then pick between staying on Node (snapshot), OpenTUI on
Node 26, or a native view (`scriptc` if `tui` is 1.0 by then, else Ratatui or Bubble Tea v2).

**S4. The hub side should be pushed too; the daemon already holds a hub event stream.**
Evidence: `src/daemon/hub-link.ts` already reads `/v1/stream` (SSE: `hello`, `changed`, `wake`, `ping`). The
analysis keeps hub-backed views (attention, activity) "polled by the daemon (30 s, v2 S9)"; the TUI also polls
machines every 5 s and pulses every 10 s. Those are the team and remote views, and the FOR YOU rows the user
asked for are mostly hub items (plan approvals, gates, questions).
Fix: in P6, have the daemon turn a hub `changed` into an `attention` (or `fleet`) invalidation on
`/local/events`, so a hub decision reaches the screen in one hop; keep a slow poll (60 s) only as a safety net.
Machines and pulses views re-read on invalidation while open, not on 5 s and 10 s timers.

**S5. Measure at the user's real size and in the running TUI, not only at 140x40.**
Evidence: the user's mesh pane is 211x60. The running TUI wrote 129,474 B in about 20.5 s (`/proc/<pid>/io`
`wchar`, 77 write calls), about 6.3 KB/s or 380 KB per idle minute, more than twice the analysis's 165 KB (the
figure includes the small HTTP requests, which are a few hundred bytes each). Its lifetime average is similar
(450 MB written in 18.8 h). Its idle CPU was 2.3 ms per second; the daemon's was 7 ms per second, most of it the
daemon's own timers, not the TUI's polls (the analysis measured about 0.3 ms per poll).
Fix: add the real-size and real-process rows to section 2, and a P5 target for the daemon's idle CPU as well as
the TUI's (profile the 5 s reconcile, which looks like the main idle cost).

**S6. SSE is right; give the stronger reason and pin the edge cases.**
SSE over the existing `node:http` port is the right call against a WebSocket (needs a library, two-way not
needed) and a Unix socket (no measurable gain). The analysis misses the strongest argument: the daemon also serves
a web UI (`dist/web`), and a browser can use SSE natively, so one stream serves the TUI and the web view.
Pin down: one stream per TUI, with a cap on clients; the daemon restart path (`mesh upgrade`, `U`) must look
like a gap (reconnect, new `rev`, re-list) and be tested; the client's 35 s silence timeout must not fire during a
laptop sleep without a re-list.

### Nice

**N1. Mouse can move earlier.** Measured: tmux 3.4 delivered SGR mouse presses, releases and wheel events to a pane
that enabled modes 1000/1002/1006, with `mouse off` and with `mouse on` (private server). Click to select and wheel
to scroll are among the strongest "this is modern" signals and cost S with the screen layer; move them from P9 to
P4 as an on-by-default setting (Shift-drag still selects text in most terminals).

**N2. A live preview of the selected session is the biggest "modern" item the analysis does not list.** Session
managers in this space (claude-squad, agent-deck) show the tail of the selected agent's pane. Measured:
`tmux capture-pane -p -e -S -30` on the user's pane costs p50 5.1 ms and about 5.9 KB. In the Detail layout, a
10-20 line tail of the cursor's session, refreshed only while visible and only when its hook events arrive, would
make "what is it doing" answerable without jumping. tmux control mode (`-C`, `%output`) is the push form if
polling ever shows up in a profile.

**N3. Make performance visible and guarded.** A `MESH_TUI_STATS=1` corner (frame ms, bytes/s, event-to-paint lag,
stream state) costs little and turns the "Review" step into a habit. Add CI budgets: an unchanged frame writes 0
bytes; frame build at 200 sessions stays under 2 ms on CI hardware with headroom; `mesh --version` and `mesh mcp`
RSS under a set number.

**N4. Concrete look.** The section-5 table is the right list but stops at principles. Ship one named palette in
the same commit as P4, written as six or eight hex values with their 256-colour fallbacks, and a screenshot of
v2's three layouts in it, so "modern" is something the user can accept or reject, not a direction.

## Measurements (this review)

| What | Result | Method |
|---|---|---|
| Frame build, 14 sessions, 140x40 | p50 0.137 ms, p99 0.197 ms | `render()` + join, 300 warm-up then 2,000 calls, real snapshot from `GET /local/sessions`, Node 24 |
| Frame build vs. sessions (140x40) | 50: 0.47 ms · 100: 0.93 ms · 200: p50 1.87, p99 2.44, max 5.7 ms | real sessions cloned, as the analysis did; matches its figures |
| First frame, cold (no JIT warm-up) | 2.4 ms | first call after import |
| Importing `render.ts` + protocol from source | 265 ms | type-stripped `.ts` import; not the bundled path, shown only to say cold costs live in loading |
| GC during 9,000 frames | 320 scavenges at 0.16-0.21 ms, 1 mark-compact, max pause 3.1 ms; heap 40 MB, RSS 136 MB | `--trace-gc` |
| `mesh --version` | p50 341.9 ms (min 334.8, p95 373.3); peak RSS 97.7 MB | 20 runs, wall clock; `/usr/bin/time -f %M` |
| `node -e 0` | p50 29.5 ms; 41 MB | same |
| TUI-only bundle (analysis's build), ESM / CJS | p50 106.8 / 104.5 ms; 72.6 MB | same |
| Same bundle as a startup snapshot | **p50 53.6 ms** (min 49.8, p95 63.0); 54 MB; 9.6 MB blob | `node --build-snapshot` on the CJS bundle with a deserialize-main function; 20 runs |
| Esc, Node raw-mode reader | direct 0.1-0.3 ms · tmux 3.4 `escape-time 500`: 500-503 ms · `escape-time 10`: 10.3-10.4 ms | Python pty writes `\x1b` to a private tmux client; the pane's reader stamps arrival; 5 trials each |
| Burst keys | `\x1b[B` x3 and `jjj` in one write arrive as one chunk, direct and via tmux (3/3 each) | same harness |
| Mouse through tmux 3.4 | SGR press, release and wheel delivered with `mouse off` and `mouse on` | pane enables 1000/1002/1006; pty writes SGR sequences |
| Running TUI, idle | 6.3 KB/s written (77 writes / 20.5 s); 2.3 ms CPU per s; RSS 159 MB; pane 211x60 | `/proc/<pid>/io`, `/proc/<pid>/stat` deltas, `ps`, `tmux list-panes` |
| Daemon, idle | 7 ms CPU per s; RSS 177 MB | `/proc/<pid>/stat` over 30 s |
| `mesh mcp` processes | 14 x about 94 MB = 1,272 MB (this user); 13 = 1,136 MB (second user) | `ps -eo user,rss,args` |
| `tmux capture-pane -p -e -S -30` | p50 5.1 ms, 5.9 KB | 30 runs on the user's pane (read-only) |

Not measured: the outside-tmux start path (it would attach to the user's live `mesh` session), SSH links, macOS,
glass-to-glass latency, Bun or native builds (neither Bun nor a native prototype was built). The analysis's poll
and parse figures were not re-run; nothing above contradicts them.

## The staged plan, re-ordered

| Order | Step | Change from the analysis | Ships alone? |
|---|---|---|---|
| 1 | **Input fix** (was P1): `splitKeys`, serial key queue, lone Esc at once, `escape-time` in `mesh doctor` + one-time hint | first, as a patch; no Esc timer for complete chunks (M1, M2) | yes |
| 2 | **Startup and memory** (P3 + P3b): lazy imports, inlined deps, no CA merge for local-only commands, compile cache, snapshot with fallback; measured on `mesh mcp` RSS too | moved up; reframed around memory (M4, S1) | yes |
| 3 | **Screen layer** (P0) + **viewport** (P2) | unchanged; with step 0 | yes |
| 4 | **Theme + mouse** (P4 + N1) + stats corner (N3) | mouse moved up from P9 | yes |
| 5 | **Event stream** (P5) + **hook-triggered transcript read** + daemon idle profile | adds the daemon-side work (M3, S5) | yes; the TUI falls back to polling on 404 |
| 6 | **Attention from the hub stream** (P6) + optimistic rows + `rev` on acts (P7) | hub `changed` → invalidation, no 30 s poll (S4) | yes, after 5 |
| 7 | **Detail/Band regions** (P8) + session preview (N2) | preview added | yes |
| 8 | **Re-decision, 2027-05** | dated, with the options in S3 | — |

Sizes in the analysis look right except P5: with the hook-triggered transcript read, the reconnect and restart
tests, and the client cap, it is M-L, not M.
