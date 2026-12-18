// RL-57: the Claude Code version each session runs and the one installed (plan
// docs/plans/2026-12-18-claude-restart-rc.md §3 D1–D3, §4.1). Pure where possible: file access goes
// through `VersionFs`, the `--version`/`--help` calls through a `Runner`.
import type { Runner } from "../claude/index.ts";
import type { InstalledClaude } from "../protocol/index.ts";

/** RL-57 WP-1 stub marker; the arguments are named so the signatures are the contract. */
function notImplemented(..._args: unknown[]): Error {
  return new Error("RL-57: not implemented");
}

/** D1: how much of the transcript's end is read for its last `version`. */
export const TRANSCRIPT_TAIL_BYTES = 64 * 1024;
/** D2: how often the installed version is read again. */
export const INSTALLED_REFRESH_MS = 10 * 60_000;

/** The file access `runningVersion` needs (tests pass fakes). */
export interface VersionFs {
  /** The target of a symlink (`/proc/<pid>/exe`), or undefined (no /proc, gone pid, no permission). */
  readlink(path: string): string | undefined;
  /** The last `bytes` of a file as UTF-8, or undefined when it cannot be read. */
  tail(path: string, bytes: number): string | undefined;
}

/** The real file access (node:fs; `tail` like daemon.ts `readTail`). */
export function nodeVersionFs(): VersionFs {
  throw notImplemented();
}

/** D1: the version an exe path names, when its basename parses as one (`…/versions/2.1.340` → `2.1.340`). */
export function versionFromExe(target: string): string | undefined {
  throw notImplemented(target);
}

/** D1: the `version` of the last line of a transcript tail that parses as JSON and has one. */
export function versionFromTranscriptTail(text: string): string | undefined {
  throw notImplemented(text);
}

/**
 * D1: the Claude Code version process `pid` runs: `/proc/<pid>/exe` when its basename is a
 * version, else the transcript's last `version` (last 64 KiB only), else undefined.
 */
export function runningVersion(pid: number | undefined, transcriptPath: string | undefined, fs: VersionFs): string | undefined {
  throw notImplemented(pid, transcriptPath, fs);
}

/** D3: a known running version older than a known installed one. Unknown is never outdated. */
export function isOutdated(running: string | undefined, installed: string | undefined): boolean {
  throw notImplemented(running, installed);
}

/**
 * D2: the installed Claude Code (`<bin> --version` and whether `<bin> --help` lists
 * `--remote-control`), read on the daemon's PATH and cached; read again every 10 min and when a
 * session reports a newer version than the cache.
 */
export class InstalledClaudeCache {
  private readonly o: { runner: Runner; bin: string; now?: () => number; refreshMs?: number };

  constructor(o: { runner: Runner; bin: string; now?: () => number; refreshMs?: number }) {
    this.o = o;
  }

  /** The last read, or undefined before the first one (or when claude did not run). */
  current(): InstalledClaude | undefined {
    throw notImplemented(this.o);
  }

  /** True when the cache is empty or older than `refreshMs` at `now`. */
  due(now?: number): boolean {
    throw notImplemented(now);
  }

  /** Read the installed Claude now; keeps and returns the result (undefined when it does not run). */
  async refresh(): Promise<InstalledClaude | undefined> {
    throw notImplemented();
  }

  /** A session runs `version`: true when it is newer than the cached one (the caller then refreshes). */
  noteRunning(version: string): boolean {
    throw notImplemented(version);
  }
}
