// RL-33: what a release says about itself (the `mesh-harness.json` release asset), what the daemon
// reports about a newer release (`status.update`), and semver precedence for mesh's own versions.
// Claude Code versions keep their own comparison (src/claude/version.ts `compareVersions`).

import { z } from "zod";
import { SEMVER } from "./semver.ts";

/** The release asset a client reads first; a mirror serves it at the same two paths. */
export const RELEASE_MANIFEST_FILE = "mesh-harness.json";
/** The repository whose GitHub releases are checked when neither `MESH_RELEASE_URL` nor `MESH_REPO` is set. */
export const DEFAULT_RELEASE_REPO = "arielik/mesh-harness";

/**
 * The oldest hub this release's daemon and CLI work with: the release manifest's `minHub`. A daemon on a
 * team hub is offered the release only once its hub runs this version. Raise it to the release's own
 * version when the daemon or CLI needs something new of the hub (test/min-hub.test.ts asks when the hub
 * API changes); leave it for a release that needs nothing new.
 */
export const MIN_HUB_VERSION = "0.1.100";

export { compareSemver, isPrerelease, parseSemver, SEMVER, type Semver } from "./semver.ts";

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
  minHub: z.string().regex(SEMVER).optional().catch(undefined).describe("the oldest hub that release works with, e.g. 0.1.100; absent (before 0.1.104): the release's own version"),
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
  /** Why there is no target: the team hub is older than the release needs (or its version is unknown). */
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
