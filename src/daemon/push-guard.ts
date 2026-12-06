// RL-32 (`run-push`): a headless run whose profile has `push` gets a pre-push hook that refuses any ref but the
// branches its profile's `push` names, as fast-forwards. The hook is set through `core.hooksPath`
// in the run's environment (git's command-line config level), so it binds every `git push` of the
// run's process tree; the repo's own hooks keep running through one forwarding hook each.

import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

const forward = (orig: string, name: string) => `#!/bin/sh\n# mesh run: forwards to the repo's own hook.\nexec ${sh(join(orig, name))} "$@"\n`;

/** The pre-push hook: refuses a ref outside `branches`, a deletion and a push that is not a fast-forward; then runs the repo's own pre-push. */
export function prePushHook(branches: readonly string[], orig: string, profile: string): string {
  const allowed = branches.map((b) => `refs/heads/${b}`).join(" ");
  return `#!/bin/sh
# mesh run (RL-32): profile ${profile} may push: ${allowed || "nothing"}.
allowed=${sh(allowed)}
input=$(cat)
refused=
while read -r lref lsha rref rsha; do
  [ -n "$rref" ] || continue
  ok=
  for a in $allowed; do [ "$rref" = "$a" ] && ok=1; done
  if [ -z "$ok" ]; then
    refused="$refused $rref"
    continue
  fi
  case "$lsha" in *[!0]*) ;; *) refused="$refused $rref(delete)"; continue ;; esac
  case "$rsha" in
    *[!0]*) git merge-base --is-ancestor "$rsha" "$lsha" 2>/dev/null || refused="$refused $rref(not a fast-forward)" ;;
  esac
done <<EOF
$input
EOF
if [ -n "$refused" ]; then
  echo "mesh: this headless run may not push:$refused (profile ${profile} allows: \${allowed:-nothing})" >&2
  exit 1
fi
if [ -x ${sh(join(orig, "pre-push"))} ]; then
  printf '%s\\n' "$input" | ${sh(join(orig, "pre-push"))} "$@"
  exit $?
fi
exit 0
`;
}

/**
 * Write the run's hooks under `<runDir>/git-hooks` and return the environment that points git at
 * them. `origHooks` is the worktree's own hooks folder (`git rev-parse --git-path hooks`, absolute).
 */
export function installPushGuard(runDir: string, origHooks: string, branches: readonly string[], profile: string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const dir = join(runDir, "git-hooks");
  mkdirSync(dir, { recursive: true });
  if (existsSync(origHooks)) {
    for (const name of readdirSync(origHooks)) {
      if (name === "pre-push" || name.endsWith(".sample")) continue;
      const st = statSync(join(origHooks, name));
      if (!st.isFile() || (st.mode & 0o111) === 0) continue;
      writeFileSync(join(dir, name), forward(origHooks, name));
      chmodSync(join(dir, name), 0o755);
    }
  }
  writeFileSync(join(dir, "pre-push"), prePushHook(branches, origHooks, profile));
  chmodSync(join(dir, "pre-push"), 0o755);
  // Appended after any config the daemon's own environment passes to git.
  const n = Number(env.GIT_CONFIG_COUNT ?? 0);
  const i = Number.isInteger(n) && n >= 0 ? n : 0;
  return { GIT_CONFIG_COUNT: String(i + 1), [`GIT_CONFIG_KEY_${i}`]: "core.hooksPath", [`GIT_CONFIG_VALUE_${i}`]: resolve(dir) };
}
