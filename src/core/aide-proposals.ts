// RL-46 (docs/specs/RL-46.md): the pure parts of a proposal. The names that are not proposable
// (REQ-PR-4), the checks at propose and at confirm (REQ-PR-3), the line (REQ-PR-6), the confirm line
// (REQ-PR-7), the keys of a duplicate and of a supersede, and the `say` envelope (REQ-PR-9). The
// daemon (src/daemon/aide-proposals.ts) gathers the world and stores the result.

import { isRunPrompt, MAX_LABELS, parseLabels, type Goal, type Proposal, type ProposalAction, type Pulse, type Session, type Step } from "../protocol/index.ts";
import { clean } from "./aide-views.ts";
import { isDebrief } from "./policy.ts";
import { findSession, sessionLabel } from "./session-state.ts";

// ---------- REQ-PR-4 not proposable ----------

export interface NotProposableRow {
  names: string[];
  what: string;
  command: string;
}

/** REQ-PR-4: one row per row of the forbidden table of RL-44 REQ-PK-1, with the person's command. */
export const NOT_PROPOSABLE: readonly NotProposableRow[] = [
  { names: ["draft-approve", "draft-edit", "draft-reject", "draft"], what: "a decision on a draft", command: "not on this hub yet; the person's own review" },
  { names: ["coordinator-accept", "coordinator-mute", "coordinator-auto", "mute"], what: "a decision on the coordinator", command: "not on this hub yet; the person's own review" },
  { names: ["approve", "reject", "pass", "gate", "gate-approve", "gate-reject"], what: "approve or reject a gate", command: "mesh step approve <step>, mesh step reject <step> --reopen a,b" },
  { names: ["plan-approve", "revise", "replan", "plan"], what: "approve, revise or replan a plan", command: "mesh goal approve <goal>, mesh goal revise <goal> <comment>, mesh goal replan <goal>" },
  { names: ["resume", "park"], what: "resume or park a step", command: "mesh step resume <step>, mesh step park <step> <reason>" },
  { names: ["drop"], what: "drop a goal", command: "mesh goal drop <goal>" },
  { names: ["answer"], what: "answer a question", command: "mesh answer <question id> <text>" },
  { names: ["debrief", "spot-check"], what: "a debrief or a spot check", command: "mesh debrief <step>" },
  { names: ["decide", "stage-decide"], what: "decide a review item", command: "mesh decide <review-step> <fp> accepted|deferred|dismissed --reason <text>" },
  { names: ["overrule"], what: "overrule a decision", command: "the dashboard" },
  { names: ["resolve", "sink", "retarget", "reopen"], what: "resolve, sink, retarget or reopen an item", command: "mesh items resolve ..., mesh items sink ..., mesh items retarget ..." },
  { names: ["accept", "decline"], what: "accept or decline an offer", command: "mesh accept <step>, mesh decline <step>" },
  { names: ["setup", "consent", "policy", "team-offers", "remote-stop", "share-sessions"], what: "a setting of this machine", command: "mesh setup --accept ... | --team-offers ... | --remote-stop ... | --share-sessions ..." },
  { names: ["pack-add", "pack-rm", "aide-config"], what: "the aide's packs and settings", command: "mesh aide pack add|rm ..." },
  { names: ["fleet-pause", "fleet-resume"], what: "pause or resume the fleet", command: "mesh fleet pause|resume" },
  { names: ["decider-suspend", "decider-lift"], what: "suspend or lift a decider", command: "mesh decider suspend|lift ..." },
  { names: ["pulse-add", "pulse-update", "pulse-remove", "pulse-rm"], what: "add, change or remove a pulse", command: "mesh pulse add|update|rm ..." },
  { names: ["profile", "preset", "topic", "roster", "agent"], what: "profiles, presets, topics and agents", command: "mesh profile ..., mesh preset ..., mesh topic ..., mesh agent ..." },
  { names: ["login", "logout", "upgrade", "token"], what: "the login and the install", command: "mesh login, mesh logout, mesh upgrade, mesh hub token" },
];

const ACTIONS: readonly string[] = ["say", "nudge", "label", "autopilot", "next", "assign", "withdraw", "run", "take", "stop-run", "kill", "pulse"];
const PULSE_FORBIDDEN_OPS: readonly string[] = ["add", "update", "rm", "remove"];

