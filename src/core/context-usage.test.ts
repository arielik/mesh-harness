import { describe, expect, it } from "vitest";
import { contextTokens } from "./context-usage.ts";

const a = (u: Record<string, number>, o: Record<string, unknown> = {}) => JSON.stringify({ type: "assistant", message: { usage: u }, ...o });

describe("contextTokens", () => {
  it("sums input, cache read and cache write of the last main-chain assistant message", () => {
    const text = [a({ input_tokens: 1, cache_read_input_tokens: 10 }), a({ input_tokens: 2, cache_read_input_tokens: 107_971, cache_creation_input_tokens: 638, output_tokens: 1419 }), JSON.stringify({ type: "user", message: { content: "x" } })].join("\n");
    expect(contextTokens(text)).toBe(108_611);
  });

  it("skips subagent messages, a cut first line and lines that do not parse", () => {
    const text = `t":"assistant","usage":{}}\n${a({ input_tokens: 5 })}\n${a({ input_tokens: 99 }, { isSidechain: true })}\n{"assistant" "usage" broken\n`;
    expect(contextTokens(text)).toBe(5);
  });

  it("is undefined without an assistant message", () => {
    expect(contextTokens("")).toBeUndefined();
    expect(contextTokens(JSON.stringify({ type: "user" }))).toBeUndefined();
  });
});
