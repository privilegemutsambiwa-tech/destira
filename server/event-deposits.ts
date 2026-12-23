// Show-up deposits (shared/event-deposits.ts for the rules).
//
// A member pays the deposit through the one-off purchase path (kind
// "event_deposit", the event id as the ref) or with Destira credit, then
// saves their seat as usual: attendEvent asks for a held deposit first.
// The money comes back as credit (never by hand, unless they ask for
// EcoCash), and a no-show's deposit is added to the host's payout.
//
//   GET  /api/events/:id/my-deposit          their deposit and credit
//   POST /api/events/:id/deposit/credit      pay the deposit with credit
//   POST /api/events/:id/my-deposit/ecocash  send a returned deposit to EcoCash instead of credit
//   GET  /api/events/:id/deposits            the host's summary
import type { Express, Request } from "express";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "./db";
import { eventAttendees, eventDeposits, events, type Event, type EventDeposit } from "@shared/schema";
import {
  DEPOSIT_FREE_CANCEL_HOURS, PURCHASE_KIND_DEPOSIT, depositPrice, type HostDepositSummary, type MyDeposit,
} from "@shared/event-deposits";
import { refundDueBy, ticketFeeCents } from "@shared/event-tickets";
import { DOOR_CLOSES_AFTER_MS, eventEnd } from "@shared/event-door";
import { addCredit, creditBalance, lockCredit } from "./member-credits";
import { registerPurchaseKind } from "./purchase-kinds";
import { notify } from "./push";

