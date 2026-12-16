// RL-4 AC-18 (unit): the TUI `o` panel with debriefs and decided entries, driven through `runTui` with
// a fake terminal (stdin/stdout) and a fake DaemonClient. Written from the spec's contracts only
// (docs/specs/RL-4.md, TUI): keys `⏎`, `d`, `u`, the cursor over offers, then debriefs, then decided
// entries, the status texts and the badge. Nothing here talks to a daemon, tmux or `claude`.

import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { DaemonHttpError, type DaemonClient } from "../client.ts";
import { LoginCancelled } from "../login.ts";
import type { Session } from "../../protocol/index.ts";
import { jump, LOGIN_NOT_PICKED_UP, runTui, type TuiUpgradeResult } from "./tui.ts";

const FP = "abcdefghijklmn27";
const NOW = Date.now();
const DOWN = "\x1b[B";
const ENTER = "\r";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Term {
  input: PassThrough & { isTTY?: boolean; setRawMode?: (b: boolean) => unknown; isRaw?: boolean };
  frames: string[];
  /** The text written since the last `mark()`, ANSI sequences removed. */
  since(): string;
  mark(): void;
  press(...keys: string[]): Promise<void>;
}

let restore: (() => void)[] = [];
afterEach(() => {
  for (const f of restore.splice(0).reverse()) f();
  vi.useRealTimers();
});

function fakeTerminal(): Term {
  const input = new PassThrough() as Term["input"];
  input.isTTY = true;
  input.isRaw = false;
  input.setRawMode = (b: boolean) => {
    input.isRaw = b;
    return input;
  };
  (input as unknown as { ref: () => void; unref: () => void }).ref = () => undefined;
  (input as unknown as { ref: () => void; unref: () => void }).unref = () => undefined;
  const frames: string[] = [];
  const out = process.stdout as unknown as Record<string, unknown>;
  const saved = { isTTY: out.isTTY, columns: out.columns, rows: out.rows };
  const stdinDesc = Object.getOwnPropertyDescriptor(process, "stdin");
  Object.defineProperty(process, "stdin", { configurable: true, get: () => input });
  out.isTTY = true;
  out.columns = 160;
  out.rows = 40;
  const wr = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
    frames.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  }) as typeof process.stdout.write);
  restore.push(() => {
    wr.mockRestore();
    if (stdinDesc) Object.defineProperty(process, "stdin", stdinDesc);
    out.isTTY = saved.isTTY;
    out.columns = saved.columns;
    out.rows = saved.rows;
  });
  let from = 0;
  // eslint-disable-next-line no-control-regex -- strip terminal escapes
  const strip = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\x1b[()][A-Z0-9]/g, "");
  return {
    input,
    frames,
    since: () => strip(frames.slice(from).join("")),
    mark: () => {
      from = frames.length;
    },
    press: async (...keys: string[]) => {
      for (const k of keys) {
        input.write(k);
        await sleep(40);
      }
    },
  };
}

const offer = (step: string) => ({ step, goal: "G1", title: `title ${step}`, repo: "svc", kind: "implement", machine: "m-0000000b", to: "m2", by: "alice", at: NOW - 60_000, expiresAt: NOW + 29 * 60_000, auto: false });
const debrief = { step: "G2.debrief", goal: "G2", title: "Debrief the audit", repo: "svc", state: "ready", items: 3, read: false };
const decided = {
  lineage: "L",
  fp: FP,
  goal: "G2",
  step: "G2.debrief",
  round: 1,
  disposition: "accepted",
  from: "open",
  reason: "r",
  answer: "a",
  decider: { kind: "person", user: "alice" },
  via: "debrief-session",
  at: NOW - 1000,
  title: "Alpha leak",
  revertable: true,
};

interface Fake {
  client: DaemonClient;
  calls: { name: string; args: unknown[] }[];
  debriefs: ReturnType<typeof vi.fn>;
  revert: ReturnType<typeof vi.fn>;
}
function fakeClient(o: { debriefs?: () => Promise<unknown>; revert?: (step: string, fp: string) => Promise<unknown>; sessions?: Session[] } = {}): Fake {
  const calls: { name: string; args: unknown[] }[] = [];
  const rec =
    <T>(name: string, f: (...a: never[]) => Promise<T>) =>
    async (...a: unknown[]) => {
      calls.push({ name, args: a });
      return f(...(a as never[]));
    };
  const debriefs = vi.fn(o.debriefs ?? (async () => ({ debriefs: [debrief], decided: [decided] })));
  const revert = vi.fn(o.revert ?? (async () => ({ item: { fp: FP, state: "open" }, reverted: decided, note: { text: "n" } })));
  const client = {
    health: rec("health", async () => ({ ok: true, sessions: 0 })),
    sessions: rec("sessions", async () => ({ sessions: o.sessions ?? [], messages: [] })),
    reconcile: rec("reconcile", async () => ({ sessions: o.sessions ?? [], messages: [] })),
    kill: rec("kill", async () => ({ session: o.sessions?.[0], signal: "SIGTERM" })),
    status: rec("status", async () => ({ hub: { url: "http://hub.invalid", state: "online" }, version: "test" })),
    goals: rec("goals", async () => []),
    fleet: rec("fleet", async () => ({ machines: [] })),
    pulses: rec("pulses", async () => ({
      pulses: [{ id: "p-1", owner: "ann", title: "weekly audit", enabled: true, schedule: "every 7d", nextAt: NOW + 3_600_000, recent: [{ slot: "s", state: "fired", firedAt: NOW - 60_000, decidedAt: NOW - 60_000, goal: "G9", tried: [] }] }],
      goals: { G9: "in_progress" },
    })),
    offers: rec("offers", async () => [offer("G1.a")]),
    accept: rec("accept", async () => ({ step: "G1.a", sid: "s1", message: "Accepted G1.a." })),
    decline: rec("decline", async () => ({ step: { id: "G1.a" } })),
    debriefs: async (...a: unknown[]) => {
      calls.push({ name: "debriefs", args: a });
      return debriefs();
    },
    revert: async (...a: unknown[]) => {
      calls.push({ name: "revert", args: a });
      return revert(...(a as [string, string]));
    },
  } as unknown as DaemonClient;
  return { client, calls, debriefs, revert };
}

