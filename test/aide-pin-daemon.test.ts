// RL-48 the aide pin on the daemon and in the commands: AC-1 (daemon part), AC-2, AC-4, AC-5, AC-9
// (command parts), AC-10. A World with machines of ann (two `person` calls), the fake tmux deps of
// RL-45 and the fake Claude, the hub requests recorded per machine (`requests`, `offline`, `hold`,
// `failOnce`); the commands through `dispatch`. Written from docs/specs/RL-48.md only, blind to the
// implementation. It needs the supervised aide of RL-45 (`aide-session`): until that and this
// release land, the routes answer 404 and these tests fail (they are never skipped).

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeClaude, fakeDaemon, fmt, MIN, mesh, MOVE_HINT, noDaemonRoot, Pk, terminalAide, type Box } from "./helpers/aide-pin-kit.ts";
import type { Json } from "./helpers/world.ts";

let k: Pk | undefined;
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of cleanups.splice(0)) await c();
  await k?.stop();
  k = undefined;
});

const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "mesh-pin-cli-"));
  cleanups.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
};

/** The error of a refused claim on another machine (REQ-PIN-7). */
const elsewhere = (holder: Box, since: number) => `the aide runs on your machine ${holder.nick} (${holder.machine}) since ${fmt(since)} UTC${MOVE_HINT}`;
/** The state reason after the pin moved away (REQ-PIN-8). */
const movedAway = (to: Box) => `the aide runs on your machine ${to.nick} (${to.machine}) now${MOVE_HINT}`;

const sigterms = (b: Box, pid: number) => b.p.signals.filter((s) => s.pid === pid && s.signal === "SIGTERM");

describe("RL-48 AC-1 daemon: one aide across ann's machines", { timeout: 30_000 }, () => {
  it("test_AC1_ask_on_the_first_claims_once_and_starts", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    await k.box("lap");
    const n0 = A.p.requests.length;
    const a = await k.ask(A, "what runs?");
    expect(a.status, JSON.stringify(a.json)).toBe(202);
    expect(k.pinCalls(A, n0)).toStrictEqual([k.claimPath(A)]);
    expect(A.windows).toHaveLength(1);
    expect((await k.extra(A)).aide).toBeDefined();
    expect((await k.state(A)).pin).toMatchObject({ state: "here" });
  });

  it("test_AC1_ask_on_the_second_is_aide_elsewhere_and_makes_nothing", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    const since = k.w.clock;
    expect((await k.ask(A, "what runs?")).status).toBe(202);
    const b = await k.ask(B, "and here?");
    expect(b.status, JSON.stringify(b.json)).toBe(409);
    expect(b.json).toStrictEqual({ code: "aide-elsewhere", error: elsewhere(A, since) });
    // No window, no launch, no aide.db, no aideHome and no turn on the second machine.
    expect(B.windows).toHaveLength(0);
    expect(existsSync(B.paths.aideHome), "aideHome of the second").toBe(false);
    expect(existsSync(join(B.paths.aideDir, "aide.db")), "aide.db of the second").toBe(false);
    expect(await k.turns(B)).toStrictEqual([]);
    expect(existsSync(join(B.paths.aideDir, "aide.db")), "aide.db after a read").toBe(false);
    const s = await k.state(B);
    expect(s.state).toBe("stopped");
    expect(s.reason).toBe(elsewhere(A, since));
    expect(s.pin).toMatchObject({ state: "elsewhere", machine: A.machine, name: "desk", since });
  });

  it("test_AC1_terminal_aide_on_the_second_exits_1_with_no_ticket", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    const since = k.w.clock;
    expect((await k.ask(A, "what runs?")).status).toBe(202);
    const t = await k.local(B, "POST", "/local/aide/ticket", { claudeVersion: "2.1.349", claudeConfigDir: join(B.p.dir, "claude"), aideHome: join(B.p.dir, "cli-home") });
    expect(t.status, JSON.stringify(t.json)).toBe(409);
    expect(t.json).toMatchObject({ code: "aide-elsewhere", error: elsewhere(A, since) });
    expect(existsSync(join(B.p.dir, "cli-home")), "the ticket body's aideHome").toBe(false);
    const r = await terminalAide(B.p.dir, fakeClaude(tmp()));
    expect(r.code, r.out + r.err).toBe(1);
    expect(r.err).toContain(elsewhere(A, since));
    expect(r.spawned).toStrictEqual([]);
    expect(existsSync(join(B.paths.aideDir, "aide.db"))).toBe(false);
  });
});

