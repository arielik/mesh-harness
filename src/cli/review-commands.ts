// RL-2: `mesh items` (the items of a review lineage, with their states). RL-4: `mesh debrief`.
// RL-34: `mesh decide` (a decides_for run decides items of another goal's review).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { skillStatus } from "../claude/index.ts";
import { lineageRepo, repoName, runOf } from "../core/index.ts";
import { MESH_DEBRIEF_SKILL, RunFile, Severity, type ConsumedItem, type DebriefView, type SpotCheckView, type SpotVerdictsResult, type StageDecideResult, type ItemView, type ResolveItemResult, type ReopenItemResult, type RetargetResult, type SinkResult, type Step, type StepView, type StoredReview } from "../protocol/index.ts";
import type { Command } from "./commands.ts";
import { loadConfig, parseArgs, type CliEnv } from "./context.ts";
import { HubCallError, HubClient } from "./hub-client.ts";
import { checkoutMap, chooseCheckout } from "../core/checkouts.ts";
import { run as runProgram } from "../mux/index.ts";
import { defaultRoots } from "./repos.ts";

/**
 * The lineage named by a step: its latest review record's, else (a consuming step) its run's, else
 * (RL-40, a clean-audit finding step) its finding's, with the finding's fp and where it moved.
 */
async function lineageOfStep(hub: HubClient, id: string): Promise<{ lineage: string; finding?: { fp: string; movedTo?: string | undefined } } | undefined> {
  const latest = async (step: string): Promise<StoredReview | undefined> => {
    try {
      return (await hub.get<{ reviews: StoredReview[] }>(`/v1/steps/${encodeURIComponent(step)}/reviews`)).reviews.at(-1);
    } catch (e) {
      if (e instanceof HubCallError && e.status === 404) return undefined;
      throw e;
    }
  };
  const own = await latest(id);
  if (own) return { lineage: own.lineage };
  let step: Step;
  try {
    step = (await hub.get<StepView>(`/v1/steps/${encodeURIComponent(id)}`)).context.step;
  } catch (e) {
    if (e instanceof HubCallError && e.status === 404) return undefined;
    throw e;
  }
  if (step.finding) return { lineage: step.finding.lineage, finding: { fp: step.finding.fp, movedTo: step.movedTo } };
  if (!step.policy?.consumes) return undefined;
  const { steps } = await hub.get<{ steps: Step[] }>(`/v1/steps?goal=${encodeURIComponent(step.goal)}`);
  const run = runOf(step, steps, (s) => s.policy);
  const lineage = run ? (await latest(run.id))?.lineage : undefined;
  return lineage ? { lineage } : undefined;
}

/** RL-4: the prompt a debrief session starts with. */
export function debriefPrompt(step: string, spotCheck = false): string {
  // RL-18: a spot-check step goes through sampled decisions, not items.
  if (spotCheck)
    return `You hold the mesh spot-check step ${step}. Use the mesh-debrief skill, section Spot checks: call mesh_context, then go through the sampled decisions with me one at a time. Record each verdict with mesh_spot_check, then submit the review record with mesh_review and finish with mesh_done.`;
  return `You hold the mesh debrief step ${step}. Use the mesh-debrief skill: call mesh_context, review each item as a critic against the current code, publish the review page with a decision form for me, and wait until I submit it and type go on. Then record each decision with the state I chose (mesh_dispose, or mesh items resolve for a fixed item), submit the debrief's review record with mesh_review and finish with mesh_done.`;
}

/**
 * RL-4: `mesh debrief <step>`: checks that the caller is the debrief's assignee and that it can
 * start, then runs `mesh run <repo> --step <step> --prompt <prompt>` (which claims it and opens
 * the interactive session in tmux). RL-62 review r1 S-2: `--check` stops after the checks and the
 * warnings (exit 0: it can start), so the TUI can show them in its status line before it opens a window.
 */
const DEBRIEF_USAGE = "usage: mesh debrief <step> [--session NAME] [--no-tui] [--no-bind] [--check]";

/**
 * The checkout `mesh debrief` opens the session in: the daemon's ranked chooser (daemon.json `checkouts` map, then a
 * main checkout, then the least depth, then the newest HEAD) for the repo id, so a second clone or a worktree of the
 * same name does not make the choice ambiguous. It scans daemon.json `workspaceRoots`, else the folders `mesh run`
 * looks in. Falls back to the bare repo name (`mesh run` resolves it) when the
 * chooser finds nothing.
 */
