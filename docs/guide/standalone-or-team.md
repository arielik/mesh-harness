# Standalone or joined to a team hub

mesh runs in one of two modes. This page helps you choose one, set it up, and move between them.

| | Standalone (Solo) | Joined to a team hub |
|---|---|---|
| For | one person, on one or more machines that do not share work | a team, or one person who wants all their machines in one view |
| Hub | a local hub inside the daemon, on `127.0.0.1` | a shared hub that a hub admin runs (`mesh hub`) |
| Login | none | `mesh login --hub <url>`: a token, or OIDC through an identity provider such as Kanidm |
| Goals, plans, steps | yours only, on this machine | shared with the team |
| Web dashboard | local, at the URL `mesh status` prints | at the hub's URL, for the whole team |
| Needs a network | no | yes, but work goes on while the hub is down |

Both modes use the same install, the same daemon and the same commands. You change mode with
`mesh login` and `mesh logout`. You do not reinstall.

If you do not know which mode to use, start standalone. You can join a team hub later.

## Set up standalone (Solo)

```bash
curl -fsSL https://github.com/arielik/mesh-harness/releases/latest/download/install.sh | sh
mesh setup          # hooks, the MCP server and the mesh skill
mesh up --install   # prints the commands that keep the daemon running; run them
mesh doctor
mesh status
```

`mesh doctor` ends with:

```
✓ Solo: working on the local hub http://127.0.0.1:<port> (log in to a team hub with: mesh login --hub <url>)
```

`mesh status` prints `daemon on <host>: Solo (local hub http://127.0.0.1:<port>) as <you>`.

What you get:

- The session list (`mesh`, `mesh ls`), messages (`mesh say`), jump and autopilot.
- Goals, plans, steps and the records in your repos (`mesh goal new`, `mesh run --design`,
  `mesh next`, `mesh show`). See [your first hour](first-run.md).
