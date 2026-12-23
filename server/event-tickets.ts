// Paid event tickets (Part G4, shared/event-tickets.ts).
//
// A member pays through the one-off purchase path (server/purchases.ts) with
// kind "event_ticket" and the event id as the ref. Nothing is held while they
// pay: the seat is given inside the payment's own transaction, once Paynow
// confirms it. If the event filled up or was called off in the meantime, the
// ticket goes straight to a refund instead.
//
// A ticket is refunded in full when the event is called off (by the host, or
// the team taking it down): sweepEventTickets moves it to refund_due and tells
// the buyer, and the console records the money going back. Cancelling your
// own seat isn't refunded; you keep the ticket and can take the seat back
// while one is free.
//
// Phase 3: the refund is promised within REFUND_PROMISE_HOURS, and the buyer
// can take it at once as Destira credit (server/member-credits.ts) instead,
// then pay for another ticket with that credit. A ticket bought with credit
// goes straight back to credit if its event is called off.
//
//   GET  /api/events/:id/tickets          the host's sales: sold, Destira's 10%, their share, payout status
//   GET  /api/events/:id/my-ticket        the buyer's own ticket and refund state, and their credit
//   POST /api/events/:id/my-ticket/credit take a refund now, as Destira credit
//   POST /api/events/:id/tickets/credit   buy a ticket with Destira credit
//   GET  /api/me/credit                   the member's credit balance
import type { Express, Request } from "express";
import { and, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "./db";
import { eventAttendees, eventTickets, events, profiles, type Event } from "@shared/schema";
import {
  CREDIT_REFUND_NOTE, HOST_PAYOUT_DAYS, REFUND_PROMISE_HOURS, PURCHASE_KIND_TICKET, eventEndsAt, refundDueBy, ticketFeeCents, ticketPrice,
  type HostTicketSummary, type MyTicket,
} from "@shared/event-tickets";
import { addCredit, creditBalance, ensureCreditSchema, lockCredit } from "./member-credits";
import { registerPurchaseKind } from "./purchase-kinds";
import { notify } from "./push";
import { storage } from "./storage";

export const maskPayoutNumber = (n: string | null) => (n ? `${n.slice(0, 2)}•• ••• ${n.slice(-4)}` : null);

/** Why this member can't have a seat right now, or null. Reads with `q` (a tx or db). */
async function seatProblem(q: any, e: Event, userId: string): Promise<string | null> {
  if (e.genderPolicy !== "mixed") {
    const [p] = await q.select({ gender: profiles.gender }).from(profiles).where(eq(profiles.userId, userId));
    const g = p?.gender ?? null;
    if (e.genderPolicy === "men_only" && g !== "man") return "This event is for men only.";
    if (e.genderPolicy === "women_only" && g !== "woman") return "This event is for women only.";
    if (e.genderPolicy === "quota" && (g === "man" || g === "woman")) {
      const slot = g === "man" ? e.menSlots : e.womenSlots;
      const [{ n }] = await q.select({ n: count() }).from(eventAttendees)
        .innerJoin(profiles, eq(profiles.userId, eventAttendees.userId))
        .where(and(eq(eventAttendees.eventId, e.id), eq(eventAttendees.status, "going"), eq(profiles.gender, g)));
      if (slot != null && Number(n) >= slot) return "Sold out.";
      return null;
    }
  }
  if (e.seatModel === "capped" && e.seatCount != null) {
    const [{ n }] = await q.select({ n: count() }).from(eventAttendees)
      .where(and(eq(eventAttendees.eventId, e.id), eq(eventAttendees.status, "going")));
    if (Number(n) >= e.seatCount) return "Sold out.";
  }
  return null;
}

/** A paid ticket this member holds for this event (q: a tx or db). */
export async function heldTicket(q: any, eventId: number, userId: string) {
  const [t] = await q.select().from(eventTickets)
    .where(and(eq(eventTickets.eventId, eventId), eq(eventTickets.userId, userId), eq(eventTickets.status, "paid")));
  return t ?? null;
}

/** After a ticket is bought and committed: seat them in the event chat. */
async function seatInChat(e: Event, userId: string) {
  if (e.chatGroupId == null) return;
  try {
    if (!(await storage.getGroupMember(e.chatGroupId, userId))) {
      const p = await storage.getProfile(userId);
      await storage.joinGroup(e.chatGroupId, userId, p?.groupNickname || p?.displayName || "Guest");
    }
  } catch {}
}

/** Mark them going (inside the purchase's transaction). */
async function markGoing(tx: any, eventId: number, userId: string, now: Date) {
  const [existing] = await tx.select().from(eventAttendees)
    .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.userId, userId)));
  if (existing) await tx.update(eventAttendees).set({ status: "going", decidedAt: now }).where(eq(eventAttendees.id, existing.id));
  else await tx.insert(eventAttendees).values({ eventId, userId, status: "going", decidedAt: now });
}

