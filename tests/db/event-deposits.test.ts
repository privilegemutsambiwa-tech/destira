// Show-up deposits (server/event-deposits.ts, shared/event-deposits.ts):
// paid before the seat, back as credit on check-in or a timely give-up,
// kept for the host when someone doesn't come.
import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "../../server/db";
import * as ev from "../../server/events";
import * as dep from "../../server/event-deposits";
import { checkIn } from "../../server/event-door";
import { addCredit, creditBalance } from "../../server/member-credits";
import { events, eventAttendees, eventDeposits } from "@shared/schema";
import { addMember, DAY } from "./fixtures";

const HOUR = 3600e3;
async function depositEvent(host: string, over: Partial<typeof events.$inferInsert> = {}) {
  const [e] = await db.insert(events).values({
    hostUserId: host, createdByUserId: host, title: "Braai", status: "published",
    startsAt: new Date(Date.now() + 2 * DAY), depositCents: 200, payoutNumber: "0771234567", ...over,
  }).returning();
  return e;
}
const depositOf = async (eventId: number, userId: string) =>
  (await db.select().from(eventDeposits).where(and(eq(eventDeposits.eventId, eventId), eq(eventDeposits.userId, userId))))[0];
async function seatWithDeposit(eventId: number, userId: string, status = "going", checkedIn = false) {
  await db.insert(eventDeposits).values({ eventId, userId, paymentId: Math.floor(Math.random() * 1e9), amountCents: 200, status: "held" });
  const [a] = await db.insert(eventAttendees).values({ eventId, userId, status, decidedAt: new Date(), checkedInAt: checkedIn ? new Date() : null }).returning();
  return a;
}

describe("paying the deposit", () => {
  it("comes before the seat, and credit can pay it", async () => {
    await addMember("dp-host");
    await addMember("dp-a");
    const e = await depositEvent("dp-host");
    await expect(ev.attendEvent(e.id, "dp-a")).rejects.toBeInstanceOf(ev.DepositRequiredError);
    await expect(dep.payDepositWithCredit(e.id, "dp-a")).rejects.toMatchObject({ status: 402 });

    await addCredit(db, { userId: "dp-a", cents: 500, reason: "test" });
    await dep.payDepositWithCredit(e.id, "dp-a");
    expect(await creditBalance(db, "dp-a")).toBe(300);
    await expect(dep.payDepositWithCredit(e.id, "dp-a")).rejects.toMatchObject({ status: 409 });
    expect((await ev.attendEvent(e.id, "dp-a")).status).toBe("going");
    // The host never pays one.
    expect(await dep.heldDeposit(db, e.id, "dp-host")).toBeNull();
  });

  it("comes back the moment they're checked in", async () => {
    await addMember("dc-host");
    await addMember("dc-a");
    const e = await depositEvent("dc-host", { startsAt: new Date(Date.now() + HOUR) });
    const a = await seatWithDeposit(e.id, "dc-a");
    const r = await checkIn(e, "dc-host", { a: a.id });
    expect(r).toMatchObject({ status: "checked_in" });
    expect((await depositOf(e.id, "dc-a")).status).toBe("returned");
    expect(await creditBalance(db, "dc-a")).toBe(200);
  });
});

describe("giving up the seat", () => {
  it("in time: back as credit; late: it goes to the host", async () => {
    await addMember("dg-host");
    await addMember("dg-early");
    await addMember("dg-late");
    const far = await depositEvent("dg-host");
    await seatWithDeposit(far.id, "dg-early");
    await ev.cancelEventAttendance(far.id, "dg-early");
    expect((await depositOf(far.id, "dg-early")).status).toBe("returned");
    expect(await creditBalance(db, "dg-early")).toBe(200);

    const soon = await depositEvent("dg-host", { startsAt: new Date(Date.now() + 2 * HOUR) });
    await seatWithDeposit(soon.id, "dg-late");
    await ev.cancelEventAttendance(soon.id, "dg-late");
    expect((await depositOf(soon.id, "dg-late")).status).toBe("kept");
    expect(await creditBalance(db, "dg-late")).toBe(0);
  });

  it("leaving the waitlist is always in time", async () => {
    await addMember("dw-host");
    await addMember("dw-a");
    const soon = await depositEvent("dw-host", { startsAt: new Date(Date.now() + HOUR) });
    await seatWithDeposit(soon.id, "dw-a", "waitlisted");
    await ev.cancelEventAttendance(soon.id, "dw-a");
    expect((await depositOf(soon.id, "dw-a")).status).toBe("returned");
  });
});

