// RL-57 WP-3 (plan docs/plans/2026-12-18-claude-restart-rc.md §4.3, §4.4, §5 REQ-R-*): restart a
// session in place. tmux is a fake Runner and time a fake clock: no tmux server is touched here.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RunResult, Runner } from "../mux/exec.ts";
import { resolvePaths, RESTART_REFUSALS, type InstalledClaude, type LaunchRequest, type Session } from "../protocol/index.ts";
import type { CliEnv } from "./context.ts";
import { meshCommands } from "./mesh-commands.ts";
import {
  EXIT_WAIT_MS,
  parsePrompt,
  POLL_MS,
  refusalText,
  restartArgv,
  restartCommand,
  restartSession,
  resumeId,
  shellLine,
  flagValues,
  START_WAIT_MS,
  type RestartDeps,
} from "./restart.ts";

const fixture = (name: string) => readFileSync(join(import.meta.dirname, "fixtures", "rl57", name), "utf8");

const ID = "0f7c3e2a-5b1d-4c8e-9a6f-2d4b8e1c7a90";
const OLD_PID = 4100;
const NEW_PID = 4200;
const INSTALLED: InstalledClaude = { version: "2.1.352", remoteControl: true, checkedAt: 1 };

function session(o: Partial<Session> = {}): Session {
  return {
    sid: "s-aaaaaaaa1111",
    claudeSessionIds: [ID],
    pid: OLD_PID,
    cwd: "/home/dev/src/mesh-harness",
    kind: "interactive",
    name: "mesh-ai",
    pane: "%5",
    tmuxSocket: "/tmp/tmux-1/default",
    state: "idle",
    quiet: false,
    model: "claude-opus-5-5",
    permissionMode: "acceptEdits",
    startedAt: 0,
    lastEventAt: 0,
    turns: 3,
    humanPrompts: 2,
    seenByReconciler: true,
    transcriptPath: "/home/dev/.claude/projects/-home-dev-src-mesh-harness/" + ID + ".jsonl",
    claudeVersion: "2.1.340",
    claudeOutdated: true,
    ...o,
  };
}

const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });
const fail = (stderr = "no"): RunResult => ({ code: 1, stdout: "", stderr });

interface PaneSim {
  /** the pane's own process: OLD_PID for a Claude pane, a shell pid otherwise */
  panePid: number;
  /** pane_current_command after the exit */
  command: string;
  /** what capture-pane shows before /exit, and once the new Claude started (default idle-empty) */
  before: string;
  after?: string;
  /** polls of pidAlive(old) that still answer alive after /exit (Infinity: it never exits) */
  exitPolls?: number;
  /** the new Claude never reports a version */
  silent?: boolean;
  gone?: boolean;
  /** the pane is scrolled back (copy mode) */
  inMode?: boolean;
  /** this pane's old and new Claude pids (default OLD_PID, NEW_PID) */
  old?: number;
  fresh?: number;
}

/** A fake tmux server and processes for one or more panes; every tmux call is recorded. */
function world(panes: Record<string, PaneSim>) {
  const calls: string[][] = [];
  const st = new Map(Object.entries(panes).map(([p, sim]) => [p, { sim, exited: false, polls: 0, started: false, old: sim.old ?? OLD_PID, fresh: sim.fresh ?? NEW_PID }]));
  let t = 1_000;
  const runner: Runner = async (cmd, args) => {
    expect(cmd).toBe("tmux");
    calls.push([...args]);
    const a = args[0] === "-S" || args[0] === "-L" ? args.slice(2) : [...args];
    const pane = a[a.indexOf("-t") + 1] ?? "";
    const p = st.get(pane);
    if (!p || p.sim.gone) return fail("can't find pane");
    switch (a[0]) {
      case "display-message": {
        const fmt = a.at(-1);
        if (fmt === "#{pane_id}") return ok(pane + "\n");
        if (fmt === "#{pane_pid}") return ok(String(p.sim.panePid === OLD_PID ? (p.started ? p.fresh : p.old) : p.sim.panePid) + "\n");
        if (fmt === "#{pane_current_command}") return ok(p.sim.command + "\n");
        if (fmt === "#{pane_in_mode}") return ok(p.sim.inMode ? "1\n" : "0\n");
        return fail("format");
      }
      case "capture-pane":
        return ok(p.started ? (p.sim.after ?? fixture("idle-empty.txt")) : p.sim.before);
      case "send-keys":
        if (a.at(-1) === "/exit") p.exited = true;
        else if (a.includes("-l") && p.exited) p.started = true;
        return ok();
      case "respawn-pane":
        p.started = true;
        return ok();
      default:
        return ok();
    }
  };
  const byPid = (pid: number) => [...st.values()].find((p) => p.old === pid || p.fresh === pid);
  const pidAlive = (pid: number) => {
    const p = byPid(pid);
    if (!p) return false;
    if (pid === p.fresh) return p.started;
    if (!p.exited) return true;
    return p.polls++ < (p.sim.exitPolls ?? 2);
  };
  const exeVersion = (pid: number) => {
    const p = byPid(pid);
    if (!p) return undefined;
    if (pid === p.old) return "2.1.340";
    return p.sim.silent ? undefined : "2.1.352";
  };
  // No /proc command line by default (tests set argvOf; the real /proc must not be read here).
  const seams = { pidAlive, exeVersion, argvOf: (_pid: number): readonly string[] | undefined => undefined, now: () => t, sleep: async (ms: number) => void (t += ms) };
  const keys = () => calls.filter((c) => c.includes("send-keys") || c.includes("respawn-pane") || c.includes("set-option"));
  return { calls, runner, seams, keys, st, clock: () => t };
}

