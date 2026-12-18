// RL-44 AC-1 (the aide's command line), AC-21 (the charter), REQ-AD-1 `AIDE_ENV_UNSET` and REQ-AD-2
// `MIN_AIDE_CLAUDE_VERSION`. Written from docs/specs/RL-44.md only. The module is loaded at run
// time, so a missing module or export fails these tests (it never skips them). No `src/core` import
// (review r2 M1).

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the module under test is loaded by path
type Mod = any;
const mod = async (name: string): Promise<Mod> => (await import(/* @vite-ignore */ pathToFileURL(join(import.meta.dirname, name)).href)) as Mod;

const U = "0b6e7f2a-1c3d-4e5f-8a9b-0c1d2e3f4a5b";
const D = "/home/u/.local/state/mesh/aide";
const ARGV = [
  "claude",
  "-n",
  "aide",
  "--session-id",
  U,
  "--restricted",
  "--tools",
  "Read,Grep,Glob",
  "--permission-mode",
  "dontAsk",
  "--strict-mcp-config",
  "--mcp-config",
  `${D}/mcp.json`,
  "--settings",
  `${D}/settings.json`,
  "--append-system-prompt-file",
  `${D}/charter.md`,
  "--disable-slash-commands",
];

describe("RL-44 AC-1 aideArgv", () => {
  it("test_AC1_aideArgv_without_and_with_model", async () => {
    const { aideArgv } = await mod("aide.ts");
    expect(aideArgv({ claudeBin: "claude" }, { sessionId: U, dir: D })).toEqual(ARGV);
    expect(aideArgv({ claudeBin: "claude", model: "m" }, { sessionId: U, dir: D })).toEqual([...ARGV, "--model", "m"]);
    expect(aideArgv({ claudeBin: "/opt/claude" }, { sessionId: U, dir: D })[0]).toBe("/opt/claude");
  });

  it("test_AC1_AIDE_ENV_UNSET", async () => {
    const { AIDE_ENV_UNSET } = await mod("aide.ts");
    expect(AIDE_ENV_UNSET).toEqual(["MESH_STEP", "MESH_RUN", "MESH_AUTOPILOT", "MESH_AIDE", "CLAUDE_PID"]);
  });

  it("test_AC1_MIN_AIDE_CLAUDE_VERSION_and_claudeVersion_bin", async () => {
    const v = await mod("version.ts");
    expect(v.MIN_AIDE_CLAUDE_VERSION).toBe("2.1.314");
    const calls: string[] = [];
    const runner = async (cmd: string, args: readonly string[]) => {
      calls.push(`${cmd} ${args.join(" ")}`);
      return { code: 0, stdout: "2.1.300 (Claude Code)\n", stderr: "" };
    };
    expect(await v.claudeVersion(runner, "/opt/fake/claude")).toBe("2.1.300");
    expect(await v.claudeVersion(runner)).toBe("2.1.300");
    expect(calls).toEqual(["/opt/fake/claude --version", "claude --version"]);
  });
});

describe("RL-44 AC-21 charterText", () => {
  it("test_AC21_text_then_the_packs_in_order_and_nothing_else", async () => {
    const { charterText } = await mod("aide.ts");
    const packs = [
      { name: "wiki", acceptedAt: "2026-12-01T23:30:00.000Z", aideText: "Wiki line 1\nWiki line 2" },
      { name: "docs", acceptedAt: "2026-11-02T00:10:00.000Z", aideText: "Docs text" },
    ];
    expect(charterText("THE TEXT", packs)).toBe(["THE TEXT", "", "## Pack wiki (accepted 2026-12-01)", "", "Wiki line 1", "Wiki line 2", "", "## Pack docs (accepted 2026-11-02)", "", "Docs text"].join("\n"));
    expect(charterText("THE TEXT", [])).toBe("THE TEXT");
    // The UTC date of acceptedAt.
    expect(charterText("T", [{ name: "x", acceptedAt: "2026-12-01T23:30:00-05:00", aideText: "a" }])).toBe("T\n\n## Pack x (accepted 2026-12-02)\n\na");
  });
});

