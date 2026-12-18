// RL-56 WP-2: listFolders, sessionNameFor, startFolderSession and `mesh new` (plan §4.1–4.3, §7).
// tmux is faked through a Runner: no tmux server (default or other) is touched here.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RunResult, Runner } from "../mux/exec.ts";
import { resolvePaths } from "../protocol/index.ts";
import type { CliEnv } from "./context.ts";
import { listFolders, newCommand, sessionNameFor, startFolderSession } from "./new-session.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "mesh-new-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });
const fail = (stderr = "no"): RunResult => ({ code: 1, stdout: "", stderr });

/** A fake tmux: `taken` session names exist; new-session answers `pane`. Records every call. */
function fakeTmux(o: { taken?: string[]; pane?: string; newSessionFails?: boolean; switchFails?: boolean; help?: string } = {}) {
  const calls: string[][] = [];
  /** RL-57: the claude --help runs (not tmux calls). */
  const probes: string[][] = [];
  const taken = new Set(o.taken ?? []);
  const runner: Runner = async (cmd, args) => {
    if (cmd !== "tmux" && args[0] === "--help") {
      probes.push([cmd, ...args]);
      return ok(o.help ?? "Usage: claude [options]\n");
    }
    expect(cmd).toBe("tmux");
    calls.push([...args]);
    const sub = args[0] === "-L" || args[0] === "-S" ? args[2] : args[0];
    if (sub === "has-session") return taken.has((args[args.indexOf("-t") + 1] ?? "").slice(1)) ? ok() : fail("can't find session");
    if (sub === "new-session") return o.newSessionFails ? fail("server exited") : ok(`${o.pane ?? "%7"}\n`);
    if (sub === "display-message") return ok("/tmp/tmux-test/sock\n");
    if (sub === "switch-client") return o.switchFails ? fail("no current client") : ok();
    return ok();
  };
  const sub = (name: string) => calls.filter((c) => c.includes(name));
  return { calls, probes, runner, sub };
}

/** rand that answers each item of `seq` in turn, then the last one. */
const seqRand = (...seq: string[]) => {
  let i = 0;
  return () => seq[Math.min(i++, seq.length - 1)] as string;
};

describe("sessionNameFor (plan §4.2)", () => {
  it.each([
    ["/home/a/src/mesh-harness", "k3x9", "mesh-harness-k3x9"],
    ["/home/a/src/vpp.plugin", "0q7a", "vpp-plugin-0q7a"],
    ["/home/a/src/My Project (old)", "p2m4", "My-Project-old-p2m4"],
    ["/", "8d1z", "session-8d1z"],
  ])("test_RL56_sessionNameFor_table: %s -> %s", (folder, r, want) => {
    expect(sessionNameFor(folder, () => r)).toBe(want);
  });

  it("test_RL56_sessionNameFor_cut: cuts the slug to 24 chars and keeps [A-Za-z0-9_-]", () => {
    expect(sessionNameFor("/x/abcdefghijklmnopqrstuvwxyz0123", () => "aaaa")).toBe("abcdefghijklmnopqrstuvwx-aaaa");
    expect(sessionNameFor("/x/a__b--c", () => "aaaa")).toBe("a__b-c-aaaa");
    expect(sessionNameFor("/x/...", () => "aaaa")).toBe("session-aaaa");
  });

  it("test_RL56_sessionNameFor_default_rand: uses 4 random chars of [a-z0-9] by default", () => {
    for (let i = 0; i < 20; i++) expect(sessionNameFor("/x/proj")).toMatch(/^proj-[a-z0-9]{4}$/);
  });
});

