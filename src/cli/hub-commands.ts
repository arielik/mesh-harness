// M2 commands that talk to the hub: login, logout, whoami, goal, next, take, answer, autopilot,
// and `mesh hub init` (writes a starter mesh-hub.yaml).

import { randomBytes } from "node:crypto";
import { hostname as osHostname, userInfo } from "node:os";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline/promises";
import { stringify, parse as parseYaml } from "yaml";
import { z } from "zod";
import { sha256 } from "../auth/index.ts";
import { BUILTIN_PRESETS, instantiate, parsePreset, presetKindProblem, presetText, repoMatches, type Preset } from "../core/index.ts";
import { NICKNAME_RULE, nicknameOk, PlanAc, PlanInput, writeFileAtomic, type Goal, type GoalDetail, type GoalMembership, type Step, type TopicView, type TrailFile } from "../protocol/index.ts";
import { DaemonClient } from "./client.ts";
import type { Command } from "./commands.ts";
import { loadConfig, parseArgs, type CliEnv } from "./context.ts";
import { clearCredentials, HubClient, hubFetch, installId, loadCredentials, saveCredentials } from "./hub-client.ts";
import { isRemoteShell, login } from "./login.ts";
import { artifactCommand, profileCommand } from "./artifact-commands.ts";
import { decideCommand, itemsCommand } from "./review-commands.ts";
import { autoNickname, machineCommand, machinesCommand, setNickname } from "./machine-commands.ts";
import { deciderCommand } from "./decider-commands.ts";
import { renderGoal } from "./show.ts";
import { writeTrailHere } from "./trail-files.ts";

const stepLine = (s: Step) => `${s.id.padEnd(20)} ${s.state.padEnd(8)} ${s.kind.padEnd(9)} ${(s.repo || "-").padEnd(18)} ${s.holderUser ? `@${s.holderUser} ` : ""}${s.title}`;

const LOGIN_USAGE = [
  "usage: mesh login --hub https://mesh.example [--provider ID] [--token T] [--device] [--no-browser | --local] [--name <nickname>|auto]",
  "  --name  also name this machine on the hub (as mesh machine name does); auto = <os-user>-<host>, e.g. ghost2-arthas",
].join("\n");

export function loginCommand(c: CliEnv): Command {
  return {
    name: "login",
    help: LOGIN_USAGE,
    summary: "log in to a mesh hub: mesh login --hub URL [--provider ID] [--token T] [--device] [--no-browser | --local] [--name <nickname>|auto]",
    async run(args) {
      const a = parseArgs(args, ["hub", "provider", "token", "name"]);
      const hub = a.str("hub") ?? loadCredentials(c.paths)?.hub ?? c.env.MESH_HUB;
      if (!hub) {
        c.io.err(LOGIN_USAGE);
        return 2;
      }
      // Check the nickname before logging in, so a typo costs no login.
      const rawName = a.str("name");
      if (a.has("name") && rawName === undefined) {
        c.io.err(LOGIN_USAGE);
        return 2;
      }
      let nickname: string | undefined;
      if (rawName === "auto") {
        nickname = autoNickname(userInfo().username, osHostname());
        if (!nickname) {
          c.io.err("--name auto found no usable <os-user>-<host> here; give a nickname: --name <nickname>");
          return 2;
        }
      } else if (rawName !== undefined) {
        if (!nicknameOk(rawName)) {
          c.io.err(NICKNAME_RULE);
          return 2;
        }
        nickname = rawName;
      }
      const ask = async (q: string) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        try {
          return await rl.question(q);
        } finally {
          rl.close();
        }
      };
      // Over SSH the browser runs on another machine and can't reach this one's localhost: paste
      // the one-time code instead. --no-browser asks for that anywhere; --local forces the redirect.
      const paste = a.has("no-browser") || (!a.has("local") && isRemoteShell(c.env));
      const readLine = async (q: string, signal: AbortSignal) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        try {
          return await rl.question(q, { signal });
        } catch {
          return "";
        } finally {
          rl.close();
        }
      };
      const r = await login({
        hub,
        provider: a.str("provider"),
        token: a.str("token") ?? c.env.MESH_TOKEN,
        device: a.has("device"),
        paste,
        install: installId(c.paths),
        io: c.io,
        ...(c.runner ? { runner: c.runner } : {}),
        ...(c.readLine ? { readLine: c.readLine } : process.stdin.isTTY ? { readLine } : {}),
        ask,
      });
      saveCredentials(c.paths, { hub: hub.replace(/\/+$/, ""), token: r.token, user: r.user, ...(r.machine ? { machine: r.machine } : {}) });
      c.io.out(`Logged in to ${hub} as ${r.user.id} (${r.user.roles.join(", ")}). Your running daemon picks this up by itself.`);
      if (nickname === undefined) return 0;
      if (!r.machine) {
        c.io.err(`the hub registered no machine for this login, so it could not be named; once it has one, run: mesh machine name ${nickname}`);
        return 1;
      }
      const named = await setNickname({ hub: hub.replace(/\/+$/, ""), token: r.token, user: r.user, machine: r.machine }, r.machine, nickname);
      if ("error" in named) {
        c.io.err(`logged in, but this machine was not named ${nickname}: ${named.error}`);
        return 1;
      }
      c.io.out(`Named ${named.hostname} (${named.id}) ${named.nickname ?? nickname}.`);
      return 0;
    },
  };
}

