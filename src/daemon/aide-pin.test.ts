// RL-55 AC-5 (docs/specs/RL-55.md, REQ-FU-3): a sync reply to a request sent before this
// machine's claim or move does not stop the aide. Written from the spec only. `AidePinClient` runs
// with a fake link (team mode, machine `m1`, a `syncSent` field that the test sets) and fake deps.
// `onSync` gets the `seq` as a second argument, which the 0.1.73 type does not have, so the test
// calls it through a wider type.

import { describe, expect, it } from "vitest";
import type { AidePin } from "../protocol/index.ts";
import { AidePinClient, type AidePinDeps } from "./aide-pin.ts";
import type { HubLink } from "./hub-link.ts";

const pin = (machine: string, since: number): AidePin => ({ machine, name: machine === "m1" ? "one" : "two", since });

interface FakeLink {
  mode: "team";
  offline: boolean;
  syncSent: number;
  calls: { method: string; path: string; body: unknown }[];
  credentials(): { machine: string };
  rpc(method: string, path: string, body: unknown): Promise<unknown>;
}

function setup() {
  const link: FakeLink = {
    mode: "team",
    offline: false,
    syncSent: 0,
    calls: [],
    credentials: () => ({ machine: "m1" }),
    rpc(method, path, body) {
      this.calls.push({ method, path, body });
      if (method === "POST" && path === "/v1/machines/m1/aide") return Promise.resolve({ aide: pin("m1", 200) });
      return Promise.resolve({ aide: null });
    },
  };
  const moved: AidePin[] = [];
  const logs: string[] = [];
  const deps: AidePinDeps = {
    link: () => link as unknown as HubLink,
    log: (l) => void logs.push(l),
    waitMs: () => 5_000,
    live: () => true,
    moved: (p) => void moved.push(p),
  };
  const c = new AidePinClient(deps);
  const sync = (p: AidePin | null, seq?: number): void => {
    const f = c.onSync as unknown as (this: AidePinClient, p: AidePin | null, seq?: number) => void;
    if (seq === undefined) f.call(c, p);
    else f.call(c, p, seq);
  };
  const ignored = () => logs.filter((l) => l.startsWith("aide pin: a sync reply names") && l.endsWith("but it was sent before this machine's claim; ignored"));
  return { link, c, sync, moved, logs, ignored };
}

describe("RL-55 AC-5 the fence of the aide pin client", () => {
  it("RL-55 AC-5 a reply with seq <= fence after the claim calls no moved, keeps the view here, and logs the ignored line once", async () => {
    const t = setup();
    t.link.syncSent = 4;
    expect(await t.c.claim()).toStrictEqual({ ok: true });
    expect(t.c.view()).toMatchObject({ state: "here", machine: "m1", since: 200 });
    t.sync(pin("m2", 100), 4);
    expect(t.moved).toStrictEqual([]);
    expect(t.c.view()).toMatchObject({ state: "here", machine: "m1", since: 200 });
    t.sync(pin("m2", 100), 4);
    expect(t.moved).toStrictEqual([]);
    expect(t.ignored()).toStrictEqual(["aide pin: a sync reply names two (m2), but it was sent before this machine's claim; ignored"]);
  });

  it("RL-55 AC-5 then a reply with seq 5 and a smaller since (clock skew) calls moved once", async () => {
    const t = setup();
    t.link.syncSent = 4;
    await t.c.claim();
    t.sync(pin("m2", 100), 4);
    expect(t.moved).toStrictEqual([]);
    t.sync(pin("m2", 100), 5);
    expect(t.moved).toStrictEqual([pin("m2", 100)]);
  });

  it("RL-55 AC-5 then a reply with seq 5 and a larger since calls moved once", async () => {
    const t = setup();
    t.link.syncSent = 4;
    await t.c.claim();
    t.sync(pin("m2", 100), 4);
    expect(t.moved).toStrictEqual([]);
    t.sync(pin("m2", 300), 5);
    expect(t.moved).toStrictEqual([pin("m2", 300)]);
  });

  it("RL-55 AC-5 with the cache local a reply with seq 1 calls moved; after a claim a reply with no seq calls moved, one with seq <= fence does not", async () => {
    const t = setup();
    t.link.syncSent = 1;
    expect(t.c.view().state).toBe("local");
    t.sync(pin("m2", 100), 1);
    expect(t.moved).toHaveLength(1);
    t.link.syncSent = 4;
    await t.c.claim();
    expect(t.c.view().state).toBe("here");
    t.sync(pin("m2", 100), 3);
    expect(t.moved, "seq 3 <= fence 4 is ignored").toHaveLength(1);
    expect(t.c.view().state).toBe("here");
    t.sync(pin("m2", 100));
    expect(t.moved, "a reply with no seq is acted on").toHaveLength(2);
  });

  it("RL-55 AC-5 after move() answers a pin on m1 while syncSent is 7: seq 7 is ignored, seq 8 calls moved", async () => {
    const t = setup();
    t.sync(pin("m2", 100), 1);
    expect(t.c.view().state).toBe("elsewhere");
    const before = t.moved.length;
    t.link.syncSent = 7;
    const r = await t.c.move();
    expect(r.pin).toMatchObject({ state: "here", machine: "m1" });
    t.sync(pin("m2", 100), 7);
    expect(t.moved).toHaveLength(before);
    expect(t.c.view()).toMatchObject({ state: "here", machine: "m1" });
    t.sync(pin("m2", 100), 8);
    expect(t.moved).toHaveLength(before + 1);
  });

  it("RL-55 AC-5 after forget() the fence is 0: a reply that names m2 with seq 1 is acted on", async () => {
    const t = setup();
    t.link.syncSent = 4;
    await t.c.claim();
    t.sync(pin("m2", 100), 1);
    expect(t.moved, "before forget, seq 1 <= fence 4 is ignored").toStrictEqual([]);
    t.c.forget();
    // A reply that names this machine puts the cache back to `here` with no claim (no new fence).
    t.sync(pin("m1", 200), 1);
    expect(t.c.view().state).toBe("here");
    t.sync(pin("m2", 100), 1);
    expect(t.moved).toStrictEqual([pin("m2", 100)]);
  });
});
