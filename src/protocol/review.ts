import { z } from "zod";

// RL-2: review records, items, dispositions, lineage and fold. Self-contained (imports only zod):
// goal.ts imports from here, so this module never imports goal.ts.

/** `S1` is the most severe; "at or above S2" means S1 or S2. */
export const Severity = z.enum(["S1", "S2", "S3", "S4"]);
export type Severity = z.infer<typeof Severity>;

export const ItemState = z.enum(["open", "confirmed", "dismissed", "deferred", "accepted", "resolved"]);
export type ItemState = z.infer<typeof ItemState>;

export const Disposition = z.enum(["confirmed", "dismissed", "deferred", "accepted"]);
export type Disposition = z.infer<typeof Disposition>;

export const FoldMark = z.enum(["new", "repeat", "regression", "resolved"]);
export type FoldMark = z.infer<typeof FoldMark>;

const count = z.number().int().min(0);
export const Fold = z.object({ new: count, repeat: count, regression: count, resolved: count, carried: count });
export type Fold = z.infer<typeof Fold>;

/** When a conditional stage runs: at least one consumed item (at or above `min_severity`). */
export const StepWhen = z.object({ open: z.literal(true).optional(), min_severity: Severity.optional() }).strict();
export type StepWhen = z.infer<typeof StepWhen>;

export const ReviewEvidence = z
  .object({
    path: z.string().min(1).max(500),
    lines: z.tuple([z.number().int().min(1), z.number().int().min(1)]).optional(),
    note: z.string().max(1000).optional(),
  })
  .strict()
  .refine((e) => !e.lines || e.lines[0] <= e.lines[1], { message: "lines must be [start, end] with start ≤ end", path: ["lines"] });
export type ReviewEvidence = z.infer<typeof ReviewEvidence>;

/** What makes an item's identity (its fingerprint): never line numbers. */
export const ReviewKey = z
  .object({ rule: z.string().min(1).max(80), path: z.string().min(1).max(500).optional(), symbol: z.string().min(1).max(200).optional() })
  .strict();
export type ReviewKey = z.infer<typeof ReviewKey>;

/**
 * RL-10: a target repo as a caller gives it (`ReviewItem.repo`, `RetargetRequest.repo`): 1–300
 * characters after trimming, no control characters and no Unicode private-use characters (the hub
 * uses those in ids it has not written yet).
 */
export const TargetRepo = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((s) => !/[\p{Cc}\p{Co}]/u.test(s), "repo must not contain control or private-use characters");

export const ReviewItem = z
  .object({
    key: ReviewKey,
    title: z.string().min(1).max(200),
    severity: Severity,
    category: z.string().min(1).max(60),
    evidence: z.array(ReviewEvidence).max(20),
    proposal: z.string().max(4000).optional(),
    /** RL-10: the repo the finding is about (its target repo); never part of `key` or the fingerprint. */
    repo: TargetRepo.optional(),
  })
  .strict();
export type ReviewItem = z.infer<typeof ReviewItem>;

const Fp = z.string().regex(/^[a-z2-7]{16}$/, "a fingerprint is 16 characters of a-z and 2-7");

/** RL-9: the fingerprints an `accepted` fix cannot land before (they become step deps). */
export const Requires = z.array(Fp).min(1).max(20);

export const RecordDisposition = z
  .object({
    fingerprint: Fp,
    disposition: Disposition,
    reason: z.string().min(1).max(2000),
    until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "until is a date YYYY-MM-DD").optional(),
    link: z.string().min(1).max(500).optional(),
    /** RL-9: only with `accepted`. */
    requires: Requires.optional(),
  })
  .strict();
export type RecordDisposition = z.infer<typeof RecordDisposition>;

/**
 * RL-51 REQ-SPL-1: an item a stage leaves to a person on purpose, with a short reason (free text;
 * mesh-ai sends its `DeputyEscalateReason` codes).
 */
export const Escalation = z.object({ fingerprint: Fp, reason: z.string().min(1).max(500) }).strict();
export type Escalation = z.infer<typeof Escalation>;
export const Escalations = z.array(Escalation).max(500);

export const ReviewSubject = z
  .object({ repo: z.string().max(300).optional(), commit: z.string().max(64).optional(), artifact: z.string().max(40).optional() })
  .strict();
export type ReviewSubject = z.infer<typeof ReviewSubject>;

export const ReviewRecord = z
  .object({
    subject: ReviewSubject.default({}),
    coverage: z.enum(["complete", "partial"]),
    scope: z.array(z.string().min(1).max(500)).max(200).optional(),
    assessment: z.enum(["clean", "issues", "blocked"]),
    items: z.array(ReviewItem).max(500),
    dispositions: z.array(RecordDisposition).max(500).default([]),
    summary: z.string().min(1).max(8000),
  })
  .strict();
export type ReviewRecord = z.infer<typeof ReviewRecord>;

export const StoredReviewItem = ReviewItem.extend({
  fp: z.string(),
  eh: z.string().optional(),
  mark: z.enum(["new", "repeat", "regression"]).optional(),
});
export type StoredReviewItem = z.infer<typeof StoredReviewItem>;

export const StoredRecord = ReviewRecord.extend({ items: z.array(StoredReviewItem) });
export type StoredRecord = z.infer<typeof StoredRecord>;

export const Decider = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("agent"), key: z.string(), hash: z.string().optional() }),
  z.object({ kind: z.literal("person"), user: z.string() }),
]);
export type Decider = z.infer<typeof Decider>;

