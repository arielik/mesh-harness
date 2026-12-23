import { describe, expect, it } from "vitest";
import { StatusLineInput } from "./hooks.ts";
import { sameUsage, usageFromStatusLine, usageText } from "./usage.ts";

describe("account usage from the status line", () => {
  // As Claude Code 2.1.357 gave it on a plan with no 5-hour window.
  const real = { session_id: "d8", model: { id: "claude-opus-5-6" }, rate_limits: { seven_day: { used_percentage: 51, resets_at: 1798466400 } } };

  it("reads the windows Claude Code gives, in ms", () => {
    const u = usageFromStatusLine(StatusLineInput.parse(real), 5);
    expect(u).toEqual({ sevenDay: { usedPercent: 51, resetsAt: 1798466400_000 }, at: 5 });
  });

  it("has no usage without rate_limits, and drops a window it cannot read", () => {
    expect(usageFromStatusLine(StatusLineInput.parse({ session_id: "x" }), 1)).toBeUndefined();
    const odd = StatusLineInput.parse({ rate_limits: { five_hour: { used_percentage: "a" }, seven_day: real.rate_limits.seven_day } });
    expect(usageFromStatusLine(odd, 1)?.fiveHour).toBeUndefined();
    expect(StatusLineInput.parse({ rate_limits: "x" }).rate_limits).toBeUndefined();
  });

  it("compares the numbers, not the time", () => {
    const a = usageFromStatusLine(StatusLineInput.parse(real), 1);
    expect(sameUsage(a, usageFromStatusLine(StatusLineInput.parse(real), 2))).toBe(true);
    expect(sameUsage(a, undefined)).toBe(false);
  });

  it("writes 5h then 7d, and leaves out a window that has reset", () => {
    const u = { fiveHour: { usedPercent: 22.6, resetsAt: 2_000 }, sevenDay: { usedPercent: 51, resetsAt: 9_000 }, at: 0 };
    expect(usageText(u, 1_000)).toBe("5h 23% · 7d 51%");
    expect(usageText(u, 3_000)).toBe("7d 51%");
    expect(usageText(u, 10_000)).toBe("");
    expect(usageText(undefined, 0)).toBe("");
  });
});
