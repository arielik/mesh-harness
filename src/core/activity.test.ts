// RL-49 AC-1 (REQ-WATCH-1): activityFromStream, the redactSecrets forms S1 to S4 and redactCommand
// (docs/specs/RL-49.md, The mapping). Secret-looking fixtures are built at run time from parts, so no
// such literal is committed.

import { describe, expect, it } from "vitest";
import * as core from "./index.ts";

type Entry = { seq: number; at: number; kind: string; tool?: string; text: string };
type Redact = (text: string, literals?: readonly string[]) => { text: string; count: number };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- new exports, read loosely
const C = core as any;
const activity = (lines: string[], o: { secrets: string[]; firstSeq: number; now: number }): Entry[] => C.activityFromStream(lines, o);
const redactSecrets: Redact = (t, l) => C.redactSecrets(t, l);
const redactCommand: Redact = (t, l) => C.redactCommand(t, l);

const glpat = "glp" + "at-" + "abcdefghijklmnopqrst";
const ghp = "gh" + "p_" + "aB3".repeat(12);
const pgpw = "PGPASS" + "WORD=hunter2xx";
const LITERAL = "lit-" + "eral-secret-42";
const NOW = 1_800_000_000_000;

const j = (v: unknown) => JSON.stringify(v);
const assistant = (...content: unknown[]) => j({ type: "assistant", message: { id: `m-${Math.random()}`, content } });
const user = (...content: unknown[]) => j({ type: "user", message: { content } });

