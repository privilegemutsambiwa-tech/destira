// The Friends side, start to finish on a phone: turn it on, answer the
// question, wave at someone who agreed, get waved back at, and chat. Then
// post, react and reply.
import { agree } from "./agree";
import { test, expect, type APIRequestContext, type Browser } from "@playwright/test";

const PASSWORD = "Smoke-test-123!";
const stamp = Date.now();

const phone = (browser: Browser, baseURL?: string) =>
  browser.newContext({ baseURL, viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

async function join(api: APIRequestContext, name: string, lookingFor: string) {
  const su = await api.post("/api/auth/signup", { data: { email: `smoke-fs-${name.toLowerCase()}-${stamp}@local.test`, password: PASSWORD, name } });
  expect(su.ok(), await su.text()).toBe(true);
  await agree(api);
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
    await page.getByTestId("input-wave").fill("call me on 0771234567");
    await page.getByTestId("button-send-wave").click();
    await expect(page.getByTestId("text-wave-error")).toBeVisible();
    await page.getByTestId("quick-reply").first().click();
    const words = await page.getByTestId("input-wave").inputValue();
    await page.getByTestId("button-send-wave").click();
    await expect(page.getByTestId(`button-wave-${her}`)).toBeDisabled();

    // She reads the words on People, answers, and the chat opens with both.
    const other = await hers.newPage();
    await other.goto("/friends/people");
    await expect(other.getByTestId(`waved-${me}`)).toContainText(words);
    await other.getByTestId(`waved-${me}`).getByTestId(`button-wave-${me}`).click();
    await other.getByTestId("input-wave").fill("Ha, let's talk then");
    await other.getByTestId("button-send-wave").click();
    await other.getByTestId("button-open-new-chat").click();
    await expect(other).toHaveURL(/\/chat\/\d+/);
    await expect(other.getByText(words).last()).toBeVisible();
    await expect(other.getByText("Ha, let's talk then").last()).toBeVisible();
    await page.reload();
    await page.getByTestId("button-friend-chat").click();
    await expect(page).toHaveURL(other.url());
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

    // Her reply shows under the post; he answers there, and the post opens from it.
    await page.reload();
    const top = page.getByTestId(`top-reply-${id}`);
    await expect(top).toContainText("Amapiano all the way");
    await page.getByTestId(`post-replies-${id}`).click();
    await page.getByTestId("input-reply").fill("You're wrong but okay");
    await page.getByTestId("button-send-reply").click();
    await expect(top).toContainText("You're wrong but okay");
    await page.getByTestId(`post-reacted-${id}`).click();
    await expect(page.getByTestId("sheet-reactors")).toContainText("Chipo");
    await page.keyboard.press("Escape");
    await page.getByTestId(`all-replies-${id}`).click();
    await page.locator('[data-testid^="button-answer-"]').click();
    await expect(page.getByTestId("replying-to")).toContainText("Chipo");
    await page.getByTestId("input-reply").fill("Name one song");
    await page.getByTestId("button-send-reply").click();
    await expect(page.locator('[data-testid^="friend-reply-"]').last()).toContainText("Chipo, Name one song");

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

test("a Friends page of your own", async ({ browser, baseURL }) => {
  const mine = await phone(browser, baseURL);
  const hers = await phone(browser, baseURL);
  try {
    const me = await join(mine.request, "Rumbi", "friends");
    const her = await join(hers.request, "Tsitsi", "friends");
    const page = await mine.newPage();
    await page.goto("/friends/u/me");
    await page.getByTestId("button-edit-friend-page").click();
    await page.getByTestId("input-friend-line").fill("Always early, never quiet");
    await page.getByTestId("button-save-friend-page").click();
    await page.getByTestId("button-add-prompt").click();
    await page.getByTestId("pick-prompt-ask").click();
    await page.getByTestId("input-prompt").fill("The time I got lost in Nyanga");
    await page.getByTestId("button-save-prompt").click();
    await expect(page.getByTestId("prompt-ask")).toContainText("lost in Nyanga");
    await page.getByTestId("button-edit-up-for").click();
    await page.getByTestId("up-for-braai").click();
    await page.getByTestId("button-save-up-for").click();
    await expect(page.getByTestId("friend-up-for")).toContainText("A braai");
    await page.getByTestId("button-preview-page").click();
    await expect(page.getByTestId("button-edit-friend-page")).toHaveCount(0);
    await expect(page.getByText("Always early, never quiet")).toBeVisible();

    // Found by what they're up for, and answered from the page itself.
    const other = await hers.newPage();
    await other.goto("/friends/people");
    await other.getByTestId("button-people-filters").click();
    await other.getByTestId("filter-up-for-braai").click();
    await other.getByTestId("button-show-people").click();
    await other.getByTestId(`person-${me}`).getByRole("link").click();
    await other.getByTestId("prompt-ask").click();
    await expect(other.getByTestId("wave-about")).toContainText("lost in Nyanga");
    await other.getByTestId("input-wave").fill("How lost are we talking?");
    await other.getByTestId("button-send-wave").click();
    await page.goto("/friends/people");
    await expect(page.getByTestId(`waved-${her}`)).toContainText("Ask me about: The time I got lost in Nyanga");
    await page.getByTestId(`button-pass-${her}`).click();
    await expect(page.getByTestId(`waved-${her}`)).toHaveCount(0);
  } finally {
    for (const c of [mine, hers]) { await c.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {}); await c.close(); }
  }
});

test("a voice post, heard before it goes up, then a second thought", async ({ browser, baseURL }) => {
  const mine = await phone(browser, baseURL);
  const hers = await phone(browser, baseURL);
  try {
    await join(mine.request, "Farai", "both");
    await join(hers.request, "Tsitsi", "friends");
    const page = await mine.newPage();
    await page.goto("/friends");
    await page.getByTestId("button-post-voice").click();
    await expect(page.getByTestId("voice-recording")).toBeVisible();
    await page.waitForTimeout(1500);
    await page.getByTestId("button-stop-voice").click();
    await expect(page.getByTestId("voice-draft")).toBeVisible();
    await page.getByTestId("input-post").fill(`My cousin's wedding ${stamp}`);
    await page.getByTestId("button-publish").click();
    const card = page.locator('[data-testid^="friend-post-"]').filter({ hasText: `wedding ${stamp}` });
    await expect(card).toContainText("First post");
    const id = (await card.getAttribute("data-testid"))!.replace("friend-post-", "");

    const other = await hers.newPage();
    await other.goto("/friends");
    const audio = other.waitForResponse((r) => r.url().endsWith(`/posts/${id}/voice`));
    await other.getByTestId(`friend-post-${id}`).getByTestId("button-play-voice").click();
    expect((await audio).status()).toBe(200);
    await expect(other.getByTestId(`friend-post-${id}`).getByRole("button", { name: "Pause" })).toBeVisible();

    await page.getByTestId(`post-more-${id}`).click();
    await page.getByTestId("button-edit-post").click();
    await page.getByTestId("input-edit-post").fill(`My cousin's lobola ${stamp}`);
    await page.getByTestId("button-save-post").click();
    await expect(page.getByTestId(`friend-post-${id}`)).toContainText("Edited");
    await expect(page.getByTestId(`friend-post-${id}`)).toContainText("lobola");
  } finally {
    for (const c of [mine, hers]) { await c.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {}); await c.close(); }
  }
});

test("free at the same time, a plan together, and a plan from a post", async ({ browser, baseURL }) => {
  const mine = await phone(browser, baseURL);
  const his = await phone(browser, baseURL);
  try {
    const me = await join(mine.request, "Chipo", "friends");
    const him = await join(his.request, "Tawanda", "friends");
    await mine.request.post(`/api/friends/wave/${him}`, { data: { body: "Hey" } });
    await his.request.post(`/api/friends/wave/${me}`, { data: { body: "Hey" } });
    // Two days ahead, whatever the time of day.
    const day = new Date(Date.now() + 50 * 3600_000).toISOString().slice(0, 10);
    expect((await his.request.put("/api/friends/free", { data: { slots: [`${day}:pm`], audience: "friends" } })).ok()).toBe(true);

    const page = await mine.newPage();
    await page.goto("/friends/plans");
    await page.getByTestId("button-free").click();
    await page.getByTestId(`slot-${day}:pm`).click();
    await page.getByTestId("free-up-coffee").click();
    await page.getByTestId("button-save-free").click();
    await expect(page.getByTestId(`free-match-${day}:pm`)).toContainText("Tawanda is free");

    // What, and the rest is already filled in: when they're both free, and who.
    await page.getByTestId(`free-plan-${day}:pm`).click();
    await page.getByTestId("idea-Coffee").click();
    await page.getByTestId("button-plan-next").click();
    await expect(page.getByTestId(`ask-${him}`)).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("button-plan-next").click();
    await page.getByTestId("input-plan-place").fill("My place");
    await page.getByTestId("place-typed").click();
    await page.getByTestId("button-share-plan").click();
    await expect(page).toHaveURL(/\/friends\/plan\/\d+$/);
    const id = page.url().split("/").pop();
    await expect(page.getByTestId(`going-${him}`)).toContainText("no answer yet");

    const other = await his.newPage();
    await other.goto("/friends/plans");
    await expect(other.getByTestId(`plan-plan-${id}`)).toContainText("You're asked along");
    await other.getByTestId(`join-plan-${id}`).click();
    await expect(other.getByTestId(`state-plan-${id}`)).toHaveText("Going");
    await other.getByTestId(`plan-plan-${id}`).getByRole("link").click();
    await expect(other.getByTestId("button-plan-chat")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("button-plan-chat")).toBeVisible();

    // A friend's post becomes a plan, and he joins from the post.
    const post = await (await mine.request.post("/api/friends/posts", { multipart: { body: "Who's watching the match?" } })).json();
    await page.goto(`/friends/post/${post.id}`);
    await page.getByTestId(`post-more-${post.id}`).click();
    await page.getByTestId("button-post-plan").click();
    await page.getByTestId(`plan-day-${day}`).click();
    await page.getByTestId("plan-time-15:00").click();
    await page.getByTestId("button-plan-next").click();
    await page.getByTestId("button-plan-next").click();
    await page.getByTestId("button-share-plan").click();
    await expect(page).toHaveURL(/\/friends\/plan\/\d+$/);
    await other.goto(`/friends/post/${post.id}`);
    await other.getByTestId(`post-plan-${post.id}`).getByRole("button").click();
    await expect(other.getByTestId(`post-plan-${post.id}`)).toContainText("Going");

    // Calling it off takes it off the post too.
    await page.getByTestId("button-call-off").click();
    await page.getByTestId("button-confirm-off").click();
    await expect(page).toHaveURL(/\/friends\/plans$/);
    await other.reload();
    await expect(other.getByTestId(`post-plan-${post.id}`)).toHaveCount(0);
  } finally {
    for (const c of [mine, his]) { await c.request.delete("/api/account", { data: { confirmation: "DELETE" } }).catch(() => {}); await c.close(); }
  }
});
