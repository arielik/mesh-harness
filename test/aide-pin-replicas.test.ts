// RL-48 AC-1 (the replica part, REQ-PIN-3): two hub replicas over one database. Claims of two
// machines of one person, sent at the same time to the two replicas, give one 200 and one 409
// `aide-elsewhere`, and one machine row has the pin. A SQLite file always; Postgres when
// MESH_TEST_PG_URL is set (the form of test/fleet-pause-replicas.test.ts). Written from
// docs/specs/RL-48.md only, blind to the implementation.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { sha256 } from "../src/auth/index.ts";
import { buildHubConfig, startHub, type RunningHub } from "../src/hub/index.ts";
import { HubStore } from "../src/store/index.ts";
import { PG_URL, PgFixture } from "./helpers/pg.ts";
import type { Json } from "./helpers/world.ts";

const pgdb = new PgFixture();
const dirs: string[] = [];
const hubs: RunningHub[] = [];
const stores: HubStore[] = [];

afterEach(async () => {
  for (const h of hubs.splice(0)) await h.stop().catch(() => undefined);
  for (const s of stores.splice(0)) await s.close().catch(() => undefined);
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
afterAll(async () => {
  await pgdb.end();
});

async function call(hub: RunningHub, method: "GET" | "POST", path: string, token?: string, b?: unknown): Promise<{ status: number; json: Json }> {
  const res = await fetch(hub.url + path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(b !== undefined ? { body: JSON.stringify(b) } : {}),
  });
  const text = await res.text();
  let json: Json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

async function replicas(db: string): Promise<{ a: RunningHub; b: RunningHub; store: HubStore }> {
  const config = () =>
    buildHubConfig({ listen: "127.0.0.1:0", db, auth: { providers: [{ id: "team", kind: "token", users: [{ name: "ann", token_sha256: sha256("ann-token-secret") }] }] } }, { baseDir: "/", env: {} });
  const open = async () => {
    const s = await HubStore.open(db);
    stores.push(s);
    const h = await startHub(config(), { store: s, tickMs: 0 });
    hubs.push(h);
    return { h, s };
  };
  const a = await open();
  const b = await open();
  return { a: a.h, b: b.h, store: a.s };
}

async function login(hub: RunningHub, hostname: string, install: string): Promise<{ token: string; machine: string }> {
  const r = await call(hub, "POST", "/auth/team/login", undefined, { token: "ann-token-secret", hostname, install });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return { token: r.json.token as string, machine: r.json.machine as string };
}

async function oneHolder(db: string): Promise<void> {
  const { a, b, store } = await replicas(db);
  const desk = await login(a, "ann-desk", "inst-ann-desk");
  const lap = await login(b, "ann-laptop", "inst-ann-lap");
  // Several rounds: each round releases the pin first, then both machines claim at once.
  for (let round = 0; round < 5; round++) {
    const holder = (await call(a, "POST", "/v1/sync", desk.token, {})).json.aide as Json;
    if (holder) {
      const owner = holder.machine === desk.machine ? desk : lap;
      expect((await call(a, "POST", `/v1/machines/${owner.machine}/aide/release`, owner.token, {})).status).toBe(200);
    }
    const [x, y] = await Promise.all([
      call(a, "POST", `/v1/machines/${desk.machine}/aide`, desk.token, { take: false }),
      call(b, "POST", `/v1/machines/${lap.machine}/aide`, lap.token, { take: false }),
    ]);
    expect([x.status, y.status].sort(), `round ${round}: ${JSON.stringify([x.json, y.json])}`).toStrictEqual([200, 409]);
    const loser = x.status === 409 ? x : y;
    const winner = x.status === 200 ? x : y;
    expect(loser.json.code).toBe("aide-elsewhere");
    expect(loser.json.details.machine).toBe(winner.json.aide.machine);
    const rows = await store.db.all<{ id: string; extra: string | null }>("SELECT id, extra FROM machine ORDER BY id");
    const pinnedRows = rows.filter((r) => r.extra && (JSON.parse(r.extra) as Json).aide !== undefined).map((r) => r.id);
    expect(pinnedRows, `round ${round}`).toStrictEqual([winner.json.aide.machine]);
  }
}

describe("RL-48 AC-1 two hub replicas", { timeout: 60_000 }, () => {
  it("test_AC1_replicas sqlite", async () => {
    const d = mkdtempSync(join(tmpdir(), "mesh-rl48-rep-"));
    dirs.push(d);
    await oneHolder(join(d, "hub.db"));
  });

  it.skipIf(!PG_URL)("test_AC1_replicas postgres", async () => {
    await oneHolder(await pgdb.fresh());
  });
});
