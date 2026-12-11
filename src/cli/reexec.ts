// RL-33: replace this process with the installed mesh, keeping its process id and its terminal.
//
// `process.execve` (Node 22.15+, 23.11+, 24) replaces the process image: same pid, same terminal,
// same tmux pane, same service unit, no old code left in memory. It keeps terminal state (raw mode
// stays as set) and runs no `exit` handler, so `reexec` is called only once the caller has undone
// everything: raw mode off, the alternate screen left, timers cleared, stdin listeners removed and
// stdin paused, the upgrade lock released, and for the daemon its server and store closed. mesh has
// no `exit` handler that cleans up; nothing on this path may rely on one.
//
// Where Node has no `execve` (22.13, 22.14), or it throws, the same command runs as a child that
// inherits the terminal; this process ignores SIGINT (the terminal sends it to the child too),
// passes SIGTERM and SIGHUP on, and resolves with the child's exit code for the caller to return.
import { spawn as nodeSpawn } from "node:child_process";
import { constants } from "node:os";

export type Env = Record<string, string | undefined>;

interface ChildLike {
  once(event: "exit", fn: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  once(event: "error", fn: (e: Error) => void): unknown;
  kill(signal: NodeJS.Signals): unknown;
}

export interface ReexecDeps {
  /** `process.execve` when this Node has it. */
  execve?: ((file: string, args: readonly string[], env: Env) => never) | undefined;
  spawn(file: string, args: readonly string[], opts: { stdio: "inherit"; env: Env }): ChildLike;
  /** Where signals arrive (the process). */
  signals: { on(sig: NodeJS.Signals, fn: () => void): unknown; off(sig: NodeJS.Signals, fn: () => void): unknown };
  /** The process's stdin, checked for the preconditions. */
  stdin?: { isTTY?: boolean; isRaw?: boolean; listenerCount(event: string): number } | undefined;
  log(line: string): void;
}

export class ReexecNotReady extends Error {}

export function processReexecDeps(): ReexecDeps {
  const execve = typeof process.execve === "function" ? process.execve.bind(process) : undefined;
  return {
    execve: execve ? (file, args, env) => execve(file, args, env as NodeJS.ProcessEnv) : undefined,
    spawn: (file, args, opts) => nodeSpawn(file, [...args], { stdio: opts.stdio, env: opts.env as NodeJS.ProcessEnv }),
    signals: process,
    stdin: process.stdin,
    log: (line) => process.stderr.write(`${line}\n`),
  };
}

/** This process's own command line: node, its flags, the script, the arguments. */
export function selfArgv(proc: { execPath: string; execArgv: readonly string[]; argv: readonly string[] } = process): string[] {
  return [proc.execPath, ...proc.execArgv, proc.argv[1] ?? "mesh", ...proc.argv.slice(2)];
}

/** The preconditions `reexec` can see for itself; throws ReexecNotReady naming the first one unmet. */
export function checkReexecReady(argv: readonly string[], stdin: ReexecDeps["stdin"]): void {
  if (argv.length === 0 || !argv[0]) throw new ReexecNotReady("reexec: no program to run");
  if (stdin?.isTTY && stdin.isRaw) throw new ReexecNotReady("reexec: the terminal is still in raw mode");
  for (const event of ["data", "readable", "keypress"]) {
    if (stdin && stdin.listenerCount(event) > 0) throw new ReexecNotReady(`reexec: stdin still has a "${event}" listener`);
  }
}

/**
 * Run `argv` in place of this process. `argv[0]` is the program and also the new argv[0]. With
 * `execve` it does not return; otherwise it resolves with the child's exit code.
 */
export async function reexec(argv: readonly string[], env: Env, deps: ReexecDeps = processReexecDeps()): Promise<number> {
  checkReexecReady(argv, deps.stdin);
  const file = argv[0] as string;
  if (deps.execve) {
    try {
      deps.execve(file, argv, env);
    } catch (e) {
      deps.log(`mesh: execve failed (${e instanceof Error ? e.message : String(e)}); starting the new mesh as a child`);
    }
  }
  return new Promise<number>((resolve) => {
    let child: ChildLike | undefined;
    const ignore = () => {};
    const pass = (sig: NodeJS.Signals) => () => void child?.kill(sig);
    const term = pass("SIGTERM");
    const hup = pass("SIGHUP");
    deps.signals.on("SIGINT", ignore);
    deps.signals.on("SIGTERM", term);
    deps.signals.on("SIGHUP", hup);
    const done = (code: number) => {
      deps.signals.off("SIGINT", ignore);
      deps.signals.off("SIGTERM", term);
      deps.signals.off("SIGHUP", hup);
      resolve(code);
    };
    try {
      child = deps.spawn(file, argv.slice(1), { stdio: "inherit", env });
    } catch (e) {
      deps.log(`mesh: could not start ${file}: ${e instanceof Error ? e.message : String(e)}`);
      done(1);
      return;
    }
    child.once("error", (e) => {
      deps.log(`mesh: could not start ${file}: ${e.message}`);
      done(1);
    });
    child.once("exit", (code, signal) => done(code ?? (signal ? 128 + (constants.signals[signal] ?? 0) : 1)));
  });
}