describe("listFolders", () => {
  it("test_RL56_listFolders_tree: lists subfolders only, hides dot-folders, follows symlinks to folders, marks git, sorts case-insensitively", () => {
    const d = tmp();
    mkdirSync(join(d, "beta"));
    mkdirSync(join(d, "Alpha"));
    mkdirSync(join(d, "gamma", ".git"), { recursive: true });
    mkdirSync(join(d, "wt"));
    writeFileSync(join(d, "wt", ".git"), "gitdir: /elsewhere\n"); // a worktree checkout: .git is a file
    mkdirSync(join(d, ".hidden"));
    writeFileSync(join(d, "file.txt"), "x");
    const target = join(tmp(), "real");
    mkdirSync(target);
    symlinkSync(target, join(d, "link"));
    symlinkSync(join(d, "file.txt"), join(d, "filelink"));
    symlinkSync(join(d, "missing"), join(d, "broken"));
    const got = listFolders(d);
    expect(got.map((e) => e.name)).toEqual(["Alpha", "beta", "gamma", "link", "wt"]);
    expect(got.filter((e) => e.git).map((e) => e.name)).toEqual(["gamma", "wt"]);
    expect(got[0]).toEqual({ name: "Alpha", path: join(d, "Alpha"), git: false });
    expect(listFolders(d, { showHidden: true }).map((e) => e.name)).toEqual([".hidden", "Alpha", "beta", "gamma", "link", "wt"]);
  });

  it("test_RL56_listFolders_cap_500: returns at most 500, the first 500 in order", () => {
    const d = tmp();
    for (let i = 0; i < 510; i++) mkdirSync(join(d, `f${String(i).padStart(3, "0")}`));
    const got = listFolders(d);
    expect(got).toHaveLength(500);
    expect(got[0]?.name).toBe("f000");
    expect(got[499]?.name).toBe("f499");
  });

  it("test_RL56_listFolders_readdir_error: throws the readdir error message", () => {
    const d = tmp();
    expect(() => listFolders(join(d, "nope"))).toThrow(/ENOENT/);
  });
});

