// RL-57 WP-2 (plan docs/plans/2026-12-18-claude-restart-rc.md §3 D1–D3, §4.1, §4.4): the Claude Code
// version each session runs, the installed one, the daemon's session fields and status, mesh ls --json
// and mesh doctor.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RunResult, Runner } from "../src/claude/index.ts";
import { DaemonClient } from "../src/cli/client.ts";
import { meshCommands, type CliEnv } from "../src/cli/mesh-commands.ts";
import {
  InstalledClaudeCache,
  isOutdated,
  nodeVersionFs,
  remoteControlOf,
  runningVersion,
  versionFromExe,
  versionFromTranscriptTail,
  type VersionFs,
} from "../src/daemon/claude-versions.ts";
import { Daemon, defaultDeps, type DaemonDeps } from "../src/daemon/index.ts";
import { resolvePaths, type AgentEntry, type DaemonConfig, type InstalledClaude } from "../src/protocol/index.ts";
import { DaemonStore } from "../src/store/index.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "mesh-rl57-"));
  dirs.push(d);
  return d;
};
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });
const fail = (): RunResult => ({ code: 1, stdout: "", stderr: "nope" });

/** A fake /proc and transcript store. */
function fakeFs(links: Record<string, string>, files: Record<string, string> = {}): VersionFs & { tails: string[] } {
  const tails: string[] = [];
  return {
    tails,
    readlink: (p) => links[p],
    tail: (p, bytes) => {
      tails.push(p);
      const t = files[p];
      return t === undefined ? undefined : t.slice(-bytes);
    },
  };
}

const line = (o: Record<string, unknown>) => JSON.stringify(o);

describe("RL-57 D1: the running version", () => {
  it("test_RL57_V1_version_from_proc_exe", () => {
    expect(versionFromExe("/home/u/.local/share/claude/versions/2.1.340")).toBe("2.1.340");
    expect(versionFromExe("/home/u/.local/share/claude/versions/2.1.340 (deleted)")).toBe("2.1.340");
    expect(versionFromExe("/usr/bin/node")).toBeUndefined();
    expect(versionFromExe("/opt/claude/2.1")).toBeUndefined();
    const fs = fakeFs({ "/proc/77/exe": "/home/u/.local/share/claude/versions/2.1.347" }, { "/t.jsonl": line({ version: "2.1.300" }) });
    // The exe wins over the transcript, and the transcript is not read at all.
    expect(runningVersion(77, "/t.jsonl", fs)).toBe("2.1.347");
    expect(fs.tails).toEqual([]);
  });

  it("test_RL57_V1_node_fs_reads_a_real_link_and_tail", () => {
    const d = tmp();
    mkdirSync(join(d, "versions"));
    writeFileSync(join(d, "versions", "2.1.352"), "");
    symlinkSync(join(d, "versions", "2.1.352"), join(d, "exe"));
    const fs = nodeVersionFs();
    expect(versionFromExe(fs.readlink(join(d, "exe")) as string)).toBe("2.1.352");
    expect(fs.readlink(join(d, "missing"))).toBeUndefined();
    writeFileSync(join(d, "t.jsonl"), "abcdef");
    expect(fs.tail(join(d, "t.jsonl"), 3)).toBe("def");
    expect(fs.tail(join(d, "nope.jsonl"), 3)).toBeUndefined();
  });

  it("test_RL57_V2_transcript_fallback", () => {
    const text = [
      // The tail's first line is cut mid-object.
      '"version":"2.1.100","type":"user"}',
      line({ type: "user", version: "2.1.340" }),
      line({ type: "assistant", version: "2.1.341" }),
      line({ type: "summary" }),
      "",
    ].join("\n");
    expect(versionFromTranscriptTail(text)).toBe("2.1.341");
    expect(versionFromTranscriptTail('{"type":"summary"}\nnot json\n')).toBeUndefined();
    expect(versionFromTranscriptTail(line({ version: "garbage" }))).toBeUndefined();
    // No /proc (macOS), a gone pid, or an exe that is not a version folder: the transcript.
    const fs = fakeFs({ "/proc/9/exe": "/usr/local/bin/node" }, { "/t.jsonl": text });
    expect(runningVersion(undefined, "/t.jsonl", fs)).toBe("2.1.341");
    expect(runningVersion(8, "/t.jsonl", fs)).toBe("2.1.341");
    expect(runningVersion(9, "/t.jsonl", fs)).toBe("2.1.341");
    expect(runningVersion(9, undefined, fs)).toBeUndefined();
    expect(runningVersion(9, "/gone.jsonl", fs)).toBeUndefined();
  });

  it("test_RL57_V2_reads_only_the_last_64_KiB", () => {
    let asked = 0;
    const fs: VersionFs = {
      readlink: () => undefined,
      tail: (_p, bytes) => {
        asked = bytes;
        return line({ version: "2.1.340" });
      },
    };
    expect(runningVersion(1, "/t.jsonl", fs)).toBe("2.1.340");
    expect(asked).toBe(64 * 1024);
  });
});

