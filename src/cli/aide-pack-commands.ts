// RL-44 REQ-PK-4 (docs/specs/RL-44.md): `mesh aide pack add <dir> | ls | rm <name>`. The `pack` row
// of `mesh aide` (src/cli/aide-commands.ts) calls `packCommand`. `pack add` checks the pack, starts
// its server once to capture the allowed tools, shows what the aide gets and asks the person; on `y`
// it writes the entry into `aide.packs` of daemon.json. No daemon is needed.
//
// To show the diff of a pack that is accepted already, `pack add` keeps a copy of the two files it
// accepted in `<configDir>/aide-packs/<name>/` (daemon.json keeps only their hash).

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { isAbsolute, join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { AideConfig, AidePackManifest, aideConfigReason, aideKeyText, checkPack, decodeUtf8, packHash, PACK_MANIFEST, PACK_TEXT, type AidePackEntry, type DaemonConfig, type PackEntry, type PackTool } from "../protocol/index.ts";
import { saveConfig, type CliEnv } from "./context.ts";
import { PACK_START_TIMEOUT_MS, packServerEnv } from "./pack-proxy.ts";

/** What `packCommand` needs; `mesh aide` gives it its whole deps. */
export type PackDeps = Pick<CliEnv, "io"> &
  Partial<Pick<CliEnv, "paths" | "env" | "cwd" | "readLine">> & {
    /** stdin and stdout are a terminal (default: both `isTTY`). */
    isTTY?: () => boolean;
    /** The start timeout of the pack's server (default 10 s). */
    packStartTimeoutMs?: number;
  };

type Deps = PackDeps & Pick<CliEnv, "paths" | "env" | "cwd">;

const USAGE = "usage: mesh aide pack add <dir> | ls | rm <name>";

const defaultTTY = () => process.stdin.isTTY === true && process.stdout.isTTY === true;

/** `mesh aide pack ...`. */
export async function packCommand(args: readonly string[], deps: PackDeps): Promise<number> {
  if (!deps.paths || deps.env === undefined || deps.cwd === undefined) {
    deps.io.err("mesh aide pack: no CLI environment");
    return 2;
  }
  const d = deps as Deps;
  const [sub, arg, ...rest] = args;
  if (sub === "add" && arg !== undefined && rest.length === 0) return await add(arg, d);
  if (sub === "ls" && arg === undefined) return ls(d);
  if (sub === "rm" && arg !== undefined && rest.length === 0) return rm(arg, d);
  d.io.err(USAGE);
  return 2;
}

// ---------- daemon.json, kept raw ----------

/** daemon.json as it is in the file, so `pack` changes only `aide.packs`. */
interface RawConfig {
  raw: Record<string, unknown> & { aide?: Record<string, unknown> };
  packs: AidePackEntry[];
  cwd: string | undefined;
}

/** The raw config and its accepted packs, or the text to print (exit 1). */
function readConfig(d: Deps): RawConfig | string {
  const file = d.paths.daemonConfig;
  if (!existsSync(file)) return `mesh is not set up (${file} missing). Run: mesh setup`;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    return `${file}: not valid JSON: ${e instanceof Error ? e.message : String(e)}`;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return `${file}: not a JSON object`;
  const r = raw as RawConfig["raw"];
  if (r.aide !== undefined) {
    const reason = aideConfigReason(r.aide);
    if (reason !== undefined) return aideKeyText(reason);
  }
  const aide = AideConfig.parse(r.aide ?? {});
  return { raw: r, packs: aide.packs, cwd: aide.cwd };
}

function writePacks(d: Deps, c: RawConfig, packs: AidePackEntry[]): void {
  const aide = { ...(c.raw.aide ?? {}), packs };
  saveConfig(d.paths, { ...c.raw, aide } as unknown as DaemonConfig);
}

/** The copy of the accepted files (for the diff of a later `pack add`). */
const copyDir = (d: Deps, name: string) => join(d.paths.configDir, "aide-packs", name);

// ---------- reading a pack folder ----------

interface Folder {
  entries: PackEntry[];
  manifestText: string;
  aideText: string;
}

/** The folder's listing and its two files, or why it cannot be read. */
function readFolder(dir: string): Folder | string {
  let entries: PackEntry[];
  try {
    entries = readdirSync(dir, { withFileTypes: true }).map((e) => ({ name: e.name, kind: e.isFile() ? "file" : e.isDirectory() ? "folder" : "other" }));
  } catch (e) {
    return `cannot read ${dir}: ${e instanceof Error ? e.message : String(e)}`;
  }
  const read = (f: string): string | undefined => {
    if (!entries.some((e) => e.name === f && e.kind === "file")) return "";
    return decodeUtf8(readFileSync(join(dir, f)));
  };
  const manifestText = read(PACK_MANIFEST);
  const aideText = read(PACK_TEXT);
  if (manifestText === undefined) return `${PACK_MANIFEST}: not valid UTF-8`;
  if (aideText === undefined) return `${PACK_TEXT}: not valid UTF-8`;
  return { entries, manifestText, aideText };
}

// ---------- the pack's server, once ----------

/** Start the server, list its tools, stop it. Throws with the reason. */
async function listServerTools(m: AidePackManifest, inherit: readonly string[], folder: string, d: Deps): Promise<PackTool[]> {
  const timeoutMs = d.packStartTimeoutMs ?? PACK_START_TIMEOUT_MS;
  const transport = new StdioClientTransport({
    command: m.mcp.command,
    args: m.mcp.args ?? [],
    env: packServerEnv(m.mcp.env ?? {}, inherit, d.env),
    cwd: folder,
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (b: Buffer) => {
    stderr = (stderr + b.toString("utf8")).slice(-400);
  });
  const client = new Client({ name: "mesh-pack-add", version: "1" }, { capabilities: {} });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the server did not answer in ${timeoutMs / 1000} s`)), timeoutMs);
  });
  try {
    const work = (async () => {
      await client.connect(transport, { timeout: timeoutMs });
      const tools: PackTool[] = [];
      let cursor: string | undefined;
      do {
        const r = await client.listTools(cursor !== undefined ? { cursor } : undefined, { timeout: timeoutMs });
        for (const t of r.tools) tools.push({ name: t.name, ...(t.description !== undefined ? { description: t.description } : {}), inputSchema: t.inputSchema as Record<string, unknown> });
        cursor = r.nextCursor;
      } while (cursor !== undefined && tools.length < 10_000);
      return tools;
    })();
    work.catch(() => {});
    return await Promise.race([work, timeout]);
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    const tail = stderr.trim().split("\n").at(-1);
    throw new Error(tail ? `${reason} (stderr: ${tail})` : reason, { cause: e });
  } finally {
    clearTimeout(timer);
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  }
}

// ---------- the screen ----------

const json2 = (v: unknown) => JSON.stringify(v ?? null, null, 2);

function toolLines(t: PackTool): string[] {
  return [`tool ${t.name}`, `description: ${t.description ?? "(none)"}`, "input schema:", json2(t.inputSchema)];
}

/** The lines removed (`- `) and added (`+ `) from `a` to `b`, by a longest common subsequence. */
export function lineDiff(a: string, b: string): string[] {
  const x = a.split("\n");
  const y = b.split("\n");
  if (x.at(-1) === "") x.pop();
  if (y.at(-1) === "") y.pop();
  const n = x.length;
  const m = y.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i]![j] = x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) {
      i++;
      j++;
    } else if (j < m && (i === n || L[i]![j + 1]! >= L[i + 1]![j]!)) out.push(`+ ${y[j++]}`);
    else out.push(`- ${x[i++]}`);
  }
  return out;
}

/** The fields the screen shows of a manifest; env values are not shown. */
function manifestFields(m: AidePackManifest): Record<string, string> {
  return {
    "mcp.command": m.mcp.command,
    "mcp.args": JSON.stringify(m.mcp.args ?? []),
    "mcp.env names": Object.keys(m.mcp.env ?? {}).join(", ") || "(none)",
    "mcp.env values": "(not shown)",
    inherit: (m.inherit ?? []).join(", ") || "(none)",
    allow: m.allow.map((a) => a.tool).join(", "),
  };
}

/** The diff against the accepted entry of the same name (REQ-PK-4 step 4). */
function diffLines(d: Deps, old: AidePackEntry, m: AidePackManifest, aideText: string, tools: PackTool[]): string[] {
  const out = [`pack ${old.name} is accepted already (on ${old.acceptedAt.slice(0, 10)}). What changed:`];
  const copy = copyDir(d, old.name);
  let oldManifest: AidePackManifest | undefined;
  let oldText: string | undefined;
  try {
    oldManifest = AidePackManifest.parse(JSON.parse(readFileSync(join(copy, PACK_MANIFEST), "utf8")));
    oldText = readFileSync(join(copy, PACK_TEXT), "utf8");
  } catch {
    oldManifest = undefined;
  }
  if (oldManifest) {
    const was = manifestFields(oldManifest);
    const now = manifestFields(m);
    for (const k of Object.keys(now)) {
      if (k === "mcp.env values") {
        if (JSON.stringify(oldManifest.mcp.env ?? {}) !== JSON.stringify(m.mcp.env ?? {})) out.push("aide-pack.json mcp.env: a value changed (values are not shown)");
        continue;
      }
      if (was[k] !== now[k]) out.push(`aide-pack.json ${k}:`, `  old: ${was[k]}`, `  new: ${now[k]}`);
    }
  } else {
    out.push("(the accepted aide-pack.json and AIDE.md are not kept here: only the tools can be compared)");
  }
  const before = new Map(old.tools.map((t) => [t.name, t]));
  const after = new Map(tools.map((t) => [t.name, t]));
  for (const t of tools) if (!before.has(t.name)) out.push(`tool added: ${t.name}`);
  for (const t of old.tools) if (!after.has(t.name)) out.push(`tool removed: ${t.name}`);
  for (const t of tools) {
    const o = before.get(t.name);
    if (!o) continue;
    if ((o.description ?? "") !== (t.description ?? "")) out.push(`tool ${t.name} description:`, `  old: ${o.description ?? "(none)"}`, `  new: ${t.description ?? "(none)"}`);
    if (json2(o.inputSchema) !== json2(t.inputSchema)) out.push(`tool ${t.name} input schema, old:`, json2(o.inputSchema), `tool ${t.name} input schema, new:`, json2(t.inputSchema));
  }
  if (oldText !== undefined) {
    const lines = lineDiff(oldText, aideText);
    if (lines.length > 0) out.push("AIDE.md lines removed (-) and added (+):", ...lines);
  }
  if (out.length === 1) out.push("(no field, tool or line differs)");
  return out;
}

async function ask(d: Deps, prompt: string): Promise<string | undefined> {
  if (d.readLine) return await d.readLine(prompt, new AbortController().signal);
  if (!process.stdin.isTTY) return undefined;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(`${prompt} `);
  } catch {
    return "";
  } finally {
    rl.close();
  }
}

// ---------- the subcommands ----------

/** `mesh aide pack add <dir>` (REQ-PK-4 steps 1 to 6). */
async function add(dirArg: string, d: Deps): Promise<number> {
  const c = readConfig(d);
  if (typeof c === "string") {
    d.io.err(c);
    return 1;
  }
  const dir = isAbsolute(dirArg) ? dirArg : resolve(d.cwd, dirArg);

  // 1. The folder and the rules.
  const f = readFolder(dir);
  if (typeof f === "string") {
    d.io.err(f);
    return 1;
  }
  const first = checkPack(f, c.packs);
  if (typeof first === "string") {
    d.io.err(first);
    return 1;
  }
  const m = first.manifest;
  const name = m.name;
  if (!(d.isTTY ?? defaultTTY)()) {
    d.io.err("mesh aide pack add asks a question: run it in a terminal");
    return 2;
  }

  // 2. The server, once, in the aide's folder.
  const folder = c.cwd ?? d.paths.aideHome;
  if (c.cwd === undefined && !existsSync(folder)) mkdirSync(folder, { recursive: true, mode: 0o700 });
  let offered: PackTool[];
  try {
    offered = await listServerTools(m, m.inherit ?? [], folder, d);
  } catch (e) {
    d.io.err(`pack ${name}: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
  const allowedNames = m.allow.map((a) => a.tool);
  for (const t of allowedNames) {
    if (!offered.some((o) => o.name === t)) {
      d.io.err(`pack ${name}: allowed tool ${t} is not offered by the server`);
      return 1;
    }
  }

  // 3. The captured tools, the rules again, the hash.
  const tools = allowedNames.map((t) => offered.find((o) => o.name === t) as PackTool);
  const checked = checkPack({ ...f, tools }, c.packs);
  if (typeof checked === "string") {
    d.io.err(checked);
    return 1;
  }
  const hash = packHash(f.manifestText, f.aideText, tools);
  const old = c.packs.find((p) => p.name === name);
  if (old && old.hash === hash) {
    d.io.out(`pack ${name} is added and unchanged`);
    return 0;
  }

  // 4. The screen.
  const screen: string[] = [];
  if (old) screen.push(...diffLines(d, old, m, f.aideText, tools), "");
  screen.push(
    `pack ${name} in ${dir}`,
    `command: ${m.mcp.command}`,
    `args: ${JSON.stringify(m.mcp.args ?? [])}`,
    ...(m.mcp.args ?? []).map((a, i) => `  [${i}] ${a}`),
    `env names (values not shown): ${Object.keys(m.mcp.env ?? {}).join(", ") || "(none)"}`,
    `inherit names (from your environment): ${(m.inherit ?? []).join(", ") || "(none)"}`,
    `the server starts in: ${folder}`,
    "",
    `allowed tools (${tools.length}):`,
  );
  for (const t of tools) screen.push("", ...toolLines(t));
  const hidden = offered.length - tools.length;
  screen.push("", `other tools the server offers, which the aide will not see: ${hidden}`, "", "AIDE.md (the aide gets this text):");
  d.io.out(screen.join("\n"));
  d.io.out(f.aideText);

  // 5. The question.
  const answer = await ask(d, `Add pack ${name}? The aide can call these tools. [y/N]`);
  if (answer === undefined) return 2;
  if (!/^(y|yes)$/i.test(answer.trim())) {
    d.io.err("not added");
    return 1;
  }

  // 6. The entry, and the copy for a later diff.
  const entry: AidePackEntry = { name, dir, hash, acceptedAt: new Date().toISOString(), inheritEnv: m.inherit ?? [], tools };
  const packs = c.packs.some((p) => p.name === name) ? c.packs.map((p) => (p.name === name ? entry : p)) : [...c.packs, entry];
  writePacks(d, c, packs);
  try {
    const copy = copyDir(d, name);
    mkdirSync(copy, { recursive: true, mode: 0o700 });
    writeFileSync(join(copy, PACK_MANIFEST), f.manifestText, { mode: 0o600 });
    writeFileSync(join(copy, PACK_TEXT), f.aideText, { mode: 0o600 });
  } catch {
    // The copy only serves the diff of a later `pack add`.
  }
  d.io.out(`added pack ${name}; it joins the aide at its next start`);
  return 0;
}

/** `mesh aide pack ls`. */
function ls(d: Deps): number {
  const c = readConfig(d);
  if (typeof c === "string") {
    d.io.err(c);
    return 1;
  }
  if (c.packs.length === 0) {
    d.io.out("No packs.");
    return 0;
  }
  for (const p of c.packs) {
    const f = readFolder(p.dir);
    let state: "ok" | "changed" | "missing";
    if (typeof f === "string" || !f.entries.some((e) => e.name === PACK_MANIFEST) || !f.entries.some((e) => e.name === PACK_TEXT)) state = "missing";
    else state = packHash(f.manifestText, f.aideText, p.tools) === p.hash && typeof checkPack({ ...f, tools: p.tools }, c.packs) !== "string" ? "ok" : "changed";
    d.io.out(`${p.name} ${state} ${p.dir} accepted ${p.acceptedAt.slice(0, 10)} ${p.tools.length} tools`);
  }
  return 0;
}

/** `mesh aide pack rm <name>`. */
function rm(name: string, d: Deps): number {
  const c = readConfig(d);
  if (typeof c === "string") {
    d.io.err(c);
    return 1;
  }
  if (!c.packs.some((p) => p.name === name)) {
    d.io.err(`no pack ${name}`);
    return 1;
  }
  writePacks(
    d,
    c,
    c.packs.filter((p) => p.name !== name),
  );
  if (/^[a-z0-9-]{1,32}$/.test(name)) rmSync(copyDir(d, name), { recursive: true, force: true });
  d.io.out(`removed pack ${name}; the aide loses it at its next start`);
  return 0;
}