async function debriefCheckout(c: CliEnv, repo: string): Promise<string> {
  let config: ReturnType<typeof loadConfig> | undefined;
  try {
    config = loadConfig(c.paths);
  } catch {
    config = undefined;
  }
  // The daemon's roots when set (as it chooses for runs); else the folders `mesh run` looks in.
  const roots = config?.workspaceRoots.length ? config.workspaceRoots : defaultRoots(c.cwd, []);
  const runner = c.runner ?? runProgram;
  try {
    const choice = await chooseCheckout(repo, {
      roots,
      map: checkoutMap(config?.checkouts, () => {}),
      git: (cwd, args) => runner("git", [...args], { cwd, timeoutMs: 60_000 }),
      log: () => {},
    });
    if (choice) return choice.dir;
  } catch {
    // the scan failed: mesh run resolves the name
  }
  return repo.slice(repo.lastIndexOf("/") + 1);
}

export function debriefCommand(c: CliEnv, run: (args: string[]) => Promise<number>): Command {
  return {
    name: "debrief",
    help: DEBRIEF_USAGE,
    summary: "take a debrief assigned to you and go through its items in a session: mesh debrief <step> [--session NAME] [--no-tui] [--no-bind] [--check]",
    async run(args) {
      const a = parseArgs(args, ["session", "socket-name"]);
      const step = a.positional[0];
      if (!step) {
        c.io.err(DEBRIEF_USAGE);
        return 2;
      }
      let view: DebriefView;
      let me: string;
      let current: number;
      let spotCheck: boolean;
      try {
        const hub = HubClient.from(c.paths);
        view = await hub.get<DebriefView>(`/v1/steps/${encodeURIComponent(step)}/debrief`);
        me = (await hub.get<{ user: { id: string } }>("/v1/me")).user.id;
        if (view.assignee !== me) {
          c.io.err(`${view.step} is a debrief for ${view.assignee}; only they can run it`);
          return 1;
        }
        if (view.state !== "ready" && view.state !== "claimed" && view.state !== "paused") {
          c.io.err(`${view.step} is ${view.state}; a debrief starts when it is ready`);
          return 1;
        }
        const sv = (await hub.get<StepView>(`/v1/steps/${encodeURIComponent(view.step)}`)).context.step;
        current = (sv.rounds?.length ?? 0) + 1;
        spotCheck = sv.policy?.inputs?.includes("spot-check") === true;
      } catch (e) {
        if (!(e instanceof HubCallError)) throw e;
        c.io.err(e.message);
        return 1;
      }
      if (!view.read || view.read.round !== current) c.io.err(`warning: you have not marked the pre-read of ${view.step} as read (web step panel); starting anyway`);
      if (skillStatus(c.paths.claudeDebriefSkill, MESH_DEBRIEF_SKILL) !== "current") c.io.err("warning: the mesh-debrief skill is not installed or out of date; run: mesh setup");
      if (a.has("check")) return 0;
      const session = a.str("session");
      const socket = a.str("socket-name");
      return await run([
        await debriefCheckout(c, view.repo),
        "--step",
        view.step,
        "--prompt",
        debriefPrompt(view.step, spotCheck),
        ...(session ? ["--session", session] : []),
        ...(socket ? ["--socket-name", socket] : []),
        ...(a.has("no-tui") ? ["--no-tui"] : []),
        ...(a.has("no-bind") ? ["--no-bind"] : []),
      ]);
    },
  };
}

/** RL-9: `mesh items sink <lineage> --topic <t> [--min-severity S2] [--dry-run]` (backfill). */
async function itemsSink(c: CliEnv, args: readonly string[], usage: string): Promise<number> {
  const a = parseArgs(args, ["topic", "min-severity"]);
  const lineage = a.positional[0];
  const topic = a.str("topic");
  const min = a.str("min-severity");
  if (!lineage || !topic) {
    c.io.err(usage);
    return 2;
  }
  if (min !== undefined && !Severity.safeParse(min).success) {
    c.io.err(`--min-severity is one of ${Severity.options.join(", ")}, got "${min}"`);
    return 2;
  }
  try {
    const r = await HubClient.from(c.paths).post<SinkResult>("/v1/items/sink", { lineage, topic, ...(min ? { min_severity: min } : {}), ...(a.has("dry-run") ? { dry_run: true } : {}) });
    // RL-10: one line per target repo when the items target two or more (an older hub sends no goals).
    const entries = r.goals ?? [];
    if (entries.length <= 1) {
      if (a.has("dry-run")) c.io.out(`would add ${r.added.length} to ${r.goal ?? "a new goal"}`);
      else c.io.out(`${r.goal ?? "no goal"}: added ${r.added.length}, reopened ${r.reopened.length}`);
      return 0;
    }
    for (const e of entries) {
      if (a.has("dry-run")) c.io.out(`would add ${e.added.length} to ${e.goal ?? "a new goal"} (${repoName(e.repo)})`);
      else c.io.out(`${e.goal ?? "no goal"}: added ${e.added.length}, reopened ${e.reopened.length} (${repoName(e.repo)})`);
    }
    return 0;
  } catch (e) {
    if (!(e instanceof HubCallError)) throw e;
    c.io.err(e.message);
    return 1;
  }
}

