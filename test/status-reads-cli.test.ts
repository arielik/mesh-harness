// RL-43 CLI tests (docs/specs/RL-43.md): the eight commands of REQ-SR-7 through `dispatch` against a
// World daemon, and stub daemons for an old daemon (AC-12) and a daemon that does not answer (AC-5).
// Criteria AC-2, AC-3, AC-5, AC-7, AC-8, AC-10, AC-12, AC-15. Written from the spec's contract only.

import { afterEach, describe, expect, it, vi } from "vitest";
import { age } from "../src/core/fleet.ts";
import { NOW } from "./helpers/attention-kit.ts";
import { Ck, item, P, tel } from "./helpers/calib-kit.ts";
import {
  auditLines,
  auditWorld,
  cli,
  COMMANDS,
  firedAuditWorld,
  lines,
  linesOf,
  local,
  newestCard,
  noDaemonDir,
  NOT_RUNNING,
  OFFLINE_PREFIX,
  OLD_DAEMON,
  queuedRunWorld,
  readView,
  statusWorld,
  stubDaemon,
  type StatusWorld,
} from "./helpers/status-kit.ts";
import type { Json } from "./helpers/world.ts";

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
const DAY = 86_400_000;
/** A step repo with an OSC title sequence and a CSI clear-screen. */
const DIRTY = "x\x1b]0;owned\x07\x1b[2J";
// eslint-disable-next-line no-control-regex -- the test looks for control characters
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;

// =============================================================================================
// AC-2 mesh attention
// =============================================================================================