/** Start the TUI on a fake terminal; returns the term and a stop function (q, then wait). */
async function start(f: Fake): Promise<{ t: Term; stop: () => Promise<void> }> {
  const t = fakeTerminal();
  const done = runTui(f.client, { header: "mesh test", env: {} });
  done.catch(() => undefined);
  await sleep(120);
  return {
    t,
    stop: async () => {
      t.input.write("q");
      await Promise.race([done.catch(() => 0), sleep(500)]);
    },
  };
}
const count = (f: Fake, name: string) => f.calls.filter((c) => c.name === name).length;

describe("RL-4 AC-18 TUI keys", () => {
  beforeEach(() => {
    restore = [];
  });

  it("test_AC18_panel_sections", async () => {
    const f = fakeClient();
    const { t, stop } = await start(f);
    t.mark();
    await t.press("o");
    await sleep(120);
    const text = t.since();
    await stop();
    expect(text).toContain("ASSIGNED TO YOU");
    expect(text).toContain("DEBRIEFS");
    expect(text).toContain("mesh debrief G2.debrief");
    expect(text).toContain("DECIDED IN DEBRIEF");
    expect(text).toContain(`${FP}  accepted (was open)  G2.debrief`);
    expect(count(f, "debriefs")).toBeGreaterThan(0);
  });

  it("test_AC18_u_reverts", async () => {
    const f = fakeClient();
    const { t, stop } = await start(f);
    await t.press("o");
    await sleep(120);
    const loadsBefore = count(f, "debriefs");
    t.mark();
    // Offer, debrief, decided: two moves down reach the decided entry.
    await t.press(DOWN, DOWN, "u");
    await sleep(150);
    const text = t.since();
    await stop();
    expect(f.revert).toHaveBeenCalledTimes(1);
    expect(f.revert).toHaveBeenCalledWith("G2.debrief", FP);
    expect(text).toContain(`Reverted ${FP} to open.`);
    expect(count(f, "debriefs")).toBeGreaterThan(loadsBefore);
  });

  it("test_AC18_u_error", async () => {
    const f = fakeClient({
      revert: async () => {
        throw new Error("boom");
      },
    });
    const { t, stop } = await start(f);
    await t.press("o");
    await sleep(120);
    t.mark();
    await t.press(DOWN, DOWN, "u");
    await sleep(150);
    const text = t.since();
    await stop();
    expect(f.revert).toHaveBeenCalledTimes(1);
    expect(text).toContain("boom");
    expect(text).not.toContain("Reverted");
  });

  it("test_AC18_enter_on_debrief", async () => {
    const f = fakeClient();
    const { t, stop } = await start(f);
    await t.press("o");
    await sleep(120);
    t.mark();
    await t.press(DOWN, ENTER);
    await sleep(120);
    const text = t.since();
    // `d` on the debrief and on the decided entry does nothing.
    await t.press("d", DOWN, "d");
    await sleep(120);
    const declinesOnOthers = count(f, "decline");
    // `u` on the debrief (not a decided entry) does not revert.
    await t.press("\x1b[A", "u");
    await sleep(120);
    const revertsOnDebrief = f.revert.mock.calls.length;
    await stop();
    expect(text).toContain("Start it with: mesh debrief G2.debrief");
    expect(count(f, "accept")).toBe(0);
    expect(declinesOnOthers).toBe(0);
    expect(revertsOnDebrief).toBe(0);
  });

  it("test_AC18_offer_keys_control", async () => {
    const f = fakeClient();
    const { t, stop } = await start(f);
    await t.press("o");
    await sleep(120);
    await t.press(ENTER);
    await sleep(120);
    await t.press("d");
    await sleep(120);
    await stop();
    expect(count(f, "accept")).toBe(1);
    expect(count(f, "decline")).toBe(1);
    expect(f.revert).not.toHaveBeenCalled();
  });

  it("test_AC18_debriefs_fail", async () => {
    let fail = true;
    const f = fakeClient({
      debriefs: async () => {
        if (fail) throw new Error("not logged in to a hub; run: mesh login");
        return { debriefs: [debrief], decided: [decided] };
      },
    });
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    const { t, stop } = await start(f);
    t.mark();
    const header0 = t.since();
    await t.press("o");
    await sleep(120);
    const failed = t.since();
    expect(failed).toContain("ASSIGNED TO YOU");
    expect(failed).toContain(`title G1.a`);
    expect(failed).not.toContain("DEBRIEFS");
    expect(failed).not.toContain("DECIDED IN DEBRIEF");
    expect(failed).not.toContain("not logged in");
    // The next poll (every 5 s) tries again and shows them.
    fail = false;
    t.mark();
    await vi.advanceTimersByTimeAsync(5_500);
    await sleep(120);
    const ok = t.since();
    await stop();
    expect(ok).toContain("DEBRIEFS");
    expect(ok).toContain("DECIDED IN DEBRIEF");
    expect(header0).toBeDefined();
  });

  it("test_AC18_badge", async () => {
    // Sessions view: the badge counts offers + debriefs (1 + 1).
    const f = fakeClient();
    const { t, stop } = await start(f);
    await sleep(150);
    const text = t.since();
    await stop();
    expect(text).toContain("2 offered to you");
    // When debriefs() fails the badge counts offers only.
    const g = fakeClient({
      debriefs: async () => {
        throw new Error("hub offline");
      },
    });
    const s2 = await start(g);
    await sleep(150);
    const text2 = s2.t.since();
    await s2.stop();
    expect(text2).toContain("1 offered to you");
    expect(text2).not.toContain("2 offered to you");
  });
});

