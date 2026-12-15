# RL-36 diff review, round 1

Commit a6cf8f1 (feat/tui-columns). Reviewer: an independent Claude subagent (Opus 5.5), 2026-12-15.
Verdict: no major finding. Three minor findings and four nits.

| # | Severity | Finding | Answer |
|---|---|---|---|
| M1 | minor | `cell` counted code points: an emoji or CJK name made a row wider than the terminal, so the screen scrolled. | Fixed: `textWidth` counts wide characters and emoji as 2 in `cell` and `fit`. Test with emoji at widths 20–100. |
| M2 | minor | CTX kept the old value after `/clear` (a new transcript with no assistant message yet). | Fixed: a read that finds none removes `ctxTokens`. Daemon test. |
| M3 | minor | Below 22 columns, NAME + STATUS + AGE overflow. | Fixed: each row and the header are cut to the width as a last step. |
| N1 | nit | `mesh -o --help` failed with "unknown column"; `mesh ls --columns --json` took `--json` as the list. | Fixed: `--help` prints the usage; a value that starts with `-` is refused. |
| N2 | nit | `readTail` used `statSync(path)` after `openSync`. | Fixed: `fstatSync(fd)`. |
| N3 | nit | `ctxTried` only grows. | Kept: one id per session for the daemon's life. |
| N4 | nit | The spec named only Esc to cancel the picker. | Spec now names Esc, `q`, `c` and Ctrl+C. |