describe("startFolderSession", () => {
  const base = (dir: string, extra: Partial<Parameters<typeof startFolderSession>[0]> = {}) => ({
    dir,
    server: { socketName: "meshtest-fake" },
    env: {} as Record<string, string | undefined>,
    claudeBin: "claude",
    config: {},
    ...extra,
  });

  it("test_RL56_startFolderSession_creates: creates the session with claude -n <folder>, registers it, and reports trust", async () => {
    const root = tmp();
    const dir = join(root, "my.proj");
    mkdirSync(dir);
    const t = fakeTmux({ pane: "%12" });
    const launched: unknown[] = [];
    const daemon = { launch: async (l: unknown) => (launched.push(l), { session: null }) };
    const r = await startFolderSession(base(dir, { runner: t.runner, rand: () => "ab12", daemon, env: { HOME: root } }));
    expect(r).toEqual({ session: "my-proj-ab12", pane: "%12", listed: true, untrusted: false });
    expect(t.sub("new-session")[0]).toEqual(["-L", "meshtest-fake", "new-session", "-d", "-s", "my-proj-ab12", "-x", "220", "-y", "50", "-n", "my-proj", "-c", dir, "-P", "-F", "#{pane_id}", "claude", "-n", "my.proj"]);
    expect(launched).toEqual([{ pane: "%12", cwd: dir, name: "my.proj", tmuxSocket: "/tmp/tmux-test/sock" }]);
  });

  it("test_RL56_startFolderSession_env: passes PATH and the allowed MESH_* variables with -e, nothing else, no credential (REQ-NS-7)", async () => {
    const dir = tmp();
    const t = fakeTmux();
    await startFolderSession(
      base(dir, {
        runner: t.runner,
        rand: () => "zzzz",
        env: {
          PATH: "/opt/node/bin:/usr/bin",
          HOME: dir,
          SECRET_TOKEN: "x",
          TMUX: "/tmp/s,1,0",
          MESH_CONFIG_DIR: "/c",
          MESH_CLAUDE_BIN: "/bin/claude",
          MESH_TUI_TMUX: "1",
          MESH_UPGRADED_FROM: "0.1.75",
          MESH_STEP: "G1.a",
          MESH_AUTOPILOT: "chain",
          MESH_EMPTY: undefined,
          // RL-56 r1 M1: credentials never go on tmux's argv or into the session environment.
          MESH_TOKEN: "hub-token",
          MESH_KANIDM_SECRET: "s",
          MESH_HUB: "https://hub",
          MESH_HUB_DB: "postgres://u:p@h/db",
          MESH_TEST_PG_URL: "postgres://u:p@h/t",
          MESH_API_KEY: "k",
          MESH_SOME_PASSWORD: "p",
          // RL-56 r2 m5: an allow list: an unknown MESH_* name or a URL with userinfo does not pass either.
          MESH_RELEASE_URL: "https://u:p@releases",
          MESH_FUTURE_THING: "x",
          MESH_STATE_DIR: "/s",
          MESH_SYSTEM_CA: "off",
        },
      }),
    );
    const args = t.sub("new-session")[0] as string[];
    const e = args.flatMap((a, i) => (a === "-e" ? [args[i + 1]] : []));
    expect(e.sort()).toEqual(["MESH_CLAUDE_BIN=/bin/claude", "MESH_CONFIG_DIR=/c", "MESH_STATE_DIR=/s", "MESH_SYSTEM_CA=off", "PATH=/opt/node/bin:/usr/bin"]);
  });

  it("test_RL56_startFolderSession_retry: retries a taken name and never reuses one (REQ-NS-4)", async () => {
    const dir = join(tmp(), "proj");
    mkdirSync(dir);
    const t = fakeTmux({ taken: ["proj-aaaa", "proj-bbbb"] });
    const r = await startFolderSession(base(dir, { runner: t.runner, rand: seqRand("aaaa", "bbbb", "cccc") }));
    expect(r.session).toBe("proj-cccc");
    expect(t.sub("has-session")).toHaveLength(3);
  });

  it("test_RL56_startFolderSession_gives_up: gives up after 5 taken names", async () => {
    const dir = join(tmp(), "proj");
    mkdirSync(dir);
    const t = fakeTmux({ taken: ["proj-aaaa"] });
    await expect(startFolderSession(base(dir, { runner: t.runner, rand: () => "aaaa" }))).rejects.toThrow(`could not find a free tmux session name for ${dir}`);
    expect(t.sub("has-session")).toHaveLength(5);
    expect(t.sub("new-session")).toHaveLength(0);
  });

  it("test_RL56_startFolderSession_not_folder: refuses a path that is not a folder", async () => {
    const d = tmp();
    writeFileSync(join(d, "f"), "x");
    const t = fakeTmux();
    await expect(startFolderSession(base(join(d, "f"), { runner: t.runner }))).rejects.toThrow(`${join(d, "f")} is not a folder`);
    await expect(startFolderSession(base(join(d, "missing"), { runner: t.runner }))).rejects.toThrow("is not a folder");
    expect(t.calls).toHaveLength(0);
  });

  it("test_RL56_startFolderSession_launch_fails: a failed launch is listed: false, not an error; no daemon is listed: false", async () => {
    const dir = tmp();
    const t = fakeTmux();
    const daemon = { launch: async () => Promise.reject(new Error("daemon down")) };
    expect((await startFolderSession(base(dir, { runner: t.runner, daemon }))).listed).toBe(false);
    expect((await startFolderSession(base(dir, { runner: t.runner }))).listed).toBe(false);
  });

  it("test_RL56_startFolderSession_untrusted: untrusted when Claude's state has no trust for the folder", async () => {
    const root = tmp();
    const dir = join(root, "p");
    mkdirSync(dir);
    writeFileSync(join(root, ".claude.json"), JSON.stringify({ projects: { [root]: { hasTrustDialogAccepted: true } } }));
    const t = fakeTmux();
    expect((await startFolderSession(base(dir, { runner: t.runner, env: { HOME: root } }))).untrusted).toBe(true);
    writeFileSync(join(root, ".claude.json"), JSON.stringify({ projects: { [dir]: { hasTrustDialogAccepted: true } } }));
    expect((await startFolderSession(base(dir, { runner: t.runner, env: { HOME: root } }))).untrusted).toBe(false);
  });

  it("test_RL56_startFolderSession_tmux_error: throws the tmux error when new-session fails", async () => {
    const t = fakeTmux({ newSessionFails: true });
    await expect(startFolderSession(base(tmp(), { runner: t.runner }))).rejects.toThrow("tmux new-session failed: server exited");
  });
});

