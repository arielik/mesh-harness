# Hub events

The hub keeps every change and observation as an event: `GET /v1/events?after=<seq>&limit=<n>` with a service token (`mesh hub token --service analytics`), or `mesh ledger export --events`. The JSON Schema of one event is in [`schemas/hub-event.json`](../schemas/hub-event.json).

The events are the **live, precise channel**. They keep exact times and things only visible live, such as waits, stalls and abandoned work. The hub deletes them after `events_retention_days` (default 180). The **durable summary** of every step, plan and goal is the ledger committed in the repos (`.mesh/goals/**`, format `mesh.ledger.v1`, see [ledger.md](guide/ledger.md)). Nothing in the ledger is typed by hand.

Every event has `seq`, `id`, `at` (ms, hub clock; daemon clock for synced `session.*` and `agent.*`), `type`, and optionally `user`, `sid`, `goal`, `step` and `payload`. When a service token acted for a person (`X-Mesh-On-Behalf-Of`, see [auth](guide/auth.md)), `user` is the person and `payload.via` the service.

When the person confirmed an operation that their aide proposed (`X-Mesh-Proposed-By: aide/<sid>`, from the release `aide-proposals`), the events that the operation writes carry `payload.proposedBy` with the value `aide/<sid>`: `step.offered`, `step.offer_withdrawn`, `step.claimed`, `run.stop_requested`, `step.parked`, `pulse.paused`, `pulse.resumed`, `pulse.fired` and `message.sent`. The hub does not check the sid: it is a label, not proof. A `take` of the person's own step and a goal withdraw that clears only a stick write no event, so they leave no mark.

## Written by the hub