/** RL-10: `mesh items retarget <lineage> (<fp>… | --all) (--repo <r> | --from-key-path) [--dry-run]`. */
async function itemsRetarget(c: CliEnv, args: readonly string[], usage: string): Promise<number> {
  const a = parseArgs(args, ["repo"]);
  const [lineage, ...fps] = a.positional;
  const repo = a.str("repo");
  const dry = a.has("dry-run");
  if (!lineage || (fps.length > 0) === a.has("all") || a.has("repo") === a.has("from-key-path") || (a.has("repo") && !repo?.trim())) {
    c.io.err(usage);
    return 2;
  }
  try {
    const r = await HubClient.from(c.paths).post<RetargetResult>("/v1/items/retarget", {
      lineage,
      ...(fps.length ? { fps } : { all: true }),
      ...(repo !== undefined ? { repo } : { from_key_path: true }),
      ...(dry ? { dry_run: true } : {}),
    });
    c.io.out(`${dry ? "would retarget" : "retargeted"} ${r.items.length} items; moved ${r.moved.length} steps; held ${r.held.length}`);
    for (const m of r.moved) c.io.out(`${m.from} → ${m.to}`);
    for (const h of r.held) c.io.out(`held: ${h}`);
    for (const n of r.notes) c.io.out(`note: ${n}`);
    return 0;
  } catch (e) {
    if (!(e instanceof HubCallError)) throw e;
    c.io.err(e.message);
    return 1;
  }
}

/**
 * RL-41: the run a resolve or reopen is made from: `step` ($MESH_STEP) and the run's agent (`run.json` of
 * $MESH_RUN), only inside a headless run (both set); a person's call sends neither.
 */
function runCaller(c: CliEnv): { step?: string; agent?: { key: string; hash: string } } {
  const step = c.env.MESH_STEP;
  if (!step || !c.env.MESH_RUN) return {};
  const agent = runAgent(c.paths.stateDir, c.env.MESH_RUN);
  return { step, ...(agent ? { agent } : {}) };
}

/**
 * RL-40 / RL-41: the arguments of `mesh items resolve` and `mesh items reopen`: `<lineage | step id> <fp>`
 * or a finding step id alone, with the required `--<field>` text (1-500 characters after trimming).
 * Returns the hub's reply, or the exit code.
 */
async function itemsCall<T>(c: CliEnv, args: readonly string[], usage: string, verb: "resolve" | "reopen", field: "evidence" | "reason"): Promise<{ r: T; json: boolean } | number> {
  const a = parseArgs(args, [field]);
  const [target, given] = a.positional;
  const text = a.str(field)?.trim();
  // The fp may be left out only after a step id (a finding step names its own).
  if (!target || (!given && target.includes("|")) || !text) {
    c.io.err(usage);
    return 2;
  }
  if (text.length > 500) {
    c.io.err(`--${field} is at most 500 characters, got ${text.length}`);
    return 2;
  }
  try {
    const hub = HubClient.from(c.paths);
    const named = target.includes("|") ? { lineage: target } : await lineageOfStep(hub, target);
    if (!named) {
      c.io.err(`${target} has no review record`);
      return 1;
    }
    const { lineage, finding } = named;
    if (finding?.movedTo !== undefined) {
      c.io.err(`${target} was moved to ${finding.movedTo}; ${verb} that step`);
      return 1;
    }
    if (finding && given && given !== finding.fp) {
      c.io.err(`${target} is the finding step of ${finding.fp}, not ${given}`);
      return 1;
    }
    const fp = given ?? finding?.fp;
    if (!fp) {
      c.io.err(usage);
      return 2;
    }
    return { r: await hub.post<T>(`/v1/items/${verb}`, { lineage, fp, [field]: text, ...runCaller(c) }), json: a.has("json") };
  } catch (e) {
    if (!(e instanceof HubCallError)) throw e;
    c.io.err(e.message);
    return 1;
  }
}

