import { describe, expect, it } from "vitest";
import { renderFleet } from "../../core/index.ts";
import { stripUnsafe, type FleetMachine, type FleetSession, type FleetView, type Session } from "../../protocol/index.ts";
import * as coreModule from "../../core/index.ts";
import type { AideInstruction, AideNotes, AideProposal, AideTurn, AideView } from "../client.ts";
import { textWidth } from "./columns.ts";
import { age, AIDE_FOOTER, AIDE_NO_TURNS, AIDE_NOTICE, aideHeaderPart, aideLayout, aideStateLine, cleanLines, CONFIRM_MAX_LINES, confirmFits, confirmLines, confirmTooLongText, GROUP_ORDER, panelHeader, groupOf, instructionConfirmText, orderedProposals, promptLine, proposalConfirmLines, proposalOutcome, proposalPages, proposalRow, renderAide, wrapText, type AideFrame, loginCase, loginNotice, MACHINES_FOOTER, noticeCase, OFFERS_FOOTER, ordered, PULSES_FOOTER, render, renderGoals, renderLoading, renderMachines, renderOffers, renderPulses, updateNotice, useColor } from "./render.ts";
import * as renderModule from "./render.ts";
import { keyLines } from "./overlays.ts";
import { createTheme } from "./theme.ts";
import { guardWidth, headCounts, hintLine, listHeadLine, listHints, type HintContext } from "./render.ts";
import { firstFolderRow, NEW_FOOTER, newPanelRows, renderNewSession, tildePath, type NewPanelState } from "./render.ts";

const NOW = 10_000_000;
const base = (sid: string, over: Partial<Session>): Session => ({
  sid,
  claudeSessionIds: [`c-${sid}`],
  cwd: `/w/${sid}`,
  kind: "interactive",
  state: "idle",
  quiet: false,
  startedAt: NOW - 3_600_000,
  lastEventAt: NOW - 60_000,
  turns: 3,
  humanPrompts: 2,
  seenByReconciler: true,
  ...over,
});

const sessions: Session[] = [
  base("a", { repo: { id: "x/frr-dplane-ovs", name: "frr-dplane-ovs" }, state: "needs_you", needs: "permission", lastStopAt: NOW - 120_000, pane: "%3" }),
  base("b", { repo: { id: "x/vpc-node-agent", name: "vpc-node-agent" }, state: "needs_you", needs: "question", lastMessage: "Keep the v4 fallback on by default?", lastStopAt: NOW - 360_000 }),
  base("c", { repo: { id: "x/proto-defs", name: "proto-defs" }, state: "working", turns: 14, lastTurnStartAt: NOW - 180_000, lastEventAt: NOW - 5_000 }),
  base("d", { repo: { id: "x/rust-ovs", name: "rust-ovs" }, state: "working", quiet: true, transcriptMtime: NOW - 25 * 60_000, lastEventAt: NOW - 25 * 60_000 }),
  base("e", { name: "docs-bg", kind: "background", bgId: "93474861", state: "idle", lastMessage: "Docs updated.", lastStopAt: NOW - 30_000 }),
  base("f", { state: "ended", endedReason: "prompt_input_exit", endedAt: NOW - 1000 }),
];

describe("render", () => {
  it("groups and orders sessions", () => {
    expect(ordered(sessions).map((s) => `${groupOf(s)}:${s.sid}`)).toEqual([
      "NEEDS YOU:a",
      "NEEDS YOU:b",
      "WORKING:c",
      "STALLED / QUIET:d",
      "IDLE:e",
      "ENDED:f",
    ]);
  });

  it("renders the list (snapshot)", () => {
    const lines = render({
      sessions,
      messages: [{ id: 1, sid: "c", text: "hi", state: "pending", createdAt: NOW }],
      selected: "b",
      now: NOW,
      width: 100,
      height: 24,
      header: "mesh 0.0.0 · ariel",
      color: false,
    });
    expect(lines.join("\n")).toMatchSnapshot();
  });

  it("shows windows waiting to start and sessions that started before mesh", () => {
    const lines = render({
      sessions: [
        base("t", { name: "mesh-try·G1.design", launching: true, state: "needs_you", needs: "dialog", turns: 0, lastEventAt: NOW - 20_000 }),
        base("s", { name: "web", launching: true, state: "working", turns: 0, lastEventAt: NOW - 3_000 }),
        // Seen only by the reconciler: started 10 days ago, transcript written 2 minutes ago.
        base("p", { name: "old", state: "working", turns: 0, startedAt: NOW - 864_000_000, lastEventAt: NOW - 864_000_000, transcriptMtime: NOW - 120_000 }),
        base("i", { name: "old-idle", state: "idle", turns: 0, lastEventAt: NOW - 864_000_000, transcriptMtime: NOW - 300_000 }),
      ],
      messages: [],
      now: NOW,
      width: 120,
      height: 20,
      header: "mesh",
      color: false,
    });
    const row = (name: string) => lines.find((l) => l.includes(name)) ?? "";
    expect(row("mesh-try")).toContain("accept Claude's folder trust prompt");
    expect(row(" web ")).toContain("starting Claude…");
    expect(row(" old ")).toContain("started before mesh setup");
    expect(row(" old ").trimEnd().endsWith("2m")).toBe(true);
    expect(row("old-idle").trimEnd().endsWith("5m")).toBe(true);
  });

  it("shows the say prompt and status, and an empty state", () => {
    const lines = render({
      sessions: [],
      messages: [],
      now: NOW,
      width: 80,
      height: 10,
      header: "mesh",
      status: "message queued",
      input: { label: "say to x: ", value: "hello" },
      color: false,
    });
    expect(lines.join("\n")).toContain("No Claude Code sessions yet");
    expect(lines.at(-2)).toBe("say to x: hello▌");
    expect(lines.at(-1)?.trim()).toBe("message queued");
    expect(lines).toHaveLength(10);
  });

  it.each([
    [5_000, "5s"],
    [90_000, "2m"],
    [3 * 3_600_000, "3h"],
    [72 * 3_600_000, "3d"],
  ])("age(%d) = %s", (ms, text) => {
    expect(age(ms)).toBe(text);
  });
});

// AC-22 (MM-1): the "My machines" panel.
describe("AC-22 renderMachines", () => {
  const now = 1_000_000_000_000;
  const session = (sid: string, over: Partial<FleetSession> = {}): FleetSession => ({ sid, machine: "m-x", user: "bob", state: "idle", lastEventAt: now - 60_000, ...over });
  const machine = (id: string, over: Partial<FleetMachine> = {}): FleetMachine => ({
    id,
    hostname: `host-${id}`,
    online: true,
    lastSeen: now - 5_000,
    counts: {},
    share: "me",
    repos: [],
    labels: [],
    current: false,
    sessions: [],
    ...over,
  });
  const here = machine("m-0000000a", { hostname: "bob-here", nickname: "here", current: true, sessions: [session("s-here", { repo: "alpha", name: "local-work" })] });
  const other = machine("m-0000000b", { hostname: "bob-desk", nickname: "desk", sessions: [session("s-desk", { repo: "beta", name: "remote-work", step: "G2.api" })] });
  const fleet = (machines: FleetMachine[]): FleetView => ({ now, user: { id: "bob", name: "bob", roles: ["member"] }, machines });
  const FOOTER = "m back to sessions · g goals · details: mesh machines";
  // eslint-disable-next-line no-control-regex -- ANSI escapes
  const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

  it("test_AC22_first_lines", () => {
    const lines = renderMachines(fleet([here, other]), { width: 100, height: 20, header: "mesh 0.1.9 · bob" });
    expect(stripAnsi(lines[0] ?? "").trimEnd()).toBe("mesh 0.1.9 · bob");
    expect(stripAnsi(lines[1] ?? "").trim()).toBe("");
    expect(stripAnsi(lines[2] ?? "").trimEnd()).toBe("MY MACHINES");
  });

  it("test_AC22_skips_current", () => {
    const f = fleet([here, other]);
    const lines = renderMachines(f, { width: 120, height: 20, header: "mesh" }).map((l) => stripAnsi(l).trimEnd());
    const text = lines.join("\n");
    expect(text).not.toContain("bob-here");
    expect(text).not.toContain("local-work");
    expect(text).toContain("bob-desk");
    expect(text).toContain("remote-work");
    // The other machine's lines are renderFleet's, each indented by two spaces.
    const expected = renderFleet(f, { skipCurrent: true })
      .split("\n")
      .map((l) => (l ? `  ${l}` : l));
    const start = lines.indexOf(expected[0] as string);
    expect(start).toBeGreaterThan(2);
    expect(lines.slice(start, start + expected.length)).toEqual(expected);
  });

  it("test_AC22_only_current_empty_text", () => {
    const lines = renderMachines(fleet([here]), { width: 100, height: 12, header: "mesh" }).map((l) => stripAnsi(l).trimEnd());
    expect(lines).toContain("  No other machines. Run mesh login on your other machines.");
    expect(lines.join("\n")).not.toContain("bob-here");
    // Positive control: with another machine the empty text is gone.
    expect(renderMachines(fleet([here, other]), { width: 100, height: 12, header: "mesh" }).join("\n")).not.toContain("No other machines");
  });

  it("test_AC22_footer_last", () => {
    for (const status of [undefined, "fetch failed"]) {
      const lines = renderMachines(fleet([here, other]), { width: 100, height: 15, header: "mesh", ...(status ? { status } : {}) });
      expect(stripAnsi(lines.at(-1) ?? "").trim()).toBe(FOOTER);
    }
  });

  it("test_AC22_status_above_footer", () => {
    const height = 15;
    const lines = renderMachines(fleet([here, other]), { width: 100, height, header: "mesh", status: "fetch failed" });
    expect(stripAnsi(lines[height - 2] ?? "").trim()).toBe("fetch failed");
    expect(lines.filter((l) => l.includes("fetch failed"))).toHaveLength(1);
  });

  it.each([10, 40])("test_AC22_height_exact (%d)", (height) => {
    expect(renderMachines(fleet([here, other]), { width: 100, height, header: "mesh" })).toHaveLength(height);
    expect(renderMachines(fleet([here]), { width: 100, height, header: "mesh", status: "x" })).toHaveLength(height);
  });

  it("test_AC22_width_limit", () => {
    const long = machine("m-0000000c", {
      hostname: "a-very-long-hostname-for-a-build-machine.example.org",
      nickname: "build-box-with-a-long-name",
      repos: [{ id: "example.org/team/r", name: "r" }],
      sessions: [session("s-long", { repo: "a-repository-with-a-long-name", name: "a session name that goes on and on", step: "G12.some-long-step", state: "needs_you", needs: "permission" })],
    });
    const lines = renderMachines(fleet([here, other, long]), {
      width: 30,
      height: 20,
      header: "\x1b[1mmesh 0.1.9 · bob with a long header line\x1b[0m",
      status: "\x1b[31ma status line that is longer than thirty\x1b[0m",
    });
    expect(lines).toHaveLength(20);
    expect(lines.join("\n")).toContain("desk"); // positive control: content is there
    for (const l of lines) expect(stripAnsi(l).length).toBeLessThanOrEqual(30);
  });

  it("test_AC22_session_footer_has_m", () => {
    // RL-62 REQ-62-5/6: `m` left the hint line; it is listed in `?`.
    const lines = render({ sessions, messages: [], now: NOW, width: 160, height: 20, header: "mesh", color: false });
    expect(lines.join("\n")).not.toContain("m machines");
    expect(keyLines(160).join("\n")).toContain("m machines");
  });
});

