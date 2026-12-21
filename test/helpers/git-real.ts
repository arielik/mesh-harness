// RL-52 real git repos for tests, in temporary folders only: a bare origin with commits at fixed
// committer dates, clones and worktrees of it, remote-tracking refs moved with `update-ref`, and the
// origin URL set to `https://example.org/team/<name>.git` so the repo id is not `local/...`. RL-65: the
// daemon fetches a checkout before a headless run; a clone refuses the https transport, so such a fetch
// fails at once and never reaches the network (a test that wants a fetch maps the URL to the local origin
// with `url.<origin>.insteadOf`). No test reads or writes under the person's folders.

import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

/** The environment of every git call: no global or system config, fixed names and dates. */
export const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.invalid",
  GIT_AUTHOR_DATE: "1700000000 +0000",
  GIT_COMMITTER_DATE: "1700000000 +0000",
  GIT_TERMINAL_PROMPT: "0",
};

/** Runs git in `cwd` (throws on a non-zero exit); the trimmed stdout. */
export function g(cwd: string, args: string[], input?: string): string {
  return execFileSync("git", ["-C", cwd, ...args], { env: GIT_ENV, encoding: "utf8", ...(input !== undefined ? { input } : {}), stdio: ["pipe", "pipe", "pipe"] }).trim();
}

/** The first committer time of a chain made by this kit (seconds). */
export const BASE_TIME = 1_700_000_000;

/**
 * `n` commits made by `git fast-import` in `repo` on `ref`, each one minute after the one before
 * (from `start`), on top of `from` (a commit id) when given. One process for all the commits.
 * Returns the commit ids, oldest first.
 */
export function addCommits(repo: string, ref: string, n: number, o: { from?: string; start?: number; tag?: string } = {}): string[] {
  const start = o.start ?? BASE_TIME;
  const tag = o.tag ?? "c";
  let s = "";
  for (let i = 0; i < n; i++) {
    const t = start + i * 60;
    const data = `${tag} ${i}\n`;
    const msg = `${tag} ${i}\n`;
    s += `commit ${ref}\nmark :${i + 1}\nauthor t <t@example.invalid> ${t} +0000\ncommitter t <t@example.invalid> ${t} +0000\ndata ${Buffer.byteLength(msg)}\n${msg}`;
    if (i === 0 && o.from) s += `from ${o.from}\n`;
    s += `M 100644 inline file.txt\ndata ${Buffer.byteLength(data)}\n${data}\n`;
  }
  s += "done\n";
  g(repo, ["fast-import", "--quiet", "--done", "--force"], s);
  const shas: string[] = [];
  for (let i = 0; i < n; i++) shas.push(g(repo, ["rev-parse", `${ref}~${n - 1 - i}`]));
  return shas;
}

/** A bare origin with `n` commits on `main` (HEAD -> main). Returns its folder and the commit ids, oldest first. */
export function makeOrigin(parent: string, name: string, n: number, start = BASE_TIME): { origin: string; shas: string[] } {
  const origin = join(parent, `${name}.git`);
  mkdirSync(origin, { recursive: true });
  g(origin, ["init", "-q", "--bare", "-b", "main"]);
  const shas = addCommits(origin, "refs/heads/main", n, { start, tag: name });
  return { origin, shas };
}

/**
 * A clone of `origin` at `dest`, its branch `main` at `at` (default: the tip), then the origin URL
 * set to `https://example.org/team/<name>.git`. The remote-tracking refs stay as the clone made
 * them (`origin/HEAD` -> `origin/main` at the tip of the origin).
 */
export function cloneTo(origin: string, dest: string, name: string, at?: string): string {
  mkdirSync(dirname(dest), { recursive: true });
  execFileSync("git", ["clone", "-q", origin, dest], { env: GIT_ENV, stdio: ["ignore", "pipe", "pipe"] });
  if (at) g(dest, ["reset", "-q", "--hard", at]);
  g(dest, ["remote", "set-url", "origin", `https://example.org/team/${name}.git`]);
  g(dest, ["config", "protocol.https.allow", "never"]);
  return dest;
}

/** A git worktree of `main` at `dest`, detached at `at` (default HEAD). */
export function worktreeOf(main: string, dest: string, at = "HEAD"): string {
  mkdirSync(dirname(dest), { recursive: true });
  g(main, ["worktree", "add", "-q", "--detach", dest, at]);
  return dest;
}

/**
 * `n` new commits on top of the HEAD of `repo`, on a scratch ref (HEAD does not move); then
 * `refs/remotes/origin/<branch>` points at the newest. So the checkout is `n` commits behind.
 */
export function behindBy(repo: string, n: number, branch = "main"): string {
  const head = g(repo, ["rev-parse", "HEAD"]);
  const time = Number(g(repo, ["log", "-1", "--format=%ct", "HEAD"])) + 60;
  const shas = addCommits(repo, "refs/rl52/ahead", n, { from: head, start: time, tag: "ahead" });
  const tip = shas[shas.length - 1] as string;
  g(repo, ["update-ref", `refs/remotes/origin/${branch}`, tip]);
  return tip;
}

/** `refs/remotes/origin/<branch>` back at HEAD (the checkout is not behind). */
export function freshAgain(repo: string, branch = "main"): void {
  g(repo, ["update-ref", `refs/remotes/origin/${branch}`, g(repo, ["rev-parse", "HEAD"])]);
}

/** Remove every remote-tracking ref of origin (the remote stays). */
export function dropTrackingRefs(repo: string): void {
  try {
    g(repo, ["symbolic-ref", "--delete", "refs/remotes/origin/HEAD"]);
  } catch {
    /* not symbolic or absent */
  }
  const refs = g(repo, ["for-each-ref", "--format=%(refname)", "refs/remotes/origin/"]).split("\n").filter(Boolean);
  for (const r of refs) g(repo, ["update-ref", "-d", "--no-deref", r]);
}

export interface GitCallRec {
  cwd: string;
  args: string[];
}

/**
 * A `GitRun` (cwd, args) that records each call and runs the real git (never rejects), or answers
 * `fail` (exit 1) for every call when `fail` is set.
 */
export function recordingGit(o: { fail?: boolean } = {}): { git: (cwd: string, args: readonly string[]) => Promise<{ code: number; stdout: string; stderr: string }>; calls: GitCallRec[] } {
  const calls: GitCallRec[] = [];
  const git = async (cwd: string, args: readonly string[]) => {
    calls.push({ cwd, args: [...args] });
    if (o.fail) return { code: 1, stdout: "", stderr: "scripted failure" };
    try {
      const r = await execFileP("git", ["-C", cwd, ...args], { env: GIT_ENV, encoding: "utf8" });
      return { code: 0, stdout: r.stdout, stderr: r.stderr };
    } catch (e) {
      const x = e as { code?: unknown; stdout?: string; stderr?: string };
      return { code: typeof x.code === "number" ? x.code : 1, stdout: x.stdout ?? "", stderr: x.stderr ?? String(e) };
    }
  };
  return { git, calls };
}

/** A temporary folder `mesh-rl52-*`; `cleanup` removes all of them. */
export function tempDirs(): { make(): string; cleanup(): void } {
  const dirs: string[] = [];
  return {
    make: () => {
      const d = mkdtempSync(join(tmpdir(), "mesh-rl52-"));
      dirs.push(d);
      return d;
    },
    cleanup: () => {
      for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    },
  };
}
