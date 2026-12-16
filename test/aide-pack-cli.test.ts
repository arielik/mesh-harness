// RL-44 LC-3: `mesh aide pack add <dir> | ls | rm <name>` (REQ-PK-4) with the fake pack server
// `test/fixtures/aide-pack-server.mjs`. Criteria AC-22 (the screen, the question, the entry, the
// refusals, a bad `aide` key) and AC-23 (the diff, unchanged, `changed` in `pack ls`, `pack rm`).
// Written from docs/specs/RL-44.md only, blind to the implementation.
//
// Seam: as in test/aide-cli.test.ts, `aideCommand(["pack", ...], deps)` of src/cli/aide-commands.ts
// is called with the CLI environment (`CliEnv`) and the deps of REQ-AD-3: `isTTY` says if there is a
// terminal, `readLine` gives the person's answer. No daemon runs: `pack add` and `pack rm` change
// only `daemon.json`.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CliEnv } from "../src/cli/context.ts";
import { newConfig } from "../src/cli/context.ts";
import { resolvePaths } from "../src/protocol/index.ts";
import { modeOf, need } from "./helpers/aide-kit.ts";
import type { Json } from "./helpers/world.ts";

const FAKE = join(import.meta.dirname, "fixtures", "aide-pack-server.mjs");
const AIDE_MD = "Use t1 to find an item.\n\tA line with a tab.\nIt is read only.\n";
const QUESTION = (name: string) => `Add pack ${name}? The aide can call these tools. [y/N]`;
const ACCEPTED = "2026-12-01T10:00:00.000Z";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** The tool `t<i>` as the fake server offers it (not changed). */
const tool = (i: number) => ({ name: `t${i}`, description: `Tool ${i} reads item ${i}.`, inputSchema: { type: "object", properties: { q: { type: "string", description: `the query of tool ${i}` } } } });

/** A machine: a config folder with a daemon.json (with `aide` when given) and an `aideHome` that does not exist yet. */
interface Machine {
  root: string;
  env: Record<string, string>;
  config: string;
  aideHome: string;
}

