// RL-64 AC-6 (REQ-NYV-7): the subject of a Needs-you key, the same for the personal and the team key of one
// thing. Written from the table of docs/specs/RL-64.md, Part C.

import { describe, expect, it } from "vitest";
import { attentionSubject } from "../src/protocol/index.ts";

describe("RL-64 AC-6 attentionSubject", () => {
  it("test_AC6_pairs_map_to_one_subject", () => {
    const pairs: [string, string, string][] = [
      ["approval:G1:-:-", "plan:G1:-:-", "plan:G1"],
      ["approval:G1:G1.gate:-", "gate:G1:G1.gate:-", "gate:G1.gate"],
      ["question:G1:G1.a:7", "hub-question:G1:G1.a:7", "question:7"],
      ["question:-:-:8", "hub-question:-:-:8", "question:8"],
      ["failed:G1:G1.a:-", "failed:G1:G1.a:-", "failed:G1.a"],
      ["parked:G1:G1.a:-", "parked:G1:G1.a:-", "parked:G1.a"],
      ["paused:G1:G1.a:-", "paused:G1:G1.a:-", "paused:G1.a"],
      ["stalled:G1:G1.a:s-1", "stalled:G1:G1.a:s-1", "stalled:G1.a"],
      ["offer:G1:G1.a:-", "offer:G1:G1.a:-", "offer:G1.a"],
      ["debrief_overdue:G1:G1.d:-", "debrief-overdue:G1:G1.d:-", "debrief-overdue:G1.d"],
      ["needs_you:-:-:sid-1234", "needs-you-session:G1:G1.a:sid-1234", "session:sid-1234"],
      ["needs_you:-:-:sid-5678", "needs-you-session:-:-:sid-5678", "session:sid-5678"],
    ];
    for (const [personal, team, subject] of pairs) {
      expect(attentionSubject(personal), personal).toBe(subject);
      expect(attentionSubject(team), team).toBe(subject);
    }
  });

  it("test_AC6_other_kinds_are_their_own_subject", () => {
    for (const key of [
      "offer_expired:G1:G1.a:-",
      "debrief:G1:G1.d:-",
      "stuck-step:G1:G1.a:-",
      "stuck-session:G1:G1.a:s-1",
      "slot-missed:p-20:2026-12-21T09:00:00.000Z:-",
      "pulse-blocked:p-20:-:-",
      "ready-unclaimed:G1:G1.a:-",
      "plain",
    ]) {
      expect(attentionSubject(key), key).toBe(key);
    }
  });

  it("test_AC6_malformed_keys_have_no_subject", () => {
    for (const key of ["failed:G1:G1.s", "failed::G1.s:-", "failed:G1:G1.s:-:x", "failed", "approval:G1:-", ":G1:-:-", "", "x".repeat(301), "question:G1:G1.a:"]) {
      expect(attentionSubject(key), key).toBeUndefined();
    }
  });
});
