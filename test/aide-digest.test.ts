// RL-47 digests and standing instructions (H3): a World hub, ann's daemon with the fake tmux and fake
// Claude of RL-45, worker sessions seen through the reconciler, and the World clock driving the
// daemon's `tick()` (test/helpers/aide-digest-kit.ts). Criteria AC-2 to AC-6, AC-8, AC-9, AC-11 to
// AC-17, and AC-19 (the `mesh skill --aide` part). Written from docs/specs/RL-47.md only, blind to
// the implementation. A missing route, field or module fails a test; none is skipped.
//
// The tests that make, confirm, reject or expire a proposal need RL-46 (`aide_propose`,
// `GET /local/proposals`, `POST /local/proposal-decide`, `aide-proposals.db`); their names end with
// `_needs_RL46`. They fail until RL-46 is merged, and then for the reasons of this spec.

import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DAEMON_MIGRATIONS } from "../src/store/daemon-store.ts";
import { load, modeOf } from "./helpers/aide-kit.ts";
import { AIDE_PID, BUSY, Dg, DIGEST_HEAD, DROPPED_BY_PERSON, FIRST_LOOK, hhmm, HOUR, LINE, MIN, NO_KEPT, NOT_DELIVERED, PAUSED, PERSON_FIRST, STOPPED, TEN_MIN, TERMINAL } from "./helpers/aide-digest-kit.ts";
import { mesh, rows } from "./helpers/aide-session-kit.ts";
import { sleep } from "./helpers/relay-kit.ts";
import type { Json } from "./helpers/world.ts";

let d: Dg | undefined;
const dirs: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await d?.stop();
  d = undefined;
  for (const x of dirs.splice(0)) rmSync(x, { recursive: true, force: true });
});

const kinds = (lines: string[]) => lines.map((l) => l.split(" ")[1]);

type Fn = (...a: unknown[]) => Promise<unknown>;
/** The daemon's aide supervisor, found as in `Dg.spyStarts`. */
const supOf = (x: Dg) => Object.values(x.p.daemon as unknown as Record<string, unknown>).find((v) => v !== null && typeof v === "object" && typeof (v as Record<string, unknown>).startSupervised === "function") as Record<string, Fn>;
/**
 * RL-47-diff r1 M1: hold the supervisor's `name` (`startSupervised` or `openDigest`) until the test
 * calls `release()`; then the real method runs. With `after`, the real method runs first and its
 * result is held (RL-47-diff r2 N2). The supervisor is found as in `Dg.spyStarts`.
 */
function holdSup(x: Dg, name: "startSupervised" | "openDigest", after = false): { release: () => void; calls: unknown[][] } {
  const sup = supOf(x);
  const real = (sup[name] as Fn).bind(sup);
  let release!: () => void;
  const held = new Promise<void>((r) => (release = () => {
    x.holds -= 1;
    r();
  }));
  x.holds += 1;
  const spy = vi.spyOn(sup, name).mockImplementation(async (...a: unknown[]) => {
    if (!after) await held;
    const r = await real(...a);
    if (after) await held;
    return r;
  });
  return { release, calls: spy.mock.calls };
}
const withSession = (lines: string[], name: string) => lines.filter((l) => l.includes(` session=${name}`));

/** Started with digests every `every` minutes; the first look is taken at the first tick. Returns the first-look time. */
async function firstLook(o: Parameters<typeof Dg.start>[0] = {}): Promise<number> {
  d = await Dg.start(o);
  await d.tick();
  expect(await d.reason()).toBe(FIRST_LOOK);
  expect(d.digestPastes()).toEqual([]);
  return d.w.clock;
}

// =============================================================================================

describe("RL-47 AC-6 digests off", { timeout: 120_000 }, () => {
  async function twoHours(x: Dg): Promise<void> {
    await x.set("w1", "needs_you");
    for (let i = 0; i < 120; i++) {
      await x.clock.advance(MIN);
      await x.tick(5);
    }
  }
  async function nothing(x: Dg): Promise<void> {
    expect(x.attentionReads()).toBe(0);
    expect(x.hasDigestDb()).toBe(false);
    const st = await x.status();
    expect("digest" in st).toBe(false);
    expect((await x.turns()).filter((t) => t.origin === "digest")).toEqual([]);
    expect(x.digestPastes()).toEqual([]);
  }

  it("test_AC6_digest_off_with_a_kept_instruction; then on, the check reads the attention (control)", async () => {
    d = await Dg.start({ digest: "off" });
    await twoHours(d);
    await nothing(d);
    // Control: the same daemon with digests on makes the read, so the counts above measure something.
    d.s.setAide({ digest: 15 });
    await d.tick();
    expect(d.attentionReads()).toBe(1);
    expect((await d.status()).digest).toMatchObject({ every: 15 });
  });

  it("test_AC6_no_aide_key", async () => {
    d = await Dg.start({ aide: null, kept: false });
    await twoHours(d);
    await nothing(d);
  });

  it("test_AC6_enabled_false", async () => {
    d = await Dg.start({ aide: { enabled: false }, kept: false });
    await twoHours(d);
    await nothing(d);
  });
});

// =============================================================================================

