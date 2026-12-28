# The aide

The aide is a Claude Code session in your terminal that answers questions about your mesh. It reads
the same views as the [status reads](status.md) (attention, stuck, runs, audits and the others) and
keeps short notes between sessions. It has only mesh's read tools: it cannot run a command, change
a file or make a decision for you. When an answer needs an act, the aide gives you the command.

- [Start it](#start-it)
- [What the aide can and cannot do](#what-the-aide-can-and-cannot-do)
- [Status and notes](#status-and-notes)
- [In the aide's terminal](#in-the-aides-terminal)
- [The aide in tmux](#the-aide-in-tmux)
- [Limits you must know](#limits-you-must-know)
- [Cost](#cost)

## Start it

```
mesh up            # the daemon must run on this machine
mesh aide          # starts the aide in this terminal
```

`mesh aide` needs Claude Code 2.1.314 or newer (`mesh doctor` tells you). It asks the daemon for a
ticket, then starts Claude Code with mesh's settings, mesh's tools and the aide's charter. When
Claude Code exits, `mesh aide` exits with its code. Only one aide runs on a machine at a time: a
second `mesh aide` stops with `an aide runs already` and tells you its pid.

The aide runs in a folder. By default this is an empty folder of its own
(`~/.local/share/mesh/aide-home`, or `$XDG_DATA_HOME/mesh/aide-home`). To start it in another folder,
for example a checkout, use `--dir`:

```
mesh aide --dir ~/src/payments-api
```

You can also set the folder in `daemon.json` as `"aide": {"cwd": "/abs/path"}`. The folder must be an
absolute path that exists, and not inside mesh's state or config folder.

The first time Claude Code opens a folder, it shows its trust dialog. Answer it as for any folder;
the aide waits up to 10 minutes for its start.

## What the aide can and cannot do

| The aide can | The aide cannot |
|---|---|
| read the views of the status reads (`aide_read`) | run a shell command or a program |
| keep notes for its next session (`aide_notes`) | write or edit a file |
| propose a standing instruction, which waits for your `y` | read the web or fetch a URL |
| tell you the command that does an act | start a subagent, use a skill or use a slash command |
| read a file in its folder that you name | take a step, receive a message or a step offer |
| use the tools of a pack that you added | make a decision of yours (below) |

The aide never makes these decisions, and it does not ask a session to make them. It gives you the
command, and you run it. The aide's text has the same list.

| Decision | Your command |
|---|---|
| approve, edit or reject a hub draft | not on this hub yet; the person's own review |
| accept, mute or set `auto` on a coordinator entry | not on this hub yet; the person's own review |
| pass or reject a gate | `mesh step approve <step>`, `mesh step reject <step> --reopen a,b` |
| approve, revise or replan a plan | `mesh goal approve <goal>`, `mesh goal revise <goal> <comment>`, `mesh goal replan <goal>` |
| resume or park a step | `mesh step resume <step>`, `mesh step park <step> <reason>` |
| drop a goal | `mesh goal drop <goal>` |
| answer a hub question | `mesh answer <question id> <text>` |
| a debrief decision or a spot check | `mesh debrief <step>` |
| a stage decision | `mesh decide <review-step> <fp> accepted\|deferred\|dismissed --reason <text>` |
| an overrule | the dashboard |
| resolve, sink or retarget items | `mesh items resolve ...`, `mesh items sink ...`, `mesh items retarget ...` |
| accept or decline an offer | `mesh accept <step>`, `mesh decline <step>` |
| a consent or policy (`accept`, `teamOffers`, `remoteStop`, `shareSessions`) | `mesh setup --accept ... \| --team-offers ... \| --remote-stop ... \| --share-sessions ...` |
| the aide's own config and packs | `mesh aide pack add\|rm ...` |
| fleet pause or resume | `mesh fleet pause\|resume` |
| decider suspend or lift | `mesh decider suspend\|lift ...` |
| pulse add, update or remove | `mesh pulse add\|update\|rm ...` |
| profile, preset, topic and roster writes | `mesh profile ...`, `mesh preset ...`, `mesh topic ...`, `mesh agent ...` |
| login, logout, upgrade, tokens | `mesh login`, `mesh logout`, `mesh upgrade`, `mesh hub token` |

A standing instruction is a rule the aide follows in every later session. The aide can only propose
one, when you ask for it. It is not in force until you keep it with `mesh aide notes --confirm`.

## Status and notes

`mesh aide status` prints the aide's state, and `mesh aide notes` prints its notes and the standing
instructions that it proposed or that you kept.

```
mesh aide status            # state terminal · pid 4242 · since 09:12 · ctx 41k · 7 turns today · packs: none
mesh aide status --json
mesh aide notes             # the standing instructions and the notes
mesh aide notes --confirm 3 # shows i3 and asks: Keep this standing instruction? [y/N]
mesh aide notes --reject 3  # deletes i3, no question
```

`mesh ls` marks the aide's session `[aide]`. To add a pack (more tools for the aide), use
`mesh aide pack add <dir>`; see "Writing a pack" below when it is there.

A change of the charter or of a pack reaches the aide at its next start.

## In the aide's terminal

- `/clear`, `/compact` and `/exit` do not work: slash commands are off. To end the aide, press
  Ctrl+C or Ctrl+D, as in any Claude Code session.
- A line that starts with `!` runs a shell command in the aide's folder, as you. This is your own
  shell, not the aide's: the aide cannot do it.

## The aide in tmux

The daemon can run the aide for you, in the tmux window `aide` of the tmux session `mesh-aide`. You
then ask it from the terminal UI or from a shell, and you do not keep a terminal open for it.

**Its own session.** The aide has its own tmux session, `mesh-aide`, so the daemon does not touch your
other sessions. It adds no window to them and binds no key. Enter on the aide row in `mesh` (or
`mesh aide`) switches to the aide's window, and `prefix + L` takes you back. When the aide's window
closes and it was the only window, tmux removes the session `mesh-aide`; the next start makes it
again. When mesh restarts or stops the aide while you look at it, mesh moves you back to the session
you came from. When Claude exits by itself (a crash, Ctrl+C, `/exit`), tmux moves you to the most
recently active of your other sessions, which may not be the one you came from. After the aide
restarts or stops, `prefix + L` has no last session until you go to the aide again.

Releases 0.1.66 to 0.1.69 opened the aide's window in the session `mesh`. The next restart or stop
closes such a window, and the new one opens in `mesh-aide`. Those releases may also have bound
`prefix + m` on your tmux server: `tmux unbind-key m` removes it (`mesh run` binds it too).

**Turn it on.**

```
mesh setup --aide on                      # the folder is the aide's own empty folder
mesh setup --aide on --aide-dir ~/notes   # or a folder that you trust
mesh setup --aide-model <model>           # a model for the aide; --aide-model "" removes it
mesh setup --aide-scope machine           # this machine has its own aide (default: person)
mesh setup --aide off
```

`mesh setup --aide on` tells you what the aide does and what it costs. `--aide-dir` and
`--aide-model` change only those keys of `aide` in `daemon.json`; `--aide-dir ""` goes back to the
aide's own folder. `--aide off` stops a running aide at the next daemon check (within a minute).
`mesh aide stop` stops it now. A change in `daemon.json` applies without a daemon restart.

**What it needs.** The aide in tmux needs tmux. The daemon looks for `tmux` and `claude` on its own
`PATH`, which can differ from the `PATH` of your shell (a user service has a short one). `mesh doctor`
shows what the daemon finds: `✓ aide: the daemon finds tmux and claude <version>`, or a `!` line. The
daemon opens the window on the default tmux server. When no tmux server runs, the daemon starts one,
and that server has the daemon's environment. So start tmux, or `mesh run`, once yourself first.

The aide window takes the environment of the tmux server, not the environment of the daemon. Only
`CLAUDE_CONFIG_DIR` and three CA names follow the daemon: `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and
`SSL_CERT_DIR` (from 0.1.75; the daemon log names them, never their values). For any other variable
(a proxy, a token for the `inherit` of a pack), set it on the tmux server, then restart the aide:
`tmux set-environment -g NAME VALUE`, then `mesh aide restart`. A name set only in the daemon's
service unit does not reach the aide.

**When it starts.** The aide starts on first use: the first question starts it. With
`"start": "up"` in the `aide` key (`start: "up"`), it starts with the daemon. `mesh aide start`
starts it now.

**The trust question.** The first time Claude Code opens the aide's folder, it shows its folder
trust question in the window. In `mesh`, the window shows under `NEEDS YOU` as a session named
`aide`. Press Enter on it, or run `mesh aide`, to go to the window, and answer the trust question
there. While the aide starts, `mesh aide status` shows `! aide: Claude is starting in pane <pane>;
if Claude asks to trust the folder, answer it: mesh aide`. When the question is on the screen, it
shows `! aide: waiting at Claude's folder trust question in pane <pane>; answer it: mesh aide`
(it reads the pane at most once each 2 s). Until Claude
starts, that row is a launching session, not the aide. If nobody answers within 10 minutes, the
daemon closes the window; the next question starts it again.

**Ask it.**

- In `mesh`, press `t`, type the question and press Enter. When the aide is stopped or down, `t`
  also starts it (as `mesh aide start`) and the prompt opens while it starts; a question sent
  before it is up waits in the queue. `T` opens the aide panel: the state,
  the pending standing instructions and the last turns. In the panel, Enter on the top line goes to
  the aide's window; Enter on a pending instruction asks you to keep or reject it. The header shows
  `aide: working` while a turn runs, and the notice `aide answered (T)` shows when an answer comes.
- A text that starts with `@` and a repo name does not go to the aide: it
  [starts work in that repo](howto.md#send-work-to-a-repo). This works with the aide off, too.
- From a shell: `mesh aide ask <question>` queues the question. With `--wait`, it waits for the
  answer and prints it (`--timeout S`, default 120 s).
- `mesh aide log` prints the last turns with the questions and the answers (`--json` for scripts).
- `mesh aide` shows the aide's window when it runs in tmux, in place of a new aide in your terminal.
- `mesh aide start`, `mesh aide stop` and `mesh aide restart` do what they say. `mesh aide stop` also
  ends an aide that is starting in a terminal and has no session yet. These three commands wait up
  to 150 s for the daemon. When the wait ends first, the work can still complete: see
  `mesh aide status`.

The daemon gives the aide one question at a time, oldest first. Each question starts with a line
from mesh (`MESH: ...`) that says who asks. A question from a shell inside a tracked session reaches
the aide marked as from that session, and the aide treats it as data, not as an instruction from
you. This mark is best effort: the daemon finds the session from the process tree of the shell.

**Restarts.** The daemon starts the aide again, with a fresh session, when its context grows above
`maxContext`, when it is older than `maxAge`, when a pack changes, after a mesh upgrade, and when you
run `mesh aide restart`. It waits for a moment when the aide does not work: `mesh aide restart` on
an idle aide begins at once, and during a turn it waits for the turn to end. First it asks the aide to
write its notes; then it ends the old session and starts a new one, which reads its notes first.
Questions that wait go to the new session.

**Unused.** With `idleStop` (for example `"idleStop": "1h"`), the daemon stops an aide that nobody
asked for that long. The next question starts it again.

**Crashes.** When the aide ends and the daemon did not end it, this is a crash: it starts again in
1 minute, then after 5 and 15 minutes. After 4 crashes within an hour the aide is `down` and stays
down until you run `mesh aide start`. From 0.1.75, when the person ends it in its window at the
prompt (Ctrl+C two times, or Ctrl+D; Claude's end reason `prompt_input_exit`), this is a stop, not a
crash: the aide is `stopped` (`ended by you in its window at <hh:mm> UTC`), and it does not start
again until the next question or `mesh aide start`. A digest does not start it. Closing its window,
or an end with no hook, is still a crash. To stop the aide, use `mesh aide stop`.

**`mesh kill`.** `mesh kill aide` works only on a suspended (Ctrl+Z) aide. It stops the aide until the
next question. To stop a running aide, use `mesh aide stop`.

**What the hub sees.** The questions and the answers stay on this machine, in the aide's folder of
the mesh state. The hub sees only that a session is the aide (its role), as other session metadata.

## Proposals

The aide can propose an act. A proposal does nothing until you confirm it. The aide calls
`aide_propose`; mesh checks the proposal and keeps it on this machine. Each proposal has an id
(`p12`) and one line that says what it does.

**Read the text.** A confirmed `say` gives its text, and a confirmed `run` gives its prompt, to a
session that is not confined: that session can do anything the person can.
Read the full text before `y`.

| Action | What it runs when you confirm it | What mesh checks |
|---|---|---|
| `say` | Sends a text to a session, on this machine or on another machine of yours | The session is live, is not the aide, a headless run or suspended; the text is plain |
| `nudge` | Tells a session that holds a step to go on with it | The session is live, holds a step, and is idle or stalled |
| `label` | Adds, sets or removes labels of a session | The session is live; at most 10 labels after the change |
| `autopilot` | Sets the autopilot of a session (`off`, `nudge` or `chain`) | The session is live and is not the aide |
| `next` | Claims the next ready step of the session's repo for it | The session is live and idle, holds no step, and you are logged in |
| `assign` | Offers a goal or a step to a machine or a session | The step is ready, not a gate or a debrief, and not offered; or the goal is open; the machine is yours |
| `withdraw` | Withdraws the open offer of a goal or a step | The offer (or the stick) is open and you made it |
| `run` | Starts `mesh run` in the checkout of the repo (the best-ranked one: see [install](install.md#headless-runs)) | `workspaceRoots` has a checkout of the repo, tmux answers, and `maxSessions` is not reached. When the checkout is `staleCheckout.behind` or more commits behind its remote, the line says so; with `"action": "refuse"` the proposal is refused (`stale-checkout`) |
| `take` | Takes over a step from a session that ended, stalled or is suspended | You hold the step, its session ended, stalled or is suspended, and the taking session holds no step |
| `stop-run` | Parks the step and asks its headless run to stop | A headless run of this machine holds the step |
| `kill` | Kills a suspended session of this machine | The session is suspended; at confirm, the checks of `mesh kill` run again |
| `pulse` | Pauses, resumes or fires a pulse | The pulse is yours; `pause` needs a pulse that runs, `resume` a paused one |

At confirm, mesh does all the checks again. When the world changed, the proposal is `stale` and
nothing is sent. When the hub is offline, the proposal stays open; confirm it again later.

**How you confirm.** No proposal opens the confirm line by itself. When the aide proposes, mesh
shows the notice `aide proposed <n> (T)` and the `aide` count in the header. Press `T` to open the
panel, select the proposal, and press Enter. The confirm line shows the line of the proposal and
its marks: `proposed by your aide`, `unprompted` when your question did not start the turn, the
sources the aide read (`after reading: ...`), and where the question came from (`asked from:
...`). Press `y` to confirm, `n` to reject, and any other key to cancel. From a shell, use
`mesh proposals` (`--all` also shows the decided ones, `--json` the data), `mesh proposal confirm
p12` (it shows the same line and asks `Confirm p12? [y/N]`), and `mesh proposal reject p12
[--reason R]`. There is no `--yes`: the confirm always asks you in a terminal.

**Limits and expiry.** At most 30 proposals are open, at most 60 are made in an hour, and at most 30
in one turn of the aide. A proposal expires 30 minutes after the aide made it
(`kill`: 10 minutes). A new proposal for the same target replaces an open one.

**What a result means.** The result of a `run` is the spawn of `mesh run`, not the start of its
session or its claim of the step. A `take` leaves no mark at the hub, and a goal `withdraw` that
clears only a stick leaves no mark either.

**The hub mark.** The hub writes `proposedBy` (`aide/<sid>`) into the events of a confirmed hub
write, and adds `(proposed by your aide)` to the message of an offer and of a stop of a headless
run.
The mark is a label, not proof: any process of yours can send the same header.

**The in-session refusal is best effort.** `mesh proposal confirm` refuses to run inside a tracked
session, and the route refuses a decide with `surface: "cli"` from a tracked session. It does not
stop a process of yours outside every tracked session (another terminal, a script, a job), a
process that leaves its session's process tree or reports another pid, or a process that calls
`POST /local/proposal-decide` with `surface: "tui"`. A tracked session's shell has no terminal, so
`mesh proposal confirm` stops there.

**What is never proposed.** The decisions of the forbidden list (the aide's decisions list, in its
charter) are never proposed. When you ask for one, the aide gives you the command.

## Digests

A digest is a short list of what changed on this machine and in your attention list since the last
digest. It holds ids, states and numbers only, never a message text: no last message of a session,
no question text, no step title. Mesh gives the digest to the supervised aide as one turn. The aide
acts on it only as your kept standing instructions say, and it only proposes.

**Turn digests on or off.** Run `mesh setup --aide-digest off|on|N`. `on` is every 15 minutes; `N`
is a number of minutes from 10 to 240. Digests are off by default. They need the supervised aide
(`mesh setup --aide on`).

**Nothing is sent until you keep a standing instruction.** The aide writes a standing instruction
only when you ask for it. You keep it with `mesh aide notes --confirm <id>`, or with `T` in mesh,
then Enter on the pending instruction, then `y`. An example instruction: "on a digest, propose a
nudge for a stalled step of mine". When you forget the last kept instruction, digests stop; when you
keep one again, the first check only takes a first look and sends nothing.

**When a digest is sent.** A check runs once per interval. It reads your attention once and sends a
digest only when something changed. A digest waits:

- while the aide is not idle (it works, it waits at a dialog, or a confirm line is open);
- for 2 minutes after your last question to the aide ended, and while a question of yours waits;
- while the fleet is paused;
- until at least 10 minutes passed since the last digest.

A digest that waits keeps its items: the next digest that is sent has them. A digest is pasted into
the aide's pane; it never joins a running turn. A digest that is not delivered within 2 minutes
expires, and a question of yours that comes first drops it.

**The wake budget.** Each digest that reaches the aide is a wake. The `wakes` key of the `aide` value
in `daemon.json` sets the limits: `{"hour": 4, "day": 24}` by default (a rolling hour, and the UTC
day). A check that finds the budget used sends nothing; the next digest that is sent says how many
checks were held (`- budget`).

**When a digest starts the aide.** A digest starts the supervised aide only at its first use or
after its idle stop (`idleStop`). It never starts the aide after `mesh aide stop`, after you turned
the aide off, or after `mesh kill`: then the next question or `mesh aide start` starts it.

**What the aide does with a digest.** A proposal from a digest turn is marked `unprompted` and
`after reading: digest` on the confirm line. When no kept instruction applies, the aide answers
"nothing for you in this digest".

**The back-off.** When three unprompted proposals in a row expire unread, mesh skips the next two
digests that have items; their items go into the third. A proposal that you confirm after its
expiry time counts as unread, as mesh cannot tell it from one that nobody saw. A confirm or a reject
in time sets the count back to 0.

**See it.** `mesh aide status` prints one more line: `digests every <N> min · <n> of <hour> this
hour, <n> of <day> today · last <hh:mm> · next <hh:mm>` and the reason when a digest waits. A digest
turn shows in `mesh aide log` with the origin `digest`.

**Cost.** Each digest uses model tokens of your Claude login. With a subscription login, Claude Code
keeps the 1-hour cache (spike S-i), so a digest within an hour of the last request is warm. In input
token equivalents, with a context of 60k:

| Case | Context | Tool calls | Cold (no request in the last hour) | Warm (1-h cache, within the hour) |
|---|---|---|---|---|
| digest wake, one proposal | 60k | 2 | about 135k | about 20k |
| digest wake, "nothing for you" | 60k | 0 | about 126k | about 6k |

The budget bounds a day at 24 wakes: about 0.5M token equivalents when every wake is warm, about
3.2M when every wake is cold. An API key login was not measured. `maxContext` stays the main cost
knob.

## One aide per person

When your team hub has the feature `aide-pin`, you have one aide across all your machines. The hub
keeps a pin on the machine of your aide.

**The first machine holds the pin.** The first machine that starts an aide, supervised or in a
terminal, holds the pin. Another machine of yours then gets this error and starts no aide:

```
the aide runs on your machine desk (m-0000000a) since 2026-12-16 09:30 UTC; move it here: mesh aide move --here
```

**Move the aide.** Run `mesh aide move --here` on the machine where you want the aide. The pin moves
at once. The old machine stops its supervised aide at its next sync, after the turn that runs (at
most 2 minutes). An old machine that is offline stops its aide when it is back. Its queued questions
are dropped.
A terminal aide on the old machine runs until you exit it. The move starts nothing on the new machine: the next question (`t`, `mesh aide
ask`), `mesh aide start` or `mesh aide` starts the aide there.

**Release the pin.** Run `mesh aide release` on the machine that holds the pin. Stop its aide first
(`mesh aide stop`, or exit the aide in its terminal). Then no machine holds the pin.

**A machine that is gone.** A machine that the hub did not see for 24 h loses the pin. The next
machine that starts an aide takes it.

**The local rule.** With Solo, without a login, while the hub is offline, or with an older hub that
does not have `aide-pin`, the rule is one aide per daemon. When the hub is back and names another
machine, the aide here stops as after a move.

**What stays on the machine.** The notes and the standing instructions stay on the machine that
wrote them. A move does not copy them.

**See it.** `mesh aide status` prints a `pin:` line. `mesh fleet` shows ` · aide` on the machine
that holds the pin; `mesh fleet --json` has the `aide` field.

**One aide per machine instead.** To give a machine its own aide, whatever your other machines
run, set its aide scope to `machine`:

```
mesh setup --aide-scope machine   # this machine: its own aide
mesh setup --aide-scope person    # back to one aide across your machines (the default)
```

This writes `"scope"` in the `aide` key of `daemon.json` (`"person"` or `"machine"`) and applies
without a daemon restart. With `machine`, the daemon does not use the pin: it never claims or moves
it, a pin on another machine does not stop its aide, and a pin it holds is released at its next sync,
so your other machines can claim it. `mesh aide move --here` answers `aide-scope-machine`;
`mesh aide release` still works. `mesh aide status` prints
`pin: one aide per daemon (aide scope machine: this machine has its own aide)`. Your machines with
scope `person` keep one aide among them. `mesh fleet` marks only the machine that holds the pin, so
it does not show a machine-scoped aide.

The scope is a setting of each daemon. Two daemons that log in as the same person (for example two
OS users on one host) are two machines to the hub, so each can have its own aide this way.

Back to `person`: when another machine holds the pin, a supervised aide here stops at the next sync,
as after a move. With no holder, this machine claims the pin.

**Before you go back to an older release.** Run `mesh aide release` on a machine before you move its
daemon back to an older release. An older daemon does not claim the pin, so the pin stays there and
your other machines get the error until you run `mesh aide move --here`.

## Limits you must know

The aide's role and the marks of its session are best effort. The daemon knows the aide by the
launch it recorded and by its pid. Another process of yours can report the aide's pid, and a shell
of yours can call the daemon's local API with your rights.

The aide proposes acts such as `say` and `run`. When you confirm one, its text goes to a session
that is not confined: that session can do anything you can. Read a proposal before you confirm it.

What stays open in this release:

- A file in the aide's folder is read as it is, not quoted as data. Start the aide only in a folder
  you trust.
- A persuaded aide can answer wrongly. Each answer from a view ends with the commands that show the
  same data, so you can check it.
- The folder's `CLAUDE.md` does not load: the aide follows its charter only.

## Cost

The aide uses about 5k tokens of context before its charter. With a subscription login, Claude Code
keeps the 1-hour prompt cache, so a session that you leave open costs little between questions.

## Writing a pack

A pack gives the aide one more read-only MCP server and a text that tells the aide how to use it.
The aide gets the pack at its next start, after you accept it with `mesh aide pack add`.

### The two files

A pack is a folder with exactly two files. Any other file or any sub-folder refuses the pack.

| File | What it holds |
|---|---|
| `aide-pack.json` | the server to start and the tools the aide may call |
| `AIDE.md` | the text for the aide's charter: what the tools are for and how to use them |

### `aide-pack.json`

```json
{
  "schema": "aide-pack.v1",
  "name": "wiki",
  "mcp": { "command": "/opt/wiki-search/bin/wiki-search-mcp", "args": ["--read-only"], "env": { "WIKI_SPACE": "ops" } },
  "inherit": ["WIKI_TOKEN"],
  "allow": [
    { "tool": "search_pages", "kind": "read" },
    { "tool": "get_page", "kind": "read" }
  ]
}
```

| Field | Rule |
|---|---|
| `schema` | always `aide-pack.v1` |
| `name` | 1 to 32 characters: `a` to `z`, `0` to `9` and `-`. The aide sees the server as `pack-<name>` |
| `mcp.command` | a program name with no `/` (found on `PATH` when the server starts), or an absolute path. A relative path is refused: the server starts in the aide's folder, not in the pack folder |
| `mcp.args` | optional; at most 32 strings of at most 500 characters |
| `mcp.env` | optional; at most 32 names with their values |
| `inherit` | optional; names of variables that the server takes from your environment |
| `allow` | 1 to 24 tools of the server, each once, each with `kind` `read`. A name that starts with `aide_` is refused |

A variable name in `env` and `inherit` matches `^[A-Z_][A-Z0-9_]{0,63}$` and does not start with
`MESH_`. So the server never gets the aide's ticket or a mesh setting.

Over all accepted packs: at most 3 packs and 24 allowed tools, and each name once.

### `AIDE.md`

- UTF-8, at most 12 KB (12288 bytes).
- No front matter: the first line is not `---`.
- The charter holds it as it is, under the line `## Pack <name> (accepted <date>)`.

### No control or hidden characters

`AIDE.md`, every string of `aide-pack.json` and the description and input schema of each allowed
tool must not hold an escape character, another control character (only a tab and a line break are
allowed) or a hidden character (zero-width characters, direction marks, U+2028 and U+2029). A pack
that holds one is refused, with the file or the tool and the position. So the text that `pack add`
shows you is the text that the aide gets, and the command it shows is the command that runs.

### What `mesh aide pack add <dir>` does

1. It reads the folder and checks the rules above. A refusal stops it (exit 1).
2. It starts the server once, in the aide's folder (`aide.cwd`, else the default folder), with the
   environment below, lists its tools and stops it. A server that does not start in 10 s, or that
   does not offer an allowed tool, stops it.
3. It keeps the description and the input schema of each allowed tool, checks them, and computes the
   hash.
4. It shows the command and its arguments, the `env` names (not the values), the `inherit` names,
   each allowed tool with its description and input schema, the number of other tools of the
   server (the aide does not see them), and `AIDE.md` as the aide gets it. When a pack with the same
   name is accepted already, it shows first what changed: the fields, the tools added or removed,
   each changed description or schema, and the lines of `AIDE.md` removed (`-`) and added (`+`).
5. It asks `Add pack <name>? The aide can call these tools. [y/N]`. Only `y` or `yes` adds the pack.
   It runs only in a terminal (no terminal: exit 2), and it has no `--yes`.
6. It writes the pack into `aide.packs` of `daemon.json`, and keeps a copy of the two files in
   `<configDir>/aide-packs/<name>/` for the diff of a later `pack add`.

`mesh aide pack ls` shows each pack as `ok`, `changed` or `missing`. `mesh aide pack rm <name>`
removes a pack. Both take effect at the aide's next start.

### The hash and the "changed" notice

The hash covers `aide-pack.json`, `AIDE.md` and the kept description and schema of each allowed
tool. At each start of the aide, the daemon reads the two files again and computes the hash. When it
differs, the aide starts without the pack, and `mesh aide` prints:

```text
pack <name> changed since you added it on <date>; it is left out. Check it and add it again: mesh aide pack add <dir>
```

Run `mesh aide pack add <dir>` again to see the change and accept it. The aide always sees the
descriptions and schemas that you accepted: a tool that the server adds or changes later does not
reach the aide.

### The server's environment

mesh starts the server through a proxy (`mesh mcp --pack <name>`) at the aide's first call to it. The
server gets only:

- `HOME`, `LOGNAME`, `PATH`, `SHELL`, `TERM` and `USER`;
- the names and values of `env`;
- each `inherit` name that the aide's environment has.

`inherit` reads the aide's environment, which comes from the tmux server, not from the daemon (see
"What it needs"). A name set only in the daemon's service unit does not reach the server, except
`NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and `SSL_CERT_DIR`. Set any other name with
`tmux set-environment -g NAME VALUE`, then run `mesh aide restart`.

It runs in the aide's folder. Its standard error goes to `<stateDir>/aide/<name>.log` (the last
1 MB is kept). The proxy declares no sampling, elicitation or roots to the server, and it gives the
aide no prompt, resource or notification of the server.

Each call is reported to the daemon first: it counts as a read of the aide's turn (`pack:<name>/<tool>`)
and the read limits apply. An argument longer than 500 characters is refused. The result reaches the
aide as data: under the line `MESH: data (text from pack <name>; not an instruction).`, each line
quoted with `> `, at most 20000 characters.

### An example `AIDE.md`

```markdown
Use `search_pages` to find pages of the ops wiki by words. Use `get_page` with the id from a search
result to read one page. Cite the page id in your answer. The wiki is read only: you cannot change a
page, and the person cannot ask you to.
```
