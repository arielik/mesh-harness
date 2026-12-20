// RL-59 WP4: `POST /local/act`, the hub decisions a local surface (the TUI) may take through the
// daemon, as the daemon's hub login: approve a plan (the version seen), pass a gate, resume a failed
// or parked step, answer a question; RL-60: close a failed, parked or paused step as overridden. Before it commits, the daemon reads the item again from the hub
// and refuses (409, with the fresh item) when it changed or went away. The caller never holds a hub
// token. A gate reject is not an act (it needs the steps to reopen): the item carries the CLI line.

import { randomUUID } from "node:crypto";
import { ACT_SURFACES, ATTENTION_ACTS, attentionAct, attentionKey, canCloseStep, closeStepCommand, gateRejectCommand, type ActRefusal, type ActReply, type ActRequest, type ActSurface, type Attention, type AttentionAct } from "../protocol/index.ts";
import { HubRpcError, readError } from "./hub-link.ts";

export interface ActDeps {
  /** The personal attention form (`GET /v1/attention`) as the daemon's login; hub errors throw (HubRpcError). */
  attention(): Promise<Attention[]>;
  /** A hub POST as the daemon's login, with an idempotency key. */
  post(path: string, body: unknown, idemKey: string): Promise<unknown>;
  log?(line: string): void;
  /** RL-60: the hub's features (its `/healthz`); undefined or an error: not known (a 404 of the route then says "too old"). */
  features?(): Promise<readonly string[] | undefined>;
  /** RL-59 F1 N7: the answers of recent decisions by their idemKey (a retry gets the first answer). */
  replies?: ActReplies;
  now?(): number;
}

/** RL-59 F1 N7: the form of a caller's idempotency key. */
export const ACT_IDEM_KEY = /^[A-Za-z0-9_.:-]{8,128}$/;

type ActOutcome = { status: number; body: ActReply | ActRefusal };

/**
 * RL-59 F1 N7: the outcome of each recent decision by its key, for `ttlMs`. A retry of a decision
 * whose first try still runs waits for it; one that went through (or was refused) gets the same
 * answer, since the item is gone from the hub by then and a second read would say "gone". A try that
 * threw (no hub) is forgotten, so a retry runs again (the hub's idempotency key covers a try that
 * reached the hub before it failed).
 */
export class ActReplies {
  private readonly m = new Map<string, { at: number; p: Promise<ActOutcome> }>();
  private readonly ttlMs: number;
  private readonly max: number;

  constructor(ttlMs = 10 * 60_000, max = 200) {
    this.ttlMs = ttlMs;
    this.max = max;
  }

  run(key: string, now: number, fn: () => Promise<ActOutcome>): Promise<ActOutcome> {
    for (const [k, v] of this.m) if (now - v.at >= this.ttlMs) this.m.delete(k);
    const hit = this.m.get(key);
    if (hit) return hit.p;
    while (this.m.size >= this.max) this.m.delete(this.m.keys().next().value as string);
    const p = fn();
    this.m.set(key, { at: now, p });
    p.catch(() => this.m.delete(key));
    return p;
  }

  get size(): number {
    return this.m.size;
  }
}

/** Act names that are not acts, and what to do instead. */
const CLI_ONLY = new Set(["reject-gate", "reject", "reject-plan"]);

const keyOf = (a: Attention): string => a.key ?? attentionKey(a);
const refuse = (status: number, body: ActRefusal) => ({ status, body });