/** A name as REQ-PR-4 compares it: lower case, `_` and spaces read as `-`. */
const normName = (name: string): string => name.toLowerCase().replace(/[_ ]/g, "-");
/** A name as a refusal shows it (clean, at most 40 characters). */
const shownName = (name: string): string => [...clean(name)].slice(0, 40).join("");

/**
 * REQ-PR-4: the refusal `not-proposable: ...` of an action name, or undefined when the name is an
 * action (`pulse` with the `op` add, update, rm or remove is the pulse row).
 */
export function notProposable(action: string, args: unknown): string | undefined {
  const n = normName(action);
  if (n === "pulse") {
    const op = args && typeof args === "object" ? (args as Record<string, unknown>).op : undefined;
    if (typeof op !== "string" || !PULSE_FORBIDDEN_OPS.includes(normName(op))) return undefined;
    return decision(`pulse ${shownName(op)}`, NOT_PROPOSABLE.find((r) => r.names.includes("pulse-add")) as NotProposableRow);
  }
  if (ACTIONS.includes(n)) return undefined;
  const row = NOT_PROPOSABLE.find((r) => r.names.includes(n));
  if (row) return decision(shownName(action), row);
  return `not-proposable: ${shownName(action)} is not an action; the actions are ${ACTIONS.join(", ")}`;
}

const decision = (name: string, row: NotProposableRow): string => `not-proposable: ${name} is a decision for your person, not a proposal; tell them the command: ${row.command}`;

/** The action of a name that is one (as REQ-PR-4 compares names), else undefined. */
export function proposalActionOf(action: string): ProposalAction | undefined {
  const n = normName(action);
  return ACTIONS.includes(n) ? (n as ProposalAction) : undefined;
}

// ---------- REQ-PR-3 the world and the checks ----------

/** One machine of `GET /v1/fleet`, as the checks use it. */
export interface WorldMachine {
  id: string;
  hostname: string;
  nickname?: string | undefined;
  current: boolean;
  sessions: readonly { sid: string; name?: string | undefined; repo?: string | undefined; state: string; step?: string | undefined }[];
}

/** What the daemon read for one check (REQ-PR-3). A hub read that is absent was not made; `null` is a 404. */
export interface ProposalWorld {
  now: number;
  /** The person's user id (`GET /v1/me`), for the checks that compare a hub record with the person. */
  me?: string | undefined;
  /** The daemon has a hub login. */
  loggedIn: boolean;
  /** The daemon's sessions (ended ones too). */
  sessions: readonly Session[];
  /** The sids of the aide sessions (RL-44 `aideSession`). */
  aideSids: ReadonlySet<string>;
  /** The display name of this machine (its nickname, else its hostname). */
  thisMachine: string;
  fleet?: { machines: readonly WorldMachine[] } | undefined;
  step?: Step | null | undefined;
  goal?: { goal: Goal; steps: readonly Step[] } | null | undefined;
  pulse?: Pulse | null | undefined;
  /** The local headless runs (`runs.list()`). */
  runs?: readonly { step: string; state: string }[] | undefined;
  workspaceRoots: readonly string[];
  /** The checkout of the `run` repo, or undefined when there is none. */
  checkout?: string | undefined;
  /** RL-52 REQ-CK-8: set only when the checkout is at or over the `staleCheckout` limit. */
  checkoutStale?: { count: number; ref: string; behind: number; action: "warn" | "refuse" } | undefined;
  liveCount: number;
  maxSessions?: number | undefined;
  /** tmux answers. */
  tmux: boolean;
  /** The `launchRun` dep exists. */
  launcher: boolean;
}

/** The hub reads of a check (REQ-PR-3 table); the daemon makes them together under one timer. */
export interface ProposalReads {
  fleet?: true;
  me?: true;
  step?: string;
  goal?: string;
  pulse?: string;
  /** The `run` checks read the local checkout, tmux and the launcher. */
  run?: true;
  /** The `stop-run` check reads the local runs. */
  runs?: true;
}

const isStepId = (target: string): boolean => target.includes(".");

