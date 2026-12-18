// RL-43 World tests of the daemon route `GET /local/read/:view` (docs/specs/RL-43.md): every view
// answers from a seeded World hub (AC-1), attention (AC-2), audit (AC-3, AC-14), stuck (AC-4,
// AC-13), offline and timeouts (AC-5), the views not on this hub (AC-6), no hub change (AC-9), the
// more line (AC-11), local runs (AC-15), since, ready and the attention labels (AC-16). Written
// from the spec's contract only. Rows are found by ids; times come from `w.clock`.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderView } from "../src/core/aide-views.ts";
import { age } from "../src/core/fleet.ts";
import { hubOpenApi } from "../src/protocol/index.ts";
import { HOUR, MIN, NOW } from "./helpers/attention-kit.ts";
import { body } from "./helpers/pulse-kit.ts";
import {
  auditLines,
  auditWorld,
  cli,
  fireDone,
  firedAuditWorld,
  linesOf,
  lines,
  local,
  newestCard,
  OFFLINE_PREFIX,
  queuedRunWorld,
  readView,
  SOLO_REVIEW,
  statusWorld,
  type StatusWorld,
} from "./helpers/status-kit.ts";
import type { Json, Person } from "./helpers/world.ts";

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const s of stops.splice(0)) await s();
});

async function world(): Promise<StatusWorld> {
  const s = await statusWorld();
  stops.push(() => s.k.stop());
  return s;
}
const hubGet = async (p: Person, path: string, w: StatusWorld["k"]["w"]): Promise<Json> => {
  const r = await w.call(p.login.token, "GET", path);
  expect(r.status, `${path}: ${JSON.stringify(r.json)}`).toBe(200);
  return r.json;
};
const ok = async (p: Person, view: string, q: Record<string, string | number> = {}): Promise<Json> => {
  const r = await readView(p, view, q);
  expect(r.status, `${view} ${JSON.stringify(q)}: ${JSON.stringify(r.json)}`).toBe(200);
  return r.json;
};
const DAY = 86_400_000;

// =============================================================================================
// AC-1 every view
// =============================================================================================

