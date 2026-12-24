// Friends, easy to find: new members start on Both (already picked, first in
// the list), and members from before Friends existed are asked once on
// Discover. Nobody is put in the Friends deck without saying yes.
import { agree, agreeOnScreen } from "./agree";
import { test, expect, type APIRequestContext, type Browser } from "@playwright/test";

const PASSWORD = "Smoke-test-123!";
const stamp = Date.now();

async function phone(browser: Browser, baseURL: string | undefined) {
  return browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
}

async function oldMember(api: APIRequestContext, name: string) {
  const su = await api.post("/api/auth/signup", { data: { email: `smoke-fd-${name.toLowerCase()}-${stamp}@local.test`, password: PASSWORD, name } });
  expect(su.ok(), await su.text()).toBe(true);
  await agree(api);
  // Set up the way members were before Friends: no love/friends choice saved.
  const p = await api.post("/api/profiles", {
    data: { displayName: name, dateOfBirth: "1993-04-11", location: "Harare", gender: "woman", seekingGenders: ["men"], onboardingCompleted: true, isPublic: true },
  });
  expect(p.ok(), await p.text()).toBe(true);
  expect((await (await api.get("/api/profiles/me")).json()).lookingFor ?? null).toBeNull();
}

test("a new member starts on Both, and can still pick Love", async ({ browser, baseURL }) => {
  for (const choice of ["both", "love"] as const) {
    const ctx = await phone(browser, baseURL);
    // Today's sign-up (the shorter one is an A/B test with its own checks).
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem("vf_signup_arm", "classic");
      } catch {
        /* fine */
      }
    });
    const page = await ctx.newPage();
    try {
      await page.goto("/signup");
      await page.getByTestId("input-signup-email").fill(`smoke-fd-new-${choice}-${stamp}@local.test`);
      await page.getByTestId("button-signup-next").click();
      await page.getByTestId("input-signup-password").fill(PASSWORD);
      await page.getByTestId("button-signup-create").click();
      await page.getByTestId("input-signup-name").fill("Chipo");
      await page.getByTestId("input-signup-dob").fill("1996-02-14");
      await page.getByTestId("select-signup-city").selectOption("Harare");
      await page.getByTestId("button-signup-next").click();
      await page.waitForURL(/\/essentials/);
      await agreeOnScreen(page);
      await page.getByTestId("essentials-gender-woman").click();

      const rows = page.locator('[data-testid^="essentials-mode-"]');
      await expect(rows.first()).toHaveAttribute("data-testid", "essentials-mode-both");
      await expect(page.getByTestId("essentials-mode-both")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("essentials-mode-love")).toHaveAttribute("aria-pressed", "false");
      if (choice === "both") await page.getByTestId("button-mode-continue").click();
      else await page.getByTestId("essentials-mode-love").click();
      await expect(page.getByTestId("essentials-seeking-men")).toBeVisible();
      await expect.poll(async () => (await (await ctx.request.get("/api/profiles/me")).json()).lookingFor).toBe(choice);
    } finally {
      await ctx.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {});
      await ctx.close();
    }
  }
});

test("a member from before Friends is asked once on Discover", async ({ browser, baseURL }) => {
  const ctx = await phone(browser, baseURL);
  const page = await ctx.newPage();
  try {
    await oldMember(ctx.request, "Rumbi");
    await page.goto("/discover");
    const card = page.getByTestId("note-friends-invite");
    await expect(card).toBeVisible();
    await expect(card).toContainText("Destira is for friends too");
    // The way in is there for everyone; being on Friends still takes a yes.
    await expect(page.getByTestId("tab-friends-side")).toBeVisible();
    expect((await ctx.request.get("/api/friends/people")).status()).toBe(403);
    await page.getByTestId("button-friends-invite").click();
    await expect(page.getByText("Friends is on.").first()).toBeVisible();
    await expect.poll(async () => (await (await ctx.request.get("/api/profiles/me")).json()).lookingFor).toBe("both");
    await page.reload();
    await expect(page.getByTestId("decision-dock").or(page.getByTestId("discover-empty"))).toBeVisible();
    await expect(page.getByTestId("note-friends-invite")).toHaveCount(0);
  } finally {
    await ctx.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {});
    await ctx.close();
  }
});

test("Not now settles it for good, and changes nothing", async ({ browser, baseURL }) => {
  const ctx = await phone(browser, baseURL);
  const page = await ctx.newPage();
  try {
    await oldMember(ctx.request, "Nyari");
    await page.goto("/discover");
    const card = page.getByTestId("note-friends-invite");
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Dismiss" }).click();
    await expect(card).toHaveCount(0);
    await expect.poll(async () => (await (await ctx.request.get("/api/reminders/friends_invite")).json()).dismissed).toBe(true);
    expect((await (await ctx.request.get("/api/profiles/me")).json()).lookingFor ?? null).toBeNull();
    await page.reload();
    await expect(page.getByTestId("decision-dock").or(page.getByTestId("discover-empty"))).toBeVisible();
    await expect(page.getByTestId("note-friends-invite")).toHaveCount(0);
  } finally {
    await ctx.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {});
    await ctx.close();
  }
});
