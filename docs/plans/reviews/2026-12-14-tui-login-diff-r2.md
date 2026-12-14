# Diff review r2: TUI login notice and `l` to log in again

Reviewed: `git diff 9d784c4..HEAD` on `feat/tui-login` at 5dc2433 (17a514a feat, 2b2f7b0 docs, 619c405
review r1, 5dc2433 fix). Cold review, round 2: every r1 finding checked in the code and, for L1, L2, L6
and L8, again under a real pty.

**Verdict: APPROVED** (0 blockers, 0 majors open; L1 and L2 are fixed). One caveat on the gate: its
single run had 2 failed tests in files this branch does not touch (L2-1); both pass alone.

## Gate (run once, Node 24.22.2)

| step | result |
| --- | --- |
| eslint (`--ignore-pattern '.claude/**' .`) | clean, exit 0 |
| tsc --noEmit | clean, exit 0 |
| tsc --noEmit -p web | clean, exit 0 |
| depcruise src | no violations (237 modules, 891 dependencies) |
| vitest run | **exit 1**: 200 files, 198 passed, 2 failed; 3547 tests: 3424 passed, 2 failed, 121 skipped (35 s) |
| tsdown | built, dist/main.mjs 1.42 MB, exit 0 |

The two failures (see L2-1): `test/m45-cli.test.ts > test_AC15_worktree_gets_it` (`listen EADDRINUSE
127.0.0.1:42112`) and `test/up-rl33.test.ts > test_failed_reexec_says_how_to_start_again` (timed out at
30 s). Neither file, nor the code they drive, is in this diff. The two files alone, three times in a
row afterwards: 21 of 21 passed each time. The machine's load average was 20 to 30 during the run.
The whole suite was not run a second time, so there is no all-green full run on record for 5dc2433.

## The r1 findings

| id | r1 | now | how it was checked |
| --- | --- | --- | --- |
| L1 | major | fixed | code + pty runs a, b, d, i, j |
| L2 | major | fixed | code + pty runs c, m |
| L3 | minor | fixed | code + tui test + pty run e |
| L4 | minor | fixed | the three new tests read: they drive the real `loginAndSave` through a delayed provider list, a slow opener and a real readline prompt (not run against the r1 code) |
| L5 | minor | fixed | code + tests; one rest, L2-2 (nit) |
| L6 | nit | fixed | code; SIGINT listener counts in every pty run |
| L7 | nit | fixed | code |
| L8 | nit | fixed | code + pty run i |
| L9 | nit | fixed | README.md:42, howto.md:92 read against the code |

- **L1.** `login()` now stops at every step (login.ts: `stopIfCancelled` on entry, after the provider
  list, after `choose`, after `ask`, before the browser and device flows); every request of the login
  goes through `loginFetch`/`providers(hub, signal)`, so the pending request ends at the cancel;
  `question` throws before `createInterface` once the cancel or its own signal is aborted. Under the
  pty the login rejected at the Ctrl+C, not 2 s later when the hub answered, and stdin stayed
  `raw=true paused=false` with one data listener for the rest of the run.
- **L2.** `codeP.catch(() => undefined)` at its creation; `stopIfCancelled` after both `openBrowser`
  awaits. Under the pty: no uncaught exception, nothing printed after the opener returned, exit 0.
- **L3.** The first status asked after the login ends "logging in…" (`asked >= pending.at`, so a refresh
  that was in flight during the login does not count); still no login sets
  `the daemon has not picked up the login; see mesh status` and gives `l` back. `LOGIN_PENDING_MS` is 5 s
  and bounds only what is shown. Checked that the daemon's `status()` calls `link.credentials()`, which
  re-reads on a new mtime and switches a `none` daemon to `team`, so the MESH_HUB case settles too.
- **L5.** A hub counts only when `new URL` parses it as http(s), in the daemon (`namedHub`) and in
  `loginCase` (hubUrl, loginHub, MESH_HUB, pending); the terminal prints `origin`, the notice `host`;
  the user id loses control bytes.
- **L6.** `loginAndSave` adds no process listener and has no race; the count of SIGINT listeners is 1
  only between `l` and the result line, 0 before and after (logged every 500 ms in all runs).
- **L8.** `drain()` reads and drops stdin for 50 ms in raw mode before `Press any key to return`.

## Pty runs

Real `runTui` + real `loginAndSave`, a fake daemon client and an in-process fake hub, under a pty
(python `pty.fork`, 170x20), HOME, XDG and the mesh config/state dirs in a temp folder; nothing under
`~/.local`, no real daemon or hub. The driver logged stdin's raw/paused state and the listener counts
every 500 ms and the pty's termios flags at each key. All 13 runs: exit 0 on `q`, the pty back in cooked
mode (icanon, echo, isig on) at the end, no uncaught exception, credentials.json only where a login
succeeded (mode 0600).

