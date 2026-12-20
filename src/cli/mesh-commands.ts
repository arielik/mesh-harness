// The M1 commands: setup, doctor, ls, say, jump, run, tui (plan §6.2, §7, §9).

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  claudeMdInstalled,
  claudeStatePath,
  folderTrusted,
  claudeVersion,
  compareVersions,
  expectedHookKinds,
  inspectSettingsFile,
  installMcp,
  installSkill,
  skillStatus,
  uninstallSkill,
  installSettingsFile,
  mcpInstalled,
  MIN_AIDE_CLAUDE_VERSION,
  MIN_CLAUDE_VERSION,
  PROMPT_EXPANSION_SINCE,
  remoteControlArgv,
  remoteControlSupport,
  remoteControlWanted,
  run as runProgram,
  type Runner,
  uninstallClaudeMd,
  uninstallMcp,
  uninstallSettingsFile,
} from "../claude/index.ts";
import { findSession, needsLabel, sessionLabel } from "../core/index.ts";
import { installPlugin, opencodeSupported, opencodeVersion, pluginStatus, uninstallPlugin, type PluginOptions } from "../opencode/index.ts";
import { bindReturnKey, hasSession, newSession, newWindow, paneSocket, serverFromEnv, tmuxVersion, type TmuxServer } from "../mux/index.ts";
import { MESH_AIDE_TEXT } from "../core/aide-text.ts";
import { aideConfigReason, aideFolderInState, aideKeyText, AideConfig, compareSemver, HOOKS_VERSION, MESH_DEBRIEF_SKILL, MESH_SKILL, MIN_OPENCODE_VERSION, OPENCODE_PLUGIN_VERSION, parseAccept, parseLabels, ShareLevel, type DaemonConfig, type NotifyMode, type GoalDetail, type MessageResult, type Session, type Step, type UpdateCheckOffReason } from "../protocol/index.ts";
import { aideRow, proposalRows } from "./aide-commands.ts";
import { DaemonClient } from "./client.ts";
import type { Command } from "./commands.ts";
import { loadConfig, newConfig, parseArgs, saveConfig, type CliEnv } from "./context.ts";

export type { CliEnv } from "./context.ts";
import { HubClient, loadCredentials } from "./hub-client.ts";
import { hubCommands } from "./hub-commands.ts";
import { statusCommands } from "./status-commands.ts";
import { loginAndSave } from "./login.ts";
import { offerCommands } from "./offer-commands.ts";
import { debriefCommand } from "./review-commands.ts";
import { pulseCommand } from "./pulse-commands.ts";
import { agentCommand, agentsCommand } from "./roster-commands.ts";
import { assetsCommand } from "./assets.ts";
import { ledgerCommand } from "./ledger.ts";
import { defaultRoots, resolveRepo } from "./repos.ts";
import { notATopic } from "./machine-commands.ts";
import { COLUMN_KEYS, loadColumns, parseColumns, saveColumns, type ColumnKey } from "./tui/columns.ts";
import { layoutFor, LAYOUTS, loadSettings, saveSettings, type Layout } from "./tui/settings.ts";
import { ESCAPE_TIME_MAX_MS, escapeTimeHint, escapeTimeText, tmuxEscapeTime } from "./tui/keys.ts";
import { age, groupOf, labelsLine, ordered, since, table } from "./tui/render.ts";
import { jump, runTui } from "./tui/tui.ts";
import { JUMP_USAGE, jumpNext } from "./jump-next.ts";
import { markSeenFile } from "../core/seen.ts";
import { install, installInfo, installKindLabel, installText, processUpgradeDeps, restartOnly, upgradeCommand } from "./upgrade.ts";
import { reexec, selfArgv } from "./reexec.ts";
import { killCommand } from "./kill-command.ts";
import { newCommand } from "./new-session.ts";
import { restartCommand } from "./restart.ts";
import { bindNextKey, bootstrapTmux, tmuxStartDecision, tuiArgsForTmux } from "./tui-tmux.ts";
import { watchCommand } from "./watch-command.ts";
import { setupSnapshotLine, snapshotAtSetup, snapshotWhere } from "./snapshot.ts";
import { meshCacheDir } from "./startup.ts";


function client(c: CliEnv): DaemonClient {
  return new DaemonClient(loadConfig(c.paths));
}

type AgentChoice = "claude" | "opencode" | "all";

function agentChoice(v: string | undefined): AgentChoice | undefined {
  return v === "claude" || v === "opencode" || v === "all" ? v : undefined;
}

/** What the OpenCode plugin needs to know: where the daemon config is, and how to start `mesh mcp`. */
function pluginOptions(c: CliEnv): PluginOptions {
  return { daemonConfigPath: c.paths.daemonConfig, mcpCommand: [...c.self, "mcp"] };
}

/** What `mesh setup` says about the share level now in effect (when given or newly written). */
const SHARE_LINES: Record<ShareLevel, string> = {
  steps: "Only sessions holding a step will be reported to the hub. Restart the daemon to apply.",
  me: "Sessions without a step will be reported to the hub as metadata that only you can see (state, repo, name, times; no paths or text). Restart the daemon to apply.",
  all: "Sessions without a step will be reported to the hub as metadata (state, repo, name, times; no paths or text). Restart the daemon to apply.",
};

type AideEdit = { aide: Record<string, unknown>; on?: boolean; digest?: number | "off"; scope?: "person" | "machine" };

/** RL-47 REQ-DG-1: `--aide-digest off|on|N`; `on` is 15 minutes (Q6). Undefined: not a valid value. */
function digestArg(v: string | undefined): number | "off" | undefined {
  if (v === "off") return "off";
  if (v === "on") return 15;
  if (v === undefined || !/^\d{1,3}$/.test(v)) return undefined;
  const n = Number(v);
  return n >= 10 && n <= 240 ? n : undefined;
}

/**
 * RL-45 REQ-AS-1: the `aide` value after `--aide`, `--aide-dir` and `--aide-model`, from the raw value
 * of daemon.json (other keys stay). Undefined: no such flag. A refusal writes nothing.
 */
function aideFlags(a: ReturnType<typeof parseArgs>, c: CliEnv): AideEdit | { error: string; code: number } | undefined {
  if (!a.has("aide") && !a.has("aide-dir") && !a.has("aide-model") && !a.has("aide-digest") && !a.has("aide-scope")) return undefined;
  const usage = { error: "usage: mesh setup --aide on|off [--aide-dir DIR] [--aide-model M] [--aide-digest off|on|N] [--aide-scope person|machine]", code: 2 };
  const onOff = a.has("aide") ? a.str("aide") : undefined;
  if (a.has("aide") && onOff !== "on" && onOff !== "off") return usage;
  if (a.has("aide-dir") && a.str("aide-dir") === undefined) return usage;
  if (a.has("aide-model") && a.str("aide-model") === undefined) return usage;
  // RL-47 REQ-DG-1: `--aide-digest` changes only `digest`.
  const digest = a.has("aide-digest") ? digestArg(a.str("aide-digest")) : undefined;
  if (a.has("aide-digest") && digest === undefined) return { error: "--aide-digest is off, on or a number of minutes from 10 to 240", code: 1 };
  // RL-53: `--aide-scope` changes only `scope`.
  const scopeArg = a.has("aide-scope") ? a.str("aide-scope") : undefined;
  if (a.has("aide-scope") && scopeArg !== "person" && scopeArg !== "machine") return { error: "--aide-scope is person or machine", code: 2 };
  const scope = scopeArg as "person" | "machine" | undefined;
  const raw = existsSync(c.paths.daemonConfig) ? rawAideKey(c.paths.daemonConfig) : undefined;
  if (raw !== undefined) {
    const reason = aideConfigReason(raw);
    if (reason !== undefined) return { error: aideKeyText(reason), code: 1 };
  }
  const aide: Record<string, unknown> = { ...((raw as Record<string, unknown> | undefined) ?? {}) };
  if (onOff !== undefined) aide.enabled = onOff === "on";
  const dirArg = a.str("aide-dir");
  if (dirArg === "") delete aide.cwd;
  else if (dirArg !== undefined) {
    const dir = isAbsolute(dirArg) ? dirArg : resolve(c.cwd, dirArg);
    if (!existsSync(dir)) return { error: `the aide folder ${dir} does not exist`, code: 1 };
    if (aideFolderInState(dir, c.paths)) return { error: `the aide folder must be outside ${c.paths.stateDir} and ${c.paths.configDir}`, code: 1 };
    aide.cwd = dir;
  }
  const model = a.str("aide-model");
  if (model === "") delete aide.model;
  else if (model !== undefined) {
    if ([...model].length > 100) return { error: "--aide-model has 1 to 100 characters", code: 2 };
    aide.model = model;
  }
  if (digest !== undefined) aide.digest = digest;
  if (scope !== undefined) aide.scope = scope;
  const reason = aideConfigReason(aide);
  if (reason !== undefined) return { error: aideKeyText(reason), code: 1 };
  return { aide, ...(onOff !== undefined ? { on: onOff === "on" } : {}), ...(digest !== undefined ? { digest } : {}), ...(scope !== undefined ? { scope } : {}) };
}