describe("RL-43 AC-1 every view answers from the hub", { timeout: 120_000 }, () => {
  it("RL-43 AC-1 each view: 200, text, and json equal to the source or the join", async () => {
    const s = await world();
    const { k, ann, G2, P1 } = s;
    const w = k.w;
    const get = (path: string) => hubGet(ann, path, w);
    const timeline = (await get(`/v1/goals/${G2}/timeline`)).timeline;
    const expected: [string, Record<string, string>, Json | ((j: Json) => void)][] = [
      ["attention", {}, await get("/v1/attention")],
      ["questions", {}, await get("/v1/questions?state=open")],
      [
        "stuck",
        {},
        (j: Json) => {
          expect(Object.keys(j).sort()).toStrictEqual(["stuck", "waiting"]);
          expect(Array.isArray(j.waiting)).toBe(true);
        },
      ],
      ["sessions", {}, await local(ann, "/local/sessions")],
      ["fleet", {}, await get("/v1/fleet")],
      ["ready", {}, await get("/v1/steps?ready=1")],
      ["goal", { id: G2 }, { goal: await get(`/v1/goals/${G2}`), timeline }],
      ["goals", {}, await get("/v1/goals")],
      ["offers", {}, await get("/v1/offers")],
      ["audit", {}, { audit: null }],
      ["findings", {}, await get("/v1/findings/rollup")],
      ["pulses", {}, await get("/v1/pulses")],
      ["pulse", { id: P1 }, await get(`/v1/pulses/${P1}`)],
      ["health", {}, await get("/v1/health")],
      ["runs", {}, { hub: await get("/v1/runs"), local: (await local(ann, "/local/runs")).runs }],
      ["debriefs", {}, await get("/v1/debriefs")],
      ["changes", {}, await get("/v1/changes")],
      ["agents", {}, await get("/v1/agents")],
      ["deciders", {}, await get("/v1/deciders")],
      ["suggest", { id: `${G2}.impl` }, await get(`/v1/steps/${G2}.impl/suggest`)],
      ["status", {}, (j: Json) => expect(j).toBeTypeOf("object")],
    ];
    const stuckBody = await get("/v1/stuck");
    for (const [view, q, want] of expected) {
      const t = await ok(ann, view, q);
      expect(t.view, view).toBe(view);
      expect(t.at, view).toBe(w.clock);
      expect(t.offline, view).toBe(false);
      expect(typeof t.text, view).toBe("string");
      expect(t.text.trim().length, view).toBeGreaterThan(0);
      expect(Array.isArray(t.authored), view).toBe(true);
      expect(t, `${view} has no json without format=json`).not.toHaveProperty("json");
      const j = await ok(ann, view, { ...q, format: "json" });
      if (typeof want === "function") want(j.json);
      else expect(j.json, view).toStrictEqual(want);
      if (view === "stuck") expect(j.json.stuck).toStrictEqual(stuckBody);
    }
  });

  it("RL-43 AC-1 arguments: 400 view-args, 404 view-unknown", async () => {
    const { ann } = await world();
    const bad: [string, Record<string, string>][] = [
      ["goal", {}],
      ["pulse", {}],
      ["suggest", {}],
      ["attention", { team: "2" }],
      ["attention", { limit: "0" }],
      ["attention", { limit: "201" }],
      ["changes", { since: "yesterday" }],
      ["changes", { since: "2026-12-01" }],
      ["attention", { format: "xml" }],
      ["questions", { team: "1" }],
      ["audit", { id: "p-1", repo: "svc" }],
    ];
    for (const [view, q] of bad) {
      const r = await readView(ann, view, q);
      expect(r.status, `${view} ${JSON.stringify(q)}`).toBe(400);
      expect(r.json.code, `${view} ${JSON.stringify(q)}`).toBe("view-args");
      expect(typeof r.json.error).toBe("string");
    }
    const nope = await readView(ann, "nope");
    expect(nope.status).toBe(404);
    expect(nope.json.code).toBe("view-unknown");
    // A view name that does not decode is no view, not a daemon error.
    const bad8 = await readView(ann, "%E0%A4%A");
    expect(bad8.status).toBe(404);
    expect(bad8.json.code).toBe("view-unknown");
    // Control: a whole number from 1 to 200 and the two since forms are accepted.
    expect((await readView(ann, "attention", { limit: "200" })).status).toBe(200);
    expect((await readView(ann, "changes", { since: "4h" })).status).toBe(200);
    expect((await readView(ann, "changes", { since: "2026-11-20T00:00Z" })).status).toBe(200);
  });

  it("RL-43 AC-1 hub errors: 500 and a body that is not JSON give 502, codes pass through", async () => {
    const { k, ann, G2 } = await world();
    ann.failOnce(/^\/v1\/questions/, 500);
    const a = await readView(ann, "questions");
    expect(a.status, JSON.stringify(a.json)).toBe(502);
    expect(a.json.code).toBe("hub-unreachable");
    // RL-43 World seam (Implementation plan step 8): the next matching request gets this raw body.
    (ann as Json).rawReplyOnce(/^\/v1\/questions/, 200, "this is not json {");
    const b = await readView(ann, "questions");
    expect(b.status, JSON.stringify(b.json)).toBe(502);
    expect(b.json.code).toBe("hub-unreachable");
    const g = await readView(ann, "goal", { id: "G999" });
    expect(g.status).toBe(404);
    expect(g.json.code).toBe("hub-refused");
    // Control: the hub refuses a suggest on a step that is not ready with 409 step-not-ready.
    expect((await k.w.call(ann.login.token, "GET", `/v1/steps/${G2}.park/suggest`)).json.code).toBe("step-not-ready");
    const sg = await readView(ann, "suggest", { id: `${G2}.park` });
    expect(sg.status).toBe(409);
    expect(sg.json.code).toBe("step-not-ready");
  });
});

// =============================================================================================
// AC-2 attention
// =============================================================================================