describe("RL-57 D3: outdated", () => {
  it("test_RL57_V3_unknown_is_never_outdated", () => {
    expect(isOutdated("2.1.340", "2.1.352")).toBe(true);
    expect(isOutdated("2.1.352", "2.1.352")).toBe(false);
    expect(isOutdated("2.1.360", "2.1.352")).toBe(false);
    expect(isOutdated("2.1.99", "2.1.100")).toBe(true);
    expect(isOutdated(undefined, "2.1.352")).toBe(false);
    expect(isOutdated("2.1.340", undefined)).toBe(false);
    expect(isOutdated(undefined, undefined)).toBe(false);
  });
});

/** A runner for `<bin> --version` / `<bin> --help` that counts the calls. */
function claudeRunner(state: { version?: string | undefined; help?: string | null }) {
  const calls: string[] = [];
  const runner: Runner = async (cmd, args) => {
    calls.push(`${cmd} ${args.join(" ")}`);
    if (args[0] === "--version") return state.version === undefined ? fail() : ok(`${state.version} (Claude Code)\n`);
    if (args[0] === "--help") return state.help === null || state.help === undefined ? fail() : ok(state.help);
    return fail();
  };
  return { runner, calls };
}

const HELP_RC = "Usage: claude [options] [command] [prompt]\n\nOptions:\n  -n, --name <name>  Session name\n  --remote-control [name]  Start a Remote Control session\n  -h, --help\n";
const HELP_NO_RC = "Usage: claude [options] [command] [prompt]\n\nOptions:\n  -n, --name <name>  Session name\n  -h, --help\n";

