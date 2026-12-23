// RL-67 REQ-DP-2, REQ-DP-3: which checkout a repo name means, and the direct form `@a,b text` of the `t` prompt.
// Pure: the daemon lists the checkouts, the TUI resolves while the person types.

import type { DispatchRepo } from "../protocol/index.ts";
import { repoMatches } from "./repo-id.ts";

export type RepoMatch = { kind: "one"; repo: DispatchRepo } | { kind: "many"; repos: DispatchRepo[] } | { kind: "none" };

const isMain = (r: DispatchRepo): boolean => !r.worktree && r.repo !== undefined && r.name.toLowerCase() === r.repo.name;

/** RL-52 keys: a main checkout, then the least depth, then the newest HEAD. */
function compare(a: DispatchRepo, b: DispatchRepo): number {
  return Number(isMain(b)) - Number(isMain(a)) || Number(a.worktree) - Number(b.worktree) || a.depth - b.depth || (b.headTime ?? -1) - (a.headTime ?? -1);
}

function pick(found: DispatchRepo[]): RepoMatch {
  if (found.length === 0) return { kind: "none" };
  const sorted = [...found].sort(compare);
  const best = sorted[0] as DispatchRepo;
  // The HEAD time does not decide between two main checkouts: they are two places where the person works.
  const tied = sorted.filter((r) => (isMain(best) ? isMain(r) && r.depth === best.depth : compare(r, best) === 0));
  return tied.length > 1 ? { kind: "many", repos: tied } : { kind: "one", repo: best };
}

/** REQ-DP-2: the exact folder name first, then the repo name with the RL-52 ranking. */
export function resolveRepo(repos: readonly DispatchRepo[], name: string): RepoMatch {
  if (name === "") return { kind: "none" };
  const low = name.toLowerCase();
  const exact = repos.filter((r) => r.name === name);
  if (exact.length) return pick(exact);
  const folder = repos.filter((r) => r.name.toLowerCase() === low);
  if (folder.length) return pick(folder);
  return pick(repos.filter((r) => r.repo !== undefined && repoMatches(r.repo, low)));
}

/** REQ-DP-3: `@a,b text`; `text` undefined while the names are still typed. */
export interface DirectForm {
  names: string[];
  text: string | undefined;
}

export function parseDirect(value: string): DirectForm | undefined {
  const m = /^@(\S*)(?:\s([\s\S]*))?$/.exec(value);
  if (!m) return undefined;
  return { names: (m[1] as string).split(",").map((n) => n.replace(/^@/, "")), text: m[2] };
}

/** The folder names that start with `prefix`: main checkouts first, then by name, each once. */
export function repoNames(repos: readonly DispatchRepo[], prefix: string): string[] {
  const low = prefix.toLowerCase();
  const hit = repos.filter((r) => r.name.toLowerCase().startsWith(low));
  return [...new Set(hit.sort((a, b) => Number(a.worktree) - Number(b.worktree) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map((r) => r.name))];
}

/** REQ-DP-3: Tab: the last name completed as far as the repos agree (a whole name when one is left, or a main one). */
export function completeDirect(value: string, repos: readonly DispatchRepo[]): string {
  const form = parseDirect(value);
  if (!form || form.text !== undefined) return value;
  const last = form.names.at(-1) as string;
  const names = repoNames(repos, last);
  if (last === "" || names.length === 0) return value;
  let common = names[0] as string;
  for (const n of names) while (!n.toLowerCase().startsWith(common.toLowerCase())) common = common.slice(0, -1);
  return value.slice(0, value.length - last.length) + (common.length >= last.length ? common : last);
}
