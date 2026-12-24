// Language, second pass (Part N): the rest of the welcome page, the twin
// questions, Discover and Likes read in Shona or Ndebele, while what gets
// saved stays the same English it always was.
import { agree } from "./agree";
import {
  test,
  expect,
  request,
  type APIRequestContext,
  type Browser,
} from "@playwright/test";

const PASSWORD = "Smoke-test-123!";
const stamp = Date.now();
const made: APIRequestContext[] = [];

async function inLanguage(
  browser: Browser,
  baseURL: string | undefined,
  lang: "sn" | "nd",
) {
  const ctx = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  await ctx.addInitScript((l) => {
    try {
      localStorage.setItem("vf_lang", l);
    } catch {
      /* fine */
    }
  }, lang);
  return ctx;
}

async function member(
  api: APIRequestContext,
  name: string,
  profile: Record<string, unknown>,
  lang?: "sn" | "nd",
) {
  const email = `smoke-ls-${name.toLowerCase()}-${stamp}@local.test`;
  const su = await api.post("/api/auth/signup", {
    data: { email, password: PASSWORD, name },
  });
  expect(su.ok(), await su.text()).toBe(true);
  await agree(api);
  const p = await api.post("/api/profiles", {
    data: {
      displayName: name,
      dateOfBirth: "1995-06-01",
      location: "Harare",
      ...profile,
    },
  });
  expect(p.ok(), await p.text()).toBe(true);
  if (lang)
    expect((await api.put("/api/me/language", { data: { lang } })).ok()).toBe(
      true,
    );
}

test.afterAll(async () => {
  for (const api of made) {
    await api
      .delete("/api/account", { data: { confirmation: "DELETE" } })
      .catch(() => {});
    await api.dispose();
  }
});

test("the whole welcome page reads in chiShona, quiz included", async ({
  browser,
  baseURL,
}) => {
  const ctx = await inLanguage(browser, baseURL, "sn");
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await expect(page.locator("#find-heading")).toHaveText(
      "Zvese zvaunoda kuti uwane munhu wako.",
    );
    await expect(page.locator("#safety-heading")).toHaveText(
      "Twin yako inokushandira. Haimbotauri seiwe.",
    );
    await expect(page.locator("#faq-heading")).toHaveText("Zvakanaka kuziva.");
    await expect(page.getByTestId("section-faq")).toContainText(
      "Destira mahara here?",
    );
    await expect(page.getByTestId("landing-footer")).toContainText(
      "Yakagadzirwa muHarare.",
    );

    // The quiz: Shona to read, the same answers saved underneath.
    await page.getByTestId("section-quiz").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("twin-quiz")).toContainText(
      "Vhiki yako yaunoda?",
    );
    for (const i of [31, 17, 43])
      await page.getByTestId(`quiz-option-${i}`).first().click();
    await expect(page.getByTestId("quiz-result")).toContainText("Munhu ");
    const saved = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("destira.landingQuiz") || "{}"),
    );
    expect(saved[31]).toBe("Outdoors and moving — hikes, sport, sun");
  } finally {
    await ctx.close();
  }
});

test("twin questions in isiNdebele; the answer is saved in English", async ({
  browser,
  baseURL,
}) => {
  const ctx = await inLanguage(browser, baseURL, "nd");
  try {
    await member(
      ctx.request,
      "Sipho",
      { gender: "man", seekingGenders: ["women"] },
      "nd",
    );
    const page = await ctx.newPage();
    await page.goto("/onboarding");
    await expect(
      page.getByRole("heading", { name: "Khetha ibizo lokudlala." }),
    ).toBeVisible();
    await page
      .getByTestId("input-nickname")
      .fill(`sipho_${String(stamp).slice(-6)}`);
    await expect(page.getByTestId("button-nickname-next")).toBeEnabled();
    await page.getByTestId("button-nickname-next").click();
    await expect(
      page.getByRole("heading", {
        name: "I-twin yakho yazi kuphela lokho oyitshela khona.",
      }),
    ).toBeVisible();
    await page.getByTestId("button-answer-now").click();

    // The first question, its English nowhere on screen.
    const q = page.getByTestId("text-question");
    await expect(q).toBeVisible();
    const ob = await (await ctx.request.get("/api/onboarding")).json();
    const first = ob.questions[0];
    await expect(q).not.toHaveText(first.text);
    const option = first.options[0] as string;
    const button = page.getByTestId(`option-${option}`);
    await expect(button).not.toHaveText(option);
    await button.click();
    await expect(page.getByTestId("text-question-count")).toContainText(
      "2 kwangu-",
    );
    await expect
      .poll(async () => {
        const now = await (await ctx.request.get("/api/onboarding")).json();
        return now.questions.find((x: { id: number }) => x.id === first.id)
          ?.selectedOptions;
      })
      .toEqual([option]);
  } finally {
    await ctx.request
      .delete("/api/account", { data: { confirmation: "DELETE" } })
      .catch(() => {});
    await ctx.close();
  }
});

test("Discover and Likes in chiShona", async ({ browser, baseURL }) => {
  const rudo = await request.newContext({ baseURL });
  made.push(rudo);
  await member(rudo, "Rudo", {
    gender: "woman",
    seekingGenders: ["men"],
    onboardingCompleted: true,
    isPublic: true,
  });

  const ctx = await inLanguage(browser, baseURL, "sn");
  try {
    await member(
      ctx.request,
      "Tatenda",
      {
        gender: "man",
        seekingGenders: ["women"],
        onboardingCompleted: true,
        isPublic: true,
      },
      "sn",
    );
    const page = await ctx.newPage();
    await page.goto("/discover");
    await expect(page.getByTestId("chip-nearby")).toHaveText("Mukati me20 km");
    await expect(
      page.getByTestId("decision-dock").or(page.getByTestId("discover-empty")),
    ).toBeVisible();
    if (await page.getByTestId("decision-dock").isVisible()) {
      await expect(page.getByTestId("button-block-user")).toHaveText("Vharira");
      await expect(page.getByTestId("button-like")).toHaveAttribute(
        "aria-label",
        /^Farira /,
      );
    } else {
      await expect(page.getByTestId("discover-empty")).toContainText(
        "Ona vese",
      );
    }

    await page.goto("/matches");
    await expect(page.getByTestId("text-interest-title")).toHaveText(
      "Kufarira",
    );
    await expect(page.getByTestId("tab-waiting")).toContainText("Vakakufarira");
    await expect(
      page.getByText("Hapana ari kukumirira parizvino."),
    ).toBeVisible();
  } finally {
    await ctx.request
      .delete("/api/account", { data: { confirmation: "DELETE" } })
      .catch(() => {});
    await ctx.close();
  }
});
