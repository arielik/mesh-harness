// RL-48 AC-3 (the rule part, REQ-PIN-2): `pinHolder` and `pinChange` for each rule, with a fixed
// clock. Written from docs/specs/RL-48.md only, blind to the implementation. The module is loaded at
// run time, so a missing module fails these tests (it never skips them).

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the module under test is loaded by path
type Mod = any;
const mod = async (): Promise<Mod> => (await import(/* @vite-ignore */ pathToFileURL(join(import.meta.dirname, "aide-pin.ts")).href)) as Mod;

const NOW = 2_000_000_000_000;
const H = 3_600_000;

interface Row {
  id: string;
  lastSeen: number;
  aide?: { since: number };
}

const row = (id: string, lastSeenAgo: number, since?: number): Row => ({ id, lastSeen: NOW - lastSeenAgo, ...(since !== undefined ? { aide: { since } } : {}) });

describe("RL-48 AC-3 pinHolder", () => {
  it("test_AC3_stale_ms_is_24h", async () => {
    const { AIDE_PIN_STALE_MS } = await mod();
    expect(AIDE_PIN_STALE_MS).toBe(24 * H);
  });

  it("test_AC3_no_row_with_aide_has_no_holder", async () => {
    const { pinHolder } = await mod();
    expect(pinHolder([], NOW)).toBeUndefined();
    expect(pinHolder([row("m-0000000a", 0), row("m-0000000b", 0)], NOW)).toBeUndefined();
  });

  it("test_AC3_the_row_with_aide_seen_within_24h_is_the_holder", async () => {
    const { pinHolder } = await mod();
    const a = row("m-0000000a", 23 * H, NOW - 5 * H);
    expect(pinHolder([row("m-0000000b", 0), a], NOW)).toStrictEqual(a);
  });

  it("test_AC3_stale_at_24h_exactly_and_after", async () => {
    const { pinHolder } = await mod();
    // `now - lastSeen < AIDE_PIN_STALE_MS` is the holder; 24 h exactly is stale.
    expect(pinHolder([row("m-0000000a", 24 * H - 1, NOW - 30 * H)], NOW)?.id).toBe("m-0000000a");
    expect(pinHolder([row("m-0000000a", 24 * H, NOW - 30 * H)], NOW)).toBeUndefined();
    expect(pinHolder([row("m-0000000a", 25 * H, NOW - 30 * H)], NOW)).toBeUndefined();
  });

  it("test_AC3_largest_since_wins_and_others_are_never_holders", async () => {
    const { pinHolder } = await mod();
    const older = row("m-0000000a", 0, NOW - 10 * H);
    const newer = row("m-0000000b", 0, NOW - 2 * H);
    expect(pinHolder([older, newer], NOW)?.id).toBe("m-0000000b");
    expect(pinHolder([newer, older], NOW)?.id).toBe("m-0000000b");
    // The newest pin is stale: no holder, also when an older pin was seen recently.
    const staleNewest = row("m-0000000c", 25 * H, NOW - H);
    expect(pinHolder([older, staleNewest], NOW)).toBeUndefined();
  });

  it("test_AC3_tie_smallest_id_by_code_point", async () => {
    const { pinHolder } = await mod();
    const s = NOW - 3 * H;
    // "B" (U+0042) is before "a" (U+0061) by code point, not by locale order.
    const rows = [row("m-a", 0, s), row("m-B", 0, s), row("m-c", 0, s)];
    expect(pinHolder(rows, NOW)?.id).toBe("m-B");
    expect(pinHolder([...rows].reverse(), NOW)?.id).toBe("m-B");
  });
});

