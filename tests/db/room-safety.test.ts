// Room filters and the room's own report queue (server/room-safety.ts).
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import {
  blockedWordIn, cleanWords, filterReason, hasOutsideLink, openRoomReports, recordRoomReport, resolveRoomReport, roomSafetyFor,
} from "../../server/room-safety";
import { groupMembers, groupMessages, roomSafety } from "@shared/schema";
import { ROOM_AUTO_HIDE_REASON } from "@shared/lounge";
import { addMember } from "./fixtures";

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
const memberRow = async (groupId: number, userId: string) =>
  (await storage.getGroupMembers(groupId)).find((m) => m.userId === userId)!;

describe("what the filters catch", () => {
  it("spots outside links, not Destira's own", () => {
    expect(hasOutsideLink("join my group https://chat.whatsapp.com/abc")).toBe(true);
    expect(hasOutsideLink("wa.me/263771234567 for details")).toBe(true);
    expect(hasOutsideLink("check bestforex.co.zw now")).toBe(true);
    expect(hasOutsideLink("see https://destira.date/events/12")).toBe(false);
    expect(hasOutsideLink("lunch at 1. See you there!")).toBe(false);
    expect(hasOutsideLink("I'm at Sam Levy's.Village")).toBe(false);
  });
  it("matches blocked words as whole words, ignoring case", () => {
    expect(blockedWordIn("Want to try FOREX trading?", ["forex"])).toBe("forex");
    expect(blockedWordIn("forexample", ["forex"])).toBeNull();
    expect(blockedWordIn("please send  money now", ["send money"])).toBe("send money");
    expect(cleanWords(" Forex, forex ,a, send money ")).toEqual(["forex", "send money"]);
  });
});

describe("filters in a room", () => {
  it("holds new members' links by default, lets admins and older members through", async () => {
    const g = await room("sf-a", ["sf-b", "sf-c"]);
    const now = Date.now();
    const newbie = await memberRow(g.id, "sf-b");
    expect(await filterReason(g.id, newbie, "deals at https://x.com", now)).toMatch(/first day/);
    expect(await filterReason(g.id, newbie, "hello all", now)).toBeNull();
    expect(await filterReason(g.id, await memberRow(g.id, "sf-a"), "https://x.com", now)).toBeNull();
    await db.update(groupMembers).set({ joinedAt: new Date(now - 30 * HOUR) }).where(eq(groupMembers.userId, "sf-c"));
    expect(await filterReason(g.id, await memberRow(g.id, "sf-c"), "https://x.com", now)).toBeNull();

    await db.insert(roomSafety).values({ groupId: g.id, linksFromNew: false, blockedWords: ["forex"] });
    expect(await roomSafetyFor(g.id)).toEqual({ linksFromNew: false, words: ["forex"] });
    expect(await filterReason(g.id, newbie, "https://x.com", now)).toBeNull();
    expect(await filterReason(g.id, newbie, "Forex signals here", now)).toMatch(/word this room doesn't allow/);
  });
});

describe("reports", () => {
  it("queue for the room's admins, hide at three, and keep puts it back", async () => {
    const g = await room("sr-a", ["sr-b", "sr-c", "sr-d", "sr-e", "sr-x"]);
    const m = await storage.sendGroupMessage(g.id, "sr-x", "Spammer", "buy my stuff");
    expect(await recordRoomReport("sr-x", m.id, "self")).toBe("skipped");
    expect(await recordRoomReport("sr-zz", m.id, null)).toBe("skipped"); // not in the room
    expect(await recordRoomReport("sr-b", m.id, "spam")).toBe("recorded");
    expect(await recordRoomReport("sr-b", m.id, "spam")).toBe("skipped");
    expect(await recordRoomReport("sr-c", m.id, null)).toBe("recorded");
    let q = await openRoomReports(g.id);
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ messageId: m.id, reports: 2, reasons: ["spam"], hidden: false, content: "buy my stuff", authorName: "Spammer" });

    expect(await recordRoomReport("sr-d", m.id, "scam")).toBe("hidden");
    let [row] = await db.select().from(groupMessages).where(eq(groupMessages.id, m.id));
    expect(row).toMatchObject({ isDeletedByAdmin: true, removedReason: ROOM_AUTO_HIDE_REASON, content: "[Message deleted by admin]" });
    q = await openRoomReports(g.id);
    expect(q[0]).toMatchObject({ reports: 3, hidden: true, content: "buy my stuff", reasons: ["spam", "scam"] });

    const owner = await memberRow(g.id, "sr-a");
    const group = (await storage.getGroup(g.id))!;
    expect(await resolveRoomReport(group, owner, m.id, "keep")).toEqual({ ok: true });
    [row] = await db.select().from(groupMessages).where(eq(groupMessages.id, m.id));
    expect(row).toMatchObject({ isDeletedByAdmin: false, content: "buy my stuff", removedReason: null });
    expect(await openRoomReports(g.id)).toHaveLength(0);

    // A new report after that opens it again; remove takes it down for good.
    expect(await recordRoomReport("sr-e", m.id, "still spam")).toBe("recorded");
    expect(await resolveRoomReport(group, owner, m.id, "remove")).toEqual({ ok: true });
    [row] = await db.select().from(groupMessages).where(eq(groupMessages.id, m.id));
    expect(row).toMatchObject({ isDeletedByAdmin: true, removedReason: "Removed after a report", originalContent: "buy my stuff" });
    expect(await resolveRoomReport(group, owner, m.id, "remove")).toMatchObject({ error: 404 });
  });

  it("never auto-hides an admin's message", async () => {
    const g = await room("sa-a", ["sa-b", "sa-c", "sa-d"]);
    const m = await storage.sendGroupMessage(g.id, "sa-a", "Owner", "house rules");
    for (const u of ["sa-b", "sa-c", "sa-d"]) await recordRoomReport(u, m.id, null);
    const [row] = await db.select().from(groupMessages).where(eq(groupMessages.id, m.id));
    expect(row.isDeletedByAdmin).toBe(false);
  });
});