describe("RL-57 D2: the installed Claude Code", () => {
  it("test_RL57_V4_installed_cache_refresh", async () => {
    let now = 1_000;
    const st: { version?: string | undefined; help?: string | null } = { version: "2.1.340", help: null };
    const { runner, calls } = claudeRunner(st);
    const c = new InstalledClaudeCache({ runner, bin: "/opt/claude", now: () => now });
    expect(c.current()).toBeUndefined();
    expect(c.due()).toBe(true);
    expect(await c.refresh()).toEqual({ version: "2.1.340", remoteControl: false, checkedAt: 1_000 });
    expect(calls).toEqual(["/opt/claude --version", "/opt/claude --help"]);
    expect(c.due()).toBe(false);
    // Every 10 minutes by default.
    now += 10 * 60_000 - 1;
    expect(c.due()).toBe(false);
    now += 1;
    expect(c.due()).toBe(true);
    expect(c.due(1_000)).toBe(false);
    // A session on a newer build than the cache asks for a read; an equal or older one does not.
    expect(c.noteRunning("2.1.352")).toBe(true);
    expect(c.noteRunning("2.1.340")).toBe(false);
    expect(c.noteRunning("2.1.300")).toBe(false);
    st.version = "2.1.352";
    expect((await c.refresh())?.version).toBe("2.1.352");
    expect(c.noteRunning("2.1.352")).toBe(false);
    // A failed read (claude mid-update) keeps the last value but counts for due.
    st.version = undefined;
    now += 5;
    expect(await c.refresh()).toBeUndefined();
    expect(c.current()?.version).toBe("2.1.352");
    expect(c.due()).toBe(false);
  });

  it("test_RL57_V4_concurrent_refreshes_share_one_read", async () => {
    const { runner, calls } = claudeRunner({ version: "2.1.352" });
    const c = new InstalledClaudeCache({ runner, bin: "claude", refreshMs: 50 });
    const [a, b] = await Promise.all([c.refresh(), c.refresh()]);
    expect(a).toBe(b);
    expect(calls.filter((x) => x.endsWith("--version"))).toHaveLength(1);
  });

  it("test_RL57_V4_no_claude_never_noted_newer", async () => {
    const { runner } = claudeRunner({});
    const c = new InstalledClaudeCache({ runner, bin: "claude" });
    expect(await c.refresh()).toBeUndefined();
    expect(c.current()).toBeUndefined();
    expect(c.noteRunning("9.9.9")).toBe(false);
  });

  it("test_RL57_RC4_detects_remote_control_in_help", async () => {
    const yes = new InstalledClaudeCache({ runner: claudeRunner({ version: "2.1.352", help: HELP_RC }).runner, bin: "claude", now: () => 5 });
    expect(await yes.refresh()).toEqual({ version: "2.1.352", remoteControl: true, checkedAt: 5 });
    const no = new InstalledClaudeCache({ runner: claudeRunner({ version: "2.1.300", help: HELP_NO_RC }).runner, bin: "claude" });
    expect((await no.refresh())?.remoteControl).toBe(false);
    // --help that fails: not supported (never guess on).
    const failed = new InstalledClaudeCache({ runner: claudeRunner({ version: "2.1.352", help: null }).runner, bin: "claude" });
    expect((await failed.refresh())?.remoteControl).toBe(false);
  });
});

// ---------- the daemon ----------

const SID = "f92c48b0-49ed-4650-b8f7-c87574da1f2f";
const SID2 = "0b8e6c1e-1111-4a3b-9c2d-222233334444";
const TRANSCRIPT = "/home/u/.claude/projects/-w/f92c48b0.jsonl";

/** A fake installed-Claude cache the test drives. */
function fakeInstalled(first: InstalledClaude | undefined) {
  const s = { value: first, next: first, refreshes: 0, due: false };
  const handle: NonNullable<DaemonDeps["installedClaude"]> = {
    current: () => s.value,
    due: () => s.due,
    refresh: async () => {
      s.refreshes++;
      s.value = s.next;
      return s.value;
    },
    noteRunning: (v) => s.value !== undefined && v.localeCompare(s.value.version, undefined, { numeric: true }) > 0,
  };
  return { s, handle };
}

async function daemonWith(o: { config?: DaemonConfig; fs: VersionFs; sessionsDir?: string; installed: NonNullable<DaemonDeps["installedClaude"]> | undefined; agents: () => AgentEntry[]; log?: string[] }) {
  const store = await DaemonStore.open(":memory:");
  const config = o.config ?? ({ port: 0, key: "k".repeat(32), notify: false, workspaceRoots: [], autopilot: "off", shareSessions: "steps", accept: ["self"], assignments: "deliver", remoteStop: false, teamOffers: false, updateCheck: false, tuiTmux: true, claudeRemoteControl: true } as DaemonConfig);
  const daemon = new Daemon({
    config,
    store,
    deps: defaultDeps({
      harness: () => undefined,
      claudeVersion: async () => undefined,
      scanRuns: () => [],
      listAgents: async () => o.agents(),
      paste: async () => true,
      wakeBackground: async () => ({ ok: true }),
      notify: async () => undefined,
      log: (l) => void o.log?.push(l),
      mtime: () => undefined,
      tail: () => undefined,
      versionFs: o.fs,
      ...(o.sessionsDir ? { claudeSessionsDir: o.sessionsDir } : {}),
      ...(o.installed ? { installedClaude: o.installed } : {}),
    }),
    intervals: { reconcileMs: 0, transcriptMs: 0, tickMs: 0, deliveryMs: 0 },
  });
  await daemon.start(config.port);
  cleanups.push(async () => {
    await daemon.stop();
    store.close();
  });
  return daemon;
}

