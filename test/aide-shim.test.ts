// RL-44 REQ-AD-8: the shim in aide mode. With a ticket (`MESH_AIDE`) it lists only the aide's tools,
// gives no server instructions, and sends the ticket in every call; without one nothing changes.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/mcp/index.ts";
import { AIDE_TOOL_NAMES, TOOL_NAMES } from "../src/protocol/index.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function connect(aide: string | undefined) {
  const dir = mkdtempSync(join(tmpdir(), "mesh-aide-shim-"));
  dirs.push(dir);
  const config = join(dir, "daemon.json");
  writeFileSync(config, JSON.stringify({ port: 4999, key: "k".repeat(32) }));
  const bodies: Record<string, unknown>[] = [];
  const fake = (async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(JSON.stringify({ text: "ok" }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const server = buildServer({ daemonConfigPath: config, claudePid: 4242, version: "test", fetch: fake, ...(aide !== undefined ? { aide } : {}) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, bodies };
}

describe("RL-44 REQ-AD-8 the shim in aide mode", () => {
  it("lists only the aide tools, has no instructions and sends the ticket", async () => {
    const { client, bodies } = await connect("t".repeat(64));
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools.sort()).toEqual([...AIDE_TOOL_NAMES].sort());
    expect(client.getInstructions()).toBeUndefined();
    const r = (await client.callTool({ name: "aide_read", arguments: { view: "attention" } })) as { content: { text: string }[] };
    expect(r.content[0]?.text).toBe("ok");
    expect(bodies[0]).toMatchObject({ pid: 4242, args: { view: "attention" }, aide: "t".repeat(64) });
    await client.close();
  });

  it("without a ticket nothing changes", async () => {
    const { client, bodies } = await connect(undefined);
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools.sort()).toEqual([...TOOL_NAMES].sort());
    expect(client.getInstructions()).toBeTruthy();
    await client.callTool({ name: "mesh_fleet", arguments: {} });
    expect(bodies[0]).not.toHaveProperty("aide");
    await client.close();
  });
});