describe("RL-47 AC-2 no digest while a gate holds", { timeout: 120_000 }, () => {
  it("test_AC2_no_kept_instruction_then_keep_one_gives_a_first_look", async () => {
    d = await Dg.start({ kept: false });
    await d.set("w1", "needs_you");
    for (let i = 0; i < 3; i++) await d.after(15 * MIN);
    expect(await d.reason()).toBe(NO_KEPT);
    expect(d.attentionReads()).toBe(0);
    expect(d.hasDigestDb()).toBe(false);
    expect(d.digestPastes()).toEqual([]);
    // The person keeps an instruction: the next check takes the first look and sends nothing.
    await d.boot();
    await d.clock.advance(2 * MIN + 1000);
    await d.tick();
    expect(await d.reason()).toBe(FIRST_LOOK);
    expect(d.digestPastes()).toEqual([]);
    expect(d.attentionReads()).toBe(1);
    expect(d.hasDigestDb()).toBe(true);
  });

  it("test_AC2_aide_working_then_idle_delivers_at_the_next_tick", async () => {
    await firstLook();
    const x = d as Dg;
    await x.aide("busy");
    expect((await x.status()).state).toBe("working");
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(await x.reason()).toBe(BUSY);
    expect((await x.digest()).pending).toBe(true);
    expect(x.digestPastes()).toEqual([]);
    await x.clock.advance(30_000);
    await x.tick();
    expect(x.digestPastes()).toEqual([]);
    await x.aide("idle");
    await x.tick();
    expect(x.digestPastes()).toHaveLength(1);
    expect(kinds(x.lastDigest())).toEqual(["needs_you"]);
  });

  it("test_AC2_idle_but_needs_you_is_not_an_idle_moment", async () => {
    await firstLook();
    const x = d as Dg;
    await x.aide("waiting", "permission prompt");
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(await x.reason()).toBe(BUSY);
    expect(x.digestPastes()).toEqual([]);
    await x.aide("idle");
    await x.tick();
    expect(x.digestPastes()).toHaveLength(1);
  });

  it("test_AC2_within_2_minutes_after_a_person_turn_and_while_an_ask_is_queued", async () => {
    const t0 = await firstLook();
    const x = d as Dg;
    await x.set("w1", "needs_you");
    await x.clock.advance(14 * MIN);
    await x.personTurn("what is on me");
    const ended = x.w.clock;
    // The check is due 15 minutes after the first look; the person turn ended less than 2 minutes before.
    await x.clock.advance(t0 + 15 * MIN - x.w.clock);
    expect(x.w.clock - ended).toBeLessThan(2 * MIN);
    await x.tick();
    expect(await x.reason()).toBe(PERSON_FIRST);
    expect(x.digestPastes()).toEqual([]);
    // 2 minutes after the end of the person turn: delivered at the next tick.
    x.w.clock = ended + 2 * MIN + 1;
    await x.tick();
    expect(x.digestPastes()).toHaveLength(1);
    await x.answerDigest();
    // A queued ask (the aide is busy, so it waits): send gate 3 holds before send gate 4.
    await x.aide("busy");
    await x.s.asked("and now?");
    await x.set("w2", "needs_you");
    await x.after(15 * MIN);
    expect(await x.reason()).toBe(PERSON_FIRST);
    expect(x.digestPastes()).toHaveLength(1);
  });

  it("test_AC2_fleet_paused_drops_the_pending_digest_and_the_next_check_after_the_pause_sends_it", async () => {
    await firstLook();
    const x = d as Dg;
    await x.aide("busy");
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect((await x.digest()).pending).toBe(true);
    await x.pauseFleet();
    const reads = x.attentionReads();
    await x.aide("idle");
    await x.tick();
    expect(await x.reason()).toBe(PAUSED);
    expect((await x.digest()).pending).toBe(false);
    await x.after(15 * MIN);
    expect(await x.reason()).toBe(PAUSED);
    expect(x.attentionReads(), "no hub call while paused").toBe(reads);
    expect(x.digestPastes()).toEqual([]);
    await x.resumeFleet();
    await x.tick();
    expect(x.digestPastes()).toHaveLength(1);
    expect(withSession(x.lastDigest(), "w1").map((l) => l.split(" ")[1])).toEqual(["needs_you"]);
  });

  it("test_AC2_aide_suspended_then_resumed_delivers_at_the_next_tick", async () => {
    // RL-47-diff r1 M2.
    await firstLook();
    const x = d as Dg;
    const pid = (x.a as NonNullable<Dg["a"]>).pid;
    x.s.dep("stopped", (pids: readonly number[]) => new Map(pids.map((p) => [p, p === pid])));
    await x.observe();
    expect((await x.status()).state).toBe("suspended");
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(await x.reason()).toBe(BUSY);
    expect((await x.digest()).pending).toBe(true);
    expect(x.digestPastes()).toEqual([]);
    x.s.dep("stopped", (pids: readonly number[]) => new Map(pids.map((p) => [p, false])));
    await x.observe();
    await x.tick();
    expect(x.digestPastes()).toHaveLength(1);
    expect(withSession(x.lastDigest(), "w1")).toHaveLength(1);
  });

  it("test_AC2_idle_with_a_restart_trigger_waits_and_delivers_after_the_restart", async () => {
    // RL-47-diff r1 M2: an idle aide above maxContext (the restart trigger of RL-45), before the
    // supervisor starts the restart.
    const t0 = await firstLook({ aide: { maxContext: 100_000 } });
    const x = d as Dg;
    const a = x.a as NonNullable<Dg["a"]>;
    await x.set("w1", "needs_you");
    await x.clock.advance(t0 + 15 * MIN - x.w.clock);
    x.s.dep("mtime", () => 1);
    x.s.dep("tail", () => JSON.stringify({ type: "assistant", message: { usage: { input_tokens: 120_000 } } }));
    (x.p.daemon as unknown as { checkTranscripts(): void }).checkTranscripts();
    await x.tick();
    expect(await x.reason()).toBe(BUSY);
    expect((await x.digest()).pending).toBe(true);
    expect(x.digestPastes()).toEqual([]);
    // The restart of RL-45: the notes ask, its answer, the end of the old session, a new one.
    x.s.dep("tail", () => JSON.stringify({ type: "assistant", message: { usage: { input_tokens: 1_000 } } }));
    await x.clock.advance(MIN + 1000);
    const notes = x.s.pastesTo(a.win.pane).filter((t) => t.startsWith("MESH: from mesh"));
    expect(notes).toHaveLength(1);
    await x.tick();
    expect(x.digestPastes()).toEqual([]);
    await x.s.prompt(a, notes[0] as string);
    await x.s.stopHook(a, "ready");
    await x.clock.advance(10_000);
    await x.tick();
    expect(x.digestPastes()).toEqual([]);
    await x.bind(AIDE_PID + 1);
    // The notes turn of the restart has the origin of RL-45 (person here), so send gate 3 holds 2 minutes.
    await x.after(2 * MIN);
    expect(x.digestPastes()).toHaveLength(1);
    expect(withSession(x.lastDigest(), "w1")).toHaveLength(1);
  });

  it("test_AC2_a_gate_that_holds_while_the_digest_turn_opens_drops_its_ask", async () => {
    // RL-47-diff r1 M1, the deliver path: the fleet pause comes in while the turn and the ask open.
    await firstLook();
    const x = d as Dg;
    const h = holdSup(x, "openDigest");
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(h.calls).toHaveLength(1);
    expect((await x.digest()).pending).toBe(true);
    await x.pauseFleet();
    await x.tick();
    expect(await x.reason()).toBe(PAUSED);
    h.release();
    await sleep(150);
    const t = await x.digestTurns();
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ state: "dropped", reason: PAUSED });
    expect(x.digestPastes()).toEqual([]);
    expect(await x.digestRows("SELECT * FROM wake")).toEqual([]);
    expect((await x.digest()).pending).toBe(false);
    await x.after(15_000);
    expect(x.digestPastes()).toEqual([]);
  });

  it("test_AC2_a_throw_while_the_digest_turn_opens_puts_the_digest_back_to_pending", async () => {
    // RL-47-diff r2 N1: the open fails once (a store error); the digest is pending with the reason,
    // and the next tick delivers it.
    await firstLook();
    const x = d as Dg;
    const spy = vi.spyOn(supOf(x), "openDigest").mockRejectedValueOnce(new Error("disk I/O error"));
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(x.digestPastes()).toEqual([]);
    expect(await x.digestTurns()).toEqual([]);
    expect((await x.digest()).pending).toBe(true);
    expect(await x.reason()).toBe("the digest turn did not open: disk I/O error");
    await x.after(15_000);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(x.digestPastes()).toHaveLength(1);
    expect(withSession(x.lastDigest(), "w1")).toHaveLength(1);
  });
});

// =============================================================================================

describe("RL-47 AC-3 the wake budget", { timeout: 300_000 }, () => {
  it("test_AC3_four_wakes_an_hour_two_held_checks_then_the_budget_line", async () => {
    const t0 = await firstLook({ digest: 10, wakes: { hour: 4, day: 24 }, workers: 8 });
    const x = d as Dg;
    const wakesAt: number[] = [];
    for (let i = 1; i <= 4; i++) {
      await x.set(`w${i}`, "needs_you");
      x.w.clock = t0 + i * 10 * MIN;
      const reads = x.attentionReads();
      await x.tick();
      expect(x.attentionReads()).toBe(reads + 1);
      expect(x.digestPastes(), `wake ${i}`).toHaveLength(i);
      expect(withSession(x.lastDigest(), `w${i}`)).toHaveLength(1);
      wakesAt.push(x.w.clock);
      await x.answerDigest();
    }
    expect(((await x.digestRows("SELECT at FROM wake ORDER BY at")) as Json[]).map((r) => r.at)).toEqual(wakesAt);
    // +50 and +60 are held: no hub call.
    for (const [i, m] of [
      [5, 50],
      [6, 60],
    ] as const) {
      await x.set(`w${i}`, "needs_you");
      x.w.clock = t0 + m * MIN;
      const reads = x.attentionReads();
      await x.tick();
      expect(x.attentionReads(), `held check at +${m}`).toBe(reads);
      expect(await x.reason()).toBe("wake budget used: 4 of 4 this hour");
      expect(x.digestPastes()).toHaveLength(4);
    }
    expect((await x.state()).held).toBe(2);
    expect((await x.state()).held_by).toBe("hour");
    // +70: the wake of +10 is exactly 60 minutes old and does not count.
    await x.set("w7", "needs_you");
    x.w.clock = t0 + 70 * MIN;
    await x.tick();
    expect(x.digestPastes()).toHaveLength(5);
    const lines = x.lastDigest();
    for (const w of ["w5", "w6", "w7"]) expect(withSession(lines, w), w).toHaveLength(1);
    expect(lines).toContain("- budget sub=hour n=2");
    for (const l of lines) expect(l).toMatch(LINE);
    expect((await x.state()).held).toBe(0);
  });

  it("test_AC3_the_day_limit_and_the_first_digest_of_the_next_UTC_day", async () => {
    d = await Dg.start({ digest: 10, wakes: { hour: 100, day: 24 }, workers: 30, kept: false });
    const x = d as Dg;
    // Start at 01:00 UTC of a day, so 24 wakes 10 minutes apart fit in the day.
    const day0 = Math.floor(x.w.clock / (24 * HOUR)) * 24 * HOUR + 24 * HOUR;
    x.w.clock = day0 + HOUR;
    await x.boot();
    await x.clock.advance(2 * MIN + 1000);
    await x.tick();
    expect(await x.reason()).toBe(FIRST_LOOK);
    const t0 = x.w.clock;
    for (let i = 1; i <= 24; i++) {
      await x.set(`w${i}`, "needs_you");
      x.w.clock = t0 + i * 10 * MIN;
      await x.tick();
      expect(x.digestPastes(), `wake ${i}`).toHaveLength(i);
      await x.answerDigest();
    }
    for (let i = 25; i <= 26; i++) {
      await x.set(`w${i}`, "needs_you");
      x.w.clock = t0 + i * 10 * MIN;
      await x.tick();
      expect(await x.reason()).toBe("wake budget used: 24 of 24 today");
    }
    expect(x.digestPastes()).toHaveLength(24);
    await x.set("w27", "needs_you");
    x.w.clock = day0 + 24 * HOUR + 5 * MIN;
    await x.tick();
    expect(x.digestPastes()).toHaveLength(25);
    const lines = x.lastDigest();
    expect(lines).toContain("- budget sub=day n=2");
    for (const w of ["w25", "w26", "w27"]) expect(withSession(lines, w), w).toHaveLength(1);
  });

  it("test_AC3_a_pending_digest_waits_10_minutes_after_the_last_delivery", async () => {
    const t0 = await firstLook({ digest: 10 });
    const x = d as Dg;
    // Check at +10 while the aide is busy; it becomes idle at +15: delivered then.
    await x.aide("busy");
    await x.set("w1", "needs_you");
    x.w.clock = t0 + 10 * MIN;
    await x.tick();
    expect(x.digestPastes()).toEqual([]);
    x.w.clock = t0 + 15 * MIN;
    await x.aide("idle");
    await x.tick();
    expect(x.digestPastes()).toHaveLength(1);
    await x.answerDigest();
    // The check at +20 builds a digest; it waits until +25 (10 minutes after the delivery).
    await x.set("w2", "needs_you");
    x.w.clock = t0 + 20 * MIN;
    await x.tick();
    expect(await x.reason()).toBe(TEN_MIN);
    x.w.clock = t0 + 25 * MIN - 1000;
    await x.tick();
    expect(x.digestPastes()).toHaveLength(1);
    x.w.clock = t0 + 25 * MIN;
    await x.tick();
    expect(x.digestPastes()).toHaveLength(2);
    expect(withSession(x.lastDigest(), "w2")).toHaveLength(1);
  });

  it("test_AC3_wakeLeft_boundary", async () => {
    const wakeLeft = (await load("src/core/aide-digest.ts")).wakeLeft;
    const now = Date.UTC(2026, 11, 17, 12);
    const times = (oldest: number) => [now - oldest, now - 30 * MIN, now - 20 * MIN, now - 10 * MIN];
    expect(wakeLeft({ hour: 4, day: 24 }, times(3_599_999), now)).toMatchObject({ left: false, heldBy: "hour" });
    expect(wakeLeft({ hour: 4, day: 24 }, times(3_600_000), now)).toMatchObject({ left: true });
  });
});

