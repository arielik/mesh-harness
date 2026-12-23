import { describe, expect, it } from "vitest";

describe("where the usage shows", () => {
  it("leads the TUI header's hub part and the mesh status lines", async () => {
    const { hubLabel } = await import("./tui/tui.ts");
    const { printStatus } = await import("./lean-commands.ts");
    const usage = { sevenDay: { usedPercent: 51, resetsAt: Date.now() + 3_600_000 }, at: Date.UTC(2026, 11, 23, 16, 25) };
    const st = { hub: "offline", mode: "team", outbox: 0, host: "h", usage } as never;
    expect(hubLabel(st)).toMatch(/^ · 7d 51% · hub offline/);
    expect(hubLabel({ hub: "ok", mode: "team", outbox: 0, host: "h" } as never)).toBe("");
    const out: string[] = [];
    printStatus({ io: { out: (l: string) => out.push(l), err: () => {} }, env: {}, version: "0.0.0" } as never, st, undefined);
    expect(out).toContain("usage: 7d 51% (as of 16:25 UTC)");
  });
});
