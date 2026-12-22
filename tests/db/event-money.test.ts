// Ticket money (Events Phase 3, server/event-tickets.ts and server/member-credits.ts):
// refunds promised in 48 hours, taking them now as Destira credit, paying
// for a ticket with credit, and only verified hosts selling tickets.
import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "../../server/db";
import * as ev from "../../server/events";
import * as tickets from "../../server/event-tickets";
import { creditBalance } from "../../server/member-credits";
import { events, eventAttendees, eventTickets } from "@shared/schema";
import { REFUND_PROMISE_HOURS } from "@shared/event-tickets";
import { addMember, DAY } from "./fixtures";

async function ticketEvent(host: string, cents: number, over: Partial<typeof events.$inferInsert> = {}) {
  const [e] = await db.insert(events).values({
    hostUserId: host, createdByUserId: host, title: "Sundowner", status: "published",
    startsAt: new Date(Date.now() + 2 * DAY), costModel: "ticket", ticketCents: cents, ...over,
  }).returning();
  return e;
}
let payId = 9000;
async function paidTicket(eventId: number, userId: string, cents: number) {
  await db.insert(eventTickets).values({ eventId, userId, paymentId: payId++, amountCents: cents, feeCents: cents / 10, status: "paid", createdAt: new Date() });
  await db.insert(eventAttendees).values({ eventId, userId, status: "going", decidedAt: new Date() });
}
async function callOff(eventId: number) {
  await db.update(events).set({ status: "cancelled" }).where(eq(events.id, eventId));
  await tickets.sweepEventTickets(eventId);
}
const ticketsOf = (eventId: number, userId: string) =>
  db.select().from(eventTickets).where(and(eq(eventTickets.eventId, eventId), eq(eventTickets.userId, userId)));

describe("refunds and credit", () => {
  it("promises the refund within 48 hours, and the buyer can take it now as credit", async () => {
    await addMember("rc-host");
    await addMember("rc-buyer");
    const e = await ticketEvent("rc-host", 1000);
    await paidTicket(e.id, "rc-buyer", 1000);
    await callOff(e.id);

    const mine = await tickets.myTicket(e.id, "rc-buyer");
    expect(mine).toMatchObject({ status: "refund_due", amountCents: 1000, paidWithCredit: false, creditCents: 0 });
    const hours = (new Date(mine!.refundDueBy!).getTime() - Date.now()) / 3600e3;
    expect(hours).toBeGreaterThan(REFUND_PROMISE_HOURS - 1);
    expect(hours).toBeLessThanOrEqual(REFUND_PROMISE_HOURS);

    expect(await tickets.takeRefundAsCredit(e.id, "rc-buyer")).toBe(1000);
    expect(await tickets.myTicket(e.id, "rc-buyer")).toMatchObject({ status: "refunded", refundedAsCredit: true, creditCents: 1000 });
    // Only once.
    await expect(tickets.takeRefundAsCredit(e.id, "rc-buyer")).rejects.toMatchObject({ status: 409 });
    expect(await creditBalance(db, "rc-buyer")).toBe(1000);
  });

  it("pays for a ticket with credit, and gives it back as credit if that event is called off", async () => {
    await addMember("cp-host");
    await addMember("cp-buyer");
    const first = await ticketEvent("cp-host", 1000);
    await paidTicket(first.id, "cp-buyer", 1000);
    await callOff(first.id);
    await tickets.takeRefundAsCredit(first.id, "cp-buyer");

    const next = await ticketEvent("cp-host", 800);
    await tickets.buyTicketWithCredit(next.id, "cp-buyer");
    const [t] = await ticketsOf(next.id, "cp-buyer");
    expect(t).toMatchObject({ status: "paid", paymentId: null, amountCents: 800, feeCents: 80 });
    const [seat] = await db.select().from(eventAttendees).where(and(eq(eventAttendees.eventId, next.id), eq(eventAttendees.userId, "cp-buyer")));
    expect(seat.status).toBe("going");
    expect(await creditBalance(db, "cp-buyer")).toBe(200);
    await expect(tickets.buyTicketWithCredit(next.id, "cp-buyer")).rejects.toMatchObject({ status: 409 });

    // Not enough left for a $5 ticket.
    const pricey = await ticketEvent("cp-host", 500);
    await expect(tickets.buyTicketWithCredit(pricey.id, "cp-buyer")).rejects.toMatchObject({ status: 402 });
    expect(await ticketsOf(pricey.id, "cp-buyer")).toHaveLength(0);

    // Called off: straight back to credit, nothing for the team to send.
    await callOff(next.id);
    const [back] = await ticketsOf(next.id, "cp-buyer");
    expect(back.status).toBe("refunded");
    expect(await creditBalance(db, "cp-buyer")).toBe(1000);
    expect(await tickets.myTicket(next.id, "cp-buyer")).toMatchObject({ refundedAsCredit: true, paidWithCredit: true });
  });

  it("won't sell with credit when the event is off, over or full", async () => {
    await addMember("cf-host");
    await addMember("cf-buyer");
    await addMember("cf-other");
    const src = await ticketEvent("cf-host", 2000);
    await paidTicket(src.id, "cf-buyer", 2000);
    await callOff(src.id);
    await tickets.takeRefundAsCredit(src.id, "cf-buyer");

    const past = await ticketEvent("cf-host", 500, { startsAt: new Date(Date.now() - DAY) });
    await expect(tickets.buyTicketWithCredit(past.id, "cf-buyer")).rejects.toMatchObject({ status: 409 });
    const full = await ticketEvent("cf-host", 500, { seatModel: "capped", seatCount: 1 });
    await paidTicket(full.id, "cf-other", 500);
    await expect(tickets.buyTicketWithCredit(full.id, "cf-buyer")).rejects.toMatchObject({ status: 409 });
    const hidden = await ticketEvent("cf-host", 500, { visibility: "invite" });
    await expect(tickets.buyTicketWithCredit(hidden.id, "cf-buyer")).rejects.toMatchObject({ status: 404 });
    expect(await creditBalance(db, "cf-buyer")).toBe(2000);
  });
});

describe("who can sell tickets", () => {
  const input = (over: Record<string, unknown> = {}) => ({
    title: "Rooftop sundowner", description: "", kind: "sundowner", vibes: [], placeType: "rooftop",
    venueName: "The Roof", suburb: "Avondale", city: "Harare", startsAt: new Date(Date.now() + 3 * DAY),
    seatModel: "capped", seatCount: 20, isSober: false, accessibility: [], visibility: "public", isPrivateAddress: false,
    costModel: "ticket", ticketCents: 1000, payoutNumber: "0771234567", genderPolicy: "mixed", ...over,
  }) as any;

  it("needs a verified host", async () => {
    await addMember("vh-new", {}, { tier: "flame", endsInDays: 30 });
    await addMember("vh-real", { isVerified: true }, { tier: "flame", endsInDays: 30 });
    await expect(ev.createHostedEvent("vh-new", input())).rejects.toBeInstanceOf(ev.TicketHostNotVerifiedError);
    const e = await ev.createHostedEvent("vh-real", input());
    expect(e).toMatchObject({ costModel: "ticket", ticketCents: 1000 });
    // A free event doesn't need it.
    const free = await ev.createHostedEvent("vh-new", input({ costModel: "free_hosted", ticketCents: undefined, payoutNumber: undefined }));
    expect(free.costModel).toBe("free_hosted");
  });
});

describe("startup schema check", () => {
  it("runs on an existing database, and again without harm", async () => {
    const { ensureCreditSchema } = await import("../../server/member-credits");
    await ensureCreditSchema();
    await ensureCreditSchema();
  });
});
