// Hangouts planned in a room (server/room-hangouts.ts) and member badges.
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import { cancelHangout, hangoutsFor, planHangout, rsvpHangout, runHangoutReminders } from "../../server/room-hangouts";
import { groupMembers, groups, roomHangouts } from "@shared/schema";
import { HANGOUT_UPCOMING_MAX, memberBadge } from "@shared/lounge";
import { addMember, DAY } from "./fixtures";

const HOUR = 3600e3;
async function room(owner: string, members: string[]) {
  await addMember(owner);
  const g = await storage.createGroupFull({ name: `Room ${owner}`, description: "", type: "interest", ownerId: owner, privacyMode: "open" });
  await storage.joinGroup(g.id, owner, owner);
  await db.update(groupMembers).set({ role: "owner" }).where(eq(groupMembers.userId, owner));
  for (const m of members) {
    await addMember(m);
    await storage.joinGroup(g.id, m, m);
  }
  return g;
}
const plan = (groupId: number, userId: string, inHours: number, place = "Coffee at Sam Levy's") =>
  planHangout(groupId, userId, { place, area: "Borrowdale", startsAt: new Date(Date.now() + inHours * HOUR).toISOString() });

describe("planning a hangout", () => {
  it("needs a hello first, then posts a card and puts the host in", async () => {
    const g = await room("hg-a", ["hg-b", "hg-c"]);
    expect(await plan(g.id, "hg-b", 24)).toMatchObject({ error: 403, message: expect.stringMatching(/Say hello/) });
    await storage.sendGroupMessage(g.id, "hg-b", "hg-b", "Hi all");
    const h = await plan(g.id, "hg-b", 24);
    expect("id" in h).toBe(true);
    const msgs = await storage.getVisibleGroupMessages(g.id, "hg-a", 50);
    expect(msgs.at(-1)).toMatchObject({ contentType: "hangout", userId: "hg-b" });
    expect(msgs.at(-1)!.content).toMatch(/^📍 Coffee at Sam Levy's, Borrowdale · /);

    const view = (await hangoutsFor(g.id, "hg-c"))!;
    expect(view.hangouts).toHaveLength(1);
    expect(view.hangouts[0]).toMatchObject({ place: "Coffee at Sam Levy's", going: 1, goingNames: ["hg-b"], imIn: false, canCancel: false, hostName: "hg-b" });
    expect((await hangoutsFor(g.id, "hg-b"))!.cantPlanBecause).toMatch(/already have a hangout/);
  });

  it("checks the place, the time and how many a room can have", async () => {
    const g = await room("hp-a", ["hp-b", "hp-c", "hp-d", "hp-e"]);
    expect(await planHangout(g.id, "hp-a", { place: "x", startsAt: new Date(Date.now() + DAY).toISOString() })).toMatchObject({ error: 400 });
    expect(await plan(g.id, "hp-a", 0.5)).toMatchObject({ error: 400, message: expect.stringMatching(/an hour/) });
    expect(await plan(g.id, "hp-a", 24 * 31)).toMatchObject({ error: 400 });
    const hosts = ["hp-a", "hp-b", "hp-c", "hp-d"];
    for (const u of hosts.slice(1)) await storage.sendGroupMessage(g.id, u, u, "hey");
    for (const u of hosts.slice(0, HANGOUT_UPCOMING_MAX)) expect("id" in (await plan(g.id, u, 24))).toBe(true);
    expect(await plan(g.id, "hp-d", 24)).toMatchObject({ error: 403, message: expect.stringMatching(/3 hangouts/) });
    expect(await plan(g.id, "hp-x", 24)).toMatchObject({ error: 404 });
  });

  it("isn't offered in an event's own room", async () => {
    const g = await room("he-a", []);
    await db.update(groups).set({ isEventChat: true }).where(eq(groups.id, g.id));
    expect((await hangoutsFor(g.id, "he-a"))!.canPlan).toBe(false);
  });
});

describe("I'm in, calling it off and the reminder", () => {
  it("counts who's going, lets the host or an admin call it off", async () => {
    const g = await room("hr-a", ["hr-b", "hr-c"]);
    await storage.sendGroupMessage(g.id, "hr-b", "hr-b", "hi");
    const h = (await plan(g.id, "hr-b", 1.5)) as any;
    expect(await rsvpHangout(h.id, "hr-c", true)).toEqual({ ok: true });
    expect(await rsvpHangout(h.id, "hr-c", true)).toEqual({ ok: true });
    expect(await rsvpHangout(h.id, "hr-zz", true)).toMatchObject({ error: 404 });
    expect(await rsvpHangout(h.id, "hr-b", false)).toMatchObject({ error: 400 });
    let v = (await hangoutsFor(g.id, "hr-c"))!.hangouts[0];
    expect(v).toMatchObject({ going: 2, imIn: true, goingNames: ["hr-b", "hr-c"] });

    expect(await runHangoutReminders()).toBe(1);
    expect(await runHangoutReminders()).toBe(0);

    expect(await cancelHangout(h.id, "hr-c")).toMatchObject({ error: 403 });
    expect(await cancelHangout(h.id, "hr-a")).toEqual({ ok: true });
    v = (await hangoutsFor(g.id, "hr-c"))!.hangouts[0];
    expect(v).toMatchObject({ status: "cancelled", canCancel: false });
    expect(await rsvpHangout(h.id, "hr-c", true)).toMatchObject({ error: 409 });
    // The host can plan another once it's off.
    expect((await hangoutsFor(g.id, "hr-b"))!.canPlan).toBe(true);
  });

  it("shows as on now after it starts, then drops off", async () => {
    const g = await room("hn-a", []);
    const h = (await plan(g.id, "hn-a", 2)) as any;
    await db.update(roomHangouts).set({ startsAt: new Date(Date.now() - HOUR) }).where(eq(roomHangouts.id, h.id));
    expect((await hangoutsFor(g.id, "hn-a"))!.hangouts[0]).toMatchObject({ onNow: true, canCancel: false });
    await db.update(roomHangouts).set({ startsAt: new Date(Date.now() - 4 * HOUR) }).where(eq(roomHangouts.id, h.id));
    expect((await hangoutsFor(g.id, "hn-a"))!.hangouts).toHaveLength(0);
  });
});

describe("badges beside names", () => {
  it("says Host, Admin or New, and nothing in a brand-new room", () => {
    const now = Date.now();
    const old = new Date(now - 60 * DAY);
    expect(memberBadge("owner", old, old, now)).toBe("Host");
    expect(memberBadge("admin", old, old, now)).toBe("Admin");
    expect(memberBadge("member", new Date(now - 2 * DAY), old, now)).toBe("New");
    expect(memberBadge("member", new Date(now - 20 * DAY), old, now)).toBe(null);
    expect(memberBadge("member", new Date(now - 2 * DAY), new Date(now - 2 * DAY - 3600e3), now)).toBe(null);
  });
});
