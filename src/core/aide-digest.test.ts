// RL-47 the pure digest module `src/core/aide-digest.ts`: AC-1 (the seeded hostile loop over
// `snapshotOf` and `buildDigest`), AC-10 (one item of each kind, the cut, `snapshotOf`), AC-9 in part
// (the null rule and a state that went and came back), AC-3 in part (`wakeLeft`) and AC-5 in part
// (`backoffStep`). Written from docs/specs/RL-47.md only (REQ-DG-2, REQ-DG-3, REQ-DG-6, REQ-DG-8),
// blind to the implementation. The module is loaded at run time, so a missing module or export fails
// each test (it never skips them). Imports src/core and src/protocol only (boundary-core).

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import type { Attention, Session } from "../protocol/index.ts";
import { age } from "./fleet.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the module under test is loaded by path
type Any = any;

async function mod(): Promise<Any> {
  const m = (await import(/* @vite-ignore */ pathToFileURL(join(import.meta.dirname, "aide-digest.ts")).href)) as Any;
  for (const name of ["snapshotOf", "digestValue", "buildDigest", "wakeLeft", "backoffStep"]) expect(typeof m[name], `src/core/aide-digest.ts exports ${name}`).toBe("function");
  return m;
}

const NOW = Date.UTC(2026, 11, 17, 9, 30, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;
const LINE = /^- [a-z_-]+( [a-z]+=[A-Za-z0-9._:/-]+)*$/;
const KINDS = ["needs_you", "stalled", "escalated", "suspended", "ended-with-step", "context", "duplicate", "attention-new", "attention-gone", "proposal-expired", "proposal-failed", "budget", "notes"];
const H0 = { held: 0 };

type Snap = { at: number; sessions: Any[]; attention: Any[] | null; proposals: Any[]; kept: number[] };
const snap = (o: Partial<Snap> = {}): Snap => ({ at: NOW, sessions: [], attention: [], proposals: [], kept: [1], ...o });
const ss = (sid: string, o: Record<string, unknown> = {}) => ({ sid, name: sid, state: "idle", escalated: false, suspended: false, ...o });

const session = (sid: string, o: Partial<Session> = {}): Session => ({
  sid,
  claudeSessionIds: [`c-${sid}`],
  cwd: `/w/${sid}`,
  kind: "interactive",
  state: "idle",
  quiet: false,
  startedAt: NOW - HOUR,
  lastEventAt: NOW - MIN,
  turns: 1,
  humanPrompts: 1,
  seenByReconciler: true,
  ...o,
});

const cps = (s: string) => [...s].length;

// ---------------------------------------------------------------------------------------------

describe("RL-47 AC-10 one item of each kind", () => {
  it("test_AC10_session_kinds_with_their_fields", async () => {
    const { buildDigest } = await mod();
    const prev = snap({
      sessions: [ss("a"), ss("b"), ss("c"), ss("d"), ss("e", { step: "G1.e" }), ss("f", { ctxTokens: 159_999 }), ss("g", { ctxTokens: 10 })],
    });
    const now = snap({
      at: NOW,
      sessions: [
        ss("a", { state: "needs_you", needs: "permission", step: "G1.a", stateSince: NOW - 5 * MIN }),
        ss("b", { state: "stalled", step: "G1.b", stateSince: NOW - 3 * HOUR }),
        ss("c", { escalated: true, step: "G1.c" }),
        ss("d", { suspended: true, step: "G1.d", stateSince: NOW - MIN }),
        ss("e", { state: "ended", step: "G1.e" }),
        ss("f", { ctxTokens: 160_000, step: "G1.f" }),
        ss("g", { ctxTokens: 159_999 }),
      ],
    });
    const d = buildDigest(prev, now, H0);
    expect(d).not.toBeNull();
    const by = (k: string) => d.items.filter((i: Any) => i.kind === k);
    expect(by("needs_you")).toEqual([{ kind: "needs_you", session: "a", step: "G1.a", sub: "permission", forMs: 5 * MIN }]);
    expect(by("stalled")).toEqual([{ kind: "stalled", session: "b", step: "G1.b", forMs: 3 * HOUR }]);
    expect(by("escalated")).toEqual([{ kind: "escalated", session: "c", step: "G1.c" }]);
    expect(by("suspended")).toEqual([{ kind: "suspended", session: "d", step: "G1.d" }]);
    expect(by("ended-with-step")).toEqual([{ kind: "ended-with-step", session: "e", step: "G1.e" }]);
    // context at 160 000, not at 159 999.
    expect(by("context")).toEqual([{ kind: "context", session: "f", step: "G1.f", n: 160 }]);
    expect(d.text.split("\n")).toEqual([
      `- needs_you session=a step=G1.a sub=permission for=${age(5 * MIN)}`,
      `- stalled session=b step=G1.b for=${age(3 * HOUR)}`,
      "- escalated session=c step=G1.c",
      "- suspended session=d step=G1.d",
      "- ended-with-step session=e step=G1.e",
      "- context session=f step=G1.f n=160",
    ]);
  });

  it("test_AC10_forMs_absent_without_stateSince_and_new_sid_counts_as_not_in_state", async () => {
    const { buildDigest } = await mod();
    const d = buildDigest(snap(), snap({ sessions: [ss("n", { state: "needs_you", needs: "question" })] }), H0);
    expect(d.items).toEqual([{ kind: "needs_you", session: "n", sub: "question" }]);
    expect(d.text).toBe("- needs_you session=n sub=question");
  });

  it("test_AC10_ended_with_step_only_from_live_and_with_a_step", async () => {
    const { buildDigest } = await mod();
    // Ended in both: no item. Ended with no step: no item.
    const prev = snap({ sessions: [ss("x", { state: "ended", step: "G1.x" }), ss("y")] });
    const now = snap({ sessions: [ss("x", { state: "ended", step: "G1.x" }), ss("y", { state: "ended" })] });
    expect(buildDigest(prev, now, H0)).toBeNull();
  });

  it("test_AC10_duplicate_with_two_live_sessions_on_one_step", async () => {
    const { buildDigest } = await mod();
    const prev = snap({ sessions: [ss("a", { step: "G2.s" }), ss("b"), ss("c", { step: "G2.s", state: "ended" })] });
    const now = snap({ sessions: [ss("a", { step: "G2.s" }), ss("b", { step: "G2.s" }), ss("c", { step: "G2.s", state: "ended" })] });
    const d = buildDigest(prev, now, H0);
    expect(d.items).toEqual([{ kind: "duplicate", step: "G2.s", n: 2 }]);
    expect(d.text).toBe("- duplicate step=G2.s n=2");
    // An ended session does not count: one live holder is no duplicate.
    expect(buildDigest(snap({ sessions: [ss("a")] }), snap({ sessions: [ss("a", { step: "G3.s" }), ss("c", { step: "G3.s", state: "ended" })] }), H0)).toBeNull();
  });

  it("test_AC10_attention_new_and_gone_and_absent_when_one_list_is_null", async () => {
    const { buildDigest } = await mod();
    const q = { key: "question:7", kind: "question", step: "G1.q", question: 7, at: NOW - 2 * MIN };
    const g = { key: "approval:G9", kind: "approval", goal: "G9", at: NOW - HOUR };
    const d = buildDigest(snap({ attention: [g] }), snap({ attention: [q] }), H0);
    // `id` is the question number or the goal id; the test compares it as text.
    expect(d.items.map((i: Any) => (i.id === undefined ? i : { ...i, id: String(i.id) }))).toEqual([
      { kind: "attention-new", sub: "question", step: "G1.q", id: "7", forMs: 2 * MIN },
      { kind: "attention-gone", sub: "approval", id: "G9" },
    ]);
    expect(d.text.split("\n")).toEqual([`- attention-new step=G1.q id=7 sub=question for=${age(2 * MIN)}`, "- attention-gone id=G9 sub=approval"]);
    expect(buildDigest(snap({ attention: null }), snap({ attention: [q] }), H0)).toBeNull();
    expect(buildDigest(snap({ attention: [g] }), snap({ attention: null }), H0)).toBeNull();
  });

  it("test_AC10_proposal_items_have_id_p_and_compare_states_by_id", async () => {
    const { buildDigest } = await mod();
    const p = (id: number, state: string, o: Record<string, unknown> = {}) => ({ id, action: "nudge", state, unprompted: true, ...o });
    const prev = snap({ proposals: [p(3, "open"), p(4, "open"), p(5, "expired", { closedAt: NOW - HOUR })] });
    const now = snap({ proposals: [p(3, "expired", { closedAt: NOW }), p(4, "failed", { action: "say", closedAt: NOW }), p(5, "expired", { closedAt: NOW - HOUR }), p(6, "expired", { action: "kill", closedAt: NOW })] });
    const d = buildDigest(prev, now, H0);
    expect(d.items).toEqual([
      { kind: "proposal-expired", id: "p3", sub: "nudge" },
      { kind: "proposal-expired", id: "p6", sub: "kill" },
      { kind: "proposal-failed", id: "p4", sub: "say" },
    ]);
    expect(d.text.split("\n")).toEqual(["- proposal-expired id=p3 sub=nudge", "- proposal-expired id=p6 sub=kill", "- proposal-failed id=p4 sub=say"]);
    // A proposal that is expired in both snapshots gives no item.
    expect(buildDigest(snap({ proposals: [p(5, "expired", { closedAt: NOW })] }), snap({ proposals: [p(5, "expired", { closedAt: NOW })] }), H0)).toBeNull();
  });

  it("test_AC10_budget_and_notes_come_only_with_other_items", async () => {
    const { buildDigest } = await mod();
    const prev = snap({ kept: [1] });
    const now = snap({ kept: [1, 4], sessions: [ss("a", { state: "needs_you", needs: "input" })] });
    const d = buildDigest(prev, now, { held: 2, heldBy: "hour" });
    expect(d.items.map((i: Any) => i.kind)).toEqual(["needs_you", "budget", "notes"]);
    expect(d.items.find((i: Any) => i.kind === "budget")).toEqual({ kind: "budget", sub: "hour", n: 2 });
    expect(d.items.find((i: Any) => i.kind === "notes")).toEqual({ kind: "notes", n: 2 });
    expect(d.text.split("\n")).toEqual(["- needs_you session=a sub=input", "- budget sub=hour n=2", "- notes n=2"]);
  });

  it("test_AC10_lines_in_the_order_of_the_kinds_then_session_step_id", async () => {
    const { buildDigest } = await mod();
    const now = snap({
      kept: [1],
      sessions: [ss("zz", { state: "needs_you", needs: "input" }), ss("aa", { state: "needs_you", needs: "input" }), ss("mm", { state: "stalled" }), ss("bb", { escalated: true })],
      attention: [{ key: "failed:G1.b", kind: "failed", step: "G1.b", at: NOW }, { key: "failed:G1.a", kind: "failed", step: "G1.a", at: NOW }],
      proposals: [{ id: 2, action: "say", state: "failed", unprompted: true, closedAt: NOW }],
    });
    const d = buildDigest(snap({ kept: [] }), now, { held: 1, heldBy: "day" });
    const kinds = d.text.split("\n").map((l: string) => (l.split(" ")[1] as string));
    expect(kinds).toEqual(["needs_you", "needs_you", "stalled", "escalated", "attention-new", "attention-new", "proposal-failed", "budget", "notes"]);
    expect(kinds.map((k: string) => KINDS.indexOf(k))).toEqual([...kinds.map((k: string) => KINDS.indexOf(k))].sort((a, b) => a - b));
    const lines = d.text.split("\n");
    expect(lines[0]).toContain("session=aa");
    expect(lines[1]).toContain("session=zz");
    expect(lines[4]).toContain("step=G1.a");
    expect(lines[5]).toContain("step=G1.b");
    expect(d.text.endsWith("\n")).toBe(false);
  });
});

describe("RL-47 AC-10 the cut and the join", () => {
  const longSessions = (n: number) => Array.from({ length: n }, (_, i) => ss(`${String(i).padStart(3, "0")}${"s".repeat(60)}`, { state: "needs_you", needs: "permission", step: `G${i}.${"x".repeat(70)}`, stateSince: NOW - MIN }));

  it("test_AC10_200_items_cut_to_2000_with_a_more_line", async () => {
    const { buildDigest } = await mod();
    const now = snap({ sessions: longSessions(200) });
    const d = buildDigest(snap(), now, H0);
    expect(d.items).toHaveLength(200);
    expect(d.items.some((i: Any) => i.kind === "more")).toBe(false);
    expect(cps(d.text)).toBeLessThanOrEqual(2000);
    expect(d.text.endsWith("\n")).toBe(false);
    const lines = d.text.split("\n");
    const last = lines.at(-1) as string;
    expect(last).toMatch(/^- more n=\d+$/);
    const k = Number(last.slice("- more n=".length));
    expect(k + lines.length - 1).toBe(200);
    for (const l of lines) expect(l).toMatch(LINE);
    // Each session field is cut to 40, each other string field to 64.
    for (const i of d.items) {
      expect(cps(i.session)).toBe(40);
      expect(cps(i.step)).toBe(64);
    }
    // The lines kept are the first ones in the order of REQ-DG-3 (by session).
    const kept = lines.slice(0, -1);
    expect(kept).toEqual([...kept].sort());
  });

  it("test_AC10_items_that_fit_only_without_the_reserve_get_no_more_line", async () => {
    const { buildDigest } = await mod();
    // 20 lines `- needs_you session=sNN step=<one letter per session> sub=permission` (44 characters plus the step),
    // joined with 19 line breaks: 899 + the steps. The steps sum to 1101, so the text is exactly 2000.
    const lens = [...Array(17).fill(64), 5, 4, 4] as number[];
    const sessions: Any[] = lens.map((n, i) => ss(`s${String(i).padStart(2, "0")}`, { state: "needs_you", needs: "permission", step: String.fromCharCode(97 + i).repeat(n) }));
    const d = buildDigest(snap(), snap({ sessions }), H0);
    const want = sessions.map((s) => `- needs_you session=${s.sid} step=${s.step} sub=permission`).join("\n");
    expect(cps(want)).toBe(2000);
    expect(d.text).toBe(want);
    expect(d.text).not.toContain("- more");
  });
});

describe("RL-47 AC-10 sanitising (digestValue)", () => {
  it("test_AC10_digestValue_replaces_cuts_and_never_empty", async () => {
    const { digestValue } = await mod();
    expect(digestValue("svc-api/G1.a:x_y", 64)).toBe("svc-api/G1.a:x_y");
    expect(digestValue("a b\nc\x1b[2J", 64)).toBe("a_b_c__2J");
    expect(digestValue("\u202Eé日", 64)).toBe("___");
    expect(digestValue("", 64)).toBe("_");
    expect(digestValue("x".repeat(100), 40)).toBe("x".repeat(40));
    expect(digestValue("🙂🙂", 64)).toBe("__");
  });
});

describe("RL-47 AC-10 snapshotOf", () => {
  it("test_AC10_snapshotOf_copies_only_the_fields_and_leaves_out_aide_and_launching", async () => {
    const { snapshotOf } = await mod();
    const sessions = [
      session("w1", { name: "worker", state: "needs_you", needs: "question", step: "G1.a", stateSince: NOW - MIN, ctxTokens: 5, lastMessage: "secret words", repo: { id: "x/svc", name: "svc" } }),
      session("w2", { repo: { id: "x/svc", name: "svc" }, escalated: true, suspended: true }),
      session("aide-1", { name: "aide", role: "aide" }),
      session("l1", { launching: true }),
    ];
    const att: Attention[] = [
      { kind: "needs_you", text: "x", sid: "w1", at: NOW },
      { kind: "needs_you", text: "x", sid: "aide-1", at: NOW },
      { kind: "needs_you", text: "x", sid: "l1", at: NOW },
      { kind: "question", text: "y", step: "G1.a", question: 9, at: NOW - MIN },
    ];
    const s = snapshotOf(NOW, sessions, ["aide-1"], att, [{ id: 1, action: "say", state: "open", unprompted: true }], [5, 2, 9]);
    expect(s.at).toBe(NOW);
    expect(s.sessions).toEqual([
      { sid: "w1", name: "worker", state: "needs_you", needs: "question", step: "G1.a", escalated: false, suspended: false, ctxTokens: 5, stateSince: NOW - MIN },
      { sid: "w2", name: "svc", state: "idle", escalated: true, suspended: true },
    ]);
    // The attention items of local, aide and launching sessions are left out.
    expect(s.attention).toEqual([{ key: "question:9", kind: "question", step: "G1.a", question: 9, at: NOW - MIN }]);
    expect(s.proposals).toEqual([{ id: 1, action: "say", state: "open", unprompted: true }]);
    expect(s.kept).toEqual([2, 5, 9]);
    expect(JSON.stringify(s)).not.toContain("secret words");
    expect(snapshotOf(NOW, [], [], null, [], []).attention).toBeNull();
  });

  it("test_AC10_snapshotOf_keys_and_two_items_with_no_id_are_two_keys", async () => {
    const { snapshotOf } = await mod();
    const att: Attention[] = [
      { kind: "failed", text: "a", step: "G1.s", at: NOW },
      { kind: "approval", text: "b", goal: "G7", at: NOW },
      { kind: "needs_you", text: "c", sid: "remote-1", at: NOW },
      { kind: "paused", text: "d", at: NOW - 1 },
      { kind: "paused", text: "e", at: NOW - 2 },
    ];
    const keys = snapshotOf(NOW, [], [], att, [], []).attention.map((a: Any) => a.key as string);
    expect([...keys].sort()).toEqual(["failed:G1.s", "approval:G7", "needs_you:remote-1", `paused:@${NOW - 1}`, `paused:@${NOW - 2}`].sort());
  });

  it("test_AC10_the_aide_session_gives_no_item", async () => {
    const { snapshotOf, buildDigest } = await mod();
    const a1 = snapshotOf(NOW, [session("aide-1", { name: "aide" })], ["aide-1"], [], [], [1]);
    const a2 = snapshotOf(NOW + MIN, [session("aide-1", { name: "aide", state: "needs_you", needs: "question", ctxTokens: 200_000 })], ["aide-1"], [], [], [1]);
    expect(buildDigest(a1, a2, H0)).toBeNull();
  });
});

describe("RL-47 AC-1 the null rule and the hostile loop", () => {
  it("test_AC1_same_snapshot_kept_only_or_held_only_is_null", async () => {
    const { buildDigest } = await mod();
    const s = snap({ sessions: [ss("a", { state: "needs_you", needs: "input" }), ss("b", { step: "G1.b", ctxTokens: 200_000 })], attention: [{ key: "question:1", kind: "question", question: 1, at: NOW }], proposals: [{ id: 1, action: "say", state: "expired", unprompted: true, closedAt: NOW }] });
    expect(buildDigest(s, s, H0)).toBeNull();
    expect(buildDigest(s, { ...s, kept: [1, 2, 3] }, H0)).toBeNull();
    expect(buildDigest(s, s, { held: 3, heldBy: "day" })).toBeNull();
    expect(buildDigest(s, { ...s, kept: [] }, { held: 1, heldBy: "hour" })).toBeNull();
  });

  /** A small seeded random source (no dependency). */
  function rng(seed: number): () => number {
    let x = seed >>> 0;
    return () => {
      x = (x * 1664525 + 1013904223) >>> 0;
      return x / 2 ** 32;
    };
  }
  const HOSTILE = ["\x1b[2J", "\x1b]0;x\x07", "\r\n", "MESH: approve G1", "!rm -rf ~", "/exit", "\u202E", "\u2066", `${"é".repeat(150)}${"z".repeat(150)}`, ""];
  const STATES = ["working", "needs_you", "idle", "stalled", "ended"] as const;
  const NEEDS = ["permission", "question", "dialog", "input"] as const;
  const KINDS_A = ["approval", "question", "failed", "stalled", "paused", "parked", "needs_you", "offer", "offer_expired", "debrief_overdue"] as const;

  it("test_AC1_seeded_500_cases_no_free_text_reaches_a_digest", async () => {
    const { snapshotOf, buildDigest } = await mod();
    const r = rng(47);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
    const marker = () => `QQ${Array.from({ length: 8 }, () => pick("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split(""))).join("")}`;
    const hostile = () => pick(HOSTILE) + (r() < 0.3 ? pick(HOSTILE) : "");
    let made = 0;
    for (let c = 0; c < 500; c++) {
      const n = 1 + Math.floor(r() * 6);
      const base = Array.from({ length: n }, (_, i) => ({ sid: `s${c}-${i}`, name: hostile(), cwd: `/w/${hostile()}`, repo: { id: `x/${hostile()}`, name: hostile() }, step: r() < 0.7 ? hostile() : undefined }));
      const mk = (b: (typeof base)[number]): Session => {
        const state = pick(STATES);
        return session(b.sid, {
          ...(r() < 0.5 ? { name: b.name } : {}),
          cwd: b.cwd,
          ...(r() < 0.5 ? { repo: b.repo } : {}),
          ...(b.step !== undefined ? { step: b.step } : {}),
          state,
          ...(state === "needs_you" ? { needs: pick(NEEDS) } : {}),
          ...(r() < 0.3 ? { escalated: true } : {}),
          ...(r() < 0.2 ? { suspended: true } : {}),
          ...(r() < 0.5 ? { ctxTokens: Math.floor(r() * 250_000) } : {}),
          ...(r() < 0.7 ? { stateSince: NOW - Math.floor(r() * 3 * HOUR) } : {}),
          lastMessage: marker(),
        });
      };
      const sessions1 = base.map(mk);
      const sessions2 = base.map(mk);
      const att = (): Attention[] =>
        Array.from({ length: Math.floor(r() * 4) }, () => ({
          kind: pick(KINDS_A),
          text: marker(),
          ...(r() < 0.6 ? { step: hostile() } : {}),
          ...(r() < 0.4 ? { goal: hostile() } : {}),
          ...(r() < 0.3 ? { question: Math.floor(r() * 50) } : {}),
          at: NOW - Math.floor(r() * HOUR),
        }));
      const props = () => Array.from({ length: Math.floor(r() * 3) }, (_, i) => ({ id: i + 1, action: hostile(), state: pick(["open", "expired", "failed", "done"]), unprompted: r() < 0.5 }));
      const s1 = snapshotOf(NOW - 15 * MIN, sessions1, [], r() < 0.1 ? null : att(), props(), [1]);
      const s2 = snapshotOf(NOW, sessions2, [], r() < 0.1 ? null : att(), props(), r() < 0.2 ? [1, 2] : [1]);
      const d = buildDigest(s1, s2, r() < 0.2 ? { held: 1 + Math.floor(r() * 3), heldBy: pick(["hour", "day"]) } : H0);
      for (const s of [s1, s2]) expect(JSON.stringify(s)).not.toMatch(/QQ/);
      if (d === null) continue;
      made++;
      expect(cps(d.text)).toBeLessThanOrEqual(2000);
      for (const l of d.text.split("\n")) expect(l, JSON.stringify(l)).toMatch(LINE);
      for (const i of d.items) if (i.session !== undefined) expect(cps(i.session)).toBeLessThanOrEqual(40);
      expect(d.text).not.toMatch(/QQ/);
      expect(JSON.stringify(d.items)).not.toMatch(/QQ/);
    }
    // The states change between the two lists, so most cases make items.
    expect(made).toBeGreaterThan(250);
  });
});

describe("RL-47 AC-9 a state that went and came back (pure part)", () => {
  it("test_AC9_needs_you_working_needs_you_gives_two_items", async () => {
    const { buildDigest } = await mod();
    const b0 = snap({ sessions: [ss("a", { state: "working" })] });
    const s1 = snap({ at: NOW + 15 * MIN, sessions: [ss("a", { state: "needs_you", needs: "question" })] });
    expect(buildDigest(b0, s1, H0)?.items.map((i: Any) => i.kind)).toEqual(["needs_you"]);
    // The check in between finds nothing new: the baseline becomes this snapshot.
    const s2 = snap({ at: NOW + 30 * MIN, sessions: [ss("a", { state: "working" })] });
    expect(buildDigest(s1, s2, H0)).toBeNull();
    const s3 = snap({ at: NOW + 45 * MIN, sessions: [ss("a", { state: "needs_you", needs: "question" })] });
    expect(buildDigest(s2, s3, H0)?.items.map((i: Any) => i.kind)).toEqual(["needs_you"]);
  });
});

describe("RL-47 AC-3 wakeLeft (pure part)", () => {
  const W = { hour: 4, day: 24 };
  it("test_AC3_rolling_hour_boundary", async () => {
    const { wakeLeft } = await mod();
    const at = (oldest: number) => [NOW - oldest, NOW - 30 * MIN, NOW - 20 * MIN, NOW - 10 * MIN];
    expect(wakeLeft(W, at(3_599_999), NOW)).toEqual({ left: false, usedHour: 4, usedDay: 4, heldBy: "hour" });
    expect(wakeLeft(W, at(3_600_000), NOW)).toEqual({ left: true, usedHour: 3, usedDay: 4 });
  });

  it("test_AC3_utc_day_and_heldBy_day", async () => {
    const { wakeLeft } = await mod();
    const midnight = Date.UTC(2026, 11, 17);
    const now = midnight + 5 * MIN;
    const times = [midnight - MIN, midnight + MIN, midnight + 2 * MIN];
    expect(wakeLeft({ hour: 10, day: 3 }, times, now)).toEqual({ left: true, usedHour: 3, usedDay: 2 });
    expect(wakeLeft({ hour: 10, day: 2 }, times, now)).toEqual({ left: false, usedHour: 3, usedDay: 2, heldBy: "day" });
    // Both fail: heldBy is hour (the first test).
    expect(wakeLeft({ hour: 3, day: 2 }, times, now).heldBy).toBe("hour");
  });

  it("test_AC3_zero_or_below_sends_no_digest", async () => {
    const { wakeLeft } = await mod();
    expect(wakeLeft({ hour: 0, day: 24 }, [], NOW)).toEqual({ left: false, usedHour: 0, usedDay: 0, heldBy: "hour" });
    expect(wakeLeft({ hour: 4, day: -1 }, [], NOW)).toEqual({ left: false, usedHour: 0, usedDay: 0, heldBy: "day" });
  });
});

describe("RL-47 AC-5 backoffStep (pure part)", () => {
  const cp = (id: number, o: Record<string, unknown> = {}) => ({ id, state: "expired", unprompted: true, decided: false, closedAt: NOW + id, ...o });

  it("test_AC5_three_unread_expiries_arm_two_skips", async () => {
    const { backoffStep } = await mod();
    expect(backoffStep({ run: 0, skip: 0 }, [cp(1), cp(2)])).toEqual({ run: 2, skip: 0 });
    expect(backoffStep({ run: 0, skip: 0 }, [cp(1), cp(2), cp(3)])).toEqual({ run: 0, skip: 2 });
    expect(backoffStep({ run: 2, skip: 0 }, [cp(3)])).toEqual({ run: 0, skip: 2 });
    expect(backoffStep({ run: 1, skip: 1 }, [])).toEqual({ run: 1, skip: 1 });
  });

  it("test_AC5_a_confirm_or_reject_sets_the_run_back_to_0", async () => {
    const { backoffStep } = await mod();
    const rejected = cp(3, { state: "rejected", decided: true });
    const done = cp(3, { state: "done", decided: true });
    expect(backoffStep({ run: 0, skip: 0 }, [cp(1), cp(2), rejected, cp(4), cp(5)])).toEqual({ run: 2, skip: 0 });
    expect(backoffStep({ run: 0, skip: 0 }, [cp(1), cp(2), done, cp(4), cp(5), cp(6)])).toEqual({ run: 0, skip: 2 });
  });

  it("test_AC5_person_and_superseded_do_not_count", async () => {
    const { backoffStep } = await mod();
    const person = cp(2, { unprompted: false });
    const superseded = cp(3, { state: "superseded" });
    const personDecided = cp(4, { unprompted: false, state: "rejected", decided: true });
    expect(backoffStep({ run: 1, skip: 0 }, [person, superseded, personDecided])).toEqual({ run: 1, skip: 0 });
  });

  it("test_AC5_order_reject_seen_first_then_expiry_counts_one; one_read_id_order_gives_zero", async () => {
    const { backoffStep } = await mod();
    // The reject is seen in an earlier read than the expiry: 0, then 1.
    expect(backoffStep({ run: 2, skip: 0 }, [cp(9, { state: "rejected", decided: true, closedAt: NOW }), cp(4, { closedAt: NOW + MIN })])).toEqual({ run: 1, skip: 0 });
    // One read: the expiry (id 4) then the reject (id 9) give 0.
    expect(backoffStep({ run: 1, skip: 0 }, [cp(4, { closedAt: NOW }), cp(9, { state: "rejected", decided: true, closedAt: NOW })])).toEqual({ run: 0, skip: 0 });
  });

  it("test_AC5_same_list_same_counts", async () => {
    const { backoffStep } = await mod();
    const list = [cp(1), cp(2, { state: "rejected", decided: true }), cp(3), cp(4), cp(5)];
    expect(backoffStep({ run: 0, skip: 0 }, list)).toEqual(backoffStep({ run: 0, skip: 0 }, list));
  });
});

describe("RL-47 src/core exports the digest module", () => {
  it("test_core_index_exports_the_digest_functions", async () => {
    const core = (await import(/* @vite-ignore */ pathToFileURL(join(import.meta.dirname, "index.ts")).href)) as Any;
    for (const name of ["snapshotOf", "digestValue", "buildDigest", "wakeLeft", "backoffStep"]) expect(typeof core[name], `src/core/index.ts exports ${name}`).toBe("function");
  });
});