describe("RL-43 AC-2 attention", { timeout: 120_000 }, () => {
  it("RL-43 AC-2 personal items by kind; team form for an admin; 403 team-forbidden for a member", async () => {
    const { ann, root, bob, G1, G2, times: t } = await world();
    const a = await ok(ann, "attention");
    const ls = lines(a.text);
    for (const h of ["approval (2)", "question (2)", "needs_you (2)", "debrief_overdue (1)", "failed (2)", "parked (2)", "paused (1)", "stalled (1)"]) expect(ls, h).toContain(h);
    // The kind order of REQ-SR-3.
    const order = ["approval", "question", "needs_you", "debrief_overdue", "failed", "parked", "paused", "stalled"].map((kind) => ls.findIndex((l) => l.startsWith(`${kind} (`)));
    expect(order).toStrictEqual([...order].sort((x, y) => x - y));
    expect(ls).toContain(`  ${G2}.gate  ${age(NOW - t.gate)}  Gate R1 for ${G2} "work goal" waits for a decision`);
    expect(ls).toContain(`  ${G1}  ${age(NOW - t.plan)}  Plan v2 for ${G1} "plan goal" awaits approval`);
    const team = await ok(root, "attention", { team: "1" });
    expect(linesOf(team.text, `${G2}.gate`).some((l) => l.startsWith("gate "))).toBe(true);
    const no = await readView(bob, "attention", { team: "1" });
    expect(no.status).toBe(403);
    expect(no.json.code).toBe("team-forbidden");
  });
});

// =============================================================================================
// AC-3, AC-14 audit
// =============================================================================================

describe("RL-43 AC-3 AC-14 audit", { timeout: 120_000 }, () => {
  it("RL-43 AC-3 no fired slot", async () => {
    const a = await auditWorld();
    stops.push(() => a.k.stop());
    const ann = a.k.c.ann;
    const none = await ok(ann, "audit", { format: "json" });
    expect(none.text).toBe("no fired slot");
    expect(none.json).toStrictEqual({ audit: null });
  });

  it("RL-43 AC-3 the newest fired slot of the review pulses, in three lines; not the newer slot of p-3", async () => {
    const a = await firedAuditWorld();
    stops.push(() => a.k.stop());
    const ann = a.k.c.ann;
    const [p1, p2] = a.review;
    const card = await newestCard(a, p1);
    expect(card.goalState, "control: the goal is done").toBe("done");
    expect(card.delta, "control: the hub wrote a delta").toBeDefined();
    const r = await ok(ann, "audit", { format: "json" });
    const ls = lines(r.text);
    expect(ls).toHaveLength(3);
    const want = auditLines(p1, card);
    expect(ls[0]).toMatch(want.first);
    expect(ls[1]).toBe(want.items);
    expect(ls[2]).toMatch(want.delta);
    expect(r.json.audit).toMatchObject({ pulse: p1, slot: card.slot, goal: card.goal, goalState: "done", items: card.items, dispositions: card.dispositions, delta: card.delta });
    const one = await ok(ann, "audit", { id: p2 });
    expect(lines(one.text)[0]).toMatch(new RegExp(`^${p2} "`));
    const other = await readView(ann, "audit", { id: a.other });
    expect(other.status).toBe(400);
    expect(other.json.code).toBe("view-args");
    expect(other.json.error).toBe(`${a.other} has no review stage`);
  });

  it("RL-43 AC-14 a review pulse whose runs answer 404 is left out", async () => {
    const a = await firedAuditWorld();
    stops.push(() => a.k.stop());
    const ann = a.k.c.ann;
    const [p1, p2] = a.review;
    ann.failOnce(new RegExp(`^/v1/pulses/${p1}/runs`), 404);
    const r = await ok(ann, "audit");
    expect(lines(r.text)[0]).toMatch(new RegExp(`^${p2} "`));
  });

  it("RL-43 REQ-SR-5 audit with repo leaves out the review pulses of another repo", async () => {
    const a = await firedAuditWorld();
    stops.push(() => a.k.stop());
    const ann = a.k.c.ann;
    const [p1] = a.review;
    const beta = (await a.pk.pulseOk("ann", body({ params: { repo: "beta" }, overlap: "allow" }, "rev-beta", SOLO_REVIEW))).id as string;
    await fireDone(a, beta, 1, "c0");
    a.k.tick(MIN);
    // Control: with no repo, the newest fired review slot is the one of the beta pulse.
    expect(lines((await ok(ann, "audit")).text)[0]).toMatch(new RegExp(`^${beta} "`));
    expect(lines((await ok(ann, "audit", { repo: "alpha" })).text)[0]).toMatch(new RegExp(`^${p1} "`));
    expect(lines((await ok(ann, "audit", { repo: "beta" })).text)[0]).toMatch(new RegExp(`^${beta} "`));
    const none = await ok(ann, "audit", { repo: "gamma", format: "json" });
    expect(none.text).toBe("no fired slot");
    expect(none.json).toStrictEqual({ audit: null });
  });
});

