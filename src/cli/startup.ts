// RL-59 WP2: what `mesh` does before it loads a command. This file is imported by src/main.ts before
// anything else, so it may import only node: built-ins and other files that do the same (no zod, no
// protocol barrel): every import here is paid by every `mesh` command, `mesh --version` included.

import module from "node:module";
import { join } from "node:path";

/**
 * The folder for files mesh can rebuild at any time (the compile cache, the TUI startup snapshot):
 * MESH_CACHE_DIR, else $XDG_CACHE_HOME/mesh, else ~/.cache/mesh.
 */
export function meshCacheDir(env: Record<string, string | undefined>, home: string): string {
  return env.MESH_CACHE_DIR ?? join(env.XDG_CACHE_HOME ?? join(home, ".cache"), "mesh");
}

/**
 * Where V8's compile cache goes, or undefined when mesh should not turn it on: MESH_COMPILE_CACHE=off,
 * NODE_DISABLE_COMPILE_CACHE set, or NODE_COMPILE_CACHE set (then Node has turned it on itself).
 */
export function compileCacheDir(env: Record<string, string | undefined>, home: string): string | undefined {
  if (env.MESH_COMPILE_CACHE === "off" || env.NODE_DISABLE_COMPILE_CACHE || env.NODE_COMPILE_CACHE) return undefined;
  return join(meshCacheDir(env, home), "compile-cache");
}

/**
 * Turn on Node's on-disk compile cache for the modules loaded from here on (the command chunks; the
 * entry chunk itself is already compiled). Node keeps one subfolder per Node version and checks each
 * file's content, so an upgrade of mesh or Node never runs stale code. Any failure (no API on this
 * Node, a folder that can't be written) leaves startup as it was.
 */
export function startCompileCache(env: Record<string, string | undefined>, home: string): void {
  const dir = compileCacheDir(env, home);
  if (dir === undefined) return;
  try {
    (module as { enableCompileCache?: (dir?: string) => unknown }).enableCompileCache?.(dir);
  } catch {
    // The cache is only a speed-up.
  }
}

/** The commands that merge the system CA store at once: they serve or link to a hub over TLS for hours. */
export const EAGER_SYSTEM_CA: ReadonlySet<string> = new Set(["up", "hub"]);

type Fetch = typeof globalThis.fetch;

/** True when a fetch target is plain http or a loopback host: no certificate is checked. */
export function fetchNeedsCa(input: unknown): boolean {
  let url: string;
  if (typeof input === "string") url = input;
  else if (input instanceof URL) url = input.href;
  else if (input && typeof input === "object" && "url" in input && typeof (input as { url: unknown }).url === "string") url = (input as { url: string }).url;
  else return true;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return true;
  }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  return !(host === "localhost" || host === "::1" || host.startsWith("127."));
}

/**
 * Run `trust` (the system CA merge, about 70 ms) just before the first fetch that checks a certificate,
 * instead of at startup: commands that only talk to the local daemon (`ls`, the TUI, `mesh mcp`) never
 * pay for it, and a command that reaches a hub over https gets the same trust store as before. mesh's
 * CLI reaches the network only through fetch.
 */
export function trustSystemCaOnFirstRemoteFetch(trust: () => void, g: { fetch: Fetch } = globalThis): void {
  // Node's fetch is a lazy getter that loads undici (about 20 ms); read it only when fetch is called.
  const own = Object.getOwnPropertyDescriptor(g, "fetch");
  if (own === undefined || own.configurable === false) return;
  const original = (): Fetch => (own.get ? (own.get.call(g) as Fetch) : (own.value as Fetch));
  const wrapped = ((input: Parameters<Fetch>[0], init?: Parameters<Fetch>[1]) => {
    const fetch = original();
    if (fetchNeedsCa(input)) {
      // Once trusted, put the original property back: later calls go straight to Node's fetch.
      if (Object.getOwnPropertyDescriptor(g, "fetch")?.value === wrapped) Object.defineProperty(g, "fetch", own);
      try {
        trust();
      } catch {
        // As at startup: a store that can't be read leaves Node's own list.
      }
    }
    return fetch(input, init);
  }) as Fetch;
  Object.defineProperty(g, "fetch", { configurable: true, enumerable: own.enumerable ?? false, writable: true, value: wrapped });
}

/**
 * node:sqlite is still flagged experimental, and process.execve (RL-33 reexec, the TUI snapshot) may be
 * too; keep those warnings out of the user's terminal.
 */
export function quietWarnings(proc: NodeJS.Process = process): void {
  const emit = proc.emitWarning.bind(proc);
  proc.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === "string" ? warning : warning.message;
    if (/SQLite|process\.execve/i.test(text)) return;
    (emit as (...a: unknown[]) => void)(warning, ...rest);
  }) as typeof proc.emitWarning;
}
