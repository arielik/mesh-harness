// RL-45 test kit: the supervised aide on the RL-44 kit (`Ak`: a World hub and one machine `ann`).
// Written from docs/specs/RL-45.md only, blind to the implementation.
//
// The seam this kit assumes (RL-45 REQ-AS-11 names the deps; the spec does not name how the test
// gives them, so these names are the test's choice and the implementation may rename them here):
// - `deps.tmuxVersion()`: the text of `tmux -V`, or undefined when tmux fails (REQ-AS-2 check 4).
// - `deps.openAideWindow({cwd, argv, tuiArgv})` → `{pane, tmuxSocket}` (REQ-AS-2 step 2).
// - `deps.killAideWindow(pane, socket)`: the daemon calls it only for a window named `aide`; the
//   fake records the call.
// - `deps.aideEndGraceMs`: 0 here (End step 2 does not wait).
// - `deps.claudeBin`: an absolute path of a fake `claude` whose `--version` prints the version of the
//   kit; `deps.claudeVersion()` gives the same version (undefined: no claude). REQ-AS-2 check 5.
// - `deps.paneText(pane)`: the screen of a pane (RL-14 `checkLaunches`); undefined for a gone pane.
// - `deps.after` (`w.after`): every timer of the supervisor (the minute tick, the crash back-off, the
//   2-minute wait for the notes turn, the 10-minute expiry, the 250 ms delivery after a `Stop`) runs
//   on the World clock. `Clock.advance(ms)` runs what falls due.
// - The daemon's own `CLAUDE_CONFIG_DIR` is `process.env.CLAUDE_CONFIG_DIR` (tests set it with
//   `vi.stubEnv` before the daemon starts).
//
// The tmux part of REQ-AS-2 step 2 (session, key, windows) is tested on `aideTmuxDeps(runner)` of
// `src/up.ts` (the test's name for the builder of the three tmux deps), with a fake tmux runner.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, vi } from "vitest";
import type { CliEnv } from "../../src/cli/context.ts";
import { dispatch } from "../../src/cli/commands.ts";
import { meshCommands } from "../../src/cli/mesh-commands.ts";
import { resolvePaths } from "../../src/protocol/index.ts";
import { Ak, CLAUDE_V, HOUR, MIN } from "./aide-kit.ts";
import { sleep } from "./relay-kit.ts";
import type { Json, Person, World } from "./world.ts";

export { HOUR, MIN };

/** The socket path that the fake tmux reports for every pane it opens. */
export const SOCK = "/tmp/tmux-test-rl45/default";

/** Claude Code's folder trust dialog as it reads on screen (spike S-f). */
export const TRUST_SCREEN = "Accessing workspace:\n/srv/aide\n❯ No, exit\n  Yes, I trust this folder\nEnter to confirm";

/** `<hh:mm>` UTC of a time in ms. */
export const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);

/** A fake timer queue on the World clock. `advance` runs what falls due and lets each run settle. */
export class Clock {
  private q: { at: number; fn: () => void }[] = [];
  private w: World;
  constructor(w: World) {
    this.w = w;
  }
  after = (ms: number, fn: () => void): void => {
    this.q.push({ at: this.w.clock + Math.max(0, ms), fn });
  };
  async advance(ms: number): Promise<void> {
    const end = this.w.clock + ms;
    for (;;) {
      this.q.sort((a, b) => a.at - b.at);
      const next = this.q[0];
      if (!next || next.at > end) break;
      this.q.shift();
      this.w.clock = next.at;
      next.fn();
      await sleep(20);
    }
    this.w.clock = end;
    await sleep(20);
  }
}

export interface Win {
  cwd: string;
  argv: string[];
  tuiArgv: string[];
  pane: string;
  tmuxSocket: string;
}

export interface AsOptions {
  /** The `aide` key over `{enabled: true, idleStop: "off"}`; `null`: no key at all. */
  aide?: Record<string, unknown> | null;
  tmux?: boolean;
  claude?: string | undefined;
  /** Extra deps (over the fakes). */
  deps?: Record<string, unknown>;
}

/** One supervised launch as the test sees it: its window, uuid and ticket. */
export interface Sup {
  win: Win;
  uuid: string;
  ticket: string;
  pid: number;
  sid: string;
}