describe("RL-48 AC-2 daemon: mesh aide move --here", { timeout: 30_000 }, () => {
  it("test_AC2_move_prints_the_lines_and_the_idle_aide_ends_at_the_next_sync", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    await k.idleAide(A, 4101);
    await k.w.flush();
    expect((await k.state(B)).pin).toMatchObject({ state: "elsewhere", machine: A.machine });
    const r = await mesh(B.p.dir, ["aide", "move", "--here"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe(["the aide is pinned to this machine (lap) now.", "desk stops its supervised aide at its next sync, after the turn that runs (at most 2 minutes).", "It starts here at the next question (t, mesh aide ask) or with: mesh aide start."].join("\n"));
    expect(r.requests).toContain("POST /local/aide/move");
    // The hub: the pin on the second, one event `take` from the first.
    expect((await k.extra(B)).aide).toBeDefined();
    expect((await k.extra(A)).aide).toBeUndefined();
    const ev = await k.pinnedEvents();
    expect(ev.at(-1)).toMatchObject({ payload: { machine: B.machine, from: A.machine, cause: "take" } });
    // The move starts nothing on the second.
    expect(B.windows).toHaveLength(0);
    // The first machine's next sync: End (SIGTERM, the window killed), stopped, no crash.
    expect(sigterms(A, 4101)).toHaveLength(0);
    await k.sync(A);
    await k.until(() => sigterms(A, 4101).length === 1, "SIGTERM to the aide");
    await k.until(() => A.killed.length === 1, "the window killed");
    expect(A.killed[0]?.pane).toBe(A.windows[0]?.pane);
    const s = await k.state(A);
    expect(s.state).toBe("stopped");
    expect(s.reason).toBe(movedAway(B));
    expect(s.restartAt).toBeUndefined();
    expect(s.pin).toMatchObject({ state: "elsewhere", machine: B.machine, name: "lap" });
    // An ask on the first is refused; an ask on the second starts its aide.
    const a2 = await k.ask(A, "still here?");
    expect(a2.status, JSON.stringify(a2.json)).toBe(409);
    expect(a2.json.code).toBe("aide-elsewhere");
    expect(A.windows).toHaveLength(1);
    const b2 = await k.ask(B, "now here?");
    expect(b2.status, JSON.stringify(b2.json)).toBe(202);
    expect(B.windows).toHaveLength(1);
  });

  it("test_AC2_no_crash_is_counted_the_next_start_after_the_move_back_runs_at_once", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    await k.idleAide(A, 4102);
    expect((await k.local(B, "POST", "/local/aide/move", {})).status).toBe(200);
    await k.sync(A);
    await k.until(async () => (await k?.state(A))?.state === "stopped", "stopped");
    // Back to the first: its ask starts a window at once (no back-off, no `down`).
    expect((await k.local(A, "POST", "/local/aide/move", {})).status).toBe(200);
    const a = await k.ask(A, "back?");
    expect(a.status, JSON.stringify(a.json)).toBe(202);
    expect(A.windows).toHaveLength(2);
    expect((await k.state(A)).state).not.toBe("down");
  });

  it("test_AC2_pending_launch_ends_now_and_queued_asks_are_dropped", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    const a = await k.ask(A, "first?");
    expect(a.status, JSON.stringify(a.json)).toBe(202);
    expect(a.json.queued).toBe(true);
    expect((await k.local(B, "POST", "/local/aide/move", {})).status).toBe(200);
    await k.sync(A);
    await k.until(() => A.killed.length === 1, "the pending window killed");
    expect(A.p.signals).toStrictEqual([]);
    const turns = await k.turns(A);
    const t = turns.find((x) => x.id === a.json.turn);
    expect(t).toMatchObject({ state: "dropped", reason: "the aide moved to lap" });
    expect((await k.state(A)).reason).toBe(movedAway(B));
  });

  it("test_AC2_running_turn_gets_no_further_ask_and_ends_at_its_Stop", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    const a = await k.ask(A, "long one?");
    expect(a.status).toBe(202);
    await k.bind(A, 4103);
    await k.until(() => A.p.pastes.some((x) => x.text.includes("long one?")), "the ask pasted");
    expect((await k.local(B, "POST", "/local/aide/move", {})).status).toBe(200);
    await k.sync(A);
    // The turn runs: no end yet; `working` with the move reason.
    expect(sigterms(A, 4103)).toHaveLength(0);
    const s = await k.state(A);
    expect(s.state).toBe("working");
    expect(s.reason).toBe("the aide moved to lap; it stops after this turn");
    // An ask now is not delivered to it.
    const pastes = A.p.pastes.length;
    const second = await k.ask(A, "second?");
    await k.settle(300);
    expect(A.p.pastes).toHaveLength(pastes);
    // The turn's Stop: no envelope as the reply, then End.
    const reply = await k.stopHook(A, 4103);
    expect(JSON.stringify(reply ?? {})).not.toContain("MESH:");
    await k.until(() => sigterms(A, 4103).length === 1, "SIGTERM at the turn's Stop");
    const turns = await k.turns(A);
    expect(turns.find((x) => x.id === a.json.turn)?.state).toBe("answered");
    if (second.status === 202) expect(turns.find((x) => x.id === second.json.turn)).toMatchObject({ state: "dropped", reason: "the aide moved to lap" });
    const end = await k.state(A);
    expect(end.state).toBe("stopped");
    expect(end.reason).toBe(movedAway(B));
  });

  it("test_AC2_ask_queued_while_a_move_waits_is_not_pasted_when_the_session_turns_idle_without_a_Stop", async () => {
    // Review RL-48-diff-r1 N3 (a): the turn's Stop leaves a background shell, so the session stays
    // `working` and the move waits. A reconcile then sees the session idle: no paste of the queued ask.
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    expect((await k.ask(A, "long one?")).status).toBe(202);
    await k.bind(A, 4106);
    await k.until(() => A.p.pastes.some((x) => x.text.includes("long one?")), "the ask pasted");
    expect((await k.local(B, "POST", "/local/aide/move", {})).status).toBe(200);
    await k.sync(A);
    const second = await k.ask(A, "second?");
    expect(second.status, JSON.stringify(second.json)).toBe(202);
    A.shells.set(4106, 1);
    await k.stopHook(A, 4106);
    expect(sigterms(A, 4106), "the shell runs: no end at the Stop").toHaveLength(0);
    A.shells.set(4106, 0);
    const pastes = A.p.pastes.length;
    await k.observeIdle(A, 4106);
    await k.settle(300);
    expect(A.p.pastes.slice(pastes).map((x) => x.text)).toStrictEqual([]);
    // The move ends the idle aide instead, and the queued ask is dropped.
    await k.until(() => sigterms(A, 4106).length === 1, "SIGTERM at the idle moment");
    expect((await k.turns(A)).find((x) => x.id === second.json.turn)).toMatchObject({ state: "dropped", reason: "the aide moved to lap" });
  });

  it("test_AC2_running_turn_ends_at_the_latest_2_minutes_after_the_sync", async () => {
    k = await Pk.start({ fakeTimers: true });
    const A = await k.box("desk");
    const B = await k.box("lap");
    expect((await k.ask(A, "long one?")).status).toBe(202);
    await k.bind(A, 4104);
    await k.until(() => A.p.pastes.some((x) => x.text.includes("long one?")), "the ask pasted");
    expect((await k.local(B, "POST", "/local/aide/move", {})).status).toBe(200);
    await k.sync(A);
    await k.advance(MIN);
    expect(sigterms(A, 4104), "no end 1 minute after the sync while the turn runs").toHaveLength(0);
    await k.advance(MIN + 1_000);
    await k.until(() => sigterms(A, 4104).length === 1, "SIGTERM 2 minutes after the sync");
    const turns = await k.turns(A);
    expect(turns.at(-1)?.state).toBe("failed");
    expect((await k.state(A)).reason).toBe(movedAway(B));
  });

  it("test_AC2_terminal_aide_is_not_stopped", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    const t = await k.local(A, "POST", "/local/aide/ticket", { claudeVersion: "2.1.349", claudeConfigDir: join(A.p.dir, "claude"), aideHome: join(A.p.dir, "cli-home") });
    expect(t.status, JSON.stringify(t.json)).toBe(200);
    await k.w.hook(A.p, "SessionStart", 4105, { session_id: t.json.sessionId, cwd: t.json.cwd, source: "startup" });
    await k.settle();
    expect((await k.state(A)).state).toBe("terminal");
    expect((await k.local(B, "POST", "/local/aide/move", {})).status).toBe(200);
    await k.sync(A);
    await k.settle(300);
    expect(A.p.signals).toStrictEqual([]);
    expect(A.killed).toStrictEqual([]);
    const s = await k.state(A);
    expect(s.state).toBe("terminal");
    expect(s.pin).toMatchObject({ state: "elsewhere", machine: B.machine });
  });
});

