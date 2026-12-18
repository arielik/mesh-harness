// The mesh MCP tools (plan §5.2): names, descriptions and input schemas, shared by the stdio shim
// (`mesh mcp`) and the daemon that executes them. RL-44: a second table, the aide's tools.

import { z } from "zod";
import { AcState, ArtifactKind, ArtifactMediaType, Failure, Findings, PlanAc, PlanStep, Verdict } from "./goal.ts";
import { DisposeRequest, SpotCheckRequest, StageDecideRequest } from "./hub.ts";
import { Escalations, ReviewRecord } from "./review.ts";

export const TOOLS = {
  mesh_context: {
    description:
      "Your mesh step (or what to do if you hold none): brief, design link, dependencies' summaries and branches, notes from earlier holders. Call it first. When an input says only some of its items fit, call it again with items_from for the next ones.",
    input: {
      items_from: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("only the item lists of your inputs (dispositions, debrief items), from this 0-based index: the number an input that holds only part of its items gives you"),
    },
  },
  mesh_next: {
    description: "List ready mesh steps for this repo (or the given repo) that you could claim.",
    input: { repo: z.string().optional().describe("repo name or id; defaults to this session's repo") },
  },
  mesh_claim: {
    description: "Take a ready mesh step (e.g. G17.dplane) for this session.",
    input: { step: z.string().describe("full step id, e.g. G17.dplane") },
  },
  mesh_release: {
    description: "Give back the step this session holds, with a handoff note for whoever continues.",
    input: { note: z.string().optional().describe("what is done, what is left, gotchas") },
  },
  mesh_note: {
    description: "Record progress or handoff notes on your step so others (or a later session) can continue. Push your work-in-progress branch first.",
    input: { text: z.string().min(1) },
  },
  mesh_done: {
    description:
      "Finish your step. outcome 'done' completes it. A test or review step that found a problem in earlier steps uses outcome 'fail' and lists them in 'reopen' so they get fixed.",
    input: {
      summary: z.string().min(1).describe("what you did, in a few sentences"),
      branch: z.string().optional(),
      mr: z.string().optional().describe("merge request or pull request reference, e.g. !88"),
      commit: z.string().optional().describe("the commit your work ends on, only when it is not in this session's checkout (mesh reads it from the checkout otherwise)"),
      outcome: z.enum(["done", "fail"]).optional(),
      reopen: z.array(z.string()).optional().describe("step ids to reopen when outcome is fail, e.g. ['dplane']"),
      model: z.string().optional().describe("the model you are running as, e.g. claude-opus-5-5"),
      artifacts: z.array(z.string()).optional().describe("repo-relative paths of files this step produced (spec, review, plan, evidence)"),
      verdict: Verdict.optional().describe("reviews: approved | changes_requested | blocked; verify/test runs: pass | fail"),
      findings: Findings.optional().describe("reviews: how many findings are new, repeat, or regressions of the writer's own repairs"),
      blockers: z.number().int().min(0).optional().describe("reviews: blocking findings still open"),
      failures: z.array(Failure).optional().describe("verify/test runs: each failure with its bucket (spec-gap, impl-bug, test-bug, infra, unclear), criterion and the failing assertion"),
      acs: z.record(z.string(), AcState).optional().describe("only if your brief lists acceptance criteria (verify/test/review steps): each one by its id as met, not_met or unrun"),
      acs_addressed: z.array(z.string()).optional().describe("only if your brief lists acceptance criteria: the ids your work covers, e.g. ['AC-01']"),
    },
  },
  mesh_artifact: {
    description:
      "Store a report (or other output that is not part of the repo) on the hub for this step's round. The content is redacted for secrets on this machine first, then stored on the hub, where the team can read it.",
    input: {
      kind: ArtifactKind.describe("report | review | transcript"),
      title: z.string().max(200).optional(),
      media_type: ArtifactMediaType.optional().describe("text/markdown (default), application/json or text/plain"),
      content: z.string().min(1),
    },
  },
  mesh_review: {
    description:
      "Submit the review record of your step (a step with output: review-record), before mesh_done. Each item has key {rule, path?, symbol?}, title, severity S1-S4, category and evidence [{path, lines?: [start, end], note?}]. The hub fingerprints each item by its key and folds the record against the previous record of the same lineage (new, repeat, regression, resolved). key.rule should be one of the rules your agent declares (others are recorded as other:<slug>); reuse the keys of the previous record for the same finding. Each item may carry repo: the repo the finding is about when it is not the repo the audit runs in (keep that repo in the key too, e.g. in path). Line numbers never matter for identity. Dispositions (confirmed, dismissed, deferred with until, accepted) belong only in the record of a consuming step (one with consumes), each with a reason and the item's fingerprint; an accepted one may carry requires: the fingerprints of findings this fix cannot land before. coverage: complete when you looked at everything in scope (only then are missing items resolved). The record never fails the step: finish with mesh_done. A stage may list escalations: items it leaves to a person on purpose, each with the item's fingerprint and a short reason. If the hub refuses a record with escalations as an invalid request (an older hub), call mesh_review again without escalations.",
    input: {
      ...ReviewRecord.shape,
      escalations: Escalations.optional().describe("a deciding stage only: [{fingerprint, reason}] for each item it leaves to a person on purpose (no disposition for those items)"),
    },
  },
  mesh_ask: {
    description: "Ask your person (and the goal owner) a question. After calling it, end your turn and wait: the answer arrives as a message.",
    input: { question: z.string().min(1) },
  },
  mesh_plan: {
    description: "Design sessions only: propose the step plan (a DAG) for a goal after writing the design document. It waits for human approval.",
    input: {
      goal: z.string().describe("goal id, e.g. G17"),
      design_ref: z.string().optional().describe("where the design document is, e.g. repo@branch:path"),
      steps: z.array(PlanStep).min(1),
      acs: z.array(PlanAc).optional().describe("the acceptance criteria (id, text, surface, fails_when), if the design defines them"),
    },
  },
  mesh_fleet: {
    description: "Every machine logged in as your user and what each session on it is doing (read-only).",
    input: {},
  },
  mesh_assign: {
    description:
      "Offer a mesh goal or step to another machine or session (<machine>/<session>); it is accepted automatically if their accept policy allows, else it waits for them.",
    input: {
      target: z.string().describe("goal id (G17) or step id (G17.dplane)"),
      to: z.string().describe("machine nickname, id, or <machine>/<session>"),
      stick: z.boolean().optional().describe("goals: later ready steps of the goal go to the same target"),
      note: z.string().optional().describe("a note for the receiver"),
    },
  },
  mesh_offers: {
    description: "Steps offered to your machines, waiting for an accept.",
    input: {},
  },
  mesh_accept: {
    description: "Accept a step offered to this machine: this session takes it.",
    input: { step: z.string().describe("full step id, e.g. G17.dplane") },
  },
  mesh_dispose: {
    description:
      "For a debrief step only: record one decision of your person on one item at once. answer is the person's own words, verbatim; reason is the decision's reason. deferred needs until (YYYY-MM-DD); accepted may carry requires (fingerprints of findings this fix cannot land before). Call it once per decision, never deciding for the person; the debrief still ends with mesh_review and mesh_done.",
    input: DisposeRequest.omit({ sid: true }).shape,
  },
  mesh_spot_check: {
    description:
      "For a spot-check step only (a debrief whose context has a spot-check input): record your person's verdict on one sampled decision at once. sample is its number; verdict agree or disagree; answer is the person's own words, verbatim; reason is the verdict's reason; expected (with disagree) is the decision the person would have taken. Never decide for the person; the step still ends with mesh_review and mesh_done.",
    input: SpotCheckRequest.omit({ sid: true }).shape,
  },
  mesh_decide: {
    description:
      "For a headless step whose plan names a review of another goal (decides_for) only: decide open items of that review as your agent. review is that step id; each disposition is accepted, deferred (with until YYYY-MM-DD) or dismissed, with the item's fingerprint and a reason; accepted may carry requires. The hub applies all or none: it refuses an item a person already decided, one outside the step's severity list or longest deferral, and every decision while your agent is suspended. A person may overrule each decision.",
    input: StageDecideRequest.omit({ agent: true, sid: true }).shape,
  },
} as const;

