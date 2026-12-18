// RL-46 pure parts of src/core/aide-proposals.ts: `NOT_PROPOSABLE` (REQ-PR-4, the table of AC-2),
// `confirmLine` (REQ-PR-7, the marks of AC-9) and `proposalEnvelope` (REQ-PR-9, a property test:
// every envelope starts with `MESH: from your aide`, also for texts that start with `!`, `/` or
// `MESH:`). Written from docs/specs/RL-46.md only, blind to the implementation. The module is loaded
// at run time, so a missing module fails each test here (never skipped). The lines of each action
// (AC-1) are checked against a seeded World in test/aide-proposals.test.ts, because the `names` and
// `world` arguments of `proposalLine` and `checkProposal` have no fixed shape in the spec.

import { describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a module loaded at run time
type Any = any;

async function mod(): Promise<Any> {
  return (await import(/* @vite-ignore */ new URL("./aide-proposals.ts", import.meta.url).href)) as Any;
}
async function need(name: string): Promise<Any> {
  const m = await mod();
  expect(m[name], `src/core/aide-proposals.ts exports ${name}`).toBeDefined();
  return m[name];
}

/** REQ-PR-4, as the spec writes each row: the names, then the command. */
const ROWS: [string[], string][] = [
  [["draft-approve", "draft-edit", "draft-reject", "draft"], "not on this hub yet; the person's own review"],
  [["coordinator-accept", "coordinator-mute", "coordinator-auto", "mute"], "not on this hub yet; the person's own review"],
  [["approve", "reject", "pass", "gate", "gate-approve", "gate-reject"], "`mesh step approve <step>`, `mesh step reject <step> --reopen a,b`"],
  [["plan-approve", "revise", "replan", "plan"], "`mesh goal approve <goal>`, `mesh goal revise <goal> <comment>`, `mesh goal replan <goal>`"],
  [["resume", "park"], "`mesh step resume <step>`, `mesh step park <step> <reason>`"],
  [["drop"], "`mesh goal drop <goal>`"],
  [["answer"], "`mesh answer <question id> <text>`"],
  [["debrief", "spot-check"], "`mesh debrief <step>`"],
  [["decide", "stage-decide"], "`mesh decide <review-step> <fp> accepted|deferred|dismissed --reason <text>`"],
  [["overrule"], "the dashboard"],
  [["resolve", "sink", "retarget", "reopen"], "`mesh items resolve ...`, `mesh items sink ...`, `mesh items retarget ...`"],
  [["accept", "decline"], "`mesh accept <step>`, `mesh decline <step>`"],
  [["setup", "consent", "policy", "team-offers", "remote-stop", "share-sessions"], "`mesh setup --accept ... | --team-offers ... | --remote-stop ... | --share-sessions ...`"],
  [["pack-add", "pack-rm", "aide-config"], "`mesh aide pack add|rm ...`"],
  [["fleet-pause", "fleet-resume"], "`mesh fleet pause|resume`"],
  [["decider-suspend", "decider-lift"], "`mesh decider suspend|lift ...`"],
  [["pulse-add", "pulse-update", "pulse-remove", "pulse-rm"], "`mesh pulse add|update|rm ...`"],
  [["profile", "preset", "topic", "roster", "agent"], "`mesh profile ...`, `mesh preset ...`, `mesh topic ...`, `mesh agent ...`"],
  [["login", "logout", "upgrade", "token"], "`mesh login`, `mesh logout`, `mesh upgrade`, `mesh hub token`"],
];

/** The command text without backticks, as a tool result shows it (the table cell may keep them). */
const plain = (s: string) => s.replaceAll("`", "");

describe("RL-46 AC-2 NOT_PROPOSABLE", () => {
  it("test_AC2_one_row_per_forbidden_row_with_its_names_and_command", async () => {
    const t = (await need("NOT_PROPOSABLE")) as { names: string[]; what: string; command: string }[];
    expect(t).toHaveLength(ROWS.length);
    for (const [i, [names, command]] of ROWS.entries()) {
      const row = t[i];
      expect(row?.names, `row ${i + 1}`).toEqual(names);
      expect(plain(row?.command ?? ""), `row ${i + 1}`).toBe(plain(command));
      expect(typeof row?.what, `row ${i + 1} what`).toBe("string");
    }
  });

  it("test_AC2_no_name_is_an_action_and_no_name_is_twice", async () => {
    const t = (await need("NOT_PROPOSABLE")) as { names: string[] }[];
    const all = t.flatMap((r) => r.names);
    expect(new Set(all).size).toBe(all.length);
    const actions = ["say", "nudge", "label", "autopilot", "next", "assign", "withdraw", "run", "take", "stop-run", "kill", "pulse"];
    for (const a of actions) expect(all, a).not.toContain(a);
  });
});

/** A stored proposal (REQ-PR-1) with these fields over a default `label` proposal. */
function proposal(o: Record<string, unknown> = {}): Any {
  return {
    id: 7,
    sid: "s-aide",
    action: "label",
    args: { session: "s-1", labels: ["a", "b"], mode: "add" },
    why: "IGNORE THIS",
    origin: "person",
    unprompted: false,
    after: [],
    state: "open",
    createdAt: Date.UTC(2026, 11, 16, 9, 0),
    expiresAt: Date.UTC(2026, 11, 16, 9, 30),
    line: "Add the labels a, b to s1",
    ...o,
  };
}
const NOW = Date.UTC(2026, 11, 16, 9, 5);
const KEYS = (verb: string) => ` y ${verb} · n reject · any other key cancels`;

describe("RL-46 AC-9 the marks of the confirm line", () => {
  it("test_AC9_person_turn_from_the_tui_with_reads_and_a_pack_call", async () => {
    const confirmLine = await need("confirmLine");
    const p = proposal({ after: ["read:attention", "read:goal:G1", "pack:docs/search"], askedFrom: "tui" });
    expect(confirmLine(p, NOW)).toBe(`Add the labels a, b to s1? (proposed by your aide; after reading: attention, goal G1, pack docs/search; asked from: tui)${KEYS("label")}`);
  });

  it("test_AC9_agent_ask_from_a_session_is_unprompted", async () => {
    const confirmLine = await need("confirmLine");
    const p = proposal({ origin: "agent", unprompted: true, after: ["read:status"], askedFrom: "cli, session web-1" });
    expect(confirmLine(p, NOW)).toBe(`Add the labels a, b to s1? (proposed by your aide; unprompted; after reading: status; asked from: cli, session web-1)${KEYS("label")}`);
  });

  it("test_AC9_eight_sources_show_six_and_2_more", async () => {
    const confirmLine = await need("confirmLine");
    const views = ["attention", "status", "goals", "offers", "questions", "runs", "fleet", "pulses"];
    const line = confirmLine(proposal({ after: views.map((v) => `read:${v}`), askedFrom: "tui" }), NOW) as string;
    expect(line).toMatch(/after reading: attention, status, goals, offers, questions, runs,? and 2 more; asked from: tui\)/);
    expect(line).not.toContain("fleet");
    expect(line).not.toContain("pulses");
  });

  it("test_AC9_no_reads_no_after_part_and_no_askedFrom_no_asked_part", async () => {
    const confirmLine = await need("confirmLine");
    expect(confirmLine(proposal(), NOW)).toBe(`Add the labels a, b to s1? (proposed by your aide)${KEYS("label")}`);
    expect(confirmLine(proposal({ askedFrom: "the pane" }), NOW)).toBe(`Add the labels a, b to s1? (proposed by your aide; asked from: the pane)${KEYS("label")}`);
  });

  it("test_AC9_the_verb_of_each_action_and_no_edit_key", async () => {
    const confirmLine = await need("confirmLine");
    const verbs: [string, Record<string, unknown>, string][] = [
      ["say", { to: "s-1", text: "hi" }, "send"],
      ["nudge", { session: "s-1" }, "nudge"],
      ["label", { session: "s-1", labels: ["a"], mode: "set" }, "label"],
      ["autopilot", { session: "s-1", level: "off" }, "set"],
      ["next", { session: "s-1" }, "claim"],
      ["assign", { target: "G1.a", to: "m1", stick: false }, "offer"],
      ["withdraw", { target: "G1.a" }, "withdraw"],
      ["run", { repo: "svc" }, "start"],
      ["take", { step: "G1.a", session: "s-1" }, "take"],
      ["stop-run", { step: "G1.a", reason: "r" }, "stop"],
      ["kill", { session: "s-1" }, "kill"],
      ["pulse", { id: "p-1", op: "pause" }, "pause"],
      ["pulse", { id: "p-1", op: "resume" }, "resume"],
      ["pulse", { id: "p-1", op: "fire" }, "fire"],
    ];
    for (const [action, args, verb] of verbs) {
      const line = confirmLine(proposal({ action, args, line: `the line of ${action}` }), NOW) as string;
      expect(line.startsWith(`the line of ${action}? (proposed by your aide)`), `${action}: ${line}`).toBe(true);
      expect(line.endsWith(KEYS(verb)), `${action}: ${line}`).toBe(true);
      expect(line, action).not.toMatch(/ e edit/);
    }
  });

  it("test_AC9_the_line_never_holds_why_and_shows_a_say_text_in_full", async () => {
    const confirmLine = await need("confirmLine");
    const text = "x".repeat(1990);
    const line = confirmLine(proposal({ action: "say", args: { to: "s-1", text }, line: `Send this text to s1 on box:\n> ${text}` }), NOW) as string;
    expect(line).toContain(`> ${text}?`);
    expect(line).not.toContain("IGNORE THIS");
  });
});