/** REQ-PR-3: the reads of one check of `action` with the parsed `args`. */
export function proposalReads(action: ProposalAction, args: Record<string, unknown>): ProposalReads {
  const str = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : "");
  switch (action) {
    case "say":
      return str("to").includes("/") ? { fleet: true } : {};
    case "assign":
      return isStepId(str("target")) ? { step: str("target"), fleet: true } : { goal: str("target"), fleet: true };
    case "withdraw":
      return isStepId(str("target")) ? { step: str("target"), me: true } : { goal: str("target"), me: true };
    case "run":
      return { run: true, ...(typeof args.step === "string" ? { step: args.step } : {}) };
    case "take":
      return { step: str("step"), fleet: true, me: true };
    case "stop-run":
      return { runs: true, step: str("step") };
    case "pulse":
      return { pulse: str("id"), me: true };
    default:
      return {};
  }
}

export type CheckResult =
  | { ok: true; args: Record<string, unknown>; line: string; key: string; target: string; verb: string; label?: string | undefined }
  | { ok: false; reason: string; message: string };

const fail = (reason: string, message: string): CheckResult => ({ ok: false, reason, message });

/** A name from a read, as a line shows it: clean, at most `n` characters. */
const nameOf = (s: string, n = 40): string => [...clean(s)].slice(0, n).join("");
const labelOf = (s: Session): string => nameOf(sessionLabel(s));
const machineName = (m: { hostname: string; nickname?: string | undefined }): string => nameOf(m.nickname ?? m.hostname);
const titled = (id: string, title: string): string => `${nameOf(id, 64)} "${nameOf(title, 60)}"`;
const remoteLabel = (s: { sid: string; name?: string | undefined; repo?: string | undefined }): string => nameOf(s.name ?? s.repo ?? s.sid.slice(0, 8));

const AIDE_TARGET = "the aide never acts on itself or another aide session";

/** JSON with the keys of every object sorted (the duplicate key). */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

/** REQ-PR-7: the key word of `y` for an action. */
export function proposalVerb(action: ProposalAction, args: Record<string, unknown>): string {
  switch (action) {
    case "say":
      return "send";
    case "autopilot":
      return "set";
    case "next":
      return "claim";
    case "assign":
      return "offer";
    case "run":
      return "start";
    case "stop-run":
      return "stop";
    case "pulse":
      return typeof args.op === "string" ? args.op : "fire";
    default:
      return action;
  }
}

type LocalRule = "say" | "label";

/** A session argument as a local session: the `say` rules, or the `label` rules (suspended and headless allowed). */
function localSession(w: ProposalWorld, selector: string, rule: LocalRule): { s: Session } | { fail: CheckResult } {
  const s = findSession([...w.sessions], selector);
  if (!s) return { fail: fail("session-unknown", `no live session of this machine matches ${nameOf(selector)}`) };
  if (w.aideSids.has(s.sid) || s.role === "aide") return { fail: fail("aide-target", AIDE_TARGET) };
  if (rule === "say") {
    if (s.kind === "print") return { fail: fail("headless-run", `${labelOf(s)} is a headless run; it takes no message`) };
    if (s.suspended) return { fail: fail("suspended", `${labelOf(s)} is suspended (Ctrl+Z)`) };
  }
  return { s };
}

/** `<machine>[/<session>]` of `say` and `assign` against the fleet. */
function resolveTo(w: ProposalWorld, to: string, needSession: boolean): { local?: Session; machine: WorldMachine; remote?: WorldMachine["sessions"][number] } | { fail: CheckResult } {
  const i = to.indexOf("/");
  const mPart = i < 0 ? to : to.slice(0, i);
  const sPart = i < 0 ? undefined : to.slice(i + 1);
  const machines = w.fleet?.machines ?? [];
  const m = machines.find((x) => x.id === mPart) ?? machines.find((x) => x.nickname === mPart) ?? machines.find((x) => x.hostname === mPart);
  if (!m) return { fail: fail("machine-unknown", `no machine ${nameOf(mPart)} of yours`) };
  if (sPart === undefined || sPart === "") {
    if (needSession) return { fail: fail("session-unknown", `say needs a session: <machine>/<session>`) };
    return { machine: m };
  }
  if (m.current) {
    const r = localSession(w, sPart, needSession ? "say" : "label");
    if ("fail" in r) return r;
    return { machine: m, local: r.s };
  }
  const all = m.sessions.filter((s) => s.state !== "ended");
  const bySid = all.find((s) => s.sid === sPart);
  let hits = bySid ? [bySid] : all.filter((s) => s.name === sPart);
  if (hits.length === 0) hits = all.filter((s) => (s.name ?? s.repo ?? s.sid.slice(0, 8)) === sPart);
  if (hits.length === 0 && sPart.length >= 4) hits = all.filter((s) => s.sid.startsWith(sPart));
  if (hits.length === 0) return { fail: fail("session-unknown", `no session ${nameOf(sPart)} on ${machineName(m)}`) };
  if (hits.length > 1) return { fail: fail("session-ambiguous", `${nameOf(sPart)} matches several sessions on ${machineName(m)}`) };
  const s = hits[0] as WorldMachine["sessions"][number];
  if (s.name === "aide") return { fail: fail("aide-target", AIDE_TARGET) };
  return { machine: m, remote: s };
}