describe("RL-48 AC-4 daemon: the local rule", { timeout: 30_000 }, () => {
  it("test_AC4_offline_ask_starts_with_no_claim_then_a_reply_naming_another_holder_ends_it", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    await k.offline(A);
    const n0 = A.p.requests.length;
    await k.idleAide(A, 4201);
    expect(k.pinCalls(A, n0)).toStrictEqual([]);
    expect(A.windows).toHaveLength(1);
    // The second machine holds the pin on the hub meanwhile.
    expect((await k.hubClaim(B)).status).toBe(200);
    await k.online(A);
    await k.until(() => sigterms(A, 4201).length === 1, "the aide ends as at a move");
    expect((await k.state(A)).reason).toBe(movedAway(B));
  });

  it("test_AC4_offline_then_a_null_reply_claims_and_keeps_the_aide", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    await k.box("lap");
    await k.offline(A);
    await k.idleAide(A, 4202);
    const n0 = A.p.requests.length;
    await k.online(A);
    await k.until(() => k?.pinCalls(A, n0).length === 1, "one claim after the null reply");
    expect(k.pinCalls(A, n0)).toStrictEqual([k.claimPath(A)]);
    await k.sync(A);
    expect(k.pinCalls(A, n0)).toHaveLength(1);
    expect(A.p.signals).toStrictEqual([]);
    expect((await k.extra(A)).aide).toBeDefined();
    expect((await k.state(A)).pin).toMatchObject({ state: "here" });
  });

  it("test_AC4_older_hub_404_and_no_aide_key_starts_and_never_stops", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    // The hub is older than RL-48 for this machine: every claim is 404 with no code, and no sync
    // reply has the `aide` key (also the syncs of the reconciles while the aide starts).
    k.olderHub(A);
    await k.idleAide(A, 4203);
    expect(A.windows).toHaveLength(1);
    expect((await k.state(A)).pin).toStrictEqual({ state: "local", reason: "the hub has no aide pin" });
    // The other machine holds the pin on the hub, but the hub's sync replies have no `aide` key.
    expect((await k.hubClaim(B)).status).toBe(200);
    for (let i = 0; i < 3; i++) await k.sync(A);
    await k.settle(300);
    expect(A.p.signals).toStrictEqual([]);
    expect(A.killed).toStrictEqual([]);
    expect((await k.state(A)).state).toBe("idle");
  });

  it("test_AC4_other_answers_are_the_local_rule_and_logged", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    A.p.failOnce(/^\/v1\/machines\/[^/]+\/aide$/, 500);
    const a = await k.ask(A, "what runs?");
    expect(a.status, JSON.stringify(a.json)).toBe(202);
    expect(A.windows).toHaveLength(1);
    expect(A.p.logs.some((l) => l.startsWith("aide pin: ") && l.endsWith("; one aide per daemon")), A.p.logs.join("\n")).toBe(true);
  });

  it("test_AC4_claim_held_past_aidePinWaitMs_goes_on_and_a_late_409_ends_it_as_a_move", async () => {
    k = await Pk.start();
    // The claim is held over the bind and the turn below. Only free() ends the hold: the hub call
    // limit is longer than the test, so a slow runner cannot time the claim out first.
    const A = await k.box("desk", { pinWaitMs: 200, hubTimeoutMs: 60_000 });
    const B = await k.box("lap");
    let free!: () => void;
    const held = new Promise<void>((ok) => {
      free = ok;
    });
    A.p.hold = { path: /^\/v1\/machines\/[^/]+\/aide$/, until: held };
    const t0 = Date.now();
    const a = await k.ask(A, "what runs?");
    expect(a.status, JSON.stringify(a.json)).toBe(202);
    expect(Date.now() - t0).toBeLessThan(2_500);
    expect(A.windows).toHaveLength(1);
    expect((await k.state(A)).pin).toMatchObject({ state: "local", reason: "no answer from the hub yet" });
    await k.bind(A, 4204);
    await k.until(() => A.p.pastes.some((x) => x.text.includes("what runs?")), "the ask pasted");
    await k.stopHook(A, 4204);
    await k.until(async () => (await (k as Pk).state(A)).state === "idle", "the aide idle");
    // Meanwhile the second machine claims; then the held claim reaches the hub: 409.
    expect((await k.hubClaim(B)).status).toBe(200);
    A.p.hold = undefined;
    free();
    await k.until(() => sigterms(A, 4204).length === 1, "the late 409 ends the aide as a move");
    expect((await k.state(A)).reason).toBe(movedAway(B));
  });
});

