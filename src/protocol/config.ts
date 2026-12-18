import { join } from "node:path";
import { z } from "zod";
import { PackTool } from "./aide-pack.ts";
import { DURATION_RE } from "./duration.ts";

/**
 * Which sessions a daemon reports to the hub (Q5, MM-1). `steps`: only sessions holding a step;
 * `me`: also the other sessions as metadata that only their owner sees; `all`: the team sees them.
 */
export const ShareLevel = z.enum(["steps", "me", "all"]);
export type ShareLevel = z.infer<typeof ShareLevel>;

/** MM-3: the rule syntax of an accept policy. */
export const ACCEPT_RULE_TEXT = "an accept rule is self, off, user:<id> or machine:<nickname or id>";
/** MM-3: one accept rule: `self`, `off`, `user:<id>` or `machine:<nickname or id>`. */
export const AcceptRule = z.string().regex(/^(self|off|user:[^\s,]{1,100}|machine:[^\s,]{1,100})$/, ACCEPT_RULE_TEXT);
/** MM-3: whose offers a machine (or session) accepts automatically; `off` only alone. */
export const AcceptPolicy = z
  .array(AcceptRule)
  .min(1)
  .max(20)
  .refine((a) => !a.includes("off") || a.length === 1, "off cannot be combined with other rules");
export type AcceptPolicy = z.infer<typeof AcceptPolicy>;

/**
 * Normalise an accept policy: a string is split on `,`; items are trimmed, empty items dropped,
 * repeats removed, order kept. The first item that is not an `AcceptRule` is an error.
 */
export function parseAccept(input: string | readonly string[]): { accept: string[] } | { error: string } {
  const items = typeof input === "string" ? input.split(",") : [...input];
  const out: string[] = [];
  for (const item of items) {
    const t = item.trim();
    if (t === "") continue;
    if (!AcceptRule.safeParse(t).success) return { error: `not an accept rule: ${t} (${ACCEPT_RULE_TEXT})` };
    if (!out.includes(t)) out.push(t);
  }
  if (out.length === 0) return { error: "give at least one rule, or off" };
  if (out.includes("off") && out.length > 1) return { error: "off cannot be combined with other rules" };
  if (out.length > 20) return { error: "at most 20 accept rules" };
  return { accept: out };
}

/** RL-44 (C-1): one accepted pack, written by `mesh aide pack add` after the person's `y`. */
export const AidePackEntry = z.object({
  name: z.string().regex(/^[a-z0-9-]{1,32}$/),
  /** The pack folder, absolute. */
  dir: z.string().min(1).max(4096),
  /** `packHash` of the two files and the captured tools (REQ-PK-3). */
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  /** When the person accepted it (ISO time). */
  acceptedAt: z.string().refine((t) => !Number.isNaN(Date.parse(t)), "an ISO time"),
  inheritEnv: z.array(z.string()).default([]),
  /** The allowed tools as `pack add` captured them (an addition to C-1). */
  tools: z.array(PackTool).default([]),
});
export type AidePackEntry = z.infer<typeof AidePackEntry>;

const Duration = z.string().regex(DURATION_RE, "a duration is a number and m, h or d, e.g. 30m, 4h, 7d");

/**
 * RL-44 REQ-AD-4: the `aide` key of daemon.json, the whole object of contract C-1 with its
 * defaults, so a mesh of this release keeps a key a later release writes. Unknown inner keys are
 * dropped. This release uses `cwd`, `model` and `packs`; `enabled` and `wakes` are only shown.
 */
export const AideConfig = z.object({
  enabled: z.boolean().default(false),
  /** The aide's folder. A string here; the ticket route and `mesh doctor` check that it is absolute. */
  cwd: z.string().min(1).max(4096).optional(),
  start: z.enum(["first-use", "up"]).default("first-use"),
  model: z.string().min(1).max(100).optional(),
  maxContext: z.number().int().min(20000).max(900000).default(100000),
  maxAge: Duration.default("24h"),
  idleStop: z.union([z.literal("off"), Duration]).default("12h"),
  packs: z.array(AidePackEntry).default([]),
  digest: z.union([z.literal("off"), z.number().int().min(10).max(240)]).default("off"),
  wakes: z.object({ hour: z.number().int().min(0), day: z.number().int().min(0) }).default({ hour: 4, day: 24 }),
  auto: z.array(z.enum(["nudge", "label", "reply"])).default([]),
  autoLimits: z.object({ nudgePerSessionHour: z.literal(1), nudgeDay: z.literal(6), labelDay: z.literal(10) }).default({ nudgePerSessionHour: 1, nudgeDay: 6, labelDay: 10 }),
  answers: z.enum(["off", "self"]).default("self"),
  /**
   * RL-53: whose aide this daemon's aide is. `person` (default): one aide across the person's
   * machines, by the hub pin of RL-48. `machine`: one aide per daemon (the local rule); this daemon
   * never claims, moves or follows the pin, and releases a pin it holds.
   */
  scope: z.enum(["person", "machine"]).default("person"),
});
export type AideConfig = z.infer<typeof AideConfig>;

