// RL-67 REQ-DP-14: what holds a paste back, on the captured panes of RL-57 (parsePrompt itself: src/cli/restart.test.ts).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pasteBlock, pastedText } from "./prompt-screen.ts";

const screen = (name: string) => readFileSync(join(import.meta.dirname, "..", "cli", "fixtures", "rl57", `${name}.txt`), "utf8");

describe("RL-67 pastedText", () => {
  it("unwraps a prompt that is one pasted block (as Claude Code 2.1.357 reports it) and leaves any other prompt", () => {
    expect(pastedText('\n\n<pasted_content id="7a09">\nMESH: a task\none\n\n- two;\n</pasted_content id="7a09">\n')).toBe("MESH: a task\none\n\n- two;");
    expect(pastedText('<pasted_content id="1">\na\n</pasted_content>')).toBe("a");
    for (const other of ["plain", 'look at <pasted_content id="1">\na\n</pasted_content id="1">', '<pasted_content id="1">\na\n</pasted_content id="2">']) expect(pastedText(other)).toBe(other);
  });
});

describe("RL-67 pasteBlock", () => {
  it("a draft, vim NORMAL, a question and copy mode block; an empty box, a suggestion, a running turn and an unknown screen do not", () => {
    const at = (name: string) => pasteBlock({ screen: screen(name), copyMode: false });
    expect(at("draft")).toBe("unsent draft");
    expect(at("draft-multiline")).toBe("unsent draft");
    expect(at("vim-normal")).toBe("vim NORMAL mode");
    expect(at("dialog")).toBe("Claude asks a question");
    expect(at("resume-question")).toBe("Claude asks a question");
    for (const free of ["idle-empty", "suggestion-dim", "working"]) expect(at(free), free).toBeUndefined();
    expect(pasteBlock({ screen: "$ ", copyMode: false })).toBeUndefined();
    expect(pasteBlock({ screen: screen("idle-empty"), copyMode: true })).toBe("scrolled back (copy mode)");
  });
});