/** RL-40: `mesh items resolve <lineage | step id> <fp> --evidence "<text>" [--json]`. */
async function itemsResolve(c: CliEnv, args: readonly string[], usage: string): Promise<number> {
  const res = await itemsCall<ResolveItemResult>(c, args, usage, "resolve", "evidence");
  if (typeof res === "number") return res;
  const { r } = res;
  if (res.json) c.io.out(JSON.stringify(r, null, 2));
  else if (!r.changed) c.io.out("already resolved");
  else c.io.out(`resolved ${r.fp} "${r.title}"; closed ${r.closed.length} finding steps; noted ${r.noted.length} held steps`);
  return 0;
}

/** RL-41: `mesh items reopen <lineage | step id> <fp> --reason "<text>" [--json]`: undo the item's newest resolve. */
async function itemsReopen(c: CliEnv, args: readonly string[], usage: string): Promise<number> {
  const res = await itemsCall<ReopenItemResult>(c, args, usage, "reopen", "reason");
  if (typeof res === "number") return res;
  const { r } = res;
  if (res.json) c.io.out(JSON.stringify(r, null, 2));
  else c.io.out(`reopened ${r.fp} "${r.title}" to ${r.to}; reopened ${r.reopened.length} finding steps; skipped ${r.skipped.length}`);
  return 0;
}

export function itemsCommand(c: CliEnv): Command {
  const usage = [
    "usage: mesh items <lineage key | step id | finding step id> [--all] [--json]",
    "       mesh items sink <lineage> --topic <t> [--min-severity S2] [--dry-run]",
    "       mesh items retarget <lineage> (<fp>… | --all) (--repo <r> | --from-key-path) [--dry-run]",
    '       mesh items resolve (<lineage | review step id> <fp> | <finding step id>) --evidence "<text>" [--json]',
    '       mesh items reopen (<lineage | review step id> <fp> | <finding step id>) --reason "<text>" [--json]',
  ].join("\n");
  return {
    name: "items",
    help: usage,
    summary:
      "items of a review lineage: <lineage key | step id> [--all] [--json]; sink <lineage> --topic <t> adds its filed items to a clean-audit goal; retarget <lineage> sets the repo its findings are about; resolve <lineage> <fp> --evidence closes one finding fixed outside an audit; reopen <lineage> <fp> --reason undoes its resolve",
    async run(args) {
      if (args[0] === "sink") return await itemsSink(c, args.slice(1), usage);
      if (args[0] === "retarget") return await itemsRetarget(c, args.slice(1), usage);
      if (args[0] === "resolve") return await itemsResolve(c, args.slice(1), usage);
      if (args[0] === "reopen") return await itemsReopen(c, args.slice(1), usage);
      const a = parseArgs(args);
      const target = a.positional[0];
      if (!target) {
        c.io.err(usage);
        return 2;
      }
      try {
        const hub = HubClient.from(c.paths);
        // RL-68: a spot-check step lists its sampled decisions, each with its item and evidence.
        if (/^G\d+\.check$/.test(target)) {
          const view = (await hub.get<StepView>(`/v1/steps/${encodeURIComponent(target)}`)).context.step;
          if (view.policy?.inputs?.includes("spot-check")) {
            const s = await hub.get<SpotCheckView>(`/v1/steps/${encodeURIComponent(target)}/spot-check`);
            if (a.has("json")) c.io.out(JSON.stringify(s, null, 2));
            else for (const x of s.samples) c.io.out(`${x.sample}  ${x.verdict?.verdict ?? "open"}  ${x.severity ?? "-"}  ${x.disposition} by ${s.agent.key}  ${x.title}`);
            return 0;
          }
        }
        const named = target.includes("|") ? { lineage: target } : await lineageOfStep(hub, target);
        if (!named) {
          c.io.err(`${target} has no review record`);
          return 1;
        }
        const { lineage, finding } = named;
        const r = await hub.get<{ lineage: string; items: ConsumedItem[] }>(`/v1/items?lineage=${encodeURIComponent(lineage)}`);
        // RL-40: a finding step lists only its own item.
        if (finding) r.items = r.items.filter((i) => i.fp === finding.fp);
        if (a.has("json")) {
          c.io.out(JSON.stringify(r, null, 2));
          return 0;
        }
        const shown = a.has("all") ? r.items : r.items.filter((i) => i.state !== "resolved");
        if (shown.length === 0) {
          c.io.out(`No items in ${lineage}.`);
          return 0;
        }
        // RL-10: the target repo after the path when it is not the lineage repo.
        const where = (i: ItemView) => (i.repo !== undefined && i.repo !== lineageRepo(lineage) ? `${i.path ?? "-"} → ${i.repo}` : (i.path ?? "-"));
        for (const i of shown) c.io.out(`${i.fp}  ${i.state}  ${i.severity}  ${i.rule}  ${where(i)}  ${i.title}`);
        return 0;
      } catch (e) {
        if (!(e instanceof HubCallError)) throw e;
        c.io.err(e.message);
        return 1;
      }
    },
  };
}

