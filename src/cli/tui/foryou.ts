/**
 * RL-59 T3: the FOR YOU rows and their decisions (docs/analysis/2026-12-19-tui-redesign-v2.md M2-M4, M6, S10,
 * S11; build steps 4, 4b and 6).
 *
 * FOR YOU = what waits on you that is not a session row: plan approvals and gates, hub questions, failed,
 * parked and paused steps (the personal attention list, never a needs-you session), offers to this machine,
 * aide proposals and pending aide instructions, and messages that could not be delivered. Each row has a
 * stable key: the attention item's `key` (or `attentionKey`), `offer:<step>`, `proposal:<id>`,
 * `instruction:<id>`, `message:<id>`.
 *
 * No decision on a closed row: `⏎` opens the item, and only inside it `y` / `d` / `s` / `v` act
 * (`itemKeys` says which). Pure, except SnoozeStore (a small file next to the seen file).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { age, messageStage, proposalMarks, proposalVerb } from "../../core/index.ts";
import { attentionAct, attentionKey, canCloseStep, closeStepCommand, gateRejectCommand, type Attention, type AttentionAct, type DebriefSummary, type Message, type OfferView, type Session } from "../../protocol/index.ts";
import type { ActResult, AideInstruction, AideNotes, AideProposal } from "../client.ts";
import { cell, textWidth } from "./columns.ts";
import { cleanLine, cleanLines, themeOf, whoOf, wrapText, type ForYouRow } from "./render.ts";
import { debriefFacts, debriefItem, type DebriefItem } from "./debriefs.ts";
import type { Theme } from "./theme.ts";

/** Where a FOR YOU row comes from (what a decision on it calls). */
export type ForYouSource =
  | { type: "attention"; item: Attention }
  | { type: "offer"; offer: OfferView }
  | { type: "proposal"; proposal: AideProposal }
  | { type: "instruction"; instruction: AideInstruction; target?: string | undefined }
  | { type: "message"; message: Message; who: string }
  | { type: "debrief"; debrief: DebriefSummary };

export interface ForYouItem extends ForYouRow {
  src: ForYouSource;
}

/** The attention kinds that are FOR YOU rows (v2 M6). needs_you and stalled are session rows; offers come from the offers route. */
export const FOR_YOU_KINDS: readonly Attention["kind"][] = ["approval", "question", "failed", "parked", "paused", "debrief_overdue"];

/** The order of the FOR YOU group: decisions, questions, offers, the aide, failed steps, messages; then oldest first. */
const RANK: Record<string, number> = { plan: 0, gate: 1, question: 2, offer: 3, proposal: 4, instruction: 5, failed: 6, parked: 6, paused: 7, message: 8, debrief: 9, debrief_overdue: 9 };

/** `hh:mm` in UTC, as the aide panel shows times. */
const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
const firstLine = (t: string) => cleanLine(t.split(/\r\n|\n|\r/)[0] ?? "");

/** A plan approval: an approval with a goal and no step (a gate has its step). */
export function isPlan(a: Attention): boolean {
  return a.kind === "approval" && a.step === undefined && a.goal !== undefined;
}
export function isGate(a: Attention): boolean {
  return a.kind === "approval" && a.step !== undefined;
}

/** One attention item as a FOR YOU row. */
export function attentionRow(a: Attention): ForYouItem {
  const key = a.key ?? attentionKey(a);
  const plan = isPlan(a);
  const gate = isGate(a);
  const kind = plan ? "plan" : gate ? "gate" : a.kind;
  const name = a.question !== undefined ? `#${a.question}` : (a.step ?? a.goal ?? a.kind);
  const text = plan && a.planVersion !== undefined && !/\bv\d/.test(a.text) ? `plan v${a.planVersion} · ${cleanLine(a.text)}` : cleanLine(a.text);
  const facts = [a.goal && `goal ${a.goal}`, a.step && `step ${a.step}`, plan && a.planVersion !== undefined && `plan v${a.planVersion}`, a.question !== undefined && `question #${a.question}`].filter(Boolean).join(" · ");
  return { key, kind, at: a.at, label: `${name}: ${text}`, name, text, title: `${name} · ${cleanLine(a.text)}`, body: [a.text, ...(facts ? [facts] : [])], src: { type: "attention", item: a } };
}