/** A fake daemon client: the given sessions; a started pane's record shows its new pid. */
function fakeDaemon(sessions: Session[], w: ReturnType<typeof world>, o: { aide?: string[]; launchFails?: boolean } = {}) {
  const launches: LaunchRequest[] = [];
  const daemon: RestartDeps["daemon"] = {
    sessions: async () => ({
      sessions: sessions.map((s) => {
        const p = s.pane ? w.st.get(s.pane) : undefined;
        return p?.started ? { ...s, pid: p.fresh, claudeVersion: undefined } : s;
      }),
      messages: [],
      ...(o.aide ? { aide: o.aide } : {}),
    }),
    launch: async (l) => {
      if (o.launchFails) throw new Error("daemon down");
      launches.push(l);
      return { session: null };
    },
  };
  return { daemon, launches };
}

/** The caller's environment (passEnv picks PATH and the MESH dirs). */
const ENV = { PATH: "/opt/node24/bin:/usr/bin", MESH_CONFIG_DIR: "/home/dev/.config/mesh-b", MESH_STATE_DIR: "/home/dev/.local/state/mesh-b", HOME: "/home/dev" };

const SHELL: PaneSim = { panePid: 300, command: "bash", before: fixture("idle-empty.txt") };
const CLAUDE: PaneSim = { panePid: OLD_PID, command: "claude", before: fixture("idle-empty.txt") };

function deps(w: ReturnType<typeof world>, d: RestartDeps["daemon"], o: Partial<RestartDeps> = {}): RestartDeps {
  return { tmux: { runner: w.runner }, daemon: d, installed: INSTALLED, remoteControl: true, claudeBin: "claude", ...w.seams, ...o };
}

async function restartOne(s: Session, sim: PaneSim, o: Partial<RestartDeps> = {}, daemon: { aide?: string[]; launchFails?: boolean } = {}) {
  const w = world({ [s.pane ?? "%5"]: sim });
  const d = fakeDaemon([s], w, daemon);
  const r = await restartSession(s, deps(w, d.daemon, o));
  return { r, w, launches: d.launches };
}

describe("RL-57 restart log (plan §4.3: the daemon logs restart <sid> <code>)", () => {
  it("test_RL57_restart_log: every outcome and refusal is reported to the daemon; a failing report changes nothing", async () => {
    for (const [s, sim, code] of [
      [session(), SHELL, "ok"],
      [session({ state: "working" }), SHELL, "busy"],
      [session(), { ...SHELL, command: "vim" }, "not-shell"],
    ] as [Session, PaneSim, string][]) {
      const w = world({ [s.pane ?? "%5"]: sim });
      const d = fakeDaemon([s], w);
      const logged: [string, string][] = [];
      const r = await restartSession(s, deps(w, { ...d.daemon, restartLog: async (sid, c) => void logged.push([sid, c]) }));
      expect(r.code).toBe(code);
      expect(logged).toEqual([[s.sid, code]]);
    }
    const w = world({ "%5": SHELL });
    const d = fakeDaemon([session()], w);
    const r = await restartSession(session(), deps(w, { ...d.daemon, restartLog: async () => Promise.reject(new Error("404")) }));
    expect(r.code).toBe("ok");
  });
});

