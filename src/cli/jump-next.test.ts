// RL-59 WP5: mesh jump --next and the prefix + J key.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Runner } from "../mux/index.ts";
import type { Session } from "../protocol/index.ts";
import type { CliEnv } from "./context.ts";
import { jumpNext, NOTHING_WAITS, quickAttention } from "./jump-next.ts";
import type { Attention } from "../protocol/index.ts";
import { meshCommands } from "./mesh-commands.ts";
import { bindNextKey, isOurNextKey, NEXT_KEY, nextKeyCommand } from "./tui-tmux.ts";

function s(sid: string, o: Partial<Session> = {}): Session {
  return { sid, name: sid, claudeSessionIds: [], cwd: "/w", kind: "interactive", state: "idle", quiet: false, startedAt: 0, lastEventAt: 0, turns: 0, humanPrompts: 0, seenByReconciler: true, ...o };
}

/** A fake tmux runner; `keys` is what list-keys answers (undefined: "unknown key", exit 1). */
function fakeTmux(o: { keys?: string; listFails?: boolean; switchFails?: boolean } = {}) {
  const calls: string[][] = [];
  const runner: Runner = async (cmd, args) => {
    expect(cmd).toBe("tmux");
    calls.push([...args]);
    const sub = args.find((a) => !a.startsWith("-") && !a.includes("/"));
    if (sub === "list-keys") {
      if (o.listFails) return { code: 1, stdout: "", stderr: "no server running on /tmp/x\n" };
      return o.keys === undefined ? { code: 1, stdout: "", stderr: "unknown key: J\n" } : { code: 0, stdout: o.keys + "\n", stderr: "" };
    }
    if (sub === "switch-client" && o.switchFails) return { code: 1, stdout: "", stderr: "can't find pane: %9\n" };
    return { code: 0, stdout: "", stderr: "" };
  };
  return { calls, runner, subs: () => calls.map((a) => a.find((x) => !x.startsWith("-") && !x.includes("/"))) };
}

function cli(t: ReturnType<typeof fakeTmux>, env: Record<string, string> = { TMUX: "/tmp/tmux-1/default,1,0" }) {
  const out: string[] = [];
  const err: string[] = [];
  const c = { io: { out: (x: string) => out.push(x), err: (x: string) => err.push(x) }, paths: {} as never, env, cwd: "/", self: ["/n", "/s"], version: "0", runner: t.runner } as CliEnv;
  return { c, out, err };
}

const SESSIONS = [
  s("one", { state: "needs_you", needs: "permission", pane: "%1", stateSince: 100 }),
  s("two", { state: "needs_you", needs: "question", pane: "%2", stateSince: 200 }),
  s("busy", { state: "working", pane: "%3" }),
  s("done", { state: "idle", pane: "%4", lastStopAt: 50 }),
];
const deps = (l: readonly Session[] = SESSIONS) => ({ sessions: async () => l });

