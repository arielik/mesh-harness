// RL-33: what a release says about itself (the `mesh-harness.json` release asset), what the daemon
// reports about a newer release (`status.update`), and semver precedence for mesh's own versions.
// Claude Code versions keep their own comparison (src/claude/version.ts `compareVersions`).

import { z } from "zod";

/** A semver 2.0 version: `MAJOR.MINOR.PATCH`, an optional pre-release tag and optional build metadata. */
export const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/** The release asset a client reads first; a mirror serves it at the same two paths. */
export const RELEASE_MANIFEST_FILE = "mesh-harness.json";
/** The repository whose GitHub releases are checked when neither `MESH_RELEASE_URL` nor `MESH_REPO` is set. */
export const DEFAULT_RELEASE_REPO = "arielik/mesh-harness";

export interface Semver {
  major: number;
  minor: number;
  patch: number;
  /** Pre-release identifiers (`rc.1` is `["rc", "1"]`); empty for a release. */
  pre: string[];
}

/** The parts of a semver string, or undefined when it does not parse (`dev`, `1.2`, `v1.2.3`). Build metadata is dropped. */
export function parseSemver(v: string): Semver | undefined {
  const m = SEMVER.exec(v);
  if (!m) return undefined;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? m[4].split(".") : [] };
}

/** True for a version with a pre-release tag (`0.2.0-rc.1`); false for a release or a string that does not parse. */
export function isPrerelease(v: string): boolean {
  return (parseSemver(v)?.pre.length ?? 0) > 0;
}

const NUMERIC = /^\d+$/;

function comparePre(a: string[], b: string[]): -1 | 0 | 1 {
  // A release ranks above any of its pre-releases.
  if (a.length === 0 || b.length === 0) return a.length === b.length ? 0 : a.length === 0 ? 1 : -1;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i] as string;
    const y = b[i] as string;
    if (x === y) continue;
    const xn = NUMERIC.test(x);
    const yn = NUMERIC.test(y);
    if (xn && yn) return Number(x) < Number(y) ? -1 : 1;
    if (xn !== yn) return xn ? -1 : 1; // numeric identifiers rank below alphanumeric ones
    return x < y ? -1 : 1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

/**
 * Semver precedence of `a` against `b`: -1, 0 or 1. Pre-release tags count (`0.2.0-rc.1 < 0.2.0`,
 * `rc.2 < rc.10`), build metadata does not. Undefined ("unknown") when either side does not parse;
 * an unknown comparison never produces a notice.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | undefined {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) return undefined;
  for (const k of ["major", "minor", "patch"] as const) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
  return comparePre(x.pre, y.pre);
}

/**
 * The release manifest, `<base>/download/v<version>/mesh-harness.json` (and `<base>/latest/download/`).
 * Unknown keys are dropped, so later releases can add fields. The package URL is always built by the
 * client from the base, the version and `package`, so `package` is a file name, never a URL or a path.
 */
export const ReleaseManifest = z.object({
  version: z.string().regex(SEMVER).describe("the release's version, e.g. 0.1.52"),
  package: z
    .string()
    .regex(/^mesh-harness-[0-9A-Za-z.+-]+\.tgz$/)
    .describe("file name of the npm package in the same release, e.g. mesh-harness-0.1.52.tgz"),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .describe("SHA-256 of that file, lower-case hex"),
  hooksVersion: z.number().int().describe("HOOKS_VERSION of that release"),
  schema: z.number().int().optional().describe("the hub database schema version of that release, for information"),
  engines: z.string().optional().describe("package.json engines.node of that release, e.g. ^22.13.0 || >=24"),
  publishedAt: z.string().optional().describe("when the release was made (ISO 8601)"),
});
export type ReleaseManifest = z.infer<typeof ReleaseManifest>;

/** `status.update` of `GET /local/status`: present only when a release newer than the daemon is known. */
export const UpdateInfo = z.object({
  /** The daemon's version. */
  current: z.string(),
  /** The newest release seen. */
  latest: z.string(),
  /** What an upgrade installs now; absent when held. */
  target: z.string().optional(),
  /** Why there is no target: the team hub runs an older version (or its version is unknown). */
  held: z.enum(["hub"]).optional(),
  hubVersion: z.string().optional(),
  /** HOOKS_VERSION of the target. */
  hooksVersion: z.number().int().optional(),
  /** When the release was checked, milliseconds since the epoch. */
  checkedAt: z.number(),
  /** The releases base the daemon checked. */
  base: z.string(),
});
export type UpdateInfo = z.infer<typeof UpdateInfo>;

/**
 * Why the daemon makes no release checks (the `reason` of a 409 from `POST /local/update-check`):
 * `updateCheck: false` in daemon.json, `MESH_UPDATE_CHECK=off`, a source checkout, or a version that
 * does not parse.
 */
export const UpdateCheckOffReason = z.enum(["config", "env", "checkout", "version"]);
export type UpdateCheckOffReason = z.infer<typeof UpdateCheckOffReason>;
