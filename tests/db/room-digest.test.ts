// The weekly Lounge digest (server/room-digest.ts).
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import { buildDigests, composeDigest, digestWeek, isDigestTime, runRoomDigest } from "../../server/room-digest";
import { planHangout } from "../../server/room-hangouts";
import { groupMembers, pushLog } from "@shared/schema";
import { addMember } from "./fixtures";

async function room(name: string, owner: string, members: string[]) {
  await addMember(owner);
  const g = await storage.createGroupFull({ name, description: "", type: "interest", ownerId: owner, privacyMode: "open" });
  await storage.joinGroup(g.id, owner, owner);
  await db.update(groupMembers).set({ role: "owner" }).where(eq(groupMembers.userId, owner));
  for (const m of members) {
    await addMember(m);
    await storage.joinGroup(g.id, m, m);
  }
  return g;
}

describe("when it goes", () => {
  it("is Sunday evening in Harare, once per week", () => {
    expect(isDigestTime(new Date("2026-12-20T15:30:00Z"))).toBe(true); // Sun 17:30
    expect(isDigestTime(new Date("2026-12-20T14:30:00Z"))).toBe(false); // Sun 16:30
    expect(isDigestTime(new Date("2026-12-21T15:30:00Z"))).toBe(false); // Mon
    expect(digestWeek(new Date("2026-12-20T15:30:00Z"))).toBe("2026-12-20");
    expect(digestWeek(new Date("2026-12-23T10:00:00Z"))).toBe("2026-12-20");
  });
});

describe("what it says", () => {
  it("stays quiet with little to miss, and leads with mentions", () => {
    expect(composeDigest("u", [{ groupId: 1, name: "Runners", unread: 3, mentions: 0, hangouts: 0, nextHangout: null }])).toBeNull();
    const d = composeDigest("u", [
      { groupId: 1, name: "Runners", unread: 23, mentions: 0, hangouts: 0, nextHangout: null },
      { groupId: 2, name: "Foodies", unread: 4, mentions: 2, hangouts: 1, nextHangout: "Gava's, Sat 13:00" },
    ])!;
    expect(d.title).toBe("People asked for you in the Lounge");
    expect(d.body).toBe("You were mentioned twice. Runners: 23 new messages, and 1 more room. A hangout coming up: Gava's, Sat 13:00.");
    expect(d.url).toBe("/lounge/group/2");
  });
});

describe("who gets one", () => {
  it("counts unread from others, skips muted rooms, and sends once a week", async () => {
    const g = await room("Digest room", "dg-a", ["dg-b", "dg-c"]);
    for (let i = 0; i < 6; i++) await storage.sendGroupMessage(g.id, "dg-a", "dg-a", `hello ${i} @dg-b`);
    await storage.sendGroupMessage(g.id, "dg-b", "dg-b", "my own");
    await db.update(groupMembers).set({ isMuted: true }).where(eq(groupMembers.userId, "dg-c"));
    await planHangout(g.id, "dg-a", { place: "Mukuvisi walk", startsAt: new Date(Date.now() + 2 * 86400e3).toISOString() });

    const all = await buildDigests();
    const b = all.find((d) => d.userId === "dg-b")!;
    expect(b.body).toMatch(/mentioned 6 times/);
    expect(b.body).toMatch(/Digest room: 7 new messages/); // 6 + the hangout card
    expect(b.body).toMatch(/A hangout coming up: Mukuvisi walk/);
    expect(all.find((d) => d.userId === "dg-c")).toBeUndefined();
    // The owner missed dg-b's one message, and has the hangout to come.
    expect(all.find((d) => d.userId === "dg-a")!.body).toBe("Digest room: 1 new message. A hangout coming up: " + b.body.split("coming up: ")[1]);

    const sunday = new Date("2026-12-20T15:30:00Z");
    await runRoomDigest(sunday, true);
    await runRoomDigest(sunday, true);
    const logged = await db.select().from(pushLog).where(eq(pushLog.userId, "dg-b"));
    expect(logged.filter((l) => l.dedupeKey === "lounge-digest-2026-12-20")).toHaveLength(1);
  });
});
