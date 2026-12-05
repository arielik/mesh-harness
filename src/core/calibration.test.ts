// RL-31 AC-05 and AC-10 (unit): an overruled stage decision is flagged reverted (REQ-OVR-8), the
// overrule share of a decider ref (REQ-SUSP-6), the suspension that covers a decider (Terminology)
// and the deciding entry (Terminology). Written from docs/specs/RL-31.md.

import { describe, expect, it } from "vitest";
import type { DeciderSuspension, DispositionRow, ItemHistoryEntry } from "../protocol/index.ts";
import { coveredBy, flagEntries, overruleShare } from "./calibration.ts";
import { isDeciding } from "./review.ts";

const L = "p|alpha|auditor";
const DEPUTY = { kind: "agent" as const, key: "acme/deputy", hash: "aaaa1111" };
const FILER = { kind: "agent" as const, key: "acme/filer", hash: "cccc3333" };
const ANN = { kind: "person" as const, user: "ann" };

type Disp = Extract<ItemHistoryEntry, { kind: "disposition" }>;
const disp = (o: Partial<Disp> & Pick<Disp, "from" | "to" | "at">): ItemHistoryEntry =>
  ({ goal: "G1", step: "G1.deputy", round: 1, kind: "disposition", disposition: o.to, reason: "r", decider: DEPUTY, via: "stage", ...o }) as ItemHistoryEntry;
const rowOf = (fp: string, h: ItemHistoryEntry): DispositionRow => {
  const e = h as Disp;
  return { lineage: L, fp, goal: e.goal, step: e.step, round: e.round, disposition: e.disposition, from: e.from as DispositionRow["from"], reason: e.reason, decider: e.decider, via: e.via, ...(e.overrules ? { overrules: e.overrules } : {}), at: e.at };
};

describe("RL-31 deciding entries", () => {
  it("test_AC03_is_deciding", () => {
    expect(isDeciding(disp({ from: "confirmed", to: "accepted", at: 1 }))).toBe(true);
    expect(isDeciding(disp({ from: "accepted", to: "accepted", at: 2, link: "x", decider: FILER }))).toBe(false);
    expect(isDeciding({ goal: "G1", step: "G1.audit", round: 1, from: null, to: "open", at: 1, kind: "fold", mark: "new" })).toBe(false);
    expect(isDeciding({ goal: "G1", step: "G1.d", round: 1, from: "accepted", to: "confirmed", at: 3, kind: "revert", disposition: "accepted", decider: ANN, via: "ui" })).toBe(true);
  });
});

describe("RL-31 AC-05 flagEntries and overrules", () => {
  it("test_AC05_overruled_stage_decision_is_reverted", () => {
    const d1 = disp({ from: "confirmed", to: "dismissed", at: 10 });
    const o1 = disp({ from: "dismissed", to: "confirmed", at: 20, decider: ANN, via: "overrule", overrules: { key: "acme/deputy", hash: "aaaa1111", disposition: "dismissed", round: 1, at: 10 } });
    const d2 = disp({ from: "confirmed", to: "dismissed", at: 10 });
    const h = new Map([
      ["i1", [d1, o1]],
      ["i2", [d2]],
    ]);
    const rows = [rowOf("i1", d1), rowOf("i2", d2), rowOf("i1", o1)];
    const out = flagEntries(rows, (_l, fp) => h.get(fp) ?? []);
    expect(out.map((e) => [e.fp, e.at, e.reverted])).toStrictEqual([
      ["i1", 10, true],
      ["i2", 10, false],
      ["i1", 20, false],
    ]);
  });

  it("test_AC05_filer_link_between_does_not_count", () => {
    const d1 = disp({ from: "confirmed", to: "accepted", at: 10 });
    const f1 = disp({ from: "accepted", to: "accepted", at: 15, decider: FILER, step: "G1.file", link: "https://t/1" });
    const o1 = disp({ from: "accepted", to: "dismissed", at: 20, decider: ANN, via: "overrule", overrules: { key: "acme/deputy", hash: "aaaa1111", disposition: "accepted", round: 1, at: 10 } });
    const hist = [d1, f1, o1];
    const out = flagEntries([rowOf("i1", d1), rowOf("i1", f1), rowOf("i1", o1)], () => hist);
    expect(out.map((e) => e.reverted)).toStrictEqual([true, false, false]);
    // Control: an overrule that references another decision does not flag this one.
    const o2 = disp({ ...o1, overrules: { key: "acme/deputy", hash: "aaaa1111", disposition: "accepted", round: 1, at: 9 } } as never);
    const out2 = flagEntries([rowOf("i1", d1), rowOf("i1", f1), rowOf("i1", o2)], () => [d1, f1, o2]);
    expect(out2.map((e) => e.reverted)).toStrictEqual([false, false, false]);
  });
});

