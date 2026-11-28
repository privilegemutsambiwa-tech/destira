// The first session test (Part H4, server/first-session.ts): a new member is
// put in one arm once and keeps it; "people first" goes to /first-people
// until they like someone or move on; members already set up are never in
// the test; FIRST_SESSION_TEST=off stops new assignments. The Funnel splits
// sign-ups by arm.
import { afterEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "../../server/db";
import { experimentArms, matches } from "@shared/schema";
import { firstSession, finishFirstPeople } from "../../server/first-session";
import { funnelReport } from "../../server/admin/funnel";
import { addMember } from "./fixtures";
import { FIRST_SESSION_EXPERIMENT, firstSessionNext, pickArm } from "@shared/first-session";

const heads = () => 0.1; // people_first
const tails = () => 0.9; // twin_first
const arms = (userId: string) =>
  db.select().from(experimentArms).where(and(eq(experimentArms.userId, userId), eq(experimentArms.experiment, FIRST_SESSION_EXPERIMENT)));

afterEach(() => {
  delete process.env.FIRST_SESSION_TEST;
});

describe("where a member goes after Essentials", () => {
  it("follows the arm", () => {
    const base = { onboardingCompleted: false, hasLiked: false, doneAt: null };
    expect(firstSessionNext({ ...base, arm: "people_first" })).toBe("/first-people");
    expect(firstSessionNext({ ...base, arm: "twin_first" })).toBe("/onboarding");
    expect(firstSessionNext({ ...base, arm: null })).toBe("/onboarding");
    expect(firstSessionNext({ ...base, arm: "people_first", hasLiked: true })).toBe("/onboarding");
    expect(firstSessionNext({ ...base, arm: "people_first", doneAt: new Date() })).toBe("/onboarding");
    expect(firstSessionNext({ ...base, arm: "people_first", onboardingCompleted: true })).toBe("/discover");
    expect(pickArm(heads)).toBe("people_first");
    expect(pickArm(tails)).toBe("twin_first");
  });
});

describe("the test", () => {
  it("puts a new member in an arm once, and they keep it", async () => {
    await addMember("fs-new");
    expect(await firstSession("fs-new", heads)).toEqual({ arm: "people_first", next: "/first-people" });
    // Asked again with the other coin: same arm, one row.
    expect((await firstSession("fs-new", tails)).arm).toBe("people_first");
    expect(await arms("fs-new")).toHaveLength(1);
  });

  it("moves people first on to the twin after a like, or when they choose to", async () => {
    await addMember("fs-like");
    await addMember("fs-other");
    expect((await firstSession("fs-like", heads)).next).toBe("/first-people");
    await db.insert(matches).values({ user1Id: "fs-like", user2Id: "fs-other", status: "pending" });
    expect((await firstSession("fs-like")).next).toBe("/onboarding");

    await addMember("fs-skip");
    expect((await firstSession("fs-skip", heads)).next).toBe("/first-people");
    expect((await finishFirstPeople("fs-skip")).next).toBe("/onboarding");
    expect((await arms("fs-skip"))[0].doneAt).not.toBeNull();
  });

  it("sends twin first straight to the questions", async () => {
    await addMember("fs-twin");
    expect(await firstSession("fs-twin", tails)).toEqual({ arm: "twin_first", next: "/onboarding" });
  });

  it("never puts members already set up, or who already liked someone, in the test", async () => {
    await addMember("fs-old", { onboardingCompleted: true });
    expect(await firstSession("fs-old", heads)).toEqual({ arm: null, next: "/discover" });
    await addMember("fs-liker");
    await db.insert(matches).values({ user1Id: "fs-liker", user2Id: "fs-old", status: "pending" });
    expect(await firstSession("fs-liker", heads)).toEqual({ arm: null, next: "/onboarding" });
    expect(await arms("fs-old")).toHaveLength(0);
    expect(await arms("fs-liker")).toHaveLength(0);
  });

  it("can be switched off for new members", async () => {
    process.env.FIRST_SESSION_TEST = "off";
    await addMember("fs-off");
    expect(await firstSession("fs-off", heads)).toEqual({ arm: null, next: "/onboarding" });
    // Someone already in an arm keeps it.
    expect((await firstSession("fs-new")).arm).toBe("people_first");
  });

  it("splits the Funnel by arm", async () => {
    const { byFirstSession } = await funnelReport(30);
    const row = (k: string) => byFirstSession.find((r) => r.key === k);
    // fs-new, fs-like, fs-skip are people first; fs-twin is twin first.
    expect(row("people_first")?.signups).toBe(3);
    expect(row("people_first")?.liked).toBe(1);
    expect(row("twin_first")?.signups).toBe(1);
    expect(row("not_in_test")?.signups).toBeGreaterThanOrEqual(4);
    expect(row("people_first")?.visits).toBe(0);
  });
});
