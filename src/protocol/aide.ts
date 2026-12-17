// RL-46 REQ-PR-1 (C-5): the aide proposes, the person confirms. The twelve actions, the arguments of
// each, and the stored proposal. Pure; imports only zod (F-13).

import { z } from "zod";

export const PROPOSAL_ACTIONS = ["say", "nudge", "label", "autopilot", "next", "assign", "withdraw", "run", "take", "stop-run", "kill", "pulse"] as const;
export type ProposalAction = (typeof PROPOSAL_ACTIONS)[number];

export const PROPOSAL_STATES = ["open", "confirmed", "done", "failed", "rejected", "expired", "stale", "superseded"] as const;
export type ProposalState = (typeof PROPOSAL_STATES)[number];

/* eslint-disable no-control-regex -- these patterns match terminal controls on purpose */
/** A character that plain text refuses ("Terms": controls, the hide set, U+2028, U+2029). */
const NOT_PLAIN = /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\u2028\u2029]/;
/** As `NOT_PLAIN`, but a line break and a tab are allowed (plain lines). */
const NOT_PLAIN_LINES = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\u2028\u2029]/;
/* eslint-enable no-control-regex */

/** The length of `s` in Unicode code points ("Terms": length). */
export const codePoints = (s: string): number => [...s].length;

/** True when `s` is plain text: no control character, no hidden character, no U+2028 or U+2029. */
export const isPlainText = (s: string): boolean => !NOT_PLAIN.test(s);
/** True when `s` is plain lines: plain text that may also hold a line break and a tab. */
export const isPlainLines = (s: string): boolean => !NOT_PLAIN_LINES.test(s);

/** A string of `min` to `max` code points. */
const sized = (min: number, max: number) => z.string().refine((s) => codePoints(s) >= min && codePoints(s) <= max, { message: `${min} to ${max} characters` });
/** Plain text of `min` to `max` code points after a trim. */
const plainTrimmed = (min: number, max: number) =>
  z
    .string()
    .refine(isPlainText, { message: "plain text: no control or hidden characters" })
    .refine((s) => codePoints(s.trim()) >= min && codePoints(s.trim()) <= max, { message: `${min} to ${max} characters after a trim` });

const selector = sized(1, 200);
const goalOrStep = sized(1, 64);

/** REQ-PR-1: one strict zod object per action. */
export const ACTION_ARGS = {
  say: z
    .object({
      to: sized(1, 200),
      text: z
        .string()
        .refine(isPlainLines, { message: "plain lines: no control or hidden characters" })
        .refine((s) => codePoints(s.trim()) >= 1 && codePoints(s.trim()) <= 2000, { message: "1 to 2000 characters after a trim" }),
    })
    .strict(),
  nudge: z.object({ session: selector }).strict(),
  label: z
    .object({
      session: selector,
      labels: z.array(z.string()).min(1).max(10),
      mode: z.enum(["set", "add", "rm"]).default("add"),
    })
    .strict(),
  autopilot: z.object({ session: selector, level: z.enum(["off", "nudge", "chain"]) }).strict(),
  next: z.object({ session: selector }).strict(),
  assign: z
    .object({
      target: goalOrStep,
      to: sized(1, 200),
      note: plainTrimmed(1, 300).optional(),
      stick: z.boolean().default(false),
    })
    .strict(),
  withdraw: z.object({ target: goalOrStep }).strict(),
  run: z
    .object({
      repo: sized(1, 200),
      prompt: z.string().refine(isPlainText, { message: "plain text: no control or hidden characters" }).optional(),
      step: goalOrStep.optional(),
      label: sized(1, 200).optional(),
    })
    .strict(),
  take: z.object({ step: goalOrStep, session: selector }).strict(),
  "stop-run": z.object({ step: goalOrStep, reason: plainTrimmed(1, 300) }).strict(),
  kill: z.object({ session: selector }).strict(),
  pulse: z.object({ id: sized(1, 64), op: z.enum(["pause", "resume", "fire"]) }).strict(),
} satisfies Record<ProposalAction, z.ZodType>;

export type ActionArgs = { [A in ProposalAction]: z.infer<(typeof ACTION_ARGS)[A]> };

/** REQ-PR-1: the `run` prompt rule beyond plain text (`prompt` reason of REQ-PR-3). */
export const isRunPrompt = (p: string): boolean => p.startsWith("/") && codePoints(p) >= 2 && codePoints(p) <= 300 && !p.includes("\n");

/**
 * RL-47 REQ-DG-7 (C-7): the origin of a turn, highest first: `person`, `digest`, `agent`. A note, an
 * instruction and a proposal take the origin of their turn.
 */
export const TurnOrigin = z.enum(["person", "digest", "agent"]);
export type TurnOrigin = z.infer<typeof TurnOrigin>;
/** RL-46 REQ-PR-1: the origin of a proposal is the origin of its turn. */
export const ProposalOrigin = TurnOrigin;
export type ProposalOrigin = TurnOrigin;

/** REQ-PR-1: the stored proposal as the routes return it (C-5). */
export const Proposal = z.object({
  id: z.number().int(),
  sid: z.string(),
  action: z.enum(PROPOSAL_ACTIONS),
  args: z.record(z.string(), z.unknown()),
  why: z.string(),
  origin: ProposalOrigin,
  unprompted: z.boolean(),
  after: z.array(z.string()),
  askedFrom: z.string().optional(),
  state: z.enum(PROPOSAL_STATES),
  createdAt: z.number(),
  expiresAt: z.number(),
  line: z.string(),
  decided: z.object({ at: z.number(), surface: z.enum(["tui", "cli"]), reason: z.string().optional() }).optional(),
  result: z.object({ ok: z.boolean(), code: z.string().optional(), message: z.string().optional() }).optional(),
});
export type Proposal = z.infer<typeof Proposal>;

/** REQ-PR-5: the body of `POST /local/proposal-decide`. */
export const ProposalDecide = z
  .object({
    id: z.number().int().positive(),
    decision: z.enum(["confirm", "reject"]),
    surface: z.enum(["tui", "cli"]).optional(),
    reason: plainTrimmed(1, 300).optional(),
    pid: z.number().int().positive().optional(),
  })
  .refine((b) => b.surface !== "cli" || b.pid !== undefined, { message: "surface cli needs a pid" });
export type ProposalDecide = z.infer<typeof ProposalDecide>;

/** REQ-PR-8: the body of `POST /local/proposal-hold`. */
export const ProposalHold = z.object({ id: z.number().int().positive(), release: z.boolean().optional() });
export type ProposalHold = z.infer<typeof ProposalHold>;
