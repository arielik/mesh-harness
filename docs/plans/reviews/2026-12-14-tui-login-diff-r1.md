# Diff review r1: TUI login notice and `l` to log in again

Reviewed: `git diff 9d784c4..HEAD` on `feat/tui-login` (17a514a feat, 2b2f7b0 docs). Cold review; the
reviewer did not write this code.

**Verdict: CHANGES REQUESTED** (0 blockers, 2 majors: L1, L2).

## What was checked

- Run here (Node 24.22.2): `tsc --noEmit` clean; eslint clean on login.ts, tui.ts, render.ts, hub-link.ts;
  `vitest run src/cli/tui src/daemon/hub-link.test.ts src/daemon/daemon.test.ts test/cli-login.test.ts`:
  5 files, 179 passed. The whole suite, depcruise and tsdown were not run.
- Read: the whole diff; src/cli/login.ts, the runTui key/lifecycle code (shutdown, resume, anyKey,
  runUpgrade, runLogin), HubLink.credentials(), saveCredentials, and the SIGINT users in src.
- By hand under a real pty (`script`, 170x20, temp HOME and config dirs): the real `runTui` with the real
  `loginAndSave`, a fake daemon client and a fake hub (in-process HTTP server). Five runs:
  1. token provider, `l`, Ctrl+C at the `Token for …:` prompt, a key, `q`: "Login cancelled.", the list
     comes back with the notice and `login cancelled`, `q` exits 0, no SIGINT listener left, nothing saved.
  2. token provider, `l`, token typed: credentials.json written with mode 0600 (config dir 0700 path
     unchanged), the hub's session token is not printed anywhere, "logging in…" then the notice goes,
     `q` exits 0, terminal back in cooked mode.
  3. and 5. slow `/auth/providers` (3 s), Ctrl+C after 1 s: see L1.
  4. redirect provider with a browser opener that takes 3 s, Ctrl+C after 1 s: see L2.

## Findings

### L1 (major) A cancelled login keeps running and later takes the terminal away from the TUI

src/cli/login.ts:243-252 (`question`), :188-204 (`login`), :276-279 (the race); src/cli/tui/tui.ts:447-454.

Ctrl+C only settles the two `Promise.race` calls; the `login()` promise goes on. `hubFetch` takes no
signal, and `login()` does not look at `o.signal` after `await providers(o.hub)`. When that request
answers after the cancel, the flow reaches a prompt (`ask` for the token, `choose` with several
providers, or the paste `readLine`), `question` calls `createInterface` on stdin, `rl.question` rejects
at once (signal already aborted) and `rl.close()` pauses stdin and turns raw mode off, under the TUI.

Reproduced under a pty with a hub whose provider list takes 3 s (one token provider):
- Ctrl+C at 1 s, key at 1.7 s (back in the list), 3 s: stdin is `raw=false paused=true`; `q` and every
  other key do nothing, the list keeps redrawing. Ctrl+C is now a SIGINT with no handler: mesh dies on
  the alternate screen. (Without it the run ended only by the 40 s timeout.)
- Ctrl+C at 1 s and no key until 6 s: stuck at `Press any key to return`; keys are echoed (`xqq`) and
  never read.

A slow or half-reachable hub is exactly when a person presses Ctrl+C, so this is not an exotic path.
With a redirect provider the same late continuation prints the login URL into the list and opens a browser.

Fix: make the cancel stop the flow, not only the wait.
- In `login()`: `if (o.signal?.aborted) throw new LoginCancelled()` after `providers()`, after `choose`,
  before each prompt and before `browserLogin`/`deviceLogin`; pass `o.signal` to `hubFetch`
  (`AbortSignal.any([o.signal, AbortSignal.timeout(20_000)])`) so a pending request ends.
- In `question` (login.ts:243): return/throw before `createInterface` when `cancel?.signal.aborted`
  (or the given signal is aborted), so a readline is never opened on stdin after a cancel.