/** RL-47 REQ-DG-1: what `mesh setup --aide-digest` prints. */
function digestLines(e: AideEdit): string[] {
  if (e.digest === undefined) return [];
  if (e.digest === "off") return ["Digests are off."];
  const w = (e.aide.wakes ?? {}) as { hour?: unknown; day?: unknown };
  const hour = typeof w.hour === "number" ? w.hour : 4;
  const day = typeof w.day === "number" ? w.day : 24;
  const lines = [
    `Digests are on: every ${e.digest} minutes, when something changed, mesh sends your aide a short list of ids and states (at most ${hour} an hour and ${day} a day). The aide acts on a digest only as your kept standing instructions say, and it only proposes. No digest is sent until you keep a standing instruction (mesh aide notes). Each digest uses model tokens of your Claude login.`,
  ];
  if (e.aide.enabled !== true) lines.push("! the supervised aide is off; digests need it: mesh setup --aide on");
  return lines;
}

/** RL-53: what `mesh setup --aide-scope` prints. */
function scopeLines(e: AideEdit): string[] {
  if (e.scope === "machine")
    return [
      "The aide scope is machine: this machine has its own aide, whatever your other machines run. It does not use the hub's aide pin: it never claims or moves it, a pin on another machine does not stop it, and a pin this machine holds is released at the next sync. mesh fleet marks only the machine that holds the pin.",
    ];
  if (e.scope === "person")
    return [
      "The aide scope is person: one aide across your machines, pinned on the hub (mesh aide move --here moves it). When another machine holds the pin, a supervised aide here stops at the next sync, as after a move; with no holder, this machine claims the pin.",
    ];
  return [];
}

/** RL-45 REQ-AS-1: what `mesh setup --aide on|off` prints. */
async function aideLines(e: AideEdit, c: CliEnv, runner: NonNullable<CliEnv["runner"]>): Promise<string[]> {
  if (e.on === false) return ["The aide is off. A running supervised aide stops at the next daemon check (within a minute); stop it now with: mesh aide stop."];
  if (e.on !== true) return [];
  const folder = typeof e.aide.cwd === "string" ? e.aide.cwd : c.paths.aideHome;
  const lines = [
    `The aide is on: on first use (t in mesh, mesh aide ask) mesh starts one confined Claude Code session in tmux (window aide of session mesh-aide) in ${folder}. It reads your mesh state through mesh and answers; it has no shell, no write and no web tool, and it never decides. Each question uses model tokens of your Claude login. The first start shows Claude's folder trust question in that window; answer it with: mesh aide (or Enter on the aide row under NEEDS YOU in mesh).`,
  ];
  if ((await runner("tmux", ["-V"], { timeoutMs: 5_000 })).code !== 0) lines.push("! tmux not found; the supervised aide needs it (mesh aide in a terminal does not).");
  return lines;
}

/**
 * RL-60: the TUI startup snapshot step of `mesh setup`, which `mesh upgrade` runs as its last step on the
 * new mesh: old versions' snapshots removed, this version's built in the background (see snapshotAtSetup).
 * Quiet where there is no snapshot (MESH_TUI_SNAPSHOT=off, run from source, no process.execve); a
 * failure is a warning line, never a failed setup.
 */
function setupSnapshot(c: CliEnv): string {
  try {
    const raw = c.self[1];
    if (raw === undefined) return "";
    let script = raw;
    try {
      script = realpathSync(raw);
    } catch {
      // As given.
    }
    const w = snapshotWhere(c.version, script, meshCacheDir(c.env, c.env.HOME || homedir()));
    const hasExecve = c.snapshot?.hasExecve ?? typeof (process as { execve?: unknown }).execve === "function";
    return setupSnapshotLine(snapshotAtSetup(w, c.env, script, hasExecve, c.snapshot?.deps));
  } catch (e) {
    return `warning: the TUI startup snapshot was not built (${(e as Error).message}); the TUI builds it on its first start.`;
  }
}