/** A notification tag per ticket (a credit ticket has no payment). */
const ticketTag = (t: { id?: number; paymentId: number | null }) => (t.paymentId != null ? `ticket-${t.paymentId}` : `ticket-c${t.id}`);

const onSale = (e: Event) => e.status === "published" && e.costModel === "ticket" && e.ticketCents != null && e.startsAt.getTime() > Date.now();

registerPurchaseKind(PURCHASE_KIND_TICKET, {
  // A refunded or used-up ticket mustn't block buying one again.
  repeatable: true,
  async quote(userId, eventId) {
    const [e] = await db.select().from(events).where(eq(events.id, eventId));
    if (!e || e.costModel !== "ticket") return { error: 404, message: "Not found" };
    if (e.hostUserId === userId) return { error: 409, message: "It's your event." };
    // Same visibility as the event page (lazy import: events.ts imports this file).
    const { assertCanSeeEvent } = await import("./events");
    try { await assertCanSeeEvent(e, userId); } catch { return { error: 404, message: "Not found" }; }
    if (!onSale(e)) return { error: 409, message: "Tickets for this event aren't on sale." };
    if (await heldTicket(db, e.id, userId)) return { error: 409, message: "You have a ticket already." };
    const no = await seatProblem(db, e, userId);
    if (no) return { error: 409, message: no };
    return { cents: e.ticketCents!, label: `Ticket: ${e.title}`, returnTo: `/events/${e.id}` };
  },
  async onPaid(tx, pay) {
    if (pay.purchaseRef == null) return;
    const [e] = await tx.select().from(events).where(eq(events.id, pay.purchaseRef)).for("update");
    if (!e) return;
    const now = new Date();
    const refund = e.status !== "published" || e.startsAt.getTime() <= now.getTime()
      ? "The event was off by the time the payment came through."
      : (await heldTicket(tx, e.id, pay.userId))
        ? "You had a ticket already."
        : (await seatProblem(tx, e, pay.userId))
          ? "The last seat went while you were paying."
          : null;
    await tx.insert(eventTickets).values({
      eventId: e.id, userId: pay.userId, paymentId: pay.id, amountCents: pay.amount, feeCents: ticketFeeCents(pay.amount),
      status: refund ? "refund_due" : "paid", refundReason: refund, refundDueAt: refund ? now : null, createdAt: now,
    }).onConflictDoNothing();
    if (!refund) await markGoing(tx, e.id, pay.userId, now);
    // After the transaction commits: tell them, and seat them in the event chat.
    setTimeout(async () => {
      notify(pay.userId, "events", refund
        ? { type: "event_ticket", title: `Your ticket for "${e.title}" is being refunded`, body: `${refund} The full ${ticketPrice(pay.amount)} comes back to you, or take it now as Destira credit.`, url: `/events/${e.id}`, tag: `ticket-${pay.id}` }
        : { type: "event_ticket", title: `You have a ticket for "${e.title}"`, body: "Your seat is saved. See you there.", url: `/events/${e.id}`, tag: `ticket-${pay.id}` },
      ).catch(() => {});
      if (!refund) await seatInChat(e, pay.userId);
    }, 0);
  },
  async returnTo(eventId) {
    return `/events/${eventId}`;
  },
});

/**
 * Paid tickets on an event that's no longer on (the host cancelled, or the
 * team took it down) become full refunds, and the buyer is told. Pass an
 * event id to do just that one now.
 */