export const StoredReview = z.object({
  goal: z.string(),
  step: z.string(),
  round: z.number().int().min(1),
  /** The lineage key `<preset>|<repo>|<agent>`. */
  lineage: z.string(),
  raising: z.boolean(),
  /** `coverage === "complete"`. */
  complete: z.boolean(),
  record: StoredRecord,
  fold: Fold.optional(),
  /** The id of the record's `review` artifact. */
  artifact: z.string(),
  undeclaredRules: z.number().int().min(0),
  decider: Decider,
  /** The submitting user. */
  by: z.string(),
  sid: z.string().optional(),
  at: z.number(),
  /** RL-51 REQ-SPL-2: the stage's escalations (present only when not empty; never in `record`). */
  escalations: Escalations.optional(),
});
export type StoredReview = z.infer<typeof StoredReview>;

/**
 * RL-4: how a disposition was recorded: in a stage's review record, or one at a time in a debrief.
 * RL-29: `review-submit`, a whole review decided from a client.
 */
export const DispositionVia = z.enum(["stage", "debrief-session", "auto-accept", "review-submit", "overrule"]);

/** RL-31: the stage decision a person's overrule changed (its agent decider, disposition, round and time). */
export const OverruleRef = z.object({ key: z.string(), hash: z.string().optional(), disposition: Disposition, round: z.number().int(), at: z.number() });
export type OverruleRef = z.infer<typeof OverruleRef>;

/** RL-15: the decider of an auto-accept after a debrief SLA (a rule of the hub, never a person). */
export const SLA_DECIDER = { kind: "agent", key: "mesh/debrief-sla" } as const;
export type DispositionVia = z.infer<typeof DispositionVia>;

const HistoryBase = z.object({
  at: z.number(),
  goal: z.string(),
  step: z.string(),
  round: z.number().int(),
  from: ItemState.nullable(),
  to: ItemState,
});
const FoldEntry = z.object({ kind: z.literal("fold"), mark: FoldMark, carried: z.literal(true).optional() });
const DispositionEntry = z.object({
  kind: z.literal("disposition"),
  disposition: Disposition,
  reason: z.string(),
  decider: Decider,
  via: DispositionVia,
  /** RL-4: the person's own words (debrief dispositions recorded with mesh_dispose). */
  answer: z.string().optional(),
  link: z.string().optional(),
  until: z.string().optional(),
  /** RL-9: the fingerprints an accepted fix cannot land before. */
  requires: z.array(z.string()).optional(),
  /** RL-31: only with via `overrule`: the stage decision the person overruled. */
  overrules: OverruleRef.optional(),
});
/** RL-4: a debrief disposition undone from the UI (`from` = the reverted state, `to` = the restored one). */
const RevertEntry = z.object({
  kind: z.literal("revert"),
  disposition: Disposition,
  decider: z.object({ kind: z.literal("person"), user: z.string() }),
  via: z.literal("ui"),
  reason: z.string().optional(),
});
/** RL-41: a finding step a resolve closed and its state just before (what a reopen restores). */
export const ClosedStep = z.object({ step: z.string(), prior: z.enum(["ready", "blocked"]) });
export type ClosedStep = z.infer<typeof ClosedStep>;
/**
 * RL-40: an item resolved with evidence (`mesh items resolve`); `goal`, `step`, `round` are the item's `last`.
 * RL-41: `decider` (a person, or the agent of a headless run) and `closed`; both absent in RL-40's entries.
 */
const ResolveEntry = z.object({ kind: z.literal("resolve"), by: z.string(), evidence: z.string(), decider: Decider.optional(), closed: z.array(ClosedStep).optional() });
/** RL-41: a person undid the item's newest resolve (`mesh items reopen`); `goal`, `step`, `round` are the item's `last`. */
const ReopenEntry = z.object({ kind: z.literal("reopen"), by: z.string(), decider: Decider, reason: z.string() });
export const ItemHistoryEntry = HistoryBase.and(z.discriminatedUnion("kind", [FoldEntry, DispositionEntry, RevertEntry, ResolveEntry, ReopenEntry]));
export type ItemHistoryEntry = z.infer<typeof ItemHistoryEntry>;

export const DispositionRow = z.object({
  lineage: z.string(),
  fp: z.string(),
  goal: z.string(),
  step: z.string(),
  round: z.number().int(),
  disposition: Disposition,
  from: ItemState,
  reason: z.string(),
  decider: Decider,
  via: DispositionVia,
  answer: z.string().optional(),
  link: z.string().optional(),
  until: z.string().optional(),
  requires: z.array(z.string()).optional(),
  /** RL-31: only with via `overrule`. */
  overrules: OverruleRef.optional(),
  at: z.number(),
});
export type DispositionRow = z.infer<typeof DispositionRow>;

const Seen = z.object({ goal: z.string(), step: z.string(), round: z.number().int(), at: z.number() });

/** An item row as the hub stores it: `ItemView` without `history`. */
export const ItemRow = z.object({
  lineage: z.string(),
  fp: z.string(),
  state: ItemState,
  rule: z.string(),
  path: z.string().optional(),
  symbol: z.string().optional(),
  title: z.string(),
  severity: Severity,
  category: z.string(),
  eh: z.string().optional(),
  dismissedEh: z.string().optional(),
  until: z.string().optional(),
  link: z.string().optional(),
  /** RL-10: the target repo when set; absent = the lineage repo. */
  repo: z.string().optional(),
  raisedBy: z.object({ key: z.string(), hash: z.string().optional() }),
  first: Seen,
  last: Seen,
});
export type ItemRow = z.infer<typeof ItemRow>;

export const ItemView = ItemRow.extend({ history: z.array(ItemHistoryEntry) });
export type ItemView = z.infer<typeof ItemView>;
