// Every new account is asked to agree to the terms once
// (client/src/pages/LegalConsent.tsx) before any other screen.
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { LEGAL_VERSION } from "../../shared/legal";

/** For members made through the API: agree without the screen. */
export async function agree(api: APIRequestContext) {
  const r = await api.post("/api/legal/consent", { data: { version: LEGAL_VERSION, terms: true, sensitive: true } });
  expect(r.ok(), await r.text()).toBe(true);
}

/** For members who sign up on the screens: tick both and carry on. */
export async function agreeOnScreen(page: Page) {
  const button = page.getByTestId("button-consent-agree");
  await expect(button).toBeDisabled();
  await page.getByTestId("checkbox-consent-terms").check();
  await expect(button).toBeDisabled();
  await page.getByTestId("checkbox-consent-sensitive").check();
  await button.click();
  await expect(page.getByTestId("screen-legal-consent")).toBeHidden();
}
