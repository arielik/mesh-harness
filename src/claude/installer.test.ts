import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HOOK_KINDS, HOOKS_VERSION } from "../protocol/index.ts";
import {
  expectedHookKinds,
  hookCommand,
  installInto,
  inspectSettingsFile,
  installSettingsFile,
  ownStatusLine,
  statusLineCommand,
  uninstallSettingsFile,
  type HookTarget,
} from "./installer.ts";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";

const FIX = join(import.meta.dirname, "..", "..", "test", "fixtures", "settings");
const T: HookTarget = { port: 27777, key: "0123456789abcdef0123456789abcdef" };
const dirs: string[] = [];
function tmpFile(from?: string): string {
  const d = mkdtempSync(join(tmpdir(), "mesh-settings-"));
  dirs.push(d);
  const p = join(d, "settings.json");
  if (from) copyFileSync(join(FIX, from), p);
  return p;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function golden(name: string, actual: string) {
  const p = join(FIX, name);
  if (process.env.UPDATE_GOLDEN || !existsSync(p)) writeFileSync(p, actual);
  expect(actual).toBe(readFileSync(p, "utf8"));
}

describe("hook installer", () => {
  it("merges into existing settings, keeping other hooks and keys (golden)", () => {
    const p = tmpFile("existing.json");
    expect(installSettingsFile(p, T).changed).toBe(true);
    golden("existing.installed.json", readFileSync(p, "utf8"));
    expect(inspectSettingsFile(p, T)).toEqual({
      installed: ["SessionStart", "UserPromptSubmit", "Notification", "Stop", "SessionEnd", "SubagentStart", "SubagentStop", "PostToolUse", "UserPromptExpansion"],
      stale: [],
      version: HOOKS_VERSION,
      statusLine: "current",
    });
  });

  it("is idempotent", () => {
    const p = tmpFile("existing.json");
    installSettingsFile(p, T);
    const once = readFileSync(p, "utf8");
    expect(installSettingsFile(p, T).changed).toBe(false);
    expect(readFileSync(p, "utf8")).toBe(once);
  });

  it("uninstall restores the original byte for byte", () => {
    const p = tmpFile("existing.json");
    const original = readFileSync(p, "utf8");
    installSettingsFile(p, T);
    installSettingsFile(p, { ...T, port: 28888 });
    expect(uninstallSettingsFile(p).changed).toBe(true);
    expect(readFileSync(p, "utf8")).toBe(original);
    expect(existsSync(`${p}.mesh-backup`)).toBe(false);
  });

  it("uninstall keeps changes the user made after install", () => {
    const p = tmpFile("existing.json");
    installSettingsFile(p, T);
    const j = JSON.parse(readFileSync(p, "utf8"));
    j.model = "opus";
    writeFileSync(p, JSON.stringify(j));
    uninstallSettingsFile(p);
    const after = JSON.parse(readFileSync(p, "utf8"));
    expect(after.model).toBe("opus");
    expect(JSON.stringify(after)).not.toContain("/mesh/hook/");
    expect(after.hooks.Stop[0].hooks[0].command).toBe("say done");
  });

  it("creates the file when missing and removes it on uninstall", () => {
    const p = tmpFile();
    installSettingsFile(p, T);
    expect(existsSync(p)).toBe(true);
    uninstallSettingsFile(p);
    expect(existsSync(p)).toBe(false);
    expect(existsSync(`${p}.mesh-absent`)).toBe(false);
  });

  it("detects stale hooks after the port or key changes", () => {
    const p = tmpFile("existing.json");
    installSettingsFile(p, T);
    expect(inspectSettingsFile(p, { ...T, port: 1234 }).stale).toHaveLength(9);
  });

  it("hook commands carry the pid and tmux headers and never block", () => {
    const cmd = hookCommand(T, "SessionStart");
    expect(cmd).toContain('-H "X-Claude-Pid: ${CLAUDE_PID:-$PPID}"');
    expect(cmd).toContain('-H "X-Tmux-Pane: ${TMUX_PANE:-}"');
    expect(cmd).toContain("-m 2");
    expect(cmd.endsWith("http://127.0.0.1:27777/mesh/hook/session-start")).toBe(true);
  });
});

describe("hook versions", () => {
  it("reports hooks written before versioning as v1", () => {
    const d = mkdtempSync(join(tmpdir(), "mesh-ver-"));
    dirs.push(d);
    const p = join(d, "settings.json");
    installSettingsFile(p, T);
    // Rewrite every mesh hook the way mesh 0.0.x wrote it: no version header, no send time.
    const text = readFileSync(p, "utf8").replace(/ -H 'X-Mesh-Hooks: \d+'/g, "").replace(/ -H \\"X-Mesh-At: \$\(date \+%s%N\)\\"/g, "").replace(/,\n\s*"X-Mesh-Hooks": "\d+"/g, "");
    writeFileSync(p, text);
    const st = inspectSettingsFile(p, T);
    expect(st.version).toBe(1);
    expect(st.stale).toHaveLength(9);
    installSettingsFile(p, T);
    expect(inspectSettingsFile(p, T)).toMatchObject({ version: HOOKS_VERSION, stale: [] });
  });

  it("the hook command sends its version and the time it ran", () => {
    const cmd = hookCommand(T, "UserPromptSubmit");
    expect(cmd).toContain(`-H 'X-Mesh-Hooks: ${HOOKS_VERSION}'`);
    expect(cmd).toContain('-H "X-Mesh-At: $(date +%s%N)"');
  });
});

describe("RL-30 skill hooks (AC-13)", () => {
  const groupsOf = (p: string) => JSON.parse(readFileSync(p, "utf8")).hooks as Record<string, { matcher?: string; hooks: { command?: string; headers?: Record<string, string> }[] }[]>;

  it("installs nine groups at v3, PostToolUse with matcher Skill, and restores the file byte for byte", () => {
    const p = tmpFile("existing.json");
    const original = readFileSync(p, "utf8");
    expect(installSettingsFile(p, T)).toEqual({ changed: true, kinds: [...HOOK_KINDS], statusLine: "current" });
    const hooks = groupsOf(p);
    const mesh = Object.entries(hooks).flatMap(([k, gs]) => gs.filter((g) => JSON.stringify(g).includes("/mesh/hook/")).map((g) => [k, g] as const));
    expect(mesh).toHaveLength(9);
    expect(hooks.PostToolUse?.find((g) => JSON.stringify(g).includes("/mesh/hook/"))?.matcher).toBe("Skill");
    expect(hooks.UserPromptExpansion?.[0]?.matcher).toBeUndefined();
    for (const [, g] of mesh) expect(g.hooks[0]?.command ?? "").toSatisfy((c: string) => c === "" || c.includes("X-Mesh-Hooks: 3"));
    expect(inspectSettingsFile(p, T)).toMatchObject({ installed: expect.arrayContaining(["PostToolUse", "UserPromptExpansion"]), stale: [], version: 3 });
    uninstallSettingsFile(p);
    expect(readFileSync(p, "utf8")).toBe(original);
  });

  it("reports settings written by 0.1.46 as version 2", () => {
    const p = tmpFile();
    installSettingsFile(p, T);
    const j = JSON.parse(readFileSync(p, "utf8"));
    delete j.hooks.PostToolUse;
    delete j.hooks.UserPromptExpansion;
    writeFileSync(p, JSON.stringify(j).replace(/X-Mesh-Hooks: 3/g, "X-Mesh-Hooks: 2").replace(/"X-Mesh-Hooks":"3"/g, '"X-Mesh-Hooks":"2"'));
    expect(inspectSettingsFile(p, T).version).toBe(2);
  });

  it("leaves out UserPromptExpansion below Claude Code 2.1.322, and writes all nine when the version is unknown", () => {
    expect(expectedHookKinds("2.1.314")).not.toContain("UserPromptExpansion");
    expect(expectedHookKinds("2.1.314")).toHaveLength(8);
    expect(expectedHookKinds("2.1.322")).toHaveLength(9);
    expect(expectedHookKinds(undefined)).toHaveLength(9);
    expect(Object.keys((installInto({}, T, "2.1.314").hooks ?? {}) as object)).not.toContain("UserPromptExpansion");
    expect(Object.keys((installInto({}, T).hooks ?? {}) as object)).toHaveLength(9);
    const p = tmpFile();
    expect(installSettingsFile(p, T, "2.1.314").kinds).toHaveLength(8);
  });

  it("reports a PostToolUse group without matcher Skill as stale, and setup rewrites it", () => {
    for (const matcher of [undefined, "Bash"]) {
      const p = tmpFile();
      installSettingsFile(p, T);
      const j = JSON.parse(readFileSync(p, "utf8"));
      if (matcher === undefined) delete j.hooks.PostToolUse[0].matcher;
      else j.hooks.PostToolUse[0].matcher = matcher;
      writeFileSync(p, JSON.stringify(j));
      expect(inspectSettingsFile(p, T).stale).toEqual(["PostToolUse"]);
      installSettingsFile(p, T);
      expect(groupsOf(p).PostToolUse).toEqual([expect.objectContaining({ matcher: "Skill" })]);
      expect(inspectSettingsFile(p, T).stale).toEqual([]);
    }
  });
});

describe("status-line wrapper (account usage)", () => {
  const own = { type: "command", command: "~/.claude/statusline.sh # mine", padding: 1, refreshInterval: 5 };

  it("wraps the user's status line, keeps its other keys, and uninstall gives it back byte for byte", () => {
    const p = tmpFile();
    const original = `${JSON.stringify({ statusLine: own }, null, 2)}\n`;
    writeFileSync(p, original);
    expect(installSettingsFile(p, T).statusLine).toBe("current");
    const sl = JSON.parse(readFileSync(p, "utf8")).statusLine;
    expect(sl).toMatchObject({ type: "command", padding: 1, refreshInterval: 5 });
    expect(sl.command).toContain("/mesh/statusline");
    expect(ownStatusLine(sl.command)).toBe(own.command);
    expect(installSettingsFile(p, T).changed).toBe(false);
    expect(uninstallSettingsFile(p).changed).toBe(true);
    expect(readFileSync(p, "utf8")).toBe(original);
  });

  it("gives the user's status line back when the user changed other keys after install", () => {
    const p = tmpFile();
    writeFileSync(p, JSON.stringify({ statusLine: own }));
    installSettingsFile(p, T);
    const j = JSON.parse(readFileSync(p, "utf8"));
    j.model = "opus";
    writeFileSync(p, JSON.stringify(j));
    uninstallSettingsFile(p);
    expect(JSON.parse(readFileSync(p, "utf8"))).toEqual({ model: "opus", statusLine: own });
  });

  it("adds a status line when there was none, and removes it on uninstall", () => {
    expect(installInto({}, T).statusLine).toEqual({ type: "command", command: statusLineCommand(T, undefined), padding: 0 });
    const p = tmpFile();
    writeFileSync(p, JSON.stringify({ model: "opus" }));
    installSettingsFile(p, T);
    installSettingsFile(p, { ...T, port: 28888 });
    uninstallSettingsFile(p);
    expect(JSON.parse(readFileSync(p, "utf8"))).toEqual({ model: "opus" });
  });

  it("is off with statusLine false: setup unwraps it, and the hooks stay", () => {
    const p = tmpFile();
    writeFileSync(p, JSON.stringify({ statusLine: own }));
    installSettingsFile(p, T);
    expect(installSettingsFile(p, { ...T, statusLine: false }).statusLine).toBe("absent");
    const j = JSON.parse(readFileSync(p, "utf8"));
    expect(j.statusLine).toEqual(own);
    expect(Object.keys(j.hooks)).toHaveLength(9);
  });

  it("reports another port as stale, and leaves a status line that is not a command alone", () => {
    const p = tmpFile();
    writeFileSync(p, JSON.stringify({ statusLine: own }));
    installSettingsFile(p, { ...T, port: 28888 });
    expect(inspectSettingsFile(p, T).statusLine).toBe("stale");
    installSettingsFile(p, T);
    expect(inspectSettingsFile(p, T).statusLine).toBe("current");
    const odd = { statusLine: { type: "other", text: "x" } };
    expect(installInto(odd, T).statusLine).toEqual(odd.statusLine);
  });

  it("in a shell: runs the user's command on the same input and posts only an input with rate_limits", async () => {
    const got: { key: unknown; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        got.push({ key: req.headers["x-mesh-key"], body });
        res.end("{}");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      const run = async (cmd: string, input: string) => {
        const { execFile } = await import("node:child_process");
        return await new Promise<string>((resolve, reject) => {
          const child = execFile("sh", ["-c", cmd], (e, out) => (e ? reject(e) : resolve(out)));
          child.stdin?.end(input);
        });
      };
      const t = { ...T, port };
      const input = JSON.stringify({ session_id: "s1", rate_limits: { seven_day: { used_percentage: 51, resets_at: 1798466400 } } });
      // macOS `wc` pads the number with spaces.
      expect((await run(statusLineCommand(t, "wc -c # a comment"), input)).trim()).toBe(String(input.length));
      expect(got).toEqual([{ key: T.key, body: input }]);
      expect(await run(statusLineCommand(t, "cat"), '{"session_id":"s1"}')).toBe('{"session_id":"s1"}');
      expect(await run(statusLineCommand(t, undefined), input)).toBe("");
      expect(got).toHaveLength(2);
    } finally {
      server.close();
    }
    expect(execFileSync("sh", ["-c", statusLineCommand({ ...T, port: 1 }, "echo ok")], { input: '{"rate_limits":{}}' }).toString()).toBe("ok\n");
  });
});
