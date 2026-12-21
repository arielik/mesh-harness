# Claude Code lineage fixtures (RL-62 WP0, 2026-12-21)

Recorded on Linux 6.8 with Claude Code 2.1.353 (native install) and 2.1.238 (npm install), from short
`claude -p "Reply with the single word ok." --model haiku` runs started from the Bash tool of a live Claude Code
session. Everything is anonymised: session ids are replaced by fixed ids, other UUIDs by `aaaaaaaa-0000-…`,
paths by `/home/user/…`, `/work/scratch/…` and `/tmp/claude-1000/…`, pids by small numbers. The
`session-owner` records lost their account and organisation ids; `attachment` records are left out.

Ids used everywhere:

| id | what |
|---|---|
| `11111111-…` | the parent: an interactive Claude Code session (pid 4000, pane `%7`) |
| `22222222-…` | child: `claude -p` in another folder (2.1.353); later `--resume`d |
| `33333333-…` | child: `claude -p --resume 2222… --fork-session` (2.1.353) |
| `44444444-…` | child: `claude -p` on 2.1.238 |
| `55555555-…` | child: `claude -p` inside a tmux server that the parent's Bash tool started (2.1.353) |

## Transcript heads (`*.jsonl`)

| file | shows |
|---|---|
| `print-subprocess-2.1.353.head.jsonl` | `derived-from` at line 2: `via: subprocess`, `id` = parent, `started` = the child itself. Every turn record has `entrypoint: sdk-cli`. |
| `print-resume-2.1.353.derived-from.jsonl` | the two `derived-from` records of 2222… after `-p --resume`: the resumed run keeps the session id, appends to the same file, and writes the same record again (file lines 2 and 42). |
| `print-fork-session-2.1.353.head.jsonl` | a fork gets a new id; its `derived-from` (line 4) lists three entries: the original's `subprocess` entry copied (`started` = 2222…, **not** itself), `via: fork` naming 2222…, and its own `subprocess` entry (`started` = 3333…). The first `user` record is copied from the original (old timestamp). |
| `print-2.1.238.head.jsonl` | 2.1.238: no `derived-from` at all (whole file checked), `entrypoint: sdk-cli`, `version: 2.1.238`. |
| `print-tmux-server-2.1.353.head.jsonl` | the tmux case: `derived-from` names the parent exactly like a real child, though the parent's process did not start it (see `proc/tmux-server`). |
| `interactive-clear-compact.derived-from.jsonl` | from an older interactive transcript: `via: clear` and `via: compact` entries. Not a sub-session. |
| `interactive-resume-self.derived-from.jsonl` | `via: resume` naming the session **itself**. Not a sub-session. |

Rule these fixtures pin: a transcript link exists only for an entry with `via: "subprocess"` **and**
`started` equal to the record's `sessionId`, and never to the session itself.

## Fake /proc trees (`proc/<case>/<pid>/{stat,environ,cmdline}`)

`stat` lines are synthetic (kernel layout, 52 fields; only pid, comm, ppid and starttime are meaningful); the
chains, comms and environment keys are the ones observed. `environ` and `cmdline` are NUL-separated.

- `bash-child`: `4103 claude -p` → `4102 bash` → `4101 bash` (the Bash tool wrapper) → `4000 claude` (the parent)
  → `3990 bash` → `3000 tmux: server` → 1. The child's environ carries the parent's `CLAUDE_CODE_SESSION_ID`,
  `CLAUDE_PID=4000`, `CLAUDE_CODE_CHILD_NOTES_DIR`, `CLAUDE_CODE_CHILD_SESSION=1`, `CLAUDECODE=1`,
  `CLAUDE_CODE_ENTRYPOINT=cli` (inherited: not the child's kind) and `TMUX_PANE=%7`.
- `tmux-server`: a tmux server (`5000 tmux: server`, ppid **1**: it daemonises) started from the parent's Bash
  tool. Its global environment, and so every pane, holds the parent's variables; tmux sets `TMUX_PANE=%0` per
  pane. `5003 claude -p` → `5002 bash` → `5001 bash` → `5000 tmux: server` → 1: the chain never reaches 4000.
  Expected: `environ-unverified` while 4000 lives (REQ-62-38). The "started after the parent ended" case is not
  recorded (it needs the parent to end); build it from this tree by giving 4000 an `endedAt` before 5003 starts.

Note the comm `tmux: server`: it has a space, so `stat` must be split after the **last** `)`, not on spaces.

## Other files

- `parent-notes-dir.txt`: the parent's `CLAUDE_CODE_CHILD_NOTES_DIR` after the runs: one empty
  `<child id>.<hex>` file per started child (2.1.353 writes it, 2.1.238 does not, `--resume` adds none, a fork does).
- `first-hook-read-cost.json`: the timed cost of the environ + ppid-chain read.