export function setupCommand(c: CliEnv): Command {
  return {
    name: "setup",
    summary: "install mesh into Claude Code, or OpenCode with --agent opencode|all (--uninstall to remove)",
    async run(args) {
      const a = parseArgs(args, ["port", "notify", "agent", "share-sessions", "share", "accept", "assignments", "max-sessions", "remote-stop", "team-offers", "update-check", "tui-tmux", "remote-control", "aide", "aide-dir", "aide-model", "aide-digest", "aide-scope"]);
      const notifyArg = a.str("notify");
      if (notifyArg !== undefined && !["desktop", "terminal", "both", "off"].includes(notifyArg)) {
        c.io.err("--notify must be desktop, terminal, both or off");
        return 2;
      }
      const shareRaw = a.str("share-sessions") ?? a.str("share");
      const shareParsed = shareRaw === undefined ? undefined : ShareLevel.safeParse(shareRaw);
      if (shareParsed && !shareParsed.success) {
        c.io.err("--share-sessions must be steps, me or all");
        return 2;
      }
      const shareArg: ShareLevel | undefined = shareParsed?.data;
      // MM-3: whose offers are accepted automatically, and what the daemon does with offers.
      let acceptArg: string[] | undefined;
      if (a.has("accept")) {
        const r = parseAccept(a.str("accept") ?? "");
        if ("error" in r) {
          c.io.err(r.error);
          return 2;
        }
        acceptArg = r.accept;
      }
      const assignRaw = a.has("assignments") ? (a.str("assignments") ?? "") : undefined;
      if (assignRaw !== undefined && assignRaw !== "deliver" && assignRaw !== "launch" && assignRaw !== "off") {
        c.io.err("--assignments must be deliver, launch or off");
        return 2;
      }
      const assignArg = assignRaw as DaemonConfig["assignments"] | undefined;
      // MM-4: how many live sessions an offer may launch into.
      let maxArg: number | "off" | undefined;
      if (a.has("max-sessions")) {
        const raw = a.str("max-sessions") ?? "";
        const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
        if (raw === "off") maxArg = "off";
        else if (Number.isInteger(n) && n >= 1 && n <= 1000) maxArg = n;
        else {
          c.io.err("--max-sessions must be a whole number from 1 to 1000, or off");
          return 2;
        }
      }
      // RL-26: the owner's consent to remote session stops and to team offers (both default off).
      const onOff = (flag: string): boolean | undefined | "bad" => {
        if (!a.has(flag)) return undefined;
        const v = a.str(flag);
        return v === "on" ? true : v === "off" ? false : "bad";
      };
      const remoteStopArg = onOff("remote-stop");
      const teamOffersArg = onOff("team-offers");
      // RL-33: whether the daemon looks for new mesh releases (default on).
      const updateCheckArg = onOff("update-check");
      // RL-56: whether the TUI started outside tmux puts itself in tmux (default on).
      const tuiTmuxArg = onOff("tui-tmux");
      // RL-57 D7: whether new Claude sessions mesh starts get --remote-control (default on).
      const remoteControlArg = onOff("remote-control");
      if (remoteStopArg === "bad" || teamOffersArg === "bad" || updateCheckArg === "bad" || tuiTmuxArg === "bad" || remoteControlArg === "bad") {
        const flag = remoteStopArg === "bad" ? "remote-stop" : teamOffersArg === "bad" ? "team-offers" : updateCheckArg === "bad" ? "update-check" : tuiTmuxArg === "bad" ? "tui-tmux" : "remote-control";
        c.io.err(`--${flag} must be on or off`);
        return 2;
      }
      // RL-45 REQ-AS-1: `--aide on|off`, `--aide-dir`, `--aide-model` change only `enabled`, `cwd`, `model`.
      const aideEdit = aideFlags(a, c);
      if (aideEdit && "error" in aideEdit) {
        c.io.err(aideEdit.error);
        return aideEdit.code;
      }
      const agent = a.has("agent") ? agentChoice(a.str("agent")) : a.has("uninstall") ? "all" : "claude";
      if (!agent) {
        c.io.err("--agent must be claude, opencode or all");
        return 2;
      }
      const claude = agent !== "opencode";
      const opencode = agent !== "claude";
      const runner = c.runner ?? runProgram;
      if (a.has("uninstall")) {
        const lines: string[] = [];
        if (opencode) {
          const p = uninstallPlugin(c.paths.opencodePlugin);
          const sk = uninstallSkill(c.paths.opencodeSkill);
          if (p.changed) lines.push(`Removed the mesh plugin ${c.paths.opencodePlugin}.`);
          if (sk.changed) lines.push(`Removed the mesh skill ${c.paths.opencodeSkill}.`);
          if (agent === "opencode" && !p.changed && !sk.changed) lines.push("mesh was not installed into OpenCode.");
          if (p.changed) lines.push("OpenCode sessions that are already open keep the plugin until they exit.");
        }
        if (!claude) {
          c.io.out(lines.join("\n"));
          return 0;
        }
        const r = uninstallSettingsFile(c.paths.claudeSettings);
        const md = uninstallClaudeMd(c.paths.claudeMd);
        const skill = uninstallSkill(c.paths.claudeSkill);
        const debriefSkill = uninstallSkill(c.paths.claudeDebriefSkill);
        const mcp = await uninstallMcp(runner);
        c.io.out(
          [
            r.changed ? `Removed mesh hooks from ${c.paths.claudeSettings}.` : "No mesh hooks were installed.",
            md.changed ? `Removed the mesh block from ${c.paths.claudeMd}.` : "",
            skill.changed ? `Removed the mesh skill ${c.paths.claudeSkill}.` : "",
            debriefSkill.changed ? `Removed the mesh-debrief skill ${c.paths.claudeDebriefSkill}.` : "",
            mcp ? "Removed the mesh MCP server." : "",
            ...lines,
          ]
            .filter(Boolean)
            .join("\n"),
        );
        return 0;
      }
      let config: DaemonConfig;
      const port = a.str("port") ? Number(a.str("port")) : undefined;
      const fresh = !existsSync(c.paths.daemonConfig);
      if (!fresh) {
        config = loadConfig(c.paths);
        if (port !== undefined) config = { ...config, port };
        if (a.has("no-notify")) config = { ...config, notify: false };
        if (notifyArg) config = { ...config, notify: notifyArg as NotifyMode };
      } else {
        config = newConfig(port);
        if (a.has("no-notify")) config.notify = false;
        if (notifyArg) config.notify = notifyArg as NotifyMode;
      }
      if (shareArg) config = { ...config, shareSessions: shareArg };
      if (acceptArg) config = { ...config, accept: acceptArg };
      if (assignArg) config = { ...config, assignments: assignArg };
      if (remoteStopArg !== undefined) config = { ...config, remoteStop: remoteStopArg };
      if (teamOffersArg !== undefined) config = { ...config, teamOffers: teamOffersArg };
      if (updateCheckArg !== undefined) config = { ...config, updateCheck: updateCheckArg };
      if (tuiTmuxArg !== undefined) config = { ...config, tuiTmux: tuiTmuxArg };
      if (remoteControlArg !== undefined) config = { ...config, claudeRemoteControl: remoteControlArg };
      if (maxArg === "off") {
        const { maxSessions: _, ...rest } = config;
        config = rest;
      } else if (maxArg !== undefined) config = { ...config, maxSessions: maxArg };
      // RL-44 REQ-AD-4: the raw `aide` value goes back unchanged, whatever the parse gave.
      const rawAide = aideEdit ? aideEdit.aide : fresh ? undefined : rawAideKey(c.paths.daemonConfig);
      if (rawAide !== undefined) {
        config = { ...config, aide: rawAide as DaemonConfig["aide"] };
        const reason = aideConfigReason(rawAide);
        if (reason !== undefined) c.io.err(`! aide: ${aideKeyText(reason)}`);
      }
      saveConfig(c.paths, config);
      const snapLine = setupSnapshot(c);
      if (aideEdit) for (const l of [...(await aideLines(aideEdit, c, runner)), ...digestLines(aideEdit), ...scopeLines(aideEdit)]) c.io.out(l);
      const shareLine = shareArg !== undefined || fresh ? SHARE_LINES[config.shareSessions] : "";
      const acceptLine = !acceptArg
        ? ""
        : acceptArg.includes("off")
          ? "No offer is accepted automatically. Restart the daemon to apply."
          : `Offers from ${acceptArg.join(", ")} are accepted automatically. Restart the daemon to apply.`;
      const consentLines = [
        remoteStopArg === undefined ? "" : remoteStopArg ? "Remote stops of this machine's sessions are allowed (a goal's owner or approver may interrupt or end them). Restart the daemon to apply." : "Remote stops of this machine's sessions are not allowed. Restart the daemon to apply.",
        teamOffersArg === undefined ? "" : teamOffersArg ? "Team offers are listed here for you to accept or decline (never auto). Restart the daemon to apply." : "Team offers are not taken. Restart the daemon to apply.",
        updateCheckArg === undefined
          ? ""
          : updateCheckArg
            ? "Update checks are on: the daemon looks for a new mesh release every 6 hours (it sends nothing about you). Restart the daemon to apply."
            : "Update checks are off: the daemon does not look for new mesh releases (mesh upgrade --check still does). Restart the daemon to apply.",
        tuiTmuxArg === undefined
          ? ""
          : tuiTmuxArg
            ? 'mesh opened outside tmux starts (or reuses) tmux session "mesh" and runs the list there.'
            : "mesh opened outside tmux runs the list where it is (no tmux; jump and N need tmux).",
        remoteControlArg === undefined
          ? ""
          : remoteControlArg
            ? "Remote Control is on: Claude sessions mesh starts (mesh new, N, mesh run, a restart) get --remote-control <name> when your Claude Code has it, so you can follow them on claude.ai and in the Claude app. Not the aide, not headless runs, not --bg. MESH_REMOTE_CONTROL=off turns it off for one environment."
            : "Remote Control is off: Claude sessions mesh starts do not get --remote-control. Sessions already running keep theirs.",
      ].filter(Boolean);
      const maxLine =
        maxArg === undefined
          ? ""
          : maxArg === "off"
            ? "An offer may start a session however many are live. Restart the daemon to apply."
            : `An offer starts a session only while fewer than ${maxArg} are live. Restart the daemon to apply.`;
      const ocLines: string[] = [];
      if (opencode) {
        const v = await opencodeVersion(runner);
        if (!v) ocLines.push("warning: opencode not found on PATH; installing the plugin anyway.");
        else if (!opencodeSupported(v)) ocLines.push(`warning: opencode ${v} is older than ${MIN_OPENCODE_VERSION} (mesh needs the v2 plugin API); run: opencode upgrade`);
        const p = installPlugin(c.paths.opencodePlugin, pluginOptions(c));
        ocLines.push(
          p.foreign
            ? `Left ${c.paths.opencodePlugin} alone: mesh did not write it. Move it away and run mesh setup --agent opencode again.`
            : `${p.changed ? "Installed" : "Kept"} the mesh plugin (v${OPENCODE_PLUGIN_VERSION}) ${c.paths.opencodePlugin}; it also gives OpenCode the mesh MCP tools.`,
        );
        const sk = installSkill(c.paths.opencodeSkill);
        ocLines.push(sk.foreign ? `Left ${c.paths.opencodeSkill} alone: mesh did not write it.` : `${sk.changed ? "Installed" : "Kept"} the mesh skill ${c.paths.opencodeSkill}.`);
        if (p.changed) ocLines.push("OpenCode loads plugins at startup: restart open OpenCode sessions (and the desktop app or `opencode service restart`).");
      }
      if (!claude) {
        c.io.out(
          [
            `Config: ${c.paths.daemonConfig} (daemon port ${config.port})`,
            shareLine,
            ...(acceptLine ? [acceptLine] : []),
            ...(maxLine ? [maxLine] : []),
            ...consentLines,
            ...ocLines,
            ...(snapLine ? [snapLine] : []),
            "OpenCode sessions started from now on report to mesh. Next:",
            "  mesh up             # run the daemon here, or",
            "  mesh up --install   # run it as a user service",
            "  mesh                # the session list",
          ].join("\n"),
        );
        return 0;
      }
      // RL-30: UserPromptExpansion only where Claude Code has it (all hooks when the version is unknown).
      const claudeV = await claudeVersion(runner);
      const r = installSettingsFile(c.paths.claudeSettings, config, claudeV);
      const mcp = a.has("no-mcp") ? { ok: true, skipped: true } : await installMcp([...c.self, "mcp"], runner);
      // The skill replaces the CLAUDE.md block older versions wrote: remove that block if present.
      const legacy = uninstallClaudeMd(c.paths.claudeMd);
      const skill = a.has("no-mcp") ? undefined : installSkill(c.paths.claudeSkill);
      const debriefSkill = a.has("no-mcp") ? undefined : installSkill(c.paths.claudeDebriefSkill, MESH_DEBRIEF_SKILL);
      c.io.out(
        [
          `Config: ${c.paths.daemonConfig} (daemon port ${config.port})`,
          shareLine,
          acceptLine,
          maxLine,
          ...consentLines,
          r.changed ? `Installed ${r.kinds.length} hooks (v${HOOKS_VERSION}) into ${c.paths.claudeSettings}.` : `Hooks (v${HOOKS_VERSION}) already installed in ${c.paths.claudeSettings}.`,
          claudeV === undefined ? `Claude Code version not detected: installed UserPromptExpansion, which needs Claude Code ${PROMPT_EXPANSION_SINCE} or later.` : "",
          "skipped" in mcp ? "Skipped the MCP server and the skill (--no-mcp)." : mcp.ok ? "Registered the mesh MCP server." : `Could not register the MCP server: ${"error" in mcp ? mcp.error : ""}`,
          skill?.foreign
            ? `Left ${c.paths.claudeSkill} alone: mesh did not write it. Move it away and run mesh setup again to get the mesh skill.`
            : skill
              ? `${skill.changed ? "Installed" : "Kept"} the mesh skill ${c.paths.claudeSkill}.`
              : "",
          debriefSkill?.foreign
            ? `Left ${c.paths.claudeDebriefSkill} alone: mesh did not write it.`
            : debriefSkill
              ? `${debriefSkill.changed ? "Installed" : "Kept"} the mesh-debrief skill ${c.paths.claudeDebriefSkill}.`
              : "",
          legacy.changed ? `Removed the old mesh block from ${c.paths.claudeMd} (the skill replaces it).` : "",
          r.changed ? "Sessions that are already open keep their old hooks until you restart them." : "",
          ...ocLines,
          snapLine,
          `${opencode ? "Claude and OpenCode" : "Claude"} sessions started from now on report to mesh. Next:`,
          "  mesh up             # run the daemon here, or",
          "  mesh up --install   # run it as a user service",
          "  mesh                # the session list",
        ]
          .filter(Boolean)
          .join("\n"),
      );
      return 0;
    },
  };
}

