// RL-46 the commands of REQ-PR-13: `mesh proposals [--all] [--json]` (AC-16) and `mesh proposal
// confirm|reject` (AC-7), against the real daemon of the proposal kit, with the injected `isTTY` and
// a fake `/local/in-session`. Written from docs/specs/RL-46.md only, blind to the implementation.
//
// Seam (the spec names `src/cli/aide-commands.ts` and "the `isTTY` dep as RL-44 REQ-AD-3", not the
// export): `proposalCommand(args, deps)` of src/cli/aide-commands.ts runs `mesh proposal <args>`
// with the CLI environment and `isTTY` in one object, as RL-44's `aideCommand`. The answer to
// `Confirm p<id>? [y/N]` comes from `CliEnv.readLine`. `mesh proposals` and the usage cases run
// through `meshCommands` as `mesh ...`. `/local/in-session` (RL-45 REQ-AS-8) is answered by the test.

import { createServer } from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatch } from "../src/cli/commands.ts";
import type { CliEnv } from "../src/cli/context.ts";
import { meshCommands } from "../src/cli/mesh-commands.ts";
import { resolvePaths } from "../src/protocol/index.ts";
import { need } from "./helpers/aide-kit.ts";
import { hhmm, Pr, WHY } from "./helpers/proposal-kit.ts";
import type { Json } from "./helpers/world.ts";

let x: Pr | undefined;
const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await x?.stop();
  x = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Req {
  method: string;
  path: string;
  search: string;
  body?: Json;
}
interface Run {
  code: number;
  out: string;
  err: string;
  requests: Req[];
  prompts: string[];
}
interface CliOpts {
  /** The answer to the question (absent: no `readLine`). */
  answer?: string;
  /** Runs while the question is open, before the answer. */
  whileAsked?: () => Promise<void>;
  /** What `/local/in-session` says (default false). */
  inSession?: boolean;
  /** A fetch of the CLI that the test answers itself (return undefined to send it). */
  intercept?: (r: Req) => Response | Promise<Response> | undefined;
  root?: string;
}

/** Run `body` with a CLI environment as on ann's machine; records the requests and their bodies. */
async function withCli(root: string, o: CliOpts, body: (c: CliEnv) => Promise<number>): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const prompts: string[] = [];
  const env = { MESH_CONFIG_DIR: root, MESH_STATE_DIR: join(root, "state"), CLAUDE_CONFIG_DIR: join(root, "claude") };
  const c: CliEnv = {
    io: { out: (t) => out.push(t.endsWith("\n") ? t.slice(0, -1) : t), err: (t) => err.push(t.endsWith("\n") ? t.slice(0, -1) : t) },
    paths: resolvePaths(env, root),
    env,
    cwd: root,
    self: ["mesh"],
    version: "0.0.0",
    ...(o.answer !== undefined
      ? {
          readLine: async (prompt: string) => {
            prompts.push(prompt);
            await o.whileAsked?.();
            return o.answer as string;
          },
        }
      : {}),
  };
  const requests: Req[] = [];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const r: Req = { method: init?.method ?? "GET", path: url.pathname, search: url.search, ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}) };
    requests.push(r);
    if (r.path === "/local/in-session") return Response.json({ inSession: o.inSession === true, ...(o.inSession ? { sid: "s-x" } : {}) });
    const fake = await o.intercept?.(r);
    if (fake) return fake;
    return real(input, init);
  });
  vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
    out.push(Buffer.from(chunk as never).toString("utf8").replace(/\n$/, ""));
    return true;
  }) as typeof process.stdout.write);
  let code: number;
  try {
    code = await body(c);
  } catch (e) {
    err.push(`mesh: ${e instanceof Error ? e.message : String(e)}`);
    code = 1;
  } finally {
    vi.restoreAllMocks();
  }
  return { code, out: out.join("\n"), err: err.join("\n"), requests, prompts };
}

const mesh = (root: string, args: string[], o: CliOpts = {}) => withCli(root, o, (c) => dispatch(args, meshCommands(c), "0.0.0", (t) => c.io.out(t)));