export function offerRow(o: OfferView, now: number): ForYouItem {
  const name = o.step;
  const text = `offered by @${o.by}: ${cleanLine(o.title)}`;
  const facts = [`goal ${o.goal}`, `repo ${o.repo}`, o.kind, `to ${o.to}`, o.via && `via ${o.via}`, o.mode === "headless" && `headless${o.profile ? ` (${o.profile.name})` : ""}`, o.expiresAt > now ? `expires in ${age(o.expiresAt - now)}` : "expired"].filter(Boolean).join(" · ");
  return { key: `offer:${o.step}`, kind: "offer", at: o.at, label: `${name}: ${text}`, name, text, title: `${name} · ${cleanLine(o.title)}`, body: [`${o.title}`, facts, ...(o.note ? [`note: ${o.note}`] : [])], src: { type: "offer", offer: o } };
}

export function proposalRow(p: AideProposal): ForYouItem {
  const name = `aide p${p.id}`;
  const text = `proposes: ${proposalVerb(p.action, p.args)} · ${firstLine(p.line)}`;
  return { key: `proposal:${p.id}`, kind: "proposal", at: p.createdAt, label: `${name}: ${text}`, name, text, title: `${name} · ${p.action}`, body: [p.line, `why (the aide's words): ${p.why}`], src: { type: "proposal", proposal: p } };
}

export function instructionRow(e: AideInstruction, notes: AideNotes | undefined): ForYouItem {
  const forget = e.op === "forget";
  const target = forget ? notes?.instructions.find((i) => i.id === e.target)?.text : undefined;
  const name = `aide i${forget ? (e.target ?? e.id) : e.id}`;
  const text = forget ? `forget standing instruction i${e.target ?? "?"}: "${cleanLine(target ?? e.text)}"` : `keep standing instruction: "${cleanLine(e.text)}"`;
  const first = forget ? `Forget standing instruction i${e.target ?? "?"}: "${target ?? e.text}"` : `Keep standing instruction i${e.id}: "${e.text}"`;
  return {
    key: `instruction:${e.id}`,
    kind: "instruction",
    at: e.at,
    label: `${name}: ${text}`,
    name,
    text,
    title: `${name} · pending instruction`,
    body: [first, `pending since ${hhmm(e.at)}, from a${e.from === "agent" ? "n" : ""} ${e.from} turn`],
    src: { type: "instruction", instruction: e, target },
  };
}

/** RL-62 F5: a debrief is a row of the DEBRIEFS pane (debriefs.ts), never a FOR YOU row. */
export function debriefRow(d: DebriefSummary): DebriefItem {
  return debriefItem(d);
}

export function messageRow(m: Message, who: string): ForYouItem {
  const text = `not delivered: "${cleanLine(m.text)}"${m.error ? ` (${cleanLine(m.error)})` : ""}`;
  return {
    key: `message:${m.id}`,
    kind: "message",
    at: m.createdAt,
    label: `${who}: ${text}`,
    name: who,
    text,
    title: `message to ${who} · not delivered`,
    body: [`to ${who}: "${m.text}"`, `not delivered: ${m.error ?? "no reason given"}`, `s on ${who}'s row says it again`],
    src: { type: "message", message: m, who },
  };
}

export interface ForYouSources {
  /** The personal attention list (null: the hub is offline or not read). */
  attention?: readonly Attention[] | null | undefined;
  offers?: readonly OfferView[] | undefined;
  /** RL-4: the caller's debriefs. RL-62 REQ-62-12: never FOR YOU rows (the DEBRIEFS pane has them); an overdue notice of a listed one is left out. */
  debriefs?: readonly DebriefSummary[] | undefined;
  proposals?: readonly AideProposal[] | undefined;
  notes?: AideNotes | undefined;
  messages?: readonly Message[] | undefined;
  sessions?: readonly Session[] | undefined;
  /** key -> snoozed until (ms). */
  snoozed?: Readonly<Record<string, number>> | undefined;
  now: number;
  /** RL-60: rows older than this (by `at`) are left out and counted in `older`; undefined: none (setting `all`). */
  maxAgeMs?: number | undefined;
  /** RL-60: keep the older rows (marked `old`) instead (⏎ on the fold row, for this run). */
  showOlder?: boolean | undefined;
  /** RL-60 fix 7: the key of the open item: when it only aged past `maxAgeMs`, it stays (marked `old`, not counted in `older`). */
  keep?: string | undefined;
}

