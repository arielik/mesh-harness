# mesh TUI: performance and tech stack

2026-12-19. Analysis only; no code was changed. Read with `2026-12-19-tui-redesign-v2.md` (layouts List /
Band / Detail, one cursor, FOR YOU rows, one-line aide). Measurements were taken on one Linux machine
(Xeon Gold 6438Y+, Node 24.22.2, tmux 3.4, 14 live sessions) against the running daemon with read-only GETs
and throwaway processes. Web facts were read on 2026-12-19; anything not confirmed from a primary source is
marked **unverified**. Amended the same day after `2026-12-19-tui-performance-stack-critique.md`; section 1a
says what changed.

## 1. Summary and recommendation

1. **Stay on hand-written TypeScript on Node for now.** Rendering is not the cost: a full frame takes 0.14 ms to build and 2-4 KB to write, so the app's share of key-to-paint is under 1 ms and no framework or native renderer improves it.
2. **Fix what is slow, in this order:** lost keys (a burst of keys in one chunk is dropped today), then startup and memory (345 ms and about 90 MB per process, against a measured 49 ms and 54 MB for a lean bundle with a startup snapshot), then a diffing screen layer, then push from the daemon.
3. **Freshness needs daemon work, not only a transport.** An event stream (SSE) carries hook-driven state in under 50 ms, but CTX is read from transcripts every 30 s and hub items are polled; the daemon must read the transcript when a hook arrives and forward the hub's own event stream.
4. **Two fixes sit outside the TUI:** Esc takes 500 ms because of tmux 3.4's `escape-time` (a tmux setting; `mesh doctor` should report it), and 14 `mesh mcp` processes hold about 1.3 GB for one user (lazy loading trims each; one MCP endpoint in the daemon would remove most of it).
5. **A native view is deferred, not rejected: decide again in 2027-05** (Node 22 ends 2027-04-30). Its real gains are startup (about 2-10 ms) and memory (about 4-15 MB), which matter if mesh is opened as a popup many times a day; section 9 lists what to measure and the candidates.

## 1a. Changes after the critique

Every local measurement in the critique that was cheap to repeat was repeated and held: the snapshot start (49 ms
here, 54 ms there), the `mesh mcp` memory, the running TUI's write rate, the daemon intervals, the hook commands.

### Taken

| # | Change |
|---|---|
| M1 | **Esc.** The 500 ms is spent inside tmux before the pane sees a byte, and today's handler acts on a lone `ESC` at once. The "own Esc timer" is removed: it would have added 25-30 ms outside tmux and fixed nothing inside. The fix is `escape-time` (reported by `mesh doctor`, a one-time hint in the TUI), a timer only for a chunk that ends in a partial sequence, and a non-Esc key for every Esc action. |
| M2 | **Input fix first, as its own patch:** `splitKeys`, plus a serial key queue (today each chunk starts an async handler without waiting for the one before). |
| M3 | **Budget split by where the data comes from.** Hook-driven state can reach the screen in under 50 ms. CTX and the last answer come from a 30 s transcript sweep, liveness from a 5 s reconcile, delivery from a 10 s timer. The statement that context "changes on every token" was wrong. The daemon step now includes a transcript read when a hook arrives. |
| M4 | **Hooks do not run mesh** (they are `curl` and one `http` hook), so "hooks included" is removed. What starts per session is `mesh mcp`; memory is now part of the startup step, with a budget. |
| S1 | **Startup snapshot** added as an option and a plan step; reproduced here. |
| S2 | **The native case is stated in full** (startup and memory, popup use, protocol types can be generated from the existing JSON Schema). One more reason in its favour, from v2 itself: `mesh jump --next` on a tmux key starts mesh on every press. |
| S3 | **Missed options added** (Vercel Labs `tui` + `scriptc`, a Bun-compiled build, TermUI) and the open-ended triggers replaced by a dated decision. Node 26 is LTS since 2026-10-28 (Node release schedule, checked). |
| S4 | **Hub push**: the daemon already reads the hub's event stream; it forwards a `changed` as an invalidation. |
| S5 | **Real-size rows** (211x60 pane, running process) and a target for the daemon's idle CPU. |
| S6 | **SSE edge cases** pinned: client cap, daemon restart as a gap, sleep. |
| N2-N4 | Session preview in Detail, a stats corner with CI budgets, one named palette with a screenshot. |
| Plan | The critique's order, with the event-stream step sized M-L. |

### Rejected or changed, and why

1. **Mouse moves up to the theme step, but ships off by default** (the critique: on by default). Once an app asks for the mouse, a plain drag no longer selects text. v2 deliberately prints exact command lines for the user to copy (`mesh step reject … --reopen`, `mesh goal revise …`), and this tmux has `set-clipboard external`, so the TUI cannot offer its own copy key through OSC 52. Default on can follow once a copy path exists.
2. **The memory win of lazy loading is bounded.** Node alone is 41 MB and `mesh mcp` needs the MCP SDK and zod; the lean TUI bundle sits at 70 MB. Expect roughly 20-35 MB less per process (an estimate; to be measured), about 0.3-0.5 GB per user, not the full 1.3 GB. The larger lever is one MCP endpoint served by the daemon over HTTP in place of one process per session. That is a design change (L) and is listed in section 9, not in this plan.
3. **"The daemon also serves a web UI" is not used as an argument.** In this repo the web view is wired in the hub code (`src/hub/app.ts`); whether the local daemon serves it was not established. SSE is still right for the other reasons.
4. **The 380 KB per idle minute is all writes of the process, not terminal bytes.** Reproduced at 6.3 KB/s, but `wchar` also counts HTTP requests. The frame at 211x60 is 3,968 B, so the terminal gets about 238 KB per idle minute. Both figures are in section 2.
5. **Vercel's `tui`: numbers taken from its README**, not the secondary write-up: about 2 ms start, about 2.2 MB binary, about 4 MB against 93 MB. The README shows no release and does not mention mode 2026; "0.3.0" and "TypeScript subset excludes zod" are **unverified**.

## 2. Measurements of today's TUI

### How it draws (read from `src/cli/tui/tui.ts`)

- **Full repaint, no diff.** Every draw writes `ESC[H`, then every line followed by `ESC[K`, then `ESC[J` (tui.ts lines 429-514). No synchronized output (mode 2026), no cursor addressing.
- **When:** once a second after the session poll, whether or not anything changed (`refresh()` always ends in `draw()`), plus once per key and on resize.
- **Timers:** sessions 1 s; daemon status every 5th tick; offers and (panel closed) aide 5 s; aide panel 1 s and 2 s while open; machines 5 s; pulses 10 s; run watch 1 s.
- **Input:** raw mode; one `data` chunk is compared as one key (`key === "\x1b[B"`). Keys that arrive in one chunk (key repeat under load, a paste, a slow SSH link) match nothing and are dropped; the critique reproduced it (three Down keys in one write: lost, 3 of 3 trials, with and without tmux). Each chunk also starts its own async handler, so a key typed while an action awaits the daemon runs against half-updated state. A lone `ESC` is acted on at once; the app adds no Esc delay.
- **Daemon side:** Claude Code hooks POST to the daemon (`/mesh/hook/…`; the hooks are `curl` commands and one `http` hook, none starts `mesh`), so the daemon learns of turn and permission state at once. Other fields wait on daemon timers (`DEFAULT_INTERVALS` in `daemon.ts`): transcripts every 30 s (the only place `ctxTokens`, the CTX column, is set), reconcile every 5 s (process liveness), delivery every 10 s. The daemon already holds the hub's event stream (`hub-link.ts` reads `/v1/stream`).

