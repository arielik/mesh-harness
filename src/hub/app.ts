// mesh hub HTTP API (plan §5.6). Every route declares an authorization rule in ROUTES; a test
// checks none is missing. Bearer tokens (CLI, daemon, service) or the web session cookie.

import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { streamSSE } from "hono/streaming";
import { ZodError, type ZodType } from "zod";
import pkg from "../../package.json" with { type: "json" };
import { AuthError } from "../auth/index.ts";
import { allowed, type RouteRule } from "../core/index.ts";
import {
  AckRequest,
  CatalogPush,
  CatalogSourceSave,
  ArtifactUpload,
  ReviewUpload,
  ProfileSave,
  RunReport,
  Approve,
  AnswerRequest,
  AskRequest,
  AssignRequest,
  AttentionSnoozeRequest,
  AttentionUnsnoozeRequest,
  StepAssignRequest,
  ClaimRequest,
  DeclineRequest,
  CliExchange,
  Decide,
  DevicePoll,
  DisposeRequest,
  SpotCheckRequest,
  SpotDecideRequest,
  SpotVerdictsRequest,
  DoneRequest,
  IDEMPOTENCY_HEADER,
  ON_BEHALF_OF_HEADER,
  PROPOSED_BY_HEADER,
  proposedByOf,
  ReadRequest,
  RevertRequest,
  OverruleRequest,
  StageDecideRequest,
  DeciderRequest,
  LoginDirect,
  MachineLabels,
  AidePinRequest,
  AideReleaseRequest,
  MachineName,
  MessageRequest,
  NewGoal,
  NewTopic,
  GoalFromPreset,
  PresetCheck,
  PulseCreate,
  PulseUpdate,
  GoalTopicsChange,
  GoalDrop,
  SinkRequest,
  RetargetRequest,
  ResolveItemRequest,
  ReopenItemRequest,
  NoteRequest,
  ProposePlan,
  ReleaseRequest,
  GateDecision,
  ResumeRequest,
  StepPark,
  StepClose,
  Replan,
  SESSION_COOKIE,
  SyncRequest,
  FleetPauseRequest,
  GoalMembershipRequest,
  ReviewDecisionsRequest,
  FleetResumeRequest,
  StopRun,
  StopSession,
  HUB_FEATURES,
  ActivityPush,
  PulseFire,
  type LoginResult,
  type ServiceScope,
} from "../protocol/index.ts";
import { HubStore } from "../store/index.ts";
import { HubError, type Actor, type HubService } from "./service.ts";

type Env = { Variables: { actor: Actor | undefined; viaCookie: boolean } };
type Handler = (c: Context<Env>, actor: Actor) => Promise<Response> | Response;

export interface Route {
  method: "GET" | "POST";
  path: string;
  rule: RouteRule;
  scope?: ServiceScope | undefined;
  /** A service token with `scope` may act for a person here (ON_BEHALF_OF_HEADER). */
  onBehalfOf?: boolean | undefined;
  /** RL-20: a `POST` that only reads: the idempotency key is ignored (nothing is stored). */
  read?: true | undefined;
  /** RL-21: a service token must send the header here, also on a read. */
  onBehalfOfRequired?: boolean | undefined;
  /** RL-22: a write on which a service may send the header but need not. */
  onBehalfOfOptional?: true | undefined;
  /** RL-24: the person's roles, besides member, that act-for keeps here. */
  onBehalfOfRoles?: readonly ("approver" | "admin")[] | undefined;
  handler: Handler;
}

async function body<T>(c: Context<Env>, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    const text = await c.req.text();
    raw = text ? JSON.parse(text) : {};
  } catch {
    throw new HubError(400, "invalid JSON body");
  }
  return schema.parse(raw);
}

/** RL-25: a JSON body, unparsed; invalid JSON is an `alert-body` refusal. */
async function rawBody(c: Context<Env>): Promise<unknown> {
  try {
    const text = await c.req.text();
    return text ? JSON.parse(text) : {};
  } catch {
    throw new HubError(400, "invalid alert webhook body", ["invalid JSON"], "alert-body");
  }
}

