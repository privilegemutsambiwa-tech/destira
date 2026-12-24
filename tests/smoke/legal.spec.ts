// The agreement asked once per account, and the advert question on the home
// page: nothing of Meta's loads until the visitor says yes.
import { expect, test } from "@playwright/test";

test("someone who won't agree can still delete their account", async ({ page }) => {
  const su = await page.request.post("/api/auth/signup", { data: { email: `smoke-legal-${Date.now()}@local.test`, password: "Smoke-test-123!", name: "Tino" } });
  expect(su.ok(), await su.text()).toBe(true);
  await page.goto("/discover");
  await expect(page.getByTestId("screen-legal-consent")).toBeVisible();
  // One box isn't enough, for the server either.
  expect((await page.request.post("/api/legal/consent", { data: { version: "2026-12-24", terms: true, sensitive: false } })).status()).toBe(400);
  await page.getByTestId("button-consent-delete").click();
  await expect(page.getByTestId("button-consent-delete-confirm")).toBeDisabled();
  await page.getByTestId("input-consent-delete").fill("DELETE");
  await page.getByTestId("button-consent-delete-confirm").click();
  await expect.poll(async () => (await page.request.get("/api/auth/user")).status()).toBe(401);
});

test("Meta's pixel waits for a yes, and a no is remembered", async ({ browser, baseURL }) => {
  for (const answer of ["no", "yes"] as const) {
    const ctx = await browser.newContext({ baseURL });
    const page = await ctx.newPage();
    let asked = 0;
    await ctx.route("https://connect.facebook.net/**", (r) => { asked++; return r.fulfill({ contentType: "text/javascript", body: "" }); });
    // The pixel is off in local dev: serve that one file as production has it.
    await page.route("**/src/lib/pixel.ts*", async (r) => {
      const res = await r.fetch();
      await r.fulfill({ response: res, body: (await res.text()).replace(/import\.meta\.env\.DEV/g, "false") });
    });
    await page.goto("/");
    await expect(page.getByTestId("ads-choice")).toBeVisible();
    expect(asked).toBe(0);
    await page.getByTestId(`button-ads-${answer}`).click();
    await expect(page.getByTestId("ads-choice")).toBeHidden();
    if (answer === "yes") await expect.poll(() => asked).toBe(1);
    await page.reload();
    await expect(page.getByTestId("button-hero-email")).toBeVisible();
    await expect(page.getByTestId("ads-choice")).toBeHidden();
    if (answer === "no") expect(asked).toBe(0);
    await ctx.close();
  }
});