describe("after the event", () => {
  const past = { startsAt: new Date(Date.now() - 12 * HOUR), endsAt: new Date(Date.now() - 10 * HOUR) };

  it("keeps no-shows' deposits for the host, gives back the rest", async () => {
    await addMember("ds-host");
    for (const u of ["ds-came", "ds-noshow", "ds-wait"]) await addMember(u);
    const e = await depositEvent("ds-host", past);
    await seatWithDeposit(e.id, "ds-came", "going", true);
    await seatWithDeposit(e.id, "ds-noshow");
    await seatWithDeposit(e.id, "ds-wait", "waitlisted");
    await dep.sweepDeposits(e.id);
    expect((await depositOf(e.id, "ds-came")).status).toBe("returned");
    expect((await depositOf(e.id, "ds-noshow")).status).toBe("kept");
    expect((await depositOf(e.id, "ds-wait")).status).toBe("returned");
    expect((await dep.keptDepositCents([e.id])).get(e.id)).toBe(200);
    expect(await dep.hostDepositSummary(e)).toMatchObject({ held: 0, returned: 2, kept: 1, keptCents: 200, hostCents: 180 });
  });

  it("counts nobody as a no-show when the host checked nobody in", async () => {
    await addMember("dn-host");
    await addMember("dn-a");
    const e = await depositEvent("dn-host", past);
    await seatWithDeposit(e.id, "dn-a");
    await dep.sweepDeposits(e.id);
    expect((await depositOf(e.id, "dn-a")).status).toBe("returned");
  });

  it("waits for the door to close", async () => {
    await addMember("dd-host");
    await addMember("dd-a");
    await addMember("dd-b");
    const e = await depositEvent("dd-host", { startsAt: new Date(Date.now() - 3 * HOUR), endsAt: new Date(Date.now() - HOUR) });
    await seatWithDeposit(e.id, "dd-a", "going", true);
    await seatWithDeposit(e.id, "dd-b");
    await dep.sweepDeposits(e.id);
    expect((await depositOf(e.id, "dd-b")).status).toBe("held");
  });

  it("gives everything back when the event is called off", async () => {
    await addMember("dx-host");
    await addMember("dx-a");
    const e = await depositEvent("dx-host");
    await seatWithDeposit(e.id, "dx-a");
    await ev.cancelHostedEvent(e.id, "dx-host", "Rain");
    await dep.sweepDeposits(e.id);
    expect((await depositOf(e.id, "dx-a")).status).toBe("returned");
  });

  it("sends a returned deposit to EcoCash on request, once", async () => {
    await addMember("de-host");
    await addMember("de-a");
    const e = await depositEvent("de-host", past);
    await seatWithDeposit(e.id, "de-a", "going", true);
    await dep.sweepDeposits(e.id);
    expect(await creditBalance(db, "de-a")).toBe(200);
    await dep.depositToEcocash(e.id, "de-a");
    expect((await depositOf(e.id, "de-a")).status).toBe("refund_due");
    expect(await creditBalance(db, "de-a")).toBe(0);
    await expect(dep.depositToEcocash(e.id, "de-a")).rejects.toMatchObject({ status: 409 });
  });
});

describe("who can take deposits", () => {
  const input = (over: Record<string, unknown> = {}) => ({
    title: "Picnic in the park", description: "", kind: "picnic", vibes: [], placeType: "park",
    venueName: "Harare Gardens", suburb: "CBD", city: "Harare", startsAt: new Date(Date.now() + 3 * DAY),
    seatModel: "capped", seatCount: 20, isSober: false, accessibility: [], visibility: "public", isPrivateAddress: false,
    costModel: "free_hosted", depositCents: 200, payoutNumber: "0771234567", genderPolicy: "mixed", ...over,
  }) as any;

  it("needs a verified host, and keeps their payout number", async () => {
    await addMember("dv-new", {}, { tier: "flame", endsInDays: 30 });
    await addMember("dv-real", { isVerified: true }, { tier: "flame", endsInDays: 30 });
    await expect(ev.createHostedEvent("dv-new", input())).rejects.toBeInstanceOf(ev.TicketHostNotVerifiedError);
    const e = await ev.createHostedEvent("dv-real", input());
    expect(e).toMatchObject({ depositCents: 200, payoutNumber: "0771234567" });
  });

  it("startup schema check runs on an existing database", async () => {
    await dep.ensureDepositSchema();
    await dep.ensureDepositSchema();
  });
});
