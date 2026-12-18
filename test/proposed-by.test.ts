// RL-46 AC-14 and the hub part of AC-5: the hub mark `x-mesh-proposed-by` (REQ-PR-12). A request
// with the header gives `proposedBy` on each event of the REQ-PR-12 table, and the `offer` and
// `run_stop` machine messages end with ` (proposed by your aide)`. Without the header, or with a value
// that does not match `^aide/[A-Za-z0-9._:-]{1,128}$`, nothing changes and nothing is refused.
// `/healthz` lists `proposed-by`. Written from docs/specs/RL-46.md only, blind to the implementation.
// The World cast (bare machines) is the one of RL-26 (test/helpers/stop-kit.ts).

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { load } from "./helpers/aide-kit.ts";
import { body as pulseBody, T0, type Json } from "./helpers/pulse-kit.ts";
import { cast, goal, idle, messagesOf, runOn, type Cast } from "./helpers/stop-kit.ts";

const HEADER = "x-mesh-proposed-by";
const MARK = "aide/s1";
const SUFFIX = " (proposed by your aide)";

let c: Cast | undefined;
afterEach(async () => {
  await c?.k.stop();
  c = undefined;
});

/** A request of ann (her own token), with the mark header when `mark` is given. */
const ann = (k: Cast, method: "GET" | "POST", path: string, b?: unknown, mark?: string) => k.k.w.call(k.k.tok.ann as string, method, path, b, mark === undefined ? {} : { [HEADER]: mark });

/** The events of these types written after `seq`. */
async function since(k: Cast, seq: number, types: string[]): Promise<Json[]> {
  return (await k.k.r.allEvents()).filter((e) => e.seq > seq && types.includes(e.type));
}
async function lastSeq(k: Cast): Promise<number> {
  const all = await k.k.r.allEvents();
  return all.length ? (all[all.length - 1] as Json).seq : 0;
}

/**
 * Every route of the REQ-PR-12 table, sent once with `mark` (undefined: no header). Returns the
 * events of the table that each request wrote, and the machine messages of the assign and the stop.
 */
async function everyRoute(k: Cast, mark: string | undefined): Promise<{ route: string; events: Json[] }[]> {
  const out: { route: string; events: Json[] }[] = [];
  const run = async (route: string, types: string[], f: () => Promise<{ status: number; json: Json }>, ok = [200, 201]) => {
    const s = await lastSeq(k);
    const r = await f();
    expect(ok, `${route}: ${JSON.stringify(r.json)}`).toContain(r.status);
    out.push({ route, events: await since(k, s, types) });
  };
  // A step assign and its withdraw.
  const G = await goal(k, [{ id: "a" }, { id: "b" }]);
  await run("step assign", ["step.offered"], () => ann(k, "POST", `/v1/steps/${G}.a/assign`, { to: k.bob.machine }, mark));
  await run("step withdraw", ["step.offer_withdrawn"], () => ann(k, "POST", `/v1/steps/${G}.a/withdraw`, {}, mark));
  // A goal assign and its withdraw.
  const G2 = await goal(k, [{ id: "a" }, { id: "b" }]);
  await run("goal assign", ["step.offered"], () => ann(k, "POST", `/v1/goals/${G2}/assign`, { to: k.bob.machine }, mark));
  await run("goal withdraw", ["step.offer_withdrawn"], () => ann(k, "POST", `/v1/goals/${G2}/withdraw`, {}, mark));
  // A claim (the `next` executor's write).
  const G3 = await goal(k, [{ id: "a" }]);
  await run("claim", ["step.claimed"], () => ann(k, "POST", `/v1/steps/${G3}.a/claim`, {}, mark));
  // A stop of a headless run.
  const G4 = await goal(k, [{ id: "a", mode: "headless" }]);
  await runOn(k, `${G4}.a`);
  await run("stop-run", ["run.stop_requested", "step.parked"], () => ann(k, "POST", `/v1/steps/${G4}.a/stop-run`, { reason: "wrong base" }, mark));
  // A pulse: pause, resume, fire.
  const p = await ann(k, "POST", "/v1/pulses", pulseBody({ when: { every: "1d", at: T0 } }));
  expect(p.status, JSON.stringify(p.json)).toBe(201);
  const id = p.json.id as string;
  await run("pulse pause", ["pulse.paused"], () => ann(k, "POST", `/v1/pulses/${id}/pause`, {}, mark));
  await run("pulse resume", ["pulse.resumed"], () => ann(k, "POST", `/v1/pulses/${id}/resume`, {}, mark));
  await run("pulse fire", ["pulse.fired"], () => ann(k, "POST", `/v1/pulses/${id}/fire`, {}, mark));
  // A message to a session of another machine of ann.
  k.ann.facts.sessions = [idle(k, "s-ann-1")];
  await k.k.sync(k.ann);
  await run("message", ["message.sent"], () => ann(k, "POST", "/v1/messages", { to: `${k.ann.machine}/s-ann-1`, text: "MESH: from your aide, confirmed by you at 09:00\n> hello" }, mark));
  return out;
}