export function skillCommand(c: CliEnv): Command {
  return {
    name: "skill",
    summary: "print the mesh skill for Claude Code (mesh setup installs it); --debrief prints the mesh-debrief skill, --aide the aide's charter text",
    async run(args) {
      c.io.out((args.includes("--aide") ? MESH_AIDE_TEXT : args.includes("--debrief") ? MESH_DEBRIEF_SKILL : MESH_SKILL).trimEnd());
      return 0;
    },
  };
}

export function doctorCommand(c: CliEnv): Command {
  return {
    name: "doctor",
    summary: "check the installation",
    async run() {
      const runner = c.runner ?? runProgram;
      let failed = false;
      const ok = (t: string) => c.io.out(`✓ ${t}`);
      const bad = (t: string) => {
        failed = true;
        c.io.out(`✗ ${t}`);
      };
      const warn = (t: string) => c.io.out(`! ${t}`);

      let config: DaemonConfig | undefined;
      try {
        config = loadConfig(c.paths);
        ok(`config ${c.paths.daemonConfig}`);
      } catch (e) {
        bad(e instanceof Error ? e.message : String(e));
      }
      // Which agents mesh is set up for: Claude Code (hooks), OpenCode (plugin). With only OpenCode
      // set up, Claude Code is optional and its checks are skipped.
      const st = config ? inspectSettingsFile(c.paths.claudeSettings, config) : undefined;
      const ps = pluginStatus(c.paths.opencodePlugin, pluginOptions(c));
      const claudeWanted = !st || st.installed.length > 0 || ps.state === "missing";
      let v: string | undefined;
      if (claudeWanted) {
        v = await claudeVersion(runner);
        // RL-57 D7: whether the Claude the daemon finds lists --remote-control (absent: the daemon does not answer or has not read it yet).
        const dc = config ? await Promise.resolve(config).then((cf) => new DaemonClient(cf).status()).then((s) => s.claude, () => undefined) : undefined;
        if (!v) bad("claude not found on PATH");
        else if (compareVersions(v, MIN_CLAUDE_VERSION) < 0) bad(`claude ${v} is older than ${MIN_CLAUDE_VERSION}; run: claude update`);
        else ok(`claude ${v}${dc ? ` (remote control: ${dc.remoteControl ? "yes" : "no"})` : ""}`);
        if (dc && !dc.remoteControl) warn(`claude ${dc.version} has no --remote-control option: mesh starts sessions without Remote Control; run: claude update`);
        if ((await runner("curl", ["--version"], { timeoutMs: 5_000 })).code === 0) ok("curl");
        else bad("curl not found (the hooks use it)");
        // RL-44 REQ-AD-16: the aide's lines (a `!` line does not fail doctor).
        const bin = c.env.MESH_CLAUDE_BIN || "claude";
        const av = bin === "claude" ? v : await claudeVersion(runner, bin);
        if (!av) warn(`aide: ${bin} not found; mesh aide needs Claude Code ${MIN_AIDE_CLAUDE_VERSION} or newer`);
        else if (compareVersions(av, MIN_AIDE_CLAUDE_VERSION) < 0) warn(`aide: claude ${av} is older than ${MIN_AIDE_CLAUDE_VERSION}; mesh aide needs it`);
        else ok(`aide: claude ${av} can run the aide`);
      }
      const rawAide = rawAideKey(c.paths.daemonConfig);
      const aideReason = rawAide === undefined ? undefined : aideConfigReason(rawAide);
      if (aideReason !== undefined) warn(`aide: ${aideKeyText(aideReason)}`);
      else if (rawAide !== undefined) {
        const cwd = AideConfig.parse(rawAide).cwd;
        if (cwd !== undefined) {
          if (!isAbsolute(cwd)) warn(`aide: folder ${cwd} is not an absolute path`);
          else if (!existsSync(cwd)) warn(`aide: folder ${cwd} does not exist`);
          else if (aideFolderInState(cwd, c.paths)) warn(`aide: folder ${cwd} is inside the state or config folder`);
        }
      }
      if ((await runner("tmux", ["-V"], { timeoutMs: 5_000 })).code === 0) {
        ok("tmux");
        // RL-59 WP1: Esc waits escape-time in tmux (500 ms before tmux 3.5); read only when a tmux server runs.
        const escMs = await tmuxEscapeTime(runner);
        if (escMs !== undefined && escMs > ESCAPE_TIME_MAX_MS) warn(escapeTimeText(escMs));
      } else warn("tmux not found: jump and typing into sessions need it");
      if (config && st) {
        if (!claudeWanted) warn("mesh is set up for OpenCode only (Claude Code too: mesh setup --agent all)");
        else {
          // RL-30: the kinds this Claude Code needs (below 2.1.322 no UserPromptExpansion).
          const missing = expectedHookKinds(v).filter((k) => !st.installed.includes(k));
          if (missing.length === 0 && st.stale.length === 0) ok(`hooks v${HOOKS_VERSION} installed in ${c.paths.claudeSettings}`);
          else if (st.installed.length === 0) bad("hooks not installed; run: mesh setup");
          else if (v !== undefined && missing.length === 1 && missing[0] === "UserPromptExpansion" && st.stale.length === 0 && (st.version ?? HOOKS_VERSION) >= HOOKS_VERSION) bad(`hooks miss UserPromptExpansion (Claude Code ${v}); run: mesh setup`);
          else if ((st.version ?? HOOKS_VERSION) < HOOKS_VERSION) bad(`hooks are from an older mesh (v${st.version}, this mesh writes v${HOOKS_VERSION}); run: mesh setup`);
          else bad(`hooks out of date (${[...new Set([...st.stale])].join(", ") || "incomplete"}); run: mesh setup`);
          if (await mcpInstalled(runner)) ok("mesh MCP server registered");
          else warn("mesh MCP server not registered (agents can't use mesh tools); run: mesh setup");
          const sk = skillStatus(c.paths.claudeSkill);
          if (sk === "current") ok(`mesh skill ${c.paths.claudeSkill}`);
          else if (sk === "foreign") warn(`${c.paths.claudeSkill} was not written by mesh; agents get mesh's own instructions only from the MCP server`);
          else warn(`mesh skill ${sk === "missing" ? "not installed" : "out of date"}; run: mesh setup`);
          const dsk = skillStatus(c.paths.claudeDebriefSkill, MESH_DEBRIEF_SKILL);
          if (dsk === "current") ok(`mesh-debrief skill ${c.paths.claudeDebriefSkill}`);
          else warn(`mesh-debrief skill ${dsk === "missing" ? "not installed" : "out of date"}; run: mesh setup`);
          if (claudeMdInstalled(c.paths.claudeMd)) warn(`old mesh block in ${c.paths.claudeMd} (the skill replaces it); run: mesh setup`);
        }
        // OpenCode: checked when mesh's plugin is there, or OpenCode is installed.
        const ov = await opencodeVersion(runner);
        if (ps.state !== "missing" || ov) {
          if (!ov) warn("mesh plugin installed for OpenCode, but opencode is not on PATH");
          else if (!opencodeSupported(ov)) bad(`opencode ${ov} is older than ${MIN_OPENCODE_VERSION} (mesh needs the v2 plugin API); run: opencode upgrade`);
          else ok(`opencode ${ov}`);
          if (ps.state === "current") ok(`OpenCode plugin v${ps.version} ${c.paths.opencodePlugin}`);
          else if (ps.state === "missing") warn("OpenCode sessions don't report to mesh; run: mesh setup --agent opencode");
          else if (ps.state === "foreign") warn(`${c.paths.opencodePlugin} was not written by mesh`);
          else bad(`OpenCode plugin out of date${ps.version ? ` (v${ps.version}, this mesh writes v${OPENCODE_PLUGIN_VERSION})` : ""}; run: mesh setup --agent opencode`);
          if (ps.state !== "missing") {
            const osk = skillStatus(c.paths.opencodeSkill);
            if (osk === "current") ok(`mesh skill ${c.paths.opencodeSkill}`);
            else if (osk !== "foreign") warn(`mesh skill for OpenCode ${osk === "missing" ? "not installed" : "out of date"}; run: mesh setup --agent opencode`);
          }
        }
        try {
          const d = new DaemonClient(config);
          const h = await d.health();
          ok(`daemon running on 127.0.0.1:${config.port} (${h.sessions} live sessions)`);
          const ds = await d.status();
          const old = ds.oldHooks ?? 0;
          if (old > 0) warn(`${old} open session${old === 1 ? "" : "s"} started before the hooks were updated; restart ${old === 1 ? "it" : "them"} (exit, then claude --continue) to pick up the new hooks`);
          // RL-57 §4.4: sessions on an older Claude Code than the installed one.
          const outdated = (await d.sessions().catch(() => undefined))?.sessions.filter((s) => s.state !== "ended" && s.claudeOutdated === true).length ?? 0;
          if (outdated > 0) warn(`${outdated} session${outdated === 1 ? " runs" : "s run"} an older Claude Code: mesh restart --outdated`);
          const oldPlugin = ds.oldPlugin ?? 0;
          // RL-33: a daemon behind this mesh, and a release newer than this mesh.
          if (ds.version === undefined) warn("the daemon is older than 0.1.51; restart it with: mesh upgrade --restart");
          else if (compareSemver(ds.version, c.version) === -1) warn(`the daemon runs ${ds.version}, this mesh is ${c.version}; restart it (mesh upgrade does)`);
          const u = ds.update;
          if (u?.target !== undefined && compareSemver(u.target, c.version) === 1) warn(`mesh ${u.target} is available (this is ${c.version}); run: mesh upgrade`);
          else if (u?.held !== undefined && compareSemver(u.latest, c.version) === 1) warn(`mesh ${u.latest} is available; it waits for your hub (${u.hubVersion ?? "version unknown"}) to be upgraded`);
          // RL-45 REQ-AS-12: with the aide on, what the daemon finds for the supervised aide.
          if (rawAide !== undefined && aideReason === undefined && AideConfig.parse(rawAide).enabled) {
            const pf = (await d.aideStatus().catch(() => undefined))?.preflight as { tmux?: boolean; claude?: string; claudeOk?: boolean } | undefined;
            if (pf) {
              if (pf.tmux !== true) warn("aide: the mesh daemon finds no tmux on its PATH");
              else if (pf.claudeOk !== true) warn(`aide: the mesh daemon finds no claude on its PATH (or an older one than ${MIN_AIDE_CLAUDE_VERSION})`);
              else ok(`aide: the daemon finds tmux and claude ${String(pf.claude)}`);
            }
          }
          if (oldPlugin > 0) warn(`${oldPlugin} open OpenCode session${oldPlugin === 1 ? "" : "s"} run an older mesh plugin; restart ${oldPlugin === 1 ? "it" : "them"} (exit, then opencode --continue)`);
          const creds = loadCredentials(c.paths);
          if (!creds) {
            if (ds.mode === "solo") ok(`Solo: working on the local hub ${ds.hubUrl ?? ""} (log in to a team hub with: mesh login --hub <url>)`);
            else warn("not logged in to a hub and no Solo hub; restart mesh up, or run: mesh login --hub <url>");
          } else if (ds.hub === "ok") ok(`hub ${creds.hub} as ${creds.user.id}${ds.outbox ? ` (${ds.outbox} events waiting to sync)` : ""}`);
          else if (ds.hub === "offline")
            warn(`hub ${creds.hub} offline${ds.offlineSince ? ` since ${new Date(ds.offlineSince).toISOString().slice(11, 16)} UTC` : ""}: working locally (${ds.outbox} events, ${ds.queued} calls queued)`);
          else bad(`hub ${creds.hub}: ${ds.hub}${ds.error ? ` (${ds.error})` : ""}`);
        } catch (e) {
          bad(e instanceof Error ? e.message : String(e));
        }
      }
      return failed ? 1 : 0;
    },
  };
}

