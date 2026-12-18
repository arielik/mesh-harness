# Plan: start the TUI inside tmux, and open new Claude sessions from it (RL-56)

Status: approved, revision 2, 2026-12-18 (owner answered the open questions: `N`; no `workspaceRoots` rows). Written against 0.1.74 (`5d632e9`); main is at 0.1.75 since (RL-55 is the aide follow-ups), so the labels are RL-56 and 0.1.76. No code is changed by
this plan. Target release: 0.1.76 (the next free patch version at tag time). `RL-56` is a working
label: the real number is the next free `RL-N` when the spec is first committed to `main`.

This plan is self-contained: an agent needs only this file and the code it names. Each work package
(section 7) lists the files it owns, so several agents can work at once without editing the same file.

## Summary

Two annoyances today:

1. `mesh` (the TUI) works fully only when started inside tmux. Started from a plain shell, Enter
   on a session answers "not inside tmux; run: tmux attach …" and the person has to set tmux up by
   hand.
2. The TUI can only show and jump to sessions that already exist. Starting a new Claude session means
   leaving the TUI, making a tmux session or window, `cd`, and typing `claude`.

What we build:

- **F1, auto-tmux.** `mesh` started outside tmux puts itself in tmux: it creates (or reuses) the
  tmux session `mesh`, runs the TUI in its window `mesh`, and attaches the terminal to it. Inside
  tmux, or when tmux is missing, or when the person opts out, nothing changes.
- **F2, new session.** In the TUI, `N` opens a folder picker rooted at the TUI's working folder.
  The person picks a folder (filter by typing, go into or up a folder with → and ←), presses Enter,
  and mesh creates a tmux session named `<folder>-<random>` whose only window runs `claude` in that
  folder, registers it with the daemon so it shows in the list at once, and switches the terminal to
  it. `prefix + m` comes back to the TUI. The same action is a CLI command, `mesh new [folder]`.

## Decisions (settled; implementers do not reopen them)

| # | Decision | Why |
|---|---|---|
| D1 | F1 lives in the `tui` command only (plain `mesh`, `mesh tui`, `mesh -o …`). `mesh run` already creates its own tmux session and is not changed. | Smallest change; `run` already handles tmux. |
| D2 | F1 uses the **default tmux server** and session name **`mesh`**, window name **`mesh`**: the same names `mesh run` uses (`src/cli/mesh-commands.ts` `runCommand`, `sessionName = a.str("session") ?? "mesh"`, first window `mesh` running `… tui`). | One place for the person's sessions; `mesh run` and the TUI land in the same session. |
| D3 | F1 attaches by **replacing the process** with `tmux attach-session` through the existing `reexec` (`src/cli/reexec.ts`), which falls back to a child with the terminal inherited on Node without `process.execve`. | Same pid and terminal, no wrapper process; the fallback already exists and is tested. |
| D4 | F1 opt-outs: the flag `--no-tmux`, the env `MESH_TMUX=off`, and the `daemon.json` key `tuiTmux: false` (default `true`). Any one of them turns F1 off. | Same pattern as `MESH_UPDATE_CHECK=off` / `updateCheck: false`. |
| D5 | The new-session key is **`N`** (shift-n). `n` stays "next step". Owner confirmed 2026-12-18. | `n` is taken (`tui.ts`, `key === "n"` → `client.next`) and is in the hints line and docs; remapping it breaks muscle memory. |
| D6 | F2 makes **one tmux session per new Claude session** (not a window in session `mesh`), named `<slug>-<rand4>` (section 4.2). | The person asked for it; it also keeps the `mesh` session's window list short. |
| D7 | F2 accepts **any folder**, not only git checkouts. Git checkouts are marked in the picker. | The person picks folders; `mesh run`'s `resolveRepo` rejects non-checkouts, so F2 does not go through `resolveRepo`. |
| D8 | F2 starts **Claude Code only** (`MESH_CLAUDE_BIN` or `claude`), with no prompt, no step, no model flag. OpenCode, steps, models and labels stay with `mesh run`. | Keeps the picker one keystroke; `mesh run` covers the rest. |
| D9 | F2 runs on **the TUI's own tmux server** (`serverFromEnv(env.TMUX)`); outside tmux (F1 off) it uses the default server, does not switch, and says how to attach. | `jumpToPane` only works on the client's own server. |
| D10 | The shared start logic lives in one function, `startFolderSession`, used by both the TUI and `mesh new`. | One code path, testable without a terminal. |