describe("RL-48 AC-3 pinChange", () => {
  const A = "m-0000000a";
  const B = "m-0000000b";
  const C = "m-0000000c";

  it("test_AC3_claim_by_holder_keeps", async () => {
    const { pinChange } = await mod();
    expect(pinChange([row(A, 0, NOW - H), row(B, 0)], A, "claim", NOW)).toStrictEqual({ kind: "keep" });
  });

  it("test_AC3_claim_by_other_refuses_with_holder", async () => {
    const { pinChange } = await mod();
    const a = row(A, 0, NOW - H);
    expect(pinChange([a, row(B, 0)], B, "claim", NOW)).toStrictEqual({ kind: "refuse", holder: a });
  });

  it("test_AC3_claim_with_no_pin_writes", async () => {
    const { pinChange } = await mod();
    const c = pinChange([row(A, 0), row(B, 0)], B, "claim", NOW);
    expect(c).toMatchObject({ kind: "write", set: B, clear: [], cause: "claim" });
    expect(c.from).toBeUndefined();
  });

  it("test_AC3_claim_over_stale_clears_every_other_pin_from_the_newest_stale", async () => {
    const { pinChange } = await mod();
    const rows = [row(A, 30 * H, NOW - 40 * H), row(B, 0), row(C, 26 * H, NOW - 27 * H)];
    const c = pinChange(rows, B, "claim", NOW);
    expect(c).toMatchObject({ kind: "write", set: B, from: C, cause: "claim" });
    expect([...c.clear].sort()).toStrictEqual([A, C]);
  });

  it("test_AC3_take_by_holder_keeps", async () => {
    const { pinChange } = await mod();
    expect(pinChange([row(A, 0, NOW - H), row(B, 0)], A, "take", NOW)).toStrictEqual({ kind: "keep" });
  });

  it("test_AC3_take_from_holder", async () => {
    const { pinChange } = await mod();
    const c = pinChange([row(A, 0, NOW - H), row(B, 0)], B, "take", NOW);
    expect(c).toStrictEqual({ kind: "write", set: B, clear: [A], from: A, cause: "take" });
  });

  it("test_AC3_take_with_no_holder_is_a_claim", async () => {
    const { pinChange } = await mod();
    const none = pinChange([row(A, 0), row(B, 0)], B, "take", NOW);
    expect(none).toMatchObject({ kind: "write", set: B, clear: [], cause: "claim" });
    expect(none.from).toBeUndefined();
    const stale = pinChange([row(A, 25 * H, NOW - 30 * H), row(B, 0)], B, "take", NOW);
    expect(stale).toStrictEqual({ kind: "write", set: B, clear: [A], from: A, cause: "claim" });
  });

  it("test_AC3_take_by_a_row_with_an_old_pin_clears_the_holder", async () => {
    const { pinChange } = await mod();
    // B has an older pin (never a holder); A holds. A take by B sets B and clears A (B is set, not cleared).
    const c = pinChange([row(A, 0, NOW - H), row(B, 0, NOW - 5 * H)], B, "take", NOW);
    expect(c).toMatchObject({ kind: "write", set: B, from: A, cause: "take" });
    expect(c.clear).toStrictEqual([A]);
  });

  it("test_AC3_release_by_a_row_with_aide_writes", async () => {
    const { pinChange } = await mod();
    expect(pinChange([row(A, 0, NOW - H), row(B, 0)], A, "release", NOW)).toStrictEqual({ kind: "write", clear: [A], from: A, cause: "release" });
    // A stale pin of the target is released too (the row has `aide`).
    expect(pinChange([row(A, 30 * H, NOW - 31 * H)], A, "release", NOW)).toStrictEqual({ kind: "write", clear: [A], from: A, cause: "release" });
  });

  it("test_AC3_release_by_a_row_without_aide_keeps", async () => {
    const { pinChange } = await mod();
    expect(pinChange([row(A, 0, NOW - H), row(B, 0)], B, "release", NOW)).toStrictEqual({ kind: "keep" });
    expect(pinChange([row(A, 0), row(B, 0)], A, "release", NOW)).toStrictEqual({ kind: "keep" });
  });

  it("test_AC3_after_a_write_at_most_one_row_has_aide", async () => {
    const { pinChange } = await mod();
    const rows = [row(A, 30 * H, NOW - 40 * H), row(B, 0), row(C, 0, NOW - 2 * H)];
    for (const target of [A, B, C]) {
      for (const op of ["claim", "take", "release"] as const) {
        const c = pinChange(rows, target, op, NOW);
        if (c.kind !== "write") continue;
        const after = rows.map((r) => (c.clear.includes(r.id) ? r.id === c.set : r.aide !== undefined || r.id === c.set));
        expect(after.filter(Boolean).length, `${op} ${target}`).toBeLessThanOrEqual(1);
      }
    }
  });
});