describe("RL-watch AC-1 activityFromStream", () => {
  it("RL-watch AC-1 the fixture stream gives exactly the A.1 entries", () => {
    const long = "L".repeat(1_500);
    // The token sits at positions 595 to 620: across the cut at 599.
    const cutText = `${"a".repeat(595)}${glpat} tail with ${LITERAL}`;
    const errFirst = `${pgpw} failed ${"e".repeat(300)}`;
    const lines = [
      j({ type: "system", subtype: "init", model: "claude-opus-5-5", session_id: "s1" }),
      assistant({ type: "text", text: long }),
      assistant({ type: "text", text: cutText }),
      assistant({ type: "tool_use", id: "tu-g", name: "Grep", input: { pattern: ghp, path: "src", glob: "*.ts" } }),
      assistant({ type: "tool_use", id: "tu-r", name: "Read", input: { file_path: "/w/src/a.ts" } }),
      assistant({ type: "thinking", thinking: "secret thoughts" }),
      user({ type: "tool_result", tool_use_id: "tu-r", content: `file content ${ghp}` }),
      user({ type: "tool_result", tool_use_id: "tu-g", is_error: true, content: `${errFirst}\nsecond line` }),
      j({ type: "result", subtype: "success", num_turns: 7, total_cost_usd: 0.25 }),
      "not json at all",
      '{"type":"assistant","message":{"content":[{"type":"text","te',
    ];
    const got = activity(lines, { secrets: [LITERAL], firstSeq: 11, now: NOW });
    expect(got.map((e) => e.seq)).toStrictEqual([11, 12, 13, 14, 15, 16, 17]);
    expect(got.every((e) => e.at === NOW)).toBe(true);
    expect(got.map((e) => [e.kind, e.tool])).toStrictEqual([
      ["status", undefined],
      ["text", undefined],
      ["text", undefined],
      ["tool", "Grep"],
      ["tool", "Read"],
      ["error", "Grep"],
      ["result", undefined],
    ]);
    expect(got[0]?.text).toBe("started · model claude-opus-5-5");
    expect(got[1]?.text).toBe(`${"L".repeat(599)}…`);
    expect(got[2]?.text.length).toBe(600);
    expect(got[2]?.text.endsWith("…")).toBe(true);
    for (const part of ["glp", "abcdefgh", "pat-"]) expect(got[2]?.text, part).not.toContain(part);
    // Redacted before the cut: the cut falls inside the marker, never inside the token.
    expect(got[2]?.text.endsWith("[RED…")).toBe(true);
    expect(got[3]?.text).not.toContain(ghp);
    expect(got[3]?.text).toContain("src");
    expect(got[3]?.text).toContain("*.ts");
    expect(got[4]?.text).toBe("/w/src/a.ts");
    const err = got[5]?.text ?? "";
    expect(err.startsWith("tool error: ")).toBe(true);
    expect(err.length).toBeLessThanOrEqual(120);
    expect(err).not.toContain("hunter2xx");
    expect(err).toContain("[REDACTED]");
    expect(got[6]?.text).toBe("ended: success · 7 turns · $0.25");
    expect(JSON.stringify(got)).not.toContain("secret thoughts");
    expect(JSON.stringify(got)).not.toContain(ghp);

    // A given literal is redacted (whole text under the cut).
    const lit = activity([assistant({ type: "text", text: `use ${LITERAL} here` })], { secrets: [LITERAL], firstSeq: 1, now: NOW });
    expect(lit).toStrictEqual([{ seq: 1, at: NOW, kind: "text", text: "use [REDACTED] here" }]);
    expect(activity(["not json", '{"type":"result"'], { secrets: [], firstSeq: 1, now: NOW })).toStrictEqual([]);
  });

  const S_POSITIVE: [string, string][] = [
    ["GITLAB_TOKEN=abcd1234efgh5678ijkl curl x", "abcd1234efgh5678ijkl"],
    ["PGPASS" + "WORD=hunter2xx psql", "hunter2xx"],
    ["AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCY", "wJalrXUtnFEMI/K7MDENG/bPxRfiCY"],
    ['export MY_API_KEY="x9y8z7w6"', "x9y8z7w6"],
    ["ACCESS_KEY=abcdefgh12", "abcdefgh12"],
    ["PRIVATE_KEY=zyxwvut987", "zyxwvut987"],
    ["CREDENTIALS=qwerty12345", "qwerty12345"],
    ["DB_PASSWORD_PROD=hunter2xx99", "hunter2xx99"],
    ["git clone https://oauth2:abcdEFGH12345678@gitlab.example/x.git", "abcdEFGH12345678"],
    ["Authorization: Bearer abcdefghijklmnop1234", "abcdefghijklmnop1234"],
    ["Authorization: Basic dXNlcjpwYXNzd29yZA==", "dXNlcjpwYXNzd29yZA=="],
    ['curl -H "PRIVATE-TOKEN: glpat-abc" x', "glpat-abc"],
    // r1 N4: the JSON form of a header.
    ['{"Authorization": "Basic dXNlcjpwYXNzd29yZA=="}', "dXNlcjpwYXNzd29yZA=="],
  ];
  it.each(S_POSITIVE)("RL-watch AC-1 redactSecrets positive %s", (text, secret) => {
    const r = redactSecrets(text);
    expect(r.text).not.toContain(secret);
    expect(r.text).toContain("[REDACTED]");
    expect(r.count).toBeGreaterThan(0);
  });

  const C_POSITIVE: [string, string, boolean][] = [
    ["curl -u admin:S3cretPass1 https://x", "S3cretPass1", true],
    ["tool --password=S3cret", "S3cret", false],
    ["glab --token abcd1234 api", "abcd1234", true],
    ["mysql -pS3cretPass1 -h db", "S3cretPass1", true],
  ];
  it.each(C_POSITIVE)("RL-watch AC-1 redactCommand positive %s", (text, secret, plainUnchanged) => {
    const r = redactCommand(text);
    expect(r.text).not.toContain(secret);
    expect(r.count).toBeGreaterThan(0);
    // r3 N14: only the rows the older assignment form does not redact come back unchanged.
    if (plainUnchanged) expect(redactSecrets(text)).toStrictEqual({ text, count: 0 });
  });

  it.each([
    "cheap check: tests passed: 1412",
    "Author: ghost",
    "git log --author=ghost",
    "primary_key: user_id",
    "sort by key: severity",
    "keyboard: layout",
    "bypass=true",
    "PWD=/home/x",
    "A basic understanding of the hub",
    "api_token=short",
    // r1 N4: prose after a header name is kept.
    "Authorization: the reader rule applies",
    "authorization: required for every admin route",
  ])("RL-watch AC-1 redactSecrets negative %s", (text) => {
    expect(redactSecrets(text)).toStrictEqual({ text, count: 0 });
  });
});