| run | scenario | result |
| --- | --- | --- |
| a | r1 repro 1: `/auth/providers` takes 3 s, Ctrl+C at 1 s, key at 1.7 s, then `r` and `q` after the hub answered | "Login cancelled.", list back, `r` refreshes, `q` exits 0; stdin never left raw |
| b | r1 repro 2: same, no key until 5 s after the cancel | waits at `Press any key to return`; `x` returns, `q` exits 0 |
| c | r1 repro 4: redirect provider, opener takes 3 s, Ctrl+C at 1 s, key at 1.7 s | no crash; nothing printed when the opener ended; exit 0 |
| m | same, no key until after the opener ended | same |
| d | two providers and a 3 s provider list, Ctrl+C at 1 s | no provider prompt opened later |
| d2 | two providers: Ctrl+C at the provider prompt; then `l`, provider, token | cancelled; second login saved, "logging in…" then no notice |
| e | token provider, token typed | saved 0600, hub token not printed, notice gone |
| f | Ctrl+C at the token prompt; then `l` with a wrong token | "login cancelled"; "login failed: the hub did not accept that token", notice and `l` back |
| g | redirect, Ctrl+C at the "paste its address here" prompt | cancelled, list back |
| h | paste mode (no DISPLAY), a bad line, then Ctrl+C at the paste prompt | cancelled, list back |
| i | `zq` typed in cooked mode during the slow request, then Ctrl+C | the typed keys did not answer `Press any key` (L8); it waited 2.5 s for `x` |
| j | three Ctrl+C in 200 ms during the slow request | one cancel; the third came in raw mode and counted as the key; no exit |
| k | device provider, Ctrl+C during the poll wait | cancelled between polls, no further poll |

## Regressions looked for

- **`hubFetch`'s signal.** The new `signal` option is optional and only the login passes it
  (`loginFetch`, `providers`). Without it the fetch gets `AbortSignal.timeout(20_000)` as before, so
  `HubClient.get/post` and the other callers in hub-commands.ts are unchanged. With it, an abort
  still maps to `HubCallError 503` inside `hubFetch`; the login's callers turn that into
  `LoginCancelled` in a `finally`, so a cancel is never reported as "cannot reach the hub" (seen in
  run a). `AbortSignal.any` needs Node 20.3; package.json asks for ^22.13 or >=24.
- **`mesh login` against 9d784c4.** With no `cancel`: `stopIfCancelled` never throws, no signal is
  passed to `hubFetch`, the request bodies are the same objects, `ask` and `readLine` open the same
  readline and `readLine` still resolves "" on abort; no SIGINT listener on readline or the process.
  Two differences, both harmless: `question` no longer opens and closes a readline when its signal
  is already aborted (it resolved "" then too), and a browser-wait timeout that fires while the
  opener runs is no longer an unhandled rejection. The `mesh login` tests in test/cli-login.test.ts
  pass in the gate run.
- **Terminal state.** `drain` and `anyKey` both end with raw off and stdin paused before `resume()`
  turns the list back on; the process SIGINT handler is removed in the same tick that `drain` sets raw
  mode, so there is no cooked window without a handler. termios at every key and at exit: see above.
- **Daemon.** `namedHub` is now the parsed URL's `href` without trailing slashes; a hub with a path
  keeps it and the login is still called with it (tui test "prints the hub's origin").

## New findings

### L2-1 (minor, not from this diff) Two tests fail under load

`test/m45-cli.test.ts > test_AC15_worktree_gets_it`: `listen EADDRINUSE 127.0.0.1:42112`, a port that was
found free and then bound later. `test/up-rl33.test.ts > test_failed_reexec_says_how_to_start_again`:
30 s timeout. Both failed in the one gate run and passed three times alone; neither is touched by this
branch. They make the gate unreliable on a busy machine. Not a reason to hold this branch; fix apart
(bind port 0 and read the port back instead of probing for a free one), and run the gate again before
the release so that a green full run exists for the released commit.

### L2-2 (nit) The hub's error text still reaches the terminal unescaped

src/cli/tui/tui.ts:498-499. L5 cleaned the hub URL and the user id; `say(m)` and
`login failed: …` print `HubCallError.message`, which is the hub's `error` string. Same source of trust as
before (the person's own hub, and `mesh login` prints it too), so hardening only: strip control bytes
with the same expression as for the user id.

### L2-3 (nit) A cancel in the tick the callback listener opens still starts the browser

src/cli/login.ts:122-127. `await server.listen` is followed by `if (o.signal?.aborted) onAbort()`, which
only rejects `codeP`; in redirect mode `openBrowser` then runs before the next `stopIfCancelled`. The
window is one event-loop turn and the result is still `LoginCancelled` with nothing printed. A
`stopIfCancelled(o)` inside the `try` right after the listen closes it.

### L2-4 (nit) A cancel as the hub answers leaves a session at the hub

src/cli/login.ts:58-64, :321. When the cancel comes while the login POST is answered, the token is
dropped (right: nothing is saved) but the hub has made the session; it lives until it expires.
Accepted as is; worth a line in the comment.

### L2-5 (nit) The L1 test has a 300 ms bound

test/cli-login.test.ts "L1: a cancel while the provider list…": `expect(Date.now() - t0).toBeLessThan(300)`
with the cancel at 50 ms and the hub's answer at 400 ms. On a machine as loaded as this one was
(see L2-1) 250 ms of slack can run out. Assert `< 400` against a hub answer at, say, 2 s, or assert
that the request was aborted (the server's `close` event) instead of the time.

### L2-6 (nit) `httpUrl` exists twice

src/cli/tui/render.ts and src/daemon/hub-link.ts hold the same function. One copy in src/protocol
(both sides already import from it) keeps the daemon's and the TUI's idea of "a hub" from drifting.