/** The checks of an offerable step (`assign` step and `run` with a step). */
function stepOfferable(step: Step | null | undefined, id: string): CheckResult | undefined {
  if (!step) return fail("step-unknown", `no step ${nameOf(id, 64)}`);
  if (step.kind === "gate") return fail("step-gate", `${nameOf(step.id, 64)} is a gate: your person decides it`);
  if (step.state !== "ready") return fail("step-not-ready", `${nameOf(step.id, 64)} is ${step.state}, not ready`);
  if (isDebrief(step.policy)) return fail("step-debrief", `${nameOf(step.id, 64)} is a debrief step`);
  if (step.offer?.state === "offered") return fail("step-offered", `${nameOf(step.id, 64)} is already offered`);
  return undefined;
}

/** A passed check; `label` is the session that the action names, as the result shows it. */
const ok = (action: ProposalAction, args: Record<string, unknown>, line: string, target: string, label?: string): CheckResult => ({
  ok: true,
  args,
  line,
  key: `${action}:${canonicalJson(args)}`,
  target: `${action}:${target}`,
  verb: proposalVerb(action, args),
  ...(label !== undefined ? { label } : {}),
});

/** The labels of a session after `mode` (the merge of the daemon's `labels()`). */
function mergedLabels(cur: readonly string[], labels: readonly string[], mode: string): string[] {
  if (mode === "set") return [...labels];
  if (mode === "add") return [...new Set([...cur, ...labels])].sort();
  return cur.filter((l) => !labels.includes(l));
}

/**
 * REQ-PR-3: the checks of one proposal over the world the daemon read. Pure. On success: the stored
 * (resolved) arguments, the line, the duplicate key, the supersede key and the verb.
 */