- Test (real `loginAndSave`, a hub whose `/auth/providers` is delayed): abort, then assert that no
  readline was created / stdin's `setRawMode(false)` and `pause()` were not called after the abort and
  that `runner`/`io.out` were not called. tui.test.ts uses a fake `login`, so it cannot see this.

### L2 (major) Ctrl+C while the browser is being opened ends mesh with an unhandled rejection

src/cli/login.ts:109-111 (`onAbort` rejects `codeP`), :126 and :148 (`await openBrowser(...)` before
anything awaits `codeP`).

In redirect mode (not paste) `codeP` has no handler until `Promise.race([codeP, pasted])` at :142 (or
`await codeP` at :150), which comes after `await openBrowser`. An abort in that window rejects a promise
nobody handles; Node raises it as an uncaught exception and the process exits. Reproduced under a pty
(redirect provider, opener taking 3 s, Ctrl+C after 1 s): "Login cancelled." and "Press any key to
return" are printed, then the process dies with

    LoginCancelled: login cancelled
        at AbortSignal.onAbort (src/cli/login.ts:109:36) … at process.onSigint (src/cli/tui/tui.ts:443:37)

The same happens when the signal is already aborted on entry (:111) in redirect mode. The real opener
is `xdg-open`/`open` with a 10 s timeout, and the terminal's SIGINT reaches it too, but the runner
resolves on a later tick, so the window is the whole time the opener runs. This breaks the feature's
stated rule that Ctrl+C never ends mesh.

Fix: `codeP.catch(() => undefined);` right after it is created (login.ts:95), and in addition check
`o.signal?.aborted` after `await openBrowser` (throw `LoginCancelled`, do not print or prompt). Test:
`loginAndSave` with `local: true`, a `runner` that resolves after 200 ms, abort at 50 ms, a
`process.on("unhandledRejection")` spy that must stay empty; and the pre-aborted case with a redirect
provider.

### L3 (minor) "logging in…" can hide a failed pickup for 60 s and takes `l` away

src/cli/tui/tui.ts:173-176 (`currentLogin`), :236, :457; `LOGIN_PENDING_MS` at :89.

After a successful login the pending state ends only when the daemon reports no login case, or after
60 s. If the daemon does not take the new login (it reads another credentials path, e.g. a different
MESH_CONFIG_DIR than this window, or the hub refuses the new token at once), the list shows
`▲ logging in to <hub>…` for a minute and `l` does nothing in that time. Fix: end the pending state
when the daemon reports `auth-failed` with an `error`/status newer than the login, or shorten the
window to a few seconds (the daemon re-reads the file on the next `status` call, so 5 s is ample), and
say `the daemon has not picked up the login` in the status line when it expires.

### L4 (minor) No test covers a real cancel through the real flow in the TUI's states

src/cli/tui/tui.test.ts:735-777, test/cli-login.test.ts:393-419.

The TUI tests use a fake `login`; the `loginAndSave` cancel test covers only paste mode with an injected
`readLine`, the one path where `codeP` is handled synchronously and no readline is opened. L1 and L2 pass
every test. Add the two tests named in L1 and L2, and one where `loginAndSave` is cancelled at a real
`question` (a PassThrough stdin with `isTTY`) to pin that `rl.close()` runs once and before the promise
settles. The tests are otherwise sound: they assert behaviour (raw mode, listener counts, frames, saved
file), none asserts source text; they are sleep-timed (up to 2.2 s in one test), which is slow but was
stable here.

### L5 (minor) A hub string that is not a URL reaches the terminal unescaped

src/daemon/hub-link.ts:217 (`/^https?:\/\/\S+$/`), src/cli/tui/render.ts `hubHost`, src/cli/tui/tui.ts:440, :434.

