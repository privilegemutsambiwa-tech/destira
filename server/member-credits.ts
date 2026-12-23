// Destira credit (Events Phase 3). A member's balance is the sum of their
// ledger rows: + when they take a ticket refund as credit, - when they pay
// for a ticket with it. No balance column, so the number can't drift from
// what happened.
//
// Credit is money Destira already holds (it came in through Paynow), so a
// ticket paid with credit makes no payments row and counts nowhere in revenue.
import { eq, sql } from "drizzle-orm";
import { users } from "@shared/models/auth";
import { memberCredits } from "@shared/schema";
import { db } from "./db";

/** Production tables are made at startup (deploys don't run drizzle push). */
export async function ensureCreditSchema(): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS member_credits (
    id serial PRIMARY KEY,
    user_id varchar NOT NULL REFERENCES users(id),
    cents integer NOT NULL,
    reason text NOT NULL,
    ref_type text,
    ref_id integer,
    created_at timestamp NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS member_credits_user_idx ON member_credits (user_id)`);
  await db.execute(sql`ALTER TABLE event_tickets ALTER COLUMN payment_id DROP NOT NULL`);
  await db.execute(sql`ALTER TABLE event_tickets ADD COLUMN IF NOT EXISTS refund_due_at timestamp`);
}

/** Balance in cents. q: a tx or db. */
export async function creditBalance(q: any, userId: string): Promise<number> {
  const [r] = await q.select({ n: sql<string>`coalesce(sum(${memberCredits.cents}), 0)` })
    .from(memberCredits).where(eq(memberCredits.userId, userId));
  return Number(r?.n ?? 0);
}

/** Serialises credit changes for one member inside a transaction. */
export async function lockCredit(tx: any, userId: string): Promise<void> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
}

export async function addCredit(
  q: any,
  row: { userId: string; cents: number; reason: string; refType?: string; refId?: number },
): Promise<void> {
  await q.insert(memberCredits).values({
    userId: row.userId, cents: row.cents, reason: row.reason, refType: row.refType ?? null, refId: row.refId ?? null,
  });
}