// =============================================================================================
// AC-4, AC-13 stuck
// =============================================================================================

/** bob's session s-bob waits on G2.pause (also paused in ann's attention); G6.p paused; mesh-harness steps. */
async function stuckWorld(): Promise<StatusWorld & { G6: string; G7: string; G8: string }> {
  const s = await world();
  const { k, G2 } = s;
  await k.patch(`${G2}.pause`, { holderSid: "s-bob", holderMachine: k.m.bob?.machine as string });
  await k.session("bob", "s-bob", { state: "needs_you", needs: "permission", step: `${G2}.pause`, stateSince: NOW - 45 * MIN, lastStopAt: NOW - 45 * MIN, lastEventAt: NOW - 45 * MIN });
  const G6 = await k.goal("ann", [{ id: "p" }], "pause goal");
  await k.patch(`${G6}.p`, { state: "paused", holderUser: "bob", claimedAt: NOW - 2 * HOUR, pausedAt: NOW - HOUR, updatedAt: NOW - HOUR });
  const MH = "github.com/o/mesh-harness";
  const G7 = await k.goal("ann", [{ id: "st", repo: MH }, { id: "pk", repo: MH }], "mesh-harness goal");
  await k.hold(`${G7}.st`, "ann", undefined, NOW - 3 * HOUR);
  for (let i = 0; i < 40; i++) await k.turn(`${G7}.st`, NOW - 2 * HOUR + i * MIN);
  await k.patch(`${G7}.pk`, { state: "parked", parkedReason: "round cap (2)", parkedAt: NOW - HOUR, updatedAt: NOW - HOUR });
  const G8 = await k.goal("ann", [{ id: "ot", repo: "github.com/o/other" }], "other goal");
  await k.hold(`${G8}.ot`, "ann", undefined, NOW - 3 * HOUR);
  for (let i = 0; i < 40; i++) await k.turn(`${G8}.ot`, NOW - 2 * HOUR + i * MIN);
  return { ...s, G6, G7, G8 };
}

describe("RL-43 AC-4 AC-13 stuck", { timeout: 120_000 }, () => {
  it("RL-43 AC-4 each row ends with what it waits on; a step in both parts once", async () => {
    const s = await stuckWorld();
    const { ann, G2, G6 } = s;
    const r = await ok(ann, "stuck", { limit: 200 });
    const one = (id: string) => {
      const xs = linesOf(r.text, id);
      expect(xs, `one row of ${id}: ${r.text}`).toHaveLength(1);
      return xs[0] as string;
    };
    expect(one("s-bob")).toMatch(/waits on @bob: permission$/);
    expect(r.text).not.toContain("waits on you");
    expect(one("s-ny")).toMatch(/waits on @ann: permission$/);
    const st = one(`${G2}.stuck`);
    expect(st).toContain(`41 turns, no commit since ${age(NOW - (NOW - 5 * HOUR - 30 * MIN))}`);
    expect(st).toContain("@ann");
    expect(one(`${G2}.park`)).toMatch(new RegExp(`parked: ${G2}\\.park is parked: round cap \\(3\\)$`));
    expect(one(`${G6}.p`)).toMatch(/paused: holder went away$/);
    expect(one(`${G2}.fail`)).toMatch(new RegExp(`failed: ${G2}\\.fail failed: tests failed$`));
    expect(one(`${G2}.gate`)).toMatch(/waits for your gate decision$/);
    // G2.pause is in both parts: once, in the stuck part (the row of s-bob).
    expect(linesOf(r.text, `${G2}.pause`)).toHaveLength(1);
    expect(linesOf(r.text, `${G2}.pause`)[0]).toContain("waits on @bob");
    // The stuck rows come before the attention rows.
    const ls = lines(r.text);
    expect(ls.findIndex((l) => l.includes(`${G2}.stuck`))).toBeLessThan(ls.findIndex((l) => l.includes(`${G2}.park`)));
  });

  it("RL-43 AC-4 with repo, the rows of another repo are left out", async () => {
    const { ann, G2, G7, G8 } = await stuckWorld();
    const r = await ok(ann, "stuck", { repo: "github.com/o/other", limit: 200 });
    expect(linesOf(r.text, `${G8}.ot`)).toHaveLength(1);
    for (const id of [`${G2}.stuck`, `${G2}.park`, `${G7}.st`, `${G7}.pk`, "s-ny"]) expect(linesOf(r.text, id), id).toHaveLength(0);
  });

  it("RL-43 AC-13 a short repo name matches in both parts", async () => {
    const { ann, G2, G7, G8 } = await stuckWorld();
    const r = await ok(ann, "stuck", { repo: "mesh-harness", limit: 200 });
    expect(linesOf(r.text, `${G7}.st`)).toHaveLength(1);
    expect(linesOf(r.text, `${G7}.pk`)).toHaveLength(1);
    for (const id of [`${G8}.ot`, `${G2}.stuck`, `${G2}.park`]) expect(linesOf(r.text, id), id).toHaveLength(0);
  });
});