## 1. What exists today (0.1.74), with evidence

| Fact | Where |
|---|---|
| F-1 `mesh` with no arguments runs the `tui` command; `-o`/`--columns` are routed to it too. Any other leading flag is not. | `src/cli/commands.ts` `dispatch` (`fallback = commands.find((c) => c.name === "tui")`) |
| F-2 The `tui` command parses `--columns`, loads `daemon.json` (`loadConfig`), and calls `runTui(new DaemonClient(config), opts)`; `opts.env` is the process env, `opts.argv` is `selfArgv()`, `opts.reexec` replaces the process. | `src/cli/mesh-commands.ts` `tuiCommand` (`name: "tui"`) |
| F-3 `runTui` throws "the mesh TUI needs a terminal" when stdin or stdout is not a TTY. | `src/cli/tui/tui.ts` `runTui` |
| F-4 Jump: `jump()` refuses when `TMUX` is unset ("not inside tmux; run: tmux … attach"), refuses a pane on another server, else `jumpToPane` (`switch-client`, `select-window`, `select-pane`). | `src/cli/tui/tui.ts` `jump`, `jumpFailText`; `src/mux/tmux.ts` `jumpToPane` |
| F-5 tmux adapter: `newSession(session, WindowSpec)` (detached, `-x 220 -y 50`, returns the pane id), `newWindow`, `hasSession` (exact match `=name`), `bindReturnKey(session, key)` (server-wide `prefix + key` → `switch-client -t =<session>:0`), `paneSocket`, `tmuxVersion`, `serverFromEnv`. `WindowSpec` = `{name, cwd, argv, env?}`, argv run without a shell, env as `-e K=V`. There is no list-windows helper and no attach helper. | `src/mux/tmux.ts` |
| F-6 `mesh run` creates session `mesh` with window `mesh` running `[...c.self, "tui"]`, binds `prefix + m`, then one window per repo running `claude <prompt?> -n <label> …`; it registers each pane with `DaemonClient.launch({pane, cwd, name, tmuxSocket})` so the list shows it before Claude's first hook; it warns when the folder is not trusted (`folderTrusted(dir, claudeStatePath(...)) === false`). | `src/cli/mesh-commands.ts` `runCommand` |
| F-7 `reexec(argv, env)` replaces the process (Node ≥ 22.15) or runs a child with the terminal inherited and resolves its exit code; `checkReexecReady` refuses while stdin is raw or has listeners. | `src/cli/reexec.ts` |
| F-8 TUI keys taken on the sessions panel: `a c d g j k l L m n o p q r s t T x`, `u`/`y` in panels, Ctrl+R. Free: `N` among others. Panels (`o`, `m`, `p`, `g`, `T`) each close the others before opening (`closeAide()`, `closeMachines()`, `closePulses()`, `goals = undefined`, `offersOpen = false`). | `src/cli/tui/tui.ts` `onData` |
| F-9 The sessions hints line is one string in `render()`: `⏎ jump · s say · a autopilot · L labels · n next step · c columns · o offers · …`. Panels have a `*_FOOTER` constant and a `render<Panel>` function returning exactly `height` lines. | `src/cli/tui/render.ts` |
| F-10 `daemon.json` is a zod schema with defaults (e.g. `workspaceRoots: z.array(z.string()).default([])`). | `src/protocol/config.ts` |
| F-11 Tests drive tmux through a fake `Runner` (`src/mux/tmux.test.ts`) or a real server on a named socket (`socketName`, `tmux -L`). | `src/mux/tmux.test.ts`, `spikes/` |
| F-12 tmux turns `.` and `:` in a session name into `_`; `-t =name` matches exactly. | tmux 3.4 manual |
| F-13 A tmux server keeps the environment it started with; a session created later by `tmux new-session` gets the server's global environment, not the caller's, except variables named with `-e`. | tmux manual, `new-session -e` |

## 2. Goals and non-goals