/** RL-44 REQ-AD-4: why a raw `aide` value is not valid (the first issue), or undefined when it is. */
export function aideConfigReason(raw: unknown): string | undefined {
  const r = AideConfig.safeParse(raw);
  if (r.success) return undefined;
  const i = r.error.issues[0];
  if (!i) return "not valid";
  const path = i.path.map(String).join(".");
  return `${path ? `${path}: ` : ""}${i.message}`;
}

/** RL-44 REQ-AD-4: the text of a bad `aide` key, as the ticket route, `mesh doctor` and `mesh setup` print it. */
export const aideKeyText = (reason: string) => `aide key in daemon.json is not valid: ${reason}`;

/** ~/.config/mesh/daemon.json, written by `mesh setup` (mode 0600). */
export const DaemonConfig = z.object({
  port: z.number().int().min(1024).max(65535),
  key: z.string().min(16),
  /**
   * How mesh tells you a session needs you: `desktop` (the OS notification service), `terminal`
   * (an OSC 9 notification written to the session's own terminal; it also reaches you over SSH),
   * `both`, or `off`. `true` and `false` are the older spellings of `desktop` and `off`.
   */
  notify: z.union([z.boolean(), z.enum(["desktop", "terminal", "both", "off"])]).default(true),
  workspaceRoots: z.array(z.string()).default([]),
  /** Default autopilot level for sessions (plan §3.6). */
  autopilot: z.enum(["off", "nudge", "chain"]).default("nudge"),
  /**
   * Which sessions the daemon reports to the hub (Q5, MM-1). `steps` (default for a file without
   * the field): full records only for sessions holding a step; the rest stay local and the hub sees
   * per-machine counts. `me` (written by `mesh setup` for new setups): also report sessions without
   * a step, as metadata only (state, repo name, session name, timestamps; no cwd, pane, transcript
   * or message text), shown to their owner only. `all`: the same metadata, shown to the team.
   */
  shareSessions: ShareLevel.default("steps"),
  /**
   * MM-3: whose offers this machine accepts automatically (`self`, `user:<id>`,
   * `machine:<nickname or id>`, or `off`). The hub sees it (synced with the machine facts).
   */
  accept: AcceptPolicy.default(["self"]),
  /**
   * MM-3: what the daemon does with an offer: `deliver` (auto-accept for an idle session, else list
   * it for you), `launch` (as deliver, but start a session when none is idle), `off` (decline every
   * offer). Local only; the hub does not see it.
   */
  assignments: z.enum(["deliver", "launch", "off"]).default("deliver"),
  /**
   * MM-4: under `assignments: launch`, an offer starts a session only while fewer than this many
   * sessions are live on the machine. Absent = no limit. Local only.
   */
  maxSessions: z.number().int().min(1).max(1000).optional(),
  /** RL-26: the owner allows a remote stop (interrupt or end) of this machine's sessions. */
  remoteStop: z.boolean().default(false),
  /** RL-26: the owner allows offers a service makes for a teammate (listed, never auto). */
  teamOffers: z.boolean().default(false),
  /**
   * RL-33: the daemon looks for a newer mesh release (every hour) and the terminal UI shows a
   * notice. Local only; the hub does not see it. `mesh setup --update-check on|off`.
   */
  updateCheck: z.boolean().default(true),
  /**
   * RL-56: `mesh` (the TUI) opened outside tmux puts itself in tmux session `mesh` and attaches.
   * Local only. `mesh setup --tui-tmux on|off`; `MESH_TMUX=off` or `mesh --no-tmux` also turn it off.
   */
  tuiTmux: z.boolean().default(true),
  /**
   * RL-44: the aide (C-1). Optional. A value that is not valid parses as no key, so every other key
   * and every worker tool keep working; `aideConfigReason` of the raw value gives the reason.
   */
  aide: AideConfig.optional().catch(undefined),
  /**
   * RL-52: repo (id, path suffix or name) to the folder of its checkout on this machine (absolute,
   * or starting with `~/`). A valid entry wins over the scan of the workspace roots. Local only. A
   * value that is not an object parses as no key; the daemon checks each entry.
   */
  checkouts: z.record(z.string(), z.unknown()).optional().catch(undefined),
  /**
   * RL-52: what the daemon does when the chosen checkout is `behind` or more commits behind its
   * comparison ref: `warn` (log it and go on), `refuse` (the work does not start) or `off` (no
   * check). A value that is not valid parses as no key (the defaults apply). Local only.
   */
  staleCheckout: z
    .object({ behind: z.number().int().min(1).max(1_000_000).default(200), action: z.enum(["warn", "refuse", "off"]).default("warn") })
    .optional()
    .catch(undefined),
  /**
   * RL-57 D7: mesh adds `--remote-control <name>` to the Claude it starts in a tmux window (`mesh
   * new`, the N picker, `mesh run` without --bg, a restart), when the installed Claude supports it.
   * Never the aide or a headless run. Local only. `mesh setup --remote-control on|off`;
   * `MESH_REMOTE_CONTROL=off` also turns it off.
   */
  claudeRemoteControl: z.boolean().default(true),
  /** RL-54: push the live activity of this machine's headless runs to the hub (the hub sees the fact); absent means true. */
  runActivity: z.boolean().optional(),
});
export type DaemonConfig = z.infer<typeof DaemonConfig>;
export type NotifyMode = "desktop" | "terminal" | "both" | "off";

