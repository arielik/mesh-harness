// RL-2 CLI against a World hub: `mesh items`, the `skipped` mark of `mesh goal show`, `mesh help`.
// Criterion AC-23. Written from the spec's contracts only (docs/specs/RL-2.md).

import { afterEach, describe, expect, it } from "vitest";
import { ALPHA, disp, fpOf, item, L, rec, relayPlan, Rk, S, type RCast } from "./helpers/review-kit.ts";

let k: Rk;
let c: RCast;
afterEach(async () => {
  await k?.r.stop();
});

const A = fpOf("A");
const B = fpOf("B");

/** Lineage L: G1 raises A (S1) and B; G2 raises A only (B resolved). Returns the goal ids. */
async function seeded(): Promise<{ G1: string; G2: string }> {
  ({ k, c } = await Rk.start());
  const plan = [S.audit(), S.validate()];
  const G1 = await k.goal(c.ann, plan);
  await k.submit(c.ann, `${G1}.audit`, rec({ items: [item("A", { severity: "S1" }), item("B")] }));
  await k.submit(c.ann, `${G1}.validate`, rec({ dispositions: [disp(B, "confirmed")] }));
  const G2 = await k.goal(c.ann, plan);
  await k.submit(c.ann, `${G2}.audit`, rec({ items: [item("A", { severity: "S1" })] }));
  return { G1, G2 };
}

describe("AC-23 mesh items", { timeout: 30_000 }, () => {
  const lineA = `${A}  open  S1  A  src/a.ts  T-A`;
  const lineB = `${B}  resolved  S3  B  src/a.ts  T-B`;

  it("test_AC23_items_lines", async () => {
    await seeded();
    const res = await k.r.cli(c.ann, ["items", L]);
    expect(res.code, res.err).toBe(0);
    const lines = res.out.split("\n").filter((l) => l.trim() !== "");
    expect(lines).toContain(lineA);
    expect(res.out).not.toContain(B);
  });

  it("test_AC23_all", async () => {
    await seeded();
    const res = await k.r.cli(c.ann, ["items", L, "--all"]);
    expect(res.code, res.err).toBe(0);
    const lines = res.out.split("\n").filter((l) => l.trim() !== "");
    expect(lines).toStrictEqual([lineA, lineB]);
  });

  it("test_AC23_empty", async () => {
    ({ k, c } = await Rk.start());
    const res = await k.r.cli(c.ann, ["items", `-|${ALPHA}|nobody`]);
    expect(res.code, res.err).toBe(0);
    expect(res.out.trim()).toBe(`No items in -|${ALPHA}|nobody.`);
  });

  it("test_AC23_json", async () => {
    await seeded();
    const res = await k.r.cli(c.ann, ["items", L, "--json"]);
    expect(res.code, res.err).toBe(0);
    const route = await k.r.call(c.ann, "GET", `/v1/items?lineage=${encodeURIComponent(L)}`);
    expect(JSON.parse(res.out)).toStrictEqual(route.json);
  });

  // RL-35: each item carries the evidence and proposal of the record its `last` names.
  it("test_RL35_json_evidence_proposal", async () => {
    ({ k, c } = await Rk.start());
    const plan = [S.audit(), S.validate()];
    const pipe = "https://ci.example/p/1 job 42 <b>x</b>";
    const G1 = await k.goal(c.ann, plan);
    await k.submit(c.ann, `${G1}.audit`, rec({ items: [item("A", { evidence: [{ path: "src/a.ts", lines: [3, 4], note: "old" }], proposal: "fix old" }), item("B", { evidence: [{ path: ".gitlab-ci.yml", note: pipe }], proposal: "retry" })] }));
    const G2 = await k.goal(c.ann, plan);
    await k.submit(c.ann, `${G2}.audit`, rec({ items: [item("A", { evidence: [{ path: "src/a.ts", lines: [7, 9], note: "new" }] })] }));
    const res = await k.r.cli(c.ann, ["items", `${G2}.audit`, "--json"]);
    expect(res.code, res.err).toBe(0);
    const byFp = new Map((JSON.parse(res.out) as { items: { fp: string; evidence: unknown; proposal?: string; last: { step: string } }[] }).items.map((i) => [i.fp, i]));
    const a = byFp.get(A);
    expect(a?.last.step).toBe(`${G2}.audit`);
    expect(a?.evidence).toStrictEqual([{ path: "src/a.ts", lines: [7, 9], note: "new" }]);
    expect(a && "proposal" in a).toBe(false);
    // Resolved B keeps the evidence of G1's record, the one that raised it last; the text is passed as is.
    const b = byFp.get(B);
    expect(b?.last.step).toBe(`${G1}.audit`);
    expect(b?.evidence).toStrictEqual([{ path: ".gitlab-ci.yml", note: pipe }]);
    expect(b?.proposal).toBe("retry");
  });

  it("test_AC23_step_id", async () => {
    const { G1 } = await seeded();
    const byLineage = await k.r.cli(c.ann, ["items", L]);
    for (const id of [`${G1}.audit`, `${G1}.validate`]) {
      const res = await k.r.cli(c.ann, ["items", id]);
      expect(res.code, `${id}: ${res.err}`).toBe(0);
      expect(res.out, id).toBe(byLineage.out);
    }
  });

  it("test_AC23_no_record", async () => {
    ({ k, c } = await Rk.start());
    const G = await k.goal(c.ann, [S.audit(), S.step("x")]);
    const res = await k.r.cli(c.ann, ["items", `${G}.x`]);
    expect(res.code).toBe(1);
    expect(res.err).toContain(`${G}.x has no review record`);
  });

  it("test_AC23_show_mark", async () => {
    ({ k, c } = await Rk.start());
    const G = await k.goal(c.ann, relayPlan());
    await k.submit(c.ann, `${G}.audit`, rec());
    expect(await k.state(`${G}.validate`)).toBe("skipped");
    const res = await k.r.cli(c.ann, ["goal", "show", G]);
    expect(res.code, res.err).toBe(0);
    const line = res.out.split("\n").find((l) => l.includes("validate"));
    expect(line, res.out).toBeDefined();
    expect(line).toContain("↷");
    // Control: the done audit keeps its mark.
    expect(res.out.split("\n").find((l) => l.includes("audit"))).toContain("✓");
  });

  it("test_AC23_help", async () => {
    ({ k, c } = await Rk.start());
    const res = await k.r.cli(c.ann, ["help"]);
    expect(res.out).toMatch(/\bitems\b/);
  });
});

