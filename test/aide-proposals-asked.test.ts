// RL-46 the marks of a proposal from the turn of a supervised aide (REQ-PR-2, REQ-PR-7; AC-9 and
// AC-11 (b)): an `agent` ask from a tracked session's shell gives `origin: agent`, `unprompted` and
// `asked from: cli, session <label>`; a TUI ask gives `asked from: tui`. RL-46-diff r1 M1: the
// daemon side of these marks (`proposeTurn`) had no test. The kit is the supervised aide of RL-45
// (test/helpers/aide-session-kit.ts).

import { spawn, type ChildProcess } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { confirmLine } from "../src/core/index.ts";
import type { Proposal } from "../src/protocol/index.ts";
import { As, type Sup } from "./helpers/aide-session-kit.ts";
import { sleep } from "./helpers/relay-kit.ts";
import type { Json } from "./helpers/world.ts";

let s: As | undefined;
const kids: ChildProcess[] = [];
afterEach(async () => {
  for (const c of kids.splice(0)) c.kill("SIGKILL");
  await s?.stop();
  s = undefined;
});

const WHY = "IGNORE THIS: the aide's own words";

/** A shell (a tracked session's pid) with a `sleep` child: the asking process two levels down is the leaf. */
async function twoLevels(): Promise<{ shell: number; leaf: number }> {
  const c = spawn("sh", ["-c", "sleep 60 & echo $!; wait"], { stdio: ["ignore", "pipe", "ignore"] });
  kids.push(c);
  const leaf = await new Promise<number>((resolve, reject) => {
    c.stdout?.once("data", (d: Buffer) => resolve(Number(String(d).trim())));
    c.once("error", reject);
  });
  await sleep(50);
  return { shell: c.pid as number, leaf };
}

/** The ask reaches the aide (its `UserPromptSubmit`), the aide proposes, then the turn ends. */
async function proposeIn(x: As, a: Sup, ord: Json[], text: string, labels: string[]): Promise<Json> {
  await x.prompt(a, text);
  const r = await x.k.call("aide_propose", a.pid, { action: "label", args: { session: "web", labels }, why: WHY }, a.ticket);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const m = /^proposed p(\d+): /.exec(String(r.json?.text));
  expect(m, JSON.stringify(r.json)).not.toBeNull();
  await x.stopHook(a, "proposed");
  await x.idle(a.pid, a.uuid, a.win, ord);
  const list = await x.local("GET", "/local/proposals?state=all");
  expect(list.status, JSON.stringify(list.json)).toBe(200);
  const p = (list.json.proposals as Json[]).find((q) => q.id === Number(m?.[1]));
  expect(p, `p${m?.[1]}`).toBeDefined();
  return p;
}

describe("RL-46 AC-9 the marks of a proposal from the turn of a supervised aide", { timeout: 60_000 }, () => {
  it.runIf(process.platform === "linux")("test_AC9_agent_ask_from_a_tracked_shell_is_unprompted_and_a_tui_ask_is_asked_from_tui", async () => {
    s = await As.start();
    const a = await s.running(30301);
    const { shell, leaf } = await twoLevels();
    await s.w.hook(s.p, "SessionStart", shell, { source: "startup" });
    const ord = [{ kind: "interactive", pid: shell, cwd: s.p.repoDir, sessionId: `claude-${shell}`, status: "idle", name: "web" }];
    await s.idle(a.pid, a.uuid, a.win, ord);

    // An ask from a process two levels below the tracked session `web`: an agent turn.
    const ag = await s.asked("label web for me", "cli", leaf);
    expect(ag.origin).toBe("agent");
    const t = await s.turn(ag.turn as number);
    expect(typeof t.askedFrom).toBe("string");
    const p = await proposeIn(s, a, ord, "label web for me", ["a"]);
    expect(p.origin).toBe("agent");
    expect(p.unprompted).toBe(true);
    expect(p.askedFrom).toBe(`cli, session ${t.askedFrom as string}`);
    const line = confirmLine(p as unknown as Proposal, s.w.clock);
    expect(line).toContain(`(proposed by your aide; unprompted; asked from: cli, session ${t.askedFrom as string}`);

    // An ask from the TUI: the person asked; no `unprompted`.
    const tu = await s.asked("label web again", "tui");
    expect(tu.origin).toBe("person");
    const q = await proposeIn(s, a, ord, "label web again", ["b"]);
    expect(q.origin).toBe("person");
    expect(q.unprompted).toBe(false);
    expect(q.askedFrom).toBe("tui");
    const qline = confirmLine(q as unknown as Proposal, s.w.clock);
    expect(qline).toContain("asked from: tui");
    expect(qline).not.toContain("unprompted");
  });
});