describe("RL-57 restart preconditions (REQ-R-1..R-9, R-18)", () => {
  it("test_RL57_R1_busy: working, needs-you, stalled, a running shell or a suspended session are refused, nothing typed", async () => {
    for (const o of [{ state: "working" as const }, { state: "needs_you" as const }, { state: "stalled" as const }, { shells: 1 }, { suspended: true }]) {
      const { r, w } = await restartOne(session(o), SHELL);
      expect(r.code).toBe("busy");
      expect(w.keys()).toEqual([]);
    }
    expect((await restartOne(session({ state: "working" }), SHELL)).r.text).toBe("mesh-ai is working; restart it when it is idle");
  });

  it("test_RL57_R2_no_pane: no pane, a gone pane, or no live process", async () => {
    expect((await restartOne(session({ pane: undefined }), SHELL)).r.code).toBe("no-pane");
    const gone = await restartOne(session(), { ...SHELL, gone: true });
    expect(gone.r.code).toBe("no-pane");
    expect(gone.w.keys()).toEqual([]);
    expect((await restartOne(session({ pid: undefined }), SHELL)).r.code).toBe("no-pane");
  });

  it("test_RL57_R3_no_id: no transcript and no Claude session id", async () => {
    const { r, w } = await restartOne(session({ transcriptPath: undefined, claudeSessionIds: [] }), SHELL);
    expect(r).toMatchObject({ code: "no-id", text: "mesh-ai has no Claude session id mesh could resume" });
    expect(w.calls).toEqual([]);
  });

  it("test_RL57_R4_R18_aide: the aide (role or the daemon's aide list) is refused with the mesh aide restart hint", async () => {
    const byRole = await restartOne(session({ role: "aide" }), CLAUDE);
    expect(byRole.r).toMatchObject({ code: "aide", text: "mesh-ai is the aide; restart it with: mesh aide restart" });
    expect(byRole.w.calls).toEqual([]);
    expect((await restartOne(session(), CLAUDE, {}, { aide: ["s-aaaaaaaa1111"] })).r.code).toBe("aide");
  });

  it("test_RL57_R5_headless: a headless run (print) or a background session is refused", async () => {
    expect((await restartOne(session({ kind: "print" }), SHELL)).r.code).toBe("headless");
    expect((await restartOne(session({ kind: "background", pane: undefined, bgId: "b1" }), SHELL)).r.code).toBe("headless");
  });

  it("test_RL57_R6_opencode: an OpenCode session is refused", async () => {
    expect((await restartOne(session({ agent: "opencode" }), SHELL)).r).toMatchObject({ code: "opencode", text: "mesh-ai runs OpenCode, not Claude Code" });
  });

  it("test_RL57_R7_draft: text in the prompt (one or more lines) is refused and nothing is typed", async () => {
    for (const fx of ["draft.txt", "draft-multiline.txt"]) {
      const { r, w } = await restartOne(session(), { ...SHELL, before: fixture(fx) });
      expect(r).toMatchObject({ code: "draft", text: "mesh-ai has text in its prompt; send or clear it first" });
      expect(r.text).not.toContain("well maybe");
      expect(w.keys()).toEqual([]);
    }
  });

  it("test_RL57_R8_dialog: a menu, the resume question or an unreadable screen is refused and nothing is typed", async () => {
    for (const before of [fixture("dialog.txt"), fixture("resume-question.txt"), "$ \n"]) {
      const { r, w } = await restartOne(session(), { ...SHELL, before });
      expect(r.code).toBe("dialog");
      expect(w.keys()).toEqual([]);
    }
  });

  it("test_RL57_R9_current: a session on the installed version is refused unless forced; unknown versions are not", async () => {
    const cur = await restartOne(session({ claudeVersion: "2.1.352", claudeOutdated: false }), SHELL);
    expect(cur.r).toMatchObject({ code: "current", text: "mesh-ai already runs the installed Claude Code (2.1.352)" });
    expect(cur.w.calls).toEqual([]);
    expect((await restartOne(session({ claudeVersion: "2.1.352" }), SHELL, { force: true })).r.code).toBe("ok");
    expect((await restartOne(session({ claudeVersion: undefined }), SHELL)).r.code).toBe("ok");
    expect((await restartOne(session(), SHELL, { installed: undefined })).r.code).toBe("ok");
  });

  it("test_RL57_refusal_codes: every refusal has a one-line text that starts with the name", () => {
    for (const code of RESTART_REFUSALS) {
      const t = refusalText(code, session());
      expect(t.startsWith("mesh-ai ")).toBe(true);
      expect(t).not.toContain("\n");
    }
    expect(refusalText("busy", session({ state: "needs_you" }))).toBe("mesh-ai is waiting for you; restart it when it is idle");
  });

  it("test_RL57_fresh_read: the daemon's current record decides, not the caller's copy", async () => {
    const w = world({ "%5": SHELL });
    const d = fakeDaemon([session({ state: "working" })], w);
    expect((await restartSession(session(), deps(w, d.daemon))).code).toBe("busy");
    const gone = fakeDaemon([], w);
    expect((await restartSession(session(), deps(w, gone.daemon))).text).toBe("mesh-ai is ended; restart it when it is idle");
    expect(w.keys()).toEqual([]);
  });
});

describe("RL-57 prompt parser on pane captures (REQ-R-10, REQ-R-15)", () => {
  it("test_RL57_R10_parsePrompt: empty, draft, multi-line draft, menu, working", () => {
    expect(parsePrompt(fixture("idle-empty.txt"))).toEqual({ kind: "empty" });
    expect(parsePrompt(fixture("draft.txt"))).toEqual({ kind: "draft", text: "well maybe its just me but the list looks off when the window is narrow" });
    expect(parsePrompt(fixture("draft-multiline.txt"))).toEqual({ kind: "draft", text: "two things:\n1. the CLAUDE column\n2. the notice line" });
    expect(parsePrompt(fixture("dialog.txt"))).toEqual({ kind: "dialog" });
    // A running turn (spinner with "esc to interrupt" above an empty box) is busy, whatever the record says (review r2 N2).
    expect(parsePrompt(fixture("working.txt"))).toEqual({ kind: "busy" });
    // An idle answer that quotes the spinner's words is not a running turn (review r3 N2).
    expect(parsePrompt(fixture("idle-quotes-spinner.txt"))).toEqual({ kind: "empty" });
    // The todo hint form of the spinner line is still busy.
    const rule = "─".repeat(40);
    expect(parsePrompt(["✻ Running tests… (3m 2s · ↓ 4.1k tokens · esc to interrupt · ctrl+t to hide todos)", "  ⎿  ☐ fix the flaky one", "", rule, "❯ ", rule].join("\n"))).toEqual({ kind: "busy" });
    // Vim editor mode in NORMAL: the box reads empty but keys would be vim commands (review r3 N1).
    expect(parsePrompt(fixture("vim-normal.txt"))).toEqual({ kind: "vim-normal" });
    expect(parsePrompt(fixture("idle-empty.txt").replace("⏵⏵ accept edits on", "-- INSERT -- ⏵⏵ accept edits on"))).toEqual({ kind: "empty" });
    expect(parsePrompt("")).toEqual({ kind: "unknown" });
    expect(parsePrompt("user@host:~$ \n")).toEqual({ kind: "unknown" });
  });

  it("test_RL57_R10_parsePrompt_suggestion: Claude's dim suggested prompt is empty, undimmed text is a draft (real captures, capture-pane -e)", () => {
    expect(parsePrompt(fixture("suggestion-dim.txt"))).toEqual({ kind: "empty" });
    expect(parsePrompt(fixture("draft-escaped.txt"))).toEqual({ kind: "draft", text: 'in the past i wasnt facing this "[Pasted text #1 +9 lines]" how can i properly fix this ?' });
    // Dim then normal text on one line: the normal part is typed text.
    const e = String.fromCharCode(27);
    const rule = "─".repeat(40);
    expect(parsePrompt([rule, `❯ ${e}[2mhint${e}[22m typed`, rule].join("\n"))).toEqual({ kind: "draft", text: "hint typed" });
  });

  it("test_RL57_R10_parsePrompt_last_box: only the last box counts; a menu under it wins", () => {
    const rule = "─".repeat(40);
    const box = (t: string) => [rule, "❯ " + t, rule].join("\n");
    expect(parsePrompt([box("old draft"), "⏺ done", box("")].join("\n"))).toEqual({ kind: "empty" });
    expect(parsePrompt([box(""), " ❯ 1. Yes", "   2. No", " Enter to confirm · Esc to cancel"].join("\n"))).toEqual({ kind: "dialog" });
    // a non-breaking space after ❯ and trailing blanks are no text
    expect(parsePrompt([rule, "❯\xa0  ", rule].join("\n"))).toEqual({ kind: "empty" });
    // a menu drawn inside rules
    expect(parsePrompt([rule, "❯ 1. Yes", "  2. No", rule].join("\n"))).toEqual({ kind: "dialog" });
  });

  it("test_RL57_R15_resume_question: the resume-from-summary menu is recognised, with or without an old box above", () => {
    expect(parsePrompt(fixture("resume-question.txt"))).toEqual({ kind: "resume-question" });
    expect(parsePrompt(fixture("idle-empty.txt") + fixture("resume-question.txt"))).toEqual({ kind: "resume-question" });
  });
});

