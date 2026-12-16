// RL-44 REQ-AD-3 and "Who builds what": the LC-2 stub of `mesh aide pack`.

import { describe, expect, it } from "vitest";
import { packCommand } from "./aide-pack-commands.ts";

describe("RL-44 packCommand stub (LC-2)", () => {
  it.each([[[]], [["add", "/tmp/x"]], [["ls"]], [["rm", "docs"]]])("mesh aide pack %j prints the later-release text on stderr, exit 2", async (args) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await packCommand(args, { io: { out: (t) => out.push(t), err: (t) => err.push(t) } });
    expect([code, out, err]).toEqual([2, [], ["mesh aide pack comes with a later release"]]);
  });
});