function line(s: Session, now: number, aide: readonly string[] = []): string {
  const g = groupOf(s);
  const what =
    s.suspended && s.state !== "ended" ? `suspended (Ctrl+Z)${s.pane ? ` in ${s.pane}` : ""}: fg in its shell to resume` : g === "NEEDS YOU" ? needsLabel(s) : g === "IDLE" && s.lastMessage ? `done: ${s.lastMessage}` : g.toLowerCase();
  const ago = age(since(s, now));
  // RL-44 REQ-AD-9: the aide is marked as OpenCode is.
  const label = s.agent === "opencode" ? `${sessionLabel(s)} [oc]` : aide.includes(s.sid) ? `${sessionLabel(s)} [aide]` : sessionLabel(s);
  return `${label.padEnd(24)} ${(s.step ?? "-").padEnd(14)} ${s.state.padEnd(9)} ${ago.padStart(4)}  ${s.pane ?? s.bgId ?? "-"}  ${what}`;
}

export function lsCommand(c: CliEnv): Command {
  return {
    name: "ls",
    help: `usage: mesh ls [--json] [--columns|-o name,repo,…]\n  columns: ${COLUMN_KEYS.join(", ")}`,
    summary: "list your agent sessions (--json, --columns name,repo,ctx,…); [oc] marks OpenCode, [aide] the aide",
    async run(args) {
      const a = parseArgs(args.map((x) => (x === "-o" ? "--columns" : x)), ["columns"]);
      let keys: ColumnKey[] | undefined;
      if (a.has("columns")) {
        const spec = a.str("columns");
        try {
          if (spec === undefined || spec.startsWith("-")) throw new Error(`--columns needs a list; columns: ${COLUMN_KEYS.join(", ")}`);
          keys = parseColumns(spec);
        } catch (e) {
          c.io.err(`mesh: ${e instanceof Error ? e.message : String(e)}`);
          return 2;
        }
      }
      const data = await client(c).sessions();
      if (a.has("json")) {
        c.io.out(JSON.stringify(data, null, 2));
        return 0;
      }
      if (keys) {
        if (data.sessions.length === 0) c.io.out("No sessions.");
        else for (const l of table(data.sessions, data.messages, keys, { now: Date.now(), home: c.env.HOME })) c.io.out(l);
        return 0;
      }
      const now = Date.now();
      const list = ordered(data.sessions);
      if (list.length === 0) c.io.out("No sessions.");
      for (const s of list) c.io.out(line(s, now, data.aide));
      return 0;
    },
  };
}

const SAY_USAGE = "usage: mesh say <session> <text>\n       mesh say <machine>/<session> <text>";

export function sayCommand(c: CliEnv): Command {
  return {
    name: "say",
    help: SAY_USAGE,
    summary: "send a message to a session: mesh say <session> <text>, or <machine>/<session> for another machine",
    async run(args) {
      const [target, ...words] = args;
      if (!target || words.length === 0) {
        c.io.err(SAY_USAGE);
        return 2;
      }
      if (target.includes("/")) {
        // MM-4: a session on any machine, resolved by the hub like an assign target.
        try {
          const r = await HubClient.from(c.paths).post<MessageResult>("/v1/messages", { to: target, text: words.join(" ") });
          c.io.out(`Sent to ${r.to ?? target}; mesh delivers it as soon as the session can take it.`);
          return 0;
        } catch (e) {
          c.io.err(e instanceof Error ? e.message : String(e));
          return 1;
        }
      }
      const r = await client(c).say(target, words.join(" "));
      c.io.out(r.message.state === "delivered" ? "Delivered." : "Queued; mesh delivers it as soon as the session can take it.");
      return 0;
    },
  };
}

const LABEL_USAGE = "usage: mesh label <session> <label,…> [--add|--rm]\n       mesh label <session> --clear";

/** `mesh label` (MM-2): say what a session is for. */
export function labelCommand(c: CliEnv): Command {
  return {
    name: "label",
    help: LABEL_USAGE,
    summary: "say what a session is for: mesh label <session> <label,…> [--add|--rm] | --clear",
    async run(args) {
      const a = parseArgs(args);
      const [target, raw] = a.positional;
      const clear = a.has("clear");
      const add = a.has("add");
      const rm = a.has("rm");
      if (!target || (!raw && !clear) || (raw && clear) || (add && rm) || (clear && (add || rm)) || a.positional.length > 2) {
        c.io.err(LABEL_USAGE);
        return 2;
      }
      const r = clear ? { labels: [] as string[] } : parseLabels(raw as string);
      if ("error" in r) {
        c.io.err(r.error);
        return 2;
      }
      let res: { session: Session; unknown?: string[] };
      try {
        res = await client(c).labels(target, r.labels, add ? "add" : rm ? "rm" : "set");
      } catch (e) {
        c.io.err(e instanceof Error ? e.message : String(e));
        return 1;
      }
      c.io.out(labelsLine(res.session));
      for (const line of notATopic(res.unknown)) c.io.err(line);
      return 0;
    },
  };
}