describe("RL-48 AC-5 daemon: Solo and one machine", { timeout: 30_000 }, () => {
  it("test_AC5_solo_sends_no_pin_request_and_starts_as_RL45", async () => {
    k = await Pk.start();
    const S = await k.box("solo", { solo: true });
    await k.idleAide(S, 4301);
    expect(S.p.requests.filter((q) => q.path.endsWith("/aide") || q.path.endsWith("/aide/release"))).toStrictEqual([]);
    expect((await k.state(S)).pin).toStrictEqual({ state: "local", reason: "Solo: no team hub" });
  });

  it("test_AC5_not_logged_in_is_the_local_rule", async () => {
    k = await Pk.start();
    const N = await k.box("none", { noCredentials: true });
    const a = await k.ask(N, "what runs?");
    expect(a.status, JSON.stringify(a.json)).toBe(202);
    expect((await k.state(N)).pin).toStrictEqual({ state: "local", reason: "not logged in to a hub" });
  });

  it("test_AC5_one_machine_on_a_team_hub_claims_200", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const since = k.w.clock;
    const n0 = A.p.requests.length;
    await k.idleAide(A, 4302);
    expect(k.pinCalls(A, n0)).toStrictEqual([k.claimPath(A)]);
    await k.w.flush();
    expect((await k.state(A)).pin).toStrictEqual({ state: "here", machine: A.machine, name: "desk", since });
  });
});

