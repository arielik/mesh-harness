// RL-64 REQ-NYV-17: with a dashboard URL, every view of the hub web UI after sign-in except the goal page links
// to the mesh-ai dashboard. The map of a web route to its dashboard link (mesh-ai keeps these view links working).

const MAP: readonly { route: string; text: string; path: string }[] = [
  { route: "#/", text: "Needs you", path: "/?view=attention" },
  { route: "#/goals", text: "Goals", path: "/?view=goals" },
  { route: "#/mine", text: "Agents", path: "/?view=agents" },
  { route: "#/roster", text: "Roster", path: "/?view=settings&section=roster" },
];

export type DashboardView = { kind: "link"; text: string; href: string } | { kind: "goal"; href: string };

/** What route `hash` shows with dashboard URL `base`: a link line, the goal page with its extra link, or undefined (no URL: the views). */
export function dashboardView(hash: string, base: string | undefined): DashboardView | undefined {
  if (base === undefined) return undefined;
  const goal = /^#\/goal\/([^/]+)$/.exec(hash);
  if (goal) return { kind: "goal", href: `${base}/?view=goals&goal=${encodeURIComponent(decodeURIComponent(goal[1] as string))}` };
  const m = MAP.find((x) => x.route === (hash || "#/")) ?? (MAP[0] as (typeof MAP)[number]);
  return { kind: "link", text: m.text, href: base + m.path };
}

/** The dashboard links of the nav entries Live, Goals, Mine and Roster, in that order. */
export function dashboardNav(base: string): string[] {
  return MAP.map((m) => base + m.path);
}