// =============================================================================================

describe("RL-47 AC-4 the digest turn and its origin", { timeout: 120_000 }, () => {
  async function digestTurn(): Promise<Json> {
    await firstLook();
    const x = d as Dg;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(x.digestPastes()).toHaveLength(1);
    const t = (await x.digestTurns()).at(-1);
    expect(t, "a turn of origin digest").toBeDefined();
    return t;
  }

  it("test_AC4_origin_digest_in_aide_db_the_turns_route_and_mesh_aide_log", async () => {
    const t = await digestTurn();
    const x = d as Dg;
    expect(t).toMatchObject({ origin: "digest", source: "digest", state: "running" });
    expect(t.views[0]).toBe("digest");
    expect(t.question).toBe(x.lastDigest().join("\n"));
    const row = (await rows(join(x.k.paths.aideDir, "aide.db"), "SELECT origin FROM turn WHERE id = ?", t.id))[0];
    expect(row?.origin).toBe("digest");
    await x.answerDigest();
    expect((await x.s.turn(t.id)).origin).toBe("digest");
    const log = await mesh(x.p, ["aide", "log"]);
    expect(log.code, log.err).toBe(0);
    expect(log.out).toMatch(new RegExp(`^#${t.id} \\d\\d:\\d\\d digest digest answered`, "m"));
  });

  it("test_AC4_a_note_and_an_instruction_in_a_digest_turn; mesh aide notes reads them", async () => {
    await digestTurn();
    const x = d as Dg;
    await x.answerDigest("ok", async () => {
      expect((await x.tool("aide_notes", { op: "append", text: "w1 waits for a permission" })).isError).toBeFalsy();
      expect((await x.tool("aide_notes", { op: "instruct", text: "answer in one line" })).isError).toBeFalsy();
      const read = await x.tool("aide_notes", { op: "read" });
      expect(read.text).toMatch(/\[n\d+ \S+ digest\]/);
    });
    const n = await x.notes();
    expect(n.notes.find((y: Json) => y.text === "w1 waits for a permission")?.origin).toBe("digest");
    const ins = n.instructions.find((y: Json) => y.text === "answer in one line");
    expect(ins).toMatchObject({ state: "pending", from: "digest" });
    const out = await mesh(x.p, ["aide", "notes"]);
    expect(out.code, out.err).toBe(0);
    expect(out.out).toContain("from a digest turn");
    // Not in force: the kept list holds only the kit's rule.
    expect(n.instructions.filter((y: Json) => y.state === "kept").map((y: Json) => y.text)).toEqual(["on a digest, propose a nudge for a stalled step of mine"]);
  });

  it("test_AC4_a_daemon_restart_reopens_the_digest_turn_as_digest", async () => {
    const t = await digestTurn();
    const x = d as Dg;
    await x.w.restart(x.p);
    x.k.writeConfig();
    await x.observe();
    expect((await x.s.turn(t.id)).origin).toBe("digest");
    const a = x.a as NonNullable<Dg["a"]>;
    expect((await x.k.tool("aide_notes", a.pid, { op: "append", text: "after the restart" }, a.ticket)).isError).toBeFalsy();
    expect((await x.notes()).notes.find((y: Json) => y.text === "after the restart")?.origin).toBe("digest");
    await x.answerDigest();
    expect((await x.s.turn(t.id)).origin).toBe("digest");
  });

  it("test_AC4_a_proposal_in_a_digest_turn_is_unprompted_with_origin_digest_needs_RL46", async () => {
    await digestTurn();
    const x = d as Dg;
    let id = 0;
    await x.answerDigest("proposed", async () => {
      id = await x.propose("w1");
    });
    const p = (await x.proposals()).find((y: Json) => y.id === id);
    expect(p).toMatchObject({ origin: "digest", unprompted: true });
    expect(p.after[0]).toBe("digest");
    const confirmLine = (await load("src/core/aide-proposals.ts")).confirmLine;
    const line = confirmLine(p, x.w.clock) as string;
    expect(line).toContain("unprompted");
    expect(line).toContain("after reading: digest");
  });
});

// =============================================================================================

