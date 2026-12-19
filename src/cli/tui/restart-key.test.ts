// RL-57 WP-4 (plan docs/plans/2026-12-18-claude-restart-rc.md §4.2): the CLAUDE column, the
// older-Claude notice and the U key of the session list. The TUI runs on a fake terminal with a fake
// DaemonClient; `restartSession` is a fake passed as `opts.restart`, so nothing here talks to a
// daemon, tmux or `claude`. `refusalText` (WP-3) is replaced by a marker so these tests check only
// that the TUI shows it, and that it asks nothing.

import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plainText, VtScreen } from "../../../test/helpers/vt-screen.ts";
import type { DaemonClient } from "../client.ts";
import type * as Restart from "../restart.ts";
import type { RestartDeps } from "../restart.ts";
import type { RestartResult, Session } from "../../protocol/index.ts";
import { claudeCell, COLUMN_KEYS, COLUMNS, DEFAULT_COLUMNS, openPicker, parseColumns } from "./columns.ts";
import { claudeNotice, outdatedCount, render, table } from "./render.ts";
import { installedOf, runTui, upgradeConfirmText, upgradeRefusal, type TuiOptions } from "./tui.ts";

vi.mock("../restart.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof Restart>()),
  refusalText: (code: string, s: Session) => `REFUSED ${code} ${s.name ?? s.sid}`,
}));

const NOW = Date.now();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const base = {
  sid: "s1",
  claudeSessionIds: ["c-1"],
  transcriptPath: "/home/u/.claude/projects/-w/c-1.jsonl",
  pid: 4242,
  cwd: "/w",
  kind: "interactive",
  pane: "%7",
  state: "idle",
  quiet: false,
  startedAt: 0,
  lastEventAt: NOW - 60_000,
  turns: 3,
  humanPrompts: 1,
  seenByReconciler: true,
  name: "twin",
  claudeVersion: "2.1.340",
  claudeOutdated: true,
} as Session;
const sess = (o: Partial<Session>): Session => ({ ...base, ...o }) as Session;

// ---------------------------------------------------------------------------------------------
// A fake terminal and client (the shape of tui.test.ts).

interface Term {
  input: PassThrough & { isTTY?: boolean; setRawMode?: (b: boolean) => unknown; isRaw?: boolean };
  since(): string;
  /** RL-58 T1: what the screen shows now. */
  screen(): string;
  mark(): void;
  press(...keys: string[]): Promise<void>;
}

