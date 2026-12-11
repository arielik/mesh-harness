import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isToolShell, toolShells } from "./shells.ts";

const SNAP = ["/bin/bash", "-c", "source /home/u/.claude/shell-snapshots/snapshot-bash-1-x.sh 2>/dev/null || true && eval 'make' < /dev/null && pwd -P >| /tmp/claude-ab12-cwd"];

describe("isToolShell", () => {
  it("recognises Claude Code's Bash tool command", () => {
    expect(isToolShell(SNAP)).toBe(true);
    expect(isToolShell(["bash", "-c", "eval 'sleep 5' && pwd -P >| /tmp/claude-1015/claude-9f3e-cwd"])).toBe(true);
  });
  it("ignores MCP servers, hooks and other children", () => {
    expect(isToolShell(["node", "/home/u/.local/bin/mesh", "mcp"])).toBe(false);
    expect(isToolShell(["/bin/sh", "-c", "curl -s localhost:1/hook"])).toBe(false);
    expect(isToolShell(["/bin/bash", "/home/u/.claude/shell-snapshots/snapshot-bash-1-x.sh"])).toBe(false);
    expect(isToolShell([])).toBe(false);
  });
});

describe("toolShells", () => {
  let root = "";
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function proc(procs: { pid: number; ppid: number; argv: string[] }[], withChildren: boolean): string {
    root = mkdtempSync(join(tmpdir(), "mesh-proc-"));
    for (const p of procs) {
      const dir = join(root, String(p.pid));
      mkdirSync(join(dir, "task", String(p.pid)), { recursive: true });
      writeFileSync(join(dir, "cmdline"), p.argv.join("\0") + "\0");
      writeFileSync(join(dir, "stat"), `${p.pid} (x (y)) S ${p.ppid} 1 1`);
      if (withChildren) {
        const kids = procs.filter((c) => c.ppid === p.pid).map((c) => c.pid);
        writeFileSync(join(dir, "task", String(p.pid), "children"), kids.map((k) => `${k} `).join(""));
      }
    }
    return root;
  }

  const tree = [
    { pid: 10, ppid: 1, argv: ["claude"] },
    { pid: 11, ppid: 10, argv: ["node", "mesh", "mcp"] },
    { pid: 12, ppid: 10, argv: SNAP },
    { pid: 13, ppid: 10, argv: SNAP },
    { pid: 14, ppid: 12, argv: SNAP }, // a grandchild is not counted again
    { pid: 20, ppid: 1, argv: ["claude"] },
  ];

  it.each([true, false])("counts each Claude's Bash tool commands (children file: %s)", (withChildren) => {
    const r = toolShells([10, 20, 99], proc(tree, withChildren));
    expect([...r.entries()].sort()).toEqual([
      [10, 2],
      [20, 0],
    ]);
  });

  it("knows nothing without /proc", () => {
    expect(toolShells([10], "/nonexistent-proc").size).toBe(0);
  });
});
