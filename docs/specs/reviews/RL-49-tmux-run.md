Author-role: reviewer

# RL-49 AC-14: the manual tmux run with a logged-in Claude (after the release)

Verdict: PASS

Run on 2026-12-17, after the release, with the owner's approval. Build: `main` (mesh 0.1.70, `node
src/main.ts`), tmux 3.4, Claude Code 2.1.351. Isolation as in `RL-45-tmux-run.md` ("Isolation"):
scratch `MESH_CONFIG_DIR`, `MESH_STATE_DIR`, `CLAUDE_CONFIG_DIR`, `XDG_DATA_HOME`,
`MESH_AIDE_HOME`, a private tmux server (`TMUX_TMPDIR`), port 31878, `--no-solo`. The scratch Claude
config had a symlink to the person's credentials file (no copy); it was removed after the run. The
person's tmux server, the box's running daemon and its config were not touched.

Setup: the person's own sessions `mesh` (windows `one`, `two`), `work` (the TUI) and `zeta`. One
tmux client attached to `work` through a pseudo-terminal; its keys came from a FIFO.

| Step | Result |
|---|---|
| `mesh aide ask` (start on first use) | the aide is in a new session `mesh-aide` (1 window `aide`); `mesh` keeps its 2 windows |
| `show-options -t =mesh-aide: detach-on-destroy` | `detach-on-destroy off` |
| Trust question | shown in `mesh-aide:aide`, answered `Yes`; the aide answered turn 1 |
| Enter on the `AIDE` row, client in `work` | client in `mesh-aide` |
| `prefix + L` | client back in `work` |
| Jump, then `mesh aide restart` | prints `aide working: restarting: you asked`; the restart begins at once; note `n1` written; new pane; client in `work` (not `zeta`), still attached |
| Jump, then `mesh aide stop` | `aide stopped: stopped by mesh aide stop`, at once; client in `work`, still attached; `mesh-aide` gone |
| `mesh aide start` | `aide starting: in tmux session mesh-aide; if Claude asks to trust the folder, answer it: mesh aide` |
| Jump, then the person ends Claude | client still attached, in `mesh` (one of the remaining sessions, the fallback of REQ-TS-1) |
| The session `mesh` | the same 2 windows at every step; no key bound |

Observations (minor):
- O1: the spec's `/exit` does not work in the aide: its Claude runs with slash commands turned off,
  so `/exit` is `Unknown command`. The person ends it with Ctrl+C twice. The AC text should say
  "ends Claude (Ctrl+C twice)".
- O2: the daemon counts the person's own exit (`prompt_input_exit`) as a crash, and starts the aide
  again 1 minute later (`starts again at …`). This is RL-45 behaviour (a daemon end is only one that
  the daemon asked for), but a person who exits the aide on purpose may not expect a restart. A
  later change can treat `prompt_input_exit` as a stop.
- O3: after a restart, the TUI cursor can be on an `ENDED` row, so Enter does not jump to the aide.
  Not a fault of RL-49.
- O4: during the trust question, `mesh aide status` at about 13 s showed `starting` with no hint;
  the hint is in the `mesh aide start` output. Not checked later in this run.

Cleanup: the aide stopped, the scratch tmux server killed, the scratch daemon stopped (port 31878
free), the FIFO writer ended, the credentials symlink removed.
