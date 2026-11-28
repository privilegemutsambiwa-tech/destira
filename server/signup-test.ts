// Shorter sign-up test (Part H3, shared/signup-test.ts): which version a new
// member saw, how many people opened each version, and the emailed sign-in
// links the short version offers instead of a password.
// SIGNUP_TEST=off stops the test: everyone gets today's sign-up again.
import type { Express } from "express";
import rateLimit from "express-rate-limit";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "./db";
import { emailSignInTokens, experimentArms } from "@shared/schema";
import { EMAIL_LINK_TTL_MS, SIGNUP_EXPERIMENT, asSignupArm, type SignupArm } from "@shared/signup-test";
import { generateOpaqueToken, hashOpaqueToken } from "./admin/crypto";

export async function ensureSignupTestTables(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS signup_arm_views (
      day date NOT NULL,
      arm text NOT NULL,
      views integer NOT NULL DEFAULT 0,
      PRIMARY KEY (day, arm)
    )`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS email_sign_in_tokens (
      id serial PRIMARY KEY,
      email text NOT NULL,
      token_hash text NOT NULL UNIQUE,
      signup_arm text,
      expires_at timestamp NOT NULL,
      used_at timestamp,
      created_at timestamp NOT NULL DEFAULT now()
    )`);
}

export const signupTestOn = () => (process.env.SIGNUP_TEST ?? "on").toLowerCase() !== "off";

/** Which version this new account came through. Once per member. */
export async function recordSignupArm(userId: string, arm: unknown): Promise<void> {
  const a = asSignupArm(arm);
  if (!a || !signupTestOn()) return;
  await db.insert(experimentArms).values({ userId, experiment: SIGNUP_EXPERIMENT, arm: a }).onConflictDoNothing();
}

/** Someone opened sign-up and was shown this version (once per visit). */
export async function countSignupView(arm: SignupArm): Promise<void> {
  await db.execute(sql`
    insert into signup_arm_views (day, arm, views) values (current_date, ${arm}, 1)
    on conflict (day, arm) do update set views = signup_arm_views.views + 1`);
}

/** A one-time sign-in link for this email. Returns the raw token (only ever
 *  sent to the inbox). */
export async function createEmailLink(email: string, arm: unknown): Promise<string> {
  const { raw, hash } = generateOpaqueToken();
  await db.insert(emailSignInTokens).values({
    email,
    tokenHash: hash,
    signupArm: asSignupArm(arm),
    expiresAt: new Date(Date.now() + EMAIL_LINK_TTL_MS),
  });
  return raw;
}

/** Uses up a link: the email it was for, or null if it's unknown, used or
 *  expired. Claimed in one step, so it can't sign in twice. */
export async function useEmailLink(raw: string): Promise<{ email: string; signupArm: string | null } | null> {
  if (!raw) return null;
  const [row] = await db
    .update(emailSignInTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(emailSignInTokens.tokenHash, hashOpaqueToken(raw)), isNull(emailSignInTokens.usedAt), gt(emailSignInTokens.expiresAt, new Date())))
    .returning({ email: emailSignInTokens.email, signupArm: emailSignInTokens.signupArm });
  return row ?? null;
}

export function registerSignupTestRoutes(app: Express) {
  // Signed out: is the test on, so sign-up knows whether to pick a version.
  app.get("/api/public/signup-test", (_req, res) => {
    res.json({ on: signupTestOn() });
  });

  // Same allowance as landing visits (server/growth-routes.ts).
  const viewLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false });
  app.post("/api/public/signup-view", viewLimiter, async (req, res) => {
    const arm = asSignupArm(req.body?.arm);
    if (!arm || !signupTestOn()) return res.sendStatus(204);
    try {
      await countSignupView(arm);
    } catch (e) {
      console.error("[signup-test] view:", e);
    }
    res.sendStatus(204);
  });
}
