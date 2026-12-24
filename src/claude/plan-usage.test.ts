import { expect, it } from "vitest";
import type { RunOptions } from "./exec.ts";
import { readPlanUsage } from "./plan-usage.ts";

it("asks claude for /usage without hooks, in UTC, and gives nothing when it fails", async () => {
  const calls: { args: readonly string[]; opts: RunOptions | undefined }[] = [];
  const stdout = "Current week (all models): 7% used · resets Dec 28, 2pm (UTC)\n";
  const runner = (code: number) => (_: string, args: readonly string[], opts?: RunOptions) => {
    calls.push({ args, opts });
    return Promise.resolve({ code, stdout, stderr: "" });
  };
  expect((await readPlanUsage(runner(0), "claude", "/state", () => 1))?.sevenDay?.usedPercent).toBe(7);
  expect(calls[0]?.args).toContain('{"disableAllHooks":true}');
  expect(calls[0]?.opts).toMatchObject({ cwd: "/state", env: { TZ: "UTC" } });
  expect(await readPlanUsage(runner(1), "claude", "/state", () => 1)).toBeUndefined();
});
