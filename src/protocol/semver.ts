// Semver precedence for mesh's own versions (moved out of update.ts by RL-61 so the lean `mesh status`
// can compare versions without loading zod). update.ts re-exports all of it.

/** A semver 2.0 version: `MAJOR.MINOR.PATCH`, an optional pre-release tag and optional build metadata. */
export const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export interface Semver {
  major: number;
  minor: number;
  patch: number;
  /** Pre-release identifiers (`rc.1` is `["rc", "1"]`); empty for a release. */
  pre: string[];
}

/** The parts of a semver string, or undefined when it does not parse (`dev`, `1.2`, `v1.2.3`). Build metadata is dropped. */
export function parseSemver(v: string): Semver | undefined {
  const m = SEMVER.exec(v);
  if (!m) return undefined;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? m[4].split(".") : [] };
}

/** True for a version with a pre-release tag (`0.2.0-rc.1`); false for a release or a string that does not parse. */
export function isPrerelease(v: string): boolean {
  return (parseSemver(v)?.pre.length ?? 0) > 0;
}

const NUMERIC = /^\d+$/;

function comparePre(a: string[], b: string[]): -1 | 0 | 1 {
  // A release ranks above any of its pre-releases.
  if (a.length === 0 || b.length === 0) return a.length === b.length ? 0 : a.length === 0 ? 1 : -1;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i] as string;
    const y = b[i] as string;
    if (x === y) continue;
    const xn = NUMERIC.test(x);
    const yn = NUMERIC.test(y);
    if (xn && yn) return Number(x) < Number(y) ? -1 : 1;
    if (xn !== yn) return xn ? -1 : 1; // numeric identifiers rank below alphanumeric ones
    return x < y ? -1 : 1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

/**
 * Semver precedence of `a` against `b`: -1, 0 or 1. Pre-release tags count (`0.2.0-rc.1 < 0.2.0`,
 * `rc.2 < rc.10`), build metadata does not. Undefined ("unknown") when either side does not parse;
 * an unknown comparison never produces a notice.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | undefined {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) return undefined;
  for (const k of ["major", "minor", "patch"] as const) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
  return comparePre(x.pre, y.pre);
}