### Numbers

| What | Result | How measured |
|---|---|---|
| Build one frame (`render()` + join), 14 sessions | p50 0.13 ms (100x30), 0.14 ms (140x40), 0.15 ms (200x50); p95 ≤ 0.17 ms | 500 calls each after warm-up, real session data, `performance.now()` |
| Frame size, 14 sessions, colour on | 2,019 B (100x30), 2,746 B (140x40), 3,754 B (200x50); 144-204 B of that are escapes | byte length of the exact string `draw()` writes |
| Frame build vs. session count (140x40) | 20: 0.19 ms · 50: 0.47 ms · 200: 1.85 ms · 1000: 9.5 ms | real sessions cloned; cost grows with all sessions, not with visible rows |
| What changes per 1 s tick | 4 of 40 lines (p50), never 0; a line diff would send 657 B (p50) in place of 2,746 B | 29 live ticks at 140x40, frames compared line by line |
| Daemon payload unchanged between ticks | 22 of 29 ticks (76 %) | same run; the frame still differs because AGE counts seconds |
| Move the cursor one row | 2 lines change: 337 B as a diff, 2,746 B today | two frames, selection moved |
| tmux parsing a frame | 0.12 ms per frame, 23-30 MB/s | 20,000 frames written with back-pressure into a detached pane of a throwaway tmux 3.4 server |
| `GET /local/sessions` | 18.2 KB; p50 0.71 ms, p95 1.3 ms warm; first call 42 ms (HTTP client start) | 200 sequential fetches, keep-alive |
| Parse + validate the reply | JSON 0.08 ms + zod 0.12 ms (p50) | same loop |
| `GET /local/status` | 310 B, p50 0.51 ms | 30 fetches |
| Daemon CPU per poll | about 0.3 ms (60 ms CPU for 200 polls) | `/proc/<pid>/stat` before and after; 10 ms resolution |
| Startup, `mesh --version` | p50 345 ms (min 332, p95 359); `node -e 0` is 27 ms | 30 runs each, wall clock |
| Startup, `mesh ls` (one daemon call) | p50 383 ms | 20 runs |
| Same with `NODE_COMPILE_CACHE` | p50 277 ms (-20 %) | 30 runs, cache warm |
| TUI code only, dependencies inlined | p50 108 ms; 93 ms with the compile cache; file is 743 KB | throwaway bundle of `tui.ts` + `client.ts` built to a scratch folder |
| Same TUI-only code as a startup snapshot | p50 49 ms (min 47, p95 52); peak RSS 54 MB; blob 9.7 MB | `node --build-snapshot` on a CommonJS bundle with a deserialize-main function; 20 runs (the critique: 54 ms) |
| Peak memory at start | `node -e 0` 41 MB · TUI-only bundle 70 MB · snapshot 54 MB · `mesh --version` 97 MB | `/usr/bin/time -f %M` |
| `mesh mcp` processes (one per Claude session) | 14 at about 91 MB = 1,272 MB for this user; 13 at about 87 MB = 1,136 MB for a second user | `ps -eo user,rss,args` |
| Long-running processes | TUI 155-159 MB RSS; daemon (`mesh up`) 197-201 MB | `ps` |
| The running TUI, real pane 211x60, idle | 125 KB written in 20 s = 6.3 KB/s in 75 writes (all writes, HTTP requests included); a frame at 211x60 is 3,968 B, so about 4 KB/s reaches the terminal | `/proc/<pid>/io` deltas; frame built from live data |
| Idle CPU | TUI 2.3 ms per second (critique); daemon 7-10 ms per second, mostly its own timers | `/proc/<pid>/stat` deltas (critique 30 s; here 5 s) |
| Esc through tmux | 0.1-0.3 ms direct · 500-503 ms with `escape-time 500` · 10.3-10.4 ms with `escape-time 10` | critique: pty writes `ESC` to a private tmux client, the pane's reader stamps arrival; not repeated here |
| Mouse through tmux 3.4 | SGR press, release and wheel reach a pane that asks for them, with tmux `mouse` off and on | critique, private server; not repeated here |
| `tmux capture-pane -p -e -S -30` | p50 5.1 ms, 5.9 KB | critique, 30 read-only runs |
| GC while drawing | max pause 3.1 ms; scavenges 0.16-0.21 ms | critique, `--trace-gc` over 9,000 frames |
| tmux on this machine | `escape-time 500`, `extended-keys off`, `focus-events off`, `allow-passthrough off`, RGB on | `tmux show -gs` |

Not measured: glass-to-glass latency (needs a camera or Typometer), macOS, the time `mesh` takes outside
tmux (it starts tmux and then itself again, so roughly two startups: an estimate, about 0.7 s).

### Why startup is 345 ms

`dist/main.mjs` is one 2 MB file, but its dependencies are not inside it. Every command, the TUI and each `mesh mcp`
included, imports at the top: the MCP SDK (with ajv and zod-to-json-schema), hono, openid-client (jose), yaml,
and zod with every schema built eagerly. A CPU profile and `strace` of `mesh --version` show:

- 2,134 `statx` and 760 `openat` calls to resolve and read about 430 files in `node_modules` (zod 124, yaml 73, ajv 67, zod-to-json-schema 41, hono 35, MCP SDK 25).
- about 92 ms compiling ES modules, about 45 ms running zod's own setup, about 41 ms merging system CA certificates into the TLS defaults (`system-ca.ts`; the TUI talks only to 127.0.0.1 over HTTP and never needs it).

The same eager loading is why each process is large: `mesh --version` peaks at 97 MB, and every Claude session
keeps a `mesh mcp` process of about 90 MB that loaded hono, openid-client, yaml and the hub client without using
them. Who pays the startup: the TUI, `mesh mcp` at each session start, and every CLI call (`mesh ls`, `mesh say`,
and `mesh jump --next` once v2 binds it to a tmux key). Hooks do not; they are `curl`.

## 3. Where time goes, and the budget

A keypress today: terminal → tmux → Node `data` event → handler → `draw()` 0.15 ms → 2.7-4 KB write → tmux
parse 0.12 ms → tmux repaints the outer terminal → glass. Published end-to-end figures for terminals are
5-30 ms (beuke.org 2024: xterm 5 ms, Alacritty 7 ms, kitty 11-24 ms, WezTerm 26 ms; tmux adds about 1.4 ms).
The app's part is under 1 ms. A native renderer could save well under a millisecond per key.

What the user actually waits for:

| Wait | Today | Cause | Fixed by |
|---|---|---|---|
| `mesh`, `mesh jump`, `mesh ls` to first output | 345-383 ms; about 0.7 s for `mesh` outside tmux (estimate) | eager imports; two starts outside tmux | lean bundle, snapshot |
| A turn starts or ends, a permission is asked → the row changes | 0-1 s | hook reaches the daemon at once; the TUI polls every 1 s | event stream |
| CTX, last answer | 0-30 s, plus the poll | daemon reads transcripts every 30 s | transcript read on a hook |
| A session's process died | 0-5 s, plus the poll | 5 s reconcile | event stream (the 5 s stays) |
| A new offer, aide answer or proposal | 0-5 s | 5 s poll in the TUI | event stream |
| A hub item (plan approval, gate, question) | 30 s as planned in v2 S9 | daemon would poll the hub | forward the hub stream |
| Esc | 500 ms on tmux 3.4 | tmux `escape-time`; not in the app | tmux setting; a non-Esc key for each action |
| Keys in a burst | lost | chunk compared as one key | `splitKeys` |
| An action key (accept, say, next) | daemon round trip, then the next poll | list not updated until the poll | optimistic rows, `rev` on replies |

Budget:

| Item | Target | Today | How |
|---|---|---|---|
| Key → bytes written | ≤ 2 ms, never waits on the network | about 0.3 ms | keep it as rows and panels are added |
| Frame build at 200 sessions | ≤ 2 ms | 1.85 ms (p99 2.4) | render visible rows only |
| Bytes per frame | ≤ 1 KB typical, ≤ 4 KB full | 2-4 KB every second | line diff |
| Terminal bytes per idle minute | 0 | 165 KB at 140x40, 238 KB at 211x60 | diff + minute-resolution ages |
| Hook-driven state → paint | ≤ 50 ms | up to 1 s | event stream, 16 ms coalescing |
| Transcript-derived fields (CTX %, last answer) → paint | one tool call or turn end + 100 ms | up to 31 s | transcript tail read on `PostToolUse` / `Stop` |
| Hub items → paint | ≤ 1 s after the hub sends `changed` | 5-30 s | hub stream forwarded |
| Liveness → paint | ≤ 5 s | up to 6 s | unchanged |
| Start → first frame, full-screen | ≤ 150 ms | about 400 ms | lean bundle (measured 93-108 ms) |
| Start → first frame, popup or `mesh jump` on a key | ≤ 60 ms | 345 ms | snapshot (measured 49 ms) |
| RSS per `mesh mcp` | ≤ 65 MB (to confirm by measurement) | about 90 MB | lazy imports |
| RSS of the TUI | ≤ 100 MB | 155-159 MB | lean bundle |
| Daemon idle CPU | ≤ 3 ms per second | 7-10 ms | profile the 5 s reconcile |
| Esc | ≤ 15 ms | 500 ms on tmux < 3.5 | `escape-time 10` |
| Animation (working mark) | 4-8 fps, changed cells only | none | timer runs only while a working row is visible |

## 4. Options compared

