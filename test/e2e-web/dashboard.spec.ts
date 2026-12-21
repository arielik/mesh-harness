// RL-64 AC-16 to AC-18 (REQ-NYV-17 to REQ-NYV-19): with a dashboard URL (the hub on :7798), every view after
// sign-in except the goal page is one link to the mesh dashboard; the sign-in page and the goal page stay.
import { expect, test, type Page } from "@playwright/test";

const HUB = "http://127.0.0.1:7798";
const D = "https://dash.example";

async function signIn(page: Page, path = "/") {
  await page.goto(`${HUB}${path}`);
  await page.getByLabel("Token token").fill("alice-e2e-token");
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("RL-64 AC-16 the views link to the dashboard; the goal page stays with one more link", async ({ page, request }) => {
  const login = await request.post(`${HUB}/auth/team/login`, { data: { token: "bob-e2e-token", hostname: "e2e" } });
  const auth = { authorization: `Bearer ${(await login.json()).token}` };
  const goal = await (await request.post(`${HUB}/v1/goals`, { headers: auth, data: { title: "Dash goal", primaryRepo: "r" } })).json();
  expect((await (await request.get(`${HUB}/v1/live`, { headers: auth })).json()).dashboardUrl).toBe(D);

  const calls: string[] = [];
  page.on("request", (r) => calls.push(new URL(r.url()).pathname));
  await signIn(page, "/#/goals");
  await expect(page.getByText("Goals is in the mesh dashboard:")).toBeVisible();
  await expect(page.getByRole("link", { name: `${D}/?view=goals` })).toHaveAttribute("href", `${D}/?view=goals`);
  const nav = page.locator("nav.nav a");
  await expect(nav).toHaveCount(4);
  expect(await nav.evaluateAll((as) => as.map((a) => a.getAttribute("href")))).toEqual([`${D}/?view=attention`, `${D}/?view=goals`, `${D}/?view=agents`, `${D}/?view=settings&section=roster`]);
  for (const [hash, text] of [["#/", "Needs you"], ["#/mine", "Agents"], ["#/roster", "Roster"]] as const) {
    await page.goto(`${HUB}/${hash}`);
    await expect(page.getByText(`${text} is in the mesh dashboard:`)).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(calls.filter((p) => p.startsWith("/v1/") && p !== "/v1/live" && p !== "/v1/stream")).toEqual([]);

  await page.goto(`${HUB}/#/goal/${goal.id}`);
  await expect(page.getByText("Also in the mesh dashboard:")).toBeVisible();
  await expect(page.getByRole("link", { name: `${D}/?view=goals&goal=${goal.id}` })).toHaveAttribute("href", `${D}/?view=goals&goal=${goal.id}`);
  await expect(page.getByText("Dash goal").first()).toBeVisible();
  expect(calls).toContain(`/v1/goals/${goal.id}`);
});

test("RL-64 AC-17 the sign-in page shows its providers with a dashboard URL", async ({ page, request }) => {
  await page.goto(`${HUB}/`);
  await expect(page.getByRole("heading", { name: "mesh" })).toBeVisible();
  await expect(page.getByLabel("Token token")).toBeVisible();
  const providers = await (await request.get(`${HUB}/auth/providers`)).json();
  expect(providers.providers.map((p: { id: string }) => p.id)).toEqual(["team"]);
});

test("RL-64 AC-18 without a dashboard URL the Live page heads its list Needs you", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Token token").fill("alice-e2e-token");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /^Needs you \(\d+\)$/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Active goals" })).toBeVisible();
  await page.getByRole("link", { name: "Goals" }).click();
  await expect(page.locator(".column").first()).toBeVisible();
});
