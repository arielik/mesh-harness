// `mesh login`: hub-mediated login (plan §4.4). The CLI never talks to the identity provider.

import { createServer } from "node:http";
import { hostname as osHostname } from "node:os";
import { createInterface } from "node:readline/promises";
import { pkceChallenge, pkceVerifier } from "../auth/index.ts";
import { run, type Runner } from "../claude/index.ts";
import type { LoginResult, ProviderInfo } from "../protocol/index.ts";
import type { CliEnv, Io } from "./context.ts";
import { HubCallError, hubFetch, installId, saveCredentials } from "./hub-client.ts";

/** A login stopped by the person (Ctrl+C in the terminal UI's login, `l`). */
export class LoginCancelled extends Error {
  constructor() {
    super("login cancelled");
    this.name = "LoginCancelled";
  }
}

export interface LoginOptions {
  hub: string;
  provider?: string | undefined;
  token?: string | undefined;
  device?: boolean;
  noBrowser?: boolean;
  /**
   * The browser may run on another machine (a remote shell): don't open one, and take the
   * one-time code (or the address the browser ended on) pasted into the terminal.
   */
  paste?: boolean;
  /** Read one line; resolves "" if `signal` aborts first (paste mode). */
  readLine?: (prompt: string, signal: AbortSignal) => Promise<string>;
  io: Io;
  runner?: Runner;
  /** Read a line from the user (token prompt). */
  ask?: (question: string) => Promise<string>;
  hostname?: string;
  /** This installation's id (its config folder's `install-id`); the hub keys the machine by it. */
  install?: string | undefined;
  /** Called with the URL a person must open (tests use it to drive the browser part). */
  onBrowserUrl?: (url: string) => void;
  /** Stops a browser or device login (it rejects with `LoginCancelled`). */
  signal?: AbortSignal | undefined;
  /** Several providers and none named: ask which one (the terminal UI; `mesh login` asks for --provider). */
  choose?: ((list: readonly ProviderInfo[]) => Promise<string>) | undefined;
}

export async function providers(hub: string, signal?: AbortSignal): Promise<ProviderInfo[]> {
  return (await hubFetch<{ providers: ProviderInfo[] }>(hub, "GET", "/auth/providers", signal ? { signal } : {})).json.providers;
}

/** Throws `LoginCancelled` once the login's signal aborted: a cancel stops the flow, not only the wait. */
function stopIfCancelled(o: Pick<LoginOptions, "signal">): void {
  if (o.signal?.aborted) throw new LoginCancelled();
}

/** `hubFetch` for the login: its signal ends the request, which then rejects with `LoginCancelled`. */
async function loginFetch<T>(o: LoginOptions, method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; json: T }> {
  try {
    return await hubFetch<T>(o.hub, method, path, { ...(body !== undefined ? { body } : {}), ...(o.signal ? { signal: o.signal } : {}) });
  } finally {
    stopIfCancelled(o);
  }
}

/**
 * Is the browser on another machine, so it can't reach this machine's localhost? An SSH login says
 * so; a shell opened with `sudo -iu`, `su -` or `machinectl shell` inside one doesn't carry the SSH
 * variables, so on Linux a session with no display (no DISPLAY, no WAYLAND_DISPLAY) counts too:
 * no browser can open here.
 */
export function isRemoteShell(env: Record<string, string | undefined>, platform: string = process.platform): boolean {
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return true;
  return platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY;
}

/**
 * The one-time code from what a person pasted: the code itself, or the whole address the browser
 * ended on (http://127.0.0.1:<port>/callback?code=…, which a remote shell's browser can't open).
 */