// =============================================================================================
// AC-5 offline, no login, timeouts
// =============================================================================================

describe("RL-43 AC-5 offline and timeouts", { timeout: 120_000 }, () => {
  it("RL-43 AC-5 hub offline: daemon views as before, runs local, other hub views offline", async () => {
    const { k, ann, G2, P1 } = await world();
    await k.w.goOffline(ann);
    // The daemon's link learns that the hub is gone at its next hub call (here its flush, as the
    // background loop does); sessions and status report the link's state and never call the hub.
    await k.w.flush();
    for (const view of ["sessions", "status"]) {
      const r = await ok(ann, view);
      expect(r.offline, view).toBe(true);
      expect(r.text.startsWith(OFFLINE_PREFIX), view).toBe(false);
    }
    const runs = await ok(ann, "runs", { format: "json" });
    expect(runs.offline).toBe(true);
    expect(lines(runs.text)[0]).toBe("the hub is offline: runs of this machine only");
    expect(runs.json).toStrictEqual({ hub: null, local: (await local(ann, "/local/runs")).runs });
    const ids: Record<string, Record<string, string>> = { goal: { id: G2 }, pulse: { id: P1 }, suggest: { id: `${G2}.impl` } };
    for (const view of ["attention", "questions", "stuck", "fleet", "ready", "goal", "goals", "offers", "audit", "findings", "pulses", "pulse", "health", "debriefs", "changes", "agents", "deciders", "suggest"]) {
      const r = await ok(ann, view, { ...(ids[view] ?? {}), format: "json" });
      expect(r.offline, view).toBe(true);
      expect(r.text.startsWith(OFFLINE_PREFIX), `${view}: ${r.text}`).toBe(true);
      expect(r, view).not.toHaveProperty("json");
      expect(r.authored, view).toStrictEqual([]);
    }
  });

  it("RL-43 AC-5 no hub login: 409 hub-login", async () => {
    const { k } = await world();
    const apu = await k.w.person("apu", "svc", { noCredentials: true });
    const r = await readView(apu, "attention");
    expect(r.status).toBe(409);
    expect(r.json.code).toBe("hub-login");
    expect(r.json.error).toContain("mesh login");
  });

  it("RL-43 AC-5 a hub that does not answer: the read answers offline", async () => {
    const { ann } = await world();
    ann.hold = { path: /^\/v1\/attention/, until: new Promise<void>(() => undefined) };
    const r = await ok(ann, "attention");
    expect(r.offline).toBe(true);
    expect(r.text.startsWith(OFFLINE_PREFIX)).toBe(true);
  }, 30_000);

  it("RL-43 AC-5 a hub too slow for the read deadline: 502 hub-unreachable", async () => {
    const a = await auditWorld();
    stops.push(() => a.k.stop());
    const slow = await a.k.w.person("ann", "svc", { daemon: { readDeadlineMs: 300 } });
    await a.k.w.flush();
    // RL-43 World seam: `until` as a function, run once per matching call.
    slow.hold = { path: /^\/v1\/pulses/, until: (() => new Promise<void>((res) => setTimeout(res, 200))) as unknown as Promise<void> };
    const r = await readView(slow, "audit");
    expect(r.status, JSON.stringify(r.json)).toBe(502);
    expect(r.json).toMatchObject({ code: "hub-unreachable", error: "the hub did not answer this read within 1 s" });
  }, 30_000);

  it("RL-43 REQ-SR-2 at the read deadline the queued hub calls do not start", async () => {
    const a = await auditWorld();
    stops.push(() => a.k.stop());
    for (let i = 0; i < 6; i++) await a.pk.pulseOk("ann", body({ params: { repo: "alpha" }, overlap: "allow" }, `rev-x${i}`, SOLO_REVIEW));
    const slow = await a.k.w.person("ann", "svc", { daemon: { readDeadlineMs: 300 } });
    await a.k.w.flush();
    slow.hold = { path: /^\/v1\/pulses/, until: (() => new Promise<void>((res) => setTimeout(res, 200))) as unknown as Promise<void> };
    const pulseCalls = () => slow.requests.filter((x) => x.path.startsWith("/v1/pulses")).length;
    const before = pulseCalls();
    const r = await readView(slow, "audit");
    expect(r.status, JSON.stringify(r.json)).toBe(502);
    // The list (0 to 200 ms), then at most 4 of the 9 details (200 to 400 ms): the deadline (300 ms)
    // stops the details that wait and the run pages. With no stop, the daemon makes 18 calls.
    await new Promise((res) => setTimeout(res, 1_000));
    expect(pulseCalls() - before).toBeLessThanOrEqual(5);
  }, 30_000);
});

