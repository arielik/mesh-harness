// RL-43 docs (REQ-SR-9): status.md names the eight commands, the route, its codes and the five
// --json additions; README.md and concepts.md link it.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("RL-43 REQ-SR-9 docs", () => {
  it("RL-43 docs status.md", () => {
    const s = read("docs/guide/status.md");
    for (const c of ["attention", "questions", "stuck", "runs", "health", "debriefs", "changes", "audit"]) expect(s, c).toContain(`mesh ${c}`);
    expect(s).toContain("GET /local/read/:view");
    for (const code of ["view-unknown", "view-args", "team-forbidden", "hub-unreachable", "hub-login"]) expect(s, code).toContain(`\`${code}\``);
    for (const j of ["mesh goal ls", "mesh goal show", "mesh show", "mesh next", "mesh decider list"]) expect(s, j).toMatch(new RegExp(`${j}[^\\n]*--json`));
    expect(s).toContain("offline");
    expect(s).toContain("the hub is offline: ");
  });

  it("RL-43 docs README and concepts link status.md", () => {
    const readme = read("docs/README.md");
    expect(readme).toContain("[Status reads](guide/status.md)");
    expect(readme).toMatch(/see what needs you, what is stuck, how the last audit\s+went/);
    const concepts = read("docs/guide/concepts.md");
    expect(concepts).toContain("(status.md)");
  });
});
