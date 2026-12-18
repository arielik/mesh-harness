// RL-1: best-effort secret redaction of text a machine sends to the hub (artifacts, transcripts).

const PEM = /-----BEGIN ([A-Z0-9 ]*)PRIVATE KEY-----[\s\S]*?-----END \1PRIVATE KEY-----/g;
const TOKENS = [
  /gh[pousr]_[A-Za-z0-9]{36,}/g,
  /github_pat_[A-Za-z0-9_]{22,}/g,
  /glpat-[A-Za-z0-9_-]{20,}/g,
  /xox[abprs]-[A-Za-z0-9-]{10,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /sk-ant-[A-Za-z0-9_-]{20,}/g,
  /sk-[A-Za-z0-9]{32,}/g,
  /AIza[0-9A-Za-z_-]{35}/g,
];
const ASSIGNMENT = /\b(password|passwd|secret|token|api[_-]?key)(\s*[=:]\s*)(["']?)([^\s"']{6,})\3/gi;
// RL-54 S1 to S4 (shared, high precision): an upper-case env assignment, URL userinfo, a Bearer
// value, the value of an HTTP auth header.
const ENV_ASSIGNMENT = /(?<![A-Za-z0-9_])([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIALS?)(?:_[A-Z0-9]+)*=)(["']?)([^\s"']{8,})\2/g;
const USERINFO = /(\b[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:@/]+:)([^\s@/]+)@/g;
const BEARER = /\b(Bearer\s+)([A-Za-z0-9._~+/=-]{8,})/g;
// r1 N4: the value is a scheme and its token, or one token that ends the value (a quote or the line's
// end follows), so prose after a header name is kept; the name may be quoted (JSON).
const AUTH_HEADER = /((?:^[ \t]*|(?:-H|--header)(?:\s+|=)["']?|["'])(?:(?:Proxy-)?Authorization|PRIVATE-TOKEN|X-Api-Key|[A-Za-z0-9-]*-Token)["']?[ \t]*:[ \t]*["']?)((?:Basic|Bearer|Token|Digest|Negotiate)[ \t]+[A-Za-z0-9._~+/=:-]{8,}|[A-Za-z0-9._~+/=:-]{8,}(?=["']|[ \t]*$))/gim;
// RL-54 C1 to C3 (redactCommand only): broad command-line nets that would mangle prose.
const USER_FLAG = /((?:^|\s)(?:-u|--user)(?:\s+|=)["']?[^\s:'"]+:)([^\s'"]+)/g;
const SECRET_FLAG = /((?:^|\s)--(?:password|passwd|token|secret|api-key)(?:=|\s+))(["']?)([^\s"']+)\2/g;
const MYSQL_P = /(\b(?:mysql|mariadb|mysqldump)\b[^\n|;&]*?\s-p)([^\s'"]+)/g;
const MARK = "[REDACTED";
const WHOLE_MARK = /^\[REDACTED[^\]]*\]$/;

/**
 * Replaces private key blocks, the given literals (each at least 8 characters), known token forms
 * and `password=…`-style values with `[REDACTED…]`, in this order: PEM blocks, literals, tokens,
 * assignments. RL-7: an assignment with `=` or a quoted value is always redacted; an unquoted `:` value
 * only when it is token-like (after trailing `.,;:!?)]}` are set aside: at least 6 characters, no
 * `://`, and a digit or at least 20 characters), so prose such as `secret: hardcoded API token` is kept. `count` is the number of secrets replaced, each counted once: an assignment whose value
 * is exactly a redaction mark is left as it is, and one whose value contains a mark among other text is
 * redacted whole, in both cases without being counted again.
 */
export function redactSecrets(text: string, literals?: readonly string[]): { text: string; count: number } {
  let count = 0;
  let out = text.replace(PEM, () => {
    count++;
    return "[REDACTED private key]";
  });
  for (const l of literals ?? []) {
    if (!l || l.length < 8) continue;
    const parts = out.split(l);
    if (parts.length > 1) {
      count += parts.length - 1;
      out = parts.join("[REDACTED]");
    }
  }
  for (const re of TOKENS) {
    out = out.replace(re, () => {
      count++;
      return "[REDACTED]";
    });
  }
  out = out.replace(ASSIGNMENT, (m: string, key: string, sep: string, q: string, value: string) => {
    // `[REDACTED private key]` stops at its first space, so a bare `[REDACTED` is a whole mark too.
    if (WHOLE_MARK.test(value) || value === MARK) return m;
    // A value that holds a secret an earlier pass replaced (with text around it): redact all of it,
    // so no tail is kept, but the secret was counted already.
    if (value.includes(MARK)) return `${key}${sep}${q}[REDACTED]${q}`;
    if (sep.includes("=") || q !== "") {
      count++;
      return `${key}${sep}${q}[REDACTED]${q}`;
    }
    // RL-7: unquoted `:` form — only token-like values; trailing punctuation is kept.
    const tail = /[.,;:!?)\]}]+$/.exec(value)?.[0] ?? "";
    const core = value.slice(0, value.length - tail.length);
    const tokenLike = core.length >= 6 && !core.includes("://") && (/\d/.test(core) || core.length >= 20);
    if (!tokenLike) return m;
    count++;
    return `${key}${sep}[REDACTED]${tail}`;
  });
  out = redactValues(out, [ENV_ASSIGNMENT, USERINFO, BEARER, AUTH_HEADER], () => count++);
  return { text: count ? out : text, count };
}

/**
 * Replace the value group of each form with `[REDACTED]`, the rest kept (group 1 the prefix, the last
 * group the value, a middle group a quote repeated after the value). A value that is a mark or holds
 * one (an earlier pass replaced a secret in it) is redacted whole without being counted again.
 */
function redactValues(text: string, forms: readonly RegExp[], counted: () => void): string {
  let out = text;
  for (const re of forms) {
    out = out.replace(re, (...a: unknown[]) => {
      const groups = a.slice(1, a.findIndex((x) => typeof x === "number")) as (string | undefined)[];
      const value = groups.at(-1) ?? "";
      const quote = groups.length === 3 ? (groups[1] ?? "") : "";
      const rest = re === USERINFO ? "@" : quote;
      if (!value.includes(MARK)) counted();
      return `${groups[0] ?? ""}${quote}[REDACTED]${rest}`;
    });
  }
  return out;
}

/**
 * RL-54: `redactSecrets`, then the command-line nets C1 to C3 (`-u user:password`, `--password` and
 * the like, `mysql -p<value>`). Only for a `Bash` command, never for prose.
 */
export function redactCommand(text: string, literals?: readonly string[]): { text: string; count: number } {
  const first = redactSecrets(text, literals);
  let count = first.count;
  const out = redactValues(first.text, [USER_FLAG, SECRET_FLAG, MYSQL_P], () => count++);
  return { text: count ? out : text, count };
}
