// Shorter sign-up test (Part H3): the short version makes the account after
// email and password (or an emailed link) and asks name, birthday and city
// first thing in Essentials, with the same 18+ check; today's version is
// unchanged. Someone who joined without giving a birthday (as Google
// sign-ups used to) is asked once, then carries on.
import { agreeOnScreen } from "./agree";
import { test, expect, type Browser, type Page } from "@playwright/test";

const PASSWORD = "Smoke-test-123!";
const stamp = Date.now();
const adult = "1996-04-12";
const child = new Date(Date.now() - 16 * 365.25 * 864e5).toISOString().slice(0, 10);

async function visitor(browser: Browser, baseURL: string | undefined, arm: "short" | "classic") {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  await ctx.addInitScript((a) => {
    try {
      localStorage.setItem("vf_signup_arm", a);
    } catch {
      /* fine */
    }
  }, arm);
  return ctx;
}

async function startSignup(page: Page, email: string) {
  await page.goto("/signup");
  await page.getByTestId("input-signup-email").fill(email);
  await page.getByTestId("button-signup-next").click();
  await expect(page.getByTestId("text-signup-title")).toHaveText("Choose a password");
}

async function aboutYou(page: Page, name: string) {
  await agreeOnScreen(page);
  await expect(page.getByTestId("essentials-you")).toBeVisible();
  // Under 18: refused, and nothing gets past.
  await page.getByTestId("input-you-name").fill(name);
  await page.getByTestId("input-you-dob").fill(child);
  await page.getByTestId("select-you-city").selectOption("Harare");
  await page.getByTestId("button-you-continue").click();
  await expect(page.getByTestId("essentials-you-error")).toContainText("18");
  await page.getByTestId("input-you-dob").fill(adult);
  await page.getByTestId("button-you-continue").click();
}

const cleanup = async (page: Page) => page.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {});

test("short: account after the password, then name, birthday and city first in Essentials", async ({ browser, baseURL }) => {
  const ctx = await visitor(browser, baseURL, "short");
  const page = await ctx.newPage();
  try {
    await startSignup(page, `smoke-st-short-${stamp}@local.test`);
    // Two screens, not three.
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    await expect(page.getByTestId("button-signup-email-link")).toBeVisible();
    await page.getByTestId("input-signup-password").fill(PASSWORD);
    await page.getByTestId("button-signup-create").click();
    await page.waitForURL(/\/essentials/);
    await aboutYou(page, "Chipo");
    // Then today's Essentials.
    await expect(page.getByTestId("essentials-gender-woman")).toBeVisible();
    const me = await (await page.request.get("/api/profiles/me")).json();
    expect(me.displayName).toBe("Chipo");
    expect(me.dateOfBirth).toBe(adult);
    expect(me.location).toBe("Harare");
    // Nowhere else to go until Essentials is done.
    await page.goto("/discover");
    await page.waitForURL(/\/essentials/);
  } finally {
    await cleanup(page);
    await ctx.close();
  }
});

test("short: an emailed link instead of a password makes the account", async ({ browser, baseURL }) => {
  const ctx = await visitor(browser, baseURL, "short");
  const page = await ctx.newPage();
  try {
    await startSignup(page, `smoke-st-link-${stamp}@local.test`);
    await page.getByTestId("button-signup-email-link").click();
    await expect(page.getByTestId("signup-link-sent")).toBeVisible();
    await expect(page.getByTestId("text-signup-title")).toHaveText("Check your email");
    // No email service locally: the server hands the link back to open.
    const link = await page.getByTestId("link-dev-email-link").getAttribute("href");
    expect(link).toMatch(/^\/auth\/email\?token=/);
    await page.goto(link!);
    await page.waitForURL(/\/essentials/);
    await aboutYou(page, "Farai");
    await expect(page.getByTestId("essentials-gender-man")).toBeVisible();
    // A link works once.
    await page.goto(link!);
    await expect(page.getByTestId("button-email-link-again")).toBeVisible();
  } finally {
    await cleanup(page);
    await ctx.close();
  }
});

test("classic: today's sign-up, unchanged", async ({ browser, baseURL }) => {
  const ctx = await visitor(browser, baseURL, "classic");
  const page = await ctx.newPage();
  try {
    await startSignup(page, `smoke-st-classic-${stamp}@local.test`);
    await expect(page.getByTestId("button-signup-email-link")).toHaveCount(0);
    await page.getByTestId("input-signup-password").fill(PASSWORD);
    await page.getByTestId("button-signup-create").click();
    await expect(page.getByTestId("text-signup-title")).toHaveText("The basics");
    await page.getByTestId("input-signup-name").fill("Tendai");
    await page.getByTestId("input-signup-dob").fill(adult);
    await page.getByTestId("select-signup-city").selectOption("Bulawayo");
    await page.getByTestId("button-signup-next").click();
    await page.waitForURL(/\/essentials/);
    await agreeOnScreen(page);
    // Already given: Essentials starts at gender, as before.
    await expect(page.getByTestId("essentials-gender-man")).toBeVisible();
    await expect(page.getByTestId("essentials-you")).toHaveCount(0);
  } finally {
    await cleanup(page);
    await ctx.close();
  }
});

test("someone set up without a birthday is asked once, then carries on; log in by link works", async ({ browser, baseURL }) => {
  const email = `smoke-st-nodob-${stamp}@local.test`;
  const ctx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  try {
    // As a Google sign-up used to end up: Essentials done, no name or birthday.
    expect((await page.request.post("/api/auth/signup", { data: { email, password: PASSWORD } })).ok()).toBe(true);
    const p = await page.request.post("/api/profiles", { data: { gender: "woman", seekingGenders: ["men"], location: "Harare" } });
    expect(p.ok(), await p.text()).toBe(true);
    await page.goto("/discover");
    await page.waitForURL(/\/essentials/);
    await aboutYou(page, "Nyasha");
    // Straight back to the app, not through Essentials again.
    await page.waitForURL((u) => !u.pathname.startsWith("/essentials"));
    expect((await (await page.request.get("/api/profiles/me")).json()).dateOfBirth).toBe(adult);

    // Log in with an emailed link from another device.
    const other = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
    const p2 = await other.newPage();
    await p2.goto("/login");
    await p2.getByTestId("input-login-email").fill(email);
    await p2.getByTestId("button-login-email-link").click();
    await expect(p2.getByTestId("text-login-link-sent")).toBeVisible();
    await p2.goto((await p2.getByTestId("link-dev-email-link").getAttribute("href"))!);
    await p2.waitForURL((u) => !u.pathname.startsWith("/auth") && !u.pathname.startsWith("/login"));
    expect((await (await p2.request.get("/api/auth/user")).json()).email).toBe(email);
    await other.close();
  } finally {
    await cleanup(page);
    await ctx.close();
  }
});