export async function sweepEventTickets(eventId?: number): Promise<number> {
  const rows = await db.select({ t: eventTickets, title: events.title, status: events.status })
    .from(eventTickets).innerJoin(events, eq(events.id, eventTickets.eventId))
    .where(and(eq(eventTickets.status, "paid"), ne(events.status, "published"), eventId != null ? eq(eventTickets.eventId, eventId) : sql`true`));
  for (const { t, title } of rows) {
    const reason = "The event was called off.";
    const now = new Date();
    if (t.paymentId == null) {
      // Paid with credit: it goes straight back as credit, nothing to send.
      const back = await db.transaction(async (tx) => {
        await lockCredit(tx, t.userId);
        const [moved] = await tx.update(eventTickets)
          .set({ status: "refunded", refundReason: reason, refundDueAt: now, refundedAt: now, refundedBy: "system", refundNote: CREDIT_REFUND_NOTE })
          .where(and(eq(eventTickets.id, t.id), eq(eventTickets.status, "paid"))).returning({ id: eventTickets.id });
        if (!moved) return false;
        await addCredit(tx, { userId: t.userId, cents: t.amountCents, reason: "ticket_refund", refType: "event_ticket", refId: t.id });
        return true;
      });
      if (back) notify(t.userId, "events", {
        type: "event_ticket", title: `"${title}" was called off`, body: `Your ${ticketPrice(t.amountCents)} is back as Destira credit, ready for your next ticket.`, url: `/events/${t.eventId}`, tag: ticketTag(t),
      }).catch(() => {});
      continue;
    }
    const [moved] = await db.update(eventTickets).set({ status: "refund_due", refundReason: reason, refundDueAt: now })
      .where(and(eq(eventTickets.id, t.id), eq(eventTickets.status, "paid"))).returning({ id: eventTickets.id });
    if (!moved) continue;
    notify(t.userId, "events", {
      type: "event_ticket", title: `"${title}" was called off`,
      body: `Your ${ticketPrice(t.amountCents)} comes back to you in full within ${REFUND_PROMISE_HOURS} hours. Or take it now as Destira credit.`,
      url: `/events/${t.eventId}`, tag: ticketTag(t),
    }).catch(() => {});
  }
  return rows.length;
}

export function startEventTicketSweep(): void {
  const run = () => sweepEventTickets().catch((e) => console.error("[tickets] sweep failed:", e));
  setTimeout(run, 40_000);
  setInterval(run, 10 * 60e3);
}

export async function hostTicketSummary(e: Event): Promise<HostTicketSummary> {
  const rows = await db.select().from(eventTickets).where(and(eq(eventTickets.eventId, e.id), inArray(eventTickets.status, ["paid", "refund_due"])));
  const paid = rows.filter((r) => r.status === "paid");
  const gross = paid.reduce((s, r) => s + r.amountCents, 0);
  const fee = paid.reduce((s, r) => s + r.feeCents, 0);
  return {
    sold: paid.length,
    grossCents: gross,
    feeCents: fee,
    hostCents: gross - fee,
    refundsDue: rows.length - paid.length,
    payoutDueBy: new Date(eventEndsAt(e.startsAt, e.endsAt).getTime() + HOST_PAYOUT_DAYS * 864e5).toISOString(),
    paidOutAt: e.hostPaidOutAt?.toISOString() ?? null,
    paidOutCents: e.hostPayoutCents ?? null,
    payoutNumberMasked: maskPayoutNumber(e.payoutNumber),
  };
}

export class TicketCreditError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** The buyer's latest ticket for this event (any state), with their credit. */
export async function myTicket(eventId: number, userId: string): Promise<MyTicket | null> {
  const [t] = await db.select().from(eventTickets)
    .where(and(eq(eventTickets.eventId, eventId), eq(eventTickets.userId, userId)))
    .orderBy(desc(eventTickets.createdAt), desc(eventTickets.id)).limit(1);
  if (!t) return null;
  const creditCents = await creditBalance(db, userId);
  return {
    status: t.status as MyTicket["status"],
    amountCents: t.amountCents,
    paidWithCredit: t.paymentId == null,
    refundReason: t.refundReason,
    refundDueBy: t.status === "refund_due" ? refundDueBy(t.refundDueAt ?? t.createdAt).toISOString() : null,
    refundedAt: t.refundedAt?.toISOString() ?? null,
    refundedAsCredit: t.status === "refunded" && t.refundNote === CREDIT_REFUND_NOTE,
    creditCents,
  };
}

