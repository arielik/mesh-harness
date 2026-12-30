// RL-33: the daemon's release check. One request every hour (RL-38; first 60 s after start), cached in
// <stateDir>/update.json so a restart within the hour makes no request; failures are logged once per
// run of failures and retried after 10 minutes, then 1 hour, then the normal interval.

import { readFileSync } from "node:fs";
import {
  checkRelease,
  decideUpdate,
  fetchHubVersion,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_CHECK_JITTER_MS,
  UPDATE_CHECK_MIN_GAP_MS,
  UPDATE_FIRST_CHECK_MS,
  UPDATE_RETRY_MS,
  UPDATE_SHOW_MAX_AGE_MS,
} from "../core/index.ts";
import { compareSemver, isPrerelease, ReleaseManifest, writeFileAtomic, type UpdateCheckOffReason, type UpdateInfo } from "../protocol/index.ts";

/** The daemon's `update` option, built by the daemon wiring (src/up.ts). */
export interface UpdateOptions {
  /** The releases base (`releaseBase(env)`). */
  base: string;
  /** False for `updateCheck: false`, `MESH_UPDATE_CHECK=off`, a source checkout or a version that does not parse. */
  enabled: boolean;
  offReason?: UpdateCheckOffReason | undefined;
  /** `<stateDir>/update.json`. */
  cacheFile: string;
}

/** `<stateDir>/update.json`. `checkedAt` is the last successful check; `failedAt`/`error` the last failure after it. */
export interface UpdateCache {
  checkedAt: number;
  base: string;
  manifest?: ReleaseManifest | undefined;
  hubVersion?: string | undefined;
  error?: string | undefined;
  failedAt?: number | undefined;
}

export interface UpdateCheckerDeps {
  fetch: typeof fetch;
  now(): number;
  log(line: string): void;
  /** Run `fn` in `ms` (unref'd). */
  after(ms: number, fn: () => void): void;
  random(): number;
  /** The daemon's link mode and hub URL now. */
  link(): { mode: "team" | "solo" | "none"; hubUrl?: string | undefined };
}

const OFF_TEXT: Record<UpdateCheckOffReason, string> = {
  config: "update checks are off (updateCheck: false in daemon.json)",
  env: "update checks are off (MESH_UPDATE_CHECK=off)",
  checkout: "a source checkout is not checked for updates",
  version: "this mesh's version is not a release; it is not checked for updates",
};

export class UpdateChecker {
  private cache: UpdateCache | undefined;
  /** Bumped by `stop`, so a timer scheduled before it does nothing. */
  private gen = 0;
  private failures = 0;
  private lastAttempt: number | undefined;
  private inflight: Promise<void> | undefined;

  readonly opts: UpdateOptions;
  readonly version: string;
  private readonly deps: UpdateCheckerDeps;

  constructor(opts: UpdateOptions, version: string, deps: UpdateCheckerDeps) {
    this.opts = opts;
    this.version = version;
    this.deps = deps;
  }

  get enabled(): boolean {
    return this.opts.enabled;
  }

  offReason(): { reason: UpdateCheckOffReason; error: string } {
    const reason = this.opts.offReason ?? "config";
    return { reason, error: OFF_TEXT[reason] };
  }

  /** Read the cache and schedule the first check: 60 s from now, or when a fresh cache turns an hour old. */
  start(): void {
    if (!this.opts.enabled) return;
    this.cache = readCache(this.opts.cacheFile, this.opts.base);
    const now = this.deps.now();
    let due = UPDATE_FIRST_CHECK_MS;
    const c = this.cache;
    if (c) {
      if (now - c.checkedAt < UPDATE_CHECK_INTERVAL_MS) due = Math.max(due, c.checkedAt + UPDATE_CHECK_INTERVAL_MS - now);
      // A restart loop after failures waits out the first retry delay too.
      if (c.failedAt !== undefined && now - c.failedAt < (UPDATE_RETRY_MS[0] as number)) due = Math.max(due, c.failedAt + (UPDATE_RETRY_MS[0] as number) - now);
    }
    this.schedule(due);
  }

  stop(): void {
    this.gen++;
  }

