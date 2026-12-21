// RL-65 AC-20 and AC-21: the features and the doc entries (docs/specs/RL-65.md, Part E).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CLI_FEATURES } from "../src/cli/commands.ts";
import { Pk } from "./helpers/pulse-kit.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
let k: Pk | undefined;
afterEach(async () => {
  await k?.stop();
  k = undefined;
});

describe("RL-65 AC-20 the features", () => {
  it("RL-65 AC-20 /healthz lists usage-hold, pulse-spread and debrief-skip; the CLI lists checkout-update", async () => {
    k = await Pk.start();
    expect((await k.w.call(undefined as never, "GET", "/healthz")).json.features).toEqual(expect.arrayContaining(["usage-hold", "pulse-spread", "debrief-skip"]));
    expect(CLI_FEATURES).toContain("checkout-update");
  });
});

describe("RL-65 AC-21 the docs", () => {
  it("RL-65 AC-21 events.md has the three events and the new reasons; the guides have the paragraphs", () => {
    const ev = read("docs/events.md");
    for (const e of ["machine.usage_limited", "machine.usage_resumed", "run.usage_held"]) expect(ev).toMatch(new RegExp(`^\\| \`${e.replace(".", "\\.")}\` \\|`, "m"));
    const row = (type: string) => ev.split("\n").find((l) => l.startsWith(`| \`${type}\` |`)) ?? "";
    expect(row("pulse.skipped")).toMatch(/`debrief_open`.*`debrief`.*`goal`/);
    expect(row("pulse.missed")).toContain("`usage_limit`");
    expect(row("step.offer_withdrawn")).toContain("`usage limit`");
    const ops = read("docs/guide/operations.md");
    expect(ops).toContain("fast-forwarded");
    expect(ops).toContain("fetch failed");
    expect(ops).toContain("not fast-forwarded");
    expect(ops).toMatch(/usage hold/i);
    expect(ops).toContain("machine.usage_resumed");
    const sr = read("docs/guide/scheduled-reviews.md");
    expect(sr).toMatch(/spread/i);
    expect(sr).toContain("55 minutes");
    expect(sr).toContain("skipUndebriefed");
    expect(sr).toContain("debrief_open");
  });
});
