// RL-55 AC-16: the guides name the person's own exit, the window's environment, the starting hint,
// the fresh hub check of `mesh upgrade` and the release 0.1.75. Written from docs/specs/RL-55.md only.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/** The paragraph of the guide that starts with `**<title>.**`. */
const paragraph = (t: string, title: string): string => {
  const at = t.indexOf(`**${title}.**`);
  expect(at, `the paragraph ${title}`).toBeGreaterThanOrEqual(0);
  const end = t.indexOf("\n\n", at);
  return t.slice(at, end < 0 ? undefined : end);
};

describe("RL-55 AC-16 docs", () => {
  it("RL-55 AC-16 aide.md: Crashes names prompt_input_exit or 'ends it in its window'", () => {
    const p = paragraph(read("docs/guide/aide.md"), "Crashes");
    expect(p.includes("prompt_input_exit") || p.includes("ends it in its window"), p).toBe(true);
  });

  it("RL-55 AC-16 aide.md names tmux set-environment -g and NODE_EXTRA_CA_CERTS", () => {
    const t = read("docs/guide/aide.md");
    expect(t).toContain("tmux set-environment -g");
    expect(t).toContain("NODE_EXTRA_CA_CERTS");
  });

  it("RL-55 AC-16 aide.md names Claude is starting in pane", () => {
    expect(read("docs/guide/aide.md")).toContain("Claude is starting in pane");
  });

  it("RL-55 AC-16 install.md says that mesh upgrade checks the hub version again", () => {
    expect(read("docs/guide/install.md")).toMatch(/mesh upgrade`? checks the hub'?s? version again/);
  });

  it("RL-55 AC-16 operations.md names 0.1.75", () => {
    expect(read("docs/guide/operations.md")).toContain("0.1.75 (RL-55)");
  });
});