describe("RL-57 argv and quoting (REQ-R-11)", () => {
  it("test_RL57_R11_resumeId: the transcript basename first, else the last Claude session id", () => {
    expect(resumeId(session())).toBe(ID);
    expect(resumeId({ transcriptPath: "/x/abc-1.jsonl", claudeSessionIds: ["old", "new"] })).toBe("abc-1");
    expect(resumeId({ transcriptPath: undefined, claudeSessionIds: ["old", "new"] })).toBe("new");
    expect(resumeId({ transcriptPath: undefined, claudeSessionIds: [] })).toBeUndefined();
    expect(resumeId({ transcriptPath: undefined, claudeSessionIds: ["; rm -rf ~"] })).toBeUndefined();
  });

  it("test_RL57_R11_restartArgv: model and mode from the record only when known, rc after them", () => {
    expect(restartArgv(session(), { bin: "claude", id: ID, name: "mesh-ai", rc: ["--remote-control", "mesh-ai"] })).toEqual([
      "claude",
      "--resume",
      ID,
      "--name",
      "mesh-ai",
      "--model",
      "claude-opus-5-5",
      "--permission-mode",
      "acceptEdits",
      "--remote-control",
      "mesh-ai",
    ]);
    expect(restartArgv(session({ model: undefined, permissionMode: undefined }), { bin: "/opt/claude", id: ID, name: "x", rc: [] })).toEqual(["/opt/claude", "--resume", ID, "--name", "x"]);
  });

  it("test_RL57_R11_shellLine: names with spaces and quotes are single-quoted; plain words stay bare", () => {
    expect(shellLine(["claude", "--resume", ID, "--name", "it's my \"best\" one", "--model", "claude-opus-5-5[1m]"])).toBe(
      "claude --resume " + ID + " --name 'it'\\''s my \"best\" one' --model 'claude-opus-5-5[1m]'",
    );
    expect(shellLine(["a b", "$(touch x)", "", "\x60x\x60", "a;b"])).toBe("'a b' '$(touch x)' '' '\x60x\x60' 'a;b'");
    expect(shellLine(["/home/u/.local/bin/claude", "--name", "mesh-ai"])).toBe("/home/u/.local/bin/claude --name mesh-ai");
    // zsh expands a bare =word to a command path, and ~ to a home folder (review r3 N3).
    expect(shellLine(["--name", "=x", "~y", "a=b"])).toBe("--name '=x' '~y' a=b");
  });

  it("test_RL57_R11_rc_name: Remote Control only when wanted and the installed Claude has it; the name is the session's", async () => {
    const typed = async (o: Partial<RestartDeps>, s = session()) => {
      const { w } = await restartOne(s, SHELL, o);
      return w.calls.find((c) => c.includes("-l") && !c.includes("/exit"))?.at(-1);
    };
    expect(await typed({})).toBe("claude --resume " + ID + " --name mesh-ai --model claude-opus-5-5 --permission-mode acceptEdits --remote-control mesh-ai");
    expect(await typed({ remoteControl: false })).not.toContain("--remote-control");
    expect(await typed({ installed: { ...INSTALLED, remoteControl: false } })).not.toContain("--remote-control");
    expect(await typed({ claudeBin: "/opt/my claude" })).toMatch(/^'\/opt\/my claude' --resume /);
    expect(await typed({}, session({ name: "my session" }))).toContain("--name 'my session' --model claude-opus-5-5 --permission-mode acceptEdits --remote-control 'my session'");
  });
});