export class As {
  k!: Ak;
  clock!: Clock;
  windows: Win[] = [];
  kills: { pane: string; socket: string | undefined }[] = [];
  tmuxCalls = 0;
  tmuxOk = true;
  /** While set, `tmuxVersion` waits for it (AC-26: a start that waits in `tmux -V`). */
  tmuxGate: Promise<void> | undefined;
  screens = new Map<string, string>();
  gone = new Set<string>();
  claudeV: string | undefined = CLAUDE_V;
  claudeVersionCalls = 0;
  binDir!: string;
  private panes = 900;

  get w() {
    return this.k.w;
  }
  get p(): Person {
    return this.k.p;
  }

  static async start(o: AsOptions = {}): Promise<As> {
    const s = new As();
    s.binDir = mkdtempSync(join(tmpdir(), "mesh-rl45-bin-"));
    if (o.tmux === false) s.tmuxOk = false;
    if ("claude" in o) s.claudeV = o.claude;
    s.writeClaude();
    const aide = o.aide === null ? undefined : { enabled: true, idleStop: "off", ...(o.aide ?? {}) };
    s.k = await Ak.start({
      ...(aide !== undefined ? { aide } : {}),
      beforeDaemon: (w) => {
        s.clock = new Clock(w);
        w.after = s.clock.after;
      },
      deps: {
        tmuxVersion: async () => {
          s.tmuxCalls++;
          if (s.tmuxGate) await s.tmuxGate;
          return s.tmuxOk ? "tmux 3.4" : undefined;
        },
        openAideWindow: async (a: { cwd: string; argv: string[]; tuiArgv: string[] }) => {
          const w: Win = { cwd: a.cwd, argv: a.argv, tuiArgv: a.tuiArgv, pane: `%${++s.panes}`, tmuxSocket: SOCK };
          s.windows.push(w);
          return { pane: w.pane, tmuxSocket: w.tmuxSocket };
        },
        killAideWindow: async (pane: string, socket: string | undefined) => {
          s.kills.push({ pane, socket });
          s.gone.add(pane);
          return true;
        },
        aideEndGraceMs: 0,
        claudeBin: s.claudePath(),
        claudeVersion: async () => {
          s.claudeVersionCalls++;
          return s.claudeV;
        },
        paneText: async (pane: string) => (s.gone.has(pane) ? undefined : (s.screens.get(pane) ?? "❯ ")),
        ...(o.deps ?? {}),
      },
    });
    return s;
  }

  async stop(): Promise<void> {
    await this.k.stop();
    rmSync(this.binDir, { recursive: true, force: true });
  }

  /** The fake `claude`'s path: a missing file when there is no claude. */
  claudePath(): string {
    return join(this.binDir, this.claudeV === undefined ? "no-claude" : "claude");
  }