/** The FOR YOU rows of the personal attention list only (`mesh jump --next` uses this). */
export function attentionRows(list: readonly Attention[] | null | undefined): ForYouItem[] {
  return sortRows((list ?? []).filter((a) => FOR_YOU_KINDS.includes(a.kind)).map(attentionRow));
}

function sortRows(rows: ForYouItem[]): ForYouItem[] {
  return rows.sort((a, b) => (RANK[a.kind ?? ""] ?? 9) - (RANK[b.kind ?? ""] ?? 9) || (a.at ?? 0) - (b.at ?? 0) || a.key.localeCompare(b.key));
}

/**
 * RL-59 T3: every FOR YOU row, one per key, in order; snoozed rows left out (counted). Pure.
 * RL-60: rows older than `maxAgeMs` are left out too and counted in `older` (with `showOlder`: kept, marked `old`);
 * a row with no time (a debrief from an older hub) never folds.
 */
export function buildForYou(s: ForYouSources): { rows: ForYouItem[]; snoozed: number; older: number } {
  const rows: ForYouItem[] = [];
  const debriefSteps = new Set((s.debriefs ?? []).map((d) => d.step));
  for (const a of s.attention ?? []) if (FOR_YOU_KINDS.includes(a.kind) && !(a.kind === "debrief_overdue" && a.step && debriefSteps.has(a.step))) rows.push(attentionRow(a));
  for (const o of s.offers ?? []) rows.push(offerRow(o, s.now));
  for (const p of s.proposals ?? []) if (p.state === "open") rows.push(proposalRow(p));
  for (const e of s.notes?.instructions ?? []) if (e.state === "pending") rows.push(instructionRow(e, s.notes));
  const bySid = new Map((s.sessions ?? []).map((x) => [x.sid, x]));
  for (const m of s.messages ?? []) {
    if (messageStage(m) !== "failed delivery") continue;
    const x = bySid.get(m.sid);
    rows.push(messageRow(m, x ? whoOf(x) : m.sid.slice(0, 8)));
  }
  const seen = new Set<string>();
  let snoozed = 0;
  const out: ForYouItem[] = [];
  for (const r of rows) {
    if (seen.has(r.key)) continue;
    seen.add(r.key);
    if ((s.snoozed?.[r.key] ?? 0) > s.now) {
      snoozed++;
      continue;
    }
    out.push(r);
  }
  const rows2 = sortRows(out);
  if (s.maxAgeMs === undefined) return { rows: rows2, snoozed, older: 0 };
  const cut = s.now - s.maxAgeMs;
  const isOld = (r: ForYouItem) => r.at !== undefined && r.at < cut;
  if (s.showOlder) return { rows: rows2.map((r) => (isOld(r) ? { ...r, old: true } : r)), snoozed, older: rows2.filter(isOld).length };
  const kept = (r: ForYouItem) => s.keep !== undefined && r.key === s.keep;
  const older = rows2.filter((r) => isOld(r) && !kept(r)).length;
  return { rows: rows2.flatMap((r) => (!isOld(r) ? [r] : kept(r) ? [{ ...r, old: true }] : [])), snoozed, older };
}

/** RL-60: the key of the fold row (the last FOR YOU row when items are older than the `forYouAge` setting). */
export const OLDER_KEY = "older:fold";

/** RL-60: the fold row: `… N older · ⏎ shows them`. */
export function olderRow(n: number): ForYouRow {
  return { key: OLDER_KEY, kind: "older", icon: "idle", name: "…", text: `${n} older · ⏎ shows them`, label: `${n} older`, older: n };
}

/** RL-60: the rows the bell and `i` follow: not the fold row, not an older row shown by it. */
export function freshRows<T extends ForYouRow>(rows: readonly T[]): T[] {
  return rows.filter((r) => r.older === undefined && !r.old);
}

// ---------- the opened item ----------