const entry = (pid: number, sessionId: string, extra: Partial<AgentEntry> = {}): AgentEntry => ({ kind: "interactive", pid, cwd: "/w", sessionId, status: "idle", ...extra });
const bySid = (d: Daemon) => new Map(d.snapshot().sessions.map((s) => [s.claudeSessionIds.at(-1), s]));

describe("RL-57 §4.1: the daemon's version per session", () => {
  it("test_RL57_V1_reconcile_sets_version_and_outdated", async () => {
    const links: Record<string, string> = { "/proc/101/exe": "/v/versions/2.1.340", "/proc/102/exe": "/v/versions/2.1.352" };
    const fs = fakeFs(links);
    const inst = fakeInstalled({ version: "2.1.352", remoteControl: true, checkedAt: 1 });
    let agents = [entry(101, SID), entry(102, SID2)];
    const d = await daemonWith({ fs, installed: inst.handle, agents: () => agents });
    await d.reconcile();
    let s = bySid(d);
    expect(s.get(SID)).toMatchObject({ claudeVersion: "2.1.340", claudeOutdated: true });
    expect(s.get(SID2)?.claudeVersion).toBe("2.1.352");
    expect(s.get(SID2)).not.toHaveProperty("claudeOutdated");
    // Same pid: no new read of the exe.
    links["/proc/101/exe"] = "/v/versions/2.1.999";
    await d.reconcile();
    expect(bySid(d).get(SID)?.claudeVersion).toBe("2.1.340");
    // A new process (pid changed) is read again: now current, the outdated mark goes.
    links["/proc/103/exe"] = "/v/versions/2.1.352";
    agents = [entry(103, SID), entry(102, SID2)];
    await d.reconcile();
    s = bySid(d);
    expect(s.get(SID)?.claudeVersion).toBe("2.1.352");
    expect(s.get(SID)).not.toHaveProperty("claudeOutdated");
  });

  it("test_RL57_V2_daemon_uses_the_transcript_when_exe_is_unknown", async () => {
    const fs = fakeFs({}, { [TRANSCRIPT]: line({ type: "assistant", version: "2.1.345" }) + "\n" });
    const inst = fakeInstalled({ version: "2.1.352", remoteControl: false, checkedAt: 1 });
    const d = await daemonWith({ fs, installed: inst.handle, agents: () => [entry(201, SID)] });
    await d.reconcile();
    // The hook names the transcript; until then the daemon guesses from cwd and id.
    d.update(d.snapshot().sessions[0]?.sid as string, { transcriptPath: TRANSCRIPT });
    await d.reconcile();
    expect(bySid(d).get(SID)).toMatchObject({ claudeVersion: "2.1.345", claudeOutdated: true });
  });

  it("test_RL57_V2_transcript_version_is_read_again_after_a_restart (review r2 M2)", async () => {
    // No exe version (macOS, or an npm install whose exe is node): the version comes from the transcript.
    const files: Record<string, string> = { [TRANSCRIPT]: line({ type: "assistant", version: "2.1.340" }) + "\n" };
    const fs = fakeFs({}, files);
    const inst = fakeInstalled({ version: "2.1.352", remoteControl: true, checkedAt: 1 });
    let agents = [entry(401, SID)];
    const d = await daemonWith({ fs, installed: inst.handle, agents: () => agents });
    await d.reconcile();
    const sid = d.snapshot().sessions[0]?.sid as string;
    d.update(sid, { transcriptPath: TRANSCRIPT, transcriptMtime: 1 });
    await d.reconcile();
    expect(bySid(d).get(SID)).toMatchObject({ claudeVersion: "2.1.340", claudeOutdated: true });
    // The restart: a new pid; its first read sees only the old process's last line.
    agents = [entry(402, SID)];
    await d.reconcile();
    expect(bySid(d).get(SID)?.claudeVersion).toBe("2.1.340");
    // Nothing changed: no new read.
    const reads = fs.tails.length;
    await d.reconcile();
    expect(fs.tails.length).toBe(reads);
    // The new Claude writes a 2.1.352 line: read again, the outdated mark goes.
    files[TRANSCRIPT] += line({ type: "user", version: "2.1.352" }) + "\n";
    d.update(sid, { transcriptMtime: 2 });
    await d.reconcile();
    expect(bySid(d).get(SID)?.claudeVersion).toBe("2.1.352");
    expect(bySid(d).get(SID)).not.toHaveProperty("claudeOutdated");
  });

  it("test_RL57_V3_unknown_versions_are_never_outdated", async () => {
    // Neither exe nor transcript: no version, no mark.
    const inst = fakeInstalled({ version: "2.1.352", remoteControl: true, checkedAt: 1 });
    const d = await daemonWith({ fs: fakeFs({}), installed: inst.handle, agents: () => [entry(301, SID)] });
    await d.reconcile();
    const s = bySid(d).get(SID);
    expect(s).not.toHaveProperty("claudeVersion");
    expect(s).not.toHaveProperty("claudeOutdated");
    // An unknown installed version: a known running one is not outdated either.
    const none = fakeInstalled(undefined);
    const d2 = await daemonWith({ fs: fakeFs({ "/proc/302/exe": "/v/versions/2.1.100" }), installed: none.handle, agents: () => [entry(302, SID)] });
    await d2.reconcile();
    expect(bySid(d2).get(SID)?.claudeVersion).toBe("2.1.100");
    expect(bySid(d2).get(SID)).not.toHaveProperty("claudeOutdated");
    expect(d2.status()).not.toHaveProperty("claude");
  });

  it("test_RL57_V4_daemon_refreshes_when_due_and_when_a_session_runs_newer", async () => {
    const links: Record<string, string> = { "/proc/401/exe": "/v/versions/2.1.340" };
    const inst = fakeInstalled({ version: "2.1.352", remoteControl: true, checkedAt: 1 });
    const log: string[] = [];
    let agents = [entry(401, SID)];
    const d = await daemonWith({ fs: fakeFs(links), installed: inst.handle, agents: () => agents, log });
    await d.reconcile();
    expect(inst.s.refreshes).toBe(0);
    // Claude Code updated itself to 2.1.360 and a session already runs it: the cache is read again,
    // and the older session's mark follows the new install.
    inst.s.next = { version: "2.1.360", remoteControl: true, checkedAt: 2 };
    links["/proc/402/exe"] = "/v/versions/2.1.360";
    agents = [entry(401, SID), entry(402, SID2)];
    await d.reconcile();
    await d.refreshClaude();
    expect(inst.s.refreshes).toBeGreaterThanOrEqual(1);
    expect(d.status().claude).toEqual({ version: "2.1.360", remoteControl: true });
    expect(bySid(d).get(SID)).toMatchObject({ claudeVersion: "2.1.340", claudeOutdated: true });
    expect(bySid(d).get(SID2)).not.toHaveProperty("claudeOutdated");
    expect(log).toContain("claude 2.1.360 installed (remote control: yes)");
    // Due: read again on the next pass.
    const n = inst.s.refreshes;
    inst.s.due = true;
    await d.reconcile();
    await d.refreshClaude();
    expect(inst.s.refreshes).toBeGreaterThan(n);
  });

  it("test_RL57_V5_version_fields_stay_off_the_hub", async () => {
    const { syncedSessions } = await import("../src/daemon/hub-link.ts");
    const inst = fakeInstalled({ version: "2.1.352", remoteControl: true, checkedAt: 1 });
    const d = await daemonWith({ fs: fakeFs({ "/proc/501/exe": "/v/versions/2.1.340" }), installed: inst.handle, agents: () => [entry(501, SID)] });
    await d.reconcile();
    const s = d.snapshot().sessions[0];
    expect(s?.claudeOutdated).toBe(true);
    const synced = syncedSessions([{ ...(s as NonNullable<typeof s>), step: "G1.a" }], "all");
    expect(synced[0]).not.toHaveProperty("claudeVersion");
    expect(synced[0]).not.toHaveProperty("claudeOutdated");
  });
});

