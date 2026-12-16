/**
 * RL-43: run at most `n` calls at the same time; the other calls wait in a queue. `stop(err)` ends
 * the queue: each call that waits, and each later call, rejects with `err` and does not start. A
 * call that runs already ends with its own bound.
 */
export interface Limiter {
  run<T>(f: () => Promise<T>): Promise<T>;
  stop(err: Error): void;
}

export function limiter(n: number): Limiter {
  let active = 0;
  let stopped: Error | undefined;
  const waiting: (() => void)[] = [];
  return {
    async run<T>(f: () => Promise<T>): Promise<T> {
      while (active >= n && stopped === undefined) await new Promise<void>((r) => waiting.push(r));
      if (stopped !== undefined) throw stopped;
      active++;
      try {
        return await f();
      } finally {
        active--;
        waiting.shift()?.();
      }
    },
    stop(err: Error): void {
      stopped = err;
      for (const wake of waiting.splice(0)) wake();
    },
  };
}