`\S+` accepts control bytes (ESC is not white space). `hubHost` returns the raw string when `new URL`
throws, and `say(\`Logging in to ${c.hub}\`)` prints it raw; `MESH_HUB` is not checked at all. The source
is the person's own file or environment, so this is hardening, not an exploit. Fix: accept a hub only
when `new URL(hub)` parses with protocol http(s) (in hub-link and for `envHub` in `loginCase`), and
print `url.origin`.

### L6 (nit) Two SIGINT handlers and two cancel races for one controller

src/cli/tui/tui.ts:443-454 and src/cli/login.ts:266-279 each add a process SIGINT listener and each race
the login against the same abort. Both are removed correctly (checked: count back to the start value
after success, failure and cancel). One owner is enough: keep the handler in `runLogin` (it must cover
a `login` function that is not `loginAndSave`) and let `loginAndSave` only pass the signal on.

### L7 (nit) deviceLogin adds one abort listener per poll and never removes it

src/cli/login.ts:176-179. `{ once: true }` removes it only on abort; a 15 min device login at a 5 s
interval leaves 180 closures on the signal. No warning is printed on Node 24 (checked with 12), so this
is tidiness: `removeEventListener` when the timer fires.

### L8 (nit) Keys typed while away answer "Press any key" at once

src/cli/tui/tui.ts:373-382, :470-471. During a browser or device wait stdin is paused in cooked mode;
whatever was typed is still in the tty buffer and is read the moment `anyKey` turns raw mode on, so the
result line can flash by. The status line still shows it after the return. Fix, if wanted: drain stdin
(read and drop for one tick) before waiting for the key.

### L9 (nit) README names one of the two "no login" sources

README.md:42 says "credentials.json names a hub but holds no login"; howto.md:92 adds `MESH_HUB`, which
is what the code does (`envHub`, also with no credentials file at all). Add "(or `MESH_HUB`)" to the
README sentence. A credentials.json that is not JSON and names no hub gives no notice at all
(`namedHub` undefined, no `MESH_HUB`): worth one clause in howto.md, since the daemon is logged out then.

## Checked and found in order

- **`mesh login` unchanged.** Compared hub-commands.ts at 9d784c4 with `loginAndSave` without `cancel`:
  same `ask` and `readLine` (same readline options, same catch to ""), same paste rule, same token
  fallback to MESH_TOKEN, same `login()` arguments (the raw hub), same saved object and file mode, same
  output line, same nickname path (`r.hub` equals the old `hub.replace(/\/+$/, "")`). No SIGINT
  listener, no race, `choose` and `signal` absent. The 13 existing `mesh login` tests pass.
- **Terminal state on the normal paths.** `runLogin` reuses `shutdown`/`resume`/`anyKey` of RL-33: timers
  stopped, data and resize listeners off, alt screen left, raw off, stdin paused; all restored on return;
  an in-flight refresh does not draw while away (`paused`). Ctrl+C at a readline prompt (raw) goes
  through `rl.on("SIGINT")`, Ctrl+C with no prompt through the process handler; both cancel only the
  login. No SIGINT listener is left after success, failure or cancel.
- **Daemon.** `loginHub` is additive in `GET /local/status` and set only in team mode with no usable
  credentials. `HubLink.credentials()` no longer throws on a file that is not JSON. Before, the first
  call threw and later calls returned the previous login (the mtime was stored before the parse); now
  the link is `not-logged-in`, the stream is aborted and `enqueue` skips the outbox, the same as for a
  schema-invalid file before. `saveCredentials` writes atomically, so only a hand-edited file gets
  there. No caller depends on the throw.
- **Security.** credentials.json is written by the unchanged `saveCredentials` (0600, dir 0700; seen on
  disk). The hub's token is never printed. The typed token is echoed at `Token for …:`, as `mesh login`
  has always done; not new, but now it also lands in the scrollback behind the list.
- **Docs.** The notice texts, the key, the order above the update line, "on every panel", the 70 column
  short form and the return sequence match the code and the pty runs, except L9. "Ctrl+C cancels" is
  true only once L1 and L2 are fixed.