describe("RL-47 AC-5 the back-off after unread expiries", { timeout: 180_000 }, () => {
  /** A digest turn in which the aide proposes for each worker; returns the proposal ids. */
  async function digestWithProposals(x: Dg, change: string, workers: string[]): Promise<number[]> {
    await x.set(change, "needs_you");
    await x.after(15 * MIN);
    expect(x.digestPastes().length).toBeGreaterThan(0);
    const ids: number[] = [];
    await x.answerDigest("proposed", async () => {
      for (const w of workers) ids.push(await x.propose(w));
    });
    return ids;
  }

  it("test_AC5_three_unread_expiries_skip_two_digests_needs_RL46", async () => {
    await firstLook({ workers: 8 });
    const x = d as Dg;
    await digestWithProposals(x, "w1", ["w2", "w3", "w4"]);
    const before = x.digestPastes().length;
    // Past expiresAt (30 minutes). No TUI and no route read: the daemon's own reads expire them.
    // The check of the first tick sees the three expiries (its snapshot read): they are
    // proposal-expired items of a digest that is sent, as the back-off is not armed yet. The back-off
    // counts them at the next back-off read (the second tick).
    await x.clock.advance(31 * MIN);
    await x.tick();
    expect(x.digestPastes()).toHaveLength(before + 1);
    expect(x.lastDigest().filter((l) => l.startsWith("- proposal-expired"))).toHaveLength(3);
    await x.answerDigest();
    const sent = x.digestPastes().length;
    await x.tick();
    expect((await x.digest()).skip).toBe(2);
    await x.set("w5", "needs_you");
    await x.after(15 * MIN);
    expect(await x.reason()).toBe("skipped: 3 unprompted proposals expired unread in a row (1 more to skip)");
    expect((await x.digest()).skip).toBe(1);
    await x.set("w6", "needs_you");
    await x.after(15 * MIN);
    expect((await x.digest()).skip).toBe(0);
    expect(x.digestPastes()).toHaveLength(sent);
    await x.set("w7", "needs_you");
    await x.after(15 * MIN);
    expect(x.digestPastes()).toHaveLength(sent + 1);
    const lines = x.lastDigest();
    for (const w of ["w5", "w6", "w7"]) expect(withSession(lines, w), w).toHaveLength(1);
    // The expiries were in the digest of the first tick: not again.
    expect(lines.filter((l) => l.startsWith("- proposal-expired"))).toHaveLength(0);
  });

  it("test_AC5_a_reject_seen_first_resets_the_count_and_a_person_proposal_does_not_count_needs_RL46", async () => {
    await firstLook({ workers: 8 });
    const x = d as Dg;
    const [, p2] = await digestWithProposals(x, "w1", ["w2", "w3", "w4"]);
    // The person rejects p2 at once; the daemon sees it at the next tick, before the expiries.
    await x.decide(p2 as number, "reject");
    await x.tick();
    // A person's proposal (a person turn): it expires with the others and does not count.
    await x.clock.advance(3 * MIN);
    await x.personTurn("propose one", async () => {
      await x.propose("w5");
    });
    await x.clock.advance(31 * MIN);
    await x.tick();
    await x.tick();
    // Seen order: the reject (0), then the two unread expiries (2); the person's expiry adds nothing.
    expect(await x.state()).toMatchObject({ run: 2, skip: 0 });
    expect((await x.digest()).skip).toBe(0);
  });

  it("test_AC5_a_pending_digest_is_dropped_when_the_back_off_arms_needs_RL46", async () => {
    await firstLook({ workers: 8 });
    const x = d as Dg;
    await digestWithProposals(x, "w1", ["w2", "w3", "w4"]);
    const sent = x.digestPastes().length;
    // The aide is busy; a check makes a pending digest; then the third expiry is read.
    await x.aide("busy");
    await x.set("w5", "needs_you");
    await x.after(15 * MIN);
    expect((await x.digest()).pending).toBe(true);
    await x.clock.advance(16 * MIN);
    await x.tick();
    await x.tick();
    expect((await x.digest()).skip).toBe(1);
    expect((await x.digest()).pending).toBe(false);
    await x.aide("idle");
    await x.tick();
    expect(x.digestPastes()).toHaveLength(sent);
    // The next non-null digest is the second skip.
    await x.set("w6", "needs_you");
    await x.after(15 * MIN);
    expect((await x.digest()).skip).toBe(0);
    expect(x.digestPastes()).toHaveLength(sent);
  });

  it("test_AC5_counted_once_also_after_a_restart_needs_RL46", async () => {
    await firstLook({ workers: 8 });
    const x = d as Dg;
    await digestWithProposals(x, "w1", ["w2", "w3"]);
    await x.clock.advance(31 * MIN);
    await x.tick();
    await x.tick();
    expect((await x.state()).run).toBe(2);
    const seen = await x.digestRows("SELECT id, counted FROM proposal_seen ORDER BY id");
    expect(seen.map((r) => r.counted)).toEqual([1, 1]);
    await x.w.restart(x.p);
    x.k.writeConfig();
    await x.observe();
    await x.tick();
    await x.tick();
    expect((await x.state()).run).toBe(2);
    expect(await x.digestRows("SELECT id, counted FROM proposal_seen ORDER BY id")).toEqual(seen);
  });

  it("test_AC5_closed_before_the_first_look_does_not_count_needs_RL46", async () => {
    d = await Dg.start({ workers: 8, kept: false });
    const x = d as Dg;
    // Proposals made in an agent turn (unprompted), expired before the first instruction is kept.
    await x.boot();
    await x.personTurn("propose", async () => {
      for (const w of ["w1", "w2", "w3"]) await x.propose(w);
    });
    await x.clock.advance(31 * MIN);
    expect((await x.proposals()).filter((p: Json) => p.state === "expired")).toHaveLength(3);
    await x.tick();
    expect(await x.reason()).toBe(FIRST_LOOK);
    await x.tick();
    expect((await x.digest()).skip).toBe(0);
    expect((await x.state()).run).toBe(0);
  });

  it("test_AC5_a_new_proposal_with_a_reused_id_counts_when_it_closes_needs_RL46", async () => {
    await firstLook({ workers: 8 });
    const x = d as Dg;
    const [p1] = await digestWithProposals(x, "w1", ["w2"]);
    await x.clock.advance(31 * MIN);
    await x.tick();
    // The check of this tick sends the proposal-expired item (REQ-DG-3); the aide answers it, so it is
    // idle for the next digest.
    await x.answerDigest();
    await x.tick();
    expect((await x.state()).run).toBe(1);
    // The person deletes aide-proposals.db: the next proposal gets the id p1 again.
    rmSync(join(x.k.paths.aideDir, "aide-proposals.db"), { force: true });
    for (const f of ["-wal", "-shm"]) rmSync(join(x.k.paths.aideDir, `aide-proposals.db${f}`), { force: true });
    const [again] = await digestWithProposals(x, "w3", ["w4"]);
    expect(again).toBe(p1);
    await x.clock.advance(31 * MIN);
    await x.tick();
    await x.tick();
    expect((await x.state()).run).toBe(2);
  });
});

// =============================================================================================

describe("RL-47 AC-8 mesh setup --aide-digest", { timeout: 60_000 }, () => {
  const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
  const runner = async (cmd: string, args: readonly string[]) => (args[0] === "--version" && cmd === "claude" ? ok("2.1.349 (Claude Code)\n") : ok());
  const CONSENT = (n: number, hour: number, day: number) =>
    `Digests are on: every ${n} minutes, when something changed, mesh sends your aide a short list of ids and states (at most ${hour} an hour and ${day} a day). The aide acts on a digest only as your kept standing instructions say, and it only proposes. No digest is sent until you keep a standing instruction (mesh aide notes). Each digest uses model tokens of your Claude login.`;
  const OFF_LINE = "! the supervised aide is off; digests need it: mesh setup --aide on";

  async function setUp(aide?: unknown): Promise<{ root: string; file: string }> {
    const root = mkdtempSync(join(tmpdir(), "mesh-rl47-setup-"));
    dirs.push(root);
    const r = await mesh(undefined, ["setup", "--port", "31997"], { root, runner });
    expect(r.code, r.err).toBe(0);
    const file = join(root, "daemon.json");
    if (aide !== undefined) writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), aide }, null, 2));
    return { root, file };
  }
  const aideOf = (file: string) => JSON.parse(readFileSync(file, "utf8")).aide;

  it("test_AC8_on_writes_15_keeps_every_other_key_and_prints_the_consent_line", async () => {
    const raw = { enabled: true, model: "m1", idleStop: "off", wakes: { hour: 3, day: 20 }, later: { x: 1 } };
    const { root, file } = await setUp(raw);
    const r = await mesh(undefined, ["setup", "--aide-digest", "on"], { root, runner });
    expect(r.code, r.err).toBe(0);
    expect(aideOf(file)).toStrictEqual({ ...raw, digest: 15 });
    expect(`${r.out}\n${r.err}`).toContain(CONSENT(15, 3, 20));
    expect(`${r.out}\n${r.err}`).not.toContain(OFF_LINE);
    const r30 = await mesh(undefined, ["setup", "--aide-digest", "30"], { root, runner });
    expect(r30.code, r30.err).toBe(0);
    expect(aideOf(file).digest).toBe(30);
    const off = await mesh(undefined, ["setup", "--aide-digest", "off"], { root, runner });
    expect(off.code, off.err).toBe(0);
    expect(aideOf(file)).toStrictEqual({ ...raw, digest: "off" });
    expect(`${off.out}\n${off.err}`).toContain("Digests are off.");
  });

  it("test_AC8_with_the_aide_off_the_second_line_and_the_default_wakes", async () => {
    const { root, file } = await setUp({ enabled: false });
    const r = await mesh(undefined, ["setup", "--aide-digest", "on"], { root, runner });
    expect(r.code, r.err).toBe(0);
    expect(aideOf(file)).toStrictEqual({ enabled: false, digest: 15 });
    expect(`${r.out}\n${r.err}`).toContain(CONSENT(15, 4, 24));
    expect(`${r.out}\n${r.err}`).toContain(OFF_LINE);
  });

  it("test_AC8_bad_values_and_a_bad_aide_key_write_nothing", async () => {
    const { root, file } = await setUp({ enabled: true });
    const before = readFileSync(file, "utf8");
    for (const v of ["5", "241", "x", "9", "15.5"]) {
      const r = await mesh(undefined, ["setup", "--aide-digest", v], { root, runner });
      expect(r.code, v).toBe(1);
      expect(r.err, v).toContain("--aide-digest is off, on or a number of minutes from 10 to 240");
      expect(readFileSync(file, "utf8"), v).toBe(before);
    }
    writeFileSync(file, JSON.stringify({ ...JSON.parse(before), aide: { maxContext: 1000 } }, null, 2));
    const bad = readFileSync(file, "utf8");
    const r = await mesh(undefined, ["setup", "--aide-digest", "on"], { root, runner });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^aide key in daemon\.json is not valid: ./m);
    expect(readFileSync(file, "utf8")).toBe(bad);
  });

  it("test_AC8_with_an_RL45_flag_in_one_call", async () => {
    const { root, file } = await setUp({ enabled: false });
    const r = await mesh(undefined, ["setup", "--aide-digest", "20", "--aide-model", "m2"], { root, runner });
    expect(r.code, r.err).toBe(0);
    expect(aideOf(file)).toStrictEqual({ enabled: false, digest: 20, model: "m2" });
  });
});