/** `mesh proposal <args>` through `proposalCommand(args, deps)` with the injected `isTTY`. */
async function proposal(root: string, args: string[], o: CliOpts & { tty?: boolean } = {}): Promise<Run> {
  const proposalCommand = await need("src/cli/aide-commands.ts", "proposalCommand");
  return withCli(root, o, (c) => proposalCommand(args, { ...c, isTTY: () => o.tty ?? true }));
}

const closedPort = () =>
  new Promise<number>((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const a = srv.address();
      srv.close(() => resolve(typeof a === "object" && a ? a.port : 0));
    });
  });

const decides = (r: Run) => r.requests.filter((q) => q.path === "/local/proposal-decide");
const holds = (r: Run) => r.requests.filter((q) => q.path === "/local/proposal-hold");

// ---------------------------------------------------------------------------------------------

describe("RL-46 AC-16 mesh proposals", { timeout: 60_000 }, () => {
  it("test_AC16_none", async () => {
    x = await Pr.start();
    const a = await mesh(x.p.dir, ["proposals"]);
    expect([a.code, a.out], a.err).toEqual([0, "No open proposals."]);
    const b = await mesh(x.p.dir, ["proposals", "--all"]);
    expect([b.code, b.out], b.err).toEqual([0, "No proposals."]);
  });

  it("test_AC16_lines_marks_why_and_result", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    await x.session(3002, "api");
    const a = await x.proposeOk("label", { session: "web", labels: ["a"] });
    const b = await x.proposeOk("say", { to: "api", text: "first line\nsecond line" });
    const pa = await x.get(a);
    const r = await mesh(x.p.dir, ["proposals"]);
    expect(r.code, r.err).toBe(0);
    const lines = r.out.split("\n");
    expect(lines).toContain(`p${a} open ${hhmm(pa.createdAt)} label · Add the labels a to web`);
    // The first line of the line only.
    expect(lines).toContain(`p${b} open ${hhmm(pa.createdAt)} say · Send this text to api on box:`);
    expect(r.out).not.toContain("second line");
    expect(lines.some((l) => /^ {3}marks: \(?proposed by your aide/.test(l)), r.out).toBe(true);
    expect(lines).toContain(`   why (the aide's words): ${WHY}`);
    // A decided one shows its result with --all.
    expect((await x.confirm(a)).state).toBe("done");
    const all = await mesh(x.p.dir, ["proposals", "--all"]);
    expect(all.out.split("\n")).toContain("   result: ok: labels of web: a");
    expect(all.out).toContain(`p${a} done `);
    const open = await mesh(x.p.dir, ["proposals"]);
    expect(open.out).not.toContain(`p${a} `);
  });

  it("test_AC16_json_and_a_hub_title_with_an_escape", async () => {
    x = await Pr.start();
    const G = await x.goal([{ id: "a", title: "Fix \x1b[2J the build" }]);
    await x.proposeOk("assign", { target: `${G}.a`, to: "tab" });
    const r = await mesh(x.p.dir, ["proposals"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).not.toContain("\x1b");
    expect(r.out).toContain(`Offer step ${G}.a "Fix`);
    const j = await mesh(x.p.dir, ["proposals", "--all", "--json"]);
    expect(j.code, j.err).toBe(0);
    expect(j.out).not.toContain("\x1b");
    const parsed = JSON.parse(j.out);
    expect(parsed.proposals.map((p: Json) => p.id)).toEqual((await x.list("all")).map((p) => p.id));
    expect(j.requests.some((q) => q.path === "/local/proposals" && q.search === "?state=all")).toBe(true);
  });

  it("test_AC16_no_daemon", async () => {
    const root = mkdtempSync(join(tmpdir(), "mesh-prop-cli-"));
    dirs.push(root);
    writeFileSync(join(root, "daemon.json"), JSON.stringify({ port: await closedPort(), key: "k".repeat(32) }));
    const r = await mesh(root, ["proposals"]);
    expect([r.code, r.err]).toEqual([1, "mesh is not running here: mesh up"]);
  });
});

// ---------------------------------------------------------------------------------------------

describe("RL-46 AC-7 mesh proposal confirm|reject", { timeout: 60_000 }, () => {
  it("test_AC7_no_terminal_exit_2_and_no_request", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    const r = await proposal(x.p.dir, ["confirm", String(id)], { tty: false, answer: "y" });
    expect([r.code, r.err]).toEqual([2, "mesh proposal confirm asks you in a terminal"]);
    expect(r.requests).toEqual([]);
    expect(r.prompts).toEqual([]);
  });

  it("test_AC7_inside_a_tracked_session_exit_1_and_no_decide", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    const r = await proposal(x.p.dir, ["confirm", `p${id}`], { inSession: true, answer: "y" });
    expect(r.code).toBe(1);
    expect(r.err).toBe("mesh proposal confirm runs in your own terminal, not inside a session that mesh tracks; confirm it in mesh (T)");
    const ask = r.requests.find((q) => q.path === "/local/in-session");
    expect(ask?.search).toBe(`?pid=${process.pid}`);
    expect(decides(r)).toEqual([]);
    expect((await x.get(id)).state).toBe("open");
  });

  it("test_AC7_y_confirms_with_surface_cli_and_the_pid", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    const r = await proposal(x.p.dir, ["confirm", `p${id}`], { answer: "y" });
    expect(r.code, r.err).toBe(0);
    expect(r.prompts).toEqual([`Confirm p${id}? [y/N]`]);
    expect(r.out).toContain(`Add the labels a to web? (proposed by your aide`);
    expect(r.out.split("\n")).toContain(`p${id} done: labels of web: a`);
    expect(decides(r).map((q) => q.body)).toEqual([{ id, decision: "confirm", surface: "cli", pid: process.pid }]);
    // The hold: taken before the question, released after.
    const hs = holds(r);
    expect(hs[0]?.body).toEqual({ id });
    expect(hs.at(-1)?.body).toEqual({ id, release: true });
    expect(r.requests.indexOf(hs[0] as Req)).toBeLessThan(r.requests.indexOf(decides(r)[0] as Req));
    expect((await x.get(id)).decided.surface).toBe("cli");
  });

  it("test_AC7_the_hold_is_renewed_every_20s_while_the_question_is_open", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    // Catch the renew timer of the command: its callback runs twice while the question is open.
    const timers: { fn: () => void; ms: number | undefined }[] = [];
    const cleared: unknown[] = [];
    const realSet = globalThis.setInterval;
    const realClear = globalThis.clearInterval;
    let mine: ReturnType<typeof setInterval> | undefined;
    globalThis.setInterval = ((fn: () => void, ms?: number) => {
      if (ms !== 20_000) return realSet(fn, ms);
      // The renew timer does not run by itself here: the test calls it.
      const t = realSet(() => undefined, 1_000_000);
      t.unref();
      timers.push({ fn, ms });
      mine = t;
      return t;
    }) as typeof setInterval;
    globalThis.clearInterval = ((t: ReturnType<typeof setInterval> | undefined) => {
      if (t !== undefined && t === mine) cleared.push(t);
      realClear(t);
    }) as typeof clearInterval;
    let r: Run;
    try {
      r = await proposal(x.p.dir, ["confirm", `p${id}`], {
        answer: "n",
        whileAsked: async () => {
          expect(timers, "one renew timer of 20 s").toHaveLength(1);
          timers[0]?.fn();
          timers[0]?.fn();
          await x!.settle(100);
        },
      });
    } finally {
      globalThis.setInterval = realSet;
      globalThis.clearInterval = realClear;
    }
    expect(r.code).toBe(1);
    expect(holds(r).map((q) => q.body)).toEqual([{ id }, { id }, { id }, { id, release: true }]);
    expect(cleared, "the renew timer is cleared").toHaveLength(1);
  });

  it("test_AC7_yes_also_confirms_and_12_without_p", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    const r = await proposal(x.p.dir, ["confirm", String(id)], { answer: "yes" });
    expect(r.code, r.err).toBe(0);
    expect(decides(r)).toHaveLength(1);
  });

  it("test_AC7_n_sends_nothing_and_exits_1", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    for (const answer of ["n", "", "x"]) {
      const r = await proposal(x.p.dir, ["confirm", `p${id}`], { answer });
      expect([r.code, r.out.split("\n").at(-1)], answer).toEqual([1, `not done: p${id}`]);
      expect(decides(r), answer).toEqual([]);
      expect(holds(r).at(-1)?.body, answer).toEqual({ id, release: true });
    }
    expect((await x.get(id)).state).toBe("open");
  });

  it("test_AC7_yes_flag_is_a_usage_error_and_other_subcommands", async () => {
    x = await Pr.start();
    const a = await mesh(x.p.dir, ["proposal", "confirm", "--yes", "3"]);
    expect(a.code).toBe(2);
    expect(a.requests.filter((q) => q.path === "/local/proposal-decide")).toEqual([]);
    const b = await mesh(x.p.dir, ["proposal", "frob"]);
    expect(b.code).toBe(2);
  });

  it("test_AC7_unknown_and_decided", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const u = await proposal(x.p.dir, ["confirm", "p99"], { answer: "y" });
    expect(u.code).toBe(1);
    expect(decides(u)).toEqual([]);
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    expect((await x.decide(id, "reject")).status).toBe(200);
    const d = await proposal(x.p.dir, ["confirm", `p${id}`], { answer: "y" });
    expect([d.code, d.err]).toEqual([1, `p${id} is rejected`]);
    expect(decides(d)).toEqual([]);
  });

  it("test_AC7_stale_exit_1", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    await x.w.hook(x.p, "SessionEnd", 3001, { reason: "exit" } as never);
    x.agents.delete(3001);
    await x.observe();
    const r = await proposal(x.p.dir, ["confirm", `p${id}`], { answer: "y" });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(new RegExp(`^p${id} stale: `, "m"));
  });

  it("test_AC7_a_client_timeout_reads_the_proposal_again", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    const real = await x.get(id);
    let timedOut = false;
    const r = await proposal(x.p.dir, ["confirm", `p${id}`], {
      answer: "y",
      intercept: (q) => {
        if (q.path === "/local/proposal-decide") {
          timedOut = true;
          throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
        }
        // After the timeout the proposal is still `confirmed` (the executor runs on).
        if (timedOut && q.path === "/local/proposals") return Response.json({ proposals: [{ ...real, state: "confirmed", decided: { at: real.createdAt, surface: "cli" } }] });
        return undefined;
      },
    });
    expect(r.code).toBe(1);
    expect(r.out.split("\n")).toContain(`p${id} still runs; see mesh proposals`);
    expect(holds(r).at(-1)?.body).toEqual({ id, release: true });
  });

  it("test_AC7_reject_with_a_reason", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    const r = await proposal(x.p.dir, ["reject", `p${id}`, "--reason", "not now"]);
    expect([r.code, r.out], r.err).toEqual([0, `p${id} rejected`]);
    expect(decides(r).map((q) => q.body)).toEqual([{ id, decision: "reject", surface: "cli", pid: process.pid, reason: "not now" }]);
    expect((await x.get(id)).decided).toMatchObject({ surface: "cli", reason: "not now" });
  });

  it("test_AC7_reject_refused_by_the_route_inside_a_session", async () => {
    x = await Pr.start();
    await x.session(3001, "web");
    const id = await x.proposeOk("label", { session: "web", labels: ["a"] });
    const error = "a proposal is decided by you in your own terminal or in mesh, not from inside a session that mesh tracks";
    const r = await proposal(x.p.dir, ["reject", `p${id}`], {
      intercept: (q) => (q.path === "/local/proposal-decide" ? Response.json({ error, code: "proposal-in-session" }, { status: 403 }) : undefined),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain(error);
    expect((await x.get(id)).state).toBe("open");
  });
});
