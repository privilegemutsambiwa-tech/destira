// Finding your way in (Lounge plan, Phase 2): a look inside an open room
// before joining, rooms picked for you, and "@" for messages meant for you.
import { describe, expect, it } from "vitest";
import { db } from "../../server/db";
import { storage } from "../../server/storage";
import { roomPeek } from "../../server/room-live";
import { loungeDiscover } from "../../server/lounge-discovery";
import { loungeRoomRows } from "../../server/lounge-extras";
import { blockedUsers, groupMembers, twinProfilesStructured } from "@shared/schema";
import { and, eq } from "drizzle-orm";
import { addMember } from "./fixtures";

async function room(owner: string, name: string, privacyMode = "open", categoryTags?: string[]) {
  await addMember(owner);
  const g = await storage.createGroupFull({ name, description: "", type: "interest", ownerId: owner, privacyMode, categoryTags });
  await storage.joinGroup(g.id, owner, owner);
  return g;
}

describe("a look inside before joining", () => {
  it("shows an open room's last messages, never a closed room's or a blocked person's", async () => {
    const open = await room("pk-a", "Open peek");
    const closed = await room("pk-b", "Closed peek", "invite-only");
    await addMember("pk-rude");
    await storage.joinGroup(open.id, "pk-rude", "Rude");
    await storage.sendGroupMessage(open.id, "pk-a", "Host", "Welcome all");
    await storage.sendGroupMessage(open.id, "pk-rude", "Rude", "hidden from viewer");
    await storage.sendGroupMessage(open.id, "pk-a", "Host", "Photo", { contentType: "image", mediaUrl: "/x.jpg" });
    await storage.sendGroupMessage(closed.id, "pk-b", "Host", "secret");
    await addMember("pk-viewer");
    await db.insert(blockedUsers).values({ blockerId: "pk-viewer", blockedId: "pk-rude" });

    const seen = await roomPeek(open.id, "pk-viewer");
    expect(seen.map((m) => m.content)).toEqual(["Welcome all", "Photo"]);
    expect(await roomPeek(closed.id, "pk-viewer")).toEqual([]);
  });
});

describe("rooms for you", () => {
  it("puts rooms about what you're into first, and never ones you're in or closed ones", async () => {
    await room("fy-a", "Gym crew", "open", ["fitness"]);
    const music = await room("fy-b", "Amapiano lovers", "open", ["music"]);
    await room("fy-c", "Secret music", "invite-only", ["music"]);
    await addMember("fy-me");
    await db.insert(twinProfilesStructured).values({ userId: "fy-me", interests: ["music", "concerts"] });
    const d = await loungeDiscover("fy-me");
    expect(d.forYou?.[0]).toBe(music.id);
    await storage.joinGroup(music.id, "fy-me", "Me");
    expect((await loungeDiscover("fy-me")).forYou).not.toContain(music.id);
  });
});

describe("messages meant for you", () => {
  it("counts unread @mentions of your room name and replies to you", async () => {
    const g = await room("mf-a", "Mention room");
    await addMember("mf-me");
    await storage.joinGroup(g.id, "mf-me", "Farai Moyo");
    const mine = await storage.sendGroupMessage(g.id, "mf-me", "Farai Moyo", "anyone running Saturday?");
    await db.update(groupMembers).set({ lastSeenMessageId: mine.id }).where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, "mf-me")));
    await storage.sendGroupMessage(g.id, "mf-a", "Host", "me! @FaraiMoyo 7am?");
    await storage.sendGroupMessage(g.id, "mf-a", "Host", "count me in", { replyToMessageId: mine.id });
    await storage.sendGroupMessage(g.id, "mf-a", "Host", "unrelated chatter");
    const [row] = await loungeRoomRows("mf-me", [g] as any);
    expect(row).toMatchObject({ unreadCount: 3, mentionsUnread: 2 });
  });
});
