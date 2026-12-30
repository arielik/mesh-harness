// RL-57: the Claude Code version each session runs and the one installed (plan
// docs/plans/2026-12-18-claude-restart-rc.md §3 D1–D3, §4.1). Pure where possible: file access goes
// through `VersionFs`, the `--version`/`--help` calls through a `Runner`.
import { closeSync, fstatSync, openSync, readFileSync, readlinkSync, readSync } from "node:fs";
import { basename, join } from "node:path";
import { claudeVersion, compareVersions, helpListsRemoteControl, type Runner } from "../claude/index.ts";
import { lastCall } from "../core/context-usage.ts";
import type { InstalledClaude } from "../protocol/index.ts";

/** D1: how much of the transcript's end is read for its last `version`. */
export const TRANSCRIPT_TAIL_BYTES = 64 * 1024;
/**
 * RL-62 REQ-62-30: the windows read from a transcript's end for its last usage record, smallest
 * first. Claude Code can write hundreds of non-message records after the last assistant message
 * (seen: 269 `data-flow-records` lines past 64 KB), so a session with no value reads further back.
 */
export const CTX_READ_WINDOWS: readonly number[] = [64 * 1024, 512 * 1024, 4 * 1024 * 1024];

/**
 * RL-62 REQ-62-30: the context in use and its model (`lastCall`) from the end of the transcript at `path`.
 * Reads the first window of `windows`, then each larger one while no main-chain usage record shows
 * up and the file is longer than what was read. `read: false` when the file could not be read at all.
 */
export function readContextTokens(
  path: string,
  tail: (path: string, bytes: number) => string | undefined,
  windows: readonly number[] = CTX_READ_WINDOWS,
): { read: boolean; tokens: number | undefined; model?: string; at?: number } {
  let read = false;
  for (const bytes of windows) {
    const text = tail(path, bytes);
    if (text === undefined) break;
    read = true;
    const call = lastCall(text);
    if (call) return { read, ...call };
    // The whole file was read (a cut first character decodes to U+FFFD and only grows the length).
    if (Buffer.byteLength(text, "utf8") < bytes) break;
  }
  return { read, tokens: undefined };
}

/** D2: how often the installed version is read again. */
export const INSTALLED_REFRESH_MS = 10 * 60_000;

/** A Claude Code version as the exe folder and the transcripts write it (`2.1.340`). */
const VERSION = /^\d+\.\d+\.\d+$/;

/** The file access `runningVersion` needs (tests pass fakes). */
export interface VersionFs {
  /** The target of a symlink (`/proc/<pid>/exe`), or undefined (no /proc, gone pid, no permission). */
  readlink(path: string): string | undefined;
  /** The last `bytes` of a file as UTF-8, or undefined when it cannot be read. */
  tail(path: string, bytes: number): string | undefined;
  /** A whole small file as UTF-8, or undefined when it cannot be read (Remote Control: `sessions/<pid>.json`). */
  read?(path: string): string | undefined;
}

/** The real file access (node:fs; `tail` like daemon.ts `readTail`). */
export function nodeVersionFs(): VersionFs {
  return {
    readlink(path) {
      try {
        return readlinkSync(path);
      } catch {
        return undefined;
      }
    },
    read(path) {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return undefined;
      }
    },
    tail(path, bytes) {
      let fd: number | undefined;
      try {
        fd = openSync(path, "r");
        const size = fstatSync(fd).size;
        const n = Math.min(size, bytes);
        const buf = Buffer.alloc(n);
        readSync(fd, buf, 0, n, size - n);
        return buf.toString("utf8");
      } catch {
        return undefined;
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
    },
  };
}

/** D1: the version an exe path names, when its basename parses as one (`…/versions/2.1.340` → `2.1.340`). */
export function versionFromExe(target: string): string | undefined {
  // Linux marks the exe of a process whose file was replaced: "…/2.1.340 (deleted)".
  const name = basename(target.replace(/ \(deleted\)$/, ""));
  return VERSION.test(name) ? name : undefined;
}

/** D1: the `version` of the last line of a transcript tail that parses as JSON and has one. */
export function versionFromTranscriptTail(text: string): string | undefined {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = (lines[i] as string).trim();
    if (!line.startsWith("{")) continue;
    let v: unknown;
    try {
      v = (JSON.parse(line) as { version?: unknown }).version;
    } catch {
      continue; // the first line of a tail is usually cut
    }
    if (typeof v === "string" && VERSION.test(v)) return v;
  }
  return undefined;
}

/**
 * D1: the Claude Code version process `pid` runs: `/proc/<pid>/exe` when its basename is a
 * version, else the transcript's last `version` (last 64 KiB only), else undefined.
 */
export function runningVersion(pid: number | undefined, transcriptPath: string | undefined, fs: VersionFs): string | undefined {
  return readRunningVersion(pid, transcriptPath, fs)?.version;
}