/** The keys an opened item offers (label per key; absent: the key does nothing there). */
export interface ItemKeys {
  y?: string | undefined;
  d?: string | undefined;
  s?: string | undefined;
  /** RL-60: `x` closes a failed, parked or paused step as overridden (asks a reason). */
  x?: string | undefined;
  /** The act `y` (or `s`) sends for an attention item. */
  act?: AttentionAct | undefined;
  /** A line to copy for what the TUI does not do (gate reject, plan revise, …). */
  command?: string | undefined;
}

/** The decision an attention item allows (`act` from the hub, else from its kind). */
export function itemAct(a: Attention): AttentionAct | undefined {
  return a.act ?? attentionAct(a);
}

/** The exact line that rejects a gate (from the hub when it says it). */
export function gateReject(a: Attention): string {
  return a.rejectCommand ?? gateRejectCommand(a.step ?? "", []);
}

/** RL-59 T3: what `y`, `d` and `s` do inside an opened item. */
export function itemKeys(item: ForYouItem): ItemKeys {
  const src = item.src;
  if (src.type === "attention") {
    const a = src.item;
    const act = itemAct(a);
    // RL-60: a failed, parked or paused step also closes (x), whatever y does.
    const x = canCloseStep(a) ? "x close" : undefined;
    if (act === "resume-step") return { act, y: `y resume ${a.step ?? ""}`.trimEnd(), x };
    if (x) return { x, ...(a.goal ? { command: `mesh show ${a.goal}` } : {}) };
    if (act === "approve-plan") return { act, y: a.planVersion !== undefined ? `y approve v${a.planVersion}` : "y approve", command: `mesh goal revise ${a.goal ?? ""} "…"` };
    if (act === "pass-gate") return { act, y: "y pass", d: "d reject: shows the command", command: gateReject(a) };
    if (act === "answer-question") return { act, s: "s answer" };
    if (a.kind === "debrief_overdue" && a.step) return { command: `mesh debrief ${a.step}` };
    if (a.goal) return { command: `mesh show ${a.goal}` };
    return {};
  }
  if (src.type === "offer") return { y: "y accept", d: "d decline" };
  if (src.type === "proposal") return { y: `y confirm (${proposalVerb(src.proposal.action, src.proposal.args)})`, d: "d reject" };
  if (src.type === "instruction") return { y: "y keep", d: "d reject" };
  // RL-62 REQ-62-18: y (only inside the opened debrief) starts it in a new tmux window.
  if (src.type === "debrief") return { y: "y start debrief", command: `mesh debrief ${src.debrief.step}` };
  return {};
}

/** The text of an opened proposal (marks included), wrapped to `width`, in pages of `size` lines (RL-46 "read to the end"). */
export function proposalTextPages(p: AideProposal, width: number, size = 5): string[][] {
  const lines = cleanLines(`${p.line} ${proposalMarks(p)}`).flatMap((l) => wrapText(l, Math.max(10, width)));
  if (lines.length <= size + 1) return [lines];
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += size) pages.push(lines.slice(i, i + size));
  return pages;
}

/** The number of pages an opened item has (1 but for a long proposal). */
export function itemPages(item: ForYouItem, width: number): number {
  return item.src.type === "proposal" ? proposalTextPages(item.src.proposal, width - OPEN_INDENT.length).length : 1;
}

export const OPEN_INDENT = "      ";

/** RL-59 T3: the hint line of an opened item: only the keys it offers. */
export function openHints(item: ForYouItem, page: number, pages: number): string {
  // RL-62 §3.3: an opened debrief.
  if (item.src.type === "debrief") return "y start debrief · z snooze 1h · Esc back";
  const k = itemKeys(item);
  const more = page < pages - 1 ? [`⏎ more (page ${page + 1} of ${pages})`] : [];
  return [...more, k.y, k.d, k.s, k.x, "v full text", "Esc close"].filter(Boolean).join(" · ");
}

/**
 * RL-59 T3: the lines of an opened item, under its row (List, Band) or in the panel (Detail): the full text,
 * the facts, then what each key does. A long proposal shows one page; `y` is refused until its last page.
 */
