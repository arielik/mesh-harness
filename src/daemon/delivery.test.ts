import { describe, expect, it } from "vitest";
import type { Session } from "../protocol/index.ts";
import { planDelivery } from "./delivery.ts";

const base: Session = {
  sid: "s1",
  claudeSessionIds: ["c1"],
  pid: 100,
  cwd: "/w",
  kind: "interactive",
  pane: "%1",
  state: "idle",
  quiet: false,
  startedAt: 0,
  lastEventAt: 0,
  turns: 0,
  humanPrompts: 0,
  seenByReconciler: true,
  observed: { at: 1000, status: "idle" },
};

describe("planDelivery", () => {
  it("pastes into the pane of an idle session whose prompt is free", () => {
    expect(planDelivery(base, 1000)).toEqual({ method: "paste", pane: "%1" });
  });

  it("RL-67 REQ-DP-15: pastes when only a background command keeps an idle Claude working", () => {
    const dev: Session = { ...base, state: "working", shells: 1, lastTurnStartAt: 500 };
    expect(planDelivery(dev, 1000)).toEqual({ method: "paste", pane: "%1" });
    // A turn that began after the reading, a busy Claude and a suspended one wait for the Stop hook.
    expect(planDelivery({ ...dev, lastTurnStartAt: 1500 }, 2000)).toEqual({ method: "stop" });
    expect(planDelivery({ ...dev, observed: { at: 1000, status: "busy" } }, 1000)).toEqual({ method: "stop" });
    expect(planDelivery({ ...dev, suspended: true }, 1000)).toEqual({ method: "stop" });
  });

  it("RL-37: never types into the pane of a suspended session (it shows another program)", () => {
    expect(planDelivery({ ...base, suspended: true }, 1000)).toMatchObject({ method: "wait", reason: expect.stringContaining("suspended") });
  });
});
