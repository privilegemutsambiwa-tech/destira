// Events: who can see and join them, what a host can change, and how freed
// and asked-for seats are handed out (server/events.ts).
import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import * as ev from "../../server/events";
import { runsDoor, doorPass, checkIn } from "../../server/event-door";
import { forgetCrownCache } from "../../server/crown";
import { events, eventAttendees, twinNotifications, blockedUsers, crownMembers } from "@shared/schema";
import { addMember, DAY } from "./fixtures";

async function makeEvent(host: string, over: Partial<typeof events.$inferInsert> = {}) {
  const [e] = await db.insert(events).values({
    hostUserId: host,
    createdByUserId: host,
    title: "Braai at the park",
    status: "published",
    startsAt: new Date(Date.now() + 2 * DAY),
    ...over,
  }).returning();
  return e;
}
const statusOf = async (eventId: number, userId: string) =>
  (await db.select().from(eventAttendees).where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.userId, userId))))[0]?.status;
const inboxOf = (userId: string) => db.select().from(twinNotifications).where(eq(twinNotifications.userId, userId));

describe("seeing and joining", () => {
  it("hides invite-only events from strangers, and they can't join by guessing the id", async () => {
    await addMember("va-host");
    await addMember("va-x");
    const e = await makeEvent("va-host", { visibility: "invite" });
    await expect(ev.getEventDetail(e.id, "va-x")).rejects.toBeInstanceOf(ev.EventNotFoundError);
    await expect(ev.getEventAttendeesList(e.id, "va-x")).rejects.toBeInstanceOf(ev.EventNotFoundError);
    await expect(ev.attendEvent(e.id, "va-x")).rejects.toBeInstanceOf(ev.EventNotFoundError);
    expect((await ev.getEventDetail(e.id, "va-host")).id).toBe(e.id);
  });

  it("shows a group event to the group only", async () => {
    await addMember("vg-host");
    await addMember("vg-in");
    await addMember("vg-out");
    const g = await storage.createGroupFull({ name: "Hikers", description: "", type: "interest", ownerId: "vg-host", privacyMode: "open" });
    await storage.joinGroup(g.id, "vg-in", "vg-in");
    const e = await makeEvent("vg-host", { visibility: "group", groupId: g.id });
    await expect(ev.getEventDetail(e.id, "vg-out")).rejects.toBeInstanceOf(ev.EventNotFoundError);
    expect((await ev.attendEvent(e.id, "vg-in")).status).toBe("going");
  });

  it("hides events in review, and a host who blocked you", async () => {
    await addMember("vr-host");
    await addMember("vr-x");
    const pending = await makeEvent("vr-host", { status: "pending_review" });
    await expect(ev.getEventDetail(pending.id, "vr-x")).rejects.toBeInstanceOf(ev.EventNotFoundError);
    const open = await makeEvent("vr-host");
    await db.insert(blockedUsers).values({ blockerId: "vr-host", blockedId: "vr-x" });
    await expect(ev.attendEvent(open.id, "vr-x")).rejects.toBeInstanceOf(ev.EventNotFoundError);
  });

  it("refuses seats on called-off and finished events", async () => {
    await addMember("vc-host");
    await addMember("vc-x");
    const off = await makeEvent("vc-host", { status: "cancelled" });
    await expect(ev.attendEvent(off.id, "vc-x")).rejects.toMatchObject({ reason: "cancelled" });
    const past = await makeEvent("vc-host", { startsAt: new Date(Date.now() - DAY) });
    await expect(ev.attendEvent(past.id, "vc-x")).rejects.toMatchObject({ reason: "over" });
  });
});

describe("host edits", () => {
  it("ignores fields that would move people, chats or money", async () => {
    await addMember("he-host");
    const other = await storage.createGroupFull({ name: "Someone else's room", description: "", type: "interest", ownerId: "he-host", privacyMode: "open" });
    const e = await makeEvent("he-host", { seatModel: "capped", seatCount: 5, addressLine: "1 Main St" });
    const out = await ev.updateEvent(e.id, "he-host", {
      title: "Braai, moved", chatGroupId: other.id, groupId: other.id, visibility: "invite",
      addressLine: "Somewhere else", seatModel: "open", costModel: "ticket",
    });
    expect(out).toMatchObject({ title: "Braai, moved", chatGroupId: null, groupId: null, visibility: "public", addressLine: "1 Main St", seatModel: "capped", costModel: "free_hosted" });
  });

  it("won't drop seats below the people going, and tells everyone when the time moves", async () => {
    await addMember("ht-host");
    await addMember("ht-a");
    await addMember("ht-b");
    const e = await makeEvent("ht-host", { seatModel: "capped", seatCount: 5 });
    await ev.attendEvent(e.id, "ht-a");
    await ev.attendEvent(e.id, "ht-b");
    await expect(ev.updateEvent(e.id, "ht-host", { seatCount: 1 })).rejects.toBeInstanceOf(ev.EventEditError);
    await expect(ev.updateEvent(e.id, "ht-host", { startsAt: new Date(Date.now() - DAY) })).rejects.toBeInstanceOf(ev.EventEditError);
    await ev.updateEvent(e.id, "ht-host", { startsAt: new Date(Date.now() + 3 * DAY) });
    await new Promise((r) => setTimeout(r, 50));
    expect((await inboxOf("ht-a")).some((n) => n.type === "event_moved")).toBe(true);
  });
});