const param = (c: Context<Env>, name: string) => decodeURIComponent(c.req.param(name) ?? "");
/** `?topic=a&topic=b` or `?topic=a,b`: goals must carry every one. */
const topicsQuery = (c: Context<Env>): string[] => (c.req.queries("topic") ?? []).flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
/** MM-4: `team=1` / `any=1` of the suggest routes; any other value is off. */
const suggestFlags = (c: Context<Env>) => ({ team: c.req.query("team") === "1", any: c.req.query("any") === "1" });

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** What a person sees after signing in for a CLI in a remote shell: the code to paste there. */
export function pasteCodePage(code: string): string {
  const c = escapeHtml(code);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>mesh login</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 34rem; margin: 4rem auto; padding: 0 1rem; color: #1b1b1b; background: #fff; }
  code { display: block; font: 1.15rem ui-monospace, monospace; padding: .8rem 1rem; margin: 1rem 0; background: #f2f2f2; border-radius: 6px; word-break: break-all; user-select: all; }
  @media (prefers-color-scheme: dark) { body { color: #e8e8e8; background: #161616; } code { background: #262626; } }
</style></head>
<body>
  <h1>Almost done</h1>
  <p>Paste this code into the terminal where you ran <b>mesh login</b>:</p>
  <code id="code">${c}</code>
  <p>It works once, for the next 5 minutes, and only in that terminal. You can close this tab afterwards.</p>
</body></html>
`;
}

/** RL-11: the liveness body; asks nothing of the database. RL-24: the fleet pause from this replica's copy. */
const liveness = (svc: HubService) => ({ ok: true, version: pkg.version, schema: HubStore.SCHEMA_VERSION, features: [...HUB_FEATURES], paused: svc.pausedView() });

export function buildRoutes(svc: HubService): Route[] {
  const secureCookie = svc.config.url.startsWith("https://");
  const setSession = (c: Context<Env>, r: LoginResult) =>
    setCookie(c, SESSION_COOKIE, r.token, { httpOnly: true, secure: secureCookie, sameSite: "Lax", path: "/", expires: new Date(r.expiresAt) });

  const r = (method: Route["method"], path: string, rule: RouteRule, handler: Handler, scope?: ServiceScope): Route => ({ method, path, rule, handler, scope });
  /** A route a service token may call for a person (mesh-ai B-178). */
  const forPerson = (route: Route, o: { required?: boolean; optional?: boolean; roles?: readonly ("approver" | "admin")[] } = {}): Route => ({
    ...route,
    onBehalfOf: true,
    ...(o.required ? { onBehalfOfRequired: true } : {}),
    ...(o.optional ? { onBehalfOfOptional: true as const } : {}),
    ...(o.roles ? { onBehalfOfRoles: o.roles } : {}),
  });
  return [
    // RL-11: the probes say which hub this is (version, the schema it migrates to, its features).
    r("GET", "/health", "public", (c) => c.json(liveness(svc))),
    // Probes (M4.6), no auth. Liveness: the process answers. Readiness: the database answers and is
    // migrated; a load balancer sends this replica no traffic until it is ready.
    r("GET", "/healthz", "public", (c) => c.json(liveness(svc))),
    r("GET", "/readyz", "public", async (c) => {
      const ready = await svc.ready();
      return c.json({ ...ready, version: pkg.version }, ready.ok ? 200 : 503);
    }),

    // ---------- auth ----------
    r("GET", "/auth/providers", "public", (c) => c.json({ providers: svc.providersInfo() })),
    r("POST", "/auth/:id/login", "public", async (c) => {
      const b = await body(c, LoginDirect);
      const res = await svc.loginDirect(param(c, "id"), b);
      if (b.client === "web") {
        setSession(c, res);
        return c.json({ user: res.user });
      }
      return c.json(res);
    }),
    r("GET", "/auth/:id/start", "public", async (c) => {
      const client = c.req.query("client") === "web" ? "web" : "cli";
      const port = Number(c.req.query("cli_port"));
      const url = await svc.loginStart(param(c, "id"), client, {
        cliPort: Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined,
        cliChallenge: c.req.query("cli_challenge"),
        cliPaste: c.req.query("cli_mode") === "paste",
        hostname: c.req.query("hostname"),
      });
      return c.redirect(url, 302);
    }),
    r("GET", "/auth/:id/callback", "public", async (c) => {
      const out = await svc.loginCallback(param(c, "id"), c.req.url.replace(/^https?:\/\/[^/]+/, svc.config.url));
      if (out.webToken) setSession(c, out.webToken);
      if (out.pasteCode !== undefined) {
        c.header("cache-control", "no-store");
        return c.html(pasteCodePage(out.pasteCode));
      }
      return c.redirect(out.redirect, 302);
    }),
    r("POST", "/auth/cli/exchange", "public", async (c) => {
      const b = await body(c, CliExchange);
      return c.json(await svc.cliExchange(b.code, b.verifier, b.hostname, b.install));
    }),
    r("POST", "/auth/:id/device", "public", async (c) => {
      const b = await body(c, LoginDirect);
      const start = await svc.deviceStart(param(c, "id"), b.hostname, b.client);
      return c.json(start);
    }),
    r("POST", "/auth/:id/device/poll", "public", async (c) => {
      const b = await body(c, DevicePoll);
      const res = await svc.devicePoll(param(c, "id"), b.pollId, b.hostname, b.install);
      if (res === "pending") return c.json({ pending: true }, 202);
      if (!res.machine) {
        setSession(c, res);
        return c.json({ user: res.user });
      }
      return c.json(res);
    }),
    r("POST", "/auth/logout", "member", async (c, a) => {
      await svc.logout(a);
      deleteCookie(c, SESSION_COOKIE, { path: "/" });
      return c.json({ ok: true });
    }),

    // ---------- me, daemon ----------
    r("GET", "/v1/me", "member", async (c, a) => c.json(await svc.me(a))),
    r("POST", "/v1/sync", "member", async (c, a) => c.json(await svc.sync(a, await body(c, SyncRequest)))),
    r("GET", "/v1/inbox", "member", async (c, a) => c.json({ messages: await svc.inbox(a) })),
    r("POST", "/v1/inbox/:id/ack", "member", async (c, a) => {
      const b = await body(c, AckRequest);
      return c.json({ ok: await svc.ack(a, Number(param(c, "id")), b.state, b.method) });
    }),

    // ---------- dashboard ----------
    r("GET", "/v1/live", "member", async (c, a) => c.json(await svc.live(a, topicsQuery(c), { snoozed: c.req.query("snoozed") })), "live:read"),
    forPerson(r("GET", "/v1/fleet", "member", async (c, a) => c.json(await svc.fleet(a)), "live:read")),
    // RL-24: the fleet pause; act-for keeps the person's admin role on these two routes only.
    forPerson(r("POST", "/v1/fleet/pause", "member", async (c, a) => c.json(await svc.pauseFleet(a, await body(c, FleetPauseRequest))), "fleet:pause"), { required: true, roles: ["admin"] }),
    forPerson(r("POST", "/v1/fleet/resume", "member", async (c, a) => c.json(await svc.resumeFleet(a, await body(c, FleetResumeRequest))), "fleet:pause"), { required: true, roles: ["admin"] }),
    // RL-26: teammates' machines that accept team offers (offers=team is required).
    forPerson(
      r(
        "GET",
        "/v1/machines",
        "member",
        async (c, a) => {
          if (c.req.query("offers") !== "team") throw new HubError(400, "offers=team is required", undefined, "bad-query");
          return c.json(await svc.teamMachines(a));
        },
        "live:read",
      ),
      { required: true },
    ),
    r("POST", "/v1/machines/:id/name", "member", async (c, a) => c.json(await svc.renameMachine(a, param(c, "id"), (await body(c, MachineName)).nickname))),
    r("POST", "/v1/machines/:id/labels", "member", async (c, a) => c.json(await svc.labelMachine(a, param(c, "id"), await body(c, MachineLabels)))),
    // RL-48 REQ-PIN-3/4: the aide pin of one of the caller's machines.
    r("POST", "/v1/machines/:id/aide", "member", async (c, a) => c.json(await svc.aidePin(a, param(c, "id"), (await body(c, AidePinRequest)).take))),
    r("POST", "/v1/machines/:id/aide/release", "member", async (c, a) => {
      await body(c, AideReleaseRequest);
      return c.json(await svc.aideRelease(a, param(c, "id")));
    }),
    // RL-22: team=1 is every open item of the team (a service with goals:read, or an admin).
    r(
      "GET",
      "/v1/attention",
      "member",
      async (c, a) => {
        const team = c.req.query("team");
        if (team === undefined) {
          if (!a.roles.includes("member") && !a.roles.includes("admin")) throw new HubError(400, "team=1 required: a service reads the team form", undefined, "team-required");
          return c.json(await svc.personalAttention(a, { snoozed: c.req.query("snoozed") }));
        }
        return c.json(
          await svc.teamAttention(a, { team, needsYouMs: c.req.query("needsYouMs"), turns: c.req.query("turns"), trial: c.req.query("trial"), limit: c.req.query("limit"), snoozed: c.req.query("snoozed") }),
        );
      },
      "goals:read",
    ),
    // RL-64: snooze a Needs-you item (per subject, for the whole team) until a time; unsnooze ends it.
    forPerson(r("POST", "/v1/attention/snooze", "member", async (c, a) => c.json(await svc.snoozeAttention(a, await body(c, AttentionSnoozeRequest))), "goals:decide"), { required: true }),
    forPerson(r("POST", "/v1/attention/unsnooze", "member", async (c, a) => c.json(await svc.unsnoozeAttention(a, await body(c, AttentionUnsnoozeRequest))), "goals:decide"), { required: true }),
    r("GET", "/v1/stream", "member", (c, a) =>
      streamSSE(c, async (stream) => {
        let open = true;
        const queue: string[] = [];
        let wake: (() => void) | undefined;
        const unsubscribe = svc.bus.subscribe((h) => {
          if (h.type === "wake" && h.machine !== a.machineId) return;
          if (h.type === "resync") {
            // Hints from other replicas may have been lost: say everything changed.
            queue.push(JSON.stringify({ type: "changed", seq: 0 }));
            if (a.machineId) queue.push(JSON.stringify({ type: "wake", machine: a.machineId }));
          } else {
            queue.push(JSON.stringify(h));
          }
          wake?.();
        });
        stream.onAbort(() => {
          open = false;
          wake?.();
        });
        await stream.writeSSE({ event: "hello", data: JSON.stringify({ user: a.userId }) });
        while (open) {
          if (queue.length === 0) {
            await Promise.race([new Promise<void>((ok) => (wake = ok)), stream.sleep(25_000)]);
            wake = undefined;
            if (queue.length === 0 && open) await stream.writeSSE({ event: "ping", data: "{}" });
            continue;
          }
          const data = queue.shift() as string;
          const h = JSON.parse(data) as { type: string };
          await stream.writeSSE({ event: h.type, data });
        }
        unsubscribe();
      }),
      "live:read",
    ),

    // ---------- goals ----------
    // RL-28: `member=me` is the caller, or the person a service acts for.
    forPerson(
      r(
        "GET",
        "/v1/goals",
        "member",
        async (c, a) => c.json({ goals: await svc.listGoals(topicsQuery(c), { pulses: c.req.query("pulses") === "1", member: c.req.query("member") || undefined, state: c.req.query("state") || undefined }, a) }),
        "goals:read",
      ),
      { optional: true },
    ),
    forPerson(r("POST", "/v1/goals", "member", async (c, a) => c.json(await svc.createGoal(a, await body(c, NewGoal)), 201), "goals:write"), { optional: true }),
    // RL-3: ingest (a goal with an approved plan from a preset).
    forPerson(r("POST", "/v1/goals/from-preset", "member", async (c, a) => c.json(await svc.goalFromPreset(a, await body(c, GoalFromPreset)), 201), "goals:write"), { optional: true }),
    r("GET", "/v1/goals/:id", "member", async (c) => c.json(await svc.goalDetail(param(c, "id"))), "goals:read"),
    r("POST", "/v1/goals/:id/plan", "member", async (c, a) => c.json(await svc.proposePlan(a, param(c, "id"), await body(c, ProposePlan)), 201)),
    // RL-22: a service with goals:decide decides for the goal owner (header required).
    forPerson(
      r(
        "POST",
        "/v1/goals/:id/approve",
        "member",
        async (c, a) => {
          const b = await body(c, Approve);
          return c.json(await svc.approvePlan(a, param(c, "id"), b.version, b.comment));
        },
        "goals:decide",
      ),
      { required: true },
    ),
    forPerson(r("POST", "/v1/goals/:id/revise", "member", async (c, a) => c.json(await svc.revisePlan(a, param(c, "id"), (await body(c, Decide)).comment)), "goals:decide"), { required: true }),
    // RL-9: a person ends a goal (RL-22: a service may drop for a person, or as itself).
    forPerson(r("POST", "/v1/goals/:id/drop", "member", async (c, a) => c.json(await svc.dropGoalByPerson(a, param(c, "id"), (await body(c, GoalDrop)).reason)), "goals:write"), { optional: true }),
    // RL-28: a person joins or leaves a goal; a service only for a person (header required).
    forPerson(
      r(
        "POST",
        "/v1/goals/:id/join",
        "member",
        async (c, a) => {
          await body(c, GoalMembershipRequest);
          return c.json(await svc.joinGoal(a, param(c, "id")));
        },
        "goals:join",
      ),
      { required: true },
    ),
    forPerson(
      r(
        "POST",
        "/v1/goals/:id/leave",
        "member",
        async (c, a) => {
          await body(c, GoalMembershipRequest);
          return c.json(await svc.leaveGoal(a, param(c, "id")));
        },
        "goals:join",
      ),
      { required: true },
    ),
    forPerson(r("POST", "/v1/goals/:id/replan", "member", async (c, a) => c.json(await svc.replan(a, param(c, "id"), (await body(c, Replan)).comment)), "goals:decide"), { required: true }),
    r("GET", "/v1/goals/:id/files", "member", async (c) => c.json({ files: await svc.goalFiles(param(c, "id")) }), "goals:read"),
    r("POST", "/v1/goals/:id/topics", "member", async (c, a) => c.json(await svc.changeGoalTopics(a, param(c, "id"), await body(c, GoalTopicsChange))), "goals:write"),

    // ---------- pulses (RL-3) ----------
    r("GET", "/v1/pulses", "member", async (c, a) => c.json({ pulses: await svc.listPulsesView(a, c.req.query("mine") === "1") }), "goals:read"),
    forPerson(r("POST", "/v1/pulses", "member", async (c, a) => c.json(await svc.createPulse(a, await body(c, PulseCreate)), 201), "pulses:write")),
    r("GET", "/v1/pulses/:id", "member", async (c) => c.json(await svc.pulseDetail(param(c, "id"))), "goals:read"),
    // RL-20: a read sent as a POST (the preset text is up to 20 000 characters); writes nothing.
    { ...r("POST", "/v1/presets/check", "member", async (c, a) => c.json(await svc.checkPreset(a, await body(c, PresetCheck))), "goals:read"), read: true },
    // RL-12: run cards of a pulse and the health scorecard.
    r(
      "GET",
      "/v1/pulses/:id/runs",
      "member",
      async (c) => c.json(await svc.pulseRuns(param(c, "id"), { trial: c.req.query("trial"), limit: c.req.query("limit"), cursor: c.req.query("cursor") })),
      "goals:read",
    ),
    r(
      "GET",
      "/v1/health",
      "member",
      async (c) => c.json(await svc.health({ days: c.req.query("days"), repo: c.req.query("repo"), topic: c.req.query("topic"), trial: c.req.query("trial") })),
      "goals:read",
    ),
    // RL-19: open and accepted findings by severity per preset and repo, with the newest report.
    r(
      "GET",
      "/v1/findings/rollup",
      "member",
      async (c) => c.json(await svc.findingsRollup({ days: c.req.query("days"), repo: c.req.query("repo"), preset: c.req.query("preset"), trial: c.req.query("trial") })),
      "goals:read",
    ),
    // RL-14: efficiency cards, figures over a window and the stuck signal.
    r("GET", "/v1/goals/:id/efficiency", "member", async (c) => c.json(await svc.goalEfficiency(param(c, "id"))), "goals:read"),
    r(
      "GET",
      "/v1/efficiency",
      "member",
      async (c) =>
        c.json(
          await svc.efficiencyWindow({
            days: c.req.query("days"),
            since: c.req.query("since"),
            until: c.req.query("until"),
            repo: c.req.query("repo"),
            trial: c.req.query("trial"),
            steps: c.req.query("steps"),
          }),
        ),
      "goals:read",
    ),
    r(
      "GET",
      "/v1/stuck",
      "member",
      async (c) => c.json(await svc.stuck({ needsYouMs: c.req.query("needsYouMs"), turns: c.req.query("turns"), repo: c.req.query("repo"), trial: c.req.query("trial") })),
      "goals:read",
    ),
    forPerson(r("POST", "/v1/pulses/:id/update", "member", async (c, a) => c.json(await svc.updatePulse(a, param(c, "id"), await body(c, PulseUpdate))), "pulses:write")),
    forPerson(r("POST", "/v1/pulses/:id/pause", "member", async (c, a) => c.json(await svc.pausePulse(a, param(c, "id"))), "pulses:write")),
    forPerson(r("POST", "/v1/pulses/:id/resume", "member", async (c, a) => c.json(await svc.resumePulse(a, param(c, "id"))), "pulses:write")),
    forPerson(r("POST", "/v1/pulses/:id/fire", "member", async (c, a) => c.json(await svc.firePulse(a, param(c, "id"), await body(c, PulseFire)), 201), "pulses:write")),
    forPerson(r("POST", "/v1/pulses/:id/delete", "member", async (c, a) => c.json(await svc.deletePulse(a, param(c, "id"))), "pulses:write")),

    // ---------- topics ----------
    r("GET", "/v1/topics", "member", async (c) => c.json({ topics: await svc.listTopics() }), "goals:read"),
    r("POST", "/v1/topics", "member", async (c, a) => c.json(await svc.createTopic(a, await body(c, NewTopic)), 201), "goals:write"),
    r("POST", "/v1/topics/:name/delete", "member", async (c, a) => c.json(await svc.deleteTopic(a, param(c, "name"))), "goals:write"),
    r("GET", "/v1/goals/:id/timeline", "member", async (c) => c.json({ timeline: await svc.timeline(param(c, "id")) }), "goals:read"),
    r("POST", "/v1/goals/:id/assign", "member", async (c, a) => c.json(await svc.assignGoal(a, param(c, "id"), await body(c, AssignRequest)))),
    r("GET", "/v1/goals/:id/suggest", "member", async (c, a) => c.json(await svc.suggestGoal(a, param(c, "id"), suggestFlags(c)))),
    r("POST", "/v1/goals/:id/withdraw", "member", async (c, a) => c.json(await svc.withdrawGoal(a, param(c, "id")))),
    // RL-1: artifacts and permission profiles.
    r("GET", "/v1/goals/:id/artifacts", "member", async (c) => c.json({ artifacts: await svc.goalArtifacts(param(c, "id")) }), "goals:read"),
    r("GET", "/v1/artifacts/:id", "member", async (c) => c.json(await svc.getArtifact(param(c, "id"))), "goals:read"),
    r("GET", "/v1/profiles", "member", async (c) => c.json({ profiles: await svc.listProfiles() }), "goals:read"),
    r("GET", "/v1/profiles/:name", "member", async (c) => c.json(await svc.getProfileView(param(c, "name"))), "goals:read"),
    // RL-16: profile fitting from denials and tool use (read only).
    r("GET", "/v1/profiles/:name/fit", "member", async (c) => c.json(await svc.profileFit(param(c, "name"), { days: c.req.query("days"), trial: c.req.query("trial") })), "goals:read"),
    forPerson(
      r(
        "POST",
        "/v1/profiles",
        "member",
        async (c, a) => {
          const { view, created } = await svc.saveProfile(a, await body(c, ProfileSave));
          return c.json(view, created ? 201 : 200);
        },
        "profiles:write",
      ),
    ),

    // ---------- roster (RL-5) ----------
    r("POST", "/v1/catalog-sources", "admin", async (c, a) => {
      const { view, created } = await svc.saveCatalogSource(a, await body(c, CatalogSourceSave));
      return c.json(view, created ? 201 : 200);
    }),
    r("GET", "/v1/catalog-sources", "member", async (c) => c.json(await svc.listCatalogSources()), "goals:read"),
    r("POST", "/v1/catalog-sources/push", "member", async (c, a) => c.json(await svc.pushCatalog(a, await body(c, CatalogPush)))),
    r("GET", "/v1/agents", "member", async (c, a) => c.json(await svc.agentsView(a, c.req.query("name") || undefined)), "goals:read"),
    r("GET", "/v1/agents/resolve", "member", async (c) => c.json(await svc.resolveAgent(c.req.query("key"))), "goals:read"),
    // RL-6: an agent key's statistics per hash (the key's / percent-encoded).
    r(
      "GET",
      "/v1/agents/:key/stats",
      "member",
      async (c) => {
        let key = "";
        try {
          key = param(c, "key");
        } catch {
          // A malformed escape: the service answers the key error.
        }
        return c.json(await svc.agentStats(key, c.req.query("days"), c.req.query("trial")));
      },
      "goals:read",
    ),

    // RL-17: two hashes of an agent key side by side (the key's / percent-encoded).
    r(
      "GET",
      "/v1/agents/:key/compare",
      "member",
      async (c) => {
        let key = "";
        try {
          key = param(c, "key");
        } catch {
          // A malformed escape: the service answers the key error.
        }
        return c.json(
          await svc.agentCompare(key, {
            from: c.req.query("from"),
            to: c.req.query("to"),
            since: c.req.query("since"),
            until: c.req.query("until"),
            repo: c.req.query("repo"),
            trial: c.req.query("trial"),
          }),
        );
      },
      "goals:read",
    ),
    // RL-17: when each agent, profile and preset hash first appeared.
    r(
      "GET",
      "/v1/changes",
      "member",
      async (c) =>
        c.json(
          await svc.changes({
            kind: c.req.query("kind"),
            agent: c.req.query("agent"),
            profile: c.req.query("profile"),
            preset: c.req.query("preset"),
            repo: c.req.query("repo"),
            since: c.req.query("since"),
            until: c.req.query("until"),
            trial: c.req.query("trial"),
            limit: c.req.query("limit"),
            cursor: c.req.query("cursor"),
          }),
        ),
      "goals:read",
    ),

    // RL-11: headless runs that closed a round, newest first.
    r(
      "GET",
      "/v1/runs",
      "member",
      async (c) =>
        c.json(
          await svc.listRuns({
            since: c.req.query("since"),
            until: c.req.query("until"),
            goal: c.req.query("goal"),
            pulse: c.req.query("pulse"),
            repo: c.req.query("repo"),
            agent: c.req.query("agent"),
            user: c.req.query("user"),
            trial: c.req.query("trial"),
            limit: c.req.query("limit"),
            cursor: c.req.query("cursor"),
          }),
        ),
      "goals:read",
    ),

    // ---------- steps ----------
    r("GET", "/v1/steps", "member", async (c, a) =>
      c.json({
        steps: await svc.listSteps({
          goal: c.req.query("goal"),
          ready: c.req.query("ready") === "1",
          repo: c.req.query("repo"),
          mine: c.req.query("mine") === "1" ? a.userId : undefined,
        }, a),
      }),
      "goals:read",
    ),
    r("GET", "/v1/steps/:id/context", "member", async (c) => {
      // RL-2: `items_from` serves only the item lists of the inputs, from that index on.
      const from = c.req.query("items_from");
      if (from !== undefined && !/^\d{1,6}$/.test(from)) throw new HubError(400, "items_from must be a whole number (0 or more)");
      return c.json(await svc.context(param(c, "id"), c.req.query("agent") === "1", from === undefined ? undefined : Number(from)));
    }),
    r("GET", "/v1/steps/:id", "member", async (c) => c.json(await svc.stepView(param(c, "id"))), "goals:read"),
    r("POST", "/v1/steps/:id/claim", "member", async (c, a) => c.json(await svc.claimStep(a, param(c, "id"), (await body(c, ClaimRequest)).sid))),
    r("POST", "/v1/steps/:id/release", "member", async (c, a) => c.json(await svc.releaseStep(a, param(c, "id"), (await body(c, ReleaseRequest)).note))),
    r("POST", "/v1/steps/:id/note", "member", async (c, a) => {
      const b = await body(c, NoteRequest);
      return c.json(await svc.noteStep(a, param(c, "id"), b.text, b.sid));
    }),
    r("POST", "/v1/steps/:id/done", "member", async (c, a) => c.json(await svc.doneStep(a, param(c, "id"), await body(c, DoneRequest)))),
    forPerson(r("POST", "/v1/steps/:id/approve", "member", async (c, a) => c.json(await svc.decideGate(a, param(c, "id"), { ...(await body(c, GateDecision)), approve: true })), "goals:decide"), { required: true }),
    forPerson(r("POST", "/v1/steps/:id/reject", "member", async (c, a) => c.json(await svc.decideGate(a, param(c, "id"), { ...(await body(c, GateDecision)), approve: false })), "goals:decide"), { required: true }),
    forPerson(r("POST", "/v1/steps/:id/resume", "member", async (c, a) => c.json(await svc.resumeStep(a, param(c, "id"), (await body(c, ResumeRequest)).comment)), "goals:decide"), { required: true }),
    // RL-22: a person parks a claimed or paused step by hand.
    forPerson(r("POST", "/v1/steps/:id/park", "member", async (c, a) => c.json({ step: await svc.parkStep(a, param(c, "id"), (await body(c, StepPark)).reason) }), "goals:decide"), { required: true }),
    // RL-58: a person closes a step as overridden (it becomes skipped); resume undoes it.
    forPerson(r("POST", "/v1/steps/:id/close", "member", async (c, a) => c.json(await svc.closeStep(a, param(c, "id"), (await body(c, StepClose)).reason)), "goals:decide"), { required: true }),
    r("POST", "/v1/steps/:id/take", "member", async (c, a) => c.json(await svc.takeStep(a, param(c, "id"), (await body(c, ClaimRequest)).sid))),
    // RL-26: park a step and stop the headless run that holds it.
    forPerson(r("POST", "/v1/steps/:id/stop-run", "member", async (c, a) => c.json(await svc.stopRun(a, param(c, "id"), (await body(c, StopRun)).reason)), "goals:decide")),
    // RL-21: a service with steps:assign assigns and ranks for a person (header required on both).
    forPerson(r("POST", "/v1/steps/:id/assign", "member", async (c, a) => c.json(await svc.assignStep(a, param(c, "id"), await body(c, StepAssignRequest))), "steps:assign")),
    forPerson(r("GET", "/v1/steps/:id/suggest", "member", async (c, a) => c.json(await svc.suggestStep(a, param(c, "id"), suggestFlags(c))), "steps:assign"), { required: true }),
    r("POST", "/v1/steps/:id/accept", "member", async (c, a) => c.json(await svc.acceptStep(a, param(c, "id"), (await body(c, ClaimRequest)).sid))),
    r("POST", "/v1/steps/:id/decline", "member", async (c, a) => c.json(await svc.declineStep(a, param(c, "id"), (await body(c, DeclineRequest)).note))),
    r("POST", "/v1/steps/:id/withdraw", "member", async (c, a) => c.json(await svc.withdrawStep(a, param(c, "id")))),
    r("GET", "/v1/offers", "member", async (c, a) => c.json({ offers: await svc.offers(a) })),
    r("POST", "/v1/steps/:id/artifacts", "member", async (c, a) => c.json(await svc.uploadArtifact(a, param(c, "id"), await body(c, ArtifactUpload)), 201)),
    r("POST", "/v1/steps/:id/run", "member", async (c, a) => c.json(await svc.runReport(a, param(c, "id"), await body(c, RunReport)))),
    // RL-54: a run's live activity: its machine pushes; a reader (admin, goal owner or member) reads.
    r("POST", "/v1/steps/:id/activity", "member", async (c, a) => c.json(await svc.pushActivity(a, param(c, "id"), await body(c, ActivityPush)))),
    forPerson(
      r(
        "GET",
        "/v1/steps/:id/activity",
        "member",
        async (c, a) => {
          const int = (name: string, dflt: number, min: number, max: number): number => {
            const raw = c.req.query(name);
            if (raw === undefined) return dflt;
            const n = /^\d{1,15}$/.test(raw) ? Number(raw) : NaN;
            if (!(n >= min && n <= max)) throw new HubError(400, `${name} must be a whole number from ${min} to ${max}`);
            return n;
          };
          return c.json(await svc.readActivity(a, param(c, "id"), int("after", 0, 0, Number.MAX_SAFE_INTEGER), int("limit", 200, 1, 500)));
        },
        "goals:read",
      ),
      { required: true, roles: ["admin"] },
    ),
    // RL-2: review records and items.
    r("POST", "/v1/steps/:id/review", "member", async (c, a) => c.json(await svc.submitReview(a, param(c, "id"), await body(c, ReviewUpload)), 201)),
    r("GET", "/v1/steps/:id/reviews", "member", async (c) => c.json(await svc.stepReviews(param(c, "id"))), "goals:read"),
    r(
      "GET",
      "/v1/items",
      "member",
      async (c) => {
        const lineage = c.req.query("lineage");
        if (!lineage) throw new HubError(400, "lineage is required");
        return c.json(await svc.lineageItems(lineage));
      },
      "goals:read",
    ),
    // RL-9: backfill a lineage's filed items into its clean-audit goal.
    r("POST", "/v1/items/sink", "member", async (c, a) => c.json(await svc.sinkItems(a, await body(c, SinkRequest))), "goals:write"),
    r("POST", "/v1/items/retarget", "member", async (c, a) => c.json(await svc.retargetItems(a, await body(c, RetargetRequest))), "goals:write"),
    r("POST", "/v1/items/resolve", "member", async (c, a) => c.json(await svc.resolveItem(a, await body(c, ResolveItemRequest))), "goals:write"),
    r("POST", "/v1/items/reopen", "member", async (c, a) => c.json(await svc.reopenItem(a, await body(c, ReopenItemRequest))), "goals:write"),
    // RL-4: debriefs.
    r("POST", "/v1/steps/:id/read", "member", async (c, a) => {
      await body(c, ReadRequest);
      return c.json(await svc.readStep(a, param(c, "id")));
    }),
    r("GET", "/v1/steps/:id/debrief", "member", async (c) => c.json(await svc.debriefView(param(c, "id"))), "goals:read"),
    r("GET", "/v1/debriefs", "member", async (c, a) => c.json(await svc.debriefs(a))),
    r("POST", "/v1/steps/:id/dispositions", "member", async (c, a) => c.json(await svc.disposeStep(a, param(c, "id"), await body(c, DisposeRequest)), 201)),
    r("POST", "/v1/steps/:id/spot-checks", "member", async (c, a) => c.json(await svc.spotCheckVerdict(a, param(c, "id"), await body(c, SpotCheckRequest)), 201)),
    // RL-68: a spot check read and decided from a client, or by another agent's run.
    r("GET", "/v1/steps/:id/spot-check", "member", async (c) => c.json(await svc.spotCheckView(param(c, "id"))), "goals:read"),
    forPerson(r("POST", "/v1/steps/:id/spot-verdicts", "member", async (c, a) => c.json(await svc.spotVerdicts(a, param(c, "id"), await body(c, SpotVerdictsRequest))), "goals:decide"), { required: true }),
    r("POST", "/v1/steps/:id/spot-decisions", "member", async (c, a) => c.json(await svc.spotDecide(a, param(c, "id"), await body(c, SpotDecideRequest)))),
    r("POST", "/v1/steps/:id/dispositions/revert", "member", async (c, a) => c.json(await svc.revertDisposition(a, param(c, "id"), await body(c, RevertRequest)))),
    // RL-29: a whole review decided from a client (the assignee, or a service acting for them).
    // RL-31: a person (or a service acting for one) overrules a stage decision; the stage's decisions.
    forPerson(r("POST", "/v1/steps/:id/dispositions/overrule", "member", async (c, a) => c.json(await svc.overruleDisposition(a, param(c, "id"), await body(c, OverruleRequest))), "goals:decide"), { required: true, roles: ["admin"] }),
    r("GET", "/v1/steps/:id/stage-decisions", "member", async (c) => c.json(await svc.stageDecisions(param(c, "id"))), "goals:read"),
    // RL-34: a decides_for step decides open items of another goal's debrief.
    r("POST", "/v1/steps/:id/stage-decisions", "member", async (c, a) => c.json(await svc.stageDecide(a, param(c, "id"), await body(c, StageDecideRequest)))),
    // RL-31: decider suspension.
    forPerson(r("POST", "/v1/deciders/suspend", "member", async (c, a) => c.json(await svc.suspendDecider(a, await body(c, DeciderRequest)), 201), "goals:decide"), { required: true }),
    forPerson(r("POST", "/v1/deciders/lift", "member", async (c, a) => c.json(await svc.liftDecider(a, await body(c, DeciderRequest))), "goals:decide"), { required: true, roles: ["approver", "admin"] }),
    r("GET", "/v1/deciders", "member", async (c) => c.json(await svc.deciders()), "goals:read"),
    forPerson(r("POST", "/v1/steps/:id/decisions", "member", async (c, a) => c.json(await svc.decideReview(a, param(c, "id"), await body(c, ReviewDecisionsRequest))), "goals:decide"), { required: true }),

    // ---------- questions, messages ----------
    r("POST", "/v1/questions", "member", async (c, a) => c.json(await svc.ask(a, await body(c, AskRequest)), 201)),
    // RL-22: the open questions; a service answers and messages for a person.
    r("GET", "/v1/questions", "member", async (c, a) => c.json(await svc.openQuestionsFor(a, { state: c.req.query("state"), limit: c.req.query("limit") })), "goals:read"),
    forPerson(r("POST", "/v1/questions/:id/answer", "member", async (c, a) => c.json(await svc.answer(a, Number(param(c, "id")), (await body(c, AnswerRequest)).text)), "questions:answer"), { required: true }),
    forPerson(r("POST", "/v1/messages", "member", async (c, a) => c.json(await svc.say(a, await body(c, MessageRequest)), 201), "sessions:message"), { required: true }),
    // RL-26: interrupt or end a session on a machine whose owner allowed remote stops.
    forPerson(
      r(
        "POST",
        "/v1/sessions/:sid/stop",
        "member",
        async (c, a) => {
          const b = await body(c, StopSession);
          return c.json(await svc.stopSession(a, param(c, "sid"), b.mode, b.reason));
        },
        "sessions:stop",
      ),
    ),

    // ---------- analysis feed, admin ----------
    r("GET", "/v1/events", "events", async (c) => c.json({ events: await svc.events(Number(c.req.query("after") ?? 0) || 0, Number(c.req.query("limit") ?? 500) || 500) })),
    // RL-25: an Alertmanager webhook; the service checks the caller before it reads the body.
    r("POST", "/v1/alerts/webhook", "member", async (c, a) => c.json(await svc.alertWebhook(a, () => rawBody(c))), "alerts:notify"),
    r("GET", "/v1/admin/users", "admin", async (c) => c.json({ users: await svc.store.listUsers() })),
    r("POST", "/v1/admin/revoke", "admin", async (c) => {
      const b = (await c.req.json().catch(() => ({}))) as { userId?: string; machineId?: string };
      return c.json({ revoked: await svc.store.revokeTokens(b) });
    }),
  ];
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
};

export function createApp(svc: HubService, opts: { webRoot?: string | undefined } = {}): { app: Hono<Env>; routes: Route[] } {
  const app = new Hono<Env>();
  const routes = buildRoutes(svc);

  app.onError((err, c) => {
    if (err instanceof HubError) return c.json({ error: err.message, ...(err.code ? { code: err.code } : {}), ...(err.details ? { details: err.details } : {}), ...(err.problems ? { problems: err.problems } : {}) }, err.status as 400);
    if (err instanceof AuthError) return c.json({ error: err.message }, err.status as 401);
    if (err instanceof ZodError) return c.json({ error: "invalid request", details: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, 400);
    process.stderr.write(`hub error: ${String(err)}\n`);
    return c.json({ error: "internal error" }, 500);
  });

  app.use("*", async (c, next) => {
    const auth = c.req.header("authorization");
    let actor: Actor | undefined;
    let viaCookie = false;
    if (auth?.startsWith("Bearer ")) actor = await svc.authenticate(auth.slice(7).trim());
    else {
      const cookie = getCookie(c, SESSION_COOKIE);
      if (cookie) {
        actor = await svc.authenticate(cookie);
        viaCookie = actor !== undefined;
      }
    }
    // Cookie-authenticated writes must come from the hub's own pages (plan §4.3).
    if (viaCookie && c.req.method !== "GET" && c.req.header("origin") !== new URL(svc.config.url).origin) {
      return c.json({ error: "cross-origin request refused" }, 403);
    }
    c.set("actor", actor);
    c.set("viaCookie", viaCookie);
    await next();
  });

  for (const route of routes) {
    app.on(route.method, route.path, async (c) => {
      const caller = c.get("actor");
      if (!allowed(route.rule, caller, route.scope)) return c.json(caller ? { error: "forbidden", code: "forbidden" } : { error: "login required", code: "login-required" }, caller ? 403 : 401);
      // mesh-ai B-178: a service token acts for a person on the routes that allow it.
      const acting = caller && route.rule !== "public" ? await svc.actingFor(caller, c.req.header(ON_BEHALF_OF_HEADER), { allowed: route.onBehalfOf === true, write: (route.method === "POST" && route.onBehalfOfOptional !== true) || route.onBehalfOfRequired === true, keep: route.onBehalfOfRoles }) : caller;
      // RL-46 REQ-PR-12: the mark of an operation that the person's aide proposed (a label, not proof).
      const proposedBy = acting && route.rule !== "public" ? proposedByOf(c.req.header(PROPOSED_BY_HEADER)) : undefined;
      const actor = acting && proposedBy ? { ...acting, proposedBy } : acting;
      // Retries of a service acting for a person never replay another caller's answer.
      const idemUser = actor?.via ? `${actor.via}>${actor.userId}` : actor?.userId;
      const key = route.method === "POST" && route.read !== true && actor ? c.req.header(IDEMPOTENCY_HEADER) : undefined;
      if (key && idemUser) {
        const prior = (await svc.store.getIdem(key, idemUser)) as { status: number; body: unknown } | undefined;
        if (prior) return c.json(prior.body as object, prior.status as 200);
      }
      const res = await route.handler(c, actor as Actor);
      if (key && idemUser && res.status < 300 && res.headers.get("content-type")?.includes("json")) {
        const clone = res.clone();
        await svc.store.putIdem(key, idemUser, { status: res.status, body: await clone.json() }, svc.now());
      }
      return res;
    });
  }

  const root = opts.webRoot;
  app.get("*", (c) => {
    if (!root || !existsSync(join(root, "index.html"))) {
      return c.text("mesh hub is running. The web dashboard is not built (run: pnpm build).", 200);
    }
    const rel = normalize(decodeURIComponent(new URL(c.req.url).pathname)).replace(/^(\.\.[/\\])+/, "");
    let file = join(root, rel);
    if (!file.startsWith(root) || !existsSync(file) || rel === "/" || extname(file) === "") file = join(root, "index.html");
    return c.body(readFileSync(file), 200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
  });

  return { app, routes };
}