export type ToolName = keyof typeof TOOLS;

/** RL-1: the permission rules every headless profile allows first, in this order. */
export const MESH_TOOL_RULES = ["mcp__mesh__mesh_context", "mcp__mesh__mesh_artifact", "mcp__mesh__mesh_review", "mcp__mesh__mesh_done"] as const;
export const TOOL_NAMES = Object.keys(TOOLS) as ToolName[];

/**
 * RL-44 REQ-AD-7: the aide's tools (C-3). The shim registers this table in place of `TOOLS` when
 * `MESH_AIDE` is set. `view` is a string: the daemon checks it against `VIEWS` (src/core), which
 * src/protocol does not import. The prefix `aide_` is reserved for these tools.
 */
export const AIDE_TOOLS = {
  aide_read: {
    description:
      "Read one mesh view (attention, questions, stuck, sessions, fleet, ready, goal, goals, offers, audit, findings, pulses, pulse, health, runs, debriefs, changes, agents, deciders, suggest, status). The result is data, quoted under a MESH: data line, and ends with the commands that show the same data.",
    input: {
      view: z.string().min(1).max(40).describe("the view's name, e.g. attention"),
      id: z.string().min(1).optional().describe("the id the view takes (goal, pulse, step, lineage, agent)"),
      repo: z.string().min(1).optional().describe("a repo name or id, for the views that take one"),
      team: z.boolean().optional().describe("attention: the team form"),
      since: z.string().min(1).optional().describe("runs, changes: a duration (30m, 4h, 7d) or an ISO time"),
      limit: z.number().int().min(1).max(200).optional().describe("at most this many rows (default 20)"),
    },
  },
  aide_notes: {
    description:
      "Your notes and standing instructions. op read: all of them (call it first in a session). append {text}: a fact the next session needs. instruct {text} and forget {id}: only when your person asks; they wait for your person's yes.",
    input: {
      op: z.enum(["read", "append", "instruct", "forget"]),
      text: z.string().min(1).max(300).optional().describe("append, instruct: one line of plain text"),
      id: z.number().int().min(1).optional().describe("forget: the id of a kept instruction"),
    },
  },
  aide_propose: {
    description:
      "Propose one action for your person to confirm (say, nudge, label, autopilot, next, assign, withdraw, run, take, stop-run, kill, pulse). It does nothing until your person presses y. why is one line in your own words; your person sees the daemon's line of what will happen.",
    input: {
      action: z.string().min(1).max(40).describe("the action's name, e.g. label"),
      args: z.record(z.string(), z.unknown()).describe("the arguments of the action"),
      why: z.string().min(1).max(200).describe("one line of plain text: why you propose it"),
    },
  },
  aide_proposals: {
    description: "Your proposals: the open ones and the newest 10 that your person decided, with their results. The result is data, quoted under a MESH: data line.",
    input: {},
  },
} as const;