export function logoutCommand(c: CliEnv): Command {
  return {
    name: "logout",
    summary: "log out of the hub",
    async run() {
      const creds = loadCredentials(c.paths);
      if (!creds) {
        c.io.out("Not logged in.");
        return 0;
      }
      await hubFetch(creds.hub, "POST", "/auth/logout", { token: creds.token }).catch(() => undefined);
      clearCredentials(c.paths);
      c.io.out(`Logged out of ${creds.hub}.`);
      return 0;
    },
  };
}

export function whoamiCommand(c: CliEnv): Command {
  return {
    name: "whoami",
    summary: "show who you are on the hub",
    async run() {
      const hub = HubClient.from(c.paths);
      const me = await hub.get<{ user: { id: string; name: string; roles: string[] }; machine?: string }>("/v1/me");
      c.io.out(`${me.user.id} (${me.user.name}) on ${hub.creds.hub} · roles: ${me.user.roles.join(", ")}${me.machine ? ` · machine ${me.machine}` : ""}`);
      return 0;
    },
  };
}

/** A template by name: the repo's .mesh/presets/<name>.yaml first, then the built-in ones. */
export function findPreset(cwd: string, name: string): Preset {
  return findPresetSource(cwd, name).preset;
}

/**
 * RL-3: `findPreset`, plus (for a repo file) `root`: the directory of the git checkout the file was
 * found in (the first directory from the file's up that has `.git`).
 */
export function findPresetSource(cwd: string, name: string): { preset: Preset; root?: string | undefined } {
  for (const dir of presetDirs(cwd)) {
    const f = join(dir, ".mesh", "presets", `${name}.yaml`);
    if (existsSync(f)) {
      const text = readFileSync(f, "utf8");
      // RL-19: a bad kind is refused here; parsePreset would drop it without a word.
      const problem = presetKindProblem(text);
      if (problem) throw new Error(`.mesh/presets/${name}.yaml: ${problem}`);
      return { preset: parsePreset(name, text), root: gitRootOf(dir) };
    }
  }
  const b = BUILTIN_PRESETS.find((p) => p.name === name);
  if (!b) throw new Error(`no template "${name}" (built in: ${BUILTIN_PRESETS.map((p) => p.name).join(", ")}; or .mesh/presets/${name}.yaml in this repo)`);
  return { preset: b };
}

/**
 * The directories whose `.mesh/presets/` hold repo templates: from `cwd` up to and including the
 * first one with `.git` (or up to the filesystem root when none has it), nearest first.
 */