export class DepositError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Production schema, made at startup (deploys don't run drizzle push). */
export async function ensureDepositSchema(): Promise<void> {
  await db.execute(sql`ALTER TABLE events ADD COLUMN IF NOT EXISTS deposit_cents integer`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS event_deposits (
    id serial PRIMARY KEY,
    event_id integer NOT NULL REFERENCES events(id),
    user_id varchar NOT NULL REFERENCES users(id),
    payment_id integer UNIQUE,
    amount_cents integer NOT NULL,
    status text NOT NULL,
    reason text,
    created_at timestamp NOT NULL DEFAULT now(),
    settled_at timestamp,
    refund_due_at timestamp,
    refunded_at timestamp,
    refunded_by varchar,
    refund_note text
  )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS event_deposits_event_idx ON event_deposits (event_id, status)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS event_deposits_user_idx ON event_deposits (user_id)`);
}

/** When held deposits are settled: once the door has closed. */
export const depositSettleAt = (e: Pick<Event, "startsAt" | "endsAt">) => new Date(eventEnd(e).getTime() + DOOR_CLOSES_AFTER_MS);

/** The deposit this member has on hold for this event (q: a tx or db). */
export async function heldDeposit(q: any, eventId: number, userId: string): Promise<EventDeposit | null> {
  const [d] = await q.select().from(eventDeposits)
    .where(and(eq(eventDeposits.eventId, eventId), eq(eventDeposits.userId, userId), eq(eventDeposits.status, "held")));
  return d ?? null;
}

const takesDeposits = (e: Event) => e.depositCents != null && e.costModel !== "ticket";
const open = (e: Event) => e.status === "published" && e.startsAt.getTime() > Date.now();

/** Give a held deposit back as credit (inside a tx). False if it wasn't held. */
async function giveBack(tx: any, d: EventDeposit, reason: string): Promise<boolean> {
  await lockCredit(tx, d.userId);
  const [moved] = await tx.update(eventDeposits).set({ status: "returned", reason, settledAt: new Date() })
    .where(and(eq(eventDeposits.id, d.id), eq(eventDeposits.status, "held"))).returning({ id: eventDeposits.id });
  if (!moved) return false;
  await addCredit(tx, { userId: d.userId, cents: d.amountCents, reason: "deposit_back", refType: "event_deposit", refId: d.id });
  return true;
}

async function keep(tx: any, d: EventDeposit, reason: string): Promise<boolean> {
  const [moved] = await tx.update(eventDeposits).set({ status: "kept", reason, settledAt: new Date() })
    .where(and(eq(eventDeposits.id, d.id), eq(eventDeposits.status, "held"))).returning({ id: eventDeposits.id });
  return !!moved;
}

const tellBack = (d: EventDeposit, why: string) =>
  notify(d.userId, "events", {
    type: "event_deposit", title: `Your ${depositPrice(d.amountCents)} deposit is back`,
    body: `${why} It's Destira credit now, for your next deposit or ticket.`, url: `/events/${d.eventId}`, tag: `deposit-${d.id}`,
  }).catch(() => {});

registerPurchaseKind(PURCHASE_KIND_DEPOSIT, {
  repeatable: true,
  async quote(userId, eventId) {
    const [e] = await db.select().from(events).where(eq(events.id, eventId));
    if (!e || !takesDeposits(e)) return { error: 404, message: "Not found" };
    if (e.hostUserId === userId) return { error: 409, message: "It's your event." };
    const { assertCanSeeEvent } = await import("./events");
    try { await assertCanSeeEvent(e, userId); } catch { return { error: 404, message: "Not found" }; }
    if (!open(e)) return { error: 409, message: "This event isn't taking deposits now." };
    if (await heldDeposit(db, e.id, userId)) return { error: 409, message: "Your deposit is already in." };
    return { cents: e.depositCents!, label: `Show-up deposit: ${e.title}`, returnTo: `/events/${e.id}` };
  },
  async onPaid(tx, pay) {
    if (pay.purchaseRef == null) return;
    const [e] = await tx.select().from(events).where(eq(events.id, pay.purchaseRef));
    if (!e) return;
    const [d] = await tx.insert(eventDeposits).values({
      eventId: e.id, userId: pay.userId, paymentId: pay.id, amountCents: pay.amount, status: "held", createdAt: new Date(),
    }).onConflictDoNothing().returning();
    if (!d) return;
    // Off by the time the money came, or a second one: straight back as credit.
    const twice = (await tx.select({ id: eventDeposits.id }).from(eventDeposits)
      .where(and(eq(eventDeposits.eventId, e.id), eq(eventDeposits.userId, pay.userId), eq(eventDeposits.status, "held")))).length > 1;
    if (!open(e) || twice) {
      const why = twice ? "You had paid it already." : "The event was off by the time the payment came through.";
      if (await giveBack(tx, d, why)) setTimeout(() => tellBack(d, why), 0);
    }
  },
  async returnTo(eventId) {
    return `/events/${eventId}`;
  },
});

/** Pay the deposit with Destira credit. */
export async function payDepositWithCredit(eventId: number, userId: string): Promise<void> {
  const [seen] = await db.select().from(events).where(eq(events.id, eventId));
  if (!seen || !takesDeposits(seen)) throw new DepositError(404, "Not found");
  const { assertCanSeeEvent } = await import("./events");
  try { await assertCanSeeEvent(seen, userId); } catch { throw new DepositError(404, "Not found"); }
  if (seen.hostUserId === userId) throw new DepositError(409, "It's your event.");
  await db.transaction(async (tx) => {
    const [e] = await tx.select().from(events).where(eq(events.id, eventId)).for("update");
    if (!e || !open(e)) throw new DepositError(409, "This event isn't taking deposits now.");
    await lockCredit(tx, userId);
    if (await heldDeposit(tx, e.id, userId)) throw new DepositError(409, "Your deposit is already in.");
    const cents = e.depositCents!;
    if ((await creditBalance(tx, userId)) < cents) throw new DepositError(402, "Your credit doesn't cover the deposit.");
    const [d] = await tx.insert(eventDeposits).values({ eventId: e.id, userId, paymentId: null, amountCents: cents, status: "held", createdAt: new Date() })
      .returning({ id: eventDeposits.id });
    await addCredit(tx, { userId, cents: -cents, reason: "deposit", refType: "event_deposit", refId: d.id });
  });
}

/** Checked in at the door: the deposit comes back now. */
export async function returnOnCheckIn(eventId: number, userId: string): Promise<void> {
  const d = await heldDeposit(db, eventId, userId);
  if (!d) return;
  const why = "You were checked in.";
  if (await db.transaction((tx) => giveBack(tx, d, why))) tellBack(d, why);
}

/**
 * They gave up their seat (or left the waitlist). In time, or never seated:
 * back as credit. A seat given up later than DEPOSIT_FREE_CANCEL_HOURS
 * before the start counts as not coming.
 */
export async function settleOnCancel(e: Event, userId: string, wasGoing: boolean, now = new Date()): Promise<void> {
  const d = await heldDeposit(db, e.id, userId);
  if (!d) return;
  const late = wasGoing && e.startsAt.getTime() - now.getTime() < DEPOSIT_FREE_CANCEL_HOURS * 3600e3;
  if (!late) {
    const why = wasGoing ? "You gave up your seat in time." : "You left the waitlist.";
    if (await db.transaction((tx) => giveBack(tx, d, why))) tellBack(d, why);
    return;
  }
  if (await db.transaction((tx) => keep(tx, d, `Seat given up less than ${DEPOSIT_FREE_CANCEL_HOURS} hours before.`))) {
    notify(d.userId, "events", {
      type: "event_deposit", title: `Your ${depositPrice(d.amountCents)} deposit goes to the host`,
      body: `Seats given up less than ${DEPOSIT_FREE_CANCEL_HOURS} hours before count as not coming.`, url: `/events/${e.id}`, tag: `deposit-${d.id}`,
    }).catch(() => {});
  }
}

/**
 * Settle held deposits: all back if the event is off; once the door has
 * closed, back for everyone checked in or never seated, kept for no-shows.
 * If the host checked nobody in, nobody is a no-show.
 */
export async function sweepDeposits(eventId?: number, now = new Date()): Promise<number> {
  const held = await db.select().from(eventDeposits)
    .where(and(eq(eventDeposits.status, "held"), eventId != null ? eq(eventDeposits.eventId, eventId) : sql`true`));
  if (!held.length) return 0;
  const ids = Array.from(new Set(held.map((d) => d.eventId)));
  const evs = await db.select().from(events).where(inArray(events.id, ids));
  let settled = 0;
  for (const e of evs) {
    const mine = held.filter((d) => d.eventId === e.id);
    const off = e.status !== "published";
    if (!off && now < depositSettleAt(e)) continue;
    const rows = await db.select().from(eventAttendees).where(eq(eventAttendees.eventId, e.id));
    const usedDoor = rows.some((r) => r.checkedInAt);
    const kept: EventDeposit[] = [];
    for (const d of mine) {
      const a = rows.find((r) => r.userId === d.userId);
      const noShow = !off && usedDoor && a?.status === "going" && !a.checkedInAt;
      if (noShow) {
        if (await db.transaction((tx) => keep(tx, d, "Didn't check in."))) {
          kept.push(d);
          notify(d.userId, "events", {
            type: "event_deposit", title: `Your ${depositPrice(d.amountCents)} deposit went to the host`,
            body: `You weren't checked in at "${e.title}".`, url: `/events/${e.id}`, tag: `deposit-${d.id}`,
          }).catch(() => {});
        }
      } else {
        const why = off ? "The event was called off." : a?.checkedInAt ? "You were checked in." : a?.status === "going" ? "The host didn't take check-ins." : "You didn't get a seat.";
        if (await db.transaction((tx) => giveBack(tx, d, why))) tellBack(d, why);
      }
      settled++;
    }
    if (kept.length) {
      const cents = kept.reduce((s, d) => s + d.amountCents, 0);
      notify(e.hostUserId, "events", {
        type: "event_deposit", title: `${depositPrice(cents)} in no-show deposits is yours`,
        body: `${kept.length} ${kept.length === 1 ? "person" : "people"} didn't come to "${e.title}". It's paid out with your event money.`, url: `/events/${e.id}`, tag: `deposits-kept-${e.id}`,
      }).catch(() => {});
    }
  }
  return settled;
}

export function startDepositSweep(): void {
  const run = () => sweepDeposits().catch((e) => console.error("[deposits] sweep failed:", e));
  setTimeout(run, 50_000);
  setInterval(run, 10 * 60e3);
}

/** Kept deposits per event, for the host payout (console). */
export async function keptDepositCents(eventIds: number[]): Promise<Map<number, number>> {
  if (!eventIds.length) return new Map();
  const rows = await db.select({ eventId: eventDeposits.eventId, n: sql<string>`sum(${eventDeposits.amountCents})` })
    .from(eventDeposits).where(and(inArray(eventDeposits.eventId, eventIds), eq(eventDeposits.status, "kept")))
    .groupBy(eventDeposits.eventId);
  return new Map(rows.map((r) => [r.eventId, Number(r.n)]));
}

export async function myDeposit(eventId: number, userId: string): Promise<MyDeposit | null> {
  const [d] = await db.select().from(eventDeposits)
    .where(and(eq(eventDeposits.eventId, eventId), eq(eventDeposits.userId, userId)))
    .orderBy(desc(eventDeposits.createdAt), desc(eventDeposits.id)).limit(1);
  const creditCents = await creditBalance(db, userId);
  if (!d) return null;
  return {
    status: d.status as MyDeposit["status"], amountCents: d.amountCents, reason: d.reason,
    refundDueBy: d.status === "refund_due" ? refundDueBy(d.refundDueAt ?? d.createdAt).toISOString() : null,
    creditCents,
  };
}

/** A returned deposit, sent to EcoCash instead of kept as credit (if the credit is still there). */
export async function depositToEcocash(eventId: number, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockCredit(tx, userId);
    const [d] = await tx.select().from(eventDeposits)
      .where(and(eq(eventDeposits.eventId, eventId), eq(eventDeposits.userId, userId), eq(eventDeposits.status, "returned"), isNotNull(eventDeposits.paymentId)));
    if (!d) throw new DepositError(409, "There's no returned deposit to send.");
    if ((await creditBalance(tx, userId)) < d.amountCents) throw new DepositError(409, "That credit has been spent already.");
    await tx.update(eventDeposits).set({ status: "refund_due", refundDueAt: new Date() }).where(eq(eventDeposits.id, d.id));
    await addCredit(tx, { userId, cents: -d.amountCents, reason: "deposit_to_ecocash", refType: "event_deposit", refId: d.id });
  });
}