export function openLines(item: ForYouItem, width: number, page = 0, now = 0): string[] {
  const w = Math.max(10, width - OPEN_INDENT.length);
  const wrap = (t: string) => cleanLines(t).flatMap((l) => wrapText(l, w)).map((l) => `${OPEN_INDENT}${l}`);
  const out: string[] = [];
  const src = item.src;
  const k = itemKeys(item);
  if (src.type === "proposal") {
    const pages = proposalTextPages(src.proposal, w);
    const i = Math.min(Math.max(0, page), pages.length - 1);
    out.push(...(pages[i] ?? []).map((l) => `${OPEN_INDENT}${l}`));
    if (i < pages.length - 1) out.push(`${OPEN_INDENT}⏎ more (page ${i + 1} of ${pages.length}) · y works on the last page`);
    out.push(...wrap(`why (the aide's words): ${src.proposal.why}`));
    out.push(...wrap(`expires ${src.proposal.expiresAt > now ? `in ${age(src.proposal.expiresAt - now)}` : "now"}`));
  } else if (src.type === "debrief") {
    // RL-62 REQ-62-18: FROM, ABOUT, ITEMS, WORST, WAITING, KEYS.
    const labelW = 9;
    const textW = Math.max(10, w - labelW - 2);
    for (const [label, text] of debriefFacts(item as DebriefItem, now, true)) {
      wrapText(cleanLine(text), textW).forEach((l, i) => out.push(`${OPEN_INDENT}${(i === 0 ? label : "").padEnd(labelW)}  ${l}`));
    }
    return out;
  } else for (const p of item.body ?? [item.text ?? item.key]) out.push(...wrap(p));
  if (src.type === "attention") {
    const a = src.item;
    const act = itemAct(a);
    if (act === "approve-plan") {
      out.push(...wrap(`y approves v${a.planVersion ?? "?"} (refused if a newer version came meanwhile) · v full plan`));
      out.push(...wrap(`to ask for changes instead: ${k.command ?? ""}`));
    } else if (act === "pass-gate") out.push(...wrap(`y passes the gate · to reject it, run: ${k.command ?? ""}`));
    else if (act === "resume-step") out.push(...wrap(`y resumes ${a.step ?? "the step"} · x closes it as overridden (asks a reason; mesh step resume undoes it)`));
    else if (act === "answer-question") out.push(...wrap("s answers (sent to the hub as you)"));
    else if (k.x) out.push(...wrap(`x closes ${a.step ?? "the step"} as overridden (asks a reason; mesh step resume undoes it)${k.command ? ` · see: ${k.command}` : ""}`));
    else if (k.command) out.push(...wrap(`nothing to decide here; see: ${k.command}`));
  } else if (src.type === "offer") out.push(...wrap("y accepts (a session here takes the step) · d declines"));
  else if (src.type === "instruction") out.push(...wrap("y keeps · d rejects"));
  else if (src.type === "proposal") out.push(...wrap("y confirms after the last page · d rejects"));
  return out;
}

/** RL-59 T3: the status line after an act (pure, so each refusal is testable). `fresh`: the item to show instead. `action`: the act sent (RL-60). */
export function actOutcome(r: ActResult, item: ForYouItem, action?: AttentionAct): { status: string; drop: boolean; fresh?: Attention | undefined } {
  const a = item.src.type === "attention" ? item.src.item : undefined;
  const name = item.name ?? item.key;
  if (r.ok) {
    const done: Record<AttentionAct, string> = {
      "approve-plan": `approved plan v${a?.planVersion ?? "?"} of ${a?.goal ?? name}`,
      "pass-gate": `passed ${name}`,
      "resume-step": `resumed ${name}`,
      "answer-question": `answered ${name}`,
      "close-step": `closed ${a?.step ?? name} as overridden; mesh step resume ${a?.step ?? name} undoes it`,
    };
    return { status: done[r.action] ?? `done: ${name}`, drop: r.item === null, fresh: r.item ?? undefined };
  }
  if (r.code === "act-stale") {
    const fresh = r.item ?? undefined;
    const v = fresh?.planVersion !== undefined ? ` (now plan v${fresh.planVersion})` : "";
    return { status: `${name} changed while you read it${v}; nothing was done · read it again, then y`, drop: false, fresh };
  }
  if (r.code === "act-gone") return { status: `${name} is gone (decided elsewhere?); nothing was done`, drop: true };
  if (r.code === "act-hub-old" && action === "close-step") return { status: `the hub is too old to close a step from here; run: ${r.command ?? closeStepCommand(a?.step ?? name)}`, drop: false };
  if (r.code === "act-hub-old") return { status: `the hub is too old to approve a plan from here; run: ${r.command ?? `mesh goal approve ${a?.goal ?? ""}`}`, drop: false };
  // RL-60 fix 1: a daemon older than this TUI does not know close-step yet.
  if (r.code === "act-unknown" && action === "close-step") return { status: `the daemon is older than this TUI; restart it (mesh upgrade --restart), or run: ${closeStepCommand(a?.step ?? name)}`, drop: false };
  if (r.code === "act-cli-only") return { status: r.command ? `not from the TUI; run: ${r.command}` : r.error, drop: false };
  return { status: r.error, drop: false };
}

