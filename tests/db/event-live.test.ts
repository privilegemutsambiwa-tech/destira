// The night keeps going (server/event-live.ts): host updates, the photo
// roll, following hosts, and first pick for Ember and Crown.
import { describe, expect, it } from "vitest";
import { db } from "../../server/db";
import * as live from "../../server/event-live";
import * as ev from "../../server/events";
import { events, eventAttendees } from "@shared/schema";
import { addMember, DAY } from "./fixtures";

const HOUR = 3600e3;
async function makeEvent(host: string, over: Partial<typeof events.$inferInsert> = {}) {
  const [e] = await db.insert(events).values({
    hostUserId: host, createdByUserId: host, title: "Sundowner", status: "published", startsAt: new Date(Date.now() + 2 * DAY), ...over,
  }).returning();
  return e;
}

describe("host updates", () => {
  it("the host and co-hosts post; people going read them; strangers see nothing", async () => {
    for (const u of ["lu-host", "lu-co", "lu-going", "lu-x"]) await addMember(u);
    const e = await makeEvent("lu-host", { coHostIds: ["lu-co"] });
    await db.insert(eventAttendees).values([{ eventId: e.id, userId: "lu-going", status: "going" }, { eventId: e.id, userId: "lu-co", status: "going" }]);
    await live.postUpdate(e.id, "lu-host", "We've moved to the back garden");
    await live.postUpdate(e.id, "lu-co", "Last orders at 10");
    await expect(live.postUpdate(e.id, "lu-going", "hi")).rejects.toMatchObject({ status: 403 });
    await expect(live.postUpdate(e.id, "lu-host", "  ")).rejects.toMatchObject({ status: 400 });

    const seen = await live.eventLive(e.id, "lu-going");
    expect(seen.updates.map((u) => u.body)).toEqual(["Last orders at 10", "We've moved to the back garden"]);
    expect(seen.canPost).toBe(false);
    expect((await live.eventLive(e.id, "lu-x")).updates).toEqual([]);
    expect((await live.eventLive(e.id, "lu-co")).canPost).toBe(true);

    const [first] = seen.updates;
    await expect(live.deleteUpdate(e.id, "lu-going", first.id)).rejects.toMatchObject({ status: 403 });
    await live.deleteUpdate(e.id, "lu-host", first.id); // the host can take down a co-host's
    expect((await live.eventLive(e.id, "lu-going")).updates).toHaveLength(1);
  });
});

describe("photo roll", () => {
  it("opens 3 hours before, is for people going, and closes a week after", async () => {
    for (const u of ["lr-host", "lr-going", "lr-wait"]) await addMember(u);
    const early = await makeEvent("lr-host");
    await db.insert(eventAttendees).values({ eventId: early.id, userId: "lr-going", status: "going" });
    await expect(live.assertCanAddPhoto(early.id, "lr-going")).rejects.toMatchObject({ status: 409 });

    const now = await makeEvent("lr-host", { startsAt: new Date(Date.now() - HOUR) });
    await db.insert(eventAttendees).values([{ eventId: now.id, userId: "lr-going", status: "going" }, { eventId: now.id, userId: "lr-wait", status: "waitlisted" }]);
    const pid = await live.addRollPhoto(now.id, "lr-going", { url: "/uploads/x-1600.webp", width: 1600, height: 1200 });
    await expect(live.assertCanAddPhoto(now.id, "lr-wait")).rejects.toMatchObject({ status: 403 });
    const view = await live.eventLive(now.id, "lr-wait");
    expect(view.roll).toHaveLength(1);
    expect(view.canAddPhotos).toBe(false);
    expect((await live.eventLive(now.id, "lr-going")).canAddPhotos).toBe(true);
    await expect(live.deleteRollPhoto(now.id, "lr-wait", pid)).rejects.toMatchObject({ status: 403 });
    await live.deleteRollPhoto(now.id, "lr-host", pid);

    const old = await makeEvent("lr-host", { startsAt: new Date(Date.now() - 9 * DAY) });
    await db.insert(eventAttendees).values({ eventId: old.id, userId: "lr-going", status: "going" });
    await expect(live.assertCanAddPhoto(old.id, "lr-going")).rejects.toMatchObject({ status: 409 });
  });
});

describe("following a host", () => {
  it("tells followers about the host's next published event", async () => {
    for (const u of ["lf-host", "lf-a", "lf-b"]) await addMember(u);
    await live.followHost("lf-a", "lf-host");
    await live.followHost("lf-a", "lf-host"); // once
    await live.followHost("lf-b", "lf-host");
    await expect(live.followHost("lf-host", "lf-host")).rejects.toMatchObject({ status: 400 });
    const e = await makeEvent("lf-host");
    expect(await live.notifyFollowers(e)).toBe(2);
    await live.unfollowHost("lf-b", "lf-host");
    expect(await live.notifyFollowers(e)).toBe(1);
    expect((await live.eventLive(e.id, "lf-host")).followers).toBe(1);
    expect((await live.eventLive(e.id, "lf-a")).following).toBe(true);
    expect(await live.notifyFollowers({ ...e, status: "pending_review" })).toBe(0);
  });
});

describe("first pick", () => {
  it("keeps seats for Ember and Crown for the first day, then opens to everyone", async () => {
    await addMember("fp-host");
    await addMember("fp-free");
    await addMember("fp-ember", {}, { tier: "ember", endsInDays: 30 });
    const fresh = await makeEvent("fp-host", { emberFirstPick: true, createdAt: new Date() });
    await expect(ev.attendEvent(fresh.id, "fp-free")).rejects.toBeInstanceOf(ev.FirstPickError);
    expect((await ev.attendEvent(fresh.id, "fp-ember")).status).toBe("going");
    const older = await makeEvent("fp-host", { emberFirstPick: true, createdAt: new Date(Date.now() - 2 * DAY) });
    expect((await ev.attendEvent(older.id, "fp-free")).status).toBe("going");
  });
});

describe("startup schema check", () => {
  it("runs on an existing database", async () => {
    await live.ensureLiveSchema();
    await live.ensureLiveSchema();
  });
});
