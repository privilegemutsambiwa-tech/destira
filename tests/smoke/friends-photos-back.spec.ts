// Two things a member does without thinking: put a photo up, and press Back.
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { agree } from "./agree";

const stamp = Date.now();
const PHOTO = { name: "trail.jpg", mimeType: "image/jpeg", buffer: readFileSync("client/public/photos/group-sunday-trail.jpg") };

test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

async function join(page: Page, name: string) {
  const su = await page.request.post("/api/auth/signup", { data: { email: `smoke-pb-${name.toLowerCase()}-${stamp}@local.test`, password: "Smoke-test-123!", name } });
  expect(su.ok(), await su.text()).toBe(true);
  await agree(page.request);
  const p = await page.request.post("/api/profiles", {
    data: { displayName: name, dateOfBirth: "1995-04-11", location: "Harare", gender: "woman", seekingGenders: ["men"], onboardingCompleted: true, isPublic: true, lookingFor: "friends" },
  });
  expect(p.ok(), await p.text()).toBe(true);
}
const leave = (page: Page) => page.request.delete("/api/account", { data: { confirmation: "DELETE" } });

async function pick(page: Page, photo = PHOTO) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("button-photo-library").tap();
  await (await chooser).setFiles(photo);
}

test("a cover and a post photo go up with taps alone", async ({ page }) => {
  await join(page, "Chipo");
  try {
    await page.goto("/friends/u/me");
    await page.getByTestId("button-edit-cover").tap();
    await pick(page);
    await expect(page.getByTestId("friend-cover")).toBeVisible();

    await page.goto("/friends");
    await page.getByTestId("button-new-post").tap();
    await page.getByTestId("button-add-photos").tap();
    // Some phones hand a photo over without saying what it is.
    await pick(page, { ...PHOTO, mimeType: "application/octet-stream" });
    await expect(page.getByAltText("Photo 1")).toBeVisible();
    const sent = page.waitForResponse((r) => r.url().endsWith("/api/friends/posts") && r.request().method() === "POST");
    await page.getByTestId("button-publish").tap();
    expect((await sent).status()).toBe(201);
  } finally {
    await leave(page);
  }
});

test("Back never goes in circles", async ({ page }) => {
  await join(page, "Rudo");
  const at = (path: string) => expect(page).toHaveURL(new RegExp(`${path}(\\?.*)?$`));
  try {
    await page.goto("/friends");
    await page.getByTestId("link-my-friends-page").tap();
    await at("/friends/u/me");
    await page.getByTestId("button-friends-settings").tap();
    await at("/settings");
    await page.getByTestId("row-manage-photos").click();
    await at("/photos");

    // Each Back is one page nearer the start.
    await page.getByTestId("button-back").tap();
    await at("/settings");
    await page.getByTestId("button-settings-back").tap();
    await at("/friends/u/me");
    await page.getByTestId("button-back").tap();
    await at("/friends");

    // Tapping the tab you're on adds nothing to go back through.
    await page.getByTestId("tab-people").tap();
    await at("/friends/people");
    await page.getByTestId("tab-people").tap();
    await page.goBack();
    await at("/friends");

    // Opened from a link, there is nothing behind it: Back goes to Friends.
    await page.goto("/settings");
    await page.reload();
    await page.getByTestId("button-settings-back").tap();
    await at("/friends/u/me");
  } finally {
    await leave(page);
  }
});
