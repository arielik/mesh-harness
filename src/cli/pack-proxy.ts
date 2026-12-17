// RL-44 REQ-PK-6, REQ-PK-7 (docs/specs/RL-44.md): the pack proxy, `mesh mcp --pack <name>`. Claude
// Code starts it as the aide's MCP server `pack-<name>`. It lists only the tools that the person
// accepted at `mesh aide pack add`, with the captured descriptions and schemas. Before each call it
// reports the call to the daemon (`POST /local/aide/pack-call`), then calls the pack's server, which
// it starts at the first call, and gives the result back as quoted data.

import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { PackTool, quotePackResult, type MeshPaths } from "../protocol/index.ts";
import { DaemonHttpError, type DaemonClient } from "./client.ts";

/** The start timeout of the pack's server (REQ-PK-7). */
export const PACK_START_TIMEOUT_MS = 10_000;
/** The longest top-level argument value, in characters (REQ-PK-6). */
export const PACK_ARG_CHARS = 500;
/** The pack log is cut to its last 1 MB when the proxy starts (REQ-PK-7). */
export const PACK_LOG_BYTES = 1024 * 1024;

/**
 * The environment of a pack's server (REQ-PK-7): the SDK default names (`getDefaultEnvironment`),
 * the pack's `env`, and each `inherit` name that `from` has. Nothing else, so no `MESH_` name.
 */
export function packServerEnv(env: Record<string, string>, inherit: readonly string[], from: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = { ...getDefaultEnvironment(), ...env };
  for (const n of inherit) {
    const v = from[n];
    if (typeof v === "string") out[n] = v;
  }
  return out;
}

/** One entry of `<aideDir>/packs.json` (REQ-AD-14). */
const PacksFileEntry = z.object({
  name: z.string(),
  command: z.string(),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  inherit: z.array(z.string()).default([]),
  tools: z.array(PackTool),
});
type PacksFileEntry = z.infer<typeof PacksFileEntry>;

const PacksFile = z.object({ schema: z.literal("aide-packs.v1"), cwd: z.string(), packs: z.array(z.unknown()) });

export interface PackProxyOptions {
  name: string;
  paths: Pick<MeshPaths, "aideDir">;
  daemon: DaemonClient;
  /** The proxy's server transport (default: stdio). */
  transport?: Transport;
  /** The start timeout of the pack's server (default 10 s; tests set it lower). */
  startTimeoutMs?: number;
  /** The proxy's own environment (default: `process.env`): `MESH_AIDE` and the `inherit` names. */
  env?: Record<string, string | undefined>;
}

/** The launch's entry for `name` and its folder, or why there is none. */
function readEntry(aideDir: string, name: string): { entry: PacksFileEntry; cwd: string } | string {
  const file = join(aideDir, "packs.json");
  try {
    const raw = PacksFile.parse(JSON.parse(readFileSync(file, "utf8")));
    for (const p of raw.packs) {
      const e = PacksFileEntry.safeParse(p);
      if (e.success && e.data.name === name) return { entry: e.data, cwd: raw.cwd };
    }
    return `pack ${name} is not in this launch`;
  } catch {
    return `no pack list for this launch (${file})`;
  }
}

/** Keep the last `PACK_LOG_BYTES` of the log. */
function cutLog(file: string): void {
  try {
    if (!existsSync(file) || statSync(file).size <= PACK_LOG_BYTES) return;
    const b = readFileSync(file);
    let tail = b.subarray(b.length - PACK_LOG_BYTES);
    const nl = tail.indexOf(0x0a);
    if (nl >= 0) tail = tail.subarray(nl + 1);
    writeFileSync(file, tail);
  } catch {
    // The log is best effort.
  }
}

/** The length that REQ-PK-6 checks: a string's length, else the length of its JSON text. */
function argLength(v: unknown): number {
  if (typeof v === "string") return v.length;
  return (JSON.stringify(v) ?? "").length;
}

interface Result {
  [key: string]: unknown;
  content: { type: "text"; text: string }[];
  isError?: boolean;
}
const refuse = (text: string): Result => ({ content: [{ type: "text", text }], isError: true });

