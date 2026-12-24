// Fireside on a phone: closed until it's opened, then a seat, the chat and the
// picks. The evening itself is acted out by answering for the server, since
// the real one only happens at 20:00 (its rules: tests/db/fireside.test.ts).
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import type { FiresideView, FireView } from "@shared/fireside";

const stamp = Date.now();
let ctx: BrowserContext;
let page: Page;
let me: string;

test.beforeEach(async ({ browser, baseURL }) => {
  ctx = await browser.newContext({ baseURL, viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const su = await ctx.request.post("/api/auth/signup", { data: { email: `smoke-fire-${stamp}-${test.info().title.length}@local.test`, password: "Smoke-test-123!", name: "Tariro" } });
  expect(su.ok(), await su.text()).toBe(true);
  const p = await ctx.request.post("/api/profiles", { data: { displayName: "Tariro", dateOfBirth: "1995-04-11", location: "Harare", gender: "woman", seekingGenders: ["men"], onboardingCompleted: true, isPublic: true, lookingFor: "both" } });
  me = (await p.json()).userId;
  page = await ctx.newPage();
});
test.afterEach(async () => {
  await ctx.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {});
  await ctx.close();
});

const min = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const evening = (f: Partial<FiresideView> = {}): FiresideView => ({
  night: "2026-12-24", tonight: true, startsAt: min(60), closesAt: min(45), seats: 3, mine: null, womenOnly: true, pausedUntil: null, forming: false, short: null, fire: null, ...f,
});
const who = (userId: string, name: string) => ({ userId, name, area: "Avondale", photoUrl: null, isVerified: false, came: true, here: true, left: false });

test("stays shut until the console opens it", async () => {
  const r = await ctx.request.get("/api/friends/fireside");
  test.skip(r.ok(), "It's open on this server.");
  expect(r.status()).toBe(404);
  await page.goto("/friends/fireside");
  await expect(page.getByTestId("fireside-closed")).toBeVisible();
  await page.goto("/friends");
  await expect(page.getByTestId("friends-question")).toBeVisible();
  await expect(page.getByTestId("today-fireside")).toHaveCount(0);
});

test("a seat, taken and given back", async () => {
  let v = evening();
  await page.route("**/api/friends/fireside", (r) => r.fulfill({ json: v }));
  await page.route("**/api/friends/fireside/seat", (r) => {
    const put = r.request().method() === "PUT";
    v = evening({ mine: put ? r.request().postDataJSON().mix : null, seats: put ? 4 : 3 });
    return r.fulfill({ json: v });
  });
  await page.goto("/friends/fireside");
  await expect(page.getByTestId("fireside-count")).toContainText("3 people have a seat");
  await page.getByTestId("fireside-women").click();
  await page.getByTestId("button-fireside-save").click();
  await expect(page.getByTestId("fireside-count")).toContainText("You and 3 others so far, in a women-only group");
  await page.getByTestId("button-fireside-give-up").click();
  await expect(page.getByTestId("button-fireside-save")).toBeVisible();
});

test("the chat, then the picks", async () => {
  let live = true;
  const fire: FireView = {
    id: 7, state: "live", startsAt: min(-3), endsAt: min(42), goneAt: min(1482), people: [who("a", "Rudo"), who("b", "Kuda")], typing: [], picks: [], friends: [], canCircle: false,
    lines: [
      { id: 1, at: min(-3), kind: "game", from: null, body: "Tea or coffee?", choices: ["Tea", "Coffee"], mine: null, votes: null, voted: 1 },
      { id: 2, at: min(-2), kind: "text", from: "a", body: "Evening all", choices: null, mine: null, votes: null, voted: 0 },
    ],
  };
  await page.route("**/api/friends/fireside", (r) => r.fulfill({ json: evening({ fire: { id: 7, state: live ? "live" : "picks", startsAt: fire.startsAt, endsAt: fire.endsAt, size: 3 } }) }));
  await page.route(/fireside\/7/, (r) => {
    const body = r.request().method() === "GET" ? null : r.request().postDataJSON();
    if (body?.choice != null) Object.assign(fire.lines[0], { mine: body.choice, voted: 2, votes: [{ userId: "a", choice: 1 }, { userId: me, choice: body.choice }] });
    if (body?.body) fire.lines.push({ id: 3, at: min(0), kind: "text", from: me, body: body.body, choices: null, mine: null, votes: null, voted: 0 });
    if (body?.on) { fire.picks.push(body.userId); if (body.userId === "a") fire.friends.push({ userId: "a", matchId: 9 }); }
    return r.fulfill({ json: fire });
  });
  await page.goto("/friends/fireside");
  await expect(page.getByTestId("fire-time")).toHaveText("42 minutes left");
  await expect(page.getByText("1 answered. Pick yours to see.")).toBeVisible();
  await page.getByTestId("fire-choice-1-0").click();
  await expect(page.getByTestId("fire-choice-1-0")).toHaveAttribute("aria-checked", "true");

  await page.getByTestId("input-fire").fill("call me on 0771234567");
  await page.getByTestId("button-fire-send").click();
  await expect(page.getByTestId("text-fire-error")).toBeVisible();
  await page.getByTestId("input-fire").fill("Coffee people are wrong");
  await page.getByTestId("button-fire-send").click();
  await expect(page.getByTestId("fire-line-3")).toHaveText("Coffee people are wrong");

  // Report and Block are two taps from anything somebody said.
  await page.getByTestId("fire-line-2").click();
  await expect(page.getByTestId("button-report")).toHaveText("Report this message");
  await expect(page.getByTestId("button-block")).toBeVisible();
  await page.keyboard.press("Escape");

  live = false;
  Object.assign(fire, { state: "picks", endsAt: min(-1) });
  await expect(page.getByTestId("fire-picks")).toBeVisible();
  await page.getByTestId("button-fire-pick-b").click();
  await expect(page.getByTestId("button-fire-pick-b")).toHaveText("Picked");
  await page.getByTestId("button-fire-pick-a").click();
  await expect(page.getByTestId("button-fire-chat-a")).toHaveAttribute("href", "/chat/9");
});