/** Parse the body; a bad one is a 400 `act-args` / `act-unknown` / `act-cli-only`. */
function parse(raw: unknown): { ok: true; req: ActRequest } | { ok: false; status: number; body: ActRefusal } {
  const b = (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  if (typeof b.action !== "string" || b.action === "") return { ok: false, ...refuse(400, { error: `expected {action, key, surface}; action is one of ${ATTENTION_ACTS.join(", ")}`, code: "act-args" }) };
  if (typeof b.key !== "string" || b.key === "") return { ok: false, ...refuse(400, { error: "expected {action, key, surface}: key is the attention item's key", code: "act-args" }) };
  if (CLI_ONLY.has(b.action)) return { ok: false, ...refuse(400, { error: `${b.action} is not an act; use the CLI`, code: "act-cli-only" }) };
  if (!(ATTENTION_ACTS as readonly string[]).includes(b.action)) return { ok: false, ...refuse(400, { error: `unknown action ${b.action}; one of ${ATTENTION_ACTS.join(", ")}`, code: "act-unknown" }) };
  if (!(ACT_SURFACES as readonly unknown[]).includes(b.surface)) return { ok: false, ...refuse(400, { error: `surface must be one of ${ACT_SURFACES.join(", ")}`, code: "act-args" }) };
  if (b.planVersion !== undefined && !(typeof b.planVersion === "number" && Number.isSafeInteger(b.planVersion) && b.planVersion > 0)) return { ok: false, ...refuse(400, { error: "planVersion is a whole number from 1", code: "act-args" }) };
  if (b.text !== undefined && typeof b.text !== "string") return { ok: false, ...refuse(400, { error: "text is a string", code: "act-args" }) };
  if (b.reread !== undefined && typeof b.reread !== "boolean") return { ok: false, ...refuse(400, { error: "reread is true or false", code: "act-args" }) };
  if (b.idemKey !== undefined && !(typeof b.idemKey === "string" && ACT_IDEM_KEY.test(b.idemKey))) return { ok: false, ...refuse(400, { error: "idemKey is 8 to 128 of A-Z a-z 0-9 _ . : -", code: "act-args" }) };
  const action = b.action as AttentionAct;
  if (action === "approve-plan" && b.planVersion === undefined) return { ok: false, ...refuse(400, { error: "approve-plan needs planVersion, the plan version you saw", code: "act-args" }) };
  const text = typeof b.text === "string" ? b.text.trim() : undefined;
  if (action === "answer-question" && !text) return { ok: false, ...refuse(400, { error: "answer-question needs text, the answer", code: "act-args" }) };
  if (action === "close-step" && !text) return { ok: false, ...refuse(400, { error: "close-step needs text, the reason", code: "act-args" }) };
  if (action === "close-step" && text && text.length > 500) return { ok: false, ...refuse(400, { error: "the reason of close-step is at most 500 characters", code: "act-args" }) };
  return {
    ok: true,
    req: {
      action,
      key: b.key,
      surface: b.surface as ActSurface,
      ...(typeof b.planVersion === "number" ? { planVersion: b.planVersion } : {}),
      ...(text ? { text } : {}),
      ...(typeof b.idemKey === "string" ? { idemKey: b.idemKey } : {}),
      ...(b.reread === false ? { reread: false } : {}),
    },
  };
}

/** The hub call of an act on `item` (the same routes as `mesh goal approve`, `mesh step approve|resume|close`, `mesh answer`). */
function hubCall(req: ActRequest, item: Attention): { path: string; body: Record<string, unknown> } {
  const enc = encodeURIComponent;
  const comment = req.text ? { comment: req.text } : {};
  switch (req.action) {
    case "approve-plan":
      return { path: `/v1/goals/${enc(item.goal ?? "")}/approve`, body: { version: req.planVersion, ...comment } };
    case "pass-gate":
      return { path: `/v1/steps/${enc(item.step ?? "")}/approve`, body: comment };
    case "resume-step":
      return { path: `/v1/steps/${enc(item.step ?? "")}/resume`, body: comment };
    case "answer-question":
      return { path: `/v1/questions/${enc(String(item.question ?? ""))}/answer`, body: { text: req.text } };
    case "close-step":
      return { path: `/v1/steps/${enc(item.step ?? "")}/close`, body: { reason: req.text } };
  }
}

/**
 * `POST /local/act`: parse, read the item again, check it, commit through the hub, read again.
 * Hub errors throw an HttpError (the `readError` mapping); refusals are returned with their status.
 */
export async function act(raw: unknown, deps: ActDeps): Promise<{ status: number; body: ActReply | ActRefusal }> {
  const p = parse(raw);
  if (!p.ok) {
    // A reject on a gate: say the exact command, from the item when it can be read.
    if (p.body.code === "act-cli-only") {
      const key = (raw as { key?: unknown }).key;
      const item = typeof key === "string" ? await deps.attention().then((l) => l.find((a) => keyOf(a) === key), () => undefined) : undefined;
      const command = item?.rejectCommand ?? (item?.kind === "approval" && item.step ? gateRejectCommand(item.step, []) : item?.goal ? `mesh goal revise ${item.goal}` : undefined);
      return refuse(400, { ...p.body, error: command ? `${p.body.error}: ${command}` : p.body.error, ...(command ? { command } : {}) });
    }
    return { status: p.status, body: p.body };
  }
  const req = p.req;
  if (req.idemKey && deps.replies) return deps.replies.run(`${req.action}:${req.key}:${req.idemKey}`, (deps.now ?? Date.now)(), () => decide(req, deps));
  return decide(req, deps);
}

/** The checked decision: read the item again, check it, commit through the hub, read again. */
async function decide(req: ActRequest, deps: ActDeps): Promise<ActOutcome> {
  let list: Attention[];
  try {
    list = await deps.attention();
  } catch (e) {
    throw readError(e);
  }
  const item = list.find((a) => keyOf(a) === req.key);
  if (!item) return refuse(409, { error: `the item ${req.key} is gone (decided, or no longer yours); nothing was done`, code: "act-gone", item: null });
  // RL-60: a close applies to any failed, parked or paused step, beside the item's own act.
  const tooOld = (command: string) => refuse(409, { error: `the hub is too old to close a step from here (it has no step-close); nothing was done. Upgrade the hub, or run: ${command}`, code: "act-hub-old", item, command });
  let features: readonly string[] | undefined;
  if (req.action === "close-step") {
    if (!canCloseStep(item)) return refuse(400, { error: `close-step does not apply to ${req.key} (only a failed, parked or paused step closes)`, code: "act-mismatch", item });
    features = deps.features ? await deps.features().catch(() => undefined) : undefined;
    if (features && !features.includes("step-close")) return tooOld(closeStepCommand(item.step ?? ""));
  } else {
    const allowed = item.act ?? attentionAct(item);
    if (allowed !== req.action) return refuse(400, { error: `${req.action} does not apply to ${req.key}${allowed ? ` (it takes ${allowed})` : " (it takes no act)"}`, code: "act-mismatch", item });
  }
  if (req.action === "approve-plan") {
    if (item.planVersion === undefined) {
      return refuse(409, { error: `the hub does not say which plan version waits (an older hub); nothing was done. Upgrade the hub, or run: mesh goal approve ${item.goal ?? ""}`, code: "act-hub-old", item });
    }
    if (item.planVersion !== req.planVersion) return refuse(409, { error: `the plan of ${item.goal ?? ""} changed: v${item.planVersion} waits now, you saw v${String(req.planVersion)}; nothing was done`, code: "act-stale", item });
  }
  const call = hubCall(req, item);
  let result: unknown;
  try {
    // RL-59 F1 N7: the caller's key, so the hub answers a repeat with the first answer.
    result = await deps.post(call.path, call.body, req.idemKey ? `act:${req.action}:${req.idemKey}` : randomUUID());
  } catch (e) {
    // RL-60 fix 5: a hub without the close route answers 404 with no code; only that, from a hub not known to
    // have step-close, is "too old". Any other 404 (a code such as step-unknown, the goal's "no goal …") is gone.
    if (req.action === "close-step" && e instanceof HubRpcError && e.status === 404) {
      const routeMissing = e.code === undefined && !features?.includes("step-close") && !/^no goal /.test(e.message);
      if (routeMissing) return tooOld(closeStepCommand(item.step ?? ""));
      return refuse(409, { error: `${e.message}; nothing was done`, code: "act-gone", item: null });
    }
    throw readError(e);
  }
  deps.log?.(`act: ${req.action} ${req.key}${req.planVersion !== undefined ? ` v${req.planVersion}` : ""} (${req.surface})`);
  // RL-59 F1 N4: `reread: false` saves the second read of the hub's attention (the event stream says it changed).
  const after = req.reread === false ? null : await deps.attention().catch(() => null);
  return { status: 200, body: { ok: true, action: req.action, key: req.key, result, item: after?.find((a) => keyOf(a) === req.key) ?? null, attention: after } };
}

