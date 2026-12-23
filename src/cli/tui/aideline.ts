/**
 * RL-59 T4: the aide line (docs/analysis/2026-12-19-tui-redesign-v2.md S1, "Where I disagree" item 5). One fixed
 * line above the hints, in every layout: the aide's last answer for 30 minutes, else `working 12s on #15 "…"`,
 * else `aide idle`, with `t asks` at the right. RL-62 REQ-62-31: none while the aide is stopped or down (aideLineHidden). `t` turns the same line into the prompt (⏎ sends, Esc or ←
 * returns, ↑ your last question). The `aide` setting `off` hides it (`t` then opens the prompt on the hint line,
 * as before). Pure, except AideLineTurns, which reads the two turns the line names through a function it is given.
 */
import type { AideTurn, AideView } from "../client.ts";
import { cell, textWidth } from "./columns.ts";
import { cleanLine, guardWidth, shownBreaks } from "./render.ts";
import type { Theme } from "./theme.ts";

/** How long the last answer stays on the line. */
export const AIDE_ANSWER_MS = 30 * 60_000;

/** The hint line while the aide line is the prompt. */
export const AIDE_TYPING_HINTS = "typing to the aide · ⏎ sends · Esc back to the list · ↑ your last question · @repo sends work to a repo";

/** What the line shows. */
export type AideLineState =
  | { kind: "answer"; id: number; at: number; text: string }
  | { kind: "failed"; id: number; at: number; text: string }
  | { kind: "working"; id: number; secs: number; question?: string | undefined; queued: number }
  | { kind: "idle"; state: string; queued: number };

/** The turns the line needs besides `GET /local/aide`: the last ended one and the running one. */
export interface AideLineTurnSet {
  last?: AideTurn | undefined;
  running?: AideTurn | undefined;
}

/** The line's state from the aide view and the turns read for it. A digest turn is not the person's: it shows no answer. */
export function aideLineState(a: AideView, turns: AideLineTurnSet, now: number): AideLineState {
  const queued = a.queued ?? 0;
  if (a.turn) {
    const q = turns.running?.id === a.turn.id ? turns.running.question : undefined;
    return { kind: "working", id: a.turn.id, secs: Math.max(0, Math.floor((now - a.turn.startedAt) / 1000)), question: q ?? undefined, queued };
  }
  const lt = a.lastTurn;
  const t = turns.last;
  if (lt && t && t.id === lt.id && lt.origin !== "digest" && t.origin !== "digest") {
    const at = t.endedAt ?? lt.endedAt ?? t.at;
    if (now - at < AIDE_ANSWER_MS) {
      if (t.state === "answered" && t.answer) return { kind: "answer", id: t.id, at, text: t.answer };
      if (t.state === "failed") return { kind: "failed", id: t.id, at, text: t.reason ?? "failed" };
    }
  }
  return { kind: "idle", state: a.state, queued };
}

/** `hh:mm` in UTC, as the aide panel shows times. */
function hhmm(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16);
}

/**
 * `left` cut so `right` fits at the end of a line of `width` columns (right dropped when there is no room).
 * RL-62 REQ-62-35: `◆` and the other ambiguous glyphs count 2, so the line fits where they are drawn wide.
 */
function spread(left: string, right: string, width: number): { left: string; gap: number; right: string } {
  const rw = guardWidth(right);
  const extra = guardWidth(left) - textWidth(left);
  if (width - rw - 2 < 12) {
    const l = cell(left, Math.max(0, width - extra)).trimEnd();
    return { left: l, gap: width - guardWidth(l), right: "" };
  }
  const l = cell(left, Math.max(0, width - rw - 2 - extra)).trimEnd();
  return { left: l, gap: width - guardWidth(l) - rw, right };
}

/**
 * RL-62 REQ-62-31 (O1, owner decision 2026-12-21): no aide line while the aide is stopped or down and has no answer
 * from the last 30 min: no `t asks` is drawn; the header says the state instead. `t` then starts the aide and the
 * prompt takes the line while it starts.
 */
export function aideLineHidden(st: AideLineState): boolean {
  return st.kind === "idle" && (st.state === "stopped" || st.state === "down");
}