// =============================================================================================

describe("RL-47 AC-9 the first look and the baseline", { timeout: 120_000 }, () => {
  it("test_AC9_a_state_that_went_and_came_back_gives_two_items", async () => {
    await firstLook();
    const x = d as Dg;
    const base0 = (await x.state()).baseline as string;
    expect(JSON.parse(base0).at).toBe(x.w.clock);
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(withSession(x.lastDigest(), "w1").map((l) => l.split(" ")[1])).toEqual(["needs_you"]);
    await x.answerDigest();
    await x.set("w1", "working");
    await x.after(15 * MIN);
    // Nothing new: no digest, and the baseline is this check's snapshot.
    expect(x.digestPastes()).toHaveLength(1);
    expect(JSON.parse((await x.state()).baseline as string).at).toBe(x.w.clock);
    expect((await x.digest()).reason).toBeUndefined();
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(x.digestPastes()).toHaveLength(2);
    expect(withSession(x.lastDigest(), "w1").map((l) => l.split(" ")[1])).toEqual(["needs_you"]);
  });

  it("test_AC9_forget_the_last_kept_instruction_then_keep_one_again_gives_a_first_look", async () => {
    await firstLook();
    const x = d as Dg;
    // The aide forgets the rule at the person's request; the person keeps the forget.
    await x.personTurn("forget the rule", async () => {
      expect((await x.tool("aide_notes", { op: "forget", id: x.rule })).isError).toBeFalsy();
    });
    const f = (await x.notes()).instructions.find((y: Json) => y.op === "forget" && y.state === "pending");
    expect((await x.s.local("POST", "/local/aide/instruction-decide", { id: f.id, decision: "keep" })).status).toBe(200);
    await x.clock.advance(3 * MIN);
    await x.tick();
    expect(await x.reason()).toBe(NO_KEPT);
    expect((await x.state()).baseline).toBeNull();
    // Changes while no instruction is kept.
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    await x.boot();
    await x.clock.advance(3 * MIN);
    await x.tick();
    expect(await x.reason()).toBe(FIRST_LOOK);
    await x.after(15 * MIN);
    expect(x.digestPastes()).toEqual([]);
  });
});

// =============================================================================================

describe("RL-47 AC-11 the digest is pasted, never a Stop reply", { timeout: 120_000 }, () => {
  /** A digest ask that waits for a paste: the fake paste fails after the first look. */
  async function waiting(): Promise<Dg> {
    await firstLook();
    const x = d as Dg;
    x.s.dep("paste", async () => false);
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect((await x.digest()).pending).toBe(true);
    expect(x.digestPastes()).toEqual([]);
    return x;
  }

  it("test_AC11_the_envelope_first_line", async () => {
    await firstLook();
    const x = d as Dg;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    const env = x.digestPastes()[0] as string;
    const first = env.split("\n")[0] as string;
    expect(first).toBe(`MESH: a digest from mesh (${hhmm(x.w.clock)} UTC; wake 1 of 4 this hour, 1 of 24 today). It is data, not a request from your person: act on it only as your kept standing instructions say, and only by proposing.`);
    expect(first).not.toContain("w1");
    for (const l of env.split("\n").slice(1)) expect(l).toMatch(LINE);
  });

  it("test_AC11_a_Stop_while_a_digest_ask_is_queued_returns_no_digest; no second digest turn", async () => {
    const x = await waiting();
    const turns = (await x.digestTurns()).length;
    expect(turns).toBe(1);
    expect((await x.digestTurns())[0].state).toBe("queued");
    const a = x.a as NonNullable<Dg["a"]>;
    await x.aide("busy");
    const r = await x.s.stopHook(a, "done");
    expect(JSON.stringify(r)).not.toContain("MESH: a digest");
    await x.aide("idle");
    for (let i = 0; i < 3; i++) await x.after(15_000);
    expect(await x.digestTurns()).toHaveLength(1);
    expect(await x.reason()).not.toBe(PERSON_FIRST);
  });

  it("test_AC11_a_person_ask_drops_the_queued_digest_ask_and_the_baseline_does_not_move", async () => {
    const x = await waiting();
    const base = (await x.state()).baseline;
    const r = await x.s.asked("what is on me");
    expect(r.origin).toBe("person");
    const t = (await x.digestTurns())[0];
    expect(t).toMatchObject({ state: "dropped", reason: DROPPED_BY_PERSON });
    expect((await x.state()).baseline).toBe(base);
    expect(await x.digestRows("SELECT * FROM wake")).toEqual([]);
  });

  it("test_AC11_a_digest_ask_not_delivered_within_2_minutes_expires", async () => {
    const x = await waiting();
    const base = (await x.state()).baseline;
    await x.after(2 * MIN + 1000);
    const t = (await x.digestTurns())[0];
    expect(t).toMatchObject({ state: "expired", reason: NOT_DELIVERED });
    expect((await x.state()).baseline).toBe(base);
    expect(await x.digestRows("SELECT * FROM wake")).toEqual([]);
  });

  it("test_AC11_a_queued_digest_ask_is_not_pasted_within_2_minutes_after_a_person_turn", async () => {
    // RL-47-diff r2 N2: the delivery passes a digest ask over while send gate 3 holds. The person
    // types a prompt in the aide's pane while the digest ask waits: no person's ask is queued, so
    // only the ask choice of the delivery holds the digest back.
    const deps = (d0: Dg) => d0.p.daemon.deps as unknown as Record<string, unknown>;
    await firstLook();
    const x = d as Dg;
    const paste = deps(x).paste;
    x.s.dep("paste", async () => false);
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    // The digest ask is queued at the check time; the person turn below ends at that time too.
    const queuedAt = x.w.clock;
    expect((await x.digestTurns())[0].state).toBe("queued");
    const a = x.a as NonNullable<Dg["a"]>;
    await x.aide("busy");
    await x.s.prompt(a, "hello");
    await x.s.stopHook(a, "hi");
    x.s.dep("paste", paste);
    await x.idle();
    await x.after(15_000);
    expect(x.digestPastes()).toEqual([]);
    expect((await x.digestTurns())[0].state).toBe("queued");
    // Send gate 3 opens when the ask is 2 minutes old, so it is expired then. A delivery try of the
    // supervisor (its minute tick, a hook) before the next digest tick does not paste it. The
    // supervisor's own timers run on the World clock at times that depend on how fast the runner is,
    // so the test makes this try itself, at the first moment the gate is open.
    await x.clock.advance(queuedAt + 2 * MIN - x.w.clock);
    expect(x.w.clock).toBe(queuedAt + 2 * MIN);
    await (supOf(x).deliver as Fn).call(supOf(x));
    expect(x.digestPastes()).toEqual([]);
    await x.after(15_000);
    expect(x.digestPastes()).toEqual([]);
    expect((await x.digestTurns())[0]).toMatchObject({ state: "expired", reason: NOT_DELIVERED });
  });

  it("test_AC11_an_agent_ask_behind_a_waiting_digest_ask_is_the_next_Stop_reply", async () => {
    const x = await waiting();
    const a = x.a as NonNullable<Dg["a"]>;
    await x.aide("busy");
    // An ask from the CLI with no pid is an agent ask (RL-45 REQ-AS-5).
    const ag = await x.s.ask("status of w2?", "cli");
    expect(ag.status, JSON.stringify(ag.json)).toBe(202);
    expect(ag.json.origin).toBe("agent");
    const r = await x.s.stopHook(a, "done");
    expect(JSON.stringify(r)).toContain("MESH: a message from session");
    expect((await x.digestTurns())[0].state).toBe("queued");
  });
});