  private writeClaude(): void {
    const bin = join(this.binDir, "claude");
    writeFileSync(bin, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "$(cat ${JSON.stringify(join(this.binDir, "version"))}) (Claude Code)"; fi\nexit 0\n`);
    chmodSync(bin, 0o755);
    if (this.claudeV !== undefined) writeFileSync(join(this.binDir, "version"), this.claudeV);
  }

  /** Change the Claude the daemon finds (undefined: none). */
  setClaude(v: string | undefined): void {
    this.claudeV = v;
    this.writeClaude();
    (this.p.daemon.deps as Json).claudeBin = this.claudePath();
  }

  /** Change one dep of the running daemon. */
  dep(name: string, value: unknown): void {
    (this.p.daemon.deps as Json)[name] = value;
  }

  setAide(over: Record<string, unknown>): void {
    this.k.setAide({ ...((this.k.rawAide() as Record<string, unknown> | undefined) ?? {}), ...over });
  }

  local(method: "GET" | "POST", path: string, body?: unknown) {
    return this.k.local(method, path, body);
  }

  ask(text: string, source: "tui" | "cli" = "tui", pid?: number) {
    return this.local("POST", "/local/aide/ask", { text, source, ...(pid !== undefined ? { pid } : {}) });
  }

  /** An ask that the daemon takes (202); returns its reply. */
  async asked(text: string, source: "tui" | "cli" = "tui", pid?: number): Promise<Json> {
    const r = await this.ask(text, source, pid);
    expect(r.status, JSON.stringify(r.json)).toBe(202);
    return r.json;
  }

  status(): Promise<Json> {
    return this.k.aideStatus();
  }

  async turn(id: number): Promise<Json> {
    const r = await this.local("GET", `/local/aide/turns/${id}`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.turn;
  }

  async turns(q = ""): Promise<Json[]> {
    const r = await this.local("GET", `/local/aide/turns${q}`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.turns;
  }

  /** The launch uuid in a window's argv (`--session-id <uuid>`). */
  static uuidOf(w: Win): string {
    const i = w.argv.indexOf("--session-id");
    expect(i, `--session-id in ${JSON.stringify(w.argv)}`).toBeGreaterThan(0);
    return w.argv[i + 1] as string;
  }

  /** The ticket of the newest launch, from the aide's `mcp.json` (RL-44 REQ-AD-1). */
  ticketNow(): string {
    const mcp = JSON.parse(readFileSync(join(this.k.paths.aideDir, "mcp.json"), "utf8"));
    return mcp.mcpServers.mesh.env.MESH_AIDE as string;
  }

  /** Headers of a hook from the window `w`. */
  static from(w: Win): { tmuxPane: string; tmux: string } {
    return { tmuxPane: w.pane, tmux: `${w.tmuxSocket},4242,0` };
  }

  /** The newest window's `SessionStart` (the launch's uuid) from `pid`, then a fresh idle observation. */
  async bind(pid: number, extra: Json[] = []): Promise<Sup> {
    const win = this.windows.at(-1) as Win;
    expect(win, "a window was opened").toBeDefined();
    const uuid = As.uuidOf(win);
    const ticket = this.ticketNow();
    await this.w.hook(this.p, "SessionStart", pid, { session_id: uuid, cwd: win.cwd, source: "startup" }, As.from(win));
    await this.idle(pid, uuid, win, extra);
    const s = this.w.session(this.p, pid);
    expect(s, `a session for pid ${pid}`).toBeDefined();
    return { win, uuid, ticket, pid, sid: s.sid };
  }

  /** A fresh observation: the role session `pid` is idle (plus `extra` entries). */
  async idle(pid: number, uuid: string, win: Win, extra: Json[] = []): Promise<void> {
    this.lastObs = [{ kind: "interactive", pid, cwd: win.cwd, sessionId: uuid, status: "idle", name: "aide" }, ...extra];
    await this.k.observe(this.lastObs);
    await this.clock.advance(300);
    await this.p.daemon.deliverPending();
    await sleep(30);
  }
  lastObs: Json[] = [];

  /** A `Stop` of the role session; returns the hook's reply. */
  async stopHook(a: Sup, said: string, active = false): Promise<Json> {
    const r = await this.w.hook(this.p, "Stop", a.pid, { session_id: a.uuid, cwd: a.win.cwd, stop_hook_active: active, last_assistant_message: said }, As.from(a.win));
    await this.clock.advance(300);
    return r;
  }

  /** A `UserPromptSubmit` of the role session (a paste that reached it, or a prompt typed in the pane). */
  prompt(a: Sup, text: string) {
    return this.w.hook(this.p, "UserPromptSubmit", a.pid, { session_id: a.uuid, cwd: a.win.cwd, prompt: text }, As.from(a.win));
  }

  /** The role session ends (a `SessionEnd`: a crash when the daemon did not ask for it). */
  async end(a: Sup, reason = "prompt_input_exit"): Promise<void> {
    await this.w.hook(this.p, "SessionEnd", a.pid, { session_id: a.uuid, cwd: a.win.cwd, reason }, As.from(a.win));
    this.lastObs = this.lastObs.filter((e) => e.pid !== a.pid);
    await this.k.observe(this.lastObs);
    await sleep(30);
  }

  /** The pastes into a pane. */
  pastesTo(pane: string): string[] {
    return this.p.pastes.filter((x) => x.pane === pane).map((x) => x.text);
  }

  /** An ask, the window, the binding and the paste of that ask: a bound idle supervised aide with one answered turn. */
  async running(pid: number, text = "first question"): Promise<Sup & { turn: number }> {
    const r = await this.asked(text);
    const a = await this.bind(pid);
    expect(this.pastesTo(a.win.pane).some((t) => t.includes(text)), "the first ask is pasted").toBe(true);
    await this.prompt(a, text);
    await this.stopHook(a, "first answer");
    await this.idle(pid, a.uuid, a.win);
    return { ...a, turn: r.turn as number };
  }

  aideSessionDb(): string {
    return join(this.k.paths.aideDir, "aide-session.db");
  }

  hasAideSessionDb(): boolean {
    return existsSync(this.aideSessionDb());
  }
}

/** Rows of a table of a database file of the aide folder (node:sqlite, read only). */
export async function rows(file: string, sql: string, ...args: unknown[]): Promise<Json[]> {
  const { DatabaseSync } = (await import("node:sqlite")) as unknown as { DatabaseSync: new (p: string, o?: { readOnly?: boolean }) => { prepare(sql: string): { all(...a: unknown[]): Json[] }; close(): void } };
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(sql).all(...args);
  } finally {
    db.close();
  }
}

/** The `launch` rows of `aide.db`, oldest first. */
export function launchRows(s: As): Promise<Json[]> {
  return rows(join(s.k.paths.aideDir, "aide.db"), "SELECT * FROM launch ORDER BY created_at, rowid");
}

const SUBS = new Set(["has-session", "new-session", "new-window", "display-message", "kill-pane", "bind-key", "select-window", "attach-session", "switch-client", "select-pane", "load-buffer", "paste-buffer", "send-keys", "capture-pane"]);

/** A fake tmux runner: records each call; `has` says whether the session `mesh` exists; `names` gives window names by pane. */
export function fakeTmux(o: { has?: boolean; names?: Record<string, string>; version?: string | undefined } = {}) {
  const calls: string[][] = [];
  let pane = 0;
  const runner = async (cmd: string, args: readonly string[]) => {
    calls.push([cmd, ...args]);
    const a = [...args];
    const sub = a.find((x) => SUBS.has(x));
    const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
    if (a.includes("-V")) return o.version === undefined && "version" in o ? { code: 1, stdout: "", stderr: "no tmux" } : ok(`${o.version ?? "tmux 3.4"}\n`);
    if (sub === "has-session") return o.has ? ok() : { code: 1, stdout: "", stderr: "can't find session" };
    if (sub === "new-session" || sub === "new-window") return ok(`%${++pane}\n`);
    if (sub === "display-message") {
      const fmt = a.at(-1) ?? "";
      const t = a[a.indexOf("-t") + 1] ?? "";
      if (fmt.includes("socket_path")) return ok(`${SOCK}\n`);
      if (fmt.includes("window_name")) return o.names?.[t] !== undefined ? ok(`${o.names[t]}\n`) : { code: 1, stdout: "", stderr: "can't find pane" };
      if (fmt.includes("pane_id")) return ok(`${t}\n`);
      return ok();
    }
    return ok();
  };
  return { calls, runner };
}

// ---- the CLI ---------------------------------------------------------------------------------

export interface Run {
  code: number;
  out: string;
  err: string;
  requests: string[];
}

/** Run `body` with a CLI environment as on `p`'s machine (or a bare `root`); records the HTTP requests. */
export async function withCli(p: Person | undefined, o: { env?: Record<string, string>; cwd?: string; root?: string; runner?: unknown }, body: (c: CliEnv) => Promise<number>): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const root = p?.dir ?? (o.root as string);
  const env = { MESH_CONFIG_DIR: root, MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude"), ...o.env };
  const c = {
    io: { out: (t: string) => out.push(t.endsWith("\n") ? t.slice(0, -1) : t), err: (t: string) => err.push(t.endsWith("\n") ? t.slice(0, -1) : t) },
    paths: resolvePaths(env, root),
    env,
    cwd: o.cwd ?? root,
    self: ["mesh"],
    version: "0.0.0",
    ...(o.runner ? { runner: o.runner } : {}),
  } as unknown as CliEnv;
  const requests: string[] = [];
  const real = globalThis.fetch;
  const f = vi.spyOn(globalThis, "fetch").mockImplementation((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    requests.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
    return real(input, init);
  });
  const write = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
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
    write.mockRestore();
    f.mockRestore();
  }
  return { code, out: out.join("\n"), err: err.join("\n"), requests };
}

/** `mesh <args>` through `dispatch`. */
export const mesh = (p: Person | undefined, args: string[], o: Parameters<typeof withCli>[1] = {}) => withCli(p, o, (c) => dispatch(args, meshCommands(c), "0.0.0", (t) => c.io.out(t)));

/** A fresh folder (removed by the caller's `cleanup`). */
export function tmpDir(dirs: string[], prefix = "mesh-rl45-"): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}

export function mkdirs(...ds: string[]): void {
  for (const d of ds) mkdirSync(d, { recursive: true });
}