describe("seats that free up", () => {
  it("gives a freed seat to the waitlist, tells them, and adds them to the chat", async () => {
    await addMember("wl-host");
    await addMember("wl-a");
    await addMember("wl-b");
    const e = await makeEvent("wl-host", { seatModel: "capped", seatCount: 1 });
    const chat = await ev.ensureEventChatGroup(e.id, "wl-host");
    expect((await ev.attendEvent(e.id, "wl-a")).status).toBe("going");
    expect((await ev.attendEvent(e.id, "wl-b")).status).toBe("waitlisted");
    const out = await ev.cancelEventAttendance(e.id, "wl-a");
    expect(out.promotedUserId).toBe("wl-b");
    expect(await statusOf(e.id, "wl-b")).toBe("going");
    expect((await inboxOf("wl-b")).some((n) => n.type === "event_seat")).toBe(true);
    expect(await storage.getGroupMember(chat, "wl-b")).toBeTruthy();
  });

  it("keeps a gender quota when promoting", async () => {
    await addMember("wq-host");
    await addMember("wq-m1", { gender: "man" });
    await addMember("wq-w1", { gender: "woman" });
    await addMember("wq-m2", { gender: "man" });
    await addMember("wq-w2", { gender: "woman" });
    const e = await makeEvent("wq-host", { seatModel: "capped", seatCount: 2, genderPolicy: "quota", menSlots: 1, womenSlots: 1 });
    await ev.attendEvent(e.id, "wq-m1");
    await ev.attendEvent(e.id, "wq-w1");
    expect((await ev.attendEvent(e.id, "wq-m2")).status).toBe("waitlisted");
    expect((await ev.attendEvent(e.id, "wq-w2")).status).toBe("waitlisted");
    await ev.cancelEventAttendance(e.id, "wq-w1");
    expect(await statusOf(e.id, "wq-w2")).toBe("going");
    expect(await statusOf(e.id, "wq-m2")).toBe("waitlisted");
  });

  it("lets the waitlist in when the host adds seats", async () => {
    await addMember("ws-host");
    await addMember("ws-a");
    await addMember("ws-b");
    const e = await makeEvent("ws-host", { seatModel: "capped", seatCount: 1 });
    await ev.attendEvent(e.id, "ws-a");
    await ev.attendEvent(e.id, "ws-b");
    await ev.updateEvent(e.id, "ws-host", { seatCount: 2 });
    await new Promise((r) => setTimeout(r, 50));
    expect(await statusOf(e.id, "ws-b")).toBe("going");
  });
});

describe("curated events", () => {
  it("lets the host approve and decline requests, within the seat count", async () => {
    await addMember("cu-host");
    await addMember("cu-a");
    await addMember("cu-b");
    const e = await makeEvent("cu-host", { seatModel: "curated", seatCount: 1 });
    expect((await ev.attendEvent(e.id, "cu-a")).status).toBe("requested");
    expect((await ev.attendEvent(e.id, "cu-b")).status).toBe("requested");
    await expect(ev.listSeatRequests(e.id, "cu-a")).rejects.toBeInstanceOf(ev.NotEventHostError);
    expect((await ev.listSeatRequests(e.id, "cu-host")).requests).toHaveLength(2);
    expect((await ev.decideSeatRequest(e.id, "cu-host", "cu-a", "approve")).status).toBe("going");
    expect((await inboxOf("cu-a")).some((n) => n.type === "event_seat")).toBe(true);
    await expect(ev.decideSeatRequest(e.id, "cu-host", "cu-b", "approve")).rejects.toBeInstanceOf(ev.EventEditError);
    expect((await ev.decideSeatRequest(e.id, "cu-host", "cu-b", "decline")).status).toBe("declined");
  });
});

describe("review, covers and the door", () => {
  it("approving a private home in the console approves its video, so the address can unlock", async () => {
    await addMember("pr-host");
    const e = await makeEvent("pr-host", {
      status: "pending_review", locationTier: "private_residence", hostVideoUrl: "/uploads/v.webm", hostVideoStatus: "processing",
    });
    const out = await ev.adminApproveEvent(e.id);
    expect(out).toMatchObject({ status: "published", hostVideoStatus: "approved" });
  });

  it("makes the first photo the cover, and falls back when it's removed", async () => {
    await addMember("co-host");
    const e = await makeEvent("co-host");
    const p1 = await ev.addEventPhoto(e.id, "co-host", { url: "/uploads/a-1600.webp" });
    const p2 = await ev.addEventPhoto(e.id, "co-host", { url: "/uploads/b-1600.webp" });
    const cover = async () => (await db.select().from(events).where(eq(events.id, e.id)))[0].coverImageUrl;
    expect(await cover()).toBe(p1.url);
    await ev.setEventCover(e.id, p2.id, "co-host");
    expect(await cover()).toBe(p2.url);
    await ev.deleteEventPhoto(e.id, p2.id, "co-host");
    expect(await cover()).toBe(p1.url);
  });

  it("lets the lead of an official event run the door", async () => {
    const e = { hostUserId: "system", leadUserId: "lead-1" } as any;
    expect(runsDoor(e, "lead-1")).toBe(true);
    expect(runsDoor(e, "someone")).toBe(false);
    expect(runsDoor(e, "system")).toBe(true);
  });
});

