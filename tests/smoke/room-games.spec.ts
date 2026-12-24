// A room's games with two phones: one opens the table, the other joins from
// the chat, both answer, one walks away, and the screens stay readable.
import { agree } from "./agree";
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { lowContrast, textAt200, unnamedControls } from "./a11y-audit";

const PASSWORD = "Smoke-test-123!";
const stamp = Date.now();

const phone = (browser: Browser, baseURL?: string) =>
  browser.newContext({ baseURL, viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true });

async function join(api: APIRequestContext, name: string) {
  const su = await api.post("/api/auth/signup", { data: { email: `smoke-rg-${name.toLowerCase()}-${stamp}@local.test`, password: PASSWORD, name } });
  expect(su.ok(), await su.text()).toBe(true);
  await agree(api);
  const p = await api.post("/api/profiles", {
    data: { displayName: name, dateOfBirth: "1995-04-11", location: "Harare", gender: "woman", seekingGenders: ["men"], onboardingCompleted: true, isPublic: true },
  });
  expect(p.ok(), await p.text()).toBe(true);
}
const moment = (page: Page, round: number, phase: "ask" | "show") => expect(page.locator(`[data-round="${round}"][data-phase="${phase}"]`)).toBeVisible();
async function readable(page: Page, where: string) {
  const found = [...(await unnamedControls(page)), ...(await lowContrast(page)), ...(await textAt200(page))];
  expect(found, `${where}\n${JSON.stringify(found, null, 1)}`).toEqual([]);
}

test("two people play a quiz", async ({ browser, baseURL }) => {
  const a = await phone(browser, baseURL);
  const b = await phone(browser, baseURL);
  try {
    await join(a.request, "Rudo");
    await join(b.request, "Farai");
    const room = await (await a.request.post("/api/groups", { data: { name: `Games ${stamp}`, description: "", type: "interest", privacyMode: "open" } })).json();
    expect(room.id, JSON.stringify(room)).toBeTruthy();
    expect((await b.request.post(`/api/groups/${room.id}/join`, { data: {} })).ok()).toBe(true);

    const one = await a.newPage();
    await one.goto(`/lounge/group/${room.id}/games`);
    await readable(one, "the games page");
    await one.getByTestId("game-quiz").click();
    await expect(one.getByTestId("lobby")).toBeVisible();

    // The table is in the chat; tapping it is all it takes to be in.
    const two = await b.newPage();
    await two.goto(`/lounge/group/${room.id}`);
    await two.locator('[data-testid^="button-open-game-"]').click();
    await expect(one.getByTestId("lobby-players").locator("li")).toHaveCount(2);
    await readable(two, "the lobby");
    await two.getByTestId("button-start").click();

    // Whoever answers first doesn't end it for the other.
    await moment(one, 0, "ask");
    await one.getByTestId("option-0").click();
    await expect(two.getByLabel("Answered")).toBeVisible();
    await moment(two, 0, "ask");
    await two.getByTestId("option-1").click();
    await moment(one, 0, "show");
    await expect(one.locator('[data-state="right"]')).toHaveCount(1);
    await expect(two.locator('[data-state="right"]')).toHaveCount(1);

    // One goes back to the chat; the other isn't left waiting for them.
    await two.getByTestId("button-back-room").click();
    await moment(one, 1, "ask");
    await one.getByTestId("option-0").click();
    await moment(one, 1, "show");
    for (let q = 2; q < 7; q++) {
      await moment(one, q, "ask");
      await one.getByTestId("option-0").click();
    }
    await expect(one.getByTestId("the-end")).toBeVisible();
    await readable(one, "the result");

    // Two starts another; only One, who opened the table, can pause or end it.
    await two.getByTestId("banner-live-game").or(two.locator('[data-testid^="button-open-game-"]')).first().click();
    await two.getByTestId("button-start").click();
    await moment(two, 0, "ask");
    await expect(two.getByTestId("button-end")).toHaveCount(0);
    await one.getByTestId("button-pause").click();
    await expect(two.getByTestId("paused")).toBeVisible();
    await readable(one, "paused");
    await one.getByTestId("button-resume").click();
    await moment(two, 0, "ask");
    // From the chat, where the card says it's live.
    await one.getByTestId("button-back-room").click();
    await one.locator('[data-testid^="button-end-game-"]').click();
    await one.getByTestId("button-confirm-end").click();
    await expect(two.getByTestId("table-closed")).toBeVisible();
    await expect(one.getByTestId("banner-live-game")).toHaveCount(0);
    await expect(one.getByTestId("game-bubble-line")).toContainText("won Quiz");
  } finally {
    for (const c of [a, b]) {
      await c.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {});
      await c.close();
    }
  }
});
