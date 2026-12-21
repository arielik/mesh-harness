// RL-64 REQ-NYV-15: `mesh needs-you snooze <id|key> [--until <when>]` and `mesh needs-you unsnooze <id|key>`
// (also under `mesh attention`). They call the hub with this machine's login, as `mesh step close` does.

import { localMinute, personalId } from "../core/aide-views.ts";
import { attentionKey, SNOOZE_MAX_MS, type Attention, type AttentionSnoozeResult } from "../protocol/index.ts";
import { parseArgs, type CliEnv } from "./context.ts";
import { SPECS } from "./daemon-read.ts";
import { HubCallError, HubClient } from "./hub-client.ts";

const OLDER_HUB = "the hub is older than this command (no attention-snooze); upgrade the hub";
const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/** `<n>m`, `<n>h` or `<n>d` from `now`, or an ISO 8601 date-time; undefined when bad or not in (now, now + 30 days]. */
export function snoozeUntil(when: string, now: number): number | undefined {
  const rel = /^(\d{1,6})([mhd])$/.exec(when);
  const at = rel ? now + Number(rel[1]) * (UNITS[rel[2] as string] as number) : /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(when) ? Date.parse(when) : NaN;
  return Number.isFinite(at) && at > now && at <= now + SNOOZE_MAX_MS ? at : undefined;
}

/** The keys of the person's items (snoozed ones included) that `id` names: the id the list shows, `#<question>`, or 8+ characters of a session id. */
export function keysFor(items: readonly Attention[], id: string): string[] {
  const hit = (i: Attention) =>
    personalId(i as unknown as Record<string, unknown>) === id || (i.question !== undefined && `#${i.question}` === id) || (id.length >= 8 && i.sid !== undefined && i.sid.startsWith(id));
  return [...new Set(items.filter(hit).map((i) => i.key ?? attentionKey(i)))];
}

export async function needsYouSnooze(c: CliEnv, argv: readonly string[]): Promise<number> {
  const [verb, ...rest] = argv;
  const a = parseArgs(rest, ["until"]);
  const usage = () => {
    c.io.err((SPECS.find((s) => s.name === "attention")?.usage ?? "") as string);
    return 2;
  };
  const id = a.positional[0];
  if (id === undefined || a.positional.length > 1 || [...a.flags.keys()].some((f) => f !== "until") || (verb === "unsnooze" && a.has("until"))) return usage();
  const now = (c.now ?? Date.now)();
  let until: number | undefined;
  if (verb === "snooze") {
    const when = a.flags.get("until") ?? "1d";
    until = typeof when === "string" ? snoozeUntil(when, now) : undefined;
    if (until === undefined) return usage();
  }
  const hub = HubClient.from(c.paths);
  try {
    let key = id;
    if (!id.includes(":")) {
      const list = (await hub.get<{ attention?: Attention[] }>("/v1/attention?snoozed=include")).attention ?? [];
      const keys = keysFor(list, id);
      if (keys.length === 0) {
        c.io.err(`no Needs-you item ${id}`);
        return 1;
      }
      if (keys.length > 1) {
        c.io.err([`${id} names ${keys.length} items; use a key:`, ...keys.map((k) => `  ${k}`)].join("\n"));
        return 2;
      }
      key = keys[0] as string;
    }
    if (verb === "snooze") {
      const r = await hub.post<AttentionSnoozeResult>("/v1/attention/snooze", { key, until });
      c.io.out(`${id} snoozed until ${localMinute(r.snoozedUntil ?? (until as number))}; mesh needs-you unsnooze ${id} undoes it`);
    } else {
      await hub.post<AttentionSnoozeResult>("/v1/attention/unsnooze", { key });
      c.io.out(`${id} is back in Needs you`);
    }
    return 0;
  } catch (e) {
    if (!(e instanceof HubCallError)) throw e;
    c.io.err(e.status === 404 && e.code === undefined ? OLDER_HUB : e.message);
    return 1;
  }
}
