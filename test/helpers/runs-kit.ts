// RL-30: a fake timer queue for the daemons' `after` and Claude Code's workflow files for one run.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { World } from "./world.ts";

/** A fake timer queue on the World clock: `after` schedules, `advance` runs what falls due. */
export class Timers {
  private q: { at: number; fn: () => void }[] = [];
  private w: World;
  constructor(w: World) {
    this.w = w;
  }
  after = (ms: number, fn: () => void): void => {
    this.q.push({ at: this.w.clock + ms, fn });
  };
  advance(ms: number): void {
    const end = this.w.clock + ms;
    for (;;) {
      this.q.sort((a, b) => a.at - b.at);
      const next = this.q[0];
      if (!next || next.at > end) break;
      this.q.shift();
      this.w.clock = next.at;
      next.fn();
    }
    this.w.clock = end;
  }
}

export interface WfAgent {
  id: string;
  label: string;
  type: string;
  state: string;
  durationMs?: number;
  toolCalls?: number;
  attempt?: number;
  result?: unknown;
}

/** Claude Code's files of one workflow run (as 2.1.318 writes them, test/fixtures/claude/workflow). */
export function writeWorkflow(home: string, agents: WfAgent[], run = "wf_rl30", cwd?: string): (id: string) => string {
  const session = join(home, "projects", "-work-repo", "77bcebc0-c12b-4e38-9074-6154e5d8f697");
  const sub = join(session, "subagents", "workflows", run);
  mkdirSync(sub, { recursive: true });
  mkdirSync(join(session, "workflows"), { recursive: true });
  const progress = agents.map((a, i) => ({ type: "workflow_agent", index: i + 1, label: a.label, agentId: a.id, agentType: a.type, model: "claude-opus-5-5", state: a.state, startedAt: 1793820202645, ...(a.attempt !== undefined ? { attempt: a.attempt } : { attempt: 1 }), ...(a.toolCalls !== undefined ? { toolCalls: a.toolCalls } : {}), ...(a.durationMs !== undefined ? { durationMs: a.durationMs } : {}) }));
  writeFileSync(join(session, "workflows", `${run}.json`), JSON.stringify({ runId: run, workflowName: "sdd-programme", workflowProgress: progress }));
  const journal = agents.flatMap((a) => [{ type: "started", agentId: a.id, label: a.label, phase: "Define" }, ...(a.result !== undefined ? [{ type: "result", agentId: a.id, result: a.result }] : [])]);
  writeFileSync(join(sub, "journal.jsonl"), journal.map((l) => JSON.stringify(l)).join("\n") + "\n");
  for (const a of agents) writeFileSync(join(sub, `agent-${a.id}.meta.json`), JSON.stringify({ agentType: a.type, description: a.label, workflowPhase: "Define" }));
  // Backfill finds an agent's cwd in the first line of its transcript.
  if (cwd) for (const a of agents) writeFileSync(join(sub, `agent-${a.id}.jsonl`), `${JSON.stringify({ cwd })}\n`);
  return (id: string) => join(sub, `agent-${id}.jsonl`);
}