// ---------- the CLI: mesh ls --json, mesh doctor ----------

async function freePort(): Promise<number> {
  return new Promise<number>((done) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const p = (srv.address() as { port: number }).port;
      srv.close(() => done(p));
    });
  });
}

function cli(root: string, runner: Runner) {
  const out: string[] = [];
  const err: string[] = [];
  const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude") }, root);
  const c: CliEnv = { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, paths, env: {}, cwd: root, self: ["mesh"], version: "0.0.0", runner };
  const cmd = (name: string) => meshCommands(c).find((x) => x.name === name) as { run(a: string[]): Promise<number> };
  return { out, err, cmd, paths };
}

describe("RL-57 §4.1, §4.4: mesh ls --json and mesh doctor", () => {
  const runner: Runner = async (cmd, args) => (cmd === "claude" && args[0] === "--version" ? ok("2.1.352 (Claude Code)\n") : ok());

  async function setUp(installed: InstalledClaude | undefined) {
    const t = cli(tmp(), runner);
    expect(await t.cmd("setup").run(["--port", String(await freePort())])).toBe(0);
    const config = JSON.parse(readFileSync(t.paths.daemonConfig, "utf8")) as DaemonConfig;
    const inst = fakeInstalled(installed);
    const fs = fakeFs({ "/proc/601/exe": "/v/versions/2.1.340", "/proc/602/exe": "/v/versions/2.1.352" });
    const d = await daemonWith({ config, fs, installed: inst.handle, agents: () => [entry(601, SID), entry(602, SID2)] });
    await d.reconcile();
    t.out.length = 0;
    return t;
  }

  it("test_RL57_V5_ls_json_fields", async () => {
    const t = await setUp({ version: "2.1.352", remoteControl: true, checkedAt: 1 });
    expect(await t.cmd("ls").run(["--json"])).toBe(0);
    const data = JSON.parse(t.out.join("\n")) as { sessions: { claudeSessionIds: string[]; claudeVersion?: string; claudeOutdated?: boolean }[] };
    const s = new Map(data.sessions.map((x) => [x.claudeSessionIds.at(-1), x]));
    expect(s.get(SID)).toMatchObject({ claudeVersion: "2.1.340", claudeOutdated: true });
    expect(s.get(SID2)?.claudeVersion).toBe("2.1.352");
    expect(s.get(SID2)?.claudeOutdated).toBeUndefined();
  });

  it("test_RL57_doctor_lines", async () => {
    const t = await setUp({ version: "2.1.352", remoteControl: true, checkedAt: 1 });
    await t.cmd("doctor").run([]);
    const out = t.out.join("\n");
    expect(out).toContain("✓ claude 2.1.352 (remote control: yes)");
    expect(out).toContain("! 1 session runs an older Claude Code: mesh restart --outdated");
  });

  it("test_RL57_RC4_doctor_says_why_remote_control_is_off", async () => {
    const t = await setUp({ version: "2.1.352", remoteControl: false, checkedAt: 1 });
    await t.cmd("doctor").run([]);
    const out = t.out.join("\n");
    expect(out).toContain("✓ claude 2.1.352 (remote control: no)");
    expect(out).toContain("! claude 2.1.352 has no --remote-control option: mesh starts sessions without Remote Control; run: claude update");
  });

  it("test_RL57_doctor_without_a_daemon_reading", async () => {
    // The daemon has not read the installed Claude yet: the plain line, and no outdated line.
    const t = await setUp(undefined);
    await t.cmd("doctor").run([]);
    const out = t.out.join("\n");
    expect(out).toMatch(/✓ claude 2\.1\.352$/m);
    expect(out).not.toContain("older Claude Code");
  });
});

