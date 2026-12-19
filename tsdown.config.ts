import { createRequire } from "node:module";
import { defineConfig } from "tsdown";

/**
 * Node can't put some built-ins in a startup snapshot (node:http aborts the build; child_process and
 * readline are "not yet fully verified"), so dist/snapshot.cjs gets them lazily: each named import is a
 * function that loads the module on its first call, after the process has started from the snapshot.
 */
const LAZY_BUILTINS = ["node:http", "node:https", "node:net", "node:child_process", "node:readline", "node:readline/promises", "node:worker_threads"];
function lazyBuiltins() {
  const req = createRequire(import.meta.url);
  const prefix = "\0mesh-lazy:";
  return {
    name: "mesh-lazy-builtins",
    resolveId: {
      order: "pre" as const,
      handler(id: string) {
        const name = id.startsWith("node:") ? id : `node:${id}`;
        return LAZY_BUILTINS.includes(name) ? prefix + name : null;
      },
    },
    load(id: string) {
      if (!id.startsWith(prefix)) return null;
      const name = id.slice(prefix.length);
      const mod = req(name) as Record<string, unknown>;
      const fns = Object.keys(mod).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k) && typeof mod[k] === "function");
      return [
        `const m = () => process.getBuiltinModule(${JSON.stringify(name)});`,
        ...fns.map((k) => `export function ${k}(...a) { const f = m().${k}; return new.target ? Reflect.construct(f, a) : f.apply(this, a); }`),
        "export default new Proxy({}, { get: (_, k) => m()[k] });",
      ].join("\n");
    },
  };
}

// RL-59 WP2: one npm package, bin dist/main.mjs.
// - Dependencies are bundled into dist (a bundled module loads several times faster than the same package
//   resolved file by file from node_modules), except pg, which only a Postgres hub loads.
// - Every import() in src becomes its own chunk next to main.mjs, so a command loads only the chunks it
//   uses (see src/main.ts).
// - dist/snapshot.cjs: the whole CLI as one CommonJS file, which `node --build-snapshot` needs; mesh
//   builds the TUI startup snapshot from it on the user's machine (src/cli/snapshot.ts).
const deps = { neverBundle: ["pg"], alwaysBundle: [/^(?!pg$)/], onlyBundle: false as const };

export default defineConfig([
  {
    entry: ["src/main.ts"],
    format: "esm",
    platform: "node",
    target: "node22",
    outDir: "dist",
    clean: true,
    sourcemap: true,
    deps,
  },
  {
    entry: { snapshot: "src/cli/snapshot-entry.ts" },
    format: "cjs",
    platform: "node",
    target: "node22",
    outDir: "dist",
    clean: false,
    sourcemap: false,
    deps,
    outExtensions: () => ({ js: ".cjs" }),
    outputOptions: { codeSplitting: false },
    plugins: [lazyBuiltins()],
  },
]);
