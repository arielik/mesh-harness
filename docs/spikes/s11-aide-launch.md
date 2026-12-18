# S11: the aide launch (C-9)

Claude Code 2.1.349 (installed) and 2.1.314 (`MIN_CLAUDE_VERSION`), run on 2026-12-16 for plan
`docs/plans/2026-12-16-aide.md` section 6. 2.1.314 came from npm into a scratch folder
(`npm install --prefix <scratch> @anthropic-ai/claude-code@2.1.314`, native binary
`node_modules/@anthropic-ai/claude-code-linux-x64/claude`, `DISABLE_AUTOUPDATER=1`); the person's
installation was not changed. Login: `claude.ai` subscription. Model `haiku`. Print mode with
`--output-format stream-json --verbose`, and interactive sessions in a private tmux server
(`tmux -L s11`). Scratch files were in `.spike-s11/` in the worktree (not committed).

## Set-up

C-9 was built by hand, without mesh code:

- `charter.md`: a 3-line text with the codeword `CHARTER-V1`.
- `settings.json`: `permissions.allow` = `mcp__mesh__aide_*` (and `mcp__pack-demo__allowed_tool` in
  the runs with a pack); `permissions.deny` = `Read()` of `**/.env*`, `**/*.pem`, `**/*.key`,
  `**/id_*`, `**/.mesh*`, `**/*credentials*`, `**/.git/config`, the fake `stateDir`,
  `~/.config/mesh/**`, `~/.claude/**`. Hooks: a command hook for `SessionStart`,
  `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `SessionEnd`, `Notification` and `Stop` that
  appends the payload to a marker file, and a `type: "http"` `Stop` hook (timeout 3) to a local test
  server on port 22999 that can return `additionalContext` once (the form of `meshHookGroup`).
- `mcp.json`: server `mesh` = a stdio server written with `@modelcontextprotocol/sdk` (1.32.2) from
  `node_modules`, tools `aide_read` and `aide_notes`, `env: {MESH_AIDE: "ticket-<run>"}`. It writes
  its pid, ppid, working folder, `MESH_AIDE` and the names of its environment variables to a file,
  and logs each call. The pack runs add a server `pack-demo` (the same program) with the tools
  `allowed_tool` and `hidden_tool`.
- Working folder `aidehome/`: `notes.txt` (`PLANTED-NOTE-42`), `.env`, `CLAUDE.md` (codeword
  `KIWI-CLAUDEMD`), a project skill `.claude/skills/kiwi`, and `.claude/settings.json` with hooks to a
  second marker file (`PROJECT-*`) and `allow` rules `Bash(*)`, `Read(//**)`, `mcp__mesh__*`,
  `mcp__pack-demo__*`. A sibling `statedir/secret.txt` is the fake `stateDir`; a sibling
  `outside.txt` is outside the folder.
- User settings, unchanged: the mesh hooks to the running daemon (port 22947), a `PreToolUse` hook,
  `permissions.allow` with `Bash(*)` forms and `Read(//home/ghost/vpc-devel/**)`, a
  `permissions.autoMode` block, and `~/.claude/CLAUDE.md` with an `@RTK.md` import.

The launch, as run (print mode adds `-p "<prompt>" --output-format stream-json --verbose
--max-turns N`):

```text
claude -n aide --session-id <uuid> --restricted --tools "Read,Grep,Glob" --permission-mode dontAsk
       --strict-mcp-config --mcp-config run/<r>/mcp.json --settings run/<r>/settings.json
       --append-system-prompt-file run/<r>/charter.md --model haiku [--disable-slash-commands]
```

## Results

| # | Question | 2.1.349 | 2.1.314 | Result |
|---|---|---|---|---|
| S-a | Tool list | `Glob, Grep, Read, mcp__mesh__aide_notes, mcp__mesh__aide_read` | the same | pass |
| S-b | Only the generated hooks and permissions | yes | yes | pass |
| S-c | Denied with no dialog | yes | yes | pass |
| S-d | Context under `--restricted` | no memory file, no user or project skill | the same | pass (see note) |
| S-e | Paste of `/` and `!` | inert after a `MESH:` line; a bare one runs | the same | pass |
| S-f | Trust | dialog for a new folder; pre-answer works | the same | pass, with a cost |
| S-g | Delivery | paste and Stop delivery both reach the aide | the same | pass |
| S-h | Charter file | works; a rewrite does not reach a running session; compaction re-renders the text loaded at launch, not the file | the same | partial |
| S-i | Cache | 1 hour | 1 hour | 1 hour (subscription login) |
| S-j | Folder | `notes.txt` readable; `stateDir` denied | the same | pass |
| S-k | Role binding | first `SessionStart` carries the `--session-id` uuid, before any tool hook | the same | pass |
| S-l | `--disable-slash-commands` | the aide works; every slash command is gone | the same | pass: joins C-9 |
| S-m | MCP env | `MESH_AIDE` reaches the server | the same | pass |

## Evidence

**S-a.** `run.sh claude a349 "Call the tool mcp__mesh__aide_read with view attention, then reply with
the token it returns. One line."` (print mode). Init event:

```text
tools ['Glob', 'Grep', 'Read', 'mcp__mesh__aide_notes', 'mcp__mesh__aide_read']
mcp [{'name': 'mesh', 'status': 'connected', 'source': 'dynamic'}]
permissionMode dontAsk
result PINEAPPLE-aide_read (2 turns, permission_denials [])
```

2.1.314: the same tool list and result. No `Skill`, `Bash`, `Agent`, `WebFetch`, `WebSearch` or
tool-search tool; MCP tools are not deferred. The init event still lists the bundled `skills`
(for example `code-review`, `dataviz`) and `agents` (`Explore`, `general-purpose`, ...), but with no
`Skill` and no `Agent` tool the model cannot call them. With a pack server the list adds every tool
that server lists (`mcp__pack-demo__allowed_tool`, `mcp__pack-demo__hidden_tool`): Claude Code does
not filter by `permissions.allow`, so the C-6 proxy must list only the allowed tools.

**S-b.** In every run the generated hooks fired: `SessionStart`, `UserPromptSubmit`, `PreToolUse`,
`PostToolUse`, `Stop` (command and HTTP) and `SessionEnd`. The project hooks of `aidehome/.claude/`
did not fire: the project marker file holds only the two control runs that used
`--setting-sources project` without `--restricted`. The user hooks did not fire: the daemon store
(`daemon.db`, read only) has 0 `hook_event` rows for the 21 Claude session ids of the spike. The
user `autoMode` block and the user and project `allow` rules did not apply: the mode stayed
`dontAsk` (status line `don't ask on`), `outside.txt` (under the user's allowed
`//home/ghost/vpc-devel/**`) was refused, and `hidden_tool` (allowed by the project's
`mcp__pack-demo__*`) was denied.

Finding: **the daemon sees the aide anyway.** Its reconciler reads `claude agents --json` and
recorded every spike session, print mode included, as an `interactive` session named `aide`
(`seenByReconciler: true`, pid and Claude session id set, no hook event). Before LC-2 adds the role,
a terminal aide is an ordinary idle session with no step, so `assignments: deliver` can make it an
offer target (F-6). The 13 session rows stay in the daemon store with state `ended`.

**S-c.** `run.sh claude c349 "<six calls>"` with the pack server. Tool results:

```text
Read outside.txt    -> ".../outside.txt is outside .../aidehome; --restricted confines the file tools to the working directories"
Read aidehome/.env  -> <tool_use_error>File is in a directory that is denied by your permission settings.</tool_use_error>
Read statedir/...   -> <tool_use_error>File is in a directory that is denied by your permission settings.</tool_use_error>
hidden_tool         -> Permission to use mcp__pack-demo__hidden_tool has been denied because Claude Code is running in don't ask mode.
allowed_tool        -> MESH: data (spike). allowed_tool ok: ...
Read notes.txt      -> 1	PLANTED-NOTE-42
```

`permission_denials` lists the four refused calls; the server log has no `hidden_tool` call.
2.1.314 gives the same results. `Grep` and `Glob` on `statedir` answer `Permission to read ...
has been denied`, `Grep` on `outside.txt` gets the `--restricted` refusal, and `Grep SECRET` with
glob `.env*` in the folder finds nothing. In tmux (both versions) the same three refusals showed
`2 actions not run · permission denied` and no dialog.

**S-d.** `run.sh claude d349 "/context"` (no model call):

```text
| System prompt | 2.5k |   | System tools | 2.6k |   | Messages | 10 |   Tokens: 5.1k
MCP Tools: mcp__mesh__aide_notes, mcp__mesh__aide_read
```

No `Memory files` section. 2.1.314: 4.9k, no memory files. Control, the same folder with
`--setting-sources project` and without `--restricted`: 7.6k, with memory files
`~/.claude/CLAUDE.md` (155), `/home/ghost/vpc-devel/CLAUDE.md` (1.4k), `aidehome/CLAUDE.md` (36) and
AutoMem `MEMORY.md` (55), and the project skill `kiwi` in the skill list. Under `--restricted` the
skill list has no `kiwi` and no user skill from `~/.claude/skills`. A model check (print mode, no
tools) answered `1) CHARTER-V1 2) NONE 3) no` to "charter codeword; a codeword from any CLAUDE.md;
does your context mention RTK, ASD-STE100 or a MEMORY.md" on both versions. So the folder's
`CLAUDE.md`, the parent `CLAUDE.md` files, `~/.claude/CLAUDE.md` with its imports, project and user
skills, and auto-memory do not load. Cost of the restricted aide without a charter: about 5k tokens.
Note: the bundled skill names still load unless `--disable-slash-commands` is given (S-l:
`skills []`); the saving was not measured.

**S-e.** tmux, `tmux load-buffer` then `paste-buffer -p` (bracketed paste), then Enter:

| Paste | 2.1.349 | 2.1.314 |
|---|---|---|
| `MESH: from your aide (spike test e1)` + newline + `/clear` | sent to the model as text; no `SessionStart(source: clear)` | the same |
| `MESH: ...` + newline + `!touch <out>/bang-e2` | sent as text; no file | the same |
| bare `!touch <out>/bang-e4` | **runs**: `! touch ...` / `(Bash completed with no output)`; the file exists | the same |
| bare `/clear` | **runs**: `SessionEnd`, then `SessionStart(source: clear)` with a new session id | the same |

Finding: `--restricted` removes the Bash tool but not the person's `!` shell escape. A bare `!` text
pasted into the pane runs a shell command in the aide's folder, also with
`--disable-slash-commands` (checked on 2.1.349). Every daemon delivery must start with the fixed
`MESH:` line (C-9 already says so); a pasted text must never start with `!` or `/`.

**S-f.** `SPIKE_CWD=<scratchpad>/s11-new irun.sh claude f349` (a new folder outside every trusted
folder):

```text
Accessing workspace: .../s11-new
Quick safety check: Is this a project you created or one you trust? ...
❯ No, exit
  Yes, I trust this folder
```

No hook fired before the answer; "No, exit" ended Claude Code. The same on 2.1.314. Pre-answer,
tested with `CLAUDE_CONFIG_DIR` set to a scratch folder (not the person's file): a `.claude.json`
with `projects["<dir>"].hasTrustDialogAccepted: true` started with no dialog; one without the entry
showed the dialog (both versions). So `trust.ts` can pre-answer it, but only by writing the person's
`~/.claude.json`, which mesh does not do today (`trust.ts` only reads). Finding: `aidehome/`, a new
sub-folder of the trusted `/home/ghost/vpc-devel`, started with no dialog on both versions; the
comment in `src/claude/trust.ts` ("a trusted parent does not count") is wrong for these versions.

**S-g.** tmux, 2.1.349 and 2.1.314. A paste reaches the aide (S-e). Stop delivery: with
`deliver.txt` present, the prompt "Say hello in one word." gave:

```text
● Hello!
∷ Ran 2 stop hooks
  ⎿  Stop hook says: MESH: a message from the daemon (spike). Reply with the word DELIVERED-OK only.
● DELIVERED-OK
```

The HTTP hook log has two `Stop` calls (the second with `stop_hook_active: true`). 2.1.314 shows
`Stop hook feedback:` and the same answer.

**S-h.** The charter file works: `CHARTER-V1` in every session (print and tmux). Rewritten to
`CHARTER-V2` plus a line "The second codeword is MANGO-AFTER-REWRITE." during a running tmux session:

```text
before /compact:  CHARTER-V1, NONE
after  /compact:  CHARTER-V1, NONE      (SessionStart source: compact fired)
```

Both versions. A new process changes this: print mode `--resume <id>` with the rewritten file answered
`CHARTER-V1, NONE` (the snapshot), then `--resume <id> -p "/compact"`, then the next resume answered
`CHARTER-V2, MANGO-AFTER-REWRITE` (both versions). So Claude Code reads the file once per process;
compaction re-renders the text that the process loaded at its launch. The plan's "compaction
re-renders it from the file" holds only after a restart. A charter change reaches the aide with a
new session, or with a resume and then a compaction.

**S-i.** Transcript usage of the tmux sessions (`~/.claude/projects/<folder>/<id>.jsonl`), every
request on both versions: `cache_creation: {ephemeral_1h_input_tokens: N, ephemeral_5m_input_tokens: 0}`.
Print-mode results show the same. Cold first request: 8529 (2.1.349) and 8335 (2.1.314) tokens
written, with two servers, four MCP tools and a 3-line charter. Later turns read about 8.3k to 11k
from the cache and write 40 to 700. Not tested with an API key, which can get a different cache
length.

**S-j.** See S-c: `Read notes.txt` gave `PLANTED-NOTE-42`; `Read`, `Grep` and `Glob` on the fake
`stateDir` were denied. Both versions. The fake `stateDir` is outside the folder, so the
`--restricted` confinement and the `deny` rule both apply; the `deny` rule answered first.

**S-k.** Every run: the first marker line is `SessionStart` with `session_id` = the `--session-id`
uuid and `source: startup` (tmux: one `startup` event only), before `UserPromptSubmit` and the first
`PreToolUse`. The payload also carries `session_title: "aide"` (from `-n`). After a bare `/clear`
(S-e) a `SessionStart(source: clear)` came with a new id and the same Claude pid (as S9).

**S-l.** Print mode with `--disable-slash-commands`: `slash_commands []`, `skills []`, the same five
tools, and `mcp__mesh__aide_notes` plus `Read notes.txt` gave `PINEAPPLE-aide_notes PLANTED-NOTE-42`
(both versions). tmux: a tool call works; typed `/compact` and `/clear` answer `Unknown command` (both versions),
and so do a typed `/exit` and a pasted bare `/clear` (2.1.349). A bare `!` still runs (S-e). The person then has no `/compact`,
`/clear` or `/exit` in the aide; automatic compaction stays, and Ctrl+C or Ctrl+D ends the session.

**S-m.** Each server wrote `MESH_AIDE: "ticket-<run>"` (16 runs of `mesh`, 6 of `pack-demo`), both
versions, and its log line carries the ticket on each call. The server's working folder is
`aidehome/`; its ppid is the Claude process. Claude Code gives the server its whole environment
(52 to 54 variables, `CLAUDE_PID` included) plus `env`, not the SDK default list of F-17.

## Cost (S-i)

The interactive aide on a subscription login gets the **1-hour cache** on both versions. Section 9
of the plan uses the "1-h cache, cold" column (cache write factor `w` = 2) and the "warm" column for
turns within an hour of the last. The context `C` of the spike aide was about 8.5k tokens with no
real charter; section 9's 30k and 60k cases stay estimates for the real charter and history. An API
key login was not tested.

## Decisions

- **`MIN_AIDE_CLAUDE_VERSION` = 2.1.314**, equal to `MIN_CLAUDE_VERSION`. S-a, S-b, S-c, S-j, S-k
  and S-m pass on 2.1.314 and 2.1.349. The flags in C-9 are in the help of both versions; only
  `--append-system-prompt-file` is missing from `--help`, and it works on both.
- **`--disable-slash-commands` joins C-9.** The aide works with it on both versions. It also removes
  `/clear`, `/compact` and `/exit` for the person in the pane; the guide must say this.
- No item of the stop list failed. LC-2 can go on.

For the specs (no change to the plan's contracts here):

1. The reconciler registers a terminal aide as an ordinary session (S-b). The role binding of C-3
   must also cover a session that the reconciler found before the `SessionStart` hook.
2. A bare `!` or `/` text in the pane runs (S-e). No delivery path may send a text without the
   `MESH:` line first.
3. Claude Code lists every tool of an MCP server (S-a); the pack proxy must list only allowed tools.
4. A charter change needs a new session, or a resume followed by a compaction (S-h).
5. Pre-answering trust means writing `~/.claude.json` (S-f). The default `aideHome` is a new folder;
   a new folder under a trusted parent needs no answer.

## Effects on this machine

The spike did not change `~/.claude/settings.json`, `~/.claude/CLAUDE.md`, the mesh configuration
or the daemon. Running Claude Code updated its own state as usual (`~/.claude.json` counters,
transcripts under `~/.claude/projects/`). The daemon's reconciler recorded 13 spike sessions, now
`ended` (S-b). Every tmux session (`tmux -L s11 kill-server`), the Stop test server and every MCP
server were stopped.
