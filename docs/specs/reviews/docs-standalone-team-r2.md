Author-role: reviewer

Verdict: APPROVED

# Standalone-or-team guide review, round 2

Scope: `git diff origin/main...HEAD` at 7508bbb on `feat/docs-solo-team`: the page
`docs/guide/standalone-or-team.md`, its links from `README.md`, `docs/README.md`, `overview.md`,
`install.md`, `first-run.md` and `howto.md`, and the `mesh setup --help` fix (r1 m6).

Method: each r1 finding checked against the new text. Each command, flag, output text, config key
and default checked again against the code (`src/up.ts`, `src/cli/hub-commands.ts`,
`src/cli/mesh-commands.ts`, `src/cli/login.ts`, `src/hub/config.ts`, `src/auth/identity.ts`,
`src/core/roles.ts`) and with `node src/main.ts <cmd> --help` (`setup`, `up`, `login`, `logout`,
`doctor`, `whoami`, `machines`) in scratch `MESH_CONFIG_DIR`, `MESH_STATE_DIR` and
`CLAUDE_CONFIG_DIR`. Link anchors checked against the target headings. `test/docs-*.test.ts` and
`test/upgrade-cli-rl33.test.ts`: 34 files, 105 tests, all pass.

## The r1 findings

- M1 fixed. The page now says that mesh never sends prompt text or full transcripts, and lists what a
  step sends on purpose (the `mesh_done` summary and record, questions, `mesh say` messages,
  `mesh_artifact` artifacts, the redacted transcript tail of a headless run that ends without
  `mesh_done` or that `mesh stop` ends). It links to `concepts.md#artifacts`. This agrees with
  `concepts.md`.
- M2 fixed. Folders, tmux panes and process ids stay local only for sessions that hold no step; the
  page says that a session that holds a step goes in full. This agrees with `install.md` (What the
  hub sees) and `syncedSessions`.
- m1 fixed: "After you change the share level or one of these settings, restart the daemon."
- m2 fixed: `client_secret_env` for a confidential client, none for a public client, and the
  `groups` scope in the Kanidm scope map. `client_secret_env` is in the provider schema
  (`src/hub/config.ts`).
- m3 fixed: `url:` or `MESH_HUB_URL` (`MESH_HUB_URL` wins, `src/hub/config.ts`).
- m4 fixed: the aide pin needs the hub feature `aide-pin`; an older hub gives one aide per daemon.
- m5 fixed: `openssl rand -hex 32` and `sha256sum` (the schema wants 64 lowercase hex characters,
  which `sha256sum` gives); `groups:` in the `users:` entry for a token provider; `bootstrap_admins`.
  Roles come again from the groups at each login (`src/auth/identity.ts`).
- m6 fixed: `mesh setup --help` lists `--aide`, `--aide-dir`, `--aide-model`, `--aide-digest` and
  `--aide-scope`; the test in `test/upgrade-cli-rl33.test.ts` holds it.

## Checked again

- `mesh up [--no-solo]` and `mesh up --install` (writes a user service and prints how to enable it).
- `mesh login` flags: `--hub`, `--provider`, `--token`, `--device`, `--no-browser`,
  `--name <nickname>|auto` (`auto` = `<os-user>-<host>`). `mesh logout` posts `/auth/logout` and
  removes `credentials.json`.
- `mesh whoami` output `<id> (<name>) on <hub> · roles: …`, as the page shows.
- "Upgrade the hub first" agrees with `install.md` (Install).
- No real host, URL or IP: only `hub.example.com`, `idm.example.com` and placeholders. The page
  says where each real value comes from.
- No contradiction with `install.md`, `howto.md` (3. Join a team hub), `operations.md`, `auth.md`,
  `aide.md` or `concepts.md`.

## Major

None.

## Minor

m1. "From joined to standalone": `mesh logout` takes the daemon back to the local hub only if the
daemon started without `--no-solo`. The Checks section covers the `--no-solo` case, so a reader can
recover. Optional: add "(unless the daemon runs with `--no-solo`)".

m2. (Code, not this page.) The error text of `aideFlags` (`src/cli/mesh-commands.ts`) reads
`usage: mesh setup --aide on|off [...]`, as if `--aide` were required, but `--aide-scope machine`
alone is valid. The help text is now correct. Optional follow-up.

## Verdict

APPROVED. All r1 findings are fixed. Every command, flag and fact on the page agrees with the code
and the other guide pages. A new reader can choose a mode, set it up and move between the modes.