/** RL-34: the agent of the headless run `runId` (its run file), or undefined. */
function runAgent(stateDir: string, runId: string | undefined): { key: string; hash: string } | undefined {
  if (!runId || runId.includes("/") || runId.includes("..")) return undefined;
  try {
    const run = RunFile.safeParse(JSON.parse(readFileSync(join(stateDir, "runs", runId, "run.json"), "utf8")));
    return run.success && run.data.agent ? { key: run.data.agent.key, hash: run.data.agent.hash } : undefined;
  } catch {
    return undefined;
  }
}

const DECIDE_USAGE = [
  "usage: mesh decide <review-step> <fingerprint> accepted|deferred|dismissed --reason <text> [--until YYYY-MM-DD] [--requires fp,fp] [--step <held step>]",
  "       mesh decide <spot-check-step> <sample number> agree|disagree --reason <text> [--expected confirmed|accepted|deferred|dismissed] [--step <held step>]",
].join("\n");

/** RL-34: `mesh decide`: one decision of the held decides_for step (default $MESH_STEP) on an item of another goal's review. */
export function decideCommand(c: CliEnv): Command {
  return {
    name: "decide",
    help: DECIDE_USAGE,
    summary: "a headless run whose plan names a review of another goal decides one of its open items: <review-step> <fp> accepted|deferred|dismissed --reason <text>",
    async run(args) {
      const a = parseArgs(args, ["reason", "until", "requires", "step", "expected"]);
      const [review, fingerprint, disposition] = a.positional;
      const reason = a.str("reason");
      const step = a.str("step") ?? c.env.MESH_STEP;
      if (!review || !fingerprint || !disposition || a.positional.length > 3 || !reason || !step) {
        c.io.err(DECIDE_USAGE);
        return 2;
      }
      const until = a.str("until");
      const requires = a.str("requires");
      const agent = runAgent(c.paths.stateDir, c.env.MESH_RUN);
      // RL-68: a verdict on a sample of a spot check.
      if (disposition === "agree" || disposition === "disagree") {
        const expected = a.str("expected");
        try {
          const r = await HubClient.from(c.paths).post<SpotVerdictsResult>(`/v1/steps/${encodeURIComponent(step)}/spot-decisions`, {
            review,
            verdicts: [{ sample: Number(fingerprint), verdict: disposition, reason, ...(expected ? { expected } : {}) }],
            ...(agent ? { agent } : {}),
          });
          c.io.out(`sample ${fingerprint}: ${disposition}${r.advised.length ? " (left to the person)" : ""}; ${r.left} left`);
          return 0;
        } catch (e) {
          if (!(e instanceof HubCallError)) throw e;
          c.io.err(e.message);
          return 1;
        }
      }
      const d = { fingerprint, disposition, reason, ...(until ? { until } : {}), ...(requires ? { requires: requires.split(",").filter(Boolean) } : {}) };
      try {
        const r = await HubClient.from(c.paths).post<StageDecideResult>(`/v1/steps/${encodeURIComponent(step)}/stage-decisions`, { review, dispositions: [d], ...(agent ? { agent } : {}) });
        for (const x of r.applied) c.io.out(`decided ${x.fp}: ${x.disposition} (was ${x.from})`);
        return 0;
      } catch (e) {
        if (!(e instanceof HubCallError)) throw e;
        c.io.err(e.message);
        return 1;
      }
    },
  };
}
