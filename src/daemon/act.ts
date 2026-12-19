// RL-58 WP4: `POST /local/act`, the hub decisions a local surface (the TUI) may take through the
// daemon, as the daemon's hub login: approve a plan (the version seen), pass a gate, resume a failed
// or parked step, answer a question. Before it commits, the daemon reads the item again from the hub
// and refuses (409, with the fresh item) when it changed or went away. The caller never holds a hub
// token. A gate reject is not an act (it needs the steps to reopen): the item carries the CLI line.

import { randomUUID } from "node:crypto";
import { ACT_SURFACES, ATTENTION_ACTS, attentionAct, attentionKey, gateRejectCommand, type ActRefusal, type ActReply, type ActRequest, type ActSurface, type Attention, type AttentionAct } from "../protocol/index.ts";
import { readError } from "./hub-link.ts";

export interface ActDeps {
  /** The personal attention form (`GET /v1/attention`) as the daemon's login; hub errors throw (HubRpcError). */
  attention(): Promise<Attention[]>;
  /** A hub POST as the daemon's login, with an idempotency key. */
  post(path: string, body: unknown, idemKey: string): Promise<unknown>;
  log?(line: string): void;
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
  const action = b.action as AttentionAct;
  if (action === "approve-plan" && b.planVersion === undefined) return { ok: false, ...refuse(400, { error: "approve-plan needs planVersion, the plan version you saw", code: "act-args" }) };
  const text = typeof b.text === "string" ? b.text.trim() : undefined;
  if (action === "answer-question" && !text) return { ok: false, ...refuse(400, { error: "answer-question needs text, the answer", code: "act-args" }) };
  return {
    ok: true,
    req: { action, key: b.key, surface: b.surface as ActSurface, ...(typeof b.planVersion === "number" ? { planVersion: b.planVersion } : {}), ...(text ? { text } : {}) },
  };
}

/** The hub call of an act on `item` (the same routes as `mesh goal approve`, `mesh step approve|resume`, `mesh answer`). */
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
  let list: Attention[];
  try {
    list = await deps.attention();
  } catch (e) {
    throw readError(e);
  }
  const item = list.find((a) => keyOf(a) === req.key);
  if (!item) return refuse(409, { error: `the item ${req.key} is gone (decided, or no longer yours); nothing was done`, code: "act-gone", item: null });
  const allowed = item.act ?? attentionAct(item);
  if (allowed !== req.action) return refuse(400, { error: `${req.action} does not apply to ${req.key}${allowed ? ` (it takes ${allowed})` : " (it takes no act)"}`, code: "act-mismatch", item });
  if (req.action === "approve-plan") {
    if (item.planVersion === undefined) {
      return refuse(409, { error: `the hub does not say which plan version waits (an older hub); nothing was done. Upgrade the hub, or run: mesh goal approve ${item.goal ?? ""}`, code: "act-hub-old", item });
    }
    if (item.planVersion !== req.planVersion) return refuse(409, { error: `the plan of ${item.goal ?? ""} changed: v${item.planVersion} waits now, you saw v${String(req.planVersion)}; nothing was done`, code: "act-stale", item });
  }
  const call = hubCall(req, item);
  let result: unknown;
  try {
    result = await deps.post(call.path, call.body, randomUUID());
  } catch (e) {
    throw readError(e);
  }
  deps.log?.(`act: ${req.action} ${req.key}${req.planVersion !== undefined ? ` v${req.planVersion}` : ""} (${req.surface})`);
  const after = await deps.attention().catch(() => null);
  return { status: 200, body: { ok: true, action: req.action, key: req.key, result, item: after?.find((a) => keyOf(a) === req.key) ?? null, attention: after } };
}

