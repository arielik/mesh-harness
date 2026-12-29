// A Claude in a `sudo -i` shell inside a tmux pane: its hooks report no pane (sudo drops TMUX and
// TMUX_PANE), so a jump finds the pane through its parent processes.
import { describe, expect, it } from "vitest";
import type { Runner } from "../mux/index.ts";
import type { Session } from "../protocol/index.ts";
import type { CliEnv } from "./context.ts";
import { jumpNext } from "./jump-next.ts";
import { jump, withPanes } from "./jump-pane.ts";

const SOCK = "/tmp/tmux-1/default";
const ENV = { TMUX: `${SOCK},1,0` };
const NOT_IN_TMUX = "this session isn't in tmux; switch to its terminal yourself";

const sess = (o: Partial<Session> = {}): Session => ({ sid: "adr", name: "adr", claudeSessionIds: [], cwd: "/w", pid: 900, kind: "interactive", state: "idle", quiet: false, startedAt: 0, lastEventAt: 0, turns: 0, humanPrompts: 0, seenByReconciler: true, ...o });

/** claude 900 ← zsh 800 ← sudo 700 ← zsh 600 (the pane's process) ← tmux 500 ← 1. */
const PARENT: Record<number, number> = { 900: 800, 800: 700, 700: 600, 600: 500, 500: 1 };
const ancestry = { platform: "linux" as const, procStat: (p: number) => (PARENT[p] === undefined ? undefined : `${p} (a b) S ${PARENT[p]} 0`) };

function tmux(panes = "550 %18\n600 %19\n", code = 0) {
  const calls: string[][] = [];
  const runner: Runner = async (_cmd, args) => {
    calls.push([...args]);
    return args.includes("list-panes") ? { code, stdout: panes, stderr: "" } : { code: 0, stdout: "", stderr: "" };
  };
  return { calls, runner, switched: () => calls.filter((c) => c.includes("switch-client")).map((c) => c.at(-1)) };
}

describe("jump to a session that reported no pane", () => {
  it("goes to the pane whose process is a parent of the session's Claude", async () => {
    const t = tmux();
    expect(await jump(sess(), ENV, undefined, undefined, t.runner, {}, ancestry)).toEqual({ ok: true, message: "" });
    expect(t.calls[0]).toEqual(["-S", SOCK, "list-panes", "-a", "-F", "#{pane_pid} #{pane_id}"]);
    expect(t.switched()).toEqual(["%19"]);
  });

  it("still says it is not in tmux when no parent is a pane, or tmux fails", async () => {
    for (const t of [tmux("550 %18\n"), tmux("", 1)]) {
      expect(await jump(sess(), ENV, undefined, undefined, t.runner, {}, ancestry)).toEqual({ ok: false, message: NOT_IN_TMUX });
      expect(t.switched()).toEqual([]);
    }
  });

  it("keeps a reported pane, and leaves headless, ended and suspended sessions alone", async () => {
    const t = tmux();
    const list = [sess({ pane: "%5" }), sess({ kind: "print" }), sess({ state: "ended" }), sess({ suspended: true })];
    expect(await withPanes(list, { runner: t.runner }, ancestry)).toEqual(list);
    expect(t.calls).toEqual([]);
  });

  it("jump --next --client switches that client to the found pane, and knows the pane it is in", async () => {
    const t = tmux(`${process.pid} %19\n`);
    const out: string[] = [];
    const c = { io: { out: (x: string) => out.push(x), err: (x: string) => out.push(x) }, paths: {} as never, env: ENV, cwd: "/", self: [], version: "0", runner: t.runner } as unknown as CliEnv;
    const waits = { state: "needs_you", needs: "question", pid: process.pid } as const;
    const list = [sess({ ...waits, stateSince: 1 }), sess({ ...waits, sid: "two", name: "two", pane: "%2", stateSince: 2 })];
    const deps = { sessions: async () => list };
    await jumpNext(c, ["--next", "--from", "%3", "--client", "/dev/pts/1"], deps);
    expect(t.calls).toContainEqual(["-S", SOCK, "switch-client", "-c", "/dev/pts/1", "-t", "%19"]);
    await jumpNext(c, ["--next", "--from", "%19", "--client", "/dev/pts/1"], deps);
    expect(t.switched()).toEqual(["%19", "%2"]);
  });
});
