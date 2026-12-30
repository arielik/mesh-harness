// RL-33: the release check, shared by the daemon (on its timer) and `mesh upgrade` (when it must look
// for itself). Pure apart from the injected fetch: where the releases are, the manifest request, the
// decision what to offer (semver precedence and the team hub gate), and the Node `engines` check.

import { compareSemver, DEFAULT_RELEASE_REPO, isPrerelease, parseSemver, RELEASE_MANIFEST_FILE, ReleaseManifest } from "../protocol/index.ts";

/** How often the daemon looks for a release, and how long a cached answer counts as fresh. */
export const UPDATE_CHECK_INTERVAL_MS = 3_600_000;
/** Up to this much random delay is added to each periodic check. */
export const UPDATE_CHECK_JITTER_MS = 10 * 60_000;
/** The first check after the daemon starts (when its cache is not fresh). */
export const UPDATE_FIRST_CHECK_MS = 60_000;
/** Retries after failed checks: 10 minutes, then 1 hour, then the normal interval. */
export const UPDATE_RETRY_MS = [10 * 60_000, 3_600_000] as const;
/** A cached result is shown while it is younger than this, also when later checks fail. */
export const UPDATE_SHOW_MAX_AGE_MS = 7 * 24 * 3_600_000;
/** `POST /local/update-check` checks at most once per this. */
export const UPDATE_CHECK_MIN_GAP_MS = 60_000;
/** Timeouts of the manifest request and the hub's `/healthz`. */
export const MANIFEST_TIMEOUT_MS = 10_000;
export const HEALTHZ_TIMEOUT_MS = 5_000;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/**
 * The releases base: `MESH_RELEASE_URL` when set (a mirror serving the same two paths), else the
 * GitHub releases of `MESH_REPO` (default the project's own repository). No trailing slash.
 */
export function releaseBase(env: Readonly<Record<string, string | undefined>>): string {
  const url = env.MESH_RELEASE_URL?.trim();
  if (url) return url.replace(/\/+$/, "");
  const repo = env.MESH_REPO?.trim() || DEFAULT_RELEASE_REPO;
  return `https://github.com/${repo}/releases`;
}

/**
 * Why a releases base may not be used, or undefined when it may: it must be `https:`, or `http:` on a
 * loopback host (tests, a local mirror). Over plain http the manifest and the package could be
 * rewritten together and the checksum would still pass.
 */
export function baseProblem(base: string): string | undefined {
  let u: URL;
  try {
    u = new URL(base);
  } catch {
    return `the releases URL ${base} is not a URL`;
  }
  if (u.protocol === "https:") return undefined;
  if (u.protocol === "http:" && LOOPBACK.has(u.hostname)) return undefined;
  return `the releases URL ${base} must use https (http only on a loopback host)`;
}

/** `<base>/latest/download/mesh-harness.json`, or a given release's `<base>/download/v<tag>/mesh-harness.json`. */
export function manifestUrl(base: string, tag?: string): string {
  return tag ? `${base}/download/v${tag}/${RELEASE_MANIFEST_FILE}` : `${base}/latest/download/${RELEASE_MANIFEST_FILE}`;
}

/** The package URL, always built from the base, the version and the manifest's file name. */
export function packageUrl(base: string, m: Pick<ReleaseManifest, "version" | "package">): string {
  return `${base}/download/v${m.version}/${m.package}`;
}

/**
 * Fetch and parse a release manifest (the latest, or `tag`). The request carries only
 * `User-Agent: mesh-harness/<version>`: no machine, user or hub. Throws an Error whose message is
 * the reason (bad base, network, HTTP status, a manifest that does not parse).
 */