describe("RL-3 TUI pulses panel", () => {
  beforeEach(() => {
    restore = [];
  });

  it("p opens the pulses panel and p closes it", async () => {
    const f = fakeClient();
    const { t, stop } = await start(f);
    t.mark();
    await t.press("p");
    await sleep(120);
    const open = t.since();
    t.mark();
    await t.press("p");
    await sleep(120);
    const closed = t.since();
    await stop();
    expect(open).toContain("PULSES");
    expect(open).toContain("p-1");
    expect(open).toContain("→ G9 in progress");
    expect(count(f, "pulses")).toBe(1);
    expect(closed).not.toContain("PULSES");
    expect(closed).toContain("p pulses");
  });
});

describe("RL-33 update notice and Ctrl+R", () => {
  beforeEach(() => {
    restore = [];
  });
  const CTRL_R = "\x12";
  const ESC = "\x1b";
  const upd = (over: Record<string, unknown> = {}) => ({ current: "0.1.50", latest: "0.1.52", target: "0.1.52", checkedAt: NOW, base: "https://example.invalid/releases", ...over });

  interface Rec {
    install: Mock<() => Promise<TuiUpgradeResult>>;
    restartOnly: Mock<() => Promise<TuiUpgradeResult>>;
    reexec: Mock<(argv: readonly string[], env: Record<string, string | undefined>) => Promise<number>>;
    seen: { raw?: boolean | undefined; dataListeners: number; paused: boolean; sessionsCalls: number; argv: readonly string[]; env: Record<string, string | undefined> }[];
  }
  const ARGV = ["/node", "/prefix/bin/mesh", "tui"];

  async function startUpdate(
    status: Record<string, unknown>,
    o: {
      version?: string;
      env?: Record<string, string | undefined>;
      install?: { selfUpgrades: boolean; label?: string; text?: string };
      installResult?: { code: number; message: string; to?: string };
      updateCheck?: () => Promise<unknown>;
      runs?: () => Promise<unknown>;
    } = {},
  ) {
    const f = fakeClient();
    const c = f.client as unknown as Record<string, unknown>;
    c.status = async () => {
      f.calls.push({ name: "status", args: [] });
      return { hub: "online", outbox: 0, host: "h", ...status };
    };
    c.updateCheck = async () => {
      f.calls.push({ name: "updateCheck", args: [] });
      return (o.updateCheck ?? (async () => ({ checkedAt: NOW })))();
    };
    c.runs = async () => {
      f.calls.push({ name: "runs", args: [] });
      return (o.runs ?? (async () => [{ state: "running" }, { state: "running" }, { state: "done" }]))();
    };
    const t = fakeTerminal();
    const rec: Rec = {
      install: vi.fn(async () => o.installResult ?? { code: 0, message: "Upgraded to mesh 0.1.52.", to: "0.1.52", installed: true }),
      restartOnly: vi.fn(async () => ({ code: 0, message: "The daemon runs mesh 0.1.52.", to: "0.1.52" })),
      reexec: vi.fn(async (argv: readonly string[], env: Record<string, string | undefined>) => {
        rec.seen.push({ raw: t.input.isRaw, dataListeners: t.input.listenerCount("data"), paused: t.input.isPaused(), sessionsCalls: count(f, "sessions"), argv, env });
        return 0;
      }),
      seen: [],
    };
    const done = runTui(f.client, {
      header: "mesh test",
      env: o.env ?? {},
      version: o.version ?? "0.1.50",
      install: o.install ?? { selfUpgrades: true },
      upgrade: { install: rec.install, restartOnly: rec.restartOnly },
      reexec: rec.reexec,
      argv: ARGV,
    });
    let result: number | undefined;
    done.then((r) => (result = r)).catch(() => undefined);
    await sleep(150);
    return {
      f,
      t,
      rec,
      result: () => result,
      stop: async () => {
        t.input.write("q");
        await Promise.race([done.catch(() => 0), sleep(500)]);
      },
    };
  }
  const AVAILABLE = "▲ mesh 0.1.52 is available (this is 0.1.50) · Ctrl+R upgrades and restarts mesh";

  it("test_AC07_notice_and_confirm", async () => {
    const s = await startUpdate({ version: "0.1.50", update: upd() });
    expect(s.t.since()).toContain(AVAILABLE);
    // The notice shows on every panel.
    for (const k of ["o", "p", "m", "g"]) {
      s.t.mark();
      await s.t.press(k);
      await sleep(80);
      expect(s.t.since(), k).toContain(AVAILABLE);
      await s.t.press(k);
    }
    // Ctrl+R opens the confirm line with the live runs; Esc cancels.
    s.t.mark();
    await s.t.press(CTRL_R);
    await sleep(60);
    expect(s.t.since()).toContain("Upgrade mesh 0.1.50 → 0.1.52 and restart the daemon? 2 headless runs keep running. ⏎ upgrade · Esc cancel");
    s.t.mark();
    await s.t.press(ESC);
    await sleep(60);
    expect(s.t.since()).toContain("⏎ jump");
    // Any other key cancels too, Ctrl+C included (it does not quit).
    await s.t.press(CTRL_R, "\x03");
    await sleep(60);
    expect(s.result()).toBeUndefined();
    await s.stop();
    expect(s.rec.install).not.toHaveBeenCalled();
    expect(s.rec.reexec).not.toHaveBeenCalled();
  });

  it("test_AC07_prompt_held_manual_none", async () => {
    // Ctrl+R inside the say prompt: nothing (needs a session to open it).
    const f = await startUpdate({ version: "0.1.50", update: upd() });
    const c = f.f.client as unknown as Record<string, unknown>;
    c.sessions = async () => ({ sessions: [{ sid: "s1", claudeSessionIds: [], cwd: "/w", kind: "interactive", state: "idle", quiet: false, startedAt: NOW, lastEventAt: NOW, turns: 1, humanPrompts: 1, seenByReconciler: true }], messages: [] });
    await sleep(1_100);
    f.t.mark();
    await f.t.press("s");
    expect(f.t.since()).toContain("say to s1");
    f.t.mark();
    await f.t.press(CTRL_R);
    await sleep(60);
    const inPrompt = f.t.since();
    await f.t.press(ESC);
    await f.stop();
    expect(inPrompt).not.toContain("Upgrade mesh");
    expect(count(f.f, "runs")).toBe(0);

    // Held: the status text.
    const h = await startUpdate({ version: "0.1.50", update: upd({ latest: "0.1.53", target: undefined, held: "hub", hubVersion: "0.1.51" }) });
    expect(h.t.since()).toContain("mesh 0.1.53 is available · it waits for your hub (0.1.51) to be upgraded");
    h.t.mark();
    await h.t.press(CTRL_R);
    await sleep(60);
    const held = h.t.since();
    await h.stop();
    expect(held).toContain("mesh 0.1.53 waits for your hub (0.1.51). Upgrade the hub first, or run: mesh upgrade --force");
    expect(h.rec.install).not.toHaveBeenCalled();

    // Manual: the install kind's text.
    const m = await startUpdate({ version: "0.1.50", update: upd() }, { install: { selfUpgrades: false, label: "source checkout", text: "mesh runs from a source checkout (/src/mesh). Update it with git and pnpm build." } });
    expect(m.t.since()).toContain("this install does not upgrade itself (source checkout)");
    m.t.mark();
    await m.t.press(CTRL_R);
    await sleep(60);
    const manual = m.t.since();
    await m.stop();
    expect(manual).toContain("mesh runs from a source checkout (/src/mesh). Update it with git and pnpm build.");
    expect(m.rec.install).not.toHaveBeenCalled();

    // None: Ctrl+R asks the daemon to check; the answers and each 409 reason.
    const answers: [() => Promise<unknown>, string][] = [
      [async () => ({ checkedAt: NOW }), "mesh 0.1.50 is the latest release"],
      [async () => ({ checkedAt: NOW, error: "HTTP 404" }), "could not check for updates: HTTP 404"],
      [async () => { throw new DaemonHttpError(409, "off", { error: "off", reason: "config" }); }, "update checks are off (mesh setup --update-check on)"],
      [async () => { throw new DaemonHttpError(409, "off", { error: "off", reason: "env" }); }, "update checks are off (MESH_UPDATE_CHECK=off)"],
      [async () => { throw new DaemonHttpError(409, "off", { error: "off", reason: "checkout" }); }, "a source checkout is not checked for updates"],
      [async () => ({ checkedAt: NOW, update: upd() }), AVAILABLE],
    ];
    for (const [answer, text] of answers) {
      const n = await startUpdate({ version: "0.1.50" }, { updateCheck: answer });
      expect(n.t.since()).not.toContain("▲");
      n.t.mark();
      await n.t.press(CTRL_R);
      await sleep(60);
      const got = n.t.since();
      await n.stop();
      expect(got, text).toContain("checking for updates…");
      expect(got, text).toContain(text);
      expect(count(n.f, "updateCheck")).toBe(1);
    }
  });

  it("test_AC07_window_behind", async () => {
    const s = await startUpdate({ version: "0.1.52", update: undefined });
    expect(s.t.since()).toContain("▲ this window runs 0.1.50, mesh is 0.1.52 · Ctrl+R reloads it");
    await s.t.press(CTRL_R);
    await sleep(80);
    expect(s.rec.reexec).toHaveBeenCalledTimes(1);
    expect(s.rec.install).not.toHaveBeenCalled();
    expect(s.rec.restartOnly).not.toHaveBeenCalled();
    const seen = s.rec.seen[0];
    expect(seen?.raw).toBe(false);
    expect(seen?.dataListeners).toBe(0);
    expect(seen?.paused).toBe(true);
    expect(seen?.argv).toEqual(ARGV);
    expect(seen?.env.MESH_UPGRADED_FROM).toBeUndefined();
    expect(s.result()).toBe(0);
  });

  it("test_AC08_upgrade_from_the_tui", async () => {
    const s = await startUpdate({ version: "0.1.50", update: upd() }, { env: { HOME: "/h" } });
    s.t.mark();
    await s.t.press(CTRL_R);
    await sleep(60);
    await s.t.press("\r");
    await sleep(80);
    const raw = s.t.frames.join("");
    expect(s.rec.install).toHaveBeenCalledTimes(1);
    expect(s.rec.reexec).toHaveBeenCalledTimes(1);
    const seen = s.rec.seen[0];
    expect(seen?.raw).toBe(false);
    expect(seen?.dataListeners).toBe(0);
    expect(seen?.paused).toBe(true);
    expect(seen?.argv).toEqual(ARGV);
    expect(seen?.env).toEqual({ HOME: "/h", MESH_UPGRADED_FROM: "0.1.50" });
    expect(raw).toContain("\x1b[?25h\x1b[?1049l");
    expect(s.t.since()).toContain("Restarting the mesh terminal UI…");
    expect(s.result()).toBe(0);
    // Timers are cleared: no refresh after the hand-over.
    await sleep(1_300);
    expect(count(s.f, "sessions")).toBe(seen?.sessionsCalls);
  });

  it("test_AC08_failed_upgrade_and_daemon_behind", async () => {
    const reason = "the upgrade failed (npm exited 1); mesh 0.1.50 is installed again";
    const s = await startUpdate({ version: "0.1.50", update: upd() }, { installResult: { code: 1, message: reason } });
    await s.t.press(CTRL_R);
    await sleep(60);
    s.t.mark();
    await s.t.press("\r");
    await sleep(80);
    expect(s.t.since()).toContain("Press any key to go back to mesh.");
    const before = s.t.frames.length;
    await s.t.press("x");
    await sleep(120);
    const after = s.t.frames.slice(before).join("");
    expect(after).toContain("\x1b[?1049h");
    expect(s.t.since()).toContain(reason);
    expect(s.rec.reexec).not.toHaveBeenCalled();
    expect(s.result()).toBeUndefined();
    // The TUI is live again: keys work and it quits.
    await s.stop();
    expect(s.result()).toBe(0);

    // Daemon behind: confirm, restartOnly, no re-execution.
    const d = await startUpdate({ version: "0.1.50" }, { version: "0.1.52" });
    expect(d.t.since()).toContain("▲ the daemon runs 0.1.50, this mesh is 0.1.52 · Ctrl+R restarts it");
    d.t.mark();
    await d.t.press(CTRL_R);
    await sleep(60);
    expect(d.t.since()).toContain("Restart the daemon on mesh 0.1.52? It runs 0.1.50. ⏎ restart · Esc cancel");
    d.t.mark();
    await d.t.press("\r");
    await sleep(120);
    const back = d.t.since();
    await d.stop();
    expect(d.rec.restartOnly).toHaveBeenCalledTimes(1);
    expect(d.rec.install).not.toHaveBeenCalled();
    expect(d.rec.reexec).not.toHaveBeenCalled();
    expect(back).toContain("The daemon runs mesh 0.1.52.");
  });

  it("test_AC08_first_status_line_and_no_color", async () => {
    const env: Record<string, string | undefined> = { MESH_UPGRADED_FROM: "0.1.50", NO_COLOR: "1" };
    process.env.MESH_UPGRADED_FROM = "0.1.50";
    const s = await startUpdate({ version: "0.1.52", oldHooks: 3 }, { version: "0.1.52", env });
    const raw = s.t.frames.join("");
    const text = s.t.since();
    await s.stop();
    expect(text).toContain("Upgraded to mesh 0.1.52. 3 open sessions keep their old hooks until you restart them.");
    expect("MESH_UPGRADED_FROM" in env).toBe(false);
    expect(process.env.MESH_UPGRADED_FROM).toBeUndefined();
    // eslint-disable-next-line no-control-regex -- colour codes
    expect(raw).not.toMatch(/\x1b\[[0-9;]*m/);
    // With colour (no NO_COLOR) the same TUI paints.
    const c = await startUpdate({ version: "0.1.50", update: upd() });
    const painted = c.t.frames.join("");
    await c.stop();
    expect(painted).toContain(`\x1b[32m\x1b[1m${AVAILABLE}`);
    const d = await startUpdate({ version: "0.1.50", update: upd() }, { env: { TERM: "dumb" } });
    const dumb = d.t.frames.join("");
    await d.stop();
    expect(dumb).toContain(AVAILABLE);
    // eslint-disable-next-line no-control-regex -- colour codes
    expect(dumb).not.toMatch(/\x1b\[[0-9;]*m/);
  });

  it("test_AC18_older_daemon", async () => {
    const s = await startUpdate({});
    expect(s.t.since()).not.toContain("▲");
    s.t.mark();
    await s.t.press(CTRL_R);
    await sleep(60);
    const text = s.t.since();
    await s.stop();
    expect(text).toContain("this daemon is older than 0.1.51; restart it with: mesh upgrade --restart");
    expect(count(s.f, "updateCheck")).toBe(0);
    expect(s.rec.install).not.toHaveBeenCalled();
    expect(s.rec.restartOnly).not.toHaveBeenCalled();
    expect(s.rec.reexec).not.toHaveBeenCalled();
  });
});

describe("login notice and l", () => {
  beforeEach(() => {
    restore = [];
  });
  const HUB = "https://hub.example";
  const REFUSED = "▲ not logged in to hub.example (the hub refused the login) · l logs in";
  const PENDING = "▲ logging in to hub.example…";
  type LoginFn = (hub: string, cancel: AbortController) => Promise<{ user: string }>;

  async function startLogin(status: Record<string, unknown>, o: { login?: LoginFn; env?: Record<string, string | undefined> } = {}) {
    const f = fakeClient();
    const state = { status };
    (f.client as unknown as Record<string, unknown>).status = async () => {
      f.calls.push({ name: "status", args: [] });
      return { outbox: 0, host: "h", ...state.status };
    };
    const t = fakeTerminal();
    const seen: { hub: string; raw: boolean | undefined; dataListeners: number; paused: boolean; sigint: number; cancel: AbortController }[] = [];
    const login = o.login
      ? vi.fn(async (hub: string, cancel: AbortController) => {
          seen.push({ hub, raw: t.input.isRaw, dataListeners: t.input.listenerCount("data"), paused: t.input.isPaused(), sigint: process.listenerCount("SIGINT"), cancel });
          return (o.login as LoginFn)(hub, cancel);
        })
      : undefined;
    const done = runTui(f.client, { header: "mesh test", env: o.env ?? {}, ...(login ? { login } : {}) });
    let result: number | undefined;
    done.then((r) => (result = r)).catch(() => undefined);
    await sleep(150);
    return {
      f,
      t,
      state,
      login,
      seen,
      result: () => result,
      stop: async () => {
        t.input.write("q");
        await Promise.race([done.catch(() => 0), sleep(500)]);
      },
    };
  }

  it("logs in on the normal screen, comes back and refreshes until the daemon reports it", async () => {
    const sigint = process.listenerCount("SIGINT");
    // The login writes credentials.json; the daemon reads it on its next status call.
    const daemon: { state?: { status: Record<string, unknown> } } = {};
    const s = await startLogin({ hub: "auth-failed", mode: "team", hubUrl: HUB }, {
      login: async () => {
        if (daemon.state) daemon.state.status = { hub: "ok", mode: "team", hubUrl: HUB, user: "ann" };
        return { user: "ann" };
      },
    });
    daemon.state = s.state;
    const first = s.t.since();
    expect(first).toContain(REFUSED);
    expect(first).toContain("↑↓ move · l log in · q quit");
    // The notice and its key work on the panels too.
    await s.t.press("o");
    await sleep(60);
    s.t.mark();
    await s.t.press("l");
    await sleep(80);
    expect(s.login).toHaveBeenCalledTimes(1);
    const seen = s.seen[0];
    expect(seen?.hub).toBe(HUB);
    expect(seen?.raw).toBe(false);
    expect(seen?.dataListeners).toBe(0);
    expect(seen?.paused).toBe(true);
    expect(seen?.sigint).toBe(sigint + 1);
    expect(s.t.frames.join("")).toContain("\x1b[?25h\x1b[?1049l");
    const away = s.t.since();
    expect(away).toContain("Logging in to https://hub.example. Ctrl+C cancels.");
    expect(away).toContain("Logged in to https://hub.example as ann");
    expect(away).toContain("Press any key to return");
    expect(process.listenerCount("SIGINT")).toBe(sigint);
    // Keys wait for "any key": nothing else happens while away.
    const statusCalls = count(s.f, "status");
    const before = s.t.frames.length;
    s.t.mark();
    await s.t.press("x");
    await sleep(120);
    expect(s.t.frames.slice(before).join("")).toContain("\x1b[?1049h");
    expect(count(s.f, "status")).toBeGreaterThan(statusCalls);
    // Back: "logging in…" (not the stale refusal) until the fresh status, which reports the login.
    const back = s.t.since();
    expect(back).toContain(PENDING);
    expect(back).not.toContain(REFUSED);
    expect(back).toContain("logged in to hub.example as ann");
    expect(back).not.toContain("l log in");
    s.t.mark();
    await sleep(1_100);
    const later = s.t.since();
    expect(later).not.toContain("▲");
    expect(later).toContain("logged in to hub.example as ann");
    expect(s.result()).toBeUndefined();
    await s.stop();
    expect(s.result()).toBe(0);
  });

  it("shows a failed login and comes back with the notice", async () => {
    const s = await startLogin({ hub: "auth-failed", mode: "team", hubUrl: HUB }, {
      login: async () => {
        throw new Error("the hub did not accept that token");
      },
    });
    s.t.mark();
    await s.t.press("l");
    await sleep(80);
    const away = s.t.since();
    expect(away).toContain("the hub did not accept that token");
    expect(away).toContain("Press any key to return");
    s.t.mark();
    await s.t.press("x");
    await sleep(120);
    const back = s.t.since();
    expect(back).toContain("login failed: the hub did not accept that token");
    expect(back).toContain(REFUSED);
    expect(s.result()).toBeUndefined();
    await s.stop();
    expect(s.result()).toBe(0);
  });

  it("Ctrl+C cancels the login and returns to the TUI", async () => {
    const sigint = process.listenerCount("SIGINT");
    // A login that never ends: the terminal's SIGINT (Ctrl+C on the normal screen) cancels it.
    const s = await startLogin({ hub: "not-logged-in", mode: "team", loginHub: HUB }, { login: () => new Promise(() => undefined) });
    expect(s.t.since()).toContain("▲ not logged in to hub.example · l logs in");
    s.t.mark();
    await s.t.press("l");
    await sleep(60);
    expect(s.seen[0]?.cancel.signal.aborted).toBe(false);
    (process as NodeJS.EventEmitter).emit("SIGINT");
    await sleep(60);
    expect(s.seen[0]?.cancel.signal.aborted).toBe(true);
    expect(s.t.since()).toContain("Login cancelled.");
    expect(process.listenerCount("SIGINT")).toBe(sigint);
    s.t.mark();
    await s.t.press("x");
    await sleep(120);
    const back = s.t.since();
    expect(back).toContain("login cancelled");
    expect(back).toContain("▲ not logged in to hub.example · l logs in");
    expect(s.result()).toBeUndefined();
    await s.stop();
    expect(s.result()).toBe(0);

    // A login that reports the cancel itself (Ctrl+C at one of its prompts).
    const p = await startLogin({ hub: "auth-failed", mode: "team", hubUrl: HUB }, {
      login: async () => {
        throw new LoginCancelled();
      },
    });
    p.t.mark();
    await p.t.press("l");
    await sleep(80);
    expect(p.t.since()).toContain("Login cancelled.");
    await p.t.press("x");
    await sleep(120);
    expect(p.result()).toBeUndefined();
    await p.stop();
    expect(p.result()).toBe(0);
  });

  it("no notice and no login in Solo, when logged in, or with no hub; MESH_HUB names one", async () => {
    for (const st of [
      { hub: "ok", mode: "solo", hubUrl: "http://127.0.0.1:9" },
      { hub: "ok", mode: "team", hubUrl: HUB },
      { hub: "not-logged-in", mode: "none" },
    ]) {
      const s = await startLogin(st, { login: async () => ({ user: "ann" }) });
      await s.t.press("l");
      await sleep(60);
      const text = s.t.since();
      await s.stop();
      expect(text, st.mode).not.toContain("▲");
      expect(text, st.mode).not.toContain("l log in");
      expect(s.login).not.toHaveBeenCalled();
      expect(s.result()).toBe(0);
    }
    const e = await startLogin({ hub: "not-logged-in", mode: "none" }, { login: async () => ({ user: "ann" }), env: { MESH_HUB: "https://env-hub.example/" } });
    expect(e.t.since()).toContain("▲ not logged in to env-hub.example · l logs in");
    await e.t.press("l");
    await sleep(60);
    expect(e.seen[0]?.hub).toBe("https://env-hub.example");
    await e.t.press("x");
    await sleep(100);
    await e.stop();
  });

  it("without a login function the notice and l name mesh login", async () => {
    const s = await startLogin({ hub: "auth-failed", mode: "team", hubUrl: HUB });
    expect(s.t.since()).toContain("▲ not logged in to hub.example (the hub refused the login) · run: mesh login");
    s.t.mark();
    await s.t.press("l");
    await sleep(60);
    const text = s.t.since();
    await s.stop();
    expect(text).toContain("run: mesh login --hub https://hub.example");
    expect(s.t.frames.join("")).not.toContain("Press any key to return");
  });

  it("a daemon that still reports no login after the login ends 'logging in…' and says so", async () => {
    const s = await startLogin({ hub: "auth-failed", mode: "team", hubUrl: HUB }, { login: async () => ({ user: "ann" }) });
    await s.t.press("l");
    await sleep(120);
    s.t.mark();
    await s.t.press("x");
    await sleep(150);
    const back = s.t.since();
    // The first status asked after the login still says auth-failed: the notice and `l` are back.
    expect(back).toContain(LOGIN_NOT_PICKED_UP);
    expect(back).toContain(REFUSED);
    expect(back).toContain("l log in · q quit");
    s.t.mark();
    await s.t.press("l");
    await sleep(80);
    expect(s.login).toHaveBeenCalledTimes(2);
    await s.t.press("x");
    await sleep(100);
    await s.stop();
    expect(s.result()).toBe(0);
  });

  it("keys typed while away do not answer 'Press any key'", async () => {
    let finish: (v: { user: string }) => void = () => undefined;
    const s = await startLogin({ hub: "auth-failed", mode: "team", hubUrl: HUB }, { login: () => new Promise((r) => (finish = r)) });
    await s.t.press("l");
    await sleep(40);
    // Typed during a browser wait (stdin paused, cooked): still buffered when the login ends.
    s.t.input.write("zz");
    await sleep(40);
    finish({ user: "ann" });
    await sleep(150);
    const before = s.t.frames.length;
    expect(s.t.since()).toContain("Press any key to return");
    expect(s.t.frames.join("")).not.toContain("logged in to hub.example as ann");
    await sleep(100);
    expect(s.t.frames.slice(before).join("")).not.toContain("\x1b[?1049h");
    await s.t.press("x");
    await sleep(120);
    expect(s.t.frames.slice(before).join("")).toContain("\x1b[?1049h");
    await s.stop();
    expect(s.result()).toBe(0);
  });

  it("prints the hub's origin, never a raw hub string", async () => {
    const s = await startLogin({ hub: "auth-failed", mode: "team", hubUrl: "https://hub.example/mesh/" }, { login: async () => ({ user: "ann\x1b[2J" }) });
    s.t.mark();
    await s.t.press("l");
    await sleep(120);
    const raw = s.t.frames.join("");
    expect(s.seen[0]?.hub).toBe("https://hub.example/mesh");
    expect(s.t.since()).toContain("Logging in to https://hub.example. Ctrl+C cancels.");
    expect(raw).not.toContain("\x1b[2J");
    await s.t.press("x");
    await sleep(100);
    await s.stop();
    // A MESH_HUB that is not an http(s) URL names no hub.
    const e = await startLogin({ hub: "not-logged-in", mode: "none" }, { login: async () => ({ user: "ann" }), env: { MESH_HUB: "ftp://hub.example" } });
    const text = e.t.since();
    await e.stop();
    expect(text).not.toContain("▲");
  });
});

describe("RL-39: x kills a suspended session after a y", () => {
  beforeEach(() => {
    restore = [];
  });
  const stale = { sid: "s1", claudeSessionIds: ["c-old"], pid: 4242, cwd: "/w", kind: "interactive", pane: "%7", state: "idle", quiet: false, startedAt: 0, lastEventAt: NOW - 3 * 86_400_000, turns: 0, humanPrompts: 0, seenByReconciler: true, suspended: true, name: "twin-9b" } as Session;

  it("asks, and any key but y cancels", async () => {
    const f = fakeClient({ sessions: [stale] });
    const { t, stop } = await start(f);
    t.mark();
    await t.press("x");
    const asked = t.since();
    await t.press("n");
    const after = t.since();
    await stop();
    expect(asked).toContain("Kill twin-9b (pid 4242, suspended, last active 3d ago)? Its conversation stays: claude --resume c-old.");
    expect(after).toContain("not killed: twin-9b");
    expect(count(f, "kill")).toBe(0);
  });

  it("r1 M4: the question says when it holds a step", async () => {
    const f = fakeClient({ sessions: [{ ...stale, step: "G1.a" }] });
    const { t, stop } = await start(f);
    t.mark();
    await t.press("x");
    const asked = t.since();
    await t.press("\x1b");
    await stop();
    expect(asked).toContain("It holds step G1.a, which pauses.");
  });

  it("y kills it through the daemon", async () => {
    const f = fakeClient({ sessions: [stale] });
    const { t, stop } = await start(f);
    t.mark();
    await t.press("x", "y");
    await sleep(80);
    const text = t.since();
    await stop();
    expect(f.calls.filter((c) => c.name === "kill").map((c) => c.args)).toEqual([["s1"]]);
    expect(text).toContain("killed twin-9b");
  });

  it("refuses a session that is not suspended", async () => {
    const f = fakeClient({ sessions: [{ ...stale, suspended: undefined }] });
    const { t, stop } = await start(f);
    t.mark();
    await t.press("x", "y");
    const text = t.since();
    await stop();
    expect(text).toContain("x kills only a suspended (Ctrl+Z) session; twin-9b is not");
    expect(count(f, "kill")).toBe(0);
  });
});

describe("RL-37: jump to a suspended session", () => {
  it("refuses with how to resume it, without switching to its pane", async () => {
    const s = { sid: "s1", claudeSessionIds: ["c1"], pid: 4242, cwd: "/w", kind: "interactive", pane: "%7", tmuxSocket: "/tmp/tmux-1/default", state: "idle", quiet: false, startedAt: 0, lastEventAt: 0, turns: 0, humanPrompts: 0, seenByReconciler: true, suspended: true } as Session;
    const r = await jump(s, { TMUX: "/tmp/tmux-1/default,1,0" });
    expect(r.ok).toBe(false);
    expect(r.message).toContain("suspended (Ctrl+Z)");
    expect(r.message).toContain("%7");
    expect(r.message).toContain("fg");
  });
});

// RL-49 AC-5 (REQ-WATCH-4): Enter on a headless run's `print` session opens the read-only watch view
// (docs/specs/RL-49.md, The TUI and the CLI).
describe("RL-watch AC-5: the watch view", () => {
  beforeEach(() => {
    restore = [];
  });
  const printSession = { sid: "s9", claudeSessionIds: ["c-run"], pid: 4343, cwd: "/w/runs/r1/worktree", kind: "print", state: "working", quiet: false, startedAt: NOW - 60_000, lastEventAt: NOW - 1_000, turns: 1, humanPrompts: 0, seenByReconciler: true, step: "G1.audit", name: "auditor" } as Session;
  const run = { runId: "g1-audit-r1", step: "G1.audit", goal: "G1", repo: "svc", state: "running", acceptedAt: NOW - 70_000, deadline: NOW + 3_600_000, sessionId: "c-run", checkout: "/w", dir: "/w/runs/r1", startedAt: NOW - 60_000, profile: { name: "default", sha256: "0".repeat(64), base: "read-only" }, budget: { turns: 30, minutes: 30 } };
  const entry = (seq: number, kind: string, text: string, tool?: string) => ({ seq, at: NOW, kind, ...(tool ? { tool } : {}), text });

  function watchClient(o: { runs?: unknown[]; states?: string[] } = {}) {
    const f = fakeClient({ sessions: [printSession] });
    const states = [...(o.states ?? ["running"])];
    const c = f.client as unknown as Record<string, unknown>;
    let ended = false;
    c.runs = async (...a: unknown[]) => {
      f.calls.push({ name: "runs", args: a });
      // r1 N3: once the run ended, its file carries the exit.
      return o.runs ?? [ended ? { ...run, state: "finished", endedAt: NOW, exit: "success" } : run];
    };
    let n = 0;
    c.activity = async (...a: unknown[]) => {
      f.calls.push({ name: "activity", args: a });
      n++;
      const state = states.length > 1 ? (states.shift() as string) : (states[0] as string);
      if (state === "ended") ended = true;
      const entries = n === 1 ? [entry(1, "status", "started · model claude-opus-5-5"), entry(2, "tool", "ls -la /w", "Bash")] : n === 2 ? [entry(3, "text", "looking at the files")] : [];
      return { step: "G1.audit", goal: "G1", runId: run.runId, machine: "m-1", state, sending: true, entries, next: n === 1 ? 2 : 3, dropped: 0, turns: n };
    };
    for (const name of ["say", "autopilot", "next", "labels"]) {
      c[name] = async (...a: unknown[]) => {
        f.calls.push({ name, args: a });
        return {};
      };
    }
    return f;
  }

  it("RL-watch AC-5 opens on Enter, renders, ignores other keys, q returns, stops at ended", async () => {
    const f = watchClient({ states: ["running", "running", "ended"] });
    const { t, stop } = await start(f);
    t.mark();
    await t.press(ENTER);
    await sleep(80);
    const opened = t.since();
    expect(opened).toContain("G1.audit");
    expect(opened).toContain("ls -la /w");
    expect(opened).toContain("Bash");
    expect(opened).not.toContain("isn't in tmux");
    const mutating = () => f.calls.filter((c) => ["say", "kill", "autopilot", "next", "labels", "accept", "decline", "revert"].includes(c.name)).length;
    await t.press("s", "x", "a", "n", "L", "hello", "\r");
    expect(mutating()).toBe(0);
    expect(t.since()).not.toContain("say to");
    // Polls every second until `ended`, then stops.
    await sleep(2_600);
    expect(t.since()).toContain("looking at the files");
    const polls = count(f, "activity");
    expect(polls).toBe(3);
    await sleep(1_300);
    expect(count(f, "activity")).toBe(polls);
    expect(t.since()).toContain("ended (success)");
    t.mark();
    await t.press("q");
    const back = t.since();
    expect(back).toContain("⏎ jump");
    await stop();
    expect(mutating()).toBe(0);
  }, 15_000);

  it("RL-watch AC-5 a print session with no local run keeps the refusal", async () => {
    const f = watchClient({ runs: [] });
    const { t, stop } = await start(f);
    t.mark();
    await t.press(ENTER);
    await sleep(80);
    const text = t.since();
    await stop();
    expect(text).toContain("this session isn't in tmux; switch to its terminal yourself");
    expect(count(f, "activity")).toBe(0);
  });
});
