/**
 * RL-67 REQ-DP-3: the direct form of the `t` prompt, `@payments-api,web add a CSV export`: which targets the names
 * mean, what the line under the prompt says, and its keys (Tab completes a name, then goes to the next one; ↑ ↓
 * choose a live session of that repo instead of a new one). Pure: the TUI reads the repos and sends the dispatch.
 */
import { completeDirect, parseDirect, repoNames, resolveRepo } from "../../core/index.ts";
import { NO_ROOTS_TEXT, type DispatchRepo, type DispatchRepos, type DispatchTarget, type Session } from "../../protocol/index.ts";
import { cleanLine, tildePath, whoOf } from "./render.ts";

export interface DirectState {
  /** The checkouts under the roots; undefined while they are read. */
  repos?: DispatchRepos | undefined;
  /** Why they could not be read. */
  error?: string | undefined;
  /** What ↑ ↓ chose, per name (lower case): `dir:<folder>` or `sid:<sid>`. */
  chosen: Map<string, string>;
  /** The name ↑ ↓ act on. */
  focus: number;
}

export const newDirectState = (): DirectState => ({ chosen: new Map(), focus: 0 });

/** The text is a dispatch, not a question to the aide. */
export const isDirect = (value: string): boolean => value.startsWith("@");

type Choice = { id: string; repo: DispatchRepo } | { id: string; session: Session };

interface Named {
  name: string;
  choices: Choice[];
  /** Undefined: two folders of that name, and none chosen yet. */
  pick?: Choice | undefined;
  /** Live sessions in the folder itself. */
  here: number;
}

const inDir = (s: Session, dir: string): boolean => s.cwd === dir || s.cwd.startsWith(`${dir}/`);

function named(name: string, st: DirectState, sessions: readonly Session[]): Named | undefined {
  const m = resolveRepo(st.repos?.repos ?? [], name);
  if (m.kind === "none") return undefined;
  const repos = m.kind === "one" ? [m.repo] : m.repos;
  const live = sessions.filter((s) => s.state !== "ended" && !s.launching && s.role !== "aide" && s.kind !== "print");
  const here = live.filter((s) => repos.some((r) => inDir(s, r.dir)));
  const elsewhere = live.filter((s) => !here.includes(s) && repos.some((r) => r.repo !== undefined && s.repo?.id === r.repo.id));
  const choices: Choice[] = [...repos.map((repo) => ({ id: `dir:${repo.dir}`, repo })), ...[...here, ...elsewhere].map((session) => ({ id: `sid:${session.sid}`, session }))];
  const chosen = st.chosen.get(name.toLowerCase());
  return { name, choices, here: here.length, pick: choices.find((c) => c.id === chosen) ?? (m.kind === "one" ? choices[0] : undefined) };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const sessionText = (s: Session) => `session "${cleanLine(whoOf(s))}" (${s.state.replace("_", " ")})`;

/** The line under the prompt: what Enter does. */
export function directPreview(value: string, st: DirectState, sessions: readonly Session[], home?: string): string {
  const form = parseDirect(value);
  if (!form) return "";
  if (st.error !== undefined) return st.error;
  if (!st.repos) return "reading your repos…";
  if (st.repos.roots.length === 0) return NO_ROOTS_TEXT;
  const list = (names: string[]) => names.slice(0, 8).join(" · ") + (names.length > 8 ? ` · +${names.length - 8}` : "");
  if (form.text === undefined) {
    const last = form.names.at(-1) as string;
    const near = repoNames(st.repos.repos, last);
    if (last === "") return `Tab completes a repo: ${list(near)}`;
    if (near.length > 1 || (near.length === 1 && resolveRepo(st.repos.repos, last).kind === "none")) return `Tab completes: ${list(near)}`;
  }
  const all = form.names.map((n) => named(n, st, sessions));
  const missing = form.names.filter((_, i) => all[i] === undefined);
  if (missing.length) return `no repo named ${missing.map((n) => `"${n}"`).join(", ")} under ${st.repos.roots.map((r) => tildePath(r, home)).join(", ")}`;
  const focus = Math.min(st.focus, all.length - 1);
  const f = all[focus] as Named;
  if (all.length === 1) {
    if (!f.pick) return `${plural(f.choices.filter((c) => "repo" in c).length, "folder")} named ${f.name}: ${f.choices.flatMap((c) => ("repo" in c ? [tildePath(c.repo.dir, home)] : [])).join(", ")} · ↑↓ chooses`;
    const others = f.choices.length > 1 ? " · ↑↓ chooses" : "";
    if ("session" in f.pick) return `to ${sessionText(f.pick.session)} in ${tildePath(f.pick.session.cwd, home)}${others}`;
    const r = f.pick.repo;
    return `new session in ${tildePath(r.dir, home)}${r.branch ? ` (${r.branch})` : ""}${f.here ? ` · ${plural(f.here, "live session")} here` : ""}${others}`;
  }
  const parts = (all as Named[]).map((n, i) => {
    const t = `${n.name}: ${!n.pick ? "which folder?" : "session" in n.pick ? sessionText(n.pick.session) : `new session${n.here ? ` (${n.here} live)` : ""}`}`;
    return i === focus ? `[${t}]` : t;
  });
  return `${parts.join(" · ")} · Tab next · ↑↓ chooses`;
}

/** The targets and the text to send, or why it cannot be sent. */
export function directTargets(value: string, st: DirectState, sessions: readonly Session[]): { targets: DispatchTarget[]; text: string } | { error: string } {
  const form = parseDirect(value);
  if (!form) return { error: "nothing to send" };
  if (st.error !== undefined) return { error: st.error };
  if (!st.repos) return { error: "still reading your repos; press Enter again" };
  if (st.repos.roots.length === 0) return { error: NO_ROOTS_TEXT };
  const names = [...new Set(form.names.filter((n) => n !== ""))];
  if (names.length === 0) return { error: "name a repo after the @" };
  const targets: DispatchTarget[] = [];
  for (const name of names) {
    const n = named(name, st, sessions);
    if (!n) return { error: `no repo named "${name}"` };
    if (!n.pick) return { error: `more than one folder is named ${name}; ↑↓ chooses` };
    targets.push("session" in n.pick ? { sid: n.pick.session.sid } : { dir: n.pick.repo.dir });
  }
  const text = (form.text ?? "").trim();
  return text ? { targets, text } : { error: "type the text after the repo name" };
}

/** Tab, ↑ and ↓ in the direct form: the new prompt value, or undefined when the key is not one of them. */
export function directKey(value: string, key: string, st: DirectState, sessions: readonly Session[]): string | undefined {
  const form = parseDirect(value);
  if (!form) return undefined;
  if (key === "\t") {
    if (form.text === undefined) return completeDirect(value, st.repos?.repos ?? []);
    st.focus = (st.focus + 1) % form.names.length;
    return value;
  }
  const step = key === "\x1b[A" || key === "\x1bOA" ? -1 : key === "\x1b[B" || key === "\x1bOB" ? 1 : 0;
  if (step === 0) return undefined;
  // While the names are typed, the last one; then the one Tab went to.
  const name = form.names[form.text === undefined ? form.names.length - 1 : Math.min(st.focus, form.names.length - 1)] as string;
  const n = named(name, st, sessions);
  if (n && n.choices.length > 0) {
    const at = n.pick ? n.choices.indexOf(n.pick) : step > 0 ? -1 : 0;
    st.chosen.set(name.toLowerCase(), (n.choices[(at + step + n.choices.length) % n.choices.length] as Choice).id);
  }
  return value;
}