describe("RL-31 AC-10 overruleShare", () => {
  it("test_AC10_counts_deciding_stage_decisions_and_overrules", () => {
    const ref = { key: "acme/deputy", hash: "aaaa1111" };
    const a = disp({ from: "confirmed", to: "accepted", at: 100 });
    const af = disp({ from: "accepted", to: "accepted", at: 101, decider: FILER, step: "G1.file", link: "l" });
    const ao = disp({ from: "accepted", to: "dismissed", at: 102, decider: ANN, via: "overrule", overrules: { ...ref, disposition: "accepted", round: 1, at: 100 } });
    const b = disp({ from: "confirmed", to: "deferred", at: 100 });
    const old = disp({ from: "confirmed", to: "dismissed", at: 5 });
    const other = disp({ from: "confirmed", to: "dismissed", at: 100, decider: { kind: "agent", key: "acme/deputy", hash: "ffff0000" } });
    const h = new Map<string, ItemHistoryEntry[]>([
      ["a", [a, af, ao]],
      ["b", [b]],
      ["old", [old]],
      ["other", [other]],
    ]);
    const rows = [rowOf("a", a), rowOf("a", af), rowOf("a", ao), rowOf("b", b), rowOf("old", old), rowOf("other", other)];
    expect(overruleShare(rows, (_l, fp) => h.get(fp) ?? [], ref, 50)).toStrictEqual({ decisions: 2, overruled: 1 });
    // The filer never counts toward its own share.
    expect(overruleShare(rows, (_l, fp) => h.get(fp) ?? [], { key: "acme/filer", hash: "cccc3333" }, 50)).toStrictEqual({ decisions: 0, overruled: 0 });
    expect(overruleShare(rows, (_l, fp) => h.get(fp) ?? [], ref, 0)).toStrictEqual({ decisions: 3, overruled: 1 });
  });
});

describe("RL-31 coveredBy", () => {
  it("test_AC09_suspension_covers", () => {
    const s = (key: string, hash?: string): DeciderSuspension => ({ key, ...(hash ? { hash } : {}), by: { kind: "person", user: "bob" }, reason: "r", at: 1 });
    expect(coveredBy([s("acme/deputy")], { key: "acme/deputy", hash: "aaaa1111" })?.key).toBe("acme/deputy");
    expect(coveredBy([s("acme/deputy")], { key: "acme/deputy" })?.key).toBe("acme/deputy");
    expect(coveredBy([s("acme/deputy", "bbbb2222")], { key: "acme/deputy", hash: "aaaa1111" })).toBeUndefined();
    expect(coveredBy([s("acme/deputy", "bbbb2222")], { key: "acme/deputy" })).toBeUndefined();
    expect(coveredBy([s("acme/deputy", "aaaa1111")], { key: "acme/deputy", hash: "aaaa1111" })?.hash).toBe("aaaa1111");
    expect(coveredBy([s("acme/other")], { key: "acme/deputy", hash: "aaaa1111" })).toBeUndefined();
  });
});