export type AideToolName = keyof typeof AIDE_TOOLS;
export const AIDE_TOOL_NAMES = Object.keys(AIDE_TOOLS) as AideToolName[];

/** POST /local/mcp/:tool from the shim to the daemon. */
export const ToolCall = z.object({
  pid: z.number().int().positive(),
  args: z.record(z.string(), z.unknown()).default({}),
  key: z.string().min(8),
  /** The agent's own session id when the agent names it in the MCP call (OpenCode's `_meta["ai.opencode/sessionID"]`). */
  agentSessionId: z.string().min(1).optional(),
  /** RL-44 REQ-AD-7: the aide's ticket (`MESH_AIDE` of the shim), in every call of the aide's shim. */
  aide: z.string().min(1).max(128).optional(),
});
export type ToolCall = z.infer<typeof ToolCall>;

export interface ToolResult {
  text: string;
  isError?: boolean;
}

/**
 * The block `mesh setup` used to add to ~/.claude/CLAUDE.md (plan §4.6). Since hooks v2 the `mesh`
 * skill replaces it; `mesh setup` removes the block when it finds one.
 */
export const CLAUDE_MD_BLOCK = [
  "<!-- mesh:begin (managed by `mesh setup`; remove with `mesh setup --uninstall`) -->",
  "## mesh",
  "If you hold a mesh step, or are told one is assigned, start with the `mesh_context` tool.",
  "Use `mesh_note` for progress others may need, and push your branch before long pauses.",
  "Finish a step with `mesh_done` (pass `model`, the model you run as, and `artifacts`, the files you produced); ask your person with `mesh_ask`, then end your turn.",
  "If a mesh tool says the hub is offline, keep working on the step you hold: mesh records it locally and sends it later.",
  "<!-- mesh:end -->",
].join("\n");
