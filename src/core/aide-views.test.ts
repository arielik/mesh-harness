// RL-43 unit tests of src/core/aide-views.ts (docs/specs/RL-43.md REQ-SR-1 to REQ-SR-6, Terms): the
// VIEWS table, clean, jsonSafe, parseSince, secondsText, repoIs and readyRepoIs; the renderers (one
// text snapshot per view, the empty lines, the more line) and the stuck and audit joins over fixed
// bodies.
// The module is loaded at run time, so the rest of the suite runs while it does not exist yet.

import { describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a new module, read loosely
type Mod = any;
const load = async (): Promise<Mod> => import(/* @vite-ignore */ new URL("./aide-views.ts", import.meta.url).href);

const VIEW_NAMES = [
  "attention",
  "questions",
  "stuck",
  "sessions",
  "fleet",
  "ready",
  "goal",
  "goals",
  "offers",
  "audit",
  "findings",
  "pulses",
  "pulse",
  "health",
  "runs",
  "debriefs",
  "changes",
  "agents",
  "deciders",
  "suggest",
  "status",
  "drafts",
  "coordinators",
  "threads",
];
const NO_COMMAND = ["suggest", "drafts", "coordinators", "threads"];
const FIELDS = ["name", "summary", "phrases", "args", "source", "command", "authored"];
const NOW = Date.UTC(2026, 11, 16, 12);

describe("RL-43 REQ-SR-1 the VIEWS table", () => {
  it("RL-43 AC-1 one entry per view, with the fields of REQ-SR-1 only", async () => {
    const { VIEWS } = await load();
    const list: Mod[] = Array.isArray(VIEWS) ? VIEWS : Object.values(VIEWS);
    expect(list.map((v) => v.name).sort()).toStrictEqual([...VIEW_NAMES].sort());
    for (const v of list) {
      for (const f of Object.keys(v)) expect(FIELDS, `${v.name}.${f}`).toContain(f);
      expect(typeof v.summary, v.name).toBe("string");
      expect(v.summary, v.name).not.toContain("\n");
      expect(v.phrases.length, v.name).toBeGreaterThan(0);
      expect(v.args, v.name).toContain("limit");
      for (const a of v.args) expect(["id", "repo", "team", "since", "limit", "snoozed"], `${v.name} arg ${a}`).toContain(a);
      expect(typeof v.source, v.name).toBe("string");
      expect(typeof v.authored, v.name).toBe("boolean");
      if (NO_COMMAND.includes(v.name)) expect(v.command, v.name).toBeUndefined();
      else expect(typeof v.command, v.name).toBe("string");
    }
    const att = list.find((v) => v.name === "attention");
    expect(att.phrases).toContain("what is on me");
    expect(att.args).toContain("team");
    expect(list.find((v) => v.name === "audit").command).toBe("mesh audit");
    expect(list.find((v) => v.name === "ready").args).toStrictEqual(expect.arrayContaining(["id", "repo", "limit"]));
  });
});

describe("RL-43 AC-7 clean", () => {
  it("RL-43 AC-7 removes escape sequences and control characters", async () => {
    const { clean } = await load();
    expect(clean("\x1b[31mred\x1b[0m")).toBe("red");
    expect(clean("a\x1b]0;title\x07b")).toBe("ab");
    expect(clean("a\x1b]0;title\x1b\\b")).toBe("ab");
    expect(clean("a\x00b\x7fc\x9bd")).toBe("abcd");
    expect(clean("x\x1b]0;owned\x07\x1b[2J")).toBe("x");
    expect(clean("a\tb\nc\u2028d\u2029e")).toBe("a b c d e");
    expect(clean("a\u200bb\u202ec\u2066d\ufeffe")).toBe("abcde");
    expect(clean("G12.audit")).toBe("G12.audit");
  });

  it("RL-43 AC-7 cuts to 200 code points ending with …", async () => {
    const { clean } = await load();
    const long = clean("a".repeat(300));
    expect([...long]).toHaveLength(200);
    expect(long).toBe(`${"a".repeat(199)}…`);
    expect(clean("a".repeat(200))).toBe("a".repeat(200));
    const emoji = clean("😀".repeat(300));
    expect([...emoji]).toHaveLength(200);
    expect(emoji).toBe(`${"😀".repeat(199)}…`);
    // No lone surrogate.
    expect(emoji).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
  });
});

describe("RL-43 AC-7 jsonSafe", () => {
  it("RL-43 AC-7 escapes C1, DEL and the bidi set; the JSON value is the same", async () => {
    const { jsonSafe } = await load();
    const value = { text: "q \x7f x \x9b2J y \u202e z \u200b \u2028 \u2066 \ufeff", n: 1 };
    const out = jsonSafe(JSON.stringify(value, null, 2));
    for (const ch of ["\x7f", "\x9b", "\u202e", "\u200b", "\u2028", "\u2066", "\ufeff"]) expect(out.includes(ch), JSON.stringify(ch)).toBe(false);
    for (const esc of ["\\u007f", "\\u009b", "\\u202e", "\\u200b", "\\u2028", "\\u2066", "\\ufeff"]) expect(out.toLowerCase()).toContain(esc);
    expect(JSON.parse(out)).toStrictEqual(value);
    expect(jsonSafe('{"a": "plain"}')).toBe('{"a": "plain"}');
  });
});

describe("RL-43 REQ-SR-2 parseSince and secondsText", () => {
  it("RL-43 AC-10 AC-16 parseSince takes a duration or the hub's ISO form only", async () => {
    const { parseSince } = await load();
    expect(parseSince("30m", NOW)).toBe(NOW - 30 * 60_000);
    expect(parseSince("4h", NOW)).toBe(NOW - 4 * 3_600_000);
    expect(parseSince("2d", NOW)).toBe(NOW - 2 * 86_400_000);
    expect(parseSince("999999d", NOW)).toBe(0);
    expect(parseSince("2026-12-01T00:00Z", NOW)).toBe(Date.parse("2026-12-01T00:00Z"));
    expect(parseSince("2026-12-01T00:00:00.123+02:00", NOW)).toBe(Date.parse("2026-12-01T00:00:00.123+02:00"));
    for (const bad of ["2026-12-01", "yesterday", "0m", "1w", "a".repeat(30), "", "2026-12-01T00:00", "2026-13-01T00:00Z"]) expect(parseSince(bad, NOW), bad).toBeUndefined();
  });

  it("RL-43 AC-5 secondsText: whole seconds, rounded up, at least 1", async () => {
    const { secondsText } = await load();
    expect(secondsText(20_000)).toBe("20");
    expect(secondsText(30_000)).toBe("30");
    expect(secondsText(300)).toBe("1");
    expect(secondsText(200)).toBe("1");
    expect(secondsText(1_001)).toBe("2");
    expect(secondsText(0)).toBe("1");
  });
});

describe("RL-43 Terms repoIs and readyRepoIs", () => {
  it("RL-43 AC-13 repoIs is the rule of GET /v1/steps?repo=R", async () => {
    const { repoIs } = await load();
    expect(repoIs(undefined, "svc")).toBe(true);
    expect(repoIs("", "svc")).toBe(true);
    expect(repoIs("svc", "svc")).toBe(true);
    expect(repoIs("github.com/o/mesh-harness", "mesh-harness")).toBe(true);
    expect(repoIs("mesh-harness", "github.com/o/mesh-harness")).toBe(true);
    expect(repoIs("github.com/o/other", "mesh-harness")).toBe(false);
  });

  it("RL-43 AC-16 readyRepoIs is the one-way rule of mesh next --repo", async () => {
    const { readyRepoIs } = await load();
    expect(readyRepoIs(undefined, "svc")).toBe(true);
    expect(readyRepoIs("", "svc")).toBe(true);
    expect(readyRepoIs("github.com/o/mesh-harness", "mesh-harness")).toBe(true);
    expect(readyRepoIs("mesh-harness", "github.com/o/mesh-harness")).toBe(false);
    expect(readyRepoIs("github.com/o/other", "mesh-harness")).toBe(false);
  });
});

// ---- the renderers (review r1 M1): one text snapshot per view over a fixed body ----

const M = 60_000;
const H = 3_600_000;
const CTX = { now: NOW, limit: 20 };

const STUCK_BODY = {
  sessions: [{ sid: "1234567890abcdef", forMs: 40 * M, step: "G1.ui", repo: "svc", user: "ann", needs: "permission", since: NOW - 40 * M }],
  steps: [
    { step: "G1.db", repo: "svc", turns: 12, holder: "bob", claimedAt: NOW - 3 * H },
    { step: "G3.x", repo: "github.com/o/other", turns: 2, holder: "bob", claimedAt: NOW - H },
  ],
};
const STUCK_ATTENTION = {
  attention: [
    { kind: "parked", step: "G1.cli", text: "needs a key", at: NOW - 2 * H },
    { kind: "failed", step: "G1.db", text: "test red", at: NOW - H },
    { kind: "paused", step: "G4.p", at: NOW - 4 * H },
    { kind: "approval", goal: "G1", step: "G1.gate", at: NOW - 30 * M },
    { kind: "approval", goal: "G1", at: NOW - 30 * M },
    { kind: "question", question: 3, at: NOW },
  ],
};
const AUDIT = {
  pulse: "P1",
  title: "nightly",
  slot: "2026-12-16",
  firedAt: NOW - 10 * H,
  goal: "G5",
  goalState: "done",
  items: { raised: 5, open: 1, confirmed: 1, accepted: 2, dismissed: 1, deferred: 0, resolved: 0 },
  dispositions: {},
  delta: { slot: "2026-12-15", goal: "G4", raised: 2, new: 1, regression: 0 },
};

/** [view, body, extra ctx, text, authored]. */
const SNAPSHOTS: [string, unknown, Record<string, unknown>, string, string[]][] = [
  [
    "attention",
    {
      attention: [
        { kind: "question", question: 7, text: "which port?", at: NOW - 5 * M },
        { kind: "approval", goal: "G1", step: "G1.api", text: "gate api", at: NOW - 2 * H },
        { kind: "needs_you", sid: "abcdef0123456789", text: "permission", at: NOW - M },
      ],
    },
    {},
    ["approval (1)", "  G1.api  2h  gate api", "question (1)", "  #7  5m  which port?", "needs_you (1)", "  abcdef01  1m  permission"].join("\n"),
    ["goal:G1", "step:G1.api", "question:7", "session:abcdef01"],
  ],
  [
    "attention",
    {
      items: [
        { kind: "plan", goal: "G2", who: "ann", at: NOW - H, text: "plan to approve" },
        { kind: "slot-missed", pulse: "P1", at: NOW - 3 * H, text: "nightly missed" },
      ],
    },
    { team: true },
    ["plan G2 ann 1h plan to approve", "slot-missed - - 3h nightly missed"].join("\n"),
    ["goal:G2", "pulse:P1"],
  ],
  ["questions", { questions: [{ id: 7, at: NOW - 5 * M, fromUser: "bob", step: "G1.api", text: "which port?" }] }, {}, "#7 5m @bob G1.api which port?", ["question:7"]],
  [
    "stuck",
    { stuck: STUCK_BODY, waiting: STUCK_ATTENTION.attention.filter((i) => i.step !== undefined && i.step !== "G1.db") },
    {},
    [
      "12345678 40m G1.ui svc waits on @ann: permission",
      "G3.x 1h github.com/o/other 2 turns, no commit since 1h @bob",
      "G1.db 3h svc 12 turns, no commit since 3h @bob",
      "G1.gate 30m waits for your gate decision",
      "G1.cli 2h parked: needs a key",
      "G4.p 4h paused: holder went away",
    ].join("\n"),
    ["session:12345678", "step:G1.cli"],
  ],
  [
    "sessions",
    { sessions: [{ sid: "abcdef0123456789", lastEventAt: NOW - 2 * M, state: "working", repo: { id: "github.com/o/svc", name: "svc" }, step: "G1.api", name: "api-dev" }] },
    {},
    "abcdef01 2m working svc G1.api api-dev",
    ["session:abcdef01"],
  ],
  [
    "fleet",
    {
      machines: [
        { id: "m1", lastSeen: NOW - M, online: true, hostname: "box1" },
        { id: "m2", lastSeen: NOW - 2 * H, online: false, nickname: "lab" },
      ],
    },
    {},
    "m1 1m online box1\nm2 2h offline lab",
    [],
  ],
  ["ready", { steps: [{ id: "G1.api", updatedAt: NOW - H, state: "ready", kind: "code", repo: "svc", title: "the api" }] }, {}, "G1.api 1h ready code svc the api", ["step:G1.api"]],
  [
    "goal",
    {
      goal: {
        goal: { id: "G1", updatedAt: NOW - H, state: "active", ownerId: "ann", title: "status reads" },
        steps: [{ id: "G1.api", updatedAt: NOW - H, state: "claimed", kind: "code", repo: "svc", holderUser: "bob", title: "the api" }],
      },
      timeline: [],
    },
    { id: "G1" },
    "G1 1h active @ann status reads\nG1.api 1h claimed code svc @bob the api",
    ["goal:G1", "step:G1.api"],
  ],
  ["goals", { goals: [{ id: "G1", updatedAt: NOW - H, state: "active", ownerId: "ann", title: "status reads" }] }, {}, "G1 1h active @ann status reads", ["goal:G1"]],
  ["offers", { offers: [{ step: "G1.ui", at: NOW - 10 * M, to: "you", by: "ann", repo: "svc", title: "the ui" }] }, {}, "G1.ui 10m you by @ann svc the ui", ["step:G1.ui"]],
  [
    "audit",
    { audit: AUDIT },
    {},
    [
      'P1 "nightly" slot 2026-12-16 fired 10h ago · goal G5 done',
      "items: raised 5 · open 1 · confirmed 1 · accepted 2 · dismissed 1 · deferred 0 · resolved 0",
      "delta to 2026-12-15 (G4): raised +2, new +1, regression 0",
    ].join("\n"),
    ["pulse:P1"],
  ],
  [
    "findings",
    { rows: [{ preset: "sec", repo: "svc", lastRaisedAt: NOW - H, lineages: 3, open: { S1: 0, S2: 1, S3: 2, S4: 0 }, accepted: { S1: 0, S2: 0, S3: 1, S4: 0 } }] },
    {},
    "sec svc 1h lineages 3 · open S1 0 S2 1 S3 2 S4 0 · accepted S1 0 S2 0 S3 1 S4 0",
    [],
  ],
  ["findings", { items: [{ fp: "fp1", last: { at: NOW - H }, state: "open", severity: "S2", rule: "r1", title: "a finding" }] }, { id: "L1" }, "fp1 1h open S2 r1 a finding", ["item:fp1"]],
  ["pulses", { pulses: [{ id: "P1", updatedAt: NOW - H, enabled: true, schedule: "0 2 * * *", owner: "ann", title: "nightly" }] }, {}, "P1 1h on 0 2 * * * @ann nightly", ["pulse:P1"]],
  [
    "pulse",
    { pulse: { id: "P1", enabled: false, owner: "ann", title: "nightly" }, schedule: "0 2 * * *", slots: [{ slot: "2026-12-16", at: NOW - 10 * H, state: "fired", goal: "G5" }] },
    { id: "P1" },
    "P1 paused 0 2 * * * @ann nightly\n2026-12-16 10h fired G5",
    ["pulse:P1"],
  ],
  [
    "health",
    { pulses: [{ pulse: "P1", enabled: true, schedule: "0 2 * * *", lastSlot: { state: "fired", at: NOW - 10 * H }, runs: { count: 4 }, accepted: 2 }] },
    {},
    "P1 on 0 2 * * * · last fired 10h · runs 4 · accepted 2",
    [],
  ],
  [
    "runs",
    {
      hub: { runs: [{ step: "G1.api", round: 2, outcome: "done", finishedAt: NOW - H, repo: "svc", telemetry: { turns: 30 } }] },
      local: [{ step: "G1.ui", state: "running", startedAt: NOW - 5 * M, repo: "svc" }],
    },
    {},
    "G1.ui running 5m svc\nG1.api r2 done 1h svc 30t",
    [],
  ],
  ["debriefs", { debriefs: [{ step: "G1.api", state: "open", items: 3, read: false, repo: "svc", title: "api debrief" }] }, {}, "G1.api open 3 items unread svc api debrief", ["step:G1.api"]],
  ["changes", { changes: [{ kind: "skill", key: "mesh", hash: "0123456789abcdef", firstSeen: NOW - H, source: "repo", goal: "G1" }] }, {}, "skill mesh 0123456789ab 1h repo G1", []],
  ["agents", { agents: [{ name: "dev", versions: [1, 2], pinned: true, behind: true }] }, {}, "dev 2 versions pinned behind", []],
  [
    "deciders",
    { suspensions: [{ key: "k1", hash: "0123456789abcdef", by: { kind: "person", user: "ann" }, at: NOW }], rule: { share: 0.5, windowDays: 30, minDecisions: 10 } },
    {},
    "k1 0123456789ab person ann 2026-12-16\nrule: share 0.5 over 30 days, at least 10 decisions",
    [],
  ],
  [
    "suggest",
    { suggestions: [{ machine: "m1", lastSeen: NOW - M, online: true, user: "bob", name: "dev", idle: 2, auto: true, reason: "idle" }] },
    { id: "G1.api" },
    "m1 1m online @bob dev idle 2 auto idle",
    [],
  ],
  ["status", { hub: "https://hub", mode: "online", user: "ann", outbox: 0, queued: 2, version: "0.1.63" }, {}, "hub https://hub · mode online · user ann · outbox 0 · queued 2 · version 0.1.63", []],
  ["drafts", {}, {}, "drafts: not available on this hub", []],
  ["coordinators", {}, {}, "coordinators: not available on this hub", []],
  ["threads", {}, {}, "threads: not available on this hub", []],
];

describe("RL-43 REQ-SR-3 the renderers", () => {
  it("RL-43 REQ-SR-3 one text snapshot per view: ids first, then the age, then the rest", async () => {
    const { renderView } = await load();
    for (const [view, body, ctx, text, authored] of SNAPSHOTS) {
      const r = renderView(view, body, { ...CTX, ...ctx });
      expect(r.text, view).toBe(text);
      expect(r.authored, view).toStrictEqual(authored);
    }
    // Every view has a snapshot.
    expect([...new Set(SNAPSHOTS.map((s) => s[0]))].sort()).toStrictEqual([...VIEW_NAMES].sort());
  });

  it("RL-43 REQ-SR-3 the empty line of each view", async () => {
    const { renderView } = await load();
    const own: Record<string, string> = {
      attention: "Nothing needs you.",
      stuck: "Nothing is stuck.",
      questions: "No open questions.",
      runs: "No runs.",
      debriefs: "No debriefs.",
      changes: "No changes.",
      audit: "no fired slot",
    };
    for (const view of ["attention", "stuck", "questions", "runs", "debriefs", "changes", "sessions", "fleet", "ready", "goals", "offers", "findings", "pulses", "health", "agents", "suggest"]) {
      expect(renderView(view, {}, CTX).text, view).toBe(own[view] ?? "Nothing to show.");
    }
    expect(renderView("attention", { items: [] }, { ...CTX, team: true }).text).toBe("Nothing needs you.");
    expect(renderView("stuck", { stuck: { sessions: [], steps: [] }, waiting: [] }, CTX).text).toBe("Nothing is stuck.");
    expect(renderView("runs", { hub: null, local: [] }, CTX, true).text).toBe("the hub is offline: runs of this machine only\nNo runs.");
    expect(renderView("audit", { audit: null }, CTX)).toStrictEqual({ text: "no fired slot", authored: [] });
  });

  it("RL-43 AC-11 the more line: N more with the read's arguments, N+ for a cut hub page", async () => {
    const { renderView } = await load();
    const q = (n: number) => ({ id: n, at: NOW - n * M, fromUser: "bob", step: "G1.a", text: `q${n}` });
    const three = { questions: [q(1), q(2), q(3)] };
    expect(renderView("questions", three, { ...CTX, limit: 2 }).text).toBe("#1 1m @bob G1.a q1\n#2 2m @bob G1.a q2\n… 1 more: mesh questions --json");
    // The labels are those of the rows shown.
    expect(renderView("questions", three, { ...CTX, limit: 2 }).authored).toStrictEqual(["question:1", "question:2"]);
    // A `next` cursor or `truncated: true` makes N+, also when every row of the page is shown.
    expect(renderView("questions", { ...three, next: "c1" }, CTX).text.split("\n").at(-1)).toBe("… 0+ more: mesh questions --json");
    expect(renderView("questions", { ...three, next: "c1" }, { ...CTX, limit: 1 }).text.split("\n").at(-1)).toBe("… 2+ more: mesh questions --json");
    expect(renderView("questions", { ...three, next: "" }, CTX).text).not.toContain("more");
    const c = (n: number) => ({ kind: "skill", key: `k${n}`, hash: "ab", firstSeen: NOW - n * M, source: "repo" });
    expect(renderView("changes", { changes: [c(1), c(2)], truncated: true }, { ...CTX, limit: 1, since: "2d" }).text.split("\n").at(-1)).toBe("… 1+ more: mesh changes --since 2d --json");
    const run = (n: number) => ({ step: `G1.s${n}`, round: 1, outcome: "done", finishedAt: NOW - n * M, repo: "svc" });
    expect(renderView("runs", { hub: { runs: [run(1)], next: "c" }, local: [] }, { ...CTX, since: "4h" }).text.split("\n").at(-1)).toBe("… 0+ more: mesh runs --since 4h --json");
    // The more command per view, with the read's arguments.
    const step = (n: number) => ({ id: `G1.s${n}`, updatedAt: NOW - n * M, state: "ready", kind: "code", repo: "svc", title: `s${n}` });
    const more = (view: string, body: unknown, ctx: Record<string, unknown>) => renderView(view, body, { ...CTX, limit: 1, ...ctx }).text.split("\n").at(-1);
    expect(more("ready", { steps: [step(1), step(2)] }, { id: "G1", repo: "svc" })).toBe("… 1 more: mesh next --goal G1 --repo svc --json");
    expect(more("goal", { goal: { goal: { id: "G1" }, steps: [step(1), step(2)] } }, { id: "G1" })).toBe("… 1 more: mesh show G1 --json");
    expect(more("stuck", { stuck: STUCK_BODY, waiting: [] }, { repo: "svc" })).toBe("… 2 more: mesh stuck --repo svc --json");
    expect(more("attention", { items: [{ kind: "plan", goal: "G1" }, { kind: "plan", goal: "G2" }] }, { team: true })).toBe("… 1 more: mesh needs-you --team --json");
    const fi = (n: number) => ({ fp: `fp${n}`, state: "open" });
    expect(more("findings", { items: [fi(1), fi(2)] }, { id: "L1" })).toBe("… 1 more: mesh items L1 --json");
    expect(more("findings", { rows: [{ preset: "a" }, { preset: "b" }] }, {})).toBe("… 1 more");
    expect(more("suggest", { suggestions: [{ machine: "m1" }, { machine: "m2" }] }, { id: "G1.a" })).toBe("… 1 more");
    expect(more("agents", { agents: [{ name: "a" }, { name: "b" }] }, { id: "dev" })).toBe("… 1 more: mesh agents --name dev --json");
    expect(more("pulse", { pulse: { id: "P1" }, slots: [{ slot: "a" }, { slot: "b" }] }, { id: "P1" })).toBe("… 1 more: mesh pulse show P1 --json");
    expect(more("fleet", { machines: [{ id: "m1" }, { id: "m2" }] }, {})).toBe("… 1 more: mesh fleet --json");
  });
});

describe("RL-43 REQ-SR-4 REQ-SR-5 the joins over fixed bodies", () => {
  it("RL-43 AC-4 stuckJoin keeps parked, paused, failed and gates; a step of both parts is in the stuck part only", async () => {
    const { stuckJoin } = await load();
    const all = stuckJoin(STUCK_BODY, STUCK_ATTENTION);
    expect(all.stuck).toStrictEqual(STUCK_BODY);
    expect(all.waiting.map((i: Mod) => i.step)).toStrictEqual(["G1.cli", "G4.p", "G1.gate"]);
    // With repo: the stuck rows by repoIs, the attention rows by the steps of GET /v1/steps?repo=R.
    const svc = stuckJoin(STUCK_BODY, STUCK_ATTENTION, "svc", { steps: [{ id: "G1.cli" }, { id: "G1.db" }, { id: "G1.gate" }] });
    expect(svc.stuck.steps.map((s: Mod) => s.step)).toStrictEqual(["G1.db"]);
    expect(svc.stuck.sessions.map((s: Mod) => s.step)).toStrictEqual(["G1.ui"]);
    expect(svc.waiting.map((i: Mod) => i.step)).toStrictEqual(["G1.cli", "G1.gate"]);
    const other = stuckJoin(STUCK_BODY, STUCK_ATTENTION, "other", { steps: [] });
    expect(other.stuck.steps.map((s: Mod) => s.step)).toStrictEqual(["G3.x"]);
    expect(other.stuck.sessions).toStrictEqual([]);
    expect(other.waiting).toStrictEqual([]);
  });

  it("RL-43 AC-3 auditJoin picks the fired card with the newest firedAt; none gives null", async () => {
    const { auditJoin, firedCard, isReviewPulse, pulseInRepo } = await load();
    expect(auditJoin([])).toBeNull();
    expect(auditJoin([{ pulse: "P1", title: "a", card: undefined }])).toBeNull();
    const card = (slot: string, firedAt: number) => ({ slot, firedAt, state: "fired", goal: `G-${slot}`, goalState: "done", items: AUDIT.items, dispositions: {}, delta: AUDIT.delta });
    const a = auditJoin([
      { pulse: "P1", title: "one", card: card("s1", NOW - 3 * H) },
      { pulse: "P2", title: "two", card: card("s2", NOW - H) },
      { pulse: "P3", title: "three", card: undefined },
    ]);
    expect(a).toStrictEqual({ pulse: "P2", title: "two", slot: "s2", firedAt: NOW - H, goal: "G-s2", goalState: "done", items: AUDIT.items, dispositions: {}, delta: AUDIT.delta });
    // No goal, items or delta on the card: the audit has none.
    expect(auditJoin([{ pulse: "P1", title: "one", card: { slot: "s1", firedAt: NOW, state: "fired" } }])).toStrictEqual({ pulse: "P1", title: "one", slot: "s1", firedAt: NOW, dispositions: undefined });
    expect(firedCard({ cards: [{ state: "skipped" }, { state: "fired", slot: "x" }, { state: "fired", slot: "y" }] })).toStrictEqual({ state: "fired", slot: "x" });
    expect(firedCard({ cards: [{ state: "missed" }] })).toBeUndefined();
    const detail = { steps: [{ kind: "implement", repo: "github.com/o/svc" }, { kind: "review", repo: "" }] };
    expect(isReviewPulse(detail)).toBe(true);
    expect(isReviewPulse({ steps: [{ kind: "implement" }] })).toBe(false);
    expect(pulseInRepo(detail, "svc")).toBe(true);
    expect(pulseInRepo(detail, "other")).toBe(false);
    // A step with no repo does not put the pulse in every repo.
    expect(pulseInRepo({ steps: [{ kind: "review" }] }, "svc")).toBe(false);
  });
});