export async function hostDepositSummary(e: Event): Promise<HostDepositSummary | null> {
  if (!takesDeposits(e)) return null;
  const rows = await db.select().from(eventDeposits).where(eq(eventDeposits.eventId, e.id));
  const by = (s: string[]) => rows.filter((r) => s.includes(r.status));
  const kept = by(["kept"]);
  const keptCents = kept.reduce((s, d) => s + d.amountCents, 0);
  return {
    depositCents: e.depositCents!, held: by(["held"]).length, returned: by(["returned", "refund_due", "refunded"]).length,
    kept: kept.length, keptCents,
    hostCents: keptCents - ticketFeeCents(keptCents),
  };
}

export function registerEventDepositRoutes(app: Express, getUserId: (req: Request) => string | null) {
  ensureDepositSchema().catch((e) => console.error("[deposits] schema check failed:", e));
  const fail = (res: any, err: unknown, what: string) => {
    if (err instanceof DepositError) return res.status(err.status).json({ message: err.message });
    console.error(`[deposits] ${what} failed:`, err);
    res.status(500).json({ message: "Something went wrong. Try again." });
  };
  app.get("/api/events/:id/my-deposit", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try { res.json(await myDeposit(Number(req.params.id), userId)); } catch (err) { fail(res, err, "my deposit"); }
  });
  app.post("/api/events/:id/deposit/credit", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try { await payDepositWithCredit(Number(req.params.id), userId); res.json({ ok: true }); } catch (err) { fail(res, err, "credit deposit"); }
  });
  app.post("/api/events/:id/my-deposit/ecocash", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try { await depositToEcocash(Number(req.params.id), userId); res.json({ ok: true }); } catch (err) { fail(res, err, "deposit to ecocash"); }
  });
  app.get("/api/events/:id/deposits", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      const [e] = await db.select().from(events).where(eq(events.id, Number(req.params.id)));
      if (!e || e.hostUserId !== userId) return res.status(404).json({ message: "Not found" });
      res.json(await hostDepositSummary(e));
    } catch (err) { fail(res, err, "host summary"); }
  });
}