/** Take a refund that's due as Destira credit, now. Returns the new balance. */
export async function takeRefundAsCredit(eventId: number, userId: string): Promise<number> {
  return db.transaction(async (tx) => {
    await lockCredit(tx, userId);
    const [t] = await tx.update(eventTickets)
      .set({ status: "refunded", refundedAt: new Date(), refundedBy: userId, refundNote: CREDIT_REFUND_NOTE })
      .where(and(eq(eventTickets.eventId, eventId), eq(eventTickets.userId, userId), eq(eventTickets.status, "refund_due")))
      .returning();
    if (!t) throw new TicketCreditError(409, "There's no refund waiting on this ticket.");
    await addCredit(tx, { userId, cents: t.amountCents, reason: "ticket_refund", refType: "event_ticket", refId: t.id });
    return creditBalance(tx, userId);
  });
}

/** Buy a ticket with Destira credit. The same checks as paying with EcoCash. */
export async function buyTicketWithCredit(eventId: number, userId: string): Promise<void> {
  const [seen] = await db.select().from(events).where(eq(events.id, eventId));
  if (!seen || seen.costModel !== "ticket") throw new TicketCreditError(404, "Not found");
  const { assertCanSeeEvent } = await import("./events");
  try { await assertCanSeeEvent(seen, userId); } catch { throw new TicketCreditError(404, "Not found"); }
  if (seen.hostUserId === userId) throw new TicketCreditError(409, "It's your event.");
  const e = await db.transaction(async (tx) => {
    const [e] = await tx.select().from(events).where(eq(events.id, eventId)).for("update");
    if (!e || !onSale(e)) throw new TicketCreditError(409, "Tickets for this event aren't on sale.");
    if (await heldTicket(tx, e.id, userId)) throw new TicketCreditError(409, "You have a ticket already.");
    const no = await seatProblem(tx, e, userId);
    if (no) throw new TicketCreditError(409, no);
    await lockCredit(tx, userId);
    const cents = e.ticketCents!;
    if ((await creditBalance(tx, userId)) < cents) throw new TicketCreditError(402, "Your credit doesn't cover this ticket.");
    const now = new Date();
    const [t] = await tx.insert(eventTickets).values({
      eventId: e.id, userId, paymentId: null, amountCents: cents, feeCents: ticketFeeCents(cents), status: "paid", createdAt: now,
    }).returning({ id: eventTickets.id });
    await addCredit(tx, { userId, cents: -cents, reason: "ticket", refType: "event_ticket", refId: t.id });
    await markGoing(tx, e.id, userId, now);
    return e;
  });
  notify(userId, "events", {
    type: "event_ticket", title: `You have a ticket for "${e.title}"`, body: "Paid with your Destira credit. Your seat is saved.", url: `/events/${e.id}`, tag: `ticket-credit-${e.id}`,
  }).catch(() => {});
  await seatInChat(e, userId);
}

export function registerEventTicketRoutes(app: Express, getUserId: (req: Request) => string | null) {
  ensureCreditSchema().catch((e) => console.error("[credits] schema check failed:", e));

  const fail = (res: any, err: unknown, what: string) => {
    if (err instanceof TicketCreditError) return res.status(err.status).json({ message: err.message });
    console.error(`[tickets] ${what} failed:`, err);
    res.status(500).json({ message: "Something went wrong. Try again." });
  };

  app.get("/api/me/credit", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try { res.json({ cents: await creditBalance(db, userId) }); } catch (err) { fail(res, err, "credit"); }
  });

  app.get("/api/events/:id/my-ticket", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try { res.json(await myTicket(Number(req.params.id), userId)); } catch (err) { fail(res, err, "my ticket"); }
  });

  app.post("/api/events/:id/my-ticket/credit", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try { res.json({ creditCents: await takeRefundAsCredit(Number(req.params.id), userId) }); } catch (err) { fail(res, err, "refund to credit"); }
  });

  app.post("/api/events/:id/tickets/credit", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try { await buyTicketWithCredit(Number(req.params.id), userId); res.json({ ok: true }); } catch (err) { fail(res, err, "credit ticket"); }
  });

  app.get("/api/events/:id/tickets", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.sendStatus(401);
    try {
      const [e] = await db.select().from(events).where(eq(events.id, Number(req.params.id)));
      if (!e || e.hostUserId !== userId) return res.status(404).json({ message: "Not found" });
      if (e.costModel !== "ticket") return res.json(null);
      res.json(await hostTicketSummary(e));
    } catch (err) {
      console.error("[tickets] summary failed:", err);
      res.status(500).json({ message: "Couldn't load" });
    }
  });
}