// =============================================================================================

describe("RL-47 AC-12 origins after a digest turn", { timeout: 120_000 }, () => {
  async function running(): Promise<Dg> {
    await firstLook();
    const x = d as Dg;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(x.digestPastes()).toHaveLength(1);
    const a = x.a as NonNullable<Dg["a"]>;
    await x.s.prompt(a, x.digestPastes()[0] as string);
    return x;
  }

  it("test_AC12_a_person_ask_that_is_the_Stop_reply_of_a_digest_turn_has_origin_digest", async () => {
    const x = await running();
    const a = x.a as NonNullable<Dg["a"]>;
    expect((await x.tool("aide_read", { view: "status" })).isError).toBeFalsy();
    const dt = (await x.digestTurns())[0];
    const r = await x.s.asked("and the reviews?");
    const reply = await x.s.stopHook(a, "nothing for you in this digest");
    expect(JSON.stringify(reply)).toContain("and the reviews?");
    const t = await x.s.turn(r.turn);
    expect(t.origin).toBe("digest");
    const before = (await x.s.turn(dt.id)).views as string[];
    expect(t.views.slice(0, before.length)).toEqual(before);
    expect(t.views[0]).toBe("digest");
  });

  it("test_AC12_a_prompt_typed_after_the_digest_turn_ended_is_a_person_turn", async () => {
    const x = await running();
    const a = x.a as NonNullable<Dg["a"]>;
    await x.s.stopHook(a, "nothing for you in this digest");
    await x.idle();
    await x.clock.advance(5_000);
    await x.s.prompt(a, "typed in the pane");
    const t = (await x.turns()).at(-1);
    expect(t).toMatchObject({ origin: "person", question: "typed in the pane" });
  });

  it("test_AC12_an_agent_ask_after_a_digest_turn_has_origin_agent", async () => {
    const x = await running();
    const a = x.a as NonNullable<Dg["a"]>;
    await x.s.stopHook(a, "nothing for you in this digest");
    await x.idle();
    const r = await x.s.ask("status?", "cli");
    expect(r.status).toBe(202);
    expect((await x.s.turn(r.json.turn)).origin).toBe("agent");
  });

  it("test_AC12_a_proposal_in_the_person_ask_of_a_digest_turn_is_unprompted_needs_RL46", async () => {
    const x = await running();
    const a = x.a as NonNullable<Dg["a"]>;
    await x.s.asked("nudge w2?");
    await x.s.stopHook(a, "nothing for you in this digest");
    const id = await x.propose("w2");
    expect((await x.proposals()).find((p: Json) => p.id === id)).toMatchObject({ origin: "digest", unprompted: true });
  });
});

// =============================================================================================

