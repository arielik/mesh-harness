// RL-46 AC-12 (REQ-PR-11), the wire part: `mesh assign`, `mesh withdraw`, `mesh take`, `mesh stop`
// and `mesh pulse pause|resume|fire [--trial]` send the same method, path and body as 0.1.64, and no
// `x-mesh-proposed-by` header, after they build their requests with `hubOps`. This part holds at
// 0.1.64 too; the builder part (src/core/hub-ops.test.ts) is red until `hubOps` exists. Written from
// docs/specs/RL-46.md only.

import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatch } from "../src/cli/commands.ts";
import type { CliEnv } from "../src/cli/context.ts";
import { meshCommands } from "../src/cli/mesh-commands.ts";
import { resolvePaths } from "../src/protocol/index.ts";
import { Relay } from "./helpers/relay-kit.ts";
import type { Person } from "./helpers/world.ts";

let r: Relay | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await r?.stop();
  r = undefined;
});

interface Sent {
  method: string;
  path: string;
  body?: unknown;
  proposedBy: string | null;
}

/** Run `mesh <args>` as on `p`'s machine; returns the hub requests with their bodies. */
async function wire(p: Person, hubUrl: string, args: string[]): Promise<Sent[]> {
  const paths = resolvePaths({ MESH_CONFIG_DIR: p.dir, MESH_STATE_DIR: join(p.dir, "state"), CLAUDE_CONFIG_DIR: join(p.dir, "claude") }, p.dir);
  const c: CliEnv = { io: { out: () => undefined, err: () => undefined }, paths, env: {}, cwd: p.dir, self: ["mesh"], version: "0.0.0" };
  const sent: Sent[] = [];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith(hubUrl)) {
      const b = init?.body;
      sent.push({ method: init?.method ?? "GET", path: new URL(url).pathname, ...(typeof b === "string" ? { body: JSON.parse(b) } : {}), proposedBy: new Headers(init?.headers).get("x-mesh-proposed-by") });
    }
    return real(input, init);
  });
  try {
    await dispatch(args, meshCommands(c), "0.0.0", () => undefined);
  } catch {
    // A refused request is still on the wire; only the request matters here.
  } finally {
    vi.restoreAllMocks();
  }
  return sent;
}

describe("RL-46 AC-12 the CLI requests on the wire", { timeout: 60_000 }, () => {
  it("test_AC12_same_method_path_and_body_as_0_1_64", async () => {
    r = await Relay.start(["ann"]);
    const p = await r.w.person("ann", "svc");
    const url = r.w.hub.url;
    const rows: { args: string[]; want: Omit<Sent, "proposedBy"> }[] = [
      { args: ["assign", "G1.a", "--to", "box"], want: { method: "POST", path: "/v1/steps/G1.a/assign", body: { to: "box", stick: false } } },
      { args: ["assign", "G1", "--to", "box", "--stick", "--note", "x"], want: { method: "POST", path: "/v1/goals/G1/assign", body: { to: "box", stick: true, note: "x" } } },
      { args: ["withdraw", "G1.a"], want: { method: "POST", path: "/v1/steps/G1.a/withdraw", body: {} } },
      { args: ["withdraw", "G1"], want: { method: "POST", path: "/v1/goals/G1/withdraw", body: {} } },
      { args: ["take", "G1.a"], want: { method: "POST", path: "/v1/steps/G1.a/take", body: {} } },
      { args: ["stop", "G1.a", "wrong", "base"], want: { method: "POST", path: "/v1/steps/G1.a/stop-run", body: { reason: "wrong base" } } },
      { args: ["pulse", "pause", "p-1"], want: { method: "POST", path: "/v1/pulses/p-1/pause", body: {} } },
      { args: ["pulse", "resume", "p-1"], want: { method: "POST", path: "/v1/pulses/p-1/resume", body: {} } },
      { args: ["pulse", "fire", "p-1"], want: { method: "POST", path: "/v1/pulses/p-1/fire", body: {} } },
      { args: ["pulse", "fire", "p-1", "--trial"], want: { method: "POST", path: "/v1/pulses/p-1/fire", body: { trial: true } } },
    ];
    for (const row of rows) {
      const sent = await wire(p, url, row.args);
      expect(sent, row.args.join(" ")).toEqual([{ ...row.want, proposedBy: null }]);
    }
  });
});