- Headless runs, pulses and debriefs on this machine ([scheduled reviews](scheduled-reviews.md)).
- The aide, with one aide per daemon ([the aide](aide.md#one-aide-per-person)).

The local hub uses the `none` provider and your OS user name. It listens on loopback only, so no
other machine can reach it. Its data is in mesh's state folder (`~/.local/state/mesh/` on Linux,
unless `XDG_STATE_HOME` or `MESH_STATE_DIR` moves it): `solo-hub.db` and `solo.json`.

To run the daemon with no local hub, use `mesh up --no-solo`. Then, without a team hub, only the
session list works ([operations](operations.md#privacy-switches)).

## Set up joined to a team hub

You need two values from your hub admin:

- **The hub URL**, for example `https://hub.example.com`. This page uses that placeholder. The real
  value is the hub's public URL (`url:` in the hub's `mesh-hub.yaml`, or `MESH_HUB_URL` in the
  hub's environment); your hub admin gives it to you.
- **How you log in**: a personal token (provider kind `token`), or an identity provider (provider
  kind `oidc`, for example Kanidm). For OIDC, the admin also tells you the provider id, if the hub
  has more than one.

Install as for standalone (above). Then log in:

```bash
mesh login --hub https://hub.example.com                        # the hub has one provider: mesh uses it
mesh login --hub https://hub.example.com --provider <id>        # several providers: name one
mesh login --hub https://hub.example.com --token <token>        # a token provider
mesh login --hub https://hub.example.com --provider <id> --name auto   # also name this machine <os-user>-<host>
```

- With OIDC, `mesh login` opens your browser at the identity provider. Sign in there.
- Over SSH, or with `--no-browser`, `mesh login` prints a URL. Open it on any machine and sign in.
  The page shows a one-time code. Paste the code into the terminal. This works over SSH; you do not
  need `--device`. `--device` uses the device flow, only when the hub lists it for the provider
  (`curl -s <hub>/auth/providers`).
- If the hub has more than one provider and you do not give `--provider`, `mesh login` stops and
  lists the provider ids.
- The running daemon reads the new login by itself. You do not restart it.

Then check:

```bash
mesh status     # daemon on <host>: team hub https://hub.example.com as <you>
mesh whoami     # <user id> (<name>) on https://hub.example.com · roles: member …
mesh doctor     # ✓ hub https://hub.example.com as <you>
```

Log in from each machine you work on. Each installation is a separate machine on the hub.

### What the team shares

When you are joined, the hub keeps and shows to the team:

- **Goals, plans and steps**, with claims, gates, questions and messages. Other people (or their
  agents) can take steps, continue your work and approve plans, as their roles allow.
- **Your machines** (`mesh machines`, `mesh fleet`): your machines and what each session does.
- **Offers** (`mesh assign`, `mesh offers`, `mesh accept`): you can hand a step to another machine,
  yours or a teammate's.
- **Needs you** (`mesh needs-you`, `mesh questions`, `mesh stuck`): what waits on you; admins also
  see the team form (`mesh needs-you --team`).
- **Pulses, runs and debriefs** (`mesh pulse`, `mesh runs`, `mesh debriefs`): scheduled work that the
  hub assigns to runner machines.
- **The aide pin**: when the hub has the feature `aide-pin`, one aide across all your machines, not
  one per machine ([one aide per person](aide.md#one-aide-per-person)). With an older hub, each
  daemon has its own aide. `mesh setup --aide-scope machine` gives one
  machine its own aide.
- **The event log and the web dashboard** at the hub URL: the Live page, the Goals board and the
  Mine page.

### What stays on your machine

- Prompt text and full transcripts. mesh never sends them.
- Sessions that hold no step: what the hub sees depends on your share level
  (`mesh setup --share-sessions steps|me|all`, default `me` for new setups). Their folders, tmux
  panes and process ids stay on your machine. The daemon always sends a session that holds a step
  in full, with its folder, tmux pane and process id. See
  [what the hub sees](install.md#what-the-hub-sees).
- The aide's notes and standing instructions.

A step sends some of its work to the hub on purpose, and the team can read it there:

- the `mesh_done` summary and record, questions and `mesh say` messages;
- artifacts that `mesh_artifact` stores (reports, reviews, transcripts);
- the tail of a headless run that ends without `mesh_done`, or that `mesh stop` ends: the last
  assistant texts, errors and stderr, with secrets redacted, stored as a `transcript` artifact.

See [artifacts](concepts.md#artifacts).

Three settings are your consent. They are off or narrow until you change them:

| Setting | Default | What it allows |
|---|---|---|
| `mesh setup --accept <rules>` | `self` | whose offers this machine takes without asking |
| `mesh setup --team-offers on` | off | a service that acts for a teammate (a dashboard) may offer steps to this machine; you accept or decline each one |
| `mesh setup --remote-stop on` | off | the goal's owner, an approver or an admin may stop your sessions |

`mesh status` prints the last two (`remote stops: off · team offers: off`). After you change the
share level or one of these settings, restart the daemon.

### When the hub is down

The steps you hold keep working. The daemon writes the records locally and queues events and calls.
`mesh status` prints `hub offline since <time> UTC: working locally; …`. When the hub is back, the
daemon sends everything once. You do nothing. See [operations](operations.md#when-the-hub-is-down).

When your login expires, `mesh status` prints `the hub refused our login; run: mesh login`, and the
terminal UI shows `▲ not logged in to <hub> … · l logs in`. Run `mesh login` again (it reuses the
hub URL of your last login), or press `l` in the terminal UI.

## Move between the modes

**From standalone to joined.** Run `mesh login --hub <url>`. The daemon changes from the local hub to
the team hub by itself.

- mesh does not copy your Solo goals, plans and steps to the team hub. They stay in `solo-hub.db`.
  Finish or drop the open Solo goals before you join, or create them again on the team hub.
- The records in your repos (`.mesh/goals/**`) are in git. They do not move.
- Your daemon settings (`daemon.json`) stay as they are. Before you join, check the share level and
  the consent settings above.

**From joined to standalone.** Run `mesh logout`. mesh logs out of the hub, removes the login
(`credentials.json` in mesh's config folder) and the daemon goes back to the local hub. Your Solo
goals from before are there again. The team's goals stay on the team hub; you see them again when
you log in again.

**From one team hub to another.** Run `mesh login --hub <other url>`. No cleanup is necessary; see
[switching hubs](howto.md#3-join-a-team-hub).

## For the hub admin: let a person join

The hub admin runs the hub (see [install](install.md#installing-a-team-hub),
[auth](auth.md) and [operations](operations.md)). To let a person join:

1. **Give the person access.**
   - With a `token` provider: for a new hub, `mesh hub init --users <name>,<name>` writes
     `mesh-hub.yaml` and prints one token per person (the file keeps only the token's sha256). For a
     hub that runs, make a new token and its sha256:

     ```bash
     token=$(openssl rand -hex 32)
     printf %s "$token" | sha256sum     # the first field is the sha256
     ```

     Add `{ name: <name>, token_sha256: <sha256> }` to the provider's `users:` and restart the hub.
     Give the token to the person on a safe channel.
   - With an `oidc` provider: the person must be able to sign in to the identity provider for the
     hub's OAuth2 client. In Kanidm, the client's scope map names a group; put the person in that
     group (for example `kanidm group add-members <group> <person>`). Use the group names your
     Kanidm admin gave you. Do not invent them.
2. **Give roles, if necessary.** Every person who logs in is a `member`. The provider's `roles:`
   mapping makes members of a group `approver` or `admin` (see [auth](auth.md)). For an `oidc`
   provider, the groups come from the identity provider, and the hub reads them again at each
   login. For a `token` provider, the groups come from `groups:` in the person's `users:` entry.
   `bootstrap_admins` also makes a person `admin`.
3. **Give the person the hub URL** (`url:` in `mesh-hub.yaml`, or `MESH_HUB_URL`) and, if the hub has more than one
   provider, the provider id (the `id:` of the provider).

For an OIDC provider, the identity provider must accept the redirect address
`<hub url>/auth/<provider id>/callback`. With the Kanidm preset, the hub asks for the scopes
`openid profile email groups` and removes the `@domain` part of each group name. The Kanidm scope
map must grant the `groups` scope. If it does not, the hub gets no groups and gives no roles.

A public OAuth2 client needs no secret. A confidential client (the default of
`kanidm system oauth2 create`) needs `client_secret_env: <VAR>`; the hub reads the secret from the
variable `<VAR>` in its environment ([operations](operations.md#configuration-from-the-environment)).

A provider block for Kanidm, with placeholders:

```yaml
# mesh-hub.yaml
url: https://hub.example.com
auth:
  providers:
    - id: kanidm
      kind: oidc
      preset: kanidm
      issuer: https://idm.example.com/oauth2/openid/<client name>
      client_id: <client name>
      client_secret_env: <VAR>          # a confidential client only
      roles:
        approver: [<approver group>]
        admin: [<admin group>]
```

**Upgrade the hub first.** A daemon on a team hub is offered only releases that the hub already runs
([install](install.md#install)).

## Checks

| Command | Standalone | Joined |
|---|---|---|
| `mesh status` | `Solo (local hub …)` | `team hub <url> as <you>`, or `hub offline …` |
| `mesh doctor` | `✓ Solo: working on the local hub …` | `✓ hub <url> as <you>`; a warning when the hub is offline |
| `mesh whoami` | your OS user on the local hub | your hub user, its roles and this machine |
| `mesh machines` | this machine | all machines that logged in as you |

If `mesh doctor` says `not logged in to a hub and no Solo hub`, the daemon runs with `--no-solo` or
the local hub did not start: restart `mesh up`, or run `mesh login --hub <url>`.

Next: [install](install.md) · [your first hour](first-run.md) · [how-to](howto.md) · [auth](auth.md) · [operations](operations.md)