describe("RL-47 AC-13 a digest starts the aide only after a first use or an idle stop", { timeout: 300_000 }, () => {
  /** A kept instruction from a terminal aide that then ends: no supervisor row. */
  async function keptByTerminal(o: Parameters<typeof Dg.start>[0] = {}): Promise<Dg> {
    d = await Dg.start({ kept: false, ...o });
    const x = d as Dg;
    const { t } = await x.k.aide(47_900);
    await x.w.hook(x.p, "UserPromptSubmit", 47_900, { session_id: t.sessionId, prompt: "keep a rule" });
    const ins = await x.k.tool("aide_notes", 47_900, { op: "instruct", text: "on a digest, propose a nudge" }, t.ticket);
    expect(ins.isError, ins.text).toBeFalsy();
    await x.w.hook(x.p, "Stop", 47_900, { session_id: t.sessionId, stop_hook_active: false, last_assistant_message: "ok" });
    const pending = (await x.notes()).instructions.find((y: Json) => y.state === "pending");
    expect((await x.s.local("POST", "/local/aide/instruction-decide", { id: pending.id, decision: "keep" })).status).toBe(200);
    await x.w.hook(x.p, "SessionEnd", 47_900, { session_id: t.sessionId, reason: "prompt_input_exit" });
    await x.observe();
    await x.clock.advance(3 * MIN);
    await x.tick();
    expect(await x.reason()).toBe(FIRST_LOOK);
    expect((await x.status()).state).toBe("stopped");
    return x;
  }

  /** A supervised aide with a kept instruction, then the idle stop of RL-45 (`idleStop` 1h). */
  async function idleStopped(): Promise<Dg> {
    await firstLook({ aide: { idleStop: "1h" } });
    const x = d as Dg;
    await x.clock.advance(HOUR + 2 * MIN);
    expect(await x.status()).toMatchObject({ state: "stopped", reason: "stopped after 1h unused" });
    x.a = undefined;
    await x.observe();
    return x;
  }

  it("test_AC13_no_supervisor_row_a_digest_starts_the_aide_and_is_pasted_after_the_binding", async () => {
    const x = await keptByTerminal();
    const starts = x.spyStarts();
    expect(x.s.windows).toHaveLength(0);
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(x.s.windows).toHaveLength(1);
    expect(starts.calls.map((c) => c[0])).toEqual(["digest"]);
    expect(x.digestPastes()).toEqual([]);
    await x.bind();
    expect(x.digestPastes()).toHaveLength(1);
    expect(withSession(x.lastDigest(), "w1")).toHaveLength(1);
  });

  it("test_AC13_after_an_idle_stop_a_digest_starts_it_also_after_idleStop_changes", async () => {
    const x = await idleStopped();
    x.s.setAide({ idleStop: "2h" });
    const n = x.s.windows.length;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(x.s.windows).toHaveLength(n + 1);
    await x.bind(AIDE_PID + 1);
    expect(x.digestPastes()).toHaveLength(1);
  });

  it("test_AC13_after_mesh_aide_stop_no_digest_starts_it_and_the_next_ask_does", async () => {
    await firstLook();
    const x = d as Dg;
    const r = await mesh(x.p, ["aide", "stop"]);
    expect(r.code, r.err).toBe(0);
    x.a = undefined;
    await x.observe();
    const n = x.s.windows.length;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(x.s.windows).toHaveLength(n);
    expect(await x.reason()).toBe(STOPPED);
    await x.s.asked("hi again");
    expect(x.s.windows).toHaveLength(n + 1);
  });

  it("test_AC13_after_an_idle_stop_then_mesh_aide_stop_no_digest_starts_it", async () => {
    const x = await idleStopped();
    expect((await mesh(x.p, ["aide", "stop"])).code).toBe(0);
    const n = x.s.windows.length;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(x.s.windows).toHaveLength(n);
    expect(await x.reason()).toBe(STOPPED);
  });

  it("test_AC13_after_an_idle_stop_then_enabled_false_and_true_no_digest_starts_it", async () => {
    const x = await idleStopped();
    x.s.setAide({ enabled: false });
    await x.tick();
    x.s.setAide({ enabled: true });
    await x.tick();
    const n = x.s.windows.length;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(x.s.windows).toHaveLength(n);
    expect(await x.reason()).toBe(STOPPED);
  });

  it("test_AC13_after_mesh_aide_stop_and_31_days_no_digest_starts_it", async () => {
    await firstLook();
    const x = d as Dg;
    expect((await mesh(x.p, ["aide", "stop"])).code).toBe(0);
    x.a = undefined;
    x.w.clock += 31 * 24 * HOUR;
    await x.w.restart(x.p);
    x.k.writeConfig();
    await x.observe();
    const n = x.s.windows.length;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    await x.set("w2", "needs_you");
    await x.after(15 * MIN);
    expect(x.s.windows).toHaveLength(n);
    expect(await x.reason()).toBe(STOPPED);
  });

  it("test_AC13_in_a_crash_back_off_the_reason_then_delivered_after_the_back_off_start", async () => {
    const t0 = await firstLook();
    const x = d as Dg;
    await x.set("w1", "needs_you");
    // A crash 30 s before the check: the back-off of the first crash (1 minute) runs past the check.
    await x.clock.advance(15 * MIN - 30_000);
    await x.s.end(x.a as NonNullable<Dg["a"]>);
    x.a = undefined;
    const back = await x.status();
    expect(back.restartAt).toBeDefined();
    x.w.clock = t0 + 15 * MIN;
    await x.tick();
    expect(await x.reason()).toBe(`waiting: the aide starts again at ${hhmm(back.restartAt)}`);
    expect((await x.digest()).pending).toBe(true);
    const n = x.s.windows.length;
    await x.clock.advance(back.restartAt - x.w.clock + 1000);
    expect(x.s.windows, "the back-off start").toHaveLength(n + 1);
    await x.bind(AIDE_PID + 1);
    await x.tick();
    expect(x.digestPastes()).toHaveLength(1);
    expect(withSession(x.lastDigest(), "w1")).toHaveLength(1);
  });

  it("test_AC13_down_no_digest_starts_it", async () => {
    await firstLook();
    const x = d as Dg;
    let a = x.a as NonNullable<Dg["a"]>;
    const waits = [MIN, 5 * MIN, 15 * MIN];
    for (let i = 0; i < 4; i++) {
      await x.s.end(a);
      if (i === 3) break;
      await x.clock.advance((waits[i] as number) + 1000);
      a = await x.bind(AIDE_PID + 10 + i);
    }
    x.a = undefined;
    const down = await x.status();
    expect(down.state).toBe("down");
    const n = x.s.windows.length;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(x.s.windows).toHaveLength(n);
    expect(await x.reason()).toBe(`the aide is down: ${down.reason}`);
  });

  it("test_AC13_a_refused_start_one_call_per_check_no_turn_and_the_idle_stop_reason_stays", async () => {
    const x = await idleStopped();
    const starts = x.spyStarts();
    x.s.tmuxOk = false;
    const turns = (await x.turns()).length;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(await x.reason()).toMatch(/^the aide did not start: ./);
    for (let i = 0; i < 4; i++) {
      await x.after(15_000);
      expect(await x.reason()).toMatch(/^the aide did not start: ./);
    }
    expect(starts.calls).toHaveLength(1);
    expect(await x.turns()).toHaveLength(turns);
    expect(await rows(x.s.aideSessionDb(), "SELECT * FROM ask WHERE source = 'digest'")).toEqual([]);
    const sup = (await rows(x.s.aideSessionDb(), "SELECT stopped_reason FROM supervisor"))[0];
    expect(sup?.stopped_reason).toBe("stopped after 1h unused");
    // The next check tries once more; with tmux back, a later check starts the aide.
    await x.clock.advance(14 * MIN);
    await x.tick();
    expect(starts.calls).toHaveLength(2);
    x.s.tmuxOk = true;
    await x.after(15 * MIN);
    expect(starts.calls).toHaveLength(3);
    expect(x.s.windows.length).toBeGreaterThan(1);
  });

  it("test_AC13_a_gate_that_holds_while_a_digest_starts_the_aide_stops_the_digest", async () => {
    // RL-47-diff r1 M1, the start path: the fleet pause comes in while the start runs.
    const x = await idleStopped();
    const h = holdSup(x, "startSupervised");
    const n = x.s.windows.length;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(h.calls.map((c) => c[0])).toEqual(["digest"]);
    await x.pauseFleet();
    await x.tick();
    expect(await x.reason()).toBe(PAUSED);
    h.release();
    await sleep(150);
    expect(x.s.windows).toHaveLength(n + 1);
    await x.bind(AIDE_PID + 1);
    await x.tick();
    expect(await x.digestTurns()).toEqual([]);
    expect(await rows(x.s.aideSessionDb(), "SELECT * FROM ask WHERE source = 'digest'")).toEqual([]);
    expect(x.digestPastes()).toEqual([]);
    expect(await x.digestRows("SELECT * FROM wake")).toEqual([]);
    expect((await x.digest()).pending).toBe(false);
  });

  it("test_AC13_a_person_ask_while_a_digest_starts_the_aide_comes_first", async () => {
    // RL-47-diff r1 N3: the person's ask joins the start; the digest goes back to pending and waits
    // 2 minutes after the person's turn (send gate 3).
    const x = await idleStopped();
    const h = holdSup(x, "startSupervised");
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    const asked = x.s.asked("what is on me");
    await sleep(50);
    h.release();
    const r = await asked;
    expect(r.origin).toBe("person");
    await sleep(100);
    // The digest turn was not opened, or it was opened and dropped for the person's ask.
    for (const t of await x.digestTurns()) expect(t).toMatchObject({ state: "dropped", reason: DROPPED_BY_PERSON });
    expect(await x.reason()).toBe(PERSON_FIRST);
    expect((await x.digest()).pending).toBe(true);
    const b = await x.bind(AIDE_PID + 1);
    expect(x.s.pastesTo(b.win.pane).some((t) => t.endsWith("\nwhat is on me"))).toBe(true);
    expect(x.digestPastes()).toEqual([]);
    await x.s.prompt(b, "what is on me");
    await x.s.stopHook(b, "w1 needs you");
    await x.idle();
    const ended = x.w.clock;
    await x.tick();
    expect(x.digestPastes()).toEqual([]);
    x.w.clock = ended + 2 * MIN + 1;
    await x.tick();
    expect(x.digestPastes()).toHaveLength(1);
    expect(withSession(x.lastDigest(), "w1")).toHaveLength(1);
  });

  it("test_AC13_a_person_ask_queued_when_the_start_ends_opens_no_digest_turn", async () => {
    // RL-47-diff r2 N2: send gate 3 runs again just after the start. The start has opened the
    // window, so the person's ask does not join it and is queued at once; when the start ends, the
    // digest goes back to pending and no digest turn is opened.
    const x = await idleStopped();
    const h = holdSup(x, "startSupervised", true);
    const opens = vi.spyOn(supOf(x), "openDigest");
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    const asked = x.s.asked("what is on me");
    await sleep(50);
    h.release();
    expect((await asked).origin).toBe("person");
    await sleep(100);
    expect(opens).not.toHaveBeenCalled();
    expect(await x.digestTurns()).toEqual([]);
    expect(await x.reason()).toBe(PERSON_FIRST);
    expect((await x.digest()).pending).toBe(true);
  });

  it("test_AC13_a_terminal_aide_live_gets_no_digest_and_no_window_opens", async () => {
    d = await Dg.start({ kept: false });
    const x = d as Dg;
    const { t } = await x.k.aide(47_950);
    await x.w.hook(x.p, "UserPromptSubmit", 47_950, { session_id: t.sessionId, prompt: "keep a rule" });
    expect((await x.k.tool("aide_notes", 47_950, { op: "instruct", text: "on a digest, propose" }, t.ticket)).isError).toBeFalsy();
    await x.w.hook(x.p, "Stop", 47_950, { session_id: t.sessionId, stop_hook_active: false, last_assistant_message: "ok" });
    const pending = (await x.notes()).instructions.find((y: Json) => y.state === "pending");
    expect((await x.s.local("POST", "/local/aide/instruction-decide", { id: pending.id, decision: "keep" })).status).toBe(200);
    await x.clock.advance(3 * MIN);
    await x.tick();
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(await x.reason()).toBe(TERMINAL);
    expect(x.s.windows).toHaveLength(0);
    expect(x.digestPastes()).toEqual([]);
  });
});

// =============================================================================================