/** Run the proxy for the pack `name` until its transport closes. */
export async function runPackProxy(o: PackProxyOptions): Promise<void> {
  const env = o.env ?? process.env;
  const ticket = env.MESH_AIDE || undefined;
  const startTimeoutMs = o.startTimeoutMs ?? PACK_START_TIMEOUT_MS;
  const logFile = join(o.paths.aideDir, `${o.name}.log`);
  const log = (line: string) => {
    try {
      appendFileSync(logFile, `${new Date().toISOString()} proxy: ${line}\n`);
    } catch {
      // The log is best effort.
    }
  };
  cutLog(logFile);

  const found = readEntry(o.paths.aideDir, o.name);
  const unavailable = typeof found === "string" ? `pack-unavailable: ${found}` : ticket === undefined ? "pack-unavailable: MESH_AIDE is not set" : undefined;
  const entry = typeof found === "string" ? undefined : found.entry;
  const cwd = typeof found === "string" ? undefined : found.cwd;
  const allowed = new Map((entry?.tools ?? []).map((t) => [t.name, t]));

  // ---------- the client of the pack's server ----------

  let client: Client | undefined;
  let starting: Promise<Client> | undefined;

  const drop = (c: Client) => {
    if (client === c) client = undefined;
    void c.close().catch(() => {});
  };

  const start = async (e: PacksFileEntry, folder: string): Promise<Client> => {
    const transport = new StdioClientTransport({ command: e.command, args: e.args, env: packServerEnv(e.env, e.inherit, env), cwd: folder, stderr: "pipe" });
    transport.stderr?.on("data", (d: Buffer) => {
      try {
        appendFileSync(logFile, d);
      } catch {
        // The log is best effort.
      }
    });
    // No sampling, elicitation or roots capability: the SDK answers such a request with an MCP error.
    // No notification handler: no notification of the server reaches the aide.
    const c = new Client({ name: `mesh-pack-${o.name}`, version: "1" }, { capabilities: {} });
    c.onclose = () => {
      if (client === c) client = undefined;
    };
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`the server did not start in ${startTimeoutMs / 1000} s`)), startTimeoutMs);
    });
    try {
      await Promise.race([c.connect(transport, { timeout: startTimeoutMs }), timeout]);
    } catch (err) {
      await c.close().catch(() => {});
      await transport.close().catch(() => {});
      throw err;
    } finally {
      clearTimeout(timer);
    }
    // A transport error after the start (the server exits): the next call starts it again.
    transport.onerror = () => drop(c);
    return c;
  };

  const getClient = async (e: PacksFileEntry, folder: string): Promise<Client> => {
    if (client) return client;
    starting ??= start(e, folder).finally(() => {
      starting = undefined;
    });
    const c = await starting;
    client = c;
    return c;
  };

  // ---------- the server the aide sees ----------

  const server = new Server({ name: `pack-${o.name}`, version: "1" }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: unavailable === undefined ? [...allowed.values()].map((t) => ({ name: t.name, ...(t.description !== undefined ? { description: t.description } : {}), inputSchema: t.inputSchema as { type: "object" } })) : [],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req): Promise<Result> => {
    if (unavailable !== undefined || entry === undefined || cwd === undefined || ticket === undefined) return refuse(unavailable ?? "pack-unavailable");
    const tool = req.params.name;
    if (!allowed.has(tool)) return refuse(`pack-tool-not-allowed: ${tool}`);
    const args = req.params.arguments ?? {};
    for (const [k, v] of Object.entries(args)) {
      if (argLength(v) > PACK_ARG_CHARS) return refuse(`invalid arguments: ${k} is longer than ${PACK_ARG_CHARS} characters`);
    }

    // The report before the call (REQ-AD-14). `DaemonClient` has no method for this route, so its
    // generic call is used.
    try {
      await (o.daemon as unknown as { call(method: string, path: string, body?: unknown): Promise<unknown> }).call("POST", "/local/aide/pack-call", { pack: o.name, tool, ticket, pid: process.ppid });
    } catch (err) {
      if (err instanceof DaemonHttpError) {
        const code = typeof err.body.code === "string" ? err.body.code : `daemon-${err.status}`;
        return refuse(`${code}: ${err.message}`);
      }
      return refuse("pack-unavailable: the mesh daemon is not reachable");
    }

    let c: Client;
    try {
      c = await getClient(entry, cwd);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log(`start failed: ${reason}`);
      return refuse(`pack-unavailable: ${reason}`);
    }
    let r: { content?: unknown; isError?: unknown };
    try {
      r = (await c.callTool({ name: tool, arguments: args })) as { content?: unknown; isError?: unknown };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log(`call ${tool} failed: ${reason}`);
      drop(c);
      return refuse(`pack-unavailable: ${reason}`);
    }
    const parts = Array.isArray(r.content) ? (r.content as { type?: unknown; text?: unknown }[]) : [];
    const texts = parts.filter((p) => p.type === "text" && typeof p.text === "string").map((p) => p.text as string);
    const other = parts.length - texts.length;
    if (other > 0) texts.push(`[${other} parts that are not text left out]`);
    return { content: [{ type: "text", text: quotePackResult(o.name, texts.join("\n")) }], ...(r.isError === true ? { isError: true } : {}) };
  });

  server.onclose = () => {
    const c = client;
    client = undefined;
    if (c) void c.close().catch(() => {});
    void starting?.then((s) => s.close()).catch(() => {});
  };

  await server.connect(o.transport ?? new StdioServerTransport());
}
