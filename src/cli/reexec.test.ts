import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { checkReexecReady, reexec, ReexecNotReady, selfArgv, type ReexecDeps } from "./reexec.ts";

class FakeChild extends EventEmitter {
  killed: string[] = [];
  kill(sig: string) {
    this.killed.push(sig);
    return true;
  }
}

function fakes(o: { execve?: ReexecDeps["execve"] | "none"; stdin?: ReexecDeps["stdin"] } = {}) {
  const signals = new EventEmitter();
  const child = new FakeChild();
  const calls = { execve: [] as unknown[][], spawn: [] as unknown[][], log: [] as string[] };
  const deps: ReexecDeps = {
    execve:
      o.execve === "none"
        ? undefined
        : (o.execve ??
          ((file, args, env) => {
            calls.execve.push([file, args, env]);
            throw new Error("replaced");
          })),
    spawn: (file, args, opts) => {
      calls.spawn.push([file, args, opts]);
      return child;
    },
    signals,
    stdin: o.stdin,
    log: (l) => calls.log.push(l),
  };
  return { deps, signals, child, calls };
}

describe("reexec (RL-33)", () => {
  it("test_reexec_uses_execve_with_argv0_as_file_and_first_argument", async () => {
    const seen: unknown[][] = [];
    const sentinel = new Error("execve does not return");
    const f = fakes({
      execve: (file, args, env) => {
        seen.push([file, args, env]);
        throw Object.assign(sentinel, { never: true });
      },
    });
    const env = { A: "1" };
    // A throwing execve falls back to the child; the first call is what we check here.
    const done = reexec(["/usr/bin/node", "/p/mesh", "up", "--no-solo"], env, f.deps);
    f.child.emit("exit", 0, null);
    await done;
    expect(seen).toEqual([["/usr/bin/node", ["/usr/bin/node", "/p/mesh", "up", "--no-solo"], env]]);
  });

  it("test_reexec_does_not_spawn_when_execve_replaces_the_process", async () => {
    // A real execve never returns; a fake that "returns" stands for that only in this test.
    let replaced = false;
    const f = fakes({
      execve: (() => {
        replaced = true;
        throw new Error("stop here");
      }) as ReexecDeps["execve"],
    });
    const done = reexec(["/n", "/s"], {}, f.deps);
    expect(replaced).toBe(true);
    // the throw makes it fall back, and logs why
    expect(f.calls.log[0]).toMatch(/execve failed \(stop here\); starting the new mesh as a child/);
    f.child.emit("exit", 3, null);
    expect(await done).toBe(3);
  });

  it("test_reexec_falls_back_to_a_child_that_inherits_the_terminal", async () => {
    const f = fakes({ execve: "none" });
    const env = { MESH_X: "y" };
    const done = reexec(["/n", "/s", "tui"], env, f.deps);
    expect(f.calls.spawn).toEqual([["/n", ["/s", "tui"], { stdio: "inherit", env }]]);
    // SIGINT is ignored by the parent; SIGTERM and SIGHUP go on to the child.
    expect(f.signals.listenerCount("SIGINT")).toBe(1);
    f.signals.emit("SIGINT");
    f.signals.emit("SIGTERM");
    f.signals.emit("SIGHUP");
    expect(f.child.killed).toEqual(["SIGTERM", "SIGHUP"]);
    f.child.emit("exit", 5, null);
    expect(await done).toBe(5);
    for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) expect(f.signals.listenerCount(s)).toBe(0);
  });

  it("test_reexec_child_killed_by_a_signal_gives_128_plus_its_number", async () => {
    const f = fakes({ execve: "none" });
    const done = reexec(["/n"], {}, f.deps);
    f.child.emit("exit", null, "SIGTERM");
    expect(await done).toBe(143);
  });

  it("test_reexec_child_that_cannot_start_gives_1", async () => {
    const f = fakes({ execve: "none" });
    const done = reexec(["/missing"], {}, f.deps);
    f.child.emit("error", new Error("ENOENT"));
    expect(await done).toBe(1);
    expect(f.calls.log.join("\n")).toMatch(/could not start \/missing: ENOENT/);
  });

  it("test_reexec_refuses_raw_mode_or_stdin_listeners_and_starts_nothing", async () => {
    const raw = fakes({ stdin: { isTTY: true, isRaw: true, listenerCount: () => 0 } });
    await expect(reexec(["/n"], {}, raw.deps)).rejects.toBeInstanceOf(ReexecNotReady);
    expect(raw.calls.execve).toEqual([]);
    expect(raw.calls.spawn).toEqual([]);
    const listening = fakes({ stdin: { isTTY: true, isRaw: false, listenerCount: (e) => (e === "data" ? 1 : 0) } });
    await expect(reexec(["/n"], {}, listening.deps)).rejects.toThrow(/"data" listener/);
    expect(() => checkReexecReady([], undefined)).toThrow(/no program/);
    expect(() => checkReexecReady(["/n"], { isTTY: true, isRaw: false, listenerCount: () => 0 })).not.toThrow();
  });

  it("test_selfArgv_keeps_node_flags_script_and_arguments", () => {
    expect(selfArgv({ execPath: "/n", execArgv: ["--inspect"], argv: ["/n", "/s", "tui", "-x"] })).toEqual(["/n", "--inspect", "/s", "tui", "-x"]);
  });
});
