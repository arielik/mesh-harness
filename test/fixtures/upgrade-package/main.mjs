#!/usr/bin/env node
// RL-33 test fixture: stands in for mesh-harness's dist/main.mjs in the upgrade and installer tests
// (test/helpers/release-kit.ts packs it as package/dist/main.mjs; dist/ is ignored by git, so it is
// kept here). No dependencies. Behaviour comes from package.json:
//   fixture.broken   every command exits 1 (a release that does not start)
//   fixture.upgrade  false: "upgrade" is an unknown command (a mesh older than 0.1.51)
// Every command but --version appends its arguments to $FIXTURE_LOG, one line each, prefixed with
// "<version>: " when FIXTURE_LOG_VERSION=1.
import { appendFileSync, readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const flags = pkg.fixture ?? {};
const args = process.argv.slice(2);
if (flags.broken) {
  console.error("fixture: this build is broken");
  process.exit(1);
}
if (args[0] === "--version") {
  console.log(pkg.version);
  process.exit(0);
}
if (process.env.FIXTURE_LOG) {
  const prefix = process.env.FIXTURE_LOG_VERSION === "1" ? `${pkg.version}: ` : "";
  appendFileSync(process.env.FIXTURE_LOG, `${prefix}${args.join(" ")}\n`);
}
if (args[0] === "upgrade" && flags.upgrade === false) {
  console.log('mesh: unknown command "upgrade"');
  process.exit(2);
}
process.exit(0);
