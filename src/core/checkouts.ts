// RL-52: the git checkouts under the workspace roots and the ranked chooser of the checkout of a repo. Reads .git
// files only; `chooseCheckout` runs git through the `git` it is given. The daemon (runs, proposals, launches) and the
// CLI (`mesh debrief`) use it.

import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import type { Repo } from "../protocol/index.ts";
import { headCommit, repoForCwd } from "./git.ts";
import { repoMatches } from "./repo-id.ts";

/** Runs git in a folder (the caller picks the process runner and its timeout). */
export type GitRun = (cwd: string, args: readonly string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

/** How deep below a root a checkout is looked for (as `mesh run` resolves repos). */
const SCAN_DEPTH = 2;

function expandHome(root: string): string {
  if (root === "~") return homedir();
  if (root.startsWith("~/")) return join(homedir(), root.slice(2));
  return root;
}

function exists(p: string): boolean {
  try {
    statSync(p);
    return true;
  } catch {
    return false;
  }
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** RL-52 REQ-CK-1: one checkout of the scan. */
export interface FoundCheckout {
  dir: string;
  repo: Repo | undefined;
  /** The depth below its root (0, 1 or 2). */
  depth: number;
  /** `.git` is a file (a git worktree). */
  worktree: boolean;
}

/**
 * RL-1: the git checkouts under the roots, in scan order (roots in config order, names sorted,
 * depth 0 to 2), each with its folder and repo (when it has one). RL-52: also its depth below the
 * root and whether it is a git worktree. Spawns no process. The chooser (`chooseCheckout`) ranks
 * this list; do not take the first match of it.
 */
export function findCheckouts(roots: readonly string[]): FoundCheckout[] {
  const found: FoundCheckout[] = [];
  const visit = (dir: string, depth: number): void => {
    const dotGit = join(dir, ".git");
    if (exists(dotGit)) {
      found.push({ dir, repo: repoForCwd(dir), depth, worktree: isFile(dotGit) });
      return;
    }
    if (depth >= SCAN_DEPTH) return;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names.sort()) {
      if (name.startsWith(".") || name === "node_modules") continue;
      const child = join(dir, name);
      if (isDir(child)) visit(child, depth + 1);
    }
  };
  for (const root of roots) visit(expandHome(root), 0);
  return found;
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

// ---------- RL-52: the ranked chooser ----------

/** RL-52 REQ-CK-2: what the ranking knows of one candidate. */
export interface CheckoutFacts {
  dir: string;
  repo: Repo;
  depth: number;
  worktree: boolean;
  /** Scan order (index in findCheckouts). */
  order: number;
  /** From the daemon.json map (REQ-CK-5). */
  mapped?: boolean;
  /** Committer time of HEAD in seconds; absent when not read or not known. */
  headTime?: number;
}

/** RL-52: not a git worktree, and the folder name in lower case is the repo name. */
export function isMainCheckout(c: { dir: string; repo: Repo | undefined; worktree: boolean }): boolean {
  return !c.worktree && c.repo !== undefined && basename(c.dir).toLowerCase() === c.repo.name;
}

/** Keys 1, 2, 3 and 5 of REQ-CK-2 (key 4, the HEAD time, only when `time`). */
function compareFacts(a: CheckoutFacts, b: CheckoutFacts, time: boolean): number {
  const mapped = Number(b.mapped === true) - Number(a.mapped === true);
  if (mapped) return mapped;
  const main = Number(isMainCheckout(b)) - Number(isMainCheckout(a));
  if (main) return main;
  if (a.depth !== b.depth) return a.depth - b.depth;
  if (time) {
    if (a.headTime !== undefined && b.headTime === undefined) return -1;
    if (a.headTime === undefined && b.headTime !== undefined) return 1;
    if (a.headTime !== undefined && b.headTime !== undefined && a.headTime !== b.headTime) return b.headTime - a.headTime;
  }
  return a.order - b.order;
}

/**
 * RL-52 REQ-CK-2: the candidates best first (a new array): the mapped folder, then a main
 * checkout, then the least depth, then the newest HEAD (one with a time before one without), then
 * scan order.
 */
export function rankCheckouts(c: readonly CheckoutFacts[]): CheckoutFacts[] {
  return [...c].sort((a, b) => compareFacts(a, b, true));
}

/**
 * RL-52 REQ-CK-3: the scan list in rank order for its cached readers (`scanAgents`,
 * `catalogPushes`): grouped by repo id (groups in order of first appearance), each group by the
 * keys 1, 2, 3 and 5 of REQ-CK-2 (no HEAD time: no process). Checkouts with no repo come last, in
 * scan order. `mapped` holds the folders of the valid map entries.
 */
export function orderCheckouts(found: readonly FoundCheckout[], mapped: ReadonlySet<string>): FoundCheckout[] {
  const groups = new Map<string, { c: FoundCheckout; f: CheckoutFacts }[]>();
  const none: FoundCheckout[] = [];
  found.forEach((c, order) => {
    if (!c.repo) {
      none.push(c);
      return;
    }
    const g = groups.get(c.repo.id) ?? [];
    g.push({ c, f: { dir: c.dir, repo: c.repo, depth: c.depth, worktree: c.worktree, order, mapped: mapped.has(c.dir) } });
    groups.set(c.repo.id, g);
  });
  const out: FoundCheckout[] = [];
  for (const g of groups.values()) out.push(...g.sort((a, b) => compareFacts(a.f, b.f, false)).map((x) => x.c));
  return [...out, ...none];
}

/** RL-52 REQ-CK-5: the valid entries of the daemon.json `checkouts` map, in file order. */
export type CheckoutMap = readonly { key: string; folder: string }[];

/** Most entries of the `checkouts` map. */
const CHECKOUT_MAP_MAX = 200;

/** RL-52 REQ-CK-5: the kept entries of the raw `checkouts` key; each dropped entry is logged. */
export function checkoutMap(raw: Record<string, unknown> | undefined, log: (line: string) => void): CheckoutMap {
  const out: { key: string; folder: string }[] = [];
  if (!raw || typeof raw !== "object") return out;
  for (const [key, value] of Object.entries(raw)) {
    const refuse = (reason: string) => log(`daemon.json checkouts: entry ${key} refused: ${reason}`);
    if (key.length < 1 || key.length > 300) refuse("the key is empty or longer than 300 characters");
    else if (/\s/.test(key)) refuse("the key has white space");
    else if (typeof value !== "string") refuse("the value is not a string");
    else if (value.length < 1 || value.length > 4096) refuse("the value is empty or longer than 4096 characters");
    else if (!isAbsolute(value) && !value.startsWith("~/")) refuse("the folder is not absolute and does not start with ~/");
    else if (out.length >= CHECKOUT_MAP_MAX) refuse(`more than ${CHECKOUT_MAP_MAX} entries`);
    else out.push({ key, folder: resolve(expandHome(value)) });
  }
  return out;
}

/** `{id, name}` of a map key or a query, in lower case (the form of src/core/aide-views.ts). */
function asRepo(x: string): Repo {
  const id = x.toLowerCase().replace(/\.git$/, "").replace(/\/+$/, "");
  return { id, name: id.slice(id.lastIndexOf("/") + 1) };
}

/** RL-52 REQ-CK-5: the first map entry that applies to `query`, in file order. */
function mapEntry(map: CheckoutMap, query: string): { key: string; folder: string } | undefined {
  return map.find((e) => repoMatches(asRepo(e.key), query) || repoMatches(asRepo(query), e.key));
}

/** RL-52 REQ-CK-5: the checkout of a map entry, or why it is refused. */
export function mappedCheckout(e: { key: string; folder: string }, query: string): FoundCheckout | { refused: string } {
  if (!isDir(e.folder)) return { refused: "the folder does not exist" };
  const dotGit = join(e.folder, ".git");
  if (!exists(dotGit)) return { refused: "the folder is not the root of a git checkout" };
  const repo = repoForCwd(e.folder);
  if (!repo) return { refused: "the checkout has no remote" };
  if (!repoMatches(repo, e.key) || !repoMatches(repo, query)) return { refused: `the checkout is of the repo ${repo.id}` };
  return { dir: e.folder, repo, depth: 0, worktree: isFile(dotGit) };
}

/** RL-52 REQ-CK-3: the checkouts of the valid map entries (each matched against its own key). */
export function mappedCheckouts(map: CheckoutMap): FoundCheckout[] {
  const out: FoundCheckout[] = [];
  for (const e of map) {
    const c = mappedCheckout(e, e.key);
    if (!("refused" in c) && !out.some((x) => x.dir === c.dir)) out.push(c);
  }
  return out;
}

/** RL-52 REQ-CK-2: the chosen checkout of a repo, and why. */
export interface CheckoutChoice {
  dir: string;
  repo: Repo;
  /** map: from daemon.json; main: a main checkout won; ranked: a non-main checkout won on depth or time; only: one candidate; dep: DaemonDeps.findCheckout (tests). */
  why: "map" | "main" | "ranked" | "only" | "dep";
  candidates: number;
  /** HEAD of the folder (headCommit, no git process); absent when not known. */
  head?: string;
}

/**
 * RL-52 REQ-CK-2: the checkout of `query` on this machine. A valid map entry wins; else a new scan
 * of the roots, ranked. Reads HEAD times (`git log -1 --format=%ct HEAD`) only for candidates that
 * tie on the main flag and the depth. Logs one line for each choice. RL-55 REQ-FU-6: each line has a
 * key (`choice:<query>`, `map:<entry key>`), so the caller can log a repeated line once.
 */
export async function chooseCheckout(
  query: string,
  o: { roots: readonly string[]; map: CheckoutMap; git: GitRun; log(line: string, key?: string): void },
): Promise<CheckoutChoice | undefined> {
  const say = (c: CheckoutChoice, next?: string) =>
    o.log(`checkout of ${query}: ${c.dir} at ${c.head ? c.head.slice(0, 12) : "?"} (${c.why}, 1 of ${c.candidates}${next !== undefined ? `; next: ${next}` : ""})`, `choice:${query}`);
  const entry = mapEntry(o.map, query);
  if (entry) {
    const m = mappedCheckout(entry, query);
    if ("refused" in m) o.log(`daemon.json checkouts: ${entry.key} -> ${entry.folder} refused: ${m.refused}; the scan chooses`, `map:${entry.key}`);
    else {
      const head = headCommit(m.dir);
      const c: CheckoutChoice = { dir: m.dir, repo: m.repo as Repo, why: "map", candidates: 1, ...(head ? { head } : {}) };
      say(c);
      return c;
    }
  }
  const byDir = new Map<string, CheckoutFacts>();
  findCheckouts(o.roots).forEach((c, order) => {
    if (c.repo === undefined || !repoMatches(c.repo, query)) return;
    const had = byDir.get(c.dir);
    if (had && (had.depth < c.depth || (had.depth === c.depth && had.order < order))) return;
    byDir.set(c.dir, { dir: c.dir, repo: c.repo, depth: c.depth, worktree: c.worktree, order });
  });
  const cands = [...byDir.values()];
  if (cands.length === 0) return undefined;
  const finish = (f: CheckoutFacts, why: CheckoutChoice["why"], next?: string): CheckoutChoice => {
    const head = headCommit(f.dir);
    const c: CheckoutChoice = { dir: f.dir, repo: f.repo, why, candidates: cands.length, ...(head ? { head } : {}) };
    say(c, next);
    return c;
  };
  if (cands.length === 1) return finish(cands[0] as CheckoutFacts, "only");
  const first = [...cands].sort((a, b) => compareFacts(a, b, false));
  const best = first[0] as CheckoutFacts;
  const tied = first.filter((c) => isMainCheckout(c) === isMainCheckout(best) && c.depth === best.depth);
  if (tied.length > 1) {
    for (const c of tied) {
      try {
        const r = await o.git(c.dir, ["log", "-1", "--format=%ct", "HEAD"]);
        const t = r.stdout.trim();
        if (r.code === 0 && /^\d+$/.test(t)) c.headTime = Number(t);
      } catch {
        // an error is as a non-zero exit: no time
      }
    }
  }
  const ranked = rankCheckouts(cands);
  const win = ranked[0] as CheckoutFacts;
  return finish(win, isMainCheckout(win) ? "main" : "ranked", ranked[1]?.dir);
}

