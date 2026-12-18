// RL-57 D7: Remote Control argv (plan docs/plans/2026-12-18-claude-restart-rc.md §3 D7, §4.5). Pure; no claude runs.
import { describe, expect, it } from "vitest";
import { DaemonConfig } from "../protocol/index.ts";
import { aideArgv } from "./aide.ts";
import type { Runner } from "./exec.ts";
import { helpListsRemoteControl, remoteControlArgv, remoteControlSupport, remoteControlWanted } from "./remote-control.ts";

const HELP = ["Usage: claude [options] [command] [prompt]", "", "Options:", "  -n, --name <name>          Session name", "  --remote-control [name]    Start with Remote Control on", "  -r, --resume [id]          Resume"].join("\n");
const yes = { remoteControl: true };

describe("remoteControlWanted / remoteControlArgv", () => {
  it("test_RL57_rc_config_default: daemon.json without the key parses to true; newConfig-like configs and absent config want it (REQ-RC-1)", () => {
    expect(DaemonConfig.parse({ port: 31998, key: "k".repeat(32) }).claudeRemoteControl).toBe(true);
    expect(DaemonConfig.parse({ port: 31998, key: "k".repeat(32), claudeRemoteControl: false }).claudeRemoteControl).toBe(false);
    expect(remoteControlWanted({ config: undefined, env: {} })).toBe(true);
    expect(remoteControlWanted({ config: {}, env: {} })).toBe(true);
    expect(remoteControlWanted({ config: { claudeRemoteControl: true }, env: {} })).toBe(true);
    expect(remoteControlWanted({ config: { claudeRemoteControl: false }, env: {} })).toBe(false);
  });

  it("test_RL57_rc_env_off: MESH_REMOTE_CONTROL=off turns it off whatever the config says; other values do not (REQ-RC-1)", () => {
    expect(remoteControlWanted({ config: { claudeRemoteControl: true }, env: { MESH_REMOTE_CONTROL: "off" } })).toBe(false);
    expect(remoteControlWanted({ config: undefined, env: { MESH_REMOTE_CONTROL: " OFF " } })).toBe(false);
    expect(remoteControlWanted({ config: undefined, env: { MESH_REMOTE_CONTROL: "on" } })).toBe(true);
    expect(remoteControlWanted({ config: { claudeRemoteControl: false }, env: { MESH_REMOTE_CONTROL: "on" } })).toBe(false);
    expect(remoteControlArgv("a", { config: {}, env: { MESH_REMOTE_CONTROL: "off" }, installed: yes })).toEqual([]);
  });

  it("test_RL57_rc_argv: --remote-control <name> when wanted and supported, the name as one word", () => {
    expect(remoteControlArgv("mesh-harness", { config: {}, env: {}, installed: yes })).toEqual(["--remote-control", "mesh-harness"]);
    expect(remoteControlArgv("my proj·G1.a", { config: undefined, env: {}, installed: yes })).toEqual(["--remote-control", "my proj·G1.a"]);
    expect(remoteControlArgv("x", { config: { claudeRemoteControl: false }, env: {}, installed: yes })).toEqual([]);
  });

  it("test_RL57_rc_unsupported: omitted when the installed Claude lacks the flag or is unknown (REQ-RC-4)", () => {
    expect(remoteControlArgv("x", { config: {}, env: {}, installed: { remoteControl: false } })).toEqual([]);
    expect(remoteControlArgv("x", { config: {}, env: {}, installed: undefined })).toEqual([]);
  });

  it("test_RL57_rc_help: helpListsRemoteControl finds the option, not a longer word or prose", () => {
    expect(helpListsRemoteControl(HELP)).toBe(true);
    expect(helpListsRemoteControl("  --remote-control, --rc   Remote Control")).toBe(true);
    expect(helpListsRemoteControl("Options:\n  --resume [id]\n")).toBe(false);
    expect(helpListsRemoteControl("  --remote-control-port <n>\n")).toBe(false);
    expect(helpListsRemoteControl("use the remote-control command")).toBe(false);
    expect(helpListsRemoteControl("")).toBe(false);
  });

  it("test_RL57_rc_support_probe: remoteControlSupport runs <bin> --help once; a failing claude is unknown (REQ-RC-4)", async () => {
    const seen: string[][] = [];
    const runner = (stdout: string, code = 0): Runner => async (cmd, args) => (seen.push([cmd, ...args]), { code, stdout, stderr: "" });
    expect(await remoteControlSupport(runner(HELP), "/opt/claude")).toEqual({ remoteControl: true });
    expect(await remoteControlSupport(runner("Options:\n  --resume\n"), "/opt/claude")).toEqual({ remoteControl: false });
    expect(await remoteControlSupport(runner("", 127), "/opt/claude")).toBeUndefined();
    expect(seen).toEqual([
      ["/opt/claude", "--help"],
      ["/opt/claude", "--help"],
      ["/opt/claude", "--help"],
    ]);
  });

  it("test_RL57_rc_never_aide: the aide's argv never carries --remote-control (REQ-RC-5)", () => {
    const aide = aideArgv({ claudeBin: "claude", model: "m" }, { sessionId: "00000000-0000-4000-8000-000000000000", dir: "/tmp/aide" });
    expect(aide).not.toContain("--remote-control");
  });
});