Goals:
- G1 `mesh` from a plain terminal lands in a working TUI inside tmux, with jump and `prefix + m` working, without the person typing any tmux command.
- G2 From the TUI, a new Claude session in a chosen folder takes `N`, a few keys, Enter.
- G3 The new session shows in the list at once (before Claude's first hook), and `prefix + m` brings the person back.
- G4 Nothing changes for a person already in tmux, except the new `N` key.

Non-goals (this release):
- Starting OpenCode, a step, a prompt or a model from the picker (use `mesh run`).
- A folder picker that searches the whole disk, or remembers recent folders (see Later).
- Changing `mesh run`, `mesh aide`, or the daemon's own tmux use.
- Windows support (mesh already needs tmux for jump).

## 3. F1: auto-tmux at TUI start

### 3.1 Decision function (pure)

New file `src/cli/tui-tmux.ts`:

```ts
export type TmuxStart =
  | { kind: "run" }                          // run the TUI here, as today
  | { kind: "run"; notice: string }          // run here and show this status line once
  | { kind: "bootstrap"; session: string };  // put the TUI in tmux and attach

export function tmuxStartDecision(i: {
  env: Record<string, string | undefined>;
  isTTY: boolean;               // stdin and stdout are both TTYs
  noTmuxFlag: boolean;          // --no-tmux was given
  configOn: boolean;            // daemon.json tuiTmux (default true)
  tmuxAvailable: boolean;       // tmuxVersion() returned a value
  session?: string;             // --session NAME, default "mesh"
}): TmuxStart;
```

Rules, in this order (first match wins):

| # | Condition | Result |
|---|---|---|
| 1 | `env.TMUX` set and non-empty | `run` (already inside tmux) |
| 2 | `!isTTY` | `run` (`runTui` then gives its usual "needs a terminal" error) |
| 3 | `noTmuxFlag`, or `env.MESH_TMUX === "off"`, or `!configOn` | `run` |
| 4 | `env.MESH_TUI_TMUX === "1"` (we already bootstrapped once and still have no `TMUX`) | `run` with notice `"started by mesh in tmux, but TMUX is not set; jump needs tmux"` (loop guard) |
| 5 | `!tmuxAvailable` | `run` with notice `"tmux not found: jump and N (new session) need it; install tmux, or hide this with mesh --no-tmux"` |
| 6 | otherwise | `bootstrap` with `session ?? "mesh"` |

### 3.2 Bootstrap (side effects)

`bootstrapTmux(o: { session: string; cwd: string; self: readonly string[]; tuiArgs: string[]; env; runner?; reexec })` in the same file:

1. `created = !(await hasSession(session))` on the default server.
2. If `created`: `newSession(session, { name: "mesh", cwd, argv: [...self, "tui", ...tuiArgs], env: { MESH_TUI_TMUX: "1", PATH: env.PATH } })`, then `bindReturnKey(session, "m")`.
3. Else, if the session has no window named `mesh` (new helper `listWindows`, section 6.1): `newWindow(session, <same spec>)`. If it has one, leave it (do not start a second TUI).
4. Replace the process: `reexec(["tmux", "attach-session", "-t", "=<session>:mesh"], env)`. `tmux` is looked up on `PATH` by `execve`'s caller: resolve it first with the same lookup `reexec` uses, or pass the absolute path from `command -v tmux` (implementer's choice; test both "found" and "not found").
5. If any tmux call in steps 1–3 fails, do not attach: print `mesh: could not start tmux (<stderr>); running without it` to stderr and fall back to running the TUI in place (`kind: "run"`). F1 must never make `mesh` fail to open.

`self` is `c.self` (`[process.execPath, script]`, absolute paths), so the TUI in tmux does not depend on `PATH`. `tuiArgs` are the `tui` arguments minus `--no-tmux` and `--session` (e.g. `--columns …` is kept).

Detaching (`prefix + d`) returns the person to their shell; `mesh` again re-attaches to the same TUI (step 3 finds window `mesh`).

### 3.3 Wiring

