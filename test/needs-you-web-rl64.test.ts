// RL-64 AC-16 to AC-18 (REQ-NYV-17 to REQ-NYV-19), the parts that need no browser: the hub's `dashboard_url`
// config, `dashboardUrl` in `GET /v1/live`, the sign-in routes, and the web UI's route-to-dashboard map.
// test/e2e-web/dashboard.spec.ts drives the pages themselves (pnpm test:web). Written from docs/specs/RL-64.md, Part D.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildHubConfig } from "../src/hub/config.ts";
import { dashboardNav, dashboardView } from "../web/src/dashboard.ts";
import { World } from "./helpers/world.ts";

const D = "https://dash.example";
const opts = (env: Record<string, string | undefined> = {}) => ({ baseDir: "/srv", env });
const worlds: World[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.stop();
});
async function hub(yaml: Record<string, unknown>): Promise<World> {
  const w = new World();
  worlds.push(w);
  await w.start(["ann"], { hubYaml: yaml });
  return w;
}

describe("RL-64 Part D the hub web UI links to the dashboard", () => {
  it("RL-64 AC-17 dashboard_url: http or https, the variable overrides, a trailing / goes, another value fails naming the key", () => {
    expect(buildHubConfig({}, opts()).dashboardUrl).toBeUndefined();
    expect(buildHubConfig({ dashboard_url: `${D}/` }, opts()).dashboardUrl).toBe(D);
    expect(buildHubConfig({ dashboard_url: "http://dash.local:3000/mesh" }, opts()).dashboardUrl).toBe("http://dash.local:3000/mesh");
    expect(buildHubConfig({ dashboard_url: D }, opts({ MESH_HUB_DASHBOARD_URL: "https://other.example/" })).dashboardUrl).toBe("https://other.example");
    expect(buildHubConfig({}, opts({ MESH_HUB_DASHBOARD_URL: D })).dashboardUrl).toBe(D);
    for (const bad of ["ftp://x", "dash.example", "", "javascript:alert(1)"]) expect(() => buildHubConfig({ dashboard_url: bad }, opts()), bad).toThrow(/dashboard_url/);
    expect(() => buildHubConfig({}, opts({ MESH_HUB_DASHBOARD_URL: "ftp://x" }))).toThrow(/dashboard_url/);
  });

  it("RL-64 AC-16 GET /v1/live carries dashboardUrl, absent when unset", async () => {
    const w = await hub({ dashboard_url: `${D}/` });
    const ann = await w.login("ann");
    expect((await w.call(ann.token, "GET", "/v1/live")).json.dashboardUrl).toBe(D);
    const plain = await hub({});
    const ann2 = await plain.login("ann");
    expect((await plain.call(ann2.token, "GET", "/v1/live")).json).not.toHaveProperty("dashboardUrl");
  });

  it("RL-64 AC-17 the sign-in routes answer as without a dashboard URL", async () => {
    const answers = [];
    for (const yaml of [{}, { dashboard_url: D }]) {
      const w = await hub(yaml);
      answers.push([await w.call(undefined as never, "GET", "/auth/providers"), await w.call(undefined as never, "GET", "/auth/team/start?client=web")]);
    }
    expect(answers[1]).toStrictEqual(answers[0]);
  });

  it("RL-64 AC-16 the map of a web route to its dashboard link; the goal page stays", () => {
    expect(dashboardView("#/", D)).toStrictEqual({ kind: "link", text: "Needs you", href: `${D}/?view=attention` });
    expect(dashboardView("", D)).toStrictEqual({ kind: "link", text: "Needs you", href: `${D}/?view=attention` });
    expect(dashboardView("#/goals", D)).toStrictEqual({ kind: "link", text: "Goals", href: `${D}/?view=goals` });
    expect(dashboardView("#/mine", D)).toStrictEqual({ kind: "link", text: "Agents", href: `${D}/?view=agents` });
    expect(dashboardView("#/roster", D)).toStrictEqual({ kind: "link", text: "Roster", href: `${D}/?view=settings&section=roster` });
    expect(dashboardView("#/goal/G7", D)).toStrictEqual({ kind: "goal", href: `${D}/?view=goals&goal=G7` });
    expect(dashboardView("#/goal/a%20b%26c", D)).toStrictEqual({ kind: "goal", href: `${D}/?view=goals&goal=a%20b%26c` });
    for (const route of ["#/", "#/goals", "#/goal/G7"]) expect(dashboardView(route, undefined), route).toBeUndefined();
    expect(dashboardNav(D)).toStrictEqual([`${D}/?view=attention`, `${D}/?view=goals`, `${D}/?view=agents`, `${D}/?view=settings&section=roster`]);
  });

  it("RL-64 AC-18 the Live page heads its list Needs you", () => {
    const main = readFileSync(join(import.meta.dirname, "../web/src/main.tsx"), "utf8");
    expect(main).toContain("Needs you ({data.attention.length})");
    expect(main).not.toContain("Needs attention");
  });
});
