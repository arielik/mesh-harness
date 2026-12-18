// RL-57 D7: Remote Control on the Claude sessions mesh starts (plan docs/plans/2026-12-18-claude-restart-rc.md §3 D7, §4.5).
import type { InstalledClaude } from "../protocol/index.ts";
import { run, type Runner } from "./exec.ts";

export interface RemoteControlInput {
  /** daemon.json (`claudeRemoteControl`, default true); absent when mesh is not set up (the default applies). */
  config?: { claudeRemoteControl?: boolean | undefined } | undefined;
  /** `MESH_REMOTE_CONTROL=off` turns it off whatever the config says. */
  env: Record<string, string | undefined>;
  /** The installed Claude (D2 cache); undefined when unknown. No `--remote-control` unless `remoteControl` is true. */
  installed: Pick<InstalledClaude, "remoteControl"> | undefined;
}

/** RL-57 D7: true when the config and the environment ask for Remote Control (does not look at the installed Claude). */
export function remoteControlWanted(o: Pick<RemoteControlInput, "config" | "env">): boolean {
  if ((o.env.MESH_REMOTE_CONTROL ?? "").trim().toLowerCase() === "off") return false;
  return o.config?.claudeRemoteControl !== false;
}

/**
 * RL-57 D7 (pure): `["--remote-control", name]` when wanted (`remoteControlWanted`) and the
 * installed Claude supports it, else `[]`. Callers append it to the claude argv of an interactive
 * window (`mesh new`, the N picker, `mesh run` without --bg, a restart); never the aide or a headless run.
 */
export function remoteControlArgv(name: string, o: RemoteControlInput): string[] {
  if (!remoteControlWanted(o)) return [];
  if (o.installed?.remoteControl !== true) return [];
  // §2: without a name Claude renames the session to an auto name; keep the mesh name.
  return name ? ["--remote-control", name] : ["--remote-control"];
}

/** RL-57 D7: true when the text of `claude --help` lists the `--remote-control` option. */
export function helpListsRemoteControl(helpText: string): boolean {
  return /(^|[\s,])--remote-control(?![\w-])/m.test(helpText);
}

/**
 * RL-57 D7: whether `<bin> --help` lists `--remote-control`, for a CLI that has no daemon cache at hand
 * (`mesh new`, the N picker, `mesh run`). Undefined when the program does not run (unknown: no flag).
 */
export async function remoteControlSupport(runner: Runner = run, bin = "claude"): Promise<Pick<InstalledClaude, "remoteControl"> | undefined> {
  try {
    const r = await runner(bin, ["--help"], { timeoutMs: 10_000 });
    if (r.code !== 0) return undefined;
    return { remoteControl: helpListsRemoteControl(`${r.stdout}\n${r.stderr}`) };
  } catch {
    return undefined;
  }
}
