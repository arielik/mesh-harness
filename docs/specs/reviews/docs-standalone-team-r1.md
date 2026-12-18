Author-role: reviewer

Verdict: CHANGES_REQUESTED

# Standalone-or-team guide review, round 1

Scope: `git diff origin/main...HEAD` at 30e79f6 on `feat/docs-solo-team`: the new page
`docs/guide/standalone-or-team.md` and its links from `README.md`, `docs/README.md`,
`docs/guide/overview.md`, `install.md`, `first-run.md` and `howto.md`.

Method: each command, flag, output text, file name and default checked against the code at this
commit (`src/up.ts`, `src/cli/hub-commands.ts`, `src/cli/login.ts`, `src/cli/mesh-commands.ts`,
`src/cli/hub-client.ts`, `src/daemon/hub-link.ts`, `src/hub/config.ts`, `src/auth/oidc.ts`,
`src/core/roles.ts`, `src/protocol/config.ts`) and with `node src/main.ts <cmd> --help` in scratch
`MESH_CONFIG_DIR`, `MESH_STATE_DIR` and `CLAUDE_CONFIG_DIR`. Each link anchor checked against the
headings of the target page. `test/docs-*.test.ts`: 33 files, 101 tests, all pass.

## What is correct

- The two modes, and the mode change with `mesh login` / `mesh logout` and no restart: `up.ts`
  always starts the Solo hub unless `--no-solo`; `HubLink.credentials()` changes to the Solo
  credentials when `credentials.json` is gone and to team mode when it is there.
- Solo hub facts: `127.0.0.1:0`, provider `local` of kind `none`, user from `$USER`,
  `solo-hub.db` and `solo.json` in the state folder (`resolvePaths`).
- `mesh login` flags (`--hub`, `--provider`, `--token`, `--device`, `--no-browser`, `--name auto`),
  the one-provider default, the stop with the provider list, and the reuse of the last hub URL.
- `mesh logout` removes `credentials.json`. `mesh whoami`, `mesh status`, `mesh doctor` texts match
  the code (`Solo (local hub …)`, `team hub … as …`, `hub offline since … UTC: working locally; …`,
  `the hub refused our login; run: mesh login`, `remote stops: off · team offers: off`,
  `✓ Solo: working on the local hub …`, `not logged in to a hub and no Solo hub`).
- `mesh setup` flags `--share-sessions`, `--accept`, `--team-offers`, `--remote-stop`,
  `--aide-scope machine`; the defaults `me` (new setups), `self`, off, off.
- Every team command named exists (`machines`, `fleet`, `assign`, `offers`, `accept`, `attention
  --team`, `questions`, `stuck`, `pulse`, `runs`, `debriefs`).
- Kanidm preset: scopes `openid profile email groups`, `strip_domain` (`src/auth/oidc.ts`); redirect
  `<url>/auth/<id>/callback` (`service.ts`); `roles:` per provider; every login gets `member`
  (`core/roles.ts`). `mesh hub init --users` as in `src/main.ts`.
- No real host, URL or IP: only `hub.example.com`, `idm.example.com` and placeholders.
- The links resolve (`install.md#install` is the H1 slug; the other anchors are H2 headings).

## Major

M1. "What stays on your machine" says: "Prompt text, agent output and transcripts. mesh never sends
them." This is wrong, and it contradicts `concepts.md` (Close-as-fail, Stopping a headless run,
Artifacts). A headless run that ends without `mesh_done`, or that `mesh stop` ends, stores a
`transcript` artifact on the hub (the tail of the run: last assistant texts, errors, stderr, secrets
redacted). `mesh_artifact` stores reports, reviews and transcripts on the hub. `mesh_done` summaries,
questions and `mesh say` messages also go through the hub. Fix: say that mesh never sends prompt
text and never sends a full transcript, and list what a step sends on purpose (the `mesh_done`
summary and record, questions, messages, artifacts, and the redacted transcript tail of a headless
run that ends without `mesh_done`). Link to [concepts](../../guide/concepts.md#artifacts).

M2. The same list says: "Folders, tmux panes and process ids of your sessions" stay on the machine.
This is true only for sessions that hold no step. `syncedSessions` (`src/daemon/hub-link.ts`) sends
a session that holds a step in full (with `cwd`, `pane`, `pid`); only `sessionMetadata`, for
sessions without a step, clears them. `install.md` ("What the hub sees") says the same: "the daemon
always reports a session in full while it holds a mesh step". Fix: "For sessions that hold no
step: their folders, tmux panes and process ids." Or merge this bullet into the share-level bullet
above it.

## Minor

m1. The consent table and the share-level bullet do not say to restart the daemon after the change.
`install.md` ("restart the daemon" after `--share-sessions`) and `operations.md` (RL-26: "restart
the daemon after changing either setting") say it. Add one sentence under the table.

m2. The Kanidm provider block has no `client_secret_env`. A Kanidm OAuth2 client made with
`kanidm system oauth2 create` is confidential and needs its secret
(`client_secret_env: <VAR>`, read from the hub's environment; see `operations.md`). Say: a public
client needs no secret; a confidential client needs `client_secret_env`. Also say that the scope map
must grant the `groups` scope, else the hub gets no groups and no roles.

m3. "The real value is the `url:` in the hub's `mesh-hub.yaml`." `MESH_HUB_URL` in the hub's
environment overrides `url:` (`src/hub/config.ts`). Say "the hub's public URL (`url:` in
`mesh-hub.yaml`, or `MESH_HUB_URL`)".

m4. "The aide pin: one aide across all your machines" is true only when the team hub has the
feature `aide-pin` (`aide.md`, One aide per person). With an older hub the rule is one aide per
daemon. Add "when the hub has the feature `aide-pin`".

m5. Admin step 1, token provider: the page does not say how to make the new token and its sha256
(for example `openssl rand -hex 32`, then `printf %s <token> | sha256sum`). Step 2 says roles come
from "an IdP group"; for a `token` provider they come from the `groups:` of the user entry, and
`bootstrap_admins` also gives `admin` (`auth.md`). One sentence each.

m6. (Code, not this page.) `mesh setup --help` does not list `--aide-scope` (nor the other `--aide*`
flags), but the page tells the reader to use it. The flag exists (`aideFlags` in
`src/cli/mesh-commands.ts`). Track as a separate fix of the help text.

## Verdict

CHANGES_REQUESTED: M1 and M2 are wrong privacy facts that contradict `concepts.md` and
`install.md`. The rest of the page is correct and complete for a new reader.
