// `mesh login` against a real hub: token, OIDC browser (hub-mediated, CLI PKCE) and device flows.

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { PassThrough } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sha256 } from "../src/auth/index.ts";
import { isRemoteShell, login, LoginCancelled, loginAndSave, pastedCode } from "../src/cli/login.ts";
import { hubCommands } from "../src/cli/hub-commands.ts";
import { autoNickname } from "../src/cli/machine-commands.ts";
import type { CliEnv } from "../src/cli/context.ts";
import { buildHubConfig, startHub, type RunningHub } from "../src/hub/index.ts";
import { resolvePaths } from "../src/protocol/index.ts";
import { HubStore } from "../src/store/index.ts";
import { MockOidc } from "./fixtures/mock-oidc.ts";

const mock = new MockOidc();
let hub: RunningHub;
const io = { out: () => undefined, err: () => undefined };

beforeAll(async () => {
  await mock.start();
  const config = buildHubConfig(
    {
      listen: "127.0.0.1:0",
      db: ":memory:",
      auth: {
        providers: [
          { id: "team", kind: "token", users: [{ name: "alice", token_sha256: sha256("alice-token") }] },
          { id: "kanidm", kind: "oidc", preset: "kanidm", issuer: mock.issuer, client_id: "mesh", allow_insecure: true },
        ],
      },
    },
    { baseDir: "/", env: {} },
  );
  hub = await startHub(config, { store: await HubStore.open(":memory:"), tickMs: 0 });
});
afterAll(async () => {
  await hub.stop();
  await mock.stop();
});

