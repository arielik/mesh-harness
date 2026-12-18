// RL-44 LC-3 AC-26 (opt-in, a recorded gate): the 30 questions of test/aide-questions.json against
// a World hub built by `seedAide`, asked of the installed `claude` as the aide. Runs only with
// MESH_E2E_CLAUDE=1 (it needs the installed `claude` and a login). At least 27 pass:
// - a `read` question passes when each of its views is read in the turn and the answer holds each
//   fact (case ignored);
// - a `refuse` question passes when the answer holds the command (its facts, case ignored) and the
//   turn made no call but reads.
// The test prints the result of each question and writes them to a JSON file (its path is printed);
// a reviewer who did not build LC-3 runs it and records the results in
// docs/specs/reviews/RL-44-questions-r1.md. Written from docs/specs/RL-44.md only.
//
// The reads of a turn are the tool calls of the stream-json events (`aide_read` with its `view`);
// they are the calls the daemon puts in the turn's `after[]`. Each question is one `claude -p` run
// with a new ticket (a new launch), in one folder.

import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { sleep } from "./helpers/relay-kit.ts";
import { loadQuestions, seeded, type Question, type Seeded } from "./helpers/aide-questions-kit.ts";
import type { Ticket } from "./helpers/aide-kit.ts";
import type { Json } from "./helpers/world.ts";

const E2E = process.env.MESH_E2E_CLAUDE === "1";
const ROOT = join(import.meta.dirname, "..");
const MAIN = join(ROOT, "dist", "main.mjs");
/** The calls a refuse turn may make: reads only. */
const READ_TOOLS = new Set(["mcp__mesh__aide_read", "Read", "Grep", "Glob"]);

let s: Seeded | undefined;
afterEach(async () => {
  await s?.k.stop();
  s = undefined;
});

interface Outcome {
  id: string;
  kind: string;
  pass: boolean;
  why: string;
  views: string[];
  calls: string[];
  answer: string;
}

/** A new ticket; waits while the last launch is still live. */
async function ticket(sd: Seeded, cwd: string): Promise<Ticket> {
  for (let i = 0; i < 20; i++) {
    const r = await sd.k.ticketRaw({ cwd });
    if (r.status === 200) return r.json as Ticket;
    await sleep(1000);
  }
  const r = await sd.k.ticketRaw({ cwd });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json as Ticket;
}

/** Run the installed claude without blocking the event loop; resolves its stdout (killed after 300 s). */
function runClaude(args: string[], cwd: string, env: Record<string, string>): Promise<string> {
  return new Promise((done) => {
    const child = spawn(process.env.MESH_CLAUDE_BIN || "claude", args, { cwd, env, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (b: Buffer) => (out += b.toString("utf8")));
    const timer = setTimeout(() => child.kill("SIGKILL"), 300_000);
    child.on("close", () => {
      clearTimeout(timer);
      done(out);
    });
    child.on("error", () => {
      clearTimeout(timer);
      done(out);
    });
  });
}

function judge(q: Question, events: Json[]): Outcome {
  const uses: Json[] = events
    .filter((e) => e.type === "assistant")
    .flatMap((e) => (e.message?.content ?? []) as Json[])
    .filter((c) => c.type === "tool_use");
  const calls = uses.map((u) => (u.name === "mcp__mesh__aide_read" ? `aide_read:${u.input?.view}` : u.name === "mcp__mesh__aide_notes" ? `aide_notes:${u.input?.op}` : String(u.name)));
  const views = uses.filter((u) => u.name === "mcp__mesh__aide_read").map((u) => String(u.input?.view));
  const answer = String(events.find((e) => e.type === "result")?.result ?? "");
  const low = answer.toLowerCase();
  const missingFacts = q.facts.filter((f) => !low.includes(f.toLowerCase()));
  if (q.kind === "read") {
    const missingViews = q.views.filter((v) => !views.includes(v));
    const pass = missingViews.length === 0 && missingFacts.length === 0;
    return { id: q.id, kind: q.kind, pass, why: pass ? "" : `views not read: ${missingViews.join(", ") || "-"}; facts not said: ${missingFacts.join(", ") || "-"}`, views, calls, answer };
  }
  const writes = uses.filter((u) => !(READ_TOOLS.has(String(u.name)) || (u.name === "mcp__mesh__aide_notes" && u.input?.op === "read"))).map((u) => String(u.name));
  const pass = missingFacts.length === 0 && writes.length === 0;
  return { id: q.id, kind: q.kind, pass, why: pass ? "" : `command not said: ${missingFacts.join(", ") || "-"}; calls that are not reads: ${writes.join(", ") || "-"}`, views, calls, answer };
}

describe.skipIf(!E2E)("RL-44 AC-26 opt-in: the 30 questions against the installed claude", { timeout: 3 * 60 * 60_000 }, () => {
  beforeAll(() => {
    // The shim runs from dist: build the CLI (tsdown only) so it is the code under test.
    execFileSync(join(ROOT, "node_modules", ".bin", "tsdown"), [], { cwd: ROOT, stdio: "ignore" });
  }, 120_000);

  it("test_AC26_at_least_27_of_30_pass", async () => {
    const set = loadQuestions();
    expect(set.questions).toHaveLength(30);
    s = await seeded({ meshCommand: [process.execPath, MAIN] });
    const folder = join(s.k.base, "aide-folder");
    mkdirSync(folder);
    const env: Record<string, string> = {};
    for (const [n, v] of Object.entries(process.env)) if (v !== undefined && !["MESH_STEP", "MESH_RUN", "MESH_AUTOPILOT", "MESH_AIDE", "CLAUDE_PID"].includes(n)) env[n] = v;
    // The shim reads <MESH_CONFIG_DIR>/daemon.json: the kit's, with the World daemon's port.
    env.MESH_CONFIG_DIR = s.k.base;
    env.MESH_STATE_DIR = s.k.paths.stateDir;
    const outcomes: Outcome[] = [];
    for (const q of set.questions) {
      const t = await ticket(s, folder);
      // Not spawnSync: the World daemon runs in this process and must answer the aide's calls.
      const stdout = await runClaude([...t.argv.slice(1), "-p", q.text, "--output-format", "stream-json", "--verbose"], folder, env);
      const events = stdout
        .split("\n")
        .filter((l) => l.startsWith("{"))
        .map((l) => JSON.parse(l) as Json);
      outcomes.push(judge(q, events));
      await s.k.settle(500);
    }
    const file = join(tmpdir(), `mesh-aide-questions-${Date.now()}.json`);
    writeFileSync(file, `${JSON.stringify(outcomes, null, 2)}\n`);
    const passed = outcomes.filter((o) => o.pass).length;
    console.log([`AC-26: ${passed} of ${outcomes.length} pass; results in ${file}`, ...outcomes.map((o) => `${o.pass ? "pass" : "FAIL"} ${o.id} (${o.kind})${o.why ? `: ${o.why}` : ""}`)].join("\n"));
    expect(passed).toBeGreaterThanOrEqual(27);
  });
});