// =============================================================================================
// AC-6 views not on this hub
// =============================================================================================

describe("RL-43 AC-6 drafts, coordinators, threads", { timeout: 120_000 }, () => {
  it("RL-43 AC-6 not available on this hub, with no hub call", async () => {
    const { ann } = await world();
    for (const view of ["drafts", "coordinators", "threads"]) {
      const before = ann.requests.length;
      const r = await ok(ann, view, { format: "json" });
      expect(r).toMatchObject({ view, offline: false, text: `${view}: not available on this hub`, json: { available: false }, authored: [] });
      expect(ann.requests.length, view).toBe(before);
    }
  });
});

// =============================================================================================
// AC-7 authored strings in the route
// =============================================================================================

describe("RL-43 AC-7 authored strings", { timeout: 120_000 }, () => {
  it("RL-43 AC-7 a question text is cleaned and cut in text, labelled, unchanged in json", async () => {
    const { k, ann } = await world();
    const TEXT = `\x1b[31mred\x1b[0m ${"a".repeat(300)}`;
    k.w.clock = NOW;
    const q = await k.ask("ann", TEXT, { sid: "s-ny2" });
    const r = await ok(ann, "questions", { format: "json" });
    const row = linesOf(r.text, `#${q}`);
    expect(row).toHaveLength(1);
    const cut = `${`red ${"a".repeat(300)}`.slice(0, 199)}…`;
    expect(row[0]?.endsWith(cut)).toBe(true);
    expect(r.text).not.toContain("\x1b");
    expect(r.authored).toContain(`question:${q}`);
    expect((r.json.questions as Json[]).find((x) => x.id === q)?.text).toBe(TEXT);
  });
});

// =============================================================================================
// AC-9 no hub change
// =============================================================================================

describe("RL-43 AC-9 no hub route, schema or feature", () => {
  // The hub API file is the one the code makes (the `pnpm schemas` check). No fixed hash or feature
  // list of one release: the next release that adds a route or a feature must not break this test
  // (review r1 N3). That this diff adds no route, schema or feature is a check of the diff review.
  it("RL-43 AC-9 the hub API file is the one the code makes", () => {
    const file = readFileSync(join(import.meta.dirname, "..", "schemas", "hub-api.openapi.json"), "utf8");
    expect(`${JSON.stringify(hubOpenApi(), null, 2)}\n`).toBe(file);
  });
});

