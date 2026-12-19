// RL-59 WP2: the entry of the startup snapshot (src/cli/snapshot.ts), bundled as dist/snapshot.cjs.
//
// `node --build-snapshot dist/snapshot.cjs` runs this file once: it loads the whole CLI (that is the
// point: the loaded heap is what the snapshot keeps) and registers main() to run when a process starts
// from the snapshot. Nothing here may read the environment, the clock or the terminal at load time,
// since those would be frozen into the snapshot; main() reads them when it runs.

import { startupSnapshot } from "node:v8";
import pkg from "../../package.json" with { type: "json" };
import { trustSystemCertificates } from "../protocol/system-ca.ts";
import { dispatch } from "./commands.ts";
import { paths, stdio, type CliEnv } from "./context.ts";
import { meshCommands } from "./mesh-commands.ts";
import { exitQuietlyOnClosedPipe } from "./pipes.ts";
import { restoreNodeOptions, SNAPSHOT_CHECK, SNAPSHOT_OK, withoutSnapshotFlags } from "./snapshot.ts";
import { quietWarnings, trustSystemCaOnFirstRemoteFetch } from "./startup.ts";

async function main(): Promise<void> {
  // A re-exec (Ctrl+R upgrade, U) must run the plain bundle of whatever mesh is installed then.
  process.execArgv.splice(0, process.execArgv.length, ...withoutSnapshotFlags(process.execArgv));
  // RL-59 F1 N2: the hand-off left the preloads of NODE_OPTIONS out (they ran before it); children get them.
  restoreNodeOptions(process.env);
  exitQuietlyOnClosedPipe(process);
  quietWarnings(process);
  trustSystemCaOnFirstRemoteFetch(() => void trustSystemCertificates(process.getBuiltinModule("node:tls")));
  // node --snapshot-blob BLOB SCRIPT ...args: argv[1] is dist/main.mjs, as in a plain start.
  const argv = process.argv.slice(2);
  if (argv[0] === SNAPSHOT_CHECK) {
    // The build's check: the heap came back, and a child process can be started (the TUI starts tmux).
    const { execFile } = process.getBuiltinModule("node:child_process");
    const child = await new Promise<string>((done, fail) => execFile(process.execPath, ["--version"], (e, out) => (e ? fail(e) : done(out.trim()))));
    process.stdout.write(`${SNAPSHOT_OK} ${pkg.version} (child ${child})\n`);
    return;
  }
  const p = paths();
  const self = [process.execPath, process.argv[1] ?? "mesh"];
  const env: CliEnv = { io: stdio, paths: p, env: process.env, cwd: process.cwd(), self, version: pkg.version };
  try {
    process.exitCode = await dispatch(argv, meshCommands(env), pkg.version, (s) => stdio.out(s));
  } catch (e) {
    stdio.err(`mesh: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}

startupSnapshot.setDeserializeMainFunction(() => void main());
