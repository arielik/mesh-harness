// RL-43 unit tests of src/core/limiter.ts (docs/specs/RL-43.md REQ-SR-2, review r1 N1 and N2): at
// most `n` calls run at the same time; `stop` rejects the calls that wait and the later calls.

import { describe, expect, it } from "vitest";
import { limiter } from "./limiter.ts";

const tick = () => new Promise<void>((r) => setImmediate(r));

function gate() {
  let open!: () => void;
  const p = new Promise<void>((r) => (open = r));
  return { p, open };
}

describe("RL-43 REQ-SR-2 limiter", () => {
  it("RL-43 at most n calls are open at the same time; all of them end", async () => {
    const lim = limiter(4);
    let open = 0;
    let most = 0;
    const gates = Array.from({ length: 10 }, gate);
    const calls = gates.map((g, i) =>
      lim.run(async () => {
        open++;
        most = Math.max(most, open);
        await g.p;
        open--;
        return i;
      }),
    );
    await tick();
    expect(open).toBe(4);
    for (const g of gates) {
      g.open();
      await tick();
      expect(open).toBeLessThanOrEqual(4);
    }
    expect(await Promise.all(calls)).toStrictEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(most).toBe(4);
  });

  it("RL-43 stop rejects the calls that wait and the later calls; the open calls end", async () => {
    const lim = limiter(2);
    const started: number[] = [];
    const g = gate();
    const calls = [0, 1, 2, 3].map((i) =>
      lim.run(async () => {
        started.push(i);
        await g.p;
        return i;
      }),
    );
    const settled = calls.map((c) => c.then((v) => ({ v }), (e: unknown) => ({ e })));
    await tick();
    expect(started).toStrictEqual([0, 1]);
    const err = new Error("deadline");
    lim.stop(err);
    expect(await settled[2]).toStrictEqual({ e: err });
    expect(await settled[3]).toStrictEqual({ e: err });
    await expect(lim.run(async () => 9)).rejects.toBe(err);
    g.open();
    expect(await settled[0]).toStrictEqual({ v: 0 });
    expect(await settled[1]).toStrictEqual({ v: 1 });
    expect(started).toStrictEqual([0, 1]);
  });
});
