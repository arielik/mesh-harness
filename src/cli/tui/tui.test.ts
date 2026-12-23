// RL-4 AC-18 (unit): the TUI `o` panel with debriefs and decided entries, driven through `runTui` with
// a fake terminal (stdin/stdout) and a fake DaemonClient. Written from the spec's contracts only
// (docs/specs/RL-4.md, TUI): keys `⏎`, `d`, `u`, the cursor over offers, then debriefs, then decided
// entries, the status texts and the badge. Nothing here talks to a daemon, tmux or `claude`.

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { plainText, VtScreen } from "../../../test/helpers/vt-screen.ts";
import { DaemonHttpError, type DaemonClient } from "../client.ts";
import { LoginCancelled } from "../login.ts";
import type { Session } from "../../protocol/index.ts";
import type { Runner } from "../../mux/index.ts";
import type { startFolderSession } from "../new-session.ts";
import { aideAskError, jump, LOGIN_NOT_PICKED_UP, OLD_AIDE_DAEMON, runTui, type TuiOptions, type TuiUpgradeResult } from "./tui.ts";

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
  /** RL-59 T1: what the screen shows now. */
  screen(): string;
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
  // RL-59 T1: the screen layer writes changed lines only; `since` reads the screen as it is now, then the text written.
  const vt = new VtScreen(() => ({ width: Number(out.columns ?? 80), height: Number(out.rows ?? 24) }));
  const saved = { isTTY: out.isTTY, columns: out.columns, rows: out.rows };
  const stdinDesc = Object.getOwnPropertyDescriptor(process, "stdin");
  Object.defineProperty(process, "stdin", { configurable: true, get: () => input });
  out.isTTY = true;
  out.columns = 160;
  out.rows = 40;
  const wr = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
    const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    frames.push(text);
    vt.write(text);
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
  return {
    input,
    frames,
    since: () => `${vt.text()}\n${plainText(frames.slice(from).join(""))}`,
    screen: () => vt.text(),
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
/** RL-59 T4: the RL-45 prompt and notice on the hint line, as with the `aide` setting `off` (the aide line has its own tests in layouts.test.ts). */
const LEGACY_AIDE: Partial<TuiOptions> = { settings: { aide: "off" } };

async function start(f: Fake, extra: Partial<TuiOptions> = {}): Promise<{ t: Term; stop: () => Promise<void> }> {
  const t = fakeTerminal();
  const done = runTui(f.client, { header: "mesh test", env: {}, ...extra });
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
    await t.press("O");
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
    await t.press("O");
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
    await t.press("O");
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
    await t.press("O");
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
    await t.press("O");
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
    await t.press("O");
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
    // RL-59 T3: offers and debriefs are FOR YOU rows; RL-62 REQ-62-8: the header counts each apart.
    expect(text).toContain("decide (0) · offers (1) · debriefs (1)");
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
    expect(text2).toContain("decide (0) · offers (1) · debriefs (0)");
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
    expect(closed).toContain("NEEDS YOU · DECIDE (");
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
    for (const k of ["O", "p", "m", "g"]) {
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
    // RL-59 T1: the screen layer's reset (\x1b[0m) on a full repaint is not colour.
    // eslint-disable-next-line no-control-regex -- colour codes
    expect(raw).not.toMatch(/\x1b\[(?!0?m)[0-9;]*m/);
    // With colour (no NO_COLOR) the same TUI paints.
    const c = await startUpdate({ version: "0.1.50", update: upd() });
    const painted = c.t.frames.join("");
    await c.stop();
    expect(painted).toContain(`\x1b[32m\x1b[1m${AVAILABLE}`);
    const d = await startUpdate({ version: "0.1.50", update: upd() }, { env: { TERM: "dumb" } });
    const dumb = d.t.frames.join("");
    await d.stop();
    expect(dumb).toContain(AVAILABLE);
    // eslint-disable-next-line no-control-regex -- colour codes (RL-59 T1: the screen layer's reset is not colour)
    expect(dumb).not.toMatch(/\x1b\[(?!0?m)[0-9;]*m/);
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
    // RL-62 REQ-62-5: `l log in` is a prefix of the hint line.
    expect(first).toContain("l log in · ⏎ jump");
    // The notice and its key work on the panels too.
    await s.t.press("O");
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
    expect(back).toContain("l log in · ⏎ jump");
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
    // RL-59 T1: the screen layer clears the screen itself (\x1b[2J); the user's name never carries it.
    expect(raw).not.toContain("ann\x1b[2J");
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

describe("RL-39: x kills a suspended or idle session after a y; X any", () => {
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
    expect(f.calls.filter((c) => c.name === "kill").map((c) => c.args)).toEqual([["s1", "idle"]]);
    expect(text).toContain("killed twin-9b");
  });

  it("x kills an idle session after a y", async () => {
    const f = fakeClient({ sessions: [{ ...stale, suspended: undefined }] });
    const { t, stop } = await start(f);
    t.mark();
    await t.press("x");
    const asked = t.since();
    await t.press("y");
    await sleep(80);
    await stop();
    expect(asked).toContain("Kill twin-9b (pid 4242, idle, last active 3d ago)?");
    expect(f.calls.filter((c) => c.name === "kill").map((c) => c.args)).toEqual([["s1", "idle"]]);
  });

  it("x refuses a working session and names X; X kills it after a y", async () => {
    const f = fakeClient({ sessions: [{ ...stale, suspended: undefined, state: "working" }] });
    const { t, stop } = await start(f);
    t.mark();
    await t.press("x", "y");
    const refused = t.since();
    expect(count(f, "kill")).toBe(0);
    t.mark();
    await t.press("X");
    const asked = t.since();
    await t.press("y");
    await sleep(80);
    await stop();
    expect(refused).toContain("x kills an idle or suspended session; twin-9b is working · X kills it anyway (asks)");
    expect(asked).toContain("Kill twin-9b (pid 4242, working,");
    expect(f.calls.filter((c) => c.name === "kill").map((c) => c.args)).toEqual([["s1", "any"]]);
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

// RL-54 AC-5 (REQ-WATCH-4): Enter on a headless run's `print` session opens the read-only watch view
// (docs/specs/RL-54.md, The TUI and the CLI).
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

// RL-49 AC-10 (docs/specs/RL-49.md REQ-TS-6): why the jump failed, with the `runner` parameter of
// `jump`. Written from docs/specs/RL-49.md only, blind to the implementation.
describe("RL-49 AC-10 why the jump failed", () => {
  // A socket path where no tmux server runs: before RL-49 the jump ignores the runner and must reach no real server.
  const SOCK49 = "/nonexistent/mesh-rl49/tmux.sock";
  const base = { sid: "s49", claudeSessionIds: ["c49"], pid: 4949, cwd: "/w", kind: "interactive", pane: "%7", state: "idle", quiet: false, startedAt: 0, lastEventAt: 0, turns: 0, humanPrompts: 0, seenByReconciler: true } as Session;
  /** A fake tmux whose `switch-client` exits 1 with `stderr`; records each call. */
  const failing = (stderr: string) => {
    const calls: string[][] = [];
    const runner = async (cmd: string, args: readonly string[]) => {
      calls.push([cmd, ...args]);
      return args.includes("switch-client") ? { code: 1, stdout: "", stderr: `${stderr}\n` } : { code: 0, stdout: "", stderr: "" };
    };
    return { calls, runner };
  };
  const jump5 = jump as unknown as (s: Session, env: Record<string, string | undefined>, b?: () => void, a?: () => void, runner?: unknown) => Promise<{ ok: boolean; message: string }>;

  it("RL-49 AC-10 no current client: the attach commands, without and with a tmuxSocket", async () => {
    const t = failing("no current client");
    const r = await jump5(base, { TMUX: `${SOCK49},1,0` }, undefined, undefined, t.runner);
    expect(t.calls.some((c) => c.includes("switch-client")), "the jump runs through the given runner").toBe(true);
    expect(r.ok).toBe(false);
    expect(r.message).toBe("could not switch to %7: no tmux client shows this list; attach first (tmux attach), or run: tmux attach -t %7");
    const t2 = failing("no current client");
    const r2 = await jump5({ ...base, tmuxSocket: SOCK49 } as Session, { TMUX: `${SOCK49},1,0` }, undefined, undefined, t2.runner);
    expect(r2.message).toBe(`could not switch to %7: no tmux client shows this list; attach first (tmux -S ${SOCK49} attach), or run: tmux -S ${SOCK49} attach -t %7`);
  });

  it("RL-49 AC-10 no current client on the aide's session names mesh aide", async () => {
    const want = `could not switch to %7: no tmux client shows this list; attach first (tmux -S ${SOCK49} attach), or run: mesh aide`;
    const role = await jump5({ ...base, tmuxSocket: SOCK49, role: "aide" } as Session, { TMUX: `${SOCK49},1,0` }, undefined, undefined, failing("no current client").runner);
    expect(role.message).toBe(want);
    const starting = await jump5({ ...base, tmuxSocket: SOCK49, launching: true, name: "aide" } as Session, { TMUX: `${SOCK49},1,0` }, undefined, undefined, failing("no current client").runner);
    expect(starting.message).toBe(want);
  });

  it("RL-49 AC-10 another stderr: could not switch to <pane> (tmux: <stderr>)", async () => {
    const r = await jump5(base, { TMUX: `${SOCK49},1,0` }, undefined, undefined, failing("can't find pane: %7").runner);
    expect(r.ok).toBe(false);
    expect(r.message).toBe("could not switch to %7 (tmux: can't find pane: %7)");
  });
});

// ---------------------------------------------------------------------------------------------
// RL-45 (docs/specs/RL-45.md REQ-TU-2 to REQ-TU-6): `t`, `T`, the panel, the header, the notice and
// the AIDE group, against a fake DaemonClient that answers with the shapes of REQ-AS-9 and REQ-TU-1.

const PGUP = "\x1b[5~";
const ESC = "\x1b";
const aideRow = { sid: "aide-1", claudeSessionIds: ["c-aide"], pid: 5150, cwd: "/w/notes", kind: "interactive", pane: "%9", state: "idle", quiet: false, startedAt: 0, lastEventAt: NOW - 60_000, turns: 2, humanPrompts: 0, seenByReconciler: true, name: "aide" } as Session;

interface AideFake extends Fake {
  /** The next replies of `aide()`; the last one stays. */
  view: Record<string, unknown>;
  turns: unknown[];
  notes: { instructions: unknown[]; notes: unknown[] };
}

function aideFake(o: { view?: Record<string, unknown>; aide?: () => Promise<unknown>; ask?: () => Promise<unknown>; sessions?: Session[]; aideSids?: string[]; turns?: unknown[] } = {}): AideFake {
  const f = fakeClient({ sessions: o.sessions ?? [] }) as AideFake;
  f.view = o.view ?? { enabled: true, state: "idle", sid: "aide-1", pane: "%9", turnsToday: 1, packs: [], openProposals: 0 };
  f.turns = o.turns ?? [{ id: 1, at: NOW - 60_000, origin: "person", source: "tui", question: "what is on me", answer: "two reviews", state: "answered", views: ["read:attention"] }];
  f.notes = { instructions: [{ id: 4, op: "instruct", text: "Answer in short lines and name the step id first, always.", at: NOW - 120_000, from: "person", state: "pending" }], notes: [] };
  const rec =
    (name: string, fn: (...a: unknown[]) => Promise<unknown>) =>
    async (...a: unknown[]) => {
      f.calls.push({ name, args: a });
      return fn(...a);
    };
  const sessionsReply = async () => ({ sessions: o.sessions ?? [], messages: [], ...(o.aideSids ? { aide: o.aideSids } : {}) });
  Object.assign(f.client, {
    sessions: rec("sessions", sessionsReply),
    reconcile: rec("reconcile", sessionsReply),
    aide: rec("aide", o.aide ?? (async () => f.view)),
    aideAsk: rec("aideAsk", o.ask ?? (async () => ({ turn: 2, origin: "person", queued: true }))),
    aideTurns: rec("aideTurns", async () => ({ turns: f.turns })),
    aideNotes: rec("aideNotes", async () => f.notes),
    aideStart: rec("aideStart", async () => ({ state: "starting" })),
    instructionDecide: rec("instructionDecide", async (id: unknown, d: unknown) => ({ instruction: { ...(f.notes.instructions[0] as object), id }, result: d === "keep" ? "kept" : "rejected" })),
  });
  return f;
}
const argsOf = (f: Fake, name: string) => f.calls.filter((c) => c.name === name).map((c) => c.args);

describe("RL-45 AC-8 t asks the aide", () => {
  beforeEach(() => {
    restore = [];
  });

  it("t opens 'ask aide: '; Enter posts the trimmed text with source tui", async () => {
    const f = aideFake();
    const { t, stop } = await start(f, LEGACY_AIDE);
    t.mark();
    await t.press("t");
    const opened = t.since();
    await t.press(" what is on me ", ENTER);
    await sleep(80);
    const text = t.since();
    await stop();
    expect(opened).toContain("ask aide: ▌");
    expect(argsOf(f, "aideAsk")).toEqual([["what is on me", "tui"]]);
    expect(text).toContain("asked the aide (queued)");
  });

  it("t opens the prompt on the panels o, p, m, g and T", async () => {
    const f = aideFake();
    const { t, stop } = await start(f);
    const seen: boolean[] = [];
    for (const panel of ["O", "p", "m", "g", "T"]) {
      await t.press(panel);
      await sleep(60);
      t.mark();
      await t.press("t");
      seen.push(t.since().includes("ask aide: ▌"));
      await t.press(ESC, panel);
    }
    await stop();
    expect(seen).toEqual([true, true, true, true, true]);
    expect(count(f, "aideAsk")).toBe(0);
  });

  it("t while the aide is stopped or down starts it and opens the prompt; while it runs, no start", async () => {
    const seen: { state: string; prompt: boolean; starts: number; text: string }[] = [];
    for (const state of ["stopped", "down", "idle"]) {
      const f = aideFake({ view: { enabled: true, state, turnsToday: 0, packs: [], openProposals: 0 } });
      const { t, stop } = await start(f);
      await sleep(60);
      t.mark();
      await t.press("t");
      await sleep(80);
      const text = t.since();
      // Esc closes the prompt, so the q of stop() quits.
      await t.press(ESC);
      await stop();
      seen.push({ state, prompt: text.includes("▌"), starts: count(f, "aideStart"), text });
    }
    expect(seen.map((x) => [x.state, x.prompt, x.starts])).toEqual([
      ["stopped", true, 1],
      ["down", true, 1],
      ["idle", true, 0],
    ]);
    expect(seen[0]?.text).toContain("aide starting");
  });

  it("t while the aide is off starts nothing", async () => {
    const f = aideFake({ view: { enabled: false, state: "off", turnsToday: 0, packs: [], openProposals: 0 } });
    const { t, stop } = await start(f, LEGACY_AIDE);
    await sleep(60);
    await t.press("t");
    await sleep(60);
    // Esc closes the prompt (RL-67: it opens for @repo), so the q of stop() quits.
    await t.press(ESC);
    await stop();
    expect(count(f, "aideStart")).toBe(0);
  });

  it("Esc and Ctrl+C cancel; an empty value makes no call; a delivered ask says so", async () => {
    const f = aideFake({ ask: async () => ({ turn: 3, origin: "person", queued: false }) });
    const { t, stop } = await start(f, LEGACY_AIDE);
    await t.press("t", "abc", ESC, "t", "abc", "\x03", "t", "   ", ENTER);
    await sleep(60);
    expect(count(f, "aideAsk")).toBe(0);
    t.mark();
    await t.press("t", "hi", ENTER);
    await sleep(80);
    const text = t.since();
    await stop();
    expect(count(f, "aideAsk")).toBe(1);
    expect(text).toContain("asked the aide");
    expect(text).not.toContain("asked the aide (queued)");
  });

  it("a paste keeps its line breaks (RL-67 REQ-DP-5) and drops \\x1b; a tab is a space; the value stops at 4000 characters", async () => {
    // RL-59 WP1: the TUI turns bracketed paste on, so a paste arrives wrapped and reaches the prompt as one key.
    const f = aideFake();
    const { t, stop } = await start(f);
    await t.press("t", "\x1b[200~ab\rc\x1bd\te\x1b[201~", "\x1b[A", ENTER);
    await sleep(60);
    await t.press("t", `\x1b[200~${"x".repeat(4100)}\x1b[201~`, ENTER);
    await sleep(80);
    await stop();
    const asks = argsOf(f, "aideAsk");
    expect(asks[0]).toEqual(["ab\ncd e", "tui"]);
    expect((asks[1]?.[0] as string).length).toBe(4000);
  });

  it("with the aide off: t says how to turn it on and asks nothing (RL-67: the prompt takes @repo)", async () => {
    const f = aideFake({ view: { enabled: false, state: "off", turnsToday: 0, packs: [], openProposals: 0 } });
    const { t, stop } = await start(f);
    t.mark();
    await t.press("t", "x", ENTER);
    const text = t.since();
    await t.press(ESC);
    await stop();
    expect(text).toContain("the aide is off; turn it on: mesh setup --aide on");
    expect(text).not.toContain("ask aide: ");
    expect(count(f, "aideAsk")).toBe(0);
  });

  it("refusals: 409 aide-off, 404 with no code on the post, any other error", async () => {
    const errors = [new DaemonHttpError(409, "the aide is off", { error: "the aide is off", code: "aide-off" }), new DaemonHttpError(404, "daemon returned 404", {}), new DaemonHttpError(429, "too many asks", { error: "too many asks", code: "ask-rate" })];
    const f = aideFake({
      ask: async () => {
        throw errors.shift();
      },
    });
    const { t, stop } = await start(f);
    t.mark();
    for (let i = 0; i < 3; i++) {
      await t.press("t", "hi", ENTER);
      await sleep(60);
    }
    const text = t.since();
    await stop();
    expect(text).toContain("the aide is off; turn it on: mesh setup --aide on");
    expect(text).toContain("this daemon is older than the aide session; restart it: mesh upgrade --restart");
    expect(text).toContain("too many asks");
  });
});

describe("RL-67 the direct form in the t prompt", () => {
  beforeEach(() => {
    restore = [];
  });
  const REPO = (name: string) => ({ name, dir: `/h/src/${name}`, repo: { id: `git.example/team/${name}`, name }, branch: "main", worktree: false, depth: 1 });
  const REPLY = { id: 12, targets: [{ name: "payments-api", state: "queued" }] };
  function directFake(o: { dispatch?: (req: { confirmed?: boolean }) => Promise<unknown>; repos?: () => Promise<unknown>; off?: boolean; dispatches?: unknown[] } = {}) {
    const f = aideFake(o.off ? { view: { enabled: false, state: "off", turnsToday: 0, packs: [], openProposals: 0 } } : {});
    const rec = (name: string, fn: (...a: never[]) => Promise<unknown>) => async (...a: unknown[]) => {
      f.calls.push({ name, args: a });
      return fn(...(a as never[]));
    };
    Object.assign(f.client, {
      dispatchRepos: rec("dispatchRepos", o.repos ?? (async () => ({ roots: ["/h/src"], repos: [REPO("payments-api"), REPO("web")] }))),
      dispatch: rec("dispatch", o.dispatch ?? (async () => REPLY)),
      status: rec("status", async () => ({ hub: "ok", version: "test", ...(o.dispatches ? { dispatches: o.dispatches } : {}) })),
    });
    return f;
  }
  const ENV = { PATH: "/person/bin", TMUX: "/tmp/s,1,0", HOME: "/h" };

  it("@repo, Tab, the preview, Enter: one dispatch with the terminal's PATH and tmux server; no aide turn", async () => {
    for (const extra of [{}, LEGACY_AIDE]) {
      const f = directFake();
      const { t, stop } = await start(f, { env: ENV, ...extra });
      await t.press("t", "@", "pay");
      await sleep(60);
      expect(t.screen()).toContain("Tab completes: payments-api");
      await t.press("\t");
      expect(t.screen()).toContain("new session in ~/src/payments-api (main)");
      await t.press(" add a CSV export");
      expect(t.screen()).toContain("@payments-api add a CSV export▌");
      await t.press(ENTER);
      await sleep(80);
      const text = t.screen();
      await stop();
      expect(argsOf(f, "dispatch")).toEqual([[{ targets: [{ dir: "/h/src/payments-api" }], text: "add a CSV export", path: "/person/bin", tmuxSocket: "/tmp/s" }]]);
      expect(text).toContain("d12 sent to payments-api");
      expect(count(f, "aideAsk")).toBe(0);
      expect(count(f, "dispatchRepos")).toBe(1);
      for (const r of restore.splice(0).reverse()) r();
    }
  });

  it("a pasted text keeps its lines; the prompt shows them as ↵", async () => {
    const f = directFake();
    const { t, stop } = await start(f, { env: ENV });
    await t.press("t", "@web ", "\x1b[200~one\r\n- two\nthree\x1b[201~");
    expect(t.screen()).toContain("@web one↵ - two↵ three▌");
    await t.press(ENTER);
    await sleep(60);
    await stop();
    expect(argsOf(f, "dispatch")[0]?.[0]).toMatchObject({ text: "one\n- two\nthree" });
  });

  it("works with the aide off, also on a panel; a question then says how to turn it on and keeps the text", async () => {
    const f = directFake({ off: true });
    const { t, stop } = await start(f, { env: ENV });
    await t.press("t", "what is up", ENTER);
    expect(t.screen()).toContain("the aide is off; turn it on");
    expect(t.screen()).toContain("what is up▌");
    await t.press(ESC, "p");
    await sleep(60);
    await t.press("t", ...Array.from({ length: 10 }, () => "\x7f"), "@web go");
    await sleep(60);
    expect(t.screen()).toContain("send to: @web go▌");
    expect(t.screen()).toContain("new session in ~/src/web (main)");
    await t.press(ENTER);
    await sleep(60);
    await stop();
    expect(count(f, "aideAsk")).toBe(0);
    expect(count(f, "aideStart")).toBe(0);
    expect(argsOf(f, "dispatch")).toHaveLength(1);
  });

  it("REQ-DP-4: the daemon's reasons ask for a y; another key sends nothing and t brings the text back", async () => {
    const f = directFake({
      dispatch: async (req) => {
        if (req.confirmed) return REPLY;
        throw new DaemonHttpError(409, "4 targets", { error: "4 targets", code: "dispatch-confirm" });
      },
    });
    const { t, stop } = await start(f, { env: ENV });
    await t.press("t", "@web go", ENTER);
    await sleep(60);
    expect(t.screen()).toContain("4 targets. Send? y sends");
    await t.press("n");
    expect(argsOf(f, "dispatch")).toHaveLength(1);
    await t.press("t");
    expect(t.screen()).toContain("@web go▌");
    await t.press(ENTER);
    await sleep(60);
    await t.press("y");
    await sleep(60);
    await stop();
    expect(argsOf(f, "dispatch")).toHaveLength(3);
    expect(argsOf(f, "dispatch")[2]?.[0]).toMatchObject({ confirmed: true, text: "go" });
  });

  it("an unknown repo keeps the prompt open; an older daemon is named", async () => {
    const f = directFake();
    const { t, stop } = await start(f, { env: ENV });
    await t.press("t", "@nope go");
    await sleep(60);
    await t.press(ENTER);
    expect(t.screen()).toContain('no repo named "nope"');
    expect(t.screen()).toContain("@nope go▌");
    await t.press(ESC);
    await stop();
    expect(count(f, "dispatch")).toBe(0);
    for (const r of restore.splice(0).reverse()) r();
    const old = directFake({ repos: async () => Promise.reject(new DaemonHttpError(404, "not found", {})) });
    const s = await start(old, { env: ENV });
    await s.t.press("t", "@web go");
    await sleep(60);
    expect(s.t.screen()).toContain("this daemon is older than @repo");
    await s.t.press(ESC);
    await s.stop();
  });

  it("REQ-DP-16: the list shows one line per open dispatch", async () => {
    const f = directFake({ dispatches: [{ id: 12, at: NOW, targets: [{ name: "web", state: "working" }, { name: "infra", state: "queued", reason: "trust question" }] }] });
    const { t, stop } = await start(f, { env: ENV });
    await sleep(60);
    const text = t.screen();
    await stop();
    expect(text).toContain("d12: 1 of 2 working · infra: trust question");
  });
});

describe("RL-45 AC-9 T, the aide panel", () => {
  beforeEach(() => {
    restore = [];
  });

  it("T opens the panel and T closes it; o closes it too", async () => {
    const f = aideFake();
    const { t, stop } = await start(f);
    t.mark();
    await t.press("T");
    await sleep(80);
    const open = t.since();
    t.mark();
    await t.press("T");
    const closed = t.since();
    await t.press("T");
    await sleep(60);
    t.mark();
    await t.press("O");
    await sleep(60);
    const offersText = t.since();
    await stop();
    expect(open).toContain("AIDE idle · today: 1 turns · notes 0.0k · packs: none");
    expect(open).toContain("PENDING INSTRUCTIONS (1)");
    expect(open).toContain("#1 ");
    expect(open).toContain("two reviews");
    expect(open).toContain("t ask · ↑↓ select · j/k scroll · ⏎ jump or decide · T back");
    expect(closed).not.toContain("TURNS");
    expect(offersText).toContain("ASSIGNED TO YOU");
    expect(offersText).not.toContain("TURNS");
    expect(count(f, "aideTurns")).toBeGreaterThan(0);
    expect(argsOf(f, "aideTurns")[0]).toEqual([{ limit: 10 }]);
  });

  it("j and k scroll the turn text; PgUp pages", async () => {
    const long = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join("\n");
    const f = aideFake({ turns: [{ id: 1, at: NOW, origin: "person", question: "first question", answer: long, state: "answered", views: [] }] });
    const { t, stop } = await start(f);
    await t.press("T");
    await sleep(80);
    const frame = () => t.frames.at(-1) ?? "";
    const atEnd = frame();
    await t.press("k");
    const up1 = frame();
    await t.press("j");
    const back = frame();
    await t.press(PGUP, PGUP, PGUP);
    const top = frame();
    await stop();
    expect(atEnd).toContain("line 60");
    expect(atEnd).not.toContain("first question");
    expect(up1).not.toContain("line 60");
    expect(up1).toContain("line 59");
    expect(back).toContain("line 60");
    expect(top).toContain("first question");
  });

  it("↓ then Enter shows the confirm line with the full text; y keeps, n rejects, another key does neither", async () => {
    const f = aideFake();
    const { t, stop } = await start(f);
    await t.press("T");
    await sleep(80);
    t.mark();
    await t.press(DOWN, ENTER);
    const asked = t.since().replace(/\s+/g, " ");
    await t.press("x");
    const cancelled = t.since();
    await t.press(ENTER, "y");
    await sleep(60);
    const kept = t.since();
    await t.press(ENTER, "n");
    await sleep(60);
    await stop();
    expect(asked).toContain('Keep standing instruction i4: "Answer in short lines and name the step id first, always."?');
    expect(asked).toContain("from a person turn) y keep · n reject · any other key cancels");
    expect(cancelled).toContain("not decided: i4");
    expect(kept).toContain("i4 kept");
    expect(argsOf(f, "instructionDecide")).toEqual([
      [4, "keep"],
      [4, "reject"],
    ]);
  });
});

describe("RL-45-diff-tui r1: the confirm line, the turns route, the role and the error texts", () => {
  beforeEach(() => {
    restore = [];
  });

  const decideTooLong = async (text: string, columns: number) => {
    const f = aideFake();
    f.notes = { instructions: [{ id: 4, op: "instruct", text, at: NOW - 120_000, from: "agent", state: "pending" }], notes: [] };
    const { t, stop } = await start(f);
    (process.stdout as unknown as { columns: number }).columns = columns;
    await t.press("T");
    await sleep(80);
    t.mark();
    await t.press(DOWN, ENTER);
    const asked = t.since().replace(/\s+/g, " ");
    t.mark();
    await t.press("y");
    await sleep(60);
    const pressedY = t.since();
    await t.press(ENTER, "n");
    await sleep(60);
    await stop();
    return { f, asked, pressedY };
  };

  it("M1: 300 wide characters at 80 columns do not fit; y decides nothing, n still rejects", async () => {
    const { f, asked, pressedY } = await decideTooLong("漢".repeat(300), 80);
    expect(asked).toContain("the text does not fit; enlarge the terminal or run: mesh aide notes --confirm i4");
    expect(asked).not.toContain("y keep");
    expect(pressedY).toContain("not decided: i4; the text does not fit");
    expect(argsOf(f, "instructionDecide")).toEqual([[4, "reject"]]);
  });

  it("M1: 300 characters in words at 60 columns do not fit; y decides nothing", async () => {
    const { f, pressedY } = await decideTooLong("word ".repeat(60).trim(), 60);
    expect(pressedY).toContain("not decided: i4; the text does not fit");
    expect(argsOf(f, "instructionDecide")).toEqual([[4, "reject"]]);
  });

  it("N3: a daemon without the turns route says so once and shows no turn", async () => {
    const f = aideFake();
    Object.assign(f.client, {
      aideTurns: async () => {
        throw new DaemonHttpError(404, "not found", { error: "not found" });
      },
    });
    const { t, stop } = await start(f);
    t.mark();
    await t.press("T");
    await sleep(80);
    const text = t.since();
    await stop();
    expect(text).toContain(OLD_AIDE_DAEMON);
    expect(text).not.toContain("not found");
    expect(text).toContain("No questions yet. Press t to ask.");
  });

  it("N4: the top line finds the aide by role when aide() gives no sid", async () => {
    for (const sessions of [{ sessions: [{ ...aideRow, role: "aide" } as Session] }, { sessions: [aideRow], aideSids: ["aide-1"] }]) {
      const f = aideFake({ ...sessions, view: { enabled: true, state: "idle", turnsToday: 1, packs: [], openProposals: 0 } });
      const { t, stop } = await start(f);
      await t.press("T");
      await sleep(60);
      t.mark();
      await t.press(ENTER);
      const top = t.since();
      await stop();
      expect(top).toContain("switch-client -t %9");
    }
  });

  it("N2: a daemon error text is cleaned before the status line shows it", async () => {
    expect(aideAskError(new DaemonHttpError(409, "the aide is down: \x1b[2Jcrash\x07ed\nagain", { error: "aide-down", code: "aide-down" }))).toBe("the aide is down: crashed again");
    const f = aideFake();
    Object.assign(f.client, {
      instructionDecide: async () => {
        throw new Error("refused\x1b]0;x\x07 now");
      },
    });
    const { t, stop } = await start(f);
    await t.press("T");
    await sleep(80);
    t.mark();
    await t.press(DOWN, ENTER, "n");
    await sleep(60);
    const raw = t.frames.join("");
    await stop();
    expect(raw).toContain("refused now");
    expect(raw).not.toContain("\x1b]0;x");
  });
});

describe("RL-45-diff-tui r2: a short terminal, the old turns route, a failed turns read, the dim header", () => {
  beforeEach(() => {
    restore = [];
  });

  it("N2: a confirm line taller than the terminal: y decides nothing, n still rejects", async () => {
    const f = aideFake();
    f.notes = { instructions: [{ id: 4, op: "instruct", text: "word ".repeat(60).trim(), at: NOW - 120_000, from: "agent", state: "pending" }], notes: [] };
    const { t, stop } = await start(f);
    const out = process.stdout as unknown as { columns: number; rows: number };
    out.columns = 80;
    out.rows = 5;
    await t.press("T");
    await sleep(80);
    t.mark();
    await t.press(DOWN, ENTER);
    const asked = t.since().replace(/\s+/g, " ");
    t.mark();
    await t.press("y");
    await sleep(60);
    const pressedY = t.since();
    await t.press(ENTER, "n");
    await sleep(60);
    await stop();
    expect(asked).toContain("Keep standing instruction i4");
    expect(asked).not.toContain("y keep");
    expect(pressedY).toContain("not decided: i4; the text does not fit");
    expect(argsOf(f, "instructionDecide")).toEqual([[4, "reject"]]);
  });

  it("N3: the old-daemon text of the turns route is set once; a later status stays", async () => {
    const f = aideFake();
    Object.assign(f.client, {
      aideTurns: async () => {
        throw new DaemonHttpError(404, "not found", { error: "not found" });
      },
    });
    const { t, stop } = await start(f);
    await t.press("T");
    await sleep(80);
    // The decide reads the turns again, after it sets its status.
    await t.press(DOWN, ENTER, "n");
    await sleep(80);
    const last = t.frames.at(-1) ?? "";
    await stop();
    expect(argsOf(f, "instructionDecide")).toEqual([[4, "reject"]]);
    expect(last).toContain("i4 rejected");
    expect(last).not.toContain(OLD_AIDE_DAEMON);
  });

  it("N3: a failed turns read removes the turns of an earlier read", async () => {
    const f = aideFake();
    let fail = false;
    Object.assign(f.client, {
      aideTurns: async () => {
        if (fail) throw new Error("the daemon is busy");
        return { turns: f.turns };
      },
    });
    const { t, stop } = await start(f);
    await t.press("T");
    await sleep(80);
    // RL-59 T1: the screen layer writes changed lines only; read the screen.
    const before = t.screen();
    fail = true;
    await t.press(DOWN, ENTER, "n");
    await sleep(80);
    const after = t.screen();
    await stop();
    expect(before).toContain("two reviews");
    expect(after).toContain("the daemon is busy");
    expect(after).not.toContain("two reviews");
    expect(after).toContain("No questions yet. Press t to ask.");
  });

  it("N3: the o panel's header has the dim aide part with colour", async () => {
    const f = aideFake({ view: { enabled: true, state: "idle", turnsToday: 0, packs: [], openProposals: 0 } });
    const { t, stop } = await start(f);
    await t.press("O");
    await sleep(80);
    const last = t.frames.at(-1) ?? "";
    await stop();
    // RL-62 REQ-62-8: the aide's state, no `aide N`.
    expect(last).toContain("\x1b[2m · aide idle");
  });
});

describe("RL-45 AC-10 header and notice", () => {
  beforeEach(() => {
    restore = [];
  });

  it("the header shows the running turn, down, or the open proposals; the hints name t and T", async () => {
    const f = aideFake({ view: { enabled: true, state: "working", turnsToday: 1, packs: [], openProposals: 0, turn: { id: 2, startedAt: Date.now() - 3_000 } } });
    const { t, stop } = await start(f);
    (process.stdout as unknown as { columns: number }).columns = 240;
    t.mark();
    process.stdout.emit("resize");
    await sleep(80);
    const working = t.since();
    f.view = { enabled: true, state: "down", reason: "crashed 4 times", turnsToday: 1, packs: [], openProposals: 0 };
    await t.press("T");
    await sleep(80);
    t.mark();
    await t.press("T");
    const down = t.since();
    f.view = { enabled: true, state: "idle", turnsToday: 1, packs: [], openProposals: 0 };
    await t.press("T");
    await sleep(80);
    t.mark();
    await t.press("T");
    const idle = t.since();
    await stop();
    // RL-62: the aide line says it (the list's header does not while the line shows); no `t` on the hint line.
    expect(working).toMatch(/aide working [34]s/);
    expect(working).not.toContain("t ask aide");
    expect(down).toContain("aide down");
    expect(idle).toContain("aide idle");
  });

  it("no aide: header and hints as before", async () => {
    const f = aideFake({ view: { enabled: false, state: "off", turnsToday: 0, packs: [], openProposals: 0 } });
    const { t, stop } = await start(f);
    await sleep(80);
    const text = t.since();
    await stop();
    expect(text).not.toContain("aide");
  });

  it("the notice shows when lastTurn turns answered with the panel closed, for 10 s; not at the baseline; not with the panel open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    const f = aideFake({ view: { enabled: true, state: "idle", turnsToday: 1, packs: [], openProposals: 0, lastTurn: { id: 1, state: "answered", endedAt: NOW } } });
    const { t, stop } = await start(f, LEGACY_AIDE);
    await sleep(80);
    const baseline = t.since();
    // Closed panel: read every 5 s.
    const reads0 = count(f, "aide");
    f.view = { ...f.view, lastTurn: { id: 2, state: "answered", endedAt: NOW } };
    t.mark();
    await vi.advanceTimersByTimeAsync(5_000);
    await sleep(60);
    const shown = t.since();
    const reads1 = count(f, "aide");
    t.mark();
    await vi.advanceTimersByTimeAsync(10_500);
    await sleep(60);
    const later = t.frames.at(-1) ?? "";
    // With the panel open, a new answer shows no notice, also after it closes.
    await t.press("T");
    await sleep(60);
    f.view = { ...f.view, lastTurn: { id: 3, state: "answered", endedAt: NOW } };
    await vi.advanceTimersByTimeAsync(1_500);
    await sleep(60);
    t.mark();
    await t.press("T");
    const afterPanel = t.since();
    await stop();
    expect(baseline).not.toContain("aide answered (T)");
    expect(reads1 - reads0).toBe(1);
    expect(shown).toContain("aide answered (T)");
    expect(later).not.toContain("aide answered (T)");
    expect(afterPanel).not.toContain("aide answered (T)");
  });
});

describe("RL-45 AC-11 AC-13 AC-14 the AIDE row, keys that do nothing, an older daemon", () => {
  beforeEach(() => {
    restore = [];
  });

  it("AC-14: the aide is listed first under AIDE (1) by SessionsResponse.aide", async () => {
    const other = { ...aideRow, sid: "s2", name: "worker", pane: "%2", state: "needs_you", needs: "permission" } as Session;
    const f = aideFake({ sessions: [other, aideRow], aideSids: ["aide-1"] });
    const { t, stop } = await start(f);
    await sleep(80);
    const text = t.since();
    await stop();
    expect(text).toContain("AIDE (1)");
    expect(text.indexOf("AIDE (1)")).toBeLessThan(text.indexOf("NEEDS YOU · SESSIONS (1)"));
  });

  it("AC-11: Enter on the aide's row and on the panel's top line jump to the role session; a suspended aide gives suspendedText", async () => {
    const f = aideFake({ sessions: [{ ...aideRow, role: "aide" } as Session] });
    const { t, stop } = await start(f);
    await sleep(80);
    t.mark();
    await t.press(ENTER);
    const row = t.since();
    await t.press("T");
    await sleep(60);
    t.mark();
    await t.press(ENTER);
    const top = t.since();
    await stop();
    expect(row).toContain("switch-client -t %9");
    expect(top).toContain("switch-client -t %9");

    const g = aideFake({ sessions: [{ ...aideRow, role: "aide", suspended: true } as Session] });
    const s2 = await start(g);
    await s2.t.press("T");
    await sleep(60);
    s2.t.mark();
    await s2.t.press(ENTER);
    const suspended = s2.t.since();
    await s2.stop();
    expect(suspended).toContain("this session is suspended (Ctrl+Z) in pane %9");
  });

  it("the top line with no live aide says its state", async () => {
    const f = aideFake({ view: { enabled: true, state: "stopped", turnsToday: 0, packs: [], openProposals: 0 } });
    const { t, stop } = await start(f);
    await t.press("T");
    await sleep(60);
    t.mark();
    await t.press(ENTER);
    const text = t.since();
    await stop();
    expect(text).toContain("the aide is stopped");
  });

  it("AC-13: t and T do nothing while a prompt, the picker or a confirm line is open", async () => {
    const stale = { ...aideRow, sid: "s1", name: "twin", suspended: true } as Session;
    const f = aideFake({ sessions: [stale] });
    const { t, stop } = await start(f, LEGACY_AIDE);
    // The say prompt takes t and T as text, each typed as its own key.
    t.mark();
    await t.press("s", "t", "T");
    const sayText = t.since();
    await t.press(ESC);
    // The ask prompt takes them as text too.
    t.mark();
    await t.press("t", "t", "T");
    const askText = t.since();
    await t.press(ESC);
    // The picker: t and T are not its keys.
    await t.press("c");
    t.mark();
    await t.press("t", "T");
    const picker = t.since();
    await t.press(ESC);
    // The kill confirm: t cancels it, as any key but y.
    await t.press("x");
    t.mark();
    await t.press("t");
    const confirmText = t.since();
    await stop();
    expect(sayText).toContain("say to twin: tT▌");
    expect(sayText).not.toContain("ask aide: ");
    expect(askText).toContain("ask aide: tT▌");
    expect(askText).not.toContain("AIDE idle");
    expect(picker).not.toContain("ask aide: ");
    expect(picker).not.toContain("AIDE idle");
    expect(confirmText).toContain("not killed: twin");
    expect(confirmText).not.toContain("ask aide: ");
    expect(count(f, "aideAsk")).toBe(0);
  });

  it("AC-13: a daemon without /local/aide (404 with no code): t and T say so and open nothing", async () => {
    const f = aideFake({
      aide: async () => {
        throw new DaemonHttpError(404, "daemon returned 404", {});
      },
    });
    const { t, stop } = await start(f);
    t.mark();
    await t.press("t");
    const tText = t.since();
    t.mark();
    await t.press("T");
    await sleep(60);
    const bigT = t.since();
    await stop();
    expect(tText).toContain("this daemon has no aide");
    expect(tText).not.toContain("ask aide: ");
    expect(bigT).toContain("this daemon has no aide");
    expect(bigT).not.toContain("TURNS");
    expect(count(f, "aideTurns")).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// RL-47 AC-18 (docs/specs/RL-47.md REQ-DT-3): the notice `aide answered (T)` is not shown for a turn
// of origin `digest`; for origin `person` it shows as in RL-45.

describe("RL-47 AC-18 the notice and a digest turn", () => {
  beforeEach(() => {
    restore = [];
  });

  it("no notice when lastTurn becomes answered with origin digest; the notice as before for origin person", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    const base = { enabled: true, state: "idle", turnsToday: 1, packs: [], openProposals: 0, wakes: { hour: 4, day: 24, usedHour: 1, usedDay: 1 }, digest: { every: 15, skip: 0, pending: false } };
    const f = aideFake({ view: { ...base, lastTurn: { id: 1, state: "answered", endedAt: NOW, origin: "person" } } });
    const { t, stop } = await start(f, LEGACY_AIDE);
    await sleep(80);
    f.view = { ...base, lastTurn: { id: 2, state: "answered", endedAt: NOW, origin: "digest" } };
    t.mark();
    await vi.advanceTimersByTimeAsync(5_000);
    await sleep(60);
    const afterDigest = t.since();
    await vi.advanceTimersByTimeAsync(10_500);
    f.view = { ...base, lastTurn: { id: 3, state: "answered", endedAt: NOW, origin: "person" } };
    t.mark();
    await vi.advanceTimersByTimeAsync(5_000);
    await sleep(60);
    const afterPerson = t.since();
    await stop();
    expect(count(f, "aide")).toBeGreaterThan(2);
    expect(afterDigest).not.toContain("aide answered (T)");
    expect(afterPerson).toContain("aide answered (T)");
  });

  it("the panel shows the digest wakes, the reason and the digest turn", async () => {
    const f = aideFake({
      view: { enabled: true, state: "idle", sid: "aide-1", pane: "%9", turnsToday: 2, packs: [], openProposals: 0, wakes: { hour: 4, day: 24, usedHour: 2, usedDay: 2 }, digest: { every: 15, skip: 0, pending: true, reason: "waiting: the aide is busy" } },
      turns: [{ id: 7, at: NOW - 60_000, origin: "digest", source: "digest", question: "- stalled session=svc step=G4.api for=2h", answer: "nothing for you in this digest", state: "answered", views: ["digest"] }],
    });
    const { t, stop } = await start(f);
    (process.stdout as unknown as { columns: number }).columns = 200;
    await t.press("T");
    await sleep(100);
    const text = t.since();
    await stop();
    expect(text).toContain("2 of 24 digest wakes");
    expect(text).toContain("digests: waiting: the aide is busy");
    expect(text).toMatch(/#7 \d\d:\d\d digest digest answered/);
  });
});

// RL-55 AC-15 (docs/specs/RL-55.md, REQ-FU-8): the cursor follows the aide after a restart. Written
// from the spec only. The TUI runs with env {} (not inside tmux), so Enter on a session with a pane
// gives the status `not inside tmux; run: tmux attach \; switch-client -t <pane>`: that is the
// recorded jump, and no tmux server is reached.
describe("RL-55 AC-15 the TUI cursor after an aide restart", () => {
  beforeEach(() => {
    restore = [];
  });

  const role = (sid: string, pane: string, state: Session["state"] = "idle") => ({ ...aideRow, sid, claudeSessionIds: [`c-${sid}`], pane, state, role: "aide" }) as Session;
  const work = { ...aideRow, sid: "w1", claudeSessionIds: ["c-w1"], pid: 6000, cwd: "/w/svc", pane: "%3", name: "svc", state: "working", lastTurnStartAt: NOW - 30_000 } as Session;
  const jumpedTo = (text: string, pane: string) => text.includes(`switch-client -t ${pane}`);
  const reload = async (t: Term) => {
    await t.press("r");
    await sleep(80);
  };

  it("RL-55 AC-15 Enter goes to the new aide after a restart; after the person moves the cursor, a second restart leaves it there", async () => {
    const sessions: Session[] = [role("aide-1", "%9"), work];
    const f = aideFake({ sessions });
    const { t, stop } = await start(f);
    try {
      // The first data: the cursor is on the AIDE row by default.
      t.mark();
      await t.press(ENTER);
      await sleep(60);
      expect(jumpedTo(t.since(), "%9"), t.since()).toBe(true);

      // The restart: the old aide ended, a new aide is live.
      sessions.splice(0, sessions.length, role("aide-1", "%9", "ended"), role("aide-2", "%12"), work);
      f.view = { ...f.view, sid: "aide-2", pane: "%12" };
      await reload(t);
      t.mark();
      await t.press(ENTER);
      await sleep(60);
      const after = t.since();
      expect(jumpedTo(after, "%12"), after).toBe(true);
      expect(jumpedTo(after, "%9"), after).toBe(false);

      // The person moves the cursor to the work row, then a second restart.
      await t.press(DOWN);
      t.mark();
      await t.press(ENTER);
      await sleep(60);
      expect(jumpedTo(t.since(), "%3"), t.since()).toBe(true);
      sessions.splice(0, sessions.length, role("aide-1", "%9", "ended"), role("aide-2", "%12", "ended"), role("aide-3", "%15"), work);
      f.view = { ...f.view, sid: "aide-3", pane: "%15" };
      await reload(t);
      t.mark();
      await t.press(ENTER);
      await sleep(60);
      expect(jumpedTo(t.since(), "%3"), t.since()).toBe(true);
    } finally {
      await stop();
    }
  });

  it("RL-55 AC-15 Enter on an ended aide row with no live aide says the aide is stopped and makes no jump", async () => {
    const sessions: Session[] = [role("aide-1", "%9"), work];
    const f = aideFake({ sessions, view: { enabled: true, state: "stopped", turnsToday: 1, packs: [], openProposals: 0 } });
    const { t, stop } = await start(f);
    try {
      sessions.splice(0, sessions.length, role("aide-1", "%9", "ended"), work);
      await reload(t);
      // The cursor stays on the ended aide row (no live aide to follow).
      t.mark();
      await t.press(ENTER);
      await sleep(60);
      const text = t.since();
      expect(text).toContain("the aide is stopped");
      expect(jumpedTo(text, "%9"), text).toBe(false);
    } finally {
      await stop();
    }
  });
});

// RL-56 WP-4: the N panel driven through runTui (plan docs/plans/2026-12-18-tui-tmux-sessions.md §4.4).
// A temp folder tree; startFolderSession is a fake; nothing starts tmux or claude.
describe("RL-56 N opens a new Claude session", () => {
  const RIGHT = "\x1b[C";
  const LEFT = "\x1b[D";
  const UP = "\x1b[A";
  const BS = "\x7f";
  const ESC = "\x1b";
  let root: string;
  beforeEach(() => {
    restore = [];
    root = realpathSync(mkdtempSync(join(tmpdir(), "mesh-tui-new-")));
    for (const d of ["alpha", "beta", "gamma/inner", ".hidden"]) mkdirSync(join(root, d), { recursive: true });
    mkdirSync(join(root, "alpha", ".git"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  type StartArgs = Parameters<typeof startFolderSession>[0];
  function startFake(o: { fail?: string; untrusted?: boolean } = {}) {
    const seen: StartArgs[] = [];
    const fn = vi.fn(async (a: StartArgs) => {
      seen.push(a);
      if (o.fail) throw new Error(o.fail);
      return { session: "picked-k3x9", pane: "%12", listed: true, untrusted: o.untrusted ?? false };
    });
    return { fn: fn as unknown as typeof startFolderSession, seen, mock: fn };
  }
  async function startN(f: Fake, extra: Partial<TuiOptions>) {
    const t = fakeTerminal();
    const done = runTui(f.client, { header: "mesh test", env: {}, cwd: root, ...extra });
    done.catch(() => undefined);
    await sleep(120);
    return {
      t,
      stop: async () => {
        t.input.write("\x03");
        await Promise.race([done.catch(() => 0), sleep(500)]);
      },
    };
  }

  it("RL-67: N opens at the repo folder of the settings, read at each N; without one at the working folder", async () => {
    let at: string | undefined = join(root, "gamma");
    const { t, stop } = await startN(fakeClient(), { startFolder: startFake().fn, newRoot: () => at });
    await t.press("N");
    expect(t.screen()).toContain(`New Claude session in: ${join(root, "gamma")}`);
    expect(t.screen()).toContain("inner");
    at = undefined;
    await t.press(ESC, "N");
    const text = t.screen();
    await stop();
    expect(text).toMatch(new RegExp(`New Claude session in: ${root}\\s`));
  });

  it("test_RL56_picker_open_close: N opens the picker at the working folder; N and Esc close it; it closes another panel", async () => {
    const f = fakeClient();
    const s = startFake();
    const { t, stop } = await startN(f, { startFolder: s.fn });
    await t.press("p");
    await sleep(80);
    t.mark();
    await t.press("N");
    const open = t.since();
    t.mark();
    await t.press("N");
    const closed = t.since();
    await t.press("N", ESC);
    t.mark();
    await t.press("j");
    const after = t.since();
    await stop();
    expect(open).toContain(`New Claude session in: ${root}`);
    expect(open).toContain(".  start here");
    expect(open).toMatch(/alpha +git/);
    expect(open).toContain("beta");
    expect(open).not.toContain(".hidden");
    expect(open).toContain("⏎ start · → open · ← up · type to filter · N or Esc back");
    expect(open).not.toContain("PULSES");
    expect(closed).toContain("N new");
    expect(closed).not.toContain("New Claude session in");
    expect(after).not.toContain("New Claude session in");
    expect(s.mock).not.toHaveBeenCalled();
  });

  it("test_RL56_picker_start_filtered_folder: typing filters (letters are text, q does not quit); Enter starts in the matching folder", async () => {
    const f = fakeClient();
    const s = startFake();
    const { t, stop } = await startN(f, { startFolder: s.fn, env: { MESH_CLAUDE_BIN: "/opt/claude" } });
    await t.press("N", "q", BS, "b", "e");
    t.mark();
    await t.press(ENTER);
    await sleep(80);
    const text = t.since();
    await stop();
    expect(s.seen).toHaveLength(1);
    expect(s.seen[0]?.dir).toBe(join(root, "beta"));
    expect(s.seen[0]?.server).toEqual({});
    expect(s.seen[0]?.claudeBin).toBe("/opt/claude");
    expect(s.seen[0]?.daemon).toBe(f.client);
    expect(text).toContain(`started picked-k3x9 in ${join(root, "beta")}; attach with: tmux attach -t picked-k3x9`);
    // The last frame is the sessions list again.
    expect(text.split("mesh test").at(-1)).not.toContain("New Claude session in");
  });

  it("test_RL56_picker_start_here: → opens a folder, ← comes back onto it, Enter on . starts here", async () => {
    const f = fakeClient();
    const s = startFake();
    const { t, stop } = await startN(f, { startFolder: s.fn });
    // Rows: . .. alpha beta gamma; "ga" puts the cursor on gamma.
    await t.press("N", "g", "a", RIGHT);
    await t.press(LEFT, ENTER);
    await sleep(80);
    await t.press("N", UP, UP, UP, UP, UP, UP, ENTER);
    await sleep(80);
    await stop();
    expect(t.frames.join("")).toContain(`New Claude session in: ${join(root, "gamma")}`);
    expect(s.seen.map((a) => a.dir)).toEqual([join(root, "gamma"), root]);
  });

  it("test_RL56_picker_navigation: Tab opens; Backspace on an empty filter and Enter on .. go up", async () => {
    const f = fakeClient();
    const s = startFake();
    const { t, stop } = await startN(f, { startFolder: s.fn });
    await t.press("N", "g", "\t");
    t.mark();
    await t.press("i", "\t");
    const deeper = t.since();
    t.mark();
    await t.press(BS);
    const up1 = t.since();
    t.mark();
    // Back in gamma the cursor is on inner (the folder we came from); up once is ..
    await t.press(UP, ENTER);
    const up2 = t.since();
    await stop();
    expect(deeper).toContain(`New Claude session in: ${join(root, "gamma", "inner")}`);
    expect(up1).toContain(`New Claude session in: ${join(root, "gamma")}`);
    expect(up2).toContain(`New Claude session in: ${root}`);
    expect(s.mock).not.toHaveBeenCalled();
  });

  it("test_RL56_picker_hidden: a filter starting with . shows hidden folders", async () => {
    const f = fakeClient();
    const { t, stop } = await startN(f, { startFolder: startFake().fn });
    t.mark();
    await t.press("N", ".", "h");
    const text = t.since();
    await stop();
    expect(text).toContain(".hidden");
  });

  it("test_RL56_picker_start_failure: a failed start keeps the panel open with the error as status", async () => {
    const f = fakeClient();
    const s = startFake({ fail: "could not find a free tmux session name for /x" });
    const { t, stop } = await startN(f, { startFolder: s.fn });
    await t.press("N");
    t.mark();
    await t.press(ENTER);
    await sleep(80);
    const text = t.since();
    t.mark();
    await t.press("b");
    const still = t.since();
    await stop();
    expect(s.seen[0]?.dir).toBe(root);
    expect(text).toContain("could not find a free tmux session name for /x");
    expect(still).toContain("New Claude session in");
    expect(still).toContain("filter: b");
  });

  it("test_RL56_picker_start_untrusted: an untrusted folder says Claude asks first", async () => {
    const f = fakeClient();
    const { t, stop } = await startN(f, { startFolder: startFake({ untrusted: true }).fn });
    // macOS temp folders are long (/private/var/folders/…): widen the screen so the status line is not cut.
    (process.stdout as unknown as { columns: number }).columns = 400;
    t.mark();
    await t.press("N", ENTER);
    await sleep(80);
    const text = t.since();
    await stop();
    expect(text).toContain("attach with: tmux attach -t picked-k3x9 · Claude asks whether you trust this folder first");
  });

  it("test_RL56_picker_start_in_tmux: inside tmux it starts on the TUI's server and switches; the hint names prefix + m when F1 started this TUI", async () => {
    for (const mesh of [true, false]) {
      const f = fakeClient();
      const s = startFake();
      const calls: string[][] = [];
      const runner: Runner = async (_cmd, args) => {
        calls.push([...args]);
        if (args.includes("has-session")) return { code: mesh ? 0 : 1, stdout: "", stderr: "" };
        return { code: 0, stdout: "", stderr: "" };
      };
      const { t, stop } = await startN(f, { startFolder: s.fn, runner, env: { TMUX: "/tmp/mesh-test-none/sock,1,0", ...(mesh ? { MESH_TUI_TMUX: "1" } : {}) } });
      t.mark();
      await t.press("N", ENTER);
      await sleep(80);
      const text = t.since();
      await stop();
      expect(s.seen[0]?.server).toEqual({ socketPath: "/tmp/mesh-test-none/sock" });
      expect(s.seen[0]?.runner).toBe(runner);
      expect(calls).toContainEqual(["-S", "/tmp/mesh-test-none/sock", "switch-client", "-t", "%12"]);
      if (mesh) expect(text).toContain(`started picked-k3x9 in ${root}; prefix + m comes back`);
      else {
        expect(text).toContain(`started picked-k3x9 in ${root}`);
        expect(text).not.toContain("prefix + m");
      }
    }
  });

  it("test_RL56_picker_readdir_error: a folder that cannot be read shows the error as status; ← still works", async () => {
    const f = fakeClient();
    const gone = join(root, "missing");
    const { t, stop } = await startN(f, { startFolder: startFake().fn, cwd: gone });
    t.mark();
    await t.press("N");
    const err = t.since();
    t.mark();
    await t.press(LEFT);
    const up = t.since();
    await stop();
    expect(err).toContain(`New Claude session in: ${gone}`);
    expect(err).toMatch(/ENOENT|no such file/i);
    expect(up).toContain(`New Claude session in: ${root}`);
    expect(up).toContain("beta");
    expect(up).not.toMatch(/ENOENT|no such file/i);
  });

  it("test_RL56_N_in_prompt_is_text: N typed in the say prompt is text and does not open the picker (RL-56 r1 N5)", async () => {
    const row = { sid: "s1", claudeSessionIds: ["c1"], cwd: "/w", kind: "interactive", pane: "%7", state: "idle", quiet: false, startedAt: 0, lastEventAt: NOW, turns: 0, humanPrompts: 0, seenByReconciler: true, name: "one" } as Session;
    const f = fakeClient({ sessions: [row] });
    const s = startFake();
    const { t, stop } = await startN(f, { startFolder: s.fn });
    t.mark();
    await t.press("s", "N");
    const text = t.since();
    await t.press(ESC);
    await stop();
    expect(text).toContain("say to one: N▌");
    expect(text).not.toContain("New Claude session in:");
    expect(s.mock).not.toHaveBeenCalled();
  });

  it("test_RL56_n_still_next: n still asks for the next step; the hints name N new", async () => {
    const stale = { sid: "s1", claudeSessionIds: ["c1"], cwd: "/w", kind: "interactive", pane: "%7", state: "idle", quiet: false, startedAt: 0, lastEventAt: NOW, turns: 0, humanPrompts: 0, seenByReconciler: true, name: "one" } as Session;
    const f = fakeClient({ sessions: [stale] });
    const next = vi.fn(async () => ({ message: "no ready step" }));
    (f.client as unknown as { next: typeof next }).next = next;
    const { t, stop } = await startN(f, {});
    t.mark();
    await t.press("n");
    await sleep(80);
    const text = t.since();
    await stop();
    expect(next).toHaveBeenCalledWith("s1");
    expect(text).toContain("no ready step");
    // RL-62 REQ-62-5: `n` is in `?`; the session line names ⏎ and s.
    expect(text).toContain("⏎ jump · s say · i next");
  });

  it("test_RL56_initialStatus: initialStatus is the first status line", async () => {
    const f = fakeClient();
    const { t, stop } = await startN(f, { initialStatus: "tmux not found: jump and N (new session) need it" });
    const text = t.since();
    await stop();
    expect(text).toContain("tmux not found: jump and N (new session) need it");
  });
});

describe("RL-59 WP1 TUI input", () => {
  beforeEach(() => {
    restore = [];
  });

  it("test_RL59_WP1_burst_in_one_chunk_reaches_the_tui", async () => {
    // test_AC18_u_reverts with the two Down keys and u written as one chunk.
    const f = fakeClient();
    const { t, stop } = await start(f);
    await t.press("O");
    await sleep(120);
    t.mark();
    await t.press(`${DOWN}${DOWN}u`);
    await sleep(150);
    const text = t.since();
    await stop();
    expect(f.revert).toHaveBeenCalledTimes(1);
    expect(f.revert).toHaveBeenCalledWith("G2.debrief", FP);
    expect(text).toContain(`Reverted ${FP} to open.`);
  });

  it("test_RL59_WP1_paste_outside_a_prompt_is_ignored", async () => {
    const f = fakeClient();
    const { t, stop } = await start(f);
    // A paste of "o" would open the panel if it were typed.
    t.mark();
    await t.press("\x1b[200~o\x1b[201~");
    await sleep(120);
    const text = t.since();
    await stop();
    expect(text).not.toContain("ASSIGNED TO YOU");
  });

  it("test_RL59_WP1_escape_hint_shown_once", async () => {
    const t = fakeTerminal();
    const markShown = vi.fn();
    const done = runTui(fakeClient().client, { header: "mesh test", env: {}, escapeHint: async () => ({ text: "tmux escape-time is 500 ms", markShown }) });
    done.catch(() => undefined);
    await sleep(150);
    const text = t.since();
    t.input.write("q");
    await Promise.race([done.catch(() => 0), sleep(500)]);
    expect(text).toContain("tmux escape-time is 500 ms");
    expect(markShown).toHaveBeenCalledTimes(1);
  });
});