describe("RL-57 restart flows (REQ-R-12..R-15)", () => {
  const S = ["-S", "/tmp/tmux-1/default"];

  it("test_RL57_R12_shell_pane: /exit, wait for the pid, check the shell, type the resume line, register, report", async () => {
    const { r, w, launches } = await restartOne(session(), SHELL);
    expect(r).toEqual({ code: "ok", sid: "s-aaaaaaaa1111", name: "mesh-ai", text: "mesh-ai restarted on Claude 2.1.352 (was 2.1.340)", from: "2.1.340", to: "2.1.352" });
    const steps = w.calls.filter((c) => !c.includes("capture-pane") && !c.includes("#{pane_id}"));
    expect(steps).toEqual([
      [...S, "display-message", "-p", "-t", "%5", "#{pane_in_mode}"],
      [...S, "display-message", "-p", "-t", "%5", "#{pane_pid}"],
      [...S, "send-keys", "-t", "%5", "-l", "--", "/exit"],
      [...S, "send-keys", "-t", "%5", "Enter"],
      [...S, "display-message", "-p", "-t", "%5", "#{pane_current_command}"],
      [...S, "send-keys", "-t", "%5", "-l", "--", "claude --resume " + ID + " --name mesh-ai --model claude-opus-5-5 --permission-mode acceptEdits --remote-control mesh-ai"],
      [...S, "send-keys", "-t", "%5", "Enter"],
    ]);
    // the prompt was read before anything was typed
    expect(w.calls.findIndex((c) => c.includes("capture-pane"))).toBeLessThan(w.calls.findIndex((c) => c.includes("send-keys")));
    // the exit was waited for (2 polls still alive) before the shell check
    expect(w.clock()).toBeGreaterThanOrEqual(1_000 + 2 * POLL_MS);
    expect(launches).toEqual([{ pane: "%5", cwd: "/home/dev/src/mesh-harness", name: "mesh-ai", tmuxSocket: "/tmp/tmux-1/default" }]);
  });

  it("test_RL57_R12_not_shell: after the exit the pane runs something else: nothing typed", async () => {
    const { r, w } = await restartOne(session(), { ...SHELL, command: "vim" });
    expect(r.code).toBe("not-shell");
    expect(r.text).toContain("runs vim, not a shell");
    expect(w.calls.filter((c) => c.includes("-l")).map((c) => c.at(-1))).toEqual(["/exit"]);
  });

  it("test_RL57_R13_claude_pane: remain-on-exit on, /exit, respawn-pane with argv as separate args, remain-on-exit unset", async () => {
    const { r, w } = await restartOne(session({ name: "my session" }), CLAUDE, { env: ENV });
    expect(r).toMatchObject({ code: "ok", from: "2.1.340", to: "2.1.352", name: "my session" });
    expect(w.keys()).toEqual([
      [...S, "set-option", "-p", "-t", "%5", "remain-on-exit", "on"],
      [...S, "send-keys", "-t", "%5", "-l", "--", "/exit"],
      [...S, "send-keys", "-t", "%5", "Enter"],
      [
        ...S,
        "respawn-pane",
        "-t",
        "%5",
        "-e",
        "PATH=/opt/node24/bin:/usr/bin",
        "-e",
        "MESH_CONFIG_DIR=/home/dev/.config/mesh-b",
        "-e",
        "MESH_STATE_DIR=/home/dev/.local/state/mesh-b",
        "--",
        "claude",
        "--resume",
        ID,
        "--name",
        "my session",
        "--model",
        "claude-opus-5-5",
        "--permission-mode",
        "acceptEdits",
        "--remote-control",
        "my session",
      ],
      [...S, "set-option", "-p", "-u", "-t", "%5", "remain-on-exit"],
    ]);
    expect(w.calls.some((c) => c.includes("#{pane_current_command}"))).toBe(false);
  });

  it("test_RL57_R13_env_and_step: a mesh run window gets PATH, the MESH dirs, MESH_STEP and MESH_AUTOPILOT back, and launch gets the step; no secret passes (review r1 M1)", async () => {
    const { w, launches } = await restartOne(session({ step: "G7.api", autopilot: "chain" }), CLAUDE, { env: { ...ENV, MESH_TOKEN: "secret", MESH_STEP: "other" }, stateDir: tmpDir() });
    const respawn = w.keys().find((c) => c.includes("respawn-pane")) as string[];
    const words = respawn.slice(0, respawn.indexOf("--"));
    const e = words.flatMap((x, i) => (words[i - 1] === "-e" ? [x] : []));
    expect(e).toEqual(["PATH=/opt/node24/bin:/usr/bin", "MESH_CONFIG_DIR=/home/dev/.config/mesh-b", "MESH_STATE_DIR=/home/dev/.local/state/mesh-b", "MESH_STEP=G7.api", "MESH_AUTOPILOT=chain"]);
    expect(respawn.join(" ")).not.toContain("secret");
    expect(launches[0]).toMatchObject({ pane: "%5", step: "G7.api", name: "mesh-ai" });
  });

  it("test_RL57_R13_step_flags: a step session keeps its --settings deny rules and a design step its --add-dir folders, in both pane kinds (review r2 M1)", async () => {
    const state = tmpDir();
    const file = join(state, "step-settings", "G7.design.json");
    mkdirSync(join(state, "step-settings"), { recursive: true });
    writeFileSync(file, "{}\n");
    const old = ["claude", "You hold the design step", "-n", "mesh-ai", "--settings", file, "--remote-control", "mesh-ai", "--add-dir", "/w/api", "--add-dir", "/w/my web"];
    const tail = ["--settings", file, "--add-dir", "/w/api", "--add-dir", "/w/my web"];
    const s = session({ step: "G7.design" });
    const claude = await restartOne(s, CLAUDE, { stateDir: state, argvOf: (pid) => (pid === OLD_PID ? old : undefined) });
    expect(claude.r.code).toBe("ok");
    const respawn = claude.w.keys().find((c) => c.includes("respawn-pane")) as string[];
    expect(respawn.slice(-tail.length)).toEqual(tail);
    expect(respawn).not.toContain("You hold the design step");
    const shell = await restartOne(s, SHELL, { stateDir: state, argvOf: () => old });
    expect(shell.w.calls.find((c) => c.includes("-l") && c.at(-1) !== "/exit")?.at(-1)).toMatch(/ --settings \S+G7\.design\.json --add-dir \/w\/api --add-dir '\/w\/my web'$/);
    // A plain step: the settings file is enough, no command line needed.
    const plainFile = join(state, "step-settings", "G7.api.json");
    writeFileSync(plainFile, "{}\n");
    const plain = await restartOne(session({ step: "G7.api" }), CLAUDE, { stateDir: state });
    expect((plain.w.keys().find((c) => c.includes("respawn-pane")) as string[]).slice(-2)).toEqual(["--settings", plainFile]);
    // No step: nothing is read or added.
    const none = await restartOne(session(), CLAUDE, { stateDir: state, argvOf: () => old });
    expect((none.w.keys().find((c) => c.includes("respawn-pane")) as string[]).join(" ")).not.toMatch(/--settings|--add-dir/);
  });

  it("test_RL57_R13_step_flags_unknown: a design step without a readable command line, or a step with neither, is refused, nothing typed (review r2 M1)", async () => {
    const state = tmpDir();
    const design = await restartOne(session({ step: "G7.design" }), CLAUDE, { stateDir: state });
    expect(design.r.code).toBe("step-flags");
    expect(design.r.text).toBe("mesh-ai is a mesh step session and mesh cannot read the flags it started with (its --settings deny rules or --add-dir folders); restart it by hand");
    expect(design.w.keys()).toEqual([]);
    const blind = await restartOne(session({ step: "G7.api" }), SHELL);
    expect(blind.r.code).toBe("step-flags");
    expect(blind.w.keys()).toEqual([]);
  });

  it("test_RL57_flagValues: --flag v, --flag=v, several values", () => {
    expect(flagValues(["c", "--add-dir", "/a", "/b", "--x", "--add-dir=/c"], "--add-dir", true)).toEqual(["/a", "/b", "/c"]);
    expect(flagValues(["c", "--settings", "/f", "/g"], "--settings")).toEqual(["/f"]);
    expect(flagValues(["c", "--settings"], "--settings")).toEqual([]);
  });

  it("test_RL57_copy_mode: a pane scrolled back is refused before anything is typed (review r2 N1)", async () => {
    const { r, w } = await restartOne(session(), { ...CLAUDE, inMode: true });
    expect(r).toMatchObject({ code: "copy-mode", text: "mesh-ai is scrolled back (copy mode); press q in its pane first" });
    expect(w.keys()).toEqual([]);
  });

  it("test_RL57_vim_normal: a prompt in vim NORMAL mode is refused before anything is typed (review r3 N1)", async () => {
    const { r, w } = await restartOne(session(), { ...CLAUDE, before: fixture("vim-normal.txt") });
    expect(r).toMatchObject({ code: "vim-normal", text: "mesh-ai has its prompt in vim NORMAL mode; press i in its pane first" });
    expect(w.keys()).toEqual([]);
  });

  it("test_RL57_working_screen: an idle record with a running turn on screen is refused as busy (review r2 N2)", async () => {
    const { r, w } = await restartOne(session(), { ...CLAUDE, before: fixture("working.txt") });
    expect(r).toMatchObject({ code: "busy", text: "mesh-ai is working; restart it when it is idle" });
    expect(w.keys()).toEqual([]);
  });

  it("test_RL57_stale_recorded_version: with no exe version, a record still at the old version is not the new one (review r2 M2)", async () => {
    const s = session();
    const w = world({ "%5": { ...CLAUDE, silent: true } });
    const d = fakeDaemon([s], w);
    const stale: RestartDeps["daemon"] = {
      ...d.daemon,
      sessions: async () => {
        const data = await d.daemon.sessions();
        return { ...data, sessions: data.sessions.map((x) => ({ ...x, claudeVersion: "2.1.340" })) };
      },
    };
    const r = await restartSession(s, deps(w, stale));
    expect(r.code).toBe("started");
    expect(r.text).not.toContain("restarted on Claude 2.1.340");
    // A recorded version that moved on is taken.
    const w2 = world({ "%5": { ...CLAUDE, silent: true } });
    const d2 = fakeDaemon([s], w2);
    const moved: RestartDeps["daemon"] = {
      ...d2.daemon,
      sessions: async () => {
        const data = await d2.daemon.sessions();
        return { ...data, sessions: data.sessions.map((x) => (x.pid === NEW_PID ? { ...x, claudeVersion: "2.1.352" } : x)) };
      },
    };
    expect(await restartSession(s, deps(w2, moved))).toMatchObject({ code: "ok", to: "2.1.352" });
  });

  it("test_RL57_R13_subfolder_cwd: the last hook's cwd is a subfolder: respawn-pane has no -c, so tmux starts Claude in the pane's start folder where --resume finds the id (review r1 M2)", async () => {
    const { r, w } = await restartOne(session({ cwd: "/home/dev/src/mesh-harness/src/cli" }), CLAUDE, { env: ENV });
    expect(r.code).toBe("ok");
    const respawn = w.keys().find((c) => c.includes("respawn-pane")) as string[];
    expect(respawn).not.toContain("-c");
    expect(respawn.join(" ")).not.toContain("/src/cli");
  });

  it("test_RL57_unnamed_keeps_no_name: a session without a mesh name is not renamed: no --name, a bare --remote-control, no name in launch (review r1 N5)", async () => {
    for (const sim of [SHELL, CLAUDE]) {
      const { r, w, launches } = await restartOne(session({ name: undefined }), sim);
      expect(r.code).toBe("ok");
      const typed = w.keys().find((c) => c.includes("respawn-pane") || (c.includes("-l") && c.at(-1) !== "/exit")) as string[];
      expect(typed.join(" ")).not.toContain("--name");
      expect(typed.join(" ")).toMatch(/--remote-control$/);
      expect(launches[0]?.name).toBeUndefined();
    }
  });

  it("test_RL57_R14_exit_timeout: the old Claude does not exit within 30 s: nothing else is typed", async () => {
    for (const sim of [SHELL, CLAUDE]) {
      const { r, w } = await restartOne(session(), { ...sim, exitPolls: Number.POSITIVE_INFINITY });
      expect(r).toMatchObject({ code: "exit-timeout", text: "mesh-ai did not exit within 30 s; nothing else was typed" });
      expect(w.clock() - 1_000).toBeGreaterThanOrEqual(EXIT_WAIT_MS);
      expect(w.clock() - 1_000).toBeLessThan(EXIT_WAIT_MS + 2 * POLL_MS);
      const typed = w.calls.filter((c) => c.includes("send-keys") || c.includes("respawn-pane"));
      expect(typed.map((c) => c.at(-1))).toEqual(["/exit", "Enter"]);
      // a Claude pane gets its remain-on-exit back
      if (sim === CLAUDE) expect(w.keys().at(-1)).toEqual([...S, "set-option", "-p", "-u", "-t", "%5", "remain-on-exit"]);
    }
  });

  it("test_RL57_R15_resume_question_outcome: the new Claude waits at the resume question: reported, not answered", async () => {
    for (const sim of [SHELL, CLAUDE]) {
      const { r, w } = await restartOne(session(), { ...sim, after: fixture("resume-question.txt") });
      expect(r).toMatchObject({ code: "resume-question", text: "mesh-ai waits at Claude's resume question; answer it in its pane" });
      expect(w.calls.filter((c) => c.includes("send-keys")).length).toBe(sim === SHELL ? 4 : 2);
    }
  });

  it("test_RL57_started: no version seen within 20 s: started", async () => {
    const { r, w } = await restartOne(session(), { ...SHELL, silent: true });
    expect(r).toMatchObject({ code: "started", text: "mesh-ai restarted; its new Claude has not reported a version yet" });
    expect(r.to).toBeUndefined();
    expect(w.clock() - 1_000).toBeGreaterThanOrEqual(START_WAIT_MS);
  });

  it("test_RL57_failures: respawn failing is failed; a launch failing is noted, not failed", async () => {
    const w = world({ "%5": CLAUDE });
    const base = w.runner;
    const runner: Runner = async (cmd, args, o) => (args.includes("respawn-pane") ? fail("pane busy") : base(cmd, args, o));
    const d = fakeDaemon([session()], w);
    const r = await restartSession(session(), deps(w, d.daemon, { tmux: { runner } }));
    expect(r.code).toBe("failed");
    expect(r.text).toContain("pane busy");
    expect(w.keys().at(-1)).toEqual([...S, "set-option", "-p", "-u", "-t", "%5", "remain-on-exit"]);
    const l = await restartOne(session(), SHELL, {}, { launchFails: true });
    expect(l.r.code).toBe("ok");
    expect(l.r.text).toContain("the daemon did not register it: daemon down");
  });
});