- `tuiCommand` (`src/cli/mesh-commands.ts`): accept `--no-tmux` and `--session NAME` (add `"session"` to `parseArgs`' value list). Before `runTui`, call `tmuxStartDecision`; on `bootstrap` call `bootstrapTmux` and return its exit code; on `run` with a notice, pass it as `opts.initialStatus` (new optional field of `TuiOptions`, shown as the first status line).
- `dispatch` (`src/cli/commands.ts`): route a leading `--no-tmux` to the `tui` fallback, as it does for `-o`/`--columns` (so `mesh --no-tmux` works).
- `src/protocol/config.ts`: add `tuiTmux: z.boolean().default(true)` to the daemon config schema; `mesh setup --tui-tmux on|off` sets it (same shape as `--update-check on|off`); `mesh status` prints `tui tmux: off (…)` only when off.
- `TUI_USAGE`: document `--no-tmux`, `--session NAME`, `MESH_TMUX=off`.

## 4. F2: open a new Claude session from the TUI

### 4.1 Shared start function

New file `src/cli/new-session.ts`:

```ts
export interface FolderEntry { name: string; path: string; git: boolean }

/** Subfolders of dir: no dot-folders unless showHidden, directories only (symlinks to directories count),
 *  sorted case-insensitively, at most 500. Throws the readdir error message. */
export function listFolders(dir: string, o?: { showHidden?: boolean }): FolderEntry[];

/** "<slug>-<rand4>": slug = basename with every char outside [A-Za-z0-9_-] turned into "-", runs of "-" collapsed,
 *  trimmed of "-", cut to 24 chars, "session" when empty; rand4 = 4 chars of [a-z0-9] from node:crypto randomInt. */
export function sessionNameFor(folder: string, rand?: () => string): string;

export interface StartFolderResult {
  session: string;          // tmux session name
  pane: string;             // "%12"
  listed: boolean;          // DaemonClient.launch succeeded
  untrusted: boolean;       // Claude will ask the folder-trust question first
}

export async function startFolderSession(o: {
  dir: string;                                  // absolute, must be an existing directory
  server: TmuxServer;                           // the TUI's server, or {} for the default
  env: Record<string, string | undefined>;
  claudeBin: string;                            // env.MESH_CLAUDE_BIN || "claude"
  daemon?: Pick<DaemonClient, "launch">;        // absent when mesh is not set up
  runner?: Runner;
  rand?: () => string;
}): Promise<StartFolderResult>;
```

`startFolderSession` does, in order:

1. `stat(dir)`: not a directory → throw `"<dir> is not a folder"`.
2. Pick the name: `sessionNameFor(dir)`; while `hasSession(name, server)`, pick again, at most 5 tries, then throw `"could not find a free tmux session name for <dir>"`.
3. `newSession(name, { name: slug, cwd: dir, argv: [claudeBin, "-n", basename(dir)], env: passEnv(env) }, server)`.
   `passEnv` copies `PATH` and every `MESH_*` variable except `MESH_TUI_TMUX`, `MESH_UPGRADED_FROM`, `MESH_STEP` and `MESH_AUTOPILOT` (F-13: otherwise the session gets the tmux server's old environment; a stale `PATH` can run the wrong Node or Claude). No other variable is copied: `-e` values are visible in `ps`.
4. If `daemon`: `launch({ pane, cwd: dir, name: basename(dir), tmuxSocket: await paneSocket(pane, server) })`; a failure sets `listed: false`, never throws.
5. `untrusted = folderTrusted(dir, claudeStatePath(env, env.HOME)) === false` (the same check `mesh run` uses).

It does **not** switch the client; the caller does (the TUI uses `jumpToPane`; `mesh new` uses it unless `--no-switch`).

The session's window is not named `mesh` and `bindReturnKey` is not called again: `prefix + m` is a server-wide binding to `=mesh:0` made by F1 or `mesh run`. If session `mesh` does not exist on that server (F1 off), the TUI status line omits the "prefix + m" hint.

### 4.2 Naming examples

| Folder | Session |
|---|---|
| `/home/a/src/mesh-harness` | `mesh-harness-k3x9` |
| `/home/a/src/vpp.plugin` | `vpp-plugin-0q7a` |
| `/home/a/src/My Project (old)` | `My-Project-old-p2m4` |
| `/` | `session-8d1z` |

### 4.3 CLI: `mesh new`

```
usage: mesh new [folder] [--no-switch]
Start Claude Code in a folder (default: here) in a new tmux session named <folder>-<random>,
and switch to it when this terminal is in tmux.
```

New `newCommand(c: CliEnv)` in `src/cli/new-session.ts`, registered next to `runCommand`. Folder: resolved against `c.cwd`, `~` expanded. Output:
`Started claude in <dir> as tmux session "<name>" (<pane>).` then, when not switched, `Attach with: tmux attach -t <name>`; when untrusted, the same trust line `mesh run` prints. Exit 1 on errors with the message; exit 2 on usage errors.

### 4.4 TUI: the picker panel

**Open/close.** `N` on any panel opens the "new session" panel (closing the others like `o`, `m`, `p` do). `N` or Esc closes it. While a prompt or confirm line is open, `N` is ordinary input.

**State** (in `runTui`):

```ts
let newPanel: { root: string; dir: string; entries: FolderEntry[]; filter: string; cursor: number; error?: string } | undefined;
```

`root` = the TUI's working folder (`process.cwd()`, passed as `opts.cwd`; under F1 the window's `-c cwd` keeps it). `dir` starts at `root`.

**Rows** (pure function `newPanelRows(state) → Row[]` in `render.ts`):
1. `.  start here (<basename(dir)>)` — always first.
2. `..` — when `dir !== "/"`.
3. One row per entry of `listFolders(dir, { showHidden: filter.startsWith(".") })` whose name contains `filter` (case-insensitive), with ` git` marked dim on the right for checkouts.

**Keys:**

| Key | Effect |
|---|---|
| printable char | append to `filter`, cursor to the first folder row (row 3) when there is one, else row 1 |
| Backspace | delete the last char of `filter`; with an empty filter, go up (same as ←) |
| ↑ / ↓ (also Ctrl+P / Ctrl+N) | move the cursor (`j`/`k` are filter text here, not movement) |
| → or Tab | on a folder row: `dir = that folder`, filter cleared, cursor 0. On `..`: go up. On `.`: nothing |
| ← | `dir = dirname(dir)` (stops at `/`), filter cleared, cursor on the folder we came from |
| Enter | on `.`: start in `dir`. On a folder row: start in that folder. On `..`: go up |
| Esc or `N` | close the panel |

**Start (Enter).** Status `starting claude in <dir>…`, draw, then `startFolderSession({ dir, server: serverFromEnv(env.TMUX) ?? {}, env, claudeBin, daemon: client, runner })`. On success: close the panel, `refresh()`, and when `TMUX` is set call `jumpToPane(pane, server)` (no `leave`/`enter`: `switch-client` leaves the TUI running in its own window). Status after:
- switched: `started <name> in <dir>; prefix + m comes back` (omit the hint when session `mesh` does not exist),
- not in tmux: `started <name> in <dir>; attach with: tmux attach -t <name>`,
- `untrusted`: add ` · Claude asks whether you trust this folder first`.
On failure: keep the panel open, status = the error message.

**Render.** `renderNewSession(v)` in `render.ts`, exactly `height` lines like the other panels: header, a title line `New Claude session in: <dir>` (path shortened with `~`), a filter line `filter: <text>▏`, the rows (scrolled to keep the cursor visible), `panelFooter(v, NEW_FOOTER)` with

```
NEW_FOOTER = "⏎ start · → open · ← up · type to filter · N or Esc back"
```

**Hints.** The sessions hints line gains `N new` right after `⏎ jump`. It is cut to the width already.

## 5. Requirements

| Id | Requirement |
|---|---|
| REQ-AT-1 | Outside tmux, on a TTY, with tmux installed and no opt-out, `mesh` ends attached to window `mesh` of tmux session `mesh` running the TUI. |
| REQ-AT-2 | Run again after detaching, `mesh` attaches to the existing TUI window and does not start a second TUI. |
| REQ-AT-3 | Session `mesh` exists without a `mesh` window (e.g. the person closed it): a `mesh` window running the TUI is added, then attached. |
| REQ-AT-4 | Inside tmux, behaviour is unchanged (no tmux call at start). |
| REQ-AT-5 | `--no-tmux`, `MESH_TMUX=off`, or `tuiTmux: false` each keep today's behaviour. `mesh --no-tmux` is routed to the TUI. |
| REQ-AT-6 | tmux not installed: the TUI runs in place and shows the notice of rule 5 once. |
| REQ-AT-7 | Any tmux failure during bootstrap: one stderr line, the TUI runs in place, exit code is the TUI's. |
| REQ-AT-8 | The TUI in tmux runs with the same node and script (`c.self`), the same `--columns`, and `MESH_TUI_TMUX=1`. |
| REQ-NS-1 | `N` opens the picker rooted at the TUI's working folder; Esc/`N` close it; it closes other panels. |
| REQ-NS-2 | The picker lists `.`, `..` (not at `/`), and non-hidden subfolders sorted case-insensitively, git checkouts marked, at most 500; typing filters; a filter starting with `.` shows hidden folders. |
| REQ-NS-3 | → / Tab / Enter-on-`..` / ← / Backspace-on-empty navigate as in section 4.4. |
| REQ-NS-4 | Enter starts Claude in the chosen folder in a new tmux session named per section 4.1 on the TUI's server, never reusing an existing name. |
| REQ-NS-5 | The new session is registered with the daemon (`launch`) and appears in the list on the next refresh; a failed registration is not an error. |
| REQ-NS-6 | Inside tmux the client switches to the new session; `prefix + m` returns when session `mesh` exists. |
| REQ-NS-7 | The session gets `PATH` and the allowed `MESH_*` variables of the TUI, nothing else, through `-e`. |
| REQ-NS-8 | A readdir error shows in the panel as status; the panel stays usable (← still works). |
| REQ-NS-9 | `mesh new [folder] [--no-switch]` does the same from the shell, with the output of section 4.3. |
| REQ-NS-10 | The sessions hints line names `N new`; `n` keeps its meaning. |

## 6. Interfaces to add (contracts between work packages)

### 6.1 `src/mux/tmux.ts` (WP-1)

```ts
/** Window names of a session (`list-windows -t =<session>: -F #{window_name}`); [] when it fails. */
export async function listWindows(session: string, o?: TmuxOpts): Promise<string[]>;
/** argv to attach this terminal to a session's window: ["tmux", ...base(o), "attach-session", "-t", "=<session>:<window>"]. */
export function attachArgv(session: string, window: string, o?: TmuxServer): string[];
```

Export both from `src/mux/index.ts`. Nothing else in `tmux.ts` changes.

### 6.2 `src/cli/new-session.ts` (WP-2)

`listFolders`, `sessionNameFor`, `startFolderSession`, `StartFolderResult`, `FolderEntry`, `newCommand` (section 4). Export from `src/cli/index.ts` as the other commands are.

### 6.3 `src/cli/tui-tmux.ts` (WP-3)

`tmuxStartDecision`, `bootstrapTmux`, `TmuxStart` (section 3).

### 6.4 `TuiOptions` (WP-4 owns; WP-3 only sets the fields)

```ts
initialStatus?: string;   // F1 notice, shown as the first status line
cwd?: string;             // root of the N picker; default process.cwd()
startFolder?: typeof startFolderSession; // tests inject a fake
```

## 7. Work breakdown (parallel)

Dependency: WP-1 and the signatures of section 6 come first; with the signatures fixed, WP-2, WP-3 and WP-4 can start at once against them (stubs or fakes), and WP-5 at any time. Each package ships with its tests; `pnpm check` (lint, typecheck, boundaries, test, build) must pass, so the `.dependency-cruiser.cjs` rules hold (`cli` may import `mux`; nothing new imports `daemon`, `store` or `hub`).

| WP | Owner files (only these) | Work | Tests |
|---|---|---|---|
| WP-1 mux | `src/mux/tmux.ts`, `src/mux/index.ts`, `src/mux/tmux.test.ts` | `listWindows`, `attachArgv` | fake `Runner`: args built, empty on failure; one real-tmux test on a `-L` socket for `listWindows` if the suite has tmux |
| WP-2 start | `src/cli/new-session.ts` (new), `src/cli/new-session.test.ts` (new), `src/cli/index.ts` (export + register `newCommand` in the command list where `runCommand` is) | section 4.1–4.3 | `sessionNameFor` table of 4.2 with a fixed `rand`; `listFolders` on a temp tree (hidden, symlink, file, `.git` mark, 500 cap, sort); `startFolderSession` with a fake runner: collision retry, 5-try failure, `-e` set exactly (REQ-NS-7), `launch` failure → `listed: false`; `mesh new` output and exit codes |
| WP-3 auto-tmux | `src/cli/tui-tmux.ts` (new), `src/cli/tui-tmux.test.ts` (new), `src/cli/mesh-commands.ts` (`tuiCommand` and `TUI_USAGE` only), `src/cli/commands.ts` (`dispatch` `--no-tmux` route) + its test, `src/protocol/config.ts` (`tuiTmux`), `mesh setup --tui-tmux` and `mesh status` lines | section 3 | the decision table of 3.1 row by row; `bootstrapTmux` with a fake runner and a fake `reexec`: created / reused window / added window / tmux failure falls back (REQ-AT-1..3, 7, 8); `dispatch(["--no-tmux"])` reaches `tui` |
| WP-4 TUI | `src/cli/tui/tui.ts`, `src/cli/tui/render.ts`, `src/cli/tui/tui.test.ts`, `src/cli/tui/render.test.ts` (+ snapshot update) | section 4.4, `TuiOptions` fields of 6.4, hints line | `newPanelRows` (filter, hidden, `..` at `/`); key handling with an injected `startFolder` fake and a temp folder tree: navigate, filter, Enter starts with the right `dir`, error keeps panel open, `n` still calls `next`; render snapshot of the panel at 80×24 |
| WP-5 docs | `docs/specs/RL-56.md` (new spec in the repo's spec format, from sections 3–5), `docs/guide/howto.md` and `docs/guide/first-run.md` (start `mesh` from any terminal; `N`; `mesh new`), `README.md` key list | docs | the repo's docs tests (`test/docs-*.test.ts`) if they check key lists |

Release (after all WPs merge): bump `package.json` to 0.1.76, add `"tui-tmux"` and `"new-session"` to `CLI_FEATURES` (`src/cli/commands.ts`), and follow the repo's usual release steps. No hub change: the hub is not touched, so daemons can roll out alone.

## 8. Acceptance (manual, on a real machine, after the automated tests pass)

1. In a terminal with no tmux running: `mesh` → the TUI shows inside tmux session `mesh` (`tmux ls` from another terminal shows it). `prefix + d`, then `mesh` again → the same TUI, no second `mesh` window.
2. `MESH_TMUX=off mesh` and `mesh --no-tmux` → the TUI in place, as before.
3. In the TUI: `N`, type part of a folder name, Enter → the terminal shows Claude starting in that folder; `tmux ls` shows `<folder>-xxxx`; `prefix + m` → back in the TUI, where the new session is listed.
4. `N`, →, into a subfolder, ←, back; Enter on `.` → Claude in the TUI's own folder.
5. `N` on an untrusted folder → Claude's trust question is the first thing shown, and the status line said so.
6. `mesh new ../somewhere --no-switch` from a shell → prints the session name and the attach line.
7. `n` on a session still looks for a ready step.

## 9. Risks

| Risk | Mitigation |
|---|---|
| A tmux server started long ago has a stale environment (old `PATH`, e.g. Node 18 first in `PATH`), so the new Claude or the TUI runs the wrong binaries. | TUI argv uses absolute `c.self`; new sessions get `PATH` and `MESH_*` via `-e` (REQ-NS-7, REQ-AT-8). |
| A bootstrap loop (TUI in tmux re-bootstraps). | Rule 1 (`TMUX` is set inside tmux) and rule 4 (`MESH_TUI_TMUX=1`). |
| `execve` missing on Node 22.13/22.14. | `reexec`'s child fallback (D3). |
| Person attached to session `mesh` from two terminals: both see the same TUI. | Accepted; it is how tmux sessions work. |
| `bindReturnKey` is server-wide and points at `=mesh:0`; window 0 may not be the TUI if the person reordered windows. | Unchanged from `mesh run` today; out of scope. |
| Big folders (thousands of subfolders) slow the picker. | 500-entry cap; `listFolders` reads one level only. |

## 10. Owner answers (2026-12-18)

1. Key: `N`; `n` stays "next step" (D5 is final).
2. The picker does not list `workspaceRoots`; it stays in Later.

## 11. Later

- Recent folders at the top of the picker (stored in `<stateDir>`).
- Picker options before Enter: `--agent opencode`, model, labels, a first prompt (reuse `mesh run` logic).
- A git worktree per new session.
- Close/kill a session started this way from the TUI.