// ---------- the pager (v) ----------

export interface PagerState {
  title: string;
  lines: string[];
  top: number;
}

export const PAGER_FOOTER = "↑↓ j k PgUp PgDn scroll · v Esc q or ← closes";

/** RL-59 T3: the full text of an item (`v`): a title, the lines from `top`, a footer. Exactly `height` lines. */
export function renderPager(p: PagerState, v: { width: number; height: number; header: string; color: boolean; theme?: Theme | undefined; status?: string | undefined }): string[] {
  const th = themeOf(v);
  const fit = (t: string) => (textWidth(t) <= v.width ? t : cell(t, v.width).trimEnd());
  const head = [th.bold(fit(`${v.header} · ${p.title}`)), ""];
  const foot = [...(v.status ? [fit(v.status)] : []), th.dim(fit(PAGER_FOOTER))];
  const room = Math.max(0, v.height - head.length - foot.length);
  const top = Math.min(Math.max(0, p.top), Math.max(0, p.lines.length - room));
  p.top = top;
  const body = p.lines.slice(top, top + room).map(fit);
  if (top + room < p.lines.length && body.length) body[body.length - 1] = th.dim(`  ↓ ${p.lines.length - top - room + 1} more lines`);
  while (body.length < room) body.push("");
  return [...head, ...body, ...foot].slice(0, v.height);
}

/** The pager's text of an item: its full body (a plan's text comes from the goal read instead). */
export function pagerLines(text: string, width: number): string[] {
  return cleanLines(text).flatMap((l) => (l ? wrapText(l, Math.max(10, width - 2)).map((x) => `  ${x}`) : [""]));
}

// ---------- the snooze file ----------

export const SNOOZE_FILE = "tui-snooze.json";
/** `z` on a FOR YOU row hides it this long (v2: fixed, not a setting). */
export const SNOOZE_MS = 60 * 60_000;

/** RL-59 T3: the snoozed FOR YOU keys of this TUI (key -> until), kept in <stateDir>/tui-snooze.json. */
export class SnoozeStore {
  map: Record<string, number> = {};
  private readonly dir: string | undefined;
  private readonly pid: number;

  constructor(o: { stateDir?: string | undefined; pid?: number | undefined } = {}) {
    this.dir = o.stateDir;
    this.pid = o.pid ?? 0;
  }

  /** Read the file (a missing or bad file is empty). */
  load(now: number): void {
    if (!this.dir) return;
    try {
      const j = JSON.parse(readFileSync(join(this.dir, SNOOZE_FILE), "utf8")) as unknown;
      if (j && typeof j === "object" && !Array.isArray(j)) for (const [k, v] of Object.entries(j as Record<string, unknown>)) if (typeof v === "number" && v > now) this.map[k] = v;
    } catch {
      // no file yet
    }
  }

  /** Snooze `key` until now + SNOOZE_MS; returns that time. A failed write keeps it for this run. */
  snooze(key: string, now: number): number {
    const until = now + SNOOZE_MS;
    for (const [k, v] of Object.entries(this.map)) if (v <= now) delete this.map[k];
    this.map[key] = until;
    if (this.dir) {
      try {
        mkdirSync(this.dir, { recursive: true });
        const file = join(this.dir, SNOOZE_FILE);
        const tmp = `${file}.${this.pid}.tmp`;
        writeFileSync(tmp, `${JSON.stringify(this.map)}\n`, { mode: 0o600 });
        renameSync(tmp, file);
      } catch {
        // kept in memory
      }
    }
    return until;
  }
}
