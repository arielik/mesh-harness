// The context a Claude Code session uses now, from the end of its transcript (the TUI CTX column).

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0;
}

/**
 * The input tokens of the last main-chain assistant message in `tail` (the end of a transcript
 * file): input + cache read + cache write. That is the context the session sent on its last call.
 * Undefined when the text has no such message (a subagent's message does not count). A first line
 * cut by the read is skipped: it does not parse.
 */
export function contextTokens(tail: string): number | undefined {
  const lines = tail.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] as string;
    if (!line.includes('"assistant"') || !line.includes('"usage"')) continue;
    let ev: unknown;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof ev !== "object" || ev === null) continue;
    const e = ev as { type?: unknown; isSidechain?: unknown; message?: { usage?: Record<string, unknown> } };
    if (e.type !== "assistant" || e.isSidechain === true) continue;
    const u = e.message?.usage;
    if (typeof u !== "object" || u === null) continue;
    const total = num(u.input_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens);
    if (total > 0) return total;
  }
  return undefined;
}
