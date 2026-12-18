// RL-57 WP-1: the contract types (plan docs/plans/2026-12-18-claude-restart-rc.md §4.1, §4.3, D7).
import { describe, expect, it } from "vitest";
import { DaemonConfig } from "./config.ts";
import { SyncRequest } from "./hub.ts";
import { InstalledClaude, RESTART_OUTCOMES, RESTART_REFUSALS, restartSucceeded } from "./claude-restart.ts";
import { Session } from "./session.ts";

const session = {
  sid: "s1",
  claudeSessionIds: ["c1"],
  cwd: "/w",
  kind: "interactive",
  state: "idle",
  quiet: false,
  startedAt: 1,
  lastEventAt: 2,
  turns: 0,
  humanPrompts: 0,
  seenByReconciler: true,
};

describe("RL-57 contracts", () => {
  it("test_RL57_session_version_fields: the version fields are optional and kept when set", () => {
    expect(Session.parse(session)).not.toHaveProperty("claudeVersion");
    const s = Session.parse({ ...session, claudeVersion: "2.1.340", claudeOutdated: true });
    expect(s).toMatchObject({ claudeVersion: "2.1.340", claudeOutdated: true });
  });

  it("test_RL57_sync_drops_version_fields: the hub's sync body drops the local version fields (D4)", () => {
    const body = SyncRequest.parse({ sessions: [{ ...session, claudeVersion: "2.1.340", claudeOutdated: true }] });
    expect(body.sessions[0]).toBeDefined();
    expect(body.sessions[0]).not.toHaveProperty("claudeVersion");
    expect(body.sessions[0]).not.toHaveProperty("claudeOutdated");
  });

  it("test_RL57_config_claudeRemoteControl: daemon.json without the key parses to true; false stays false (REQ-RC-1)", () => {
    const base = { port: 20000, key: "k".repeat(32) };
    expect(DaemonConfig.parse(base).claudeRemoteControl).toBe(true);
    expect(DaemonConfig.parse({ ...base, claudeRemoteControl: false }).claudeRemoteControl).toBe(false);
  });

  it("test_RL57_installed_claude_shape: InstalledClaude has version, remoteControl and checkedAt", () => {
    expect(InstalledClaude.parse({ version: "2.1.352", remoteControl: true, checkedAt: 5 })).toEqual({ version: "2.1.352", remoteControl: true, checkedAt: 5 });
    expect(InstalledClaude.safeParse({ version: "2.1.352" }).success).toBe(false);
  });

  it("test_RL57_restart_codes: refusal and outcome codes of §4.3; only ok, started and resume-question succeed", () => {
    expect([...RESTART_REFUSALS]).toEqual(["busy", "no-pane", "no-id", "aide", "headless", "opencode", "draft", "dialog", "current", "copy-mode", "step-flags", "vim-normal"]);
    expect([...RESTART_OUTCOMES]).toEqual(["ok", "started", "resume-question", "exit-timeout", "not-shell", "failed"]);
    const ok = [...RESTART_REFUSALS, ...RESTART_OUTCOMES].filter(restartSucceeded);
    expect(ok).toEqual(["ok", "started", "resume-question"]);
  });
});