let restore: (() => void)[] = [];
afterEach(() => {
  for (const f of restore.splice(0).reverse()) f();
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
  // RL-58 T1: the screen layer writes changed lines only; `since` reads the screen as it is now, then the text written.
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

function fakeClient(sessions: Session[], claude: { version: string; remoteControl: boolean } | undefined = { version: "2.1.352", remoteControl: true }) {
  const calls: string[] = [];
  const rec =
    <T,>(name: string, v: () => T) =>
    async () => {
      calls.push(name);
      return v();
    };
  const client = {
    sessions: rec("sessions", () => ({ sessions, messages: [] })),
    reconcile: rec("reconcile", () => ({ sessions, messages: [] })),
    status: rec("status", () => ({ hub: "ok", host: "h", outbox: 0, version: "test", ...(claude ? { claude } : {}) })),
    offers: rec("offers", () => []),
    debriefs: rec("debriefs", () => ({ debriefs: [], decided: [] })),
    aide: rec("aide", () => ({ state: "off" })),
    say: rec("say", () => ({ message: { state: "queued" } })),
  } as unknown as DaemonClient;
  return { client, calls };
}

function fakeRestart(result: Partial<RestartResult> = {}) {
  const seen: { s: Session; deps: RestartDeps }[] = [];
  const fn = vi.fn(async (s: Session, deps: RestartDeps): Promise<RestartResult> => {
    seen.push({ s, deps });
    return { code: "ok", sid: s.sid, name: s.name ?? s.sid, text: `restarted ${s.name} on Claude 2.1.352 (was 2.1.340)`, ...result };
  });
  return { fn: fn as unknown as NonNullable<TuiOptions["restart"]>, seen, mock: fn };
}

async function start(client: DaemonClient, extra: Partial<TuiOptions> = {}) {
  const t = fakeTerminal();
  const done = runTui(client, { header: "mesh test", env: {}, remoteControl: true, ...extra });
  done.catch(() => undefined);
  await sleep(150);
  return {
    t,
    stop: async () => {
      t.input.write("\x03");
      await Promise.race([done.catch(() => 0), sleep(500)]);
    },
  };
}

// ---------------------------------------------------------------------------------------------

describe("RL-57 REQ-V-6 the CLAUDE column", () => {
  it("test_RL57_claude_column: the running version, ↑ when outdated, — when unknown; not a default column", () => {
    expect(claudeCell(sess({}))).toBe("2.1.340↑");
    expect(claudeCell(sess({ claudeOutdated: false }))).toBe("2.1.340");
    expect(claudeCell(sess({ claudeOutdated: undefined }))).toBe("2.1.340");
    // REQ-V-3: unknown is never outdated, so no arrow without a version.
    expect(claudeCell(sess({ claudeVersion: undefined, claudeOutdated: true }))).toBe("—");
    expect(COLUMN_KEYS).toContain("claude");
    expect(COLUMNS.claude.header).toBe("CLAUDE");
    expect(COLUMNS.claude.width).toBeGreaterThanOrEqual("2.1.352↑".length);
    expect(DEFAULT_COLUMNS).toContain("claude");
    expect(parseColumns("name,claude")).toEqual(["name", "claude", "status"]);
    expect(openPicker(DEFAULT_COLUMNS).order).toContain("claude");
  });

  it("test_RL57_claude_column_ls_and_list: mesh ls --columns and the list show it", () => {
    const rows = table([sess({}), sess({ sid: "s2", name: "calm", claudeVersion: "2.1.352", claudeOutdated: false })], [], ["name", "claude", "status"], { now: NOW });
    expect(rows[0]).toMatch(/^NAME\s+CLAUDE\s+STATUS$/);
    expect(rows.find((r) => r.startsWith("twin"))).toMatch(/^twin\s+2\.1\.340↑\s+idle$/);
    expect(rows.find((r) => r.startsWith("calm"))).toMatch(/^calm\s+2\.1\.352\s+idle$/);
    const lines = render({ sessions: [sess({})], messages: [], now: NOW, width: 100, height: 20, header: "h", color: false, columns: ["name", "claude", "status"] });
    expect(lines.some((l) => /twin\s+2\.1\.340↑\s+idle/.test(l))).toBe(true);
  });
});

describe("RL-57 REQ-V-7 the older-Claude notice", () => {
  it("test_RL57_notice_text: counts live outdated sessions; full, singular, short, none", () => {
    const list = [sess({}), sess({ sid: "s2" }), sess({ sid: "s3", claudeOutdated: false }), sess({ sid: "s4", state: "ended" })];
    expect(outdatedCount(list)).toBe(2);
    expect(claudeNotice(3, "2.1.352", 100, false)).toBe("▲ 3 sessions run an older Claude Code (2.1.352 is installed): U restarts the selected one");
    expect(claudeNotice(1, "2.1.352", 100, false)).toBe("▲ 1 session runs an older Claude Code (2.1.352 is installed): U restarts the selected one");
    expect(claudeNotice(2, undefined, 100, false)).toBe("▲ 2 sessions run an older Claude Code: U restarts the selected one");
    expect(claudeNotice(3, "2.1.352", 60, false)).toBe("▲ 3 on an older Claude · U upgrade");
    expect((claudeNotice(3, "2.1.352", 20, false) ?? "").length).toBeLessThanOrEqual(20);
    expect(claudeNotice(0, "2.1.352", 100, false)).toBeUndefined();
    expect(claudeNotice(1, "2.1.352", 100, true)).toBe("\x1b[32m▲ 1 session runs an older Claude Code (2.1.352 is installed): U restarts the selected one\x1b[0m");
  });

  it("test_RL57_notice_place_and_hint: above the hints, after the update notice; hints name U only with it", () => {
    const v = { sessions: [sess({})], messages: [], now: NOW, width: 160, height: 20, header: "h", color: false, status: "st" };
    const notice = claudeNotice(1, "2.1.352", 160, false) as string;
    const upd = "▲ mesh 0.1.77 is available (this is 0.1.76) · Ctrl+R upgrades and restarts mesh";
    const plain = render(v);
    const with1 = render({ ...v, claudeNotice: notice, upgradeKey: true });
    const both = render({ ...v, notice: upd, claudeNotice: notice, upgradeKey: true });
    expect(plain.length).toBe(20);
    expect(with1.length).toBe(20);
    const hints = (ls: string[]) => ls.findIndex((l) => l.includes("⏎ jump"));
    expect(with1[hints(with1) - 1]).toBe(notice);
    expect(both.slice(hints(both) - 2, hints(both))).toEqual([upd, notice]);
    expect(with1[hints(with1)]).toContain("U upgrade · ");
    expect(plain[hints(plain)]).not.toContain("U upgrade");
    expect(plain.some((l) => l.includes("older Claude"))).toBe(false);
    // Under 8 rows: no notice.
    expect(render({ ...v, height: 7, claudeNotice: notice })).toEqual(render({ ...v, height: 7 }));
  });

  it("test_RL57_notice_in_tui: the TUI shows it from claudeOutdated and the daemon's installed version", async () => {
    const f = fakeClient([sess({}), sess({ sid: "s2", name: "calm", claudeOutdated: false })]);
    const { t, stop } = await start(f.client);
    t.mark();
    await t.press("r");
    await sleep(80);
    const shown = t.since();
    await stop();
    expect(shown).toContain("▲ 1 session runs an older Claude Code (2.1.352 is installed): U restarts the selected one");
    expect(shown).toContain("U upgrade · ⏎ jump");

    const g = fakeClient([sess({ claudeOutdated: false })]);
    const s2 = await start(g.client);
    s2.t.mark();
    await s2.t.press("r");
    await sleep(80);
    const none = s2.t.since();
    await s2.stop();
    expect(none).not.toContain("older Claude");
    expect(none).not.toContain("U upgrade");
  });
});

describe("RL-57 REQ-R-16 U restarts the selected session", () => {
  beforeEach(() => {
    restore = [];
  });

  it("test_RL57_U_confirm_n_cancels: U asks; n (or any key but y) cancels and restarts nothing", async () => {
    const f = fakeClient([sess({})]);
    const r = fakeRestart();
    const { t, stop } = await start(f.client, { restart: r.fn });
    t.mark();
    await t.press("U");
    const asked = t.since();
    t.mark();
    await t.press("n");
    const after = t.since();
    await t.press("U", "\x1b");
    await stop();
    expect(asked).toContain("restart twin on Claude 2.1.352? y/n");
    expect(after).toContain("not restarted: twin");
    expect(r.mock).not.toHaveBeenCalled();
  });

  it("test_RL57_U_confirm_y_restarts: y calls restartSession with the session and the deps; the status shows its text", async () => {
    const f = fakeClient([sess({})]);
    const r = fakeRestart();
    const { t, stop } = await start(f.client, { restart: r.fn, env: { MESH_CLAUDE_BIN: "/opt/claude" }, stateDir: "/home/dev/.local/state/mesh" });
    t.mark();
    await t.press("U", "y");
    await sleep(100);
    const text = t.since();
    await stop();
    expect(r.mock).toHaveBeenCalledTimes(1);
    const { s, deps } = r.seen[0] as { s: Session; deps: RestartDeps };
    expect(s.sid).toBe("s1");
    expect(deps.claudeBin).toBe("/opt/claude");
    expect(deps.remoteControl).toBe(true);
    expect(deps.installed).toMatchObject({ version: "2.1.352", remoteControl: true });
    expect(deps.daemon).toBe(f.client);
    expect(deps.force).toBeUndefined();
    // review r2 M1: where a step's settings are, so a step session keeps its deny rules.
    expect(deps.stateDir).toBe("/home/dev/.local/state/mesh");
    expect(text).toContain("restarting twin…");
    expect(text).toContain("restarted twin on Claude 2.1.352 (was 2.1.340)");
    // The list is read again after the restart.
    expect(f.calls.filter((c) => c === "reconcile").length).toBeGreaterThanOrEqual(2);
  });

  it("test_RL57_U_result_refusal_from_restart: a refusal restartSession finds (draft) shows its text", async () => {
    const f = fakeClient([sess({})]);
    const r = fakeRestart({ code: "draft", text: "twin has text in its prompt; send or clear it first" });
    const { t, stop } = await start(f.client, { restart: r.fn, remoteControl: false });
    t.mark();
    await t.press("U", "Y");
    await sleep(100);
    const text = t.since();
    await stop();
    expect((r.seen[0] as { deps: RestartDeps }).deps.remoteControl).toBe(false);
    expect(text).toContain("twin has text in its prompt; send or clear it first");
  });

  it("test_RL57_U_thrown_error: an error of the restart is the status line", async () => {
    const f = fakeClient([sess({})]);
    const r = fakeRestart();
    r.mock.mockImplementationOnce(async () => {
      throw new Error("tmux gone");
    });
    const { t, stop } = await start(f.client, { restart: r.fn });
    t.mark();
    await t.press("U", "y");
    await sleep(100);
    const text = t.since();
    await stop();
    expect(text).toContain("could not restart twin: tmux gone");
  });

  for (const [why, o] of [
    ["busy", { state: "working" }],
    ["busy", { shells: 1 }],
    ["no-pane", { pane: undefined }],
    ["no-id", { transcriptPath: undefined, claudeSessionIds: [] }],
    ["headless", { kind: "print", pane: undefined }],
    ["opencode", { agent: "opencode" }],
    ["current", { claudeVersion: "2.1.352", claudeOutdated: false }],
    ["headless", { bgId: "bg-1" }],
  ] as [string, Partial<Session>][]) {
    it(`test_RL57_U_refusal_without_asking: ${why} ${JSON.stringify(o)}`, async () => {
      const f = fakeClient([sess(o)]);
      const r = fakeRestart();
      const { t, stop } = await start(f.client, { restart: r.fn });
      t.mark();
      await t.press("U");
      const text = t.since();
      // A y after a refusal is not an answer to anything.
      await t.press("y");
      await stop();
      expect(text).toContain(`REFUSED ${why} twin`);
      expect(text).not.toContain("? y/n");
      expect(r.mock).not.toHaveBeenCalled();
    });
  }

  it("test_RL57_U_unknown_version_restarts: a row whose running version is unknown is not refused as current", async () => {
    expect(upgradeRefusal(sess({ claudeVersion: undefined, claudeOutdated: undefined }), undefined, "2.1.352")).toBeUndefined();
    expect(upgradeRefusal(sess({ claudeOutdated: false }), undefined, undefined)).toBeUndefined();
    const f = fakeClient([sess({ claudeVersion: undefined, claudeOutdated: undefined })]);
    const r = fakeRestart();
    const { t, stop } = await start(f.client, { restart: r.fn });
    t.mark();
    await t.press("U");
    const text = t.since();
    await stop();
    expect(text).toContain("? y/n");
    expect(r.mock).not.toHaveBeenCalled();
  });

  it("test_RL57_U_aide_refused: the aide (role or the sid the daemon names) is refused", () => {
    expect(upgradeRefusal({ ...sess({}), role: "aide" } as Session)).toBe("aide");
    expect(upgradeRefusal(sess({}), "s1")).toBe("aide");
    expect(upgradeRefusal(sess({}), "other")).toBeUndefined();
    expect(upgradeConfirmText(sess({}), "2.1.352")).toBe("restart twin on Claude 2.1.352? y/n");
  });

  it("test_RL57_U_is_text_in_prompts: inside the say prompt U is typed, nothing restarts", async () => {
    const f = fakeClient([sess({})]);
    const r = fakeRestart();
    const { t, stop } = await start(f.client, { restart: r.fn });
    t.mark();
    await t.press("s", "U");
    const text = t.since();
    await t.press("\x1b");
    await stop();
    expect(text).toContain("say to twin: U");
    expect(text).not.toContain("? y/n");
    expect(r.mock).not.toHaveBeenCalled();
  });

  it("test_RL57_installed_of_status: the daemon status's claude, or undefined from an older daemon", () => {
    expect(installedOf(undefined)).toBeUndefined();
    expect(installedOf({ hub: "ok", host: "h", outbox: 0 })).toBeUndefined();
    expect(installedOf({ hub: "ok", host: "h", outbox: 0, claude: { version: "2.1.352", remoteControl: true } } as never, 5)).toEqual({ version: "2.1.352", remoteControl: true, checkedAt: 5 });
  });
});
