import { describe, expect, it } from "vitest";
import { parseSentAt, toHookEvent } from "./hooks.ts";

const NOW = 1_762_600_000_000;

describe("X-Mesh-At", () => {
  it("reads GNU date nanoseconds as a 1 ms window", () => {
    expect(parseSentAt(`${NOW - 50}123456`, NOW)).toEqual([NOW - 50, NOW - 49]);
  });

  it("reads BSD (`…N`) and busybox (`…%N`) output as a 1 s window", () => {
    const s = Math.floor(NOW / 1000) - 1;
    expect(parseSentAt(`${s}N`, NOW)).toEqual([s * 1000, s * 1000 + 1000]);
    expect(parseSentAt(`${s}%N`, NOW)).toEqual([s * 1000, s * 1000 + 1000]);
    expect(parseSentAt(`${s}`, NOW)).toEqual([s * 1000, s * 1000 + 1000]);
  });

  it("ignores garbage and implausible times", () => {
    expect(parseSentAt(undefined, NOW)).toBeUndefined();
    expect(parseSentAt("", NOW)).toBeUndefined();
    expect(parseSentAt("$(date +%s%N)", NOW)).toBeUndefined();
    expect(parseSentAt(`${NOW + 60_000}000000`, NOW)).toBeUndefined();
    expect(parseSentAt(`${NOW - 3_600_000}000000`, NOW)).toBeUndefined();
  });

  it("hook events carry the version and the window", () => {
    const input = { session_id: "c1", cwd: "/w", hook_event_name: "UserPromptSubmit" };
    expect(toHookEvent("UserPromptSubmit", input, {}, NOW)).toMatchObject({ hooksVersion: 1 });
    expect(toHookEvent("UserPromptSubmit", input, {}, NOW).sentWindow).toBeUndefined();
    expect(toHookEvent("UserPromptSubmit", input, { hooks: "2", sentAt: `${NOW - 5}000000` }, NOW)).toMatchObject({ hooksVersion: 2, sentWindow: [NOW - 5, NOW - 4] });
  });
});

describe("RL-30 skill hooks", () => {
  it("has nine hook kinds at version 3, with slugs for the two skill hooks", async () => {
    const { HOOK_KINDS, HOOKS_VERSION, HOOK_SLUGS, hookKindFromSlug } = await import("./hooks.ts");
    expect(HOOK_KINDS).toEqual(["SessionStart", "UserPromptSubmit", "Notification", "Stop", "SessionEnd", "SubagentStart", "SubagentStop", "PostToolUse", "UserPromptExpansion"]);
    expect(HOOKS_VERSION).toBe(3);
    expect(HOOK_SLUGS.PostToolUse).toBe("post-tool-use");
    expect(HOOK_SLUGS.UserPromptExpansion).toBe("prompt-expansion");
    expect(hookKindFromSlug("prompt-expansion")).toBe("UserPromptExpansion");
  });

  it("keeps the skill name and ids, never the arguments, the response or the prompt", () => {
    const post = { session_id: "c1", cwd: "/w", hook_event_name: "PostToolUse", tool_name: "Skill", tool_use_id: "toolu_1", tool_input: { skill: "mesh", args: "secret" }, tool_response: "secret" };
    const ev = toHookEvent("PostToolUse", post, {}, NOW);
    expect(ev).toMatchObject({ toolName: "Skill", toolUseId: "toolu_1", skill: "mesh" });
    expect(JSON.stringify(ev)).not.toContain("secret");
    const exp = { session_id: "c1", cwd: "/w", hook_event_name: "UserPromptExpansion", expansion_type: "slash_command", command_name: "/tldr", command_args: "secret", prompt: "/tldr secret", prompt_id: "p1" };
    const ev2 = toHookEvent("UserPromptExpansion", exp, {}, NOW);
    expect(ev2).toMatchObject({ commandName: "/tldr", expansionType: "slash_command", promptId: "p1" });
    expect(JSON.stringify(ev2)).not.toContain("secret");
  });

  it("drops a skill name that is not valid", () => {
    const post = { session_id: "c1", cwd: "/w", hook_event_name: "PostToolUse", tool_name: "Skill", tool_input: { skill: "../../x y" } };
    expect(toHookEvent("PostToolUse", post, {}, NOW).skill).toBeUndefined();
  });
});
