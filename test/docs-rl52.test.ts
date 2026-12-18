// RL-52 AC-15: the guides name the checkout keys, the main checkout, the refusal stale-checkout and
// the release 0.1.72. Written from docs/specs/RL-52.md only.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("RL-52 AC-15 docs", () => {
  it("RL-52 AC-15 install.md names checkouts, staleCheckout and main checkout", () => {
    const t = read("docs/guide/install.md");
    expect(t).toContain("checkouts");
    expect(t).toContain("staleCheckout");
    expect(t).toContain("main checkout");
  });

  it("RL-52 AC-15 scheduled-reviews.md has the rows checkouts and staleCheckout", () => {
    const t = read("docs/guide/scheduled-reviews.md");
    expect(t).toMatch(/^\|\s*`?checkouts`?\s*\|/m);
    expect(t).toMatch(/^\|\s*`?staleCheckout`?\s*\|/m);
  });

  it("RL-52 AC-15 aide.md names stale-checkout", () => {
    expect(read("docs/guide/aide.md")).toContain("stale-checkout");
  });

  it("RL-52 AC-15 operations.md names 0.1.72", () => {
    expect(read("docs/guide/operations.md")).toContain("0.1.72");
  });
});
