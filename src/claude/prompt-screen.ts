// RL-57 §4.3.2, RL-67 REQ-DP-14: what a captured Claude pane shows at its prompt. Pure. `mesh restart` and the
// daemon's paste (src/daemon/daemon.ts) both read it before they type.

/**
 * §4.3.2: what the last input box of a captured Claude pane holds. `empty`: the `❯` line between
 * the two `────` rules has no text; `draft`: it has text (`text` is for tests only, never shown or
 * logged); `dialog`: a Claude question or menu (`enter to confirm`, `❯ 1.`); `resume-question`:
 * the resume-from-summary menu; `busy`: a turn runs (its spinner line, `✶ Thinking… (… esc to
 * interrupt)`, just above the box, review r2 N2 and r3 N2); `vim-normal`: Claude's vim editor mode is in
 * NORMAL (`-- NORMAL --` under the box), where `/exit` would be read as vim keys (review r3 N1); `unknown`: no input box found (the restart refuses, never types).
 */
export type PromptState =
  | { kind: "empty" }
  | { kind: "busy" }
  | { kind: "draft"; text: string }
  | { kind: "dialog" }
  | { kind: "resume-question" }
  | { kind: "vim-normal" }
  | { kind: "unknown" };

/** §4.3.2: read a pane capture (`capturePane` text). Pure; tested on fixtures in src/cli/fixtures/rl57/. */
export function parsePrompt(screen: string): PromptState {
  // A capture may carry colour codes (`capture-pane -e`): the layout is read without them; they are
  // kept only to tell Claude's dim suggested prompt from text the person typed.
  const raw = screen.split("\n");
  const lines = raw.map((l) => stripSgr(l).replace(/\s+$/, ""));
  const isRule = (l: string) => /^\s*─{4,}/.test(l);
  const isPrompt = (l: string) => /^\s*❯/.test(l);
  // The last input box: two rule lines with a `❯` line between them.
  let box: { top: number; bottom: number; prompt: number } | undefined;
  let bottom = -1;
  for (let i = lines.length - 1; i >= 0 && !box; i--) {
    if (!isRule(lines[i] ?? "")) continue;
    if (bottom < 0) {
      bottom = i;
      continue;
    }
    const prompt = lines.slice(i + 1, bottom).findIndex(isPrompt);
    if (prompt >= 0) box = { top: i, bottom, prompt: i + 1 + prompt };
    else bottom = i;
  }
  // A question or menu drawn under the last box (or with no box at all) is what the pane asks now.
  const below = (box ? lines.slice(box.bottom + 1) : lines).join("\n");
  const resume = (t: string) => /Resume from summary/i.test(t) && /Resume full session/i.test(t);
  const menu = (t: string) => /^\s*❯\s*\d+\./m.test(t) || /enter to confirm|esc to cancel|Do you want to proceed\?/i.test(t);
  if (resume(below)) return { kind: "resume-question" };
  if (menu(below)) return { kind: "dialog" };
  if (!box) return { kind: "unknown" };
  // A running turn: Claude draws its spinner line (`✶ Thinking… (12s · esc to interrupt)`) just above
  // the box, the box itself empty. Look at the last few lines above it (a todo list can sit between
  // them); only a line of the spinner's shape counts, not an answer that quotes the words (review r3 N2).
  if (
    lines
      .slice(Math.max(0, box.top - SPINNER_LOOKBACK), box.top)
      .some((l) => SPINNER_LINE.test(l))
  )
    return { kind: "busy" };
  // Vim editor mode in NORMAL: the box reads empty but typed keys are vim commands (review r3 N1).
  if (/^\s*-- NORMAL --/m.test(below)) return { kind: "vim-normal" };
  const inside = lines.slice(box.prompt, box.bottom);
  // Claude draws a suggested next prompt dim (SGR 2) in an empty box; only undimmed text is a draft.
  if (raw.slice(box.prompt, box.bottom).every((l, i) => !undimmedText(i === 0 ? l.replace(/^.*?❯/, "") : l))) return { kind: "empty" };
  const text = inside
    .map((l, i) => (i === 0 ? l.replace(/^\s*❯/, "") : l).trim())
    .filter((l) => l !== "")
    .join("\n");
  // A menu drawn inside rules (Claude's permission and question dialogs draw a rule above them).
  if (resume(inside.join("\n"))) return { kind: "resume-question" };
  if (/^\d+\.\s/.test(text) || menu(inside.join("\n"))) return { kind: "dialog" };
  return text === "" ? { kind: "empty" } : { kind: "draft", text };
}

/** SGR escape sequences (`ESC [ … m`). */
// eslint-disable-next-line no-control-regex -- matching ESC is the point
const SGR = /\x1b\[([0-9;]*)m/g;

/** A line without its SGR codes. */
function stripSgr(l: string): string {
  return l.replace(SGR, "");
}

/** Whether a line (with SGR codes) has visible text that is not dim. */
function undimmedText(l: string): boolean {
  let dim = false;
  let at = 0;
  for (const m of l.matchAll(SGR)) {
    if (!dim && l.slice(at, m.index).trim() !== "") return true;
    for (const p of (m[1] === "" ? "0" : m[1] ?? "0").split(";")) {
      if (p === "2") dim = true;
      else if (p === "0" || p === "22" || p === "") dim = false;
    }
    at = (m.index ?? 0) + m[0].length;
  }
  return !dim && l.slice(at).trim() !== "";
}

/** How many lines above the input box `parsePrompt` looks for a running turn's spinner. */
const SPINNER_LOOKBACK = 12;
/**
 * A spinner line: one glyph that is not a letter, digit, answer or tool mark (`⏺`, `⎿`, `>`, `❯`,
 * `│`), a space, the status text, and a closing `(… esc to interrupt …)` at the end of the line.
 */
const SPINNER_LINE = /^\s*[^\sA-Za-z0-9⏺⎿>❯│]\s+\S.*\([^()]*esc to interrupt[^()]*\)$/i;

/**
 * RL-67 REQ-DP-13: the text of a prompt as it was pasted. Claude Code (seen in 2.1.357) puts a paste of several lines
 * between `<pasted_content id="7a09">` and `</pasted_content id="7a09">` before its hooks see it. Only a prompt that is
 * one such block is unwrapped; a paste inside typed text stays as it is.
 */
export function pastedText(prompt: string): string {
  return /^\s*<pasted_content id="([^"\n]*)">\n([\s\S]*?)\n?<\/pasted_content(?: id="\1")?>\s*$/.exec(prompt)?.[2] ?? prompt;
}

/** RL-67 REQ-DP-14: why nothing may be typed into this pane now, or undefined. `unknown` and `busy` do not block. */
export function pasteBlock(p: { screen: string; copyMode: boolean }): string | undefined {
  if (p.copyMode) return "scrolled back (copy mode)";
  switch (parsePrompt(p.screen).kind) {
    case "draft":
      return "unsent draft";
    case "vim-normal":
      return "vim NORMAL mode";
    case "dialog":
    case "resume-question":
      return "Claude asks a question";
    default:
      return undefined;
  }
}