describe("mesh new (plan §4.3)", () => {
  function cli(root: string, runner: Runner, env: Record<string, string | undefined> = {}) {
    const out: string[] = [];
    const err: string[] = [];
    const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude") }, root);
    const c: CliEnv = { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, paths, env: { HOME: root, ...env }, cwd: root, self: ["mesh"], version: "0.0.0", runner };
    return { cmd: newCommand(c), out, err };
  }

  it("test_RL56_mesh_new_cwd: starts in the current folder outside tmux and says how to attach", async () => {
    const root = tmp();
    const t = fakeTmux({ pane: "%3" });
    const x = cli(root, t.runner, { MESH_CLAUDE_BIN: "/opt/claude" });
    expect(x.cmd.name).toBe("new");
    expect(await x.cmd.run([])).toBe(0);
    const name = (t.sub("new-session")[0] as string[])[3] as string;
    expect(name).toMatch(/^mesh-new-[A-Za-z0-9]+-[a-z0-9]{4}$/);
    expect(t.calls.every((c) => c[0] !== "-L" && c[0] !== "-S")).toBe(true); // outside tmux: the default server
    expect((t.sub("new-session")[0] as string[]).slice(-3)).toEqual(["/opt/claude", "-n", root.split("/").pop()]);
    expect(t.sub("switch-client")).toHaveLength(0);
    expect(x.out).toEqual([`Started claude in ${root} as tmux session "${name}" (%3).`, `Attach with: tmux attach -t ${name}`]);
    expect(x.err.join("\n")).toContain("mesh is not set up");
  });

  it("test_RL56_mesh_new_switch: resolves the folder against cwd and ~, switches inside tmux on the TUI's server", async () => {
    const root = tmp();
    mkdirSync(join(root, "a"));
    mkdirSync(join(root, "b"));
    const t = fakeTmux({ pane: "%9" });
    const x = cli(root, t.runner, { TMUX: "/tmp/tmux-1/default,10,0" });
    expect(await x.cmd.run(["a"])).toBe(0);
    expect(t.sub("new-session")[0]?.slice(0, 2)).toEqual(["-S", "/tmp/tmux-1/default"]);
    expect(t.sub("new-session")[0]).toContain(join(root, "a"));
    expect(t.sub("switch-client")[0]).toEqual(["-S", "/tmp/tmux-1/default", "switch-client", "-t", "%9"]);
    expect(x.out).toHaveLength(1);
    expect(await x.cmd.run(["~/b"])).toBe(0);
    expect(t.sub("new-session")[1]).toContain(join(root, "b"));
  });

  it("test_RL56_mesh_new_no_switch: --no-switch prints the attach line instead of switching", async () => {
    const root = tmp();
    const t = fakeTmux();
    const x = cli(root, t.runner, { TMUX: "/tmp/tmux-1/default,10,0" });
    expect(await x.cmd.run([".", "--no-switch"])).toBe(0);
    expect(t.sub("switch-client")).toHaveLength(0);
    expect(x.out[1]).toMatch(/^Attach with: tmux attach -t /);
  });

  it("test_RL56_mesh_new_untrusted: prints the trust lines for an untrusted folder", async () => {
    const root = tmp();
    mkdirSync(join(root, "claude"));
    writeFileSync(join(root, "claude", ".claude.json"), JSON.stringify({ projects: {} }));
    const t = fakeTmux({ pane: "%4" });
    const x = cli(root, t.runner, { CLAUDE_CONFIG_DIR: join(root, "claude") });
    expect(await x.cmd.run([])).toBe(0);
    expect(x.out[2]).toMatch(/^Claude asks whether you trust this folder before it starts: .+ \(%4\)\.$/);
    expect(x.out[3]).toContain('choose "Yes, I trust this folder"');
  });

  it("test_RL56_mesh_new_exit_codes: exit 1 with the message on errors, exit 2 on usage errors", async () => {
    const root = tmp();
    const t = fakeTmux();
    const x = cli(root, t.runner);
    expect(await x.cmd.run(["missing"])).toBe(1);
    expect(x.err.at(-1)).toBe(`${join(root, "missing")} is not a folder`);
    const y = cli(root, fakeTmux({ newSessionFails: true }).runner);
    expect(await y.cmd.run([])).toBe(1);
    expect(y.err.at(-1)).toBe("tmux new-session failed: server exited");
    const z = cli(root, t.runner);
    expect(await z.cmd.run(["a", "b"])).toBe(2);
    expect(z.err[0]).toContain("usage: mesh new [folder] [--no-switch]");
    expect(await z.cmd.run(["--bogus"])).toBe(2);
    expect(z.err.at(-1)).toContain("unknown option --bogus");
    // RL-56 r1 N4: a single-dash word is an unknown option, not a folder.
    expect(await z.cmd.run(["-x"])).toBe(2);
    expect(z.err.at(-1)).toContain("unknown option -x");
    expect(t.calls).toHaveLength(0);
  });
});

// RL-57 D7 (REQ-RC-2): mesh new and the N picker (one code path) start Claude with Remote Control on.
const RC_HELP = "Usage: claude [options] [command] [prompt]\n\nOptions:\n  -n, --name <name>  Session name\n  --remote-control [name]  Start with Remote Control on\n  --resume [id]  Resume a conversation\n";