function presetDirs(cwd: string): string[] {
  const out: string[] = [];
  for (let dir = resolve(cwd); ; ) {
    out.push(dir);
    if (existsSync(join(dir, ".git"))) break;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return out;
}

/** RL-7: the repo templates `mesh preset ls` lists: per name the nearest file, sorted by name. */
export function repoPresetFiles(cwd: string): { name: string; file: string }[] {
  const found = new Map<string, string>();
  for (const dir of presetDirs(cwd)) {
    const d = join(dir, ".mesh", "presets");
    let names: string[];
    try {
      names = readdirSync(d);
    } catch {
      continue;
    }
    for (const f of names) {
      if (!f.endsWith(".yaml")) continue;
      const name = f.slice(0, -".yaml".length);
      if (!name || found.has(name)) continue;
      const file = join(d, f);
      try {
        if (!statSync(file).isFile()) continue;
      } catch {
        continue;
      }
      found.set(name, file);
    }
  }
  return [...found].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([name, file]) => ({ name, file }));
}

function gitRootOf(from: string): string | undefined {
  for (let dir = from; ; ) {
    if (existsSync(join(dir, ".git"))) return dir;
    const up = dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
}

function readAcs(file: string | undefined): PlanAc[] | undefined {
  if (!file) return undefined;
  const raw = parseYaml(readFileSync(file, "utf8")) as unknown;
  return z.array(PlanAc).parse(Array.isArray(raw) ? raw : (raw as { acs?: unknown }).acs);
}

function readPlan(file: string): PlanInput {
  const text = readFileSync(file, "utf8");
  const raw = file.endsWith(".json") ? JSON.parse(text) : parseYaml(text);
  return PlanInput.parse(raw);
}

export function goalCommand(c: CliEnv): Command {
  const usage = [
    "usage:",
    '  mesh goal new "<title>" [--repo R] [--repos a,b] [--topics a,b] [--refs spec=SPEC-7,backlog=ROW-42] [--preset sdd-split] [--reworks G3] [--issue URL] [--priority 0-9]',
    "  mesh goal ls [--topic a,b] [--pulses] [--mine | --member <user>] [--state open|done|dropped|all]",
    "                                      # only goals with every topic given; --pulses: also goals made by pulses",
    "                                      # open: also done goals with a pending plan; +<n>: its members",
    "  mesh goal join <G>                  # follow a goal as a member; leave <G> to stop",
    "  mesh goal tag <G> <topic>…          # untag <G> <topic>… to take topics off",
    "  mesh goal show <G>",
    "  mesh goal plan <G> --file plan.yaml [--no-approve]",
    "  mesh goal plan <G> --preset sdd-split --repo R [--params k=v,k2=v2] [--acs acs.yaml] [--no-approve]",
    '  mesh goal approve <G> [--comment "…"]',
    '  mesh goal revise <G> "<comment>"',
    '  mesh goal replan <G> ["<comment>"]',
    "  mesh goal files <G> [--write]",
    '  mesh goal drop <G> [--reason "…"]   # its owner, an approver or an admin; no step may be held',
  ].join("\n");
  return {
    name: "goal",
    help: usage,
    summary: "goals and plans: new, ls, show, tag, plan, approve, revise, drop",
    async run(args) {
      const [sub, ...rest] = args;
      const a = parseArgs(rest, ["repo", "repos", "refs", "issue", "priority", "file", "comment", "preset", "reworks", "acs", "topic", "topics", "params", "reason", "member", "state"]);
      const hub = () => HubClient.from(c.paths);
      switch (sub) {
        case "new": {
          const title = a.positional.join(" ");
          if (!title) break;
          const g = await hub().post<Goal>("/v1/goals", {
            title,
            ...(a.str("repo") ? { primaryRepo: a.str("repo") } : {}),
            ...(a.str("repos") ? { repos: (a.str("repos") as string).split(",").map((r) => r.trim()).filter(Boolean) } : {}),
            ...(a.str("refs") ? { refs: Object.fromEntries((a.str("refs") as string).split(",").map((kv) => kv.split("=").map((x) => x.trim())).filter((kv) => kv.length === 2 && kv[0] && kv[1])) } : {}),
            ...(a.str("issue") ? { issueUrl: a.str("issue") } : {}),
            ...(a.str("priority") ? { priority: Number(a.str("priority")) } : {}),
            ...(a.str("reworks") ? { reworks: (a.str("reworks") as string).split(",").map((r) => r.trim()).filter(Boolean) } : {}),
            ...(a.str("topics") ?? a.str("topic") ? { topics: list(a.str("topics") ?? a.str("topic")) } : {}),
            ...(a.str("preset") ? { preset: { name: a.str("preset") as string, text: presetText(findPreset(c.cwd, a.str("preset") as string)) } } : {}),
          });
          c.io.out(`Created ${g.id} "${g.title}"${g.topics?.length ? ` [${g.topics.join(", ")}]` : ""}. Start the design with: mesh run --design ${g.id}`);
          return 0;
        }
        case "ls": {
          const topics = list(a.str("topic") ?? a.str("topics"));
          const member = a.has("mine") ? "me" : a.str("member");
          const state = a.str("state");
          const query = new URLSearchParams({
            ...(topics.length ? { topic: topics.join(",") } : {}),
            ...(a.has("pulses") ? { pulses: "1" } : {}),
            ...(member ? { member } : {}),
            ...(state ? { state } : {}),
          }).toString();
          const q = query ? `?${query}` : "";
          const { goals } = await hub().get<{ goals: (Goal & { members?: string[] })[] }>(`/v1/goals${q}`);
          if (goals.length === 0) c.io.out(member || state ? "No goals match." : topics.length ? `No goals with topic ${topics.join(" and ")}.` : "No goals yet. Create one: mesh goal new \"<title>\"");
          for (const g of goals) {
            const members = g.members?.length ? `+${g.members.length} ` : "";
            c.io.out(`${g.id.padEnd(5)} ${g.state.padEnd(18)} @${g.ownerId.padEnd(12)} ${members}${g.title}${g.trial ? " (trial)" : ""}${g.topics?.length ? `  [${g.topics.join(", ")}]` : ""}`);
          }
          return 0;
        }
        case "join":
        case "leave": {
          const id = a.positional[0];
          if (!id) break;
          const r = await hub().post<GoalMembership>(`/v1/goals/${encodeURIComponent(id)}/${sub}`, {});
          if (sub === "join") c.io.out(r.changed ? `Joined ${r.goal} (members: ${r.members.join(", ")})` : `Already a member of ${r.goal}`);
          else c.io.out(r.changed ? `Left ${r.goal}` : `Not a member of ${r.goal}`);
          return 0;
        }
        case "tag":
        case "untag": {
          const [id, ...names] = a.positional;
          const topics = list(names.join(","));
          if (!id || topics.length === 0) break;
          const g = await hub().post<Goal>(`/v1/goals/${encodeURIComponent(id)}/topics`, sub === "tag" ? { add: topics } : { remove: topics });
          c.io.out(`${g.id} topics: ${g.topics?.length ? g.topics.join(", ") : "none"} (and all)`);
          return 0;
        }
        case "show": {
          const id = a.positional[0];
          if (!id) break;
          const d = await hub().get<GoalDetail>(`/v1/goals/${encodeURIComponent(id)}`);
          c.io.out(renderGoal(d, { color: process.stdout.isTTY === true }));
          return 0;
        }
        case "plan": {
          const id = a.positional[0];
          const file = a.str("file");
          const presetName = a.str("preset");
          if (!id || (!file && !presetName)) break;
          if (presetName && !a.str("repo")) {
            c.io.err("--preset needs --repo (the repo the template's steps work in)");
            return 2;
          }
          let plan: PlanInput;
          let preset: { name: string; text: string } | undefined;
          if (file) plan = readPlan(file);
          else {
            const params = parseParams(a.has("params") ? (a.str("params") ?? "") : undefined);
            if ("error" in params) {
              c.io.err(params.error);
              return 2;
            }
            try {
              const found = findPreset(c.cwd, presetName as string);
              plan = instantiate(found, { repo: a.str("repo") as string, goal: id, acs: readAcs(a.str("acs")), params: params.params });
              // The goal records the template, so its review lineages are `<preset>|…` like a pulse's.
              preset = { name: presetName as string, text: presetText(found) };
            } catch (e) {
              // RL-1: a placeholder left in `agent` or `profile` (nothing is sent).
              if (e instanceof Error && e.message.startsWith("preset ")) {
                c.io.err(e.message);
                return 2;
              }
              throw e;
            }
          }
          const r = await hub().post<{ plan: { version: number }; detail?: GoalDetail }>(`/v1/goals/${encodeURIComponent(id)}/plan`, { ...plan, approve: !a.has("no-approve"), ...(preset ? { preset } : {}) });
          c.io.out(r.detail ? `Plan v${r.plan.version} approved; ${r.detail.steps.filter((s) => s.state === "ready").length} step(s) ready.` : `Plan v${r.plan.version} proposed; waiting for approval.`);
          return 0;
        }
        case "approve": {
          const id = a.positional[0];
          if (!id) break;
          const d = await hub().post<GoalDetail>(`/v1/goals/${encodeURIComponent(id)}/approve`, a.str("comment") ? { comment: a.str("comment") } : {});
          c.io.out(`${d.goal.id} approved; ready: ${d.steps.filter((s) => s.state === "ready").map((s) => s.id).join(", ") || "none"}`);
          return 0;
        }
        case "revise": {
          const [id, ...words] = a.positional;
          if (!id || words.length === 0) break;
          await hub().post(`/v1/goals/${encodeURIComponent(id)}/revise`, { comment: words.join(" ") });
          c.io.out(`Asked for changes to ${id}; the design session gets your comment.`);
          return 0;
        }
        case "replan": {
          const [id, ...words] = a.positional;
          if (!id) break;
          await hub().post(`/v1/goals/${encodeURIComponent(id)}/replan`, words.length ? { comment: words.join(" ") } : {});
          c.io.out(`${id}.design is open again. Continue the design with: mesh run --design ${id}`);
          return 0;
        }
        case "drop": {
          // RL-9: end any goal (its ready, blocked and parked steps are dropped).
          const id = a.positional[0];
          if (!id) break;
          const g = await hub().post<Goal>(`/v1/goals/${encodeURIComponent(id)}/drop`, a.str("reason") ? { reason: a.str("reason") } : {});
          c.io.out(`Dropped ${g.id}`);
          return 0;
        }
        case "files": {
          const id = a.positional[0];
          if (!id) break;
          const { files } = await hub().get<{ files: TrailFile[] }>(`/v1/goals/${encodeURIComponent(id)}/files`);
          if (a.has("write")) {
            const w = writeTrailHere(c.cwd, files);
            c.io.out(w.length ? `Wrote ${w.join(", ")}` : "Not inside a git checkout; nothing written.");
          } else for (const f of files) c.io.out(`# ${f.path}\n${f.text}`);
          return 0;
        }
      }
      c.io.err(usage);
      return 2;
    },
  };
}

/** "a, b,c" → ["a", "b", "c"]. */
function list(v: string | undefined): string[] {
  return (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
}

export function topicCommand(c: CliEnv): Command {
  const usage = ["usage:", "  mesh topic ls", '  mesh topic add <name> ["<description>"]', "  mesh topic rm <name>      # its creator or an admin; untags its goals", "Every goal is in the topic all."].join("\n");
  return {
    name: "topic",
    help: usage,
    summary: "topics that label goals: ls, add, rm",
    async run(args) {
      const [sub, name, ...words] = args;
      const hub = () => HubClient.from(c.paths);
      switch (sub) {
        case undefined:
        case "ls": {
          const { topics } = await hub().get<{ topics: TopicView[] }>("/v1/topics");
          for (const t of topics) c.io.out(`${t.name.padEnd(20)} ${String(t.goals).padStart(4)} goal${t.goals === 1 ? " " : "s"}  ${t.description ?? ""}${t.createdBy ? `  (@${t.createdBy})` : ""}`.trimEnd());
          if (topics.length === 1) c.io.out('No topics yet. Define one: mesh topic add dataplane "packet path work"');
          return 0;
        }
        case "add": {
          if (!name) break;
          const t = await hub().post<TopicView>("/v1/topics", { name, ...(words.length ? { description: words.join(" ") } : {}) });
          c.io.out(`Defined topic ${t.name}. Tag goals with: mesh goal tag <G> ${t.name}`);
          return 0;
        }
        case "rm": {
          if (!name) break;
          const r = await hub().post<{ name: string; goals: string[] }>(`/v1/topics/${encodeURIComponent(name)}/delete`, {});
          c.io.out(`Deleted topic ${r.name}${r.goals.length ? `; untagged ${r.goals.join(", ")}` : ""}.`);
          return 0;
        }
      }
      c.io.err(usage);
      return 2;
    },
  };
}

export function showCommand(c: CliEnv): Command {
  return {
    name: "show",
    summary: "a goal and its step DAG: mesh show <goal>",
    async run(args) {
      const [id] = args;
      if (!id) {
        c.io.err("usage: mesh show <goal>");
        return 2;
      }
      const d = await HubClient.from(c.paths).get<GoalDetail>(`/v1/goals/${encodeURIComponent(id)}`);
      c.io.out(renderGoal(d, { color: process.stdout.isTTY === true }));
      return 0;
    },
  };
}

export function nextCommand(c: CliEnv): Command {
  return {
    name: "next",
    summary: "list ready steps (all repos, or --repo R)",
    async run(args) {
      const a = parseArgs(args, ["repo", "goal"]);
      const q = new URLSearchParams({ ready: "1", ...(a.str("goal") ? { goal: a.str("goal") as string } : {}) });
      let { steps } = await HubClient.from(c.paths).get<{ steps: Step[] }>(`/v1/steps?${q}`);
      const repo = a.str("repo");
      if (repo) steps = steps.filter((s) => !s.repo || repoMatches({ id: s.repo, name: s.repo.split("/").at(-1) ?? s.repo }, repo));
      if (steps.length === 0) c.io.out("No ready steps.");
      for (const s of steps) c.io.out(stepLine(s));
      return 0;
    },
  };
}

export function takeCommand(c: CliEnv): Command {
  return {
    name: "take",
    summary: "take over a paused or stalled step: mesh take <step>",
    async run(args) {
      const [id] = args;
      if (!id) {
        c.io.err("usage: mesh take <step>");
        return 2;
      }
      const s = await HubClient.from(c.paths).post<Step>(`/v1/steps/${encodeURIComponent(id)}/take`, {});
      c.io.out(`You hold ${s.id} now. Continue with: mesh run ${s.repo || "<repo>"} --step ${s.id}`);
      return 0;
    },
  };
}

const ANSWER_USAGE = "usage: mesh answer <question id> <text>";

export function answerCommand(c: CliEnv): Command {
  return {
    name: "answer",
    help: ANSWER_USAGE,
    summary: "answer an agent's question: mesh answer <id> <text>",
    async run(args) {
      const [id, ...words] = args;
      if (!id || words.length === 0) {
        c.io.err(ANSWER_USAGE);
        return 2;
      }
      await HubClient.from(c.paths).post(`/v1/questions/${encodeURIComponent(id)}/answer`, { text: words.join(" ") });
      c.io.out("Answer sent; it reaches the session as a message.");
      return 0;
    },
  };
}

const AUTOPILOT_USAGE = "usage: mesh autopilot <session> off|nudge|chain";

export function autopilotCommand(c: CliEnv): Command {
  return {
    name: "autopilot",
    help: AUTOPILOT_USAGE,
    summary: "set a session's autopilot: mesh autopilot <session> off|nudge|chain",
    async run(args) {
      const [target, level] = args;
      if (!target || (level !== "off" && level !== "nudge" && level !== "chain")) {
        c.io.err(AUTOPILOT_USAGE);
        return 2;
      }
      const s = await new DaemonClient(loadConfig(c.paths)).autopilot(target, level);
      c.io.out(`${s.name ?? s.repo?.name ?? s.sid.slice(0, 8)}: autopilot ${level}`);
      return 0;
    },
  };
}

/** `mesh hub init`: a starter config with a token provider and freshly generated tokens. */
export function hubInit(path: string, users: string[], listen: string): { tokens: Record<string, string>; text: string } {
  if (existsSync(path)) throw new Error(`${path} already exists`);
  const tokens: Record<string, string> = {};
  for (const u of users) tokens[u] = randomBytes(24).toString("base64url");
  const config = {
    listen,
    url: `http://${listen}`,
    db: "mesh-hub.db",
    auth: {
      providers: [
        {
          id: "team",
          kind: "token",
          users: users.map((u) => ({ name: u, token_sha256: sha256(tokens[u] as string) })),
          roles: { approver: [], admin: [] },
        },
      ],
      bootstrap_admins: users.slice(0, 1).map((u) => `team:${u}`),
    },
    thresholds: { takeover_after: "4h", pause_grace: "2m", machine_offline: "15m", offer_expiry: "30m" },
  };
  const header = [
    "# mesh hub configuration. Docs: docs/plan/implementation-plan.md §4.",
    "# To add OIDC (Kanidm, Keycloak, …) append a provider like:",
    "#   - id: kanidm",
    "#     kind: oidc",
    "#     preset: kanidm",
    "#     issuer: https://idm.example/oauth2/openid/mesh",
    "#     client_id: mesh",
    "#     client_secret_env: MESH_KANIDM_SECRET",
    "#     roles: { approver: [mesh-approvers], admin: [mesh-admins] }",
    "",
  ].join("\n");
  const text = header + stringify(config);
  writeFileAtomic(path, text, { mode: 0o600 });
  return { tokens, text };
}

export function stepCommand(c: CliEnv): Command {
  const usage = [
    "usage:",
    '  mesh step approve <step> [--comment "…"] [--rule GATE-1]   a gate step',
    '  mesh step reject <step> --reopen a,b [--comment "…"]         a gate step, reopening steps',
    '  mesh step resume <step> [--comment "…"]                      a parked (or failed) step',
    "  mesh step park <step> <reason…>                              stop work on a claimed or paused step until a person resumes it",
  ].join("\n");
  return {
    name: "step",
    help: usage,
    summary: "decide gates, park and resume steps: mesh step approve|reject|resume|park <step>",
    async run(args) {
      const [sub, id, ...rest] = args;
      const a = parseArgs(rest, ["comment", "rule", "reopen"]);
      if (!id || !["approve", "reject", "resume", "park"].includes(sub ?? "")) {
        c.io.err(usage);
        return 2;
      }
      const hub = HubClient.from(c.paths);
      const path = `/v1/steps/${encodeURIComponent(id)}/${sub as string}`;
      if (sub === "park") {
        // RL-22: the reason is the rest of the line.
        const reason = rest.join(" ").trim();
        if (!reason) {
          c.io.err("mesh step park needs a reason: mesh step park <step> <reason…>");
          return 2;
        }
        const r = await hub.post<{ step: Step }>(path, { reason });
        c.io.out(`${r.step.id} parked: ${r.step.parkedReason ?? ""}`);
        return 0;
      }
      const comment = a.str("comment") ?? (a.positional.length ? a.positional.join(" ") : undefined);
      if (sub === "resume") {
        const s = await hub.post<Step>(path, comment ? { comment } : {});
        c.io.out(`${s.id} is ${s.state} again.`);
        return 0;
      }
      const reopen = a.str("reopen")?.split(",").map((x) => x.trim()).filter(Boolean);
      if (sub === "reject" && !reopen?.length) {
        c.io.err("mesh step reject needs --reopen a,b (the steps to fix)");
        return 2;
      }
      const r = await hub.post<{ step: Step; nowReady: string[]; goalDone: boolean; record?: TrailFile; files?: TrailFile[] }>(path, { ...(comment ? { comment } : {}), ...(a.str("rule") ? { rule: a.str("rule") } : {}), ...(reopen ? { reopen } : {}) });
      // The gate's record (and goal.yaml when the goal finished) go into this checkout, if it is one.
      const written = writeTrailHere(c.cwd, [...(r.record ? [r.record] : []), ...(r.files ?? [])]);
      if (written.length) c.io.out(`Wrote ${written.join(", ")}; commit them with the landing.`);
      c.io.out(sub === "approve" ? `${r.step.id} approved.${r.nowReady.length ? ` Ready: ${r.nowReady.join(", ")}.` : ""}${r.goalDone ? ` Goal ${r.step.goal} is done.` : ""}` : `${r.step.id} rejected; reopened ${reopen?.join(", ")}.`);
      return 0;
    },
  };
}

const PRESET_USAGE = "usage: mesh preset ls | show <name>";

export function presetCommand(c: CliEnv): Command {
  return {
    name: "preset",
    help: PRESET_USAGE,
    summary: "plan templates: mesh preset ls | show <name>",
    async run(args) {
      const [sub, name] = args;
      if (sub === "ls" || sub === undefined) {
        for (const p of BUILTIN_PRESETS) c.io.out(`${p.name.padEnd(14)} ${p.description}`);
        const repo = repoPresetFiles(c.cwd);
        if (repo.length === 0) c.io.out("Repo templates: .mesh/presets/<name>.yaml (a description and steps, repo \"{repo}\").");
        for (const t of repo) {
          const rel = relative(c.cwd, t.file).split(sep).join("/");
          let line: string;
          try {
            const text = readFileSync(t.file, "utf8");
            const problem = presetKindProblem(text);
            if (problem) throw new Error(problem);
            const p = parsePreset(t.name, text);
            const builtin = BUILTIN_PRESETS.some((b) => b.name === t.name);
            line = `${t.name.padEnd(14)} ${p.description || "-"}  [${rel}]${builtin ? "  (replaces the built-in)" : ""}`;
          } catch (e) {
            const msg = (e instanceof Error ? e.message : String(e)).split("\n")[0] ?? "";
            line = `${t.name.padEnd(14)} invalid: ${msg}  [${rel}]`;
          }
          c.io.out(line);
        }
        return 0;
      }
      if (sub === "show" && name) {
        c.io.out(presetText(findPreset(c.cwd, name)).trimEnd());
        return 0;
      }
      c.io.err(PRESET_USAGE);
      return 2;
    },
  };
}

export function hubCommands(c: CliEnv): Command[] {
  return [
    loginCommand(c),
    logoutCommand(c),
    whoamiCommand(c),
    goalCommand(c),
    topicCommand(c),
    showCommand(c),
    nextCommand(c),
    takeCommand(c),
    stepCommand(c),
    presetCommand(c),
    profileCommand(c),
    artifactCommand(c),
    itemsCommand(c),
    decideCommand(c),
    answerCommand(c),
    autopilotCommand(c),
    machinesCommand(c, "machines"),
    machinesCommand(c, "fleet"),
    machineCommand(c),
    deciderCommand(c),
  ];
}

/**
 * RL-1: `--params k=v,k2=v2` for a preset: split on `,`, each item on its first `=`. Undefined when
 * the flag is absent.
 */
export function parseParams(raw: string | undefined): { params?: Record<string, string> | undefined } | { error: string } {
  if (raw === undefined) return {};
  const params: Record<string, string> = {};
  for (const item of raw.split(",").map((x) => x.trim()).filter(Boolean)) {
    const eq = item.indexOf("=");
    if (eq <= 0) return { error: "--params takes k=v pairs separated by commas" };
    params[item.slice(0, eq).trim()] = item.slice(eq + 1).trim();
  }
  if (raw.trim() === "") return { error: "--params takes k=v pairs separated by commas" };
  return { params };
}
