// The Friends side, start to finish on a phone: turn it on, answer the
// question, wave at someone who agreed, get waved back at, and chat. Then
// post, react and reply.
import { test, expect, type APIRequestContext, type Browser } from "@playwright/test";

const PASSWORD = "Smoke-test-123!";
const stamp = Date.now();

const phone = (browser: Browser, baseURL?: string) =>
  browser.newContext({ baseURL, viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

async function join(api: APIRequestContext, name: string, lookingFor: string) {
  const su = await api.post("/api/auth/signup", { data: { email: `smoke-fs-${name.toLowerCase()}-${stamp}@local.test`, password: PASSWORD, name } });
  expect(su.ok(), await su.text()).toBe(true);
  const p = await api.post("/api/profiles", {
    data: { displayName: name, dateOfBirth: "1995-04-11", location: "Harare", gender: "woman", seekingGenders: ["men"], onboardingCompleted: true, isPublic: true, lookingFor },
  });
  expect(p.ok(), await p.text()).toBe(true);
  return (await p.json()).userId as string;
}

test("from the question of the day to a chat", async ({ browser, baseURL }) => {
  const mine = await phone(browser, baseURL);
  const hers = await phone(browser, baseURL);
  try {
    const me = await join(mine.request, "Tariro", "love");
    const her = await join(hers.request, "Nyasha", "friends");
    const q = await (await hers.request.get("/api/friends/question")).json();
    expect((await hers.request.post("/api/friends/question", { data: { day: q.day, choice: 0 } })).ok()).toBe(true);

    const page = await mine.newPage();
    await page.goto("/discover");
    await page.getByTestId("tab-friends-side").click();
    await expect(page.getByTestId("friends-off")).toBeVisible();
    await page.getByTestId("button-friends-on").click();

    await expect(page.getByTestId("friends-question")).toBeVisible();
    await expect(page.getByTestId("question-count-0")).toHaveCount(0);
    await page.getByTestId("question-choice-0").click();
    await expect(page.getByTestId("question-count-0")).toBeVisible();
    await page.getByTestId(`same-${her}`).click();
    await expect(page.getByTestId("friend-same-answers")).toBeVisible();
    await page.getByTestId(`button-wave-${her}`).click();
    await expect(page.getByTestId(`button-wave-${her}`)).toBeDisabled();

    const back = await (await hers.request.post(`/api/friends/wave/${me}`)).json();
    expect(back.status).toBe("friends");
    await page.reload();
    await page.getByTestId("button-friend-chat").click();
    await expect(page).toHaveURL(new RegExp(`/chat/${back.matchId}`));
  } finally {
    for (const c of [mine, hers]) { await c.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {}); await c.close(); }
  }
});

test("post, react, reply, report", async ({ browser, baseURL }) => {
  const mine = await phone(browser, baseURL);
  const hers = await phone(browser, baseURL);
  try {
    await join(mine.request, "Tatenda", "both");
    await join(hers.request, "Chipo", "friends");
    const page = await mine.newPage();
    await page.goto("/friends");
    await page.getByTestId("button-new-post").click();
    await page.getByTestId("input-post").fill("call me on 0771234567");
    await page.getByTestId("button-publish").click();
    await expect(page.getByTestId("text-post-error")).toBeVisible();
    const words = `Best road trip song? ${stamp}`;
    await page.getByTestId("input-post").fill(words);
    await page.getByTestId("button-add-poll").click();
    await page.getByTestId("input-poll-0").fill("Old school Oliver Mtukudzi");
    await page.getByTestId("input-poll-1").fill("Amapiano, no debate");
    await page.getByTestId("button-publish").click();
    const card = page.locator('[data-testid^="friend-post-"]').filter({ hasText: words });
    await expect(card).toBeVisible();
    const id = (await card.getAttribute("data-testid"))!.replace("friend-post-", "");

    const other = await hers.newPage();
    await other.goto(`/friends/post/${id}`);
    await other.getByTestId(`poll-${id}-1`).click();
    await expect(other.getByText("1 vote", { exact: true })).toBeVisible();
    await other.getByTestId(`react-same-${id}`).click();
    await expect(other.getByTestId(`react-same-${id}`)).toHaveAttribute("aria-pressed", "true");
    await other.getByTestId("input-reply").fill("Amapiano all the way");
    await other.getByTestId("button-send-reply").click();
    await expect(other.locator('[data-testid^="friend-reply-"]')).toHaveCount(1);

    await page.getByTestId(`post-replies-${id}`).click();
    await expect(page.getByText("Amapiano all the way")).toBeVisible();

    await other.getByTestId(`post-more-${id}`).click();
    await other.getByTestId("button-report").click();
    await other.getByTestId("report-spam").click();
    await expect(other).toHaveURL(/\/friends$/);
    await expect(other.getByText(words)).toHaveCount(0);
  } finally {
    for (const c of [mine, hers]) { await c.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {}); await c.close(); }
  }
});

test("Friends and Love are separate sides", async ({ browser, baseURL }) => {
  const mine = await phone(browser, baseURL);
  const hers = await phone(browser, baseURL);
  try {
    const me = await join(mine.request, "Tino", "both");
    const her = await join(hers.request, "Ruva", "both");
    await mine.request.post(`/api/friends/wave/${her}`);
    const { matchId } = await (await hers.request.post(`/api/friends/wave/${me}`)).json();
    const page = await mine.newPage();
    const side = (s: string) => expect(page.locator("html")).toHaveAttribute("data-side", s);
    const tab = (name: string) => page.locator("nav.vf-tabbar").getByText(name, { exact: true });

    await page.goto("/discover");
    await side("love");
    await expect(tab("Likes")).toBeVisible();
    await expect(tab("People")).toHaveCount(0);

    await page.getByTestId("tab-friends-side").click();
    await expect(page).toHaveURL(/\/friends$/);
    await side("friends");
    await expect(tab("Likes")).toHaveCount(0);

    // Every tab, and the way back, stays on Friends.
    await tab("Lounge").click();
    await expect(page).toHaveURL(/\/lounge$/);
    await side("friends");
    await tab("Home").click();
    await expect(page.getByTestId("friends-question")).toBeVisible();
    await tab("People").click();
    await expect(page.getByTestId("page-friends-people")).toBeVisible();
    await tab("Plans").click();
    await expect(page.getByTestId("page-friends-plans")).toBeVisible();
    await page.goto("/settings");
    await side("friends");
    await page.goto("/");
    await expect(page).toHaveURL(/\/friends$/);

    // Friends' chats are here, and only here.
    await tab("Chats").click();
    await page.getByTestId("page-friends-chats").getByText("Ruva").click();
    await expect(page).toHaveURL(new RegExp(`/chat/${matchId}`));
    await side("friends");
    await page.goto("/friends");

    await page.getByTestId("tab-love").click();
    await expect(page).toHaveURL(/\/discover$/);
    await side("love");
    await tab("Lounge").click();
    await side("love");
    await tab("Chats").click();
    await expect(page.getByTestId("input-search-chats").or(page.getByRole("heading", { name: "Chats" })).first()).toBeVisible();
    await expect(page.locator(`[data-testid="label-friend-${matchId}"]`)).toHaveCount(0);
    await expect(page.locator("main").getByText("Ruva")).toHaveCount(0);
  } finally {
    for (const c of [mine, hers]) { await c.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {}); await c.close(); }
  }
});
