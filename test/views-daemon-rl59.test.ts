// RL-59 WP7: the daemon routes of the Detail layout's read views, GET /local/views/activity and
// GET /local/views/preview, and the client methods activityFeed() and preview(). A fake hub link and a
// fake tmux runner: no real hub, no real tmux.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DaemonClient, DaemonHttpError } from "../src/cli/client.ts";
import type { RunOptions, RunResult } from "../src/mux/exec.ts";
import type { DaemonConfig, LiveView, Session } from "../src/protocol/index.ts";
import { DaemonStore } from "../src/store/index.ts";
import { Daemon, defaultDeps } from "../src/daemon/daemon.ts";

const KEY = "k".repeat(32);
const CONFIG = { port: 0, key: KEY, notify: false, workspaceRoots: [], autopilot: "off", shareSessions: "steps", accept: ["self"], assignments: "deliver", remoteStop: false, teamOffers: false, updateCheck: false } as unknown as DaemonConfig;

const t = { now: 1_000_000, tmux: [] as (readonly string[])[], hubReads: 0 };
let daemon: Daemon;
let client: DaemonClient;

function session(o: Partial<Session> & { sid: string }): Session {
  return { claudeSessionIds: [], cwd: "/w", kind: "interactive", state: "idle", quiet: false, startedAt: 0, lastEventAt: 0, turns: 1, humanPrompts: 1, seenByReconciler: true, ...o } as Session;
}

const LIVE: LiveView = {
  now: 0,
  me: { id: "u-ann", name: "ann", roles: [] },
  people: [],
  goals: [{ id: "G1", title: "g", state: "active", owner: "u-ann", topics: [], done: 0, total: 1, holders: [], stepStates: {} as never, review: 0, planPending: false }],
  attention: [],
  activity: [
    { seq: 1, at: 999_000, type: "step.done", user: "u-bob", step: "G1.impl", text: "finished G1.impl" },
    { seq: 2, at: 999_500, type: "step.done", user: "u-bob", step: "G5.impl", text: "finished G5.impl" },
  ],
};

/** Put a fake hub link on the daemon: `/v1/live` answers LIVE, or fails while `offline`. */
function fakeLink(o: { offline?: boolean; loggedIn?: boolean } = {}) {
  const link = {
    offline: o.offline ?? false,
    stop: () => undefined,
    credentials: () => (o.loggedIn === false ? undefined : { hub: "https://hub.invalid", token: "t", machine: "m1" }),
    rpc: async (method: string, path: string) => {
      t.hubReads++;
      if (method !== "GET" || path !== "/v1/live") throw new Error(`unexpected ${method} ${path}`);
      if (link.offline) throw new Error("hub https://hub.invalid is offline");
      return LIVE;
    },
  };
  Object.defineProperty(daemon, "link", { value: link, configurable: true });
  return link;
}

beforeEach(async () => {
  t.now = 1_000_000;
  t.tmux = [];
  t.hubReads = 0;
  const store = await DaemonStore.open(":memory:");
  const deps = defaultDeps({
    listAgents: async () => [],
    paste: async () => true,
    wakeBackground: async () => ({ ok: true }),
    notify: async () => undefined,
    now: () => t.now,
    newId: () => "sid-x",
    repoForCwd: () => undefined,
    mtime: () => undefined,
    log: () => undefined,
    claudeVersion: async () => "2.1.318",
    scanRuns: () => [],
    previewRunner: async (cmd: string, args: readonly string[], _opts?: RunOptions): Promise<RunResult> => {
      t.tmux.push([cmd, ...args]);
      return { code: 0, stdout: "one\n\u{1b}[32mtwo\u{1b}[0m\u{1b}[K\n\n", stderr: "" };
    },
  });
  daemon = new Daemon({ config: CONFIG, store, deps, intervals: { reconcileMs: 0, transcriptMs: 0, tickMs: 0, deliveryMs: 0 } });
  await daemon.start(0);
  client = new DaemonClient({ port: daemon.port, key: KEY } as DaemonConfig);
  daemon.sessions = [
    session({ sid: "s1", name: "auth-fix", pane: "%7", tmuxSocket: "/tmp/tmux-1/default", lastStopAt: 999_800, turns: 3 }),
    session({ sid: "s2", name: "bg", lastStopAt: 999_200 }),
  ];
});
afterEach(async () => {
  await daemon.stop();
});

describe("RL-59 WP7 GET /local/views/activity", () => {
  it("merges the hub's 'mine' events with local ones, newest first, and caches the hub part 30 s", async () => {
    fakeLink();
    const v = await client.activityFeed();
    expect(v.hub).toBe("ok");
    expect(v.items.map((i) => [i.ref, i.source])).toEqual([
      ["s1", "local"],
      ["s2", "local"],
      ["G1.impl", "hub"],
    ]);
    await client.activityFeed();
    expect(t.hubReads).toBe(1);
    t.now += 30_000;
    await client.activityFeed();
    expect(t.hubReads).toBe(2);
  });

  it("offline: local events only", async () => {
    fakeLink({ offline: true });
    const v = await client.activityFeed();
    expect(v.hub).toBe("offline");
    expect(v.items.map((i) => i.ref)).toEqual(["s1", "s2"]);
  });

  it("not logged in: no hub call, local events only", async () => {
    fakeLink({ loggedIn: false });
    const v = await client.activityFeed();
    expect(v.hub).toBe("none");
    expect(t.hubReads).toBe(0);
    expect(v.items).toHaveLength(2);
  });
});

describe("RL-59 WP7 GET /local/views/preview", () => {
  it("returns the last lines of the session's pane with SGR only", async () => {
    const v = await client.preview("s1", 20);
    expect(t.tmux).toEqual([["tmux", "-S", "/tmp/tmux-1/default", "capture-pane", "-p", "-e", "-S", "-20", "-t", "%7"]]);
    expect(v).toEqual({ sid: "s1", pane: "%7", at: 1_000_000, lines: ["one", "\u{1b}[32mtwo\u{1b}[0m\u{1b}[0m"] });
  });

  it("refuses unknown sids, sessions without a pane, bad lines, and too many reads", async () => {
    const status = async (p: Promise<unknown>) => {
      try {
        await p;
        return 200;
      } catch (e) {
        return e instanceof DaemonHttpError ? [e.status, e.body.code] : String(e);
      }
    };
    expect(await status(client.preview("nope"))).toEqual([404, "unknown-sid"]);
    expect(await status(client.preview("s2"))).toEqual([409, "no-pane"]);
    expect(await status(client.preview("s1", 0))).toEqual([400, "bad-lines"]);
    expect(await status(client.preview("s1", 201))).toEqual([400, "bad-lines"]);
    for (let i = 0; i < 4; i++) await client.preview("s1");
    expect(await status(client.preview("s1"))).toEqual([429, "rate-limited"]);
    t.now += 1_000;
    expect(await status(client.preview("s1"))).toBe(200);
    expect(t.tmux).toHaveLength(5);
  });
});
