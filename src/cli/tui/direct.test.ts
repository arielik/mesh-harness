// RL-67 REQ-DP-2, REQ-DP-3: the direct form of the `t` prompt, as pure functions (its keys through the TUI: tui.test.ts).

import { describe, expect, it } from "vitest";
import { completeDirect, parseDirect, resolveRepo } from "../../core/index.ts";
import { dispatchLine, dispatchName, dispatchText, type DispatchRepo, type Session } from "../../protocol/index.ts";
import { directKey, directPreview, directTargets, newDirectState, type DirectState } from "./direct.ts";

const repo = (dir: string, o: Partial<DispatchRepo> & { r?: string } = {}): DispatchRepo => {
  const name = dir.slice(dir.lastIndexOf("/") + 1);
  const { r = name, ...more } = o;
  return { name, dir, repo: { id: `git.example/team/${r}`, name: r }, branch: "main", worktree: false, depth: 1, ...more };
};
const REPOS = [repo("/h/src/payments-api"), repo("/h/src/payments-web"), repo("/h/src/web"), repo("/h/src/web-fix", { r: "web", worktree: true, branch: "fix/a" })];
const state = (repos = REPOS): DirectState => ({ ...newDirectState(), repos: { roots: ["/h/src"], repos } });
const sess = (sid: string, cwd: string, o: Partial<Session> = {}): Session => ({ sid, claudeSessionIds: [], cwd, kind: "interactive", name: sid, state: "idle", quiet: false, startedAt: 1, lastEventAt: 1, turns: 0, humanPrompts: 0, seenByReconciler: true, repo: { id: "git.example/team/web", name: "web" }, ...o });
const UP = "\x1b[A";
const DOWN = "\x1b[B";

describe("RL-67 REQ-DP-2 a repo name", () => {
  it("the exact folder first, then the repo's main checkout before its worktrees", () => {
    expect(resolveRepo(REPOS, "web-fix")).toMatchObject({ kind: "one", repo: { dir: "/h/src/web-fix" } });
    expect(resolveRepo(REPOS, "WEB")).toMatchObject({ kind: "one", repo: { dir: "/h/src/web" } });
    expect(resolveRepo([repo("/h/src/copy", { r: "api", headTime: 1 }), repo("/h/src/newer", { r: "api", headTime: 2 })], "api")).toMatchObject({ kind: "one", repo: { dir: "/h/src/newer" } });
    expect(resolveRepo(REPOS, "nope")).toEqual({ kind: "none" });
  });

  it("two main checkouts at the same depth: a choice", () => {
    const two = [repo("/h/a/web", { depth: 2 }), repo("/h/b/web", { depth: 2 })];
    expect(resolveRepo(two, "web")).toMatchObject({ kind: "many" });
    const st = state(two);
    expect(directPreview("@web x", st, [], "/h")).toBe("2 folders named web: ~/a/web, ~/b/web · ↑↓ chooses");
    expect(directTargets("@web x", st, [])).toEqual({ error: expect.stringContaining("more than one folder") });
    directKey("@web x", DOWN, st, []);
    directKey("@web x", DOWN, st, []);
    expect(directTargets("@web x", st, [])).toEqual({ targets: [{ dir: "/h/b/web" }], text: "x" });
  });
});