describe("RL-48 AC-9 commands", { timeout: 30_000 }, () => {
  const T = Date.UTC(2026, 11, 16, 9, 5);
  const reply = (pin: Json): Json => ({ enabled: true, state: "idle", mode: "supervised", turnsToday: 0, wakes: { hour: 0, day: 0, usedHour: 0, usedDay: 0 }, packs: [], openProposals: 0, queued: 0, pin });

  it("test_AC9_status_prints_each_of_the_four_pin_lines", async () => {
    const cases: [Json, string][] = [
      [{ state: "here", machine: "m-0000000a", name: "desk", since: T }, "pin: this machine since 2026-12-16 09:05 UTC"],
      [{ state: "elsewhere", machine: "m-0000000b", name: "lap", since: T }, "pin: lap (m-0000000b) since 2026-12-16 09:05 UTC; move it here: mesh aide move --here"],
      [{ state: "free" }, "pin: free"],
      [{ state: "local", reason: "the hub has no aide pin" }, "pin: one aide per daemon (the hub has no aide pin)"],
    ];
    for (const [pin, line] of cases) {
      const d = await fakeDaemon(reply(pin));
      cleanups.push(d.stop);
      const r = await mesh(d.root, ["aide", "status"]);
      expect(r.code, r.err).toBe(0);
      expect(r.out.split("\n"), pin.state).toContain(line);
      const j = await mesh(d.root, ["aide", "status", "--json"]);
      expect(j.code, j.err).toBe(0);
      expect(JSON.parse(j.out).pin).toStrictEqual(pin);
    }
    const none = await fakeDaemon(reply(undefined));
    cleanups.push(none.stop);
    expect((await mesh(none.root, ["aide", "status"])).out).not.toMatch(/^pin:/m);
  });

  it("test_AC9_release_with_a_live_aide_is_aide_live_and_the_hub_keeps_the_pin", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    await k.idleAide(A, 4401);
    const r = await mesh(A.p.dir, ["aide", "release"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("stop the aide first: mesh aide stop");
    const l = await k.local(A, "POST", "/local/aide/release", {});
    expect(l.status).toBe(409);
    expect(l.json).toStrictEqual({ code: "aide-live", error: "stop the aide first: mesh aide stop" });
    expect((await k.extra(A)).aide).toBeDefined();
  });

  it("test_AC9_release_with_a_live_terminal_aide", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const t = await k.local(A, "POST", "/local/aide/ticket", { claudeVersion: "2.1.349", claudeConfigDir: join(A.p.dir, "claude"), aideHome: join(A.p.dir, "cli-home") });
    expect(t.status, JSON.stringify(t.json)).toBe(200);
    await k.w.hook(A.p, "SessionStart", 4402, { session_id: t.json.sessionId, cwd: t.json.cwd, source: "startup" });
    await k.settle();
    const l = await k.local(A, "POST", "/local/aide/release", {});
    expect(l.status).toBe(409);
    expect(l.json).toStrictEqual({ code: "aide-live", error: "exit the aide in its terminal first" });
  });

  it("test_AC9_release_with_no_aide_clears_the_hub_row", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    await k.idleAide(A, 4403);
    expect((await k.local(A, "POST", "/local/aide/stop", {})).status).toBe(200);
    await k.settle();
    const r = await mesh(A.p.dir, ["aide", "release"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe("released the aide pin of this machine.");
    expect(r.requests).toContain("POST /local/aide/release");
    expect((await k.extra(A)).aide).toBeUndefined();
    expect((await k.state(A)).pin).toMatchObject({ state: "free" });
  });

  it("test_AC9_release_on_another_machine_and_with_no_holder", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    const none = await mesh(B.p.dir, ["aide", "release"]);
    expect(none.code, none.err).toBe(0);
    expect(none.out).toBe("no machine holds the aide pin.");
    expect((await k.hubClaim(A)).status).toBe(200);
    await k.w.flush();
    const r = await mesh(B.p.dir, ["aide", "release"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe(`this machine does not hold the aide pin; it is on desk (${A.machine}).`);
    expect((await k.extra(A)).aide).toBeDefined();
  });

  it("test_AC9_move_without_here_and_extra_words_are_usage", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    for (const args of [["aide", "move"], ["aide", "move", "--here", "now"], ["aide", "move", "--there"], ["aide", "release", "now"]]) {
      const r = await mesh(A.p.dir, args);
      expect(r.code, `${args.join(" ")}: ${r.out}${r.err}`).toBe(2);
      expect(r.requests.filter((q) => q.includes("/local/aide/move") || q.includes("/local/aide/release")), args.join(" ")).toStrictEqual([]);
    }
    // Control: the two commands with their right arguments call their routes.
    expect((await mesh(A.p.dir, ["aide", "move", "--here"])).requests).toContain("POST /local/aide/move");
    expect((await mesh(A.p.dir, ["aide", "release"])).requests).toContain("POST /local/aide/release");
  });

  it("test_AC9_solo_move_and_release_are_aide_pin_local", async () => {
    k = await Pk.start();
    const S = await k.box("solo", { solo: true });
    const text = "the aide pin needs a team hub; with Solo or without a login, one aide per daemon is the rule";
    for (const sub of ["move", "release"]) {
      const l = await k.local(S, "POST", `/local/aide/${sub}`, {});
      expect(l.status, sub).toBe(409);
      expect(l.json).toStrictEqual({ code: "aide-pin-local", error: text });
      const r = await mesh(S.p.dir, sub === "move" ? ["aide", "move", "--here"] : ["aide", "release"]);
      expect(r.code, sub).toBe(1);
      expect(r.err).toContain(text);
    }
    expect(S.p.requests.filter((q) => q.path.endsWith("/aide") || q.path.endsWith("/aide/release"))).toStrictEqual([]);
  });

  it("test_AC9_hub_without_the_route_is_aide_pin_unsupported", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const text = "the hub has no aide pin (it is older than this mesh); one aide per daemon is the rule until the hub is upgraded";
    A.p.failOnce(/^\/v1\/machines\/[^/]+\/aide$/, 404);
    const r = await mesh(A.p.dir, ["aide", "move", "--here"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(text);
    A.p.failOnce(/^\/v1\/machines\/[^/]+\/aide\/release$/, 404);
    const l = await k.local(A, "POST", "/local/aide/release", {});
    expect(l.status).toBe(409);
    expect(l.json).toStrictEqual({ code: "aide-pin-unsupported", error: text });
  });

  it("test_AC9_other_hub_errors_of_move_and_release_are_mapped_as_the_read_routes", async () => {
    // Review RL-48-diff-r1 N5: after the 404 case, the hub's other errors map as `readError` does:
    // 401 to 409 `hub-login`, 5xx to 502 `hub-unreachable`, else the hub's status and code or `hub-refused`.
    k = await Pk.start();
    const A = await k.box("desk");
    const cases: { sub: "move" | "release"; status: number; body: Json; want: { status: number; code: string } }[] = [
      { sub: "move", status: 401, body: { error: "token revoked" }, want: { status: 409, code: "hub-login" } },
      { sub: "release", status: 500, body: { error: "boom" }, want: { status: 502, code: "hub-unreachable" } },
      { sub: "move", status: 400, body: { error: "bad body" }, want: { status: 400, code: "hub-refused" } },
      { sub: "release", status: 403, body: { error: "not your machine", code: "machine-not-yours" }, want: { status: 403, code: "machine-not-yours" } },
    ];
    for (const c of cases) {
      const path = c.sub === "move" ? /^\/v1\/machines\/[^/]+\/aide$/ : /^\/v1\/machines\/[^/]+\/aide\/release$/;
      A.p.rawReplyOnce(path, c.status, JSON.stringify(c.body));
      const l = await k.local(A, "POST", `/local/aide/${c.sub}`, {});
      expect(l.status, `${c.sub} ${c.status}: ${JSON.stringify(l.json)}`).toBe(c.want.status);
      expect(l.json.code, `${c.sub} ${c.status}`).toBe(c.want.code);
      expect(typeof l.json.error, `${c.sub} ${c.status}`).toBe("string");
    }
  });

  it("test_AC9_hub_offline_move_is_hub_unreachable", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    await k.offline(A);
    const l = await k.local(A, "POST", "/local/aide/move", {});
    expect(l.status).toBe(502);
    expect(l.json).toStrictEqual({ code: "hub-unreachable", error: "the hub is offline; move the aide when it is back" });
  });

  it("test_AC9_no_daemon", async () => {
    const d = await noDaemonRoot();
    cleanups.push(d.stop);
    for (const args of [["aide", "move", "--here"], ["aide", "release"]]) {
      const r = await mesh(d.root, args);
      expect(r.code, args.join(" ")).toBe(1);
      expect(r.err).toContain("mesh is not running here: mesh up");
    }
  });
});

describe("RL-48 AC-10 the claim runs for every start", { timeout: 60_000 }, () => {
  it("test_AC10_cause_command_and_a_refusal_makes_no_folder", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    const n0 = A.p.requests.length;
    const s = await k.local(A, "POST", "/local/aide/start", {});
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    expect(k.pinCalls(A, n0)).toStrictEqual([k.claimPath(A)]);
    expect(A.windows).toHaveLength(1);
    const m0 = B.p.requests.length;
    const r = await k.local(B, "POST", "/local/aide/start", {});
    expect(r.status, JSON.stringify(r.json)).toBe(409);
    expect(r.json.code).toBe("aide-elsewhere");
    expect(k.pinCalls(B, m0)).toStrictEqual([k.claimPath(B)]);
    expect(B.windows).toHaveLength(0);
    expect(existsSync(B.paths.aideHome)).toBe(false);
  });

  it("test_AC10_cause_up", async () => {
    k = await Pk.start();
    const A = await k.box("desk", { aide: { enabled: true, start: "up" } });
    await A.p.daemon.reconcile();
    await k.until(() => A.windows.length === 1, "the up start");
    expect(k.pinCalls(A)).toStrictEqual([k.claimPath(A)]);
    // A second machine with `start: "up"` is refused: stopped with the refusal as reason.
    const B = await k.box("lap", { aide: { enabled: true, start: "up" } });
    await B.p.daemon.reconcile();
    await k.until(() => k?.pinCalls(B).length === 1, "the up claim of the second");
    await k.settle(300);
    expect(B.windows).toHaveLength(0);
    const s = await k.state(B);
    expect(s.state).toBe("stopped");
    expect(s.reason).toMatch(/^the aide runs on your machine desk \(/);
  });

  it("test_AC10_cause_ticket", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const n0 = A.p.requests.length;
    const t = await k.local(A, "POST", "/local/aide/ticket", { claudeVersion: "2.1.349", claudeConfigDir: join(A.p.dir, "claude"), aideHome: join(A.p.dir, "cli-home") });
    expect(t.status, JSON.stringify(t.json)).toBe(200);
    expect(k.pinCalls(A, n0)).toStrictEqual([k.claimPath(A)]);
  });

  it("test_AC10_cause_restart_on_the_holder_one_claim_no_event", async () => {
    k = await Pk.start({ fakeTimers: true });
    const A = await k.box("desk");
    await k.idleAide(A, 4501);
    const events = (await k.pinnedEvents()).length;
    const n0 = A.p.requests.length;
    expect((await k.local(A, "POST", "/local/aide/restart", {})).status).toBe(200);
    // The notes turn (at the supervisor's minute check, RL-45 REQ-AS-3), then End, then the new start.
    await k.advance(MIN);
    await k.until(() => A.p.pastes.some((x) => x.text.startsWith("MESH: from mesh")), "the notes ask");
    expect(k.pinCalls(A, n0)).toStrictEqual([]);
    await k.stopHook(A, 4501, "ready");
    await k.advance(1_000);
    await k.until(() => A.windows.length === 2, "the new window");
    expect(k.pinCalls(A, n0)).toStrictEqual([k.claimPath(A)]);
    expect(await k.pinnedEvents()).toHaveLength(events);
  });

  it("test_AC10_cause_crash_after_the_back_off", async () => {
    k = await Pk.start({ fakeTimers: true });
    const A = await k.box("desk");
    await k.idleAide(A, 4502);
    const n0 = A.p.requests.length;
    await k.sessionEnd(A, 4502);
    await k.until(async () => (await k?.state(A))?.restartAt !== undefined, "the back-off");
    expect(k.pinCalls(A, n0)).toStrictEqual([]);
    await k.advance(MIN + 1_000);
    await k.until(() => A.windows.length === 2, "the crash restart");
    expect(k.pinCalls(A, n0)).toStrictEqual([k.claimPath(A)]);
  });

  it("test_AC10_refused_start_during_a_back_off_clears_restartAt_and_claims_no_more", async () => {
    // Review RL-48-diff-r1 N3 (b): `mesh aide start` refused during a crash back-off clears the
    // back-off; its timer then claims no more.
    k = await Pk.start({ fakeTimers: true });
    const A = await k.box("desk");
    const B = await k.box("lap");
    await k.idleAide(A, 4503);
    await k.sessionEnd(A, 4503);
    await k.until(async () => (await k?.state(A))?.restartAt !== undefined, "the back-off");
    // The pin moves to the second (on the hub only; the first has not synced since).
    expect((await k.hubClaim(B, true)).status).toBe(200);
    const n0 = A.p.requests.length;
    const r = await k.local(A, "POST", "/local/aide/start", {});
    expect(r.status, JSON.stringify(r.json)).toBe(409);
    expect(r.json.code).toBe("aide-elsewhere");
    expect(k.pinCalls(A, n0)).toStrictEqual([k.claimPath(A)]);
    expect((await k.state(A)).restartAt).toBeUndefined();
    await k.advance(MIN + 1_000);
    await k.settle(300);
    expect(k.pinCalls(A, n0), "no second claim after the back-off").toStrictEqual([k.claimPath(A)]);
    expect(A.windows).toHaveLength(1);
  });

  it("test_AC10_refused_start_in_down_leaves_down_and_the_crash_list", async () => {
    k = await Pk.start({ fakeTimers: true });
    const A = await k.box("desk");
    const B = await k.box("lap");
    // Four crashes within an hour: `down`.
    await k.idleAide(A, 4600);
    const backoff = [MIN, 5 * MIN, 15 * MIN];
    for (let i = 0; i < 4; i++) {
      if (i > 0) await k.bind(A, 4600 + i);
      await k.sessionEnd(A, 4600 + i);
      if (i < 3) {
        await k.advance((backoff[i] as number) + 1_000);
        await k.until(() => A.windows.length === i + 2, `restart ${i + 1}`);
      }
    }
    const down = await k.state(A);
    expect(down.state).toBe("down");
    // The pin moves to the second (on the hub only; the first has not synced since).
    expect((await k.hubClaim(B, true)).status).toBe(200);
    const r = await k.local(A, "POST", "/local/aide/start", {});
    expect(r.status, JSON.stringify(r.json)).toBe(409);
    expect(r.json.code).toBe("aide-elsewhere");
    const after = await k.state(A);
    expect(after.state).toBe("down");
    expect(after.reason).toBe(down.reason);
    expect(A.windows).toHaveLength(4);
    // The crash list is kept: with the pin back, an ask is still `aide-down`.
    expect((await k.hubClaim(A, true)).status).toBe(200);
    const a = await k.ask(A, "up?");
    expect(a.status, JSON.stringify(a.json)).toBe(409);
    expect(a.json.code).toBe("aide-down");
  });
});