/**
 * D1, as `runningVersion`, with where the version came from: `exe` holds for the life of the pid;
 * `transcript` can be the previous process's last line (a resumed session writes nothing before its
 * first prompt), so the daemon reads it again when the transcript changes (review r2 M2).
 */
export function readRunningVersion(pid: number | undefined, transcriptPath: string | undefined, fs: VersionFs): { version: string; from: "exe" | "transcript" } | undefined {
  if (pid !== undefined && pid > 0) {
    const target = fs.readlink(`/proc/${pid}/exe`);
    const v = target === undefined ? undefined : versionFromExe(target);
    if (v !== undefined) return { version: v, from: "exe" };
  }
  if (!transcriptPath) return undefined;
  const text = fs.tail(transcriptPath, TRANSCRIPT_TAIL_BYTES);
  const v = text === undefined ? undefined : versionFromTranscriptTail(text);
  return v === undefined ? undefined : { version: v, from: "transcript" };
}

/**
 * Remote Control of a running Claude Code: `<claude config dir>/sessions/<pid>.json` (Claude Code's own
 * file per process) has a `bridgeSessionId` while Remote Control is connected; `/remote-control` →
 * Disconnect removes it (checked on 2.1.353). Undefined when the file is missing or does not parse
 * (an older Claude Code, another config folder, a gone pid). It is Claude Code's internal file, not a
 * documented interface: unknown is shown as unknown, never as off.
 */
export function remoteControlOf(pid: number | undefined, sessionsDir: string | undefined, fs: Pick<VersionFs, "read">): boolean | undefined {
  if (pid === undefined || pid <= 0 || !sessionsDir || !fs.read) return undefined;
  const text = fs.read(join(sessionsDir, `${pid}.json`));
  if (text === undefined) return undefined;
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof j !== "object" || j === null) return undefined;
  const o = j as { pid?: unknown; bridgeSessionId?: unknown };
  if (o.pid !== undefined && o.pid !== pid) return undefined;
  return typeof o.bridgeSessionId === "string" && o.bridgeSessionId !== "";
}

/** D3: a known running version older than a known installed one. Unknown is never outdated. */
export function isOutdated(running: string | undefined, installed: string | undefined): boolean {
  if (running === undefined || installed === undefined) return false;
  return compareVersions(running, installed) < 0;
}

/**
 * D2: the installed Claude Code (`<bin> --version` and whether `<bin> --help` lists
 * `--remote-control`), read on the daemon's PATH and cached; read again every 10 min and when a
 * session reports a newer version than the cache.
 */
export class InstalledClaudeCache {
  private readonly o: { runner: Runner; bin: string; now?: () => number; refreshMs?: number };
  private value: InstalledClaude | undefined;
  /** When the last read started (a failed read counts, so a missing claude is not run every pass). */
  private triedAt: number | undefined;
  private flight: Promise<InstalledClaude | undefined> | undefined;

  constructor(o: { runner: Runner; bin: string; now?: () => number; refreshMs?: number }) {
    this.o = o;
  }

  private now(): number {
    return this.o.now ? this.o.now() : Date.now();
  }

  /** The last read, or undefined before the first one (or when claude did not run). */
  current(): InstalledClaude | undefined {
    return this.value;
  }

  /** True when the cache is empty or older than `refreshMs` at `now`. */
  due(now?: number): boolean {
    if (this.flight) return false;
    if (this.triedAt === undefined) return true;
    return (now ?? this.now()) - this.triedAt >= (this.o.refreshMs ?? INSTALLED_REFRESH_MS);
  }

  /**
   * Read the installed Claude now; keeps and returns the result (undefined when it does not run).
   * A failed read keeps the previous value (Claude Code may be mid-update) but still counts as a
   * read for `due`. Calls while a read runs share it.
   */
  refresh(): Promise<InstalledClaude | undefined> {
    this.flight ??= this.read().finally(() => {
      this.flight = undefined;
    });
    return this.flight;
  }

  private async read(): Promise<InstalledClaude | undefined> {
    this.triedAt = this.now();
    const { runner, bin } = this.o;
    const version = await claudeVersion(runner, bin).catch(() => undefined);
    if (version === undefined) return undefined;
    const help = await runner(bin, ["--help"], { timeoutMs: 10_000 }).catch(() => undefined);
    const remoteControl = help !== undefined && help.code === 0 && helpListsRemoteControl(help.stdout);
    this.value = { version, remoteControl, checkedAt: this.now() };
    return this.value;
  }

  /** A session runs `version`: true when it is newer than the cached one (the caller then refreshes). */
  noteRunning(version: string): boolean {
    return this.value !== undefined && compareVersions(version, this.value.version) > 0;
  }
}