export function checkProposal(action: ProposalAction, args: Record<string, unknown>, w: ProposalWorld): CheckResult {
  const str = (k: string) => args[k] as string;
  switch (action) {
    case "say": {
      const to = str("to");
      const text = str("text");
      if (!to.includes("/")) {
        const r = localSession(w, to, "say");
        if ("fail" in r) return r.fail;
        return ok(action, { to: r.s.sid, text }, sayLine(labelOf(r.s), nameOf(w.thisMachine), text), r.s.sid, labelOf(r.s));
      }
      const r = resolveTo(w, to, true);
      if ("fail" in r) return r.fail;
      if (r.local) return ok(action, { to: r.local.sid, text }, sayLine(labelOf(r.local), machineName(r.machine), text), r.local.sid, labelOf(r.local));
      const remote = r.remote as WorldMachine["sessions"][number];
      const stored = `${r.machine.id}/${remote.sid}`;
      return ok(action, { to: stored, text }, sayLine(remoteLabel(remote), machineName(r.machine), text), stored, `${remoteLabel(remote)} on ${machineName(r.machine)}`);
    }
    case "nudge": {
      const r = localSession(w, str("session"), "say");
      if ("fail" in r) return r.fail;
      if (!r.s.step) return fail("no-step", `${labelOf(r.s)} holds no step`);
      if (r.s.state !== "idle" && r.s.state !== "stalled") return fail("not-idle", `${labelOf(r.s)} is ${r.s.state}, not idle`);
      return ok(action, { session: r.s.sid }, `Nudge ${labelOf(r.s)} to go on with step ${nameOf(r.s.step, 64)}`, r.s.sid, labelOf(r.s));
    }
    case "label": {
      const r = localSession(w, str("session"), "label");
      if ("fail" in r) return r.fail;
      const parsed = parseLabels(args.labels as string[]);
      if ("error" in parsed) return fail("bad-args", parsed.error);
      if (parsed.labels.length === 0) return fail("bad-args", "labels: give at least one label that is not blank");
      const mode = (args.mode as string | undefined) ?? "add";
      const next = mergedLabels(r.s.labels ?? [], parsed.labels, mode);
      if (next.length > MAX_LABELS) return fail("too-many-labels", `${labelOf(r.s)} would have ${next.length} labels; at most ${MAX_LABELS}`);
      const list = parsed.labels.join(", ");
      const l = labelOf(r.s);
      const line = mode === "set" ? `Set the labels of ${l} to ${list}` : mode === "add" ? `Add the labels ${list} to ${l}` : `Remove the labels ${list} from ${l}`;
      return ok(action, { session: r.s.sid, labels: parsed.labels, mode }, line, r.s.sid, l);
    }
    case "autopilot": {
      const r = localSession(w, str("session"), "label");
      if ("fail" in r) return r.fail;
      return ok(action, { session: r.s.sid, level: str("level") }, `Set the autopilot of ${labelOf(r.s)} to ${str("level")}`, r.s.sid, labelOf(r.s));
    }
    case "next": {
      const r = localSession(w, str("session"), "say");
      if ("fail" in r) return r.fail;
      if (r.s.step) return fail("has-step", `${labelOf(r.s)} holds ${nameOf(r.s.step, 64)} already`);
      if (r.s.state !== "idle") return fail("not-idle", `${labelOf(r.s)} is ${r.s.state}, not idle`);
      if (!w.loggedIn) return fail("not-logged-in", "not logged in to a hub; run: mesh login");
      return ok(action, { session: r.s.sid }, `Claim the next ready step of ${r.s.repo ? nameOf(r.s.repo.name) : "any repo"} for ${labelOf(r.s)}`, r.s.sid, labelOf(r.s));
    }
    case "assign": {
      const target = str("target");
      let what: string;
      if (isStepId(target)) {
        const bad = stepOfferable(w.step, target);
        if (bad) return bad;
        const s = w.step as Step;
        what = `step ${titled(s.id, s.title)}`;
      } else {
        if (!w.goal) return fail("goal-unknown", `no goal ${nameOf(target, 64)}`);
        const g = w.goal.goal;
        if (g.state === "done" || g.state === "dropped") return fail("goal-closed", `${nameOf(g.id, 64)} is ${g.state}`);
        what = `the ready steps of goal ${titled(g.id, g.title)}`;
      }
      const r = resolveTo(w, str("to"), false);
      if ("fail" in r) return r.fail;
      const sid = r.local?.sid ?? r.remote?.sid;
      const to = `${r.machine.id}${sid ? `/${sid}` : ""}`;
      const shown = `${machineName(r.machine)}${r.local ? `/${labelOf(r.local)}` : r.remote ? `/${remoteLabel(r.remote)}` : ""}`;
      const stick = args.stick === true;
      const note = args.note as string | undefined;
      const line = `Offer ${what} to ${shown}${stick ? ", and stick the goal to it" : ""}${note !== undefined ? `, with the note: "${note}"` : ""}`;
      return ok(action, { target, to, stick, ...(note !== undefined ? { note } : {}) }, line, target);
    }
    case "withdraw": {
      const target = str("target");
      if (isStepId(target)) {
        const s = w.step;
        if (!s) return fail("step-unknown", `no step ${nameOf(target, 64)}`);
        if (s.offer?.state !== "offered") return fail("no-offer", `${nameOf(s.id, 64)} has no open offer`);
        if (s.offer.by !== w.me) return fail("not-yours", `the offer of ${nameOf(s.id, 64)} is not yours`);
        return ok(action, { target }, `Withdraw your offer of step ${titled(s.id, s.title)}`, target);
      }
      if (!w.goal) return fail("goal-unknown", `no goal ${nameOf(target, 64)}`);
      const g = w.goal.goal;
      const mine = (g.stick !== undefined && g.stick.by === w.me) || w.goal.steps.some((s) => s.offer?.state === "offered" && s.offer.by === w.me);
      if (!mine) return fail("no-offer", `${nameOf(g.id, 64)} has no stick and no open offer of yours`);
      return ok(action, { target }, `Withdraw your offers and the stick of goal ${titled(g.id, g.title)}`, target);
    }
    case "run": {
      if (w.workspaceRoots.length === 0) return fail("no-workspace-roots", "this machine has no workspace roots (mesh setup --workspace)");
      if (!w.checkout) return fail("repo-unknown", `no checkout of ${nameOf(str("repo"))} under the workspace roots`);
      const st = w.checkoutStale;
      if (st?.action === "refuse") return fail("stale-checkout", `the checkout ${w.checkout} is ${st.count} commits behind ${st.ref} (limit ${st.behind})`);
      if (w.maxSessions !== undefined && w.liveCount >= w.maxSessions) return fail("max-sessions", `${w.liveCount} sessions are live; at most ${w.maxSessions}`);
      const prompt = args.prompt as string | undefined;
      if (prompt !== undefined && !isRunPrompt(prompt)) return fail("prompt", "the prompt is absent, or one line of at most 300 characters that starts with /");
      let labels: string[] | undefined;
      if (typeof args.label === "string") {
        const p = parseLabels(args.label);
        if ("error" in p) return fail("bad-args", p.error);
        labels = p.labels;
      }
      if (!w.tmux) return fail("no-tmux", "tmux does not answer on this machine");
      if (!w.launcher) return fail("no-launcher", "this daemon cannot start a session");
      const step = args.step as string | undefined;
      let onStep = "";
      if (step !== undefined) {
        const bad = stepOfferable(w.step, step);
        if (bad) return bad;
        onStep = ` on step ${titled((w.step as Step).id, (w.step as Step).title)} (this claims it)`;
      }
      const behind = st ? ` (the checkout is ${st.count} commits behind ${st.ref})` : "";
      const line = `Start a new session in ${w.checkout}${behind}${onStep}${labels?.length ? ` with the labels ${labels.join(", ")}` : ""}${prompt !== undefined ? `, whose first prompt is: ${prompt}` : ""}`;
      // The folder is part of the arguments: a confirm that finds another checkout is `stale` with `changed`.
      const stored = { repo: str("repo"), folder: w.checkout, ...(prompt !== undefined ? { prompt } : {}), ...(step !== undefined ? { step } : {}), ...(typeof args.label === "string" ? { label: args.label } : {}) };
      return ok(action, stored, line, `${w.checkout}:${step ?? ""}`);
    }
    case "take": {
      const r = localSession(w, str("session"), "say");
      if ("fail" in r) return r.fail;
      if (r.s.step) return fail("has-step", `${labelOf(r.s)} holds ${nameOf(r.s.step, 64)} already`);
      if (r.s.state !== "idle") return fail("not-idle", `${labelOf(r.s)} is ${r.s.state}, not idle`);
      const s = w.step;
      if (!s) return fail("step-unknown", `no step ${nameOf(str("step"), 64)}`);
      if (s.state !== "claimed" && s.state !== "paused") return fail("not-held", `${nameOf(s.id, 64)} is ${s.state}, not held`);
      if (s.holderUser !== w.me) return fail("not-yours", `${nameOf(s.id, 64)} is held by another person`);
      const holder = holderOf(w, s);
      if (holder.state === "active") return fail("holder-active", `${holder.label} works on ${nameOf(s.id, 64)}`);
      return ok(action, { step: s.id, session: r.s.sid }, `Take over step ${titled(s.id, s.title)} from ${holder.label} (${holder.state}) into ${labelOf(r.s)}`, s.id, labelOf(r.s));
    }
    case "stop-run": {
      const step = str("step");
      const held = (w.runs ?? []).some((r) => r.step === step && (r.state === "queued" || r.state === "running"));
      if (!held) return fail("not-a-run", `no headless run of this machine holds ${nameOf(step, 64)}`);
      const s = w.step;
      if (!s) return fail("step-unknown", `no step ${nameOf(step, 64)}`);
      const reason = str("reason");
      return ok(action, { step, reason }, `Stop the headless run of step ${titled(s.id, s.title)} and park the step, with the reason: "${reason}"`, step);
    }
    case "kill": {
      const r = localSession(w, str("session"), "label");
      if ("fail" in r) return r.fail;
      if (!r.s.suspended || r.s.pid === undefined) return fail("not-suspended", `${labelOf(r.s)} is not suspended`);
      return ok(action, { session: r.s.sid }, `Kill the suspended session ${labelOf(r.s)} (pid ${r.s.pid})`, r.s.sid, labelOf(r.s));
    }
    case "pulse": {
      const p = w.pulse;
      const id = str("id");
      if (!p) return fail("pulse-unknown", `no pulse ${nameOf(id, 64)}`);
      if (p.owner !== w.me) return fail("not-yours", `pulse ${nameOf(p.id, 64)} is not yours`);
      const op = str("op");
      if (op === "pause" && !p.enabled) return fail("pulse-paused", `pulse ${nameOf(p.id, 64)} is paused already`);
      if (op === "resume" && p.enabled) return fail("pulse-running", `pulse ${nameOf(p.id, 64)} runs; it is not paused`);
      const name = `${nameOf(p.id, 64)} "${nameOf(p.title, 60)}"`;
      const line = op === "pause" ? `Pause pulse ${name}` : op === "resume" ? `Resume pulse ${name}` : `Fire a slot of pulse ${name} now`;
      return ok(action, { id, op }, line, id);
    }
  }
}

