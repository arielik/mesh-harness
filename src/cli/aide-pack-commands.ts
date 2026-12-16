// RL-44 REQ-PK-4: `mesh aide pack add <dir> | ls | rm <name>`. The `pack` row of `mesh aide`
// (src/cli/aide-commands.ts) calls `packCommand`. In LC-2 this is a stub; LC-3 fills it and keeps
// the signature.

import type { CliEnv } from "./context.ts";

/** What `packCommand` needs; `mesh aide` gives it its whole deps. */
export type PackDeps = Pick<CliEnv, "io">;

/** `mesh aide pack ...`. LC-2 stub: the text below on stderr, exit 2. */
export function packCommand(_args: readonly string[], deps: PackDeps): Promise<number> {
  deps.io.err("mesh aide pack comes with a later release");
  return Promise.resolve(2);
}