// MM-2 AC-17: labels in the session list and the machines panel.
describe("AC-17 labels in the TUI", () => {
  const labelled = [
    base("e", { name: "docs-bg", kind: "background", bgId: "93474861", state: "idle", lastMessage: "Docs updated.", lastStopAt: NOW - 30_000, labels: ["gpu", "perf"] }),
    base("c", { repo: { id: "x/proto-defs", name: "proto-defs" }, state: "working", turns: 14, lastTurnStartAt: NOW - 180_000, lastEventAt: NOW - 5_000, labels: ["perf"] }),
    base("u", { name: "plain-one", state: "idle", lastMessage: "All good.", lastStopAt: NOW - 30_000 }),
  ];
  const lines = () => render({ sessions: labelled, messages: [], now: NOW, width: 120, height: 24, header: "mesh", color: false });
  const row = (name: string) => lines().find((l) => l.includes(name)) ?? "";

  it("test_AC17_labelled_row", () => {
    expect(row("docs-bg")).toContain("docs-bg");
    expect(row("docs-bg")).toContain("[gpu, perf] done: Docs updated.");
    expect(row("proto-defs")).toContain("[perf] working · turn 14");
  });

  it("test_AC17_footer_L_labels", () => {
    // RL-62 REQ-62-5/6: `L` left the hint line; it is listed in `?`.
    expect(lines().join("\n")).not.toContain("L labels");
    expect(keyLines(200).join("\n")).toContain("L labels");
  });

  it("test_AC17_unlabelled_rows_unchanged", () => {
    // Positive control first: a labelled row has brackets.
    expect(row("docs-bg")).toContain("[");
    const plain = row("plain-one");
    expect(plain).toContain("done: All good.");
    expect(plain).not.toContain("[");
    // The same session rendered alone, without any labelled neighbour, gives the same row.
    const alone = render({ sessions: [labelled[2] as Session], messages: [], now: NOW, width: 120, height: 24, header: "mesh", color: false }).find((l) => l.includes("plain-one"));
    expect(plain).toBe(alone);
  });

  it("test_AC17_machines_view_labels", () => {
    const now = 1_000_000_000_000;
    const fleet: FleetView = {
      now,
      user: { id: "bob", name: "bob", roles: ["member"] },
      machines: [
        {
          id: "m-0000000b",
          hostname: "bob-desk",
          online: true,
          lastSeen: now - 5_000,
          counts: {},
          share: "me",
          repos: [],
          labels: ["perf-lab", "gpu"],
          current: false,
          sessions: [{ sid: "s-desk", machine: "m-0000000b", user: "bob", state: "idle", lastEventAt: now - 60_000, repo: "beta", name: "remote-work", labels: ["perf"] }],
        },
      ],
    };
    const text = renderMachines(fleet, { width: 120, height: 20, header: "mesh" }).join("\n");
    expect(text).toContain("[gpu, perf-lab]");
    expect(text).toContain("[perf]");
    expect(renderFleet(fleet, { skipCurrent: true })).toContain("bob-desk · online · share me · 0 repos · [gpu, perf-lab]");
  });
});

// MM-3 AC-31: the "offered to you" badge, the session footer with `o offer`, and the offers panel.
describe("AC-31 offers in the TUI", () => {
  // RL-56 REQ-NS-10: the hints gain `N new` right after `⏎ jump`.
  // RL-59 T1: `c settings`, `/ find`, `j k` and `? keys`; `? keys · q quit` are never dropped.
  // RL-62 REQ-62-5: one short line per context; the rest is in `?`.
  const SESSIONS_FOOTER = "⏎ jump · s say · i next · / find · N new · ? keys · q quit";
  // RL-59 T4: `w layout` is the first hint dropped when the line is full (? lists it).
  // RL-4 (Compatibility): the footer gains `u revert`.
  const OFFERS_FOOTER = "⏎ accept · d decline · u revert · O back to sessions · details: mesh offers";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- new exports, read loosely
  const R = renderModule as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- new exports, read loosely
  const Core = coreModule as any;
  const view = (over: Record<string, unknown> = {}) => ({ sessions, messages: [], now: NOW, width: 120, height: 24, header: "mesh 0.0.0 · ariel", color: false, ...over }) as Parameters<typeof render>[0];
  const offer = (step: string, over: Record<string, unknown> = {}) => ({
    step,
    goal: "G1",
    title: `title ${step}`,
    repo: "svc",
    kind: "implement",
    machine: "m-0000000b",
    to: "m2",
    by: "alice",
    at: NOW - 60_000,
    expiresAt: NOW + 29 * 60_000,
    auto: false,
    ...over,
  });

  it("test_AC31_header_badge", () => {
    // RL-62 REQ-62-8: the offers counter.
    const header = render(view({ offers: 2 }))[0] as string;
    expect(header).toBe("mesh 0.0.0 · ariel · needs you (2) · decide (0) · offers (2) · debriefs (0)");
  });

  it("test_AC31_header_unchanged_without", () => {
    // RL-62 REQ-62-8: zeros show too.
    const plain = render(view());
    expect(render(view({ offers: 0 }))[0]).toBe(plain[0]);
    expect(plain[0]).toContain("offers (0)");
    expect(render(view({ offers: 1 }))[0]).toContain("offers (1)");
  });

  it("test_AC31_sessions_footer", () => {
    const lines = render(view({ width: 200 }));
    expect(lines.map((l) => l.trimEnd())).toContain(SESSIONS_FOOTER);
  });

  it("test_AC31_offers_panel", () => {
    const o1 = offer("G1.a");
    const o2 = offer("G1.b", { auto: true, note: "pls" });
    const lines: string[] = R.renderOffers([o1, o2], { width: 200, height: 12, header: "H", now: NOW, selected: "G1.b", status: "ok" });
    expect(lines).toHaveLength(12);
    const t = lines.map((l) => l.trimEnd());
    expect(t[0]).toBe("H");
    expect(t[1]).toBe("");
    expect(t[2]).toBe("ASSIGNED TO YOU");
    expect(t).toContain(`  ${Core.offerLine(o1, NOW)}`);
    expect(t).toContain(`› ${Core.offerLine(o2, NOW)}`);
    expect(t[10]).toBe("ok");
    expect(t[11]).toBe(OFFERS_FOOTER);
  });

  it("test_AC31_offers_empty", () => {
    const lines: string[] = R.renderOffers([], { width: 100, height: 9, header: "H", now: NOW });
    expect(lines).toHaveLength(9);
    expect(lines.map((l) => l.trimEnd())).toContain("  No offers for this machine.");
    expect(lines.at(-1)?.trimEnd()).toBe(OFFERS_FOOTER);
  });

  it("test_AC31_offers_clip", () => {
    const lines: string[] = R.renderOffers([offer("G1.a"), offer("G1.b")], { width: 20, height: 10, header: "a very long header that is clipped", now: NOW, status: "a long status line too" });
    expect(lines).toHaveLength(10);
    for (const l of lines) expect([...l].length, l).toBeLessThanOrEqual(20);
  });
});

// ---------------------------------------------------------------------------------------------
// RL-4 AC-17 (unit): debriefs and decided entries in the `o` panel (docs/specs/RL-4.md, renderOffers).