function machine(aide?: unknown): Machine {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mesh-aide-pack-")));
  dirs.push(root);
  const env = { MESH_CONFIG_DIR: root, MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude"), MESH_AIDE_HOME: join(root, "aide-home") };
  const config = resolvePaths(env, root).daemonConfig;
  writeFileSync(config, `${JSON.stringify({ ...newConfig(), ...(aide !== undefined ? { aide } : {}) }, null, 2)}\n`);
  return { root, env, config, aideHome: env.MESH_AIDE_HOME };
}

interface PackOptions {
  name?: string;
  allow?: { tool: string; kind: string }[];
  command?: string;
  /** Flags of the fake server after `--log <file>`. */
  flags?: string[];
  /** Extra strings of `args`. */
  args?: string[];
  env?: Record<string, string>;
  inherit?: string[];
  aideText?: string;
}

interface PackDir {
  dir: string;
  log: string;
  manifestText: string;
  aideText: string;
}

/** A pack folder for the fake server: `aide-pack.json` and `AIDE.md`, tools t1, t2 and t3 allowed. */
function packDir(m: Machine, o: PackOptions = {}): PackDir {
  const name = o.name ?? "docs";
  const dir = join(m.root, `pack-${name}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  const log = join(m.root, `${name}-server.log`);
  const manifest = {
    schema: "aide-pack.v1",
    name,
    mcp: { command: o.command ?? process.execPath, args: [FAKE, "--log", log, ...(o.flags ?? []), ...(o.args ?? [])], env: o.env ?? { DOCS_MODE: "secret-mode-value" } },
    inherit: o.inherit ?? ["DOCS_TOKEN"],
    allow: o.allow ?? [1, 2, 3].map((i) => ({ tool: `t${i}`, kind: "read" })),
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const aideText = o.aideText ?? AIDE_MD;
  writeFileSync(join(dir, "aide-pack.json"), manifestText);
  writeFileSync(join(dir, "AIDE.md"), aideText);
  return { dir, log, manifestText, aideText };
}

/** The events the fake server wrote (none: it was not started). */
function events(p: PackDir): Json[] {
  if (!existsSync(p.log)) return [];
  return readFileSync(p.log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Json);
}
const starts = (p: PackDir) => events(p).filter((e) => e.ev === "start");

interface Run {
  code: number;
  out: string;
  err: string;
  prompts: string[];
  /** The out text at the time of the question. */
  screen: string;
}

/** `mesh aide pack <args>` on machine `m`: a terminal when `answer` is given (the person types it), else none. */
async function pack(m: Machine, args: string[], answer?: string): Promise<Run> {
  const aideCommand = await need("src/cli/aide-commands.ts", "aideCommand");
  const out: string[] = [];
  const err: string[] = [];
  const prompts: string[] = [];
  let screen = "";
  const strip = (t: string) => (t.endsWith("\n") ? t.slice(0, -1) : t);
  const c: CliEnv = {
    io: { out: (t) => out.push(strip(t)), err: (t) => err.push(strip(t)), write: (t) => out.push(strip(t)) },
    paths: resolvePaths(m.env, m.root),
    env: m.env,
    cwd: m.root,
    self: ["mesh"],
    version: "0.0.0",
    ...(answer !== undefined
      ? {
          readLine: async (prompt: string) => {
            prompts.push(prompt);
            screen = out.join("\n");
            return answer;
          },
        }
      : {}),
  };
  let code: number;
  try {
    code = await aideCommand(["pack", ...args], { ...c, isTTY: () => answer !== undefined, spawnClaude: () => Promise.reject(new Error("pack must not start Claude")) });
  } catch (e) {
    err.push(`mesh: ${e instanceof Error ? e.message : String(e)}`);
    code = 1;
  }
  return { code, out: out.join("\n"), err: err.join("\n"), prompts, screen };
}

const config = (m: Machine): Json => JSON.parse(readFileSync(m.config, "utf8"));
const both = (r: Run) => `${r.out}\n${r.err}\n${r.prompts.join("\n")}`;

/** A valid accepted entry of another pack, with `n` tools. */
const other = (name: string, n: number): Json => ({
  name,
  dir: `/srv/packs/${name}`,
  hash: "a".repeat(64),
  acceptedAt: ACCEPTED,
  inheritEnv: [],
  tools: Array.from({ length: n }, (_, i) => ({ name: `s${i + 1}`, description: "d", inputSchema: { type: "object" } })),
});

// ---------------------------------------------------------------------------------------------

describe("RL-44 AC-22 mesh aide pack add", { timeout: 60_000 }, () => {
  it("test_AC22_screen_question_and_y_writes_the_entry", async () => {
    const m = machine();
    const p = packDir(m);
    const before = config(m);
    const r = await pack(m, ["add", p.dir], "y");
    expect(r.code, both(r)).toBe(0);
    // The screen, before the question: the command and args; the env names, not the values; the
    // inherit names; each allowed tool with its description and schema (JSON, 2 spaces); the number
    // of the other tools; AIDE.md byte for byte.
    expect(r.prompts).toEqual([QUESTION("docs")]);
    expect(r.screen).toContain(process.execPath);
    expect(r.screen).toContain(FAKE);
    expect(r.screen).toContain("DOCS_MODE");
    expect(both(r)).not.toContain("secret-mode-value");
    expect(r.screen).toContain("DOCS_TOKEN");
    for (const i of [1, 2, 3]) {
      const t = tool(i);
      expect(r.screen).toContain(t.name);
      expect(r.screen).toContain(t.description);
      expect(r.screen).toContain(JSON.stringify(t.inputSchema, null, 2));
    }
    expect(r.screen).not.toContain("Tool 4 reads item 4.");
    expect(r.screen).toMatch(/\b7\b/);
    expect(r.screen).toContain(AIDE_MD.trimEnd());
    expect(r.out.split("\n")).toContain("added pack docs; it joins the aide at its next start");
    // The entry: the absolute folder, the hash of REQ-PK-3 over the captured tools, the inherit names.
    const packHash = await need("src/protocol/aide-pack.ts", "packHash");
    const captured = [tool(1), tool(2), tool(3)];
    const after = config(m);
    expect(after.port).toBe(before.port);
    expect(after.key).toBe(before.key);
    expect(after.aide.packs).toHaveLength(1);
    const e = after.aide.packs[0];
    expect(e).toMatchObject({ name: "docs", dir: p.dir, hash: packHash(p.manifestText, p.aideText, captured), inheritEnv: ["DOCS_TOKEN"] });
    expect(new Date(e.acceptedAt).toISOString()).toBe(e.acceptedAt);
    expect([...e.tools].sort((a: Json, b: Json) => a.name.localeCompare(b.name))).toEqual(captured);
    // The server ran once, in aideHome (made with mode 0700), and stopped.
    expect(starts(p)).toHaveLength(1);
    expect(starts(p)[0].cwd).toBe(m.aideHome);
    expect(modeOf(m.aideHome)).toBe(0o700);
  });

  it("test_AC22_the_server_runs_in_aide_cwd", async () => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "mesh-aide-cwd-")));
    dirs.push(cwd);
    const m = machine({ cwd });
    const p = packDir(m);
    const r = await pack(m, ["add", p.dir], "y");
    expect(r.code, both(r)).toBe(0);
    expect(starts(p)[0].cwd).toBe(cwd);
    expect(existsSync(m.aideHome)).toBe(false);
  });

  it("test_AC22_n_leaves_daemon_json_unchanged", async () => {
    const m = machine();
    const p = packDir(m);
    const before = readFileSync(m.config, "utf8");
    const r = await pack(m, ["add", p.dir], "n");
    expect(r.code).toBe(1);
    expect(r.prompts).toEqual([QUESTION("docs")]);
    expect(both(r)).toContain("not added");
    expect(readFileSync(m.config, "utf8")).toBe(before);
    // The aideHome made at step 2 stays, empty.
    expect(readdirSync(m.aideHome)).toEqual([]);
    expect(modeOf(m.aideHome)).toBe(0o700);
  });

  it.each(["", "no", "Y please"])("test_AC22_answer_%j_is_not_y", async (answer) => {
    const m = machine();
    const p = packDir(m);
    const before = readFileSync(m.config, "utf8");
    const r = await pack(m, ["add", p.dir], answer);
    expect(r.code).toBe(1);
    expect(readFileSync(m.config, "utf8")).toBe(before);
  });

  it("test_AC22_yes_is_y", async () => {
    const m = machine();
    const p = packDir(m);
    const r = await pack(m, ["add", p.dir], "yes");
    expect(r.code, both(r)).toBe(0);
    expect(config(m).aide.packs.map((x: Json) => x.name)).toEqual(["docs"]);
  });

  it("test_AC22_no_terminal_exit_2_no_server_started", async () => {
    const m = machine();
    const p = packDir(m);
    const before = readFileSync(m.config, "utf8");
    const r = await pack(m, ["add", p.dir]);
    expect(r.code).toBe(2);
    // The exit 2 of no terminal, not the exit 2 of the LC-2 stub.
    expect(both(r)).not.toContain("comes with a later release");
    expect(starts(p)).toEqual([]);
    expect(existsSync(m.aideHome)).toBe(false);
    expect(readFileSync(m.config, "utf8")).toBe(before);
  });

  it.each([
    ["pack add", (p: PackDir) => ["add", p.dir]],
    ["pack rm", () => ["rm", "x"]],
  ])("test_AC22_bad_aide_key_%s", async (_n, args) => {
    const m = machine({ maxContext: 1000, model: "" });
    const p = packDir(m);
    const before = readFileSync(m.config, "utf8");
    const r = await pack(m, args(p), "y");
    expect(r.code).toBe(1);
    expect(r.err.split("\n").some((l) => /^aide key in daemon\.json is not valid: ./.test(l)), both(r)).toBe(true);
    expect(r.prompts).toEqual([]);
    expect(starts(p)).toEqual([]);
    expect(readFileSync(m.config, "utf8")).toBe(before);
  });

  // Each case: exit 1, nothing written, no question. `started`: the refusal comes after the server
  // ran (step 2 or 3), else before it (step 1).
  const refusals: [string, { aide?: unknown; pack?: PackOptions; folder?: (dir: string) => void; started: boolean }][] = [
    ["a third file", { folder: (d) => writeFileSync(join(d, "notes.txt"), "x"), started: false }],
    ["a sub-folder", { folder: (d) => mkdirSync(join(d, "sub")), started: false }],
    ['kind "write"', { pack: { allow: [{ tool: "t1", kind: "write" }] }, started: false }],
    ["a tool aide_x", { pack: { allow: [{ tool: "aide_x", kind: "read" }] }, started: false }],
    ["a 25th allowed tool over all packs", { aide: { packs: [other("a", 22)] }, started: false }],
    ["a fourth pack", { aide: { packs: [other("a", 1), other("b", 1), other("c", 1)] }, started: false }],
    ["an AIDE.md over 12 KB", { pack: { aideText: "x".repeat(12289) }, started: false }],
    ["a front matter", { pack: { aideText: "---\ntitle: x\n---\nbody\n" }, started: false }],
    ["a relative command", { pack: { command: "./server" }, started: false }],
    ["an env name MESH_X", { pack: { env: { MESH_X: "1" } }, started: false }],
    ["an allowed tool the server does not offer", { pack: { allow: [{ tool: "t99", kind: "read" }] }, started: true }],
    ["an AIDE.md with ESC [2J", { pack: { aideText: "clear \x1b[2J screen\n" }, started: false }],
    ["an AIDE.md with U+202E", { pack: { aideText: "abc \u202e cba\n" }, started: false }],
    ["an allowed tool whose description holds ESC ] 0 ; x BEL", { pack: { flags: ["--evil"] }, started: true }],
    ["an args string with U+202E", { pack: { args: ["--x\u202e"] }, started: false }],
    ["an env value with ESC", { pack: { env: { DOCS_MODE: "a\x1bb" } }, started: false }],
  ];

  it.each(refusals)("test_AC22_refuses_%s", async (_n, c) => {
    const m = machine(c.aide);
    const p = packDir(m, c.pack);
    c.folder?.(p.dir);
    const before = readFileSync(m.config, "utf8");
    const r = await pack(m, ["add", p.dir], "y");
    expect(r.code, both(r)).toBe(1);
    expect(`${r.out}${r.err}`.trim(), "the refusal is printed").not.toBe("");
    expect(r.prompts).toEqual([]);
    expect(readFileSync(m.config, "utf8")).toBe(before);
    expect(starts(p).length > 0, "server started").toBe(c.started);
  });

  it("test_AC22_an_entry_with_the_same_name_does_not_count", async () => {
    // Three packs accepted, one of them `docs`: adding `docs` again replaces it, so it is not a fourth.
    const m = machine({ packs: [other("a", 1), other("b", 1), { ...other("docs", 1), dir: "/srv/packs/old-docs" }] });
    const p = packDir(m);
    const r = await pack(m, ["add", p.dir], "y");
    expect(r.code, both(r)).toBe(0);
    const packs = config(m).aide.packs as Json[];
    expect(packs.map((x) => x.name).sort()).toEqual(["a", "b", "docs"]);
    expect(packs.find((x) => x.name === "docs").dir).toBe(p.dir);
  });

  it("test_AC22_a_server_that_does_not_start_is_refused", async () => {
    const m = machine();
    const p = packDir(m, { command: join(m.root, "no-such-server") });
    const before = readFileSync(m.config, "utf8");
    const r = await pack(m, ["add", p.dir], "y");
    expect(r.code).toBe(1);
    expect(`${r.out}\n${r.err}`).toMatch(/^pack docs: ./m);
    expect(readFileSync(m.config, "utf8")).toBe(before);
  });
});

describe("RL-44 AC-23 a changed pack, pack ls and pack rm", { timeout: 60_000 }, () => {
  it("test_AC23_diff_unchanged_ls_rm", async () => {
    const m = machine();
    const p = packDir(m);
    expect((await pack(m, ["add", p.dir], "y")).code).toBe(0);
    const esc = p.dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const lsLine = (state: string, n: number) => new RegExp(`^docs ${state} ${esc} accepted \\S.* ${n} tools$`, "m");

    // ls: ok.
    let ls = await pack(m, ["ls"]);
    expect(ls.code).toBe(0);
    expect(ls.out).toMatch(lsLine("ok", 3));

    // Unchanged: no question, exit 0.
    const before = readFileSync(m.config, "utf8");
    let r = await pack(m, ["add", p.dir], "y");
    expect([r.code, r.prompts]).toEqual([0, []]);
    expect(r.out.split("\n")).toContain("pack docs is added and unchanged");
    expect(readFileSync(m.config, "utf8")).toBe(before);

    // AIDE.md changes: ls shows changed; add shows the removed and added lines before the question.
    writeFileSync(join(p.dir, "AIDE.md"), AIDE_MD.replace("It is read only.", "It reads only."));
    ls = await pack(m, ["ls"]);
    expect(ls.out).toMatch(lsLine("changed", 3));
    r = await pack(m, ["add", p.dir], "n");
    expect(r.code).toBe(1);
    expect(r.prompts).toEqual([QUESTION("docs")]);
    const screen = r.screen.split("\n");
    expect(screen.some((l) => /^\s*-\s?It is read only\.$/.test(l)), r.screen).toBe(true);
    expect(screen.some((l) => /^\s*\+\s?It reads only\.$/.test(l)), r.screen).toBe(true);
    expect(screen.some((l) => /^\s*[-+]\s?Use t1 to find an item\.$/.test(l)), "an unchanged line is not in the diff").toBe(false);
    expect(readFileSync(m.config, "utf8")).toBe(before);

    // The manifest and the server change: the changed field and each changed description, old and new.
    const p2 = packDir(m, { flags: ["--changed"] });
    r = await pack(m, ["add", p2.dir], "n");
    expect(r.code).toBe(1);
    for (const i of [1, 2, 3]) {
      expect(r.screen).toContain(`Tool ${i} reads item ${i}.`);
      expect(r.screen).toContain(`Tool ${i} was changed.`);
    }
    expect(r.screen).toContain("--changed");

    // rm: the entry goes; an unknown name: exit 1.
    r = await pack(m, ["rm", "docs"]);
    expect(r.code).toBe(0);
    expect(r.out.split("\n")).toContain("removed pack docs; the aide loses it at its next start");
    expect((config(m).aide?.packs ?? []) as Json[]).toEqual([]);
    expect((await pack(m, ["rm", "docs"])).code).toBe(1);
    ls = await pack(m, ["ls"]);
    expect([ls.code, ls.out]).toEqual([0, "No packs."]);
  });

  it("test_AC23_ls_missing", async () => {
    const m = machine({ packs: [{ ...other("docs", 2), dir: "/nonexistent/mesh-aide-pack" }] });
    const ls = await pack(m, ["ls"]);
    expect(ls.code).toBe(0);
    expect(ls.out).toMatch(/^docs missing \/nonexistent\/mesh-aide-pack accepted \S.* 2 tools$/m);
  });
});