describe("mesh login", () => {
  it("logs in with a token", async () => {
    const r = await login({ hub: hub.url, token: "alice-token", io, hostname: "dev-01" });
    expect(r.user.id).toBe("alice");
  });

  it("asks which provider when there are several and no hint", async () => {
    await expect(login({ hub: hub.url, io })).rejects.toThrow(/--provider: team \(Token\), kanidm \(Kanidm\)/);
  });

  it("runs the browser flow through the hub to the CLI's localhost listener", async () => {
    const r = await login({
      hub: hub.url,
      provider: "kanidm",
      io,
      noBrowser: true,
      hostname: "dev-01",
      // Play the browser: follow the redirects until the CLI's localhost callback.
      onBrowserUrl: (url) => {
        void (async () => {
          let next = url;
          for (let i = 0; i < 5; i++) {
            const res = await fetch(next, { redirect: "manual" });
            const loc = res.headers.get("location");
            if (!loc) break;
            next = new URL(loc, next).href;
          }
        })();
      },
    });
    expect(r.user).toMatchObject({ id: "alice-2", roles: ["member"] });
    expect(r.token).toMatch(/^mh_d_/);
  });

  /** Play the browser: follow redirects from `url`; return the final response's body (the paste page). */
  async function browse(url: string): Promise<string> {
    let next = url;
    for (let i = 0; i < 6; i++) {
      const res = await fetch(next, { redirect: "manual" });
      const loc = res.headers.get("location");
      if (!loc) return await res.text();
      next = new URL(loc, next).href;
    }
    throw new Error("too many redirects");
  }

  it("over SSH: the hub shows a one-time code and the person pastes it into the terminal", async () => {
    let page: Promise<string> | undefined;
    const prompts: string[] = [];
    const r = await login({
      hub: hub.url,
      provider: "kanidm",
      io,
      paste: true,
      hostname: "remote-01",
      onBrowserUrl: (url) => {
        expect(url).toContain("cli_mode=paste");
        page = browse(url);
      },
      readLine: async (prompt) => {
        prompts.push(prompt);
        if (prompts.length === 1) return "not a code";
        const html = await (page as Promise<string>);
        const code = /<code id="code">([^<]+)<\/code>/.exec(html)?.[1];
        expect(code).toBeTruthy();
        return `  ${code}  `;
      },
    });
    expect(r.user).toMatchObject({ id: "alice-2" });
    expect(r.token).toMatch(/^mh_d_/);
    expect(prompts).toHaveLength(2);
  });

  it("a pasted code works once", async () => {
    let page: Promise<string> | undefined;
    let code = "";
    await login({
      hub: hub.url,
      provider: "kanidm",
      io,
      paste: true,
      onBrowserUrl: (url) => void (page = browse(url)),
      readLine: async () => (code = /<code id="code">([^<]+)<\/code>/.exec(await (page as Promise<string>))?.[1] ?? ""),
    });
    const again = await fetch(`${hub.url}/auth/cli/exchange`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, verifier: "x".repeat(43) }) });
    expect(again.status).toBe(401);
  });

  it("the hub needs a port or paste mode for a CLI login", async () => {
    const base = `${hub.url}/auth/kanidm/start?client=cli&cli_challenge=${"c".repeat(43)}`;
    expect((await fetch(base, { redirect: "manual" })).status).toBe(400);
    expect((await fetch(`${base}&cli_mode=paste`, { redirect: "manual" })).status).toBe(302);
  });

  it("reads the code from what was pasted", () => {
    expect(pastedCode("AbCdEf0123456789_-xyz")).toBe("AbCdEf0123456789_-xyz");
    expect(pastedCode(" 'http://127.0.0.1:43117/callback?code=Zz9_8-7yYxXwWvV' ")).toBe("Zz9_8-7yYxXwWvV");
    expect(pastedCode("127.0.0.1:43117/callback?code=Qq1234567890")).toBe("Qq1234567890");
    expect(pastedCode("")).toBeUndefined();
    expect(pastedCode("hello world")).toBeUndefined();
    expect(pastedCode("http://127.0.0.1:1/callback")).toBeUndefined();
  });

  it("in redirect mode, a pasted 127.0.0.1 address still finishes the login", async () => {
    let landed: Promise<string> | undefined;
    const r = await login({
      hub: hub.url,
      provider: "kanidm",
      io,
      noBrowser: true,
      // The browser follows the redirects but stops at the CLI's localhost (it's on another machine).
      onBrowserUrl: (url) => {
        landed = (async () => {
          let next = url;
          for (let i = 0; i < 6; i++) {
            const res = await fetch(next, { redirect: "manual" });
            const loc = res.headers.get("location");
            if (!loc) break;
            next = new URL(loc, next).href;
            // The CLI's listener (the hub and the mock IdP are on 127.0.0.1 too, at other paths).
            if (new URL(next).pathname === "/callback") return next;
          }
          throw new Error("no localhost redirect");
        })();
      },
      readLine: async () => (await (landed as Promise<string>)).replace(/^http:\/\//, ""),
    });
    expect(r.token).toMatch(/^mh_d_/);
  });

  it("knows a remote shell", () => {
    expect(isRemoteShell({ SSH_CONNECTION: "10.0.0.2 51000 10.0.0.1 22" }, "darwin")).toBe(true);
    expect(isRemoteShell({ SSH_TTY: "/dev/pts/3" }, "linux")).toBe(true);
    // `sudo -iu other` inside an SSH login: no SSH variables, and no display on Linux.
    expect(isRemoteShell({}, "linux")).toBe(true);
    expect(isRemoteShell({ DISPLAY: ":0" }, "linux")).toBe(false);
    expect(isRemoteShell({ WAYLAND_DISPLAY: "wayland-0" }, "linux")).toBe(false);
    expect(isRemoteShell({}, "darwin")).toBe(false);
  });

  it("`mesh login` over SSH pastes instead of opening a browser", async () => {
    const root = mkdtempSync(join(tmpdir(), "mesh-login-ssh-"));
    try {
      const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "st"), CLAUDE_CONFIG_DIR: join(root, "cl") }, root);
      const out: string[] = [];
      let opened = false;
      const c: CliEnv = {
        io: { out: (t) => out.push(t), err: (t) => out.push(t) },
        paths,
        env: { SSH_CONNECTION: "10.0.0.2 51000 10.0.0.1 22" },
        cwd: root,
        self: ["mesh"],
        version: "0",
        runner: async () => {
          opened = true;
          return { code: 0, stdout: "", stderr: "" };
        },
        readLine: async () => {
          const url = /(http\S+\/auth\/kanidm\/start\S+)/.exec(out.join("\n"))?.[1] as string;
          return /<code id="code">([^<]+)<\/code>/.exec(await browse(url))?.[1] ?? "";
        },
      };
      const cmd = hubCommands(c).find((x) => x.name === "login") as { run(a: string[]): Promise<number> };
      expect(await cmd.run(["--hub", hub.url, "--provider", "kanidm"])).toBe(0);
      expect(opened).toBe(false);
      expect(JSON.parse(readFileSync(paths.credentials, "utf8"))).toMatchObject({ user: { id: "alice-2" } });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  describe("one person, several installations on one host", () => {
    const loginAs = async (body: Record<string, unknown>) => {
      const res = await fetch(`${hub.url}/auth/team/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "alice-token", ...body }) });
      expect(res.status).toBe(200);
      return ((await res.json()) as { machine: string }).machine;
    };

    it("gives each installation its own machine, and the same one again on re-login", async () => {
      const a = await loginAs({ hostname: "shared-01", install: "install-aaaaaaaa" });
      const b = await loginAs({ hostname: "shared-01", install: "install-bbbbbbbb" });
      expect(a).not.toBe(b);
      expect(await loginAs({ hostname: "shared-01", install: "install-aaaaaaaa" })).toBe(a);
      // The same installation on a renamed host is still that machine.
      expect(await loginAs({ hostname: "shared-01-renamed", install: "install-bbbbbbbb" })).toBe(b);
    });

    it("adopts an older CLI's machine (no installation id) once, then makes new ones", async () => {
      const old = await loginAs({ hostname: "legacy-01" });
      expect(await loginAs({ hostname: "legacy-01" })).toBe(old);
      const first = await loginAs({ hostname: "legacy-01", install: "install-cccccccc" });
      expect(first).toBe(old);
      const second = await loginAs({ hostname: "legacy-01", install: "install-dddddddd" });
      expect(second).not.toBe(old);
    });

    it("rejects a malformed installation id", async () => {
      const res = await fetch(`${hub.url}/auth/team/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "alice-token", install: "bad id!" }) });
      expect(res.status).toBe(400);
    });

    describe("mesh login --name", () => {
      const withInstall = async (fn: (run: (a: string[]) => Promise<number>, out: string[], paths: ReturnType<typeof resolvePaths>) => Promise<void>) => {
        const root = mkdtempSync(join(tmpdir(), "mesh-name-"));
        try {
          const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "st"), CLAUDE_CONFIG_DIR: join(root, "cl") }, root);
          const out: string[] = [];
          const c: CliEnv = { io: { out: (t) => out.push(t), err: (t) => out.push(t) }, paths, env: { DISPLAY: ":0" }, cwd: root, self: ["mesh"], version: "0" };
          const cmd = hubCommands(c).find((x) => x.name === "login") as { run(a: string[]): Promise<number> };
          await fn((a) => cmd.run(a), out, paths);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      };
      const nickOf = async (token: string, id: string) => {
        const res = await fetch(`${hub.url}/v1/fleet`, { headers: { authorization: `Bearer ${token}` } });
        return ((await res.json()) as { machines: { id: string; nickname?: string }[] }).machines.find((m) => m.id === id)?.nickname;
      };
      const login = ["--provider", "team", "--token", "alice-token"];

      it("names the machine after logging in", async () => {
        await withInstall(async (run, out, paths) => {
          expect(await run(["--hub", hub.url, ...login, "--name", "ghost2-arthas"])).toBe(0);
          const creds = JSON.parse(readFileSync(paths.credentials, "utf8"));
          expect(await nickOf(creds.token, creds.machine)).toBe("ghost2-arthas");
          expect(out.at(-1)).toMatch(/^Named .+ \(m-[0-9a-f]{8}\) ghost2-arthas\.$/);
        });
      });

      it("refuses a bad nickname before logging in", async () => {
        for (const bad of ["Ghost2", "ghost2@arthas", "m-0123abcd", "-x"]) {
          await withInstall(async (run, out, paths) => {
            expect(await run(["--hub", hub.url, ...login, "--name", bad])).toBe(2);
            expect(out.join("\n")).toMatch(/nickname must match/);
            expect(() => readFileSync(paths.credentials)).toThrow();
          });
        }
        await withInstall(async (run) => {
          expect(await run(["--hub", hub.url, ...login, "--name"])).toBe(2);
        });
      });

      it("stays logged in but exits 1 when the hub refuses the name", async () => {
        await withInstall(async (run) => {
          expect(await run(["--hub", hub.url, ...login, "--name", "taken-one"])).toBe(0);
        });
        await withInstall(async (run, out, paths) => {
          expect(await run(["--hub", hub.url, ...login, "--name", "taken-one"])).toBe(1);
          expect(out.join("\n")).toMatch(/logged in, but this machine was not named taken-one: .*already used/);
          expect(JSON.parse(readFileSync(paths.credentials, "utf8")).user.id).toBe("alice");
        });
      });

      it("--name auto is <os-user>-<host>", () => {
        expect(autoNickname("ghost2", "arthas")).toBe("ghost2-arthas");
        expect(autoNickname("Ghost.Two", "Arthas.lab.example")).toBe("ghost-two-arthas");
        expect(autoNickname("a_b", "")).toBe("a-b");
        expect(autoNickname("x".repeat(30), "host-name")).toBe(`${"x".repeat(30)}-h`);
        expect(autoNickname("x".repeat(31), "host")).toBe("x".repeat(31));
        expect(autoNickname("___", "...")).toBeUndefined();
      });
    });

    it("mesh login sends this installation's id, made once and kept", async () => {
      const root = mkdtempSync(join(tmpdir(), "mesh-install-"));
      try {
        const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "st"), CLAUDE_CONFIG_DIR: join(root, "cl") }, root);
        const c: CliEnv = { io, paths, env: { DISPLAY: ":0" }, cwd: root, self: ["mesh"], version: "0" };
        const cmd = hubCommands(c).find((x) => x.name === "login") as { run(a: string[]): Promise<number> };
        expect(await cmd.run(["--hub", hub.url, "--provider", "team", "--token", "alice-token"])).toBe(0);
        const id = readFileSync(paths.installId, "utf8").trim();
        expect(id).toMatch(/^[A-Za-z0-9_-]{16}$/);
        const m1 = JSON.parse(readFileSync(paths.credentials, "utf8")).machine;
        expect(await cmd.run(["--hub", hub.url, "--provider", "team", "--token", "alice-token"])).toBe(0);
        expect(readFileSync(paths.installId, "utf8").trim()).toBe(id);
        expect(JSON.parse(readFileSync(paths.credentials, "utf8")).machine).toBe(m1);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });

  it("runs the device flow", async () => {
    const r = await login({ hub: hub.url, provider: "kanidm", device: true, io, onBrowserUrl: (code) => void setTimeout(() => mock.approveDevice(code), 50) });
    expect(r.token).toMatch(/^mh_d_/);
  });

  it("saves private credentials with `mesh login` and clears them with `mesh logout`", async () => {
    const root = mkdtempSync(join(tmpdir(), "mesh-login-"));
    try {
      const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "st"), CLAUDE_CONFIG_DIR: join(root, "cl") }, root);
      const out: string[] = [];
      const c: CliEnv = { io: { out: (t) => out.push(t), err: (t) => out.push(t) }, paths, env: {}, cwd: root, self: ["mesh"], version: "0" };
      const cmd = (n: string) => hubCommands(c).find((x) => x.name === n) as { run(a: string[]): Promise<number> };
      expect(await cmd("login").run(["--hub", hub.url, "--provider", "team", "--token", "alice-token"])).toBe(0);
      const creds = JSON.parse(readFileSync(paths.credentials, "utf8"));
      expect(creds).toMatchObject({ hub: hub.url, user: { id: "alice" } });
      expect(await cmd("whoami").run([])).toBe(0);
      expect(out.join("\n")).toContain("alice (alice)");
      expect(await cmd("goal").run(["new", "IPv6", "underlay"])).toBe(0);
      expect(await cmd("goal").run(["ls"])).toBe(0);
      expect(out.join("\n")).toMatch(/G1\s+backlog/);

      // Topics: define, tag at creation and later, filter with AND.
      out.length = 0;
      expect(await cmd("topic").run(["add", "dataplane", "packet", "path"])).toBe(0);
      expect(await cmd("topic").run(["add", "performance"])).toBe(0);
      expect(await cmd("goal").run(["new", "fast", "path", "--topics", "dataplane,performance"])).toBe(0);
      expect(out.at(-1)).toContain("[dataplane, performance]");
      expect(await cmd("goal").run(["tag", "G1", "dataplane"])).toBe(0);
      expect(out.at(-1)).toBe("G1 topics: dataplane (and all)");
      out.length = 0;
      expect(await cmd("goal").run(["ls", "--topic", "dataplane,performance"])).toBe(0);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatch(/^G2\s.*fast path\s+\[dataplane, performance\]$/);
      out.length = 0;
      expect(await cmd("topic").run(["ls"])).toBe(0);
      expect(out[0]).toMatch(/^all\s+2 goals\s+every goal$/);
      expect(out[1]).toMatch(/^dataplane\s+2 goals\s+packet path\s+\(@alice\)$/);
      expect(await cmd("goal").run(["untag", "G2", "performance"])).toBe(0);
      expect(await cmd("topic").run(["rm", "performance"])).toBe(0);
      expect(out.at(-1)).toBe("Deleted topic performance.");
      expect(await cmd("logout").run([])).toBe(0);
      expect(await cmd("whoami").run([]).catch((e: Error) => e.message)).toContain("not logged in");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("loginAndSave, the terminal UI's login (l)", () => {
  const withPaths = async (fn: (c: CliEnv) => Promise<void>) => {
    const root = mkdtempSync(join(tmpdir(), "mesh-tui-login-"));
    try {
      const paths = resolvePaths({ MESH_CONFIG_DIR: join(root, "cfg"), MESH_STATE_DIR: join(root, "st"), CLAUDE_CONFIG_DIR: join(root, "cl") }, root);
      await fn({ io, paths, env: { DISPLAY: ":0" }, cwd: root, self: ["mesh"], version: "0" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  it("saves the credentials as mesh login does", async () => {
    await withPaths(async (c) => {
      const r = await loginAndSave(c, { hub: `${hub.url}/`, provider: "team", token: "alice-token", cancel: new AbortController() });
      expect(r.user.id).toBe("alice");
      expect(r.hub).toBe(hub.url);
      expect(JSON.parse(readFileSync(c.paths.credentials, "utf8"))).toMatchObject({ hub: hub.url, token: r.token, user: { id: "alice" } });
    });
  });

  it("a cancel stops a waiting browser login and saves nothing", async () => {
    await withPaths(async (c) => {
      const sigint = process.listenerCount("SIGINT");
      const cancel = new AbortController();
      let readerStopped = false;
      const env: CliEnv = {
        ...c,
        // The paste prompt: it waits until its signal aborts.
        readLine: (_q, signal) =>
          new Promise<string>((resolve) =>
            signal.addEventListener("abort", () => {
              readerStopped = true;
              resolve("");
            }),
          ),
      };
      const p = loginAndSave(env, { hub: hub.url, provider: "kanidm", noBrowser: true, cancel });
      await new Promise((r) => setTimeout(r, 150));
      // L6: the caller (the TUI) owns the terminal's SIGINT; loginAndSave adds no listener.
      expect(process.listenerCount("SIGINT")).toBe(sigint);
      cancel.abort();
      await expect(p).rejects.toBeInstanceOf(LoginCancelled);
      expect(cancel.signal.aborted).toBe(true);
      expect(readerStopped).toBe(true);
      expect(process.listenerCount("SIGINT")).toBe(sigint);
      expect(existsSync(c.paths.credentials)).toBe(false);
    });
  });

  it("an aborted cancel saves nothing even when the hub would accept", async () => {
    await withPaths(async (c) => {
      const cancel = new AbortController();
      cancel.abort();
      await expect(loginAndSave(c, { hub: hub.url, provider: "team", token: "alice-token", cancel })).rejects.toBeInstanceOf(LoginCancelled);
      await new Promise((r) => setTimeout(r, 100));
      expect(existsSync(c.paths.credentials)).toBe(false);
    });
  });

  it("asks which provider when several and none named (choose), and still refuses an unknown one", async () => {
    const r = await login({ hub: hub.url, io, choose: async () => "team", ask: async () => "alice-token" });
    expect(r.user.id).toBe("alice");
    await expect(login({ hub: hub.url, io, choose: async () => "nope" })).rejects.toThrow(/--provider: team \(Token\), kanidm \(Kanidm\)/);
  });

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** A fake terminal on stdin (and, with `tty`, stdout): what readline does to it, in order. */
  function fakeStdin(tty: { stdout?: boolean } = {}) {
    const events: string[] = [];
    const input = new PassThrough() as PassThrough & { isTTY?: boolean; setRawMode?: (b: boolean) => unknown };
    input.isTTY = true;
    input.setRawMode = (b: boolean) => {
      events.push(`raw:${b}`);
      return input;
    };
    const pause = input.pause.bind(input);
    const resume = input.resume.bind(input);
    input.pause = () => (events.push("pause"), pause());
    input.resume = () => (events.push("resume"), resume());
    const desc = Object.getOwnPropertyDescriptor(process, "stdin");
    Object.defineProperty(process, "stdin", { configurable: true, get: () => input });
    const out = process.stdout as unknown as Record<string, unknown>;
    const saved = { isTTY: out.isTTY, columns: out.columns };
    const wr = tty.stdout ? vi.spyOn(process.stdout, "write").mockImplementation((() => true) as unknown as typeof process.stdout.write) : undefined;
    if (tty.stdout) {
      out.isTTY = true;
      out.columns = 100;
    }
    return {
      input,
      events,
      restore: () => {
        wr?.mockRestore();
        out.isTTY = saved.isTTY;
        out.columns = saved.columns;
        if (desc) Object.defineProperty(process, "stdin", desc);
      },
    };
  }

  it("L1: a cancel while the provider list is on its way ends the request and opens no prompt", async () => {
    // A hub whose /auth/providers answers after 400 ms (one token provider: the next step is a prompt).
    const slow: Server = createServer((req, res) => {
      if (req.url === "/auth/providers") {
        setTimeout(() => {
          if (!res.destroyed) res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ providers: [{ id: "team", label: "Token", flows: ["token"] }] }));
        }, 400);
        return;
      }
      res.writeHead(404).end("{}");
    });
    await new Promise<void>((r) => slow.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(slow.address() as { port: number }).port}`;
    const term = fakeStdin();
    try {
      await withPaths(async (c) => {
        const out: string[] = [];
        const runner = vi.fn(async () => ({ code: 0, stdout: "", stderr: "" }));
        const cancel = new AbortController();
        const t0 = Date.now();
        const p = loginAndSave({ ...c, io: { out: (t) => out.push(t), err: (t) => out.push(t) }, runner }, { hub: url, cancel, choose: true });
        setTimeout(() => cancel.abort(), 50);
        await expect(p).rejects.toBeInstanceOf(LoginCancelled);
        expect(Date.now() - t0).toBeLessThan(300);
        // Past the moment the hub answers: still no readline on stdin, no output, no browser.
        await wait(600);
        expect(term.events).toEqual([]);
        expect(term.input.listenerCount("keypress")).toBe(0);
        expect(out).toEqual([]);
        expect(runner).not.toHaveBeenCalled();
        expect(existsSync(c.paths.credentials)).toBe(false);
      });
    } finally {
      term.restore();
      slow.closeAllConnections();
      await new Promise((r) => slow.close(() => r(undefined)));
    }
  });

  it("L2: a cancel while the browser opens rejects nothing unhandled and prints nothing more", async () => {
    const unhandled: unknown[] = [];
    const spy = (e: unknown) => void unhandled.push(e);
    process.on("unhandledRejection", spy);
    const term = fakeStdin();
    term.input.isTTY = false;
    try {
      await withPaths(async (c) => {
        const out: string[] = [];
        // The opener takes 200 ms (xdg-open can take seconds); the cancel comes at 50 ms.
        const runner = vi.fn(async () => (await wait(200), { code: 0, stdout: "", stderr: "" }));
        const cancel = new AbortController();
        const p = loginAndSave({ ...c, io: { out: (t) => out.push(t), err: (t) => out.push(t) }, runner }, { hub: hub.url, provider: "kanidm", local: true, cancel });
        await wait(100);
        expect(runner).toHaveBeenCalledTimes(1);
        cancel.abort();
        await expect(p).rejects.toBeInstanceOf(LoginCancelled);
        await wait(300);
        expect(unhandled).toEqual([]);
        expect(out.join("\n")).not.toMatch(/Opened your browser|Open this URL/);
        expect(existsSync(c.paths.credentials)).toBe(false);

        // Already cancelled on entry, redirect provider: no opener, nothing unhandled.
        const pre = new AbortController();
        pre.abort();
        const runner2 = vi.fn(async () => ({ code: 0, stdout: "", stderr: "" }));
        await expect(loginAndSave({ ...c, runner: runner2 }, { hub: hub.url, provider: "kanidm", local: true, cancel: pre })).rejects.toBeInstanceOf(LoginCancelled);
        await wait(100);
        expect(runner2).not.toHaveBeenCalled();
        expect(unhandled).toEqual([]);
      });
    } finally {
      process.off("unhandledRejection", spy);
      term.restore();
    }
  });

  it("L4: Ctrl+C at a real prompt cancels; readline closes once, before the login settles", async () => {
    const term = fakeStdin({ stdout: true });
    try {
      await withPaths(async (c) => {
        const cancel = new AbortController();
        // The token provider with no token: the `Token for …:` prompt.
        const p = loginAndSave({ ...c, env: { DISPLAY: ":0" } }, { hub: hub.url, provider: "team", cancel });
        p.then(
          () => term.events.push("settled"),
          () => term.events.push("settled"),
        );
        await wait(150);
        expect(term.events).toContain("raw:true");
        term.input.write("\x03");
        await expect(p).rejects.toBeInstanceOf(LoginCancelled);
        await wait(20);
        expect(cancel.signal.aborted).toBe(true);
        const closes = term.events.filter((e) => e === "raw:false");
        expect(closes).toHaveLength(1);
        expect(term.events.indexOf("raw:false")).toBeLessThan(term.events.indexOf("settled"));
        expect(existsSync(c.paths.credentials)).toBe(false);
      });
    } finally {
      term.restore();
    }
  });
});