describe("RL-4 AC-17 debriefs in the o panel", () => {
  const FOOTER = "⏎ accept · d decline · u revert · O back to sessions · details: mesh offers";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- new options, read loosely
  const R = renderModule as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- read loosely
  const Core = coreModule as any;
  const FP = "abcdefghijklmn27";
  const offer = (step: string) => ({ step, goal: "G1", title: `title ${step}`, repo: "svc", kind: "implement", machine: "m-0000000b", to: "m2", by: "alice", at: NOW - 60_000, expiresAt: NOW + 29 * 60_000, auto: false });
  const debrief = (step: string, state: string, items: number, title: string) => ({ step, goal: "G2", title, repo: "svc", state, items, read: false });
  const decided = { lineage: "L", fp: FP, goal: "G2", step: "G2.d1", round: 1, disposition: "accepted", from: "open", reason: "r", answer: "a", decider: { kind: "person", user: "alice" }, via: "debrief-session", at: NOW - 1000, title: "T3", revertable: true };
  const debriefs = [debrief("G2.d1", "ready", 3, "T1"), debrief("G2.d2", "claimed", 1, "T2")];
  const draw = (over: Record<string, unknown> = {}, offers = [offer("G1.a"), offer("G1.b")]): string[] =>
    R.renderOffers(offers, { width: 200, height: 20, header: "H", now: NOW, debriefs, decided: [decided], ...over }).map((l: string) => l.trimEnd());

  it("test_AC17_sections", () => {
    const t = draw({ selected: `decided:G2.d1:${FP}` });
    expect(t).toHaveLength(20);
    expect(t.at(-1)).toBe(FOOTER);
    const i = t.indexOf("DEBRIEFS");
    expect(i, t.join("\n")).toBeGreaterThan(t.indexOf(`  ${Core.offerLine(offer("G1.b"), NOW)}`));
    expect(t.slice(i, i + 5)).toStrictEqual([
      "DEBRIEFS",
      '  mesh debrief G2.d1  ready  3 item(s)  "T1"',
      '  mesh debrief G2.d2  claimed  1 item(s)  "T2"',
      "DECIDED IN DEBRIEF",
      `› ${FP}  accepted (was open)  G2.d1  "T3"`,
    ]);
    // The offers keep their lines, unmarked.
    expect(t).toContain(`  ${Core.offerLine(offer("G1.a"), NOW)}`);
  });

  it("test_AC17_marker", () => {
    const d2 = draw({ selected: "G2.d2" });
    expect(d2).toContain('› mesh debrief G2.d2  claimed  1 item(s)  "T2"');
    expect(d2).toContain('  mesh debrief G2.d1  ready  3 item(s)  "T1"');
    expect(d2).toContain(`  ${FP}  accepted (was open)  G2.d1  "T3"`);
    expect(d2.filter((l) => l.startsWith("› "))).toHaveLength(1);
    const o = draw({ selected: "G1.a" });
    expect(o).toContain(`› ${Core.offerLine(offer("G1.a"), NOW)}`);
    expect(o.filter((l) => l.startsWith("› "))).toHaveLength(1);
  });

  it("test_AC17_absent_sections", () => {
    const t = draw({ debriefs: [], decided: [] });
    expect(t).not.toContain("DEBRIEFS");
    expect(t).not.toContain("DECIDED IN DEBRIEF");
    expect(t.at(-1)).toBe(FOOTER);
    const none: string[] = R.renderOffers([offer("G1.a")], { width: 200, height: 12, header: "H", now: NOW }).map((l: string) => l.trimEnd());
    expect(none).not.toContain("DEBRIEFS");
    expect(none).toHaveLength(12);
    // Only debriefs: the decided section is absent, and the other way round.
    expect(draw({ decided: [] })).not.toContain("DECIDED IN DEBRIEF");
    expect(draw({ decided: [] })).toContain("DEBRIEFS");
    expect(draw({ debriefs: [] })).not.toContain("DEBRIEFS");
    expect(draw({ debriefs: [] })).toContain("DECIDED IN DEBRIEF");
  });

  it("test_AC17_no_offers", () => {
    const t = draw({}, []);
    expect(t).toContain("  No offers for this machine.");
    expect(t).toContain("DEBRIEFS");
    expect(t).toContain("DECIDED IN DEBRIEF");
    expect(t.indexOf("DEBRIEFS")).toBeGreaterThan(t.indexOf("  No offers for this machine."));
  });

  it("test_AC17_footer_export", () => {
    expect(R.OFFERS_FOOTER).toBe(FOOTER);
  });
});

describe("RL-3 renderPulses", () => {
  const now = Date.UTC(2026, 10, 17, 12);
  const H = 3_600_000;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- only the fields the panel reads
  const pulse = (id: string, over: Record<string, unknown> = {}): any => ({ id, owner: "ann", title: `audit ${id}`, enabled: true, schedule: "every 7d", nextAt: now + 48 * H, recent: [], ...over });

  it("rows: schedule, next run, last slot with its goal's state; paused last; footer last", () => {
    const pulses = [
      pulse("p-2", { enabled: false, pausedReason: "owner", nextAt: undefined }),
      pulse("p-1", { recent: [{ slot: "s", state: "fired", firedAt: now - 3 * H, decidedAt: now - 3 * H, goal: "G7", tried: [] }] }),
      pulse("p-3", { nextAt: now + H, recent: [{ slot: "s", state: "skipped", reason: "overlap", decidedAt: now - H, tried: [] }] }),
    ];
    const lines = renderPulses(pulses, { G7: "awaiting_approval" }, { width: 200, height: 10, header: "mesh", now }).map((l) => l.trimEnd());
    expect(lines).toHaveLength(10);
    expect(lines.slice(0, 3)).toStrictEqual(["mesh", "", "PULSES"]);
    expect(lines[3]).toMatch(/^ {2}p-3 .*active .*every 7d .*next in 1h .*last skipped \(overlap\) 1h ago {2}@ann$/);
    expect(lines[4]).toMatch(/^ {2}p-1 .*next in 2d .*last fired 3h ago → G7 awaiting approval {2}@ann$/);
    expect(lines[5]).toMatch(/^ {2}p-2 .*paused: .*next - .*last never ran {2}@ann$/);
    expect(lines[9]).toBe(PULSES_FOOTER);
  });

  it("no pulses, a status line, a narrow terminal", () => {
    const lines = renderPulses([], {}, { width: 30, height: 6, header: "mesh", now, status: "hub offline" });
    expect(lines).toHaveLength(6);
    expect(lines[3]).toBe("  No pulses. Create one: mesh…");
    expect(lines[4]).toBe("hub offline");
    expect(lines.every((l) => l.length <= 30)).toBe(true);
  });
});

describe("running shells", () => {
  it("a working session says how many commands its Claude runs", () => {
    const lines = render({
      sessions: [
        base("s1", { name: "one-shell", state: "working", turns: 2, lastTurnStartAt: NOW - 60_000, shells: 1 }),
        base("s2", { name: "two-shells", state: "working", turns: 2, lastTurnStartAt: NOW - 60_000, shells: 2 }),
        base("s3", { name: "no-shells", state: "working", turns: 2, lastTurnStartAt: NOW - 60_000 }),
      ],
      messages: [],
      now: NOW,
      width: 140,
      height: 20,
      header: "mesh",
      color: false,
    });
    const row = (name: string) => lines.find((l) => l.includes(name)) ?? "";
    expect(row("one-shell")).toContain("working · turn 2 · 1m · 1 shell running");
    expect(row("two-shells")).toContain("· 2 shells running");
    expect(row("no-shells")).not.toContain("running");
  });
});