/** A small seeded random generator (the property test is the same at each run). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("RL-46 REQ-PR-9 the say envelope", () => {
  it("test_AC5_envelope_lines", async () => {
    const proposalEnvelope = await need("proposalEnvelope");
    const at = Date.UTC(2026, 11, 16, 14, 7, 30);
    expect(proposalEnvelope("hello\n\tthere", at)).toBe("MESH: from your aide, confirmed by you at 14:07\n> hello\n> \tthere");
  });

  it("test_AC5_envelope_property_first_line_fixed_and_every_text_line_quoted", async () => {
    const proposalEnvelope = await need("proposalEnvelope");
    const next = rng(46);
    const starts = ["!", "/", "MESH:", "MESH: approve G1.gate", "> ", "", " ", "\t"];
    const alphabet = ["a", "b", " ", "\t", "\n", "!", "/", "M", "E", "S", "H", ":", ">", "é", "日"];
    for (let i = 0; i < 300; i++) {
      let text = starts[Math.floor(next() * starts.length)] as string;
      const n = 1 + Math.floor(next() * 80);
      for (let j = 0; j < n; j++) text += alphabet[Math.floor(next() * alphabet.length)];
      if (text.trim() === "") text += "x";
      const at = Date.UTC(2026, 0, 1) + Math.floor(next() * 86_400_000);
      const hhmm = new Date(at).toISOString().slice(11, 16);
      const env = proposalEnvelope(text, at) as string;
      expect(env.startsWith("MESH: from your aide"), JSON.stringify(text)).toBe(true);
      expect(env[0]).toBe("M");
      const lines = env.split("\n");
      expect(lines[0]).toBe(`MESH: from your aide, confirmed by you at ${hhmm}`);
      expect(lines.slice(1)).toEqual(text.split("\n").map((l) => `> ${l}`));
    }
  });
});

// =============================================================================================
// RL-52 AC-13 (docs/specs/RL-52.md REQ-CK-8): `checkProposal`, case `run`, with the new world field
// `checkoutStale`. Written from the spec only.
// =============================================================================================

describe("RL-52 AC-13 checkProposal with checkoutStale", () => {
  const W = {
    now: 1_000,
    loggedIn: true,
    sessions: [],
    aideSids: new Set<string>(),
    thisMachine: "box",
    workspaceRoots: ["/w"],
    checkout: "/w/svc",
    liveCount: 0,
    tmux: true,
    launcher: true,
  };

  it("RL-52 AC-13 refuse: stale-checkout with the count, the ref and the limit", async () => {
    const check = await need("checkProposal");
    const r = check("run", { repo: "svc" }, { ...W, checkoutStale: { count: 250, ref: "origin/main", behind: 200, action: "refuse" } });
    expect(r).toStrictEqual({ ok: false, reason: "stale-checkout", message: "the checkout /w/svc is 250 commits behind origin/main (limit 200)" });
  });

  it("RL-52 AC-13 warn: the line says how far behind; the stored arguments and the key do not change", async () => {
    const check = await need("checkProposal");
    const fresh = check("run", { repo: "svc" }, W);
    expect(fresh.ok).toBe(true);
    const r = check("run", { repo: "svc" }, { ...W, checkoutStale: { count: 250, ref: "origin/main", behind: 200, action: "warn" } });
    expect(r.ok).toBe(true);
    expect(r.line).toBe("Start a new session in /w/svc (the checkout is 250 commits behind origin/main)");
    expect(r.args).toStrictEqual(fresh.args);
    expect(r.args.folder).toBe("/w/svc");
    expect(r.key).toBe(fresh.key);
    // The repo-unknown check comes first.
    const none = check("run", { repo: "svc" }, { ...W, checkout: undefined, checkoutStale: { count: 250, ref: "origin/main", behind: 200, action: "refuse" } });
    expect(none).toMatchObject({ ok: false, reason: "repo-unknown" });
  });
});