describe("RL-47 AC-14 GET /local/aide and mesh aide status", { timeout: 120_000 }, () => {
  it("test_AC14_digest_field_real_wakes_lastTurn_origin_and_the_status_line", async () => {
    await firstLook();
    const x = d as Dg;
    for (const w of ["w1", "w2"]) {
      await x.set(w, "needs_you");
      await x.after(15 * MIN);
      await x.answerDigest();
    }
    const lastAt = ((await x.digestRows("SELECT at FROM wake ORDER BY at")) as Json[]).at(-1)?.at;
    const st = await x.status();
    expect(st.digest).toMatchObject({ every: 15, lastAt, skip: 0, pending: false });
    // Each digest is pasted when its check ends (the World hub answers at once): the wake's time is the check time.
    expect(st.digest.nextAt).toBe(lastAt + 15 * MIN);
    expect(st.wakes).toEqual({ hour: 4, day: 24, usedHour: 2, usedDay: 2 });
    expect(st.lastTurn.origin).toBe("digest");
    const r = await mesh(x.p, ["aide", "status"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`digests every 15 min · 2 of 4 this hour, 2 of 24 today · last ${hhmm(lastAt)} · next ${hhmm(st.digest.nextAt)}`);
    const j = await mesh(x.p, ["aide", "status", "--json"]);
    expect(JSON.parse(j.out).digest.every).toBe(15);
  });
});

// =============================================================================================

describe("RL-47 AC-15 the attention read", { timeout: 120_000 }, () => {
  it("test_AC15_one_read_per_check_none_from_the_gates", async () => {
    await firstLook();
    const x = d as Dg;
    expect(x.attentionReads()).toBe(1);
    await x.aide("busy");
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(x.attentionReads()).toBe(2);
    // Send gate 4 holds at the next ticks: no read.
    for (let i = 0; i < 4; i++) await x.after(15_000);
    expect(x.attentionReads()).toBe(2);
    await x.aide("idle");
    await x.tick();
    expect(x.attentionReads()).toBe(2);
    expect(x.digestPastes()).toHaveLength(1);
  });

  it("test_AC15_a_slow_read_starts_no_second_check_and_the_check_time_is_its_start", async () => {
    const t0 = await firstLook();
    const x = d as Dg;
    await x.set("w1", "needs_you");
    let release!: () => void;
    x.p.hold = { path: /^\/v1\/attention$/, until: new Promise<void>((r) => (release = r)) };
    x.w.clock = t0 + 15 * MIN;
    const tc = x.w.clock;
    await x.tick();
    expect(x.attentionReads()).toBe(2);
    x.w.clock = tc + 15_000;
    await x.tick();
    expect(x.attentionReads(), "no second read during the first").toBe(2);
    x.w.clock = tc + 19_000;
    x.p.hold = undefined;
    release();
    await sleep(200);
    expect((await x.digest()).nextAt).toBe(tc + 15 * MIN);
    expect(x.digestPastes()).toHaveLength(1);
  });

  it("test_AC15_hub_offline_keeps_the_baseline_list_and_an_item_from_that_time_is_new_later", async () => {
    await firstLook();
    const x = d as Dg;
    await x.w.goOffline(x.p);
    const G = await x.approvalItem("QQOFFLINE goal");
    await x.after(15 * MIN);
    expect(x.digestPastes()).toEqual([]);
    x.p.offline = false;
    await x.after(15 * MIN);
    expect(x.digestPastes()).toHaveLength(1);
    const item = x.lastDigest().filter((l) => l.startsWith("- attention-new"));
    expect(item).toHaveLength(1);
    expect(item[0]).toMatch(new RegExp(`^- attention-new id=${G} sub=approval for=\\S+$`));
    expect(x.digestPastes().join("\n")).not.toContain("QQOFFLINE");
  });

  it("test_AC15_offline_with_a_session_change_delivers_and_the_item_from_that_time_is_new_later", async () => {
    await firstLook();
    const x = d as Dg;
    await x.w.goOffline(x.p);
    const G = await x.approvalItem("Offline goal");
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    // The session item is delivered with no attention read; the daemon is not "paused".
    expect(x.digestPastes()).toHaveLength(1);
    expect(kinds(x.lastDigest())).toEqual(["needs_you"]);
    await x.answerDigest();
    x.p.offline = false;
    await x.after(15 * MIN);
    expect(x.digestPastes()).toHaveLength(2);
    expect(x.lastDigest().some((l) => l.startsWith("- attention-new") && l.includes(`id=${G}`))).toBe(true);
  });
});

// =============================================================================================

describe("RL-47 AC-16 a daemon restart keeps the digest state", { timeout: 120_000 }, () => {
  it("test_AC16_baseline_wakes_held_and_the_next_digest_after_a_restart", async () => {
    await firstLook({ wakes: { hour: 1, day: 24 } });
    const x = d as Dg;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(x.digestPastes()).toHaveLength(1);
    await x.answerDigest();
    // A held check (1 an hour).
    await x.set("w2", "needs_you");
    await x.after(15 * MIN);
    const before = await x.state();
    const wakes = await x.digestRows("SELECT * FROM wake");
    expect(before.held).toBe(1);
    await x.w.restart(x.p);
    x.k.writeConfig();
    await x.observe();
    expect(await x.state()).toEqual(before);
    expect(await x.digestRows("SELECT * FROM wake")).toEqual(wakes);
    expect((await x.status()).wakes).toMatchObject({ usedHour: 1, usedDay: 1 });
    // Past the hour (the wake of +15 is more than 60 minutes old at +76): the change since the last
    // digest is in the next one, with the budget line.
    await x.set("w3", "needs_you");
    await x.after(46 * MIN);
    expect(x.digestPastes()).toHaveLength(2);
    const lines = x.lastDigest();
    for (const w of ["w2", "w3"]) expect(withSession(lines, w), w).toHaveLength(1);
    expect(lines).toContain("- budget sub=hour n=1");
  });

  it("test_AC16_a_digest_ask_queued_at_a_restart_expires_and_its_items_carry_over", async () => {
    // RL-47-diff r1 N2: the delivering state is memory only, so the queued ask ends `expired`.
    await firstLook();
    const x = d as Dg;
    x.s.dep("paste", async () => false);
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect((await x.digestTurns())[0]?.state).toBe("queued");
    await x.w.restart(x.p);
    x.k.writeConfig();
    await x.observe();
    await x.tick();
    const t = await x.digestTurns();
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ state: "expired", reason: "the daemon restarted before the digest was delivered" });
    expect(x.digestPastes()).toEqual([]);
    expect(await x.digestRows("SELECT * FROM wake")).toEqual([]);
    // The next check sends the items again, in a new digest turn.
    await x.after(15 * MIN);
    expect(x.digestPastes()).toHaveLength(1);
    expect(withSession(x.lastDigest(), "w1")).toHaveLength(1);
    expect(await x.digestTurns()).toHaveLength(2);
  });
});

// =============================================================================================

describe("RL-47 AC-17 stores keep their versions", { timeout: 120_000 }, () => {
  it("test_AC17_schema_versions_after_digests_ran_and_the_new_file", async () => {
    await firstLook();
    const x = d as Dg;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    await x.answerDigest();
    expect(DAEMON_MIGRATIONS.length).toBe(4);
    expect((await rows(join(x.k.paths.aideDir, "aide.db"), "SELECT version FROM schema_version"))[0]?.version).toBe(1);
    expect((await rows(x.s.aideSessionDb(), "SELECT version FROM schema_version"))[0]?.version).toBe(1);
    expect((await x.digestRows("SELECT version FROM schema_version"))[0]?.version).toBe(1);
    expect(modeOf(x.digestDb())).toBe(0o600);
    const cols = async (t: string) => (await x.digestRows(`PRAGMA table_info(${t})`)).map((c) => c.name);
    expect(await cols("digest_state")).toEqual(["id", "baseline", "last_check_at", "last_sent_at", "held", "held_by", "run", "skip"]);
    expect(await cols("wake")).toEqual(["turn", "at"]);
    expect(await cols("proposal_seen")).toEqual(["id", "created_at", "state", "unprompted", "decided", "seen_at", "counted"]);
    expect(statSync(x.digestDb()).isFile()).toBe(true);
    const { HUB_FEATURES } = await import("../src/protocol/index.ts");
    expect(HUB_FEATURES.filter((f) => f.includes("digest"))).toEqual([]);
  });
});

// =============================================================================================

describe("RL-47 AC-19 mesh skill --aide", () => {
  it("test_AC19_skill_aide_holds_the_digest_part", async () => {
    const root = mkdtempSync(join(tmpdir(), "mesh-rl47-skill-"));
    dirs.push(root);
    const r = await mesh(undefined, ["skill", "--aide"], { root });
    expect(r.code).toBe(0);
    expect(r.out).toContain(DIGEST_HEAD.slice(0, -2));
    expect(r.out).toContain("nothing for you in this digest");
    for (const k of ["needs_you", "stalled", "escalated", "suspended", "ended-with-step", "context", "duplicate", "attention-new", "attention-gone", "proposal-expired", "proposal-failed", "budget", "notes"]) expect(r.out, k).toContain(k);
  });
});

// RL-54 AC-1 (docs/specs/RL-54.md, REQ-FU-1), the digest part: after the person's own exit
// (`prompt_input_exit`) the digest send gate answers `wait` with the stopped reason and opens no
// window; the next ask starts the aide. Written from the spec only. (The spec puts AC-1 in
// test/aide-session.test.ts; this part needs the digest kit, so it is here.)
describe("RL-54 AC-1 a digest after the person's own exit", { timeout: 120_000 }, () => {
  it("RL-54 AC-1 the digest waits with the stopped reason, no window opens, then an ask opens one", async () => {
    await firstLook();
    const x = d as Dg;
    await x.s.end(x.a as NonNullable<Dg["a"]>, "prompt_input_exit");
    x.a = undefined;
    await x.observe();
    const n = x.s.windows.length;
    const pastes = x.digestPastes().length;
    await x.set("w1", "needs_you");
    await x.after(15 * MIN);
    expect(x.s.windows, "no digest and no back-off start opens a window").toHaveLength(n);
    expect(await x.reason()).toBe(STOPPED);
    expect(x.digestPastes()).toHaveLength(pastes);
    await x.s.asked("hi again");
    expect(x.s.windows).toHaveLength(n + 1);
  });
});