| Type | When | Payload |
|---|---|---|
| `user.logged_in` | a login | `provider`, `client`, `machine` |
| `goal.created` | a new goal | `title`; goals made by a pulse or by ingest: `preset` (name), and for a pulse `pulse`, `slot`, and `trial: true` for a trial fire (0.1.30); a clean-audit goal opened by a sink: `sink` (`repo`, `topic`) |
| `goal.replan` | the design is reopened | `comment` |
| `goal.done` | the last step finished | — |
| `goal.joined` | a person joined a goal (`mesh goal join`, `POST /v1/goals/:id/join`), or created it (after `goal.created`; RL-28); `user` = the member | `via?` |
| `goal.left` | a person left a goal (`mesh goal leave`, `POST /v1/goals/:id/leave`); `user` = the member | `via?` |
| `goal.reopened` | a done goal reopened: an approved plan added work (`to: "in_progress"`, after `plan.approved`) or a replan (`to: "design"`, after `goal.replan`); a reopened goal emits `goal.done` again when it completes (RL-28). Activity: `reopened <G> (<to>)` | `from` (`done`), `to`, `version?` (the approved plan), `comment?` (the replan's), `via?` |
| `goal.dropped` | a pulse dropped the goal (its slot was missed, its goal was abandoned, or a later slot superseded it), a newer run's review superseded its open review (0.1.46), or a person dropped it (`mesh goal drop`; `user`) | `reason` (`missed`, `abandoned`, `superseded` (0.1.37), `person`); for `person` also `by` and `comment` (the `--reason`, when given); for a superseded review (0.1.46) `comment` `superseded by <step>` (the newer review) |
| `goal.sunk` | a sink stage (done or skipped) or `mesh items sink` added or reopened finding steps in a clean-audit goal, or a move put finding steps in it; one per clean-audit goal that got steps; `goal` = the clean-audit goal, `step` = the sink stage (or the audit step of a fold move). Activity: `<n> findings from <from> (<m> reopened)` | `goal`, `from` (the sink stage's id, `mesh items sink`, the audit step's id for a fold move, or `mesh items retarget`), `added` (created and moved steps), `reopened` (step ids) |
| `goal.sink_failed` | a sink stage could not sink (its topic is no longer defined); nothing of the sink was written, the stage's own change committed, and the stage got the note `sink failed: <reason>`; `goal`, `step` = the relay goal and its sink stage | `from` (the sink stage's id), `reason` |
| `plan.proposed` | `mesh_plan` / `mesh goal plan` | `version`, `steps` |
| `plan.approved` | approval | `version` |
| `plan.revised` | a person asked for changes | `version`, `comment` |
| `step.ready` | all dependencies done | — |
| `step.claimed` | a claim | — (`user`, `sid`); `proposedBy?` |
| `step.released` | `mesh_release` | `note` |
| `step.paused` | the holder's session ended or machine went offline | `reason` |
| `step.taken_over` | `mesh take` | `from` |
| `step.noted` | `mesh_note` | — |
| `step.done` / `step.failed` | `mesh_done`; `step.done` also when a later complete audit resolved the item of a ready or blocked finding step (`user` = the goal owner), and when the hub closed a ready debrief with nothing left to decide (RL-42) or split it (RL-51) | `summary`, `mr`, `reopen`, `round`, `commit` (from 0.1.32, when the round has one), `model`, `verdict`, `buckets`; a resolved finding: `summary` (`resolved by <audit step id>`), `by` (the goal owner); a debrief the hub closed with nothing left to decide (RL-42, no `user`): `summary`, `by` (`hub`), `reason` (`auto-closed`), `decided` (its item count), `cause` (`fold`, `disposition`, `revert`, `resolve`, `reopen`, `backfill`, and from RL-51 `ready` or `release`); a debrief the hub split (RL-51, no `user`): `summary` (`split: <n> decided, <m> left to <id>`), `by` (`hub`), `reason` (`split`), `decided`, `left`, `residual` (the residual debrief's full id), `cause` (`ready`, `release` or `backfill`) |
| `step.rejected` | `mesh_done` not accepted (reconcile: criteria not covered); the holder keeps the step | `reason`, `missing` |
| `step.parked` | a rule stopped the step (round cap, churn, stall, a bucket routed to a person, reconcile after a retry), or a person parked it by hand (`operator: true`, `reason` starts with `operator: `), or a person stopped the headless run holding it (`POST /v1/steps/:id/stop-run`, RL-26) | `reason`, `round?` (absent on a park by hand), `operator?`, `was?`, `holder?`; on a stop-run: `reason` (`stopped: <reason>`), `operator: true`, `stopped: true`, `was`, `holder`, `via` (no `round`); `proposedBy?` |
| `step.resumed` | a person resumed a parked or failed step | `comment`, `was` |
| `gate.approved` / `gate.rejected` | a person (or a recorded rule) decided a gate step | `gate`, `rule`, `comment`, `reopen` |
| `step.reopened` | a test, verify or review step failed it, or a gate was rejected; a finding step whose item was filed again (`refiled`: reopened, or a moved-away step revived by a sink), whose dismissal or deferral was reverted (`reverted`), or that a move reopened or revived (`moved`) | `by`, `reason` (bucket, criterion and assertion when given, never the tester's prose; `refiled`, `reverted` or `moved` for finding steps), `fixCycles`, `buckets`; finding steps: `by` = the goal owner (refiled), the reverting person, or the mover (the retarget caller, else the owner of the goal the step left), `from` = the sink stage, the debrief step, the audit step of a fold move or `mesh items retarget`. Activity for `moved`: `<step> reopened: its finding was moved here (fix cycle <n>)` |
| `step.dropped` | a new plan removed it | — |
| `question.asked` / `question.answered` | `mesh_ask` / an answer | `question` |
| `message.sent` | a person messaged a session | `id`, `via?`, `proposedBy?` |
| `message.delivered` | the daemon delivered or failed a message | `id`, `state`, `method`; for an `alert` notice (RL-25) the method is `off` (notify off, nothing shown), `stale` (older than 24 h, nothing shown), `desktop`, `terminal` or `both` (the configured channels, shown) or `no-channel` (`failed`: no channel showed it). A notice the hub cancelled emits none |
| `alert.notified` | an Alertmanager webhook (RL-25) notified a person of a new episode, a reminder (`reminder: true`, 4 h after the last notice), or resolved an episode; `user` = the service. Repeats and skipped alerts emit nothing | `fingerprint`, `person`, `status` (`firing` or `resolved`), `reminder`, `alertname`, `severity`, `startsAt` (ms), `machines` (the machines messaged; `[]` for a resolved episode no machine had seen) |
| `run.stop_requested` | a person (or a service for them) stopped the headless run holding a step (RL-26); the step is parked and its machine gets one `run_stop` message | `machine`, `runId` (of the step's latest `run.started`), `reason`, `via`, `proposedBy?` |
| `run.stopped` | the machine acked the `run_stop` message (first ack only) | `machine`, `outcome` (`killed`, `dropped`, `already-ended`, `no-run`), `state`, `by`, `step`, `runId`, `via` |
| `session.stop_requested` | a person (or a service for them) asked to interrupt or end a session on a machine whose owner allowed remote stops (RL-26); `sid` = the session | `machine`, `mode` (`interrupt`, `end`), `reason`, `step` (the step the session holds), `via` |
| `session.stopped` | the machine acked the `stop` message (first ack only) | `machine`, `outcome` (`interrupted`, `ended`, `stop-refused`, `no-pane`, `no-session`), `state`, `by`, `sid`, `mode`, `via` |
| `machine.consent_changed` | a sync changed the machine's `remoteStop` or `teamOffers` (RL-26); `user` = the machine's owner | `machine`, `remoteStop`, `teamOffers` |
| `machine.named` | a machine was named or its name cleared | `machine`, `nickname` (null when cleared) |
| `machine.labelled` | a machine's labels changed | `machine`, `labels` |
| `machine.aide_pinned` | the aide pin of a person moved (RL-48): a claim (also over a stale pin), a move (`mesh aide move --here`) or a release (`mesh aide release`); `user` = the caller. A claim or a move to the holder emits nothing. Activity: `pinned the aide to machine <host>`, `moved the aide from machine <from> to <host>`, `released the aide pin of machine <from>` | `machine` (the new holder, null after a release), `from` (the old holder or the stale holder, else null), `cause` (`claim`, `take`, `release`) |
| `machine.usage_limited` | a headless run on the machine hit the Claude usage limit and the hub holds the machine until the reset (RL-65): no headless offer goes to it until then; a later report extends `until`, never shortens it; `user` = the machine's owner | `machine`, `until` (ms; at most 7 days ahead), `runId`, `step` |
| `machine.usage_resumed` | the first tick at or after `until` ended the machine's usage hold (RL-65); the held steps are offered again to their goal's stick target | `machine`, `held` (how many held steps were offered again) |
| `step.offered` | a step was offered to a machine (`mesh assign`, `mesh_assign`, a goal's stick); `user` = the offerer, `sid` = the offering session | `machine` (target machine id), `sid` (target session, when named), `auto`, `note`, `stick`; `via` (the service that offered for `user`, 0.1.40); `mode: "headless"` and `profile` (name) on a headless offer (0.1.40); `team: true` on a team offer (RL-26); `proposedBy?` |
| `step.accepted` | the target machine accepted the offer (an accept, or a claim from that machine); `user`, `sid` = the accepting session | `machine`, `sid` |
| `step.declined` | the offer was declined | `machine`, `note` |
| `step.offer_expired` | the offer was not accepted within `thresholds.offer_expiry` | `machine` |
| `step.offer_withdrawn` | the offerer or an admin withdrew it, the offerer claimed the step, the step left `ready`, or a pulse moved on | `machine`, `reason` (`claimed by the offerer`, `step <state>`, `pulse: not accepted in time`, `pulse: slot missed`, `fleet paused`: an admin paused the fleet, `user` = that person; `usage limit` (RL-65): the run of the accepted offer hit the Claude usage limit before it started work, and the step is `ready` again with `usageHold`); `proposedBy?` |
| `fleet.paused` | an admin paused the fleet (RL-24): no pulse fires and no headless offer is made until resumed; `user` = the person | `reason`, `withdrawn` (headless offers withdrawn), `via` (the service that acted for the person) |
| `fleet.resumed` | an admin resumed the fleet (RL-24); `user` = the person | `pausedAt`, `pausedBy`, `skipped` (slots recorded `skipped`/`fleet_paused` during the pause), `missed` (slots recorded `missed`/`fleet_paused`), `reason`, `via` |
| `attention.snoozed` | a person snoozed a Needs-you item (RL-64, `POST /v1/attention/snooze`): every item of its subject is left out of the Needs-you reads until `until`; a second snooze of the subject replaces the first; `user` = the person | `key` (as sent, personal or team form), `subject`, `until` (ms), `via` |
| `attention.unsnoozed` | a person ended the snooze of a Needs-you subject (RL-64, `POST /v1/attention/unsnooze`); none when the subject had no snooze; `user` = the person | `key`, `subject`, `via` |
| `step.artifact` | an artifact was stored for a held step (`mesh_artifact`, a run's transcript); `user`, `sid` | `id`, `kind`, `round`, `bytes`, `sha256`, `redactions` (never the content) |
| `run.started` | a machine started a headless run of the step | `runId`, `machine`, `profile`, `profileHash` (the profile the offer carried) |
| `run.finished` | a headless run ended (after its close-as-fail, if any) | `runId`, `round` (absent when the run has no round of its own), `branch`, `commit` (from 0.1.32: the run's result commit), and the telemetry fields (`turns`, `turnsApprox`, tokens, `costUsdEstimate`, `durationMs`, `exit`, `permissionDenials`, `toolsUsed` and `denied` from 0.1.30, …); `exit` is `killed_operator` for a run a person stopped (RL-26) |
| `run.usage_held` | a headless run hit the Claude usage limit before it started work and the hub gave its step back (RL-65): the step is `ready` with `usageHold`, no round is recorded; `user` = the machine's owner | `runId`, `machine`, `until` |
| `profile.saved` | a permission profile was registered or replaced | `name`, `sha256`, `via` (the service that acted for `user`, when one did) |
| `review.recorded` | a review record was stored (`mesh_review`); `user`, `sid` | `round`, `lineage`, `coverage`, `assessment`, `items` (unique fingerprints), `artifact`, `fold` (raising records: `new`, `repeat`, `regression`, `resolved`, `carried`), `dispositions` (applied), `ignored`, `already` (dispositions a debrief already recorded with `mesh_dispose`; `0` outside debriefs), `undeclaredRules`, `suspended` (0.1.48: `true` when the record's agent decider is suspended and nothing was applied), `escalations` (RL-51: how many items the stage escalated; only when not zero) (never item titles, evidence, proposals or reasons) |
| `item.disposed` | a consuming step's record set an item's disposition (one per applied disposition), a debrief recorded a person's decision (`mesh_dispose`), the hub auto-accepted an item after a debrief's SLA (0.1.37, no `user`), or a person decided a whole review from a client (`POST /v1/steps/:id/decisions`, 0.1.46), or a person overruled a stage decision (`POST /v1/steps/:id/dispositions/overrule`, 0.1.48; `decider` `person`), or a `decides_for` step decided an item of another goal's review (`POST /v1/steps/:id/stage-decisions`, RL-34; `via` `stage`, `goal` and `step` the deciding step's) | `lineage`, `fp`, `disposition`, `from`, `decider` (`agent` or `person`), `via` (`stage`, `debrief-session`, `auto-accept`, `review-submit` (0.1.46) or `overrule` (0.1.48)), `round`, `service` (a `review-submit` or `overrule` decision made by a service for the person: the service; `via` stays the disposition route), `review` (RL-34: the review step a `decides_for` step decided for) (never the reason or the person's answer) |
| `item.overruled` | a person overruled a stage decision (`POST /v1/steps/:id/dispositions/overrule`, 0.1.48); `user` = the person, `goal`, `step` = the stage | `lineage`, `fp`, `from` (the stage decision's disposition), `to` (the result), `overruled` (`key`, `hash`, `round`, `at` of the stage decision), `service` (when a service acted for the person) (never the reason or title) |
| `decider.suspended` | a person or the overrule-share rule suspended a deciding agent (0.1.48); `user` = the person (none for the rule) | `key`, `hash` (absent: every hash of the key), `by` (`person` or `rule`), `reason`, and for `rule` `decisions`, `overruled`, `windowDays`; `via` (the service that acted for the person) |
| `decider.lifted` | a person lifted a decider suspension (0.1.48); `user` = the person | `key`, `hash`, `reason`, `via` |
| `review.superseded` | an older open review was ended into the newest one of its pulse and lineage when a newer run's review became ready (0.1.46); `goal` = the older goal, `step` = its review. Activity: `review <step> superseded by <newer step>` | `lineage`, `pulse`, `by` (the newer review's step id), `goal` (the newer goal), `carried` (the number of undecided items carried into the newer review) |
| `debrief.overdue` | a debrief passed its SLA (`to: "assignee"`) or twice it (`to: "owner"`), once per cycle and level (0.1.37); `goal`, `step` | `to`, `user` (the person told), `round`, `since`, `dueAt`, `slaMs` |
| `debrief.split` | the hub split a debrief that a deciding stage decided only in part (RL-51); `goal`, `step` (the split debrief), no `user` | `residual` (the residual debrief's full id), `copies` (the full ids of the copied steps), `decided`, `left`, `escalated` (how many), `cause` (`ready`, `release` or `backfill`) (never reasons, titles or fingerprints) |
| `debrief.auto_accepted` | the hub accepted items of an overdue debrief (0.1.37); `goal`, `step` | `round`, `items` (how many) |
| `item.reverted` | a debrief decision was reverted (Revert, TUI `u`); `user` | `lineage`, `fp`, `from` (the reverted state), `to` (the restored state), `round`, `via` (`ui`) (never a reason or title) |
| `item.resolved` | `mesh items resolve` (`POST /v1/items/resolve`, RL-40) resolved one item with evidence; `user` = the caller. Activity: `resolved item <fp>` | `lineage`, `fp`, `from` (the item's state before), `evidence`, `closed` (the finding step ids closed `done`), `by` |
| `item.reopened` | `mesh items reopen` (`POST /v1/items/reopen`, RL-41) undid the newest resolve of one item; `user` = the caller. Activity: `reopened item <fp>` | `lineage`, `fp`, `to` (the restored state), `reason`, `reopened` (the finding step ids restored), `skipped` (those changed since the resolve), `by` |
| `item.retargeted` | an item's target repo changed: a raising record's item carries another `repo` (the fold; `goal`, `step` = the audit's goal and step) or `mesh items retarget` set it; `user` = the record's submitter or the caller. Activity: `retargeted item <fp> to <to>` | `lineage`, `fp`, `from`, `to` (target repos), `by` |
| `step.read` | the assignee marked a debrief's pre-read as read; `user` | `round` |
| `calibration.opened` | the hub opened a calibration goal for an agent hash (its uncalibrated dismissals reached the threshold); `goal` = the new goal, `user` = the calibrator. Activity: `opened calibration of <key>@<hash12> (<n> dismissals)` | `key`, `hash`, `dismissals` (listed), `disagreements` (listed, only when there are any), `threshold`, `calibrator` |
| `calibration.done` | a calibration goal became done (its listed dismissals are calibrated); `goal`. Activity: `calibration of <key>@<hash12> done: <outcome>` | `key`, `hash`, `dismissals` (listed), `disagreements` (listed, only when there are any), `outcome` (`change`: the `calibrate` record's assessment is `issues`; `no-change`: `clean`; else `none`) |
| `spot-check.opened` | a deciding agent's decision was sampled for a person's spot check (`spot_checks`); `goal` = the spot-check goal, `step` = its check step, `user` = the goal owner. Activity: `opened spot check <n> of <key>@<hash12> (<disposition> <fp>)` | `key`, `hash`, `sample` (its number), `lineage`, `fp`, `decisionGoal`, `decisionStep`, `round`, `disposition`, `why` (`rate` or `minimum`) |
| `spot-check.decided` | a person recorded a verdict on a sample (`mesh_spot_check`); `user`, `sid`, `goal`, `step`. Activity: `spot check <n> of <key>@<hash12>: <verdict>` | `key`, `hash`, `sample`, `lineage`, `fp`, `verdict` (`agree` or `disagree`), `expected` (with `disagree`, when given) (never the reason or the person's answer) |
| `step.skipped` | a conditional step (`when`) had nothing to consume when its dependencies were done; from 0.1.48 also a `skip_on_fail` stage that failed, parked, did not start within `start_within` or stayed paused that long | `reason` (`when`; 0.1.48: `failed`, `parked`, `not_started`, `stalled`; read an unknown reason as skipped) |
| `step.dropped` | a new plan dropped the step, a pulse or a person dropped its goal, the item of a ready or blocked finding step was dismissed, deferred or its filing reverted, or an open finding step was moved to the clean-audit goal of its item's target repo | — (a new plan); `reason` (`missed`, `abandoned`, `superseded`) when a pulse or a newer run's review dropped the goal, `person` when a person did, `dismissed`, `deferred` or `reverted` for a finding step, with `by` (also `user`) = the deciding person, or the goal owner for an agent decider; `moved` for a moved finding step, with `to` (the new step id) and `by` (also `user`) = the retarget caller, else the owner of the goal the step left. Activity for `moved`: `<step> moved to <new id>` |
| `pulse.created` | a pulse was saved | `pulse`, `title`, `preset` (name), `sha256`, `schedule`, `agents` (from 0.1.34: the roster pins as `[{key, hash}]`, when it pins any), `via` |
| `pulse.updated` | a pulse was changed, or a deleted topic was taken off it | `pulse`, `version`, `fields` (the changed body keys, sorted), `via`; from 0.1.34, when the update re-snapshots (a new `preset` or `params`): `preset` (name), `sha256` and `agents` (the pins, when any) |
| `pulse.paused` | the owner or an admin paused it; no `user` when the hub paused it because its owner is no longer a member | `pulse`, `reason`, `via`, `proposedBy?` |
| `pulse.resumed` | resumed | `pulse`, `via`, `proposedBy?` |
| `pulse.deleted` | removed | `pulse`, `via` |
| `pulse.fired` | a slot created a goal; `goal`, and `user` for a manual fire (none when a queued slot fires) | `pulse`, `slot`, `manual`, `catchUp`, `trial` (a trial fire, 0.1.30), `queued` (a queued slot fired, 0.1.37), `via`, `proposedBy?` |
| `pulse.skipped` | a slot was skipped while an earlier goal runs, or a queued slot was replaced (0.1.37); RL-24: a slot that would fire (due, or queued and released) while the fleet is paused | `pulse`, `slot`, `reason` (`overlap`, or `fleet_paused` with no `running`; RL-65: `debrief_open`, a pulse with `skipUndebriefed` whose previous goal's debrief step is still open), `running` (that goal), `replacedBy` (the newer slot that replaced a queued one; absent when the pulse left `queue` or was deleted), `debrief` and `goal` (reason `debrief_open`: the open debrief step and its goal) |
| `pulse.queued` | a slot waits for a running goal (`overlap: queue`, 0.1.37); `user` for a manual fire | `pulse`, `slot`, `running` |
| `pulse.superseded` | a fire dropped a goal that only waited on people (`overlap: supersede`, 0.1.37); `goal` | `pulse`, `slot` (the new slot), `goal` (the dropped goal), `from` (its slot) |
| `pulse.missed` | a slot was missed; `goal` when it had one | `pulse`, `slot`, `reason` (`no_machine`, `not_accepted`, `capacity`, `expired`, `hub_down`, `error`; RL-24: `fleet_paused`, a pending slot whose window ended while the fleet is paused; RL-65: `usage_limit`, the slot's run was held by a Claude usage limit, or its only candidate machines were held, until its window ended), `tried` (machines offered), `error` (reason `error` only) |
| `pulse.abandoned` | a started goal older than `maxGoalAge` was dropped; `goal` | `pulse`, `slot` |
| `catalog.saved` | an admin registered a catalog source or changed its folder/calibrator; `user` | `repo`, `folder` |
| `catalog.pushed` | a machine pushed the committed definitions of a catalog source; `user` | `repo`, `commit`, `added` (new definitions), `count` (current definitions) |
| `agents.reported` | a sync changed the agent files a machine reports; `user` | `machine`, `count` |
| `hub.events_pruned` | retention ran | `count`, `days` |

Pulse event payloads never carry the preset text or a profile's settings. Roster event payloads
never carry agent texts, descriptions or paths.

A plan replaced before anyone decided is stored as `superseded`, not `revised`. It emits no `plan.revised`, so design rounds count only human requests for changes.

A request a service makes for a person (`X-Mesh-On-Behalf-Of`) emits its events with `user` = the person, and these carry `via` (the service user id) in the payload: `plan.approved`, `plan.revised`, `goal.replan`, `gate.approved`, `gate.rejected`, `step.reopened`, `step.resumed`, `step.parked`, `question.answered`, `message.sent`, `goal.dropped`, `goal.created` (from 0.1.42), `goal.joined`, `goal.left`, `goal.reopened` (from 0.1.45), `review.recorded`, `step.done` and `step.noted` of a review decided from a client (from 0.1.46; its `item.disposed` names the service in `service`), `attention.snoozed` and `attention.unsnoozed` (RL-64), and `pulse.*`, `profile.saved` and `step.offered` before that. Events that follow on their own (`step.ready`, `step.skipped`, offer events) carry no `via`, nor does any event of a request made without the header.

From 0.1.47 (RL-30) every `step.*` and `run.*` event of a trial goal carries `trial: true` in its payload; events of other goals carry no `trial`, and events written before the upgrade are unchanged.

## Synced by daemons

Only for sessions that hold a step; other sessions stay on the laptop.

| Type | When | Payload |
|---|---|---|
| `session.provenance` | a session takes a step | `claude_code`, `harness` (`hash`, `parts`), `repo_commit`, `mesh`, `model` |
| `session.turn_started` | a turn starts | `delivered` (true: mesh typed it), `model`, `repo` |
| `session.turn_stopped` | a turn ends | `effort`, `permission_mode` |
| `session.waiting` | the session needs a person | `needs` (permission, question, dialog, input) |
| `session.stalled` | no progress | — |
| `session.nudged` / `session.escalated` | autopilot | `n` |
| `session.rebound` | `/clear`, resume | — |
| `session.ended` | the session ended | `reason` |

## Workflow programmes

One Claude session runs many subagents (a workflow's `agent()` calls, or Task). They are captured from the `SubagentStart` and `SubagentStop` hooks plus Claude Code's own workflow files.

| Type | When | Payload |
|---|---|---|
| `agent.finished` | a subagent finished, sent once due (a final state, or 15 s after it finished): every run with a team label, and from 0.1.47 (RL-30) a run without one when its session held a step or its machine is at share level `all`; top-level `step` = the step the session held | `key` and `label` (only for a run with a team label), `role`, `model`, `workflow`, `workflow_run`, `started`, `finished`, `duration_ms`, `attempt`, `outcome` (`ok`, `failed`, `cancelled`, `unknown`), `tool_calls`, `skills` (the skills the run used, at most 50), `result` (scalar fields of the typed result), `repo`, `trial` (set by the hub) |
| `session.skill_used` | a skill was used (0.1.47, RL-30) in a session that holds a step, or on a machine at share level `all`; not in goal timelines or the home feed | `skill`, `source` (`tool`: the Skill tool; `command`: a typed `/<name>`), `repo`, `model`, `agent` (the subagent's id), `trial` (set by the hub) |

The event id is derived from the agent id, so capturing an agent again never duplicates it.

Skill names come from two hooks (0.1.47): `PostToolUse` with matcher `Skill` (a Skill tool call that succeeded) and `UserPromptExpansion` (a typed `/<name>`). Only the name is kept, never the skill's arguments, the tool's response or the prompt. On `agent.finished` and `session.skill_used` the hub sets `trial: true` when the event's `step` belongs to a trial goal, and removes a `trial` the daemon sent.