describe("RL-44 AC-7 AC-17 writeAideFiles", () => {
  it("test_AC7_AC17_four_files_modes_deny_and_packs", async () => {
    const { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { writeAideFiles } = await mod("aide.ts");
    const base = mkdtempSync(join(tmpdir(), "mesh-aide-files-"));
    const old = process.umask(0o022);
    try {
      const dir = join(base, "aide");
      mkdirSync(dir, { mode: 0o755 });
      const pack = { name: "docs", command: "docs-server", args: ["--ro"], env: {}, inherit: ["TOKEN"], tools: [{ name: "search", description: "d", inputSchema: { type: "object" } }] };
      writeAideFiles({ dir, charter: "C", hook: { port: 4000, key: "k".repeat(32) }, claudeVersion: "2.1.314", denyDirs: ["/s", "/c"], meshCommand: ["/n", "/m.mjs"], ticket: "t".repeat(64), cwd: "/w", packs: [pack] });
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      for (const f of ["charter.md", "settings.json", "mcp.json", "packs.json"]) expect(statSync(join(dir, f)).mode & 0o777, f).toBe(0o600);
      expect(readFileSync(join(dir, "charter.md"), "utf8")).toBe("C");
      const settings = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
      expect(Object.keys(settings.hooks)).not.toContain("UserPromptExpansion");
      expect(settings.permissions.allow).toEqual(["mcp__mesh__aide_*", "mcp__pack-docs__search"]);
      expect(settings.permissions.deny.slice(-2)).toEqual(["Read(//s/**)", "Read(//c/**)"]);
      const mcp = JSON.parse(readFileSync(join(dir, "mcp.json"), "utf8"));
      expect(mcp.mcpServers["pack-docs"]).toEqual({ command: "/n", args: ["/m.mjs", "mcp", "--pack", "docs"], env: { MESH_AIDE: "t".repeat(64) } });
      expect(JSON.parse(readFileSync(join(dir, "packs.json"), "utf8"))).toEqual({ schema: "aide-packs.v1", cwd: "/w", packs: [pack] });
    } finally {
      process.umask(old);
      rmSync(base, { recursive: true, force: true });
    }
  });
});

// =============================================================================================
// RL-54 AC-8 (docs/specs/RL-54.md, REQ-FU-5): the CA names of the daemon go to the aide window.
// Written from the spec only. The module is loaded by path, so a missing export fails each test.
// =============================================================================================

describe("RL-54 AC-8 aidePassEnv and the window argv", () => {
  it("RL-54 AC-8 aidePassEnv keeps only the CA names with a good value", async () => {
    const m = await mod("aide.ts");
    expect(m.aidePassEnv, "src/claude/aide.ts exports aidePassEnv").toBeTypeOf("function");
    expect(m.AIDE_ENV_PASS).toStrictEqual(["NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR"]);
    expect(m.aidePassEnv({ NODE_EXTRA_CA_CERTS: "/etc/ca.pem", SSL_CERT_DIR: "", HTTPS_PROXY: "http://u:p@x", PATH: "/bin" })).toStrictEqual([
      ["NODE_EXTRA_CA_CERTS", "/etc/ca.pem"],
    ]);
    expect(m.aidePassEnv({ NODE_EXTRA_CA_CERTS: "/etc/ca.pem\n/x" })).toStrictEqual([]);
    expect(m.aidePassEnv({ NODE_EXTRA_CA_CERTS: "/a\r" })).toStrictEqual([]);
    expect(m.aidePassEnv({ NODE_EXTRA_CA_CERTS: "/a\0b" })).toStrictEqual([]);
    expect(m.aidePassEnv({ SSL_CERT_FILE: "x".repeat(4097) })).toStrictEqual([]);
    expect(m.aidePassEnv({ SSL_CERT_FILE: "x".repeat(4096) })).toStrictEqual([["SSL_CERT_FILE", "x".repeat(4096)]]);
    // The order of AIDE_ENV_PASS, not the order of the input.
    expect(m.aidePassEnv({ SSL_CERT_DIR: "/d", SSL_CERT_FILE: "/f", NODE_EXTRA_CA_CERTS: "/n" })).toStrictEqual([
      ["NODE_EXTRA_CA_CERTS", "/n"],
      ["SSL_CERT_FILE", "/f"],
      ["SSL_CERT_DIR", "/d"],
    ]);
  });

  it("RL-54 AC-8 aideWindowArgv puts the pass words after -u CLAUDE_CONFIG_DIR and before claude", async () => {
    const m = await mod("aide.ts");
    const unset = (m.AIDE_ENV_UNSET as string[]).flatMap((n) => ["-u", n]);
    const old = ["/usr/bin/env", ...unset, "-u", "CLAUDE_CONFIG_DIR", "/bin/claude", ...ARGV.slice(1)];
    // With no pass, the argv of 0.1.73.
    expect(m.aideWindowArgv(ARGV, "/bin/claude", "/usr/bin/env", undefined)).toStrictEqual(old);
    expect(m.aideWindowArgv(ARGV, "/bin/claude", "/usr/bin/env", undefined, [])).toStrictEqual(old);
    const got = m.aideWindowArgv(ARGV, "/bin/claude", "/usr/bin/env", undefined, [["NODE_EXTRA_CA_CERTS", "/c"]]) as string[];
    expect(got).toStrictEqual(["/usr/bin/env", ...unset, "-u", "CLAUDE_CONFIG_DIR", "NODE_EXTRA_CA_CERTS=/c", "/bin/claude", ...ARGV.slice(1)]);
    const withCfg = m.aideWindowArgv(ARGV, "/bin/claude", "/usr/bin/env", "/cfg", [["SSL_CERT_FILE", "/f"]]) as string[];
    expect(withCfg).toStrictEqual(["/usr/bin/env", ...unset, "CLAUDE_CONFIG_DIR=/cfg", "SSL_CERT_FILE=/f", "/bin/claude", ...ARGV.slice(1)]);
    // A CA name the daemon does not have is not removed.
    expect(got).not.toContain("SSL_CERT_FILE");
  });
});