export function notifyMode(c: Pick<DaemonConfig, "notify">): NotifyMode {
  return c.notify === true ? "desktop" : c.notify === false ? "off" : c.notify;
}

export function notifyChannels(c: Pick<DaemonConfig, "notify">): { desktop: boolean; terminal: boolean; any: boolean } {
  const m = notifyMode(c);
  const desktop = m === "desktop" || m === "both";
  const terminal = m === "terminal" || m === "both";
  return { desktop, terminal, any: desktop || terminal };
}

/** The session a notification is about: its process and, inside tmux, its pane. */
export interface NotifyTarget {
  pid?: number;
  pane?: string;
  tmuxSocket?: string;
}

/** ~/.config/mesh/credentials.json, written by `mesh login` (mode 0600), shared by CLI and daemon. */
export const Credentials = z.object({
  hub: z.string().url(),
  token: z.string(),
  user: z.object({ id: z.string(), name: z.string(), roles: z.array(z.string()) }),
  machine: z.string().optional(),
});
export type Credentials = z.infer<typeof Credentials>;

export interface MeshPaths {
  credentials: string;
  claudeMd: string;
  /** ~/.claude/skills/mesh/SKILL.md, written by `mesh setup`. */
  claudeSkill: string;
  /** RL-4: ~/.claude/skills/mesh-debrief/SKILL.md, written by `mesh setup`. */
  claudeDebriefSkill: string;
  /** OpenCode's global config folder, the mesh plugin in it and mesh's skill for OpenCode. */
  opencodeConfigDir: string;
  opencodePlugin: string;
  opencodeSkill: string;
  configDir: string;
  stateDir: string;
  daemonConfig: string;
  daemonDb: string;
  claudeConfigDir: string;
  claudeSettings: string;
  /** Solo mode (M4): the daemon's local hub and the credentials it writes for the CLI. */
  soloHubDb: string;
  soloCredentials: string;
  /** This installation's own id, sent at login so the hub tells two installations of one person apart. */
  installId: string;
  /** RL-44: the aide's default folder (Q5): `$MESH_AIDE_HOME`, else `<XDG_DATA_HOME>/mesh/aide-home`. */
  aideHome: string;
  /** RL-44: the aide's generated files and `aide.db`: `<stateDir>/aide`. */
  aideDir: string;
}

/** Resolve file locations from the environment (XDG, with MESH_* overrides for tests). */
export function resolvePaths(env: Record<string, string | undefined>, home: string): MeshPaths {
  const configDir = env.MESH_CONFIG_DIR ?? join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "mesh");
  const stateDir = env.MESH_STATE_DIR ?? join(env.XDG_STATE_HOME ?? join(home, ".local", "state"), "mesh");
  const claudeConfigDir = env.CLAUDE_CONFIG_DIR ?? join(home, ".claude");
  // OpenCode's global config folder (`opencode debug paths`); OPENCODE_CONFIG_DIR replaces it.
  const opencodeConfigDir = env.OPENCODE_CONFIG_DIR ?? join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "opencode");
  return {
    credentials: join(configDir, "credentials.json"),
    claudeMd: join(claudeConfigDir, "CLAUDE.md"),
    claudeSkill: join(claudeConfigDir, "skills", "mesh", "SKILL.md"),
    claudeDebriefSkill: join(claudeConfigDir, "skills", "mesh-debrief", "SKILL.md"),
    opencodeConfigDir,
    opencodePlugin: join(opencodeConfigDir, "plugins", "mesh-harness.js"),
    opencodeSkill: join(opencodeConfigDir, "skills", "mesh", "SKILL.md"),
    configDir,
    stateDir,
    daemonConfig: join(configDir, "daemon.json"),
    daemonDb: join(stateDir, "daemon.db"),
    claudeConfigDir,
    claudeSettings: join(claudeConfigDir, "settings.json"),
    soloHubDb: join(stateDir, "solo-hub.db"),
    soloCredentials: join(stateDir, "solo.json"),
    installId: join(configDir, "install-id"),
    aideHome: env.MESH_AIDE_HOME ?? join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "mesh", "aide-home"),
    aideDir: join(stateDir, "aide"),
  };
}

/** Header carrying the per-user daemon secret on every local request. */
export const KEY_HEADER = "x-mesh-key";