export function pastedCode(input: string): string | undefined {
  const text = input.trim().replace(/^["']|["']$/g, "");
  if (!text) return undefined;
  if (/^https?:\/\//i.test(text) || text.includes("code=")) {
    try {
      return new URL(text, "http://127.0.0.1").searchParams.get("code") ?? undefined;
    } catch {
      return undefined;
    }
  }
  return /^[A-Za-z0-9_-]{8,}$/.test(text) ? text : undefined;
}

async function openBrowser(url: string, runner: Runner): Promise<boolean> {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  return (await runner(cmd, args, { timeoutMs: 10_000 })).code === 0;
}

/** Redirect flow: a one-shot localhost listener receives the hub's one-time code. */
async function browserLogin(o: LoginOptions, providerId: string): Promise<LoginResult> {
  const verifier = pkceVerifier();
  const host = o.hostname ?? osHostname();
  let resolveCode: (code: string) => void = () => undefined;
  let rejectCode: (e: Error) => void = () => undefined;
  const codeP = new Promise<string>((res, rej) => {
    resolveCode = res;
    rejectCode = rej;
  });
  // A cancel or the timeout can reject it before anything awaits it (while the browser opens).
  codeP.catch(() => undefined);
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const code = url.searchParams.get("code");
    if (url.pathname !== "/callback" || !code) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<p>mesh: you are logged in. You can close this tab.</p>");
    resolveCode(code);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  const timer = setTimeout(() => rejectCode(new Error("timed out waiting for the browser login (5 min)")), 5 * 60_000);
  const onAbort = () => rejectCode(new LoginCancelled());
  o.signal?.addEventListener("abort", onAbort, { once: true });
  if (o.signal?.aborted) onAbort();
  try {
    // Paste mode only when a line can be read (no terminal: the listener, e.g. a forwarded port).
    // cli_port stays in paste mode: a hub older than paste mode ignores cli_mode and redirects to
    // the listener, which then works with port forwarding, or by pasting the address it ended on.
    const url = `${o.hub.replace(/\/+$/, "")}/auth/${encodeURIComponent(providerId)}/start?client=cli&cli_port=${port}&cli_challenge=${pkceChallenge(verifier)}${o.paste && o.readLine ? "&cli_mode=paste" : ""}&hostname=${encodeURIComponent(host)}`;
    o.onBrowserUrl?.(url);
    // With a terminal, a pasted code or address is always accepted, also in redirect mode: a redirect
    // that lands on another machine's localhost can still be finished by pasting where it ended.
    if (o.readLine) {
      let prompt: string;
      if (o.paste) {
        o.io.out(`Open this URL in a browser (on any machine) and sign in:\n  ${url}\n`);
        prompt = "Then paste the code the page shows (or the whole address your browser ended on): ";
      } else {
        const opened = o.noBrowser ? false : await openBrowser(url, o.runner ?? run);
        stopIfCancelled(o);
        o.io.out(opened ? "Opened your browser to log in. Waiting…" : `Open this URL to log in:\n  ${url}`);
        prompt = "Waiting. If the browser ends on a page that can't be reached, paste its address here: ";
      }
      const stop = new AbortController();
      const pasted = (async () => {
        for (;;) {
          const line = await o.readLine?.(prompt, stop.signal);
          if (stop.signal.aborted || o.signal?.aborted) return new Promise<string>(() => undefined);
          if (!line?.trim()) continue;
          const code = pastedCode(line);
          if (code) return code;
          o.io.err("That isn't a login code or an address with code=… in it; try again.");
        }
      })();
      try {
        const code = await Promise.race([codeP, pasted]);
        return await exchange(o, code, verifier, host);
      } finally {
        stop.abort();
      }
    }
    const opened = o.noBrowser || o.paste ? false : await openBrowser(url, o.runner ?? run);
    stopIfCancelled(o);
    o.io.out(opened ? "Opened your browser to log in. Waiting…" : `Open this URL to log in:\n  ${url}`);
    return await exchange(o, await codeP, verifier, host);
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", onAbort);
    server.close();
  }
}

const inst = (o: LoginOptions) => (o.install ? { install: o.install } : {});

async function exchange(o: LoginOptions, code: string, verifier: string, host: string): Promise<LoginResult> {
  try {
    return (await loginFetch<LoginResult>(o, "POST", "/auth/cli/exchange", { code, verifier, hostname: host, ...inst(o) })).json;
  } catch (e) {
    if (e instanceof HubCallError && e.status === 401) throw new Error("the hub did not accept that code (it works once, for 5 minutes); run mesh login again", { cause: e });
    throw e;
  }
}

async function deviceLogin(o: LoginOptions, providerId: string): Promise<LoginResult> {
  const host = o.hostname ?? osHostname();
  const start = (await loginFetch<{ userCode: string; verifyUrl: string; verifyUrlComplete?: string; pollId: string; interval: number; expiresIn: number }>(o, "POST", `/auth/${encodeURIComponent(providerId)}/device`, { hostname: host })).json;
  o.io.out(`To log in, open ${start.verifyUrlComplete ?? start.verifyUrl}\nand enter the code: ${start.userCode}`);
  o.onBrowserUrl?.(start.userCode);
  const deadline = Date.now() + start.expiresIn * 1000;
  while (Date.now() < deadline) {
    await new Promise<void>((r) => {
      const onAbort = () => {
        clearTimeout(t);
        r();
      };
      const t = setTimeout(() => {
        o.signal?.removeEventListener("abort", onAbort);
        r();
      }, Math.max(1, start.interval) * 1000);
      o.signal?.addEventListener("abort", onAbort, { once: true });
    });
    stopIfCancelled(o);
    const r = await loginFetch<LoginResult | { pending: true }>(o, "POST", `/auth/${encodeURIComponent(providerId)}/device/poll`, { pollId: start.pollId, hostname: host, ...inst(o) });
    if (r.status === 200) return r.json as LoginResult;
  }
  throw new Error("the device login expired; try again");
}

export async function login(o: LoginOptions): Promise<LoginResult> {
  stopIfCancelled(o);
  let list: ProviderInfo[];
  try {
    list = await providers(o.hub, o.signal);
  } finally {
    stopIfCancelled(o);
  }
  if (list.length === 0) throw new Error("the hub has no login providers configured");
  let p = o.provider ? list.find((x) => x.id === o.provider) : list.length === 1 ? list[0] : undefined;
  if (!p && o.token) p = list.find((x) => x.flows.includes("token"));
  if (!p && o.choose) {
    const id = (await o.choose(list)).trim();
    stopIfCancelled(o);
    p = list.find((x) => x.id === id);
  }
  if (!p) {
    throw new Error(`pick a provider with --provider: ${list.map((x) => `${x.id} (${x.label})`).join(", ")}`);
  }
  const host = o.hostname ?? osHostname();
  if (p.flows.includes("none")) {
    return (await loginFetch<LoginResult>(o, "POST", `/auth/${encodeURIComponent(p.id)}/login`, { hostname: host, ...inst(o) })).json;
  }
  if (p.flows.includes("token")) {
    const token = o.token ?? (o.ask ? (await o.ask(`Token for ${p.label}: `)).trim() : undefined);
    stopIfCancelled(o);
    if (!token) throw new Error("a token is required (--token)");
    try {
      return (await loginFetch<LoginResult>(o, "POST", `/auth/${encodeURIComponent(p.id)}/login`, { token, hostname: host, ...inst(o) })).json;
    } catch (e) {
      if (e instanceof HubCallError && e.status === 401) throw new Error("the hub did not accept that token", { cause: e });
      throw e;
    }
  }
  stopIfCancelled(o);
  if (o.device && p.flows.includes("device")) return deviceLogin(o, p.id);
  if (p.flows.includes("redirect")) return browserLogin(o, p.id);
  if (p.flows.includes("device")) return deviceLogin(o, p.id);
  throw new Error(`provider ${p.id} offers no flow this CLI supports`);
}

/** What `mesh login` takes besides the hub; the terminal UI passes only `hub`, `cancel` and `choose`. */
export interface LoginFlow {
  hub: string;
  provider?: string | undefined;
  /** Else MESH_TOKEN, as `mesh login` does. */
  token?: string | undefined;
  device?: boolean | undefined;
  noBrowser?: boolean | undefined;
  local?: boolean | undefined;
  /**
   * The terminal UI's login: aborting it stops the flow (requests, prompts, the browser wait) and the
   * login rejects with `LoginCancelled` and saves nothing. Ctrl+C at one of its prompts aborts it; the
   * caller owns the terminal's SIGINT while no prompt is open. Absent for `mesh login`.
   */
  cancel?: AbortController | undefined;
  /** Several providers and none named: ask which one instead of failing. */
  choose?: boolean | undefined;
}

/**
 * `mesh login`'s flow with a normal terminal: browser redirect, paste mode over SSH, token prompt or
 * device flow, then credentials.json (the daemon re-reads it when it changes). Shared by `mesh login`
 * and the terminal UI's `l`. Resolves the login and the hub as saved (no trailing slash).
 */
export async function loginAndSave(c: Pick<CliEnv, "paths" | "env" | "io" | "runner" | "readLine">, f: LoginFlow): Promise<LoginResult & { hub: string }> {
  const cancel = f.cancel;
  const question = async (q: string, signal: AbortSignal | undefined) => {
    // Never open a readline on stdin after a cancel: it would take the terminal from the caller.
    if (cancel?.signal.aborted || signal?.aborted) throw new LoginCancelled();
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    // With a prompt open the terminal is raw: Ctrl+C reaches readline, not the process.
    if (cancel) rl.on("SIGINT", () => cancel.abort());
    try {
      return await (signal ? rl.question(q, { signal }) : rl.question(q));
    } catch (e) {
      if (cancel?.signal.aborted || signal?.aborted) throw new LoginCancelled();
      throw e;
    } finally {
      rl.close();
    }
  };
  const ask = (q: string) => question(q, cancel?.signal);
  // Over SSH the browser runs on another machine and can't reach this one's localhost: paste
  // the one-time code instead. --no-browser asks for that anywhere; --local forces the redirect.
  const paste = f.noBrowser === true || (f.local !== true && isRemoteShell(c.env));
  const readLine = async (q: string, signal: AbortSignal) => {
    try {
      return await question(q, cancel ? AbortSignal.any([signal, cancel.signal]) : signal);
    } catch {
      return "";
    }
  };
  const hub = f.hub.replace(/\/+$/, "");
  const r = await login({
    hub: f.hub,
    provider: f.provider,
    token: f.token ?? c.env.MESH_TOKEN,
    device: f.device === true,
    paste,
    install: installId(c.paths),
    io: c.io,
    ...(c.runner ? { runner: c.runner } : {}),
    ...(c.readLine ? { readLine: c.readLine } : process.stdin.isTTY ? { readLine } : {}),
    ask,
    ...(cancel ? { signal: cancel.signal } : {}),
    ...(f.choose ? { choose: (list: readonly ProviderInfo[]) => ask(`Log in with which provider? ${list.map((x) => `${x.id} (${x.label})`).join(", ")}: `) } : {}),
  });
  // A cancel that came as the hub answered: nothing is saved.
  if (cancel?.signal.aborted) throw new LoginCancelled();
  saveCredentials(c.paths, { hub, token: r.token, user: r.user, ...(r.machine ? { machine: r.machine } : {}) });
  return { ...r, hub };
}