/** The text of the line without colour (exactly `width` columns). */
export function aideLineText(st: AideLineState, width: number, glyph = "◆"): string {
  const { left, gap, right } = aideLineParts(st, width, glyph);
  return left + " ".repeat(Math.max(0, gap)) + right;
}

function aideLineParts(st: AideLineState, width: number, glyph: string): { left: string; gap: number; right: string } {
  const queued = (n: number) => (n > 0 ? ` · ${n} queued` : "");
  let left: string;
  switch (st.kind) {
    case "answer":
      left = `${glyph} #${st.id} ${hhmm(st.at)} ${cleanLine(st.text)}`;
      break;
    case "failed":
      left = `${glyph} #${st.id} ${hhmm(st.at)} failed: ${cleanLine(st.text)}`;
      break;
    case "working":
      left = `${glyph} aide working ${st.secs}s on #${st.id}${st.question ? ` "${cleanLine(st.question)}"` : ""}${queued(st.queued)}`;
      break;
    default:
      left = `${glyph} aide ${st.state}${queued(st.queued)}`;
  }
  return spread(left, "t asks", width);
}

/** The aide line in colour: the glyph in the accent role, `t asks` dim, an answer in the text colour. */
export function renderAideLine(st: AideLineState, width: number, th: Theme): string {
  const { left, gap, right } = aideLineParts(st, width, th.glyph("aide"));
  const g = th.glyph("aide");
  const body = left.startsWith(g) ? th.fg("accent", g) + (st.kind === "idle" ? th.dim(left.slice(g.length)) : st.kind === "failed" ? th.fg("bad", left.slice(g.length)) : left.slice(g.length)) : left;
  return body + " ".repeat(Math.max(0, gap)) + (right ? th.dim(right) : "");
}

/** The aide line as the prompt: `◆ ask › text▌`, `⏎ sends · Esc` at the right; the end of a long text shows. */
export function renderAidePrompt(value: string, width: number, th: Theme): string {
  const right = "⏎ sends · Esc";
  // RL-67: `@repo text` goes to the repo, not to the aide.
  const label = `${th.glyph("aide")} ${value.startsWith("@") ? "send" : "ask"} › `;
  const room = Math.max(4, width - guardWidth(label) - guardWidth(right) - 2);
  const v = `${shownBreaks(value)}▌`;
  const text = textWidth(v) <= room ? v : cell(v, room, false, true).trimEnd();
  const left = label + text;
  const gap = width - guardWidth(left) - guardWidth(right);
  if (gap < 1) return th.bold(cell(left, width));
  return th.bold(`${th.fg("accent", label)}${text}`) + " ".repeat(gap) + th.dim(right);
}

/**
 * The two turns the line names, read once each: the running turn (for its question) and the last ended turn (for
 * its answer). `sync` reads only a turn id it has not read yet; true when something changed.
 */
export class AideLineTurns implements AideLineTurnSet {
  last: AideTurn | undefined;
  running: AideTurn | undefined;
  private reading = new Set<number>();
  private readonly read: (id: number) => Promise<AideTurn | undefined>;
  constructor(read: (id: number) => Promise<AideTurn | undefined>) {
    this.read = read;
  }

  async sync(a: AideView | undefined): Promise<boolean> {
    if (!a) return false;
    const jobs: Promise<boolean>[] = [];
    const runId = a.turn?.id;
    if (runId !== undefined && this.running?.id !== runId) jobs.push(this.fetch(runId, (t) => (this.running = t)));
    const lastId = a.lastTurn?.id;
    // A turn that ended is read again once its state is final (the first read may have caught it running).
    if (lastId !== undefined && (this.last?.id !== lastId || this.last.state !== a.lastTurn?.state)) jobs.push(this.fetch(lastId, (t) => (this.last = t)));
    return (await Promise.all(jobs)).some(Boolean);
  }

  private async fetch(id: number, set: (t: AideTurn) => void): Promise<boolean> {
    if (this.reading.has(id)) return false;
    this.reading.add(id);
    try {
      const t = await this.read(id);
      if (!t) return false;
      set(t);
      return true;
    } catch {
      return false;
    } finally {
      this.reading.delete(id);
    }
  }
}