describe("how many events a host can put up each week", () => {
  it("is 3 on Flame, 10 on Ember and no limit on Crown", async () => {
    await addMember("hl-flame", {}, { tier: "flame", endsInDays: 30 });
    await addMember("hl-ember", {}, { tier: "ember", endsInDays: 30 });
    await addMember("hl-crown", {}, { tier: "ember", endsInDays: 30 });
    await db.insert(crownMembers).values({ userId: "hl-crown", status: "active", activeUntil: new Date(Date.now() + 30 * DAY) });
    forgetCrownCache();
    expect(await ev.hostWeeklyLimit("hl-flame")).toBe(3);
    expect(await ev.hostWeeklyLimit("hl-ember")).toBe(10);
    expect(await ev.hostWeeklyLimit("hl-crown")).toBeNull();
  });
});

describe("the door pass", () => {
  it("is handed out as soon as you have a seat, but only checks in while the door is open", async () => {
    await addMember("dp-host");
    await addMember("dp-a");
    const e = await makeEvent("dp-host", { startsAt: new Date(Date.now() + 2 * DAY) });
    await ev.attendEvent(e.id, "dp-a");
    const pass = await doorPass(e, "dp-a", "https://destira.date");
    expect("error" in pass).toBe(false);
    if ("error" in pass) return;
    expect(pass.open).toBe(false);
    expect(pass.qr).toMatch(/^data:image\/png/);
    expect(pass.code).toHaveLength(6);
    const early = await checkIn(e, "dp-host", { code: pass.code! });
    expect(early).toMatchObject({ error: 409 });
  });
});

describe("co-hosts", () => {
  it("the host picks someone going; they can edit, run the door and answer requests, but not call it off", async () => {
    await addMember("ch-host");
    await addMember("ch-co");
    await addMember("ch-x");
    await addMember("ch-asker");
    const e = await makeEvent("ch-host", { seatModel: "curated", seatCount: 10 });
    await expect(ev.addCoHost(e.id, "ch-host", "ch-co")).rejects.toBeInstanceOf(ev.EventEditError); // not going yet
    await db.insert(eventAttendees).values({ eventId: e.id, userId: "ch-co", status: "going" });
    await expect(ev.addCoHost(e.id, "ch-co", "ch-co")).rejects.toBeInstanceOf(ev.NotEventHostError);
    expect(await ev.addCoHost(e.id, "ch-host", "ch-co")).toEqual(["ch-co"]);
    expect(await ev.addCoHost(e.id, "ch-host", "ch-co")).toEqual(["ch-co"]); // once

    const fresh = (await db.select().from(events).where(eq(events.id, e.id)))[0];
    expect(runsDoor(fresh, "ch-co")).toBe(true);
    expect(runsDoor(fresh, "ch-x")).toBe(false);
    expect((await ev.updateEvent(e.id, "ch-co", { title: "Braai, by two" })).title).toBe("Braai, by two");
    await expect(ev.updateEvent(e.id, "ch-x", { title: "Nope" })).rejects.toBeInstanceOf(ev.NotEventHostError);
    await db.insert(eventAttendees).values({ eventId: e.id, userId: "ch-asker", status: "requested" });
    expect((await ev.listSeatRequests(e.id, "ch-co")).requests).toHaveLength(1);
    expect((await ev.decideSeatRequest(e.id, "ch-co", "ch-asker", "approve")).status).toBe("going");
    await expect(ev.cancelHostedEvent(e.id, "ch-co", "no")).rejects.toBeInstanceOf(ev.NotEventHostError);
    const detail = await ev.getEventDetail(e.id, "ch-co");
    expect(detail).toMatchObject({ iAmCoHost: true, coHosts: [{ userId: "ch-co" }], payoutNumber: null });
  });

  it("stops when they give up their seat, or step down", async () => {
    await addMember("cs-host");
    await addMember("cs-a");
    await addMember("cs-b");
    const e = await makeEvent("cs-host");
    await db.insert(eventAttendees).values([{ eventId: e.id, userId: "cs-a", status: "going" }, { eventId: e.id, userId: "cs-b", status: "going" }]);
    await ev.addCoHost(e.id, "cs-host", "cs-a");
    await ev.addCoHost(e.id, "cs-host", "cs-b");
    await ev.cancelEventAttendance(e.id, "cs-a");
    expect(await ev.removeCoHost(e.id, "cs-b", "cs-b")).toEqual([]);
    await expect(ev.removeCoHost(e.id, "cs-a", "cs-b")).rejects.toBeInstanceOf(ev.NotEventHostError);
  });
});
