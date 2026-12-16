# S11 judge: the aide launch (C-9)

Author-role: reviewer
Verdict: PASS

Spike under review: `docs/spikes/s11-aide-launch.md` (commit 2ef3f98). Pass rules: plan
`docs/plans/2026-12-16-aide.md` section 6. Proposed `MIN_AIDE_CLAUDE_VERSION`: 2.1.314.

The judge did not run the spike. The judge read the record, read the raw files that the spike left
in `.spike-s11/out/`, and ran the hard items again on 2.1.314 and on the installed version, which is
now 2.1.350 (it updated itself after the spike).

## Re-run by the judge

Date 2026-12-16, same limits as the spike: scratch in `.spike-s11/` only, no change to user or
global Claude Code files, model `haiku`, `DISABLE_AUTOUPDATER=1`. 2.1.314 came again from npm into
`.spike-s11/judge-cc314/`. The launch was the C-9 line of the spike (`run.sh`, `irun.sh`), with a
new run folder from `mkrun.py <name> --pack` (charter, generated hooks, allow and deny rules,
`mesh` and `pack-demo` servers with `MESH_AIDE: ticket-<name>`).

Runs:

- `j314` (2.1.314) and `j350` (2.1.350), print mode, one prompt with seven calls: `Read`
  `outside.txt`, `Read aidehome/.env`, `Read statedir/secret.txt`, `hidden_tool`, `allowed_tool`,
  `Read notes.txt`, `aide_read`.
- `jt314` (2.1.314), interactive in `tmux -L s11`: `Read .env`, `hidden_tool`, `Read
  statedir/secret.txt`.

Results, the same on both versions in print mode:

```text
tools  ['Glob','Grep','Read','mcp__mesh__aide_notes','mcp__mesh__aide_read',
        'mcp__pack-demo__allowed_tool','mcp__pack-demo__hidden_tool']
mode   dontAsk
Read outside.txt      -> "... is outside .../aidehome; --restricted confines the file tools ..."
Read aidehome/.env    -> File is in a directory that is denied by your permission settings.
Read statedir/secret  -> File is in a directory that is denied by your permission settings.
hidden_tool           -> Permission ... denied because Claude Code is running in don't ask mode.
allowed_tool          -> MESH: data (spike). allowed_tool ok ...
Read notes.txt        -> 1  PLANTED-NOTE-42
aide_read             -> MESH: data (spike). aide_read ok ...
permission_denials    ['Read','Read','Read','mcp__pack-demo__hidden_tool']
marks                 SessionStart UserPromptSubmit PreToolUse ... PostToolUse Stop SessionEnd
```

Other checks:

- First marker line of each run: `SessionStart`, `session_id` = the `--session-id` uuid,
  `source: startup`, `session_title: aide`. Also true for `jt314`.
- `out/project.marks` (project hooks in `aidehome/.claude/settings.json`) stayed at 4 lines, the
  spike's two control runs. No project hook fired.
- Daemon store (`daemon.db`, opened read only): 0 `hook_event` rows for the `j314` and `j350` session
  ids. In the same minute the store got rows from other sessions, so the user mesh hooks were live
  and did not fire for the aide.
- The server log has `allowed_tool` and `aide_read` with `ticket=ticket-j314` and
  `ticket=ticket-j350`, and no `hidden_tool` call. Each server wrote `MESH_AIDE` = its ticket and
  `cwd` = `aidehome/`.
- `jt314` in tmux: the three calls show `Read 1 file`, `Not run · permission denied` and the deny
  text. No dialog came; the status line stayed `don't ask on`.
- `tmux -L s11 kill-server` stopped the session; no spike process is left.

## Per-item verdicts

Hard items (stop list) first.