describe("RL-57 restart log route (plan §4.3)", () => {
  it("test_RL57_restart_log_route: POST /local/claude-restart logs restart <sid> <code>; anything else is a 400", async () => {
    const log: string[] = [];
    const config = { port: await freePort(), key: "k".repeat(32), notify: false, workspaceRoots: [], autopilot: "off", shareSessions: "steps", accept: ["self"], assignments: "deliver", remoteStop: false, teamOffers: false, updateCheck: false, tuiTmux: true, claudeRemoteControl: true } as DaemonConfig;
    await daemonWith({ config, fs: fakeFs({}), installed: undefined, agents: () => [], log });
    const client = new DaemonClient(config);
    await client.restartLog("s-aaaa1111", "ok");
    await client.restartLog("s-aaaa1111", "draft");
    expect(log.filter((l) => l.startsWith("restart "))).toEqual(["restart s-aaaa1111 ok", "restart s-aaaa1111 draft"]);
    await expect(client.restartLog("s-aaaa1111", "nonsense" as never)).rejects.toThrow();
    await expect(client.restartLog("s 1; rm", "ok")).rejects.toThrow();
    expect(log.filter((l) => l.startsWith("restart "))).toHaveLength(2);
  });
});

// ---------- Remote Control per session (the RC column) ----------