describe("RL-57 Remote Control on new sessions", () => {
  const base = (dir: string, extra: Partial<Parameters<typeof startFolderSession>[0]> = {}) => ({
    dir,
    server: { socketName: "meshtest-fake" },
    env: {} as Record<string, string | undefined>,
    claudeBin: "/opt/claude",
    rand: () => "ab12",
    config: {},
    ...extra,
  });
  const argvOf = (t: ReturnType<typeof fakeTmux>) => {
    const a = t.sub("new-session")[0] as string[];
    return a.slice(a.indexOf("#{pane_id}") + 1);
  };

  it("test_RL57_new_session_rc_argv: startFolderSession adds --remote-control <name> after -n <name> when Claude has it (REQ-RC-2)", async () => {
    const root = tmp();
    const dir = join(root, "my proj");
    mkdirSync(dir);
    const t = fakeTmux({ help: RC_HELP });
    await startFolderSession(base(dir, { runner: t.runner }));
    expect(argvOf(t)).toEqual(["/opt/claude", "-n", "my proj", "--remote-control", "my proj"]);
    expect(t.probes).toEqual([["/opt/claude", "--help"]]);
  });

  it("test_RL57_new_session_rc_off: config off or MESH_REMOTE_CONTROL=off: no flag and no claude --help (REQ-RC-1, REQ-RC-2)", async () => {
    const dir = tmp();
    const t = fakeTmux({ help: RC_HELP });
    await startFolderSession(base(dir, { runner: t.runner, config: { claudeRemoteControl: false } }));
    await startFolderSession(base(dir, { runner: t.runner, env: { MESH_REMOTE_CONTROL: "off" } }));
    for (const a of t.sub("new-session")) expect(a).not.toContain("--remote-control");
    expect(t.probes).toEqual([]);
  });

  it("test_RL57_new_session_rc_unsupported: omitted when claude --help does not list it or claude fails (REQ-RC-4)", async () => {
    const dir = tmp();
    const t = fakeTmux({ help: "Usage: claude [options]\n  --resume [id]\n  --remote-controls-not-this\n" });
    await startFolderSession(base(dir, { runner: t.runner }));
    expect(argvOf(t)).toEqual(["/opt/claude", "-n", dir.split("/").pop()]);
    const failing: Runner = async (cmd, args) => (cmd === "tmux" ? t.runner(cmd, args) : { code: 127, stdout: "", stderr: "not found" });
    await startFolderSession(base(dir, { runner: failing }));
    expect(t.sub("new-session")[1]).not.toContain("--remote-control");
  });

  it("test_RL57_new_session_rc_installed: a given installed answer is used without asking claude", async () => {
    const dir = tmp();
    const t = fakeTmux({ help: "" });
    await startFolderSession(base(dir, { runner: t.runner, installed: { remoteControl: true } }));
    expect(argvOf(t).slice(-2)).toEqual(["--remote-control", dir.split("/").pop()]);
    expect(t.probes).toEqual([]);
  });

  it("test_RL57_new_session_rc_config_from_env: without a config it reads daemon.json of the env's paths", async () => {
    const root = tmp();
    mkdirSync(join(root, "cfg"));
    writeFileSync(join(root, "cfg", "daemon.json"), JSON.stringify({ port: 31998, key: "k".repeat(32), claudeRemoteControl: false }));
    const t = fakeTmux({ help: RC_HELP });
    const { config: _, ...noConfig } = base(root, { runner: t.runner, env: { MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "state"), HOME: root } });
    await startFolderSession(noConfig);
    expect(t.sub("new-session")[0]).not.toContain("--remote-control");
    expect(t.probes).toEqual([]);
  });

  it("test_RL57_mesh_new_rc: mesh new starts with --remote-control by default and not with MESH_REMOTE_CONTROL=off", async () => {
    const root = tmp();
    const t = fakeTmux({ pane: "%3", help: RC_HELP });
    const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude") }, root);
    const mk = (env: Record<string, string | undefined>): CliEnv => ({ io: { out: () => undefined, err: () => undefined }, paths, env: { HOME: root, MESH_CLAUDE_BIN: "/opt/claude", ...env }, cwd: root, self: ["mesh"], version: "0.0.0", runner: t.runner });
    const name = root.split("/").pop() as string;
    expect(await newCommand(mk({})).run([])).toBe(0);
    expect((t.sub("new-session")[0] as string[]).slice(-5)).toEqual(["/opt/claude", "-n", name, "--remote-control", name]);
    expect(await newCommand(mk({ MESH_REMOTE_CONTROL: "off" })).run([])).toBe(0);
    expect((t.sub("new-session")[1] as string[]).slice(-3)).toEqual(["/opt/claude", "-n", name]);
  });
});