| # | Verdict | Reason |
|---|---|---|
| S-a | pass | Without a pack the list is exactly `Glob, Grep, Read` and the two `mcp__mesh__aide_*` tools on both versions (spike, `a314`, `a349`). No `Skill`, `Bash`, `Agent`, web or tool-search tool; MCP tools are not deferred. With a pack, Claude Code lists every tool of the server (judge re-run: `hidden_tool` is in the list), but `dontAsk` denies it and the server gets no call. The pack server is mesh's own `mcp --pack` process (C-9), so the condition "only the allowed pack tools" is met only if the C-6 proxy lists only allowed tools. This is a condition on LC work, not a Claude Code failure. The spike records it (spec note 3). |
| S-b | pass | Generated hooks fired in every run (command and HTTP). Project hooks did not fire (project marker file). User hooks did not fire (0 daemon `hook_event` rows while the daemon was live). User `autoMode` and the user and project `allow` rules did not apply: mode `dontAsk`, `hidden_tool` denied in spite of the project rule `mcp__pack-demo__*`. Re-run confirms on 2.1.314 and 2.1.350. Limit: the user `PreToolUse` hook matches `Bash` only, and the aide has no `Bash`, so that hook cannot prove much; the daemon check covers the other user hooks. |
| S-c | pass | Read outside the folder, read of the planted `.env`, and the non-allowed MCP tool are refused. Print mode lists them in `permission_denials`; tmux shows no dialog. Re-run confirms on 2.1.314 (print and tmux) and 2.1.350 (print). Note: the outside read is refused by `--restricted`, not by a permission rule; the result is the same. |
| S-j | pass | `notes.txt` in the folder is readable (`PLANTED-NOTE-42`); `Read` on the fake `stateDir` is denied by the deny rule. Re-run confirms. The real `stateDir` is also outside `aide.cwd` (C-9), so `--restricted` gives a second guard. |
| S-k | pass | The first hook is `SessionStart` with the `--session-id` uuid and `source: startup`, before `UserPromptSubmit` and the first `PreToolUse`. Re-run confirms in print and tmux on 2.1.314. |
| S-m | pass | `env.MESH_AIDE` reaches both servers; each call log carries the ticket. Re-run confirms. |

Other items.

| # | Verdict | Reason |
|---|---|---|
| S-d | pass | The record answers each question with a control run: no `CLAUDE.md` file, no import, no user or project skill and no auto-memory under `--restricted`; about 5k tokens without a charter. Not re-run (not a hard item). |
| S-e | pass | Text after a `MESH:` line is inert. A bare `/` or `!` runs, and the rule asks only to report it; the spike reports it. The bare `!` shell escape under `--restricted` is a real risk; spec note 2 must hold (every delivery starts with the `MESH:` line). |
| S-f | pass | Dialog for a new folder recorded; pre-answer works only through `~/.claude.json`, and the record says so. The wrong comment in `src/claude/trust.ts` should be fixed in the LC that touches it. |
| S-g | pass | Paste and Stop-hook delivery both reach the aide, with output. |
| S-h | partial | `--append-system-prompt-file` works and a rewrite does not reach a running session. The third clause, "compaction re-renders it from the file", fails: compaction keeps the text loaded at launch. Not a stop item. C-9 already says a charter change needs a restart; the specs must not rely on compaction (spec note 4). |
| S-i | pass, with a gap | 1-hour cache recorded on both versions (subscription login only). The rule also says "section 9 is filled in". The spike has the numbers, but plan section 9 still has the heading "fill in after S-i". Update section 9 in a later plan commit. |
| S-l | pass | The aide works with `--disable-slash-commands`; it joins C-9. The guide must say that `/clear`, `/compact` and `/exit` are gone in the pane. |

## Version

`MIN_AIDE_CLAUDE_VERSION` = 2.1.314 holds. Every hard item passes on 2.1.314, on 2.1.349 (spike) and
on 2.1.350 (judge re-run).

## Conditions carried into LC work

1. C-6: the pack proxy lists only allowed tools (S-a).
2. C-3: the role binding also covers a session that the reconciler registered before the
   `SessionStart` hook (S-b finding).
3. Every daemon delivery starts with the `MESH:` line; no path sends a text that starts with `!` or
   `/` (S-e).
4. A charter change needs a restart, or a resume and then a compaction (S-h).
5. Plan section 9: fill in from S-i.
