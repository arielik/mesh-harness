// RL-44 LC-2 CLI side: `mesh aide` (with the injected `isTTY` and `spawnClaude` deps and a fake
// Claude), `mesh aide status`, `mesh aide notes`, the reserved rows, `mesh ls`, `mesh doctor`,
// `mesh setup` with the `aide` key, `MeshPaths.aideHome`, `MESH_ENV_RESERVED`. Criteria AC-1, AC-6,
// AC-8, AC-9, AC-11, AC-14, AC-16, AC-17 (the notice), AC-18, AC-19. Written from
// docs/specs/RL-44.md only, blind to the implementation.
//
// Seam: `aideCommand(args, deps)` of src/cli/aide-commands.ts (REQ-AD-3) is called with the CLI
// environment (`CliEnv`) and the two deps of REQ-AD-3 in one object: `{...cliEnv, isTTY,
// spawnClaude}`. The other aide commands run through `meshCommands` as `mesh aide ...`.

import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunResult, Runner } from "../src/claude/index.ts";
import { dispatch } from "../src/cli/commands.ts";
import type { CliEnv } from "../src/cli/context.ts";
import { meshCommands } from "../src/cli/mesh-commands.ts";
import { MESH_ENV_RESERVED } from "../src/core/profiles.ts";
import { resolvePaths } from "../src/protocol/index.ts";
import { Ak, load, modeOf, need } from "./helpers/aide-kit.ts";
import type { Json, Person } from "./helpers/world.ts";

let k: Ak | undefined;
const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await k?.stop();
  k = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/**
 * A valid port (daemon.json takes 1024 to 65535) where nothing listens: the port of a server that
 * was closed. Port 1 makes daemon.json fail its schema, so the CLI would print that error, not the
 * no-daemon text.
 */
const closedPort = () =>
  new Promise<number>((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const a = srv.address();
      srv.close(() => resolve(typeof a === "object" && a ? a.port : 0));
    });
  });

const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "mesh-aide-cli-"));
  dirs.push(d);
  return d;
};

interface Run {
  code: number;
  out: string;
  err: string;
  requests: string[];
  prompts: string[];
}

/**
 * Run `body` with a CLI environment as on `p`'s machine (its config folder `p.dir`) and the CLI env
 * `env`; records the HTTP requests the CLI makes.
 */
async function withCli(p: Person | undefined, o: { env?: Record<string, string>; cwd?: string; answer?: string; root?: string; runner?: Runner }, body: (c: CliEnv) => Promise<number>): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const prompts: string[] = [];
  const root = p?.dir ?? (o.root as string);
  const env = { MESH_CONFIG_DIR: root, MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude"), ...o.env };
  const c: CliEnv = {
    io: { out: (t) => out.push(t.endsWith("\n") ? t.slice(0, -1) : t), err: (t) => err.push(t.endsWith("\n") ? t.slice(0, -1) : t) },
    paths: resolvePaths(env, root),
    env,
    cwd: o.cwd ?? root,
    self: ["mesh"],
    version: "0.0.0",
    ...(o.runner ? { runner: o.runner } : {}),
    ...(o.answer !== undefined
      ? {
          readLine: async (prompt: string) => {
            prompts.push(prompt);
            return o.answer as string;
          },
        }
      : {}),
  };
  const requests: string[] = [];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    requests.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
    return real(input, init);
  });
  vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
    out.push(Buffer.from(chunk as never).toString("utf8").replace(/\n$/, ""));
    return true;
  }) as typeof process.stdout.write);
  let code: number;
  try {
    code = await body(c);
  } catch (e) {
    err.push(`mesh: ${e instanceof Error ? e.message : String(e)}`);
    code = 1;
  } finally {
    vi.restoreAllMocks();
  }
  return { code, out: out.join("\n"), err: err.join("\n"), requests, prompts };
}

const mesh = (p: Person | undefined, args: string[], o: Parameters<typeof withCli>[1] = {}) => withCli(p, o, (c) => dispatch(args, meshCommands(c), "0.0.0", (t) => c.io.out(t)));