export async function checkRelease(o: {
  fetch: typeof fetch;
  base: string;
  tag?: string | undefined;
  timeoutMs?: number;
  /** This mesh's version, for the User-Agent. */
  version: string;
}): Promise<ReleaseManifest> {
  const bad = baseProblem(o.base);
  if (bad) throw new Error(bad);
  const url = manifestUrl(o.base, o.tag);
  let res: Response;
  try {
    res = await o.fetch(url, {
      headers: { "user-agent": `mesh-harness/${o.version}` },
      redirect: "follow",
      signal: AbortSignal.timeout(o.timeoutMs ?? MANIFEST_TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(`${url}: ${errorText(e)}`, { cause: e });
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw Object.assign(new Error(`${url}: HTTP ${res.status}`), { status: res.status });
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Error(`${url}: not JSON`);
  }
  const m = ReleaseManifest.safeParse(body);
  if (!m.success) throw new Error(`${url}: not a release manifest (${m.error.issues.map((i) => i.path.join(".") || i.message).join(", ")})`);
  return m.data;
}

/** The version a hub reports on its public `GET /healthz` (0.1.30 and later), or undefined. */
export async function fetchHubVersion(o: { fetch: typeof fetch; hubUrl: string; timeoutMs?: number; version: string }): Promise<string | undefined> {
  try {
    const res = await o.fetch(`${o.hubUrl.replace(/\/+$/, "")}/healthz`, {
      headers: { "user-agent": `mesh-harness/${o.version}` },
      signal: AbortSignal.timeout(o.timeoutMs ?? HEALTHZ_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return undefined;
    }
    const b = (await res.json()) as { version?: unknown };
    return typeof b.version === "string" && b.version ? b.version : undefined;
  } catch {
    return undefined;
  }
}

/** What to offer: a target, the update held for the hub, or nothing (undefined). */
export type UpdateDecision = { target: string; held?: undefined } | { target?: undefined; held: "hub" };

/**
 * Whether `latest` is offered to a mesh running `current` (REQ-UPD-4, -5). Nothing when `latest` is
 * not strictly newer by semver precedence, is a pre-release, or either does not parse (so a newer
 * local build never sees a downgrade). In mode `team` the latest release is the target only when the
 * hub runs `minHub` (the oldest hub the release works with; without it the release's own version) or
 * newer; an older or unknown hub holds it. `solo` and `none` have no gate.
 */
export function decideUpdate(o: { current: string; latest: string; minHub?: string | undefined; hubVersion?: string | undefined; mode: "team" | "solo" | "none" }): UpdateDecision | undefined {
  if (isPrerelease(o.latest)) return undefined;
  if (compareSemver(o.latest, o.current) !== 1) return undefined;
  if (o.mode !== "team") return { target: o.latest };
  const vsHub = o.hubVersion === undefined ? undefined : compareSemver(o.minHub ?? o.latest, o.hubVersion);
  return vsHub === -1 || vsHub === 0 ? { target: o.latest } : { held: "hub" };
}

/**
 * Does Node `node` (`v22.13.1` or `22.13.1`) satisfy an `engines.node` range? Understands the forms
 * the project uses: `^x.y.z`, `>=x` (`>=x.y.z`), and exact `x.y.z`, joined by `||`. Undefined when the
 * range or the version has another form: such a range is not checked.
 */
export function nodeSatisfies(range: string, node: string): boolean | undefined {
  const v = parseSemver(node.trim().replace(/^v/, ""));
  if (!v) return undefined;
  const ver = `${v.major}.${v.minor}.${v.patch}`;
  const full = (s: string) => {
    const parts = s.split(".");
    if (parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return undefined;
    while (parts.length < 3) parts.push("0");
    return parts.join(".");
  };
  let any = false;
  for (const alt of range.split("||").map((s) => s.trim())) {
    let m: RegExpExecArray | null;
    let ok: boolean | undefined;
    if ((m = /^\^\s*(\S+)$/.exec(alt))) {
      const low = full(m[1] as string);
      if (!low) return undefined;
      ok = Number(low.split(".")[0]) === v.major && (compareSemver(ver, low) ?? -1) >= 0;
    } else if ((m = /^>=\s*(\S+)$/.exec(alt))) {
      const low = full(m[1] as string);
      if (!low) return undefined;
      ok = (compareSemver(ver, low) ?? -1) >= 0;
    } else {
      const exact = full(alt);
      if (!exact || alt.split(".").length !== 3) return undefined;
      ok = compareSemver(ver, exact) === 0;
    }
    any ||= ok;
  }
  return any;
}

function errorText(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === "TimeoutError" || e.name === "AbortError") return "timed out";
    const cause = (e as { cause?: unknown }).cause;
    const code = cause && typeof cause === "object" ? (cause as { code?: unknown }).code : undefined;
    return typeof code === "string" ? `${e.message} (${code})` : e.message;
  }
  return String(e);
}