// ---------- mesh restart (REQ-R-17) ----------

const dirs: string[] = [];
const servers: Server[] = [];
/** A temp folder, removed after the test. */
function tmpDir(): string {
  const d = mkdtempSync(join(tmpdir(), "mesh-restart-"));
  dirs.push(d);
  return d;
}
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise((r) => s.close(r));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function cliWorld(sessions: Session[], sims: Record<string, PaneSim>, o: { readLine?: CliEnv["readLine"] } = {}) {
  const w = world(sims);
  const d = fakeDaemon(sessions, w, { aide: [] });
  const order: string[] = [];
  const srv = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      void (async () => {
        let reply: unknown = {};
        if (req.url === "/local/sessions") reply = await d.daemon.sessions();
        else if (req.url === "/local/status") reply = { hub: "none", outbox: 0, host: "h", claude: { version: "2.1.352", remoteControl: true } };
        else if (req.url === "/local/launch") {
          const l = JSON.parse(body) as LaunchRequest;
          order.push("launch " + l.pane);
          reply = await d.daemon.launch(l);
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(reply));
      })();
    });
  });
  servers.push(srv);
  const port = await new Promise<number>((done) => srv.listen(0, "127.0.0.1", () => done((srv.address() as { port: number }).port)));
  const root = mkdtempSync(join(tmpdir(), "mesh-restart-"));
  dirs.push(root);
  const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "state") }, root);
  mkdirSync(paths.configDir, { recursive: true });
  writeFileSync(paths.daemonConfig, JSON.stringify({ port, key: "k".repeat(32) }));
  const out: string[] = [];
  const err: string[] = [];
  const runner: Runner = async (cmd, args, opts) => {
    if (args.includes("/exit")) order.push("exit " + (args[args.indexOf("-t") + 1] ?? ""));
    return w.runner(cmd, args, opts);
  };
  const c: CliEnv = { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, paths, env: {}, cwd: root, self: ["mesh"], version: "0.1.77", runner, ...(o.readLine ? { readLine: o.readLine } : {}) };
  const cmd = restartCommand(c, w.seams);
  return { out, err, cmd, w, order, c };
}

