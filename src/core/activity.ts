// RL-49: the live activity of a headless run, one redacted and bounded entry per stream event that
// shows what the run does (docs/specs/RL-49.md, The mapping). Pure.

import { redactCommand, redactSecrets } from "./redact.ts";

export type ActivityKind = "status" | "text" | "tool" | "error" | "result";

export interface ActivityEntry {
  seq: number;
  at: number;
  kind: ActivityKind;
  tool?: string;
  text: string;
}

export const ACTIVITY_TEXT_MAX = 600;
export const ACTIVITY_TOOL_MAX = 100;
const SUMMARY_MAX = 300;
const ERROR_MAX = 120;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/** At most `n` characters: the first n-1 and `…` when it is longer. */
export function cutText(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

/** A tool call's input as one line a person can read; never a Grep pattern. Redacted, not cut. */
function toolSummary(name: string, input: Obj, secrets: readonly string[]): string {
  const r = (v: unknown) => (typeof v === "string" ? redactSecrets(v, secrets).text : "");
  switch (name) {
    case "Bash":
      return typeof input.command === "string" ? redactCommand(input.command, secrets).text : "";
    case "Read":
    case "Edit":
    case "Write":
    case "NotebookEdit":
      return r(input.file_path ?? input.notebook_path);
    case "Grep":
      return [str(input.path), str(input.glob) !== undefined ? `glob ${String(input.glob)}` : undefined].filter((x) => x !== undefined).map(r).join(" ");
    case "Glob":
      return [str(input.pattern), str(input.path) !== undefined ? `in ${String(input.path)}` : undefined].filter((x) => x !== undefined).map(r).join(" ");
    case "Task":
    case "Agent":
      return r(input.description);
    default:
      return r(Object.keys(input).join(", "));
  }
}

/** The text of a tool result's content (a string, or text blocks). */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(isObj)
    .map((b) => (typeof b.text === "string" ? b.text : ""))
    .join("\n");
}

/**
 * The activity entries of complete `stream.jsonl` lines, in order, `seq` from `firstSeq`, `at` = `now`.
 * Each value is redacted (the Bash command with `redactCommand`, the rest with `redactSecrets`, both
 * with `secrets` as literals) before it is cut. Thinking, tool results without error and lines that
 * are not JSON objects give nothing.
 */
export function activityFromStream(lines: readonly string[], o: { secrets: readonly string[]; firstSeq: number; now: number }): ActivityEntry[] {
  const out: ActivityEntry[] = [];
  const tools = new Map<string, string>();
  const add = (kind: ActivityKind, text: string, tool?: string) => {
    out.push({ seq: o.firstSeq + out.length, at: o.now, kind, ...(tool !== undefined ? { tool: cutText(tool, ACTIVITY_TOOL_MAX) } : {}), text });
  };
  for (const line of lines) {
    let e: unknown;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObj(e)) continue;
    if (e.type === "system" && e.subtype === "init") {
      add("status", cutText(`started · model ${redactSecrets(String(e.model ?? "?"), o.secrets).text}`, ACTIVITY_TEXT_MAX));
      continue;
    }
    if (e.type === "result") {
      const cost = typeof e.total_cost_usd === "number" ? ` · $${e.total_cost_usd}` : "";
      const turns = typeof e.num_turns === "number" ? e.num_turns : 0;
      add("result", cutText(`ended: ${redactSecrets(String(e.subtype ?? "?"), o.secrets).text} · ${turns} turns${cost}`, ACTIVITY_TEXT_MAX));
      continue;
    }
    const content = isObj(e.message) ? e.message.content : undefined;
    if (!Array.isArray(content)) continue;
    for (const b of content.filter(isObj)) {
      if (e.type === "assistant" && b.type === "text" && typeof b.text === "string") {
        add("text", cutText(redactSecrets(b.text, o.secrets).text, ACTIVITY_TEXT_MAX));
      } else if (e.type === "assistant" && b.type === "tool_use" && typeof b.name === "string") {
        if (typeof b.id === "string") tools.set(b.id, b.name);
        add("tool", cutText(toolSummary(b.name, isObj(b.input) ? b.input : {}, o.secrets), SUMMARY_MAX), redactSecrets(b.name, o.secrets).text);
      } else if (e.type === "user" && b.type === "tool_result" && b.is_error === true) {
        const first = resultText(b.content).split("\n")[0] ?? "";
        const tool = typeof b.tool_use_id === "string" ? tools.get(b.tool_use_id) : undefined;
        add("error", cutText(`tool error: ${redactSecrets(first, o.secrets).text}`, ERROR_MAX), tool);
      }
    }
  }
  return out;
}

/** One line of a watch view or `mesh watch`: `HH:MM:SS  kind  tool  text` (UTC), newlines as spaces. */
export function activityLine(e: Pick<ActivityEntry, "at" | "kind" | "tool" | "text">): string {
  const time = new Date(e.at).toISOString().slice(11, 19);
  const text = e.text.replace(/\s*\n\s*/g, " ");
  return `${time}  ${e.kind.padEnd(6)}  ${e.tool ? `${e.tool}  ` : ""}${text}`;
}