describe("RL-67 REQ-DP-3 the direct form", () => {
  it("parses names and a text with line breaks", () => {
    expect(parseDirect("what is up")).toBeUndefined();
    expect(parseDirect("@web")).toEqual({ names: ["web"], text: undefined });
    expect(parseDirect("@web,@infra do it\n\nnow")).toEqual({ names: ["web", "infra"], text: "do it\n\nnow" });
  });

  it("Tab completes a name as far as the repos agree", () => {
    expect(completeDirect("@pay", REPOS)).toBe("@payments-");
    expect(completeDirect("@web,payments-a", REPOS)).toBe("@web,payments-api");
    expect(completeDirect("@zzz", REPOS)).toBe("@zzz");
    expect(completeDirect("@web do", REPOS)).toBe("@web do");
  });

  it("the preview says what Enter does; ↑ ↓ choose a live session", () => {
    const live = [sess("css", "/h/src/web"), sess("fixer", "/h/src/web-fix", { state: "working" }), sess("gone", "/h/src/web", { state: "ended" })];
    const st = state();
    expect(directPreview("@", st, live, "/h")).toContain("payments-api · payments-web · web");
    expect(directPreview("@pay", st, live, "/h")).toBe("Tab completes: payments-api · payments-web");
    expect(directPreview("@payments-a", st, live, "/h")).toBe("Tab completes: payments-api");
    expect(directPreview("@nope x", st, live, "/h")).toBe('no repo named "nope" under ~/src');
    expect(directPreview("@payments-api add it", st, live, "/h")).toBe("new session in ~/src/payments-api (main)");
    expect(directPreview("@web add it", st, live, "/h")).toBe("new session in ~/src/web (main) · 1 live session here · ↑↓ chooses");
    expect(directKey("@web add it", DOWN, st, live)).toBe("@web add it");
    expect(directPreview("@web add it", st, live, "/h")).toBe('to session "css" (idle) in ~/src/web · ↑↓ chooses');
    expect(directTargets("@web add it", st, live)).toEqual({ targets: [{ sid: "css" }], text: "add it" });
    directKey("@web add it", UP, st, live);
    expect(directTargets("@web add it", st, live)).toEqual({ targets: [{ dir: "/h/src/web" }], text: "add it" });
  });

  it("several names: Tab goes to the next one, ↑ ↓ act on it", () => {
    const live = [sess("css", "/h/src/web")];
    const st = state();
    const v = "@payments-api,web move CI";
    expect(directPreview(v, st, live)).toBe("[payments-api: new session] · web: new session (1 live) · Tab next · ↑↓ chooses");
    directKey(v, "\t", st, live);
    directKey(v, DOWN, st, live);
    expect(directPreview(v, st, live)).toContain('[web: session "css" (idle)]');
    expect(directTargets(v, st, live)).toEqual({ targets: [{ dir: "/h/src/payments-api" }, { sid: "css" }], text: "move CI" });
  });

  it("what cannot be sent says why", () => {
    expect(directTargets("@web", state(), [])).toEqual({ error: "type the text after the repo name" });
    expect(directTargets("@ x", state(), [])).toEqual({ error: "name a repo after the @" });
    expect(directTargets("@web x", newDirectState(), [])).toEqual({ error: expect.stringContaining("still reading") });
    expect(directTargets("@web x", { ...newDirectState(), repos: { roots: [], repos: [] } }, [])).toEqual({ error: expect.stringContaining("mesh setup --aide-roots") });
  });
});

describe("RL-67 the texts", () => {
  it("REQ-DP-12 the first line, and a slash command for a new session only", () => {
    const at = Date.parse("2026-12-23T08:05:00Z");
    expect(dispatchText(" a\nb ", at, true)).toBe("MESH: a task from your person, sent from mesh at 08:05 UTC.\na\nb");
    expect(dispatchText("/ship it", at, true)).toBe("/ship it");
    expect(dispatchText("/ship it", at, false)).toContain("MESH: ");
    expect(dispatchText("/ship it\nnow", at, true)).toContain("MESH: ");
  });

  it("REQ-DP-11 a session name from any folder name", () => {
    expect(dispatchName("payments-api")).toBe("payments-api");
    expect(dispatchName("-rf $(x)")).toBe("rf --x-");
    expect(dispatchName("(")).toBe("session");
    expect(dispatchName("a".repeat(60))).toHaveLength(40);
  });

  it("REQ-DP-16 the line: failed first, then the counts, then what waits", () => {
    const t = (name: string, st: "working" | "failed" | "queued" | "done", reason?: string) => ({ name, state: st, reason });
    expect(dispatchLine({ id: 12, at: 0, targets: [t("api", "working"), t("web", "working"), t("infra", "queued", "trust question")] })).toBe("d12: 2 of 3 working · infra: trust question");
    expect(dispatchLine({ id: 3, at: 0, targets: [t("api", "working"), t("web", "failed", "no space"), t("x", "done")] })).toBe("d3: web failed: no space · 1 of 3 working · 1 of 3 done");
    expect(dispatchLine({ id: 4, at: 0, targets: [t("api", "queued", "unsent draft")] })).toBe("d4: api: unsent draft");
  });
});