  private schedule(ms: number): void {
    const gen = this.gen;
    this.deps.after(ms, () => {
      if (gen !== this.gen) return;
      void this.check().then(() => {
        if (gen !== this.gen) return;
        const retry = this.failures > 0 ? UPDATE_RETRY_MS[this.failures - 1] : undefined;
        this.schedule(retry ?? UPDATE_CHECK_INTERVAL_MS + Math.floor(this.deps.random() * UPDATE_CHECK_JITTER_MS));
      });
    });
  }

  /** Check now (`POST /local/update-check`): at most once per 60 s; otherwise the cached answer. */
  async checkNow(): Promise<{ checkedAt: number; update?: UpdateInfo; error?: string }> {
    const now = this.deps.now();
    if (this.inflight) await this.inflight;
    else if (this.lastAttempt === undefined || now - this.lastAttempt >= UPDATE_CHECK_MIN_GAP_MS) await this.check();
    const c = this.cache;
    const update = this.info();
    return { checkedAt: c?.checkedAt ?? 0, ...(update ? { update } : {}), ...(c?.error !== undefined ? { error: c.error } : {}) };
  }

  /** One check: the manifest, and in team mode the hub's version. Never throws. */
  check(): Promise<void> {
    this.inflight ??= this.checkInner().finally(() => (this.inflight = undefined));
    return this.inflight;
  }

  private async checkInner(): Promise<void> {
    const now = this.deps.now();
    this.lastAttempt = now;
    try {
      const manifest = await checkRelease({ fetch: this.deps.fetch, base: this.opts.base, version: this.version });
      const link = this.deps.link();
      const hub = link.mode === "team" && link.hubUrl ? await fetchHubVersion({ fetch: this.deps.fetch, hubUrl: link.hubUrl, version: this.version }) : undefined;
      this.cache = { checkedAt: now, base: this.opts.base, manifest, ...(hub !== undefined ? { hubVersion: hub } : {}) };
      if (this.failures > 0) this.deps.log(`update check works again: mesh ${manifest.version} is the latest release`);
      this.failures = 0;
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      if (this.failures === 0) this.deps.log(`update check failed: ${error}`);
      this.failures++;
      // The last good result is kept (shown while under 7 days old).
      this.cache = { ...(this.cache ?? { checkedAt: 0, base: this.opts.base }), error, failedAt: now };
    }
    try {
      writeFileAtomic(this.opts.cacheFile, `${JSON.stringify(this.cache, null, 2)}\n`);
    } catch (e) {
      this.deps.log(`update check: could not write ${this.opts.cacheFile} (${e instanceof Error ? e.message : String(e)})`);
    }
  }

  /** `status.update`: only when checks are on and a release newer than this daemon is known (a result under 7 days old). */
  info(): UpdateInfo | undefined {
    if (!this.opts.enabled) return undefined;
    const c = this.cache;
    const m = c?.manifest;
    if (!c || !m || this.deps.now() - c.checkedAt > UPDATE_SHOW_MAX_AGE_MS) return undefined;
    if (isPrerelease(m.version) || compareSemver(m.version, this.version) !== 1) return undefined;
    const link = this.deps.link();
    // A result checked in another mode has no hub version; a team daemon then holds it until the next check.
    const d = decideUpdate({ current: this.version, latest: m.version, minHub: m.minHub, hubVersion: c.hubVersion, mode: link.mode });
    if (!d) return undefined;
    return {
      current: this.version,
      latest: m.version,
      ...(d.target !== undefined ? { target: d.target, hooksVersion: m.hooksVersion } : { held: d.held }),
      ...(c.hubVersion !== undefined && link.mode === "team" ? { hubVersion: c.hubVersion } : {}),
      checkedAt: c.checkedAt,
      base: c.base,
    };
  }
}

/** The cache file for this base, or undefined (missing, unreadable, another base). */
export function readCache(file: string, base: string): UpdateCache | undefined {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<UpdateCache>;
    if (raw.base !== base || typeof raw.checkedAt !== "number") return undefined;
    const m = raw.manifest === undefined ? undefined : ReleaseManifest.safeParse(raw.manifest);
    return {
      checkedAt: raw.checkedAt,
      base,
      ...(m?.success ? { manifest: m.data } : {}),
      ...(typeof raw.hubVersion === "string" ? { hubVersion: raw.hubVersion } : {}),
      ...(typeof raw.error === "string" ? { error: raw.error } : {}),
      ...(typeof raw.failedAt === "number" ? { failedAt: raw.failedAt } : {}),
    };
  } catch {
    return undefined;
  }
}
