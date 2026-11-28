// Shorter sign-up test (Part H3, server/signup-test.ts): the version is
// kept once per member, an emailed link works once and not after it
// expires, and the Funnel splits sign-ups and sign-up views by version.
import { afterEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "../../server/db";
import { emailSignInTokens, experimentArms } from "@shared/schema";
import { countSignupView, createEmailLink, ensureSignupTestTables, recordSignupArm, useEmailLink } from "../../server/signup-test";
import { funnelReport } from "../../server/admin/funnel";
import { SIGNUP_EXPERIMENT, needsAboutYou, needsAgeGate, pickSignupArm } from "@shared/signup-test";
import { addMember } from "./fixtures";

const arms = (userId: string) =>
  db.select().from(experimentArms).where(and(eq(experimentArms.userId, userId), eq(experimentArms.experiment, SIGNUP_EXPERIMENT)));

afterEach(() => {
  delete process.env.SIGNUP_TEST;
});

describe("who still has to give name and birthday", () => {
  it("asks anyone missing a name, a date of birth (or old age) or a city", () => {
    expect(needsAboutYou(null)).toBe(true);
    expect(needsAboutYou({ displayName: "Rudo", dateOfBirth: "1995-01-01", location: "Harare" })).toBe(false);
    expect(needsAboutYou({ displayName: "Rudo", age: 30, location: "Harare" })).toBe(false);
    expect(needsAboutYou({ displayName: "Rudo", dateOfBirth: "1995-01-01" })).toBe(true);
    // Only name and age keep someone out of the app; city doesn't.
    expect(needsAgeGate({ displayName: "Rudo", dateOfBirth: "1995-01-01" })).toBe(false);
    expect(needsAgeGate({ displayName: "Rudo" })).toBe(true);
    expect(needsAgeGate({ dateOfBirth: "1995-01-01" })).toBe(true);
    expect(pickSignupArm(() => 0.1)).toBe("short");
    expect(pickSignupArm(() => 0.9)).toBe("classic");
  });
});

describe("the test", () => {
  it("keeps the version a member signed up with, once", async () => {
    await addMember("st-short");
    await recordSignupArm("st-short", "short");
    await recordSignupArm("st-short", "classic");
    const rows = await arms("st-short");
    expect(rows).toHaveLength(1);
    expect(rows[0].arm).toBe("short");
    // Nonsense is ignored.
    await addMember("st-odd");
    await recordSignupArm("st-odd", "longer");
    expect(await arms("st-odd")).toHaveLength(0);
  });

  it("records nothing while it's switched off", async () => {
    process.env.SIGNUP_TEST = "off";
    await addMember("st-off");
    await recordSignupArm("st-off", "short");
    expect(await arms("st-off")).toHaveLength(0);
  });

  it("splits the Funnel by version, with sign-up views as visits", async () => {
    await ensureSignupTestTables();
    await addMember("st-classic");
    await recordSignupArm("st-classic", "classic");
    for (let i = 0; i < 4; i++) await countSignupView("short");
    await countSignupView("classic");
    const { bySignupTest } = await funnelReport(30);
    const row = (k: string) => bySignupTest.find((r) => r.key === k);
    expect(row("short")?.signups).toBe(1);
    expect(row("short")?.visits).toBe(4);
    expect(row("classic")?.signups).toBe(1);
    expect(row("classic")?.visits).toBe(1);
    // Members added straight to profiles count as having done the basics.
    expect(row("short")?.basics).toBe(1);
  });
});

describe("emailed sign-in links", () => {
  it("work once, for the email they were sent to", async () => {
    const raw = await createEmailLink("tari@test.local", "short");
    expect(await useEmailLink(raw)).toEqual({ email: "tari@test.local", signupArm: "short" });
    expect(await useEmailLink(raw)).toBeNull();
    expect(await useEmailLink("not-a-real-token")).toBeNull();
    expect(await useEmailLink("")).toBeNull();
  });

  it("don't work after they expire", async () => {
    const raw = await createEmailLink("late@test.local", null);
    await db.update(emailSignInTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(emailSignInTokens.email, "late@test.local"));
    expect(await useEmailLink(raw)).toBeNull();
  });

  it("never store the link itself", async () => {
    const raw = await createEmailLink("hash@test.local", null);
    const [row] = await db.select().from(emailSignInTokens).where(eq(emailSignInTokens.email, "hash@test.local"));
    expect(row.tokenHash).not.toBe(raw);
    expect(row.tokenHash).not.toContain(raw);
  });
});