describe("RL-43 AC-2 mesh attention", { timeout: 120_000 }, () => {
  it("RL-43 AC-2 personal, team as an admin, team as a member, nothing", async () => {
    const { ann, root, bob, G2, times: t } = await world();
    const a = await cli(ann.dir, ["attention"]);
    expect(a.code, a.err).toBe(0);
    const ls = lines(a.out);
    expect(ls).toContain("approval (2)");
    expect(ls).toContain("needs_you (2)");
    expect(ls).toContain(`  ${G2}.gate  ${age(NOW - t.gate)}  Gate R1 for ${G2} "work goal" waits for a decision`);
    const team = await cli(root.dir, ["attention", "--team"]);
    expect(team.code, team.err).toBe(0);
    expect(linesOf(team.out, `${G2}.gate`).some((l) => l.startsWith("gate "))).toBe(true);
    const no = await cli(bob.dir, ["attention", "--team"]);
    expect(no.code).toBe(1);
    expect(no.err).toContain("the team form is for admins");
    expect(no.out).toBe("");
  });

  it("RL-43 AC-2 a person with no items: Nothing needs you.", async () => {
    const k = await Ck.start({ clock: NOW });
    stops.push(() => k.stop());
    expect((await k.r.call(k.c.bob, "GET", "/v1/attention")).json.attention, "control: bob has no item").toStrictEqual([]);
    const r = await cli(k.c.bob.dir, ["attention"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out.trim()).toBe("Nothing needs you.");
  });
});

// =============================================================================================
// AC-3 mesh audit
// =============================================================================================

describe("RL-43 AC-3 mesh audit", { timeout: 120_000 }, () => {
  it("RL-43 AC-3 no fired slot", async () => {
    const a = await auditWorld();
    stops.push(() => a.k.stop());
    const r = await cli(a.k.c.ann.dir, ["audit"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out.trim()).toBe("no fired slot");
  });

  it("RL-43 AC-3 the newest review slot, a named pulse, usage error", async () => {
    const a = await firedAuditWorld();
    stops.push(() => a.k.stop());
    const ann = a.k.c.ann;
    const [p1, p2] = a.review;
    const card = await newestCard(a, p1);
    const r = await cli(ann.dir, ["audit"]);
    expect(r.code, r.err).toBe(0);
    const ls = lines(r.out);
    const want = auditLines(p1, card);
    expect(ls).toHaveLength(3);
    expect(ls[0]).toMatch(want.first);
    expect(ls[1]).toBe(want.items);
    expect(ls[2]).toMatch(want.delta);
    const one = await cli(ann.dir, ["audit", p2]);
    expect(one.code, one.err).toBe(0);
    expect(lines(one.out)[0]).toMatch(new RegExp(`^${p2} "`));
    const before = ann.requests.length;
    const both = await cli(ann.dir, ["audit", p1, "--repo", "alpha"]);
    expect(both.code).toBe(2);
    expect(both.err).toContain("usage: mesh audit");
    expect(ann.requests.length).toBe(before);
    const j = await cli(ann.dir, ["audit", "--json"]);
    expect(j.code, j.err).toBe(0);
    expect((JSON.parse(j.out) as Json).audit).toMatchObject({ pulse: p1, slot: card.slot, goal: card.goal });
  });
});

// =============================================================================================
// AC-5 offline, no daemon, timeouts
// =============================================================================================

describe("RL-43 AC-5 mesh commands when something is down", { timeout: 120_000 }, () => {
  it("RL-43 AC-5 hub offline: the offline text on stderr, exit 1; mesh runs exit 0", async () => {
    const { k, ann } = await world();
    await k.w.goOffline(ann);
    for (const name of ["attention", "questions", "stuck", "health", "debriefs", "changes", "audit"]) {
      const r = await cli(ann.dir, [name]);
      expect(r.code, name).toBe(1);
      expect(r.out, name).toBe("");
      expect(r.err.startsWith(OFFLINE_PREFIX), `${name}: ${r.err}`).toBe(true);
    }
    const runs = await cli(ann.dir, ["runs"]);
    expect(runs.code, runs.err).toBe(0);
    expect(lines(runs.out)[0]).toBe("the hub is offline: runs of this machine only");
  });

  it("RL-43 AC-5 no daemon: mesh is not running here", async () => {
    const dir = noDaemonDir();
    for (const name of COMMANDS) {
      const r = await cli(dir, [name]);
      expect(r.code, name).toBe(1);
      expect(r.err, name).toContain(NOT_RUNNING);
    }
  });

  it("RL-43 AC-5 a hub that does not answer: offline text, not 'not running'", async () => {
    const { ann } = await world();
    ann.hold = { path: /^\/v1\/attention/, until: new Promise<void>(() => undefined) };
    const r = await cli(ann.dir, ["attention"]);
    expect(r.code).toBe(1);
    expect(r.err.startsWith(OFFLINE_PREFIX), r.err).toBe(true);
    expect(r.err).not.toContain(NOT_RUNNING);
  }, 40_000);

  it("RL-43 AC-5 a hub too slow for the read deadline: mesh audit says so", async () => {
    const a = await auditWorld();
    stops.push(() => a.k.stop());
    const slow = await a.k.w.person("ann", "svc", { daemon: { readDeadlineMs: 300 } });
    await a.k.w.flush();
    slow.hold = { path: /^\/v1\/pulses/, until: (() => new Promise<void>((res) => setTimeout(res, 200))) as unknown as Promise<void> };
    const r = await cli(slow.dir, ["audit"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("the hub did not answer this read within 1 s");
  }, 40_000);

  it("RL-43 AC-5 a daemon that does not answer: did not answer within its wait (RL-60 fix 8: 200 ms)", async () => {
    const stub = await stubDaemon("silent");
    stops.push(() => stub.close());
    const r = await cli(stub.dir, ["attention"], { daemonReadTimeoutMs: 200 });
    expect(r.code).toBe(1);
    expect(r.err).toContain("the mesh daemon did not answer within 200 ms");
    expect(r.err).not.toContain(NOT_RUNNING);
  }, 20_000);
});

// =============================================================================================
// AC-7 authored strings in the commands
// =============================================================================================

describe("RL-43 AC-7 mesh questions, debriefs and runs clean what they print", { timeout: 120_000 }, () => {
  it("RL-43 AC-7 a question with an escape sequence and 300 characters", async () => {
    const { k, ann } = await world();
    const TEXT = `\x1b[31mred\x1b[0m ${"a".repeat(300)}`;
    const q = await k.ask("ann", TEXT, { sid: "s-ny2" });
    const r = await cli(ann.dir, ["questions"]);
    expect(r.code, r.err).toBe(0);
    const row = linesOf(r.out, `#${q}`);
    expect(row).toHaveLength(1);
    expect(row[0]?.endsWith(`${`red ${"a".repeat(300)}`.slice(0, 199)}…`)).toBe(true);
    expect(r.out).not.toMatch(CONTROLS);
  });

  it("RL-43 AC-7 mesh questions --json escapes C1 and bidi characters; the value is unchanged", async () => {
    const { k, ann } = await world();
    const TEXT = "q \x7f x \x9b2J y \u202e z";
    const q = await k.ask("ann", TEXT, { sid: "s-ny2" });
    const r = await cli(ann.dir, ["questions", "--json"]);
    expect(r.code, r.err).toBe(0);
    for (const ch of ["\x7f", "\x9b", "\u202e"]) expect(r.out.includes(ch), JSON.stringify(ch)).toBe(false);
    expect(r.out).toMatch(/\\u007f/i);
    expect(r.out).toMatch(/\\u009b/i);
    expect(r.out).toMatch(/\\u202e/i);
    const parsed = JSON.parse(r.out) as Json;
    expect((parsed.questions as Json[]).find((x) => x.id === q)?.text).toBe(TEXT);
  });

  it("RL-43 AC-7 a step repo with OSC and CSI is printed cleaned in mesh debriefs and mesh runs", async () => {
    const k = await Ck.start({ clock: NOW - DAY });
    stops.push(() => k.stop());
    const ann = k.c.ann;
    const G = await k.goal(ann, [P.audit({ repo: DIRTY }), P.debrief({ repo: DIRTY, deps: ["audit"], consumes: ["open"] })]);
    await k.raise(ann, `${G}.audit`, [item("A")]);
    const R = await k.goal(ann, [P.run("r", { repo: DIRTY })]);
    await k.run(ann, `${R}.r`, tel({ runId: "r-dirty", agentKey: "alpha/auditor", durationMs: 1_000 }));
    k.at(NOW);
    const deb = await cli(ann.dir, ["debriefs"]);
    expect(deb.code, deb.err).toBe(0);
    const drow = linesOf(deb.out, `${G}.debrief`);
    expect(drow).toHaveLength(1);
    expect(drow[0]).toMatch(/ x /);
    expect(deb.out).not.toContain("owned");
    expect(deb.out).not.toMatch(CONTROLS);
    const runs = await cli(ann.dir, ["runs"]);
    expect(runs.code, runs.err).toBe(0);
    const rrow = linesOf(runs.out, `${R}.r`);
    expect(rrow).toHaveLength(1);
    expect(rrow[0]).toMatch(/ x /);
    expect(runs.out).not.toContain("owned");
    expect(runs.out).not.toMatch(CONTROLS);
    // The repo is not an authored string: no label for it.
    const rv = await readView(ann, "runs");
    expect(rv.json.authored).not.toContain("run:r-dirty");
    expect(rv.json.authored).not.toContain(`step:${R}.r`);
    const dv = await readView(ann, "debriefs");
    for (const l of dv.json.authored as string[]) expect(l).toMatch(/^(goal|step|question|session|item|pulse|run|attention):/);
  });
});

// =============================================================================================
// AC-8 help and --json
// =============================================================================================

describe("RL-43 AC-8 --json", { timeout: 120_000 }, () => {
  it("RL-43 AC-8 each of the eight commands prints the route's json", async () => {
    const { ann } = await world();
    for (const name of COMMANDS) {
      const r = await cli(ann.dir, [name, "--json"]);
      expect(r.code, `${name}: ${r.err}`).toBe(0);
      const route = await readView(ann, name, { format: "json" });
      expect(route.status, name).toBe(200);
      expect(JSON.parse(r.out), name).toStrictEqual(route.json.json);
    }
  });

  it("RL-43 AC-8 goal ls, goal show, show, next and decider list --json print the hub body", async () => {
    const { k, ann, G2 } = await world();
    const hub = async (path: string) => (await k.w.call(ann.login.token, "GET", path)).json;
    const cases: [string[], Json][] = [
      [["goal", "ls", "--json"], { goals: (await hub("/v1/goals")).goals }],
      [["goal", "show", G2, "--json"], await hub(`/v1/goals/${G2}`)],
      [["show", G2, "--json"], await hub(`/v1/goals/${G2}`)],
      [["decider", "list", "--json"], await hub("/v1/deciders")],
    ];
    for (const [args, want] of cases) {
      const r = await cli(ann.dir, args);
      expect(r.code, `${args.join(" ")}: ${r.err}`).toBe(0);
      expect(JSON.parse(r.out), args.join(" ")).toStrictEqual(want);
      // Without --json the output is text, as before.
      const plain = await cli(ann.dir, args.filter((a) => a !== "--json"));
      expect(plain.code, args.join(" ")).toBe(0);
      expect(() => JSON.parse(plain.out), args.join(" ")).toThrow();
    }
    const next = await cli(ann.dir, ["next", "--json"]);
    expect(next.code, next.err).toBe(0);
    const steps = (JSON.parse(next.out) as Json).steps as Json[];
    expect(steps.map((x) => x.id)).toStrictEqual(((await hub("/v1/steps?ready=1")).steps as Json[]).map((x) => x.id));
  });

  it("RL-43 AC-8 no goals and no ready steps: empty lists", async () => {
    const k = await Ck.start({ clock: NOW });
    stops.push(() => k.stop());
    const g = await cli(k.c.bob.dir, ["goal", "ls", "--json"]);
    expect(g.code, g.err).toBe(0);
    expect(JSON.parse(g.out)).toStrictEqual({ goals: [] });
    const n = await cli(k.c.bob.dir, ["next", "--json"]);
    expect(n.code, n.err).toBe(0);
    expect(JSON.parse(n.out)).toStrictEqual({ steps: [] });
  });
});

// =============================================================================================
// AC-10 --since
// =============================================================================================

describe("RL-43 AC-10 --since", { timeout: 120_000 }, () => {
  it("RL-43 AC-10 a bad --since is exit 2 with no call", async () => {
    const { ann } = await world();
    for (const args of [
      ["runs", "--since", "a".repeat(30)],
      ["changes", "--since", "a".repeat(30)],
      ["runs", "--since", "2026-12-01"],
      ["changes", "--since", "2026-12-01"],
    ]) {
      const before = ann.requests.length;
      const r = await cli(ann.dir, args);
      expect(r.code, args.join(" ")).toBe(2);
      expect(r.err, args.join(" ")).toContain(`usage: mesh ${args[0]}`);
      expect(r.urls, args.join(" ")).toStrictEqual([]);
      expect(ann.requests.length, args.join(" ")).toBe(before);
    }
  });

  it("RL-43 AC-10 --since 2d and an ISO time reach the hub in ms", async () => {
    const { k, ann } = await world();
    const runs = await cli(ann.dir, ["runs", "--since", "2d"]);
    expect(runs.code, runs.err).toBe(0);
    const r = runs.urls.map((u) => new URL(u)).filter((u) => u.pathname === "/v1/runs");
    expect(r).toHaveLength(1);
    expect(r[0]?.searchParams.get("since")).toBe(String(k.w.clock - 2 * DAY));
    const ch = await cli(ann.dir, ["changes", "--since", "2026-12-01T00:00Z"]);
    expect(ch.code, ch.err).toBe(0);
    const c = ch.urls.map((u) => new URL(u)).filter((u) => u.pathname === "/v1/changes");
    expect(c).toHaveLength(1);
    expect(c[0]?.searchParams.get("since")).toBe(String(Date.parse("2026-12-01T00:00Z")));
  });
});

// =============================================================================================
// AC-12 an older daemon
// =============================================================================================

describe("RL-43 AC-12 a daemon older than the command", { timeout: 60_000 }, () => {
  it("RL-43 AC-12 404 with no code: restart the daemon", async () => {
    const stub = await stubDaemon("old");
    stops.push(() => stub.close());
    for (const name of COMMANDS) {
      const r = await cli(stub.dir, [name]);
      expect(r.code, name).toBe(1);
      expect(r.err, name).toContain(OLD_DAEMON);
    }
  });
});

// =============================================================================================
// AC-15 queued local run; offline --json
// =============================================================================================

describe("RL-43 AC-15 mesh runs", { timeout: 120_000 }, () => {
  it("RL-43 AC-15 a queued local run is queued; offline --json has one shape", async () => {
    const q = await queuedRunWorld();
    stops.push(() => q.r.stop());
    const r = await cli(q.ann.dir, ["runs"]);
    expect(r.code, r.err).toBe(0);
    const row = linesOf(r.out, q.step);
    expect(row).toHaveLength(1);
    expect(row[0]).toContain(" queued ");
    expect(row[0]).not.toContain("running");
    const localRuns = (await local(q.ann, "/local/runs")).runs as Json[];
    await q.r.w.goOffline(q.ann);
    const j = await cli(q.ann.dir, ["runs", "--json"]);
    expect(j.code, j.err).toBe(0);
    expect(JSON.parse(j.out)).toStrictEqual({ hub: null, local: localRuns });
  });
});