describe("RL-46 AC-14 the hub mark", { timeout: 60_000 }, () => {
  it("test_AC14_proposedByOf_and_the_header_name", async () => {
    const hub = await load("src/protocol/hub.ts");
    expect(hub.PROPOSED_BY_HEADER).toBe(HEADER);
    const of = hub.proposedByOf as (v: string | undefined) => string | undefined;
    expect(typeof of, "proposedByOf").toBe("function");
    for (const v of ["aide/s1", "aide/A.b_c:d-9", `aide/${"x".repeat(128)}`]) expect(of(v), v).toBe(v);
    for (const v of [undefined, "", "aide/", "bob/s1", "aide/a b", `aide/${"x".repeat(129)}`, "x".repeat(200), "aide/s1\n", "AIDE/s1", "aide/s/1"]) expect(of(v), String(v)).toBeUndefined();
    expect(hub.HUB_FEATURES).toContain("proposed-by");
    const f = [...(hub.HUB_FEATURES as string[])];
    expect(f.indexOf("proposed-by")).toBe(f.indexOf("profile-fit") + 1);
  });

  it("test_AC14_each_event_of_the_table_carries_proposedBy", async () => {
    c = await cast();
    const got = await everyRoute(c, MARK);
    for (const r of got) {
      expect(r.events.length, `${r.route}: events`).toBeGreaterThan(0);
      for (const e of r.events) expect(e.payload?.proposedBy, `${r.route} ${e.type}`).toBe(MARK);
    }
    // No other event of the run carries the mark.
    const marked = (await c.k.r.allEvents()).filter((e) => e.payload?.proposedBy !== undefined).map((e) => e.type as string);
    expect([...new Set(marked)].sort()).toEqual(["message.sent", "pulse.fired", "pulse.paused", "pulse.resumed", "run.stop_requested", "step.claimed", "step.offer_withdrawn", "step.offered", "step.parked"]);
  });

  it("test_AC14_the_suffix_on_the_offer_and_run_stop_messages_and_proposedBy_in_their_data", async () => {
    c = await cast();
    await everyRoute(c, MARK);
    const msgs = await messagesOf(c, c.bob);
    const stops = msgs.filter((m: Json) => m.kind === "run_stop");
    // The offer of the stopped run's step is made by `runOn` without the mark: it has no suffix.
    const runStep = stops[0]?.data?.step as string;
    const offers = msgs.filter((m: Json) => m.kind === "offer" && m.data?.step !== runStep);
    const unmarked = msgs.filter((m: Json) => m.kind === "offer" && m.data?.step === runStep);
    expect(offers.length).toBeGreaterThan(0);
    expect(unmarked).toHaveLength(1);
    for (const m of unmarked) {
      expect((m.text as string).endsWith(SUFFIX), m.text).toBe(false);
      expect(m.data ?? {}, m.kind).not.toHaveProperty("proposedBy");
    }
    expect(stops).toHaveLength(1);
    for (const m of [...offers, ...stops]) {
      expect((m.text as string).endsWith(SUFFIX), m.text).toBe(true);
      expect(m.data?.proposedBy, m.kind).toBe(MARK);
    }
    // The text of POST /v1/messages is not changed; its data holds the mark.
    const said = (await messagesOf(c, c.ann)).filter((m: Json) => m.toSid === "s-ann-1");
    expect(said).toHaveLength(1);
    expect(said[0].text).toBe("MESH: from your aide, confirmed by you at 09:00\n> hello");
    expect(said[0].data?.proposedBy).toBe(MARK);
  });

  it("test_AC14_the_suffix_comes_after_the_via_part", async () => {
    c = await cast();
    const G = await goal(c, [{ id: "a" }]);
    // The svc service acts for ann (the `via` part), with the mark.
    const r = await c.k.w.call(c.svc, "POST", `/v1/steps/${G}.a/assign`, { to: c.ann.machine }, { "x-mesh-on-behalf-of": "ann", [HEADER]: MARK });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const m = (await messagesOf(c, c.ann)).find((x: Json) => x.kind === "offer" && x.data?.step === `${G}.a`);
    expect(m, "offer message").toBeDefined();
    expect(m.text).toMatch(/\(via [^)]*\) \(proposed by your aide\)$/);
  });

  it("test_AC14_no_header_or_a_bad_value_gives_no_mark_and_is_not_refused", async () => {
    for (const mark of [undefined, "aide/", "bob/s1", "aide/a b", "x".repeat(200)]) {
      c = await cast();
      const got = await everyRoute(c, mark);
      for (const r of got) for (const e of r.events) expect(e.payload, `${String(mark)} ${r.route} ${e.type}`).not.toHaveProperty("proposedBy");
      for (const m of [...(await messagesOf(c, c.bob)), ...(await messagesOf(c, c.ann))]) {
        expect((m.text as string).endsWith(SUFFIX), m.text).toBe(false);
        expect(m.data ?? {}, m.kind).not.toHaveProperty("proposedBy");
      }
      await c.k.stop();
      c = undefined;
    }
  });

  it("test_AC14_take_and_a_stick_only_goal_withdraw_write_no_event", async () => {
    c = await cast();
    // take: ann's own step, held by ann's session that is not live (REQ-PR-12 "No event, so no mark").
    const G = await goal(c, [{ id: "a" }]);
    expect((await c.k.w.call(c.ann.token, "POST", `/v1/steps/${G}.a/claim`, { sid: "s-gone" })).status).toBe(200);
    const s = await lastSeq(c);
    const tk = await ann(c, "POST", `/v1/steps/${G}.a/take`, {}, MARK);
    expect(tk.status, JSON.stringify(tk.json)).toBe(200);
    expect((await c.k.r.allEvents()).filter((e) => e.seq > s && e.type === "step.taken_over")).toEqual([]);
    // A goal withdraw that clears only a stick.
    const G2 = await goal(c, [{ id: "a" }]);
    const st = await ann(c, "POST", `/v1/goals/${G2}/assign`, { to: c.bob.machine, stick: true });
    expect(st.status, JSON.stringify(st.json)).toBe(200);
    // Bob's machine accepts the offer, so only the stick is left to withdraw. The goal of an offer
    // message is in its `data`.
    const toAccept = (await messagesOf(c, c.bob)).filter((x: Json) => x.kind === "offer" && x.data?.goal === G2);
    expect(toAccept).toHaveLength(1);
    for (const m of toAccept) expect((await c.k.w.call(c.bob.token, "POST", `/v1/steps/${m.data.step}/accept`, {})).status).toBe(200);
    const s2 = await lastSeq(c);
    const wd = await ann(c, "POST", `/v1/goals/${G2}/withdraw`, {}, MARK);
    expect(wd.status, JSON.stringify(wd.json)).toBe(200);
    expect((await c.k.r.allEvents()).filter((e) => e.seq > s2 && e.payload?.proposedBy !== undefined)).toEqual([]);
    const g = await c.k.goal(G2);
    expect(g.goal.stick ?? g.stick).toBeUndefined();
  });

  it("test_AC14_healthz_lists_proposed_by", async () => {
    c = await cast();
    const h = await c.k.w.call(undefined, "GET", "/healthz");
    expect(h.json.features).toContain("proposed-by");
  });

  it("test_AC14_schemas_name_no_mark", () => {
    // `corepack pnpm schemas` leaves schemas/ unchanged: test/schemas.test.ts checks that the
    // generated files equal the committed ones; here the committed ones hold no mark (the header is
    // not in the OpenAPI document; the event payload stays free-form).
    const dir = join(import.meta.dirname, "..", "schemas");
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), "utf8"), f).not.toMatch(/proposed-by|proposedBy/i);
  });
});
