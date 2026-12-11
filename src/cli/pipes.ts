// The reader of mesh's output went away (`mesh pulse show p-3 | head -1`): stop quietly.

import type { EventEmitter } from "node:events";

interface Proc {
  stdout: EventEmitter;
  stderr: EventEmitter;
  exitCode?: number | string | null | undefined;
  exit(code?: number): never;
}

let holds = 0;
const dead = new WeakSet<EventEmitter>();

/**
 * RL-33: while held (an upgrade holds its lock), an error on stdout or stderr (EPIPE from a closed
 * pipe, EIO from a closed terminal) is swallowed instead of ending the process, so the upgrade runs
 * to its end. A stream that failed while held stays quiet for the rest of the process. Returns the
 * release; holds nest.
 */
export function holdOutput(): () => void {
  holds++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds--;
  };
}

/**
 * Exits quietly when stdout or stderr is a pipe whose reader has closed (EPIPE), instead of
 * dying on an unhandled 'error' event with a stack trace. Stdout closed by its reader exits 0 (the
 * reader took what it wanted, like `head`); stderr closed keeps the exit code set so far. Any other
 * stream error is thrown as before. While `holdOutput` holds, every stream error is swallowed.
 */
export function exitQuietlyOnClosedPipe(proc: Proc): void {
  const on = (stream: EventEmitter, code: () => number) =>
    stream.on("error", (e: NodeJS.ErrnoException) => {
      if (holds > 0 || dead.has(stream)) {
        dead.add(stream);
        return;
      }
      if (e.code !== "EPIPE") throw e;
      proc.exit(code());
    });
  on(proc.stdout, () => 0);
  on(proc.stderr, () => (typeof proc.exitCode === "number" ? proc.exitCode : 0));
}