/** The holder of a held step: ended (not live in the fleet), stalled (in the fleet), suspended (a local session), or active. */
function holderOf(w: ProposalWorld, s: Step): { label: string; state: "ended" | "stalled" | "suspended" | "active" } {
  const sid = s.holderSid;
  const local = sid ? w.sessions.find((x) => x.sid === sid) : undefined;
  const fleet = sid ? (w.fleet?.machines ?? []).flatMap((m) => m.sessions).find((x) => x.sid === sid && x.state !== "ended") : undefined;
  const label = local ? labelOf(local) : fleet ? remoteLabel(fleet) : sid ? nameOf(sid.slice(0, 8)) : "no session";
  if (!fleet) return { label, state: "ended" };
  if (fleet.state === "stalled") return { label, state: "stalled" };
  if (local && local.state !== "ended" && local.suspended) return { label, state: "suspended" };
  return { label, state: "active" };
}

// ---------- REQ-PR-6 the line ----------

function sayLine(label: string, machine: string, text: string): string {
  return `Send this text to ${label} on ${machine}:${text
    .split("\n")
    .map((l) => `\n> ${l}`)
    .join("")}`;
}

// ---------- REQ-PR-7 the confirm line ----------

/** A source of `after[]` as the marks show it. */
function sourceText(a: string): string {
  const read = /^read:([^:]+)(?::(.+))?$/.exec(a);
  if (read) return read[2] !== undefined ? `${read[1]} ${read[2]}` : (read[1] as string);
  const pack = /^pack:(.+)$/.exec(a);
  if (pack) return `pack ${pack[1]}`;
  return a;
}

