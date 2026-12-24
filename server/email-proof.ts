// Which members have shown that their email address is really theirs, by
// opening a link we sent there or signing in with Google.
//
// Signing up with a password doesn't prove that: anyone can type anyone's
// address. Without this, a stranger could make an account on your email with
// a password they know, wait for you to join with Google, and still have the
// way in. So the first time an inbox is proven, a password chosen before that
// stops working and every earlier sign-in ends.
import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import { adminUsers, memberEmailProofs, passwordResetTokens } from "@shared/schema";
import { authStorage } from "./replit_integrations/auth/storage";
import { endMemberSessions } from "./member-sessions";
import { sendViaResend, resendConfigured } from "./email/resend";
import { publicAppUrl } from "./public-url";
import type { User } from "@shared/models/auth";

export async function ensureEmailProofTable(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS member_email_proofs (
    user_id varchar PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    email text NOT NULL,
    proven_at timestamp NOT NULL DEFAULT now()
  )`);
}

export async function emailIsProven(user: Pick<User, "id" | "email">): Promise<boolean> {
  const [row] = await db.select().from(memberEmailProofs).where(eq(memberEmailProofs.userId, user.id));
  return !!row && row.email === user.email;
}

export async function markEmailProven(userId: string, email: string): Promise<void> {
  await db.insert(memberEmailProofs).values({ userId, email })
    .onConflictDoUpdate({ target: memberEmailProofs.userId, set: { email, provenAt: new Date() } });
}

/** Reset links already sent stop working. */
export async function dropResetLinks(userId: string): Promise<void> {
  await db.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, userId));
}

/**
 * The person signing in has just proven this inbox is theirs. If nobody had
 * before, take the account back from whoever set its password. Returns the
 * member as they now stand.
 */
export async function claimByInbox(user: User): Promise<User> {
  if (!user.email || (await emailIsProven(user))) return user;
  // The console's accounts are made from an invite sent to that inbox, and
  // their password is what signs them in there.
  const [admin] = await db.select({ id: adminUsers.id }).from(adminUsers).where(eq(adminUsers.userId, user.id));
  let out = user;
  if (user.passwordHash && !admin) {
    await dropResetLinks(user.id);
    out = await authStorage.updateUser(user.id, { passwordHash: null });
    await endMemberSessions(user.id);
    if (resendConfigured()) {
      sendViaResend({
        to: user.email,
        subject: "Your Destira password was switched off",
        text: `You've just signed in to Destira through your email or Google, which shows this address is yours.\n\nTo keep the account safe we switched off the password that was set before that. Keep signing in the way you just did, or choose a new password here:\n\n${publicAppUrl()}/forgot-password`,
      }).catch((e) => console.error("[email-proof] send failed:", e));
    }
  }
  await markEmailProven(user.id, user.email);
  return out;
}
