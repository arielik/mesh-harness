// RL-53 the aide scope (docs/specs/RL-53.md): `aide.scope` `person` (default, the pin of RL-48) or
// `machine` (one aide per daemon). The daemon part with the RL-48 kit (machines of ann on a World
// hub), the setup part with the RL-45 CLI kit.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mesh as pinMesh, Pk } from "./helpers/aide-pin-kit.ts";
import { mesh } from "./helpers/aide-session-kit.ts";

let k: Pk | undefined;
const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await k?.stop();
  k = undefined;
  for (const x of dirs.splice(0)) rmSync(x, { recursive: true, force: true });
});

const PER_MACHINE = "aide scope machine: this machine has its own aide";
const SCOPE_MACHINE = "the aide scope of this machine is machine, so it has its own aide and uses no pin; for one aide across your machines: mesh setup --aide-scope person";
const sigterms = (b: { p: { signals: { pid: number; signal: string }[] } }, pid: number) => b.p.signals.filter((s) => s.pid === pid && s.signal === "SIGTERM");

describe("RL-53 the daemon with aide scope machine", { timeout: 30_000 }, () => {
  it("test_scope_machine_starts_while_another_machine_holds_the_pin_and_sends_no_pin_request", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap", { aide: { enabled: true, scope: "machine" } });
    await k.idleAide(A, 5101);
    await k.w.flush();
    const n0 = B.p.requests.length;
    await k.idleAide(B, 5102);
    expect(k.pinCalls(B, n0)).toStrictEqual([]);
    expect(B.windows).toHaveLength(1);
    // The pin stays on the first; its aide is not stopped either.
    expect((await k.extra(A)).aide).toBeDefined();
    expect((await k.extra(B)).aide).toBeUndefined();
    await k.sync(A);
    await k.sync(B);
    expect(sigterms(A, 5101)).toHaveLength(0);
    expect(sigterms(B, 5102)).toHaveLength(0);
    expect((await k.state(A)).state).toBe("idle");
    expect((await k.state(B)).state).toBe("idle");
    expect((await k.state(B)).pin).toStrictEqual({ state: "local", reason: PER_MACHINE });
    expect((await k.state(A)).pin).toMatchObject({ state: "here" });
  });

  it("test_scope_machine_on_the_holder_releases_the_pin_at_the_next_sync_and_keeps_its_aide", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap");
    await k.idleAide(A, 5201);
    expect((await k.extra(A)).aide).toBeDefined();
    // The person switches the holder to machine (daemon.json changes; no restart).
    A.aide = { enabled: true, scope: "machine" };
    k.writeConfig(A);
    const n0 = A.p.requests.length;
    await k.sync(A);
    await k.until(async () => (await k?.extra(A))?.aide === undefined, "the pin released");
    expect(k.pinCalls(A, n0)).toStrictEqual([{ method: "POST", path: `/v1/machines/${A.machine}/aide/release` }]);
    const ev = await k.pinnedEvents();
    expect(ev.at(-1)).toMatchObject({ payload: { machine: null, from: A.machine, cause: "release" } });
    // Its aide goes on; more syncs send no more releases.
    await k.sync(A);
    expect(k.pinCalls(A, n0)).toHaveLength(1);
    expect(sigterms(A, 5201)).toHaveLength(0);
    expect((await k.state(A)).state).toBe("idle");
    // The other machine (scope person) claims the free pin and starts.
    const b = await k.ask(B, "and here?");
    expect(b.status, JSON.stringify(b.json)).toBe(202);
    expect((await k.extra(B)).aide).toBeDefined();
    // A pin elsewhere does not stop the machine-scoped aide.
    await k.sync(A);
    expect(sigterms(A, 5201)).toHaveLength(0);
  });

  it("test_scope_machine_move_is_aide_scope_machine_and_release_still_works", async () => {
    k = await Pk.start();
    const A = await k.box("desk", { aide: { enabled: true, scope: "machine" } });
    const l = await k.local(A, "POST", "/local/aide/move", {});
    expect(l.status).toBe(409);
    expect(l.json).toStrictEqual({ code: "aide-scope-machine", error: SCOPE_MACHINE });
    const r = await pinMesh(A.p.dir, ["aide", "move", "--here"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(SCOPE_MACHINE);
    const rel = await k.local(A, "POST", "/local/aide/release", {});
    expect(rel.status, JSON.stringify(rel.json)).toBe(200);
  });

  it("test_scope_person_back_on_a_machine_aide_stops_when_the_pin_is_elsewhere", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap", { aide: { enabled: true, scope: "machine" } });
    await k.idleAide(A, 5401);
    await k.idleAide(B, 5402);
    B.aide = { enabled: true };
    k.writeConfig(B);
    await k.sync(B);
    await k.until(() => sigterms(B, 5402).length === 1, "the aide of lap ends as after a move");
    expect((await k.state(B)).pin).toMatchObject({ state: "elsewhere", machine: A.machine });
  });

  it("test_a_bad_aide_key_is_scope_person", async () => {
    k = await Pk.start();
    const A = await k.box("desk");
    const B = await k.box("lap", { aide: { enabled: true, scope: "everywhere" } });
    expect((await k.ask(A, "what runs?")).status).toBe(202);
    const n0 = B.p.requests.length;
    await k.sync(B);
    expect((await k.state(B)).pin).toMatchObject({ state: "elsewhere" });
    expect(k.pinCalls(B, n0)).toStrictEqual([]);
  });
});

