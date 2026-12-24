// First session test (Part H4): a new member in the "people first" arm sees
// real people who fit right after Essentials, likes one, and goes on to the
// twin questions; the "twin first" arm goes straight to the questions.
// Arms are a coin toss, so this signs up new members until it has one of each.
import { test, expect, request, type APIRequestContext, type BrowserContext } from "@playwright/test";
import { agree } from "./agree";

const PASSWORD = "Smoke-test-123!";
const stamp = Date.now();
const made: APIRequestContext[] = [];

async function member(baseURL: string, name: string, profile: Record<string, unknown>, ctx?: BrowserContext) {
  const api = ctx ? ctx.request : await request.newContext({ baseURL });
  if (!ctx) made.push(api);
  const email = `smoke-fs-${name.toLowerCase()}-${stamp}-${made.length}@local.test`;
  const su = await api.post("/api/auth/signup", { data: { email, password: PASSWORD, name } });
  expect(su.ok(), await su.text()).toBe(true);
  await agree(api);
  const p = await api.post("/api/profiles", { data: { displayName: name, dateOfBirth: "1996-04-12", location: "Harare", ...profile } });
  expect(p.ok(), await p.text()).toBe(true);
  return api;
}

test.afterAll(async () => {
  for (const api of made) {
    await api.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {});
    await api.dispose();
  }
});

test("people first: 3 people after Essentials, a like, then the twin", async ({ browser, baseURL }) => {
  // Someone a new man looking for women would be shown.
  await member(baseURL!, "Rudo", { gender: "woman", seekingGenders: ["men"], onboardingCompleted: true, isPublic: true });

  let arms = { people: false, twin: false };
  for (let i = 0; i < 12 && !(arms.people && arms.twin); i++) {
    const ctx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
    const api = await member(baseURL!, `Tari${i}`, { gender: "man", seekingGenders: ["women"] }, ctx);
    const fs = await (await api.get("/api/first-session")).json();
    if (fs.arm === "twin_first" && !arms.twin) {
      arms.twin = true;
      expect(fs.next).toBe("/onboarding");
      const page = await ctx.newPage();
      await page.goto("/");
      await page.waitForURL(/\/onboarding/);
    } else if (fs.arm === "people_first" && !arms.people) {
      arms.people = true;
      expect(fs.next).toBe("/first-people");
      const page = await ctx.newPage();
      // Home sends them to the people, not the questions.
      await page.goto("/");
      await page.waitForURL(/\/first-people/);
      const deck = await (await api.get("/api/profiles/discover?limit=6")).json();
      expect(deck.profiles.length, "Rudo should be someone this member is shown").toBeGreaterThan(0);
      {
        await expect(page.getByTestId("page-first-people")).toBeVisible();
        const first = deck.profiles[0];
        await expect(page.getByTestId(`first-person-${first.userId}`)).toBeVisible();
        expect(await page.locator('[data-testid^="first-person-"]').count()).toBeLessThanOrEqual(3);
        await page.getByTestId(`button-first-like-${first.userId}`).click();
        await expect(page.getByTestId("first-people-liked")).toBeVisible();
        const likes = await (await api.get("/api/likes/outgoing")).json();
        expect(JSON.stringify(likes)).toContain(first.userId);
        await page.getByTestId("button-first-people-continue").click();
      }
      // With nobody to show, the page moves on by itself.
      await page.waitForURL(/\/onboarding/);
      // And it doesn't come back.
      expect((await (await api.get("/api/first-session")).json()).next).toBe("/onboarding");
    }
    await api.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {});
    await ctx.close();
  }
  expect(arms).toEqual({ people: true, twin: true });
});