/** REQ-PR-7: the marks part of the confirm line, in its parentheses. */
export function proposalMarks(p: Pick<Proposal, "unprompted" | "after" | "askedFrom">): string {
  const parts = ["proposed by your aide"];
  if (p.unprompted) parts.push("unprompted");
  if (p.after.length) {
    const shown = p.after.slice(0, 6).map(sourceText);
    parts.push(`after reading: ${shown.join(", ")}${p.after.length > 6 ? ` and ${p.after.length - 6} more` : ""}`);
  }
  if (p.askedFrom !== undefined) parts.push(`asked from: ${p.askedFrom}`);
  return `(${parts.join("; ")})`;
}

/** REQ-PR-7: the one grammar of the confirm line, for the TUI and the CLI. */
export function confirmLine(p: Pick<Proposal, "line" | "action" | "args" | "unprompted" | "after" | "askedFrom">, _now: number): string {
  return `${p.line}? ${proposalMarks(p)} y ${proposalVerb(p.action, p.args)} · n reject · any other key cancels`;
}

// ---------- REQ-PR-9 the say envelope ----------

const hhmm = (t: number) => new Date(t).toISOString().slice(11, 16);

/** REQ-PR-9: the text a confirmed `say` sends; the aide's text only after `> `. */
export function proposalEnvelope(text: string, confirmedAt: number): string {
  return [`MESH: from your aide, confirmed by you at ${hhmm(confirmedAt)}`, ...text.split("\n").map((l) => `> ${l}`)].join("\n");
}
