// Ending a member's sign-ins on their other phones and browsers: after a new
// password or email, or when an account is claimed by the person who owns
// its inbox. Whoever was signed in before has to sign in again.
import { sql } from "drizzle-orm";
import { db } from "./db";
import { memberSessionStore, SESSION_TABLE } from "./replit_integrations/auth/replitAuth";

/** Ends every session of this member, except `keepSid` if given. */
export async function endMemberSessions(userId: string, keepSid?: string): Promise<void> {
  if (process.env.DATABASE_URL) {
    await db.execute(sql`
      DELETE FROM ${sql.identifier(SESSION_TABLE)}
      WHERE sess::jsonb #>> '{passport,user,claims,sub}' = ${userId} AND sid <> ${keepSid ?? ""}`);
    return;
  }
  // Local development and tests: the in-memory store.
  const all = await new Promise<Record<string, any>>((resolve, reject) =>
    memberSessionStore.all!((err, found) => (err ? reject(err) : resolve((found as any) ?? {}))),
  );
  for (const [sid, sess] of Object.entries(all)) {
    if (sid === keepSid || sess?.passport?.user?.claims?.sub !== userId) continue;
    await new Promise<void>((resolve) => memberSessionStore.destroy(sid, () => resolve()));
  }
}