describe("RL-53 mesh setup --aide-scope", { timeout: 60_000 }, () => {
  const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
  const runner = async (cmd: string, args: readonly string[]) => (args[0] === "--version" && cmd === "claude" ? ok("2.1.349 (Claude Code)\n") : ok());

  async function setUp(aide?: unknown): Promise<{ root: string; file: string }> {
    const root = mkdtempSync(join(tmpdir(), "mesh-rl53-setup-"));
    dirs.push(root);
    const r = await mesh(undefined, ["setup", "--port", "31996"], { root, runner });
    expect(r.code, r.err).toBe(0);
    const file = join(root, "daemon.json");
    if (aide !== undefined) writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), aide }, null, 2));
    return { root, file };
  }
  const aideOf = (file: string) => JSON.parse(readFileSync(file, "utf8")).aide;

  it("test_machine_and_person_change_only_scope_and_print_their_line", async () => {
    const raw = { enabled: true, model: "m1", digest: 30, later: { x: 1 } };
    const { root, file } = await setUp(raw);
    const m = await mesh(undefined, ["setup", "--aide-scope", "machine"], { root, runner });
    expect(m.code, m.err).toBe(0);
    expect(aideOf(file)).toStrictEqual({ ...raw, scope: "machine" });
    expect(`${m.out}\n${m.err}`).toContain("The aide scope is machine: this machine has its own aide");
    const p = await mesh(undefined, ["setup", "--aide-scope", "person"], { root, runner });
    expect(p.code, p.err).toBe(0);
    expect(aideOf(file)).toStrictEqual({ ...raw, scope: "person" });
    expect(`${p.out}\n${p.err}`).toContain("The aide scope is person: one aide across your machines");
  });

  it("test_a_bad_value_writes_nothing", async () => {
    const { root, file } = await setUp({ enabled: true });
    const before = readFileSync(file, "utf8");
    for (const v of ["user", "", "Machine"]) {
      const r = await mesh(undefined, ["setup", "--aide-scope", v], { root, runner });
      expect(r.code, v).toBe(2);
      expect(r.err, v).toContain("--aide-scope is person or machine");
      expect(readFileSync(file, "utf8"), v).toBe(before);
    }
  });

  it("test_with_another_aide_flag_in_one_call", async () => {
    const { root, file } = await setUp({ enabled: false });
    const r = await mesh(undefined, ["setup", "--aide", "on", "--aide-scope", "machine"], { root, runner });
    expect(r.code, r.err).toBe(0);
    expect(aideOf(file)).toStrictEqual({ enabled: true, scope: "machine" });
  });
});