describe("mesh restart (REQ-R-17)", () => {
  it("test_RL57_R17_registered: restart is one of meshCommands()", async () => {
    const t = await cliWorld([], {});
    expect(meshCommands(t.c).some((x) => x.name === "restart")).toBe(true);
  });

  it("test_RL57_R17_outdated_sequential: --outdated --yes restarts the idle outdated sessions one after another; others are skipped; exit 0", async () => {
    const sessions = [
      session({ sid: "s-1", name: "one", pane: "%1" }),
      session({ sid: "s-2", name: "two", pane: "%2", pid: 5100, transcriptPath: "/x/1f7c3e2a-5b1d-4c8e-9a6f-2d4b8e1c7a91.jsonl" }),
      session({ sid: "s-3", name: "busy", pane: "%3", state: "working" }),
      session({ sid: "s-4", name: "fresh", pane: "%4", claudeVersion: "2.1.352", claudeOutdated: false }),
      session({ sid: "s-5", name: "aide", pane: "%6", role: "aide" }),
    ];
    const t = await cliWorld(sessions, { "%1": SHELL, "%2": { ...SHELL, old: 5100, fresh: 5200 } });
    expect(await t.cmd.run(["--outdated", "--yes", "--no-remote-control"])).toBe(0);
    expect(t.out).toEqual([
      "busy: skipped: busy is working; restart it when it is idle",
      "aide: skipped: aide is the aide; restart it with: mesh aide restart",
      "one: one restarted on Claude 2.1.352 (was 2.1.340)",
      "two: two restarted on Claude 2.1.352 (was 2.1.340)",
    ]);
    // one after another: the second /exit comes after the first restart is registered
    expect(t.order).toEqual(["exit %1", "launch %1", "exit %2", "launch %2"]);
    expect(t.err).toEqual([]);
  });

  it("test_RL57_R17_exit_codes: one failure makes exit 1; nothing outdated is exit 0; usage is exit 2", async () => {
    const bad = await cliWorld([session({ sid: "s-1", name: "one", pane: "%1" })], { "%1": { ...SHELL, exitPolls: Number.POSITIVE_INFINITY } });
    expect(await bad.cmd.run(["--outdated", "--yes", "--no-remote-control"])).toBe(1);
    expect(bad.err).toEqual(["one: one did not exit within 30 s; nothing else was typed"]);
    const none = await cliWorld([session({ claudeOutdated: false, claudeVersion: "2.1.352" })], {});
    expect(await none.cmd.run(["--outdated", "--yes"])).toBe(0);
    expect(none.out).toEqual(["No session runs an older Claude Code than 2.1.352."]);
    expect(await none.cmd.run([])).toBe(2);
    expect(await none.cmd.run(["a", "--outdated"])).toBe(2);
    expect(await none.cmd.run(["a", "--bogus"])).toBe(2);
    expect(none.err.at(-1)).toContain("unknown option --bogus");
  });

  it("test_RL57_R17_one_session: by name or pane; a refusal is exit 1 without asking; current says --force", async () => {
    const asked: string[] = [];
    const t = await cliWorld([session(), session({ sid: "s-4", name: "fresh", pane: "%4", claudeVersion: "2.1.352", claudeOutdated: false })], { "%5": SHELL, "%4": SHELL }, { readLine: async (p) => (asked.push(p), "y") });
    expect(await t.cmd.run(["fresh"])).toBe(1);
    expect(t.err).toEqual(["fresh: fresh already runs the installed Claude Code (2.1.352); --force restarts it anyway"]);
    expect(asked).toEqual([]);
    expect(await t.cmd.run(["nope", "--yes"])).toBe(1);
    expect(t.err.at(-1)).toBe('no live session matches "nope"');
    expect(await t.cmd.run(["%5", "--yes", "--no-remote-control"])).toBe(0);
    expect(t.out).toEqual(["mesh-ai: mesh-ai restarted on Claude 2.1.352 (was 2.1.340)"]);
    expect(t.w.calls.find((c) => c.includes("-l") && !c.includes("/exit"))?.at(-1)).not.toContain("--remote-control");
  });

  it("test_RL57_R17_confirm: it asks; n cancels (exit 1, nothing typed); y restarts", async () => {
    const asked: string[] = [];
    let answer = "n";
    const t = await cliWorld([session()], { "%5": SHELL }, { readLine: async (p) => (asked.push(p), answer) });
    expect(await t.cmd.run(["mesh-ai", "--no-remote-control"])).toBe(1);
    expect(asked).toEqual(["restart mesh-ai on Claude 2.1.352? [y/N] "]);
    expect(t.out).toEqual(["Not restarted."]);
    expect(t.w.keys()).toEqual([]);
    answer = "y";
    expect(await t.cmd.run(["mesh-ai", "--no-remote-control"])).toBe(0);
  });

  it("test_RL57_R17_remote_control_default: without --no-remote-control the resume line has --remote-control <name>", async () => {
    // remoteControlWanted is WP-5's (src/claude/remote-control.ts).
    const t = await cliWorld([session()], { "%5": SHELL });
    expect(await t.cmd.run(["mesh-ai", "--yes"])).toBe(0);
    expect(t.w.calls.find((c) => c.includes("-l") && !c.includes("/exit"))?.at(-1)).toContain("--remote-control mesh-ai");
  });
});