// =============================================================================================
// RL-55 AC-6 (docs/specs/RL-55.md, REQ-FU-3): a stale sync reply with the real HubLink and the World
// hub. Written from the spec only. The test holds the *reply* of one sync request: the hub has
// written it (the pin names B) and the daemon reads it only after A's claim is answered.
// =============================================================================================

describe("RL-55 AC-6 a stale sync reply does not stop the aide", { timeout: 30_000 }, () => {
  /** Hold the reply of the next `POST /v1/sync` of the box after the hub wrote it, until `free()`. */
  const holdNextSyncReply = (b: Box) => {
    const link = b.p.daemon.link as unknown as { deps: { fetch?: typeof fetch } };
    const inner = link.deps.fetch ?? fetch;
    let free!: () => void;
    const gate = new Promise<void>((ok) => {
      free = ok;
    });
    const st = { armed: true, written: false };
    link.deps.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      const res = await inner(url, init);
      if (path === "/v1/sync" && st.armed) {
        st.armed = false;
        st.written = true;
        await gate;
      }
      return res;
    }) as typeof fetch;
    return { st, free, restore: () => void (link.deps.fetch = inner) };
  };
  const IGNORED = (to: Box) => `aide pin: a sync reply names ${to.nick} (${to.machine}), but it was sent before this machine's claim; ignored`;

  it("RL-55 AC-6 the held reply that names B is ignored; the next reply keeps the aide; a later move to B with a smaller since ends it", async () => {
    k = await Pk.start();
    const A = await k.box("desk", { hubTimeoutMs: 60_000 });
    const B = await k.box("lap");
    // B holds the pin when the hub writes A's sync reply.
    expect((await k.hubClaim(B)).status).toBe(200);
    const h = holdNextSyncReply(A);
    const flushing = A.p.daemon.link?.flush();
    await k.until(() => h.st.written, "the hub wrote the sync reply that names B");
    // B lets the pin go; A's ask claims it (200) and starts the aide.
    expect((await k.w.call(B.p.login.token, "POST", `/v1/machines/${B.machine}/aide/release`, {})).status).toBe(200);
    const a = await k.ask(A, "what runs?");
    expect(a.status, JSON.stringify(a.json)).toBe(202);
    expect(A.windows).toHaveLength(1);
    expect((await k.state(A)).pin).toMatchObject({ state: "here", machine: A.machine });
    // The stale reply comes now.
    h.free();
    await flushing;
    await k.settle();
    expect(A.killed, "the starting aide's window is not killed").toStrictEqual([]);
    expect((await k.state(A)).state).toBe("starting");
    expect((await k.state(A)).pin).toMatchObject({ state: "here", machine: A.machine });
    expect(A.p.logs, A.p.logs.slice(-10).join("\n")).toContain(IGNORED(B));
    h.restore();
    // The next sync reply names A: the aide stays.
    await k.sync(A);
    expect(A.killed).toStrictEqual([]);
    expect((await k.state(A)).state).toBe("starting");

    // The pin moves to B with a `since` smaller than A's (the clock of another replica).
    const aSince = ((await k.extra(A)).aide as Json).since as number;
    const now = k.w.clock;
    k.w.clock = now - 10 * MIN;
    expect((await k.hubClaim(B, true)).status).toBe(200);
    k.w.clock = now;
    expect(((await k.extra(B)).aide as Json).since as number).toBeLessThan(aSince);
    await k.sync(A);
    await k.until(() => A.killed.length === 1, "A's supervised aide ended as at a move");
    expect((await k.state(A)).reason).toBe(movedAway(B));
  });

  it("RL-55 AC-6 HubLink.syncSent goes up by one for each POST /v1/sync, and onAidePin gets the seq of its request", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const link = A.p.daemon.link as unknown as { syncSent?: unknown; flush(): Promise<void> };
    expect(typeof link.syncSent, "HubLink.syncSent").toBe("number");
    const pin = A.p.daemon.aidePin as unknown as { onSync(p: unknown, seq?: unknown): void };
    const seen: unknown[] = [];
    const real = pin.onSync.bind(pin);
    pin.onSync = (p: unknown, seq?: unknown) => {
      seen.push(seq);
      real(p, seq);
    };
    for (let i = 0; i < 3; i++) {
      const s0 = link.syncSent as number;
      const n0 = A.p.syncs.length;
      await link.flush();
      const sent = A.p.syncs.length - n0;
      expect(sent).toBeGreaterThan(0);
      expect(link.syncSent).toBe(s0 + sent);
      expect(seen.at(-1)).toBe(link.syncSent);
    }
  });
});