describe("Remote Control per session", () => {
  const DIR = "/home/u/.claude/sessions";
  const rec = (pid: number, extra: Record<string, unknown> = {}) => JSON.stringify({ pid, sessionId: "x", kind: "interactive", ...extra });

  it("test_RC_reads_bridgeSessionId_from_the_sessions_file", () => {
    const files: Record<string, string> = {
      [`${DIR}/11.json`]: rec(11, { bridgeSessionId: "session_01abc" }),
      [`${DIR}/12.json`]: rec(12),
      [`${DIR}/13.json`]: "{not json",
      [`${DIR}/14.json`]: rec(99, { bridgeSessionId: "session_01abc" }),
      [`${DIR}/15.json`]: rec(15, { bridgeSessionId: "" }),
    };
    const fs = { read: (p: string) => files[p] };
    expect(remoteControlOf(11, DIR, fs)).toBe(true);
    expect(remoteControlOf(12, DIR, fs)).toBe(false);
    expect(remoteControlOf(15, DIR, fs)).toBe(false);
    // Unknown, never off: a missing or broken file, a record of another pid, no pid, no folder.
    expect(remoteControlOf(13, DIR, fs)).toBeUndefined();
    expect(remoteControlOf(14, DIR, fs)).toBeUndefined();
    expect(remoteControlOf(16, DIR, fs)).toBeUndefined();
    expect(remoteControlOf(undefined, DIR, fs)).toBeUndefined();
    expect(remoteControlOf(11, undefined, fs)).toBeUndefined();
    expect(remoteControlOf(11, DIR, {})).toBeUndefined();
  });

  it("test_RC_daemon_follows_remote_control_on_and_off", async () => {
    const files: Record<string, string> = { [`${DIR}/501.json`]: rec(501, { bridgeSessionId: "session_01abc" }) };
    const fs = { ...fakeFs({ "/proc/501/exe": "/v/versions/2.1.352", "/proc/502/exe": "/v/versions/2.1.352" }), read: (p: string) => files[p] };
    const inst = fakeInstalled({ version: "2.1.352", remoteControl: true, checkedAt: 1 });
    const d = await daemonWith({ fs, sessionsDir: DIR, installed: inst.handle, agents: () => [entry(501, SID), entry(502, SID2)] });
    await d.reconcile();
    expect(bySid(d).get(SID)?.remoteControl).toBe(true);
    // No file for 502: unknown.
    expect(bySid(d).get(SID2)).not.toHaveProperty("remoteControl");
    // /remote-control → Disconnect: the field goes from the file, the session shows off.
    files[`${DIR}/501.json`] = rec(501);
    await d.reconcile();
    expect(bySid(d).get(SID)?.remoteControl).toBe(false);
    // And on again.
    files[`${DIR}/501.json`] = rec(501, { bridgeSessionId: "session_01def" });
    await d.reconcile();
    expect(bySid(d).get(SID)?.remoteControl).toBe(true);
  });

  it("test_RC_unknown_without_the_sessions_folder", async () => {
    const fs = { ...fakeFs({ "/proc/601/exe": "/v/versions/2.1.352" }), read: () => rec(601, { bridgeSessionId: "s" }) };
    const d = await daemonWith({ fs, installed: undefined, agents: () => [entry(601, SID)] });
    await d.reconcile();
    expect(bySid(d).get(SID)).not.toHaveProperty("remoteControl");
  });
});