export function jumpCommand(c: CliEnv): Command {
  return {
    name: "jump",
    summary: "switch to a session's tmux pane, or attach a background session; --next: the next one that waits on you",
    async run(args) {
      // RL-59 WP5: --next goes to the next session that waits on you (src/cli/jump-next.ts).
      if (args.includes("--next")) return jumpNext(c, args);
      const [target] = args;
      if (!target) {
        c.io.err(JUMP_USAGE);
        return 2;
      }
      const s = findSession((await client(c).sessions()).sessions, target);
      if (!s) {
        c.io.err(`no live session matches "${target}"`);
        return 1;
      }
      const r = await jump(s, c.env);
      if (r.message) (r.ok ? c.io.out : c.io.err)(r.message);
      // RL-59 T2: a session you jumped to is seen (its ✓ in the TUI goes).
      if (r.ok && c.paths.stateDir) {
        try {
          markSeenFile(c.paths.stateDir, [s.sid], Date.now(), process.pid);
        } catch {
          // the state folder cannot be written: the jump still happened
        }
      }
      return r.ok ? 0 : 1;
    },
  };
}

const TUI_USAGE = [
  "usage: mesh [tui] [--columns|-o name,repo,step,status,ctx,age] [--layout auto|list|band|detail] [--no-tmux] [--session NAME]",
  "  the live session list (plain `mesh` opens it too). --columns chooses the columns for this run;",
  "  --layout (or MESH_TUI_LAYOUT) the layout. The c key opens the settings (columns, ctx, layout, aide,",
  "  bell) and saves them (~/.config/mesh/tui.json); ? lists every key.",
  `  columns: ${COLUMN_KEYS.join(", ")}`,
  `  layouts: ${LAYOUTS.join(", ")} (this version draws list in each)`,
  "  Outside tmux, mesh starts (or reuses) tmux session \"mesh\" (--session NAME), runs the list in its",
  "  window \"mesh\" and attaches this terminal to it. --no-tmux, MESH_TMUX=off or",
  "  mesh setup --tui-tmux off run the list here instead.",
].join("\n");

export function tuiCommand(c: CliEnv): Command {
  return {
    name: "tui",
    help: TUI_USAGE,
    summary: "the live session list (also: plain `mesh`); --columns name,repo,ctx,… chooses its columns",
    async run(args) {
      const a = parseArgs(args.map((x) => (x === "-o" ? "--columns" : x)), ["columns", "session", "layout"]);
      const spec = a.str("columns");
      if (a.has("columns") && (spec === undefined || spec.startsWith("-"))) {
        c.io.err(TUI_USAGE);
        return 2;
      }
      const layoutSpec = a.str("layout");
      if (a.has("layout") && (layoutSpec === undefined || layoutSpec.startsWith("-"))) {
        c.io.err(TUI_USAGE);
        return 2;
      }
      const session = a.str("session");
      // RL-56 r1 N3: tmux rewrites "." and ":" in a session name, so has-session =NAME would never match.
      if (a.has("session") && (session === undefined || session === "" || session.startsWith("-") || /[.:]/.test(session))) {
        c.io.err(TUI_USAGE);
        return 2;
      }
      let columns: ColumnKey[] | undefined;
      // RL-59 T1: the saved settings; --layout, then MESH_TUI_LAYOUT, over the saved layout for this run.
      const settings = loadSettings(c.paths.configDir);
      let layout: Layout;
      try {
        columns = spec !== undefined ? parseColumns(spec) : loadColumns(c.paths.configDir);
        layout = layoutFor(layoutSpec, c.env, settings.layout);
      } catch (e) {
        c.io.err(`mesh: ${e instanceof Error ? e.message : String(e)}`);
        return 2;
      }
      const config = loadConfig(c.paths);
      // RL-56 F1: outside tmux, put the TUI in tmux session "mesh" and attach (plan §3). tmux is asked
      // for its version only when every other rule says bootstrap, so inside tmux nothing runs.
      const decide = (tmuxAvailable: boolean) =>
        tmuxStartDecision({
          env: c.env,
          isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
          noTmuxFlag: a.has("no-tmux"),
          configOn: config.tuiTmux !== false,
          tmuxAvailable,
          ...(session !== undefined ? { session } : {}),
        });
      let start = decide(true);
      if (start.kind === "bootstrap") start = decide((await tmuxVersion()) !== undefined);
      if (start.kind === "bootstrap") {
        const r = await bootstrapTmux({
          session: start.session,
          cwd: c.cwd,
          self: c.self,
          tuiArgs: tuiArgsForTmux(args),
          env: c.env,
          reexec: (argv, env) => reexec(argv, env),
        });
        if (r.kind === "attached") return r.code;
      }
      const initialStatus = start.kind === "run" && "notice" in start ? start.notice : undefined;
      // RL-33: the notice needs this mesh's version and install kind; Ctrl+R runs the same upgrade as `mesh upgrade`.
      const info = installInfo(c.self[1] ?? process.argv[1] ?? "");
      const deps = () => processUpgradeDeps({ io: c.io, paths: c.paths, env: c.env, self: c.self, version: c.version });
      return runTui(new DaemonClient(config), {
        header: `mesh ${c.version} · ${c.env.USER ?? ""}`,
        env: c.env,
        version: c.version,
        install: { selfUpgrades: info.kind === "prefix", label: installKindLabel(info.kind), text: installText(info) },
        upgrade: { install: () => install({ fromTui: true }, deps()), restartOnly: () => restartOnly({ fromTui: true }, deps()) },
        reexec: (argv, env) => reexec(argv, env),
        argv: selfArgv(),
        // RL-57 D7: U restarts with Remote Control unless daemon.json or MESH_REMOTE_CONTROL turns it off.
        remoteControl: remoteControlWanted({ config, env: c.env }),
        stateDir: c.paths.stateDir,
        // `l`: the login notice's key runs `mesh login`'s flow against the hub the daemon names.
        login: async (hub, cancel) => ({ user: (await loginAndSave(c, { hub, cancel, choose: true })).user.id }),
        columns,
        saveColumns: (keys) => saveColumns(c.paths.configDir, keys),
        settings,
        saveSettings: (s) => saveSettings(c.paths.configDir, s),
        layout,
        home: c.env.HOME,
        cwd: c.cwd,
        initialStatus,
        // RL-59 WP1: a one-time hint when tmux holds Esc too long (shown once, recorded in tui.json).
        escapeHint: () => escapeTimeHint({ configDir: c.paths.configDir, runner: c.runner ?? runProgram, inTmux: Boolean(c.env.TMUX) }),
      });
    },
  };
}

const RUN_USAGE = [
  "usage: mesh run <repo…> [--agent claude|opencode] [--model M] [--prompt P] [--label a,b] [--session NAME] [--no-tui] [--no-bind]",
  "       mesh run <repo> --step <step> [--worktree] [--base REF] [--auto off|nudge|chain]   hold a step",
  "       mesh run --design <G>                                                            design a goal's plan",
  "       mesh run <repo…> --bg --prompt P                                                 a Claude Code background session",
  "",
  "One tmux window per repo in tmux session \"mesh\" (--session NAME), window 0 the live list.",
].join("\n");