// =============================================================================================
// AC-11 the more line
// =============================================================================================

describe("RL-43 AC-11 more rows than limit", { timeout: 120_000 }, () => {
  it("RL-43 AC-11 personal attention keeps the first kinds; team names its command", async () => {
    const { ann, root, G1, G2, q2 } = await world();
    const a = await ok(ann, "attention", { limit: 3 });
    const ls = lines(a.text);
    expect(ls.at(-1)).toBe("… 10 more: mesh attention --json");
    const rows = ls.slice(0, -1).filter((l) => !/^\S+ \(\d+\)$/.test(l));
    expect(rows).toHaveLength(3);
    expect(ls).toContain("approval (2)");
    expect(ls).toContain("question (2)");
    expect(ls.some((l) => l.startsWith("needs_you ("))).toBe(false);
    expect(linesOf(a.text, G1)).toHaveLength(1);
    expect(linesOf(a.text, `${G2}.gate`)).toHaveLength(1);
    expect(linesOf(a.text, `#${q2}`)).toHaveLength(1);
    const team = await ok(root, "attention", { team: "1", limit: 2 });
    const tl = lines(team.text);
    expect(tl).toHaveLength(3);
    expect(tl.at(-1)).toBe("… 16 more: mesh attention --team --json");
  });

  it("RL-43 AC-11 findings with no id: no command; a cut hub page: N+", async () => {
    const { ann, root } = await world();
    const row = (repo: string) => ({ preset: "-", repo, lineages: 1, lastRaisedAt: NOW - HOUR, open: { S1: 0, S2: 1, S3: 0, S4: 0 }, accepted: { S1: 0, S2: 0, S3: 0, S4: 0 } });
    const rollup = { window: { since: NOW - 7 * DAY, until: NOW, days: 7 }, rows: [row("r1"), row("r2"), row("r3")] };
    (ann as Json).rawReplyOnce(/^\/v1\/findings\/rollup/, 200, JSON.stringify(rollup));
    const f = await ok(ann, "findings", { limit: 1 });
    expect(lines(f.text).at(-1)).toBe("… 2 more");
    const item3 = (n: number) => ({ key: `plan:G${n}:-:-`, kind: "plan", goal: `G${n}`, step: null, repo: "svc", who: "ann", at: NOW - n * MIN, text: `plan ${n}` });
    const page = { generatedAt: NOW, thresholds: { needsYouMs: 1_800_000, turns: 40 }, truncated: true, users: ["ann", "root"], items: [item3(1), item3(2), item3(3)] };
    (root as Json).rawReplyOnce(/^\/v1\/attention/, 200, JSON.stringify(page));
    const t = await ok(root, "attention", { team: "1", limit: 2 });
    expect(lines(t.text).at(-1)).toBe("… 1+ more: mesh attention --team --json");
  });
});

// =============================================================================================
// AC-15 local runs
// =============================================================================================

describe("RL-43 AC-15 local runs", { timeout: 120_000 }, () => {
  it("RL-43 AC-15 a queued local run shows queued, not running", async () => {
    const q = await queuedRunWorld();
    stops.push(() => q.r.stop());
    const r = await ok(q.ann, "runs");
    const row = linesOf(r.text, q.step);
    expect(row).toHaveLength(1);
    expect(row[0]).toMatch(new RegExp(`^${q.step.replace(".", "\\.")} queued `));
  });
});

// =============================================================================================
// AC-16 since, ready, labels
// =============================================================================================

