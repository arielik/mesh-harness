# Status reads

Eight commands show what needs you, what is stuck, what ran and how the last audit went. Each
command asks the daemon on this machine. The daemon reads the hub with its device token and sends
back a text form and, with `--json`, the hub's data. Nothing here starts a model and nothing here
writes to the hub, except [POST /local/act](#decisions-through-the-daemon-post-localact), which takes
four decisions for a local surface such as the terminal UI.

- [The commands](#the-commands)
- [When something is down](#when-something-is-down)
- [The route GET /local/read/:view](#the-route-get-localreadview)
- [The views](#the-views)
- [--json on five other commands](#--json-on-five-other-commands)
- [Decisions through the daemon: POST /local/act](#decisions-through-the-daemon-post-localact)

All examples below are examples: your ids, ages and texts are different.

The [aide](aide.md) reads the same views (`mesh aide`): ask it a question in a terminal.

## The commands

Each command prints one row per item, ids first, then the age (`45s`, `2h`, `3d`), then the rest.
A command prints at most 20 rows. When there are more, the last line tells you how many and which
command prints all of them:

```
… 10 more: mesh needs-you --json
```

`N+` (for example `… 3+ more`) means the hub cut its own answer, so there can be more than N.

Every text that a person or an agent wrote (titles, question texts, reasons, summaries) and every
other string from the hub is cleaned before it is printed: escape sequences, control characters
and characters that can reorder text on a screen are removed, a tab or a line break becomes a
space, and a text is cut at 200 characters (it then ends with `…`).

With `--json`, each command prints the data of the read (the hub's answer, or the join named
below) instead of the text. The data is not cleaned and not cut. The JSON escapes control and bidi
characters as `\uXXXX`, so a terminal never runs them; `JSON.parse` gives the same values.

### mesh needs-you

Needs you: what waits on you: plans and gates to approve, open questions, sessions that need you, offers,
overdue debriefs, failed, parked, paused and stalled steps. Grouped by kind, newest first in each
kind. The count after a kind is the count of that kind, also when the list is cut.
`mesh attention` is its alias (the same command, flags and output).

```
$ mesh needs-you
approval (2)
  G2.gate  8h  Gate R1 for G2 "work goal" waits for a decision
  G1  9h  Plan v2 for G1 "plan goal" awaits approval
question (1)
  #2  2h  lunch?
needs_you (1)
  s-ny  31m  svc: permission
```

`mesh needs-you --team` shows every open item of the team, one row per item:
`<kind> <step or goal> <who> <age> <text>`. Only an admin can read the team form; a member gets
`the team form is for admins` (exit 1). With no item: `Nothing needs you.`

#### Snooze an item

A snooze puts a Needs-you item aside until a time (hub feature `attention-snooze`). It is kept on the
hub for the whole team: the item leaves every Needs-you list (yours, the team form, the terminal UI, the
dashboard) until the snooze ends, and it is back at once when you unsnooze it.

```
$ mesh needs-you snooze G2.fail --until 4h
G2.fail snoozed until 2026-11-20 16:00; mesh needs-you unsnooze G2.fail undoes it
$ mesh needs-you unsnooze G2.fail
G2.fail is back in Needs you
```

- `<id>` is what the list shows for the item: a step id, a goal id, `#<question>`, or at least 8
  characters of a session id. A value with `:` is sent as the item's key (`failed:G2:G2.fail:-`, or a
  key of the team form). An id that names no item prints `no Needs-you item <id>` (exit 1); an id that
  names more than one prints `<id> names <n> items; use a key:` and the keys (exit 2).
- `--until <when>`: `<n>m`, `<n>h` or `<n>d` from now, or an ISO 8601 date-time
  (`2026-12-24T09:00`); default `1d`, at most 30 days. Another value prints the usage line (exit 2) and
  calls no hub.
- A snooze is per subject: the plan of a goal, a gate, a question, a step's failure (park, pause,
  stall, offer, overdue debrief), a session. Snoozing the team key of a thing also hides your personal
  item of it, and the other way round. A second snooze of the same subject moves its end.
- You may snooze an item that is in your list, an item of the team form that waits on you, and, as an
  admin, any item of the team form. An item that waits on nobody (for example `ready-unclaimed`) is
  for admins only.
- When the hub left snoozed items out, the list ends with `<k> snoozed: mesh needs-you --snoozed`.
  `mesh needs-you --snoozed` lists them too, each line ending with
  ` · snoozed until <YYYY-MM-DD HH:MM> by @<user>` (your local time).
- A hub refusal prints the hub's error (exit 1). A hub without `attention-snooze` prints
  `the hub is older than this command (no attention-snooze); upgrade the hub` (exit 1).
- The routes are `POST /v1/attention/snooze` and `POST /v1/attention/unsnooze` ([auth](auth.md));
  `GET /v1/attention` and `GET /v1/live` take `snoozed=exclude` (default) or `include`.
- The `z` key of the terminal UI is still a snooze of one hour in that terminal only.

### mesh questions

The open questions of agents: `#<id> <age> @<from> <step or -> <text>`.

```
$ mesh questions
#1 4h @bob G2.stall which branch?
```

With none: `No open questions.`

### mesh stuck

Stuck sessions and stuck steps of the whole team (from `GET /v1/stuck`), then your own parked,
paused and failed steps and your gates (from your attention). Each row ends with what it waits on:

```
$ mesh stuck
s-bob 45m G2.pause svc waits on @bob: permission
G2.stuck 6h svc 41 turns, no commit since 6h @ann
G2.park 8h parked: G2.park is parked: round cap (3)
G6.p 1h paused: holder went away
G2.fail 7h failed: G2.fail failed: tests failed
G2.gate 8h waits for your gate decision
```

A stuck session names the person it waits on (`waits on @bob`), not you. A step that is in both
parts is shown once, in the stuck part. `--repo R` keeps the rows of repo R; a short name
(`--repo mesh-harness`) also matches a full id (`github.com/o/mesh-harness`), as
`GET /v1/steps?repo=R` does. With `--repo`, the daemon also reads every step of the hub once. With
none: `Nothing is stuck.`

### mesh runs

Headless runs: first the runs of this machine (`<step> <state> <age> <repo>`; the state is that of
the run, for example `queued` or `running`), then the runs that closed a round on the hub
(`<step> r<round> <outcome> <age> <repo> <turns>t`).

```
$ mesh runs --since 2d
G9.q queued 1m svc
G7.review r1 done 3h svc 12t
```

`--since D` takes a duration (`30m`, `4h`, `7d`) or an ISO time with a time of day
(`2026-12-01T00:00Z`). It filters the hub runs only. `2026-12-01` without a time, or any other text,
is a usage error (exit 2). With none: `No runs.`

### mesh health

The health scorecard, one row per pulse:
`<pulse> <on or paused> <schedule> · last <state> <age> · runs <n> · accepted <n>`.

```
$ mesh health
p-1 on every 1d at 06:00 · last fired 6h · runs 3 · accepted 2
p-2 on every 7d · no slot yet · runs 0 · accepted 0
```

### mesh debriefs

Your debriefs: `<step> <state> <items> items <read or unread> <repo> <title>`. With none:
`No debriefs.`

### mesh changes

New versions of agents, profiles and presets:
`<kind> <key> <hash, 12 characters> <age> <source>[ <goal>]`. `--since D` as for `mesh runs`. With
none: `No changes.`

### mesh audit

The newest fired slot of the review pulses (pulses whose plan has a step of kind `review`), in
three lines: the slot and its goal, the item counts, and the delta to the earlier complete slot.

```
$ mesh audit
p-1 "Weekly audit" slot 2026-12-14T06:00:00.000Z fired 2d ago · goal G12 done
items: raised 3 · open 1 · confirmed 0 · accepted 2 · dismissed 0 · deferred 0 · resolved 0
delta to 2026-12-07T06:00:00.000Z (G10): raised +1, new +1, regression 0
```

`mesh audit <pulse>` reads that pulse (it must have a review stage). `mesh audit --repo R` reads the
review pulses with a step in repo R. `<pulse>` and `--repo` together are a usage error (exit 2).
The hub writes a delta only for a `done` goal with an earlier complete slot; else the third line is
`delta: none (goal not done, or no earlier complete slot)`. With no fired slot: `no fired slot`.

## When something is down

| What | What the command does |
|---|---|
| No daemon on this machine | `mesh is not running here: mesh up`, exit 1 |
| The daemon does not answer within 30 s | `the mesh daemon did not answer within 30 s`, exit 1 |
| The daemon is older than the command | `the mesh daemon is older than this command; restart it: mesh upgrade --restart`, exit 1 |
| The hub is offline | the text `the hub is offline: …` on stderr, exit 1, nothing on stdout |
| The hub is offline, `mesh runs` | the runs of this machine on stdout, after the line `the hub is offline: runs of this machine only`, exit 0; with `--json`: `{"hub": null, "local": [...]}` |
| The hub answers too slowly | `the hub did not answer this read within 20 s`, exit 1 |
| No hub login | `not logged in to a hub; run: mesh login`, exit 1 |

"Offline" is the state of the daemon's hub link. A hub that does not answer one call within the
link's own bound (10 s) puts the link offline, and the read answers as offline. A hub that answers
each call, but too slowly to finish the whole read in 20 s, gives `hub-unreachable`.

## The route GET /local/read/:view

The commands use one route of the daemon. Any local client with the daemon key can use it too.

```
GET /local/read/:view?id=&repo=&team=1&since=&limit=&format=text|json
```

Reply 200:

```json
{ "view": "attention", "at": 1797422400000, "offline": false, "text": "…", "json": {}, "authored": ["goal:G2", "step:G2.gate"] }
```

- `at`: the daemon's time of the read (ms).
- `json`: only with `format=json`. The hub's answer as it is, or the join of the view (`goal`:
  `{goal, timeline}`; `stuck`: `{stuck, waiting}`; `audit`: `{audit}`; `runs`: `{hub, local}`).
- `authored`: the source labels (`goal:G1`, `step:G1.a`, `question:12`, `session:<8 characters>`,
  `item:<fp>`, `pulse:P3`, `run:<runId>`) of the texts in `text` that a person or an agent wrote,
  each once. An attention item of a kind that this daemon does not know gets `attention:<kind>`.
- `offline: true`: the hub link is offline. `text` then starts with `the hub is offline: `, and there
  is no `json` (except for `runs`, whose `json` is `{hub: null, local: [...]}`).

Arguments: `id`, `repo`, `team=1`, `since` and `limit` (1 to 200, default 20), as the view takes
them (see the list below). `since` is a duration or an ISO time with a time of day; the daemon sends
it to the hub in milliseconds.

Errors have the body `{error, code}`:

| Status | Code | When |
|---|---|---|
| 404 | `view-unknown` | the view is not in the list |
| 400 | `view-args` | an argument the view does not take, a bad value, a missing `id`, `id` and `repo` together on `audit`, a pulse without a review stage on `audit` |
| 403 | `team-forbidden` | `team=1` from a member who is not an admin (from the hub) |
| 4xx | the hub's code, else `hub-refused` | any other refusal of the hub (for example 404 for an unknown goal, 409 `step-not-ready` from `suggest`) |
| 409 | `hub-login` | this daemon has no hub login, or the hub refused it |
| 502 | `hub-unreachable` | the hub answered 5xx or a body that is not JSON, or the read passed its deadline |

The hub calls of one read run at most 4 at a time. One read has a deadline of 20 s.

## The views

| View | Arguments | Source | Command |
|---|---|---|---|
| attention | team, snoozed | `GET /v1/attention` (`?team=1`, `?snoozed=include`) | `mesh needs-you [--team] [--snoozed]` |
| questions | - | `GET /v1/questions?state=open` | `mesh questions` |
| stuck | repo | `GET /v1/stuck` and the parked, paused, failed and gate items of `GET /v1/attention` | `mesh stuck [--repo R]` |
| sessions | - | `/local/sessions` | `mesh ls --json` |
| fleet | - | `GET /v1/fleet` | `mesh fleet --json` |
| ready | id (a goal), repo | `GET /v1/steps?ready=1`, then the `--repo` rule of `mesh next` | `mesh next --json` |
| goal | id | `GET /v1/goals/:id` and its timeline | `mesh show --json` |
| goals | - | `GET /v1/goals` | `mesh goal ls --json` |
| offers | - | `GET /v1/offers` | `mesh offers --json` |
| audit | id (a pulse), repo | pulses, their details and run cards | `mesh audit` |
| findings | id (a lineage) | `GET /v1/items?lineage=<id>`; with no id, `GET /v1/findings/rollup` | `mesh items --json` |
| pulses | - | `GET /v1/pulses` | `mesh pulse ls --json` |
| pulse | id | `GET /v1/pulses/:id` | `mesh pulse show --json` |
| health | - | `GET /v1/health` | `mesh health` |
| runs | since | `GET /v1/runs` and `/local/runs` | `mesh runs` |
| debriefs | - | `GET /v1/debriefs` | `mesh debriefs` |
| changes | since | `GET /v1/changes` | `mesh changes` |
| agents | id (a name) | `GET /v1/agents` (`?name=`) | `mesh agents [--name <id>] --json` |
| deciders | - | `GET /v1/deciders` | `mesh decider list --json` |
| suggest | id (a step) | `GET /v1/steps/:id/suggest` | none |
| status | - | `/local/status` | `mesh status` |
| drafts, coordinators, threads | - | none in this release: `<view>: not available on this hub` | none |

Every view also takes `limit`. `sessions` and `status` never call the hub.

## The event stream GET /local/events

A local client with the daemon key can follow the daemon's state as Server-Sent Events instead of
polling `/local/sessions`. `DaemonClient.events()` is the client; an older daemon answers 404 on
the route, and callers then keep polling.

```
GET /local/events            (header x-mesh-key, as every /local route)
```

| Event | Data | When |
|---|---|---|
| `hello` | `{rev, schema: 1, bootId, snapshot, status}` | on connect; `snapshot` is what `/local/sessions` returns, `status` what `/local/status` returns. Replace all state with it |
| `session` | `{rev, session}` or `{rev, sid, gone: true}` | a session in the list changed (sent in full), or left the list |
| `messages` | `{rev, messages, gone}` | messages added or changed (in full); `gone`: ids that left the list |
| `status` | `{rev, status}` | login, hub link, update or Claude version changed |
| `invalidate` | `{rev, what, aide?}` | re-read these views: `attention`, `offers`, `fleet`, `pulses`, `aide`, `goals`. `aide`: the aide's sids, when they changed |
| `: ping` | (a comment) | every 15 s |

- `rev` is one counter of the daemon. After `hello`, each event's `rev` is the one before plus
  one. A jump, a new `bootId` (a restart) or a dropped stream is a gap: reconnect and take a new
  `hello`. The daemon keeps no replay buffer.
- Changes within about 25 ms go out together, so a burst of hooks is one `session` event. A
  daemon with nothing happening sends only the ping.
- The hub's own stream is forwarded: a hub `changed` (and a reconnect to the hub) becomes
  `invalidate` of `attention`, `fleet`, `pulses` and `goals`; a `wake` becomes `offers` and
  `attention`.
- At most 16 clients. One more gets 429 `{error, code: "events-busy"}`; poll meanwhile. A client
  more than 1 MiB behind is dropped and reconnects.
- A client reconnects after 35 s without a byte, or when its clock jumps (sleep).
- CTX and the last answer still come from the 30 s transcript sweep; the stream carries them when
  the sweep changes them.

## --json on five other commands

These commands read the hub as before. With `--json` they print the hub's body (escaped as above)
instead of the text; without it their output does not change.

- `mesh goal ls [...] --json`: `{"goals": [...]}` (`{"goals": []}` when there are none).
- `mesh goal show <G> --json`: the body of `GET /v1/goals/:id`.
- `mesh show <G> --json`: the same body.
- `mesh next [--repo R] [--goal G] --json`: `{"steps": [...]}` after the `--repo` filter.
- `mesh decider list --json`: the body of `GET /v1/deciders`.

## Decisions through the daemon: POST /local/act

Each item of the personal attention form (`GET /v1/attention`, the `attention` view with
`format=json`) has, from hub 0.1.80 on, these optional fields:

- `key`: stable while the item is the same: `<kind>:<goal|->:<step|->:<question|sid|->`, for example
  `approval:G1:-:-` (a plan), `approval:G2:G2.gate:-` (a gate), `question:-:G2.a:12`,
  `needs_you:-:-:<sid>`. A new plan version keeps the key of its goal's plan item.
- `planVersion`: on a plan approval, the version that waits.
- `act`: the one decision `POST /local/act` takes on the item: `approve-plan`, `pass-gate`,
  `resume-step` (a failed or parked step) or `answer-question`. Other items have none.
- `rejectCommand`: on a gate, the exact command that rejects it, such as
  `mesh step reject G2.gate --reopen a,b --comment "…"`. A reject needs the steps to reopen, so it
  is not an act.

An older hub sends none of them; the daemon then derives `key` and `act` from the kind and ids
(`attentionKey` and `attentionAct` in `src/protocol/hub.ts`), and refuses a plan approval.

```
POST /local/act
{ "action": "approve-plan", "key": "approval:G1:-:-", "planVersion": 2, "text": "optional comment", "surface": "tui" }
```

The daemon reads the attention list again as its hub login, finds the item by `key`, checks it,
and then calls the route the CLI uses (`mesh goal approve` with the version, `mesh step approve`,
`mesh step resume`, `mesh answer`) with a new idempotency key. `text` is the answer of
`answer-question` (required) and the comment of the others.

From 0.1.81, `close-step` closes a failed, parked or paused step (any such item, whatever its `act`)
as overridden: `text` is the reason (required, at most 500 characters), and the daemon calls
`POST /v1/steps/:id/close` (`mesh step close`). It first reads the hub's features (`/healthz`); a hub
without `step-close`, or one that answers the route with a 404 that is not `step-unknown`, is
refused with `act-hub-old` and `command` set to `mesh step close <step> --reason "…"`. `surface` is `tui`; the CLI calls the hub
itself. The caller never sees a hub token.

Reply 200: `{ok: true, action, key, result, item, attention}`: `result` is the hub's reply,
`item` the item read again (null once it is gone, the usual case), `attention` the list read
after the act (null when that read failed).

Refusals have the body `{error, code}`, plus `item` or `command`:

| Status | Code | When |
|---|---|---|
| 400 | `act-args` | no `action` or `key`, `surface` not `tui`, `approve-plan` without `planVersion`, `answer-question` or `close-step` without `text` |
| 400 | `act-unknown` | an action not in the list |
| 400 | `act-cli-only` | `reject-gate` (or `reject`): `command` has the line to run |
| 400 | `act-mismatch` | the action does not apply to the item (`item` is the item) |
| 409 | `act-gone` | no item has the key any more (decided, or not yours); `item: null`; nothing was done |
| 409 | `act-stale` | another plan version waits now; `item` is the fresh item; nothing was done |
| 409 | `act-hub-old` | a plan approval on a hub that sends no `planVersion`; upgrade the hub or use `mesh goal approve`. A `close-step` on a hub without `step-close`: `command` has the `mesh step close` line |
| 409 | `hub-login` | this daemon has no hub login |
| other | the hub's code | the hub refused the decision (for example 403 `not-approver`) |

`DaemonClient.act(body)` returns the 200 reply with `ok: true`, and an `act-*` refusal with
`ok: false` and its `status`; it throws on any other error. `DaemonClient.attention()` reads the list.
