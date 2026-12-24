// Language (Part N): a visitor picks isiNdebele on the welcome page, signs
// up in it, goes through Essentials in it, and the account keeps it, so a
// fresh sign-in on another device comes back in Ndebele.
import { agree, agreeOnScreen } from "./agree";
import { test, expect } from "@playwright/test";

const PASSWORD = "Smoke-test-123!";

test("pick a language on the welcome page; it carries through sign-up and onto the account", async ({ browser, baseURL }) => {
  const email = `smoke-lang-${Date.now()}@local.test`;
  const ctx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  // Today's sign-up (the shorter one has its own test, signup-test.spec.ts).
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("vf_signup_arm", "classic");
    } catch {
      /* fine */
    }
  });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await expect(page.getByTestId("select-language-landing")).toBeVisible();
    await page.getByTestId("select-language-landing").selectOption("nd");
    await expect(page.locator("#hero-heading")).toContainText("Thola uthando.");
    await expect(page.getByTestId("button-hero-email")).toHaveText("Joyina nge-email");
    expect(await page.evaluate(() => document.documentElement.lang)).toBe("nd");

    // Sign-up, in Ndebele.
    await page.getByTestId("button-hero-email").click();
    await expect(page.getByTestId("text-signup-title")).toHaveText("Vula i-akhawunti yakho");
    await page.getByTestId("input-signup-email").fill(email);
    await page.getByTestId("button-signup-next").click();
    await expect(page.getByTestId("text-signup-title")).toHaveText("Khetha iphasiwedi");
    await page.getByTestId("input-signup-password").fill(PASSWORD);
    await expect(page.getByTestId("text-password-strength")).toHaveText("Iqinile");
    await page.getByTestId("button-signup-create").click();
    await expect(page.getByTestId("text-signup-title")).toHaveText("Okuqakathekileyo");

    // Signed in now: the choice made before the account went onto it.
    await expect.poll(async () => (await (await page.request.get("/api/me/language")).json()).lang).toBe("nd");

    await page.getByTestId("input-signup-name").fill("Sipho");
    await page.getByTestId("input-signup-dob").fill("1995-03-02");
    await page.getByTestId("select-signup-city").selectOption("Bulawayo");
    await page.getByTestId("button-signup-next").click();

    // Essentials, in Ndebele, options included.
    await page.waitForURL(/\/essentials/);
    await expect(page.getByRole("heading", { name: "Ungakaqalisi" })).toBeVisible();
    await agreeOnScreen(page);
    await expect(page.getByRole("heading", { name: "Ubulili bakho" })).toBeVisible();
    await expect(page.getByTestId("essentials-gender-man")).toContainText("Owesilisa");

    // Switching here changes the page and the account.
    await page.getByTestId("select-language").selectOption("sn");
    await expect(page.getByRole("heading", { name: "Jenda rako" })).toBeVisible();
    await expect.poll(async () => (await (await page.request.get("/api/me/language")).json()).lang).toBe("sn");

    // Another device, never chose: it gets the account's language on sign-in.
    const other = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
    const p2 = await other.newPage();
    const login = await p2.request.post("/api/auth/login", { data: { email, password: PASSWORD } });
    expect(login.ok(), await login.text()).toBe(true);
    await p2.goto("/essentials");
    await expect(p2.getByRole("heading", { name: "Jenda rako" })).toBeVisible();
    await other.close();
  } finally {
    await page.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {});
    await ctx.close();
  }
});

test("unknown languages are refused, and signed-out visitors can't save one", async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL });
  try {
    expect((await api.put("/api/me/language", { data: { lang: "sn" } })).status()).toBe(401);
    const su = await api.post("/api/auth/signup", { data: { email: `smoke-lang-api-${Date.now()}@local.test`, password: PASSWORD } });
    expect(su.ok(), await su.text()).toBe(true);
    await agree(api);
    expect((await (await api.get("/api/me/language")).json()).lang).toBeNull();
    expect((await api.put("/api/me/language", { data: { lang: "fr" } })).status()).toBe(400);
    expect((await api.put("/api/me/language", { data: { lang: "nd" } })).ok()).toBe(true);
    expect((await (await api.get("/api/me/language")).json()).lang).toBe("nd");
  } finally {
    await api.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {});
    await api.dispose();
  }
});