export function runCommand(c: CliEnv): Command {
  return {
    name: "run",
    help: RUN_USAGE,
    summary: "start claude (or opencode: --agent opencode) in tmux, one window per repo: mesh run <repo…> [--step S [--worktree] [--base REF] | --design G] [--auto L] [--label a,b] [--bg --prompt P]",
    async run(args) {
      const a = parseArgs(args, ["model", "prompt", "session", "socket-name", "step", "auto", "design", "base", "agent", "label"]);
      // MM-2: labels are checked before anything happens (no claim, no tmux, no agent).
      const rawLabels = a.str("label");
      let runLabels: string[] | undefined;
      if (rawLabels !== undefined) {
        const r = parseLabels(rawLabels);
        if ("error" in r) {
          c.io.err(r.error);
          return 2;
        }
        runLabels = r.labels;
      }
      const agent = a.str("agent") ?? "claude";
      if (agent !== "claude" && agent !== "opencode") {
        c.io.err("--agent must be claude or opencode");
        return 2;
      }
      const oc = agent === "opencode";
      if (oc && a.has("bg")) {
        c.io.err("--bg starts a Claude Code background session; OpenCode sessions run in tmux windows");
        return 2;
      }
      const designGoal = a.str("design");
      let design: GoalDetail | undefined;
      if (designGoal) {
        design = await HubClient.from(c.paths).get<GoalDetail>(`/v1/goals/${encodeURIComponent(designGoal)}`);
        if (a.positional.length === 0) {
          if (!design.goal.primaryRepo) {
            c.io.err(`${design.goal.id} has no primary repo; say where to design: mesh run <repo> --design ${design.goal.id}`);
            return 2;
          }
          a.positional.push(design.goal.primaryRepo);
        }
      }
      if (a.positional.length === 0) {
        c.io.err("usage: mesh run <repo…> [--model M] [--prompt P] [--label a,b] [--bg] [--session NAME] [--no-tui] [--no-bind]");
        return 2;
      }
      let config: DaemonConfig | undefined;
      try {
        config = loadConfig(c.paths);
      } catch {
        c.io.err("warning: mesh is not set up (run `mesh setup`); these sessions won't report to mesh.");
      }
      const roots = defaultRoots(c.cwd, config?.workspaceRoots ?? []);
      const dirs = a.positional.map((r) => resolveRepo(r, roots));
      const extraArgv: string[] = [];
      const model = a.str("model");
      const step = a.str("step") ?? (design ? `${design.goal.id}.design` : undefined);
      const addDirs: string[] = [];
      for (const r of design?.goal.repos ?? []) {
        try {
          addDirs.push(resolveRepo(r, roots));
        } catch (e) {
          c.io.err(`warning: ${e instanceof Error ? e.message.split("\n")[0] : String(e)} (the design session won't see ${r})`);
        }
      }
      const auto = a.str("auto");
      if (auto && auto !== "off" && auto !== "nudge" && auto !== "chain") {
        c.io.err("--auto must be off, nudge or chain");
        return 2;
      }
      if (step && dirs.length !== 1) {
        c.io.err("--step starts one session: give exactly one repo");
        return 2;
      }
      if (step) {
        // Claim first so nobody else takes it while Claude starts; the session re-binds on start.
        const claimed = await HubClient.from(c.paths).post<Step>(`/v1/steps/${encodeURIComponent(step)}/claim`, {});
        c.io.out(`Claimed ${claimed.id}.`);
        const runner = c.runner ?? runProgram;
        // M4.5: one worktree and branch per step (the plan's `worktree`, or --worktree).
        if (a.has("worktree") || claimed.policy?.worktree) {
          const wt = await stepWorktree(runner, dirs[0] as string, claimed, a.str("base"));
          if (!wt.ok) {
            c.io.err(wt.error);
            return 1;
          }
          dirs[0] = wt.path;
          c.io.out(`${wt.created ? "Created" : "Using"} worktree ${wt.path} on branch ${wt.branch}${wt.created ? ` from ${wt.base}` : ""}.`);
        }
        // Paths the step must not read become Claude Code deny rules for its session (best effort).
        if (claimed.policy?.forbid?.length && oc) {
          c.io.err(`warning: the step forbids reading ${claimed.policy.forbid.join(", ")}; mesh can't enforce that in OpenCode yet.`);
        } else if (claimed.policy?.forbid?.length) {
          const file = join(c.paths.stateDir, "step-settings", `${claimed.id}.json`);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, `${JSON.stringify({ permissions: { deny: claimed.policy.forbid.flatMap((p) => [`Read(${p})`, `Edit(${p})`]) } }, null, 2)}\n`);
          extraArgv.push("--settings", file);
          c.io.out(`The session may not read: ${claimed.policy.forbid.join(", ")} (Claude Code deny rules; shell commands are not covered).`);
        }
      }
      // MM-2: remember the labels for each checkout a session starts in, so the new session gets them.
      if (runLabels !== undefined && config) {
        let warned = false;
        for (const dir of dirs) {
          try {
            const r = await new DaemonClient(config).rememberLabels(dir, runLabels);
            if (!warned) {
              for (const line of notATopic(r.unknown)) c.io.err(line);
              warned = true;
            }
          } catch (e) {
            c.io.err(`warning: could not record the labels for ${dir}: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
      }
      const prompt =
        a.str("prompt") ??
        (design
          ? `You hold the design step of mesh goal ${design.goal.id} "${design.goal.title}". Start with the mesh_context tool and follow its brief: write the design document, then propose the plan with mesh_plan.`
          : step
            ? `You hold mesh step ${step}. Start with the mesh_context tool, then work on it.`
            : undefined);
      const env: Record<string, string> = { ...(step ? { MESH_STEP: step } : {}), ...(auto ? { MESH_AUTOPILOT: auto } : {}) };
      const runner = c.runner ?? runProgram;

      if (a.has("bg")) {
        if (!prompt) {
          c.io.err("--bg needs --prompt: a background session must start with a task");
          return 2;
        }
        for (const dir of dirs) {
          const name = basename(dir);
          const argv = ["--bg", "--name", name, ...(model ? ["--model", model] : []), prompt];
          const r = await runner("claude", argv, { cwd: dir, timeoutMs: 60_000, env });
          if (r.code !== 0) {
            c.io.err(`${name}: ${(r.stderr || r.stdout).trim()}`);
            return 1;
          }
          c.io.out(`${name}: ${r.stdout.split("\n")[0]?.trim()}`);
        }
        return 0;
      }

      const sessionName = a.str("session") ?? "mesh";
      const inTmux = serverFromEnv(c.env.TMUX);
      const server: TmuxServer = a.str("socket-name") ? { socketName: a.str("socket-name") } : (inTmux ?? {});
      const tmux = { ...server, runner };
      const created = !(await hasSession(sessionName, tmux));
      // The prompt goes first: --add-dir takes a variable number of values.
      // RL-57 D7 (REQ-RC-3): interactive windows get --remote-control <name> (not --bg above, not OpenCode).
      const rcInstalled = oc || !remoteControlWanted({ config, env: c.env }) ? undefined : await remoteControlSupport(runner, "claude");
      const rc = (name: string) => (oc ? [] : remoteControlArgv(name, { config, env: c.env, installed: rcInstalled }));
      const claudeArgv = (name: string) => ["claude", ...(prompt ? [prompt] : []), "-n", name, ...(model ? ["--model", model] : []), ...extraArgv, ...rc(name), ...addDirs.flatMap((d) => ["--add-dir", d])];
      // OpenCode: a private server per window (--standalone), so the mesh plugin runs in it and
      // knows the window's pane, step and autopilot. The TUI has no name or model flag.
      if (oc && model) c.io.err("warning: opencode's terminal UI has no --model flag; pick the model in OpenCode (or set it in opencode.json).");
      if (oc && addDirs.length) c.io.err(`warning: OpenCode has no --add-dir; the design session sees only ${dirs[0]}.`);
      const opencodeArgv = (): string[] => ["opencode", "--standalone", ...(prompt ? ["--prompt", prompt] : [])];
      const agentArgv = (name: string) => (oc ? opencodeArgv() : claudeArgv(name));
      const windows: string[] = [];
      let first = true;
      if (created) {
        if (!a.has("no-tui")) {
          // RL-56 r2 m2: MESH_TUI_TMUX=1 tells the TUI that prefix + m comes back to it (only when bound here).
          const tuiEnv = a.has("no-bind") ? {} : { env: { MESH_TUI_TMUX: "1" } };
          await newSession(sessionName, { name: "mesh", cwd: c.cwd, argv: [...c.self, "tui"], ...tuiEnv }, tmux);
          first = false;
        }
        if (!a.has("no-bind")) {
          await bindReturnKey(sessionName, "m", tmux);
          await bindNextKey(c.self, c.env, tmux); // RL-59 WP5: prefix + J, only when free
        }
      }
      const untrusted: string[] = [];
      let listed = config !== undefined;
      for (const dir of dirs) {
        const name = basename(dir);
        const label = step ? `${name}·${step}` : name;
        const spec = { name, cwd: dir, argv: agentArgv(label), env };
        const pane = first ? await newSession(sessionName, spec, tmux) : await newWindow(sessionName, spec, tmux);
        first = false;
        windows.push(`${name} (${pane})`);
        if (!oc && folderTrusted(dir, claudeStatePath(c.env, c.env.HOME)) === false) untrusted.push(`${name} (${pane})`);
        // Until the agent's first event, the daemon lists the window itself (Claude may wait at the trust prompt).
        if (config) {
          try {
            const socket = await paneSocket(pane, tmux);
            await new DaemonClient(config).launch({ pane, cwd: dir, name: label, ...(oc ? { agent: "opencode" as const } : {}), ...(socket ? { tmuxSocket: socket } : {}), ...(step ? { step } : {}) });
          } catch {
            listed = false;
          }
        }
      }
      c.io.out(`Started in tmux session "${sessionName}": ${windows.join(", ")}`);
      if (created && !a.has("no-bind")) c.io.out("Press prefix + m to come back to the mesh window.");
      if (!inTmux) c.io.out(`Attach with: tmux attach -t ${sessionName}`);
      else if (created) c.io.out(`Switch with: tmux switch-client -t ${sessionName}`);
      if (untrusted.length) {
        c.io.out(`Claude asks whether you trust ${untrusted.length === 1 ? "this folder" : "these folders"} before it starts: ${untrusted.join(", ")}.`);
        c.io.out(`Switch to ${untrusted.length === 1 ? "it" : "each"} (tmux switch-client -t <pane>, or prefix + s) and choose "Yes, I trust this folder".${listed ? " The mesh list shows it under NEEDS YOU until you do." : ""}`);
      }
      return 0;
    },
  };
}

/**
 * The worktree of a step: <repo>/.claude/worktrees/<goal>-<step> on branch mesh/<goal>-<step>, made
 * from `base` (default HEAD) the first time, reused after (a fix round continues on the same branch).
 */
export async function stepWorktree(
  runner: Runner,
  repoDir: string,
  step: Pick<Step, "id" | "goal">,
  base: string | undefined,
): Promise<{ ok: true; path: string; branch: string; created: boolean; base: string } | { ok: false; error: string }> {
  const slug = step.id.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const path = join(repoDir, ".claude", "worktrees", slug);
  const branch = `mesh/${slug}`;
  if (existsSync(path)) return { ok: true, path, branch, created: false, base: base ?? "HEAD" };
  const git = (args: string[]) => runner("git", ["-C", repoDir, ...args], { timeoutMs: 60_000 });
  const exists = (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).code === 0;
  const r = exists ? await git(["worktree", "add", path, branch]) : await git(["worktree", "add", "-b", branch, path, base ?? "HEAD"]);
  if (r.code !== 0) return { ok: false, error: `could not create the worktree for ${step.id}: ${(r.stderr || r.stdout).trim()}` };
  return { ok: true, path, branch, created: true, base: exists ? branch : (base ?? "HEAD") };
}

/** `mesh status`: why the daemon makes no release checks. */
const UPDATE_OFF_TEXT: Record<UpdateCheckOffReason, string> = {
  config: "mesh setup --update-check on",
  env: "MESH_UPDATE_CHECK=off in the daemon's environment",
  checkout: "the daemon runs from a source checkout",
  version: "the daemon's version is not a release version",
};

export function statusCommand(c: CliEnv): Command {
  return {
    name: "status",
    summary: "the daemon and hub: team, Solo, or offline and working locally",
    async run() {
      const st = await client(c).status();
      const mode = st.mode === "solo" ? `Solo (local hub ${st.hubUrl ?? ""})` : st.mode === "team" ? `team hub ${st.hubUrl ?? ""}` : "no hub";
      c.io.out(`daemon on ${st.host}: ${mode}${st.user ? ` as ${st.user}` : ""}`);
      if (st.hub === "offline") c.io.out(`hub offline${st.offlineSince ? ` since ${new Date(st.offlineSince).toISOString().slice(11, 16)} UTC` : ""}: working locally; ${st.outbox} event(s) and ${st.queued ?? 0} call(s) are sent when it is back`);
      else if (st.hub === "auth-failed") c.io.out("the hub refused our login; run: mesh login");
      else if (st.outbox || st.queued) c.io.out(`${st.outbox} event(s) and ${st.queued ?? 0} call(s) waiting to sync`);
      // RL-24: the fleet pause of the hub's last sync reply.
      const p = st.fleetPaused;
      if (p) c.io.out(`fleet paused since ${new Date(p.since).toISOString().slice(11, 16)} UTC by @${p.by}${p.via ? ` via ${p.via}` : ""}: ${p.reason} (no pulses or headless offers; running work goes on)`);
      // RL-33: a known release (the daemon's view; held while a team hub is older).
      const u = st.update;
      if (u?.target !== undefined && compareSemver(u.target, c.version) === 1) c.io.out(`update: mesh ${u.target} is available; run: mesh upgrade`);
      else if (u?.held !== undefined && compareSemver(u.latest, c.version) === 1) c.io.out(`update: mesh ${u.latest} waits for your hub (${u.hubVersion ?? "version unknown"}) to be upgraded`);
      // RL-26: the owner's consent settings (mesh setup --remote-stop, --team-offers).
      let off = st.updateOff;
      try {
        const cfg = loadConfig(c.paths);
        c.io.out(`remote stops: ${cfg.remoteStop ? "on" : "off"} · team offers: ${cfg.teamOffers ? "on" : "off"}`);
        if (cfg.updateCheck === false) off ??= "config";
        // RL-56: say so only when the TUI does not start tmux.
        if (cfg.tuiTmux === false) c.io.out("tui tmux: off (mesh setup --tui-tmux on)");
        else if (c.env.MESH_TMUX === "off") c.io.out("tui tmux: off (MESH_TMUX=off in this environment)");
        // RL-57 D7: say so only when new sessions do not get Remote Control.
        if (cfg.claudeRemoteControl === false) c.io.out("remote control: off (mesh setup --remote-control on)");
        else if (!remoteControlWanted({ config: cfg, env: c.env })) c.io.out("remote control: off (MESH_REMOTE_CONTROL=off in this environment)");
      } catch {
        // No readable daemon.json: nothing to say.
      }
      // RL-33: the daemon's own reason (MESH_UPDATE_CHECK=off is in its environment, not ours).
      if (off) c.io.out(`update checks: off (${UPDATE_OFF_TEXT[off]})`);
      return 0;
    },
  };
}

/**
 * Commands that do not print their own usage for --help (they would run instead, and some change
 * things: setup rewrites the Claude Code setup, logout logs out, take takes a step over). For them
 * dispatch prints this text for --help or -h.
 */
const HELP_TEXT: Record<string, string> = {
  setup: "usage: mesh setup [--port N] [--notify desktop|terminal|both|off] [--share-sessions steps|me|all] [--accept rules|off] [--assignments deliver|launch|off] [--max-sessions N|off] [--remote-stop on|off] [--team-offers on|off] [--update-check on|off] [--tui-tmux on|off] [--remote-control on|off] [--aide on|off] [--aide-dir DIR] [--aide-model M] [--aide-digest off|on|N] [--aide-scope person|machine] [--agent claude|opencode|all] [--no-mcp] [--uninstall]",
  doctor: "usage: mesh doctor     check the installation (config, Claude Code, hooks, MCP, skill, daemon)",
  skill: "usage: mesh skill      print the mesh skill for Claude Code (mesh setup installs it)",
  status: "usage: mesh status     the daemon and hub: team, Solo, or offline and working locally",
  ls: "usage: mesh ls [--json]     list your agent sessions; [oc] marks OpenCode, [aide] the aide",
  jump: [
    "usage: mesh jump <session>     switch to a session's tmux pane, or attach a background session",
    "       mesh jump --next [--from PANE] [--client NAME]     the next session that waits on you (oldest first),",
    "         cycling past the one you are in; prefix + J runs it on the mesh tmux server (every session) when J is free",
  ].join("\n"),
  logout: "usage: mesh logout     log out of the hub",
  whoami: "usage: mesh whoami     show who you are on the hub",
  show: "usage: mesh show <goal> [--json]     a goal and its step DAG (--json: the hub's goal body)",
  next: "usage: mesh next [--repo R] [--goal G] [--json]     list ready steps (--json: {steps})",
  take: "usage: mesh take <step>     take over a paused or stalled step",
  machines: "usage: mesh machines [--label L] [--json]     your machines and their sessions (also: mesh fleet)",
  fleet: [
    "usage: mesh fleet [--label L] [--json]     your machines and their sessions (also: mesh machines)",
    "       mesh fleet pause <reason…>     admins: no pulse fires and no headless offer is made until resumed; running work goes on",
    "       mesh fleet resume [reason…]     admins: end the fleet pause",
  ].join("\n"),
  offers: "usage: mesh offers [--json]     offers to your machines",
};

export function meshCommands(c: CliEnv): Command[] {
  return withHelp([
    setupCommand(c),
    doctorCommand(c),
    skillCommand(c),
    statusCommand(c),
    aideRow(c),
    ...proposalRows(c),
    lsCommand(c),
    sayCommand(c),
    labelCommand(c),
    jumpCommand(c),
    restartCommand(c),
    killCommand(c),
    watchCommand(c),
    runCommand(c),
    newCommand(c),
    tuiCommand(c),
    upgradeCommand(c),
    ledgerCommand(c),
    assetsCommand(c),
    ...hubCommands(c),
    ...statusCommands(c),
    pulseCommand(c),
    agentsCommand(c),
    agentCommand(c),
    ...offerCommands(c, (args) => runCommand(c).run(args)),
    debriefCommand(c, (args) => runCommand(c).run(args)),
  ]);
}

function withHelp(commands: Command[]): Command[] {
  return commands.map((cmd) => {
    const help = HELP_TEXT[cmd.name];
    return cmd.help === undefined && help !== undefined ? { ...cmd, help } : cmd;
  });
}

/** RL-44 REQ-AD-4: the raw `aide` value of daemon.json (undefined: no file, no key or no JSON). */
function rawAideKey(file: string): unknown {
  try {
    return (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>).aide;
  } catch {
    return undefined;
  }
}