// A goal planned with `mesh goal plan <G> --preset <name>` is in the same lineage as a pulse's goal
// from that preset (`<preset>|<repo>|<agent>`), so a repeat finding is a repeat, not new.
describe("goal plan --preset lineage", { timeout: 30_000 }, () => {
  const relayArgs = ["--preset", "audit-relay", "--repo", ALPHA, "--params", "agent=auditor,validator=checker,filer=filer"];

  it("records the preset name in the lineage, like a pulse", async () => {
    ({ k, c } = await Rk.start());
    const lineage = `audit-relay|${ALPHA}|auditor`;
    const goals: string[] = [];
    for (let i = 0; i < 2; i++) {
      const g = await k.r.call(c.ann, "POST", "/v1/goals", { title: `Audit ${i}`, primaryRepo: "svc" });
      expect(g.status, JSON.stringify(g.json)).toBe(201);
      const G = g.json.id as string;
      const res = await k.r.cli(c.ann, ["goal", "plan", G, ...relayArgs]);
      expect(res.code, res.err).toBe(0);
      goals.push(G);
    }
    const [G1, G2] = goals as [string, string];
    const goal = (await k.r.call(c.ann, "GET", `/v1/goals/${G1}`)).json.goal;
    expect(goal.preset.name).toBe("audit-relay");
    const first = await k.submit(c.ann, `${G1}.audit`, rec({ items: [item("A")] }));
    expect(first.review.lineage).toBe(lineage);
    const second = await k.submit(c.ann, `${G2}.audit`, rec({ items: [item("A")] }));
    expect(second.review.lineage).toBe(lineage);
    expect(second.items).toStrictEqual([expect.objectContaining({ fp: A, mark: "repeat" })]);
  });
});