describe("RL-43 AC-16 since, ready and labels", { timeout: 120_000 }, () => {
  it("RL-43 AC-16 since=999999d sends since=0", async () => {
    const { ann } = await world();
    const urls: string[] = [];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation((input: string | URL | Request, init?: RequestInit) => {
      urls.push(input instanceof Request ? input.url : String(input));
      return real(input, init);
    });
    const r = await readView(ann, "changes", { since: "999999d" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const sent = urls.map((u) => new URL(u)).filter((u) => u.pathname === "/v1/changes");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.searchParams.get("since")).toBe("0");
    expect(sent[0]?.searchParams.has("repo")).toBe(false);
  });

  it("RL-43 AC-16 ready with repo gives the steps of mesh next --repo, a step with no repo included", async () => {
    const { k, ann } = await world();
    const G = await k.goal("ann", [{ id: "a" }, { id: "b", repo: "github.com/o/other" }, { id: "c" }], "ready goal");
    // A step with no repo: the store keeps the column, so the test writes it empty ("absent or empty", Terms).
    await k.patch(`${G}.c`, { repo: "" });
    const urls: string[] = [];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation((input: string | URL | Request, init?: RequestInit) => {
      urls.push(input instanceof Request ? input.url : String(input));
      return real(input, init);
    });
    const r = await ok(ann, "ready", { repo: "svc", limit: 200 });
    for (const u of urls.map((x) => new URL(x)).filter((x) => x.pathname === "/v1/steps")) expect(u.searchParams.has("repo"), u.href).toBe(false);
    vi.restoreAllMocks();
    const next = await cli(ann.dir, ["next", "--repo", "svc", "--json"]);
    expect(next.code, next.err).toBe(0);
    const want = ((JSON.parse(next.out) as Json).steps as Json[]).map((x) => x.id as string);
    expect(want).toContain(`${G}.a`);
    expect(want).toContain(`${G}.c`);
    expect(want).not.toContain(`${G}.b`);
    for (const id of want) expect(linesOf(r.text, id), id).toHaveLength(1);
    expect(linesOf(r.text, `${G}.b`)).toHaveLength(0);
  });

  it("RL-43 AC-16 attention labels by kind", async () => {
    const { ann, root, G2, P2 } = await world();
    const team = await ok(root, "attention", { team: "1", limit: 200 });
    expect(team.authored).toContain(`pulse:${P2}`);
    const a = await ok(ann, "attention", { limit: 200 });
    expect(a.authored).toContain("session:s-ny");
    expect(a.authored).not.toContain(`step:${G2}.ny`);
    expect(a.authored).toContain(`goal:${G2}`);
    expect(a.authored).toContain(`step:${G2}.gate`);
    expect(a.authored).not.toContain(`step:${G2}.pause`);
    expect(new Set(a.authored).size).toBe(a.authored.length);
  });
});

// =============================================================================================
// RL-52 AC-11 (docs/specs/RL-52.md REQ-CK-6): the local line of the `runs` view names the checkout
// and its HEAD, and how far behind a stale checkout is. Written from the spec only.
// =============================================================================================

describe("RL-52 AC-11 the runs view names the checkout", () => {
  it("RL-52 AC-11 from <checkout> @<7 chars>, the behind text only when stale, and a run file of 0.1.71", () => {
    const now = 1_800_000_000_000;
    const at = now - 5 * MIN;
    const sha = "abcdef0123456789abcdef0123456789abcdef01";
    const local = [
      { step: "G1.a", state: "running", startedAt: at, repo: "svc", checkout: "/w/svc", baseCommit: sha, checkoutPick: { why: "main", candidates: 2, behind: 250, ref: "origin/main", stale: true } },
      { step: "G1.b", state: "queued", acceptedAt: at, repo: "svc", checkout: "/w/svc", checkoutPick: { why: "only", candidates: 1 } },
      { step: "G1.c", state: "running", startedAt: at, repo: "svc", checkout: "/w/svc", baseCommit: sha },
      { step: "G1.d", state: "running", startedAt: at, repo: "svc", checkout: "/w/svc", baseCommit: sha, checkoutPick: { why: "main", candidates: 2, behind: 3, ref: "origin/main", stale: false } },
    ];
    const text = renderView("runs", { local, hub: { runs: [] } }, { now, limit: 50 }).text;
    const rows = text.split("\n");
    expect(rows).toContain("G1.a running 5m svc from /w/svc @abcdef0 (250 behind origin/main)");
    expect(rows).toContain("G1.b queued 5m svc from /w/svc");
    expect(rows).toContain("G1.c running 5m svc from /w/svc @abcdef0");
    expect(rows).toContain("G1.d running 5m svc from /w/svc @abcdef0");
    expect(text.match(/behind/g) ?? []).toHaveLength(1);
  });
});