describe("mesh jump --next (RL-59 WP5)", () => {
  it("test_RL59_WP5_next_first: from a pane that does not wait, it goes to the oldest needs-you session", async () => {
    const t = fakeTmux();
    const w = cli(t);
    expect(await jumpNext(w.c, ["--next", "--from", "%3"], deps())).toBe(0);
    expect(t.calls[0]).toEqual(["-S", "/tmp/tmux-1/default", "switch-client", "-t", "%1"]);
    expect(w.out).toHaveLength(1);
    expect(w.out[0]).toMatch(/^one: .+ · 1 more wait$/);
  });

  it("test_RL59_WP5_next_cycles: from the pane of a waiting session it goes past it, and wraps", async () => {
    const t = fakeTmux();
    await jumpNext(cli(t).c, ["--next", "--from", "%1"], deps());
    await jumpNext(cli(t).c, ["--next", "--from", "%2"], deps());
    expect(t.calls.filter((a) => a.includes("switch-client")).map((a) => a.at(-1))).toEqual(["%2", "%1"]);
  });

  it("test_RL59_WP5_next_tmux_pane_env: without --from it uses TMUX_PANE", async () => {
    const t = fakeTmux();
    await jumpNext(cli(t, { TMUX: "/tmp/tmux-1/default,1,0", TMUX_PANE: "%1" }).c, ["--next"], deps());
    expect(t.calls[0]?.at(-1)).toBe("%2");
  });

  it("test_RL59_WP5_next_empty: nothing waits: a short line, exit 0, no switch", async () => {
    const t = fakeTmux();
    const w = cli(t);
    expect(await jumpNext(w.c, ["--next"], deps([s("busy", { state: "working", pane: "%3" }), s("done", { lastStopAt: 5, pane: "%4" })]))).toBe(0);
    expect(w.out).toEqual([NOTHING_WAITS]);
    expect(t.calls).toEqual([]);
  });

  it("test_RL59_WP5_next_only_here: the only waiting session is the one you are in: says so, no switch", async () => {
    const t = fakeTmux();
    const w = cli(t);
    expect(await jumpNext(w.c, ["--next", "--from", "%1"], deps(SESSIONS.slice(0, 1)))).toBe(0);
    expect(w.out[0]).toMatch(/^only this session waits on you \(one: /);
    expect(t.calls).toEqual([]);
  });

  it("test_RL59_WP5_next_other_server: a session on another tmux server is skipped", async () => {
    const t = fakeTmux();
    await jumpNext(cli(t).c, ["--next"], deps([s("far", { state: "needs_you", pane: "%1", tmuxSocket: "/tmp/other", stateSince: 1 }), SESSIONS[1] as Session]));
    expect(t.calls[0]?.at(-1)).toBe("%2");
  });

  it("test_RL59_WP5_next_key_client: with --client it switches that client and shows lines in its status line, exit 0 on failure too", async () => {
    const t = fakeTmux();
    const w = cli(t);
    expect(await jumpNext(w.c, ["--next", "--from", "%3", "--client", "/dev/pts/7"], deps())).toBe(0);
    expect(t.calls[0]).toEqual(["-S", "/tmp/tmux-1/default", "switch-client", "-c", "/dev/pts/7", "-t", "%1"]);
    expect(t.calls.at(-1)?.slice(2, 5)).toEqual(["display-message", "-c", "/dev/pts/7"]);
    expect(t.calls.at(-1)?.[5]).toMatch(/^mesh: one: .* · 1 more wait$/);
    expect(w.out).toEqual([]);
    const f = fakeTmux({ switchFails: true });
    const w2 = cli(f);
    expect(await jumpNext(w2.c, ["--next", "--client", "/dev/pts/7"], deps())).toBe(0);
    expect(f.calls.at(-1)?.[5]).toMatch(/^mesh: could not switch to %1/);
  });

  it("test_RL59_WP5_next_daemon_down: an unreadable session list is an error line, exit 1", async () => {
    const t = fakeTmux();
    const w = cli(t);
    expect(await jumpNext(w.c, ["--next"], { sessions: async () => Promise.reject(new Error("connect ECONNREFUSED")) })).toBe(1);
    expect(w.err).toEqual(["could not read the sessions: connect ECONNREFUSED"]);
  });

  it("test_RL59_WP5_jump_command_routes: mesh jump --next goes to jumpNext; mesh jump with no target prints the usage", async () => {
    const t = fakeTmux();
    const w = cli(t);
    const jump = meshCommands(w.c).find((x) => x.name === "jump") as { run(a: string[]): Promise<number> };
    expect(await jump.run([])).toBe(2);
    expect(w.err[0]).toContain("mesh jump --next");
  });
});

describe("mesh jump --next with the seen file (RL-59 T2)", () => {
  const withSeen = (seen?: Record<string, number>) => {
    const dir = mkdtempSync(join(tmpdir(), "mesh-jn-"));
    if (seen) writeFileSync(join(dir, "tui-seen.json"), JSON.stringify(seen));
    return { dir, done: () => rmSync(dir, { recursive: true, force: true }), read: () => JSON.parse(readFileSync(join(dir, "tui-seen.json"), "utf8")) as Record<string, number> };
  };

  it("test_RL59_T2_jump_next_with_seen: an unread session comes after the needs-you ones; landing marks it seen", async () => {
    const f = withSeen({ done: 10 });
    try {
      const t = fakeTmux();
      const list = [s("one", { state: "needs_you", pane: "%1", stateSince: 1 }), s("done", { pane: "%4", lastStopAt: 50 })];
      const w = cli(t);
      expect(await jumpNext(w.c, ["--next", "--from", "%1"], { ...deps(list), stateDir: f.dir, now: () => 777 })).toBe(0);
      expect(t.calls[0]?.at(-1)).toBe("%4");
      expect(w.out[0]).toMatch(/^done: finished · 1 more wait$/);
      expect(f.read()).toEqual({ done: 777 });
      // Seen now: only the needs-you session waits.
      const t2 = fakeTmux();
      await jumpNext(cli(t2).c, ["--next", "--from", "%4"], { ...deps([list[0] as Session, s("done", { pane: "%4", lastStopAt: 50 })]), stateDir: f.dir });
      expect(t2.calls[0]?.at(-1)).toBe("%1");
    } finally {
      f.done();
    }
  });

  it("test_RL59_T2_jump_next_no_seen_file: without a file (no TUI ran) the unread tier is left out", async () => {
    const f = withSeen();
    try {
      const t = fakeTmux();
      const w = cli(t);
      expect(await jumpNext(w.c, ["--next"], { ...deps([s("done", { pane: "%4", lastStopAt: 50 })]), stateDir: f.dir })).toBe(0);
      expect(w.out).toEqual([NOTHING_WAITS]);
      expect(t.calls).toEqual([]);
    } finally {
      f.done();
    }
  });
});

describe("prefix + J (RL-59 WP5)", () => {
  it("test_RL59_WP5_key_free: a free key is bound to run-shell -b with the absolute mesh, the pane and the client", async () => {
    const t = fakeTmux();
    expect(await bindNextKey(["/opt/node", "/opt/mesh/main.mjs"], {}, { runner: t.runner })).toBe("bound");
    expect(t.calls[0]).toEqual(["list-keys", "-T", "prefix", NEXT_KEY]);
    expect(t.calls[1]).toEqual(["bind-key", "-T", "prefix", "J", "run-shell", "-b", "mesh_key=jump-next '/opt/node' '/opt/mesh/main.mjs' jump --next --from '#{pane_id}' --client '#{client_name}'"]);
  });

  it("test_RL59_WP5_key_taken: a user's binding is never overridden", async () => {
    const t = fakeTmux({ keys: "bind-key -T prefix J select-pane -D" });
    expect(await bindNextKey(["/n", "/s"], {}, { runner: t.runner })).toBe("kept");
    expect(t.subs()).toEqual(["list-keys"]);
  });

  it("test_RL59_WP5_key_ours: a binding mesh made earlier is refreshed", async () => {
    const t = fakeTmux({ keys: "bind-key -T prefix J run-shell -b \"mesh_key=jump-next '/old/node' '/old/s' jump --next --from '#{pane_id}'\"" });
    expect(await bindNextKey(["/n", "/s"], {}, { runner: t.runner })).toBe("bound");
    expect(t.subs()).toEqual(["list-keys", "bind-key"]);
  });

  it("test_RL59_WP5_key_unknown_state: list-keys failing for another reason binds nothing", async () => {
    const t = fakeTmux({ listFails: true });
    expect(await bindNextKey(["/n", "/s"], {}, { runner: t.runner })).toBe("failed");
    expect(t.subs()).toEqual(["list-keys"]);
  });

  it("test_RL59_WP5_key_env: MESH_NEXT_KEY picks another key, off binds nothing", async () => {
    const t = fakeTmux();
    expect(await bindNextKey(["/n", "/s"], { MESH_NEXT_KEY: "off" }, { runner: t.runner })).toBe("off");
    expect(t.calls).toEqual([]);
    expect(await bindNextKey(["/n", "/s"], { MESH_NEXT_KEY: "N" }, { runner: t.runner })).toBe("bound");
    expect(t.calls[1]?.[3]).toBe("N");
  });

  it("test_RL59_WP5_key_quoting: quotes and # in the mesh path survive the shell and tmux formats", () => {
    expect(nextKeyCommand(["/a b/it's#1"])[2]).toBe("mesh_key=jump-next '/a b/it'\\''s##1' jump --next --from '#{pane_id}' --client '#{client_name}'");
  });
});

describe("RL-59 F1 review fixes (jump --next)", () => {
  it("test_RL59_F1_S2_status_line_text_is_literal: # is doubled and control characters go", async () => {
    const t = fakeTmux();
    const w = cli(t);
    const evil = s("x#{host}", { state: "needs_you", needs: "question", pane: "%1", stateSince: 1, lastMessage: "pick #{session_name} #[fg=red] #(touch /tmp/no)\x1b[31m red\x07" });
    expect(await jumpNext(w.c, ["--next", "--from", "%3", "--client", "/dev/pts/7"], deps([evil, s("busy", { state: "working", pane: "%3" })]))).toBe(0);
    const text = t.calls.at(-1)?.[5] ?? "";
    expect(t.calls.at(-1)?.[2]).toBe("display-message");
    expect(text).toContain("x##{host}");
    expect(text).toContain("##{session_name} ##[fg=red] ##(touch /tmp/no)");
    expect([...text].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)).toBe(false);
    expect(text).not.toMatch(/(^|[^#])#[{[(]/);
  });

  it("test_RL59_F1_S3_background_from_the_key_or_no_tty: says the attach command, no attach, not marked seen", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mesh-jn-bg-"));
    try {
      writeFileSync(join(dir, "tui-seen.json"), JSON.stringify({}));
      const bg = s("bg", { kind: "background", bgId: "bg-42", state: "needs_you", needs: "permission", stateSince: 1 });
      const t = fakeTmux();
      const w = cli(t);
      expect(await jumpNext(w.c, ["--next", "--client", "/dev/pts/7"], { ...deps([bg]), stateDir: dir, isTTY: true })).toBe(0);
      expect(t.subs()).toEqual(["display-message"]);
      expect(t.calls[0]?.[5]).toMatch(/runs in the background; attach with: claude attach bg-42$/);
      // No terminal and no --client: the line goes to stdout, exit 0.
      const t2 = fakeTmux();
      const w2 = cli(t2);
      expect(await jumpNext(w2.c, ["--next"], { ...deps([bg]), stateDir: dir, isTTY: false })).toBe(0);
      expect(w2.out).toEqual(["bg: permission runs in the background; attach with: claude attach bg-42"]);
      expect(t2.calls).toEqual([]);
      expect(JSON.parse(readFileSync(join(dir, "tui-seen.json"), "utf8"))).toEqual({});
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("test_RL61_late_attach_failure_is_not_seen: claude attach exits 1 after 3 s, the session stays unread; exit 0 marks it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mesh-jn-late-"));
    try {
      writeFileSync(join(dir, "tui-seen.json"), JSON.stringify({}));
      const bg = s("bg", { kind: "background", bgId: "bg-42", state: "needs_you", needs: "permission", stateSince: 1 });
      const attachEnding = (code: number) => {
        let clock = 1_000;
        return {
          now: () => clock,
          spawn: () => ({
            on(ev: string, f: (...a: never[]) => void) {
              if (ev === "close") setTimeout(() => {
                clock += 3_000;
                (f as (c: number | null, sig: null) => void)(code, null);
              }, 0);
              return this;
            },
          }),
        };
      };
      const w = cli(fakeTmux());
      await jumpNext(w.c, ["--next"], { ...deps([bg]), stateDir: dir, isTTY: true, attach: attachEnding(1) });
      expect(JSON.parse(readFileSync(join(dir, "tui-seen.json"), "utf8"))).toEqual({});
      const w2 = cli(fakeTmux());
      await jumpNext(w2.c, ["--next"], { ...deps([bg]), stateDir: dir, isTTY: true, attach: attachEnding(0) });
      expect(Object.keys(JSON.parse(readFileSync(join(dir, "tui-seen.json"), "utf8")) as object)).toContain("bg");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("test_RL59_F1_N6_jump_next_skips_unread_before_the_tui_baseline: a file only mesh jump wrote", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mesh-jn-n6-"));
    try {
      writeFileSync(join(dir, "tui-seen.json"), JSON.stringify({ $based: 0, other: 5 }));
      const t = fakeTmux();
      const w = cli(t);
      expect(await jumpNext(w.c, ["--next"], { ...deps([s("done", { pane: "%4", lastStopAt: 50 })]), stateDir: dir })).toBe(0);
      expect(w.out).toEqual([NOTHING_WAITS]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("test_RL59_F1_N3_only_mesh_marker_is_ours: a user binding that runs jump --next is kept", async () => {
    const user = fakeTmux({ keys: "bind-key -T prefix J run-shell -b \"mesh jump --next --from '#{pane_id}' --client '#{client_name}'\"" });
    expect(await bindNextKey(["/n", "/s"], {}, { runner: user.runner })).toBe("kept");
    expect(user.subs()).toEqual(["list-keys"]);
    expect(isOurNextKey("bind-key -T prefix J run-shell -b \"mesh_key=jump-next '/n' '/s' jump --next\"")).toBe(true);
    expect(isOurNextKey('bind-key -T prefix J display-message "mesh_key=jump-next "')).toBe(false);
    expect(isOurNextKey("bind-key -T prefix J run-shell -b \"Xmesh_key=jump-next x\"")).toBe(false);
  });
});

describe("mesh jump --next with FOR YOU (RL-59 T3)", () => {
  const gate: Attention = { kind: "approval", text: "gate R1 waits for your decision", goal: "G12", step: "G12.gate", at: 10 };
  const sessOnly = (l: readonly Session[]) => ({ sessions: async () => l });

  it("test_RL59_T3_jump_next_foryou: after the needs-you sessions it prints the FOR YOU item and says to open mesh; no switch", async () => {
    const t = fakeTmux();
    const w = cli(t);
    // From the only needs-you session's pane: the next is the gate (no pane).
    const list = [SESSIONS[0] as Session, SESSIONS[2] as Session];
    expect(await jumpNext(w.c, ["--next", "--from", "%1"], { ...sessOnly(list), attention: async () => [gate, { kind: "needs_you", text: "x", sid: "one", at: 1 }] })).toBe(0);
    expect(t.calls.filter((c) => c.includes("switch-client"))).toEqual([]);
    expect(w.out).toEqual(["G12.gate: gate R1 waits for your decision · open mesh to decide it (it has no pane) · 1 more wait"]);
  });

  it("test_RL59_T3_jump_next_foryou_only: only a FOR YOU item waits: it is printed, exit 0", async () => {
    const t = fakeTmux();
    const w = cli(t);
    expect(await jumpNext(w.c, ["--next"], { ...sessOnly([SESSIONS[2] as Session]), attention: async () => [gate] })).toBe(0);
    expect(w.out[0]).toContain("open mesh to decide it");
    expect(w.out[0]).not.toContain(NOTHING_WAITS);
  });

  it("test_RL59_T3_jump_next_slow_attention: a daemon that does not answer in time leaves the FOR YOU tier out", async () => {
    const t = fakeTmux();
    const w = cli(t);
    const t0 = Date.now();
    const slow = () => new Promise<Attention[]>((done) => setTimeout(() => done([gate]), 2_000));
    expect(await jumpNext(w.c, ["--next"], { ...sessOnly([SESSIONS[2] as Session]), attention: slow })).toBe(0);
    expect(Date.now() - t0).toBeLessThan(1_500);
    expect(w.out).toEqual([NOTHING_WAITS]);
    expect(await quickAttention(async () => Promise.reject(new Error("409")), 50)).toBeNull();
  });
});
