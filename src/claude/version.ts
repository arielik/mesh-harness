import { run, type Runner } from "./exec.ts";

/** Oldest Claude Code version the M0 spikes confirmed (docs/spikes). */
export const MIN_CLAUDE_VERSION = "2.1.314";
/** RL-44 REQ-AD-2: oldest Claude Code version that runs the aide's launch (spike s11). */
export const MIN_AIDE_CLAUDE_VERSION = "2.1.314";

export function parseVersion(text: string): string | undefined {
  return /(\d+\.\d+\.\d+)/.exec(text)?.[1];
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

/** The version that `<bin> --version` prints (RL-44: `bin` is `MESH_CLAUDE_BIN` for the aide), or undefined. */
export async function claudeVersion(runner: Runner = run, bin = "claude"): Promise<string | undefined> {
  const r = await runner(bin, ["--version"], { timeoutMs: 10_000 });
  return r.code === 0 ? parseVersion(r.stdout) : undefined;
}
