// RL-44 LC-3 test kit for the question set (REQ-PK-9): load `test/aide-questions.json`, seed a
// World with `seedAide`, and read the views on the aide's machine. Used by AC-27
// (test/aide-questions.test.ts) and the opt-in AC-26 (test/aide-questions.e2e.test.ts). Written from
// docs/specs/RL-44.md only, blind to the implementation.
//
// The seam this kit assumes (the spec names `seedAide(world)` in `test/fixtures/aide-seed.ts`; the
// rest is the test's choice, and the implementation may rename it here):
// - `seedAide(world)` runs on the World of `Ak.start(...)` (test/helpers/aide-kit.ts): a started
//   World hub with ann's machine `box`, whose daemon has the aide paths. The aide is ann's.
// - `AIDE_SEED_USERS` (optional export, default none): the users the hub needs besides ann. The kit
//   gives them to `Ak.start({ users })`.
// - `seedAide` returns the ids it made, as an object whose string values (at any depth) are ids. A
//   view that takes an `id` is read once with no id and once with each of these ids.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { Ak, load, type AkOptions } from "./aide-kit.ts";
import { readView } from "./status-kit.ts";
import type { Json } from "./world.ts";

export const QUESTIONS_FILE = join(import.meta.dirname, "..", "aide-questions.json");

export interface Question {
  id: string;
  text: string;
  kind: "read" | "refuse";
  views: string[];
  facts: string[];
}

export interface QuestionSet {
  schema: string;
  questions: Question[];
}

/** `test/aide-questions.json`; a missing file fails the test that needs it. */
export function loadQuestions(): QuestionSet {
  expect(existsSync(QUESTIONS_FILE), "test/aide-questions.json exists").toBe(true);
  return JSON.parse(readFileSync(QUESTIONS_FILE, "utf8")) as QuestionSet;
}

/** Every string value of `v`, at any depth. */
export function stringsOf(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(stringsOf);
  if (v && typeof v === "object") return Object.values(v).flatMap(stringsOf);
  return [];
}

export interface Seeded {
  k: Ak;
  ids: string[];
}

/** An Ak World seeded by `seedAide`; a missing fixture fails the test. */
export async function seeded(o: AkOptions = {}): Promise<Seeded> {
  const m = await load("test/fixtures/aide-seed.ts");
  expect(m.seedAide, "test/fixtures/aide-seed.ts exports seedAide").toBeTypeOf("function");
  const users = (m.AIDE_SEED_USERS as string[] | undefined) ?? [];
  const k = await Ak.start({ ...o, users: [...(o.users ?? []), ...users] });
  const out = await m.seedAide(k.w);
  await k.w.flush();
  return { k, ids: [...new Set(stringsOf(out))] };
}

/**
 * The texts of view `view` on ann's machine (`GET /local/read/<view>`): with no argument, and with
 * each id when the view takes an `id`. Only reads that answer 200 count.
 */
export async function viewTexts(s: Seeded, view: string, takesId: boolean): Promise<string[]> {
  const texts: string[] = [];
  const add = async (q: Record<string, string>) => {
    const r = await readView(s.k.p, view, q);
    if (r.status === 200 && typeof (r.json as Json)?.text === "string") texts.push((r.json as Json).text as string);
  };
  await add({});
  if (takesId) for (const id of s.ids) await add({ id });
  return texts;
}
