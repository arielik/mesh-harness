# The aide

The aide is a Claude Code session in your terminal that answers questions about your mesh. It reads
the same views as the [status reads](status.md) (attention, stuck, runs, audits and the others) and
keeps short notes between sessions. It has only mesh's read tools: it cannot run a command, change
a file or make a decision for you. When an answer needs an act, the aide gives you the command.

- [Start it](#start-it)
- [What the aide can and cannot do](#what-the-aide-can-and-cannot-do)
- [Status and notes](#status-and-notes)
- [In the aide's terminal](#in-the-aides-terminal)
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
command: pass or reject a gate, approve or revise a plan, resume or park a step, drop a goal, answer
a hub question, a debrief decision, a stage decision, resolve or retarget items, accept or decline
an offer, a consent or policy of `mesh setup`, and the aide's own config and packs.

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

## Limits you must know

The aide's role and the marks of its session are best effort. The daemon knows the aide by the
launch it recorded and by its pid. Another process of yours can report the aide's pid, and a shell
of yours can call the daemon's local API with your rights.

A later release lets the aide propose acts such as `say` and `run`. When you confirm one, its text
goes to a session that is not confined: that session can do anything you can. Read a proposal
before you confirm it.

What stays open in this release:

- A file in the aide's folder is read as it is, not quoted as data. Start the aide only in a folder
  you trust.
- A persuaded aide can answer wrongly. Each answer from a view ends with the commands that show the
  same data, so you can check it.
- The folder's `CLAUDE.md` does not load: the aide follows its charter only.

## Cost

The aide uses about 5k tokens of context before its charter. With a subscription login, Claude Code
keeps the 1-hour prompt cache, so a session that you leave open costs little between questions.