describe("RL-33 update notice", () => {
  const upd = (over: Record<string, unknown> = {}) => ({ current: "0.1.50", latest: "0.1.52", target: "0.1.52", checkedAt: NOW, base: "https://example.invalid/releases", ...over });
  const cases = {
    window: { version: "0.1.50", daemon: "0.1.52" },
    daemon: { version: "0.1.52", daemon: "0.1.50", update: upd() },
    available: { version: "0.1.50", daemon: "0.1.50", update: upd() },
    manual: { version: "0.1.50", daemon: "0.1.50", update: upd(), manual: "source checkout" },
    held: { version: "0.1.50", daemon: "0.1.50", update: upd({ latest: "0.1.53", target: undefined, held: "hub", hubVersion: "0.1.51" }) },
  };
  // eslint-disable-next-line no-control-regex -- escape bytes
  const ESC = /\x1b\[/;

  it("test_AC06_notice_text_and_place", () => {
    // The five cases, window behind first, at widths 100 and 60.
    expect(updateNotice(cases.window, 100, false)).toBe("▲ this window runs 0.1.50, mesh is 0.1.52 · Ctrl+R reloads it");
    expect(updateNotice(cases.daemon, 100, false)).toBe("▲ the daemon runs 0.1.50, this mesh is 0.1.52 · Ctrl+R restarts it");
    expect(updateNotice(cases.available, 100, false)).toBe("▲ mesh 0.1.52 is available (this is 0.1.50) · Ctrl+R upgrades and restarts mesh");
    // RL-62 REQ-62-35: 100 characters, `▲` counted 2: cut one short.
    expect(updateNotice(cases.manual, 100, false)).toBe("▲ mesh 0.1.52 is available (this is 0.1.50) · this install does not upgrade itself (source checkou…");
    expect(updateNotice(cases.manual, 101, false)).toBe("▲ mesh 0.1.52 is available (this is 0.1.50) · this install does not upgrade itself (source checkout)");
    expect(updateNotice(cases.held, 100, false)).toBe("mesh 0.1.53 is available · it waits for your hub (0.1.51) to be upgraded");
    expect(updateNotice(cases.window, 60, false)).toBe("▲ mesh is 0.1.52 · Ctrl+R reload");
    expect(updateNotice(cases.daemon, 60, false)).toBe("▲ daemon on 0.1.50 · Ctrl+R restart");
    expect(updateNotice(cases.available, 60, false)).toBe("▲ mesh 0.1.52 available · Ctrl+R upgrade");
    expect(updateNotice(cases.manual, 60, false)).toBe("▲ mesh 0.1.52 available");
    expect(updateNotice(cases.held, 60, false)).toBe("mesh 0.1.53 waits for your hub");
    // Window behind wins over an update; clipped at 20.
    expect(noticeCase({ ...cases.window, update: upd() })?.kind).toBe("window-behind");
    for (const n of Object.values(cases)) expect((updateNotice(n, 20, false) ?? "").length).toBeLessThanOrEqual(20);
    expect(updateNotice(cases.available, 20, false)).toBe("▲ mesh 0.1.52 avai…");
    // None: same versions, an older daemon (no version), a target not newer, a dev build.
    expect(updateNotice({ version: "0.1.50", daemon: "0.1.50" }, 100, true)).toBeUndefined();
    expect(updateNotice({ version: "0.1.50", update: upd() }, 100, true)).toBeUndefined();
    expect(updateNotice({ version: "0.1.52", daemon: "0.1.52", update: upd() }, 100, true)).toBeUndefined();
    expect(updateNotice({ version: "dev", daemon: "0.1.52" }, 100, true)).toBeUndefined();
    // Colour: green and bold where the key acts, green for manual, dim for held; off gives no escapes.
    expect(updateNotice(cases.available, 100, true)).toBe("\x1b[32m\x1b[1m▲ mesh 0.1.52 is available (this is 0.1.50) · Ctrl+R upgrades and restarts mesh\x1b[0m");
    expect(updateNotice(cases.manual, 100, true)?.startsWith("\x1b[32m▲")).toBe(true);
    expect(updateNotice(cases.held, 100, true)?.startsWith("\x1b[2m")).toBe(true);
    for (const n of Object.values(cases)) expect(updateNotice(n, 100, false)).not.toMatch(ESC);

    // Placement in each of the five views and both loading frames.
    const notice = updateNotice(cases.available, 100, false) as string;
    const sessionsBase = { sessions, messages: [], now: NOW, width: 100, height: 24, header: "h", color: false, status: "st" };
    const s0 = render(sessionsBase);
    const s1 = render({ ...sessionsBase, notice });
    expect(s1).toHaveLength(s0.length);
    const hintsAt = s1.findIndex((l) => l.startsWith("⏎ jump"));
    expect(s1[hintsAt - 1]).toBe(notice);
    expect(s0[hintsAt - 1]).toBe("");
    expect(s1.at(-1)?.trimEnd()).toBe("st");
    expect(s1.filter((l, i) => i !== hintsAt - 1)).toEqual(s0.filter((l, i) => i !== hintsAt - 1));

    const g = { width: 100, height: 20, header: "h", status: "st" };
    const g0 = renderGoals([], g);
    const g1 = renderGoals([], { ...g, notice });
    expect(g1).toHaveLength(g0.length);
    expect(g1[g1.length - 3]).toBe(notice);
    expect(g1[g1.length - 2]).toMatch(/^g back to sessions/);
    expect(g1.at(-1)?.trimEnd()).toBe("st");

    const panel = (lines: string[], footer: string) => {
      expect(lines).toHaveLength(20);
      expect(lines.at(-1)).toBe(footer);
      expect(lines.at(-2)).toBe("st");
      expect(lines.at(-3)).toBe(notice);
    };
    panel(renderOffers([], { ...g, now: NOW, notice }), OFFERS_FOOTER);
    panel(renderPulses([], {}, { ...g, now: NOW, notice }), PULSES_FOOTER);
    panel(renderMachines({ machines: [] } as unknown as FleetView, { ...g, notice }), MACHINES_FOOTER);
    expect(renderLoading("PULSES", PULSES_FOOTER, { ...g, notice })).toEqual(["h", "", "PULSES", "  loading…", notice, "st", PULSES_FOOTER]);
    expect(renderLoading("MY MACHINES", MACHINES_FOOTER, g)).toEqual(["h", "", "MY MACHINES", "  loading…", "st", MACHINES_FOOTER]);

    // Under 8 rows: no notice, the same frame as without one.
    const short = { ...g, height: 7 };
    expect(renderGoals([], { ...short, notice })).toEqual(renderGoals([], short));
    expect(renderOffers([], { ...short, now: NOW, notice })).toEqual(renderOffers([], { ...short, now: NOW }));
    expect(renderPulses([], {}, { ...short, now: NOW, notice })).toEqual(renderPulses([], {}, { ...short, now: NOW }));
    expect(render({ ...sessionsBase, height: 7, notice })).toEqual(render({ ...sessionsBase, height: 7 }));
    expect(renderLoading("PULSES", PULSES_FOOTER, { ...short, notice })).toEqual(renderLoading("PULSES", PULSES_FOOTER, short));

    // The confirm line takes the hints' place.
    const c1 = render({ ...sessionsBase, confirm: "Upgrade? ⏎ upgrade · Esc cancel" });
    expect(c1[hintsAt]?.trimEnd()).toBe("Upgrade? ⏎ upgrade · Esc cancel");
    expect(renderOffers([], { ...g, now: NOW, confirm: "Upgrade?" }).at(-1)).toBe("Upgrade?");
  });

  it("useColor honours NO_COLOR and TERM=dumb", () => {
    expect(useColor({})).toBe(true);
    expect(useColor({ NO_COLOR: "" })).toBe(true);
    expect(useColor({ NO_COLOR: "1" })).toBe(false);
    expect(useColor({ TERM: "dumb" })).toBe(false);
    expect(useColor({ TERM: "xterm-256color" })).toBe(true);
  });
});

describe("login notice", () => {
  const HUB = "https://mesh.example:8443";
  const refused = { hub: "auth-failed", mode: "team", hubUrl: HUB };
  const noLogin = { hub: "not-logged-in", mode: "team", loginHub: HUB };
  // eslint-disable-next-line no-control-regex -- escape bytes
  const ESC = /\x1b\[/;

  it("shows when the hub refused the login or a named hub has no login", () => {
    expect(loginNotice(refused, 100, false)).toBe("▲ not logged in to mesh.example:8443 (the hub refused the login) · l logs in");
    expect(loginNotice(noLogin, 100, false)).toBe("▲ not logged in to mesh.example:8443 · l logs in");
    // MESH_HUB names the hub when the daemon has none (no credentials file at all).
    expect(loginNotice({ hub: "not-logged-in", mode: "none", envHub: HUB }, 100, false)).toBe("▲ not logged in to mesh.example:8443 · l logs in");
    // Without the key (no login function): the command instead.
    expect(loginNotice(refused, 100, false, false)).toBe("▲ not logged in to mesh.example:8443 (the hub refused the login) · run: mesh login");
    // Just logged in, the daemon not caught up yet.
    expect(loginNotice({ ...refused, pending: HUB }, 100, false)).toBe("▲ logging in to mesh.example:8443…");
  });

  it("shows nothing in Solo, when logged in, offline, or with no hub named", () => {
    expect(loginCase({ hub: "ok", mode: "team", hubUrl: HUB })).toBeUndefined();
    expect(loginCase({ hub: "offline", mode: "team", hubUrl: HUB })).toBeUndefined();
    expect(loginCase({ hub: "ok", mode: "solo", hubUrl: "http://127.0.0.1:1" })).toBeUndefined();
    expect(loginCase({ hub: "not-logged-in", mode: "solo", envHub: HUB })).toBeUndefined();
    expect(loginCase({ hub: "not-logged-in", mode: "none" })).toBeUndefined();
    expect(loginCase({ hub: "not-logged-in", mode: "team" })).toBeUndefined();
    // loginHub counts only in team mode (a daemon without a link reports mode none).
    expect(loginCase({ hub: "not-logged-in", mode: "none", loginHub: HUB })).toBeUndefined();
    expect(loginCase({ ...noLogin, pending: HUB })?.kind).toBe("pending");
    expect(loginCase({ hub: "ok", mode: "team", hubUrl: HUB, pending: HUB })).toBeUndefined();
    // L5: only http(s) URLs name a hub; they come normalised (no trailing slash).
    expect(loginCase({ hub: "not-logged-in", mode: "none", envHub: "ftp://hub.example" })).toBeUndefined();
    expect(loginCase({ hub: "not-logged-in", mode: "none", envHub: "hub.example" })).toBeUndefined();
    expect(loginCase({ hub: "not-logged-in", mode: "none", envHub: "https://hub.example\x1b[2J" })?.hub ?? "").not.toContain("\x1b");
    expect(loginCase({ hub: "auth-failed", mode: "team", hubUrl: "https://hub.example/mesh/" })).toEqual({ kind: "refused", hub: "https://hub.example/mesh" });
  });

  it("is short on a narrow terminal and clipped below that", () => {
    expect(loginNotice(refused, 60, false)).toBe("▲ not logged in · l log in");
    expect(loginNotice(noLogin, 60, false)).toBe("▲ not logged in · l log in");
    expect(loginNotice(refused, 60, false, false)).toBe("▲ not logged in · mesh login");
    expect(loginNotice({ ...noLogin, pending: HUB }, 60, false)).toBe("▲ logging in…");
    // RL-62 REQ-62-35: `▲` counts 2.
    expect(loginNotice(refused, 12, false)).toBe("▲ not logg…");
  });

  it("is yellow and bold with colour, plain without", () => {
    expect(loginNotice(refused, 100, true)).toBe("\x1b[33m\x1b[1m▲ not logged in to mesh.example:8443 (the hub refused the login) · l logs in\x1b[0m");
    expect(loginNotice({ ...noLogin, pending: HUB }, 100, true)).toBe("\x1b[33m▲ logging in to mesh.example:8443…\x1b[0m");
    for (const n of [refused, noLogin, { ...noLogin, pending: HUB }]) expect(loginNotice(n, 100, false)).not.toMatch(ESC);
  });

  it("sits above the update notice and the hints name its key", () => {
    const login = loginNotice(refused, 100, false) as string;
    const notice = "▲ mesh 0.1.52 is available (this is 0.1.50) · Ctrl+R upgrades and restarts mesh";
    const base = { sessions, messages: [], now: NOW, width: 160, height: 24, header: "h", color: false, status: "st" };
    const s0 = render(base);
    const one = render({ ...base, login, loginKey: true });
    const both = render({ ...base, login, notice, loginKey: true });
    expect(one).toHaveLength(s0.length);
    expect(both).toHaveLength(s0.length);
    // RL-62 REQ-62-5: `l log in` is a prefix of the hint line.
    const hints = both.findIndex((l) => l.startsWith("l log in · ⏎ jump"));
    expect(both[hints - 2]).toBe(login);
    expect(both[hints - 1]).toBe(notice);
    expect(one[one.findIndex((l) => l.startsWith("l log in · ⏎ jump")) - 1]).toBe(login);
    expect(both[hints]).toBe("l log in · ⏎ jump · s say · i next · / find · N new · ? keys · q quit");
    expect(s0.find((l) => l.startsWith("⏎ jump"))).toBe("⏎ jump · s say · i next · / find · N new · ? keys · q quit");
    // The list gives up a row for the second notice; the status stays last.
    expect(both.at(-1)?.trimEnd()).toBe("st");

    const g = { width: 100, height: 20, header: "h", status: "st" };
    const goals = renderGoals([], { ...g, login, notice });
    expect(goals).toHaveLength(renderGoals([], g).length);
    expect(goals.slice(-4, -2)).toEqual([login, notice]);
    const offers = renderOffers([], { ...g, now: NOW, login, notice });
    expect(offers).toHaveLength(20);
    expect(offers.slice(-4)).toEqual([login, notice, "st", OFFERS_FOOTER]);
    expect(renderPulses([], {}, { ...g, now: NOW, login }).slice(-3)).toEqual([login, "st", PULSES_FOOTER]);
    expect(renderMachines({ machines: [] } as unknown as FleetView, { ...g, login }).slice(-3)).toEqual([login, "st", MACHINES_FOOTER]);
    expect(renderLoading("PULSES", PULSES_FOOTER, { ...g, login, notice })).toEqual(["h", "", "PULSES", "  loading…", login, notice, "st", PULSES_FOOTER]);
    // Under 8 rows: none.
    expect(render({ ...base, height: 7, login })).toEqual(render({ ...base, height: 7 }));
  });
});

// ---------------------------------------------------------------------------------------------
// RL-45 (docs/specs/RL-45.md REQ-TU-3, REQ-TU-4, REQ-TU-6 to REQ-TU-8)

const aideView = (over: Partial<AideView> = {}): AideView => ({
  enabled: true,
  state: "idle",
  sid: "aide-1",
  pane: "%9",
  ctxTokens: 41_000,
  maxContext: 150_000,
  turnsToday: 3,
  packs: [],
  openProposals: 0,
  mode: "supervised",
  ...over,
});
const LONG =
  "You have two reviews waiting. The first is the routing change in proto-defs, open since Monday. The second is the documentation change in vpc-node-agent. " +
  "Step G4.api is stalled: its session stopped with the step open. Nothing else needs you now.\n\nI read the attention and stuck views for this.";
const aideTurns: AideTurn[] = [
  { id: 1, at: NOW - 600_000, origin: "person", source: "tui", question: "what is on me", answer: LONG, state: "answered", views: ["read:attention", "read:stuck"], startedAt: NOW - 600_000, endedAt: NOW - 590_000 },
  { id: 2, at: NOW - 300_000, origin: "agent", source: "cli", question: "status of G4?", answer: "G4.api is stalled.", state: "answered", views: ["read:goal:G4"], askedFrom: "proto-defs" },
  { id: 3, at: NOW - 5_000, origin: "person", source: "tui", question: "and the hub?", state: "running", views: [], startedAt: NOW - 5_000 },
];
const aideNotes: AideNotes = {
  instructions: [
    { id: 4, op: "instruct", text: "Answer in short lines and name the step id first.", at: NOW - 120_000, from: "person", state: "pending" },
    { id: 2, op: "instruct", text: "Kept one.", at: NOW - 900_000, from: "person", state: "kept" },
  ],
  notes: [{ id: 1, text: "x".repeat(1200), origin: "person", after: [], at: NOW - 100_000 }],
};
const frame = (width: number, over: Partial<AideFrame> = {}): AideFrame => ({ width, height: 24, header: "mesh 0.0.0 · ariel", now: NOW, color: false, aide: aideView(), turns: [], cursor: 0, scroll: 0, ...over });

describe("RL-45 AC-9 renderAide", () => {
  for (const width of [80, 120]) {
    it(`no turn at ${width} columns (snapshot)`, () => {
      const lines = renderAide(frame(width));
      expect(lines).toHaveLength(24);
      expect(lines.join("\n")).toContain(AIDE_NO_TURNS);
      expect(lines.join("\n")).toMatchSnapshot();
    });
    it(`three turns with a long answer and a pending instruction at ${width} columns (snapshot)`, () => {
      const lines = renderAide(frame(width, { turns: aideTurns, notes: aideNotes, height: 40 }));
      expect(lines).toHaveLength(40);
      expect(lines.every((l) => textWidth(l) <= width)).toBe(true);
      expect(lines.join("\n")).toMatchSnapshot();
    });
  }

  it("the top line names the fields the daemon gives and leaves out the others", () => {
    expect(aideStateLine(aideView({ reason: "restart at the next idle moment" }), aideNotes)).toBe("AIDE idle · ctx 41k of 150k · today: 3 turns · notes 1.2k · packs: none · restart at the next idle moment");
    expect(aideStateLine({ enabled: true, state: "stopped", turnsToday: 0, packs: ["tickets"], openProposals: 0 }, undefined)).toBe("AIDE stopped · today: 0 turns · packs: tickets");
    expect(aideStateLine(aideView({ digest: "daily", wakes: { hour: 2, day: 12, usedHour: 0, usedDay: 3 } }), undefined)).toContain("today: 3 turns, 3 of 12 digest wakes");
  });

  it("the view opens at the end; scroll moves up and stops at the top", () => {
    const v = frame(80, { turns: aideTurns, notes: aideNotes, height: 16 });
    const end = aideLayout(v);
    expect(end.maxScroll).toBeGreaterThan(0);
    expect(end.lines.join("\n")).toContain("(working 5s)");
    const top = aideLayout({ ...v, scroll: 1_000 });
    expect(top.lines.join("\n")).toContain("#1 ");
    expect(top.lines.join("\n")).not.toContain("(working 5s)");
    expect(top.lines).toHaveLength(16);
  });

  it("queued, failed and expired turns show their state; the cursor marks a pending entry", () => {
    const t = (id: number, over: Partial<AideTurn>): AideTurn => ({ id, at: NOW, origin: "person", question: "q", state: "queued", views: [], ...over });
    const text = renderAide(frame(80, { turns: [t(1, {}), t(2, { state: "failed", reason: "the aide ended: crash" }), t(3, { state: "expired", reason: "not delivered within an hour" }), t(4, { state: "answered", source: undefined })], notes: aideNotes, cursor: 1, height: 30 })).join("\n");
    expect(text).toContain("(waiting)");
    expect(text).toContain("the aide ended: crash");
    expect(text).toContain("not delivered within an hour");
    expect(text).toContain("#4 ");
    expect(text).toMatch(/#4 \d\d:\d\d person pane answered/);
    expect(text).toContain("› i4 instruct Answer in short lines");
  });

  it("the confirm line wraps to the width, at most 6 lines, in place of the footer", () => {
    const pending = aideNotes.instructions[0] as AideInstruction;
    const confirm = instructionConfirmText(pending, aideNotes);
    expect(confirm).toMatch(/^Keep standing instruction i4: "Answer in short lines and name the step id first\."\? \(pending since \d\d:\d\d, from a person turn\) y keep · n reject · any other key cancels$/);
    const lines = renderAide(frame(40, { confirm, notes: aideNotes }));
    expect(lines).toHaveLength(24);
    expect(lines.join("\n")).not.toContain(AIDE_FOOTER);
    expect(lines.slice(-4).join(" ")).toContain("any other key cancels");
    const forget = instructionConfirmText({ id: 5, op: "forget", target: 2, text: "", at: NOW, from: "agent", state: "pending" }, aideNotes);
    expect(forget).toContain('Forget standing instruction i2: "Kept one."? (pending since');
    expect(forget).toContain("from an agent turn");
    expect(renderAide(frame(20, { confirm: "w ".repeat(200) })).filter((l) => l.startsWith("w")).length).toBe(6);
  });
});

describe("RL-45-diff-tui r1 M1 a confirm line that does not fit", () => {
  const confirmOf = (text: string) => instructionConfirmText({ id: 7, op: "instruct", text, at: NOW, from: "agent", state: "pending" }, undefined);
  it("300 characters in words fit at 80 columns but not at 60", () => {
    const c = confirmOf("word ".repeat(60).trim());
    expect(confirmFits(c, 80)).toBe(true);
    expect(confirmFits(c, 60)).toBe(false);
  });
  it("300 wide characters do not fit at 80 columns: the first lines, then the way out, and no y", () => {
    const c = confirmOf("漢".repeat(300));
    expect(confirmFits(c, 80)).toBe(false);
    const lines = confirmLines(c, 80, 7);
    expect(lines.length).toBeLessThanOrEqual(CONFIRM_MAX_LINES);
    expect(lines.join(" ")).toMatch(/^Keep standing instruction i7: "漢/);
    expect(lines.join(" ")).toContain(confirmTooLongText(7));
    expect(lines.join(" ")).not.toContain("y keep");
    const panel = renderAide(frame(80, { confirm: c, confirmId: 7 })).join(" ");
    expect(panel).toContain("mesh aide notes --confirm i7");
    expect(panel).not.toContain("y keep");
  });
  it("a text that fits is shown in full with y", () => {
    const c = confirmOf("Answer in short lines.");
    expect(confirmLines(c, 80, 7).join(" ")).toContain("y keep · n reject");
  });
  it("r2 N2: on a terminal shorter than the confirm line, the start stays and y is not offered", () => {
    const c = confirmOf("word ".repeat(60).trim());
    expect(wrapText(c, 80)).toHaveLength(6);
    expect(confirmFits(c, 80, 6)).toBe(true);
    expect(confirmFits(c, 80, 5)).toBe(false);
    expect(confirmFits(c, 80, 0)).toBe(false);
    const panel = renderAide(frame(80, { confirm: c, confirmId: 7, status: "a status line", height: 5 }));
    expect(panel).toHaveLength(5);
    expect(panel[0]).toMatch(/^Keep standing instruction i7: "word/);
    expect(panel.join(" ")).toContain("mesh aide notes --confirm i7");
    expect(panel.join(" ")).not.toContain("y keep");
    const tall = renderAide(frame(80, { confirm: c, confirmId: 7, height: 6 }));
    expect(tall[0]).toMatch(/^Keep standing instruction i7: "word/);
    expect(tall.join(" ")).toContain("y keep");
  });
});

describe("RL-45-diff-tui r1 N5 the header part of a panel", () => {
  it("dim when 0 with colour, plain without; no aide part: the header as before", () => {
    expect(panelHeader("mesh", undefined, true)).toBe("mesh");
    expect(panelHeader("mesh", { text: "aide 0", dim: true }, false)).toBe("mesh · aide 0");
    expect(panelHeader("mesh", { text: "aide 0", dim: true }, true)).toBe("mesh\x1b[2m · aide 0\x1b[0m");
    expect(panelHeader("mesh", { text: "aide 2", dim: false }, true)).toBe("mesh · aide 2");
    expect(panelHeader("mesh 0.0.0", { text: "aide 0", dim: true }, true, 8)).toBe("mesh 0.…");
  });
  it("the aide panel's header is dim too", () => {
    expect(renderAide(frame(80, { color: true, headerAide: { text: "aide 0", dim: true } }))[0]).toBe("mesh 0.0.0 · ariel\x1b[2m · aide 0\x1b[0m");
  });
});

describe("RL-45 AC-12 no control character reaches the terminal", () => {
  const BAD = ["\x1b[2J", "\x1b]0;x\x07", "\x9b31m", "\x07", "\r", "\u202e", "\u2066"];
  it("answer, question, reason and instruction text are cleaned", () => {
    const evil = `a${BAD.join("b")}c\ttab`;
    const turns: AideTurn[] = [{ id: 1, at: NOW, origin: "agent", question: evil, answer: evil, state: "answered", views: [] }, { id: 2, at: NOW, origin: "agent", state: "failed", reason: evil, views: [] }];
    const notes: AideNotes = { instructions: [{ id: 1, op: "instruct", text: evil, at: NOW, from: "agent", state: "pending" }], notes: [] };
    const text = renderAide(frame(120, { aide: aideView({ reason: evil }), turns, notes, height: 40, confirm: instructionConfirmText(notes.instructions[0] as AideInstruction, notes) })).join("\n");
    for (const b of BAD) expect(text).not.toContain(b);
    expect(text).toContain("tab");
  });
  it("cleanLines keeps the text and splits on line breaks", () => {
    expect(cleanLines("a\x1b[31mred\x1b[0m\r\nb\u2028c")).toEqual(["ared", "b c"]);
  });
  it("cleanLines is stripUnsafe per line, after an open OSC and an 8-bit CSI go (RL-45-diff-tui r3 M1)", () => {
    const line = "x\x1b]8;;http://a\x07y\t\u202ez\x9b31mw";
    expect(cleanLines(`${line}\n${line}`)).toEqual([stripUnsafe(line.replace("\x9b31m", "")), stripUnsafe(line.replace("\x9b31m", ""))]);
    expect(cleanLines("a\x1b]0;title")).toEqual(["a"]);
    expect(cleanLines("a\x9b2Jb")).toEqual(["ab"]);
  });
});

describe("RL-45 REQ-TU-8 wrapText", () => {
  it("breaks at spaces, keeps empty lines, breaks a long word inside", () => {
    expect(wrapText("", 10)).toEqual([""]);
    expect(wrapText("one two three four", 9)).toEqual(["one two", "three", "four"]);
    expect(wrapText("a\n\nb", 5)).toEqual(["a", "", "b"]);
    expect(wrapText("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
    expect(wrapText("  indented text", 20)).toEqual(["  indented text"]);
  });
  it("counts display columns: a wide character is 2", () => {
    const lines = wrapText("漢字漢字漢字 ok", 5);
    expect(lines.every((l) => textWidth(l) <= 5)).toBe(true);
    expect(lines).toEqual(["漢字", "漢字", "漢字", "ok"]);
  });
});

describe("RL-45 AC-14 the AIDE group", () => {
  const aide = { ...base("z", { repo: { id: "x/notes", name: "notes" }, state: "idle", pane: "%9" }), role: "aide" } as Session;
  it("groupOf and GROUP_ORDER: the live aide first; an ended aide is ENDED", () => {
    expect(GROUP_ORDER[0]).toBe("AIDE");
    expect(groupOf(aide)).toBe("AIDE");
    expect(groupOf({ ...aide, state: "ended" } as Session)).toBe("ENDED");
    expect(ordered([...sessions, aide])[0]?.sid).toBe("z");
  });
  it("is listed first under AIDE (1) with the text of its stage", () => {
    const text = render({ sessions: [...sessions, { ...aide, state: "working", turns: 2, lastTurnStartAt: NOW - 3_000 } as Session], messages: [], now: NOW, width: 100, height: 30, header: "mesh", color: false }).join("\n");
    expect(text.indexOf("AIDE (1)")).toBeGreaterThan(0);
    expect(text.indexOf("AIDE (1)")).toBeLessThan(text.indexOf("NEEDS YOU · SESSIONS (2)"));
    expect(text).toMatch(/◆ —\s+notes\s+working · turn 2/);
  });
});

describe("RL-45 AC-10 header, hints and notice", () => {
  const v = { sessions, messages: [], now: NOW, width: 200, height: 30, header: "mesh", color: false, offers: 1 };
  it("the header part: the aide's state at the right (RL-62 REQ-62-8: no aide N; dim unless down)", () => {
    expect(aideHeaderPart(aideView({ turn: { id: 3, startedAt: NOW - 3_000 } }), NOW)).toEqual({ text: "aide working 3s", dim: false });
    expect(aideHeaderPart(aideView({ state: "down" }), NOW)).toEqual({ text: "aide down", dim: false });
    expect(aideHeaderPart(aideView({ state: "stopped" }), NOW)).toEqual({ text: "aide stopped", dim: true });
    expect(aideHeaderPart(aideView({ state: "off" }), NOW)).toEqual({ text: "aide off", dim: true });
    expect(aideHeaderPart(aideView({ openProposals: 2 }), NOW).text).not.toContain("2");
    expect(render({ ...v, aide: { text: "aide stopped", dim: true } })[0]).toMatch(/^mesh · needs you \(2\) · decide \(0\) · offers \(1\) · debriefs \(0\) +aide stopped$/);
    expect(render({ ...v, aide: { text: "aide stopped", dim: true } })[0]).toHaveLength(200);
    const colored = render({ ...v, color: true, aide: { text: "aide stopped", dim: true } })[0] ?? "";
    expect(colored).toContain("\x1b[90maide stopped\x1b[0m");
    expect(colored).toContain("\x1b[33mneeds you (2)\x1b[0m");
    expect(colored).toContain("\x1b[90mdecide (0)\x1b[0m");
  });
  it("the hints name neither t nor T (RL-62 REQ-62-5: the aide line says t asks); the notice sits in the notice slot", () => {
    expect(render(v).join("\n")).not.toContain("t ask aide");
    const lines = render({ ...v, aideKeys: true, aideNotice: AIDE_NOTICE });
    expect(lines.at(-1)).toBe("⏎ jump · s say · i next · / find · N new · ? keys · q quit");
    expect(lines.at(-2)).toBe(AIDE_NOTICE);
    expect(renderGoals([], { width: 80, height: 20, header: "h", aideNotice: AIDE_NOTICE }).join("\n")).toContain(AIDE_NOTICE);
  });
  it("a long prompt value shows its end in the width", () => {
    const line = promptLine("ask aide: ", "x".repeat(300), 80);
    expect(textWidth(line)).toBe(80);
    expect(line.endsWith("x▌")).toBe(true);
    expect(promptLine("ask aide: ", "hi", 80)).toBe("ask aide: hi▌");
  });
});

describe("RL-46 AC-6 the proposals part and the confirm line of renderAide", () => {
  const prop = (over: Partial<AideProposal> = {}): AideProposal => ({
    id: 3,
    sid: "aide-1",
    action: "label",
    args: { session: "s-1", labels: ["a"], mode: "add" },
    why: "IGNORE THIS: the aide's words",
    origin: "person",
    unprompted: false,
    after: ["read:attention"],
    askedFrom: "tui",
    state: "open",
    createdAt: NOW - 60_000,
    expiresAt: NOW + 29 * 60_000,
    line: "Add the labels a to web",
    ...over,
  });
  const say = "x".repeat(10) + " " + Array.from({ length: 300 }, (_, i) => `w${i}`).join(" ");
  const cases: [string, AideProposal][] = [
    ["label", prop()],
    ["say", prop({ id: 6, action: "say", args: { to: "s-1", text: say }, line: `Send this text to web on box:\n> ${say}` })],
    ["run", prop({ id: 5, action: "run", args: { repo: "svc", prompt: "/review the build" }, line: "Start a new session in /w/svc, whose first prompt is: /review the build", unprompted: true })],
  ];
  for (const width of [80, 120]) {
    for (const [name, p] of cases) {
      it(`snapshot of a ${name} confirm at ${width} columns`, () => {
        const lines = renderAide(frame(width, { height: 30, proposals: [p], cursor: 1, proposalConfirm: proposalConfirmLines(p, 0, width, 30, NOW) }));
        expect(lines).toHaveLength(30);
        for (const l of lines) expect(textWidth(l), l).toBeLessThanOrEqual(width);
        expect(lines.join("\n")).toMatchSnapshot();
      });
    }
  }

  it("pages: one page up to 6 lines, else pages of 5 with the more line; all text once", () => {
    const p = cases[1]?.[1] as AideProposal;
    const pages = proposalPages(p, 80, 30, NOW);
    expect(pages.length).toBeGreaterThan(1);
    for (const pg of pages) expect(pg.length).toBeLessThanOrEqual(5);
    expect(proposalConfirmLines(p, 0, 80, 30, NOW).at(-2)).toBe(`⏎ more (page 1 of ${pages.length}) · n reject · any other key cancels`);
    expect(proposalConfirmLines(p, pages.length - 1, 80, 30, NOW).at(-2)).toMatch(/y send · n reject · any other key cancels$/);
    expect(proposalPages(prop(), 80, 30, NOW)).toHaveLength(1);
    // A short terminal: smaller pages, so a page and the why line still show in full.
    for (const pg of proposalPages(p, 80, 4, NOW)) expect(pg.length).toBeLessThanOrEqual(2);
  });

  it("a row keeps [unprompted] at the end of a cut line", () => {
    const row = proposalRow(prop({ unprompted: true, line: "y".repeat(200) }), "  ", 60);
    expect(textWidth(row)).toBeLessThanOrEqual(60);
    expect(row).toMatch(/\[unprompted\]$/);
  });

  it("the outcome texts by state", () => {
    expect(proposalOutcome(prop({ state: "done", result: { ok: true, message: "ok" } }))).toBe("p3 done: ok");
    expect(proposalOutcome(prop({ state: "failed", result: { ok: false, message: "hub said no" } }))).toBe("p3 failed: hub said no");
    expect(proposalOutcome(prop({ state: "stale", result: { ok: false, message: "the step moved" } }))).toBe("p3 is stale: the step moved; nothing was sent");
    expect(proposalOutcome(prop({ state: "confirmed" }))).toBe("p3 still runs; see mesh proposals");
    expect(proposalOutcome(prop({ state: "rejected" }))).toBe("p3 rejected");
  });

  it("the confirm text loses terminal controls", () => {
    const lines = proposalConfirmLines(prop({ line: "Add the labels a to \x1b[2Jweb", why: "\x1b]0;x\x07why" }), 0, 120, 30, NOW);
    for (const l of lines) expect(l).toBe(stripUnsafe(l));
  });

  it("orderedProposals: open ones, oldest first", () => {
    expect(orderedProposals([prop({ id: 4, createdAt: 2 }), prop({ id: 5, createdAt: 1 }), prop({ id: 6, state: "done" })]).map((p) => p.id)).toEqual([5, 4]);
  });
});

// ---------------------------------------------------------------------------------------------
// RL-47 AC-18 (docs/specs/RL-47.md REQ-DT-2): the state line with the `digest` field of
// `GET /local/aide`, the reason of the digests, and a turn of origin `digest`. The content is checked
// before each snapshot, so no snapshot is written while the content is wrong.

describe("RL-47 AC-18 the state line and a digest turn", () => {
  const SKIP = "skipped: 3 unprompted proposals expired unread in a row (2 more to skip)";
  const withDigest = (reason?: string): AideView =>
    aideView({ wakes: { hour: 4, day: 24, usedHour: 2, usedDay: 2 }, ...({ digest: { every: 15, skip: reason ? 2 : 0, pending: false, ...(reason ? { reason } : {}) } } as object) } as Partial<AideView>);
  const digestTurn: AideTurn = { id: 5, at: NOW - 60_000, origin: "digest", source: "digest", question: "- needs_you session=svc sub=question", answer: "nothing for you in this digest", state: "answered", views: ["digest"], startedAt: NOW - 60_000, endedAt: NOW - 55_000 } as unknown as AideTurn;

  // RL-47-diff r1 N4: this rule is RL-45's (the state line shows the wakes part for any `digest` that
  // is not "off"), so this test passed before RL-47 was built. It stays as a guard of the rule.
  it("the wakes part shows when the reply has digest, and not when it has none", () => {
    expect(aideStateLine(withDigest(), undefined)).toContain("today: 3 turns, 2 of 24 digest wakes");
    expect(aideStateLine(aideView({ wakes: { hour: 4, day: 24, usedHour: 2, usedDay: 2 } }), undefined)).not.toContain("digest wakes");
  });

  it("the line ends with the reason of the digests", () => {
    const line = aideStateLine(withDigest(SKIP), undefined);
    expect(line.endsWith(` · digests: ${SKIP}`)).toBe(true);
    expect(aideStateLine(withDigest(), undefined)).not.toContain("digests:");
  });

  for (const width of [80, 120]) {
    it(`a digest turn is listed with its origin; the state line fits at ${width} columns (snapshot)`, () => {
      const lines = renderAide(frame(width, { aide: withDigest(SKIP), turns: [...aideTurns.slice(0, 2), digestTurn], height: 40 }));
      const text = lines.join("\n");
      expect(text).toMatch(/#5 \d\d:\d\d digest digest answered/);
      expect(text).toContain("2 of 24 digest wakes");
      expect(text).toContain("digests: ");
      expect(lines.every((l) => textWidth(l) <= width)).toBe(true);
      expect(text).toMatchSnapshot();
    });
  }
});

// RL-55 AC-14 (docs/specs/RL-55.md, REQ-FU-8): followAide. Written from the spec only. The export
// is read at run time, so a missing export fails the test.
describe("RL-55 AC-14 followAide", () => {
  const aide = (sid: string, state: Session["state"]): Session => ({ ...base(sid, { state }), role: "aide" }) as Session;
  type Follow = (list: readonly Session[], selected: string | undefined, onAide: boolean) => string | undefined;
  const followAide = (): Follow => {
    const f = (renderModule as Record<string, unknown>).followAide;
    expect(f, "src/cli/tui/render.ts exports followAide").toBeTypeOf("function");
    return f as Follow;
  };

  it("RL-55 AC-14 the old aide ended and a new live aide: onAide true gives the new id, false the old id, no live aide the old id", () => {
    const old = aide("aide-old", "ended");
    const neu = aide("aide-new", "idle");
    expect(groupOf(old)).not.toBe("AIDE");
    expect(groupOf(neu)).toBe("AIDE");
    const f = followAide();
    const list = [sessions[0]!, old, neu];
    expect(f(list, "aide-old", true)).toBe("aide-new");
    expect(f(list, "aide-old", false)).toBe("aide-old");
    expect(f([sessions[0]!, old], "aide-old", true)).toBe("aide-old");
    // The cursor already on the live aide stays there.
    expect(f(list, "aide-new", true)).toBe("aide-new");
  });
});

// RL-56 WP-4: the N panel (plan docs/plans/2026-12-18-tui-tmux-sessions.md §4.4).
describe("RL-56 the new-session panel", () => {
  const entries = [
    { name: ".config", path: "/home/a/src/.config", git: false },
    { name: "alpha", path: "/home/a/src/alpha", git: true },
    { name: "Beta", path: "/home/a/src/Beta", git: false },
    { name: "mesh-harness", path: "/home/a/src/mesh-harness", git: true },
  ];
  const state = (over: Partial<NewPanelState> = {}): NewPanelState => ({ root: "/home/a/src", dir: "/home/a/src", entries, filter: "", cursor: 0, ...over });
  const labels = (s: NewPanelState) => newPanelRows(s).map((r) => r.label);

  it("test_RL56_picker_rows: rows: . first, .. next, then the non-hidden folders", () => {
    expect(labels(state())).toEqual([".  start here (src)", "..", "alpha", "Beta", "mesh-harness"]);
    const rows = newPanelRows(state());
    expect(rows[0]).toEqual({ kind: "here", label: ".  start here (src)", path: "/home/a/src" });
    expect(rows[1]).toEqual({ kind: "up", label: "..", path: "/home/a" });
    expect(rows[2]).toEqual({ kind: "folder", label: "alpha", path: "/home/a/src/alpha", git: true });
  });

  it("test_RL56_picker_rows_filter: rows: the filter matches case-insensitively and keeps . and ..", () => {
    expect(labels(state({ filter: "b" }))).toEqual([".  start here (src)", "..", "Beta"]);
    expect(labels(state({ filter: "HARN" }))).toEqual([".  start here (src)", "..", "mesh-harness"]);
    expect(labels(state({ filter: "zzz" }))).toEqual([".  start here (src)", ".."]);
  });

  it("test_RL56_picker_rows_hidden: rows: a filter starting with . shows hidden folders", () => {
    expect(labels(state({ filter: "." }))).toContain(".config");
    expect(labels(state({ filter: ".co" }))).toEqual([".  start here (src)", "..", ".config"]);
    expect(labels(state())).not.toContain(".config");
  });

  it("test_RL56_picker_rows_root: rows: no .. at /", () => {
    expect(labels(state({ dir: "/", entries: [{ name: "etc", path: "/etc", git: false }] }))).toEqual([".  start here (/)", "etc"]);
  });

  it("test_RL56_picker_firstFolderRow: firstFolderRow: row 3 under ..; row 2 at /; row 1 with no folder", () => {
    expect(firstFolderRow(newPanelRows(state()))).toBe(2);
    expect(firstFolderRow(newPanelRows(state({ dir: "/", entries: [{ name: "etc", path: "/etc", git: false }] })))).toBe(1);
    expect(firstFolderRow(newPanelRows(state({ filter: "zzz" })))).toBe(0);
  });

  it("test_RL56_picker_tildePath: tildePath", () => {
    expect(tildePath("/home/a/src", "/home/a")).toBe("~/src");
    expect(tildePath("/home/a", "/home/a")).toBe("~");
    expect(tildePath("/home/ab", "/home/a")).toBe("/home/ab");
    expect(tildePath("/srv", undefined)).toBe("/srv");
  });

  it("test_RL56_render_panel_snapshot: renders exactly height lines with the title, the filter, the git mark and the footer", () => {
    const lines = renderNewSession(state({ cursor: 2, filter: "" }), { width: 80, height: 24, header: "mesh 0.0.0 · ariel", color: false, home: "/home/a" });
    expect(lines).toHaveLength(24);
    expect(lines[2]).toBe("New Claude session in: ~/src");
    expect(lines[3]).toBe("filter: ▏");
    expect(lines).toContain("› alpha         git");
    expect(lines).toContain("  Beta");
    expect(lines.at(-1)).toBe(NEW_FOOTER);
    for (const l of lines) expect(textWidth(l)).toBeLessThanOrEqual(80);
    expect(lines.join("\n")).toMatchSnapshot();
  });

  it("test_RL56_picker_short_terminal: a status sits above the footer; the cursor stays in view on a short terminal", () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ name: `d${String(i).padStart(2, "0")}`, path: `/x/d${String(i).padStart(2, "0")}`, git: false }));
    const lines = renderNewSession(state({ dir: "/x", entries: many, cursor: 40 }), { width: 80, height: 12, header: "h", color: false, status: "boom" });
    expect(lines).toHaveLength(12);
    expect(lines.at(-2)).toBe("boom");
    expect(lines).toContain("› d38");
  });

  it("test_RL56_hints_N_new: the sessions hints name N new (RL-62: at 120 columns and more); n is in ?", () => {
    const hints = render({ sessions, messages: [], now: NOW, width: 300, height: 30, header: "h", color: false }).at(-1) ?? "";
    expect(hints).toBe("⏎ jump · s say · i next · / find · N new · ? keys · q quit");
    expect(render({ sessions, messages: [], now: NOW, width: 119, height: 30, header: "h", color: false }).at(-1)).not.toContain("N new");
    expect(keyLines(120).join("\n")).toContain("n take the next ready step");
  });
});

describe("RL-62 WP4 hint lines, keys overlay and header counters", () => {
  const line = (row: HintContext | undefined, width = 200, o: Record<string, unknown> = {}) => hintLine(listHints({ row, width, ...o }), width);

  it("test_RL62_REQ5_hint_line_per_context: the table of §3.3, exactly", () => {
    expect(line("session")).toBe("⏎ jump · s say · i next · / find · N new · ? keys · q quit");
    expect(line("parent-folded")).toBe("⏎ jump · → unfold · s say · i next · / find · N new · ? keys · q quit");
    expect(line("parent-open")).toBe("⏎ jump · ← fold · s say · i next · / find · N new · ? keys · q quit");
    expect(line("child")).toBe("⏎ jump to its parent · i next · / find · ? keys · q quit");
    expect(line("ended")).toBe("⏎ how to resume · i next · / find · ? keys · q quit");
    expect(line("item")).toBe("⏎ open · z snooze 1h · i next · / find · ? keys · q quit");
    expect(line("debrief")).toBe("⏎ open · z snooze 1h · b next debrief · i next · ? keys · q quit");
    // Default: from onItem (0.1.82 callers).
    expect(line(undefined, 200, { onItem: true })).toBe(line("item"));
    expect(line(undefined)).toBe(line("session"));
  });

  it("test_RL62_REQ5_hint_prefixes_N_new_and_width: prefixes first in order; N new from 120 columns; the widest is at most 80", () => {
    expect(line("session", 200, { find: "x", killKey: true, upgradeKey: true, loginKey: true })).toBe("Esc clears find · x kill · U upgrade · l log in · ⏎ jump · s say · i next · / find · N new · ? keys · q quit");
    expect(line("session", 119)).toBe("⏎ jump · s say · i next · / find · ? keys · q quit");
    expect(line("session", 120)).toContain("N new");
    const contexts: HintContext[] = ["session", "parent-open", "parent-folded", "child", "child-loose", "ended", "item", "debrief"];
    for (const c of contexts) {
      expect(guardWidth(line(c)), c).toBeLessThanOrEqual(80);
      // No decision on a closed row (C-9), no t (the aide line says t asks), none of the keys moved to ?.
      expect(line(c), c).not.toMatch(/(^| )y /);
      for (const k of ["t ask", "o offer", "L labels", "a autopilot", "n next step", "c settings", "g goals", "m machines", "p pulses", "r refresh", "w layout", "j k"]) expect(line(c), c).not.toContain(k);
    }
    // Under 100 columns the priority drop: / find goes after N new.
    expect(line("parent-open", 60)).toBe("⏎ jump · ← fold · s say · i next · ? keys · q quit");
  });

  it("test_RL62_REQ6_every_removed_key_is_in_the_overlay", () => {
    const all = keyLines(200).join("\n");
    for (const k of ["a autopilot", "L labels", "n take the next ready step", "c settings", "g goals", "p pulses", "m machines", "O offers", "o the first offer", "r refresh", "w next layout", "T the aide", "t ask the aide", "z mark this row read", "Z mark every row read", "↑↓ j k move", "N new session"]) expect(all).toContain(k);
  });

  it("test_RL62_REQ7_overlay_sections: SUB-SESSIONS and DEBRIEFS, with the i / mesh jump --next note", () => {
    const lines = keyLines(200);
    const sub = lines.findIndex((l) => l.startsWith("SUB-SESSIONS"));
    const deb = lines.findIndex((l) => l.startsWith("DEBRIEFS"));
    expect(sub).toBeGreaterThan(0);
    expect(deb).toBeGreaterThan(sub);
    expect(lines[sub]).toContain("→ unfolds a parent · ← folds it");
    expect(lines[sub + 1]).toContain("⏎ on a child jumps to its pane");
    expect(lines[deb]).toContain("b next debrief · ⏎ opens one · inside it, y starts it");
    expect(lines.slice(deb).join("\n")).toContain("i visits debriefs too; mesh jump --next does not");
    expect(lines.join("\n")).toContain("c settings (columns, ctx, layout, aide, bell, Needs-you age, preview, debriefs, sub-sessions)");
  });

  it("test_RL62_REQ8_header_counters_at_200_120_100_96", () => {
    const fy = [
      { key: "plan:G14", kind: "plan", name: "G14", text: "plan v2" },
      { key: "offer:G15.ci", kind: "offer", name: "G15.ci", text: "offered" },
      { key: "failed:G12.tests", kind: "failed", name: "G12.tests", text: "failed" },
      { key: "debrief:G169.debrief", kind: "debrief", name: "G169", text: "debrief" },
    ];
    const v = { sessions, messages: [], now: NOW, height: 30, header: "mesh 0.1.83 · dev01", color: false, forYou: fy, debriefs: 4 };
    const full = "mesh 0.1.83 · dev01 · needs you (2) · decide (2) · offers (1) · debriefs (4)";
    expect(listHeadLine({ ...v, width: 200 })).toBe(full);
    expect(listHeadLine({ ...v, width: 120 })).toBe(full);
    expect(listHeadLine({ ...v, width: 100 })).toBe(full);
    expect(listHeadLine({ ...v, width: 96 })).toBe("mesh 0.1.83 · dev01 · ! 2 · decide 2 · offers 1 · debriefs 4");
    // The aide state at the right, only when given (the TUI gives it only while the aide line is hidden).
    const stopped = listHeadLine({ ...v, width: 120, aide: { text: "aide stopped", dim: true } });
    expect(stopped).toMatch(/^mesh 0\.1\.83 · dev01 · needs you \(2\) · decide \(2\) · offers \(1\) · debriefs \(4\) +aide stopped$/);
    expect(stopped).toHaveLength(120);
    expect(listHeadLine({ ...v, width: 96, aide: { text: "aide down", dim: false } })).toMatch(/debriefs 4 +aide down$/);
    // Too narrow for the right part: it goes; the left is cut to the width.
    expect(listHeadLine({ ...v, width: 70, aide: { text: "aide down", dim: false } })).not.toContain("aide");
    expect(guardWidth(listHeadLine({ ...v, width: 40 }))).toBeLessThanOrEqual(40);
    // No debrief count given: the FOR YOU debrief rows; no FOR YOU: the offers of the view.
    expect(headCounts({ sessions: [], forYou: fy })).toEqual({ needs: 0, forYou: 2, offers: 1, debriefs: 1 });
    expect(headCounts({ sessions: [], offers: 3 })).toEqual({ needs: 0, forYou: 0, offers: 3, debriefs: 0 });
    // A fold row counts its items.
    expect(headCounts({ sessions: [], forYou: [{ key: "older", older: 5 }] }).forYou).toBe(5);
  });

  it("test_RL62_REQ8_header_colours: zeros dim, needs you warn above 0", () => {
    const th = createTheme({}, { depth: "16", ascii: false });
    const v = { sessions, messages: [], now: NOW, width: 200, height: 30, header: "mesh", color: true, theme: th, forYou: [], debriefs: 0 };
    const h = listHeadLine(v);
    expect(h).toContain(th.fg("warn", "needs you (2)"));
    for (const z of ["decide (0)", "offers (0)", "debriefs (0)"]) expect(h).toContain(th.dim(z));
    const none = listHeadLine({ ...v, sessions: [] });
    expect(none).toContain(th.dim("needs you (0)"));
  });
});