/** A fake Claude: `--version` prints `version`; any other run writes its argv, cwd and env to `<dir>/run.json` and exits 3 after 300 ms. */
function fakeClaude(dir: string, version: string): string {
  const bin = join(dir, `claude-${version}`);
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv[2] === "--version") { console.log("${version} (Claude Code)"); process.exit(0); }
fs.writeFileSync(${JSON.stringify(join(dir, "run.json"))}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), env: process.env }));
setTimeout(() => process.exit(3), 300);
`,
  );
  chmodSync(bin, 0o755);
  return bin;
}

interface AideRun extends Run {
  spawned: { bin: string; argv: string[]; cwd: string; env: Record<string, string | undefined> }[];
  sigintListeners: number;
  sigquitListeners: number;
}

/** `mesh aide <args>` through `aideCommand(args, deps)` with the injected deps. */
async function aide(p: Person | undefined, args: string[], o: Parameters<typeof withCli>[1] & { tty?: boolean } = {}): Promise<AideRun> {
  const aideCommand = await need("src/cli/aide-commands.ts", "aideCommand");
  const spawned: AideRun["spawned"] = [];
  const base = { int: process.listenerCount("SIGINT"), quit: process.listenerCount("SIGQUIT") };
  const before = new Set(process.listeners("SIGINT"));
  let during = { int: 0, quit: 0 };
  const spawnClaude = (bin: string, argv: string[], so: { cwd: string; env: Record<string, string | undefined> }): Promise<number> =>
    new Promise((resolve) => {
      spawned.push({ bin, argv, cwd: so.cwd, env: so.env });
      during = { int: process.listenerCount("SIGINT"), quit: process.listenerCount("SIGQUIT") };
      const child = spawn(bin, argv, { cwd: so.cwd, env: so.env as NodeJS.ProcessEnv, stdio: "pipe" });
      // The person presses Ctrl+C: the terminal sends SIGINT to `mesh aide` too. The handlers that
      // `mesh aide` added get the signal (the test runner's own handlers are not called).
      setTimeout(() => {
        for (const h of process.listeners("SIGINT")) if (!before.has(h)) (h as (s: string) => void)("SIGINT");
      }, 50);
      child.on("exit", (code) => resolve(code ?? 1));
    });
  const r = await withCli(p, o, (c) => aideCommand(args, { ...c, isTTY: () => o.tty ?? true, spawnClaude }));
  expect(process.listenerCount("SIGINT"), "SIGINT handler removed after Claude exits").toBe(base.int);
  return { ...r, spawned, sigintListeners: during.int - base.int, sigquitListeners: during.quit - base.quit };
}

// ---------------------------------------------------------------------------------------------

describe("RL-44 AC-1 mesh aide", { timeout: 30_000 }, () => {
  it("test_AC1_aideHome_paths", async () => {
    const home = "/home/u";
    const p1 = resolvePaths({ MESH_AIDE_HOME: "/x/aide" }, home) as Json;
    const p2 = resolvePaths({ XDG_DATA_HOME: "/x/data" }, home) as Json;
    const p3 = resolvePaths({}, home) as Json;
    expect([p1.aideHome, p2.aideHome, p3.aideHome]).toEqual(["/x/aide", "/x/data/mesh/aide-home", "/home/u/.local/share/mesh/aide-home"]);
    expect(resolvePaths({ MESH_STATE_DIR: "/s" }, home)).toMatchObject({ aideDir: "/s/aide" });
    const { aideArgv, AIDE_ENV_UNSET } = await load("src/claude/aide.ts");
    expect(AIDE_ENV_UNSET).toEqual(["MESH_STEP", "MESH_RUN", "MESH_AUTOPILOT", "MESH_AIDE", "CLAUDE_PID"]);
    expect(typeof aideArgv).toBe("function");
  });

  it("test_AC1_runs_the_argv_in_the_cli_aideHome_without_the_step_env", async () => {
    k = await Ak.start();
    const fx = tmp();
    const bin = fakeClaude(fx, "2.1.349");
    const xdg = join(fx, "cli-xdg");
    const r = await aide(k.p, [], { env: { MESH_CLAUDE_BIN: bin, XDG_DATA_HOME: xdg, MESH_STEP: "G9.a", MESH_RUN: "run-1", MESH_AUTOPILOT: "chain", CLAUDE_PID: "77", MESH_AIDE: "stale" } });
    expect(r.code, r.err).toBe(3);
    expect(r.requests).toContain("POST /local/aide/ticket");
    expect(r.spawned).toHaveLength(1);
    const s = r.spawned[0] as AideRun["spawned"][number];
    expect(s.bin).toBe(bin);
    const home = join(xdg, "mesh", "aide-home");
    expect(s.cwd).toBe(home);
    expect(readdirSync(home)).toEqual([]);
    expect(modeOf(home)).toBe(0o700);
    // The daemon's own aideHome (another XDG_DATA_HOME) is not used.
    expect(existsSync(k.paths.aideHome)).toBe(false);
    const aideArgv = await need("src/claude/aide.ts", "aideArgv");
    const sid = s.argv[s.argv.indexOf("--session-id") + 1] as string;
    expect(s.argv).toEqual((aideArgv({ claudeBin: "claude" }, { sessionId: sid, dir: k.paths.aideDir }) as string[]).slice(1));
    for (const n of ["MESH_STEP", "MESH_RUN", "MESH_AUTOPILOT", "MESH_AIDE", "CLAUDE_PID"]) expect(s.env, n).not.toHaveProperty(n);
    const ran = JSON.parse(readFileSync(join(fx, "run.json"), "utf8"));
    expect(ran.argv).toEqual(s.argv);
    for (const n of ["MESH_STEP", "MESH_RUN", "MESH_AUTOPILOT", "CLAUDE_PID"]) expect(ran.env, n).not.toHaveProperty(n);
    // While Claude runs, `mesh aide` ignores SIGINT and SIGQUIT.
    expect(r.sigintListeners).toBeGreaterThan(0);
    expect(r.sigquitListeners).toBeGreaterThan(0);
  });

  it("test_AC1_relative_dir_is_sent_absolute", async () => {
    k = await Ak.start();
    const bin = fakeClaude(tmp(), "2.1.349");
    const r = await aide(k.p, ["--dir", "svc"], { env: { MESH_CLAUDE_BIN: bin }, cwd: k.p.dir });
    expect(r.code, r.err).toBe(3);
    expect(r.spawned[0]?.cwd).toBe(k.p.repoDir);
  });

  it("test_AC1_refusals_before_the_ticket", async () => {
    k = await Ak.start();
    const fx = tmp();
    const old = fakeClaude(fx, "2.1.300");
    const r = await aide(k.p, [], { env: { MESH_CLAUDE_BIN: old } });
    expect(r.code).toBe(1);
    expect(r.err).toContain("claude 2.1.300 is older than 2.1.314, which the aide needs; run: claude update");
    expect(r.requests.filter((q) => q.includes("/local/aide/ticket"))).toEqual([]);
    const none = await aide(k.p, [], { env: { MESH_CLAUDE_BIN: join(fx, "no-such-claude") } });
    expect([none.code, none.err]).toEqual([1, "claude not found on PATH"]);
    expect(none.requests).toEqual([]);
    const bin = fakeClaude(fx, "2.1.349");
    const notty = await aide(k.p, [], { env: { MESH_CLAUDE_BIN: bin }, tty: false });
    expect([notty.code, notty.err]).toEqual([2, "mesh aide runs in a terminal"]);
    expect(notty.spawned).toEqual([]);
    for (const args of [["--bogus"], ["extra"]]) {
      const u = await aide(k.p, args, { env: { MESH_CLAUDE_BIN: bin } });
      expect(u.code, args.join(" ")).toBe(2);
      expect(u.err).toMatch(/usage: mesh aide/);
      expect(u.requests).toEqual([]);
    }
  });

  it("test_AC1_no_daemon", async () => {
    const root = tmp();
    mkdirSync(join(root, "state"));
    writeFileSync(join(root, "daemon.json"), JSON.stringify({ port: await closedPort(), key: "k".repeat(32) }));
    const bin = fakeClaude(root, "2.1.349");
    const r = await aide(undefined, [], { root, env: { MESH_CLAUDE_BIN: bin } });
    expect([r.code, r.err]).toEqual([1, "mesh is not running here: mesh up"]);
  });

  it("test_AC17_mesh_aide_prints_the_notices", async () => {
    k = await Ak.start();
    const gone = join(k.base, "gone-pack");
    k.setAide({ packs: [{ name: "docs", dir: gone, hash: "a".repeat(64), acceptedAt: "2026-12-01T10:00:00.000Z", inheritEnv: [], tools: [] }] });
    const bin = fakeClaude(tmp(), "2.1.349");
    const r = await aide(k.p, ["--dir", k.p.repoDir], { env: { MESH_CLAUDE_BIN: bin } });
    expect(r.code, r.err).toBe(3);
    expect(r.err.split("\n")).toContain(`pack docs is missing; it is left out. Check it and add it again: mesh aide pack add ${gone}`);
  });
});

describe("RL-44 AC-9 a second mesh aide", { timeout: 30_000 }, () => {
  it("test_AC9_aide_live_exit_1", async () => {
    k = await Ak.start();
    const t = await k.ticketInRepo();
    await k.bindByHook(t, 2101);
    const bin = fakeClaude(tmp(), "2.1.349");
    const r = await aide(k.p, ["--dir", k.p.repoDir], { env: { MESH_CLAUDE_BIN: bin } });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^an aide runs already: .+ \(pid 2101, since \d\d:\d\d\)$/);
    expect(r.spawned).toEqual([]);
  });
});

describe("RL-44 AC-6 mesh aide notes", { timeout: 30_000 }, () => {
  it("test_AC6_confirm_and_reject", async () => {
    k = await Ak.start();
    const { t } = await k.aide(2201);
    for (const text of ["answer in one line", "second rule", "third rule"]) expect((await k.tool("aide_notes", 2201, { op: "instruct", text }, t.ticket)).isError).toBeFalsy();
    const ids = ((await k.local("GET", "/local/aide/notes")).json.instructions as Json[]).map((x) => x.id as number);
    const [i1, i2, i3] = ids as [number, number, number];
    const ls = await mesh(k.p, ["aide", "notes"]);
    expect(ls.code, ls.err).toBe(0);
    expect(ls.out).toContain(`i${i1}`);
    expect(ls.out).toContain("answer in one line");
    expect(ls.out).toContain("instruct");
    // No terminal: exit 2, nothing sent.
    const notty = await mesh(k.p, ["aide", "notes", "--confirm", String(i1)]);
    expect(notty.code).toBe(2);
    expect(notty.requests.filter((q) => q.includes("instruction-decide"))).toEqual([]);
    // `n`: exit 1, nothing sent.
    const no = await mesh(k.p, ["aide", "notes", "--confirm", `i${i1}`], { answer: "n" });
    expect(no.code).toBe(1);
    expect(no.prompts).toEqual(["Keep this standing instruction? [y/N]"].map((x) => expect.stringContaining(x)));
    expect(no.out).toContain("answer in one line");
    expect(no.requests.filter((q) => q.includes("instruction-decide"))).toEqual([]);
    // `y`: kept.
    const yes = await mesh(k.p, ["aide", "notes", "--confirm", String(i1)], { answer: "y" });
    expect(yes.code, yes.err).toBe(0);
    const after = (await k.local("GET", "/local/aide/notes")).json.instructions as Json[];
    expect(after.find((x) => x.id === i1)?.state).toBe("kept");
    // `yes` works too.
    expect((await mesh(k.p, ["aide", "notes", "--confirm", String(i3)], { answer: "yes" })).code).toBe(0);
    // `--reject` deletes it with no question.
    const rj = await mesh(k.p, ["aide", "notes", "--reject", String(i2)]);
    expect(rj.code, rj.err).toBe(0);
    expect(rj.prompts).toEqual([]);
    expect(((await k.local("GET", "/local/aide/notes")).json.instructions as Json[]).some((x) => x.id === i2)).toBe(false);
  });
});

describe("RL-44 AC-8 mesh ls marks the aide", { timeout: 30_000 }, () => {
  it("test_AC8_ls_and_json", async () => {
    k = await Ak.start();
    const ord = await k.ordinary(2301);
    const { sid } = await k.aide(2302);
    const r = await mesh(k.p, ["ls"]);
    expect(r.code, r.err).toBe(0);
    const marked = r.out.split("\n").filter((l) => l.includes("[aide]"));
    expect(marked).toHaveLength(1);
    expect(r.out).toMatch(/\S \[aide\]/);
    const j = await mesh(k.p, ["ls", "--json"]);
    const body = JSON.parse(j.out);
    expect(body.aide).toEqual([sid]);
    expect(body.aide).not.toContain(ord);
  });
});

describe("RL-44 AC-14 mesh aide status", { timeout: 30_000 }, () => {
  it("test_AC14_status_line_and_json", async () => {
    k = await Ak.start();
    await k.aide(2401);
    const r = await mesh(k.p, ["aide", "status"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("state terminal");
    expect(r.out).toContain("pid 2401");
    expect(r.out).toMatch(/since \d\d:\d\d/);
    expect(r.out).toContain("0 turns today");
    expect(r.out).toContain("packs: none");
    const j = await mesh(k.p, ["aide", "status", "--json"]);
    expect(JSON.parse(j.out)).toEqual(await k.aideStatus());
  });

  it("test_AC14_no_daemon", async () => {
    const root = tmp();
    writeFileSync(join(root, "daemon.json"), JSON.stringify({ port: await closedPort(), key: "k".repeat(32) }));
    const r = await mesh(undefined, ["aide", "status"], { root });
    expect([r.code, r.err]).toEqual([1, "mesh is not running here: mesh up"]);
  });
});

describe("RL-44 AC-19 reserved rows", () => {
  it.each(["ask", "start", "stop", "restart", "log"])("test_AC19_mesh_aide_%s_comes_later", async (sub) => {
    const root = tmp();
    const r = await mesh(undefined, ["aide", sub], { root });
    expect([r.code, r.err]).toEqual([2, `mesh aide ${sub} comes with a later release`]);
  });

  it("test_AC19_aide_is_a_command_with_help", async () => {
    const root = tmp();
    const c = { io: { out: () => undefined, err: () => undefined }, paths: resolvePaths({ MESH_CONFIG_DIR: root }, root), env: {}, cwd: root, self: ["mesh"], version: "0.0.0" } satisfies CliEnv;
    const cmd = meshCommands(c).find((x) => x.name === "aide");
    expect(cmd, "mesh aide is registered").toBeDefined();
    let out = "";
    expect(await dispatch(["aide", "--help"], meshCommands(c), "0.0.0", (s) => (out += s))).toBe(0);
    expect(out).toMatch(/^usage: mesh aide/);
  });
});

describe("RL-44 AC-16 reserved environment names", () => {
  it("test_AC16_MESH_ENV_RESERVED", () => {
    for (const n of ["MESH_AIDE", "MESH_AIDE_HOME", "MESH_AIDE_TEXT"]) expect(MESH_ENV_RESERVED, n).toContain(n);
  });
});

// ---- mesh doctor and mesh setup (no daemon) --------------------------------------------------

const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });
/** `claude --version` prints 2.1.349; `<fake> --version` prints `fakeV`; every other program succeeds. */
const runnerFor =
  (fake?: { bin: string; v: string }): Runner =>
  async (cmd, args) => {
    if (args[0] === "--version" && fake && cmd === fake.bin) return ok(`${fake.v} (Claude Code)\n`);
    if (args[0] === "--version" && cmd === "claude") return ok("2.1.349 (Claude Code)\n");
    return ok();
  };

/** A set-up machine (mesh setup) with `aide` written into daemon.json by hand. */
async function setUp(aideKey?: unknown): Promise<{ root: string; file: string }> {
  const root = tmp();
  const s = await mesh(undefined, ["setup", "--port", "31999"], { root, runner: runnerFor() });
  expect(s.code, s.err).toBe(0);
  const file = join(root, "daemon.json");
  if (aideKey !== undefined) writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), aide: aideKey }, null, 2));
  return { root, file };
}

describe("RL-44 AC-18 mesh doctor", { timeout: 30_000 }, () => {
  it("test_AC18_aide_line_with_the_version_of_MESH_CLAUDE_BIN", async () => {
    const { root } = await setUp();
    const good = await mesh(undefined, ["doctor"], { root, runner: runnerFor() });
    expect(good.out.split("\n")).toContain("✓ aide: claude 2.1.349 can run the aide");
    const old = await mesh(undefined, ["doctor"], { root, runner: runnerFor({ bin: "/opt/fake/claude", v: "2.1.300" }), env: { MESH_CLAUDE_BIN: "/opt/fake/claude" } });
    const lines = old.out.split("\n");
    expect(lines).toContain("! aide: claude 2.1.300 is older than 2.1.314; mesh aide needs it");
    // The existing Claude Code line stays on `claude`.
    expect(lines).toContain("✓ claude 2.1.349");
    expect(old.code).toBe(good.code);
  });

  it("test_AC18_folder_lines_do_not_change_the_exit_code", async () => {
    const { root, file } = await setUp();
    const base = await mesh(undefined, ["doctor"], { root, runner: runnerFor() });
    const set = (aide: unknown) => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), aide }, null, 2));
    const missing = join(root, "no-such-folder");
    set({ cwd: missing });
    let r = await mesh(undefined, ["doctor"], { root, runner: runnerFor() });
    expect(r.out.split("\n")).toContain(`! aide: folder ${missing} does not exist`);
    expect(r.code).toBe(base.code);
    set({ cwd: "rel/dir" });
    r = await mesh(undefined, ["doctor"], { root, runner: runnerFor() });
    expect(r.out.split("\n")).toContain("! aide: folder rel/dir is not an absolute path");
    expect(r.code).toBe(base.code);
    const inState = join(root, "state", "x");
    mkdirSync(inState, { recursive: true });
    set({ cwd: inState });
    r = await mesh(undefined, ["doctor"], { root, runner: runnerFor() });
    expect(r.out.split("\n")).toContain(`! aide: folder ${inState} is inside the state or config folder`);
    expect(r.code).toBe(base.code);
  });
});

describe("RL-44 AC-11 a bad aide key in doctor and setup", { timeout: 30_000 }, () => {
  it("test_AC11_doctor_prints_the_reason", async () => {
    const { root } = await setUp({ maxContext: 1000 });
    const r = await mesh(undefined, ["doctor"], { root, runner: runnerFor() });
    expect(r.out.split("\n").some((l) => /^! aide: aide key in daemon\.json is not valid: ./.test(l)), r.out).toBe(true);
  });

  it.each([
    ["not valid", { maxContext: 1000, model: "" }, true],
    ["valid with packs and a later inner key", { enabled: true, cwd: "/srv/aide", packs: [{ name: "docs", dir: "/srv/packs/docs", hash: "a".repeat(64), acceptedAt: "2026-12-01T10:00:00.000Z", inheritEnv: ["DOCS_TOKEN"], tools: [{ name: "search", description: "d", inputSchema: { type: "object" } }] }], later: { x: 1 } }, false],
  ] as const)("test_AC11_setup_keeps_the_aide_key_%s", async (_n, key, bad) => {
    const { root, file } = await setUp(key);
    const r = await mesh(undefined, ["setup", "--accept", "self"], { root, runner: runnerFor() });
    expect(r.code, r.err).toBe(0);
    expect(JSON.parse(readFileSync(file, "utf8")).aide).toStrictEqual(key);
    const warn = r.err.split("\n").filter((l) => l.startsWith("! aide: aide key in daemon.json is not valid: "));
    expect(warn).toHaveLength(bad ? 1 : 0);
  });
});

describe("RL-44 AC-20 mesh skill --aide", () => {
  it("test_AC20_skill_aide_prints_MESH_AIDE_TEXT", async () => {
    const { MESH_AIDE_TEXT } = await load("src/core/aide-text.ts");
    const r = await mesh(undefined, ["skill", "--aide"], { root: tmp() });
    expect(r.code).toBe(0);
    expect(r.out).toBe((MESH_AIDE_TEXT as string).trimEnd());
  });
});