| Option | Input latency | Render cost | Startup | Bundle / install | Linux + macOS | Effort | Risk | How modern it can look |
|---|---|---|---|---|---|---|---|---|
| **A. Stay hand-written TS; add diff, mode 2026, push, lazy bundle** | < 1 ms app share (same as today) | 0.15 ms build; diff cuts bytes 4-8x, to 0 when idle | about 100 ms (measured 93-108 ms for a TUI-only bundle) | one npm package, Node only, no new dependency | yes, as today | S-M (about 300-500 lines + tests) | low; the pure `render()` and its 1k lines of snapshot tests stay | everything in section 5; no inline images worth having |
| **A+. A with a Node startup snapshot** (blob built on the user's machine at setup or first run, keyed by Node version; plain bundle as fallback) | same | same | **49 ms measured**, 54 MB | same package; a 9.7 MB blob in the user's cache folder | yes (built locally, so no per-platform artifact) | +M | medium: Node warns that `child_process` is "not yet fully verified" in snapshot builders, and the TUI spawns tmux; stale blob after a Node upgrade must fall back | same |
| **B1. Ink 8.0.0** (2026-10-03; Node ≥ 22, React 19.3) | fine; React commit per key, a few ms | full redraw by default, 30 fps cap; opt-in line diff (`incrementalRendering`); mode 2026 yes | worse: adds React + Yoga (WASM) to load | pure JS + WASM, still one package, larger | yes | L (rewrite every panel as components; snapshot tests redone) | medium: long flicker history (issues #359 … #894), no mouse API | good components; no mouse |
| **B2. OpenTUI 0.9.19** (2026-12-18; Zig core, used by opencode) | very good | native cell diff, demand-driven, mode 2026 auto | native core is fast, but Bun, or Node ≥ 26.4 with `--experimental-ffi` | **does not run on Node 22/24**; 8 per-platform native packages | Linux glibc/musl, macOS, Windows | L | high today: pre-1.0, several releases a month, wrong runtime | best in TS: flexbox, mouse, animation |
| **B3. Silvery 0.31.1** (2026-12-10; pure TS, React, cell diff) | good | cell diff, mode 2026; vendor claims 3-27x faster than Ink 7 (**unverified**) | React to load | pure TS, but Node ≥ 24 only (drops 22) | yes | L | medium-high: young, essentially one author | as Ink, plus mouse |
| **B4. TermUI** (0.3.x; JSX without React, Node ≥ 22.3, optional Rust diff engine; from the critique, **unverified** here) | fine | diff | as A plus the library | one package | yes | L | medium-high: young | as Ink |
| **B5. Vercel Labs `tui` + `scriptc`** (public since 2026-12; no release on GitHub; "API will change before 1.0") | very good | immediate mode, screen diff | on Node ≥ 24 as A; compiled: **about 2 ms**, about 4 MB RSS (README) | on Node: one package, zero dependencies; compiled: a 2.2 MB binary per OS/arch | Node: yes; native targets not checked | L (rewrite the view; compiled code cannot use arbitrary npm packages, so zod and the client would need replacing, **unverified**) | high today: experimental | good; the only route to native without a second language |
| **B6. Bun-compiled build** (`bun build --compile`; how Claude Code ships; makes OpenTUI usable today) | good | as the library used | faster than Node (not measured; Bun is not installed here) | **a large binary per OS/arch**; no longer "Node only" | yes | M for the build and release, L with OpenTUI | medium: second runtime to test; daemon and hub would run on it too or ship twice | as B2 with OpenTUI |
| **C1. Rust + Ratatui 0.30.2** (2026-06-19), separate binary | best; no GC, microseconds | immediate mode, cell diff; the app adds mode 2026 through crossterm | about 5 ms and 4-15 MB (typical for a static binary; not measured here) | **second artifact per OS/arch** (optional npm packages or a download); protocol types can be generated from the JSON Schema that `src/protocol/json-schema.ts` already emits | yes, needs a release matrix | L-XL (rewrite 3k lines + 4k of tests, new toolchain, CI) | high for a team that ships Node; two languages for every TUI change | very good; richest widget set |
| **C2. Go + Bubble Tea 2.4.1 / Lip Gloss 2.1.1** (v2 stable 2026-02-24) | very good | "Cursed" cell renderer after ncurses; mode 2026 when the terminal answers; kitty keys | about 10 ms (typical; not measured here) | as C1 | yes, simple cross-compile | L-XL | high, as C1 | very good; Lip Gloss is the reference for the "Charm look" |
| **D. Hybrid: native cell core, TS logic** (OpenTUI's C ABI, or Rezi's N-API engine, 0.1.0-beta.2, idle since 2026-06) | as A (logic stays in JS) | native diff saves microseconds we don't spend | as A, plus loading an addon | prebuilt native addon per platform; Rezi has no musl build | partly | M-L | high: FFI is experimental in Node 26; Rezi is stale | as B2 |

Reading the table:

- **Keypress latency and freshness are the same in every row.** The app's share is under 1 ms on Node, and freshness is decided by the daemon (section 6). No stack changes either.
- **What native really wins is startup and memory:** about 2-10 ms against 49 ms (snapshot) or about 100 ms (lean bundle), and about 4-15 MB against 54-70 MB. For a screen opened once and left running this is nothing. For a popup (`tmux display-popup -E mesh`) or `mesh jump --next` pressed many times a day, 100 ms is at the limit of "instant" and 2-10 ms is under it. The snapshot is the Node answer to that case, and it is why A+ is in the plan.
- **What native costs:** "one npm package, Node only" ends (a binary per OS/arch and a release matrix), about 3k lines of view code and 4k of tests are rewritten, and TUI work needs a second language. The protocol types are not a cost: they can be generated.
- **Diff speed is not a factor at this size.** FrankenTUI's own micro-benchmarks (nanoseconds to tens of microseconds) and our 0.15 ms frame are both far below one frame.
- **Why others went native does not transfer directly.** Codex CLI: zero-dependency install and sandbox bindings (2025-05-30). opencode: a streaming chat view with long scrollback. Claude Code: a growing conversation drawn outside the alternate screen. mesh draws a fixed list on the alternate screen.
- **The landscape is close, so the decision is dated, not open-ended** (section 9): Node 26 is LTS since 2026-10-28 and has `node:ffi` on by default in current 26.x (still Stability 1), Node 22 ends 2027-04-30, and OpenTUI's runtime page asks for Node ≥ 26.4.

## 5. What makes a TUI look modern, and what works in tmux

What current agent UIs and fast dashboards share (Claude Code fullscreen and agent view, opencode, Amp, Crush, Zellij 0.46's attention inbox, yazi, btop, k9s, lazygit):

| Technique | For the redesign | In tmux 3.4 | Cost |
|---|---|---|---|
| **Diff, never clear** | the screen layer keeps the last frame and writes changed lines only | yes | S |
| **Atomic frames (mode 2026)** | wrap each frame in `CSI ?2026h … CSI ?2026l` | tmux 3.4 ignores it (harmless); tmux honours it for panes from 3.7 (2026-06-26); tmux itself has synchronized its writes to the outer terminal since 3.2 | S |
| **Truecolor palette with fallback** | 6-8 named colours (text, dim, accent, warn, bad, good, selection background); 256 and 16-colour fallbacks; honour `NO_COLOR` | yes when the outer terminal has RGB (set here); decide from `COLORTERM` | S |
| **Selection as a background tint**, not inverse video | cursor row gets a subtle background and a `›`; inverse video is what reads as "1990s" | yes | S |
| **Hierarchy by weight** | names normal, metadata dim, group heads small and dim, one accent colour; state = icon + colour (already in v2) | yes | S |
| **Rules, not boxes** | v2 already uses `─` rules and one `│`; rounded corners only for an overlay (`?`, opened item) | yes; box drawing is width 1 | S |
| **Motion only where something runs** | a braille or `◐◓◑◒` mark on WORKING rows, 4-8 fps, one cell per row | yes; cheap only with the diff | S |
| **Instant state changes** | push (section 6); a row that changed gets its STATUS bold for 1-2 s | yes | M |
| **Context meter in cells** | CTX as a number with colour (v2), or a 4-cell `▁▃▅▇` bar as a setting; block elements are width 1 | yes | S |
| **Overlays over mode switches** | opened item and `?` drawn over a dimmed list | yes | S-M |
| **Mouse** | click a row to select, click again to jump, wheel to scroll (SGR 1006) | yes; tmux 3.4 delivers press, release and wheel to a pane that asks, with tmux `mouse` off or on (measured by the critique). A plain drag then no longer selects text, and v2 prints command lines meant to be copied, so: a setting, off by default (section 1a) | S with the screen layer |
| **OSC 8 links** | repo → remote URL, MR numbers, goal ids → hub page | tmux ≥ 3.4 forwards them only if the outer terminal has the `hyperlinks` feature; 3.4 sets that only for iTerm2 and nested tmux. Off by default, on when detected | S |
| **Attention signals** | BEL on a new NEEDS YOU (v2 `bell` setting): tmux flags the window | yes. Desktop notifications (OSC 9/777/99) are dropped by tmux 3.4 unless `allow-passthrough` is on | S |
| **Focus events** | pause animation and mark rows seen only while focused | needs `focus-events on` in tmux (off here) | S |
| **Better key input** | parse a chunk into several keys; a lone `ESC` acts at once, a timer only for a partial sequence; accept `CSI u` forms; every Esc action also on `q` or `←` | tmux has no kitty keyboard protocol (maintainer, 2026-12-19: planned around 4.0). `extended-keys` exists since 3.2; `extended-keys-format csi-u` since 3.5 | S-M |
| **Live preview of the selected session** | in Detail: the last 10-20 lines of the cursor's pane (`tmux capture-pane`, 5 ms), refreshed only while shown and when that session's events arrive | yes | S-M |
| **One named palette** | six to eight hex values with 256-colour fallbacks, shipped with a screenshot of the three layouts, so the look can be accepted or rejected as a whole | yes | S |
| **Glyph discipline** | geometric shapes, box drawing, blocks, braille only; no emoji, no Nerd Font glyphs, no octants (0 % in xterm.js) | tmux measures width with wcwidth and does not do mode 2027, so emoji and VS16 sequences misalign | none |
| **Inline images (kitty graphics, sixel)** | skip | sixel only if tmux was built with it; kitty graphics is native only in unreleased tmux 3.9 | — |

What reads as archaic today, in order of effect: inverse-video selection; every row the same weight; a
one-second "tick" in place of changes landing when they happen; no motion on rows that are working; keys that
lag (Esc) or vanish.

## 6. The daemon side: push instead of poll

**Transport: Server-Sent Events on the existing local HTTP port.** `GET /local/events`, same key header.

- No new dependency and no new listener: the daemon is `node:http`; the client reads `fetch().body` and splits lines (about 40 lines). The global `EventSource` is still behind a flag in Node 22/24, so don't use it.
- The hub already speaks SSE (`hello`, `changed`, `wake`, `ping`), so the pattern, the tests and the vocabulary exist.
- A WebSocket needs a server library; a Unix socket saves nothing measurable against 0.7 ms HTTP calls and adds a second path to secure and to port.
- A browser reads SSE natively, so a web view can use the same stream.
- opencode's TUI is a client of its server's event stream, Kubernetes clients list then watch, and k9s redraws from watches. This is the common shape.

**Protocol: snapshot, then small changes, with a re-list on any gap.**

| Event | Payload | When |
|---|---|---|
| `hello` | `{rev, schema}` | on connect; the client then GETs `/local/sessions` (the snapshot carries `rev`) |
| `session` | `{rev, session}` (one full session, about 1.3 KB) or `{rev, sid, gone: true}` | a hook, a transcript read or a reconcile changed it |
| `messages` | `{rev, sid}` or the changed message | a message was queued, handed over or failed |
| `attention` | `{rev, kinds: ["offers", "proposals", "aide", "hub", "fleet", "pulses"]}` | invalidation only: the TUI re-reads that one view, and only if it is on screen |
| `status` | `{rev}` | login, hub link or update state changed |
| `ping` | none | every 15 s; the client reconnects after 35 s of silence |

Rules that keep it correct and cheap:

- **`rev` is one counter for the daemon.** A client that sees a jump, or reconnects, throws its state away and takes a new snapshot. No replay buffer and no `Last-Event-ID` handling in the daemon.
- **Coalesce in the daemon:** at most one `session` event per session per 50 ms, so a burst of hooks is one event. Drop a client whose socket buffer passes about 1 MB; it reconnects and re-lists.
- **Send only what the list shows**, and only when a shown field changed.
- **One stream per TUI, and a cap on clients** (for example 8); past it the daemon answers 429 and the client polls.
- **A daemon restart (`mesh upgrade`, `U`) is a gap:** the stream ends, the client reconnects with backoff, gets a new `rev` and re-lists. This path gets its own test.
- **Sleep:** when the client's 35 s silence timer fires, or its own clock jumps, it re-lists before trusting any state.
- **Keep polling as the fallback.** An older daemon answers 404 on `/local/events`: the TUI keeps today's timers. With the stream up, the 1 s timer becomes a 30 s safety re-list.
- **Hub-backed views are pushed too.** The daemon already reads the hub's `/v1/stream` (`hello`, `changed`, `wake`, `ping`). On `changed` it re-reads what changed and emits an `attention` (or `fleet`, `pulses`) invalidation, so a plan approval or a gate reaches the screen in one hop. A 60 s poll stays as the safety net. The machines and pulses views re-read on invalidation while open; their 5 s and 10 s timers go.

**The daemon must also learn sooner; the transport cannot fix that.**

- **Transcript read on a hook.** Today `checkTranscripts()` runs every 30 s and is the only writer of `ctxTokens`. When a `PostToolUse` or `Stop` hook arrives, read that one session's transcript tail (the read is already offset- and mtime-based) and emit a `session` event if a shown field changed. Debounce to one read per session per second. The 30 s sweep stays as the safety net. CTX % then lags one tool call.
- **Reconcile and delivery** keep their 5 s and 10 s timers; their results go out as events when they change something.
- **Idle cost.** The daemon uses 7-10 ms of CPU per second with nothing happening. Profile the 5 s reconcile before adding work to it; target ≤ 3 ms per second.

**Keeping frames cheap on the TUI side:**

- One `schedule()` for every cause (key, event, timer, resize); it draws on the next tick, at most once per 16 ms. Keys draw at once.
- The screen layer keeps the previous lines; equal lines are skipped; a changed line is written as `CSI row;1H` + text + `CSI K`; the whole frame goes out in one `write()` inside mode 2026. A resize forces a full frame.
- Ages are computed by the client, not pushed. A row's age text changes each second only under one minute; idle rows change once a minute. A 1 s timer runs only while such a row is visible, and it redraws those cells only.
- Render only rows inside the viewport (step 0), so cost follows the screen height, not the session count.
- Validate the snapshot with zod once; trust event payloads from the local daemon after a cheap shape check.
- Optimistic rows: after an action key, show the new state at once (dim, "sending…") and let the event confirm it. This needs the serial key queue from the input fix first.
- A stats corner (`MESH_TUI_STATS=1`): frame ms, bytes per second, event-to-paint lag, stream state.

## 7. Staged plan, fitted to the redesign's build order

The critique's order, taken in full except the mouse default. Redesign steps are those of v2 section 5.

| # | Step | What | Size | Pairs with redesign step | Gain |
|---|---|---|---|---|---|
| 1 | **Input fix** | `splitKeys(chunk)` (CSI, SS3 and UTF-8 aware, carry buffer for a split sequence); serial key queue; a lone `ESC` at once; `mesh doctor` reports `escape-time` over 50 ms with `set -s escape-time 10`, and the TUI hints once; tests for bursts, pastes, split sequences | S | none: a patch release before step 0 | no lost keys; Esc 500 → 10 ms once the user applies the tmux line |
| 2 | **Startup and memory** | split the bundle by command (dynamic `import()` for hub, MCP, OIDC, yaml), inline dependencies, no system-CA merge for local-only commands, `module.enableCompileCache()`; measure `mesh mcp` RSS before and after | M | none: its own release, any time | 345 → about 100 ms for every `mesh` command; roughly 20-35 MB less per `mesh mcp` (to be measured) |
| 2b | **Startup snapshot** | blob for the TUI entry (and `mesh jump`), built at `mesh setup` or first run, keyed by `process.version`; fallback to the plain bundle when missing or stale; check tmux spawning under the snapshot | M | step 2 (`mesh jump --next` on a tmux key) | about 100 → about 50 ms; 54 MB |
| 3 | **Screen layer + viewport** | line diff, one write per frame inside mode 2026, full frame on resize, coalesced draws; render visible rows only; test: an unchanged frame writes 0 bytes | S | step 0 | 4-8x fewer bytes, 0 when idle; cost independent of session count |
| 4 | **Theme, mouse, stats** | one named truecolor palette with 256/16 fallbacks and a screenshot; tinted selection; dim metadata; working-row animation; mouse click and wheel as a setting, off by default; `MESH_TUI_STATS=1`; CI budgets (0 bytes unchanged, 200 sessions under 2 ms, `--version` time and `mesh mcp` RSS under set numbers) | S-M | steps 1 and 3 | the visible "modern" step; performance guarded |
| 5 | **Event stream + faster daemon** | `/local/events` and the client, polling kept as fallback on 404; transcript read on `PostToolUse` / `Stop`; client cap; restart and sleep tests; profile the idle reconcile | M-L | before step 4 | hook state in under 50 ms; CTX % one tool call behind; FOR YOU rows are born live |
| 6 | **Hub push + optimistic rows** | hub `changed` → `attention` / `fleet` / `pulses` invalidations, 60 s safety poll; optimistic rows for accept, decline, say; `/local/act` replies carry `rev` and the stale check reuses it; the aide line updates from events | M | steps 4, 4b, 5, 6 | hub items and decisions show at once |
| 7 | **Regions + preview** | Detail panel and activity feed as regions of the screen layer, each skipped when unchanged; overlays over a dimmed list; live preview of the selected session's pane | M | steps 7, 8 | wide layouts stay at 0 bytes idle; "what is it doing" without a jump |
| 8 | **Measure and decide** | repeat section 2 on the step-8 build; section 9 | S | after step 8, 2027-05 | decision on evidence |

Steps 1 and 2 do not depend on the redesign and can ship now. Step 5 is the one large daemon change and should
land before redesign step 4, so FOR YOU rows never ship with a 5-30 s delay. Later, as settings: OSC 8 links when
the terminal has them, focus events.

## 8. Sources

Measured locally (2026-12-19): `src/cli/tui/tui.ts`, `render.ts`, `src/cli/client.ts`, `src/daemon/daemon.ts`, `dist/main.mjs`; scripts were throwaway (frame build and size, poll loop, frame replay into a private tmux server, `--cpu-prof`, `strace -c`, a TUI-only bundle).

Frameworks (versions and dates read 2026-12-19 from release pages and registries):

- Ratatui 0.30.2 (2026-06-19), 0.30.0 (2025-12-26): https://github.com/ratatui/ratatui/releases · rendering: https://ratatui.rs/concepts/rendering/under-the-hood/ · crossterm 0.29 (2025-04-05): https://github.com/crossterm-rs/crossterm/releases
- Bubble Tea v2.0.0 (2026-02-24), v2.4.1 (2026-12-16): https://github.com/charmbracelet/bubbletea/releases · Lip Gloss v2.1.1 (2026-11-15): https://github.com/charmbracelet/lipgloss/releases · v2 announcement (2026-02-23): https://charm.land/blog/v2/
- OpenTUI v0.9.19 (2026-12-18): https://github.com/anomalyco/opentui/releases · runtime support (Bun ≥ 1.3.14 or Node ≥ 26.4 with `--experimental-ffi`): https://opentui.com/docs/getting-started/runtime-support · renderer: https://opentui.com/docs/core-concepts/renderer
- Ink v8.0.0 (2026-10-03), v7.0.0 (2026-04-08), incremental rendering v6.5.0 (2025-11-12): https://github.com/vadimdemedes/ink/releases
- Silvery 0.31.1 (2026-12-10): https://github.com/beorn/silvery · comparison (vendor numbers, unverified): https://silvery.dev/guide/silvery-vs-ink
- Rezi 0.1.0-beta.2 (2026-06-11): https://github.com/RtlZeroMemory/Rezi
- Textual 8.2.8 (2026-06-30): https://github.com/Textualize/textual/releases · Notcurses 3.0.18 (2026-12-05): https://github.com/dankamongmen/notcurses · libvaxis (tag v0.5.1, 2024-11-12; main active): https://github.com/rockorager/libvaxis · FrankenTUI 0.11.1 (2026-11-26, WIP, own micro-benchmarks): https://github.com/Dicklesworthstone/frankentui
- Node.js compile cache, snapshots, SEA, FFI: https://github.com/nodejs/node/tree/main/doc/api (`module.md`, `single-executable-applications.md`, `ffi.md`) · compile cache introduced in 22.1.0 (2024-05-02): https://nodejs.org/en/blog/release/v22.1.0

Agent CLIs and dashboards:

- Claude Code: changelog (renderer rewrite 2.0.10, fullscreen 2.1.89 / 2.1.110, mode 2026 mentions): https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md · fullscreen, agent view, voice docs (read 2026-12-19): https://code.claude.com/docs/en/fullscreen , https://code.claude.com/docs/en/agent-view , https://code.claude.com/docs/en/voice-dictation · cell-diff renderer thread (2025-12-17, secondary copy): https://threadreaderapp.com/thread/2001439019713073626.html · Bun executable (2025-12-02): https://bun.com/blog/bun-joins-anthropic
- opencode 1.0 TUI rewrite on OpenTUI (release dated Oct 31; year 2025 unverified): https://github.com/anomalyco/opencode/releases/tag/v1.0.0 · server and event stream (SSE as the transport is unverified): https://opencode.ai/docs/server/
- Codex CLI "going native" (2025-05-30): https://github.com/openai/codex/discussions/1174 · Ratatui in its TUI crate: https://github.com/openai/codex/blob/main/codex-rs/tui/Cargo.toml
- Gemini CLI flicker epic (2025-10-07): https://github.com/google-gemini/gemini-cli/issues/10673 · alternate-screen UI (2025-11-13): https://developers.googleblog.com/en/making-the-terminal-beautiful-one-pixel-at-a-time/
- Amp TUI (2025-09-02): https://ampcode.com/news/look-ma-no-flicker · pi-tui, line diff + mode 2026 (2025-11-30): https://mariozechner.at/posts/2025-11-30-pi-coding-agent/
- Zellij 0.46 attention inbox (2026-11-11): https://zellij.dev/news/ · yazi, why it is fast (2023-10-29): https://yazi-rs.github.io/blog/why-is-yazi-fast/ · session managers (READMEs read 2026-12-19): https://github.com/smtg-ai/claude-squad , https://github.com/asheshgoplani/agent-deck , https://github.com/kbwo/ccmanager · k9s, lazygit, btop, gitui: their repositories

Terminal features and latency:

- tmux CHANGES, manual and source (3.4 of 2024-02-13; mode 2026 for panes in 3.7 of 2026-06-26; `escape-time` 10 ms and `extended-keys-format` in 3.5; current stable 3.8a of 2026-12-09): https://github.com/tmux/tmux · kitty keyboard protocol not in tmux (2026-12-19): https://github.com/tmux/tmux/issues/6046 · control mode: https://github.com/tmux/tmux/wiki/Control-Mode
- Synchronized output spec: https://contour-terminal.org/vt-extensions/synchronized-output/ · support tables (third party, 2026-12-14): https://termdom.org/reference/terminals/decset-2026/ , https://termdom.org/reference/terminals/kitty-keyboard/
- Kitty keyboard protocol: https://sw.kovidgoyal.net/kitty/keyboard-protocol/ · grapheme clusters and mode 2027 (2023-10-02): https://mitchellh.com/writing/grapheme-clusters-in-terminals · legacy-computing glyph coverage (undated): https://arewelegacycomputingyet.com/
- Latency: https://beuke.org/terminal-latency/ (2024-03-16) · https://danluu.com/term-latency/ (about 2017) · Ghostty discussion (2026-01-21): https://github.com/ghostty-org/ghostty/discussions/4837 · response-time limits (1993): https://www.nngroup.com/articles/response-times-3-important-limits/
- Ghostty 1.4.0 (2026-10-27): https://ghostty.org/docs/install/release-notes/1-4-0 · libghostty 1.0 (2026-11-06), a candidate for headless frame tests: https://mitchellh.com/writing/libghostty-1-0
- SSE: https://html.spec.whatwg.org/multipage/server-sent-events.html · Kubernetes list + watch: https://kubernetes.io/docs/reference/using-api/api-concepts/ · Docker events: https://docs.docker.com/reference/cli/docker/system/events/

Added after the critique (read 2026-12-19):

- Node release schedule (22 ends 2027-04-30; 24 LTS 2025-10-28; 26 LTS 2026-10-28, ends 2029-04-30): https://raw.githubusercontent.com/nodejs/Release/main/schedule.json · `node:ffi` (added 26.1.0, Stability 1, on by default in current 26.x docs, `--no-experimental-ffi` turns it off): https://nodejs.org/docs/latest-v26.x/api/ffi.html
- Vercel Labs `tui` and `scriptc` (README: experimental, Node ≥ 24, about 2 ms start, about 2.2 MB binary, about 4 MB against 93 MB): https://github.com/vercel-labs/tui
- Startup snapshots: https://nodejs.org/api/v8.html#startup-snapshot-api and `--build-snapshot` in https://nodejs.org/api/cli.html
- The critique's own measurements and sources: `2026-12-19-tui-performance-stack-critique.md`

Not verified from a primary source: TermUI's details; `tui` version 0.3.0, its mode 2026 use and what `scriptc` cannot compile; the Node version in which FFI became default-on (the critique says 26.9); Bun build size and start time; Claude Code's original React + Ink stack; the opencode event transport;
Amp's internals; Silvery's speed claims; startup times of Rust and Go binaries (typical values, not measured
here); mouse pass-through details in tmux; Ratatui mouse and truecolor (not read today).

## 9. Decide again when

**Date: 2027-05**, after Node 22's end of life (2027-04-30) and after plan step 7, whichever is later. Sooner if
one of the events below happens first.

Measure first, with section 2's method, on the build that has the three layouts:

| Number | Stay on Node if | Reopen the native question if |
|---|---|---|
| Start → first frame (snapshot path) | ≤ 60 ms on Linux and macOS | over 80 ms, or the snapshot proved fragile (stale blobs, tmux spawning) |
| TUI RSS | ≤ 100 MB | over 130 MB |
| `mesh mcp` RSS, times sessions | ≤ 65 MB each | still about 90 MB each |
| Key → bytes written with Detail and preview on | ≤ 2 ms | over 5 ms at p99 |
| How the user opens mesh | one long-lived pane | a popup or a key, many times a day |

Candidates at that date, in the order to try them:

1. **Stay on Node with the snapshot** if the numbers hold. The engines floor can then move to Node 24 or 26.
2. **OpenTUI in-process on Node 26**, if `node:ffi` is stable or at least default-on without a flag across the supported range, and OpenTUI is at or near 1.0. Gain: layout, mouse and animation for free. It does not improve startup or memory.
3. **A native view.** `scriptc` if Vercel's `tui` has reached 1.0 and can compile what the view needs (one language kept); otherwise Ratatui or Bubble Tea v2, with protocol types generated from the JSON Schema and binaries shipped as optional per-platform npm packages. The daemon, hub and CLI stay on Node either way.

Events that bring the date forward:

- mesh has to ship a native binary for another reason (then the view can ride along).
- The list must show thousands of rows with live text, or inline images become a requirement.
- tmux 4.0 ships the kitty keyboard protocol (planned, per the maintainer on 2026-12-19): revisit key input only.
- The memory of per-session `mesh mcp` processes becomes a complaint: evaluate one MCP endpoint served by the daemon over HTTP (size L), which removes most of the 1.3 GB per user and is independent of the TUI stack.

## 10. Update 2026-12-20: `mesh ls` made lean (RL-60, 0.1.81)

**Method.** Built package (`dist/main.mjs`), Node 24.22.2, Linux, against a fake daemon (a child process on
127.0.0.1 serving 12 sessions, own temp config, state and cache folders; never the user's daemon). Median of
10 runs after one warm-up (compile cache warm), same machine, same minute, before = the RL-59 build
(7980927), after = feat/rl60-ls. One `--cpu-prof` run (100 µs sampling) of each `mesh ls`.

| Command | Before (median, min-max) | After (median, min-max) |
|---|---|---|
| `mesh --version` | 36 ms (33-42) | 36 ms (31-41) |
| `mesh ls` | 160 ms (155-176) | 47 ms (41-52) |
| `mesh ls --json` | 160 ms (153-166) | 84 ms (80-88) |

**Where the 160 ms went** (profile, self time of 170 ms in-process): zod and building every protocol schema
53 ms (zod 44, the protocol chunk 9), undici (the first `fetch`) 23 ms, compiling the CLI chunk 13 ms,
internal module loading 16 ms, GC 10 ms. `mesh ls` loaded the whole CLI chunk (`mesh-commands.ts`: every
command, the TUI, the renderer) because `src/main.ts` built the full command list for it, and
`cli/context.ts` (imported by main for every command) pulled `protocol/index.ts`, so zod and all schemas.
Measured separately: `node:http` costs about as much as `fetch` to load (26 ms against 28 ms; its
`_http_*` modules), `node:net` about 2 ms.

**What changed.**

- `src/main.ts` loads only `src/cli/ls-command.ts` for `mesh ls` (as it does `up`, `hub`, `mcp`), and the
  lean half of the CLI context (`src/cli/cli-env.ts`: `stdio`, `paths`, `parseArgs`, `CliEnv`) for every
  command; `context.ts` re-exports it and keeps `loadConfig`.
- `src/cli/daemon-call.ts`: one HTTP/1.1 request over `node:net` (`connection: close`; content-length and
  chunked bodies), the same key header, waits and error texts (`DaemonUnreachable`, `DaemonTimeout`,
  `DaemonHttpError` now live here; `client.ts` re-exports them). `DaemonClient` itself stays on `fetch`:
  dozens of tests stub `fetch` to see and shape its calls, and every other command loads the CLI chunk
  anyway. The TUI's `events()` stream is unchanged.
- No zod on the plain path: daemon.json is read for `port` and `key` (the same bounds as `DaemonConfig`),
  and the reply is checked field by field for what the list reads (`leanSessions`, tested against the
  schema's enums, required fields and wrong values). Anything odd goes through `loadConfig` and
  `SessionsResponse.parse`, so the errors are the old ones. `--json` and `--columns` always parse with the
  schema (from `protocol/session.ts` only: 84 ms, not 160), so `--json` prints exactly what it printed.
- Pure helpers moved out of zod-holding files: `protocol/paths.ts` (`resolvePaths`, `KEY_HEADER`),
  `core/seconds.ts` (`secondsText`), `cli/tui/order.ts` (`groupOf`, `ordered`, `since`); the old files
  re-export them.

**Differences on purpose.** A daemon.json field that `mesh ls` does not use but `DaemonConfig` refuses (say
`notify: "loud"`), or a reply field the plain list does not read with the wrong type (say `turns: "x"`),
no longer makes plain `mesh ls` fail: it lists. `--json` and `--columns` still fail on the second; every
other command still fails on the first. Compared by hand against the old build for: plain, `--json`,
`-o …`, `--columns` with no list, chunked reply, a refused enum value, empty, a 500 with text, wrong key,
no daemon, not set up, a hanging daemon (5 s timeout text), `--help`: output and exit code identical.

**Kept by.** `scripts/startup-smoke.mjs` step 4: `mesh ls` against a fake daemon lists its sessions,
loads no zod, protocol schema, fetch client or CLI chunk, and its median of 10 is under 80 ms or twice the
`--version` median, whichever is larger (MESH_SMOKE_LS_MS overrides): the lean path is `--version` plus
about 10 ms; the old one was 4.5 times `--version`. `test/startup-wp2.test.ts`
(`test_RL60_ls_loads_no_zod_schemas_fetch_client_renderer_or_cli_chunk`) checks the same from source, and
`test/rl60-ls.test.ts` holds the behaviour.

**Left.** Every other CLI command still loads the CLI chunk and zod, as `mesh ls` did before. The next step,
if wanted: the same lean entry for other commands that make one local daemon call (`mesh say`, `mesh
next`), or schemas built on first use across `protocol/` (a larger change).

## 11. Update 2026-12-20: the frequent one-call commands made lean (RL-61, 0.1.82)

**Method.** As in section 10: built package (`dist/main.mjs`), Node 24.22.2, Linux, a fake daemon (a child
process on 127.0.0.1 with 12 sessions, a status, `/local/say` and the read views; own temp config, state,
cache and `TMUX_TMPDIR` folders; never the user's daemon). For the `jump` rows a private tmux server
(`tmux -S <temp socket>`, its `TMUX` set) stands in for the user's. Median of 10 runs after one warm-up,
before = the RL-60 build (0abe780, 0.1.81), after = feat/rl61-lean, the two builds in turns in the same
minute. Snapshot rows: `mesh snapshot build` first and `MESH_TUI_SNAPSHOT=on` (the default on a user's
machine); other rows `MESH_TUI_SNAPSHOT=off`.

| Command | Before (median) | After (median) |
|---|---|---|
| `mesh --version` | 36 ms | 36 ms |
| `mesh ls` | 44 ms | 47 ms |
| `mesh say <session> <text>` | 163 ms | 48 ms |
| `mesh status` | 157 ms | 46 ms |
| `mesh attention` | 159 ms | 46 ms |
| `mesh questions` | 157 ms | 50 ms |
| `mesh jump <session>` (in tmux) | 168 ms | 56 ms |
| `mesh jump <session>` (snapshot ready) | 155 ms | 54 ms |
| `mesh jump --next` (in tmux) | 210 ms | 55 ms |
| `mesh jump --next --from P --client C` (the prefix + J key) | 214 ms | 60 ms |
| the same, snapshot ready | 208 ms | 60 ms |
| `mesh next` (hub; not made lean) | 134 ms | 137 ms |

A second run later, with the machine busy (`--version` at 52 ms): before 227-309 ms, after 65-84 ms for the
same rows (`jump --next` key 309 ms (272-337) against 84 ms (79-92)); the ratio holds.

**Why `mesh jump --next` was the slowest.** On top of the CLI chunk and zod (about 110 ms, see section 10)
it loaded the TUI (`tui/tui.ts` for `jump`, `tui/foryou.ts` for the FOR YOU tier, `tui/render.ts` for two
text helpers) and made its two daemon calls (sessions, attention list) through `fetch`. The startup
snapshot (RL-59 WP2) saves little for it: about 140 ms from the snapshot against 165 ms without, since
deserialising a 13 MB heap costs about what loading the chunk does.

**What changed.**

- `src/cli/lean-commands.ts`: lean paths for `mesh say <session> <text>`, `mesh status`, `mesh jump
  <session>`, `mesh jump --next [--from P] [--client C]` and the plain form (no argument) of the eight
  status reads (`attention`, `questions`, `stuck`, `runs`, `health`, `debriefs`, `changes`, `audit`).
  `src/main.ts` loads that file alone for these names (`LEAN_COMMANDS`, kept equal to the file's list by a
  test); `runLean` gives the exit code, or `undefined` and the full command runs as before: `--help`/`-h`,
  a missing or odd daemon.json (no valid port and key), `mesh say` with a usage error or to
  `<machine>/<session>` (the hub), `mesh status` with a setting it prints that is not a boolean, `mesh jump`
  with no session, and every read with a flag, `--json` or a pulse. Nothing is sent before it hands back.
- `mesh jump` tries the lean path before the startup snapshot; only when it hands back does the snapshot
  start (or its background build), as before. So `mesh jump` no longer starts a snapshot build on a machine
  without one; the TUI, `mesh setup` and `mesh upgrade` still do.
- The calls go through `daemonCall` (node:net, section 10) with DaemonClient's waits (the reads and the
  attention list 30 s, others 5 s) and error classes, so the error texts are the same. DaemonClient is
  unchanged (its `attention()` uses the shared `attentionOf`; `READ_TIMEOUT_MS` moved to
  `cli/daemon-read.ts` and is re-exported).
- Checks without zod, on what is read (`cli/lean-checks.ts`, shared with `mesh ls`): `mesh jump` checks the
  20 Session fields that `findSession`, `jump`, the waiting order and the texts read (`JUMP_FIELDS`);
  `mesh say` checks the whole `SayResponse` (it is small: every Message field and `sid`), so it fails
  exactly when the schema does; `mesh status` and the reads do not check the reply, as the full commands do
  not either, and print it with the same code. A reply the check refuses goes through the schema
  (`SessionsResponse`, `SayResponse`, loaded from `protocol/session.ts` then) without a second call, so the
  error is the schema's. `mesh status` reads the five settings it prints from daemon.json with
  DaemonConfig's defaults (tested against the schema).
- Shared, not copied: the full commands now use the same `sayText`, `printStatus`, `jumpTo` and
  `printRead`/`readFailure` as the lean ones. `jumpNext` (`cli/jump-next.ts`) is itself lean now: it
  takes the lean `sessions`/`attention` readers, loads DaemonClient only for its defaults, and loads
  `tui/foryou.ts` only when the attention list has items.
- Pure code moved out of heavy files (the old files re-export it): `jump`, `jumpFailText`,
  `attachResult`, `suspendedText` to `cli/jump-pane.ts` (from `tui/tui.ts`); `whoOf`, `cleanLine`,
  `cleanLines` to `cli/tui/text.ts` (from `tui/render.ts`); `stripUnsafe` to `protocol/unsafe-text.ts`
  (from `aide-pack.ts`); `compareSemver` and `parseSemver` to `protocol/semver.ts` (from `update.ts`);
  the read specs, `NOT_RUNNING` and `readFailure` to `cli/daemon-read.ts` (from `status-commands.ts`).

**Differences on purpose.** As for `mesh ls`: a daemon.json field these commands do not read but
`DaemonConfig` refuses no longer makes them fail; a reply field `mesh jump` does not read with the wrong
type no longer makes it fail. Compared side by side against the old build (82 cases, plus 6 for the FOR
YOU tier, a background session and `--client`): normal, queued, no such session, a 500, a body that is not
JSON, a reply the schema refuses, no daemon, not set up, daemon.json not JSON, `--help` and `-h`, usage
errors, `<machine>/<session>`, settings off, `MESH_TMUX=off`/`MESH_REMOTE_CONTROL=off`, every read plain
and offline, the read flags, `jump` in and out of tmux: output and exit code identical in all.

**Not made lean.** `mesh next` (and the other hub commands: `show`, `take`, …): they call the hub over
HTTPS with the login of credentials.json, so they need TLS, the system CA merge and the hub client; the
round trip to the hub, not the load, is most of their time, and a lean path would mean a second hub client.
`mesh label`, `mesh kill`, `mesh watch` and the aide commands: rarer, and each has more than one call or
a long-running part. `mesh ls --json`/`--columns` and the reads' `--json` still load the schema or the
renderer (they print what it gives).

**Kept by.** `scripts/startup-smoke.mjs` step 5: `mesh say`, `mesh status`, `mesh attention`, `mesh jump
<session>` and `mesh jump --next` against the fake daemon print what they should, load no zod, protocol
schema, fetch client or CLI chunk, and each median of 10 is under 80 ms or twice the `--version` median,
whichever is larger (MESH_SMOKE_LEAN_MS overrides). `test/startup-wp2.test.ts`
(`test_RL61_lean_commands_load_no_zod_schemas_fetch_client_renderer_or_cli_chunk`) checks the loads from
source, and `test/rl61-lean.test.ts` (`test_RL61_lean_*`) runs each lean path and the full command side by
side in one process against one fake daemon, and checks the lean field checks against the schemas.
